import { commanderRemainingSec, formatDuration } from '../engine/telemetryEngine';
import { useNowSec } from '../services/clock';
import type { CommanderSlot } from '../types/poe2';

// Leaf components that own the once-per-second re-render, so the rest of the app stays idle.

export function ZoneElapsed({ enteredAt }: { enteredAt: number }) {
  const nowSec = useNowSec();
  return <>{formatDuration(Math.max(0, nowSec - Math.floor(enteredAt / 1000)))}</>;
}

export function CommanderCountdown({ commander }: { commander: CommanderSlot }) {
  const nowSec = useNowSec();
  return <>{formatDuration(commanderRemainingSec(commander, nowSec * 1000))}</>;
}

/** Whole-percent progress of a dispatch: 0 while idle, 100 once it can be claimed. */
export function useCommanderProgressPct(commander: CommanderSlot): number {
  const nowSec = useNowSec();
  if (commander.status === 'ready_to_claim') return 100;
  if (commander.status !== 'active') return 0;
  const remaining = commanderRemainingSec(commander, nowSec * 1000);
  const duration = Math.max(commander.durationSec, 1);
  return Math.min(100, Math.round(((duration - remaining) / duration) * 100));
}
