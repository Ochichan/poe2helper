import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { exportPob2Xml, importUniversalBuildCode, parsePob2XmlDetailed, pob2VerificationBlockers } from '../src/engine/pob2XmlCodec';
import { encodePob2BuildCode } from '../src/engine/pob2Engine';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

const data = (k: string) => JSON.parse(readFileSync(`public/data/pob2/1_0/poe2-${k}.json`, 'utf8'));
const bundle: LoadedPob2Bundle = { tree: data('tree'), gems: data('gems'), socketables: data('socketables') };
const xml = `<PathOfBuilding2><Build className="Witch" level="90" mainSocketGroup="2"/>
<Tree><Spec treeVersion="1_0" classId="1" ascendClassId="1" nodes="24135,34419"/></Tree>
<Skills><Skill enabled="true"><Gem skillId="ArcPlayer" enabled="false"/></Skill>
<Skill enabled="true" mainActiveSkill="2" mainActiveSkillCalcs="3" includeInFullDPS="true" groupCount="2" set1="true" set2="false" set3="true">
<Gem skillId="MetaCastOnElementalAilmentPlayer"/>
<Gem skillId="CometPlayer" level="19" quality="14" corruptLevel="1" skillPart="2"><StatSetIndex grantedEffect="CometPlayer" index="2"/></Gem>
<Gem skillId="SupportRapidCastingPlayer" enabled="false"/>
<Gem skillId="CometPlayer" level="18" enabled="false"/>
</Skill>
<Skill source="Tree:34419" enabled="false"><Gem skillId="PyromanticPactPlayer"/></Skill></Skills>
<Config activeConfigSet="2"><ConfigSet id="1"/><ConfigSet id="2">
<CustomModifierBlock title="A &amp; B" enabled="true">+100 to maximum Mana</CustomModifierBlock>
<CustomModifierBlock title="X" enabled="false">1 &lt; 2 &amp; 3</CustomModifierBlock>
</ConfigSet></Config></PathOfBuilding2>`;

describe('PoB2 trigger and modifier fidelity', () => {
  it('retains socket order, duplicate spells and disabled/granted state through code, WLP2 and XML', async () => {
    const input = await importUniversalBuildCode(deflateSync(xml).toString('base64url'), bundle);
    expect(input?.state.skills[1]).toMatchObject({
      supportIds: ['CometPlayer','SupportRapidCastingPlayer','CometPlayer'], linkedActiveIndices: [0,2],
      mainActiveSkill: 2, mainActiveSkillCalcs: 3, disabledSupportIndices: [1,2],
      supportLevels: [19,20,18], supportQualities: [14,0,0], supportCorruptLevels: [1,0,0],
      allowedWeaponSets: [1,3], includeInFullDps: true, dpsCount: 2,
    });
    const saved = await importUniversalBuildCode(encodePob2BuildCode(input!.state), bundle);
    const out = exportPob2Xml(saved!.state, bundle);
    expect(out.match(/source="Tree:34419"/g)).toHaveLength(1);
    expect(out).toContain('title="A &amp; B" enabled="true">+100 to maximum Mana');
    expect(out).toContain('title="X" enabled="false">1 &lt; 2 &amp; 3');
    const again = parsePob2XmlDetailed(out, bundle)!.state;
    expect(again.skills[0].activeGemEnabled).toBe(false);
    expect(again.grantedSkills?.[0].enabled).toBe(false);
    expect(again.skills[1]).toMatchObject({ linkedActiveIndices:[0,2], linkedGemSettings: { 0: {skillPart:2,statSet:2} } });
    expect(pob2VerificationBlockers(again)).toEqual([]);
  });

  it('preserves empty sockets between spells without reordering the selection', () => {
    const state = parsePob2XmlDetailed(xml, bundle)!.state;
    const group = state.skills[1];
    group.supportIds[1] = '';
    group.disabledSupportIndices = [2];
    const again = parsePob2XmlDetailed(exportPob2Xml(state, bundle), bundle)!.state;
    expect(again.skills[1]).toMatchObject({
      supportIds: ['CometPlayer', '', 'CometPlayer'], linkedActiveIndices: [0, 2],
      disabledSupportIndices: [2], mainActiveSkill: 2,
    });
  });

  it('keeps clipped input editable but blocks verification even after saving', async () => {
    const broken = xml.replace('+100 to maximum Mana', 'A'.repeat(100_000)).replace('mainActiveSkill="2"', 'mainActiveSkill="999"');
    const state = parsePob2XmlDetailed(broken, bundle)!.state;
    expect(isCompleteBuildState(state)).toBe(true);
    const saved = await importUniversalBuildCode(encodePob2BuildCode(state), bundle);
    expect(saved?.state.formatDiagnostics?.inputLosses?.map(x => x.scope)).toEqual(expect.arrayContaining(['skills','config']));
    expect(pob2VerificationBlockers(saved!.state).length).toBeGreaterThan(0);
    expect(isCompleteBuildState({...state, customModifierBlocks:[{title:'x',enabled:true,text:'x'.repeat(100_000)}]})).toBe(false);
  });
});
