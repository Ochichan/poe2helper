import type { RateLimitBudget, TradePreset } from '../types/poe2';

export interface OfficialTradeQueryPayload {
  query: {
    status: { option: 'securable' | 'online' };
    stats: Array<{
      type: 'weight';
      value: { min: number };
      filters: Array<{
        id: string;
        value: { weight: number; min?: number };
      }>;
    }>;
    filters: {
      type_filters: {
        filters: { category: { option: string } };
      };
      trade_filters: {
        filters: {
          price: { max: number; option: 'exalted' };
        };
      };
      misc_filters?: {
        filters: {
          fractured_item?: { option: 'true' };
        };
      };
    };
  };
  sort: { price: 'asc' };
}

export function buildOfficialTradePayload(preset: TradePreset): OfficialTradeQueryPayload {
  const payload: OfficialTradeQueryPayload = {
    query: {
      status: {
        option: preset.instantBuyoutOnly ? 'securable' : 'online',
      },
      stats: [
        {
          type: 'weight',
          value: { min: preset.minWeightedSum },
          filters: preset.terms.map((term) => ({
            id: term.statId,
            value: {
              weight: term.weight,
              ...(term.minValue !== undefined ? { min: term.minValue } : {}),
            },
          })),
        },
      ],
      filters: {
        type_filters: {
          filters: {
            category: { option: preset.category },
          },
        },
        trade_filters: {
          filters: {
            price: { max: preset.maxExaltPrice, option: 'exalted' },
          },
        },
      },
    },
    sort: { price: 'asc' },
  };

  if (preset.requireFractured) {
    payload.query.filters.misc_filters = {
      filters: {
        fractured_item: { option: 'true' },
      },
    };
  }

  return payload;
}

export function buildOfficialTradeUrl(preset: TradePreset, useKoreanSite = true): string {
  return officialTradeSearchUrl(preset.league, buildOfficialTradePayload(preset), useKoreanSite);
}

export function officialTradeSearchUrl(league: string, payload: object, useKoreanSite: boolean): string {
  const host = useKoreanSite ? 'https://poe.kakaogames.com' : 'https://www.pathofexile.com';
  const leagueEncoded = encodeURIComponent(league);
  const queryJson = JSON.stringify(payload);
  return `${host}/trade2/search/poe2/${leagueEncoded}?q=${encodeURIComponent(queryJson)}`;
}

export function evaluateGoldImpact(
  goldFee: number,
  fortressGoldReserve: number,
  hourlyGoldUpkeep: number,
): {
  level: 'safe' | 'caution' | 'danger';
  hoursOfUpkeep: number;
  labelKo: string;
} {
  const safeUpkeep = Math.max(hourlyGoldUpkeep, 1);
  const hoursOfUpkeep = Math.round((goldFee / safeUpkeep) * 10) / 10;
  const remainingAfter = fortressGoldReserve - goldFee;

  if (remainingAfter < hourlyGoldUpkeep || goldFee > fortressGoldReserve * 0.45) {
    return {
      level: 'danger',
      hoursOfUpkeep,
      labelKo: `요새 유지 위험 (${hoursOfUpkeep}시간분)`,
    };
  }
  if (remainingAfter < hourlyGoldUpkeep * 2 || goldFee > fortressGoldReserve * 0.22) {
    return {
      level: 'caution',
      hoursOfUpkeep,
      labelKo: `골드 주의 (${hoursOfUpkeep}시간분)`,
    };
  }
  return {
    level: 'safe',
    hoursOfUpkeep,
    labelKo: `안전 범위 (${hoursOfUpkeep}시간분)`,
  };
}

export function parseRateLimitHeaders(
  headers: Record<string, string>,
  fallback: RateLimitBudget,
): RateLimitBudget {
  const limitHeader = headers['x-rate-limit-ip'];
  const stateHeader = headers['x-rate-limit-ip-state'];
  const retryAfter = Number(headers['retry-after'] ?? 0);

  if (!limitHeader || !stateHeader) {
    return {
      ...fallback,
      retryAfterSec: Number.isFinite(retryAfter) ? retryAfter : 0,
      lastCheckedAt: new Date().toTimeString().slice(0, 8),
    };
  }

  const firstRule = limitHeader.split(',')[0]?.split(':').map(Number) ?? [];
  const firstState = stateHeader.split(',')[0]?.split(':').map(Number) ?? [];
  const limit = firstRule[0] || fallback.limit;
  const windowSec = firstRule[1] || fallback.windowSec;
  const used = firstState[0] ?? 0;

  return {
    ruleLabel: `${limit}회 / ${windowSec}초`,
    limit,
    windowSec,
    remaining: Math.max(0, limit - used),
    retryAfterSec: Number.isFinite(retryAfter) ? retryAfter : 0,
    lastCheckedAt: new Date().toTimeString().slice(0, 8),
  };
}
