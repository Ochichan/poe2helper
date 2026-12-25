import {
  ensureGrantedSkillImplicitLines,
  findBloodforgedTriggerByModLine,
  isGrantsSkillLine,
} from '../data/bloodforgedSkills';
import { gearTextSignature, type SignedText } from './gearTextSignature';
import { GEAR_SLOT_LABELS_KO, POE2_ITEM_BASES, createGearSlotFromPastedItem } from '../data/poe2ItemCatalog';
import { itemCopyForParsing } from './itemCopyText';
import { hasHangul, pobUniqueBase, resolveUniqueForPob, translateBaseTypeToPob, translateModLineToPob } from './pobKoToEn';
import type {
  EquippedGearSlot,
  GearSlotId,
  Pob2CharmSlot,
  Pob2FlaskSlot,
  Pob2SocketablesData,
} from '../types/pob2';

export interface SocketableNames {
  idToName: ReadonlyMap<string, string>;
  nameToId: ReadonlyMap<string, string>;
}

export function socketableNames(data: Pob2SocketablesData | null | undefined): SocketableNames {
  const idToName = new Map<string, string>();
  const nameToId = new Map<string, string>();
  for (const s of data?.socketables ?? []) {
    idToName.set(s.id, s.name);
    nameToId.set(s.name.toLowerCase(), s.id);
  }
  return { idToName, nameToId };
}

export { gearTextSignature };

export function hasCurrentRawText(slot: SignedText & { rawText?: string; rawTextKey?: string }): boolean {
  return Boolean(slot.rawText) && slot.rawTextKey === gearTextSignature(slot);
}

export function withRawText<T extends SignedText>(slot: T, rawText: string): T & { rawText: string; rawTextKey: string } {
  return { ...slot, rawText, rawTextKey: gearTextSignature(slot) };
}

const SPEC_NAMES = new Set(
  [
    'item class',
    'rarity',
    'unique id',
    'item level',
    'quality',
    'sockets',
    'rune',
    'levelreq',
    'level',
    'requires level',
    'requires',
    'requires class',
    'class',
    'requirements',
    'str',
    'dex',
    'int',
    'implicits',
    'league',
    'crafted',
    'prefix',
    'suffix',
    'catalyst',
    'catalystquality',
    'cluster jewel skill',
    'cluster jewel node count',
    'talisman tier',
    'radius',
    'limited to',
    'base type id',
    'variant',
    'version',
    'base variant',
    'charm slots',
    'spirit',
    'armour',
    'evasion',
    'evasion rating',
    'energy shield',
    'runic ward',
    'ward',
    'physical damage',
    'elemental damage',
    'chaos damage',
    'fire damage',
    'cold damage',
    'lightning damage',
    'attacks per second',
    'critical hit chance',
    'critical hit range',
    'weapon range',
    'reload time',
    'chance to block',
    'block chance',
    'unreleased',
    'upgrade',
    'source',
    'note',
    'allow duplicate variants',
    'armourbasepercentile',
    'evasionbasepercentile',
    'energyshieldbasepercentile',
  ].map((s) => s.toLowerCase()),
);

const TRAILER_LINES = new Set([
  'corrupted',
  'twice corrupted',
  'mirrored',
  'sanctified',
  'unidentified',
  'fractured item',
  'synthesised item',
  'foil unique',
  'split',
]);

export interface ParsedPobItem {
  rarity: string;
  name: string;
  baseType: string;
  itemLevel?: number;
  quality?: number;
  sockets: number;
  runes: string[];
  implicitLines: string[];
  explicitLines: string[];
  modLines: string[];
  hasImplicitsHeader: boolean;
  allocates: string | null;
}

export interface ParseOptions {
  keepAllocates?: boolean;
}

const LINE_ORIGINS = new Set(['implicit', 'enchant', 'rune', 'crafted', 'fractured', 'desecrated', 'augmented']);

/** Splits a trailing ` (implicit)` style note off a line. Linear, with no backtracking over runs of spaces. */
function splitLineOrigin(text: string): { text: string; origin: string | null } {
  if (!text.endsWith(')')) return { text, origin: null };
  const open = text.lastIndexOf('(');
  if (open <= 0 || !/\s/.test(text[open - 1])) return { text, origin: null };
  const origin = text.slice(open + 1, -1).toLowerCase();
  if (!LINE_ORIGINS.has(origin)) return { text, origin: null };
  return { text: text.slice(0, open).trim(), origin };
}

function finitePositive(value: number): number | undefined {
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function selectedNumbers(lines: string[], labelPattern: string): number[] {
  const found: number[] = [];
  for (const line of lines) {
    const m = line.match(new RegExp(`^(?:${labelPattern}):\\s*(\\d+)`, 'i'));
    if (m) found.push(Number(m[1]));
  }
  return found;
}

function idListIncludes(tagValue: string, wanted: number[]): boolean {
  if (wanted.length === 0) return true;
  const ids = tagValue.split(',').map((s) => Number(s.trim()));
  return wanted.some((n) => ids.includes(n));
}

function formatRolled(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** Replaces `(min-max)` ranges the way PoB2 does, using the stored roll or the 0.5 default. */
function applyRanges(line: string, range: number): string {
  return line.replace(/([+-]?)\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_all, sign: string, min: string, max: string) => {
    let value = Number(min) + range * (Number(max) - Number(min));
    if (sign === '-') value = -value;
    const text = formatRolled(value);
    return sign === '+' && value > 0 ? `+${text}` : text;
  });
}

interface LineTags {
  rune: boolean;
  enchant: boolean;
  disabled: boolean;
  variant?: string;
  version?: string;
  base?: string;
  group?: string;
  range?: number;
  text: string;
}

function splitTags(line: string): LineTags {
  const tags: LineTags = { rune: false, enchant: false, disabled: false, text: line };
  let rest = line;
  for (;;) {
    const m = rest.match(/^\{([a-zA-Z]+)(?::([^}]*))?\}/);
    if (!m) break;
    const [whole, key, value = ''] = m;
    if (key === 'rune') tags.rune = true;
    else if (key === 'enchant') tags.enchant = true;
    else if (key === 'disabled') tags.disabled = true;
    else if (key === 'variant') tags.variant = value;
    else if (key === 'version') tags.version = value;
    else if (key === 'base') tags.base = value;
    else if (key === 'group') tags.group = value;
    else if (key === 'range') tags.range = Number(value);
    rest = rest.slice(whole.length);
  }
  tags.text = rest;
  return tags;
}

export function parsePobItemText(rawText: string, options: ParseOptions = {}): ParsedPobItem {
  const lines = itemCopyForParsing(rawText)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const selectedVariant = selectedNumbers(lines, 'Selected (?:Alt )?Variant(?: (?:Two|Three|Four|Five))?');
  const selectedVersion = selectedNumbers(lines, 'Selected Version');
  const selectedBase = selectedNumbers(lines, 'Selected Base Variant')[0];

  let i = 0;
  if (/^Item Class:/i.test(lines[i] ?? '')) i++;
  let rarity = '';
  const rarityMatch = (lines[i] ?? '').match(/^Rarity:\s*(\w+)/i);
  if (rarityMatch) {
    rarity = rarityMatch[1].toUpperCase();
    i++;
  }
  if (lines[i] === '--------') i++;

  const isSpecLine = (line: string): boolean => {
    const m = line.match(/^([A-Za-z][A-Za-z' ()]*?):(?:\s+(.*))?$/);
    if (!m) return false;
    const name = m[1].toLowerCase();
    return SPEC_NAMES.has(name) || name.startsWith('selected ') || name.startsWith('has alt variant') || name.startsWith('quality (');
  };

  const name = lines[i++] ?? '';
  let baseType = name;
  if (rarity !== 'NORMAL' && rarity !== 'MAGIC') {
    const next = lines[i];
    if (next !== undefined && next !== '--------' && !isSpecLine(next)) {
      baseType = next;
      i++;
    }
  }

  let itemLevel: number | undefined;
  let quality: number | undefined;
  let sockets = 0;
  const runes: string[] = [];
  const baseVariantNames = new Map<number, string>();
  const implicitLines: string[] = [];
  const explicitLines: string[] = [];
  let hasImplicitsHeader = false;
  let implicitsLeft = 0;
  let inMods = false;
  let allocates: string | null = null;

  for (; i < lines.length; i++) {
    const line = lines[i];
    if (line === '--------') continue;
    if (TRAILER_LINES.has(line.toLowerCase())) continue;
    if (!inMods) {
      if (isSpecLine(line)) {
        const m = line.match(/^([^:]+):\s*(.*)$/)!;
        const key = m[1].trim().toLowerCase();
        const value = m[2].trim();
        if (key === 'item level') itemLevel = finitePositive(Number(value.match(/\d+/)?.[0]));
        else if (key === 'quality') {
          const parsedQuality = Number(value.match(/-?\d+/)?.[0]);
          quality = Number.isFinite(parsedQuality) && parsedQuality !== 0 ? parsedQuality : undefined;
        }
        else if (key === 'sockets') sockets += (value.match(/[SRGBW]/g) ?? []).length;
        else if (key === 'rune') runes.push(value);
        else if (key === 'implicits') {
          hasImplicitsHeader = true;
          implicitsLeft = Number(value) || 0;
          inMods = true;
        }
        continue;
      }
      const tags = splitTags(line);
      if (tags.base !== undefined) {
        const idx = Number(tags.base.split(',')[0]);
        if (Number.isFinite(idx)) baseVariantNames.set(idx, tags.text);
        continue;
      }
      inMods = true;
    }

    // Reminder text in game copies, for example "(Recovery applies per second)".
    if (/^\(.*\)$/.test(line)) continue;

    const tags = splitTags(line);
    if (tags.base !== undefined) {
      const idx = Number(tags.base.split(',')[0]);
      if (Number.isFinite(idx)) baseVariantNames.set(idx, tags.text);
      continue;
    }
    if (tags.variant !== undefined && !idListIncludes(tags.variant, selectedVariant)) {
      if (implicitsLeft > 0) implicitsLeft--;
      continue;
    }
    if (tags.version !== undefined && !idListIncludes(tags.version, selectedVersion)) {
      if (implicitsLeft > 0) implicitsLeft--;
      continue;
    }
    let text = tags.text;
    let isImplicit = false;
    let isRuneLine = tags.rune;
    const split = splitLineOrigin(text);
    if (split.origin !== null) {
      text = split.text;
      if (split.origin === 'implicit' || split.origin === 'enchant') isImplicit = true;
      if (split.origin === 'rune') isRuneLine = true;
    }
    if (/^Bonded:/i.test(text)) isRuneLine = true;
    if (hasImplicitsHeader && implicitsLeft > 0) {
      implicitsLeft--;
      isImplicit = true;
    } else if (!hasImplicitsHeader && isGrantsSkillLine(text) && split.origin !== 'fractured') {
      isImplicit = true;
    }
    if (isRuneLine || tags.disabled) continue;
    text = applyRanges(text, tags.range ?? 0.5);
    if (text.length === 0) continue;
    if (!options.keepAllocates && text.startsWith('Allocates ')) {
      allocates ??= text.slice('Allocates '.length).trim();
      continue;
    }
    if (isImplicit) implicitLines.push(text);
    else explicitLines.push(text);
  }

  if (selectedBase !== undefined && baseVariantNames.has(selectedBase)) baseType = baseVariantNames.get(selectedBase)!;

  return {
    rarity: rarity || 'RARE',
    name,
    baseType,
    itemLevel,
    quality,
    sockets,
    runes: runes.filter((r) => r && r.toLowerCase() !== 'none'),
    implicitLines,
    explicitLines,
    modLines: [...implicitLines, ...explicitLines],
    hasImplicitsHeader,
    allocates,
  };
}

export function findAllocatesName(rawText: string): string | null {
  return parsePobItemText(rawText).allocates;
}

function runeIdsFor(runeNames: string[], names: SocketableNames | undefined): string[] {
  if (!names) return [];
  const ids: string[] = [];
  for (const rune of runeNames) {
    const id = names.nameToId.get(rune.toLowerCase());
    if (id) ids.push(id);
  }
  return ids;
}

const GEAR_NUMBER_FIELDS = ['itemLevel', 'physMin', 'physMax', 'eleMin', 'eleMax', 'attacksPerSec', 'weaponCritPct', 'armour', 'evasion', 'energyShield', 'runicWard', 'spirit'] as const;

/** Item text can carry numbers too long for a double. The guard accepts finite numbers only, so they are removed. */
function withFiniteNumbers(slot: EquippedGearSlot): EquippedGearSlot {
  for (const key of GEAR_NUMBER_FIELDS) {
    if (slot[key] !== undefined && !Number.isFinite(slot[key])) {
      if (key === 'itemLevel') slot.itemLevel = 80;
      else delete slot[key];
    }
  }
  return slot;
}

export interface GearTextOptions {
  keepAllocates?: boolean;
  releaseWeaponClasses?: Readonly<Record<string, string>>;
}

/** Preserves English rawText for verbatim export; omits Hangul text. */
export function gearSlotFromPobItemText(
  slotId: GearSlotId,
  rawText: string,
  names?: SocketableNames,
  options: GearTextOptions = {},
): EquippedGearSlot {
  const keepAllocates = options.keepAllocates ?? slotId !== 'amulet';
  const parsed = parsePobItemText(rawText, { keepAllocates });
  const slot = withFiniteNumbers(
    createGearSlotFromPastedItem(slotId, rawText, {
      name: parsed.name,
      baseType: parsed.baseType,
      itemLevel: parsed.itemLevel ?? 0,
      sockets: Math.min(6, Math.max(parsed.sockets, parsed.runes.length)),
      mods: parsed.modLines.map((text) => ({ text })),
    }, options.releaseWeaponClasses),
  );
  slot.socketedIds = runeIdsFor(parsed.runes, names);
  delete slot.rawText;
  delete slot.rawTextKey;
  return hasHangul(rawText) ? slot : withRawText(slot, rawText);
}

const RECOVERS = /^Recovers\s+(\d+)/i;

export function flaskSlotFromPobItemText(rawText: string, index: number, enabled: boolean): Pob2FlaskSlot {
  const parsed = parsePobItemText(rawText, { keepAllocates: true });
  const kind: Pob2FlaskSlot['kind'] = /mana/i.test(parsed.baseType) ? 'mana' : 'life';
  const recovers = rawText.split(/\r?\n/).map((l) => l.trim().match(RECOVERS)).find(Boolean);
  const recoveryAmount = recovers ? Number(recovers[1]) : 0;
  const slot: Pob2FlaskSlot = {
    id: `flask-pob-${index}`,
    kind,
    nameKo: parsed.name,
    baseType: parsed.baseType,
    enabled,
    recoveryAmount: Number.isFinite(recoveryAmount) ? recoveryAmount : 0,
    chargesMax: 0,
    modLines: parsed.modLines,
  };
  return hasHangul(rawText) ? slot : withRawText(slot, rawText);
}

export function charmSlotFromPobItemText(rawText: string, index: number, enabled: boolean): Pob2CharmSlot {
  const parsed = parsePobItemText(rawText, { keepAllocates: true });
  const trigger = parsed.modLines.find((l) => /^Used when/i.test(l)) ?? '';
  const slot: Pob2CharmSlot = {
    id: `charm-pob-${index}`,
    nameKo: parsed.name,
    baseType: parsed.baseType,
    enabled,
    triggerKo: trigger,
    modLines: parsed.modLines,
  };
  return hasHangul(rawText) ? slot : withRawText(slot, rawText);
}

/** Verifies untrusted rawText re-parses to the exact stored fields and key. */
export function rawTextMatchesFields(
  slot: SignedText & { rawText?: string; rawTextKey?: string },
  kind: 'gear' | 'flask' | 'charm',
  names?: SocketableNames,
): boolean {
  if (!hasCurrentRawText(slot)) return false;
  const text = slot.rawText!;
  if (hasHangul(text)) return false;
  const slotId = (slot as Partial<EquippedGearSlot>).slotId ?? 'weapon';
  if (kind !== 'gear') {
    const reparsed = kind === 'flask' ? flaskSlotFromPobItemText(text, 1, true) : charmSlotFromPobItemText(text, 1, true);
    return gearTextSignature(reparsed) === slot.rawTextKey;
  }
  const reparsed = gearSlotFromPobItemText(slotId, text, names, { keepAllocates: slotId !== 'amulet' || hasAllocatesField(slot) });
  // Without the rune names the socketed ids cannot be rebuilt from the text, so the stored ones stand in.
  if (!names) reparsed.socketedIds = (slot as EquippedGearSlot).socketedIds;
  return gearTextSignature(reparsed) === slot.rawTextKey;
}

function hasAllocatesField(slot: SignedText): boolean {
  return slot.modLines.some((line) => line.startsWith('Allocates '));
}

export function dropMismatchedRawText<T extends SignedText & { rawText?: string; rawTextKey?: string }>(
  slot: T,
  kind: 'gear' | 'flask' | 'charm',
  names?: SocketableNames,
): { slot: T; dropped: boolean } {
  if (slot.rawText === undefined && slot.rawTextKey === undefined) return { slot, dropped: false };
  if (rawTextMatchesFields(slot, kind, names)) return { slot, dropped: false };
  const next = { ...slot };
  delete next.rawText;
  delete next.rawTextKey;
  return { slot: next, dropped: true };
}

interface TextHints {
  rarity: string;
  quality?: number;
  implicitCount?: number;
}

function hintsFrom(slot: SignedText & { rawText?: string }): TextHints | null {
  if (!slot.rawText) return null;
  const parsed = parsePobItemText(slot.rawText, { keepAllocates: hasAllocatesField(slot) });
  if (parsed.name !== slot.nameKo) return null;
  const singleName = parsed.rarity === 'MAGIC' || parsed.rarity === 'NORMAL';
  if (parsed.baseType !== slot.baseType && !(singleName && parsed.name.includes(slot.baseType))) return null;
  const hints: TextHints = { rarity: parsed.rarity, quality: parsed.quality };
  if (parsed.hasImplicitsHeader) {
    const leading = parsed.implicitLines;
    const matches = leading.length > 0 && leading.every((line, idx) => slot.modLines[idx] === line);
    if (matches) hints.implicitCount = leading.length;
  }
  return hints;
}

type UntranslatedReport = ((text: string) => void) | undefined;

function pobBaseName(baseType: string, report?: UntranslatedReport): string {
  const english = translateBaseTypeToPob(baseType);
  if (english === null && baseType.trim() !== '') report?.(baseType);
  return english ?? baseType;
}

function pobModLines(lines: readonly string[], report?: UntranslatedReport): string[] {
  return lines.map((line) => {
    const result = translateModLineToPob(line);
    if (!result.translated && hasHangul(line)) report?.(line);
    return result.text;
  });
}

function pobItemHead(
  nameKo: string,
  baseType: string,
  hintedRarity: string | undefined,
  report?: UntranslatedReport,
): { rarity: string; lines: string[] } {
  const unique = resolveUniqueForPob(nameKo);
  const uniqueBase = unique ? pobUniqueBase(unique) : null;
  if (unique && uniqueBase) return { rarity: 'UNIQUE', lines: [unique, uniqueBase] };
  const rarity = hintedRarity ?? 'RARE';
  const lines = [nameKo];
  if (rarity !== 'NORMAL' && rarity !== 'MAGIC') lines.push(pobBaseName(baseType, report));
  return { rarity, lines };
}

function catalogueImplicitCount(baseType: string, modLines: string[]): number {
  const base = POE2_ITEM_BASES.find((b) => b.nameKo === baseType || b.nameEn === baseType);
  if (!base || base.implicitMods.length === 0) return 0;
  return base.implicitMods.every((line, idx) => modLines[idx] === line) ? base.implicitMods.length : 0;
}

export interface BuildTextOptions {
  names?: SocketableNames;
  /** Amulet anoint notable; invalidates cached rawText on mismatch. */
  anointName?: string | null;
  onUntranslated?: (text: string) => void;
}

function anointMatches(slot: SignedText, rawText: string, anointName: string | null | undefined): boolean {
  if (anointName === undefined || hasAllocatesField(slot)) return true;
  return findAllocatesName(rawText) === anointName;
}

export function buildPobItemText(slot: EquippedGearSlot, options: BuildTextOptions = {}): string {
  if (rawTextMatchesFields(slot, 'gear', options.names) && anointMatches(slot, slot.rawText!, options.anointName)) return slot.rawText!;

  const report = options.onUntranslated;
  const hints = hintsFrom(slot);
  const head = pobItemHead(slot.nameKo, slot.baseType, hints?.rarity ?? slot.rarity?.toUpperCase(), report);
  const out: string[] = [`Rarity: ${head.rarity}`, ...head.lines];
  if (slot.itemLevel > 0) out.push(`Item Level: ${slot.itemLevel}`);
  if (hints?.quality !== undefined) out.push(`Quality: ${hints.quality}`);
  const sockets = Math.max(0, Math.min(6, Math.floor(slot.maxSockets)));
  if (sockets > 0) {
    out.push(`Sockets: ${Array.from({ length: sockets }, () => 'S').join(' ')}`);
    for (let n = 0; n < sockets; n++) {
      const id = slot.socketedIds[n];
      const runeName = id ? (options.names?.idToName.get(id) ?? titleFromId(id)) : 'None';
      out.push(`Rune: ${runeName}`);
    }
  }
  const numbers: Array<[string, number | undefined, string?]> = [
    ['Armour', slot.armour],
    ['Evasion', slot.evasion],
    ['Energy Shield', slot.energyShield],
    ['Runic Ward', slot.runicWard],
  ];
  for (const [label, value] of numbers) if (value) out.push(`${label}: ${value}`);
  if (slot.physMin && slot.physMax) out.push(`Physical Damage: ${slot.physMin}-${slot.physMax}`);
  if (slot.eleMin && slot.eleMax) out.push(`Elemental Damage: ${slot.eleMin}-${slot.eleMax}`);
  if (slot.attacksPerSec) out.push(`Attacks per Second: ${slot.attacksPerSec}`);
  if (slot.weaponCritPct) out.push(`Critical Hit Chance: ${slot.weaponCritPct}%`);

  let implicitCount = hints?.implicitCount ?? catalogueImplicitCount(slot.baseType, slot.modLines);
  const translated = pobModLines(slot.modLines, report);
  const withGranted = ensureGrantedSkillImplicitLines(translated, slot.itemLevel);
  const synthesizedCount = withGranted.length - translated.length;
  implicitCount += synthesizedCount;

  // Keep any `Grants Skill:` lines inside PoB2's Implicits block so ModParser.lua registers them cleanly,
  // and mark bare Bloodmarked trigger lines as `{fractured}`.
  const implicitBucket: string[] = [];
  const explicitBucket: string[] = [];
  withGranted.forEach((rawLine, idx) => {
    const isInImplicitRange = idx < implicitCount;
    const isGrant = isGrantsSkillLine(rawLine);
    const isFractured = /^\{[^}]*fractured/i.test(rawLine) || /\(fractured\)\s*$/i.test(rawLine);
    if (isInImplicitRange || (isGrant && !isFractured)) {
      implicitBucket.push(rawLine);
    } else {
      const line = !isFractured && findBloodforgedTriggerByModLine(rawLine)
        ? `{fractured}${rawLine}`
        : rawLine;
      explicitBucket.push(line);
    }
  });
  implicitCount = implicitBucket.length;
  const modLines = [...implicitBucket, ...explicitBucket];
  if (options.anointName) {
    const anoint = `{enchant}Allocates ${options.anointName}`;
    if (!modLines.some((l) => l.includes(`Allocates ${options.anointName}`))) {
      modLines.splice(implicitCount, 0, anoint);
      implicitCount++;
    }
  }
  out.push(`Implicits: ${implicitCount}`);
  out.push(...modLines);
  return out.join('\n');
}

function titleFromId(id: string): string {
  return id
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function buildPobFlaskText(flask: Pob2FlaskSlot, options: Pick<BuildTextOptions, 'onUntranslated'> = {}): string {
  if (rawTextMatchesFields(flask, 'flask')) return flask.rawText!;
  const hints = hintsFrom(flask);
  const out = [`Rarity: ${hints?.rarity ?? 'RARE'}`, flask.nameKo, pobBaseName(flask.baseType, options.onUntranslated)];
  if (hints?.quality !== undefined) out.push(`Quality: ${hints.quality}`);
  out.push(`Implicits: ${hints?.implicitCount ?? 0}`, ...pobModLines(flask.modLines, options.onUntranslated));
  return out.join('\n');
}

export function buildPobCharmText(charm: Pob2CharmSlot, options: Pick<BuildTextOptions, 'onUntranslated'> = {}): string {
  if (rawTextMatchesFields(charm, 'charm')) return charm.rawText!;
  const hints = hintsFrom(charm);
  const out = [`Rarity: ${hints?.rarity ?? 'RARE'}`, charm.nameKo, pobBaseName(charm.baseType, options.onUntranslated)];
  if (hints?.quality !== undefined) out.push(`Quality: ${hints.quality}`);
  out.push(`Implicits: ${hints?.implicitCount ?? 0}`, ...pobModLines(charm.modLines, options.onUntranslated));
  return out.join('\n');
}

export function isEmptyGearSlot(slot: EquippedGearSlot): boolean {
  const base = slot.baseType.trim();
  return base === '' || base === '보조 장비 없음' || base === '무기 없음' || base.startsWith('빈 슬롯');
}

export function emptyGearSlot(slotId: GearSlotId, runeSlotKeys: string[]): EquippedGearSlot {
  return {
    slotId,
    slotKo: GEAR_SLOT_LABELS_KO[slotId],
    runeSlotKeys,
    nameKo: '비움',
    baseType: slotId === 'offhand' ? '보조 장비 없음' : '',
    itemLevel: 1,
    maxSockets: 0,
    socketedIds: [],
    modLines: [],
  };
}
