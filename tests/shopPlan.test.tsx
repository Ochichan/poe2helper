import fs from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildListingComparisonPrompt } from '../src/components/ListingCollectionPanel';
import { runAiTurn } from '../src/ai/orchestrator';
import { runShopTool, shopIntent } from '../src/ai/shopTool';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { INITIAL_OFFICIAL_BUILD_GUIDE } from '../src/data/buildData';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import {
  convertedBudget, createShopPlan, displayedShopMods, liveDivineRate, priceListings, shopStats, shopTradeUrl, splitShopBudget,
} from '../src/engine/shopPlan';
import { isAllowedExternalUrl } from '../src/services/aiBridge';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import { DEFAULT_AI_SETTINGS } from '../src/types/ai';
import type { MarketRatesPayload } from '../src/types/poe2';
import { affordableUniques } from '../src/engine/shopUniques';
import { ShopView } from '../src/views/ShopView';

function loadBundle(dir: string): LoadedPob2Bundle {
  const read = (name: string) => JSON.parse(fs.readFileSync(`public/data/${dir}poe2-${name}.json`, 'utf8'));
  return { tree: read('tree'), gems: read('gems'), socketables: read('socketables') };
}
const base = loadBundle('');
const launch = loadBundle('pob2/1_0/');
const league = 'Conquerors of Wraeclast';
const market: MarketRatesPayload = {
  league, updatedAt: new Date().toISOString(), isLive: true, source: 'fixture',
  items: [{ id: 'divine', nameKo: '신성한 오브', category: 'currency', priceEx: 110, trend: [] }],
};
function shopStore(bundle = base) {
  const state = createAppStartupPob2State();
  if (bundle === launch) { state.patchMode = '1.0'; state.treeVersion = '1_0'; }
  return {
    selectedLeague: league, pob2State: state, pob2Bundle: bundle, listingCandidates: [],
    pob2Report: calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state),
    officialBuildGuide: INITIAL_OFFICIAL_BUILD_GUIDE, marketRates: market, availableLeagues: [],
  } as unknown as AppStore;
}

describe('AI 상점', () => {
  it('accepts only usable league rates and preserves native Div searches without a rate', () => {
    const now = Date.parse(market.updatedAt);
    expect(liveDivineRate(market, league, now)).toBe(110);
    expect(liveDivineRate(market, league, now - 1)).toBeNull();
    expect(liveDivineRate(market, league, now + 86_400_001)).toBeNull();
    expect(liveDivineRate(market, 'Standard', now)).toBeNull();
    expect(liveDivineRate({ ...market, isLive: false }, league, now)).toBeNull();
    expect(convertedBudget({ amount: 0.5, currency: 'Div' }, null)).toBeNull();
    expect(convertedBudget({ amount: 1.5, currency: 'Div' }, 110)).toBe(165);
    expect(convertedBudget({ amount: 12, currency: 'Ex' }, null)).toBe(12);
    expect(splitShopBudget({ amount: 1.01, currency: 'Div' }).map(q => q.amount)).toEqual([0.51, 0.3, 0.2]);
  });
  it('uses current trade IDs and keeps both official routes constrained to public searches', () => {
    const current = JSON.parse(fs.readFileSync('public/data/poe2-kakao-stats-ko-current.json', 'utf8'));
    const supported = new Set(current.pairs.map((entry: {id: string}) => entry.id));
    for (const [, id] of Object.values(shopStats)) expect(supported.has(id), id).toBe(true);
    for (const korean of [true, false]) {
      const url = shopTradeUrl(league, { category: 'armour.boots', minimums: { move: 30, fire: 0, life: 90 } },
        { amount: 1.5, currency: 'Div' }, korean);
      expect(isAllowedExternalUrl(url)).toBe(true);
      const parsed = new URL(url);
      expect(parsed.host).toBe(korean ? 'poe2.kakaogames.com' : 'pathofexile2.com');
      expect(decodeURIComponent(parsed.pathname)).toBe('/trade/search/poe2/' + league);
      const { query } = JSON.parse(parsed.searchParams.get('q')!);
      expect(query.status.option).toBe('securable');
      expect(query.filters.trade_filters.filters.price).toEqual({ max: 1.5, option: 'divine' });
      expect(query.stats[0].type).toBe('and');
      expect(query.stats[0].filters.map((f: {value: {min: number}}) => f.value.min)).toEqual([90, 30]);
      expect(isAllowedExternalUrl(url.replace('/trade/', '/api/trade/'))).toBe(false);
      expect(isAllowedExternalUrl(url.replace('.com/', '.com.evil.org/'))).toBe(false);
      expect(isAllowedExternalUrl(url.replace('.com/', '.com:7777/'))).toBe(false);
    }
  });
  it('does not mistake caps, conditional effects, or minion stats for player requirements', () => {
    expect(displayedShopMods(['모든 원소 저항 +12%', '+20% to Fire and Cold Resistances', '+5 to all Attributes',
      '민첩 +10', '이동 속도 30% 증가', '+4% to maximum Fire Resistance', 'Minions have +40% to Cold Resistance',
      '+50% to Lightning Resistance while moving'])).toMatchObject({ fire: 32, cold: 32, lightning: 12, dex: 15, move: 30 });
  });
  it('prices the active weapon set, preserves only displayed modifiers on 1.0 and leaves the build untouched', () => {
    const store = shopStore(launch);
    const state = store.pob2State;
    state.activeWeaponSet = 2;
    state.weaponSet2Shared = { weapon: false, offhand: false };
    state.weaponSet2 = { weapon: { ...state.gear.weapon, nameKo: '두 번째', modLines: ['+12% to all Elemental Resistances', '민첩 +5'] }, offhand: state.gear.offhand };
    const snapshot = structuredClone(state);
    const rows = createShopPlan(launch, state, store.pob2Report!, 'dps', 90);
    const weapon = rows.find(row => row.slot === 'weapon');
    expect(weapon).toMatchObject({ current: '두 번째', minimums: { fire: 12, cold: 12, lightning: 12, dex: 5 } });
    expect(state).toEqual(snapshot);
    expect(rows).toHaveLength(10);
  });
  it('does not ask every item to fix preexisting attribute deficits', () => {
    const store = shopStore();
    const result = createShopPlan(base, store.pob2State, store.pob2Report!, 'dps');
    expect(result[0].slot).toBe('weapon');
    expect(result[0].minimums).toMatchObject({ spell: 92, cast: 22 });
    expect(result[0].minimums.dex).toBeUndefined();
    expect(result[0].minimums.int).toBeUndefined();
    const armor = createShopPlan(base, store.pob2State, store.pob2Report!, 'ehp')[0];
    expect(armor.slot).not.toBe('weapon');
    expect(renderToStaticMarkup(<ShopView store={store} />)).toContain('교체 우선순위');
  });
  it('handles a Korean budget request locally, including partial mode, without proposals or live listing claims', async () => {
    const store = shopStore(launch);
    const result = await runAiTurn({ store, settings: DEFAULT_AI_SETTINGS, history: [],
      userText: '지금 5디바인 있는데 보스 잡기가 너무 힘들어. 저항은 유지하면서 장비 좀 바꿔줘.',
      onUpdate: () => {}, onRegisterProposal: () => { throw new Error('unexpected equip'); } });
    expect(result.toolTraces[0].name).toBe('plan_equipment_shopping');
    expect(result.content).toContain('2.5 Div');
    expect(result.content).toContain('1.0');
    expect(result.surfaces[0].components.search0.properties?.tradeUrlGlobal).toContain('pathofexile2.com/trade/');
    expect(shopIntent('5 Div로 장비 구매')?.currency).toBe('Div');
    expect(shopIntent('후보 매물 비교 25 Ex')).toBeNull();
    expect(shopIntent('상점 정규식 만들어줘')).toBeNull();
    expect(runShopTool({ amount: -2, currency: 'Div' }, store).ok).toBe(false);
  });
});

it('lists only affordable same-league, matching-category unique market references', () => {
  const snapshot = { ...market, isLive: true, divineExRate: 100, priceExByName: {
    'astramentis': 91, 'the anvil': 18, 'ab aeterno': 5,
  }, popularUniqueNames: [] };
  const now = Date.parse(market.updatedAt);
  const rows = affordableUniques(snapshot, league, 'accessory.amulet', 80, true, now);
  expect(rows.map(item => item.english)).toEqual(['The Anvil']);
  expect(rows[0].price).toBe(18);
  expect(JSON.parse(new URL(rows[0].url).searchParams.get('q')!).query.name).toBe(rows[0].name);
  expect(affordableUniques(snapshot, 'Standard', 'accessory.amulet', 80, true, now)).toEqual([]);
  expect(affordableUniques(snapshot, league, 'accessory.amulet', 80, true, now + 3_600_000)).toEqual([]);
});

it('reprices original Divine asks alongside the budget and never assumes a missing rate', () => {
  const quote = { league, id: 'div', rawText: '', slotId: 'gloves' as const, priceDivine: 1, priceEx: 100, observedAt: market.updatedAt };
  expect(priceListings([quote], 200)[0].priceEx).toBeGreaterThan(convertedBudget({ amount: 0.75, currency: 'Div' }, 200)!);
  expect(priceListings([quote], null)).toEqual([]);
  expect(priceListings([{ ...quote, priceDivine: undefined }], 200)[0].priceEx).toBe(100);
  expect(quote.priceEx).toBe(100);
});

it('uses the cart exchange rate in the local AI turn as well as the cart', async () => {
  const store = shopStore();
  store.listingCandidates = [{ league, id: 'wand', slotId: 'weapon', priceDivine: 1, priceEx: 100, observedAt: market.updatedAt,
    rawText: 'Item Class: Wands\nRarity: Rare\nStorm Sovereign\nAttuned Wand\n--------\n+5 to Level of all Spell Skills\n118% increased Spell Damage' }];
  const result = await runAiTurn({ store, settings: DEFAULT_AI_SETTINGS, history: [],
    userText: buildListingComparisonPrompt(150, 'dps', '', 200),
    onUpdate: () => {}, onRegisterProposal: () => { throw new Error('over budget'); } });
  expect(result.content).toContain('1 Div = 200 Ex');
  expect(result.content).toContain('현재 장비 유지');
});

it('advertises and honors a positive manual exchange rate for external listing calls', async () => {
  const { AI_TOOL_DEFS, executeAiToolAsync } = await import('../src/ai/toolRegistry');
  const tool = AI_TOOL_DEFS.find(def => def.name === 'optimize_listing_combinations');
  expect(tool?.parameters).toMatchObject({ properties: { divineRate: { type: 'number', exclusiveMinimum: 0 } } });
  const store = shopStore();
  store.marketRates = { ...market, isLive: false };
  store.listingCandidates = [{ id: 'boots', priceDivine: 1, priceEx: 50, observedAt: market.updatedAt, league,
    slotId: 'boots', rawText: 'Item Class: Boots\nRarity: Rare\nStorm Boots\nGoldcast Greaves\n--------\n+80 to maximum Life' }];
  const call = (divineRate: number) => executeAiToolAsync('optimize_listing_combinations', { budgetEx: 80, divineRate }, store);
  expect((await call(120)).summaryKo).toContain('1 Div = 120 Ex');
  expect((await call(0)).ok).toBe(false);
});
