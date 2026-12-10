import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildApproxSteinerTree,
  expandShortestPathBetweenNodes,
  findAlternativeEqualPathSwaps,
  getAnchorMetricCache,
  isConnectedMainTree,
  pruneLeavesToBudget,
  type AnchorMetricCache,
} from '../src/engine/anchorSteiner';
import { findShortestPassivePath } from '../src/engine/pob2Engine';
import type { Pob2TreeData } from '../src/types/pob2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const tree: Pob2TreeData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8'));

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inducedDegree(cache: AnchorMetricCache, nodes: ReadonlySet<number>, u: number): number {
  let deg = 0;
  for (let e = cache.aOff[u], end = cache.aOff[u + 1]; e < end; e++) {
    const v = cache.aTgt[e];
    if (v !== u && nodes.has(v)) deg++;
  }
  return deg;
}

describe('anchorSteiner on real 4,892-node PoE 2 tree', () => {
  const sorcStartId = tree.classes.find((c) => c.id === 'Sorceress')?.startNodeId ?? '54447';
  const warriorStartId = tree.classes.find((c) => c.id === 'Warrior')?.startNodeId ?? '47175';

  it('builds metric cache quickly (<1000ms), collects M >= 950 anchors, and satisfies symmetry & triangle inequality', () => {
    const cache = getAnchorMetricCache(tree, sorcStartId);

    expect(cache.N).toBe(Object.keys(tree.nodes).length);
    expect(cache.N).toBeGreaterThanOrEqual(4800);
    expect(cache.buildMs).toBeLessThan(1000);
    expect(cache.M).toBeGreaterThanOrEqual(950);
    expect(cache.anchors[cache.startAnchorPos]).toBe(cache.classStartIdx);
    expect(cache.nodeToAnchor[cache.classStartIdx]).toBe(cache.startAnchorPos);
    expect(cache.dist.length).toBe(cache.M * cache.M);

    // WeakMap cache hits return exact same object; different class gets distinct cache
    expect(getAnchorMetricCache(tree, sorcStartId)).toBe(cache);
    const warriorCache = getAnchorMetricCache(tree, warriorStartId);
    expect(warriorCache).not.toBe(cache);
    expect(warriorCache.classStartId).toBe(warriorStartId);

    // Every anchor is main-tree walkable and reachable
    for (let a = 0; a < cache.M; a++) {
      const idx = cache.anchors[a];
      expect(cache.asc[idx]).toBe(0);
      expect(cache.nodeToAnchor[idx]).toBe(a);
      if (a === cache.startAnchorPos) {
        expect(cache.kind[idx]).toBe(0);
      } else {
        expect([2, 3, 4]).toContain(cache.kind[idx]);
      }
      expect(cache.dist[a * cache.M + a]).toBe(0);
    }

    // Symmetry check across all pairs and triangle inequality across sampled triples
    const M = cache.M;
    const dist = cache.dist;
    let asymCount = 0;
    let invalidDistCount = 0;
    for (let i = 0; i < M; i++) {
      const rowI = i * M;
      for (let j = i + 1; j < M; j++) {
        const dij = dist[rowI + j];
        const dji = dist[j * M + i];
        if (dij !== dji) asymCount++;
        if (dij === 0 || dij >= 255) invalidDistCount++;
      }
    }
    expect(asymCount).toBe(0);
    expect(invalidDistCount).toBe(0);

    const rng = mulberry32(42);
    let triangleViolations = 0;
    for (let s = 0; s < 500; s++) {
      const i = Math.floor(rng() * M);
      const j = Math.floor(rng() * M);
      const k = Math.floor(rng() * M);
      const dij = dist[i * M + j];
      const dik = dist[i * M + k];
      const dkj = dist[k * M + j];
      if (dik < 254 && dkj < 254 && dij > dik + dkj) {
        triangleViolations++;
      }
    }
    expect(triangleViolations).toBe(0);
  });

  it('expands shortest paths matching hop distance and avoiding ascendancy/foreign starts', () => {
    const cache = getAnchorMetricCache(tree, sorcStartId);
    expect(expandShortestPathBetweenNodes(cache, cache.classStartIdx, cache.classStartIdx)).toEqual([
      cache.classStartIdx,
    ]);

    // Ascendancy node and foreign class start must be unreachable
    const ascIdx = cache.i2id.findIndex((_, i) => cache.asc[i] === 1);
    const foreignStartIdx = cache.id2i.get(warriorStartId)!;
    expect(ascIdx).toBeGreaterThanOrEqual(0);
    expect(expandShortestPathBetweenNodes(cache, cache.classStartIdx, ascIdx)).toEqual([]);
    expect(expandShortestPathBetweenNodes(cache, cache.classStartIdx, foreignStartIdx)).toEqual([]);

    // Compare against pob2Engine.findShortestPassivePath for several keystones
    const keystonePositions: number[] = [];
    for (let a = 0; a < cache.M; a++) {
      if (cache.anchorKind[a] === 3) keystonePositions.push(a);
    }
    expect(keystonePositions.length).toBeGreaterThanOrEqual(10);

    for (const kPos of keystonePositions.slice(0, 8)) {
      const kIdx = cache.anchors[kPos];
      const path = expandShortestPathBetweenNodes(cache, cache.classStartIdx, kIdx);
      expect(path[0]).toBe(cache.classStartIdx);
      expect(path[path.length - 1]).toBe(kIdx);
      expect(path.length - 1).toBe(cache.dist[cache.startAnchorPos * cache.M + kPos]);

      const enginePath = findShortestPassivePath(
        tree,
        new Set([sorcStartId]),
        cache.i2id[kIdx],
        sorcStartId,
        null,
      );
      expect(path.length - 1).toBe(enginePath.length);

      for (const u of path) {
        expect(cache.asc[u]).toBe(0);
        if (cache.kind[u] === 0) expect(u).toBe(cache.classStartIdx);
      }
    }
  });

  it('builds 100 random anchor-set Steiner trees (including opposite-side keystones) with 100% connectivity and zero dangling leaves', () => {
    const cache = getAnchorMetricCache(tree, sorcStartId);
    const rng = mulberry32(1337);

    const keystonePositions: number[] = [];
    for (let a = 0; a < cache.M; a++) {
      if (cache.anchorKind[a] === 3) keystonePositions.push(a);
    }
    // Find two keystones maximally far apart in hop distance
    let farA = keystonePositions[0];
    let farB = keystonePositions[1];
    let maxD = -1;
    for (let i = 0; i < keystonePositions.length; i++) {
      for (let j = i + 1; j < keystonePositions.length; j++) {
        const d = cache.dist[keystonePositions[i] * cache.M + keystonePositions[j]];
        if (d < 255 && d > maxD) {
          maxD = d;
          farA = keystonePositions[i];
          farB = keystonePositions[j];
        }
      }
    }
    expect(maxD).toBeGreaterThan(25);

    for (let trial = 0; trial < 100; trial++) {
      const count = 2 + Math.floor(rng() * 14);
      const chosen = new Set<number>();
      if (trial % 5 === 0) {
        // Force opposite-side keystones on every 5th trial
        chosen.add(farA);
        chosen.add(farB);
      }
      while (chosen.size < count) {
        chosen.add(Math.floor(rng() * cache.M));
      }

      const anchorPositions = Array.from(chosen);
      const res = buildApproxSteinerTree(cache, anchorPositions);
      const nodeSet = new Set(res.nodeIndices);

      expect(res.connected).toBe(true);
      expect(isConnectedMainTree(cache, nodeSet)).toBe(true);
      expect(res.nodeIndices.length).toBe(res.nodeIds.length);
      expect(res.totalPoints).toBe(res.nodeIndices.length - 1);
      expect(nodeSet.has(cache.classStartIdx)).toBe(true);

      // All requested anchors must be included
      for (const aPos of anchorPositions) {
        expect(nodeSet.has(cache.anchors[aPos])).toBe(true);
      }

      const protectedSet = new Set<number>([
        cache.classStartIdx,
        ...anchorPositions.map((p) => cache.anchors[p]),
      ]);

      for (const u of res.nodeIndices) {
        // Zero ascendancy nodes and zero foreign class starts
        expect(cache.asc[u]).toBe(0);
        expect(cache.kind[u]).toBeLessThan(5);
        if (cache.kind[u] === 0) {
          expect(u).toBe(cache.classStartIdx);
        }
        // Zero dangling non-anchor leaves
        if (!protectedSet.has(u)) {
          expect(inducedDegree(cache, nodeSet, u)).toBeGreaterThanOrEqual(2);
        }
      }
    }
  });

  it('enforces maxPoints budgets via pruneLeavesToBudget while staying connected', () => {
    const cache = getAnchorMetricCache(tree, warriorStartId);
    const rng = mulberry32(9001);

    const anchorPositions: number[] = [];
    for (let i = 0; i < 12; i++) {
      anchorPositions.push(Math.floor(rng() * cache.M));
    }

    const full = buildApproxSteinerTree(cache, anchorPositions);
    expect(full.totalPoints).toBeGreaterThan(20);

    const budgets = [0, 1, 5, 12, Math.floor(full.totalPoints / 2), full.totalPoints - 1];
    const fullSet = new Set(full.nodeIndices);
    const protectedSet = new Set<number>([
      cache.classStartIdx,
      ...anchorPositions.map((p) => cache.anchors[p]),
    ]);

    for (const maxPoints of budgets) {
      const pruned = pruneLeavesToBudget(cache, fullSet, maxPoints, protectedSet);
      expect(pruned.size - 1).toBeLessThanOrEqual(maxPoints);
      expect(pruned.has(cache.classStartIdx)).toBe(true);
      expect(isConnectedMainTree(cache, pruned)).toBe(true);

      const budgeted = buildApproxSteinerTree(cache, anchorPositions, { maxPoints });
      expect(budgeted.connected).toBe(true);
      expect(budgeted.totalPoints).toBeLessThanOrEqual(maxPoints);
      expect(isConnectedMainTree(cache, new Set(budgeted.nodeIndices))).toBe(true);
    }

    // Verify protected leaves are preserved over non-protected leaves when possible
    const pathA = expandShortestPathBetweenNodes(cache, cache.classStartIdx, cache.anchors[anchorPositions[0]]);
    const pathB = expandShortestPathBetweenNodes(cache, cache.classStartIdx, cache.anchors[anchorPositions[1]]);
    const combined = new Set<number>([...pathA, ...pathB]);
    const leafA = pathA[pathA.length - 1];
    const leafB = pathB[pathB.length - 1];
    if (leafA !== leafB && inducedDegree(cache, combined, leafA) === 1 && inducedDegree(cache, combined, leafB) === 1) {
      const onlyProtectA = new Set<number>([cache.classStartIdx, leafA]);
      const prunedOne = pruneLeavesToBudget(cache, combined, combined.size - 2, onlyProtectA);
      expect(prunedOne.size).toBe(combined.size - 1);
      expect(prunedOne.has(leafA)).toBe(true);
      expect(isConnectedMainTree(cache, prunedOne)).toBe(true);
    }
  });

  it('finds connectivity-preserving 1-for-1 equal-path swaps via findAlternativeEqualPathSwaps', () => {
    const cache = getAnchorMetricCache(tree, sorcStartId);
    const rng = mulberry32(2026);
    let totalSwapsVerified = 0;

    for (let trial = 0; trial < 30; trial++) {
      const anchorPositions: number[] = [];
      for (let i = 0; i < 10; i++) {
        anchorPositions.push(Math.floor(rng() * cache.M));
      }
      const steiner = buildApproxSteinerTree(cache, anchorPositions);
      const allocated = new Set(steiner.nodeIndices);
      const protectedSet = new Set<number>([
        cache.classStartIdx,
        ...anchorPositions.map((p) => cache.anchors[p]),
      ]);

      const swaps = findAlternativeEqualPathSwaps(cache, allocated, protectedSet, 24);
      expect(swaps.length).toBeLessThanOrEqual(24);

      for (const { dropIdx, addIdx } of swaps) {
        expect(allocated.has(dropIdx)).toBe(true);
        expect(allocated.has(addIdx)).toBe(false);
        expect(protectedSet.has(dropIdx)).toBe(false);
        expect(cache.kind[dropIdx]).toBe(1);
        expect(cache.asc[addIdx]).toBe(0);
        if (cache.kind[addIdx] === 0) expect(addIdx).toBe(cache.classStartIdx);

        const swapped = new Set(allocated);
        swapped.delete(dropIdx);
        swapped.add(addIdx);

        expect(swapped.size).toBe(allocated.size);
        expect(isConnectedMainTree(cache, swapped)).toBe(true);
        totalSwapsVerified++;
      }
    }

    // Real PoE 2 tree has many diamond small-node bridges around class starts & clusters
    expect(totalSwapsVerified).toBeGreaterThan(0);
  });

  it('rejects disconnected, ascendancy, and foreign-start allocations in isConnectedMainTree', () => {
    const cache = getAnchorMetricCache(tree, sorcStartId);
    const startNeighbor = cache.aTgt[cache.aOff[cache.classStartIdx]];

    expect(isConnectedMainTree(cache, new Set())).toBe(false);
    expect(isConnectedMainTree(cache, new Set([startNeighbor]))).toBe(false);
    expect(isConnectedMainTree(cache, new Set([cache.classStartIdx]))).toBe(true);
    expect(isConnectedMainTree(cache, new Set([cache.classStartIdx, startNeighbor]))).toBe(true);

    const ascIdx = cache.i2id.findIndex((_, i) => cache.asc[i] === 1);
    const foreignStartIdx = cache.id2i.get(warriorStartId)!;
    expect(isConnectedMainTree(cache, new Set([cache.classStartIdx, ascIdx]))).toBe(false);
    expect(isConnectedMainTree(cache, new Set([cache.classStartIdx, foreignStartIdx]))).toBe(false);

    // Add a distant node disconnected from classStartIdx
    const farAnchor = cache.anchors.find((idx) => cache.dist[cache.startAnchorPos * cache.M + cache.nodeToAnchor[idx]] > 10)!;
    expect(isConnectedMainTree(cache, new Set([cache.classStartIdx, farAnchor]))).toBe(false);
  });
});
