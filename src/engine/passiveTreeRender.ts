import type {
  Pob2ClassDef,
  Pob2JewelItem,
  Pob2TreeData,
  Pob2TreeHeatmapResult,
  Pob2TreeNode,
} from '../types/pob2';
import type { Pob2TimelessSocketOverride } from '../types/timeless';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import { isPassiveNodeAvailableForVariants } from './passiveVariantBranches';

const PI2 = Math.PI * 2;
const CELL = 256;
const BIAS = 4096;

export interface TreeRenderCache {
  visibleNodes: Pob2TreeNode[];
  visibleNodeSet: Set<string>;
  denseIdx: Int32Array;
  discs: Float32Array;
  edgeCount: number;
  eAId: string[];
  eBId: string[];
  eType: Uint8Array;
  eGeo: Float32Array;
  eBnd: Float32Array;
  grid: Map<number, number[]>;
}

const denseMapCache = new WeakMap<Pob2TreeData, Map<string, number>>();
function getDenseMap(tree: Pob2TreeData): Map<string, number> {
  let m = denseMapCache.get(tree);
  if (!m) {
    m = new Map();
    const ids = Object.keys(tree.nodes);
    for (let i = 0; i < ids.length; i++) m.set(ids[i], i);
    denseMapCache.set(tree, m);
  }
  return m;
}

export function prepareTreeRenderCache(
  tree: Pob2TreeData,
  focusMode: 'main' | 'ascendancy',
  ascName: string | null,
  variantOverrides: Readonly<Record<string, string>> = {},
): TreeRenderCache {
  const idMap = getDenseMap(tree);
  const visibleNodes: Pob2TreeNode[] = [];
  const visibleNodeSet = new Set<string>();
  for (const n of Object.values(tree.nodes)) {
    if (!n.isOnlyImage && (focusMode === 'ascendancy' ? Boolean(ascName && n.asc === ascName) : !n.asc)
      && isPassiveNodeAvailableForVariants(tree, { variantOverrides }, n.id)) {
      visibleNodes.push(n);
      visibleNodeSet.add(n.id);
    }
  }

  const vLen = visibleNodes.length;
  const denseIdx = new Int32Array(vLen);
  const grid = new Map<number, number[]>();
  const groups = new Map<number, [number, number, number, number]>();

  for (let i = 0; i < vLen; i++) {
    const n = visibleNodes[i];
    denseIdx[i] = idMap.get(n.id) ?? -1;
    const key = ((Math.floor(n.x / CELL) + BIAS) << 14) | (Math.floor(n.y / CELL) + BIAS);
    const b = grid.get(key);
    if (b) b.push(i); else grid.set(key, [i]);

    if (n.kind !== 'start') {
      const gc = tree.groupCenters[String(n.group)];
      if (gc) {
        const r = Math.hypot(n.x - gc[0], n.y - gc[1]), g = groups.get(n.group);
        if (!g) groups.set(n.group, [r, 1, gc[0], gc[1]]);
        else { g[1]++; if (r > g[0]) g[0] = r; }
      }
    }
  }

  const dList: number[] = [];
  for (const g of groups.values()) if (g[1] >= 3 && g[0] >= 120 && g[0] <= 900) dList.push(g[2], g[3], g[0] + 115);

  const eAId: string[] = [], eBId: string[] = [], eT: number[] = [], eG: number[] = [], eB: number[] = [];
  for (let i = 0; i < tree.edges.length; i++) {
    const e = tree.edges[i];
    if (!visibleNodeSet.has(e[0]) || !visibleNodeSet.has(e[1])) continue;
    const a = tree.nodes[e[0]], b = tree.nodes[e[1]];
    if (!a || !b) continue;
    eAId.push(e[0]); eBId.push(e[1]);
    eB.push(Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y));

    let cx = 0, cy = 0, orbR = 0, arc = false;
    if (e.length === 4) {
      if (e[2] === 0) {
        const co = e[3], dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
        orbR = tree.orbitRadii[Math.abs(co)] ?? 0;
        if (orbR > 0 && dist > 1 && dist < orbR * 2) {
          const perp = Math.sqrt(orbR * orbR - (dist * dist) / 4) * (co > 0 ? 1 : -1);
          cx = a.x + dx * 0.5 + perp * (dy / dist); cy = a.y + dy * 0.5 - perp * (dx / dist); arc = true;
        }
      } else {
        const gc = tree.groupCenters[String(e[2])];
        orbR = tree.orbitRadii[e[3]] ?? 0;
        if (gc && orbR > 0) { cx = gc[0]; cy = gc[1]; arc = true; }
      }
    }
    if (arc) {
      const a1 = Math.atan2(a.y - cy, a.x - cx), a2 = Math.atan2(b.y - cy, b.x - cx);
      let diff = a2 - a1;
      while (diff > Math.PI) diff -= PI2;
      while (diff < -Math.PI) diff += PI2;
      eT.push(diff < 0 ? 2 : 1);
      eG.push(cx, cy, orbR, a1, a2, cx + Math.cos(a1) * orbR, cy + Math.sin(a1) * orbR);
    } else {
      eT.push(0); eG.push(a.x, a.y, b.x, b.y, 0, 0, 0);
    }
  }

  return {
    visibleNodes, visibleNodeSet, denseIdx, discs: new Float32Array(dList),
    edgeCount: eAId.length, eAId, eBId, eType: new Uint8Array(eT), eGeo: new Float32Array(eG), eBnd: new Float32Array(eB), grid,
  };
}

export function hitTestSpatial(cache: TreeRenderCache, wx: number, wy: number, zoom: number): Pob2TreeNode | null {
  const maxD = Math.max(105, 16 / zoom), nodes = cache.visibleNodes, grid = cache.grid;
  let bestD2 = maxD * maxD, best: Pob2TreeNode | null = null;
  const gx0 = Math.floor((wx - maxD) / CELL) + BIAS, gx1 = Math.floor((wx + maxD) / CELL) + BIAS;
  const gy0 = Math.floor((wy - maxD) / CELL) + BIAS, gy1 = Math.floor((wy + maxD) / CELL) + BIAS;
  for (let gx = gx0; gx <= gx1; gx++) {
    const xk = gx << 14;
    for (let gy = gy0; gy <= gy1; gy++) {
      const b = grid.get(xk | gy);
      if (!b) continue;
      for (let i = 0; i < b.length; i++) {
        const n = nodes[b[i]], dx = n.x - wx, dy = n.y - wy, d2 = dx * dx + dy * dy;
        if (d2 < bestD2) { bestD2 = d2; best = n; }
      }
    }
  }
  return best;
}

export interface TreeRenderFrameArgs {
  ctx: CanvasRenderingContext2D;
  tree: Pob2TreeData;
  cache: TreeRenderCache;
  size: { width: number; height: number };
  dpr: number;
  camera: { x: number; y: number; zoom: number };
  focusMode: 'main' | 'ascendancy';
  allocatedSet: Set<string>;
  ws1Set: Set<string>;
  ws2Set: Set<string>;
  ws3Set?: Set<string>;
  effectiveAllocForHover: Set<string>;
  anointedNodeId?: string | null;
  hoverPathSet: Set<string>;
  searchMatches: Set<string>;
  powerHighlightIds: Set<string>;
  proposalAddedIds?: Set<string>;
  proposalRemovedIds?: Set<string>;
  proposalMovedIds?: Set<string>;
  proposalRentTempIds?: Set<string>;
  heatmap?: Pob2TreeHeatmapResult | null;
  selectedNodeId: string | null;
  hoveredId: string | null;
  socketedJewels: Record<string, string>;
  jewelItems?: Record<string, string>;
  timelessOverrides?: Record<string, Pob2TimelessSocketOverride>;
  jewelMap: Map<string, Pob2JewelItem>;
  cls?: Pob2ClassDef;
}

/** Infers passive-tree radius (in PoE2 tree coordinate units) for raw pasted/imported jewel text. */
export function inferRawJewelRadius(rawText: string): { radius: number; isTimelost: boolean } | null {
  if (!rawText || !rawText.trim()) return null;
  if (/timeless jewel|heroic tragedy|undying hate|무궁한 주얼|영웅적인 비극|죽지 않는 증오/i.test(rawText)) {
    return { radius: 1260, isTimelost: false };
  }
  const isTimelost = /time-lost|시간\s*상실/i.test(rawText);
  const explicit = rawText.match(/Radius:\s*(Very Large|Large|Medium|Small)/i)?.[1]?.toLowerCase();
  if (explicit === 'very large') return { radius: 2100, isTimelost };
  if (explicit === 'large') return { radius: 1750, isTimelost };
  if (explicit === 'medium') return { radius: 1300, isTimelost };
  if (explicit === 'small') return { radius: 900, isTimelost };
  if (/against the darkness|controlled metamorphosis|from nothing|어둠에 맞서|제어된 변태/i.test(rawText)) {
    return { radius: 1750, isTimelost };
  }
  if (isTimelost) return { radius: 1300, isTimelost: true };
  return null;
}

const HM_RGB = { dps: '242,138,58', ehp: '64,218,156', life: '240,84,102', es: '92,188,250' } as const;
const HM_ALPHA = [0.16, 0.28, 0.42, 0.58];
const EDGE_STYLES: ReadonlyArray<[string, number, number, string, number, number]> = [
  ['rgba(71,201,148,0.28)', 5.5, 86, '#58dfa8', 2.1, 34],
  ['rgba(226,109,90,0.30)', 5.8, 90, '#f08675', 2.2, 36],
  ['rgba(79,209,165,0.30)', 5.8, 90, '#6fe6be', 2.2, 36],
  ['rgba(218,174,86,0.30)', 6.2, 95, '#e8c170', 2.4, 38],
  ['rgba(88,196,255,0.34)', 6.4, 96, '#7dd3fc', 2.5, 40],
  ['rgba(167,139,250,0.32)', 5.8, 90, '#a78bfa', 2.2, 36],
];

const EMPTY_ID_SET = new Set<string>();

export function renderTreeFrame(a: TreeRenderFrameArgs): void {
  const {
    ctx, tree, cache, size, dpr, camera, focusMode, allocatedSet: al, ws1Set: w1, ws2Set: w2, ws3Set: w3 = EMPTY_ID_SET,
    effectiveAllocForHover: ef, anointedNodeId: anoId, hoverPathSet: hp, searchMatches: sm,
    powerHighlightIds: pw, proposalAddedIds: pAdd = EMPTY_ID_SET, proposalRemovedIds: pRem = EMPTY_ID_SET,
    proposalMovedIds: pMove = EMPTY_ID_SET,
    proposalRentTempIds: pRent = EMPTY_ID_SET,
    heatmap, selectedNodeId: selId, hoveredId: hovId, socketedJewels: sj, jewelItems: ji, timelessOverrides: tlOvr, jewelMap, cls,
  } = a;

  const w = size.width, h = size.height, hw = w * 0.5, hh = h * 0.5, cx = camera.x, cy = camera.y, z = camera.zoom;
  const sxOf = (x: number) => (x - cx) * z + hw, syOf = (y: number) => (y - cy) * z + hh;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const bg = ctx.createRadialGradient(hw, hh, 20, hw, hh, Math.max(w, h) * 0.78);
  bg.addColorStop(0, '#121722'); bg.addColorStop(0.6, '#0c1017'); bg.addColorStop(1, '#080a0f');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

  const vMinX = cx - hw / z - 1200, vMaxX = cx + hw / z + 1200, vMinY = cy - hh / z - 1200, vMaxY = cy + hh / z + 1200;

  if (focusMode === 'main') {
    const c0x = sxOf(0), c0y = syOf(0), oR = 1490 * z;
    if (c0x + oR > -40 && c0x - oR < w + 40 && c0y + oR > -40 && c0y - oR < h + 40) {
      ctx.save();
      const hg = ctx.createRadialGradient(c0x, c0y, oR * 0.15, c0x, c0y, oR);
      hg.addColorStop(0, 'rgba(38,33,24,0.42)'); hg.addColorStop(0.75, 'rgba(20,24,34,0.52)'); hg.addColorStop(1, 'rgba(13,17,25,0.08)');
      ctx.beginPath(); ctx.arc(c0x, c0y, oR, 0, PI2); ctx.fillStyle = hg; ctx.fill();
      ctx.strokeStyle = 'rgba(196,158,92,0.24)'; ctx.lineWidth = Math.max(1, 22 * z); ctx.stroke();
      ctx.beginPath(); ctx.arc(c0x, c0y, oR * 0.72, 0, PI2);
      ctx.strokeStyle = 'rgba(196,158,92,0.14)'; ctx.lineWidth = Math.max(0.8, 12 * z); ctx.stroke();
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const ang = (k * Math.PI) / 3 + Math.PI / 6, cs = Math.cos(ang), sn = Math.sin(ang);
        ctx.moveTo(c0x + cs * oR * 0.34, c0y + sn * oR * 0.34); ctx.lineTo(c0x + cs * oR * 0.98, c0y + sn * oR * 0.98);
      }
      ctx.strokeStyle = 'rgba(196,158,92,0.12)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();
    }
  }

  const discs = cache.discs;
  if (discs.length > 0) {
    ctx.beginPath();
    let any = false;
    for (let i = 0; i < discs.length; i += 3) {
      const dx = discs[i], dy = discs[i + 1], r = discs[i + 2], sr = r * z;
      if (sr < 6 || dx + r < vMinX || dx - r > vMaxX || dy + r < vMinY || dy - r > vMaxY) continue;
      const sx = sxOf(dx), sy = syOf(dy);
      ctx.moveTo(sx + sr, sy); ctx.arc(sx, sy, sr, 0, PI2); any = true;
    }
    if (any) { ctx.fillStyle = 'rgba(20,26,37,0.62)'; ctx.fill(); ctx.lineWidth = 0.85; ctx.strokeStyle = 'rgba(84,98,124,0.16)'; ctx.stroke(); }
  }

  const drawnRadiusSockets = new Set<string>();
  const drawJewelRadius = (sockId: string, radius: number, tl: boolean) => {
    if (drawnRadiusSockets.has(sockId) || radius <= 0 || !al.has(sockId) || !cache.visibleNodeSet.has(sockId)) return;
    const sock = tree.nodes[sockId];
    if (!sock) return;
    drawnRadiusSockets.add(sockId);
    ctx.save(); ctx.beginPath(); ctx.arc(sxOf(sock.x), syOf(sock.y), radius * z, 0, PI2);
    ctx.fillStyle = tl ? 'rgba(71,201,148,0.085)' : 'rgba(212,168,83,0.085)'; ctx.fill();
    ctx.lineWidth = 1.5; ctx.setLineDash([7, 5]);
    ctx.strokeStyle = tl ? 'rgba(71,201,148,0.68)' : 'rgba(224,180,92,0.7)'; ctx.stroke(); ctx.restore();
  };
  const timelessConqueredTone = new Map<string, 'heroic' | 'hate' | 'desecrated'>();
  if (tlOvr) {
    for (const sockId in tlOvr) {
      const ovr = tlOvr[sockId];
      if (!ovr || !al.has(sockId) || !cache.visibleNodeSet.has(sockId)) continue;
      const sock = tree.nodes[sockId];
      if (sock) {
        drawnRadiusSockets.add(sockId);
        const isHate = ovr.family === 'hate';
        const rsx = sxOf(sock.x);
        const rsy = syOf(sock.y);
        const rr = 1260 * z;
        ctx.save();
        const rg = ctx.createRadialGradient(rsx, rsy, rr * 0.08, rsx, rsy, rr);
        if (isHate) {
          rg.addColorStop(0, 'rgba(167,139,250,0.18)');
          rg.addColorStop(0.7, 'rgba(139,92,246,0.08)');
          rg.addColorStop(1, 'rgba(124,58,237,0.02)');
        } else {
          rg.addColorStop(0, 'rgba(239,191,101,0.16)');
          rg.addColorStop(0.7, 'rgba(212,168,83,0.075)');
          rg.addColorStop(1, 'rgba(212,168,83,0.015)');
        }
        ctx.beginPath();
        ctx.arc(rsx, rsy, rr, 0, PI2);
        ctx.fillStyle = rg;
        ctx.fill();
        // Solved Exile-inspired luminous outer ring + soft ambient glow halo
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = isHate ? 'rgba(167,139,250,0.22)' : 'rgba(239,191,101,0.22)';
        ctx.stroke();
        ctx.lineWidth = 1.65;
        ctx.strokeStyle = isHate ? 'rgba(186,158,255,0.86)' : 'rgba(240,198,112,0.84)';
        ctx.stroke();
        ctx.restore();
      }
      for (const nid in ovr.conqueredNotables) {
        const lid = ovr.conqueredNotables[nid];
        timelessConqueredTone.set(
          nid,
          lid?.startsWith('abyss_notable_override_') ? 'desecrated' : ovr.family === 'hate' ? 'hate' : 'heroic',
        );
      }
    }
  }
  for (const sockId in sj) {
    const jId = sj[sockId];
    if (!jId) continue;
    const jw = jewelMap.get(jId);
    if (jw && jw.radius > 0) drawJewelRadius(sockId, jw.radius, jw.rarity === 'timelost');
  }
  if (ji) {
    for (const sockId in ji) {
      const inferred = inferRawJewelRadius(ji[sockId]);
      if (inferred) drawJewelRadius(sockId, inferred.radius, inferred.isTimelost);
    }
  }

  const { eGeo, eBnd, eType, eAId, eBId } = cache;
  const addE = (i: number) => {
    const g = i * 7, t = eType[i];
    if (t > 0) { ctx.moveTo(sxOf(eGeo[g + 5]), syOf(eGeo[g + 6])); ctx.arc(sxOf(eGeo[g]), syOf(eGeo[g + 1]), eGeo[g + 2] * z, eGeo[g + 3], eGeo[g + 4], t === 2); }
    else { ctx.moveTo(sxOf(eGeo[g]), syOf(eGeo[g + 1])); ctx.lineTo(sxOf(eGeo[g + 2]), syOf(eGeo[g + 3])); }
  };
  const hiE: number[][] = [[], [], [], [], [], []];
  const h1 = w1.size > 0, h2 = w2.size > 0, h3 = w3.size > 0, hh0 = hp.size > 0, hasPAdd = pAdd.size > 0;
  ctx.lineCap = 'round'; ctx.beginPath();
  let anyBase = false;
  for (let i = 0; i < cache.edgeCount; i++) {
    const b = i * 4;
    if (eBnd[b + 1] < vMinX || eBnd[b] > vMaxX || eBnd[b + 3] < vMinY || eBnd[b + 2] > vMaxY) continue;
    const u = eAId[i], v = eBId[i], uA = al.has(u), vA = al.has(v);
    if (uA && vA) hiE[3].push(i);
    else if (hasPAdd && (uA || pAdd.has(u)) && (vA || pAdd.has(v)) && (pAdd.has(u) || pAdd.has(v))) hiE[4].push(i);
    else if (h1 && (w1.has(u) || uA) && (w1.has(v) || vA) && (w1.has(u) || w1.has(v))) hiE[1].push(i);
    else if (h2 && (w2.has(u) || uA) && (w2.has(v) || vA) && (w2.has(u) || w2.has(v))) hiE[2].push(i);
    else if (h3 && (w3.has(u) || uA) && (w3.has(v) || vA) && (w3.has(u) || w3.has(v))) hiE[5].push(i);
    else if (hh0 && (ef.has(u) || hp.has(u)) && (ef.has(v) || hp.has(v)) && (hp.has(u) || hp.has(v))) hiE[0].push(i);
    else { addE(i); anyBase = true; }
  }
  if (anyBase) { ctx.strokeStyle = 'rgba(78,92,118,0.36)'; ctx.lineWidth = Math.max(1.05, 18 * z); ctx.stroke(); }
  for (let g = 0; g < 6; g++) {
    const list = hiE[g];
    if (list.length === 0) continue;
    const [bl, bMin, bMul, cr, cMin, cMul] = EDGE_STYLES[g];
    ctx.save();
    if (g === 1) ctx.setLineDash([9, 4]);
    else if (g === 2) ctx.setLineDash([2.5, 4]);
    else if (g === 5) ctx.setLineDash([7, 3, 2, 3]);
    ctx.beginPath(); for (let i = 0; i < list.length; i++) addE(list[i]);
    ctx.strokeStyle = bl; ctx.lineWidth = Math.max(bMin, bMul * z); ctx.stroke();
    ctx.strokeStyle = cr; ctx.lineWidth = Math.max(cMin, cMul * z); ctx.stroke();
    ctx.restore();
  }

  const nodes = cache.visibleNodes, dIdx = cache.denseIdx;
  const rSm = Math.max(2.5, 42 * z), rNb = Math.max(4.8, 76 * z), rAscNb = Math.max(6.0, 76 * z), rKs = Math.max(6.0, 102 * z);
  if (heatmap) {
    const hm = heatmap.intensities, bands: number[][] = [[], [], [], []];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i], di = dIdx[i];
      if (di < 0 || n.x < vMinX || n.x > vMaxX || n.y < vMinY || n.y > vMaxY) continue;
      const it = hm[di];
      if (it <= 0.08) continue;
      const bR = n.kind === 'keystone' ? rKs : n.kind === 'ascNotable' ? rAscNb : n.kind === 'notable' ? rNb : rSm;
      bands[it >= 0.82 ? 3 : it >= 0.6 ? 2 : it >= 0.35 ? 1 : 0].push(sxOf(n.x), syOf(n.y), bR + 2.5 + it * (n.kind === 'small' || n.kind === 'ascSmall' ? 5.5 : 8.5));
    }
    const rgb = HM_RGB[heatmap.metric];
    for (let b = 0; b < 4; b++) {
      const c = bands[b];
      if (c.length === 0) continue;
      ctx.beginPath();
      for (let j = 0; j < c.length; j += 3) { ctx.moveTo(c[j] + c[j + 2], c[j + 1]); ctx.arc(c[j], c[j + 1], c[j + 2], 0, PI2); }
      ctx.fillStyle = `rgba(${rgb},${HM_ALPHA[b]})`; ctx.fill();
    }
  }

  const labels: Array<[number, number, string, number, boolean, number]> = [];
  const plainNb: Pob2TreeNode[] = [], specUn: Pob2TreeNode[] = [], allocL: Pob2TreeNode[] = [];
  ctx.beginPath();
  let anySm = false;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i], id = n.id;
    if (n.x < vMinX || n.x > vMaxX || n.y < vMinY || n.y > vMaxY) continue;
    if (al.has(id) || w1.has(id) || w2.has(id) || w3.has(id) || anoId === id || (n.kind === 'start' && id === cls?.startNodeId)) { allocL.push(n); continue; }
    const spec = id === hovId || id === selId || hp.has(id) || sm.has(id) || pw.has(id) || pAdd.has(id) || pRem.has(id) || pMove.has(id) || pRent.has(id) || timelessConqueredTone.has(id);
    if (n.kind === 'small' || n.kind === 'ascSmall') {
      if (spec) specUn.push(n); else { const sx = sxOf(n.x), sy = syOf(n.y); ctx.moveTo(sx + rSm, sy); ctx.arc(sx, sy, rSm, 0, PI2); anySm = true; }
    } else if (!spec && n.kind === 'notable') plainNb.push(n);
    else specUn.push(n);
  }
  if (anySm) { ctx.fillStyle = '#10141d'; ctx.fill(); ctx.lineWidth = 1.1; ctx.strokeStyle = '#313a4d'; ctx.stroke(); }
  if (plainNb.length > 0) {
    for (const [r, f, st] of (rNb >= 4.5 ? [[rNb, '#161b26', '#65728b'], [rNb * 0.56, '#0b0e14', ''], [rNb * 0.28, '#58667f', '']] : [[rNb, '#161b26', '#65728b']]) as Array<[number, string, string]>) {
      ctx.beginPath();
      for (let i = 0; i < plainNb.length; i++) { const sx = sxOf(plainNb[i].x), sy = syOf(plainNb[i].y); ctx.moveTo(sx + r, sy); ctx.arc(sx, sy, r, 0, PI2); }
      ctx.fillStyle = f; ctx.fill();
      if (st) { ctx.lineWidth = 1.1; ctx.strokeStyle = st; ctx.stroke(); }
    }
  }

  for (let pass = 0; pass < 2; pass++) {
    const list = pass === 0 ? specUn : allocL;
    for (let li = 0; li < list.length; li++) {
      const n = list[li], sx = sxOf(n.x), sy = syOf(n.y), id = n.id, k = n.kind;
      const alloc = al.has(id), in1 = w1.has(id), in2 = w2.has(id), in3 = w3.has(id), ano = anoId === id;
      const mat = sm.has(id), pow = pw.has(id), sel = selId === id, hov = hovId === id;
      const propAdd = pAdd.has(id), propRem = pRem.has(id), propMove = pMove.has(id), propRent = pRent.has(id);
      const actS = k === 'start' && id === cls?.startNodeId, hasTimeless = k === 'jewel' && Boolean(tlOvr?.[id]), hasJ = k === 'jewel' && (Boolean(sj[id]) || hasTimeless);
      const timelessTone = timelessConqueredTone.get(id);
      const isNb = k === 'notable' || k === 'ascNotable';
      const r = Math.max(k === 'small' || k === 'ascSmall' ? 2.5 : k === 'notable' ? 4.8 : 6.0,
        (k === 'start' ? 140 : k === 'keystone' ? 102 : k === 'jewel' ? 88 : isNb || k === 'ascStart' ? 76 : 42) * z);

      if (ano || in1 || in2 || in3 || mat || pow || sel || hov || hasJ || actS || propRent || propAdd || propRem || propMove || (alloc && k !== 'small')) {
        ctx.beginPath(); ctx.arc(sx, sy, r + (ano ? 9 : propRent || propAdd || propRem || propMove ? 9 : mat ? 8 : actS ? 7 : 4.5), 0, PI2);
        ctx.fillStyle = ano ? 'rgba(192,132,252,0.36)' : propRent ? 'rgba(245,158,11,0.44)' : propAdd ? 'rgba(88,196,255,0.40)' : propRem ? 'rgba(240,104,104,0.40)'
          : propMove ? 'rgba(192,132,252,0.42)'
          : mat ? 'rgba(71,201,148,0.34)' : in1 ? 'rgba(226,109,90,0.28)'
          : in2 ? 'rgba(79,209,165,0.28)' : in3 ? 'rgba(167,139,250,0.28)' : hasJ ? 'rgba(71,201,148,0.28)' : pow ? 'rgba(228,189,110,0.34)'
          : hov || sel ? 'rgba(245,242,236,0.26)' : 'rgba(224,180,92,0.22)';
        ctx.fill();
      }

      ctx.beginPath();
      if (k === 'jewel') { const d = r * 1.12; ctx.moveTo(sx, sy - d); ctx.lineTo(sx + d, sy); ctx.lineTo(sx, sy + d); ctx.lineTo(sx - d, sy); ctx.closePath(); }
      else if (k === 'keystone') {
        for (let i = 0; i < 8; i++) {
          const ang = (i * Math.PI) / 4 + Math.PI / 8;
          const px = sx + Math.cos(ang) * r * 1.06;
          const py = sy + Math.sin(ang) * r * 1.06;
          if (i) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
        }
        ctx.closePath();
      } else ctx.arc(sx, sy, r, 0, PI2);

      // Ownership remains the fill colour; proposal add/remove is carried by the halo/outline.
      ctx.fillStyle = ano ? '#b983ff' : in1 ? '#e26d5a' : in2 ? '#4fd1a5' : in3 ? '#a78bfa' : propRent ? '#f59e0b' : propAdd ? '#38bdf8' : propRem ? '#e05a5a'
        : alloc || actS ? (k === 'jewel' ? (hasJ ? '#3ec28d' : '#d4a853') : k === 'keystone' || actS ? '#e8c272' : isNb ? '#d8ae58' : '#cfa34e')
        : hp.has(id) ? '#39a77a' : k === 'keystone' ? '#1b202c' : isNb || k === 'jewel' ? '#161b26' : '#10141d';
      ctx.fill();
      ctx.lineWidth = hov || sel || propRent || propAdd || propRem || propMove ? 2.2 : k === 'keystone' || actS ? 2.0 : alloc ? 1.55 : 1.1;
      ctx.strokeStyle = hov || sel ? '#f5f2ec' : propRent ? '#fef08a' : propAdd ? '#bae6fd' : propRem ? '#fecaca' : propMove ? '#e9d5ff' : mat ? '#5ee0a9'
        : k === 'jewel' ? (hasJ ? '#7ff3c3' : alloc ? '#f3d89b' : '#578779')
        : alloc || actS ? '#fae5b4' : k === 'keystone' ? '#9c824e' : isNb ? '#65728b' : '#313a4d';
      ctx.stroke();

      if (propMove) {
        ctx.save();
        ctx.font = `800 ${Math.max(8, Math.min(13, r * 0.8))}px Inter,"Noto Sans KR",sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f5f2ec';
        ctx.fillText('→', sx, sy - r - 5);
        ctx.restore();
      }

      if ((in1 || in2 || in3) && r >= 5) {
        ctx.save();
        ctx.font = `700 ${Math.max(7, Math.min(12, r * 0.72))}px Inter,"Noto Sans KR",sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#081018';
        ctx.fillText(in1 ? 'I' : in2 ? 'II' : 'III', sx, sy + 0.5);
        ctx.restore();
      }

      if (timelessTone) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, r + 5.5, 0, PI2);
        ctx.fillStyle =
          timelessTone === 'desecrated'
            ? 'rgba(244, 114, 182, 0.22)'
            : timelessTone === 'hate'
              ? 'rgba(167, 139, 250, 0.22)'
              : 'rgba(239, 191, 101, 0.22)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(sx, sy, r + 4.2, 0, PI2);
        ctx.strokeStyle =
          timelessTone === 'desecrated' ? '#f472b6' : timelessTone === 'hate' ? '#c4b5fd' : '#f4d078';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
      }

      if (propRent) {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(sx, sy, r + 5.5, 0, PI2);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
      }

      if (r >= 4.5 && (isNb || k === 'keystone' || k === 'start')) {
        ctx.beginPath(); ctx.arc(sx, sy, r * 0.56, 0, PI2); ctx.fillStyle = alloc || actS ? '#231b0e' : '#0b0e14'; ctx.fill();
        ctx.beginPath(); ctx.arc(sx, sy, r * 0.28, 0, PI2); ctx.fillStyle = alloc || actS ? '#f7e0a8' : k === 'keystone' ? '#8c7447' : '#58667f'; ctx.fill();
      } else if (k === 'jewel' && r >= 4.5) {
        const d = r * 0.52;
        ctx.beginPath(); ctx.moveTo(sx, sy - d); ctx.lineTo(sx + d, sy); ctx.lineTo(sx, sy + d); ctx.lineTo(sx - d, sy); ctx.closePath();
        ctx.fillStyle = hasJ ? '#c7ffea' : alloc ? '#302511' : '#0a0d13'; ctx.fill();
      }

      if (hov || sel) {
        const tlLabel =
          k === 'jewel' && tlOvr?.[id]
            ? `${tlOvr[id].family === 'heroic' ? '영웅적인 비극' : '죽지 않는 증오'} #${tlOvr[id].seed}`
            : null;
        labels.push([sx, sy, actS && cls ? `${cls.nameKo} 시작점` : tlLabel ?? localizePoe2NodeNameKo(n), 100, true, r]);
      }
      else if (actS && cls) labels.push([sx, sy, `${cls.nameKo} 시작점`, 95, true, r]);
      else if (ano) labels.push([sx, sy, `성유: ${localizePoe2NodeNameKo(n)}`, 92, true, r]);
      else if (propRent && (isNb || k === 'keystone' || k === 'jewel')) labels.push([sx, sy, `임시임대 +${localizePoe2NodeNameKo(n)}`, 94, true, r]);
      else if (propAdd && (isNb || k === 'keystone' || k === 'jewel')) labels.push([sx, sy, `AI +${localizePoe2NodeNameKo(n)}`, 93, true, r]);
      else if (propRem && (isNb || k === 'keystone' || k === 'jewel')) labels.push([sx, sy, `AI -${localizePoe2NodeNameKo(n)}`, 91, true, r]);
      else if (k === 'jewel' && (hasJ || alloc)) {
        const tlLabel = tlOvr?.[id]
          ? `${tlOvr[id].family === 'heroic' ? '영웅적인 비극' : '죽지 않는 증오'} #${tlOvr[id].seed}`
          : null;
        labels.push([sx, sy, tlLabel ?? (hasJ ? jewelMap.get(sj[id])?.nameKo.split('(')[0]?.trim() || '주얼 장착됨' : '주얼 소켓'), 90, true, r]);
      }
      else if (mat) labels.push([sx, sy, localizePoe2NodeNameKo(n), 85, true, r]);
      else if (z >= 0.065 && alloc && (isNb || k === 'keystone')) labels.push([sx, sy, localizePoe2NodeNameKo(n), 70, true, r]);
      else if (z >= 0.070 && k === 'keystone') labels.push([sx, sy, localizePoe2NodeNameKo(n), 50, false, r]);
    }
  }

  ctx.font = '600 12px Inter,"Noto Sans KR",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  labels.sort((u, v) => v[3] - u[3]);
  const boxes: Array<[number, number, number, number]> = [[w - 182, h - 48, 182, 48]];
  for (let i = 0, lim = Math.min(labels.length, 18); i < lim; i++) {
    const [sx, sy, txt, , act, nr] = labels[i], lw = ctx.measureText(txt).width + 18, lh = 22, lx = sx - lw * 0.5, ly = sy + nr + 10;
    if (lx < 12 || lx + lw > w - 12 || ly < 10 || ly + lh > h - 12) continue;
    if (boxes.some(([bx, by, bw, bh]) => lx < bx + bw + 4 && lx + lw + 4 > bx && ly < by + bh + 4 && ly + lh + 4 > by)) continue;
    boxes.push([lx, ly, lw, lh]);
    ctx.beginPath();
    ctx.moveTo(lx + 4, ly); ctx.lineTo(lx + lw - 4, ly); ctx.quadraticCurveTo(lx + lw, ly, lx + lw, ly + 4);
    ctx.lineTo(lx + lw, ly + lh - 4); ctx.quadraticCurveTo(lx + lw, ly + lh, lx + lw - 4, ly + lh);
    ctx.lineTo(lx + 4, ly + lh); ctx.quadraticCurveTo(lx, ly + lh, lx, ly + lh - 4);
    ctx.lineTo(lx, ly + 4); ctx.quadraticCurveTo(lx, ly, lx + 4, ly); ctx.closePath();
    ctx.fillStyle = 'rgba(10,13,19,0.90)'; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = act ? 'rgba(212,168,83,0.42)' : 'rgba(84,98,124,0.36)'; ctx.stroke();
    ctx.fillStyle = act ? '#f5f2ec' : '#d5deee'; ctx.fillText(txt, sx, ly + lh * 0.5 + 0.5);
  }
}
