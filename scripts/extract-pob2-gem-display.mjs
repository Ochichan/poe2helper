// Regenerate after updating the pinned PoB2 bundle. Requires LuaJIT.
import { readFileSync, writeFileSync } from 'node:fs';
import { runSequence } from './pob2-run.mjs';

const pin = JSON.parse(readFileSync(new URL('../src-tauri/pob2/PIN.json', import.meta.url)));
const { results: [response] } = runSequence([{ method: '_gemDisplayEffects' }]);
if (!response.ok) throw new Error(response.error);
const layouts = Object.entries(response.result).sort(([a], [b]) => a.localeCompare(b, 'en')).map(([slots, keys]) => ({
  positions: slots ? slots.split(',').map(Number) : [],
  keys: keys.sort(),
}));
const data = { commit: pin.commit, layouts };
writeFileSync(new URL('../src/data/pob2GemDisplay.json', import.meta.url), JSON.stringify(data) + '\n');
