/**
 * Pure, deterministic side-by-side item comparison and affix tier evaluation engine.
 *
 * Powers the reworked Price Comparison & Crafting Guide overlay (`내 아이템` vs `검색된 매물`),
 * horizontal Prefix/Suffix mod alignment (`P1`..`S5` badges), multi-currency display formatting,
 * and honest tier-density analysis (no fabricated market claims, no network, no clipboard).
 */

import type { CraftDb } from '../types/craftDb';
import type { ItemCategory, MarketRatesPayload } from '../types/poe2';
import type { TradeStatDictionaryEntry } from '../services/tradeStatDictionary';
import {
  inspectCraftGuideItem,
  type IlvlCutoffReport,
  type InspectedCraftItem,
  type InspectedModEntry,
} from './craftGuideEngine';
import { itemCopyForParsing } from './itemCopyText';
import { parsePoe2ItemText } from './itemParser';
import type { Trade2FetchedListing } from './trade2ItemToPob';
import { resolveCurrencyRateEx } from './trade2ItemToPob';
import type { TradeItemQueryDraft, TradeModKind } from './tradeQueryBuilder';

export type ComparisonModSide = 'Prefix' | 'Suffix' | 'Special';

export interface ComparisonModRow {
  id: string;
  rawLine: string;
  text: string;
  side: ComparisonModSide;
  tier: number | null;
  tierBadge: string | null;
  kind: TradeModKind | 'crafted';
  alignKey: string;
  primaryValue: number | null;
  rollPercent: number | null;
  isTrueT1: boolean;
  isFractured: boolean;
  isDesecrated: boolean;
  isCrafted: boolean;
  isRune: boolean;
  draftModId: string | null;
  statId: string | null;
}

export interface ComparisonItemProperties {
  quality: number | null;
  armour: number | null;
  evasion: number | null;
  energyShield: number | null;
  blockChance: number | null;
  physDps: number | null;
  eleDps: number | null;
  totalDps: number | null;
  aps: number | null;
  critChance: number | null;
  sockets: number | null;
  reqLevel: number | null;
  ilvl: number | null;
}

export interface ComparisonItemView {
  name: string;
  baseType: string;
  rarity: 'Normal' | 'Magic' | 'Rare' | 'Unique' | 'Currency' | 'Unknown';
  category: ItemCategory;
  corrupted: boolean;
  hasFractured: boolean;
  hasDesecrated: boolean;
  hasCrafted: boolean;
  properties: ComparisonItemProperties;
  implicits: string[];
  mods: ComparisonModRow[];
  rawText: string;
}

export interface AlignedPropertyRow {
  key: string;
  labelKo: string;
  leftText: string | null;
  rightText: string | null;
  leftNum: number | null;
  rightNum: number | null;
  delta: number | null;
}

export interface AlignedImplicitRow {
  key: string;
  leftText: string | null;
  rightText: string | null;
  highlighted: boolean;
  draftModId: string | null;
}

export interface AlignedModRow {
  key: string;
  side: ComparisonModSide;
  left: ComparisonModRow | null;
  right: ComparisonModRow | null;
  highlighted: boolean;
  draftModId: string | null;
  filterEnabled: boolean;
  filterMinValue: number | null;
}

export interface AlignedComparisonResult {
  properties: AlignedPropertyRow[];
  implicits: AlignedImplicitRow[];
  mods: AlignedModRow[];
}

export interface AffixKeyHighlight {
  id: string;
  labelKo: string;
  tierBadge: string | null;
  weightPct: number;
}

export interface ItemAffixEvaluation {
  /** Deterministic 0-100 quality index computed strictly from parsed mod tiers & rolls. */
  score: number;
  stars: 1 | 2 | 3;
  /** Position along the bell-curve visualization (0.08..0.96). */
  curvePosition: number;
  percentileTextKo: string;
  gradeLabelKo: string;
  gradeTone: 'gold' | 'jade' | 'steel' | 'muted';
  keyMods: AffixKeyHighlight[];
  extraKeyModCount: number;
  t1Count: number;
  t2Count: number;
  avgRollPct: number | null;
  breakdownLinesKo: string[];
}

export interface ListingDisplayMetrics {
  ilvl: number;
  quality: number | null;
  primaryStatLabel: 'EV' | 'AR' | 'ES' | 'DPS' | '—';
  primaryStatValue: number | null;
  ageLabelKo: string;
  tags: Array<{ key: 'fractured' | 'desecrated' | 'crafted' | 'corrupted'; labelKo: string }>;
  convertedEx: number | null;
  convertedDiv: number | null;
  convertedChaos: number | null;
}

export type PriceCurrencyMode = 'divine' | 'exalted' | 'original';
export type ListingAgeFilter = 'all' | '24h' | '3d' | '7d';
export type ListingSpecialFilter = 'all' | 'uncorrupted' | 'corrupted' | 'special';

export interface OverlaySampleScenario {
  id: string;
  labelKo: string;
  slotHintKo: string;
  itemRawText: string;
  sampleListings: Trade2FetchedListing[];
}

function stripAllModTags(line: string): string {
  return line
    .replace(
      /\s*\((?:implicit|fractured|desecrated|crafted|enchant|rune|augmented|unmet|local|고정 속성|고정|분열됨|분열|훼손됨|훼손|제작됨|제작|인챈트|룬|강화됨|특정)\)/gi,
      '',
    )
    .trim();
}

function normalizeModAlignShape(text: string): string {
  return stripAllModTags(text)
    .toLowerCase()
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/[+-]?\(\s*\d+(?:\.\d+)?\s*(?:-|~|–|to)\s*\d+(?:\.\d+)?\s*\)/g, '#')
    .replace(/[+-]?\d+(?:\.\d+)?\s*(?:-|~|–|to)\s*\d+(?:\.\d+)?/g, '#~#')
    .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
    .replace(/[+-]#/g, '#')
    .replace(/최대\s*생명력/g, '생명력 최대치')
    .replace(/회피\s*등급/g, '회피')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectModKind(rawLine: string): TradeModKind | 'crafted' {
  if (/\(fractured\)|\(분열됨?\)/i.test(rawLine)) return 'fractured';
  if (/\(desecrated\)|\(훼손됨?\)/i.test(rawLine)) return 'desecrated';
  if (/\(crafted\)|\(제작됨?\)/i.test(rawLine)) return 'crafted';
  if (/\(enchant\)|\(인챈트\)/i.test(rawLine)) return 'enchant';
  if (/\(rune\)|\(룬\)/i.test(rawLine)) return 'rune';
  if (/\(implicit\)|\(고정(?:\s*속성)?\)/i.test(rawLine)) return 'implicit';
  return 'explicit';
}

function extractFirstNumber(text: string): number | null {
  const clean = stripAllModTags(text).replace(/\b1\s*초마다/g, '초마다');
  const nums = (clean.match(/[+-]?\d+(?:\.\d+)?/g) ?? []).map(Number).filter(Number.isFinite);
  if (nums.length === 0) return null;
  if (nums.length >= 2 && /adds\s+\d+|피해\s+\d+/i.test(clean)) {
    return Math.round(((nums[0] + nums[1]) / 2) * 10) / 10;
  }
  return nums[0];
}

function inferSideHeuristic(text: string): ComparisonModSide {
  const lower = text.toLowerCase();
  if (
    /저항|resistance|속도|speed|치명타|critical|명중|accuracy|능력치|attribute|힘|민첩|지능|strength|dexterity|intelligence|재생|regenerat|튕겨내기|deflect|기절|stun|감전|동결|점화|희귀도|rarity/.test(
      lower,
    )
  ) {
    if (/이동 속도|movement speed/.test(lower)) return 'Prefix';
    return 'Suffix';
  }
  if (
    /피해|damage|방어도|armour|회피|evasion|에너지 보호막|energy shield|생명력 최대치|maximum life|마나 최대치|maximum mana|정신력|spirit|스킬 레벨|level of.*skills/.test(
      lower,
    )
  ) {
    return 'Prefix';
  }
  return 'Special';
}

function extractRawProperties(rawText: string): ComparisonItemProperties {
  const normalized = itemCopyForParsing(rawText.replace(/\r\n/g, '\n').trim());
  const parsed = parsePoe2ItemText(normalized);

  const matchInt = (re: RegExp): number | null => {
    const m = normalized.match(re);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  };
  const matchFloat = (re: RegExp): number | null => {
    const m = normalized.match(re);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  };

  const quality = matchInt(/^(?:Quality|퀄리티)\s*:\s*\+?(\d+)%/im);
  const armour = matchInt(/^(?:Armour|방어도)\s*:\s*([\d,]+)/im);
  const evasion = matchInt(/^(?:Evasion(?: Rating)?|회피(?: 등급)?)\s*:\s*([\d,]+)/im);
  const energyShield = matchInt(/^(?:Energy Shield|에너지 보호막)\s*:\s*([\d,]+)/im);
  const blockChance = matchInt(/^(?:Chance to Block|Block chance|막기 확률)\s*:\s*(\d+)%/im);
  const aps = matchFloat(/^(?:Attacks per Second|초당 공격 횟수)\s*:\s*(\d+(?:\.\d+)?)/im);
  const critChance = matchFloat(/^(?:Critical Hit Chance|치명타 명중 확률)\s*:\s*(\d+(?:\.\d+)?)%/im);
  const reqLevel =
    matchInt(/^(?:Requires Level|요구 레벨)\s*:\s*(\d+)/im) ??
    matchInt(/^(?:Requirements|요구사항)\s*:\s*\n(?:[^\n]*\n){0,2}?(?:Level|레벨)\s*:\s*(\d+)/im);
  const runeSocketMatch = matchInt(/^(?:Rune Sockets|룬 소켓)\s*:\s*(\d+)/im);
  const sockets = runeSocketMatch ?? (parsed && parsed.sockets > 0 ? parsed.sockets : null);
  const ilvl = parsed?.itemLevelKnown ? parsed.itemLevel : matchInt(/^(?:Item Level|아이템 레벨)\s*:\s*(\d+)/im);

  return {
    quality,
    armour,
    evasion,
    energyShield,
    blockChance,
    physDps: parsed?.physDps ?? null,
    eleDps: parsed?.eleDps ?? null,
    totalDps: parsed?.totalDps ?? null,
    aps,
    critChance,
    sockets,
    reqLevel,
    ilvl,
  };
}

function extractRawSectionsAfterMeta(rawText: string): Array<{ rawLine: string; kind: TradeModKind | 'crafted' }> {
  const normalized = itemCopyForParsing(rawText.replace(/\r\n/g, '\n').trim());
  const sections = normalized
    .split(/\n-{4,}\n/)
    .map((sec) =>
      sec
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    )
    .filter((sec) => sec.length > 0);

  if (sections.length <= 1) return [];

  let modStartIndex = 1;
  for (let i = 1; i < sections.length; i += 1) {
    const sec = sections[i];
    const joined = sec.join('\n').trim();
    if (/^(?:Corrupted|타락함|타락|Mirrored|복제됨|Unidentified|미확인)$/i.test(joined)) continue;
    const isMeta = sec.some((line) =>
      /^(?:Item Level|아이템 레벨|Quality|퀄리티|Sockets|홈|Rune Sockets|룬 소켓|Requirements|요구사항|Requires Level|요구 레벨|Level|레벨|Str|Dex|Int|힘|민첩|지능|Armour|Evasion Rating|Evasion|Energy Shield|Runic Ward|Ward|Spirit|Block chance|Chance to Block|방어도|회피|에너지 보호막|룬 수호|정신력|막기 확률|Physical Damage|Elemental Damage|Chaos Damage|Critical Hit Chance|Attacks per Second|Reload Time|Weapon Range|물리 피해|원소 피해|카오스 피해|치명타 명중 확률|초당 공격 횟수|재장전 시간|무기 사거리)\s*:/i.test(
        line,
      ),
    );
    if (isMeta) {
      modStartIndex = i + 1;
    }
  }

  const out: Array<{ rawLine: string; kind: TradeModKind | 'crafted' }> = [];
  for (const sec of sections.slice(modStartIndex)) {
    const joined = sec.join(' ').trim();
    if (/^(?:Corrupted|타락함|타락|Mirrored|복제됨|Unidentified|미확인|Note:|메모:)/i.test(joined)) continue;
    for (const rawLine of sec) {
      if (/^(?:Implicits|고정 속성)\s*:\s*\d+$/i.test(rawLine)) continue;
      if (/^Rune:\s/i.test(rawLine)) continue;
      const clean = stripAllModTags(rawLine);
      if (!clean) continue;
      out.push({ rawLine, kind: detectModKind(rawLine) });
    }
  }
  return out;
}

function estimateFallbackTier(text: string, side: ComparisonModSide, value: number | null): number | null {
  if (side === 'Special' || value === null || !Number.isFinite(value)) return null;
  const v = Math.abs(value);
  const lower = text.toLowerCase();

  // Evasion / Armour / ES %
  if (/(?:회피|방어도|에너지 보호막|evasion|armour|energy shield).*%/.test(lower)) {
    if (v >= 95) return 1;
    if (v >= 78) return 2;
    if (v >= 60) return 3;
    if (v >= 42) return 4;
    if (v >= 28) return 5;
    return 6;
  }
  // Flat Evasion / Armour / ES
  if (/(?:회피|방어도|evasion|armour)/.test(lower) && !/%/.test(lower)) {
    if (v >= 250) return 1;
    if (v >= 175) return 2;
    if (v >= 115) return 3;
    if (v >= 70) return 4;
    if (v >= 40) return 5;
    return 6;
  }
  if (/(?:에너지 보호막|energy shield)/.test(lower) && !/%/.test(lower)) {
    if (v >= 95) return 1;
    if (v >= 70) return 2;
    if (v >= 48) return 3;
    if (v >= 30) return 4;
    return 5;
  }
  // Chaos resistance
  if (/카오스 저항|chaos resistance/.test(lower)) {
    if (v >= 25) return 1;
    if (v >= 20) return 2;
    if (v >= 15) return 3;
    if (v >= 10) return 4;
    return 5;
  }
  // Elemental resistance
  if (/(?:화염|냉기|번개|원소)\s*저항|(?:fire|cold|lightning|elemental)\s*resistance/.test(lower)) {
    if (/모든|all/.test(lower)) {
      if (v >= 15) return 1;
      if (v >= 12) return 2;
      if (v >= 9) return 3;
      return 4;
    }
    if (v >= 41) return 1;
    if (v >= 36) return 2;
    if (v >= 30) return 3;
    if (v >= 24) return 4;
    if (v >= 18) return 5;
    return 6;
  }
  // Life / Mana flat
  if (/(?:생명력 최대치|최대 생명력|maximum life)/.test(lower) && !/%/.test(lower)) {
    if (v >= 120) return 1;
    if (v >= 100) return 2;
    if (v >= 80) return 3;
    if (v >= 60) return 4;
    return 5;
  }
  // Life regeneration
  if (/생명력.*재생|regenerate.*life/.test(lower)) {
    if (v >= 38) return 1;
    if (v >= 30) return 2;
    if (v >= 22) return 3;
    if (v >= 16) return 4;
    if (v >= 10) return 5;
    return 6;
  }
  // Deflect rating
  if (/튕겨내기|굴절|deflect/.test(lower)) {
    if (v >= 24) return 1;
    if (v >= 20) return 2;
    if (v >= 16) return 3;
    return 4;
  }
  // Movement speed
  if (/이동 속도|movement speed/.test(lower)) {
    if (v >= 35) return 1;
    if (v >= 30) return 2;
    if (v >= 25) return 3;
    if (v >= 20) return 4;
    return 5;
  }
  // Spell / Physical damage %
  if (/(?:주문 피해|물리 피해|spell damage|physical damage).*%/.test(lower)) {
    if (v >= 150) return 1;
    if (v >= 120) return 2;
    if (v >= 95) return 3;
    if (v >= 70) return 4;
    return 5;
  }
  // Attack / Cast speed
  if (/(?:공격 속도|시전 속도|attack speed|cast speed)/.test(lower)) {
    if (v >= 23) return 1;
    if (v >= 19) return 2;
    if (v >= 15) return 3;
    return 4;
  }
  // Skill levels
  if (/스킬 레벨|level of.*skills/.test(lower)) {
    if (v >= 4) return 1;
    if (v >= 3) return 2;
    if (v >= 2) return 3;
    return 4;
  }
  // Attributes
  if (/^(?:\+?\d+\s*to\s*(?:strength|dexterity|intelligence|all attributes)|(?:힘|민첩|지능|모든 능력치)\s*[+-]?\d+)/i.test(lower)) {
    if (v >= 30) return 1;
    if (v >= 24) return 2;
    if (v >= 18) return 3;
    return 4;
  }
  return null;
}

function buildTierBadge(side: ComparisonModSide, tier: number | null): string | null {
  if (side === 'Special') return null;
  const prefix = side === 'Prefix' ? 'P' : 'S';
  if (tier !== null && Number.isFinite(tier) && tier > 0) {
    return `${prefix}${tier}`;
  }
  return prefix;
}

/**
 * Parse a Korean or English PoE 2 item copy into a clean, tooltip-ready comparison object
 * enriched with exact CraftDb 1.0 tiers (`P1`, `S1`, roll%) and Trade2 draft filter bindings.
 */
export function parseComparisonItem(
  rawText: string,
  options: {
    db?: CraftDb | null;
    inspected?: InspectedCraftItem | null;
    draft?: TradeItemQueryDraft | null;
    dictionary?: readonly TradeStatDictionaryEntry[];
  } = {},
): ComparisonItemView | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const parsed = parsePoe2ItemText(trimmed);
  if (!parsed) return null;

  const properties = extractRawProperties(trimmed);
  const inspected =
    options.inspected ??
    (options.db
      ? (() => {
          try {
            return inspectCraftGuideItem(options.db, { rawText: trimmed });
          } catch {
            return null;
          }
        })()
      : null);

  const inspectedByShape = new Map<string, InspectedModEntry[]>();
  if (inspected) {
    for (const entry of inspected.mods) {
      const shape = normalizeModAlignShape(entry.rawLine);
      const list = inspectedByShape.get(shape) ?? [];
      list.push(entry);
      inspectedByShape.set(shape, list);
    }
  }

  const draftByShape = new Map<string, Array<NonNullable<TradeItemQueryDraft['mods']>[number]>>();
  if (options.draft) {
    for (const dm of options.draft.mods) {
      const shape = normalizeModAlignShape(dm.text);
      const list = draftByShape.get(shape) ?? [];
      list.push(dm);
      draftByShape.set(shape, list);
    }
  }

  const parsedModsByShape = new Map<string, typeof parsed.mods>();
  for (const pm of parsed.mods) {
    const shape = normalizeModAlignShape(pm.text);
    const list = parsedModsByShape.get(shape) ?? [];
    list.push(pm);
    parsedModsByShape.set(shape, list);
  }

  const rawLines = extractRawSectionsAfterMeta(trimmed);
  const implicits: string[] = [];
  const mods: ComparisonModRow[] = [];

  let hasFractured = false;
  let hasDesecrated = false;
  let hasCrafted = false;

  rawLines.forEach(({ rawLine, kind }, idx) => {
    const cleanText = stripAllModTags(rawLine);
    const shape = normalizeModAlignShape(rawLine);

    if (kind === 'implicit' || kind === 'enchant') {
      implicits.push(cleanText);
      return;
    }

    const inspectedQueue = inspectedByShape.get(shape);
    const matchedInspected = inspectedQueue && inspectedQueue.length > 0 ? inspectedQueue.shift() ?? null : null;

    const draftQueue = draftByShape.get(shape);
    const matchedDraft = draftQueue && draftQueue.length > 0 ? draftQueue.shift() ?? null : null;

    const parsedQueue = parsedModsByShape.get(shape);
    const matchedParsed = parsedQueue && parsedQueue.length > 0 ? parsedQueue.shift() ?? null : null;

    const isFractured = kind === 'fractured' || Boolean(matchedInspected?.isFractured);
    const isDesecrated = kind === 'desecrated';
    const isCrafted = kind === 'crafted';
    const isRune = kind === 'rune';

    if (isFractured) hasFractured = true;
    if (isDesecrated) hasDesecrated = true;
    if (isCrafted) hasCrafted = true;

    let side: ComparisonModSide = 'Special';
    if (isRune) {
      side = 'Special';
    } else if (matchedInspected) {
      side = matchedInspected.side;
    } else if (matchedParsed && matchedParsed.slot !== 'unknown') {
      side = matchedParsed.slot === 'prefix' ? 'Prefix' : 'Suffix';
    } else if (!/^결속됨\s*:|^bonded\s*:/i.test(cleanText)) {
      side = inferSideHeuristic(cleanText);
    }

    const primaryValue = extractFirstNumber(cleanText);
    const tier =
      isRune || side === 'Special'
        ? null
        : matchedInspected?.tier ??
          estimateFallbackTier(cleanText, side, primaryValue) ??
          (matchedParsed && matchedParsed.group !== 'misc' ? matchedParsed.tier : null);

    const alignKey =
      matchedDraft?.statId ??
      (matchedInspected ? `craft:${matchedInspected.side}:${matchedInspected.mod.group}` : null) ??
      (matchedParsed && matchedParsed.group !== 'misc' ? `pool:${matchedParsed.group}` : null) ??
      `shape:${shape}`;

    mods.push({
      id: matchedDraft?.id ?? `cmp-mod-${idx}`,
      rawLine,
      text: cleanText,
      side,
      tier,
      tierBadge: buildTierBadge(side, tier),
      kind,
      alignKey,
      primaryValue,
      rollPercent: matchedInspected?.rollPercent ?? null,
      isTrueT1: Boolean(matchedInspected?.isTrueT1 || tier === 1),
      isFractured,
      isDesecrated,
      isCrafted,
      isRune,
      draftModId: matchedDraft?.id ?? null,
      statId: matchedDraft?.statId ?? null,
    });
  });

  return {
    name: parsed.name,
    baseType: parsed.baseType,
    rarity: parsed.rarity,
    category: parsed.category,
    corrupted: parsed.corrupted,
    hasFractured,
    hasDesecrated,
    hasCrafted,
    properties,
    implicits,
    mods,
    rawText: trimmed,
  };
}

/**
 * Align two parsed items horizontally across core properties, implicits, and Prefix/Suffix mods
 * so shared stats always sit on the exact same row (and missing stats show clean `—` slots).
 */
export function alignComparisonItems(
  left: ComparisonItemView,
  right: ComparisonItemView | null,
  draft?: TradeItemQueryDraft | null,
): AlignedComparisonResult {
  const draftById = new Map((draft?.mods ?? []).map((m) => [m.id, m]));
  const enabledStatIds = new Set(
    (draft?.mods ?? []).filter((m) => m.enabled && m.statId).map((m) => m.statId as string),
  );
  const enabledShapes = new Set(
    (draft?.mods ?? []).filter((m) => m.enabled).map((m) => normalizeModAlignShape(m.text)),
  );

  // 1. Aligned core properties
  const propSpecs: Array<{
    key: keyof ComparisonItemProperties;
    labelKo: string;
    format: (n: number) => string;
  }> = [
    { key: 'quality', labelKo: '퀄리티', format: (n) => `+${n}%` },
    { key: 'armour', labelKo: '방어도', format: (n) => n.toLocaleString('ko-KR') },
    { key: 'evasion', labelKo: '회피', format: (n) => n.toLocaleString('ko-KR') },
    { key: 'energyShield', labelKo: '에너지 보호막', format: (n) => n.toLocaleString('ko-KR') },
    { key: 'totalDps', labelKo: '총 DPS', format: (n) => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 }) },
    { key: 'physDps', labelKo: '물리 DPS', format: (n) => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 }) },
    { key: 'aps', labelKo: '초당 공격', format: (n) => n.toFixed(2) },
    { key: 'critChance', labelKo: '치명타 확률', format: (n) => `${n.toFixed(2)}%` },
    { key: 'blockChance', labelKo: '막기 확률', format: (n) => `${n}%` },
    { key: 'sockets', labelKo: '룬 소켓', format: (n) => String(n) },
    { key: 'reqLevel', labelKo: '요구 레벨', format: (n) => String(n) },
    { key: 'ilvl', labelKo: '아이템 레벨', format: (n) => String(n) },
  ];

  const properties: AlignedPropertyRow[] = [];
  for (const spec of propSpecs) {
    const lVal = left.properties[spec.key];
    const rVal = right ? right.properties[spec.key] : null;
    if (lVal === null && rVal === null) continue;
    // Avoid duplicating physDps when totalDps equals physDps (pure phys weapon)
    if (spec.key === 'physDps' && left.properties.totalDps !== null && left.properties.eleDps === null) continue;
    properties.push({
      key: spec.key,
      labelKo: spec.labelKo,
      leftText: lVal !== null ? spec.format(lVal) : null,
      rightText: rVal !== null ? spec.format(rVal) : null,
      leftNum: lVal,
      rightNum: rVal,
      delta: lVal !== null && rVal !== null ? Math.round((rVal - lVal) * 10) / 10 : null,
    });
  }

  // 2. Aligned implicits
  const implicitRows: AlignedImplicitRow[] = [];
  const usedRightImplicits = new Set<number>();
  left.implicits.forEach((lText, idx) => {
    const lShape = normalizeModAlignShape(lText);
    let matchedRight: string | null = null;
    if (right) {
      const rIdx = right.implicits.findIndex(
        (rt, i) => !usedRightImplicits.has(i) && normalizeModAlignShape(rt) === lShape,
      );
      if (rIdx >= 0) {
        usedRightImplicits.add(rIdx);
        matchedRight = right.implicits[rIdx];
      }
    }
    const matchedDraft = (draft?.mods ?? []).find(
      (m) => (m.modKind === 'implicit' || m.modKind === 'enchant') && normalizeModAlignShape(m.text) === lShape,
    );
    implicitRows.push({
      key: `imp-l-${idx}`,
      leftText: lText,
      rightText: matchedRight,
      highlighted: Boolean(matchedDraft?.enabled) || Boolean(matchedRight),
      draftModId: matchedDraft?.id ?? null,
    });
  });
  if (right) {
    right.implicits.forEach((rText, idx) => {
      if (usedRightImplicits.has(idx)) return;
      implicitRows.push({
        key: `imp-r-${idx}`,
        leftText: null,
        rightText: rText,
        highlighted: false,
        draftModId: null,
      });
    });
  }

  // 3. Aligned mods by side (Prefix -> Suffix -> Special), matching by alignKey / shape
  const sides: ComparisonModSide[] = ['Prefix', 'Suffix', 'Special'];
  const alignedMods: AlignedModRow[] = [];
  const usedRightIds = new Set<string>();

  for (const side of sides) {
    const leftSide = left.mods.filter((m) => m.side === side);
    const rightAll = right ? right.mods : [];

    for (const lMod of leftSide) {
      let rMatch: ComparisonModRow | null = null;
      if (right) {
        const lShape = normalizeModAlignShape(lMod.text);
        const found =
          rightAll.find((rm) => !usedRightIds.has(rm.id) && rm.alignKey === lMod.alignKey) ??
          rightAll.find((rm) => !usedRightIds.has(rm.id) && normalizeModAlignShape(rm.text) === lShape) ??
          null;
        if (found) {
          usedRightIds.add(found.id);
          rMatch = found;
        }
      }

      const draftMod = lMod.draftModId ? draftById.get(lMod.draftModId) ?? null : null;
      const filterEnabled = Boolean(draftMod?.enabled);
      const highlighted =
        filterEnabled ||
        (lMod.statId !== null && enabledStatIds.has(lMod.statId)) ||
        enabledShapes.has(normalizeModAlignShape(lMod.text));

      alignedMods.push({
        key: `row-${lMod.id}`,
        side,
        left: lMod,
        right: rMatch,
        highlighted,
        draftModId: draftMod?.id ?? lMod.draftModId,
        filterEnabled,
        filterMinValue: draftMod?.minValue ?? null,
      });
    }

    if (right) {
      const remainingRight = right.mods.filter((m) => m.side === side && !usedRightIds.has(m.id));
      for (const rMod of remainingRight) {
        usedRightIds.add(rMod.id);
        alignedMods.push({
          key: `row-r-${rMod.id}`,
          side,
          left: null,
          right: rMod,
          highlighted: false,
          draftModId: null,
          filterEnabled: false,
          filterMinValue: null,
        });
      }
    }
  }

  return {
    properties,
    implicits: implicitRows,
    mods: alignedMods,
  };
}

/**
 * Deterministic affix tier & roll quality summary.
 * Transparently derived from parsed mod tiers (`T1`/`T2`), roll percentiles, and iLv status.
 */
export function evaluateComparisonItem(
  item: ComparisonItemView,
  inspected?: InspectedCraftItem | null,
  ilvlReport?: IlvlCutoffReport | null,
): ItemAffixEvaluation {
  const explicitMods = item.mods.filter((m) => !m.isRune);
  if (explicitMods.length === 0) {
    return {
      score: 18,
      stars: 1,
      curvePosition: 0.22,
      percentileTextKo: '베이스 단계',
      gradeLabelKo: '제작 출발 베이스',
      gradeTone: 'muted',
      keyMods: [],
      extraKeyModCount: 0,
      t1Count: 0,
      t2Count: 0,
      avgRollPct: null,
      breakdownLinesKo: [
        '현재 비고정 옵션이 없는 베이스 상태입니다.',
        ilvlReport?.headlineKo ?? '제작 가이드 탭에서 목표 옵션을 고르면 스펙 천장과 레시피가 계산됩니다.',
      ],
    };
  }

  let totalWeight = 0;
  let t1Count = 0;
  let t2Count = 0;
  const rollPcts: number[] = [];

  const scoredMods = explicitMods.map((mod) => {
    let modScore = 10;
    if (mod.tier === 1) {
      modScore = 24;
      t1Count += 1;
    } else if (mod.tier === 2) {
      modScore = 18;
      t2Count += 1;
    } else if (mod.tier === 3) {
      modScore = 13;
    } else if (mod.tier === 4) {
      modScore = 9;
    } else if (mod.tier !== null) {
      modScore = 6;
    } else {
      modScore = 11;
    }
    if (mod.isFractured) modScore += 5;
    if (mod.isDesecrated) modScore += 3;
    if (mod.rollPercent !== null) {
      rollPcts.push(mod.rollPercent);
      modScore += Math.round((mod.rollPercent / 100) * 4);
    }
    totalWeight += modScore;
    return { mod, modScore };
  });

  // Normalize against an ideal 6-mod T1 item (~148 raw points)
  const rawScore = Math.min(99, Math.max(12, Math.round((totalWeight / 138) * 100)));
  const avgRollPct =
    rollPcts.length > 0 ? Math.round(rollPcts.reduce((sum, p) => sum + p, 0) / rollPcts.length) : null;

  let stars: 1 | 2 | 3 = 1;
  let percentileTextKo = '중하위 티어 구성';
  let gradeLabelKo = '일반 · 재련 후보';
  let gradeTone: ItemAffixEvaluation['gradeTone'] = 'muted';

  if (rawScore >= 85 || (t1Count >= 4 && rawScore >= 76)) {
    stars = 3;
    percentileTextKo = `티어 지수 ${rawScore}점`;
    gradeLabelKo = '최상위 종결급 조합';
    gradeTone = 'gold';
  } else if (rawScore >= 66 || t1Count >= 2) {
    stars = 3;
    percentileTextKo = `티어 지수 ${rawScore}점`;
    gradeLabelKo = '상급 유효 조합';
    gradeTone = 'jade';
  } else if (rawScore >= 44 || t1Count >= 1) {
    stars = 2;
    percentileTextKo = `티어 지수 ${rawScore}점`;
    gradeLabelKo = '반제품 · 제작 잠재력';
    gradeTone = 'steel';
  } else {
    stars = 1;
    percentileTextKo = `티어 지수 ${rawScore}점`;
    gradeLabelKo = '기본 · 재련 검토';
    gradeTone = 'muted';
  }

  const sorted = [...scoredMods].sort((a, b) => b.modScore - a.modScore);
  const weightDenom = Math.max(1, totalWeight);
  const keyMods: AffixKeyHighlight[] = sorted.slice(0, 2).map(({ mod, modScore }) => ({
    id: mod.id,
    labelKo: mod.text,
    tierBadge: mod.tierBadge,
    weightPct: Math.round((modScore / weightDenom) * 100),
  }));
  const extraKeyModCount = Math.max(0, sorted.length - keyMods.length);

  const breakdownLinesKo: string[] = [
    `옵션 ${explicitMods.length}개 중 1티어(T1) ${t1Count}개 · 2티어(T2) ${t2Count}개 (1.0 모드 풀 기준)`,
  ];
  if (avgRollPct !== null) {
    breakdownLinesKo.push(`티어 내 평균 수치 롤: ${avgRollPct}%`);
  }
  if (inspected) {
    breakdownLinesKo.push(
      `접두 ${inspected.prefixCount}/${inspected.currentMaxPerSide} · 접미 ${inspected.suffixCount}/${inspected.currentMaxPerSide}` +
        (inspected.openPrefixes + inspected.openSuffixes > 0
          ? ` (빈칸 ${inspected.openPrefixes + inspected.openSuffixes}칸)`
          : ' (풀옵션)'),
    );
  }
  if (ilvlReport) {
    breakdownLinesKo.push(`iLv ${ilvlReport.currentIlvl}: ${ilvlReport.headlineKo}`);
  }
  breakdownLinesKo.push('티어·롤 밀도 기반 자체 산정 지표입니다. 최종 가치는 아래 실시간 거래소 매물과 비교하세요.');

  return {
    score: rawScore,
    stars,
    curvePosition: Math.min(0.95, Math.max(0.1, rawScore / 100)),
    percentileTextKo,
    gradeLabelKo,
    gradeTone,
    keyMods,
    extraKeyModCount,
    t1Count,
    t2Count,
    avgRollPct,
    breakdownLinesKo,
  };
}

export function formatCompactNumberKo(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 10_000) {
    return `${(value / 10_000).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}만`;
  }
  if (abs >= 100) {
    return Math.round(value).toLocaleString('ko-KR');
  }
  return value.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
}

export function formatRelativeAgeKo(ageMinutes: number | null | undefined): string {
  if (ageMinutes === null || ageMinutes === undefined || !Number.isFinite(ageMinutes)) return '—';
  if (ageMinutes < 1) return '방금 전';
  if (ageMinutes < 60) return `${Math.round(ageMinutes)}분 전`;
  const hours = ageMinutes / 60;
  if (hours < 24) return `${Math.round(hours)}시간 전`;
  const days = hours / 24;
  return `${Math.round(days)}일 전`;
}

export function extractListingMetrics(
  listing: Trade2FetchedListing,
  marketRates?: MarketRatesPayload | null,
): ListingDisplayMetrics {
  const props = extractRawProperties(listing.pobRawText);
  const raw = listing.pobRawText;

  let primaryStatLabel: ListingDisplayMetrics['primaryStatLabel'] = '—';
  let primaryStatValue: number | null = null;
  if (props.totalDps !== null && props.totalDps > 0) {
    primaryStatLabel = 'DPS';
    primaryStatValue = Math.round(props.totalDps);
  } else if (props.evasion !== null && props.evasion >= (props.armour ?? 0) && props.evasion >= (props.energyShield ?? 0)) {
    primaryStatLabel = 'EV';
    primaryStatValue = props.evasion;
  } else if (props.energyShield !== null && props.energyShield >= (props.armour ?? 0)) {
    primaryStatLabel = 'ES';
    primaryStatValue = props.energyShield;
  } else if (props.armour !== null) {
    primaryStatLabel = 'AR';
    primaryStatValue = props.armour;
  }

  const tags: ListingDisplayMetrics['tags'] = [];
  if (/\(fractured\)|\(분열됨?\)/i.test(raw)) {
    tags.push({ key: 'fractured', labelKo: '분열된' });
  }
  if (/\(desecrated\)|\(훼손됨?\)/i.test(raw)) {
    tags.push({ key: 'desecrated', labelKo: '훼손된' });
  }
  if (/\(crafted\)|\(제작됨?\)/i.test(raw)) {
    tags.push({ key: 'crafted', labelKo: '제작된' });
  }
  if (listing.corrupted || /(?:^|\n)(?:Corrupted|타락함|타락)\s*$/im.test(raw)) {
    tags.push({ key: 'corrupted', labelKo: '타락' });
  }

  const divRate = resolveCurrencyRateEx('divine', { marketRates }) ?? 110;
  const chaosRate = resolveCurrencyRateEx('chaos', { marketRates }) ?? 14;
  const convertedEx = listing.priceEx;
  const convertedDiv =
    listing.priceDiv ?? (convertedEx !== null && divRate > 0 ? Math.round((convertedEx / divRate) * 100) / 100 : null);
  const convertedChaos =
    convertedEx !== null && chaosRate > 0 ? Math.round((convertedEx / chaosRate) * 10) / 10 : null;

  return {
    ilvl: listing.ilvl || props.ilvl || 0,
    quality: props.quality,
    primaryStatLabel,
    primaryStatValue,
    ageLabelKo: formatRelativeAgeKo(listing.ageMinutes),
    tags,
    convertedEx,
    convertedDiv,
    convertedChaos,
  };
}

export function filterAndSortComparisonListings(
  listings: readonly Trade2FetchedListing[],
  options: {
    ageFilter: ListingAgeFilter;
    specialFilter: ListingSpecialFilter;
    securableOnly: boolean;
    sortAsc: boolean;
  },
): Trade2FetchedListing[] {
  const maxAgeMin =
    options.ageFilter === '24h'
      ? 24 * 60
      : options.ageFilter === '3d'
        ? 3 * 24 * 60
        : options.ageFilter === '7d'
          ? 7 * 24 * 60
          : null;

  const filtered = listings.filter((listing) => {
    if (options.securableOnly && !listing.securable) return false;
    if (maxAgeMin !== null && listing.ageMinutes !== null && listing.ageMinutes > maxAgeMin) return false;
    if (options.specialFilter === 'uncorrupted' && listing.corrupted) return false;
    if (options.specialFilter === 'corrupted' && !listing.corrupted) return false;
    if (options.specialFilter === 'special') {
      const hasSpecial =
        /\((?:fractured|desecrated|crafted|분열됨?|훼손됨?|제작됨?)\)/i.test(listing.pobRawText) || listing.corrupted;
      if (!hasSpecial) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    const aUnpriced = a.priceEx === null || !Number.isFinite(a.priceEx);
    const bUnpriced = b.priceEx === null || !Number.isFinite(b.priceEx);
    if (aUnpriced && bUnpriced) return 0;
    if (aUnpriced) return 1;
    if (bUnpriced) return -1;
    return options.sortAsc ? a.priceEx! - b.priceEx! : b.priceEx! - a.priceEx!;
  });
}

export interface ListingPrimaryPriceDisplay {
  amountText: string;
  orb: 'divine' | 'exalted' | 'chaos' | null;
  currencySlug: string;
}

function currencyOrbKind(currency: string): 'divine' | 'exalted' | 'chaos' | null {
  const lower = currency.trim().toLowerCase();
  if (lower === 'divine' || lower === 'div' || lower.startsWith('divine ')) return 'divine';
  if (lower === 'exalted' || lower === 'ex' || lower.startsWith('exalted ')) return 'exalted';
  if (lower === 'chaos' || lower.startsWith('chaos ')) return 'chaos';
  return null;
}

/**
 * Derive a listing's displayed price amount and currency icon together so the number
 * and denomination orb can never disagree across `divine`, `exalted`, and `original` modes.
 */
export function resolveListingPrimaryDisplay(
  listing: Pick<Trade2FetchedListing, 'priceAmount' | 'priceCurrency'>,
  metrics: Pick<ListingDisplayMetrics, 'convertedDiv' | 'convertedEx'>,
  currencyMode: PriceCurrencyMode,
): ListingPrimaryPriceDisplay {
  if (currencyMode === 'exalted' && metrics.convertedEx !== null && Number.isFinite(metrics.convertedEx)) {
    return {
      amountText: formatCompactNumberKo(Math.round(metrics.convertedEx)),
      orb: 'exalted',
      currencySlug: 'exalted',
    };
  }
  if (currencyMode === 'divine') {
    if (metrics.convertedDiv !== null && Number.isFinite(metrics.convertedDiv) && metrics.convertedDiv >= 0.5) {
      return {
        amountText: formatCompactNumberKo(Math.round(metrics.convertedDiv * 10) / 10),
        orb: 'divine',
        currencySlug: 'divine',
      };
    }
    if (metrics.convertedEx !== null && Number.isFinite(metrics.convertedEx)) {
      return {
        amountText: formatCompactNumberKo(Math.round(metrics.convertedEx)),
        orb: 'exalted',
        currencySlug: 'exalted',
      };
    }
  }
  return {
    amountText: formatCompactNumberKo(listing.priceAmount),
    orb: currencyOrbKind(listing.priceCurrency),
    currencySlug: listing.priceCurrency,
  };
}

/**
 * Sample comparison scenarios strictly for offline/web preview exploration and visual QA.
 * Always labeled `예시 매물` in the UI — never presented as live Trade2 API results.
 */
export const OVERLAY_SAMPLE_SCENARIOS: readonly OverlaySampleScenario[] = [
  {
    id: 'sample-evasion-coat-ko',
    labelKo: '회피 갑옷 비교 예시 (역병 가죽 · 해적 외투 iLv 81)',
    slotHintKo: '갑옷 · 1:1 매물 비교 & 티어 배지 체험',
    itemRawText: [
      '아이템 종류: 갑옷',
      '아이템 희귀도: 희귀',
      '역병 가죽',
      '해적 외투',
      '--------',
      '퀄리티: +20%',
      '회피: 2347',
      '룬 소켓: 2',
      '--------',
      '요구 레벨: 80',
      '--------',
      '아이템 레벨: 81',
      '--------',
      '이동 속도 5% 증가 (implicit)',
      '--------',
      '회피 +82',
      '회피 39% 증가',
      '회피 104% 증가',
      '회피 +272 (훼손)',
      '카오스 저항 +27%',
      '1초마다 생명력 13.8 재생',
      '번개 저항 +33%',
    ].join('\n'),
    sampleListings: [
      {
        id: 'sample-coat-1',
        name: '밤의 장막',
        typeLine: '해적 외투',
        baseType: '해적 외투',
        rarity: 'Rare',
        ilvl: 82,
        corrupted: false,
        icon: null,
        priceAmount: 11,
        priceCurrency: 'divine',
        priceEx: 3799,
        priceDiv: 11,
        indexedAt: null,
        ageMinutes: 540,
        securable: true,
        goldFee: 4200,
        accountName: 'SampleSellerA',
        whisper: null,
        pobRawText: [
          '아이템 종류: 갑옷',
          '아이템 희귀도: 희귀',
          '밤의 장막',
          '해적 외투',
          '--------',
          '퀄리티: +26%',
          '회피: 2527',
          '룬 소켓: 2',
          '--------',
          '요구 레벨: 80',
          '--------',
          '아이템 레벨: 84',
          '--------',
          '이동 속도 5% 증가 (implicit)',
          '--------',
          '회피 +244 (분열)',
          '회피 92% 증가',
          '회피 44% 증가 (훼손)',
          '카오스 저항 +23%',
          '번개 저항 +31% (제작)',
        ].join('\n'),
      },
      {
        id: 'sample-coat-2',
        name: '증오의 장막',
        typeLine: '해적 외투',
        baseType: '해적 외투',
        rarity: 'Rare',
        ilvl: 81,
        corrupted: false,
        icon: null,
        priceAmount: 55,
        priceCurrency: 'divine',
        priceEx: 19000,
        priceDiv: 55,
        indexedAt: null,
        ageMinutes: 6 * 24 * 60,
        securable: true,
        goldFee: 6800,
        accountName: 'SampleSellerB',
        whisper: null,
        pobRawText: [
          '아이템 종류: 갑옷',
          '아이템 희귀도: 희귀',
          '증오의 장막',
          '해적 외투',
          '--------',
          '퀄리티: +20%',
          '회피: 2560',
          '룬 소켓: 2',
          '--------',
          '요구 레벨: 80',
          '--------',
          '아이템 레벨: 81',
          '--------',
          '이동 속도 5% 증가 (implicit)',
          '--------',
          '회피 +300',
          '회피 76% 증가',
          '회피 42% 증가 (훼손)',
          '회피 +89 (훼손)',
          '카오스 저항 +27%',
          '번개 저항 +37%',
          '방어도, 회피, 에너지 보호막 36% 증가 (rune)',
          '결속됨: 생명력 최대치 +40 (rune)',
          '결속됨: 마나 최대치 +40 (rune)',
          '회피의 18%와 동일한 튕겨내기 평점 획득',
        ].join('\n'),
      },
      {
        id: 'sample-coat-3',
        name: '폭풍의 껍질',
        typeLine: '해적 외투',
        baseType: '해적 외투',
        rarity: 'Rare',
        ilvl: 83,
        corrupted: false,
        icon: null,
        priceAmount: 68,
        priceCurrency: 'divine',
        priceEx: 23500,
        priceDiv: 68,
        indexedAt: null,
        ageMinutes: 2 * 24 * 60,
        securable: true,
        goldFee: 7100,
        accountName: 'SampleSellerC',
        whisper: null,
        pobRawText: [
          '아이템 종류: 갑옷',
          '아이템 희귀도: 희귀',
          '폭풍의 껍질',
          '해적 외투',
          '--------',
          '퀄리티: +20%',
          '회피: 2610',
          '룬 소켓: 2',
          '--------',
          '요구 레벨: 80',
          '--------',
          '아이템 레벨: 83',
          '--------',
          '이동 속도 5% 증가 (implicit)',
          '--------',
          '회피 +288',
          '회피 108% 증가',
          '카오스 저항 +29%',
          '번개 저항 +41%',
        ].join('\n'),
      },
      {
        id: 'sample-coat-4',
        name: '유령의 망토',
        typeLine: '해적 외투',
        baseType: '해적 외투',
        rarity: 'Rare',
        ilvl: 82,
        corrupted: true,
        icon: null,
        priceAmount: 79,
        priceCurrency: 'divine',
        priceEx: 27200,
        priceDiv: 79,
        indexedAt: null,
        ageMinutes: 18 * 60,
        securable: true,
        goldFee: 7500,
        accountName: 'SampleSellerD',
        whisper: null,
        pobRawText: [
          '아이템 종류: 갑옷',
          '아이템 희귀도: 희귀',
          '유령의 망토',
          '해적 외투',
          '--------',
          '퀄리티: +23%',
          '회피: 2714',
          '룬 소켓: 3',
          '--------',
          '요구 레벨: 80',
          '--------',
          '아이템 레벨: 82',
          '--------',
          '이동 속도 5% 증가 (implicit)',
          '--------',
          '회피 +312',
          '회피 112% 증가',
          '카오스 저항 +31%',
          '번개 저항 +39%',
          '--------',
          'Corrupted',
        ].join('\n'),
      },
      {
        id: 'sample-coat-5',
        name: '황혼의 외피',
        typeLine: '해적 외투',
        baseType: '해적 외투',
        rarity: 'Rare',
        ilvl: 84,
        corrupted: false,
        icon: null,
        priceAmount: 99,
        priceCurrency: 'divine',
        priceEx: 34150,
        priceDiv: 99,
        indexedAt: null,
        ageMinutes: 4 * 24 * 60,
        securable: true,
        goldFee: 8000,
        accountName: 'SampleSellerE',
        whisper: null,
        pobRawText: [
          '아이템 종류: 갑옷',
          '아이템 희귀도: 희귀',
          '황혼의 외피',
          '해적 외투',
          '--------',
          '퀄리티: +20%',
          '회피: 2790',
          '룬 소켓: 2',
          '--------',
          '요구 레벨: 80',
          '--------',
          '아이템 레벨: 84',
          '--------',
          '이동 속도 5% 증가 (implicit)',
          '--------',
          '회피 +318 (분열)',
          '회피 114% 증가',
          '카오스 저항 +33%',
          '번개 저항 +44%',
        ].join('\n'),
      },
    ],
  },
];
