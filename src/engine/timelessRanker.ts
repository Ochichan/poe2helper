import type {
  TimelessCatalog,
  TimelessFamily,
  TimelessLeader,
  TimelessNodeImpact,
  TimelessPoolNotableRank,
  TimelessProbeEntry,
  TimelessProbeResult,
  TimelessRankedSeed,
  TimelessScatterPoint,
  TimelessSearchGroup,
  TimelessSearchRequest,
  TimelessSearchResponse,
  TimelessSeedTable,
} from '../types/timeless';

const DEFAULT_PAGE_SIZE = 30;
const MAX_SCATTER_POINTS = 1500;
const MAX_PICK_STATS = 6;

function pctOf(delta: number, base: number | null): number | null {
  if (base === null || base <= 0 || !Number.isFinite(base)) return null;
  return Math.round((delta / base) * 10000) / 100;
}

/**
 * Ranks every rollable notable, Desecrated override, and conqueror keystone for the current build
 * using the live PoB2 `timelessProbe` vector. Works immediately even with zero local seeds.
 */
export function rankPoolNotablesForBuild(
  catalog: TimelessCatalog,
  family: TimelessFamily,
  probe: TimelessProbeResult | null,
  sortBy: 'dps' | 'ehp' = 'dps',
): {
  notables: TimelessPoolNotableRank[];
  desecrated: TimelessPoolNotableRank[];
  keystones: Array<TimelessPoolNotableRank & { leader: TimelessLeader }>;
} {
  const baseDps = probe?.baseDps ?? null;
  const baseEhp = probe?.baseEhp ?? null;
  const probeNotableById = new Map<string, TimelessProbeEntry>();
  for (const e of probe?.notables ?? []) probeNotableById.set(e.id, e);
  const probeDesecratedById = new Map<string, TimelessProbeEntry>();
  for (const e of probe?.desecrated ?? []) probeDesecratedById.set(e.id, e);
  const probeKeystoneById = new Map<string, TimelessProbeEntry & { leader: TimelessLeader }>();
  for (const e of probe?.keystones ?? []) probeKeystoneById.set(e.id, e);

  const toRank = (
    item: { id: string; nameEn: string; nameKo: string; statsEn: string[]; statsKo: string[] },
    entry: TimelessProbeEntry | undefined,
  ): TimelessPoolNotableRank => {
    const dpsDelta = entry && entry.dpsDelta100 !== null ? entry.dpsDelta100 / 100 : 0;
    const ehpDelta = entry && entry.ehpDelta100 !== null ? entry.ehpDelta100 / 100 : 0;
    return {
      id: item.id,
      nameEn: item.nameEn,
      nameKo: item.nameKo,
      statsEn: item.statsEn,
      statsKo: item.statsKo,
      parsed: entry ? entry.parsed : true,
      dpsDelta,
      dpsPct: entry && entry.dpsDelta100 !== null ? pctOf(dpsDelta, baseDps) : null,
      ehpDelta,
      ehpPct: entry && entry.ehpDelta100 !== null ? pctOf(ehpDelta, baseEhp) : null,
      hasRepeatNonlinear: entry?.repeatDpsDelta100 !== undefined || entry?.repeatEhpDelta100 !== undefined,
    };
  };

  const comparator = (a: TimelessPoolNotableRank, b: TimelessPoolNotableRank) =>
    sortBy === 'ehp'
      ? b.ehpDelta - a.ehpDelta || b.dpsDelta - a.dpsDelta || a.nameEn.localeCompare(b.nameEn)
      : b.dpsDelta - a.dpsDelta || b.ehpDelta - a.ehpDelta || a.nameEn.localeCompare(b.nameEn);

  const notables = catalog.families[family].notables
    .filter((n) => n.rollable)
    .map((n) => toRank(n, probeNotableById.get(n.id)))
    .sort(comparator);

  const desecrated =
    family === 'hate'
      ? catalog.desecratedOverrides
          .map((d) => toRank(d, probeDesecratedById.get(d.id)))
          .sort(comparator)
      : [];

  const keystones = catalog.families[family].leaders
    .map((l) => ({
      ...toRank(l.keystone, probeKeystoneById.get(l.keystone.id)),
      leader: l.nameEn,
    }))
    .sort(comparator);

  return { notables, desecrated, keystones };
}

/**
 * Computes exact linear net DPS/EHP impact for a single conquered-notable map (e.g. during manual
 * seed inspection or recording) without requiring a full seed table.
 */
export function computeTimelessNetImpact(input: {
  conqueredNotables: Record<string, string>;
  selectedNodeIds: readonly string[];
  probe: TimelessProbeResult | null;
  leader?: TimelessLeader | null;
  countedKeystoneCount?: number;
  countedKeystoneNodeIds?: readonly string[];
  replacedSmallLossDps100?: number;
  replacedSmallLossEhp100?: number;
  /** Effective Undying Hate Tribute; Desecrated override bonuses require >= 100 Tribute. */
  tribute?: number;
}): {
  dpsDelta: number;
  dpsPct: number | null;
  ehpDelta: number;
  ehpPct: number | null;
  nodeImpacts: TimelessNodeImpact[];
} {
  const { probe, conqueredNotables, selectedNodeIds } = input;
  const entryById = new Map<string, TimelessProbeEntry>();
  for (const e of probe?.notables ?? []) entryById.set(e.id, e);
  for (const e of probe?.desecrated ?? []) entryById.set(e.id, e);

  const effectiveTribute = input.tribute ?? probe?.probedTribute;
  const desecratedBonusActive = effectiveTribute === undefined || effectiveTribute >= 100;

  const seenCount = new Map<string, number>();
  let totalDps100 = -(input.replacedSmallLossDps100 ?? 0);
  let totalEhp100 = -(input.replacedSmallLossEhp100 ?? 0);

  const uniqueKeystoneIds = input.countedKeystoneNodeIds
    ? [...new Set(input.countedKeystoneNodeIds)]
    : [];
  const keystoneCount = input.countedKeystoneNodeIds
    ? uniqueKeystoneIds.length
    : (input.countedKeystoneCount ?? 0);

  if (probe && uniqueKeystoneIds.length > 0) {
    for (const kid of uniqueKeystoneIds) {
      totalDps100 -= probe.lostDps100[kid] ?? 0;
      totalEhp100 -= probe.lostEhp100[kid] ?? 0;
    }
  }

  if (input.leader && keystoneCount > 0 && probe) {
    const ks = probe.keystones.find((k) => k.leader === input.leader);
    if (ks) {
      totalDps100 += (ks.dpsDelta100 ?? 0) * keystoneCount;
      totalEhp100 += (ks.ehpDelta100 ?? 0) * keystoneCount;
    }
  }

  const nodeImpacts: TimelessNodeImpact[] = [];
  for (const nodeId of selectedNodeIds) {
    const legionId = conqueredNotables[nodeId];
    if (!legionId) continue;
    const isDesecrated = legionId.startsWith('abyss_notable_override_');
    const prevSeen = seenCount.get(legionId) ?? 0;
    seenCount.set(legionId, prevSeen + 1);

    const entry = entryById.get(legionId);
    const gainDps100 =
      isDesecrated && !desecratedBonusActive
        ? 0
        : prevSeen > 0 && entry?.repeatDpsDelta100 !== undefined && entry.repeatDpsDelta100 !== null
          ? entry.repeatDpsDelta100
          : (entry?.dpsDelta100 ?? 0);
    const gainEhp100 =
      isDesecrated && !desecratedBonusActive
        ? 0
        : prevSeen > 0 && entry?.repeatEhpDelta100 !== undefined && entry.repeatEhpDelta100 !== null
          ? entry.repeatEhpDelta100
          : (entry?.ehpDelta100 ?? 0);
    const lostDps100 = probe?.lostDps100[nodeId] ?? 0;
    const lostEhp100 = probe?.lostEhp100[nodeId] ?? 0;

    totalDps100 += gainDps100 - lostDps100;
    totalEhp100 += gainEhp100 - lostEhp100;

    const dpsDelta = gainDps100 / 100;
    const ehpDelta = gainEhp100 / 100;
    nodeImpacts.push({
      nodeId,
      legionId,
      isDesecrated,
      dpsDelta,
      dpsPct: pctOf(dpsDelta, probe?.baseDps ?? null),
      ehpDelta,
      ehpPct: pctOf(ehpDelta, probe?.baseEhp ?? null),
      lostDps: lostDps100 / 100,
      lostEhp: lostEhp100 / 100,
      netDps: (gainDps100 - lostDps100) / 100,
      netEhp: (gainEhp100 - lostEhp100) / 100,
    });
  }

  const dpsDelta = totalDps100 / 100;
  const ehpDelta = totalEhp100 / 100;
  return {
    dpsDelta,
    dpsPct: pctOf(dpsDelta, probe?.baseDps ?? null),
    ehpDelta,
    ehpPct: pctOf(ehpDelta, probe?.baseEhp ?? null),
    nodeImpacts,
  };
}

interface ScoredCandidate {
  rowIndex: number;
  seed: number;
  dps100: number;
  ehp100: number;
  score: number;
  matchedStatTotal: number;
  signature: string;
  desecratedCols: [number, number];
}

/**
 * High-speed typed-array seed ranker + Pick Stats filter + equivalent-seed grouper.
 * Designed to run inside a Web Worker (or synchronously in unit tests) across up to 30,899 seeds in < 80ms.
 */
export function rankTimelessSeeds(
  table: TimelessSeedTable,
  request: TimelessSearchRequest,
): TimelessSearchResponse {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const pageSize = Math.max(1, Math.min(100, request.pageSize ?? DEFAULT_PAGE_SIZE));
  const page = Math.max(0, request.page ?? 0);
  const rowCount = table.seeds.length;
  const colCount = table.notableNodeIds.length;
  const paletteLen = table.notablePalette.length;

  if (rowCount === 0 || colCount === 0) {
    return {
      totalMatchedSeeds: 0,
      totalGroups: 0,
      page,
      pageSize,
      groups: [],
      scatterPoints: [],
      ms: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started,
    };
  }

  const nodeIdToCol = new Map<string, number>();
  for (let c = 0; c < colCount; c += 1) nodeIdToCol.set(table.notableNodeIds[c], c);

  // Map selected node IDs into sorted column indices for tight cache-friendly scanning.
  const selectedColList: number[] = [];
  const selectedColLookup = new Uint8Array(colCount);
  for (const nid of request.selectedNodeIds) {
    const c = nodeIdToCol.get(nid);
    if (c !== undefined && selectedColLookup[c] === 0) {
      selectedColLookup[c] = 1;
      selectedColList.push(c);
    }
  }
  selectedColList.sort((a, b) => a - b);
  const selectedCols = new Int32Array(selectedColList);
  const selLen = selectedCols.length;

  const probe = request.probe;
  const paletteIdToIndex = new Map<string, number>();
  for (let p = 0; p < paletteLen; p += 1) paletteIdToIndex.set(table.notablePalette[p], p + 1);

  const firstDps100 = new Int32Array(paletteLen + 1);
  const firstEhp100 = new Int32Array(paletteLen + 1);
  const repeatDps100 = new Int32Array(paletteLen + 1);
  const repeatEhp100 = new Int32Array(paletteLen + 1);
  const hasRepeat = new Uint8Array(paletteLen + 1);

  if (probe) {
    for (const entry of probe.notables) {
      const idx = paletteIdToIndex.get(entry.id);
      if (idx === undefined) continue;
      const d1 = entry.dpsDelta100 ?? 0;
      const e1 = entry.ehpDelta100 ?? 0;
      firstDps100[idx] = d1;
      firstEhp100[idx] = e1;
      if (entry.repeatDpsDelta100 !== undefined && entry.repeatDpsDelta100 !== null) {
        repeatDps100[idx] = entry.repeatDpsDelta100;
        hasRepeat[idx] = 1;
      } else {
        repeatDps100[idx] = d1;
      }
      if (entry.repeatEhpDelta100 !== undefined && entry.repeatEhpDelta100 !== null) {
        repeatEhp100[idx] = entry.repeatEhpDelta100;
        hasRepeat[idx] = 1;
      } else {
        repeatEhp100[idx] = e1;
      }
    }
  }

  // Undying Hate Desecrated overrides (max 2); stat bonuses require >= 100 Tribute.
  const desecratedIds = request.family === 'hate' ? (request.desecratedIds ?? []).slice(0, 2) : [];
  const effectiveTribute = request.family === 'hate' ? (request.tribute ?? probe?.probedTribute) : undefined;
  const desecratedBonusActive = effectiveTribute === undefined || effectiveTribute >= 100;
  const desecratedDps100 = [0, 0];
  const desecratedEhp100 = [0, 0];
  if (probe && desecratedIds.length > 0 && desecratedBonusActive) {
    for (let i = 0; i < desecratedIds.length; i += 1) {
      const found = probe.desecrated.find((d) => d.id === desecratedIds[i]);
      if (found) {
        desecratedDps100[i] = found.dpsDelta100 ?? 0;
        desecratedEhp100[i] = found.ehpDelta100 ?? 0;
      }
    }
  }
  const hasStrides = Boolean(table.desecratedStrides && table.desecratedStrides.length === rowCount * 2);

  // Per-selected-column original notable losses (only subtracted when that column is actually mapped/replaced).
  const selLostDps100 = new Int32Array(selLen);
  const selLostEhp100 = new Int32Array(selLen);
  if (probe) {
    for (let i = 0; i < selLen; i += 1) {
      const nid = table.notableNodeIds[selectedCols[i]];
      selLostDps100[i] = probe.lostDps100[nid] ?? 0;
      selLostEhp100[i] = probe.lostEhp100[nid] ?? 0;
    }
  }

  // Constant loss for replaced Undying Hate small passives + conquered keystone loss/gain.
  let fixedDeltaDps100 = -(request.replacedSmallLossDps100 ?? 0);
  let fixedDeltaEhp100 = -(request.replacedSmallLossEhp100 ?? 0);
  const uniqueKeystoneIds = request.countedKeystoneNodeIds
    ? [...new Set(request.countedKeystoneNodeIds)]
    : [];
  const keystoneCount = request.countedKeystoneNodeIds
    ? uniqueKeystoneIds.length
    : (request.countedKeystoneCount ?? 0);

  if (probe) {
    for (const kid of uniqueKeystoneIds) {
      fixedDeltaDps100 -= probe.lostDps100[kid] ?? 0;
      fixedDeltaEhp100 -= probe.lostEhp100[kid] ?? 0;
    }
    if (request.leader && keystoneCount > 0) {
      const ks = probe.keystones.find((k) => k.leader === request.leader);
      if (ks) {
        fixedDeltaDps100 += (ks.dpsDelta100 ?? 0) * keystoneCount;
        fixedDeltaEhp100 += (ks.ehpDelta100 ?? 0) * keystoneCount;
      }
    }
  }

  // Pick stats setup
  const isPickMode = request.mode === 'pick_stats';
  const rawConstraints = isPickMode ? (request.pickStats ?? []).slice(0, MAX_PICK_STATS) : [];
  const pickPalIndices: number[] = [];
  const pickMinCounts: number[] = [];
  const pickTargetCols: number[] = [];
  let hasPinnedTarget = false;
  for (const c of rawConstraints) {
    const pal = paletteIdToIndex.get(c.legionId);
    if (pal === undefined) continue;
    pickPalIndices.push(pal);
    pickMinCounts.push(Math.max(0, Math.floor(c.minCount)));
    const targetCol = c.targetNodeId ? (nodeIdToCol.get(c.targetNodeId) ?? -1) : -1;
    pickTargetCols.push(targetCol);
    if (targetCol >= 0) hasPinnedTarget = true;
  }
  const pickLen = pickPalIndices.length;
  const minTotal = isPickMode ? Math.max(0, Math.floor(request.minTotalPickMatches ?? 0)) : 0;

  // Scratch buffers reused per row for zero per-row allocation in the hot loop.
  const counts = new Uint16Array(paletteLen + 1);
  const touched = new Int32Array(Math.max(1, selLen));
  const rowVals = new Uint16Array(Math.max(1, selLen));
  const matrix = table.matrix;
  const seeds = table.seeds;
  const strides = table.desecratedStrides;
  const primaryMetric =
    request.mode === 'best_ehp' ? 'ehp' : request.mode === 'best_balanced' ? 'balanced' : 'dps';
  const baseDpsForBalance =
    probe?.baseDps !== null && probe?.baseDps !== undefined && probe.baseDps > 0 && Number.isFinite(probe.baseDps)
      ? probe.baseDps
      : null;
  const baseEhpForBalance =
    probe?.baseEhp !== null && probe?.baseEhp !== undefined && probe.baseEhp > 0 && Number.isFinite(probe.baseEhp)
      ? probe.baseEhp
      : null;
  const balancedValue = (d100: number, e100: number): number => {
    const dTerm = baseDpsForBalance
      ? d100 / baseDpsForBalance
      : d100 !== 0
        ? Math.sign(d100) * Math.log10(1 + Math.abs(d100) / 100)
        : 0;
    const eTerm = baseEhpForBalance
      ? e100 / baseEhpForBalance
      : e100 !== 0
        ? Math.sign(e100) * Math.log10(1 + Math.abs(e100) / 100)
        : 0;
    return dTerm + eTerm;
  };

  const groupMap = new Map<string, { best: ScoredCandidate; alternatives: number[] }>();
  let totalMatchedSeeds = 0;

  for (let row = 0; row < rowCount; row += 1) {
    const base = row * colCount;
    let touchedLen = 0;
    let dps100 = fixedDeltaDps100;
    let ehp100 = fixedDeltaEhp100;

    let dCol0 = -1;
    let dCol1 = -1;
    if (desecratedIds.length > 0 && hasStrides && strides) {
      const s0 = strides[row * 2];
      const s1 = strides[row * 2 + 1];
      if (s0 < colCount && selectedColLookup[s0] === 1) dCol0 = s0;
      if (desecratedIds.length > 1 && s1 < colCount && selectedColLookup[s1] === 1 && s1 !== dCol0) dCol1 = s1;
    }

    let unmappedCount = 0;
    for (let i = 0; i < selLen; i += 1) {
      const col = selectedCols[i];
      if (col === dCol0) {
        rowVals[i] = 0;
        dps100 += desecratedDps100[0] - selLostDps100[i];
        ehp100 += desecratedEhp100[0] - selLostEhp100[i];
        continue;
      }
      if (col === dCol1) {
        rowVals[i] = 0;
        dps100 += desecratedDps100[1] - selLostDps100[i];
        ehp100 += desecratedEhp100[1] - selLostEhp100[i];
        continue;
      }
      const pal = matrix[base + col];
      rowVals[i] = pal;
      if (pal === 0) {
        unmappedCount += 1;
        continue;
      }
      dps100 -= selLostDps100[i];
      ehp100 -= selLostEhp100[i];
      const prev = counts[pal];
      if (prev === 0) {
        touched[touchedLen] = pal;
        touchedLen += 1;
        dps100 += firstDps100[pal];
        ehp100 += firstEhp100[pal];
      } else if (hasRepeat[pal] === 1) {
        dps100 += repeatDps100[pal];
        ehp100 += repeatEhp100[pal];
      } else {
        dps100 += firstDps100[pal];
        ehp100 += firstEhp100[pal];
      }
      counts[pal] = prev + 1;
    }

    // Fallback when Desecrated overrides are selected but stride table is absent:
    // replace the lowest-value counted notable(s) by primary metric and record their actual columns
    // into dCol0/dCol1 so `materialize`, preview, nodeImpacts, and equip agree identically with the score.
    if (desecratedIds.length > 0 && !hasStrides && selLen > 0) {
      const replaceCount = Math.min(desecratedIds.length, selLen);
      let firstMinIdx = -1;
      let firstMinVal = Number.POSITIVE_INFINITY;
      let secondMinIdx = -1;
      let secondMinVal = Number.POSITIVE_INFINITY;
      for (let i = 0; i < selLen; i += 1) {
        const pal = rowVals[i];
        const v =
          pal === 0
            ? 0
            : primaryMetric === 'ehp'
              ? firstEhp100[pal]
              : primaryMetric === 'balanced'
                ? balancedValue(firstDps100[pal], firstEhp100[pal])
                : firstDps100[pal];
        if (v < firstMinVal) {
          secondMinVal = firstMinVal;
          secondMinIdx = firstMinIdx;
          firstMinVal = v;
          firstMinIdx = i;
        } else if (v < secondMinVal) {
          secondMinVal = v;
          secondMinIdx = i;
        }
      }
      const replaceIndices = replaceCount === 2 && secondMinIdx >= 0 ? [firstMinIdx, secondMinIdx] : [firstMinIdx];
      for (let di = 0; di < replaceIndices.length; di += 1) {
        const idx = replaceIndices[di];
        if (idx < 0) continue;
        const oldPal = rowVals[idx];
        if (oldPal > 0) {
          const curCount = counts[oldPal];
          dps100 -= curCount > 1 && hasRepeat[oldPal] === 1 ? repeatDps100[oldPal] : firstDps100[oldPal];
          ehp100 -= curCount > 1 && hasRepeat[oldPal] === 1 ? repeatEhp100[oldPal] : firstEhp100[oldPal];
          counts[oldPal] = curCount - 1;
        } else {
          // Previously unmapped node is now conquered by the Desecrated override, so subtract its original loss.
          dps100 -= selLostDps100[idx];
          ehp100 -= selLostEhp100[idx];
          unmappedCount -= 1;
        }
        rowVals[idx] = 0;
        if (di === 0) dCol0 = selectedCols[idx];
        else dCol1 = selectedCols[idx];
        dps100 += desecratedDps100[di];
        ehp100 += desecratedEhp100[di];
      }
    }

    let matchedStatTotal = 0;
    let passes = true;
    if (isPickMode) {
      for (let k = 0; k < pickLen; k += 1) {
        const pal = pickPalIndices[k];
        const cnt = counts[pal];
        if (cnt < pickMinCounts[k]) {
          passes = false;
          break;
        }
        const tCol = pickTargetCols[k];
        if (tCol >= 0) {
          const actual = tCol === dCol0 || tCol === dCol1 ? 0 : matrix[base + tCol];
          if (actual !== pal) {
            passes = false;
            break;
          }
        }
        matchedStatTotal += cnt;
      }
      if (passes && matchedStatTotal < minTotal) {
        passes = false;
      }
    }

    if (passes) {
      totalMatchedSeeds += 1;
      // Build canonical equivalence signature (sorted multiset + optional pinned targets + unmapped mask + stride slots).
      let sig = '';
      if (hasPinnedTarget) {
        for (let i = 0; i < selLen; i += 1) {
          sig += `${i === 0 ? '' : ','}${rowVals[i]}`;
        }
      } else {
        // Insertion sort small touched array (typically <= 16 entries) for deterministic multiset signature.
        for (let i = 1; i < touchedLen; i += 1) {
          const v = touched[i];
          let j = i - 1;
          while (j >= 0 && touched[j] > v) {
            touched[j + 1] = touched[j];
            j -= 1;
          }
          touched[j + 1] = v;
        }
        for (let i = 0; i < touchedLen; i += 1) {
          const pal = touched[i];
          const c = counts[pal];
          if (c > 0) sig += `${sig ? ',' : ''}${pal}x${c}`;
        }
        // On partial local records, include unmapped selected columns so rows with different removal losses do not merge.
        if (unmappedCount > 0) {
          let unmappedMask = '';
          for (let i = 0; i < selLen; i += 1) {
            const col = selectedCols[i];
            if (rowVals[i] === 0 && col !== dCol0 && col !== dCol1) {
              unmappedMask += `${unmappedMask ? ',' : ''}${col}`;
            }
          }
          if (unmappedMask) {
            sig += `|u:${unmappedMask}`;
          }
        }
      }
      if (desecratedIds.length > 0) {
        sig += `|d:${dCol0}:${dCol1}`;
      }

      const score =
        request.mode === 'best_ehp'
          ? ehp100
          : request.mode === 'best_balanced'
            ? Math.round(balancedValue(dps100, ehp100) * 1_000_000)
            : request.mode === 'pick_stats'
              ? matchedStatTotal * 1_000_000_000 + dps100
              : dps100;

      const seed = seeds[row];
      const existing = groupMap.get(sig);
      if (!existing) {
        groupMap.set(sig, {
          best: {
            rowIndex: row,
            seed,
            dps100,
            ehp100,
            score,
            matchedStatTotal,
            signature: sig,
            desecratedCols: [dCol0, dCol1],
          },
          alternatives: [],
        });
      } else {
        existing.alternatives.push(seed);
      }
    }

    // Reset counts cleanly for next row.
    for (let i = 0; i < touchedLen; i += 1) {
      counts[touched[i]] = 0;
    }
  }

  const allGroups = [...groupMap.values()].sort(
    (a, b) =>
      b.best.score - a.best.score ||
      b.best.dps100 - a.best.dps100 ||
      b.best.ehp100 - a.best.ehp100 ||
      a.best.seed - b.best.seed,
  );

  const materialize = (entry: { best: ScoredCandidate; alternatives: number[] }): TimelessSearchGroup => {
    const { best, alternatives } = entry;
    const base = best.rowIndex * colCount;
    const conqueredNotables: Record<string, string> = {};
    const notableCounts: Record<string, number> = {};
    const desecratedApplied: TimelessRankedSeed['desecratedApplied'] = [];
    const [dCol0, dCol1] = best.desecratedCols;

    for (let c = 0; c < colCount; c += 1) {
      const nodeId = table.notableNodeIds[c];
      if (c === dCol0 && desecratedIds[0]) {
        conqueredNotables[nodeId] = desecratedIds[0];
        desecratedApplied.push({ slot: 0, nodeId, legionId: desecratedIds[0] });
        if (selectedColLookup[c] === 1) {
          notableCounts[desecratedIds[0]] = (notableCounts[desecratedIds[0]] ?? 0) + 1;
        }
        continue;
      }
      if (c === dCol1 && desecratedIds[1]) {
        conqueredNotables[nodeId] = desecratedIds[1];
        desecratedApplied.push({ slot: 1, nodeId, legionId: desecratedIds[1] });
        if (selectedColLookup[c] === 1) {
          notableCounts[desecratedIds[1]] = (notableCounts[desecratedIds[1]] ?? 0) + 1;
        }
        continue;
      }
      const pal = matrix[base + c];
      if (pal > 0 && pal <= paletteLen) {
        const lid = table.notablePalette[pal - 1];
        conqueredNotables[nodeId] = lid;
        if (selectedColLookup[c] === 1) {
          notableCounts[lid] = (notableCounts[lid] ?? 0) + 1;
        }
      }
    }

    const impact = computeTimelessNetImpact({
      conqueredNotables,
      selectedNodeIds: request.selectedNodeIds,
      probe,
      leader: request.leader,
      countedKeystoneCount: request.countedKeystoneCount,
      countedKeystoneNodeIds: request.countedKeystoneNodeIds,
      replacedSmallLossDps100: request.replacedSmallLossDps100,
      replacedSmallLossEhp100: request.replacedSmallLossEhp100,
      tribute: effectiveTribute,
    });

    const dpsDelta = best.dps100 / 100;
    const ehpDelta = best.ehp100 / 100;
    const row: TimelessRankedSeed = {
      seed: best.seed,
      conqueredNotables,
      notableCounts,
      desecratedApplied,
      dpsDelta,
      dpsPct: pctOf(dpsDelta, probe?.baseDps ?? null),
      ehpDelta,
      ehpPct: pctOf(ehpDelta, probe?.baseEhp ?? null),
      score: best.score,
      matchedStatTotal: best.matchedStatTotal,
      nodeImpacts: impact.nodeImpacts,
    };
    return {
      signature: best.signature,
      row,
      count: 1 + alternatives.length,
      alternatives,
    };
  };

  const maxPage = allGroups.length > 0 ? Math.floor((allGroups.length - 1) / pageSize) : 0;
  const effectivePage = Math.min(page, maxPage);
  const pageStart = effectivePage * pageSize;
  const pageGroups = allGroups.slice(pageStart, pageStart + pageSize).map(materialize);

  const scatterLimit = Math.min(allGroups.length, MAX_SCATTER_POINTS);
  const scatterPoints: TimelessScatterPoint[] = [];
  for (let i = 0; i < scatterLimit; i += 1) {
    const g = allGroups[i];
    const base = g.best.rowIndex * colCount;
    const topSet = new Set<string>();
    for (let j = 0; j < selLen && topSet.size < 4; j += 1) {
      const col = selectedCols[j];
      const pal = matrix[base + col];
      if (pal > 0 && pal <= paletteLen) topSet.add(table.notablePalette[pal - 1]);
    }
    const dpsDelta = g.best.dps100 / 100;
    const ehpDelta = g.best.ehp100 / 100;
    scatterPoints.push({
      seed: g.best.seed,
      signature: g.best.signature,
      count: 1 + g.alternatives.length,
      alternatives: g.alternatives,
      dpsDelta,
      dpsPct: pctOf(dpsDelta, probe?.baseDps ?? null),
      ehpDelta,
      ehpPct: pctOf(ehpDelta, probe?.baseEhp ?? null),
      topLegionIds: [...topSet],
    });
  }

  return {
    totalMatchedSeeds,
    totalGroups: allGroups.length,
    page: effectivePage,
    pageSize,
    groups: pageGroups,
    scatterPoints,
    ms: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started,
  };
}
