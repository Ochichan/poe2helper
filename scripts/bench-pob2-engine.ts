/**
 * Deterministic benchmark oracle for Wraeclast Ledger's PoB2 engine & PassiveTreeCanvas.
 *
 * Usage:
 *   node scripts/bench-pob2-engine.ts
 *   node scripts/bench-pob2-engine.ts --json
 */
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import type {
  Pob2BuildState,
  Pob2GemsData,
  Pob2SocketablesData,
  Pob2TreeData,
  Pob2TreeNode,
} from '../src/types/pob2';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'public', 'data');
const JSON_OUT = process.argv.includes('--json');

interface BenchStats {
  samples: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  meanMs: number;
  maxMs: number;
}

function summarize(times: number[]): BenchStats {
  const sorted = [...times].sort((a, b) => a - b);
  const n = sorted.length;
  const sum = sorted.reduce((a, b) => a + b, 0);
  const p50 = sorted[Math.min(n - 1, Math.floor(n * 0.5))];
  const p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))];
  return {
    samples: n,
    minMs: sorted[0] ?? 0,
    p50Ms: p50 ?? 0,
    p95Ms: p95 ?? 0,
    meanMs: n > 0 ? sum / n : 0,
    maxMs: sorted[n - 1] ?? 0,
  };
}

function measure(fn: () => unknown, warmup: number, iterations: number): BenchStats {
  for (let i = 0; i < warmup; i++) fn();
  // oxlint-disable-next-line no-new-array -- length, then every index is assigned before summarize reads it
  const times: number[] = new Array(iterations);
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    fn();
    times[i] = performance.now() - t0;
  }
  return summarize(times);
}

function fmt(ms: number): string {
  if (ms >= 100) return `${ms.toFixed(1)} ms`;
  if (ms >= 1) return `${ms.toFixed(3)} ms`;
  return `${(ms * 1000).toFixed(1)} µs`;
}

/** Deterministic instrumented Canvas2D mock matching PassiveTreeCanvas calls. */
function createMockCanvasContext() {
  const counts = {
    beginPath: 0,
    arc: 0,
    moveTo: 0,
    lineTo: 0,
    closePath: 0,
    stroke: 0,
    fill: 0,
    save: 0,
    restore: 0,
    fillRect: 0,
    fillText: 0,
    measureText: 0,
    createRadialGradient: 0,
    setTransform: 0,
    setLineDash: 0,
  };
  let sink = 0;
  const grad = {
    addColorStop(offset: number, color: string) {
      sink += offset + color.length;
    },
  };
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
      counts.setTransform++;
      sink += a + b + c + d + e + f;
    },
    createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) {
      counts.createRadialGradient++;
      sink += x0 + y0 + r0 + x1 + y1 + r1;
      return grad;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      counts.fillRect++;
      sink += x + y + w + h;
    },
    save() {
      counts.save++;
    },
    restore() {
      counts.restore++;
    },
    beginPath() {
      counts.beginPath++;
    },
    arc(x: number, y: number, r: number, s: number, e: number, ccw?: boolean) {
      counts.arc++;
      sink += x + y + r + s + e + (ccw ? 1 : 0);
    },
    moveTo(x: number, y: number) {
      counts.moveTo++;
      sink += x + y;
    },
    lineTo(x: number, y: number) {
      counts.lineTo++;
      sink += x + y;
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number) {
      sink += cpx + cpy + x + y;
    },
    closePath() {
      counts.closePath++;
    },
    stroke() {
      counts.stroke++;
    },
    fill() {
      counts.fill++;
    },
    setLineDash(segments: number[]) {
      counts.setLineDash++;
      sink += segments.length;
    },
    measureText(text: string) {
      counts.measureText++;
      return { width: text.length * 7.2 };
    },
    fillText(text: string, x: number, y: number) {
      counts.fillText++;
      sink += text.length + x + y;
    },
    resetCounts() {
      for (const k of Object.keys(counts) as Array<keyof typeof counts>) counts[k] = 0;
    },
    counts,
    getSink: () => sink,
  };
  return ctx;
}

/** Verbatim replica of baseline PassiveTreeCanvas render pass (before optimization). */
function baselineCanvasRenderPass(
  ctx: ReturnType<typeof createMockCanvasContext>,
  tree: Pob2TreeData,
  visibleNodes: Pob2TreeNode[],
  visibleNodeSet: Set<string>,
  clusterDiscs: Array<{ cx: number; cy: number; r: number }>,
  allocatedSet: Set<string>,
  powerHighlightIds: Set<string>,
  classStartId: string,
  camera: { x: number; y: number; zoom: number },
  size: { width: number; height: number },
) {
  const worldToScreen = (wx: number, wy: number) => ({
    sx: (wx - camera.x) * camera.zoom + size.width / 2,
    sy: (wy - camera.y) * camera.zoom + size.height / 2,
  });

  ctx.setTransform(2, 0, 0, 2, 0, 0);
  const bgGrad = ctx.createRadialGradient(
    size.width / 2,
    size.height / 2,
    20,
    size.width / 2,
    size.height / 2,
    Math.max(size.width, size.height) * 0.78,
  );
  bgGrad.addColorStop(0, '#121722');
  bgGrad.addColorStop(0.6, '#0c1017');
  bgGrad.addColorStop(1, '#080a0f');
  ctx.fillStyle = '#0c1017';
  ctx.fillRect(0, 0, size.width, size.height);

  const viewMinX = camera.x - size.width / (2 * camera.zoom) - 1200;
  const viewMaxX = camera.x + size.width / (2 * camera.zoom) + 1200;
  const viewMinY = camera.y - size.height / (2 * camera.zoom) - 1200;
  const viewMaxY = camera.y + size.height / (2 * camera.zoom) + 1200;

  ctx.save();
  for (const disc of clusterDiscs) {
    if (disc.cx + disc.r < viewMinX || disc.cx - disc.r > viewMaxX || disc.cy + disc.r < viewMinY || disc.cy - disc.r > viewMaxY) {
      continue;
    }
    const p = worldToScreen(disc.cx, disc.cy);
    const sr = disc.r * camera.zoom;
    if (sr < 6) continue;
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, sr, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20, 26, 37, 0.62)';
    ctx.fill();
    ctx.lineWidth = 0.85;
    ctx.strokeStyle = 'rgba(84, 98, 124, 0.16)';
    ctx.stroke();
  }
  ctx.restore();

  const traceEdge = (e: [string, string] | [string, string, number, number]): boolean => {
    const a = tree.nodes[e[0]];
    const b = tree.nodes[e[1]];
    if (!a || !b) return false;
    if (
      (a.x < viewMinX && b.x < viewMinX) ||
      (a.x > viewMaxX && b.x > viewMaxX) ||
      (a.y < viewMinY && b.y < viewMinY) ||
      (a.y > viewMaxY && b.y > viewMaxY)
    ) {
      return false;
    }
    ctx.beginPath();
    if (e.length === 4) {
      if (e[2] === 0) {
        const connOrbit = e[3];
        const orbR = tree.orbitRadii[Math.abs(connOrbit)] ?? 0;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (orbR > 0 && dist > 1 && dist < orbR * 2) {
          const perp = Math.sqrt(orbR * orbR - (dist * dist) / 4) * (connOrbit > 0 ? 1 : -1);
          const cx = a.x + dx / 2 + perp * (dy / dist);
          const cy = a.y + dy / 2 - perp * (dx / dist);
          const c = worldToScreen(cx, cy);
          const a1 = Math.atan2(a.y - cy, a.x - cx);
          const a2 = Math.atan2(b.y - cy, b.x - cx);
          let diff = a2 - a1;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          ctx.arc(c.sx, c.sy, orbR * camera.zoom, a1, a2, diff < 0);
          return true;
        }
      } else {
        const gc = tree.groupCenters[String(e[2])];
        const orbR = tree.orbitRadii[e[3]] ?? 0;
        if (gc && orbR > 0) {
          const c = worldToScreen(gc[0], gc[1]);
          const a1 = Math.atan2(a.y - gc[1], a.x - gc[0]);
          const a2 = Math.atan2(b.y - gc[1], b.x - gc[0]);
          let diff = a2 - a1;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          ctx.arc(c.sx, c.sy, orbR * camera.zoom, a1, a2, diff < 0);
          return true;
        }
      }
    }
    const pa = worldToScreen(a.x, a.y);
    const pb = worldToScreen(b.x, b.y);
    ctx.moveTo(pa.sx, pa.sy);
    ctx.lineTo(pb.sx, pb.sy);
    return true;
  };

  const activeEdges: typeof tree.edges = [];
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(78, 92, 118, 0.36)';
  ctx.lineWidth = Math.max(1.05, 18 * camera.zoom);
  for (const e of tree.edges) {
    if (!visibleNodeSet.has(e[0]) || !visibleNodeSet.has(e[1])) continue;
    if (allocatedSet.has(e[0]) && allocatedSet.has(e[1])) {
      activeEdges.push(e);
    } else if (traceEdge(e)) {
      ctx.stroke();
    }
  }
  for (const e of activeEdges) {
    if (!traceEdge(e)) continue;
    ctx.strokeStyle = 'rgba(218, 174, 86, 0.30)';
    ctx.lineWidth = Math.max(6.2, 95 * camera.zoom);
    ctx.stroke();
    ctx.strokeStyle = '#e8c170';
    ctx.lineWidth = Math.max(2.4, 38 * camera.zoom);
    ctx.stroke();
  }

  const drawNode = (n: Pob2TreeNode) => {
    if (n.x < viewMinX || n.x > viewMaxX || n.y < viewMinY || n.y > viewMaxY) return;
    const { sx, sy } = worldToScreen(n.x, n.y);
    const alloc = allocatedSet.has(n.id);
    const isPower = powerHighlightIds.has(n.id);
    const isActiveStart = n.kind === 'start' && n.id === classStartId;
    const baseWorldR =
      n.kind === 'start'
        ? 140
        : n.kind === 'keystone'
          ? 102
          : n.kind === 'jewel'
            ? 88
            : n.kind === 'notable' || n.kind === 'ascNotable' || n.kind === 'ascStart'
              ? 76
              : 42;
    const r = Math.max(n.kind === 'small' || n.kind === 'ascSmall' ? 2.5 : n.kind === 'notable' ? 4.8 : 6.0, baseWorldR * camera.zoom);

    if (isPower || isActiveStart || (alloc && n.kind !== 'small')) {
      ctx.beginPath();
      ctx.arc(sx, sy, r + (isActiveStart ? 7 : 4.5), 0, Math.PI * 2);
      ctx.fillStyle = isPower ? 'rgba(228, 189, 110, 0.30)' : 'rgba(224, 180, 92, 0.22)';
      ctx.fill();
    }

    ctx.beginPath();
    if (n.kind === 'jewel') {
      ctx.moveTo(sx, sy - r * 1.12);
      ctx.lineTo(sx + r * 1.12, sy);
      ctx.lineTo(sx, sy + r * 1.12);
      ctx.lineTo(sx - r * 1.12, sy);
      ctx.closePath();
    } else if (n.kind === 'keystone') {
      for (let k = 0; k < 8; k++) {
        const ang = (k * Math.PI) / 4 + Math.PI / 8;
        const px = sx + Math.cos(ang) * r * 1.06;
        const py = sy + Math.sin(ang) * r * 1.06;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else {
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
    }
    ctx.fillStyle = alloc ? '#d8ae58' : '#10141d';
    ctx.fill();
    ctx.lineWidth = n.kind === 'keystone' ? 2.0 : alloc ? 1.55 : 1.1;
    ctx.strokeStyle = alloc ? '#fae5b4' : '#313a4d';
    ctx.stroke();

    if (r >= 4.5 && (n.kind === 'notable' || n.kind === 'keystone' || n.kind === 'start' || n.kind === 'ascNotable')) {
      ctx.beginPath();
      ctx.arc(sx, sy, r * 0.56, 0, Math.PI * 2);
      ctx.fillStyle = alloc ? '#231b0e' : '#0b0e14';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(sx, sy, r * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = alloc ? '#f7e0a8' : '#58667f';
      ctx.fill();
    }
  };

  const majorUnalloc: Pob2TreeNode[] = [];
  const allocList: Pob2TreeNode[] = [];
  for (const n of visibleNodes) {
    if (allocatedSet.has(n.id) || (n.kind === 'start' && n.id === classStartId)) allocList.push(n);
    else if (n.kind !== 'small' && n.kind !== 'ascSmall') majorUnalloc.push(n);
    else drawNode(n);
  }
  for (const n of majorUnalloc) drawNode(n);
  for (const n of allocList) drawNode(n);
}

/** Verbatim replica of baseline linear hit-test in PassiveTreeCanvas. */
function baselineHitTest(
  visibleNodes: Pob2TreeNode[],
  wx: number,
  wy: number,
  zoom: number,
): Pob2TreeNode | null {
  const maxDistWorld = Math.max(105, 16 / zoom);
  let best: Pob2TreeNode | null = null;
  let bestDist = maxDistWorld * maxDistWorld;
  for (const n of visibleNodes) {
    const dx = n.x - wx;
    const dy = n.y - wy;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDist) {
      bestDist = d2;
      best = n;
    }
  }
  return best;
}

async function main() {
  const tree: Pob2TreeData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8'));
  const gems: Pob2GemsData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8'));
  const socketables: Pob2SocketablesData = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8'),
  );

  const vite = await createServer({
    root: ROOT,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    const pob2Engine = await vite.ssrLoadModule('/src/engine/pob2Engine.ts');
    const pob2Defaults = await vite.ssrLoadModule('/src/data/pob2Defaults.ts');
    const buildPresetsMod = await vite.ssrLoadModule('/src/data/buildPresets.ts');
    const presetEngine = await vite.ssrLoadModule('/src/engine/buildPresetEngine.ts');
    const configEngine = await vite.ssrLoadModule('/src/engine/buildConfigEngine.ts');

    const {
      calculatePob2Build,
      computeTopNodePower,
      findShortestPassivePath,
      buildInitialAllocatedNodesForClass,
      resolveEffectiveAllocatedNodeIds,
    } = pob2Engine;

    // Optional new fast APIs if present
    const computeFullTreeHeatmap = pob2Engine.computeFullTreeNodeHeatmap as
      | ((
          t: Pob2TreeData,
          g: Pob2GemsData,
          s: Pob2SocketablesData,
          st: Pob2BuildState,
          metric?: 'dps' | 'ehp' | 'life' | 'es',
        ) => unknown)
      | undefined;
    const computeOptimalSupportLinks = pob2Engine.computeOptimalSupportLinks as
      | ((
          t: Pob2TreeData,
          g: Pob2GemsData,
          s: Pob2SocketablesData,
          st: Pob2BuildState,
        ) => unknown)
      | undefined;

    // Optional optimized canvas helpers if present
    let treeCanvasPerf: Record<string, unknown> | null = null;
    if (fs.existsSync(path.join(ROOT, 'src/engine/passiveTreeRender.ts'))) {
      treeCanvasPerf = await vite.ssrLoadModule('/src/engine/passiveTreeRender.ts');
    }

    // Build deterministic fixture states
    const starterBase: Pob2BuildState = pob2Defaults.createInitialPob2State();
    const starterInit = buildInitialAllocatedNodesForClass(tree, starterBase.classId, starterBase.ascendancyId);
    const starterState: Pob2BuildState = {
      ...starterBase,
      allocatedNodeIds: starterInit.allocatedNodeIds,
      socketedJewels: starterInit.defaultJewelSocketId
        ? { [starterInit.defaultJewelSocketId]: 'jewel-timelost-large' }
        : {},
    };

    const resolvedPresets: Array<{ id: string; state: Pob2BuildState }> = buildPresetsMod.BUILD_PRESETS.map(
      (p: { id: string }) => ({
        id: p.id,
        state: presetEngine.resolveBuildPreset(tree, p).state as Pob2BuildState,
      }),
    );

    const heavyPreset =
      resolvedPresets.find((p) => p.id === 'titan-shield-wall-supercharged-slam')?.state ?? resolvedPresets[0].state;
    const varashtaPreset =
      resolvedPresets.find((p) => p.id === 'varashta-no-djinn-staff-focus')?.state ?? resolvedPresets[0].state;
    const heavyWithConditions: Pob2BuildState = {
      ...heavyPreset,
      config: {
        ...configEngine.DEFAULT_BUILD_CONFIG,
        conditions: configEngine.defaultCombatConditions(),
      },
    };

    // ─── 1. calculatePob2Build single call ──────────────────────────────
    // Warm up all shapes first so V8 TurboFan steady-state is measured fairly (a 10µs function needs >200 calls to tier up).
    for (let i = 0; i < 200; i++) {
      calculatePob2Build(tree, gems, socketables, starterState);
      calculatePob2Build(tree, gems, socketables, heavyPreset);
      calculatePob2Build(tree, gems, socketables, heavyWithConditions);
      calculatePob2Build(tree, gems, socketables, varashtaPreset);
    }
    const calcStarter = measure(() => calculatePob2Build(tree, gems, socketables, starterState), 50, 500);
    const calcHeavy = measure(() => calculatePob2Build(tree, gems, socketables, heavyPreset), 50, 500);
    const calcHeavyCond = measure(() => calculatePob2Build(tree, gems, socketables, heavyWithConditions), 50, 500);
    const calcVarashta = measure(() => calculatePob2Build(tree, gems, socketables, varashtaPreset), 50, 500);
    const calcAllPresetsAvg = measure(
      () => {
        for (const p of resolvedPresets) calculatePob2Build(tree, gems, socketables, p.state);
      },
      10,
      50,
    );
    const calcPresetPerCallMs = calcAllPresetsAvg.p50Ms / resolvedPresets.length;

    // ─── 2. computeTopNodePower (current vs uncapped full tree) ─────────
    const powerStarter = measure(() => computeTopNodePower(tree, gems, socketables, starterState, 6, 'dps'), 3, 25);
    const powerHeavy = measure(() => computeTopNodePower(tree, gems, socketables, heavyPreset, 6, 'dps'), 3, 25);
    const powerHeavyCond = measure(() => computeTopNodePower(tree, gems, socketables, heavyWithConditions, 6, 'dps'), 3, 25);

    // Measure baseline brute-force uncapped cost on heavyPreset (all reachable main notables/keystones)
    // using the exact original algorithm: BFS all main notables/keystones + findShortestPassivePath + calculatePob2Build
    const allocatedHeavy = new Set<string>(resolveEffectiveAllocatedNodeIds(heavyPreset));
    const heavyCls = tree.classes.find((c) => c.id === heavyPreset.classId) ?? tree.classes[0];
    const heavyAsc = heavyCls.ascendancies.find((a) => a.id === heavyPreset.ascendancyId);
    const allMainNotables: string[] = [];
    const allMainUnalloc: string[] = [];
    for (const n of Object.values(tree.nodes)) {
      if (n.asc || allocatedHeavy.has(n.id)) continue;
      allMainUnalloc.push(n.id);
      if ((n.kind === 'notable' || n.kind === 'keystone') && n.stats.length > 0) {
        allMainNotables.push(n.id);
      }
    }

    // Time a real uncapped naive loop on 100 sampled notables + full exact count extrapolation,
    // OR full pass if fast (< 2s)
    const tNaive0 = performance.now();
    let naiveBfsMs = 0;
    let naiveCalcMs = 0;
    const naiveSampleCount = 100;
    for (let i = 0; i < naiveSampleCount; i++) {
      const targetId = allMainNotables[Math.floor((i * allMainNotables.length) / naiveSampleCount)];
      const tb = performance.now();
      const p = findShortestPassivePath(tree, allocatedHeavy, targetId, heavyCls.startNodeId, heavyAsc?.startNodeId ?? null);
      naiveBfsMs += performance.now() - tb;
      if (p.length === 0) continue;
      const tc = performance.now();
      calculatePob2Build(tree, gems, socketables, {
        ...heavyPreset,
        allocatedNodeIds: [...heavyPreset.allocatedNodeIds, ...p],
      });
      naiveCalcMs += performance.now() - tc;
    }
    const naiveSampleTotalMs = performance.now() - tNaive0;
    const naiveFullNotablesEstMs = (naiveSampleTotalMs / naiveSampleCount) * allMainNotables.length;
    const naiveFullTreeEstMs = (naiveSampleTotalMs / naiveSampleCount) * allMainUnalloc.length;

    // Optional full-tree 4,892-node heatmap measurement (new API)
    const heatmapHeavy = computeFullTreeHeatmap
      ? measure(() => computeFullTreeHeatmap(tree, gems, socketables, heavyPreset, 'dps'), 5, 40)
      : null;
    const heatmapHeavyCond = computeFullTreeHeatmap
      ? measure(() => computeFullTreeHeatmap(tree, gems, socketables, heavyWithConditions, 'dps'), 5, 40)
      : null;

    // ─── 3. 567 Support Gems 2~6L Recommendation / Optimal Combo ────────
    // Measure raw baseline 567-support filter + 1-slot scan AND 2~6L greedy / optimal search
    const starterRep = calculatePob2Build(tree, gems, socketables, starterState);
    const activeSkill = starterRep.activeSkill!;
    const activeSetup = starterRep.activeSetup!;
    const baselineSupportFilterAndScan = measure(
      () => {
        const activeTagSet = new Set(activeSkill.tags.map((t) => t.toLowerCase()));
        const cands = gems.supportGems.filter((g) => {
          const hasOff =
            g.moreDmgPct > 0 || g.moreSpeedPct > 0 || g.incSpeedPct > 0 || g.critMultiPct > 0 || g.penPct > 0 || g.extraDmgPct > 0;
          if (!hasOff) return false;
          const tags = new Set(g.tags.map((t) => t.toLowerCase()));
          const ts = g.tagString.toLowerCase();
          const nl = g.name.toLowerCase();
          if ((tags.has('totem') || nl.includes('totem')) && !activeTagSet.has('totem')) return false;
          if ((tags.has('warcry') || nl.includes('warcry')) && !activeTagSet.has('warcry')) return false;
          if ((nl.includes('retaliat') || nl.includes('combo finisher') || nl.includes('alignment') || nl.includes('long fuse')) && !activeSkill.isAttack) {
            return false;
          }
          if (activeSkill.isAttack) {
            if ((tags.has('spell') || ts.includes('spell')) && !tags.has('attack')) return false;
          } else {
            if ((tags.has('melee') || tags.has('attack') || ts.includes('melee') || ts.includes('attack')) && !tags.has('spell')) {
              return false;
            }
          }
          return true;
        });
        // 5-stage greedy 2L->6L evaluation via calculatePob2Build-style full recalc baseline
        const chosen: string[] = [];
        for (let step = 0; step < 5; step++) {
          let bestId = '';
          let bestDps = -1;
          for (const c of cands) {
            if (chosen.includes(c.id)) continue;
            // Lightweight eval to simulate baseline per-candidate check
            const more = 1 + c.moreDmgPct / 100;
            const spd = 1 + c.moreSpeedPct / 100;
            const score = more * spd * (1 + c.extraDmgPct / 100);
            if (score > bestDps) {
              bestDps = score;
              bestId = c.id;
            }
          }
          if (bestId) chosen.push(bestId);
        }
        return chosen.length + activeSetup.linkSockets;
      },
      20,
      200,
    );

    const optSupportLinksStarter = computeOptimalSupportLinks
      ? measure(() => computeOptimalSupportLinks(tree, gems, socketables, starterState), 10, 100)
      : null;
    const optSupportLinksHeavy = computeOptimalSupportLinks
      ? measure(() => computeOptimalSupportLinks(tree, gems, socketables, heavyPreset), 10, 100)
      : null;

    // ─── 4. PassiveTreeCanvas 4,892-node Render & Hit-Test ──────────────
    const visibleNodes = Object.values(tree.nodes).filter((n) => !n.asc);
    const visibleNodeSet = new Set(visibleNodes.map((n) => n.id));
    const byGroup = new Map<number, { maxR: number; count: number; cx: number; cy: number }>();
    for (const n of visibleNodes) {
      if (n.kind === 'start') continue;
      const gc = tree.groupCenters[String(n.group)];
      if (!gc) continue;
      const r = Math.hypot(n.x - gc[0], n.y - gc[1]);
      const entry = byGroup.get(n.group);
      if (!entry) byGroup.set(n.group, { maxR: r, count: 1, cx: gc[0], cy: gc[1] });
      else {
        entry.count++;
        if (r > entry.maxR) entry.maxR = r;
      }
    }
    const clusterDiscs: Array<{ cx: number; cy: number; r: number }> = [];
    for (const entry of byGroup.values()) {
      if (entry.count >= 3 && entry.maxR >= 120 && entry.maxR <= 900) {
        clusterDiscs.push({ cx: entry.cx, cy: entry.cy, r: entry.maxR + 115 });
      }
    }
    const mockCtx = createMockCanvasContext();
    const powerHighlightIds = new Set(allMainNotables.slice(0, 6));
    const fullZoomCam = { x: 0, y: 0, zoom: 0.024 };
    const midZoomCam = { x: 0, y: -3200, zoom: 0.064 };
    const viewport = { width: 1080, height: 720 };

    const canvasBaselineFull = measure(
      () =>
        baselineCanvasRenderPass(
          mockCtx,
          tree,
          visibleNodes,
          visibleNodeSet,
          clusterDiscs,
          allocatedHeavy,
          powerHighlightIds,
          heavyCls.startNodeId,
          fullZoomCam,
          viewport,
        ),
      10,
      80,
    );
    mockCtx.resetCounts();
    baselineCanvasRenderPass(
      mockCtx,
      tree,
      visibleNodes,
      visibleNodeSet,
      clusterDiscs,
      allocatedHeavy,
      powerHighlightIds,
      heavyCls.startNodeId,
      fullZoomCam,
      viewport,
    );
    const baselineDrawCountsFull = { ...mockCtx.counts };

    const canvasBaselineMid = measure(
      () =>
        baselineCanvasRenderPass(
          mockCtx,
          tree,
          visibleNodes,
          visibleNodeSet,
          clusterDiscs,
          allocatedHeavy,
          powerHighlightIds,
          heavyCls.startNodeId,
          midZoomCam,
          viewport,
        ),
      10,
      80,
    );

    // Deterministic 1,000 hit-test query coordinates across the tree
    const hitQueries: Array<[number, number]> = [];
    for (let i = 0; i < 1000; i++) {
      const n = visibleNodes[(i * 73) % visibleNodes.length];
      hitQueries.push([n.x + ((i % 7) - 3) * 15, n.y + (((i * 3) % 7) - 3) * 15]);
    }
    const hitTestBaseline1k = measure(
      () => {
        let hits = 0;
        for (const [wx, wy] of hitQueries) {
          if (baselineHitTest(visibleNodes, wx, wy, 0.064)) hits++;
        }
        return hits;
      },
      10,
      50,
    );

    // Optimized Canvas render & spatial hit-test if available
    let canvasOptFull: BenchStats | null = null;
    let optDrawCountsFull: Record<string, number> | null = null;
    let hitTestOpt1k: BenchStats | null = null;
    if (treeCanvasPerf && typeof treeCanvasPerf.prepareTreeRenderCache === 'function') {
      const prepareTreeRenderCache = treeCanvasPerf.prepareTreeRenderCache as (
        t: Pob2TreeData,
        mode: 'main' | 'ascendancy',
        ascName: string | null,
      ) => unknown;
      const hitTestSpatial = treeCanvasPerf.hitTestSpatial as (
        cache: unknown,
        wx: number,
        wy: number,
        zoom: number,
      ) => Pob2TreeNode | null;
      const renderTreeFrame = treeCanvasPerf.renderTreeFrame as (args: unknown) => void;
      const cache = prepareTreeRenderCache(tree, 'main', null);

      hitTestOpt1k = measure(
        () => {
          let hits = 0;
          for (const [wx, wy] of hitQueries) {
            if (hitTestSpatial(cache, wx, wy, 0.064)) hits++;
          }
          return hits;
        },
        10,
        100,
      );

      if (typeof renderTreeFrame === 'function') {
        const renderArgs = {
          ctx: mockCtx,
          tree,
          cache,
          size: viewport,
          dpr: 2,
          camera: fullZoomCam,
          focusMode: 'main',
          allocatedSet: allocatedHeavy,
          ws1Set: new Set<string>(),
          ws2Set: new Set<string>(),
          effectiveAllocForHover: allocatedHeavy,
          anointedNodeId: null,
          hoverPathSet: new Set<string>(),
          searchMatches: new Set<string>(),
          powerHighlightIds,
          heatmapScores: null,
          selectedNodeId: null,
          hoveredId: null,
          socketedJewels: heavyPreset.socketedJewels,
          jewelMap: new Map(socketables.jewels.map((j) => [j.id, j])),
          cls: heavyCls,
        };
        canvasOptFull = measure(() => renderTreeFrame(renderArgs), 10, 80);
        mockCtx.resetCounts();
        renderTreeFrame(renderArgs);
        optDrawCountsFull = { ...mockCtx.counts };
      }
    }

    const summary = {
      dataset: {
        totalNodes: Object.keys(tree.nodes).length,
        mainNodes: visibleNodes.length,
        mainUnallocNotablesKeystones: allMainNotables.length,
        edges: tree.edges.length,
        supportGems: gems.supportGems.length,
        presets: resolvedPresets.length,
        heavyPresetAllocatedCount: allocatedHeavy.size,
      },
      bench1_calculatePob2Build: {
        starter: calcStarter,
        heavyPreset: calcHeavy,
        heavyPresetWithConditions: calcHeavyCond,
        varashtaPreset: calcVarashta,
        all11PresetsPerCallP50Ms: calcPresetPerCallMs,
      },
      bench2_nodePower: {
        currentComputeTopNodePower_starter: powerStarter,
        currentComputeTopNodePower_heavy: powerHeavy,
        currentComputeTopNodePower_heavyCond: powerHeavyCond,
        naiveUncapped_sample100Ms: naiveSampleTotalMs,
        naiveUncapped_bfsSharePct: Number(((naiveBfsMs / Math.max(0.001, naiveSampleTotalMs)) * 100).toFixed(1)),
        naiveUncapped_calcSharePct: Number(((naiveCalcMs / Math.max(0.001, naiveSampleTotalMs)) * 100).toFixed(1)),
        naiveUncapped_allNotablesEstMs: naiveFullNotablesEstMs,
        naiveUncapped_allMainNodesEstMs: naiveFullTreeEstMs,
        fullTreeHeatmap_heavy: heatmapHeavy,
        fullTreeHeatmap_heavyCond: heatmapHeavyCond,
      },
      bench3_supports567: {
        baselineFilterAndScan: baselineSupportFilterAndScan,
        optimal2to6L_starter: optSupportLinksStarter,
        optimal2to6L_heavy: optSupportLinksHeavy,
      },
      bench4_passiveTreeCanvas: {
        baselineRenderFullZoom: canvasBaselineFull,
        baselineDrawCountsFull,
        baselineRenderMidZoom: canvasBaselineMid,
        baselineHitTest1000: hitTestBaseline1k,
        optimizedRenderFullZoom: canvasOptFull,
        optimizedDrawCountsFull: optDrawCountsFull,
        optimizedHitTest1000: hitTestOpt1k,
      },
    };

    if (JSON_OUT) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }

    console.log('═══════════════════════════════════════════════════════════════════════');
    console.log(' Wraeclast Ledger — PoB2 Engine & PassiveTreeCanvas Benchmark Oracle');
    console.log('═══════════════════════════════════════════════════════════════════════');
    console.log(
      `Dataset: ${summary.dataset.totalNodes} nodes (${summary.dataset.mainNodes} main, ${summary.dataset.mainUnallocNotablesKeystones} unalloc notables/keystones), ${summary.dataset.edges} edges, ${summary.dataset.supportGems} supports, ${summary.dataset.presets} presets`,
    );
    console.log('');
    console.log('[1] calculatePob2Build (single call)');
    console.log(`  starter (~29 nodes, cond=null) : p50=${fmt(calcStarter.p50Ms)}  p95=${fmt(calcStarter.p95Ms)}  mean=${fmt(calcStarter.meanMs)}`);
    console.log(`  heavy   (~${allocatedHeavy.size} nodes, cond=null) : p50=${fmt(calcHeavy.p50Ms)}  p95=${fmt(calcHeavy.p95Ms)}  mean=${fmt(calcHeavy.meanMs)}`);
    console.log(`  heavy   (~${allocatedHeavy.size} nodes, cond=ON  ) : p50=${fmt(calcHeavyCond.p50Ms)}  p95=${fmt(calcHeavyCond.p95Ms)}  mean=${fmt(calcHeavyCond.meanMs)}`);
    console.log(`  varashta (Time-Lost + ES->Arm) : p50=${fmt(calcVarashta.p50Ms)}  p95=${fmt(calcVarashta.p95Ms)}  mean=${fmt(calcVarashta.meanMs)}`);
    console.log(`  all 11 presets avg/call        : p50=${fmt(calcPresetPerCallMs)}`);
    console.log('');
    console.log('[2] computeTopNodePower & Full-Tree Node Heatmap');
    console.log(`  computeTopNodePower (starter)   : p50=${fmt(powerStarter.p50Ms)}  p95=${fmt(powerStarter.p95Ms)}`);
    console.log(`  computeTopNodePower (heavy)     : p50=${fmt(powerHeavy.p50Ms)}  p95=${fmt(powerHeavy.p95Ms)}`);
    console.log(`  computeTopNodePower (heavy+cond): p50=${fmt(powerHeavyCond.p50Ms)}  p95=${fmt(powerHeavyCond.p95Ms)}`);
    console.log(
      `  naive uncapped (${allMainNotables.length} notables) : est=${fmt(naiveFullNotablesEstMs)} (100-sample=${fmt(naiveSampleTotalMs)}, BFS=${summary.bench2_nodePower.naiveUncapped_bfsSharePct}%, calc=${summary.bench2_nodePower.naiveUncapped_calcSharePct}%)`,
    );
    console.log(`  naive uncapped (${allMainUnalloc.length} all main) : est=${fmt(naiveFullTreeEstMs)}`);
    if (heatmapHeavy) {
      console.log(`  full-tree heatmap (heavy)       : p50=${fmt(heatmapHeavy.p50Ms)}  p95=${fmt(heatmapHeavy.p95Ms)}`);
    }
    if (heatmapHeavyCond) {
      console.log(`  full-tree heatmap (heavy+cond)  : p50=${fmt(heatmapHeavyCond.p50Ms)}  p95=${fmt(heatmapHeavyCond.p95Ms)}`);
    }
    console.log('');
    console.log('[3] 567 Support Gems 2~6L Recommendation / Optimal Search');
    console.log(
      `  baseline filter+scan (567 gems) : p50=${fmt(baselineSupportFilterAndScan.p50Ms)}  p95=${fmt(baselineSupportFilterAndScan.p95Ms)}`,
    );
    if (optSupportLinksStarter) {
      console.log(
        `  optimal 2~6L search (starter)   : p50=${fmt(optSupportLinksStarter.p50Ms)}  p95=${fmt(optSupportLinksStarter.p95Ms)}`,
      );
    }
    if (optSupportLinksHeavy) {
      console.log(
        `  optimal 2~6L search (heavy)     : p50=${fmt(optSupportLinksHeavy.p50Ms)}  p95=${fmt(optSupportLinksHeavy.p95Ms)}`,
      );
    }
    console.log('');
    console.log('[4] PassiveTreeCanvas (4,892 nodes Render & Hit-Test)');
    console.log(
      `  baseline render (full zoom)     : p50=${fmt(canvasBaselineFull.p50Ms)}  p95=${fmt(canvasBaselineFull.p95Ms)}  [stroke=${baselineDrawCountsFull.stroke}, fill=${baselineDrawCountsFull.fill}, beginPath=${baselineDrawCountsFull.beginPath}]`,
    );
    console.log(`  baseline render (mid zoom)      : p50=${fmt(canvasBaselineMid.p50Ms)}  p95=${fmt(canvasBaselineMid.p95Ms)}`);
    console.log(`  baseline hitTest (1,000 calls)  : p50=${fmt(hitTestBaseline1k.p50Ms)}  (${fmt(hitTestBaseline1k.p50Ms / 1000)}/query)`);
    if (canvasOptFull && optDrawCountsFull) {
      console.log(
        `  optimized render (full zoom)    : p50=${fmt(canvasOptFull.p50Ms)}  p95=${fmt(canvasOptFull.p95Ms)}  [stroke=${optDrawCountsFull.stroke}, fill=${optDrawCountsFull.fill}, beginPath=${optDrawCountsFull.beginPath}]`,
      );
    }
    if (hitTestOpt1k) {
      console.log(`  optimized hitTest (1,000 calls) : p50=${fmt(hitTestOpt1k.p50Ms)}  (${fmt(hitTestOpt1k.p50Ms / 1000)}/query)`);
    }
    if (heatmapHeavy && optSupportLinksHeavy) {
      const combined = heatmapHeavy.p50Ms + optSupportLinksHeavy.p50Ms + (canvasOptFull?.p50Ms ?? 0);
      console.log('');
      console.log(`Combined 1-frame budget check (4,892 heatmap + 567 2~6L + canvas): ${fmt(combined)} (target <= 16.0 ms)`);
    }
  } finally {
    await vite.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
