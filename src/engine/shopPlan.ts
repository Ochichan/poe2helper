import { GEAR_SLOT_LABELS_KO } from '../data/poe2ItemCatalog';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import type { MarketRatesPayload } from '../types/poe2';
import type { ListingCandidate } from './listingSearch';
import { equipActiveSlot } from './activeGear';
import { SLOT_TO_TRADE_CATEGORY, type TradeWeightObjective } from './buildTradeEngine';
import { tradeCategories } from './craftCatalog';
import { calculatePob2Build, resolveEffectiveGear } from './pob2Engine';
import { emptyGearSlot, isEmptyGearSlot } from './pobItemText';
import { translateModLineToPob } from './pobKoToEn';
import { officialTradeSearchUrl } from './tradeEngine';

export function liveDivineRate(market: MarketRatesPayload, league: string, now = Date.now()): number | null {
  if (!market?.isLive || market.league !== league || market.awaitingQuotes) return null;
  const age = now - Date.parse(market.updatedAt);
  const rate = market.items.find(item => item.id === 'divine')?.priceEx;
  return age >= 0 && age <= 86_400_000 && rate && Number.isFinite(rate) && rate > 0 ? rate : null;
}

export type ShopCurrency = 'Ex' | 'Div';
export interface ShopBudget { amount: number; currency: ShopCurrency }

export function convertedBudget({ amount, currency }: ShopBudget, rate: number | null) {
  const result = currency === 'Ex' ? amount : amount * (rate ?? 0);
  return Number.isFinite(result) && result >= 1e-9 && result <= Number.MAX_SAFE_INTEGER ? Number(result.toFixed(9)) : null;
}

/** Use the same current conversion for quotes and budget. Unpriced quotes remain in local storage. */
export function priceListings(listings: readonly ListingCandidate[], rate: number | null): ListingCandidate[] {
  return listings.flatMap(item => {
    if (item.priceDivine === undefined) return [item];
    const priceEx = convertedBudget({ amount: item.priceDivine, currency: 'Div' }, rate);
    return priceEx === null ? [] : [{ ...item, priceEx }];
  });
}

export const shopStats = {
  fire: ['화염 저항 %', 'pseudo.pseudo_total_fire_resistance'],
  cold: ['냉기 저항 %', 'pseudo.pseudo_total_cold_resistance'],
  lightning: ['번개 저항 %', 'pseudo.pseudo_total_lightning_resistance'],
  chaos: ['카오스 저항 %', 'pseudo.pseudo_total_chaos_resistance'],
  str: ['힘', 'pseudo.pseudo_total_strength'],
  dex: ['민첩', 'pseudo.pseudo_total_dexterity'],
  int: ['지능', 'pseudo.pseudo_total_intelligence'],
  life: ['최대 생명력', 'pseudo.pseudo_total_life'],
  es: ['최대 에너지 보호막', 'pseudo.pseudo_total_energy_shield'],
  move: ['이동 속도 %', 'pseudo.pseudo_increased_movement_speed'],
  spell: ['주문 피해 %', 'explicit.stat_2974417149'],
  physical: ['물리 피해 증가 %', 'explicit.stat_1509134228'],
  attack: ['공격 속도 %', 'explicit.stat_681332047'],
  attackLocal: ['공격 속도 % (무기)', 'explicit.stat_210067635'],
  cast: ['시전 속도 %', 'explicit.stat_2891184298'],
} as const;
export type ShopStat = keyof typeof shopStats;
export type ShopMinimums = Partial<Record<ShopStat, number>>;
const elements = ['fire', 'cold', 'lightning'] as const;
const attributes = ['str', 'dex', 'int'] as const;

// Match whole, unconditional lines only. A resistance cap, penetration, or minion mod
// must never become a minimum for the player.
export function displayedShopMods(lines: readonly string[]) {
  const values = { fire: 0, cold: 0, lightning: 0, chaos: 0, str: 0, dex: 0, int: 0, life: 0, move: 0, attack: 0, cast: 0, spell: 0, physical: 0 };
  for (const raw of lines) {
    const line = translateModLineToPob(raw.trim()).text.trim().toLowerCase();
    const res = line.match(/^([+-]?\d+)% to (all elemental|(?:fire|cold|lightning|chaos)(?: and (?:fire|cold|lightning|chaos))?) resistances?$/);
    const attr = line.match(/^([+-]?\d+) to (all attributes|(?:strength|dexterity|intelligence)(?: and (?:strength|dexterity|intelligence))?)$/);
    if (res) {
      for (const key of [...elements, 'chaos'] as const) {
        if ((key !== 'chaos' && res[2] === 'all elemental') || res[2].includes(key)) values[key] += Number(res[1]);
      }
    } else if (attr) {
      for (const key of attributes) {
        if (attr[2] === 'all attributes' || attr[2].includes(key)) values[key] += Number(attr[1]);
      }
    } else {
      const inc = line.match(/^(\d+)% increased (attack speed|cast speed|spell damage|physical damage)$/);
      if (inc) {
        const key = inc[2].split(' ')[0] as 'attack' | 'cast' | 'spell' | 'physical';
        values[key] += Number(inc[1]);
      }
      values.life += Number(line.match(/^([+-]?\d+) to maximum life$/)?.[1] ?? 0);
      values.move += Number(line.match(/^(\d+)% increased movement speed$/)?.[1] ?? 0);
    }
  }
  return values;
}

export interface ShopPlanRow {
  slot: GearSlotId;
  category: string;
  current: string;
  reason: string;
  minimums: ShopMinimums;
  priority: number;
  unique: boolean;
}

function categoryFor(item: EquippedGearSlot, bundle?: LoadedPob2Bundle | null) {
  const base = item.baseType.trim().toLowerCase();
  const kind = bundle?.gems.releaseWeaponClasses?.[base] ?? bundle?.gems.weaponTypesByBase?.[base] ?? item.itemClass ?? '';
  if (kind === 'Warstaff') return 'weapon.warstaff';
  if (kind === 'Buckler') return 'armour.buckler';
  if (kind === 'TowerShield' || kind === 'Targe' || kind === 'CrestShield') return 'armour.shield';
  if (Object.hasOwn(tradeCategories, kind)) return tradeCategories[kind];
  const probe = `${kind} ${item.baseType} ${item.rawText ?? ''}`;
  if (item.slotId === 'offhand') {
    if (/\bquivers?\b|화살통/i.test(probe)) return 'armour.quiver';
    if (/\bfocus\b|\bfoci\b|집중구/i.test(probe)) return 'armour.focus';
    if (/\bbuckler\b|버클러/i.test(probe)) return 'armour.buckler';
    if (/\bshields?\b|방패/i.test(probe)) return 'armour.shield';
  }
  if (item.slotId === 'weapon') {
    if (/\bquartersta(?:ff|ves)\b|\bwarstaff\b|육척봉/i.test(probe)) return 'weapon.warstaff';
    if (/\bcrossbows?\b|석궁|쇠뇌/i.test(probe)) return 'weapon.crossbow';
    if (/\bbows?\b|활/i.test(probe)) return 'weapon.bow';
    if (/\bwands?\b|마법봉/i.test(probe)) return 'weapon.wand';
    if (/\bsceptres?\b|셉터/i.test(probe)) return 'weapon.sceptre';
    if (/\bstaves\b|\bstaff\b|지팡이/i.test(probe)) return 'weapon.staff';
    if (/\bspears?\b|창/i.test(probe)) return 'weapon.spear';
    if (/\bdaggers?\b|단검/i.test(probe)) return 'weapon.dagger';
    if (/\bclaws?\b|클로/i.test(probe)) return 'weapon.claw';
    if (/\bflails?\b|도리깨/i.test(probe)) return 'weapon.flail';
    if (/\btalismans?\b|부적/i.test(probe)) return 'weapon.talisman';
    if (/two[ -]?hand(?:ed)?\s+mace|양손\s*철퇴/i.test(probe)) return 'weapon.twomace';
    if (/one[ -]?hand(?:ed)?\s+mace|\bmaces?\b|철퇴/i.test(probe)) return 'weapon.onemace';
    if (/two[ -]?hand(?:ed)?\s+sword|양손\s*검/i.test(probe)) return 'weapon.twosword';
    if (/one[ -]?hand(?:ed)?\s+sword|\bswords?\b|검/i.test(probe)) return 'weapon.onesword';
    if (/two[ -]?hand(?:ed)?\s+axe|양손\s*도끼/i.test(probe)) return 'weapon.twoaxe';
    if (/one[ -]?hand(?:ed)?\s+axe|\baxes?\b|도끼/i.test(probe)) return 'weapon.oneaxe';
  }
  return SLOT_TO_TRADE_CATEGORY[item.slotId];
}

export function inferSlotTradeCategory(
  slotId: GearSlotId,
  state: Pob2BuildState,
  bundle?: LoadedPob2Bundle | null,
): string {
  const item = resolveEffectiveGear(state)[slotId];
  if (!item || isEmptyGearSlot(item)) return SLOT_TO_TRADE_CATEGORY[slotId];
  return categoryFor(item, bundle);
}

export interface ShopNativeResists {
  /** Uncapped total resistance (`Resist + max(0, ResistOverCap)`) so overcap lowers replacement minimums. */
  fireResPct?: number | null;
  coldResPct?: number | null;
  lightningResPct?: number | null;
  chaosResPct?: number | null;
  /** Optional capped resistance (`Resist`) used as the default preservation target when no explicit floor is set. */
  fireResCappedPct?: number | null;
  coldResCappedPct?: number | null;
  lightningResCappedPct?: number | null;
  chaosResCappedPct?: number | null;
}

export function createShopPlan(
  bundle: LoadedPob2Bundle, state: Pob2BuildState, report: Pob2CalcReport,
  objective: TradeWeightObjective, minEleResPct?: number,
  nativeResists?: ShopNativeResists | null,
  minChaosResPct?: number,
): ShopPlanRow[] {
  const gear = resolveEffectiveGear(state);
  const complete = report.calculation.completeDpsAvailable && bundle.tree.version !== '1_0' && state.patchMode !== '1.0';
  const attack = report.activeSkill?.isAttack;
  const slots = Object.keys(GEAR_SLOT_LABELS_KO) as GearSlotId[];
  return slots.map((slot): ShopPlanRow => {
    const item = gear[slot];
    const empty = isEmptyGearSlot(item);
    const unique = item.rarity === 'unique' || /^(?:Rarity:\s*unique|아이템 희귀도:\s*고유)\s*$/im.test(item.rawText ?? '');
    const mods = displayedShopMods(empty ? [] : item.modLines);
    const minimums: ShopMinimums = {};
    const requireMin = (key: ShopStat, n: number) => {
      if (Number.isFinite(n) && n > 0) minimums[key] = Math.ceil(n);
    };
    if (complete) {
      // Leave the edited character untouched. The empty-slot estimate includes
      // overcapped resists, socket losses and the active weapon set.
      const without = equipActiveSlot(state, slot, emptyGearSlot(slot, []));
      if (slot === 'amulet') without.anointedNodeId = null;
      const stripped = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, without);
      for (const key of elements) {
        const field = `${key}ResPct` as const;
        requireMin(key, (minEleResPct ?? report[field]) - stripped[field]);
      }
      if (minChaosResPct !== undefined) {
        requireMin('chaos', minChaosResPct - stripped.chaosResPct);
      } else {
        requireMin('chaos', mods.chaos);
      }
      requireMin('str', Math.min(report.reqStr, report.str) - stripped.str);
      requireMin('dex', Math.min(report.reqDex, report.dex) - stripped.dex);
      requireMin('int', Math.min(report.reqInt, report.int) - stripped.int);
    } else {
      for (const key of elements) {
        const cur = nativeResists?.[`${key}ResPct`];
        if (typeof cur === 'number' && Number.isFinite(cur)) {
          const capped = nativeResists?.[`${key}ResCappedPct`];
          const defaultTarget = typeof capped === 'number' && Number.isFinite(capped) ? capped : Math.min(cur, 75);
          const target = minEleResPct ?? defaultTarget;
          requireMin(key, mods[key] + (target - cur));
        } else {
          requireMin(key, mods[key]);
        }
      }
      const curChaos = nativeResists?.chaosResPct;
      if (typeof curChaos === 'number' && Number.isFinite(curChaos)) {
        if (minChaosResPct !== undefined) {
          requireMin('chaos', mods.chaos + (minChaosResPct - curChaos));
        } else {
          const cappedChaos = nativeResists?.chaosResCappedPct;
          const defaultTarget =
            typeof cappedChaos === 'number' && Number.isFinite(cappedChaos) ? cappedChaos : Math.min(curChaos, 75);
          requireMin('chaos', mods.chaos + (defaultTarget - curChaos));
        }
      } else {
        requireMin('chaos', mods.chaos);
      }
      for (const key of attributes) requireMin(key, mods[key]);
    }

    const category = categoryFor(item, bundle);
    const offensive = slot === 'weapon' || (attack && (slot === 'gloves' || category === 'armour.quiver'))
      || (attack === false && category === 'armour.focus');
    const defensive = slot === 'body_armour' || slot === 'helmet' || slot === 'belt';
    const es = item.energyShield ?? 0;
    const reasons: string[] = [];
    let priority = 0;
    if (empty && slot !== 'offhand') { priority += 50; reasons.push('빈 부위'); }
    if (slot === 'boots') {
      requireMin('move', Math.max(25, mods.move));
      if (mods.move < 25) { priority += 16; reasons.push('이동 속도 보강'); }
    }
    if (offensive && objective !== 'ehp') {
      priority += objective === 'dps' ? 36 : 15;
      if (slot === 'weapon') priority += 8;
      if (attack) {
        requireMin(slot === 'weapon' ? 'attackLocal' : 'attack', Math.max(10, mods.attack));
        if (slot === 'weapon') requireMin('physical', mods.physical);
        reasons.push('공격 속도 우선');
      } else if (attack === false && (mods.spell > 0 || /wand|staff|focus/.test(category))) {
        requireMin('spell', Math.max(40, mods.spell));
        requireMin('cast', mods.cast);
        reasons.push('주문 피해 우선');
      } else reasons.push('주력 장비 점검');
    } else if (slot !== 'weapon' && slot !== 'offhand') {
      if (defensive) priority += objective === 'ehp' ? 22 : 6;
      if (es > 0 && !mods.life) {
        requireMin('es', es);
        reasons.push('장비 보호막 유지');
      } else {
        const target = objective === 'ehp' ? 90 : 60;
        requireMin('life', Math.max(mods.life, target));
        if (mods.life < target) {
          priority += Math.round((target - mods.life) / 6);
          reasons.push('생명력 보강');
        }
      }
    }
    if (unique) { priority -= 80; reasons.unshift('고유 효과 확인 필요'); }
    if (!reasons.length) {
      const labels = Object.keys(minimums).map(key => shopStats[key as ShopStat][0].replace(' %', ''));
      reasons.push(labels.length ? labels.slice(0, 2).join(' · ') + ' 확인' : '현재 옵션 확인');
    }
    return { slot, category, current: empty ? '비어 있음' : item.nameKo || item.baseType,
      minimums, reason: reasons.join(' · '), priority, unique };
  }).sort((a, b) => b.priority - a.priority);
}

export function shopTradeUrl(
  league: string, row: Pick<ShopPlanRow, 'category' | 'minimums'>, budget: ShopBudget, korean: boolean, instant = true,
): string {
  if (!(budget.amount > 0 && Number.isFinite(budget.amount))) throw new Error('검색 예산을 확인하세요.');
  const useEquipmentEsFilter = row.category.startsWith('armour.') && row.category !== 'armour.quiver';
  const equipmentEsMin =
    useEquipmentEsFilter && row.minimums.es && row.minimums.es > 0 && Number.isFinite(row.minimums.es)
      ? row.minimums.es
      : null;
  const filters = (Object.keys(shopStats) as ShopStat[]).flatMap(key => {
    if (key === 'es' && equipmentEsMin !== null) return [];
    const min = row.minimums[key];
    return min && min > 0 && Number.isFinite(min) ? [{ id: shopStats[key][1], value: { min }, disabled: false }] : [];
  });
  return officialTradeSearchUrl(league, {
    query: {
      status: { option: instant ? 'securable' : 'online' },
      stats: [{ type: 'and', filters }],
      filters: {
        type_filters: { filters: { category: { option: row.category } } },
        ...(equipmentEsMin !== null ? { equipment_filters: { filters: { es: { min: equipmentEsMin } } } } : {}),
        trade_filters: { filters: { price: { max: budget.amount, option: budget.currency === 'Div' ? 'divine' : 'exalted' } } },
      },
    },
    sort: { price: 'asc' },
  }, korean);
}

// Price caps for three alternative searches in one shopping trip. Never round
// upwards past the user's budget. Very small budgets are used one slot at a time.
export function splitShopBudget(budget: ShopBudget): ShopBudget[] {
  const cents = Math.floor(budget.amount * 100 + 1e-8);
  if (cents < 5) return [budget];
  const second = Math.floor(cents * 0.3);
  const third = Math.floor(cents * 0.2);
  return [cents - second - third, second, third].map(part => ({ ...budget, amount: part / 100 }));
}
