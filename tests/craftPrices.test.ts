import { expect, it } from 'vitest';
import { getCraftPrices } from '../src/services/craftPrices';
import { mergeMarketPrices } from '../src/services/marketRates';
import type { MarketRatesPayload } from '../src/types/poe2';

const offline: MarketRatesPayload = {
  league: 'Standard', isLive: false, source: 'snapshot', updatedAt: '',
  items: [{ id: 'divine', nameEn: 'Divine Orb', nameKo: '신성한 오브', priceEx: 100, change24h: 0,
    volumeLevel: '보통', trend: [], category: 'currency' }],
};

it('prices crafts with individual live quotes including currencies outside the displayed market table', () => {
  const live = mergeMarketPrices(offline, 'Standard', new Map([['divine orb', 70], ['orb of transmutation', 0.01]]), 'exchange');
  expect(getCraftPrices(live, 'Standard')).toEqual({ 'divine orb': 70, 'orb of transmutation': 0.01, 'exalted orb': 1 });
  expect(getCraftPrices({ ...live, craftPrices: {} }, 'Standard')).toEqual({ 'exalted orb': 1 });
});

it('only uses the offline reference for its league', () => {
  expect(getCraftPrices(offline, 'Standard')['divine orb']).toBe(100);
  expect(getCraftPrices(offline, 'Hardcore')['divine orb']).toBeUndefined();
});
