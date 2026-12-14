import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  CraftEmulatorPanel,
  createImprintSnapshot,
  summarizeSpentEx,
} from '../src/components/CraftEmulatorPanel';
import {
  CraftVsBuyCard,
  buildCraftVsBuyQuery,
  evaluateCraftVsBuyVerdict,
} from '../src/components/CraftVsBuyCard';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { applyCraftStep, createCraftItem } from '../src/engine/craftSimEngine';
import {
  convertTrade2EntriesToPobListings,
  summarizeTrade2PriceBand,
  type Trade2PriceBandSummary,
} from '../src/engine/trade2ItemToPob';
import { mergeReleaseCraftDb } from '../src/services/pob2DataLoader';
import {
  searchAndFetchTrade2Listings,
  type Trade2ApiListingEntry,
} from '../src/services/trade2Client';
import { CraftWorkbenchProvider } from '../src/store/craftWorkbench';
import type { AppStore } from '../src/store/useAppStore';
import type { CraftDb, ReleaseCraftDb } from '../src/types/craftDb';
import { CraftSimPanel } from '../src/views/CraftSimPanel';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const legacyDb: CraftDb = read('public/data/poe2-craft-db.json');
const releaseCraft: ReleaseCraftDb = read('public/data/poe2-release-craft-db.json');
const releaseDb = mergeReleaseCraftDb(legacyDb, releaseCraft);

const wand = releaseDb.bases.find((b) => b.nameEn === 'Attuned Wand')!;

function makeMockStore(): AppStore {
  const state = createAppStartupPob2State();
  state.patchMode = '1.0';
  return {
    selectedLeague: 'Conquerors of Wraeclast',
    marketRates: {
      league: 'Conquerors of Wraeclast',
      source: 'test',
      updatedAt: new Date().toISOString(),
      isLive: true,
      items: [{ id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', category: 'currency', priceEx: 100, trend: [] }],
      craftPrices: {
        'orb of transmutation': 0.2,
        'orb of augmentation': 0.2,
        'regal orb': 0.5,
        'exalted orb': 1,
        'chaos orb': 14.5,
        'divine orb': 100,
      },
    },
    craftExchange: null,
    pob2State: state,
    pob2Bundle: null,
    pobPrecise: {
      view: {
        available: false,
        state: 'unavailable',
        engine: 'pob2',
        stale: false,
        outputs: null,
        summary: null,
        loadWarnings: [],
        error: null,
        calcMs: null,
        pobCommit: null,
        calculationTreeVersion: null,
        epoch: 0,
      },
      withBuild: async () => {
        throw new Error('unavailable in SSR');
      },
      refresh: () => {},
    },
    equipPobItemText: vi.fn(),
    addPob2StashItem: vi.fn(),
  } as unknown as AppStore;
}

describe('CraftSimPanel 1.0 parity UI, Imprint branching, 4-strategy UI, and CraftVsBuyCard', () => {
  it('renders 1.0 base unlocked in CraftSimPanel with honest provenance badge (not blocked by ReleaseCraftPlan)', () => {
    const store = makeMockStore();
    const selection = {
      baseId: wand.id,
      ilvl: 82,
      targetModIds: ['GlobalSpellGemsLevelWeaponPrefix3', 'IncreasedCastSpeed5'],
    };
    const oddsHtml = renderToStaticMarkup(
      <CraftWorkbenchProvider>
        <CraftSimPanel store={store} db={releaseDb} selection={selection} initialSubTab="odds" />
      </CraftWorkbenchProvider>,
    );

    expect(oddsHtml).toContain('1.0 mods_by_base 확정 풀');
    expect(oddsHtml).toContain('서버 실가중치 미공개');
    expect(oddsHtml).toContain('확률 · 최적 iLvl');
    expect(oddsHtml).toContain('인터랙티브 에뮬레이터');
    expect(oddsHtml).toContain('조건부 루프 · 4전략 비교');
    expect(oddsHtml).toContain('제작 vs 구매');
    expect(oddsHtml).toContain('최적 아이템 레벨 (iLv Sweet-Spot) 분석');
    expect(oddsHtml).not.toContain('반복 확률과 예상 비용은 비활성화됩니다');

    const strategyHtml = renderToStaticMarkup(
      <CraftWorkbenchProvider>
        <CraftSimPanel store={store} db={releaseDb} selection={selection} initialSubTab="strategy" />
      </CraftWorkbenchProvider>,
    );
    expect(strategyHtml).toContain('4가지 제작 전략 자동 비교');
    expect(strategyHtml).toContain('4전략 자동 비교 실행');
    expect(strategyHtml).toContain('조건부 루프 (DSL) 시뮬레이터');
    expect(strategyHtml).toContain('조건부 루프 시뮬레이션 실행');
  });

  it('supports Imprint snapshot save/branching and renders CraftEmulatorPanel cleanly', () => {
    const store = makeMockStore();
    const start = createCraftItem(wand.id, 82);
    const step1 = applyCraftStep(releaseDb, start, { action: 'transmute' }, 11);
    if (!step1.ok) throw new Error(step1.error);
    const step2 = applyCraftStep(releaseDb, step1.item, { action: 'augment' }, 22);
    if (!step2.ok) throw new Error(step2.error);

    const history = [
      { step: { action: 'transmute' as const }, item: step1.item },
      { step: { action: 'augment' as const }, item: step2.item },
    ];
    const imprint = createImprintSnapshot('2유효 매직', step2.item, history);
    expect(imprint.label).toBe('2유효 매직');
    expect(imprint.historySnapshot).toHaveLength(2);
    // Mutating original history does not mutate imprint snapshot
    history[0].item.mods.push({ modId: 'x', lines: ['y'], fractured: false });
    expect(imprint.historySnapshot[0].item.mods).toHaveLength(1);

    const spend = summarizeSpentEx(step2.item.spent, {
      'orb of transmutation': 0.2,
      'orb of augmentation': 0.2,
      'divine orb': 100,
    });
    expect(spend.totalEx).toBeCloseTo(0.4, 5);
    expect(spend.divineCount).toBeCloseTo(0.004, 5);

    const html = renderToStaticMarkup(
      <CraftEmulatorPanel
        store={store}
        db={releaseDb}
        base={wand}
        ilvl={82}
        history={history}
        imprints={[imprint]}
        prices={{ 'orb of transmutation': 0.2, 'orb of augmentation': 0.2, 'divine orb': 100 }}
        onUpdateHistory={vi.fn()}
        onUpdateImprints={vi.fn()}
      />,
    );
    expect(html).toContain('1-클릭 화폐 제작 바');
    expect(html).toContain('분열');
    expect(html).toContain('Omen of Whittling');
    expect(html).toContain('2유효 매직');
    expect(html).toContain('이 분기로 복귀');
  });

  it('builds anonymous-safe Trade2 queries and classifies 3-way verdicts from mocked Trade2 listings', async () => {
    const targetMod = releaseDb.mods.find((m) => m.id === 'IncreasedCastSpeed5')!;
    const query = buildCraftVsBuyQuery(wand, 82, [targetMod], { securableOnly: true, realm: 'global' });
    expect(query.query.type).toBe('Attuned Wand');
    expect(query.query.status).toEqual({ option: 'securable' });
    expect((query.query.stats as Array<{ type: string }>)[0].type).toBe('and');

    const mockEntries: Trade2ApiListingEntry[] = [
      {
        id: 't1',
        listing: { method: 'securable', price: { amount: 180, currency: 'exalted' } },
        item: { name: 'Storm Wand', baseType: 'Attuned Wand', ilvl: 82, frameType: 2, explicitMods: ['22% increased Cast Speed'] },
      },
      {
        id: 't2',
        listing: { method: 'securable', price: { amount: 220, currency: 'exalted' } },
        item: { name: 'Gale Wand', baseType: 'Attuned Wand', ilvl: 83, frameType: 2, explicitMods: ['24% increased Cast Speed'] },
      },
    ];
    const tradeRes = await searchAndFetchTrade2Listings('Conquerors of Wraeclast', query, {
      realm: 'global',
      fetcher: async (url) => {
        if (url.includes('/search/')) {
          return { status: 200, body: JSON.stringify({ id: 'q123', result: ['t1', 't2'], total: 2 }), headers: {} };
        }
        return { status: 200, body: JSON.stringify({ result: mockEntries }), headers: {} };
      },
    });
    expect(tradeRes.ok).toBe(true);
    if (!tradeRes.ok) throw new Error('unexpected failure');

    const converted = convertTrade2EntriesToPobListings(tradeRes.data.entries);
    const liveBand = summarizeTrade2PriceBand(converted);
    expect(liveBand.minEx).toBe(180);
    expect(liveBand.medianEx).toBe(200);
    expect(
      evaluateCraftVsBuyVerdict({ expectedCostEx: 80, p90CostEx: 170, priceBand: liveBand }),
    ).toMatchObject({ verdict: 'craft_cheaper', badgeLabelKo: '직접 제작 유리' });

    const cheapMarket: Trade2PriceBandSummary = {
      minEx: 40,
      p25Ex: 50,
      medianEx: 60,
      p75Ex: 80,
      count: 6,
      pricedCount: 6,
      securableCount: 4,
      securableRatio: 0.67,
      medianAgeMinutes: 12,
    };
    expect(
      evaluateCraftVsBuyVerdict({ expectedCostEx: 150, p90CostEx: 320, priceBand: cheapMarket }),
    ).toMatchObject({ verdict: 'buy_cheaper', badgeLabelKo: '거래소 구매 유리' });

    const closeMarket: Trade2PriceBandSummary = {
      minEx: 95,
      p25Ex: 100,
      medianEx: 105,
      p75Ex: 120,
      count: 6,
      pricedCount: 6,
      securableCount: 3,
      securableRatio: 0.5,
      medianAgeMinutes: 20,
    };
    expect(
      evaluateCraftVsBuyVerdict({ expectedCostEx: 100, p90CostEx: 260, priceBand: closeMarket }),
    ).toMatchObject({ verdict: 'close_call', badgeLabelKo: '유사 · 분산(P90) 주의' });

    const store = makeMockStore();
    const cardHtml = renderToStaticMarkup(
      <CraftVsBuyCard
        store={store}
        base={wand}
        ilvl={82}
        targetMods={[targetMod]}
        bestStrategyNameKo="카오스 스팸 (Chaos Spam)"
        expectedCostEx={80}
        p90CostEx={170}
      />,
    );
    expect(cardHtml).toContain('실시간 거래소 구매가 비교');
    expect(cardHtml).toContain('공홈 거래소에서 매물 보기');

    const unmappedMod = { ...targetMod, id: 'UnmappedCustomMod', stats: [] };
    const unmappedHtml = renderToStaticMarkup(
      <CraftVsBuyCard
        store={store}
        base={wand}
        ilvl={82}
        targetMods={[unmappedMod]}
        bestStrategyNameKo="카오스 스팸 (Chaos Spam)"
        expectedCostEx={80}
        p90CostEx={170}
      />,
    );
    expect(unmappedHtml).toContain('스탯 ID가 매핑되지 않아');
  });
});
