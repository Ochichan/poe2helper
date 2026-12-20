import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { currentSimulationPrompt, simulationIntent, starterPrompt } from '../src/ai/coachSimulation';
import { runAiTurn, type RunAiTurnParams } from '../src/ai/orchestrator';
import { rankStarters, simulateStarter, simulateStarters } from '../src/ai/starterSimulation';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import { calculatePassivePointUsage, validatePassiveAllocations } from '../src/engine/buildTreeExtras';
import { buildInitialAllocatedNodesForClass, calculatePob2Build } from '../src/engine/pob2Engine';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import { DEFAULT_AI_SETTINGS, type BuildProposal } from '../src/types/ai';
import type { Pob2TreeData } from '../src/types/pob2';

const load = (name: string) => JSON.parse(fs.readFileSync(`public/data/${name}.json`, 'utf8'));
const tree: Pob2TreeData = load('pob2/1_0/poe2-tree');
const bundle: LoadedPob2Bundle = {
  tree: load('poe2-tree'), gems: load('poe2-gems'), socketables: load('poe2-socketables'),
};

function scenario() {
  const base = createAppStartupPob2State();
  base.allocatedNodeIds = buildInitialAllocatedNodesForClass(bundle.tree, base.classId, base.ascendancyId).allocatedNodeIds;
  const report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, base);
  const proposals: BuildProposal[] = [];
  const params: RunAiTurnParams = {
    settings: DEFAULT_AI_SETTINGS, history: [], userText: currentSimulationPrompt,
    store: { pob2Bundle: bundle, pob2State: base, pob2Report: report } as AppStore,
    onUpdate: vi.fn(), onRegisterProposal: proposal => proposals.push(proposal),
  };
  return { base, params, proposals };
}

describe('beginner coach simulations', () => {
  it('routes beginner requests without stealing authoring, consultation or normal provider messages', () => {
    expect(simulationIntent('완전 초보인데 보스 잡을 빌드 추천해 줘', true)).toBe('boss');
    expect(simulationIntent('안 죽는 입문 스타터 골라 줘', true)).toBe('survival');
    expect(simulationIntent('초보 빌드 추천해 줘', false)).toBeNull();
    expect(simulationIntent('새 빌드 상담 폼 열어 줘', true)).toBeNull();
    expect(simulationIntent('초보 빌드 추천하고 .build로 저장해 줘', true)).toBeNull();
    expect(simulationIntent(starterPrompt('mapping'), false)).toBe('mapping');
  });

  it('simulates all 1.0 routes even with a connected provider and never applies a build', async () => {
    const { base, params } = scenario();
    const original = structuredClone(base);
    const result = await runAiTurn({
      ...params, settings: { ...DEFAULT_AI_SETTINGS, provider: 'openai_api' },
      store: { ...params.store, pob2Bundle: { ...bundle, tree } }, userText: starterPrompt('easy'),
    });
    const sim = result.starterSimulation!;
    expect(sim.attempted).toBe(BUILD_PRESETS.length * 3);
    expect(sim.candidates).toHaveLength(BUILD_PRESETS.length);
    // The fully connected Pathfinder now leads both ease and mapping. The rankings still differ.
    const rankings = (['easy', 'survival', 'boss', 'mapping'] as const)
      .map(goal => rankStarters(sim.candidates, goal).map(row => row.id));
    expect(new Set(rankings.map(ids => ids.join(','))).size).toBe(4);
    expect(rankings.map(ids => ids[0])).toEqual([
      'pathfinder-rank1-poison-racer', 'smith-white-armour-scarred-forge',
      'titan-shield-wall-supercharged-slam', 'pathfinder-rank1-poison-racer',
    ]);
    expect(sim.candidates[0].missing).toEqual([]);
    expect(sim.candidates.flatMap(c => c.missing)).toEqual([]);
    expect(sim.candidates.some(c => c.points < (c.costs.nearest ?? 0))).toBe(true);
    for (const row of sim.candidates) {
      const preset = BUILD_PRESETS.find(p => p.id === row.id)!;
      const { state } = resolveBuildPreset(tree, preset, row.route);
      expect(state.treeVersion).toBe('1_0');
      expect(validatePassiveAllocations(tree, state, { ordinaryPoints: state.level - 1 + 24 })).toEqual([]);
      expect(calculatePassivePointUsage(tree, state).ordinarySpent).toBe(row.points);
      expect(row.costs[row.route]).toBe(row.points);
    }
    expect(base).toEqual(original);
    expect(params.onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'done', starterSimulation: sim }));
    expect(result.proposalIds).toEqual([]);
    expect(result.content).not.toMatch(/DPS|EHP/);
  });

  it('rejects another tree version, impossible point budgets and missing class roots', () => {
    const preset = BUILD_PRESETS[0];
    expect(() => simulateStarter(bundle.tree, preset)).toThrow('1.0');
    expect(simulateStarter(tree, { ...preset, level: 1 })).toBeNull();
    expect(simulateStarter(tree, { ...preset, classId: 'unknown' })).toBeNull();
  });

  it('returns no partial comparisons after cancellation', async () => {
    const controller = new AbortController();
    expect(await simulateStarters(tree, 'boss', controller.signal, () => controller.abort())).toBeNull();
    const { params, proposals } = scenario();
    const abort = new AbortController();
    const result = await runAiTurn({ ...params, signal: abort.signal, onUpdate: () => abort.abort() });
    expect(result.status).toBe('cancelled');
    expect(proposals).toEqual([]);
  });

  it('recalculates both attack and survival proposals without changing the 0.5 input', async () => {
    const { base, params, proposals } = scenario();
    const original = structuredClone(base);
    const result = await runAiTurn(params);
    expect(base).toEqual(original);
    expect(result.proposalIds).toEqual(proposals.map(p => p.id));
    expect(proposals).toHaveLength(2);
    for (const proposal of proposals) {
      const state = proposal.simulatedState!;
      expect(proposal.status).toBe('pending');
      expect(state.gear).toEqual(base.gear);
      expect(state.allocatedNodeIds.length - base.allocatedNodeIds.length).toBeLessThanOrEqual(5);
      const after = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state);
      expect(after.effectiveDps).toBeGreaterThanOrEqual(params.store.pob2Report!.effectiveDps);
      expect(after.overallEhp).toBeGreaterThanOrEqual(params.store.pob2Report!.overallEhp);
      expect(proposal.deltas.find(d => d.key === 'overallEhp')?.after).toBe(after.overallEhp);
    }
  });

  it('respects an exhausted budget, partial calculation coverage and a changed build', async () => {
    const { base, params, proposals } = scenario();
    base.passivePointBudget = { ordinaryPoints: 0, questPassivePoints: 0, source: 'manual' };
    expect((await runAiTurn(params)).content).toContain('모두 썼어요');
    delete base.passivePointBudget;
    expect((await runAiTurn({ ...params, store: { ...params.store, pob2Bundle: { ...bundle, tree } } })).content).toContain('검증할 수 없어요');
    const changed = { ...params.store, pob2State: { ...base, level: base.level + 1 } };
    expect((await runAiTurn({ ...params, getStore: () => changed })).content).toContain('빌드가 바뀌었어요');
    expect(proposals).toEqual([]);
  });
});
