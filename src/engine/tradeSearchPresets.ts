import type { TradeWeightObjective } from './buildTradeEngine';
import type { Trade2Realm } from '../services/trade2Client';
import type { GearSlotId } from '../types/pob2';

export const TRADE_SEARCH_PRESETS_KEY = 'wraeclast_trade_search_presets_v1';
export const MAX_TRADE_SEARCH_PRESETS = 20;

export interface TradeSearchPreset {
  id: string;
  nameKo: string;
  league: string;
  slotId: GearSlotId;
  objective: TradeWeightObjective;
  maxPrice: number;
  priceCurrency: 'exalted' | 'divine';
  realm: Trade2Realm;
  securableOnly: boolean;
  updatedAt: string;
}

export interface TradeSearchPresetStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const slots = new Set<GearSlotId>([
  'weapon', 'offhand', 'helmet', 'body_armour', 'gloves',
  'boots', 'amulet', 'ring_1', 'ring_2', 'belt',
]);

function valid(row: unknown): row is TradeSearchPreset {
  if (!row || typeof row !== 'object') return false;
  const value = row as Partial<TradeSearchPreset>;
  return typeof value.id === 'string' && value.id.length > 0
    && typeof value.nameKo === 'string' && value.nameKo.length > 0
    && typeof value.league === 'string' && value.league.length > 0
    && typeof value.slotId === 'string' && slots.has(value.slotId as GearSlotId)
    && ['balanced', 'dps', 'ehp'].includes(value.objective ?? '')
    && typeof value.maxPrice === 'number' && Number.isFinite(value.maxPrice) && value.maxPrice > 0
    && (value.priceCurrency === 'exalted' || value.priceCurrency === 'divine')
    && (value.realm === 'kakao' || value.realm === 'global')
    && typeof value.securableOnly === 'boolean'
    && typeof value.updatedAt === 'string' && Number.isFinite(Date.parse(value.updatedAt));
}

function browserStorage(): TradeSearchPresetStorage | null {
  if (typeof window === 'undefined') return null;
  try { return window.localStorage; } catch { return null; }
}

export function loadTradeSearchPresets(
  storage: TradeSearchPresetStorage | null = browserStorage(),
): TradeSearchPreset[] {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(TRADE_SEARCH_PRESETS_KEY) ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(valid)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, MAX_TRADE_SEARCH_PRESETS);
  } catch {
    return [];
  }
}

export function saveTradeSearchPreset(
  preset: TradeSearchPreset,
  storage: TradeSearchPresetStorage | null = browserStorage(),
): TradeSearchPreset[] {
  if (!valid(preset)) throw new Error('저장할 거래 검색 조건이 올바르지 않습니다.');
  if (!storage) throw new Error('이 환경에서는 거래 검색 조건을 저장할 수 없습니다.');
  const next = [preset, ...loadTradeSearchPresets(storage).filter((row) => row.id !== preset.id)]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_TRADE_SEARCH_PRESETS);
  try {
    storage.setItem(TRADE_SEARCH_PRESETS_KEY, JSON.stringify(next));
  } catch {
    throw new Error('브라우저 저장 공간이 부족해 거래 검색 조건을 저장하지 못했습니다.');
  }
  return next;
}
