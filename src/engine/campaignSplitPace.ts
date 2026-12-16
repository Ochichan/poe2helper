/**
 * Campaign Speedrun Split Pace & Personal Best (PB) Delta Engine (WP-26).
 * Compares live campaign session splits against target speedrun benchmarks and
 * personal bests per Act 1–6 (ahead green / gold split / behind crimson).
 */
import type { CampaignSessionSplit } from '../types/poe2';

export interface ActPaceTarget {
  act: 1 | 2 | 3 | 4 | 5 | 6;
  labelKo: string;
  /** Target cumulative time in seconds from campaign start to finish of this Act. */
  targetCumulativeSec: number;
}

export interface ActSplitPaceRow {
  act: 1 | 2 | 3 | 4 | 5 | 6;
  labelKo: string;
  targetSec: number;
  pbSec: number | null;
  currentSec: number | null;
  deltaVsTargetSec: number | null;
  deltaVsPbSec: number | null;
  status: 'gold_pb' | 'ahead' | 'behind' | 'pending';
}

export interface CampaignPaceSummary {
  rows: ActSplitPaceRow[];
  completedActs: number;
  currentElapsedSec: number;
  projectedTotalSec: number | null;
  targetTotalSec: number;
}

/** Realistic fast-league-start 6-Act target splits (total ~5h 30m = 19,800s). */
export const DEFAULT_CAMPAIGN_PACE_TARGETS: readonly ActPaceTarget[] = [
  { act: 1, labelKo: '1막 완료', targetCumulativeSec: 2700 }, // 45m
  { act: 2, labelKo: '2막 완료', targetCumulativeSec: 6000 }, // 1h 40m
  { act: 3, labelKo: '3막 완료', targetCumulativeSec: 9600 }, // 2h 40m
  { act: 4, labelKo: '4막 완료', targetCumulativeSec: 13200 }, // 3h 40m
  { act: 5, labelKo: '5막 완료', targetCumulativeSec: 16500 }, // 4h 35m
  { act: 6, labelKo: '6막 완료 (맵핑 진입)', targetCumulativeSec: 19800 }, // 5h 30m
];

const ACT_END_ZONE_HINTS: Record<1 | 2 | 3 | 4 | 5 | 6, RegExp> = {
  1: /ogham manor|오검 저택|vastiri outskirts|바스티리 외곽/i,
  2: /dreadnought|드레드노트|ziggurat encampment|지구라트 야영지/i,
  3: /black chambers|검은 방|kingsmarch|킹스마치/i,
  4: /heart of the tribe|부족의 심장부|oriath docks|오리아스 부두/i,
  5: /square of the saviour|구원자의 광장|all that remains|남겨진 모든 것/i,
  6: /corrupted expanse|타락한 광야|ziggurat refuge|지구라트 피난처|atlas|아틀라스/i,
};

export const CAMPAIGN_PB_STORAGE_KEY = 'wraeclast-ledger.campaign-pb.v1';

export type CampaignPbByAct = Partial<Record<1 | 2 | 3 | 4 | 5 | 6, number>>;

export function campaignPbStorageKey(league?: string): string {
  const clean = league?.trim();
  return clean
    ? `${CAMPAIGN_PB_STORAGE_KEY}.${clean.toLowerCase().replace(/[^a-z0-9가-힣_-]+/gi, '_')}`
    : CAMPAIGN_PB_STORAGE_KEY;
}

export function loadCampaignPbSplits(league?: string): CampaignPbByAct {
  if (typeof window === 'undefined') return {};
  try {
    const leagueKey = campaignPbStorageKey(league);
    let raw = window.localStorage.getItem(leagueKey);
    // Migrate/fallback from legacy global PB key when a league key has not been written or explicitly reset yet.
    if (raw === null && leagueKey !== CAMPAIGN_PB_STORAGE_KEY) {
      raw = window.localStorage.getItem(CAMPAIGN_PB_STORAGE_KEY);
    }
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: CampaignPbByAct = {};
    for (const act of [1, 2, 3, 4, 5, 6] as const) {
      const val = Number(parsed[String(act)]);
      if (Number.isFinite(val) && val > 0) out[act] = Math.round(val);
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCampaignPbSplits(pb: CampaignPbByAct, league?: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(campaignPbStorageKey(league), JSON.stringify(pb));
  } catch {
    // Private browsing / quota exhausted: non-fatal.
  }
}

export function resetCampaignPbSplits(league?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const leagueKey = campaignPbStorageKey(league);
    if (leagueKey !== CAMPAIGN_PB_STORAGE_KEY) {
      // Persist an explicit empty object so the league stays cleared instead of falling back to legacy global PBs.
      window.localStorage.setItem(leagueKey, '{}');
    } else {
      window.localStorage.removeItem(leagueKey);
    }
  } catch {
    // Private browsing: non-fatal.
  }
}

export function deriveBestPbFromSessions(
  sessions: ReadonlyArray<{ splits: readonly CampaignSessionSplit[] }>,
  storedPb: CampaignPbByAct = {},
): CampaignPbByAct {
  const best: CampaignPbByAct = { ...storedPb };
  for (const session of sessions) {
    const summary = computeCampaignSplitPace({ splits: session.splits });
    for (const row of summary.rows) {
      if (row.currentSec === null || row.currentSec <= 0) continue;
      const prev = best[row.act];
      if (prev === undefined || row.currentSec < prev) {
        best[row.act] = row.currentSec;
      }
    }
  }
  return best;
}

export function computeCampaignSplitPace(input: {
  splits: readonly CampaignSessionSplit[];
  pbByAct?: Partial<Record<1 | 2 | 3 | 4 | 5 | 6, number>>;
  targets?: readonly ActPaceTarget[];
}): CampaignPaceSummary {
  const targets = input.targets ?? DEFAULT_CAMPAIGN_PACE_TARGETS;
  const pbByAct = input.pbByAct ?? {};

  // Compute cumulative elapsed time across splits
  let runningTotal = 0;
  const completedAtByAct = new Map<number, number>();
  for (const s of input.splits) {
    runningTotal += Math.max(0, s.correctedElapsedSec ?? s.elapsedSec);
    if (s.kind === 'hideout') continue;
    for (const act of [1, 2, 3, 4, 5, 6] as const) {
      if (!completedAtByAct.has(act) && ACT_END_ZONE_HINTS[act].test(s.zone)) {
        completedAtByAct.set(act, runningTotal);
      }
    }
  }

  let lastCompletedAct = 0;
  let lastDeltaVsTarget = 0;

  const rows: ActSplitPaceRow[] = targets.map((t) => {
    const cur = completedAtByAct.get(t.act) ?? null;
    const pb = typeof pbByAct[t.act] === 'number' ? pbByAct[t.act]! : null;
    const deltaVsTargetSec = cur !== null ? Math.round(cur - t.targetCumulativeSec) : null;
    const deltaVsPbSec = cur !== null && pb !== null ? Math.round(cur - pb) : null;

    let status: ActSplitPaceRow['status'] = 'pending';
    if (cur !== null) {
      lastCompletedAct = t.act;
      lastDeltaVsTarget = deltaVsTargetSec ?? 0;
      if (deltaVsPbSec !== null && deltaVsPbSec < 0) status = 'gold_pb';
      else if ((deltaVsTargetSec ?? 0) <= 0) status = 'ahead';
      else status = 'behind';
    }

    return {
      act: t.act,
      labelKo: t.labelKo,
      targetSec: t.targetCumulativeSec,
      pbSec: pb,
      currentSec: cur !== null ? Math.round(cur) : null,
      deltaVsTargetSec,
      deltaVsPbSec,
      status,
    };
  });

  const targetTotalSec = targets[targets.length - 1]?.targetCumulativeSec ?? 19800;
  const projectedTotalSec =
    lastCompletedAct > 0 ? Math.max(runningTotal, Math.round(targetTotalSec + lastDeltaVsTarget)) : null;

  return {
    rows,
    completedActs: completedAtByAct.size,
    currentElapsedSec: Math.round(runningTotal),
    projectedTotalSec,
    targetTotalSec,
  };
}

export function formatSignedSplitDelta(deltaSec: number | null): string {
  if (deltaSec === null) return '—';
  const sign = deltaSec > 0 ? '+' : deltaSec < 0 ? '-' : '';
  const abs = Math.abs(Math.round(deltaSec));
  const m = Math.floor(abs / 60);
  const s = abs % 60;
  return `${sign}${m}:${String(s).padStart(2, '0')}`;
}
