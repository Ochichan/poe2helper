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

function metricsFromOutputs(outputs: PobOutputs): ListingMetrics | null {
  const actor = outputs.mainSkill.isMinion && outputs.minion ? outputs.minion : outputs.player;
  const fullDps = outputs.fullDps?.combinedDPS;
  const combinedDps = numeric(actor, 'CombinedDPS');
  const totalDps = numeric(actor, 'TotalDPS');
  const dps = typeof fullDps === 'number' && Number.isFinite(fullDps) && fullDps > 0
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

function unmetRequirements(
  parsed: readonly EngineItemDescription[],
  outputs: PobOutputs,
  baseline: PobOutputs,
  level: number,
): string | null {
  const str = numeric(outputs.player, 'Str') ?? 0;
  const dex = numeric(outputs.player, 'Dex') ?? 0;
  const int = numeric(outputs.player, 'Int') ?? 0;
  for (const item of parsed) {
    const req = item.requirements ?? {};
    if ((req.level ?? 0) > level) return `${item.name}의 요구 레벨 ${req.level}을 충족하지 못합니다.`;
    if ((req.str ?? 0) > str) return `${item.name}의 힘 요구치 ${req.str}을 충족하지 못합니다.`;
    if ((req.dex ?? 0) > dex) return `${item.name}의 민첩 요구치 ${req.dex}을 충족하지 못합니다.`;
    if ((req.int ?? 0) > int) return `${item.name}의 지능 요구치 ${req.int}을 충족하지 못합니다.`;
  }
  for (const [attr, reqAttr, label] of [
    ['Str', 'ReqStr', '힘'], ['Dex', 'ReqDex', '민첩'], ['Int', 'ReqInt', '지능'],
  ] as const) {
    const beforeHave = numeric(baseline.player, attr);
    const beforeNeed = numeric(baseline.player, reqAttr);
    const afterHave = numeric(outputs.player, attr);
    const afterNeed = numeric(outputs.player, reqAttr);
    if (beforeHave === null || beforeNeed === null || afterHave === null || afterNeed === null) continue;
    const beforeDeficit = Math.max(0, beforeNeed - beforeHave);
    const afterDeficit = Math.max(0, afterNeed - afterHave);
    if (afterDeficit > beforeDeficit + 1e-9) {
      return `빌드의 ${label} 요구치 부족이 ${beforeDeficit}에서 ${afterDeficit}(으)로 커집니다.`;
    }
  }
  return null;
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
        itemFailure ??= unmetRequirements(
          snapshot.parsed,
          snapshot.outputs,
          baselineSnapshot.outputs,
          candidate.state.level,
        );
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

    const baselineMeetsFloor = options.minEleResPct === undefined || baseline.eleResPct >= options.minEleResPct;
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
