import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  OFFICIAL_LAUNCH_GEMS,
  OFFICIAL_LAUNCH_SKILL_GEMS,
  OFFICIAL_LAUNCH_SUPPORT_GEMS,
} from '../src/data/officialLaunchGemCatalog';
import { parseOfficialBuildJson, serializeOfficialBuildJson } from '../src/engine/buildCalcEngine';
import { appendOfficialLaunchGem } from '../src/engine/officialBuildGemEditor';
import { officialGuideFromImport, workstationFromGuide } from '../src/engine/guideExport';
import { parseBuildGuide } from '../src/engine/guideImportEngine';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import { OfficialBuildV1Editor } from '../src/views/OfficialBuildV1Editor';

const data = (name: string) => JSON.parse(readFileSync(`public/data/poe2-${name}.json`, 'utf8'));
const bundle: LoadedPob2Bundle = { tree: data('tree'), gems: data('gems'), socketables: data('socketables') };
const craftDb = data('craft-db');

describe('GGG post 1420 launch gems in official .build guides', () => {
  it('exposes all 149 exact metadata paths without inventing display names', () => {
    expect(OFFICIAL_LAUNCH_GEMS).toHaveLength(149);
    expect(OFFICIAL_LAUNCH_SKILL_GEMS).toHaveLength(57);
    expect(OFFICIAL_LAUNCH_SUPPORT_GEMS).toHaveLength(92);
    expect(new Set(OFFICIAL_LAUNCH_GEMS.map((gem) => gem.id)).size).toBe(149);
    expect(OFFICIAL_LAUNCH_SKILL_GEMS[0]).toMatchObject({
      id: 'Metadata/Items/Gems/SkillGemSoulExtraction',
      name: 'Metadata/Items/Gems/SkillGemSoulExtraction',
      literal: 'Metadata/Items/Gems/SkillGemSoulExtraction',
    });
    expect(OFFICIAL_LAUNCH_SUPPORT_GEMS).toContainEqual(expect.objectContaining({
      id: 'Metadata/Items/Gems/SupportGemSearingFlameThree',
      name: 'Metadata/Items/Gems/SupportGemSearingFlameThree',
      literal: 'Metadata/Items/Gems/SupportGemSearingFlameThree',
    }));
    for (const gem of OFFICIAL_LAUNCH_GEMS) {
      expect(gem.name).toBe(gem.id);
      expect(gem.literal).toBe(gem.id);
      expect(gem).not.toHaveProperty('displayName');
    }
  });

  it('keeps existing and unknown IDs while a user adds a launch skill and support and reimports the export', () => {
    const unknownSkill = 'Metadata/Items/Gems/SkillGemFutureUnknown';
    const unknownSupport = 'Metadata/Items/Gems/SupportGemFutureUnknown';
    const imported = parseOfficialBuildJson(JSON.stringify({
      name: 'Launch roundtrip',
      skills: [{ id: unknownSkill, support_skills: [unknownSupport] }],
    }))!;
    const activeId = 'Metadata/Items/Gems/SkillGemSoulExtraction';
    const supportId = 'Metadata/Items/Gems/SupportGemSearingFlameThree';
    const withSkill = appendOfficialLaunchGem(imported, activeId);
    const edited = appendOfficialLaunchGem(withSkill!, supportId, 1);
    expect(edited).not.toBeNull();

    const output = JSON.parse(serializeOfficialBuildJson({ ...edited!, name: 'Edited launch guide' }));
    expect(output.skills).toEqual([
      { id: unknownSkill, support_skills: [unknownSupport] },
      { id: activeId, support_skills: [supportId] },
    ]);
    expect(parseOfficialBuildJson(JSON.stringify(output))?.skills).toEqual(output.skills);
  });

  it('renders the normal guide editor entry point with exact launch gem literals', () => {
    const html = renderToStaticMarkup(<OfficialBuildV1Editor
      guide={parseOfficialBuildJson('{"name":"UI guide","skills":["Metadata/Items/Gems/SkillGemSpark"]}')!}
      onChange={() => {}}
    />);
    expect(html).toContain('공식 1.0 신규 젬 추가');
    expect(html).toContain('스킬 젬 57');
    expect(html).toContain('보조 젬 92');
    expect(html).toContain('Metadata/Items/Gems/SkillGemSoulExtraction');
    expect(html).toContain('Metadata/Items/Gems/SupportGemSearingFlameThree');
  });

  it('imports and links exact pasted metadata paths for .build export but excludes them from PoB calculation', () => {
    const activeId = 'Metadata/Items/Gems/SkillGemSoulExtraction';
    const supportId = 'Metadata/Items/Gem/SupportGemDeatheater';
    const guide = parseBuildGuide(`Sorceress\nSkills\n${activeId} - ${supportId}`, bundle, craftDb);
    expect(guide.stages[0].gems.map((gem) => [gem.id, gem.linkedTo])).toEqual([
      [activeId, null], [supportId, activeId],
    ]);
    expect(officialGuideFromImport(guide, 'Sorceress', '').skills).toEqual([
      expect.objectContaining({
        id: activeId,
        support_skills: [expect.objectContaining({ id: supportId })],
      }),
    ]);
    expect(workstationFromGuide(guide, guide.stages[0].id, 'Sorceress', bundle)).toBeNull();
  });

  it('keeps supported gems calculable in a mixed pasted guide without leaking catalog-only gems into PoB', () => {
    const activeId = 'Metadata/Items/Gems/SkillGemSoulExtraction';
    const supportId = 'Metadata/Items/Gem/SupportGemDeatheater';
    const guide = parseBuildGuide(
      `Sorceress\nSkills\nSpark - Rapid Casting I\n${activeId} - ${supportId}`,
      bundle,
      craftDb,
    );
    const official = officialGuideFromImport(guide, 'Sorceress', '');
    expect(official.skills?.map((skill) => typeof skill === 'string' ? skill : skill.id)).toEqual([
      'Metadata/Items/Gems/SkillGemSpark', activeId,
    ]);
    const workstation = workstationFromGuide(guide, guide.stages[0].id, 'Sorceress', bundle);
    expect(workstation?.skills).toHaveLength(1);
    expect(workstation?.skills[0]).toMatchObject({
      activeSkillId: 'SparkPlayer',
      supportIds: ['SupportRapidCastingPlayer'],
    });
  });
});
