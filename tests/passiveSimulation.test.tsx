import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createFreshAppStartupPob2State } from '../src/data/pob2Defaults';
import { buildInitialAllocatedNodesForClass } from '../src/engine/pob2Engine';
import { exportPob2Xml } from '../src/engine/pob2XmlCodec';
import { comparePassiveOutputs, planSimulation, simulatePassive } from '../src/engine/passiveSimulation';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { PobNodePowerResult, PobOutputs } from '../src/types/pobPrecise';
import { PassiveResults } from '../src/views/build/PassiveSimulator';

const load = (part: string) => JSON.parse(readFileSync(`public/data/pob2/1_0/poe2-${part}.json`, 'utf8'));
const bundle: LoadedPob2Bundle = { tree: load('tree'), gems: load('gems'), socketables: load('socketables') };
const base = createFreshAppStartupPob2State();
const initial = buildInitialAllocatedNodesForClass(bundle.tree, base.classId, base.ascendancyId);
base.allocatedNodeIds = initial.allocatedNodeIds;
if (initial.defaultJewelSocketId) base.socketedJewels[initial.defaultJewelSocketId] = 'jewel-timelost-small';
const ci = '56349';
const hasLua = [process.env.LUAJIT, 'luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']
  .some(bin => bin && spawnSync(bin, ['-v']).status === 0);

describe('manual passive simulator', () => {
  it('preserves the original build and only supplies choices on new travel nodes', () => {
    const original = structuredClone(base);
    const plan = planSimulation(bundle.tree, base, ci, 'int');
    expect(plan.error).toBeUndefined();
    expect(plan.ids).toHaveLength(10);
    expect(plan.attributes).toHaveLength(9);
    expect(plan.attributes.every(id => plan.next.attributeNodeChoices?.[id] === 'int')).toBe(true);
    expect(plan.next.allocatedNodeIds).toContain(ci);
    expect(base).toEqual(original);
    expect(planSimulation(bundle.tree, base, '999999', 'str').error).toBeTruthy();
  });

  it('never spends a starter point on a decorative icon in a 1.0 class or ascendancy', () => {
    for (const cls of bundle.tree.classes) {
      for (const asc of cls.ascendancies) {
        const { allocatedNodeIds } = buildInitialAllocatedNodesForClass(bundle.tree, cls.id, asc.id);
        expect(allocatedNodeIds.filter(id => bundle.tree.nodes[id].isOnlyImage), asc.id).toEqual([]);
      }
    }
  });

  it('shows disconnected removals and clears their jewels only in the copy', () => {
    const state = { ...base, jewelItems: { '55180': 'local', retained: 'preserved' } };
    const plan = planSimulation(bundle.tree, state, '55180', 'str');
    expect(plan.error).toBeUndefined();
    expect(plan.removing).toBe(true);
    expect(plan.ids.length).toBeGreaterThan(1);
    expect(plan.next.jewelItems).toEqual({ retained: 'preserved' });
    expect(state.jewelItems['55180']).toBe('local');
    expect(plan.ids.every(id => !plan.next.allocatedNodeIds.includes(id))).toBe(true);
  });

  it('keeps unknown values separate from zero and rejects mismatched builds', () => {
    const plan = planSimulation(bundle.tree, base, ci, 'dex');
    const before: PobOutputs = {
      mainSkill: { socketGroup: 1, name: 'Arc', isMinion: false }, socketGroups: [], weaponSet: 1,
      player: { CombinedDPS: 100 }, fullDps: { combinedDPS: 0, skills: [] }, minion: null,
      warnings: [], notCounted: [], passiveOwnership: Object.fromEntries(base.allocatedNodeIds.map(id => [id, 0])),
    };
    const after = { ...before, passiveOwnership: Object.fromEntries(plan.next.allocatedNodeIds.map(id => [id, 0])) };
    const power: PobNodePowerResult = { base: {}, results: [], skipped: [56349], errors: [], calcs: 0, ms: 0, msPerNode: 0 };
    const result = comparePassiveOutputs(before, after, power, plan);
    expect(result.rows[0]).toMatchObject({ single: null, delta: 0 });
    expect(result.rows[1]).toMatchObject({ current: 0, result: 0, delta: 0 });
    expect(result.rows[2]).toMatchObject({ current: null, result: null, delta: null });
    expect(result.warnings).toHaveLength(1);
    const missing = { ...before.passiveOwnership };
    delete missing['55180'];
    expect(() => comparePassiveOutputs({ ...before, passiveOwnership: missing }, after, power, plan)).toThrow(/변경 전.*55180/);
    const wrong = { ...after.passiveOwnership, 55180: 2 };
    expect(() => comparePassiveOutputs(before, { ...after, passiveOwnership: wrong }, power, plan)).toThrow(/변경 후.*55180/);
    expect(() => comparePassiveOutputs(before, before, power, plan)).toThrow(/반영/);
    expect(() => comparePassiveOutputs(before, { ...after, weaponSet: 2 }, power, plan)).toThrow(/세트/);
  });

  it('blocks unverifiable imports before calling the engine', async () => {
    const plan = planSimulation(bundle.tree, {
      ...base, formatDiagnostics: { source: 'official_character', verificationBlockedReasons: ['패시브 누락'] },
    }, ci, 'str');
    await expect(simulatePassive(bundle, plan, new AbortController().signal)).rejects.toThrow(/패시브 누락/);
  });

  it.skipIf(!hasLua)('isolates CI from its Intelligence path and matches the Strength control in LuaJIT', async () => {
    const { runSequence } = await import(resolve('scripts/pob2-run.mjs'));
    const int = planSimulation(bundle.tree, base, ci, 'int');
    const str = planSimulation(bundle.tree, base, ci, 'str');
    const remove = planSimulation(bundle.tree, base, '55180', 'int');
    const loadState = (state: typeof base) => [
      { method: 'loadBuild', args: { xml: exportPob2Xml(state, bundle) } }, { method: 'outputs' },
    ];
    const { results } = runSequence([
      ...loadState(base),
      { method: 'nodePower', args: { nodeIds: [56349], mode: 'add', fullDps: true } },
      { method: 'nodePower', args: { nodeIds: [55180], mode: 'remove', fullDps: true } },
      ...loadState(int.next), ...loadState(str.next), ...loadState(remove.next), ...loadState(base),
    ]);
    for (const reply of results) expect(reply.ok, reply.error).toBe(true);
    const before = results[1].result;
    const result = comparePassiveOutputs(before, results[5].result, results[2].result, int);
    expect(base.allocatedNodeIds.filter(id => !Object.hasOwn(before.passiveOwnership, id))).toEqual([]);
    expect(result.rows[0].single).toBe(0);
    expect(result.rows[0].delta).toBeCloseTo(129.62, 2);
    expect(result.rows[3]).toMatchObject({ current: 1794, result: 1 });
    expect(comparePassiveOutputs(before, results[7].result, results[2].result, str).rows[0].delta).toBe(0);
    expect(comparePassiveOutputs(before, results[9].result, results[3].result, remove).rows[0].delta).toBeCloseTo(-77.04, 2);
    expect(results[11].result.player.CombinedDPS).toBe(before.player.CombinedDPS);
    expect(results[11].result.passiveOwnership).toEqual(before.passiveOwnership);
    const html = renderToStaticMarkup(<PassiveResults result={result} />);
    expect(html).toContain('노드 단독 증감');
    expect(html).toContain('경로 전체 증감');
    expect(html).toContain('+129.62');
  }, 60_000);
});
