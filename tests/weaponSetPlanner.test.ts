import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import { parsePob2Xml } from '../src/engine/pob2XmlCodec';
import { calculatePassivePointUsage, planPassiveAllocation, planPassiveUnallocation, validatePassiveAllocations } from '../src/engine/buildTreeExtras';
import { weaponSetScenario } from '../src/engine/weaponSetScenario';
import { optimizeWeaponSetPassives } from '../src/engine/weaponSetPlanner';
import { verifyWeaponSetTransition } from '../src/engine/weaponSetVerification';
import { resetPobPreciseForTests } from '../src/store/usePobPrecise';
import { setPob2Transport } from '../src/services/pob2Bridge';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

const read = (file: string) => readFileSync(file, 'utf8');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(read('public/data/poe2-tree.json')),
  gems: JSON.parse(read('public/data/poe2-gems.json')),
  socketables: JSON.parse(read('public/data/poe2-socketables.json')),
};
const calc = (state: ReturnType<typeof createInitialPob2State>) =>
  calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state);

afterEach(() => {
  setPob2Transport(null);
  resetPobPreciseForTests();
});

it('isolates a set I skill from the other weapon and respects linked gear and excluded groups', () => {
  const base = createInitialPob2State();
  const original = base.skills.find(skill => skill.id === base.activeSkillSetupId)!;
  const skill = { ...original, weaponSet: 1 as const };
  const weapon = { ...base.gear.weapon, modLines: ['100% increased Damage'] };
  const state = { ...base, skills: [skill], weaponSet2: { weapon, offhand: base.gear.offhand } };
  expect(calc({ ...state, activeWeaponSet: 2 }).effectiveDps).toBe(0);
  expect(() => weaponSetScenario(state, 2, skill.id)).toThrow();
  const unrestricted = { ...state, skills: [{ ...skill, weaponSet: 'both' as const }] };
  const first = calc(weaponSetScenario(unrestricted, 1));
  const second = calc(weaponSetScenario(unrestricted, 2));
  expect(first.effectiveDps).toBeGreaterThan(0);
  expect(second.effectiveDps).not.toBe(first.effectiveDps);
  expect(calc(weaponSetScenario({ ...unrestricted, weaponSet2Shared: { weapon: true, offhand: true } }, 2)).effectiveDps).toBe(first.effectiveDps);
  expect(calc({ ...state, skills: [{ ...skill, weaponSetExcluded: true }] }).effectiveDps).toBe(0);
});

it('evaluates set II branches within a paid point budget and retains the entire protected tree', () => {
  const base = createInitialPob2State();
  const cls = bundle.tree.classes.find(c => c.id === base.classId)!;
  const skill = { ...base.skills[0], gemLevel: 1 };
  const state = { ...base, allocatedNodeIds: [cls.startNodeId], weaponSetNodes: { set1: [], set2: [] },
    skills: [skill], activeSkillSetupId: skill.id };
  const opts = { scope: 'set2' as const, maxAdditionalPoints: 3, objective: 'ehp' as const, maxEvaluations: 64, budgetMs: 8000 };
  const search = optimizeWeaponSetPassives(bundle, state, opts);
  expect(search.evaluations).toBeGreaterThan(0);
  expect(search.candidates.length).toBeGreaterThan(0);
  const first = calc(weaponSetScenario(state, 1));
  for (const candidate of search.candidates) {
    expect(candidate.state.allocatedNodeIds).toEqual(state.allocatedNodeIds);
    expect(candidate.state.weaponSetNodes?.set1).toEqual([]);
    expect(candidate.paidDelta).toBeLessThanOrEqual(3);
    expect(candidate.reports.set1).toEqual(first);
    expect(candidate.reports.set2.overallEhp).toBeGreaterThan(first.overallEhp);
    expect(candidate.operations.every(op => op.kind === 'allocate_node_path' && op.scope === 'set2')).toBe(true);
  }
  expect(optimizeWeaponSetPassives(bundle, state, { ...opts, minEleResPct: 999 }).candidates).toEqual([]);
});

it('resolves a bow-only skill against the actual weapon in each set', () => {
  const base = createInitialPob2State();
  const skill = bundle.gems.activeSkills.find(gem => gem.weaponTypes?.length === 1 && gem.weaponTypes[0] === 'Bow')!;
  const bases = Object.entries(bundle.gems.weaponTypesByBase!);
  const withType = (type: string) => ({ ...base.gear.weapon, baseType: bases.find(([, value]) => value === type)![0] });
  const setup = { ...base.skills[0], activeSkillId: skill.id, weaponSet: 'both' as const };
  const empty = { ...base.gear.offhand, baseType: '' };
  const state = {
    ...base, skills: [setup], activeSkillSetupId: setup.id, gear: { ...base.gear, weapon: withType('Bow'), offhand: empty },
    weaponSet2: { weapon: withType('Wand'), offhand: empty },
  };
  expect(calc(weaponSetScenario(state, 1, setup.id, bundle.gems)).activeSkill?.id).toBe(skill.id);
  expect(() => weaponSetScenario(state, 2, setup.id, bundle.gems)).toThrow('사용할 수 없습니다');
  expect(calc({ ...state, activeWeaponSet: 2 }).effectiveDps).toBe(0);
});

function runPinned(calls: Array<{ method: string; args: unknown }>) {
  const folder = mkdtempSync(join(tmpdir(), 'wl-weapon-sets-'));
  try {
    const file = join(folder, 'calls.json');
    writeFileSync(file, JSON.stringify(calls));
    const run = spawnSync(process.execPath, ['scripts/pob2-run.mjs', '--seq', file], {
      encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
    });
    expect(run.status, run.stderr).toBe(0);
    return JSON.parse(run.stdout);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe.skipIf(spawnSync('luajit', ['-v']).status !== 0)('pinned Lua engine', () => {
  it('verifies both Titan branches on the requested Leap Slam group and preserves unrelated baseline warnings', async () => {
    const xml = read('tests/fixtures/pob2-codec/warrior-titan-weapon-set-1.xml');
    const state = parsePob2Xml(xml, bundle)!;
    const set1 = ['60230','10192','3823'];
    const set2 = ['34058','59376','15969','41129','24338','48581'];
    const before = { ...state, weaponSetNodes: { set1, set2: [] } };
    const after = { ...state, weaponSetNodes: { set1, set2 } };
    // Run the four independent XML loads in a single pinned VM. Match
    // each real transport request to its XML before using the response.
    const { exportPob2Xml } = await import('../src/engine/pob2XmlCodec');
    const xmls = ([1, 2] as const).flatMap(set => [before, after].map(build => {
      const scenario = weaponSetScenario(build, set, undefined, bundle.gems);
      if (set === 2 && !scenario.weaponSet2) {
        scenario.weaponSet2 = { weapon: scenario.gear.weapon, offhand: scenario.gear.offhand };
      }
      return exportPob2Xml(scenario, bundle);
    }));
    const calls = [...xmls, xmls[0]].flatMap(xml => [
      { method: 'loadBuild', args: { xml } }, { method: 'outputs', args: {} },
    ]);
    const replies = runPinned(calls);
    expect(replies).toHaveLength(calls.length);
    expect(replies[9].result.player).toEqual(replies[1].result.player);
    expect(replies[9].result.passiveOwnership).toEqual(replies[1].result.passiveOwnership);
    let index = 0;
    setPob2Transport({
      status: async () => { throw new Error('unused'); },
      call: async (method, args) => {
        expect({ method, args: JSON.parse(args) }).toEqual(calls[index]);
        return JSON.stringify(replies[index++]);
      },
    });
    const {set1: first, set2: second} = await verifyWeaponSetTransition(bundle, before, after);
    expect(index).toBe(xmls.length * 2);
    expect(first.before.skill).toBe('Leap Slam');
    expect(first.after.dps).toBeCloseTo(first.before.dps, 8);
    expect(first.after.ehp).toBeCloseTo(first.before.ehp, 8);
    expect(second.after.str - second.before.str).toBe(10);
    expect(second.before.ehp).toBeCloseTo(1879.4963581232, 2);
    expect(second.after.ehp).toBeCloseTo(1900.1048708219, 2);
    expect(second.after.dps).toBeCloseTo(206.85, 2);
    expect(second.after.warnings.some(s => s.includes('Intelligence'))).toBe(true);
  }, 60_000);
  it('loads 28 legal Witchhunter Set II nodes through XML and the embedded engine', () => {
    const original = read('tests/fixtures/pob2/mercenary-tactician-explosiveshot.xml');
    const root = '50986';
    const nodes = [root];
    for (let i = 0; nodes.length < 29; i++) {
      for (const next of bundle.tree.nodes[nodes[i]].adj) {
        const node = bundle.tree.nodes[next];
        if (!nodes.includes(next) && !node.asc && !node.isOnlyImage && !node.containJewelSocket &&
            (node.kind === 'small' || node.kind === 'notable')) nodes.push(next);
        if (nodes.length === 29) break;
      }
    }
    const set2 = nodes.slice(1);
    const all = [root, '7120', '51737', '8272', ...set2];
    const tree = `<Tree activeSpec="1"><Spec treeVersion="0_5" classId="9" ascendClassId="2" nodes="${all}">
      <WeaponSet2 nodes="${set2}"/></Spec></Tree>`;
    const xml = original.replace(/<Tree\b[\s\S]*?<\/Tree>/, tree);
    const state = parsePob2Xml(xml, bundle)!;
    expect(state.weaponSetNodes?.set2).toHaveLength(28);
    expect(validatePassiveAllocations(bundle.tree, state)).toEqual([]);
    expect(calculatePassivePointUsage(bundle.tree, state)).toMatchObject({ set2: 28, ordinarySpent: 28, set2Cap: 124 });
    const [load, output] = runPinned([{ method:'loadBuild', args:{xml} }, {method:'outputs', args:{}}]);
    expect(load.result.summary.ascendClassName).toBe('Witchhunter');
    expect(set2.every(id => output.result.passiveOwnership[id] === 2)).toBe(true);
  }, 60_000);
});

it('matches an exhaustive connected-subset oracle at one to three points', () => {
  const base = createInitialPob2State();
  const cls = bundle.tree.classes.find(c => c.id === base.classId)!;
  const root = cls.startNodeId;
  const state = { ...base, allocatedNodeIds: [root], weaponSetNodes: { set1: [], set2: [] } };
  const options = { scope: 'set2', objective: 'ehp', maxEvaluations: 4096, budgetMs: 10000 } as const;
  for (const seed of [0, 1, 2]) {
    const ids = Array.from({ length: 13 }, (_, i) => String(80000 + i));
    const parents = [root, ids[0], ids[0], ...Array.from({ length: 5 }, (_, i) => [root, ids[3 + i * 2]]).flat()];
    const life = [0, 20 + seed, 20, 0, 30, 0, 31, 0, 32, 0, 33, 0, 34];
    const nodes = Object.fromEntries([root, ...ids].map((id, i) => [id, {
      ...bundle.tree.nodes[root], id, kind: i === 0 ? 'start' as const : 'small' as const,
      adj: [...(i ? [parents[i - 1]] : []), ...ids.filter((_, j) => parents[j] === id)],
      stats: i && life[i - 1] ? [`+${life[i - 1]} to maximum Life`] : [],
    }]));
    const small = { ...bundle, tree: { ...bundle.tree, classes: [{ ...cls, ascendancies: [] }], nodes } };
    const reversed = { ...small, tree: { ...small.tree, nodes: Object.fromEntries(
      Object.entries(nodes).reverse().map(([id, node]) => [id, { ...node, adj: [...node.adj].reverse() }]),
    ) } };
    const ehp = (set2: string[]) => calculatePob2Build(small.tree, small.gems, small.socketables,
      weaponSetScenario({ ...state, weaponSetNodes: { set1: [], set2 } }, 2)).overallEhp;
    const baseline = ehp([]);
    const legal = Array.from({ length: 1 << ids.length }, (_, mask) => ids.filter((_, i) => mask & (1 << i)))
      .filter(subset => subset.length <= 3 && subset.every(id => {
        const parent = parents[ids.indexOf(id)];
        return parent === root || subset.includes(parent);
      })).map(subset => ({ points: subset.length, ehp: ehp(subset) }));
    for (const points of [1, 2, 3]) {
      const opts = { ...options, maxAdditionalPoints: points };
      const result = optimizeWeaponSetPassives(small, state, opts);
      const reversedResult = optimizeWeaponSetPassives(reversed, state, opts);
      expect(result.partial).toBe(false);
      expect(reversedResult.candidates.map(c => c.operations)).toEqual(result.candidates.map(c => c.operations));
      const expected = Math.max(...legal.filter(entry => entry.points <= points).map(entry => entry.ehp));
      expect(result.candidates[0]?.reports.set2.overallEhp ?? baseline).toBeCloseTo(expected, 8);
    }
    expect(optimizeWeaponSetPassives(small, state, { ...options, maxAdditionalPoints: 3, maxEvaluations: 1 }))
      .toMatchObject({ partial: true, evaluationLimitReached: true, evaluations: 1 });
    if (seed === 0) {
      const joint = optimizeWeaponSetPassives(small, state, { ...options, scope: 'both', maxAdditionalPoints: 2 });
      expect(joint.partial).toBe(false);
      for (const candidate of joint.candidates) {
        expect(validatePassiveAllocations(small.tree, candidate.state)).toEqual([]);
        expect(candidate.reports.set1.overallEhp).toBeGreaterThanOrEqual(joint.baselineReports.set1.overallEhp);
        expect(candidate.reports.set2.overallEhp).toBeGreaterThanOrEqual(joint.baselineReports.set2.overallEhp);
      }
      expect(joint.candidates.length).toBeGreaterThan(0);
    }

    const allocated = { ...state, weaponSetNodes: { set1: [], set2: [ids[1], ids[0]] } };
    const refundOptions = { ...options, maxAdditionalPoints: 0, maxRespecPoints: 2 };
    const refund = optimizeWeaponSetPassives(small, allocated, refundOptions);
    const reversedRefund = optimizeWeaponSetPassives(reversed, {
      ...allocated, weaponSetNodes: { set1: [], set2: [ids[0], ids[1]] },
    }, refundOptions);
    const best = refund.candidates[0];
    expect(refund.partial).toBe(false);
    expect(best).toMatchObject({ refunds: 2, paidDelta: 0 });
    expect(best.reports.set2.overallEhp).toBeCloseTo(ehp([ids[11], ids[12]]), 8);
    expect(reversedRefund.candidates.map(c => c.operations)).toEqual(refund.candidates.map(c => c.operations));
    const replay = best.operations.reduce<ReturnType<typeof createInitialPob2State>>((current, op) => {
      const result = op.kind === 'allocate_node_path'
        ? planPassiveAllocation(small.tree, current, { ...op, scope: 'set2', targetNodeId: op.nodeId })
        : op.kind === 'unallocate_node'
          ? planPassiveUnallocation(small.tree, current, { ...op, scope: 'set2', targetNodeId: op.nodeId })
          : undefined;
      expect(result?.ok).toBe(true);
      return result!.nextState;
    }, allocated);
    expect(replay).toEqual(best.state);
  }
});
