import type { MarketRateEntry } from '../types/poe2';

export const NINJA_EXTRA_MARKETS: Record<string, { category: MarketRateEntry['category']; endpoint: string }>;
export function parseNinjaMarketRows(payload: unknown, type: string): MarketRateEntry[];
export function marketReadFailed(payload: unknown, rows: MarketRateEntry[]): boolean;
