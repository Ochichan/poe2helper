import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  DEFAULT_CRAFT_OVERLAY_STATUS,
  getCraftOverlayStatus,
  isTauriRuntime,
  resetCraftOverlayBounds,
  setCraftOverlayOpen,
  subscribeCraftOverlayState,
  toggleCraftOverlay,
  updateCraftOverlayConfig,
  type CraftOverlayStatus,
  type CraftOverlayUpdate,
} from '../services/nativeBridge';

export interface CraftOverlayController {
  supported: boolean;
  status: CraftOverlayStatus;
  busy: boolean;
  lastError: string | null;
  clearError: () => void;
  refresh: () => Promise<void>;
  toggle: () => Promise<CraftOverlayStatus>;
  setOpen: (open: boolean) => Promise<CraftOverlayStatus>;
  updateConfig: (update: CraftOverlayUpdate) => Promise<CraftOverlayStatus>;
  resetBounds: () => Promise<CraftOverlayStatus>;
}

const FALLBACK_CONTROLLER: CraftOverlayController = {
  supported: false,
  status: DEFAULT_CRAFT_OVERLAY_STATUS,
  busy: false,
  lastError: null,
  clearError: () => {},
  refresh: async () => {},
  toggle: async () => DEFAULT_CRAFT_OVERLAY_STATUS,
  setOpen: async () => DEFAULT_CRAFT_OVERLAY_STATUS,
  updateConfig: async (update) => ({ ...DEFAULT_CRAFT_OVERLAY_STATUS, ...update }),
  resetBounds: async () => DEFAULT_CRAFT_OVERLAY_STATUS,
};

const CraftOverlayContext = createContext<CraftOverlayController>(FALLBACK_CONTROLLER);

export function CraftOverlayProvider({ children }: { children: ReactNode }) {
  const supported = isTauriRuntime();
  const [status, setStatus] = useState<CraftOverlayStatus>(DEFAULT_CRAFT_OVERLAY_STATUS);
  const [busy, setBusy] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!supported) return;
    const next = await getCraftOverlayStatus();
    setStatus(next);
  }, [supported]);

  useEffect(() => {
    if (!supported) return;
    let active = true;
    let unsub: (() => void) | null = null;
    void getCraftOverlayStatus().then((next) => {
      if (active) setStatus(next);
    });
    void subscribeCraftOverlayState((next) => {
      if (active) {
        setStatus(next);
        setLastError(next.shortcutError ?? null);
      }
    }).then((off) => {
      if (!active) off();
      else unsub = off;
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [supported]);

  const runAction = useCallback(
    async (fn: () => Promise<CraftOverlayStatus>): Promise<CraftOverlayStatus> => {
      if (!supported) return status;
      setBusy(true);
      setLastError(null);
      try {
        const next = await fn();
        setStatus(next);
        if (next.shortcutError) setLastError(next.shortcutError);
        return next;
      } catch (err) {
        setLastError(String(err));
        return status;
      } finally {
        setBusy(false);
      }
    },
    [supported, status],
  );

  const toggle = useCallback(() => runAction(() => toggleCraftOverlay()), [runAction]);
  const setOpen = useCallback((open: boolean) => runAction(() => setCraftOverlayOpen(open)), [runAction]);
  const updateConfig = useCallback(
    (update: CraftOverlayUpdate) => runAction(() => updateCraftOverlayConfig(update)),
    [runAction],
  );
  const resetBounds = useCallback(() => runAction(() => resetCraftOverlayBounds()), [runAction]);
  const clearError = useCallback(() => setLastError(null), []);

  return (
    <CraftOverlayContext.Provider
      value={{
        supported,
        status,
        busy,
        lastError,
        clearError,
        refresh,
        toggle,
        setOpen,
        updateConfig,
        resetBounds,
      }}
    >
      {children}
    </CraftOverlayContext.Provider>
  );
}

export function useCraftOverlay(): CraftOverlayController {
  return useContext(CraftOverlayContext);
}
