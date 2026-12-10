import { POE2_UNIQUE_ITEMS, equipUniqueToSlot } from '../data/poe2ItemCatalog';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { UniqueMarketSnapshot } from '../services/marketRates';
import type { VerificationCertificate } from '../types/ai';
import type { GearSlotId, Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import type {
  PobBatchCandidateInput,
  PobBatchEvalResult,
  PobOutputMap,
  PobUniqueSynergyScanResult,
} from '../types/pobPrecise';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import {
  buildBossBaselineState,
  buildVerificationCertificate,
  defaultBossPresetForLevel,
  evaluateHardFloors,
  floorInputFromPobOutputs,
  type BossBaselinePresetId,
  type FloorEvaluationResult,
} from './buildFloors';
import type {
  BuildOptimizationResult,
  OptimizedCandidate,
  OptimizerObjective,
} from './buildOptimizer';
import { calculatePob2Build } from './pob2Engine';

export const GEAR_SLOT_TO_POB_SLOT: Record<GearSlotId, string> = {
  weapon: 'Weapon 1',
  offhand: 'Weapon 2',
  helmet: 'Helmet',
  body_armour: 'Body Armour',
  gloves: 'Gloves',
  boots: 'Boots',
  amulet: 'Amulet',
  ring_1: 'Ring 1',
  ring_2: 'Ring 2',
  belt: 'Belt',
};

export const POB_SLOT_TO_GEAR_SLOT: Record<string, GearSlotId> = {
  'Weapon 1': 'weapon',
  'Weapon 2': 'offhand',
  Helmet: 'helmet',
  'Body Armour': 'body_armour',
  Gloves: 'gloves',
  Boots: 'boots',
  Amulet: 'amulet',
  'Ring 1': 'ring_1',
  'Ring 2': 'ring_2',
  Belt: 'belt',
};

export interface SynergyScanOptions {
  objective?: OptimizerObjective;
  bossPreset?: BossBaselinePresetId;
  maxBudgetEx?: number;
  slots?: GearSlotId[];
  priceExByName?: Record<string, number>;
  tabooUniques?: string[];
  includeUnknownPrice?: boolean;
  topSingles?: number;
  topSynergies?: number;
}

export interface TsSynergyScanResult {
  engineVerified: 'ts_fast';
  configLock: VerificationCertificate['configLock'];
  singles: Array<{
    uniqueId: string;
    nameKo: string;
    nameEn: string;
    slotId: GearSlotId;
    priceEx: number | null;
    isTaboo: boolean;
    score: number;
    dpsPct: number;
    ehpPct: number;
    physMaxHitPct: number;
  }>;
  synergies: Array<{
    uniqueId: string;
    uniqueNameKo: string;
    uniqueNameEn: string;
    slotId: GearSlotId;
    priceEx: number | null;
    isTaboo: boolean;
    nodeId: string;
    nodeNameKo: string;
    nodeNameEn: string;
    soloUniqueDpsPct: number;
    soloUniqueEhpPct: number;
    soloNodeDpsPct: number;
    soloNodeEhpPct: number;
    combinedDpsPct: number;
    combinedEhpPct: number;
    combinedPhysMaxHitPct: number;
    synergyDpsPct: number;
    synergyEhpPct: number;
    synergyPhysMaxHitPct: number;
    synergyBonusPct: number;
  }>;
  antiMetaSynergies: TsSynergyScanResult['synergies'];
  uniqueScanned: number;
  evals: number;
  ms: number;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function pctDelta(baseVal: number, nextVal: number): number {
  if (!Number.isFinite(baseVal) || baseVal <= 0) {
    return nextVal > 0 ? 100 : 0;
  }
  return ((nextVal - baseVal) / Math.abs(baseVal)) * 100;
}

function scoreReports(base: Pob2CalcReport, next: Pob2CalcReport, objective: OptimizerObjective) {
  const dpsPct = pctDelta(base.effectiveDps, next.effectiveDps);
  const ehpPct = pctDelta(base.overallEhp, next.overallEhp);
  const physPct = pctDelta(base.physMaxHit, next.physMaxHit);
  const elePct = pctDelta(base.eleMaxHit, next.eleMaxHit);
  const chaosPct = pctDelta(base.chaosMaxHit, next.chaosMaxHit);

  let score: number;
  if (objective === 'dps') {
    score = dpsPct * 0.8 + ehpPct * 0.1 + physPct * 0.1;
  } else if (objective === 'ehp') {
    score = ehpPct * 0.55 + physPct * 0.25 + elePct * 0.15 + dpsPct * 0.05;
  } else if (objective === 'max_hit') {
    score = physPct * 0.45 + elePct * 0.3 + chaosPct * 0.15 + dpsPct * 0.1;
  } else {
    score = dpsPct * 0.45 + ehpPct * 0.25 + physPct * 0.2 + elePct * 0.1;
  }
  return { score, dpsPct, ehpPct, physPct, elePct, chaosPct };
}

/**
 * Fast TypeScript 2-way Unique × Keystone synergy scanner under Boss Baseline Config Lock.
 * Used as the web/offline fallback for `discover_unique_synergies`.
 */
export function scanUniqueSynergiesTs(
  bundle: LoadedPob2Bundle,
  state: Pob2BuildState,
  opts: SynergyScanOptions = {},
): TsSynergyScanResult {
  const started = Date.now();
  const objective = opts.objective ?? 'balanced';
  const preset = opts.bossPreset ?? defaultBossPresetForLevel(state.level);
  const { evalState, configLock } = buildBossBaselineState(state, {
    preset,
    gemsData: bundle.gems,
  });

  const baseReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, evalState);
  const priceMap = opts.priceExByName ?? {};
  const hasPrices = Object.keys(priceMap).length > 0;
  const maxBudgetEx = opts.maxBudgetEx ?? 100_000;
  const includeUnknownPrice = opts.includeUnknownPrice ?? !hasPrices;
  const slotFilter = opts.slots && opts.slots.length > 0 ? new Set(opts.slots) : null;
  const tabooSet = new Set((opts.tabooUniques ?? []).map((u) => u.trim().toLowerCase()));

  let evals = 1;
  const singles: Array<
    TsSynergyScanResult['singles'][number] & { item: (typeof POE2_UNIQUE_ITEMS)[number] }
  > = [];

  for (const item of POE2_UNIQUE_ITEMS) {
    if (slotFilter && !slotFilter.has(item.slotId)) continue;
    const key = item.nameEn.trim().toLowerCase();
    const priceEx = typeof priceMap[key] === 'number' && Number.isFinite(priceMap[key]) ? priceMap[key] : null;
    if (priceEx !== null && priceEx > maxBudgetEx) continue;
    if (priceEx === null && !includeUnknownPrice) continue;

    const nextState: Pob2BuildState = {
      ...evalState,
      gear: {
        ...evalState.gear,
        [item.slotId]: equipUniqueToSlot(item, item.slotId),
      },
    };
    const nextReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, nextState);
    evals++;
    const delta = scoreReports(baseReport, nextReport, objective);
    singles.push({
      item,
      uniqueId: item.id,
      nameKo: item.nameKo,
      nameEn: item.nameEn,
      slotId: item.slotId,
      priceEx,
      isTaboo: tabooSet.has(key),
      score: round2(delta.score),
      dpsPct: round2(delta.dpsPct),
      ehpPct: round2(delta.ehpPct),
      physMaxHitPct: round2(delta.physPct),
    });
  }

  singles.sort((a, b) => b.score - a.score || a.nameEn.localeCompare(b.nameEn));

  // Pick diverse shortlist of uniques (top overall + top defensive + top non-taboo)
  const shortlist: typeof singles = [];
  const seenU = new Set<string>();
  const pushU = (s: (typeof singles)[number] | undefined) => {
    if (!s || seenU.has(s.uniqueId) || shortlist.length >= 8) return;
    seenU.add(s.uniqueId);
    shortlist.push(s);
  };
  for (const s of singles.slice(0, 4)) pushU(s);
  for (const s of [...singles].sort((a, b) => b.physMaxHitPct + b.ehpPct - (a.physMaxHitPct + a.ehpPct)).slice(0, 2)) {
    pushU(s);
  }
  for (const s of singles.filter((x) => !x.isTaboo).slice(0, 3)) pushU(s);

  // Unallocated main-tree keystones
  const allocSet = new Set(evalState.allocatedNodeIds);
  const keystones = Object.values(bundle.tree.nodes)
    .filter((n) => n.kind === 'keystone' && !n.asc && !allocSet.has(n.id))
    .slice(0, 24);

  const soloKeystone = new Map<
    string,
    { node: (typeof keystones)[number]; score: number; dpsPct: number; ehpPct: number; physPct: number }
  >();
  for (const ks of keystones) {
    const ksState: Pob2BuildState = {
      ...evalState,
      allocatedNodeIds: [...evalState.allocatedNodeIds, ks.id],
    };
    const ksReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, ksState);
    evals++;
    const d = scoreReports(baseReport, ksReport, objective);
    soloKeystone.set(ks.id, { node: ks, score: d.score, dpsPct: d.dpsPct, ehpPct: d.ehpPct, physPct: d.physPct });
  }

  const synergies: TsSynergyScanResult['synergies'] = [];
  const antiMetaSynergies: TsSynergyScanResult['synergies'] = [];

  for (const u of shortlist) {
    const withGear = {
      ...evalState.gear,
      [u.slotId]: equipUniqueToSlot(u.item, u.slotId),
    };
    for (const ks of keystones) {
      const sk = soloKeystone.get(ks.id);
      if (!sk) continue;
      const combState: Pob2BuildState = {
        ...evalState,
        gear: withGear,
        allocatedNodeIds: [...evalState.allocatedNodeIds, ks.id],
      };
      const combReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, combState);
      evals++;
      const c = scoreReports(baseReport, combReport, objective);
      const synScore = c.score - u.score - sk.score;
      const synDps = c.dpsPct - u.dpsPct - sk.dpsPct;
      const synEhp = c.ehpPct - u.ehpPct - sk.ehpPct;
      const synPhys = c.physPct - u.physMaxHitPct - sk.physPct;
      if (synScore > 1.0 || synEhp > 4.0 || synDps > 4.0 || synPhys > 4.0) {
        const row: TsSynergyScanResult['synergies'][number] = {
          uniqueId: u.uniqueId,
          uniqueNameKo: u.nameKo,
          uniqueNameEn: u.nameEn,
          slotId: u.slotId,
          priceEx: u.priceEx,
          isTaboo: u.isTaboo,
          nodeId: ks.id,
          nodeNameKo: localizePoe2NodeNameKo(ks),
          nodeNameEn: ks.name,
          soloUniqueDpsPct: u.dpsPct,
          soloUniqueEhpPct: u.ehpPct,
          soloNodeDpsPct: round2(sk.dpsPct),
          soloNodeEhpPct: round2(sk.ehpPct),
          combinedDpsPct: round2(c.dpsPct),
          combinedEhpPct: round2(c.ehpPct),
          combinedPhysMaxHitPct: round2(c.physPct),
          synergyDpsPct: round2(synDps),
          synergyEhpPct: round2(synEhp),
          synergyPhysMaxHitPct: round2(synPhys),
          synergyBonusPct: round2(synScore),
        };
        synergies.push(row);
        if (!u.isTaboo) antiMetaSynergies.push(row);
      }
    }
  }

  synergies.sort((a, b) => b.synergyBonusPct - a.synergyBonusPct);
  antiMetaSynergies.sort((a, b) => b.synergyBonusPct - a.synergyBonusPct);

  return {
    engineVerified: 'ts_fast',
    configLock,
    singles: singles.slice(0, opts.topSingles ?? 15).map(({ item: _item, ...rest }) => rest),
    synergies: synergies.slice(0, opts.topSynergies ?? 12),
    antiMetaSynergies: antiMetaSynergies.slice(0, opts.topSynergies ?? 12),
    uniqueScanned: singles.length,
    evals,
    ms: Date.now() - started,
  };
}

export type Pob2CallFn = <R>(method: string, args?: unknown) => Promise<R>;

export interface Pob2VerifiedCandidate {
  candidate: OptimizedCandidate;
  pobStats: Record<string, number>;
  pobFloorEval: FloorEvaluationResult;
  certificate: VerificationCertificate;
  unbuffedRatioPct: number | null;
}

export interface Pob2BatchVerificationReport {
  verified: Pob2VerifiedCandidate[];
  rejectedCount: number;
  rejectedBottlenecksKo: string[];
  baseUnbuffedRatioPct: number | null;
  timedOut: boolean;
  evals: number;
  ms: number;
}

function toNumericNodeIds(ids: string[]): number[] {
  const out: number[] = [];
  for (const id of ids) {
    const n = Number(id);
    if (Number.isInteger(n) && n > 0) out.push(n);
  }
  return out;
}

/**
 * Layer 2 Authoritative PoB2 Re-Verification:
 * Evaluates Layer-1 TS candidates inside the embedded PoB2 LuaJIT engine under the exact same
 * locked Boss Baseline and enforces the 8 Hard Floors with Zero Silent Relaxation.
 * Any candidate failing PoB2's authoritative floors is rejected rather than silently relaxed.
 */
export async function verifyCandidatesWithPob2(
  withBuild: <T>(job: (call: Pob2CallFn) => Promise<T>) => Promise<T>,
  optResult: BuildOptimizationResult,
  opts: {
    maxCandidates?: number;
    budgetMs?: number;
    signal?: AbortSignal;
    onProgress?: (note: string) => void;
  } = {},
): Promise<Pob2BatchVerificationReport> {
  const candidates = optResult.candidates.slice(0, opts.maxCandidates ?? 6);
  if (candidates.length === 0 || opts.signal?.aborted) {
    return {
      verified: [],
      rejectedCount: 0,
      rejectedBottlenecksKo: [],
      baseUnbuffedRatioPct: null,
      timedOut: false,
      evals: 0,
      ms: 0,
    };
  }

  opts.onProgress?.(`임베디드 PoB2 엔진으로 상위 후보 ${candidates.length}건 정밀 8대 Floor 검증 중…`);

  return withBuild(async (call) => {
    // Resolve authentic PoB2 raw item text for any equipped unique lacking rawText.
    const rawCache = new Map<string, string | null>();
    const batchInputs: PobBatchCandidateInput[] = [];
    const rejectedBottlenecks = new Set<string>();
    let rejectedCount = 0;

    for (const cand of candidates) {
      const items: Array<{ slot: string; raw: string }> = [];
      let missingUniqueName: string | null = null;
      for (const u of cand.equippedUniques) {
        const pobSlot = GEAR_SLOT_TO_POB_SLOT[u.slotId];
        if (!pobSlot) {
          missingUniqueName = u.nameEn || u.nameKo;
          break;
        }
        let raw = u.rawText ?? null;
        if (!raw && u.nameEn) {
          const cacheKey = u.nameEn.toLowerCase();
          if (rawCache.has(cacheKey)) {
            raw = rawCache.get(cacheKey) ?? null;
          } else {
            try {
              const res = await call<{ raw?: string }>('uniqueItem', { name: u.nameEn });
              raw = typeof res?.raw === 'string' ? res.raw : null;
            } catch {
              raw = null;
            }
            rawCache.set(cacheKey, raw);
          }
        }
        if (!raw) {
          missingUniqueName = u.nameEn || u.nameKo;
          break;
        }
        items.push({ slot: pobSlot, raw });
      }

      if (missingUniqueName) {
        // Never certify a build in PoB2 while silently omitting an equipped unique!
        rejectedCount++;
        rejectedBottlenecks.add(
          `PoB2 정밀 검증 불가(${cand.titleKo}): 고유 아이템 '${missingUniqueName}' 원문을 PoB2 DB에서 찾지 못함`,
        );
        continue;
      }

      const anointNum = cand.anointNodeId ? Number(cand.anointNodeId) : null;
      batchInputs.push({
        id: cand.id,
        addNodeIds: toNumericNodeIds(cand.addedNodeIds),
        removeNodeIds: toNumericNodeIds(cand.removedNodeIds),
        ...(anointNum && Number.isInteger(anointNum) ? { anointNodeId: anointNum } : {}),
        ...(items.length > 0 ? { items } : {}),
      });
    }

    if (batchInputs.length === 0) {
      return {
        verified: [],
        rejectedCount,
        rejectedBottlenecksKo: [...rejectedBottlenecks],
        baseUnbuffedRatioPct: null,
        timedOut: false,
        evals: 0,
        ms: 0,
      };
    }

    const batchRes = await call<PobBatchEvalResult>('batchEvaluateCandidates', {
      bossPreset: optResult.configLock.bossPreset,
      includeUnbuffed: true,
      budgetMs: opts.budgetMs ?? 6000,
      candidates: batchInputs,
    });

    const byId = new Map(candidates.map((c) => [c.id, c]));
    const seenIds = new Set<string>();
    const verified: Pob2VerifiedCandidate[] = [];

    for (const row of batchRes.results ?? []) {
      seenIds.add(row.id);
      const cand = byId.get(row.id);
      if (!cand) continue;
      if (!row.ok || !row.stats) {
        rejectedCount++;
        if (row.error) rejectedBottlenecks.add(`PoB2 계산 오류(${cand.titleKo}): ${row.error}`);
        continue;
      }

      const pobMap = row.stats as unknown as PobOutputMap;
      const pobFloorInput = floorInputFromPobOutputs(pobMap, batchRes.isMinion, {
        baseSkillSpeed: cand.report.baseSkillSpeed > 0 ? cand.report.baseSkillSpeed : undefined,
      });
      const pobFloorEval = evaluateHardFloors(pobFloorInput, optResult.floorSpec);

      if (!pobFloorEval.feasible) {
        // Zero Silent Relaxation: strictly reject candidates failing authoritative PoB2 floors!
        rejectedCount++;
        for (const b of pobFloorEval.bottlenecksKo) {
          rejectedBottlenecks.add(`PoB2 정밀 검증 탈락: ${b}`);
        }
        continue;
      }

      const mergedDisabledBuffs = Array.from(
        new Set([
          ...optResult.configLock.disabledUserBuffsKo,
          ...(batchRes.configLock?.disabledUserBuffsKo ?? []),
        ]),
      );
      const mergedLock: VerificationCertificate['configLock'] = {
        ...optResult.configLock,
        disabledUserBuffsKo: mergedDisabledBuffs,
      };
      const certificate = buildVerificationCertificate(mergedLock, pobFloorEval, {
        budgetTier: cand.budgetTier,
        antiMetaBlockedKo: cand.antiMetaBlockedKo,
      });

      verified.push({
        candidate: cand,
        pobStats: row.stats,
        pobFloorEval,
        certificate,
        unbuffedRatioPct:
          typeof row.unbuffedRatioPct === 'number' && Number.isFinite(row.unbuffedRatioPct)
            ? row.unbuffedRatioPct
            : null,
      });
    }

    // Account explicitly for any submitted candidates omitted due to Lua budgetMs timeout.
    const missingFromBatch = batchInputs.filter((inp) => !seenIds.has(inp.id));
    if (missingFromBatch.length > 0) {
      rejectedCount += missingFromBatch.length;
      rejectedBottlenecks.add(
        `PoB2 정밀 검증 시간 예산 초과로 후보 ${missingFromBatch.length}건이 미검증 처리되었습니다.`,
      );
    }

    return {
      verified,
      rejectedCount,
      rejectedBottlenecksKo: [...rejectedBottlenecks],
      baseUnbuffedRatioPct: batchRes.baseUnbuffedRatioPct ?? null,
      timedOut: Boolean(batchRes.timedOut || missingFromBatch.length > 0),
      evals: batchRes.evals ?? 0,
      ms: batchRes.ms ?? 0,
    };
  });
}

/**
 * Runs the embedded PoB2 LuaJIT 2-way unique × keystone synergy scan using live market prices
 * and popular unique taboo list.
 */
export async function runPob2UniqueSynergyScan(
  withBuild: <T>(job: (call: Pob2CallFn) => Promise<T>) => Promise<T>,
  market: UniqueMarketSnapshot | null,
  opts: {
    objective?: OptimizerObjective;
    bossPreset?: 'Pinnacle' | 'Boss' | BossBaselinePresetId;
    maxBudgetEx?: number;
    slots?: GearSlotId[];
    divineExRate?: number;
    includeUnknownPrice?: boolean;
    runAntiMeta?: boolean;
    budgetMs?: number;
  } = {},
): Promise<PobUniqueSynergyScanResult> {
  const divine = opts.divineExRate ?? market?.divineExRate ?? 110;
  const pobSlots = opts.slots?.map((s) => GEAR_SLOT_TO_POB_SLOT[s]).filter(Boolean);
  const priceMapEx = market?.priceExByName ?? {};
  const tabooUniques = opts.runAntiMeta !== false ? (market?.popularUniqueNames ?? []) : [];

  return withBuild((call) =>
    call<PobUniqueSynergyScanResult>('scanUniqueSynergies', {
      objective: opts.objective ?? 'balanced',
      ...(opts.bossPreset ? { bossPreset: opts.bossPreset } : {}),
      ...(opts.maxBudgetEx !== undefined ? { maxBudgetEx: opts.maxBudgetEx } : {}),
      ...(pobSlots && pobSlots.length > 0 ? { slots: pobSlots } : {}),
      priceMapEx,
      tabooUniques,
      budgetTiersEx: [0, 20, Math.round(divine), Math.round(divine * 5)],
      ...(opts.includeUnknownPrice !== undefined ? { includeUnknownPrice: opts.includeUnknownPrice } : {}),
      budgetMs: opts.budgetMs ?? 4000,
    }),
  );
}
