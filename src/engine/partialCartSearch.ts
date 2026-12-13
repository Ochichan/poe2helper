import type { ListingCandidate } from './listingSearch';
import type { PartialCartCombination } from './shopCart';
import type { GearSlotId } from '../types/pob2';

export interface ScoredQuote {
  listing: ListingCandidate;
  score: number;
  count: number;
}

interface Choice {
  cost: bigint;
  score: number;
  order: number;
}

const slots: GearSlotId[] = [
  'amulet', 'belt', 'body_armour', 'boots', 'gloves', 'helmet', 'ring_1', 'ring_2', 'weapon', 'offhand',
];

// The cart and Divine conversions use nine decimal places. Keep sums exact
// even when the scaled price would exceed Number.MAX_SAFE_INTEGER.
function units(ex: number): bigint {
  return Number.isInteger(ex) ? BigInt(ex) * 1_000_000_000n : BigInt(ex.toFixed(9).replace('.', ''));
}

function toEx(cost: bigint): number {
  const digits = cost.toString().padStart(10, '0');
  return Number(digits.slice(0, -9) + '.' + digits.slice(-9));
}

function compareText(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function groupQuotes(quotes: ScoredQuote[]) {
  // Prefer content over the generated ID, which can change when saving again.
  quotes.sort(({ listing: a }, { listing: b }) =>
    slots.indexOf(a.slotId) - slots.indexOf(b.slotId) ||
    compareText(a.rawText, b.rawText) || compareText(a.id, b.id));
  const groups = new Map<GearSlotId, ScoredQuote[]>();
  for (const quote of quotes) {
    // Copied lines alone cannot establish hand compatibility.
    const slot = quote.listing.slotId === 'offhand' ? 'weapon' : quote.listing.slotId;
    if (!groups.has(slot)) groups.set(slot, []);
    groups.get(slot)!.push(quote);
  }
  return Array.from(groups.values());
}

function retainContenders(choices: Choice[], limit: number) {
  choices.sort((a, b) => Number(a.cost - b.cost) || a.order - b.order);
  const scores: number[] = [];
  return choices.filter(row => {
    // k earlier prefixes scoring at least as much can all take the same
    // suffix. Even a tie after rounding leaves all k ahead of this prefix.
    if (scores.length === limit && row.score <= scores[limit - 1]) return false;
    let i = scores.length;
    while (i && row.score > scores[i - 1]) {
      if (i < limit) scores[i] = scores[i - 1];
      i--;
    }
    scores[i] = row.score;
    return true;
  });
}

function combinedScore(prefix: Choice, suffix: ScoredQuote[]) {
  // Preserve canonical addition order regardless of the split point.
  let score = prefix.score;
  for (const row of suffix) score += row.score;
  return score;
}

/** Exact multiple-choice knapsack. Grow a sparse DP while it is cheaper
 * to expand the prefix than to enumerate all remaining slot choices. */
export function bestPartialCarts(quotes: ScoredQuote[], budgetEx: number, limit: number): PartialCartCombination[] {
  if (!quotes.length) return [];
  const groups = groupQuotes(quotes);
  const prices = groups.map(rows => rows.map(row => units(row.listing.priceEx)));
  const rounded = units(Math.min(budgetEx, Number.MAX_VALUE));
  const budget = toEx(rounded) > budgetEx ? rounded - 1n : rounded;
  let prefixes: Choice[] = [{ cost: 0n, score: 0, order: 0 }];
  let split = 0;
  let remaining = groups.reduce((size, rows) => size * (rows.length + 1), 1);
  while (split < groups.length) {
    const rows = groups[split];
    const radix = rows.length + 1;
    if (prefixes.length * radix > remaining) break;
    const next: Choice[] = [];
    // Each group extends the canonical index by one digit, with skip last.
    // At 50 listings and nine groups there are at most 7^5 * 6^4 choices.
    for (let i = 0; i <= rows.length; i++) {
      const price = prices[split][i] ?? 0n;
      const gain = rows[i]?.score ?? 0;
      for (const prefix of prefixes) {
        const cost = prefix.cost + price;
        if (cost > budget) break;
        next.push({ cost, score: prefix.score + gain, order: prefix.order * radix + i });
      }
    }
    prefixes = retainContenders(next, limit);
    split++;
    remaining /= radix;
  }

  function decode(order: number, start: number) {
    const rows: ScoredQuote[] = [];
    for (let i = groups.length - 1; i >= start; i--) {
      const radix = groups[i].length + 1;
      const row = groups[i][order % radix];
      if (row) rows.push(row);
      order = Math.floor(order / radix);
    }
    return rows.reverse();
  }

  // Record every improvement as the available budget increases. Keep the
  // other contenders separately because one suffix may supply several ranks.
  const frontier: Choice[] = [];
  for (const prefix of prefixes) {
    if (!frontier.length || prefix.score > frontier[frontier.length - 1].score) frontier.push(prefix);
  }

  function insert(list: Choice[], cost: bigint, score: number, order: number) {
    let i = list.length;
    while (i > 0) {
      const prev = list[i - 1];
      if ((prev.score - score || Number(cost - prev.cost) || order - prev.order) >= 0) break;
      i--;
    }
    if (i >= limit) return;
    list.splice(i, 0, { cost, score, order });
    if (list.length > limit) list.pop();
  }

  const winners: Choice[] = [];
  const selected: ScoredQuote[] = [];
  function visit(index: number, cost: bigint, order: number) {
    if (index < groups.length) {
      const rows = groups[index];
      const base = order * (rows.length + 1);
      for (let i = 0; i < rows.length; i++) {
        const next = cost + prices[index][i];
        if (next > budget) continue;
        selected.push(rows[i]);
        visit(index + 1, next, base + i);
        selected.pop();
      }
      visit(index + 1, cost, base + rows.length);
      return;
    }
    const available = budget - cost;
    let lo = 0;
    let hi = frontier.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (frontier[mid].cost <= available) lo = mid;
      else hi = mid;
    }
    const score = combinedScore(frontier[lo], selected);
    if (!score || (winners.length === limit && score < winners[limit - 1].score)) return;
    // Adding a suffix can round distinct scores into a tie. Prefer the
    // cheapest prefix, then the earliest canonical choice.
    while (lo > 0 && combinedScore(frontier[lo - 1], selected) === score) lo--;
    const prefix = frontier[lo];
    insert(winners, prefix.cost + cost, score, prefix.order * remaining + order);
  }
  visit(split, 0n, 0);

  // Each omitted suffix already has k distinct combinations ahead of its winner.
  const top: Choice[] = [];
  for (const winner of winners) {
    const suffix = winner.order % remaining;
    const picks = decode(suffix, split);
    const suffixCost = picks.reduce((sum, row) => sum + units(row.listing.priceEx), 0n);
    for (const prefix of prefixes) {
      const cost = prefix.cost + suffixCost;
      if (cost > budget) break;
      const score = combinedScore(prefix, picks);
      if (score > 0) insert(top, cost, score, prefix.order * remaining + suffix);
    }
  }
  return top.map(({ cost, score, order }) => {
    const rows = decode(order, 0);
    return {
      picks: rows.map(({ listing }) => ({ listingId: listing.id, slotId: listing.slotId })),
      costEx: toEx(cost),
      rawDeltaScore: score,
      positiveRawDeltas: rows.reduce((sum, row) => sum + row.count, 0),
    };
  });
}
