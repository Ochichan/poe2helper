#!/usr/bin/env node
/**
 * Checks consistency across all embedded PoB2 version touchpoints so switching
 * from 0_5 -> 1_0 on launch day catches any stale constant immediately.
 */
import fs from 'node:fs';
import { buildCraftDb } from './extract-pob2-craft-db.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_TREE_VERSION, resolvePob2Source } from './sync-pob2-data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXPECTED_REPO = 'Ochichan/PathOfBuilding-PoE2';

const pin = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri/pob2/PIN.json'), 'utf8'));
const tree = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/poe2-tree.json'), 'utf8'));
const gems = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/poe2-gems.json'), 'utf8'));
const socketables = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/poe2-socketables.json'), 'utf8'));
const codecSrc = fs.readFileSync(path.join(ROOT, 'src/engine/pob2XmlCodec.ts'), 'utf8');

const codecVer = /export const POB2_TREE_VERSION = '([^']+)'/.exec(codecSrc)?.[1] ?? 'unknown';
const codecSupported = /const POB2_TREE_VERSIONS = \[([^\]]+)\]/.exec(codecSrc)?.[1] ?? '';
const syncDefault = DEFAULT_TREE_VERSION;
const treeVer = String(tree.version ?? 'unknown');
const gemsVer = String(gems.version ?? 'unknown');
const socketablesVer = String(socketables.version ?? 'unknown');

const mismatches = [];
const gemDisplay = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/pob2GemDisplay.json'), 'utf8'));
if (gemDisplay.commit !== pin.commit) {
  mismatches.push('Gem display indices differ from the pinned PoB2 commit. Run node scripts/extract-pob2-gem-display.mjs.');
}
if (fs.readFileSync(path.join(ROOT, 'public/data/poe2-craft-db.json'), 'utf8') !== JSON.stringify(buildCraftDb()) + '\n') {
  mismatches.push('Craft database differs from the pinned bundle or Korean dictionaries. Run scripts/extract-pob2-craft-db.mjs.');
}

const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/pob2CodecClasses.json'), 'utf8'));
if (registry.version !== treeVer) {
  mismatches.push(`XML class registry version (${registry.version}) != tree version (${treeVer})`);
}

if (pin.repo !== EXPECTED_REPO) {
  mismatches.push(`PIN.json repo (${pin.repo}) != maintained fork (${EXPECTED_REPO})`);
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

console.log(
  `pob2-sync-check: pin=${pin.repo}@${String(pin.commit).slice(0, 7)} tree=${treeVer} gems=${gemsVer} socketables=${socketablesVer} codec=${codecVer} syncDefault=${syncDefault}`,
);
if (mismatches.length > 0) {
  for (const m of mismatches) console.error(`MISMATCH: ${m}`);
  process.exit(1);
}
console.log('pob2-sync-check: OK (all PoB2 tree version touchpoints match)');
