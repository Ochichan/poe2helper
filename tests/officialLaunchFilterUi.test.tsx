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
});
