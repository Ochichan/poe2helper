import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CraftDb } from '../src/types/craftDb';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

describe('pinned craft catalog', () => {
  it('ships bases, item modifiers, slot-specific essences and unique item text', () => {
    const db: CraftDb = read('public/data/poe2-craft-db.json');
    expect(db.schemaVersion).toBe(1);
    expect(db.pob2Commit).toBe(read('src-tauri/pob2/PIN.json').commit);
    for (const rows of [db.bases, db.mods, db.essences, db.uniques]) {
      expect(rows.length).toBeGreaterThan(0);
      expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    }
    expect(db.bases.find((base) => base.nameEn === 'Attuned Wand')?.tags).toContain('wand');
    expect(db.mods.length).toBeGreaterThan(2000);
    expect(db.mods.every((mod) => mod.weightKey.length === mod.weightVal.length)).toBe(true);
    expect(db.mods.some((mod) => mod.stats.some((stat) => stat.textKo?.includes('최대 생명력')))).toBe(true);
    expect(db.uniques.find(item => item.nameEn === 'Hand of Wisdom and Action')?.baseName).toBe('Spiral Wraps');
    expect(db.uniques.find(item => item.nameEn === "Voll's Protector")).toMatchObject({
      baseName: null, baseNames: ['Ironclad Vestments', 'Plated Vestments'],
    });
    expect(db.uniques.some((item) => item.rawText.includes('Headhunter'))).toBe(true);
  });
});

afterEach(() => vi.unstubAllGlobals());

it('retries a failed offline asset read and shares subsequent reads', async () => {
  vi.resetModules();
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ schemaVersion: 1 }));
  vi.stubGlobal('fetch', fetch);
  const { loadCraftDb } = await import('../src/services/pob2DataLoader');
  expect(fetch).not.toHaveBeenCalled();
  await expect(loadCraftDb()).rejects.toThrow('503');
  await Promise.all([loadCraftDb(), loadCraftDb()]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenLastCalledWith('/data/poe2-craft-db.json');
});
