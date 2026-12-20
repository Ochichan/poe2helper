import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import {
  classifyAppraisalVerdict,
  classifyDumpTier,
  sortDumpTabQueue,
  summarizeDumpTabQueue,
  TradeAppraisalWorkbench,
  type DumpTabQueueItem,
} from '../src/components/TradeAppraisalWorkbench';
import { TradeLiveRanker } from '../src/components/TradeLiveRanker';
import {
  clearPob2SlotWeightsCache,
  computePob2SlotStatWeights,
  rankLiveListingsWithPob2,
} from '../src/engine/pob2TradeWeights';
import type { Trade2FetchedListing } from '../src/engine/trade2ItemToPob';
import type { AppStore } from '../src/store/useAppStore';

const SAMPLE_WAND = `Item Class: Wands
Rarity: Rare
Storm Sovereign
Attuned Wand
--------
Item Level: 83
--------
Sockets: S S
--------
+5 to Level of all Spell Skills
118% increased Spell Damage
26% increased Cast Speed`;

function makeMockStore(): AppStore {
  const state = createAppStartupPob2State();
  state.patchMode = '1.0';
  return {
    selectedLeague: 'Conquerors of Wraeclast',
    activeItemText: SAMPLE_WAND,
    serverUrl: 'http://127.0.0.1:4100',
    marketRates: {
      league: 'Conquerors of Wraeclast',
      source: 'test',
      updatedAt: new Date().toISOString(),
      isLive: true,
      items: [{ id: 'divine', nameKo: '신성한 오브', category: 'currency', priceEx: 100, trend: [] }],
    },
    pob2State: state,
    pob2Bundle: null,
    pob2Report: null,
    pobPrecise: {
      view: { available: false, state: 'unavailable', engine: 'pob2', stale: false, outputs: null, summary: null, loadWarnings: [], error: null, calcMs: null, pobCommit: null, calculationTreeVersion: null, epoch: 0 },
      withBuild: async () => {
        throw new Error('unavailable in SSR');
      },
      refresh: () => {},
    },
    reforgeEval: { eligible: true },
    ingestClipboardItem: vi.fn(),
    addListingCandidate: vi.fn(),
    pushToast: vi.fn(),
  } as unknown as AppStore;
}

describe('TradeAppraisalWorkbench & TradeLiveRanker', () => {
  it('classifies 3-way appraisal verdicts accurately', () => {
    const upgrade = classifyAppraisalVerdict({
      dpsDeltaPct: 12.4,
      ehpDeltaPct: 3.1,
      priceBand: { minEx: 50, p25Ex: 60, medianEx: 80, p75Ex: 100, count: 5, pricedCount: 5, securableCount: 4, securableRatio: 0.8, medianAgeMinutes: 15 },
    });
    expect(upgrade.verdict).toBe('equip_upgrade');
    expect(upgrade.badgeLabelKo).toBe('자가 장착 업그레이드');

    const sell = classifyAppraisalVerdict({
      dpsDeltaPct: -4.2,
      ehpDeltaPct: 0.5,
      priceBand: { minEx: 35, p25Ex: 42, medianEx: 55, p75Ex: 70, count: 8, pricedCount: 8, securableCount: 6, securableRatio: 0.75, medianAgeMinutes: 20 },
    });
    expect(sell.verdict).toBe('sell_recommended');
    expect(sell.recommendedSaleEx).toBe(42);

    const reforge = classifyAppraisalVerdict({
      dpsDeltaPct: -8.0,
      ehpDeltaPct: -2.0,
      priceBand: { minEx: 1, p25Ex: 2, medianEx: 3, p75Ex: 4, count: 4, pricedCount: 4, securableCount: 2, securableRatio: 0.5, medianAgeMinutes: 45 },
      reforgeEligible: true,
    });
    expect(reforge.verdict).toBe('reforge_candidate');
    expect(reforge.badgeLabelKo).toBe('재련 후보');
  });

  it('sorts and totals dump-tab appraisal queue by tier and estimated Ex/Div', () => {
    expect(classifyDumpTier(95, 100)).toBe('divine');
    expect(classifyDumpTier(35, 100)).toBe('high');
    expect(classifyDumpTier(8, 100)).toBe('mid');
    expect(classifyDumpTier(2, 100)).toBe('vendor');

    const items: DumpTabQueueItem[] = [
      { id: '1', name: 'Low Ring', baseType: 'Iron Ring', slotId: 'ring_1', rawText: '', estimatedEx: 3, tier: 'vendor', verdict: 'reforge_candidate', dpsDeltaPct: -1, ehpDeltaPct: 0, appraisedAt: '2026-12-14T10:00:00Z' },
      { id: '2', name: 'GG Wand', baseType: 'Attuned Wand', slotId: 'weapon', rawText: '', estimatedEx: 150, tier: 'divine', verdict: 'sell_recommended', dpsDeltaPct: 8, ehpDeltaPct: 1, appraisedAt: '2026-12-14T10:01:00Z' },
      { id: '3', name: 'Good Boots', baseType: 'Greaves', slotId: 'boots', rawText: '', estimatedEx: 25, tier: 'high', verdict: 'equip_upgrade', dpsDeltaPct: 1, ehpDeltaPct: 6, appraisedAt: '2026-12-14T10:02:00Z' },
    ];
    const sorted = sortDumpTabQueue(items);
    expect(sorted.map((i) => i.id)).toEqual(['2', '3', '1']);
    const summary = summarizeDumpTabQueue(sorted, 100);
    expect(summary).toMatchObject({
      count: 3,
      totalEx: 178,
      totalDiv: 1.78,
      byTier: { divine: 1, high: 1, mid: 0, vendor: 1 },
    });
  });

  it('computes PoB2-native slot stat weights via itemSwapPower and ranks live listings', async () => {
    clearPob2SlotWeightsCache();
    const state = createAppStartupPob2State();
    state.patchMode = '1.0';

    const mockSwapRunner = async (raw: string) => {
      const spellLvlCount = (raw.match(/Level of all Spell Skills/g) ?? []).length;
      const lifeCount = (raw.match(/maximum Life/g) ?? []).length;
      const castCount = (raw.match(/Cast Speed/g) ?? []).length;
      const dpsMult = 1 + spellLvlCount * 0.18 + castCount * 0.07;
      const ehpMult = 1 + lifeCount * 0.08;
      const baseDps = 10_000;
      const baseEhp = 20_000;
      const withDps = Math.round(baseDps * dpsMult);
      const withEhp = Math.round(baseEhp * ehpMult);
      return {
        base: { CombinedDPS: baseDps, TotalEHP: baseEhp, Str: 100, ReqStr: 50, Dex: 100, ReqDex: 50, Int: 150, ReqInt: 120 },
        with: { CombinedDPS: withDps, TotalEHP: withEhp, Str: 100, ReqStr: 50, Dex: 100, ReqDex: 50, Int: 150, ReqInt: 120 },
        deltas: { CombinedDPS: withDps - baseDps, TotalEHP: withEhp - baseEhp, FireResist: 15, ColdResist: 0, LightningResist: 0, ChaosResist: 0, Spirit: 0 },
        pct: { CombinedDPS: (dpsMult - 1) * 100, TotalEHP: (ehpMult - 1) * 100 },
        parsed: { name: 'Mock', baseName: 'Attuned Wand', type: 'Wand' },
        equipped: 'Old Wand',
        unsupportedLines: [],
        ms: 2,
      };
    };

    const report = await computePob2SlotStatWeights({
      state,
      slotId: 'weapon',
      objective: 'dps',
      buildRevision: 'rev-1',
      runItemSwapPower: mockSwapRunner,
    });
    expect(report.source).toBe('pob2');
    expect(report.weights[0].statId).toBe('explicit.stat_124131830');
    expect(report.weights[0].dpsGainPct).toBeGreaterThan(10);

    const listings: Trade2FetchedListing[] = [
      {
        id: 'cheap-cast',
        pobRawText: 'Rarity: Rare\nCast Wand\nAttuned Wand\n--------\n20% increased Cast Speed',
        name: 'Cast Wand',
        typeLine: 'Attuned Wand',
        baseType: 'Attuned Wand',
        rarity: 'Rare',
        ilvl: 82,
        corrupted: false,
        icon: null,
        priceAmount: 10,
        priceCurrency: 'exalted',
        priceEx: 10,
        priceDiv: 0.1,
        indexedAt: null,
        ageMinutes: 5,
        securable: true,
        goldFee: 2000,
        accountName: 'Seller1',
        whisper: null,
      },
      {
        id: 'big-spell',
        pobRawText: 'Rarity: Rare\nGG Spell Wand\nAttuned Wand\n--------\n+4 to Level of all Spell Skills',
        name: 'GG Spell Wand',
        typeLine: 'Attuned Wand',
        baseType: 'Attuned Wand',
        rarity: 'Rare',
        ilvl: 84,
        corrupted: false,
        icon: null,
        priceAmount: 40,
        priceCurrency: 'exalted',
        priceEx: 40,
        priceDiv: 0.4,
        indexedAt: null,
        ageMinutes: 8,
        securable: true,
        goldFee: 4000,
        accountName: 'Seller2',
        whisper: null,
      },
    ];

    const ranked = await rankLiveListingsWithPob2({
      listings,
      state,
      slotId: 'weapon',
      objective: 'dps',
      runItemSwapPower: mockSwapRunner,
    });
    expect(ranked[0].listing.id).toBe('big-spell');
    expect(ranked[0].dpsDeltaPct).toBe(18);
    expect(ranked[0].dpsPerEx).toBeCloseTo(0.45, 2);
    expect(ranked[1].listing.id).toBe('cheap-cast');
    expect(ranked[1].dpsPerEx).toBeCloseTo(0.7, 2);
  });

  it('renders TradeAppraisalWorkbench and TradeLiveRanker cleanly in SSR', () => {
    const store = makeMockStore();
    const wbHtml = renderToStaticMarkup(<TradeAppraisalWorkbench store={store} />);
    expect(wbHtml).toContain('클립보드 감정');
    expect(wbHtml).toContain('실시간 시세 검색');
    expect(wbHtml).toContain('덤프 탭 연속 감정 큐');
    expect(wbHtml).toContain('Storm Sovereign');

    const rankerHtml = renderToStaticMarkup(<TradeLiveRanker store={store} />);
    expect(rankerHtml).toContain('PoB2 네이티브 스탯 가중치');
    expect(rankerHtml).toContain('실제 매물 검색 &amp; PoB2 실측 순위');
  });
});
