import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildTrade2BrowserUrl,
  fetchTrade2Listings,
  getTrade2RateLimitStatus,
  parseTrade2RateLimitHeaders,
  resetTrade2RateLimitForTests,
  searchAndFetchTrade2Listings,
  searchTrade2,
  subscribeTrade2RateLimit,
  type Trade2ApiListingEntry,
} from '../src/services/trade2Client';
import {
  convertTrade2EntriesToPobListings,
  summarizeTrade2PriceBand,
  toPob2EnglishItemText,
  trade2EntryToPobListing,
} from '../src/engine/trade2ItemToPob';
import {
  buildWeightedSumTrade2Query,
  parseItemForTradeQuery,
  serializeTrade2QueryPayload,
  setTradeQueryStatDictionaryForTests,
  updateDraftRollMargin,
} from '../src/engine/tradeQueryBuilder';
import type { TradeStatDictionaryPayload } from '../src/services/tradeStatDictionary';

const currentStats = JSON.parse(
  fs.readFileSync(path.resolve('public/data/poe2-kakao-stats-ko-current.json'), 'utf8'),
) as TradeStatDictionaryPayload;

describe('trade2Client, trade2ItemToPob, and tradeQueryBuilder', () => {
  beforeEach(() => {
    resetTrade2RateLimitForTests();
    setTradeQueryStatDictionaryForTests(currentStats.pairs);
  });

  afterEach(() => {
    resetTrade2RateLimitForTests();
    setTradeQueryStatDictionaryForTests(null);
  });

  it('parses x-rate-limit headers and enters cooldown on 429 or exhausted bucket', () => {
    const now = 1_700_000_000_000;
    const healthy = parseTrade2RateLimitHeaders(
      {
        'x-rate-limit-rules': 'Ip',
        'x-rate-limit-ip': '12:4:10,16:12:300',
        'x-rate-limit-ip-state': '2:4:0,5:12:0',
      },
      200,
      now,
    );
    expect(healthy.rules).toHaveLength(2);
    expect(healthy.rules[0]).toMatchObject({ maxHits: 12, currentHits: 2, remaining: 10 });
    expect(healthy.retryAfterSec).toBe(0);

    const limited = parseTrade2RateLimitHeaders(
      {
        'x-rate-limit-rules': 'Ip',
        'x-rate-limit-ip': '12:4:10',
        'x-rate-limit-ip-state': '12:4:15',
        'retry-after': '18',
      },
      429,
      now,
    );
    expect(limited.retryAfterSec).toBe(18);
    expect(limited.cooldownUntilMs).toBe(now + 18_000);
  });

  it('routes kakao vs global hosts accurately for JSON API and browser URLs', async () => {
    const seenUrls: string[] = [];
    const seenEvents: number[] = [];
    const unsub = subscribeTrade2RateLimit((s) => seenEvents.push(s.lastStatus ?? 0));

    const fakeFetcher = async (url: string) => {
      seenUrls.push(url);
      if (url.includes('/search/poe2/')) {
        return {
          status: 200,
          body: JSON.stringify({ id: 'srch123', result: ['id1', 'id2'], total: 2 }),
          headers: {
            'x-rate-limit-rules': 'Ip',
            'x-rate-limit-ip': '12:4:10',
            'x-rate-limit-ip-state': '1:4:0',
          },
        };
      }
      return {
        status: 200,
        body: JSON.stringify({
          result: [
            {
              id: 'id1',
              listing: {
                method: 'securable',
                fee: 4500,
                indexed: new Date(Date.now() - 12 * 60_000).toISOString(),
                account: { name: 'Tester' },
                price: { amount: 15, currency: 'exalted' },
              },
              item: {
                name: 'Storm Crown',
                typeLine: 'Greathelm',
                ilvl: 82,
                frameType: 2,
                explicitMods: ['+95 to maximum Life'],
              },
            },
          ],
        }),
        headers: {
          'x-rate-limit-rules': 'Ip',
          'x-rate-limit-ip': '12:4:10',
          'x-rate-limit-ip-state': '1:4:0',
        },
      };
    };

    const krRes = await searchAndFetchTrade2Listings(
      'Conquerors of Wraeclast',
      { query: { status: { option: 'securable' } } },
      { realm: 'kakao', fetcher: fakeFetcher },
    );
    expect(krRes.ok).toBe(true);
    expect(seenUrls[0]).toBe('https://poe.kakaogames.com/api/trade2/search/poe2/Conquerors%20of%20Wraeclast');
    expect(seenUrls[1]).toBe('https://poe.kakaogames.com/api/trade2/fetch/id1,id2?query=srch123');
    if (krRes.ok) {
      expect(krRes.browserUrl).toBe('https://poe2.kakaogames.com/trade/search/poe2/Conquerors%20of%20Wraeclast/srch123');
      expect(krRes.data.entries).toHaveLength(1);
    }

    const globalRes = await searchTrade2(
      'Conquerors of Wraeclast',
      { query: { status: { option: 'online' } } },
      { realm: 'global', fetcher: fakeFetcher },
    );
    expect(globalRes.ok).toBe(true);
    expect(seenUrls[2]).toBe('https://www.pathofexile.com/api/trade2/search/poe2/Conquerors%20of%20Wraeclast');
    expect(buildTrade2BrowserUrl('Standard', { query: {} }, 'global')).toContain('https://pathofexile2.com/trade/search/poe2/Standard?q=');
    expect(seenEvents.length).toBeGreaterThanOrEqual(3);
    unsub();
  });

  it('enforces 429 cooldown and returns graceful desktopRequired fallback in web mode', async () => {
    const webFallback = await searchTrade2('Standard', { query: {} }, { realm: 'kakao' });
    expect(webFallback.ok).toBe(false);
    if (!webFallback.ok) {
      expect(webFallback.desktopRequired).toBe(true);
      expect(webFallback.browserUrl).toContain('https://poe2.kakaogames.com/trade/search/poe2/Standard');
    }

    let calls = 0;
    const rateLimitedFetcher = async () => {
      calls += 1;
      return {
        status: 429,
        body: JSON.stringify({ error: { message: 'Rate limit exceeded' } }),
        headers: {
          'retry-after': '25',
          'x-rate-limit-rules': 'Ip',
          'x-rate-limit-ip': '12:4:10',
          'x-rate-limit-ip-state': '12:4:25',
        },
      };
    };

    const first = await fetchTrade2Listings(['abc'], 'q1', { realm: 'global', fetcher: rateLimitedFetcher });
    expect(first.ok).toBe(false);
    if (!first.ok) {
      expect(first.rateLimited).toBe(true);
      expect(first.retryAfterSec).toBe(25);
    }
    expect(getTrade2RateLimitStatus('global').inCooldown).toBe(true);

    // Second call while in cooldown must short-circuit without hitting network
    const second = await fetchTrade2Listings(['def'], 'q1', { realm: 'global', fetcher: rateLimitedFetcher });
    expect(second.ok).toBe(false);
    expect(calls).toBe(1);
  });

  it('converts Trade2 fetch entries to PoB2 item text and computes price band summary', () => {
    const entries: Trade2ApiListingEntry[] = [
      {
        id: 'l1',
        listing: {
          method: 'securable',
          fee: 3200,
          indexed: new Date(1_700_000_000_000 - 10 * 60_000).toISOString(),
          account: { name: 'SellerA' },
          price: { amount: 20, currency: 'exalted' },
        },
        item: {
          name: 'Dusk Edge',
          typeLine: 'Attuned Wand',
          ilvl: 82,
          corrupted: false,
          frameType: 2,
          properties: [
            { name: 'Quality', values: [['+20%', 1]] },
            { name: 'Attacks per Second', values: [['1.45', 0]] },
          ],
          sockets: [{ attr: 'S' }, { attr: 'S' }],
          implicitMods: ['25% increased Spell Damage'],
          fracturedMods: ['+4 to Level of all Spell Skills'],
          explicitMods: ['92% increased Spell Damage', '22% increased Cast Speed'],
        },
      },
      {
        id: 'l2',
        listing: {
          method: 'psapi',
          whisper: '@SellerB Hi',
          indexed: new Date(1_700_000_000_000 - 30 * 60_000).toISOString(),
          account: { name: 'SellerB' },
          price: { amount: 0.5, currency: 'divine' },
        },
        item: {
          name: 'Storm Rod',
          typeLine: 'Attuned Wand',
          ilvl: 84,
          corrupted: true,
          frameType: 2,
          explicitMods: ['+5 to Level of all Spell Skills'],
        },
      },
      {
        id: 'l3',
        listing: {
          method: 'securable',
          indexed: new Date(1_700_000_000_000 - 20 * 60_000).toISOString(),
          account: { name: 'SellerC' },
          price: { amount: 40, currency: 'exalted' },
        },
        item: {
          name: 'Void Spire',
          typeLine: 'Attuned Wand',
          ilvl: 81,
          frameType: 2,
          explicitMods: ['+3 to Level of all Spell Skills'],
        },
      },
    ];

    const converted = convertTrade2EntriesToPobListings(entries, { divineExRate: 100 }, 1_700_000_000_000);
    expect(converted).toHaveLength(3);
    expect(converted[0].pobRawText).toContain('Rarity: Rare');
    expect(converted[0].pobRawText).toContain('Item Level: 82');
    expect(converted[0].pobRawText).toContain('Sockets: S S');
    expect(converted[0].pobRawText).toContain('(implicit)');
    expect(converted[0].pobRawText).toContain('(fractured)');
    expect(converted[0].securable).toBe(true);
    expect(converted[1].priceEx).toBe(50);
    expect(converted[1].securable).toBe(false);
    expect(converted[1].pobRawText).toContain('Corrupted');

    const single = trade2EntryToPobListing(entries[0], { divineExRate: 100 }, 1_700_000_000_000);
    expect(single?.ageMinutes).toBe(10);

    const summary = summarizeTrade2PriceBand(converted);
    expect(summary).toMatchObject({
      minEx: 20,
      p25Ex: 30,
      medianEx: 40,
      p75Ex: 45,
      count: 3,
      securableCount: 2,
      medianAgeMinutes: 20,
    });
  });

  it('parses Korean and English PoE 2 items against official stats and builds Trade2 payloads', () => {
    const koreanItem = `아이템 종류: 투구
아이템 희귀도: 희귀
태양 왕관
거대 투구
--------
방어도: 420
에너지 보호막: 110
--------
아이템 레벨: 82
--------
생명력 최대치 +100
화염 저항 +36%
냉기 저항 +32%`;

    const koDraft = parseItemForTradeQuery(koreanItem, { rollMarginPct: 85 });
    expect(koDraft).not.toBeNull();
    expect(koDraft!.category).toBe('helmet');
    expect(koDraft!.ilvl).toBe(82);
    expect(koDraft!.ilvlMin).toBe(80);
    expect(koDraft!.mods.every((m) => m.matched)).toBe(true);
    expect(koDraft!.mods.find((m) => m.statId === 'explicit.stat_3299347043')?.minValue).toBe(85);
    expect(koDraft!.pseudoTotals.find((p) => p.statId === 'pseudo.pseudo_total_elemental_resistance')?.rawValue).toBe(68);

    const exactDraft = updateDraftRollMargin(koDraft!, 100);
    expect(exactDraft.mods[0].minValue).toBe(100);

    const payload = serializeTrade2QueryPayload(exactDraft, { maxPrice: 60 });
    expect(payload.query.status).toEqual({ option: 'securable' });
    const stats = payload.query.stats as Array<{ type: string; filters: Array<{ id: string; value: { min?: number } }> }>;
    expect(stats[0].type).toBe('and');
    expect(stats[0].filters.map((f) => f.id)).toContain('explicit.stat_3299347043');

    const englishTranslated = toPob2EnglishItemText(koreanItem, currentStats.pairs);
    expect(englishTranslated).toContain('Item Class: Helmets');
    expect(englishTranslated).toContain('+100 to maximum Life');
    expect(englishTranslated).toContain('Armour: 420');

    const weighted = buildWeightedSumTrade2Query(
      'weapon',
      [
        { statId: 'explicit.stat_124131830', weight: 15 },
        { statId: 'explicit.stat_2974417149', weight: 0.8 },
      ],
      { maxExaltPrice: 120, minWeightedSum: 40, securableOnly: true },
    );
    const wStats = weighted.query.stats as Array<{ type: string; value: { min: number }; filters: Array<{ id: string }> }>;
    expect(wStats[0].type).toBe('weight');
    expect(wStats[0].value.min).toBe(40);
    expect(wStats[0].filters).toHaveLength(2);

    const anonSafe = buildWeightedSumTrade2Query(
      'ring_1',
      [
        { statId: 'explicit.stat_3299347043', weight: 10 },
        { statId: 'explicit.stat_3372524247', weight: 8 },
        { statId: 'explicit.stat_4220027924', weight: 8 },
      ],
      { maxExaltPrice: 50, securableOnly: true, anonymousSafe: true },
    );
    const anonStats = anonSafe.query.stats as Array<{ type: string; value: { min: number }; filters: Array<{ id: string }> }>;
    expect(anonStats[0].type).toBe('count');
    expect(anonStats[0].value.min).toBe(2);
    expect(anonStats[0].filters).toHaveLength(3);
  });

  it('converts PoE 2 1.0 structured Trade2 mod objects (Kakao & Global markup) and retries error code 2 complexity fallback', async () => {
    const structuredEntry: Trade2ApiListingEntry = {
      id: 'poe2-10-live-1',
      listing: {
        method: 'psapi',
        indexed: '2026-12-13T16:44:29Z',
        price: { type: '~b/o', amount: 1, currency: 'exalted' },
        fee: 3756,
        account: { name: 'EXILE#1234', online: null },
      },
      item: {
        name: 'Golem Band',
        typeLine: 'Gold Ring',
        baseType: 'Gold Ring',
        ilvl: 54,
        frameType: 2,
        rarity: 'Rare',
        implicitMods: [
          {
            description: '7% increased [ItemRarity|Rarity of Items] found',
            domain: 'implicit',
            hash: 'stat.implicit.stat_3917489142',
          },
        ],
        explicitMods: [
          {
            description: 'Adds 1 to 3 [Cold] damage to [Attack|Attacks]',
            domain: 'explicit',
            hash: 'stat.explicit.stat_4067062424',
          },
          {
            description: '+105 to maximum Mana',
            domain: 'explicit',
            hash: 'stat.explicit.stat_1050105434',
          },
        ],
      },
    };
    const converted = trade2EntryToPobListing(structuredEntry, { divineExRate: 110 });
    expect(converted).not.toBeNull();
    expect(converted!.securable).toBe(true);
    expect(converted!.goldFee).toBe(3756);
    expect(converted!.pobRawText).toContain('7% increased Rarity of Items found (implicit)');
    expect(converted!.pobRawText).toContain('Adds 1 to 3 Cold damage to Attacks');
    expect(converted!.pobRawText).toContain('+105 to maximum Mana');

    const koStructuredEntry: Trade2ApiListingEntry = {
      id: 'poe2-10-ko-1',
      listing: {
        method: 'psapi',
        indexed: '2026-12-13T16:44:29Z',
        price: { type: '~b/o', amount: 5, currency: 'exalted' },
        fee: 2200,
        account: { name: 'KAKAO#9999', online: null },
      },
      item: {
        name: '영충 손톱',
        typeLine: '진주 반지',
        baseType: '진주 반지',
        ilvl: 78,
        frameType: 2,
        rarity: 'Rare',
        explicitMods: [
          { description: '[Evasion|회피] +68', domain: 'explicit' },
          { description: '생명력 최대치 +74', domain: 'explicit' },
          { description: '[Resistances|번개] 저항 +20%', domain: 'explicit' },
        ],
      },
    };
    const koConverted = trade2EntryToPobListing(koStructuredEntry);
    expect(koConverted!.pobRawText).toContain('회피 +68');
    expect(koConverted!.pobRawText).toContain('번개 저항 +20%');
    const enTranslated = toPob2EnglishItemText(koConverted!.pobRawText, currentStats.pairs);
    expect(enTranslated).toContain('+74 to maximum Life');
    expect(enTranslated).toContain('+20% to Lightning Resistance');

    // Verify searchTrade2 automatically retries type:'weight' -> type:'count' on GGG error code 2
    const seenBodies: string[] = [];
    const fallbackRes = await searchAndFetchTrade2Listings(
      'Standard',
      buildWeightedSumTrade2Query('ring_1', [
        { statId: 'explicit.stat_3299347043', weight: 10 },
        { statId: 'explicit.stat_3372524247', weight: 8 },
      ]),
      {
        realm: 'kakao',
        fetcher: async (url, method, body) => {
          if (method === 'POST') {
            seenBodies.push(body ?? '');
            if (seenBodies.length === 1) {
              return {
                status: 400,
                headers: {} as Record<string, string>,
                body: JSON.stringify({ error: { code: 2, message: '쿼리가 너무 복잡합니다.' } }),
              };
            }
            return {
              status: 200,
              headers: { 'x-rate-limit-ip': '5:10:60', 'x-rate-limit-ip-state': '1:10:0' } as Record<string, string>,
              body: JSON.stringify({ id: 'q-retry-ok', result: ['poe2-10-live-1'], total: 1 }),
            };
          }
          expect(url).toContain('/fetch/poe2-10-live-1?query=q-retry-ok');
          return {
            status: 200,
            headers: {} as Record<string, string>,
            body: JSON.stringify({ result: [structuredEntry] }),
          };
        },
      },
    );
    expect(fallbackRes.ok).toBe(true);
    expect(seenBodies).toHaveLength(2);
    expect(JSON.parse(seenBodies[0]).query.stats[0].type).toBe('weight');
    expect(JSON.parse(seenBodies[1]).query.stats[0].type).toBe('count');
  });
});
