import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AiMarkdown, normalizeMarkdownBullets } from '../src/components/AiMarkdown';

function renderMd(content: string): string {
  return renderToStaticMarkup(<AiMarkdown content={content} />);
}

describe('AiMarkdown GFM renderer', () => {
  it('renders GFM tables with column alignment and inline formatting', () => {
    const md = [
      '| 항목 | 현재 수치 | 평가 |',
      '| :--- | :---: | ---: |',
      '| **물리 최대 피격** | `8,699` | 방어도 0이라 취약 |',
      '| 원소 최대 피격 | 34,796 | **75%** 상한 |',
    ].join('\n');

    const html = renderMd(md);
    expect(html).toContain('<div class="ai-md-table-wrap"><table class="ai-md-table">');
    expect(html).toContain('<thead>');
    expect(html).toContain('<tbody>');
    expect(html).toContain('<th style="text-align:left">항목</th>');
    expect(html).toContain('<th style="text-align:center">현재 수치</th>');
    expect(html).toContain('<th style="text-align:right">평가</th>');
    expect(html).toContain('<strong>물리 최대 피격</strong>');
    expect(html).toContain('<code class="ai-inline-code mono">8,699</code>');
    expect(html).toContain('<td style="text-align:right"><strong>75%</strong> 상한</td>');
  });

  it('renders headings h1-h6, blockquotes, horizontal rules, strikethrough, nested lists, and task lists', () => {
    const md = [
      '# H1 제목',
      '## H2 제목',
      '### H3 제목',
      '#### H4 제목',
      '##### H5 제목',
      '###### H6 제목',
      '',
      '> 핵심 결론: ~~구식 노드~~ **신규 경로** 추천',
      '',
      '---',
      '',
      '1. 첫 번째',
      '   - 하위 항목',
      '2. 두 번째',
      '',
      '- [x] 저항 상한 충족',
      '- [ ] 혼돈 면역 점검',
    ].join('\n');

    const html = renderMd(md);
    expect(html).toContain('<h1 class="ai-md-h ai-md-h1">H1 제목</h1>');
    expect(html).toContain('<h4 class="ai-md-h ai-md-h4">H4 제목</h4>');
    expect(html).toContain('<h6 class="ai-md-h ai-md-h6">H6 제목</h6>');
    expect(html).toContain('<blockquote class="ai-md-quote">');
    expect(html).toContain('<del class="ai-md-del">구식 노드</del>');
    expect(html).toContain('<hr class="ai-md-hr"/>');
    expect(html).toContain('<ol class="ai-md-list ai-md-olist">');
    expect(html).toContain('<ul class="ai-md-list contains-task-list">');
    expect(html).toContain('<li class="ai-md-li task-list-item"><input type="checkbox" readOnly="" disabled="" class="ai-md-task-checkbox" checked=""/> 저항 상한 충족</li>');
    expect(html).toContain('<li class="ai-md-li task-list-item"><input type="checkbox" readOnly="" disabled="" class="ai-md-task-checkbox"/> 혼돈 면역 점검</li>');
  });

  it('renders fenced code blocks with language/copy header and normalizes unicode bullets only outside fences', () => {
    const md = [
      '• 바깥 항목 1',
      '  • 중첩 항목',
      '',
      '```lua',
      '• inside fence stays untouched',
      'return 42',
      '```',
      '',
      '~~~json',
      '{"dps": 15742}',
      '~~~',
    ].join('\n');

    const normalized = normalizeMarkdownBullets(md);
    expect(normalized).toContain('- 바깥 항목 1\n  - 중첩 항목');
    expect(normalized).toContain('```lua\n• inside fence stays untouched\nreturn 42\n```');

    const html = renderMd(md);
    expect(html).toContain('<span class="ai-code-lang mono">lua</span>');
    expect(html).toContain('<span class="ai-code-lang mono">json</span>');
    expect(html).toContain('class="ai-code-copy" aria-label="코드 복사">복사</button>');
    expect(html).toContain('• inside fence stays untouched');
    expect(html).toContain('<li class="ai-md-li">바깥 항목 1');
  });

  it('handles allowlisted links, non-allowlisted copy buttons, and unsafe schemes safely', () => {
    const md = [
      '- [공식 거래소](https://poe.kakaogames.com/trade2)',
      '- [외부 통계](https://poe.ninja/poe2)',
      '- [위험 링크](javascript:alert(1))',
    ].join('\n');

    const html = renderMd(md);
    expect(html).toContain('<a class="ai-md-link" href="https://poe.kakaogames.com/trade2" title="https://poe.kakaogames.com/trade2">공식 거래소</a>');
    expect(html).toContain('<button type="button" class="ai-md-link ai-md-link-copy" title="https://poe.ninja/poe2 (클릭해 주소 복사)">외부 통계</button>');
    expect(html).not.toContain('href="https://poe.ninja');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('<span>위험 링크</span>');
  });

  it('strips raw HTML injection and avoids fetching external markdown images', () => {
    const md = [
      '안전 텍스트',
      '',
      '<script>alert(1)</script><img src=x onerror=alert(1)>',
      '',
      '![보스 패턴](https://evil.example/a.png)',
    ].join('\n');

    const html = renderMd(md);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('<span class="ai-md-img-fallback">[이미지: 보스 패턴]</span>');
  });

  it('preserves ordered list start offsets and avoids treating 4-space indented code blocks as fences', () => {
    const orderedMd = '3. 세 번째\n4. 네 번째';
    expect(renderMd(orderedMd)).toContain('<ol start="3" class="ai-md-list ai-md-olist">');

    const indentedMd = [
      '설명 문단',
      '',
      '    ```lua',
      '    • indented code keeps bullet',
      '    ```',
      '',
      '• 이후 실제 불릿',
    ].join('\n');
    const normalized = normalizeMarkdownBullets(indentedMd);
    expect(normalized).toContain('    • indented code keeps bullet');
    expect(normalized).toContain('\n- 이후 실제 불릿');

    const html = renderMd(indentedMd);
    expect(html).toContain('• indented code keeps bullet');
    expect(html).toContain('<li class="ai-md-li">이후 실제 불릿</li>');
  });

  it('protects fences nested under lists and normalizes tab-indented bullets', () => {
    const tightListFence = [
      '1. 설치',
      '    ```text',
      '    • 코드 안 불릿',
      '    ```',
      '2. 다음',
    ].join('\n');
    expect(normalizeMarkdownBullets(tightListFence)).toBe(tightListFence);
    expect(renderMd(tightListFence)).toContain('• 코드 안 불릿');

    const looseListFence = [
      '1. 설치',
      '',
      '    ```text',
      '    • 코드 안 불릿',
      '    ```',
      '',
      '• 이후 불릿',
    ].join('\n');
    const looseNormalized = normalizeMarkdownBullets(looseListFence);
    expect(looseNormalized).toContain('    • 코드 안 불릿');
    expect(looseNormalized).toContain('\n- 이후 불릿');
    const looseHtml = renderMd(looseListFence);
    expect(looseHtml).toContain('<code>• 코드 안 불릿</code>');
    expect(looseHtml).toContain('<li class="ai-md-li">이후 불릿</li>');

    expect(normalizeMarkdownBullets('• 상위\n\t• 하위')).toBe('- 상위\n\t- 하위');
  });
});
