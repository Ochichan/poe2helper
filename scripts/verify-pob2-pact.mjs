#!/usr/bin/env node
// Synthetic 1.0 build only. Compare PoB's XML with the editable app's compressed-code → WLP2 → XML path.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { build } from 'esbuild';
import { runSequence } from './pob2-run.mjs';
import { createServerPob2Compute } from '../server/pob2Compute.mjs';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './src/engine/pob2XmlCodec';export {encodePob2BuildCode} from './src/engine/pob2Engine'",
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const codec = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const bundle = Object.fromEntries(['tree','gems','socketables'].map(key =>
  [key, JSON.parse(readFileSync(`public/data/pob2/1_0/poe2-${key}.json`, 'utf8'))]));
const args = {
  class: 'Witch', ascendancy: 'Infernalist', level: 90, nodes: 0,
  ascNodes: 2, keywords: { 'pyromantic pact': 50 },
  groups: [{ active: 'Arc', fullDps: true },
    { active: 'Cast on Elemental Ailment', supports: ['Comet'], fullDps: true }],
  config: { customMods: '+300 to Intelligence\n+200 to Spirit\n1000% increased Spell Damage' },
};
function unwrap(reply) {
  assert.ok(reply.ok, reply.error);
  return reply.result;
}
const run = seq => runSequence(seq).results.map(unwrap);
const { xml } = run([{method:'newBuild'}, {method:'devMakeBuild',args}, {method:'exportXml'}])[2];

async function roundTrip(source) {
  const parsed = await codec.importUniversalBuildCode(deflateSync(source).toString('base64url'), bundle);
  assert.deepEqual(parsed.warnings, []);
  const saved = await codec.importUniversalBuildCode(codec.encodePob2BuildCode(parsed.state), bundle);
  assert.deepEqual(codec.pob2VerificationBlockers(saved.state), []);
  return codec.exportPob2Xml(saved.state, bundle);
}
const cases = {
  original: xml,
  moreMana: xml.replace('+200 to Spirit', '+200 to Spirit\n+1000 to maximum Mana'),
  lowMana: xml.replace('<ConfigSet id="1">', '<ConfigSet id="1"><Input name="wlCurrentMana" number="100"/>'),
  grantOff: xml.replace(/<Skill [^>]*source="Tree:34419"[^>]*>/, tag => tag.replace('enabled="true"', 'enabled="false"')),
  noNode: xml.replace(/nodes="[^"]+"/, 'nodes="24135,32699,54447"')
    .replace(/<Skill [^>]*source="Tree:34419"[^>]*>[\s\S]*?<\/Skill>/, ''),
  selectedComet: xml.replace('mainSocketGroup="1"', 'mainSocketGroup="2"')
    .replace('label="Cast on Elemental Ailment" mainActiveSkill="1"', 'label="Cast on Elemental Ailment" mainActiveSkill="2"'),
  repeat: xml,
};
const inputs = [];
for (const source of Object.values(cases)) inputs.push(source, await roundTrip(source));
const desktop = run(inputs.flatMap(xml => [{method:'loadBuild',args:{xml}}, {method:'outputs'}]));
const web = createServerPob2Compute({ enabled:true, timeoutMs:60000 });
const evidence = {};
const previews = {};
function metrics(out) {
  const comet = out.fullDps.skills.find(s => s.name === 'Comet');
  assert.equal(comet?.trigger, 'Cast on Elemental Ailment');
  assert.ok(comet.dps > 0);
  return {
    skill:out.mainSkill.skillId, mana:out.player.Mana, current:out.pact?.currentMana ?? null,
    extraFirePct:out.pact?.extraFirePct ?? null, cost:out.player.ManaCost, hit:out.player.FireHitAverage,
    mainDps:out.player.TotalDPS, combinedDps:out.player.CombinedDPS, cometDps:comet.dps, fullDps:out.player.FullDPS,
  };
}
function same(expected, actual, label) {
  for (const [key, value] of Object.entries(expected)) {
    if (typeof value === 'number') {
      assert.ok(Number.isFinite(actual[key]) && Math.abs(actual[key]-value) <= 1e-7 * Math.max(1,Math.abs(value)),
        `${label} ${key} ${actual[key]} vs ${value}`);
    } else assert.equal(actual[key], value, label + ' ' + key);
  }
}
try {
  for (const [i, input] of inputs.entries()) {
    const name = Object.keys(cases)[Math.floor(i/2)];
    const native = metrics(desktop[2*i+1]);
    unwrap(JSON.parse(await web.call('loadBuild', JSON.stringify({xml:input}))));
    const wasm = metrics(unwrap(JSON.parse(await web.call('outputs'))));
    same(native, wasm, name + ' WASM');
    if (i % 2) same(evidence[name], native, name + ' round trip');
    else evidence[name] = native;
  }
  for (const [mode, from, to] of [['remove','original','noNode'], ['add','noNode','original']]) {
    const seq = [
      {method:'loadBuild', args:{xml:cases[from]}},
      {method:'nodePower', args:{nodeIds:[34419], mode, fullDps:true}},
      {method:'outputs'},
    ];
    const native = run(seq);
    const wasm = [];
    for (const {method, args} of seq) wasm.push(unwrap(JSON.parse(await web.call(method, JSON.stringify(args)))));
    for (const [, preview, live] of [native, wasm]) {
      same(evidence[from], metrics(live), mode + ' preserves loaded build');
      assert.equal(preview.results.length, 1);
      const delta = preview.results[0].deltas;
      const expected = {
        CombinedDPS: evidence[to].combinedDps - evidence[from].combinedDps,
        FullDPS: evidence[to].fullDps - evidence[from].fullDps,
      };
      same(expected, delta, mode + ' versus reloading the changed tree');
      previews[mode] = { expected, predicted: { CombinedDPS: delta.CombinedDPS, FullDPS: delta.FullDPS } };
    }
  }
} finally { web.close(); }
assert.equal(evidence.noNode.extraFirePct, null);
// PoE2 1.0.1 changed Infernalist small node 24135 from 8% to 3% increased maximum Mana (1051 / 2081 max mana).
assert.equal(evidence.original.extraFirePct, 80);
assert.equal(evidence.moreMana.extraFirePct, 160);
assert.equal(evidence.lowMana.extraFirePct, 4);
assert.equal(evidence.grantOff.extraFirePct, null);
assert.equal(evidence.selectedComet.skill, 'CometPlayer');
assert.ok(evidence.moreMana.mainDps > evidence.original.mainDps && evidence.original.mainDps > evidence.lowMana.mainDps);
assert.ok(evidence.moreMana.cost > evidence.original.cost && evidence.original.cost > evidence.lowMana.cost);
same(evidence.original, evidence.repeat, 'A → B → A');
console.log(JSON.stringify({ pin:JSON.parse(readFileSync('src-tauri/pob2/PIN.json')).commit,
  scenarios:Object.keys(cases).length, vmComparisons:inputs.length, roundTrips:inputs.length/2, evidence, previews }, null, 2));
