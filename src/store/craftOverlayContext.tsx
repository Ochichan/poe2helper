import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
  const statusRef = useRef<CraftOverlayStatus>(DEFAULT_CRAFT_OVERLAY_STATUS);
  const inFlightRef = useRef(0);
  const seqRef = useRef(0);
  const [busy, setBusy] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const commitStatus = useCallback((next: CraftOverlayStatus, syncError = true) => {
    statusRef.current = next;
    setStatus(next);
    if (syncError) {
      setLastError(next.shortcutError ?? null);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!supported) return;
    const mySeq = ++seqRef.current;
    try {
      const next = await getCraftOverlayStatus();
      if (mySeq === seqRef.current) {
        commitStatus(next, true);
      }
    } catch (err) {
      if (mySeq === seqRef.current) {
        setLastError(err instanceof Error ? err.message : String(err));
      }
    }
  }, [supported, commitStatus]);

  useEffect(() => {
    if (!supported) return;
    let active = true;
    let unsub: (() => void) | null = null;
    const initSeq = ++seqRef.current;
    void subscribeCraftOverlayState((next) => {
      if (!active) return;
      // Push events from Rust represent the latest authoritative overlay state.
      seqRef.current += 1;
      commitStatus(next, true);
    }).then((off) => {
      if (!active) off();
      else unsub = off;
    });
    void getCraftOverlayStatus()
      .then((next) => {
        if (active && initSeq === seqRef.current) {
          commitStatus(next, true);
        }
      })
      .catch(() => {
        // Non-fatal on startup; state listener stays active.
      });
    return () => {
      active = false;
      unsub?.();
    };
  }, [supported, commitStatus]);

  const runAction = useCallback(
    async (fn: () => Promise<CraftOverlayStatus>): Promise<CraftOverlayStatus> => {
      if (!supported) return statusRef.current;
      inFlightRef.current += 1;
      const mySeq = ++seqRef.current;
      setBusy(true);
      setLastError(null);
      try {
        const next = await fn();
        if (mySeq === seqRef.current) {
          commitStatus(next, true);
        }
        return next;
      } catch (err) {
        if (mySeq === seqRef.current) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
        return statusRef.current;
      } finally {
        inFlightRef.current = Math.max(0, inFlightRef.current - 1);
        if (inFlightRef.current === 0) setBusy(false);
      }
    },
    [supported, commitStatus],
  );

  const toggle = useCallback(() => runAction(() => toggleCraftOverlay()), [runAction]);
  const setOpen = useCallback((open: boolean) => runAction(() => setCraftOverlayOpen(open)), [runAction]);
  const updateConfig = useCallback(
    (update: CraftOverlayUpdate) => runAction(() => updateCraftOverlayConfig(update)),
    [runAction],
  );
  const resetBounds = useCallback(() => runAction(() => resetCraftOverlayBounds()), [runAction]);
  const clearError = useCallback(() => setLastError(null), []);

  const value = useMemo<CraftOverlayController>(
    () => ({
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
    }),
    [supported, status, busy, lastError, clearError, refresh, toggle, setOpen, updateConfig, resetBounds],
  );

  return <CraftOverlayContext.Provider value={value}>{children}</CraftOverlayContext.Provider>;
}

export function useCraftOverlay(): CraftOverlayController {
  return useContext(CraftOverlayContext);
}
