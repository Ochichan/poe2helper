import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import bloodforgedSuffixes from '../src/data/bloodforgedSuffixes.json';
import releaseCatalog from '../src/data/poe2ReleaseCatalog.json';
import { BUILD_REFORGE_PRESETS } from '../src/data/reforgeData';
import { craftCatalog } from '../src/engine/craftCatalog';
import { eligibleCraftMods, runCraftSimulation, createCraftItem } from '../src/engine/craftSimEngine';
import { parsePoe2ItemText } from '../src/engine/itemParser';
import {
  BLOODFORGED_CANDIDATE_COUNT,
  BLOODFORGED_SOURCE_VERSION,
  evaluateReforge,
  resolveForgemarkMaterial,
} from '../src/engine/reforgeEngine';
import { mergeReleaseCraftDb } from '../src/services/pob2DataLoader';
import type { BloodvialId, ParsedItem } from '../src/types/poe2';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const legacyDb = read('public/data/poe2-craft-db.json');
const releaseDb = mergeReleaseCraftDb(legacyDb, read('public/data/poe2-release-craft-db.json'));
const preset = BUILD_REFORGE_PRESETS[0];

const pastedClassByDataClass: Record<string, string> = {
  Amulet: 'Amulets',
  Belt: 'Belts',
  'Body Armour': 'Body Armours',
  Boots: 'Boots',
  Bow: 'Bows',
  Buckler: 'Bucklers',
  Claw: 'Claws',
  CrestShield: 'Crest Shields',
  Crossbow: 'Crossbows',
  Dagger: 'Daggers',
  Flail: 'Flails',
  Focus: 'Foci',
  Gloves: 'Gloves',
  Helmet: 'Helmets',
  Jewel: 'Jewels',
  'One Hand Axe': 'One Hand Axes',
  'One Hand Mace': 'One Hand Maces',
  'One Hand Sword': 'One Hand Swords',
  Quiver: 'Quivers',
  Ring: 'Rings',
  Sceptre: 'Sceptres',
  Spear: 'Spears',
  Staff: 'Staves',
  Talisman: 'Talismans',
  Targe: 'Targes',
  TowerShield: 'Tower Shields',
  TrapTool: 'Trap Tools',
  'Two Hand Axe': 'Two Hand Axes',
  'Two Hand Mace': 'Two Hand Maces',
  'Two Hand Sword': 'Two Hand Swords',
  Wand: 'Wands',
  Warstaff: 'Quarterstaves',
};

const koreanClassByDataClass: Record<string, string> = {
  Amulet: '목걸이', Belt: '허리띠', 'Body Armour': '갑옷', Boots: '장화', Bow: '활',
  Buckler: '방패', Claw: '클로', CrestShield: '방패', Crossbow: '석궁', Dagger: '단검',
  Flail: '도리깨', Focus: '집중구', Gloves: '장갑', Helmet: '투구', Jewel: '주얼',
  'One Hand Axe': '한손 도끼', 'One Hand Mace': '한손 철퇴', 'One Hand Sword': '한손 검',
  Quiver: '화살통', Ring: '반지', Sceptre: '셉터', Spear: '창', Staff: '지팡이',
  Talisman: '부적', Targe: '방패', TowerShield: '방패', TrapTool: '덫 도구',
  'Two Hand Axe': '양손 도끼', 'Two Hand Mace': '양손 철퇴', 'Two Hand Sword': '양손 검',
  Wand: '마법봉', Warstaff: '육척봉',
};

function rareItem(itemClass: string, baseType: string, ilvl = 82): ParsedItem {
  return parsePoe2ItemText([
    `Item Class: ${itemClass}`,
    'Rarity: Rare',
    'Verified Hotfix Item',
    baseType,
    '--------',
    `Item Level: ${ilvl}`,
    '--------',
    '+35% to Fire Resistance',
  ].join('\n'), preset)!;
}

function candidates(item: ParsedItem, vial: BloodvialId): string[] {
  const suffix = item.mods.find(mod => mod.kind === 'explicit' && mod.slot === 'suffix')!;
  return evaluateReforge(item, suffix.id, preset, vial).candidates.map(candidate => candidate.mod.id);
}

describe('1.0.1.2.2 craft and reforge consumers', () => {
  it('makes every launch unique searchable by its client Korean name and retains previous search names', () => {
    const entries = craftCatalog(releaseDb, null).filter(entry => entry.kind === 'unique');
    const byEnglish = new Map(entries.map(entry => [entry.nameEn, entry]));
    const missing = releaseCatalog.uniques.filter(unique => {
      const entry = byEnglish.get(unique.nameEn);
      return !entry?.nameKo || !entry.keywords.includes(entry.nameKo.toLowerCase());
    });
    expect(missing).toEqual([]);
    expect(byEnglish.get("Seske's Spoon")).toMatchObject({ id: "dagger/Seske's Spoon/Crone Knife", nameKo: '세스케의 숟가락' });
    expect(byEnglish.get('Greentusk')?.nameKo).toBe('초록엄니');
    expect(byEnglish.get('Agnar')?.nameKo).toBe('아그나');
    expect(byEnglish.get('The Everlasting Gaze')).toMatchObject({
      nameKo: '영원한 응시', keywords: expect.stringContaining('영원한 시선'),
    });
  });

  it('labels current equipment and Bloodforged sources without relabelling the pinned 1.0.0.1 catalog', () => {
    const catalog = craftCatalog(releaseDb, null);
    expect(releaseDb.releaseSource?.gameVersion).toBe('1.0.1.2.2');
    expect(releaseDb.bases.every(base => base.dataVersion === '1.0.1.2.2')).toBe(true);
    expect(BLOODFORGED_SOURCE_VERSION).toBe('1.0.1.2.2');
    expect(BLOODFORGED_CANDIDATE_COUNT).toBe(74);
    expect(catalog.find(entry => entry.id === 'ConquerorsBowAttacksRepeat1')?.detail).toContain('1.0.1.2.2');
    expect(catalog.find(entry => entry.id === 'Metadata/Items/Weapons/OneHandWeapons/Daggers/EtherealBlade1')?.detail)
      .toContain('1.0.0.1 출시 카탈로그 전용');

    const base = releaseDb.bases.find(row => row.nameEn === 'Crude Bow')!;
    expect(base.probabilityModel).toBe('pob2-level-model');
    expect(base.calculatorSupported).toBe(true);
    const unavailableDb = {
      ...releaseDb,
      bases: releaseDb.bases.map(row => row.id === base.id ? { ...row, probabilityModel: 'unavailable' as const, calculatorSupported: false } : row),
    };
    expect(() => runCraftSimulation(unavailableDb, {
      item: createCraftItem(base.id, 82),
      steps: [{ action: 'transmute' }],
      targetModIds: [eligibleCraftMods(unavailableDb, base.id, 82)[0].id],
      trials: 1000,
      seed: 1,
    })).toThrow('버전 1.0.1.2.2 데이터는 후보 자격만');
  });

  it('exposes each new level-65 candidate only on the verified weapon tags', () => {
    const bow = rareItem('Bows', 'Advanced Dualstring Bow');
    const crossbow = rareItem('Crossbows', 'Advanced Bombard Crossbow');
    const trap = rareItem('Trap Tools', 'Advanced Tripwire Trap');

    const bowEvaluation = evaluateReforge(
      bow,
      bow.mods.find(mod => mod.kind === 'explicit' && mod.slot === 'suffix')!.id,
      preset,
      'komaki',
    );
    expect(bowEvaluation.targetSlot).toBe('suffix');
    expect(bowEvaluation.candidates.map(candidate => candidate.mod.id)).toContain('ConquerorsBowAttacksRepeat1');
    expect(candidates(crossbow, 'komaki')).toContain('ConquerorsCrossbowMergingProjectiles1');
    expect(candidates(trap, 'komaki')).toEqual(expect.arrayContaining([
      'ConquerorsTrapExtractAdditionalImpale1',
      'ConquerorsQuarterstaffFreezeConsumption1',
    ]));
    expect(candidates(bow, 'komaki')).not.toContain('ConquerorsCrossbowMergingProjectiles1');
    expect(candidates(bow, 'komaki')).not.toContain('ConquerorsTrapExtractAdditionalImpale1');
    expect(candidates(rareItem('Bows', 'Advanced Dualstring Bow', 64), 'komaki')).toEqual([]);
  });

  it('uses the updated bow poison wording and never treats a zero default weight as generic eligibility', () => {
    const poison = bloodforgedSuffixes.rows.find(row => row.id === 'ConquerorsBowPoisonOnHit1');
    expect(poison).toMatchObject({
      text: 'Always Poison on Hit with [Attack|Attacks]',
      groups: ['ChanceToPoisonWithAttacks'],
      spawnWeights: [{ tag: 'bow', weight: 1 }, { tag: 'default', weight: 0 }],
    });
    expect(candidates(rareItem('Bows', 'Advanced Dualstring Bow'), 'komaki')).toContain('ConquerorsBowPoisonOnHit1');

    const ailmentIds = [
      'FreezeDamageIncrease1', 'FreezeDamageIncrease2', 'FreezeDamageIncrease3',
      'IgniteChanceIncrease1', 'IgniteChanceIncrease2', 'IgniteChanceIncrease3',
      'ShockChanceIncrease1', 'ShockChanceIncrease2', 'ShockChanceIncrease3',
    ];
    const bow = releaseDb.bases.find(base => base.nameEn === 'Crude Bow')!;
    const wand = releaseDb.bases.find(base => base.nameEn === 'Attuned Wand')!;
    const bowPool = new Set(eligibleCraftMods(releaseDb, bow.id, 100).map(mod => mod.id));
    const wandPool = new Set(eligibleCraftMods(releaseDb, wand.id, 100).map(mod => mod.id));
    expect(ailmentIds.every(id => !bowPool.has(id))).toBe(true);
    expect(ailmentIds.every(id => wandPool.has(id))).toBe(true);
  });

  it('distinguishes base Forgemark currency targets from narrower Bloodvial targets', () => {
    expect(resolveForgemarkMaterial('quiver')).toBe('crimson_iron');
    expect(resolveForgemarkMaterial('belt')).toBe('scarlet_hide');

    const quiver = rareItem('Quivers', 'Advanced Serrated Quiver', 64);
    const belt = rareItem('Belts', 'Advanced Utility Belt', 64);
    const sceptre = rareItem('Sceptres', 'Rattling Sceptre', 64);
    const quiverSuffix = quiver.mods.find(mod => mod.kind === 'explicit' && mod.slot === 'suffix')!;
    const beltSuffix = belt.mods.find(mod => mod.kind === 'explicit' && mod.slot === 'suffix')!;
    expect(evaluateReforge(quiver, quiverSuffix.id, preset, 'none')).toMatchObject({
      eligible: true,
      materialNameEn: 'Crimson Iron',
    });
    expect(evaluateReforge(quiver, quiverSuffix.id, preset, 'komaki')).toMatchObject({
      eligible: false,
      materialNameEn: 'Bloodvial of Komaki',
      candidates: [],
    });
    expect(evaluateReforge(belt, beltSuffix.id, preset, 'none')).toMatchObject({
      eligible: true,
      materialNameEn: 'Scarlet Hide',
    });
    expect(evaluateReforge(belt, beltSuffix.id, preset, 'eldra')).toMatchObject({
      eligible: false,
      materialNameEn: 'Bloodvial of Eldra',
      candidates: [],
    });
    expect(evaluateReforge(sceptre, null, preset, 'none')).toMatchObject({ eligible: true });
    // Patch 1.0.1 (1.0.1.2.2) enabled Bloodvial of Komaki suffixes on Sceptres (ilvl 65+).
    for (const item of [rareItem('Sceptres', 'Rattling Sceptre', 65), rareItem('셉터', '덜컹대는 셉터', 65)]) {
      const res = evaluateReforge(item, null, preset, 'komaki');
      expect(res).toMatchObject({ eligible: true, eligibilityKnown: true, probabilityKnown: false });
      expect(res.candidates.map(c => c.mod.id)).toEqual(expect.arrayContaining([
        'ConquerorsSceptreAlliesGainRage1',
        'ConquerorsSceptrePuppetMasterEffect1',
      ]));
    }
    expect(evaluateReforge(sceptre, null, preset, 'komaki')).toMatchObject({
      eligible: false, eligibilityKnown: true,
    });
    expect(evaluateReforge(rareItem('Jewels', 'Emerald', 64), null, preset, 'none')).toMatchObject({
      eligible: false,
      candidates: [],
    });
  });

  it('enforces the verified item-level boundaries and requires a pasted explicit affix', () => {
    expect(evaluateReforge(rareItem('Bows', 'Advanced Dualstring Bow', 64), null, preset, 'none').eligible).toBe(true);
    expect(evaluateReforge(rareItem('Bows', 'Advanced Dualstring Bow', 65), null, preset, 'none').eligible).toBe(false);
    expect(evaluateReforge(rareItem('Bows', 'Advanced Dualstring Bow', 64), null, preset, 'komaki').eligible).toBe(false);
    expect(evaluateReforge(rareItem('Bows', 'Advanced Dualstring Bow', 65), null, preset, 'komaki').eligible).toBe(true);

    for (const itemLevelLine of ['', 'Item Level: unknown']) {
      const item = parsePoe2ItemText([
        'Item Class: Bows', 'Rarity: Rare', 'Unverified Level', 'Advanced Dualstring Bow', '--------',
        itemLevelLine, '--------', '+35% to Fire Resistance',
      ].filter(Boolean).join('\n'), preset)!;
      expect(item.itemLevelKnown).toBe(false);
      expect(evaluateReforge(item, null, preset, 'none')).toMatchObject({ eligible: false, candidates: [] });
    }

    const noAffix = parsePoe2ItemText([
      'Item Class: Bows', 'Rarity: Rare', 'No Affix', 'Advanced Dualstring Bow', '--------',
      'Item Level: 64',
    ].join('\n'), preset)!;
    expect(evaluateReforge(noAffix, null, preset, 'none')).toMatchObject({ eligible: false, candidates: [] });
  });

  it('honours ordered hand tags and resolves shield, focus, and hybrid armour tags from the base', () => {
    const vampiricSandDisks = 'ConquerorsSwordVampiricSandDisks1';
    expect(candidates(rareItem('One Hand Swords', 'Broadsword'), 'komaki')).not.toContain(vampiricSandDisks);
    expect(candidates(rareItem('Two Hand Swords', 'Ancestral Sword'), 'komaki')).toContain(vampiricSandDisks);
    expect(candidates(rareItem('Swords', 'Unverified Sword'), 'komaki')).not.toContain(vampiricSandDisks);
    expect(candidates(rareItem('Swords', 'Energy Blade'), 'komaki')).not.toContain(vampiricSandDisks);
    expect(candidates(rareItem('Two Hand Swords', 'Gothic Sword'), 'komaki')).not.toContain(vampiricSandDisks);
    expect(candidates(rareItem('Bows', 'Bastard Sword'), 'komaki')).not.toContain(vampiricSandDisks);

    expect(candidates(rareItem('Targes', 'Aureate Targe'), 'eldra')).not.toContain(
      'ConquerorsBodyArmourDexAppliesToEle1',
    );
    expect(candidates(rareItem('Targes', 'Aureate Targe'), 'eldra')).toEqual(expect.arrayContaining([
      'ConquerorsShieldFociAdditionalTotem1',
      'ConquerorsShieldMaxBlock1',
    ]));
    expect(candidates(rareItem('Foci', 'Antler Focus'), 'eldra')).not.toContain(
      'ConquerorsBodyArmourManaRecoupFromEle1',
    );
    expect(candidates(rareItem('Foci', 'Antler Focus'), 'eldra')).toEqual(expect.arrayContaining([
      'ConquerorsShieldFociAdditionalTotem1',
      'ConquerorsShieldFociCooldownRecovery1',
      'ConquerorsShieldFociReducedCritDamageTaken1',
    ]));
    expect(candidates(rareItem('Body Armours', 'Grand Regalia'), 'eldra')).toEqual(expect.arrayContaining([
      'ConquerorsBodyArmourAvoidArmourBreak1',
      'ConquerorsBodyArmourDexAppliesToEle1',
      'ConquerorsBodyArmourManaRecoupFromEle1',
    ]));
  });

  it('matches all 1,881 shipped bases in English and Korean with exact faction-pair totals', () => {
    expect(releaseDb.bases).toHaveLength(1881);
    const totals: Record<Exclude<BloodvialId, 'none'>, number> = {
      komaki: 0,
      eldra: 0,
      rithva: 0,
      sevira: 0,
    };
    let koreanMatches = 0;
    const factionTags = {
      komaki: 'conquerors_karui_mod', eldra: 'conquerors_ezomyte_mod',
      rithva: 'conquerors_maraketh_mod', sevira: 'conquerors_vampire_mod',
    };

    for (const base of releaseDb.bases) {
      if (!base.itemClass || !base.nameKo) throw new Error(`Missing verified bilingual base identity: ${base.id}`);
      const pastedClass = pastedClassByDataClass[base.itemClass] ?? base.itemClass;
      const englishItem = rareItem(pastedClass, base.nameEn, 65);
      const koreanItem = rareItem(koreanClassByDataClass[base.itemClass] ?? pastedClass, base.nameKo, 65);
      for (const vial of ['komaki', 'eldra', 'rithva', 'sevira'] as const) {
        const englishCandidates = candidates(englishItem, vial);
        const expected = bloodforgedSuffixes.rows.filter(row =>
          row.factionTags.includes(factionTags[vial])
          && (row.spawnWeights.find(weight => base.tags.includes(weight.tag))?.weight ?? 0) > 0,
        ).map(row => row.id).sort();
        expect([...englishCandidates].sort(), `${base.id} / ${vial}`).toEqual(expected);
        expect(candidates(koreanItem, vial), `${base.id} ${base.nameKo} / ${vial}`).toEqual(englishCandidates);
        totals[vial] += englishCandidates.length;
      }
      koreanMatches += 1;
    }

    expect(koreanMatches).toBe(1881);
    expect(totals).toEqual({ komaki: 1741, eldra: 5269, rithva: 308, sevira: 300 });
  });
});
