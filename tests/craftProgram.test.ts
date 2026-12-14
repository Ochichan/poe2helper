import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  compareCraftStrategies,
  runCraftProgramSimulation,
  type CraftProgramNode,
} from '../src/engine/craftProgramEngine';
import {
  applyCraftStep,
  createCraftItem,
  eligibleCraftMods,
  getCraftDbMod,
} from '../src/engine/craftSimEngine';
import { mergeReleaseCraftDb } from '../src/services/pob2DataLoader';
import type { CraftDb, ReleaseCraftDb } from '../src/types/craftDb';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const legacyDb: CraftDb = read('public/data/poe2-craft-db.json');
const releaseCraft: ReleaseCraftDb = read('public/data/poe2-release-craft-db.json');
const releaseDb = mergeReleaseCraftDb(legacyDb, releaseCraft);

const wand = releaseDb.bases.find((b) => b.nameEn === 'Attuned Wand')!;

const PRICES: Record<string, number> = {
  'orb of transmutation': 0.2,
  'orb of augmentation': 0.2,
  'regal orb': 0.5,
  'exalted orb': 1,
  'chaos orb': 14.5,
  'orb of annulment': 38,
  'fracturing orb': 85,
  'omen of sinistral exaltation': 120,
  'omen of dextral exaltation': 120,
  'omen of whittling': 420,
  'greater essence of sorcery': 18,
  'perfect essence of sorcery': 90,
  'essence of sorcery': 5,
  'lesser essence of sorcery': 2,
};

describe('fracture, omen of whittling, conditional loop DSL, and 4-strategy comparator', () => {
  it('supports Fracturing Orb on >=4-mod rares and blocks <4 mods or already fractured items', () => {
    let item = createCraftItem(wand.id, 82);
    for (const [idx, action] of (['transmute', 'augment', 'regal'] as const).entries()) {
      const res = applyCraftStep(releaseDb, item, { action }, 10 + idx);
      if (!res.ok) throw new Error(res.error);
      item = res.item;
    }
    expect(item.mods).toHaveLength(3);
    expect(applyCraftStep(releaseDb, item, { action: 'fracture' }, 1)).toMatchObject({
      ok: false,
      error: expect.stringContaining('4개 이상'),
    });

    const exRes = applyCraftStep(releaseDb, item, { action: 'exalt' }, 99);
    if (!exRes.ok) throw new Error(exRes.error);
    item = exRes.item;
    expect(item.mods).toHaveLength(4);

    const fracRes = applyCraftStep(releaseDb, item, { action: 'fracture' }, 5);
    if (!fracRes.ok) throw new Error(fracRes.error);
    expect(fracRes.item.mods.filter((m) => m.fractured)).toHaveLength(1);
    expect(fracRes.item.spent['Fracturing Orb']).toBe(1);

    // Cannot fracture again
    expect(applyCraftStep(releaseDb, fracRes.item, { action: 'fracture' }, 6)).toMatchObject({
      ok: false,
      error: expect.stringContaining('이미 분열된'),
    });
  });

  it('deterministically removes the lowest required-level unfractured mod with Omen of Whittling', () => {
    const pool = eligibleCraftMods(releaseDb, wand.id, 82);
    const lowMod = pool.find((m) => m.level <= 5 && m.type === 'Prefix')!;
    const highMod1 = pool.find((m) => m.level >= 70 && m.type === 'Prefix' && m.group !== lowMod.group)!;
    const highMod2 = pool.find((m) => m.level >= 65 && m.type === 'Suffix')!;
    const highMod3 = pool.find((m) => m.level >= 65 && m.type === 'Suffix' && m.group !== highMod2.group)!;

    // Even if an even lower-level mod is fractured, Whittling must skip fractured mods and remove lowMod
    const fracturedLowest = pool.find(
      (m) => m.level <= 2 && m.type === 'Suffix' && m.group !== highMod2.group && m.group !== highMod3.group,
    )!;
    const item = {
      ...createCraftItem(wand.id, 82),
      rarity: 'Rare' as const,
      mods: [
        { modId: fracturedLowest.id, lines: fracturedLowest.lines, fractured: true },
        { modId: highMod1.id, lines: highMod1.lines, fractured: false },
        { modId: lowMod.id, lines: lowMod.lines, fractured: false },
        { modId: highMod2.id, lines: highMod2.lines, fractured: false },
      ],
    };

    for (let seed = 1; seed <= 20; seed++) {
      const res = applyCraftStep(releaseDb, item, { action: 'chaos', omen: 'whittling' }, seed);
      if (!res.ok) throw new Error(res.error);
      expect(res.item.mods.some((m) => m.modId === fracturedLowest.id && m.fractured)).toBe(true);
      expect(res.item.mods.some((m) => m.modId === highMod1.id)).toBe(true);
      expect(res.item.mods.some((m) => m.modId === highMod2.id)).toBe(true);
      expect(res.item.spent['Chaos Orb']).toBe(1);
      expect(res.item.spent['Omen of Whittling']).toBe(1);
    }
    const zeroedRoll = applyCraftStep(
      releaseDb,
      item,
      { action: 'chaos', omen: 'whittling' },
      1,
      { [lowMod.id]: 0 },
    );
    if (!zeroedRoll.ok) throw new Error(zeroedRoll.error);
    expect(zeroedRoll.item.mods.some((m) => m.modId === lowMod.id)).toBe(false);

    // Whittling rejected on non-chaos actions
    expect(applyCraftStep(releaseDb, item, { action: 'exalt', omen: 'whittling' }, 1)).toMatchObject({
      ok: false,
      error: expect.stringContaining('카오스 오브'),
    });
  });

  it('executes repeat_until and if_else conditional DSL programs with P50/P90 quantiles and safety caps', () => {
    const target = eligibleCraftMods(releaseDb, wand.id, 60).find(
      (m) => m.id === 'IncreasedCastSpeed5',
    )!;

    const program: CraftProgramNode[] = [
      { kind: 'step', step: { action: 'transmute' } },
      {
        kind: 'if_else',
        condition: { type: 'has_all_targets' },
        thenBody: [],
        elseBody: [{ kind: 'step', step: { action: 'augment' } }],
      },
      { kind: 'step', step: { action: 'regal' } },
      {
        kind: 'repeat_until',
        condition: { type: 'has_all_targets' },
        maxIterations: 40,
        body: [
          {
            kind: 'if_else',
            condition: { type: 'mod_count_lt', count: 4 },
            thenBody: [{ kind: 'step', step: { action: 'exalt' } }],
            elseBody: [{ kind: 'step', step: { action: 'chaos' } }],
          },
        ],
      },
    ];

    const res = runCraftProgramSimulation(releaseDb, {
      item: createCraftItem(wand.id, 60),
      program,
      targetModIds: [target.id],
      trials: 250,
      seed: 42,
      prices: PRICES,
    });

    expect(res.trials).toBe(250);
    expect(res.hits).toBeGreaterThan(0);
    expect(res.invalidTrials).toBe(0);
    expect(res.expectedCostEx).not.toBeNull();
    expect(res.p50CostEx).not.toBeNull();
    expect(res.p90CostEx).not.toBeNull();
    expect(res.p90CostEx!).toBeGreaterThanOrEqual(res.p50CostEx!);

    // Infinite-loop safety cap: maxIterations: 99999 must terminate cleanly at <= 250 ops/trial
    const runaway: CraftProgramNode[] = [
      { kind: 'step', step: { action: 'transmute' } },
      { kind: 'step', step: { action: 'augment' } },
      { kind: 'step', step: { action: 'regal' } },
      {
        kind: 'repeat_until',
        condition: { type: 'rarity_is', rarity: 'Normal' }, // impossible condition once Rare
        maxIterations: 99999,
        body: [{ kind: 'step', step: { action: 'chaos' } }],
      },
    ];
    const capped = runCraftProgramSimulation(releaseDb, {
      item: createCraftItem(wand.id, 60),
      program: runaway,
      targetModIds: [target.id],
      trials: 100,
      seed: 7,
      prices: PRICES,
    });
    expect(capped.avgOperationsPerTrial).toBeLessThanOrEqual(250);
  });

  it('compares all 4 crafting strategies on a 1.0 base and recommends the cheapest viable path', () => {
    const rows = compareCraftStrategies(releaseDb, {
      baseId: wand.id,
      ilvl: 60,
      targetModIds: ['MoreSpellDamageOnWeapon6', 'IncreasedCastSpeed5'],
      prices: PRICES,
      trials: 200,
      seed: 77,
    });

    expect(rows).toHaveLength(4);
    expect(new Set(rows.map((r) => r.strategyId))).toEqual(
      new Set(['chaos_spam', 'essence_exalt', 'fracture_roll', 'omen_guided']),
    );
    expect(rows.every((r) => r.applicable)).toBe(true);
    expect(rows.filter((r) => r.isRecommended)).toHaveLength(1);
    for (const row of rows) {
      expect(row.missingPrices).toEqual([]);
      if (row.expectedCostEx !== null) {
        expect(row.p50CostEx).not.toBeNull();
        expect(row.p90CostEx).not.toBeNull();
        expect(row.p90CostEx!).toBeGreaterThanOrEqual(row.p50CostEx!);
      }
    }
    // Verify getCraftDbMod resolves 1.0 essence-exclusive mods too
    expect(getCraftDbMod(releaseDb, 'EssenceSpellSkillLevel1HPrefix1')).toBeDefined();
  });

  it('skips fracture_roll for 1-target crafts instead of inflating a 100% zero-roll hit rate', () => {
    const rows = compareCraftStrategies(releaseDb, {
      baseId: wand.id,
      ilvl: 60,
      targetModIds: ['IncreasedCastSpeed5'],
      prices: PRICES,
      trials: 200,
      seed: 77,
    });
    const frac = rows.find((r) => r.strategyId === 'fracture_roll')!;
    expect(frac.applicable).toBe(false);
    expect(frac.isRecommended).toBe(false);
    expect(frac.skipReason).toContain('2개 이상');
  });
});
