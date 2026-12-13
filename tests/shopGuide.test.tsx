import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ShopGuide } from '../src/components/ShopGuide';
import type { OfficialBuildGuide } from '../src/data/buildData';
import {
  buildShopGuide,
  isUsableUniqueMarketSnapshot,
  type ShopGuideInput,
} from '../src/engine/shopGuide';
import type { AppStore } from '../src/store/useAppStore';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { parseOfficialBuildJson } from '../src/engine/buildCalcEngine';

const now = Date.parse('2026-12-14T06:00:00.000Z');

function guide(): OfficialBuildGuide {
  return {
    sourceFormat: 'ggg-v1',
    name: '실제 선택 가이드',
    class: 'Warrior',
    ascendancy: 'Titan',
    version: '1',
    level_intervals: [],
    inventory_slots: [
      { inventory_id: 'Helm1', level_interval: [1, 50], unique_name: 'Early Crown', additional_text: '초반 투구' },
      { inventory_id: 'Helm1', level_interval: [51, 100], unique_name: 'Late Crown', additional_text: '후반 투구' },
      { inventory_id: 'Amulet1', level_interval: [51, 100], unique_name: 'Astramentis', additional_text: '능력치 목걸이' },
      { inventory_id: 'Boots1', level_interval: [51, 100], additional_text: '이동 속도와 저항을 직접 비교' },
    ],
  };
}

function input(overrides: Partial<ShopGuideInput> = {}): ShopGuideInput {
  const state = createAppStartupPob2State();
  state.level = 80;
  state.gear.helmet = { ...state.gear.helmet, rarity: 'unique', nameKo: 'Late Crown', baseType: 'Crown' };
  state.gear.amulet = { ...state.gear.amulet, nameKo: '현재 희귀 목걸이', baseType: 'Stellar Amulet' };
  return {
    guide: guide(),
    state,
    league: 'Standard',
    budgetEx: 60,
    nowMs: now,
    ...overrides,
  };
}

describe('shop guide engine', () => {
  it('uses the selected guide and current level, then diffs targets against equipped gear', () => {
    const result = buildShopGuide(input());

    expect(result.guideName).toBe('실제 선택 가이드');
    expect(result.items.map((item) => item.uniqueName)).not.toContain('Early Crown');
    expect(result.items.find((item) => item.uniqueName === 'Late Crown')).toMatchObject({
      comparison: 'equipped',
      currentName: 'Late Crown',
    });
    expect(result.items.find((item) => item.uniqueName === 'Astramentis')).toMatchObject({
      comparison: 'different',
      currentName: '현재 희귀 목걸이',
    });
    expect(result.items.find((item) => item.slotId === 'boots')).toMatchObject({
      comparison: 'manual_review',
      priceEx: null,
    });
  });

  it('does not compare a missing secondary weapon set against set one', () => {
    const secondaryGuide = {
      ...guide(),
      inventory_slots: [{ inventory_id: 'Weapon2', unique_name: 'Set Two Unique', additional_text: '보스 스왑' }],
    };
    const state = input().state;
    state.gear.weapon = { ...state.gear.weapon, nameKo: 'Set Two Unique', baseType: 'Mace' };

    expect(buildShopGuide(input({ guide: secondaryGuide, state })).items[0]).toMatchObject({
      comparison: 'different',
      currentName: '비어 있음',
    });
  });

  it('maps the inventory ids used by the bundled official build fixture', () => {
    const bundled = parseOfficialBuildJson(readFileSync('tests/fixtures/official-build/titan-warrior.build', 'utf8'))!;
    const result = buildShopGuide(input({ guide: bundled }));
    expect(result.items.map((item) => item.slotId).sort()).toEqual([
      'amulet', 'belt', 'body_armour', 'boots', 'gloves', 'helmet', 'ring_1', 'ring_2', 'weapon',
    ].sort());
  });

  it('maps amulet-only legacy notes and suppresses searches for ambiguous jewellery notes', () => {
    const legacy = {
      ...guide(),
      sourceFormat: undefined,
      inventory_slots: undefined,
      level_intervals: [{
        id: 'endgame', min_level: 1, max_level: 100, title: '엔드게임', skills_note: '', weapon_note: '', armour_note: '',
        ring_amulet_note: '목걸이에서 정신력을 챙긴다.',
      }],
    };
    expect(buildShopGuide(input({ guide: legacy })).items[0]).toMatchObject({ slotId: 'amulet' });

    legacy.level_intervals[0].ring_amulet_note = '반지와 목걸이에서 저항을 채운다.';
    expect(buildShopGuide(input({ guide: legacy })).items[0]).toMatchObject({
      slotId: null,
      slotKo: '장신구',
      tradeUrlKr: null,
      tradeUrlGlobal: null,
    });
  });

  it('resolves a catalog-backed Korean unique name to the English live-market key', () => {
    const translatedGuide = {
      ...guide(),
      inventory_slots: [{ inventory_id: 'Helm1', unique_name: '검은 태양의 관', additional_text: '스탯 투구' }],
    };
    const market = {
      league: 'Standard', source: 'test', updatedAt: '2026-12-14T05:59:00.000Z', isLive: true,
      divineExRate: null, priceExByName: { 'black sun crest': 42 }, popularUniqueNames: [],
    };
    const state = input().state;
    state.gear.helmet = { ...state.gear.helmet, nameKo: '다른 투구' };
    const item = buildShopGuide(input({ guide: translatedGuide, market, state })).items[0];

    expect(item.priceEx).toBe(42);
    expect(JSON.parse(new URL(item.tradeUrlKr!).searchParams.get('q')!)).toMatchObject({ query: { name: '검은 태양 문양' } });
    expect(JSON.parse(new URL(item.tradeUrlGlobal!).searchParams.get('q')!)).toMatchObject({ query: { name: 'Black Sun Crest' } });
  });

  it('uses only fresh same-league live unique prices and prioritizes affordable items by price', () => {
    const market = {
      league: 'Standard',
      source: 'live test source',
      updatedAt: '2026-12-14T05:55:00.000Z',
      isLive: true,
      divineExRate: null,
      priceExByName: { astramentis: 55, 'late crown': 10 },
      popularUniqueNames: [],
    };
    const state = input().state;
    state.gear.helmet = { ...state.gear.helmet, nameKo: '다른 투구' };

    const result = buildShopGuide(input({ state, market }));
    expect(result.items.slice(0, 2).map((item) => item.uniqueName)).toEqual(['Late Crown', 'Astramentis']);
    expect(result.items.find((item) => item.uniqueName === 'Late Crown')).toMatchObject({
      priceEx: 10,
      affordability: 'within_budget',
    });
    expect(result.items.find((item) => item.uniqueName === 'Astramentis')).toMatchObject({
      priceEx: 55,
      affordability: 'over_budget',
    });
    expect(result.allocatedBudgetEx).toBe(10);
  });

  it('rejects stale and cross-league snapshots instead of leaking their prices', () => {
    const base = {
      league: 'Standard',
      source: 'test',
      updatedAt: '2026-12-14T05:00:00.000Z',
      isLive: true,
      divineExRate: null,
      priceExByName: { astramentis: 55 },
      popularUniqueNames: [],
    };
    expect(isUsableUniqueMarketSnapshot(base, 'Standard', now)).toBe(false);
    expect(isUsableUniqueMarketSnapshot({ ...base, league: 'Hardcore', updatedAt: '2026-12-14T05:59:00.000Z' }, 'Standard', now)).toBe(false);
    expect(buildShopGuide(input({ market: base })).items.find((item) => item.uniqueName === 'Astramentis')?.priceEx).toBeNull();
  });

  it('builds official Korean and global links and only bounded same-slot cheaper searches', () => {
    const market = {
      league: 'Standard', source: 'test', updatedAt: '2026-12-14T05:59:00.000Z', isLive: true,
      divineExRate: null, priceExByName: { astramentis: 75 }, popularUniqueNames: [],
    };
    const item = buildShopGuide(input({ market })).items.find((candidate) => candidate.uniqueName === 'Astramentis')!;
    expect(new URL(item.tradeUrlKr!)).toMatchObject({ hostname: 'poe2.kakaogames.com', pathname: '/trade/search/poe2/Standard' });
    expect(new URL(item.tradeUrlGlobal!)).toMatchObject({ hostname: 'pathofexile2.com', pathname: '/trade/search/poe2/Standard' });
    expect(JSON.parse(new URL(item.tradeUrlGlobal!).searchParams.get('q')!)).toMatchObject({
      query: { name: 'Astramentis' },
      sort: { price: 'asc' },
    });
    expect(JSON.parse(new URL(item.cheaperTradeUrlGlobal!).searchParams.get('q')!)).toMatchObject({
      query: {
        filters: {
          type_filters: { filters: { category: { option: 'accessory.amulet' } } },
          trade_filters: { filters: { price: { max: 60, option: 'exalted' } } },
        },
      },
    });
  });
});

vi.mock('../src/services/marketRates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/marketRates')>();
  return { ...actual, fetchUniqueMarketSnapshot: vi.fn() };
});

describe('ShopGuide component', () => {
  it('renders the selected guide without fetching prices during render', async () => {
    const { fetchUniqueMarketSnapshot } = await import('../src/services/marketRates');
    const state = input().state;
    const store = {
      officialBuildGuide: guide(),
      pob2State: state,
      selectedLeague: 'Standard',
      serverUrl: 'http://127.0.0.1:4173',
      setActiveView: vi.fn(),
      setBuildSubTab: vi.fn(),
      pushToast: vi.fn(),
    } as unknown as AppStore;

    const html = renderToStaticMarkup(<ShopGuide store={store} budgetEx={60} korean />);
    expect(html).toContain('실제 선택 가이드');
    expect(html).toContain('고유 시세 새로고침');
    expect(html).toContain('가이드 변경');
    expect(html).toContain('카카오 거래소');
    expect(html).toContain('글로벌 거래소');
    expect(fetchUniqueMarketSnapshot).not.toHaveBeenCalled();
  });
});

it('uses the target offhand class and does not constrain an unknown offhand to armour', () => {
  for (const [name, expected] of [['Font of Power', 'weapon.sceptre'], ['Unknown Unique', undefined]]) {
    const plan = buildShopGuide(input({ guide: { ...guide(), inventory_slots: [{ inventory_id: 'Offhand1', unique_name: name }] } }));
    const payload = JSON.parse(new URL(plan.items[0].tradeUrlGlobal!).searchParams.get('q')!);
    expect(payload.query.filters?.type_filters?.filters?.category?.option).toBe(expected);
  }
});

it('recognizes an equipped launch unique by the same Korean name used for market lookup', () => {
  const state = input().state;
  state.gear.boots = { ...state.gear.boots, rarity: 'unique', nameKo: '아브 아이테르노' };
  const market = { league: 'Standard', source: 'test', updatedAt: new Date(now).toISOString(), isLive: true,
    divineExRate: null, priceExByName: { 'ab aeterno': 15 }, popularUniqueNames: [] };
  const result = buildShopGuide(input({ state, market, guide: {
    ...guide(), inventory_slots: [{ inventory_id: 'Boots1', unique_name: 'Ab Aeterno' }],
  } }));
  expect(result.items[0].comparison).toBe('equipped');
  expect(result.allocatedBudgetEx).toBe(0);
});
