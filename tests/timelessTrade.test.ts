import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TIMELESS_LEADER_TRADE_STAT_IDS,
  TIMELESS_TRADE_MAX_FILTERS,
  buildTimelessReferenceUrls,
  buildTimelessTradeBatches,
  timelessTradeBatchSize,
} from '../src/engine/timelessTrade';
import type { TimelessCatalog } from '../src/types/timeless';

const catalog: TimelessCatalog = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'public', 'data', 'poe2-timeless-catalog.json'), 'utf8'),
);
const kakaoStats = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'public', 'data', 'poe2-kakao-stats-ko-current.json'), 'utf8'),
) as { pairs?: Array<{ id: string; textEn: string; textKo: string }> };

describe('timelessTrade 20-filter auto-batching & Kakao/Global URLs', () => {
  it('matches all 8 conqueror trade stat IDs against poe2-kakao-stats-ko-current.json and catalog', () => {
    const kakaoIds = new Set((kakaoStats.pairs ?? []).map((p) => p.id));
    for (const family of ['heroic', 'hate'] as const) {
      for (const leader of catalog.families[family].leaders) {
        expect(TIMELESS_LEADER_TRADE_STAT_IDS[leader.nameEn]).toBe(leader.tradeStatId);
        expect(kakaoIds.has(leader.tradeStatId)).toBe(true);
      }
    }
  });

  it('computes exact batch sizes (20 specific, 6 Any Heroic, 4 Any Undying Hate) and never exceeds 20 filters', () => {
    expect(timelessTradeBatchSize('heroic', 'Vorana')).toBe(20);
    expect(timelessTradeBatchSize('hate', 'Amanamu')).toBe(20);
    expect(timelessTradeBatchSize('heroic', null)).toBe(6);
    expect(timelessTradeBatchSize('hate', null)).toBe(4);

    // 45 Heroic seeds for specific leader Vorana -> 3 batches (20, 20, 5)
    const heroic45 = Array.from({ length: 45 }, (_, i) => 100 + i);
    const planSpecific = buildTimelessTradeBatches({
      family: 'heroic',
      leader: 'Vorana',
      seeds: heroic45,
      league: 'Conquerors of Wraeclast',
      instantBuy: true,
      realm: 'kakao',
      catalog,
    });
    expect(planSpecific.batchSize).toBe(20);
    expect(planSpecific.batches.map((b) => b.seeds.length)).toEqual([20, 20, 5]);
    for (const b of planSpecific.batches) {
      expect(b.filterCount).toBeLessThanOrEqual(TIMELESS_TRADE_MAX_FILTERS);
      expect(b.url).toContain('https://poe2.kakaogames.com/trade/search/poe2/Conquerors%20of%20Wraeclast?q=');
      const q = b.query as { query: { status: { option: string }; stats: Array<{ filters: unknown[] }> } };
      expect(q.query.status.option).toBe('securable');
      expect(q.query.stats[0].filters).toHaveLength(b.seeds.length);
    }

    // 15 Heroic seeds for Any conqueror -> 3 batches (6, 6, 3) with 18, 18, 9 filters
    const planAnyHeroic = buildTimelessTradeBatches({
      family: 'heroic',
      leader: null,
      seeds: heroic45.slice(0, 15),
      league: 'Standard',
      instantBuy: false,
      realm: 'global',
      catalog,
    });
    expect(planAnyHeroic.batches.map((b) => b.seeds.length)).toEqual([6, 6, 3]);
    expect(planAnyHeroic.batches.map((b) => b.filterCount)).toEqual([18, 18, 9]);
    expect(planAnyHeroic.batches[0].url).toContain('https://pathofexile2.com/trade/search/poe2/Standard?q=');
    expect((planAnyHeroic.batches[0].query as { query: { status: { option: string } } }).query.status.option).toBe('online');

    // 10 Undying Hate seeds for Any conqueror -> 3 batches (4, 4, 2) with 20, 20, 10 filters
    const hate10 = Array.from({ length: 10 }, (_, i) => 1000 + i);
    const planAnyHate = buildTimelessTradeBatches({
      family: 'hate',
      leader: null,
      seeds: hate10,
      league: 'Standard',
      desecratedIds: ['abyss_notable_override_8', 'abyss_notable_override_24'],
      catalog,
    });
    expect(planAnyHate.batches.map((b) => b.seeds.length)).toEqual([4, 4, 2]);
    expect(planAnyHate.batches.map((b) => b.filterCount)).toEqual([20, 20, 10]);
    expect(planAnyHate.desecratedManualCheck).toEqual([
      { id: 'abyss_notable_override_8', nameEn: 'Calloused Marrow', nameKo: '못 박인 골수' },
      { id: 'abyss_notable_override_24', nameEn: 'Kingslayer', nameKo: '왕 처형자' },
    ]);
  });

  it('deduplicates and ignores out-of-range seeds and generates allowed poe2db reference links', () => {
    const plan = buildTimelessTradeBatches({
      family: 'heroic',
      leader: 'Olroth',
      seeds: [5112, 5112, 99, 8001, 7420],
      league: 'Standard',
      catalog,
    });
    expect(plan.totalSeeds).toBe(2);
    expect(plan.batches[0].seeds).toEqual([5112, 7420]);

    expect(buildTimelessReferenceUrls('heroic').poe2dbKoUrl).toBe('https://poe2db.tw/kr/Heroic_Tragedy');
    expect(buildTimelessReferenceUrls('hate').poe2dbKoUrl).toBe('https://poe2db.tw/kr/Undying_Hate');
  });
});
