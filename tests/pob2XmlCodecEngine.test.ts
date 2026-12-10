import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State, createInitialPob2State } from '../src/data/pob2Defaults';
import { POB2_ABSENT_GEM_IDS, exportPob2Xml, exportPob2XmlDetailed, parsePob2Xml } from '../src/engine/pob2XmlCodec';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { SkillLinkSetup } from '../src/types/pob2';

/** These tests run the real PoB2 engine through `scripts/pob2-run.mjs`, so they need a LuaJIT binary. */
const hasLuajit = ['luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit'].some((bin) => spawnSync(bin, ['-v']).status === 0);

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

interface Outputs {
  player: Record<string, unknown>;
  minion: Record<string, unknown> | null;
  mainSkill: { name: string; socketGroup: number };
  warnings: string[];
  notCounted: unknown[];
  socketGroups: Array<{ displaySkillName: string; gems: Array<{ nameSpec: string; isSupport: boolean }> }>;
}

const run = promisify(execFile);

/** Loads each XML into one engine VM and returns the load summary and `outputs` of each. */
async function runEngine(xmls: string[]): Promise<Array<{ itemCount: number; outputs: Outputs }>> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pob2-codec-test-'));
  try {
    const seq = xmls.flatMap((xml) => [{ method: 'loadBuild', args: { xml } }, { method: 'outputs', args: {} }]);
    const seqFile = path.join(dir, 'seq.json');
    fs.writeFileSync(seqFile, JSON.stringify(seq));
    const { stdout } = await run('node', [path.join(ROOT, 'scripts', 'pob2-run.mjs'), '--seq', seqFile], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
    type EngineCallReply = {
      ok: boolean;
      result?: { summary?: { itemCount: number } } & Partial<Outputs>;
      error?: string;
    };
    const results = JSON.parse(stdout) as EngineCallReply[];
    return xmls.map((_, idx) => {
      const load = results[idx * 2];
      const outputs = results[idx * 2 + 1];
      if (!load.ok || !outputs.ok || !load.result?.summary || !outputs.result) {
        throw new Error(`engine call failed: ${JSON.stringify(load.ok ? outputs : load).slice(0, 300)}`);
      }
      return { itemCount: load.result.summary.itemCount, outputs: outputs.result as Outputs };
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const numbers = (map: Record<string, unknown> | null | undefined): Record<string, number> =>
  Object.fromEntries(Object.entries(map ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === 'number'));

function differences(a: Outputs, b: Outputs): string[] {
  const out: string[] = [];
  for (const section of ['player', 'minion'] as const) {
    const left = numbers(a[section]);
    const right = numbers(b[section]);
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const x = left[key];
      const y = right[key];
      const same = x === y || (x !== undefined && y !== undefined && Math.abs(x - y) <= 1e-6 * Math.max(Math.abs(x), Math.abs(y)));
      if (!same) out.push(`${section}.${key}: ${x} -> ${y}`);
    }
  }
  return out;
}

describe.skipIf(!hasLuajit)('against the real PoB2 engine', () => {
  const fixtureFiles = [
    ...fs.readdirSync(path.join(ROOT, 'tests/fixtures/pob2')).filter((f) => f.endsWith('.xml')).map((f) => `tests/fixtures/pob2/${f}`),
    ...fs.readdirSync(path.join(ROOT, 'tests/fixtures/pob2-codec')).filter((f) => f.endsWith('.xml')).map((f) => `tests/fixtures/pob2-codec/${f}`),
  ];

  it('keeps every numeric stat of a PoB2 build through import and export', async () => {
    expect(fixtureFiles).toHaveLength(11);
    const originals = fixtureFiles.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8'));
    const exported = originals.map((xml) => exportPob2Xml(parsePob2Xml(xml, bundle)!, bundle));
    const results = await runEngine([...originals, ...exported]);
    fixtureFiles.forEach((file, idx) => {
      expect(Object.keys(numbers(results[idx].outputs.player)).length, file).toBeGreaterThan(500);
      expect(differences(results[idx].outputs, results[idx + fixtureFiles.length].outputs), file).toEqual([]);
    });
  }, 120_000);

  it('exports an app build to a file that PoB2 loads with every item', async () => {
    const state = createInitialPob2State();
    const [direct] = await runEngine([exportPob2Xml(state, bundle)]);
    expect(direct.itemCount).toBe(10);
  }, 60_000);

  it('calculates real non-trivial PoB2 DPS on the fresh app startup build with zero warnings', async () => {
    const startup = createAppStartupPob2State();
    const detailed = exportPob2XmlDetailed(startup, bundle);
    expect(detailed.warnings).toEqual([]);
    const [direct] = await runEngine([detailed.xml]);
    expect(direct.itemCount).toBe(10);
    expect(Number(direct.outputs.player.TotalDPS ?? 0)).toBeGreaterThan(500);
    expect(Number(direct.outputs.player.Life ?? 0)).toBeGreaterThan(1000);
  }, 60_000);

  it('keeps the 10 items of the default build when old XML with Korean item text is imported and exported', async () => {
    const old = fs.readFileSync(path.join(ROOT, 'tests/fixtures/pob2-codec/baseline-format/default.xml'), 'utf8');
    expect(/[가-힣]/.test(old)).toBe(true);
    const again = exportPob2Xml(parsePob2Xml(old, bundle)!, bundle);
    const [result] = await runEngine([again]);
    expect(result.itemCount).toBe(10);
  }, 60_000);

  it('preserves support-granted active skill indexing when an interleaved support is edited', async () => {
    const fixture = fs.readFileSync(path.join(ROOT, 'tests/fixtures/pob2-codec/sorceress-stormweaver.xml'), 'utf8');
    const skillsAt = fixture.indexOf('<Skills ');
    const groupAt = fixture.indexOf('<Skill ', skillsAt);
    const groupEnd = fixture.indexOf('</Skill>', groupAt) + '</Skill>'.length;
    const group = `<Skill label="Triggered active order" enabled="true" includeInFullDPS="true" mainActiveSkill="3" mainActiveSkillCalcs="3">
      <Gem nameSpec="Arc" skillId="ArcPlayer" level="20" quality="0" enabled="true"/>
      <Gem nameSpec="Elemental Discharge" skillId="SupportElementalDischargePlayer" level="1" quality="0" enabled="true"/>
      <Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true"/>
      <Gem nameSpec="Frostbolt" skillId="FrostboltPlayer" level="20" quality="0" enabled="true"/>
    </Skill>`;
    const source = fixture.slice(0, groupAt) + group + fixture.slice(groupEnd);
    const imported = parsePob2Xml(source, bundle)!;
    const first = imported.skills[0];
    expect(first.supportIds).toEqual(['SupportElementalDischargePlayer']);
    const edited = {
      ...imported,
      skills: [{ ...first, supportQualities: [10] }, ...imported.skills.slice(1)],
    };
    const exported = exportPob2Xml(edited, bundle);
    expect(exported.indexOf('skillId="SupportElementalDischargePlayer"')).toBeLessThan(
      exported.indexOf('skillId="SparkPlayer"'),
    );
    expect(exported).toMatch(/<Skill [^>]*mainActiveSkill="3"[^>]*mainActiveSkillCalcs="3"/);
    const removed = exportPob2Xml(
      {
        ...imported,
        skills: [{ ...first, supportIds: [], linkSockets: 2 as const }, ...imported.skills.slice(1)],
      },
      bundle,
    );
    expect(removed).toMatch(/<Skill [^>]*mainActiveSkill="2"[^>]*mainActiveSkillCalcs="2"/);
    const replaced = exportPob2Xml(
      {
        ...imported,
        skills: [
          { ...first, supportIds: ['SupportElementalFocusPlayer'], linkSockets: 2 as const },
          ...imported.skills.slice(1),
        ],
      },
      bundle,
    );
    expect(replaced).toMatch(/<Skill [^>]*mainActiveSkill="2"[^>]*mainActiveSkillCalcs="2"/);
    const disabled = exportPob2Xml(
      {
        ...imported,
        skills: [{ ...first, disabledSupportIndices: [0] }, ...imported.skills.slice(1)],
      },
      bundle,
    );
    expect(disabled).toMatch(/<Skill [^>]*mainActiveSkill="2"[^>]*mainActiveSkillCalcs="2"/);

    const [before, after, afterRemoval, afterReplacement, afterDisable] = await runEngine([
      source,
      exported,
      removed,
      replaced,
      disabled,
    ]);
    expect(after.outputs.warnings).toEqual(before.outputs.warnings);
    expect(before.outputs.mainSkill.name).toBe('Spark');
    expect(after.outputs.mainSkill.name).toBe('Spark');
    expect(afterRemoval.outputs.mainSkill.name).toBe('Spark');
    expect(afterReplacement.outputs.mainSkill.name).toBe('Spark');
    expect(afterDisable.outputs.mainSkill.name).toBe('Spark');
    expect(after.outputs.socketGroups[0].displaySkillName).toBe('Spark');
    expect(afterRemoval.outputs.socketGroups[0].displaySkillName).toBe('Spark');
    expect(afterReplacement.outputs.socketGroups[0].displaySkillName).toBe('Spark');
    expect(afterDisable.outputs.socketGroups[0].displaySkillName).toBe('Spark');
  }, 60_000);

  it('follows a retained active-granting support when it moves around another active gem', async () => {
    const fixture = fs.readFileSync(path.join(ROOT, 'tests/fixtures/pob2-codec/sorceress-stormweaver.xml'), 'utf8');
    const skillsAt = fixture.indexOf('<Skills ');
    const groupAt = fixture.indexOf('<Skill ', skillsAt);
    const groupEnd = fixture.indexOf('</Skill>', groupAt) + '</Skill>'.length;
    const group = `<Skill label="Moved active grant" enabled="true" mainActiveSkill="2" mainActiveSkillCalcs="2">
      <Gem nameSpec="Arc" skillId="ArcPlayer" level="20" quality="0" enabled="true"/>
      <Gem nameSpec="Elemental Discharge" skillId="SupportElementalDischargePlayer" level="1" quality="0" enabled="true" triggerMarker="keep"/>
      <Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true"/>
      <Gem nameSpec="Pierce III" skillId="SupportPiercePlayerThree" level="1" quality="0" enabled="true"/>
    </Skill>`;
    const source = fixture.slice(0, groupAt) + group + fixture.slice(groupEnd);
    const imported = parsePob2Xml(source, bundle)!;
    const first = imported.skills[0];
    const moved = exportPob2Xml(
      {
        ...imported,
        skills: [
          { ...first, supportIds: ['SupportPiercePlayerThree', 'SupportElementalDischargePlayer'] },
          ...imported.skills.slice(1),
        ],
      },
      bundle,
    );
    expect(moved).toMatch(/<Skill [^>]*mainActiveSkill="3"[^>]*mainActiveSkillCalcs="3"/);
    expect(moved).toMatch(/skillId="SupportElementalDischargePlayer"[^>]*triggerMarker="keep"/);
    const [before, after] = await runEngine([source, moved]);
    expect(before.outputs.mainSkill.name).toBe('Elemental Discharge');
    expect(after.outputs.mainSkill.name).toBe('Elemental Discharge');
  }, 60_000);

  it('keeps independent sidebar and calculation selections across support edits', async () => {
    const fixture = fs.readFileSync(path.join(ROOT, 'tests/fixtures/pob2-codec/sorceress-stormweaver.xml'), 'utf8');
    const start = fixture.indexOf('<Skill ', fixture.indexOf('<Skills '));
    const end = fixture.indexOf('</Skill>', start) + '</Skill>'.length;
    const discharge = 'SupportElementalDischargePlayer';
    const pierce = 'SupportPiercePlayerThree';
    const sourceXml = (main: number, calcs: number) => fixture.slice(0, start) +
      `<Skill label="Effect order" enabled="true" mainActiveSkill="${main}" mainActiveSkillCalcs="${calcs}">
        <Gem nameSpec="Shattering Palm" skillId="ShatteringPalmPlayer" level="20" quality="0" enabled="true"/>
        <Gem nameSpec="Elemental Discharge" skillId="${discharge}" level="1" quality="0" enabled="true"/>
        <Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true"/>
        <Gem nameSpec="Pierce III" skillId="${pierce}" level="1" quality="0" enabled="true"/>
        <Gem nameSpec="Fireball" skillId="FireballPlayer" level="20" quality="0" enabled="true"/>
      </Skill>` + fixture.slice(end);

    const original = ['Shattering Palm', 'Freezing Explosion', 'Elemental Discharge', 'Spark', 'Fireball'];
    const withoutGrant = original.filter(name => name !== 'Elemental Discharge');
    const moved = ['Shattering Palm', 'Freezing Explosion', 'Spark', 'Elemental Discharge', 'Fireball'];
    const edits: [Partial<SkillLinkSetup>, string[]][] = [
      [{ supportQualities: [10, 0] }, original],
      [{ disabledSupportIndices: [0] }, withoutGrant],
      [{ supportIds: [pierce] }, withoutGrant],
      [{ supportIds: ['SupportElementalFocusPlayer', pierce] }, withoutGrant],
      [{ supportIds: [pierce, discharge] }, moved],
      [{ linkSockets: 2 }, original],
      [{ supportIds: [] }, withoutGrant],
    ];
    const engineInputs = original.map((_, i) => sourceXml(i + 1, 1));
    const expectedNames = [...original];
    for (const [i, main] of original.entries()) {
      for (const [j, calcs] of original.entries()) {
        const state = parsePob2Xml(sourceXml(i + 1, j + 1), bundle)!;
        for (const [edit, order] of edits) {
          const xml = exportPob2Xml({
            ...state,
            skills: [{ ...state.skills[0], ...edit }, ...state.skills.slice(1)],
          }, bundle);
          const selectedIndex = (name: string) => Math.max(1, order.indexOf(name) + 1);
          const group = xml.match(/<Skill [^>]*>/)![0];
          expect(group).toContain(`mainActiveSkill="${selectedIndex(main)}"`);
          expect(group).toContain(`mainActiveSkillCalcs="${selectedIndex(calcs)}"`);
          if (j === 0) {
            engineInputs.push(xml);
            expectedNames.push(order[selectedIndex(main) - 1]);
          }
        }
      }
    }
    const calculated = await runEngine(engineInputs);
    expect(calculated.map(({ outputs }) => outputs.mainSkill.name)).toEqual(expectedNames);
  }, 120_000);

  it('resolves every gem of the app data except the ones the codec names as absent', async () => {
    const base = createInitialPob2State();
    const entries = [
      ...bundle.gems.activeSkills.map((g) => ({ kind: 'active' as const, id: g.id })),
      ...bundle.gems.supportGems.map((g) => ({ kind: 'support' as const, id: g.id })),
    ];
    const setup = (id: string, active: string, supports: string[]): SkillLinkSetup => ({
      ...base.skills[0],
      id,
      nameKo: id,
      activeSkillId: active,
      supportIds: supports,
      linkSockets: Math.max(2, supports.length + 1) as 2,
      supportLevels: undefined,
      supportQualities: undefined,
      disabledSupportIndices: undefined,
      includeInFullDps: false,
    });
    // PoB2 gets slower with every socket group of one build, so the gems go in as batches of 40 groups.
    const batches: Array<typeof entries> = [];
    for (let i = 0; i < entries.length; i += 40) batches.push(entries.slice(i, i + 40));
    const files = batches.map((batch) => {
      const skills = batch.map((e, i) => (e.kind === 'active' ? setup(`g${i}`, e.id, []) : setup(`g${i}`, 'SparkPlayer', [e.id])));
      return exportPob2XmlDetailed({ ...base, skills, activeSkillSetupId: skills[0].id }, bundle);
    });
    const results = await runEngine(files.map((f) => f.xml));
    const unknown = new Set<string>();
    batches.forEach((batch, bi) => {
      const { outputs } = results[bi];
      for (const w of outputs.warnings) {
        const m = /^Socket group (\d+): (Unrecognised|Ambiguous) gem name/.exec(w);
        if (m) unknown.add(batch[Number(m[1]) - 1].id);
      }
      batch.forEach((e, i) => {
        if (POB2_ABSENT_GEM_IDS.has(e.id)) return;
        const gem = outputs.socketGroups[i].gems[e.kind === 'active' ? 0 : 1];
        expect(gem, e.id).toBeDefined();
        if (e.kind === 'support') expect(gem.isSupport, e.id).toBe(true);
      });
    });
    expect([...unknown].sort()).toEqual([...POB2_ABSENT_GEM_IDS].sort());
    const warned = files.flatMap((f) => f.warnings).filter((w) => w.includes('PoB2 0.5 데이터에 없는 젬'));
    expect(warned).toHaveLength(POB2_ABSENT_GEM_IDS.size);
  }, 180_000);
});
