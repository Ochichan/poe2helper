import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { rankPaletteEntries } from '../src/components/CommandPalette';
import { OnboardingGuide } from '../src/components/OnboardingGuide';
import { ONBOARDING_GUIDES } from '../src/components/onboardingGuides';

describe('빠른 검색', () => {
  const entries = [
    { titleKo: 'AI 빌드 코치', subtitleKo: '사망 분석과 거래 도움말', keywords: 'ai' },
    { titleKo: '사망 분석', subtitleKo: '피해야 할 옵션', keywords: 'death 죽음' },
    { titleKo: '창고 · 상점 검색어', subtitleKo: '붙여넣을 한 줄', keywords: '창고검색' },
  ];

  it.each([
    ['사망분석', 1],
    [' 분석   사망 ', 1],
    ['사망', 1],
    ['DEATH', 1],
    ['죽음 옵션', 1],
    ['창고검색', 2],
    ['창고 검색', 2],
  ] as const)('places the relevant destination first for %s', (query, index) => {
    expect(rankPaletteEntries(entries, query)[0]).toBe(entries[index]);
  });

  it('keeps actions stable and limits the number offered at once', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ ...entries[0], titleKo: `빌드 ${i}` }));
    expect(rankPaletteEntries(many, '  ')).toEqual(many.slice(0, 12));
    expect(rankPaletteEntries(many, '빌드')).toEqual(many.slice(0, 12));
    expect(rankPaletteEntries(many, '빌드 19')[0]).toBe(many[19]);
    expect(rankPaletteEntries(many, '빌드 없는단어')).toEqual([]);
  });
});

describe('처음 할 일 안내', () => {
  it('announces checked steps without marking the actual task complete', () => {
    const html = renderToStaticMarkup(
      <OnboardingGuide topic="sample" checkedSteps={[false, true, false]} onToggleStep={() => {}} />,
    );
    expect(html).toContain(`확인 1 / ${ONBOARDING_GUIDES.sample.steps.length}`);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toContain('tabindex="-1"');
    expect(html).not.toContain('약 2분');
  });
});
