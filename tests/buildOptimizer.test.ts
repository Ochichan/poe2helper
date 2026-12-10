import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import { getAnchorMetricCache, isConnectedMainTree } from '../src/engine/anchorSteiner';
import { buildDefaultBudgetTiers, runBuildOptimization } from '../src/engine/buildOptimizer';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

function makeStrongTestBuild(): Pob2BuildState {
  const base = resolveBuildPreset(bundle.tree, BUILD_PRESETS[0]).state;
  const next = structuredClone(base);
  next.level = 90;
  // Give solid gear baseline so feasible solutions exist even with flasks OFF at -60% penalty.
  next.gear.body_armour.modLines = [
    '+140 to maximum Life',
    '+45% to all Elemental Resistances',
    '+35% to Chaos Resistance',
    '+30 to all Attributes',
  ];
  next.gear.boots.modLines = [
    '25% increased Movement Speed',
    '+90 to maximum Life',
    '+35% to all Elemental Resistances',
    '+25 to all Attributes',
  ];
  next.gear.ring_1.modLines = [
    '+30% to all Elemental Resistances',
    '+40% to Chaos Resistance',
    'Regenerate 180 Mana per second',
    '+45 to all Attributes',
  ];
  next.gear.ring_2.modLines = [
    '+30% to all Elemental Resistances',
    '+120 to maximum Life',
    'Regenerate 120 Mana per second',
    '+45 to all Attributes',
  ];
  next.gear.amulet.modLines = [
    '+60 to maximum Spirit',
    '+120 to maximum Life',
    '+55 to all Attributes',
    '+25% to all Elemental Resistances',
  ];
  next.flasks = [
    {
      id: 'fl-test-1',
      kind: 'life',
      nameKo: '임시 플라스크',
      baseType: 'Ultimate Life Flask',
      enabled: true,
      recoveryAmount: 900,
      chargesMax: 50,
      modLines: ['+40% to all Elemental Resistances', '30% increased Movement Speed'],
    },
  ];
  return next;
}

describe('buildOptimizer — 2-Stage Steiner GA/SA + Anti-Meta + 4-Tier Budget + Zero Silent Relaxation', () => {
  it('produces deterministic results for identical seeds under maxEvaluations and enforces Flask-OFF Boss Baseline Config Lock', () => {
    const state = makeStrongTestBuild();
    const req = {
      objective: 'balanced' as const,
      bossPreset: 'campaign_boss' as const,
      floorOverrides: { minPhysMaxHit: 2500, minEleMaxHit: 6000, minChaosMaxHit: 2500 },
      maxRespecPoints: 18,
      maxEvaluations: 120,
      seed: 424242,
      runAntiMetaPass: true,
    };

    const r1 = runBuildOptimization(bundle, state, req);
    const r2 = runBuildOptimization(bundle, state, req);

    expect(r1.configLock.chargesForcedOff).toBe(true);
    expect(r1.configLock.flasksForcedOff).toBe(true);
    expect(r1.configLock.unprovenDebuffsForbidden).toBe(true);
    expect(r1.configLock.disabledUserBuffsKo.some((s) => s.includes('플라스크'))).toBe(true);
    expect(r1.feasibleFound).toBe(true);
    expect(r1.candidates.length).toBeGreaterThan(0);

    // Exact deterministic output for identical seed + maxEvaluations (CI-speed independent)
    expect(r1.candidates[0].niche).toBe(r2.candidates[0].niche);
    expect(r1.candidates[0].objectiveScore).toBe(r2.candidates[0].objectiveScore);
    expect(r1.candidates[0].addedNodeIds).toEqual(r2.candidates[0].addedNodeIds);
    expect(r1.candidates[0].removedNodeIds).toEqual(r2.candidates[0].removedNodeIds);
    expect(r1.tierResults.length).toBe(4);
    expect(r1.tierResults.map((t) => t.tier)).toEqual(['ssf_0ex', 'budget_20ex', 'mid_1div', 'end_5div']);
  });

  it('guarantees strict tree connectivity, temporal rent allowance, and 8-Floor PASS on every returned feasible candidate', () => {
    const state = makeStrongTestBuild();
    const cls = bundle.tree.classes.find((c) => c.id === state.classId)!;
    const cache = getAnchorMetricCache(bundle.tree, cls.startNodeId);

    const res = runBuildOptimization(bundle, state, {
      objective: 'dps',
      bossPreset: 'campaign_boss',
      floorOverrides: { minPhysMaxHit: 2500, minEleMaxHit: 6000, minChaosMaxHit: 2500 },
      maxRespecPoints: 20,
      maxEvaluations: 140,
      seed: 1337,
      runAntiMetaPass: true,
      temporalPlan: { enabled: true, currentLevel: 72, targetLevel: 88, tempRespecAllowance: 18 },
    });

    expect(res.feasibleFound).toBe(true);
    for (const cand of res.candidates) {
      expect(cand.floorEval.feasible).toBe(true);
      expect(cand.certificate.feasible).toBe(true);
      expect(cand.certificate.floors).toHaveLength(8);
      expect(cand.certificate.floors.every((f) => f.passed)).toBe(true);
      expect(cand.respecPointsUsed).toBeLessThanOrEqual(20);

      const mainIdxSet = new Set<number>();
      for (const id of cand.state.allocatedNodeIds) {
        if (bundle.tree.nodes[id]?.asc) continue;
        const idx = cache.id2i.get(id);
        expect(idx).toBeDefined();
        mainIdxSet.add(idx!);
      }
      expect(isConnectedMainTree(cache, mainIdxSet)).toBe(true);
    }

    if (res.antiMetaCandidate) {
      expect(res.antiMetaCandidate.niche).toBe('anti_meta_alien');
      expect(res.antiMetaBlockedKo.length).toBeGreaterThan(0);
    }
    if (res.temporalCandidate) {
      expect(res.temporalCandidate.niche).toBe('temporal_rent');
      expect(res.temporalCandidate.temporalPlan?.targetLevel).toBe(88);
      expect(res.temporalCandidate.temporalPlan!.rentNodeIds.length).toBeLessThanOrEqual(18);
    }
  });

  it('enforces Zero Silent Relaxation: returns feasibleFound=false with explicit bottlenecks when floors are unattainable', () => {
    const state = makeStrongTestBuild();
    const res = runBuildOptimization(bundle, state, {
      objective: 'max_hit',
      bossPreset: 'pinnacle',
      floorOverrides: { minPhysMaxHit: 999_999, minEleMaxHit: 999_999, minChaosMaxHit: 999_999 },
      maxRespecPoints: 10,
      budgetMs: 450,
      seed: 99,
      runAntiMetaPass: false,
    });

    expect(res.feasibleFound).toBe(false);
    expect(res.candidates).toHaveLength(0);
    expect(res.bottlenecksKo.length).toBeGreaterThan(0);
    expect(res.bottlenecksKo.some((b) => b.includes('물리 최대 피격'))).toBe(true);
  });

  it('builds 4-tier budget ladder scaled by live Divine-to-Exalted rate', () => {
    const tiers = buildDefaultBudgetTiers(150);
    expect(tiers.map((t) => [t.tier, t.maxEx])).toEqual([
      ['ssf_0ex', 0],
      ['budget_20ex', 20],
      ['mid_1div', 150],
      ['end_5div', 750],
    ]);
  });
});
