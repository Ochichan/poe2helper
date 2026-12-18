import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State, createFreshAppStartupPob2State, createInitialPob2State } from '../src/data/pob2Defaults';
import {
  activePob2XmlCalculationVersion,
  exportPob2XmlDetailed,
  inspectPob2TreeVersionInput,
  parsePob2XmlDetailed,
  pob2VerificationBlockers,
} from '../src/engine/pob2XmlCodec';
import { snapshotActivePob2TreeSpec, switchPob2TreeSpecState, validatePob2TreeSpec } from '../src/engine/pob2TreeSpecs';
import { describePob2TreeCandidate, inspectOfficialCharacterTreeEvidence } from '../src/engine/pob2TreeVersions';
import type { LoadedPob2Bundle, Pob2CalculationVersion } from '../src/services/pob2DataLoader';

const DATA = path.resolve(process.cwd(), 'public', 'data');
function bundle(version: Pob2CalculationVersion): LoadedPob2Bundle {
  const dir = version === '1_0' ? path.join(DATA, 'pob2', '1_0') : DATA;
  return {
    tree: JSON.parse(fs.readFileSync(path.join(dir, 'poe2-tree.json'), 'utf8')),
    gems: JSON.parse(fs.readFileSync(path.join(dir, 'poe2-gems.json'), 'utf8')),
    socketables: JSON.parse(fs.readFileSync(path.join(dir, 'poe2-socketables.json'), 'utf8')),
  };
}
const legacy = bundle('0_5');
const release = bundle('1_0');

describe('passive tree version ownership', () => {
  it('defaults only new app workspaces to 1.0 and leaves legacy fixture state versionless', () => {
    expect(createFreshAppStartupPob2State()).toMatchObject({ patchMode: '1.0', treeVersion: '1_0' });
    expect(createAppStartupPob2State().treeVersion).toBeUndefined();
    expect(createInitialPob2State().treeVersion).toBeUndefined();
  });

  it('uses only 1.0 catalogue gems and known 1.0 nodes in the fresh starter', () => {
    const state = createFreshAppStartupPob2State();
    const gemIds = new Set([
      ...release.gems.activeSkills.map((gem) => gem.id),
      ...release.gems.supportGems.map((gem) => gem.id),
    ]);
    expect(state.skills.flatMap((setup) => [setup.activeSkillId, ...setup.supportIds]).filter((id) => !gemIds.has(id))).toEqual([]);
    expect(state.skills.some((setup) => setup.supportIds.includes('SupportElementalPenetrationPlayer'))).toBe(true);
    expect(exportPob2XmlDetailed(state, release).warnings).toEqual([]);
  });

  it('routes an explicitly selected active spec before every inactive spec', () => {
    const xml = '<PathOfBuilding2><Tree activeSpec="2"><Spec treeVersion="0_5"/><Spec treeVersion="1_0"/></Tree></PathOfBuilding2>';
    expect(activePob2XmlCalculationVersion(xml)).toBe('1_0');
  });

  it('keeps a modern unversioned spec ambiguous and previews both numeric-ID meanings', async () => {
    const xml = '<PathOfBuilding2><Build className="Witch" ascendClassName="Infernalist"/><Tree><Spec title="Pact" nodes="34419,13174,24135"/></Tree></PathOfBuilding2>';
    expect(activePob2XmlCalculationVersion(xml)).toBeNull();
    const inspection = await inspectPob2TreeVersionInput(xml);
    expect(inspection).toMatchObject({ ambiguous: true, explicitVersion: null, title: 'Pact' });
    expect(describePob2TreeCandidate(inspection!, '0_5', legacy, release)).toContain('34419 Grinning Immolation');
    expect(describePob2TreeCandidate(inspection!, '1_0', release, legacy)).toContain('34419 Pyromantic Pact');

    expect(parsePob2XmlDetailed(xml, legacy)?.state).toMatchObject({ treeVersion: '0_5', patchMode: '0.5' });
    expect(parsePob2XmlDetailed(xml, release)?.state).toMatchObject({ treeVersion: '1_0', patchMode: '1.0' });
  });

  it('treats the old app XML root as an implied legacy version, not an ambiguous modern file', async () => {
    const xml = '<PathOfBuilding><Tree><Spec classId="4" ascendClassId="1" nodes="34419"/></Tree></PathOfBuilding>';
    expect(activePob2XmlCalculationVersion(xml)).toBe('0_5');
    expect(await inspectPob2TreeVersionInput(xml)).toMatchObject({ ambiguous: false, explicitVersion: '0_1' });
  });

  it('uses only official character passive metadata as patch evidence', () => {
    expect(inspectOfficialCharacterTreeEvidence(JSON.stringify({
      metadata: { version: '0.5' },
      character: { class: 'Infernalist', passives: {
        hashes: [34419], specialisations: { set2: [13174] }, metadata: { version: '1_0' },
      } },
    }))).toEqual({ explicitVersion: '1_0', className: 'Infernalist', nodeIds: ['34419', '13174'] });
    const ambiguous = inspectOfficialCharacterTreeEvidence(JSON.stringify({
      version: '1.0',
      character: { class: 'Infernalist', passive_skills: { hashes: [34419], specialisations: { set1: [13174] } } },
    }));
    expect(ambiguous).toEqual({ explicitVersion: null, className: 'Infernalist', nodeIds: ['34419', '13174'] });
    expect(inspectOfficialCharacterTreeEvidence(JSON.stringify({
      character: { class: 'Infernalist', passive_skills: { hashes: [34419], metadata: { version: '1.0.0' } } },
    }))).toMatchObject({ explicitVersion: '1_0' });
    expect(inspectOfficialCharacterTreeEvidence(JSON.stringify({
      character: { class: 'Infernalist', passive_skills: { metadata: { version: '0.5.0' } } },
    }))).toMatchObject({ explicitVersion: '0_5' });
  });

  it('blocks on active-tree diagnostics only and revalidates an inactive mixed-version spec separately', () => {
    const xml = [
      '<PathOfBuilding2><Build className="Witch" ascendClassName="Infernalist"/><Tree activeSpec="2">',
      '<Spec title="old" treeVersion="0_5" nodes="34419"><WeaponSet1 nodes="13174"/><WeaponSet2 nodes="13174"/></Spec>',
      '<Spec title="new" treeVersion="1_0" nodes="34419"/>',
      '</Tree></PathOfBuilding2>',
    ].join('');
    const imported = parsePob2XmlDetailed(xml, release)!;
    expect(imported.state.treeVersion).toBe('1_0');
    expect(pob2VerificationBlockers(imported.state)).toEqual([]);
    const old = imported.state.treeSpecs![0];
    expect(old.formatDiagnostics?.duplicateNodeIds).toEqual(['13174']);
    expect(validatePob2TreeSpec(old, legacy)?.verificationBlockedReasons).toEqual([
      expect.stringContaining('중복된 패시브 ID'),
    ]);
  });

  it('snapshots top-level edits before leaving the active spec', () => {
    const state = {
      ...createFreshAppStartupPob2State(),
      allocatedNodeIds: ['34419'],
      socketedJewels: { '100': 'jewel' },
      formatDiagnostics: {
        source: 'official_character' as const,
        inputLosses: [{ groupId: '2', scope: 'skills' as const, reason: 'lost' }],
        verificationBlockedReasons: [
          '원본에 passives가 없어 패시브 배분과 퀘스트 보상을 확인할 수 없습니다.',
          '현재 트리에 없는 패시브 ID가 3개 있습니다.',
        ],
      },
    };
    const snapshot = snapshotActivePob2TreeSpec(state, {
      id: 'active', nameKo: 'Active', allocatedNodeIds: [], socketedJewels: {}, treeVersion: '0_5',
    });
    expect(snapshot).toMatchObject({ treeVersion: '1_0', allocatedNodeIds: ['34419'], socketedJewels: { '100': 'jewel' } });
    expect(snapshot.formatDiagnostics?.inputLosses).toHaveLength(1);
  });

  it('switches mixed versions with the target bundle, preserves outgoing edits, and carries only input losses', () => {
    const state = {
      ...createAppStartupPob2State(),
      treeVersion: '0_5',
      patchMode: '0.5' as const,
      allocatedNodeIds: ['34419'],
      treeSpecs: [
        { id: 'old', nameKo: 'Old', treeVersion: '0_5', allocatedNodeIds: [], socketedJewels: {} },
        { id: 'new', nameKo: 'New', treeVersion: '1_0', allocatedNodeIds: ['9999999999'], socketedJewels: {} },
      ],
      activeTreeSpecId: 'old',
      formatDiagnostics: {
        source: 'official_character' as const,
        inputLosses: [{ groupId: '2', scope: 'skills' as const, reason: 'lost' }],
        verificationBlockedReasons: [
          '원본에 passives가 없어 패시브 배분과 퀘스트 보상을 확인할 수 없습니다.',
          '현재 트리에 없는 패시브 ID가 3개 있습니다.',
        ],
      },
    };
    const switched = switchPob2TreeSpecState(state, 'new', release);
    expect(switched).toMatchObject({ treeVersion: '1_0', patchMode: '1.0', allocatedNodeIds: ['9999999999'] });
    expect(switched.treeSpecs![0].allocatedNodeIds).toEqual(['34419']);
    expect(switched.formatDiagnostics?.unknownNodeIds).toEqual(['9999999999']);
    expect(switched.formatDiagnostics?.inputLosses).toHaveLength(1);
    expect(switched.formatDiagnostics?.verificationBlockedReasons).toEqual(expect.arrayContaining([
      '원본에 passives가 없어 패시브 배분과 퀘스트 보상을 확인할 수 없습니다.',
      '현재 트리에 없는 패시브 ID가 1개 있습니다.',
    ]));
    expect(switched.formatDiagnostics?.verificationBlockedReasons).not.toContain('현재 트리에 없는 패시브 ID가 3개 있습니다.');

    const returned = switchPob2TreeSpecState(switched, 'old', legacy);
    expect(returned).toMatchObject({ treeVersion: '0_5', patchMode: '0.5', allocatedNodeIds: ['34419'] });
    expect(returned.formatDiagnostics).toMatchObject({ inputLosses: [expect.objectContaining({ reason: 'lost' })] });
    expect(returned.formatDiagnostics?.unknownNodeIds).toBeUndefined();
    expect(returned.formatDiagnostics?.verificationBlockedReasons).toEqual([
      '원본에 passives가 없어 패시브 배분과 퀘스트 보상을 확인할 수 없습니다.',
    ]);
  });
});
