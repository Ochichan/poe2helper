import { describe, expect, it, vi } from 'vitest';
import { createDrafts } from '../src/store/aiDrafts';

describe('unsent coach questions', () => {
  it('restores exact text across remounts and isolates conversations', () => {
    const drafts = createDrafts();
    const notify = vi.fn();
    const off = drafts.subscribe(notify);
    drafts.write('A', '  장화 바꾸면\n저항이 75%일까?  ');
    off();
    drafts.write('B', '다른 질문');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(drafts.read('A')).toBe('  장화 바꾸면\n저항이 75%일까?  ');
    expect(drafts.read('C')).toBe('');
    expect(JSON.stringify(drafts)).not.toContain('저항');
    drafts.retain(['B']);
    expect(drafts.read('A')).toBe('');
    expect(drafts.hasText()).toBe(true);
    drafts.retain([]);
    expect(drafts.hasText()).toBe(false);
  });
  it('only clears the accepted draft, even after typing the same text again', () => {
    const drafts = createDrafts();
    drafts.write('A', '감정해 줘');
    const old = drafts.onAccepted('A');
    drafts.write('A', '');
    drafts.write('A', '감정해 줘');
    old();
    expect(drafts.read('A')).toBe('감정해 줘');
    drafts.write('B', '별도');
    drafts.onAccepted('A')();
    expect(drafts.read('A')).toBe('');
    expect(drafts.read('B')).toBe('별도');
  });
});
