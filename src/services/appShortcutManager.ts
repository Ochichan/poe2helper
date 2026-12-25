/**
 * Opt-in Focus-Only App Shortcut Manager (WP-15, GGG ToS 3.30.0 compliant).
 *
 * Security & ToS invariants:
 *  - Default OFF (`enabled: false`) until the user explicitly enables shortcuts in settings.
 *  - Strictly navigates/focuses views inside Wraeclast Ledger (Compact HUD, Appraisal, Cheatsheet, Map Ledger).
 *  - NEVER reads the clipboard, NEVER captures the screen, and NEVER sends any input to PoE 2.
 */

export type AppShortcutAction =
  | 'focus_appraisal'
  | 'focus_craft_guide'
  | 'toggle_compact_hud'
  | 'open_cheatsheet'
  | 'focus_map_ledger';

export interface AppShortcutConfig {
  enabled: boolean;
  bindings: Record<AppShortcutAction, string>;
}

const STORAGE_KEY = 'wl.shortcuts.focusOnly.v1';
export const APP_SHORTCUTS_CHANGED_EVENT = 'wl:shortcuts-changed';

export const DEFAULT_APP_SHORTCUT_CONFIG: AppShortcutConfig = {
  enabled: false,
  bindings: {
    focus_appraisal: 'Alt+Shift+A',
    focus_craft_guide: 'Alt+Shift+R',
    toggle_compact_hud: 'Alt+Shift+H',
    open_cheatsheet: 'Alt+Shift+C',
    focus_map_ledger: 'Alt+Shift+M',
  },
};

export const SHORTCUT_ACTION_LABELS_KO: Record<AppShortcutAction, { labelKo: string; descKo: string }> = {
  focus_appraisal: {
    labelKo: '거래소·아이템 감정 화면 전환',
    descKo: '앱 내 감정 입력창으로 즉시 이동합니다 (클립보드 자동 읽기 없음, Ctrl+V 직접 붙여넣기).',
  },
  focus_craft_guide: {
    labelKo: '친절한 제작 가이드 화면 전환',
    descKo: '베이스 스펙 천장·가치 사다리·단계별 제작 가이드 화면으로 즉시 이동합니다.',
  },
  toggle_compact_hud: {
    labelKo: '미니 창 (HUD) 전환',
    descKo: '세컨드 모니터·최소 폭 한 줄 미니 창(HUD)으로 전환합니다.',
  },
  open_cheatsheet: {
    labelKo: '공략 치트시트 화면 열기',
    descKo: '공략 치트시트(보스 최대 피격·제작 참고) 화면 열기',
  },
  focus_map_ledger: {
    labelKo: '맵 파밍 장부·수익 대시보드',
    descKo: '경로석·석판 붙여넣기 및 덤프 수익 정산 화면으로 이동합니다.',
  },
};

export function loadAppShortcutConfig(): AppShortcutConfig {
  if (typeof window === 'undefined') return DEFAULT_APP_SHORTCUT_CONFIG;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_APP_SHORTCUT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<AppShortcutConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      bindings: {
        ...DEFAULT_APP_SHORTCUT_CONFIG.bindings,
        ...parsed.bindings,
      },
    };
  } catch {
    return DEFAULT_APP_SHORTCUT_CONFIG;
  }
}

export function saveAppShortcutConfig(config: AppShortcutConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors.
  }
  window.dispatchEvent(new CustomEvent(APP_SHORTCUTS_CHANGED_EVENT, { detail: config }));
}

export function normalizeComboFromEvent(
  ev: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'key'> & { code?: string },
): string {
  const parts: string[] = [];
  if (ev.ctrlKey) parts.push('Ctrl');
  if (ev.altKey) parts.push('Alt');
  if (ev.shiftKey) parts.push('Shift');
  if (ev.metaKey) parts.push('Meta');
  // Prefer physical key code for ASCII letters/digits so macOS Option+Shift and Korean IME match cleanly.
  let k: string;
  if (ev.code && /^Key[A-Z]$/.test(ev.code)) {
    k = ev.code.slice(3);
  } else if (ev.code && /^Digit[0-9]$/.test(ev.code)) {
    k = ev.code.slice(5);
  } else {
    k = ev.key.length === 1 ? ev.key.toUpperCase() : ev.key;
  }
  if (!['Control', 'Alt', 'Shift', 'Meta'].includes(k)) parts.push(k);
  return parts.join('+');
}

export function matchFocusShortcutAction(
  config: AppShortcutConfig,
  ev: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'key'> & { code?: string },
): AppShortcutAction | null {
  if (!config.enabled) return null;
  const combo = normalizeComboFromEvent(ev);
  for (const [action, binding] of Object.entries(config.bindings) as Array<[AppShortcutAction, string]>) {
    if (binding && binding.toLowerCase() === combo.toLowerCase()) {
      return action;
    }
  }
  return null;
}
