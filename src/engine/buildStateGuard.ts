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
    isTextList(value.allocatedNodeIds) &&
    isRecord(value.socketedJewels) &&
    Object.values(value.socketedJewels).every(isText) &&
    isRecord(gear) &&
    GEAR_SLOTS.every((slot) => {
      const item = gear[slot];
      return (
        isRecord(item) &&
        isText(item.nameKo) &&
        isText(item.baseType) &&
        isWholeInRange(item.maxSockets, 0, 6) &&
        isTextList(item.runeSlotKeys) &&
        isTextList(item.socketedIds) &&
        isTextList(item.modLines)
      );
    }) &&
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
        isTextList(setup.supportIds),
    )
  );
}
