import { equipActiveSlot } from './activeGear';
import { calculatePob2Build } from './pob2Engine';
import { listingEquipText, prepareListingQuotes, type ListingCandidate } from './listingSearch';
import { gearSlotFromPobItemText, parsePobItemText, socketableNames } from './pobItemText';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { Pob2BuildState, Pob2CalculationRuntimeInfo, Pob2ScopedDpsScope } from '../types/pob2';

export type ShopWeaponRateScope = Extract<
  Pob2ScopedDpsScope,
  | 'verified_linked_primary_physical_rate'
  | 'verified_unlinked_primary_physical_rate'
  | 'verified_linked_primary_weapon_origin_rate'
  | 'verified_unlinked_primary_weapon_origin_rate'
>;

export interface ShopWeaponQuoteComparison {
  id: string;
  name: string;
  priceEx: number;
  observedAt: string;
  available: boolean;
  reason: string | null;
  scope: ShopWeaponRateScope | null;
  beforeRate: number | null;
  afterRate: number | null;
  deltaRate: number | null;
  deltaPct: number | null;
}

export interface ShopWeaponComparisonResult {
  dataVersion: '1_0';
  gameVersion: string | null;
  activeWeaponSet: 1 | 2 | 3;
  baselineScope: ShopWeaponRateScope | null;
  baselineRate: number | null;
  baselineReason: string | null;
  quotes: ShopWeaponQuoteComparison[];
}

export interface CompareShopWeaponsInput {
  bundle: LoadedPob2Bundle;
  state: Pob2BuildState;
  listings: readonly ListingCandidate[];
  league: string;
  budgetEx: number | null;
}

const VERIFIED_RATE_SCOPES = new Set<ShopWeaponRateScope>([
  'verified_linked_primary_physical_rate',
  'verified_unlinked_primary_physical_rate',
  'verified_linked_primary_weapon_origin_rate',
  'verified_unlinked_primary_weapon_origin_rate',
]);

function isLaunchState(state: Pick<Pob2BuildState, 'patchMode' | 'treeVersion'>): boolean {
  return state.patchMode === '1.0' || (state.patchMode === undefined && state.treeVersion === '1_0');
}

function isLaunchBundle(bundle: LoadedPob2Bundle): boolean {
  return bundle.tree.version === '1_0' && bundle.gems.version === '1_0' && bundle.socketables.version === '1_0';
}

function verifiedMetric(calculation: Pob2CalculationRuntimeInfo): {
  scope: ShopWeaponRateScope;
  value: number;
} | null {
  const metric = calculation.scopedDps;
  if (
    calculation.dataVersion !== '1_0' ||
    calculation.includesCharacterModifiers ||
    metric.wholeCharacter ||
    !VERIFIED_RATE_SCOPES.has(metric.scope as ShopWeaponRateScope) ||
    metric.value === null ||
    !Number.isFinite(metric.value)
  ) {
    return null;
  }
  return { scope: metric.scope as ShopWeaponRateScope, value: metric.value };
}

function localizeWeaponUnavailableReason(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes('weapon-only physical dps') || lower.includes('no verified skill-rate')) {
    return '현재 선택한 주력 스킬은 무기 물리 피해율 비교 지원 대상이 아닙니다 (주문/소환/미검증 스킬).';
  }
  if (lower.includes('both hands')) {
    return '현재 주력 스킬은 양손 무기가 필요합니다 (skill requires both hands).';
  }
  if (lower.includes('two-hand') || lower.includes('weapon class')) {
    return '현재 주력 스킬과 무기 종류가 맞지 않아 비교할 수 없습니다.';
  }
  if (lower.includes('outside verified 1.0 coverage')) {
    return '1.0 검증된 무기 물리 스킬 계산 범위 밖입니다.';
  }
  return raw;
}

function unavailableReason(calculation: Pob2CalculationRuntimeInfo): string {
  const raw = calculation.scopedDps.reason ?? calculation.limitations.at(-1);
  return raw ? localizeWeaponUnavailableReason(raw) : '검증된 주 무기 피해율을 계산할 수 없습니다.';
}

function quoteName(rawText: string): string {
  try {
    return parsePobItemText(rawText).name || '저장한 무기 매물';
  } catch {
    return '저장한 무기 매물';
  }
}

function unavailableQuote(
  listing: Pick<ListingCandidate, 'id' | 'rawText' | 'priceEx' | 'observedAt'>,
  reason: string,
): ShopWeaponQuoteComparison {
  return {
    id: listing.id,
    name: quoteName(listing.rawText),
    priceEx: listing.priceEx,
    observedAt: listing.observedAt,
    available: false,
    reason,
    scope: null,
    beforeRate: null,
    afterRate: null,
    deltaRate: null,
    deltaPct: null,
  };
}

/**
 * Compares saved main-hand quotes using only the pinned PoE 2 1.0 primary weapon-rate model.
 * A quote is never compared across metric scopes and no whole-character DPS/EHP estimate is read.
 */
export async function compareShopWeapons({
  bundle,
  state,
  listings,
  league,
  budgetEx,
}: CompareShopWeaponsInput): Promise<ShopWeaponComparisonResult | null> {
  const weaponQuotes = listings.filter((listing) => listing.slotId === 'weapon' && listing.league === league);
  if (!isLaunchState(state) || !isLaunchBundle(bundle) || weaponQuotes.length === 0) return null;

  const baselineCalculation = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state).calculation;
  const baseline = verifiedMetric(baselineCalculation);
  const baselineReason = baseline ? null : unavailableReason(baselineCalculation);
  const prepared = await prepareListingQuotes(weaponQuotes, bundle);
  const preparedById = new Map(prepared.listings.map((listing) => [listing.id, listing]));
  const excludedById = new Map(prepared.excluded.map((entry) => [entry.id, entry.reason]));
  const names = socketableNames(bundle.socketables);

  const quotes = weaponQuotes.map((listing): ShopWeaponQuoteComparison => {
    if (budgetEx !== null && (!Number.isFinite(budgetEx) || budgetEx < 0)) {
      return unavailableQuote(listing, '예산 값이 올바르지 않습니다.');
    }
    if (budgetEx !== null && listing.priceEx > budgetEx) {
      return unavailableQuote(listing, `예산 ${budgetEx.toLocaleString()} Ex를 초과합니다.`);
    }
    if (!baseline) return unavailableQuote(listing, `현재 무기 기준 사용 불가: ${baselineReason}`);

    const normalized = preparedById.get(listing.id);
    if (!normalized) {
      return unavailableQuote(listing, excludedById.get(listing.id) ?? '매물 원문을 정확히 해석할 수 없습니다.');
    }

    try {
      const equipText = listingEquipText(normalized);
      const item = gearSlotFromPobItemText('weapon', equipText, names, {
        releaseWeaponClasses: bundle.gems.releaseWeaponClasses,
      });
      const nextState = equipActiveSlot(state, 'weapon', item);
      const nextCalculation = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, nextState).calculation;
      const next = verifiedMetric(nextCalculation);
      if (!next) return unavailableQuote(listing, unavailableReason(nextCalculation));
      if (next.scope !== baseline.scope) {
        return unavailableQuote(listing, '현재 무기와 매물의 검증 범위가 달라 직접 비교할 수 없습니다.');
      }

      const deltaRate = next.value - baseline.value;
      return {
        id: listing.id,
        name: quoteName(listing.rawText),
        priceEx: listing.priceEx,
        observedAt: listing.observedAt,
        available: true,
        reason: null,
        scope: baseline.scope,
        beforeRate: baseline.value,
        afterRate: next.value,
        deltaRate,
        deltaPct: baseline.value === 0 ? null : (deltaRate / baseline.value) * 100,
      };
    } catch (error) {
      return unavailableQuote(listing, error instanceof Error ? error.message : '매물 비교 중 오류가 발생했습니다.');
    }
  });

  return {
    dataVersion: '1_0',
    gameVersion: baselineCalculation.gameVersion,
    activeWeaponSet: baselineCalculation.context.activeWeaponSet,
    baselineScope: baseline?.scope ?? null,
    baselineRate: baseline?.value ?? null,
    baselineReason,
    quotes,
  };
}
