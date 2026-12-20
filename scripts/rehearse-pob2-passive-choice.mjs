#!/usr/bin/env node
// Offline, read-only rehearsal of Brew Concoction passive choices against an exact upstream PoB2 checkout.
// Usage: node scripts/rehearse-pob2-passive-choice.mjs --source-dir /path/to/PathOfBuilding-PoE2 [--selection-file envelope.json] [--write-report file]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const POB2_VARIANT_REHEARSAL = Object.freeze({
  repo: 'PathOfBuildingCommunity/PathOfBuilding-PoE2',
  commit: '9749e7f08309c73b53f18513215fb3bfbc5d226e',
  treeVersion: '1_0',
  parentId: 57141,
  shatteringId: 18940,
  officialTreeCommit: '73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18',
  sourceHashes: {
    'src/TreeData/1_0/tree.lua': '482e422c324a764949509b7f5dfe35d89e1ae04a877059ad52c603bf719086da',
    'src/Data/Gems.lua': '28649ca509d1356fc44be7c020611c09bd189e385e6908955ae92d8855cf5ff6',
    'src/Data/Skills/other.lua': '5af3c9dec27fc6bddb7c06b5a82e52c25014238302be5913797df372de0db9d7',
    'src/HeadlessWrapper.lua': 'c23402983ee99e683108f3da7182a67837fd76bf3594ae5cb91906ce691e16ad',
  },
});

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pob2Harness = join(root, 'src-tauri', 'pob2');
const officialTreePath = join(root, 'public', 'data', 'poe2-tree-1-0.json');
const probeModule = join(root, 'scripts', 'fixtures', 'pob2-passive-variant-probe.lua');
const fixtureBuilder = join(pob2Harness, 'dev', 'mods', 'fixture_builder.lua');

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function verifyUpstreamSource(sourceDir) {
  for (const [relative, expected] of Object.entries(POB2_VARIANT_REHEARSAL.sourceHashes)) {
    const path = join(sourceDir, relative);
    assert.ok(existsSync(path), `missing upstream file: ${relative}`);
    assert.equal(sha256(path), expected, `${relative} does not match ${POB2_VARIANT_REHEARSAL.commit}`);
  }
}

export function readOfficialChoiceData(path = officialTreePath) {
  const tree = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(tree.provenance?.ggg?.commit, POB2_VARIANT_REHEARSAL.officialTreeCommit);
  // This historical control uses the unchanged GGG choices against the pre-2711 engine.
  const parent = tree.nodes?.[String(POB2_VARIANT_REHEARSAL.parentId)];
  assert.equal(parent?.name, 'Brew Concoction');
  assert.equal(parent?.officialPassiveId, 'AscendancyRanger3Notable7_Choice');
  const byId = new Map((parent.choiceEffects ?? []).map((effect) => [Number(effect.id), effect]));
  const other = byId.get(38004);
  const shattering = byId.get(POB2_VARIANT_REHEARSAL.shatteringId);
  assert.deepEqual(other?.stats, ['Grants Skill: Explosive Concoction']);
  assert.deepEqual(shattering?.stats, ['Grants Skill: Shattering Concoction']);
  return {
    parent: { id: Number(parent.id), name: parent.name, officialPassiveId: parent.officialPassiveId },
    allEffectIds: [...byId.keys()],
    other: { id: Number(other.id), name: other.grantedSkill, stats: other.stats },
    shattering: { id: Number(shattering.id), name: shattering.grantedSkill, stats: shattering.stats },
  };
}

export function readBrowserSelection(path, official) {
  const stored = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(stored?.schemaVersion, 1, 'selection file must use schemaVersion 1');
  assert.ok(stored.selections && typeof stored.selections === 'object' && !Array.isArray(stored.selections),
    'selection file must contain a selections object');
  const key = `${POB2_VARIANT_REHEARSAL.treeVersion}:${official.parent.id}`;
  const effectId = stored.selections[key];
  assert.equal(typeof effectId, 'string', `selection file is missing selections['${key}']`);
  const numericEffectId = Number(effectId);
  assert.ok(official.allEffectIds.includes(numericEffectId), `${effectId} is not an official Brew Concoction choice effect`);
  const known = numericEffectId === official.shattering.id
    ? { effect: official.shattering, control: 'adapter1_0.shattering' }
    : numericEffectId === official.other.id
      ? { effect: official.other, control: 'adapter1_0.other' }
      : { effect: { id: numericEffectId, name: null }, control: null };
  return {
    schemaVersion: stored.schemaVersion,
    key,
    parent: official.parent,
    effect: known.effect,
    control: known.control,
  };
}

function findLuaJit() {
  for (const candidate of [process.env.LUAJIT, 'luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']) {
    if (!candidate) continue;
    if (spawnSync(candidate, ['-v'], { encoding: 'utf8' }).status === 0) return candidate;
  }
  throw new Error('luajit not found (set LUAJIT to an installed binary)');
}

function luaModules() {
  return readdirSync(join(pob2Harness, 'wl'))
    .filter((name) => name.endsWith('.lua'))
    .sort()
    .map((name) => join(pob2Harness, 'wl', name));
}

function runHost(sourceDir, sequence, extraModules = []) {
  const temp = mkdtempSync(join(tmpdir(), 'pob2-passive-choice-'));
  try {
    const sequencePath = join(temp, 'sequence.json');
    writeFileSync(sequencePath, JSON.stringify(sequence));
    const result = spawnSync(findLuaJit(), [
      join(pob2Harness, 'dev', 'host.lua'),
      sourceDir,
      pob2Harness,
      sequencePath,
      POB2_VARIANT_REHEARSAL.commit,
      ...luaModules(),
      ...extraModules,
    ], {
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
      timeout: Number(process.env.POB2_TIMEOUT_MS ?? 300000),
    });
    if (result.status !== 0) throw new Error(`PoB2 host failed (${result.status})\n${result.stderr}`);
    const replies = JSON.parse(result.stdout);
    return { replies, stderr: result.stderr };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function resultOf(reply, label) {
  assert.equal(reply?.ok, true, `${label}: ${reply?.error ?? 'missing PoB2 response'}`);
  return reply.result;
}

function makeBaseXml(sourceDir) {
  const { replies } = runHost(sourceDir, [
    { method: 'newBuild', args: {} },
    {
      method: 'devMakeBuild',
      args: {
        class: 'Ranger',
        ascendancy: 'Pathfinder',
        level: 90,
        nodes: 0,
        ascNodes: 0,
        groups: [{ active: 'Fireball', supports: [] }],
        main: 1,
      },
    },
    { method: 'exportXml', args: {} },
  ], [fixtureBuilder]);
  resultOf(replies[0], 'new base fixture');
  resultOf(replies[1], 'build base fixture');
  return resultOf(replies[2], 'export base fixture').xml.replace(
    /<Gem\b[^>]*nameSpec="Fireball"[^>]*>/,
    (tag) => tag.replace(/\blevel="[^"]*"/, 'level="1"'),
  );
}

export function withPassiveSpec(xml, treeVersion, nodeIds) {
  let replaced = false;
  const output = xml.replace(/<Spec\b[^>]*>/, (tag) => {
    replaced = true;
    const set = (name, value) => tag.match(new RegExp(`\\b${name}="[^"]*"`))
      ? tag.replace(new RegExp(`\\b${name}="[^"]*"`), `${name}="${value}"`)
      : tag.replace(/>$/, ` ${name}="${value}">`);
    tag = set('treeVersion', treeVersion);
    tag = set('nodes', nodeIds.join(','));
    tag = set('classId', '2');
    tag = set('classInternalId', '2');
    tag = set('ascendClassId', '2');
    tag = set('ascendancyInternalId', 'Ranger3');
    return tag;
  });
  assert.ok(replaced, 'base fixture has no passive Spec');
  return output.replace(/ascendClassName="[^"]*"/, 'ascendClassName="Pathfinder"');
}

function finitePositive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function verifyReport(report) {
  const controls = report.controls;
  for (const group of Object.values(controls)) {
    for (const entry of Object.values(group)) {
      assert.equal(entry.probe.parentPresent, true);
      assert.equal(entry.probe.parentAllocated, true, 'control did not allocate the real Brew Concoction parent');
      assert.equal(entry.probe.itemCount, 0, 'control used an item');
      assert.ok(entry.probe.allocatedChoiceEffectIds.length <= 1, 'control allocated multiple choice effects');
    }
  }
  for (const key of ['none', 'other', 'shattering']) {
    assert.ok(controls.native1_0[key].probe.selectedSkill == null, `1.0 native ${key} unexpectedly granted a skill`);
    assert.equal(controls.native1_0[key].probe.adapterApplied, false);
  }
  for (const key of ['other', 'shattering']) {
    const legacy = controls.native0_5[key].probe;
    const adapted = controls.adapter1_0[key].probe;
    assert.equal(legacy.selectedSkill?.name, adapted.selectedSkill?.name);
    assert.equal(adapted.adapterApplied, true);
    assert.equal(adapted.itemCount, 0, `${key} adapter used an item`);
    assert.equal(adapted.selectedSkill?.fromTree, true, `${key} was not sourced from the PoB tree skill data`);
    assert.ok(finitePositive(adapted.selectedSkill?.totalDps), `${key} has no computed DPS`);
    assert.deepEqual(adapted.selection, { parentId: 57141, effectId: report.officialChoice[key].id });
    assert.deepEqual(adapted.selectedSkill, legacy.selectedSkill, `${key} adapter differs from native 0.5 passive behavior`);
  }
  assert.equal(controls.adapter1_0.other.probe.selectedSkill.grantedEffectId, 'ExplosiveConcoctionPlayer');
  assert.equal(controls.adapter1_0.shattering.probe.selectedSkill.grantedEffectId, 'ShatteringConcoctionPlayer');
  assert.notDeepEqual(
    controls.adapter1_0.other.probe.selectedSkill,
    controls.adapter1_0.shattering.probe.selectedSkill,
    'other and Shattering controls produced the same output',
  );
  if (report.browserSelection) {
    assert.deepEqual(report.browserSelection.diagnostic?.selection, {
      parentId: report.browserSelection.parent.id,
      effectId: report.browserSelection.effect.id,
    });
    assert.equal(report.browserSelection.diagnostic?.itemCount, 0);
  }
  return report;
}

export function runPassiveChoiceRehearsal(sourceDir, { selectionFile } = {}) {
  sourceDir = resolve(sourceDir);
  verifyUpstreamSource(sourceDir);
  const official = readOfficialChoiceData();
  const baseXml = makeBaseXml(sourceDir);
  const cases = [
    ['native0_5', 'other', '0_5', official.other, false, true],
    ['native0_5', 'shattering', '0_5', official.shattering, false, true],
    ['native1_0', 'none', '1_0', null, false, false],
    ['native1_0', 'other', '1_0', official.other, false, true],
    ['native1_0', 'shattering', '1_0', official.shattering, false, true],
    ['adapter1_0', 'other', '1_0', official.other, true, true],
    ['adapter1_0', 'shattering', '1_0', official.shattering, true, true],
  ];
  const sequence = cases.flatMap(([, , treeVersion, effect, adapter, selected]) => [
    { method: 'loadBuild', args: { xml: withPassiveSpec(baseXml, treeVersion, []) } },
    { method: 'devPassiveVariantProbe', args: { effect, adapter, selected, choiceEffectIds: official.allEffectIds } },
  ]);
  const { replies } = runHost(sourceDir, sequence, [probeModule]);
  const controls = {};
  cases.forEach(([group, name], index) => {
    controls[group] ??= {};
    controls[group][name] = {
      load: resultOf(replies[index * 2], `${group}.${name}.load`),
      probe: resultOf(replies[index * 2 + 1], `${group}.${name}.probe`),
    };
  });
  const report = {
    provenance: {
      repo: POB2_VARIANT_REHEARSAL.repo,
      commit: POB2_VARIANT_REHEARSAL.commit,
      officialTreeCommit: POB2_VARIANT_REHEARSAL.officialTreeCommit,
      sourceHashes: POB2_VARIANT_REHEARSAL.sourceHashes,
    },
    officialChoice: official,
    controls,
    conclusion: {
      native1_0ChoiceSupported: false,
      reason: 'PoB2 1_0 contains Brew Concoction (57141) but omits all five official choice-effect nodes, including Shattering (18940).',
      passiveAdapterFeasible: true,
      diagnosticOnly: 'Computed outputs are positive engine diagnostics for the empty rehearsal build, not ratings or recommendations for a user build.',
    },
  };
  if (selectionFile) {
    const browserSelection = readBrowserSelection(resolve(selectionFile), official);
    report.browserSelection = {
      ...browserSelection,
      diagnostic: browserSelection.control
        ? browserSelection.control.split('.').reduce((value, key) => value[key], controls).probe
        : null,
    };
  }
  return verifyReport(report);
}

export function canonicalJson(value) {
  const canonical = (item) => {
    if (Array.isArray(item)) return item.map(canonical);
    if (!item || typeof item !== 'object') return item;
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, canonical(item[key])]));
  };
  return `${JSON.stringify(canonical(value), null, 2)}\n`;
}

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sourceDir = argument('--source-dir') ?? process.env.POB2_UPSTREAM_SRC;
  if (!sourceDir) {
    console.error('usage: rehearse-pob2-passive-choice.mjs --source-dir /path/to/exact-upstream [--selection-file envelope.json] [--write-report file]');
    process.exit(2);
  }
  try {
    const report = runPassiveChoiceRehearsal(sourceDir, { selectionFile: argument('--selection-file') });
    const output = canonicalJson(report);
    const reportPath = argument('--write-report');
    if (reportPath) writeFileSync(resolve(reportPath), output);
    process.stdout.write(output);
  } catch (error) {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exit(1);
  }
}
