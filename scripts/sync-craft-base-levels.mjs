// RePoE's export of the 0.5.5.10 client. Only join identical metadata IDs and English names.
import { writeFileSync } from 'node:fs';
const revision = '4eb0262760c83dde068921479bfa689bb9d576cd';
const source = `https://raw.githubusercontent.com/repoe-fork/poe2/${revision}/data/base_items.json`;
const response = await fetch(source, { signal: AbortSignal.timeout(30_000) });
if (!response.ok) throw new Error(source + ' HTTP ' + response.status);
const rows = Object.entries(await response.json()).filter(([, row]) =>
  Number.isInteger(row.drop_level) && row.drop_level > 0 && typeof row.name === 'string');
if (!rows.length) throw new Error('RePoE has no equipment drop levels');
const entries = Object.fromEntries(rows.map(([id, row]) => [id, [row.name, row.drop_level]]));
writeFileSync(new URL('./data/craft-base-levels.json', import.meta.url), JSON.stringify({ source, entries }) + '\n');
