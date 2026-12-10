import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSquadServer } from '../server/index.mjs';
import {
  clearUniqueMarketCache,
  extractPopularUniqueNames,
  fetchUniqueMarketSnapshot,
  parsePoe2ScoutUniqueEconomy,
  parsePoeNinjaUniqueEconomy,
  type UniqueMarketSnapshot,
} from '../src/services/marketRates';

const serversToClose: Array<{ close: () => Promise<void> }> = [];

async function startSquadTestServer(overrides: Parameters<typeof createSquadServer>[0] = {}) {
  const instance = createSquadServer({
    dbPath: ':memory:',
    inviteCode: 'test-squad',
    skipExternalFetch: true,
    disableRateLimit: true,
    ...overrides,
  });
  await new Promise<void>((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const addr = instance.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  serversToClose.push({
    close: async () => {
      instance.server.closeAllConnections?.();
      await new Promise<void>((resolve) => instance.server.close(() => resolve()));
      instance.store.close();
    },
  });
  return `http://127.0.0.1:${port}`;
}

async function startMockSnapshotServer(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void) {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  serversToClose.push({
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  });
  return `http://127.0.0.1:${port}`;
}

beforeEach(() => {
  clearUniqueMarketCache();
});

afterEach(async () => {
  clearUniqueMarketCache();
  while (serversToClose.length > 0) {
    const entry = serversToClose.pop()!;
    await entry.close();
  }
});

describe('유니크 아이템 시세 파서 및 스냅샷 (uniqueMarketRates)', () => {
  it('parsePoeNinjaUniqueEconomy가 Divine->Ex 환율, 폴백 환율, 최저가 중복 병합 및 매물 수를 처리한다', () => {
    const payload = {
      core: {
        primary: 'divine',
        rates: { exalted: 120 },
      },
      lines: [
        { name: 'Headhunter', primaryValue: 14.25, count: 40 },
        { name: 'headhunter', primaryValue: 12.11, listingCount: 25 },
        { detailsId: 'Astramentis', primaryValue: 20.04, volumePrimaryValue: 18 },
        { id: 'tabula-rasa', exaltedValue: 15.67, count: 10 },
        { name: 'Zero Item', primaryValue: 0, count: 5 },
        { name: '', primaryValue: 5 },
      ],
    };

    const parsed = parsePoeNinjaUniqueEconomy(payload);
    expect(parsed.divineExRate).toBe(120);
    // 12.11 * 120 = 1453.2 < 14.25 * 120 = 1710 -> keeps cheapest 1453.2
    expect(parsed.priceExByName['headhunter']).toBe(1453.2);
    expect(parsed.listingCountByName['headhunter']).toBe(65);
    expect(parsed.priceExByName['astramentis']).toBe(2404.8);
    expect(parsed.listingCountByName['astramentis']).toBe(18);
    expect(parsed.priceExByName['tabula-rasa']).toBe(15.7);
    expect(parsed.priceExByName['zero item']).toBeUndefined();

    // Fallback divine rate when core.rates.exalted is absent; unconverted chaosEquivalent is NOT treated as Exalted.
    const noRatePayload = {
      core: { primary: 'divine' },
      lines: [
        { name: 'Dream Fragments', primaryValue: 7.5, count: 33 },
        { name: 'Ingenuity', divineValue: 3.24, count: 12 },
        { name: 'Budget Ring', chaosEquivalent: 9.44, count: 50 },
      ],
    };
    const fallbackParsed = parsePoeNinjaUniqueEconomy(noRatePayload, 110);
    expect(fallbackParsed.divineExRate).toBe(110);
    expect(fallbackParsed.priceExByName['dream fragments']).toBe(825);
    expect(fallbackParsed.priceExByName['ingenuity']).toBe(356.4);
    expect(fallbackParsed.priceExByName['budget ring']).toBeUndefined();
  });

  it('parsePoe2ScoutUniqueEconomy가 currentPrice, 중복 최저가 및 quantity 합산을 파싱한다', () => {
    const scoutJson = {
      items: [
        { name: 'Dream Fragments', currentPrice: 890.26, quantity: 14 },
        { text: 'dream fragments', currentPrice: 850.04, listingCount: 6 },
        { apiId: 'pillar-of-the-caged-god', currentPrice: 12.34, count: 110 },
        { name: 'Broken Entry', currentPrice: -3, quantity: 99 },
      ],
    };

    const parsed = parsePoe2ScoutUniqueEconomy(scoutJson);
    expect(parsed.priceExByName['dream fragments']).toBe(850);
    expect(parsed.listingCountByName['dream fragments']).toBe(20);
    expect(parsed.priceExByName['pillar-of-the-caged-god']).toBe(12.3);
    expect(parsed.listingCountByName['pillar-of-the-caged-god']).toBe(110);
    expect(parsed.priceExByName['broken entry']).toBeUndefined();
  });

  it('extractPopularUniqueNames가 매물 수 기준 상위 20%와 가격 기준 폴백을 정확히 산출한다', () => {
    const prices: Record<string, number> = {};
    const counts: Record<string, number> = {};
    for (let i = 1; i <= 10; i++) {
      const name = `unique-${String(i).padStart(2, '0')}`;
      prices[name] = i * 10;
      counts[name] = (11 - i) * 5; // unique-01 has 50, unique-02 has 45, ...
    }

    // By listing count: top 20% of 10 = 2 items
    expect(extractPopularUniqueNames(prices, counts, 0.2)).toEqual(['unique-01', 'unique-02']);

    // When listingCountByName has < 3 entries, falls back to priceExByName desc
    expect(extractPopularUniqueNames(prices, { 'unique-01': 50, 'unique-02': 45 }, 0.2)).toEqual([
      'unique-10',
      'unique-09',
    ]);

    // Clamps topFraction to [0.05, 0.5]
    expect(extractPopularUniqueNames(prices, counts, 0.9)).toHaveLength(5);
    expect(extractPopularUniqueNames(prices, counts, 0.01)).toHaveLength(1);
  });

  it('fetchUniqueMarketSnapshot이 오프라인 환경에서 예외 없이 isLive: false 스냅샷을 반환하고, 실패 URL도 안전히 처리한다', async () => {
    const offline = await fetchUniqueMarketSnapshot('Conquerors of Wraeclast', { divineExRate: 115 });
    expect(offline.isLive).toBe(false);
    expect(offline.league).toBe('Conquerors of Wraeclast');
    expect(offline.source).toBe('오프라인 시세 미확인');
    expect(offline.divineExRate).toBe(115);
    expect(offline.priceExByName).toEqual({});
    expect(offline.popularUniqueNames).toEqual([]);

    const badServer = await startMockSnapshotServer((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'boom' }));
    });
    const failed = await fetchUniqueMarketSnapshot('Conquerors of Wraeclast', { serverBaseUrl: badServer });
    expect(failed.isLive).toBe(false);
    expect(failed.priceExByName).toEqual({});
  });

  it('createSquadServer의 GET /api/market/uniques 및 serverBaseUrl 연동·10분 캐시가 동작한다', async () => {
    const base = await startSquadTestServer({ skipExternalFetch: true });

    const defaultResp = await fetch(`${base}/api/market/uniques`);
    expect(defaultResp.status).toBe(200);
    const defaultJson = (await defaultResp.json()) as UniqueMarketSnapshot;
    expect(defaultJson.league).toBe('Conquerors of Wraeclast');
    expect(defaultJson.isLive).toBe(false);
    expect(defaultJson.priceExByName).toEqual({});
    expect(defaultJson.popularUniqueNames).toEqual([]);

    const customResp = await fetch(
      `${base}/api/market/uniques?league=${encodeURIComponent('Hardcore Conquerors')}`,
    );
    expect(customResp.status).toBe(200);
    const customJson = (await customResp.json()) as UniqueMarketSnapshot;
    expect(customJson.league).toBe('Hardcore Conquerors');

    const viaClient = await fetchUniqueMarketSnapshot('Hardcore Conquerors', { serverBaseUrl: base });
    expect(viaClient.league).toBe('Hardcore Conquerors');
    expect(viaClient.isLive).toBe(false);
    expect(viaClient.priceExByName).toEqual({});

    // Verify live server response parsing & 10-minute caching + force refresh
    clearUniqueMarketCache();
    let requestCount = 0;
    const mockLiveServer = await startMockSnapshotServer((req, res) => {
      requestCount += 1;
      expect(req.url).toContain('/api/market/uniques?league=Standard');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          league: 'Standard',
          source: 'poe.ninja 공개 Economy API (Standard · 10분 캐시)',
          updatedAt: '2026-12-10T00:00:00.000Z',
          isLive: true,
          divineExRate: 125,
          priceExByName: { headhunter: 1500, astramentis: 2200 },
          popularUniqueNames: ['headhunter'],
          listingCountByName: { headhunter: 80, astramentis: 12 },
        }),
      );
    });

    const first = await fetchUniqueMarketSnapshot('Standard', { serverBaseUrl: mockLiveServer });
    expect(first.isLive).toBe(true);
    expect(first.divineExRate).toBe(125);
    expect(first.priceExByName['headhunter']).toBe(1500);
    expect(first.popularUniqueNames).toEqual(['headhunter']);
    expect(requestCount).toBe(1);

    const second = await fetchUniqueMarketSnapshot('standard', { serverBaseUrl: mockLiveServer });
    expect(second.priceExByName['astramentis']).toBe(2200);
    expect(requestCount).toBe(1);

    await fetchUniqueMarketSnapshot('Standard', { serverBaseUrl: mockLiveServer, force: true });
    expect(requestCount).toBe(2);
  });
});
