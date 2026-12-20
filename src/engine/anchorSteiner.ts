import type { Pob2TreeData } from '../types/pob2';

export interface AnchorMetricCache {
  readonly classStartId: string;
  readonly classStartIdx: number;
  readonly startAnchorPos: number;
  readonly N: number;
  readonly M: number;
  readonly id2i: ReadonlyMap<string, number>;
  readonly i2id: readonly string[];
  readonly kind: Uint8Array; // 0:start 1:small 2:notable 3:keystone 4:jewel 5:ascStart 6:ascSmall 7:ascNotable
  readonly asc: Uint8Array;
  readonly aOff: Int32Array;
  readonly aTgt: Int32Array;
  readonly anchors: Int32Array;
  readonly anchorIds: readonly string[];
  readonly anchorKind: Uint8Array;
  readonly nodeToAnchor: Int32Array; // length N, -1 if non-anchor
  readonly dist: Uint8Array; // M * M hop distances, 255 = unreachable
  readonly buildMs: number;
}

export interface SteinerTreeResult {
  nodeIndices: number[];
  nodeIds: string[];
  totalPoints: number; // allocated main-tree points EXCLUDING classStartIdx
  connected: boolean;
}

interface CacheScratch {
  ep: number;
  seen: Int32Array;
  par: Int32Array;
  q: Int32Array;
  cost: Int32Array;
  popped: Int32Array;
  deque: Int32Array;
  walkable: Uint8Array;
  deg: Int32Array;
  depth: Int32Array;
}

const metricCacheByTree = new WeakMap<Pob2TreeData, Map<string, AnchorMetricCache>>();
const scratchByCache = new WeakMap<AnchorMetricCache, CacheScratch>();

function getScratch(cache: AnchorMetricCache): CacheScratch {
  let scratch = scratchByCache.get(cache);
  if (scratch) return scratch;

  const N = cache.N;
  const walkable = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    walkable[i] =
      cache.asc[i] === 0 && cache.kind[i] < 5 && (cache.kind[i] !== 0 || i === cache.classStartIdx)
        ? 1
        : 0;
  }

  scratch = {
    ep: 0,
    seen: new Int32Array(N),
    par: new Int32Array(N),
    q: new Int32Array(N),
    cost: new Int32Array(N),
    popped: new Int32Array(N),
    deque: new Int32Array(Math.max(16, cache.aTgt.length * 2 + 4)),
    walkable,
    deg: new Int32Array(N),
    depth: new Int32Array(N),
  };
  scratchByCache.set(cache, scratch);
  return scratch;
}

function nextEpoch(scratch: CacheScratch): number {
  if (scratch.ep >= 0x7ffffff0) {
    scratch.seen.fill(0);
    scratch.popped.fill(0);
    scratch.ep = 0;
  }
  return ++scratch.ep;
}

function isWalkable(cache: AnchorMetricCache, u: number): boolean {
  if (u < 0 || u >= cache.N) return false;
  return cache.asc[u] === 0 && cache.kind[u] < 5 && (cache.kind[u] !== 0 || u === cache.classStartIdx);
}

/**
 * Builds or retrieves the cached CSR graph and all-pairs anchor hop-distance metric
 * for a given tree and class starting node.
 */
export function getAnchorMetricCache(tree: Pob2TreeData, classStartId: string): AnchorMetricCache {
  let byClass = metricCacheByTree.get(tree);
  if (byClass) {
    const hit = byClass.get(classStartId);
    if (hit) return hit;
  }

  const startedAt = performance.now();
  const i2id = Object.keys(tree.nodes);
  const N = i2id.length;
  const id2i = new Map<string, number>();
  const kind = new Uint8Array(N);
  const asc = new Uint8Array(N);

  for (let i = 0; i < N; i++) {
    const id = i2id[i];
    const nd = tree.nodes[id];
    id2i.set(id, i);
    asc[i] = nd.asc ? 1 : 0;
    kind[i] =
      nd.kind === 'small'
        ? 1
        : nd.kind === 'notable'
          ? 2
          : nd.kind === 'keystone'
            ? 3
            : nd.kind === 'jewel'
              ? 4
              : nd.kind === 'start'
                ? 0
                : nd.kind === 'ascStart'
                  ? 5
                  : nd.kind === 'ascSmall'
                    ? 6
                    : 7;
  }

  const classStartIdx = id2i.get(classStartId);
  if (classStartIdx === undefined) {
    throw new Error(`Unknown classStartId: ${classStartId}`);
  }

  let totalEdges = 0;
  for (let i = 0; i < N; i++) totalEdges += tree.nodes[i2id[i]].adj.length;

  const aOff = new Int32Array(N + 1);
  const aTgtRaw = new Int32Array(totalEdges);
  let cursor = 0;
  for (let i = 0; i < N; i++) {
    aOff[i] = cursor;
    const adj = tree.nodes[i2id[i]].adj;
    for (let j = 0; j < adj.length; j++) {
      const t = id2i.get(adj[j]);
      if (t !== undefined) aTgtRaw[cursor++] = t;
    }
  }
  aOff[N] = cursor;
  const aTgt = cursor === totalEdges ? aTgtRaw : aTgtRaw.subarray(0, cursor);

  const walkable = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    walkable[i] = !tree.nodes[i2id[i]].isOnlyImage && asc[i] === 0 && kind[i] < 5 && (kind[i] !== 0 || i === classStartIdx) ? 1 : 0;
  }

  // Discover all reachable main-tree anchors from classStartIdx.
  const q = new Int32Array(N);
  const seen = new Int32Array(N);
  const depth = new Int32Array(N);
  const anchorList: number[] = [];

  if (walkable[classStartIdx] === 1) {
    seen[classStartIdx] = 1;
    q[0] = classStartIdx;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const curr = q[head];
      const k = kind[curr];
      if (curr === classStartIdx || k === 2 || k === 3 || k === 4) {
        anchorList.push(curr);
      }
      for (let e = aOff[curr], end = aOff[curr + 1]; e < end; e++) {
        const nx = aTgt[e];
        if (seen[nx] === 1 || walkable[nx] === 0) continue;
        seen[nx] = 1;
        q[tail++] = nx;
      }
    }
  } else {
    anchorList.push(classStartIdx);
  }

  const M = anchorList.length;
  const anchors = Int32Array.from(anchorList);
  const anchorIds: string[] = new Array(M);
  const anchorKind = new Uint8Array(M);
  const nodeToAnchor = new Int32Array(N);
  nodeToAnchor.fill(-1);

  let startAnchorPos = 0;
  for (let a = 0; a < M; a++) {
    const u = anchors[a];
    if (u === classStartIdx) startAnchorPos = a;
    nodeToAnchor[u] = a;
    anchorIds[a] = i2id[u];
    anchorKind[a] = kind[u];
  }

  // Compute all-pairs shortest hop distances among all M reachable anchors.
  const dist = new Uint8Array(M * M);
  dist.fill(255);

  for (let src = 0; src < M; src++) {
    const ep = src + 2; // 1 was used in discovery BFS
    const srcNode = anchors[src];
    const rowOffset = src * M;
    seen[srcNode] = ep;
    depth[srcNode] = 0;
    q[0] = srcNode;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const curr = q[head];
      const cd = depth[curr];
      const aPos = nodeToAnchor[curr];
      if (aPos !== -1) {
        dist[rowOffset + aPos] = cd >= 254 ? 254 : cd;
      }
      const nd = cd + 1;
      for (let e = aOff[curr], end = aOff[curr + 1]; e < end; e++) {
        const nx = aTgt[e];
        if (seen[nx] === ep || walkable[nx] === 0) continue;
        seen[nx] = ep;
        depth[nx] = nd;
        q[tail++] = nx;
      }
    }
  }

  const buildMs = performance.now() - startedAt;
  const cache: AnchorMetricCache = {
    classStartId,
    classStartIdx,
    startAnchorPos,
    N,
    M,
    id2i,
    i2id,
    kind,
    asc,
    aOff,
    aTgt,
    anchors,
    anchorIds,
    anchorKind,
    nodeToAnchor,
    dist,
    buildMs,
  };

  scratchByCache.set(cache, {
    ep: M + 2,
    seen,
    par: new Int32Array(N),
    q,
    cost: new Int32Array(N),
    popped: new Int32Array(N),
    deque: new Int32Array(Math.max(16, aTgt.length * 2 + 4)),
    walkable,
    deg: new Int32Array(N),
    depth,
  });

  if (!byClass) {
    byClass = new Map<string, AnchorMetricCache>();
    metricCacheByTree.set(tree, byClass);
  }
  byClass.set(classStartId, cache);
  return cache;
}

/**
 * Finds a shortest path between two main-tree nodes avoiding ascendancy and foreign class starts.
 * Returns `[fromIdx, ..., toIdx]` inclusive, or `[]` if unreachable or invalid.
 */
export function expandShortestPathBetweenNodes(
  cache: AnchorMetricCache,
  fromIdx: number,
  toIdx: number,
): number[] {
  if (!isWalkable(cache, fromIdx) || !isWalkable(cache, toIdx)) return [];
  if (fromIdx === toIdx) return [fromIdx];

  const scratch = getScratch(cache);
  const ep = nextEpoch(scratch);
  const { seen, par, q, walkable } = scratch;
  const { aOff, aTgt } = cache;

  seen[fromIdx] = ep;
  par[fromIdx] = -1;
  q[0] = fromIdx;
  let tail = 1;
  let found = false;

  for (let head = 0; head < tail; head++) {
    const curr = q[head];
    if (curr === toIdx) {
      found = true;
      break;
    }
    for (let e = aOff[curr], end = aOff[curr + 1]; e < end; e++) {
      const nx = aTgt[e];
      if (seen[nx] === ep || walkable[nx] === 0) continue;
      seen[nx] = ep;
      par[nx] = curr;
      q[tail++] = nx;
    }
  }

  if (!found) return [];

  const path: number[] = [];
  for (let cur = toIdx; cur !== -1; cur = par[cur]) {
    path.push(cur);
  }
  path.reverse();
  return path;
}

/**
 * 0-1 BFS preferring nodes already present in `selectedNodes` (edge cost 0 into selected, 1 otherwise).
 */
function expandPathPreferringSelected(
  cache: AnchorMetricCache,
  fromIdx: number,
  toIdx: number,
  selectedNodes: ReadonlySet<number>,
): number[] {
  if (!isWalkable(cache, fromIdx) || !isWalkable(cache, toIdx)) return [];
  if (fromIdx === toIdx) return [fromIdx];

  const scratch = getScratch(cache);
  const ep = nextEpoch(scratch);
  const { seen, par, cost, popped, deque, walkable } = scratch;
  const { aOff, aTgt } = cache;

  let head = aTgt.length + 2;
  let tail = head;
  seen[fromIdx] = ep;
  cost[fromIdx] = 0;
  par[fromIdx] = -1;
  deque[tail++] = fromIdx;

  let found = false;
  while (head < tail) {
    const curr = deque[head++];
    if (popped[curr] === ep) continue;
    popped[curr] = ep;
    if (curr === toIdx) {
      found = true;
      break;
    }

    const baseCost = cost[curr];
    for (let e = aOff[curr], end = aOff[curr + 1]; e < end; e++) {
      const nx = aTgt[e];
      if (walkable[nx] === 0 || popped[nx] === ep) continue;
      const w = selectedNodes.has(nx) ? 0 : 1;
      const nd = baseCost + w;
      if (seen[nx] !== ep || nd < cost[nx]) {
        seen[nx] = ep;
        cost[nx] = nd;
        par[nx] = curr;
        if (w === 0) {
          deque[--head] = nx;
        } else {
          deque[tail++] = nx;
        }
      }
    }
  }

  if (!found) return [];

  const path: number[] = [];
  for (let cur = toIdx; cur !== -1; cur = par[cur]) {
    path.push(cur);
  }
  path.reverse();
  return path;
}

function pruneNonAnchorLeaves(
  cache: AnchorMetricCache,
  selectedNodes: Set<number>,
  protectedAnchors: ReadonlySet<number>,
): void {
  const scratch = getScratch(cache);
  const { deg, q } = scratch;
  const { aOff, aTgt } = cache;
  let tail = 0;

  for (const u of selectedNodes) {
    let d = 0;
    for (let e = aOff[u], end = aOff[u + 1]; e < end; e++) {
      const v = aTgt[e];
      if (v !== u && selectedNodes.has(v)) d++;
    }
    deg[u] = d;
    if (!protectedAnchors.has(u) && d <= 1) {
      q[tail++] = u;
    }
  }

  for (let head = 0; head < tail; head++) {
    const u = q[head];
    if (!selectedNodes.has(u) || protectedAnchors.has(u) || deg[u] > 1) continue;
    selectedNodes.delete(u);
    for (let e = aOff[u], end = aOff[u + 1]; e < end; e++) {
      const v = aTgt[e];
      if (v === u || !selectedNodes.has(v)) continue;
      const nv = deg[v] - 1;
      deg[v] = nv;
      if (!protectedAnchors.has(v) && nv <= 1) {
        q[tail++] = v;
      }
    }
  }
}

/**
 * Builds an approximate Steiner tree over the requested anchor positions rooted at `classStartIdx`.
 */
export function buildApproxSteinerTree(
  cache: AnchorMetricCache,
  anchorPositions: readonly number[],
  opts?: { maxPoints?: number },
): SteinerTreeResult {
  const selectedAnchors: number[] = [cache.startAnchorPos];
  const seenAnchorPos = new Set<number>([cache.startAnchorPos]);
  for (let i = 0; i < anchorPositions.length; i++) {
    const pos = anchorPositions[i];
    if (Number.isInteger(pos) && pos >= 0 && pos < cache.M && !seenAnchorPos.has(pos)) {
      seenAnchorPos.add(pos);
      selectedAnchors.push(pos);
    }
  }

  const K = selectedAnchors.length;
  if (K === 1) {
    const startIdx = cache.classStartIdx;
    return {
      nodeIndices: [startIdx],
      nodeIds: [cache.i2id[startIdx]],
      totalPoints: 0,
      connected: true,
    };
  }

  // Prim's MST over the metric closure (cache.dist) of selected anchors.
  const M = cache.M;
  const dist = cache.dist;
  const inTree = new Uint8Array(K);
  const minDist = new Int32Array(K);
  const parent = new Int32Array(K);
  inTree[0] = 1;
  const rootAnchorPos = selectedAnchors[0];
  for (let i = 1; i < K; i++) {
    minDist[i] = dist[rootAnchorPos * M + selectedAnchors[i]];
    parent[i] = 0;
  }

  const mstEdges: Array<[number, number]> = [];
  for (let step = 1; step < K; step++) {
    let best = -1;
    let bestD = 255;
    for (let i = 1; i < K; i++) {
      if (inTree[i] === 0 && minDist[i] < bestD) {
        bestD = minDist[i];
        best = i;
      }
    }
    if (best === -1) break;
    inTree[best] = 1;
    mstEdges.push([
      cache.anchors[selectedAnchors[parent[best]]],
      cache.anchors[selectedAnchors[best]],
    ]);

    const uRow = selectedAnchors[best] * M;
    for (let v = 1; v < K; v++) {
      if (inTree[v] === 0) {
        const d = dist[uRow + selectedAnchors[v]];
        if (d < minDist[v]) {
          minDist[v] = d;
          parent[v] = best;
        }
      }
    }
  }

  const selectedNodes = new Set<number>();
  const protectedAnchors = new Set<number>();
  for (let i = 0; i < K; i++) {
    const nodeIdx = cache.anchors[selectedAnchors[i]];
    selectedNodes.add(nodeIdx);
    protectedAnchors.add(nodeIdx);
  }

  for (let i = 0; i < mstEdges.length; i++) {
    const [fromIdx, toIdx] = mstEdges[i];
    const path = expandPathPreferringSelected(cache, fromIdx, toIdx, selectedNodes);
    for (let j = 0; j < path.length; j++) {
      selectedNodes.add(path[j]);
    }
  }

  pruneNonAnchorLeaves(cache, selectedNodes, protectedAnchors);

  let finalNodes = selectedNodes;
  if (opts?.maxPoints !== undefined && finalNodes.size - 1 > opts.maxPoints) {
    finalNodes = pruneLeavesToBudget(cache, finalNodes, opts.maxPoints, protectedAnchors);
  }

  const connected = isConnectedMainTree(cache, finalNodes);
  const nodeIndices = Array.from(finalNodes);
  nodeIndices.sort((a, b) => {
    if (a === cache.classStartIdx) return -1;
    if (b === cache.classStartIdx) return 1;
    return a - b;
  });
  const nodeIds = nodeIndices.map((idx) => cache.i2id[idx]);

  return {
    nodeIndices,
    nodeIds,
    totalPoints: Math.max(0, nodeIndices.length - 1),
    connected,
  };
}

function bfsComputeComponentAndDepths(
  cache: AnchorMetricCache,
  allowed: ReadonlySet<number>,
  outSet: Set<number>,
): void {
  const scratch = getScratch(cache);
  const ep = nextEpoch(scratch);
  const { seen, q, depth, walkable } = scratch;
  const { aOff, aTgt, classStartIdx } = cache;

  outSet.clear();
  if (walkable[classStartIdx] === 0) return;

  seen[classStartIdx] = ep;
  depth[classStartIdx] = 0;
  q[0] = classStartIdx;
  outSet.add(classStartIdx);

  for (let head = 0, tail = 1; head < tail; head++) {
    const curr = q[head];
    const nd = depth[curr] + 1;
    for (let e = aOff[curr], end = aOff[curr + 1]; e < end; e++) {
      const nx = aTgt[e];
      if (seen[nx] === ep || walkable[nx] === 0 || !allowed.has(nx)) continue;
      seen[nx] = ep;
      depth[nx] = nd;
      q[tail++] = nx;
      outSet.add(nx);
    }
  }
}

function staysConnectedWithout(
  cache: AnchorMetricCache,
  nodes: ReadonlySet<number>,
  skipIdx: number,
): boolean {
  const scratch = getScratch(cache);
  const ep = nextEpoch(scratch);
  const { seen, q, walkable } = scratch;
  const { aOff, aTgt, classStartIdx } = cache;

  if (skipIdx === classStartIdx || !nodes.has(classStartIdx)) return false;

  seen[classStartIdx] = ep;
  q[0] = classStartIdx;
  let visited = 1;
  for (let head = 0, tail = 1; head < tail; head++) {
    const curr = q[head];
    for (let e = aOff[curr], end = aOff[curr + 1]; e < end; e++) {
      const nx = aTgt[e];
      if (nx === skipIdx || seen[nx] === ep || walkable[nx] === 0 || !nodes.has(nx)) continue;
      seen[nx] = ep;
      q[tail++] = nx;
      visited++;
    }
  }
  return visited === nodes.size - 1;
}

/**
 * Prunes leaves iteratively until `result.size - 1 <= maxPoints`, always keeping
 * `classStartIdx` and a single connected main-tree component.
 */
export function pruneLeavesToBudget(
  cache: AnchorMetricCache,
  allocated: ReadonlySet<number>,
  maxPoints: number,
  protectedNodes?: ReadonlySet<number>,
): Set<number> {
  const budget = Math.max(0, Math.floor(maxPoints));
  const result = new Set<number>();
  bfsComputeComponentAndDepths(cache, allocated, result);

  if (result.size - 1 <= budget) return result;

  const scratch = getScratch(cache);
  const { deg, depth } = scratch;
  const { aOff, aTgt, classStartIdx } = cache;

  for (const u of result) {
    let d = 0;
    for (let e = aOff[u], end = aOff[u + 1]; e < end; e++) {
      const v = aTgt[e];
      if (v !== u && result.has(v)) d++;
    }
    deg[u] = d;
  }

  while (result.size - 1 > budget) {
    let bestLeaf = -1;
    let bestNonProt = -1;
    let bestDepth = -1;

    for (const u of result) {
      if (u === classStartIdx || deg[u] > 1) continue;
      const nonProt = protectedNodes?.has(u) ? 0 : 1;
      const du = depth[u];
      if (
        nonProt > bestNonProt ||
        (nonProt === bestNonProt && (du > bestDepth || (du === bestDepth && u > bestLeaf)))
      ) {
        bestLeaf = u;
        bestNonProt = nonProt;
        bestDepth = du;
      }
    }

    if (bestLeaf !== -1) {
      result.delete(bestLeaf);
      for (let e = aOff[bestLeaf], end = aOff[bestLeaf + 1]; e < end; e++) {
        const v = aTgt[e];
        if (v !== bestLeaf && result.has(v)) deg[v]--;
      }
      continue;
    }

    // No degree-1 leaf exists because remaining nodes lie on cycles: remove a non-cut node.
    const candidates: number[] = [];
    for (const u of result) {
      if (u !== classStartIdx) candidates.push(u);
    }
    candidates.sort((a, b) => {
      const pa = protectedNodes?.has(a) ? 0 : 1;
      const pb = protectedNodes?.has(b) ? 0 : 1;
      if (pa !== pb) return pb - pa;
      if (depth[a] !== depth[b]) return depth[b] - depth[a];
      return b - a;
    });

    let removed = -1;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      if (staysConnectedWithout(cache, result, cand)) {
        removed = cand;
        break;
      }
    }
    if (removed === -1) break;

    result.delete(removed);
    for (let e = aOff[removed], end = aOff[removed + 1]; e < end; e++) {
      const v = aTgt[e];
      if (v !== removed && result.has(v)) deg[v]--;
    }
    // Recompute depths since breaking a cycle can alter shortest-path depths inside `result`.
    const scratchRefreshed = getScratch(cache);
    const ep = nextEpoch(scratchRefreshed);
    const { seen, q } = scratchRefreshed;
    seen[classStartIdx] = ep;
    depth[classStartIdx] = 0;
    q[0] = classStartIdx;
    for (let head = 0, tail = 1; head < tail; head++) {
      const curr = q[head];
      const nd = depth[curr] + 1;
      for (let e = aOff[curr], end = aOff[curr + 1]; e < end; e++) {
        const nx = aTgt[e];
        if (seen[nx] === ep || !result.has(nx)) continue;
        seen[nx] = ep;
        depth[nx] = nd;
        q[tail++] = nx;
      }
    }
  }

  return result;
}

/**
 * Verifies that `allocated` forms a single connected main-tree component rooted at
 * `classStartIdx`, with zero ascendancy nodes or foreign class starts.
 */
export function isConnectedMainTree(
  cache: AnchorMetricCache,
  allocated: ReadonlySet<number>,
): boolean {
  if (allocated.size === 0 || !allocated.has(cache.classStartIdx)) return false;

  for (const u of allocated) {
    if (!isWalkable(cache, u)) return false;
  }

  const scratch = getScratch(cache);
  const ep = nextEpoch(scratch);
  const { seen, q } = scratch;
  const { aOff, aTgt, classStartIdx } = cache;

  seen[classStartIdx] = ep;
  q[0] = classStartIdx;
  let visited = 1;

  for (let head = 0, tail = 1; head < tail; head++) {
    const curr = q[head];
    for (let e = aOff[curr], end = aOff[curr + 1]; e < end; e++) {
      const nx = aTgt[e];
      if (seen[nx] === ep || !allocated.has(nx)) continue;
      seen[nx] = ep;
      q[tail++] = nx;
      visited++;
    }
  }

  return visited === allocated.size;
}

/**
 * Finds 1-for-1 degree-2 travel small-node swaps (`dropIdx -> addIdx`) where an allocated
 * non-protected small node with exactly 2 allocated neighbors `(a, b)` can be replaced by
 * an unallocated main-tree node `v` adjacent to both `a` and `b`.
 */
export function findAlternativeEqualPathSwaps(
  cache: AnchorMetricCache,
  allocated: ReadonlySet<number>,
  protectedNodes?: ReadonlySet<number>,
  maxSwaps = 24,
): Array<{ dropIdx: number; addIdx: number }> {
  if (maxSwaps <= 0) return [];

  const swaps: Array<{ dropIdx: number; addIdx: number }> = [];
  const { aOff, aTgt, kind, classStartIdx } = cache;

  for (const u of allocated) {
    if (u === classStartIdx || kind[u] !== 1 || protectedNodes?.has(u)) continue;

    let n0 = -1;
    let n1 = -1;
    let deg = 0;
    for (let e = aOff[u], end = aOff[u + 1]; e < end; e++) {
      const nx = aTgt[e];
      if (nx === u || !allocated.has(nx)) continue;
      if (deg === 0) {
        n0 = nx;
        deg = 1;
      } else if (deg === 1 && nx !== n0) {
        n1 = nx;
        deg = 2;
      } else if (nx !== n0 && nx !== n1) {
        deg = 3;
        break;
      }
    }

    if (deg !== 2) continue;
    const a = n0;
    const b = n1;

    for (let ea = aOff[a], enda = aOff[a + 1]; ea < enda; ea++) {
      const v = aTgt[ea];
      if (v === u || allocated.has(v) || !isWalkable(cache, v)) continue;

      let adjToB = false;
      for (let eb = aOff[b], endb = aOff[b + 1]; eb < endb; eb++) {
        if (aTgt[eb] === v) {
          adjToB = true;
          break;
        }
      }
      if (!adjToB) continue;

      swaps.push({ dropIdx: u, addIdx: v });
      if (swaps.length >= maxSwaps) return swaps;
    }
  }

  return swaps;
}
