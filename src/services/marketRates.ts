import type { MarketRatesPayload } from '../types/poe2';
import { fetchOfficialTradeApi, isTauriRuntime } from './nativeBridge';

const CACHE_TTL_MS = 10 * 60 * 1000;
const desktopMarketCache = new Map<string, { fetchedAt: number; data: MarketRatesPayload }>();

/** Explicit short API id -> canonical lowercase English item name (never fuzzy substring). */
const MARKET_ID_ALIASES: Readonly<Record<string, string>> = {
  divine: 'divine orb',
  annul: 'orb of annulment',
  chaos: 'chaos orb',
  chance: 'orb of chance',
  vaal: 'vaal orb',
  exalted: 'exalted orb',
};

function normalizeMarketKey(raw: unknown): string {
  const cleaned = String(raw ?? '').trim().toLowerCase();
  if (!cleaned) return '';
  return MARKET_ID_ALIASES[cleaned] ?? cleaned;
}

export function parsePoeNinjaEconomy(json: unknown): Map<string, number> {
  const priceByName = new Map<string, number>();
  if (!json || typeof json !== 'object') return priceByName;
  const payload = json as {
    core?: { primary?: unknown; rates?: Record<string, unknown> };
    lines?: unknown;
  };
  const lines = payload.lines;
  if (!Array.isArray(lines)) return priceByName;

  // PoE 2 poe.ninja economy API reports `primaryValue` in `core.primary` (usually `divine`).
  // Convert to Exalted Orbs using `core.rates.exalted` (or 1 / exalted.primaryValue).
  const corePrimary = String(payload.core?.primary ?? '').trim().toLowerCase();
  const rateExalted = Number(payload.core?.rates?.exalted ?? 0);
  let exaltedPerPrimary: number | null = null;
  if (corePrimary === 'exalted') {
    exaltedPerPrimary = 1;
  } else if (Number.isFinite(rateExalted) && rateExalted > 0) {
    exaltedPerPrimary = rateExalted;
  } else {
    for (const raw of lines) {
      if (!raw || typeof raw !== 'object') continue;
      const line = raw as Record<string, unknown>;
      const key = normalizeMarketKey(line.currencyTypeName || line.name || line.id);
      const pv = Number(line.primaryValue ?? 0);
      if (key === 'exalted orb' && Number.isFinite(pv) && pv > 0) {
        exaltedPerPrimary = 1 / pv;
        break;
      }
    }
  }

  for (const raw of lines) {
    if (!raw || typeof raw !== 'object') continue;
    const line = raw as Record<string, unknown>;
    let valEx = 0;
    if (line.primaryValue !== undefined && line.primaryValue !== null) {
      const pv = Number(line.primaryValue);
      // Do not emit raw divine-denominated values as exalted if conversion rate is unknown.
      if (!Number.isFinite(pv) || pv <= 0 || exaltedPerPrimary === null) continue;
      valEx = pv * exaltedPerPrimary;
    } else {
      const legacy = Number(line.chaosEquivalent ?? 0);
      if (!Number.isFinite(legacy) || legacy <= 0) continue;
      valEx = legacy;
    }

    // Prefer full display names over short ids, and map known short ids explicitly.
    const primaryKey = normalizeMarketKey(line.currencyTypeName || line.name || line.id);
    if (primaryKey) priceByName.set(primaryKey, valEx);
    const idKey = normalizeMarketKey(line.id);
    if (idKey && !priceByName.has(idKey)) priceByName.set(idKey, valEx);
  }

  if (corePrimary === 'divine' && exaltedPerPrimary !== null && exaltedPerPrimary > 0) {
    priceByName.set('divine orb', exaltedPerPrimary);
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
    const val = Number(row.currentPrice ?? 0);
    if (!Number.isFinite(val) || val <= 0) continue;

    const primaryKey = normalizeMarketKey(row.text || row.apiId);
    if (primaryKey) priceByName.set(primaryKey, val);
    const idKey = normalizeMarketKey(row.apiId);
    if (idKey && !priceByName.has(idKey)) priceByName.set(idKey, val);
  }
  return priceByName;
}

export function mergeMarketPrices(
  base: MarketRatesPayload,
  league: string,
  priceByName: Map<string, number>,
  liveSource: string,
): MarketRatesPayload {
  let matchedCount = 0;
  const items = base.items.map((item) => {
    if (priceByName.size === 0) return item;
    const enLower = normalizeMarketKey(item.nameEn);
    const idAlias = MARKET_ID_ALIASES[item.id.toLowerCase()];
    const matched = (enLower ? priceByName.get(enLower) : undefined) ?? (idAlias ? priceByName.get(idAlias) : undefined);
    if (matched !== undefined) {
      matchedCount += 1;
      return { ...item, priceEx: Math.round(matched * 10) / 10 };
    }
    return item;
  });

  return {
    league,
    source: matchedCount > 0 ? liveSource : base.source,
    updatedAt: new Date().toISOString(),
    isLive: matchedCount > 0,
    items,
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
  if (!merged.isLive) return null;
  desktopMarketCache.set(cleanLeague, { fetchedAt: now, data: merged });
  return merged;
}
