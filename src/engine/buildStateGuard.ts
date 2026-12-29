import { hasThirdWeaponSet } from './activeGear';
import { POE2_ATLAS_NODES, resolveAtlasNodeId } from '../data/poe2AtlasTree';
import {
  isValidTimelessFamily,
  isValidTimelessLeader,
  isValidTimelessLegionNodeId,
  isValidTimelessSeed,
} from './timelessCatalog';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState } from '../types/pob2';

export const BUILD_NOTES_MAX_CHARS = 20000;
export const BUILD_ITEM_TEXT_MAX_CHARS = 4000;
export const BUILD_ITEM_TEXT_TOTAL_MAX_CHARS = 400000;
const POB_CONFIG_MAX_ENTRIES = 600;
const JEWEL_ITEMS_MAX_ENTRIES = 50;
const ATTRIBUTE_CHOICES_MAX_ENTRIES = 600;
export const BUILD_NODE_IDS_MAX_ENTRIES = 10000;
export const BUILD_WEAPON_SET_NODE_IDS_MAX_ENTRIES = 5000;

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

const isBoundedTextList = (value: unknown, max: number): value is string[] =>
  isTextList(value) && value.length <= max;

const isNodeIdList = (value: unknown, max: number): value is string[] =>
  isBoundedTextList(value, max) && value.every((id) => id.length > 0 && id.length <= 64);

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

const isVariantOverrides = (value: unknown): boolean =>
  value === undefined ||
  (isRecord(value) &&
    Object.keys(value).length <= ATTRIBUTE_CHOICES_MAX_ENTRIES &&
    Object.entries(value).every(([nodeId, effectId]) => isNodeId(nodeId) && typeof effectId === 'string' && isNodeId(effectId)));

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
    isNodeIdList(value.set1, BUILD_WEAPON_SET_NODE_IDS_MAX_ENTRIES) &&
    isNodeIdList(value.set2, BUILD_WEAPON_SET_NODE_IDS_MAX_ENTRIES) &&
    (value.set3 === undefined || isNodeIdList(value.set3, BUILD_WEAPON_SET_NODE_IDS_MAX_ENTRIES)) &&
    value.set1.length + value.set2.length + (Array.isArray(value.set3) ? value.set3.length : 0) <= BUILD_NODE_IDS_MAX_ENTRIES);

const isWeaponSetShared = (value: unknown): boolean =>
  value === undefined || (isRecord(value) && typeof value.weapon === 'boolean' && typeof value.offhand === 'boolean');

const isSkillSetup = (setup: unknown): boolean =>
  isRecord(setup) &&
  isText(setup.id) &&
  isText(setup.nameKo) &&
  isText(setup.activeSkillId) &&
  isWholeInRange(setup.linkSockets, 2, 6) &&
  inRange(setup.gemLevel, 1, 40) &&
  inRange(setup.quality, 0, 40) &&
  typeof setup.enabled === 'boolean' &&
  isTextList(setup.supportIds) &&
  (setup.activeGemEnabled === undefined || typeof setup.activeGemEnabled === 'boolean') &&
  (setup.mainActiveSkill === undefined || isWholeInRange(setup.mainActiveSkill, 1, 100)) &&
  (setup.mainActiveSkillCalcs === undefined || isWholeInRange(setup.mainActiveSkillCalcs, 1, 100)) &&
  (setup.linkedActiveIndices === undefined || (Array.isArray(setup.linkedActiveIndices) &&
    setup.linkedActiveIndices.length <= 5 && new Set(setup.linkedActiveIndices).size === setup.linkedActiveIndices.length &&
    setup.linkedActiveIndices.every(idx => isWholeInRange(idx, 0, 4) && !!(setup.supportIds as string[])[idx]))) &&
  (setup.linkedGemSettings === undefined || (isRecord(setup.linkedGemSettings) &&
    Object.entries(setup.linkedGemSettings).every(([index, gem]) => /^[0-4]$/.test(index) && isRecord(gem) &&
      [gem.skillPart, gem.statSet, gem.count].every(v => v === undefined || isWholeInRange(v, 1, 100))))) &&
  isOptionalNumberList(setup.supportLevels, 5, 1, 40) &&
  isOptionalNumberList(setup.supportQualities, 5, 0, 40) &&
  (setup.corruptLevel === undefined || isCorruptLevel(setup.corruptLevel)) &&
  (setup.supportCorruptLevels === undefined ||
    (Array.isArray(setup.supportCorruptLevels) && setup.supportCorruptLevels.length <= 5 && setup.supportCorruptLevels.every(isCorruptLevel))) &&
  (setup.groupName === undefined || isText(setup.groupName)) &&
  (setup.includeInFullDps === undefined || typeof setup.includeInFullDps === 'boolean') &&
  (setup.weaponSet === undefined || setup.weaponSet === 'both' || setup.weaponSet === 1 || setup.weaponSet === 2 || setup.weaponSet === 3) &&
  (setup.allowedWeaponSets === undefined || (Array.isArray(setup.allowedWeaponSets) && setup.allowedWeaponSets.length <= 3 && setup.allowedWeaponSets.every(id => id === 1 || id === 2 || id === 3))) &&
  (setup.weaponSetExcluded === undefined || typeof setup.weaponSetExcluded === 'boolean') &&
  (setup.disabledSupportIndices === undefined ||
    (Array.isArray(setup.disabledSupportIndices) &&
      setup.disabledSupportIndices.every((idx) => isWholeInRange(idx, 0, 4)))) &&
  (setup.grantedBySlot === undefined || GEAR_SLOTS.includes(setup.grantedBySlot as GearSlotId)) &&
  (setup.grantedWeaponSet === undefined || setup.grantedWeaponSet === 1 || setup.grantedWeaponSet === 2 || setup.grantedWeaponSet === 3) &&
  (setup.count === undefined || isWholeInRange(setup.count, 1, 100)) &&
  (setup.dpsCount === undefined || isWholeInRange(setup.dpsCount, 1, 100)) &&
  (setup.skillPart === undefined || isWholeInRange(setup.skillPart, 1, 100)) &&
  (setup.statSet === undefined || isWholeInRange(setup.statSet, 1, 100));

export const MAX_MODIFIER_BLOCKS = 64;
export const MAX_MODIFIER_TEXT = 64_000;

function validPobDetails(value: Record<string, unknown>): boolean {
  const blocks = value.customModifierBlocks;
  if (blocks !== undefined && (!Array.isArray(blocks) || blocks.length > MAX_MODIFIER_BLOCKS ||
    !blocks.every(b => isRecord(b) && isText(b.title) && b.title.length <= 256 && isText(b.text) && typeof b.enabled === 'boolean') ||
    blocks.reduce((total, b) => total + b.text.length, 0) > MAX_MODIFIER_TEXT)) return false;
  const granted = value.grantedSkills;
  return (value.activeGrantedSkillId === undefined || isText(value.activeGrantedSkillId)) &&
    (granted === undefined || (Array.isArray(granted) && granted.length <= 100 && granted.every(s =>
      isRecord(s) && isSkillSetup(s) && isText(s.source) && s.source.length <= 512 &&
      (s.sourceSlot === undefined || (isText(s.sourceSlot) && s.sourceSlot.length <= 100)))));
}

const isFormatDiagnostics = (value: unknown): boolean =>
  value === undefined ||
  (isRecord(value) &&
    (value.source === 'official_character' || value.source === 'pob2_xml' || value.source === 'ggg_build') &&
    (value.inputLosses === undefined || (Array.isArray(value.inputLosses) && value.inputLosses.length <= 500 &&
      value.inputLosses.every(loss => isRecord(loss) && isText(loss.groupId) && isText(loss.reason) &&
        (loss.gemId === undefined || isText(loss.gemId)) && (loss.scope === 'skills' || loss.scope === 'config')))) &&
    (value.duplicateNodeIds === undefined || isNodeIdList(value.duplicateNodeIds, BUILD_NODE_IDS_MAX_ENTRIES)) &&
    (value.unknownNodeIds === undefined || isNodeIdList(value.unknownNodeIds, BUILD_NODE_IDS_MAX_ENTRIES)) &&
    (value.unsupportedWeaponSets === undefined ||
      (Array.isArray(value.unsupportedWeaponSets) && value.unsupportedWeaponSets.length <= 100 &&
        value.unsupportedWeaponSets.every((set) => isWholeInRange(set, 1, 100)))) &&
    (value.buildBlockedReasons === undefined || isBoundedTextList(value.buildBlockedReasons, 100)) &&
    (value.verificationBlockedReasons === undefined || isBoundedTextList(value.verificationBlockedReasons, 100)));

const isPassivePointBudget = (value: unknown): boolean =>
  value === undefined ||
  (isRecord(value) &&
    isWholeInRange(value.questPassivePoints, 0, 24) &&
    (value.ordinaryPoints === undefined || isWholeInRange(value.ordinaryPoints, 0, 300)) &&
    (value.source === 'character' || value.source === 'manual' || value.source === 'assumed_endgame'));

const isTimelessOverrides = (value: unknown): boolean =>
  value === undefined ||
  (isRecord(value) &&
    Object.keys(value).length <= 20 &&
    Object.entries(value).every(([socketId, entry]) => {
      if (!/^\d{1,10}$/.test(socketId) || !isRecord(entry)) return false;
      if (!isValidTimelessFamily(entry.family)) return false;
      if (!isValidTimelessSeed(entry.family, entry.seed)) return false;
      if (!isValidTimelessLeader(entry.family, entry.leader)) return false;
      if (
        entry.desecrated !== undefined &&
        (!Array.isArray(entry.desecrated) ||
          entry.desecrated.length > 2 ||
          !entry.desecrated.every((id) => isText(id) && /^abyss_notable_override_\d{1,2}$/.test(id)))
      ) {
        return false;
      }
      if (entry.tributeOverride !== undefined && !isWholeInRange(entry.tributeOverride, 0, 1000)) {
        return false;
      }
      if (!isRecord(entry.conqueredNotables)) return false;
      const notableEntries = Object.entries(entry.conqueredNotables);
      return (
        notableEntries.length <= 64 &&
        notableEntries.every(
          ([nodeId, legionId]) =>
            /^\d{1,10}$/.test(nodeId) && isText(legionId) && isValidTimelessLegionNodeId(legionId),
        )
      );
    }));

const isTreeSpecs = (value: unknown): boolean =>
  value === undefined ||
  (Array.isArray(value) &&
    value.length <= 20 &&
    value.every(
      (spec) =>
        isRecord(spec) &&
        isText(spec.id) &&
        isFormatDiagnostics(spec.formatDiagnostics) &&
        isText(spec.nameKo) &&
        (spec.classId === undefined || isText(spec.classId)) &&
        (spec.ascendancyId === undefined || isText(spec.ascendancyId)) &&
        isNodeIdList(spec.allocatedNodeIds, BUILD_NODE_IDS_MAX_ENTRIES) &&
        (spec.treeVersion === undefined || (isText(spec.treeVersion) && spec.treeVersion.length <= 32)) &&
        isRecord(spec.socketedJewels) &&
        Object.values(spec.socketedJewels).every(isText) &&
        isWeaponSetNodes(spec.weaponSetNodes) &&
        isJewelItems(spec.jewelItems) &&
        isTimelessOverrides(spec.timelessOverrides) &&
        isAttributeNodeChoices(spec.attributeNodeChoices) &&
        isVariantOverrides(spec.variantOverrides) &&
        (spec.anointedNodeId === undefined || spec.anointedNodeId === null || isText(spec.anointedNodeId)),
    ));

const isPatchModeProfile = (value: unknown, mode: '0.5' | '1.0'): boolean =>
  isRecord(value) &&
  (value.treeVersion === undefined || (isText(value.treeVersion) && value.treeVersion.length <= 32)) &&
  validPobDetails(value) &&
  (mode === '1.0' ? value.treeVersion === '1_0' : value.treeVersion !== '1_0') &&
  isText(value.classId) &&
  isText(value.ascendancyId) &&
  typeof value.rule10ZeroTreeCrit === 'boolean' &&
  typeof value.rule10AllowDupSupports === 'boolean' &&
  isNodeIdList(value.allocatedNodeIds, BUILD_NODE_IDS_MAX_ENTRIES) &&
  isRecord(value.socketedJewels) &&
  Object.values(value.socketedJewels).every(isText) &&
  (value.config === undefined || isRecord(value.config)) &&
  isCharmList(value.charms) &&
  (value.activeWeaponSet === undefined || value.activeWeaponSet === 1 || value.activeWeaponSet === 2 || value.activeWeaponSet === 3) &&
  isWeaponSetNodes(value.weaponSetNodes) &&
  (value.anointedNodeId === undefined || value.anointedNodeId === null || isText(value.anointedNodeId)) &&
  isTreeSpecs(value.treeSpecs) &&
  (value.activeTreeSpecId === undefined || isText(value.activeTreeSpecId)) &&
  validAtlasIds(value.atlasNodeIds) &&
  isJewelItems(value.jewelItems) &&
  isTimelessOverrides(value.timelessOverrides) &&
  isAttributeNodeChoices(value.attributeNodeChoices) &&
  isVariantOverrides(value.variantOverrides) &&
  isPobConfig(value.pobConfig) &&
  isPobConfig(value.pobMappedAtImport) &&
  isFormatDiagnostics(value.formatDiagnostics) &&
  isPassivePointBudget(value.passivePointBudget) &&
  (value.ascendancyPointBudget === undefined || isWholeInRange(value.ascendancyPointBudget, 0, 8));

const isPatchModeProfiles = (value: unknown): boolean =>
  value === undefined ||
  (isRecord(value) &&
    Object.keys(value).every((key) => key === '0.5' || key === '1.0') &&
    (value['0.5'] === undefined || isPatchModeProfile(value['0.5'], '0.5')) &&
    (value['1.0'] === undefined || isPatchModeProfile(value['1.0'], '1.0')));

export function isCompleteBuildState(value: unknown): value is Pob2BuildState {
  if (!isRecord(value)) return false;
  if (value.activeWeaponSet === 3 && (!Array.isArray(value.allocatedNodeIds) || !hasThirdWeaponSet({
    classId: String(value.classId), ascendancyId: String(value.ascendancyId), allocatedNodeIds: value.allocatedNodeIds,
    patchMode: value.patchMode as Pob2BuildState['patchMode'], treeVersion: String(value.treeVersion ?? ''),
  }))) return false;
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
        typeof value.patch05EstimateRules.rule10AllowDupSupports === 'boolean' &&
        (value.patch05EstimateRules.treeVersion === undefined ||
          (isText(value.patch05EstimateRules.treeVersion) && value.patch05EstimateRules.treeVersion.length <= 32)) &&
        (value.patch05EstimateRules.quest === undefined || isRecord(value.patch05EstimateRules.quest)) &&
        (value.patch05EstimateRules.resistPenaltyActs === undefined ||
          value.patch05EstimateRules.resistPenaltyActs === null ||
          isWholeInRange(value.patch05EstimateRules.resistPenaltyActs, 0, 6)))) &&
    isPatchModeProfiles(value.patchModeProfiles) &&
    (value.notes === undefined || (isText(value.notes) && value.notes.length <= BUILD_NOTES_MAX_CHARS)) &&
    (value.config === undefined || isRecord(value.config)) &&
    (value.patchMode === undefined || value.patchMode === '0.5' || value.patchMode === '1.0') &&
    (value.treeVersion === undefined || (isText(value.treeVersion) && value.treeVersion.length <= 32)) &&
    (value.activeWeaponSet === undefined || value.activeWeaponSet === 1 || value.activeWeaponSet === 2 || value.activeWeaponSet === 3) &&
    (value.weaponSet2 === undefined ||
      (isRecord(value.weaponSet2) && isGearSlotItem(value.weaponSet2.weapon) && isGearSlotItem(value.weaponSet2.offhand))) &&
    (value.weaponSet3 === undefined || (isRecord(value.weaponSet3) && isGearSlotItem(value.weaponSet3.weapon) && isGearSlotItem(value.weaponSet3.offhand))) &&
    isWeaponSetShared(value.weaponSet2Shared) &&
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
            GEAR_SLOTS.every((slot) => isGearSlotItem((gs.gear as Record<string, unknown>)[slot])) &&
            (gs.weaponSet2 === undefined ||
              (isRecord(gs.weaponSet2) && isGearSlotItem(gs.weaponSet2.weapon) && isGearSlotItem(gs.weaponSet2.offhand))) &&
            (gs.weaponSet3 === undefined || (isRecord(gs.weaponSet3) && isGearSlotItem(gs.weaponSet3.weapon) && isGearSlotItem(gs.weaponSet3.offhand))) &&
            isWeaponSetShared(gs.weaponSet2Shared),
        ))) &&
    (value.activeGearSetId === undefined || isText(value.activeGearSetId)) &&
    isWeaponSetNodes(value.weaponSetNodes) &&
    (value.anointedNodeId === undefined || value.anointedNodeId === null || isText(value.anointedNodeId)) &&
    isTreeSpecs(value.treeSpecs) &&
    (value.activeTreeSpecId === undefined || isText(value.activeTreeSpecId)) &&
    validAtlasIds(value.atlasNodeIds) &&
    isJewelItems(value.jewelItems) &&
    isTimelessOverrides(value.timelessOverrides) &&
    isAttributeNodeChoices(value.attributeNodeChoices) &&
    isVariantOverrides(value.variantOverrides) &&
    isPobConfig(value.pobConfig) &&
    isPobConfig(value.pobMappedAtImport) &&
    isNodeIdList(value.allocatedNodeIds, BUILD_NODE_IDS_MAX_ENTRIES) &&
    isRecord(value.socketedJewels) &&
    Object.values(value.socketedJewels).every(isText) &&
    isRecord(gear) &&
    GEAR_SLOTS.every((slot) => isGearSlotItem(gear[slot])) &&
    Array.isArray(skills) &&
    (skills.length === 0 ? value.activeSkillSetupId === '' : skills.every(isSkillSetup)) &&
    validPobDetails(value) &&
    isFormatDiagnostics(value.formatDiagnostics) &&
    isPassivePointBudget(value.passivePointBudget) &&
    (value.ascendancyPointBudget === undefined || isWholeInRange(value.ascendancyPointBudget, 0, 8))
  );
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
  const weaponSet3 = fitPair(state.weaponSet3);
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
    const set3 = fitPair(set.weaponSet3);
    const setPair = fitPair(set.weaponSet2);
    const setFlasks = fitList(set.flasks);
    const setCharms = fitList(set.charms);
    return set3 === set.weaponSet3 && setGear === set.gear && setPair === set.weaponSet2 && setFlasks === set.flasks && setCharms === set.charms
      ? set
      : { ...set, gear: setGear, weaponSet2: setPair, weaponSet3: set3, flasks: setFlasks, charms: setCharms };
  });

  if (droppedCount === 0) return { state, droppedCount };
  return {
    state: {
      ...state,
      gear,
      ...(weaponSet3 ? { weaponSet3 } : {}),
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
