import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CraftDb, ReleaseCraftDb } from '../src/types/craftDb';
import { craftCatalog } from '../src/engine/craftCatalog';
import { mergeReleaseCraftDb } from '../src/services/pob2DataLoader';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

describe('pinned craft catalog', () => {
  it('matches the restored 1.0 caster prefix limits for wands and staves', () => {
    const release: ReleaseCraftDb = read('public/data/poe2-release-craft-db.json');
    const schools = ['', 'Chaos', 'Cold', 'Fire', 'Lightning', 'Physical'];
    for (const weapon of ['Weapon', 'TwoHandWeapon']) {
      for (const school of schools) {
        const prefix = `Global${school}SpellGemsLevel${weapon}Prefix`;
        const rows = release.mods.filter(mod => mod.id.startsWith(prefix));
        const maximum = (weapon === 'Weapon' ? 3 : 4) + Number(Boolean(school));
        expect(rows).toHaveLength(maximum);
        for (let level = 1; level <= maximum; level++) {
          expect(rows.find(mod => mod.id === prefix + level)).toMatchObject({
            type: 'Prefix', lines: [`+${level} to Level of all ${school ? school + ' ' : ''}Spell Skills`],
          });
        }
      }
    }
  });

  it('merges the current manifest-verified equipment pools without relabelling the pinned launch catalog', () => {
    const legacy: CraftDb = read('public/data/poe2-craft-db.json');
    const releaseCraft = read('public/data/poe2-release-craft-db.json');
    const db = mergeReleaseCraftDb(legacy, releaseCraft);
    const release = read('src/data/poe2ReleaseCatalog.json');
    const bloodforged = read('src/data/bloodforgedSuffixes.json');
    const catalog = craftCatalog(db, null);
    expect(release.source).toMatchObject({
      gameVersion: '1.0.0.1',
      artifactSha256: 'ef5198bd8d498a252b43c4a930b9817a95fe3944f6f10a3582e3805e94855bec',
      baseItemRecords: 5921,
      uniqueRecords: 517,
    });
    expect(release.bases).toHaveLength(1853);
    expect(release.uniques).toHaveLength(517);
    expect(releaseCraft).toMatchObject({
      source: {
        gameVersion: '1.0.1.2.2',
        artifactSha256: '2dc206549f9a11f98aa30991bbe261e3d0f60734cb5ff918a2510238d1e86620',
        modsByBaseSha256: '173b6120e49d7efc5dc0b50da1eb9a1e500d13736663f1e9edfa9280bc3a1b6d',
      },
      bases: expect.any(Array), mods: expect.any(Array), pools: expect.any(Object),
    });
    expect(releaseCraft.bases).toHaveLength(1881);
    expect(releaseCraft.mods).toHaveLength(1630);
    const bladeId = 'Metadata/Items/Weapons/OneHandWeapons/Daggers/EtherealBlade1';
    expect(legacy.bases.some(base => base.id === bladeId)).toBe(true);
    expect(catalog.find(entry => entry.id === bladeId)?.detail).toContain('카탈로그 전용');
    expect(db.bases.some(base => base.id === bladeId)).toBe(false);
    expect(db.bases.every(base => base.dataVersion === '1.0.1.2.2')).toBe(true);
    expect(Object.keys(releaseCraft.pools)).toHaveLength(79);
    expect(catalog.find(entry => entry.nameEn === 'Gothic Sword')).toMatchObject({
      kind: 'base', detail: expect.stringMatching(/1\.0\.1\.2\.2[\s\S]*mods_by_base 확정 후보[\s\S]*PoB2 레벨 감쇠 가중치 모델/),
    });
    expect(db.bases.find(base => base.nameEn === 'Gothic Sword')).toMatchObject({
      dataVersion: '1.0.1.2.2', probabilityModel: 'pob2-level-model', calculatorSupported: true,
      poolModIds: expect.arrayContaining(['LocalIncreasedPhysicalDamagePercent1']),
    });
    expect(db.bases.find(base => base.nameEn === 'Attuned Wand')).toMatchObject({
      dataVersion: '1.0.1.2.2', probabilityModel: 'pob2-level-model', calculatorSupported: true, nameKo: '조율된 마법봉',
    });
    expect(bloodforged).toMatchObject({ gameVersion: '1.0.1.2.2', probabilityAvailable: false, rows: expect.any(Array) });
    expect(bloodforged.rows).toHaveLength(74);
    expect(catalog.filter(entry => entry.kind === 'special' && entry.id.startsWith('Conquerors'))).toHaveLength(74);
  });

  it('inherits trade mappings only when the exact 1.0 stat wording and range shape still match', () => {
    const legacy: CraftDb = read('public/data/poe2-craft-db.json');
    const releaseCraft: ReleaseCraftDb = read('public/data/poe2-release-craft-db.json');
    const tradeStats = read('public/data/poe2-kakao-stats-ko-current.json');
    const db = mergeReleaseCraftDb(legacy, releaseCraft, tradeStats);

    expect(db.mods.find(mod => mod.id === 'AdditionalArrowChance1')).toMatchObject({
      lines: ['Bow Attacks have +(25-50)% Surpassing chance to fire an additional Projectile'],
      stats: [{
        tradeHash: '2463230181',
        textEn: 'Bow Attacks have #% Surpassing chance to fire an additional Projectile',
        textKo: '활 공격 시 추가 투사체를 발사할 초과 확률 #%',
        lines: ['Bow Attacks have +(25-50)% Surpassing chance to fire an additional Projectile'],
      }],
    });
    const mismatchedLegacy: CraftDb = {
      ...legacy,
      mods: legacy.mods.map(mod =>
        mod.id === 'GlobalTrapSkillGemLevel1'
          ? {
              ...mod,
              lines: ['+1 to Level of all Trap Skill Gems'],
              stats: mod.stats.map(stat => ({ ...stat, lines: ['+1 to Level of all Trap Skill Gems'] })),
            }
          : mod,
      ),
    };
    expect(mergeReleaseCraftDb(mismatchedLegacy, releaseCraft).mods.find(mod => mod.id === 'GlobalTrapSkillGemLevel1')?.stats).toEqual([]);
    expect(db.mods.find(mod => mod.id === 'GlobalTrapSkillGemLevel1')).toMatchObject({
      lines: ['+1 to Level of all Trap Skills'],
      stats: [{
        tradeHash: '239953100',
        textEn: '# to Level of all Trap Skills',
        textKo: '모든 덫 스킬 레벨 #',
        lines: ['+1 to Level of all Trap Skills'],
      }],
    });
    expect(db.mods.find(mod => mod.id === 'AddedColdDamage1')?.stats).toContainEqual({
      tradeHash: '4067062424',
      textEn: 'Adds # to # Cold damage to Attacks',
      textKo: '공격 시 냉기 피해 #~# 추가',
      lines: ['Adds 1 to (2-3) Cold damage to Attacks'],
    });

    const inherited = db.mods.filter(mod => mod.stats.length > 0);
    expect(inherited.length).toBeGreaterThan(500);
    expect(inherited.length).toBeLessThan(releaseCraft.mods.length);
    expect(inherited.every(mod => mod.stats.every(stat => stat.lines.every(line => mod.lines.includes(line))))).toBe(true);
  });

  it('uses trade-verified Korean names for equipment and retains untranslated rows', () => {
    const db: CraftDb = read('public/data/poe2-craft-db.json');
    const verified = read('scripts/data/craft-item-names.json');
    for (const kind of ['bases', 'uniques'] as const) {
      for (const row of db[kind]) {
        if (row.nameKoSource === 'trade2-items') expect(row.nameKo).toBe(verified[kind][row.nameEn]);
      }
    }
    expect(db.bases.find(b => b.nameEn === 'Attuned Wand')).toMatchObject({ nameKo: '조율된 마법봉', nameKoSource: 'trade2-items', dropLevel: 2 });
    expect(db.uniques.find(u => u.nameEn === 'Lifesprig')).toMatchObject({ nameKo: '생명의 가지', nameKoSource: 'trade2-items' });
    expect(db.bases.filter(b => b.nameKoSource === 'trade2-items').length).toBeGreaterThan(1200);
    expect(db.uniques.filter(u => u.nameKoSource === 'trade2-items').length).toBeGreaterThan(400);
  });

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
      baseName: 'Plated Vestments', baseNames: ['Ironclad Vestments', 'Plated Vestments'],
    });
    expect(db.uniques.some((item) => item.rawText.includes('Headhunter'))).toBe(true);
  });
});

afterEach(() => vi.unstubAllGlobals());

it('retries a failed offline asset read and shares subsequent reads', async () => {
  vi.resetModules();
  let legacyAttempts = 0;
  const fetch = vi.fn((url: string) => {
    if (url === '/data/poe2-craft-db.json' && legacyAttempts++ === 0) return Promise.resolve(new Response(null, { status: 503 }));
    if (url === '/data/poe2-craft-db.json') return Promise.resolve(Response.json({ schemaVersion: 1, bases: [], mods: [] }));
    if (url === '/data/poe2-kakao-stats-ko-current.json') return Promise.resolve(Response.json({ source: 'test', count: 0, pairs: [] }));
    return Promise.resolve(Response.json({ schemaVersion: 1, source: { gameVersion: '1.0.0.1' }, bases: [], pools: {}, mods: [] }));
  });
  vi.stubGlobal('fetch', fetch);
  const { loadCraftDb } = await import('../src/services/pob2DataLoader');
  expect(fetch).not.toHaveBeenCalled();
  await expect(loadCraftDb()).rejects.toThrow('503');
  await Promise.all([loadCraftDb(), loadCraftDb()]);
  expect(fetch).toHaveBeenCalledTimes(6);
  expect(fetch.mock.calls.filter(([url]) => url === '/data/poe2-craft-db.json')).toHaveLength(2);
  expect(fetch.mock.calls.filter(([url]) => url === '/data/poe2-release-craft-db.json')).toHaveLength(2);
  expect(fetch.mock.calls.filter(([url]) => url === '/data/poe2-kakao-stats-ko-current.json')).toHaveLength(2);
});
