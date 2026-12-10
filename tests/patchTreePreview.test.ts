import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ascendancyPreviews } from '../src/data/ascendancyPreview';
import {
  existingAscendancyChanges,
  passiveChanges,
  patchNotesEn,
  patchNotesKo,
} from '../src/data/passivePatchPreview';
import { isAllowedExternalUrl } from '../src/services/aiBridge';

describe('1.0 published tree preview', () => {
  it.each([
    ['Master at Arms', 'Duelist', 5],
    ['Knight', 'Duelist', 2],
    ['Assassin', 'Shadow', 2],
    ['Infiltrator', 'Shadow', 2],
  ] as const)(
    'bundles every published %s plate and indexes its translated effects',
    (name, className, count) => {
      const entry = ascendancyPreviews.find((row) => row.name === name)!;
      expect(entry.className).toBe(className);
      expect(entry.treeImages).toHaveLength(count);
      expect(new Set(entry.nodes.map((node) => node.sheet))).toEqual(
        new Set(Array.from({ length: count }, (_, i) => i + 1)),
      );
      for (const relative of entry.treeImages) {
        expect(relative).toMatch(/^\/data\/ascendancy-preview\/[a-z0-9-]+\.webp$/);
        const contents = fs.readFileSync(path.join(process.cwd(), 'public', relative));
        expect(contents.toString('ascii', 0, 4)).toBe('RIFF');
        expect(contents.toString('ascii', 8, 12)).toBe('WEBP');
      }
      for (const { name: node, effectKo } of entry.nodes) {
        expect(node.trim()).not.toBe('');
        expect(effectKo).toMatch(/[가-힣]/);
      }
    },
  );

  it('retains the distinction between the percentage and duration shown on Assassin plate one', () => {
    const assassin = ascendancyPreviews.find((row) => row.name === 'Assassin')!;
    const lethal = assassin.nodes.find((row) => row.name === 'Lethal Venom')!;
    expect(lethal.sheet).toBe(1);
    expect(lethal.effectKo).toContain('30%');
    expect(lethal.effectKo).toContain('20%');
    expect(lethal.effectKo).toContain('20초');
  });

  it('covers the changed existing ascendancies and keeps both official posts accessible', () => {
    expect(new Set(existingAscendancyChanges.map(([name]) => name)).size).toBe(20);
    expect(passiveChanges.find(([name]) => name === '주얼 소켓')?.[1]).toContain('63');
    expect(isAllowedExternalUrl(patchNotesKo)).toBe(true);
    expect(isAllowedExternalUrl(patchNotesEn)).toBe(true);
  });
});
