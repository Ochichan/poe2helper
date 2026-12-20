/**
 * Map Profit Analytics & Jackpot-Trimmed ROI Engine (WP-14).
 * Separates raw farm revenue from jackpot/tink outliers (>= thresholdEx, default 1 Divine),
 * compares farming strategies side-by-side, generates session timeline points,
 * and persists map runs into Phase 0's IndexedDB vault (`localVaultDb.ts`).
 */
import type { MapRunLoot, MapRunRecord } from '../types/poe2';
import { getLocalVault } from '../services/localVaultDb';

export interface MapRunFinancials {
  runId: string;
  zone: string;
  tier: number;
  startedAt: string;
  durationSec: number;
  costEx: number;
  rawRevenueEx: number;
  jackpotEx: number;
  trimmedRevenueEx: number;
  rawNetEx: number;
  trimmedNetEx: number;
  jackpotItems: Array<{ name: string; totalEx: number; quantity?: number }>;
  strategyKey: string;
}

export interface StrategyComparisonRow {
  strategyKey: string;
  runs: number;
  totalDurationSec: number;
  avgDurationSec: number;
  deaths: number;
  deathsPer10Runs: number;
  totalCostEx: number;
  rawNetEx: number;
  trimmedNetEx: number;
  jackpotTotalEx: number;
  jackpotCount: number;
  rawExPerHour: number;
  trimmedExPerHour: number;
  rawDivPerHour: number;
  trimmedDivPerHour: number;
  roiPct: number;
}

export interface MapTimelinePoint {
  runIndex: number;
  runId: string;
  zone: string;
  cumulativeRawNetEx: number;
  cumulativeTrimmedNetEx: number;
  rollingRawExPerHour: number;
  rollingTrimmedExPerHour: number;
}

export interface MapAnalyticsSummary {
  runCount: number;
  totalDurationSec: number;
  totalDeaths: number;
  totalCostEx: number;
  rawRevenueEx: number;
  jackpotTotalEx: number;
  jackpotDropCount: number;
  trimmedRevenueEx: number;
  rawNetEx: number;
  trimmedNetEx: number;
  rawExPerHour: number;
  trimmedExPerHour: number;
  rawDivPerHour: number;
  trimmedDivPerHour: number;
  divineExRate: number;
  jackpotThresholdEx: number;
  runs: MapRunFinancials[];
  strategies: StrategyComparisonRow[];
  timeline: MapTimelinePoint[];
}

export function lootItemTotalEx(item: MapRunLoot): number {
  if (typeof item.soldTotalEx === 'number' && Number.isFinite(item.soldTotalEx)) {
    return Math.max(0, item.soldTotalEx);
  }
  if (!Number.isFinite(item.quantity) || item.quantity <= 0) return 0;
  const unit = item.currentUnitPriceEx ?? item.snapshotUnitPriceEx ?? 0;
  if (!Number.isFinite(unit) || unit <= 0) return 0;
  return Number((unit * Math.max(0, item.quantity)).toFixed(2));
}

export function computeMapRunAnalytics(
  records: readonly MapRunRecord[],
  options?: { divineExRate?: number; jackpotThresholdEx?: number },
): MapAnalyticsSummary {
  const divineExRate = options?.divineExRate && options.divineExRate > 0 ? options.divineExRate : 80;
  const jackpotThresholdEx =
    options?.jackpotThresholdEx && options.jackpotThresholdEx > 0
      ? options.jackpotThresholdEx
      : divineExRate;

  const sorted = [...records].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const runs: MapRunFinancials[] = [];
  const byStrategy = new Map<string, { runs: MapRunFinancials[]; deaths: number }>();

  let totalDurationSec = 0;
  let totalDeaths = 0;
  let totalCostEx = 0;
  let rawRevenueEx = 0;
  let jackpotTotalEx = 0;
  let jackpotDropCount = 0;

  for (const rec of sorted) {
    // Include prep hideout time when present; keep 0 duration as untimed so manual runs don't divide by 1s (360,000 Ex/hr).
    const rawDurationSec = (rec.durationSec || 0) + (rec.hideoutBeforeSec || 0);
    const durationSec = rawDurationSec > 0 ? rawDurationSec : 0;
    const costEx = Number(
      (rec.costs ?? []).reduce((sum, c) => sum + Math.max(0, (c.unitPriceEx || 0) * Math.max(0, c.quantity || 0)), 0).toFixed(2),
    );
    let runRaw = 0;
    let runJackpot = 0;
    const jackpotItems: Array<{ name: string; totalEx: number; quantity: number }> = [];

    for (const loot of rec.loot ?? []) {
      const val = lootItemTotalEx(loot);
      runRaw += val;
      if (val <= 0) continue;
      // Separate single high-value drops / stacks whose unit value >= jackpotThresholdEx (e.g. >= 1 Div tink)
      const qty = Number.isFinite(loot.quantity) && loot.quantity > 0 ? loot.quantity : 0;
      const unitVal = qty > 0 ? val / qty : val;
      if (unitVal >= jackpotThresholdEx) {
        const dropQty = qty > 0 ? qty : 1;
        runJackpot += val;
        jackpotDropCount += dropQty;
        jackpotItems.push({ name: loot.name, totalEx: val, quantity: dropQty });
      }
    }

    const runRawRounded = Number(runRaw.toFixed(2));
    const runJackpotRounded = Number(runJackpot.toFixed(2));
    const runTrimmed = Number((runRawRounded - runJackpotRounded).toFixed(2));
    const rawNetEx = Number((runRawRounded - costEx).toFixed(2));
    const trimmedNetEx = Number((runTrimmed - costEx).toFixed(2));
    const strategyKey =
      rec.strategyTags && rec.strategyTags.length > 0
        ? [...rec.strategyTags].sort().join(' + ')
        : '기본 파밍';

    const fin: MapRunFinancials = {
      runId: rec.id,
      zone: rec.zone,
      tier: rec.tier,
      startedAt: rec.startedAt,
      durationSec,
      costEx,
      rawRevenueEx: runRawRounded,
      jackpotEx: runJackpotRounded,
      trimmedRevenueEx: runTrimmed,
      rawNetEx,
      trimmedNetEx,
      jackpotItems,
      strategyKey,
    };
    runs.push(fin);

    totalDurationSec += durationSec;
    totalDeaths += rec.deaths || 0;
    totalCostEx += costEx;
    rawRevenueEx += runRawRounded;
    jackpotTotalEx += runJackpotRounded;

    const bucket = byStrategy.get(strategyKey) ?? { runs: [], deaths: 0 };
    bucket.runs.push(fin);
    bucket.deaths += rec.deaths || 0;
    byStrategy.set(strategyKey, bucket);
  }

  const trimmedRevenueEx = Number((rawRevenueEx - jackpotTotalEx).toFixed(2));
  const rawNetEx = Number((rawRevenueEx - totalCostEx).toFixed(2));
  const trimmedNetEx = Number((trimmedRevenueEx - totalCostEx).toFixed(2));
  // Only divide timed runs (> 0s) into hourly rate so manual untimed runs never explode Ex/hr.
  const timedRuns = runs.filter((r) => r.durationSec > 0);
  const timedDurationSec = timedRuns.reduce((sum, r) => sum + r.durationSec, 0);
  const timedRawNetEx = timedRuns.reduce((sum, r) => sum + r.rawNetEx, 0);
  const timedTrimmedNetEx = timedRuns.reduce((sum, r) => sum + r.trimmedNetEx, 0);
  const hours = timedDurationSec > 0 ? timedDurationSec / 3600 : 0;
  const rawExPerHour = hours > 0 ? Number((timedRawNetEx / hours).toFixed(1)) : 0;
  const trimmedExPerHour = hours > 0 ? Number((timedTrimmedNetEx / hours).toFixed(1)) : 0;

  const strategies: StrategyComparisonRow[] = [...byStrategy.entries()]
    .map(([strategyKey, group]) => {
      const timedGroup = group.runs.filter((r) => r.durationSec > 0);
      const dur = timedGroup.reduce((s, r) => s + r.durationSec, 0);
      const cost = Number(group.runs.reduce((s, r) => s + r.costEx, 0).toFixed(2));
      const rawNet = Number(group.runs.reduce((s, r) => s + r.rawNetEx, 0).toFixed(2));
      const trimNet = Number(group.runs.reduce((s, r) => s + r.trimmedNetEx, 0).toFixed(2));
      const timedGroupRawNet = timedGroup.reduce((s, r) => s + r.rawNetEx, 0);
      const timedGroupTrimNet = timedGroup.reduce((s, r) => s + r.trimmedNetEx, 0);
      const jackEx = Number(group.runs.reduce((s, r) => s + r.jackpotEx, 0).toFixed(2));
      const jackCount = Number(
        group.runs
          .reduce((s, r) => s + r.jackpotItems.reduce((js, item) => js + (item.quantity ?? 1), 0), 0)
          .toFixed(2),
      );
      const h = dur > 0 ? dur / 3600 : 0;
      const rawHr = h > 0 ? Number((timedGroupRawNet / h).toFixed(1)) : 0;
      const trimHr = h > 0 ? Number((timedGroupTrimNet / h).toFixed(1)) : 0;
      return {
        strategyKey,
        runs: group.runs.length,
        totalDurationSec: dur,
        avgDurationSec: timedGroup.length > 0 ? Math.round(dur / timedGroup.length) : 0,
        deaths: group.deaths,
        deathsPer10Runs: Number(((group.deaths / Math.max(1, group.runs.length)) * 10).toFixed(1)),
        totalCostEx: cost,
        rawNetEx: rawNet,
        trimmedNetEx: trimNet,
        jackpotTotalEx: jackEx,
        jackpotCount: jackCount,
        rawExPerHour: rawHr,
        trimmedExPerHour: trimHr,
        rawDivPerHour: Number((rawHr / divineExRate).toFixed(2)),
        trimmedDivPerHour: Number((trimHr / divineExRate).toFixed(2)),
        roiPct: cost > 0 ? Number(((trimNet / cost) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.trimmedExPerHour - a.trimmedExPerHour);

  // Cumulative session timeline (keep rolling Ex/hr strictly on timed runs to match summary rates)
  let cumRaw = 0;
  let cumTrim = 0;
  let cumTimedRaw = 0;
  let cumTimedTrim = 0;
  let cumSec = 0;
  const timeline: MapTimelinePoint[] = runs.map((r, idx) => {
    cumRaw = Number((cumRaw + r.rawNetEx).toFixed(2));
    cumTrim = Number((cumTrim + r.trimmedNetEx).toFixed(2));
    if (r.durationSec > 0) {
      cumTimedRaw = Number((cumTimedRaw + r.rawNetEx).toFixed(2));
      cumTimedTrim = Number((cumTimedTrim + r.trimmedNetEx).toFixed(2));
      cumSec += r.durationSec;
    }
    const h = cumSec / 3600;
    return {
      runIndex: idx + 1,
      runId: r.runId,
      zone: r.zone,
      cumulativeRawNetEx: cumRaw,
      cumulativeTrimmedNetEx: cumTrim,
      rollingRawExPerHour: h > 0 ? Number((cumTimedRaw / h).toFixed(1)) : 0,
      rollingTrimmedExPerHour: h > 0 ? Number((cumTimedTrim / h).toFixed(1)) : 0,
    };
  });

  return {
    runCount: runs.length,
    totalDurationSec,
    totalDeaths,
    totalCostEx: Number(totalCostEx.toFixed(2)),
    rawRevenueEx: Number(rawRevenueEx.toFixed(2)),
    jackpotTotalEx: Number(jackpotTotalEx.toFixed(2)),
    jackpotDropCount: Number(jackpotDropCount.toFixed(2)),
    trimmedRevenueEx,
    rawNetEx,
    trimmedNetEx,
    rawExPerHour,
    trimmedExPerHour,
    rawDivPerHour: Number((rawExPerHour / divineExRate).toFixed(2)),
    trimmedDivPerHour: Number((trimmedExPerHour / divineExRate).toFixed(2)),
    divineExRate,
    jackpotThresholdEx,
    runs,
    strategies,
    timeline,
  };
}

export async function saveMapRunsToVault(runs: readonly MapRunRecord[]): Promise<void> {
  if (runs.length === 0) return;
  const vault = getLocalVault();
  await vault.setMany(
    'map_runs',
    runs.map((r) => ({ key: r.id, value: r })),
  );
}

export async function deleteMapRunFromVault(runId: string): Promise<void> {
  const vault = getLocalVault();
  await vault.delete('map_runs', runId);
}

export async function loadMapRunsFromVault(): Promise<MapRunRecord[]> {
  const vault = getLocalVault();
  const rows = await vault.getAll<MapRunRecord>('map_runs');
  return rows.map((entry) => entry.value).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
