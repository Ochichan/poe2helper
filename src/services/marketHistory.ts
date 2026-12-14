import type { MarketRatesPayload } from '../types/poe2';
import type { ExchangeHour } from './gggExchange';
import {
  getLocalVault,
  migrateLegacyLocalStorageKey,
  type LocalVaultBackend,
} from './localVaultDb';

export const MARKET_HISTORY_STORAGE_KEY = 'wraeclast-ledger.market-history.v1';
export const MARKET_HISTORY_VAULT_KEY = 'points.v1';
const MAX_POINTS = 100_000;
const MAX_AGE_MS = 180 * 24 * 60 * 60 * 1_000;

export type MarketHistoryWindow = '24h' | '7d' | '30d' | 'all';
export type MarketHistoryKind = 'provider-current' | 'ggg-hourly';

export interface MarketHistoryPoint {
  itemId: string;
  nameEn: string;
  nameKo?: string;
  league: string;
  quoteCurrency: 'exalted';
  provider: string;
  observedAt: string;
  priceEx: number;
  volume: number | null;
  kind: MarketHistoryKind;
  usableForCraftCost: boolean;
}

export interface MarketHistoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function availableStorage(): MarketHistoryStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function normalizedId(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9가-힣]+/g, '-').replace(/^-|-$/g, '');
}

function validPoint(value: unknown): value is MarketHistoryPoint {
  if (!value || typeof value !== 'object') return false;
  const point = value as Partial<MarketHistoryPoint>;
  return typeof point.itemId === 'string' && point.itemId.length > 0 &&
    typeof point.nameEn === 'string' && typeof point.league === 'string' &&
    point.quoteCurrency === 'exalted' && typeof point.provider === 'string' &&
    typeof point.observedAt === 'string' && Number.isFinite(Date.parse(point.observedAt)) &&
    typeof point.priceEx === 'number' && Number.isFinite(point.priceEx) && point.priceEx > 0 &&
    (point.volume === null || (typeof point.volume === 'number' && Number.isFinite(point.volume) && point.volume >= 0)) &&
    (point.kind === 'provider-current' || point.kind === 'ggg-hourly') &&
    typeof point.usableForCraftCost === 'boolean';
}

export function marketHistoryFingerprint(point: MarketHistoryPoint): string {
  return [point.provider, point.league, point.itemId, point.quoteCurrency, point.observedAt].join('\u0000');
}

export function readMarketHistory(storage: MarketHistoryStorage | null = availableStorage()): MarketHistoryPoint[] {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(MARKET_HISTORY_STORAGE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(validPoint).sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  } catch {
    return [];
  }
}

export function mergeMarketHistory(
  current: readonly MarketHistoryPoint[],
  additions: readonly MarketHistoryPoint[],
  nowMs = Date.now(),
): MarketHistoryPoint[] {
  const byFingerprint = new Map<string, MarketHistoryPoint>();
  for (const point of [...current, ...additions]) {
    if (!validPoint(point)) continue;
    // Keep the first observation exactly as recorded; refreshing the same source/hour is idempotent.
    const fingerprint = marketHistoryFingerprint(point);
    if (!byFingerprint.has(fingerprint)) byFingerprint.set(fingerprint, point);
  }
  const cutoff = nowMs - MAX_AGE_MS;
  return [...byFingerprint.values()]
    .filter((point) => Date.parse(point.observedAt) >= cutoff)
    .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt))
    .slice(-MAX_POINTS);
}

export function persistMarketHistory(
  additions: readonly MarketHistoryPoint[],
  storage: MarketHistoryStorage | null = availableStorage(),
  nowMs = Date.now(),
): MarketHistoryPoint[] {
  const merged = mergeMarketHistory(readMarketHistory(storage), additions, nowMs);
  if (storage) {
    try {
      storage.setItem(MARKET_HISTORY_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // History is an enhancement. A full/disabled storage area must not break live prices.
    }
  }
  return merged;
}

export function marketPayloadHistoryPoints(payload: MarketRatesPayload): MarketHistoryPoint[] {
  const observedAtMs = Date.parse(payload.updatedAt);
  if (!Number.isFinite(observedAtMs)) return [];
  const observedAt = new Date(observedAtMs).toISOString();
  return payload.items.flatMap((item) => {
    if (!Number.isFinite(item.priceEx) || item.priceEx <= 0) return [];
    return [{
      itemId: normalizedId(item.id || item.nameEn || item.nameKo),
      nameEn: item.nameEn?.trim() || item.nameKo.trim(),
      nameKo: item.nameKo.trim() || undefined,
      league: payload.league,
      quoteCurrency: 'exalted' as const,
      provider: item.source?.trim() || payload.source,
      observedAt,
      priceEx: item.priceEx,
      volume: null,
      kind: 'provider-current' as const,
      usableForCraftCost: Boolean(payload.isLive && payload.league && !payload.awaitingQuotes),
    }];
  });
}

export function exchangeHourHistoryPoints(snapshot: ExchangeHour): MarketHistoryPoint[] {
  const observedAt = new Date(snapshot.hour * 1_000).toISOString();
  return Object.entries(snapshot.markets).flatMap(([itemId, quote]) => {
    if (!Number.isFinite(quote.priceEx) || quote.priceEx <= 0) return [];
    return [{
      itemId,
      nameEn: quote.nameEn,
      nameKo: quote.nameKo,
      league: snapshot.league,
      quoteCurrency: 'exalted' as const,
      provider: 'GGG Currency Exchange',
      observedAt,
      priceEx: quote.priceEx,
      volume: quote.volume,
      kind: 'ggg-hourly' as const,
      usableForCraftCost: Object.hasOwn(snapshot.quotes, quote.nameEn),
    }];
  });
}

const WINDOW_MS: Record<Exclude<MarketHistoryWindow, 'all'>, number> = {
  '24h': 24 * 60 * 60 * 1_000,
  '7d': 7 * 24 * 60 * 60 * 1_000,
  '30d': 30 * 24 * 60 * 60 * 1_000,
};

export function selectMarketHistory(
  points: readonly MarketHistoryPoint[],
  input: { league: string; itemId: string; window: MarketHistoryWindow; nowMs?: number },
): MarketHistoryPoint[] {
  const nowMs = input.nowMs ?? Date.now();
  const cutoff = input.window === 'all' ? -Infinity : nowMs - WINDOW_MS[input.window];
  return points.filter((point) => point.league === input.league && point.itemId === input.itemId &&
    Date.parse(point.observedAt) >= cutoff && Date.parse(point.observedAt) <= nowMs)
    .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
}

export function invertMarketPrice(priceEx: number): number | null {
  return Number.isFinite(priceEx) && priceEx > 0 ? 1 / priceEx : null;
}

function parsePointsArray(raw: string): MarketHistoryPoint[] | null {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(validPoint).sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  } catch {
    return null;
  }
}

export async function readMarketHistoryAsync(
  vault: LocalVaultBackend = getLocalVault(),
  legacyStorage: MarketHistoryStorage | null = availableStorage(),
): Promise<MarketHistoryPoint[]> {
  await migrateLegacyLocalStorageKey<MarketHistoryPoint[]>({
    legacyKey: MARKET_HISTORY_STORAGE_KEY,
    targetStore: 'market_history',
    targetKey: MARKET_HISTORY_VAULT_KEY,
    parse: parsePointsArray,
    storage: legacyStorage,
    vault,
  });
  const stored = await vault.get<MarketHistoryPoint[]>('market_history', MARKET_HISTORY_VAULT_KEY);
  const fromVault = Array.isArray(stored) ? stored.filter(validPoint) : [];
  const fromLegacy = readMarketHistory(legacyStorage);
  if (fromLegacy.length === 0) {
    return fromVault.sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  }
  return mergeMarketHistory(fromVault, fromLegacy);
}

export async function persistMarketHistoryAsync(
  additions: readonly MarketHistoryPoint[],
  vault: LocalVaultBackend = getLocalVault(),
  legacyStorage: MarketHistoryStorage | null = availableStorage(),
  nowMs = Date.now(),
): Promise<MarketHistoryPoint[]> {
  const existing = await readMarketHistoryAsync(vault, legacyStorage);
  const merged = mergeMarketHistory(existing, additions, nowMs);
  await vault.set('market_history', MARKET_HISTORY_VAULT_KEY, merged);
  // Keep a bounded recent slice in localStorage for instant synchronous boot hydration.
  if (legacyStorage) {
    try {
      legacyStorage.setItem(MARKET_HISTORY_STORAGE_KEY, JSON.stringify(merged.slice(-5_000)));
    } catch {
      // IndexedDB holds the full history; localStorage quota exhaustion is non-fatal.
    }
  }
  return merged;
}

export function exportMarketHistoryJson(points: readonly MarketHistoryPoint[]): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      count: points.length,
      points,
    },
    null,
    2,
  );
}

export function importMarketHistoryJson(
  raw: string,
  current: readonly MarketHistoryPoint[] = [],
  nowMs = Date.now(),
): { points: MarketHistoryPoint[]; importedCount: number; skippedCount: number } {
  const parsed = JSON.parse(raw) as unknown;
  const rows = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { points?: unknown }).points)
      ? (parsed as { points: unknown[] }).points
      : null;
  if (!rows) {
    throw new Error('유효한 시세 이력 JSON 형식이 아닙니다.');
  }
  const valid = rows.filter(validPoint);
  const merged = mergeMarketHistory(current, valid, nowMs);
  return {
    points: merged,
    importedCount: valid.length,
    skippedCount: rows.length - valid.length,
  };
}
