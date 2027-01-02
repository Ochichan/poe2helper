import { NINJA_EXTRA_MARKETS, parseNinjaMarketRows, marketReadFailed } from './ninjaMarketRows.mjs';
import type { LeagueOption, MarketRateEntry, MarketRatesPayload } from '../types/poe2';
import { fetchOfficialTradeApi, isTauriRuntime } from './nativeBridge';
import { marketPayloadHistoryPoints, persistMarketHistory } from './marketHistory';
import { isUnconfiguredDefaultLocalServer } from './serverReachability';

const CACHE_TTL_MS = 10 * 60 * 1000;
const OFFLINE_CACHE_TTL_MS = 60 * 1000;

const desktopMarketCache = new Map<string, { fetchedAt: number; ttlMs: number; data: MarketRatesPayload }>();
const uniqueMarketCache = new Map<string, { fetchedAt: number; ttlMs: number; data: UniqueMarketSnapshot }>();
const inFlightUniqueByLeague = new Map<string, Promise<UniqueMarketSnapshot>>();
let desktopLeaguesCache: { fetchedAt: number; ttlMs: number; data: LeagueOption[] } | null = null;

/** Live poe.ninja PoE 2 exchange overview categories (`/poe2/api/economy/exchange/current/overview`). */
export const POE_NINJA_EXCHANGE_CATEGORIES = [
  'Currency',
  'Essences',
  'SoulCores',
  'Ritual',
  'Breach',
  'Fragments',
  'Runes',
  'Delirium',
  'Expedition',
  'Abyss',
  'UncutGems',
  'LineageSupportGems',
  'Idols',
] as const;

/** Live poe.ninja PoE 2 stash unique overview categories (plural names). */
export const POE_NINJA_UNIQUE_CATEGORIES = [
  'UniqueArmours',
  'UniqueWeapons',
  'UniqueAccessories',
  'UniqueJewels',
  'UniqueFlasks',
  'UniqueCharms',
] as const;

/** Live poe2scout PoE 2 currency/exchange categories (`/poe2/Leagues/{league}/Currencies/ByCategory`). */
export const POE2SCOUT_CURRENCY_CATEGORIES = [
  'currency',
  'essences',
  'ultimatum',
  'ritual',
  'breach',
  'fragments',
  'runes',
  'delirium',
  'expedition',
  'abyss',
  'uncutgems',
  'lineagesupportgems',
  'idol',
  'verisium',
  'vaal',
  'incursion',
  'vaultkeys',
] as const;

/** Live poe2scout PoE 2 unique item categories (`/poe2/Leagues/{league}/Uniques/ByCategory`). */
export const POE2SCOUT_UNIQUE_CATEGORIES = [
  'armour',
  'weapon',
  'accessory',
  'jewel',
  'flask',
  'map',
  'sanctum',
] as const;

export const DEFAULT_LEAGUE_OPTIONS: readonly LeagueOption[] = [
  { slug: 'Conquerors of Wraeclast', labelKo: '정복자 리그 1.0', hardcore: false },
  { slug: 'HC Conquerors of Wraeclast', labelKo: '하드코어 정복자', hardcore: true },
  { slug: 'Standard', labelKo: '스탠다드', hardcore: false },
  { slug: 'Hardcore', labelKo: '하드코어', hardcore: true },
];

const KNOWN_LEAGUE_LABELS_KO: Readonly<Record<string, string>> = {
  'conquerors of wraeclast': '정복자 리그 1.0',
  'hardcore conquerors': '하드코어 정복자',
  'hc conquerors of wraeclast': '하드코어 정복자',
  'hardcore conquerors of wraeclast': '하드코어 정복자',
  standard: '스탠다드',
  hardcore: '하드코어',
  'forbidden rites': '금지된 의례 (0.5)',
  'hc forbidden rites': '하드코어 금지된 의례 (0.5)',
  'runes of aldur': '알두르의 룬 (0.4)',
  'hc runes of aldur': '하드코어 알두르의 룬 (0.4)',
};

export interface MarketPriceDetail {
  priceEx: number;
  change24h?: number;
  trend?: number[];
  volumeLevel?: MarketRateEntry['volumeLevel'];
}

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

function toPositiveFinite(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toFiniteNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function firstNonEmptyLower(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' && typeof candidate !== 'number') continue;
    const trimmed = String(candidate).trim().toLowerCase();
    if (trimmed) return trimmed;
  }
  return '';
}

function parseNinjaSparkline(
  priceEx: number,
  rawSparkline: unknown,
): { change24h?: number; trend?: number[] } {
  if (!rawSparkline || typeof rawSparkline !== 'object') return {};
  const sp = rawSparkline as { totalChange?: unknown; data?: unknown };
  const totalChange = toFiniteNumber(sp.totalChange);
  const rawData = Array.isArray(sp.data)
    ? sp.data.map((d) => toFiniteNumber(d)).filter((d): d is number => d !== null)
    : [];

  let change24h: number | undefined;
  let trend: number[] | undefined;

  if (rawData.length >= 2) {
    const lastPct = rawData[rawData.length - 1];
    const prevPct = rawData[rawData.length - 2];
    const lastFactor = Math.max(0.05, 1 + lastPct / 100);
    const prevFactor = Math.max(0.05, 1 + prevPct / 100);
    const baseEx = priceEx / lastFactor;
    const built = rawData.slice(-7).map((pct) => round1(Math.max(0.1, baseEx * Math.max(0.05, 1 + pct / 100))));
    if (built.length >= 2) {
      built[built.length - 1] = round1(priceEx);
      trend = built;
    }
    change24h = round1(((lastFactor / prevFactor) - 1) * 100);
  } else if (totalChange !== null) {
    change24h = round1(totalChange);
  }

  return {
    ...(change24h !== undefined ? { change24h } : {}),
    ...(trend ? { trend } : {}),
  };
}

function inferNinjaVolumeLevel(volumePrimaryValue: number | null): MarketRateEntry['volumeLevel'] | undefined {
  if (volumePrimaryValue === null) return undefined;
  if (volumePrimaryValue >= 50) return '높음';
  if (volumePrimaryValue >= 5) return '보통';
  return '낮음';
}

function parseScoutPriceLogs(
  currentPrice: number,
  rawLogs: unknown,
): { change24h?: number; trend?: number[] } {
  if (!Array.isArray(rawLogs)) return {};
  const historical: number[] = [];
  for (const entry of rawLogs) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const p = toPositiveFinite(row.Price ?? row.price);
    if (p !== null) historical.push(p);
  }
  if (historical.length === 0) return {};

  // poe2scout PriceLogs are newest-first; reverse into chronological oldest -> newest.
  const chronological = historical.reverse().slice(-6).map((p) => round1(p));
  const roundedCurrent = round1(currentPrice);
  const trend = [...chronological, roundedCurrent];
  const prev = chronological[chronological.length - 1];
  const change24h = prev > 0 ? round1(((roundedCurrent - prev) / prev) * 100) : undefined;
  return {
    ...(change24h !== undefined ? { change24h } : {}),
    ...(trend.length >= 2 ? { trend } : {}),
  };
}

/**
 * Parse a PoE 2 poe.ninja exchange overview payload (`/poe2/api/economy/exchange/current/overview`)
 * into normalized lowercase item name -> price in Exalted Orbs + sparkline trend/change metadata.
 * Joins `lines[].id` against both `items[]` and `core.items[]` to resolve canonical display names.
 */
export function parsePoeNinjaEconomyDetails(json: unknown): Map<string, MarketPriceDetail> {
  const detailsByName = new Map<string, MarketPriceDetail>();
  if (!json || typeof json !== 'object') return detailsByName;
  const payload = json as {
    core?: { primary?: unknown; rates?: Record<string, unknown>; items?: unknown };
    lines?: unknown;
    items?: unknown;
  };
  const lines = payload.lines;
  if (!Array.isArray(lines)) return detailsByName;

  // Build id -> canonical English display name map from `items[]` and `core.items[]`.
  const nameById = new Map<string, string>();
  const registerMetaList = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const id = String(item.id ?? '').trim().toLowerCase();
      const name = String(item.name ?? item.currencyTypeName ?? '').trim();
      if (id && name && !nameById.has(id)) {
        nameById.set(id, name);
      }
    }
  };
  registerMetaList(payload.items);
  registerMetaList(payload.core?.items);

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
      const rawId = String(line.id ?? '').trim().toLowerCase();
      const resolvedName = (rawId ? nameById.get(rawId) : undefined) || line.currencyTypeName || line.name || line.id;
      const key = normalizeMarketKey(resolvedName);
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

    const rawId = String(line.id ?? '').trim().toLowerCase();
    const resolvedName = (rawId ? nameById.get(rawId) : undefined) || line.currencyTypeName || line.name || line.id;
    const spark = parseNinjaSparkline(valEx, line.sparkline);
    const volumeLevel = inferNinjaVolumeLevel(toPositiveFinite(line.volumePrimaryValue));
    const detail: MarketPriceDetail = {
      priceEx: valEx,
      ...spark,
      ...(volumeLevel ? { volumeLevel } : {}),
    };

    const primaryKey = normalizeMarketKey(resolvedName);
    if (primaryKey) detailsByName.set(primaryKey, detail);
    const idKey = normalizeMarketKey(line.id);
    if (idKey && !detailsByName.has(idKey)) detailsByName.set(idKey, detail);
  }

  if (corePrimary === 'divine' && exaltedPerPrimary !== null && exaltedPerPrimary > 0 && !detailsByName.has('divine orb')) {
    detailsByName.set('divine orb', { priceEx: exaltedPerPrimary });
  }
  return detailsByName;
}

export function parsePoeNinjaEconomy(json: unknown): Map<string, number> {
  const details = parsePoeNinjaEconomyDetails(json);
  const priceByName = new Map<string, number>();
  for (const [key, detail] of details) {
    priceByName.set(key, detail.priceEx);
  }
  return priceByName;
}

/**
 * Parse a PoE 2 poe2scout currency/exchange payload (both PascalCase v1 API and legacy camelCase)
 * into normalized lowercase item name -> Exalted price + 7-day PriceLogs trend/change metadata.
 */
export function parsePoe2ScoutEconomyDetails(json: unknown): Map<string, MarketPriceDetail> {
  const detailsByName = new Map<string, MarketPriceDetail>();
  if (!json || typeof json !== 'object') return detailsByName;
  const obj = json as Record<string, unknown>;
  const items = obj.Items ?? obj.items;
  if (!Array.isArray(items)) return detailsByName;

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const val = Number(row.CurrentPrice ?? row.currentPrice ?? 0);
    if (!Number.isFinite(val) || val <= 0) continue;

    const logs = parseScoutPriceLogs(val, row.PriceLogs ?? row.priceLogs);
    const qty = toPositiveFinite(row.CurrentQuantity ?? row.quantity ?? row.listingCount ?? row.count);
    const volumeLevel: MarketRateEntry['volumeLevel'] | undefined =
      qty !== null ? (qty >= 100 ? '높음' : qty >= 15 ? '보통' : '낮음') : undefined;
    const detail: MarketPriceDetail = {
      priceEx: val,
      ...logs,
      ...(volumeLevel ? { volumeLevel } : {}),
    };

    const primaryKey = normalizeMarketKey(row.Text ?? row.text ?? row.Name ?? row.name ?? row.ApiId ?? row.apiId);
    if (primaryKey) detailsByName.set(primaryKey, detail);
    const idKey = normalizeMarketKey(row.ApiId ?? row.apiId);
    if (idKey && !detailsByName.has(idKey)) detailsByName.set(idKey, detail);
  }
  return detailsByName;
}

export function parsePoe2ScoutEconomy(json: unknown): Map<string, number> {
  const details = parsePoe2ScoutEconomyDetails(json);
  const priceByName = new Map<string, number>();
  for (const [key, detail] of details) {
    priceByName.set(key, detail.priceEx);
  }
  return priceByName;
}

export function mergeMarketPrices(
  base: MarketRatesPayload,
  league: string,
  priceByName: Map<string, number>,
  liveSource: string,
  detailsByName?: Map<string, MarketPriceDetail>,
): MarketRatesPayload {
  const items: MarketRateEntry[] = [];
  for (const item of base.items) {
    const name = normalizeMarketKey(item.nameEn);
    const alias = MARKET_ID_ALIASES[item.id.toLowerCase()];
    const detail = detailsByName?.get(name) ?? detailsByName?.get(alias);
    const price = toPositiveFinite(detail?.priceEx ?? priceByName.get(name) ?? priceByName.get(alias));
    if (price === null) continue;
    items.push({
      ...item,
      priceEx: price,
      change24h: detail?.change24h,
      trend: detail?.trend ?? [],
      volumeLevel: detail?.volumeLevel,
    });
  }

  const craftPriceDetails: NonNullable<MarketRatesPayload['craftPriceDetails']> = {};
  if (detailsByName) {
    for (const [key, detail] of detailsByName) {
      if (
        detail.change24h !== undefined ||
        (detail.trend && detail.trend.length >= 2) ||
        detail.volumeLevel !== undefined
      ) {
        craftPriceDetails[key] = {
          ...(detail.change24h !== undefined ? { change24h: detail.change24h } : {}),
          ...(detail.trend && detail.trend.length >= 2 ? { trend: detail.trend } : {}),
          ...(detail.volumeLevel ? { volumeLevel: detail.volumeLevel } : {}),
        };
      }
    }
  }

  return {
    league,
    source: items.length ? liveSource : base.source,
    updatedAt: items.length ? new Date().toISOString() : base.updatedAt,
    isLive: items.length > 0,
    craftPrices: Object.fromEntries(priceByName),
    ...(Object.keys(craftPriceDetails).length > 0 ? { craftPriceDetails } : {}),
    items: items.length ? items : base.items,
  };
}

export function clearDesktopMarketCache(): void {
  desktopMarketCache.clear();
  desktopLeaguesCache = null;
}

function recordMinPositivePrice(target: Record<string, number>, name: string, rawPrice: number): void {
  const rounded = round1(rawPrice);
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

/**
 * Parse a PoE 2 poe.ninja unique item economy payload into Exalted Orb prices and listing counts.
 * `liveDivineExRate` is only populated when the payload itself carried a live `divine -> exalted` rate,
 * so multi-category merges never overwrite a live rate with a fallback value.
 */
export function parsePoeNinjaUniqueEconomy(
  json: unknown,
  fallbackDivineExRate?: number,
): {
  priceExByName: Record<string, number>;
  listingCountByName: Record<string, number>;
  divineExRate: number | null;
  liveDivineExRate: number | null;
} {
  const priceExByName: Record<string, number> = {};
  const listingCountByName: Record<string, number> = {};
  const fallbackRate = toPositiveFinite(fallbackDivineExRate);
  let liveDivineExRate: number | null = null;

  if (!json || typeof json !== 'object') {
    return { priceExByName, listingCountByName, divineExRate: fallbackRate, liveDivineExRate };
  }

  const payload = json as {
    core?: { primary?: unknown; rates?: Record<string, unknown> };
    lines?: unknown;
  };
  const lines = payload.lines;
  if (!Array.isArray(lines)) {
    return { priceExByName, listingCountByName, divineExRate: fallbackRate, liveDivineExRate };
  }

  const corePrimary = String(payload.core?.primary ?? '').trim().toLowerCase();
  const rateExalted = toPositiveFinite(payload.core?.rates?.exalted);
  let exaltedPerPrimary: number | null = null;

  if (corePrimary === 'exalted') {
    exaltedPerPrimary = 1;
  } else if (rateExalted !== null) {
    exaltedPerPrimary = rateExalted;
    if (corePrimary === 'divine') {
      liveDivineExRate = rateExalted;
    }
  } else if (fallbackRate !== null) {
    exaltedPerPrimary = fallbackRate;
  }

  const effectiveDivineRate = liveDivineExRate ?? fallbackRate;

  for (const raw of lines) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const name = firstNonEmptyLower(row.name, row.detailsId, row.id);
    if (!name) continue;

    const primaryVal = toPositiveFinite(row.primaryValue);
    const exaltedVal = toPositiveFinite(row.exaltedValue);
    const divineVal = toPositiveFinite(row.divineValue);

    let priceEx: number | null = null;
    if (primaryVal !== null && exaltedPerPrimary !== null) {
      priceEx = primaryVal * exaltedPerPrimary;
    } else if (exaltedVal !== null) {
      priceEx = exaltedVal;
    } else if (divineVal !== null && effectiveDivineRate !== null) {
      priceEx = divineVal * effectiveDivineRate;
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

  return {
    priceExByName,
    listingCountByName,
    divineExRate: effectiveDivineRate,
    liveDivineExRate,
  };
}

/**
 * Parse a PoE 2 poe2scout unique item economy payload (PascalCase v1 API and legacy camelCase)
 * into Exalted Orb prices and listing counts.
 */
export function parsePoe2ScoutUniqueEconomy(json: unknown): {
  priceExByName: Record<string, number>;
  listingCountByName: Record<string, number>;
} {
  const priceExByName: Record<string, number> = {};
  const listingCountByName: Record<string, number> = {};
  if (!json || typeof json !== 'object') {
    return { priceExByName, listingCountByName };
  }
  const obj = json as Record<string, unknown>;
  const items = obj.Items ?? obj.items;
  if (!Array.isArray(items)) {
    return { priceExByName, listingCountByName };
  }

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const name = firstNonEmptyLower(row.Name, row.name, row.Text, row.text, row.ApiId, row.apiId);
    if (!name) continue;

    const price = toPositiveFinite(row.CurrentPrice ?? row.currentPrice);
    if (price !== null) {
      recordMinPositivePrice(priceExByName, name, price);
    }

    const count =
      toPositiveFinite(row.CurrentQuantity ?? row.quantity) ??
      toPositiveFinite(row.listingCount) ??
      toPositiveFinite(row.count);
    addPositiveCount(listingCountByName, name, count);
  }

  return { priceExByName, listingCountByName };
}

function formatLeagueLabelKo(slug: string, hardcore?: boolean): string {
  const known = KNOWN_LEAGUE_LABELS_KO[slug.trim().toLowerCase()];
  if (known) return known;
  return hardcore ? `${slug} (하드코어)` : slug;
}

/** Parse active PoE 2 economy leagues from `https://poe.ninja/poe2/api/data/index-state`. */
export function parsePoeNinjaLeagues(json: unknown): LeagueOption[] {
  if (!json || typeof json !== 'object') return [];
  const obj = json as { economyLeagues?: unknown };
  if (!Array.isArray(obj.economyLeagues)) return [];
  const out: LeagueOption[] = [];
  for (const raw of obj.economyLeagues) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    if (row.isPrivate === true || row.indexed === false) continue;
    const slug = String(row.name ?? row.displayName ?? '').trim();
    if (!slug) continue;
    const hardcore = Boolean(row.hardcore);
    out.push({
      slug,
      labelKo: formatLeagueLabelKo(slug, hardcore),
      hardcore,
      isLive: true,
    });
  }
  return out;
}

/** Parse PoE 2 leagues from `https://api.poe2scout.com/poe2/Leagues`. */
export function parsePoe2ScoutLeagues(json: unknown): LeagueOption[] {
  if (!Array.isArray(json)) return [];
  const out: LeagueOption[] = [];
  for (const raw of json) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const slug = String(row.Value ?? row.value ?? row.name ?? '').trim();
    if (!slug) continue;
    const isCurrent = Boolean(row.IsCurrent ?? row.isCurrent);
    const lower = slug.toLowerCase();
    // Include current leagues + permanent Standard/Hardcore (skip archived historical leagues).
    if (!isCurrent && lower !== 'standard' && lower !== 'hardcore') continue;
    const hardcore = /^hc\b|\bhardcore\b/i.test(slug);
    out.push({
      slug,
      labelKo: formatLeagueLabelKo(slug, hardcore),
      hardcore,
      isLive: true,
      divineExRate: toPositiveFinite(row.DivinePrice ?? row.divinePrice),
    });
  }
  return out;
}

/** Parse active PoE 2 leagues from official `/api/trade2/data/leagues`. */
export function parseOfficialTradeLeagues(json: unknown): LeagueOption[] {
  if (!json || typeof json !== 'object') return [];
  const result = (json as { result?: unknown }).result;
  if (!Array.isArray(result)) return [];
  const out: LeagueOption[] = [];
  for (const raw of result) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    if (row.realm && String(row.realm).toLowerCase() !== 'poe2') continue;
    const slug = String(row.id ?? '').trim();
    if (!slug) continue;
    const hardcore = /\bhardcore\b|^hc\b/i.test(slug);
    out.push({
      slug,
      labelKo: formatLeagueLabelKo(slug, hardcore),
      hardcore,
      isLive: true,
    });
  }
  return out;
}

/** Merge live discovered leagues with defaults, deduplicating case-insensitively and putting active challenge leagues first. */
export function mergeDiscoveredLeagues(
  discovered: readonly LeagueOption[],
  defaults: readonly LeagueOption[] = DEFAULT_LEAGUE_OPTIONS,
): LeagueOption[] {
  const byLower = new Map<string, LeagueOption>();

  // Seed discovered live leagues first so active challenge leagues get priority metadata.
  for (const lg of discovered) {
    const key = lg.slug.trim().toLowerCase();
    if (!key) continue;
    const existing = byLower.get(key);
    if (!existing) {
      byLower.set(key, {
        slug: lg.slug.trim(),
        labelKo: lg.labelKo || formatLeagueLabelKo(lg.slug, lg.hardcore),
        hardcore: lg.hardcore ?? /\bhardcore\b|^hc\b/i.test(lg.slug),
        isLive: Boolean(lg.isLive),
        ...(lg.divineExRate !== undefined ? { divineExRate: lg.divineExRate } : {}),
      });
    } else {
      byLower.set(key, {
        ...existing,
        isLive: Boolean(existing.isLive || lg.isLive),
        divineExRate: existing.divineExRate ?? lg.divineExRate ?? null,
      });
    }
  }

  // Ensure default 1.0 launch & permanent leagues are always selectable.
  for (const def of defaults) {
    const key = def.slug.trim().toLowerCase();
    if (!byLower.has(key)) {
      byLower.set(key, { ...def });
    }
  }

  const rank = (lg: LeagueOption): number => {
    const lower = lg.slug.toLowerCase();
    const isPerm = lower === 'standard' || lower === 'hardcore';
    if (lg.isLive && !isPerm && !lg.hardcore) return 0;
    if (lg.isLive && !isPerm && lg.hardcore) return 1;
    if (lower === 'conquerors of wraeclast') return 2;
    if (lower === 'hc conquerors of wraeclast') return 3;
    if (lower === 'standard') return 4;
    if (lower === 'hardcore') return 5;
    return 6;
  };

  return [...byLower.values()].sort((a, b) => rank(a) - rank(b));
}

async function tryDesktopJsonGet(url: string): Promise<unknown | null> {
  try {
    const resp = await fetchOfficialTradeApi(url, 'GET');
    if (resp.status < 200 || resp.status >= 300) return null;
    return JSON.parse(resp.body) as unknown;
  } catch {
    return null;
  }
}

async function fetchAllDesktopScoutPages(baseUrlWithQuery: string, maxPages = 10): Promise<Record<string, unknown> | null> {
  const sep = baseUrlWithQuery.includes('?') ? '&' : '?';
  const first = await tryDesktopJsonGet(`${baseUrlWithQuery}${sep}page=1`);
  if (!first || typeof first !== 'object') return null;
  const firstObj = first as Record<string, unknown>;
  const firstItems = firstObj.Items ?? firstObj.items;
  if (!Array.isArray(firstItems)) return null;

  const declaredPages = Number(firstObj.Pages ?? firstObj.pages ?? 1);
  const totalPages = Math.min(maxPages, Math.max(1, Number.isFinite(declaredPages) ? Math.floor(declaredPages) : 1));
  if (totalPages <= 1) return firstObj;

  const allItems: unknown[] = [...firstItems];
  const restPages = await Promise.all(
    Array.from({ length: totalPages - 1 }, (_, i) => tryDesktopJsonGet(`${baseUrlWithQuery}${sep}page=${i + 2}`)),
  );
  for (const pageJson of restPages) {
    if (!pageJson || typeof pageJson !== 'object') continue;
    const pageItems = (pageJson as Record<string, unknown>).Items ?? (pageJson as Record<string, unknown>).items;
    if (Array.isArray(pageItems)) {
      allItems.push(...pageItems);
    }
  }
  return { ...firstObj, Items: allItems };
}

function extractLiveDivineFromNinjaPayloads(payloads: readonly unknown[]): number | null {
  for (const raw of payloads) {
    if (!raw || typeof raw !== 'object') continue;
    const payload = raw as { core?: { primary?: unknown; rates?: Record<string, unknown> } };
    const corePrimary = String(payload.core?.primary ?? '').trim().toLowerCase();
    const rateExalted = toPositiveFinite(payload.core?.rates?.exalted);
    if (corePrimary === 'divine' && rateExalted !== null) {
      return rateExalted;
    }
  }
  return null;
}

async function fetchDesktopLiveExchangeDivineRate(encodedLeague: string): Promise<number | null> {
  const json = await tryDesktopJsonGet(
    `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodedLeague}&type=Currency`,
  );
  if (!json) return null;
  const details = parsePoeNinjaEconomyDetails(json);
  return toPositiveFinite(details.get('divine orb')?.priceEx);
}

function mergeDetailsMaps(
  targetPrices: Map<string, number>,
  targetDetails: Map<string, MarketPriceDetail>,
  incoming: Map<string, MarketPriceDetail>,
): void {
  for (const [key, detail] of incoming) {
    if (!targetPrices.has(key)) {
      targetPrices.set(key, detail.priceEx);
      targetDetails.set(key, detail);
    }
  }
}

export async function fetchStandaloneDesktopMarketRates(
  league: string,
  base: MarketRatesPayload,
  options?: { force?: boolean; expanded?: boolean },
): Promise<MarketRatesPayload | null> {
  if (!isTauriRuntime()) return null;

  const cleanLeague = String(league || 'Conquerors of Wraeclast').trim().slice(0, 48);
  const expanded = options?.expanded ?? false;
  const cacheKey = JSON.stringify([cleanLeague, expanded]);
  const now = Date.now();
  const cached = desktopMarketCache.get(cacheKey);
  if (!options?.force && cached && now - cached.fetchedAt < cached.ttlMs) {
    return cached.data.isLive || cached.data.awaitingQuotes ? cached.data : null;
  }

  const encodedLeague = encodeURIComponent(cleanLeague);
  const priceByName = new Map<string, number>();
  const detailsByName = new Map<string, MarketPriceDetail>();
  let liveSource = '';
  const extraRows: MarketRateEntry[] = [];
  const missingMarkets: string[] = [];
  let usedCategories = 0;

  // Stage 1: probe poe.ninja exchange Currency first so unindexed leagues only make 1 request.
  const ninjaCurrencyUrl = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodedLeague}&type=Currency`;
  const ninjaCurrencyJson = await tryDesktopJsonGet(ninjaCurrencyUrl);
  if (ninjaCurrencyJson) {
    const parsedCurrency = parsePoeNinjaEconomyDetails(ninjaCurrencyJson);
    if (parsedCurrency.size > 0) {
      mergeDetailsMaps(priceByName, detailsByName, parsedCurrency);
      usedCategories += 1;

      // Stage 2: fetch remaining live exchange categories in parallel.
      const restCategories = POE_NINJA_EXCHANGE_CATEGORIES.slice(1);
      const restJsons = await Promise.all(
        restCategories.map((cat) =>
          tryDesktopJsonGet(
            `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodedLeague}&type=${cat}`,
          ),
        ),
      );
      for (const json of restJsons) {
        if (!json) continue;
        const parsed = parsePoeNinjaEconomyDetails(json);
        if (parsed.size > 0) {
          usedCategories += 1;
          mergeDetailsMaps(priceByName, detailsByName, parsed);
        }
      }
      const extraTypes = expanded ? Object.keys(NINJA_EXTRA_MARKETS) : ['Forgemarks'];
      for (const type of extraTypes) {
        const { endpoint } = NINJA_EXTRA_MARKETS[type];
        const json = await tryDesktopJsonGet(
          `https://poe.ninja/poe2/api/economy/${endpoint}?league=${encodedLeague}&type=${type}`,
        );
        const rows = parseNinjaMarketRows(json, type);
        if (marketReadFailed(json, rows)) missingMarkets.push(type);
        if (rows.length) usedCategories += 1;
        extraRows.push(...rows);
      }
      liveSource = `poe.ninja 공개 이코노미 API (${cleanLeague} · ${usedCategories}개 카테고리 · 데스크톱 직접 조회)`;
    }
  }

  // Fallback to new realm-scoped poe2scout API with full pagination if poe.ninja had no data.
  if (priceByName.size === 0) {
    const scoutCurrencyUrl = `https://api.poe2scout.com/poe2/Leagues/${encodedLeague}/Currencies/ByCategory?category=currency&perPage=100`;
    const scoutCurrencyJson = await fetchAllDesktopScoutPages(scoutCurrencyUrl);
    if (scoutCurrencyJson) {
      const ninjaLines = (ninjaCurrencyJson as { lines?: unknown } | null)?.lines;
      const scoutItems = scoutCurrencyJson.Items ?? scoutCurrencyJson.items;
      if (Array.isArray(ninjaLines) && !ninjaLines.length && Array.isArray(scoutItems) && !scoutItems.length) {
        const data: MarketRatesPayload = {
          league: cleanLeague, source: 'poe.ninja · PoE2Scout 화폐 시세 미집계',
          isLive: false, awaitingQuotes: true, updatedAt: new Date().toISOString(), items: [],
        };
        desktopMarketCache.set(cacheKey, { fetchedAt: now, ttlMs: OFFLINE_CACHE_TTL_MS, data });
        return data;
      }
      const parsedCurrency = parsePoe2ScoutEconomyDetails(scoutCurrencyJson);
      if (parsedCurrency.size > 0) {
        mergeDetailsMaps(priceByName, detailsByName, parsedCurrency);
        usedCategories += 1;

        const extraScoutCats = POE2SCOUT_CURRENCY_CATEGORIES.slice(1);
        const extraJsons = await Promise.all(
          extraScoutCats.map((cat) =>
            fetchAllDesktopScoutPages(
              `https://api.poe2scout.com/poe2/Leagues/${encodedLeague}/Currencies/ByCategory?category=${cat}&perPage=100`,
            ),
          ),
        );
        for (const json of extraJsons) {
          if (!json) continue;
          const parsed = parsePoe2ScoutEconomyDetails(json);
          if (parsed.size > 0) {
            usedCategories += 1;
            mergeDetailsMaps(priceByName, detailsByName, parsed);
          }
        }
        liveSource = `poe2scout 공개 API (${cleanLeague} · ${usedCategories}개 카테고리 · 데스크톱 직접 조회)`;
      }
    }
  }

  if (priceByName.size === 0) {
    desktopMarketCache.set(cacheKey, { fetchedAt: now, ttlMs: OFFLINE_CACHE_TTL_MS, data: { ...base, league: cleanLeague, isLive: false } });
    return null;
  }

  // Also enrich unique items in the market table (Astramentis, Headhunter, etc.) if available.
  const divineExRate = priceByName.get('divine orb') ?? undefined;
  const uniqueSnap = await fetchUniqueMarketSnapshot(cleanLeague, {
    force: options?.force,
    divineExRate,
  }).catch(() => null);
  if (uniqueSnap?.isLive) {
    for (const [name, price] of Object.entries(uniqueSnap.priceExByName)) {
      if (!priceByName.has(name)) {
        priceByName.set(name, price);
      }
    }
  }

  const merged = mergeMarketPrices(base, cleanLeague, priceByName, liveSource, detailsByName);
  if (extraRows.length) {
    const items = new Map((merged.isLive ? merged.items : []).map(item => [item.id, item]));
    for (const row of extraRows) items.set(row.id, row);
    merged.items = [...items.values()];
    merged.isLive = true;
    merged.source = liveSource;
    merged.updatedAt = new Date().toISOString();
  }
  if (!merged.isLive) {
    desktopMarketCache.set(cacheKey, { fetchedAt: now, ttlMs: OFFLINE_CACHE_TTL_MS, data: merged });
    return null;
  }
  if (missingMarkets.length) merged.missingMarkets = missingMarkets;
  if (expanded && missingMarkets.length) {
    desktopMarketCache.delete(cacheKey);
  } else {
    desktopMarketCache.set(cacheKey, { fetchedAt: now, ttlMs: CACHE_TTL_MS, data: merged });
  }
  // Durable only on this device. The same provider/league/item/UTC observation is idempotent.
  persistMarketHistory(marketPayloadHistoryPoints(merged));
  return merged;
}

/** Discover active PoE 2 leagues directly in desktop Tauri mode via public read-only APIs. */
export async function fetchStandaloneDesktopLeagues(options?: { force?: boolean }): Promise<LeagueOption[]> {
  if (!isTauriRuntime()) return [...DEFAULT_LEAGUE_OPTIONS];
  const now = Date.now();
  if (!options?.force && desktopLeaguesCache && now - desktopLeaguesCache.fetchedAt < desktopLeaguesCache.ttlMs) {
    return desktopLeaguesCache.data;
  }

  const [ninjaIndex, scoutLeagues, officialLeagues] = await Promise.all([
    tryDesktopJsonGet('https://poe.ninja/poe2/api/data/index-state'),
    tryDesktopJsonGet('https://api.poe2scout.com/poe2/Leagues'),
    tryDesktopJsonGet('https://www.pathofexile.com/api/trade2/data/leagues'),
  ]);

  const discovered = [
    ...parsePoeNinjaLeagues(ninjaIndex),
    ...parsePoe2ScoutLeagues(scoutLeagues),
    ...parseOfficialTradeLeagues(officialLeagues),
  ];
  const merged = mergeDiscoveredLeagues(discovered, DEFAULT_LEAGUE_OPTIONS);
  desktopLeaguesCache = {
    fetchedAt: now,
    ttlMs: discovered.length > 0 ? CACHE_TTL_MS : OFFLINE_CACHE_TTL_MS,
    data: merged,
  };
  return merged;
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
  inFlightUniqueByLeague.clear();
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

/** Fetch live unique item prices and popularity snapshot with caching and in-flight deduplication; never throws. */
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
    if (cached && now - cached.fetchedAt < cached.ttlMs) {
      return cached.data;
    }
    const existingInFlight = inFlightUniqueByLeague.get(cacheKey);
    if (existingInFlight) {
      return existingInFlight;
    }
  }

  const runFetch = async (): Promise<UniqueMarketSnapshot> => {
    try {
      if (isTauriRuntime()) {
        const encodedLeague = encodeURIComponent(cleanLeague);
        const priceExByName: Record<string, number> = {};
        const listingCountByName: Record<string, number> = {};
        const fallbackDivine = toPositiveFinite(options?.divineExRate) ?? undefined;
        let liveDivineExRate: number | null = null;
        let liveSource = '';

        // Stage 1: collect raw poe.ninja probe payloads (UniqueArmours + UniqueWeapons) before fanning out.
        const probeCats = POE_NINJA_UNIQUE_CATEGORIES.slice(0, 2);
        const probeNinjaRaw = (
          await Promise.all(
            probeCats.map((cat) =>
              tryDesktopJsonGet(
                `https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=${encodedLeague}&type=${cat}`,
              ),
            ),
          )
        ).filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));

        const probeHasLines = probeNinjaRaw.some((j) => Array.isArray(j.lines) && j.lines.length > 0);
        if (probeHasLines) {
          const restNinjaRaw = (
            await Promise.all(
              POE_NINJA_UNIQUE_CATEGORIES.slice(2).map((cat) =>
                tryDesktopJsonGet(
                  `https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=${encodedLeague}&type=${cat}`,
                ),
              ),
            )
          ).filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
          const allNinjaRaw = [...probeNinjaRaw, ...restNinjaRaw];

          liveDivineExRate = extractLiveDivineFromNinjaPayloads(allNinjaRaw);
          if (liveDivineExRate === null && fallbackDivine === undefined) {
            liveDivineExRate = await fetchDesktopLiveExchangeDivineRate(encodedLeague);
          }

          const effectiveDivine = liveDivineExRate ?? fallbackDivine;
          for (const json of allNinjaRaw) {
            const parsed = parsePoeNinjaUniqueEconomy(json, effectiveDivine);
            mergeUniqueCategoryResult(priceExByName, listingCountByName, parsed);
          }
          if (Object.keys(priceExByName).length > 0) {
            liveSource = `poe.ninja 공개 API (${cleanLeague} · 데스크톱 직접 조회)`;
          }
        }

        if (Object.keys(priceExByName).length === 0) {
          // Fallback to realm-scoped poe2scout API with full pagination (probe armour + weapon first).
          const probeScout = await Promise.all(
            POE2SCOUT_UNIQUE_CATEGORIES.slice(0, 2).map((cat) =>
              fetchAllDesktopScoutPages(
                `https://api.poe2scout.com/poe2/Leagues/${encodedLeague}/Uniques/ByCategory?category=${cat}&perPage=250`,
              ),
            ),
          );
          for (const json of probeScout) {
            if (!json) continue;
            mergeUniqueCategoryResult(priceExByName, listingCountByName, parsePoe2ScoutUniqueEconomy(json));
          }
          if (Object.keys(priceExByName).length > 0) {
            const restScout = await Promise.all(
              POE2SCOUT_UNIQUE_CATEGORIES.slice(2).map((cat) =>
                fetchAllDesktopScoutPages(
                  `https://api.poe2scout.com/poe2/Leagues/${encodedLeague}/Uniques/ByCategory?category=${cat}&perPage=250`,
                ),
              ),
            );
            for (const json of restScout) {
              if (!json) continue;
              mergeUniqueCategoryResult(priceExByName, listingCountByName, parsePoe2ScoutUniqueEconomy(json));
            }
            liveSource = `poe2scout 공개 API (${cleanLeague} · 데스크톱 직접 조회)`;
          }
        }

        if (Object.keys(priceExByName).length === 0) {
          const offline = buildOfflineSnapshot();
          uniqueMarketCache.set(cacheKey, { fetchedAt: now, ttlMs: OFFLINE_CACHE_TTL_MS, data: offline });
          return offline;
        }

        const snapshot: UniqueMarketSnapshot = {
          league: cleanLeague,
          source: liveSource,
          updatedAt: new Date().toISOString(),
          isLive: true,
          divineExRate: liveDivineExRate ?? fallbackDivine ?? null,
          priceExByName,
          popularUniqueNames: extractPopularUniqueNames(priceExByName, listingCountByName),
          ...(Object.keys(listingCountByName).length > 0 ? { listingCountByName } : {}),
        };
        uniqueMarketCache.set(cacheKey, { fetchedAt: now, ttlMs: CACHE_TTL_MS, data: snapshot });
        return snapshot;
      }

      const baseUrl =
        typeof options?.serverBaseUrl === 'string' ? options.serverBaseUrl.trim().replace(/\/+$/, '') : '';
      if (!baseUrl || (typeof window !== 'undefined' && isUnconfiguredDefaultLocalServer(baseUrl, false))) {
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
        // Only cache live snapshots on the client so transient server outages retry cleanly.
        if (validated.isLive) {
          uniqueMarketCache.set(cacheKey, { fetchedAt: now, ttlMs: CACHE_TTL_MS, data: validated });
        }
        return validated;
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      return buildOfflineSnapshot();
    }
  };

  const promise = runFetch().finally(() => {
    if (inFlightUniqueByLeague.get(cacheKey) === promise) {
      inFlightUniqueByLeague.delete(cacheKey);
    }
  });
  inFlightUniqueByLeague.set(cacheKey, promise);
  return promise;
}
