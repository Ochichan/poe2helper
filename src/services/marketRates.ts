import type { MarketRatesPayload } from '../types/poe2';
import { fetchOfficialTradeApi, isTauriRuntime } from './nativeBridge';

const CACHE_TTL_MS = 10 * 60 * 1000;
const desktopMarketCache = new Map<string, { fetchedAt: number; data: MarketRatesPayload }>();

export function parsePoeNinjaEconomy(json: unknown): Map<string, number> {
  const priceByName = new Map<string, number>();
  if (!json || typeof json !== 'object') return priceByName;
  const lines = (json as { lines?: unknown }).lines;
  if (!Array.isArray(lines)) return priceByName;

  for (const raw of lines) {
    if (!raw || typeof raw !== 'object') continue;
    const line = raw as Record<string, unknown>;
    const key = String(line.id || line.currencyTypeName || line.name || '').trim().toLowerCase();
    const val = Number(line.primaryValue ?? line.chaosEquivalent ?? 0);
    if (key && Number.isFinite(val) && val > 0) {
      priceByName.set(key, val);
    }
  }
  return priceByName;
}

export function parsePoe2ScoutEconomy(json: unknown): Map<string, number> {
  const priceByName = new Map<string, number>();
  if (!json || typeof json !== 'object') return priceByName;
  const items = (json as { items?: unknown }).items;
  if (!Array.isArray(items)) return priceByName;

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const key = String(row.text || row.apiId || '').trim().toLowerCase();
    const val = Number(row.currentPrice ?? 0);
    if (key && Number.isFinite(val) && val > 0) {
      priceByName.set(key, val);
    }
  }
  return priceByName;
}

export function mergeMarketPrices(
  base: MarketRatesPayload,
  league: string,
  priceByName: Map<string, number>,
  liveSource: string,
): MarketRatesPayload {
  return {
    league,
    source: liveSource,
    updatedAt: new Date().toISOString(),
    isLive: priceByName.size > 0,
    items: base.items.map((item) => {
      if (priceByName.size === 0) return item;
      const enLower = (item.nameEn || '').trim().toLowerCase();
      if (!enLower) return item;
      const exact = priceByName.get(enLower);
      if (exact !== undefined) {
        return { ...item, priceEx: Math.round(exact * 10) / 10 };
      }
      for (const [k, v] of priceByName.entries()) {
        if (k.includes(enLower) || enLower.includes(k)) {
          return { ...item, priceEx: Math.round(v * 10) / 10 };
        }
      }
      return item;
    }),
  };
}

export function clearDesktopMarketCache(): void {
  desktopMarketCache.clear();
}

export async function fetchStandaloneDesktopMarketRates(
  league: string,
  base: MarketRatesPayload,
  options?: { force?: boolean },
): Promise<MarketRatesPayload | null> {
  if (!isTauriRuntime()) return null;

  const cleanLeague = String(league || 'Conquerors of Wraeclast').trim().slice(0, 48);
  const now = Date.now();
  const cached = desktopMarketCache.get(cleanLeague);
  if (!options?.force && cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const encodedLeague = encodeURIComponent(cleanLeague);

  const tryJsonGet = async (url: string): Promise<unknown | null> => {
    try {
      const resp = await fetchOfficialTradeApi(url, 'GET');
      if (resp.status < 200 || resp.status >= 300) return null;
      return JSON.parse(resp.body) as unknown;
    } catch {
      return null;
    }
  };

  let priceByName = new Map<string, number>();
  let liveSource = '';

  const ninjaUrl = `https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=${encodedLeague}&type=Currency`;
  const ninjaJson = await tryJsonGet(ninjaUrl);
  if (ninjaJson) {
    priceByName = parsePoeNinjaEconomy(ninjaJson);
    if (priceByName.size > 0) {
      liveSource = `poe.ninja 공개 API (${cleanLeague} · 데스크톱 직접 조회)`;
    }
  }

  if (priceByName.size === 0) {
    const scoutUrl = `https://api.poe2scout.com/items/currency/currency?league=${encodedLeague}`;
    const scoutJson = await tryJsonGet(scoutUrl);
    if (scoutJson) {
      priceByName = parsePoe2ScoutEconomy(scoutJson);
      if (priceByName.size > 0) {
        liveSource = `poe2scout 공개 API (${cleanLeague} · 데스크톱 직접 조회)`;
      }
    }
  }

  if (priceByName.size === 0) return null;

  const merged = mergeMarketPrices(base, cleanLeague, priceByName, liveSource);
  desktopMarketCache.set(cleanLeague, { fetchedAt: now, data: merged });
  return merged;
}
