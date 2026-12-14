import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  calculateDeterministicCraftOdds,
  findOptimalCraftIlvl,
  modWeight,
} from '../src/engine/craftProbability';
import { eligibleCraftMods } from '../src/engine/craftSimEngine';
import { mergeReleaseCraftDb } from '../src/services/pob2DataLoader';
import type { CraftDb, ReleaseCraftDb } from '../src/types/craftDb';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const legacyDb: CraftDb = read('public/data/poe2-craft-db.json');
const releaseCraft: ReleaseCraftDb = read('public/data/poe2-release-craft-db.json');
const releaseDb = mergeReleaseCraftDb(legacyDb, releaseCraft);

const wand = releaseDb.bases.find((b) => b.nameEn === 'Attuned Wand')!;
const wandPool = new Map(eligibleCraftMods(releaseDb, wand.id, 100).map((m) => [m.id, m]));

const PRICES: Record<string, number> = {
  'orb of transmutation': 0.2,
  'orb of augmentation': 0.2,
  'regal orb': 0.5,
  'exalted orb': 1,
  'chaos orb': 14.5,
  'greater chaos orb': 45,
  'perfect chaos orb': 180,
  'omen of sinistral exaltation': 120,
  'omen of dextral exaltation': 120,
  'greater essence of sorcery': 18,
};

describe('deterministic craft probability & optimal ilvl advisor', () => {
  it('computes modWeight with level-decay and supports custom weight overrides by ID or group', () => {
    const mod = wandPool.get('GlobalSpellGemsLevelWeaponPrefix3')!;
    expect(mod.level).toBe(60);
    expect(modWeight(mod)).toBeCloseTo(1 / (1 + Math.floor(60 / 10)), 8);
    expect(modWeight(mod, { [mod.id]: 12.5 })).toBe(12.5);
    expect(modWeight(mod, { [mod.group]: 7.25 })).toBe(7.25);
    // ID takes precedence over group
    expect(modWeight(mod, { [mod.id]: 99, [mod.group]: 7.25 })).toBe(99);
  });

  it('computes analytical hit odds, 63%/90% confidence attempts, and currency floor effects', () => {
    const targetId = 'GlobalSpellGemsLevelWeaponPrefix3';
    const normalChaos = calculateDeterministicCraftOdds(releaseDb, {
      baseId: wand.id,
      ilvl: 82,
      targetModIds: [targetId],
      method: 'chaos',
      tier: 'normal',
      prices: PRICES,
    });
    const perfectChaos = calculateDeterministicCraftOdds(releaseDb, {
      baseId: wand.id,
      ilvl: 82,
      targetModIds: [targetId],
      method: 'chaos',
      tier: 'perfect',
      prices: PRICES,
    });
    const greaterChaos = calculateDeterministicCraftOdds(releaseDb, {
      baseId: wand.id,
      ilvl: 82,
      targetModIds: [targetId],
      method: 'chaos',
      tier: 'greater',
      prices: PRICES,
    });

    expect(normalChaos.singleAttemptProbability).toBeGreaterThan(0);
    expect(normalChaos.singleAttemptProbability).toBeLessThan(1);
    expect(normalChaos.expectedAttempts).toBeCloseTo(1 / normalChaos.singleAttemptProbability, 6);
    expect(normalChaos.confidence63Attempts).toBe(
      Math.ceil(Math.log(1 - 0.632) / Math.log(1 - normalChaos.singleAttemptProbability)),
    );
    expect(normalChaos.confidence90Attempts).toBe(
      Math.ceil(Math.log(0.1) / Math.log(1 - normalChaos.singleAttemptProbability)),
    );
    expect(normalChaos.expectedCostEx).toBeCloseTo(normalChaos.expectedAttempts! * 14.5, 4);
    expect(normalChaos.confidence90CostEx).toBeCloseTo(normalChaos.confidence90Attempts! * 14.5, 4);

    // Greater (floor 35) and Perfect (floor 50) exclude low-level diluting mods -> strictly higher single-hit prob
    expect(greaterChaos.poolSize).toBeLessThan(normalChaos.poolSize);
    expect(perfectChaos.poolSize).toBeLessThan(greaterChaos.poolSize);
    expect(greaterChaos.singleAttemptProbability).toBeGreaterThan(normalChaos.singleAttemptProbability);
    expect(perfectChaos.singleAttemptProbability).toBeGreaterThan(greaterChaos.singleAttemptProbability);
  });

  it('handles matchTierOrBetter, transmute_augment, essence, and omen prefix/suffix filtering', () => {
    const coldT2 = 'GlobalColdSpellGemsLevelWeaponPrefix3'; // +3 Cold Spell (iLv 48)
    const exactOnly = calculateDeterministicCraftOdds(releaseDb, {
      baseId: wand.id,
      ilvl: 82,
      targetModIds: [coldT2],
      method: 'omen_prefix',
      matchTierOrBetter: false,
      prices: PRICES,
    });
    const tierOrBetter = calculateDeterministicCraftOdds(releaseDb, {
      baseId: wand.id,
      ilvl: 82,
      targetModIds: [coldT2],
      method: 'omen_prefix',
      matchTierOrBetter: true,
      prices: PRICES,
    });
    expect(tierOrBetter.targetPoolWeight).toBeGreaterThan(exactOnly.targetPoolWeight);
    expect(tierOrBetter.singleAttemptProbability).toBeGreaterThan(exactOnly.singleAttemptProbability);

    // Suffix omen cannot hit a Prefix target
    const wrongOmen = calculateDeterministicCraftOdds(releaseDb, {
      baseId: wand.id,
      ilvl: 82,
      targetModIds: [coldT2],
      method: 'omen_suffix',
      prices: PRICES,
    });
    expect(wrongOmen.singleAttemptProbability).toBe(0);

    // Transmute + Augment for 1 Prefix + 1 Suffix
    const magicPair = calculateDeterministicCraftOdds(releaseDb, {
      baseId: wand.id,
      ilvl: 82,
      targetModIds: ['GlobalSpellGemsLevelWeaponPrefix3', 'IncreasedCastSpeed5'],
      method: 'transmute_augment',
      prices: PRICES,
    });
    expect(magicPair.singleAttemptProbability).toBeGreaterThan(0);
    expect(magicPair.unitCostEx).toBeCloseTo(0.4, 5);

    // Essence guaranteeing MoreSpellDamageOnWeapon6
    const essence = releaseDb.essences.find((e) => e.nameEn === 'Greater Essence of Sorcery')!;
    const essenceResult = calculateDeterministicCraftOdds(releaseDb, {
      baseId: wand.id,
      ilvl: 82,
      targetModIds: ['MoreSpellDamageOnWeapon6'],
      method: 'essence',
      essenceId: essence.id,
      prices: PRICES,
    });
    expect(essenceResult.singleAttemptProbability).toBe(1);
    expect(essenceResult.expectedAttempts).toBe(1);
    expect(essenceResult.expectedCostEx).toBe(18);
  });

  it('increases hit odds when customWeights boost the target mod', () => {
    const targetId = 'GlobalSpellGemsLevelWeaponPrefix3';
    const baseline = calculateDeterministicCraftOdds(releaseDb, {
      baseId: wand.id,
      ilvl: 82,
      targetModIds: [targetId],
      method: 'exalt',
    });
    const boosted = calculateDeterministicCraftOdds(releaseDb, {
      baseId: wand.id,
      ilvl: 82,
      targetModIds: [targetId],
      method: 'exalt',
      customWeights: { [targetId]: 50 },
    });
    expect(boosted.singleAttemptProbability).toBeGreaterThan(baseline.singleAttemptProbability);
  });

  it('detects optimal ilvl sweet-spot on a real 1.0 base and quantifies excluded diluting mods', () => {
    const advice = findOptimalCraftIlvl(
      releaseDb,
      wand.id,
      ['GlobalSpellGemsLevelWeaponPrefix3', 'IncreasedCastSpeed5'],
      { currentIlvl: 82, method: 'chaos' },
    );

    expect(advice.minRequiredIlvl).toBe(60);
    expect(advice.optimalIlvl).toBe(60);
    expect(advice.optimalIlvl).toBeLessThan(advice.currentIlvl);
    expect(advice.optimalProbability).toBeGreaterThan(advice.currentProbability);
    expect(advice.improvementPct).toBeGreaterThan(0);
    expect(advice.excludedDilutingModsCount).toBeGreaterThan(0);
    expect(advice.excludedModSamples.length).toBeGreaterThan(0);
    expect(advice.curve[0].ilvl).toBe(60);
    expect(advice.curve[advice.curve.length - 1].ilvl).toBe(100);
    expect(advice.curve[0].poolSize).toBeLessThan(advice.curve[advice.curve.length - 1].poolSize);
  });
});
