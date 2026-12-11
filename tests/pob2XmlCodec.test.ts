import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import { createGearSlotFromPastedItem } from '../src/data/poe2ItemCatalog';
import { createAppStartupPob2State, createInitialPob2State } from '../src/data/pob2Defaults';
import { BUILD_ITEM_TEXT_MAX_CHARS, isCompleteBuildState } from '../src/engine/buildStateGuard';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import {
  POB2_TARGET_VERSION,
  POB2_TREE_VERSION,
  exportPob2Xml,
  exportPob2XmlDetailed,
  gearTextSignature,
  importUniversalBuildCode,
  parsePob2Xml,
  parsePob2XmlDetailed,
  pob2VerificationBlockers,
} from '../src/engine/pob2XmlCodec';
import { buildPobItemText, parsePobItemText } from '../src/engine/pobItemText';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const FIXTURE_DIR = path.resolve(process.cwd(), 'tests', 'fixtures', 'pob2-codec');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};
const launchBundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-socketables.json'), 'utf8')),
};

const readFixture = (name: string): string => fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8');

function importFixture(name: string) {
  const imported = parsePob2XmlDetailed(readFixture(name), bundle);
  expect(imported, name).not.toBeNull();
  return imported!;
}

const STORM = 'sorceress-stormweaver.xml';
const TITAN_I = 'warrior-titan-weapon-set-1.xml';
const TITAN_II = 'warrior-titan-weapon-set-2.xml';
const RANGER = 'ranger-deadeye-two-specs.xml';

describe('import of PoB2 sample builds', () => {
  it('reads class, level, tree, jewel, items, skills, config and notes of the Stormweaver sample', () => {
    const { state, warnings } = importFixture(STORM);
    expect(warnings).toEqual([]);
    expect(state.classId).toBe('Sorceress');
    expect(state.ascendancyId).toBe('Stormweaver');
    expect(state.level).toBe(88);
    expect(state.allocatedNodeIds).toContain('26196');
    expect(state.allocatedNodeIds.every((id) => bundle.tree.nodes[id])).toBe(true);
    expect(Object.keys(state.attributeNodeChoices ?? {}).length).toBeGreaterThan(0);

    // The jewel is not in the built-in catalogue, so its PoB2 text is kept.
    expect(state.socketedJewels).toEqual({});
    expect(state.jewelItems?.['26196']).toContain('Voices');

    expect(state.gear.weapon.nameKo).toBe('Lifesprig');
    expect(state.gear.weapon.baseType).toBe('Attuned Wand');
    expect(state.gear.helmet.nameKo).toBe('Doom Visor');
    expect(state.gear.helmet.maxSockets).toBe(1);
    expect(state.gear.helmet.socketedIds).toEqual(['iron-rune']);
    expect(state.gear.helmet.modLines).toEqual([
      '+90 to maximum Life',
      '+34% to Fire Resistance',
      '+30% to Cold Resistance',
      '+12% to Chaos Resistance',
    ]);
    expect(state.gear.helmet.rawText).toContain('Rune: Iron Rune');
    expect(state.gear.gloves.baseType).toBe('');
    expect(state.flasks?.map((f) => f.kind)).toEqual(['life', 'mana']);
    expect(state.charms?.[0].nameKo).toBe("Beira's Anguish");

    expect(state.skills.map((s) => s.nameKo)).toEqual(['Main spark', 'Arc', 'Buff']);
    const spark = state.skills[0];
    expect(spark.activeSkillId).toBe('SparkPlayer');
    expect(spark.gemLevel).toBe(20);
    expect(spark.quality).toBe(20);
    expect(spark.supportIds).toEqual([
      'SupportElementalFocusPlayer',
      'SupportLightningPenetrationPlayer',
      'SupportRapidCastingPlayerTwo',
    ]);
    expect(spark.supportQualities).toEqual([0, 10, 0]);
    expect(spark.supportLevels).toHaveLength(3);
    expect(spark.disabledSupportIndices).toEqual([2]);
    expect(spark.includeInFullDps).toBe(true);
    expect(state.skills[1].count).toBe(2);
    expect(state.skills[2].enabled).toBe(false);
    expect(state.skills[2].weaponSet).toBe(1);
    expect(state.activeSkillSetupId).toBe(spark.id);

    // Inputs the app settings hold exactly move into the settings, and the rest stay as PoB2 wrote them.
    expect(state.pobConfig).toMatchObject({ enemyIsBoss: 'Boss', conditionStationary: 2, usePowerCharges: true });
    expect(state.pobConfig).not.toHaveProperty('enemyLevel');
    expect(state.enemyLevel).toBe(83);
    expect(state.config?.conditions?.fullLife).toBe(true);
    expect(state.notes).toBe('Stormweaver sample.\nSecond line & <special> chars "quoted".');
  });

  it('reads weapon set nodes, attribute choices, the main skill and warns about the third ring', () => {
    const { state, warnings } = importFixture(TITAN_I);
    expect(state.ascendancyId).toBe('Titan');
    expect(state.weaponSetNodes?.set1.length).toBeGreaterThan(0);
    expect(state.weaponSetNodes?.set2).toEqual([]);
    // Weapon set nodes are listed apart from the shared tree.
    for (const id of state.weaponSetNodes!.set1) expect(state.allocatedNodeIds).not.toContain(id);
    const choices = Object.values(state.attributeNodeChoices ?? {});
    expect(choices).toContain('str');
    expect(choices).toContain('dex');
    expect(choices).toContain('int');
    expect(state.activeSkillSetupId).toBe(state.skills[1].id);
    expect(state.weaponSet2?.weapon.nameKo).toBe('Brain Rattler');
    expect(state.activeWeaponSet).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Ring 3');
    expect(warnings[0]).toContain('Spare Coil');
  });

  it('activates weapon set II when PoB2 does', () => {
    const { state } = importFixture(TITAN_II);
    expect(state.activeWeaponSet).toBe(2);
    expect(state.weaponSet2?.weapon.nameKo).toBe('Brain Rattler');
  });

  it('keeps every tree spec and chooses the active one', () => {
    const { state } = importFixture(RANGER);
    expect(state.treeSpecs?.map((s) => s.nameKo)).toEqual(['Mapping', 'Bossing']);
    expect(state.activeTreeSpecId).toBe(state.treeSpecs![1].id);
    expect(state.allocatedNodeIds).toEqual(state.treeSpecs![1].allocatedNodeIds);
    expect(state.treeSpecs![0].allocatedNodeIds).not.toEqual(state.treeSpecs![1].allocatedNodeIds);
    expect(state.skills.map((s) => s.activeSkillId)).toEqual(['GasArrowPlayer', 'VineArrowPlayer']);
    expect(state.activeSkillSetupId).toBe(state.skills[1].id);
  });

  it('produces states the guard accepts', () => {
    for (const name of [STORM, TITAN_I, TITAN_II, RANGER]) expect(isCompleteBuildState(importFixture(name).state), name).toBe(true);
  });

  it('matches a catalogue jewel by its English name', () => {
    const jewel = bundle.socketables.jewels[0];
    const xml = readFixture(STORM).replace(/Rarity: UNIQUE\s+Voices\s+Sapphire/, `Rarity: RARE\n${jewel.nameEn}\nSapphire`);
    const state = parsePob2Xml(xml, bundle)!;
    expect(state.socketedJewels['26196']).toBe(jewel.id);
    expect(state.jewelItems).toBeUndefined();
  });

  it('still reads the root element and weapon set attributes older exports of this app wrote', () => {
    const xml = [
      '<PathOfBuilding>',
      '  <Build level="50" className="Witch" ascendClassName="Infernalist"/>',
      '  <Tree activeSpec="1"><Spec title="Default" nodes="54447" weaponSet1Nodes="4,16"/></Tree>',
      '</PathOfBuilding>',
    ].join('\n');
    const state = parsePob2Xml(xml, bundle)!;
    expect(state.classId).toBe('Witch');
    expect(state.level).toBe(50);
    expect(state.weaponSetNodes?.set1).toEqual(['4', '16']);
  });

  it('round-trips PoB2 1.0 variant overrides without routing them through legacy attribute choices', () => {
    const xml = [
      '<PathOfBuilding2>',
      '  <Build level="50" className="Witch" ascendClassName="Infernalist"/>',
      '  <Tree activeSpec="1">',
      '    <Spec title="Launch" treeVersion="1_0" nodes="57141">',
      '      <Overrides>',
      '        <VariantOverride nodeId="57141" effectId="18940"/>',
      '      </Overrides>',
      '    </Spec>',
      '  </Tree>',
      '</PathOfBuilding2>',
    ].join('\n');
    const first = parsePob2XmlDetailed(xml, bundle)!;
    expect(first.state.variantOverrides).toEqual({ '57141': '18940' });
    expect(first.state.attributeNodeChoices).toBeUndefined();
    expect(pob2VerificationBlockers(first.state)).toContain('패시브 변형 선택은 내장 PoB2 0.5 엔진에서 계산하지 않습니다.');

    const exported = exportPob2Xml(first.state, bundle);
    expect(exported).toContain('<VariantOverride nodeId="57141" effectId="18940"/>');
    const second = parsePob2Xml(exported, bundle)!;
    expect(second.variantOverrides).toEqual(first.state.variantOverrides);
    expect(second.attributeNodeChoices).toBeUndefined();
  });

  it('remaps imported Warband branch positions to the selected official effect', async () => {
    const xml = [
      '<PathOfBuilding2>',
      '  <Build level="50" className="Duelist" ascendClassName="Master at Arms"/>',
      '  <Tree activeSpec="1">',
      '    <Spec title="Launch" treeVersion="1_0" nodes="635,52449">',
      '      <Overrides><VariantOverride nodeId="635" effectId="19993"/></Overrides>',
      '    </Spec>',
      '  </Tree>',
      '</PathOfBuilding2>',
    ].join('\n');
    const imported = await importUniversalBuildCode(xml, launchBundle);
    expect(imported?.state.variantOverrides).toEqual({ '635': '19993' });
    expect(imported?.state.allocatedNodeIds).toEqual(expect.arrayContaining(['635', '40578']));
    expect(imported?.state.allocatedNodeIds).not.toContain('52449');

    const exported = exportPob2Xml(imported!.state, launchBundle);
    expect(exported).toContain('<VariantOverride nodeId="635" effectId="19993"/>');
    expect(exported).toContain('40578');
  });

  it('rejects text that is not PoB2 XML', () => {
    expect(parsePob2Xml('<html></html>', bundle)).toBeNull();
    expect(parsePob2Xml('<PathOfBuilding2><Build></PathOfBuilding2>', bundle)).toBeNull();
  });
});

describe('export of PoB2 XML', () => {
  it('writes the schema PoB2 loads', () => {
    const xml = exportPob2Xml(importFixture(TITAN_I).state, bundle);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<PathOfBuilding2>')).toBe(true);
    expect(xml).toContain(`targetVersion="${POB2_TARGET_VERSION}"`);
    expect(xml).toContain(`treeVersion="${POB2_TREE_VERSION}"`);
    expect(xml).toMatch(/<Spec [^>]*classInternalId="6"[^>]*ascendancyInternalId="Warrior1"/);
    expect(xml).toMatch(/<WeaponSet1 nodes="[\d,]+"\/>/);
    expect(xml).toMatch(/<AttributeOverride [^>]*strNodes="[\d,]+"/);
    expect(xml).toContain('<Gem nameSpec="Rolling Slam" skillId="RollingSlamPlayer"');
    expect(xml).toContain('<Slot name="Weapon 1 Swap"');
    expect(xml).not.toMatch(/&#/);
  });

  it('writes the nodes of every weapon set into the node list too', () => {
    const state = importFixture(TITAN_I).state;
    const xml = exportPob2Xml(state, bundle);
    const nodes = /<Spec [^>]*\bnodes="([\d,]*)"/.exec(xml)![1].split(',');
    for (const id of state.weaponSetNodes!.set1) expect(nodes).toContain(id);
    for (const id of state.allocatedNodeIds) expect(nodes).toContain(id);
  });

  it('writes support gem level, quality and enabled flag', () => {
    const xml = exportPob2Xml(importFixture(STORM).state, bundle);
    expect(xml).toMatch(/<Gem [^>]*nameSpec="Lightning Penetration"[^>]*quality="10"/);
    expect(xml).toMatch(/<Gem [^>]*nameSpec="Rapid Casting II"[^>]*enabled="false"/);
  });

  it('uses exact game-gem and granted-effect IDs when 1.0 has duplicate display names', () => {
    const base = createAppStartupPob2State();
    const spark = launchBundle.gems.activeSkills.find((gem) => gem.id === 'SparkPlayer')!;
    expect(launchBundle.gems.activeSkills.filter((gem) => gem.name === spark.name).map((gem) => gem.id)).toEqual([
      'SparkPlayer',
      'UniqueEarthboundTriggeredSparkPlayer',
    ]);
    const state: Pob2BuildState = {
      ...base,
      treeVersion: '1_0',
      skills: [{
        ...base.skills[0],
        id: 'spark-1-0',
        nameKo: 'Spark',
        activeSkillId: 'SparkPlayer',
        supportIds: [],
        linkSockets: 2,
      }],
      activeSkillSetupId: 'spark-1-0',
    };
    const xml = exportPob2Xml(state, launchBundle);
    expect(xml).toMatch(/<Gem nameSpec="Spark" skillId="SparkPlayer" gemId="Metadata\/Items\/Gems\/SkillGemSpark"/);
    expect(xml).not.toContain('UniqueEarthboundTriggeredSparkPlayer');
    expect(parsePob2Xml(xml, launchBundle)?.skills[0].activeSkillId).toBe('SparkPlayer');

    const withoutGrantedEffectId = xml.replace(' skillId="SparkPlayer"', '');
    expect(parsePob2Xml(withoutGrantedEffectId, launchBundle)?.skills[0].activeSkillId).toBe('SparkPlayer');
  });

  it('exports a default state without optional PoB2 fields', () => {
    const state = createInitialPob2State();
    expect(state.pobConfig).toBeUndefined();
    const { xml, warnings } = exportPob2XmlDetailed(state, bundle);
    // The default build has one line PoB2 cannot read and one gem that its pinned data lacks.
    expect(warnings).toEqual([
      expect.stringContaining('"굴절 확률 +22%"'),
      expect.stringContaining('VarashtaKelariCommand10'),
    ]);
    expect(xml).toContain('Rarity: RARE');
    expect(xml).toContain('Attuned Wand');
    // Support gems without stored levels keep the old level 20 and quality 0.
    expect(xml).toMatch(/skillId="SupportConcentratedAreaPlayer"[^>]* level="20" quality="0"/);
    expect(() => exportPob2Xml(state)).not.toThrow();
    expect(() => exportPob2Xml(state, null)).not.toThrow();
  });

  it('exports the fresh app startup build with zero missing-gem or mod warnings', () => {
    const startup = createAppStartupPob2State();
    const { xml, warnings } = exportPob2XmlDetailed(startup, bundle);
    expect(warnings).toEqual([]);
    expect(xml).toContain('skillId="ArcPlayer"');
    expect(xml).toContain('22% increased Deflection Rating');
    expect(xml).toContain('ascendClassName="Stormweaver"');
  });

  it('exports presets, whose Korean item names and mods are written as they are', () => {
    const resolved = resolveBuildPreset(bundle.tree, BUILD_PRESETS[0]).state;
    const { xml, warnings } = exportPob2XmlDetailed(resolved, bundle);
    expect(warnings).toEqual([expect.stringContaining('"호신부 슬롯 전부 비움 (Sacred Flow +240 정신력)"')]);
    expect(warnings[0]).toContain("아이템 '호신부 6칸 비움 허리띠'");
    expect(xml.match(/<Item id=/g)!.length).toBeGreaterThanOrEqual(9);
    const back = parsePob2Xml(xml, bundle)!;
    expect(back.classId).toBe(resolved.classId);
    expect(back.allocatedNodeIds.sort()).toEqual([...resolved.allocatedNodeIds].sort());
  });

  it('does not throw for slots with odd content', () => {
    const state = createInitialPob2State();
    const odd: Pob2BuildState = {
      ...state,
      classId: 'Shadow',
      ascendancyId: 'Assassin',
      gear: { ...state.gear, ring_1: { ...state.gear.ring_1, nameKo: 'A & B <x> "q" \'z\'', modLines: ['{weird} 1 < 2'], maxSockets: 9, socketedIds: ['unknown-id'] } },
      flasks: [{ id: 'a', kind: 'life', nameKo: 'a', baseType: 'b', enabled: true, recoveryAmount: 1, chargesMax: 1, modLines: [] }, { id: 'b', kind: 'mana', nameKo: 'a', baseType: 'b', enabled: true, recoveryAmount: 1, chargesMax: 1, modLines: [] }, { id: 'c', kind: 'life', nameKo: 'a', baseType: 'b', enabled: true, recoveryAmount: 1, chargesMax: 1, modLines: [] }],
      socketedJewels: { '26196': 'no-such-jewel' },
    };
    const { xml, warnings } = exportPob2XmlDetailed(odd, bundle);
    expect(xml).toContain('A &amp; B &lt;x&gt; &quot;q&quot; &apos;z&apos;');
    expect(warnings.length).toBeGreaterThanOrEqual(3);
    expect(parsePob2Xml(xml, bundle)).not.toBeNull();
  });
});

describe('round trip through the state', () => {
  const keep = (state: Pob2BuildState) => ({
    classId: state.classId,
    ascendancyId: state.ascendancyId,
    level: state.level,
    nodes: [...state.allocatedNodeIds].sort(),
    weaponSetNodes: state.weaponSetNodes,
    attributeNodeChoices: state.attributeNodeChoices,
    jewelItems: state.jewelItems,
    socketedJewels: state.socketedJewels,
    pobConfig: state.pobConfig,
    notes: state.notes,
    activeWeaponSet: state.activeWeaponSet,
    weaponSet2: state.weaponSet2,
    flasks: state.flasks,
    charms: state.charms,
    gear: state.gear,
    skills: state.skills,
    activeSkillSetupId: state.activeSkillSetupId,
    treeSpecs: state.treeSpecs,
    activeTreeSpecId: state.activeTreeSpecId,
  });

  for (const name of [STORM, TITAN_I, TITAN_II, RANGER]) {
    it(`keeps ${name} through export and import`, () => {
      const first = importFixture(name).state;
      const second = parsePob2XmlDetailed(exportPob2Xml(first, bundle), bundle)!;
      expect(second.warnings).toEqual([]);
      expect(keep(second.state)).toEqual(keep(first));
    });
  }

  it('round-trips attribute choices, jewel items, pobConfig, weapon sets, and support metadata', () => {
    const base = createInitialPob2State();
    const state: Pob2BuildState = {
      ...base,
      classId: 'Warrior',
      ascendancyId: 'Titan',
      allocatedNodeIds: ['47175', '32534'],
      attributeNodeChoices: { '722': 'dex', '1140': 'int', '1200': 'str' },
      jewelItems: { '26196': 'Rarity: RARE\nTest Jewel\nEmerald\nImplicits: 0\n10% increased Damage' },
      pobConfig: { enemyIsBoss: 'Pinnacle', enemyLevel: 84, conditionFullLife: false, customThing: 'a "b" & c' },
      weaponSetNodes: { set1: ['4'], set2: ['16'] },
      skills: [
        {
          ...base.skills[0],
          supportIds: ['SupportElementalFocusPlayer', 'SupportConcentratedAreaPlayer'],
          supportLevels: [1, 5],
          supportQualities: [0, 20],
          linkSockets: 3,
          disabledSupportIndices: [1],
          count: 3,
          includeInFullDps: true,
        },
      ],
      activeSkillSetupId: base.skills[0].id,
    };
    const back = parsePob2Xml(exportPob2Xml(state, bundle), bundle)!;
    expect(back.attributeNodeChoices).toEqual(state.attributeNodeChoices);
    expect(back.jewelItems).toEqual(state.jewelItems);
    // The enemy level is an app setting too, so it moves out of the PoB2 inputs.
    expect(back.pobConfig).toEqual({ enemyIsBoss: 'Pinnacle', conditionFullLife: false, customThing: 'a "b" & c' });
    expect(back.enemyLevel).toBe(84);
    expect(back.weaponSetNodes).toEqual(state.weaponSetNodes);
    expect(back.allocatedNodeIds).toEqual(state.allocatedNodeIds);
    expect(back.skills[0]).toMatchObject({
      supportIds: state.skills[0].supportIds,
      supportLevels: [1, 5],
      supportQualities: [0, 20],
      disabledSupportIndices: [1],
      count: 3,
      includeInFullDps: true,
    });
  });

  it('round-trips weapon-set branches above historical gameplay defaults without truncation', () => {
    const base = createInitialPob2State();
    const ids = Object.keys(bundle.tree.nodes).filter((id) => /^\d+$/.test(id));
    const set1 = ids.slice(0, 101);
    const set2 = ids.slice(101, 202);
    const state: Pob2BuildState = {
      ...base,
      allocatedNodeIds: [],
      weaponSetNodes: { set1, set2 },
    };
    const back = parsePob2XmlDetailed(exportPob2Xml(state, bundle), bundle)!;
    expect(back.state.weaponSetNodes).toEqual({ set1, set2 });
    expect(back.warnings).toEqual([]);
  });

  it('retains set III and duplicate ownership while blocking exact two-set verification', () => {
    const base = createInitialPob2State();
    const ids = Object.keys(bundle.tree.nodes).filter((id) => /^\d+$/.test(id));
    const state: Pob2BuildState = {
      ...base,
      allocatedNodeIds: [],
      weaponSetNodes: { set1: [ids[0]], set2: [ids[0]], set3: [ids[1]] },
    };
    const exported = exportPob2XmlDetailed(state, bundle);
    expect(exported.xml).toContain(`<WeaponSet3 nodes="${ids[1]}"/>`);
    const back = parsePob2XmlDetailed(exported.xml, bundle)!;
    expect(back.state.weaponSetNodes).toEqual(state.weaponSetNodes);
    expect(back.state.formatDiagnostics).toMatchObject({
      duplicateNodeIds: [ids[0]],
      unsupportedWeaponSets: [3],
    });
    expect(back.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining('중복'),
      expect.stringContaining('세트 III'),
    ]));
  });

  it('keeps third-set ownership through unrelated edits and a saved-code round trip', () => {
    const base = createInitialPob2State();
    const ids = Object.keys(bundle.tree.nodes).filter((id) => /^\d+$/.test(id));
    const edited: Pob2BuildState = {
      ...base,
      buildName: 'Renamed after import',
      notes: 'unrelated edit',
      allocatedNodeIds: [ids[0]],
      weaponSetNodes: { set1: [ids[1]], set2: [ids[2]], set3: [ids[3], ids[4]] },
    };
    const back = parsePob2Xml(exportPob2Xml(edited, bundle), bundle)!;
    expect(back.buildName).toBe('Renamed after import');
    expect(back.notes).toBe('unrelated edit');
    expect(back.weaponSetNodes).toEqual(edited.weaponSetNodes);
    expect(pob2VerificationBlockers(back)).toContainEqual(expect.stringContaining('세트 III'));
  });

  it('blocks precise verification for mixed tree versions and preserved unknown IDs', () => {
    const base = createInitialPob2State();
    const state: Pob2BuildState = {
      ...base,
      treeVersion: '0_4',
      allocatedNodeIds: ['9999999999'],
    };
    const imported = parsePob2XmlDetailed(exportPob2Xml(state, bundle), bundle)!;
    expect(imported.state.allocatedNodeIds).toContain('9999999999');
    expect(pob2VerificationBlockers(imported.state)).toEqual(expect.arrayContaining([
      expect.stringContaining('현재 트리에 없는'),
      expect.stringContaining('트리 버전'),
    ]));
  });

  it('does not truncate or duplicate ownership when an imported spec is saved under a new name', () => {
    const base = createInitialPob2State();
    const ids = Object.keys(bundle.tree.nodes).filter((id) => /^\d+$/.test(id));
    const set1 = ids.slice(0, 101);
    const set2 = ids.slice(101, 202);
    const state: Pob2BuildState = {
      ...base,
      buildName: 'Saved copy',
      allocatedNodeIds: [],
      weaponSetNodes: { set1, set2 },
      activeTreeSpecId: 'copy',
      treeSpecs: [{
        id: 'copy', nameKo: 'Imported copy', allocatedNodeIds: [], socketedJewels: {},
        weaponSetNodes: { set1, set2 }, treeVersion: bundle.tree.version,
      }],
    };
    const back = parsePob2Xml(exportPob2Xml(state, bundle), bundle)!;
    expect(back.buildName).toBe('Saved copy');
    expect(back.weaponSetNodes).toEqual({ set1, set2 });
    expect(new Set([...back.weaponSetNodes!.set1, ...back.weaponSetNodes!.set2]).size).toBe(202);
    expect(back.formatDiagnostics?.duplicateNodeIds).toBeUndefined();
  });

  it('round-trips both-false skill flags and granted weapon-set metadata', () => {
    const base = createInitialPob2State();
    const state: Pob2BuildState = {
      ...base,
      skills: [{
        ...base.skills[0],
        weaponSetExcluded: true,
        grantedBySlot: 'weapon',
        grantedWeaponSet: 2,
      }],
    };
    const xml = exportPob2Xml(state, bundle);
    expect(xml).toMatch(/<Skill [^>]*set1="false"[^>]*set2="false"[^>]*slot="Weapon 1 Swap"/);
    expect(parsePob2Xml(xml, bundle)?.skills[0]).toMatchObject({
      weaponSetExcluded: true,
      grantedBySlot: 'weapon',
      grantedWeaponSet: 2,
    });
  });

  it('uses one PoB item reference for explicitly shared weapon slots', () => {
    const base = createInitialPob2State();
    const state: Pob2BuildState = {
      ...base,
      weaponSet2: { weapon: { ...base.gear.weapon }, offhand: { ...base.gear.offhand } },
      weaponSet2Shared: { weapon: true, offhand: false },
    };
    const xml = exportPob2Xml(state, bundle);
    const primary = /<Slot name="Weapon 1" itemId="(\d+)"/.exec(xml)?.[1];
    expect(primary).toBeDefined();
    expect(xml).toContain(`<Slot name="Weapon 1 Swap" itemId="${primary}"`);
    expect(parsePob2Xml(xml, bundle)?.weaponSet2Shared).toEqual({ weapon: true, offhand: false });
  });

  it('survives the compressed share code', async () => {
    const state = importFixture(STORM).state;
    const { encodePob2XmlCode } = await import('../src/engine/pob2XmlCodec');
    const code = await encodePob2XmlCode(state, bundle);
    const back = await importUniversalBuildCode(code, bundle);
    expect(back?.format).toBe('pob2_code');
    expect(back?.state.gear.weapon.rawText).toBe(state.gear.weapon.rawText);
  });
});

describe('item text reuse', () => {
  it('writes rawText unchanged while the signature matches', () => {
    const state = importFixture(STORM).state;
    const helmet = state.gear.helmet;
    expect(helmet.rawTextKey).toBe(gearTextSignature(helmet));
    expect(buildPobItemText(helmet)).toBe(helmet.rawText);
    const xml = exportPob2Xml(state, bundle);
    expect(xml).toContain('{enchant}{rune}16% increased Armour, Evasion and Energy Shield');
  });

  it('writes the item again from its fields when a mod line changed', () => {
    const state = importFixture(STORM).state;
    const edited = {
      ...state.gear.helmet,
      modLines: state.gear.helmet.modLines.map((l) => l.replace('+90 to maximum Life', '+123 to maximum Life')),
    };
    expect(edited.rawTextKey).not.toBe(gearTextSignature(edited));
    const text = buildPobItemText(edited, { names: undefined });
    expect(text).toContain('+123 to maximum Life');
    expect(text).not.toContain('+90 to maximum Life');
    expect(text).not.toContain('{rune}');
    // The stale text still says the item was rare and 20% quality, and the exporter keeps both.
    expect(text).toContain('Rarity: RARE');
    expect(text).toContain('Quality: 20');
    expect(text).toContain('Sockets: S');
    const parsed = parsePobItemText(text);
    expect(parsed.name).toBe('Doom Visor');
    expect(parsed.modLines).toContain('+123 to maximum Life');
  });

  it('keeps a unique a unique when only a mod line changed', () => {
    const state = importFixture(STORM).state;
    const weapon = { ...state.gear.weapon, modLines: [...state.gear.weapon.modLines, '+1 to Level of all Spell Skills'] };
    const text = buildPobItemText(weapon);
    expect(text.startsWith('Rarity: UNIQUE\nLifesprig\nAttuned Wand')).toBe(true);
    expect(text).toContain('+1 to Level of all Spell Skills');
    // The wand's first implicit is still the first line after "Implicits".
    expect(text).toMatch(/Implicits: 1\nGrants Skill:/);
  });

  it('writes rune names from the socketable data', () => {
    const state = createInitialPob2State();
    const slot = { ...state.gear.helmet, maxSockets: 2, socketedIds: ['iron-rune'] };
    const text = buildPobItemText(slot, {
      names: {
        idToName: new Map(bundle.socketables.socketables.map((s) => [s.id, s.name])),
        nameToId: new Map(),
      },
    });
    expect(text).toContain('Sockets: S S\nRune: Iron Rune\nRune: None');
  });

  it('exports the stored text of a slot whose fields were not touched, and nothing else of it', () => {
    const state = importFixture(STORM).state;
    const xml = exportPob2Xml(state, bundle);
    for (const slotId of ['weapon', 'offhand', 'helmet', 'body_armour', 'amulet', 'ring_1', 'ring_2', 'belt'] as const) {
      const text = state.gear[slotId].rawText!;
      expect(xml.replace(/&apos;/g, "'")).toContain(text.replace(/&/g, '&amp;').replace(/'/g, "'"));
    }
  });
});

describe('pasted items', () => {
  const english = `Item Class: Wands
Rarity: Rare
Doom Spire
Attuned Wand
--------
Item Level: 84
--------
+6 to Level of all Spell Skills`;

  it('keep English text and its signature', () => {
    const slot = createGearSlotFromPastedItem('weapon', english, {
      name: 'Doom Spire',
      baseType: 'Attuned Wand',
      itemLevel: 84,
      sockets: 0,
      mods: [{ text: '+6 to Level of all Spell Skills' }],
    });
    expect(slot.rawText).toBe(english);
    expect(slot.rawTextKey).toBe(gearTextSignature(slot));
  });

  it('do not keep Korean text', () => {
    const slot = createGearSlotFromPastedItem('weapon', '아이템 종류: 마법봉\n희귀도: 희귀', {
      name: '도감',
      baseType: '조율 마법봉',
      itemLevel: 80,
      sockets: 0,
      mods: [],
    });
    expect(slot.rawText).toBeUndefined();
  });
});

describe('isCompleteBuildState validation for PoB2 codec fields', () => {
  const good = () => importFixture(STORM).state;
  const asRecord = (state: Pob2BuildState) => structuredClone(state) as unknown as Record<string, unknown>;

  it('accepts imported states and old states', () => {
    expect(isCompleteBuildState(good())).toBe(true);
    expect(isCompleteBuildState(createInitialPob2State())).toBe(true);
  });

  it('rejects oversized item text', () => {
    const state = asRecord(good());
    ((state.gear as Record<string, { rawText: string }>).weapon).rawText = 'x'.repeat(BUILD_ITEM_TEXT_MAX_CHARS + 1);
    expect(isCompleteBuildState(state)).toBe(false);
    const jewel = asRecord(good());
    jewel.jewelItems = { '1': 'x'.repeat(BUILD_ITEM_TEXT_MAX_CHARS + 1) };
    expect(isCompleteBuildState(jewel)).toBe(false);
  });

  it('rejects mistyped fields', () => {
    const cases: Array<(s: Record<string, unknown>) => void> = [
      (s) => ((s.gear as Record<string, Record<string, unknown>>).weapon.rawText = 5),
      (s) => ((s.gear as Record<string, Record<string, unknown>>).weapon.rawTextKey = ['a']),
      (s) => ((s.skills as Array<Record<string, unknown>>)[0].supportLevels = 'x'),
      (s) => ((s.skills as Array<Record<string, unknown>>)[0].supportLevels = [1, 2, 3, 4, 5, 6]),
      (s) => ((s.skills as Array<Record<string, unknown>>)[0].supportQualities = [-1]),
      (s) => ((s.skills as Array<Record<string, unknown>>)[0].supportLevels = [Number.NaN]),
      (s) => (s.attributeNodeChoices = { '722': 'wis' }),
      (s) => (s.attributeNodeChoices = { abc: 'str' }),
      (s) => (s.attributeNodeChoices = []),
      (s) => (s.jewelItems = { '26196': 5 }),
      (s) => (s.jewelItems = { notanode: 'text' }),
      (s) => (s.pobConfig = { a: { nested: 1 } }),
      (s) => (s.pobConfig = { a: Number.POSITIVE_INFINITY }),
      (s) => (s.pobConfig = ['a']),
      (s) => (s.pobConfig = Object.fromEntries(Array.from({ length: 700 }, (_, i) => [`k${i}`, i]))),
      (s) => (s.flasks = [{ id: 'a', kind: 'life', nameKo: 'a', baseType: 'b', enabled: true, modLines: [], rawText: 7 }]),
      (s) => (s.charms = [{ id: 'a', nameKo: 'a', baseType: 'b', enabled: true, modLines: [], rawTextKey: 7 }]),
      (s) => (s.treeSpecs = [{ id: 'a', nameKo: 'a', allocatedNodeIds: [], socketedJewels: {}, jewelItems: { '1': 3 } }]),
      (s) => (s.treeSpecs = [{ id: 'a', nameKo: 'a', allocatedNodeIds: [], socketedJewels: {}, attributeNodeChoices: { '1': 'x' } }]),
    ];
    cases.forEach((mutate, idx) => {
      const state = asRecord(good());
      mutate(state);
      expect(isCompleteBuildState(state), `case ${idx}`).toBe(false);
    });
  });
});
