// Run from the project root. stdout is a portable evidence record, never raw player data.
import { createHash } from 'node:crypto';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { arch, platform, release } from 'node:os';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { runSequence } from './pob2-run.mjs';

const start = performance.now();
const read = (file) => readFileSync(file, 'utf8');
const json = (file) => JSON.parse(read(file));
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const code = buildSync({
  stdin: {
    contents: `
  export {parseOfficialBuildJson,serializeOfficialBuildJson} from './src/engine/buildCalcEngine';
  export {parsePob2Xml,exportPob2Xml} from './src/engine/pob2XmlCodec';
`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const api = await import(
  'data:text/javascript;base64,' + Buffer.from(code.outputFiles[0].contents).toString('base64')
);
function verifyGuides(files, migrate = false) {
  let conversions = 0;
  const sums = { passives: 0, skills: 0, inventory_slots: 0 };
  const sha256 = files.map((file) => {
    const text = read(file);
    const source = JSON.parse(text);
    const imported = api.parseOfficialBuildJson(text);
    assert.ok(imported);
    const exported = JSON.parse(api.serializeOfficialBuildJson(imported));
    if (migrate && imported.sourceFormat !== 'ggg-v1') {
      conversions++;
      const reopened = api.parseOfficialBuildJson(JSON.stringify(exported));
      assert.deepEqual(JSON.parse(api.serializeOfficialBuildJson(reopened)), exported);
    } else assert.deepEqual(exported, source);
    for (const k of Object.keys(sums)) sums[k] += source[k]?.length ?? 0;
    return hash(file);
  });
  return { roundtrips: files.length - conversions, conversions, ...sums, sha256: sha256.sort() };
}
const root = process.env.GUIDE_CORPUS_DIR || 'reports/compare-2026-12-14/sources';
const guides = existsSync(root)
  ? verifyGuides(globSync('**/*.build', { cwd: root }).map((f) => root + '/' + f))
  : {
      skipped:
        'Original .build corpus not supplied. Set GUIDE_CORPUS_DIR to a directory with the 23 original files.',
    };
if (!guides.skipped) assert.equal(guides.roundtrips, 23);
const examples = verifyGuides(globSync('docs/build-guides-1.0/*.build'), true);
const bundle = {
  tree: json('public/data/poe2-tree.json'),
  gems: json('public/data/poe2-gems.json'),
  socketables: json('public/data/poe2-socketables.json'),
};
const files = globSync('tests/fixtures/{pob2,pob2-codec}/*.xml').sort();
assert.equal(files.length, 11);
const calls = (seq) =>
  runSequence(seq).results.map((r) => {
    assert.ok(r.ok, r.error);
    return r.result;
  });
const original = files.map(read);
const saved = original.map((xml) => api.exportPob2Xml(api.parsePob2Xml(xml, bundle), bundle));
const results = calls(
  [...original, ...saved].flatMap((xml) => [{ method: 'loadBuild', args: { xml } }, { method: 'outputs' }]),
);
const xml = files.map((path, i) => {
  const a = results[i * 2 + 1],
    b = results[(i + files.length) * 2 + 1];
  let numeric = 0,
    maxRelativeError = 0;
  for (const section of ['player', 'minion']) {
    for (const key of new Set([...Object.keys(a[section] ?? {}), ...Object.keys(b[section] ?? {})])) {
      const x = a[section]?.[key],
        y = b[section]?.[key];
      if (typeof x !== 'number' && typeof y !== 'number') continue;
      numeric++;
      const error = x === y ? 0 : Math.abs(x - y) / Math.max(Math.abs(x), Math.abs(y));
      assert.ok(error <= 1e-6, path + ' ' + key + ' ' + x + ' vs ' + y);
      maxRelativeError = Math.max(maxRelativeError, error);
    }
  }
  assert.ok(numeric > 500);
  return { path, sha256: hash(path), numeric, maxRelativeError };
});
const fixture = 'docs/evidence/1.0-readiness/pob025-siphoning-strike.xml';
const levels = [1, 10, 20, 31, 40];
const batch = calls(
  levels.flatMap((n) => [
    { method: 'loadBuild', args: { xml: read(fixture).replace('level="31"', 'level="' + n + '"') } },
    { method: 'outputs' },
    { method: 'setCalcMode', args: { mode: 'UNBUFFED' } },
    { method: 'calcsSheet' },
  ]),
);
const native = levels.map((gemLevel, i) => {
  const out = batch[4 * i + 1],
    sheet = batch[4 * i + 3];
  const unbuffed = sheet.sections.flatMap((s) =>
    s.subSections.flatMap((ss) => ss.rows.filter((r) => r.label === 'Skill DPS').map((r) => r.cells[0].text)),
  )[0];
  assert.equal(Number(unbuffed), [9.8, 18.9, 30.8, 53.2, 82.6][i]);
  assert.ok(Math.abs(out.player.TotalDPS - [2.45, 4.725, 7.7, 13.3, 20.65][i]) < 1e-6);
  return { gemLevel, unbuffed, effective: out.player.TotalDPS, warnings: out.warnings, skill: out.mainSkill.name };
});
const inputs = [
  fixture,
  'src-tauri/pob2/pob2-bundle.bin',
  'public/data/pob2/1_0/poe2-tree.json',
  'tests/roadmapPlay.test.ts',
  'tests/roadmapGear.test.ts',
  'tests/economyRoadmap.test.ts',
  'tests/fixtures/pob2-ko/expected.json',
];
console.log(
  JSON.stringify(
    {
      at: new Date().toISOString(),
      app: json('package.json').version,
      engine: json('src-tauri/pob2/PIN.json').commit,
      system: [platform(), release(), arch(), process.version],
      elapsedMs: Math.round(performance.now() - start),
      inputs: Object.fromEntries(inputs.map((p) => [p, hash(p)])),
      guides,
      examples,
      xml,
      native,
    },
    null,
    2,
  ),
);
