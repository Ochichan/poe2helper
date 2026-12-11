import { describe, expect, it } from 'vitest';
import type { ListingCandidate } from '../src/engine/listingSearch';
import {
  LISTING_COLLECTION_STORAGE_KEY,
  MAX_LISTINGS_PER_LEAGUE,
  addListingToCollection,
  addListingsToCollection,
  listListingsForLeague,
  loadListingCollection,
  removeListingFromCollection,
  saveListingCollection,
} from '../src/store/useListingCollection';

const RAW_WAND = `Item Class: Wands
Rarity: Rare
Storm Sovereign
Attuned Wand
--------
+5 to Level of all Spell Skills`;

function candidate(overrides: Partial<ListingCandidate> = {}): ListingCandidate {
  return {
    id: 'listing-1',
    league: 'Conquerors of Wraeclast',
    slotId: 'weapon',
    rawText: RAW_WAND,
    priceEx: 80,
    observedAt: '2026-12-11T01:00:00.000Z',
    ...overrides,
  };
}

function memoryStorage(initial?: string) {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set(LISTING_COLLECTION_STORAGE_KEY, initial);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

describe('listing collection persistence', () => {
  it('keeps leagues separate and updates a repeated pasted listing instead of duplicating it', () => {
    let listings: ListingCandidate[] = [];
    listings = addListingToCollection(listings, candidate());
    listings = addListingToCollection(
      listings,
      candidate({ id: 'replacement-id', priceEx: 92, observedAt: '2026-12-11T02:00:00.000Z' }),
    );
    listings = addListingToCollection(
      listings,
      candidate({ id: 'standard-1', league: 'Standard', priceEx: 120 }),
    );

    expect(listListingsForLeague(listings, 'Conquerors of Wraeclast')).toEqual([
      expect.objectContaining({ id: 'listing-1', priceEx: 92 }),
    ]);
    expect(listListingsForLeague(listings, 'Standard')).toEqual([
      expect.objectContaining({ id: 'standard-1', priceEx: 120 }),
    ]);
  });

  it('rejects overflow without evicting saved choices and supports manual deletion', () => {
    let listings: ListingCandidate[] = [];
    for (let index = 0; index < MAX_LISTINGS_PER_LEAGUE; index += 1) {
      listings = addListingToCollection(
        listings,
        candidate({
          id: `listing-${index}`,
          rawText: `${RAW_WAND}\nCrafted marker ${index}`,
          observedAt: new Date(Date.UTC(2026, 11, 11, 0, index)).toISOString(),
        }),
      );
    }

    const leagueListings = listListingsForLeague(listings, 'Conquerors of Wraeclast');
    expect(leagueListings).toHaveLength(MAX_LISTINGS_PER_LEAGUE);
    expect(() =>
      addListingToCollection(
        listings,
        candidate({ id: 'overflow', rawText: `${RAW_WAND}\nOverflow marker` }),
      ),
    ).toThrow(`리그별 최대 ${MAX_LISTINGS_PER_LEAGUE}개`);
    expect(leagueListings.at(-1)?.id).toBe('listing-0');

    const removed = removeListingFromCollection(listings, leagueListings[0].id);
    expect(listListingsForLeague(removed, 'Conquerors of Wraeclast')).not.toContainEqual(
      expect.objectContaining({ id: leagueListings[0].id }),
    );
  });

  it('treats the two ring positions as one pasted listing identity', () => {
    const ringText = RAW_WAND.replace('Item Class: Wands', 'Item Class: Rings').replace('Attuned Wand', 'Ruby Ring');
    const first = candidate({ id: 'ring-left', slotId: 'ring_1', rawText: ringText });
    const updated = candidate({ id: 'ring-right', slotId: 'ring_2', rawText: ringText, priceEx: 77 });

    const listings = addListingToCollection(addListingToCollection([], first), updated);

    expect(listings).toEqual([expect.objectContaining({ id: 'ring-left', slotId: 'ring_2', priceEx: 77 })]);
  });

  it('updates one quoted wand when it is repriced or assigned to the other hand', () => {
    const original = candidate({ rawText: RAW_WAND + '\n--------\nNote: ~price 80 exalted' });
    const updated = candidate({ id: 'new', slotId: 'offhand', priceEx: 15, rawText: RAW_WAND + '\nNote: ~b/o 15 exalted' });
    expect(addListingToCollection([original], updated)).toEqual([
      expect.objectContaining({ id: original.id, priceEx: 15, slotId: 'offhand' }),
    ]);
  });

  it('leaves the original collection unchanged when any bulk addition overflows', () => {
    const existing = Array.from({ length: MAX_LISTINGS_PER_LEAGUE - 1 }, (_, index) =>
      candidate({ id: `saved-${index}`, rawText: `${RAW_WAND}\nSaved marker ${index}` }),
    );
    const additions = [
      candidate({ id: 'bulk-1', rawText: `${RAW_WAND}\nBulk marker 1` }),
      candidate({ id: 'bulk-2', rawText: `${RAW_WAND}\nBulk marker 2` }),
    ];

    expect(() => addListingsToCollection(existing, additions)).toThrow(
      `리그별 최대 ${MAX_LISTINGS_PER_LEAGUE}개`,
    );
    expect(existing).toHaveLength(MAX_LISTINGS_PER_LEAGUE - 1);
    expect(existing.some((entry) => entry.id.startsWith('bulk-'))).toBe(false);
  });

  it('round-trips valid listings and ignores malformed persisted entries', () => {
    const storage = memoryStorage();
    const valid = candidate();
    saveListingCollection([valid], storage);
    expect(loadListingCollection(storage)).toEqual([valid]);

    const malformedStorage = memoryStorage(
      JSON.stringify({ version: 1, candidates: [valid, { ...valid, id: '', priceEx: -4 }, null] }),
    );
    expect(loadListingCollection(malformedStorage)).toEqual([valid]);
  });
});
