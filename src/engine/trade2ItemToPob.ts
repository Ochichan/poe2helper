import {
  defaultGrantedSkillLevelForItemLevel,
  findBloodforgedTriggerByModLine,
  findBloodforgedTriggerBySkillName,
  isGrantsSkillLine,
} from '../data/bloodforgedSkills';
import type { Trade2ApiListingEntry, Trade2ApiModEntry } from '../services/trade2Client';
import { tradeStatTemplateMatches, type TradeStatDictionaryEntry } from '../services/tradeStatDictionary';
import type { MarketRatesPayload } from '../types/poe2';
import { itemCopyForParsing } from './itemCopyText';
import { parsePoe2ItemText } from './itemParser';
import { hasHangul, resolveUniqueForPob, translateBaseTypeToPob, translateModLineToPob } from './pobKoToEn';
import { weaponDamageLabel } from './weaponDamageProperties';

export interface Trade2FetchedListing {
  id: string;
  pobRawText: string;
  name: string;
  typeLine: string;
  baseType: string;
  rarity: 'Normal' | 'Magic' | 'Rare' | 'Unique';
  ilvl: number;
  corrupted: boolean;
  icon: string | null;
  priceAmount: number;
  priceCurrency: string;
  priceEx: number | null;
  priceDiv: number | null;
  indexedAt: string | null;
  ageMinutes: number | null;
  securable: boolean;
  goldFee: number | null;
  accountName: string;
  whisper: string | null;
  /** Search league pinned by the caller; the fetch payload itself omits it. */
  league?: string;
}

export interface Trade2PriceBandSummary {
  minEx: number | null;
  p25Ex: number | null;
  medianEx: number | null;
  p75Ex: number | null;
  count: number;
  pricedCount: number;
  securableCount: number;
  securableRatio: number;
  medianAgeMinutes: number | null;
  duplicateCount?: number;
  unpricedCount?: number;
  excludedMixedLeagueCount?: number;
  staleCount?: number;
  extremeCount?: number;
  confidence?: 'usable' | 'caution' | 'withheld';
  confidenceReasonsKo?: string[];
}

export interface CurrencyConversionContext {
  divineExRate?: number | null;
  marketRates?: MarketRatesPayload | null;
  league?: string;
  /** When false, never fall back to the hardcoded 110 Ex divine rate or stale/unlinked market snapshots. */
  allowDefaultDivineFallback?: boolean;
}

export interface Trade2PriceBandOptions {
  expectedLeague?: string;
  maxAgeMinutes?: number;
  minReliablePriced?: number;
}

export interface Trade2OptionPremiumSummary {
  status: 'usable' | 'withheld';
  withOption: Trade2PriceBandSummary;
  withoutOption: Trade2PriceBandSummary;
  medianDeltaEx: number | null;
  reasonKo: string;
}

const DEFAULT_FALLBACK_RATES: Readonly<Record<string, number>> = {
  exalted: 1,
  ex: 1,
  chaos: 14,
  divine: 110,
  div: 110,
  regal: 0.25,
  alchemy: 0.2,
  alch: 0.2,
  vaal: 2.4,
  annul: 35,
  chance: 7,
  mirror: 150000,
};

function cleanGggLabel(raw: string | undefined): string {
  if (!raw) return '';
  // GGG localized property labels sometimes appear as "[Physical Damage|물리 피해]" or plain strings.
  const bracketed = raw.match(/\[([^|\]]+)\|([^\]]+)\]/);
  if (bracketed) return bracketed[1].trim();
  return raw.replace(/\[|\]/g, '').trim();
}

/**
 * Clean PoE 2 Trade2 inline concept markup in mod descriptions:
 * - `[ItemRarity|Rarity of Items]` -> `Rarity of Items`
 * - `[Evasion|회피]` -> `회피`
 * - `[Cold]` -> `Cold`
 */
export function cleanTrade2ModMarkup(raw: string): string {
  return raw
    .replace(/\[[^|\]]+\|([^\]]+)\]/g, '$1')
    .replace(/\[([^\]]+)\]/g, '$1')
    .trim();
}

export function extractTrade2ModText(entry: Trade2ApiModEntry | null | undefined): string {
  if (!entry) return '';
  if (typeof entry === 'string') return cleanTrade2ModMarkup(entry);
  if (typeof entry === 'object' && typeof entry.description === 'string') {
    return cleanTrade2ModMarkup(entry.description);
  }
  return '';
}

function inferRarity(item: NonNullable<Trade2ApiListingEntry['item']>): Trade2FetchedListing['rarity'] {
  if (item.rarity) {
    const lower = item.rarity.toLowerCase();
    if (lower === 'unique') return 'Unique';
    if (lower === 'rare') return 'Rare';
    if (lower === 'magic') return 'Magic';
    if (lower === 'normal') return 'Normal';
  }
  switch (item.frameType) {
    case 3:
      return 'Unique';
    case 2:
      return 'Rare';
    case 1:
      return 'Magic';
    case 0:
      return 'Normal';
    default:
      return item.name ? 'Rare' : 'Normal';
  }
}

function formatPropertyLine(prop: NonNullable<NonNullable<Trade2ApiListingEntry['item']>['properties']>[number]): string | null {
  const name = cleanGggLabel(prop.name);
  if (!name) return null;
  const values = (prop.values ?? [])
    .map((tuple) => (Array.isArray(tuple) ? String(tuple[0] ?? '').trim() : ''))
    .filter(Boolean);
  if (values.length === 0) return name;
  return `${name}: ${values.join(', ')}`;
}

function formatRequirementsSection(
  requirements: NonNullable<Trade2ApiListingEntry['item']>['requirements'],
): string[] {
  if (!requirements?.length) return [];
  const lines: string[] = [];
  for (const req of requirements) {
    const label = cleanGggLabel(req.name);
    const value = req.values?.[0]?.[0];
    if (!label || value === undefined) continue;
    lines.push(`${label}: ${value}`);
  }
  return lines.length > 0 ? ['Requirements:', ...lines] : [];
}

function formatSocketsLine(
  sockets: NonNullable<Trade2ApiListingEntry['item']>['sockets'],
): string | null {
  if (!sockets?.length) return null;
  const tokens = sockets.map((s) => {
    const attr = (s.attr ?? s.type ?? 'S').toUpperCase();
    if (attr === 'S' || attr === 'D' || attr === 'I' || attr === 'G' || attr === 'A' || attr === 'W') {
      return attr === 'D' || attr === 'I' || attr === 'A' ? 'S' : attr;
    }
    return 'S';
  });
  return `Sockets: ${tokens.join(' ')}`;
}

function formatSocketedRunes(
  socketedItems: NonNullable<Trade2ApiListingEntry['item']>['socketedItems'],
): string[] {
  if (!socketedItems?.length) return [];
  const out: string[] = [];
  for (const socketed of socketedItems) {
    const name = (socketed.typeLine ?? socketed.baseType ?? socketed.name ?? '').trim();
    if (name) out.push(`Rune: ${name}`);
  }
  return out;
}

/**
 * Resolve rate of 1 unit of `currency` in Exalted Orbs.
 */
export function resolveCurrencyRateEx(currency: string, ctx: CurrencyConversionContext = {}): number | null {
  const key = currency.trim().toLowerCase();
  if (!key) return null;
  if (key === 'exalted' || key === 'ex' || key === 'exalted orb') return 1;

  if (key === 'divine' || key === 'div' || key === 'divine orb') {
    if (ctx.divineExRate && Number.isFinite(ctx.divineExRate) && ctx.divineExRate > 0) {
      return ctx.divineExRate;
    }
    if (ctx.allowDefaultDivineFallback === false) {
      const marketUsable =
        Boolean(ctx.marketRates?.isLive) &&
        !ctx.marketRates?.awaitingQuotes &&
        (!ctx.league || ctx.marketRates?.league === ctx.league);
      if (marketUsable) {
        const marketDiv = ctx.marketRates?.items.find((i) => i.id === 'divine')?.priceEx;
        if (marketDiv && Number.isFinite(marketDiv) && marketDiv > 0) return marketDiv;
      }
      return null;
    }
    const marketDiv = ctx.marketRates?.items.find((i) => i.id === 'divine')?.priceEx;
    if (marketDiv && Number.isFinite(marketDiv) && marketDiv > 0) return marketDiv;
    return DEFAULT_FALLBACK_RATES.divine;
  }

  if (ctx.marketRates?.items.length) {
    const byIdOrName = ctx.marketRates.items.find((i) => {
      const id = i.id.toLowerCase();
      const en = (i.nameEn ?? '').toLowerCase();
      return id === key || en === key || en.startsWith(`${key} `);
    });
    if (byIdOrName && Number.isFinite(byIdOrName.priceEx) && byIdOrName.priceEx > 0) {
      return byIdOrName.priceEx;
    }
  }

  return Object.hasOwn(DEFAULT_FALLBACK_RATES, key) ? DEFAULT_FALLBACK_RATES[key] : null;
}

export function normalizeTrade2Price(
  amount: number | undefined,
  currency: string | undefined,
  ctx: CurrencyConversionContext = {},
): { priceEx: number | null; priceDiv: number | null } {
  if (amount === undefined || !Number.isFinite(amount) || amount <= 0 || !currency) {
    return { priceEx: null, priceDiv: null };
  }
  const unitRateEx = resolveCurrencyRateEx(currency, ctx);
  if (unitRateEx === null) return { priceEx: null, priceDiv: null };
  const priceEx = Math.round(amount * unitRateEx * 100) / 100;
  const divRate = resolveCurrencyRateEx('divine', ctx);
  const priceDiv = divRate && divRate > 0 ? Math.round((priceEx / divRate) * 100) / 100 : null;
  return { priceEx, priceDiv };
}

/**
 * Convert a single Trade2 `/api/trade2/fetch` entry into PoB2-compatible item text + structured metadata.
 */
export function trade2EntryToPobListing(
  entry: Trade2ApiListingEntry,
  ctx: CurrencyConversionContext = {},
  nowMs = Date.now(),
): Trade2FetchedListing | null {
  if (!entry?.id || !entry.item) return null;
  const item = entry.item;
  const listing = entry.listing ?? {};

  const rarity = inferRarity(item);
  const name = (item.name ?? '').trim();
  const typeLine = (item.typeLine ?? item.baseType ?? '').trim();
  const baseType = (item.baseType ?? item.typeLine ?? '').trim();
  if (!typeLine && !baseType && !name) return null;

  const sections: string[][] = [];

  // Header section
  const header = [`Rarity: ${rarity}`];
  if (name) header.push(name);
  header.push(typeLine || baseType);
  sections.push(header);

  // Properties section (weapon DPS, armour/evasion/ES, quality, sockets)
  const propLines: string[] = [];
  for (const prop of item.properties ?? []) {
    const line = formatPropertyLine(prop);
    if (line) propLines.push(line);
  }
  if (propLines.length > 0) sections.push(propLines);

  // Requirements section
  const reqLines = formatRequirementsSection(item.requirements);
  if (reqLines.length > 0) sections.push(reqLines);

  // Sockets & Item Level
  const metaLines: string[] = [];
  const socketsLine = formatSocketsLine(item.sockets);
  if (socketsLine) metaLines.push(socketsLine);
  if (typeof item.ilvl === 'number' && item.ilvl > 0) {
    metaLines.push(`Item Level: ${item.ilvl}`);
  }
  metaLines.push(...formatSocketedRunes(item.socketedItems));
  if (metaLines.length > 0) sections.push(metaLines);

  // Enchant / Rune / Implicit mods (supports both legacy string[] and PoE 2 1.0 structured mod objects)
  const formatMods = (mods: readonly Trade2ApiModEntry[] | undefined, tag?: string): string[] =>
    (mods ?? [])
      .map((m) => extractTrade2ModText(m))
      .filter(Boolean)
      .map((text) => (tag ? `${text} (${tag})` : text));

  const enchantLines = formatMods(item.enchantMods, 'enchant');
  if (enchantLines.length > 0) sections.push(enchantLines);

  const runeLines = formatMods(item.runeMods, 'rune');
  if (runeLines.length > 0) sections.push(runeLines);

  const grantedSkillLines: string[] = [];
  for (const grant of item.grantedSkills ?? []) {
    const line = formatPropertyLine(grant);
    if (line) grantedSkillLines.push(line);
  }
  const rawImplicitLines = formatMods(item.implicitMods, 'implicit');

  // Fractured / Desecrated / Explicit / Crafted mods
  const explicitBlock = [
    ...formatMods(item.fracturedMods, 'fractured'),
    ...formatMods(item.desecratedMods, 'desecrated'),
    ...formatMods(item.explicitMods),
    ...formatMods(item.craftedMods, 'crafted'),
  ];

  // Synthesize missing `Grants Skill: Level N <Name>` implicit when a Bloodmarked trigger suffix
  // appears on a Trade2 listing without a matching implicit/grantedSkills entry.
  const implicitLines = [...grantedSkillLines, ...rawImplicitLines];
  const existingGrants = new Set<string>();
  for (const line of implicitLines) {
    const clean = line.replace(/\s*\((?:implicit|enchant)\)\s*$/i, '').trim();
    const m =
      clean.match(/^grants\s+skill\s*:\s*(?:level\s+\d+(?:\.\d+)?\s+)?(.+)$/i) ||
      clean.match(/^스킬\s*부여\s*:\s*(?:(?:레벨\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*레벨)\s+)?(.+)$/);
    if (!m) continue;
    const matched = findBloodforgedTriggerBySkillName(m[1]);
    existingGrants.add((matched?.grantedSkillNameEn ?? m[1]).trim().toLowerCase());
  }
  const defaultGrantLevel = defaultGrantedSkillLevelForItemLevel(item.ilvl);
  for (const line of explicitBlock) {
    const trig = findBloodforgedTriggerByModLine(line);
    if (!trig) continue;
    const key = trig.grantedSkillNameEn.toLowerCase();
    if (!existingGrants.has(key)) {
      existingGrants.add(key);
      implicitLines.push(`Grants Skill: Level ${defaultGrantLevel} ${trig.grantedSkillNameEn}`);
    }
  }
  if (implicitLines.length > 0) {
    sections.push([`Implicits: ${implicitLines.length}`, ...implicitLines]);
  }
  if (explicitBlock.length > 0) sections.push(explicitBlock);

  if (item.corrupted) {
    sections.push(['Corrupted']);
  }

  const pobRawText = sections.map((sec) => sec.join('\n')).join('\n--------\n');

  const priceAmount = Number(listing.price?.amount ?? 0);
  const priceCurrency = String(listing.price?.currency ?? '').trim();
  const { priceEx, priceDiv } = normalizeTrade2Price(
    Number.isFinite(priceAmount) && priceAmount > 0 ? priceAmount : undefined,
    priceCurrency || undefined,
    ctx,
  );

  const indexedAt = listing.indexed ?? null;
  const indexedMs = indexedAt ? Date.parse(indexedAt) : NaN;
  const ageMinutes =
    Number.isFinite(indexedMs) && nowMs >= indexedMs
      ? Math.round(((nowMs - indexedMs) / 60_000) * 10) / 10
      : null;

  const securable =
    listing.method === 'securable' ||
    listing.method === 'instant' ||
    listing.account?.online?.status === 'securable' ||
    (typeof listing.fee === 'number' && listing.fee >= 0 && !listing.whisper);

  return {
    id: entry.id,
    pobRawText,
    name: name || typeLine || baseType,
    typeLine: typeLine || baseType,
    baseType: baseType || typeLine,
    rarity,
    ilvl: typeof item.ilvl === 'number' ? item.ilvl : 0,
    corrupted: Boolean(item.corrupted),
    icon: item.icon ?? null,
    priceAmount: Number.isFinite(priceAmount) ? priceAmount : 0,
    priceCurrency,
    priceEx,
    priceDiv,
    indexedAt,
    ageMinutes,
    securable,
    goldFee: typeof listing.fee === 'number' ? listing.fee : null,
    accountName: listing.account?.name ?? listing.account?.lastCharacterName ?? 'Unknown',
    whisper: listing.whisper ?? null,
    ...(ctx.league ? { league: ctx.league } : {}),
  };
}

export function convertTrade2EntriesToPobListings(
  entries: readonly Trade2ApiListingEntry[],
  ctx: CurrencyConversionContext = {},
  nowMs = Date.now(),
): Trade2FetchedListing[] {
  return entries
    .map((entry) => trade2EntryToPobListing(entry, ctx, nowMs))
    .filter((item): item is Trade2FetchedListing => item !== null);
}

function quantile(sorted: readonly number[], q: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return Math.round((sorted[lo] + (sorted[hi] - sorted[lo]) * frac) * 100) / 100;
}

export function summarizeTrade2PriceBand(
  listings: readonly Trade2FetchedListing[],
  options: Trade2PriceBandOptions = {},
): Trade2PriceBandSummary {
  const unique = new Map<string, Trade2FetchedListing>();
  for (const listing of listings) if (!unique.has(listing.id)) unique.set(listing.id, listing);
  const duplicateCount = listings.length - unique.size;
  let excludedMixedLeagueCount = 0;
  let staleCount = 0;
  const accepted = [...unique.values()].filter((listing) => {
    if (options.expectedLeague && listing.league && listing.league !== options.expectedLeague) {
      excludedMixedLeagueCount += 1;
      return false;
    }
    if (options.maxAgeMinutes !== undefined && listing.ageMinutes !== null
      && listing.ageMinutes > options.maxAgeMinutes) {
      staleCount += 1;
      return false;
    }
    return true;
  });
  const prices = accepted
    .map((l) => l.priceEx)
    .filter((p): p is number => p !== null && Number.isFinite(p) && p > 0)
    .sort((a, b) => a - b);

  const ages = accepted
    .map((l) => l.ageMinutes)
    .filter((a): a is number => a !== null && Number.isFinite(a) && a >= 0)
    .sort((a, b) => a - b);

  const securableCount = accepted.filter((l) => l.securable).length;
  const count = accepted.length;
  const unpricedCount = count - prices.length;
  const q1 = quantile(prices, 0.25);
  const q3 = quantile(prices, 0.75);
  const iqr = q1 !== null && q3 !== null ? q3 - q1 : 0;
  const extremeCount = prices.length >= 4 && iqr > 0
    ? prices.filter((price) => price < q1! - 3 * iqr || price > q3! + 3 * iqr).length
    : 0;
  const minimum = options.minReliablePriced ?? 5;
  const confidenceReasonsKo: string[] = [];
  let confidence: NonNullable<Trade2PriceBandSummary['confidence']> = 'usable';
  if (prices.length < minimum) {
    confidence = 'withheld';
    confidenceReasonsKo.push(`가격 표본 ${prices.length}건으로 최소 ${minimum}건보다 적습니다.`);
  }
  if (count > 0 && prices.length / count < 0.6) {
    confidence = 'withheld';
    confidenceReasonsKo.push(`가격 미확인 ${unpricedCount}건을 제외했습니다.`);
  }
  if (confidence !== 'withheld' && (extremeCount > 0 || duplicateCount > 0 || staleCount > 0)) {
    confidence = 'caution';
  }
  if (duplicateCount > 0) confidenceReasonsKo.push(`동일 매물 ${duplicateCount}건을 중복 제거했습니다.`);
  if (excludedMixedLeagueCount > 0) confidenceReasonsKo.push(`다른 리그 ${excludedMixedLeagueCount}건을 제외했습니다.`);
  if (staleCount > 0) confidenceReasonsKo.push(`시간 기준 초과 ${staleCount}건을 제외했습니다.`);
  if (extremeCount > 0) confidenceReasonsKo.push(`극단 호가 ${extremeCount}건이 있어 사분위 범위를 함께 확인해야 합니다.`);

  return {
    minEx: prices.length > 0 ? prices[0] : null,
    p25Ex: quantile(prices, 0.25),
    medianEx: quantile(prices, 0.5),
    p75Ex: quantile(prices, 0.75),
    count,
    pricedCount: prices.length,
    securableCount,
    securableRatio: count > 0 ? Math.round((securableCount / count) * 100) / 100 : 0,
    medianAgeMinutes: quantile(ages, 0.5),
    duplicateCount,
    unpricedCount,
    excludedMixedLeagueCount,
    staleCount,
    extremeCount,
    confidence,
    confidenceReasonsKo,
  };
}

/** Compare two independently fetched, otherwise-identical base/tier searches. */
export function summarizeTrade2OptionPremium(
  withOption: readonly Trade2FetchedListing[],
  withoutOption: readonly Trade2FetchedListing[],
  options: Trade2PriceBandOptions = {},
): Trade2OptionPremiumSummary {
  const withSummary = summarizeTrade2PriceBand(withOption, options);
  const withoutSummary = summarizeTrade2PriceBand(withoutOption, options);
  const usable = withSummary.confidence !== 'withheld'
    && withoutSummary.confidence !== 'withheld'
    && withSummary.medianEx !== null
    && withoutSummary.medianEx !== null;
  if (!usable) {
    return {
      status: 'withheld',
      withOption: withSummary,
      withoutOption: withoutSummary,
      medianDeltaEx: null,
      reasonKo: `옵션 있음 ${withSummary.pricedCount}건 / 없음 ${withoutSummary.pricedCount}건으로 표본이 부족해 차이 판정을 보류합니다.`,
    };
  }
  const medianDeltaEx = Math.round((withSummary.medianEx! - withoutSummary.medianEx!) * 100) / 100;
  return {
    status: 'usable',
    withOption: withSummary,
    withoutOption: withoutSummary,
    medianDeltaEx,
    reasonKo: `같은 베이스·티어 검색의 중앙값 차이 ${medianDeltaEx >= 0 ? '+' : ''}${medianDeltaEx} Ex`,
  };
}

const KO_PROPERTY_LABELS: ReadonlyArray<readonly [RegExp, string]> = [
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
  [/^막기 확률\s*:\s*(.+)$/i, 'Chance to Block'],
];

const CATEGORY_TO_ITEM_CLASS_EN: Readonly<Record<string, string>> = {
  bow: 'Bows',
  crossbow: 'Crossbows',
  claw: 'Claws',
  axe: 'One Hand Axes',
  sword: 'One Hand Swords',
  flail: 'Flails',
  talisman: 'Talismans',
  trap: 'Trap Tools',
  spear: 'Spears',
  quarterstaff: 'Quarterstaves',
  wand: 'Wands',
  mace: 'One Hand Maces',
  staff: 'Staves',
  dagger: 'Daggers',
  sceptre: 'Sceptres',
  quiver: 'Quivers',
  body_armour: 'Body Armours',
  helmet: 'Helmets',
  gloves: 'Gloves',
  boots: 'Boots',
  belt: 'Belts',
  shield: 'Shields',
  focus: 'Foci',
  ring: 'Rings',
  amulet: 'Amulets',
};

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function translateViaStatDict(
  cleanLine: string,
  dictionary?: readonly TradeStatDictionaryEntry[],
): string | null {
  if (!dictionary?.length) return null;
  for (const entry of dictionary) {
    if (entry.legacyOnly) continue;
    const strippedKo = entry.textKo.replace(/\s*\((?:특정|전체)\)\s*$/i, '').trim();
    const matchedTemplate = tradeStatTemplateMatches(entry.textKo, cleanLine)
      ? entry.textKo
      : strippedKo !== entry.textKo && tradeStatTemplateMatches(strippedKo, cleanLine)
        ? strippedKo
        : null;
    if (!matchedTemplate) continue;
    if (!matchedTemplate.includes('#')) {
      return entry.textEn.replace(/\s*\((?:Local|Global)\)\s*$/i, '').trim();
    }
    const pattern = new RegExp(
      `^\\s*${matchedTemplate
        .split('#')
        .map((part) => escapeRegExp(part).replace(/\s+/g, '\\s+'))
        .join('([+-]?\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:-|~|–)\\s*[+-]?\\d[\\d,]*(?:\\.\\d+)?)?)')}\\s*$`,
      'iu',
    );
    const m = cleanLine.match(pattern);
    if (!m) continue;
    let idx = 1;
    return entry.textEn
      .replace(/\s*\((?:Local|Global)\)\s*$/i, '')
      .replace(/#/g, () => (m[idx++] ?? '').replace(/,/g, '').replace(/\s*~\s*/g, '-'))
      .trim();
  }
  return null;
}

/**
 * Best-effort conversion of Korean or English pasted/fetched item text into English PoB2 format
 * so `itemSwapPower` can parse items from both Kakao (Korean) and Global (English) realms.
 */
export function toPob2EnglishItemText(
  rawText: string,
  dictionary?: readonly TradeStatDictionaryEntry[],
): string {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized || !hasHangul(normalized)) return normalized;

  const parsed = parsePoe2ItemText(normalized);
  if (!parsed) return normalized;

  const baseEn = translateBaseTypeToPob(parsed.baseType) ?? parsed.baseType;
  const itemClassEn = CATEGORY_TO_ITEM_CLASS_EN[parsed.category];
  const nameEn =
    parsed.rarity === 'Unique'
      ? resolveUniqueForPob(parsed.name) ?? parsed.name
      : parsed.rarity === 'Rare'
        ? 'Appraised Rare'
        : baseEn;

  const propLines: string[] = [];
  for (const original of itemCopyForParsing(normalized).split('\n')) {
    const line = original.trim();
    const dmg = weaponDamageLabel(line);
    if (dmg) {
      const value = line.slice(line.indexOf(':') + 1).trim().replace(/[~–]/g, '-');
      if (value) propLines.push(`${dmg}: ${value}`);
      continue;
    }
    for (const [pattern, label] of KO_PROPERTY_LABELS) {
      const m = line.match(pattern);
      if (m) {
        propLines.push(`${label}: ${m[1].replace(/~/g, '-').replace(/초$/u, '').trim()}`);
        break;
      }
    }
  }

  const implicit: string[] = [];
  const explicit: string[] = [];
  const grantedSkillNames = new Set<string>();
  const recordGrant = (line: string) => {
    const m = line.match(/^grants\s+skill\s*:\s*(?:level\s+\d+(?:\.\d+)?\s+)?(.+)$/i);
    if (!m) return;
    const matched = findBloodforgedTriggerBySkillName(m[1]);
    grantedSkillNames.add((matched?.grantedSkillNameEn ?? m[1]).trim().toLowerCase());
  };
  for (const mod of parsed.mods) {
    if (/^(?:Implicits|고정\s*속성)\s*:\s*\d+$/i.test(mod.text.trim())) continue;
    let enText = mod.text;
    if (hasHangul(mod.text)) {
      const quick = translateModLineToPob(mod.text);
      if (quick.translated) {
        enText = quick.text;
      } else {
        const dictText = translateViaStatDict(mod.text, dictionary);
        if (dictText) enText = dictText;
      }
    }
    const suffix = mod.kind === 'fractured' ? ' (fractured)' : mod.kind === 'rune' ? ' (rune)' : '';
    if (mod.kind === 'implicit' || (isGrantsSkillLine(enText) && mod.kind !== 'fractured')) {
      implicit.push(enText);
      recordGrant(enText);
    } else {
      explicit.push(`${enText}${suffix}`);
    }
  }
  const defaultSkillLevel = defaultGrantedSkillLevelForItemLevel(parsed.itemLevel);
  for (const line of explicit) {
    const trig = findBloodforgedTriggerByModLine(line);
    if (!trig) continue;
    const key = trig.grantedSkillNameEn.toLowerCase();
    if (!grantedSkillNames.has(key)) {
      grantedSkillNames.add(key);
      implicit.push(`Grants Skill: Level ${defaultSkillLevel} ${trig.grantedSkillNameEn}`);
    }
  }

  const out: string[] = [];
  if (itemClassEn) out.push(`Item Class: ${itemClassEn}`);
  out.push(`Rarity: ${parsed.rarity === 'Unknown' ? 'RARE' : parsed.rarity.toUpperCase()}`);
  if (parsed.rarity === 'Rare' || parsed.rarity === 'Unique') out.push(nameEn);
  out.push(baseEn);
  out.push(...propLines);
  out.push(`Implicits: ${implicit.length}`, ...implicit, ...explicit);
  if (parsed.corrupted) out.push('Corrupted');
  return out.join('\n');
}

