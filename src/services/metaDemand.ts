import exchangeForgemarks from '../data/exchangeForgemarks.json';
import exchangeItems10 from '../data/exchangeItems10.json';
import guideGemNames from '../data/guideGemNames.json';
import launchUniqueNames from '../data/launchUniqueNames.json';
import type { MarketRateEntry, MarketRatesPayload } from '../types/poe2';
import type { UniqueMarketSnapshot } from './marketRates';

export type MetaDemandCategory =
  | 'unique'
  | 'lineage_gem'
  | 'soul_core'
  | 'rune'
  | 'fragment'
  | 'conquest'
  | 'currency';

export interface MetaDemandItem {
  id: string;
  nameKo: string;
  nameEn: string;
  category: MetaDemandCategory;
  categoryLabelKo: string;
  priceEx: number;
  change24h: number | null;
  volumeLevel: '높음' | '보통' | '낮음' | null;
  trend: number[];
  demandScore: number;
  demandSignal: '급등' | '강세' | '핵심' | '안정';
  archetypeTags: string[];
  isLiveQuote: boolean;
}

export interface MetaDemandSummary {
  league: string;
  source: string;
  isLive: boolean;
  updatedAt: string;
  divineExRate: number | null;
  items: MetaDemandItem[];
}

export const META_DEMAND_CATEGORY_LABELS: Record<MetaDemandCategory, string> = {
  unique: '고유 장비',
  lineage_gem: '혈통 보조 젬',
  soul_core: '영혼 핵 · 우상',
  rune: '룬',
  fragment: '징조 · 보스 입장권',
  conquest: '정복자 · 각인',
  currency: '핵심 화폐',
};

const uniqueKoByLower = new Map<string, string>(
  Object.entries(launchUniqueNames as Record<string, string>).map(([en, ko]) => [en.toLowerCase(), ko]),
);

const gemKoByLower = new Map<string, string>(
  Object.entries(guideGemNames as Record<string, string>).map(([en, ko]) => [en.toLowerCase(), ko]),
);

const exchangeByLower = new Map<string, { nameKo: string; nameEn: string; metaKey: string }>();
const lineageGemNamesLower = new Set<string>();
const soulCoreOrIdolNamesLower = new Set<string>();

for (const [metaKey, entry] of Object.entries(
  exchangeItems10 as Record<string, { nameEn: string; nameKo: string }>,
)) {
  const lower = entry.nameEn.toLowerCase();
  exchangeByLower.set(lower, { ...entry, metaKey });
  if (metaKey.includes('/Gem/SupportGem') || metaKey.includes('/Gems/SupportGem')) {
    lineageGemNamesLower.add(lower);
  }
  if (metaKey.includes('/SoulCores/')) {
    soulCoreOrIdolNamesLower.add(lower);
  }
}

const forgemarkByLower = new Map<string, { nameKo: string; nameEn: string }>();
for (const entry of Object.values(exchangeForgemarks as Record<string, { nameEn: string; nameKo: string }>)) {
  forgemarkByLower.set(entry.nameEn.toLowerCase(), entry);
}

const ARCHETYPE_TAGS_BY_NAME: ReadonlyArray<[RegExp, string[]]> = [
  [/astramentis/i, ['능력치 스태킹', '택티션', '전직 공용']],
  [/headhunter/i, ['고속 매핑', '투사체 · 공격']],
  [/prism of belief/i, ['+스킬 레벨', '엔드게임 주얼']],
  [/dream fragments/i, ['마나 스태킹', '주문 · 스톰위버']],
  [/atziri'?s disdain/i, ['ES+생명력 이중방어', '리치 · 소서리스']],
  [/black sun crest/i, ['능력치 % 증폭', '택티션']],
  [/titanrot/i, ['초고힘 스태킹', '워리어 · 택티션']],
  [/trenchtimbre/i, ['소환수 레벨', '바라쉬타 · 택티션']],
  [/amanamu'?s gaze/i, ['정신력→방어도·이속', '샤먼 토템']],
  [/ulaman'?s gaze/i, ['회피→명중률', '아마존 치명타']],
  [/tecrod'?s gaze/i, ['저생명력 34%', '리치 이속']],
  [/azcapa/i, ['정신력 +15', '아이템 희귀도']],
  [/citaqualotl/i, ['모든 원소 저항', '저항 보강']],
  [/atalui'?s bloodletting/i, ['생명력 소모 증폭', '혈통 젬']],
  [/varashta'?s blessing/i, ['주문 · 진 명령', '바라쉬타']],
  [/dialla'?s desire/i, ['젬 퀄리티·레벨', '혈통 젬']],
  [/rakiata'?s flow/i, ['저항 반전 관통', '원소 딜']],
  [/rigwald'?s ferocity/i, ['치명타 · 출혈', '근접 · 야수']],
  [/crimson iron/i, ['무기 각인', '물리 · 주문']],
  [/scarlet hide/i, ['방어구 각인', '방어도 · ES']],
  [/vermilion gold/i, ['장신구 각인', '저항 · 능력치']],
  [/komaki/i, ['카루이 혈흔', '화염 · 근접']],
  [/eldra/i, ['에조미어 혈흔', '방어 · 토템']],
  [/rithva/i, ['마라케스 혈흔', '투사체 · 회피']],
  [/sevira/i, ['흡혈귀 장신구', '생명력 · 카오스']],
  [/whittling|sinistral|dextral|sanctification/i, ['엔드게임 크래프팅', '고티어 저격']],
  [/breachstone|audience|simulacrum|reliquary/i, ['피나클 보스', '파밍 입장권']],
  [/haste|alacrity/i, ['공속 · 시속', '무기·장갑 제작']],
  [/divine orb|annulment|fracturing|hinekora|mirror/i, ['고티어 제작', '핵심 거래 화폐']],
];

function inferArchetypeTags(nameEn: string, category: MetaDemandCategory): string[] {
  for (const [re, tags] of ARCHETYPE_TAGS_BY_NAME) {
    if (re.test(nameEn)) return tags;
  }
  switch (category) {
    case 'unique':
      return ['코어 고유 장비', '빌드 키 아이템'];
    case 'lineage_gem':
      return ['1.0 혈통 보조 젬', '화력 증폭'];
    case 'soul_core':
      return ['소켓 · 우상 시너지', '스탯 변환'];
    case 'rune':
      return ['장비 룬 소켓', '저항 · 피해'];
    case 'fragment':
      return ['엔드게임 보스 · 징조', '파밍 수요'];
    case 'conquest':
      return ['정복자 각인 재련', '아이템 제작'];
    case 'currency':
      return ['거래 기준 화폐', '장비 제작'];
  }
}

function classifyCategory(
  nameEn: string,
  marketCategory?: MarketRateEntry['category'],
  isKnownUnique = false,
): MetaDemandCategory {
  const lower = nameEn.trim().toLowerCase();
  if (lineageGemNamesLower.has(lower)) return 'lineage_gem';
  if (isKnownUnique || uniqueKoByLower.has(lower) || marketCategory === 'unique') return 'unique';
  if (soulCoreOrIdolNamesLower.has(lower) || /\b(?:soul core|idol|gaze)\b/i.test(lower)) return 'soul_core';
  if (/\brune\b/i.test(lower)) return 'rune';
  if (forgemarkByLower.has(lower) || marketCategory === 'conquest' || /\b(?:bloodvial|crimson iron|scarlet hide|vermilion gold)\b/i.test(lower)) {
    return 'conquest';
  }
  if (
    marketCategory === 'omen_frag' ||
    /\b(?:omen|breachstone|simulacrum|audience|reliquary|splinter|fate)\b/i.test(lower)
  ) {
    return 'fragment';
  }
  if (marketCategory === 'essence_rune') return 'soul_core';
  return 'currency';
}

function resolveNameKo(nameEn: string, fallbackKo?: string): string {
  if (fallbackKo && /[가-힣]/.test(fallbackKo)) return fallbackKo;
  const lower = nameEn.trim().toLowerCase();
  return (
    uniqueKoByLower.get(lower) ??
    forgemarkByLower.get(lower)?.nameKo ??
    exchangeByLower.get(lower)?.nameKo ??
    gemKoByLower.get(lower) ??
    fallbackKo ??
    nameEn
  );
}

function computeDemandScore(
  priceEx: number,
  change24h: number | null,
  volumeLevel: '높음' | '보통' | '낮음' | null,
  category: MetaDemandCategory,
  isPopularUnique: boolean,
  listingCount: number | null,
): number {
  const priceScore = Math.log10(Math.max(1, priceEx) + 1) * 18;
  const surgeScore = change24h !== null ? Math.max(-10, Math.min(40, change24h * 1.8)) : 0;
  const volumeScore =
    volumeLevel === '높음' ? 12 : volumeLevel === '보통' ? 6 : volumeLevel === '낮음' ? 2 : 0;
  const categoryBoost =
    category === 'unique'
      ? 14
      : category === 'lineage_gem'
        ? 13
        : category === 'soul_core'
          ? 11
          : category === 'conquest'
            ? 10
            : category === 'fragment'
              ? 9
              : category === 'rune'
                ? 7
                : 4;
  const popularBoost = isPopularUnique ? 15 : 0;
  const listingBoost = listingCount !== null && listingCount > 0 ? Math.min(12, Math.log10(listingCount + 1) * 4) : 0;
  return Math.round((priceScore + surgeScore + volumeScore + categoryBoost + popularBoost + listingBoost) * 10) / 10;
}

function classifySignal(
  priceEx: number,
  change24h: number | null,
  isPopularUnique: boolean,
): MetaDemandItem['demandSignal'] {
  if (change24h !== null && change24h >= 10) return '급등';
  if ((change24h !== null && change24h >= 4) || (isPopularUnique && priceEx >= 100)) return '강세';
  if (priceEx >= 150) return '핵심';
  return '안정';
}

/**
 * Analyzes public economy marketRates (+ optional uniqueMarketSnapshot) to rank
 * 1.0 high-demand uniques, lineage support gems, soul cores, runes, and boss fragments.
 */
export function analyzeEconomyMetaDemand(
  marketRates: MarketRatesPayload,
  uniqueSnapshot?: UniqueMarketSnapshot | null,
  options: { limit?: number; categoryFilter?: MetaDemandCategory | 'all' } = {},
): MetaDemandSummary {
  const limit = Math.max(1, Math.min(50, options.limit ?? 20));
  const byLowerName = new Map<string, MetaDemandItem>();
  const isLive = Boolean(marketRates.isLive || uniqueSnapshot?.isLive);
  const divineExRate =
    uniqueSnapshot?.divineExRate ??
    marketRates.items.find((i) => i.id === 'divine')?.priceEx ??
    null;
  const popularSet = new Set((uniqueSnapshot?.popularUniqueNames ?? []).map((n) => n.toLowerCase()));

  const upsert = (
    nameEnRaw: string,
    raw: {
      id: string;
      nameKo?: string;
      priceEx: number;
      change24h?: number | null;
      volumeLevel?: '높음' | '보통' | '낮음' | null;
      trend?: number[];
      marketCategory?: MarketRateEntry['category'];
      isKnownUnique?: boolean;
      listingCount?: number | null;
    },
  ) => {
    const nameEn = nameEnRaw.trim();
    const key = nameEn.toLowerCase();
    if (!key || !Number.isFinite(raw.priceEx) || raw.priceEx <= 0) return;
    // Skip raw Exalted Orb self-quote (1 ex = 1 ex) so demand list surfaces meaningful items
    if (key === 'exalted orb') return;

    const category = classifyCategory(nameEn, raw.marketCategory, raw.isKnownUnique);
    const nameKo = resolveNameKo(nameEn, raw.nameKo);
    const change24h = raw.change24h !== undefined && raw.change24h !== null && Number.isFinite(raw.change24h)
      ? Math.round(raw.change24h * 10) / 10
      : null;
    const volumeLevel = raw.volumeLevel ?? null;
    const isPopular = popularSet.has(key);
    const listingCount = raw.listingCount ?? uniqueSnapshot?.listingCountByName?.[key] ?? null;
    const demandScore = computeDemandScore(raw.priceEx, change24h, volumeLevel, category, isPopular, listingCount);
    const demandSignal = classifySignal(raw.priceEx, change24h, isPopular);

    const existing = byLowerName.get(key);
    if (existing && existing.demandScore >= demandScore) return;

    byLowerName.set(key, {
      id: raw.id,
      nameKo,
      nameEn,
      category,
      categoryLabelKo: META_DEMAND_CATEGORY_LABELS[category],
      priceEx: Math.round(raw.priceEx * 10) / 10,
      change24h,
      volumeLevel,
      trend: Array.isArray(raw.trend) ? raw.trend : [],
      demandScore,
      demandSignal,
      archetypeTags: inferArchetypeTags(nameEn, category),
      isLiveQuote: isLive,
    });
  };

  for (const item of marketRates.items) {
    upsert(item.nameEn || item.nameKo, {
      id: item.id,
      nameKo: item.nameKo,
      priceEx: item.priceEx,
      change24h: item.change24h ?? null,
      volumeLevel: item.volumeLevel ?? null,
      trend: item.trend,
      marketCategory: item.category,
      isKnownUnique: item.category === 'unique',
    });
  }

  if (marketRates.craftPrices) {
    for (const [rawKey, priceEx] of Object.entries(marketRates.craftPrices)) {
      if (!Number.isFinite(priceEx) || priceEx <= 0) continue;
      // Only include meaningful items from craftPrices (skip sub-1ex shards unless curated)
      if (priceEx < 3 && !lineageGemNamesLower.has(rawKey.toLowerCase()) && !soulCoreOrIdolNamesLower.has(rawKey.toLowerCase())) {
        continue;
      }
      const exMeta = exchangeByLower.get(rawKey.toLowerCase());
      const displayEn = exMeta?.nameEn ?? rawKey;
      upsert(displayEn, {
        id: `craft-${rawKey.toLowerCase().replace(/\s+/g, '-')}`,
        nameKo: exMeta?.nameKo,
        priceEx,
      });
    }
  }

  if (uniqueSnapshot?.priceExByName) {
    for (const [lowerName, priceEx] of Object.entries(uniqueSnapshot.priceExByName)) {
      if (!Number.isFinite(priceEx) || priceEx < 5) continue;
      const listingCount = uniqueSnapshot.listingCountByName?.[lowerName] ?? null;
      const volumeLevel: MetaDemandItem['volumeLevel'] =
        listingCount !== null ? (listingCount >= 80 ? '높음' : listingCount >= 15 ? '보통' : '낮음') : null;
      upsert(lowerName, {
        id: `uniq-${lowerName.replace(/[^a-z0-9]+/g, '-')}`,
        priceEx,
        volumeLevel,
        marketCategory: 'unique',
        isKnownUnique: true,
        listingCount,
      });
    }
  }

  let items = [...byLowerName.values()];
  if (options.categoryFilter && options.categoryFilter !== 'all') {
    items = items.filter((item) => item.category === options.categoryFilter);
  }
  items.sort((a, b) => b.demandScore - a.demandScore || b.priceEx - a.priceEx || a.nameEn.localeCompare(b.nameEn));

  return {
    league: marketRates.league,
    source: marketRates.source,
    isLive,
    updatedAt: marketRates.updatedAt,
    divineExRate,
    items: items.slice(0, limit),
  };
}
