import { selectedFullDps } from './pobIntegrity';
import { activeGearSet } from './activeGear';
import { listingOperations } from '../ai/listingOperations';
import { applyProposalOperationsToClone } from '../ai/proposalEngine';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { Pob2BuildState } from '../types/pob2';
import type { PobNotCountedLine, PobOutputs } from '../types/pobPrecise';
import {
  listingEquipText,
  type ListingBuild,
  type ListingCandidate,
  type ListingMetrics,
  type ListingSearchOptions,
} from './listingSearch';
import { GEAR_SLOT_TO_POB_SLOT, type Pob2CallFn } from './pob2SynergyBridge';

export type FrozenPobBuildRunner = <T>(
  state: Pob2BuildState,
  job: (call: Pob2CallFn) => Promise<T>,
) => Promise<T>;

export interface ListingVerificationResult {
  baseline: ListingMetrics;
  top: ListingBuild[];
  verified: number;
  attempted: number;
  rejected: Array<{ index: number; reason: string }>;
  warnings?: string[];
}

export type EquipmentEligibilityStatus = 'satisfied' | 'violated' | 'unknown';
export type EquipmentEligibilityTransition =
  | 'satisfied'
  | 'existing_violation'
  | 'worsened_violation'
  | 'recovered'
  | 'new_violation'
  | 'unknown';

export interface EquipmentEligibilityCheck {
  id: 'level' | 'strength' | 'dexterity' | 'intelligence' | 'fire_resistance'
    | 'cold_resistance' | 'lightning_resistance' | 'chaos_resistance' | 'free_spirit';
  labelKo: string;
  status: EquipmentEligibilityStatus;
  transition: EquipmentEligibilityTransition;
  before: number | null;
  after: number | null;
  requiredBefore: number;
  requiredAfter: number;
  reasonKo: string;
}

export interface EquipmentEligibilityResult {
  status: EquipmentEligibilityStatus;
  recommendationAllowed: boolean;
  checks: EquipmentEligibilityCheck[];
}

export interface EquipmentEligibilityPolicy {
  level: number;
  itemRequirements?: ReadonlyArray<{ level?: number; str?: number; dex?: number; int?: number }>;
  minEleResPct?: number;
  minChaosResPct?: number;
  requireSpiritNonNegative?: boolean;
}

interface PreparedBuild {
  index: number;
  build: ListingBuild;
  costEx: number;
  state: Pob2BuildState;
  selected: Array<{ slot: string; raw: string }>;
}

interface EngineItemDescription {
  ok: boolean;
  error?: string;
  raw: string;
  name: string;
  baseId: string;
  quality: number;
  itemLevel: number;
  unsupportedCount: number;
  validSlots: string[];
  requirements: { level?: number; str?: number; dex?: number; int?: number };
  slot?: string;
}

const MAX_POB_ITEM_BYTES = 65_536;
const MAX_PRECISE_CANDIDATES = 6;

/**
 * Builds a balanced shortlist within MAX_PRECISE_CANDIDATES for incomplete (1.0) builds where
 * fast TS DPS is unavailable. Filters out excluded listings and empty baseline (which
 * verifyListingShortlist evaluates automatically), then interleaves partial raw-stat combos,
 * affordable single-item upgrades, and original solver picks so none starve the others.
 */
export function buildIncompleteBuildShortlist(params: {
  preparedListings: ReadonlyArray<ListingCandidate>;
  partialCombinations: ReadonlyArray<{ picks: ListingBuild['picks']; costEx: number }>;
  originalShortlist: ReadonlyArray<ListingBuild>;
  baseline: ListingMetrics;
  budgetEx: number;
  limit?: number;
}): ListingBuild[] {
  const {
    preparedListings,
    partialCombinations,
    originalShortlist,
    baseline,
    budgetEx,
    limit = MAX_PRECISE_CANDIDATES,
  } = params;
  const preparedIds = new Set(preparedListings.map((item) => item.id));
  const seenKeys = new Set<string>();
  const seeded: ListingBuild[] = [];

  const pushCandidate = (picks: ListingBuild['picks'], costEx: number): boolean => {
    if (seeded.length >= limit || picks.length === 0 || costEx > budgetEx) return false;
    if (!picks.every((p) => preparedIds.has(p.listingId))) return false;
    const key = picks.map((p) => `${p.slotId}:${p.listingId}`).sort().join('|');
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    seeded.push({ picks, costEx, metrics: baseline });
    return true;
  };

  const partialQueue = partialCombinations
    .filter((combo) => combo.picks.length > 0 && combo.costEx <= budgetEx && combo.picks.every((p) => preparedIds.has(p.listingId)))
    .map((combo) => ({ picks: combo.picks, costEx: combo.costEx }));
  const singleQueue = preparedListings
    .filter((item) => item.priceEx <= budgetEx)
    .map((item) => ({ picks: [{ slotId: item.slotId, listingId: item.id }], costEx: item.priceEx }));
  const originalQueue = originalShortlist
    .filter((entry) => entry.picks.length > 0 && entry.costEx <= budgetEx && entry.picks.every((p) => preparedIds.has(p.listingId)))
    .map((entry) => ({ picks: entry.picks, costEx: entry.costEx }));

  const queues = [partialQueue, singleQueue, originalQueue];
  const cursors = [0, 0, 0];
  while (seeded.length < limit) {
    let progressed = false;
    for (let qIdx = 0; qIdx < queues.length && seeded.length < limit; qIdx += 1) {
      const queue = queues[qIdx];
      while (cursors[qIdx] < queue.length) {
        const next = queue[cursors[qIdx]++];
        if (pushCandidate(next.picks, next.costEx)) {
          progressed = true;
          break;
        }
      }
    }
    if (!progressed) break;
  }

  return seeded;
}

function verificationError(detail: string): Error {
  return new Error(`거래 후보를 PoB2로 검증할 수 없습니다: ${detail}`);
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw verificationError('검증이 취소되었습니다.');
}

function finiteNonNegative(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function numeric(map: Record<string, unknown>, key: string): number | null {
  const value = map[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function maxRequirement(
  requirements: EquipmentEligibilityPolicy['itemRequirements'],
  key: 'level' | 'str' | 'dex' | 'int',
): number {
  return Math.max(0, ...(requirements ?? []).map((row) => row[key] ?? 0));
}

function eligibilityCheck(
  id: EquipmentEligibilityCheck['id'], labelKo: string,
  before: number | null, after: number | null,
  requiredBefore: number, requiredAfter = requiredBefore,
): EquipmentEligibilityCheck {
  if (after === null) {
    return {
      id, labelKo, status: 'unknown', transition: 'unknown', before, after,
      requiredBefore, requiredAfter,
      reasonKo: `${labelKo} 장착 후 값을 확인할 수 없습니다.`,
    };
  }
  const afterDeficit = Math.max(0, requiredAfter - after);
  const beforeDeficit = before === null ? null : Math.max(0, requiredBefore - before);
  const status: EquipmentEligibilityStatus = afterDeficit > 0 ? 'violated' : 'satisfied';
  let transition: EquipmentEligibilityTransition;
  if (beforeDeficit === null) transition = afterDeficit > 0 ? 'new_violation' : 'satisfied';
  else if (beforeDeficit > 0 && afterDeficit === 0) transition = 'recovered';
  else if (beforeDeficit === 0 && afterDeficit > 0) transition = 'new_violation';
  else if (beforeDeficit > 0 && afterDeficit > beforeDeficit + 1e-9) transition = 'worsened_violation';
  else if (afterDeficit > 0) transition = 'existing_violation';
  else transition = 'satisfied';

  const reasonKo = transition === 'recovered'
    ? `${labelKo} 부족이 회복됩니다 (${before} → ${after}, 요구 ${requiredAfter}).`
    : transition === 'worsened_violation'
      ? `${labelKo} 요구치 부족이 ${beforeDeficit}에서 ${afterDeficit}(으)로 커집니다.`
      : transition === 'new_violation'
        ? `${labelKo} 새 위반입니다 (장착 후 ${after}, 요구 ${requiredAfter}).`
        : transition === 'existing_violation'
          ? `${labelKo} 기존 위반이 남습니다 (장착 후 ${after}, 요구 ${requiredAfter}).`
          : `${labelKo} 충족 (${after} / ${requiredAfter}).`;
  return { id, labelKo, status, transition, before, after, requiredBefore, requiredAfter, reasonKo };
}

/**
 * One authoritative tri-state fit decision for precise equipment evaluation.
 * Missing post-reservation spirit or attributes stay unknown; total spirit is
 * intentionally never substituted for `SpiritUnreserved`.
 */
export function evaluateEquipmentEligibility(
  baseline: PobOutputs,
  candidate: PobOutputs,
  policy: EquipmentEligibilityPolicy,
): EquipmentEligibilityResult {
  return evaluateEquipmentEligibilityRecords(baseline.player, candidate.player, policy);
}

export function evaluateEquipmentEligibilityRecords(
  beforePlayer: Record<string, unknown>,
  afterPlayer: Record<string, unknown>,
  policy: EquipmentEligibilityPolicy,
): EquipmentEligibilityResult {
  const checks: EquipmentEligibilityCheck[] = [];
  const itemLevel = maxRequirement(policy.itemRequirements, 'level');
  checks.push(eligibilityCheck('level', '레벨', policy.level, policy.level, 0, itemLevel));

  for (const [id, label, actual, required, itemKey] of [
    ['strength', '힘', 'Str', 'ReqStr', 'str'],
    ['dexterity', '민첩', 'Dex', 'ReqDex', 'dex'],
    ['intelligence', '지능', 'Int', 'ReqInt', 'int'],
  ] as const) {
    const beforeRequired = numeric(beforePlayer, required) ?? 0;
    const afterRequired = Math.max(numeric(afterPlayer, required) ?? 0, maxRequirement(policy.itemRequirements, itemKey));
    checks.push(eligibilityCheck(
      id, label, numeric(beforePlayer, actual), numeric(afterPlayer, actual), beforeRequired, afterRequired,
    ));
  }

  if (policy.minEleResPct !== undefined) {
    for (const [id, label, key] of [
      ['fire_resistance', '화염 저항', 'FireResist'],
      ['cold_resistance', '냉기 저항', 'ColdResist'],
      ['lightning_resistance', '번개 저항', 'LightningResist'],
    ] as const) {
      checks.push(eligibilityCheck(
        id, label, numeric(beforePlayer, key), numeric(afterPlayer, key), policy.minEleResPct,
      ));
    }
  }
  if (policy.minChaosResPct !== undefined) {
    checks.push(eligibilityCheck(
      'chaos_resistance', '카오스 저항', numeric(beforePlayer, 'ChaosResist'),
      numeric(afterPlayer, 'ChaosResist'), policy.minChaosResPct,
    ));
  }
  if (policy.requireSpiritNonNegative) {
    checks.push(eligibilityCheck(
      'free_spirit', '예약 후 남은 정신력', numeric(beforePlayer, 'SpiritUnreserved'),
      numeric(afterPlayer, 'SpiritUnreserved'), 0,
    ));
  }

  const status: EquipmentEligibilityStatus = checks.some((row) => row.status === 'violated')
    ? 'violated'
    : checks.some((row) => row.status === 'unknown') ? 'unknown' : 'satisfied';
  return { status, recommendationAllowed: status === 'satisfied', checks };
}

function metricsFromOutputs(outputs: PobOutputs): ListingMetrics | null {
  const actor = outputs.mainSkill.isMinion && outputs.minion ? outputs.minion : outputs.player;
  const fullDps = selectedFullDps(outputs);
  const combinedDps = numeric(actor, 'CombinedDPS');
  const totalDps = numeric(actor, 'TotalDPS');
  const dps = typeof fullDps === 'number' && Number.isFinite(fullDps) && fullDps >= 0
    ? fullDps
    : combinedDps !== null && combinedDps > 0
      ? combinedDps
      : totalDps;
  const ehp = numeric(outputs.player, 'TotalEHP');
  const fire = numeric(outputs.player, 'FireResist');
  const cold = numeric(outputs.player, 'ColdResist');
  const lightning = numeric(outputs.player, 'LightningResist');
  if (dps === null || !finiteNonNegative(dps) || ehp === null || !finiteNonNegative(ehp)
    || fire === null || cold === null || lightning === null) return null;
  return { dps, ehp, eleResPct: Math.min(fire, cold, lightning) };
}

function lineKey(line: PobNotCountedLine): string {
  return [line.source, line.slot ?? '', line.itemName ?? '', line.line].join('\u0000');
}

const FATAL_POB_WARNING = /malformed|could not load|unknown tree|invalid/i;

function outputProblems(outputs: PobOutputs, baseline: PobOutputs): { fatal: string[]; warnings: string[] } {
  const baselineWarnings = new Set(baseline.warnings);
  const baselineNotCounted = new Set(baseline.notCounted.map(lineKey));
  const warnings = outputs.warnings.filter((warning) => !baselineWarnings.has(warning));
  const notCounted = outputs.notCounted.filter((line) => !baselineNotCounted.has(lineKey(line)));
  const fatal = warnings.filter((w) => FATAL_POB_WARNING.test(w)).map((w) => `PoB2 경고: ${w}`);
  const nonFatal = [
    ...warnings.filter((w) => !FATAL_POB_WARNING.test(w)).map((w) => `PoB2 경고: ${w}`),
    ...notCounted.map((line) => `PoB2 미적용 줄(${line.slot ?? line.source}): ${line.line}`),
  ];
  return { fatal, warnings: nonFatal };
}

function pobSlot(slotId: ListingBuild['picks'][number]['slotId'], state: Pob2BuildState): string {
  if (slotId === 'weapon' || slotId === 'offhand') {
    return GEAR_SLOT_TO_POB_SLOT[slotId] + ['', ' Swap', ' Set 3'][activeGearSet(state) - 1];
  }
  return GEAR_SLOT_TO_POB_SLOT[slotId];
}

function prepareBuild(
  build: ListingBuild,
  index: number,
  listings: readonly ListingCandidate[],
  listingsById: ReadonlyMap<string, ListingCandidate>,
  bundle: LoadedPob2Bundle,
  base: Pob2BuildState,
  options: ListingSearchOptions,
): { prepared: PreparedBuild | null; reason?: string } {
  if (!Array.isArray(build.picks)) return { prepared: null, reason: `${index + 1}번 후보의 장착 목록이 없습니다.` };

  const seenListings = new Set<string>();
  const seenSlots = new Set<string>();
  const leagues = new Set<string>();
  let costEx = 0;
  for (const pick of build.picks) {
    if (seenListings.has(pick.listingId)) {
      return { prepared: null, reason: `${index + 1}번 후보가 매물 '${pick.listingId}'을 중복 장착합니다.` };
    }
    if (seenSlots.has(pick.slotId)) {
      return { prepared: null, reason: `${index + 1}번 후보가 '${pick.slotId}' 슬롯을 두 번 사용합니다.` };
    }
    seenListings.add(pick.listingId);
    seenSlots.add(pick.slotId);
    const listing = listingsById.get(pick.listingId);
    if (!listing) {
      return { prepared: null, reason: `${index + 1}번 후보의 매물 '${pick.listingId}'을 찾지 못했습니다.` };
    }
    if (!finiteNonNegative(listing.priceEx)) {
      return { prepared: null, reason: `매물 '${listing.id}'의 가격이 올바르지 않습니다.` };
    }
    if (new TextEncoder().encode(listing.rawText).byteLength > MAX_POB_ITEM_BYTES) {
      return { prepared: null, reason: `매물 '${listing.id}'의 아이템 원문이 너무 깁니다.` };
    }
    leagues.add(listing.league);
    costEx += listing.priceEx;
  }
  if (leagues.size > 1) {
    return { prepared: null, reason: `${index + 1}번 후보가 서로 다른 리그의 매물을 섞었습니다.` };
  }
  const budgetEpsilon = 1e-9 * Math.max(1, costEx, options.budgetEx);
  if (costEx > options.budgetEx + budgetEpsilon) {
    return { prepared: null, reason: `${index + 1}번 후보의 실제 호가 ${costEx} Ex가 예산을 초과합니다.` };
  }

  try {
    const operations = listingOperations(bundle, base, listings, build.picks);
    const projected = applyProposalOperationsToClone(bundle, base, operations);
    if (projected.warningsKo.length > 0) {
      return { prepared: null, reason: `${index + 1}번 후보 적용 실패: ${projected.warningsKo.join(' · ')}` };
    }
    if (operations.length > 0 && projected.changesKo.length !== operations.length) {
      return { prepared: null, reason: `${index + 1}번 후보의 일부 변경만 적용되었습니다.` };
    }
    return {
      prepared: {
        index,
        build,
        costEx: Math.round(costEx * 1_000_000) / 1_000_000,
        state: projected.nextState,
        selected: build.picks.map((pick) => ({
          slot: pobSlot(pick.slotId, base),
          raw: listingEquipText(listingsById.get(pick.listingId)!),
        })),
      },
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { prepared: null, reason: `${index + 1}번 후보 적용 실패: ${detail}` };
  }
}

function relativeGain(base: number, next: number): number {
  return base > 0 ? (next - base) / base : next > 0 ? 1 : 0;
}

function rankBuilds(builds: ListingBuild[], baseline: ListingMetrics, objective: ListingSearchOptions['objective']): void {
  const score = (build: ListingBuild): number => {
    if (objective === 'dps') return build.metrics.dps;
    if (objective === 'ehp') return build.metrics.ehp;
    return relativeGain(baseline.dps, build.metrics.dps) + relativeGain(baseline.ehp, build.metrics.ehp);
  };
  builds.sort((a, b) => {
    const byScore = score(b) - score(a);
    if (Math.abs(byScore) > 1e-12) return byScore;
    const secondary = objective === 'ehp'
      ? b.metrics.dps - a.metrics.dps
      : b.metrics.ehp - a.metrics.ehp;
    if (secondary !== 0) return secondary;
    if (a.metrics.eleResPct !== b.metrics.eleResPct) return b.metrics.eleResPct - a.metrics.eleResPct;
    if (a.costEx !== b.costEx) return a.costEx - b.costEx;
    const aKey = a.picks.map((pick) => `${pick.slotId}:${pick.listingId}`).join('|');
    const bKey = b.picks.map((pick) => `${pick.slotId}:${pick.listingId}`).join('|');
    return aKey.localeCompare(bKey);
  });
}

/** Re-evaluates the top solver combinations as complete immutable builds in pinned PoB2. */
export async function verifyListingShortlist(
  runWithFrozenBuild: FrozenPobBuildRunner,
  base: Pob2BuildState,
  bundle: LoadedPob2Bundle,
  listings: ListingCandidate[],
  top: ListingBuild[],
  options: ListingSearchOptions,
  signal?: AbortSignal,
): Promise<ListingVerificationResult> {
  throwIfAborted(signal);
  if (!finiteNonNegative(options.budgetEx)) throw verificationError('예산이 올바르지 않습니다.');
  if (options.minEleResPct !== undefined && !Number.isFinite(options.minEleResPct)) {
    throw verificationError('최소 원소 저항 기준이 올바르지 않습니다.');
  }
  if (options.minChaosResPct !== undefined && !Number.isFinite(options.minChaosResPct)) {
    throw verificationError('최소 카오스 저항 기준이 올바르지 않습니다.');
  }

  const listingsById = new Map<string, ListingCandidate>();
  for (const listing of listings) {
    if (!listing.id) throw verificationError('식별자가 없는 매물이 있습니다.');
    if (listingsById.has(listing.id)) throw verificationError(`매물 식별자 '${listing.id}'가 중복되었습니다.`);
    listingsById.set(listing.id, listing);
  }

  const shortlist = top.slice(0, MAX_PRECISE_CANDIDATES);
  const rejected: Array<{ index: number; reason: string }> = [];
  const prepared: PreparedBuild[] = [];
  shortlist.forEach((build, index) => {
    const result = prepareBuild(build, index, listings, listingsById, bundle, base, options);
    if (result.prepared) prepared.push(result.prepared);
    else if (result.reason) rejected.push({ index, reason: result.reason });
  });

  try {
    const baselineSnapshot = await runWithFrozenBuild(base, async (call) => ({
      outputs: await call<PobOutputs>('outputs'),
      equipped: await call<EngineItemDescription[]>('equippedItems'),
    }));
    throwIfAborted(signal);
    const baseline = metricsFromOutputs(baselineSnapshot.outputs);
    if (!baseline) throw verificationError('기준 빌드의 DPS, EHP 또는 원소 저항을 읽지 못했습니다.');

    const verified: ListingBuild[] = [];
    const collectedWarnings = new Set<string>();
    for (const candidate of prepared) {
      throwIfAborted(signal);
      try {
        const snapshot = await runWithFrozenBuild(candidate.state, async (call) => {
          const outputs = await call<PobOutputs>('outputs');
          const parsed: EngineItemDescription[] = [];
          for (const item of candidate.selected) {
            parsed.push(await call<EngineItemDescription>('parseItem', { raw: item.raw }));
          }
          const equipped = await call<EngineItemDescription[]>('equippedItems');
          return { outputs, parsed, equipped };
        });
        throwIfAborted(signal);
        const problems = outputProblems(snapshot.outputs, baselineSnapshot.outputs);
        if (problems.fatal.length > 0) {
          rejected.push({ index: candidate.index, reason: `${candidate.index + 1}번 후보: ${problems.fatal[0]}` });
          continue;
        }
        const candidateWarnings = [...problems.warnings];
        let itemFailure: string | null = null;
        for (let itemIndex = 0; itemIndex < candidate.selected.length; itemIndex += 1) {
          const wanted = candidate.selected[itemIndex];
          const parsed = snapshot.parsed[itemIndex];
          if (!parsed?.ok) {
            itemFailure = `PoB2 아이템 해석 실패(${wanted.slot}): ${parsed?.error ?? '알 수 없는 오류'}`;
            break;
          }
          if (parsed.unsupportedCount > 0) {
            candidateWarnings.push(`${parsed.name}의 옵션 ${parsed.unsupportedCount}줄을 PoB2가 적용하지 못했습니다.`);
          }
          const baseSlot = wanted.slot.replace(/ Swap$| Set 3$/, '');
          if (!parsed.validSlots.includes(wanted.slot) && !parsed.validSlots.includes(baseSlot)) {
            itemFailure = `${parsed.name}은(는) ${wanted.slot} 슬롯과 호환되지 않습니다.`;
            break;
          }
          const equipped = snapshot.equipped.find((item) => item.slot === wanted.slot);
          if (!equipped || equipped.raw !== parsed.raw) {
            itemFailure = `${wanted.slot} 슬롯에 선택한 아이템의 정확한 품질과 옵션이 장착되지 않았습니다.`;
            break;
          }
        }
        if (!itemFailure) {
          const replacedSlots = new Set(candidate.selected.map((item) => item.slot));
          for (const before of baselineSnapshot.equipped) {
            if (!before.slot || replacedSlots.has(before.slot)) continue;
            const after = snapshot.equipped.find((item) => item.slot === before.slot);
            if (!after || after.raw !== before.raw) {
              itemFailure = `${before.slot} 슬롯의 기존 아이템이 후보 XML을 불러온 뒤 누락되거나 바뀌었습니다.`;
              break;
            }
          }
        }
        const eligibility = evaluateEquipmentEligibility(
          baselineSnapshot.outputs,
          snapshot.outputs,
          {
            level: candidate.state.level,
            itemRequirements: snapshot.parsed.map((item) => item.requirements),
            minEleResPct: options.minEleResPct,
            minChaosResPct: options.minChaosResPct,
            requireSpiritNonNegative: options.requireSpiritNonNegative,
          },
        );
        if (!itemFailure && !eligibility.recommendationAllowed) {
          itemFailure = eligibility.checks
            .filter((row) => row.status !== 'satisfied')
            .map((row) => row.reasonKo)
            .join(' · ');
        }
        if (itemFailure) {
          rejected.push({ index: candidate.index, reason: `${candidate.index + 1}번 후보: ${itemFailure}` });
          continue;
        }

        const metrics = metricsFromOutputs(snapshot.outputs);
        if (!metrics) {
          rejected.push({
            index: candidate.index,
            reason: `${candidate.index + 1}번 후보: ${candidateWarnings[0] ?? '계산 결과에 필수 지표가 없습니다.'}`,
          });
          continue;
        }
        if (options.minEleResPct !== undefined && metrics.eleResPct < options.minEleResPct) {
          rejected.push({
            index: candidate.index,
            reason: `${candidate.index + 1}번 후보의 최저 원소 저항 ${metrics.eleResPct}%가 기준 ${options.minEleResPct}%보다 낮습니다.`,
          });
          continue;
        }
        const uniqueCandidateWarnings = [...new Set(candidateWarnings)];
        for (const w of uniqueCandidateWarnings) collectedWarnings.add(w);
        verified.push({
          picks: candidate.build.picks.map((pick) => ({ ...pick })),
          costEx: candidate.costEx,
          metrics,
          ...(uniqueCandidateWarnings.length > 0 ? { warnings: uniqueCandidateWarnings } : {}),
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        rejected.push({
          index: candidate.index,
          reason: `${candidate.index + 1}번 후보: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }

    const baselineEligibility = evaluateEquipmentEligibility(
      baselineSnapshot.outputs,
      baselineSnapshot.outputs,
      {
        level: base.level,
        itemRequirements: baselineSnapshot.equipped.map((item) => item.requirements),
        minEleResPct: options.minEleResPct,
        minChaosResPct: options.minChaosResPct,
        requireSpiritNonNegative: options.requireSpiritNonNegative,
      },
    );
    const baselineMeetsFloor = baselineEligibility.recommendationAllowed;
    if (baselineMeetsFloor && !verified.some((build) => build.picks.length === 0)) {
      verified.push({ picks: [], costEx: 0, metrics: baseline });
    }

    rankBuilds(verified, baseline, options.objective);
    const verifiedCandidates = verified.filter((build) => build.picks.length > 0).length
      + (shortlist.some((build) => build.picks.length === 0) && baselineMeetsFloor ? 1 : 0);
    rejected.sort((a, b) => a.index - b.index || a.reason.localeCompare(b.reason));
    return {
      baseline,
      top: verified,
      verified: verifiedCandidates,
      attempted: shortlist.length,
      rejected,
      ...(collectedWarnings.size > 0 ? { warnings: [...collectedWarnings] } : {}),
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('거래 후보를 PoB2로 검증할 수 없습니다:')) throw error;
    throw verificationError(error instanceof Error ? error.message : String(error));
  }
}
