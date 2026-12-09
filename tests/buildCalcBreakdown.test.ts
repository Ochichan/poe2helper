import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import {
  calculatePob2Breakdown,
  groupCalcSources,
  type StatPoolBreakdown,
} from '../src/engine/buildCalcBreakdown';
import { DEFAULT_BUILD_CONFIG, resolveBuildConfig } from '../src/engine/buildConfigEngine';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import type { Pob2BuildConfig, Pob2BuildState, Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../src/types/pob2';
import { legacyGoldenStates } from './helpers/legacyGoldenCases';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const tree: Pob2TreeData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8'));
const gems: Pob2GemsData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8'));
const socketables: Pob2SocketablesData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8'));

const states = legacyGoldenStates();
const withConfig = (state: Pob2BuildState, patch: Partial<Pob2BuildConfig>): Pob2BuildState => ({
  ...state,
  config: { ...resolveBuildConfig(state.config), ...patch },
});

const bareState: Pob2BuildState = {
  ...states['initial:empty-tree'],
  level: 70,
  allocatedNodeIds: [],
  socketedJewels: {},
  gear: Object.fromEntries(
    Object.entries(states['initial:empty-tree'].gear).map(([slot, item]) => [
      slot,
      {
        ...item,
        armour: 0,
        evasion: 0,
        energyShield: 0,
        runicWard: 0,
        spirit: 0,
        modLines: [],
        socketedIds: [],
      },
    ]),
  ) as unknown as Pob2BuildState['gear'],
};

const sumOf = (entries: { value: number }[]): number => entries.reduce((sum, entry) => sum + entry.value, 0);
const productOf = (entries: { value: number }[]): number => entries.reduce((prod, entry) => prod * entry.value, 1);

function assertPoolReconciles(pool: StatPoolBreakdown, expectedFinal: number, label: string) {
  expect(sumOf(pool.flatSources), `${label}: flat sources sum`).toBeCloseTo(pool.flatTotal, 1);
  expect(sumOf(pool.incSources), `${label}: inc sources sum`).toBeCloseTo(pool.incPctTotal, 1);
  expect(productOf(pool.moreSources), `${label}: more sources product`).toBeCloseTo(pool.moreMult, 2);
  expect(sumOf(pool.postAddEntries), `${label}: postAdd sources sum`).toBeCloseTo(pool.postAdd, 1);
  expect(pool.final, `${label}: final value`).toBe(expectedFinal);
  if (pool.overrideValue !== null) {
    expect(pool.final, `${label}: override value`).toBe(pool.overrideValue);
  } else {
    expect(pool.computed + pool.postAdd, `${label}: computed + postAdd`).toBe(pool.final);
  }
}

describe('reconciliation across all 13 golden builds', () => {
  it('matches every summary number of calculatePob2Build and reconciles every source list', () => {
    for (const [name, state] of Object.entries(states)) {
      const report = calculatePob2Build(tree, gems, socketables, state);
      const b = calculatePob2Breakdown(tree, gems, socketables, state);

      assertPoolReconciles(b.pools.life, report.totalLife, `${name}/life`);
      assertPoolReconciles(b.pools.es, report.totalEs, `${name}/es`);
      assertPoolReconciles(b.pools.runicWard, report.totalRunicWard, `${name}/runicWard`);
      assertPoolReconciles(b.pools.armour, report.totalArmour, `${name}/armour`);
      assertPoolReconciles(b.pools.evasion, report.totalEvasion, `${name}/evasion`);
      assertPoolReconciles(b.spirit.pool, report.totalSpirit, `${name}/spirit`);
      assertPoolReconciles(b.attributes.str, report.str, `${name}/str`);
      assertPoolReconciles(b.attributes.dex, report.dex, `${name}/dex`);
      assertPoolReconciles(b.attributes.int, report.int, `${name}/int`);

      expect(b.deflect.finalPct, `${name}/deflect`).toBe(report.effectiveDeflectPct);
      expect(sumOf(b.deflect.directSources), `${name}/deflect direct`).toBeCloseTo(b.deflect.directPct, 1);

      expect(b.resistances.chaos.effectivePct, `${name}/chaosRes`).toBe(report.chaosResPct);
      expect(b.resistances.averageElePct, `${name}/eleResPct`).toBe(report.eleResPct);
      expect(b.resistances.averageEleCapPct, `${name}/maxEleResPct`).toBe(report.maxEleResPct);
      for (const res of [b.resistances.fire, b.resistances.cold, b.resistances.lightning, b.resistances.chaos]) {
        expect(sumOf(res.sources), `${name}/${res.id} sources`).toBeCloseTo(res.additivePct, 1);
      }

      expect(b.maxHits.physical.maxHit, `${name}/physMaxHit`).toBe(report.physMaxHit);
      expect(b.maxHits.physical.effectiveMitPct, `${name}/physMit`).toBe(report.physMitigationPct);

      expect(b.ehp.overallEhp, `${name}/ehp`).toBe(report.overallEhp);
      expect(b.ehp.survivalGrade, `${name}/grade`).toBe(report.survivalGrade);
      expect(b.ehp.survivalReasonsKo.length, `${name}/reasons`).toBeGreaterThan(0);

      expect(b.spirit.reserved, `${name}/reservedSpirit`).toBe(report.reservedSpirit);
      expect(b.spirit.free, `${name}/freeSpirit`).toBe(report.freeSpirit);
      expect(
        b.spirit.reservations.reduce((s, r) => s + r.totalCost, 0),
        `${name}/spirit reservations sum`,
      ).toBe(report.reservedSpirit);

      expect(b.offense, `${name}/offense`).not.toBeNull();
      expect(b.offense!.effectiveDps, `${name}/dps`).toBe(report.effectiveDps);
      expect(b.offense!.avgHit, `${name}/avgHit`).toBe(report.avgHit);
      expect(b.offense!.actionsPerSec, `${name}/aps`).toBe(report.actionsPerSec);
      expect(b.offense!.effectiveGemLevel, `${name}/gemLevel`).toBe(report.effectiveGemLevel);
      expect(b.offense!.effectiveCritChancePct, `${name}/critChance`).toBe(report.effectiveCritChancePct);
      expect(b.offense!.effectiveCritMultiPct, `${name}/critMulti`).toBe(report.effectiveCritMultiPct);
      expect(b.offense!.totalPenPct, `${name}/pen`).toBe(report.totalPenPct);
      expect(b.offense!.extraDmgPct, `${name}/extra`).toBe(report.totalExtraDmgPct);
      expect(sumOf(b.offense!.incDmgSources), `${name}/incDmg sources`).toBeCloseTo(b.offense!.incDmgPctRaw, 1);
      expect(productOf(b.offense!.moreDmgSources), `${name}/moreDmg sources`).toBeCloseTo(b.offense!.moreDmgMult, 1);
      expect(sumOf(b.offense!.extraDmgSources), `${name}/extraDmg sources`).toBeCloseTo(b.offense!.extraDmgPct, 1);
      expect(sumOf(b.offense!.penSources), `${name}/pen sources`).toBeCloseTo(b.offense!.totalPenPct, 1);
      expect(sumOf(b.offense!.critIncSources), `${name}/critInc sources`).toBeCloseTo(b.offense!.critIncPct, 1);
      expect(sumOf(b.offense!.flatCritSources), `${name}/flatCrit sources`).toBeCloseTo(b.offense!.flatCritBonusPct, 1);
      expect(productOf(b.offense!.critMoreSources), `${name}/critMore sources`).toBeCloseTo(b.offense!.critMoreMult, 2);
      expect(Math.max(100, Math.round(200 + sumOf(b.offense!.critMultiSources))), `${name}/critMulti sources`).toBe(
        b.offense!.effectiveCritMultiPct,
      );
      expect(sumOf(b.offense!.incSpeedSources), `${name}/incSpeed sources`).toBeCloseTo(b.offense!.incSpeedPct, 1);
      expect(productOf(b.offense!.moreSpeedSources), `${name}/moreSpeed sources`).toBeCloseTo(b.offense!.moreSpeedMult, 2);
      expect(sumOf(b.offense!.skillLevelSources), `${name}/skillLevel sources`).toBe(b.offense!.skillLevelBonus);
      expect(b.offense!.manaCostPerCast, `${name}/manaCost`).toBe(report.manaCostPerCast);
      expect(b.offense!.manaPerSec, `${name}/manaPerSec`).toBe(report.manaPerSec);
    }
  });
});

describe('per-element resistances and caps', () => {
  it('separates fire, cold and lightning resistances and surfaces a single-element gap hidden by the average', () => {
    const uneven = withConfig(bareState, {
      resistPenaltyActs: 6,
      customModLines: [
        '+200% to Fire Resistance',
        '+160% to Cold Resistance',
        '+60% to Lightning Resistance',
      ],
    });
    const b = calculatePob2Breakdown(tree, gems, socketables, uneven);

    // Fire: 200 - 60 = 140 -> capped 75, overcap +65
    expect(b.resistances.fire.rawPct).toBe(140);
    expect(b.resistances.fire.effectivePct).toBe(75);
    expect(b.resistances.fire.overcapPct).toBe(65);

    // Cold: 160 - 60 = 100 -> capped 75, overcap +25
    expect(b.resistances.cold.rawPct).toBe(100);
    expect(b.resistances.cold.effectivePct).toBe(75);
    expect(b.resistances.cold.overcapPct).toBe(25);

    // Lightning: 60 - 60 = 0 -> uncapped 0, deficit -75
    expect(b.resistances.lightning.rawPct).toBe(0);
    expect(b.resistances.lightning.effectivePct).toBe(0);
    expect(b.resistances.lightning.overcapPct).toBe(-75);

    // Legacy 3-element average = (200+160+60)/3 - 60 = 80 -> capped 75!
    expect(b.resistances.averageElePct).toBe(75);
    expect(b.resistances.lowestEleType).toBe('lightning');
    expect(b.resistances.lowestElePct).toBe(0);
    expect(b.resistances.hasSingleElementGap).toBe(true);

    // Lightning max hit is 1/4 of Fire/Cold max hit and is marked weakest!
    expect(b.maxHits.fire.maxHit).toBe(b.maxHits.cold.maxHit);
    expect(b.maxHits.lightning.maxHit).toBeLessThan(b.maxHits.fire.maxHit! / 3);
    expect(b.maxHits.lightning.isWeakest).toBe(true);
    expect(b.maxHits.fire.isWeakest).toBe(false);
  });

  it('tracks Coal Stoker fire-to-cold/lightning sharing and Forged in Flame max fire resistance sharing', () => {
    const stoker = Object.values(tree.nodes).find((n) => n.asc === 'Smith of Kitava' && n.name === 'Coal Stoker')!;
    const forged = Object.values(tree.nodes).find((n) => n.asc === 'Smith of Kitava' && n.name === 'Forged in Flame')!;
    expect(stoker && forged).toBeTruthy();

    const smith = withConfig(
      {
        ...bareState,
        classId: 'Warrior',
        ascendancyId: 'Smith of Kitava',
        allocatedNodeIds: [stoker.id, forged.id],
      },
      {
        resistPenaltyActs: 6,
        customModLines: [
          '+140% to Fire Resistance',
          '+3% to Maximum Fire Resistance',
          '+2% to maximum all Elemental Resistances',
        ],
      },
    );

    const b = calculatePob2Breakdown(tree, gems, socketables, smith);
    // Fire: 140 - 60 = 80, cap = 75 + 3 + 2 = 80
    expect(b.resistances.fire.capPct).toBe(80);
    expect(b.resistances.fire.effectivePct).toBe(80);
    // Cold & Lightning: 50% of 140 Fire = +70 - 60 = 10%, cap = 75 + 2 (all) + 3 (Forged in Flame) = 80 (no double-count of +2 all!)
    expect(b.resistances.cold.rawPct).toBe(10);
    expect(b.resistances.cold.capPct).toBe(80);
    expect(b.resistances.lightning.rawPct).toBe(10);
    expect(b.resistances.lightning.capPct).toBe(80);
    expect(b.resistances.cold.sources.some((s) => s.category === 'derived')).toBe(true);
    expect(b.resistances.cold.maxResSources.some((s) => s.category === 'derived')).toBe(true);
  });

  it('matches legacy eleMaxHit when all three elements share the same effective resistance and armour share', () => {
    const even = withConfig(bareState, {
      resistPenaltyActs: 6,
      customModLines: ['+135% to all Elemental Resistances', '+50% of Armour also applies to Elemental Damage'],
    });
    const armoured: Pob2BuildState = {
      ...even,
      gear: { ...even.gear, body_armour: { ...even.gear.body_armour, armour: 6000 } },
    };
    const report = calculatePob2Build(tree, gems, socketables, armoured);
    const b = calculatePob2Breakdown(tree, gems, socketables, armoured);
    expect(b.maxHits.fire.maxHit).toBe(report.eleMaxHit);
    expect(b.maxHits.cold.maxHit).toBe(report.eleMaxHit);
    expect(b.maxHits.lightning.maxHit).toBe(report.eleMaxHit);
  });
});

describe('per-damage-type max hits and special PoE 2 defense rules', () => {
  it('applies PoE 2 2x Chaos damage to Energy Shield and marks Chaos Inoculation as immune', () => {
    const esBuild = withConfig(
      {
        ...bareState,
        gear: {
          ...bareState.gear,
          body_armour: { ...bareState.gear.body_armour, energyShield: 4000 },
        },
      },
      {
        resistPenaltyActs: 0,
        customModLines: ['+50% to all Elemental Resistances', '+50% to Chaos Resistance'],
      },
    );
    const b = calculatePob2Breakdown(tree, gems, socketables, esBuild);
    const life = b.pools.life.final;
    const es = b.pools.es.final;
    expect(es).toBe(4000);
    // Fire uses full Life + ES at 50% res -> 2 * (life + es)
    expect(b.maxHits.fire.hitPool).toBe(life + es);
    expect(b.maxHits.fire.maxHit).toBe(Math.round((life + es) / 0.5));
    // Chaos uses Life + ES/2 at 50% res -> 2 * (life + es/2)
    expect(b.maxHits.chaos.hitPool).toBe(Math.round(life + es / 2));
    expect(b.maxHits.chaos.maxHit).toBe(Math.round((life + es / 2) / 0.5));
    expect(b.maxHits.chaos.maxHit!).toBeLessThan(b.maxHits.fire.maxHit!);

    // With Chaos Inoculation: life = 1 override, chaos = immune (maxHit null)
    const ciNode = Object.values(tree.nodes).find((n) => !n.asc && n.name === 'Chaos Inoculation')!;
    const ci = calculatePob2Breakdown(tree, gems, socketables, { ...esBuild, allocatedNodeIds: [ciNode.id] });
    expect(ci.pools.life.final).toBe(1);
    expect(ci.pools.life.overrideValue).toBe(1);
    expect(ci.pools.life.computed).toBeGreaterThan(100);
    expect(ci.resistances.chaos.immune).toBe(true);
    expect(ci.maxHits.chaos.immune).toBe(true);
    expect(ci.maxHits.chaos.maxHit).toBeNull();
    expect(ci.maxHits.chaos.isWeakest).toBe(false);
  });

  it('applies Chaos armour rules (Dedication to Kitava / Panther Idol) to chaos max hit', () => {
    const armoured = withConfig(
      {
        ...bareState,
        gear: { ...bareState.gear, body_armour: { ...bareState.gear.body_armour, armour: 12000 } },
      },
      { resistPenaltyActs: 0, customModLines: ['+50% to Chaos Resistance'] },
    );
    const base = calculatePob2Breakdown(tree, gems, socketables, armoured);
    const withChaosArmour = calculatePob2Breakdown(
      tree,
      gems,
      socketables,
      withConfig(armoured, {
        customModLines: ['+50% to Chaos Resistance', 'Body Armour grants +100% of Armour also applies to Chaos Damage'],
      }),
    );
    expect(withChaosArmour.maxHits.chaos.armourSharePct).toBe(100);
    expect(withChaosArmour.maxHits.chaos.armourMitPct).toBeGreaterThan(0);
    expect(withChaosArmour.maxHits.chaos.maxHit!).toBeGreaterThan(base.maxHits.chaos.maxHit!);
  });

  it('shows Mysterious Lineage more life, Giant\'s Blood str halving, Sacred Rituals post-add armour, and Hulking Form small passive scaling', () => {
    const lineage = Object.values(tree.nodes).find((n) => n.asc === 'Titan' && n.name === 'Mysterious Lineage')!;
    const hulking = Object.values(tree.nodes).find((n) => n.asc === 'Titan' && n.name === 'Hulking Form')!;
    const giantsBlood = Object.values(tree.nodes).find((n) => !n.asc && n.name === "Giant's Blood")!;
    const sacred = Object.values(tree.nodes).find((n) => n.asc === 'Disciple of Varashta' && n.name === 'Sacred Rituals')!;
    const smallArmour = Object.values(tree.nodes).find(
      (n) => !n.asc && n.kind === 'small' && n.stats.some((s) => /\d+%\s+increased\s+armour/i.test(s)),
    )!;

    const state: Pob2BuildState = {
      ...bareState,
      allocatedNodeIds: [lineage.id, hulking.id, giantsBlood.id, sacred.id, smallArmour.id],
      gear: {
        ...bareState.gear,
        body_armour: { ...bareState.gear.body_armour, armour: 1000, energyShield: 2000 },
      },
    };
    const report = calculatePob2Build(tree, gems, socketables, state);
    const b = calculatePob2Breakdown(tree, gems, socketables, state);

    // Mysterious Lineage: 15% more maximum Life -> moreMult 1.15
    expect(b.pools.life.moreMult).toBeCloseTo(1.15, 2);
    expect(b.pools.life.moreSources.length).toBeGreaterThanOrEqual(1);
    expect(b.pools.life.final).toBe(report.totalLife);
    // Giant's Blood halves Str -> Life
    expect(b.pools.life.flatSources.some((s) => s.detailKo.includes('거인의 피'))).toBe(true);
    // Sacred Rituals adds ES share as postAdd after % increased Armour
    expect(b.pools.armour.postAdd).toBeGreaterThan(0);
    expect(b.pools.armour.computed + b.pools.armour.postAdd).toBe(report.totalArmour);
    // Hulking Form scales small passive incArmour by 1.5x
    expect(b.assumptions.smallPassiveEffectPct).toBe(50);
    expect(b.pools.armour.incSources.some((s) => s.detailKo.includes('×1.5'))).toBe(true);
    assertPoolReconciles(b.pools.armour, report.totalArmour, 'combined/armour');
  });

  it('tracks double chaos resistance, shield block, and enemyHitDamage changes', () => {
    const shieldBuild = withConfig(
      {
        ...bareState,
        gear: {
          ...bareState.gear,
          body_armour: { ...bareState.gear.body_armour, armour: 10000 },
          offhand: {
            ...bareState.gear.offhand,
            runeSlotKeys: ['shield', 'armour'],
            armour: 500,
          },
        },
      },
      {
        enemyHitDamage: 3500,
        customModLines: [
          '+20% to Chaos Resistance',
          'Chaos Resistance is doubled',
          '40% increased Block chance',
          '+5% to maximum Block chance',
        ],
      },
    );
    const smallHit = calculatePob2Breakdown(tree, gems, socketables, shieldBuild);
    const bigHit = calculatePob2Breakdown(tree, gems, socketables, withConfig(shieldBuild, { enemyHitDamage: 15000 }));

    expect(smallHit.resistances.chaos.additivePct).toBe(20);
    expect(smallHit.resistances.chaos.multiplier).toBe(2);
    expect(smallHit.resistances.chaos.effectivePct).toBe(40);
    expect(smallHit.block.hasShieldEquipped).toBe(true);
    expect(smallHit.block.finalPct).toBe(35); // 25 * 1.4
    expect(smallHit.block.maxBlockPct).toBe(55); // 50 + 5
    expect(bigHit.maxHits.physical.effectiveMitPct).toBeLessThan(smallHit.maxHits.physical.effectiveMitPct);
    expect(bigHit.maxHits.physical.maxHit!).toBeLessThan(smallHit.maxHits.physical.maxHit!);
  });

  it('groups source entries in canonical order with accurate subtotals for both sum and product modes', () => {
    const groupedSum = groupCalcSources(
      [
        { category: 'gearMod', sourceKo: '장비', detailKo: '투구', value: 80 },
        { category: 'base', sourceKo: '기본', detailKo: '레벨', value: 1000 },
        { category: 'gearMod', sourceKo: '장비', detailKo: '갑옷', value: 120 },
      ],
      'sum',
    );
    expect(groupedSum.map((g) => g.category)).toEqual(['base', 'gearMod']);
    expect(groupedSum[1].total).toBe(200);
    expect(groupedSum[1].entries[0].detailKo).toBe('갑옷');

    const groupedProd = groupCalcSources(
      [
        { category: 'support', sourceKo: '보조', detailKo: 'A', value: 1.3 },
        { category: 'support', sourceKo: '보조', detailKo: 'B', value: 1.2 },
      ],
      'product',
    );
    expect(groupedProd[0].total).toBeCloseTo(1.56, 4);
  });

  it('handles Korean custom maximum resistance lines without adding them to regular resistance', () => {
    const customKo = withConfig(bareState, {
      resistPenaltyActs: 0,
      customModLines: ['화염 저항 +75%', '최대 화염 저항 +3%'],
    });
    const b = calculatePob2Breakdown(tree, gems, socketables, customKo);
    expect(b.resistances.fire.rawPct).toBe(75);
    expect(b.resistances.fire.capPct).toBe(78);
    expect(b.resistances.fire.effectivePct).toBe(75);
    expect(b.resistances.fire.overcapPct).toBe(-3);
  });

  it('reflects combat condition filtering in the breakdown assumptions and totals', () => {
    const base = createInitialPob2State();
    const line = '+400 to maximum Life while on Low Life';
    const off = calculatePob2Breakdown(tree, gems, socketables, withConfig(base, { conditions: { lowLife: false }, customModLines: [line] }));
    const on = calculatePob2Breakdown(tree, gems, socketables, withConfig(base, { conditions: { lowLife: true }, customModLines: [line] }));
    expect(off.assumptions.conditionsEnabled).toBe(true);
    expect(off.assumptions.conditionalLinesSkipped).toBeGreaterThanOrEqual(1);
    expect(on.pools.life.final).toBeGreaterThan(off.pools.life.final);
    expect(on.pools.life.flatSources.some((s) => s.category === 'custom')).toBe(true);
    expect(off.pools.life.flatSources.some((s) => s.category === 'custom')).toBe(false);
  });

  it('returns clean default quest/penalty assumptions when config is absent', () => {
    const initial = states['initial:starter-tree'];
    const b = calculatePob2Breakdown(tree, gems, socketables, initial);
    expect(b.assumptions.resistPenaltyActs).toBeNull();
    expect(b.assumptions.enemyHitDamage).toBe(DEFAULT_BUILD_CONFIG.enemyHitDamage);
    expect(b.assumptions.conditionsEnabled).toBe(false);
  });

  it('clamps negative resistances at -60% and handles empty skills without throwing', () => {
    const grim = withConfig({ ...bareState, skills: [] }, {
      resistPenaltyActs: 6,
      customModLines: ['-30% to Fire Resistance', '-80% to Chaos Resistance'],
    });
    const b = calculatePob2Breakdown(tree, gems, socketables, grim);
    expect(b.resistances.fire.rawPct).toBe(-90);
    expect(b.resistances.fire.effectivePct).toBe(-60);
    expect(b.resistances.chaos.rawPct).toBe(-80);
    expect(b.resistances.chaos.effectivePct).toBe(-60);
    expect(b.maxHits.fire.maxHit).toBe(Math.round(b.ehp.hitPool / 1.6));
    expect(b.offense).toBeNull();
  });
});
