import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ShopCart } from '../src/components/ShopCart';
import type { AppStore } from '../src/store/useAppStore';

describe('AI shop cart panel', () => {
  it('renders a manual paste target and honest 1.0 partial-mode wording', () => {
    const store = {
      selectedLeague: 'Conquerors of Wraeclast',
      listingCandidates: [],
      marketRates: { league: 'Conquerors of Wraeclast', source: 'test', updatedAt: new Date().toISOString(), isLive: true, items: [] },
      pob2State: { patchMode: '1.0' },
      pob2Report: null,
      pob2Bundle: null,
      addListingCandidate: () => { throw new Error('unused'); },
      removeListingCandidate: () => {},
      pushToast: () => {},
      sendAiMessage: async () => null,
    } as unknown as AppStore;

    const html = renderToStaticMarkup(<ShopCart store={store} budgetEx={100} objective="balanced" divineRate={90} />);
    expect(html).toContain('id="shop-item-paste"');
    expect(html).toContain('수동 클립보드 읽기');
    expect(html).toContain('1.0 장비 슬롯 기준');
    expect(html).toContain('DPS/EHP로 환산하지 않습니다');
  });
});
