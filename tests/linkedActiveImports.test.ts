import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseOfficialBuildJson } from '../src/engine/buildCalcEngine';
import { officialGuideFromImport, officialGuideFromWorkstation, workstationFromGuide } from '../src/engine/guideExport';
import type { ImportedGuide } from '../src/engine/guideImportEngine';
import { importOfficialCharacterJson } from '../src/engine/officialCharacterImport';
import { buildStateFromOfficialBuild } from '../src/engine/universalImport';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

const releaseData = (name: string) => JSON.parse(readFileSync(`public/data/pob2/1_0/poe2-${name}.json`, 'utf8'));
const releaseBundle: LoadedPob2Bundle = {
  tree: releaseData('tree'),
  gems: releaseData('gems'),
  socketables: releaseData('socketables'),
};

const properties = [{ name: 'Level', values: [['20', 0]] }];
interface FixtureGem {
  id: string;
  baseType: string;
  typeLine: string;
  baseTypeId?: string;
  properties: typeof properties;
  socketedItems: FixtureGem[];
}
const gem = (id: string, baseType: string, baseTypeId?: string): FixtureGem => ({
  id, baseType, typeLine: baseType, ...(baseTypeId ? { baseTypeId } : {}), properties, socketedItems: [],
});

function officialCharacter(skills: unknown[]) {
  return JSON.stringify({
    character: {
      name: 'LinkedSpells',
      class: 'Master at Arms',
      level: 80,
      equipment: [],
      jewels: [],
      skills,
      passives: { hashes: [], specialisations: { set1: [], set2: [], set3: [] } },
    },
  });
}

describe('linked active gem import and .build preservation', () => {
  it('keeps a socketed spell in an official CoA group and resolves the official CoC alias', async () => {
    const coa = gem(
      'coa',
      'Cast on Elemental Ailment',
      'Metadata/Items/Gems/SkillGemCastOnElementalAilment',
    );
    coa.socketedItems = [
      gem('comet', 'Comet', 'Metadata/Items/Gems/SkillGemComet'),
      gem('rapid', 'Rapid Casting I', 'Metadata/Items/Gems/SupportGemArcaneTempo'),
    ];
    const coc = gem(
      'coc',
      'Cast on Critical',
      'Metadata/Items/Gems/SkillGemCastOnCritical',
    );

    const result = await importOfficialCharacterJson(officialCharacter([coa, coc]), releaseBundle);

    expect(result.state.skills).toEqual(expect.arrayContaining([
      expect.objectContaining({
        activeSkillId: 'MetaCastOnElementalAilmentPlayer',
        supportIds: ['CometPlayer', 'SupportRapidCastingPlayer'],
        linkedActiveIndices: [0],
        supportLevels: [20, 20],
      }),
      expect.objectContaining({ activeSkillId: 'MetaCastOnCritPlayer' }),
    ]));
    expect(result.state.formatDiagnostics).toBeUndefined();
  });

  it('records an ambiguous official socket as a durable, blocking input loss', async () => {
    const coa = gem(
      'coa-loss',
      'Cast on Elemental Ailment',
      'Metadata/Items/Gems/SkillGemCastOnElementalAilment',
    );
    coa.socketedItems = [gem('ambiguous', 'Spark')];

    const result = await importOfficialCharacterJson(officialCharacter([coa]), releaseBundle);

    expect(result.state.skills[0].supportIds).toEqual(['']);
    expect(result.state.formatDiagnostics?.inputLosses).toEqual([
      expect.objectContaining({ groupId: 'official-release-skill-1', gemId: 'Spark', scope: 'skills' }),
    ]);
    expect(result.state.formatDiagnostics?.inputLosses?.[0].reason).toContain('하나로 식별하지 못해');
    expect(result.state.formatDiagnostics?.verificationBlockedReasons?.join(' ')).toContain('원본 스킬 입력');
  });

  it('imports and exports linked active spells in official .build support_skills', () => {
    const guide = parseOfficialBuildJson(JSON.stringify({
      name: 'CoC linked spell',
      skills: [{
        id: 'Metadata/Items/Gems/SkillGemCastOnCritical',
        support_skills: [
          'Metadata/Items/Gems/SkillGemComet',
          'Metadata/Items/Gems/SkillGemFutureAmbiguous',
        ],
      }],
    }))!;

    const imported = buildStateFromOfficialBuild(guide, releaseBundle);

    expect(imported.state.skills[0]).toMatchObject({
      activeSkillId: 'MetaCastOnCritPlayer',
      supportIds: ['CometPlayer', ''],
      linkedActiveIndices: [0],
    });
    expect(imported.state.formatDiagnostics?.inputLosses).toEqual([
      expect.objectContaining({
        groupId: 'build-skill-0-MetaCastOnCritPlayer',
        gemId: 'Metadata/Items/Gems/SkillGemFutureAmbiguous',
        scope: 'skills',
      }),
    ]);

    const exported = officialGuideFromWorkstation({
      ...imported.state,
    }, releaseBundle);
    expect(exported.guide.skills).toEqual([
      expect.objectContaining({
        id: 'Metadata/Items/Gems/SkillGemCastOnCritical',
        support_skills: ['Metadata/Items/Gems/SkillGemComet'],
      }),
    ]);
    expect(exported.warnings).toContainEqual(expect.stringContaining('원본 입력 손실'));
  });

  it('keeps a linked active as a socket when exporting a parsed guide', () => {
    const guide: ImportedGuide = {
      dataVersion: '1_0',
      title: 'CoA guide',
      classId: 'Witch',
      ascendancyId: null,
      body: '',
      passives: [],
      options: [],
      glossary: [],
      stages: [{
        id: 'endgame', title: 'Endgame', minLevel: 1, maxLevel: 100,
        gems: [
          { key: 'coa', id: 'MetaCastOnElementalAilmentPlayer', nameEn: 'Cast on Elemental Ailment', nameKo: '원소 상태 이상 시 시전', kind: 'active', linkedTo: null },
          { key: 'comet', id: 'CometPlayer', nameEn: 'Comet', nameKo: '혜성', kind: 'active', linkedTo: 'MetaCastOnElementalAilmentPlayer' },
          { key: 'rapid', id: 'SupportRapidCastingPlayer', nameEn: 'Rapid Casting I', nameKo: '빠른 시전 I', kind: 'support', linkedTo: 'MetaCastOnElementalAilmentPlayer' },
        ],
      }],
    };

    const exported = officialGuideFromImport(guide, 'Witch', '', releaseBundle.gems.guideGemIds);
    expect(exported.skills).toEqual([
      expect.objectContaining({
        id: 'Metadata/Items/Gems/SkillGemCastOnElementalAilment',
        support_skills: [
          expect.objectContaining({ id: 'Metadata/Items/Gems/SkillGemComet' }),
          expect.objectContaining({ id: 'Metadata/Items/Gems/SupportGemArcaneTempo' }),
        ],
      }),
    ]);
    expect(workstationFromGuide(guide, 'endgame', 'Witch', releaseBundle)?.skills[0]).toMatchObject({
      activeSkillId: 'MetaCastOnElementalAilmentPlayer',
      supportIds: ['CometPlayer', 'SupportRapidCastingPlayer'],
      linkedActiveIndices: [0],
    });
  });
});
