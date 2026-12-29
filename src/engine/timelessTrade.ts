import { buildTrade2BrowserUrl } from '../services/trade2Client';
import type {
  TimelessCatalog,
  TimelessFamily,
  TimelessLeader,
  TimelessTradeBatch,
  TimelessTradePlan,
  TimelessTradeRealm,
} from '../types/timeless';
import {
  TIMELESS_HATE_LEADERS,
  TIMELESS_HEROIC_LEADERS,
  isValidTimelessLeader,
  isValidTimelessSeed,
} from './timelessCatalog';
import { KNOWN_DESECRATED_OVERRIDES } from './timelessItemParser';

/** PoE 2 Trade2 hard limit on stat filters inside a single `count` group. */
export const TIMELESS_TRADE_MAX_FILTERS = 20;

/** Verified against `public/data/poe2-kakao-stats-ko-current.json` (`explicit.stat_3418580811|21..28`). */
export const TIMELESS_LEADER_TRADE_STAT_IDS: Readonly<Record<TimelessLeader, string>> = {
  Vorana: 'explicit.stat_3418580811|21',
  Medved: 'explicit.stat_3418580811|22',
  Olroth: 'explicit.stat_3418580811|23',
  Amanamu: 'explicit.stat_3418580811|24',
  Kulemak: 'explicit.stat_3418580811|25',
  Kurgal: 'explicit.stat_3418580811|26',
  Tecrod: 'explicit.stat_3418580811|27',
  Ulaman: 'explicit.stat_3418580811|28',
};

export interface BuildTimelessTradeBatchesOptions {
  family: TimelessFamily;
  /** Specific conqueror leader, or `null` to search across all leaders of the family. */
  leader: TimelessLeader | null;
  seeds: readonly number[];
  league: string;
  instantBuy?: boolean;
  realm?: TimelessTradeRealm;
  desecratedIds?: readonly string[];
  catalog?: TimelessCatalog | null;
}

export function timelessTradeBatchSize(family: TimelessFamily, leader: TimelessLeader | null): number {
  const leaderCount =
    leader && isValidTimelessLeader(family, leader)
      ? 1
      : family === 'heroic'
        ? TIMELESS_HEROIC_LEADERS.length
        : TIMELESS_HATE_LEADERS.length;
  return Math.max(1, Math.floor(TIMELESS_TRADE_MAX_FILTERS / leaderCount));
}

function statIdForLeader(leader: TimelessLeader, catalog?: TimelessCatalog | null): string {
  if (catalog) {
    for (const fam of ['heroic', 'hate'] as const) {
      const hit = catalog.families[fam].leaders.find((l) => l.nameEn === leader);
      if (hit?.tradeStatId) return hit.tradeStatId;
    }
  }
  return TIMELESS_LEADER_TRADE_STAT_IDS[leader];
}

/**
 * Splits a list of Timeless Jewel seed numbers into PoE 2 Trade2 batches respecting the 20-filter
 * stat group limit (20 seeds for a specific conqueror, 6 for Any Heroic Tragedy, 4 for Any Undying Hate).
 */
export function buildTimelessTradeBatches(options: BuildTimelessTradeBatchesOptions): TimelessTradePlan {
  const { family, catalog } = options;
  const realm: TimelessTradeRealm = options.realm ?? 'kakao';
  const instantBuy = options.instantBuy !== false;
  const league = options.league.trim() || 'Standard';
  const activeLeader = options.leader && isValidTimelessLeader(family, options.leader) ? options.leader : null;

  const targetLeaders: readonly TimelessLeader[] = activeLeader
    ? [activeLeader]
    : family === 'heroic'
      ? TIMELESS_HEROIC_LEADERS
      : TIMELESS_HATE_LEADERS;

  const batchSize = timelessTradeBatchSize(family, activeLeader);

  // Deduplicate and preserve caller ranking order.
  const seen = new Set<number>();
  const validSeeds: number[] = [];
  for (const s of options.seeds) {
    if (isValidTimelessSeed(family, s) && !seen.has(s)) {
      seen.add(s);
      validSeeds.push(s);
    }
  }

  const totalBatches = Math.ceil(validSeeds.length / batchSize);
  const batches: TimelessTradeBatch[] = [];

  for (let b = 0; b < totalBatches; b += 1) {
    const slice = validSeeds.slice(b * batchSize, (b + 1) * batchSize);
    const filters: Array<{ id: string; value: { min: number; max: number } }> = [];
    for (const seed of slice) {
      for (const ld of targetLeaders) {
        filters.push({
          id: statIdForLeader(ld, catalog),
          value: { min: seed, max: seed },
        });
      }
    }
    const query = {
      query: {
        status: { option: instantBuy ? 'securable' : 'online' },
        stats: [
          {
            type: 'count',
            value: { min: 1 },
            filters,
          },
        ],
      },
      sort: { price: 'asc' as const },
    };
    batches.push({
      index: b,
      totalBatches,
      seeds: slice,
      leader: activeLeader,
      filterCount: filters.length,
      realm,
      instantBuy,
      url: buildTrade2BrowserUrl(league, query, realm),
      query,
    });
  }

  const desecratedManualCheck: Array<{ id: string; nameEn: string; nameKo: string }> = [];
  if (family === 'hate' && options.desecratedIds?.length) {
    const dict = catalog?.desecratedOverrides ?? KNOWN_DESECRATED_OVERRIDES;
    for (const id of options.desecratedIds.slice(0, 2)) {
      const hit = dict.find((d) => d.id === id);
      if (hit) {
        desecratedManualCheck.push({ id: hit.id, nameEn: hit.nameEn, nameKo: hit.nameKo });
      }
    }
  }

  return {
    family,
    leader: activeLeader,
    realm,
    league,
    instantBuy,
    batchSize,
    totalSeeds: validSeeds.length,
    batches,
    desecratedManualCheck,
  };
}

/** Allowed external wiki/reference links (all hosts verified in `ALLOWED_EXTERNAL_HOSTS`). */
export function buildTimelessReferenceUrls(family: TimelessFamily): { poe2dbKoUrl: string; poe2dbEnUrl: string } {
  const slug = family === 'heroic' ? 'Heroic_Tragedy' : 'Undying_Hate';
  return {
    poe2dbKoUrl: `https://poe2db.tw/kr/${slug}`,
    poe2dbEnUrl: `https://poe2db.tw/us/${slug}`,
  };
}
