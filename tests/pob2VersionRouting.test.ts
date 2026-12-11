import { encodePob2BuildCode } from '../src/engine/pob2Engine';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { calculatePob2BuildForRuntime, runtimeBundleForState } from '../src/engine/pob2RuntimeBundle';
import { activePob2XmlCalculationVersion, importUniversalBuildCode } from '../src/engine/pob2XmlCodec';
import type { LoadedPob2Bundle, Pob2CalculationVersion } from '../src/services/pob2DataLoader';
import { invalidatePobPreciseResultCache } from '../src/store/usePobPrecise';
import { createBlankWorkstationBuild, resolveBuildPreset } from '../src/engine/buildPresetEngine';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import { isEmptyGearSlot } from '../src/engine/pobItemText';
import { BUILD_PRESETS } from '../src/data/buildPresets';

const DATA = path.resolve(process.cwd(), 'public', 'data');

function bundle(version: Pob2CalculationVersion): LoadedPob2Bundle {
  const dir = version === '1_0' ? path.join(DATA, 'pob2', '1_0') : DATA;
  return {
    tree: JSON.parse(fs.readFileSync(path.join(dir, 'poe2-tree.json'), 'utf8')),
    gems: JSON.parse(fs.readFileSync(path.join(dir, 'poe2-gems.json'), 'utf8')),
    socketables: JSON.parse(fs.readFileSync(path.join(dir, 'poe2-socketables.json'), 'utf8')),
  };
}

const bundle05 = bundle('0_5');
const bundle10 = bundle('1_0');

describe('version-routed PoB2 runtimes', () => {
  it('opens each release preset with the tree that supplied its allocated node IDs', () => {
    for (const preset of BUILD_PRESETS) {
      const resolved = resolveBuildPreset(bundle10.tree, preset);
      expect(resolved.classFound).toBe(true);
      expect(runtimeBundleForState({ '0_5': bundle05, '1_0': bundle10 }, resolved.state)).toBe(bundle10);
    }
  });

  it.each([bundle05, bundle10])('starts a blank vault entry on its class root, without the example equipment or linked gems', (data) => {
    for (const cls of data.tree.classes) {
      const state = createBlankWorkstationBuild(data.tree, cls.id);
      expect(isCompleteBuildState(state)).toBe(true);
      expect(state.allocatedNodeIds).toEqual([cls.startNodeId]);
      expect(state.activeSkillSetupId).toBe(state.skills[0].id);
      expect(state.skills[0].activeSkillId).toBe('');
      expect(Object.values(state.gear).every(isEmptyGearSlot)).toBe(true);
      expect(state.level).toBe(1);
      expect(runtimeBundleForState({ '0_5': bundle05, '1_0': bundle10 }, state)).toBe(data);
    }
  });
  it('calculates saved and comparison states only with their own runtime version', () => {
    const state05 = createInitialPob2State();
    const state10 = { ...state05, patchMode: '1.0' as const, treeVersion: '1_0' };
    const runtimes = { '0_5': bundle05, '1_0': bundle10 };

    expect(runtimeBundleForState(runtimes, state05)).toBe(bundle05);
    expect(runtimeBundleForState(runtimes, state10)).toBe(bundle10);
    expect(calculatePob2BuildForRuntime(runtimes, state05)?.calculation.completeDpsAvailable).toBe(true);
    expect(calculatePob2BuildForRuntime(runtimes, state10)?.calculation.completeDpsAvailable).toBe(false);
    expect(calculatePob2BuildForRuntime({ '0_5': bundle05 }, state10)).toBeNull();
  });

  it('uses the active XML spec version before normalizing launch classes and gems', async () => {
    const xml = [
      '<PathOfBuilding2>',
      '  <Build level="70" className="Duelist" ascendClassName="Knight"/>',
      '  <Tree activeSpec="2">',
      '    <Spec title="old" treeVersion="0_5" nodes=""/>',
      '    <Spec title="launch" treeVersion="1_0" nodes=""/>',
      '  </Tree>',
      '  <Skills activeSkillSet="1"><SkillSet id="1">',
      '    <Skill><Gem nameSpec="Anchor Drop" skillId="AnchorDropPlayer" level="20" quality="0" enabled="true"/></Skill>',
      '  </SkillSet></Skills>',
      '</PathOfBuilding2>',
    ].join('\n');
    const resolve = vi.fn(async (version: Pob2CalculationVersion) => version === '1_0' ? bundle10 : bundle05);

    expect(activePob2XmlCalculationVersion(xml)).toBe('1_0');
    const imported = await importUniversalBuildCode(xml, bundle05, resolve);
    expect(resolve).toHaveBeenCalledWith('1_0');
    expect(imported?.state).toMatchObject({
      treeVersion: '1_0',
      patchMode: '1.0',
      classId: 'Duelist',
      ascendancyId: 'Knight',
    });
    expect(imported?.state.skills[0]).toMatchObject({ activeSkillId: 'AnchorDropPlayer', nameKo: '닻 낙하' });
  });

  it('resolves a release share code using its own tree while viewing 0.5', async () => {
    const state = { ...createInitialPob2State(), patchMode: '1.0' as const, treeVersion: '1_0',
      classId: 'Duelist', ascendancyId: 'Master at Arms', allocatedNodeIds: ['62386', '635', '36093'],
      variantOverrides: { '635': '19007' },
    };
    const resolve = vi.fn(async () => bundle10);
    const imported = await importUniversalBuildCode(encodePob2BuildCode(state), bundle05, resolve);
    expect(resolve).toHaveBeenCalledWith('1_0');
    expect(imported?.state.variantOverrides).toEqual({ '635': '19007' });
    expect(imported?.state.allocatedNodeIds).toContain('52449');
  });

  it('drops the precise result fingerprint when a runtime becomes unavailable', () => {
    const cache = { current: 'same-build-fingerprint' as string | null };
    invalidatePobPreciseResultCache(cache);
    expect(cache.current).toBeNull();
  });
});
