import type { GearSlotId, Pob2BuildState } from '../types/pob2';

export const BUILD_NOTES_MAX_CHARS = 20000;

const GEAR_SLOTS: readonly GearSlotId[] = [
  'weapon',
  'offhand',
  'helmet',
  'body_armour',
  'gloves',
  'boots',
  'amulet',
  'ring_1',
  'ring_2',
  'belt',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === 'string';

const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);

const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

const isWholeInRange = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && inRange(value, min, max);

const isOptionalFiniteNumber = (value: unknown): boolean =>
  value === undefined || (typeof value === 'number' && Number.isFinite(value));

const isGearSlotItem = (item: unknown): boolean =>
  isRecord(item) &&
  isText(item.nameKo) &&
  isText(item.baseType) &&
  (item.slotId === undefined || GEAR_SLOTS.includes(item.slotId as GearSlotId)) &&
  (item.slotKo === undefined || isText(item.slotKo)) &&
  isOptionalFiniteNumber(item.itemLevel) &&
  isOptionalFiniteNumber(item.physMin) &&
  isOptionalFiniteNumber(item.physMax) &&
  isOptionalFiniteNumber(item.eleMin) &&
  isOptionalFiniteNumber(item.eleMax) &&
  isOptionalFiniteNumber(item.attacksPerSec) &&
  isOptionalFiniteNumber(item.weaponCritPct) &&
  isOptionalFiniteNumber(item.armour) &&
  isOptionalFiniteNumber(item.evasion) &&
  isOptionalFiniteNumber(item.energyShield) &&
  isOptionalFiniteNumber(item.runicWard) &&
  isOptionalFiniteNumber(item.spirit) &&
  isWholeInRange(item.maxSockets, 0, 6) &&
  isTextList(item.runeSlotKeys) &&
  isTextList(item.socketedIds) &&
  isTextList(item.modLines);

const isFlaskList = (value: unknown): boolean =>
  value === undefined ||
  (Array.isArray(value) &&
    value.length <= 5 &&
    value.every(
      (f) =>
        isRecord(f) &&
        isText(f.id) &&
        (f.kind === 'life' || f.kind === 'mana') &&
        isText(f.nameKo) &&
        isText(f.baseType) &&
        typeof f.enabled === 'boolean' &&
        isTextList(f.modLines),
    ));

const isCharmList = (value: unknown): boolean =>
  value === undefined ||
  (Array.isArray(value) &&
    value.length <= 6 &&
    value.every(
      (c) =>
        isRecord(c) &&
        isText(c.id) &&
        isText(c.nameKo) &&
        isText(c.baseType) &&
        typeof c.enabled === 'boolean' &&
        isTextList(c.modLines),
    ));

const isWeaponSetNodes = (value: unknown): boolean =>
  value === undefined ||
  (isRecord(value) &&
    isTextList(value.set1) &&
    value.set1.length <= 24 &&
    isTextList(value.set2) &&
    value.set2.length <= 24);

/**
 * True for a build the screens can draw and the calculator can compute. The build screen makes
 * one element per socket and per link, so a missing field throws there and a huge count hangs it.
 */
export function isCompleteBuildState(value: unknown): value is Pob2BuildState {
  if (!isRecord(value)) return false;
  const { gear, skills } = value;
  return (
    isText(value.buildName) &&
    isText(value.classId) &&
    isText(value.ascendancyId) &&
    isText(value.activeSkillSetupId) &&
    inRange(value.level, 1, 100) &&
    inRange(value.enemyLevel, 1, 200) &&
    inRange(value.enemyResPct, -200, 200) &&
    typeof value.rule10ZeroTreeCrit === 'boolean' &&
    typeof value.rule10AllowDupSupports === 'boolean' &&
    (value.notes === undefined || (isText(value.notes) && value.notes.length <= BUILD_NOTES_MAX_CHARS)) &&
    (value.config === undefined || isRecord(value.config)) &&
    (value.patchMode === undefined || value.patchMode === '0.5' || value.patchMode === '1.0') &&
    (value.activeWeaponSet === undefined || value.activeWeaponSet === 1 || value.activeWeaponSet === 2) &&
    (value.weaponSet2 === undefined ||
      (isRecord(value.weaponSet2) && isGearSlotItem(value.weaponSet2.weapon) && isGearSlotItem(value.weaponSet2.offhand))) &&
    isFlaskList(value.flasks) &&
    isCharmList(value.charms) &&
    (value.itemStash === undefined ||
      (Array.isArray(value.itemStash) &&
        value.itemStash.length <= 100 &&
        value.itemStash.every(
          (entry) =>
            isRecord(entry) &&
            isText(entry.id) &&
            GEAR_SLOTS.includes(entry.slotId as GearSlotId) &&
            isGearSlotItem(entry.item),
        ))) &&
    (value.gearSets === undefined ||
      (Array.isArray(value.gearSets) &&
        value.gearSets.length <= 20 &&
        value.gearSets.every(
          (gs) =>
            isRecord(gs) &&
            isText(gs.id) &&
            isText(gs.nameKo) &&
            isRecord(gs.gear) &&
            GEAR_SLOTS.every((slot) => isGearSlotItem((gs.gear as Record<string, unknown>)[slot])),
        ))) &&
    (value.activeGearSetId === undefined || isText(value.activeGearSetId)) &&
    isWeaponSetNodes(value.weaponSetNodes) &&
    (value.anointedNodeId === undefined || value.anointedNodeId === null || isText(value.anointedNodeId)) &&
    (value.treeSpecs === undefined ||
      (Array.isArray(value.treeSpecs) &&
        value.treeSpecs.length <= 20 &&
        value.treeSpecs.every(
          (spec) =>
            isRecord(spec) &&
            isText(spec.id) &&
            isText(spec.nameKo) &&
            isTextList(spec.allocatedNodeIds) &&
            isRecord(spec.socketedJewels) &&
            Object.values(spec.socketedJewels).every(isText) &&
            isWeaponSetNodes(spec.weaponSetNodes) &&
            (spec.anointedNodeId === undefined || spec.anointedNodeId === null || isText(spec.anointedNodeId)),
        ))) &&
    (value.activeTreeSpecId === undefined || isText(value.activeTreeSpecId)) &&
    (value.atlasNodeIds === undefined || (isTextList(value.atlasNodeIds) && value.atlasNodeIds.length <= 200)) &&
    isTextList(value.allocatedNodeIds) &&
    isRecord(value.socketedJewels) &&
    Object.values(value.socketedJewels).every(isText) &&
    isRecord(gear) &&
    GEAR_SLOTS.every((slot) => isGearSlotItem(gear[slot])) &&
    Array.isArray(skills) &&
    skills.length > 0 &&
    skills.every(
      (setup) =>
        isRecord(setup) &&
        isText(setup.id) &&
        isText(setup.nameKo) &&
        isText(setup.activeSkillId) &&
        isWholeInRange(setup.linkSockets, 2, 6) &&
        inRange(setup.gemLevel, 1, 40) &&
        inRange(setup.quality, 0, 40) &&
        typeof setup.enabled === 'boolean' &&
        isTextList(setup.supportIds) &&
        (setup.groupName === undefined || isText(setup.groupName)) &&
        (setup.includeInFullDps === undefined || typeof setup.includeInFullDps === 'boolean') &&
        (setup.weaponSet === undefined || setup.weaponSet === 'both' || setup.weaponSet === 1 || setup.weaponSet === 2) &&
        (setup.disabledSupportIndices === undefined ||
          (Array.isArray(setup.disabledSupportIndices) &&
            setup.disabledSupportIndices.every((idx) => isWholeInRange(idx, 0, 4)))) &&
        (setup.grantedBySlot === undefined || GEAR_SLOTS.includes(setup.grantedBySlot as GearSlotId)) &&
        (setup.count === undefined || isWholeInRange(setup.count, 1, 50)),
    )
  );
}
