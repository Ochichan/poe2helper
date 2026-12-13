// npx vitest bench --run tests/partialShopCart.bench.ts
// Includes item parsing and scoring. Copy this file unchanged to compare another revision.
import { bench } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { emptyGearSlot } from '../src/engine/pobItemText';
import { findPartialBudgetCombinations } from '../src/engine/shopCart';
import type { GearSlotId } from '../src/types/pob2';

const slots: GearSlotId[] = ['amulet', 'belt', 'body_armour', 'boots', 'gloves', 'helmet', 'ring_1', 'ring_2', 'weapon'];
const state = createAppStartupPob2State();
state.patchMode = '1.0';
for (const slot of slots) state.gear[slot] = emptyGearSlot(slot, []);

for (const [scenario, budgetEx] of Object.entries({
  small: 25, tight: 6, mixed: 25, loose: 100, proportional: 24, ties: 5, singleSlot: 100,
})) {
  const listings = Array.from({ length: scenario === 'small' ? 10 : 50 }, (_, i) => {
    const slotId = slots[scenario === 'singleSlot' ? 0 : i % slots.length];
    const life = scenario === 'proportional' ? i + 1 : scenario === 'ties' ? 1 : (i * 47 % 109) + 1;
    const priceEx = scenario === 'proportional' ? Number(Math.log1p(life).toFixed(9))
      : scenario === 'ties' ? 1 : (i * 23 % 101 + 10) / 10;
    return {
      id: String(i), slotId, league: 'Test', observedAt: '2026-12-14T00:00:00Z', priceEx,
      rawText: `Item Class: Rings\nRarity: Rare\nCrown ${i}\nBase\n--------\n+${life} to maximum Life`,
    };
  });
  bench(`${scenario} (${listings.length})`, () => {
    findPartialBudgetCombinations(state, listings, { budgetEx, objective: 'balanced' });
  });
}
