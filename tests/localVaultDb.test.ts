import { describe, expect, it } from 'vitest';
import {
  createMemoryVaultBackend,
  LOCAL_VAULT_STORES,
  migrateLegacyLocalStorageKey,
} from '../src/services/localVaultDb';
import {
  exportMarketHistoryJson,
  importMarketHistoryJson,
  MARKET_HISTORY_STORAGE_KEY,
  persistMarketHistoryAsync,
  readMarketHistoryAsync,
  selectMarketHistory,
  type MarketHistoryPoint,
} from '../src/services/marketHistory';

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    size: () => map.size,
  };
}

function samplePoint(i: number, baseMs = Date.parse('2026-12-14T00:00:00Z')): MarketHistoryPoint {
  return {
    itemId: `item-${i % 250}`,
    nameEn: `Currency ${i % 250}`,
    nameKo: `화폐 ${i % 250}`,
    league: 'Conquerors of Wraeclast',
    quoteCurrency: 'exalted',
    provider: 'poe.ninja',
    observedAt: new Date(baseMs - Math.floor(i / 250) * 3_600_000).toISOString(),
    priceEx: 1 + (i % 100) * 0.5,
    volume: 10 + (i % 50),
    kind: 'ggg-hourly',
    usableForCraftCost: true,
  };
}

describe('localVaultDb (IndexedDB abstraction & fallback)', () => {
  it('supports CRUD, bulk setMany, count, delete, and clear across all defined stores', async () => {
    const vault = createMemoryVaultBackend();
    expect(vault.kind).toBe('memory');
    for (const store of LOCAL_VAULT_STORES) {
      await vault.set(store, 'k1', { ok: true, store });
      expect(await vault.get(store, 'k1')).toEqual({ ok: true, store });
      expect(await vault.count(store)).toBe(1);
    }

    await vault.setMany('map_runs', [
      { key: 'r1', value: { zone: 'Sandspit', netEx: 12 } },
      { key: 'r2', value: { zone: 'Cemetery', netEx: 34 } },
    ]);
    expect(await vault.count('map_runs')).toBe(3);
    await vault.delete('map_runs', 'k1');
    expect(await vault.count('map_runs')).toBe(2);
    const all = await vault.getAll<{ zone: string; netEx: number }>('map_runs');
    expect(all.map((e) => e.key).sort()).toEqual(['r1', 'r2']);
    await vault.clear('map_runs');
    expect(await vault.count('map_runs')).toBe(0);
  });

  it('migrates legacy localStorage data exactly once and preserves original key as rollback safety net', async () => {
    const vault = createMemoryVaultBackend();
    const legacy = makeMemoryStorage();
    const seeded = [samplePoint(0), samplePoint(1)];
    legacy.setItem(MARKET_HISTORY_STORAGE_KEY, JSON.stringify(seeded));

    const first = await migrateLegacyLocalStorageKey<MarketHistoryPoint[]>({
      legacyKey: MARKET_HISTORY_STORAGE_KEY,
      targetStore: 'market_history',
      targetKey: 'points.v1',
      parse: (raw) => JSON.parse(raw) as MarketHistoryPoint[],
      storage: legacy,
      vault,
    });
    expect(first.migrated).toBe(true);
    expect(first.value).toHaveLength(2);
    expect(legacy.getItem(MARKET_HISTORY_STORAGE_KEY)).not.toBeNull();

    // Second invocation is idempotent and does not re-migrate.
    const second = await migrateLegacyLocalStorageKey<MarketHistoryPoint[]>({
      legacyKey: MARKET_HISTORY_STORAGE_KEY,
      targetStore: 'market_history',
      targetKey: 'points.v1',
      parse: (raw) => JSON.parse(raw) as MarketHistoryPoint[],
      storage: legacy,
      vault,
    });
    expect(second.migrated).toBe(false);
    expect(second.value).toHaveLength(2);
  });

  it('persists and queries 50,000 market history rows cleanly and supports JSON export/import roundtrip', async () => {
    const vault = createMemoryVaultBackend();
    const legacy = makeMemoryStorage();
    const nowMs = Date.parse('2026-12-14T12:00:00Z');
    const batch: MarketHistoryPoint[] = Array.from({ length: 50_000 }, (_, i) => samplePoint(i, nowMs));

    const t0 = performance.now();
    const saved = await persistMarketHistoryAsync(batch, vault, legacy, nowMs);
    const writeMs = performance.now() - t0;
    expect(saved).toHaveLength(50_000);

    const t1 = performance.now();
    const readBack = await readMarketHistoryAsync(vault, legacy);
    const selected = selectMarketHistory(readBack, {
      league: 'Conquerors of Wraeclast',
      itemId: 'item-0',
      window: '30d',
      nowMs,
    });
    const readMs = performance.now() - t1;

    expect(readBack).toHaveLength(50_000);
    expect(selected.length).toBeGreaterThan(100);
    // Keep a generous ceiling for CI machines while confirming sub-second responsiveness.
    expect(writeMs).toBeLessThan(3_000);
    expect(readMs).toBeLessThan(1_500);

    // LocalStorage fallback holds only bounded recent slice (<= 5,000), while vault keeps full 50,000.
    const legacyRows = JSON.parse(legacy.getItem(MARKET_HISTORY_STORAGE_KEY) ?? '[]') as unknown[];
    expect(legacyRows.length).toBeLessThanOrEqual(5_000);

    const json = exportMarketHistoryJson(selected);
    const reimported = importMarketHistoryJson(json, [], nowMs);
    expect(reimported.importedCount).toBe(selected.length);
    expect(reimported.skippedCount).toBe(0);
    expect(reimported.points).toEqual(selected);
  });
});
