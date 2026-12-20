import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  buildListingComparisonPrompt,
  ListingCollectionPanel,
  parseBulkListingDraft,
} from '../src/components/ListingCollectionPanel';
import type { ListingCandidate } from '../src/engine/listingSearch';
import type { AppStore } from '../src/store/useAppStore';

const englishListing: ListingCandidate = {
  id: 'english',
  league: 'Conquerors of Wraeclast',
  slotId: 'weapon',
  rawText: 'Item Class: Wands\nRarity: Rare\nStorm Sovereign\nAttuned Wand',
  priceEx: 80,
  observedAt: '2026-12-11T01:00:00.000Z',
};

const koreanListing: ListingCandidate = {
  id: 'korean',
  league: 'Conquerors of Wraeclast',
  slotId: 'helmet',
  rawText: '아이템 종류: 투구\n아이템 희귀도: 희귀\n폭풍 왕관\n전문가의 투구',
  priceEx: 32,
  observedAt: '2026-12-11T02:00:00.000Z',
};

function storeFixture(): AppStore {
  return {
    selectedLeague: 'Conquerors of Wraeclast',
    listingCandidates: [englishListing, koreanListing],
    marketRates: {
      league: 'Conquerors of Wraeclast',
      source: 'test quote',
      updatedAt: new Date().toISOString(),
      isLive: true,
      items: [],
    },
    addListingCandidate: () => englishListing,
    removeListingCandidate: () => {},
    pushToast: () => {},
    sendAiMessage: async () => null,
  } as unknown as AppStore;
}

describe('saved listing comparison UI', () => {
  it('shows real pasted item names in English and Korean', () => {
    const html = renderToStaticMarkup(
      <ListingCollectionPanel
        store={storeFixture()}
        stagingRawText=""
        stagingSlotId={null}
        budgetEx={80}
        objective="balanced"
        onStaged={() => {}}
      />,
    );

    expect(html).toContain('Storm Sovereign');
    expect(html).toContain('폭풍 왕관');
    expect(html).toContain('Conquerors of Wraeclast 전용');
  });

  it('preserves fractional budgets and explicit resistance floors without clamping', () => {
    expect(buildListingComparisonPrompt(12.5, 'dps', '0')).toBe(
      '[저장 매물 조합] 예산 12.5 Ex · 목표 dps · 최소 원소 저항 0%',
    );
    expect(buildListingComparisonPrompt(140.25, 'ehp', '91.5')).toBe(
      '[저장 매물 조합] 예산 140.25 Ex · 목표 ehp · 최소 원소 저항 91.5%',
    );
  });

  it('previews English and Korean price-prefixed blocks and reports a missing price by block', () => {
    const bulk = `@12.5 Ex
Item Class: Wands
Rarity: Rare
Storm Sovereign
Attuned Wand
--------
+5 to Level of all Spell Skills

@1.5 Divine
아이템 종류: 투구
아이템 희귀도: 희귀
폭풍 왕관
전문가의 투구
--------
+100 최대 생명력`;

    expect(parseBulkListingDraft(bulk, 'Conquerors of Wraeclast', 100)).toEqual([
      expect.objectContaining({ slotId: 'weapon', priceEx: 12.5 }),
      expect.objectContaining({ slotId: 'helmet', priceEx: 150, priceDivine: 1.5 }),
    ]);
    expect(() => parseBulkListingDraft(bulk.replace('@1.5 Divine\n', ''), 'Conquerors of Wraeclast', 100)).toThrow(
      '2번 블록',
    );
  });
});
