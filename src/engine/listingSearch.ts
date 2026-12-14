import { budgetUnits, priceFromUnits, priceUnits } from './shopPrice';
import { equipActiveSlot } from './activeGear';
import { loadCraftDb, type LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { CraftDb } from '../types/craftDb';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import { parsePoe2ItemText } from './itemParser';
import { itemCopyForParsing } from './itemCopyText';
import { weaponDamageLabel } from './weaponDamageProperties';
import { hasHangul, resolveUniqueForPob, translateBaseTypeToPob, translateModLineToPob } from './pobKoToEn';
import { calculatePob2Build, resolveEffectiveGear } from './pob2Engine';
import { gearSlotFromPobItemText, isEmptyGearSlot, parsePobItemText, socketableNames } from './pobItemText';

export interface ListingCandidate {
  id: string;
  league: string;
  slotId: GearSlotId;
  rawText: string;
  priceEx: number;
  /** Original asking price when quoted in Divine Orbs. Older snapshots only recorded Ex. */
  priceDivine?: number;
  observedAt: string;
}

export interface ListingSearchOptions {
  budgetEx: number;
  objective: 'dps' | 'ehp' | 'balanced';
  minEleResPct?: number;
  /** Optional chaos resistance floor, enforced by the precise PoB2 verifier. */
  minChaosResPct?: number;
  /** Require an authoritative post-reservation spirit value from PoB2. */
  requireSpiritNonNegative?: boolean;
}

export interface ListingMetrics {
  dps: number;
  ehp: number;
  eleResPct: number;
}

export interface ListingBuild {
  picks: Array<{ listingId: string; slotId: GearSlotId }>;
  costEx: number;
  metrics: ListingMetrics;
  warnings?: string[];
}

export interface ListingSearchResult {
  evaluated: number;
  complete: boolean;
  baseline: ListingMetrics;
  top: ListingBuild[];
  /** Affordable candidates for external PoB verification; may include fast-floor near misses. */
  precisionShortlist: ListingBuild[];
}

export interface PreparedListingQuotes {
  listings: ListingCandidate[];
  excluded: Array<{ id: string; reason: string }>;
}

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
const VALID_SLOTS = new Set<GearSlotId>(GEAR_SLOTS);
const MAX_LISTINGS = 5_000;
const MAX_ITEM_TEXT_LENGTH = 100_000;
const MAX_COMBINATIONS = 12_000;
const TOP_LIMIT = 20;
const PRECISION_LIMIT = 6;
const YIELD_AFTER_MS = 12;

interface PreparedListing {
  candidate: ListingCandidate;
  targetSlot: GearSlotId;
  item: EquippedGearSlot;
  equipText: string;
  anointNodeId?: string | null;
  hand?: HandKind;
}

function fail(message: string): never {
  throw new Error(`매물 검색 입력 오류: ${message}`);
}

function isRing(slotId: GearSlotId): boolean {
  return slotId === 'ring_1' || slotId === 'ring_2';
}

function slotAcceptsCategory(slotId: GearSlotId, category: string, rawText: string): boolean {
  if (isRing(slotId)) return category === 'ring';
  if (slotId === 'body_armour') return category === 'body_armour';
  if (slotId === 'helmet') return category === 'helmet';
  if (slotId === 'gloves') return category === 'gloves';
  if (slotId === 'boots') return category === 'boots';
  if (slotId === 'belt') return category === 'belt';
  if (slotId === 'amulet') return category === 'amulet';
  if (slotId === 'weapon') {
    return ['bow', 'crossbow', 'claw', 'axe', 'sword', 'flail', 'talisman', 'trap', 'staff', 'quarterstaff',
      'spear', 'wand', 'sceptre', 'mace', 'dagger'].includes(
      category,
    );
  }
  if (slotId === 'offhand') {
    if (['shield', 'focus', 'quiver'].includes(category)) return true;
    const oneHandWeapon = ['wand', 'sceptre', 'mace', 'dagger', 'claw', 'flail'].includes(category)
      || (['axe', 'sword'].includes(category) && /one[ -]?hand(?:ed)?|한손/i.test(rawText));
    return (
      oneHandWeapon &&
      !/two[ -]?hand(?:ed)?|양손/i.test(rawText) &&
      /\b(?:wand|sceptre|dagger|claw|flail|one hand|mace)\b|마법봉|셉터|단검|클로|도리깨|한손|철퇴/i.test(rawText)
    );
  }
  return false;
}

function listingCategory(parsedCategory: string, rawText: string): string {
  if (parsedCategory !== 'unknown') return parsedCategory;
  const itemClass = rawText.match(/^(?:Item Class|아이템 종류)\s*:\s*(.+)$/im)?.[1]?.trim() ?? '';
  const classes: ReadonlyArray<readonly [RegExp, string]> = [
    [/^body armours?$/i, 'body_armour'],
    [/^helmets?$/i, 'helmet'],
    [/^gloves$/i, 'gloves'],
    [/^(?:boots|shoes|greaves|sandals|sabatons)$/i, 'boots'],
    [/^belts?$/i, 'belt'],
    [/^amulets?$/i, 'amulet'],
    [/^rings?$/i, 'ring'],
    [/^(?:shields?|bucklers?)$/i, 'shield'],
    [/^(?:focus|foci)$/i, 'focus'],
    [/^quivers?$/i, 'quiver'],
    [/^crossbows?$/i, 'crossbow'],
    [/^bows?$/i, 'bow'],
    [/^claws?$/i, 'claw'],
    [/^(?:one|two)[ -]?hand(?:ed)? axes?$/i, 'axe'],
    [/^(?:one|two)[ -]?hand(?:ed)? swords?$/i, 'sword'],
    [/^flails?$/i, 'flail'],
    [/^talismans?$/i, 'talisman'],
    [/^trap tools?$/i, 'trap'],
    [/^quarterstaves?$/i, 'quarterstaff'],
    [/^(?:staff|staves)$/i, 'staff'],
    [/^spears?$/i, 'spear'],
    [/^wands?$/i, 'wand'],
    [/^sceptres?$/i, 'sceptre'],
    [/^maces?$/i, 'mace'],
    [/^daggers?$/i, 'dagger'],
  ];
  return classes.find(([pattern]) => pattern.test(itemClass))?.[1] ?? 'unknown';
}

/** Validates an untrusted offline listing before it reaches the combination search. */
export function validateListing(candidate: ListingCandidate): void {
  if (!candidate || typeof candidate !== 'object') fail('매물 정보가 객체가 아닙니다.');
  if (typeof candidate.id !== 'string' || candidate.id.trim() === '') fail('매물 ID가 비어 있습니다.');
  if (typeof candidate.league !== 'string' || candidate.league.trim() === '') {
    fail(`매물(${candidate.id})의 리그가 비어 있습니다.`);
  }
  if (!VALID_SLOTS.has(candidate.slotId)) fail(`매물(${candidate.id})의 장비 슬롯이 올바르지 않습니다.`);
  if (candidate.priceDivine !== undefined && (!Number.isFinite(candidate.priceDivine) || candidate.priceDivine <= 0)) {
    fail('Divine 호가는 0보다 큰 유한한 값이어야 합니다.');
  }
  if (!Number.isFinite(candidate.priceEx) || candidate.priceEx < 0) {
    fail(`매물(${candidate.id})의 가격은 0 이상의 유한한 Ex 값이어야 합니다.`);
  }
  if (typeof candidate.observedAt !== 'string' || !Number.isFinite(Date.parse(candidate.observedAt))) {
    fail(`매물(${candidate.id})의 관측 시각이 올바르지 않습니다.`);
  }
  if (typeof candidate.rawText !== 'string' || candidate.rawText.trim() === '') {
    fail(`매물(${candidate.id})의 아이템 원문이 비어 있습니다.`);
  }
  if (candidate.rawText.length > MAX_ITEM_TEXT_LENGTH) {
    fail(`매물(${candidate.id})의 아이템 원문이 너무 깁니다.`);
  }
  if (!/^(?:Rarity|아이템 희귀도)\s*:\s*(?:Rare|Unique|희귀|고유)\s*$/im.test(candidate.rawText)) {
    fail(`매물(${candidate.id})은 희귀 또는 고유 아이템 원문이어야 합니다.`);
  }
  if (!/^(?:Item Class|아이템 종류)[ \t]*:[ \t]*\S.*$/im.test(candidate.rawText)) {
    fail(`매물(${candidate.id})의 아이템 종류를 확인할 수 없습니다.`);
  }

  const header = candidate.rawText.trim().split(/\r?\n/).map(line => line.trim());
  const rarityLine = header.findIndex(line => /^(?:Rarity|아이템 희귀도)\s*:/i.test(line));
  const names = header.slice(rarityLine + 1, rarityLine + 3);
  if (names.length !== 2 || names.some(name => !name || name.includes(':') || /^-+$/.test(name))
    || header.some(line => /^(?:Unidentified|미확인)$/i.test(line))) {
    fail('식별된 아이템의 이름과 베이스가 포함된 원문을 입력해 주세요.');
  }

  const parsed = parsePoe2ItemText(candidate.rawText);
  if (!parsed || (parsed.rarity !== 'Rare' && parsed.rarity !== 'Unique')) {
    fail(`매물(${candidate.id})의 희귀도를 해석할 수 없습니다.`);
  }
  const category = listingCategory(parsed.category, candidate.rawText);
  if (category === 'unknown') fail(`매물(${candidate.id})의 장비 종류를 해석할 수 없습니다.`);
  if (!slotAcceptsCategory(candidate.slotId, category, candidate.rawText)) {
    fail(`매물(${candidate.id})의 아이템 종류는 ${candidate.slotId} 슬롯과 호환되지 않습니다.`);
  }
}

const ITEM_CLASS_EN: Readonly<Record<string, string>> = {
  bow: 'Bows',
  crossbow: 'Crossbows',
  staff: 'Staves',
  quarterstaff: 'Quarterstaves',
  spear: 'Spears',
  wand: 'Wands',
  sceptre: 'Sceptres',
  mace: 'Maces',
  dagger: 'Daggers',
  claw: 'Claws',
  axe: 'Axes',
  sword: 'Swords',
  flail: 'Flails',
  talisman: 'Talismans',
  trap: 'Trap Tools',
  shield: 'Shields',
  focus: 'Foci',
  quiver: 'Quivers',
  helmet: 'Helmets',
  body_armour: 'Body Armours',
  gloves: 'Gloves',
  boots: 'Boots',
  amulet: 'Amulets',
  ring: 'Rings',
  belt: 'Belts',
};

const KO_STAT_LABELS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^아이템 레벨\s*:\s*(.+)$/i, 'Item Level'],
  [/^퀄리티\s*:\s*(.+)$/i, 'Quality'],
  [/^홈\s*:\s*(.+)$/i, 'Sockets'],
  [/^카오스 피해\s*:\s*(.+)$/i, 'Chaos Damage'],
  [/^초당 공격 횟수\s*:\s*(.+)$/i, 'Attacks per Second'],
  [/^치명타 명중 확률\s*:\s*(.+)$/i, 'Critical Hit Chance'],
  [/^방어도\s*:\s*(.+)$/i, 'Armour'],
  [/^회피(?: 등급)?\s*:\s*(.+)$/i, 'Evasion Rating'],
  [/^에너지 보호막\s*:\s*(.+)$/i, 'Energy Shield'],
  [/^룬 수호\s*:\s*(.+)$/i, 'Runic Ward'],
  [/^정신력\s*:\s*(.+)$/i, 'Spirit'],
];

interface CraftStatTranslation {
  pattern: RegExp;
  textEn: string;
}

interface ListingCraftIndex {
  baseByKo: ReadonlyMap<string, { nameEn: string; slot: string; tags: readonly string[] }>;
  baseByEn: ReadonlyMap<string, { slot: string; tags: readonly string[] }>;
  uniqueByKo: ReadonlyMap<string, string>;
  stats: readonly CraftStatTranslation[];
}

function translationKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CRAFT_NUMBER_PATTERN = '([+-]?\\d[\\d,]*(?:\\.\\d+)?(?:\\s*[~-]\\s*[+-]?\\d[\\d,]*(?:\\.\\d+)?)?)';

function craftStatPattern(template: string): RegExp {
  const source = template
    .split('#')
    .map((part) => escapeRegExp(part).replace(/\s+/g, '\\s*'))
    .join(CRAFT_NUMBER_PATTERN);
  return new RegExp(`^\\s*${source}\\s*$`, 'i');
}

function createListingCraftIndex(db: CraftDb): ListingCraftIndex {
  const baseByKo = new Map<string, { nameEn: string; slot: string; tags: readonly string[] }>();
  const baseByEn = new Map<string, { slot: string; tags: readonly string[] }>();
  for (const base of db.bases) {
    baseByEn.set(translationKey(base.nameEn).toLowerCase(), { slot: base.slot, tags: base.tags });
    if (base.nameKo) {
      baseByKo.set(translationKey(base.nameKo), { nameEn: base.nameEn, slot: base.slot, tags: base.tags });
    }
  }
  const uniqueByKo = new Map<string, string>();
  for (const unique of db.uniques) {
    if (unique.nameKo) uniqueByKo.set(translationKey(unique.nameKo), unique.nameEn);
  }

  const stats: CraftStatTranslation[] = [];
  const seenTemplates = new Set<string>();
  const modSources = [...db.mods, ...(db.specialMods ?? []), ...db.essenceOnlyMods];
  for (const mod of modSources) {
    for (const stat of mod.stats) {
      if (!stat.textKo || !stat.textEn) continue;
      const key = `${stat.textKo}\u0000${stat.textEn}`;
      if (seenTemplates.has(key)) continue;
      seenTemplates.add(key);
      stats.push({ pattern: craftStatPattern(stat.textKo), textEn: stat.textEn });
    }
  }
  return { baseByKo, baseByEn, uniqueByKo, stats };
}

function translateCraftStat(line: string, index: ListingCraftIndex): string | null {
  const normalized = translationKey(line);
  for (const entry of index.stats) {
    const match = normalized.match(entry.pattern);
    if (!match) continue;
    let capture = 1;
    return entry.textEn.replace(/#/g, () => (match[capture++] ?? '').replace(/,/g, '').replace(/\s*~\s*/g, '-'));
  }
  return null;
}

function canonicalItemClass(
  category: string,
  rawText: string,
  craftBase?: { slot: string; tags: readonly string[] },
): string | undefined {
  if (category === 'mace' || category === 'axe' || category === 'sword') {
    const plural = category === 'mace' ? 'Maces' : category === 'axe' ? 'Axes' : 'Swords';
    const twoHanded = /(?:item class|아이템 종류)\s*:\s*(?:two[ -]?hand(?:ed)? maces?|양손 철퇴)/i.test(rawText)
      || new RegExp(`(?:item class|아이템 종류)\\s*:\\s*(?:two[ -]?hand(?:ed)? ${plural}|양손 (?:도끼|검))`, 'i').test(rawText)
      || craftBase?.slot === 'Two Hand Mace'
      || craftBase?.tags.includes('twohand');
    if (twoHanded) return `Two Hand ${plural}`;
    const oneHanded = /(?:item class|아이템 종류)\s*:\s*(?:one[ -]?hand(?:ed)? maces?|한손 철퇴)/i.test(rawText)
      || new RegExp(`(?:item class|아이템 종류)\\s*:\\s*(?:one[ -]?hand(?:ed)? ${plural}|한손 (?:도끼|검))`, 'i').test(rawText)
      || craftBase?.slot === 'One Hand Mace'
      || craftBase?.tags.includes('onehand');
    if (oneHanded) return `One Hand ${plural}`;
  }
  return ITEM_CLASS_EN[category];
}

function koreanBaseStatLines(rawText: string): string[] {
  const result: string[] = [];
  for (const original of itemCopyForParsing(rawText).split('\n')) {
    const line = original.trim();
    const damageLabel = weaponDamageLabel(line);
    if (damageLabel) {
      const value = line.slice(line.indexOf(':') + 1).trim().replace(/[~–]/g, '-');
      if (value) result.push(`${damageLabel}: ${value}`);
      continue;
    }
    for (const [pattern, label] of KO_STAT_LABELS) {
      const match = line.match(pattern);
      if (!match) continue;
      const value = match[1].replace(/~/g, '-').replace(/초$/u, '').trim();
      result.push(`${label}: ${value}`);
      break;
    }
  }
  return result;
}

function normalizeListingEquipText(candidate: ListingCandidate, craft?: ListingCraftIndex): string {
  validateListing(candidate);
  const rawText = candidate.rawText.replace(/\r\n/g, '\n').trim();
  if (!hasHangul(rawText)) return rawText;

  const parsed = parsePoe2ItemText(rawText);
  if (!parsed) fail(`매물(${candidate.id})의 한국어 아이템 원문을 해석할 수 없습니다.`);
  const craftBase = craft?.baseByKo.get(translationKey(parsed.baseType));
  const itemClass = canonicalItemClass(listingCategory(parsed.category, rawText), rawText, craftBase);
  const baseType = craftBase?.nameEn ?? translateBaseTypeToPob(parsed.baseType);
  if (!itemClass || !baseType) {
    fail(`매물(${candidate.id})의 한국어 베이스(${parsed.baseType})는 PoB2로 정확히 변환할 수 없습니다.`);
  }

  let name: string;
  if (parsed.rarity === 'Unique') {
    const uniqueName = craft?.uniqueByKo.get(translationKey(parsed.name)) ?? resolveUniqueForPob(parsed.name);
    if (!uniqueName) fail(`매물(${candidate.id})의 한국어 고유 아이템명(${parsed.name})을 PoB2에서 찾을 수 없습니다.`);
    name = uniqueName;
  } else {
    // Rare names carry no stats. An ASCII placeholder keeps the normalized text entirely PoB-compatible.
    name = 'Offline Listed Rare';
  }

  const implicit: string[] = [];
  const explicit: string[] = [];
  for (const mod of parsed.mods) {
    const craftText = craft && hasHangul(mod.text) ? translateCraftStat(mod.text, craft) : null;
    const translated = craftText
      ? { text: craftText, translated: true }
      : hasHangul(mod.text)
        ? translateModLineToPob(mod.text)
        : { text: mod.text, translated: true };
    if (!translated.translated) {
      fail(`매물(${candidate.id})의 한국어 옵션을 PoB2로 정확히 변환할 수 없습니다: ${mod.text}`);
    }
    if (mod.kind === 'implicit') implicit.push(translated.text);
    else explicit.push(translated.text);
  }

  const lines = [
    `Item Class: ${itemClass}`,
    `Rarity: ${parsed.rarity.toUpperCase()}`,
    name,
    baseType,
    ...koreanBaseStatLines(rawText),
    `Implicits: ${implicit.length}`,
    ...implicit,
    ...explicit,
  ];
  if (parsed.corrupted) lines.push('Corrupted');
  return lines.join('\n');
}

/** Returns the exact English PoB item text used by both the fast and precise paths. */
export function listingEquipText(candidate: ListingCandidate): string {
  return normalizeListingEquipText(candidate);
}

/**
 * Canonicalizes local quotes independently. The large craft database is fetched only when the
 * lightweight dictionaries cannot translate at least one otherwise-valid Korean quote.
 */
export async function prepareListingQuotes(
  candidates: readonly ListingCandidate[],
  bundle?: LoadedPob2Bundle,
): Promise<PreparedListingQuotes> {
  const prepared = new Map<number, ListingCandidate>();
  const excluded = new Map<number, { id: string; reason: string }>();
  const needsCraftDb: Array<{ index: number; candidate: ListingCandidate }> = [];
  const seenIds = new Set<string>();

  const accept = (index: number, candidate: ListingCandidate, rawText: string) => {
    if (bundle && candidate.slotId === 'amulet') listingAnointNodeId(rawText, bundle);
    prepared.set(index, { ...candidate, rawText });
  };

  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    if (seenIds.has(candidate.id)) {
      excluded.set(index, { id: candidate.id, reason: `중복된 매물 ID입니다: ${candidate.id}` });
      continue;
    }
    seenIds.add(candidate.id);
    try {
      validateListing(candidate);
    } catch (error) {
      excluded.set(index, { id: candidate.id, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    try {
      const rawText = normalizeListingEquipText(candidate);
      accept(index, candidate, rawText);
    } catch (error) {
      if (typeof candidate.rawText === 'string' && hasHangul(candidate.rawText)) {
        needsCraftDb.push({ index, candidate });
      } else {
        excluded.set(index, { id: candidate.id, reason: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  if (needsCraftDb.length > 0) {
    let craft: ListingCraftIndex | null = null;
    let loadFailure = '';
    try {
      craft = createListingCraftIndex(await loadCraftDb());
    } catch (error) {
      loadFailure = error instanceof Error ? error.message : String(error);
    }
    for (const pending of needsCraftDb) {
      try {
        if (!craft) throw new Error(`번들 제작 데이터 로드 실패: ${loadFailure}`);
        const rawText = normalizeListingEquipText(pending.candidate, craft);
        accept(pending.index, pending.candidate, rawText);
      } catch (error) {
        excluded.set(pending.index, {
          id: pending.candidate.id,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  return {
    listings: [...prepared.entries()].sort(([a], [b]) => a - b).map(([, candidate]) => candidate),
    excluded: [...excluded.entries()].sort(([a], [b]) => a - b).map(([, failure]) => failure),
  };
}

/** Resolves a listing amulet's `Allocates` line, rejecting unknown notables instead of guessing. */
export function listingAnointNodeId(rawText: string, bundle: LoadedPob2Bundle): string | null {
  const name = parsePobItemText(rawText).allocates;
  if (!name) return null;
  const entry = Object.entries(bundle.tree.nodes).find(
    ([, node]) => !node.asc && node.kind === 'notable' && node.name === name,
  );
  if (!entry) throw new Error(`매물 목걸이의 성유 패시브를 찾을 수 없습니다: ${name}`);
  return entry[0];
}

function metricsOf(report: Pob2CalcReport): ListingMetrics {
  return {
    dps: report.effectiveDps,
    ehp: report.overallEhp,
    eleResPct: Math.min(report.fireResPct, report.coldResPct, report.lightningResPct),
  };
}

function calculateMetrics(bundle: LoadedPob2Bundle, state: Pob2BuildState): ListingMetrics {
  return metricsOf(calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state));
}

function itemIdentity(item: EquippedGearSlot, rawText?: string): { category: string; text: string; baseType: string } {
  const source = rawText ?? item.rawText;
  if (source) {
    const parsed = parsePoe2ItemText(source);
    if (parsed) {
      return {
        category: listingCategory(parsed.category, source),
        text: `${parsed.itemClass}\n${parsed.baseType}`.toLowerCase(),
        baseType: parsed.baseType,
      };
    }
  }
  // Display names are user-controlled and may contain mixed-language hand words. Only the base is identity evidence.
  return { category: 'unknown', text: item.baseType.toLowerCase(), baseType: item.baseType };
}

type HandKind = 'empty' | 'bow' | 'two-hand' | 'one-hand' | 'shield-or-focus' | 'quiver' | 'unknown';

function classifyHand(
  item: EquippedGearSlot,
  identity: ReturnType<typeof itemIdentity>,
  craft?: ListingCraftIndex,
): HandKind {
  if (isEmptyGearSlot(item)) return 'empty';
  const { category, text, baseType } = identity;
  const pinned = craft?.baseByEn.get(translationKey(baseType).toLowerCase())
    ?? craft?.baseByKo.get(translationKey(baseType));
  if (category === 'quiver' || pinned?.slot === 'Quiver' || /\bquivers?\b|화살통/.test(text)) return 'quiver';
  if (['shield', 'focus'].includes(category) || ['Shield', 'Focus'].includes(pinned?.slot ?? '')
    || /\b(?:shield|buckler|focus|foci)\b|방패|버클러|집중구/.test(text)) return 'shield-or-focus';
  if (pinned) {
    if (pinned.slot === 'Bow' || pinned.tags.includes('bow')) return 'bow';
    if (pinned.tags.includes('twohand') || pinned.tags.includes('two_hand_weapon') || pinned.slot === 'Two Hand Mace') {
      return 'two-hand';
    }
    if (pinned.tags.includes('onehand') || pinned.tags.includes('one_hand_weapon') || pinned.slot === 'Spear') {
      return 'one-hand';
    }
  }
  if (category === 'bow' || (/\bbows?\b|활/.test(text) && !/crossbow|석궁|쇠뇌/.test(text))) {
    return 'bow';
  }
  const explicitTwoHanded = /two[ -]?hand(?:ed)?|양손/.test(text)
    || item.runeSlotKeys.some((key) => /^(?:two[ -]?hand|twohand)/i.test(key.trim()));
  if (explicitTwoHanded || category === 'staff' || category === 'quarterstaff' || category === 'crossbow'
    || category === 'talisman' || category === 'trap'
    || /\bsta(?:ff|ves)\b|quartersta(?:ff|ves)|crossbows?|지팡이|육척봉|쿼터스태프|석궁|쇠뇌/.test(text)) {
    return 'two-hand';
  }
  if (/one[ -]?hand(?:ed)?|한손/.test(text)) return 'one-hand';
  if (category === 'mace' || /\b(?:mace|maul|greatclub|greathammer)\b|철퇴|대형 망치|대곤봉/.test(text)) {
    return 'unknown';
  }
  if (['spear', 'wand', 'sceptre', 'dagger', 'claw', 'flail'].includes(category)
    || /\b(?:spears?|wands?|sceptres?|daggers?|claws?|flails?)\b|창|마법봉|셉터|단검|클로|도리깨/.test(text)) {
    return 'one-hand';
  }
  return 'unknown';
}

function impossibleWeaponPair(weapon: HandKind, offhand: HandKind): boolean {
  if (offhand === 'empty') return false;
  if (weapon === 'bow') return offhand !== 'quiver';
  if (weapon === 'empty') return offhand !== 'shield-or-focus';
  return weapon !== 'one-hand' || (offhand !== 'shield-or-focus' && offhand !== 'one-hand');
}

function stateWithPicks(
  base: Pob2BuildState,
  picks: readonly PreparedListing[],
): Pob2BuildState {
  let state = base;
  for (const pick of picks) state = equipActiveSlot(state, pick.targetSlot, pick.item);
  const amuletPick = picks.find((pick) => pick.targetSlot === 'amulet');
  const anointedNodeId = amuletPick ? (amuletPick.anointNodeId ?? null) : base.anointedNodeId;
  return { ...state, anointedNodeId };
}

function abortError(): Error {
  const error = new Error('매물 조합 탐색이 취소되었습니다.');
  error.name = 'AbortError';
  return error;
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

function yieldToHost(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function score(build: ListingBuild, objective: ListingSearchOptions['objective'], baseline: ListingMetrics): number {
  if (objective === 'dps') return build.metrics.dps;
  if (objective === 'ehp') return build.metrics.ehp;
  const dpsBase = Math.max(1, Math.abs(baseline.dps));
  const ehpBase = Math.max(1, Math.abs(baseline.ehp));
  return build.metrics.dps / dpsBase + build.metrics.ehp / ehpBase;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Storage timestamps and generated IDs must not choose among different items.
function compareQuotes(a: ListingCandidate, b: ListingCandidate): number {
  return a.priceEx - b.priceEx || compareText(a.league, b.league) ||
    compareText(a.rawText, b.rawText) || compareText(a.slotId, b.slotId) ||
    (a.priceDivine ?? 0) - (b.priceDivine ?? 0) || compareText(a.id, b.id);
}

function compareBuilds(
  a: ListingBuild,
  b: ListingBuild,
  objective: ListingSearchOptions['objective'],
  baseline: ListingMetrics,
  ranks: ReadonlyMap<string, number>,
): number {
  const scoreDiff = score(b, objective, baseline) - score(a, objective, baseline);
  if (scoreDiff !== 0) return scoreDiff;
  const secondary = objective === 'ehp' ? b.metrics.dps - a.metrics.dps : b.metrics.ehp - a.metrics.ehp;
  if (secondary !== 0) return secondary;
  const resDiff = b.metrics.eleResPct - a.metrics.eleResPct;
  if (resDiff !== 0) return resDiff;
  const priceDiff = a.costEx - b.costEx;
  if (priceDiff !== 0) return priceDiff;
  for (let i = 0; i < Math.min(a.picks.length, b.picks.length); i++) {
    const left = a.picks[i], right = b.picks[i];
    const diff = compareText(left.slotId, right.slotId) || ranks.get(left.listingId)! - ranks.get(right.listingId)!;
    if (diff) return diff;
  }
  return a.picks.length - b.picks.length;
}

function compareNearMisses(
  a: ListingBuild,
  b: ListingBuild,
  options: ListingSearchOptions,
  baseline: ListingMetrics,
  ranks: ReadonlyMap<string, number>,
): number {
  const floor = options.minEleResPct;
  if (floor !== undefined) {
    const shortfallDiff = Math.max(0, floor - a.metrics.eleResPct) - Math.max(0, floor - b.metrics.eleResPct);
    if (shortfallDiff !== 0) return shortfallDiff;
  }
  return compareBuilds(a, b, options.objective, baseline, ranks);
}

function validateOptions(options: ListingSearchOptions): void {
  if (!options || typeof options !== 'object') fail('검색 옵션이 없습니다.');
  if (!Number.isFinite(options.budgetEx) || options.budgetEx < 0) fail('예산은 0 이상의 유한한 Ex 값이어야 합니다.');
  if (!['dps', 'ehp', 'balanced'].includes(options.objective)) fail('검색 목표가 올바르지 않습니다.');
  if (options.minEleResPct !== undefined && !Number.isFinite(options.minEleResPct)) {
    fail('최소 원소 저항은 유한한 값이어야 합니다.');
  }
  if (options.minChaosResPct !== undefined && !Number.isFinite(options.minChaosResPct)) {
    fail('최소 카오스 저항은 유한한 값이어야 합니다.');
  }
}

function productOfChoices(choices: ReadonlyArray<ReadonlyArray<unknown>>): bigint {
  return choices.reduce((product, group) => product * BigInt(group.length), 1n);
}

function singleChoiceIndex(choices: ReadonlyArray<ReadonlyArray<unknown>>, groupIndex: number, choiceIndex: number): bigint {
  let multiplier = 1n;
  for (let i = 0; i < groupIndex; i++) multiplier *= BigInt(choices[i].length);
  return BigInt(choiceIndex) * multiplier;
}

function sampleIndexes(choices: ReadonlyArray<ReadonlyArray<unknown>>): bigint[] {
  const total = productOfChoices(choices);
  // Baseline and every single-slot substitution are always represented before broad product sampling.
  const indexes: bigint[] = [0n];
  const seen = new Set<bigint>(indexes);
  for (let groupIndex = 0; groupIndex < choices.length; groupIndex++) {
    for (let choiceIndex = 1; choiceIndex < choices[groupIndex].length; choiceIndex++) {
      const index = singleChoiceIndex(choices, groupIndex, choiceIndex);
      if (!seen.has(index)) {
        seen.add(index);
        indexes.push(index);
      }
    }
  }

  const remaining = MAX_COMBINATIONS - indexes.length;
  if (remaining > 0) {
    // Midpoints of equal-width strata cover the whole mixed-radix product deterministically.
    const denominator = BigInt(remaining * 2);
    for (let sample = 0; sample < remaining; sample++) {
      let index = (BigInt(sample * 2 + 1) * total) / denominator;
      while (seen.has(index)) index = (index + 1n) % total;
      seen.add(index);
      indexes.push(index);
    }
  }
  return indexes;
}

interface EligibleBuild {
  selected: PreparedListing[];
  costEx: number;
}

/**
 * Stop counting at the first legal build beyond the evaluation budget.
 * The same traversal can follow one mixed-radix index for broad sampling.
 * Null checkpoints let even a long run of rejected pairs yield to the UI.
 */
async function planEligibleBuilds(
  choices: Array<Array<PreparedListing | null>>, budgetEx: number,
  currentWeapon: HandKind, currentOffhand: HandKind, signal?: AbortSignal,
) {
  const factors: bigint[] = [];
  let factor = 1n;
  for (const group of choices) {
    factors.push(factor);
    factor *= BigInt(group.length);
  }
  const handSlots = choices.filter(group => ['weapon', 'offhand'].includes(group[1]!.targetSlot)).length;
  const budget = budgetUnits(budgetEx);
  const prices = choices.map(group => group.map(row => row ? priceUnits(row.candidate.priceEx) : 0n));
  let steps = 0;
  let lastYield = performance.now();
  function* visit(
    selected: PreparedListing[], depth: number, cost: bigint, index: bigint, target?: bigint,
  ): Generator<[bigint, EligibleBuild] | null> {
    if (depth === handSlots && selected.length) {
      const weapon = selected.find(row => row.targetSlot === 'weapon');
      const offhand = selected.find(row => row.targetSlot === 'offhand');
      if (impossibleWeaponPair(weapon?.hand ?? currentWeapon, offhand?.hand ?? currentOffhand)) return;
    }
    if (depth === choices.length) {
      yield [index, { selected: selected.slice(), costEx: priceFromUnits(cost) }];
      return;
    }
    const group = choices[depth];
    const start = target === undefined ? 0 : Number(target / factors[depth] % BigInt(group.length));
    const end = target === undefined ? group.length : start + 1;
    for (let i = start; i < end; i++) {
      if (++steps % 512 === 0 && performance.now() - lastYield >= YIELD_AFTER_MS) yield null;
      const next = cost + prices[depth][i];
      if (next > budget) break; // Prices increase within each slot.
      const row = group[i];
      if (row) {
        if (selected.length && row.candidate.league !== selected[0].candidate.league) continue;
        if (row.targetSlot === 'ring_2' && selected.some(p => p.candidate.id === row.candidate.id)) continue;
        selected.push(row);
      }
      yield* visit(selected, depth + 1, next, index + factors[depth] * BigInt(i), target);
      if (row) selected.pop();
    }
  }

  const feasible = new Map<bigint, EligibleBuild>();
  async function checkpoint() {
    await yieldToHost();
    assertNotAborted(signal);
    lastYield = performance.now();
  }
  for (const entry of visit([], 0, 0n, 0n)) {
    if (!entry) await checkpoint();
    else if (feasible.size < MAX_COMBINATIONS) feasible.set(...entry);
    else {
      // Retain the baseline and all legal singles, then stratify over the
      // canonical product. Refill rejected samples from known feasible builds.
      const sample = new Map<bigint, EligibleBuild>();
      for (const target of sampleIndexes(choices)) {
        for (const sampled of visit([], 0, 0n, 0n, target)) {
          if (sampled === null) await checkpoint();
          else sample.set(...sampled);
        }
      }
      for (const [key, value] of feasible) {
        if (sample.size === MAX_COMBINATIONS) break;
        sample.set(key, value);
      }
      return { builds: sample.values(), complete: false };
    }
  }
  return { builds: feasible.values(), complete: true };
}

/**
 * Searches offline listings without network or game interaction. Small spaces are exhaustive;
 * large spaces stop at a deterministic work cap and return `complete: false`.
 */
export async function searchListings(
  bundle: LoadedPob2Bundle,
  base: Pob2BuildState,
  listings: ListingCandidate[],
  options: ListingSearchOptions,
  signal?: AbortSignal,
): Promise<ListingSearchResult> {
  assertNotAborted(signal);
  validateOptions(options);
  if (!Array.isArray(listings)) fail('매물 목록이 배열이 아닙니다.');
  if (listings.length > MAX_LISTINGS) fail(`한 번에 검색할 수 있는 매물은 ${MAX_LISTINGS.toLocaleString()}개까지입니다.`);

  const seenIds = new Set<string>();
  for (const listing of listings) {
    validateListing(listing);
    if (seenIds.has(listing.id)) fail(`중복된 매물 ID가 있습니다: ${listing.id}`);
    seenIds.add(listing.id);
  }

  const baseline = calculateMetrics(bundle, base);
  const names = socketableNames(bundle.socketables);
  const bySlot = new Map<GearSlotId, PreparedListing[]>();
  const addPrepared = (candidate: ListingCandidate, targetSlot: GearSlotId, equipText: string) => {
    const item = gearSlotFromPobItemText(targetSlot, equipText, names);
    const prepared: PreparedListing = {
      candidate,
      targetSlot,
      item,
      equipText,
      ...(targetSlot === 'amulet' ? { anointNodeId: listingAnointNodeId(equipText, bundle) } : {}),
    };
    const group = bySlot.get(targetSlot) ?? [];
    group.push(prepared);
    bySlot.set(targetSlot, group);
  };

  const ordered = [...listings].sort(compareQuotes);
  const ranks = new Map(ordered.map((row, i) => [row.id, i]));
  for (const candidate of ordered) {
    const equipText = listingEquipText(candidate);
    if (isRing(candidate.slotId)) {
      addPrepared(candidate, 'ring_1', equipText);
      addPrepared(candidate, 'ring_2', equipText);
    } else {
      addPrepared(candidate, candidate.slotId, equipText);
    }
  }

  const slots = GEAR_SLOTS.filter((slotId) => bySlot.has(slotId));
  const choices = slots.map((slotId) => [null, ...(bySlot.get(slotId) ?? [])] as Array<PreparedListing | null>);

  const top: ListingBuild[] = [];
  const precisionNearMisses: ListingBuild[] = [];
  const effectiveBaseGear = resolveEffectiveGear(base);
  let currentWeaponHand: HandKind = 'unknown';
  let currentOffhand: HandKind = 'unknown';
  if (bySlot.has('weapon') || bySlot.has('offhand')) {
    const handChoices: Array<{
      item: EquippedGearSlot;
      identity: ReturnType<typeof itemIdentity>;
      prepared?: PreparedListing;
    }> = [
      { item: effectiveBaseGear.weapon, identity: itemIdentity(effectiveBaseGear.weapon) },
      { item: effectiveBaseGear.offhand, identity: itemIdentity(effectiveBaseGear.offhand) },
      ...[...(bySlot.get('weapon') ?? []), ...(bySlot.get('offhand') ?? [])].map(prepared => ({
        item: prepared.item,
        identity: itemIdentity(prepared.item, prepared.equipText),
        prepared,
      })),
    ];
    let pairCraft: ListingCraftIndex | undefined;
    if (handChoices.some(({ item, identity }) => classifyHand(item, identity) === 'unknown')) {
      try {
        pairCraft = createListingCraftIndex(await loadCraftDb());
      } catch {
        // Unknown bases stay conservatively hand-incompatible if the packaged lookup is unavailable.
      }
    }
    assertNotAborted(signal);
    const classified = handChoices.map(({ item, identity, prepared }) => {
      const hand = classifyHand(item, identity, pairCraft);
      if (prepared) prepared.hand = hand;
      return hand;
    });
    [currentWeaponHand, currentOffhand] = classified;
  }
  let evaluated = 0;
  let lastYield = performance.now();

  const plan = await planEligibleBuilds(choices, options.budgetEx, currentWeaponHand, currentOffhand, signal);
  for (const { selected, costEx } of plan.builds) {
    assertNotAborted(signal);
    const metrics = selected.length === 0 ? baseline : calculateMetrics(bundle, stateWithPicks(base, selected));
    evaluated++;
    const build: ListingBuild = {
      picks: selected.map((pick) => ({ listingId: pick.candidate.id, slotId: pick.targetSlot })),
      costEx,
      metrics,
    };
    if (options.minEleResPct === undefined || metrics.eleResPct >= options.minEleResPct) {
      top.push(build);
      top.sort((a, b) => compareBuilds(a, b, options.objective, baseline, ranks));
      if (top.length > TOP_LIMIT) top.length = TOP_LIMIT;
    } else {
      precisionNearMisses.push(build);
      precisionNearMisses.sort((a, b) => compareNearMisses(a, b, options, baseline, ranks));
      if (precisionNearMisses.length > PRECISION_LIMIT) precisionNearMisses.length = PRECISION_LIMIT;
    }

    if (performance.now() - lastYield >= YIELD_AFTER_MS) {
      await yieldToHost();
      assertNotAborted(signal);
      lastYield = performance.now();
    }
  }

  const precisionShortlist = [...top.slice(0, PRECISION_LIMIT), ...precisionNearMisses].slice(0, PRECISION_LIMIT);
  return { evaluated, complete: plan.complete, baseline, top, precisionShortlist };
}
