import type { Pob2BuildState, Pob2GemsData, SkillLinkSetup } from '../types/pob2';

import { isEmptyGearSlot } from './pobItemText';

export type WeaponSet = 1 | 2;

const bothOnly = new Set(['BlinkReservationPlayer', 'ConvalescencePlayer', 'SacrificePlayer']);

export function skillRequiresBothSets(skill: SkillLinkSetup): boolean {
  return bothOnly.has(skill.activeSkillId);
}

export function skillAvailableInSet(skill: SkillLinkSetup, set: WeaponSet, state?: Pob2BuildState): boolean {
  if (!skill.enabled || skill.weaponSetExcluded) return false;
  if (skill.grantedWeaponSet && skill.grantedWeaponSet !== set &&
      (skill.grantedBySlot === 'weapon' || skill.grantedBySlot === 'offhand') &&
      !state?.weaponSet2Shared?.[skill.grantedBySlot]) return false;
  return skill.weaponSet === undefined || skill.weaponSet === 'both' || skill.weaponSet === set;
}

// Match only identified base types. The pinned PoB engine resolves unknown bases,
// granted skills, transformed attacks and special unarmed rules during verification.
export function skillWeaponCompatible(state: Pob2BuildState, set: WeaponSet, types?: string[], bases?: Record<string, string>): boolean {
  if (!types?.length || !bases) return true;
  const slots = (['weapon', 'offhand'] as const).map(slot =>
    set === 2 && state.weaponSet2 && !state.weaponSet2Shared?.[slot] ? state.weaponSet2[slot] : state.gear[slot]);
  const equipped = slots.filter(slot => !isEmptyGearSlot(slot));
  if (!equipped.length) return true;
  if (types.includes('Talisman') || types.includes('None')) return true;
  return equipped.some(slot => {
    const type = bases[slot.baseType.toLowerCase()];
    return !type || types.includes(type);
  });
}

/** Fix the equipment and skill for one scenario without changing the user's active build. */
export function weaponSetScenario(base: Pob2BuildState, set: WeaponSet, setupId?: string, gems?: Pob2GemsData): Pob2BuildState {
  const eligible = base.skills.filter(skill => skillAvailableInSet(skill, set, base) &&
    skillWeaponCompatible(base, set, gems?.activeSkills.find(g => g.id === skill.activeSkillId)?.weaponTypes, gems?.weaponTypesByBase));
  const selected = setupId !== undefined
    ? eligible.find(skill => skill.id === setupId)
    : eligible.find(skill => skill.id === base.activeSkillSetupId)
      ?? eligible.find(skill => skill.weaponSet === set)
      ?? eligible[0];
  if (setupId !== undefined && !selected) throw new Error(`무기 세트 ${set}에서 스킬 설정 '${setupId}'을 사용할 수 없습니다.`);
  return { ...base, activeWeaponSet: set, activeSkillSetupId: selected?.id ?? '' };
}
