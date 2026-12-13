import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import data from '../src/data/craftingReference10.json';
import { CraftingReference, craftingSearchHits, searchCraftingReference } from '../src/views/CraftingReference';

describe('pinned 1.0 crafting reference', () => {
  it('retains the released materials and all supported outcomes', () => {
    expect(data.alloys).toHaveLength(13);
    const options = data.alloys.flatMap(({ options }) => options);
    expect(options).toHaveLength(47);
    expect(options.flatMap(({ slots }) => slots)).toHaveLength(137);

    expect(data.emotions).toHaveLength(26);
    const combinations = data.emotions.flatMap(({ jewels }) => Object.values(jewels));
    expect(combinations).toHaveLength(84);
    const emotionEffects = combinations.flatMap((mods) => Object.values(mods));
    expect(emotionEffects).toHaveLength(96);
    expect(new Set(emotionEffects).size).toBe(69);
    for (const effect of [...options.map((option) => option.effect), ...emotionEffects]) {
      expect(data.effects[effect as keyof typeof data.effects]).toBeTruthy();
    }
  });

  it('finds Korean and English effects and ingredients by applicable slot', () => {
    const matches = searchCraftingReference('alloy', 'Ring', '반지 룬 보호막');
    expect(searchCraftingReference('alloy', 'Ring', '반지 룬 수호')).toEqual(matches);
    expect(matches.some(({ nameKo }) => nameKo === '룬 합금')).toBe(true);
    expect(searchCraftingReference('alloy', 'Ring', 'RUNIC ALLOY maximum')).toEqual(
      matches.filter(({ nameKo }) => nameKo === '룬 합금'),
    );
    expect(searchCraftingReference('emotion', 'ruby', '희석된 액체 진노 방어도').some(({ nameKo }) => nameKo === '희석된 액체 진노')).toBe(true);
    expect(searchCraftingReference('emotion', 'diamond', '희석된 액체 진노')).toHaveLength(0);
    expect(searchCraftingReference('emotion', 'ruby', 'ancient potent liquid contempt')[0].effects).toHaveLength(2);
  });

  it('surfaces crafting-only matches from the main search', () => {
    const query = 'Ancient Potent Liquid Contempt';
    const hits = craftingSearchHits(query);
    expect(hits.map(hit => hit.mode)).toEqual(['emotion']);
    const html = renderToStaticMarkup(<CraftingReference initialMode={hits[0].mode} initialQuery={query} />);
    expect(html).toContain('<details open=""');
    expect(html).toContain(`검색 결과 ${hits[0].count}개`);
    expect(html).toContain(`>${query}<`);
    expect(craftingSearchHits('   ')).toEqual([]);
    expect(craftingSearchHits('피해').map(hit => hit.mode)).toEqual(['alloy', 'emotion']);
  });

  it('renders an accessible lookup with a bounded first page', () => {
    const html = renderToStaticMarkup(<CraftingReference />);
    expect(renderToStaticMarkup(<CraftingReference initialMode="emotion" />)).toContain('검색 결과 84개');
    expect(html).toContain('1.0 제작 검색');
    expect(html).toContain('aria-label="제작 재료 또는 효과"');
    expect(html).toContain('aria-label="적용 부위"');
    expect(html).toContain('검색 결과 47개');
    expect(html.match(/class="cheat-entry"/g)).toHaveLength(8);
  });
});
