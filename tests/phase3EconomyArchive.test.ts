import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { createSquadServer } from '../server/index.mjs';
import { buildMarketChartGeometry, MarketHistoryChart } from '../src/components/MarketHistoryChart';
import {
  decomposeStashDiff,
  findBestExchangePaths,
  loadStashSnapshotsFromVault,
  saveStashSnapshotToVault,
  type ExchangeEdge,
  type StashSnapshot,
} from '../src/engine/stashDiffEngine';
import type { MarketHistoryPoint } from '../src/services/marketHistory';

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (closers.length > 0) await closers.pop()!();
});

describe('Server SQLite Market Archiver & Non-Interpolated SVG History Chart (WP-21)', () => {
  it('archives hourly market snapshots in SQLite and serves GET /api/market/history', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-mkt-arch-'));
    const dbPath = path.join(tmpDir, 'squad.sqlite');
    const { server, marketArchive } = createSquadServer({
      dbPath,
      skipExternalFetch: true,
      disableRateLimit: true,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => {
            fs.rmSync(tmpDir, { recursive: true, force: true });
            resolve();
          });
        }),
    );

    const now = Date.now();
    marketArchive!.recordRatesPayload(
      {
        league: 'Conquerors of Wraeclast',
        source: 'poe2scout',
        items: [{ id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 82 }],
      },
      now - 48 * 3_600_000,
    );
    marketArchive!.recordRatesPayload(
      {
        league: 'Conquerors of Wraeclast',
        source: 'poe2scout',
        items: [{ id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 95 }],
      },
      now - 2 * 3_600_000,
    );

    const listRes = await fetch(`${baseUrl}/api/market/history?league=Conquerors%20of%20Wraeclast`);
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.items.length).toBe(1);

    const histRes = await fetch(`${baseUrl}/api/market/history?league=Conquerors%20of%20Wraeclast&item=divine&days=7`);
    expect(histRes.status).toBe(200);
    const histData = await histRes.json();
    expect(histData.points.length).toBe(2);
    expect(histData.points[0].priceEx).toBe(82);
    expect(histData.points[1].priceEx).toBe(95);
  });

  it('draws dashed gap connectors across missing time windows instead of solid interpolation', () => {
    const series: MarketHistoryPoint[] = [
      { league: 'L', itemId: 'div', nameEn: 'Divine Orb', nameKo: '신성한 오브', provider: 'poe2scout', observedAt: '2026-12-01T00:00:00Z', priceEx: 80, quoteCurrency: 'exalted', kind: 'provider-current', volume: 100, usableForCraftCost: true },
      { league: 'L', itemId: 'div', nameEn: 'Divine Orb', nameKo: '신성한 오브', provider: 'poe2scout', observedAt: '2026-12-01T06:00:00Z', priceEx: 82, quoteCurrency: 'exalted', kind: 'provider-current', volume: 120, usableForCraftCost: true },
      // 3-day missing gap (> 18h threshold!)
      { league: 'L', itemId: 'div', nameEn: 'Divine Orb', nameKo: '신성한 오브', provider: 'poe2scout', observedAt: '2026-12-04T06:00:00Z', priceEx: 96, quoteCurrency: 'exalted', kind: 'provider-current', volume: 140, usableForCraftCost: true },
      { league: 'L', itemId: 'div', nameEn: 'Divine Orb', nameKo: '신성한 오브', provider: 'poe2scout', observedAt: '2026-12-04T12:00:00Z', priceEx: 98, quoteCurrency: 'exalted', kind: 'provider-current', volume: 150, usableForCraftCost: true },
    ];

    const geom = buildMarketChartGeometry(series, 520, 140, 18);
    expect(geom).not.toBeNull();
    expect(geom!.gapCount).toBe(1);
    expect(geom!.solidSegments.length).toBe(2);
    expect(geom!.gapSegments.length).toBe(1);

    const html = renderToStaticMarkup(React.createElement(MarketHistoryChart, { series }));
    expect(html).toContain('미관측 공백 1구간');
    expect(html).toContain('stroke-dasharray="4 4"');
  });
});

describe('Stash Net-Worth Decomposition & Multi-Hop Currency Exchange Optimizer (WP-22)', () => {
  it('satisfies exact ΔTotal === PriceEffect + QuantityEffect + CrossEffect and persists to IndexedDB vault', async () => {
    const before: StashSnapshot = {
      id: 'st-1',
      labelKo: '전날',
      league: 'Conquerors of Wraeclast',
      takenAt: '2026-12-13T00:00:00Z',
      items: [
        { id: 'divine', name: 'Divine Orb', quantity: 5, unitPriceEx: 80 }, // 400
        { id: 'chaos', name: 'Chaos Orb', quantity: 20, unitPriceEx: 10 }, // 200
        { id: 'exalted', name: 'Exalted Orb', quantity: 100, unitPriceEx: 1 }, // 100 -> total 700
      ],
    };
    const after: StashSnapshot = {
      id: 'st-2',
      labelKo: '오늘',
      league: 'Conquerors of Wraeclast',
      takenAt: '2026-12-14T00:00:00Z',
      items: [
        { id: 'divine', name: 'Divine Orb', quantity: 8, unitPriceEx: 100 }, // 800 (+100 price, +240 qty, +60 cross)
        { id: 'chaos', name: 'Chaos Orb', quantity: 15, unitPriceEx: 12 }, // 180 (+40 price, -50 qty, -10 cross)
        { id: 'exalted', name: 'Exalted Orb', quantity: 250, unitPriceEx: 1 }, // 250 (+0 price, +150 qty, 0 cross)
      ],
    };

    const diff = decomposeStashDiff(before, after);
    expect(diff.totalBeforeEx).toBe(700);
    expect(diff.totalAfterEx).toBe(1230);
    expect(diff.deltaTotalEx).toBe(530);
    expect(diff.priceEffectEx).toBe(140);
    expect(diff.quantityEffectEx).toBe(340);
    expect(diff.crossEffectEx).toBe(50);
    expect(diff.identityResidualEx).toBeLessThan(1e-9);

    await saveStashSnapshotToVault(before);
    await saveStashSnapshotToVault(after);
    const loaded = await loadStashSnapshotsFromVault();
    expect(loaded.length).toBeGreaterThanOrEqual(2);
    expect(loaded[0].id).toBe('st-2');
  });

  it('discovers higher-yield multi-hop currency exchange route over direct conversion', () => {
    const edges: ExchangeEdge[] = [
      { from: 'Exalted', to: 'Divine', rate: 0.01, goldFeePerUnit: 800 }, // 200 Ex -> 2.00 Div
      { from: 'Exalted', to: 'Chaos', rate: 0.1, goldFeePerUnit: 100 }, // 200 Ex -> 20 Chaos
      { from: 'Chaos', to: 'Divine', rate: 0.11, goldFeePerUnit: 750 }, // 20 Chaos -> 2.20 Div!
    ];
    const routes = findBestExchangePaths(edges, 'Exalted', 'Divine', 200, 3);
    expect(routes.length).toBe(2);
    expect(routes[0].hops).toEqual(['Exalted', 'Chaos', 'Divine']);
    expect(routes[0].outputAmount).toBe(2.2);
    expect(routes[1].hops).toEqual(['Exalted', 'Divine']);
    expect(routes[1].outputAmount).toBe(2);
  });
});
