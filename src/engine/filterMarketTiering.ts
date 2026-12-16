/**
 * Live market-driven auto-tiering for PoE 2 1.0 filters.
 * Promotes/demotes priced currency and uniques by Ex/Div thresholds while
 * keeping unpriced items safely protected and returning an explicit before/after diff.
 */
import type { MarketRatesPayload } from '../types/poe2';
import type { UniqueMarketSnapshot } from '../services/marketRates';
import type { FilterDocumentAst } from './filterAst';

export type MarketFilterTier = 'S' | 'A' | 'B' | 'C';

export interface MarketTierThresholds {
  tierSEx: number;
  tierAEx: number;
  tierBEx: number;
}

export interface MarketTierDiffRow {
  nameEn: string;
  nameKo?: string;
  kind: 'currency' | 'unique';
  priceEx: number;
  beforeTier: MarketFilterTier | 'unassigned';
  afterTier: MarketFilterTier;
}

export interface MarketTieringResult {
  document: FilterDocumentAst;
  league: string;
  updatedAt: string;
  thresholds: MarketTierThresholds;
  changes: MarketTierDiffRow[];
  skippedUnpricedCount: number;
  unsupportedReasonKo?: string;
}

export function defaultMarketThresholds(divineExRate?: number | null): MarketTierThresholds {
  const divEx = divineExRate && divineExRate > 15 ? divineExRate : 80;
  return {
    tierSEx: Math.max(60, Math.round(divEx * 0.9)),
    tierAEx: 10,
    tierBEx: 0.5,
  };
}

/** Core floor currencies that must never be demoted into Tier C (which is Hide in semi-strict/strict/uber-strict). */
const CORE_FLOOR_CURRENCIES = new Set([
  'exalted orb',
  'chaos orb',
  'vaal orb',
  'orb of alchemy',
  'regal orb',
]);

export function classifyPriceTier(priceEx: number, thresholds: MarketTierThresholds): MarketFilterTier {
  if (priceEx >= thresholds.tierSEx) return 'S';
  if (priceEx >= thresholds.tierAEx) return 'A';
  if (priceEx >= thresholds.tierBEx) return 'B';
  return 'C';
}

const CURRENCY_RULE_IDS: Record<MarketFilterTier, string> = {
  S: 'currency-tier-s',
  A: 'currency-tier-a',
  B: 'currency-tier-b',
  C: 'currency-tier-c',
};

export function applyMarketTiering(
  doc: FilterDocumentAst,
  rates: MarketRatesPayload | null,
  uniqueSnapshot?: UniqueMarketSnapshot | null,
  customThresholds?: Partial<MarketTierThresholds>,
): MarketTieringResult {
  const divineItem = rates?.items.find((i) => /divine orb/i.test(i.nameEn ?? ''));
  const baseThresholds = defaultMarketThresholds(divineItem?.priceEx ?? null);
  const thresholds: MarketTierThresholds = {
    tierSEx: customThresholds?.tierSEx ?? baseThresholds.tierSEx,
    tierAEx: customThresholds?.tierAEx ?? baseThresholds.tierAEx,
    tierBEx: customThresholds?.tierBEx ?? baseThresholds.tierBEx,
  };

  if (!rates || rates.items.length === 0) {
    return {
      document: doc,
      league: rates?.league ?? 'Standard',
      updatedAt: rates?.updatedAt ?? '',
      thresholds,
      changes: [],
      skippedUnpricedCount: 0,
    };
  }

  const availableCurrencyTiers = new Set<MarketFilterTier>(
    (['S', 'A', 'B', 'C'] as const).filter((tier) => doc.rules.some((r) => r.id === CURRENCY_RULE_IDS[tier])),
  );
  const hasHighUniqueRule = doc.rules.some((r) => r.id === 'unique-high-value');
  if (availableCurrencyTiers.size === 0 && !hasHighUniqueRule) {
    return {
      document: doc,
      league: rates.league,
      updatedAt: rates.updatedAt,
      thresholds,
      changes: [],
      skippedUnpricedCount: 0,
      unsupportedReasonKo:
        '외부에서 불러온 필터에는 내장 화폐·고유 티어 규칙 ID가 없어 자동 티어링을 적용할 수 없습니다. 내장 프리셋(입문~초엄격)을 선택한 뒤 시세 티어링을 실행해 주세요.',
    };
  }

  // Index existing currency tier assignments
  const existingTier = new Map<string, MarketFilterTier>();
  for (const tier of ['S', 'A', 'B', 'C'] as const) {
    const rule = doc.rules.find((r) => r.id === CURRENCY_RULE_IDS[tier]);
    for (const base of rule?.conditions.baseTypes?.values ?? []) {
      existingTier.set(base.toLowerCase(), tier);
    }
  }

  const buckets: Record<MarketFilterTier, Set<string>> = {
    S: new Set(doc.rules.find((r) => r.id === CURRENCY_RULE_IDS.S)?.conditions.baseTypes?.values ?? []),
    A: new Set(doc.rules.find((r) => r.id === CURRENCY_RULE_IDS.A)?.conditions.baseTypes?.values ?? []),
    B: new Set(doc.rules.find((r) => r.id === CURRENCY_RULE_IDS.B)?.conditions.baseTypes?.values ?? []),
    C: new Set(doc.rules.find((r) => r.id === CURRENCY_RULE_IDS.C)?.conditions.baseTypes?.values ?? []),
  };

  const changes: MarketTierDiffRow[] = [];
  let skippedUnpricedCount = 0;

  if (availableCurrencyTiers.size > 0) {
    for (const item of rates.items) {
      const nameEn = item.nameEn?.trim();
      if (!nameEn) continue;
      if (!Number.isFinite(item.priceEx) || item.priceEx <= 0) {
        skippedUnpricedCount += 1;
        continue;
      }
      const prevTier = existingTier.get(nameEn.toLowerCase());
      // Only reassign currency items already tracked by currency rules or clearly currency/orb/shard/prism/bauble/scrap/whetstone/etcher
      const isCurrencyLike = Boolean(prevTier) || /\b(Orb|Mirror|Lock|Prism|Bauble|Scrap|Whetstone|Etcher|Shard|Scroll)\b/i.test(nameEn);
      if (!isCurrencyLike) continue;

      let nextTier = classifyPriceTier(item.priceEx, thresholds);
      const lowerName = nameEn.toLowerCase();
      if (nextTier === 'C' && (CORE_FLOOR_CURRENCIES.has(lowerName) || item.priceEx >= 1)) {
        nextTier = 'B';
      }
      if (
        lowerName === 'exalted orb' &&
        nextTier === 'B' &&
        availableCurrencyTiers.has('A') &&
        doc.rules.find((r) => r.id === CURRENCY_RULE_IDS.B)?.action === 'Hide'
      ) {
        nextTier = 'A';
      }
      if (!availableCurrencyTiers.has(nextTier)) continue;
      if (prevTier !== nextTier) {
        if (prevTier) {
          for (const existing of [...buckets[prevTier]]) {
            if (existing.toLowerCase() === nameEn.toLowerCase()) buckets[prevTier].delete(existing);
          }
        }
        buckets[nextTier].add(nameEn);
        changes.push({
          nameEn,
          nameKo: item.nameKo,
          kind: 'currency',
          priceEx: item.priceEx,
          beforeTier: prevTier ?? 'unassigned',
          afterTier: nextTier,
        });
      }
    }
  }

const KNOWN_UNIQUE_BASE_TYPES: Readonly<Record<string, string>> = {
  astramentis: 'Stellar Amulet',
  headhunter: 'Heavy Belt',
  ingenuity: 'Utility Belt',
  temporalis: 'Silk Robe',
  'dream fragments': 'Sapphire Ring',
  'against the darkness': 'Time-Lost Diamond',
  'controlled metamorphosis': 'Diamond',
  'prism of belief': 'Diamond',
  'from nothing': 'Diamond',
  'the adorned': 'Diamond',
  "olroth's resolve": 'Ultimate Life Flask',
  'melting maelstrom': 'Ultimate Mana Flask',
  'hand of wisdom and action': 'Furtive Wraps',
  'hands of wisdom and action': 'Furtive Wraps',
  'pillar of the caged god': 'Long Quarterstaff',
  'morior invictus': 'Grand Regalia',
  "mahuxotl's machination": 'Omen Crest Shield',
  widowhail: 'Crude Bow',
  andvarius: 'Gold Ring',
  "ventor's gamble": 'Gold Ring',
  'the everlasting gaze': 'Azure Amulet',
  "alpha's howl": 'Armoured Cap',
};

// Promote high-value unique base types from unique snapshot into `unique-high-value`
  const highUniqueRule = doc.rules.find((r) => r.id === 'unique-high-value');
  const nextHighUniqueBases = new Set(highUniqueRule?.conditions.baseTypes?.values ?? []);
  if (hasHighUniqueRule && uniqueSnapshot && uniqueSnapshot.priceExByName) {
    for (const [rawName, priceEx] of Object.entries(uniqueSnapshot.priceExByName)) {
      const baseType = KNOWN_UNIQUE_BASE_TYPES[rawName.trim().toLowerCase()];
      if (!Number.isFinite(priceEx) || priceEx <= 0) {
        skippedUnpricedCount += 1;
        continue;
      }
      if (!baseType) continue;
      if (priceEx >= thresholds.tierSEx) {
        const already = [...nextHighUniqueBases].some((b) => b.toLowerCase() === baseType.toLowerCase());
        if (!already) {
          nextHighUniqueBases.add(baseType);
          changes.push({
            nameEn: `${rawName} (${baseType})`,
            kind: 'unique',
            priceEx,
            beforeTier: 'B',
            afterTier: 'S',
          });
        }
      }
    }
  }

  const nextRules = doc.rules.map((rule) => {
    for (const tier of ['S', 'A', 'B', 'C'] as const) {
      if (rule.id === CURRENCY_RULE_IDS[tier]) {
        const values = [...buckets[tier]].sort();
        return {
          ...rule,
          // Never emit an enabled Hide/Show currency rule with an empty BaseType list
          // (otherwise `Hide Class == "Stackable Currency"` would hide every unlisted currency).
          enabled: values.length === 0 ? false : rule.enabled,
          conditions: {
            ...rule.conditions,
            baseTypes: { exact: true, values },
          },
        };
      }
    }
    if (rule.id === 'currency-tier-c-stack') {
      const values = [...buckets.C].sort();
      return {
        ...rule,
        enabled: values.length === 0 ? false : rule.enabled,
        conditions: {
          ...rule.conditions,
          baseTypes: { exact: true, values },
        },
      };
    }
    if (rule.id === 'unique-high-value') {
      const values = [...nextHighUniqueBases].sort();
      return {
        ...rule,
        enabled: values.length === 0 ? false : rule.enabled,
        conditions: {
          ...rule.conditions,
          baseTypes: { exact: true, values },
        },
      };
    }
    return rule;
  });

  return {
    document: {
      ...doc,
      updatedAt: new Date().toISOString(),
      rules: nextRules,
    },
    league: rates.league,
    updatedAt: rates.updatedAt,
    thresholds,
    changes: changes.sort((a, b) => b.priceEx - a.priceEx),
    skippedUnpricedCount,
  };
}
