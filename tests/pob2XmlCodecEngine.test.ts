import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State, createFreshAppStartupPob2State, createInitialPob2State } from '../src/data/pob2Defaults';
import { buildInitialAllocatedNodesForClass } from '../src/engine/pob2Engine';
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
const releaseBundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-socketables.json'), 'utf8')),
};

interface Outputs {
  player: Record<string, unknown>;
  minion: Record<string, unknown> | null;
  warnings: string[];
  notCounted: unknown[];
  socketGroups: Array<{ label: string; gems: Array<{ nameSpec: string; isSupport: boolean }> }>;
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

// Independent sequences have their own temp directories and LuaJIT VMs.
// The three app-build assertions share the same in-flight batch.
describe.skipIf(!hasLuajit)('against the real PoB2 engine', { concurrent: true }, () => {
  const fixtureFiles = [
    ...fs.readdirSync(path.join(ROOT, 'tests/fixtures/pob2')).filter((f) => f.endsWith('.xml')).map((f) => `tests/fixtures/pob2/${f}`),
    ...fs.readdirSync(path.join(ROOT, 'tests/fixtures/pob2-codec')).filter((f) => f.endsWith('.xml')).map((f) => `tests/fixtures/pob2-codec/${f}`),
  ];

  it('loads the fresh 1.0 starter with its generated roots and jewel without gem or requirement warnings', async () => {
    const base = createFreshAppStartupPob2State();
    const initial = buildInitialAllocatedNodesForClass(releaseBundle.tree, base.classId, base.ascendancyId);
    const socketedJewels = { ...base.socketedJewels };
    if (initial.defaultJewelSocketId) socketedJewels[initial.defaultJewelSocketId] = 'jewel-timelost-small';
    const state = { ...base, allocatedNodeIds: initial.allocatedNodeIds, socketedJewels };
    expect(state.allocatedNodeIds.every((id) => Boolean(releaseBundle.tree.nodes[id]))).toBe(true);
    expect(Object.keys(state.socketedJewels).every((id) => Boolean(releaseBundle.tree.nodes[id]))).toBe(true);
    const exported = exportPob2XmlDetailed(state, releaseBundle);
    expect(exported.warnings).toEqual([]);
    const [loaded] = await runEngine([exported.xml]);
    expect(loaded.outputs.warnings).toEqual([]);
    expect(loaded.outputs.socketGroups[0].gems.map((gem) => gem.nameSpec)).toEqual(expect.arrayContaining([
      'Arc', 'Elemental Focus', 'Elemental Penetration', 'Rapid Casting II', 'Considered Casting', 'Supercritical',
    ]));
    expect(Number(loaded.outputs.player.TotalDPS)).toBeGreaterThan(0);
  }, 60_000);

  // Each case still loads its own XML. Keep the VM and its bundle alive only
  // for this batch, and reload the first build to check for state leakage.
  let appBuilds: ReturnType<typeof loadAppBuilds> | undefined;
  async function loadAppBuilds() {
    const initial = exportPob2Xml(createInitialPob2State(), bundle);
    const startup = exportPob2XmlDetailed(createAppStartupPob2State(), bundle);
    const old = fs.readFileSync(path.join(ROOT, 'tests/fixtures/pob2-codec/baseline-format/default.xml'), 'utf8');
    const legacy = exportPob2Xml(parsePob2Xml(old, bundle)!, bundle);
    const [fresh, direct, imported, reloaded] = await runEngine([startup.xml, initial, legacy, startup.xml]);
    expect(reloaded.itemCount).toBe(fresh.itemCount);
    expect(differences(fresh.outputs, reloaded.outputs)).toEqual([]);
    expect(reloaded.outputs.socketGroups).toEqual(fresh.outputs.socketGroups);
    expect(reloaded.outputs.warnings).toEqual(fresh.outputs.warnings);
    return { direct, fresh, imported, old, warnings: startup.warnings };
  }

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
    const { direct } = await (appBuilds ??= loadAppBuilds());
    expect(direct.itemCount).toBe(10);
  }, 60_000);

  it('calculates real non-trivial PoB2 DPS on the fresh app startup build with zero warnings', async () => {
    const { fresh, warnings } = await (appBuilds ??= loadAppBuilds());
    expect(warnings).toEqual([]);
    expect(fresh.itemCount).toBe(10);
    expect(Number(fresh.outputs.player.TotalDPS ?? 0)).toBeGreaterThan(500);
    expect(Number(fresh.outputs.player.Life ?? 0)).toBeGreaterThan(1000);
  }, 60_000);

  it('keeps the 10 items of the default build when old XML with Korean item text is imported and exported', async () => {
    const { imported, old } = await (appBuilds ??= loadAppBuilds());
    expect(/[가-힣]/.test(old)).toBe(true);
    expect(imported.itemCount).toBe(10);
  }, 60_000);

  it('resolves every gem of the app data except the ones the codec names as absent', async () => {
    const base = createInitialPob2State();
    const groups = bundle.gems.activeSkills.map(({ id }) => ({ active: id, supports: [] as string[] }));
    const supportNames = new Map(bundle.gems.supportGems.map(({ id, name }) => [id, name]));
    const releaseGems = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'public/data/pob2/1_0/poe2-gems.json'), 'utf8'),
    ) as LoadedPob2Bundle['gems'];
    const releaseSupportNames = new Map(releaseGems.supportGems.map(({ id, name }) => [id, name]));
    // Legacy 0.5 penetration/spore/catharsis supports removed or disabled in PoE2 1.0.1 / PoB2 0.28.1 Lua gem tables.
    const removedIn10Supports = new Set([
      'SupportColdPenetrationPlayer',
      'SupportLightningPenetrationPlayer',
      'SupportFirePenetrationPlayer',
      'SupportPoisonSpores',
      'SupportCatharsisPlayer',
    ]);
    const supportIds = bundle.gems.supportGems.map(({ id }) => id);
    const presentSupports = supportIds.filter((id) => !POB2_ABSENT_GEM_IDS.has(id) && !removedIn10Supports.has(id));
    // PoB resolves each socket separately. Share Spark links for known supports,
    // while keeping expected misses in their own groups for warning attribution.
    for (let i = 0; i < presentSupports.length; i += 5) {
      groups.push({ active: 'SparkPlayer', supports: presentSupports.slice(i, i + 5) });
    }
    for (const id of supportIds.filter((id) => POB2_ABSENT_GEM_IDS.has(id) || removedIn10Supports.has(id))) {
      groups.push({ active: 'SparkPlayer', supports: [id] });
    }
    const setup = (id: string, active: string, supports: string[]): SkillLinkSetup => ({
      ...base.skills[0],
      id,
      nameKo: id,
      activeSkillId: active,
      supportIds: supports,
      linkSockets: Math.max(2, supports.length + 1) as SkillLinkSetup['linkSockets'],
      supportLevels: undefined,
      supportQualities: undefined,
      disabledSupportIndices: undefined,
      includeInFullDps: false,
    });
    // PoB2 gets slower with every socket group of one build, so the gems go in as batches of 40 groups.
    const batchSize = 40;
    const batches: Array<typeof groups> = [];
    for (let i = 0; i < groups.length; i += batchSize) batches.push(groups.slice(i, i + batchSize));
    const label = (batch: number, index: number) => `g${batch * batchSize + index}`;
    const files = batches.map((batch, bi) => {
      const skills = batch.map(({ active, supports }, i) => setup(label(bi, i), active, supports));
      return exportPob2XmlDetailed({ ...base, skills, activeSkillSetupId: skills[0].id }, bundle);
    });
    const results = await runEngine(files.map((f) => f.xml));
    const unknown = new Set<string>();
    batches.forEach((batch, bi) => {
      const { outputs } = results[bi];
      for (const w of outputs.warnings) {
        const m = /^Socket group (\d+): (Unrecognised|Ambiguous) gem name/.exec(w);
        if (m) {
          const { active, supports } = batch[Number(m[1]) - 1];
          for (const id of supports.length ? supports : [active]) unknown.add(id);
        }
      }
      // PoB may append item-granted groups after the groups from this XML.
      batch.forEach(({ active, supports }, i) => {
        const group = outputs.socketGroups[i];
        expect(group.label).toBe(label(bi, i));
        if (!POB2_ABSENT_GEM_IDS.has(active)) expect(group.gems[0], active).toBeDefined();
        supports.forEach((id, socket) => {
          if (POB2_ABSENT_GEM_IDS.has(id) || removedIn10Supports.has(id)) return;
          const gem = group.gems[socket + 1];
          expect(gem, id).toBeDefined();
          expect(gem.isSupport, id).toBe(true);
          const expectedNames = [supportNames.get(id), releaseSupportNames.get(id)].filter(Boolean);
          expect(expectedNames, id).toContain(gem.nameSpec);
        });
      });
    });
    expect([...unknown].filter((id) => !removedIn10Supports.has(id)).sort()).toEqual([...POB2_ABSENT_GEM_IDS].sort());
    const warned = files.flatMap((f) => f.warnings).filter((w) => w.includes('PoB2 0.5 데이터에 없는 젬'));
    expect(warned).toHaveLength(POB2_ABSENT_GEM_IDS.size);
  }, 180_000);
});
