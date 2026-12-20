import fs from 'node:fs';
import forgemarks from '../src/data/exchangeForgemarks.json';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchOfficialTradeApi, isTauriRuntime } from '../src/services/nativeBridge';
import { cachedExchangeHour, fetchExchangeHour, readExchangeDigest } from '../src/services/gggExchange';
import { getCraftPrices } from '../src/services/craftPrices';
import type { MarketRatesPayload } from '../src/types/poe2';

vi.mock('../src/services/nativeBridge', () => ({ fetchOfficialTradeApi: vi.fn(), isTauriRuntime: vi.fn(() => true) }));
const hour = 1796860800;
const ex = 'Metadata/Items/Currency/CurrencyAddModToRare';
const div = 'Metadata/Items/Currency/CurrencyModValues';
const chaos = 'Metadata/Items/Currency/CurrencyRerollRare';
const pair = {
  league: 'Standard', market_id: div + '|' + ex, volume_traded: { [div]: 89, [ex]: 160485 },
  lowest_ratio: { [div]: 1, [ex]: 2667 }, highest_ratio: { [div]: 1, [ex]: 901 },
};
const payload = (time: number, markets: unknown[]) => ({ next_change_id: time + 3600, markets });
const rates: MarketRatesPayload = { league: 'Standard', source: 'poe.ninja', updatedAt: '', isLive: true, items: [],
  craftPrices: { 'Divine Orb': 1500, 'Chaos Orb': 8 } };

beforeEach(() => {
  vi.mocked(fetchOfficialTradeApi).mockReset();
  vi.mocked(isTauriRuntime).mockReturnValue(true);
});

describe('official hourly currency exchange', () => {
  it('lists bilingual non-craft markets by item ID and never applies them to crafting', () => {
    const jeweller = 'Metadata/Items/Currency/CurrencyAddSkillGemSocket4';
    const item = { league: 'Standard', market_id: ex + '|' + jeweller, volume_traded: { [ex]: 12, [jeweller]: 3 } };
    const result = readExchangeDigest(payload(hour, [item, pair]), hour).get('Standard')!;
    expect(result.markets[jeweller]).toMatchObject({
      nameKo: '상위 쥬얼러 오브', nameEn: "Greater Jeweller's Orb", priceEx: 4, volume: 3,
    });
    expect(Object.keys(result.quotes)).toEqual(['Divine Orb']);
    expect(getCraftPrices(rates, 'Standard', result)).toEqual({ 'divine orb': 160485 / 89, 'exalted orb': 1 });
    expect(readExchangeDigest(payload(hour, [item]), hour).get('Standard')?.quotes).toEqual({});
  });

  it('recognizes all 17 traded Forgemark IDs without expanding the craft allowlist', () => {
    const prefix = 'Metadata/Items/Currency/';
    const traded = Object.keys(forgemarks);
    expect(traded).toHaveLength(17);
    const questIds = [prefix + 'ConquerorsReforgeWeaponLowQuest', 'Metadata/Items/QuestItems/Gallows/Conquerors/CrimsonIron'];
    const result = readExchangeDigest(payload(hour, [...traded, ...questIds].map(id => ({
      league: 'Standard', market_id: ex + '|' + id, volume_traded: { [ex]: 10, [id]: 2 },
    }))), hour).get('Standard')!;
    expect(Object.keys(result.markets)).toEqual(traded);
    expect(result.markets[prefix + 'ConquerorsReforgeWeaponModTier'].nameEn).toBe('Crimson Copper');
    expect(result.markets[prefix + 'ConquerorsReforgeVampireJewellery'].nameKo).toBe('세비라의 피 약병');
    expect(Object.keys(result.quotes)).toHaveLength(0);
  });

  it.skipIf(!process.env.WL_EXCHANGE_SAMPLE)('reproduces the December 14 GGG digest', () => {
    const raw = JSON.parse(fs.readFileSync(process.env.WL_EXCHANGE_SAMPLE!, 'utf8'));
    const result = readExchangeDigest(raw, 1797192000).get('Conquerors of Wraeclast')!;
    expect(Object.keys(result.markets)).toHaveLength(556);
    expect(Object.keys(result.quotes)).toHaveLength(123);
    expect(Object.keys(forgemarks).every(id => result.markets[id]?.volume > 0)).toBe(true);
  });

  it('uses the exact two IDs and league, normalizes both bounds, and excludes absent or zero volumes', () => {
    const rejected = { ...pair, market_id: chaos + '|' + ex, volume_traded: { [chaos]: 42, [ex]: 0 } };
    const digests = readExchangeDigest(payload(hour, [pair, rejected,
      { ...pair, league: 'Hardcore', market_id: ex + '|' + div, volume_traded: { [ex]: 300, [div]: 6 } },
      { ...pair, market_id: ex + '2|' + div },
      { ...pair, market_id: chaos + '|' + div },
      { ...pair, market_id: 'other|' + ex },
    ]), hour);
    const standard = digests.get('Standard')!;
    expect(Object.keys(standard.quotes)).toEqual(['Divine Orb']);
    expect(standard.quotes['Divine Orb']).toEqual({ priceEx: 160485 / 89, volume: 89, exVolume: 160485, minEx: 901, maxEx: 2667 });
    expect(digests.get('Hardcore')?.quotes['Divine Orb'].priceEx).toBe(50);
    expect(digests.has('Other')).toBe(false);
    expect(getCraftPrices(rates, 'Standard', standard)).toEqual({ 'divine orb': 160485 / 89, 'exalted orb': 1 });
    expect(getCraftPrices(rates, 'Standard', digests.get('Hardcore'))).toEqual({ 'divine orb': 1500, 'chaos orb': 8, 'exalted orb': 1 });
    expect(getCraftPrices(rates, 'Hardcore', null)).toEqual({ 'exalted orb': 1 });
  });

  it('retains missing bounds as unknown and rejects incomplete or mismatched digests', () => {
    const brokenBounds = { ...pair, lowest_ratio: { [div]: 0, [ex]: 20 } };
    expect(readExchangeDigest(payload(hour, [brokenBounds]), hour).get('Standard')?.quotes['Divine Orb']).toMatchObject({ minEx: null, maxEx: null });
    for (const p of [null, { markets: [] }, { next_change_id: hour, markets: [] }, payload(hour - 7200, [pair])]) {
      expect(() => readExchangeDigest(p, hour)).toThrow();
    }
  });

  it('requests one immutable digest across simultaneous leagues and keeps unrelated markets empty', async () => {
    vi.mocked(fetchOfficialTradeApi).mockResolvedValue({ status: 200, body: JSON.stringify(payload(hour, [pair])), headers: {} });
    const [standard, other] = await Promise.all([fetchExchangeHour('Standard', hour), fetchExchangeHour('Other', hour)]);
    expect(fetchOfficialTradeApi).toHaveBeenCalledExactlyOnceWith('https://web.poecdn.com/api/currency-exchange/poe2/' + hour, 'GET');
    expect(standard.quotes['Divine Orb'].volume).toBe(89);
    expect(other.quotes).toEqual({});
    expect(cachedExchangeHour('Standard', hour)).toBe(standard);
    await fetchExchangeHour('Standard', hour);
    expect(fetchOfficialTradeApi).toHaveBeenCalledTimes(1);
  });

  it('rejects future/partial hours and offline browsers before transport, and permits retry after a failure', async () => {
    for (const t of [hour + 1, NaN, 0, Math.ceil(Date.now() / 3600000) * 3600]) {
      await expect(fetchExchangeHour('Standard', t)).rejects.toThrow();
    }
    vi.mocked(isTauriRuntime).mockReturnValue(false);
    await expect(fetchExchangeHour('Standard', hour)).rejects.toThrow(/데스크톱/);
    expect(fetchOfficialTradeApi).not.toHaveBeenCalled();
    vi.mocked(isTauriRuntime).mockReturnValue(true);
    const time = hour - 3600;
    vi.mocked(fetchOfficialTradeApi).mockResolvedValueOnce({ status: 503, body: '', headers: {} })
      .mockResolvedValueOnce({ status: 200, body: JSON.stringify(payload(time, [pair])), headers: {} });
    await expect(fetchExchangeHour('Standard', time)).rejects.toThrow(/503/);
    expect(cachedExchangeHour('Standard', time)).toBeNull();
    expect((await fetchExchangeHour('Standard', time)).quotes['Divine Orb'].priceEx).toBeCloseTo(1803.2022);
  });
});
