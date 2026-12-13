import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { similarListingUrl } from '../src/engine/shopCart';
import { localizedBaseName, type ShopBases } from '../src/engine/shopNames';
import { mergeReleaseCraftDb } from '../src/services/pob2DataLoader';

const asset = 'poe2-shop-base-names.json';
const sources = ['poe2-craft-db.json', 'poe2-release-craft-db.json', 'poe2-kakao-stats-ko-current.json'];
const read = (name: string) => readFileSync(`public/data/${name}`, 'utf8');

afterEach(() => vi.unstubAllGlobals());

it('preserves the merged base sequence, translation and public search URLs in both directions', () => {
  const names: ShopBases = JSON.parse(read(asset));
  const [legacy, release, tradeStats] = sources.map(name => JSON.parse(read(name)));
  const { bases } = mergeReleaseCraftDb(legacy, release, tradeStats);
  expect(names).toEqual(bases.map(({ nameEn, nameKo }) => ({ nameEn, nameKo })));
  for (const { nameEn, nameKo } of bases) {
    for (const korean of [true, false]) {
      const name = korean ? nameEn : nameKo ?? '';
      expect(localizedBaseName(name, korean, names)).toBe(localizedBaseName(name, korean, bases));
      const listing = {
        id: 'quote',
        league: 'Standard',
        slotId: 'helmet' as const,
        priceEx: 1,
        observedAt: '',
        rawText: `Item Class: Helmets\nRarity: Rare\nSun Crown\n${name}\n--------\n+100 to maximum Life`,
      };
      expect(similarListingUrl(listing, korean, names)).toBe(similarListingUrl(listing, korean, bases));
    }
  }
}, 60_000);

it('fits the cold data budget, retries errors and shares successful loads', async () => {
  const bytes = Buffer.byteLength(read(asset));
  const previousBytes = sources.reduce((sum, name) => sum + Buffer.byteLength(read(name)), 0);
  expect(bytes).toBeLessThan(150_000);
  expect(bytes / previousBytes).toBeLessThanOrEqual(0.05);

  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockImplementation(async () => new Response(read(asset)));
  vi.stubGlobal('fetch', fetch);
  const { loadShopBaseNames } = await import('../src/services/shopBaseNamesLoader');
  expect(fetch).not.toHaveBeenCalled();
  await expect(loadShopBaseNames()).rejects.toThrow('503');
  const pending = loadShopBaseNames();
  expect(loadShopBaseNames()).toBe(pending);
  await expect(pending).resolves.toEqual(JSON.parse(read(asset)));
  expect(loadShopBaseNames()).toBe(pending);
  expect(fetch.mock.calls).toEqual([[`/data/${asset}`], [`/data/${asset}`]]);
});
