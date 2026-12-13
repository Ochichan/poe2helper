import { readFileSync, writeFileSync } from 'node:fs';

const dataDir = new URL('../public/data/', import.meta.url);
const readData = name => JSON.parse(readFileSync(new URL(name, dataDir), 'utf8'));
const legacy = readData('poe2-craft-db.json');
const release = readData('poe2-release-craft-db.json');
const legacyNames = new Map(legacy.bases.map(base => [base.id, base.nameKo]));

// Keep release order and duplicate names so shop lookup preserves first-match behavior.
const names = release.bases.map(({ id, nameEn, nameKo }) => ({
  nameEn,
  nameKo: nameKo ?? legacyNames.get(id) ?? null,
}));
const output = new URL('poe2-shop-base-names.json', dataDir);
const bytes = JSON.stringify(names) + '\n';

if (process.argv.includes('--verify')) {
  if (readFileSync(output, 'utf8') !== bytes) {
    throw new Error('Stale shop base names. Run node scripts/generate-shop-base-names.mjs.');
  }
} else {
  writeFileSync(output, bytes);
}
