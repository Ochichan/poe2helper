import type { CraftSelection } from '../types/craftSelection';
import type { DisplayPreferences, Pob2BuildState } from '../types/pob2';
import type { MarketRatesPayload } from '../types/poe2';
import type { UniqueMarketSnapshot } from './marketRates';
import type { ExchangeHour } from './gggExchange';
import {
  DEFAULT_DISPLAY_PREFS,
  FALLBACK_MARKET,
  loadPersisted,
  STORAGE_KEY,
} from '../store/slices/storePersistence';
import { DEFAULT_CRAFT_OVERLAY_STATUS, type CraftOverlayStatus } from './nativeBridge';

export const CRAFT_OVERLAY_HANDOFF_KEY = 'wl.craftOverlay.handoff.v1';
export const CRAFT_OVERLAY_MARKET_KEY = 'wl.craftOverlay.market.v1';
export const CRAFT_OVERLAY_PREVIEW_KEY = 'wl.craftOverlay.webPreview.v1';
export const CRAFT_OVERLAY_PREFS_KEY = 'wl.craftOverlay.prefs.v1';
export const CRAFT_OVERLAY_HISTORY_KEY = 'wl.craftOverlay.history.v1';

export type PersistedOverlayLayoutMode = 'compare' | 'split' | 'compact';
export type PersistedOverlayRightTab = 'market' | 'craft' | 'build';
export type PersistedOverlayCraftSubTab = 'diagnosis' | 'roadmap' | 'catalog' | 'ladder';
export type PersistedOverlayCurrencyMode = 'divine' | 'exalted' | 'original';
export type PersistedOverlayRealm = 'kakao' | 'global';

export interface CraftOverlayUiPrefs {
  layoutMode?: PersistedOverlayLayoutMode;
  activeTab?: PersistedOverlayRightTab;
  craftSubTab?: PersistedOverlayCraftSubTab;
  currencyMode?: PersistedOverlayCurrencyMode;
  realm?: PersistedOverlayRealm;
  autoSearchOnPaste?: boolean;
  exchangeInstantFirst?: boolean;
  excludeOutliers?: boolean;
}

export interface AppraisalHistoryItem {
  id: string;
  name: string;
  baseType: string;
  rarity: string;
  rawText: string;
  updatedAt: number;
  lastEstimatedText?: string;
  lastEstimatedEx?: number;
}

export interface CraftOverlayHandoff {
  selection: CraftSelection;
  rawText: string;
  updatedAt: number;
}

export interface CraftOverlayMarketSnapshot {
  selectedLeague: string;
  marketRates: MarketRatesPayload;
  craftExchange?: ExchangeHour | null;
  uniqueMarketSnapshot?: UniqueMarketSnapshot | null;
  updatedAt: number;
}

export interface CraftOverlayReadOnlyContext {
  pob2State: Pob2BuildState | null;
  displayPrefs: DisplayPreferences;
  selectedLeague: string;
  marketRates: MarketRatesPayload;
  craftExchange: ExchangeHour | null;
  uniqueMarketSnapshot: UniqueMarketSnapshot | null;
}

export const OVERLAY_SHORTCUT_PRESETS = {
  default: {
    labelKo: '권장 안전값 · Alt 미사용 (Ctrl+Shift)',
    toggleShortcut: 'Ctrl+Shift+G',
    clickThroughShortcut: 'Ctrl+Shift+X',
  },
  fnSafe: {
    labelKo: '기능키 안전값 · Alt 미사용 (Ctrl+Shift+F)',
    toggleShortcut: 'Ctrl+Shift+F8',
    clickThroughShortcut: 'Ctrl+Shift+F9',
  },
  imeSafe: {
    labelKo: '호환 프리셋 (Ctrl+Alt)',
    toggleShortcut: 'Ctrl+Alt+G',
    clickThroughShortcut: 'Ctrl+Alt+X',
  },
} as const;

export function overlayShortcutUsesAlt(combo: string): boolean {
  return combo
    .split('+')
    .map((part) => part.trim().toUpperCase())
    .some((part) => part === 'ALT' || part === 'OPTION');
}

export function clampOverlayOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CRAFT_OVERLAY_STATUS.opacity;
  return Math.min(1, Math.max(0.35, Math.round(value * 100) / 100));
}

export function validateOverlayShortcutInput(
  raw: string,
  platform: CraftOverlayStatus['platform'] = 'windows',
): { ok: true; normalized: string } | { ok: false; errorKo: string } {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) {
    return { ok: false, errorKo: '단축키 조합이 비어 있거나 너무 깁니다.' };
  }
  const parts = trimmed
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 3) {
    return {
      ok: false,
      errorKo: '게임 조작·복사/붙여넣기와 겹치지 않도록 보조키 2개 이상(예: Ctrl+Shift+G, Ctrl+Shift+F8)을 포함하세요.',
    };
  }
  let hasCtrl = false;
  let hasAlt = false;
  let hasShift = false;
  let hasSuper = false;
  let keyToken: string | null = null;

  for (const part of parts) {
    const upper = part.toUpperCase();
    if (upper === 'CTRL' || upper === 'CONTROL') {
      hasCtrl = true;
    } else if (upper === 'ALT' || upper === 'OPTION') {
      hasAlt = true;
    } else if (upper === 'SHIFT') {
      hasShift = true;
    } else if (upper === 'CMD' || upper === 'COMMAND' || upper === 'META' || upper === 'SUPER' || upper === 'WIN') {
      hasSuper = true;
    } else {
      if (keyToken !== null) {
        return { ok: false, errorKo: `단축키에는 일반 키를 하나만 지정할 수 있습니다: ${trimmed}` };
      }
      if (/^[A-Z0-9]$/.test(upper)) {
        keyToken = upper;
      } else if (/^F([1-9]|1[0-2])$/.test(upper)) {
        keyToken = upper;
      } else {
        return {
          ok: false,
          errorKo: `지원하지 않는 키입니다(${part}). 영문 A~Z, 숫자 0~9, F1~F12 중 하나를 입력하세요.`,
        };
      }
    }
  }

  if (!keyToken) {
    return { ok: false, errorKo: '보조키 외에 영문(A~Z), 숫자(0~9), 또는 기능키(F1~F12)를 지정하세요.' };
  }
  const mods: string[] = [];
  if (hasCtrl) mods.push('Ctrl');
  if (hasAlt) mods.push('Alt');
  if (hasShift) mods.push('Shift');
  if (hasSuper) mods.push(platform === 'macos' ? 'Cmd' : 'Super');
  if (mods.length < 2) {
    return { ok: false, errorKo: '서로 다른 보조키를 2개 이상 조합하세요 (예: Ctrl+Shift+G).' };
  }
  return { ok: true, normalized: `${mods.join('+')}+${keyToken}` };
}

export function saveCraftOverlayHandoff(handoff: Omit<CraftOverlayHandoff, 'updatedAt'>): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: CraftOverlayHandoff = { ...handoff, updatedAt: Date.now() };
    window.localStorage.setItem(CRAFT_OVERLAY_HANDOFF_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors in restricted webviews.
  }
}

export function loadCraftOverlayHandoff(): CraftOverlayHandoff | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CRAFT_OVERLAY_HANDOFF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CraftOverlayHandoff>;
    if (!parsed || typeof parsed !== 'object' || !parsed.selection) return null;
    const sel = parsed.selection;
    if (typeof sel.baseId !== 'string' || typeof sel.ilvl !== 'number' || !Array.isArray(sel.targetModIds)) {
      return null;
    }
    return {
      selection: {
        baseId: sel.baseId,
        ilvl: sel.ilvl,
        targetModIds: sel.targetModIds.filter((id): id is string => typeof id === 'string'),
      },
      rawText: typeof parsed.rawText === 'string' ? parsed.rawText : '',
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

export function saveCraftOverlayMarketSnapshot(
  selectedLeague: string,
  marketRates: MarketRatesPayload,
  craftExchange: ExchangeHour | null = null,
  uniqueMarketSnapshot: UniqueMarketSnapshot | null = null,
): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: CraftOverlayMarketSnapshot = {
      selectedLeague,
      marketRates,
      craftExchange,
      uniqueMarketSnapshot,
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(CRAFT_OVERLAY_MARKET_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors.
  }
}

export function loadCraftOverlayMarketSnapshot(): CraftOverlayMarketSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CRAFT_OVERLAY_MARKET_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CraftOverlayMarketSnapshot>;
    if (typeof parsed.selectedLeague !== 'string' || !parsed.marketRates || !Array.isArray(parsed.marketRates.items)) {
      return null;
    }
    return {
      selectedLeague: parsed.selectedLeague,
      marketRates: parsed.marketRates,
      craftExchange: parsed.craftExchange ?? null,
      uniqueMarketSnapshot: parsed.uniqueMarketSnapshot ?? null,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Reads main-window build, display preferences, and live market state without ever mutating STORAGE_KEY.
 */
export function readPersistedOverlayContext(): CraftOverlayReadOnlyContext {
  const persisted = loadPersisted();
  const market = loadCraftOverlayMarketSnapshot();
  return {
    pob2State: persisted.pob2State ?? null,
    displayPrefs: { ...DEFAULT_DISPLAY_PREFS, ...persisted.displayPrefs },
    selectedLeague: market?.selectedLeague ?? FALLBACK_MARKET.league,
    marketRates: market?.marketRates ?? FALLBACK_MARKET,
    craftExchange: market?.craftExchange ?? null,
    uniqueMarketSnapshot: market?.uniqueMarketSnapshot ?? null,
  };
}

export function loadWebPreviewOverlayStatus(): CraftOverlayStatus {
  if (typeof window === 'undefined') return { ...DEFAULT_CRAFT_OVERLAY_STATUS, open: true, visible: true };
  try {
    const raw = window.localStorage.getItem(CRAFT_OVERLAY_PREVIEW_KEY);
    if (!raw) return { ...DEFAULT_CRAFT_OVERLAY_STATUS, open: true, visible: true };
    const parsed = JSON.parse(raw) as Partial<CraftOverlayStatus>;
    return {
      ...DEFAULT_CRAFT_OVERLAY_STATUS,
      ...parsed,
      open: true,
      visible: true,
      opacity: clampOverlayOpacity(parsed.opacity ?? DEFAULT_CRAFT_OVERLAY_STATUS.opacity),
      platform: 'web',
    };
  } catch {
    return { ...DEFAULT_CRAFT_OVERLAY_STATUS, open: true, visible: true };
  }
}

export function saveWebPreviewOverlayStatus(status: CraftOverlayStatus): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CRAFT_OVERLAY_PREVIEW_KEY, JSON.stringify(status));
  } catch {
    // Ignore storage quota errors.
  }
}

export function isOverlayStorageSyncKey(key: string | null): boolean {
  return key === null || key === STORAGE_KEY || key === CRAFT_OVERLAY_HANDOFF_KEY || key === CRAFT_OVERLAY_MARKET_KEY;
}

export const CRAFT_OVERLAY_HANDOFF_EVENT = 'wl:craft-overlay-handoff';
let pendingMainGuideRawText: string | null = null;

export function setPendingMainGuideHandoff(rawText: string): void {
  pendingMainGuideRawText = rawText;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CRAFT_OVERLAY_HANDOFF_EVENT));
  }
}

export function takePendingMainGuideHandoff(): string | null {
  const value = pendingMainGuideRawText;
  pendingMainGuideRawText = null;
  return value;
}

export function loadCraftOverlayUiPrefs(): CraftOverlayUiPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CRAFT_OVERLAY_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<CraftOverlayUiPrefs>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: CraftOverlayUiPrefs = {};
    if (parsed.layoutMode === 'compare' || parsed.layoutMode === 'split' || parsed.layoutMode === 'compact') {
      out.layoutMode = parsed.layoutMode;
    }
    if (parsed.activeTab === 'market' || parsed.activeTab === 'craft' || parsed.activeTab === 'build') {
      out.activeTab = parsed.activeTab;
    }
    if (
      parsed.craftSubTab === 'diagnosis' ||
      parsed.craftSubTab === 'roadmap' ||
      parsed.craftSubTab === 'catalog' ||
      parsed.craftSubTab === 'ladder'
    ) {
      out.craftSubTab = parsed.craftSubTab;
    }
    if (parsed.currencyMode === 'divine' || parsed.currencyMode === 'exalted' || parsed.currencyMode === 'original') {
      out.currencyMode = parsed.currencyMode;
    }
    if (parsed.realm === 'kakao' || parsed.realm === 'global') {
      out.realm = parsed.realm;
    }
    if (typeof parsed.autoSearchOnPaste === 'boolean') {
      out.autoSearchOnPaste = parsed.autoSearchOnPaste;
    }
    if (typeof parsed.exchangeInstantFirst === 'boolean') {
      out.exchangeInstantFirst = parsed.exchangeInstantFirst;
    }
    if (typeof parsed.excludeOutliers === 'boolean') {
      out.excludeOutliers = parsed.excludeOutliers;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCraftOverlayUiPrefs(patch: Partial<CraftOverlayUiPrefs>): void {
  if (typeof window === 'undefined') return;
  try {
    const next = { ...loadCraftOverlayUiPrefs(), ...patch };
    window.localStorage.setItem(CRAFT_OVERLAY_PREFS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in restricted webviews.
  }
}

const MAX_APPRAISAL_HISTORY = 8;

export function loadAppraisalHistory(): AppraisalHistoryItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CRAFT_OVERLAY_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is AppraisalHistoryItem =>
          Boolean(entry && typeof entry === 'object') &&
          typeof (entry as AppraisalHistoryItem).rawText === 'string' &&
          typeof (entry as AppraisalHistoryItem).name === 'string',
      )
      .slice(0, MAX_APPRAISAL_HISTORY);
  } catch {
    return [];
  }
}

export function recordAppraisalHistory(entry: Omit<AppraisalHistoryItem, 'id' | 'updatedAt'>): AppraisalHistoryItem[] {
  const normalized = entry.rawText.trim();
  if (!normalized) return loadAppraisalHistory();
  const existing = loadAppraisalHistory();
  const identityKey = `${(entry.name || entry.baseType || '').trim().toLowerCase()}::${(entry.baseType || '').trim().toLowerCase()}`;
  const prevMatch = existing.find((item) => item.rawText.trim() === normalized);
  const deduped = existing.filter((item) => {
    if (item.rawText.trim() === normalized) return false;
    const itemKey = `${(item.name || item.baseType || '').trim().toLowerCase()}::${(item.baseType || '').trim().toLowerCase()}`;
    return identityKey === '::' || itemKey !== identityKey;
  });
  const next: AppraisalHistoryItem[] = [
    {
      id: prevMatch?.id ?? `hist-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: entry.name || entry.baseType || '아이템',
      baseType: entry.baseType || '',
      rarity: entry.rarity || 'Rare',
      rawText: normalized,
      updatedAt: Date.now(),
      ...(entry.lastEstimatedText ?? prevMatch?.lastEstimatedText
        ? { lastEstimatedText: entry.lastEstimatedText ?? prevMatch?.lastEstimatedText }
        : {}),
      ...(entry.lastEstimatedEx ?? prevMatch?.lastEstimatedEx
        ? { lastEstimatedEx: entry.lastEstimatedEx ?? prevMatch?.lastEstimatedEx }
        : {}),
    },
    ...deduped,
  ].slice(0, MAX_APPRAISAL_HISTORY);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CRAFT_OVERLAY_HISTORY_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors.
    }
  }
  return next;
}

export function updateAppraisalHistoryEstimate(
  rawText: string,
  estimatedText: string,
  estimatedEx?: number | null,
): AppraisalHistoryItem[] {
  const normalized = rawText.trim();
  if (!normalized || !estimatedText.trim()) return loadAppraisalHistory();
  const existing = loadAppraisalHistory();
  let changed = false;
  const cleanEx =
    typeof estimatedEx === 'number' && Number.isFinite(estimatedEx) && estimatedEx > 0
      ? Math.round(estimatedEx * 10) / 10
      : undefined;
  const next = existing.map((item) => {
    if (item.rawText.trim() !== normalized) return item;
    if (item.lastEstimatedText === estimatedText && item.lastEstimatedEx === (cleanEx ?? item.lastEstimatedEx)) {
      return item;
    }
    changed = true;
    return {
      ...item,
      lastEstimatedText: estimatedText,
      ...(cleanEx !== undefined ? { lastEstimatedEx: cleanEx } : {}),
    };
  });
  if (changed && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CRAFT_OVERLAY_HISTORY_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors.
    }
  }
  return next;
}

export function clearAppraisalHistory(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CRAFT_OVERLAY_HISTORY_KEY);
  } catch {
    // Ignore storage errors.
  }
}
