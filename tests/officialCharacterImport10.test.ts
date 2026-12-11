import { buildPobItemText } from '../src/engine/pobItemText';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { importOfficialCharacterJson } from '../src/engine/officialCharacterImport';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import { setPob2Transport } from '../src/services/pob2Bridge';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

const releaseData = (name: string) => JSON.parse(readFileSync(`public/data/pob2/1_0/poe2-${name}.json`, 'utf8'));
const releaseBundle: LoadedPob2Bundle = {
  tree: releaseData('tree'),
  gems: releaseData('gems'),
  socketables: releaseData('socketables'),
};
const baseFixture = JSON.parse(readFileSync('tests/fixtures/official-character/sorceress-stormweaver.json', 'utf8'));

function releaseFixture() {
  const fixture = structuredClone(baseFixture);
  fixture.character.name = 'LocalReleaseMaster';
  fixture.character.class = 'Master at Arms';
  fixture.character.level = 77;
  fixture.character.passives.hashes = [50042, 4, 0xffffffff];
  fixture.character.passives.specialisations = { set1: [16], set2: [30], set3: [37] };
  fixture.character.skills = [{
    ...fixture.character.skills[0],
    id: 'skill-cyclone',
    typeLine: 'Localized Cyclone Label',
    baseType: 'Localized Cyclone Label',
    baseTypeId: releaseBundle.gems.guideGemIds?.CyclonePlayer,
    properties: [
      { name: 'Level', values: [['18', 0]], displayMode: 0 },
      { name: 'Quality', values: [['7%', 0]], displayMode: 0 },
    ],
    socketedItems: [{
      ...fixture.character.skills[0].socketedItems[0],
      id: 'support-brutality',
      typeLine: 'Localized Brutality Label',
      baseType: 'Localized Brutality Label',
      baseTypeId: releaseBundle.gems.guideGemIds?.SupportBrutalityPlayer,
      properties: [{ name: 'Level', values: [['2', 0]], displayMode: 0 }],
    }],
  }];
  const weapon = {
    ...fixture.character.equipment[0],
    name: 'Verified Edge',
    typeLine: 'Gothic Sword',
    baseType: 'Gothic Sword',
    ilvl: 77,
    inventoryId: 'Weapon',
    frameType: 2,
    properties: [
      { name: 'Physical Damage', values: [['10-20', 0]], displayMode: 0 },
      { name: 'Attacks per Second', values: [['1.50', 0]], displayMode: 0 },
      { name: 'Critical Hit Chance', values: [['5.00%', 0]], displayMode: 0 },
    ],
    sockets: [{ group: 0, sColour: 'S' }],
    socketedItems: [{
      id: 'Metadata/Items/SoulCores/CarvedCunning',
      name: '',
      typeLine: 'Carved Cunning',
      baseType: 'Carved Cunning',
    }],
    implicitMods: [{ description: 'Adds 1 to 3 Physical Damage' }],
    explicitMods: [{ description: '+25 to Strength' }],
    runeMods: [{ description: '+100 to Strength' }],
  };
  fixture.character.equipment = [
    weapon,
    { ...weapon, id: 'set-two-weapon', name: 'Second Edge', inventoryId: 'Weapon2', sockets: [], socketedItems: [] },
    { ...weapon, id: 'set-three-weapon', name: 'Third Edge', inventoryId: 'Weapon3', sockets: [], socketedItems: [] },
  ];
  return fixture;
}

afterEach(() => setPob2Transport(null));

describe('official character import with the selected 1.0 release bundle', () => {
  it('imports locally without the 0.5 bridge and preserves modeled release fields', async () => {
    setPob2Transport(null);

    const result = await importOfficialCharacterJson(JSON.stringify(releaseFixture()), releaseBundle);

    expect(isCompleteBuildState(result.state)).toBe(true);
    expect(result.source).toEqual({ name: 'LocalReleaseMaster', className: 'Master at Arms', level: 77 });
    expect(result.state).toMatchObject({
      buildName: 'LocalReleaseMaster',
      patchMode: '1.0',
      treeVersion: '1_0',
      classId: 'Duelist',
      ascendancyId: 'Master at Arms',
      level: 77,
      allocatedNodeIds: ['50042', '4', String(0xffffffff)],
      weaponSetNodes: { set1: ['16'], set2: ['30'], set3: ['37'] },
    });
    expect(result.state.gear.weapon).toMatchObject({
      nameKo: 'Verified Edge',
      baseType: 'Gothic Sword',
      itemLevel: 77,
      physMin: 10,
      physMax: 20,
      attacksPerSec: 1.5,
      weaponCritPct: 5,
      maxSockets: 1,
      socketedIds: ['Metadata/Items/SoulCores/CarvedCunning'],
    });
    expect(result.state.gear.weapon.modLines).not.toContain('+100 to Strength');
    expect(result.state.weaponSet2?.weapon.nameKo).toBe('Second Edge');
    expect(result.state.weaponSet3?.weapon.nameKo).toBe('Third Edge');
    expect(result.state.skills).toContainEqual(expect.objectContaining({
      activeSkillId: 'CyclonePlayer',
      gemLevel: 18,
      quality: 7,
      supportIds: ['SupportBrutalityPlayer'],
      supportLevels: [2],
      linkSockets: 2,
    }));
    expect(result.state.formatDiagnostics).toMatchObject({
      source: 'official_character',
      unknownNodeIds: [String(0xffffffff)],
    });
    expect(result.limitations).toContainEqual(expect.stringContaining('전체 DPS'));
    expect(result.limitations).toContainEqual(expect.stringContaining('현재 트리에 없는 패시브 1개'));
    expect(result.limitations).toContainEqual(expect.stringContaining('runeMods'));
  });

  it('maps exact quest rewards and attribute overrides while reporting unsupported passive payloads', async () => {
    const fixture = releaseFixture();
    fixture.character.passives.hashes = [];
    fixture.character.passives.specialisations = { set1: [], set2: [], set3: [] };
    fixture.character.passives.quest_stats = [
      '+10 to [Fire Resistance|Fire Resistance]',
      '+20 to [Maximum Life|Maximum Life]',
      '+30 to [Spirit|Spirit]',
      '+1 to Future Reward',
    ];
    fixture.character.passives.skill_overrides = {
      722: { name: 'Dexterity' },
      4: { name: 'Future Attribute' },
    };
    fixture.character.passives.mastery_effects = { 722: 12345 };
    fixture.character.passives.jewel_data = { socket: { subgraph: {} } };

    const result = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);

    expect(result.state.allocatedNodeIds).toEqual([]);
    expect(result.state.weaponSetNodes).toBeUndefined();
    expect(result.state.attributeNodeChoices).toEqual({ 722: 'dex' });
    expect(result.state.config?.quest).toEqual({
      spirit: 30,
      life: 20,
      fireResPct: 10,
      coldResPct: 0,
      lightningResPct: 0,
    });
    expect(result.limitations).toEqual(expect.arrayContaining([
      expect.stringContaining('quest_stats 1개'),
      expect.stringContaining('skill_overrides 1개'),
      expect.stringContaining('mastery_effects 1개'),
      expect.stringContaining('jewel_data 1개'),
    ]));
  });

  it('preserves the named magic weapon, undecorated base, item level, properties and mods on export', async () => {
    const fixture = releaseFixture();
    const item = fixture.character.equipment[0];
    Object.assign(item, { frameType: 1, name: '', typeLine: 'Heavy Gothic Sword', baseType: 'Gothic Sword', ilvl: 77,
      sockets: [], socketedItems: [], runeMods: [], implicitMods: [], explicitMods: [{ description: '+25 to Strength' }] });
    item.properties.push({ name: 'Quality', values: [['+12%', 0]], displayMode: 0 });
    const result = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    const weapon = result.state.gear.weapon;
    expect(weapon).toMatchObject({ nameKo: 'Heavy Gothic Sword', baseType: 'Gothic Sword', itemLevel: 77,
      rarity: 'magic', physMin: 10, physMax: 20, attacksPerSec: 1.5, modLines: ['+25 to Strength'] });
    const exported = buildPobItemText(weapon);
    expect(exported).toContain('Rarity: MAGIC\nHeavy Gothic Sword\nItem Level: 77');
    expect(exported).toContain('Quality: 12');
  });

  it('selects the canonical granted effect instead of an additional effect sharing the official gem id', async () => {
    const fixture = releaseFixture();
    fixture.character.skills = [{
      ...fixture.character.skills[0],
      id: 'skill-arcane-parry',
      typeLine: 'Arcane Parry',
      baseType: 'Arcane Parry',
      baseTypeId: 'Metadata/Items/Gem/SkillGemArcaneParry',
      socketedItems: [],
    }];

    const result = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(result.state.skills[0].activeSkillId).toBe('ArcaneParryPlayer');
    expect(result.state.skills[0].activeSkillId).not.toBe('ArcaneParryExplosionPlayer');
  });

  it('omits a name-only ambiguous gem without guessing while retaining other mapped groups', async () => {
    const fixture = releaseFixture();
    fixture.character.skills.push({
      ...fixture.character.skills[0],
      id: 'ambiguous-spark',
      typeLine: 'Spark',
      baseType: 'Spark',
      baseTypeId: undefined,
      socketedItems: [],
    });

    const result = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(result.state.skills.map((skill) => skill.activeSkillId)).toEqual(['CyclonePlayer']);
    expect(result.limitations).toContainEqual(expect.stringContaining("스킬 'Spark'은 1.0 젬 카탈로그에 하나로 매핑되지 않아 제외했습니다"));
  });

  it('rejects a release response when none of its skills can be mapped', async () => {
    const fixture = releaseFixture();
    fixture.character.skills = [{ ...fixture.character.skills[0], baseTypeId: undefined, baseType: 'Future Unknown Skill', typeLine: 'Future Unknown Skill' }];

    await expect(importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle)).rejects.toThrow('매핑할 수 있는 활성 스킬');
  });

  it('rejects malformed nested official item arrays instead of partially guessing', async () => {
    const fixture = releaseFixture();
    fixture.character.skills[0].socketedItems = ['not-an-item'];

    await expect(importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle)).rejects.toThrow('socketedItems');
  });
});
