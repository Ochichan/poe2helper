import { buildPobItemText } from '../src/engine/pobItemText';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { importOfficialCharacterJson } from '../src/engine/officialCharacterImport';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import { selectedSpellIntrinsic, spellIntrinsicForReport } from '../src/engine/spellIntrinsics';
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

  it('reads Korean gem properties and linked quality labels for both active and support gems', async () => {
    const fixture = releaseFixture();
    const gem = fixture.character.skills[0];
    gem.properties = [
      { name: '레벨', values: [['18', 0]] },
      { name: '[Quality|퀄리티]', values: [['+7%', 1]] },
    ];
    gem.socketedItems[0].properties = [
      { name: '레벨', values: [['2', 0]] },
      { name: '[Quality]', values: [['+4%', 1]] },
    ];
    const { state } = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(state.skills[0]).toMatchObject({ gemLevel: 18, quality: 7, supportLevels: [2], supportQualities: [4] });
  });

  it('keeps base and corruption levels separate from equipment bonuses for both gems', async () => {
    const fixture = releaseFixture();
    const gem = fixture.character.skills[0];
    gem.corrupted = true;
    gem.properties = [
      { name: 'Level', values: [['22', 1]] },
      { name: '', values: [['20 Levels from Gem (Max)', 0]] },
      { name: '', values: [['+1 Level from Corruption', 1]] },
      { name: '', values: [['+1 Level from Item', 1]] },
    ];
    const support = gem.socketedItems[0];
    support.corrupted = true;
    support.properties = [
      { name: '레벨', values: [['1', 0]] },
      { name: '', values: [['2 레벨 (젬)', 0]] },
      { name: '', values: [['타락으로 인한 레벨 -1', 1]] },
    ];
    const { state, warnings } = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(state.skills[0]).toMatchObject({ gemLevel: 20, corruptLevel: 1, supportLevels: [2], supportCorruptLevels: [-1] });
    expect(warnings.join(' ')).not.toContain('타락 레벨');
    support.properties.pop();
    const unknown = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(unknown.warnings.join(' ')).toContain('타락');
    expect(unknown.state.skills[0].supportCorruptLevels).toBeUndefined();
    gem.properties.splice(1, 1);
    const displayed = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(displayed.state.skills[0].gemLevel).toBe(22);
    expect(displayed.state.skills[0].corruptLevel).toBeUndefined();
  });

  it.each([['Level', '1 + 2'], ['Level', '12%'], ['Quality', 'unknown']])('rejects malformed %s value %s', async (name, value) => {
    const fixture = releaseFixture();
    fixture.character.skills[0].properties.find((row: { name: string }) => row.name === name).values = [[value, 0]];
    await expect(importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle)).rejects.toThrow(name);
  });

  it('retains valid groups, equipment, socket capacity and aligned support metadata when levels are absent', async () => {
    const fixture = releaseFixture();
    fixture.character.passives = { hashes: [] };
    const gem = fixture.character.skills[0];
    const support = gem.socketedItems[0];
    gem.socketedItems.unshift({ typeLine: 'Rapid Casting I', properties: [] });
    support.properties.push({ name: 'Quality', values: [['+31%', 0]] });
    fixture.character.skills.unshift({ typeLine: 'Arc' });
    const { state, limitations } = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(state.skills).toHaveLength(1);
    expect(state.skills[0]).toMatchObject({
      id: state.activeSkillSetupId, activeSkillId: 'CyclonePlayer', linkSockets: 3,
      supportIds: ['SupportBrutalityPlayer'], supportLevels: [2], supportQualities: [31],
    });
    expect(state.gear.weapon.baseType).toBe('Gothic Sword');
    expect(limitations.join(' ')).toMatch(/Arc.*레벨/);
    expect(limitations.join(' ')).toMatch(/Rapid Casting I.*레벨/);
    expect(state.formatDiagnostics?.verificationBlockedReasons?.join(' ')).toContain('레벨');
    expect(isCompleteBuildState(state)).toBe(true);
  });

  it('recovers base level and corruption from detailed rows without the displayed level', async () => {
    const fixture = releaseFixture();
    const gem = fixture.character.skills[0];
    gem.properties = [
      { name: '', values: [['20 레벨 (젬, 최대)', 0]] },
      { name: '', values: [['타락으로 인한 레벨 +1', 1]] },
      { name: 'Quality', values: [['40%', 0]] },
    ];
    gem.socketedItems[0].properties = [{ name: '', values: [['2 Levels from Gem', 0]] }];
    const { state } = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(state.skills[0]).toMatchObject({ gemLevel: 20, corruptLevel: 1, quality: 40, supportLevels: [2] });
  });

  it('rejects a character with no usable level and rejects corrupted property rows', async () => {
    const fixture = releaseFixture();
    const gem = fixture.character.skills[0];
    delete gem.properties;
    await expect(importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle)).rejects.toThrow('레벨');
    gem.properties = [{ name: 'Level', values: [['20', 0]] }];
    const support = gem.socketedItems[0];
    for (const properties of ['bad', [null], [{ name: 'Level', values: [] }], [{ name: 'Quality', values: [['41%', 0]] }]]) {
      support.properties = properties;
      await expect(importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle)).rejects.toThrow(/properties|Level|Quality/);
    }
  });

  it('imports skills and gear when the optional passive payload is absent and records the gap', async () => {
    const fixture = releaseFixture();
    delete fixture.character.passives;
    const result = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(result.state.skills[0].activeSkillId).toBe('CyclonePlayer');
    expect(result.state.gear.weapon.baseType).toBe('Gothic Sword');
    expect(result.state.allocatedNodeIds).toEqual([]);
    expect(result.limitations.join(' ')).toContain('passives');
    expect(result.state.formatDiagnostics?.verificationBlockedReasons?.join(' ')).toContain('passives');
    fixture.character.passives = { hashes: [] };
    const empty = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(empty.state.formatDiagnostics).toBeUndefined();
    fixture.character.passives = {};
    await expect(importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle)).rejects.toThrow('passives.hashes');
  });

  it('preserves available support sockets even when only one is occupied', async () => {
    const fixture = releaseFixture();
    fixture.character.skills[0].gemSockets = ['W', 'W', 'W', 'W'];
    const { state } = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(state.skills[0]).toMatchObject({ linkSockets: 5, supportIds: ['SupportBrutalityPlayer'] });
    delete fixture.character.skills[0].gemSockets;
    fixture.character.skills[0].sockets = [{ type: 'gem' }, { type: 'gem' }, { type: 'gem' }, { type: 'rune' }];
    const typed = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(typed.state.skills[0].linkSockets).toBe(4);
  });

  it.each([[1, 21, 59], [-1, 19, 53]])('applies the imported corruption modifier %i once to the local report', async (delta, expectedLevel, coefficient) => {
    const fixture = releaseFixture();
    fixture.character.passives = { hashes: [] };
    fixture.character.equipment = [];
    const gem = fixture.character.skills[0];
    gem.socketedItems = [];
    gem.properties = [
      { name: 'Level', values: [[String(expectedLevel), 1]] },
      { name: '', values: [['20 Levels from Gem (Max)', 0]] },
      { name: '', values: [[String(delta) + ' Level from Corruption', 1]] },
    ];
    const readReport = async () => {
      const { state } = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
      return { state, report: calculatePob2Build(releaseBundle.tree, releaseBundle.gems, releaseBundle.socketables, state) };
    };
    const attack = await readReport();
    expect(attack.state.skills[0].gemLevel).toBe(20);
    expect(attack.report.effectiveGemLevel).toBe(expectedLevel);
    expect(attack.report.calculation.verifiedBaseMultiplierPct).toBe(coefficient);
    gem.baseTypeId = releaseBundle.gems.guideGemIds?.ArcPlayer;
    const spell = await readReport();
    expect(selectedSpellIntrinsic(spell.state, spell.report.calculation.gameVersion)?.level).toBe(expectedLevel);
    expect(spellIntrinsicForReport(spell.report)?.level).toBe(expectedLevel);
  });

  it.each(['Normal', 'Magic', 'Rare', 'Unique'])('reads %s equipment rarity without a legacy frame number', async rarity => {
    const fixture = releaseFixture();
    const weapon = fixture.character.equipment[0];
    delete weapon.frameType;
    weapon.rarity = rarity;
    weapon.frameTypeId = rarity;
    const result = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(result.state.gear.weapon.rarity).toBe(rarity.toLowerCase());
    expect(buildPobItemText(result.state.gear.weapon)).toContain('Rarity: ' + rarity.toUpperCase());
  });

  it('uses frameTypeId when rarity is omitted and preserves linked equipment quality', async () => {
    const fixture = releaseFixture();
    const weapon = fixture.character.equipment[0];
    delete weapon.frameType;
    weapon.frameTypeId = 'Unique';
    weapon.properties.push({ name: '[Quality|퀄리티]', values: [['+13%', 1]] });
    const { state } = await importOfficialCharacterJson(JSON.stringify(fixture), releaseBundle);
    expect(state.gear.weapon.rarity).toBe('unique');
    expect(buildPobItemText(state.gear.weapon)).toMatch(/Quality: \+?13/u);
  });
});
