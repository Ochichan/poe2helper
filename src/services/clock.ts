import { useSyncExternalStore } from 'react';

// One shared 1 Hz clock. Only components that call useNowSec re-render on a tick,
// and the timer stops while the window is hidden or nothing is subscribed.
const listeners = new Set<() => void>();
let timer: number | null = null;
let nowSec = Math.floor(Date.now() / 1000);

function emitIfChanged(): void {
  const next = Math.floor(Date.now() / 1000);
  if (next === nowSec) return;
  nowSec = next;
  for (const listener of listeners) listener();
}

function scheduleNextTick(): void {
  // Align to the wall-clock second so the display never skips or repeats a value.
  const delay = 1000 - (Date.now() % 1000) + 4;
  timer = window.setTimeout(() => {
    emitIfChanged();
    scheduleNextTick();
  }, delay);
}

function start(): void {
  if (timer !== null || document.hidden) return;
  emitIfChanged();
  scheduleNextTick();
}

function stop(): void {
  if (timer === null) return;
  window.clearTimeout(timer);
  timer = null;
}

function handleVisibilityChange(): void {
  if (document.hidden) stop();
  else if (listeners.size > 0) start();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', handleVisibilityChange);
    start();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stop();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
}

function getSnapshot(): number {
  // While the timer is stopped the cached second can be stale, so read the clock directly.
  if (timer === null) nowSec = Math.floor(Date.now() / 1000);
  return nowSec;
}

/** Current Unix time in whole seconds, updated once per second while the window is visible. */
export function useNowSec(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
