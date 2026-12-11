import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { ProposalOp } from '../types/ai';
import type { Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import { calculatePassivePointUsage, planPassiveAllocation, planPassiveUnallocation, validatePassiveAllocations } from './buildTreeExtras';
import { calculatePob2Build, computeTopNodePower } from './pob2Engine';
import { pob2VerificationBlockers } from './pob2XmlCodec';
import { buildBossBaselineState, type BossBaselinePresetId } from './buildFloors';
import { weaponSetScenario, type WeaponSet } from './weaponSetScenario';

type Objective = 'dps' | 'ehp' | 'balanced';
export interface WeaponSetPlanOptions {
  scope: 'set1' | 'set2' | 'both';
  maxAdditionalPoints: number;
  maxRespecPoints?: number;
  objective?: Objective;
  set1Objective?: Objective;
  set2Objective?: Objective;
  set1BossPreset?: BossBaselinePresetId;
  set2BossPreset?: BossBaselinePresetId;
  set1SetupId?: string;
  set2SetupId?: string;
  minEleResPct?: number;
  maxEvaluations?: number;
  budgetMs?: number;
}
export interface WeaponSetCandidate {
  state: Pob2BuildState;
  operations: ProposalOp[];
  reports: { set1: Pob2CalcReport; set2: Pob2CalcReport };
  paidDelta: number;
  refunds: number;
  score: number;
}

const setKey = (set: WeaponSet) => set === 1 ? 'set1' : 'set2';
function gain(a: number, b: number) {
  return (b - a) / Math.max(1, a);
}
function roleScore(base: Pob2CalcReport, next: Pob2CalcReport, objective: Objective) {
  const damage = gain(base.effectiveDps, next.effectiveDps);
  const defence = gain(base.overallEhp, next.overallEhp);
  return objective === 'dps' ? damage : objective === 'ehp' ? defence : (damage + defence) / 2;
}
function meetsConstraints(base: Pob2CalcReport, next: Pob2CalcReport, minResistance: number) {
  // Preserve existing shortfalls as visible conditions, never introduce or deepen one.
  return next.eleResPct >= minResistance && next.freeSpirit >= Math.min(0, base.freeSpirit)
    && next.str - next.reqStr >= Math.min(0, base.str - base.reqStr)
    && next.dex - next.reqDex >= Math.min(0, base.dex - base.reqDex)
    && next.int - next.reqInt >= Math.min(0, base.int - base.reqInt);
}

/** Bounded beam search. Every candidate retains the base gear, shared trunk and protected branch. */
export function optimizeWeaponSetPassives(bundle: LoadedPob2Bundle, base: Pob2BuildState, options: WeaponSetPlanOptions) {
  if (!['set1', 'set2', 'both'].includes(options.scope)) throw new Error('지원하지 않는 무기 세트입니다.');
  if (!Number.isSafeInteger(options.maxAdditionalPoints) || options.maxAdditionalPoints < 0) {
    throw new Error('추가 일반 포인트 예산은 0 이상의 정수여야 합니다.');
  }
  const reasons = pob2VerificationBlockers(base);
  if (reasons.length) throw new Error(reasons.join(' · '));
  const sets: WeaponSet[] = options.scope === 'both' ? [1, 2] : [options.scope === 'set1' ? 1 : 2];
  const limit = Math.min(4096, Math.max(1, options.maxEvaluations ?? 384));
  const deadline = performance.now() + Math.max(100, Math.min(options.budgetMs ?? 1200, 10000));
  const maxRefunds = Math.max(0, options.maxRespecPoints ?? 0);
  const invalid = validatePassiveAllocations(bundle.tree, base);
  if (invalid.length) throw new Error(invalid[0].messageKo);
  const initialUsage = calculatePassivePointUsage(bundle.tree, base);
  const initialPaid = initialUsage.ordinarySpent;
  // Boss inputs and skill assignments are immutable during passive-only search.
  const scenarioFor = (set: WeaponSet) => {
    const scenario = weaponSetScenario(base, set, set === 1 ? options.set1SetupId : options.set2SetupId, bundle.gems);
    const preset = set === 1 ? options.set1BossPreset : options.set2BossPreset;
    return preset ? buildBossBaselineState({ ...scenario, pobConfig: scenario.pobConfig ?? {} }, { preset, gemsData: bundle.gems }).evalState : scenario;
  };
  const scenarios = { set1: scenarioFor(1), set2: scenarioFor(2) };
  const reportsFor = (state: Pob2BuildState) => {
    const calc = (set: WeaponSet) => calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, {
      ...scenarios[setKey(set)], allocatedNodeIds: state.allocatedNodeIds,
      weaponSetNodes: state.weaponSetNodes, attributeNodeChoices: state.attributeNodeChoices,
    });
    return { set1: calc(1), set2: calc(2) };
  };
  const roles = { set1: options.set1Objective ?? options.objective ?? 'balanced', set2: options.set2Objective ?? options.objective ?? 'balanced' };
  const baseline = reportsFor(base);
  const anchors = new Map<WeaponSet, string[]>();
  for (const set of sets) {
    const scope = setKey(set);
    const scenario = scenarios[scope];
    const metrics = roles[scope] === 'balanced' ? ['ehp', 'dps'] as const : [roles[scope] === 'dps' ? 'dps' : 'ehp'] as const;
    const ranked = metrics.flatMap(metric => computeTopNodePower(bundle.tree, bundle.gems, bundle.socketables, scenario, 32, metric));
    const spare = Math.max(initialUsage.set1, initialUsage.set2) - initialUsage[scope];
    const affordable = ranked.filter(n => n.pathLen <= options.maxAdditionalPoints + spare + maxRefunds);
    anchors.set(set, [...new Set(affordable.map(n => n.nodeId))]);
  }
  const initial: WeaponSetCandidate = {
    state: base, reports: baseline, operations: [], refunds: 0, paidDelta: 0, score: 0,
  };
  let beam = [initial];
  const best: WeaponSetCandidate[] = [];
  const seen = new Set<string>();
  let evaluations = 0;
  const stopped = () => evaluations >= limit || performance.now() >= deadline;
  const keyFor = (state: Pob2BuildState) => JSON.stringify([
    [...state.allocatedNodeIds].sort(), [...(state.weaponSetNodes?.set1 ?? [])].sort(), [...(state.weaponSetNodes?.set2 ?? [])].sort(),
  ]);
  seen.add(keyFor(base));

  while (beam.length && !stopped()) {
    const frontier: WeaponSetCandidate[] = [];
    const consider = (parent: WeaponSetCandidate, state: Pob2BuildState, paidDelta: number, op: ProposalOp, refunds: number) => {
      const key = keyFor(state);
      if (paidDelta > options.maxAdditionalPoints || refunds > maxRefunds || seen.has(key) || stopped()) return;
      seen.add(key);
      evaluations++;
      const reports = reportsFor(state);
      const scores = sets.map(set => {
        const scope = setKey(set);
        return roleScore(baseline[scope], reports[scope], roles[scope]);
      });
      const score = scores.reduce((sum, n) => sum + n, 0) / scores.length;
      const candidate = { state, reports, paidDelta, refunds, score, operations: [...parent.operations, op] };
      frontier.push(candidate);
      if (score > 0 && scores.every(n => n >= 0) && (['set1', 'set2'] as const).every(key => meetsConstraints(baseline[key], reports[key], options.minEleResPct ?? -Infinity))) {
        best.push(candidate);
      }
    };
    for (const parent of beam) {
      for (const set of sets) {
        if (stopped()) break;
        const scope = setKey(set);
        const branch = parent.state.weaponSetNodes?.[scope] ?? [];
        const own = new Set([...branch, ...parent.state.allocatedNodeIds]);
        const other = new Set(parent.state.weaponSetNodes?.[set === 1 ? 'set2' : 'set1'] ?? []);
        const targets = new Set(anchors.get(set));
        for (const id of own) {
          for (const next of bundle.tree.nodes[id]?.adj ?? []) targets.add(next);
        }
        for (const nodeId of targets) {
          if (stopped()) break;
          const node = bundle.tree.nodes[nodeId];
          if (!node || node.asc || own.has(nodeId)) continue;
          const scopes: Array<'set1' | 'set2' | 'shared'> = [];
          if (!other.has(nodeId)) scopes.push(scope);
          // A joint plan can buy common travel, or promote an existing branch and share its benefit.
          if (options.scope === 'both') scopes.push('shared');
          for (const targetScope of scopes) {
            if (stopped()) break;
            const result = planPassiveAllocation(bundle.tree, parent.state, { scope: targetScope, targetNodeId: nodeId });
            if (!result.ok || !result.added.length) continue;
            consider(parent, result.nextState, result.usageAfter.ordinarySpent - initialPaid,
              { kind: 'allocate_node_path', scope: targetScope, nodeId }, parent.refunds);
          }
        }
        if (parent.refunds < maxRefunds) for (const nodeId of branch) {
          if (stopped()) break;
          const result = planPassiveUnallocation(bundle.tree, parent.state, { scope, targetNodeId: nodeId });
          if (result.ok) consider(parent, result.nextState, result.usageAfter.ordinarySpent - initialPaid,
            { kind: 'unallocate_node', scope, nodeId }, parent.refunds + result.removed.length);
        }
      }
    }
    beam = frontier.sort((a, b) => b.score - a.score || a.refunds - b.refunds || a.paidDelta - b.paidDelta).slice(0, 4);
  }
  best.sort((a, b) => b.score - a.score || a.refunds - b.refunds || a.paidDelta - b.paidDelta);
  return { candidates: best.slice(0, 4), baselineReports: baseline, evaluations, timedOut: performance.now() >= deadline, evaluationLimitReached: evaluations >= limit };
}
