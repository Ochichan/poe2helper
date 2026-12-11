import { createWeaponSet2FromGear } from '../data/poe2ItemCatalog';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState } from '../types/pob2';
import { emptyGearSlot } from './pobItemText';

export type ActiveGearSet = 1 | 2 | 3;

export function hasThirdWeaponSet(state: Pick<Pob2BuildState, 'patchMode' | 'treeVersion' | 'classId' | 'ascendancyId' | 'allocatedNodeIds'>): boolean {
  return (state.patchMode === '1.0' || (!state.patchMode && state.treeVersion === '1_0')) &&
    state.classId === 'Duelist' && state.ascendancyId === 'Master at Arms' && state.allocatedNodeIds.includes('50042');
}

export function activeGearSet(state: Pob2BuildState): ActiveGearSet {
  if (state.activeWeaponSet === 3) return hasThirdWeaponSet(state) ? 3 : 1;
  return state.activeWeaponSet ?? 1;
}

export function emptyThirdWeaponSet() {
  return { weapon: emptyGearSlot('weapon', []), offhand: emptyGearSlot('offhand', []) };
}

export function gearInWeaponSet(state: Pob2BuildState, set: ActiveGearSet) {
  if (set === 3 && hasThirdWeaponSet(state)) return { ...state.gear, ...(state.weaponSet3 ?? emptyThirdWeaponSet()) };
  if (set !== 2 || !state.weaponSet2) return state.gear;
  return {
    ...state.gear,
    weapon: state.weaponSet2Shared?.weapon ? state.gear.weapon : state.weaponSet2.weapon,
    offhand: state.weaponSet2Shared?.offhand ? state.gear.offhand : state.weaponSet2.offhand,
  };
}

export function equipActiveSlot(state: Pob2BuildState, id: GearSlotId, item: EquippedGearSlot): Pob2BuildState {
  const set = activeGearSet(state);
  if (id === 'weapon' || id === 'offhand') {
    if (set === 3) return { ...state, weaponSet3: { ...(state.weaponSet3 ?? emptyThirdWeaponSet()), [id]: item } };
    if (set === 2 && !state.weaponSet2Shared?.[id]) {
      return { ...state, weaponSet2: { ...(state.weaponSet2 ?? createWeaponSet2FromGear(state.gear)), [id]: item } };
    }
  }
  return { ...state, gear: { ...state.gear, [id]: item } };
}
