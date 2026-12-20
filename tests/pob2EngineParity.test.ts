import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import {
  COMBAT_CONDITIONS,
  DEFAULT_BUILD_CONFIG,
  defaultCombatConditions,
  isStatLineActive,
} from '../src/engine/buildConfigEngine';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import {
  hitTestSpatial,
  prepareTreeRenderCache,
  renderTreeFrame,
} from '../src/engine/passiveTreeRender';
import {
  buildInitialAllocatedNodesForClass,
  calculatePob2Build,
  computeFullTreeNodeHeatmap,
  computeOptimalSupportLinks,
  computeTopNodePower,
  executePob2BuildWithTrace,
  findShortestPassivePath,
  resolveEffectiveAllocatedNodeIds,
} from '../src/engine/pob2Engine';
import type {
  Pob2BuildState,
  Pob2GemsData,
  Pob2SocketablesData,
  Pob2TreeData,
  Pob2TreeNode,
} from '../src/types/pob2';

const DATA_DIR = path.resolve(__dirname, '../public/data');
const tree: Pob2TreeData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8'));
const gems: Pob2GemsData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8'));
const socketables: Pob2SocketablesData = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8'),
);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildFixtures(): Array<{ id: string; state: Pob2BuildState }> {
  const starterBase = createInitialPob2State();
  const starterInit = buildInitialAllocatedNodesForClass(tree, starterBase.classId, starterBase.ascendancyId);
  const starterState: Pob2BuildState = {
    ...starterBase,
    allocatedNodeIds: starterInit.allocatedNodeIds,
    socketedJewels: starterInit.defaultJewelSocketId
      ? { [starterInit.defaultJewelSocketId]: 'jewel-timelost-large' }
      : {},
  };
  return [
    { id: 'starter', state: starterState },
    ...BUILD_PRESETS.map((p) => ({
      id: p.id,
      state: resolveBuildPreset(tree, p).state,
    })),
  ];
}

const fixtures = buildFixtures();
const allNodes = Object.values(tree.nodes);
const mainNodes = allNodes.filter((n) => !n.asc);
const mainNodeIds = mainNodes.map((n) => n.id);
const notableIds = mainNodes.filter((n) => n.kind === 'notable').map((n) => n.id);
const keystoneIds = mainNodes.filter((n) => n.kind === 'keystone').map((n) => n.id);
const socketIds = mainNodes.filter((n) => n.kind === 'jewel').map((n) => n.id);
const activeSkillIds = gems.activeSkills.map((s) => s.id);
const supportIds = gems.supportGems.map((s) => s.id);
const runeIds = socketables.socketables.map((s) => s.id);
const jewelIds = socketables.jewels.map((j) => j.id);

describe('PoB2 engine consistency, support optimization, and spatial hit-testing', () => {
  it('1,000 randomized builds across all presets produce exact, finite, trace-consistent results', () => {
    const rng = mulberry32(20261209);
    const pick = <T,>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];
    const customPool = [
      '25% increased Damage',
      '15% more Damage',
      '+80 to maximum Life',
      '30% increased maximum Energy Shield',
      '+25% to Fire Resistance',
      '15% increased Attack Speed',
      '12% increased Cast Speed',
      '40% increased Critical Hit Chance',
      '20% increased Armour',
      'Adds 10 to 30 Physical Damage',
    ];

    for (let i = 0; i < 1000; i++) {
      const base = fixtures[i % fixtures.length];
      const state: Pob2BuildState = JSON.parse(JSON.stringify(base.state));

      if (rng() < 0.7) state.level = 1 + Math.floor(rng() * 100);
      const allocSet = new Set(state.allocatedNodeIds);
      const extraCount = Math.floor(rng() * 16);
      for (let k = 0; k < extraCount; k++) {
        const r = rng();
        if (r < 0.25) allocSet.add(pick(keystoneIds));
        else if (r < 0.65) allocSet.add(pick(notableIds));
        else allocSet.add(pick(mainNodeIds));
      }
      if (rng() < 0.3 && allocSet.size > 10) {
        const arr = [...allocSet];
        for (let k = 0; k < 4; k++) allocSet.delete(pick(arr));
      }
      state.allocatedNodeIds = [...allocSet];

      if (state.skills.length > 0) {
        const active = state.skills.find((s) => s.id === state.activeSkillSetupId) ?? state.skills[0];
        if (rng() < 0.5) active.activeSkillId = pick(activeSkillIds);
        if (rng() < 0.6) {
          const sc = Math.floor(rng() * 6);
          active.supportIds = Array.from({ length: sc }, () => pick(supportIds));
        }
        if (rng() < 0.4) active.gemLevel = 1 + Math.floor(rng() * 20);
        if (rng() < 0.3) active.quality = Math.floor(rng() * 21);
      }

      if (rng() < 0.4) state.anointedNodeId = pick(notableIds);
      else if (rng() < 0.2) state.anointedNodeId = null;

      if (rng() < 0.35 && jewelIds.length > 0) {
        const sid = pick(socketIds);
        state.socketedJewels = { ...state.socketedJewels, [sid]: pick(jewelIds) };
        if (rng() < 0.6) {
          allocSet.add(sid);
          state.allocatedNodeIds = [...allocSet];
        }
      }

      if (rng() < 0.4 && state.gear.weapon) {
        const w = state.gear.weapon;
        w.physMin = 10 + Math.floor(rng() * 250);
        w.physMax = w.physMin + 20 + Math.floor(rng() * 350);
        w.eleMin = Math.floor(rng() * 100);
        w.eleMax = w.eleMin + Math.floor(rng() * 250);
        w.weaponCritPct = 5 + Math.floor(rng() * 10);
        w.attacksPerSec = 1 + Math.round(rng() * 100) / 100;
        if (rng() < 0.5 && w.maxSockets > 0) w.socketedIds = [pick(runeIds)];
      }
      if (rng() < 0.4 && state.gear.body_armour) {
        const b = state.gear.body_armour;
        b.armour = Math.floor(rng() * 2500);
        b.evasion = Math.floor(rng() * 2500);
        b.energyShield = Math.floor(rng() * 1200);
        if (rng() < 0.5 && b.maxSockets > 0) b.socketedIds = [pick(runeIds)];
      }

      if (rng() < 0.5) {
        const conds: Record<string, boolean> = {};
        for (const c of COMBAT_CONDITIONS) conds[c.id] = rng() < 0.45;
        state.config = {
          resistPenaltyActs: rng() < 0.5 ? null : Math.floor(rng() * 7),
          quest: {
            spirit: pick([0, 30, 60, 100]),
            life: pick([0, 20, 40, 100]),
            fireResPct: pick([0, 10, 20]),
            coldResPct: pick([0, 10, 20]),
            lightningResPct: pick([0, 10, 20]),
          },
          conditions: rng() < 0.8 ? conds : null,
          customModLines: rng() < 0.5 ? [pick(customPool), pick(customPool)] : [],
          enemyDamageTakenIncPct: pick([0, 15, 30, 50]),
          enemyHitDamage: pick([1500, 3500, 8000, 15000]),
        };
      } else {
        state.config = undefined;
      }

      const rep = calculatePob2Build(tree, gems, socketables, state);
      expect(Number.isFinite(rep.effectiveDps), `case #${i} effectiveDps`).toBe(true);
      expect(Number.isFinite(rep.overallEhp), `case #${i} overallEhp`).toBe(true);
      expect(Number.isFinite(rep.totalLife), `case #${i} totalLife`).toBe(true);
      expect(Number.isFinite(rep.totalEs), `case #${i} totalEs`).toBe(true);
      expect(Number.isFinite(rep.totalArmour), `case #${i} totalArmour`).toBe(true);
      expect(Number.isFinite(rep.totalEvasion), `case #${i} totalEvasion`).toBe(true);

      // Cross-check scalar outputs against executePob2BuildWithTrace every 25th build
      if (i % 25 === 0) {
        const traced = executePob2BuildWithTrace(tree, gems, socketables, state).report;
        expect(traced.effectiveDps).toBe(rep.effectiveDps);
        expect(traced.overallEhp).toBe(rep.overallEhp);
        expect(traced.totalLife).toBe(rep.totalLife);
        expect(traced.totalEs).toBe(rep.totalEs);
        expect(traced.totalArmour).toBe(rep.totalArmour);
        expect(traced.totalEvasion).toBe(rep.totalEvasion);
        expect(traced.eleResPct).toBe(rep.eleResPct);
        expect(traced.chaosResPct).toBe(rep.chaosResPct);
        expect(traced.str).toBe(rep.str);
        expect(traced.dex).toBe(rep.dex);
        expect(traced.int).toBe(rep.int);
        expect(traced.conditionalLinesSkipped).toBe(rep.conditionalLinesSkipped);
      }
    }
  });

  it('keeps defence-only gains out of DPS rankings even without a damaging skill', () => {
    const state = { ...createInitialPob2State(), skills: [], activeSkillSetupId: '' };
    expect(computeTopNodePower(tree, gems, socketables, state, 5, 'ehp').length).toBeGreaterThan(0);
    expect(computeTopNodePower(tree, gems, socketables, state, 5, 'dps')).toEqual([]);
    const heatmap = computeFullTreeNodeHeatmap(tree, gems, socketables, state, 'dps');
    expect(heatmap.topNodes).toEqual([]);
    expect(heatmap.evaluatedNodeCount).toBeGreaterThan(4000);
  });

  it('evaluates full reachable tree in heatmap and computeTopNodePower matching calculatePob2Build', () => {
    for (const fix of fixtures) {
      for (const useCond of [false, true]) {
        const st: Pob2BuildState = JSON.parse(JSON.stringify(fix.state));
        if (useCond) {
          st.config = {
            ...DEFAULT_BUILD_CONFIG,
            conditions: {
              ...defaultCombatConditions(),
              shapeshifted: true,
              blockedRecently: true,
              moving: true,
            },
          };
        }
        const base = calculatePob2Build(tree, gems, socketables, st);
        const hm = computeFullTreeNodeHeatmap(tree, gems, socketables, st, 'dps', 10);
        const topOnly = computeTopNodePower(tree, gems, socketables, st, 10, 'dps');


        expect(hm.topNodes).toEqual(topOnly);

        const cls = tree.classes.find((c) => c.id === st.classId) ?? tree.classes[0];
        const asc = cls.ascendancies.find((a) => a.id === st.ascendancyId);
        const allocSet = new Set(resolveEffectiveAllocatedNodeIds(st));

        // Sample top 10, keystones, and evenly spaced nodes including >10-hop nodes
        const evalIds = [...hm.idToIdx.keys()].filter((nid) => hm.getNode(nid) !== null);
        // Count actual reachable skills independently of the engine's dense graph.
        const reachable = new Set(allocSet);
        for (const id of reachable) {
          const node = tree.nodes[id];
          for (const neighbor of node.adj) {
            const next = tree.nodes[neighbor];
            if (next.isOnlyImage || next.asc !== node.asc || next.kind === 'start') continue;
            reachable.add(neighbor);
          }
        }
        const expectedIds = [...reachable].filter(id => !allocSet.has(id));
        expect(hm.evaluatedNodeCount).toBe(expectedIds.length);
        expect(new Set(evalIds)).toEqual(new Set(expectedIds));
        const sample = new Set<string>([
          ...hm.topNodes.map((t) => t.nodeId),
          ...keystoneIds.filter((k) => hm.getNode(k) !== null).slice(0, 6),
          ...evalIds.filter((_, idx) => idx % Math.max(1, Math.floor(evalIds.length / 25)) === 0),
        ]);

        let sawDistant = false;
        for (const nid of sample) {
          const entry = hm.getNode(nid)!;
          if (entry.pathLen > 10) sawDistant = true;
          const hmPath = hm.getShortestPath(nid);
          const refPath = findShortestPassivePath(tree, allocSet, nid, cls.startNodeId, asc?.startNodeId ?? null);
          expect(hmPath.length).toBe(refPath.length);
          expect(entry.pathLen).toBe(refPath.length);

          const exact = calculatePob2Build(tree, gems, socketables, {
            ...st,
            allocatedNodeIds: [...st.allocatedNodeIds, ...hmPath],
          });
          const expDps =
            base.effectiveDps > 0
              ? Math.round(((exact.effectiveDps - base.effectiveDps) / base.effectiveDps) * 1000) / 10
              : 0;
          const expEhp =
            base.overallEhp > 0
              ? Math.round(((exact.overallEhp - base.overallEhp) / base.overallEhp) * 1000) / 10
              : 0;
          const expLife =
            base.totalLife > 0
              ? Math.round(((exact.totalLife - base.totalLife) / base.totalLife) * 1000) / 10
              : 0;
          const expEs =
            base.totalEs > 0
              ? Math.round(((exact.totalEs - base.totalEs) / base.totalEs) * 1000) / 10
              : 0;

          expect(entry.dpsGainPct, `${fix.id}(cond=${useCond}) node ${nid} dps`).toBe(expDps);
          expect(entry.ehpGainPct, `${fix.id}(cond=${useCond}) node ${nid} ehp`).toBe(expEhp);
          expect(entry.lifeGainPct, `${fix.id}(cond=${useCond}) node ${nid} life`).toBe(expLife);
          expect(entry.esGainPct, `${fix.id}(cond=${useCond}) node ${nid} es`).toBe(expEs);
        }
        expect(sawDistant).toBe(true);
      }
    }
  });

  it('computeOptimalSupportLinks matches calculatePob2Build exactly and achieves brute-force global optimum', () => {
    // Verify 2L..6L steps against calculatePob2Build
    for (const fix of fixtures) {
      const opt = computeOptimalSupportLinks(tree, gems, socketables, fix.state);
      expect(opt.steps.length).toBe(5);
      let prevDps = opt.baseUnlinkedDps;
      for (const step of opt.steps) {
        expect(step.dps).toBeGreaterThanOrEqual(prevDps);
        prevDps = step.dps;
        const st: Pob2BuildState = JSON.parse(JSON.stringify(fix.state));
        const active = st.skills.find((s) => s.id === st.activeSkillSetupId) ?? st.skills[0];
        active.supportIds = step.supports.map((s) => s.id);
        active.linkSockets = step.links;
        active.disabledSupportIndices = [];
        const exact = calculatePob2Build(tree, gems, socketables, st);
        expect(step.dps).toBe(exact.effectiveDps);
        expect(step.manaCostPerCast).toBe(exact.manaCostPerCast);
      }
    }

    // Brute-force 2L and 3L optima on attack and spell builds
    const attackBuild = fixtures.find((f) => f.id === 'titan-shield-wall-supercharged-slam')?.state ?? fixtures[0].state;
    const spellBuild = fixtures.find((f) => f.id === 'varashta-no-djinn-staff-focus')?.state ?? fixtures[0].state;

    for (const baseState of [attackBuild, spellBuild]) {
      for (const allowDup of [false, true]) {
        const st: Pob2BuildState = { ...JSON.parse(JSON.stringify(baseState)), rule10AllowDupSupports: allowDup };
        const opt = computeOptimalSupportLinks(tree, gems, socketables, st);
        const activeSetup = st.skills.find((s) => s.id === st.activeSkillSetupId) ?? st.skills[0];
        const sk = gems.activeSkills.find((a) => a.id === activeSetup.activeSkillId)!;
        const skTagsLow = sk.tags.map((t) => t.toLowerCase());
        const compat = gems.supportGems.filter((g) => {
          const hasPos =
            g.moreDmgPct > 0 || g.moreSpeedPct > 0 || g.incSpeedPct > 0 || g.critMultiPct > 0 ||
            g.penPct > 0 || g.extraDmgPct > 0 || g.incDmgPct > 0 || g.critChancePct > 0 || g.critChanceMorePct > 0;
          if (!hasPos) return false;
          const tags = new Set(g.tags.map((t) => t.toLowerCase()));
          const ts = g.tagString.toLowerCase();
          const nl = g.name.toLowerCase();
          if ((tags.has('totem') || nl.includes('totem')) && !skTagsLow.includes('totem')) return false;
          if ((tags.has('warcry') || nl.includes('warcry')) && !skTagsLow.includes('warcry')) return false;
          if (sk.isAttack) {
            if ((tags.has('spell') || ts.includes('spell')) && !tags.has('attack')) return false;
          } else {
            if (nl.includes('retaliat') || nl.includes('combo finisher') || nl.includes('alignment') || nl.includes('long fuse')) return false;
            if ((tags.has('melee') || tags.has('attack') || ts.includes('melee') || ts.includes('attack')) && !tags.has('spell')) return false;
          }
          return true;
        });

        let max2L = opt.baseUnlinkedDps;
        for (const g1 of compat) {
          activeSetup.supportIds = [g1.id];
          activeSetup.linkSockets = 2;
          activeSetup.disabledSupportIndices = [];
          const d = calculatePob2Build(tree, gems, socketables, st).effectiveDps;
          if (d > max2L) max2L = d;
        }
        expect(opt.steps[0].dps).toBe(max2L);

        const ranked1 = compat
          .map((g) => {
            activeSetup.supportIds = [g.id];
            activeSetup.linkSockets = 2;
            return { g, d: calculatePob2Build(tree, gems, socketables, st).effectiveDps };
          })
          .sort((a, b) => b.d - a.d)
          .slice(0, 24)
          .map((x) => x.g);

        let max3L = max2L;
        for (let i = 0; i < ranked1.length; i++) {
          for (let j = allowDup ? i : i + 1; j < ranked1.length; j++) {
            activeSetup.supportIds = [ranked1[i].id, ranked1[j].id];
            activeSetup.linkSockets = 3;
            const d = calculatePob2Build(tree, gems, socketables, st).effectiveDps;
            if (d > max3L) max3L = d;
          }
        }
        expect(opt.steps[1].dps).toBeGreaterThanOrEqual(max3L);
      }
    }
  });

  it('matches reference combat condition logic across every unique passive tree stat line', () => {
    const uniqueStats = new Set<string>();
    for (const n of allNodes) for (const s of n.stats) uniqueStats.add(s);

    const condAllOn = Object.fromEntries(COMBAT_CONDITIONS.map((c) => [c.id, true]));
    const condAllOff = Object.fromEntries(COMBAT_CONDITIONS.map((c) => [c.id, false]));
    const condDef = defaultCombatConditions();

    for (const line of uniqueStats) {
      expect(isStatLineActive(line, null)).toBe(true);
      for (const conds of [condAllOn, condAllOff, condDef]) {
        let expected = true;
        if (line.length <= 400) {
          let sawEnemyReq = false;
          let anyEnemyReqActive = false;
          for (const c of COMBAT_CONDITIONS) {
            const active = conds[c.id] ?? c.defaultOn;
            if (c.forbids?.test(line) && active) { expected = false; break; }
            if (!c.requires.test(line)) continue;
            if (c.group === 'enemy') {
              sawEnemyReq = true;
              if (active) anyEnemyReqActive = true;
            } else if (!active) {
              expected = false; break;
            }
          }
          if (expected && sawEnemyReq && !anyEnemyReqActive) expected = false;
        }
        expect(isStatLineActive(line, conds), `line: ${line}`).toBe(expected);
      }
    }
  });

  it('spatial hit-test matches brute-force scan across 1,000 queries & batched canvas stays under draw-call budget', () => {
    const cache = prepareTreeRenderCache(tree, 'main', null);
    const rng = mulberry32(424242);
    const zooms = [0.024, 0.064, 0.14];

    const linearHitTest = (nodes: Pob2TreeNode[], wx: number, wy: number, zoom: number): Pob2TreeNode | null => {
      const maxD = Math.max(105, 16 / zoom);
      let best: Pob2TreeNode | null = null;
      let bestD2 = maxD * maxD;
      for (const n of nodes) {
        const dx = n.x - wx;
        const dy = n.y - wy;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = n;
        }
      }
      return best;
    };

    for (let i = 0; i < 1000; i++) {
      const zoom = zooms[i % zooms.length];
      let wx: number;
      let wy: number;
      if (i < 600) {
        const n = cache.visibleNodes[Math.floor(rng() * cache.visibleNodes.length)];
        wx = n.x + (rng() - 0.5) * 280;
        wy = n.y + (rng() - 0.5) * 280;
      } else {
        wx = (rng() - 0.5) * 22000;
        wy = (rng() - 0.5) * 22000;
      }
      const fast = hitTestSpatial(cache, wx, wy, zoom);
      const exact = linearHitTest(cache.visibleNodes, wx, wy, zoom);
      expect(fast?.id ?? null).toBe(exact?.id ?? null);
    }

    const heavy = fixtures.find((f) => f.id === 'titan-shield-wall-supercharged-slam')?.state ?? fixtures[0].state;
    const hm = computeFullTreeNodeHeatmap(tree, gems, socketables, heavy, 'dps', 6);
    let strokes = 0;
    let fills = 0;
    let beginPaths = 0;
    const noop = () => {};
    const mockCtx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', font: '', textAlign: 'left', textBaseline: 'alphabetic',
      setTransform: noop, fillRect: noop, save: noop, restore: noop, setLineDash: noop,
      moveTo: noop, lineTo: noop, arc: noop, closePath: noop, quadraticCurveTo: noop, fillText: noop,
      measureText: (t: string) => ({ width: t.length * 7 }),
      createRadialGradient: () => ({ addColorStop: noop }),
      beginPath: () => { beginPaths++; },
      stroke: () => { strokes++; },
      fill: () => { fills++; },
    } as unknown as CanvasRenderingContext2D;

    const allocSet = new Set(heavy.allocatedNodeIds);
    renderTreeFrame({
      ctx: mockCtx,
      tree,
      cache,
      size: { width: 1080, height: 720 },
      dpr: 2,
      camera: { x: 0, y: 0, zoom: 0.024 },
      focusMode: 'main',
      allocatedSet: allocSet,
      ws1Set: new Set(),
      ws2Set: new Set(),
      effectiveAllocForHover: allocSet,
      anointedNodeId: heavy.anointedNodeId,
      hoverPathSet: new Set(),
      searchMatches: new Set(),
      powerHighlightIds: new Set(hm.topNodes.map((t) => t.nodeId)),
      heatmap: hm,
      selectedNodeId: null,
      hoveredId: null,
      socketedJewels: heavy.socketedJewels,
      jewelMap: new Map(socketables.jewels.map((j) => [j.id, j])),
      cls: tree.classes.find((c) => c.id === heavy.classId) ?? tree.classes[0],
    });

    expect(strokes).toBeLessThan(400);
    expect(fills).toBeLessThan(400);
    expect(beginPaths).toBeLessThan(450);
  });
});
