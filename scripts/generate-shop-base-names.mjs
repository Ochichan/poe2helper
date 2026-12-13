import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = new URL('../public/data/', import.meta.url);
const readData = name => JSON.parse(readFileSync(new URL(name, dataDir), 'utf8'));

export const shopNamesFile = 'poe2-shop-base-names.json';

export function shopBaseNames({
  release = readData('poe2-release-craft-db.json'),
  legacy = readData('poe2-craft-db.json'),
} = {}) {
  const legacyNames = new Map(legacy.bases.map(base => [base.id, base.nameKo]));
  // Preserve order and duplicates for localizedBaseName's first-match rule.
  return release.bases.map(({ id, nameEn, nameKo }) => ({
    nameEn,
    nameKo: nameKo ?? legacyNames.get(id) ?? null,
  }));
}

export function syncShopBaseNames(inputs) {
  const output = new URL(shopNamesFile, dataDir);
  const bytes = JSON.stringify(shopBaseNames(inputs)) + '\n';
  if (process.argv.includes('--verify')) {
    if (readFileSync(output, 'utf8') !== bytes) {
      throw new Error('Stale shop base names. Run node scripts/generate-shop-base-names.mjs.');
    }
  } else {
    writeFileSync(output, bytes);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) syncShopBaseNames();
