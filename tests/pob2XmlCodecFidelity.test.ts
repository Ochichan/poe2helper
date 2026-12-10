import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mergeBuildConfig } from '../src/engine/buildConfigEngine';
import { withoutPobImportedXml } from '../src/engine/buildStateGuard';
import { decodePob2BuildCode, encodePob2BuildCode } from '../src/engine/pob2Engine';
import {
  encodePob2XmlCode,
  exportPob2XmlDetailed,
  importUniversalBuildCode,
  parsePob2XmlDetailed,
} from '../src/engine/pob2XmlCodec';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

const longConfig = `unmodelled-${'x'.repeat(1100)}`;
const hiddenItem = `Rarity: RARE\nHidden Engine Item\nRuby Ring\nImplicits: 0\n${'1% increased Damage\n'.repeat(230)}`;
const sourceXml = `<PathOfBuilding2>
  <Build level="90" className="Sorceress" ascendClassName="Stormweaver" mainSocketGroup="1" targetVersion="0_1">
    <PlayerStat stat="CombinedDPS" value="123456.75"/>
    <MinionStat stat="CombinedDPS" value="4567"/>
    <FullDPSSkill stat="Spark" value="7654"/>
  </Build>
  <Items activeItemSet="1">
    <Item id="1">Rarity: RARE\nKept Ring\nRuby Ring\nItem Level: 80\nImplicits: 0\n+10 to maximum Life</Item>
    <Item id="2">${hiddenItem}</Item>
    <ItemSet id="1"><Slot name="Ring 1" itemId="1"/><Slot name="Ring 3" itemId="2"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="${longConfig}"/><CustomModifierBlock title="Build Author" enabled="true">100% increased Damage</CustomModifierBlock></ConfigSet></Config>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill label="Totem Spark" mainActiveSkill="2" mainActiveSkillCalcs="2" enabled="true">
      <Gem nameSpec="Spell Totem" skillId="SummonMetaTotemSpellTotemPlayer" level="15" quality="20" enabled="true"/>
      <Gem nameSpec="Spark" skillId="SparkPlayer" level="21" quality="20" enabled="true" variantId="SparkOriginal"/>
      <Gem nameSpec="Pierce III" skillId="SupportPiercePlayerThree" level="1" quality="0" enabled="true"/>
    </Skill>
    <Skill label="Arc Original" mainActiveSkill="1" mainActiveSkillCalcs="1" enabled="true" originalOnly="kept">
      <Gem nameSpec="Arc" skillId="ArcPlayer" level="19" quality="7" enabled="true" variantId="ArcOriginal"/>
    </Skill>
    <Skill source="Item:1:Kept Ring" slot="Ring 1" enabled="true"><Gem nameSpec="Malice" skillId="MalicePlayer" level="1" enabled="true"/></Skill>
    <Skill source="Tree:123" enabled="true"><Gem nameSpec="Elemental Storm" skillId="ElementalStormPlayer" level="1" enabled="true"/></Skill>
  </SkillSet></Skills>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classInternalId="2" ascendancyInternalId="Sorceress1" nodes=""/></Tree>
</PathOfBuilding2>`;

function imported(): Pob2BuildState {
  const result = parsePob2XmlDetailed(sourceXml, bundle);
  expect(result).not.toBeNull();
  expect(result!.state.pobImportedXml).toBeDefined();
  return result!.state;
}

describe('imported PoB2 numerical fidelity', () => {
  it('keeps cached stats, secondary active gems, long inputs, and skipped items after reload', () => {
    const state = JSON.parse(JSON.stringify(imported())) as Pob2BuildState;
    const { xml } = exportPob2XmlDetailed(state, bundle);
    expect(xml).toContain('stat="CombinedDPS" value="123456.75"');
    expect(xml).toContain('<MinionStat stat="CombinedDPS" value="4567"/>');
    expect(xml).toContain('<FullDPSSkill stat="Spark" value="7654"/>');
    expect(xml).toContain('skillId="SparkPlayer" level="21" quality="20"');
    expect(xml).toContain('mainActiveSkillCalcs="2"');
    expect(xml).toContain(longConfig);
    expect(xml).toContain('Hidden Engine Item');
  });

  it('patches a level without rebuilding unrelated source sections', () => {
    const { xml, warnings } = exportPob2XmlDetailed({ ...imported(), level: 91 }, bundle);
    expect(xml).toMatch(/<Build [^>]*level="91"/);
    expect(xml).not.toContain('stat="CombinedDPS" value="123456.75"');
    expect(xml).not.toContain('<MinionStat');
    expect(xml).not.toContain('<FullDPSSkill');
    expect(xml).toContain('characterLevelAutoMode="false"');
    expect(xml).toContain('variantId="SparkOriginal"');
    expect(xml).toContain(longConfig);
    expect(xml).toContain('Hidden Engine Item');
    expect(xml).toContain('100% increased Damage');
    expect(warnings.some((warning) => warning.includes('다시 만들었습니다'))).toBe(false);
  });

  it('patches one item and drops only the granted group tied to its old source item', () => {
    const state = imported();
    const ring = state.gear.ring_1;
    const edited = {
      ...state,
      gear: { ...state.gear, ring_1: { ...ring, modLines: ['+25 to maximum Life'] } },
    };
    const { xml } = exportPob2XmlDetailed(edited, bundle);
    expect(xml).toContain('+25 to maximum Life');
    expect(xml).not.toContain('+10 to maximum Life');
    expect(xml).not.toContain('source="Item:1:Kept Ring"');
    expect(xml).toContain('originalOnly="kept"');
    expect(xml).toContain('Hidden Engine Item');
    expect(xml).toContain(longConfig);
    expect(xml).toContain('100% increased Damage');
  });

  it('patches one modeled skill group without dropping its secondary active gem', () => {
    const state = imported();
    const first = state.skills[0];
    const edited = {
      ...state,
      skills: [{ ...first, supportIds: ['SupportElementalFocusPlayer'], linkSockets: 2 as const }, ...state.skills.slice(1)],
    };
    const { xml, warnings } = exportPob2XmlDetailed(edited, bundle);
    expect(xml).toContain('variantId="SparkOriginal"');
    expect(xml).toContain('mainActiveSkillCalcs="2"');
    expect(xml).toContain('originalOnly="kept"');
    expect(xml).toContain('variantId="ArcOriginal"');
    expect(xml).toContain('Hidden Engine Item');
    expect(warnings.some((warning) => warning.includes("스킬 그룹 'Totem Spark'"))).toBe(false);
  });

  it('rebuilds a changed tree, remaps jewel item IDs, and preserves item and socketed skill source data', () => {
    const state = imported();
    const nodeId = Object.keys(bundle.tree.nodes)[0];
    const jewelNodeId = bundle.tree.jewelSocketIds[0];
    const edited = {
      ...state,
      allocatedNodeIds: [nodeId],
      jewelItems: { [jewelNodeId]: 'Rarity: RARE\nTest Jewel\nRuby\nImplicits: 0\n10% increased Damage' },
    };
    const { xml, warnings } = exportPob2XmlDetailed(edited, bundle);
    expect(xml).toContain(`nodes="${nodeId}"`);
    expect(xml).toContain('Test Jewel');
    const socketItemId = /<Socket [^>]*itemId="(\d+)"/.exec(xml)?.[1];
    expect(socketItemId).toBeDefined();
    expect(xml).toContain(`<Item id="${socketItemId}">`);
    expect(xml).toContain('source="Item:1:Kept Ring"');
    expect(xml).not.toContain('source="Tree:123"');
    expect(xml).toContain('originalOnly="kept"');
    expect(xml).toContain('Hidden Engine Item');
    expect(warnings).toContainEqual(expect.stringContaining('원본 장비와 스킬 그룹은 유지했습니다'));
    expect(warnings.some((warning) => warning.includes('Items 섹션'))).toBe(false);
  });

  it('updates only the app custom block across add, change, remove, and reimport', () => {
    const state = imported();
    const added = { ...state, config: mergeBuildConfig(state.config, { customModLines: ['25% increased Cast Speed'] }) };
    const first = exportPob2XmlDetailed(added, bundle).xml;
    expect(first).toContain('100% increased Damage');
    expect(first).toContain('title="Wraeclast Ledger" enabled="true"');
    expect(first).toContain('25% increased Cast Speed');

    const reimported = parsePob2XmlDetailed(first, bundle)!.state;
    expect(reimported.config?.customModLines).toEqual(['25% increased Cast Speed']);
    const changed = { ...reimported, config: mergeBuildConfig(reimported.config, { customModLines: ['40% increased Cast Speed'] }) };
    const second = exportPob2XmlDetailed(changed, bundle).xml;
    expect(second).toContain('100% increased Damage');
    expect(second).not.toContain('25% increased Cast Speed');
    expect(second.match(/title="Wraeclast Ledger"/g)).toHaveLength(1);

    const secondImport = parsePob2XmlDetailed(second, bundle)!.state;
    const removed = { ...secondImport, config: mergeBuildConfig(secondImport.config, { customModLines: [] }) };
    const third = exportPob2XmlDetailed(removed, bundle).xml;
    expect(third).toContain('100% increased Damage');
    expect(third).not.toContain('40% increased Cast Speed');
    expect(third).not.toContain('title="Wraeclast Ledger"');
  });

  it('honours legacy mainSkillIndex precedence and updates both main index attributes', () => {
    const legacy = sourceXml.replace('mainSocketGroup="1"', 'mainSkillIndex="2"');
    const state = parsePob2XmlDetailed(legacy, bundle)!.state;
    expect(state.activeSkillSetupId).toBe('sk-pob-2');
    const unchanged = exportPob2XmlDetailed(state, bundle).xml;
    expect(unchanged).toMatch(/<Build [^>]*mainSocketGroup="2"[^>]*mainSkillIndex="2"/);

    const edited = { ...state, activeSkillSetupId: 'sk-pob-1' };
    const changed = exportPob2XmlDetailed(edited, bundle).xml;
    expect(changed).toMatch(/<Build [^>]*mainSocketGroup="1"[^>]*mainSkillIndex="1"/);
  });

  it('warns when replacing the modeled active gem requires structural group reconstruction', () => {
    const state = imported();
    const changed = {
      ...state,
      skills: [{ ...state.skills[0], activeSkillId: 'ArcPlayer' }, ...state.skills.slice(1)],
    };
    const { xml, warnings } = exportPob2XmlDetailed(changed, bundle);
    expect(xml).not.toContain('variantId="SparkOriginal"');
    expect(warnings).toContainEqual(expect.stringContaining('액티브 젬을 바꿔'));
  });

  it('keeps the stable group index when a retained granted skill group is selected', () => {
    const state = imported();
    const selectedGranted = { ...state, activeSkillSetupId: 'sk-pob-3' };
    const { xml } = exportPob2XmlDetailed(selectedGranted, bundle);
    expect(xml).toMatch(/<Build [^>]*mainSocketGroup="3"/);
    expect(xml).toContain('source="Item:1:Kept Ring"');
  });

  it('keeps interleaved support order around a secondary active gem after a support edit', () => {
    const spark = '      <Gem nameSpec="Spark" skillId="SparkPlayer" level="21" quality="20" enabled="true" variantId="SparkOriginal"/>\n';
    const pierce = '      <Gem nameSpec="Pierce III" skillId="SupportPiercePlayerThree" level="1" quality="0" enabled="true"/>\n';
    const interleaved = sourceXml.replace(`${spark}${pierce}`, `${pierce}${spark}`);
    const state = parsePob2XmlDetailed(interleaved, bundle)!.state;
    const first = state.skills[0];
    const edited = {
      ...state,
      skills: [{ ...first, supportQualities: [10] }, ...state.skills.slice(1)],
    };
    const { xml } = exportPob2XmlDetailed(edited, bundle);
    expect(xml.indexOf('skillId="SupportPiercePlayerThree"')).toBeLessThan(xml.indexOf('skillId="SparkPlayer"'));
    expect(xml).toContain('mainActiveSkillCalcs="2"');
  });

  it('remaps both active indices when removing a support-granted skill before the selected active', () => {
    const spark = '      <Gem nameSpec="Spark" skillId="SparkPlayer" level="21" quality="20" enabled="true" variantId="SparkOriginal"/>\n';
    const pierce = '      <Gem nameSpec="Pierce III" skillId="SupportPiercePlayerThree" level="1" quality="0" enabled="true"/>\n';
    const discharge = '      <Gem nameSpec="Elemental Discharge" skillId="SupportElementalDischargePlayer" level="1" quality="0" enabled="true"/>\n';
    const interleaved = sourceXml
      .replace(pierce, discharge)
      .replace(`${spark}${discharge}`, `${discharge}${spark}`)
      .replace('mainActiveSkill="2" mainActiveSkillCalcs="2"', 'mainActiveSkill="3" mainActiveSkillCalcs="3"');
    const state = parsePob2XmlDetailed(interleaved, bundle)!.state;
    const first = state.skills[0];
    const edited = {
      ...state,
      skills: [{ ...first, supportIds: [], linkSockets: 2 as const }, ...state.skills.slice(1)],
    };
    const { xml, warnings } = exportPob2XmlDetailed(edited, bundle);
    expect(xml).not.toContain('skillId="SupportElementalDischargePlayer"');
    expect(xml).toMatch(/<Skill [^>]*mainActiveSkill="2"[^>]*mainActiveSkillCalcs="2"/);
    expect(warnings.some((warning) => warning.includes('주력 액티브 선택'))).toBe(false);
  });

  it('falls back with a warning when the removed support granted the selected active skill', () => {
    const spark = '      <Gem nameSpec="Spark" skillId="SparkPlayer" level="21" quality="20" enabled="true" variantId="SparkOriginal"/>\n';
    const pierce = '      <Gem nameSpec="Pierce III" skillId="SupportPiercePlayerThree" level="1" quality="0" enabled="true"/>\n';
    const discharge = '      <Gem nameSpec="Elemental Discharge" skillId="SupportElementalDischargePlayer" level="1" quality="0" enabled="true"/>\n';
    const interleaved = sourceXml.replace(pierce, discharge).replace(`${spark}${discharge}`, `${discharge}${spark}`);
    const state = parsePob2XmlDetailed(interleaved, bundle)!.state;
    const first = state.skills[0];
    const edited = {
      ...state,
      skills: [{ ...first, supportIds: [], linkSockets: 2 as const }, ...state.skills.slice(1)],
    };
    const { xml, warnings } = exportPob2XmlDetailed(edited, bundle);
    expect(xml).toMatch(/<Skill [^>]*mainActiveSkill="1"[^>]*mainActiveSkillCalcs="1"/);
    expect(warnings).toContainEqual(expect.stringContaining('보조 젬 부여 스킬이 제거되어'));
  });

  it('remaps visible active indices when an active-granting support is disabled', () => {
    const group = `<Skill label="Visible skills" mainActiveSkill="3" mainActiveSkillCalcs="3" enabled="true">
      <Gem nameSpec="Arc" skillId="ArcPlayer" level="20" quality="0" enabled="true"/>
      <Gem nameSpec="Elemental Discharge" skillId="SupportElementalDischargePlayer" level="1" quality="0" enabled="true"/>
      <Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true"/>
      <Gem nameSpec="Frostbolt" skillId="FrostboltPlayer" level="20" quality="0" enabled="true"/>
    </Skill>`;
    const source = sourceXml.replace(/<Skill label="Totem Spark"[\s\S]*?<\/Skill>/, group);
    const state = parsePob2XmlDetailed(source, bundle)!.state;
    const first = state.skills[0];
    const edited = {
      ...state,
      skills: [{ ...first, disabledSupportIndices: [0] }, ...state.skills.slice(1)],
    };
    const { xml } = exportPob2XmlDetailed(edited, bundle);
    expect(xml).toMatch(/<Skill [^>]*mainActiveSkill="2"[^>]*mainActiveSkillCalcs="2"/);
    expect(xml).toMatch(/skillId="SupportElementalDischargePlayer"[^>]*enabled="false"/);
  });

  it('tracks the engine-clamped last effect when legacy active indices are above range', () => {
    const group = `<Skill label="Clamped selection" mainActiveSkill="99" mainActiveSkillCalcs="99" enabled="true">
      <Gem nameSpec="Arc" skillId="ArcPlayer" level="20" quality="0" enabled="true"/>
      <Gem nameSpec="Elemental Discharge" skillId="SupportElementalDischargePlayer" level="1" quality="0" enabled="true"/>
      <Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true"/>
    </Skill>`;
    const source = sourceXml.replace(/<Skill label="Totem Spark"[\s\S]*?<\/Skill>/, group);
    const state = parsePob2XmlDetailed(source, bundle)!.state;
    const first = state.skills[0];
    const edited = {
      ...state,
      skills: [{ ...first, disabledSupportIndices: [0] }, ...state.skills.slice(1)],
    };
    const { xml } = exportPob2XmlDetailed(edited, bundle);
    expect(xml).toMatch(/<Skill [^>]*mainActiveSkill="2"[^>]*mainActiveSkillCalcs="2"/);
  });

  it('moves a retained active-granting support node and follows its selected skill identity', () => {
    const group = `<Skill label="Moved grant" mainActiveSkill="2" mainActiveSkillCalcs="2" enabled="true">
      <Gem nameSpec="Arc" skillId="ArcPlayer" level="20" quality="0" enabled="true"/>
      <Gem nameSpec="Elemental Discharge" skillId="SupportElementalDischargePlayer" level="1" quality="0" enabled="true" triggerMarker="keep"/>
      <Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true"/>
      <Gem nameSpec="Pierce III" skillId="SupportPiercePlayerThree" level="1" quality="0" enabled="true"/>
    </Skill>`;
    const source = sourceXml.replace(/<Skill label="Totem Spark"[\s\S]*?<\/Skill>/, group);
    const state = parsePob2XmlDetailed(source, bundle)!.state;
    const first = state.skills[0];
    const edited = {
      ...state,
      skills: [
        { ...first, supportIds: ['SupportPiercePlayerThree', 'SupportElementalDischargePlayer'] },
        ...state.skills.slice(1),
      ],
    };
    const { xml, warnings } = exportPob2XmlDetailed(edited, bundle);
    expect(xml.indexOf('skillId="SupportPiercePlayerThree"')).toBeLessThan(xml.indexOf('skillId="SparkPlayer"'));
    expect(xml.indexOf('skillId="SparkPlayer"')).toBeLessThan(xml.indexOf('skillId="SupportElementalDischargePlayer"'));
    expect(xml).toMatch(/skillId="SupportElementalDischargePlayer"[^>]*triggerMarker="keep"/);
    expect(xml).toMatch(/<Skill [^>]*mainActiveSkill="3"[^>]*mainActiveSkillCalcs="3"/);
    expect(warnings.some((warning) => warning.includes('제거되어'))).toBe(false);
  });

  it('preserves source-only enabled and global attributes on the primary active gem', () => {
    const source = sourceXml.replace(
      'skillId="SummonMetaTotemSpellTotemPlayer" level="15" quality="20" enabled="true"',
      'skillId="SummonMetaTotemSpellTotemPlayer" level="15" quality="20" enabled="false" enableGlobal1="false" enableGlobal2="true"',
    );
    const state = parsePob2XmlDetailed(source, bundle)!.state;
    const first = state.skills[0];
    const edited = { ...state, skills: [{ ...first, quality: 19 }, ...state.skills.slice(1)] };
    const { xml } = exportPob2XmlDetailed(edited, bundle);
    expect(xml).toMatch(/skillId="SummonMetaTotemSpellTotemPlayer"[^>]*quality="19"[^>]*enabled="false"[^>]*enableGlobal1="false"[^>]*enableGlobal2="true"/);
  });

  it('matches legacy nameSpec-only active and support gems without rebuilding the group', () => {
    const source = sourceXml
      .replace(' skillId="SummonMetaTotemSpellTotemPlayer"', '')
      .replace(' skillId="SparkPlayer"', '')
      .replace(' skillId="SupportPiercePlayerThree"', '');
    const state = parsePob2XmlDetailed(source, bundle)!.state;
    expect(state.skills[0].activeSkillId).toBe('SummonMetaTotemSpellTotemPlayer');
    expect(state.skills[0].supportIds).toEqual(['SupportPiercePlayerThree']);
    const first = state.skills[0];
    const edited = { ...state, skills: [{ ...first, quality: 19 }, ...state.skills.slice(1)] };
    const { xml, warnings } = exportPob2XmlDetailed(edited, bundle);
    expect(xml).toContain('variantId="SparkOriginal"');
    expect(xml).toContain('skillId="SupportPiercePlayerThree"');
    expect(warnings.some((warning) => warning.includes('액티브 젬을 바꿔'))).toBe(false);
  });

  it('keeps provenance out of WLP2 but retains it through PoB2 compressed export', async () => {
    const state = imported();
    const wlp2 = encodePob2BuildCode(state);
    expect(decodePob2BuildCode(wlp2)).toEqual(withoutPobImportedXml(state));
    const shared = await importUniversalBuildCode(wlp2, bundle);
    expect(shared?.state.pobImportedXml).toBeUndefined();

    const pob2 = await encodePob2XmlCode(state, bundle);
    const lossless = await importUniversalBuildCode(pob2, bundle);
    expect(lossless?.format).toBe('pob2_code');
    expect(exportPob2XmlDetailed(lossless!.state, bundle).xml).toContain('Hidden Engine Item');
  });
});
