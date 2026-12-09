#!/usr/bin/env node
/**
 * Checks consistency across all embedded PoB2 version touchpoints so switching
 * from 0_5 -> 1_0 on launch day catches any stale constant immediately.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const pin = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri/pob2/PIN.json'), 'utf8'));
const tree = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/poe2-tree.json'), 'utf8'));
const codecSrc = fs.readFileSync(path.join(ROOT, 'src/engine/pob2XmlCodec.ts'), 'utf8');
const syncSrc = fs.readFileSync(path.join(ROOT, 'scripts/sync-pob2-data.mjs'), 'utf8');

const codecVer = /export const POB2_TREE_VERSION = '([^']+)'/.exec(codecSrc)?.[1] ?? 'unknown';
const codecSupported = /const POB2_TREE_VERSIONS = \[([^\]]+)\]/.exec(codecSrc)?.[1] ?? '';
const syncDefault = /process\.env\.POB2_TREE_VERSION \|\| '([^']+)'/.exec(syncSrc)?.[1] ?? 'unknown';
const treeVer = String(tree.version ?? 'unknown');

const mismatches = [];
if (treeVer !== codecVer) {
  mismatches.push(`public/data/poe2-tree.json version (${treeVer}) != pob2XmlCodec POB2_TREE_VERSION (${codecVer})`);
}
if (treeVer !== syncDefault) {
  mismatches.push(`public/data/poe2-tree.json version (${treeVer}) != sync-pob2-data.mjs default (${syncDefault})`);
}
if (!codecSupported.includes(`'${treeVer}'`)) {
  mismatches.push(`POB2_TREE_VERSIONS (${codecSupported}) does not include '${treeVer}'`);
}

console.log(`pob2-sync-check: pin=${pin.repo}@${String(pin.commit).slice(0, 7)} tree=${treeVer} codec=${codecVer} syncDefault=${syncDefault}`);
if (mismatches.length > 0) {
  for (const m of mismatches) console.error(`MISMATCH: ${m}`);
  process.exit(1);
}
console.log('pob2-sync-check: OK (all PoB2 tree version touchpoints match)');
