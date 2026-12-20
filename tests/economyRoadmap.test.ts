import { describe, expect, it } from 'vitest';
import {
  exchangeHourHistoryPoints,
  invertMarketPrice,
  marketPayloadHistoryPoints,
  mergeMarketHistory,
  persistMarketHistory,
  readMarketHistory,
  selectMarketHistory,
  type MarketHistoryStorage,
} from '../src/services/marketHistory';
import {
  addStashSnapshot,
  createStashSnapshot,
  parseStashSnapshotText,
  parseManualExchangeRates,
  compareManualExchangeRoutes,
  summarizeManualTrades,
  upsertManualTradeRequest,
  valueStashSnapshot,
  type ManualTradeRequest,
} from '../src/engine/tradeLedgerEngine';
import { binomialWilsonInterval, craftValidationTolerance } from '../src/engine/craftStatistics';
import { createSeededRng } from '../src/engine/craftSimEngine';
import { findCheapestCraftRoute, parseCraftRecipeGraph } from '../src/engine/craftProgramEngine';
import { compareCraftCatalogVersions } from '../src/engine/craftPatchDiff';
import { inferCraftTargetsFromItemText } from '../src/engine/craftProbability';
import type { CatalogEntry } from '../src/engine/craftCatalog';
import type { CraftDb } from '../src/types/craftDb';

class MemoryStorage implements MarketHistoryStorage {
  private value = new Map<string, string>();
  getItem(key: string) { return this.value.get(key) ?? null; }
  setItem(key: string, value: string) { this.value.set(key, value); }
}

describe('roadmap 13 local market history', () => {
  const payload = {
    league: 'Standard', source: 'provider-a', updatedAt: '2026-12-14T00:00:00+09:00', isLive: true,
    items: [{ id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 120, trend: [], category: 'currency' as const }],
  };

  it('normalizes UTC, deduplicates the same sample, and persists independently of runtime', () => {
    const storage = new MemoryStorage();
    const points = marketPayloadHistoryPoints(payload);
    expect(points[0].observedAt).toBe('2026-12-13T15:00:00.000Z');
    persistMarketHistory(points, storage, Date.parse('2026-12-14T00:00:00Z'));
    persistMarketHistory(points, storage, Date.parse('2026-12-14T00:00:00Z'));
    expect(readMarketHistory(storage)).toHaveLength(1);
  });

  it('keeps leagues/providers separate and treats the window boundary as inclusive', () => {
    const base = marketPayloadHistoryPoints(payload)[0];
    const points = mergeMarketHistory([], [
      { ...base, observedAt: '2026-12-13T00:00:00.000Z' },
      { ...base, observedAt: '2026-12-14T00:00:00.000Z', provider: 'provider-b' },
      { ...base, observedAt: '2026-12-14T00:00:00.000Z', league: 'Other' },
    ], Date.parse('2026-12-14T00:00:00Z'));
    expect(selectMarketHistory(points, {
      league: 'Standard', itemId: 'divine', window: '24h', nowMs: Date.parse('2026-12-14T00:00:00Z'),
    })).toHaveLength(2);
  });

  it('records GGG hourly volume and handles reciprocal conversion', () => {
    const points = exchangeHourHistoryPoints({
      league: 'Standard', hour: 1_797_120_000, quotes: { 'Divine Orb': { priceEx: 120, minEx: 119, maxEx: 121, volume: 10, exVolume: 1200 } },
      markets: { divine: { nameEn: 'Divine Orb', nameKo: '신성한 오브', priceEx: 120, minEx: 119, maxEx: 121, volume: 10, exVolume: 1200 } },
    });
    expect(points[0]).toMatchObject({ itemId: 'divine', volume: 10, usableForCraftCost: true });
    expect(invertMarketPrice(120)).toBeCloseTo(1 / 120);
    expect(invertMarketPrice(0)).toBeNull();
  });
});

describe('roadmap 14 manual stash and realized ledger', () => {
  it('preserves unknown quantity/price instead of silently using zero', () => {
    const lines = parseStashSnapshotText('신성한 오브 | 2 | 120\n미확인 고유 | |\n무료 재료 | 3 | 0');
    const snapshot = createStashSnapshot({ tabName: '판매', league: 'Standard', capturedAt: '2026-12-14T00:00:00Z', lines });
    const value = valueStashSnapshot(snapshot);
    expect(value).toMatchObject({ valuedEx: 240, valuedLineCount: 2, unknownLineCount: 1 });
    expect(value.unknownItems).toEqual(['미확인 고유']);
  });

  it('deduplicates identical snapshots and request IDs', () => {
    const snapshot = createStashSnapshot({ tabName: '판매', league: 'Standard', lines: parseStashSnapshotText('Divine Orb | 2 | 120') });
    expect(addStashSnapshot([snapshot], snapshot).added).toBe(false);
    const request: ManualTradeRequest = { id: 'r1', requestKey: 'same', direction: 'sale', itemName: 'Divine Orb', quantity: 1,
      totalEx: 120, status: 'requested', requestedAt: '2026-12-14T00:00:00Z' };
    expect(upsertManualTradeRequest([request], { ...request, id: 'r2' }).added).toBe(false);
  });

  it('excludes requested and cancelled trades from realized profit', () => {
    const base = { quantity: 1, requestedAt: '2026-12-14T00:00:00Z' } as const;
    const requests: ManualTradeRequest[] = [
      { ...base, id: 'a', requestKey: 'a', direction: 'sale', itemName: 'A', totalEx: 20, status: 'completed' },
      { ...base, id: 'b', requestKey: 'b', direction: 'purchase', itemName: 'B', totalEx: 5, status: 'completed' },
      { ...base, id: 'c', requestKey: 'c', direction: 'sale', itemName: 'C', totalEx: 100, status: 'requested' },
      { ...base, id: 'd', requestKey: 'd', direction: 'sale', itemName: 'D', totalEx: 100, status: 'cancelled' },
    ];
    expect(summarizeManualTrades(requests)).toEqual({ completedSalesEx: 20, completedPurchasesEx: 5,
      realizedProfitEx: 15, pendingCount: 1, cancelledCount: 1 });
  });

  it('compares direct, reciprocal, and multi-hop manual exchange routes without cycles', () => {
    const parsed = parseManualExchangeRates('divine > exalted = 120\nchaos > exalted = 0.1\ndivine > chaos = 1100');
    expect(parsed.errors).toEqual([]);
    const routes = compareManualExchangeRoutes({ amount: 2, from: 'divine', to: 'chaos', rates: parsed.rates, maxHops: 3 });
    expect(routes[0].currencies).toEqual(['divine', 'exalted', 'chaos']);
    expect(routes[0].outputAmount).toBeCloseTo(2400);
    expect(routes[1].outputAmount).toBeCloseTo(2200);
    const reciprocal = compareManualExchangeRoutes({ amount: 10, from: 'chaos', to: 'divine', rates: parsed.rates });
    expect(reciprocal[0].currencies).toEqual(['chaos', 'divine']);
    expect(reciprocal.some((route) => route.currencies.join('>') === 'chaos>exalted>divine')).toBe(true);
    expect(reciprocal.every((route) => new Set(route.currencies).size === route.currencies.length)).toBe(true);
    expect(compareManualExchangeRoutes({ amount: 1, from: 'unknown', to: 'divine', rates: parsed.rates })).toEqual([]);
  });
});

describe('roadmap 15 uncertainty and roadmap 18 patch semantics', () => {
  it('uses a stable Wilson interval and the documented validation tolerance', () => {
    const interval = binomialWilsonInterval(50_000, 100_000);
    expect(interval.low).toBeLessThan(0.5);
    expect(interval.high).toBeGreaterThan(0.5);
    expect(interval.halfWidth).toBeLessThan(0.004);
    expect(craftValidationTolerance(0.5, 100_000)).toBeCloseTo(4 * Math.sqrt(0.25 / 100_000));
    expect(craftValidationTolerance(0, 100_000)).toBe(0.001);
  });

  it('reproduces ten 100,000-trial independent experiments inside four-SE/0.1%p tolerance', () => {
    const expected = 0.137;
    for (let seed = 1; seed <= 10; seed++) {
      const random = createSeededRng(seed);
      let hits = 0;
      for (let trial = 0; trial < 100_000; trial++) if (random() < expected) hits++;
      expect(Math.abs(hits / 100_000 - expected)).toBeLessThanOrEqual(craftValidationTolerance(expected, 100_000));
    }
  });

  it('finds the known cheapest route in 20 graphs and reports price/cap failures', () => {
    for (let graph = 1; graph <= 20; graph++) {
      const result = findCheapestCraftRoute({
        start: 'base', target: 'goal',
        edges: [
          { id: `direct-${graph}`, from: 'base', to: 'goal', costEx: 20 + graph, successProbability: 1 },
          { id: `prepare-${graph}`, from: 'base', to: 'mid', costEx: graph, successProbability: 1 },
          { id: `finish-${graph}`, from: 'mid', to: 'goal', costEx: 5, successProbability: 1 },
          { id: `cycle-${graph}`, from: 'mid', to: 'base', costEx: 1, successProbability: 1 },
        ],
      });
      expect(result.edgeIds).toEqual([`prepare-${graph}`, `finish-${graph}`]);
      expect(result.expectedCostEx).toBe(graph + 5);
    }
    expect(findCheapestCraftRoute({ start: 'a', target: 'b', edges: [
      { id: 'unknown', from: 'a', to: 'b', costEx: null, successProbability: 1 },
    ] }).stopReason).toBe('missing-price');
    expect(findCheapestCraftRoute({ start: 'a', target: 'c', maxSteps: 1, edges: [
      { id: 'one', from: 'a', to: 'b', costEx: 1, successProbability: 1 },
      { id: 'two', from: 'b', to: 'c', costEx: 1, successProbability: 1 },
    ] }).stopReason).toBe('step-cap');
  });

  it('parses the UI graph format and exposes recovery, missing price, cycles, and over-budget cost', () => {
    const parsed = parseCraftRecipeGraph([
      'prepare | base | rare | 10 | 1 | 2',
      'finish | rare | goal | 20 | 0.5 | 4',
      'retry-cycle | rare | base | 1 | 1 | 0',
      'unknown | base | goal | ? | 1 | 0',
    ].join('\n'));
    expect(parsed.errors).toEqual([]);
    const route = findCheapestCraftRoute({ start: 'base', target: 'goal', edges: parsed.edges, budgetEx: 35, maxSteps: 10 });
    expect(route.edgeIds).toEqual(['prepare', 'finish']);
    // A guaranteed first step costs 10. The second averages one failed attempt (20−4) and one success (20).
    expect(route.expectedCostEx).toBe(46);
    expect(route.overBudgetEx).toBe(11);
    expect(route.missingPriceEdgeIds).toEqual(['unknown']);
  });

  it('reverse-matches only an unambiguous eligible mod and returns its minimum item level', () => {
    const mod = (id: string, line: string, level: number) => ({ id, type: 'Prefix' as const, affix: 'P', group: id,
      level, tier: 1, weightKey: ['default'], weightVal: [100], statOrder: [], modTags: [], lines: [line], stats: [] });
    const db = {
      schemaVersion: 1, pob2Commit: 'test', bases: [{ id: 'base', nameEn: 'Test Wand', nameKo: '시험 완드', slot: 'Wand', hidden: false,
        subType: null, socketLimit: 2, nameKoSource: 'catalog', tags: ['wand'], dropLevel: 1, requirements: {}, implicit: '', weapon: {}, armour: {},
        poolModIds: ['life', 'amb-a', 'amb-b'], probabilityModel: 'pob2-level-model' }],
      mods: [mod('life', '+(50-60) to maximum Life', 12), mod('amb-a', '+(1-2) to Level', 5), mod('amb-b', '+(3-4) to Level', 8)],
      corruptionMods: [], essenceOnlyMods: [], unresolvedEssenceModIds: [], essences: [], uniques: [],
    } satisfies CraftDb;
    const result = inferCraftTargetsFromItemText(db, 'Rarity: Rare\nTest Wand\n+55 to maximum Life\n+4 to Level');
    expect(result).toMatchObject({ baseId: 'base', targetModIds: ['life'], minimumIlvl: 12 });
    expect(result.ambiguousLines).toEqual(['+4 to Level']);
  });

  it('separates translation, numeric/content change, removal, and addition', () => {
    const entry = (id: string, nameEn: string, nameKo: string, detail = 'damage 10'): CatalogEntry =>
      ({ id, kind: 'gem', nameEn, nameKo, detail, keywords: '' });
    const diff = compareCraftCatalogVersions(
      [entry('same-ko', 'Alpha', '알파'), entry('changed', 'Beta', '베타'), entry('gone', 'Gone', '삭제')],
      [entry('same-ko', 'Alpha', '알파 신규'), entry('changed', 'Beta', '베타', 'damage 12'), entry('new', 'New', '신규')],
    );
    expect(diff.map((row) => row.status)).toEqual(expect.arrayContaining(['translation', 'changed', 'removed', 'added']));
    expect(diff.find((row) => row.status === 'removed')?.current).toBeNull();
  });
});
