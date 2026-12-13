import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { validateListing, type ListingCandidate, type ListingSearchOptions } from '../src/engine/listingSearch';
import { emptyGearSlot } from '../src/engine/pobItemText';
import { findPartialBudgetCombinations, type PartialCartCombination } from '../src/engine/shopCart';
import type { GearSlotId } from '../src/types/pob2';

const slots: GearSlotId[] = ['amulet', 'belt', 'body_armour', 'boots', 'gloves', 'helmet', 'ring_1', 'ring_2', 'weapon', 'offhand'];
const state = createAppStartupPob2State();
state.patchMode = '1.0';
state.activeWeaponSet = 1;
for (const slot of slots) state.gear[slot] = emptyGearSlot(slot, []);

// Generate both the text and its known numeric rolls. The oracle uses neither
// the production parser/scorer nor its grouping, pruning or comparator.
function quote(id: string, slotId: GearSlotId, priceEx: number, life: number, spell = 0) {
  const listing: ListingCandidate = {
    id, slotId, priceEx, league: 'Test', observedAt: '2026-12-14T00:00:00Z',
    rawText: `Rarity: Rare\nOffer ${id}\nBase\n--------\n${life} to maximum Life\n${spell}% increased Spell Damage`,
  };
  return { listing, life, spell };
}

type Offer = ReturnType<typeof quote>;

function exhaustive(offers: Offer[], options: ListingSearchOptions, limit: number) {
  const ordered = [...offers].sort(({ listing: a }, { listing: b }) =>
    slots.indexOf(a.slotId) - slots.indexOf(b.slotId) ||
    (a.rawText < b.rawText ? -1 : a.rawText > b.rawText ? 1 : a.id < b.id ? -1 : 1));
  const valid: Array<PartialCartCombination & { mask: number }> = [];
  subsets: for (let mask = 1; mask < 2 ** ordered.length; mask++) {
    const used = new Set<GearSlotId>();
    const picks = [];
    let cost = 0;
    let rawDeltaScore = 0;
    let positiveRawDeltas = 0;
    for (const [i, { listing, life, spell }] of ordered.entries()) {
      if (!(mask & (1 << i))) continue;
      const { slotId, priceEx } = listing;
      if (used.has(slotId) || !(priceEx > 0)) continue subsets;
      if (slotId === 'offhand' && used.has('weapon')) continue subsets;
      used.add(slotId);
      cost = Number((cost + priceEx).toFixed(9));
      if (cost > options.budgetEx) continue subsets;
      const rolls = options.objective === 'ehp' ? [life] : options.objective === 'dps' ? [spell] : [life, spell];
      const gain = rolls.reduce((sum, roll) => sum + (roll < 0 ? -Math.log1p(-roll) : Math.log1p(roll)), 0);
      if (gain <= 0) continue subsets;
      rawDeltaScore += gain;
      positiveRawDeltas += rolls.filter(roll => roll > 0).length;
      picks.push({ listingId: listing.id, slotId });
    }
    valid.push({ picks, costEx: cost, rawDeltaScore, positiveRawDeltas, mask });
  }
  valid.sort((a, b) => {
    if (a.rawDeltaScore !== b.rawDeltaScore) return b.rawDeltaScore - a.rawDeltaScore;
    if (a.costEx !== b.costEx) return a.costEx - b.costEx;
    // At the first different offer in canonical order, prefer taking it.
    const first = (a.mask ^ b.mask) & -(a.mask ^ b.mask);
    return (a.mask & first) ? -1 : 1;
  });
  return valid.slice(0, limit).map(({ mask: _mask, ...result }) => result);
}

function search(offers: Offer[], options: ListingSearchOptions, limit = 5) {
  return findPartialBudgetCombinations(state, offers.map(row => row.listing), options, limit);
}

describe('exact partial-build recommendations', () => {
  it('keeps a cheap prefix for a large upgrade even after more than 256 higher-scoring prefixes', () => {
    const offers = slots.slice(0, 8).flatMap(slot => [quote(slot + 'a', slot, 1, 1), quote(slot + 'b', slot, 1, 1)]);
    offers.push(quote('big', 'weapon', 7, 999));
    const options = { budgetEx: 8, objective: 'ehp' } as const;
    const expected = exhaustive(offers, options, 5);
    expect(expected[0].rawDeltaScore).toBeCloseTo(Math.log(2000), 12);
    expect(search(offers, options)).toEqual(expected);
    expect(search(offers.reverse(), options)).toEqual(expected);
  });

  it('reproduces the cutoff with 17 quotes accepted by the offline collection', () => {
    const items = [
      ['amulet', 'Amulets', 'Gold Amulet'], ['belt', 'Belts', 'Leather Belt'],
      ['boots', 'Boots', 'Sekhema Sandals'], ['ring_1', 'Rings', 'Ruby Ring'],
      ['helmet', 'Helmets', 'Imperial Greathelm'],
    ] as const;
    const offers = items.flatMap(([slot, category, base]) => {
      const upgrade = slot === 'helmet';
      return Array.from({ length: upgrade ? 1 : 4 }, (_, i) => {
        const row = quote(slot + i, slot, upgrade ? 3 : 1, upgrade ? 100 : 2);
        row.listing.rawText = `Item Class: ${category}\nRarity: Rare\nSun ${slot} ${i}\n${base}\n--------\n+${row.life} to maximum Life`;
        validateListing(row.listing);
        return row;
      });
    });
    const options = { budgetEx: 4, objective: 'ehp' } as const;
    const expected = exhaustive(offers, options, 5);
    expect(expected[0].rawDeltaScore).toBeCloseTo(Math.log(303), 12);
    expect(search(offers, options)).toEqual(expected);
    expect(search(offers.reverse(), options)).toEqual(expected);
  });

  it('uses the item before the storage ID for ties, and enforces the exact fractional budget', () => {
    const a = quote('A', 'boots', 0.1, 10);
    const b = quote('B', 'boots', 0.1, 10);
    a.listing.id = 'z';
    b.listing.id = 'a';
    const offers = [b, a, quote('ring', 'ring_1', 0.2, 10), quote('over', 'ring_2', 0.200000001, 11)];
    const options = { budgetEx: 0.3, objective: 'balanced' } as const;
    expect(search(offers, options)).toEqual(exhaustive(offers, options, 5));
    expect(search(offers, options, 0)).toEqual([]);
  });

  it('honours the active hand set, keeps the two rings independent and never combines both hands', () => {
    const weapon = { ...emptyGearSlot('weapon', []), modLines: ['+99 to maximum Life'] };
    const active = { ...state, activeWeaponSet: 2 as const, weaponSet2: { weapon, offhand: emptyGearSlot('offhand', []) } };
    const offers = [
      quote('main', 'weapon', 1, 100), quote('off', 'offhand', 1, 50),
      quote('ring1', 'ring_1', 1, 20), quote('ring2', 'ring_2', 1, 20),
    ];
    const result = findPartialBudgetCombinations(active, offers.map(row => row.listing), {
      budgetEx: 4, objective: 'ehp', minEleResPct: 75,
    }, 20);
    expect(result[0].picks.map(pick => pick.listingId)).toEqual(['ring1', 'ring2', 'off']);
    expect(result).toHaveLength(11);
    expect(result.every(row => row.picks.length <= 3)).toBe(true);
  });

  it('returns the same ranked five at the 50-listing league cap, including a tie for every slot', () => {
    const offers = Array.from({ length: 50 }, (_, i) => quote(String(i), slots[i % 10], 0.01, 1));
    const options = { budgetEx: 0.09, objective: 'balanced' } as const;
    const result = search(offers, options);
    expect(result).toHaveLength(5);
    expect(new Set(result.map(row => JSON.stringify(row.picks))).size).toBe(5);
    for (const row of result) {
      expect(row.costEx).toBe(0.09);
      expect(row.picks).toHaveLength(9);
      expect(row.rawDeltaScore).toBeCloseTo(9 * Math.log(2), 12);
    }
    expect(search(offers.reverse(), options)).toEqual(result);
  });

  it('does not lose a nanounit above the safe scaled-integer range or round a budget up', () => {
    const offers = [quote('large', 'helmet', 10_000_000, 100), quote('extra', 'boots', 1e-9, 2)];
    const result = search(offers, { budgetEx: 10_000_000, objective: 'ehp' });
    expect(result).toHaveLength(2);
    expect(result[0].picks).toEqual([{ listingId: 'large', slotId: 'helmet' }]);
    const items = [quote('A', 'helmet', 0.1, 1), quote('B', 'belt', 0.2, 1)];
    expect(search(items, { budgetEx: 0.2999999999, objective: 'ehp' })).toHaveLength(2);
  });

  it('matches every rank for 1,200 seeded carts and their permutations', () => {
    let seed = 0x5eed1234;
    function random(n: number) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return Math.floor(seed / 2 ** 32 * n);
    }
    for (let trial = 0; trial < 1200; trial++) {
      const offers = Array.from({ length: 1 + random(10) }, (_, j) =>
        quote(String(j), slots[random(slots.length)], random(16) / 10, random(16) - 4, random(12) - 3));
      const options = { budgetEx: random(50) / 10, objective: (['balanced', 'dps', 'ehp'] as const)[trial % 3] };
      const limit = [1, 5, 9][random(3)];
      const expected = exhaustive(offers, options, limit);
      const result = search(offers, options, limit);
      expect(result, `trial ${trial}`).toEqual(expected);
      for (let i = offers.length - 1; i > 0; i--) {
        const j = random(i + 1);
        [offers[i], offers[j]] = [offers[j], offers[i]];
      }
      expect(search(offers, options, limit), `shuffled trial ${trial}`).toEqual(result);
    }
  });
});
