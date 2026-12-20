import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { executeAiToolAsync } from '../src/ai/toolRegistry';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import { runBuildOptimization } from '../src/engine/buildOptimizer';
import {
  scanUniqueSynergiesTs,
  verifyCandidatesWithPob2,
  type Pob2CallFn,
} from '../src/engine/pob2SynergyBridge';
import { setPob2Transport } from '../src/services/pob2Bridge';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import type { Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../src/types/pob2';
import type { PobBatchEvalResult, PobUniqueSynergyScanResult } from '../src/types/pobPrecise';

function loadBundle(): LoadedPob2Bundle {
  const dir = path.resolve(process.cwd(), 'public/data');
  const tree = JSON.parse(fs.readFileSync(path.join(dir, 'poe2-tree.json'), 'utf8')) as Pob2TreeData;
  const gems = JSON.parse(fs.readFileSync(path.join(dir, 'poe2-gems.json'), 'utf8')) as Pob2GemsData;
  const socketables = JSON.parse(
    fs.readFileSync(path.join(dir, 'poe2-socketables.json'), 'utf8'),
  ) as Pob2SocketablesData;
  return { tree, gems, socketables };
}

const bundle = loadBundle();

function makeFeasibleState() {
  const base = resolveBuildPreset(bundle.tree, BUILD_PRESETS[0]).state;
  const next = structuredClone(base);
  next.level = 90;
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
  return next;
}

afterEach(() => {
  setPob2Transport(null);
});

describe('PR 3 PoB2 Synergy & Authoritative Layer-2 Verification Bridge', () => {
  it('runs TS fallback 2-way unique x keystone synergy scan under locked Boss Baseline', () => {
    const state = makeFeasibleState();
    const res = scanUniqueSynergiesTs(bundle, state, {
      objective: 'balanced',
      slots: ['helmet', 'body_armour'],
    });
    expect(res.engineVerified).toBe('ts_fast');
    expect(res.configLock.flasksForcedOff).toBe(true);
    expect(res.configLock.chargesForcedOff).toBe(true);
    expect(res.uniqueScanned).toBeGreaterThan(0);
    expect(res.evals).toBeGreaterThan(res.uniqueScanned);
  });

  it('enforces authoritative PoB2 8-Floor Gate with Zero Silent Relaxation', async () => {
    const state = makeFeasibleState();
    const opt = runBuildOptimization(bundle, state, {
      objective: 'balanced',
      bossPreset: 'campaign_boss',
      floorOverrides: {
        minPhysMaxHit: 2500,
        minEleMaxHit: 4000,
        minChaosMaxHit: 1000,
      },
      maxEvaluations: 80,
      seed: 7,
    });
    expect(opt.feasibleFound).toBe(true);
    expect(opt.candidates.length).toBeGreaterThan(0);

    const firstId = opt.candidates[0].id;
    const secondId = opt.candidates[1]?.id;

    // Mock PoB2 batchEvaluateCandidates: first candidate PASSES all 8 floors;
    // second (if present) FAILS PhysMaxHit strictly (1200 < 2500).
    const mockCall: Pob2CallFn = async <R>(method: string, _args?: unknown): Promise<R> => {
      if (method === 'uniqueItem') {
        return { raw: 'Rarity: UNIQUE\nGhostwrithe\nTattered Robe\n+100 to maximum Energy Shield' } as R;
      }
      if (method === 'batchEvaluateCandidates') {
        const payload: PobBatchEvalResult = {
          baseStats: { CombinedDPS: 10000, TotalEHP: 20000, PhysicalMaximumHitTaken: 5000 },
          baseUnbuffedRatioPct: 78.5,
          isMinion: false,
          configLock: {
            bossPreset: 'Boss',
            chargesForcedOff: true,
            flasksForcedOff: true,
            unprovenDebuffsForbidden: true,
            customModsUntouched: true,
            disabledUserBuffsKo: ['플라스크 비활성 (Flask 1)'],
          },
          results: [
            {
              id: firstId,
              ok: true,
              stats: {
                CombinedDPS: 18500,
                TotalEHP: 42000,
                PhysicalMaximumHitTaken: 8200,
                FireMaximumHitTaken: 24000,
                ColdMaximumHitTaken: 24000,
                LightningMaximumHitTaken: 24000,
                ChaosMaximumHitTaken: 6500,
                FireResist: 75,
                ColdResist: 75,
                LightningResist: 75,
                ChaosResist: 35,
                Str: 120,
                Dex: 120,
                Int: 180,
                ReqStr: 60,
                ReqDex: 60,
                ReqInt: 100,
                Spirit: 100,
                SpiritUnreserved: 40,
                ManaCost: 15,
                ManaPerSecondCost: 20,
                NetManaRegen: 38,
                EffectiveMovementSpeedMod: 1.25,
                Speed: 2.1,
              },
              unbuffedRatioPct: 81.2,
            },
            ...(secondId
              ? [
                  {
                    id: secondId,
                    ok: true,
                    stats: {
                      CombinedDPS: 45000,
                      TotalEHP: 9000,
                      PhysicalMaximumHitTaken: 1200, // Fails 2500 floor!
                      FireMaximumHitTaken: 12000,
                      ColdMaximumHitTaken: 12000,
                      LightningMaximumHitTaken: 12000,
                      ChaosMaximumHitTaken: 4000,
                      FireResist: 75,
                      ColdResist: 75,
                      LightningResist: 75,
                      ChaosResist: 20,
                      Str: 120,
                      Dex: 120,
                      Int: 180,
                      ReqStr: 60,
                      ReqDex: 60,
                      ReqInt: 100,
                      Spirit: 100,
                      SpiritUnreserved: 40,
                      ManaCost: 15,
                      ManaPerSecondCost: 20,
                      NetManaRegen: 35,
                      EffectiveMovementSpeedMod: 1.25,
                      Speed: 2.1,
                    },
                  },
                ]
              : []),
          ],
          evals: secondId ? 2 : 1,
          timedOut: false,
          ms: 14,
        };
        return payload as R;
      }
      throw new Error(`Unexpected method ${method}`);
    };

    const report = await verifyCandidatesWithPob2((job) => job(mockCall), opt, { maxCandidates: 2 });
    expect(report.verified).toHaveLength(1);
    expect(report.verified[0].candidate.id).toBe(firstId);
    expect(report.verified[0].certificate.feasible).toBe(true);
    expect(report.verified[0].certificate.floors.every((f) => f.passed)).toBe(true);
    expect(report.verified[0].unbuffedRatioPct).toBe(81.2);
    if (secondId) {
      expect(report.rejectedCount).toBe(1);
      expect(report.rejectedBottlenecksKo.some((b) => b.includes('물리 최대 피격'))).toBe(true);
    }
  });

  it('rejects candidates whose equipped unique text cannot be resolved and accounts for timed-out candidates', async () => {
    const state = makeFeasibleState();
    const opt = runBuildOptimization(bundle, state, {
      objective: 'balanced',
      bossPreset: 'campaign_boss',
      floorOverrides: { minPhysMaxHit: 2500, minEleMaxHit: 4000, minChaosMaxHit: 1000 },
      maxEvaluations: 60,
      seed: 19,
    });
    expect(opt.candidates.length).toBeGreaterThan(0);

    // Clone candidate with a missing unique (unresolvable in PoB2 DB)
    const fakeWithMissingUnique = {
      ...opt,
      candidates: [
        {
          ...opt.candidates[0],
          id: 'cand-missing-uniq',
          equippedUniques: [{ slotId: 'helmet' as const, nameKo: '미등록 고유', nameEn: 'Nonexistent Unique 999', priceEx: 5 }],
        },
        {
          ...opt.candidates[0],
          id: 'cand-timed-out',
          equippedUniques: [],
        },
      ],
    };

    const mockCall: Pob2CallFn = async <R>(method: string): Promise<R> => {
      if (method === 'uniqueItem') throw new Error('unknown unique');
      if (method === 'batchEvaluateCandidates') {
        const res: PobBatchEvalResult = {
          baseStats: { CombinedDPS: 10000 },
          baseUnbuffedRatioPct: 75,
          isMinion: false,
          configLock: {
            bossPreset: 'Boss',
            chargesForcedOff: true,
            flasksForcedOff: true,
            unprovenDebuffsForbidden: true,
            customModsUntouched: true,
            disabledUserBuffsKo: [],
          },
          results: [], // timed out before returning cand-timed-out
          evals: 0,
          timedOut: true,
          ms: 5000,
        };
        return res as R;
      }
      throw new Error(`unexpected ${method}`);
    };

    const report = await verifyCandidatesWithPob2((job) => job(mockCall), fakeWithMissingUnique);
    expect(report.verified).toHaveLength(0);
    expect(report.rejectedCount).toBe(2);
    expect(report.timedOut).toBe(true);
    expect(report.rejectedBottlenecksKo.some((b) => b.includes('Nonexistent Unique 999'))).toBe(true);
    expect(report.rejectedBottlenecksKo.some((b) => b.includes('시간 예산 초과'))).toBe(true);
  });

  it('dispatches discover_unique_synergies to embedded PoB2 when available', async () => {
    const state = makeFeasibleState();
    setPob2Transport({
      status: async () => ({ available: true, booted: true, pobCommit: 'test', bootMs: 10, lastError: null }),
      call: async () => '{}',
    });

    const mockScan: PobUniqueSynergyScanResult = {
      baseStats: { CombinedDPS: 10000, TotalEHP: 20000 },
      configLock: {
        bossPreset: 'Pinnacle',
        chargesForcedOff: true,
        flasksForcedOff: true,
        unprovenDebuffsForbidden: true,
        customModsUntouched: true,
        disabledUserBuffsKo: [],
      },
      singles: [
        {
          key: 'Ghostwrithe',
          name: 'Ghostwrithe',
          baseName: 'Tattered Robe',
          type: 'Body Armour',
          slot: 'Body Armour',
          priceEx: 5,
          isTaboo: false,
          score: 38.4,
          dpsPct: 0,
          ehpPct: 72.5,
          physMaxHitPct: 45.0,
          eleMaxHitPct: 50.0,
          chaosMaxHitPct: 20.0,
        },
      ],
      byTier: [{ maxEx: 20, top: [] }],
      synergies: [
        {
          uniqueKey: 'Ghostwrithe',
          uniqueName: 'Ghostwrithe',
          slot: 'Body Armour',
          priceEx: 5,
          isTaboo: false,
          nodeId: 40001,
          nodeName: 'Chaos Inoculation',
          nodeType: 'Keystone',
          soloUniqueDpsPct: 0,
          soloUniqueEhpPct: 40,
          soloNodeDpsPct: 0,
          soloNodeEhpPct: -10,
          combinedDpsPct: 0,
          combinedEhpPct: 95,
          combinedPhysMaxHitPct: 60,
          synergyDpsPct: 0,
          synergyEhpPct: 65,
          synergyPhysMaxHitPct: 35,
          synergyBonusPct: 42.5,
        },
      ],
      antiMetaSynergies: [],
      uniqueScanned: 42,
      evals: 120,
      timedOut: false,
      ms: 88,
    };

    const mockStore = {
      pob2Bundle: bundle,
      pob2State: state,
      selectedLeague: 'Conquerors of Wraeclast',
      marketRates: { league: 'Conquerors of Wraeclast', source: 'test', updatedAt: '', items: [] },
      pobPrecise: {
        view: { available: true },
        withBuild: async <T>(job: (call: Pob2CallFn) => Promise<T>) =>
          job(async <R>(method: string): Promise<R> => {
            if (method === 'scanUniqueSynergies') return mockScan as R;
            throw new Error(`unexpected ${method}`);
          }),
      },
    } as unknown as AppStore;

    const res = await executeAiToolAsync('discover_unique_synergies', { maxBudgetEx: 50 }, mockStore);
    expect(res.ok).toBe(true);
    const data = res.data as Record<string, unknown>;
    expect(data.engineVerified).toBe('pob2');
    expect(data.uniqueScanned).toBe(42);
    expect((data.synergies as unknown[]).length).toBe(1);
  });
});
