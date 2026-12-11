import { POE2_ATLAS_NODES, resolveAtlasNodeId } from '../data/poe2AtlasTree';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState } from '../types/pob2';

export const BUILD_NOTES_MAX_CHARS = 20000;
export const BUILD_ITEM_TEXT_MAX_CHARS = 4000;
export const BUILD_ITEM_TEXT_TOTAL_MAX_CHARS = 400000;
export const POB_IMPORTED_XML_MAX_CHARS = 500000;
const POB_CONFIG_MAX_ENTRIES = 600;
const JEWEL_ITEMS_MAX_ENTRIES = 50;
const ATTRIBUTE_CHOICES_MAX_ENTRIES = 600;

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

// Existing snapshots may carry up to 200 retired IDs alongside the current graph.
function validAtlasIds(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > POE2_ATLAS_NODES.length + 200 || !isTextList(value)) return false;
  return value.length <= 200 || value.filter(id => !resolveAtlasNodeId(id)).length <= 200;
}

const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

const isWholeInRange = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && inRange(value, min, max);

const isOptionalFiniteNumber = (value: unknown): boolean =>
  value === undefined || (typeof value === 'number' && Number.isFinite(value));

const isOptionalItemText = (value: unknown): boolean =>
  value === undefined || (isText(value) && value.length <= BUILD_ITEM_TEXT_MAX_CHARS);

const isOptionalTextKey = (value: unknown): boolean => value === undefined || (isText(value) && value.length <= 64);

const isNodeId = (key: string): boolean => /^\d{1,10}$/.test(key);

/** Corruption changes a gem level by one in the game. PoB2 accepts any whole number. */
const isCorruptLevel = (value: unknown): boolean => isWholeInRange(value, -10, 10);

const isOptionalNumberList = (value: unknown, maxLength: number, min: number, max: number): boolean =>
  value === undefined ||
  (Array.isArray(value) && value.length <= maxLength && value.every((n) => inRange(n, min, max)));

const isJewelItems = (value: unknown): boolean =>
  value === undefined ||
  (isRecord(value) &&
    Object.keys(value).length <= JEWEL_ITEMS_MAX_ENTRIES &&
    Object.entries(value).every(([key, text]) => isNodeId(key) && isText(text) && text.length <= BUILD_ITEM_TEXT_MAX_CHARS));

const isAttributeNodeChoices = (value: unknown): boolean =>
  value === undefined ||
  (isRecord(value) &&
    Object.keys(value).length <= ATTRIBUTE_CHOICES_MAX_ENTRIES &&
    Object.entries(value).every(([key, choice]) => isNodeId(key) && (choice === 'str' || choice === 'dex' || choice === 'int')));

const isPobConfig = (value: unknown): boolean =>
  value === undefined ||
  (isRecord(value) &&
    Object.keys(value).length <= POB_CONFIG_MAX_ENTRIES &&
    Object.entries(value).every(
      ([key, v]) =>
        key.length > 0 &&
        key.length <= 100 &&
        ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean' || (isText(v) && v.length <= 1000)),
    ));

const isImportedFingerprint = (value: unknown): boolean =>
  isText(value) && /^\d{1,9}:[0-9a-f]{16}$/.test(value);

const isFingerprintMap = (value: unknown, maxEntries: number): boolean =>
  isRecord(value) &&
  Object.keys(value).length <= maxEntries &&
  Object.entries(value).every(([key, fingerprint]) => key.length <= 120 && isImportedFingerprint(fingerprint));

const isPobImportedXml = (value: unknown): boolean =>
  value === undefined ||
  (isRecord(value) &&
    isText(value.xml) &&
    value.xml.length <= POB_IMPORTED_XML_MAX_CHARS &&
    isRecord(value.fingerprints) &&
    isImportedFingerprint(value.fingerprints.tree) &&
    isFingerprintMap(value.fingerprints.items, 32) &&
    isFingerprintMap(value.fingerprints.skills, 100) &&
    isFingerprintMap(value.fingerprints.config, POB_CONFIG_MAX_ENTRIES) &&
    isImportedFingerprint(value.fingerprints.configCustom) &&
    isImportedFingerprint(value.fingerprints.notes) &&
    isImportedFingerprint(value.fingerprints.calculation) &&
    isRecord(value.skillDetails) &&
    Object.keys(value.skillDetails).length <= 100 &&
    Object.entries(value.skillDetails).every(
      ([key, detail]) =>
        key.length <= 120 &&
        isRecord(detail) &&
        isText(detail.activeSkillId) &&
        isTextList(detail.supportIds) &&
        detail.supportIds.length <= 5,
    ) &&
    isRecord(value.build) &&
    isText(value.build.buildName) &&
    isText(value.build.classId) &&
    isText(value.build.ascendancyId) &&
    inRange(value.build.level, 1, 100) &&
    isText(value.build.activeSkillSetupId));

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
  isTextList(item.modLines) &&
  isOptionalItemText(item.rawText) &&
  isOptionalTextKey(item.rawTextKey);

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
        isTextList(f.modLines) &&
        isOptionalItemText(f.rawText) &&
        isOptionalTextKey(f.rawTextKey),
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
        isTextList(c.modLines) &&
        isOptionalItemText(c.rawText) &&
        isOptionalTextKey(c.rawTextKey),
    ));

const isWeaponSetNodes = (value: unknown): boolean =>
  value === undefined ||
  (isRecord(value) &&
    isTextList(value.set1) &&
    value.set1.length <= 24 &&
    isTextList(value.set2) &&
    value.set2.length <= 24);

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
    (value.patch05EstimateRules === undefined ||
      (isRecord(value.patch05EstimateRules) &&
        typeof value.patch05EstimateRules.rule10ZeroTreeCrit === 'boolean' &&
        typeof value.patch05EstimateRules.rule10AllowDupSupports === 'boolean')) &&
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
            isJewelItems(spec.jewelItems) &&
            isAttributeNodeChoices(spec.attributeNodeChoices) &&
            (spec.anointedNodeId === undefined || spec.anointedNodeId === null || isText(spec.anointedNodeId)),
        ))) &&
    (value.activeTreeSpecId === undefined || isText(value.activeTreeSpecId)) &&
    validAtlasIds(value.atlasNodeIds) &&
    isJewelItems(value.jewelItems) &&
    isAttributeNodeChoices(value.attributeNodeChoices) &&
    isPobConfig(value.pobConfig) &&
    isPobConfig(value.pobMappedAtImport) &&
    isPobImportedXml(value.pobImportedXml) &&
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
        isOptionalNumberList(setup.supportLevels, 5, 1, 40) &&
        isOptionalNumberList(setup.supportQualities, 5, 0, 40) &&
        (setup.corruptLevel === undefined || isCorruptLevel(setup.corruptLevel)) &&
        (setup.supportCorruptLevels === undefined ||
          (Array.isArray(setup.supportCorruptLevels) && setup.supportCorruptLevels.length <= 5 && setup.supportCorruptLevels.every(isCorruptLevel))) &&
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

/** Imported XML may contain unmodelled item sets and is never part of a WLP2 share. */
export function withoutPobImportedXml(state: Pob2BuildState): Pob2BuildState {
  if (!state.pobImportedXml) return state;
  const copy = { ...state };
  delete copy.pobImportedXml;
  return copy;
}

interface HasItemText {
  rawText?: string;
  rawTextKey?: string;
}

/** Drops raw item text (and text-only jewels) beyond total char budget. */
export function capItemTextBudget(
  state: Pob2BuildState,
  budget: number = BUILD_ITEM_TEXT_TOTAL_MAX_CHARS,
): { state: Pob2BuildState; droppedCount: number } {
  let used = 0;
  let droppedCount = 0;
  const fits = (text: string): boolean => {
    if (used + text.length > budget) {
      droppedCount++;
      return false;
    }
    used += text.length;
    return true;
  };
  const fitSlot = <T extends HasItemText>(slot: T): T => {
    if (slot.rawText === undefined || fits(slot.rawText)) return slot;
    const next = { ...slot };
    delete next.rawText;
    delete next.rawTextKey;
    return next;
  };
  const fitList = <T extends HasItemText>(list: T[] | undefined): T[] | undefined => {
    if (!list) return list;
    const next = list.map(fitSlot);
    return next.some((slot, idx) => slot !== list[idx]) ? next : list;
  };
  const fitGear = (gear: Record<GearSlotId, EquippedGearSlot>): Record<GearSlotId, EquippedGearSlot> => {
    let changed = false;
    const next = { ...gear };
    for (const slotId of GEAR_SLOTS) {
      const slot = gear[slotId];
      if (!slot) continue;
      const fitted = fitSlot(slot);
      if (fitted !== slot) {
        next[slotId] = fitted;
        changed = true;
      }
    }
    return changed ? next : gear;
  };
  const fitPair = (pair: Pob2BuildState['weaponSet2']): Pob2BuildState['weaponSet2'] => {
    if (!pair) return pair;
    const weapon = fitSlot(pair.weapon);
    const offhand = fitSlot(pair.offhand);
    return weapon === pair.weapon && offhand === pair.offhand ? pair : { weapon, offhand };
  };
  const fitJewels = (jewels: Record<string, string> | undefined): Record<string, string> | undefined => {
    if (!jewels) return jewels;
    const next: Record<string, string> = {};
    for (const [nodeId, text] of Object.entries(jewels)) if (fits(text)) next[nodeId] = text;
    return Object.keys(next).length === Object.keys(jewels).length ? jewels : next;
  };

  const gear = fitGear(state.gear);
  const weaponSet2 = fitPair(state.weaponSet2);
  const flasks = fitList(state.flasks);
  const charms = fitList(state.charms);
  const jewelItems = fitJewels(state.jewelItems);
  const treeSpecs = state.treeSpecs?.map((spec) => {
    const specJewels = fitJewels(spec.jewelItems);
    return specJewels === spec.jewelItems ? spec : { ...spec, jewelItems: specJewels };
  });
  const itemStash = state.itemStash?.map((entry) => {
    const item = fitSlot(entry.item);
    return item === entry.item ? entry : { ...entry, item };
  });
  const gearSets = state.gearSets?.map((set) => {
    const setGear = fitGear(set.gear);
    const setPair = fitPair(set.weaponSet2);
    const setFlasks = fitList(set.flasks);
    const setCharms = fitList(set.charms);
    return setGear === set.gear && setPair === set.weaponSet2 && setFlasks === set.flasks && setCharms === set.charms
      ? set
      : { ...set, gear: setGear, weaponSet2: setPair, flasks: setFlasks, charms: setCharms };
  });

  if (droppedCount === 0) return { state, droppedCount };
  return {
    state: {
      ...state,
      gear,
      ...(weaponSet2 ? { weaponSet2 } : {}),
      ...(flasks ? { flasks } : {}),
      ...(charms ? { charms } : {}),
      ...(jewelItems ? { jewelItems: Object.keys(jewelItems).length > 0 ? jewelItems : undefined } : {}),
      ...(treeSpecs ? { treeSpecs } : {}),
      ...(itemStash ? { itemStash } : {}),
      ...(gearSets ? { gearSets } : {}),
    },
    droppedCount,
  };
}
