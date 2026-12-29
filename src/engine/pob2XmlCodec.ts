import { primaryEffectForGuideItem } from './guideGemIdentity';
import releaseGemIds from '../data/pob2CodecGemIds10.json';
import releaseCodecClasses from '../data/pob2CodecClasses10.json';
import { activeGearSet, emptyThirdWeaponSet } from './activeGear';
import {
  BLOODFORGED_DIRECT_GRANT_SKILLS,
  BLOODFORGED_TRIGGER_SKILLS,
  findBloodforgedDirectBySkillName,
  findBloodforgedTriggerBySkillName,
} from '../data/bloodforgedSkills';
import codecClassData from '../data/pob2CodecClasses.json';
import { createInitialPob2State } from '../data/pob2Defaults';
import officialGemIds from '../data/officialGemIds.json';
import { loadFullPob2Bundle, type LoadedPob2Bundle, type Pob2CalculationVersion } from '../services/pob2DataLoader';
import type {
  EquippedGearSlot,
  GearSlotId,
  Pob2BuildConfig,
  Pob2BuildState,
  Pob2CharmSlot,
  Pob2QuestRewards,
  Pob2FlaskSlot,
  Pob2JewelItem,
  Pob2TreeSpec,
  Pob2WeaponSetNodes,
  SkillLinkSetup,
  PobGrantedSkill,
  PobInputLoss,
} from '../types/pob2';
import {
  COMBAT_CONDITIONS,
  defaultCombatConditions,
  mergeBuildConfig,
  resistPenaltyPct,
  resolveBuildConfig,
  sameBuildConfig,
} from './buildConfigEngine';
import type { Pob2BuildConfigPatch } from './buildConfigEngine';
import { MAX_MODIFIER_BLOCKS, MAX_MODIFIER_TEXT, BUILD_ITEM_TEXT_MAX_CHARS, BUILD_ITEM_TEXT_TOTAL_MAX_CHARS, capItemTextBudget, isCompleteBuildState } from './buildStateGuard';
import { decodePob2BuildCode } from './pob2Engine';
import { remapPassiveVariantBranchAllocations } from './passiveVariantBranches';
import { validatePob2TreeSpec } from './pob2TreeSpecs';
import {
  buildPobCharmText,
  buildPobFlaskText,
  buildPobItemText,
  charmSlotFromPobItemText,
  dropMismatchedRawText,
  emptyGearSlot,
  findAllocatesName,
  flaskSlotFromPobItemText,
  gearSlotFromPobItemText,
  gearTextSignature,
  isEmptyGearSlot,
  parsePobItemText,
  socketableNames,
} from './pobItemText';
import type { SocketableNames } from './pobItemText';
import type { Pob2TimelessSocketOverride } from '../types/timeless';
import { normalizeTimelessSocketOverride } from './timelessCatalog';
import { formatTimelessItemText } from './timelessItemParser';
import { ownValue, translateModLineToPob } from './pobKoToEn';

export { gearTextSignature };

/** `targetVersion` PoB2 requires. Any other value opens its build conversion dialog and stops the load. */
export const POB2_TARGET_VERSION = '0_1';
export const POB2_TREE_VERSION = '0_5';
const ACTIVE_TREE_LABEL = POB2_TREE_VERSION.replaceAll('_', '.');
/** Versions supported by the current embedded engine. */
const POB2_TREE_VERSIONS = ['0_1', '0_2', '0_3', '0_4', '0_5', '1_0'];

const SLOT_TO_POB_NAME: Record<GearSlotId, string> = {
  weapon: 'Weapon 1',
  offhand: 'Weapon 2',
  helmet: 'Helmet',
  body_armour: 'Body Armour',
  gloves: 'Gloves',
  boots: 'Boots',
  amulet: 'Amulet',
  ring_1: 'Ring 1',
  ring_2: 'Ring 2',
  belt: 'Belt',
};
const GEAR_SLOT_ORDER = Object.keys(SLOT_TO_POB_NAME) as GearSlotId[];

const POB_NAME_TO_SLOT: Record<string, GearSlotId> = Object.fromEntries(
  GEAR_SLOT_ORDER.map((slotId) => [SLOT_TO_POB_NAME[slotId].toLowerCase(), slotId]),
);

const MAX_FLASKS = 2;
const MAX_CHARMS = 3;
const NOTES_MAX_CHARS = 20000;
/** Limits of the state guard. The importer clips to them, because a file over a limit would otherwise be refused whole. */
const MAX_IMPORT_FLASKS = 5;
const MAX_IMPORT_CHARMS = 6;
const MAX_IMPORT_SPECS = 20;
const MAX_JEWEL_ITEMS = 50;
const MAX_ATTRIBUTE_CHOICES = 600;
const MAX_VARIANT_OVERRIDES = 600;
const MAX_CONFIG_ENTRIES = 600;
const MAX_CONFIG_NAME_CHARS = 100;
const MAX_CONFIG_TEXT_CHARS = 1000;
const MAX_NODE_ID_DIGITS = 10;
/** Decompression zip-bomb limit (bytes). */
const MAX_INFLATED_BYTES = 32 * 1024 * 1024;

interface PobClass {
  id: number;
  ascendancies: Record<string, { index: number; internalId: string }>;
}

/** The sync extracts only upstream classes; preview classes never enter the XML codec. */
const POB_CLASSES: Record<string, PobClass> = codecClassData.classes;
const POB_GEM_GAME_IDS: Readonly<Record<string, string>> = officialGemIds;
function reverseGemIds(source: Readonly<Record<string, string>>) {
  const byItem = new Map<string, string | null>();
  for (const [skillId, itemId] of Object.entries(source)) {
    byItem.set(itemId, byItem.has(itemId) ? null : skillId);
  }
  return byItem;
}

const legacySkillsByGem = reverseGemIds(POB_GEM_GAME_IDS);
const releaseSkillsByGem = reverseGemIds(releaseGemIds);

/** PoB2 renumbered classes between tree versions. Specs without `classInternalId` use the number of their tree version. */
const LEGACY_CLASS_IDS: Record<string, Record<number, number>> = {
  '0_1': { 0: 2, 1: 6, 2: 9, 3: 1, 4: 7, 5: 10 },
  '0_2': { 0: 2, 1: 8, 2: 6, 3: 9, 4: 1, 5: 7, 6: 10 },
  '0_3': { 0: 2, 1: 8, 2: 6, 3: 9, 4: 1, 5: 7, 6: 10 },
};

const DEFAULT_POB_CLASS = 'Sorceress';

function classesForVersion(version: string): Record<string, PobClass> {
  return version === '1_0' ? releaseCodecClasses.classes : POB_CLASSES;
}

function className(classNumber: number, classes: Record<string, PobClass>): string | null {
  for (const [name, def] of Object.entries(classes)) if (def.id === classNumber) return name;
  return null;
}

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: Array<XmlNode | string>;
}

const NAMED_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', apos: "'", quot: '"' };

function characterOf(codePoint: number): string | null {
  const valid = Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff && !(codePoint >= 0xd800 && codePoint <= 0xdfff);
  return valid ? String.fromCodePoint(codePoint) : null;
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith('#x')) return characterOf(parseInt(body.slice(2), 16)) ?? whole;
    if (body.startsWith('#')) return characterOf(parseInt(body.slice(1), 10)) ?? whole;
    return ownValue(NAMED_ENTITIES, body) ?? whole;
  });
}

/** PoB2 reads only the five named entities, so the exporter never writes numeric ones. */
function escapeXml(text: string): string {
  return (
    text
      // oxlint-disable-next-line no-control-regex -- Remove invalid XML controls while preserving tab, LF and CR.
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;')
  );
}

function parseXml(src: string): XmlNode | null {
  const root: XmlNode = { tag: '#root', attrs: Object.create(null) as Record<string, string>, children: [] };
  const stack: XmlNode[] = [root];
  const attrPattern = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    const text = src.slice(i, lt === -1 ? n : lt);
    if (text.trim().length > 0) stack[stack.length - 1].children.push(decodeEntities(text));
    if (lt === -1) break;
    i = lt;
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      if (end === -1) return null;
      i = end + 3;
    } else if (src.startsWith('<![CDATA[', i)) {
      const end = src.indexOf(']]>', i + 9);
      if (end === -1) return null;
      stack[stack.length - 1].children.push(src.slice(i + 9, end));
      i = end + 3;
    } else if (src.startsWith('<?', i) || src.startsWith('<!', i)) {
      const end = src.indexOf('>', i + 2);
      if (end === -1) return null;
      i = end + 1;
    } else if (src.startsWith('</', i)) {
      const end = src.indexOf('>', i + 2);
      if (end === -1) return null;
      const tag = src.slice(i + 2, end).trim();
      const open = stack.pop();
      if (!open || stack.length === 0 || open.tag !== tag) return null;
      i = end + 1;
    } else {
      const nameMatch = /^<([A-Za-z_][\w:.-]*)/.exec(src.slice(i, i + 200));
      if (!nameMatch) return null;
      const node: XmlNode = { tag: nameMatch[1], attrs: Object.create(null) as Record<string, string>, children: [] };
      let j = i + nameMatch[0].length;
      for (;;) {
        while (j < n && /\s/.test(src[j])) j++;
        if (src[j] === '>' || (src[j] === '/' && src[j + 1] === '>') || j >= n) break;
        attrPattern.lastIndex = j;
        const attr = attrPattern.exec(src);
        if (!attr) return null;
        node.attrs[attr[1]] = decodeEntities(attr[2] ?? attr[3] ?? '');
        j = attrPattern.lastIndex;
      }
      if (j >= n) return null;
      stack[stack.length - 1].children.push(node);
      if (src[j] === '/') {
        i = j + 2;
      } else {
        stack.push(node);
        i = j + 1;
      }
    }
  }
  if (stack.length !== 1) return null;
  const first = root.children.find((c): c is XmlNode => typeof c !== 'string');
  return first ?? null;
}

function childNodes(node: XmlNode | undefined, tag?: string): XmlNode[] {
  if (!node) return [];
  return node.children.filter((c): c is XmlNode => typeof c !== 'string' && (tag === undefined || c.tag === tag));
}

function firstChild(node: XmlNode | undefined, tag: string): XmlNode | undefined {
  return childNodes(node, tag)[0];
}

interface XmlTreeSelection {
  specs: XmlNode[];
  activeIndex: number;
  activeSpec?: XmlNode;
  explicitVersion: string | null;
}

/** One source of truth for routing and parsing the XML's selected passive spec. */
function treeSelectionFromXmlRoot(root: XmlNode): XmlTreeSelection {
  const tree = firstChild(root, 'Tree');
  const specs = tree ? childNodes(tree, 'Spec') : childNodes(root, 'Spec');
  const activeIndex = Math.min(specs.length, Math.max(1, Math.floor(attrNumber(tree, 'activeSpec') ?? 1))) - 1;
  const activeSpec = specs[activeIndex];
  return {
    specs,
    activeIndex: Math.max(0, activeIndex),
    activeSpec,
    explicitVersion: attr(activeSpec, 'treeVersion')?.trim() || null,
  };
}

export function activePob2XmlCalculationVersion(xml: string): Pob2CalculationVersion | null {
  const root = parseXml(xml);
  if (!root || (root.tag !== 'PathOfBuilding2' && root.tag !== 'PathOfBuilding')) return null;
  const version = treeSelectionFromXmlRoot(root).explicitVersion ?? (root.tag === 'PathOfBuilding' ? '0_1' : null);
  if (!version) return null;
  return version === '1_0' ? '1_0' : '0_5';
}

export interface Pob2XmlTreeCandidate {
  version: Pob2CalculationVersion;
  classId: string | null;
  ascendancyId: string | null;
}

export interface Pob2XmlTreeVersionInspection {
  activeSpecIndex: number;
  specCount: number;
  title: string;
  explicitVersion: string | null;
  ambiguous: boolean;
  nodeIds: string[];
  candidates: Record<Pob2CalculationVersion, Pob2XmlTreeCandidate>;
}

function inspectPob2XmlTreeVersion(xml: string): Pob2XmlTreeVersionInspection | null {
  const root = parseXml(xml);
  if (!root || (root.tag !== 'PathOfBuilding2' && root.tag !== 'PathOfBuilding')) return null;
  const selection = treeSelectionFromXmlRoot(root);
  const explicitVersion = selection.explicitVersion ?? (root.tag === 'PathOfBuilding' ? '0_1' : null);
  const build = firstChild(root, 'Build');
  const candidate = (version: Pob2CalculationVersion): Pob2XmlTreeCandidate => {
    const parsed = selection.activeSpec ? readSpec(selection.activeSpec, version) : null;
    return {
      version,
      classId: parsed?.className ?? attr(build, 'className') ?? null,
      ascendancyId: parsed?.ascendancyName ?? attr(build, 'ascendClassName') ?? null,
    };
  };
  const activeNodes = selection.activeSpec
    ? idList(attr(selection.activeSpec, 'nodes')).concat(
        childNodes(selection.activeSpec)
          .filter((node) => /^WeaponSet[123]$/.test(node.tag))
          .flatMap((node) => idList(attr(node, 'nodes'))),
      )
    : [];
  return {
    activeSpecIndex: selection.activeIndex,
    specCount: selection.specs.length,
    title: attr(selection.activeSpec, 'title') ?? 'Default',
    explicitVersion,
    ambiguous: explicitVersion === null,
    nodeIds: [...new Set(activeNodes)],
    candidates: { '0_5': candidate('0_5'), '1_0': candidate('1_0') },
  };
}

/** Reads XML or a compressed PoB2 code without choosing a tree for an unversioned spec. */
export async function inspectPob2TreeVersionInput(input: string): Promise<Pob2XmlTreeVersionInspection | null> {
  const trimmed = input.replace(/^\uFEFF/, '').trim();
  if (!trimmed || /^WLP2:/i.test(trimmed)) return null;
  if (trimmed.startsWith('<')) return inspectPob2XmlTreeVersion(trimmed);
  try {
    const bytes = base64UrlToBytes(trimmed.replace(/\s+/g, ''));
    const inflated = await decompressZlib(bytes);
    return inspectPob2XmlTreeVersion(new TextDecoder().decode(inflated));
  } catch {
    return null;
  }
}

function textOf(node: XmlNode): string {
  return node.children.filter((c): c is string => typeof c === 'string').join('\n');
}

/** PoB2 writes the word `nil` for attributes that have no value. */
function attr(node: XmlNode | undefined, name: string): string | undefined {
  const value = node?.attrs[name];
  return value === undefined || value === 'nil' ? undefined : value;
}

function attrNumber(node: XmlNode | undefined, name: string): number | undefined {
  const value = attr(node, name);
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

const boundedSelection = (n: number) => Math.max(1, Math.min(100, Math.round(n)));

function idList(value: string | undefined): string[] {
  return (value ?? '').match(/\d+/g) ?? [];
}

class XmlWriter {
  private lines: string[] = [];
  private depth = 0;

  private pad(): string {
    return '\t'.repeat(this.depth);
  }

  private attrText(attrs: Record<string, string | number | boolean | undefined | null>): string {
    return Object.entries(attrs)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => ` ${k}="${escapeXml(String(v))}"`)
      .join('');
  }

  leaf(tag: string, attrs: Record<string, string | number | boolean | undefined | null> = {}): void {
    this.lines.push(`${this.pad()}<${tag}${this.attrText(attrs)}/>`);
  }

  open(tag: string, attrs: Record<string, string | number | boolean | undefined | null> = {}): void {
    this.lines.push(`${this.pad()}<${tag}${this.attrText(attrs)}>`);
    this.depth++;
  }

  close(tag: string): void {
    this.depth--;
    this.lines.push(`${this.pad()}</${tag}>`);
  }

  /** Element whose body is text. The body starts on its own line, as PoB2 writes item text. */
  text(tag: string, attrs: Record<string, string | number | boolean | undefined | null>, body: string): void {
    this.lines.push(`${this.pad()}<${tag}${this.attrText(attrs)}>`);
    this.lines.push(escapeXml(body));
    this.lines.push(`${this.pad()}</${tag}>`);
  }

  /** Element whose body is text on the same line as the tags. PoB2 reads a custom modifier block this way. */
  inlineText(tag: string, attrs: Record<string, string | number | boolean | undefined | null>, body: string): void {
    this.lines.push(`${this.pad()}<${tag}${this.attrText(attrs)}>${escapeXml(body)}</${tag}>`);
  }

  toString(): string {
    return this.lines.join('\n');
  }
}

export interface Pob2XmlExport {
  xml: string;
  warnings: string[];
  unmappedSettings: string[];
}

interface SpecSnapshot {
  classId?: string;
  ascendancyId?: string;
  title: string;
  treeVersion?: string;
  allocatedNodeIds: string[];
  socketedJewels: Record<string, string>;
  jewelItems: Record<string, string>;
  timelessOverrides: Record<string, Pob2TimelessSocketOverride>;
  weaponSetNodes?: Pob2WeaponSetNodes;
  anointedNodeId?: string | null;
  attributeNodeChoices: Record<string, 'str' | 'dex' | 'int'>;
  variantOverrides: Record<string, string>;
}

function snapshotOfActive(state: Pob2BuildState, title: string): SpecSnapshot {
  return {
    title,
    classId: state.classId, ascendancyId: state.ascendancyId,
    treeVersion: state.treeVersion,
    allocatedNodeIds: state.allocatedNodeIds,
    socketedJewels: state.socketedJewels,
    jewelItems: state.jewelItems ?? {},
    timelessOverrides: state.timelessOverrides ?? {},
    weaponSetNodes: state.weaponSetNodes,
    anointedNodeId: state.anointedNodeId,
    attributeNodeChoices: state.attributeNodeChoices ?? {},
    variantOverrides: state.variantOverrides ?? {},
  };
}

function snapshotOfSpec(spec: Pob2TreeSpec): SpecSnapshot {
  return {
    title: spec.nameKo,
    classId: spec.classId, ascendancyId: spec.ascendancyId,
    treeVersion: spec.treeVersion,
    allocatedNodeIds: spec.allocatedNodeIds,
    socketedJewels: spec.socketedJewels,
    jewelItems: spec.jewelItems ?? {},
    timelessOverrides: spec.timelessOverrides ?? {},
    weaponSetNodes: spec.weaponSetNodes,
    anointedNodeId: spec.anointedNodeId,
    attributeNodeChoices: spec.attributeNodeChoices ?? {},
    variantOverrides: spec.variantOverrides ?? {},
  };
}

/** The specs to write and the 1-based index of the active one. The top-level state is always the active spec. */
function specsToWrite(state: Pob2BuildState): { specs: SpecSnapshot[]; activeIndex: number } {
  const saved = state.treeSpecs ?? [];
  if (saved.length === 0) return { specs: [snapshotOfActive(state, 'Default')], activeIndex: 1 };
  const activeAt = saved.findIndex((s) => s.id === state.activeTreeSpecId);
  if (activeAt === -1) {
    return { specs: [snapshotOfActive(state, 'Default'), ...saved.map(snapshotOfSpec)], activeIndex: 1 };
  }
  const specs = saved.map((s, idx) => (idx === activeAt ? snapshotOfActive(state, s.nameKo) : snapshotOfSpec(s)));
  return { specs, activeIndex: activeAt + 1 };
}

function jewelBaseName(jewel: Pob2JewelItem): string {
  const key = `${jewel.nameEn} ${jewel.id}`.toLowerCase();
  const color = /ruby/.test(key) ? 'Ruby' : /emerald/.test(key) ? 'Emerald' : /sapphire/.test(key) ? 'Sapphire' : 'Diamond';
  return jewel.rarity === 'timelost' ? `Time-Lost ${color}` : color;
}

function jewelText(jewel: Pob2JewelItem): string {
  return [
    `Rarity: ${jewel.rarity === 'unique' ? 'UNIQUE' : 'RARE'}`,
    jewel.nameEn,
    jewelBaseName(jewel),
    'Implicits: 0',
    ...jewel.stats.map((line) => translateModLineToPob(line).text),
  ].join('\n');
}

type PobInputValue = number | boolean | string;

const MAPPED_INPUT_SOURCE = 'wraeclast-ledger';

/** PoB2 quest reward checkboxes that carry the rewards the app models. They are on by default in PoB2. */
const QUEST_INPUTS = {
  fireResPct: "questAct 3Jiquani's MachinariumBlackjaw",
  coldResPct: 'questAct 1ClearfellBeira',
  lightningResPct: 'questAct 2Spires of DesharSisters of Garukhan Shrine',
  life: 'questAct 1Ogham ManorCandlemass',
} as const;
const QUEST_RES_PCT = 10;
const QUEST_LIFE = 20;
const QUEST_SPIRIT_INPUTS: ReadonlyArray<[string, number]> = [
  ['questAct 1FreythornKing In The Mists', 30],
  ['questAct 3Azak BogIgnagduk', 30],
  ['questInterlude 3Kriar VillageLythara', 40],
];

const CONDITION_INPUTS: Readonly<Record<string, ReadonlyArray<readonly [string, PobInputValue]>>> = {
  lowLife: [['conditionLowLife', true]],
  fullLife: [['conditionFullLife', true]],
  moving: [['conditionMoving', true]],
  // This input is the seconds spent stationary, and any positive value makes the condition hold.
  stationary: [['conditionStationary', 1]],
  sprinting: [['conditionSprinting', true]],
  shapeshifted: [['conditionShapeshifted', true]],
  surrounded: [['conditionSurrounded', true]],
  channelling: [['conditionChannelling', true]],
  leeching: [['conditionLeeching', true]],
  companionPresent: [['companionInPresence', true]],
  hasTotem: [['conditionHaveTotem', true], ['conditionSummonedTotemRecently', true]],
  flaskActive: [['conditionUsingFlask', true]],
  selfAilment: [
    ['conditionIgnited', true],
    ['conditionChilled', true],
    ['conditionShocked', true],
    ['conditionFrozen', true],
    ['conditionBleeding', true],
    ['conditionPoisoned', true],
  ],
  killedRecently: [['conditionKilledRecently', true]],
  critRecently: [['conditionCritRecently', true]],
  hitRecently: [['conditionBeenHitRecently', true]],
  stunnedRecently: [['conditionStunnedRecently', true]],
  infusionConsumedRecently: [['conditionInfusionConsumedRecently', true]],
  hitEnemyRecently: [['conditionHitRecently', true]],
  triggeredRecently: [['conditionTriggeredSkillRecently', true]],
  ailmentInflictedRecently: [
    ['conditionIgnitedEnemyRecently', true],
    ['conditionShockedEnemyRecently', true],
    ['conditionChilledEnemyRecently', true],
    ['conditionFrozenEnemyRecently', true],
  ],
  enemyRareOrUnique: [['conditionEnemyRareOrUnique', true]],
  enemyLowLife: [['conditionEnemyLowLife', true]],
  enemyFullLife: [['conditionEnemyFullLife', true]],
  enemyImmobilised: [['conditionEnemyImmobilised', true]],
  enemyStunned: [['conditionEnemyStunned', true], ['conditionEnemyHeavyStunned', true]],
  enemyDazed: [['conditionEnemyDazed', true]],
  enemyBlinded: [['conditionEnemyBlinded', true]],
  enemyShocked: [['conditionEnemyShocked', true]],
  enemyElectrocuted: [['conditionEnemyElectrocuted', true]],
  enemyIgnited: [['conditionEnemyIgnited', true], ['conditionEnemyBurning', true]],
  enemyChilled: [['conditionEnemyChilled', true]],
  enemyFrozen: [['conditionEnemyFrozen', true]],
  enemyBleeding: [['conditionEnemyBleeding', true]],
  enemyPoisoned: [['conditionEnemyPoisoned', true]],
  enemyPinned: [['conditionEnemyPinned', true]],
  enemyCursed: [['conditionEnemyCursed', true]],
};

export interface PobSettings {
  inputs: Record<string, PobInputValue>;
  customLines: string[];
  unmapped: string[];
}

function closestSpiritRewards(wanted: number): { picked: Set<string>; sum: number } {
  let best = { picked: new Set<string>(), sum: 0 };
  for (let mask = 0; mask < 1 << QUEST_SPIRIT_INPUTS.length; mask++) {
    const picked = new Set<string>();
    let sum = 0;
    QUEST_SPIRIT_INPUTS.forEach(([name, value], idx) => {
      if (mask & (1 << idx)) {
        picked.add(name);
        sum += value;
      }
    });
    const gap = Math.abs(sum - wanted);
    const bestGap = Math.abs(best.sum - wanted);
    if (gap < bestGap || (gap === bestGap && sum > best.sum)) best = { picked, sum };
  }
  return best;
}

export function mapBuildSettingsToPob(state: Pob2BuildState): PobSettings {
  const config = resolveBuildConfig(state.config);
  const inputs: Record<string, PobInputValue> = {};
  const unmapped: string[] = [];

  inputs.resistancePenalty = resistPenaltyPct(config.resistPenaltyActs, state.level);

  // Quest rewards. PoB2 turns every reward on unless told otherwise, so each modelled one is written explicitly.
  const { quest } = config;
  for (const key of ['fireResPct', 'coldResPct', 'lightningResPct'] as const) {
    inputs[QUEST_INPUTS[key]] = quest[key] >= QUEST_RES_PCT / 2;
    if (quest[key] !== 0 && quest[key] !== QUEST_RES_PCT) {
      unmapped.push(`퀘스트 보상 ${key === 'fireResPct' ? '화염' : key === 'coldResPct' ? '냉기' : '번개'} 저항 ${quest[key]}%: PoB2 퀘스트 보상은 ${QUEST_RES_PCT}% 한 단계뿐이라 ${quest[key] >= QUEST_RES_PCT / 2 ? QUEST_RES_PCT : 0}%로 보냈습니다.`);
    }
  }
  inputs[QUEST_INPUTS.life] = quest.life >= QUEST_LIFE / 2;
  if (quest.life !== 0 && quest.life !== QUEST_LIFE) {
    unmapped.push(`퀘스트 보상 생명력 +${quest.life}: PoB2 퀘스트 보상은 +${QUEST_LIFE} 한 단계뿐이라 ${quest.life >= QUEST_LIFE / 2 ? QUEST_LIFE : 0}으로 보냈습니다.`);
  }
  const spirit = closestSpiritRewards(quest.spirit);
  for (const [name] of QUEST_SPIRIT_INPUTS) inputs[name] = spirit.picked.has(name);
  if (spirit.sum !== quest.spirit) {
    unmapped.push(`퀘스트 보상 정신력 +${quest.spirit}: PoB2 퀘스트 보상은 +30, +30, +40만 있어 +${spirit.sum}로 보냈습니다.`);
  }

  if (config.conditions === null) {
    unmapped.push('전투 조건 "모든 조건부 줄 적용": PoB2에는 조건부 줄을 한꺼번에 켜는 설정이 없어 조건을 보내지 않았습니다.');
  } else {
    const defaults = defaultCombatConditions();
    for (const condition of COMBAT_CONDITIONS) {
      const set = config.conditions[condition.id] ?? defaults[condition.id];
      const targets = CONDITION_INPUTS[condition.id];
      if (!targets) {
        if (set) unmapped.push(`전투 조건 "${condition.labelKo}": PoB2에 같은 뜻의 설정이 없어 보내지 않았습니다.`);
        continue;
      }
      if (set) for (const [name, value] of targets) inputs[name] = value;
    }
  }

  if (Number.isFinite(state.enemyResPct)) {
    for (const name of ['enemyFireResist', 'enemyColdResist', 'enemyLightningResist']) inputs[name] = state.enemyResPct;
  }
  if (Number.isFinite(state.enemyLevel)) inputs.enemyLevel = Math.max(1, Math.round(state.enemyLevel));
  inputs.enemyPhysicalDamage = config.enemyHitDamage;

  const customLines: string[] = [];
  if (config.enemyDamageTakenIncPct > 0) customLines.push(`Nearby Enemies take ${config.enemyDamageTakenIncPct}% increased Damage`);
  for (const line of config.customModLines) {
    const result = translateModLineToPob(line);
    if (/[\u3131-\u318E\uAC00-\uD7A3]/.test(result.text)) {
      unmapped.push(`사용자 지정 줄 "${line}": PoB2 문법으로 바꾸지 못해 보내지 않았습니다.`);
      continue;
    }
    customLines.push(result.text);
  }
  return { inputs, customLines, unmapped };
}

/** App gems absent from pinned PoB2 0.5 data (verified in tests/pob2XmlCodecEngine.test.ts). */
export const POB2_ABSENT_GEM_IDS: ReadonlySet<string> = new Set(['ShadowIzaroTrap10', 'VarashtaKelariCommand10']);

/** Ignores per-support metadata array if length differs from supportIds. */
function alignedList(list: number[] | undefined, supportCount: number): number[] | undefined {
  return list && list.length === supportCount ? list : undefined;
}

function treeNodeName(bundle: LoadedPob2Bundle | null | undefined, nodeId: string | null | undefined): string | undefined {
  return nodeId ? bundle?.tree.nodes[nodeId]?.name : undefined;
}

export function exportPob2XmlDetailed(state: Pob2BuildState, bundle?: LoadedPob2Bundle | null): Pob2XmlExport {
  const warnings = (state.formatDiagnostics?.inputLosses ?? []).map(loss => loss.reason);
  const names = socketableNames(bundle?.socketables);
  const gemsById = new Map<string, string>();
  for (const g of bundle?.gems.activeSkills ?? []) gemsById.set(g.id, g.name);
  for (const g of bundle?.gems.supportGems ?? []) gemsById.set(g.id, g.name);
  for (const t of BLOODFORGED_TRIGGER_SKILLS) {
    gemsById.set(t.skillId, t.grantedSkillNameEn);
    if (t.altSkillId) gemsById.set(t.altSkillId, t.grantedSkillNameEn);
  }
  for (const d of BLOODFORGED_DIRECT_GRANT_SKILLS) {
    if (!gemsById.has(d.skillId)) gemsById.set(d.skillId, d.grantedSkillNameEn);
  }
  const catalogueJewels = new Map((bundle?.socketables.jewels ?? []).map((j) => [j.id, j]));

  const itemTexts: string[] = [];
  const itemPobNames: string[] = [];
  const pobFullNameFromItemText = (raw: string): string => {
    const parsed = parsePobItemText(raw);
    const single = parsed.rarity === 'NORMAL' || parsed.rarity === 'MAGIC';
    if (single || !parsed.name || parsed.name === parsed.baseType) return parsed.baseType || parsed.name;
    return `${parsed.name}, ${parsed.baseType}`;
  };
  const itemGrantsSkillId = (raw: string, skillId: string): boolean => {
    const parsed = parsePobItemText(raw);
    const wantedName = gemsById.get(skillId)?.toLowerCase();
    for (const line of [...parsed.implicitLines, ...parsed.explicitLines]) {
      const m = line.match(/^grants\s+skill\s*:\s*(?:level\s+\d+(?:\.\d+)?\s+)?(.+)$/i);
      if (!m) continue;
      const grantName = m[1].trim();
      const trig = findBloodforgedTriggerBySkillName(grantName);
      if (trig && (trig.skillId === skillId || trig.altSkillId === skillId)) return true;
      const direct = findBloodforgedDirectBySkillName(grantName);
      if (direct && direct.skillId === skillId) return true;
      if (wantedName && grantName.toLowerCase() === wantedName) return true;
    }
    return false;
  };
  const addItem = (text: string): number => {
    itemTexts.push(text);
    itemPobNames.push(pobFullNameFromItemText(text));
    return itemTexts.length;
  };

  const withReport = <T>(label: string, build: (onUntranslated: (text: string) => void) => T): T => {
    const lost: string[] = [];
    const result = build((text) => lost.push(text));
    if (lost.length > 0) {
      const shown = lost.slice(0, 6).map((line) => `"${line.slice(0, 80)}"`).join(', ');
      const more = lost.length > 6 ? ` 외 ${lost.length - 6}개` : '';
      warnings.push(`아이템 '${label.slice(0, 60)}': PoB2가 읽지 못하는 줄 ${lost.length}개는 PoB2 계산에 들어가지 않습니다. ${shown}${more}`);
    }
    return result;
  };

  const slotRefs: Array<{ name: string; itemId: number; active?: boolean }> = [];
  const primaryWeaponItemIds: Partial<Record<'weapon' | 'offhand', number>> = {};
  const anointName = treeNodeName(bundle, state.anointedNodeId) ?? null;
  for (const slotId of GEAR_SLOT_ORDER) {
    const slot = state.gear[slotId];
    if (!slot || isEmptyGearSlot(slot)) continue;
    const text = withReport(slot.nameKo, (onUntranslated) =>
      buildPobItemText(slot, { names, anointName: slotId === 'amulet' ? anointName : undefined, onUntranslated }),
    );
    const itemId = addItem(text);
    slotRefs.push({ name: SLOT_TO_POB_NAME[slotId], itemId });
    if (slotId === 'weapon' || slotId === 'offhand') primaryWeaponItemIds[slotId] = itemId;
  }
  if (state.weaponSet2 || state.weaponSet2Shared) {
    const swaps: Array<[string, 'weapon' | 'offhand', EquippedGearSlot | undefined]> = [
      ['Weapon 1 Swap', 'weapon', state.weaponSet2?.weapon],
      ['Weapon 2 Swap', 'offhand', state.weaponSet2?.offhand],
    ];
    for (const [name, slotId, slot] of swaps) {
      if (state.weaponSet2Shared?.[slotId]) {
        const itemId = primaryWeaponItemIds[slotId];
        if (itemId) slotRefs.push({ name, itemId });
        continue;
      }
      if (slot && !isEmptyGearSlot(slot)) {
        const text = withReport(slot.nameKo, (onUntranslated) => buildPobItemText(slot, { names, onUntranslated }));
        slotRefs.push({ name, itemId: addItem(text) });
      }
    }
  }
  if (state.weaponSet3) {
    for (const id of ['weapon', 'offhand'] as const) {
      const slot = state.weaponSet3[id];
      if (isEmptyGearSlot(slot)) continue;
      const text = withReport(slot.nameKo, onUntranslated => buildPobItemText(slot, { names, onUntranslated }));
      slotRefs.push({ name: SLOT_TO_POB_NAME[id] + ' Set 3', itemId: addItem(text) });
    }
  }
  const flasks: Pob2FlaskSlot[] = state.flasks ?? [];
  if (flasks.length > MAX_FLASKS) warnings.push(`플라스크 ${flasks.length}개 중 PoB2 슬롯 수(${MAX_FLASKS})를 넘는 ${flasks.length - MAX_FLASKS}개는 내보내지 않았습니다.`);
  flasks.slice(0, MAX_FLASKS).forEach((flask, idx) => {
    const text = withReport(flask.nameKo, (onUntranslated) => buildPobFlaskText(flask, { onUntranslated }));
    slotRefs.push({ name: `Flask ${idx + 1}`, itemId: addItem(text), active: flask.enabled });
  });
  const charms: Pob2CharmSlot[] = state.charms ?? [];
  const charmsLimit = (state.treeVersion === '1_0' || state.patchMode === '1.0' || bundle?.tree.version === '1_0') ? MAX_IMPORT_CHARMS : MAX_CHARMS;
  if (charms.length > charmsLimit) warnings.push(`호신부 ${charms.length}개 중 PoB2 슬롯 수(${charmsLimit})를 넘는 ${charms.length - charmsLimit}개는 내보내지 않았습니다.`);
  charms.slice(0, charmsLimit).forEach((charm, idx) => {
    const text = withReport(charm.nameKo, (onUntranslated) => buildPobCharmText(charm, { onUntranslated }));
    slotRefs.push({ name: `Charm ${idx + 1}`, itemId: addItem(text), active: charm.enabled });
  });

  const { specs, activeIndex } = specsToWrite(state);
  const specJewelIds: Array<Array<[string, number]>> = specs.map((spec) => {
    const out: Array<[string, number]> = [];
    const nodeIds = new Set([
      ...Object.keys(spec.socketedJewels),
      ...Object.keys(spec.jewelItems),
      ...Object.keys(spec.timelessOverrides),
    ]);
    for (const nodeId of nodeIds) {
      if (!/^\d+$/.test(nodeId)) continue;
      const text = spec.jewelItems[nodeId];
      if (text) {
        out.push([nodeId, addItem(text)]);
        continue;
      }
      const timeless = spec.timelessOverrides[nodeId];
      if (timeless) {
        const normalized = normalizeTimelessSocketOverride(timeless);
        if (normalized) {
          out.push([
            nodeId,
            addItem(
              formatTimelessItemText({
                family: normalized.family,
                seed: normalized.seed,
                leader: normalized.leader,
                desecratedIds: normalized.desecrated,
              }),
            ),
          ]);
          continue;
        }
      }
      const jewel = catalogueJewels.get(spec.socketedJewels[nodeId]);
      if (jewel) out.push([nodeId, addItem(jewelText(jewel))]);
      else warnings.push(`주얼 소켓 ${nodeId}의 주얼 '${spec.socketedJewels[nodeId]}'은 데이터가 없어 내보내지 않았습니다.`);
    }
    return out;
  });

  const defaultTreeVersion = state.treeVersion ?? (state.patchMode === '1.0' || bundle?.tree.version === '1_0'
    ? '1_0' : POB2_TREE_VERSIONS.includes(bundle?.tree.version ?? '') ? bundle!.tree.version : POB2_TREE_VERSION);
  const classes = classesForVersion(defaultTreeVersion);
  const gemIds: Readonly<Record<string, string>> = defaultTreeVersion === '1_0' ? releaseGemIds : POB_GEM_GAME_IDS;
  const requestedClass = ownValue(classes, state.classId);
  const classKey = requestedClass ? state.classId : DEFAULT_POB_CLASS;
  const classDef = requestedClass ?? classes[DEFAULT_POB_CLASS];
  const treeLabel = defaultTreeVersion.replaceAll('_', '.');
  if (!requestedClass) warnings.push(`클래스 '${state.classId}'은 PoB2 ${treeLabel} 트리에 없어 기본 클래스 ${DEFAULT_POB_CLASS}로 내보냈습니다.`);
  const ascDef = requestedClass ? ownValue(classDef.ascendancies, state.ascendancyId) : undefined;
  if (requestedClass && state.ascendancyId && !ascDef) warnings.push(`전직 '${state.ascendancyId}'은 PoB2 ${treeLabel} 트리에 없어 전직 없음으로 내보냈습니다.`);


  // Keep ordinary group indices stable for the editor. PoB reconciles granted groups by source + slot + skill.
  const groups = [...state.skills, ...(state.grantedSkills ?? [])];
  const mainIndex = Math.max(1, groups.findIndex(s => s.id === (state.activeGrantedSkillId ?? state.activeSkillSetupId)) + 1);
  const selectedSet = activeGearSet(state);
  const secondSet = selectedSet === 2;

  const w = new XmlWriter();
  w.open('PathOfBuilding2');
  w.leaf('Build', {
    targetVersion: POB2_TARGET_VERSION,
    viewMode: 'TREE',
    level: state.level,
    className: classKey,
    ascendClassName: ascDef ? state.ascendancyId : 'None',
    mainSocketGroup: mainIndex,
    characterLevelAutoMode: 'false',
    buildName: state.buildName,
  });

  w.open('Tree', { activeSpec: activeIndex });
  specs.forEach((spec, specIdx) => {
    const ws1 = (spec.weaponSetNodes?.set1 ?? []).filter((id) => /^\d+$/.test(id));
    const ws2 = (spec.weaponSetNodes?.set2 ?? []).filter((id) => /^\d+$/.test(id));
    const ws3 = (spec.weaponSetNodes?.set3 ?? []).filter((id) => /^\d+$/.test(id));
    const allNodes = [...new Set([...spec.allocatedNodeIds.filter((id) => /^\d+$/.test(id)), ...ws1, ...ws2, ...ws3])];
    const specClasses = classesForVersion(spec.treeVersion ?? defaultTreeVersion);
    const specClass = ownValue(specClasses, spec.classId ?? classKey) ?? classDef;
    const specAsc = ownValue(specClass.ascendancies, spec.ascendancyId ?? state.ascendancyId);
    w.open('Spec', {
      title: spec.title,
      treeVersion: spec.treeVersion ?? defaultTreeVersion,
      classId: specClass.id,
      ascendClassId: specAsc?.index ?? 0,
      classInternalId: specClass.id,
      ascendancyInternalId: specAsc?.internalId ?? '',
      secondaryAscendClassId: 0,
      masteryEffects: '',
      nodes: allNodes.join(','),
      anointedNode: spec.anointedNodeId ?? undefined,
    });
    if (ws1.length > 0) w.leaf('WeaponSet1', { nodes: ws1.join(',') });
    if (ws2.length > 0) w.leaf('WeaponSet2', { nodes: ws2.join(',') });
    if (ws3.length > 0) {
      w.leaf('WeaponSet3', { nodes: ws3.join(',') });
    }
    w.open('Sockets');
    for (const [nodeId, itemId] of specJewelIds[specIdx]) w.leaf('Socket', { nodeId, itemId });
    w.close('Sockets');
    const byAttr: Record<'str' | 'dex' | 'int', string[]> = { str: [], dex: [], int: [] };
    for (const [nodeId, choice] of Object.entries(spec.attributeNodeChoices)) {
      if (/^\d+$/.test(nodeId) && (choice === 'str' || choice === 'dex' || choice === 'int')) byAttr[choice].push(nodeId);
    }
    const variants = Object.entries(spec.variantOverrides).filter(
      ([nodeId, effectId]) => isNodeIdText(nodeId) && isNodeIdText(effectId),
    );
    if (byAttr.str.length + byAttr.dex.length + byAttr.int.length > 0 || variants.length > 0) {
      w.open('Overrides');
      if (byAttr.str.length + byAttr.dex.length + byAttr.int.length > 0) {
        w.leaf('AttributeOverride', {
          strNodes: byAttr.str.join(','),
          dexNodes: byAttr.dex.join(','),
          intNodes: byAttr.int.join(','),
        });
      }
      for (const [nodeId, effectId] of variants) w.leaf('VariantOverride', { nodeId, effectId });
      w.close('Overrides');
    }
    const timelessEntries = Object.entries(spec.timelessOverrides)
      .filter(([socketId]) => isNodeIdText(socketId))
      .map(([socketId, raw]) => [socketId, normalizeTimelessSocketOverride(raw)] as const)
      .filter((entry): entry is readonly [string, Pob2TimelessSocketOverride] => entry[1] !== null);
    if (timelessEntries.length > 0) {
      w.open('WlTimelessOverrides');
      for (const [socketId, entry] of timelessEntries) {
        const notablePairs = Object.entries(entry.conqueredNotables).sort(([a], [b]) => Number(a) - Number(b));
        const attrs = {
          socketId,
          family: entry.family,
          seed: entry.seed,
          leader: entry.leader,
          desecrated: entry.desecrated?.length ? entry.desecrated.join(',') : undefined,
          tributeOverride: entry.tributeOverride,
        };
        if (notablePairs.length > 0) {
          w.open('TimelessSocket', attrs);
          for (const [nodeId, legionId] of notablePairs) w.leaf('Notable', { nodeId, legionId });
          w.close('TimelessSocket');
        } else {
          w.leaf('TimelessSocket', attrs);
        }
      }
      w.close('WlTimelessOverrides');
    }
    w.close('Spec');
  });
  w.close('Tree');

  // PoB2 0.5 has no gem for newer app content. The gem is written under its own id, and PoB2 reports it as unknown.
  const absentGems = new Map<string, string>();
  const noteIfAbsent = (gemId: string) => {
    if (!POB2_ABSENT_GEM_IDS.has(gemId) || absentGems.has(gemId)) return;
    absentGems.set(gemId, gemsById.get(gemId) ?? gemId);
  };

  w.open('Skills', { activeSkillSet: 1, defaultGemLevel: 'normalMaximum', defaultGemQuality: 0 });
  w.open('SkillSet', { id: 1 });
  for (const setup of groups) {
    const granted = 'source' in setup ? setup as PobGrantedSkill : undefined;
    const targetSlot = granted ? granted.sourceSlot : setup.grantedBySlot
      ? (setup.grantedWeaponSet === 2 || setup.grantedWeaponSet === 3) && (setup.grantedBySlot === 'weapon' || setup.grantedBySlot === 'offhand')
        ? `${SLOT_TO_POB_NAME[setup.grantedBySlot]} ${setup.grantedWeaponSet === 3 ? 'Set 3' : 'Swap'}`
        : SLOT_TO_POB_NAME[setup.grantedBySlot]
      : undefined;
    const slotItem = targetSlot ? slotRefs.find(ref => ref.name === targetSlot) : undefined;
    const slotItemName = slotItem ? itemPobNames[slotItem.itemId - 1] : undefined;
    const slotItemText = slotItem ? itemTexts[slotItem.itemId - 1] : undefined;
    let source: string | undefined;
    if (granted) {
      source = slotItem && granted.source.startsWith('Item:')
        ? (slotItemName ? `Item:${slotItem.itemId}:${slotItemName}` : granted.source.replace(/^Item:\d+:/, `Item:${slotItem.itemId}:`))
        : granted.source;
    } else if (slotItem && slotItemName && slotItemText && itemGrantsSkillId(slotItemText, setup.activeSkillId)) {
      source = `Item:${slotItem.itemId}:${slotItemName}`;
    }
    const disabled = new Set(setup.disabledSupportIndices ?? []);
    const rawCount = setup.dpsCount ?? setup.count;
    const count = rawCount && rawCount > 1 ? Math.min(100, Math.max(1, Math.round(rawCount))) : undefined;
    const levels = alignedList(setup.supportLevels, setup.supportIds.length);
    const qualities = alignedList(setup.supportQualities, setup.supportIds.length);
    const corruptions = alignedList(setup.supportCorruptLevels, setup.supportIds.length);
    for (const [label, list] of [['레벨', setup.supportLevels], ['품질', setup.supportQualities], ['타락 레벨', setup.supportCorruptLevels]] as const) {
      if (list && list.length !== setup.supportIds.length) {
        warnings.push(`스킬 '${setup.nameKo}': 보조 젬 ${label} 목록(${list.length}개)이 보조 젬 칸 수(${setup.supportIds.length}개)와 달라 어느 젬의 값인지 알 수 없어 기본값으로 내보냈습니다.`);
      }
    }
    if (defaultTreeVersion !== '1_0') {
      noteIfAbsent(setup.activeSkillId);
      for (const supportId of setup.supportIds.slice(0, Math.max(0, setup.linkSockets - 1))) if (supportId) noteIfAbsent(supportId);
    }
    w.open('Skill', {
      enabled: setup.enabled,
      includeInFullDPS: setup.includeInFullDps === true,
      label: setup.nameKo,
      groupCount: count,
      skillPart: setup.skillPart,
      set1: !setup.weaponSetExcluded && (setup.allowedWeaponSets?.includes(1) ?? (setup.weaponSet !== 2 && setup.weaponSet !== 3)),
      set2: !setup.weaponSetExcluded && (setup.allowedWeaponSets?.includes(2) ?? (setup.weaponSet !== 1 && setup.weaponSet !== 3)),
      set3: defaultTreeVersion === '1_0' ? !setup.weaponSetExcluded && (setup.allowedWeaponSets?.includes(3) ?? (setup.weaponSet !== 1 && setup.weaponSet !== 2)) : undefined,
      source,
      slot: targetSlot,
      wlLinkSockets: setup.linkSockets > setup.supportIds.filter(Boolean).length + 1 ? setup.linkSockets : undefined,
      mainActiveSkill: setup.mainActiveSkill ?? 1,
      mainActiveSkillCalcs: setup.mainActiveSkillCalcs ?? 1,
    });
    const activeGemAttrs = {
      nameSpec: gemsById.get(setup.activeSkillId) ?? setup.activeSkillId,
      skillId: setup.activeSkillId,
      gemId: ownValue(gemIds, setup.activeSkillId),
      level: setup.gemLevel,
      quality: setup.quality,
      corruptLevel: setup.corruptLevel ? setup.corruptLevel : undefined,
      skillPart: setup.skillPart,
      enabled: setup.activeGemEnabled !== false,
      count: count ?? 1,
      enableGlobal1: true,
      enableGlobal2: false,
    };
    if (setup.statSet !== undefined) {
      w.open('Gem', activeGemAttrs);
      w.leaf('StatSetIndex', { grantedEffect: setup.activeSkillId, index: setup.statSet });
      w.close('Gem');
    } else {
      w.leaf('Gem', activeGemAttrs);
    }
    setup.supportIds.slice(0, Math.max(0, setup.linkSockets - 1)).forEach((supportId, idx) => {
      if (!supportId) return;
      const settings = setup.linkedGemSettings?.[idx];
      const linkedGem = {
        wlSocketIndex: setup.supportIds.slice(0, idx).some(id => !id) ? idx : undefined,
        skillPart: settings?.skillPart,
        nameSpec: gemsById.get(supportId) ?? supportId,
        skillId: supportId,
        gemId: ownValue(gemIds, supportId),
        level: levels?.[idx] ?? 20,
        quality: qualities?.[idx] ?? 0,
        corruptLevel: corruptions?.[idx] ? corruptions[idx] : undefined,
        enabled: !disabled.has(idx),
        count: settings?.count ?? 1,
        enableGlobal1: true,
        enableGlobal2: false,
      };
      if (settings?.statSet !== undefined) {
        w.open('Gem', linkedGem);
        w.leaf('StatSetIndex', { grantedEffect: supportId, index: settings.statSet });
        w.close('Gem');
      } else w.leaf('Gem', linkedGem);
    });
    w.close('Skill');
  }
  w.close('SkillSet');
  w.close('Skills');
  for (const [gemId, name] of absentGems) {
    warnings.push(`젬 '${name}'(${gemId})은 PoB2 ${ACTIVE_TREE_LABEL} 데이터에 없는 젬이라 PoB2가 알아보지 못합니다. 다른 젬으로 바꾸지 않고 그대로 내보냈습니다.`);
  }

  w.open('Items', { activeItemSet: 1, useSecondWeaponSet: secondSet, weaponSet: defaultTreeVersion === '1_0' ? selectedSet : undefined });
  itemTexts.forEach((text, idx) => w.text('Item', { id: idx + 1 }, text));
  w.open('ItemSet', { id: 1, title: 'Default', useSecondWeaponSet: secondSet, weaponSet: defaultTreeVersion === '1_0' ? selectedSet : undefined });
  for (const ref of slotRefs) w.leaf('Slot', { name: ref.name, itemId: ref.itemId, active: ref.active ? true : undefined });
  w.close('ItemSet');
  w.close('Items');

  const settings = mapBuildSettingsToPob(state);
  // Omit unchanged import-derived inputs so PoB2 keeps defaults; pobConfig wins.
  const untouched = state.pobMappedAtImport ?? {};
  const mapped = Object.fromEntries(Object.entries(settings.inputs).filter(([name, value]) => !(Object.hasOwn(untouched, name) && untouched[name] === value)));
  const inputs: Record<string, PobInputValue> = { ...mapped, ...state.pobConfig };
  w.open('Config', { activeConfigSet: 1 });
  w.open('ConfigSet', { id: 1, title: 'Default' });
  const explicit = state.pobConfig ?? {};
  for (const [name, value] of Object.entries(inputs)) {
    if (!/^[\w '.-]{1,100}$/.test(name)) continue;
    const source = Object.hasOwn(explicit, name) ? undefined : MAPPED_INPUT_SOURCE;
    if (typeof value === 'number' && Number.isFinite(value)) w.leaf('Input', { name, number: value, source });
    else if (typeof value === 'boolean') w.leaf('Input', { name, boolean: value, source });
    else if (typeof value === 'string') w.leaf('Input', { name, string: value, source });
  }
  const blocks = state.customModifierBlocks ?? [];
  // PoB uses legacy customMods only when there is no nonempty block. Migrate it
  // before appending new ledger lines so editing a legacy build cannot shadow it.
  const migrateLegacy = typeof inputs.customMods === 'string' && inputs.customMods &&
    (!blocks.length || (blocks.length === 1 && !blocks[0].text)) && settings.customLines.length > 0;
  if (migrateLegacy) {
    w.inlineText('CustomModifierBlock', { title: 'Default', enabled: true }, String(inputs.customMods));
  } else {
    for (const block of blocks) w.inlineText('CustomModifierBlock', { title: block.title, enabled: block.enabled }, block.text);
  }
  if (settings.customLines.length > 0) {
    w.inlineText('CustomModifierBlock', { title: 'Wraeclast Ledger', enabled: true }, settings.customLines.join('\n'));
  }
  w.close('ConfigSet');
  w.close('Config');

  if (state.notes) w.text('Notes', {}, state.notes);
  w.close('PathOfBuilding2');

  return { xml: `<?xml version="1.0" encoding="UTF-8"?>\n${w.toString()}`, warnings, unmappedSettings: settings.unmapped };
}

export function exportPob2Xml(state: Pob2BuildState, bundle?: LoadedPob2Bundle | null): string {
  return exportPob2XmlDetailed(state, bundle).xml;
}

async function compressZlib(bytes: Uint8Array): Promise<Uint8Array> {
  // Chromium may pause writes until a reader is attached. Drain concurrently.
  const stream = new CompressionStream('deflate');
  const writer = stream.writable.getWriter();
  const [compressed] = await Promise.all([
    new Response(stream.readable).arrayBuffer(),
    writer.write(bytes as BufferSource).then(() => writer.close()),
  ]);
  return new Uint8Array(compressed);
}

async function decompressZlib(bytes: Uint8Array): Promise<Uint8Array> {
  // Quick zlib header sanity check before streaming: CMF low nibble must be 8 (deflate) and (CMF*256+FLG)%31===0.
  if (bytes.length < 2 || (bytes[0] & 0x0f) !== 8 || ((bytes[0] << 8) | bytes[1]) % 31 !== 0) {
    throw new Error('Invalid zlib header');
  }
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const writePromise = writer
    .write(bytes as BufferSource)
    .then(() => writer.close())
    .catch(() => {
      // Errors are surfaced cleanly by the reader side below.
    });
  const chunks: Uint8Array[] = [];
  const reader = ds.readable.getReader();
  let inflated = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        inflated += value.length;
        if (inflated > MAX_INFLATED_BYTES) {
          await reader.cancel();
          throw new Error('Inflated build code is too large');
        }
        chunks.push(value);
      }
    }
  } finally {
    await writePromise;
  }
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const b64 = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob(b64 + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export async function encodePob2XmlCode(state: Pob2BuildState, bundle?: LoadedPob2Bundle | null): Promise<string> {
  const xml = exportPob2Xml(state, bundle);
  const compressed = await compressZlib(new TextEncoder().encode(xml));
  return bytesToBase64Url(compressed);
}

export interface Pob2XmlImport {
  state: Pob2BuildState;
  warnings: string[];
}

/** Reasons the embedded PoB2 engine cannot accept or verify a build state. */
export { verificationProblems as pob2VerificationBlockers } from './pobIntegrity';

interface ParsedSpec {
  title: string;
  treeVersion: string;
  className: string | null;
  ascendancyName: string | null;
  nodes: string[];
  weaponSet1: string[];
  weaponSet2: string[];
  weaponSet3: string[];
  jewelItemIds: Record<string, string>;
  attributeChoices: Record<string, 'str' | 'dex' | 'int'>;
  variantOverrides: Record<string, string>;
  timelessOverrides: Record<string, Pob2TimelessSocketOverride>;
  anointedNode?: string;
}

const isNodeIdText = (id: string): boolean => /^\d{1,10}$/.test(id) && id.length <= MAX_NODE_ID_DIGITS;

function readSpec(node: XmlNode, fallbackTreeVersion = POB2_TREE_VERSION): ParsedSpec {
  const treeVersion = attr(node, 'treeVersion') ?? fallbackTreeVersion;
  const classes = classesForVersion(treeVersion);
  let cls: string | null = null;
  const internalClass = attrNumber(node, 'classInternalId');
  if (internalClass !== undefined) cls = className(internalClass, classes);
  else {
    const legacy = attrNumber(node, 'classId');
    if (legacy !== undefined) cls = className(ownValue(LEGACY_CLASS_IDS, treeVersion)?.[legacy] ?? legacy, classes);
  }
  let asc: string | null = null;
  const internalAsc = attr(node, 'ascendancyInternalId');
  if (cls && internalAsc !== undefined) {
    asc = Object.entries(classes[cls].ascendancies).find(([, d]) => d.internalId === internalAsc)?.[0] ?? null;
  } else if (cls) {
    const index = attrNumber(node, 'ascendClassId');
    asc = Object.entries(classes[cls].ascendancies).find(([, d]) => d.index === index)?.[0] ?? null;
  }

  const nodes = idList(attr(node, 'nodes'));
  const weaponSets: [string[], string[], string[]] = [[], [], []];
  for (const child of childNodes(node)) {
    const m = /^WeaponSet(\d)$/.exec(child.tag);
    if (m && (m[1] === '1' || m[1] === '2' || m[1] === '3')) weaponSets[Number(m[1]) - 1] = idList(attr(child, 'nodes'));
  }
  // Older exports of this app wrote the weapon sets as attributes.
  if (weaponSets[0].length === 0) weaponSets[0] = idList(attr(node, 'weaponSet1Nodes'));
  if (weaponSets[1].length === 0) weaponSets[1] = idList(attr(node, 'weaponSet2Nodes'));

  const jewelItemIds: Record<string, string> = {};
  for (const socket of childNodes(firstChild(node, 'Sockets'), 'Socket')) {
    const nodeId = attr(socket, 'nodeId');
    const itemId = attr(socket, 'itemId');
    if (nodeId && isNodeIdText(nodeId) && itemId && itemId !== '0') jewelItemIds[nodeId] = itemId;
  }

  const attributeChoices: Record<string, 'str' | 'dex' | 'int'> = {};
  for (const override of childNodes(firstChild(node, 'Overrides'), 'AttributeOverride')) {
    for (const id of idList(attr(override, 'strNodes'))) if (isNodeIdText(id)) attributeChoices[id] = 'str';
    for (const id of idList(attr(override, 'dexNodes'))) if (isNodeIdText(id)) attributeChoices[id] = 'dex';
    for (const id of idList(attr(override, 'intNodes'))) if (isNodeIdText(id)) attributeChoices[id] = 'int';
  }
  const variantOverrides: Record<string, string> = {};
  for (const override of childNodes(firstChild(node, 'Overrides'), 'VariantOverride')) {
    const nodeId = attr(override, 'nodeId');
    const effectId = attr(override, 'effectId');
    if (nodeId && effectId && isNodeIdText(nodeId) && isNodeIdText(effectId)) variantOverrides[nodeId] = effectId;
  }
  const timelessOverrides: Record<string, Pob2TimelessSocketOverride> = {};
  for (const sock of childNodes(firstChild(node, 'WlTimelessOverrides'), 'TimelessSocket')) {
    const socketId = attr(sock, 'socketId');
    const family = attr(sock, 'family');
    const seed = attrNumber(sock, 'seed');
    const leader = attr(sock, 'leader');
    if (!socketId || !isNodeIdText(socketId) || !family || seed === undefined || !leader) continue;
    const desecratedRaw = attr(sock, 'desecrated');
    const desecrated = desecratedRaw ? desecratedRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    const tributeOverride = attrNumber(sock, 'tributeOverride');
    const conqueredNotables: Record<string, string> = {};
    for (const notable of childNodes(sock, 'Notable')) {
      const nodeId = attr(notable, 'nodeId');
      const legionId = attr(notable, 'legionId');
      if (nodeId && legionId && isNodeIdText(nodeId)) conqueredNotables[nodeId] = legionId;
    }
    const normalized = normalizeTimelessSocketOverride({
      family: family as Pob2TimelessSocketOverride['family'],
      seed,
      leader: leader as Pob2TimelessSocketOverride['leader'],
      ...(desecrated ? { desecrated } : {}),
      conqueredNotables,
      ...(tributeOverride !== undefined ? { tributeOverride } : {}),
    });
    if (normalized) timelessOverrides[socketId] = normalized;
  }

  return {
    title: attr(node, 'title') ?? '',
    treeVersion,
    className: cls,
    ascendancyName: asc,
    nodes,
    weaponSet1: weaponSets[0],
    weaponSet2: weaponSets[1],
    weaponSet3: weaponSets[2],
    jewelItemIds,
    attributeChoices,
    variantOverrides,
    timelessOverrides,
    anointedNode: attr(node, 'anointedNode'),
  };
}

function itemNameOf(text: string): string {
  const p = parsePobItemText(text);
  return `${p.name} (${p.baseType})`;
}

function anointNodeFor(bundle: LoadedPob2Bundle | null | undefined, name: string): string | null {
  if (!bundle) return null;
  const entry = Object.entries(bundle.tree.nodes).find(([, n]) => !n.asc && n.name === name && n.kind === 'notable');
  return entry ? entry[0] : null;
}

const isOn = (value: PobInputValue | undefined): boolean => value === true || (typeof value === 'number' && value > 0);

interface ImportedSettings {
  enemyResPct?: number;
  enemyLevel?: number;
  config?: Pob2BuildConfig;
}

function settingsFromPobInputs(inputs: ReadonlyMap<string, PobInputValue>, level: number): ImportedSettings {
  const result: ImportedSettings = {};
  const number = (name: string): number | undefined => {
    const value = inputs.get(name);
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  };
  const flag = (name: string): boolean | undefined => {
    const value = inputs.get(name);
    return typeof value === 'boolean' ? value : undefined;
  };

  const enemyLevel = number('enemyLevel');
  if (enemyLevel !== undefined) result.enemyLevel = Math.max(1, Math.min(200, Math.round(enemyLevel)));
  const resists = ['enemyFireResist', 'enemyColdResist', 'enemyLightningResist'].map(number);
  if (resists.every((v): v is number => v !== undefined) && resists.every((v) => v === resists[0])) {
    result.enemyResPct = Math.max(-200, Math.min(200, resists[0]!));
  }

  const patch: Pob2BuildConfigPatch = {};
  const quest: Partial<Pob2QuestRewards> = {};
  const penalty = number('resistancePenalty');
  if (penalty !== undefined) {
    if (penalty === resistPenaltyPct(null, level)) patch.resistPenaltyActs = null;
    else if (penalty <= 0 && penalty >= -60 && Number.isInteger(penalty / 10)) patch.resistPenaltyActs = -penalty / 10;
  }
  for (const key of ['fireResPct', 'coldResPct', 'lightningResPct'] as const) {
    const on = flag(QUEST_INPUTS[key]);
    if (on !== undefined) quest[key] = on ? QUEST_RES_PCT : 0;
  }
  const lifeReward = flag(QUEST_INPUTS.life);
  if (lifeReward !== undefined) quest.life = lifeReward ? QUEST_LIFE : 0;
  const spiritFlags = QUEST_SPIRIT_INPUTS.map(([name, value]) => [flag(name), value] as const);
  if (spiritFlags.every(([on]) => on !== undefined)) quest.spirit = spiritFlags.reduce((sum, [on, value]) => sum + (on ? value : 0), 0);
  if (Object.keys(quest).length > 0) patch.quest = quest;

  let conditions: Record<string, boolean> | null = null;
  for (const condition of COMBAT_CONDITIONS) {
    const targets = ownValue(CONDITION_INPUTS, condition.id);
    if (!targets) continue;
    const present = targets.map(([name]) => inputs.get(name)).filter((v): v is PobInputValue => v !== undefined);
    if (present.length === 0) continue;
    conditions ??= defaultCombatConditions();
    conditions[condition.id] = present.some(isOn);
  }
  if (conditions) patch.conditions = conditions;
  const hit = number('enemyPhysicalDamage');
  if (hit !== undefined) patch.enemyHitDamage = hit;

  if (Object.keys(patch).length > 0) {
    const config = mergeBuildConfig(undefined, patch);
    if (!sameBuildConfig(config, undefined)) result.config = config;
  }
  return result;
}

const POE1_ONLY_CLASSES = new Set(['templar', 'marauder', 'scion']);

/** Detects Path of Exile 1 (PoB1) XML while keeping legacy PoE 2 `<PathOfBuilding>` exports accepted. */
export function isPoe1PobXml(xml: string): boolean {
  const root = parseXml(xml);
  if (!root || root.tag !== 'PathOfBuilding') return false;
  const build = firstChild(root, 'Build');
  const targetVersion = (attr(build, 'targetVersion') ?? '').trim();
  if (/^[23]_\d+/.test(targetVersion)) return true;
  const rawClass = (attr(build, 'className') ?? '').trim().toLowerCase();
  if (POE1_ONLY_CLASSES.has(rawClass)) return true;
  const treeNode = firstChild(root, 'Tree');
  const specNodes = treeNode ? childNodes(treeNode, 'Spec') : childNodes(root, 'Spec');
  const activeIdx = Math.max(0, Math.floor(attrNumber(treeNode, 'activeSpec') ?? 1) - 1);
  const activeSpec = specNodes[activeIdx] ?? specNodes[0];
  const treeVersion = (attr(activeSpec, 'treeVersion') ?? '').trim();
  if (/^[23]_\d+/.test(treeVersion)) return true;
  return false;
}

export async function detectPoe1PobInput(input: string): Promise<boolean> {
  const trimmed = input.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('<')) return isPoe1PobXml(trimmed);
  try {
    const rawBytes = base64UrlToBytes(trimmed.replace(/\s+/g, ''));
    const inflated = await decompressZlib(rawBytes);
    const xml = new TextDecoder().decode(inflated);
    return isPoe1PobXml(xml);
  } catch {
    return false;
  }
}

export function parsePob2XmlDetailed(xml: string, bundle?: LoadedPob2Bundle | null): Pob2XmlImport | null {
  const root = parseXml(xml);
  if (!root || (root.tag !== 'PathOfBuilding2' && root.tag !== 'PathOfBuilding')) return null;
  if (root.tag === 'PathOfBuilding' && isPoe1PobXml(xml)) return null;
  // Files this app wrote before it exported PoB2 schema XML use the older root element.
  const oldFormat = root.tag === 'PathOfBuilding';

  const warnings: string[] = [];
  const base = createInitialPob2State();
  const names = socketableNames(bundle?.socketables);
  const build = firstChild(root, 'Build');

  const treeSelection = treeSelectionFromXmlRoot(root);
  const specNodes = treeSelection.specs;
  const selectedFallbackVersion = oldFormat ? POB2_TARGET_VERSION : bundle?.tree.version ?? POB2_TREE_VERSION;
  let specs = specNodes.map((node) => readSpec(node, selectedFallbackVersion));
  if (specs.length > MAX_IMPORT_SPECS) {
    warnings.push(`트리 스펙 ${specs.length}개 중 앞의 ${MAX_IMPORT_SPECS}개만 가져왔습니다.`);
    specs = specs.slice(0, MAX_IMPORT_SPECS);
  }
  if (specs.length === 0) specs.push({ title: 'Default', treeVersion: selectedFallbackVersion, className: null, ascendancyName: null, nodes: [], weaponSet1: [], weaponSet2: [], weaponSet3: [], jewelItemIds: {}, attributeChoices: {}, variantOverrides: {}, timelessOverrides: {} });
  const activeSpecIndex = Math.min(specs.length - 1, treeSelection.activeIndex);
  const activeSpec = specs[activeSpecIndex];

  const rawClass = activeSpec.className ?? attr(build, 'className') ?? base.classId;
  const rawAsc = activeSpec.ascendancyName ?? attr(build, 'ascendClassName') ?? '';
  let classId = rawClass;
  let ascendancyId = rawAsc === 'None' ? '' : rawAsc;
  if (bundle) {
    const found = bundle.tree.classes.find((c) => c.id.toLowerCase() === rawClass.toLowerCase() || c.name.toLowerCase() === rawClass.toLowerCase());
    if (!found) warnings.push(`클래스 '${rawClass}'을 트리 데이터에서 찾지 못해 ${bundle.tree.classes[0].id}로 대체했습니다.`);
    const cls = found ?? bundle.tree.classes[0];
    classId = cls.id;
    const asc = cls.ascendancies.find((a) => a.id.toLowerCase() === ascendancyId.toLowerCase() || a.name.toLowerCase() === ascendancyId.toLowerCase());
    if (ascendancyId && !asc) warnings.push(`전직 '${ascendancyId}'을 트리 데이터에서 찾지 못했습니다.`);
    ascendancyId = asc?.id ?? '';
  }

  const level = attrNumber(build, 'level');

  const itemsNode = firstChild(root, 'Items');
  const itemTextById = new Map<string, string>();
  let oversizedItems = 0;
  for (const item of childNodes(itemsNode, 'Item')) {
    const id = attr(item, 'id');
    if (!id) continue;
    const text = textOf(item).trim();
    if (text.length > BUILD_ITEM_TEXT_MAX_CHARS) {
      oversizedItems++;
      continue;
    }
    itemTextById.set(id, text);
  }
  if (oversizedItems > 0) warnings.push(`아이템 ${oversizedItems}개는 텍스트가 ${BUILD_ITEM_TEXT_MAX_CHARS}자를 넘어 가져오지 않았습니다.`);
  const itemSets = childNodes(itemsNode, 'ItemSet');
  const wantedSet = attr(itemsNode, 'activeItemSet') ?? '1';
  const itemSet = itemSets.find((s) => attr(s, 'id') === wantedSet) ?? itemSets[0];
  if (itemSets.length > 1) warnings.push(`아이템 세트 ${itemSets.length}개 중 활성 세트 '${attr(itemSet, 'title') ?? wantedSet}'만 가져왔고 나머지 ${itemSets.length - 1}개는 버렸습니다.`);
  const slotNodes = itemSet ? childNodes(itemSet, 'Slot') : childNodes(itemsNode, 'Slot');
  const numericSet = attr(itemSet ?? itemsNode, 'weaponSet');
  const secondWeaponSet = numericSet ? numericSet === '2' : (itemSet ? attr(itemSet, 'useSecondWeaponSet') : undefined) === 'true' || (!itemSet && attr(itemsNode, 'useSecondWeaponSet') === 'true');

  const gear = {} as Record<GearSlotId, EquippedGearSlot>;
  const emptyRuneKeys = (slotId: GearSlotId) => [...base.gear[slotId].runeSlotKeys];
  for (const slotId of GEAR_SLOT_ORDER) gear[slotId] = emptyGearSlot(slotId, emptyRuneKeys(slotId));
  /** Legacy files inherit default slot runeSlotKeys. */
  const readGear = (slotId: GearSlotId, text: string, anointKept = false): EquippedGearSlot => {
    const releaseWeaponClasses = bundle?.gems.version === '1_0' ? bundle.gems.releaseWeaponClasses : undefined;
    const slot = gearSlotFromPobItemText(slotId, text, names, {
      ...(slotId === 'amulet' ? { keepAllocates: anointKept } : {}),
      releaseWeaponClasses,
    });
    if (oldFormat) slot.runeSlotKeys = emptyRuneKeys(slotId);
    return slot;
  };
  let weaponSet3: Pob2BuildState['weaponSet3'];
  let weaponSet2: Pob2BuildState['weaponSet2'];
  let weaponSet2Shared: Pob2BuildState['weaponSet2Shared'];
  const primaryWeaponRefs: Partial<Record<'weapon' | 'offhand', string>> = {};
  const swapWeaponRefs: Partial<Record<'weapon' | 'offhand', string>> = {};
  let amuletAnointName: string | null = null;
  const flaskRefs: Array<{ index: number; text: string; enabled: boolean }> = [];
  const charmRefs: Array<{ index: number; text: string; enabled: boolean }> = [];
  for (const slotNode of slotNodes) {
    const slotName = attr(slotNode, 'name') ?? '';
    const itemId = attr(slotNode, 'itemId');
    if (!itemId || itemId === '0') continue;
    const text = itemTextById.get(itemId);
    if (!text) continue;
    const lower = slotName.toLowerCase();
    const active = attr(slotNode, 'active') === 'true';
    const mapped = ownValue(POB_NAME_TO_SLOT, lower);
    const third = /^weapon ([12]) set 3$/.exec(lower);
    const swap = /^weapon ([12]) swap$/.exec(lower);
    const flask = /^flask (\d+)$/.exec(lower);
    const charm = /^charm (\d+)$/.exec(lower);
    if (mapped) {
      if (mapped === 'weapon' || mapped === 'offhand') primaryWeaponRefs[mapped] = itemId;
      if (mapped === 'amulet') {
        amuletAnointName = findAllocatesName(text);
        const resolved = amuletAnointName ? anointNodeFor(bundle, amuletAnointName) : null;
        gear[mapped] = readGear(mapped, text, Boolean(amuletAnointName) && !resolved);
      } else {
        gear[mapped] = readGear(mapped, text);
      }
    } else if (third) {
      const slotId = third[1] === '1' ? 'weapon' : 'offhand';
      weaponSet3 ??= emptyThirdWeaponSet();
      weaponSet3[slotId] = readGear(slotId, text);
    } else if (swap) {
      const slotId: GearSlotId = swap[1] === '1' ? 'weapon' : 'offhand';
      swapWeaponRefs[slotId] = itemId;
      weaponSet2 ??= { weapon: emptyGearSlot('weapon', emptyRuneKeys('weapon')), offhand: emptyGearSlot('offhand', emptyRuneKeys('offhand')) };
      weaponSet2[slotId] = readGear(slotId, text);
    } else if (flask) {
      flaskRefs.push({ index: Number(flask[1]), text, enabled: active });
    } else if (charm) {
      charmRefs.push({ index: Number(charm[1]), text, enabled: active });
    } else {
      warnings.push(`PoB2 슬롯 '${slotName}'의 아이템 ${itemNameOf(text)}은 이 앱에 대응하는 슬롯이 없어 가져오지 않았습니다.`);
    }
  }
  const sharedWeapon = primaryWeaponRefs.weapon !== undefined && primaryWeaponRefs.weapon === swapWeaponRefs.weapon;
  const sharedOffhand = primaryWeaponRefs.offhand !== undefined && primaryWeaponRefs.offhand === swapWeaponRefs.offhand;
  if (sharedWeapon || sharedOffhand) weaponSet2Shared = { weapon: sharedWeapon, offhand: sharedOffhand };
  for (const slotId of ['weapon', 'offhand'] as const) {
    const primaryId = primaryWeaponRefs[slotId];
    const swapId = swapWeaponRefs[slotId];
    if (primaryId && swapId && primaryId !== swapId && itemTextById.get(primaryId) === itemTextById.get(swapId)) {
      warnings.push(`무기 세트 I/II의 ${slotId === 'weapon' ? '주 무기' : '보조 장비'}가 같은 내용이지만 별도 항목이라 공유 장비인지 복제 장비인지 구분할 수 없습니다. 별도 장비로 보존했습니다.`);
    }
  }
  if (flaskRefs.length > MAX_IMPORT_FLASKS) warnings.push(`플라스크 ${flaskRefs.length}개 중 앞의 ${MAX_IMPORT_FLASKS}개만 가져왔습니다.`);
  if (charmRefs.length > MAX_IMPORT_CHARMS) warnings.push(`호신부 ${charmRefs.length}개 중 앞의 ${MAX_IMPORT_CHARMS}개만 가져왔습니다.`);
  const flasks = flaskRefs
    .sort((a, b) => a.index - b.index)
    .slice(0, MAX_IMPORT_FLASKS)
    .map((f, idx) => flaskSlotFromPobItemText(f.text, idx + 1, f.enabled));
  const charms = charmRefs
    .sort((a, b) => a.index - b.index)
    .slice(0, MAX_IMPORT_CHARMS)
    .map((c, idx) => charmSlotFromPobItemText(c.text, idx + 1, c.enabled));
  // Two flasks of one kind would share an id.
  const seenFlaskIds = new Set<string>();
  for (const f of flasks) {
    let id = `flask-${f.kind}`;
    if (seenFlaskIds.has(id)) id = `${id}-${f.id.replace('flask-pob-', '')}`;
    seenFlaskIds.add(id);
    f.id = id;
  }

  const catalogue = new Map((bundle?.socketables.jewels ?? []).map((j) => [j.nameEn.toLowerCase(), j.id]));
  const specStates: Array<{
    allocated: string[];
    ws1: string[];
    ws2: string[];
    ws3: string[];
    socketedJewels: Record<string, string>;
    jewelItems: Record<string, string>;
    timelessOverrides: Record<string, Pob2TimelessSocketOverride>;
    attributeChoices: Record<string, 'str' | 'dex' | 'int'>;
    variantOverrides: Record<string, string>;
  }> = specs.map((spec, specIdx) => {
    const specLabel = spec.title || String(specIdx + 1);
    const calculationVersion = spec.treeVersion === '1_0' ? '1_0' : '0_5';
    const comparableBundle = !bundle || bundle.tree.version === calculationVersion;
    const valid = (id: string) => !bundle || !comparableBundle || Boolean(bundle.tree.nodes[id]);
    const missing = [...new Set([...spec.nodes, ...spec.weaponSet1, ...spec.weaponSet2, ...spec.weaponSet3].filter((id) => !valid(id)))];
    if (missing.length > 0) {
      warnings.push(`트리 '${specLabel}'의 패시브 ${missing.length}개는 현재 트리 데이터에 없지만 원본 ID와 소속을 보존했습니다.`);
    }
    if (!POB2_TREE_VERSIONS.includes(spec.treeVersion)) {
      warnings.push(`트리 '${specLabel}'은 PoB2에 없는 트리 버전 ${spec.treeVersion}이라 노드가 ${ACTIVE_TREE_LABEL} 트리와 다를 수 있습니다.`);
    }
    const ws1 = [...spec.weaponSet1];
    const ws2 = [...spec.weaponSet2];
    const ws3 = [...spec.weaponSet3];
    const owners = new Map<string, number[]>();
    for (const [set, ids] of [[1, ws1], [2, ws2], [3, ws3]] as const) {
      for (const id of ids) owners.set(id, [...(owners.get(id) ?? []), set]);
    }
    const duplicates = [...owners].filter(([, sets]) => sets.length > 1);
    if (duplicates.length > 0) {
      warnings.push(`트리 '${specLabel}'의 패시브 ${duplicates.length}개가 여러 무기 세트에 중복되어 원본 소속을 보존했습니다. 복구 전에는 정밀 검증할 수 없습니다.`);
    }
    const weaponSetIds = new Set([...ws1, ...ws2, ...ws3]);
    const allocated = [...new Set(spec.nodes)].filter((id) => !weaponSetIds.has(id));
    const socketedJewels: Record<string, string> = {};
    const jewelItems: Record<string, string> = {};
    for (const [nodeId, itemId] of Object.entries(spec.jewelItemIds)) {
      const text = itemTextById.get(itemId);
      if (!text) continue;
      const parsed = parsePobItemText(text);
      const match = catalogue.get(parsed.name.toLowerCase());
      if (match) socketedJewels[nodeId] = match;
      else if (Object.keys(jewelItems).length < MAX_JEWEL_ITEMS) jewelItems[nodeId] = text;
      else warnings.push(`트리 '${specLabel}'의 주얼 소켓 ${nodeId}는 스펙당 ${MAX_JEWEL_ITEMS}개를 넘어 가져오지 않았습니다.`);
    }
    const choiceEntries = Object.entries(spec.attributeChoices);
    if (choiceEntries.length > MAX_ATTRIBUTE_CHOICES) {
      warnings.push(`트리 '${specLabel}'의 능력치 선택 ${choiceEntries.length}개 중 앞의 ${MAX_ATTRIBUTE_CHOICES}개만 가져왔습니다.`);
    }
    const attributeChoices = Object.fromEntries(choiceEntries.slice(0, MAX_ATTRIBUTE_CHOICES)) as Record<string, 'str' | 'dex' | 'int'>;
    const variantEntries = Object.entries(spec.variantOverrides);
    if (variantEntries.length > MAX_VARIANT_OVERRIDES) {
      warnings.push(`트리 '${specLabel}'의 변형 선택 ${variantEntries.length}개 중 앞의 ${MAX_VARIANT_OVERRIDES}개만 가져왔습니다.`);
    }
    const variantOverrides = Object.fromEntries(variantEntries.slice(0, MAX_VARIANT_OVERRIDES));
    const timelessOverrides = { ...spec.timelessOverrides };
    return { allocated, ws1, ws2, ws3, socketedJewels, jewelItems, timelessOverrides, attributeChoices, variantOverrides };
  });

  const toSpec = (idx: number): Pob2TreeSpec => {
    const spec = specs[idx];
    const st = specStates[idx];
    const result: Pob2TreeSpec = {
      id: `tspec-pob-${idx + 1}`,
      nameKo: spec.title || `트리 스펙 ${idx + 1}`,
      treeVersion: spec.treeVersion,
      ...(spec.className ? { classId: spec.className } : {}),
      ...(spec.ascendancyName != null ? { ascendancyId: spec.ascendancyName } : {}),
      allocatedNodeIds: st.allocated,
      socketedJewels: st.socketedJewels,
      ...(st.ws1.length > 0 || st.ws2.length > 0 || st.ws3.length > 0
        ? { weaponSetNodes: { set1: st.ws1, set2: st.ws2, ...(st.ws3.length > 0 ? { set3: st.ws3 } : {}) } }
        : {}),
      anointedNodeId: spec.anointedNode ?? null,
      ...(Object.keys(st.attributeChoices).length > 0 ? { attributeNodeChoices: st.attributeChoices } : {}),
      ...(Object.keys(st.variantOverrides).length > 0 ? { variantOverrides: st.variantOverrides } : {}),
      ...(Object.keys(st.jewelItems).length > 0 ? { jewelItems: st.jewelItems } : {}),
      ...(Object.keys(st.timelessOverrides).length > 0 ? { timelessOverrides: st.timelessOverrides } : {}),
    };
    result.formatDiagnostics = validatePob2TreeSpec(result, bundle);
    return result;
  };

  let anointedNodeId: string | null = activeSpec.anointedNode ?? null;
  if (!anointedNodeId && amuletAnointName) anointedNodeId = anointNodeFor(bundle, amuletAnointName);

  const skillsNode = firstChild(root, 'Skills');
  const skillSets = childNodes(skillsNode, 'SkillSet');
  const wantedSkillSet = attr(skillsNode, 'activeSkillSet') ?? '1';
  const skillSet = skillSets.find((s) => attr(s, 'id') === wantedSkillSet) ?? skillSets[0];
  if (skillSets.length > 1) warnings.push(`스킬 세트 ${skillSets.length}개 중 활성 세트 '${attr(skillSet, 'title') ?? wantedSkillSet}'만 가져왔고 나머지 ${skillSets.length - 1}개는 버렸습니다.`);
  const skillGroups = skillSet ? childNodes(skillSet, 'Skill') : skillsNode ? childNodes(skillsNode, 'Skill') : childNodes(root, 'Skill');
  const activeGems = new Map((bundle?.gems.activeSkills ?? []).map((g) => [g.id, g]));
  const supportGems = new Map((bundle?.gems.supportGems ?? []).map((g) => [g.id, g]));
  const gemByName = (name: string) => {
    const wanted = name.toLowerCase();
    const sup = bundle?.gems.supportGems.find((g) => g.name.toLowerCase() === wanted || g.nameKo.toLowerCase() === wanted);
    if (sup) return { id: sup.id, support: true };
    const act = bundle?.gems.activeSkills.find((g) => g.name.toLowerCase() === wanted || g.nameKo.toLowerCase() === wanted);
    return act ? { id: act.id, support: false } : null;
  };
  const corruptionOf = (gem: XmlNode): number => Math.max(-10, Math.min(10, Math.round(attrNumber(gem, 'corruptLevel') ?? 0)));

  const inputLosses: PobInputLoss[] = [];
  function recordLoss(loss: PobInputLoss) {
    if (inputLosses.length >= 100) return;
    inputLosses.push(loss);
    warnings.push(loss.reason);
  }
  const grantedSkills: PobGrantedSkill[] = [];
  const parsedSkills: SkillLinkSetup[] = [];
  const setupIndexByGroup = new Map<number, string>();
  const skippedGroups = new Set<number>();
  skillGroups.forEach((group, groupIdx) => {
    const source = attr(group, 'source');
    const groupId = `sk-pob-${groupIdx + 1}`;
    if (attr(group, 'removed') === 'true') {
      skippedGroups.add(groupIdx + 1);
      return;
    }
    const groupLabel = attr(group, 'label') ?? '';
    const label = groupLabel || `그룹 ${groupIdx + 1}`;
    const linkedActiveIndices: number[] = [];
    const linkedGemSettings: NonNullable<SkillLinkSetup['linkedGemSettings']> = {};
    let active: { id: string; enabled: boolean; level: number; quality: number; count: number; corrupt: number; skillPart?: number; statSet?: number } | null = null;
    const supports: Array<{ id: string; level: number; quality: number; enabled: boolean; corrupt: number }> = [];
    const groupSkillPart = attrNumber(group, 'skillPart');
    for (const gem of childNodes(group, 'Gem')) {
      const skillId = attr(gem, 'skillId') ?? '';
      const nameSpec = attr(gem, 'nameSpec') ?? '';
      const gemId = attr(gem, 'gemId') ?? '';
      const byName = nameSpec ? gemByName(nameSpec) : null;
      const byGameGem = activeSpec.treeVersion === '1_0'
        ? releaseSkillsByGem.get(gemId) ?? primaryEffectForGuideItem(gemId)
        : legacySkillsByGem.get(gemId);
      const id = skillId || byGameGem || byName?.id || nameSpec;
      if (active && !source && bundle && id && !activeGems.has(id) && !supportGems.has(id) && !ownValue(POB_GEM_GAME_IDS, id) &&
          !ownValue(activeSpec.treeVersion === '1_0' ? releaseGemIds : POB_GEM_GAME_IDS, id)) {
        recordLoss({ groupId, gemId: id, scope: 'skills', reason: `그룹 '${label}'의 연결 젬 '${id}'을 확인할 수 없습니다.` });
      }
      if (!id) {
        if (gemId) recordLoss({ groupId, gemId, scope: 'skills', reason: `그룹 '${label}'에서 젬 '${gemId}'을 식별하지 못했습니다.` });
        continue;
      }
      const isSupport =
        supportGems.has(id) || /\/SupportGem/i.test(gemId) || (!activeGems.has(id) && (id.startsWith('Support') || byName?.support === true));
      const level = Math.max(1, Math.min(40, Math.round(attrNumber(gem, 'level') ?? 20)));
      const quality = Math.max(0, Math.min(40, Math.round(attrNumber(gem, 'quality') ?? 0)));
      const enabled = attr(gem, 'enabled') !== 'false';
      const corrupt = corruptionOf(gem);
      const rawPart: number | undefined = attrNumber(gem, 'skillPart') ?? (!active ? groupSkillPart : undefined);
      const skillPart: number | undefined = rawPart === undefined ? undefined : boundedSelection(rawPart);
      const statNode = childNodes(gem, 'StatSetIndex').find(node => !attr(node, 'grantedEffect') || attr(node, 'grantedEffect') === id);
      const statIndex = attrNumber(statNode, 'index') ?? attrNumber(gem, 'statSetIndex');
      const statSet = statIndex === undefined ? undefined : boundedSelection(statIndex);
      const count = boundedSelection(attrNumber(gem, 'count') ?? 1);
      if (!isSupport && !active) {
        active = { id, level, quality, enabled, corrupt, count, skillPart, statSet };
        continue;
      }
      const socket = attrNumber(gem, 'wlSocketIndex');
      if (socket !== undefined && Number.isInteger(socket) && socket >= 0 && socket < 5) {
        while (supports.length < socket) supports.push({ id: '', level: 20, quality: 0, enabled: true, corrupt: 0 });
      }
      if (supports.length >= 5) {
        recordLoss({ groupId, gemId: id, scope: 'skills', reason: `스킬 그룹 '${label}'의 연결 젬 '${nameSpec || id}'은 5개를 넘어 가져오지 않았습니다.`});
        continue;
      }
      if (!isSupport) {
        linkedActiveIndices.push(supports.length);
        if (skillPart || statSet || count > 1) {
          linkedGemSettings[supports.length] = { skillPart, statSet, ...(count > 1 ? { count } : {}) };
        }
      }
      supports.push({ id, level, quality, enabled, corrupt });
    }
    if (!active) {
      recordLoss({ groupId, scope: 'skills', reason: `스킬 그룹 '${label}'에는 액티브 젬이 없어 가져오지 않았습니다.`});
      skippedGroups.add(groupIdx + 1);
      return;
    }
    const groupCount = attrNumber(group, 'groupCount');
    const count = Math.max(active.count, groupCount !== undefined ? Math.min(100, Math.max(1, Math.round(groupCount))) : 1);
    const set1 = attr(group, 'set1') !== 'false';
    const set2 = attr(group, 'set2') !== 'false';
    const set3 = attr(group, 'set3') === undefined ? set1 && set2 : attr(group, 'set3') === 'true';
    const allowed = ([1, 2, 3] as const).filter(set => [set1, set2, set3][set - 1]);
    const grantedSlotName = (attr(group, 'slot') ?? '').toLowerCase();
    const grantedSwap = grantedSlotName.endsWith(' swap');
    const grantedThird = grantedSlotName.endsWith(' set 3');
    const grantedBaseName = grantedSlotName.replace(/ (swap|set 3)$/, '');
    const grantedBySlot = ownValue(POB_NAME_TO_SLOT, grantedBaseName);
    const disabledSupportIndices = supports.flatMap((s, idx) => (s.enabled ? [] : [idx]));
    const levels = supports.map((s) => s.level);
    const qualities = supports.map((s) => s.quality);
    const corruptions = supports.map((s) => s.corrupt);
    const selection = (key: string) => {
      const n = attrNumber(group, key);
      if (n === undefined && attr(group, key) === undefined) return undefined;
      const max = /^MetaCastOn(?:ElementalAilment|Crit)Player$/.test(active.id) ? linkedActiveIndices.length + 1 : 100;
      if (n !== undefined && Number.isInteger(n) && n >= 1 && n <= max) return n;
      recordLoss({ groupId, scope: 'skills', reason: `스킬 그룹 '${label}'의 ${key} 선택이 유효하지 않습니다.` });
      return undefined;
    };
    const mainActiveSkill = selection('mainActiveSkill');
    const mainActiveSkillCalcs = selection('mainActiveSkillCalcs');
    const setup: SkillLinkSetup = {
      id: groupId,
      ...(mainActiveSkill ? { mainActiveSkill } : {}),
      ...(mainActiveSkillCalcs ? { mainActiveSkillCalcs } : {}),
      ...(!active.enabled ? { activeGemEnabled: false } : {}),
      ...(linkedActiveIndices.length ? { linkedActiveIndices } : {}),
      ...(Object.keys(linkedGemSettings).length ? { linkedGemSettings } : {}),
      nameKo: groupLabel || activeGems.get(active.id)?.nameKo || activeGems.get(active.id)?.name || active.id,
      activeSkillId: active.id,
      gemLevel: active.level,
      quality: active.quality,
      ...(active.corrupt !== 0 ? { corruptLevel: active.corrupt } : {}),
      linkSockets: Math.max(2, Math.min(6, Math.max(supports.length + 1, Math.floor(attrNumber(group, 'wlLinkSockets') ?? 0)))) as SkillLinkSetup['linkSockets'],
      supportIds: supports.map((s) => s.id),
      ...(levels.some((v) => v !== 20) ? { supportLevels: levels } : {}),
      ...(qualities.some((v) => v !== 0) ? { supportQualities: qualities } : {}),
      ...(corruptions.some((v) => v !== 0) ? { supportCorruptLevels: corruptions } : {}),
      enabled: attr(group, 'enabled') !== 'false' && attr(group, 'active') !== 'false',
      ...(attr(group, 'includeInFullDPS') === 'true' ? { includeInFullDps: true } : {}),
      ...(disabledSupportIndices.length > 0 ? { disabledSupportIndices } : {}),
      ...(count > 1 ? { count, dpsCount: count } : {}),
      ...(active.skillPart !== undefined ? { skillPart: active.skillPart } : {}),
      ...(active.statSet !== undefined ? { statSet: active.statSet } : {}),
      ...(allowed.length === 1 ? { weaponSet: allowed[0] } : {}),
      ...(allowed.length === 2 ? { allowedWeaponSets: allowed } : {}),
      ...(allowed.length === 0 ? { weaponSetExcluded: true } : {}),
      ...(grantedBySlot ? { grantedBySlot, grantedWeaponSet: grantedThird ? 3 as const : grantedSwap ? 2 as const : 1 as const } : {}),
    };
    if (source) {
      const sourceSlot = attr(group, 'slot');
      if (source.length > 512 || (sourceSlot?.length ?? 0) > 100 || grantedSkills.length >= 100) {
        recordLoss({ groupId, scope: 'skills', reason: `부여 스킬 '${label}'의 출처 또는 개수가 저장 한도를 넘었습니다.`});
      } else grantedSkills.push({ ...setup, source, sourceSlot });
      return;
    }
    parsedSkills.push(setup);
    setupIndexByGroup.set(groupIdx + 1, setup.id);
  });
  const mainGroup = Math.max(1, Math.floor(attrNumber(build, 'mainSkillIndex') ?? attrNumber(build, 'mainSocketGroup') ?? 1));
  const activeSkillSetupId = setupIndexByGroup.get(mainGroup) ?? parsedSkills[0]?.id ?? '';
  const mainGrant = grantedSkills.find(g => g.id === `sk-pob-${mainGroup}`);
  if (mainGrant) warnings.push(`주력 스킬 그룹 ${mainGroup}은 트리나 아이템이 부여한 스킬입니다. 계산 시 원본 선택을 사용합니다.`);
  if (skippedGroups.has(mainGroup)) {
    warnings.push(`PoB2의 주력 스킬 그룹 ${mainGroup}은 아이템이 부여한 그룹이거나 가져오지 못한 그룹이라, 첫 번째 가져온 그룹을 주력으로 두었습니다. 계산 결과가 PoB2와 다를 수 있습니다.`);
  }

  const configNode = firstChild(root, 'Config');
  const configSets = childNodes(configNode, 'ConfigSet');
  const wantedConfig = attr(configNode, 'activeConfigSet') ?? '1';
  const configSet = configSets.find((s) => attr(s, 'id') === wantedConfig) ?? configSets[0];
  if (configSets.length > 1) warnings.push(`설정 세트 ${configSets.length}개 중 활성 세트 '${attr(configSet, 'title') ?? wantedConfig}'만 가져왔고 나머지 ${configSets.length - 1}개는 버렸습니다.`);
  const rawBlocks = childNodes(configSet ?? configNode, 'CustomModifierBlock');
  let remaining = MAX_MODIFIER_TEXT;
  let clipped = rawBlocks.length > MAX_MODIFIER_BLOCKS;
  const customModifierBlocks = rawBlocks.slice(0, MAX_MODIFIER_BLOCKS).map(node => {
    const body = textOf(node);
    const text = body.slice(0, remaining);
    const title = node.attrs.title ?? 'Default';
    remaining -= text.length;
    if (text.length < body.length || title.length > 256 || childNodes(node).length) clipped = true;
    return { title: title.slice(0, 256), enabled: attr(node, 'enabled') !== 'false', text };
  });
  if (clipped) recordLoss({ groupId: wantedConfig, scope: 'config', reason: '사용자 지정 옵션 일부를 읽지 못했거나 저장 한도를 넘어 잘랐습니다.' });
  const fileInputs = new Map<string, PobInputValue>();
  const clippedInputs: string[] = [];
  for (const input of configSet ? childNodes(configSet, 'Input') : childNodes(configNode, 'Input')) {
    const name = attr(input, 'name');
    if (!name) continue;
    if (name.length > MAX_CONFIG_NAME_CHARS || !/^[\w '.-]+$/.test(name) || fileInputs.size >= MAX_CONFIG_ENTRIES) {
      clippedInputs.push(name.slice(0, 40));
      continue;
    }
    const num = attrNumber(input, 'number');
    if (name === 'wlCurrentMana' && (num === undefined || num < 0 || !Number.isSafeInteger(num))) {
      recordLoss({ groupId: wantedConfig, scope: 'config', reason: '현재 마나 값이 유효하지 않습니다. 0 이상의 정수를 사용하세요.' });
      continue;
    }
    if (num !== undefined) fileInputs.set(name, num);
    else if (attr(input, 'boolean') !== undefined) fileInputs.set(name, attr(input, 'boolean') === 'true');
    else if (input.attrs.string !== undefined) {
      const text = input.attrs.string;
      if (text.length > MAX_CONFIG_TEXT_CHARS) clippedInputs.push(`${name} (${text.length}자 중 ${MAX_CONFIG_TEXT_CHARS}자만 가져옴)`);
      fileInputs.set(name, text.slice(0, MAX_CONFIG_TEXT_CHARS));
    }
  }
  if (clippedInputs.length > 0) recordLoss({ groupId: wantedConfig, scope: 'config', reason: `설정 입력 ${clippedInputs.length}개는 앱이 받는 한도를 넘어 줄이거나 가져오지 않았습니다. ${clippedInputs.slice(0, 5).join(', ')}` });

  const notesNode = firstChild(root, 'Notes');
  const notes = notesNode ? textOf(notesNode).trim().slice(0, NOTES_MAX_CHARS) : '';

  const keepSpecList = specs.length > 1 || (specs[0].title !== '' && specs[0].title !== 'Default');
  const active = specStates[activeSpecIndex];
  const finalLevel = level !== undefined ? Math.max(1, Math.min(100, Math.round(level))) : 84;

  const imported = settingsFromPobInputs(fileInputs, finalLevel);
  const settingsState: Pob2BuildState = {
    ...base,
    level: finalLevel,
    ...(imported.enemyLevel !== undefined ? { enemyLevel: imported.enemyLevel } : {}),
    ...(imported.enemyResPct !== undefined ? { enemyResPct: imported.enemyResPct } : {}),
    ...(imported.config ? { config: imported.config } : {}),
  };
  const mappedInputs = mapBuildSettingsToPob(settingsState).inputs;
  const pobConfig: Record<string, PobInputValue> = {};
  for (const [name, value] of fileInputs) {
    if (!(Object.hasOwn(mappedInputs, name) && mappedInputs[name] === value)) pobConfig[name] = value;
  }
  const pobMappedAtImport: Record<string, PobInputValue> = {};
  for (const [name, value] of Object.entries(mappedInputs)) if (!fileInputs.has(name)) pobMappedAtImport[name] = value;

  const activeSpecAttrs = active;
  const treeSpecs = specs.map((_, idx) => toSpec(idx));
  const treeDiagnostics = treeSpecs[activeSpecIndex].formatDiagnostics;
  const state: Pob2BuildState = {
    ...settingsState,
    buildName: attr(build, 'buildName')?.trim() || `PoB2 가져온 빌드 (${ascendancyId || classId})`,
    treeVersion: activeSpec.treeVersion,
    patchMode: activeSpec.treeVersion === '1_0' ? '1.0' : '0.5',
    classId,
    ascendancyId,
    allocatedNodeIds: active.allocated,
    socketedJewels: active.socketedJewels,
    gear,
    skills: parsedSkills,
    ...(customModifierBlocks.length ? { customModifierBlocks } : {}),
    ...(grantedSkills.length ? { grantedSkills } : {}),
    ...(mainGrant ? { activeGrantedSkillId: mainGrant.id } : {}),
    activeSkillSetupId,
    ...(notes ? { notes } : {}),
    ...(active.ws1.length > 0 || active.ws2.length > 0 || active.ws3.length > 0
      ? { weaponSetNodes: { set1: active.ws1, set2: active.ws2, ...(active.ws3.length > 0 ? { set3: active.ws3 } : {}) } }
      : {}),
    ...(anointedNodeId ? { anointedNodeId } : {}),
    ...(Object.keys(activeSpecAttrs.attributeChoices).length > 0 ? { attributeNodeChoices: activeSpecAttrs.attributeChoices } : {}),
    ...(Object.keys(activeSpecAttrs.variantOverrides).length > 0 ? { variantOverrides: activeSpecAttrs.variantOverrides } : {}),
    ...(Object.keys(active.jewelItems).length > 0 ? { jewelItems: active.jewelItems } : {}),
    ...(Object.keys(active.timelessOverrides).length > 0 ? { timelessOverrides: active.timelessOverrides } : {}),
    ...(Object.keys(pobConfig).length > 0 ? { pobConfig } : {}),
    ...(Object.keys(pobMappedAtImport).length > 0 ? { pobMappedAtImport } : {}),
    ...(weaponSet3 ? { weaponSet3 } : {}),
    ...(numericSet === '3' ? { activeWeaponSet: 3 as const } : {}),
    ...(weaponSet2 ? { weaponSet2 } : {}),
    ...(weaponSet2Shared ? { weaponSet2Shared } : {}),
    ...(secondWeaponSet && weaponSet2 ? { activeWeaponSet: 2 as const } : {}),
    ...(flasks.length > 0 ? { flasks } : {}),
    ...(charms.length > 0 ? { charms } : {}),
    ...(keepSpecList ? { treeSpecs, activeTreeSpecId: treeSpecs[activeSpecIndex].id } : {}),
    ...(treeDiagnostics ? { formatDiagnostics: treeDiagnostics } : {}),
  };
  if (inputLosses.length) {
    state.formatDiagnostics = { source: 'pob2_xml', ...state.formatDiagnostics, inputLosses };
  }
  if (state.activeWeaponSet === 3 && activeGearSet(state) !== 3) {
    state.activeWeaponSet = 1;
    warnings.push('무기 세트 III의 장비와 젬 배정을 보존했습니다. Manifold Master가 없어 세트 I를 활성화했습니다.');
  }
  if (secondWeaponSet && !weaponSet2) warnings.push('PoB2 빌드는 무기 세트 II가 활성이지만 세트 II 무기가 없어 세트 I로 가져왔습니다.');

  // The whole state keeps its item text under one budget, so a small file cannot grow into a state that does not save.
  const budgeted = capItemTextBudget(state);
  if (budgeted.droppedCount > 0) {
    warnings.push(`아이템 텍스트 합계가 ${BUILD_ITEM_TEXT_TOTAL_MAX_CHARS.toLocaleString('en-US')}자를 넘어 ${budgeted.droppedCount}개 항목의 원문을 버렸습니다. 장비는 구조 정보로 내보내고, 원문만 있는 주얼은 제외됩니다.`);
  }

  return isCompleteBuildState(budgeted.state) ? { state: budgeted.state, warnings } : null;
}

export function parsePob2Xml(xml: string, bundle?: LoadedPob2Bundle | null): Pob2BuildState | null {
  return parsePob2XmlDetailed(xml, bundle)?.state ?? null;
}

/** Strips untrusted rawText that disagrees with structured fields and enforces budget. */
export function checkSharedItemText(state: Pob2BuildState, names?: SocketableNames): { state: Pob2BuildState; warnings: string[] } {
  let mismatched = 0;
  const checkSlot = (slot: EquippedGearSlot): EquippedGearSlot => {
    const result = dropMismatchedRawText(slot, 'gear', names);
    if (result.dropped) mismatched++;
    return result.slot;
  };
  const checkPair = (pair: Pob2BuildState['weaponSet2']): Pob2BuildState['weaponSet2'] =>
    pair ? { weapon: checkSlot(pair.weapon), offhand: checkSlot(pair.offhand) } : pair;
  const checkGear = (gear: Record<GearSlotId, EquippedGearSlot>): Record<GearSlotId, EquippedGearSlot> =>
    Object.fromEntries(GEAR_SLOT_ORDER.map((slotId) => [slotId, checkSlot(gear[slotId])])) as Record<GearSlotId, EquippedGearSlot>;
  const checkFlasks = (list: Pob2FlaskSlot[] | undefined) =>
    list?.map((flask) => {
      const result = dropMismatchedRawText(flask, 'flask');
      if (result.dropped) mismatched++;
      return result.slot;
    });
  const checkCharms = (list: Pob2CharmSlot[] | undefined) =>
    list?.map((charm) => {
      const result = dropMismatchedRawText(charm, 'charm');
      if (result.dropped) mismatched++;
      return result.slot;
    });

  const checked: Pob2BuildState = {
    ...state,
    gear: checkGear(state.gear),
    ...(state.weaponSet3 ? { weaponSet3: checkPair(state.weaponSet3) } : {}),
    ...(state.weaponSet2 ? { weaponSet2: checkPair(state.weaponSet2) } : {}),
    ...(state.flasks ? { flasks: checkFlasks(state.flasks) } : {}),
    ...(state.charms ? { charms: checkCharms(state.charms) } : {}),
    ...(state.itemStash ? { itemStash: state.itemStash.map((entry) => ({ ...entry, item: checkSlot(entry.item) })) } : {}),
    ...(state.gearSets
      ? {
          gearSets: state.gearSets.map((set) => ({
            ...set,
            gear: checkGear(set.gear),
            ...(set.weaponSet3 ? { weaponSet3: checkPair(set.weaponSet3) } : {}),
            ...(set.weaponSet2 ? { weaponSet2: checkPair(set.weaponSet2) } : {}),
            ...(set.flasks ? { flasks: checkFlasks(set.flasks) } : {}),
            ...(set.charms ? { charms: checkCharms(set.charms) } : {}),
          })),
        }
      : {}),
  };
  const warnings: string[] = [];
  if (mismatched > 0) warnings.push(`아이템 ${mismatched}개는 저장된 PoB2 원문이 장비 정보와 맞지 않아 원문을 버리고 장비 정보로 내보냅니다.`);
  const budgeted = capItemTextBudget(checked);
  if (budgeted.droppedCount > 0) {
    warnings.push(`아이템 텍스트 합계가 ${BUILD_ITEM_TEXT_TOTAL_MAX_CHARS.toLocaleString('en-US')}자를 넘어 ${budgeted.droppedCount}개 항목의 원문을 버렸습니다.`);
  }
  return { state: budgeted.state, warnings };
}

export async function importUniversalBuildCode(
  input: string,
  bundle?: LoadedPob2Bundle | null,
  resolveBundle: (version: Pob2CalculationVersion) => Promise<LoadedPob2Bundle> = loadFullPob2Bundle,
): Promise<{ format: 'wlp2' | 'pob2_xml' | 'pob2_code'; state: Pob2BuildState; warnings?: string[] } | null> {
  const trimmed = input.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return null;

  if (/^WLP2:/i.test(trimmed)) {
    const decoded = decodePob2BuildCode(`WLP2:${trimmed.slice(5)}`);
    if (!isCompleteBuildState(decoded)) return null;
    const version = decoded.treeVersion === '1_0' || decoded.patchMode === '1.0' ? '1_0' : '0_5';
    const imported = bundle && bundle.tree.version !== version ? await resolveBundle(version) : bundle;
    const checked = checkSharedItemText(decoded, socketableNames(imported?.socketables));
    const state = imported ? remapPassiveVariantBranchAllocations(imported.tree, checked.state) : checked.state;
    return { format: 'wlp2', state, ...(checked.warnings.length > 0 ? { warnings: checked.warnings } : {}) };
  }

  if (trimmed.startsWith('<')) {
    const calculationVersion = activePob2XmlCalculationVersion(trimmed);
    let importBundle = bundle;
    if (calculationVersion && importBundle?.tree.version !== calculationVersion) {
      try {
        importBundle = await resolveBundle(calculationVersion);
      } catch {
        return null;
      }
    }
    const parsed = parsePob2XmlDetailed(trimmed, importBundle);
    return parsed ? {
      format: 'pob2_xml',
      state: importBundle ? remapPassiveVariantBranchAllocations(importBundle.tree, parsed.state) : parsed.state,
      warnings: parsed.warnings,
    } : null;
  }

  try {
    const rawBytes = base64UrlToBytes(trimmed.replace(/\s+/g, ''));
    const inflated = await decompressZlib(rawBytes);
    const xml = new TextDecoder().decode(inflated);
    const calculationVersion = activePob2XmlCalculationVersion(xml);
    let importBundle = bundle;
    if (calculationVersion && importBundle?.tree.version !== calculationVersion) {
      importBundle = await resolveBundle(calculationVersion);
    }
    const parsed = parsePob2XmlDetailed(xml, importBundle);
    return parsed ? {
      format: 'pob2_code',
      state: importBundle ? remapPassiveVariantBranchAllocations(importBundle.tree, parsed.state) : parsed.state,
      warnings: parsed.warnings,
    } : null;
  } catch {
    return null;
  }
}
