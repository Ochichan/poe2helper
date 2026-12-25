#!/usr/bin/env node
/**
 * Checks consistency across all embedded PoB2 version touchpoints so switching
 * from 0_5 -> 1_0 on launch day catches any stale constant immediately.
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { buildCraftDb } from './extract-pob2-craft-db.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_TREE_VERSION, resolvePob2Source } from './sync-pob2-data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED_REPOS = new Set([
  'PathOfBuildingCommunity/PathOfBuilding-PoE2',
  'Ochichan/PathOfBuilding-PoE2',
]);

const pin = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri/pob2/PIN.json'), 'utf8'));
const tree = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/poe2-tree.json'), 'utf8'));
const gems = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/poe2-gems.json'), 'utf8'));
const socketables = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/poe2-socketables.json'), 'utf8'));
const runtime10Dir = path.join(ROOT, 'public/data/pob2/1_0');
const runtime10Manifest = JSON.parse(fs.readFileSync(path.join(runtime10Dir, 'runtime-manifest.json'), 'utf8'));
const runtime10Tree = JSON.parse(fs.readFileSync(path.join(runtime10Dir, 'poe2-tree.json'), 'utf8'));
const runtime10Gems = JSON.parse(fs.readFileSync(path.join(runtime10Dir, 'poe2-gems.json'), 'utf8'));
const runtime10Socketables = JSON.parse(fs.readFileSync(path.join(runtime10Dir, 'poe2-socketables.json'), 'utf8'));
const codecSrc = fs.readFileSync(path.join(ROOT, 'src/engine/pob2XmlCodec.ts'), 'utf8');

const codecVer = /export const POB2_TREE_VERSION = '([^']+)'/.exec(codecSrc)?.[1] ?? 'unknown';
const codecSupported = /const POB2_TREE_VERSIONS = \[([^\]]+)\]/.exec(codecSrc)?.[1] ?? '';
const syncDefault = DEFAULT_TREE_VERSION;
const treeVer = String(tree.version ?? 'unknown');
const gemsVer = String(gems.version ?? 'unknown');
const socketablesVer = String(socketables.version ?? 'unknown');

const mismatches = [];
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
if (fs.readFileSync(path.join(ROOT, 'public/data/poe2-craft-db.json'), 'utf8') !== JSON.stringify(buildCraftDb()) + '\n') {
  mismatches.push('Craft database differs from the pinned bundle or Korean dictionaries. Run scripts/extract-pob2-craft-db.mjs.');
}

const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/pob2CodecClasses.json'), 'utf8'));
if (registry.version !== treeVer) {
  mismatches.push(`XML class registry version (${registry.version}) != tree version (${treeVer})`);
}

if (!ALLOWED_REPOS.has(pin.repo)) {
  mismatches.push(`PIN.json repo (${pin.repo}) is not an allowed PoB2 source (${[...ALLOWED_REPOS].join(', ')})`);
}
if (!/^[0-9a-f]{40}$/.test(pin.commit)) {
  mismatches.push('PIN.json commit is not a full 40-character SHA');
} else {
  resolvePob2Source(pin, {});
}
if (treeVer !== codecVer) {
  mismatches.push(`public/data/poe2-tree.json version (${treeVer}) != pob2XmlCodec POB2_TREE_VERSION (${codecVer})`);
}
if (treeVer !== syncDefault) {
  mismatches.push(`public/data/poe2-tree.json version (${treeVer}) != sync-pob2-data.mjs default (${syncDefault})`);
}
if (!codecSupported.includes(`'${treeVer}'`)) {
  mismatches.push(`POB2_TREE_VERSIONS (${codecSupported}) does not include '${treeVer}'`);
}
if (gemsVer !== treeVer) {
  mismatches.push(`public/data/poe2-gems.json version (${gemsVer}) != tree version (${treeVer})`);
}
if (socketablesVer !== treeVer) {
  mismatches.push(`public/data/poe2-socketables.json version (${socketablesVer}) != tree version (${treeVer})`);
}
for (const [name, data] of [['tree', runtime10Tree], ['gems', runtime10Gems], ['socketables', runtime10Socketables]]) {
  if (data.version !== '1_0') mismatches.push(`versioned 1.0 ${name} data reports ${data.version}`);
  if (data.calculation?.gameVersion !== '1.0.1.2.2') mismatches.push(`versioned 1.0 ${name} data lacks pinned 1.0.1.2.2 provenance`);
}
for (const [name, expected] of Object.entries(runtime10Manifest.files ?? {})) {
  const bytes = fs.readFileSync(path.join(runtime10Dir, name));
  if (bytes.length !== expected.bytes || sha256(bytes) !== expected.sha256) mismatches.push(`versioned 1.0 runtime hash mismatch: ${name}`);
}
const calculable = runtime10Gems.activeSkills.filter((skill) => skill.calculationAvailable !== false);
const weaponRateProfiles = calculable.filter((skill) => skill.weaponPhysicalRateModel);
const calculableSupports = runtime10Gems.supportGems.filter((support) => support.calculationAvailable !== false);
if (runtime10Gems.activeSkills.length !== runtime10Manifest.counts.activeSkills ||
    runtime10Gems.supportGems.length !== runtime10Manifest.counts.supportGems ||
    calculable.length !== runtime10Manifest.counts.calculableActiveSkills ||
    weaponRateProfiles.length !== runtime10Manifest.counts.weaponPhysicalRateSkills ||
    calculableSupports.length !== runtime10Manifest.counts.calculableSupportGems) {
  mismatches.push('versioned 1.0 runtime catalogue counts differ from its manifest');
}
if (calculable.some((skill) => Object.keys(skill.damageMultiplierByLevel ?? {}).length !== 40 || !Number.isFinite(skill.attackSpeedModifierPct))) {
  mismatches.push('a calculable 1.0 attack lacks 40 verified multipliers or attack-speed metadata');
}

console.log(
  `pob2-sync-check: pin=${pin.repo}@${String(pin.commit).slice(0, 7)} tree=${treeVer} gems=${gemsVer} socketables=${socketablesVer} codec=${codecVer} syncDefault=${syncDefault}`,
);
console.log(`pob2-1.0-runtime: catalogue=${runtime10Gems.activeSkills.length} active/${runtime10Gems.supportGems.length} support calculableBaseHits=${calculable.length} weaponRateProfiles=${weaponRateProfiles.length} verifiedSupports=${calculableSupports.length} completeDps=unavailable`);
if (mismatches.length > 0) {
  for (const m of mismatches) console.error(`MISMATCH: ${m}`);
  process.exit(1);
}
console.log('pob2-sync-check: OK (all PoB2 tree version touchpoints match)');
