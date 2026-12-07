import { useSyncExternalStore } from 'react';

export interface AgentActivity {
  command: string;
  at: number;
}

// Kept outside React state on purpose: an agent may call several times a second, and only the
// small status indicator should re-render for that, not the whole app.
let last: AgentActivity | null = null;
const listeners = new Set<() => void>();

export function recordAgentActivity(command: string, nowMs: number): void {
  // One notification per second for a repeated command is enough for a status light.
  if (last && last.command === command && nowMs - last.at < 1000) return;
  last = { command, at: nowMs };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => last;

/** The most recent command an agent sent, or null when none arrived yet. */
export function useAgentActivity(): AgentActivity | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
