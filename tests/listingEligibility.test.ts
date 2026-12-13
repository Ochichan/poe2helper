import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { applyProposalOperationsToClone } from '../src/ai/proposalEngine';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { searchListings, type ListingCandidate } from '../src/engine/listingSearch';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import { emptyGearSlot } from '../src/engine/pobItemText';
import { searchShopCart } from '../src/engine/shopCart';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

const load = (name: string) => JSON.parse(readFileSync(`public/data/poe2-${name}.json`, 'utf8'));
const bundle: LoadedPob2Bundle = { tree: load('tree'), gems: load('gems'), socketables: load('socketables') };
const state = createAppStartupPob2State();
const slots = [
  ['helmet', 'Helmets', 'Imperial Greathelm'], ['body_armour', 'Body Armours', 'Silk Robe'],
  ['gloves', 'Gloves', 'Massive Mitts'], ['boots', 'Boots', 'Sekhema Sandals'], ['belt', 'Belts', 'Leather Belt'],
] as const;
for (const [slot] of slots) state.gear[slot] = emptyGearSlot(slot, []);

function quote(group: number, i: number, life: number, priceEx: number, league = 'Standard'): ListingCandidate {
  const [slotId, category, base] = slots[group];
  return {
    id: slotId + '-' + i, slotId, league, observedAt: '2026-12-11T00:00:00Z', priceEx,
    rawText: [`Item Class: ${category}`, 'Rarity: RARE', 'Sun ' + slotId + ' ' + i, base,
      'Item Level: 82', 'Implicits: 0', '+' + life + ' to maximum Life'].join('\n'),
  };
}

it('examines every affordable cart in the 16,807-choice regression even after saving in reverse', async () => {
  const rows = slots.flatMap((_, group) => Array.from({ length: 6 }, (_, i) =>
    quote(group, i, (group === 0 && i === 3) || (group === 1 && i === 5) ? 100 : 5, 1)));
  for (const listings of [rows, [...rows].reverse()]) {
    const { result, excluded } = await searchShopCart(bundle, state, listings, { budgetEx: 2, objective: 'ehp' });
    expect(excluded).toEqual([]);
    expect(result.complete).toBe(true);
    expect(result.evaluated).toBe(1 + 30 + 10 * 36);
    expect(result.top[0].metrics.ehp).toBe(2383);
    expect(result.top[0].picks.map(row => row.listingId)).toEqual(['helmet-3', 'body_armour-5']);
  }
});

it('rejects even one extra nanounit and preserves the unmodified baseline', async () => {
  const rows = [quote(0, 1, 50, 0.1), quote(1, 2, 60, 0.200000001)];
  const result = await searchListings(bundle, state, rows, { budgetEx: 0.3, objective: 'ehp' });
  expect(result.evaluated).toBe(3);
  expect(result.top.every(build => build.costEx <= 0.3)).toBe(true);
});

// Independent subset enumeration. The calculator is shared, the traversal,
// equipment application and budget arithmetic are independent of the search.
function exhaustive(rows: ListingCandidate[], tenths: number) {
  const scores = [];
  for (let mask = 0; mask < 2 ** rows.length; mask++) {
    const picked = rows.filter((_, i) => mask & (1 << i));
    if (new Set(picked.map(r => r.league)).size > 1 ||
      new Set(picked.map(r => r.slotId)).size !== picked.length ||
      picked.reduce((sum, r) => sum + Math.round(r.priceEx * 10), 0) > tenths) continue;
    const ops = picked.map(({ slotId, rawText }) => ({ kind: 'equip_pob_item' as const, slotId, rawText }));
    const next = ops.length ? applyProposalOperationsToClone(bundle, state, ops).nextState : state;
    scores.push(calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, next).overallEhp);
  }
  return scores.sort((a, b) => b - a);
}

it('matches 1,000 seeded exhaustive rankings and keeps ties stable across regenerated IDs', async () => {
  let seed = 411;
  const random = (n: number) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * n);
  };
  for (let trial = 0; trial < 1000; trial++) {
    const rows = Array.from({ length: 2 + random(4) }, (_, i) =>
      quote(random(5), i, random(4) * 20, random(10) / 10, random(6) === 0 ? 'Hardcore' : 'Standard'));
    const tenths = random(18);
    const scores = exhaustive(rows, tenths);
    const opts = { budgetEx: tenths / 10, objective: 'ehp' } as const;
    const actual = await searchListings(bundle, state, rows, opts);
    expect(actual.complete).toBe(true);
    expect(actual.evaluated).toBe(scores.length);
    expect(actual.top.map(r => r.metrics.ehp), 'trial ' + trial).toEqual(scores.slice(0, 20));
    const reversed = [...rows].reverse().map((r, i) => ({ ...r, id: String(i) }));
    const replay = await searchListings(bundle, state, reversed, opts);
    const labels = (result: typeof actual, input: ListingCandidate[]) =>
      result.top.map(r => r.picks.map(p => input.find(item => item.id === p.listingId)!.rawText));
    expect(labels(replay, reversed)).toEqual(labels(actual, rows));
  }
}, 60_000);
