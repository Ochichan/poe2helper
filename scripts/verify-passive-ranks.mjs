#!/usr/bin/env node
// Reproduce the passive rank/search regressions without checking out another revision.
// Default: verify the working tree. Add --before for the immutable bad baseline and
// --write-evidence to refresh docs/evidence/passive-simulator/ranks.json.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { runSequence } from './pob2-run.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const enginePath = join(root, 'src', 'engine', 'pob2Engine.ts');
const engineDir = dirname(enginePath);
const evidencePath = join(root, 'docs', 'evidence', 'passive-simulator', 'ranks.json');
const baselineRef = '6e89be0';
const baselineLabel = 'origin/main@6e89be0';
const baselineCommit = '6e89be0df7269ff982d51e39ab426c14bf5328e6';
const candidateIds = ['36093', '52449', '40578', '2349'];
const args = new Set(process.argv.slice(2));

if (args.has('--help')) {
  console.log('usage: node scripts/verify-passive-ranks.mjs [--before] [--write-evidence]');
  process.exit(0);
}
for (const arg of args) {
  assert.ok(['--before', '--write-evidence'].includes(arg), `unknown option: ${arg}`);
}
const includeBefore = args.has('--before') || args.has('--write-evidence');

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function readJson(relativePath) {
  return JSON.parse(readFileSync(join(root, relativePath), 'utf8'));
}

function readBundle(prefix) {
  return Object.fromEntries(
    ['tree', 'gems', 'socketables'].map((name) => [name, readJson(`${prefix}/poe2-${name}.json`)]),
  );
}

async function loadEngine(source, label) {
  const { outputFiles } = await build({
    stdin: {
      contents: `${source}\nexport { createInitialPob2State } from '../data/pob2Defaults';`,
      resolveDir: engineDir,
      sourcefile: `${label}-pob2Engine.ts`,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
}

function compactRank(row) {
  return {
    id: row.nodeId,
    name: row.name,
    kind: row.kind,
    pathLength: row.pathLen,
    dpsGainPct: row.dpsGainPct,
    ehpGainPct: row.ehpGainPct,
    dpsPerPoint: row.dpsPerPoint,
  };
}

async function probeEngine(source, label, legacy, release) {
  const engine = await loadEngine(source, label);
  const initial = engine.createInitialPob2State();
  const allDps = engine.computeTopNodePower(
    legacy.tree,
    legacy.gems,
    legacy.socketables,
    initial,
    6000,
    'dps',
  );
  const noSkills = { ...initial, skills: [], activeSkillSetupId: '' };
  const dpsTopFive = engine
    .computeTopNodePower(legacy.tree, legacy.gems, legacy.socketables, noSkills, 5, 'dps')
    .map(compactRank);
  const ehpTopFive = engine
    .computeTopNodePower(legacy.tree, legacy.gems, legacy.socketables, noSkills, 5, 'ehp')
    .map(compactRank);
  const variantState = {
    ...engine.createInitialPob2State(),
    patchMode: '1.0',
    treeVersion: '1_0',
    classId: 'Duelist',
    ascendancyId: 'Master at Arms',
    allocatedNodeIds: ['635'],
    variantOverrides: { 635: '19993' },
  };
  const variantSweep = engine.computeFullTreeNodeHeatmap(
    release.tree,
    release.gems,
    release.socketables,
    variantState,
  );
  return {
    max6000DpsCandidates: {
      count: allDps.length,
      nonpositive: allDps.filter((row) => row.dpsGainPct <= 0).length,
    },
    noSkills: { dpsTopFive, ehpTopFive },
    masterAtArmsChoice: {
      treeVersion: '1_0',
      parentId: '635',
      choiceEffectId: '19993',
      candidates: candidateIds,
      visibleCandidates: candidateIds.filter((id) => variantSweep.getNode(id) !== null),
    },
  };
}

function unwrap(reply, label) {
  assert.ok(reply.ok, `${label}: ${reply.error}`);
  return reply.result;
}

function probePinnedChaosInoculation() {
  const pin = readJson('src-tauri/pob2/PIN.json');
  const { results } = runSequence([
    { method: 'newBuild', args: {} },
    {
      method: 'devMakeBuild',
      args: {
        class: 'Witch',
        ascendancy: 'Infernalist',
        level: 90,
        nodes: 0,
        ascNodes: 0,
        groups: [{ active: 'Arc', fullDps: true }],
        main: 1,
      },
    },
    { method: 'outputs', args: {} },
    { method: 'nodePower', args: { nodeIds: [56349], mode: 'add', fullDps: true } },
    { method: 'outputs', args: {} },
  ]);
  const fixture = unwrap(results[1], 'devMakeBuild');
  const before = unwrap(results[2], 'outputs before CI preview');
  const preview = unwrap(results[3], 'CI nodePower');
  const after = unwrap(results[4], 'outputs after CI preview');
  assert.deepEqual(fixture.diag, []);
  assert.equal(fixture.summary.treeVersion, '1_0');
  assert.equal(fixture.summary.allocatedNodes, 0);
  assert.deepEqual(preview.errors, []);
  assert.deepEqual(preview.skipped, []);
  assert.equal(preview.results.length, 1);
  const ci = preview.results[0];
  assert.equal(ci.id, 56349);
  assert.equal(ci.name, 'Chaos Inoculation');
  assert.equal(Object.hasOwn(ci.deltas, 'TotalDPS'), false);
  assert.ok(preview.base.CombinedDPS > 0);
  assert.equal(ci.deltas.CombinedDPS ?? 0, 0);
  assert.equal(ci.deltas.FullDPS ?? 0, 0);
  assert.equal(after.player.CombinedDPS, before.player.CombinedDPS);
  assert.equal(preview.base.TotalDPS, before.player.TotalDPS);
  assert.equal(after.player.TotalDPS, before.player.TotalDPS);
  assert.equal(after.player.TotalEHP, before.player.TotalEHP);
  return {
    pin: pin.commit,
    bundleSha256: pin.bundleSha256,
    build: {
      treeVersion: fixture.summary.treeVersion,
      class: fixture.summary.className,
      ascendancy: fixture.summary.ascendClassName,
      skill: before.mainSkill.name,
      allocatedNodes: fixture.summary.allocatedNodes,
    },
    base: { totalDps: before.player.TotalDPS, totalEhp: before.player.TotalEHP },
    chaosInoculationPreview: {
      nodeId: String(ci.id),
      combinedDpsDelta: ci.deltas.CombinedDPS ?? 0,
      fullDpsDelta: ci.deltas.FullDPS ?? 0,
      totalDpsDelta: {
        present: Object.hasOwn(ci.deltas, 'TotalDPS'),
        interpretedValue: ci.deltas.TotalDPS ?? 0,
      },
      totalEhpDelta: ci.deltas.TotalEHP,
      errors: preview.errors,
      skipped: preview.skipped,
    },
    previewWasNonMutating: {
      totalDpsUnchanged: after.player.TotalDPS === before.player.TotalDPS,
      totalEhpUnchanged: after.player.TotalEHP === before.player.TotalEHP,
    },
  };
}

const currentSource = readFileSync(enginePath, 'utf8');
const legacy = readBundle('public/data');
const release = readBundle('public/data/pob2/1_0');
const fixed = await probeEngine(currentSource, 'working-tree', legacy, release);

assert.deepEqual(fixed.max6000DpsCandidates, { count: 696, nonpositive: 0 });
assert.deepEqual(fixed.noSkills.dpsTopFive, []);
assert.equal(fixed.noSkills.ehpTopFive.length, 5);
assert.deepEqual(fixed.masterAtArmsChoice.visibleCandidates, ['40578']);

let before;
let beforeSource;
if (includeBefore) {
  const resolvedBaseline = execFileSync('git', ['rev-parse', `${baselineRef}^{commit}`], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  assert.equal(resolvedBaseline, baselineCommit, `${baselineRef} no longer resolves to the evidence commit`);
  beforeSource = execFileSync('git', ['show', `${baselineCommit}:src/engine/pob2Engine.ts`], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  before = await probeEngine(beforeSource, baselineLabel, legacy, release);
  assert.deepEqual(before.max6000DpsCandidates, { count: 762, nonpositive: 66 });
  assert.equal(before.noSkills.dpsTopFive.length, 5);
  assert.deepEqual(before.masterAtArmsChoice.visibleCandidates, candidateIds);
}

const report = {
  schemaVersion: 1,
  provenance: {
    baseline: includeBefore
      ? { ref: baselineLabel, commit: baselineCommit, engineSha256: sha256(beforeSource) }
      : null,
    fixed: { ref: 'working-tree', engineSha256: sha256(currentSource) },
    data: {
      legacy: ['public/data/poe2-tree.json', 'public/data/poe2-gems.json', 'public/data/poe2-socketables.json'],
      release: [
        'public/data/pob2/1_0/poe2-tree.json',
        'public/data/pob2/1_0/poe2-gems.json',
        'public/data/pob2/1_0/poe2-socketables.json',
      ],
    },
  },
  before: before ?? null,
  fixed,
  pinnedEngineControl: probePinnedChaosInoculation(),
};

if (args.has('--write-evidence')) {
  writeFileSync(evidencePath, `${JSON.stringify(report, null, 2)}\n`);
  console.error(`wrote ${evidencePath}`);
}
console.log(JSON.stringify(report, null, 2));
