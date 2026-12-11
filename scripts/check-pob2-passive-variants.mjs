#!/usr/bin/env node
// Offline native rehearsal for PoB2 #2711 multiple-choice passive variants.
// Usage: node scripts/check-pob2-passive-variants.mjs --source-dir /path/to/exact-upstream [--selection-file envelope.json] [--write-report file]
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

export const POB2_NATIVE_VARIANTS = Object.freeze({
  repo: 'PathOfBuildingCommunity/PathOfBuilding-PoE2',
  commit: '8522a8184509b53a9813fe296f57e9b6875925e1',
  pullRequest: 2711,
  treeVersion: '1_0',
  officialTreeCommit: '73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18',
  parentCount: 15,
  optionCount: 47,
  brewParentId: 57141,
  explosiveId: 38004,
  shatteringId: 18940,
  sourceHashes: {
    'src/Classes/PassiveSpec.lua': '70dd79a86d09b0ba25080b57c4d3657dbf006a6a2f40a4b5e611b92e2434ad63',
    'src/Classes/TreeTab.lua': '59194cacebb35b5dfceeb223a163831f3a09f93655c1b2eccf7ebe694637a10f',
    'src/Classes/PassiveTree.lua': 'b103041ae4d08589b49ff4244c9496561125391a0601ba01a925880bd22214a1',
    'src/TreeData/1_0/tree.lua': '3017489c8093dc6be46ceaf4b7ee2b5140bc638721550c6b2f72e98f4893d6f0',
    'src/Data/Gems.lua': '28649ca509d1356fc44be7c020611c09bd189e385e6908955ae92d8855cf5ff6',
    'src/Data/Skills/other.lua': '5af3c9dec27fc6bddb7c06b5a82e52c25014238302be5913797df372de0db9d7',
    'src/HeadlessWrapper.lua': 'c23402983ee99e683108f3da7182a67837fd76bf3594ae5cb91906ce691e16ad',
  },
});

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pob2Harness = join(root, 'src-tauri', 'pob2');
const officialTreePath = join(root, 'public', 'data', 'poe2-tree-1-0.json');
const probeModule = join(root, 'scripts', 'fixtures', 'pob2-native-passive-variant-probe.lua');
const fixtureBuilder = join(pob2Harness, 'dev', 'mods', 'fixture_builder.lua');
const PINNED_POB2_SHARED_OPTION_STATS = Object.freeze({
  16433: ['Grants 4 Passive Skill Points'],
});

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function verifyUpstreamSource(sourceDir) {
  for (const [relative, expected] of Object.entries(POB2_NATIVE_VARIANTS.sourceHashes)) {
    const path = join(sourceDir, relative);
    assert.ok(existsSync(path), `missing upstream file: ${relative}`);
    assert.equal(sha256(path), expected, `${relative} does not match ${POB2_NATIVE_VARIANTS.commit}`);
  }
}

export function readOfficialVariantCorpus(path = officialTreePath) {
  const tree = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(tree.provenance?.ggg?.commit, POB2_NATIVE_VARIANTS.officialTreeCommit);
  assert.equal(tree.provenance?.pob2?.commit, POB2_NATIVE_VARIANTS.commit);
  const parents = Object.values(tree.nodes ?? {})
    .filter((node) => Array.isArray(node.choiceEffects) && node.choiceEffects.length > 0)
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((node) => ({
      parentId: Number(node.id),
      name: node.name,
      stats: node.stats,
      options: node.choiceEffects.map((effect) => ({
        effectId: Number(effect.id),
        name: effect.name,
        grantedSkill: effect.grantedSkill ?? null,
        stats: effect.stats,
      })),
    }));
  assert.equal(parents.length, POB2_NATIVE_VARIANTS.parentCount);
  assert.equal(parents.reduce((count, parent) => count + parent.options.length, 0), POB2_NATIVE_VARIANTS.optionCount);
  return parents;
}

export function readBrowserSelection(path, parents) {
  const stored = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(stored?.schemaVersion, 1, 'selection file must use schemaVersion 1');
  const parent = parents.find((entry) => entry.parentId === POB2_NATIVE_VARIANTS.brewParentId);
  assert.ok(parent, 'official corpus is missing Brew Concoction');
  const key = `${POB2_NATIVE_VARIANTS.treeVersion}:${parent.parentId}`;
  const effectId = Number(stored?.selections?.[key]);
  const effect = parent.options.find((entry) => entry.effectId === effectId);
  assert.ok(effect, `selection file has no valid effect for ${key}`);
  return { schemaVersion: stored.schemaVersion, key, parentId: parent.parentId, effectId, effectName: effect.name };
}

function findLuaJit() {
  for (const candidate of [process.env.LUAJIT, 'luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']) {
    if (candidate && spawnSync(candidate, ['-v'], { encoding: 'utf8' }).status === 0) return candidate;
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
  const temp = mkdtempSync(join(tmpdir(), 'pob2-native-variants-'));
  try {
    const sequencePath = join(temp, 'sequence.json');
    writeFileSync(sequencePath, JSON.stringify(sequence));
    const result = spawnSync(findLuaJit(), [
      join(pob2Harness, 'dev', 'host.lua'),
      sourceDir,
      pob2Harness,
      sequencePath,
      POB2_NATIVE_VARIANTS.commit,
      ...luaModules(),
      ...extraModules,
    ], {
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
      timeout: Number(process.env.POB2_TIMEOUT_MS ?? 300000),
    });
    if (result.status !== 0) throw new Error(`PoB2 host failed (${result.status})\n${result.stderr}`);
    return JSON.parse(result.stdout);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function resultOf(reply, label) {
  assert.equal(reply?.ok, true, `${label}: ${reply?.error ?? 'missing PoB2 response'}`);
  return reply.result;
}

function makeBaseXml(sourceDir) {
  const replies = runHost(sourceDir, [
    { method: 'newBuild', args: {} },
    {
      method: 'devMakeBuild',
      args: {
        class: 'Ranger', ascendancy: 'Pathfinder', level: 90, nodes: 0, ascNodes: 0,
        groups: [{ active: 'Fireball', supports: [] }], main: 1,
      },
    },
    { method: 'exportXml', args: {} },
  ], [fixtureBuilder]);
  resultOf(replies[0], 'new base fixture');
  resultOf(replies[1], 'build base fixture');
  return withPassiveSpec(resultOf(replies[2], 'export base fixture').xml, '1_0', []);
}

export function withPassiveSpec(xml, treeVersion, nodeIds) {
  let replaced = false;
  const output = xml.replace(/<Spec\b[^>]*>/, (original) => {
    replaced = true;
    let tag = original;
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

function subtractStats(actual, required) {
  const remaining = [...actual];
  for (const stat of required) {
    let match = null;
    for (let start = 0; start < remaining.length && !match; start++) {
      let joined = '';
      for (let end = start; end < remaining.length; end++) {
        joined = `${joined} ${remaining[end]}`.trim();
        if (joined === stat) {
          match = { start, count: end - start + 1 };
          break;
        }
        if (!stat.startsWith(joined)) break;
      }
    }
    assert.ok(match, `missing option stat: ${stat}; actual=${JSON.stringify(actual)}`);
    remaining.splice(match.start, match.count);
  }
  return remaining;
}

function normalizeStat(stat) {
  return stat.replace(/\s+/g, ' ').trim();
}

export function compareVariantCorpus(officialParents, nativeCorpus) {
  assert.equal(nativeCorpus.treeVersion, POB2_NATIVE_VARIANTS.treeVersion);
  assert.equal(nativeCorpus.parents.length, officialParents.length);
  let optionCount = 0;
  const parents = officialParents.map((official, index) => {
    const native = nativeCorpus.parents[index];
    assert.equal(native.parentId, official.parentId);
    assert.equal(native.name, official.name, `parent ${official.parentId} name`);
    assert.equal(native.options.length, official.options.length, `parent ${official.parentId} option count`);
    const nativeOptions = native.options.map((option) => ({
      ...option,
      stats: option.stats.map(normalizeStat),
    }));
    const officialParentStats = official.stats.map(normalizeStat);
    const allowedSharedStats = [
      ...officialParentStats,
      ...(PINNED_POB2_SHARED_OPTION_STATS[official.parentId] ?? []),
    ];
    const options = official.options.map((expected, optionIndex) => {
      const actual = nativeOptions[optionIndex];
      assert.equal(actual.effectId, expected.effectId, `parent ${official.parentId} option ${optionIndex + 1} ID`);
      assert.equal(actual.name, expected.name, `effect ${expected.effectId} name`);
      const expectedStats = expected.stats.map(normalizeStat);
      const sharedStats = subtractStats(actual.stats, expectedStats);
      for (const stat of sharedStats) {
        assert.ok(
          allowedSharedStats.includes(stat),
          `effect ${expected.effectId} has unexpected extra stat: ${stat}`,
        );
      }
      optionCount++;
      return { ...expected, nativeStats: actual.stats, sharedStats };
    });
    return { parentId: official.parentId, name: official.name, options };
  });
  assert.equal(optionCount, POB2_NATIVE_VARIANTS.optionCount);
  return { parentCount: parents.length, optionCount, parents };
}

function finitePositive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function verifyNativeSelection(snapshot, effectId, skillName, grantedEffectId) {
  assert.equal(snapshot.treeVersion, '1_0');
  assert.equal(snapshot.parentPresent, true);
  assert.equal(snapshot.parentAllocated, true);
  assert.equal(snapshot.selectedEffectId, effectId);
  assert.equal(snapshot.selectedName, skillName);
  assert.equal(snapshot.itemCount, 0);
  assert.equal(snapshot.selectedSkill?.name, skillName);
  assert.equal(snapshot.selectedSkill?.grantedEffectId, grantedEffectId);
  assert.equal(snapshot.selectedSkill?.fromTree, true);
  assert.ok(finitePositive(snapshot.selectedSkill?.totalDps), `${skillName} has no computed DPS`);
}

export function verifyReport(report) {
  assert.equal(report.provenance.commit, POB2_NATIVE_VARIANTS.commit);
  assert.equal(report.comparison.parentCount, POB2_NATIVE_VARIANTS.parentCount);
  assert.equal(report.comparison.optionCount, POB2_NATIVE_VARIANTS.optionCount);
  assert.deepEqual(report.browserSelection, {
    schemaVersion: 1,
    key: '1_0:57141',
    parentId: 57141,
    effectId: 18940,
    effectName: 'Shattering Concoction',
  });
  verifyNativeSelection(report.nativeSaveReload.explosive.beforeSave, 38004, 'Explosive Concoction', 'ExplosiveConcoctionPlayer');
  verifyNativeSelection(report.nativeSaveReload.explosive.afterReload, 38004, 'Explosive Concoction', 'ExplosiveConcoctionPlayer');
  verifyNativeSelection(report.nativeSaveReload.shattering.beforeSave, 18940, 'Shattering Concoction', 'ShatteringConcoctionPlayer');
  verifyNativeSelection(report.nativeSaveReload.shattering.afterReload, 18940, 'Shattering Concoction', 'ShatteringConcoctionPlayer');
  assert.equal(report.nativeSaveReload.explosive.variantOverrideSaved, true);
  assert.equal(report.nativeSaveReload.shattering.variantOverrideSaved, true);
  assert.equal(report.nativeSaveReload.shattering.reloadVariantOverrideSaved, true);
  assert.notDeepEqual(
    report.nativeSaveReload.explosive.afterReload.selectedSkill,
    report.nativeSaveReload.shattering.afterReload.selectedSkill,
  );
  return report;
}

function selectAndExport(sourceDir, xml, effect) {
  const replies = runHost(sourceDir, [
    { method: 'loadBuild', args: { xml } },
    {
      method: 'devSelectNativeVariant',
      args: { parentId: POB2_NATIVE_VARIANTS.brewParentId, effectId: effect.effectId, skillName: effect.grantedSkill },
    },
    { method: 'exportXml', args: {} },
  ], [probeModule]);
  resultOf(replies[0], `load before ${effect.name}`);
  return {
    beforeSave: resultOf(replies[1], `select ${effect.name}`),
    xml: resultOf(replies[2], `save ${effect.name}`).xml,
  };
}

function reloadAndInspect(sourceDir, xml, effect) {
  const replies = runHost(sourceDir, [
    { method: 'loadBuild', args: { xml } },
    {
      method: 'devNativeVariantSnapshot',
      args: { parentId: POB2_NATIVE_VARIANTS.brewParentId, skillName: effect.grantedSkill },
    },
    { method: 'exportXml', args: {} },
  ], [probeModule]);
  resultOf(replies[0], `reload ${effect.name}`);
  return {
    afterReload: resultOf(replies[1], `inspect reloaded ${effect.name}`),
    xml: resultOf(replies[2], `resave ${effect.name}`).xml,
  };
}

export function runNativeVariantRehearsal(sourceDir, { selectionFile } = {}) {
  sourceDir = resolve(sourceDir);
  verifyUpstreamSource(sourceDir);
  const officialParents = readOfficialVariantCorpus();
  const browserSelection = readBrowserSelection(
    resolve(selectionFile ?? join(root, 'docs', 'evidence', '1.0-launch-data', 'brew-selection.json')),
    officialParents,
  );
  const corpusReplies = runHost(sourceDir, [
    { method: 'newBuild', args: {} },
    { method: 'devNativeVariantCorpus', args: { parentIds: officialParents.map((parent) => parent.parentId) } },
  ], [probeModule]);
  resultOf(corpusReplies[0], 'new corpus build');
  const comparison = compareVariantCorpus(officialParents, resultOf(corpusReplies[1], 'inspect native corpus'));

  const brew = officialParents.find((parent) => parent.parentId === POB2_NATIVE_VARIANTS.brewParentId);
  const explosive = brew.options.find((effect) => effect.effectId === POB2_NATIVE_VARIANTS.explosiveId);
  const shattering = brew.options.find((effect) => effect.effectId === browserSelection.effectId);
  assert.ok(explosive?.grantedSkill && shattering?.grantedSkill);

  const baseXml = makeBaseXml(sourceDir);
  const explosiveSaved = selectAndExport(sourceDir, baseXml, explosive);
  const explosiveReloaded = reloadAndInspect(sourceDir, explosiveSaved.xml, explosive);
  const shatteringSaved = selectAndExport(sourceDir, explosiveReloaded.xml, shattering);
  const shatteringReloaded = reloadAndInspect(sourceDir, shatteringSaved.xml, shattering);
  const hasOverride = (xml, effectId) => (xml.match(/<VariantOverride\b[^>]*>/g) ?? []).some((tag) =>
    tag.includes('nodeId="57141"') && tag.includes(`effectId="${effectId}"`));

  return verifyReport({
    provenance: {
      repo: POB2_NATIVE_VARIANTS.repo,
      commit: POB2_NATIVE_VARIANTS.commit,
      pullRequest: POB2_NATIVE_VARIANTS.pullRequest,
      officialTreeCommit: POB2_NATIVE_VARIANTS.officialTreeCommit,
      sourceHashes: POB2_NATIVE_VARIANTS.sourceHashes,
    },
    browserSelection,
    comparison,
    nativeSaveReload: {
      explosive: {
        beforeSave: explosiveSaved.beforeSave,
        variantOverrideSaved: hasOverride(explosiveSaved.xml, explosive.effectId),
        afterReload: explosiveReloaded.afterReload,
      },
      shattering: {
        beforeSave: shatteringSaved.beforeSave,
        variantOverrideSaved: hasOverride(shatteringSaved.xml, shattering.effectId),
        afterReload: shatteringReloaded.afterReload,
        reloadVariantOverrideSaved: hasOverride(shatteringReloaded.xml, shattering.effectId),
      },
    },
    conclusion: {
      nativeVariantSupport: true,
      verifiedParents: comparison.parentCount,
      verifiedOptions: comparison.optionCount,
      actualPassiveGrantedSkill: true,
      itemFree: true,
    },
  });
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
    console.error('usage: check-pob2-passive-variants.mjs --source-dir /path/to/exact-upstream [--selection-file envelope.json] [--write-report file]');
    process.exit(2);
  }
  try {
    const report = runNativeVariantRehearsal(sourceDir, { selectionFile: argument('--selection-file') });
    const output = canonicalJson(report);
    const reportPath = argument('--write-report');
    if (reportPath) writeFileSync(resolve(reportPath), output);
    process.stdout.write(output);
  } catch (error) {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exit(1);
  }
}
