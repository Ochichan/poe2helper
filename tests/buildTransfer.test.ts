import { describe, expect, it } from 'vitest';
import { reviewFilter } from '../src/views/build/ImportReview';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { buildForSharing, previewConversion } from '../src/engine/buildTransfer';
import { decodePob2BuildCode, encodePob2BuildCode } from '../src/engine/pob2Engine';
import { exportPob2Xml } from '../src/engine/pob2XmlCodec';

describe('content leaving the vault', () => {
  it('excludes private notes from both share formats unless opted in, keeping the local copy intact', () => {
    const state = { ...createAppStartupPob2State(), notes: 'personal-only-note' };
    const clean = buildForSharing(state);
    expect(decodePob2BuildCode(encodePob2BuildCode(clean))?.notes).toBeUndefined();
    expect(exportPob2Xml(clean)).not.toContain(state.notes);
    const full = buildForSharing(state, true);
    expect(decodePob2BuildCode(encodePob2BuildCode(full))?.notes).toEqual('personal-only-note');
    expect(exportPob2Xml(full)).toContain('personal-only-note');
  });
  it('does not silently send a build through an unready tree', () => {
    for (const format of ['pob', 'game'] as const)
      expect(() => previewConversion(format, createAppStartupPob2State(), null)).toThrow(/같은 버전/);
  });
});

describe('filter preview before replacing the editor', () => {
  it('rejects arbitrary text and comment-only files instead of creating an empty filter', () => {
    for (const text of ['# Hide', '<html>Unavailable</html>', 'BaseType "Divine Orb"']) {
      expect(() => reviewFilter(text, 'example.filter')).toThrow(/규칙이 없습니다/);
    }
  });

  it('separates visibility rules and warns about replacing the editor before saving to the game', () => {
    const { review, choices } = reviewFilter('Show\n  BaseType "Divine Orb"\nMinimal\n  Rarity Normal\nHide', '외부.filter');
    expect(review.counts).toContain('표시 1 · 숨김 1 · 간소화 1');
    expect(review.warnings.join(' ')).toMatch(/교체.*게임에는 아직 적용되지 않습니다/);
    expect(choices.map(option => option.id)).toEqual(['filter']);
  });
});
