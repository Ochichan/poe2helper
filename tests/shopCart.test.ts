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
