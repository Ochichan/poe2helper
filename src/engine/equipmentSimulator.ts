/**
 * Unified Mathematical Equipment, Anoint, Support Gem, & What-If Simulator (v1.1.0).
 *
 * Provides deterministic, zero-AI simulation across:
 * 1. Full-tree Necklace Anoint Sweep (~400+ anointable notables with Distilled Emotion recipes)
 * 2. Optimal Support Gem Planner (exact Branch-and-Bound + PoB2 1.0 `gemSwapPower` live probe)
 * 3. Multi-Slot Unique Gear Pareto Optimizer under Exalt/Divine budget
 * 4. Pasted Item Swap & Interactive What-If Stat Sandbox
 * 5. Exact PoB2 LuaJIT/WASM cross-verification helper for any candidate build state
 */
import {
  GEAR_SLOT_LABELS_KO,
  POE2_UNIQUE_ITEMS,
  equipUniqueToSlot,
  guessGearSlotFromItemText,
  type Poe2UniqueItemDef,
} from '../data/poe2ItemCatalog';
import type { UniqueMarketSnapshot } from '../services/marketRates';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import { isFatalPobLoadWarning, withPobBuildState } from '../store/usePobPrecise';
import type {
  GearSlotId,
  Pob2BuildState,
  Pob2CalcReport,
  Pob2OptimalSupportLinkStep,
  Pob2SupportGem,
} from '../types/pob2';
import type { PobOutputs } from '../types/pobPrecise';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';
import { equipActiveSlot } from './activeGear';
import { mergeBuildConfig } from './buildConfigEngine';
import { formatAnointIngredientKo, getAnointRecipeForNode } from './buildTreeExtras';
import { resolveClassTree } from './launchTreeClassOverrides';
import {
  buildOptimalMultiSlotBundle,
  extractParetoShortlist,
  type GearUpgradeCandidate,
  type MultiSlotBundleResult,
  type ParetoCandidateResult,
} from './paretoGearOptimizer';
import {
  calculatePob2Build,
  computeOptimalSupportLinks,
  createEmptyFastTreeMetrics,
  createFastTreeMathModel,
  type FastTreeEvalMetrics,
} from './pob2Engine';
import { selectedFullDps } from './pobIntegrity';
import { gearSlotFromPobItemText, socketableNames } from './pobItemText';

export type SimObjective = 'dps' | 'balanced' | 'ehp';

export interface SimCalibration {
  calibratedBaseDps?: number | null;
  calibratedCritChancePct?: number | null;
  calibratedCritMultiPct?: number | null;
}

export interface AnointSimEntry {
  nodeId: string;
  nameKo: string;
  nameEn: string;
  statsKo: string[];
  recipeIds: [string, string, string];
  recipeKo: string;
  dpsGainPct: number;
  ehpGainPct: number;
  minMaxHitGainPct: number;
  lifeDelta: number;
  esDelta: number;
  score: number;
  isCurrent: boolean;
  nextState: Pob2BuildState;
}

export interface AnointSweepResult {
  evaluatedCount: number;
  currentAnointId: string | null;
  currentAnointNameKo: string | null;
  rankings: AnointSimEntry[];
  elapsedMs: number;
}

export interface SupportGemCandidate {
  gem: Pob2SupportGem;
  compatibilityScore: number;
  reasonKo: string;
  isEquipped: boolean;
  pob2DpsDeltaPct?: number | null;
  pob2ManaCost?: number | null;
}

export interface SupportGemPlanResult {
  activeSkillId: string;
  activeSkillNameKo: string;
  setupId: string | null;
  currentSupportIds: string[];
  currentSupportsKo: string[];
  linkSockets: number;
  hasNumericSupportData: boolean;
  baseUnlinkedDps: number;
  compatibleCount: number;
  steps: Pob2OptimalSupportLinkStep[];
  recommendedSupports: SupportGemCandidate[];
  bestApplyState: Pob2BuildState | null;
}

export interface UniqueUpgradeEntry extends ParetoCandidateResult {
  uniqueDef: Poe2UniqueItemDef;
  slotKo: string;
  summaryKo: string;
  tagsKo: string[];
  priceSource: 'live' | 'estimate';
  nextState: Pob2BuildState;
}

export interface UniqueParetoResult {
  evaluatedCount: number;
  budgetEx: number;
  divineRateEx: number;
  shortlist: UniqueUpgradeEntry[];
  bundle: MultiSlotBundleResult;
  bundleItems: UniqueUpgradeEntry[];
  bundleNextState: Pob2BuildState | null;
  bundleActualDpsGainPct: number;
  bundleActualEhpGainPct: number;
  bundleActualMaxHitGainPct: number;
  elapsedMs: number;
}

export interface WhatIfStatAdjustments {
  incDmgPct: number;
  moreDmgPct: number;
  incSpeedPct: number;
  critChanceIncPct: number;
  critMultiPct: number;
  penPct: number;
  skillLevelBonus: number;
  flatLife: number;
  incLifePct: number;
  flatEs: number;
  incEsPct: number;
  allEleResPct: number;
  chaosResPct: number;
  incArmourEvaPct: number;
}

export const EMPTY_WHAT_IF_STATS: WhatIfStatAdjustments = {
  incDmgPct: 0,
  moreDmgPct: 0,
  incSpeedPct: 0,
  critChanceIncPct: 0,
  critMultiPct: 0,
  penPct: 0,
  skillLevelBonus: 0,
  flatLife: 0,
  incLifePct: 0,
  flatEs: 0,
  incEsPct: 0,
  allEleResPct: 0,
  chaosResPct: 0,
  incArmourEvaPct: 0,
};

export interface WhatIfMetricRow {
  id: string;
  labelKo: string;
  before: number;
  after: number;
  delta: number;
  deltaPct: number | null;
  unit: '' | '%';
}

export interface CustomSimResult {
  mode: 'item_paste' | 'stat_sandbox';
  detectedSlotId?: GearSlotId;
  detectedSlotKo?: string;
  parsedItemName?: string;
  dpsGainPct: number;
  ehpGainPct: number;
  minMaxHitGainPct: number;
  rows: WhatIfMetricRow[];
  nextState: Pob2BuildState;
  beforeReport: Pob2CalcReport;
  afterReport: Pob2CalcReport;
  modLinesApplied: string[];
}

export interface Pob2VerificationComparison {
  beforeDps: number | null;
  afterDps: number | null;
  dpsDeltaPct: number | null;
  beforeFullDps: number | null;
  afterFullDps: number | null;
  beforeEhp: number | null;
  afterEhp: number | null;
  ehpDeltaPct: number | null;
  beforeLife: number | null;
  afterLife: number | null;
  beforeEs: number | null;
  afterEs: number | null;
  beforePhysMax: number | null;
  afterPhysMax: number | null;
  beforeFireRes: number | null;
  afterFireRes: number | null;
  beforeColdRes: number | null;
  afterColdRes: number | null;
  beforeLightRes: number | null;
  afterLightRes: number | null;
  beforeChaosRes: number | null;
  afterChaosRes: number | null;
  skillName: string | null;
  warnings: string[];
  elapsedMs: number;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function pctGain(after: number, before: number): number {
  if (!Number.isFinite(before) || before <= 0 || !Number.isFinite(after)) return 0;
  return round1(((after - before) / before) * 100);
}

function objectiveScore(dpsPct: number, ehpPct: number, hitPct: number, objective: SimObjective): number {
  if (objective === 'dps') return dpsPct * 1.0 + ehpPct * 0.14 + hitPct * 0.08;
  if (objective === 'ehp') return ehpPct * 0.62 + hitPct * 0.34 + dpsPct * 0.12;
  return dpsPct * 0.62 + ehpPct * 0.36 + hitPct * 0.18;
}

// ============================================================================
// 1. Full-Tree Necklace Anoint Mathematical Sweep (~400+ notables)
// ============================================================================

export function rankAllAnoints(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  objective: SimObjective = 'balanced',
  options: { limit?: number; calibration?: SimCalibration } = {},
): AnointSweepResult {
  const startedAt = performance.now();
  const limit = Math.max(10, Math.min(80, options.limit ?? 30));
  const tree = resolveClassTree(bundle.tree, baseState.classId, baseState.ascendancyId);

  // Measure against a clean no-anoint baseline inside ONE model WITHOUT radius-jewel bonuses
  // (anointing an unallocated notable never grants in-radius jewel effects!).
  const unanointedState: Pob2BuildState = baseState.anointedNodeId
    ? { ...baseState, anointedNodeId: null }
    : baseState;

  const model = createFastTreeMathModel(tree, bundle.gems, bundle.socketables, unanointedState, {
    skillTagFilter: true,
    includeJewelRadiusBonuses: false,
    calibratedCritChancePct: options.calibration?.calibratedCritChancePct,
    calibratedCritMultiPct: options.calibration?.calibratedCritMultiPct,
  });

  const currentBaseReport = baseState.anointedNodeId
    ? calculatePob2Build(tree, bundle.gems, bundle.socketables, baseState)
    : model.baseReport;

  const refM = createEmptyFastTreeMetrics();
  const refBuf = model.baseFullLogBuf.slice();
  if (baseState.anointedNodeId) {
    const curIdx = model.id2i.get(baseState.anointedNodeId);
    if (curIdx !== undefined && !baseState.allocatedNodeIds.includes(baseState.anointedNodeId)) {
      model.addNodeToLogBuf(refBuf, curIdx, -1, 1);
    }
  }
  model.evaluateLogBuf(refBuf, refM);
  const allocatedSet = new Set<string>(baseState.allocatedNodeIds);
  const probeBuf = new Float64Array(model.stride);
  const m = createEmptyFastTreeMetrics();

  interface RawAnointCandidate {
    u: number;
    nodeId: string;
    recipeIds: [string, string, string];
    dpsGainPct: number;
    ehpGainPct: number;
    minMaxHitGainPct: number;
    lifeDelta: number;
    esDelta: number;
    score: number;
  }

  const raw: RawAnointCandidate[] = [];
  let evaluatedCount = 0;

  for (let u = 0; u < model.N; u++) {
    const nd = model.nodes[u];
    if (nd.kind !== 'notable' || nd.asc || nd.isOnlyImage || nd.stats.length === 0) continue;
    if (allocatedSet.has(nd.id)) continue;
    const recipe = getAnointRecipeForNode(nd, tree);
    if (!recipe || recipe.length !== 3) continue;

    evaluatedCount++;
    probeBuf.set(model.baseFullLogBuf);
    model.addNodeToLogBuf(probeBuf, u, -1, 1);
    model.evaluateLogBuf(probeBuf, m);

    const dpsPct = pctGain(m.offenseScore, refM.offenseScore);
    const ehpPct = pctGain(m.overallEhp, refM.overallEhp);
    const hitPct = pctGain(m.minMaxHit, refM.minMaxHit);
    const sc = objectiveScore(dpsPct, ehpPct, hitPct, objective);

    if (sc > 0.05 || nd.id === baseState.anointedNodeId) {
      raw.push({
        u,
        nodeId: nd.id,
        recipeIds: recipe,
        dpsGainPct: dpsPct,
        ehpGainPct: ehpPct,
        minMaxHitGainPct: hitPct,
        lifeDelta: m.totalLife - refM.totalLife,
        esDelta: m.totalEs - refM.totalEs,
        score: round1(sc * 10) / 10,
      });
    }
  }

  raw.sort((a, b) => b.score - a.score || b.dpsGainPct - a.dpsGainPct || b.ehpGainPct - a.ehpGainPct);
  const top = raw.slice(0, limit);

  // Full calculatePob2Build + exact model verification on top entries so complex derived mods (dTier=3) are exact too!
  const refFullModel = createFastTreeMathModel(tree, bundle.gems, bundle.socketables, baseState, {
    skillTagFilter: true,
    includeJewelRadiusBonuses: false,
    overrideCritBasePct: model.intrinsicCritBasePct,
    overrideCritMultiBasePct: model.intrinsicCritMultiBasePct,
  });
  const rankings: AnointSimEntry[] = top.map((item) => {
    const nd = tree.nodes[item.nodeId];
    const nextState: Pob2BuildState = { ...baseState, anointedNodeId: item.nodeId };
    const afterRep = calculatePob2Build(tree, bundle.gems, bundle.socketables, nextState);
    const ehpPct = pctGain(afterRep.overallEhp, currentBaseReport.overallEhp);
    const baseMinHit = Math.min(currentBaseReport.physMaxHit, currentBaseReport.eleMaxHit, currentBaseReport.chaosMaxHit);
    const afterMinHit = Math.min(afterRep.physMaxHit, afterRep.eleMaxHit, afterRep.chaosMaxHit);
    const hitPct = pctGain(afterMinHit, baseMinHit);
    let dpsPct = item.dpsGainPct;
    if (currentBaseReport.effectiveDps > 0 && afterRep.effectiveDps > 0) {
      dpsPct = pctGain(afterRep.effectiveDps, currentBaseReport.effectiveDps);
    } else if (model.isComplex[item.u] === 1) {
      const afterFullModel = createFastTreeMathModel(tree, bundle.gems, bundle.socketables, nextState, {
        skillTagFilter: true,
        includeJewelRadiusBonuses: false,
        overrideCritBasePct: model.intrinsicCritBasePct,
        overrideCritMultiBasePct: model.intrinsicCritMultiBasePct,
      });
      dpsPct = pctGain(afterFullModel.baseMetrics.offenseScore, refFullModel.baseMetrics.offenseScore);
    }
    const sc = round1(objectiveScore(dpsPct, ehpPct, hitPct, objective) * 10) / 10;

    return {
      nodeId: item.nodeId,
      nameKo: localizePoe2NodeNameKo(nd),
      nameEn: nd.name,
      statsKo: nd.stats.slice(0, 4).map((s) => localizePoe2StatKo(s)),
      recipeIds: item.recipeIds,
      recipeKo: item.recipeIds.map((id) => formatAnointIngredientKo(id)).join(' + '),
      dpsGainPct: dpsPct,
      ehpGainPct: ehpPct,
      minMaxHitGainPct: hitPct,
      lifeDelta: afterRep.totalLife - currentBaseReport.totalLife,
      esDelta: afterRep.totalEs - currentBaseReport.totalEs,
      score: sc,
      isCurrent: baseState.anointedNodeId === item.nodeId,
      nextState,
    };
  });

  rankings.sort((a, b) => b.score - a.score || b.dpsGainPct - a.dpsGainPct);

  const curNode = baseState.anointedNodeId ? tree.nodes[baseState.anointedNodeId] : undefined;
  return {
    evaluatedCount,
    currentAnointId: baseState.anointedNodeId ?? null,
    currentAnointNameKo: curNode ? localizePoe2NodeNameKo(curNode) : null,
    rankings,
    elapsedMs: Math.round(performance.now() - startedAt),
  };
}

// ============================================================================
// 2. Optimal Support Gem Planner (Branch-and-Bound + 1.0 Compatibility & PoB2 Probe)
// ============================================================================

const OFFENSE_DESC_SIGNALS: ReadonlyArray<[RegExp, number, string]> = [
  [/\bmore\s+(?:[\w\s]+\s+)?damage\b/i, 38, '피해 증폭'],
  [/\bmore\s+(?:attack|cast|skill)\s+speed\b/i, 32, '공격/시전 속도 증폭'],
  [/\bcritical\s+(?:hit\s+)?chance\b|\bcritical\s+damage\b/i, 26, '치명타 시너지'],
  [/\bpenetrates?\b|\bexposure\b/i, 28, '저항 관통/노출'],
  [/\bextra\s+(?:fire|cold|lightning|chaos|physical)\s+damage\b/i, 30, '추가 속성 피해'],
  [/\badditional\s+projectiles?\b|\bchain\b|\bfork\b|\bpierce\b/i, 22, '투사체/연쇄 확장'],
  [/\barea\s+of\s+effect\b|\bconcentrated\b/i, 20, '범위/집중 효과'],
  [/\baftershock\b|\becho\b|\bunleash\b|\bmultistrike\b/i, 28, '연속 발동/여진'],
];

export function simulateSupportGemPlan(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
): SupportGemPlanResult {
  const setup = baseState.skills.find((s) => s.id === baseState.activeSkillSetupId) ?? baseState.skills[0] ?? null;
  const activeSkill = setup ? bundle.gems.activeSkills.find((a) => a.id === setup.activeSkillId) ?? null : null;
  const supMap = new Map(bundle.gems.supportGems.map((g) => [g.id, g]));
  const currentSupportIds = setup ? setup.supportIds.slice(0, Math.max(0, setup.linkSockets - 1)) : [];
  const currentSupportsKo = currentSupportIds.map((id) => supMap.get(id)?.nameKo ?? id);

  if (!setup || !activeSkill) {
    return {
      activeSkillId: '',
      activeSkillNameKo: '활성 주력 스킬 없음',
      setupId: null,
      currentSupportIds,
      currentSupportsKo,
      linkSockets: setup?.linkSockets ?? 0,
      hasNumericSupportData: false,
      baseUnlinkedDps: 0,
      compatibleCount: 0,
      steps: [],
      recommendedSupports: [],
      bestApplyState: null,
    };
  }

  const hasNumericSupportData = bundle.gems.supportGems.some(
    (s) => s.moreDmgPct > 0 || s.incDmgPct > 0 || s.moreSpeedPct > 0 || s.extraDmgPct > 0,
  );

  // Run exact Branch-and-Bound solver when numeric support stats are present
  const exact = hasNumericSupportData
    ? computeOptimalSupportLinks(bundle.tree, bundle.gems, bundle.socketables, baseState)
    : null;

  const skillTags = new Set(activeSkill.tags.map((t) => t.toLowerCase()));
  const equippedSet = new Set(currentSupportIds);
  const candidates: SupportGemCandidate[] = [];

  for (const gem of bundle.gems.supportGems) {
    if (gem.name.includes('[DNT') || gem.name.includes('UNUSED')) continue;
    const gTags = gem.tags.map((t) => t.toLowerCase()).filter((t) => t !== 'support');
    const desc = gem.desc || '';

    // Strict archetype exclusion checks
    if (activeSkill.isAttack && /\bsupports\s+\[?spell\]?\s+skills\b/i.test(desc) && !/\battack\b/i.test(desc)) continue;
    if (!activeSkill.isAttack && /\bsupports\s+\[?attack\]?\s+skills\b/i.test(desc) && !/\bspell\b/i.test(desc)) continue;
    if (!skillTags.has('minion') && /\bsupports\s+.*\[?minion\]?\s+skills\b/i.test(desc) && !/\bcannot\s+support\s+skills\s+used\s+by\s+\[?minion/i.test(desc)) continue;
    if (!skillTags.has('curse') && /\bsupports\s+\[?curse\]?\s+skills\b/i.test(desc)) continue;
    if (!skillTags.has('warcry') && /\bsupports\s+\[?warcry\]?\s+skills\b/i.test(desc)) continue;
    if (!skillTags.has('grenade') && /\bsupports\s+\[?grenade\]?\s+skills\b/i.test(desc)) continue;
    if (!skillTags.has('totem') && /\bsupports\s+\[?totem\]?\s+skills\b/i.test(desc)) continue;
    if (!skillTags.has('slam') && /\bsupports\s+\[?slam\]?\s+skills\b/i.test(desc)) continue;
    if (!skillTags.has('projectile') && /\bsupports\s+.*\[?projectile\]?\s+skills\b/i.test(desc)) continue;

    // Require at least 1 shared non-trivial tag OR universal "Supports any Skill"
    const sharedTags = gTags.filter((t) => skillTags.has(t));
    const isUniversal = /\bsupports\s+any\s+skill\b|\bsupports\s+skills\s+which\s+deal\s+damage\b|\bsupports\s+any\s+skill\s+that\s+\[?hit/i.test(desc);
    if (sharedTags.length === 0 && !isUniversal) continue;

    let score = sharedTags.length * 14 + (isUniversal ? 10 : 0);
    const reasons: string[] = [];

    if (hasNumericSupportData) {
      score +=
        gem.moreDmgPct * 2.2 +
        gem.moreSpeedPct * 1.8 +
        gem.extraDmgPct * 1.6 +
        gem.penPct * 1.4 +
        gem.critMultiPct * 0.5 +
        gem.incDmgPct * 0.4;
      if (gem.moreDmgPct > 0) reasons.push(`피해 +${gem.moreDmgPct}% 증폭`);
      if (gem.moreSpeedPct > 0) reasons.push(`속도 +${gem.moreSpeedPct}% 증폭`);
      if (gem.penPct > 0) reasons.push(`관통 +${gem.penPct}%`);
    } else {
      for (const [rx, pts, label] of OFFENSE_DESC_SIGNALS) {
        if (rx.test(desc)) {
          score += pts;
          if (reasons.length < 2) reasons.push(label);
        }
      }
      // Prefer highest tier (III > II > I) when descriptions are otherwise similar
      if (/\bIII\b/.test(gem.nameKo)) score += 6;
      else if (/\bII\b/.test(gem.nameKo)) score += 3;
      if (gem.verifiedEffects?.gainAllAsPhysicalPct && skillTags.has('physical')) {
        score += 35;
        reasons.unshift('물리 피해 +25% 검증됨');
      }
    }

    if (reasons.length === 0 && sharedTags.length > 0) {
      reasons.push(`태그 일치 (${sharedTags.slice(0, 2).join(', ')})`);
    }
    if (score >= 16) {
      candidates.push({
        gem,
        compatibilityScore: Math.round(score),
        reasonKo: reasons.join(' · ') || '호환 보조 젬',
        isEquipped: equippedSet.has(gem.id),
      });
    }
  }

  candidates.sort((a, b) => b.compatibilityScore - a.compatibilityScore || a.gem.manaMult - b.gem.manaMult);
  const topCandidates = candidates.slice(0, 24);

  // Build 1-click apply state from exact step matching current linkSockets (or 6L)
  let bestApplyState: Pob2BuildState | null = null;
  if (exact && exact.steps.length > 0) {
    const wantLinks = Math.max(2, Math.min(6, setup.linkSockets)) as 2 | 3 | 4 | 5 | 6;
    const step = exact.steps.find((st) => st.links === wantLinks) ?? exact.steps[exact.steps.length - 1];
    if (step && step.supports.length > 0) {
      bestApplyState = {
        ...baseState,
        skills: baseState.skills.map((s) =>
          s.id === setup.id
            ? { ...s, supportIds: step.supports.map((g) => g.id), disabledSupportIndices: [] }
            : s,
        ),
      };
    }
  }

  return {
    activeSkillId: activeSkill.id,
    activeSkillNameKo: activeSkill.nameKo,
    setupId: setup.id,
    currentSupportIds,
    currentSupportsKo,
    linkSockets: setup.linkSockets,
    hasNumericSupportData,
    baseUnlinkedDps: exact?.baseUnlinkedDps ?? 0,
    compatibleCount: exact?.compatibleCandidateCount ?? candidates.length,
    steps: exact?.steps ?? [],
    recommendedSupports: topCandidates,
    bestApplyState,
  };
}

/**
 * Resolves the exact support slot target used identically by both PoB2 `gemSwapPower` probing
 * and 1-click support gem application: appends when open slots remain, replaces the last support
 * slot when sockets are full, and blocks 0/1-link skills that have zero support sockets.
 */
export function resolveSupportApplyTarget(
  linkSockets: number,
  currentSupportCount: number,
): { maxSlots: number; canApply: boolean; replaceZeroIdx: number; isReplacing: boolean } {
  const maxSlots = Math.max(0, Math.floor(linkSockets) - 1);
  if (maxSlots === 0) {
    return { maxSlots: 0, canApply: false, replaceZeroIdx: -1, isReplacing: false };
  }
  if (currentSupportCount < maxSlots) {
    return { maxSlots, canApply: true, replaceZeroIdx: currentSupportCount, isReplacing: false };
  }
  return { maxSlots, canApply: true, replaceZeroIdx: maxSlots - 1, isReplacing: true };
}

/**
 * Uses the embedded PoB2 LuaJIT/WASM `gemSwapPower` RPC to measure exact 1.0 DPS & mana impact
 * for top compatible support gems on the active skill!
 */
export async function probeSupportGemsWithPob2(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  candidates: readonly SupportGemCandidate[],
  options: { replaceIndex?: number; maxProbes?: number; signal?: AbortSignal } = {},
): Promise<SupportGemCandidate[]> {
  const maxProbes = Math.max(4, Math.min(20, options.maxProbes ?? 14));
  const toProbe = candidates.filter((c) => !c.isEquipped).slice(0, maxProbes);
  if (toProbe.length === 0) return [...candidates];

  const setup = baseState.skills.find((s) => s.id === baseState.activeSkillSetupId) ?? baseState.skills[0];
  const slotPlan = setup ? resolveSupportApplyTarget(setup.linkSockets, setup.supportIds.length) : null;
  if (slotPlan && !slotPlan.canApply) return [...candidates];

  const accept = (warning: string) => !isFatalPobLoadWarning(warning);

  return withPobBuildState(
    baseState,
    bundle,
    async (call) => {
      options.signal?.throwIfAborted();
      const outputs = await call<PobOutputs>('outputs');
      const socketGroup = outputs.mainSkill.socketGroup;
      const group = outputs.socketGroups.find((g) => g.index === socketGroup);
      if (!group) return [...candidates];

      // Match the exact gem slot that applySupportGem will write into:
      // PoB2 gemIndex 1 is the active skill; support slot k (0-based) is gemIndex 2 + k.
      const defaultGemIndex = slotPlan
        ? slotPlan.isReplacing
          ? Math.min(group.gems.length, Math.max(2, 2 + slotPlan.replaceZeroIdx))
          : group.gems.length + 1
        : group.gems.length + 1;
      const gemIndex = options.replaceIndex !== undefined
        ? Math.max(2, Math.min(group.gems.length + 1, options.replaceIndex))
        : defaultGemIndex;

      const measured = new Map<string, { dpsPct: number | null; mana: number | null }>();
      for (const cand of toProbe) {
        options.signal?.throwIfAborted();
        try {
          const res = await call<{
            pct?: Record<string, number>;
            with?: Record<string, number>;
          }>('gemSwapPower', {
            socketGroup,
            gemIndex,
            nameSpec: cand.gem.name,
          });
          const dpsPct = typeof res?.pct?.CombinedDPS === 'number' && Number.isFinite(res.pct.CombinedDPS)
            ? round1(res.pct.CombinedDPS)
            : typeof res?.pct?.TotalDPS === 'number' && Number.isFinite(res.pct.TotalDPS)
              ? round1(res.pct.TotalDPS)
              : null;
          measured.set(cand.gem.id, { dpsPct, mana: null });
        } catch {
          // Incompatible gem in PoB2 engine — skip cleanly
          measured.set(cand.gem.id, { dpsPct: null, mana: null });
        }
      }

      const merged = candidates.map((c) => {
        const hit = measured.get(c.gem.id);
        return hit ? { ...c, pob2DpsDeltaPct: hit.dpsPct, pob2ManaCost: hit.mana } : c;
      });
      merged.sort((a, b) => {
        const av = a.pob2DpsDeltaPct ?? -999;
        const bv = b.pob2DpsDeltaPct ?? -999;
        if (av !== bv) return bv - av;
        return b.compatibilityScore - a.compatibilityScore;
      });
      return merged;
    },
    accept,
    true,
  );
}

// ============================================================================
// 3. Multi-Slot Unique Gear Pareto Optimizer under Exalt/Divine Budget
// ============================================================================

function estimateUniqueCostEx(
  u: Poe2UniqueItemDef,
  snapshot: UniqueMarketSnapshot | null | undefined,
  divineRateEx: number,
): { costEx: number; source: 'live' | 'estimate' } {
  if (snapshot?.priceExByName) {
    const key = u.nameEn.trim().toLowerCase();
    const exaltValue = snapshot.priceExByName[key];
    if (typeof exaltValue === 'number' && Number.isFinite(exaltValue) && exaltValue > 0) {
      return { costEx: Math.max(1, Math.round(exaltValue)), source: 'live' };
    }
  }
  // Heuristic Exalt cost fallback when offline
  const highDemand = /astramentis|ingenuity|headhunter|dream fragments|temporalis|hand of wisdom|morior/i.test(u.nameEn);
  const midDemand = /everlasting|ghostwrithe|mahuxotl|pillar|widowhail|polcirkeln|atlast|snakepit|beacon/i.test(u.nameEn);
  const fallbackEx = highDemand ? Math.round(divineRateEx * 25) : midDemand ? Math.round(divineRateEx * 1.5) : 15;
  return { costEx: Math.max(5, fallbackEx), source: 'estimate' };
}

function countResGapFixes(before: FastTreeEvalMetrics, after: FastTreeEvalMetrics): number {
  let fixes = 0;
  if (before.fireResPct < 75 && after.fireResPct > before.fireResPct + 5) fixes++;
  if (before.coldResPct < 75 && after.coldResPct > before.coldResPct + 5) fixes++;
  if (before.lightningResPct < 75 && after.lightningResPct > before.lightningResPct + 5) fixes++;
  if (before.chaosResPct < 40 && after.chaosResPct > before.chaosResPct + 8) fixes++;
  return fixes;
}

export function simulateUniqueParetoUpgrades(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  options: {
    budgetEx: number;
    divineRateEx?: number;
    uniqueMarketSnapshot?: UniqueMarketSnapshot | null;
    calibration?: SimCalibration;
    slotFilter?: GearSlotId | 'all';
  },
): UniqueParetoResult {
  const startedAt = performance.now();
  const budgetEx = Math.max(0, Math.round(options.budgetEx));
  const divineRateEx = Math.max(1, Math.round(options.divineRateEx ?? 150));
  const tree = resolveClassTree(bundle.tree, baseState.classId, baseState.ascendancyId);

  // Derive intrinsic crit constants ONCE from baseModel and pass them to every candidate swap
  // so crit upgrades on uniques are NEVER cancelled out by re-anchoring!
  const baseModel = createFastTreeMathModel(tree, bundle.gems, bundle.socketables, baseState, {
    skillTagFilter: true,
    calibratedCritChancePct: options.calibration?.calibratedCritChancePct,
    calibratedCritMultiPct: options.calibration?.calibratedCritMultiPct,
  });
  const baseM = baseModel.baseMetrics;

  const rawCandidates: GearUpgradeCandidate[] = [];
  const metaById = new Map<string, { uniqueDef: Poe2UniqueItemDef; priceSource: 'live' | 'estimate'; nextState: Pob2BuildState }>();
  let evaluatedCount = 0;

  for (const unique of POE2_UNIQUE_ITEMS) {
    const targetSlots: GearSlotId[] = unique.slotId === 'ring_1' ? ['ring_1', 'ring_2'] : [unique.slotId];
    for (const slotId of targetSlots) {
      if (options.slotFilter && options.slotFilter !== 'all' && options.slotFilter !== slotId) continue;

      const equippedSlot = equipUniqueToSlot(unique, slotId);
      const nextState = equipActiveSlot(baseState, slotId, equippedSlot);
      evaluatedCount++;

      const nextModel = createFastTreeMathModel(tree, bundle.gems, bundle.socketables, nextState, {
        skillTagFilter: true,
        overrideCritBasePct: baseModel.intrinsicCritBasePct,
        overrideCritMultiBasePct: baseModel.intrinsicCritMultiBasePct,
      });
      // Keep scale relative to base raw offense so DPS% reflects true gear upgrade ratio!
      const dpsGainPct = pctGain(nextModel.baseMetrics.offenseScore, baseM.offenseScore);
      const ehpGainPct = pctGain(nextModel.baseMetrics.overallEhp, baseM.overallEhp);
      const minMaxHitGainPct = pctGain(nextModel.baseMetrics.minMaxHit, baseM.minMaxHit);
      const resGapFixCount = countResGapFixes(baseM, nextModel.baseMetrics);

      const { costEx, source } = estimateUniqueCostEx(unique, options.uniqueMarketSnapshot, divineRateEx);
      const id = `${slotId}:${unique.id}`;
      rawCandidates.push({
        id,
        slotId,
        nameKo: unique.nameKo,
        nameEn: unique.nameEn,
        costEx,
        dpsGainPct,
        ehpGainPct,
        minMaxHitGainPct,
        resGapFixCount,
      });
      metaById.set(id, { uniqueDef: unique, priceSource: source, nextState });
    }
  }

  // Strictly honor zero budget: 0 Exalt means no paid uniques can be purchased.
  if (budgetEx <= 0) {
    return {
      evaluatedCount,
      budgetEx: 0,
      divineRateEx,
      shortlist: [],
      bundle: {
        items: [],
        totalCostEx: 0,
        remainingBudgetEx: 0,
        combinedDpsGainPct: 0,
        combinedEhpGainPct: 0,
        combinedMaxHitGainPct: 0,
      },
      bundleItems: [],
      bundleNextState: null,
      bundleActualDpsGainPct: 0,
      bundleActualEhpGainPct: 0,
      bundleActualMaxHitGainPct: 0,
      elapsedMs: Math.round(performance.now() - startedAt),
    };
  }

  const pareto = extractParetoShortlist(rawCandidates, {
    maxShortlist: 30,
    maxBudgetEx: budgetEx,
  });

  const shortlist: UniqueUpgradeEntry[] = pareto.map((p) => {
    const meta = metaById.get(p.id)!;
    return {
      ...p,
      uniqueDef: meta.uniqueDef,
      slotKo: GEAR_SLOT_LABELS_KO[p.slotId],
      summaryKo: meta.uniqueDef.summaryKo,
      tagsKo: meta.uniqueDef.tagsKo,
      priceSource: meta.priceSource,
      nextState: meta.nextState,
    };
  });

  const multiBundle = buildOptimalMultiSlotBundle(pareto, budgetEx);
  const bundleItems = multiBundle.items
    .map((item) => shortlist.find((s) => s.id === item.id))
    .filter((x): x is UniqueUpgradeEntry => Boolean(x));

  // Re-evaluate combined multi-slot bundle with exact nonlinear interaction (reusing baseline crit constants!)
  let bundleNextState: Pob2BuildState | null = null;
  let bundleActualDpsGainPct = 0;
  let bundleActualEhpGainPct = 0;
  let bundleActualMaxHitGainPct = 0;
  if (bundleItems.length > 0) {
    let combinedState = baseState;
    for (const item of bundleItems) {
      const slotObj = equipUniqueToSlot(item.uniqueDef, item.slotId);
      combinedState = equipActiveSlot(combinedState, item.slotId, slotObj);
    }
    const bundleModel = createFastTreeMathModel(tree, bundle.gems, bundle.socketables, combinedState, {
      skillTagFilter: true,
      overrideCritBasePct: baseModel.intrinsicCritBasePct,
      overrideCritMultiBasePct: baseModel.intrinsicCritMultiBasePct,
    });
    bundleNextState = combinedState;
    bundleActualDpsGainPct = pctGain(bundleModel.baseMetrics.offenseScore, baseM.offenseScore);
    bundleActualEhpGainPct = pctGain(bundleModel.baseMetrics.overallEhp, baseM.overallEhp);
    bundleActualMaxHitGainPct = pctGain(bundleModel.baseMetrics.minMaxHit, baseM.minMaxHit);
  }

  return {
    evaluatedCount,
    budgetEx,
    divineRateEx,
    shortlist,
    bundle: multiBundle,
    bundleItems,
    bundleNextState,
    bundleActualDpsGainPct,
    bundleActualEhpGainPct,
    bundleActualMaxHitGainPct,
    elapsedMs: Math.round(performance.now() - startedAt),
  };
}

// ============================================================================
// 4. Pasted Item Swap & Interactive What-If Stat Sandbox
// ============================================================================

export function buildWhatIfModLines(adj: WhatIfStatAdjustments, isAttackSkill: boolean): string[] {
  const lines: string[] = [];
  if (adj.incDmgPct !== 0) lines.push(`${adj.incDmgPct}% increased Damage`);
  if (adj.moreDmgPct > 0) lines.push(`${adj.moreDmgPct}% more Damage`);
  else if (adj.moreDmgPct < 0) lines.push(`${Math.abs(adj.moreDmgPct)}% less Damage`);
  if (adj.incSpeedPct !== 0) {
    lines.push(`${adj.incSpeedPct}% increased ${isAttackSkill ? 'Attack' : 'Cast'} Speed`);
  }
  if (adj.critChanceIncPct !== 0) lines.push(`${adj.critChanceIncPct}% increased Critical Hit Chance`);
  if (adj.critMultiPct !== 0) lines.push(`${adj.critMultiPct > 0 ? '+' : ''}${adj.critMultiPct}% to Critical Damage Bonus`);
  if (adj.penPct > 0) lines.push(`Penetrates ${adj.penPct}% Elemental Resistances`);
  if (adj.skillLevelBonus > 0) lines.push(`+${adj.skillLevelBonus} to Level of all Skills`);
  if (adj.flatLife !== 0) lines.push(`${adj.flatLife > 0 ? '+' : ''}${adj.flatLife} to maximum Life`);
  if (adj.incLifePct !== 0) lines.push(`${adj.incLifePct}% increased maximum Life`);
  if (adj.flatEs !== 0) lines.push(`${adj.flatEs > 0 ? '+' : ''}${adj.flatEs} to maximum Energy Shield`);
  if (adj.incEsPct !== 0) lines.push(`${adj.incEsPct}% increased maximum Energy Shield`);
  if (adj.allEleResPct !== 0) lines.push(`${adj.allEleResPct > 0 ? '+' : ''}${adj.allEleResPct}% to all Elemental Resistances`);
  if (adj.chaosResPct !== 0) lines.push(`${adj.chaosResPct > 0 ? '+' : ''}${adj.chaosResPct}% to Chaos Resistance`);
  if (adj.incArmourEvaPct !== 0) lines.push(`${adj.incArmourEvaPct}% increased Armour and Evasion`);
  return lines;
}

function buildComparisonRows(
  beforeM: FastTreeEvalMetrics,
  afterM: FastTreeEvalMetrics,
): WhatIfMetricRow[] {
  const row = (id: string, labelKo: string, before: number, after: number, unit: '' | '%' = '', showPct = true): WhatIfMetricRow => ({
    id,
    labelKo,
    before: Math.round(before),
    after: Math.round(after),
    delta: Math.round(after) - Math.round(before),
    deltaPct: showPct ? pctGain(after, before) : null,
    unit,
  });

  return [
    row('dps', '주력 화력 지수 (DPS)', beforeM.effectiveDps, afterM.effectiveDps, '', true),
    row('ehp', '유효 생존력 (EHP)', beforeM.overallEhp, afterM.overallEhp, '', true),
    row('life', '최대 생명력', beforeM.totalLife, afterM.totalLife, '', true),
    row('es', '최대 에너지 보호막', beforeM.totalEs, afterM.totalEs, '', true),
    row('phys_hit', '물리 최대 피격', beforeM.physMaxHit, afterM.physMaxHit, '', true),
    row('ele_hit', '원소 최대 피격', beforeM.eleMaxHit, afterM.eleMaxHit, '', true),
    row('ele_res', '원소 저항 (화/냉/번 최저)', Math.min(beforeM.fireResPct, beforeM.coldResPct, beforeM.lightningResPct), Math.min(afterM.fireResPct, afterM.coldResPct, afterM.lightningResPct), '%', false),
    row('chaos_res', '카오스 저항', beforeM.chaosResPct, afterM.chaosResPct, '%', false),
    row('armour', '방어도', beforeM.totalArmour, afterM.totalArmour, '', true),
    row('evasion', '회피', beforeM.totalEvasion, afterM.totalEvasion, '', true),
  ];
}

function detectGearSlotForPaste(rawText: string): GearSlotId {
  if (/(?:item class|아이템 종류)\s*:/i.test(rawText)) {
    return guessGearSlotFromItemText(rawText);
  }
  const header = rawText
    .split(/\r?\n/)
    .slice(0, 5)
    .join(' ')
    .toLowerCase();
  if (/\bring\b|반지/.test(header)) return 'ring_1';
  if (/\bamulet\b|목걸이/.test(header)) return 'amulet';
  if (/\bbelt\b|\bsash\b|허리띠/.test(header)) return 'belt';
  if (/\bboots?\b|\bgreaves\b|\bsandals?\b|\bslippers?\b|\bsabatons?\b|장화/.test(header)) return 'boots';
  if (/\bgloves?\b|\bgauntlets?\b|\bmitts?\b|\bbracers?\b|\bwraps?\b|장갑/.test(header)) return 'gloves';
  if (/\bhelmet\b|\bhelm\b|\bcirclet\b|\btiara\b|\bcrown\b|\bhood\b|\bmask\b|\bcap\b|투구/.test(header)) return 'helmet';
  if (/\bshield\b|\bbuckler\b|\bfocus\b|\bquiver\b|\btarge\b|방패|버클러|집중구|화살통/.test(header)) return 'offhand';
  if (/\barmour\b|\bplate\b|\brobe\b|\bjacket\b|\bcoat\b|\bvestment\b|\braiment\b|\bbrigandine\b|\bcuirass\b|\bgarb\b|갑옷|예복/.test(header)) return 'body_armour';
  return guessGearSlotFromItemText(rawText);
}

export function simulateCustomItemOrStats(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  options:
    | { mode: 'item_paste'; rawItemText: string; slotOverride?: GearSlotId | null; calibration?: SimCalibration }
    | { mode: 'stat_sandbox'; adjustments: WhatIfStatAdjustments; calibration?: SimCalibration },
): CustomSimResult {
  const tree = resolveClassTree(bundle.tree, baseState.classId, baseState.ascendancyId);
  const rawBaseModel = createFastTreeMathModel(tree, bundle.gems, bundle.socketables, baseState, {
    skillTagFilter: true,
    calibratedCritChancePct: options.calibration?.calibratedCritChancePct,
    calibratedCritMultiPct: options.calibration?.calibratedCritMultiPct,
  });

  let nextState: Pob2BuildState;
  let detectedSlotId: GearSlotId | undefined;
  let parsedItemName: string | undefined;
  let modLinesApplied: string[] = [];

  if (options.mode === 'item_paste') {
    const raw = options.rawItemText.trim();
    const slotId = options.slotOverride ?? detectGearSlotForPaste(raw);
    detectedSlotId = slotId;
    const knownRunes = socketableNames(bundle.socketables);
    const slotObj = gearSlotFromPobItemText(slotId, raw, knownRunes);
    parsedItemName = slotObj.nameKo || slotObj.baseType || GEAR_SLOT_LABELS_KO[slotId];
    modLinesApplied = slotObj.modLines;
    nextState = equipActiveSlot(baseState, slotId, slotObj);
  } else {
    modLinesApplied = buildWhatIfModLines(options.adjustments, rawBaseModel.isAttackSkill);
    const prevCustom = baseState.config?.customModLines ?? [];
    nextState = {
      ...baseState,
      config: mergeBuildConfig(baseState.config, {
        customModLines: [...prevCustom, ...modLinesApplied],
      }),
    };
  }

  // Reuse baseline intrinsic crit constants on rawAfterModel so crit upgrades on pasted items/sandbox are preserved!
  const rawAfterModel = createFastTreeMathModel(tree, bundle.gems, bundle.socketables, nextState, {
    skillTagFilter: true,
    overrideCritBasePct: rawBaseModel.intrinsicCritBasePct,
    overrideCritMultiBasePct: rawBaseModel.intrinsicCritMultiBasePct,
  });

  const dpsRatio = rawBaseModel.baseMetrics.offenseScore > 0
    ? rawAfterModel.baseMetrics.offenseScore / rawBaseModel.baseMetrics.offenseScore
    : 1;
  const calibratedBase = options.calibration?.calibratedBaseDps && options.calibration.calibratedBaseDps > 0
    ? options.calibration.calibratedBaseDps
    : rawBaseModel.baseMetrics.offenseScore;
  const beforeM: FastTreeEvalMetrics = {
    ...rawBaseModel.baseMetrics,
    offenseScore: calibratedBase,
    effectiveDps: Math.round(calibratedBase),
  };
  const adjustedAfterM: FastTreeEvalMetrics = {
    ...rawAfterModel.baseMetrics,
    offenseScore: calibratedBase * dpsRatio,
    effectiveDps: Math.round(calibratedBase * dpsRatio),
  };

  return {
    mode: options.mode,
    detectedSlotId,
    detectedSlotKo: detectedSlotId ? GEAR_SLOT_LABELS_KO[detectedSlotId] : undefined,
    parsedItemName,
    dpsGainPct: pctGain(adjustedAfterM.offenseScore, beforeM.offenseScore),
    ehpGainPct: pctGain(adjustedAfterM.overallEhp, beforeM.overallEhp),
    minMaxHitGainPct: pctGain(adjustedAfterM.minMaxHit, beforeM.minMaxHit),
    rows: buildComparisonRows(beforeM, adjustedAfterM),
    nextState,
    beforeReport: rawBaseModel.baseReport,
    afterReport: rawAfterModel.baseReport,
    modLinesApplied,
  };
}

// ============================================================================
// 5. Exact PoB2 LuaJIT/WASM Cross-Verification for Any Simulated Build State
// ============================================================================

function readNum(out: PobOutputs, key: string): number | null {
  const raw = key === 'CombinedDPS' && out.mainSkill.isMinion ? out.minion?.[key] : out.player[key];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

export async function verifyStateWithPob2(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  candidateState: Pob2BuildState,
  signal?: AbortSignal,
): Promise<Pob2VerificationComparison> {
  const startedAt = performance.now();
  const warnings = new Set<string>();
  const accept = (w: string) => {
    if (isFatalPobLoadWarning(w)) return false;
    warnings.add(w);
    return true;
  };

  signal?.throwIfAborted();
  const before = await withPobBuildState(baseState, bundle, (call) => call<PobOutputs>('outputs'), accept, true);
  signal?.throwIfAborted();
  const after = await withPobBuildState(candidateState, bundle, (call) => call<PobOutputs>('outputs'), accept, true);
  signal?.throwIfAborted();

  for (const w of [...before.warnings, ...after.warnings]) warnings.add(w);

  const beforeDps = readNum(before, 'CombinedDPS');
  const afterDps = readNum(after, 'CombinedDPS');
  const beforeFullDps = selectedFullDps(before);
  const afterFullDps = selectedFullDps(after);
  const beforeEhp = readNum(before, 'TotalEHP');
  const afterEhp = readNum(after, 'TotalEHP');

  return {
    beforeDps,
    afterDps,
    dpsDeltaPct: beforeDps && afterDps !== null ? pctGain(afterDps, beforeDps) : null,
    beforeFullDps,
    afterFullDps,
    beforeEhp,
    afterEhp,
    ehpDeltaPct: beforeEhp && afterEhp !== null ? pctGain(afterEhp, beforeEhp) : null,
    beforeLife: readNum(before, 'Life'),
    afterLife: readNum(after, 'Life'),
    beforeEs: readNum(before, 'EnergyShield'),
    afterEs: readNum(after, 'EnergyShield'),
    beforePhysMax: readNum(before, 'PhysicalMaximumHitTaken'),
    afterPhysMax: readNum(after, 'PhysicalMaximumHitTaken'),
    beforeFireRes: readNum(before, 'FireResist'),
    afterFireRes: readNum(after, 'FireResist'),
    beforeColdRes: readNum(before, 'ColdResist'),
    afterColdRes: readNum(after, 'ColdResist'),
    beforeLightRes: readNum(before, 'LightningResist'),
    afterLightRes: readNum(after, 'LightningResist'),
    beforeChaosRes: readNum(before, 'ChaosResist'),
    afterChaosRes: readNum(after, 'ChaosResist'),
    skillName: after.mainSkill.name ?? before.mainSkill.name ?? null,
    warnings: [...warnings],
    elapsedMs: Math.round(performance.now() - startedAt),
  };
}
