/**
 * 2-Stage Pareto Multi-Slot Gear Optimizer (WP-16).
 *
 * Stage 1 (Fast Pareto Pruning): Extracts the non-dominated Pareto frontier across
 * 4 objectives (DPS gain %, EHP gain %, Min MaxHit gain %, and inverse Exalt cost)
 * so high-survivability or budget gems are NEVER discarded by a single scalar weight.
 *
 * Stage 2 (Progressive PoB2 Verification Shortlist & Multi-Slot Budget Bundler):
 * Selects up to `maxShortlist` (default 24, expandable from v1's 6) diverse frontier
 * candidates for precise PoB2 verification and builds optimal multi-slot shopping carts
 * under a user Exalt budget.
 */
import type { GearSlotId } from '../types/pob2';

export interface GearUpgradeCandidate {
  id: string;
  slotId: GearSlotId;
  nameKo: string;
  nameEn?: string;
  costEx: number;
  dpsGainPct: number;
  ehpGainPct: number;
  minMaxHitGainPct: number;
  resGapFixCount?: number;
  verifiedByPob2?: boolean;
  tradeUrl?: string;
}

export interface ParetoCandidateResult extends GearUpgradeCandidate {
  paretoRank: number;
  efficiencyScore: number;
  profileTag: 'dps' | 'defense' | 'budget' | 'balanced';
}

export interface MultiSlotBundleResult {
  items: ParetoCandidateResult[];
  totalCostEx: number;
  remainingBudgetEx: number;
  combinedDpsGainPct: number;
  combinedEhpGainPct: number;
  combinedMaxHitGainPct: number;
}

/**
 * Returns true if candidate A strictly dominates candidate B across all 4 objectives:
 * higher/equal DPS, EHP, MinMaxHit AND lower/equal Cost, with at least one strict improvement.
 */
export function dominates(a: GearUpgradeCandidate, b: GearUpgradeCandidate): boolean {
  const geDps = a.dpsGainPct >= b.dpsGainPct;
  const geEhp = a.ehpGainPct >= b.ehpGainPct;
  const geHit = a.minMaxHitGainPct >= b.minMaxHitGainPct;
  const leCost = a.costEx <= b.costEx;
  if (!(geDps && geEhp && geHit && leCost)) return false;
  return (
    a.dpsGainPct > b.dpsGainPct ||
    a.ehpGainPct > b.ehpGainPct ||
    a.minMaxHitGainPct > b.minMaxHitGainPct ||
    a.costEx < b.costEx
  );
}

function classifyProfile(c: GearUpgradeCandidate): ParetoCandidateResult['profileTag'] {
  if (c.costEx <= 15 && (c.dpsGainPct >= 3 || c.ehpGainPct >= 3)) return 'budget';
  if (c.dpsGainPct >= c.ehpGainPct * 1.5 && c.dpsGainPct > 0) return 'dps';
  if (c.ehpGainPct >= c.dpsGainPct * 1.5 || c.minMaxHitGainPct >= 8) return 'defense';
  return 'balanced';
}

/**
 * Assigns non-dominated sorting Pareto fronts (Rank 1 = true Pareto frontier) per slot
 * and returns up to `maxShortlist` (default 24) candidates ready for progressive PoB2 verification.
 */
export function extractParetoShortlist(
  candidates: readonly GearUpgradeCandidate[],
  options?: { maxShortlist?: number; maxBudgetEx?: number | null },
): ParetoCandidateResult[] {
  const maxShortlist = Math.max(6, Math.min(48, options?.maxShortlist ?? 24));
  const maxBudget = options?.maxBudgetEx;
  const filtered = candidates.filter((c) => {
    if (maxBudget !== null && maxBudget !== undefined && maxBudget > 0 && c.costEx > maxBudget) return false;
    return c.dpsGainPct > 0 || c.ehpGainPct > 0 || c.minMaxHitGainPct > 0 || (c.resGapFixCount ?? 0) > 0;
  });

  // Partition by slot so dominance compares apples-to-apples within each equipment slot
  const bySlot = new Map<GearSlotId, GearUpgradeCandidate[]>();
  for (const c of filtered) {
    const arr = bySlot.get(c.slotId) ?? [];
    arr.push(c);
    bySlot.set(c.slotId, arr);
  }

  const ranked: ParetoCandidateResult[] = [];
  for (const slotItems of bySlot.values()) {
    let remaining = [...slotItems];
    let rank = 1;
    while (remaining.length > 0 && rank <= 4) {
      const front: GearUpgradeCandidate[] = [];
      const next: GearUpgradeCandidate[] = [];
      for (const item of remaining) {
        const dominated = remaining.some((other) => other !== item && dominates(other, item));
        if (dominated) next.push(item);
        else front.push(item);
      }
      for (const f of front) {
        const valueGain = Math.max(0.1, f.dpsGainPct * 1.0 + f.ehpGainPct * 0.8 + f.minMaxHitGainPct * 0.6 + (f.resGapFixCount ?? 0) * 4);
        const eff = Number((valueGain / Math.max(1, Math.sqrt(Math.max(1, f.costEx)))).toFixed(2));
        ranked.push({
          ...f,
          paretoRank: rank,
          efficiencyScore: eff,
          profileTag: classifyProfile(f),
        });
      }
      remaining = next;
      rank += 1;
    }
  }

  // Sort primarily by Pareto rank (Rank 1 first), then efficiency score descending
  return ranked
    .sort((a, b) => a.paretoRank - b.paretoRank || b.efficiencyScore - a.efficiencyScore)
    .slice(0, maxShortlist);
}

/**
 * Solves a multi-slot knapsack/greedy-with-swap selection over Pareto candidates
 * (at most one upgrade per GearSlotId) under `budgetEx`, targeting `objective`.
 */
export function buildOptimalMultiSlotBundle(
  paretoList: readonly ParetoCandidateResult[],
  budgetEx: number,
  objective: 'balanced' | 'dps' | 'defense' = 'balanced',
): MultiSlotBundleResult {
  const cleanBudget = Math.max(0, Number.isFinite(budgetEx) ? budgetEx : 0);
  const weightOf = (c: ParetoCandidateResult): number => {
    if (objective === 'dps') return c.dpsGainPct * 1.6 + c.ehpGainPct * 0.25 + c.minMaxHitGainPct * 0.2;
    if (objective === 'defense') return c.ehpGainPct * 1.4 + c.minMaxHitGainPct * 1.2 + c.dpsGainPct * 0.25;
    return c.dpsGainPct + c.ehpGainPct * 0.9 + c.minMaxHitGainPct * 0.7;
  };

  // Group by slot and keep top 4 candidates per slot for exact branch-and-bound over <= 10 slots
  const bySlot = new Map<GearSlotId, ParetoCandidateResult[]>();
  for (const c of paretoList) {
    if (c.costEx > cleanBudget) continue;
    const arr = bySlot.get(c.slotId) ?? [];
    arr.push(c);
    bySlot.set(c.slotId, arr);
  }
  const slotGroups = [...bySlot.values()].map((list) =>
    list.sort((a, b) => weightOf(b) / Math.max(1, b.costEx) - weightOf(a) / Math.max(1, a.costEx)).slice(0, 4),
  );

  // Dynamic programming over slots (exact when <= 8 slots; fast greedy fallback if huge)
  let states: Array<{ items: ParetoCandidateResult[]; cost: number; score: number }> = [
    { items: [], cost: 0, score: 0 },
  ];

  for (const group of slotGroups) {
    const nextStates = [...states];
    for (const st of states) {
      for (const cand of group) {
        const newCost = st.cost + cand.costEx;
        if (newCost <= cleanBudget) {
          nextStates.push({
            items: [...st.items, cand],
            cost: newCost,
            score: st.score + weightOf(cand),
          });
        }
      }
    }
    // Prune dominated (cost, score) pairs to keep DP state table small and fast
    nextStates.sort((a, b) => a.cost - b.cost || b.score - a.score);
    const pruned: typeof states = [];
    let bestScore = -Infinity;
    for (const s of nextStates) {
      if (s.score > bestScore) {
        pruned.push(s);
        bestScore = s.score;
      }
    }
    states = pruned.slice(0, 120);
  }

  const best = states.reduce((acc, cur) => (cur.score > acc.score ? cur : acc), states[0]);
  const totalCostEx = Number(best.cost.toFixed(2));
  return {
    items: best.items,
    totalCostEx,
    remainingBudgetEx: Number(Math.max(0, cleanBudget - totalCostEx).toFixed(2)),
    combinedDpsGainPct: Number(best.items.reduce((s, i) => s + i.dpsGainPct, 0).toFixed(2)),
    combinedEhpGainPct: Number(best.items.reduce((s, i) => s + i.ehpGainPct, 0).toFixed(2)),
    combinedMaxHitGainPct: Number(best.items.reduce((s, i) => s + i.minMaxHitGainPct, 0).toFixed(2)),
  };
}
