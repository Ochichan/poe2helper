import type { CampaignRewardStep, CommanderSlot, MapRunRecord } from '../types/poe2';
import { classifyZone } from './clientLogParser';

export interface MappingTelemetrySummary {
  totalMaps: number;
  mapsPerHour: number;
  avgMapSec: number;
  avgHideoutSec: number;
  hideoutLavaPct: number;
  totalDeaths: number;
  totalActiveSec: number;
}

export function createCompletedMapRun(input: {
  id: string;
  zone: string;
  timestamp: string;
  durationSec: number;
  hideoutBeforeSec: number;
  deaths: number;
  isTrial: boolean;
}): MapRunRecord | null {
  if (input.isTrial || !classifyZone(input.zone).isMap) return null;
  return {
    id: input.id,
    zone: input.zone,
    // Client.txt does not expose the consumed Waystone tier on hideout return.
    tier: 0,
    startedAt: input.timestamp,
    durationSec: input.durationSec,
    hideoutBeforeSec: input.hideoutBeforeSec,
    deaths: input.deaths,
    completed: true,
  };
}

export function computeMappingTelemetry(runs: MapRunRecord[]): MappingTelemetrySummary {
  if (runs.length === 0) {
    return {
      totalMaps: 0,
      mapsPerHour: 0,
      avgMapSec: 0,
      avgHideoutSec: 0,
      hideoutLavaPct: 0,
      totalDeaths: 0,
      totalActiveSec: 0,
    };
  }

  const totalMapSec = runs.reduce((s, r) => s + r.durationSec, 0);
  const totalHideoutSec = runs.reduce((s, r) => s + r.hideoutBeforeSec, 0);
  const totalSec = totalMapSec + totalHideoutSec;
  const totalDeaths = runs.reduce((s, r) => s + r.deaths, 0);

  const avgMapSec = Math.round(totalMapSec / runs.length);
  const avgHideoutSec = Math.round(totalHideoutSec / runs.length);
  const mapsPerHour = totalSec > 0 ? Math.round(((runs.length / totalSec) * 3600) * 10) / 10 : 0;
  const hideoutLavaPct = totalSec > 0 ? Math.round((totalHideoutSec / totalSec) * 1000) / 10 : 0;

  return {
    totalMaps: runs.length,
    mapsPerHour,
    avgMapSec,
    avgHideoutSec,
    hideoutLavaPct,
    totalDeaths,
    totalActiveSec: totalSec,
  };
}

export function computeCampaignSummary(steps: CampaignRewardStep[]) {
  const total = steps.length;
  const completed = steps.filter((s) => s.completed).length;
  const passivesEarned = steps
    .filter((s) => s.completed && s.rewardType === 'passive')
    .length * 2;
  const spiritEarned = steps
    .filter((s) => s.completed && s.rewardType === 'spirit')
    .reduce((sum, s) => sum + (s.rewardBadge.includes('40') ? 40 : 30), 0);

  const byAct = ([1, 2, 3, 4, 5, 6] as const).map((act) => {
    const list = steps.filter((s) => s.act === act);
    const done = list.filter((s) => s.completed).length;
    return { act, total: list.length, done };
  });

  return {
    total,
    completed,
    percent: total > 0 ? Math.round((completed / total) * 100) : 0,
    passivesEarned,
    spiritEarned,
    byAct,
  };
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return `${h}:${String(rm).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function commanderEndsAtMs(cmd: CommanderSlot): number | null {
  if (cmd.status !== 'active' || typeof cmd.startedAt !== 'number') return null;
  return cmd.startedAt + cmd.durationSec * 1000;
}

export function commanderRemainingSec(cmd: CommanderSlot, nowMs: number): number {
  const endsAt = commanderEndsAtMs(cmd);
  if (endsAt === null) return cmd.remainingSec;
  // The clock hands over whole seconds, so clamp to the duration to avoid showing one second extra at the start.
  return Math.min(cmd.durationSec, Math.max(0, Math.ceil((endsAt - nowMs) / 1000)));
}

/** Settles finished dispatches; returns same array ref when unchanged. */
export function settleCommanders(commanders: CommanderSlot[], nowMs: number): CommanderSlot[] {
  let changed = false;
  const next = commanders.map((cmd) => {
    const endsAt = commanderEndsAtMs(cmd);
    if (endsAt === null || endsAt > nowMs) return cmd;
    changed = true;
    return { ...cmd, status: 'ready_to_claim' as const, remainingSec: 0 };
  });
  return changed ? next : commanders;
}

export function normalizeCommanders(commanders: CommanderSlot[], nowMs: number): CommanderSlot[] {
  const needsAnchor = (cmd: CommanderSlot) => cmd.status === 'active' && typeof cmd.startedAt !== 'number';
  const anchored = commanders.some(needsAnchor)
    ? commanders.map((cmd) => {
        if (!needsAnchor(cmd)) return cmd;
        const elapsedSec = Math.max(0, cmd.durationSec - cmd.remainingSec);
        return { ...cmd, startedAt: nowMs - elapsedSec * 1000 };
      })
    : commanders;
  return settleCommanders(anchored, nowMs);
}
