/**
 * Stash Net-Worth 2-Snapshot Decomposition & Multi-Hop Currency Exchange Optimizer (WP-22).
 *
 * Exact economic decomposition identity:
 *   ΔTotal = V1 - V0 = Σ(p1·q1 - p0·q0)
 *          = Σ((p1 - p0)·q0)              [PriceEffect: market revaluation of existing holdings]
 *          + Σ(p0·(q1 - q0))              [QuantityEffect: real farming/trading volume change]
 *          + Σ((p1 - p0)·(q1 - q0))       [CrossEffect: joint price × quantity interaction]
 */
import { getLocalVault } from '../services/localVaultDb';

export interface StashSnapshotItem {
  id: string;
  name: string;
  quantity: number;
  unitPriceEx: number;
}

export interface StashSnapshot {
  id: string;
  labelKo: string;
  league: string;
  takenAt: string;
  items: StashSnapshotItem[];
}

export interface StashDiffItemRow {
  id: string;
  name: string;
  qtyBefore: number;
  qtyAfter: number;
  priceBeforeEx: number;
  priceAfterEx: number;
  valueBeforeEx: number;
  valueAfterEx: number;
  deltaTotalEx: number;
  priceEffectEx: number;
  quantityEffectEx: number;
  crossEffectEx: number;
}

export interface StashDiffReport {
  beforeId: string;
  afterId: string;
  totalBeforeEx: number;
  totalAfterEx: number;
  deltaTotalEx: number;
  priceEffectEx: number;
  quantityEffectEx: number;
  crossEffectEx: number;
  /** Always <= 1e-6: proves PriceEffect + QuantityEffect + CrossEffect === ΔTotal. */
  identityResidualEx: number;
  rows: StashDiffItemRow[];
}

export function decomposeStashDiff(before: StashSnapshot, after: StashSnapshot): StashDiffReport {
  const beforeMap = new Map(before.items.map((i) => [i.id.toLowerCase(), i]));
  const afterMap = new Map(after.items.map((i) => [i.id.toLowerCase(), i]));
  const allKeys = new Set([...beforeMap.keys(), ...afterMap.keys()]);

  const rows: StashDiffItemRow[] = [];
  let totalBefore = 0;
  let totalAfter = 0;
  let priceEffect = 0;
  let quantityEffect = 0;
  let crossEffect = 0;

  for (const key of allKeys) {
    const b = beforeMap.get(key);
    const a = afterMap.get(key);
    const p0 = b?.unitPriceEx ?? a?.unitPriceEx ?? 0;
    const p1 = a?.unitPriceEx ?? b?.unitPriceEx ?? 0;
    const q0 = b?.quantity ?? 0;
    const q1 = a?.quantity ?? 0;

    const v0 = p0 * q0;
    const v1 = p1 * q1;
    const dTotal = v1 - v0;
    const pEff = (p1 - p0) * q0;
    const qEff = p0 * (q1 - q0);
    const cEff = (p1 - p0) * (q1 - q0);

    totalBefore += v0;
    totalAfter += v1;
    priceEffect += pEff;
    quantityEffect += qEff;
    crossEffect += cEff;

    rows.push({
      id: a?.id ?? b?.id ?? key,
      name: a?.name ?? b?.name ?? key,
      qtyBefore: q0,
      qtyAfter: q1,
      priceBeforeEx: p0,
      priceAfterEx: p1,
      valueBeforeEx: Number(v0.toFixed(4)),
      valueAfterEx: Number(v1.toFixed(4)),
      deltaTotalEx: Number(dTotal.toFixed(4)),
      priceEffectEx: Number(pEff.toFixed(4)),
      quantityEffectEx: Number(qEff.toFixed(4)),
      crossEffectEx: Number(cEff.toFixed(4)),
    });
  }

  rows.sort((x, y) => Math.abs(y.deltaTotalEx) - Math.abs(x.deltaTotalEx));
  const deltaTotal = totalAfter - totalBefore;
  const residual = Math.abs(deltaTotal - (priceEffect + quantityEffect + crossEffect));

  return {
    beforeId: before.id,
    afterId: after.id,
    totalBeforeEx: Number(totalBefore.toFixed(2)),
    totalAfterEx: Number(totalAfter.toFixed(2)),
    deltaTotalEx: Number(deltaTotal.toFixed(2)),
    priceEffectEx: Number(priceEffect.toFixed(2)),
    quantityEffectEx: Number(quantityEffect.toFixed(2)),
    crossEffectEx: Number(crossEffect.toFixed(2)),
    identityResidualEx: residual,
    rows,
  };
}

export interface ExchangeEdge {
  from: string;
  to: string;
  /** Output units of `to` received per 1 unit of `from` (already net of bid/ask spread). */
  rate: number;
  /** Gold fee per output unit (PoE 2 Faustus currency exchange fee). */
  goldFeePerUnit?: number;
}

export interface ExchangeRouteOption {
  hops: string[];
  outputAmount: number;
  effectiveRate: number;
  totalGoldFee: number;
}

/**
 * Finds the highest-output 1-to-3 hop currency conversion routes from `fromCurrency` to `toCurrency`
 * given `inputAmount`, tracking cumulative Faustus gold fees.
 */
export function findBestExchangePaths(
  edges: readonly ExchangeEdge[],
  fromCurrency: string,
  toCurrency: string,
  inputAmount: number,
  maxHops = 3,
): ExchangeRouteOption[] {
  if (inputAmount <= 0 || fromCurrency === toCurrency) return [];
  const adj = new Map<string, ExchangeEdge[]>();
  for (const e of edges) {
    if (!Number.isFinite(e.rate) || e.rate <= 0) continue;
    const arr = adj.get(e.from) ?? [];
    arr.push(e);
    adj.set(e.from, arr);
  }

  const results: ExchangeRouteOption[] = [];
  const dfs = (cur: string, amount: number, gold: number, path: string[]) => {
    if (path.length - 1 >= maxHops) return;
    for (const edge of adj.get(cur) ?? []) {
      if (path.includes(edge.to)) continue;
      const nextAmt = amount * edge.rate;
      const nextGold = gold + nextAmt * (edge.goldFeePerUnit ?? 0);
      const nextPath = [...path, edge.to];
      if (edge.to === toCurrency) {
        results.push({
          hops: nextPath,
          outputAmount: Number(nextAmt.toFixed(4)),
          effectiveRate: Number((nextAmt / inputAmount).toFixed(6)),
          totalGoldFee: Math.round(nextGold),
        });
      } else {
        dfs(edge.to, nextAmt, nextGold, nextPath);
      }
    }
  };
  dfs(fromCurrency, inputAmount, 0, [fromCurrency]);
  return results.sort((a, b) => b.outputAmount - a.outputAmount || a.totalGoldFee - b.totalGoldFee);
}

export async function saveStashSnapshotToVault(snapshot: StashSnapshot): Promise<void> {
  const vault = getLocalVault();
  await vault.set('stash_snapshots', snapshot.id, snapshot);
}

export async function loadStashSnapshotsFromVault(): Promise<StashSnapshot[]> {
  const vault = getLocalVault();
  const entries = await vault.getAll<StashSnapshot>('stash_snapshots');
  return entries.map((e) => e.value).sort((a, b) => b.takenAt.localeCompare(a.takenAt));
}
