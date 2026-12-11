import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { displayedEquipmentDefences } from '../src/engine/displayedEquipmentDefences';
import { emptyGearSlot, gearSlotFromPobItemText } from '../src/engine/pobItemText';
import type { GearSlotId, Pob2BuildState } from '../src/types/pob2';

const SLOT_IDS: GearSlotId[] = [
  'weapon', 'offhand', 'helmet', 'body_armour', 'gloves', 'boots', 'amulet', 'ring_1', 'ring_2', 'belt',
];

function emptyBuild(): Pob2BuildState {
  const state = createInitialPob2State();
  for (const id of SLOT_IDS) state.gear[id] = emptyGearSlot(id, state.gear[id].runeSlotKeys);
  state.patchMode = '1.0';
  return state;
}

describe('displayed equipped-item defences', () => {
  it('sums only the displayed fields parsed from actual local armour and shield examples', () => {
    const state = emptyBuild();
    state.gear.body_armour = gearSlotFromPobItemText('body_armour', `Item Class: Body Armours
Rarity: NORMAL
Ancient Mail
Armour: 273
Energy Shield: 76
Item Level: 1
Implicits: 0`);
    state.gear.offhand = gearSlotFromPobItemText('offhand', `Item Class: Tower Shields
Rarity: NORMAL
Splintered Tower Shield
Armour: 18
Item Level: 1
Implicits: 0`);

    expect(displayedEquipmentDefences(state)).toMatchObject({
      activeWeaponSet: 1,
      totals: { armour: 291, evasion: 0, energyShield: 76, runicWard: 0 },
      equippedSlotCount: 2,
      confirmedSlotCount: 2,
      emptySlotIds: ['weapon', 'helmet', 'gloves', 'boots', 'amulet', 'ring_1', 'ring_2', 'belt'],
      unconfirmedSlotIds: [],
      rows: [
        { slotId: 'offhand', itemLabel: 'Splintered Tower Shield', armour: 18, energyShield: null },
        { slotId: 'body_armour', itemLabel: 'Ancient Mail', armour: 273, energyShield: 76 },
      ],
    });
  });

  it('uses only the active weapon set, honors a shared offhand, and reports partial equipment scope', () => {
    const state = emptyBuild();
    Object.assign(state.gear.weapon, { baseType: 'Set One Weapon', nameKo: 'Set One Weapon', armour: 100 });
    Object.assign(state.gear.offhand, { baseType: 'Shared Shield', nameKo: 'Shared Shield', armour: 10 });
    Object.assign(state.gear.body_armour, {
      baseType: 'Shared Body', nameKo: 'Shared Body', armour: 30, evasion: 40, energyShield: 50, runicWard: 60,
    });
    Object.assign(state.gear.ring_1, { baseType: 'Ruby Ring', nameKo: 'Ruby Ring' });
    state.weaponSet2 = {
      weapon: { ...state.gear.weapon, baseType: 'Set Two Weapon', nameKo: 'Set Two Weapon', armour: 200 },
      offhand: { ...state.gear.offhand, baseType: 'Inactive Shield', nameKo: 'Inactive Shield', armour: 999 },
    };
    state.weaponSet2Shared = { weapon: false, offhand: true };
    state.activeWeaponSet = 2;
    state.itemStash = [{
      id: 'stash-armour', slotId: 'helmet', savedAt: 0,
      item: { ...state.gear.helmet, baseType: 'Stashed', nameKo: 'Stashed', armour: 5_000 },
    }];

    expect(displayedEquipmentDefences(state)).toMatchObject({
      activeWeaponSet: 2,
      totals: { armour: 240, evasion: 40, energyShield: 50, runicWard: 60 },
      equippedSlotCount: 4,
      confirmedSlotCount: 3,
      unconfirmedSlotIds: ['ring_1'],
      rows: [
        { slotId: 'weapon', itemLabel: 'Set Two Weapon', armour: 200 },
        { slotId: 'offhand', itemLabel: 'Shared Shield', armour: 10 },
        { slotId: 'body_armour', itemLabel: 'Shared Body', armour: 30, evasion: 40, energyShield: 50, runicWard: 60 },
        { slotId: 'ring_1', itemLabel: 'Ruby Ring', armour: null },
      ],
    });

    state.classId = 'Duelist';
    state.ascendancyId = 'Master at Arms';
    state.allocatedNodeIds = ['50042'];
    state.activeWeaponSet = 3;
    state.weaponSet3 = {
      weapon: { ...state.gear.weapon, baseType: 'Set Three Weapon', nameKo: 'Set Three Weapon', armour: 400 },
      offhand: emptyGearSlot('offhand', []),
    };
    expect(displayedEquipmentDefences(state)).toMatchObject({
      activeWeaponSet: 3,
      totals: { armour: 430, evasion: 40, energyShield: 50, runicWard: 60 },
      unconfirmedSlotIds: ['ring_1'],
    });
  });
});
