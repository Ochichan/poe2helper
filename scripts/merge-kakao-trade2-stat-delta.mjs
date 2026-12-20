#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'public', 'data', 'poe2-kakao-stats-ko.json');
const inputs = process.argv.slice(2);
if (inputs.length === 0) throw new Error('Pass one or more reviewed Trade2 delta.json files.');

const payload = JSON.parse(fs.readFileSync(target, 'utf8'));
const byId = new Map(payload.pairs.map((entry) => [entry.id, entry]));
let added = 0;
for (const input of inputs) {
  const delta = JSON.parse(fs.readFileSync(path.resolve(input), 'utf8'));
  if ((delta.removed?.length ?? 0) > 0 || (delta.edited?.length ?? 0) > 0) {
    throw new Error(`Refusing non-additive Trade2 delta: ${input}`);
  }
  for (const entry of delta.added ?? []) {
    const previous = byId.get(entry.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(entry)) {
      throw new Error(`Conflicting Trade2 stat translation for ${entry.id}`);
    }
    if (!previous) {
      byId.set(entry.id, entry);
      added++;
    }
  }
}

payload.pairs = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
payload.count = payload.pairs.length;
fs.writeFileSync(target, `${JSON.stringify(payload)}\n`);
console.log(`merged ${added} additive Trade2 stat pairs; canonical total ${payload.count}`);
