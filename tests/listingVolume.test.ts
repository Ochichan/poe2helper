import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { emptyGearSlot } from '../src/engine/pobItemText';
import { searchListings, type ListingCandidate } from '../src/engine/listingSearch';
import { applyProposalOperationsToClone } from '../src/ai/proposalEngine';
import { listingOperations } from '../src/ai/listingOperations';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

const fixture = (name: string) => JSON.parse(readFileSync(`public/data/poe2-${name}.json`, 'utf8'));
const bundle: LoadedPob2Bundle = { tree: fixture('tree'), gems: fixture('gems'), socketables: fixture('socketables') };

it('evaluates the bounded sample of affordable combinations and reproduces its top result on the applied build', async () => {
  const base = createAppStartupPob2State();
  const listings: ListingCandidate[] = [];
  const slots = [['boots', 'Boots', 'Iron Greaves'], ['gloves', 'Gloves', 'Stocky Mitts'],
    ['helmet', 'Helmets', 'Felt Cap'], ['belt', 'Belts', 'Heavy Belt']] as const;
  base.gear = { ...base.gear };
  for (const [slotId, itemClass, baseType] of slots) {
    base.gear[slotId] = emptyGearSlot(slotId, base.gear[slotId].runeSlotKeys);
    for (let roll = 1; roll <= 10; roll++) {
      const id = `${slotId}-${roll}`;
      const rawText = [`Item Class: ${itemClass}`, 'Rarity: Rare', id, baseType, '--------',
        `+${60 + roll * 8} to maximum Life`, `+${20 + roll}% to all Elemental Resistances`].join('\n');
      listings.push({ id, league: 'Standard', slotId, priceEx: roll, rawText, observedAt: '2026-12-11T00:00:00Z' });
    }
  }
  const start = performance.now();
  const result = await searchListings(bundle, base, listings, { budgetEx: 40, objective: 'ehp' });
  expect(result.complete).toBe(false);
  expect(result.evaluated).toBe(12_000);
  const best = result.top[0];
  expect(best.picks.length).toBeGreaterThan(0);
  const applied = applyProposalOperationsToClone(bundle, base, listingOperations(bundle, base, listings, best.picks));
  expect(applied.warningsKo).toEqual([]);
  const recomputed = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, applied.nextState);
  expect(best.metrics).toEqual({ dps: recomputed.effectiveDps, ehp: recomputed.overallEhp, eleResPct: Math.min(recomputed.fireResPct, recomputed.coldResPct, recomputed.lightningResPct) });
  expect(best.costEx).toBe(best.picks.reduce((cost, pick) => cost + listings.find(q => q.id === pick.listingId)!.priceEx, 0));
  console.info(`40 fixture listings / 14,641 combinations / ${result.evaluated} evaluated / ${Math.round(performance.now() - start)} ms / ${best.costEx} Ex / EHP ${result.baseline.ehp} -> ${best.metrics.ehp}`);
}, 30_000);
