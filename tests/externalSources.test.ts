import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { campaignFactsForZone, localizedExit } from '../src/data/campaignFacts';
import metadata from '../src/data/officialGemIds.json';
import recommendations from '../src/data/recommendedSupports.json';
import releaseRecommendations from '../src/data/guideSupports10.json';
import { craftCatalog, craftTradeUrl, searchCraftCatalog } from '../src/engine/craftCatalog';
import { applyCraftStep, createCraftItem, eligibleCraftMods, type CraftAction } from '../src/engine/craftSimEngine';
import { recommendedGuideSupports } from '../src/engine/guideRecommendations';
import type { CraftDb } from '../src/types/craftDb';
import type { Pob2GemsData } from '../src/types/pob2';

const db: CraftDb = JSON.parse(readFileSync('public/data/poe2-craft-db.json', 'utf8'));
const gems: Pob2GemsData = JSON.parse(readFileSync('public/data/poe2-gems.json', 'utf8'));
const base = (name: string) => db.bases.find(b => b.nameEn === name)!;

describe('pinned campaign and gem data in the player guide', () => {
  it('shows the documented Clearfell reward and entrances only for an exact authored zone', () => {
    const zone = { kind: 'verified', act: 1, zoneEn: 'Clearfell' } as const;
    expect(campaignFactsForZone(zone)).toMatchObject({ id: 'G1_2', level: 2, waypoint: true,
      exits: ['Clearfell Encampment', 'Mud Burrow', 'The Grelwood'],
      bosses: ['Metadata/Monsters/Hags/UrchinHagBoss'], rewards: [{ name: 'Beira', choices: ['+10% to Cold Resistance'] }] });
    expect(localizedExit('Clearfell', 1)).toBe('클리어펠');
    expect(campaignFactsForZone({ ...zone, kind: 'custom' })).toBeNull();
    expect(campaignFactsForZone({ ...zone, act: 6, zoneEn: 'Scorched Farmlands' })).toBeNull();
    expect(campaignFactsForZone({ ...zone, zoneEn: 'Clearfell Annex' })).toBeNull();
  });

  it('keeps the normal Spark recommendations distinct from authored support links and item-granted Spark', () => {
    expect(metadata.SparkPlayer).toBe('Metadata/Items/Gems/SkillGemSpark');
    const links = Object.freeze([recommendations.SparkPlayer[0]]);
    const all = recommendedGuideSupports('SparkPlayer', [], gems);
    expect(all).toHaveLength(15);
    expect(recommendedGuideSupports('SparkPlayer', links, gems)).toEqual(all.slice(1));
    expect(recommendedGuideSupports('SparkPlayer', recommendations.SparkPlayer.slice(0, 5), gems)).toEqual([]);
    expect(recommendedGuideSupports('unmapped', [], gems)).toEqual([]);
    expect(links).toHaveLength(1);
  });

  it('resolves 1.0 hints by the guide item, isolating linked gems, ambiguous triggers and older versions', () => {
    const release: Pob2GemsData = JSON.parse(readFileSync('public/data/pob2/1_0/poe2-gems.json', 'utf8'));
    const supportIds = new Set(release.supportGems.map(gem => gem.id));
    expect(Object.keys(releaseRecommendations)).toHaveLength(585);
    expect(recommendedGuideSupports('WindBladeAttackPlayer', [], release)).toEqual([]);
    expect(Object.values(releaseRecommendations).flat()).not.toContain('SupportSurpriseAttackPlayer');
    expect(Object.values(releaseRecommendations).flat().every(id => supportIds.has(id))).toBe(true);
    const hints = recommendedGuideSupports('CyclonePlayer', [], release);
    expect(hints).toHaveLength(15);
    expect(hints.slice(0, 3)).toEqual(['포악함 I', '범위 확대 I', '칼날 분출']);
    expect(recommendedGuideSupports('CyclonePlayer', ['SupportBrutalityPlayer'], release)).toEqual(hints.slice(1));
    expect(recommendedGuideSupports('CyclonePlayer', [], gems)).toEqual([]);
    expect(recommendedGuideSupports('BladeVortexPlayer', [], release)).toHaveLength(14);
    expect(recommendedGuideSupports('SparkPlayer', [], { ...release, guideGemIds: {} })).toEqual([]);
    expect(releaseRecommendations['Metadata/Items/Gem/SkillGemCyclone']).not.toContain('TriggeredBladePillarOnHitPlayer');
  });
});

describe('read-only launch references', () => {
  it('searches coin ranges and area objectives without adding craftable mods or unused bosses', () => {
    const catalog = craftCatalog(db, null);
    expect(searchCraftCatalog(catalog, '', 'coin')).toHaveLength(329);
    const coin = searchCraftCatalog(catalog, '일반 방어도 접두', 'coin')[0];
    expect(coin.nameEn).toContain('(10-16)% increased Global Armour');
    expect(db.mods.some(mod => mod.id === coin.id)).toBe(false);
    const areas = searchCraftCatalog(catalog, '', 'area');
    expect(areas.filter(row => !row.id.startsWith('campaign:'))).toHaveLength(217);
    expect(areas.filter(row => row.id.startsWith('campaign:'))).toHaveLength(94);
    expect(searchCraftCatalog(catalog, 'Chetza 신호기', 'area')).toContainEqual(expect.objectContaining({
      id: 'MapLostTowers', nameEn: 'Lost Towers', detail: expect.stringContaining('선대의 신호기 활성화'),
    }));
    expect(searchCraftCatalog(catalog, 'DNT', 'area')).toEqual([]);
  });
});

describe('special crafting bases', () => {
  const special = db.specialMods!;
  it('keeps the upstream tag metadata on each distinct Grand Spectrum jewel variant', () => {
    const variants = db.uniques.filter(u => u.nameEn === 'Grand Spectrum');
    expect(variants.find(u => u.baseName === 'Ruby')?.rawText).toContain('{tags:resource,life}2% increased Maximum Life');
    expect(variants.find(u => u.baseName === 'Sapphire')?.rawText).toContain('{variant:2}{tags:cold_resistance,elemental_resistance,fire_resistance,lightning_resistance,elemental,fire,cold,lightning,resistance}+6%');
  });

  it('keeps source IDs unique and searches the verified modifier family', () => {
    const ids = [...db.mods, ...special].map(m => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [slot, n] of Object.entries({ Jewel: 398, Flask: 78, Charm: 51, Waystone: 108 })) {
      expect(special.filter(m => m.slot === slot)).toHaveLength(n);
    }
    const hits = searchCraftCatalog(craftCatalog(db, null), '경로석', 'special');
    expect(hits).toHaveLength(108);
    const ko = new URL(craftTradeUrl('Standard', base('Waystone (Tier 1)'), [], true));
    expect(JSON.parse(ko.searchParams.get('q')!).query).toMatchObject({ type: '경로석 (1등급)',
      filters: { type_filters: { filters: { category: { option: 'map.waystone' } } } } });
  });

  it.each([
    ['Ruby', 4], ['Lesser Life Flask', 2], ['Thawing Charm', 2], ['Waystone (Tier 1)', 6],
  ] as const)('rolls only eligible %s affixes and stops at its own limit', (name, limit) => {
    const b = base(name);
    const legal = new Set(eligibleCraftMods(db, b.id, 82).map(m => m.id));
    let item = createCraftItem(b.id, 82);
    const steps: CraftAction[] = ['transmute', 'augment', 'regal', 'exalt', 'exalt', 'exalt'];
    for (const action of steps.slice(0, limit)) {
      const next = applyCraftStep(db, item, { action }, 123);
      if (!next.ok) throw new Error(next.error);
      item = next.item;
    }
    expect(item.mods).toHaveLength(limit);
    expect(item.mods.every(m => m.modId.startsWith(b.slot + '/') && legal.has(m.modId))).toBe(true);
    expect(item.rarity).toBe(limit === 2 ? 'Magic' : 'Rare');
    expect(applyCraftStep(db, item, { action: limit === 2 ? 'regal' : 'exalt' }, 1).ok).toBe(false);
    expect(applyCraftStep(db, createCraftItem(b.id, 82), { action: 'transmute', tier: 'perfect' }, 1).ok).toBe(false);
  });

  it('honours the actual waystone tier even for items at the same item level', () => {
    const usable = (name: string) => eligibleCraftMods(db, base(name).id, 82).map(m => m.id);
    expect(usable('Waystone (Tier 1)')).toContain('Waystone/MapMonsterDamageAsFire1');
    expect(usable('Waystone (Tier 16)')).not.toContain('Waystone/MapMonsterDamageAsFire1');
  });
});
