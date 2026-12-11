import { appStorage } from '../services/appStorage';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  replyAgentRequest,
  startAgentControl,
  stopAgentControl,
  subscribeAgentRequests,
} from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { recordAgentActivity } from './activity';
import type { AgentRuntime } from './runtime';

const ENABLED_KEY = 'wraeclast_agent_control';

function readEnabled(): boolean {
  try {
    return appStorage().getItem(ENABLED_KEY) === 'on';
  } catch {
    return false;
  }
}

export interface AgentControl {
  supported: boolean;
  enabled: boolean;
  setEnabled(enabled: boolean): void;
  port: number | null;
  error: string | null;
}

export function useAgentControl(store: AppStore): AgentControl {
  const storeRef = useRef(store);
  storeRef.current = store;
  // Lazy-loaded only in desktop builds when control is enabled.
  const [runtime, setRuntime] = useState<AgentRuntime | null>(null);

  const [enabled, setEnabledState] = useState<boolean>(readEnabled);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const [port, setPort] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const supported = store.isDesktop;

  useEffect(() => runtime?.observeLogEvents(store.recentEvents), [runtime, store.recentEvents]);
  useEffect(() => runtime?.observeNotice(store.toastMessage), [runtime, store.toastMessage]);
  useEffect(() => runtime?.observeCommanders(store.commanders, Date.now()), [runtime, store.commanders]);

  useEffect(() => {
    if (!supported || !enabled || runtime) return;
    let cancelled = false;
    import('./runtime')
      .then(({ createAgentRuntime }) => {
        if (!cancelled) setRuntime(createAgentRuntime(() => storeRef.current));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [supported, enabled, runtime]);

  useEffect(() => {
    if (!supported || !enabled || !runtime) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    let retryTimer: number | null = null;
    void (async () => {
      try {
        const off = await subscribeAgentRequests(({ id, request }) => {
          void runtime
            .handle(request)
            .then((reply) => {
              const name = (request as { command?: unknown } | null)?.command;
              if (typeof name === 'string') recordAgentActivity(name, Date.now());
              return replyAgentRequest(id, JSON.stringify(reply));
            })
            // Ignore undeliverable replies (caller already timed out).
            .catch(() => {});
        });
        if (cancelled) {
          off();
          return;
        }
        unlisten = off;
        // Listen first, then open the port, so no request arrives before the app can answer it.
        const info = await startAgentControl();
        if (cancelled) {
          // Close port if disabled mid-start; reuse it on effect restart.
          if (!enabledRef.current) void stopAgentControl();
          return;
        }
        setPort(info.port);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        // Retry in case another app window currently holds the port.
        retryTimer = window.setTimeout(() => setAttempt((count) => count + 1), 10_000);
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [supported, enabled, runtime, attempt]);

  const setEnabled = useCallback((next: boolean) => {
    try {
      appStorage().setItem(ENABLED_KEY, next ? 'on' : 'off');
    } catch {
    }
    setEnabledState(next);
    if (!next) {
      setPort(null);
      setError(null);
      void stopAgentControl();
    }
  }, []);

  return { supported, enabled, setEnabled, port, error };
}
