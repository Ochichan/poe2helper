import { describe, expect, it } from 'vitest';
import {
  compareVerifiableItemStats,
  extractVerifiableItemStats,
  findPartialBudgetCombinations,
  parseShopCartPaste,
  quotePriceEx,
  similarListingUrl,
} from '../src/engine/shopCart';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import type { ListingCandidate } from '../src/engine/listingSearch';
import type { EquippedGearSlot } from '../src/types/pob2';

const currentHelmet: EquippedGearSlot = {
  slotId: 'helmet', slotKo: '투구', runeSlotKeys: [], nameKo: '현재 투구', baseType: 'Greathelm', itemLevel: 80,
  armour: 100, maxSockets: 0, socketedIds: [], modLines: ['+80 to maximum Life', '+25% to Fire Resistance'],
};

describe('AI shop cart quote parsing', () => {
  it('takes a copied Divine note out of the item while retaining the real quote', () => {
    const parsed = parseShopCartPaste(`Item Class: Helmets
Rarity: Rare
Storm Crown
Greathelm
--------
+100 to maximum Life
--------
Note: ~price 1.5 divine`);

    expect(parsed.price).toMatchObject({ amount: 1.5, currency: 'divine' });
    expect(parsed.itemText).not.toContain('~price');
    expect(parsed.itemText).toContain('+100 to maximum Life');
    expect(quotePriceEx(1.5, 'divine', 100)).toBe(150);
    expect(quotePriceEx(1.5, 'divine', null)).toBeNull();
  });

  it('accepts an explicit Ex prefix and rejects ambiguous multi-item pastes', () => {
    const parsed = parseShopCartPaste(`@12.25 Ex
Item Class: Helmets
Rarity: Rare
Storm Crown
Greathelm`);
    expect(parsed.price).toMatchObject({ amount: 12.25, currency: 'ex' });
    expect(parsed.itemText.startsWith('Item Class:')).toBe(true);
    expect(() => parseShopCartPaste(`${parsed.itemText}\nItem Class: Boots\nRarity: Rare\nFleet Steps\nBoots`)).toThrow('하나만');
  });
});

describe('transparent copied-item stat comparison', () => {
  it('keeps ranges positive and excludes metadata and numbered names', () => {
    const stats = extractVerifiableItemStats(`Item Class: Wands
Rarity: Rare
Version 2
Advanced Wand
--------
Item Level: 82
Implicits: 0
Physical Damage: 22-30
+3 to Level of all Spell Skills`);

    expect(stats.map((stat) => stat.values)).toEqual([[22, 30], [3]]);
    expect(stats.some((stat) => stat.label.includes('Item Level'))).toBe(false);
  });

  it('reports only raw slot values and arithmetic differences', () => {
    const diffs = compareVerifiableItemStats(currentHelmet, `Item Class: Helmets
Rarity: Rare
Quoted Crown
Greathelm
--------
Armour: 130
--------
+100 to maximum Life
+10% to Cold Resistance`);

    expect(diffs.find((row) => row.key.includes('maximum life'))).toMatchObject({ before: [80], after: [100], delta: [20] });
    expect(diffs.find((row) => row.key.includes('armour'))).toMatchObject({ before: [100], after: [130], delta: [30] });
    expect(diffs.every((row) => !/dps|ehp/i.test(row.label))).toBe(true);
  });

  it('uses only confirmed player-positive lines for partial-build shortlists', () => {
    const base = { league: 'Test', observedAt: '2026-12-14T00:00:00.000Z', priceEx: 1 };
    const listings: ListingCandidate[] = [
      { ...base, id: 'life', slotId: 'helmet', rawText: 'Item Class: Helmets\nRarity: Rare\nLife Crown\nGreathelm\n+100 to maximum Life' },
      { ...base, id: 'minion', slotId: 'gloves', rawText: 'Item Class: Gloves\nRarity: Rare\nMinion Grip\nGloves\n100% increased Minion Damage' },
    ];
    const state = createAppStartupPob2State();
    // A life gain alone must not outrank loss of the starting helmet's defences.
    expect(findPartialBudgetCombinations(state, listings, { budgetEx: 2, objective: 'balanced' })).toEqual([]);
    state.gear.helmet = { ...currentHelmet, armour: undefined, modLines: ['최대 생명력 +80'] };
    const result = findPartialBudgetCombinations(state, listings, { budgetEx: 2, objective: 'balanced' });
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((combo) => combo.picks.some((pick) => pick.listingId === 'life'))).toBe(true);
    expect(result.every((combo) => combo.picks.every((pick) => pick.listingId !== 'minion'))).toBe(true);
  });
});

it('opens an equivalent public search without copying a seller or a private note', () => {
  const rawText = 'Item Class: Helmets\nRarity: Rare\nSun Crown\nGreathelm\n--------\n+100 to maximum Life\nNote: private';
  const link = similarListingUrl({ rawText, id: 'secret', league: 'Standard', slotId: 'helmet', priceEx: 1, observedAt: '' }, false);
  const data = JSON.parse(new URL(link).searchParams.get('q')!);
  expect(data.query.type).toBe('Greathelm');
  expect(data.query.stats[0].filters).toContainEqual({ id: 'pseudo.pseudo_total_life', disabled: false, value: { min: 100 } });
  expect(link).not.toMatch(/secret|private/);
});

it('combines additive implicit and explicit resistances before ranking', () => {
  const current = { ...currentHelmet, armour: undefined, modLines: ['+15% to Fire Resistance (implicit)', '+40% to Fire Resistance'] };
  const rawText = '+20% to Fire Resistance';
  expect(compareVerifiableItemStats(current, rawText)).toMatchObject([{ before: [55], after: [20], delta: [-35] }]);
  const state = createAppStartupPob2State();
  state.gear.helmet = current;
  expect(findPartialBudgetCombinations(state, [{ rawText, slotId: 'helmet', id: 'weaker', priceEx: 1,
    league: 'Test', observedAt: '' }], { budgetEx: 10, objective: 'ehp' })).toEqual([]);
});

it('pairs modified properties, origin tags and advanced rolls without losing negative deltas', () => {
  const before = { ...currentHelmet, physMin: 175, physMax: 300, modLines: ['+35% to Fire Resistance', '+80 to maximum Life'] };
  const raw = `Item Class: Helmets
Rarity: Rare
Storm Crown
Greathelm
--------
Armour: 130 (augmented)
Physical Damage: 162-284 (augmented)
--------
+28(25-30)% to Fire Resistance (fractured)
최대 생명력 +72 (인챈트)`;
  const rows = compareVerifiableItemStats(before, raw);
  expect(rows).toHaveLength(4);
  expect(rows.map(row => row.delta)).toEqual([[30], [-13, -16], [-7], [-8]]);
  for (const origin of ['분열', 'enchant', '증강됨', 'desecrated', '제작']) {
    expect(extractVerifiableItemStats(`+80 to maximum Life (${origin})`)[0].key).toBe('# to maximum life');
  }
});

it('localizes exact searches and falls back to the slot for untranslated or missing names', () => {
  const search = (names: string, korean: boolean, rarity = 'Rare') => {
    const rawText = `Item Class: Rings\nRarity: ${rarity}\n${names}\n--------\n+12 to maximum Life`;
    const url = similarListingUrl({ league: 'Standard', id: 'test', slotId: 'ring_1', priceEx: 5, observedAt: '', rawText }, korean);
    return JSON.parse(new URL(url).searchParams.get('q')!).query;
  };
  expect(search('Ruby Ring Test\nSapphire Ring', true).type).toBe('사파이어 반지');
  expect(search('반지\n사파이어 반지', false).type).toBe('Sapphire Ring');
  expect(search('Ab Aeterno\nBoots', true, 'Unique').name).toBe('아브 아이테르노');
  expect(search('아브 아이테르노\n장화', false, 'Unique').name).toBe('Ab Aeterno');
  for (const query of [search('Unknown\nUnknown Base', true), search('', false), search('알 수 없는 이름\n반지', false, 'Unique')]) {
    expect(query.name).toBeUndefined();
    expect(query.type).toBeUndefined();
    expect(query.filters.type_filters.filters.category.option).toBe('accessory.ring');
  }
});
