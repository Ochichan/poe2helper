import type { MarketRatesPayload } from '../types/poe2';
import { fetchOfficialTradeApi, isTauriRuntime } from './nativeBridge';

const CACHE_TTL_MS = 10 * 60 * 1000;
const desktopMarketCache = new Map<string, { fetchedAt: number; data: MarketRatesPayload }>();
const uniqueMarketCache = new Map<string, { fetchedAt: number; data: UniqueMarketSnapshot }>();

const POE_NINJA_UNIQUE_CATEGORIES = [
  'UniqueArmour',
  'UniqueWeapon',
  'UniqueAccessory',
  'UniqueJewel',
] as const;
const POE2SCOUT_UNIQUE_CATEGORIES = ['armour', 'weapon', 'accessory'] as const;

export interface UniqueMarketSnapshot {
  league: string;
  source: string;
  updatedAt: string;
  isLive: boolean;
  divineExRate: number | null;
  /** Lowercase normalized English unique item name -> cheapest positive price in Exalted Orbs. */
  priceExByName: Record<string, number>;
  /** Lowercase English names of popular meta uniques (top ~20%) for Anti-Meta Taboo Pass. */
  popularUniqueNames: string[];
  /** Optional listing/trade volume count by lowercase English name. */
  listingCountByName?: Record<string, number>;
}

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

function toPositiveFinite(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function firstNonEmptyLower(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' && typeof candidate !== 'number') continue;
    const trimmed = String(candidate).trim().toLowerCase();
    if (trimmed) return trimmed;
  }
  return '';
}

function recordMinPositivePrice(target: Record<string, number>, name: string, rawPrice: number): void {
  const rounded = Math.round(rawPrice * 10) / 10;
  if (!Number.isFinite(rounded) || rounded <= 0) return;
  const prev = target[name];
  target[name] = prev === undefined ? rounded : Math.min(prev, rounded);
}

function addPositiveCount(target: Record<string, number>, name: string, count: number | null): void {
  if (count === null) return;
  target[name] = (target[name] ?? 0) + count;
}

function mergeUniqueCategoryResult(
  priceExByName: Record<string, number>,
  listingCountByName: Record<string, number>,
  parsed: { priceExByName: Record<string, number>; listingCountByName: Record<string, number> },
): void {
  for (const [name, price] of Object.entries(parsed.priceExByName)) {
    recordMinPositivePrice(priceExByName, name, price);
  }
  for (const [name, count] of Object.entries(parsed.listingCountByName)) {
    const valid = toPositiveFinite(count);
    addPositiveCount(listingCountByName, name, valid);
  }
}

/** Parse a PoE 2 poe.ninja unique item economy payload into Exalted Orb prices and listing counts. */
export function parsePoeNinjaUniqueEconomy(
  json: unknown,
  fallbackDivineExRate?: number,
): { priceExByName: Record<string, number>; listingCountByName: Record<string, number>; divineExRate: number | null } {
  const priceExByName: Record<string, number> = {};
  const listingCountByName: Record<string, number> = {};
  const fallbackRate = toPositiveFinite(fallbackDivineExRate);
  let divineExRate: number | null = fallbackRate;

  if (!json || typeof json !== 'object') {
    return { priceExByName, listingCountByName, divineExRate };
  }

  const payload = json as {
    core?: { primary?: unknown; rates?: Record<string, unknown> };
    lines?: unknown;
  };
  const lines = payload.lines;
  if (!Array.isArray(lines)) {
    return { priceExByName, listingCountByName, divineExRate };
  }

  const corePrimary = String(payload.core?.primary ?? '').trim().toLowerCase();
  const rateExalted = toPositiveFinite(payload.core?.rates?.exalted);
  let exaltedPerPrimary: number | null = null;

  if (corePrimary === 'exalted') {
    exaltedPerPrimary = 1;
  } else if (rateExalted !== null) {
    exaltedPerPrimary = rateExalted;
    if (corePrimary === 'divine') {
      divineExRate = rateExalted;
    }
  } else if (corePrimary === 'divine' && fallbackRate !== null) {
    exaltedPerPrimary = fallbackRate;
    divineExRate = fallbackRate;
  } else if (fallbackRate !== null) {
    exaltedPerPrimary = fallbackRate;
  }

  const effectiveDivineRate = divineExRate ?? fallbackRate;

  for (const raw of lines) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const name = firstNonEmptyLower(row.name, row.detailsId, row.id);
    if (!name) continue;

    const primaryVal = toPositiveFinite(row.primaryValue);
    const exaltedVal = toPositiveFinite(row.exaltedValue);
    const divineVal = toPositiveFinite(row.divineValue);
    const chaosVal = toPositiveFinite(row.chaosEquivalent) ?? toPositiveFinite(row.chaosValue);

    let priceEx: number | null = null;
    if (primaryVal !== null && exaltedPerPrimary !== null) {
      priceEx = primaryVal * exaltedPerPrimary;
    } else if (exaltedVal !== null) {
      priceEx = exaltedVal;
    } else if (divineVal !== null && effectiveDivineRate !== null) {
      priceEx = divineVal * effectiveDivineRate;
    } else if (chaosVal !== null) {
      priceEx = chaosVal;
    }

    if (priceEx !== null) {
      recordMinPositivePrice(priceExByName, name, priceEx);
    }

    const count =
      toPositiveFinite(row.count) ??
      toPositiveFinite(row.listingCount) ??
      toPositiveFinite(row.volumePrimaryValue);
    addPositiveCount(listingCountByName, name, count);
  }

  return { priceExByName, listingCountByName, divineExRate };
}

/** Parse a PoE 2 poe2scout unique item economy payload into Exalted Orb prices and listing counts. */
export function parsePoe2ScoutUniqueEconomy(json: unknown): {
  priceExByName: Record<string, number>;
  listingCountByName: Record<string, number>;
} {
  const priceExByName: Record<string, number> = {};
  const listingCountByName: Record<string, number> = {};
  if (!json || typeof json !== 'object') {
    return { priceExByName, listingCountByName };
  }
  const items = (json as { items?: unknown }).items;
  if (!Array.isArray(items)) {
    return { priceExByName, listingCountByName };
  }

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const name = firstNonEmptyLower(row.name, row.text, row.apiId);
    if (!name) continue;

    const price = toPositiveFinite(row.currentPrice);
    if (price !== null) {
      recordMinPositivePrice(priceExByName, name, price);
    }

    const count =
      toPositiveFinite(row.quantity) ??
      toPositiveFinite(row.listingCount) ??
      toPositiveFinite(row.count);
    addPositiveCount(listingCountByName, name, count);
  }

  return { priceExByName, listingCountByName };
}

function collectNormalizedPositiveEntries(record?: Record<string, number>): Array<[string, number]> {
  if (!record || typeof record !== 'object') return [];
  const merged = new Map<string, number>();
  for (const [rawKey, rawVal] of Object.entries(record)) {
    const key = rawKey.trim().toLowerCase();
    const val = toPositiveFinite(rawVal);
    if (!key || val === null) continue;
    const prev = merged.get(key);
    merged.set(key, prev === undefined ? val : Math.max(prev, val));
  }
  return [...merged.entries()];
}

/** Extract top popular meta unique names (by listing volume when available, else by price). */
export function extractPopularUniqueNames(
  priceExByName: Record<string, number>,
  listingCountByName?: Record<string, number>,
  topFraction = 0.2,
): string[] {
  const rawFraction = Number.isFinite(topFraction) ? topFraction : 0.2;
  const clampedFraction = Math.min(0.5, Math.max(0.05, rawFraction));

  const countEntries = collectNormalizedPositiveEntries(listingCountByName);
  const entries = countEntries.length >= 3 ? countEntries : collectNormalizedPositiveEntries(priceExByName);
  if (entries.length === 0) return [];

  entries.sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });

  const takeCount = Math.max(1, Math.ceil(entries.length * clampedFraction));
  return [...new Set(entries.slice(0, takeCount).map(([name]) => name))];
}

/** Clear the in-memory unique item market snapshot cache. */
export function clearUniqueMarketCache(): void {
  uniqueMarketCache.clear();
}

function canUseBrowserOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const origin = window.location?.origin;
  if (typeof origin !== 'string' || !origin.startsWith('http')) return false;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) return false;
  if (typeof process !== 'undefined' && (process.env?.VITEST || process.env?.NODE_ENV === 'test')) {
    return false;
  }
  return true;
}

function sanitizePositiveMap(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim().toLowerCase();
    const val = toPositiveFinite(v);
    if (key && val !== null) out[key] = val;
  }
  return out;
}

function validateUniqueSnapshotPayload(
  raw: unknown,
  fallbackLeague: string,
  fallbackDivineExRate?: number,
): UniqueMarketSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const priceExByName = sanitizePositiveMap(obj.priceExByName);
  if (!priceExByName || !Array.isArray(obj.popularUniqueNames)) return null;

  const popularSet = new Set<string>();
  for (const entry of obj.popularUniqueNames) {
    if (typeof entry !== 'string') continue;
    const cleaned = entry.trim().toLowerCase();
    if (cleaned) popularSet.add(cleaned);
  }

  const listingCountByName = sanitizePositiveMap(obj.listingCountByName);
  const league = typeof obj.league === 'string' && obj.league.trim() ? obj.league.trim() : fallbackLeague;
  const source = typeof obj.source === 'string' && obj.source.trim() ? obj.source.trim() : '오프라인 시세 미확인';
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim() ? obj.updatedAt : new Date().toISOString();
  const divineExRate = toPositiveFinite(obj.divineExRate) ?? toPositiveFinite(fallbackDivineExRate) ?? null;

  return {
    league,
    source,
    updatedAt,
    isLive: Boolean(obj.isLive),
    divineExRate,
    priceExByName,
    popularUniqueNames: [...popularSet],
    ...(listingCountByName && Object.keys(listingCountByName).length > 0 ? { listingCountByName } : {}),
  };
}

/** Fetch live unique item prices and popularity snapshot with a 10-minute cache; never throws. */
export async function fetchUniqueMarketSnapshot(
  league: string,
  options?: { force?: boolean; divineExRate?: number; serverBaseUrl?: string },
): Promise<UniqueMarketSnapshot> {
  const cleanLeague = (String(league ?? '').trim() || 'Conquerors of Wraeclast').slice(0, 48);
  const cacheKey = cleanLeague.toLowerCase();
  const now = Date.now();

  const buildOfflineSnapshot = (): UniqueMarketSnapshot => ({
    league: cleanLeague,
    source: '오프라인 시세 미확인',
    updatedAt: new Date().toISOString(),
    isLive: false,
    divineExRate: toPositiveFinite(options?.divineExRate) ?? null,
    priceExByName: {},
    popularUniqueNames: [],
  });

  if (!options?.force) {
    const cached = uniqueMarketCache.get(cacheKey);
    if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      return cached.data;
    }
  }

  try {
    if (isTauriRuntime()) {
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

      const priceExByName: Record<string, number> = {};
      const listingCountByName: Record<string, number> = {};
      let divineExRate: number | null = toPositiveFinite(options?.divineExRate);
      let liveSource = '';

      const ninjaResults = await Promise.all(
        POE_NINJA_UNIQUE_CATEGORIES.map((cat) =>
          tryJsonGet(
            `https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=${encodedLeague}&type=${cat}`,
          ),
        ),
      );

      for (const json of ninjaResults) {
        if (!json) continue;
        const parsed = parsePoeNinjaUniqueEconomy(json, options?.divineExRate);
        mergeUniqueCategoryResult(priceExByName, listingCountByName, parsed);
        if (parsed.divineExRate !== null) {
          divineExRate = parsed.divineExRate;
        }
      }

      if (Object.keys(priceExByName).length > 0) {
        liveSource = `poe.ninja 공개 API (${cleanLeague} · 데스크톱 직접 조회)`;
      } else {
        const scoutResults = await Promise.all(
          POE2SCOUT_UNIQUE_CATEGORIES.map((cat) =>
            tryJsonGet(`https://api.poe2scout.com/items/unique/${cat}?league=${encodedLeague}`),
          ),
        );
        for (const json of scoutResults) {
          if (!json) continue;
          mergeUniqueCategoryResult(priceExByName, listingCountByName, parsePoe2ScoutUniqueEconomy(json));
        }
        if (Object.keys(priceExByName).length > 0) {
          liveSource = `poe2scout 공개 API (${cleanLeague} · 데스크톱 직접 조회)`;
        }
      }

      if (Object.keys(priceExByName).length === 0) {
        return buildOfflineSnapshot();
      }

      const snapshot: UniqueMarketSnapshot = {
        league: cleanLeague,
        source: liveSource,
        updatedAt: new Date().toISOString(),
        isLive: true,
        divineExRate,
        priceExByName,
        popularUniqueNames: extractPopularUniqueNames(priceExByName, listingCountByName),
        ...(Object.keys(listingCountByName).length > 0 ? { listingCountByName } : {}),
      };
      uniqueMarketCache.set(cacheKey, { fetchedAt: now, data: snapshot });
      return snapshot;
    }

    let baseUrl = '';
    if (typeof options?.serverBaseUrl === 'string' && options.serverBaseUrl.trim()) {
      baseUrl = options.serverBaseUrl.trim().replace(/\/+$/, '');
    } else if (canUseBrowserOrigin()) {
      baseUrl = window.location.origin.replace(/\/+$/, '');
    }
    if (!baseUrl) {
      return buildOfflineSnapshot();
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    try {
      const resp = await fetch(
        `${baseUrl}/api/market/uniques?league=${encodeURIComponent(cleanLeague)}`,
        { method: 'GET', signal: controller.signal },
      );
      if (!resp.ok) return buildOfflineSnapshot();
      const raw = (await resp.json()) as unknown;
      const validated = validateUniqueSnapshotPayload(raw, cleanLeague, options?.divineExRate);
      if (!validated) return buildOfflineSnapshot();
      uniqueMarketCache.set(cacheKey, { fetchedAt: now, data: validated });
      return validated;
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return buildOfflineSnapshot();
  }
}
