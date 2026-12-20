import { describe, expect, it } from 'vitest';
import { parseNinjaMarketRows } from '../src/services/ninjaMarketRows.mjs';

const core = { primary: 'divine', rates: { exalted: 80 } };

describe('additional poe.ninja market rows', () => {
  it('maps Sevira to its display ID and rejects zero-priced quotes', () => {
    const items = [{ id: 'bloodvial-of-sevira', name: 'Bloodvial of Sevira' }];
    expect(parseNinjaMarketRows({ core, items, lines: [
      { id: items[0].id, primaryValue: 0.25 },
      { id: 'unknown', primaryValue: 7 },
      { id: items[0].id, primaryValue: 0 },
    ] }, 'Forgemarks')).toEqual([{
      id: 'vial-sevira', nameKo: '세비라의 피 약병', nameEn: 'Bloodvial of Sevira',
      priceEx: 20, trend: [], category: 'conquest', source: 'poe.ninja 화폐 거래소',
    }]);
  });

  it('uses verified Korean names for Verisium and keeps unknown names intact', () => {
    const items = [{ id: 'adaptive-alloy', name: 'Adaptive Alloy' }, { id: 'new', name: 'New Alloy' }];
    const lines = items.map(({ id }) => ({ id, primaryValue: 1 }));
    expect(parseNinjaMarketRows({ items, lines, core }, 'Verisium').map(row => row.nameKo))
      .toEqual(['적응형 합금', 'New Alloy']);
  });

  it('keeps same-name stash variants and corruption distinct', () => {
    const lines = ['Normal', 'Magic', 'Rare'].map((variant, i) => ({
      detailsId: 'delirium-tablet', name: 'Delirium Tablet', variant, primaryValue: (i + 1) / 80,
    }));
    const rows = parseNinjaMarketRows({ core, lines: [...lines, { ...lines[2], corrupted: true }] }, 'PrecursorTablets');
    expect(new Set(rows.map(row => row.id)).size).toBe(4);
    expect(rows.map(row => row.nameKo)).toEqual([
      'Delirium Tablet (일반)', 'Delirium Tablet (마법)', 'Delirium Tablet (희귀)', 'Delirium Tablet (희귀) (타락)',
    ]);
    expect(rows.map(row => row.priceEx)).toEqual([1, 2, 3, 3]);
    expect(rows.every(row => row.source === 'poe.ninja 보관함 매물 추정')).toBe(true);
    expect(parseNinjaMarketRows({ core: { primary: 'divine' }, lines }, 'PrecursorTablets')).toEqual([]);
  });
});
