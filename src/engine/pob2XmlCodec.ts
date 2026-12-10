import codecClassData from '../data/pob2CodecClasses.json';
import { createInitialPob2State } from '../data/pob2Defaults';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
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
  SkillLinkSetup,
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
import { pob2GemDisplayEffects } from './pob2GemDisplayEffects';
import {
  BUILD_ITEM_TEXT_MAX_CHARS,
  BUILD_ITEM_TEXT_TOTAL_MAX_CHARS,
  POB_IMPORTED_XML_MAX_CHARS,
  capItemTextBudget,
  isCompleteBuildState,
} from './buildStateGuard';
import { decodePob2BuildCode } from './pob2Engine';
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
import { ownValue, translateModLineToPob } from './pobKoToEn';

export { gearTextSignature };

/** `targetVersion` PoB2 requires. Any other value opens its build conversion dialog and stops the load. */
export const POB2_TARGET_VERSION = '0_1';
export const POB2_TREE_VERSION = '0_5';
const ACTIVE_TREE_LABEL = POB2_TREE_VERSION.replaceAll('_', '.');
/** Versions supported by the current embedded engine. */
const POB2_TREE_VERSIONS = ['0_1', '0_2', '0_3', '0_4', '0_5'];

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
const MAX_WEAPON_SET_NODES = 24;
const MAX_JEWEL_ITEMS = 50;
const MAX_ATTRIBUTE_CHOICES = 600;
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

/** PoB2 renumbered classes between tree versions. Specs without `classInternalId` use the number of their tree version. */
const LEGACY_CLASS_IDS: Record<string, Record<number, number>> = {
  '0_1': { 0: 2, 1: 6, 2: 9, 3: 1, 4: 7, 5: 10 },
  '0_2': { 0: 2, 1: 8, 2: 6, 3: 9, 4: 1, 5: 7, 6: 10 },
  '0_3': { 0: 2, 1: 8, 2: 6, 3: 9, 4: 1, 5: 7, 6: 10 },
};

const DEFAULT_POB_CLASS = 'Sorceress';

function className(classNumber: number): string | null {
  for (const [name, def] of Object.entries(POB_CLASSES)) if (def.id === classNumber) return name;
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

function textOf(node: XmlNode): string {
  return node.children.filter((c): c is string => typeof c === 'string').join('\n');
}

function cloneXmlNode(node: XmlNode): XmlNode {
  return {
    tag: node.tag,
    attrs: { ...node.attrs },
    children: node.children.map((child) => (typeof child === 'string' ? child : cloneXmlNode(child))),
  };
}

const XML_ATTRIBUTE_ORDER = new Map(Object.entries({
  Build: ['targetVersion', 'viewMode', 'level', 'className', 'ascendClassName', 'mainSocketGroup', 'characterLevelAutoMode', 'buildName'],
  Spec: ['title', 'treeVersion', 'classId', 'ascendClassId', 'classInternalId', 'ascendancyInternalId', 'secondaryAscendClassId', 'masteryEffects', 'nodes', 'anointedNode'],
  Skill: ['enabled', 'includeInFullDPS', 'label', 'groupCount', 'set1', 'set2', 'mainActiveSkill', 'mainActiveSkillCalcs', 'source', 'slot'],
  Gem: ['nameSpec', 'skillId', 'level', 'quality', 'corruptLevel', 'enabled', 'count', 'enableGlobal1', 'enableGlobal2'],
  Slot: ['name', 'itemId', 'active'],
}).map(([tag, names]) => [tag, new Map(names.map((name, i) => [name, i]))]));

function serializeXmlNode(root: XmlNode, limit = Number.POSITIVE_INFINITY): string | null {
  const out: string[] = [];
  let length = 0;
  const append = (part: string): boolean => {
    length += part.length;
    if (length > limit) return false;
    out.push(part);
    return true;
  };
  type Frame = { node: XmlNode; childIndex: number; opened: boolean };
  const stack: Frame[] = [{ node: root, childIndex: 0, opened: false }];
  let nodes = 0;
  while (stack.length > 0) {
    if (stack.length > 128 || nodes > 100_000) return null;
    const frame = stack[stack.length - 1];
    if (!frame.opened) {
      nodes++;
      const entries = Object.entries(frame.node.attrs);
      const order = XML_ATTRIBUTE_ORDER.get(frame.node.tag);
      if (order) entries.sort(([a], [b]) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size));
      const attrs = entries.map(([name, value]) => ` ${name}="${escapeXml(value)}"`).join('');
      if (frame.node.children.length === 0) {
        if (!append(`<${frame.node.tag}${attrs}/>`)) return null;
        stack.pop();
        continue;
      }
      if (!append(`<${frame.node.tag}${attrs}>`)) return null;
      frame.opened = true;
    }
    if (frame.childIndex >= frame.node.children.length) {
      if (!append(`</${frame.node.tag}>`)) return null;
      stack.pop();
      continue;
    }
    const child = frame.node.children[frame.childIndex++];
    if (typeof child === 'string') {
      if (!append(escapeXml(child))) return null;
    } else {
      stack.push({ node: child, childIndex: 0, opened: false });
    }
  }
  return out.join('');
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(',')}}`;
}

function importedFingerprint(value: unknown): string {
  const text = stableJson(value);
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ (code + i), 0x85ebca6b) >>> 0;
  }
  return `${text.length}:${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`;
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
  title: string;
  allocatedNodeIds: string[];
  socketedJewels: Record<string, string>;
  jewelItems: Record<string, string>;
  weaponSetNodes?: { set1: string[]; set2: string[] };
  anointedNodeId?: string | null;
  attributeNodeChoices: Record<string, 'str' | 'dex' | 'int'>;
}

function snapshotOfActive(state: Pob2BuildState, title: string): SpecSnapshot {
  return {
    title,
    allocatedNodeIds: state.allocatedNodeIds,
    socketedJewels: state.socketedJewels,
    jewelItems: state.jewelItems ?? {},
    weaponSetNodes: state.weaponSetNodes,
    anointedNodeId: state.anointedNodeId,
    attributeNodeChoices: state.attributeNodeChoices ?? {},
  };
}

function snapshotOfSpec(spec: Pob2TreeSpec): SpecSnapshot {
  return {
    title: spec.nameKo,
    allocatedNodeIds: spec.allocatedNodeIds,
    socketedJewels: spec.socketedJewels,
    jewelItems: spec.jewelItems ?? {},
    weaponSetNodes: spec.weaponSetNodes,
    anointedNodeId: spec.anointedNodeId,
    attributeNodeChoices: spec.attributeNodeChoices ?? {},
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

function exportedPobInputs(state: Pob2BuildState): Record<string, PobInputValue> {
  const settings = mapBuildSettingsToPob(state);
  const untouched = state.pobMappedAtImport ?? {};
  const mapped = Object.fromEntries(
    Object.entries(settings.inputs).filter(
      ([name, value]) => !(Object.hasOwn(untouched, name) && untouched[name] === value),
    ),
  );
  return { ...mapped, ...(state.pobConfig ?? {}) };
}

function configFingerprints(state: Pob2BuildState): Record<string, string> {
  return Object.fromEntries(
    Object.entries(exportedPobInputs(state)).map(([name, value]) => [name, importedFingerprint(value)]),
  );
}

function itemFingerprints(state: Pob2BuildState, importBaseline = false): Record<string, string> {
  const result: Record<string, string> = {};
  const fingerprintSlot = (slot: { rawText?: string }, value: unknown) =>
    importBaseline && !slot.rawText && !isEmptyGearSlot(slot as EquippedGearSlot)
      ? `0:0000000000000000`
      : importedFingerprint(value);
  for (const slotId of GEAR_SLOT_ORDER) {
    const slot = state.gear[slotId];
    const value = slotId === 'amulet' ? { slot, anointedNodeId: state.anointedNodeId ?? null } : slot;
    result[SLOT_TO_POB_NAME[slotId].toLowerCase()] = fingerprintSlot(slot, value);
  }
  if (state.weaponSet2) {
    result['weapon 1 swap'] = fingerprintSlot(state.weaponSet2.weapon, state.weaponSet2.weapon);
    result['weapon 2 swap'] = fingerprintSlot(state.weaponSet2.offhand, state.weaponSet2.offhand);
  }
  (state.flasks ?? []).forEach((flask, idx) => {
    result[`flask ${idx + 1}`] = importBaseline && !flask.rawText ? '0:0000000000000000' : importedFingerprint(flask);
  });
  (state.charms ?? []).forEach((charm, idx) => {
    result[`charm ${idx + 1}`] = importBaseline && !charm.rawText ? '0:0000000000000000' : importedFingerprint(charm);
  });
  result['$active-weapon-set'] = importedFingerprint(state.activeWeaponSet ?? 1);
  return result;
}

function skillFingerprints(state: Pob2BuildState): Record<string, string> {
  return Object.fromEntries(state.skills.map((skill) => [skill.id, importedFingerprint(skill)]));
}

function treeFingerprint(state: Pob2BuildState): string {
  return importedFingerprint({
    classId: state.classId,
    ascendancyId: state.ascendancyId,
    allocatedNodeIds: state.allocatedNodeIds,
    socketedJewels: state.socketedJewels,
    weaponSetNodes: state.weaponSetNodes,
    anointedNodeId: state.anointedNodeId,
    treeSpecs: state.treeSpecs,
    activeTreeSpecId: state.activeTreeSpecId,
    attributeNodeChoices: state.attributeNodeChoices,
    jewelItems: state.jewelItems,
  });
}

function calculationFingerprint(state: Pob2BuildState): string {
  return importedFingerprint({
    classId: state.classId,
    ascendancyId: state.ascendancyId,
    level: state.level,
    tree: treeFingerprint(state),
    items: itemFingerprints(state),
    skills: skillFingerprints(state),
    activeSkillSetupId: state.activeSkillSetupId,
    config: configFingerprints(state),
    configCustom: mapBuildSettingsToPob(state).customLines,
    enemyResPct: state.enemyResPct,
    enemyLevel: state.enemyLevel,
  });
}

function importedSourceFor(root: XmlNode, state: Pob2BuildState): Pob2BuildState['pobImportedXml'] | undefined {
  const xml = serializeXmlNode(root, POB_IMPORTED_XML_MAX_CHARS);
  if (!xml) return undefined;
  const customLines = mapBuildSettingsToPob(state).customLines;
  return {
    xml,
    fingerprints: {
      tree: treeFingerprint(state),
      items: itemFingerprints(state, true),
      skills: skillFingerprints(state),
      config: configFingerprints(state),
      configCustom: importedFingerprint(customLines),
      notes: importedFingerprint(state.notes ?? ''),
      calculation: calculationFingerprint(state),
    },
    skillDetails: Object.fromEntries(
      state.skills.map((skill) => [
        skill.id,
        { activeSkillId: skill.activeSkillId, supportIds: [...skill.supportIds] },
      ]),
    ),
    build: {
      buildName: state.buildName,
      classId: state.classId,
      ascendancyId: state.ascendancyId,
      level: state.level,
      activeSkillSetupId: state.activeSkillSetupId,
    },
  };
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

function exportGeneratedPob2XmlDetailed(state: Pob2BuildState, bundle?: LoadedPob2Bundle | null): Pob2XmlExport {
  const warnings: string[] = [];
  const names = socketableNames(bundle?.socketables);
  const gemsById = new Map<string, string>();
  for (const g of bundle?.gems.activeSkills ?? []) gemsById.set(g.id, g.name);
  for (const g of bundle?.gems.supportGems ?? []) gemsById.set(g.id, g.name);
  const catalogueJewels = new Map((bundle?.socketables.jewels ?? []).map((j) => [j.id, j]));

  const itemTexts: string[] = [];
  const addItem = (text: string): number => {
    itemTexts.push(text);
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
  const anointName = treeNodeName(bundle, state.anointedNodeId) ?? null;
  for (const slotId of GEAR_SLOT_ORDER) {
    const slot = state.gear[slotId];
    if (!slot || isEmptyGearSlot(slot)) continue;
    const text = withReport(slot.nameKo, (onUntranslated) =>
      buildPobItemText(slot, { names, anointName: slotId === 'amulet' ? anointName : undefined, onUntranslated }),
    );
    slotRefs.push({ name: SLOT_TO_POB_NAME[slotId], itemId: addItem(text) });
  }
  if (state.weaponSet2) {
    const swaps: Array<[string, EquippedGearSlot]> = [
      ['Weapon 1 Swap', state.weaponSet2.weapon],
      ['Weapon 2 Swap', state.weaponSet2.offhand],
    ];
    for (const [name, slot] of swaps) {
      if (slot && !isEmptyGearSlot(slot)) {
        const text = withReport(slot.nameKo, (onUntranslated) => buildPobItemText(slot, { names, onUntranslated }));
        slotRefs.push({ name, itemId: addItem(text) });
      }
    }
  }
  const flasks: Pob2FlaskSlot[] = state.flasks ?? [];
  if (flasks.length > MAX_FLASKS) warnings.push(`플라스크 ${flasks.length}개 중 PoB2 슬롯 수(${MAX_FLASKS})를 넘는 ${flasks.length - MAX_FLASKS}개는 내보내지 않았습니다.`);
  flasks.slice(0, MAX_FLASKS).forEach((flask, idx) => {
    const text = withReport(flask.nameKo, (onUntranslated) => buildPobFlaskText(flask, { onUntranslated }));
    slotRefs.push({ name: `Flask ${idx + 1}`, itemId: addItem(text), active: flask.enabled });
  });
  const charms: Pob2CharmSlot[] = state.charms ?? [];
  if (charms.length > MAX_CHARMS) warnings.push(`호신부 ${charms.length}개 중 PoB2 슬롯 수(${MAX_CHARMS})를 넘는 ${charms.length - MAX_CHARMS}개는 내보내지 않았습니다.`);
  charms.slice(0, MAX_CHARMS).forEach((charm, idx) => {
    const text = withReport(charm.nameKo, (onUntranslated) => buildPobCharmText(charm, { onUntranslated }));
    slotRefs.push({ name: `Charm ${idx + 1}`, itemId: addItem(text), active: charm.enabled });
  });

  const { specs, activeIndex } = specsToWrite(state);
  const specJewelIds: Array<Array<[string, number]>> = specs.map((spec) => {
    const out: Array<[string, number]> = [];
    const nodeIds = new Set([...Object.keys(spec.socketedJewels), ...Object.keys(spec.jewelItems)]);
    for (const nodeId of nodeIds) {
      if (!/^\d+$/.test(nodeId)) continue;
      const text = spec.jewelItems[nodeId];
      if (text) {
        out.push([nodeId, addItem(text)]);
        continue;
      }
      const jewel = catalogueJewels.get(spec.socketedJewels[nodeId]);
      if (jewel) out.push([nodeId, addItem(jewelText(jewel))]);
      else warnings.push(`주얼 소켓 ${nodeId}의 주얼 '${spec.socketedJewels[nodeId]}'은 데이터가 없어 내보내지 않았습니다.`);
    }
    return out;
  });

  const requestedClass = ownValue(POB_CLASSES, state.classId);
  const classKey = requestedClass ? state.classId : DEFAULT_POB_CLASS;
  const classDef = requestedClass ?? POB_CLASSES[DEFAULT_POB_CLASS];
  if (!requestedClass) warnings.push(`클래스 '${state.classId}'은 PoB2 ${ACTIVE_TREE_LABEL} 트리에 없어 기본 클래스 ${DEFAULT_POB_CLASS}로 내보냈습니다.`);
  const ascDef = requestedClass ? ownValue(classDef.ascendancies, state.ascendancyId) : undefined;
  if (requestedClass && state.ascendancyId && !ascDef) warnings.push(`전직 '${state.ascendancyId}'은 PoB2 ${ACTIVE_TREE_LABEL} 트리에 없어 전직 없음으로 내보냈습니다.`);

  const treeVersion = POB2_TREE_VERSIONS.includes(bundle?.tree.version ?? '') ? bundle!.tree.version : POB2_TREE_VERSION;
  const mainIndex = Math.max(1, state.skills.findIndex((s) => s.id === state.activeSkillSetupId) + 1);
  const secondSet = state.activeWeaponSet === 2;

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
    const allNodes = [...new Set([...spec.allocatedNodeIds.filter((id) => /^\d+$/.test(id)), ...ws1, ...ws2])];
    w.open('Spec', {
      title: spec.title,
      treeVersion,
      classId: classDef.id,
      ascendClassId: ascDef?.index ?? 0,
      classInternalId: classDef.id,
      ascendancyInternalId: ascDef?.internalId ?? '',
      secondaryAscendClassId: 0,
      masteryEffects: '',
      nodes: allNodes.join(','),
      anointedNode: spec.anointedNodeId ?? undefined,
    });
    if (ws1.length > 0) w.leaf('WeaponSet1', { nodes: ws1.join(',') });
    if (ws2.length > 0) w.leaf('WeaponSet2', { nodes: ws2.join(',') });
    w.open('Sockets');
    for (const [nodeId, itemId] of specJewelIds[specIdx]) w.leaf('Socket', { nodeId, itemId });
    w.close('Sockets');
    const byAttr: Record<'str' | 'dex' | 'int', string[]> = { str: [], dex: [], int: [] };
    for (const [nodeId, choice] of Object.entries(spec.attributeNodeChoices)) {
      if (/^\d+$/.test(nodeId) && (choice === 'str' || choice === 'dex' || choice === 'int')) byAttr[choice].push(nodeId);
    }
    if (byAttr.str.length + byAttr.dex.length + byAttr.int.length > 0) {
      w.open('Overrides');
      w.leaf('AttributeOverride', {
        strNodes: byAttr.str.join(','),
        dexNodes: byAttr.dex.join(','),
        intNodes: byAttr.int.join(','),
      });
      w.close('Overrides');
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
  for (const setup of state.skills) {
    const disabled = new Set(setup.disabledSupportIndices ?? []);
    const count = setup.count && setup.count > 1 ? setup.count : undefined;
    const levels = alignedList(setup.supportLevels, setup.supportIds.length);
    const qualities = alignedList(setup.supportQualities, setup.supportIds.length);
    const corruptions = alignedList(setup.supportCorruptLevels, setup.supportIds.length);
    for (const [label, list] of [['레벨', setup.supportLevels], ['품질', setup.supportQualities], ['타락 레벨', setup.supportCorruptLevels]] as const) {
      if (list && list.length !== setup.supportIds.length) {
        warnings.push(`스킬 '${setup.nameKo}': 보조 젬 ${label} 목록(${list.length}개)이 보조 젬 칸 수(${setup.supportIds.length}개)와 달라 어느 젬의 값인지 알 수 없어 기본값으로 내보냈습니다.`);
      }
    }
    noteIfAbsent(setup.activeSkillId);
    for (const supportId of setup.supportIds.slice(0, Math.max(0, setup.linkSockets - 1))) if (supportId) noteIfAbsent(supportId);
    w.open('Skill', {
      enabled: setup.enabled,
      includeInFullDPS: setup.includeInFullDps === true,
      label: setup.nameKo,
      groupCount: count,
      set1: setup.weaponSet !== 2,
      set2: setup.weaponSet !== 1,
      mainActiveSkill: 1,
      mainActiveSkillCalcs: 1,
    });
    w.leaf('Gem', {
      nameSpec: gemsById.get(setup.activeSkillId) ?? setup.activeSkillId,
      skillId: setup.activeSkillId,
      level: setup.gemLevel,
      quality: setup.quality,
      corruptLevel: setup.corruptLevel ? setup.corruptLevel : undefined,
      enabled: true,
      count: count ?? 1,
      enableGlobal1: true,
      enableGlobal2: false,
    });
    setup.supportIds.slice(0, Math.max(0, setup.linkSockets - 1)).forEach((supportId, idx) => {
      if (!supportId) return;
      w.leaf('Gem', {
        nameSpec: gemsById.get(supportId) ?? supportId,
        skillId: supportId,
        level: levels?.[idx] ?? 20,
        quality: qualities?.[idx] ?? 0,
        corruptLevel: corruptions?.[idx] ? corruptions[idx] : undefined,
        enabled: !disabled.has(idx),
        count: 1,
        enableGlobal1: true,
        enableGlobal2: false,
      });
    });
    w.close('Skill');
  }
  w.close('SkillSet');
  w.close('Skills');
  for (const [gemId, name] of absentGems) {
    warnings.push(`젬 '${name}'(${gemId})은 PoB2 ${ACTIVE_TREE_LABEL} 데이터에 없는 젬이라 PoB2가 알아보지 못합니다. 다른 젬으로 바꾸지 않고 그대로 내보냈습니다.`);
  }

  w.open('Items', { activeItemSet: 1, useSecondWeaponSet: secondSet });
  itemTexts.forEach((text, idx) => w.text('Item', { id: idx + 1 }, text));
  w.open('ItemSet', { id: 1, title: 'Default', useSecondWeaponSet: secondSet });
  for (const ref of slotRefs) w.leaf('Slot', { name: ref.name, itemId: ref.itemId, active: ref.active ? true : undefined });
  w.close('ItemSet');
  w.close('Items');

  const settings = mapBuildSettingsToPob(state);
  // Omit unchanged import-derived inputs so PoB2 keeps defaults; pobConfig wins.
  const inputs = exportedPobInputs(state);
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
  if (settings.customLines.length > 0) {
    w.inlineText(
      'CustomModifierBlock',
      { title: 'Wraeclast Ledger', enabled: true },
      settings.customLines.join('\n'),
    );
  }
  w.close('ConfigSet');
  w.close('Config');

  if (state.notes) w.text('Notes', {}, state.notes);
  w.close('PathOfBuilding2');

  return { xml: `<?xml version="1.0" encoding="UTF-8"?>\n${w.toString()}`, warnings, unmappedSettings: settings.unmapped };
}

function activeSet(container: XmlNode | undefined, setTag: string, activeAttr: string): XmlNode | undefined {
  const sets = childNodes(container, setTag);
  const wanted = attr(container, activeAttr) ?? '1';
  return sets.find((set) => attr(set, 'id') === wanted) ?? sets[0];
}

function replaceRootChild(root: XmlNode, tag: string, replacement: XmlNode | undefined): void {
  const index = root.children.findIndex((child) => typeof child !== 'string' && child.tag === tag);
  if (index === -1) {
    if (replacement) root.children.push(replacement);
  } else if (replacement) {
    root.children[index] = replacement;
  } else {
    root.children.splice(index, 1);
  }
}

function referencesItemId(root: XmlNode, itemId: string): boolean {
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.tag !== 'Item' && attr(node, 'itemId') === itemId) return true;
    for (const child of childNodes(node)) stack.push(child);
  }
  return false;
}

function itemMap(items: XmlNode | undefined): Map<string, XmlNode> {
  return new Map(childNodes(items, 'Item').flatMap((item) => {
    const id = attr(item, 'id');
    return id ? [[id, item] as const] : [];
  }));
}

interface PatchedItems {
  ok: boolean;
  changedItemIds: Set<string>;
  changedSlots: Set<string>;
  unrepresentableSlots: string[];
}

function nextItemId(items: XmlNode): number {
  return Math.max(0, ...[...itemMap(items).keys()].map((id) => Number(id)).filter(Number.isFinite)) + 1;
}

function remapGeneratedTreeJewelItems(generatedTree: XmlNode, generatedItems: XmlNode, sourceItems: XmlNode): XmlNode {
  const tree = cloneXmlNode(generatedTree);
  const generatedById = itemMap(generatedItems);
  const remapped = new Map<string, string>();
  let nextId = nextItemId(sourceItems);
  const stack = [tree];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.tag === 'Socket') {
      const generatedId = attr(node, 'itemId');
      const generatedItem = generatedId ? generatedById.get(generatedId) : undefined;
      if (generatedId && generatedItem) {
        let sourceId = remapped.get(generatedId);
        if (!sourceId) {
          sourceId = String(nextId++);
          remapped.set(generatedId, sourceId);
          const item = cloneXmlNode(generatedItem);
          item.attrs.id = sourceId;
          const firstSetIndex = sourceItems.children.findIndex((child) => typeof child !== 'string' && child.tag === 'ItemSet');
          sourceItems.children.splice(firstSetIndex === -1 ? sourceItems.children.length : firstSetIndex, 0, item);
        }
        node.attrs.itemId = sourceId;
      }
    }
    for (const child of childNodes(node)) stack.push(child);
  }
  return tree;
}

function patchImportedItems(
  source: XmlNode,
  generated: XmlNode,
  baseline: Record<string, string>,
  current: Record<string, string>,
): PatchedItems {
  const sourceSet = activeSet(source, 'ItemSet', 'activeItemSet');
  const generatedSet = activeSet(generated, 'ItemSet', 'activeItemSet');
  if (!sourceSet || !generatedSet) {
    return { ok: false, changedItemIds: new Set(), changedSlots: new Set(), unrepresentableSlots: [] };
  }
  const sourceItems = itemMap(source);
  const generatedItems = itemMap(generated);
  const sourceSlots = new Map(childNodes(sourceSet, 'Slot').map((slot) => [(attr(slot, 'name') ?? '').toLowerCase(), slot]));
  const generatedSlots = new Map(childNodes(generatedSet, 'Slot').map((slot) => [(attr(slot, 'name') ?? '').toLowerCase(), slot]));
  const changedItemIds = new Set<string>();
  const changedSlots = new Set<string>();
  const unrepresentableSlots: string[] = [];
  const keys = new Set([...Object.keys(baseline), ...Object.keys(current)]);
  let nextId = Math.max(0, ...[...sourceItems.keys()].map((id) => Number(id)).filter(Number.isFinite)) + 1;
  for (const key of keys) {
    if (baseline[key] === current[key]) continue;
    if (key === '$active-weapon-set') {
      source.attrs.useSecondWeaponSet = generated.attrs.useSecondWeaponSet ?? 'false';
      sourceSet.attrs.useSecondWeaponSet = generatedSet.attrs.useSecondWeaponSet ?? 'false';
      continue;
    }
    changedSlots.add(key);
    const oldSlot = sourceSlots.get(key);
    const oldItemId = attr(oldSlot, 'itemId');
    if (oldItemId) changedItemIds.add(oldItemId);
    const nextSlot = generatedSlots.get(key);
    const nextGeneratedItem = nextSlot ? generatedItems.get(attr(nextSlot, 'itemId') ?? '') : undefined;
    if (!nextSlot || !nextGeneratedItem) {
      if (oldSlot) sourceSet.children = sourceSet.children.filter((child) => child !== oldSlot);
      if (Object.hasOwn(current, key)) unrepresentableSlots.push(key);
      continue;
    }
    const newItemId = String(nextId++);
    const nextItem = cloneXmlNode(nextGeneratedItem);
    nextItem.attrs.id = newItemId;
    const firstSetIndex = source.children.findIndex((child) => typeof child !== 'string' && child.tag === 'ItemSet');
    source.children.splice(firstSetIndex === -1 ? source.children.length : firstSetIndex, 0, nextItem);
    const replacementSlot = cloneXmlNode(nextSlot);
    replacementSlot.attrs.itemId = newItemId;
    if (oldSlot) {
      const index = sourceSet.children.indexOf(oldSlot);
      sourceSet.children[index] = replacementSlot;
    } else {
      sourceSet.children.push(replacementSlot);
    }
  }
  return { ok: true, changedItemIds, changedSlots, unrepresentableSlots };
}

function copySelectedAttrs(target: XmlNode, source: XmlNode, names: readonly string[]): void {
  for (const name of names) {
    if (Object.hasOwn(source.attrs, name)) target.attrs[name] = source.attrs[name];
    else delete target.attrs[name];
  }
}

function mergeImportedSkillGroup(
  source: XmlNode,
  generated: XmlNode,
  baseline: { activeSkillId: string; supportIds: string[] },
  current: SkillLinkSetup,
  resolveGemId: (gem: XmlNode) => string,
  warnings: string[],
): XmlNode {
  const merged = cloneXmlNode(source);
  copySelectedAttrs(merged, generated, ['enabled', 'includeInFullDPS', 'label', 'groupCount', 'set1', 'set2']);
  const sourceGems = childNodes(merged, 'Gem');
  const generatedGems = childNodes(generated, 'Gem');
  const generatedActive = generatedGems[0];
  if (!generatedActive) return merged;
  const sourceActive = sourceGems.find((gem) => resolveGemId(gem) === baseline.activeSkillId);
  const usedSupports = new Set<XmlNode>();
  const sourceSupports = baseline.supportIds.map((supportId) => {
    const found = sourceGems.find(
      (gem) => !usedSupports.has(gem) && gem !== sourceActive && resolveGemId(gem) === supportId,
    );
    if (found) usedSupports.add(found);
    return found;
  });
  const displayBefore = sourceGems.flatMap((gem) =>
    pob2GemDisplayEffects(gem.attrs).map((effectPosition) => ({ gem, effectPosition })),
  );
  const selectedBefore = new Map(
    (['mainActiveSkill', 'mainActiveSkillCalcs'] as const).map((name) => {
      const index = Math.max(1, Math.floor(attrNumber(merged, name) ?? 1));
      const effectiveIndex = Math.min(index, displayBefore.length);
      return [name, effectiveIndex > 0 ? displayBefore[effectiveIndex - 1] : undefined] as const;
    }),
  );
  const modeledActiveAttrs = ['nameSpec', 'skillId', 'level', 'quality', 'corruptLevel', 'count'] as const;
  const modeledSupportAttrs = ['nameSpec', 'skillId', 'level', 'quality', 'corruptLevel', 'enabled'] as const;
  if (current.activeSkillId !== baseline.activeSkillId || !sourceActive) {
    merged.children = merged.children.filter((child) => typeof child === 'string' || child.tag !== 'Gem');
    merged.children.push(...generatedGems.map(cloneXmlNode));
    merged.attrs.mainActiveSkill = '1';
    merged.attrs.mainActiveSkillCalcs = '1';
    warnings.push(`가져온 PoB2 스킬 그룹 '${current.nameKo}'의 액티브 젬을 바꿔, 그 그룹의 보조 액티브 젬과 엔진 전용 젬 속성은 앱 모델로 다시 만들었습니다.`);
    return merged;
  }

  copySelectedAttrs(sourceActive, generatedActive, modeledActiveAttrs);
  const generatedSupports = generatedGems.slice(1);
  const unusedSourceSupports = new Set(sourceSupports.filter((support): support is XmlNode => Boolean(support)));
  const desiredSupports = generatedSupports.map((generatedSupport) => {
    const skillId = resolveGemId(generatedSupport);
    const original = [...unusedSourceSupports].find((support) => resolveGemId(support) === skillId);
    const desired = original ?? cloneXmlNode(generatedSupport);
    if (original) unusedSourceSupports.delete(original);
    copySelectedAttrs(desired, generatedSupport, modeledSupportAttrs);
    return desired;
  });
  const supportSlots = sourceSupports.filter((support): support is XmlNode => Boolean(support));
  const supportSlotSet = new Set(supportSlots);
  let nextSupport = 0;
  merged.children = merged.children.flatMap((child) => {
    if (typeof child === 'string' || !supportSlotSet.has(child)) return [child];
    const desired = desiredSupports[nextSupport++];
    return desired ? [desired] : [];
  });
  merged.children.push(...desiredSupports.slice(nextSupport));
  const displayAfter = childNodes(merged, 'Gem').flatMap((gem) =>
    pob2GemDisplayEffects(gem.attrs).map((effectPosition) => ({ gem, effectPosition })),
  );
  const displayListChanged =
    displayBefore.length !== displayAfter.length ||
    displayBefore.some(
      (effect, index) =>
        effect.gem !== displayAfter[index]?.gem || effect.effectPosition !== displayAfter[index]?.effectPosition,
    );
  if (displayListChanged) {
    let selectedSkillRemoved = false;
    for (const name of ['mainActiveSkill', 'mainActiveSkillCalcs'] as const) {
      const selected = selectedBefore.get(name);
      const nextIndex = selected
        ? displayAfter.findIndex(
            (effect) => effect.gem === selected.gem && effect.effectPosition === selected.effectPosition,
          )
        : -1;
      if (nextIndex === -1) selectedSkillRemoved = true;
      merged.attrs[name] = String(nextIndex === -1 ? 1 : nextIndex + 1);
    }
    if (selectedSkillRemoved) {
      warnings.push(`가져온 PoB2 스킬 그룹 '${current.nameKo}'에서 선택했던 보조 젬 부여 스킬이 제거되어 주력 액티브 선택을 1번으로 되돌렸습니다.`);
    }
  }
  return merged;
}

function patchImportedSkills(
  source: XmlNode,
  generated: XmlNode,
  state: Pob2BuildState,
  baseline: Record<string, string>,
  skillDetails: NonNullable<Pob2BuildState['pobImportedXml']>['skillDetails'],
  resolveGemId: (gem: XmlNode) => string,
  changedItems: PatchedItems,
  originalMain: number,
  originalActiveSkillId: string,
  treeChanged: boolean,
  warnings: string[],
): number | null {
  const sourceSet = activeSet(source, 'SkillSet', 'activeSkillSet');
  const generatedSet = activeSet(generated, 'SkillSet', 'activeSkillSet');
  if (!sourceSet || !generatedSet) return null;
  const generatedGroups = childNodes(generatedSet, 'Skill');
  const generatedById = new Map(state.skills.map((skill, idx) => [skill.id, generatedGroups[idx]]));
  const current = skillFingerprints(state);
  const sourceGroups = childNodes(sourceSet, 'Skill');
  const originalMainNode = sourceGroups[originalMain - 1];
  const final: Array<{ node: XmlNode; id?: string; original?: XmlNode }> = [];
  const seen = new Set<string>();
  sourceGroups.forEach((group, idx) => {
    const id = `sk-pob-${idx + 1}`;
    const sourceRef = attr(group, 'source') ?? '';
    if (sourceRef) {
      if (treeChanged && /^Tree:/.test(sourceRef)) return;
      const itemId = /^Item:([^:]+)/.exec(sourceRef)?.[1];
      const slot = (attr(group, 'slot') ?? '').toLowerCase();
      if ((itemId && changedItems.changedItemIds.has(itemId)) || (slot && changedItems.changedSlots.has(slot))) return;
      final.push({ node: group, id, original: group });
      return;
    }
    if (!Object.hasOwn(baseline, id)) {
      final.push({ node: group, original: group });
      return;
    }
    seen.add(id);
    if (!Object.hasOwn(current, id)) return;
    if (baseline[id] !== current[id]) {
      const replacement = generatedById.get(id);
      const currentSkill = state.skills.find((skill) => skill.id === id);
      const detail = skillDetails[id];
      if (replacement && currentSkill && detail) {
        final.push({
          node: mergeImportedSkillGroup(group, replacement, detail, currentSkill, resolveGemId, warnings),
          id,
          original: group,
        });
      }
      return;
    }
    final.push({ node: group, id, original: group });
  });
  for (const skill of state.skills) {
    if (seen.has(skill.id) || Object.hasOwn(baseline, skill.id)) continue;
    const generatedGroup = generatedById.get(skill.id);
    if (generatedGroup) final.push({ node: cloneXmlNode(generatedGroup), id: skill.id });
  }
  sourceSet.children = final.map((entry) => entry.node);
  if (state.activeSkillSetupId !== originalActiveSkillId) {
    const index = final.findIndex((entry) => entry.id === state.activeSkillSetupId);
    return index === -1 ? 1 : index + 1;
  }
  const originalIndex = final.findIndex((entry) => entry.original === originalMainNode);
  if (originalIndex !== -1) return originalIndex + 1;
  const fallback = final.findIndex((entry) => entry.id === state.activeSkillSetupId);
  return fallback === -1 ? 1 : fallback + 1;
}

function patchImportedConfig(
  source: XmlNode,
  generated: XmlNode,
  state: Pob2BuildState,
  baseline: Record<string, string>,
  baselineCustom: string,
): boolean {
  const sourceSet = activeSet(source, 'ConfigSet', 'activeConfigSet');
  const generatedSet = activeSet(generated, 'ConfigSet', 'activeConfigSet');
  if (!sourceSet || !generatedSet) return false;
  const current = configFingerprints(state);
  const sourceInputs = new Map(childNodes(sourceSet, 'Input').flatMap((input) => {
    const name = attr(input, 'name');
    return name ? [[name, input] as const] : [];
  }));
  const generatedInputs = new Map(childNodes(generatedSet, 'Input').flatMap((input) => {
    const name = attr(input, 'name');
    return name ? [[name, input] as const] : [];
  }));
  const keys = new Set([...Object.keys(baseline), ...Object.keys(current)]);
  for (const name of keys) {
    if (baseline[name] === current[name]) continue;
    const oldInput = sourceInputs.get(name);
    const nextInput = generatedInputs.get(name);
    if (oldInput) sourceSet.children = sourceSet.children.filter((child) => child !== oldInput);
    if (nextInput) sourceSet.children.push(cloneXmlNode(nextInput));
  }
  const currentCustom = importedFingerprint(mapBuildSettingsToPob(state).customLines);
  if (currentCustom !== baselineCustom) {
    sourceSet.children = sourceSet.children.filter(
      (child) =>
        typeof child === 'string' ||
        child.tag !== 'CustomModifierBlock' ||
        (attr(child, 'source') !== MAPPED_INPUT_SOURCE && attr(child, 'title') !== 'Wraeclast Ledger'),
    );
    for (const block of childNodes(generatedSet, 'CustomModifierBlock')) sourceSet.children.push(cloneXmlNode(block));
  }
  return true;
}

export function exportPob2XmlDetailed(state: Pob2BuildState, bundle?: LoadedPob2Bundle | null): Pob2XmlExport {
  const generated = exportGeneratedPob2XmlDetailed(state, bundle);
  const imported = state.pobImportedXml;
  if (!imported) return generated;
  const sourceRoot = parseXml(imported.xml);
  const generatedRoot = parseXml(generated.xml);
  if (!sourceRoot || sourceRoot.tag !== 'PathOfBuilding2' || !generatedRoot) return generated;

  const sourceBuild = firstChild(sourceRoot, 'Build');
  const generatedBuild = firstChild(generatedRoot, 'Build');
  const generatedTree = firstChild(generatedRoot, 'Tree');
  const sourceItems = firstChild(sourceRoot, 'Items');
  const generatedItems = firstChild(generatedRoot, 'Items');
  const sourceSkills = firstChild(sourceRoot, 'Skills');
  const generatedSkills = firstChild(generatedRoot, 'Skills');
  const sourceConfig = firstChild(sourceRoot, 'Config');
  const generatedConfig = firstChild(generatedRoot, 'Config');
  const sourceMain = Math.max(
    1,
    Math.floor(attrNumber(sourceBuild, 'mainSkillIndex') ?? attrNumber(sourceBuild, 'mainSocketGroup') ?? 1),
  );

  const treeUnchanged = imported.fingerprints.tree === treeFingerprint(state);
  let patchedItems: PatchedItems = {
    ok: false,
    changedItemIds: new Set(),
    changedSlots: new Set(),
    unrepresentableSlots: [],
  };
  if (sourceItems && generatedItems) {
    patchedItems = patchImportedItems(
      sourceItems,
      generatedItems,
      imported.fingerprints.items,
      itemFingerprints(state),
    );
  }
  if (treeUnchanged && generatedTree) {
    // Keep the source tree, including engine-only URL and mastery fields.
  } else if (generatedTree && sourceItems && generatedItems && patchedItems.ok) {
    replaceRootChild(sourceRoot, 'Tree', remapGeneratedTreeJewelItems(generatedTree, generatedItems, sourceItems));
    generated.warnings.push('가져온 PoB2 트리를 편집해 Tree 섹션의 앱이 표현하지 못하는 필드만 다시 만들었습니다. 원본 장비와 스킬 그룹은 유지했습니다.');
  } else if (generatedTree) {
    replaceRootChild(sourceRoot, 'Tree', cloneXmlNode(generatedTree));
  }
  if (!patchedItems.ok) {
    if (generatedItems) replaceRootChild(sourceRoot, 'Items', cloneXmlNode(generatedItems));
    generated.warnings.push('가져온 PoB2 아이템 원본을 안전하게 병합할 수 없어 Items 섹션을 앱 모델로 다시 만들었습니다.');
  } else if (patchedItems.unrepresentableSlots.length > 0) {
    generated.warnings.push(`편집한 PoB2 슬롯 ${patchedItems.unrepresentableSlots.join(', ')}은 앱 내보내기 슬롯 한도 밖이라 원본 Items에서 제외했습니다.`);
  }

  let mainGroup: number | null = null;
  if (patchedItems.ok && sourceSkills && generatedSkills) {
    const gemIdByName = new Map<string, string>();
    for (const gem of bundle?.gems.supportGems ?? []) {
      gemIdByName.set(gem.name.toLowerCase(), gem.id);
      gemIdByName.set(gem.nameKo.toLowerCase(), gem.id);
    }
    for (const gem of bundle?.gems.activeSkills ?? []) {
      if (!gemIdByName.has(gem.name.toLowerCase())) gemIdByName.set(gem.name.toLowerCase(), gem.id);
      if (!gemIdByName.has(gem.nameKo.toLowerCase())) gemIdByName.set(gem.nameKo.toLowerCase(), gem.id);
    }
    const resolveGemId = (gem: XmlNode): string => {
      const skillId = attr(gem, 'skillId');
      if (skillId) return skillId;
      const nameSpec = attr(gem, 'nameSpec') ?? '';
      return gemIdByName.get(nameSpec.toLowerCase()) ?? nameSpec;
    };
    mainGroup = patchImportedSkills(
      sourceSkills,
      generatedSkills,
      state,
      imported.fingerprints.skills,
      imported.skillDetails,
      resolveGemId,
      patchedItems,
      sourceMain,
      imported.build.activeSkillSetupId,
      !treeUnchanged,
      generated.warnings,
    );
  }
  if (mainGroup === null && generatedSkills) {
    replaceRootChild(sourceRoot, 'Skills', cloneXmlNode(generatedSkills));
    mainGroup = Math.max(1, state.skills.findIndex((skill) => skill.id === state.activeSkillSetupId) + 1);
    generated.warnings.push('가져온 PoB2 스킬 원본을 안전하게 병합할 수 없어 스킬 섹션을 앱 모델로 다시 만들었습니다.');
  }
  if (sourceItems && patchedItems.ok) {
    sourceItems.children = sourceItems.children.filter(
      (child) =>
        typeof child === 'string' ||
        child.tag !== 'Item' ||
        !patchedItems.changedItemIds.has(attr(child, 'id') ?? '') ||
        referencesItemId(sourceRoot, attr(child, 'id') ?? ''),
    );
  }

  if (sourceBuild && generatedBuild) {
    if (state.buildName !== imported.build.buildName) sourceBuild.attrs.buildName = generatedBuild.attrs.buildName;
    if (state.classId !== imported.build.classId) sourceBuild.attrs.className = generatedBuild.attrs.className;
    if (state.ascendancyId !== imported.build.ascendancyId) sourceBuild.attrs.ascendClassName = generatedBuild.attrs.ascendClassName;
    if (state.level !== imported.build.level) {
      sourceBuild.attrs.level = generatedBuild.attrs.level;
      sourceBuild.attrs.characterLevelAutoMode = 'false';
    }
    if (mainGroup !== null) {
      sourceBuild.attrs.mainSocketGroup = String(mainGroup);
      if (Object.hasOwn(sourceBuild.attrs, 'mainSkillIndex')) sourceBuild.attrs.mainSkillIndex = String(mainGroup);
    }
    if (imported.fingerprints.calculation !== calculationFingerprint(state)) {
      const cachedStats = new Set(['PlayerStat', 'MinionStat', 'FullDPSSkill']);
      sourceBuild.children = sourceBuild.children.filter(
        (child) => typeof child === 'string' || !cachedStats.has(child.tag),
      );
    }
  } else if (generatedBuild) {
    replaceRootChild(sourceRoot, 'Build', cloneXmlNode(generatedBuild));
  }

  if (sourceConfig && generatedConfig) {
    if (!patchImportedConfig(sourceConfig, generatedConfig, state, imported.fingerprints.config, imported.fingerprints.configCustom)) {
      replaceRootChild(sourceRoot, 'Config', cloneXmlNode(generatedConfig));
    }
  } else if (generatedConfig) {
    replaceRootChild(sourceRoot, 'Config', cloneXmlNode(generatedConfig));
  }

  if (imported.fingerprints.notes !== importedFingerprint(state.notes ?? '')) {
    const generatedNotes = firstChild(generatedRoot, 'Notes');
    replaceRootChild(sourceRoot, 'Notes', generatedNotes ? cloneXmlNode(generatedNotes) : undefined);
  }
  const markedBuild = firstChild(sourceRoot, 'Build');
  if (markedBuild) markedBuild.attrs.sourceFormat = 'wraeclast-ledger-preserved';
  const merged = serializeXmlNode(sourceRoot);
  if (!merged) return generated;
  return { ...generated, xml: `<?xml version="1.0" encoding="UTF-8"?>\n${merged}` };
}

export function exportPob2Xml(state: Pob2BuildState, bundle?: LoadedPob2Bundle | null): string {
  return exportPob2XmlDetailed(state, bundle).xml;
}

async function compressZlib(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(compressed).arrayBuffer());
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

interface ParsedSpec {
  title: string;
  treeVersion: string;
  className: string | null;
  ascendancyName: string | null;
  nodes: string[];
  weaponSet1: string[];
  weaponSet2: string[];
  jewelItemIds: Record<string, string>;
  attributeChoices: Record<string, 'str' | 'dex' | 'int'>;
  anointedNode?: string;
}

const isNodeIdText = (id: string): boolean => /^\d{1,10}$/.test(id) && id.length <= MAX_NODE_ID_DIGITS;

function readSpec(node: XmlNode): ParsedSpec {
  const treeVersion = attr(node, 'treeVersion') ?? '0_1';
  let cls: string | null = null;
  const internalClass = attrNumber(node, 'classInternalId');
  if (internalClass !== undefined) cls = className(internalClass);
  else {
    const legacy = attrNumber(node, 'classId');
    if (legacy !== undefined) cls = className(ownValue(LEGACY_CLASS_IDS, treeVersion)?.[legacy] ?? legacy);
  }
  let asc: string | null = null;
  const internalAsc = attr(node, 'ascendancyInternalId');
  if (cls && internalAsc !== undefined) {
    asc = Object.entries(POB_CLASSES[cls].ascendancies).find(([, d]) => d.internalId === internalAsc)?.[0] ?? null;
  } else if (cls) {
    const index = attrNumber(node, 'ascendClassId');
    asc = Object.entries(POB_CLASSES[cls].ascendancies).find(([, d]) => d.index === index)?.[0] ?? null;
  }

  const nodes = idList(attr(node, 'nodes'));
  const weaponSets: [string[], string[]] = [[], []];
  for (const child of childNodes(node)) {
    const m = /^WeaponSet(\d)$/.exec(child.tag);
    if (m && (m[1] === '1' || m[1] === '2')) weaponSets[Number(m[1]) - 1] = idList(attr(child, 'nodes'));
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

  return {
    title: attr(node, 'title') ?? '',
    treeVersion,
    className: cls,
    ascendancyName: asc,
    nodes,
    weaponSet1: weaponSets[0],
    weaponSet2: weaponSets[1],
    jewelItemIds,
    attributeChoices,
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

export function parsePob2XmlDetailed(xml: string, bundle?: LoadedPob2Bundle | null): Pob2XmlImport | null {
  const root = parseXml(xml);
  if (!root || (root.tag !== 'PathOfBuilding2' && root.tag !== 'PathOfBuilding')) return null;
  // Files this app wrote before it exported PoB2 schema XML use the older root element.
  const oldFormat = root.tag === 'PathOfBuilding';
  const preservedRoundTrip = attr(firstChild(root, 'Build'), 'sourceFormat') === 'wraeclast-ledger-preserved';

  const warnings: string[] = [];
  const base = createInitialPob2State();
  const names = socketableNames(bundle?.socketables);
  const build = firstChild(root, 'Build');

  const treeNode = firstChild(root, 'Tree');
  const specNodes = treeNode ? childNodes(treeNode, 'Spec') : childNodes(root, 'Spec');
  let specs = specNodes.map(readSpec);
  if (specs.length > MAX_IMPORT_SPECS) {
    warnings.push(`트리 스펙 ${specs.length}개 중 앞의 ${MAX_IMPORT_SPECS}개만 가져왔습니다.`);
    specs = specs.slice(0, MAX_IMPORT_SPECS);
  }
  if (specs.length === 0) specs.push({ title: 'Default', treeVersion: POB2_TREE_VERSION, className: null, ascendancyName: null, nodes: [], weaponSet1: [], weaponSet2: [], jewelItemIds: {}, attributeChoices: {} });
  const activeSpecIndex = Math.min(specs.length, Math.max(1, Math.floor(attrNumber(treeNode, 'activeSpec') ?? 1))) - 1;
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
  const secondWeaponSet = (itemSet ? attr(itemSet, 'useSecondWeaponSet') : undefined) === 'true' || (!itemSet && attr(itemsNode, 'useSecondWeaponSet') === 'true');

  const gear = {} as Record<GearSlotId, EquippedGearSlot>;
  const emptyRuneKeys = (slotId: GearSlotId) => [...base.gear[slotId].runeSlotKeys];
  for (const slotId of GEAR_SLOT_ORDER) gear[slotId] = emptyGearSlot(slotId, emptyRuneKeys(slotId));
  /** Legacy files inherit default slot runeSlotKeys. */
  const readGear = (slotId: GearSlotId, text: string, anointKept = false): EquippedGearSlot => {
    const slot = gearSlotFromPobItemText(slotId, text, names, slotId === 'amulet' ? { keepAllocates: anointKept } : {});
    if (oldFormat) slot.runeSlotKeys = emptyRuneKeys(slotId);
    return slot;
  };
  let weaponSet2: Pob2BuildState['weaponSet2'];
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
    const swap = /^weapon ([12]) swap$/.exec(lower);
    const flask = /^flask (\d+)$/.exec(lower);
    const charm = /^charm (\d+)$/.exec(lower);
    if (mapped) {
      if (mapped === 'amulet') {
        amuletAnointName = findAllocatesName(text);
        const resolved = amuletAnointName ? anointNodeFor(bundle, amuletAnointName) : null;
        gear[mapped] = readGear(mapped, text, Boolean(amuletAnointName) && !resolved);
      } else {
        gear[mapped] = readGear(mapped, text);
      }
    } else if (swap) {
      const slotId: GearSlotId = swap[1] === '1' ? 'weapon' : 'offhand';
      weaponSet2 ??= { weapon: emptyGearSlot('weapon', emptyRuneKeys('weapon')), offhand: emptyGearSlot('offhand', emptyRuneKeys('offhand')) };
      weaponSet2[slotId] = readGear(slotId, text);
    } else if (flask) {
      flaskRefs.push({ index: Number(flask[1]), text, enabled: active });
    } else if (charm) {
      charmRefs.push({ index: Number(charm[1]), text, enabled: active });
    } else if (!preservedRoundTrip) {
      warnings.push(`PoB2 슬롯 '${slotName}'의 아이템 ${itemNameOf(text)}은 이 앱에 대응하는 슬롯이 없어 가져오지 않았습니다.`);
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
    socketedJewels: Record<string, string>;
    jewelItems: Record<string, string>;
    attributeChoices: Record<string, 'str' | 'dex' | 'int'>;
  }> = specs.map((spec, specIdx) => {
    const specLabel = spec.title || String(specIdx + 1);
    const valid = (id: string) => !bundle || Boolean(bundle.tree.nodes[id]);
    const kept = spec.nodes.filter(valid);
    if (kept.length < spec.nodes.length) warnings.push(`트리 '${specLabel}'의 패시브 ${spec.nodes.length - kept.length}개는 트리 데이터에 없어 가져오지 않았습니다.`);
    if (!POB2_TREE_VERSIONS.includes(spec.treeVersion)) warnings.push(`트리 '${specLabel}'은 PoB2에 없는 트리 버전 ${spec.treeVersion}이라 노드가 ${ACTIVE_TREE_LABEL} 트리와 다를 수 있습니다.`);
    const ws2All = [...new Set(spec.weaponSet2.filter(valid))];
    const ws1All = [...new Set(spec.weaponSet1.filter(valid))].filter((id) => !ws2All.includes(id));
    const ws1 = ws1All.slice(0, MAX_WEAPON_SET_NODES);
    const ws2 = ws2All.slice(0, MAX_WEAPON_SET_NODES);
    if (ws1.length < ws1All.length || ws2.length < ws2All.length) {
      warnings.push(`트리 '${specLabel}'의 무기 세트 패시브는 세트당 ${MAX_WEAPON_SET_NODES}개까지만 가져왔습니다.`);
    }
    const weaponSetIds = new Set([...ws1All, ...ws2All]);
    const allocated = kept.filter((id) => !weaponSetIds.has(id));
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
    return { allocated, ws1, ws2, socketedJewels, jewelItems, attributeChoices };
  });

  const toSpec = (idx: number): Pob2TreeSpec => {
    const spec = specs[idx];
    const st = specStates[idx];
    return {
      id: `tspec-pob-${idx + 1}`,
      nameKo: spec.title || `트리 스펙 ${idx + 1}`,
      allocatedNodeIds: st.allocated,
      socketedJewels: st.socketedJewels,
      ...(st.ws1.length > 0 || st.ws2.length > 0 ? { weaponSetNodes: { set1: st.ws1, set2: st.ws2 } } : {}),
      anointedNodeId: spec.anointedNode ?? null,
      ...(Object.keys(st.attributeChoices).length > 0 ? { attributeNodeChoices: st.attributeChoices } : {}),
      ...(Object.keys(st.jewelItems).length > 0 ? { jewelItems: st.jewelItems } : {}),
    };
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

  const parsedSkills: SkillLinkSetup[] = [];
  const setupIndexByGroup = new Map<number, string>();
  const skippedGroups = new Set<number>();
  skillGroups.forEach((group, groupIdx) => {
    if (attr(group, 'source') || attr(group, 'removed') === 'true') {
      skippedGroups.add(groupIdx + 1);
      return; // PoB2 regenerates granted skill groups itself.
    }
    const groupLabel = attr(group, 'label') ?? '';
    const label = groupLabel || `그룹 ${groupIdx + 1}`;
    let active: { id: string; level: number; quality: number; count: number; corrupt: number } | null = null;
    const supports: Array<{ id: string; level: number; quality: number; enabled: boolean; corrupt: number }> = [];
    for (const gem of childNodes(group, 'Gem')) {
      const skillId = attr(gem, 'skillId') ?? '';
      const nameSpec = attr(gem, 'nameSpec') ?? '';
      const gemId = attr(gem, 'gemId') ?? '';
      const byName = nameSpec ? gemByName(nameSpec) : null;
      const id = skillId || byName?.id || nameSpec;
      if (!id) continue;
      const isSupport =
        supportGems.has(id) || /\/SupportGem/i.test(gemId) || (!activeGems.has(id) && (/^Support/.test(id) || byName?.support === true));
      const level = Math.max(1, Math.min(40, Math.round(attrNumber(gem, 'level') ?? 20)));
      const quality = Math.max(0, Math.min(40, Math.round(attrNumber(gem, 'quality') ?? 0)));
      const enabled = attr(gem, 'enabled') !== 'false';
      const corrupt = corruptionOf(gem);
      if (isSupport) {
        if (supports.length >= 5) {
          warnings.push(`스킬 그룹 '${label}'의 보조 젬 '${nameSpec || id}'은 5개를 넘어 가져오지 않았습니다.`);
          continue;
        }
        supports.push({ id, level, quality, enabled, corrupt });
      } else if (!active) {
        active = { id, level, quality, corrupt, count: Math.max(1, Math.min(50, Math.round(attrNumber(gem, 'count') ?? 1))) };
      } else {
        warnings.push(`스킬 그룹 '${label}'의 두 번째 액티브 젬 '${nameSpec || id}'은 이 앱의 그룹 구조에 없어 가져오지 않았습니다.`);
      }
    }
    if (!active) {
      warnings.push(`스킬 그룹 '${label}'에는 액티브 젬이 없어 가져오지 않았습니다.`);
      skippedGroups.add(groupIdx + 1);
      return;
    }
    const groupCount = attrNumber(group, 'groupCount');
    const count = Math.max(active.count, groupCount !== undefined ? Math.min(50, Math.max(1, Math.round(groupCount))) : 1);
    const set1 = attr(group, 'set1') !== 'false';
    const set2 = attr(group, 'set2') !== 'false';
    const disabledSupportIndices = supports.flatMap((s, idx) => (s.enabled ? [] : [idx]));
    const levels = supports.map((s) => s.level);
    const qualities = supports.map((s) => s.quality);
    const corruptions = supports.map((s) => s.corrupt);
    const setup: SkillLinkSetup = {
      id: `sk-pob-${groupIdx + 1}`,
      nameKo: groupLabel || activeGems.get(active.id)?.nameKo || activeGems.get(active.id)?.name || active.id,
      activeSkillId: active.id,
      gemLevel: active.level,
      quality: active.quality,
      ...(active.corrupt !== 0 ? { corruptLevel: active.corrupt } : {}),
      linkSockets: Math.max(2, Math.min(6, supports.length + 1)) as SkillLinkSetup['linkSockets'],
      supportIds: supports.map((s) => s.id),
      ...(levels.some((v) => v !== 20) ? { supportLevels: levels } : {}),
      ...(qualities.some((v) => v !== 0) ? { supportQualities: qualities } : {}),
      ...(corruptions.some((v) => v !== 0) ? { supportCorruptLevels: corruptions } : {}),
      enabled: attr(group, 'enabled') !== 'false' && attr(group, 'active') !== 'false',
      ...(attr(group, 'includeInFullDPS') === 'true' ? { includeInFullDps: true } : {}),
      ...(disabledSupportIndices.length > 0 ? { disabledSupportIndices } : {}),
      ...(count > 1 ? { count } : {}),
      ...(set1 && !set2 ? { weaponSet: 1 as const } : !set1 && set2 ? { weaponSet: 2 as const } : {}),
    };
    parsedSkills.push(setup);
    setupIndexByGroup.set(groupIdx + 1, setup.id);
  });
  if (parsedSkills.length === 0) warnings.push('가져올 수 있는 스킬 그룹이 없어 기본 스킬을 유지했습니다.');
  const finalSkills = parsedSkills.length > 0 ? parsedSkills : base.skills;
  const mainGroup = Math.max(1, Math.floor(attrNumber(build, 'mainSkillIndex') ?? attrNumber(build, 'mainSocketGroup') ?? 1));
  const activeSkillSetupId = setupIndexByGroup.get(mainGroup) ?? finalSkills[0].id;
  if (skippedGroups.has(mainGroup)) {
    warnings.push(`PoB2의 주력 스킬 그룹 ${mainGroup}은 아이템이 부여한 그룹이거나 가져오지 못한 그룹이라, 첫 번째 가져온 그룹을 주력으로 두었습니다. 계산 결과가 PoB2와 다를 수 있습니다.`);
  }

  const configNode = firstChild(root, 'Config');
  const configSets = childNodes(configNode, 'ConfigSet');
  const wantedConfig = attr(configNode, 'activeConfigSet') ?? '1';
  const configSet = configSets.find((s) => attr(s, 'id') === wantedConfig) ?? configSets[0];
  if (configSets.length > 1) warnings.push(`설정 세트 ${configSets.length}개 중 활성 세트 '${attr(configSet, 'title') ?? wantedConfig}'만 가져왔고 나머지 ${configSets.length - 1}개는 버렸습니다.`);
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
    if (num !== undefined) fileInputs.set(name, num);
    else if (attr(input, 'boolean') !== undefined) fileInputs.set(name, attr(input, 'boolean') === 'true');
    else if (input.attrs.string !== undefined) {
      const text = input.attrs.string;
      if (text.length > MAX_CONFIG_TEXT_CHARS) clippedInputs.push(`${name} (${text.length}자 중 ${MAX_CONFIG_TEXT_CHARS}자만 가져옴)`);
      fileInputs.set(name, text.slice(0, MAX_CONFIG_TEXT_CHARS));
    }
  }
  if (clippedInputs.length > 0) warnings.push(`설정 입력 ${clippedInputs.length}개는 앱이 받는 한도를 넘어 줄이거나 가져오지 않았습니다. ${clippedInputs.slice(0, 5).join(', ')}`);
  const importedAppCustomLines = childNodes(configSet, 'CustomModifierBlock')
    .filter(
      (block) =>
        attr(block, 'enabled') !== 'false' &&
        (attr(block, 'source') === MAPPED_INPUT_SOURCE || attr(block, 'title') === 'Wraeclast Ledger'),
    )
    .flatMap((block) => textOf(block).split(/\r?\n/).map((line) => line.trim()).filter(Boolean));

  const notesNode = firstChild(root, 'Notes');
  const notes = notesNode ? textOf(notesNode).trim().slice(0, NOTES_MAX_CHARS) : '';

  const keepSpecList = specs.length > 1 || (specs[0].title !== '' && specs[0].title !== 'Default');
  const active = specStates[activeSpecIndex];
  const finalLevel = level !== undefined ? Math.max(1, Math.min(100, Math.round(level))) : 84;

  const imported = settingsFromPobInputs(fileInputs, finalLevel);
  const importedConfig = importedAppCustomLines.length > 0
    ? mergeBuildConfig(imported.config, { customModLines: importedAppCustomLines })
    : imported.config;
  const settingsState: Pob2BuildState = {
    ...base,
    level: finalLevel,
    ...(imported.enemyLevel !== undefined ? { enemyLevel: imported.enemyLevel } : {}),
    ...(imported.enemyResPct !== undefined ? { enemyResPct: imported.enemyResPct } : {}),
    ...(importedConfig ? { config: importedConfig } : {}),
  };
  const mappedInputs = mapBuildSettingsToPob(settingsState).inputs;
  const pobConfig: Record<string, PobInputValue> = {};
  for (const [name, value] of fileInputs) {
    if (!(Object.hasOwn(mappedInputs, name) && mappedInputs[name] === value)) pobConfig[name] = value;
  }
  const pobMappedAtImport: Record<string, PobInputValue> = {};
  for (const [name, value] of Object.entries(mappedInputs)) if (!fileInputs.has(name)) pobMappedAtImport[name] = value;

  const activeSpecAttrs = active;
  const state: Pob2BuildState = {
    ...settingsState,
    buildName: attr(build, 'buildName')?.trim() || `PoB2 가져온 빌드 (${ascendancyId || classId})`,
    classId,
    ascendancyId,
    allocatedNodeIds: active.allocated,
    socketedJewels: active.socketedJewels,
    gear,
    skills: finalSkills,
    activeSkillSetupId,
    ...(notes ? { notes } : {}),
    ...(active.ws1.length > 0 || active.ws2.length > 0 ? { weaponSetNodes: { set1: active.ws1, set2: active.ws2 } } : {}),
    ...(anointedNodeId ? { anointedNodeId } : {}),
    ...(Object.keys(activeSpecAttrs.attributeChoices).length > 0 ? { attributeNodeChoices: activeSpecAttrs.attributeChoices } : {}),
    ...(Object.keys(active.jewelItems).length > 0 ? { jewelItems: active.jewelItems } : {}),
    ...(Object.keys(pobConfig).length > 0 ? { pobConfig } : {}),
    ...(Object.keys(pobMappedAtImport).length > 0 ? { pobMappedAtImport } : {}),
    ...(weaponSet2 ? { weaponSet2 } : {}),
    ...(secondWeaponSet && weaponSet2 ? { activeWeaponSet: 2 as const } : {}),
    ...(flasks.length > 0 ? { flasks } : {}),
    ...(charms.length > 0 ? { charms } : {}),
    ...(keepSpecList ? { treeSpecs: specs.map((_, idx) => toSpec(idx)), activeTreeSpecId: `tspec-pob-${activeSpecIndex + 1}` } : {}),
  };
  if (secondWeaponSet && !weaponSet2) warnings.push('PoB2 빌드는 무기 세트 II가 활성이지만 세트 II 무기가 없어 세트 I로 가져왔습니다.');

  // The whole state keeps its item text under one budget, so a small file cannot grow into a state that does not save.
  const budgeted = capItemTextBudget(state);
  if (budgeted.droppedCount > 0) {
    warnings.push(`아이템 텍스트 합계가 ${BUILD_ITEM_TEXT_TOTAL_MAX_CHARS.toLocaleString('en-US')}자를 넘어 ${budgeted.droppedCount}개 항목의 원문을 버렸습니다. 장비는 구조 정보로 내보내고, 원문만 있는 주얼은 제외됩니다.`);
  }

  let finalState = budgeted.state;
  if (!oldFormat) {
    const source = importedSourceFor(root, finalState);
    if (source) finalState = { ...finalState, pobImportedXml: source };
    else warnings.push(`원본 PoB2 XML이 보존 한도 ${POB_IMPORTED_XML_MAX_CHARS.toLocaleString('en-US')}자를 넘거나 구조가 너무 깊어, 앱이 표현하지 못하는 엔진 전용 필드는 다시 내보낼 수 없습니다.`);
  }

  return isCompleteBuildState(finalState) ? { state: finalState, warnings } : null;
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
    ...(state.weaponSet2 ? { weaponSet2: checkPair(state.weaponSet2) } : {}),
    ...(state.flasks ? { flasks: checkFlasks(state.flasks) } : {}),
    ...(state.charms ? { charms: checkCharms(state.charms) } : {}),
    ...(state.itemStash ? { itemStash: state.itemStash.map((entry) => ({ ...entry, item: checkSlot(entry.item) })) } : {}),
    ...(state.gearSets
      ? {
          gearSets: state.gearSets.map((set) => ({
            ...set,
            gear: checkGear(set.gear),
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
): Promise<{ format: 'wlp2' | 'pob2_xml' | 'pob2_code'; state: Pob2BuildState; warnings?: string[] } | null> {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('WLP2:')) {
    const decoded = decodePob2BuildCode(trimmed);
    if (!isCompleteBuildState(decoded)) return null;
    const checked = checkSharedItemText(decoded, socketableNames(bundle?.socketables));
    return { format: 'wlp2', state: checked.state, ...(checked.warnings.length > 0 ? { warnings: checked.warnings } : {}) };
  }

  if (trimmed.startsWith('<')) {
    const parsed = parsePob2XmlDetailed(trimmed, bundle);
    return parsed ? { format: 'pob2_xml', state: parsed.state, warnings: parsed.warnings } : null;
  }

  try {
    const rawBytes = base64UrlToBytes(trimmed);
    const inflated = await decompressZlib(rawBytes);
    const xml = new TextDecoder().decode(inflated);
    const parsed = parsePob2XmlDetailed(xml, bundle);
    return parsed ? { format: 'pob2_code', state: parsed.state, warnings: parsed.warnings } : null;
  } catch {
    return null;
  }
}
