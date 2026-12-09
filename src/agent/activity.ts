import { useSyncExternalStore } from 'react';

export interface AgentActivity {
  command: string;
  at: number;
}

// Module state so frequent agent calls only re-render the status indicator.
let last: AgentActivity | null = null;
const listeners = new Set<() => void>();

export function recordAgentActivity(command: string, nowMs: number): void {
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

export function useAgentActivity(): AgentActivity | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
