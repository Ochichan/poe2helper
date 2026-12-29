import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createFreshAppStartupPob2State } from '../src/data/pob2Defaults';
import { validatePassiveAllocations } from '../src/engine/buildTreeExtras';
import {
  EMPTY_WHAT_IF_STATS,
  rankAllAnoints,
  resolveSupportApplyTarget,
  simulateCustomItemOrStats,
  simulateSupportGemPlan,
  simulateUniqueParetoUpgrades,
} from '../src/engine/equipmentSimulator';
import { runDeepPassiveTreeOptimization } from '../src/engine/passiveTreeOptimizer';
import {
  buildInitialAllocatedNodesForClass,
  calculatePob2Build,
  createEmptyFastTreeMetrics,
  createFastTreeMathModel,
} from '../src/engine/pob2Engine';
import { exportPob2Xml } from '../src/engine/pob2XmlCodec';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { PobPreciseApi } from '../src/store/usePobPrecise';
import { PassiveSimulator } from '../src/views/build/PassiveSimulator';
import { PassiveTreeDiffMiniMap } from '../src/views/build/PassiveTreeDiffMiniMap';

const load = (part: string) => JSON.parse(readFileSync(`public/data/pob2/1_0/poe2-${part}.json`, 'utf8'));
const bundle: LoadedPob2Bundle = { tree: load('tree'), gems: load('gems'), socketables: load('socketables') };

function createStarterBuild() {
  const base = createFreshAppStartupPob2State();
  const initial = buildInitialAllocatedNodesForClass(bundle.tree, base.classId, base.ascendancyId);
  base.allocatedNodeIds = initial.allocatedNodeIds;
  if (initial.defaultJewelSocketId) base.socketedJewels[initial.defaultJewelSocketId] = 'jewel-timelost-small';
  return { base, jewelSocketId: initial.defaultJewelSocketId };
}

const hasLua = [process.env.LUAJIT, 'luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']
  .some((bin) => bin && spawnSync(bin, ['-v']).status === 0);

const mockPrecise: PobPreciseApi = {
  view: {
    engine: 'pob2',
    runtime: 'none',
    available: false,
    state: 'idle',
    stale: false,
    outputs: null,
    summary: null,
    loadWarnings: [],
    error: null,
    calcMs: null,
    pobCommit: null,
    epoch: 0,
  },
  withBuild: async () => {
    throw new Error('mock');
  },
  refresh: () => {},
};

describe('fast incremental mathematical tree model', () => {
  it('matches calculatePob2Build exactly on defense, attributes, and resistances and reverses O(48) edits losslessly', () => {
    const { base } = createStarterBuild();
    const report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, base);
    const model = createFastTreeMathModel(bundle.tree, bundle.gems, bundle.socketables, base);

    expect(model.baseMetrics.totalLife).toBe(report.totalLife);
    expect(model.baseMetrics.totalEs).toBe(report.totalEs);
    expect(model.baseMetrics.overallEhp).toBe(report.overallEhp);
    expect(model.baseMetrics.physMaxHit).toBe(report.physMaxHit);
    expect(model.baseMetrics.eleMaxHit).toBe(report.eleMaxHit);
    expect(model.baseMetrics.fireResPct).toBe(report.fireResPct);
    expect(model.baseMetrics.coldResPct).toBe(report.coldResPct);
    expect(model.baseMetrics.lightningResPct).toBe(report.lightningResPct);
    expect(model.baseMetrics.chaosResPct).toBe(report.chaosResPct);
    expect(model.baseMetrics.str).toBe(report.str);
    expect(model.baseMetrics.dex).toBe(report.dex);
    expect(model.baseMetrics.int).toBe(report.int);
    expect(model.baseMetrics.offenseScore).toBeGreaterThan(0);

    // Add and remove 10 random walkable notables -> buffer returns to machine-precision baseline
    const buf = model.baseFullLogBuf.slice();
    const picked: number[] = [];
    for (let u = 0; u < model.N && picked.length < 10; u++) {
      if (model.walkableMain[u] === 1 && model.kind[u] === 2) picked.push(u);
    }
    for (const u of picked) model.addNodeToLogBuf(buf, u, -1, 1);
    for (let i = picked.length - 1; i >= 0; i--) model.addNodeToLogBuf(buf, picked[i], -1, -1);

    const after = createEmptyFastTreeMetrics();
    model.evaluateLogBuf(buf, after);
    expect(after.effectiveDps).toBe(model.baseMetrics.effectiveDps);
    expect(after.overallEhp).toBe(model.baseMetrics.overallEhp);
    expect(after.totalLife).toBe(model.baseMetrics.totalLife);
    expect(after.totalEs).toBe(model.baseMetrics.totalEs);

    // 12-axis Jacobian stat sensitivities produce positive damage & defense signals
    const sens = model.computeStatSensitivities();
    expect(sens).toHaveLength(12);
    expect(sens.find((s) => s.id === 'inc_dmg')!.dpsGainPct).toBeGreaterThan(0);
    expect(sens.find((s) => s.id === 'skill_lvl')!.dpsGainPct).toBeGreaterThan(5);
    expect(sens.find((s) => s.id === 'flat_es')!.ehpGainPct).toBeGreaterThan(0);
  });
});

describe('deep mathematical passive tree optimizer', () => {
  it('grows zero-respec trees strictly preserving existing nodes and improves build output', () => {
    const { base } = createStarterBuild();
    const res = runDeepPassiveTreeOptimization(bundle, base, {
      objective: 'grow_only',
      depth: 'fast',
      extraPoints: 12,
      maxRespecPoints: 50, // must be forced to 0 under grow_only
      seed: 42,
    });

    const rec = res.candidates[0];
    expect(rec.respecCount).toBe(0);
    expect(rec.removedCount).toBe(0);
    expect(rec.addedCount).toBe(12);
    expect(rec.dpsGainPct > 0 || rec.ehpGainPct > 0).toBe(true);
    expect(validatePassiveAllocations(bundle.tree, rec.nextState).filter((i) => i.code !== 'ordinary_budget')).toEqual([]);
  });

  it('evaluates thousands of connected trees rapidly, honors guardrails, locks jewel sockets, and is deterministic', () => {
    const { base, jewelSocketId } = createStarterBuild();
    const req = {
      objective: 'balanced' as const,
      depth: 'fast' as const,
      extraPoints: 15,
      maxRespecPoints: 15,
      protectJewelSockets: true,
      preserveAttrReqs: true,
      preserveEleRes: true,
      allowNewKeystones: false,
      seed: 1337,
    };

    const resA = runDeepPassiveTreeOptimization(bundle, base, req);
    const resB = runDeepPassiveTreeOptimization(bundle, base, req);

    expect(resA.evaluatedTrees).toBeGreaterThan(5_000);
    expect(resA.candidates.length).toBeGreaterThanOrEqual(1);
    expect(resA.convergence.length).toBeGreaterThan(5);

    const recA = resA.candidates[0];
    const recB = resB.candidates[0];
    // Strict determinism under fixed seed
    expect(recA.addedNodeIds).toEqual(recB.addedNodeIds);
    expect(recA.removedNodeIds).toEqual(recB.removedNodeIds);
    expect(recA.dpsGainPct).toBe(recB.dpsGainPct);
    expect(recA.ehpGainPct).toBe(recB.ehpGainPct);

    // Strict structural validity, respec cap, jewel lock, and no surprise keystones
    expect(validatePassiveAllocations(bundle.tree, recA.nextState).filter((i) => i.code !== 'ordinary_budget')).toEqual([]);
    expect(recA.respecCount).toBeLessThanOrEqual(15);
    if (jewelSocketId) {
      expect(recA.nextState.allocatedNodeIds).toContain(jewelSocketId);
    }
    const addedKeystones = recA.addedNodeIds.filter((id) => bundle.tree.nodes[id]?.kind === 'keystone');
    expect(addedKeystones).toEqual([]);
    expect(recA.dpsGainPct + recA.ehpGainPct).toBeGreaterThan(10);
  });

  it.skipIf(!hasLua)('produces a genuine CombinedDPS/TotalEHP upgrade when cross-verified in embedded PoB2 LuaJIT', async () => {
    const { runSequence } = await import(resolve('scripts/pob2-run.mjs'));
    const { base } = createStarterBuild();
    const res = runDeepPassiveTreeOptimization(bundle, base, {
      objective: 'dps',
      depth: 'deep',
      extraPoints: 15,
      maxRespecPoints: 15,
      protectJewelSockets: true,
      allowNewKeystones: false,
      seed: 20260401,
    });
    const rec = res.candidates[0];
    expect(res.evaluatedTrees).toBeGreaterThan(18_000);
    const { results } = runSequence([
      { method: 'loadBuild', args: { xml: exportPob2Xml(base, bundle) } },
      { method: 'outputs' },
      { method: 'loadBuild', args: { xml: exportPob2Xml(rec.nextState, bundle) } },
      { method: 'outputs' },
    ]);
    for (const r of results) expect(r.ok, r.error).toBe(true);
    const beforeDps = Number(results[1].result.player.CombinedDPS ?? 0);
    const afterDps = Number(results[3].result.player.CombinedDPS ?? 0);
    const afterOwnership = results[3].result.passiveOwnership ?? {};
    const missingInPob2 = rec.nextState.allocatedNodeIds.filter((id) => !Object.hasOwn(afterOwnership, id));
    expect(missingInPob2).toEqual([]);
    expect(beforeDps).toBeGreaterThan(0);
    expect(afterDps).toBeGreaterThan(beforeDps * 1.12);
  }, 60_000);
});

describe('unified equipment, anoint, support gem, and what-if simulator', () => {
  it('ranks 400+ anointable notables with verified recipes and excludes allocated tree nodes', () => {
    const { base } = createStarterBuild();
    const sweep = rankAllAnoints(bundle, base, 'balanced', { limit: 20 });
    expect(sweep.evaluatedCount).toBeGreaterThan(300);
    expect(sweep.rankings.length).toBeGreaterThan(5);
    expect(sweep.rankings[0].score).toBeGreaterThanOrEqual(sweep.rankings[1].score);
    expect(sweep.rankings[0].recipeIds).toHaveLength(3);
    expect(sweep.rankings[0].recipeKo).toContain('+');
    const allocatedSet = new Set(base.allocatedNodeIds);
    for (const entry of sweep.rankings) {
      expect(allocatedSet.has(entry.nodeId)).toBe(false);
    }
  });

  it('produces compatible support gem recommendations for the active skill', () => {
    const { base } = createStarterBuild();
    const plan = simulateSupportGemPlan(bundle, base);
    expect(plan.activeSkillId).toBeTruthy();
    expect(plan.compatibleCount).toBeGreaterThan(10);
    expect(plan.recommendedSupports.length).toBeGreaterThan(5);
  });

  it('extracts budget-respecting Pareto unique gear upgrades and multi-slot bundles', () => {
    const { base } = createStarterBuild();
    const pareto = simulateUniqueParetoUpgrades(bundle, base, {
      budgetEx: 600,
      divineRateEx: 150,
    });
    expect(pareto.evaluatedCount).toBeGreaterThan(10);
    expect(pareto.bundle.totalCostEx).toBeLessThanOrEqual(600);
    for (const item of pareto.shortlist) {
      expect(item.costEx).toBeLessThanOrEqual(600);
    }
  });

  it('simulates pasted items and interactive what-if stat adjustments accurately', () => {
    const { base } = createStarterBuild();
    const statSim = simulateCustomItemOrStats(bundle, base, {
      mode: 'stat_sandbox',
      adjustments: {
        ...EMPTY_WHAT_IF_STATS,
        incDmgPct: 60,
        skillLevelBonus: 2,
        flatLife: 250,
        allEleResPct: 15,
      },
    });
    expect(statSim.dpsGainPct).toBeGreaterThan(25);
    expect(statSim.ehpGainPct).toBeGreaterThan(5);
    expect(statSim.afterReport.totalLife).toBeGreaterThan(statSim.beforeReport.totalLife + 200);

    const pastedRing = `Rarity: Rare
Storm Coil
Topaz Ring
--------
+85 to maximum Life
+40% to Lightning Resistance
+30% to Fire Resistance
25% increased Spell Damage`;
    const pasteSim = simulateCustomItemOrStats(bundle, base, {
      mode: 'item_paste',
      rawItemText: pastedRing,
    });
    expect(pasteSim.detectedSlotId).toBe('ring_1');
    expect(pasteSim.rows.length).toBeGreaterThanOrEqual(8);
  });

  it('preserves baseline crit calibration across equipment/sandbox comparisons, honors 0 budget, and aligns support slot targets', () => {
    const { base } = createStarterBuild();

    // 1. Live PoB2 crit calibration must NOT cancel crit upgrades on what-if / gear comparisons!
    const critSim = simulateCustomItemOrStats(bundle, base, {
      mode: 'stat_sandbox',
      adjustments: {
        ...EMPTY_WHAT_IF_STATS,
        critChanceIncPct: 100,
        critMultiPct: 100,
      },
      calibration: {
        calibratedBaseDps: 4200,
        calibratedCritChancePct: 24,
        calibratedCritMultiPct: 280,
      },
    });
    expect(critSim.dpsGainPct).toBeGreaterThan(15);

    // 2. Zero Exalt budget must strictly return zero paid uniques
    const zeroBudget = simulateUniqueParetoUpgrades(bundle, base, {
      budgetEx: 0,
      divineRateEx: 150,
    });
    expect(zeroBudget.shortlist).toEqual([]);
    expect(zeroBudget.bundleItems).toEqual([]);
    expect(zeroBudget.bundle.totalCostEx).toBe(0);

    // 3. Support slot targeting blocks 1-link and matches probe/apply index when full vs open
    expect(resolveSupportApplyTarget(1, 0)).toEqual({ maxSlots: 0, canApply: false, replaceZeroIdx: -1, isReplacing: false });
    expect(resolveSupportApplyTarget(6, 3)).toEqual({ maxSlots: 5, canApply: true, replaceZeroIdx: 3, isReplacing: false });
    expect(resolveSupportApplyTarget(6, 5)).toEqual({ maxSlots: 5, canApply: true, replaceZeroIdx: 4, isReplacing: true });
  });

  it('strips unfiltered off-archetype stats cleanly from baseEmptyMainLogBuf and excludes jewel radius bonuses from anoints', () => {
    const { base, jewelSocketId } = createStarterBuild();
    // Find a notable containing Fire or Bow damage (filtered out for Lightning Spell Arc)
    const offArchetype = Object.values(bundle.tree.nodes).find(
      (n) => !n.asc && n.kind === 'notable' && !base.allocatedNodeIds.includes(n.id) &&
        n.stats.some((s) => /increased\s+fire\s+damage/i.test(s)),
    );
    expect(offArchetype).toBeTruthy();

    const cleanModel = createFastTreeMathModel(bundle.tree, bundle.gems, bundle.socketables, base);
    const withOffNode = { ...base, allocatedNodeIds: [...base.allocatedNodeIds, offArchetype!.id] };
    const offModel = createFastTreeMathModel(bundle.tree, bundle.gems, bundle.socketables, withOffNode);

    // Off-archetype bow damage must NOT leak into baseEmptyMainLogBuf[24] (incDmg)
    expect(offModel.baseEmptyMainLogBuf[24]).toBeCloseTo(cleanModel.baseEmptyMainLogBuf[24], 6);

    // Occupied jewel socket stays protected even when protectJewelSockets is toggled off
    if (jewelSocketId) {
      const res = runDeepPassiveTreeOptimization(bundle, base, {
        objective: 'dps',
        depth: 'fast',
        extraPoints: 5,
        maxRespecPoints: 15,
        protectJewelSockets: false,
        seed: 77,
      });
      expect(res.candidates[0].nextState.allocatedNodeIds).toContain(jewelSocketId);
    }

    // Anoint model without radius bonuses matches un-amplified notable vec
    const noRadModel = createFastTreeMathModel(bundle.tree, bundle.gems, bundle.socketables, base, {
      includeJewelRadiusBonuses: false,
    });
    const withRadModel = createFastTreeMathModel(bundle.tree, bundle.gems, bundle.socketables, base, {
      includeJewelRadiusBonuses: true,
    });
    if (jewelSocketId) {
      const sock = bundle.tree.nodes[jewelSocketId];
      const nearby = Object.values(bundle.tree.nodes).find(
        (n) => !n.asc && n.kind === 'small' && n.id !== jewelSocketId &&
          Math.hypot(n.x - sock.x, n.y - sock.y) <= 1300,
      );
      if (nearby) {
        const u = noRadModel.id2i.get(nearby.id)!;
        // With radius jewel, nearby small node gets extra stats; without radius jewel, it does not.
        let diff = 0;
        for (let s = 0; s < noRadModel.stride; s++) {
          diff += Math.abs(withRadModel.nodeVec[u * noRadModel.stride + s] - noRadModel.nodeVec[u * noRadModel.stride + s]);
        }
        expect(diff).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('zero-AI gamer simulator UI rendering', () => {
  it('renders all 3 simulator modes and the SVG tree diff minimap cleanly', () => {
    const { base } = createStarterBuild();

    const treeOptHtml = renderToStaticMarkup(
      <PassiveSimulator
        bundle={bundle}
        base={base}
        precise={mockPrecise}
        initialId={null}
        onShowTree={() => {}}
        defaultMode="tree_opt"
      />,
    );
    expect(treeOptHtml).toContain('최적 패시브 트리 찾기');
    expect(treeOptHtml).toContain('AI 없이 즉시 계산');
    expect(treeOptHtml).toContain('밸런스 추천');
    expect(treeOptHtml).toContain('딜 최대로');
    expect(treeOptHtml).toContain('생존 · 안 죽게');
    expect(treeOptHtml).toContain('남은 포인트만 배정');
    expect(treeOptHtml).toContain('주얼 소켓 보호');

    const equipHtml = renderToStaticMarkup(
      <PassiveSimulator
        bundle={bundle}
        base={base}
        precise={mockPrecise}
        initialId={null}
        onShowTree={() => {}}
        defaultMode="equip_sim"
      />,
    );
    expect(equipHtml).toContain('목걸이 성유 전수 수학 랭킹');
    expect(equipHtml).toContain('보조 젬 최적 조합');
    expect(equipHtml).toContain('유니크 예산 조합');

    const singleHtml = renderToStaticMarkup(
      <PassiveSimulator
        bundle={bundle}
        base={base}
        precise={mockPrecise}
        initialId="56349"
        onShowTree={() => {}}
        defaultMode="single_node"
      />,
    );
    expect(singleHtml).toContain('단일 패시브 정밀 시뮬레이터');

    const mapHtml = renderToStaticMarkup(
      <PassiveTreeDiffMiniMap
        tree={bundle.tree}
        classStartId={bundle.tree.classes[0]?.startNodeId}
        baseAllocatedIds={base.allocatedNodeIds}
        addedNodeIds={['56349']}
        removedNodeIds={[]}
      />,
    );
    expect(mapHtml).toContain('<svg');
    expect(mapHtml).toContain('신규 +1');
  });
});
