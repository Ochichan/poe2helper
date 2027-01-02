/**
 * Pure, deterministic side-by-side item comparison and affix tier evaluation engine.
 *
 * Powers the reworked Price Comparison & Crafting Guide overlay (`내 아이템` vs `검색된 매물`),
 * horizontal Prefix/Suffix mod alignment (`P1`..`S5` badges), multi-currency display formatting,
 * and honest tier-density analysis (no fabricated market claims, no network, no clipboard).
 */

import type { CraftDb } from '../types/craftDb';
import type { GearSlotId, Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import type { PobOutputs } from '../types/pobPrecise';
import type { ItemCategory, MarketRatesPayload } from '../types/poe2';
import type { ExchangeHour } from '../services/gggExchange';
import type { TradeStatDictionaryEntry } from '../services/tradeStatDictionary';
import { activeGearSet, gearInWeaponSet } from './activeGear';
import {
  resolveExchangeMarketQuote,
  type ExchangeQuoteSourceKind,
} from './exchangeMarketLookup';
import {
  inspectCraftGuideItem,
  type IlvlCutoffReport,
  type InspectedCraftItem,
  type InspectedModEntry,
} from './craftGuideEngine';
import { itemCopyForParsing } from './itemCopyText';
import { parsePoe2ItemText } from './itemParser';
import { hasCurrentRawText } from './pobItemText';
import type { Trade2FetchedListing } from './trade2ItemToPob';
import { resolveCurrencyRateEx } from './trade2ItemToPob';
import type { TradeItemQueryDraft, TradeModKind } from './tradeQueryBuilder';
import { parseWaystoneOrTablet } from './waystoneTabletParser';

export type ComparisonModSide = 'Prefix' | 'Suffix' | 'Special';

export interface ComparisonModRow {
  id: string;
  rawLine: string;
  text: string;
  side: ComparisonModSide;
  tier: number | null;
  tierBadge: string | null;
  tierRangeText: string | null;
  tierCountOverall: number | null;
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
  filterEnabled: boolean;
  draftModId: string | null;
}

export type CraftRowDiffStatus = 'added' | 'removed' | 'upgraded' | 'downgraded' | 'same';

export interface AlignedModRow {
  key: string;
  side: ComparisonModSide;
  left: ComparisonModRow | null;
  right: ComparisonModRow | null;
  highlighted: boolean;
  draftModId: string | null;
  filterEnabled: boolean;
  filterMinValue: number | null;
  filterMaxValue: number | null;
  valueDelta: number | null;
  deltaLabel: string | null;
  diffStatus: CraftRowDiffStatus;
}

export interface PriceDistributionBin {
  index: number;
  minPrice: number;
  maxPrice: number;
  count: number;
  heightPct: number;
  containsMedian: boolean;
  hasLowOutlier: boolean;
}

export interface PriceDistributionSummary {
  bins: PriceDistributionBin[];
  currency: 'divine' | 'exalted';
  medianPrice: number;
  p25Price: number;
  p75Price: number;
  lowOutlierIds: string[];
  highOutlierIds: string[];
}

export interface WaystoneDangerMod {
  text: string;
  tagKo: string;
  severity: 'critical' | 'warn';
  buildSpecific?: boolean;
  reasonKo?: string;
}

export interface UniqueRollEntry {
  text: string;
  shape: string;
  value: number;
  min: number;
  max: number;
  perfectionPct: number;
}

export type AppraisalSpecialtyView =
  | {
      kind: 'waystone';
      isTablet?: boolean;
      tier: number | null;
      dropChancePct: number | null;
      quantityPct: number | null;
      rarityPct: number | null;
      packSizePct: number | null;
      remainingUses: number | null;
      strategyTags: string[];
      dangers: WaystoneDangerMod[];
      safeSummaryKo: string;
    }
  | {
      kind: 'unique';
      rollEntries: UniqueRollEntry[];
      avgPerfectionPct: number | null;
      trendPoints: number[];
    }
  | {
      kind: 'currency_or_gem';
      subKindKo: string;
      isExchangeBulkItem: boolean;
      isLiveQuote: boolean;
      sourceKind?: ExchangeQuoteSourceKind;
      sourceLabelKo?: string;
      stackSize: number | null;
      gemLevel: number | null;
      gemQuality: number | null;
      unitEx: number | null;
      stackEx: number | null;
      stackDiv: number | null;
      perDivineCount: number | null;
      minEx?: number | null;
      maxEx?: number | null;
      tradedVolume?: number | null;
      change24h: number | null;
      trendPoints: number[];
    }
  | {
      kind: 'equipment';
    };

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
  goldFeeLabelKo: string | null;
  tags: Array<{ key: 'fractured' | 'desecrated' | 'crafted' | 'corrupted'; labelKo: string }>;
  convertedEx: number | null;
  convertedDiv: number | null;
  convertedChaos: number | null;
}

export type PriceCurrencyMode = 'divine' | 'exalted' | 'original';
export type ListingAgeFilter = 'all' | '24h' | '3d' | '7d';
export type ListingSpecialFilter = 'all' | 'uncorrupted' | 'corrupted' | 'special';
export type ListingSortBy = 'price' | 'ilvl' | 'primary' | 'age';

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

export function normalizeModAlignShape(text: string): string {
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

function extractTierRangeText(inspectedEntry: InspectedModEntry | null): string | null {
  if (!inspectedEntry) return null;
  const line = inspectedEntry.mod.lines.join(' / ');
  const matches = [...line.matchAll(/\((\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)\)/g)];
  if (matches.length === 0) return null;
  return matches.map((m) => `${m[1]}–${m[2]}`).join(', ');
}

function formatModValueDelta(leftText: string, delta: number | null): string | null {
  if (delta === null || !Number.isFinite(delta) || Math.abs(delta) < 0.05) return null;
  const rounded = Math.abs(delta) >= 10 ? Math.round(delta) : Math.round(delta * 10) / 10;
  if (rounded === 0) return null;
  const sign = rounded > 0 ? '+' : '';
  const suffix = /%/.test(leftText) ? '%' : '';
  return `${sign}${rounded.toLocaleString('ko-KR')}${suffix}`;
}

function computeRowDiffStatus(left: ComparisonModRow | null, right: ComparisonModRow | null, valueDelta: number | null): CraftRowDiffStatus {
  if (!left && right) return 'added';
  if (left && !right) return 'removed';
  if (left && right) {
    if (left.tier !== null && right.tier !== null && right.tier !== left.tier) {
      return right.tier < left.tier ? 'upgraded' : 'downgraded';
    }
    if (valueDelta !== null && Math.abs(valueDelta) >= 0.05) {
      return valueDelta > 0 ? 'upgraded' : 'downgraded';
    }
  }
  return 'same';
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
const OMEN_ITEM_CLASS_RE = /^(?:아이템 종류|Item Class)\s*:\s*(?:징조|Omens?)/im;
const OMEN_NAME_RE = /^omen of\b|의\s*징조$/i;
const FRAGMENT_ITEM_CLASS_RE =
  /^(?:아이템 종류|Item Class)\s*:\s*(?:지도 조각|보스 열쇠|최종 보스 열쇠|초대장|보관실 열쇠|유물 열쇠|성유물 보관실|파편|Map Fragments?|Pinnacle Keys?|Vault Keys?|Reliquary Keys?|Invitations?|Splinters?|Crisis Fragments?|Breachstones?|Simulacrums?)/im;
const FRAGMENT_NAME_RE =
  /^(?:왕과의 알현|an audience with the king|그림자의 부름|call of the shadows|신성한 꽃|sacred bloom|탄원 파편|petition splinter|균열석|breachstone|복제된 영토|simulacrum|비겁한 운명|치명적인 운명|승리의 운명|cowardly fate|deadly fate|victorious fate|에스타준티의 우상|idol of estazunti|균열 파편|breach splinter|복제된 영토 파편|simulacrum splinter|룬 파편|runic splinter)$|성유물 보관실 열쇠|reliquary key/i;
const UNCUT_GEM_NAME_RE = /미가공\s*(?:스킬|정신력|보조)\s*젬|uncut\s+(?:skill|spirit|support)\s+gem/i;
const GEM_ITEM_CLASS_RE =
  /^(?:아이템 종류|Item Class)\s*:\s*(?:스킬 젬|보조 젬|정신력 젬|미가공.*젬|Skill Gems?|Support Gems?|Spirit Gems?|Uncut.*Gems?)/im;
const CURRENCY_EXTRA_ITEM_CLASS_RE =
  /^(?:아이템 종류|Item Class)\s*:\s*(?:화폐|중첩 가능 화폐|룬|영혼 핵|촉매|기폭제|에센스|정수|우상|합금|단조 각인|Stackable Currency|Currency|Runes?|Soul Cores?|Catalysts?|Essences?|Idols?|Alloys?|Forgemarks?)/im;

function classifyNonGearExchangeItem(rawText: string, name: string, baseType: string, rarity: string) {
  const trimmedName = name.trim();
  const trimmedBase = baseType.trim();
  const isOmenItem =
    OMEN_ITEM_CLASS_RE.test(rawText) || OMEN_NAME_RE.test(trimmedName) || OMEN_NAME_RE.test(trimmedBase);
  const isFragmentItem =
    FRAGMENT_ITEM_CLASS_RE.test(rawText) || FRAGMENT_NAME_RE.test(trimmedName) || FRAGMENT_NAME_RE.test(trimmedBase);
  const isUncutGem = UNCUT_GEM_NAME_RE.test(`${trimmedName} ${trimmedBase}`);
  const isGemClass = GEM_ITEM_CLASS_RE.test(rawText) || isUncutGem;
  const isCurrencyClass =
    rarity === 'Currency' ||
    isOmenItem ||
    isFragmentItem ||
    isGemClass ||
    CURRENCY_EXTRA_ITEM_CLASS_RE.test(rawText);
  return { trimmedName, trimmedBase, isOmenItem, isFragmentItem, isUncutGem, isGemClass, isCurrencyClass };
}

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

  const exchangeKind = classifyNonGearExchangeItem(trimmed, parsed.name, parsed.baseType, parsed.rarity);
  const isNonGearSpecialty =
    exchangeKind.isCurrencyClass ||
    /^(?:아이템 종류|Item Class)\s*:\s*(?:경로석|Waystones?|서판|석판|Tablets?)/im.test(trimmed) ||
    /(?:경로석 등급|Waystone Tier)\s*:\s*\d+/im.test(trimmed);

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
    if (isRune || isNonGearSpecialty) {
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
      isRune || isNonGearSpecialty || side === 'Special'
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
      tierRangeText: extractTierRangeText(matchedInspected),
      tierCountOverall: matchedInspected?.tierCountOverall ?? null,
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
    const filterEnabled = Boolean(matchedDraft?.enabled);
    implicitRows.push({
      key: `imp-l-${idx}`,
      leftText: lText,
      rightText: matchedRight,
      highlighted: filterEnabled,
      filterEnabled,
      draftModId: matchedDraft?.matched ? matchedDraft.id : null,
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
        filterEnabled: false,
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

      const valueDelta =
        lMod.primaryValue !== null && rMatch?.primaryValue !== null && rMatch !== null
          ? Math.round((rMatch.primaryValue - lMod.primaryValue) * 10) / 10
          : null;

      alignedMods.push({
        key: `row-${lMod.id}`,
        side,
        left: lMod,
        right: rMatch,
        highlighted,
        draftModId: draftMod?.id ?? lMod.draftModId,
        filterEnabled,
        filterMinValue: draftMod?.minValue ?? null,
        filterMaxValue: draftMod?.maxValue ?? null,
        valueDelta,
        deltaLabel: formatModValueDelta(lMod.text, valueDelta),
        diffStatus: computeRowDiffStatus(lMod, rMatch, valueDelta),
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
          filterMaxValue: null,
          valueDelta: null,
          deltaLabel: null,
          diffStatus: 'added',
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

  const goldFeeLabelKo =
    listing.goldFee !== null && Number.isFinite(listing.goldFee) && listing.goldFee > 0
      ? listing.goldFee >= 1000
        ? `${(listing.goldFee / 1000).toFixed(1)}k G`
        : `${Math.round(listing.goldFee)} G`
      : null;

  return {
    ilvl: listing.ilvl || props.ilvl || 0,
    quality: props.quality,
    primaryStatLabel,
    primaryStatValue,
    ageLabelKo: formatRelativeAgeKo(listing.ageMinutes),
    goldFeeLabelKo,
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
    sortBy?: ListingSortBy;
    excludeIds?: ReadonlySet<string>;
    marketRates?: MarketRatesPayload | null;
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
    if (options.excludeIds?.has(listing.id)) return false;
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

  const sortBy = options.sortBy ?? 'price';
  const primaryCache =
    sortBy === 'primary'
      ? new Map(filtered.map((l) => [l.id, extractListingMetrics(l, options.marketRates).primaryStatValue]))
      : null;

  return [...filtered].sort((a, b) => {
    if (sortBy === 'ilvl') {
      const av = a.ilvl || 0;
      const bv = b.ilvl || 0;
      return options.sortAsc ? av - bv : bv - av;
    }
    if (sortBy === 'age') {
      const aMissing = a.ageMinutes === null || !Number.isFinite(a.ageMinutes);
      const bMissing = b.ageMinutes === null || !Number.isFinite(b.ageMinutes);
      if (aMissing && bMissing) return 0;
      if (aMissing) return 1;
      if (bMissing) return -1;
      return options.sortAsc ? a.ageMinutes! - b.ageMinutes! : b.ageMinutes! - a.ageMinutes!;
    }
    if (sortBy === 'primary' && primaryCache) {
      const av = primaryCache.get(a.id) ?? null;
      const bv = primaryCache.get(b.id) ?? null;
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return options.sortAsc ? av - bv : bv - av;
    }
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

function calcQuantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Builds a compact 5-to-7-bar price distribution histogram and detects low/high price outliers
 * (e.g., stale price-fixer listings far below Q1).
 */
export function computePriceDistribution(
  listings: readonly Trade2FetchedListing[],
  currencyMode: PriceCurrencyMode,
  divineRate: number,
): PriceDistributionSummary | null {
  const preferDiv =
    currencyMode === 'divine' ||
    (currencyMode === 'original' && listings.some((l) => l.priceCurrency.toLowerCase().includes('div')));

  const entries: Array<{ id: string; price: number }> = [];
  for (const l of listings) {
    const val = preferDiv
      ? l.priceDiv ?? (l.priceEx !== null && divineRate > 0 ? l.priceEx / divineRate : null)
      : l.priceEx;
    if (val !== null && Number.isFinite(val) && val > 0) {
      entries.push({ id: l.id, price: val });
    }
  }
  if (entries.length < 3) return null;

  const sortedPrices = entries.map((e) => e.price).sort((a, b) => a - b);
  const p25 = calcQuantile(sortedPrices, 0.25);
  const median = calcQuantile(sortedPrices, 0.5);
  const p75 = calcQuantile(sortedPrices, 0.75);
  const iqr = p75 - p25;

  // Low-outlier threshold: classic Tukey 1.5*IQR OR less than 40% of median when spread exists
  const lowCut = Math.max(iqr > 0 ? p25 - 1.5 * iqr : 0, median * 0.42);
  const highCut = iqr > 0 ? p75 + 2.5 * iqr : median * 2.8;

  const lowOutlierIds = entries.filter((e) => e.price < lowCut && e.price < median * 0.55).map((e) => e.id);
  const highOutlierIds = entries.filter((e) => e.price > highCut).map((e) => e.id);
  const lowSet = new Set(lowOutlierIds);

  const minP = sortedPrices[0];
  const maxP = sortedPrices[sortedPrices.length - 1];
  const binCount = Math.min(7, Math.max(5, Math.ceil(Math.sqrt(entries.length) * 2)));
  const span = Math.max(0.01, maxP - minP);
  const step = span / binCount;

  const rawBins: Array<{ minPrice: number; maxPrice: number; count: number; hasLowOutlier: boolean }> = Array.from(
    { length: binCount },
    (_, i) => ({
      minPrice: minP + i * step,
      maxPrice: minP + (i + 1) * step,
      count: 0,
      hasLowOutlier: false,
    }),
  );

  for (const e of entries) {
    const rawIdx = Math.floor((e.price - minP) / step);
    const idx = Math.min(binCount - 1, Math.max(0, rawIdx));
    rawBins[idx].count += 1;
    if (lowSet.has(e.id)) rawBins[idx].hasLowOutlier = true;
  }

  const maxCount = Math.max(1, ...rawBins.map((b) => b.count));
  const medianIdx = Math.min(binCount - 1, Math.max(0, Math.floor((median - minP) / step)));

  return {
    bins: rawBins.map((b, index) => ({
      index,
      minPrice: Math.round(b.minPrice * 10) / 10,
      maxPrice: Math.round(b.maxPrice * 10) / 10,
      count: b.count,
      heightPct: b.count > 0 ? Math.max(16, Math.round((b.count / maxCount) * 100)) : 6,
      containsMedian: index === medianIdx,
      hasLowOutlier: b.hasLowOutlier,
    })),
    currency: preferDiv ? 'divine' : 'exalted',
    medianPrice: Math.round(median * 10) / 10,
    p25Price: Math.round(p25 * 10) / 10,
    p75Price: Math.round(p75 * 10) / 10,
    lowOutlierIds,
    highOutlierIds,
  };
}

const WAYSTONE_DANGER_RULES: ReadonlyArray<{ re: RegExp; tagKo: string; severity: 'critical' | 'warn' }> = [
  { re: /반사|reflect/i, tagKo: '피해 반사', severity: 'critical' },
  { re: /회복 불가|재생 불가|cannot regenerate|less recovery|회복 속도.*감소/i, tagKo: '회복 저하/불가', severity: 'critical' },
  { re: /원소 저항.*관통|penetrates?.*resistance|저항 관통/i, tagKo: '저항 관통', severity: 'critical' },
  { re: /최대.*저항.*-\d+|maximum.*resistance/i, tagKo: '최대 저항 감소', severity: 'critical' },
  { re: /원소 취약|elemental weakness|저주에 걸림|cursed with/i, tagKo: '저주 패널티', severity: 'warn' },
  { re: /치명타.*증가|critical hit chance|critical damage bonus/i, tagKo: '몬스터 치명타', severity: 'warn' },
  { re: /추가.*(?:화염|냉기|번개|카오스) 피해|extra (?:fire|cold|lightning|chaos) damage/i, tagKo: '추가 원소/카오스 딜', severity: 'warn' },
  { re: /지대|burning ground|chilled ground|shocked ground|연소 지대|냉각 지대|감전 지대/i, tagKo: '위험 지대', severity: 'warn' },
  { re: /동결|빙결|기절|freeze|stun|감전|점화/i, tagKo: '상태이상 위험', severity: 'warn' },
  { re: /투사체.*추가|additional projectiles/i, tagKo: '추가 투사체', severity: 'warn' },
];

/**
 * Classifies non-standard item types (Waystones, Uniques, Currency/Gems/Tablets) so the overlay
 * renders specialized danger checks, roll perfection bars, or bulk currency pricing cards.
 */
export function detectAppraisalItemSpecialty(
  rawText: string,
  item: ComparisonItemView | null,
  marketRates?: MarketRatesPayload | null,
  buildCtx?: {
    state: Pob2BuildState;
    report?: Pob2CalcReport | null;
    preciseOutputs?: PobOutputs | null;
    craftExchange?: ExchangeHour | null;
    league?: string;
  },
): AppraisalSpecialtyView {
  const normalized = itemCopyForParsing(rawText.replace(/\r\n/g, '\n').trim());
  if (!normalized || !item) return { kind: 'equipment' };

  // 1. Waystone (경로석) & Precursor Tablet (선구자 서판/석판) — enriched with build-specific hazards
  const isTablet =
    /^(?:아이템 종류|Item Class)\s*:\s*(?:서판|석판|Tablets?)/im.test(normalized) ||
    /(?:선구자|의식|균열|환영|탐험|감독관)\s*(?:서판|석판)|(?:Precursor|Ritual|Breach|Delirium|Expedition|Overseer)\s+(?:Precursor\s+)?Tablet/i.test(
      normalized,
    );
  const isWaystone =
    /^(?:아이템 종류|Item Class)\s*:\s*(?:경로석|Waystones?)/im.test(normalized) ||
    /(?:경로석 등급|Waystone Tier)\s*:\s*\d+/im.test(normalized) ||
    /경로석|waystone/i.test(item.baseType);
  if (isWaystone || isTablet) {
    const wtParsed = parseWaystoneOrTablet(normalized, buildCtx);
    const matchNum = (re: RegExp): number | null => {
      const m = normalized.match(re);
      if (!m) return null;
      const n = Number(m[1]);
      return Number.isFinite(n) ? n : null;
    };
    const tier = wtParsed?.tier ?? matchNum(/(?:경로석 등급|Waystone Tier)\s*:\s*(\d+)/im);
    const dropChancePct =
      (wtParsed && wtParsed.waystoneDropPct > 0 ? wtParsed.waystoneDropPct : null) ??
      matchNum(/(?:경로석 발견 확률|Waystone Drop Chance)\s*:\s*\+?(\d+)%/im);
    const quantityPct =
      (wtParsed && wtParsed.itemQuantityPct > 0 ? wtParsed.itemQuantityPct : null) ??
      matchNum(/(?:아이템 수량|Item Quantity)\s*:\s*\+?(\d+)%/im);
    const rarityPct =
      (wtParsed && wtParsed.itemRarityPct > 0 ? wtParsed.itemRarityPct : null) ??
      matchNum(/(?:아이템 희귀도|Item Rarity)\s*:\s*\+?(\d+)%/im);
    const packSizePct =
      (wtParsed && wtParsed.packSizePct > 0 ? wtParsed.packSizePct : null) ??
      matchNum(/(?:몬스터 무리 규모|Monster Pack Size)\s*:\s*\+?(\d+)%/im);

    const dangers: WaystoneDangerMod[] = [];
    const byLine = new Map<string, WaystoneDangerMod>();
    for (const mod of item.mods) {
      const key = mod.text.trim().toLowerCase();
      if (byLine.has(key)) continue;
      for (const rule of WAYSTONE_DANGER_RULES) {
        if (rule.re.test(mod.text)) {
          const entry: WaystoneDangerMod = { text: mod.text, tagKo: rule.tagKo, severity: rule.severity };
          byLine.set(key, entry);
          dangers.push(entry);
          break;
        }
      }
    }
    for (const h of wtParsed?.hazards ?? []) {
      const key = h.matchedLine.trim().toLowerCase();
      const existing = byLine.get(key);
      if (existing) {
        if (h.buildSpecific) {
          existing.buildSpecific = true;
          existing.severity = 'critical';
          existing.reasonKo = h.reasonKo;
        } else if (!existing.reasonKo) {
          existing.reasonKo = h.reasonKo;
        }
      } else {
        const entry: WaystoneDangerMod = {
          text: h.matchedLine,
          tagKo: h.buildSpecific ? `내 빌드 치명 · ${h.labelKo}` : h.labelKo,
          severity: h.severity === 'high' ? 'critical' : 'warn',
          buildSpecific: h.buildSpecific,
          reasonKo: h.reasonKo,
        };
        byLine.set(key, entry);
        dangers.push(entry);
      }
    }
    dangers.sort((a, b) => {
      const aRank = (a.buildSpecific ? 4 : 0) + (a.severity === 'critical' ? 2 : 0);
      const bRank = (b.buildSpecific ? 4 : 0) + (b.severity === 'critical' ? 2 : 0);
      return bRank - aRank;
    });
    const buildCritCount = dangers.filter((d) => d.buildSpecific).length;
    const critCount = dangers.filter((d) => d.severity === 'critical').length;
    const safeSummaryKo = isTablet
      ? wtParsed?.strategyTags.length
        ? `전략 태그: ${wtParsed.strategyTags.join(' · ')}${wtParsed.remainingUses ? ` · 남은 ${wtParsed.remainingUses}회` : ''}`
        : `선구자 서판${wtParsed?.remainingUses ? ` (남은 사용 ${wtParsed.remainingUses}회)` : ''} — 아틀라스 탑에 적용`
      : buildCritCount > 0
        ? `현재 빌드(${buildCtx?.state.buildName ?? '활성 빌드'}) 치명 옵션 ${buildCritCount}개 포함 — 재굴림/회피 강력 권장`
        : critCount > 0
          ? `치명 위험 옵션 ${critCount}개 포함 — 빌드 대응 불가 시 회피/재굴림 권장`
          : dangers.length > 0
            ? `주의 옵션 ${dangers.length}개 — 방어·저항 여유 확인 후 진입`
            : '치명 위험 옵션 없음 — 안전하게 주회 가능한 경로석';
    return {
      kind: 'waystone',
      isTablet,
      tier,
      dropChancePct,
      quantityPct,
      rarityPct,
      packSizePct,
      remainingUses: wtParsed?.remainingUses ?? null,
      strategyTags: wtParsed?.strategyTags ?? [],
      dangers,
      safeSummaryKo,
    };
  }

  // 2. Currency / Omen / Map Fragment / Invitation / Splinter / Skill Gem / Rune / Soul Core
  const { trimmedName, trimmedBase, isOmenItem, isFragmentItem, isUncutGem, isGemClass, isCurrencyClass } =
    classifyNonGearExchangeItem(normalized, item.name, item.baseType, item.rarity);
  if (isCurrencyClass) {
    const stackMatch = normalized.match(/(?:중첩 크기|Stack Size)\s*:\s*(\d+)/im);
    const stackSize = stackMatch ? Number(stackMatch[1]) : null;
    const gemLvMatch =
      normalized.match(/^(?:레벨|Level)\s*:\s*(\d+)/im) ??
      (isUncutGem ? normalized.match(/^(?:아이템 레벨|Item Level)\s*:\s*(\d+)/im) : null);
    const gemLevel = gemLvMatch ? Number(gemLvMatch[1]) : null;
    const gemQualMatch = normalized.match(/^(?:퀄리티|Quality)\s*:\s*\+?(\d+)%/im);
    const gemQuality = gemQualMatch ? Number(gemQualMatch[1]) : null;

    const resolvedQuote = resolveExchangeMarketQuote({
      name: trimmedName,
      baseType: trimmedBase,
      gemLevel,
      marketRates,
      craftExchange: buildCtx?.craftExchange,
      league: buildCtx?.league ?? marketRates?.league,
    });
    const divRate = resolveCurrencyRateEx('divine', { marketRates }) ?? 110;
    const unitEx = resolvedQuote?.priceEx ?? null;
    const stackEx =
      unitEx !== null && stackSize !== null && stackSize > 0
        ? Math.round(unitEx * stackSize * 10) / 10
        : null;
    const stackDiv =
      stackEx !== null && divRate > 0 ? Math.round((stackEx / divRate) * 100) / 100 : null;
    const perDivineCount =
      unitEx !== null && unitEx > 0 && divRate > 0 && unitEx < divRate * 0.98
        ? Math.round((divRate / unitEx) * 10) / 10
        : null;
    const subKindKo = isOmenItem
      ? '의식 징조'
      : isFragmentItem
        ? '초대장 · 지도 조각'
        : isUncutGem
          ? '미가공 젬'
          : isGemClass
            ? '스킬/보조 젬'
            : /룬|영혼 핵|우상|rune|soul core|idol/i.test(normalized)
              ? '룬 · 영혼 핵 · 우상'
              : /에센스|정수|기폭제|촉매|합금|단조|essence|catalyst|alloy|forgemark/i.test(normalized)
                ? '에센스 · 제작 재료'
                : '화폐 · 거래소 품목';
    const isExchangeBulkItem = !isGemClass || isUncutGem;

    return {
      kind: 'currency_or_gem',
      subKindKo,
      isExchangeBulkItem,
      isLiveQuote: Boolean(resolvedQuote?.isLive),
      sourceKind: resolvedQuote?.sourceKind,
      sourceLabelKo: resolvedQuote?.sourceLabelKo,
      stackSize,
      gemLevel,
      gemQuality,
      unitEx,
      stackEx,
      stackDiv,
      perDivineCount,
      minEx: resolvedQuote?.minEx ?? null,
      maxEx: resolvedQuote?.maxEx ?? null,
      tradedVolume: resolvedQuote?.tradedVolume ?? null,
      change24h: resolvedQuote?.change24h ?? null,
      trendPoints: resolvedQuote?.trendPoints ?? [],
    };
  }

  // 3. Unique item roll perfection & trend (extract ranges from original raw text BEFORE itemCopyForParsing strips them)
  if (item.rarity === 'Unique') {
    const rollEntries: UniqueRollEntry[] = [];
    const rawLines = rawText.replace(/\r\n/g, '\n').split('\n');
    for (const rawLine of rawLines) {
      const trimmedLine = rawLine.trim();
      if (
        !trimmedLine ||
        /^-{4,}$/.test(trimmedLine) ||
        /^(?:Item Class|Rarity|Item Level|Quality|Sockets|Requirements|Level|Str|Dex|Int|Armour|Evasion|Energy Shield|아이템 종류|아이템 희귀도|아이템 레벨|퀄리티|홈|요구사항|요구 레벨)\s*:/i.test(
          trimmedLine,
        ) ||
        trimmedLine.startsWith('{')
      ) {
        continue;
      }
      // Matches both actual PoE2 Alt-copy `72(50-75)%` and `76%(40-80)` formats
      const bracketMatch = trimmedLine.match(
        /([+-]?\d+(?:\.\d+)?)\s*%?\s*\(\s*([+-]?\d+(?:\.\d+)?)\s*[-–~]\s*([+-]?\d+(?:\.\d+)?)\s*\)/,
      );
      if (bracketMatch) {
        const value = Number(bracketMatch[1]);
        const lo = Number(bracketMatch[2]);
        const hi = Number(bracketMatch[3]);
        const min = Math.min(lo, hi);
        const max = Math.max(lo, hi);
        if (Number.isFinite(value) && Number.isFinite(min) && Number.isFinite(max) && max > min) {
          const pct = Math.min(100, Math.max(0, Math.round(((value - min) / (max - min)) * 100)));
          const cleanRollText = stripAllModTags(trimmedLine)
            .replace(/\(\s*[+-]?\d+(?:\.\d+)?\s*[-–~]\s*[+-]?\d+(?:\.\d+)?\s*\)/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          rollEntries.push({
            text: cleanRollText,
            shape: normalizeModAlignShape(cleanRollText),
            value,
            min,
            max,
            perfectionPct: pct,
          });
        }
      }
    }
    const avgPerfectionPct =
      rollEntries.length > 0
        ? Math.round(rollEntries.reduce((s, r) => s + r.perfectionPct, 0) / rollEntries.length)
        : null;
    const lowerName = item.name.trim().toLowerCase();
    const rateHit = marketRates?.items.find(
      (r) =>
        r.nameKo.trim().toLowerCase() === lowerName ||
        (r.nameEn ?? '').trim().toLowerCase() === lowerName,
    );
    return {
      kind: 'unique',
      rollEntries,
      avgPerfectionPct,
      trendPoints: rateHit?.trend ?? [],
    };
  }

  return { kind: 'equipment' };
}

/**
 * Resolves the player's currently equipped item text for a given gear slot from `pob2State`
 * using the active weapon set (`gearInWeaponSet`) and trusting `rawText` only when its
 * `rawTextKey` signature still matches (`hasCurrentRawText`).
 */
export function resolveEquippedGearRawText(
  pob2State: Pob2BuildState | null | undefined,
  slotId: GearSlotId,
): { name: string; rawText: string } | null {
  if (!pob2State) return null;
  const activeGear = gearInWeaponSet(pob2State, activeGearSet(pob2State));
  const gear = activeGear?.[slotId];
  if (!gear) return null;
  const displayName = gear.nameKo || gear.baseType || '장착 장비';
  const rawFromSlot =
    hasCurrentRawText(gear) && typeof gear.rawText === 'string' && gear.rawText.trim().length > 8
      ? gear.rawText.trim()
      : '';
  if (rawFromSlot) {
    return { name: displayName, rawText: rawFromSlot };
  }
  if (!gear.nameKo && !gear.baseType) return null;
  const rarityMap: Record<NonNullable<typeof gear.rarity>, string> = {
    normal: 'Normal',
    magic: 'Magic',
    rare: 'Rare',
    unique: 'Unique',
  };
  const rarityLabel = gear.rarity ? rarityMap[gear.rarity] : 'Rare';
  const propLines: string[] = [];
  if (gear.armour) propLines.push(`Armour: ${gear.armour}`);
  if (gear.evasion) propLines.push(`Evasion Rating: ${gear.evasion}`);
  if (gear.energyShield) propLines.push(`Energy Shield: ${gear.energyShield}`);
  if (gear.physMin && gear.physMax) propLines.push(`Physical Damage: ${gear.physMin}-${gear.physMax}`);
  if (gear.eleMin && gear.eleMax) propLines.push(`Elemental Damage: ${gear.eleMin}-${gear.eleMax}`);
  if (gear.attacksPerSec) propLines.push(`Attacks per Second: ${gear.attacksPerSec}`);
  if (gear.weaponCritPct) propLines.push(`Critical Hit Chance: ${gear.weaponCritPct}%`);
  if (gear.maxSockets > 0) propLines.push(`Rune Sockets: ${gear.maxSockets}`);

  const lines = [
    ...(gear.itemClass ? [`Item Class: ${gear.itemClass}`] : []),
    `Rarity: ${rarityLabel}`,
    displayName,
    ...(gear.baseType && gear.baseType !== displayName ? [gear.baseType] : []),
    ...(propLines.length > 0 ? ['--------', ...propLines] : []),
    ...(gear.itemLevel ? ['--------', `Item Level: ${gear.itemLevel}`] : []),
    ...(gear.modLines.length > 0 ? ['--------', ...gear.modLines] : []),
  ];
  return { name: displayName, rawText: lines.join('\n') };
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
        whisper: '@SampleSellerA 안녕하세요, "밤의 장막 해적 외투" 11 divine에 구매하고 싶습니다.',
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
        whisper: '@SampleSellerB 안녕하세요, "증오의 장막 해적 외투" 55 divine에 구매하고 싶습니다.',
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
        whisper: '@SampleSellerC 안녕하세요, "폭풍의 껍질 해적 외투" 68 divine에 구매하고 싶습니다.',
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
        whisper: '@SampleSellerD 안녕하세요, "유령의 망토 해적 외투" 79 divine에 구매하고 싶습니다.',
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
        whisper: '@SampleSellerE 안녕하세요, "황혼의 외피 해적 외투" 99 divine에 구매하고 싶습니다.',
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
  {
    id: 'sample-waystone-t15-ko',
    labelKo: '경로석 위험 옵션 체크 예시 (15등급 경로석)',
    slotHintKo: '경로석 · 치명/주의 위험 옵션 하이라이트 체험',
    itemRawText: [
      '아이템 종류: 경로석',
      '아이템 희귀도: 희귀',
      '파멸의 길',
      '경로석 (15등급)',
      '--------',
      '경로석 등급: 15',
      '경로석 발견 확률: +245%',
      '아이템 수량: +38%',
      '아이템 희귀도: +92%',
      '몬스터 무리 규모: +26%',
      '--------',
      '아이템 레벨: 81',
      '--------',
      '몬스터가 원소 피해의 18% 반사',
      '플레이어의 최대 원소 저항 -10%',
      '몬스터가 번개 피해의 28% 추가 피해 획득',
      '몬스터의 치명타 명중 확률 240% 증가',
      '지역에 연소 지대 존재',
    ].join('\n'),
    sampleListings: [],
  },
  {
    id: 'sample-unique-ingenuity-ko',
    labelKo: '고유 아이템 롤 완벽도 예시 (기발함 · 보조 허리띠)',
    slotHintKo: '고유 · 롤% 완벽도 바 & 참고 시세 체험',
    itemRawText: [
      '아이템 종류: 허리띠',
      '아이템 희귀도: 고유',
      '기발함',
      '보조 허리띠',
      '--------',
      '아이템 레벨: 82',
      '--------',
      '플라스크 효과 지속시간 20% 증가 (implicit)',
      '--------',
      '장착한 반지에서 얻는 보너스 76%(40-80) 증가',
      '호신부 충전량 18%(10-20) 증가',
    ].join('\n'),
    sampleListings: [],
  },
  {
    id: 'sample-ritual-omen-ko',
    labelKo: '의식 징조 즉시 시세 예시 (절사의 징조)',
    slotHintKo: '의식 제단 · 징조 0ms 즉시 단가 & 공물 효율 체험',
    itemRawText: [
      '아이템 종류: 징조',
      '아이템 희귀도: 화폐',
      '절사의 징조',
      '--------',
      '중첩 크기: 1/10',
      '--------',
      '소지품에 활성화되어 있을 때 카오스 오브가 가장 낮은 레벨의 속성을 제거함',
    ].join('\n'),
    sampleListings: [],
  },
];
