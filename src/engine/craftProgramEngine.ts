import type { CraftBase, CraftDb, CraftMod } from '../types/craftDb';
import { calculateDeterministicCraftOdds } from './craftProbability';
import {
  affixesPerSide,
  availableEssences,
  createCraftItem,
  createSeededRng,
  eligibleCraftMods,
  executeCraftStepRaw,
  getCraftDbBase,
  getCraftDbMod,
  isCraftBase,
  resolveEssenceChoices,
  specialCraftBase,
  supportedCraftAction,
  validateCraftTargets,
  type CraftItem,
  type CraftStep,
} from './craftSimEngine';
import { binomialWilsonInterval, type ProbabilityInterval } from './craftStatistics';

export type CraftCondition =
  | { type: 'has_all_targets' }
  | { type: 'has_any_target'; minCount: number }
  | { type: 'has_mod'; modId: string }
  | { type: 'has_fractured_target' }
  | { type: 'rarity_is'; rarity: 'Normal' | 'Magic' | 'Rare' }
  | { type: 'prefix_count_lt'; count: number }
  | { type: 'suffix_count_lt'; count: number }
  | { type: 'mod_count_lt'; count: number };

export type CraftProgramNode =
  | { kind: 'step'; step: CraftStep }
  | { kind: 'repeat_until'; condition: CraftCondition; maxIterations: number; body: CraftProgramNode[] }
  | { kind: 'if_else'; condition: CraftCondition; thenBody: CraftProgramNode[]; elseBody?: CraftProgramNode[] };

export interface CraftProgramPlan {
  item: CraftItem;
  program: CraftProgramNode[];
  targetModIds: string[];
  trials: number;
  seed: number;
  prices?: Record<string, number>;
  customWeights?: Record<string, number>;
  maxOperationsPerTrial?: number;
  amortizedSpent?: Record<string, number>;
}

export interface CraftProgramResult {
  trials: number;
  hits: number;
  hitProbability: number;
  expectedAttempts: number | null;
  expectedCostEx: number | null;
  p50CostEx: number | null;
  p90CostEx: number | null;
  averageSpent: Record<string, number>;
  avgOperationsPerTrial: number;
  missingPrices: string[];
  invalidTrials: number;
  operationCappedTrials: number;
  confidence95: ProbabilityInterval;
  stoppingReason: 'trials-completed' | 'operation-cap-reached';
}

export type CraftStrategyId = 'chaos_spam' | 'essence_exalt' | 'fracture_roll' | 'omen_guided';

export interface CompareCraftStrategiesInput {
  baseId: string;
  ilvl: number;
  targetModIds: readonly string[];
  prices?: Record<string, number>;
  trials?: number;
  seed?: number;
  customWeights?: Record<string, number>;
}

export interface CraftStrategyComparisonRow {
  strategyId: CraftStrategyId;
  nameKo: string;
  summaryKo: string;
  hitProbability: number;
  expectedAttempts: number | null;
  expectedCostEx: number | null;
  p50CostEx: number | null;
  p90CostEx: number | null;
  averageSpent: Record<string, number>;
  missingPrices: string[];
  isRecommended: boolean;
  applicable: boolean;
  skipReason?: string;
}

export interface CraftRecipeGraphEdge {
  id: string;
  from: string;
  to: string;
  costEx: number | null;
  successProbability: number;
  recoveryValueEx?: number;
}

export interface CheapestCraftRoute {
  edgeIds: string[];
  expectedCostEx: number | null;
  stopReason: 'target-reached' | 'missing-price' | 'unreachable' | 'step-cap';
  missingPriceEdgeIds: string[];
  budgetEx: number | null;
  overBudgetEx: number | null;
}

export interface ParsedCraftRecipeGraph {
  edges: CraftRecipeGraphEdge[];
  errors: string[];
}

/** Parse at most 40 user-authored `id | from | to | cost | probability | recovery` rows. */
export function parseCraftRecipeGraph(text: string): ParsedCraftRecipeGraph {
  const edges: CraftRecipeGraphEdge[] = [];
  const errors: string[] = [];
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  if (lines.length > 40) errors.push('경로는 최대 40개까지 입력할 수 있습니다.');
  for (const [index, line] of lines.slice(0, 40).entries()) {
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells.length < 5 || !cells[0] || !cells[1] || !cells[2]) {
      errors.push(`${index + 1}행: id | 시작 | 도착 | 비용 | 성공률 형식이 아닙니다.`);
      continue;
    }
    const costEx = cells[3] === '' || cells[3] === '?' ? null : Number(cells[3]);
    const successProbability = Number(cells[4]);
    const recoveryValueEx = cells[5] === undefined || cells[5] === '' ? undefined : Number(cells[5]);
    if ((costEx !== null && (!Number.isFinite(costEx) || costEx < 0)) ||
        !Number.isFinite(successProbability) || successProbability <= 0 || successProbability > 1 ||
        (recoveryValueEx !== undefined && (!Number.isFinite(recoveryValueEx) || recoveryValueEx < 0))) {
      errors.push(`${index + 1}행: 비용·성공률·회수 가치를 확인하세요.`);
      continue;
    }
    edges.push({ id: cells[0], from: cells[1], to: cells[2], costEx, successProbability,
      ...(recoveryValueEx !== undefined ? { recoveryValueEx } : {}) });
  }
  return { edges, errors };
}

/**
 * Bounded minimum expected-cost route for recipe graphs. A failed edge is modeled as a retry of
 * that edge; only failed attempts yield recovery value. Cycles are safe because Dijkstra only
 * accepts strict cost improvements and the explicit step cap remains visible in the result.
 */
export function findCheapestCraftRoute(input: {
  start: string;
  target: string;
  edges: readonly CraftRecipeGraphEdge[];
  maxSteps?: number;
  budgetEx?: number | null;
}): CheapestCraftRoute {
  const maxSteps = Math.max(1, Math.min(1_000, Math.trunc(input.maxSteps ?? 100)));
  const missingPriceEdgeIds = input.edges.filter((edge) => edge.costEx === null).map((edge) => edge.id);
  const adjacency = new Map<string, CraftRecipeGraphEdge[]>();
  for (const edge of input.edges) {
    if (!edge.id || !edge.from || !edge.to || !Number.isFinite(edge.successProbability) ||
        edge.successProbability <= 0 || edge.successProbability > 1) continue;
    adjacency.set(edge.from, [...(adjacency.get(edge.from) ?? []), edge]);
  }
  const queue: Array<{ node: string; cost: number; path: string[] }> = [{ node: input.start, cost: 0, path: [] }];
  const stateKey = (node: string, steps: number) => `${node}\u0000${steps}`;
  const best = new Map<string, number>([[stateKey(input.start, 0), 0]]);
  let hitStepCap = false;
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost || a.path.length - b.path.length);
    const current = queue.shift()!;
    if (current.cost !== best.get(stateKey(current.node, current.path.length))) continue;
    if (current.node === input.target) {
      const budgetEx = Number.isFinite(input.budgetEx) && (input.budgetEx ?? -1) >= 0 ? input.budgetEx! : null;
      return { edgeIds: current.path, expectedCostEx: current.cost, stopReason: 'target-reached', missingPriceEdgeIds,
        budgetEx, overBudgetEx: budgetEx === null ? null : Math.max(0, current.cost - budgetEx) };
    }
    if (current.path.length >= maxSteps) {
      hitStepCap = true;
      continue;
    }
    for (const edge of adjacency.get(current.node) ?? []) {
      if (edge.costEx === null || !Number.isFinite(edge.costEx) || edge.costEx < 0) continue;
      const recover = Number.isFinite(edge.recoveryValueEx) ? Math.max(0, edge.recoveryValueEx ?? 0) : 0;
      const expectedEdgeCost = Math.max(0, edge.costEx - (1 - edge.successProbability) * recover) / edge.successProbability;
      const nextCost = current.cost + expectedEdgeCost;
      const nextKey = stateKey(edge.to, current.path.length + 1);
      if (nextCost + 1e-12 >= (best.get(nextKey) ?? Infinity)) continue;
      best.set(nextKey, nextCost);
      queue.push({ node: edge.to, cost: nextCost, path: [...current.path, edge.id] });
    }
  }
  return {
    edgeIds: [],
    expectedCostEx: null,
    stopReason: hitStepCap ? 'step-cap' : missingPriceEdgeIds.length ? 'missing-price' : 'unreachable',
    missingPriceEdgeIds,
    budgetEx: Number.isFinite(input.budgetEx) && (input.budgetEx ?? -1) >= 0 ? input.budgetEx! : null,
    overBudgetEx: null,
  };
}

const HARD_MAX_OPS_PER_TRIAL = 250;

function collectSteps(nodes: readonly CraftProgramNode[], out: CraftStep[] = []): CraftStep[] {
  for (const node of nodes) {
    if (node.kind === 'step') out.push(node.step);
    else if (node.kind === 'repeat_until') collectSteps(node.body, out);
    else {
      collectSteps(node.thenBody, out);
      if (node.elseBody) collectSteps(node.elseBody, out);
    }
  }
  return out;
}

function countAffixSide(db: CraftDb, item: CraftItem, side: 'Prefix' | 'Suffix'): number {
  let count = 0;
  for (const entry of item.mods) {
    if (getCraftDbMod(db, entry.modId)?.type === side) count++;
  }
  return count;
}

export function evaluateCraftCondition(
  db: CraftDb,
  item: CraftItem,
  condition: CraftCondition,
  targetModIds: readonly string[],
): boolean {
  switch (condition.type) {
    case 'has_all_targets':
      return targetModIds.every((id) => item.mods.some((m) => m.modId === id));
    case 'has_any_target':
      return (
        targetModIds.filter((id) => item.mods.some((m) => m.modId === id)).length >=
        condition.minCount
      );
    case 'has_mod':
      return item.mods.some((m) => m.modId === condition.modId);
    case 'has_fractured_target':
      return item.mods.some((m) => m.fractured && targetModIds.includes(m.modId));
    case 'rarity_is':
      return item.rarity === condition.rarity;
    case 'prefix_count_lt':
      return countAffixSide(db, item, 'Prefix') < condition.count;
    case 'suffix_count_lt':
      return countAffixSide(db, item, 'Suffix') < condition.count;
    case 'mod_count_lt':
      return item.mods.length < condition.count;
  }
}

function quantile(sorted: readonly number[], q: number): number | null {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function cloneCraftItem(item: CraftItem, resetSpent = true): CraftItem {
  return {
    ...item,
    mods: item.mods.map((m) => ({ ...m, lines: [...m.lines] })),
    enchant: [...item.enchant],
    spent: resetSpent ? {} : { ...item.spent },
  };
}

export function runCraftProgramSimulation(
  db: CraftDb,
  plan: CraftProgramPlan,
): CraftProgramResult {
  const base = getCraftDbBase(db, plan.item.baseId);
  if (base?.probabilityModel === 'unavailable') {
    throw new Error(
      `버전 ${base.dataVersion ?? db.releaseSource?.gameVersion ?? db.gameVersion ?? '1.0'} 데이터는 후보 자격만 제공하고 결과 가중치는 제공하지 않아 반복 확률 실험을 지원하지 않습니다.`,
    );
  }
  if (!Number.isInteger(plan.trials) || plan.trials < 100 || plan.trials > 100_000 || !plan.program.length) {
    throw new Error('1개 이상의 프로그램 노드와 100~100,000회의 시뮬레이션을 선택하세요.');
  }

  const allSteps = collectSteps(plan.program);
  validateCraftTargets(db, {
    item: plan.item,
    steps: allSteps,
    targetModIds: plan.targetModIds,
  });

  const maxOps = Math.min(
    HARD_MAX_OPS_PER_TRIAL,
    Math.max(1, Math.trunc(plan.maxOperationsPerTrial ?? HARD_MAX_OPS_PER_TRIAL)),
  );
  const random = createSeededRng(plan.seed);
  const prices = plan.prices ?? {};
  const amortized = plan.amortizedSpent ?? {};

  let hits = 0;
  let invalidTrials = 0;
  let operationCappedTrials = 0;
  let totalOps = 0;
  const averageSpent: Record<string, number> = {};
  const trialOutcomes: Array<{ hit: boolean; spent: Record<string, number> }> = [];

  for (let i = 0; i < plan.trials; i++) {
    let item = cloneCraftItem(plan.item, true);
    for (const [currency, amount] of Object.entries(amortized)) {
      if (amount > 0) item.spent[currency] = (item.spent[currency] ?? 0) + amount;
    }

    let ops = 0;
    let valid = true;

    const runNodes = (nodes: readonly CraftProgramNode[]) => {
      for (const node of nodes) {
        if (!valid || ops >= maxOps) return;
        if (node.kind === 'step') {
          ops++;
          try {
            item = executeCraftStepRaw(db, item, node.step, random, plan.customWeights);
          } catch {
            valid = false;
            return;
          }
        } else if (node.kind === 'if_else') {
          const branch = evaluateCraftCondition(db, item, node.condition, plan.targetModIds)
            ? node.thenBody
            : node.elseBody;
          if (branch?.length) runNodes(branch);
        } else if (node.kind === 'repeat_until') {
          const iterCap = Math.min(HARD_MAX_OPS_PER_TRIAL, Math.max(0, Math.trunc(node.maxIterations)));
          for (let iter = 0; iter < iterCap; iter++) {
            if (!valid || ops >= maxOps) break;
            if (evaluateCraftCondition(db, item, node.condition, plan.targetModIds)) break;
            const beforeOps = ops;
            runNodes(node.body);
            if (ops === beforeOps) break;
          }
        }
      }
    };

    runNodes(plan.program);
    totalOps += ops;
    if (!valid) invalidTrials++;
    if (valid && ops >= maxOps && !evaluateCraftCondition(db, item, { type: 'has_all_targets' }, plan.targetModIds)) {
      operationCappedTrials++;
    }

    const hit =
      valid && plan.targetModIds.every((id) => item.mods.some((m) => m.modId === id));
    if (hit) hits++;

    for (const [name, count] of Object.entries(item.spent)) {
      averageSpent[name] = (averageSpent[name] ?? 0) + count;
    }
    trialOutcomes.push({ hit, spent: item.spent });
  }

  const missingPrices: string[] = [];
  let avgTotalCostEx = 0;
  for (const currency of Object.keys(averageSpent)) {
    averageSpent[currency] /= plan.trials;
    const price = prices[currency.toLowerCase()] ?? prices[currency];
    if (!Number.isFinite(price) || price <= 0) {
      missingPrices.push(currency);
    } else {
      avgTotalCostEx += price * averageSpent[currency];
    }
  }

  const hitProbability = hits / plan.trials;
  const expectedAttempts = hits > 0 ? 1 / hitProbability : null;
  const hasAllPrices = missingPrices.length === 0;
  const expectedCostEx =
    hits > 0 && hasAllPrices ? avgTotalCostEx / hitProbability : null;

  let p50CostEx: number | null = null;
  let p90CostEx: number | null = null;

  if (hits > 0 && hasAllPrices) {
    const trialCosts = trialOutcomes.map((outcome) => {
      let sum = 0;
      for (const [currency, count] of Object.entries(outcome.spent)) {
        const price = prices[currency.toLowerCase()] ?? prices[currency];
        if (Number.isFinite(price) && price > 0) sum += price * count;
      }
      return { hit: outcome.hit, costEx: sum };
    });

    if (hits === plan.trials) {
      const sorted = trialCosts.map((t) => t.costEx).sort((a, b) => a - b);
      p50CostEx = quantile(sorted, 0.5);
      p90CostEx = quantile(sorted, 0.9);
    } else {
      const sampleRng = createSeededRng((plan.seed ^ 0x9e3779b9) >>> 0);
      const sampleRuns = 2000;
      const maxRetries = Math.min(20000, Math.max(100, Math.ceil(40 / hitProbability)));
      const completionCosts: number[] = [];
      for (let r = 0; r < sampleRuns; r++) {
        let totalEx = 0;
        for (let attempt = 0; attempt < maxRetries; attempt++) {
          const picked = trialCosts[Math.floor(sampleRng() * trialCosts.length)];
          totalEx += picked.costEx;
          if (picked.hit) break;
        }
        completionCosts.push(totalEx);
      }
      completionCosts.sort((a, b) => a - b);
      p50CostEx = quantile(completionCosts, 0.5);
      p90CostEx = quantile(completionCosts, 0.9);
    }
  }

  return {
    trials: plan.trials,
    hits,
    hitProbability,
    expectedAttempts,
    expectedCostEx,
    p50CostEx,
    p90CostEx,
    averageSpent,
    avgOperationsPerTrial: totalOps / plan.trials,
    missingPrices,
    invalidTrials,
    operationCappedTrials,
    confidence95: binomialWilsonInterval(hits, plan.trials),
    stoppingReason: operationCappedTrials > 0 ? 'operation-cap-reached' : 'trials-completed',
  };
}

function buildMissingPrefixCheck(
  prefixTargets: readonly CraftMod[],
  thenMissing: CraftProgramNode[],
  elseAllPresent: CraftProgramNode[],
): CraftProgramNode[] {
  let node: CraftProgramNode[] = elseAllPresent;
  for (let i = prefixTargets.length - 1; i >= 0; i--) {
    node = [
      {
        kind: 'if_else',
        condition: { type: 'has_mod', modId: prefixTargets[i].id },
        thenBody: node,
        elseBody: thenMissing,
      },
    ];
  }
  return node;
}

function buildMissingSuffixCheck(
  suffixTargets: readonly CraftMod[],
  thenMissing: CraftProgramNode[],
  elseAllPresent: CraftProgramNode[],
): CraftProgramNode[] {
  let node: CraftProgramNode[] = elseAllPresent;
  for (let i = suffixTargets.length - 1; i >= 0; i--) {
    node = [
      {
        kind: 'if_else',
        condition: { type: 'has_mod', modId: suffixTargets[i].id },
        thenBody: node,
        elseBody: thenMissing,
      },
    ];
  }
  return node;
}

function pickBestEssenceForTargets(
  db: CraftDb,
  base: CraftBase,
  targetMods: readonly CraftMod[],
  requireRareReplacer = false,
) {
  const essences = availableEssences(db, base).filter((e) => {
    const isRareReplacer = e.nameEn.startsWith('Perfect ') || e.id.includes('CorruptedEssence');
    return requireRareReplacer ? isRareReplacer : true;
  });
  if (!essences.length) return null;

  const targetIds = new Set(targetMods.map((m) => m.id));
  const targetGroups = new Set(targetMods.map((m) => m.group));
  const targetTypes = new Set(targetMods.map((m) => m.type));

  const scored = essences.map((e) => {
    const choices = resolveEssenceChoices(db, base, e);
    const exactHit = choices.some((m) => targetIds.has(m.id)) ? 1000 : 0;
    const groupHit = choices.some((m) => targetGroups.has(m.group)) ? 200 : 0;
    const sideHit = choices.some((m) => targetTypes.has(m.type)) ? 50 : 0;
    return { essence: e, score: exactHit + groupHit + sideHit + e.tierLevel };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.essence ?? null;
}

function buildFracturedStartItem(
  db: CraftDb,
  base: CraftBase,
  ilvl: number,
  lockedTarget: CraftMod,
  allTargets: readonly CraftMod[],
): CraftItem {
  const item = createCraftItem(base.id, ilvl);
  item.rarity = 'Rare';
  item.mods.push({
    modId: lockedTarget.id,
    lines: [...lockedTarget.lines],
    fractured: true,
  });

  const limit = affixesPerSide(base);
  const eligible = eligibleCraftMods(db, base.id, ilvl);
  const usedGroups = new Set(allTargets.map((m) => m.group));
  const counts = {
    Prefix: lockedTarget.type === 'Prefix' ? 1 : 0,
    Suffix: lockedTarget.type === 'Suffix' ? 1 : 0,
  };

  for (const candidate of eligible) {
    if (item.mods.length >= 4) break;
    if (usedGroups.has(candidate.group)) continue;
    if (counts[candidate.type] >= limit) continue;
    usedGroups.add(candidate.group);
    counts[candidate.type]++;
    item.mods.push({
      modId: candidate.id,
      lines: [...candidate.lines],
      fractured: false,
    });
  }

  return item;
}

export function compareCraftStrategies(
  db: CraftDb,
  input: CompareCraftStrategiesInput,
): CraftStrategyComparisonRow[] {
  const {
    baseId,
    ilvl,
    targetModIds,
    prices = {},
    trials = 1000,
    seed = 1,
    customWeights,
  } = input;

  const base = getCraftDbBase(db, baseId);
  if (!base || !isCraftBase(base)) {
    throw new Error('제작 가능한 베이스를 선택하세요.');
  }
  if (base.probabilityModel === 'unavailable') {
    throw new Error(
      `버전 ${base.dataVersion ?? db.releaseSource?.gameVersion ?? db.gameVersion ?? '1.0'} 데이터는 후보 자격만 제공하고 결과 가중치는 제공하지 않아 전략 비교를 지원하지 않습니다.`,
    );
  }

  const targetMods = targetModIds.map((id) => {
    const m = getCraftDbMod(db, id);
    if (!m) throw new Error(`알 수 없는 목표 옵션입니다: ${id}`);
    return m;
  });

  validateCraftTargets(db, {
    item: createCraftItem(baseId, ilvl),
    steps: [],
    targetModIds: [...targetModIds],
  });

  const special = specialCraftBase(base);
  const limit = affixesPerSide(base);
  const rows: CraftStrategyComparisonRow[] = [];

  // 1. 카오스 스팸 (Chaos Spam)
  if (!supportedCraftAction(base, 'chaos') || !supportedCraftAction(base, 'regal')) {
    rows.push({
      strategyId: 'chaos_spam',
      nameKo: '카오스 스팸 (Chaos Spam)',
      summaryKo: '일반 베이스 → 희귀(4옵션) 업그레이드 후 목표 달성까지 카오스 오브 반복',
      hitProbability: 0,
      expectedAttempts: null,
      expectedCostEx: null,
      p50CostEx: null,
      p90CostEx: null,
      averageSpent: {},
      missingPrices: [],
      isRecommended: false,
      applicable: false,
      skipReason: '이 베이스(플라스크/호신부 등)는 카오스 오브 반복 제작을 지원하지 않습니다.',
    });
  } else {
    const chaosProgram: CraftProgramNode[] = [
      { kind: 'step', step: { action: 'transmute' } },
      { kind: 'step', step: { action: 'augment' } },
      { kind: 'step', step: { action: 'regal' } },
      { kind: 'step', step: { action: 'exalt' } },
      {
        kind: 'repeat_until',
        condition: { type: 'has_all_targets' },
        maxIterations: 60,
        body: [{ kind: 'step', step: { action: 'chaos' } }],
      },
    ];
    const res = runCraftProgramSimulation(db, {
      item: createCraftItem(baseId, ilvl),
      program: chaosProgram,
      targetModIds: [...targetModIds],
      trials,
      seed,
      prices,
      customWeights,
    });
    rows.push({
      strategyId: 'chaos_spam',
      nameKo: '카오스 스팸 (Chaos Spam)',
      summaryKo: '일반 베이스 → 희귀(4옵션) 업그레이드 후 목표 달성까지 카오스 오브 반복',
      hitProbability: res.hitProbability,
      expectedAttempts: res.expectedAttempts,
      expectedCostEx: res.expectedCostEx,
      p50CostEx: res.p50CostEx,
      p90CostEx: res.p90CostEx,
      averageSpent: res.averageSpent,
      missingPrices: res.missingPrices,
      isRecommended: false,
      applicable: true,
    });
  }

  // 2. 에센스 + 엑잘 슬램 (Essence + Exalt)
  const chosenEssence = !special ? pickBestEssenceForTargets(db, base, targetMods, false) : null;
  if (special || !chosenEssence) {
    rows.push({
      strategyId: 'essence_exalt',
      nameKo: '에센스 + 엑잘 슬램 (Essence + Exalt)',
      summaryKo: '목표 일치 또는 최적 에센스로 1옵션 확정 후 잔여 슬롯 엑잘 슬램',
      hitProbability: 0,
      expectedAttempts: null,
      expectedCostEx: null,
      p50CostEx: null,
      p90CostEx: null,
      averageSpent: {},
      missingPrices: [],
      isRecommended: false,
      applicable: false,
      skipReason: special
        ? '특수 베이스(주얼/플라스크/호신부/경로석)는 에센스를 사용할 수 없습니다.'
        : '이 베이스에 적용 가능한 에센스 데이터가 없습니다.',
    });
  } else {
    const isRareEssence =
      chosenEssence.nameEn.startsWith('Perfect ') ||
      chosenEssence.id.includes('CorruptedEssence');
    const maxSlots = limit * 2;
    const exaltStep: CraftProgramNode = {
      kind: 'if_else',
      condition: { type: 'has_all_targets' },
      thenBody: [],
      elseBody: [
        {
          kind: 'if_else',
          condition: { type: 'mod_count_lt', count: maxSlots },
          thenBody: [{ kind: 'step', step: { action: 'exalt' } }],
        },
      ],
    };
    const essenceProgram: CraftProgramNode[] = isRareEssence
      ? [
          { kind: 'step', step: { action: 'transmute' } },
          { kind: 'step', step: { action: 'augment' } },
          { kind: 'step', step: { action: 'regal' } },
          { kind: 'step', step: { action: 'essence', essenceId: chosenEssence.id } },
          exaltStep,
          exaltStep,
          exaltStep,
        ]
      : [
          { kind: 'step', step: { action: 'transmute' } },
          { kind: 'step', step: { action: 'essence', essenceId: chosenEssence.id } },
          exaltStep,
          exaltStep,
          exaltStep,
          exaltStep,
        ];
    const res = runCraftProgramSimulation(db, {
      item: createCraftItem(baseId, ilvl),
      program: essenceProgram,
      targetModIds: [...targetModIds],
      trials,
      seed: seed + 101,
      prices,
      customWeights,
    });
    rows.push({
      strategyId: 'essence_exalt',
      nameKo: '에센스 + 엑잘 슬램 (Essence + Exalt)',
      summaryKo: `${chosenEssence.nameKo ?? chosenEssence.nameEn} 확정 부여 후 잔여 슬롯 엑잘 슬램`,
      hitProbability: res.hitProbability,
      expectedAttempts: res.expectedAttempts,
      expectedCostEx: res.expectedCostEx,
      p50CostEx: res.p50CostEx,
      p90CostEx: res.p90CostEx,
      averageSpent: res.averageSpent,
      missingPrices: res.missingPrices,
      isRecommended: false,
      applicable: true,
    });
  }

  // 3. 분열 잠금 + 반복 재련 (Fractured Lock + Roll)
  if (special || !supportedCraftAction(base, 'fracture') || targetMods.length < 2) {
    rows.push({
      strategyId: 'fracture_roll',
      nameKo: '분열 잠금 + 반복 재련 (Fractured Lock + Roll)',
      summaryKo: '최난도 목표 1옵션 분열 잠금(1/4 성공률 기준 4회분 반영) 후 잔여 목표 재련',
      hitProbability: 0,
      expectedAttempts: null,
      expectedCostEx: null,
      p50CostEx: null,
      p90CostEx: null,
      averageSpent: {},
      missingPrices: [],
      isRecommended: false,
      applicable: false,
      skipReason:
        special || !supportedCraftAction(base, 'fracture')
          ? '이 베이스는 분열의 오브를 사용할 수 없습니다.'
          : '분열 잠금 전략은 목표 옵션이 2개 이상일 때(최난도 1개 잠금 후 나머지 재련) 적용됩니다.',
    });
  } else {
    // Pick the rarest target mod (lowest single-roll probability) to fracture
    const breakdown = calculateDeterministicCraftOdds(db, {
      baseId,
      ilvl,
      targetModIds,
      method: 'chaos',
      customWeights,
    });
    const rarest = [...breakdown.perTarget].sort(
      (a, b) => a.singleRollProb - b.singleRollProb,
    )[0];
    const lockedTarget =
      targetMods.find((m) => m.id === rarest?.modId) ?? targetMods[0];
    const remainingTargets = targetMods.filter((m) => m.id !== lockedTarget.id);
    const rareEssence = remainingTargets.length
      ? pickBestEssenceForTargets(db, base, remainingTargets, true)
      : null;
    const rareEssenceHitsRemaining =
      rareEssence &&
      resolveEssenceChoices(db, base, rareEssence).some((m) =>
        remainingTargets.some((t) => t.id === m.id),
      );

    const startItem = buildFracturedStartItem(db, base, ilvl, lockedTarget, targetMods);
    const fractureProgram: CraftProgramNode[] = [];
    if (rareEssence && rareEssenceHitsRemaining) {
      fractureProgram.push({
        kind: 'if_else',
        condition: { type: 'has_all_targets' },
        thenBody: [],
        elseBody: [{ kind: 'step', step: { action: 'essence', essenceId: rareEssence.id } }],
      });
    }
    fractureProgram.push({
      kind: 'repeat_until',
      condition: { type: 'has_all_targets' },
      maxIterations: 60,
      body: [{ kind: 'step', step: { action: 'chaos' } }],
    });

    const res = runCraftProgramSimulation(db, {
      item: startItem,
      program: fractureProgram,
      targetModIds: [...targetModIds],
      trials,
      seed: seed + 202,
      prices,
      customWeights,
      amortizedSpent: { 'Fracturing Orb': 4 },
    });
    const lockedLabel = lockedTarget.stats.find((s) => s.textKo)?.textKo ?? lockedTarget.lines[0];
    rows.push({
      strategyId: 'fracture_roll',
      nameKo: '분열 잠금 + 반복 재련 (Fractured Lock + Roll)',
      summaryKo: `[${lockedLabel}] 분열 잠금(분열의 오브 1/4 확률 기준 4회분 선반영) 후 ${rareEssenceHitsRemaining && rareEssence ? `${rareEssence.nameKo ?? rareEssence.nameEn} + ` : ''}카오스 반복`,
      hitProbability: res.hitProbability,
      expectedAttempts: res.expectedAttempts,
      expectedCostEx: res.expectedCostEx,
      p50CostEx: res.p50CostEx,
      p90CostEx: res.p90CostEx,
      averageSpent: res.averageSpent,
      missingPrices: res.missingPrices,
      isRecommended: false,
      applicable: true,
    });
  }

  // 4. 징조 가이드 (Omen-Guided: 접두/접미/깎아내기)
  if (special) {
    rows.push({
      strategyId: 'omen_guided',
      nameKo: '징조 가이드 (접두/접미/깎아내기)',
      summaryKo: '접두·접미 집중 엑잘 + 깎아내기 징조(Omen of Whittling) 카오스 순환',
      hitProbability: 0,
      expectedAttempts: null,
      expectedCostEx: null,
      p50CostEx: null,
      p90CostEx: null,
      averageSpent: {},
      missingPrices: [],
      isRecommended: false,
      applicable: false,
      skipReason: '특수 베이스(주얼/플라스크/호신부/경로석)는 징조를 사용할 수 없습니다.',
    });
  } else {
    const prefixTargets = targetMods.filter((m) => m.type === 'Prefix');
    const suffixTargets = targetMods.filter((m) => m.type === 'Suffix');

    const exaltPrefixOrWhittle: CraftProgramNode[] = [
      {
        kind: 'if_else',
        condition: { type: 'prefix_count_lt', count: limit },
        thenBody: [{ kind: 'step', step: { action: 'exalt', omen: 'prefix' } }],
        elseBody: [{ kind: 'step', step: { action: 'chaos', omen: 'whittling' } }],
      },
    ];
    const exaltSuffixOrWhittle: CraftProgramNode[] = [
      {
        kind: 'if_else',
        condition: { type: 'suffix_count_lt', count: limit },
        thenBody: [{ kind: 'step', step: { action: 'exalt', omen: 'suffix' } }],
        elseBody: [{ kind: 'step', step: { action: 'chaos', omen: 'whittling' } }],
      },
    ];

    let loopBody: CraftProgramNode[];
    if (prefixTargets.length > 0 && suffixTargets.length === 0) {
      loopBody = exaltPrefixOrWhittle;
    } else if (suffixTargets.length > 0 && prefixTargets.length === 0) {
      loopBody = exaltSuffixOrWhittle;
    } else {
      const suffixStep = buildMissingSuffixCheck(
        suffixTargets,
        exaltSuffixOrWhittle,
        [{ kind: 'step', step: { action: 'chaos', omen: 'whittling' } }],
      );
      loopBody = buildMissingPrefixCheck(
        prefixTargets,
        [
          {
            kind: 'if_else',
            condition: { type: 'prefix_count_lt', count: limit },
            thenBody: [{ kind: 'step', step: { action: 'exalt', omen: 'prefix' } }],
            elseBody: suffixStep,
          },
        ],
        suffixStep,
      );
    }

    const omenProgram: CraftProgramNode[] = [
      { kind: 'step', step: { action: 'transmute' } },
      { kind: 'step', step: { action: 'augment' } },
      { kind: 'step', step: { action: 'regal' } },
      {
        kind: 'repeat_until',
        condition: { type: 'has_all_targets' },
        maxIterations: 45,
        body: loopBody,
      },
    ];

    const res = runCraftProgramSimulation(db, {
      item: createCraftItem(baseId, ilvl),
      program: omenProgram,
      targetModIds: [...targetModIds],
      trials,
      seed: seed + 303,
      prices,
      customWeights,
    });
    rows.push({
      strategyId: 'omen_guided',
      nameKo: '징조 가이드 (접두/접미/깎아내기)',
      summaryKo: '접두/접미 징조 엑잘 슬램 + 깎아내기 징조(Omen of Whittling)로 최저 레벨 옵션 선별 교체',
      hitProbability: res.hitProbability,
      expectedAttempts: res.expectedAttempts,
      expectedCostEx: res.expectedCostEx,
      p50CostEx: res.p50CostEx,
      p90CostEx: res.p90CostEx,
      averageSpent: res.averageSpent,
      missingPrices: res.missingPrices,
      isRecommended: false,
      applicable: true,
    });
  }

  // Rank applicable strategies and tag the best one
  rows.sort((a, b) => {
    if (a.applicable !== b.applicable) return a.applicable ? -1 : 1;
    const aHasCost = a.expectedCostEx !== null;
    const bHasCost = b.expectedCostEx !== null;
    if (aHasCost !== bHasCost) return aHasCost ? -1 : 1;
    if (aHasCost && bHasCost) return a.expectedCostEx! - b.expectedCostEx!;
    return b.hitProbability - a.hitProbability;
  });

  const best = rows.find((r) => r.applicable && (r.expectedCostEx !== null || r.hitProbability > 0));
  if (best) best.isRecommended = true;

  return rows;
}
