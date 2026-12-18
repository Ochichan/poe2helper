import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { buildAiContextBlock } from '../src/ai/contextBuilder';
import { runAiTurn } from '../src/ai/orchestrator';
import { applyBuildProposal, rebaseBuildProposal, simulateBuildProposal } from '../src/ai/proposalEngine';
import * as toolRegistry from '../src/ai/toolRegistry';
import { AI_TOOL_DEFS, executeAiToolAsync } from '../src/ai/toolRegistry';
import { AiProposalCard } from '../src/components/AiProposalDeck';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { allocateWeaponSetPassive } from '../src/engine/buildTreeExtras';
import { buildInitialAllocatedNodesForClass, calculatePob2Build } from '../src/engine/pob2Engine';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import { DEFAULT_AI_SETTINGS, type BuildProposal } from '../src/types/ai';
import { setPob2Transport } from '../src/services/pob2Bridge';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

function makeStore(): AppStore {
  const base = createInitialPob2State();
  const init = buildInitialAllocatedNodesForClass(bundle.tree, base.classId, base.ascendancyId);
  const pob2State = {
    ...base,
    allocatedNodeIds: init.allocatedNodeIds,
    weaponSetNodes: { set1: [], set2: [] },
  };
  return {
    activeView: 'ai',
    buildSubTab: 'tree',
    selectedLeague: 'Conquerors of Wraeclast',
    pob2Bundle: bundle,
    pob2State,
    pob2Report: calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob2State),
    aiProposals: [],
    deathLogs: [],
    listingCandidates: [],
    marketRates: { league: 'Conquerors of Wraeclast', source: 'test', updatedAt: '', items: [] },
  } as unknown as AppStore;
}

function findLegalSet2Target(store: AppStore): string {
  for (const node of Object.values(bundle.tree.nodes)) {
    const planned = allocateWeaponSetPassive(bundle.tree, store.pob2State, 2, node.id);
    if (!planned.errorKo && planned.added.length > 0) return node.id;
  }
  throw new Error('test fixture has no legal weapon-set target');
}

describe('AI weapon-set contracts', () => {
  it('applies a scoped Set II path atomically without changing shared or Set I ownership', () => {
    const store = makeStore();
    const target = findLegalSet2Target(store);
    const sharedBefore = [...store.pob2State.allocatedNodeIds];
    const set1Before = [...(store.pob2State.weaponSetNodes?.set1 ?? [])];

    const sim = simulateBuildProposal(bundle, store.pob2State, '무기 II 경로', '', [
      { kind: 'allocate_node_path', scope: 'set2', nodeId: target },
    ]);

    expect(sim.ok).toBe(true);
    expect(sim.proposal?.simulatedState?.allocatedNodeIds).toEqual(sharedBefore);
    expect(sim.proposal?.simulatedState?.weaponSetNodes?.set1).toEqual(set1Before);
    expect(sim.proposal?.simulatedState?.weaponSetNodes?.set2.length).toBeGreaterThan(0);
    expect(sim.proposal?.passiveChanges).toEqual(
      expect.arrayContaining([expect.objectContaining({ afterOwner: 'set2', action: 'add' })]),
    );

    const applied = applyBuildProposal(bundle, store.pob2State, sim.proposal!);
    expect(applied.ok).toBe(true);
    expect(applied.nextState?.weaponSetNodes?.set2).toEqual(sim.proposal?.simulatedState?.weaponSetNodes?.set2);

    const mixed = simulateBuildProposal(bundle, store.pob2State, '원자적 실패', '', [
      { kind: 'allocate_node_path', scope: 'set2', nodeId: target },
      { kind: 'allocate_node_path', scope: 'set2', nodeId: 'missing-node' },
    ]);
    expect(mixed.ok).toBe(false);
    expect(store.pob2State.weaponSetNodes?.set2).toEqual([]);
  });

  it('preserves scoped planner constraints on rebase and strips obsolete precise evidence', () => {
    const store = makeStore();
    const target = findLegalSet2Target(store);
    const options = { scope: 'set2' as const, maxAdditionalPoints: 24, maxRespecPoints: 0, set2BossPreset: 'pinnacle' as const };
    const sim = simulateBuildProposal(bundle, store.pob2State, 'II 재계산', '', [
      { kind: 'allocate_node_path', scope: 'set2', nodeId: target },
    ], options);
    expect(sim.ok).toBe(true);
    const old = { ...sim.proposal!, audit: { verificationScope: 'both_weapon_sets' } as never };
    const rebased = rebaseBuildProposal(bundle, store.pob2State, old);
    expect(rebased.ok).toBe(true);
    expect(rebased.proposal?.weaponSetPlanOptions).toEqual(options);
    expect(rebased.proposal?.weaponSetComparison?.engineVerified).toBe('ts_fast');
    expect(rebased.proposal?.audit).toBeUndefined();

    const overBudget = simulateBuildProposal(bundle, store.pob2State, '예산 위반', '', [
      { kind: 'allocate_node_path', scope: 'set2', nodeId: target },
    ], { ...options, maxAdditionalPoints: 0 });
    expect(overBudget.ok).toBe(false);
    expect(overBudget.errorKo).toContain('한도');
  });

  it('targets weapon/offhand and skill roles explicitly, respecting linked and excluded sets', () => {
    const store = makeStore();
    const setup = store.pob2State.skills[0];
    store.pob2State.weaponSet2Shared = { weapon: false, offhand: false };
    store.pob2State.skills = [{ ...setup, weaponSetExcluded: false }];
    const beforeSet1Name = store.pob2State.gear.weapon.nameKo;

    const set2Only = simulateBuildProposal(bundle, store.pob2State, 'II 장비/스킬', '', [
      { kind: 'update_gear_mods', weaponSet: 2, slotId: 'weapon', nameKo: 'II 전용 무기', modLines: ['100% increased Damage'] },
      { kind: 'update_skill_weapon_set', setupId: setup.id, weaponSet: 2 },
    ]);
    expect(set2Only.ok).toBe(true);
    expect(set2Only.proposal?.simulatedState?.gear.weapon.nameKo).toBe(beforeSet1Name);
    expect(set2Only.proposal?.simulatedState?.weaponSet2?.weapon.nameKo).toBe('II 전용 무기');
    expect(set2Only.proposal?.simulatedState?.skills[0].weaponSet).toBe(2);

    const linked = structuredClone(store.pob2State);
    linked.weaponSet2Shared = { weapon: true, offhand: false };
    const linkedEdit = simulateBuildProposal(bundle, linked, '연결 장비', '', [
      { kind: 'update_gear_mods', weaponSet: 2, slotId: 'weapon', nameKo: '금지', modLines: ['1% increased Damage'] },
    ]);
    expect(linkedEdit.ok).toBe(false);
    expect(linkedEdit.errorKo).toContain('공유');

    const excluded = structuredClone(store.pob2State);
    excluded.skills[0].weaponSetExcluded = true;
    const excludedRole = simulateBuildProposal(bundle, excluded, '제외 스킬', '', [
      { kind: 'update_skill_weapon_set', setupId: setup.id, weaponSet: 1 },
    ]);
    expect(excludedRole.ok).toBe(false);
  });

  it('rejects unknown Set III/bogus scopes, roles, kinds, and persisted replay atomically', () => {
    const store = makeStore();
    const target = findLegalSet2Target(store);
    for (const operation of [
      { kind: 'allocate_node_path', scope: 'set3', nodeId: target },
      { kind: 'allocate_node_path', scope: 'bogus', nodeId: target },
      { kind: 'update_gear_mods', weaponSet: 3, slotId: 'weapon', modLines: ['1% increased Damage'] },
      { kind: 'update_skill_weapon_set', setupId: store.pob2State.skills[0].id, weaponSet: 'set3' },
      { kind: 'invent_operation', nodeId: target },
    ]) {
      const sim = simulateBuildProposal(bundle, store.pob2State, '거부 대상', '', [operation] as never);
      expect(sim.ok, JSON.stringify(operation)).toBe(false);
      expect(sim.errorKo).toMatch(/계약 오류|지원하지/);
    }

    const persisted: BuildProposal = {
      id: 'hostile-persisted', titleKo: '오래된 잘못된 제안', summaryKo: '', status: 'pending', createdAt: 1,
      baseFingerprint: '', operations: [{ kind: 'allocate_node_path', scope: 'set3', nodeId: target } as never],
      changesKo: ['적용되면 안 됨'], deltas: [], simulatedState: { ...store.pob2State, weaponSetNodes: { set1: [], set2: [target] } },
    };
    // Use a valid proposal fingerprint borrowed from a no-op-free proposal, then replace its hostile payload.
    const valid = simulateBuildProposal(bundle, store.pob2State, '메모', '', [{ kind: 'set_notes', notes: 'ok' }]).proposal!;
    persisted.baseFingerprint = valid.baseFingerprint;
    const replay = applyBuildProposal(bundle, store.pob2State, persisted);
    expect(replay.ok).toBe(false);
    expect(replay.errorKo).toContain('계약 오류');
    expect(store.pob2State.weaponSetNodes?.set2).toEqual([]);
  });

  it('publishes scoped tool schemas and includes both set roles in AI context', () => {
    const store = makeStore();
    store.pob2State.weaponSetNodes = { set1: ['one'], set2: ['two', 'three'] };
    store.pob2State.skills = store.pob2State.skills.map((skill, index) => ({
      ...skill,
      weaponSet: index === 0 ? 1 : 2,
    }));
    const rank = AI_TOOL_DEFS.find((tool) => tool.name === 'rank_passive_nodes')!;
    const optimize = AI_TOOL_DEFS.find((tool) => tool.name === 'optimize_weapon_set_passives')!;
    expect(rank.parameters).toMatchObject({ properties: { scope: { enum: ['shared', 'set1', 'set2'] } } });
    expect(optimize.parameters).toMatchObject({
      required: ['scope', 'maxAdditionalPoints'],
      properties: { scope: { enum: ['set1', 'set2', 'both'] } },
    });

    const context = buildAiContextBlock(store, {
      buildSummary: true,
      gearAndGaps: true,
      recentDeaths: false,
      appraisedItem: false,
    });
    expect(context).toContain('weaponSets');
    expect(context).toContain('set1');
    expect(context).toContain('set2');
    expect(context).toContain('weaponSet');
  });

  it('only recommends a keystone for the precise metric it improves, regardless of its name', async () => {
    const store = makeStore();
    const load = (part: string) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2/1_0', 'poe2-' + part + '.json'), 'utf8'));
    const release = { tree: load('tree'), gems: load('gems'), socketables: load('socketables') };
    store.pob2Bundle = release;
    store.pob2State = { ...store.pob2State, patchMode: '1.0', allocatedNodeIds: ['61403'] };
    store.pob2Report = calculatePob2Build(release.tree, release.gems, release.socketables, store.pob2State);
    const deltas: Record<string, number> = { TotalEHP: 100 };
    const call = vi.fn(async (_method: string, _args: { nodeIds: number[] }) => ({
      results: [{ id: 56349, pathDist: 1, deltas, pct: { TotalEHP: 10 } }],
    }));
    store.pobPrecise = {
      view: { available: true, state: 'ready', calculationTreeVersion: '1_0' },
      withBuild: (run: (f: typeof call) => unknown) => run(call),
    } as unknown as AppStore['pobPrecise'];
    setPob2Transport({
      status: async () => ({ available: true, booted: true, pobCommit: 'test', bootMs: 0, lastError: null }),
      call: async () => JSON.stringify({ ok: true, result: {} }),
    });
    try {
      const rank = async (metric: string) => (await executeAiToolAsync('rank_passive_nodes', { metric }, store)).data;
      expect(await rank('dps')).toMatchObject({ engineVerified: 'pob2', nodes: [] });
      expect(call.mock.calls[0][1].nodeIds).toContain(56349);
      expect(await rank('ehp')).toMatchObject({ nodes: [{ nodeId: '56349', pob2Delta: 100 }] });
      deltas.CombinedDPS = -1;
      expect(await rank('dps')).toMatchObject({ nodes: [] });
      deltas.CombinedDPS = 1;
      expect(await rank('dps')).toMatchObject({ nodes: [{ nodeId: '56349', pob2Delta: 1 }] });
    } finally {
      setPob2Transport(null);
    }
  });

  it('does not mislabel scoped rank metrics with active-build PoB2 nodePower results', async () => {
    const store = makeStore();
    const withBuild = vi.fn(async () => {
      throw new Error('scoped rank must not use current active PoB2 build');
    });
    store.pobPrecise = {
      view: { available: true, state: 'ready', stale: false, outputs: null, summary: null, loadWarnings: [], error: null, calcMs: 0, pobCommit: 'test', epoch: 1, engine: 'pob2' },
      withBuild,
    } as unknown as AppStore['pobPrecise'];
    setPob2Transport({
      status: async () => ({ available: true, booted: true, pobCommit: 'test', bootMs: 0, lastError: null }),
      call: async () => JSON.stringify({ ok: true, result: {} }),
    });
    try {
      const result = await executeAiToolAsync('rank_passive_nodes', { metric: 'dps', limit: 3, scope: 'set2' }, store);
      expect(result.ok).toBe(true);
      expect(result.data).toMatchObject({ scope: 'set2', engineVerified: 'ts_fast' });
      expect(withBuild).not.toHaveBeenCalled();
      expect((result.data as { nodes: Array<{ pob2Verified?: boolean }> }).nodes.every((node) => node.pob2Verified === undefined)).toBe(true);
    } finally {
      setPob2Transport(null);
    }
  });

  it.each([true, false])('reports an evaluation limit in local chat with candidate=%s', async (found) => {
    const store = makeStore();
    const execute = vi.spyOn(toolRegistry, 'executeAiToolAsync').mockResolvedValue({
      ok: true, labelKo: '무기 세트', summaryKo: '384회 평가',
      data: { candidates: found ? [{ set2: { dps: 40, ehp: 1800, skill: '도약 강타' } }] : [],
        evaluations: 384, timedOut: false, evaluationLimitReached: true, partial: true },
    });
    try {
      const result = await runAiTurn({
        store, settings: DEFAULT_AI_SETTINGS, history: [], userText: '무기 II만 보스용으로 2포인트',
        onUpdate: () => {}, onRegisterProposal: () => {},
      });
      expect(result.content).toContain('부분 탐색');
      expect(result.content).toContain(found ? '도약 강타' : '아직 평가하지 않은 경로');
      expect(result.content).not.toContain('대안이 없습니다');
    } finally {
      execute.mockRestore();
    }
  });

  it('routes explicit two-set planning intent through the scoped optimizer in the local coach', async () => {
    const store = makeStore();
    const execute = vi.spyOn(toolRegistry, 'executeAiToolAsync').mockResolvedValue({
      ok: false,
      labelKo: '무기 세트 패시브 최적화',
      summaryKo: '조건을 충족한 후보 없음',
      data: { candidates: [], evaluations: 0, timedOut: false },
    });
    try {
      await runAiTurn({
        store,
        settings: DEFAULT_AI_SETTINGS,
        history: [],
        userText: '무기 I은 그대로 두고 II만 보스용으로 2포인트 안에서 짜 줘',
        onUpdate: () => {},
        onRegisterProposal: () => {},
      });
      expect(execute).toHaveBeenCalledWith(
        'optimize_weapon_set_passives',
        expect.objectContaining({ scope: 'set2', maxAdditionalPoints: 2, set2Objective: 'dps' }),
        store,
        expect.any(Object),
      );
    } finally {
      execute.mockRestore();
    }
  });

  it('renders separate Set I/II before-after metrics and point costs on proposal cards', () => {
    const store = makeStore();
    const proposal: BuildProposal = {
      id: 'set-proposal',
      titleKo: 'I 유지 · II 보스 강화',
      summaryKo: '',
      status: 'pending',
      createdAt: 1,
      baseFingerprint: 'base',
      operations: [],
      changesKo: ['무기 II 패시브 +6'],
      deltas: [],
      weaponSetComparison: {
        scope: 'set2',
        engineVerified: 'pob2',
        paidDelta: 3,
        refundNodeCount: 0,
        set1: { before: { dps: 51, ehp: 2177, skill: 'Leap Slam', warnings: [] }, after: { dps: 51, ehp: 2177, skill: 'Leap Slam', warnings: [] } },
        set2: { before: { dps: 213, ehp: 2103, skill: 'Leap Slam', warnings: [] }, after: { dps: 213, ehp: 2126, skill: 'Leap Slam', warnings: ['지능 요구량 부족'] } },
      },
    };
    const html = renderToStaticMarkup(<AiProposalCard proposal={proposal} store={store} defaultExpanded />);
    expect(html).toContain('무기 I');
    expect(html).toContain('무기 II');
    expect(html).toContain('2,103');
    expect(html).toContain('2,126');
    expect(html).toContain('일반 추가 지출 3P');
    expect(html).toContain('지능 요구량 부족');
  });
});
