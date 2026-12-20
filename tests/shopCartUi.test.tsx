import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { emptyGearSlot } from '../src/engine/pobItemText';
import { ShopCart } from '../src/components/ShopCart';
import type { AppStore } from '../src/store/useAppStore';

describe('AI shop cart panel', () => {
  it('renders a manual paste target and honest 1.0 partial-mode wording', () => {
    const state = createAppStartupPob2State();
    state.patchMode = '1.0';
    state.gear.helmet = emptyGearSlot('helmet', []);
    const store = {
      selectedLeague: 'Conquerors of Wraeclast',
      listingCandidates: [{
        id: 'helmet', slotId: 'helmet', league: 'Conquerors of Wraeclast', priceEx: 1,
        rawText: 'Rarity: Rare\nSun Crown\nGreathelm\n--------\n+99 to maximum Life',
        observedAt: '2026-12-14T00:00:00Z',
      }],
      marketRates: { league: 'Conquerors of Wraeclast', source: 'test', updatedAt: new Date().toISOString(), isLive: true, items: [] },
      pob2State: state,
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
    expect(html).toContain('표시 옵션 점수');
    expect(html).toContain('4.605');
    expect(html).not.toContain('간이 추정 1순위');
  });
});
