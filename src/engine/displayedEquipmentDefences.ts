import type { EquippedGearSlot, GearSlotId, Pob2BuildState } from '../types/pob2';
import { activeGearSet, gearInWeaponSet, type ActiveGearSet } from './activeGear';
import { isEmptyGearSlot } from './pobItemText';

export type DisplayedDefenceField = 'armour' | 'evasion' | 'energyShield' | 'runicWard';

export interface DisplayedEquipmentDefenceRow {
  slotId: GearSlotId;
  slotKo: string;
  itemLabel: string;
  armour: number | null;
  evasion: number | null;
  energyShield: number | null;
  runicWard: number | null;
  confirmedFields: DisplayedDefenceField[];
}

export interface DisplayedEquipmentDefenceSummary {
  activeWeaponSet: ActiveGearSet;
  totals: Record<DisplayedDefenceField, number>;
  rows: DisplayedEquipmentDefenceRow[];
  equippedSlotCount: number;
  confirmedSlotCount: number;
  emptySlotIds: GearSlotId[];
  unconfirmedSlotIds: GearSlotId[];
}

const SLOT_IDS: readonly GearSlotId[] = [
  'weapon', 'offhand', 'helmet', 'body_armour', 'gloves', 'boots', 'amulet', 'ring_1', 'ring_2', 'belt',
];

const DEFENCE_FIELDS: readonly DisplayedDefenceField[] = ['armour', 'evasion', 'energyShield', 'runicWard'];

function displayedValue(slot: EquippedGearSlot, field: DisplayedDefenceField): number | null {
  const value = slot[field];
  return Number.isFinite(value) && value! >= 0 ? value! : null;
}

function itemLabel(slot: EquippedGearSlot): string {
  const name = slot.nameKo.trim();
  if (name && name !== '비움' && name !== slot.slotKo) return name;
  return slot.baseType.trim() || slot.slotKo;
}

/**
 * Adds only finite, non-negative defensive values already displayed on active equipped items.
 * It does not apply modifiers, passives, resistances, mitigation, or character-level formulas.
 */
export function displayedEquipmentDefences(state: Pob2BuildState): DisplayedEquipmentDefenceSummary {
  const activeWeaponSet = activeGearSet(state);
  const gear = gearInWeaponSet(state, activeWeaponSet);
  const totals: Record<DisplayedDefenceField, number> = { armour: 0, evasion: 0, energyShield: 0, runicWard: 0 };
  const rows: DisplayedEquipmentDefenceRow[] = [];
  const emptySlotIds: GearSlotId[] = [];
  const unconfirmedSlotIds: GearSlotId[] = [];

  for (const slotId of SLOT_IDS) {
    const slot = gear[slotId];
    if (isEmptyGearSlot(slot)) {
      emptySlotIds.push(slotId);
      continue;
    }
    const values = Object.fromEntries(DEFENCE_FIELDS.map((field) => [field, displayedValue(slot, field)])) as
      Record<DisplayedDefenceField, number | null>;
    const confirmedFields = DEFENCE_FIELDS.filter((field) => values[field] !== null);
    if (confirmedFields.length === 0) unconfirmedSlotIds.push(slotId);
    for (const field of confirmedFields) totals[field] += values[field]!;
    rows.push({ slotId, slotKo: slot.slotKo, itemLabel: itemLabel(slot), ...values, confirmedFields });
  }

  return {
    activeWeaponSet,
    totals,
    rows,
    equippedSlotCount: rows.length,
    confirmedSlotCount: rows.length - unconfirmedSlotIds.length,
    emptySlotIds,
    unconfirmedSlotIds,
  };
}
