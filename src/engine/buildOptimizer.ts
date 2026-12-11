import {
  POE2_UNIQUE_ITEMS,
  createWeaponSet2FromGear,
  equipUniqueToSlot,
  type Poe2UniqueItemDef,
} from '../data/poe2ItemCatalog';
import { gearSlotFromPobItemText, socketableNames } from './pobItemText';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type {
  BudgetTierId,
  BuildProposalAudit,
  HardFloorId,
  ProposalOp,
  VerificationCertificate,
} from '../types/ai';
import type { GearSlotId, Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import {
  buildApproxSteinerTree,
  findAlternativeEqualPathSwaps,
  getAnchorMetricCache,
  isConnectedMainTree,
  pruneLeavesToBudget,
  type AnchorMetricCache,
} from './anchorSteiner';
import {
  buildBossBaselineState,
  buildVerificationCertificate,
  defaultBossPresetForLevel,
  evaluateHardFloors,
  floorInputFromTsReport,
  type BossBaselinePresetId,
  type FloorEvaluationResult,
  type HardFloorSpec,
} from './buildFloors';
import { weaponSetScenario } from './weaponSetScenario';
import { pob2VerificationBlockers } from './pob2XmlCodec';
import { validatePassiveAllocations } from './buildTreeExtras';
import { calculatePob2Build, computeOptimalSupportLinks } from './pob2Engine';

export type OptimizerObjective = 'dps' | 'ehp' | 'balanced' | 'max_hit';

export interface BudgetTierSpec {
  tier: BudgetTierId;
  labelKo: string;
  maxEx: number;
}

export interface OptimizerUniqueCandidate {
  id: string;
  slotId: GearSlotId;
  nameKo: string;
  nameEn: string;
  priceEx: number | null;
  /** Optional PoB2 raw item text (used when candidate came from PoB2 uniqueDB). */
  rawText?: string;
  /** Optional TS catalog item when using built-in catalog. */
  catalogDef?: Poe2UniqueItemDef;
}

export interface BuildOptimizerRequest {
  objective?: OptimizerObjective;
  bossPreset?: BossBaselinePresetId;
  floorOverrides?: Partial<HardFloorSpec>;
  allowSelfAppliedDebuffs?: boolean;
  maxAdditionalPoints?: number;
  maxRespecPoints?: number | 'unlimited';
  /** Live Divine-to-Exalted rate used to construct the 4-tier ladder (0Ex / 20Ex / 1Div / 5Div). */
  divineExRate?: number;
  budgetTiers?: BudgetTierSpec[];
  uniquePriceExByName?: Record<string, number>;
  includeUnknownPriceUniques?: boolean;
  extraUniqueCandidates?: OptimizerUniqueCandidate[];
  runAntiMetaPass?: boolean;
  /** Explicit user-banned uniques applied across all passes. */
  tabooUniques?: string[];
  /** Live market popular uniques blocked ONLY during the Anti-Meta Taboo Pass (not primary search). */
  antiMetaPopularUniques?: string[];
  tabooKeystoneIds?: string[];
  temporalPlan?: {
    enabled: boolean;
    currentLevel?: number;
    targetLevel?: number;
    tempRespecAllowance?: number;
  };
  budgetMs?: number;
  /** Deterministic evaluation cap (when set, bounds search by eval count instead of wall-clock jitter). */
  maxEvaluations?: number;
  seed?: number;
}

export interface OptimizedCandidate {
  id: string;
  niche: BuildProposalAudit['niche'];
  budgetTier: BudgetTierId;
  budgetTierLabelKo: string;
  titleKo: string;
  summaryKo: string;
  state: Pob2BuildState;
  report: Pob2CalcReport;
  floorEval: FloorEvaluationResult;
  certificate: VerificationCertificate;
  objectiveScore: number;
  estimatedCostEx: number;
  respecPointsUsed: number;
  addedNodeIds: string[];
  removedNodeIds: string[];
  anointNodeId: string | null;
  equippedUniques: Array<{ slotId: GearSlotId; nameKo: string; nameEn: string; priceEx: number | null; rawText?: string }>;
  optimalSupportIds: string[];
  operations: ProposalOp[];
  antiMetaBlockedKo?: string[];
  temporalPlan?: {
    currentLevel: number;
    targetLevel: number;
    rentNodeIds: string[];
    endgamePivotNodeIds: string[];
  };
}

export interface BudgetTierOptimizationSummary {
  tier: BudgetTierId;
  labelKo: string;
  maxEx: number;
  feasibleFound: boolean;
  timedOut?: boolean;
  bestCandidate: OptimizedCandidate | null;
  closestInfeasible: OptimizedCandidate | null;
  bottlenecksKo: string[];
}

export interface BuildOptimizationResult {
  feasibleFound: boolean;
  objective: OptimizerObjective;
  bossPreset: BossBaselinePresetId;
  configLock: VerificationCertificate['configLock'];
  floorSpec: HardFloorSpec;
  baseReport: Pob2CalcReport;
  baseFloorEval: FloorEvaluationResult;
  tierResults: BudgetTierOptimizationSummary[];
  antiMetaCandidate: OptimizedCandidate | null;
  antiMetaBlockedKo: string[];
  temporalCandidate: OptimizedCandidate | null;
  /** Top distinct feasible candidates ready for PoB2 re-verification and BuildProposal creation. */
  candidates: OptimizedCandidate[];
  bottlenecksKo: string[];
  diagnostics: {
    evaluations: number;
    elapsedMs: number;
    cacheMs: number;
    timedOut: boolean;
    seed: number;
    maxRespecPoints: number | 'unlimited';
    maxPoints: number;
  };
}

export interface BuildOptimizerHooks {
  signal?: AbortSignal;
  onProgress?: (note: string) => void;
}

interface AnchorProfile {
  anchorPos: number;
  nodeIdx: number;
  nodeId: string;
  kind: number;
  dpsGain: number;
  ehpGain: number;
  physGain: number;
  eleGain: number;
  chaosGain: number;
  resGain: number;
  manaGain: number;
  attrGain: number;
  moveGain: number;
  speedGain: number;
  composite: number;
}

interface Genome {
  anchors: number[];
  anointNodeId: string | null;
  uniques: Partial<Record<GearSlotId, OptimizerUniqueCandidate>>;
}

interface EvaluatedGenome {
  genome: Genome;
  mainNodeIndices: number[];
  mainNodeIds: string[];
  state: Pob2BuildState;
  report: Pob2CalcReport;
  floorEval: FloorEvaluationResult;
  objectiveScore: number;
  estimatedCostEx: number;
  respecUsed: number;
  totalMainPoints: number;
  feasible: boolean;
  extraViolation: number;
  extraBottlenecksKo: string[];
  totalViolation: number;
}

/** Fallback league-start reference prices for built-in catalog uniques when live market map lacks them. */
const FALLBACK_CATALOG_PRICE_EX: Readonly<Record<string, number>> = {
  'uniq-astramentis': 800,
  'uniq-headhunter': 1400,
  'uniq-ingenuity': 450,
  'uniq-dream-fragments': 320,
  'uniq-choir-of-the-storm': 180,
  'uniq-everlasting-gaze': 65,
  'uniq-mings-heart': 12,
  'uniq-ghostwrithe': 4,
  'uniq-wanderlust': 1,
  'uniq-goldrim': 2,
  'uniq-pillar-of-the-caged-god': 5,
  'uniq-widowhail': 8,
  'uniq-oaksworn': 6,
  'uniq-polcirkeln': 15,
  'uniq-kitokos-current': 9,
  'uniq-blueflame-bracers': 7,
  'uniq-blackbraid': 14,
  'uniq-the-three-dragons': 10,
  'uniq-lifesprig': 2,
  'uniq-tabula-rasa': 45,
  'uniq-ventors-gamble': 90,
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildDefaultBudgetTiers(divineExRate = 110): BudgetTierSpec[] {
  const div = Math.max(20, Math.round(Number.isFinite(divineExRate) && divineExRate > 0 ? divineExRate : 110));
  return [
    { tier: 'ssf_0ex', labelKo: '맨땅 (0 Ex)', maxEx: 0 },
    { tier: 'budget_20ex', labelKo: '초반 (20 Ex)', maxEx: 20 },
    { tier: 'mid_1div', labelKo: `중반 (1 Div · ${div} Ex)`, maxEx: div },
    { tier: 'end_5div', labelKo: `엔드 (5 Div · ${div * 5} Ex)`, maxEx: div * 5 },
  ];
}

function normalizeName(s: string): string {
  return s.trim().toLowerCase();
}

function buildUniquePool(
  req: BuildOptimizerRequest,
  maxEx: number,
  tabooUniqueNames: ReadonlySet<string>,
): OptimizerUniqueCandidate[] {
  if (maxEx <= 0) return [];
  const priceMap = req.uniquePriceExByName ?? {};
  const includeUnknown = Boolean(req.includeUnknownPriceUniques);
  const out: OptimizerUniqueCandidate[] = [];
  const seen = new Set<string>();

  const pushIfAllowed = (cand: OptimizerUniqueCandidate) => {
    const key = `${cand.slotId}:${normalizeName(cand.nameEn)}`;
    if (seen.has(key)) return;
    if (tabooUniqueNames.has(normalizeName(cand.nameEn)) || tabooUniqueNames.has(normalizeName(cand.nameKo))) {
      return;
    }
    if (cand.priceEx === null) {
      if (!includeUnknown) return;
    } else if (cand.priceEx > maxEx) {
      return;
    }
    seen.add(key);
    out.push(cand);
  };

  for (const extra of req.extraUniqueCandidates ?? []) {
    const livePrice = priceMap[normalizeName(extra.nameEn)];
    const priceEx =
      typeof livePrice === 'number' && Number.isFinite(livePrice)
        ? livePrice
        : extra.priceEx;
    pushIfAllowed({ ...extra, priceEx });
  }

  for (const u of POE2_UNIQUE_ITEMS) {
    const livePrice = priceMap[normalizeName(u.nameEn)];
    const fallbackPrice = FALLBACK_CATALOG_PRICE_EX[u.id];
    const priceEx =
      typeof livePrice === 'number' && Number.isFinite(livePrice)
        ? livePrice
        : typeof fallbackPrice === 'number'
          ? fallbackPrice
          : null;
    pushIfAllowed({
      id: u.id,
      slotId: u.slotId,
      nameKo: u.nameKo,
      nameEn: u.nameEn,
      priceEx,
      catalogDef: u,
    });
  }

  return out;
}

function scoreObjective(
  report: Pob2CalcReport,
  base: Pob2CalcReport,
  objective: OptimizerObjective,
  floorSpec: HardFloorSpec,
): number {
  const dpsRatio = report.effectiveDps / Math.max(1, base.effectiveDps);
  const physRatio = report.physMaxHit / Math.max(1, floorSpec.minPhysMaxHit);
  const eleRatio = report.eleMaxHit / Math.max(1, floorSpec.minEleMaxHit);
  const chaosRatio =
    report.chaosResPct >= 100
      ? 2.0
      : report.chaosMaxHit / Math.max(1, floorSpec.minChaosMaxHit);
  const minHitMargin = Math.min(physRatio, eleRatio, chaosRatio);
  const ehpRatio = report.overallEhp / Math.max(1, base.overallEhp);

  switch (objective) {
    case 'dps':
      return dpsRatio * 100 + Math.min(2, minHitMargin) * 5;
    case 'ehp':
      return minHitMargin * 60 + ehpRatio * 35 + dpsRatio * 10;
    case 'max_hit':
      return minHitMargin * 90 + (physRatio + eleRatio + Math.min(3, chaosRatio)) * 8 + dpsRatio * 5;
    case 'balanced':
    default:
      return Math.sqrt(Math.max(0.01, dpsRatio) * Math.max(0.01, minHitMargin)) * 85 + ehpRatio * 15;
  }
}

function isBetterEval(a: EvaluatedGenome, b: EvaluatedGenome | null): boolean {
  if (!b) return true;
  if (a.feasible !== b.feasible) return a.feasible;
  if (!a.feasible) {
    if (Math.abs(a.totalViolation - b.totalViolation) > 1e-6) {
      return a.totalViolation < b.totalViolation;
    }
    return a.objectiveScore > b.objectiveScore;
  }
  if (Math.abs(a.objectiveScore - b.objectiveScore) > 1e-6) {
    return a.objectiveScore > b.objectiveScore;
  }
  return a.respecUsed < b.respecUsed;
}

function profileAnchors(
  bundle: LoadedPob2Bundle,
  evalBaseState: Pob2BuildState,
  baseReport: Pob2CalcReport,
  cache: AnchorMetricCache,
  objective: OptimizerObjective,
  floorSpec: HardFloorSpec,
  tabooKeystoneIds: ReadonlySet<string>,
): AnchorProfile[] {
  const profiles: AnchorProfile[] = [];
  const ascIds = evalBaseState.allocatedNodeIds.filter((id) => Boolean(bundle.tree.nodes[id]?.asc));

  // Fast single-anchor marginal evaluation by injecting the anchor node into the baseline state.
  // We evaluate a clean probe without mutating evalBaseState.
  const baseAllocSet = new Set(evalBaseState.allocatedNodeIds);
  for (let pos = 0; pos < cache.M; pos++) {
    if (pos === cache.startAnchorPos) continue;
    const nodeIdx = cache.anchors[pos];
    const nodeId = cache.anchorIds[pos];
    const kind = cache.anchorKind[pos];
    if (kind === 3 && tabooKeystoneIds.has(nodeId)) continue;
    const node = bundle.tree.nodes[nodeId];
    if (!node || node.stats.length === 0) continue;

    let probeAlloc: string[];
    if (baseAllocSet.has(nodeId)) {
      probeAlloc = evalBaseState.allocatedNodeIds.filter((id) => id !== nodeId);
      const repWithout = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, {
        ...evalBaseState,
        allocatedNodeIds: probeAlloc,
      });
      const dpsGain = (baseReport.effectiveDps - repWithout.effectiveDps) / Math.max(1, baseReport.effectiveDps);
      const ehpGain = (baseReport.overallEhp - repWithout.overallEhp) / Math.max(1, baseReport.overallEhp);
      const physGain = (baseReport.physMaxHit - repWithout.physMaxHit) / Math.max(1, floorSpec.minPhysMaxHit);
      const eleGain = (baseReport.eleMaxHit - repWithout.eleMaxHit) / Math.max(1, floorSpec.minEleMaxHit);
      const chaosGain = (baseReport.chaosMaxHit - repWithout.chaosMaxHit) / Math.max(1, floorSpec.minChaosMaxHit);
      const resGain = (baseReport.eleResPct - repWithout.eleResPct) / 75;
      const manaGain = (baseReport.netManaPerSec - repWithout.netManaPerSec) / 40;
      const attrGain =
        (baseReport.str - repWithout.str + (baseReport.dex - repWithout.dex) + (baseReport.int - repWithout.int)) / 80;
      const moveGain = (baseReport.effectiveMoveSpeedMod - repWithout.effectiveMoveSpeedMod) * 4;
      const speedGain = (baseReport.actionsPerSec - repWithout.actionsPerSec) / Math.max(0.2, baseReport.baseSkillSpeed);
      const composite =
        objective === 'dps'
          ? dpsGain * 3 + physGain * 0.5 + manaGain * 0.4
          : objective === 'max_hit' || objective === 'ehp'
            ? (physGain + eleGain + chaosGain) * 1.4 + ehpGain + dpsGain * 0.4
            : dpsGain * 1.8 + (physGain + eleGain + chaosGain) * 0.9 + ehpGain * 0.6 + manaGain * 0.3;
      profiles.push({
        anchorPos: pos,
        nodeIdx,
        nodeId,
        kind,
        dpsGain,
        ehpGain,
        physGain,
        eleGain,
        chaosGain,
        resGain,
        manaGain,
        attrGain,
        moveGain,
        speedGain,
        composite,
      });
      continue;
    }

    probeAlloc = [...evalBaseState.allocatedNodeIds, nodeId];
    if (ascIds.length === 0 && probeAlloc.length === 0) probeAlloc = [cache.classStartId, nodeId];
    const repWith = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, {
      ...evalBaseState,
      allocatedNodeIds: probeAlloc,
    });
    const dpsGain = (repWith.effectiveDps - baseReport.effectiveDps) / Math.max(1, baseReport.effectiveDps);
    const ehpGain = (repWith.overallEhp - baseReport.overallEhp) / Math.max(1, baseReport.overallEhp);
    const physGain = (repWith.physMaxHit - baseReport.physMaxHit) / Math.max(1, floorSpec.minPhysMaxHit);
    const eleGain = (repWith.eleMaxHit - baseReport.eleMaxHit) / Math.max(1, floorSpec.minEleMaxHit);
    const chaosGain = (repWith.chaosMaxHit - baseReport.chaosMaxHit) / Math.max(1, floorSpec.minChaosMaxHit);
    const resGain = (repWith.eleResPct - baseReport.eleResPct) / 75;
    const manaGain = (repWith.netManaPerSec - baseReport.netManaPerSec) / 40;
    const attrGain =
      (repWith.str - baseReport.str + (repWith.dex - baseReport.dex) + (repWith.int - baseReport.int)) / 80;
    const moveGain = (repWith.effectiveMoveSpeedMod - baseReport.effectiveMoveSpeedMod) * 4;
    const speedGain = (repWith.actionsPerSec - baseReport.actionsPerSec) / Math.max(0.2, baseReport.baseSkillSpeed);
    const composite =
      objective === 'dps'
        ? dpsGain * 3 + physGain * 0.5 + manaGain * 0.4
        : objective === 'max_hit' || objective === 'ehp'
          ? (physGain + eleGain + chaosGain) * 1.4 + ehpGain + dpsGain * 0.4
          : dpsGain * 1.8 + (physGain + eleGain + chaosGain) * 0.9 + ehpGain * 0.6 + manaGain * 0.3;

    profiles.push({
      anchorPos: pos,
      nodeIdx,
      nodeId,
      kind,
      dpsGain,
      ehpGain,
      physGain,
      eleGain,
      chaosGain,
      resGain,
      manaGain,
      attrGain,
      moveGain,
      speedGain,
      composite,
    });
  }

  return profiles;
}

function buildCandidateOperations(
  baseState: Pob2BuildState,
  targetState: Pob2BuildState,
  equippedUniques: OptimizedCandidate['equippedUniques'],
  optimalSupportIds: string[],
  temporalTag?: 'rent_temp' | 'endgame',
): {
  operations: ProposalOp[];
  addedNodeIds: string[];
  removedNodeIds: string[];
} {
  const baseSet = new Set(baseState.allocatedNodeIds);
  const nextSet = new Set(targetState.allocatedNodeIds);
  const addedNodeIds = targetState.allocatedNodeIds.filter((id) => !baseSet.has(id));
  const removedNodeIds = baseState.allocatedNodeIds.filter((id) => !nextSet.has(id));
  const operations: ProposalOp[] = [];

  if (addedNodeIds.length > 0 || removedNodeIds.length > 0) {
    operations.push({
      kind: 'respec_tree',
      removeNodeIds: removedNodeIds,
      addNodeIds: addedNodeIds,
      ...(temporalTag ? { temporalTag } : {}),
    });
  }

  if ((targetState.anointedNodeId ?? null) !== (baseState.anointedNodeId ?? null)) {
    operations.push({
      kind: 'set_anoint',
      nodeId: targetState.anointedNodeId ?? null,
    });
  }

  for (const eq of equippedUniques) {
    if (eq.rawText) {
      operations.push({
        kind: 'equip_pob_item',
        slotId: eq.slotId,
        rawText: eq.rawText,
        labelKo: eq.nameKo,
        ...(eq.priceEx !== null ? { priceEx: eq.priceEx } : {}),
      });
    } else {
      const cat = POE2_UNIQUE_ITEMS.find((u) => u.nameEn === eq.nameEn);
      if (cat) {
        operations.push({
          kind: 'equip_unique',
          slotId: eq.slotId,
          uniqueId: cat.id,
        });
      }
    }
  }

  const activeSetup = baseState.skills.find((s) => s.id === baseState.activeSkillSetupId) ?? baseState.skills[0];
  if (activeSetup && optimalSupportIds.length > 0) {
    const sameSupports =
      optimalSupportIds.length === activeSetup.supportIds.length &&
      optimalSupportIds.every((id, idx) => activeSetup.supportIds[idx] === id);
    if (!sameSupports) {
      operations.push({
        kind: 'update_skill_supports',
        setupId: activeSetup.id,
        supportGemIds: optimalSupportIds,
      });
    }
  }

  return { operations, addedNodeIds, removedNodeIds };
}

/**
 * 2-Stage Bias-Free Neuro-Symbolic Build Optimizer (Layer 1 — TS Fast Engine):
 * - Stage 1A: Macro Anchor GA/SA with precomputed Anchor Metric Closure Approximate Steiner Tree
 * - Stage 1B: Micro 1-2pt pruning + equal-length highway small-node swaps + exact Branch-and-Bound supports
 * - Anti-Meta Taboo Pass: deliberately blocks popular/Pass-1 uniques & keystones to force non-meta detours
 * - 4-Tier Budget Pareto Ladder (0Ex / 20Ex / 1Div / 5Div) with Warm-Start + Temporal Rent-and-Discard mode
 * - Enforces Boss Baseline Config Lock (Flasks OFF, conditions locked) & 8 Hard Floors with Zero Silent Relaxation
 */
export function runBuildOptimization(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  req: BuildOptimizerRequest = {},
  hooks: BuildOptimizerHooks = {},
): BuildOptimizationResult {
  const blockers = pob2VerificationBlockers(baseState);
  if (blockers.length) throw new Error(blockers.join(' · '));
  const startedAt = performance.now();
  const seed = req.seed ?? 20261210;
  const rng = mulberry32(seed);
  const objective: OptimizerObjective = req.objective ?? 'balanced';
  const bossPreset: BossBaselinePresetId = req.bossPreset ?? defaultBossPresetForLevel(baseState.level);
  const totalBudgetMs = Math.max(250, Math.min(10_000, Math.round(req.budgetMs ?? 3000)));
  const maxTotalEvaluations =
    typeof req.maxEvaluations === 'number' && Number.isFinite(req.maxEvaluations) && req.maxEvaluations > 0
      ? Math.max(20, Math.round(req.maxEvaluations))
      : null;
  const deadlineAt = startedAt + totalBudgetMs;

  const { evalState: rawEvalBaseState, configLock, floorSpec } = buildBossBaselineState(baseState, {
    preset: bossPreset,
    floorOverrides: req.floorOverrides,
    allowSelfAppliedDebuffs: req.allowSelfAppliedDebuffs ?? false,
    gemsData: bundle.gems,
  });
  const evalBaseState = rawEvalBaseState;
  const hasWeaponBranches = Boolean(baseState.weaponSetNodes?.set1.length || baseState.weaponSetNodes?.set2.length);
  const sockNames = socketableNames(bundle.socketables);

  const cls = bundle.tree.classes.find((c) => c.id === evalBaseState.classId) ?? bundle.tree.classes[0];
  const classStartId = cls?.startNodeId ?? '';
  const cache = getAnchorMetricCache(bundle.tree, classStartId);

  const ascNodeIds = evalBaseState.allocatedNodeIds.filter((id) => Boolean(bundle.tree.nodes[id]?.asc));
  const baseMainNodeIds = evalBaseState.allocatedNodeIds.filter((id) => !bundle.tree.nodes[id]?.asc);
  const baseMainSet = new Set(baseMainNodeIds);
  const baseMainIdxSet = new Set<number>();
  const baseAnchors: number[] = [];
  for (const id of baseMainNodeIds) {
    const idx = cache.id2i.get(id);
    if (idx !== undefined) {
      baseMainIdxSet.add(idx);
      const aPos = cache.nodeToAnchor[idx];
      if (aPos >= 0 && aPos !== cache.startAnchorPos) baseAnchors.push(aPos);
    }
  }

  const baseMainPoints = Math.max(1, baseMainNodeIds.filter((id) => id !== classStartId).length);
  const maxPoints = baseMainPoints + Math.max(0, Math.round(req.maxAdditionalPoints ?? 0));
  const maxRespecPoints: number | 'unlimited' =
    req.maxRespecPoints === 'unlimited'
      ? 'unlimited'
      : Math.max(0, Math.round(req.maxRespecPoints ?? (evalBaseState.level < 80 ? 18 : 20)));

  const baseReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, evalBaseState);
  const baseFloorEval = evaluateHardFloors(floorInputFromTsReport(baseReport, evalBaseState), floorSpec);

  const initialTabooKeystones = new Set<string>(req.tabooKeystoneIds ?? []);
  const initialTabooUniques = new Set<string>((req.tabooUniques ?? []).map(normalizeName));

  let evaluations = 1;
  let timedOut = false;

  const checkStop = (phaseDeadline: number, phaseEvalCap?: number): boolean => {
    if (hooks.signal?.aborted) return true;
    if (maxTotalEvaluations !== null) {
      if (evaluations >= maxTotalEvaluations) return true;
      if (phaseEvalCap !== undefined && evaluations >= phaseEvalCap) return true;
      return false;
    }
    const now = performance.now();
    if (now >= Math.min(deadlineAt, phaseDeadline)) {
      if (now >= deadlineAt) timedOut = true;
      return true;
    }
    return false;
  };

  const evaluateGenome = (
    genome: Genome,
    respecLimit: number | 'unlimited',
    pointCap: number,
    maxBudgetEx: number,
    temporalEndgameSet?: ReadonlySet<string>,
    temporalRentLimit?: number,
  ): EvaluatedGenome => {
    const steiner = buildApproxSteinerTree(cache, genome.anchors, { maxPoints: pointCap });
    const mainNodeIds = steiner.nodeIds;
    const nextMainSet = new Set(mainNodeIds);
    let respecUsed = 0;
    for (const id of baseMainSet) {
      if (id !== classStartId && !nextMainSet.has(id)) respecUsed++;
    }

    const allocatedNodeIds = [...mainNodeIds, ...ascNodeIds];
    const nextGear = { ...evalBaseState.gear };
    let nextWeaponSet2 = evalBaseState.weaponSet2 ? { ...evalBaseState.weaponSet2 } : undefined;
    const isWs2 = evalBaseState.activeWeaponSet === 2;
    let estimatedCostEx = 0;
    let hasDisallowedUnknownPrice = false;
    for (const [slotId, uniq] of Object.entries(genome.uniques) as Array<[GearSlotId, OptimizerUniqueCandidate | undefined]>) {
      if (!uniq) continue;
      if (uniq.priceEx === null) {
        if (maxBudgetEx <= 0 || !req.includeUnknownPriceUniques) {
          hasDisallowedUnknownPrice = true;
        }
      } else {
        estimatedCostEx += uniq.priceEx;
      }
      let equippedSlot = null;
      if (uniq.catalogDef) {
        equippedSlot = equipUniqueToSlot(uniq.catalogDef, slotId);
      } else if (uniq.rawText) {
        equippedSlot = gearSlotFromPobItemText(slotId, uniq.rawText, sockNames);
      }
      if (equippedSlot) {
        if (isWs2 && (slotId === 'weapon' || slotId === 'offhand') && !baseState.weaponSet2Shared?.[slotId]) {
          nextWeaponSet2 = nextWeaponSet2 ?? createWeaponSet2FromGear(nextGear);
          nextWeaponSet2[slotId] = equippedSlot;
        } else {
          nextGear[slotId] = equippedSlot;
        }
      }
    }

    const nextSocketedJewels: Record<string, string> = {};
    for (const [sockId, jId] of Object.entries(evalBaseState.socketedJewels)) {
      if (nextMainSet.has(sockId)) nextSocketedJewels[sockId] = jId;
    }

    const nextState: Pob2BuildState = {
      ...evalBaseState,
      allocatedNodeIds,
      anointedNodeId: genome.anointNodeId,
      socketedJewels: nextSocketedJewels,
      gear: nextGear,
      ...(nextWeaponSet2 ? { weaponSet2: nextWeaponSet2 } : {}),
    };

    const report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, nextState);
    evaluations++;
    const floorEval = evaluateHardFloors(floorInputFromTsReport(report, nextState), floorSpec);
    const objScore = scoreObjective(report, baseReport, objective, floorSpec);

    let extraViolation = 0;
    const extraBottlenecksKo: string[] = [];
    if (hasWeaponBranches) {
      if (validatePassiveAllocations(bundle.tree, nextState).length) {
        extraViolation += 10;
        extraBottlenecksKo.push('기존 무기 세트 가지의 연결 또는 포인트 조건을 유지할 수 없습니다.');
      } else {
        const alternate = weaponSetScenario(nextState, nextState.activeWeaponSet === 2 ? 1 : 2, undefined, bundle.gems);
        const otherReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, alternate);
        const otherFloors = evaluateHardFloors(floorInputFromTsReport(otherReport, alternate), floorSpec);
        if (!otherFloors.feasible) {
          extraViolation += otherFloors.violationScore;
          extraBottlenecksKo.push(`무기 세트 ${alternate.activeWeaponSet}의 생존·사용 조건 미달`);
        }
      }
    }
    if (!steiner.connected) {
      extraViolation += 10;
      extraBottlenecksKo.push('패시브 트리 연결성 불일치');
    }
    if (steiner.totalPoints > pointCap) {
      extraViolation += (steiner.totalPoints - pointCap) / Math.max(1, pointCap);
      extraBottlenecksKo.push(`패시브 포인트 상한 초과 (${steiner.totalPoints}P / 상한 ${pointCap}P)`);
    }
    if (respecLimit !== 'unlimited' && respecUsed > respecLimit) {
      extraViolation += ((respecUsed - respecLimit) / Math.max(1, respecLimit)) * 2;
      extraBottlenecksKo.push(`리스펙 허용치 초과 (${respecUsed}P / 상한 ${respecLimit}P)`);
    }
    if (temporalEndgameSet && temporalRentLimit !== undefined) {
      let rentCount = 0;
      for (const id of mainNodeIds) {
        if (id !== classStartId && !temporalEndgameSet.has(id)) rentCount++;
      }
      if (rentCount > temporalRentLimit) {
        extraViolation += ((rentCount - temporalRentLimit) / Math.max(1, temporalRentLimit)) * 2;
        extraBottlenecksKo.push(`임시 임대 상한 초과 (${rentCount}P / 상한 ${temporalRentLimit}P)`);
      }
    }
    if (hasDisallowedUnknownPrice) {
      extraViolation += 2;
      extraBottlenecksKo.push(`시세 미확인 고유 아이템은 현재 예산 계층(${maxBudgetEx} Ex)에서 허용되지 않음`);
    }
    if (estimatedCostEx > maxBudgetEx + 1e-6) {
      extraViolation += (estimatedCostEx - maxBudgetEx) / Math.max(1, maxBudgetEx);
      extraBottlenecksKo.push(`예산 초과 (${Math.round(estimatedCostEx)} Ex / 상한 ${maxBudgetEx} Ex)`);
    }

    const totalViolation = floorEval.violationScore + extraViolation;
    const feasible = floorEval.feasible && extraViolation === 0;

    return {
      genome,
      mainNodeIndices: steiner.nodeIndices,
      mainNodeIds,
      state: nextState,
      report,
      floorEval,
      objectiveScore: objScore,
      estimatedCostEx: Math.round(estimatedCostEx * 10) / 10,
      respecUsed,
      totalMainPoints: steiner.totalPoints,
      feasible,
      extraViolation,
      extraBottlenecksKo,
      totalViolation,
    };
  };

  const runSearchPass = (opts: {
    labelKo: string;
    tier: BudgetTierId;
    maxEx: number;
    respecLimit: number | 'unlimited';
    pointCap: number;
    tabooKeystones: ReadonlySet<string>;
    tabooUniques: ReadonlySet<string>;
    warmSeedGenomes: Genome[];
    phaseBudgetMs: number;
    phaseEvalBudget?: number;
    niche: BuildProposalAudit['niche'];
    antiMetaBlockedKo?: string[];
    referenceEndgameSet?: ReadonlySet<string>;
    temporalMeta?: { currentLevel: number; targetLevel: number; tempAllowance: number };
  }): { bestFeasible: OptimizedCandidate | null; closestInfeasible: OptimizedCandidate | null; closestBottlenecksKo: string[]; eliteGenomes: Genome[] } => {
    const phaseStart = performance.now();
    const phaseDeadline = phaseStart + opts.phaseBudgetMs;
    const phaseEvalCap = opts.phaseEvalBudget !== undefined ? evaluations + opts.phaseEvalBudget : undefined;
    const stage1AEvalCap =
      opts.phaseEvalBudget !== undefined ? evaluations + Math.max(12, Math.floor(opts.phaseEvalBudget * 0.7)) : undefined;
    const profiles = profileAnchors(
      bundle,
      evalBaseState,
      baseReport,
      cache,
      objective,
      floorSpec,
      opts.tabooKeystones,
    );
    const topGlobal = [...profiles].sort((a, b) => b.composite - a.composite).slice(0, 72);
    const keystones = profiles.filter((p) => p.kind === 3);
    const anointPool = [...profiles]
      .filter((p) => p.kind === 2)
      .sort((a, b) => b.composite - a.composite)
      .slice(0, 24);

    // Repair anchor pools indexed by HardFloorId so infeasible states get directed repair moves!
    const repairPools: Record<HardFloorId, AnchorProfile[]> = {
      physMaxHit: [...profiles].sort((a, b) => b.physGain - a.physGain).slice(0, 28),
      eleMaxHit: [...profiles].sort((a, b) => b.eleGain - a.eleGain).slice(0, 28),
      chaosMaxHit: [...profiles].sort((a, b) => b.chaosGain - a.chaosGain).slice(0, 28),
      eleResCap: [...profiles].sort((a, b) => b.resGain - a.resGain).slice(0, 28),
      resourceSustain: [...profiles].sort((a, b) => b.manaGain - a.manaGain).slice(0, 28),
      spiritAndAttr: [...profiles].sort((a, b) => b.attrGain - a.attrGain).slice(0, 28),
      moveSpeed: [...profiles].sort((a, b) => b.moveGain - a.moveGain).slice(0, 24),
      actionSpeed: [...profiles].sort((a, b) => b.speedGain - a.speedGain).slice(0, 24),
    };

    const uniquePool = buildUniquePool(req, opts.maxEx, opts.tabooUniques);
    const pick = <T,>(arr: readonly T[]): T | undefined =>
      arr.length > 0 ? arr[Math.floor(rng() * arr.length)] : undefined;

    // Seed initial population: current build, warm-start seeds, and global teleport seeds (escaping local optima!)
    const seeds: Genome[] = [];
    const safeBaseAnchors = baseAnchors.filter((pos) => !opts.tabooKeystones.has(cache.anchorIds[pos]));
    seeds.push({
      anchors: [...safeBaseAnchors],
      anointNodeId: evalBaseState.anointedNodeId ?? null,
      uniques: {},
    });

    for (const ws of opts.warmSeedGenomes) {
      const filteredAnchors = ws.anchors.filter((pos) => !opts.tabooKeystones.has(cache.anchorIds[pos]));
      const filteredUniques: Genome['uniques'] = {};
      let cost = 0;
      for (const [slot, u] of Object.entries(ws.uniques) as Array<[GearSlotId, OptimizerUniqueCandidate | undefined]>) {
        if (!u) continue;
        if (opts.tabooUniques.has(normalizeName(u.nameEn))) continue;
        if (u.priceEx === null && (opts.maxEx <= 0 || !req.includeUnknownPriceUniques)) continue;
        const uCost = u.priceEx ?? 0;
        if (opts.maxEx > 0 && uCost + cost <= opts.maxEx) {
          filteredUniques[slot] = u;
          cost += uCost;
        }
      }
      seeds.push({ anchors: filteredAnchors, anointNodeId: ws.anointNodeId, uniques: filteredUniques });
    }

    // Add 4 diverse global-anchor jump seeds (teleporting across the whole 4,892-node tree)
    for (let s = 0; s < 4; s++) {
      const targetAnchorCount = Math.max(4, Math.min(12, Math.floor(opts.pointCap / 7)));
      const anchorSet = new Set<number>();
      if (opts.respecLimit !== 'unlimited' && safeBaseAnchors.length > 0) {
        // Keep a subset of existing anchors to respect finite respec budget while jumping 1-2 branches
        for (const a of safeBaseAnchors) {
          if (rng() < 0.72) anchorSet.add(a);
        }
      }
      const ks = pick(keystones);
      if (ks && rng() < 0.65) anchorSet.add(ks.anchorPos);
      while (anchorSet.size < targetAnchorCount && topGlobal.length > 0) {
        const g = pick(topGlobal);
        if (g) anchorSet.add(g.anchorPos);
      }
      const seedUniques: Genome['uniques'] = {};
      if (uniquePool.length > 0 && rng() < 0.8) {
        const u = pick(uniquePool);
        if (u && (u.priceEx ?? 0) <= opts.maxEx) seedUniques[u.slotId] = u;
      }
      seeds.push({
        anchors: [...anchorSet],
        anointNodeId: pick(anointPool)?.nodeId ?? evalBaseState.anointedNodeId ?? null,
        uniques: seedUniques,
      });
    }

    let bestFeasible: EvaluatedGenome | null = null;
    let closestInfeasible: EvaluatedGenome | null = null;
    const pop: EvaluatedGenome[] = [];

    const recordEval = (ev: EvaluatedGenome) => {
      if (ev.feasible) {
        if (isBetterEval(ev, bestFeasible)) bestFeasible = ev;
      } else if (isBetterEval(ev, closestInfeasible)) {
        closestInfeasible = ev;
      }
    };

    for (const g of seeds) {
      if (checkStop(phaseDeadline, phaseEvalCap)) break;
      const ev = evaluateGenome(
        g,
        opts.respecLimit,
        opts.pointCap,
        opts.maxEx,
        opts.referenceEndgameSet,
        opts.temporalMeta?.tempAllowance,
      );
      recordEval(ev);
      pop.push(ev);
    }
    pop.sort((a, b) => (isBetterEval(a, b) ? -1 : 1));

    // Stage 1A: Macro Anchor GA + Simulated Annealing (70% of phase budget)
    const stage1ADeadline = phaseStart + opts.phaseBudgetMs * 0.7;
    const maxIters = 180;
    let current = pop[0];

    for (let iter = 0; iter < maxIters && current; iter++) {
      if (checkStop(stage1ADeadline, stage1AEvalCap)) break;
      const temp = Math.max(0.05, 1 - iter / maxIters);

      // Crossover (25%) vs Mutation (75%)
      let childAnchors: number[];
      let childAnoint = current.genome.anointNodeId;
      let childUniques: Genome['uniques'] = { ...current.genome.uniques };

      if (pop.length >= 2 && rng() < 0.25) {
        const parentB = pop[Math.floor(rng() * Math.min(pop.length, 6))];
        const union = new Set<number>();
        for (const a of current.genome.anchors) if (rng() < 0.65) union.add(a);
        for (const a of parentB.genome.anchors) if (rng() < 0.5) union.add(a);
        childAnchors = [...union];
        if (rng() < 0.5) childAnoint = parentB.genome.anointNodeId;
      } else {
        childAnchors = [...current.genome.anchors];
      }

      const roll = rng();
      if (!current.feasible && current.floorEval.failedIds.length > 0 && roll < 0.45) {
        // Directed constraint-repair anchor injection
        const failId = pick(current.floorEval.failedIds);
        const repairCand = failId ? pick(repairPools[failId]) : undefined;
        if (repairCand && !childAnchors.includes(repairCand.anchorPos)) {
          childAnchors.push(repairCand.anchorPos);
        }
        if (current.respecUsed > (opts.respecLimit === 'unlimited' ? Infinity : opts.respecLimit) && safeBaseAnchors.length > 0) {
          const restored = pick(safeBaseAnchors);
          if (restored !== undefined && !childAnchors.includes(restored)) childAnchors.push(restored);
        }
      } else if (roll < 0.62) {
        // Global teleport swap: drop one anchor and jump to any high-potential anchor across the 4,892-node tree
        if (childAnchors.length > 2) {
          childAnchors.splice(Math.floor(rng() * childAnchors.length), 1);
        }
        const cand = rng() < 0.25 ? pick(keystones) : pick(topGlobal);
        if (cand && !childAnchors.includes(cand.anchorPos)) childAnchors.push(cand.anchorPos);
      } else if (roll < 0.74) {
        // Add anchor or prune anchor
        if (rng() < 0.5 && childAnchors.length > 2) {
          childAnchors.splice(Math.floor(rng() * childAnchors.length), 1);
        } else {
          const cand = pick(topGlobal);
          if (cand && !childAnchors.includes(cand.anchorPos)) childAnchors.push(cand.anchorPos);
        }
      } else if (roll < 0.86 && uniquePool.length > 0) {
        // Unique swap within budget
        if (rng() < 0.25 && Object.keys(childUniques).length > 0) {
          const slots = Object.keys(childUniques) as GearSlotId[];
          delete childUniques[slots[Math.floor(rng() * slots.length)]];
        } else {
          const candU = pick(uniquePool);
          if (candU) {
            const nextMap: Genome['uniques'] = { ...childUniques, [candU.slotId]: candU };
            const cost = Object.values(nextMap).reduce((s, x) => s + (x?.priceEx ?? 0), 0);
            if (cost <= opts.maxEx) childUniques = nextMap;
          }
        }
      } else if (anointPool.length > 0) {
        childAnoint = pick(anointPool)?.nodeId ?? childAnoint;
      }

      const childEval = evaluateGenome(
        { anchors: childAnchors, anointNodeId: childAnoint, uniques: childUniques },
        opts.respecLimit,
        opts.pointCap,
        opts.maxEx,
        opts.referenceEndgameSet,
        opts.temporalMeta?.tempAllowance,
      );
      recordEval(childEval);

      // SA acceptance
      const better = isBetterEval(childEval, current);
      if (better) {
        current = childEval;
      } else if (childEval.feasible === current.feasible) {
        const delta = childEval.feasible
          ? childEval.objectiveScore - current.objectiveScore
          : -(childEval.totalViolation - current.totalViolation) * 40;
        if (Math.exp(delta / (temp * 12)) > rng()) {
          current = childEval;
        }
      }

      if (pop.length < 10 || isBetterEval(childEval, pop[pop.length - 1])) {
        pop.push(childEval);
        pop.sort((a, b) => (isBetterEval(a, b) ? -1 : 1));
        if (pop.length > 10) pop.length = 10;
      }
    }

    // Stage 1B: Micro 1-2pt Pruning, Highway Equal-Length Swaps & Exact Branch-and-Bound Support Optimization
    const refineTarget = (ev: EvaluatedGenome | null): OptimizedCandidate | null => {
      if (!ev) return null;
      let workingSet = new Set<number>(ev.mainNodeIndices);
      let workingReport = ev.report;
      let workingFloor = ev.floorEval;
      let workingObj = ev.objectiveScore;
      let workingFeasible = ev.feasible;
      let workingState = ev.state;

      const protectedIdx = new Set<number>([cache.classStartIdx]);
      for (const pos of ev.genome.anchors) protectedIdx.add(cache.anchors[pos]);

      // 1-for-1 equal-length highway swaps (choosing small travel nodes with better stats)
      const highwaySwaps = findAlternativeEqualPathSwaps(cache, workingSet, protectedIdx, 16);
      for (const sw of highwaySwaps) {
        if (checkStop(phaseDeadline, phaseEvalCap)) break;
        const trial = new Set(workingSet);
        trial.delete(sw.dropIdx);
        trial.add(sw.addIdx);
        if (!isConnectedMainTree(cache, trial)) continue;
        const trialIds = [...trial].map((i) => cache.i2id[i]);
        let respecUsed = 0;
        for (const id of baseMainSet) if (id !== classStartId && !trialIds.includes(id)) respecUsed++;
        if (opts.respecLimit !== 'unlimited' && respecUsed > opts.respecLimit) continue;
        if (opts.referenceEndgameSet && opts.temporalMeta) {
          let rentCount = 0;
          for (const id of trialIds) if (id !== classStartId && !opts.referenceEndgameSet.has(id)) rentCount++;
          if (rentCount > opts.temporalMeta.tempAllowance) continue;
        }
        const trialState: Pob2BuildState = {
          ...workingState,
          allocatedNodeIds: [...trialIds, ...ascNodeIds],
        };
        const trialRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, trialState);
        evaluations++;
        const trialFloor = evaluateHardFloors(floorInputFromTsReport(trialRep, trialState), floorSpec);
        const trialObj = scoreObjective(trialRep, baseReport, objective, floorSpec);
        const trialFeasible = trialFloor.feasible && ev.extraViolation === 0;
        const improves =
          (trialFeasible && !workingFeasible) ||
          (trialFeasible === workingFeasible &&
            (trialFeasible ? trialObj > workingObj + 1e-6 : trialFloor.violationScore < workingFloor.violationScore - 1e-6));
        if (improves) {
          workingSet = trial;
          workingState = trialState;
          workingReport = trialRep;
          workingFloor = trialFloor;
          workingObj = trialObj;
          workingFeasible = trialFeasible;
        }
      }

      // Micro 1-point leaf pruning if trimming a leaf strictly improves or saves points at >= score
      if (workingSet.size - 1 > opts.pointCap) {
        workingSet = pruneLeavesToBudget(cache, workingSet, opts.pointCap, protectedIdx);
      }

      // Exact Branch-and-Bound optimal support links for the refined state
      const activeSetup = workingState.skills.find((s) => s.id === workingState.activeSkillSetupId) ?? workingState.skills[0];
      let optimalSupportIds: string[] = activeSetup ? [...activeSetup.supportIds] : [];
      if (activeSetup && !checkStop(phaseDeadline, phaseEvalCap)) {
        const optSup = computeOptimalSupportLinks(bundle.tree, bundle.gems, bundle.socketables, workingState);
        const targetLinks = Math.max(2, Math.min(6, activeSetup.linkSockets));
        const step = optSup.steps.find((st) => st.links === targetLinks) ?? optSup.steps[optSup.steps.length - 1];
        if (step && step.supports.length > 0) {
          const supIds = step.supports.map((g) => g.id);
          const withSupState: Pob2BuildState = {
            ...workingState,
            skills: workingState.skills.map((s) =>
              s.id === activeSetup.id ? { ...s, supportIds: supIds } : s,
            ),
          };
          const supRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, withSupState);
          evaluations++;
          const supFloor = evaluateHardFloors(floorInputFromTsReport(supRep, withSupState), floorSpec);
          const supObj = scoreObjective(supRep, baseReport, objective, floorSpec);
          // Only adopt support swap if it preserves full feasibility (both 8 floors and non-floor constraints!)
          if (supFloor.feasible && ev.extraViolation === 0 && (!workingFeasible || supObj >= workingObj)) {
            workingState = withSupState;
            workingReport = supRep;
            workingFloor = supFloor;
            workingObj = supObj;
            workingFeasible = true;
            optimalSupportIds = supIds;
          }
        }
      }

      const finalMainSet = new Set(workingState.allocatedNodeIds.filter((id) => !bundle.tree.nodes[id]?.asc));
      let finalRespec = 0;
      for (const id of baseMainSet) if (id !== classStartId && !finalMainSet.has(id)) finalRespec++;

      const equippedUniques = Object.entries(ev.genome.uniques)
        .filter((entry): entry is [GearSlotId, OptimizerUniqueCandidate] => Boolean(entry[1]))
        .map(([slotId, u]) => ({
          slotId,
          nameKo: u.nameKo,
          nameEn: u.nameEn,
          priceEx: u.priceEx,
          ...(u.rawText ? { rawText: u.rawText } : {}),
        }));

      const temporalTag = opts.niche === 'temporal_rent' ? 'rent_temp' : undefined;
      const { operations, addedNodeIds, removedNodeIds } = buildCandidateOperations(
        baseState,
        workingState,
        equippedUniques,
        optimalSupportIds,
        temporalTag,
      );

      let temporalPlan: OptimizedCandidate['temporalPlan'];
      if (opts.referenceEndgameSet && opts.temporalMeta) {
        const rentNodeIds = [...finalMainSet].filter((id) => id !== classStartId && !opts.referenceEndgameSet!.has(id));
        const endgamePivotNodeIds = [...opts.referenceEndgameSet].filter((id) => !finalMainSet.has(id));
        temporalPlan = {
          currentLevel: opts.temporalMeta.currentLevel,
          targetLevel: opts.temporalMeta.targetLevel,
          rentNodeIds,
          endgamePivotNodeIds,
        };
      }

      const certificate = buildVerificationCertificate(configLock, workingFloor, {
        budgetTier: opts.tier,
        ...(opts.antiMetaBlockedKo ? { antiMetaBlockedKo: opts.antiMetaBlockedKo } : {}),
      });

      const dpsPct =
        baseReport.effectiveDps > 0
          ? Math.round(((workingReport.effectiveDps - baseReport.effectiveDps) / baseReport.effectiveDps) * 1000) / 10
          : 0;
      const physPct =
        baseReport.physMaxHit > 0
          ? Math.round(((workingReport.physMaxHit - baseReport.physMaxHit) / baseReport.physMaxHit) * 1000) / 10
          : 0;

      const nicheTitle =
        opts.niche === 'anti_meta_alien'
          ? `반(反)메타 우회 외계인안 (${opts.labelKo})`
          : opts.niche === 'temporal_rent'
            ? `임시 임대→후반 철거안 (${opts.labelKo})`
            : `${opts.labelKo} 극효율 최적화안`;

      return {
        id: `opt-${opts.tier}-${opts.niche}-${seed}`,
        niche: opts.niche,
        budgetTier: opts.tier,
        budgetTierLabelKo: opts.labelKo,
        titleKo: nicheTitle,
        summaryKo: `보스 고정·8대 Floor ${workingFloor.feasible ? '전원 통과' : '미달'} · DPS ${dpsPct >= 0 ? '+' : ''}${dpsPct}% · 물리 MaxHit ${physPct >= 0 ? '+' : ''}${physPct}% · 리스펙 ${finalRespec}P · 예상 ${ev.estimatedCostEx} Ex`,
        state: workingState,
        report: workingReport,
        floorEval: workingFloor,
        certificate,
        objectiveScore: Math.round(workingObj * 100) / 100,
        estimatedCostEx: ev.estimatedCostEx,
        respecPointsUsed: finalRespec,
        addedNodeIds,
        removedNodeIds,
        anointNodeId: workingState.anointedNodeId ?? null,
        equippedUniques,
        optimalSupportIds,
        operations,
        ...(opts.antiMetaBlockedKo ? { antiMetaBlockedKo: opts.antiMetaBlockedKo } : {}),
        ...(temporalPlan ? { temporalPlan } : {}),
      };
    };

    const closestRef = closestInfeasible as EvaluatedGenome | null;
    const closestBottlenecksKo = closestRef
      ? Array.from(new Set([...closestRef.floorEval.bottlenecksKo, ...closestRef.extraBottlenecksKo]))
      : [...baseFloorEval.bottlenecksKo];

    return {
      bestFeasible: refineTarget(bestFeasible),
      closestInfeasible: refineTarget(closestInfeasible),
      closestBottlenecksKo,
      eliteGenomes: pop.slice(0, 4).map((e) => e.genome),
    };
  };

  // 1. 4-Tier Budget Pareto Ladder (Warm-Start from 0Ex -> 20Ex -> 1Div -> 5Div)
  const budgetTiers =
    req.budgetTiers && req.budgetTiers.length > 0
      ? req.budgetTiers
      : buildDefaultBudgetTiers(req.divineExRate ?? 110);

  const runAntiMeta = req.runAntiMetaPass !== false;
  const runTemporal =
    req.temporalPlan?.enabled ?? evalBaseState.level < 80;
  const totalPasses = budgetTiers.length + (runAntiMeta ? 1 : 0) + (runTemporal ? 1 : 0);
  const perPassEvalBudget =
    maxTotalEvaluations !== null
      ? Math.max(8, Math.floor((maxTotalEvaluations - 1) / Math.max(1, totalPasses)))
      : undefined;

  const tierResults: BudgetTierOptimizationSummary[] = [];
  let warmSeeds: Genome[] = [];

  for (let tierIdx = 0; tierIdx < budgetTiers.length; tierIdx++) {
    const tierSpec = budgetTiers[tierIdx];
    const remainingPasses = Math.max(1, totalPasses - tierIdx);
    const remainingMs = Math.max(0, deadlineAt - performance.now());
    if (checkStop(deadlineAt)) {
      // Never silently omit budget tiers — emit an explicit timedOut summary entry.
      tierResults.push({
        tier: tierSpec.tier,
        labelKo: tierSpec.labelKo,
        maxEx: tierSpec.maxEx,
        feasibleFound: false,
        timedOut: true,
        bestCandidate: null,
        closestInfeasible: null,
        bottlenecksKo: ['시간 예산 초과로 이 예산 계층 탐색이 생략되었습니다.'],
      });
      continue;
    }
    const tierBudgetMs = Math.max(30, Math.floor((remainingMs * 0.92) / remainingPasses));
    hooks.onProgress?.(`예산 계층 [${tierSpec.labelKo}] 거시 앵커 슈타이너 트리 탐색 중…`);
    const pass = runSearchPass({
      labelKo: tierSpec.labelKo,
      tier: tierSpec.tier,
      maxEx: tierSpec.maxEx,
      respecLimit: maxRespecPoints,
      pointCap: maxPoints,
      tabooKeystones: initialTabooKeystones,
      tabooUniques: initialTabooUniques,
      warmSeedGenomes: warmSeeds,
      phaseBudgetMs: tierBudgetMs,
      phaseEvalBudget: perPassEvalBudget,
      niche: 'alien',
    });
    warmSeeds = pass.eliteGenomes;
    tierResults.push({
      tier: tierSpec.tier,
      labelKo: tierSpec.labelKo,
      maxEx: tierSpec.maxEx,
      feasibleFound: pass.bestFeasible !== null,
      bestCandidate: pass.bestFeasible,
      closestInfeasible: pass.bestFeasible ? null : pass.closestInfeasible,
      bottlenecksKo: pass.bestFeasible
        ? []
        : pass.closestBottlenecksKo.length > 0
          ? pass.closestBottlenecksKo
          : baseFloorEval.bottlenecksKo,
    });
  }

  // 2. Anti-Meta Taboo Pass: intentionally block Pass-1 winner keystones/uniques + live/fallback popular meta uniques
  let antiMetaCandidate: OptimizedCandidate | null = null;
  const antiMetaBlockedKo: string[] = [];
  if (runAntiMeta && !checkStop(deadlineAt)) {
    hooks.onProgress?.('반(反)메타 탭부 패스: 인기 유니크·키스톤 봉쇄 후 구석 우회 시너지 탐색 중…');
    const tabooKeystones = new Set<string>(initialTabooKeystones);
    const tabooUniques = new Set<string>(initialTabooUniques);

    // Block live market popular uniques ONLY in the Anti-Meta Pass (never in primary 4-tier search)
    for (const popName of req.antiMetaPopularUniques ?? []) {
      const norm = normalizeName(popName);
      if (norm && !tabooUniques.has(norm)) {
        tabooUniques.add(norm);
        if (antiMetaBlockedKo.length < 12) antiMetaBlockedKo.push(`실시간 인기 고유: ${popName}`);
      }
    }

    // Block keystones currently allocated OR picked by best tier winners
    for (const id of evalBaseState.allocatedNodeIds) {
      if (bundle.tree.nodes[id]?.kind === 'keystone') {
        tabooKeystones.add(id);
        antiMetaBlockedKo.push(`키스톤: ${localizePoe2NodeNameKo(bundle.tree.nodes[id])}`);
      }
    }
    const topTier =
      [...tierResults].reverse().find((t) => t.bestCandidate)?.bestCandidate ??
      tierResults[tierResults.length - 1]?.closestInfeasible;
    if (topTier) {
      for (const id of topTier.state.allocatedNodeIds) {
        if (bundle.tree.nodes[id]?.kind === 'keystone' && !tabooKeystones.has(id)) {
          tabooKeystones.add(id);
          antiMetaBlockedKo.push(`1차 우승 키스톤: ${localizePoe2NodeNameKo(bundle.tree.nodes[id])}`);
        }
      }
      for (const u of topTier.equippedUniques) {
        tabooUniques.add(normalizeName(u.nameEn));
        antiMetaBlockedKo.push(`1차 우승 고유: ${u.nameKo}`);
      }
    }
    // Block top expensive/popular meta uniques
    const popularExpensive = [...POE2_UNIQUE_ITEMS]
      .sort((a, b) => (FALLBACK_CATALOG_PRICE_EX[b.id] ?? 0) - (FALLBACK_CATALOG_PRICE_EX[a.id] ?? 0))
      .slice(0, 5);
    for (const popU of popularExpensive) {
      if (!tabooUniques.has(normalizeName(popU.nameEn))) {
        tabooUniques.add(normalizeName(popU.nameEn));
        antiMetaBlockedKo.push(`인기 메타 고유: ${popU.nameKo}`);
      }
    }

    const antiTier = budgetTiers[Math.min(2, budgetTiers.length - 1)] ?? budgetTiers[0];
    const antiRemainingMs = Math.max(0, deadlineAt - performance.now());
    const antiBudgetMs = Math.max(30, Math.floor((antiRemainingMs * 0.92) / (runTemporal ? 2 : 1)));
    const antiPass = runSearchPass({
      labelKo: antiTier.labelKo,
      tier: antiTier.tier,
      maxEx: antiTier.maxEx,
      respecLimit: maxRespecPoints,
      pointCap: maxPoints,
      tabooKeystones,
      tabooUniques,
      warmSeedGenomes: [],
      phaseBudgetMs: antiBudgetMs,
      phaseEvalBudget: perPassEvalBudget,
      niche: 'anti_meta_alien',
      antiMetaBlockedKo: antiMetaBlockedKo.slice(0, 8),
    });
    antiMetaCandidate = antiPass.bestFeasible;
  }

  // 3. Temporal "Rent & Discard" Pass (SpireNet Defend+ -> Remove equivalent)
  let temporalCandidate: OptimizedCandidate | null = null;
  if (runTemporal && !checkStop(deadlineAt)) {
    const currentLevel = req.temporalPlan?.currentLevel ?? evalBaseState.level;
    const targetLevel = req.temporalPlan?.targetLevel ?? Math.max(85, currentLevel + 15);
    const tempAllowance = Math.max(5, Math.min(30, Math.round(req.temporalPlan?.tempRespecAllowance ?? 18)));
    hooks.onProgress?.(`시간축 임대→철거 패스 (Lv.${currentLevel} → Lv.${targetLevel}, 임시 리스펙 ${tempAllowance}P)…`);

    const endgameRef =
      [...tierResults].reverse().find((t) => t.bestCandidate)?.bestCandidate?.state.allocatedNodeIds ??
      evalBaseState.allocatedNodeIds;
    const endgameRefSet = new Set(endgameRef.filter((id) => !bundle.tree.nodes[id]?.asc));

    const tempTier = budgetTiers[Math.min(1, budgetTiers.length - 1)] ?? budgetTiers[0];
    const tempRemainingMs = Math.max(30, Math.floor((deadlineAt - performance.now()) * 0.95));
    const tempPass = runSearchPass({
      labelKo: `Lv.${currentLevel} 임시 임대 (${tempTier.labelKo})`,
      tier: tempTier.tier,
      maxEx: tempTier.maxEx,
      respecLimit: tempAllowance,
      pointCap: maxPoints,
      tabooKeystones: initialTabooKeystones,
      tabooUniques: initialTabooUniques,
      warmSeedGenomes: warmSeeds,
      phaseBudgetMs: tempRemainingMs,
      phaseEvalBudget: perPassEvalBudget,
      niche: 'temporal_rent',
      referenceEndgameSet: endgameRefSet,
      temporalMeta: { currentLevel, targetLevel, tempAllowance },
    });
    temporalCandidate = tempPass.bestFeasible;
  }

  // Collect distinct feasible candidates (NEVER admit infeasible candidates here — Zero Silent Relaxation!)
  const candidates: OptimizedCandidate[] = [];
  const seenKey = new Set<string>();
  const addCandidate = (cand: OptimizedCandidate | null) => {
    if (!cand || !cand.floorEval.feasible) return;
    const sig = `${cand.niche}:${cand.budgetTier}:${[...cand.state.allocatedNodeIds].sort().join(',')}:${cand.equippedUniques.map((u) => u.nameEn).sort().join(',')}`;
    if (seenKey.has(sig)) return;
    seenKey.add(sig);
    candidates.push(cand);
  };

  for (const tr of tierResults) addCandidate(tr.bestCandidate);
  addCandidate(antiMetaCandidate);
  addCandidate(temporalCandidate);

  const feasibleFound = candidates.length > 0;
  const bottlenecksKo = feasibleFound
    ? []
    : [...new Set(tierResults.flatMap((t) => t.bottlenecksKo).concat(baseFloorEval.bottlenecksKo))].slice(0, 8);

  return {
    feasibleFound,
    objective,
    bossPreset,
    configLock,
    floorSpec,
    baseReport,
    baseFloorEval,
    tierResults,
    antiMetaCandidate,
    antiMetaBlockedKo: antiMetaBlockedKo.slice(0, 8),
    temporalCandidate,
    candidates,
    bottlenecksKo,
    diagnostics: {
      evaluations,
      elapsedMs: Math.round(performance.now() - startedAt),
      cacheMs: Math.round(cache.buildMs),
      timedOut,
      seed,
      maxRespecPoints,
      maxPoints,
    },
  };
}
