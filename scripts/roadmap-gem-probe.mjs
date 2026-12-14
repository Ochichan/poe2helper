// Run against the shipped PoB2 bundle.
// Note: tests/pob2XmlCodecNative10.test.ts uses POB2_1_0_QA_SRC pointing at a separate locally extracted host
// where "Spark" can be ambiguous; this script verifies exact gemId/skillId handling on the shipped bundle itself.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { runSequence } from './pob2-run.mjs';

const code = buildSync({
  stdin: {
    contents: `
      export { createAppStartupPob2State } from './src/data/pob2Defaults';
      export { exportPob2Xml } from './src/engine/pob2XmlCodec';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});

const { createAppStartupPob2State, exportPob2Xml } = await import(
  'data:text/javascript;base64,' + Buffer.from(code.outputFiles[0].contents).toString('base64')
);

const readData = (name) => JSON.parse(readFileSync(`public/data/pob2/1_0/poe2-${name}.json`, 'utf8'));
const state = createAppStartupPob2State();
const gemId = 'Metadata/Items/Gems/SkillGemSpark';
const skillId = 'SparkPlayer';

const xml = exportPob2Xml(
  {
    ...state,
    treeVersion: '1_0',
    allocatedNodeIds: [],
    weaponSetNodes: undefined,
    skills: [{ ...state.skills[0], id: 'spark', nameKo: 'Spark', activeSkillId: skillId, supportIds: [] }],
    activeSkillSetupId: 'spark',
  },
  {
    tree: readData('tree'),
    gems: readData('gems'),
    socketables: readData('socketables'),
  },
);
assert.ok(xml.includes(`skillId="${skillId}" gemId="${gemId}"`));

const makeBuild = (ids) => ({
  method: 'devMakeBuild',
  args: {
    class: 'Warrior',
    ascendancy: 'Titan',
    level: 85,
    nodes: 0,
    ascNodes: 0,
    main: 1,
    groups: [{ active: 'Spark', supports: [], fullDps: true, ...ids }],
  },
});

const { results } = runSequence([
  { method: 'loadBuild', args: { xml } },
  { method: 'outputs' },
  { method: 'exportXml' },
  makeBuild({}),
  { method: 'outputs' },
  makeBuild({ activeSkillId: skillId, activeGemId: gemId }),
  { method: 'outputs' },
]);

for (const reply of results) {
  assert.ok(reply.ok, reply.error);
}
const rows = results.map((r) => r.result);

assert.match(
  rows[2].xml,
  /<Gem [^>]*gemId="Metadata\/Items\/Gems\/SkillGemSpark"[^>]*skillId="SparkPlayer"/,
);
for (const index of [1, 4, 6]) {
  assert.equal(rows[index].mainSkill.name, 'Spark');
  assert.equal(rows[index].mainSkill.skillId, skillId);
}

console.log(
  JSON.stringify(
    {
      engine: JSON.parse(readFileSync('src-tauri/pob2/PIN.json', 'utf8')).commit,
      input: 'shipped bundle',
      exportedGemId: gemId,
      codec: rows[1].mainSkill,
      nameOnly: rows[4].mainSkill,
      explicitIds: rows[6].mainSkill,
      diagnostics: [rows[3].diag, rows[5].diag],
    },
    null,
    2,
  ),
);
