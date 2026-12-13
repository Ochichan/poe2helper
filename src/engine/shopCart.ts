import { SLOT_TO_TRADE_CATEGORY } from './buildTradeEngine';
import { itemCopyForParsing } from './itemCopyText';
import { localizedBaseName, localizedUniqueName, type ShopBases } from './shopNames';
import { hasCurrentRawText } from './pobItemText';
import { translateModLineToPob } from './pobKoToEn';
import { parsePoe2ItemText } from './itemParser';
import { officialTradeSearchUrl } from './tradeEngine';
import { displayedShopMods, shopStats, type ShopStat } from './shopPlan';
import { resolveEffectiveGear } from './pob2Engine';
import {
  prepareListingQuotes,
  searchListings,
  type ListingCandidate,
  type ListingSearchOptions,
  type ListingSearchResult,
} from './listingSearch';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState } from '../types/pob2';

export type ShopCartCurrency = 'ex' | 'divine';

export interface PastedQuotePrice {
  amount: number;
  currency: ShopCartCurrency;
  /** The exact price line copied with the item. */
  sourceLine: string;
}

export interface ParsedShopCartPaste {
  itemText: string;
  price: PastedQuotePrice | null;
}

export interface VerifiableItemStat {
  /** Number-insensitive key used only to pair the same raw property/mod line. */
  key: string;
  label: string;
  values: number[];
}

export interface VerifiableItemStatDiff {
  key: string;
  label: string;
  before: number[] | null;
  after: number[] | null;
  delta: number[];
}

export interface PartialCartPick {
  listingId: string;
  slotId: GearSlotId;
}

export interface PartialCartCombination {
  picks: PartialCartPick[];
  costEx: number;
  /** Transparent raw-line score, never a DPS or EHP estimate. */
  rawDeltaScore: number;
  positiveRawDeltas: number;
}

const PRICE_LINE = /^\s*(?:@|(?:Note|메모|Price|가격)\s*:\s*~?(?:price|b\/o)?\s*)?(\d+(?:\.\d+)?|\.\d+)\s*(ex|exalted(?:\s+orb)?s?|div|divine(?:\s+orb)?s?|엑잘(?:티드\s*오브)?|신성한\s*오브)\s*$/i;
const ITEM_HEADER = /^(?:Item Class|아이템 종류)\s*:/i;
const NUMBER = /[+-]?\d+(?:\.\d+)?/g;
const NON_STAT_LINE = /^(?:Item Class|아이템 종류|Rarity|아이템 희귀도|Item Level|아이템 레벨|Requirements|요구사항|Level|레벨|Str|Dex|Int|힘|민첩|지능|Quality|퀄리티|Sockets|홈|Implicits|고정 속성|Corrupted|타락함|Mirrored|복제됨|Unidentified|미확인|Note|메모)\s*:?/i;
const CONFIRMED_OFFENCE_LINE = /^(?:physical|fire|cold|lightning|chaos|elemental) damage:|^(?:물리|화염|냉기|번개|카오스|원소) 피해:|(?:increased|증가한?) (?:attack|cast|공격|시전) speed|(?:increased|증가한?) (?:physical|fire|cold|lightning|chaos|elemental|spell|attack|projectile|melee|물리|화염|냉기|번개|카오스|원소|주문|공격|투사체|근접).*damage|(?:to level of|스킬.*레벨)/i;
const CONFIRMED_DEFENCE_LINE = /^(?:armou?r|evasion(?: rating)?|energy shield|runic ward|방어도|회피|에너지 보호막|룬 수호):|(?:to maximum life|최대 생명력)|(?:to (?:fire|cold|lightning|chaos|all elemental) resistance|(?:화염|냉기|번개|카오스|모든 원소).*저항)/i;

function parseCurrency(raw: string): ShopCartCurrency {
  return /^(?:div|divine|신성한)/i.test(raw.trim()) ? 'divine' : 'ex';
}

/**
 * Splits a manually pasted trade quote into item text and an optional copied price.
 * It never reads the clipboard; callers must invoke it from a user paste/click event.
 */
export function parseShopCartPaste(input: string): ParsedShopCartPaste {
  const lines = input.replace(/\r\n?/g, '\n').split('\n');
  const itemHeaderCount = lines.filter((line) => ITEM_HEADER.test(line.trim())).length;
  if (itemHeaderCount > 1) throw new Error('한 번에 매물 하나만 붙여넣어 주세요.');
  const hasItemHeader = itemHeaderCount === 1;
  let price: PastedQuotePrice | null = null;
  const itemLines: string[] = [];

  for (const line of lines) {
    const match = line.match(PRICE_LINE);
    if (match && (hasItemHeader || line.trim().startsWith('@'))) {
      const amount = Number(match[1]);
      if (Number.isFinite(amount) && amount > 0) {
        if (price) throw new Error('호가가 여러 개입니다. 적용할 가격 한 줄만 남겨 주세요.');
        price = { amount, currency: parseCurrency(match[2]), sourceLine: line.trim() };
        continue;
      }
    }
    itemLines.push(line);
  }

  return { itemText: itemLines.join('\n').trim(), price };
}

export function quotePriceEx(
  amount: number,
  currency: ShopCartCurrency,
  divineRateEx: number | null,
): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (currency === 'divine' && (!Number.isFinite(divineRateEx) || divineRateEx === null || divineRateEx <= 0)) {
    return null;
  }
  const ex = Math.round(amount * (currency === 'divine' ? divineRateEx! : 1) * 100) / 100;
  return ex > 0 && Number.isFinite(ex) ? ex : null;
}

function statKey(line: string): string {
  return line
    .toLowerCase()
    .replace(NUMBER, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

function statLabel(line: string): string {
  return line
    .replace(NUMBER, '…')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Extracts only numeric lines visible in the copied item text. No build inference is performed. */
export function extractVerifiableItemStats(rawText: string): VerifiableItemStat[] {
  const byKey = new Map<string, VerifiableItemStat>();
  const occurrences = new Map<string, number>();
  for (const rawLine of itemCopyForParsing(rawText.replace(/\r\n?/g, '\n')).split('\n')) {
    const clean = rawLine.trim().replace(/\((?:implicit|고정|rune|룬|crafted|제작|augmented|증강됨|증강|fractured|분열|enchant|인챈트|desecrated|훼손)\)$/i, '').trimEnd();
    const line = translateModLineToPob(clean).text
      .replace(/^방어도\s*:/, 'Armour:').replace(/^회피(?: 등급)?\s*:/, 'Evasion Rating:')
      .replace(/^에너지 보호막\s*:/, 'Energy Shield:').replace(/^물리 피해\s*:/, 'Physical Damage:');
    if (!line || /^-{4,}$/.test(line) || NON_STAT_LINE.test(line)) continue;
    if (!line.includes(':') && !/^[+-]?\d|%|\bto\b|증가|감소|피해|생명력|저항|속도|보호막|방어도|회피/i.test(line)) continue;
    const values = (line.replace(/(\d)\s*[-–~]\s*(?=\d)/g, '$1 to ').match(NUMBER) ?? [])
      .map(Number)
      .filter(Number.isFinite);
    if (values.length === 0) continue;
    const key = statKey(line);
    if (!key) continue;
    const previous = byKey.get(key);
    if (previous && values.length === 1 && /^#%? (?:to (?:maximum life|maximum energy shield|.+ resistances?|strength|dexterity|intelligence|all attributes)|increased .+)$/.test(key)) {
      previous.values[0] += values[0];
      continue;
    }
    // Keep non-additive rolls separate rather than losing a second occurrence.
    const ordinal = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, ordinal);
    const uniqueKey = ordinal === 1 ? key : `${key} [${ordinal}]`;
    byKey.set(uniqueKey, { key: uniqueKey, label: statLabel(line), values });
  }
  return [...byKey.values()];
}

function visibleGearText(item: EquippedGearSlot | undefined): string {
  if (!item) return '';
  if (hasCurrentRawText(item) && item.rawText) return item.rawText;
  return [
    item.armour === undefined ? '' : `Armour: ${item.armour}`,
    item.evasion === undefined ? '' : `Evasion Rating: ${item.evasion}`,
    item.energyShield === undefined ? '' : `Energy Shield: ${item.energyShield}`,
    item.runicWard === undefined ? '' : `Runic Ward: ${item.runicWard}`,
    item.spirit === undefined ? '' : `Spirit: ${item.spirit}`,
    item.physMin === undefined || item.physMax === undefined ? '' : `Physical Damage: ${item.physMin}-${item.physMax}`,
    item.eleMin === undefined || item.eleMax === undefined ? '' : `Elemental Damage: ${item.eleMin}-${item.eleMax}`,
    item.attacksPerSec === undefined ? '' : `Attacks per Second: ${item.attacksPerSec}`,
    ...item.modLines,
  ].filter(Boolean).join('\n');
}

/** Pairs exact raw stat templates for a slot-aware, auditable before/after table. */
export function compareVerifiableItemStats(
  beforeItem: EquippedGearSlot | undefined,
  afterRawText: string,
): VerifiableItemStatDiff[] {
  const before = new Map(extractVerifiableItemStats(visibleGearText(beforeItem)).map((stat) => [stat.key, stat]));
  const after = new Map(extractVerifiableItemStats(afterRawText).map((stat) => [stat.key, stat]));
  const keys = [...new Set([...before.keys(), ...after.keys()])];
  return keys.map((key) => {
    const left = before.get(key) ?? null;
    const right = after.get(key) ?? null;
    const width = Math.max(left?.values.length ?? 0, right?.values.length ?? 0);
    return {
      key,
      label: right?.label ?? left?.label ?? key,
      before: left?.values ?? null,
      after: right?.values ?? null,
      delta: Array.from({ length: width }, (_, index) => (right?.values[index] ?? 0) - (left?.values[index] ?? 0)),
    };
  });
}

function objectiveAccepts(label: string, objective: ListingSearchOptions['objective']): boolean {
  if (/minion|소환수|totem|토템|taken|받는|reduced|less|감소|감폭|\b(?:if|while|when|per|recently|against|during)\b|경우|동안|마다/i.test(label)) return false;
  if (objective === 'dps') return CONFIRMED_OFFENCE_LINE.test(label);
  if (objective === 'ehp') return CONFIRMED_DEFENCE_LINE.test(label);
  return CONFIRMED_OFFENCE_LINE.test(label) || CONFIRMED_DEFENCE_LINE.test(label);
}

function rawGainForListing(
  candidate: ListingCandidate,
  gear: Record<GearSlotId, EquippedGearSlot>,
  objective: ListingSearchOptions['objective'],
): { score: number; count: number } {
  const diffs = compareVerifiableItemStats(gear[candidate.slotId], candidate.rawText);
  let score = 0;
  let count = 0;
  for (const diff of diffs) {
    if (!objectiveAccepts(diff.label, objective)) continue;
    for (const delta of diff.delta) {
      score += Math.sign(delta) * Math.log1p(Math.abs(delta));
      if (delta > 0) count += 1;
    }
  }
  return { score, count };
}

/**
 * Offers a bounded partial-build shortlist using signed, comparable copied-item deltas.
 * The score intentionally has no DPS/EHP unit and must not be presented as a build guarantee.
 */
export function findPartialBudgetCombinations(
  state: Pob2BuildState,
  listings: readonly ListingCandidate[],
  options: ListingSearchOptions,
  limit = 5,
): PartialCartCombination[] {
  const gear = resolveEffectiveGear(state);
  const affordable = listings
    .filter((listing) => listing.priceEx > 0 && listing.priceEx <= options.budgetEx)
    .map((listing) => ({ listing, gain: rawGainForListing(listing, gear, options.objective) }))
    .filter(({ gain }) => gain.count > 0 && gain.score > 0);
  const bySlot = new Map<GearSlotId, typeof affordable>();
  for (const row of affordable) bySlot.set(row.listing.slotId, [...(bySlot.get(row.listing.slotId) ?? []), row]);
  // Keep a bounded frontier after each slot. Always retain the empty choice
  // so even the final slot can compete against the more expensive combinations.
  const empty: PartialCartCombination = { picks: [], costEx: 0, rawDeltaScore: 0, positiveRawDeltas: 0 };
  let results: PartialCartCombination[] = [];
  for (const rows of bySlot.values()) {
    const next = [...results];
    for (const previous of [empty, ...results]) {
      for (const { listing, gain } of rows) {
        const costEx = Number((previous.costEx + listing.priceEx).toFixed(9));
        if (costEx > options.budgetEx) continue;
        // Item lines alone cannot establish dual-wield or two-hand compatibility.
        if ((listing.slotId === 'weapon' || listing.slotId === 'offhand') &&
          previous.picks.some(pick => pick.slotId === 'weapon' || pick.slotId === 'offhand')) continue;
        next.push({
          picks: [...previous.picks, { listingId: listing.id, slotId: listing.slotId }],
          costEx, rawDeltaScore: previous.rawDeltaScore + gain.score,
          positiveRawDeltas: previous.positiveRawDeltas + gain.count,
        });
      }
    }
    results = next.sort((a, b) => b.rawDeltaScore - a.rawDeltaScore || a.costEx - b.costEx).slice(0, 256);
  }
  return results.slice(0, Math.max(0, limit));
}

/** A fresh public search for similar items. Copied text contains no dependable listing ID. */
export function similarListingUrl(listing: ListingCandidate, korean: boolean, bases?: ShopBases): string {
  const item = parsePoe2ItemText(listing.rawText);
  const unique = item?.rarity === 'Unique';
  const name = unique ? localizedUniqueName(item.name, korean) : undefined;
  const type = !unique && item && item.baseType !== item.name ? localizedBaseName(item.baseType, korean, bases) : undefined;
  const category = listing.slotId === 'offhand'
    ? item?.category === 'focus' ? 'armour.focus' : item?.category === 'quiver' ? 'armour.quiver'
      : item?.category === 'shield' ? 'armour.shield' : 'weapon'
    : SLOT_TO_TRADE_CATEGORY[listing.slotId];
  const mods = displayedShopMods(item?.mods.map(mod => mod.text) ?? []);
  const filters = unique ? [] : (Object.entries(mods) as [ShopStat, number][])
    .filter(([, value]) => value > 0)
    .map(([key, min]) => ({ id: shopStats[key][1], value: { min }, disabled: false }));
  return officialTradeSearchUrl(listing.league, {
    query: {
      status: { option: 'securable' },
      ...(name ? { name } : type ? { type } : {
        filters: { type_filters: { filters: { category: { option: category } } } },
      }),
      stats: [{ type: 'and', filters }],
    },
    sort: { price: 'asc' },
  }, korean);
}

/** Complete-build path: validation/canonicalization and the existing listing combination engine. */
export async function searchShopCart(
  bundle: LoadedPob2Bundle,
  state: Pob2BuildState,
  listings: readonly ListingCandidate[],
  options: ListingSearchOptions,
  signal?: AbortSignal,
): Promise<{ result: ListingSearchResult; excluded: Array<{ id: string; reason: string }> }> {
  if (bundle.tree.version === '1_0' || bundle.gems.version === '1_0' || state.patchMode === '1.0') {
    throw new Error('1.0은 전체 성능 조합을 계산할 수 없습니다.');
  }
  const prepared = await prepareListingQuotes(listings, bundle);
  if (prepared.listings.length === 0) throw new Error('계산할 수 있는 실제 매물이 없습니다. 아이템 원문과 가격을 확인해 주세요.');
  return {
    result: await searchListings(bundle, state, prepared.listings, options, signal),
    excluded: prepared.excluded,
  };
}
