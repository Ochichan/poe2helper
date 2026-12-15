import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OfficialLaunchFilterPanel } from '../src/components/OfficialLaunchFilterPanel';

describe('official launch filter panel', () => {
  it('explains safe condition-only copying and renders exact shield classes from the official catalog', () => {
    const html = renderToStaticMarkup(<OfficialLaunchFilterPanel onCopy={async () => true} />);

    expect(html).toContain('정확 일치 조건만 복사');
    expect(html).toContain('Show/Hide 동작은 포함하지 않음');
    expect(html).toContain('Tower Shields');
    expect(html).toContain('Class == &quot;Tower Shields&quot;');
    expect(html).toContain('Splintered Tower Shield');
    expect(html).toContain('GGG 원문');
  });

  it('renders the editable preset, preview, validation and user-initiated filter export controls', () => {
    const html = renderToStaticMarkup(<OfficialLaunchFilterPanel onCopy={async () => true} />);

    expect(html).toContain('1.0 아이템 필터 편집기 · 미리보기');
    expect(html).toContain('입문 프리셋');
    expect(html).toContain('일반 프리셋');
    expect(html).toContain('엄격 프리셋');
    expect(html).toContain('드롭 미리보기');
    expect(html).toContain('.filter 파일 다운로드');
    expect(html).toContain('실제 1.0 클라이언트 수동 로드는 아직 확인하지 않았으며');
  });
});
