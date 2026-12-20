import { describe, expect, it } from 'vitest';
import {
  buildOfficialLaunchFilterCondition,
  escapePoe2FilterValue,
} from '../src/engine/officialLaunchFilter';

describe('official launch item-filter conditions', () => {
  it('uses an exact Class condition for a split shield class', () => {
    expect(
      buildOfficialLaunchFilterCondition({
        section: 'Item Class Changes',
        category: 'Tower Shields',
        filterField: 'Class',
        entries: [{ name: 'Splintered Tower Shield', status: 'reclassified' }],
      }),
    ).toBe('Class == "Tower Shields"');
  });

  it('copies the current name for renames but never turns removed names into active conditions', () => {
    expect(
      buildOfficialLaunchFilterCondition({
        section: 'Renamed Items',
        category: 'Base Types',
        filterField: 'BaseType',
        entries: [
          {
            name: 'Chieftain Sword',
            status: 'renamed',
            relation: { kind: 'renamed', from: 'Ancient Greatblade', to: 'Chieftain Sword' },
          },
        ],
      }),
    ).toBe('BaseType == "Chieftain Sword"');
    expect(
      buildOfficialLaunchFilterCondition({
        section: 'Removed Items',
        category: 'Base Types',
        filterField: 'BaseType',
        copyable: false,
        entries: [{ name: 'Marching Mace', status: 'removed' }],
      }),
    ).toBe('');
  });

  it('escapes quotes and backslashes without copying a Show or Hide action', () => {
    expect(escapePoe2FilterValue('A "quoted" \\ base')).toBe('A \\"quoted\\" \\\\ base');
    const condition = buildOfficialLaunchFilterCondition({
      section: 'New Items',
      category: 'Test',
      filterField: 'BaseType',
      entries: [{ name: 'A "quoted" \\ base', status: 'new' }],
    });
    expect(condition).toBe('BaseType == "A \\"quoted\\" \\\\ base"');
    expect(condition).not.toMatch(/\b(?:Show|Hide)\b/);
  });
});
