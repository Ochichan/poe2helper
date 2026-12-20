import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSquadServer } from '../server/index.mjs';
import * as nativeBridge from '../src/services/nativeBridge';
import type { MarketRatesPayload } from '../src/types/poe2';
import {
  clearDesktopMarketCache,
  clearUniqueMarketCache,
  extractPopularUniqueNames,
  fetchStandaloneDesktopMarketRates,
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
  it('distinguishes two empty currency feeds from an outage and picks up the first quote on desktop and server', async () => {
    const league = 'Conquerors of Wraeclast';
    let currencyFeed: 'offline' | 'empty' | 'priced' = 'offline';
    const provider = async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.includes('/api/trade2/data/leagues')) return Response.json({ result: [{ id: league, realm: 'poe2' }] });
      if (url.includes('type=Currency')) {
        if (currencyFeed === 'offline') return new Response(null, { status: 503 });
        const lines = currencyFeed === 'priced' ? [{ id: 'divine', primaryValue: 8.5 }] : [];
        return Response.json({ core: { primary: 'exalted' }, lines });
      }
      if (url.includes('category=currency')) return Response.json({ Pages: 0, Items: [] });
      return new Response(null, { status: 404 });
    };
    const base = await startSquadTestServer({ skipExternalFetch: false, fetchFn: provider });
    const endpoint = `${base}/api/market/rates?league=${encodeURIComponent(league)}`;
    const rates = async (): Promise<MarketRatesPayload> => (await fetch(endpoint)).json();
    const clock = vi.spyOn(Date, 'now');
    const time = Date.now();
    vi.spyOn(nativeBridge, 'isTauriRuntime').mockReturnValue(true);
    vi.spyOn(nativeBridge, 'fetchOfficialTradeApi').mockImplementation(async (url) => {
      const response = await provider(url);
      return { status: response.status, body: await response.text(), headers: {} };
    });
    clearDesktopMarketCache();
    try {
      const offline = await rates();
      expect(offline.isLive).toBe(false);
      expect(offline.items.length).toBeGreaterThan(0);
      expect(await fetchStandaloneDesktopMarketRates(league, offline)).toBeNull();
      currencyFeed = 'empty';
      clock.mockReturnValue(time + 61_000);
      const waiting = { league, isLive: false, awaitingQuotes: true, items: [] };
      expect(await rates()).toMatchObject(waiting);
      expect(await fetchStandaloneDesktopMarketRates(league, offline)).toMatchObject(waiting);
      expect(await fetchStandaloneDesktopMarketRates(league, offline)).toMatchObject(waiting);
      currencyFeed = 'priced';
      clock.mockReturnValue(time + 122_000);
      for (const live of [await rates(), await fetchStandaloneDesktopMarketRates(league, offline)]) {
        expect(live?.isLive).toBe(true);
        expect(live?.awaitingQuotes).toBeFalsy();
        expect(live?.items.find((row) => row.id === 'divine')?.priceEx).toBe(8.5);
      }
    } finally {
      clearDesktopMarketCache();
      vi.restoreAllMocks();
    }
  });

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
    expect(fallbackParsed.liveDivineExRate).toBeNull();
    expect(fallbackParsed.priceExByName['dream fragments']).toBe(825);
    expect(fallbackParsed.priceExByName['ingenuity']).toBe(356.4);
    expect(fallbackParsed.priceExByName['budget ring']).toBeUndefined();
    expect(parsed.liveDivineExRate).toBe(120);
  });

  it('parsePoe2ScoutUniqueEconomy가 PascalCase v1 API와 camelCase 레거시 응답을 모두 파싱한다', () => {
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

    const v1Pascal = parsePoe2ScoutUniqueEconomy({
      CurrentPage: 1,
      Pages: 1,
      Total: 1,
      Items: [
        { Name: 'Temporalis', Text: 'Temporalis Silk Robe', CurrentPrice: 2400.56, CurrentQuantity: 7 },
      ],
    });
    expect(v1Pascal.priceExByName['temporalis']).toBe(2400.6);
    expect(v1Pascal.listingCountByName['temporalis']).toBe(7);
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

  it('PR #35 리뷰 수정: live divine 환율 보존, 미등록 리그 팬아웃 차단, 오프라인 음수 캐시 및 동시 요청 중복 제거', async () => {
    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);

      // League discovery endpoints
      if (url.includes('/poe2/api/data/index-state')) {
        return new Response(
          JSON.stringify({ economyLeagues: [{ name: 'Standard', hardcore: false, isPrivate: false }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/poe2/Leagues')) {
        return new Response(
          JSON.stringify([{ Value: 'Standard', IsCurrent: true, DivinePrice: 350 }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/trade2/data/leagues')) {
        return new Response(
          JSON.stringify({ result: [{ id: 'Standard', realm: 'poe2', text: 'Standard' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // UniqueArmours carries live divineExRate = 360; UniqueWeapons omits core.rates (must NOT overwrite 360 with fallback 112).
      if (url.includes('type=UniqueArmours') && url.includes('league=Standard')) {
        return new Response(
          JSON.stringify({
            core: { primary: 'divine', rates: { exalted: 360 } },
            lines: [{ name: 'Temporalis', primaryValue: 10, count: 12 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('type=UniqueWeapons') && url.includes('league=Standard')) {
        return new Response(
          JSON.stringify({
            core: { primary: 'divine' },
            lines: [{ name: 'Widowhail', primaryValue: 2, count: 30 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/economy/stash/current/item/overview') && url.includes('league=Standard')) {
        return new Response(JSON.stringify({ core: { primary: 'divine' }, lines: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // Exchange Currency + Ritual for /api/market/rates
      if (url.includes('/economy/exchange/current/overview') && url.includes('type=Currency') && url.includes('league=Standard')) {
        return new Response(
          JSON.stringify({
            core: { primary: 'divine', rates: { exalted: 360 }, items: [{ id: 'divine', name: 'Divine Orb' }] },
            items: [{ id: 'chaos', name: 'Chaos Orb' }],
            lines: [
              { id: 'divine', primaryValue: 1, volumePrimaryValue: 500 },
              { id: 'chaos', primaryValue: 0.05, volumePrimaryValue: 400, sparkline: { totalChange: 5, data: [0, 5] } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/economy/exchange/current/overview') && url.includes('type=Ritual') && url.includes('league=Standard')) {
        return new Response(
          JSON.stringify({
            core: { primary: 'divine', rates: { exalted: 360 } },
            items: [{ id: 'an-audience-with-the-king', name: 'An Audience with the King' }],
            lines: [{ id: 'an-audience-with-the-king', primaryValue: 0.5, volumePrimaryValue: 20 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('', { status: 404 });
    };

    const base = await startSquadTestServer({ skipExternalFetch: false, fetchFn: mockFetch });

    // 1. Live league discovery endpoint
    const leaguesResp = await fetch(`${base}/api/market/leagues`);
    expect(leaguesResp.status).toBe(200);
    const leaguesJson = (await leaguesResp.json()) as { isLive: boolean; leagues: Array<{ slug: string }> };
    expect(leaguesJson.isLive).toBe(true);
    expect(leaguesJson.leagues.some((l) => l.slug === 'Standard')).toBe(true);

    // 2. Arbitrary unknown league must NOT fan out to poe.ninja or poe2scout market endpoints.
    calledUrls.length = 0;
    const bogon = await fetch(`${base}/api/market/uniques?league=attacker-random-league-xyz`);
    expect(bogon.status).toBe(200);
    const bogonJson = (await bogon.json()) as UniqueMarketSnapshot;
    expect(bogonJson.isLive).toBe(false);
    expect(calledUrls.filter((u) => u.includes('/economy/') || u.includes('/Uniques/'))).toHaveLength(0);

    // 3. Concurrent requests for an offline known league share one in-flight probe AND cache the offline snapshot for 60s.
    calledUrls.length = 0;
    const [o1, o2] = await Promise.all([
      fetch(`${base}/api/market/uniques?league=Hardcore`),
      fetch(`${base}/api/market/uniques?league=Hardcore`),
    ]);
    expect(o1.status).toBe(200);
    expect(o2.status).toBe(200);
    const firstOfflineCalls = calledUrls.length;
    expect(firstOfflineCalls).toBeLessThanOrEqual(4); // 2 ninja probes + 2 scout probes max, deduplicated across o1 & o2

    // Subsequent call within 60s hits negative cache with 0 outbound calls.
    calledUrls.length = 0;
    const o3 = await fetch(`${base}/api/market/uniques?league=Hardcore`);
    expect(o3.status).toBe(200);
    expect(calledUrls).toHaveLength(0);

    // 4. Live unique fetch preserves live divineExRate (360) even when UniqueWeapons lacks core.rates.
    calledUrls.length = 0;
    const liveUniq = await fetch(`${base}/api/market/uniques?league=Standard`);
    expect(liveUniq.status).toBe(200);
    const liveUniqJson = (await liveUniq.json()) as UniqueMarketSnapshot;
    expect(liveUniqJson.isLive).toBe(true);
    expect(liveUniqJson.divineExRate).toBe(360);
    expect(liveUniqJson.priceExByName['temporalis']).toBe(3600);
    expect(liveUniqJson.priceExByName['widowhail']).toBe(720); // converted at preserved live 360 rate!

    // 5. Live /api/market/rates hits /economy/exchange/current/overview and joins items[] across categories (Currency + Ritual).
    const liveRatesResp = await fetch(`${base}/api/market/rates?league=Standard`);
    expect(liveRatesResp.status).toBe(200);
    const liveRates = (await liveRatesResp.json()) as {
      isLive: boolean;
      items: Array<{ id: string; priceEx: number }>;
    };
    expect(liveRates.isLive).toBe(true);
    expect(liveRates.items.find((i) => i.id === 'divine')?.priceEx).toBe(360);
    expect(liveRates.items.find((i) => i.id === 'chaos')?.priceEx).toBe(18);
    expect(liveRates.items.find((i) => i.id === 'audience-king')?.priceEx).toBe(180);

    // 6. PR #36 ph-review: 40 random unknown leagues must NOT evict the cached live Standard entry.
    calledUrls.length = 0;
    for (let i = 0; i < 40; i++) {
      const r = await fetch(`${base}/api/market/uniques?league=unknown-evict-${i}`);
      expect(r.status).toBe(200);
    }
    const stillCachedUniq = await fetch(`${base}/api/market/uniques?league=Standard`);
    expect(stillCachedUniq.status).toBe(200);
    const stillCachedRates = await fetch(`${base}/api/market/rates?league=Standard`);
    expect(stillCachedRates.status).toBe(200);
    expect(calledUrls).toHaveLength(0);
  });

  it('PR #36 리뷰 수정: /api/market/uniques 선행 호출 시 실시간 환율 조회 및 poe2scout 다중 페이지 수집', async () => {
    // Part A: poe.ninja unique payloads omit core.rates.exalted -> must fetch live exchange Currency divine rate (420), NOT fallback 112.
    const liveExchangeServer = await startSquadTestServer({
      skipExternalFetch: false,
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes('/economy/stash/current/item/overview') && url.includes('type=UniqueArmours')) {
          return new Response(
            JSON.stringify({
              core: { primary: 'divine' },
              lines: [{ name: 'Temporalis', primaryValue: 2, count: 10 }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/economy/stash/current/item/overview')) {
          return new Response(JSON.stringify({ core: { primary: 'divine' }, lines: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/economy/exchange/current/overview') && url.includes('type=Currency')) {
          return new Response(
            JSON.stringify({
              core: { primary: 'divine', rates: { exalted: 420 } },
              lines: [{ id: 'divine', primaryValue: 1 }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('', { status: 404 });
      },
    });

    const uniqResp = await fetch(`${liveExchangeServer}/api/market/uniques?league=Standard`);
    expect(uniqResp.status).toBe(200);
    const uniqJson = (await uniqResp.json()) as UniqueMarketSnapshot;
    expect(uniqJson.isLive).toBe(true);
    expect(uniqJson.divineExRate).toBe(420);
    expect(uniqJson.priceExByName['temporalis']).toBe(840); // 2 * 420, NOT 2 * 112

    // Part B: poe.ninja 404 -> poe2scout fallback fetches ALL pages (page=1 and page=2) for both currencies and uniques.
    const paginatedScoutServer = await startSquadTestServer({
      skipExternalFetch: false,
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes('/Currencies/ByCategory') && url.includes('category=currency')) {
          if (url.includes('page=2')) {
            return new Response(
              JSON.stringify({
                CurrentPage: 2,
                Pages: 2,
                Items: [{ ApiId: 'annul', Text: 'Orb of Annulment', CurrentPrice: 55, CurrentQuantity: 80 }],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              CurrentPage: 1,
              Pages: 2,
              Items: [{ ApiId: 'divine', Text: 'Divine Orb', CurrentPrice: 250, CurrentQuantity: 200 }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/Uniques/ByCategory') && url.includes('category=armour')) {
          if (url.includes('page=2')) {
            return new Response(
              JSON.stringify({
                CurrentPage: 2,
                Pages: 2,
                Items: [{ Name: 'Morior Invictus', CurrentPrice: 640, CurrentQuantity: 15 }],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              CurrentPage: 1,
              Pages: 2,
              Items: [{ Name: 'Temporalis', CurrentPrice: 2100, CurrentQuantity: 5 }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('', { status: 404 });
      },
    });

    const scoutRates = (await (await fetch(`${paginatedScoutServer}/api/market/rates?league=Standard`)).json()) as {
      isLive: boolean;
      items: Array<{ id: string; priceEx: number }>;
    };
    expect(scoutRates.isLive).toBe(true);
    expect(scoutRates.items.find((i) => i.id === 'divine')?.priceEx).toBe(250);
    expect(scoutRates.items.find((i) => i.id === 'annul')?.priceEx).toBe(55); // from page=2!

    const scoutUniq = (await (await fetch(`${paginatedScoutServer}/api/market/uniques?league=Standard`)).json()) as UniqueMarketSnapshot;
    expect(scoutUniq.isLive).toBe(true);
    expect(scoutUniq.priceExByName['temporalis']).toBe(2100);
    expect(scoutUniq.priceExByName['morior invictus']).toBe(640); // from page=2!
  });

  it('retries failed expansions on desktop and server but caches valid empty categories', async () => {
    const league = 'Conquerors of Wraeclast';
    let fail = true;
    let calls = 0;
    const provider = async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.includes('/api/trade2/data/leagues')) return Response.json({ result: [{ id: league, realm: 'poe2' }] });
      const core = { primary: 'exalted' };
      const type = new URL(url).searchParams.get('type');
      if (type === 'Currency') return Response.json({ core, lines: [{ id: 'divine', primaryValue: 10 }] });
      if (type === 'PrecursorTablets') {
        calls++;
        if (fail) return new Response(null, { status: 503 });
        return Response.json({ core, lines: [{ id: 42, name: 'Delirium Tablet', variant: 'Rare', primaryValue: 2 }] });
      }
      return Response.json({ core, lines: [] });
    };
    clearDesktopMarketCache();
    const base = await startSquadTestServer({ skipExternalFetch: false, fetchFn: provider });
    const offline = { league, source: 'offline', updatedAt: '', items: [
      { id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 1, trend: [], category: 'currency' as const },
    ] };
    vi.spyOn(nativeBridge, 'isTauriRuntime').mockReturnValue(true);
    vi.spyOn(nativeBridge, 'fetchOfficialTradeApi').mockImplementation(async url => {
      const response = await provider(url);
      return { status: response.status, body: await response.text(), headers: {} };
    });
    const both = async (): Promise<(MarketRatesPayload | null)[]> => [
      await fetchStandaloneDesktopMarketRates(league, offline, { expanded: true }),
      await (await fetch(`${base}/api/market/rates?league=${encodeURIComponent(league)}&expanded=1`)).json(),
    ];
    try {
      for (const rates of await both()) expect(rates?.missingMarkets).toEqual(['PrecursorTablets']);
      fail = false;
      for (const rates of await both()) {
        expect(rates?.missingMarkets).toBeUndefined();
        expect(rates?.items.some(row => row.category === 'tablets')).toBe(true);
      }
      await both();
      expect(calls).toBe(4);
    } finally {
      clearDesktopMarketCache();
      vi.restoreAllMocks();
    }
  });
});
