/**
 * Deep Mathematical Passive Tree Optimizer for Wraeclast Ledger (v1.1.0).
 *
 * Uses O(48) incremental log-buffer evaluation (`createFastTreeMathModel`) over the exact
 * PoE 2 offense/defense equations to evaluate 6,000–50,000+ connected passive trees in seconds:
 *
 * - Stage 1: Full-tree (~5,417 nodes) marginal value profiling + 12-axis stat Jacobian.
 * - Stage 2: Connected Frontier Lookahead Greedy (zero-respec growth + beam lookahead).
 * - Stage 3: Multi-Start Prize-Collecting Steiner Tree + High-Throughput Incremental
 *            Simulated Annealing with 5 graph-preserving neighborhoods (leaf swap,
 *            1-for-1 frontier swap, twig prune + Steiner cluster jump, degree-2 highway
 *            reroute, and travel +5 attribute assignment) + Multi-Objective Pareto Archive.
 * - Stage 4: Deterministic 1-opt local polish, exact `validatePassiveAllocations` audit,
 *            full `calculatePob2Build` verification, and plain-Korean gamer explanations.
 */
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { Pob2BuildState, Pob2CalcReport, Pob2TreeNode } from '../types/pob2';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';
import {
  buildApproxSteinerTree,
  getAnchorMetricCache,
  isConnectedMainTree,
  pruneLeavesToBudget,
  type AnchorMetricCache,
} from './anchorSteiner';
import {
  calculatePassivePointUsage,
  normalizeWeaponSetNodes,
  validatePassiveAllocations,
} from './buildTreeExtras';
import { resolveClassTree } from './launchTreeClassOverrides';
import {
  calculatePob2Build,
  createEmptyFastTreeMetrics,
  createFastTreeMathModel,
  type BuildStatSensitivity,
  type FastTreeEvalMetrics,
  type FastTreeMathModel,
} from './pob2Engine';

export type PassiveOptObjective = 'dps' | 'balanced' | 'ehp' | 'grow_only';
export type PassiveOptDepth = 'fast' | 'deep' | 'extreme';

export interface PassiveOptRequest {
  objective: PassiveOptObjective;
  depth: PassiveOptDepth;
  /** Additional main-tree passive points to spend beyond current allocation (0..60). */
  extraPoints: number;
  /** Maximum number of currently allocated main-tree nodes allowed to be respecced (0..150). */
  maxRespecPoints: number;
  /** Keep all currently allocated jewel sockets (and sockets containing jewels/timeless jewels) locked. Default: true. */
  protectJewelSockets?: boolean;
  /** Preserve Str/Dex/Int gear+gem requirements (or current baseline if already short). Default: true. */
  preserveAttrReqs?: boolean;
  /** Preserve elemental resistances at or above min(75, baseline). Default: true. */
  preserveEleRes?: boolean;
  /** Allow allocating new Keystones not currently in the build. Default: false. */
  allowNewKeystones?: boolean;
  /** Explicit user-locked node IDs that must remain allocated. */
  lockedNodeIds?: string[];
  /** Explicit user-excluded node IDs that must never be allocated. */
  excludedNodeIds?: string[];
  /** Optional PoB2 live CombinedDPS calibration anchor (1.0 exact DPS display). */
  calibratedBaseDps?: number | null;
  calibratedCritChancePct?: number | null;
  calibratedCritMultiPct?: number | null;
  /** Deterministic PRNG seed. */
  seed?: number;
}

export interface PassiveOptNotableInfo {
  id: string;
  nameKo: string;
  nameEn: string;
  kind: Pob2TreeNode['kind'];
  statsKo: string[];
}

export interface PassiveOptMetricsSnapshot {
  offenseScore: number;
  effectiveDps: number;
  overallEhp: number;
  totalLife: number;
  totalEs: number;
  totalArmour: number;
  totalEvasion: number;
  physMaxHit: number;
  eleMaxHit: number;
  chaosMaxHit: number;
  minMaxHit: number;
  eleResPct: number;
  fireResPct: number;
  coldResPct: number;
  lightningResPct: number;
  chaosResPct: number;
  str: number;
  dex: number;
  int: number;
  totalSpirit: number;
  moveSpeedPct: number;
}

export type PassiveOptCandidateRole = 'recommended' | 'max_dps' | 'max_ehp' | 'minimal_respec';

export interface PassiveOptCandidate {
  id: string;
  role: PassiveOptCandidateRole;
  roleLabelKo: string;
  summaryTagKo: string;
  nextState: Pob2BuildState;
  afterReport: Pob2CalcReport;
  metrics: PassiveOptMetricsSnapshot;
  dpsGainPct: number;
  ehpGainPct: number;
  minMaxHitGainPct: number;
  lifeDelta: number;
  esDelta: number;
  respecCount: number;
  addedCount: number;
  removedCount: number;
  addedNodeIds: string[];
  removedNodeIds: string[];
  addedNotables: PassiveOptNotableInfo[];
  removedNotables: PassiveOptNotableInfo[];
  attrDelta: { str: number; dex: number; int: number };
  guardrailsPassed: boolean;
  guardrailNotesKo: string[];
  highlightsKo: string[];
  score: number;
}

export interface PassiveOptConvergencePoint {
  evalCount: number;
  bestScore: number;
  bestDpsGainPct: number;
  bestEhpGainPct: number;
}

export interface PassiveOptProgress {
  phase: 'profiling' | 'growing' | 'annealing' | 'polishing' | 'verifying';
  phaseKo: string;
  evaluatedCount: number;
  totalBudget: number;
  bestDpsGainPct: number;
  bestEhpGainPct: number;
  elapsedMs: number;
}

export interface PassiveOptResult {
  request: PassiveOptRequest;
  baseMetrics: PassiveOptMetricsSnapshot;
  baseReport: Pob2CalcReport;
  candidates: PassiveOptCandidate[];
  recommendedId: string;
  sensitivities: BuildStatSensitivity[];
  convergence: PassiveOptConvergencePoint[];
  evaluatedTrees: number;
  elapsedMs: number;
  calibratedToPob2: boolean;
  skillNameKo: string;
  hasActiveSkill: boolean;
  warningsKo: string[];
}

export interface PassiveOptCallbacks {
  onProgress?: (progress: PassiveOptProgress) => void;
  shouldAbort?: () => boolean;
}

const DEPTH_BUDGETS: Record<PassiveOptDepth, { saEvals: number; restarts: number; beamWidth: number }> = {
  fast: { saEvals: 6_000, restarts: 3, beamWidth: 4 },
  deep: { saEvals: 20_000, restarts: 5, beamWidth: 6 },
  extreme: { saEvals: 50_000, restarts: 8, beamWidth: 8 },
};

// Fast deterministic Mulberry32 PRNG
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function pctGain(after: number, before: number): number {
  if (!Number.isFinite(before) || before <= 0 || !Number.isFinite(after)) return 0;
  return round1(((after - before) / before) * 100);
}

function snapshotMetrics(m: FastTreeEvalMetrics): PassiveOptMetricsSnapshot {
  return {
    offenseScore: m.offenseScore,
    effectiveDps: m.effectiveDps,
    overallEhp: m.overallEhp,
    totalLife: m.totalLife,
    totalEs: m.totalEs,
    totalArmour: m.totalArmour,
    totalEvasion: m.totalEvasion,
    physMaxHit: m.physMaxHit,
    eleMaxHit: m.eleMaxHit,
    chaosMaxHit: m.chaosMaxHit,
    minMaxHit: m.minMaxHit,
    eleResPct: m.eleResPct,
    fireResPct: m.fireResPct,
    coldResPct: m.coldResPct,
    lightningResPct: m.lightningResPct,
    chaosResPct: m.chaosResPct,
    str: m.str,
    dex: m.dex,
    int: m.int,
    totalSpirit: m.totalSpirit,
    moveSpeedPct: m.moveSpeedPct,
  };
}

function isWeaponMasteryNode(node: Pob2TreeNode | undefined): boolean {
  if (!node) return false;
  return node.asc === 'Master at Arms' && node.isFreeAllocate === true;
}

interface GuardrailFloors {
  minStr: number;
  minDex: number;
  minInt: number;
  minFire: number;
  minCold: number;
  minLight: number;
  preserveAttrReqs: boolean;
  preserveEleRes: boolean;
}

function computeGuardrailPenalty(m: FastTreeEvalMetrics, floors: GuardrailFloors): number {
  let pen = 0;
  if (floors.preserveAttrReqs) {
    if (m.str < floors.minStr) pen += (floors.minStr - m.str) * 0.045;
    if (m.dex < floors.minDex) pen += (floors.minDex - m.dex) * 0.045;
    if (m.int < floors.minInt) pen += (floors.minInt - m.int) * 0.045;
  }
  if (floors.preserveEleRes) {
    if (m.fireResPct < floors.minFire) pen += (floors.minFire - m.fireResPct) * 0.032;
    if (m.coldResPct < floors.minCold) pen += (floors.minCold - m.coldResPct) * 0.032;
    if (m.lightningResPct < floors.minLight) pen += (floors.minLight - m.lightningResPct) * 0.032;
  }
  return pen;
}

function passesGuardrails(m: FastTreeEvalMetrics, floors: GuardrailFloors): boolean {
  if (floors.preserveAttrReqs) {
    if (m.str < floors.minStr || m.dex < floors.minDex || m.int < floors.minInt) return false;
  }
  if (floors.preserveEleRes) {
    if (m.fireResPct < floors.minFire || m.coldResPct < floors.minCold || m.lightningResPct < floors.minLight) return false;
  }
  return true;
}

function scoreMetrics(
  m: FastTreeEvalMetrics,
  base: FastTreeEvalMetrics,
  objective: PassiveOptObjective,
  floors: GuardrailFloors,
  respecUsed: number,
  hasActiveSkill: boolean,
): number {
  const dpsRel = hasActiveSkill && base.offenseScore > 0 ? (m.offenseScore - base.offenseScore) / base.offenseScore : 0;
  const ehpRel = base.overallEhp > 0 ? (m.overallEhp - base.overallEhp) / base.overallEhp : 0;
  const hitRel = base.minMaxHit > 0 ? (m.minMaxHit - base.minMaxHit) / base.minMaxHit : 0;
  const basePool = Math.max(1, base.totalLife + base.totalEs);
  const poolRel = (m.totalLife + m.totalEs - basePool) / basePool;

  let raw = 0;
  if (!hasActiveSkill || objective === 'ehp') {
    raw = 0.56 * ehpRel + 0.34 * hitRel + 0.18 * poolRel + (hasActiveSkill ? 0.12 * dpsRel : 0);
    if (hasActiveSkill && dpsRel < -0.2) raw += (dpsRel + 0.2) * 0.85;
  } else if (objective === 'dps') {
    raw = 1.0 * dpsRel + 0.12 * ehpRel + 0.08 * hitRel;
    // Soft safety floor so "딜 최대로" doesn't strip away 30%+ EHP recklessly
    if (ehpRel < -0.15) raw += (ehpRel + 0.15) * 1.1;
  } else {
    // 'balanced' and 'grow_only': smooth concave log-utility prevents glass-cannon distortion
    raw =
      0.62 * Math.log1p(Math.max(-0.85, dpsRel)) +
      0.34 * Math.log1p(Math.max(-0.85, ehpRel)) +
      0.18 * Math.log1p(Math.max(-0.85, hitRel)) +
      0.06 * poolRel;
  }

  const guardrailPen = computeGuardrailPenalty(m, floors);
  const respecTiebreak = respecUsed * 0.00025;
  return raw - guardrailPen - respecTiebreak;
}

interface IncTreeState {
  inTree: Uint8Array;
  deg: Int16Array;
  attrChoice: Int8Array;
  logBuf: Float64Array;
  points: number;
  respecUsed: number;
}

interface TreeSnapshot {
  nodes: Int32Array;
  attrChoices: Int8Array; // aligned with nodes
  score: number;
  dpsGainPct: number;
  ehpGainPct: number;
  respecUsed: number;
  feasible: boolean;
}

interface ExclusiveGroupInfo {
  optionToGroup: Int32Array; // -1 if not an exclusive multiple-choice option
  groupOptions: number[][];
}

function buildExclusiveGroups(model: FastTreeMathModel): ExclusiveGroupInfo {
  const N = model.N;
  const optionToGroup = new Int32Array(N).fill(-1);
  const groupOptions: number[][] = [];
  for (let u = 0; u < N; u++) {
    const nd = model.nodes[u];
    if (!nd.isMultipleChoice) continue;
    const opts: number[] = [];
    for (let e = model.aOff[u], end = model.aOff[u + 1]; e < end; e++) {
      const v = model.aTgt[e];
      if (model.nodes[v]?.isMultipleChoiceOption) opts.push(v);
    }
    if (opts.length >= 2) {
      const gIdx = groupOptions.length;
      groupOptions.push(opts);
      for (const v of opts) optionToGroup[v] = gIdx;
    }
  }
  return { optionToGroup, groupOptions };
}

function cloneStateInto(
  src: IncTreeState,
  dst: IncTreeState,
): void {
  dst.inTree.set(src.inTree);
  dst.deg.set(src.deg);
  dst.attrChoice.set(src.attrChoice);
  dst.logBuf.set(src.logBuf);
  dst.points = src.points;
  dst.respecUsed = src.respecUsed;
}

function createIncStateFromNodes(
  model: FastTreeMathModel,
  nodes: readonly number[] | Int32Array,
  attrByNode: Int8Array,
  isBaseEditable: Uint8Array,
  baseEditableCount: number,
  defaultAttr: number,
): IncTreeState {
  const N = model.N;
  const inTree = new Uint8Array(N);
  const deg = new Int16Array(N);
  const attrChoice = new Int8Array(N).fill(-1);
  const logBuf = model.baseEmptyMainLogBuf.slice();

  const start = model.classStartIdx;
  if (start >= 0) inTree[start] = 1;

  let points = 0;
  let keptBase = 0;
  for (let i = 0; i < nodes.length; i++) {
    const u = nodes[i];
    if (u < 0 || u >= N || u === start || inTree[u] === 1) continue;
    inTree[u] = 1;
    points++;
    if (isBaseEditable[u] === 1) keptBase++;
    let ch = -1;
    if (model.isTravelAttr[u] === 1) {
      ch = attrByNode[u] >= 0 ? attrByNode[u] : defaultAttr;
      attrChoice[u] = ch;
    }
    model.addNodeToLogBuf(logBuf, u, ch, 1);
  }

  for (let u = 0; u < N; u++) {
    if (inTree[u] === 0) continue;
    let d = 0;
    for (let e = model.aOff[u], end = model.aOff[u + 1]; e < end; e++) {
      if (inTree[model.aTgt[e]] === 1) d++;
    }
    deg[u] = d;
  }

  return {
    inTree,
    deg,
    attrChoice,
    logBuf,
    points,
    respecUsed: baseEditableCount - keptBase,
  };
}

function captureSnapshot(
  state: IncTreeState,
  model: FastTreeMathModel,
  m: FastTreeEvalMetrics,
  score: number,
  floors: GuardrailFloors,
): TreeSnapshot {
  const list: number[] = [];
  const chList: number[] = [];
  const start = model.classStartIdx;
  for (let u = 0; u < model.N; u++) {
    if (state.inTree[u] === 1 && u !== start) {
      list.push(u);
      chList.push(state.attrChoice[u]);
    }
  }
  return {
    nodes: Int32Array.from(list),
    attrChoices: Int8Array.from(chList),
    score,
    dpsGainPct: pctGain(m.offenseScore, model.baseMetrics.offenseScore),
    ehpGainPct: pctGain(m.overallEhp, model.baseMetrics.overallEhp),
    respecUsed: state.respecUsed,
    feasible: passesGuardrails(m, floors),
  };
}

function addIncNode(
  state: IncTreeState,
  model: FastTreeMathModel,
  u: number,
  choice: number,
  isBaseEditable: Uint8Array,
): void {
  state.inTree[u] = 1;
  state.points++;
  if (isBaseEditable[u] === 1) state.respecUsed--;
  let d = 0;
  for (let e = model.aOff[u], end = model.aOff[u + 1]; e < end; e++) {
    const v = model.aTgt[e];
    if (state.inTree[v] === 1) {
      state.deg[v]++;
      d++;
    }
  }
  state.deg[u] = d;
  const ch = model.isTravelAttr[u] === 1 ? (choice >= 0 ? choice : 0) : -1;
  state.attrChoice[u] = ch;
  model.addNodeToLogBuf(state.logBuf, u, ch, 1);
}

function removeIncNode(
  state: IncTreeState,
  model: FastTreeMathModel,
  u: number,
  isBaseEditable: Uint8Array,
): number {
  const prevChoice = state.attrChoice[u];
  model.addNodeToLogBuf(state.logBuf, u, prevChoice, -1);
  state.inTree[u] = 0;
  state.attrChoice[u] = -1;
  state.deg[u] = 0;
  state.points--;
  if (isBaseEditable[u] === 1) state.respecUsed++;
  for (let e = model.aOff[u], end = model.aOff[u + 1]; e < end; e++) {
    const v = model.aTgt[e];
    if (state.inTree[v] === 1) state.deg[v]--;
  }
  return prevChoice;
}

function violatesExclusive(
  u: number,
  inTree: Uint8Array,
  exInfo: ExclusiveGroupInfo,
): boolean {
  const g = exInfo.optionToGroup[u];
  if (g < 0) return false;
  const opts = exInfo.groupOptions[g];
  for (let i = 0; i < opts.length; i++) {
    const o = opts[i];
    if (o !== u && inTree[o] === 1) return true;
  }
  return false;
}

function optimizeTravelAttributes(
  state: IncTreeState,
  model: FastTreeMathModel,
  objective: PassiveOptObjective,
  floors: GuardrailFloors,
  scratchMetrics: FastTreeEvalMetrics,
): number {
  const travelNodes: number[] = [];
  const start = model.classStartIdx;
  for (let u = 0; u < model.N; u++) {
    if (state.inTree[u] === 1 && u !== start && model.isTravelAttr[u] === 1) {
      travelNodes.push(u);
    }
  }
  model.evaluateLogBuf(state.logBuf, scratchMetrics);
  let curScore = scoreMetrics(scratchMetrics, model.baseMetrics, objective, floors, state.respecUsed, model.hasActiveSkill);
  if (travelNodes.length === 0) return curScore;

  // Greedy coordinate ascent over +5 Str / Dex / Int travel choices (2 passes cover reqs + synergy).
  for (let pass = 0; pass < 2; pass++) {
    let improved = false;
    for (let i = 0; i < travelNodes.length; i++) {
      const u = travelNodes[i];
      const orig = state.attrChoice[u];
      let bestCh = orig;
      let bestSc = curScore;
      for (let ch = 0; ch < 3; ch++) {
        if (ch === orig) continue;
        if (orig >= 0) state.logBuf[orig] -= 5 * model.smMult;
        state.logBuf[ch] += 5 * model.smMult;
        model.evaluateLogBuf(state.logBuf, scratchMetrics);
        const sc = scoreMetrics(scratchMetrics, model.baseMetrics, objective, floors, state.respecUsed, model.hasActiveSkill);
        state.logBuf[ch] -= 5 * model.smMult;
        if (orig >= 0) state.logBuf[orig] += 5 * model.smMult;
        if (sc > bestSc + 1e-9) {
          bestSc = sc;
          bestCh = ch;
        }
      }
      if (bestCh !== orig) {
        if (orig >= 0) state.logBuf[orig] -= 5 * model.smMult;
        state.logBuf[bestCh] += 5 * model.smMult;
        state.attrChoice[u] = bestCh;
        curScore = bestSc;
        improved = true;
      }
    }
    if (!improved) break;
  }
  return curScore;
}

/**
 * Checks whether all nodes in `inTree` remain connected to `classStartIdx`.
 * Used only for non-leaf removals (e.g. degree-2 reroutes) or Steiner repair.
 */
function verifyIncConnected(
  state: IncTreeState,
  model: FastTreeMathModel,
  bfsQ: Int32Array,
  bfsSeen: Int32Array,
  epoch: number,
): boolean {
  const start = model.classStartIdx;
  if (start < 0 || state.inTree[start] === 0) return false;
  let head = 0, tail = 0;
  bfsSeen[start] = epoch;
  bfsQ[tail++] = start;
  while (head < tail) {
    const u = bfsQ[head++];
    for (let e = model.aOff[u], end = model.aOff[u + 1]; e < end; e++) {
      const v = model.aTgt[e];
      if (state.inTree[v] === 1 && bfsSeen[v] !== epoch) {
        bfsSeen[v] = epoch;
        bfsQ[tail++] = v;
      }
    }
  }
  return tail === state.points + 1;
}

function buildStateFromSnapshot(
  baseState: Pob2BuildState,
  model: FastTreeMathModel,
  snap: TreeSnapshot,
  preservedNonMainIds: string[],
): Pob2BuildState {
  const nextAllocated: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      nextAllocated.push(id);
    }
  };
  if (model.classStartId) push(model.classStartId);
  for (let i = 0; i < snap.nodes.length; i++) push(model.i2id[snap.nodes[i]]);
  for (let i = 0; i < preservedNonMainIds.length; i++) push(preservedNonMainIds[i]);

  const nextChoices: Record<string, 'str' | 'dex' | 'int'> = {};
  if (baseState.attributeNodeChoices) {
    for (const [nid, ch] of Object.entries(baseState.attributeNodeChoices)) {
      if (seen.has(nid)) nextChoices[nid] = ch;
    }
  }
  const chLabels = ['str', 'dex', 'int'] as const;
  for (let i = 0; i < snap.nodes.length; i++) {
    const u = snap.nodes[i];
    if (model.isTravelAttr[u] === 1) {
      const ch = snap.attrChoices[i];
      if (ch >= 0 && ch <= 2) nextChoices[model.i2id[u]] = chLabels[ch];
    }
  }

  // Drop jewel items / timeless overrides only if a socket was actually removed (none if protected)
  let nextJewelItems = baseState.jewelItems;
  if (nextJewelItems) {
    const filtered: Record<string, string> = {};
    let changed = false;
    for (const [sid, raw] of Object.entries(nextJewelItems)) {
      if (seen.has(sid)) filtered[sid] = raw;
      else changed = true;
    }
    if (changed) nextJewelItems = Object.keys(filtered).length > 0 ? filtered : undefined;
  }
  let nextTimeless = baseState.timelessOverrides;
  if (nextTimeless) {
    const filtered: typeof nextTimeless = {};
    let changed = false;
    for (const [sid, ov] of Object.entries(nextTimeless)) {
      if (seen.has(sid)) filtered[sid] = ov;
      else changed = true;
    }
    if (changed) nextTimeless = Object.keys(filtered).length > 0 ? filtered : undefined;
  }

  return {
    ...baseState,
    allocatedNodeIds: nextAllocated,
    attributeNodeChoices: Object.keys(nextChoices).length > 0 ? nextChoices : undefined,
    jewelItems: nextJewelItems,
    timelessOverrides: nextTimeless,
  };
}

function describeNotable(node: Pob2TreeNode): PassiveOptNotableInfo {
  return {
    id: node.id,
    nameKo: localizePoe2NodeNameKo(node),
    nameEn: node.name,
    kind: node.kind,
    statsKo: node.stats.slice(0, 4).map((s) => localizePoe2StatKo(s)),
  };
}

function buildHighlightsKo(
  dpsGainPct: number,
  ehpGainPct: number,
  lifeDelta: number,
  esDelta: number,
  respecCount: number,
  addedCount: number,
  addedNotables: PassiveOptNotableInfo[],
  guardrailsPassed: boolean,
): string[] {
  const out: string[] = [];
  if (dpsGainPct >= 1 && ehpGainPct >= 1) {
    out.push(`화력 +${dpsGainPct.toFixed(1)}% · 생존력 +${ehpGainPct.toFixed(1)}%를 동시에 끌어올렸습니다.`);
  } else if (dpsGainPct >= 1) {
    out.push(`주력 화력 +${dpsGainPct.toFixed(1)}% 상승 (생존력 ${ehpGainPct >= 0 ? '+' : ''}${ehpGainPct.toFixed(1)}%).`);
  } else if (ehpGainPct >= 1) {
    out.push(`유효 생존력 +${ehpGainPct.toFixed(1)}% 강화 (생명력 ${lifeDelta >= 0 ? '+' : ''}${lifeDelta}, ES ${esDelta >= 0 ? '+' : ''}${esDelta}).`);
  } else {
    out.push(`현재 트리가 이미 매우 효율적입니다 (미세 최적화: 화력 ${dpsGainPct >= 0 ? '+' : ''}${dpsGainPct.toFixed(1)}%, 생존 ${ehpGainPct >= 0 ? '+' : ''}${ehpGainPct.toFixed(1)}%).`);
  }

  if (addedNotables.length > 0) {
    const names = addedNotables.slice(0, 3).map((n) => n.nameKo).join(', ');
    out.push(`핵심 확보 주요 노드: ${names}${addedNotables.length > 3 ? ` 외 ${addedNotables.length - 3}개` : ''}.`);
  }
  if (respecCount === 0 && addedCount > 0) {
    out.push(`기존 노드를 전혀 빼지 않고 추가 ${addedCount}포인트만으로 경로를 구성했습니다.`);
  } else if (respecCount > 0) {
    out.push(`기존 노드 ${respecCount}개만 재배치해 골드/후회의 오브 부담을 조절했습니다.`);
  }
  if (guardrailsPassed) {
    out.push('능력치 요구치·원소 저항·주얼 소켓 안전장치를 모두 만족합니다.');
  }
  return out;
}

export function runDeepPassiveTreeOptimization(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  rawRequest: PassiveOptRequest,
  callbacks: PassiveOptCallbacks = {},
): PassiveOptResult {
  const startedAt = performance.now();
  const extraPoints = Math.max(0, Math.min(60, Math.round(rawRequest.extraPoints || 0)));
  const effectiveMaxRespec = rawRequest.objective === 'grow_only'
    ? 0
    : Math.max(0, Math.min(150, Math.round(rawRequest.maxRespecPoints || 0)));
  const protectJewelSockets = rawRequest.protectJewelSockets !== false;
  const preserveAttrReqs = rawRequest.preserveAttrReqs !== false;
  const preserveEleRes = rawRequest.preserveEleRes !== false;
  const allowNewKeystones = rawRequest.allowNewKeystones === true;
  const seed = rawRequest.seed ?? 20260401;

  const request: PassiveOptRequest = {
    ...rawRequest,
    extraPoints,
    maxRespecPoints: effectiveMaxRespec,
    protectJewelSockets,
    preserveAttrReqs,
    preserveEleRes,
    allowNewKeystones,
    seed,
  };

  const resolvedTree = resolveClassTree(bundle.tree, baseState.classId, baseState.ascendancyId);
  const model = createFastTreeMathModel(resolvedTree, bundle.gems, bundle.socketables, baseState, {
    skillTagFilter: true,
    calibratedBaseDps: rawRequest.calibratedBaseDps,
    calibratedCritChancePct: rawRequest.calibratedCritChancePct,
    calibratedCritMultiPct: rawRequest.calibratedCritMultiPct,
  });

  const N = model.N;
  const baseM = model.baseMetrics;
  const baseSnapMetrics = snapshotMetrics(baseM);
  const sensitivities = model.computeStatSensitivities();
  const warningsKo: string[] = [];

  const usage = calculatePassivePointUsage(resolvedTree, baseState);
  if (usage.ordinaryBudget !== null && usage.ordinarySpent + extraPoints > usage.ordinaryBudget) {
    warningsKo.push(
      `요청한 추가 포인트(+${extraPoints}P)가 설정된 일반 예산(${usage.ordinaryBudget}P)을 초과합니다. 미래 레벨업 시뮬레이션 결과로 확인하세요.`,
    );
  }
  if (!model.hasActiveSkill) {
    warningsKo.push('활성 주력 스킬이 확인되지 않아 생존력(EHP·생명력·ES·저항) 중심으로 최적화합니다.');
  }

  // Preserved non-main allocated IDs (ascendancy nodes & class start)
  const preservedNonMainIds: string[] = [];
  for (const id of baseState.allocatedNodeIds) {
    const u = model.id2i.get(id);
    if (u === undefined) continue;
    if (u === model.classStartIdx || model.asc[u] !== 0 || model.kind[u] >= 5) {
      preservedNonMainIds.push(id);
    }
  }

  // Build walkability, locked, excluded, and baseEditable masks
  const isBaseEditable = new Uint8Array(N);
  for (let i = 0; i < model.baseEditableMainIndices.length; i++) {
    isBaseEditable[model.baseEditableMainIndices[i]] = 1;
  }
  const baseEditableCount = model.baseEditableMainIndices.length;

  const allowed = new Uint8Array(N);
  const locked = new Uint8Array(N);
  if (model.classStartIdx >= 0) locked[model.classStartIdx] = 1;

  const ws = normalizeWeaponSetNodes(baseState.weaponSetNodes);
  const wsNodeSet = new Set<string>([...ws.set1, ...ws.set2, ...(ws.set3 ?? [])]);
  const excludedSet = new Set<string>(rawRequest.excludedNodeIds ?? []);
  const explicitLockSet = new Set<string>(rawRequest.lockedNodeIds ?? []);

  for (let u = 0; u < N; u++) {
    const id = model.i2id[u];
    const nd = model.nodes[u];
    if (model.walkableMain[u] === 0) continue;
    if (wsNodeSet.has(id)) continue; // never duplicate weapon-set nodes into shared
    if (isWeaponMasteryNode(nd)) continue; // free weapon masteries belong only to weapon sets
    if (excludedSet.has(id) && isBaseEditable[u] === 0) continue;
    if (!allowNewKeystones && model.kind[u] === 3 && isBaseEditable[u] === 0) continue;
    allowed[u] = 1;
  }

  // Lock occupied jewel sockets always (fast model keeps socketed jewel & radius stats in baseline)
  // and lock empty jewel sockets when protectJewelSockets is enabled, plus weapon-set branch attachment points & user locks.
  for (let i = 0; i < baseEditableCount; i++) {
    const u = model.baseEditableMainIndices[i];
    const id = model.i2id[u];
    const hasEquippedJewel = Boolean(
      baseState.socketedJewels[id] ||
      baseState.jewelItems?.[id] ||
      baseState.timelessOverrides?.[id],
    );
    if (explicitLockSet.has(id) || hasEquippedJewel || (protectJewelSockets && model.kind[u] === 4)) {
      locked[u] = 1;
    }
    // Keep any shared node that touches an allocated weapon-set node locked so weapon-set trees stay connected
    for (let e = model.aOff[u], end = model.aOff[u + 1]; e < end; e++) {
      if (wsNodeSet.has(model.i2id[model.aTgt[e]])) {
        locked[u] = 1;
        break;
      }
    }
  }

  // Lock Manifold Master if set3 or weapon masteries exist
  if ((ws.set3?.length ?? 0) > 0) {
    for (const id of baseState.allocatedNodeIds) {
      if (model.nodes[model.id2i.get(id) ?? -1]?.name === 'Manifold Master') {
        const u = model.id2i.get(id)!;
        locked[u] = 1;
      }
    }
  }

  const floors: GuardrailFloors = {
    minStr: Math.min(model.reqStr, baseM.str),
    minDex: Math.min(model.reqDex, baseM.dex),
    minInt: Math.min(model.reqInt, baseM.int),
    minFire: Math.min(75, baseM.fireResPct),
    minCold: Math.min(75, baseM.coldResPct),
    minLight: Math.min(75, baseM.lightningResPct),
    preserveAttrReqs,
    preserveEleRes,
  };

  // Pick smart default travel attribute (highest need or primary class stat)
  const defaultAttr = baseM.int >= baseM.str && baseM.int >= baseM.dex ? 2 : baseM.dex >= baseM.str ? 1 : 0;
  const exInfo = buildExclusiveGroups(model);
  const depthCfg = DEPTH_BUDGETS[request.depth] ?? DEPTH_BUDGETS.deep;
  const totalBudget = effectiveMaxRespec > 0 ? depthCfg.saEvals : Math.max(1_500, Math.round(depthCfg.saEvals * 0.4));

  const scratchMetrics = createEmptyFastTreeMetrics();
  let evaluatedCount = 0;
  const convergence: PassiveOptConvergencePoint[] = [];
  let globalBestScore = scoreMetrics(baseM, baseM, request.objective, floors, 0, model.hasActiveSkill);
  let globalBestDpsPct = 0;
  let globalBestEhpPct = 0;

  const emitProgress = (phase: PassiveOptProgress['phase'], phaseKo: string) => {
    callbacks.onProgress?.({
      phase,
      phaseKo,
      evaluatedCount,
      totalBudget,
      bestDpsGainPct: globalBestDpsPct,
      bestEhpGainPct: globalBestEhpPct,
      elapsedMs: Math.round(performance.now() - startedAt),
    });
  };

  const recordEval = (sc: number, m: FastTreeEvalMetrics) => {
    evaluatedCount++;
    if (sc > globalBestScore + 1e-9) {
      globalBestScore = sc;
      globalBestDpsPct = pctGain(m.offenseScore, baseM.offenseScore);
      globalBestEhpPct = pctGain(m.overallEhp, baseM.overallEhp);
    }
    if (
      convergence.length === 0 ||
      evaluatedCount % Math.max(100, Math.floor(totalBudget / 45)) === 0
    ) {
      convergence.push({
        evalCount: evaluatedCount,
        bestScore: Math.round(globalBestScore * 10000) / 10000,
        bestDpsGainPct: globalBestDpsPct,
        bestEhpGainPct: globalBestEhpPct,
      });
    }
  };

  // =========================================================================
  // STAGE 1: Full-tree (~5,417 nodes) marginal value profiling
  // =========================================================================
  emitProgress('profiling', '전체 5,400+ 패시브 노드 수학적 효율 분석 중...');
  const nodeScore = new Float64Array(N);
  const nodeDpsScore = new Float64Array(N);
  const nodeEhpScore = new Float64Array(N);
  const probeBuf = new Float64Array(model.stride);
  const baseEvalScore = scoreMetrics(baseM, baseM, request.objective, floors, 0, model.hasActiveSkill);

  for (let u = 0; u < N; u++) {
    if (allowed[u] === 0 || u === model.classStartIdx) continue;
    probeBuf.set(model.baseFullLogBuf);
    const sign: 1 | -1 = isBaseEditable[u] === 1 ? -1 : 1;
    const ch = model.isTravelAttr[u] === 1 ? (model.baseAttrChoices[u] >= 0 ? model.baseAttrChoices[u] : defaultAttr) : -1;
    model.addNodeToLogBuf(probeBuf, u, ch, sign);
    model.evaluateLogBuf(probeBuf, scratchMetrics);
    const sc = scoreMetrics(scratchMetrics, baseM, request.objective, floors, 0, model.hasActiveSkill);
    const dScore = model.hasActiveSkill && baseM.offenseScore > 0
      ? (scratchMetrics.offenseScore - baseM.offenseScore) / baseM.offenseScore
      : 0;
    const eScore = baseM.overallEhp > 0
      ? (scratchMetrics.overallEhp - baseM.overallEhp) / baseM.overallEhp
      : 0;
    if (sign === 1) {
      nodeScore[u] = sc - baseEvalScore;
      nodeDpsScore[u] = dScore;
      nodeEhpScore[u] = eScore;
    } else {
      nodeScore[u] = baseEvalScore - sc;
      nodeDpsScore[u] = -dScore;
      nodeEhpScore[u] = -eScore;
    }
  }

  // Archive slots for diverse multi-objective winners
  const targetPoints = baseEditableCount + extraPoints;
  const archive: Record<PassiveOptCandidateRole, TreeSnapshot | null> = {
    recommended: null,
    max_dps: null,
    max_ehp: null,
    minimal_respec: null,
  };
  const minRespecCap = effectiveMaxRespec === 0 ? 0 : Math.min(12, Math.max(4, Math.floor(effectiveMaxRespec * 0.4)));

  const considerForArchive = (state: IncTreeState, m: FastTreeEvalMetrics, sc: number) => {
    const feasible = passesGuardrails(m, floors);
    const dPct = pctGain(m.offenseScore, baseM.offenseScore);
    const ePct = pctGain(m.overallEhp, baseM.overallEhp);

    const betterThan = (cur: TreeSnapshot | null, nextFeasible: boolean, nextMetric: number, curMetric: number) => {
      if (!cur) return true;
      if (nextFeasible && !cur.feasible) return true;
      if (!nextFeasible && cur.feasible) return false;
      return nextMetric > curMetric + 1e-9;
    };

    if (betterThan(archive.recommended, feasible, sc, archive.recommended?.score ?? -Infinity)) {
      archive.recommended = captureSnapshot(state, model, m, sc, floors);
    }
    const dpsMetric = dPct + ePct * 0.08 - state.respecUsed * 0.01;
    const curDpsMetric = archive.max_dps ? archive.max_dps.dpsGainPct + archive.max_dps.ehpGainPct * 0.08 - archive.max_dps.respecUsed * 0.01 : -Infinity;
    if (model.hasActiveSkill && betterThan(archive.max_dps, feasible, dpsMetric, curDpsMetric)) {
      archive.max_dps = captureSnapshot(state, model, m, sc, floors);
    }
    const ehpMetric = ePct + dPct * 0.08 - state.respecUsed * 0.01;
    const curEhpMetric = archive.max_ehp ? archive.max_ehp.ehpGainPct + archive.max_ehp.dpsGainPct * 0.08 - archive.max_ehp.respecUsed * 0.01 : -Infinity;
    if (betterThan(archive.max_ehp, feasible, ehpMetric, curEhpMetric)) {
      archive.max_ehp = captureSnapshot(state, model, m, sc, floors);
    }
    if (state.respecUsed <= minRespecCap) {
      if (betterThan(archive.minimal_respec, feasible, sc, archive.minimal_respec?.score ?? -Infinity)) {
        archive.minimal_respec = captureSnapshot(state, model, m, sc, floors);
      }
    }
  };

  const baseIncState = createIncStateFromNodes(
    model,
    model.baseEditableMainIndices,
    model.baseAttrChoices,
    isBaseEditable,
    baseEditableCount,
    defaultAttr,
  );
  considerForArchive(baseIncState, baseM, baseEvalScore);

  const bfsQ = new Int32Array(N);
  const bfsSeen = new Int32Array(N);
  const bfsPar = new Int32Array(N);
  const bfsDist = new Int16Array(N);
  let bfsEpoch = 1;

  // =========================================================================
  // STAGE 2: Connected Frontier Lookahead Growth (zero-respec baseline)
  // =========================================================================
  const growToTarget = (
    state: IncTreeState,
    goalPoints: number,
    obj: PassiveOptObjective,
    randomizeTopK = 1,
    rng?: () => number,
  ): void => {
    while (state.points < goalPoints) {
      const rem = goalPoints - state.points;
      const maxDepth = Math.min(rem, 9);
      const ep = ++bfsEpoch;
      let head = 0, tail = 0;

      for (let u = 0; u < N; u++) {
        if (state.inTree[u] === 1) {
          bfsSeen[u] = ep;
          bfsDist[u] = 0;
          bfsPar[u] = -1;
          bfsQ[tail++] = u;
        }
      }

      const targets: number[] = [];
      while (head < tail) {
        const u = bfsQ[head++];
        const d = bfsDist[u];
        if (d >= maxDepth) continue;
        for (let e = model.aOff[u], end = model.aOff[u + 1]; e < end; e++) {
          const v = model.aTgt[e];
          if (bfsSeen[v] === ep || allowed[v] === 0 || state.inTree[v] === 1) continue;
          if (violatesExclusive(v, state.inTree, exInfo)) continue;
          bfsSeen[v] = ep;
          bfsDist[v] = d + 1;
          bfsPar[v] = u;
          bfsQ[tail++] = v;
          if (d + 1 === 1 || model.kind[v] === 2 || model.kind[v] === 3 || model.kind[v] === 4) {
            targets.push(v);
          }
        }
      }

      if (targets.length === 0) break;

      model.evaluateLogBuf(state.logBuf, scratchMetrics);
      const curSc = scoreMetrics(scratchMetrics, baseM, obj, floors, state.respecUsed, model.hasActiveSkill);

      const topPaths: Array<{ path: number[]; rate: number; sc: number }> = [];
      const pathBuf: number[] = [];
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        pathBuf.length = 0;
        let validPath = true;
        for (let cur = t; cur !== -1 && bfsDist[cur] > 0; cur = bfsPar[cur]) {
          if (violatesExclusive(cur, state.inTree, exInfo)) { validPath = false; break; }
          pathBuf.push(cur);
        }
        if (!validPath || pathBuf.length === 0 || pathBuf.length > rem) continue;
        // Ensure no two nodes inside pathBuf belong to the same exclusive choice group
        if (pathBuf.length > 1) {
          let dupEx = false;
          for (let a = 0; a < pathBuf.length && !dupEx; a++) {
            const ga = exInfo.optionToGroup[pathBuf[a]];
            if (ga < 0) continue;
            for (let b = a + 1; b < pathBuf.length; b++) {
              if (exInfo.optionToGroup[pathBuf[b]] === ga) { dupEx = true; break; }
            }
          }
          if (dupEx) continue;
        }

        // Apply path incrementally to probeBuf
        probeBuf.set(state.logBuf);
        for (let p = 0; p < pathBuf.length; p++) {
          const nu = pathBuf[p];
          const ch = model.isTravelAttr[nu] === 1 ? defaultAttr : -1;
          model.addNodeToLogBuf(probeBuf, nu, ch, 1);
        }
        model.evaluateLogBuf(probeBuf, scratchMetrics);
        const sc = scoreMetrics(scratchMetrics, baseM, obj, floors, state.respecUsed, model.hasActiveSkill);
        recordEval(sc, scratchMetrics);
        const rate = (sc - curSc) / pathBuf.length;
        if (topPaths.length < randomizeTopK || rate > topPaths[topPaths.length - 1].rate) {
          topPaths.push({ path: pathBuf.slice().reverse(), rate, sc });
          topPaths.sort((a, b) => b.rate - a.rate);
          if (topPaths.length > randomizeTopK) topPaths.length = randomizeTopK;
        }
      }

      if (topPaths.length === 0) break;
      const pick = randomizeTopK > 1 && rng ? topPaths[Math.floor(rng() * topPaths.length)] : topPaths[0];
      for (const nu of pick.path) {
        if (state.inTree[nu] === 0) {
          addIncNode(state, model, nu, defaultAttr, isBaseEditable);
        }
      }
    }
  };

  emitProgress('growing', extraPoints > 0 ? `추가 +${extraPoints}P 연결 경로 탐색 중...` : '현재 트리 기준선 평가 중...');
  const grownBase = createIncStateFromNodes(
    model,
    model.baseEditableMainIndices,
    model.baseAttrChoices,
    isBaseEditable,
    baseEditableCount,
    defaultAttr,
  );
  if (extraPoints > 0) {
    growToTarget(grownBase, targetPoints, request.objective, 1);
  }
  const grownSc = optimizeTravelAttributes(grownBase, model, request.objective, floors, scratchMetrics);
  model.evaluateLogBuf(grownBase.logBuf, scratchMetrics);
  recordEval(grownSc, scratchMetrics);
  considerForArchive(grownBase, scratchMetrics, grownSc);

  // For 'grow_only' (zero respec), run randomized beam-search lookahead rollouts to beat myopic greedy!
  const rng = createRng(seed);
  if (effectiveMaxRespec === 0 && extraPoints > 0) {
    const rollouts = Math.min(40, Math.max(8, depthCfg.beamWidth * 4));
    for (let r = 0; r < rollouts && !callbacks.shouldAbort?.(); r++) {
      const trial = createIncStateFromNodes(
        model,
        model.baseEditableMainIndices,
        model.baseAttrChoices,
        isBaseEditable,
        baseEditableCount,
        defaultAttr,
      );
      const rolloutObj: PassiveOptObjective =
        r % 4 === 1 ? 'dps' : r % 4 === 2 ? 'ehp' : request.objective;
      growToTarget(trial, targetPoints, rolloutObj, 3 + (r % 3), rng);
      const sc = optimizeTravelAttributes(trial, model, request.objective, floors, scratchMetrics);
      model.evaluateLogBuf(trial.logBuf, scratchMetrics);
      considerForArchive(trial, scratchMetrics, sc);
      if (r % 4 === 0) emitProgress('growing', `무리스펙 경로 조합 ${r + 1}/${rollouts} 탐색 중...`);
    }
  }

  // =========================================================================
  // STAGE 3: Multi-Start Steiner Tree + High-Throughput Incremental SA
  // =========================================================================
  if (effectiveMaxRespec > 0 && !callbacks.shouldAbort?.()) {
    emitProgress('annealing', '슈타이너 트리 + 대규모 모의 담금질 최적화 시작...');

    // Gather sorted high-value anchor notables for cluster-jump moves & Steiner seeds
    const scoredAnchors: Array<{ u: number; sc: number; dSc: number; eSc: number }> = [];
    for (let u = 0; u < N; u++) {
      if (allowed[u] === 0 || u === model.classStartIdx) continue;
      if (model.kind[u] === 2 || (allowNewKeystones && model.kind[u] === 3)) {
        if (nodeScore[u] > 0.0005 || nodeDpsScore[u] > 0.002 || nodeEhpScore[u] > 0.002) {
          scoredAnchors.push({ u, sc: nodeScore[u], dSc: nodeDpsScore[u], eSc: nodeEhpScore[u] });
        }
      }
    }
    scoredAnchors.sort((a, b) => b.sc - a.sc);
    const topAnchorPool = scoredAnchors.slice(0, Math.min(180, scoredAnchors.length)).map((x) => x.u);

    // Precompute Steiner cache only when respec budget is large enough to benefit from global re-routing
    let steinerCache: AnchorMetricCache | null = null;
    if (effectiveMaxRespec >= 12 && model.classStartId) {
      try {
        steinerCache = getAnchorMetricCache(resolvedTree, model.classStartId);
      } catch {
        steinerCache = null;
      }
    }

    // Build diverse starting seeds
    const seeds: IncTreeState[] = [grownBase];
    if (steinerCache && topAnchorPool.length >= 4) {
      const lockedIndices: number[] = [];
      for (let u = 0; u < N; u++) if (locked[u] === 1 && u !== model.classStartIdx) lockedIndices.push(u);

      const anchorVariants = [
        scoredAnchors.slice(0, 28).map((x) => x.u),
        [...scoredAnchors].sort((a, b) => b.dSc - a.dSc).slice(0, 28).map((x) => x.u),
        [...scoredAnchors].sort((a, b) => b.eSc - a.eSc).slice(0, 28).map((x) => x.u),
      ];

      for (let sIdx = 0; sIdx < anchorVariants.length; sIdx++) {
        const chosen: number[] = [];
        const chosenSet = new Set<number>(lockedIndices);
        // Keep base nodes close to class start if respec is capped
        const targetK = Math.max(4, Math.min(14, Math.floor(targetPoints / 6)));
        for (const u of anchorVariants[sIdx]) {
          if (chosen.length >= targetK) break;
          if (!chosenSet.has(u) && steinerCache.nodeToAnchor[u] >= 0) {
            chosenSet.add(u);
            chosen.push(u);
          }
        }
        const termSet = [...lockedIndices, ...chosen].filter((u) => steinerCache!.nodeToAnchor[u] >= 0);
        if (termSet.length === 0) continue;
        const st = buildApproxSteinerTree(steinerCache, termSet);
        if (!st.connected) continue;
        const pruned = pruneLeavesToBudget(
          steinerCache,
          new Set(st.nodeIndices),
          targetPoints,
          new Set(lockedIndices),
        );
        // Filter out any disallowed/exclusive nodes & verify connectivity
        const cleanNodes: number[] = [];
        const cleanSet = new Set<number>([model.classStartIdx]);
        const tmpIn = new Uint8Array(N);
        tmpIn[model.classStartIdx] = 1;
        for (const u of pruned) {
          if (u === model.classStartIdx || allowed[u] === 0) continue;
          if (violatesExclusive(u, tmpIn, exInfo)) continue;
          tmpIn[u] = 1;
          cleanSet.add(u);
          cleanNodes.push(u);
        }
        if (!isConnectedMainTree(steinerCache, cleanSet)) continue;
        const inc = createIncStateFromNodes(model, cleanNodes, model.baseAttrChoices, isBaseEditable, baseEditableCount, defaultAttr);
        if (inc.respecUsed <= effectiveMaxRespec && inc.points <= targetPoints) {
          if (inc.points < targetPoints) growToTarget(inc, targetPoints, request.objective, 1);
          const sc = optimizeTravelAttributes(inc, model, request.objective, floors, scratchMetrics);
          model.evaluateLogBuf(inc.logBuf, scratchMetrics);
          recordEval(sc, scratchMetrics);
          considerForArchive(inc, scratchMetrics, sc);
          seeds.push(inc);
        }
      }
    }

    // Helper: collect removable leaves and valid frontier additions
    const leafBuf = new Int32Array(N);
    const frontBuf = new Int32Array(N);
    const frontSeen = new Int32Array(N);
    let frontEpoch = 1;

    const collectRemovableLeaves = (state: IncTreeState): number => {
      let cnt = 0;
      const start = model.classStartIdx;
      for (let u = 0; u < N; u++) {
        if (state.inTree[u] === 1 && u !== start && state.deg[u] === 1 && locked[u] === 0) {
          if (isBaseEditable[u] === 1 && state.respecUsed >= effectiveMaxRespec) continue;
          leafBuf[cnt++] = u;
        }
      }
      return cnt;
    };

    const collectFrontier = (state: IncTreeState): number => {
      const ep = ++frontEpoch;
      let cnt = 0;
      for (let u = 0; u < N; u++) {
        if (state.inTree[u] === 0) continue;
        for (let e = model.aOff[u], end = model.aOff[u + 1]; e < end; e++) {
          const v = model.aTgt[e];
          if (state.inTree[v] === 1 || allowed[v] === 0 || frontSeen[v] === ep) continue;
          if (violatesExclusive(v, state.inTree, exInfo)) continue;
          frontSeen[v] = ep;
          frontBuf[cnt++] = v;
        }
      }
      return cnt;
    };

    // Helper: shortest path from current tree to a target node `targetU` within `maxSteps`
    const findShortestPathFromTree = (state: IncTreeState, targetU: number, maxSteps: number): number[] | null => {
      if (state.inTree[targetU] === 1 || allowed[targetU] === 0) return null;
      const ep = ++bfsEpoch;
      let head = 0, tail = 0;
      // Start BFS backwards from targetU until we hit ANY node in state.inTree! (20x faster than multi-source BFS!)
      bfsSeen[targetU] = ep;
      bfsDist[targetU] = 0;
      bfsPar[targetU] = -1;
      bfsQ[tail++] = targetU;

      let hitTree = -1;
      let hitFrom = -1;
      while (head < tail && hitTree < 0) {
        const u = bfsQ[head++];
        const d = bfsDist[u];
        if (d >= maxSteps) continue;
        for (let e = model.aOff[u], end = model.aOff[u + 1]; e < end; e++) {
          const v = model.aTgt[e];
          if (state.inTree[v] === 1) {
            hitTree = v;
            hitFrom = u;
            break;
          }
          if (bfsSeen[v] === ep || allowed[v] === 0) continue;
          if (violatesExclusive(v, state.inTree, exInfo)) continue;
          bfsSeen[v] = ep;
          bfsDist[v] = d + 1;
          bfsPar[v] = u;
          bfsQ[tail++] = v;
        }
      }
      if (hitTree < 0 || hitFrom < 0) return null;
      const path: number[] = [];
      for (let cur = hitFrom; cur !== -1; cur = bfsPar[cur]) path.push(cur);
      if (path.length > maxSteps) return null;
      // Check internal exclusive conflict
      for (let a = 0; a < path.length; a++) {
        const ga = exInfo.optionToGroup[path[a]];
        if (ga < 0) continue;
        for (let b = a + 1; b < path.length; b++) {
          if (exInfo.optionToGroup[path[b]] === ga) return null;
        }
      }
      return path; // ordered from neighbor of inTree -> ... -> targetU
    };

    const saBudget = depthCfg.saEvals;
    const restarts = depthCfg.restarts;
    const perRestart = Math.max(400, Math.floor(saBudget / restarts));

    const curState: IncTreeState = {
      inTree: new Uint8Array(N),
      deg: new Int16Array(N),
      attrChoice: new Int8Array(N),
      logBuf: new Float64Array(model.stride),
      points: 0,
      respecUsed: 0,
    };

    const removedStack: Array<[number, number]> = [];
    const addedStack: number[] = [];

    for (let r = 0; r < restarts && !callbacks.shouldAbort?.(); r++) {
      // Pick restart starting point: alternate between diverse seeds and current best
      if (r < seeds.length) {
        cloneStateInto(seeds[r], curState);
      } else if (archive.recommended) {
        const snap = r % 3 === 1 && archive.max_dps ? archive.max_dps
          : r % 3 === 2 && archive.max_ehp ? archive.max_ehp
          : archive.recommended;
        const chMap = new Int8Array(N).fill(-1);
        for (let i = 0; i < snap.nodes.length; i++) chMap[snap.nodes[i]] = snap.attrChoices[i];
        const rebuilt = createIncStateFromNodes(model, snap.nodes, chMap, isBaseEditable, baseEditableCount, defaultAttr);
        cloneStateInto(rebuilt, curState);
      } else {
        cloneStateInto(grownBase, curState);
      }

      // Slight objective diversity across restarts to enrich the Pareto archive
      const runObj: PassiveOptObjective =
        r === restarts - 2 && request.objective === 'balanced' ? 'dps'
          : r === restarts - 1 && request.objective === 'balanced' ? 'ehp'
          : request.objective;

      model.evaluateLogBuf(curState.logBuf, scratchMetrics);
      let curScore = scoreMetrics(scratchMetrics, baseM, runObj, floors, curState.respecUsed, model.hasActiveSkill);

      const tStart = 0.032;
      const tEnd = 0.00025;
      const coolRatio = Math.pow(tEnd / tStart, 1 / Math.max(1, perRestart));
      let temp = tStart;

      for (let step = 0; step < perRestart; step++) {
        if ((step & 255) === 0) {
          if (callbacks.shouldAbort?.()) break;
          emitProgress('annealing', `수학적 트리 탐색 ${r + 1}/${restarts}라운드 (${evaluatedCount.toLocaleString()}개 계산 완료)`);
        }

        const roll = rng();
        removedStack.length = 0;
        addedStack.length = 0;
        let moveValid = false;

        if (roll < 0.30) {
          // Move 1: 1-for-1 Leaf <-> Frontier Swap (fastest ~2µs exact step)
          const lCnt = collectRemovableLeaves(curState);
          if (lCnt > 0) {
            // Bias slightly toward removing low-value leaves
            let remU = leafBuf[Math.floor(rng() * lCnt)];
            if (lCnt > 1 && rng() < 0.65) {
              const altU = leafBuf[Math.floor(rng() * lCnt)];
              if (nodeScore[altU] < nodeScore[remU]) remU = altU;
            }
            const prevCh = removeIncNode(curState, model, remU, isBaseEditable);
            removedStack.push([remU, prevCh]);

            const fCnt = collectFrontier(curState);
            if (fCnt > 0) {
              // Tournament selection (k=3) biased toward high marginal value frontier nodes
              let addU = frontBuf[Math.floor(rng() * fCnt)];
              for (let t = 0; t < 2; t++) {
                const cand = frontBuf[Math.floor(rng() * fCnt)];
                if (nodeScore[cand] > nodeScore[addU]) addU = cand;
              }
              if (addU !== remU) {
                const ch = model.isTravelAttr[addU] === 1 ? Math.floor(rng() * 3) : -1;
                addIncNode(curState, model, addU, ch, isBaseEditable);
                addedStack.push(addU);
                moveValid = true;
              }
            }
          }
        } else if (roll < 0.60) {
          // Move 2: Peel a 1..5 node twig and regrow 1..5 connected frontier nodes
          const k = 2 + Math.floor(rng() * 4);
          let peeled = 0;
          for (let p = 0; p < k; p++) {
            const lCnt = collectRemovableLeaves(curState);
            if (lCnt === 0) break;
            let remU = leafBuf[Math.floor(rng() * lCnt)];
            if (lCnt > 1 && rng() < 0.7) {
              const alt = leafBuf[Math.floor(rng() * lCnt)];
              if (nodeScore[alt] < nodeScore[remU]) remU = alt;
            }
            const prevCh = removeIncNode(curState, model, remU, isBaseEditable);
            removedStack.push([remU, prevCh]);
            peeled++;
          }
          if (peeled > 0) {
            let grown = 0;
            while (grown < peeled && curState.points < targetPoints) {
              const fCnt = collectFrontier(curState);
              if (fCnt === 0) break;
              let addU = frontBuf[Math.floor(rng() * fCnt)];
              for (let t = 0; t < 2; t++) {
                const cand = frontBuf[Math.floor(rng() * fCnt)];
                if (nodeScore[cand] > nodeScore[addU]) addU = cand;
              }
              const ch = model.isTravelAttr[addU] === 1 ? defaultAttr : -1;
              addIncNode(curState, model, addU, ch, isBaseEditable);
              addedStack.push(addU);
              grown++;
            }
            moveValid = grown > 0;
          }
        } else if (roll < 0.84 && topAnchorPool.length > 0) {
          // Move 3: Macro Cluster Jump — peel a twig (up to 7 pts) and Steiner-connect a high-value Notable!
          const targetU = topAnchorPool[Math.floor(rng() * topAnchorPool.length)];
          if (curState.inTree[targetU] === 0 && allowed[targetU] === 1 && !violatesExclusive(targetU, curState.inTree, exInfo)) {
            const path = findShortestPathFromTree(curState, targetU, Math.min(8, Math.max(2, targetPoints - 1)));
            if (path && path.length > 0) {
              const needFree = Math.max(0, curState.points + path.length - targetPoints);
              let okFree = true;
              const pathSet = new Set(path);
              for (let p = 0; p < needFree; p++) {
                const lCnt = collectRemovableLeaves(curState);
                // Avoid removing the exact anchor node that `path[0]` connects to if it's the only connection
                let pickIdx = -1;
                let worstSc = Infinity;
                for (let li = 0; li < lCnt; li++) {
                  const cand = leafBuf[li];
                  if (pathSet.has(cand)) continue;
                  // Ensure cand is not the sole neighbor of path[0]
                  let touchesP0 = false;
                  for (let e = model.aOff[cand], end = model.aOff[cand + 1]; e < end; e++) {
                    if (model.aTgt[e] === path[0]) { touchesP0 = true; break; }
                  }
                  if (touchesP0) continue;
                  const s = nodeScore[cand] + rng() * 0.015;
                  if (s < worstSc) { worstSc = s; pickIdx = cand; }
                }
                if (pickIdx < 0) { okFree = false; break; }
                const prevCh = removeIncNode(curState, model, pickIdx, isBaseEditable);
                removedStack.push([pickIdx, prevCh]);
              }
              if (okFree) {
                for (let p = 0; p < path.length; p++) {
                  const nu = path[p];
                  if (curState.inTree[nu] === 0) {
                    const ch = model.isTravelAttr[nu] === 1 ? defaultAttr : -1;
                    addIncNode(curState, model, nu, ch, isBaseEditable);
                    addedStack.push(nu);
                  }
                }
                moveValid = addedStack.length > 0;
              }
            }
          }
        } else if (roll < 0.93) {
          // Move 4: Equal-Length Degree-2 Highway Swap (u connects a & b -> replace with common neighbor v)
          const start = model.classStartIdx;
          const deg2: number[] = [];
          for (let u = 0; u < N; u++) {
            if (curState.inTree[u] === 1 && u !== start && curState.deg[u] === 2 && locked[u] === 0) {
              if (isBaseEditable[u] === 1 && curState.respecUsed >= effectiveMaxRespec) continue;
              deg2.push(u);
            }
          }
          if (deg2.length > 0) {
            const u = deg2[Math.floor(rng() * deg2.length)];
            let a = -1, b = -1;
            for (let e = model.aOff[u], end = model.aOff[u + 1]; e < end; e++) {
              const nb = model.aTgt[e];
              if (curState.inTree[nb] === 1) {
                if (a < 0) a = nb; else { b = nb; break; }
              }
            }
            if (a >= 0 && b >= 0) {
              // Find unallocated common neighbor v of a and b
              let altV = -1;
              for (let ea = model.aOff[a], enda = model.aOff[a + 1]; ea < enda; ea++) {
                const cand = model.aTgt[ea];
                if (cand === u || curState.inTree[cand] === 1 || allowed[cand] === 0) continue;
                if (violatesExclusive(cand, curState.inTree, exInfo)) continue;
                for (let eb = model.aOff[b], endb = model.aOff[b + 1]; eb < endb; eb++) {
                  if (model.aTgt[eb] === cand) { altV = cand; break; }
                }
                if (altV >= 0) break;
              }
              if (altV >= 0) {
                const prevCh = removeIncNode(curState, model, u, isBaseEditable);
                removedStack.push([u, prevCh]);
                const ch = model.isTravelAttr[altV] === 1 ? defaultAttr : -1;
                addIncNode(curState, model, altV, ch, isBaseEditable);
                addedStack.push(altV);
                moveValid = verifyIncConnected(curState, model, bfsQ, bfsSeen, ++bfsEpoch);
              }
            }
          }
        } else {
          // Move 5: Travel +5 Attribute Flip
          const start = model.classStartIdx;
          const attrNodes: number[] = [];
          for (let u = 0; u < N; u++) {
            if (curState.inTree[u] === 1 && u !== start && model.isTravelAttr[u] === 1) attrNodes.push(u);
          }
          if (attrNodes.length > 0) {
            const u = attrNodes[Math.floor(rng() * attrNodes.length)];
            const orig = curState.attrChoice[u];
            const nextCh = (orig + 1 + Math.floor(rng() * 2)) % 3;
            if (orig >= 0) curState.logBuf[orig] -= 5 * model.smMult;
            curState.logBuf[nextCh] += 5 * model.smMult;
            curState.attrChoice[u] = nextCh;

            model.evaluateLogBuf(curState.logBuf, scratchMetrics);
            const nextScore = scoreMetrics(scratchMetrics, baseM, runObj, floors, curState.respecUsed, model.hasActiveSkill);
            const objScore = runObj === request.objective
              ? nextScore
              : scoreMetrics(scratchMetrics, baseM, request.objective, floors, curState.respecUsed, model.hasActiveSkill);
            recordEval(objScore, scratchMetrics);
            considerForArchive(curState, scratchMetrics, objScore);

            const delta = nextScore - curScore;
            if (delta >= 0 || Math.exp(delta / Math.max(1e-6, temp)) > rng()) {
              curScore = nextScore;
            } else {
              curState.logBuf[nextCh] -= 5 * model.smMult;
              if (orig >= 0) curState.logBuf[orig] += 5 * model.smMult;
              curState.attrChoice[u] = orig;
            }
            temp *= coolRatio;
            continue;
          }
        }

        // If macro/highway move found no valid candidate, fall back to a fast 1-for-1 frontier swap
        // so every budget iteration performs a real connected-tree evaluation.
        if (!moveValid && removedStack.length === 0 && addedStack.length === 0) {
          const lCnt = collectRemovableLeaves(curState);
          if (lCnt > 0) {
            const remU = leafBuf[Math.floor(rng() * lCnt)];
            const prevCh = removeIncNode(curState, model, remU, isBaseEditable);
            removedStack.push([remU, prevCh]);
            const fCnt = collectFrontier(curState);
            if (fCnt > 0) {
              let addU = frontBuf[Math.floor(rng() * fCnt)];
              if (fCnt > 1) {
                const cand = frontBuf[Math.floor(rng() * fCnt)];
                if (nodeScore[cand] > nodeScore[addU]) addU = cand;
              }
              if (addU !== remU) {
                const ch = model.isTravelAttr[addU] === 1 ? Math.floor(rng() * 3) : -1;
                addIncNode(curState, model, addU, ch, isBaseEditable);
                addedStack.push(addU);
                moveValid = true;
              }
            }
          }
        }

        if (moveValid && curState.respecUsed <= effectiveMaxRespec && curState.points <= targetPoints) {
          model.evaluateLogBuf(curState.logBuf, scratchMetrics);
          const nextScore = scoreMetrics(scratchMetrics, baseM, runObj, floors, curState.respecUsed, model.hasActiveSkill);
          const objScore = runObj === request.objective
            ? nextScore
            : scoreMetrics(scratchMetrics, baseM, request.objective, floors, curState.respecUsed, model.hasActiveSkill);
          recordEval(objScore, scratchMetrics);
          considerForArchive(curState, scratchMetrics, objScore);

          const delta = nextScore - curScore;
          if (delta >= 0 || Math.exp(delta / Math.max(1e-6, temp)) > rng()) {
            curScore = nextScore;
          } else {
            // Exact O(k) rollback
            for (let i = addedStack.length - 1; i >= 0; i--) {
              removeIncNode(curState, model, addedStack[i], isBaseEditable);
            }
            for (let i = removedStack.length - 1; i >= 0; i--) {
              addIncNode(curState, model, removedStack[i][0], removedStack[i][1], isBaseEditable);
            }
          }
        } else if (addedStack.length > 0 || removedStack.length > 0) {
          for (let i = addedStack.length - 1; i >= 0; i--) {
            removeIncNode(curState, model, addedStack[i], isBaseEditable);
          }
          for (let i = removedStack.length - 1; i >= 0; i--) {
            addIncNode(curState, model, removedStack[i][0], removedStack[i][1], isBaseEditable);
          }
        }

        temp *= coolRatio;
      }
    }
  }

  // =========================================================================
  // STAGE 4: Deterministic 1-Opt Polish + Full Engine & Validation Audit
  // =========================================================================
  emitProgress('polishing', '최종 후보 1-opt 정밀 다듬기 및 전체 검증 중...');

  const polishSnapshot = (snap: TreeSnapshot, roleObj: PassiveOptObjective, respecLimit: number): TreeSnapshot => {
    const chMap = new Int8Array(N).fill(-1);
    for (let i = 0; i < snap.nodes.length; i++) chMap[snap.nodes[i]] = snap.attrChoices[i];
    const st = createIncStateFromNodes(model, snap.nodes, chMap, isBaseEditable, baseEditableCount, defaultAttr);
    let curSc = optimizeTravelAttributes(st, model, roleObj, floors, scratchMetrics);

    if (respecLimit > 0) {
      for (let pass = 0; pass < 3; pass++) {
        let bestRem = -1;
        let bestAdd = -1;
        let bestCh = -1;
        let bestSc = curSc;

        // Collect removable leaves & top frontier candidates
        const leaves: number[] = [];
        for (let u = 0; u < N; u++) {
          if (st.inTree[u] === 1 && u !== model.classStartIdx && st.deg[u] === 1 && locked[u] === 0) {
            if (isBaseEditable[u] === 1 && st.respecUsed >= respecLimit) continue;
            leaves.push(u);
          }
        }
        const frontier: number[] = [];
        const fSeen = new Uint8Array(N);
        for (let u = 0; u < N; u++) {
          if (st.inTree[u] === 0) continue;
          for (let e = model.aOff[u], end = model.aOff[u + 1]; e < end; e++) {
            const v = model.aTgt[e];
            if (st.inTree[v] === 1 || allowed[v] === 0 || fSeen[v] === 1) continue;
            if (violatesExclusive(v, st.inTree, exInfo)) continue;
            fSeen[v] = 1;
            frontier.push(v);
          }
        }
        frontier.sort((a, b) => nodeScore[b] - nodeScore[a]);
        const topFrontier = frontier.slice(0, 28);

        for (let li = 0; li < leaves.length; li++) {
          const remU = leaves[li];
          const prevCh = removeIncNode(st, model, remU, isBaseEditable);
          for (let fi = 0; fi < topFrontier.length; fi++) {
            const addU = topFrontier[fi];
            if (addU === remU) continue;
            // Ensure addU still has at least one neighbor in st.inTree after removing remU
            let adjOk = false;
            for (let e = model.aOff[addU], end = model.aOff[addU + 1]; e < end; e++) {
              if (st.inTree[model.aTgt[e]] === 1) { adjOk = true; break; }
            }
            if (!adjOk) continue;
            const ch = model.isTravelAttr[addU] === 1 ? defaultAttr : -1;
            addIncNode(st, model, addU, ch, isBaseEditable);
            model.evaluateLogBuf(st.logBuf, scratchMetrics);
            const sc = scoreMetrics(scratchMetrics, baseM, roleObj, floors, st.respecUsed, model.hasActiveSkill);
            recordEval(sc, scratchMetrics);
            if (sc > bestSc + 1e-6) {
              bestSc = sc;
              bestRem = remU;
              bestAdd = addU;
              bestCh = ch;
            }
            removeIncNode(st, model, addU, isBaseEditable);
          }
          addIncNode(st, model, remU, prevCh, isBaseEditable);
        }

        if (bestRem >= 0 && bestAdd >= 0) {
          removeIncNode(st, model, bestRem, isBaseEditable);
          addIncNode(st, model, bestAdd, bestCh, isBaseEditable);
          curSc = optimizeTravelAttributes(st, model, roleObj, floors, scratchMetrics);
        } else {
          break;
        }
      }
    }

    model.evaluateLogBuf(st.logBuf, scratchMetrics);
    return captureSnapshot(st, model, scratchMetrics, curSc, floors);
  };

  const roleConfigs: Array<{ role: PassiveOptCandidateRole; labelKo: string; obj: PassiveOptObjective; cap: number }> = [
    { role: 'recommended', labelKo: '추천 최적안', obj: request.objective, cap: effectiveMaxRespec },
    { role: 'max_dps', labelKo: '극딜 우선안', obj: 'dps', cap: effectiveMaxRespec },
    { role: 'max_ehp', labelKo: '생존 우선안', obj: 'ehp', cap: effectiveMaxRespec },
    { role: 'minimal_respec', labelKo: '최소 리스펙안', obj: request.objective, cap: minRespecCap },
  ];

  const baseMainSet = new Set<string>();
  for (let i = 0; i < baseEditableCount; i++) baseMainSet.add(model.i2id[model.baseEditableMainIndices[i]]);

  const candidates: PassiveOptCandidate[] = [];
  const seenSignatures = new Set<string>();

  emitProgress('verifying', '선택 후보 PoE 2 전체 엔진 정밀 검증 중...');

  for (const cfg of roleConfigs) {
    const rawSnap = archive[cfg.role];
    if (!rawSnap) continue;
    const polished = polishSnapshot(rawSnap, cfg.obj, cfg.cap);
    const sig = [...polished.nodes].sort((a, b) => a - b).join(',');
    if (seenSignatures.has(sig) && cfg.role !== 'recommended') continue;

    const nextState = buildStateFromSnapshot(baseState, model, polished, preservedNonMainIds);
    const issues = validatePassiveAllocations(resolvedTree, nextState).filter((i) => i.code !== 'ordinary_budget');
    if (issues.length > 0) continue; // Never emit a disconnected or invalid passive tree!

    seenSignatures.add(sig);

    // Full calculatePob2Build verification on exact materialized state
    const afterReport = calculatePob2Build(resolvedTree, bundle.gems, bundle.socketables, nextState);
    // Re-evaluate fast model metrics for consistent offenseScore (works seamlessly on both 1.0 & 0.5)
    const chMap = new Int8Array(N).fill(-1);
    for (let i = 0; i < polished.nodes.length; i++) chMap[polished.nodes[i]] = polished.attrChoices[i];
    const finalInc = createIncStateFromNodes(model, polished.nodes, chMap, isBaseEditable, baseEditableCount, defaultAttr);
    model.evaluateLogBuf(finalInc.logBuf, scratchMetrics);

    // Merge exact full-report defense/attribute numbers with consistent DPS & gain%
    const useExactReportDps = !model.calibratedToPob2 && model.baseReport.effectiveDps > 0 && afterReport.effectiveDps > 0;
    const mergedMetrics: PassiveOptMetricsSnapshot = {
      ...snapshotMetrics(scratchMetrics),
      effectiveDps: useExactReportDps ? afterReport.effectiveDps : scratchMetrics.effectiveDps,
      overallEhp: afterReport.overallEhp,
      totalLife: afterReport.totalLife,
      totalEs: afterReport.totalEs,
      totalArmour: afterReport.totalArmour,
      totalEvasion: afterReport.totalEvasion,
      physMaxHit: afterReport.physMaxHit,
      eleMaxHit: afterReport.eleMaxHit,
      chaosMaxHit: afterReport.chaosMaxHit,
      minMaxHit: Math.min(afterReport.physMaxHit, afterReport.eleMaxHit, afterReport.chaosMaxHit),
      eleResPct: afterReport.eleResPct,
      fireResPct: afterReport.fireResPct,
      coldResPct: afterReport.coldResPct,
      lightningResPct: afterReport.lightningResPct,
      chaosResPct: afterReport.chaosResPct,
      str: afterReport.str,
      dex: afterReport.dex,
      int: afterReport.int,
      totalSpirit: afterReport.totalSpirit,
      moveSpeedPct: Math.round((afterReport.effectiveMoveSpeedMod - 1) * 100),
    };

    const nextMainSet = new Set<string>();
    for (let i = 0; i < polished.nodes.length; i++) nextMainSet.add(model.i2id[polished.nodes[i]]);
    const addedNodeIds = [...nextMainSet].filter((id) => !baseMainSet.has(id));
    const removedNodeIds = [...baseMainSet].filter((id) => !nextMainSet.has(id));

    const addedNotables = addedNodeIds
      .map((id) => resolvedTree.nodes[id])
      .filter((nd): nd is Pob2TreeNode => Boolean(nd && (nd.kind === 'notable' || nd.kind === 'keystone' || nd.kind === 'jewel')))
      .map(describeNotable);
    const removedNotables = removedNodeIds
      .map((id) => resolvedTree.nodes[id])
      .filter((nd): nd is Pob2TreeNode => Boolean(nd && (nd.kind === 'notable' || nd.kind === 'keystone' || nd.kind === 'jewel')))
      .map(describeNotable);

    const dpsGainPct = useExactReportDps
      ? pctGain(afterReport.effectiveDps, model.baseReport.effectiveDps)
      : pctGain(mergedMetrics.offenseScore, baseSnapMetrics.offenseScore);
    const ehpGainPct = pctGain(mergedMetrics.overallEhp, baseSnapMetrics.overallEhp);
    const minMaxHitGainPct = pctGain(mergedMetrics.minMaxHit, baseSnapMetrics.minMaxHit);
    const lifeDelta = mergedMetrics.totalLife - baseSnapMetrics.totalLife;
    const esDelta = mergedMetrics.totalEs - baseSnapMetrics.totalEs;

    const guardrailNotesKo: string[] = [];
    if (preserveAttrReqs) {
      if (mergedMetrics.str < floors.minStr) guardrailNotesKo.push(`힘 부족 (${mergedMetrics.str}/${floors.minStr})`);
      if (mergedMetrics.dex < floors.minDex) guardrailNotesKo.push(`민첩 부족 (${mergedMetrics.dex}/${floors.minDex})`);
      if (mergedMetrics.int < floors.minInt) guardrailNotesKo.push(`지능 부족 (${mergedMetrics.int}/${floors.minInt})`);
    }
    if (preserveEleRes) {
      if (mergedMetrics.fireResPct < floors.minFire) guardrailNotesKo.push(`화염 저항 하락 (${mergedMetrics.fireResPct}%)`);
      if (mergedMetrics.coldResPct < floors.minCold) guardrailNotesKo.push(`냉기 저항 하락 (${mergedMetrics.coldResPct}%)`);
      if (mergedMetrics.lightningResPct < floors.minLight) guardrailNotesKo.push(`번개 저항 하락 (${mergedMetrics.lightningResPct}%)`);
    }
    const guardrailsPassed = guardrailNotesKo.length === 0;

    const summaryTagKo =
      cfg.role === 'recommended'
        ? `화력 ${dpsGainPct >= 0 ? '+' : ''}${dpsGainPct}% · 생존 ${ehpGainPct >= 0 ? '+' : ''}${ehpGainPct}%`
        : cfg.role === 'max_dps'
          ? `최대 화력 ${dpsGainPct >= 0 ? '+' : ''}${dpsGainPct}%`
          : cfg.role === 'max_ehp'
            ? `최대 생존 ${ehpGainPct >= 0 ? '+' : ''}${ehpGainPct}%`
            : `리스펙 ${removedNodeIds.length}P 최소화`;

    candidates.push({
      id: `opt-${cfg.role}`,
      role: cfg.role,
      roleLabelKo: cfg.labelKo,
      summaryTagKo,
      nextState,
      afterReport,
      metrics: mergedMetrics,
      dpsGainPct,
      ehpGainPct,
      minMaxHitGainPct,
      lifeDelta,
      esDelta,
      respecCount: removedNodeIds.length,
      addedCount: addedNodeIds.length,
      removedCount: removedNodeIds.length,
      addedNodeIds,
      removedNodeIds,
      addedNotables,
      removedNotables,
      attrDelta: {
        str: mergedMetrics.str - baseSnapMetrics.str,
        dex: mergedMetrics.dex - baseSnapMetrics.dex,
        int: mergedMetrics.int - baseSnapMetrics.int,
      },
      guardrailsPassed,
      guardrailNotesKo,
      highlightsKo: buildHighlightsKo(
        dpsGainPct,
        ehpGainPct,
        lifeDelta,
        esDelta,
        removedNodeIds.length,
        addedNodeIds.length,
        addedNotables,
        guardrailsPassed,
      ),
      score: polished.score,
    });
  }

  // Fallback if all candidates were filtered (should never happen since base is always valid)
  if (candidates.length === 0) {
    candidates.push({
      id: 'opt-recommended',
      role: 'recommended',
      roleLabelKo: '현재 트리 유지',
      summaryTagKo: '변경 없음',
      nextState: baseState,
      afterReport: model.baseReport,
      metrics: baseSnapMetrics,
      dpsGainPct: 0,
      ehpGainPct: 0,
      minMaxHitGainPct: 0,
      lifeDelta: 0,
      esDelta: 0,
      respecCount: 0,
      addedCount: 0,
      removedCount: 0,
      addedNodeIds: [],
      removedNodeIds: [],
      addedNotables: [],
      removedNotables: [],
      attrDelta: { str: 0, dex: 0, int: 0 },
      guardrailsPassed: true,
      guardrailNotesKo: [],
      highlightsKo: ['현재 패시브 트리가 주어진 조건에서 이미 최적 상태입니다.'],
      score: baseEvalScore,
    });
  }

  // Final convergence point
  convergence.push({
    evalCount: evaluatedCount,
    bestScore: Math.round(globalBestScore * 10000) / 10000,
    bestDpsGainPct: globalBestDpsPct,
    bestEhpGainPct: globalBestEhpPct,
  });

  const elapsedMs = Math.round(performance.now() - startedAt);
  emitProgress('verifying', `최적화 완료 (${evaluatedCount.toLocaleString()}개 트리 · ${(elapsedMs / 1000).toFixed(2)}초)`);

  const resolvedBaseMetrics: PassiveOptMetricsSnapshot =
    !model.calibratedToPob2 && model.baseReport.effectiveDps > 0
      ? { ...baseSnapMetrics, effectiveDps: model.baseReport.effectiveDps }
      : baseSnapMetrics;

  return {
    request,
    baseMetrics: resolvedBaseMetrics,
    baseReport: model.baseReport,
    candidates,
    recommendedId: candidates[0].id,
    sensitivities,
    convergence,
    evaluatedTrees: evaluatedCount,
    elapsedMs,
    calibratedToPob2: model.calibratedToPob2,
    skillNameKo: model.skillNameKo,
    hasActiveSkill: model.hasActiveSkill,
    warningsKo,
  };
}
