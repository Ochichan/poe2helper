// Read the native 1.0 tree and local PoB skillGemList export. Run --verify to compare.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { buildCodecClasses } from './sync-pob2-data.mjs';

const { values } = parseArgs({ options: {
  source: { type: 'string' }, generated: { type: 'string' }, verify: { type: 'boolean' },
} });
if (!values.source || !values.generated) throw new Error('Provide --source <PoB2 checkout> and --generated <native export>');
const data = fileURLToPath(new URL('../src/data/', import.meta.url));
function readLua(script, input) {
  return JSON.parse(execFileSync('luajit', ['-e', script, input], {
    env: { ...process.env, LUA_PATH: path.resolve(values.source, 'runtime/lua/?.lua') + ';;' }, encoding: 'utf8',
  }));
}
const classes = readLua('print(require("dkjson").encode(dofile(arg[0]).classes)); os.exit()', path.resolve(values.source, 'src/TreeData/1_0/tree.lua'));
const gems = readLua(`
local ids = {}
for item, gem in pairs(dofile(arg[0])) do
  local effect = assert(gem.grantedEffectId)
  assert(not ids[effect], "ambiguous primary effect " .. effect)
  ids[effect] = gem.gameId or item
end
print(require("dkjson").encode(ids))
os.exit()`, path.resolve(values.generated, 'src/Data/Gems.lua'));
const sorted = Object.fromEntries(Object.keys(gems).sort().map(id => [id, gems[id]]));
for (const [file, object] of [
  ['pob2CodecClasses10.json', buildCodecClasses({ classes }, '1_0')],
  ['pob2CodecGemIds10.json', sorted],
]) {
  const target = path.join(data, file);
  const text = JSON.stringify(object) + '\n';
  if (values.verify) {
    if (text !== readFileSync(target, 'utf8')) throw new Error('Source mismatch for ' + file);
  } else writeFileSync(target, text);
}
console.log(classes.length + ' classes and ' + Object.keys(sorted).length + ' primary gem identifiers');
