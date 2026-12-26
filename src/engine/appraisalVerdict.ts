import type { EquipmentEligibilityStatus } from './listingVerification';
import type { Trade2PriceBandSummary } from './trade2ItemToPob';
import type { GearSlotId } from '../types/pob2';
import { fmtSigned } from '../views/build/pobFormat';

export type AppraisalVerdictId = 'equip_upgrade' | 'sell_recommended' | 'reforge_candidate' | 'pending_price';
export type DumpLootTierId = 'divine' | 'high' | 'mid' | 'vendor';

export interface AppraisalBuildDelta {
  source: 'pob2' | 'ts_fallback';
  slotId: GearSlotId;
  dpsDeltaPct: number;
  ehpDeltaPct: number;
  eleResDeltaPct: number;
  chaosResDeltaPct: number;
  attrDelta: number;
  spiritDelta: number;
  eligibilityStatus: EquipmentEligibilityStatus;
  eligibilityReasonKo: string;
  error?: string;
}

export interface AppraisalVerdict {
  verdict: AppraisalVerdictId;
  badgeLabelKo: string;
  tagClass: 'tag-jade' | 'tag-gold' | 'tag-quiet';
  recommendedSaleEx: number | null;
  summaryKo: string;
}

export interface DumpTabQueueItem {
  id: string;
  name: string;
  baseType: string;
  slotId: GearSlotId;
  rawText: string;
  estimatedEx: number | null;
  tier: DumpLootTierId;
  verdict: AppraisalVerdictId;
  dpsDeltaPct: number | null;
  ehpDeltaPct: number | null;
  appraisedAt: string;
}

export const DUMP_TIER_LABELS: Record<DumpLootTierId, { labelKo: string; tagClass: string }> = {
  divine: { labelKo: '신성급', tagClass: 'tag-gold' },
  high: { labelKo: '고가', tagClass: 'tag-jade' },
  mid: { labelKo: '중가', tagClass: 'tag-quiet' },
  vendor: { labelKo: '상점행', tagClass: 'tag-crimson' },
};

export function classifyDumpTier(estimatedEx: number | null, divineExRate?: number | null): DumpLootTierId {
  if (estimatedEx === null || !Number.isFinite(estimatedEx) || estimatedEx < 5) return 'vendor';
  const divineThreshold = divineExRate && divineExRate > 20 ? Math.max(60, Math.round(divineExRate * 0.8)) : 80;
  if (estimatedEx >= divineThreshold) return 'divine';
  if (estimatedEx >= 20) return 'high';
  return 'mid';
}

export function classifyAppraisalVerdict(input: {
  dpsDeltaPct: number | null;
  ehpDeltaPct: number | null;
  priceBand: Trade2PriceBandSummary | null;
  uniqueRefEx?: number | null;
  reforgeEligible?: boolean;
  eligibilityStatus?: EquipmentEligibilityStatus;
}): AppraisalVerdict {
  const dps = input.dpsDeltaPct ?? 0;
  const ehp = input.ehpDeltaPct ?? 0;
  const isUpgrade =
    input.eligibilityStatus !== 'violated' &&
    input.dpsDeltaPct !== null &&
    input.ehpDeltaPct !== null &&
    ((dps >= 2 && ehp >= -5) || (ehp >= 3 && dps >= -3) || (dps >= -5 && ehp >= -5 && dps + ehp >= 4));

  const reliableBand = input.priceBand?.confidence === 'withheld' ? null : input.priceBand;
  const marketRef = reliableBand?.p25Ex ?? reliableBand?.medianEx ?? input.uniqueRefEx ?? null;
  const recommendedSaleEx =
    reliableBand?.p25Ex ??
    (reliableBand?.medianEx ? Math.round(reliableBand.medianEx * 0.9 * 10) / 10 : input.uniqueRefEx ?? null);

  if (isUpgrade) {
    return {
      verdict: 'equip_upgrade',
      badgeLabelKo: '자가 장착 업그레이드',
      tagClass: 'tag-jade',
      recommendedSaleEx,
      summaryKo: `현재 장착 대비 DPS ${fmtSigned(dps)}% · EHP ${fmtSigned(ehp)}% 향상`,
    };
  }

  if (marketRef !== null && marketRef >= 5) {
    return {
      verdict: 'sell_recommended',
      badgeLabelKo: '판매 추천가',
      tagClass: 'tag-gold',
      recommendedSaleEx,
      summaryKo: `유사 매물 기준 ${recommendedSaleEx?.toLocaleString() ?? marketRef.toLocaleString()} 엑잘대 판매 권장`,
    };
  }

  if (input.priceBand?.confidence === 'withheld' && marketRef === null) {
    return {
      verdict: 'pending_price',
      badgeLabelKo: '시세 직접 확인 필요',
      tagClass: 'tag-gold',
      recommendedSaleEx: null,
      summaryKo:
        '유사 매물이 부족하거나 가격 편차가 커 자동 시세를 보류했습니다. 재련·분해 전에 [공홈 검색 열기]로 직접 시세를 확인하세요.',
    };
  }

  if (input.priceBand === null && (input.uniqueRefEx ?? null) === null) {
    return {
      verdict: 'pending_price',
      badgeLabelKo: '시세 확인 필요',
      tagClass: 'tag-gold',
      recommendedSaleEx: null,
      summaryKo:
        '아직 거래소 시세를 조회하지 않았습니다. [실시간 시세 검색] 또는 [공홈 검색 열기]로 시세를 먼저 확인하세요.',
    };
  }

  return {
    verdict: 'reforge_candidate',
    badgeLabelKo: '재련 후보',
    tagClass: 'tag-quiet',
    recommendedSaleEx,
    summaryKo: input.reforgeEligible
      ? '장착 업그레이드 폭이 작아 재련(3:1 / 각인) 후보로 적합합니다.'
      : '거래 가치가 낮아 재련·분해 후보입니다.',
  };
}

export function sortDumpTabQueue(items: readonly DumpTabQueueItem[]): DumpTabQueueItem[] {
  return [...items].sort((a, b) => {
    const valDiff = (b.estimatedEx ?? -1) - (a.estimatedEx ?? -1);
    if (valDiff !== 0) return valDiff;
    return b.appraisedAt.localeCompare(a.appraisedAt);
  });
}

export function summarizeDumpTabQueue(
  items: readonly DumpTabQueueItem[],
  divineExRate?: number | null,
): {
  count: number;
  totalEx: number;
  totalDiv: number | null;
  byTier: Record<DumpLootTierId, number>;
} {
  let totalEx = 0;
  const byTier: Record<DumpLootTierId, number> = { divine: 0, high: 0, mid: 0, vendor: 0 };
  for (const item of items) {
    if (item.estimatedEx !== null && Number.isFinite(item.estimatedEx) && item.estimatedEx > 0) {
      totalEx += item.estimatedEx;
    }
    byTier[item.tier] += 1;
  }
  totalEx = Math.round(totalEx * 10) / 10;
  const totalDiv =
    divineExRate && Number.isFinite(divineExRate) && divineExRate > 0
      ? Math.round((totalEx / divineExRate) * 100) / 100
      : null;
  return { count: items.length, totalEx, totalDiv, byTier };
}
