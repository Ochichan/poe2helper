import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PobPreciseApi } from '../../store/usePobPrecise';
import type { Pob2NodePowerEntry, Pob2TreeData, Pob2TreeHeatmapResult } from '../../types/pob2';
import type { PobNodePowerResult, PobNodePowerRow } from '../../types/pobPrecise';
import { localizePoe2NodeNameKo } from '../../utils/pob2Ko';

export type NodePowerMetric = 'dps' | 'ehp' | 'life' | 'es';

const METRIC_STAT: Record<NodePowerMetric, string> = {
  dps: 'CombinedDPS',
  ehp: 'TotalEHP',
  life: 'Life',
  es: 'EnergyShield',
};

/** Nodes per engine call. One chunk takes well under a second, so other panels are served in between. */
const CHUNK = 150;

export interface PobNodePowerState {
  status: 'idle' | 'running' | 'ready' | 'error';
  done: number;
  total: number;
  skipped: number;
  failed: number;
  ms: number;
  error: string | null;
}

export interface PobNodePowerApi {
  state: PobNodePowerState;
  /** True while a finished sweep still describes the build on screen. */
  fresh: boolean;
  run: () => void;
  cancel: () => void;
  /** The canvas heatmap built from the engine's numbers, or null when there is no fresh sweep. */
  heatmap: Pob2TreeHeatmapResult | null;
  /** Best nodes per passive point for the chosen metric. */
  top: Pob2NodePowerEntry[];
}

const IDLE: PobNodePowerState = { status: 'idle', done: 0, total: 0, skipped: 0, failed: 0, ms: 0, error: null };

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/**
 * Sweeps every reachable unallocated passive through the PoB2 engine, one allocation at a time, the
 * way Path of Building's own node power does. `estimate` supplies the candidate set and the path
 * lengths, which depend only on the tree graph.
 */
export function usePobNodePower(
  precise: PobPreciseApi,
  tree: Pob2TreeData | null,
  estimate: Pob2TreeHeatmapResult | null,
  metric: NodePowerMetric,
  topLimit = 5,
): PobNodePowerApi {
  const [state, setState] = useState<PobNodePowerState>(IDLE);
  const [rows, setRows] = useState<Map<string, PobNodePowerRow> | null>(null);
  const [rowsEpoch, setRowsEpoch] = useState(-1);
  const runId = useRef(0);
  const { withBuild } = precise;
  const { epoch, stale } = precise.view;
  const estimateRef = useRef(estimate);
  estimateRef.current = estimate;
  const epochRef = useRef(epoch);
  epochRef.current = epoch;
  const staleRef = useRef(stale);
  staleRef.current = stale;

  const cancel = useCallback(() => {
    runId.current += 1;
    setState((s) => (s.status === 'running' ? IDLE : s));
  }, []);

  // A sweep describes one build. When the engine loads another or becomes stale, stop an unfinished sweep.
  useEffect(() => {
    runId.current += 1;
    setState((s) => (s.status === 'running' ? IDLE : s));
  }, [epoch]);

  useEffect(() => {
    if (stale) {
      runId.current += 1;
      setState((s) => (s.status === 'running' ? IDLE : s));
    }
  }, [stale]);

  useEffect(() => () => {
    runId.current += 1;
  }, []);

  const run = useCallback(() => {
    const est = estimateRef.current;
    if (!est || staleRef.current) return;
    const ids: number[] = [];
    for (const id of est.idToIdx.keys()) {
      if (est.getNode(id)) ids.push(Number(id));
    }
    const mine = ++runId.current;
    const startedEpoch = epochRef.current;
    const started = performance.now();
    const collected = new Map<string, PobNodePowerRow>();
    setState({ ...IDLE, status: 'running', total: ids.length });
    let skipped = 0, failed = 0;
    void (async () => {
      try {
        for (let at = 0; at < ids.length; at += CHUNK) {
          if (runId.current !== mine || staleRef.current) return;
          const chunk = ids.slice(at, at + CHUNK);
          const result = await withBuild((call) => call<PobNodePowerResult>('nodePower', { nodeIds: chunk, mode: 'add' }));
          if (runId.current !== mine || staleRef.current) return;
          skipped += result.skipped.length;
          failed += result.errors.length;
          for (const row of result.results) collected.set(String(row.id), row);
          setState((s) => ({ ...s, done: Math.min(ids.length, at + chunk.length) }));
        }
        if (runId.current !== mine) return;
        setRows(collected);
        setRowsEpoch(startedEpoch);
        setState({
          status: 'ready',
          skipped, failed,
          done: ids.length,
          total: ids.length,
          ms: Math.round(performance.now() - started),
          error: null,
        });
      } catch (err) {
        if (runId.current !== mine) return;
        setState({ ...IDLE, status: 'error', total: ids.length, error: err instanceof Error ? err.message : String(err) });
      }
    })();
  }, [withBuild]);

  const fresh = state.status === 'ready' && rows !== null && rowsEpoch === epoch && !stale;

  const heatmap = useMemo<Pob2TreeHeatmapResult | null>(() => {
    if (!fresh || !rows || !estimate) return null;
    const stat = METRIC_STAT[metric];
    const gains: number[] = [];
    for (const row of rows.values()) {
      const delta = row.deltas[stat] ?? 0;
      if (Number.isFinite(delta) && delta > 0) gains.push(delta);
    }
    gains.sort((x, y) => x - y);
    // The scale tops out at the 99th percentile, so one outlier keystone does not dim every other node.
    const peak = gains.length === 0 ? 0 : gains[Math.min(gains.length - 1, Math.floor(gains.length * 0.99))];
    const intensities = new Float32Array(estimate.intensities.length);
    if (Number.isFinite(peak) && peak > 0) {
      for (const [id, row] of rows) {
        const index = estimate.idToIdx.get(id);
        const delta = row.deltas[stat] ?? 0;
        // The 0.7 exponent keeps small but real gains visible next to the strongest nodes.
        if (index !== undefined && Number.isFinite(delta) && delta > 0) {
          intensities[index] = Math.min(1, Math.pow(delta / peak, 0.7));
        }
      }
    }
    return {
      metric,
      topNodes: [],
      evaluatedNodeCount: rows.size,
      intensities,
      idToIdx: estimate.idToIdx,
      getNode: (nodeId) => {
        const base = estimate.getNode(nodeId);
        const row = rows.get(nodeId);
        if (!base || !row) return null;
        const index = estimate.idToIdx.get(nodeId);
        const pathLen = row.pathDist ?? base.pathLen;
        return {
          nodeId,
          pathLen,
          dpsGainPct: round2(row.pct.CombinedDPS ?? 0),
          ehpGainPct: round2(row.pct.TotalEHP ?? 0),
          lifeGainPct: round2(row.pct.Life ?? 0),
          esGainPct: round2(row.pct.EnergyShield ?? 0),
          scorePerPoint: (row.deltas[stat] ?? 0) / Math.max(1, pathLen),
          intensity: index === undefined ? 0 : intensities[index],
        };
      },
      getShortestPath: estimate.getShortestPath,
    };
  }, [fresh, rows, estimate, metric]);

  const top = useMemo<Pob2NodePowerEntry[]>(() => {
    if (!fresh || !rows || !tree || !estimate) return [];
    const stat = METRIC_STAT[metric];
    const scored: Array<{ entry: Pob2NodePowerEntry; perPoint: number; major: boolean }> = [];
    for (const [id, row] of rows) {
      const delta = row.deltas[stat] ?? 0;
      const node = tree.nodes[id];
      if (!Number.isFinite(delta) || delta <= 0 || !node) continue;
      const pathLen = Math.max(1, row.pathDist ?? estimate.getNode(id)?.pathLen ?? 1);
      scored.push({
        entry: {
          nodeId: id,
          name: localizePoe2NodeNameKo(node),
          kind: node.kind,
          pathLen,
          dpsGainPct: round2(row.pct.CombinedDPS ?? 0),
          ehpGainPct: round2(row.pct.TotalEHP ?? 0),
          dpsPerPoint: round2((row.pct.CombinedDPS ?? 0) / pathLen),
        },
        perPoint: delta / pathLen,
        major: node.kind === 'notable' || node.kind === 'keystone' || node.kind === 'ascNotable',
      });
    }
    // Notables and keystones first, as in the estimate list. Small nodes fill in when there are too few.
    const major = scored.filter((s) => s.major);
    const pool = major.length >= topLimit ? major : scored;
    return pool
      .sort((a, b) => b.perPoint - a.perPoint)
      .slice(0, topLimit)
      .map((s) => s.entry);
  }, [fresh, rows, tree, estimate, metric, topLimit]);

  return { state, fresh, run, cancel, heatmap, top };
}
