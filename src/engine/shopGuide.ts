import releaseCatalog from '../data/poe2ReleaseCatalog.json';
import uniqueNameKo from '../data/launchUniqueNames.json';
import { tradeCategories } from './craftCatalog';
import type { OfficialBuildGuide, OfficialBuildInventorySlot, OfficialBuildLevelInterval } from '../data/buildData';
import { GEAR_SLOT_LABELS_KO, POE2_UNIQUE_ITEMS } from '../data/poe2ItemCatalog';
import type { UniqueMarketSnapshot } from '../services/marketRates';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState } from '../types/pob2';
import { gearInWeaponSet, hasThirdWeaponSet } from './activeGear';
import { parsePoe2ItemText } from './itemParser';
import { resolveUniqueForPob } from './pobKoToEn';
import { hasCurrentRawText, isEmptyGearSlot } from './pobItemText';
import { officialTradeSearchUrl } from './tradeEngine';

export const SHOP_GUIDE_PRICE_MAX_AGE_MS = 15 * 60 * 1000;

export type ShopGuideComparison = 'equipped' | 'different' | 'empty' | 'manual_review';
export type ShopGuideAffordability = 'within_budget' | 'over_budget' | 'unknown' | 'no_budget' | 'equipped';

export interface ShopGuideInput {
  guide: OfficialBuildGuide;
  state: Pob2BuildState;
  league: string;
  budgetEx: number | null;
  market?: UniqueMarketSnapshot | null;
  nowMs?: number;
}

export interface ShopGuideItem {
  id: string;
  guideOrder: number;
  inventoryId: string;
  slotId: GearSlotId | null;
  slotKo: string;
  targetName: string;
  targetDetail: string;
  uniqueName: string | null;
  currentName: string;
  comparison: ShopGuideComparison;
  priceEx: number | null;
  affordability: ShopGuideAffordability;
  priority: number;
  priorityReasonKo: string;
  tradeUrlKr: string | null;
  tradeUrlGlobal: string | null;
  cheaperTradeUrlKr: string | null;
  cheaperTradeUrlGlobal: string | null;
}

export interface ShopGuideResult {
  guideName: string;
  level: number;
  league: string;
  budgetEx: number | null;
  allocatedBudgetEx: number;
  remainingBudgetEx: number | null;
  marketFresh: boolean;
  marketSource: string | null;
  marketUpdatedAt: string | null;
  items: ShopGuideItem[];
}

const SLOT_CATEGORY: Readonly<Partial<Record<GearSlotId, string>>> = {
  weapon: 'weapon',
  helmet: 'armour.helmet',
  body_armour: 'armour.chest',
  gloves: 'armour.gloves',
  boots: 'armour.boots',
  amulet: 'accessory.amulet',
  ring_1: 'accessory.ring',
  ring_2: 'accessory.ring',
  belt: 'accessory.belt',
};

interface ResolvedSlot {
  slotId: GearSlotId | null;
  weaponSet: 1 | 2 | 3;
}

function resolveInventorySlot(inventoryId: string): ResolvedSlot {
  const normalized = inventoryId.trim().toLowerCase();
  const setMatch = normalized.match(/(?:weapon|offhand)([123])$/);
  const weaponSet = setMatch ? Number(setMatch[1]) as 1 | 2 | 3 : 1;
  if (/^weapon[123]$/.test(normalized)) return { slotId: 'weapon', weaponSet };
  if (/^(?:offhand[123]|shield1|quiver1)$/.test(normalized)) return { slotId: 'offhand', weaponSet };
  if (/^(?:helm|helmet)1$/.test(normalized)) return { slotId: 'helmet', weaponSet: 1 };
  if (/^(?:bodyarmour|bodyarmor|chest)1$/.test(normalized)) return { slotId: 'body_armour', weaponSet: 1 };
  if (/^gloves1$/.test(normalized)) return { slotId: 'gloves', weaponSet: 1 };
  if (/^boots1$/.test(normalized)) return { slotId: 'boots', weaponSet: 1 };
  if (/^amulet1$/.test(normalized)) return { slotId: 'amulet', weaponSet: 1 };
  if (/^ring1$/.test(normalized)) return { slotId: 'ring_1', weaponSet: 1 };
  if (/^ring2$/.test(normalized)) return { slotId: 'ring_2', weaponSet: 1 };
  if (/^belt1$/.test(normalized)) return { slotId: 'belt', weaponSet: 1 };
  return { slotId: null, weaponSet: 1 };
}

function intervalContains(interval: OfficialBuildLevelInterval | undefined, level: number): boolean {
  if (interval === undefined) return true;
  if (typeof interval === 'number') return interval === level;
  return level >= interval[0] && level <= interval[1];
}

function activeGuideSlots(guide: OfficialBuildGuide, level: number): OfficialBuildInventorySlot[] {
  if (guide.inventory_slots !== undefined) {
    return guide.inventory_slots.filter((slot) => intervalContains(slot.level_interval, level));
  }
  const interval = guide.level_intervals.find((candidate) => level >= candidate.min_level && level <= candidate.max_level);
  if (!interval) return [];
  const level_interval: [number, number] = [interval.min_level, interval.max_level];
  const jewelleryNote = interval.ring_amulet_note?.trim() ?? '';
  const mentionsRing = /(?:반지|\bring\b)/i.test(jewelleryNote);
  const mentionsAmulet = /(?:목걸이|\bamulet\b)/i.test(jewelleryNote);
  const jewelleryInventoryId = mentionsAmulet && !mentionsRing
    ? 'Amulet1'
    : mentionsRing && !mentionsAmulet
      ? 'Ring1'
      : 'Jewellery';
  return [
    interval.weapon_note && { inventory_id: 'Weapon1', level_interval, additional_text: interval.weapon_note },
    interval.armour_note && { inventory_id: 'BodyArmour1', level_interval, additional_text: interval.armour_note },
    jewelleryNote && { inventory_id: jewelleryInventoryId, level_interval, additional_text: jewelleryNote },
  ].filter(Boolean) as OfficialBuildInventorySlot[];
}

function normalizedName(value: string | undefined): string {
  return (value ?? '').trim().toLocaleLowerCase('en-US');
}

function catalogUniqueName(value: string): string | null {
  const key = normalizedName(value);
  const catalog = POE2_UNIQUE_ITEMS.find((item) => [
    item.nameKo,
    item.nameEn,
    `${item.nameKo} (${item.nameEn})`,
  ].some((name) => normalizedName(name) === key));
  return catalog?.nameEn ?? null;
}

const koreanNames = new Map(Object.entries(uniqueNameKo));
const englishNames = new Map([...koreanNames].map(([en, ko]) => [ko, en]));
const uniqueClasses = new Map(releaseCatalog.uniques.map(item => [item.nameEn, item.itemClass]));

function canonicalMarketUniqueName(value: string): string {
  return englishNames.get(value) ?? catalogUniqueName(value) ?? resolveUniqueForPob(value) ?? value;
}

function currentGear(state: Pob2BuildState, resolved: ResolvedSlot): EquippedGearSlot | null {
  if (!resolved.slotId) return null;
  if (resolved.slotId !== 'weapon' && resolved.slotId !== 'offhand') return state.gear[resolved.slotId];
  if (resolved.weaponSet === 2 && !state.weaponSet2) return null;
  if (resolved.weaponSet === 3 && (!hasThirdWeaponSet(state) || !state.weaponSet3)) return null;
  return gearInWeaponSet(state, resolved.weaponSet)[resolved.slotId];
}

function currentNames(item: EquippedGearSlot | null): Set<string> {
  if (!item) return new Set();
  const names = [item.nameKo, item.baseType];
  const resolvedUnique = catalogUniqueName(item.nameKo) ?? resolveUniqueForPob(item.nameKo);
  if (resolvedUnique) names.push(resolvedUnique);
  if (hasCurrentRawText(item) && item.rawText) {
    const parsed = parsePoe2ItemText(item.rawText);
    if (parsed) names.push(parsed.name, parsed.baseType);
  }
  return new Set(names.map(normalizedName).filter(Boolean));
}

function hasFullItemText(text: string): boolean {
  return /^(?:Item Class|아이템 종류)\s*:/im.test(text) && /^(?:Rarity|아이템 희귀도)\s*:/im.test(text);
}

function targetPayload(uniqueName: string | null, parsedBase: string | null, category: string | undefined): object {
  return {
    query: {
      status: { option: 'online' },
      ...(uniqueName ? { name: uniqueName } : parsedBase ? { type: parsedBase } : {}),
      ...(category ? { filters: { type_filters: { filters: { category: { option: category } } } } } : {}),
      stats: [{ type: 'and', filters: [] }],
    },
    sort: { price: 'asc' },
  };
}

function cheaperPayload(category: string, budgetEx: number): object {
  return {
    query: {
      status: { option: 'online' },
      filters: {
        type_filters: { filters: { category: { option: category } } },
        trade_filters: { filters: { price: { max: budgetEx, option: 'exalted' } } },
      },
      stats: [{ type: 'and', filters: [] }],
    },
    sort: { price: 'asc' },
  };
}

export function isUsableUniqueMarketSnapshot(
  market: UniqueMarketSnapshot | null | undefined,
  league: string,
  nowMs = Date.now(),
): market is UniqueMarketSnapshot {
  if (!market?.isLive || normalizedName(market.league) !== normalizedName(league)) return false;
  const updatedAt = Date.parse(market.updatedAt);
  if (!Number.isFinite(updatedAt)) return false;
  const ageMs = nowMs - updatedAt;
  return ageMs >= 0 && ageMs <= SHOP_GUIDE_PRICE_MAX_AGE_MS;
}

export function buildShopGuide(input: ShopGuideInput): ShopGuideResult {
  const level = Math.max(1, Math.min(100, Math.trunc(input.state.level || 1)));
  const budgetEx = input.budgetEx !== null && Number.isFinite(input.budgetEx)
    ? Math.max(0, input.budgetEx)
    : null;
  const candidateMarket = input.market;
  const usableMarket = isUsableUniqueMarketSnapshot(candidateMarket, input.league, input.nowMs)
    ? candidateMarket
    : null;
  const marketFresh = usableMarket !== null;
  const slots = activeGuideSlots(input.guide, level);

  const unresolved = slots.map((slot, guideOrder) => {
    const resolved = resolveInventorySlot(slot.inventory_id);
    const current = currentGear(input.state, resolved);
    const detail = (slot.additional_text ?? '').trim();
    const uniqueName = slot.unique_name?.trim() || null;
    const marketUniqueName = uniqueName ? canonicalMarketUniqueName(uniqueName) : null;
    const fullItem = detail && hasFullItemText(detail) ? parsePoe2ItemText(detail) : null;
    const targetName = uniqueName ?? fullItem?.name ?? (detail || '가이드 장비 안내');
    let comparison: ShopGuideComparison = 'manual_review';
    if (uniqueName) {
      const equippedNames = currentNames(current);
      comparison = equippedNames.has(normalizedName(uniqueName)) || equippedNames.has(normalizedName(marketUniqueName ?? undefined))
        ? 'equipped'
        : current && isEmptyGearSlot(current) ? 'empty' : 'different';
    } else if (fullItem) {
      comparison = current && hasCurrentRawText(current) && current.rawText?.trim() === detail
        ? 'equipped'
        : current && isEmptyGearSlot(current) ? 'empty' : 'different';
    }
    const price = marketUniqueName && usableMarket
      ? usableMarket.priceExByName[normalizedName(marketUniqueName)]
      : undefined;
    const priceEx = Number.isFinite(price) && (price ?? 0) > 0 ? price! : null;
    const targetClass = marketUniqueName && uniqueClasses.get(marketUniqueName);
    const category = resolved.slotId === 'offhand'
      ? targetClass ? tradeCategories[targetClass === 'Focii' ? 'Focus' : targetClass] : undefined
      : resolved.slotId ? SLOT_CATEGORY[resolved.slotId] : undefined;
    const exactPayloadKr = targetPayload(marketUniqueName ? koreanNames.get(marketUniqueName) ?? uniqueName : null, fullItem?.baseType ?? null, category);
    const exactPayloadGlobal = targetPayload(marketUniqueName, fullItem?.baseType ?? null, category);
    const hasSupportedSearch = Boolean(uniqueName || fullItem?.baseType || category);
    const currentName = !current || isEmptyGearSlot(current) ? '비어 있음' : current.nameKo || current.baseType;
    return {
      id: `${slot.inventory_id}:${guideOrder}`,
      guideOrder,
      inventoryId: slot.inventory_id,
      slotId: resolved.slotId,
      slotKo: resolved.slotId ? GEAR_SLOT_LABELS_KO[resolved.slotId] : slot.inventory_id === 'Jewellery' ? '장신구' : slot.inventory_id,
      targetName,
      targetDetail: detail,
      uniqueName,
      currentName,
      comparison,
      priceEx,
      category,
      tradeUrlKr: hasSupportedSearch ? officialTradeSearchUrl(input.league, exactPayloadKr, true) : null,
      tradeUrlGlobal: hasSupportedSearch ? officialTradeSearchUrl(input.league, exactPayloadGlobal, false) : null,
    };
  });

  unresolved.sort((a, b) => {
    const bucket = (item: typeof a) => item.comparison === 'equipped' ? 3 : item.priceEx !== null ? 0 : item.uniqueName ? 1 : 2;
    return bucket(a) - bucket(b)
      || (a.priceEx ?? Number.POSITIVE_INFINITY) - (b.priceEx ?? Number.POSITIVE_INFINITY)
      || a.guideOrder - b.guideOrder;
  });

  let remaining = budgetEx;
  let allocatedBudgetEx = 0;
  const items: ShopGuideItem[] = unresolved.map((item, index) => {
    const availableBeforeItem = remaining;
    let affordability: ShopGuideAffordability;
    let priorityReasonKo: string;
    if (item.comparison === 'equipped') {
      affordability = 'equipped';
      priorityReasonKo = '현재 장착 확인';
    } else if (budgetEx === null) {
      affordability = 'no_budget';
      priorityReasonKo = item.priceEx === null ? '가이드 순서 · 가격 직접 확인' : '참고가 확인';
    } else if (item.priceEx === null) {
      affordability = 'unknown';
      priorityReasonKo = '참고가 없음 · 거래소 직접 확인';
    } else if (remaining !== null && item.priceEx <= remaining) {
      affordability = 'within_budget';
      remaining = Number((remaining - item.priceEx).toFixed(9));
      allocatedBudgetEx = Number((allocatedBudgetEx + item.priceEx).toFixed(9));
      priorityReasonKo = '가격 확인된 고유 중 저가순 예산 배정';
    } else {
      affordability = 'over_budget';
      priorityReasonKo = '현재 남은 예산 초과';
    }
    const cheaperBudgetEx = availableBeforeItem ?? budgetEx;
    const needsCheaperSearch = item.comparison !== 'equipped'
      && cheaperBudgetEx !== null
      && cheaperBudgetEx > 0
      && item.category
      && (item.priceEx === null || item.priceEx > cheaperBudgetEx);
    const cheapPayload = needsCheaperSearch ? cheaperPayload(item.category!, cheaperBudgetEx!) : null;
    return {
      id: item.id,
      guideOrder: item.guideOrder,
      inventoryId: item.inventoryId,
      slotId: item.slotId,
      slotKo: item.slotKo,
      targetName: item.targetName,
      targetDetail: item.targetDetail,
      uniqueName: item.uniqueName,
      currentName: item.currentName,
      comparison: item.comparison,
      priceEx: item.priceEx,
      affordability,
      priority: index + 1,
      priorityReasonKo,
      tradeUrlKr: item.tradeUrlKr,
      tradeUrlGlobal: item.tradeUrlGlobal,
      cheaperTradeUrlKr: cheapPayload ? officialTradeSearchUrl(input.league, cheapPayload, true) : null,
      cheaperTradeUrlGlobal: cheapPayload ? officialTradeSearchUrl(input.league, cheapPayload, false) : null,
    };
  });

  return {
    guideName: input.guide.name,
    level,
    league: input.league,
    budgetEx,
    allocatedBudgetEx,
    remainingBudgetEx: remaining,
    marketFresh,
    marketSource: usableMarket?.source ?? null,
    marketUpdatedAt: usableMarket?.updatedAt ?? null,
    items,
  };
}
