import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyCraftStep, availableEssences, craftItemText, createCraftItem, eligibleCraftMods, isCraftBase,
  createCraftTargetPreview, runCraftSimulation, type CraftItem, type CraftStep, type CraftPlan,
} from '../src/engine/craftSimEngine';
import type { CraftBase, CraftDb } from '../src/types/craftDb';
import { parsePoe2ItemText } from '../src/engine/itemParser';
import { mergeReleaseCraftDb } from '../src/services/pob2DataLoader';

const db: CraftDb = JSON.parse(readFileSync('public/data/poe2-craft-db.json', 'utf8'));
const releaseDb = mergeReleaseCraftDb(db, JSON.parse(readFileSync('public/data/poe2-release-craft-db.json', 'utf8')));
const base = (name: string) => db.bases.find(b => b.nameEn === name && isCraftBase(b))!;
const wand = base('Attuned Wand');
const bow = base('Crude Bow');
const helmet = base('Rusted Greathelm');
const ring = base('Iron Ring');
const mods = new Map(db.mods.map(m => [m.id, m]));
function make(b: CraftBase = wand, ilvl = 82) { return createCraftItem(b.id, ilvl); }
function use(item: CraftItem, step: CraftStep, seed = 123): CraftItem {
  const result = applyCraftStep(db, item, step, seed);
  if (!result.ok) throw new Error(result.error);
  return result.item;
}
function example(b = wand, ilvl = 82, full = false) {
  let item = use(use(use(make(b, ilvl), { action: 'transmute' }), { action: 'augment' }), { action: 'regal' });
  if (full) for (let i = 0; i < 3; i++) item = use(item, { action: 'exalt' }, 45 + i);
  return item;
}

describe('equipment craft steps', () => {
  it.each(['Gothic Sword', 'Hexed Blade'])('unlocks 1.0 %s bases with pob2-level-model while still rejecting explicit unavailable bases', (name) => {
    const releaseBase = releaseDb.bases.find(base => base.nameEn === name)!;
    expect(releaseBase).toMatchObject({ dataVersion: '1.0.0.3.3', probabilityModel: 'pob2-level-model', calculatorSupported: true });
    const pool = eligibleCraftMods(releaseDb, releaseBase.id, 82);
    expect(pool.length).toBeGreaterThan(100);
    expect(pool.every(mod => releaseBase.poolModIds?.includes(mod.id) && mod.level <= 82)).toBe(true);
    const target = pool.find(mod => mod.id === 'LocalIncreasedPhysicalDamagePercent8') ?? pool[0];
    expect(target.tier).toBe(1);
    expect(eligibleCraftMods(releaseDb, releaseBase.id, Math.max(1, target.level - 1)).map(mod => mod.id)).not.toContain(target.id);
    const sameGroup = pool.find(mod => mod.group === target.group && mod.id !== target.id)!;
    expect(() => createCraftTargetPreview(releaseDb, releaseBase.id, 82, [target.id, sameGroup.id]))
      .toThrow('같이 장착할 수 없는');
    const preview = createCraftTargetPreview(releaseDb, releaseBase.id, 82, [target.id]);
    const raw = craftItemText(releaseDb, preview);
    expect(raw).toContain(`Item Class: ${releaseBase.itemClass}`);
    expect(raw).toContain(name);
    expect(raw).not.toMatch(/\(-?\d+(?:\.\d+)?--?\d/);
    expect(applyCraftStep(releaseDb, createCraftItem(releaseBase.id, 82), { action: 'transmute' }, 1).ok).toBe(true);
    const sim = runCraftSimulation(releaseDb, {
      item: createCraftItem(releaseBase.id, 82),
      steps: [{ action: 'transmute' }],
      targetModIds: [target.id],
      trials: 1000,
      seed: 1,
    });
    expect(sim.trials).toBe(1000);

    const unavailableDb: CraftDb = {
      ...releaseDb,
      bases: releaseDb.bases.map(b => b.id === releaseBase.id ? { ...b, probabilityModel: 'unavailable', calculatorSupported: false } : b),
    };
    expect(applyCraftStep(unavailableDb, createCraftItem(releaseBase.id, 82), { action: 'transmute' }, 1))
      .toMatchObject({ ok: false, error: expect.stringContaining('검증된 기본 화폐') });
    expect(() => runCraftSimulation(unavailableDb, { item: createCraftItem(releaseBase.id, 82), steps: [{ action: 'transmute' }],
      targetModIds: [target.id], trials: 1000, seed: 1 })).toThrow('결과 가중치');
  });

  it('uses the 1.0 pool for a previous base with unlocked pob2-level-model and calculator compatibility', () => {
    const releaseWand = releaseDb.bases.find(base => base.nameEn === 'Attuned Wand')!;
    expect(releaseWand).toMatchObject({ dataVersion: '1.0.0.3.3', calculatorSupported: true, probabilityModel: 'pob2-level-model' });
    expect(releaseWand.poolModIds).toContain('MoreSpellDamageOnWeapon1');
    expect(eligibleCraftMods(releaseDb, releaseWand.id, 82).map(mod => mod.id)).not.toContain('not-a-release-mod');
  });

  it('ranks 1.0 tiers within each modifier series instead of across its exclusion group', () => {
    const releaseWand = releaseDb.bases.find(base => base.nameEn === 'Attuned Wand')!;
    const pool = new Map(eligibleCraftMods(releaseDb, releaseWand.id, 82).map(mod => [mod.id, mod]));

    for (const id of [
      'GlobalSpellGemsLevelWeaponPrefix3',
      'GlobalChaosSpellGemsLevelWeaponPrefix4',
      'GlobalColdSpellGemsLevelWeaponPrefix4',
      'GlobalFireSpellGemsLevelWeaponPrefix4',
      'GlobalLightningSpellGemsLevelWeaponPrefix4',
      'GlobalPhysicalSpellGemsLevelWeaponPrefix4',
    ]) {
      expect(pool.get(id), id).toMatchObject({ tier: 1 });
    }
    expect(pool.get('GlobalColdSpellGemsLevelWeaponPrefix3')).toMatchObject({ tier: 2 });
  });

  it('uses the first matching spawn key including a zero and enforces ilvl', () => {
    const tags = new Set(wand.tags);
    const pool = eligibleCraftMods(db, wand.id, 12);
    expect(pool.length).toBeGreaterThan(0);
    for (const m of pool) {
      expect(m.level).toBeLessThanOrEqual(12);
      expect(m.weightVal[m.weightKey.findIndex(k => tags.has(k))]).toBeGreaterThan(0);
    }
    const blocked = db.mods.filter(m => m.weightKey.some((k, i) => tags.has(k) && m.weightVal[i] > 0)
      && m.weightVal[m.weightKey.findIndex(k => tags.has(k))] === 0);
    for (const m of blocked) expect(pool.some(x => x.id === m.id)).toBe(false);
    expect(isCraftBase(db.bases.find(b => b.nameEn === 'Time-Lost Ruby')!)).toBe(false);
    expect(eligibleCraftMods(db, 'unknown', 12)).toEqual([]);
  });

  it('keeps old states intact, charges only successful operations, and enforces magic and rare caps', () => {
    const initial = make();
    expect(applyCraftStep(db, initial, { action: 'exalt' }, 1).ok).toBe(false);
    const magic = use(use(initial, { action: 'transmute' }), { action: 'augment' });
    expect(magic.rarity).toBe('Magic');
    expect(new Set(magic.mods.map(m => mods.get(m.modId)?.type)).size).toBe(2);
    expect(applyCraftStep(db, magic, { action: 'augment' }, 1).ok).toBe(false);
    expect(initial.mods).toEqual([]); expect(initial.spent).toEqual({});
    const full = example(wand, 82, true);
    expect(full.mods.filter(m => mods.get(m.modId)?.type === 'Prefix')).toHaveLength(3);
    expect(new Set(full.mods.map(m => mods.get(m.modId)?.group)).size).toBe(6);
    const spent = { ...full.spent };
    expect(applyCraftStep(db, full, { action: 'exalt' }, 1).ok).toBe(false);
    expect(full.spent).toEqual(spent);
  });

  it('honours currency modifier level floors', () => {
    const perfect = use(make(), { action: 'transmute', tier: 'perfect' });
    expect(mods.get(perfect.mods[0].modId)!.level).toBeGreaterThanOrEqual(70);
    const aug = use(perfect, { action: 'augment', tier: 'greater' });
    expect(mods.get(aug.mods[1].modId)!.level).toBeGreaterThanOrEqual(44);
    const rare = use(aug, { action: 'regal', tier: 'perfect' });
    expect(mods.get(rare.mods[2].modId)!.level).toBeGreaterThanOrEqual(50);
    expect(applyCraftStep(db, make(wand, 10), { action: 'transmute', tier: 'greater' }, 1).ok).toBe(false);
  });

  it('targets removal only on chaos; exalt and annul respect the selected side', () => {
    const full = example(wand, 82, true);
    const annul = use(full, { action: 'annul', omen: 'prefix' });
    expect(annul.mods).toHaveLength(5);
    expect(annul.mods.filter(m => mods.get(m.modId)?.type === 'Prefix')).toHaveLength(2);
    expect(use(annul, { action: 'exalt', omen: 'prefix' }).spent['Omen of Sinistral Exaltation']).toBe(1);
    const rare = example();
    const prevSuffix = rare.mods.filter(m => mods.get(m.modId)?.type === 'Suffix');
    const rolls = Array.from({ length: 40 }, (_, seed) => use(rare, { action: 'chaos', omen: 'suffix' }, seed));
    expect(rolls.every(item => item.mods.length === rare.mods.length && item.spent['Omen of Dextral Erasure'] === 1)).toBe(true);
    expect(rolls.some(item => item.mods.filter(m => mods.get(m.modId)?.type === 'Suffix').length < prevSuffix.length)).toBe(true);
  });

  it('resolves slot-specific essence IDs and frees a compatible slot on a full rare', () => {
    const common = availableEssences(db, wand).find(e => e.nameEn === 'Essence of Alacrity')!;
    const result = use(use(make(), { action: 'transmute' }), { action: 'essence', essenceId: common.id });
    expect(result.rarity).toBe('Rare');
    expect(result.mods.map(m => m.modId)).toContain(common.mods.Wand);
    const perfect = availableEssences(db, wand).find(e => e.nameEn === 'Perfect Essence of Alacrity')!;
    for (let seed = 0; seed < 20; seed++) {
      const rare = use(example(wand, 82, true), { action: 'essence', essenceId: perfect.id }, seed);
      expect(rare.mods.map(m => m.modId)).toContain(perfect.mods.Wand);
      expect(rare.mods).toHaveLength(6);
    }
    expect(availableEssences(db, helmet).find(e => e.nameEn === 'Essence of Enhancement')).toBeDefined();
    expect(availableEssences(db, helmet).some(e => e.nameEn === 'Essence of Delirium')).toBe(false);
  });

  it.each([
    ['Essence of Hysteria', 'Rusted Greathelm'], ['Essence of Horror', 'Stocky Mitts'],
    ['Essence of Insanity', 'Rawhide Belt'], ['Essence of the Breach', 'Iron Ring'],
  ])('applies %s to a rare %s with the pinned slot modifier', (name, baseName) => {
    const b = base(baseName);
    const essence = availableEssences(db, b).find(e => e.nameEn === name)!;
    expect(essence).toBeDefined();
    const step: CraftStep = { action: 'essence', essenceId: essence.id };
    const full = example(b, 82, true);
    const result = use(full, step);
    expect(result.mods.map(m => m.modId)).toContain(essence.mods[b.slot]);
    expect(result.mods).toHaveLength(6);
    expect(result.spent[name]).toBe(1);
    expect(applyCraftStep(db, use(make(b), { action: 'transmute' }), step, 42).ok).toBe(false);
    expect(availableEssences(db, wand).some(e => e.id === essence.id)).toBe(false);
  });

  it('forces two distinct enchantments on a belt with the Insanity suffix', () => {
    const belt = base('Rawhide Belt');
    const essence = availableEssences(db, belt).find(e => e.nameEn === 'Essence of Insanity')!;
    const original = use(example(belt), { action: 'essence', essenceId: essence.id });
    for (let seed = 0; seed < 32; seed++) {
      const corrupted = use(original, { action: 'vaal' }, seed);
      expect(corrupted.corrupted).toBe(true);
      expect(corrupted.enchant).toHaveLength(2);
      expect(new Set(corrupted.enchant.map(line => line.replace(/\d+/g, '#'))).size).toBe(2);
      expect(corrupted.mods).toEqual(original.mods);
      expect(corrupted.spent['Vaal Orb']).toBe(1);
      expect(craftItemText(db, corrupted).match(/ \(enchant\)/g)).toHaveLength(2);
    }
    expect(original.corrupted).toBe(false);
  });

  it('omits corrupted essences whose slot or guaranteed modifier is missing in the pin', () => {
    const body = db.bases.find(b => isCraftBase(b) && b.slot === 'Body Armour')!;
    for (const name of ['Essence of Delirium', 'Essence of the Abyss']) {
      const essence = db.essences.find(e => e.nameEn === name)!;
      expect(availableEssences(db, body)).not.toContain(essence);
      const rare = example(body);
      const attempt = applyCraftStep(db, rare, { action: 'essence', essenceId: essence.id }, 42);
      expect(attempt).toMatchObject({ ok: false, error: expect.stringContaining('데이터') });
      expect(rare.spent[name]).toBeUndefined();
    }
  });

  it('replaces and fractures the marked mod once; annul, divine and chaos preserve its roll', () => {
    const rare = example(bow, 60, true);
    const forged = use(rare, { action: 'forgemark', markedModId: rare.mods[0].modId });
    const fixed = forged.mods.find(m => m.fractured)!;
    expect(fixed).toBeTruthy();
    expect(forged.spent['Crimson Iron']).toBe(1);
    for (const action of ['annul', 'chaos', 'divine'] as const) {
      const next = use(forged, { action });
      expect(next.mods).toContainEqual(fixed);
    }
    expect(applyCraftStep(db, forged, { action: 'forgemark', markedModId: fixed.modId }, 1).ok).toBe(false);
  });

  it.each([['komaki', bow], ['eldra', helmet], ['rithva', ring], ['sevira', ring]] as const)('does not invent a %s bloodvial pool at endgame', (vial, b) => {
    const rare = example(b, 82, true);
    const target = rare.mods.find(m => mods.get(m.modId)?.type === 'Suffix')!;
    expect(applyCraftStep(db, rare, { action: 'forgemark', markedModId: target.modId, vial }, 1))
      .toMatchObject({ ok: false, error: expect.stringContaining('확률') });
    expect(applyCraftStep(db, rare, { action: 'forgemark', markedModId: target.modId }, 1).ok).toBe(false);
  });

  it('locks corruption and materializes all four modeled outcomes from the same seed stream', () => {
    const item = example(helmet, 82, true);
    const outcomes = Array.from({ length: 70 }, (_, seed) => use(item, { action: 'vaal' }, seed));
    expect(outcomes.some(i => i.sockets === 1)).toBe(true);
    expect(outcomes.some(i => i.enchant.length > 0)).toBe(true);
    expect(outcomes.some(i => i.corruption === '무작위 옵션 교체')).toBe(true);
    expect(outcomes.some(i => i.corruption === '타락 (추가 변화 없음)')).toBe(true);
    for (const corrupted of outcomes) {
      expect(corrupted.corrupted).toBe(true);
      expect(applyCraftStep(db, corrupted, { action: 'chaos' }, 21).ok).toBe(false);
      const raw = craftItemText(db, corrupted);
      expect(raw).not.toMatch(/\(-?\d+-\d+\)/);
      expect(parsePoe2ItemText(raw)).toMatchObject({ baseType: helmet.nameEn, itemLevel: 82, corrupted: true });
    }
  });
});

it('replays seeded plans, reports partial spend on blocked trials, and propagates unknown prices', () => {
  const plan: CraftPlan = { item: make(wand, 1), steps: [{ action: 'transmute' }], trials: 1000, seed: 881,
    targetModIds: [eligibleCraftMods(db, wand.id, 1)[0].id], prices: { 'orb of transmutation': 0.3 } };
  const got = runCraftSimulation(db, plan);
  expect(got.hits).toBeGreaterThan(0);
  expect(got.expectedCostEx).toBeCloseTo(0.3 / got.hitProbability);
  expect(runCraftSimulation(db, plan)).toEqual(got);
  const missing = runCraftSimulation(db, { ...plan, prices: {} });
  expect(missing.expectedCostEx).toBeNull(); expect(missing.missingPrices).toEqual(['Orb of Transmutation']);
  const bad = runCraftSimulation(db, { ...plan, steps: [...plan.steps, { action: 'exalt' }] });
  expect(bad.invalidTrials).toBe(1000); expect(bad.hits).toBe(0);
  expect(bad.averageSpent).toEqual({ 'Orb of Transmutation': 1 });
});

it('rejects impossible goals before interpreting zero hits as a probability', () => {
  const plan: CraftPlan = { item: make(wand, 1), steps: [{ action: 'transmute' }],
    trials: 1000, seed: 1, targetModIds: ['Intelligence2'] };
  expect(() => runCraftSimulation(db, plan)).toThrow('생성할 수 없는 목표');
  expect(() => runCraftSimulation(db, { ...plan, item: make(wand, 82), targetModIds: ['Intelligence1', 'Intelligence2'] }))
    .toThrow('같이 장착할 수 없는');
  const exclusive = db.essences.find(e => e.nameEn === 'Essence of Horror')!;
  const gloves = { ...make(base('Stocky Mitts')), rarity: 'Rare' as const,
    mods: [{ modId: 'Intelligence1', fractured: false, lines: ['+6 to Intelligence'] }] };
  const targetModIds = [exclusive.mods.Gloves];
  expect(() => runCraftSimulation(db, { ...plan, item: gloves, targetModIds })).toThrow('생성할 수 없는 목표');
  expect(runCraftSimulation(db, { ...plan, item: gloves, targetModIds, steps: [{ action: 'essence', essenceId: exclusive.id }] }).hits).toBe(1000);
});
