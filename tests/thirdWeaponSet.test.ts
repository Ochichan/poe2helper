import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { activeGearSet, emptyThirdWeaponSet, equipActiveSlot, gearInWeaponSet, hasThirdWeaponSet } from '../src/engine/activeGear';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import { exportPob2Xml, parsePob2Xml } from '../src/engine/pob2XmlCodec';
import { skillAvailableInSet } from '../src/engine/weaponSetScenario';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';

const load = (file: string) => JSON.parse(fs.readFileSync('public/data/pob2/1_0/poe2-' + file + '.json', 'utf8'));
const bundle: LoadedPob2Bundle = { tree: load('tree'), gems: load('gems'), socketables: load('socketables') };

function master(): Pob2BuildState {
  const base = createAppStartupPob2State();
  return { ...base, patchMode: '1.0', treeVersion: '1_0', classId: 'Duelist', ascendancyId: 'Master at Arms',
    allocatedNodeIds: ['62386', '50042'], activeWeaponSet: 3, socketedJewels: {}, weaponSetNodes: undefined,
    treeSpecs: undefined, activeTreeSpecId: undefined,
    skills: [{ id: 'cyclone', nameKo: 'Cyclone', activeSkillId: 'CyclonePlayer', supportIds: [], linkSockets: 2,
      quality: 0, gemLevel: 1, enabled: true, weaponSet: 3 }], activeSkillSetupId: 'cyclone',
  };
}

describe('Manifold Master equipment and skill sets', () => {
  it('requires both the matching ascendancy and its allocated notable for every release class', () => {
    for (const cls of bundle.tree.classes) for (const asc of cls.ascendancies) {
      const state = { ...master(), classId: cls.id, ascendancyId: asc.id };
      const unlocked = cls.id === 'Duelist' && asc.id === 'Master at Arms';
      expect(hasThirdWeaponSet(state)).toBe(unlocked);
      expect(activeGearSet(state)).toBe(unlocked ? 3 : 1);
    }
    expect(hasThirdWeaponSet({ ...master(), allocatedNodeIds: [] })).toBe(false);
    expect(hasThirdWeaponSet({ ...master(), patchMode: '0.5' })).toBe(false);
  });

  it('round-trips each exported class and ascendancy through release XML', () => {
    for (const cls of bundle.tree.classes) for (const asc of cls.ascendancies) {
      const state = { ...master(), classId: cls.id, ascendancyId: asc.id, allocatedNodeIds: asc.startNodeId ? [asc.startNodeId] : [], activeWeaponSet: 1 as const };
      const imported = parsePob2Xml(exportPob2Xml(state, bundle), bundle);
      expect([imported?.classId, imported?.ascendancyId]).toEqual([cls.id, asc.id]);
    }
  });

  it('writes only to the active weapon pair and saves the third item and selected set in native XML', () => {
    const initial = master();
    expect(gearInWeaponSet(initial, 3).weapon).toEqual(emptyThirdWeaponSet().weapon);
    const sword = { ...initial.gear.weapon, baseType: 'Gothic Sword', nameKo: 'Gothic Sword', rawText: undefined };
    const equipped = equipActiveSlot(initial, 'weapon', sword);
    expect(equipped.gear).toBe(initial.gear);
    expect(gearInWeaponSet(equipped, 3).weapon).toEqual(sword);
    expect(isCompleteBuildState(equipped)).toBe(true);
    const xml = exportPob2Xml(equipped, bundle);
    expect(xml).toContain('name="Weapon 1 Set 3"');
    expect(xml).toContain('gemId="Metadata/Items/Gems/SkillGemCyclone"');
    const read = parsePob2Xml(xml, bundle)!;
    expect(read.activeWeaponSet).toBe(3);
    expect(read.weaponSet3?.weapon.baseType).toBe('Gothic Sword');
    expect(read.skills[0].weaponSet).toBe(3);
    expect(gearInWeaponSet({ ...equipped, allocatedNodeIds: [] }, activeGearSet({ ...equipped, allocatedNodeIds: [] })).weapon).toBe(initial.gear.weapon);
  });

  it('preserves all eight native skill masks across export and import', () => {
    const state = master();
    for (let mask = 0; mask < 8; mask++) {
      const sets = ([1, 2, 3] as const).filter(set => mask & (1 << (set - 1)));
      const build = { ...state, skills: [{ ...state.skills[0], allowedWeaponSets: sets }] };
      const read = parsePob2Xml(exportPob2Xml(build, bundle), bundle)!;
      expect(([1, 2, 3] as const).filter(set => skillAvailableInSet(read.skills[0], set, read))).toEqual(sets);
    }
  });
});
