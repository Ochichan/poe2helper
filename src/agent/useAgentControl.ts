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
    return window.localStorage.getItem(ENABLED_KEY) !== 'off';
  } catch {
    return true;
  }
}

export interface AgentControl {
  /** False in a web browser: the local control port exists only in the desktop app. */
  supported: boolean;
  enabled: boolean;
  setEnabled(enabled: boolean): void;
  /** The local port the `wl` CLI connects to, once the listener is up. */
  port: number | null;
  error: string | null;
}

/**
 * Lets the `wl` CLI drive this app: answers each request forwarded by the desktop shell with the
 * command registry, and records app activity as events an agent can follow.
 */
export function useAgentControl(store: AppStore): AgentControl {
  const storeRef = useRef(store);
  storeRef.current = store;
  // The command registry loads only in the desktop app with control enabled, so the web build
  // and a player who turned the feature off do not download or run it.
  const [runtime, setRuntime] = useState<AgentRuntime | null>(null);

  const [enabled, setEnabledState] = useState<boolean>(readEnabled);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const [port, setPort] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped to try opening the port again after a failed start.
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
            // A reply that cannot be delivered means the caller already gave up; it gets a timeout.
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
          // Turned off while the port was opening: the stop sent at that moment can reach the
          // shell before the port exists and find nothing to close, so close it now. When the
          // effect only restarted, control is still on and the next run reuses this port.
          if (!enabledRef.current) void stopAgentControl();
          return;
        }
        setPort(info.port);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        // The usual cause is another window of this app holding the CLI connection. Try again
        // later, so this window takes over once that one has closed.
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
      window.localStorage.setItem(ENABLED_KEY, next ? 'on' : 'off');
    } catch {
      // The setting still applies for this session.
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
