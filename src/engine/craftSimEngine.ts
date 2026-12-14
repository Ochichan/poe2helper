import { FORGEMARK_MATERIALS } from '../data/reforgeData';
import type { CraftBase, CraftDb, CraftMod } from '../types/craftDb';
import type { GearSlotId } from '../types/pob2';
import type { BloodvialId } from '../types/poe2';
import { detectItemCategory } from './itemParser';
import { resolveForgemarkMaterial } from './reforgeEngine';
import { binomialWilsonInterval, type ProbabilityInterval } from './craftStatistics';

export const CRAFT_PROVENANCE_BADGE_KO =
  '1.0 mods_by_base 확정 풀 · PoB2 레벨 감쇠 가중치 모델 (서버 실가중치 미공개 — 전략 비교용)';

export interface CraftItem {
  baseId: string;
  ilvl: number;
  rarity: 'Normal' | 'Magic' | 'Rare';
  mods: { modId: string; lines: string[]; fractured: boolean }[];
  corrupted: boolean;
  corruption: string | null;
  enchant: string[];
  quality: number;
  sockets: number;
  spent: Record<string, number>;
}
export type CraftAction =
  | 'transmute'
  | 'augment'
  | 'regal'
  | 'exalt'
  | 'chaos'
  | 'annul'
  | 'divine'
  | 'vaal'
  | 'essence'
  | 'forgemark'
  | 'fracture';
export interface CraftStep {
  action: CraftAction;
  tier?: 'normal' | 'greater' | 'perfect';
  omen?: 'prefix' | 'suffix' | 'whittling';
  essenceId?: string;
  vial?: BloodvialId;
  markedModId?: string;
}
export interface CraftPlan {
  item: CraftItem;
  steps: CraftStep[];
  targetModIds: string[];
  trials: number;
  seed: number;
  prices?: Record<string, number>;
  customWeights?: Record<string, number>;
}
export interface CraftResult {
  trials: number; hits: number; hitProbability: number; expectedAttempts: number | null;
  averageSpent: Record<string, number>; expectedCostEx: number | null; missingPrices: string[]; invalidTrials: number;
  confidence95: ProbabilityInterval;
  stoppingReason: 'trials-completed';
}
export type CraftStepResult = { ok: true; item: CraftItem } | { ok: false; error: string };

export function createCraftItem(baseId: string, ilvl: number): CraftItem {
  if (!Number.isInteger(ilvl) || ilvl < 1 || ilvl > 100) throw new Error('아이템 레벨은 1~100이어야 합니다.');
  return { baseId, ilvl, rarity: 'Normal', mods: [], corrupted: false, corruption: null, enchant: [], quality: 0, sockets: 0, spent: {} };
}

export function isCraftBase(base: CraftBase): boolean {
  return !base.hidden && !['Transcendent Limb', 'Fishing Rod'].includes(base.slot)
    && !(base.slot === 'Jewel' && !['Ruby', 'Emerald', 'Sapphire', 'Diamond'].includes(base.nameEn))
    && !/Unique\d|Demigods/i.test(base.id);
}

export function specialCraftBase(base: CraftBase): boolean {
  return ['Jewel', 'Flask', 'Charm', 'Waystone'].includes(base.slot);
}
export function affixesPerSide(base: CraftBase): number {
  if (base.slot === 'Flask' || base.slot === 'Charm') return 1;
  return base.slot === 'Jewel' ? 2 : 3;
}
export function supportedCraftAction(base: CraftBase, action: CraftAction): boolean {
  if (base.probabilityModel === 'unavailable') return false;
  if (!specialCraftBase(base)) return true;
  if (action === 'vaal' || action === 'essence' || action === 'forgemark' || action === 'fracture') return false;
  return affixesPerSide(base) !== 1 || !['regal', 'exalt', 'chaos'].includes(action);
}

export function craftGearSlot(base: CraftBase): GearSlotId {
  const slots: Record<string, GearSlotId> = { Ring: 'ring_1', Amulet: 'amulet', Belt: 'belt', Helmet: 'helmet', Gloves: 'gloves',
    Boots: 'boots', 'Body Armour': 'body_armour', Shield: 'offhand', Focus: 'offhand', Quiver: 'offhand' };
  return slots[base.slot] ?? 'weapon';
}

export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = createSeededRng;
type Random = () => number;

interface Pool {
  base: CraftBase;
  all: CraftMod[];
  levels: Map<number, CraftMod[]>;
  corrupted: CraftDb['corruptionMods'];
  essenceChoices: Map<string, CraftMod[]>;
}
interface Index {
  bases: Map<string, CraftBase>;
  mods: Map<string, CraftMod>;
  pools: Map<string, Pool>;
  essences: Map<string, CraftDb['essences'][number]>;
}
const indexes = new WeakMap<CraftDb, Index>();
function index(db: CraftDb): Index {
  let idx = indexes.get(db);
  if (!idx) {
    const typedEssenceMods = (db.essenceOnlyMods ?? []).filter(
      (m): m is CraftMod => m.type === 'Prefix' || m.type === 'Suffix',
    );
    idx = {
      bases: new Map(db.bases.map(b => [b.id, b])),
      mods: new Map([...db.mods, ...(db.specialMods ?? []), ...typedEssenceMods].map(m => [m.id, m])),
      essences: new Map(db.essences.map(e => [e.id, e])),
      pools: new Map(),
    };
    indexes.set(db, idx);
  }
  return idx;
}

export function getCraftDbBase(db: CraftDb, baseId: string): CraftBase | undefined {
  return index(db).bases.get(baseId);
}

export function getCraftDbMod(db: CraftDb, modId: string): CraftMod | undefined {
  return index(db).mods.get(modId);
}

export function modSeriesKey(mod: Pick<CraftMod, 'id' | 'type' | 'group' | 'lines' | 'statOrder'>, hasExactPool: boolean): string {
  const releaseSeries = mod.lines.map(line => line.toLowerCase()
    .replace(/\(?[+-]?\d+(?:\.\d+)?(?:\s*(?:-|~|–|to)\s*[+-]?\d+(?:\.\d+)?)?\)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim()).join('\n');
  return mod.type + '/' + (hasExactPool ? `${mod.group}/${releaseSeries || mod.id}` : mod.statOrder.join(','));
}

function poolFor(db: CraftDb, baseId: string): Pool | undefined {
  const idx = index(db);
  const existing = idx.pools.get(baseId);
  if (existing) return existing;
  const base = idx.bases.get(baseId);
  if (!base || !isCraftBase(base)) return undefined;
  const tags = new Set(base.tags);
  function allowed(mod: Pick<CraftMod, 'weightKey' | 'weightVal'>) {
    const i = mod.weightKey.findIndex(key => tags.has(key));
    return i >= 0 && mod.weightVal[i] > 0;
  }
  const source = specialCraftBase(base) ? (db.specialMods ?? []).filter(m => m.slot === base.slot) : db.mods;
  const exactIds = base.poolModIds ? new Set(base.poolModIds) : null;
  const all = source.filter(mod => exactIds ? exactIds.has(mod.id) : allowed(mod)).map(m => ({ ...m }));
  const series = new Map<string, CraftMod[]>();
  for (const mod of all) {
    const key = modSeriesKey(mod, Boolean(base.poolModIds));
    const list = series.get(key) ?? [];
    list.push(mod); series.set(key, list);
  }
  for (const list of series.values()) {
    list.sort((a, b) => b.level - a.level);
    list.forEach((mod, i) => {
      mod.tier = list[i - 1]?.level === mod.level || list[i + 1]?.level === mod.level ? null : i + 1;
    });
  }
  const pool: Pool = { base, all, levels: new Map(), essenceChoices: new Map(), corrupted: db.corruptionMods.filter(allowed) };
  idx.pools.set(baseId, pool);
  return pool;
}

export function eligibleCraftMods(db: CraftDb, baseId: string, ilvl: number): CraftMod[] {
  const pool = poolFor(db, baseId);
  if (!pool || !Number.isInteger(ilvl) || ilvl < 1 || ilvl > 100) return [];
  let found = pool.levels.get(ilvl);
  if (!found) { found = pool.all.filter(m => m.level <= ilvl); pool.levels.set(ilvl, found); }
  return found;
}

function essenceSlot(base: CraftBase): string {
  if (base.tags.includes('buckler') || base.itemClass === 'Buckler') return 'Buckler';
  if (base.tags.includes('targe') || base.itemClass === 'Targe') return 'Targe';
  if (base.tags.includes('crest') || base.itemClass === 'CrestShield') return 'CrestShield';
  if (base.itemClass === 'TowerShield' || (base.slot === 'Shield' && base.tags.includes('str_shield'))) return 'TowerShield';
  if (base.subType === 'Warstaff' || base.itemClass === 'Warstaff') return 'Warstaff';
  if (base.itemClass === 'TrapTool') return 'TrapTool';
  return base.slot;
}

function resolveEssenceMod(db: CraftDb, base: CraftBase, id: string): CraftMod[] {
  const direct = index(db).mods.get(id);
  if (direct) return [direct];
  const display = db.essenceOnlyMods.find(m => m.id === id)?.lines[0];
  if (!display) return [];
  if (id.startsWith('EssenceDisplayAttributes')) {
    const lines = ['Strength', 'Dexterity', 'Intelligence'].map(attr => display.replace('Strength, Dexterity or Intelligence', attr));
    return db.mods.filter(m => m.lines.length === 1 && lines.includes(m.lines[0]));
  }
  if (id.startsWith('EssenceDisplayDefences')) {
    // The guaranteed local defence mod follows the defences on the selected base.
    const range = display.split('%')[0] + '% increased ';
    const defences = ['Armour', 'Evasion', 'EnergyShield'].filter(k => base.armour[k] > 0)
      .map(k => k === 'EnergyShield' ? 'Energy Shield' : k);
    const defenceLabel = defences.length === 1 && defences[0] === 'Evasion'
      ? 'Evasion Rating'
      : defences.length === 3
        ? 'Armour, Evasion and Energy Shield'
        : defences.join(' and ');
    const line = range + defenceLabel;
    return (poolFor(db, base.id)?.all ?? []).filter(m => m.lines.length === 1 && m.lines[0] === line);
  }
  return [];
}

function essenceChoices(db: CraftDb, base: CraftBase, essence: CraftDb['essences'][number]): CraftMod[] {
  const pool = poolFor(db, base.id);
  const id = essence.mods[essenceSlot(base)];
  if (!pool || !id) return [];
  const cached = pool.essenceChoices.get(id);
  if (cached) return cached;
  const options = resolveEssenceMod(db, base, id);
  pool.essenceChoices.set(id, options);
  return options;
}

export function resolveEssenceChoices(db: CraftDb, base: CraftBase, essence: CraftDb['essences'][number]): CraftMod[] {
  return essenceChoices(db, base, essence);
}

export function availableEssences(db: CraftDb, base: CraftBase): CraftDb['essences'] {
  return db.essences.filter(e => !!e.mods[essenceSlot(base)] && essenceChoices(db, base, e).length > 0);
}

const RANGE = /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g;
function rollLines(lines: string[], random: Random): string[] {
  return lines.map(line => line.replace(RANGE, (_, low: string, high: string) => {
    const scale = 10 ** Math.max(low.split('.')[1]?.length ?? 0, high.split('.')[1]?.length ?? 0);
    const min = Math.round(Number(low) * scale);
    const max = Math.round(Number(high) * scale);
    return String((min + Math.floor(random() * (max - min + 1))) / scale);
  }));
}

/** Deterministic target preview for 1.0 pools whose eligibility is known but roll odds are not. */
export function createCraftTargetPreview(db: CraftDb, baseId: string, ilvl: number, targetModIds: readonly string[]): CraftItem {
  const item = createCraftItem(baseId, ilvl);
  item.rarity = 'Rare';
  const eligible = new Map(eligibleCraftMods(db, baseId, ilvl).map(mod => [mod.id, mod]));
  const groups = new Set<string>();
  const sides = { Prefix: 0, Suffix: 0 };
  const base = index(db).bases.get(baseId);
  if (!base) throw new Error('알 수 없는 베이스입니다.');
  for (const id of targetModIds) {
    const mod = eligible.get(id);
    if (!mod) throw new Error(`이 베이스·아이템 레벨에서 생성할 수 없는 목표 옵션: ${id}`);
    if (groups.has(mod.group) || ++sides[mod.type] > affixesPerSide(base)) {
      throw new Error('같이 장착할 수 없는 목표 옵션 조합입니다.');
    }
    groups.add(mod.group);
    item.mods.push({ modId: id, lines: rollLines(mod.lines, () => 0.5), fractured: false });
  }
  return item;
}

const CURRENCY: Record<CraftAction, string> = {
  transmute: 'Orb of Transmutation', augment: 'Orb of Augmentation', regal: 'Regal Orb', exalt: 'Exalted Orb', chaos: 'Chaos Orb',
  annul: 'Orb of Annulment', divine: 'Divine Orb', vaal: 'Vaal Orb', essence: '', forgemark: '', fracture: 'Fracturing Orb',
};
const RARITY: Partial<Record<CraftAction, CraftItem['rarity']>> = {
  transmute: 'Normal', augment: 'Magic', regal: 'Magic', exalt: 'Rare', chaos: 'Rare', forgemark: 'Rare', fracture: 'Rare',
};
const OMEN: Partial<Record<CraftAction, string>> = { chaos: 'Erasure', exalt: 'Exaltation', annul: 'Annulment' };

function pick<T>(items: T[], random: Random): T | undefined {
  return items[Math.floor(random() * items.length)];
}

// PoB encodes spawn eligibility, not drop weights. This explicit approximation gives
// high-level tiers less weight; it is used for every modeled chance and cost.
export function resolveCraftModWeight(
  mod: Pick<CraftMod, 'id' | 'group' | 'level'>,
  customWeights?: Readonly<Record<string, number>>,
): number {
  if (customWeights) {
    const byId = customWeights[mod.id];
    if (typeof byId === 'number' && Number.isFinite(byId) && byId >= 0) return byId;
    const byGroup = customWeights[mod.group];
    if (typeof byGroup === 'number' && Number.isFinite(byGroup) && byGroup >= 0) return byGroup;
  }
  return 1 / (1 + Math.floor(mod.level / 10));
}

function pickWeighted(
  mods: CraftMod[],
  random: Random,
  customWeights?: Readonly<Record<string, number>>,
): CraftMod | undefined {
  if (!mods.length) return undefined;
  const total = mods.reduce((sum, m) => sum + resolveCraftModWeight(m, customWeights), 0);
  if (total <= 0) return undefined;
  let mass = random() * total;
  for (const m of mods) {
    mass -= resolveCraftModWeight(m, customWeights);
    if (mass <= 0) return m;
  }
  return mods.at(-1);
}

export function executeCraftStepRaw(
  db: CraftDb,
  original: CraftItem,
  step: CraftStep,
  random: Random,
  customWeights?: Readonly<Record<string, number>>,
): CraftItem {
  const ctx = poolFor(db, original.baseId);
  if (!ctx) throw new Error('이 베이스는 일반 장비 제작을 지원하지 않습니다.');
  if (original.corrupted) throw new Error('타락한 아이템은 추가 제작할 수 없습니다.');
  if (!Object.hasOwn(CURRENCY, step.action)) throw new Error('지원하지 않는 제작 단계입니다.');
  const { action, tier = 'normal' } = step;
  if (!supportedCraftAction(ctx.base, action) || (specialCraftBase(ctx.base) && (tier !== 'normal' || step.omen))) {
    throw new Error('이 아이템에서 검증된 기본 화폐만 사용할 수 있습니다.');
  }
  if (RARITY[action] && RARITY[action] !== original.rarity) throw new Error('이 화폐를 사용할 수 있는 희귀도가 아닙니다.');
  if (tier !== 'normal' && (!['greater', 'perfect'].includes(tier) || !['transmute', 'augment', 'regal', 'exalt', 'chaos'].includes(action))) {
    throw new Error('이 공정에는 상위 화폐가 없습니다.');
  }
  if (step.omen) {
    if (step.omen === 'whittling') {
      if (action !== 'chaos') throw new Error('깎아내기 징조(Omen of Whittling)는 카오스 오브에만 사용할 수 있습니다.');
    } else if (!OMEN[action] || !['prefix', 'suffix'].includes(step.omen)) {
      throw new Error('이 공정에는 선택한 징조가 적용되지 않습니다.');
    }
  }
  const idx = index(db);
  const item = { ...original, mods: original.mods.slice(), spent: { ...original.spent } };
  const base = ctx.base;
  const eligible = eligibleCraftMods(db, base.id, item.ilvl);
  const early = action === 'transmute' || action === 'augment';
  const floor = tier === 'greater' ? (early ? 44 : 35) : tier === 'perfect' ? (early ? 70 : 50) : 0;
  const side = step.omen === 'prefix' ? 'Prefix' : step.omen === 'suffix' ? 'Suffix' : null;
  let currency = (tier === 'greater' ? 'Greater ' : tier === 'perfect' ? 'Perfect ' : '') + CURRENCY[action];
  const definition = (entry: CraftItem['mods'][number]) => {
    const m = idx.mods.get(entry.modId);
    if (!m) throw new Error('원본 옵션을 찾을 수 없습니다.');
    return m;
  };
  function fits(mod: CraftMod, excluding?: CraftItem['mods'][number]) {
    const defs = item.mods.filter(entry => entry !== excluding).map(definition);
    const limit = item.rarity === 'Magic' ? 1 : affixesPerSide(base);
    return !defs.some(m => m.group === mod.group) && defs.filter(m => m.type === mod.type).length < limit;
  }
  function add(mod: CraftMod | undefined, fractured = false) {
    if (!mod) throw new Error('아이템 레벨, 옵션 그룹 또는 접두·접미 제한에 맞는 후보가 없습니다.');
    item.mods.push({ modId: mod.id, lines: rollLines(mod.lines, random), fractured });
  }
  function roll(filter: (m: CraftMod) => boolean = () => true, fracture = false) {
    const existing = item.mods.map(definition);
    const groups = new Set(existing.map(m => m.group));
    const limit = item.rarity === 'Magic' ? 1 : affixesPerSide(base);
    const pre = existing.filter(m => m.type === 'Prefix').length;
    const suf = existing.length - pre;
    add(pickWeighted(eligible.filter(m => m.level >= floor && !groups.has(m.group) &&
      (m.type === 'Prefix' ? pre : suf) < limit && filter(m)), random, customWeights), fracture);
  }
  function remove(target = side) {
    const mutable = item.mods.filter(m => !m.fractured && (!target || definition(m).type === target));
    const chosen = pick(mutable, random);
    if (!chosen) throw new Error('제거할 수 있는 옵션이 없습니다.');
    item.mods.splice(item.mods.indexOf(chosen), 1);
  }
  function removeLowestLevel() {
    const mutable = item.mods.filter(m => !m.fractured);
    if (!mutable.length) throw new Error('제거할 수 있는 옵션이 없습니다.');
    let minLevel = Infinity;
    for (const entry of mutable) {
      const lvl = definition(entry).level;
      if (lvl < minLevel) minLevel = lvl;
    }
    const lowest = mutable.filter(entry => definition(entry).level === minLevel);
    const chosen = pick(lowest, random);
    if (!chosen) throw new Error('제거할 수 있는 옵션이 없습니다.');
    item.mods.splice(item.mods.indexOf(chosen), 1);
  }
  switch (action) {
    case 'transmute':
    case 'augment':
    case 'regal':
    case 'exalt':
      if (action === 'regal') item.rarity = 'Rare';
      if (action === 'transmute') item.rarity = 'Magic';
      roll(m => !side || m.type === side); break;
    case 'chaos':
      if (step.omen === 'whittling') removeLowestLevel();
      else remove();
      roll();
      break;
    case 'annul':
      remove(); break;
    case 'fracture': {
      if (item.mods.length < 4) throw new Error('분열의 오브는 옵션이 4개 이상인 희귀 아이템에만 사용할 수 있습니다.');
      if (item.mods.some(m => m.fractured)) throw new Error('이미 분열된 옵션이 있는 아이템입니다.');
      const chosen = pick(item.mods, random);
      if (!chosen) throw new Error('분열할 옵션이 없습니다.');
      const pos = item.mods.indexOf(chosen);
      item.mods[pos] = { ...chosen, fractured: true };
      break;
    }
    case 'divine':
      if (item.rarity === 'Normal' || !item.mods.some(m => !m.fractured && definition(m).lines.some(line => /\(-?\d+(?:\.\d+)?--?\d/.test(line)))) {
        throw new Error('수치를 다시 굴릴 수 있는 가변 옵션이 없습니다.');
      }
      item.mods = item.mods.map(m => m.fractured ? m : { ...m, lines: rollLines(definition(m).lines, random) });
      break;
    case 'essence': {
      const essence = idx.essences.get(step.essenceId ?? '');
      if (!essence) throw new Error('지원하지 않는 에센스입니다.');
      const replacesAffix = essence.nameEn.startsWith('Perfect ') || essence.id.includes('CorruptedEssence');
      if (item.rarity !== (replacesAffix ? 'Rare' : 'Magic')) throw new Error('선택한 에센스의 대상 희귀도가 다릅니다.');
      const choices = essenceChoices(db, base, essence);
      if (!choices.length) throw new Error('이 에센스에 대한 장비 부위 또는 확정 옵션 데이터가 없습니다.');
      if (replacesAffix) {
        // On a full item the essence must free room on the guaranteed mod's side.
        const removable = item.mods.filter(entry => !entry.fractured && choices.some(mod => fits(mod, entry)));
        const chosen = pick(removable, random);
        if (!chosen) throw new Error('에센스 확정 옵션을 위해 교체할 수 있는 옵션이 없습니다.');
        item.mods.splice(item.mods.indexOf(chosen), 1);
      }
      item.rarity = 'Rare';
      add(pick(choices.filter(m => fits(m)), random));
      currency = essence.nameEn; break;
    }
    case 'forgemark': {
      const selected = item.mods.find(m => m.modId === step.markedModId);
      if (!selected || item.mods.some(m => m.fractured)) throw new Error('분열 옵션이 없는 희귀 장비에서 교체할 옵션을 고르세요.');
      const material = resolveForgemarkMaterial(detectItemCategory(base.slot, base.nameEn));
      const vial = step.vial ?? 'none';
      if (vial === 'none') {
        if (item.ilvl > 64) throw new Error('기본 각인 재료는 아이템 레벨 64 이하에서 사용합니다.');
        currency = FORGEMARK_MATERIALS[material].nameEn;
        item.mods.splice(item.mods.indexOf(selected), 1); roll(() => true, true);
      } else {
        throw new Error('피 약병의 세력 태그 후보는 확인했지만 실제 결과 확률이 없어 시뮬레이션하지 않습니다.');
      }
      break;
    }
    case 'vaal': {
      item.corrupted = true;
      if (item.mods.some(m => m.modId === 'EssenceCorruptForTwoEnchantments1')) {
        // Insanity overrides the ordinary Vaal outcome. Choose two distinct eligible enchantments.
        const candidates = ctx.corrupted.filter(m => m.level <= item.ilvl);
        if (candidates.length < 2) throw new Error('두 가지 타락 인챈트를 선택할 원본 데이터가 부족합니다.');
        const first = pick(candidates, random)!;
        const second = pick(candidates.filter(m => m.id !== first.id), random)!;
        item.enchant = [...rollLines(first.lines, random), ...rollLines(second.lines, random)];
        item.corruption = item.enchant.join(' / ');
        break;
      }
      const outcome = Math.floor(random() * 4);
      item.corruption = '타락 (추가 변화 없음)';
      if (outcome === 1 && item.mods.some(m => !m.fractured)) {
        const count = 1 + Math.floor(random() * 3);
        for (let i = 0; i < count; i++) { remove(null); roll(); }
        item.corruption = '무작위 옵션 교체';
      } else if (outcome === 2) {
        const enchant = pick(ctx.corrupted.filter(m => m.level <= item.ilvl), random);
        if (enchant) {
          item.enchant = rollLines(enchant.lines, random); item.corruption = item.enchant.join(' / ');
        }
      } else if (outcome === 3 && base.socketLimit > 0) {
        item.sockets++; item.corruption = '룬 홈 +1';
      }
      break;
    }
  }
  item.spent[currency] = (item.spent[currency] ?? 0) + 1;
  if (step.omen === 'whittling') {
    item.spent['Omen of Whittling'] = (item.spent['Omen of Whittling'] ?? 0) + 1;
  } else if (side) {
    const omen = 'Omen of ' + (side === 'Prefix' ? 'Sinistral ' : 'Dextral ') + OMEN[action];
    item.spent[omen] = (item.spent[omen] ?? 0) + 1;
  }
  return item;
}

export function applyCraftStep(
  db: CraftDb,
  item: CraftItem,
  step: CraftStep,
  seed: number,
  customWeights?: Readonly<Record<string, number>>,
): CraftStepResult {
  try { return { ok: true, item: executeCraftStepRaw(db, item, step, rng(seed), customWeights) }; }
  catch (error) { return { ok: false, error: error instanceof Error ? error.message : '제작에 실패했습니다.' }; }
}

export function craftItemText(db: CraftDb, item: CraftItem): string {
  const base = index(db).bases.get(item.baseId);
  if (!base) throw new Error('알 수 없는 베이스입니다.');
  const sections = [['Item Class: ' + (base.itemClass ?? base.slot), 'Rarity: ' + item.rarity,
    ...(item.rarity === 'Rare' ? ['Ledger Craft'] : []), base.nameEn].join('\n')];
  sections.push('Item Level: ' + item.ilvl);
  sections.push('Quality: +' + item.quality + '%');
  if (item.sockets) sections.push('Sockets: ' + Array(item.sockets).fill('S').join(' '));
  // Use PoB's default midpoint for base implicit ranges. Explicit rolls stay fixed.
  const implicits = rollLines(base.implicit.split('\n').filter(Boolean), () => 0.5).map(l => l + ' (implicit)');
  const enchants = item.enchant.map(l => l + ' (enchant)');
  if (implicits.length || enchants.length) sections.push([...implicits, ...enchants].join('\n'));
  if (item.mods.length) sections.push(item.mods.flatMap(m => m.lines.map(l => l + (m.fractured ? ' (fractured)' : ''))).join('\n'));
  if (item.corrupted) sections.push('Corrupted');
  return sections.join('\n--------\n');
}

export function validateCraftTargets(db: CraftDb, plan: Pick<CraftPlan, 'item' | 'steps' | 'targetModIds'>): void {
  const { item, steps, targetModIds } = plan;
  const base = index(db).bases.get(item.baseId);
  if (!base || !isCraftBase(base)) throw new Error('제작 가능한 베이스를 선택하세요.');
  if (targetModIds.length < 1 || targetModIds.length > 6) throw new Error('목표 옵션 1~6개를 선택하세요.');
  const possible = new Set(eligibleCraftMods(db, item.baseId, item.ilvl).map(mod => mod.id));
  // Already-present affixes and slot-specific essence guarantees can be outside the normal spawn pool.
  for (const mod of item.mods) possible.add(mod.modId);
  for (const step of steps) {
    if (step.action !== 'essence') continue;
    const essence = index(db).essences.get(step.essenceId ?? '');
    if (essence) for (const mod of essenceChoices(db, base, essence)) possible.add(mod.id);
  }
  const groups = new Set<string>();
  const counts = { Prefix: 0, Suffix: 0 };
  for (const id of targetModIds) {
    const mod = index(db).mods.get(id);
    if (!mod || !possible.has(id)) throw new Error(`이 베이스·아이템 레벨·공정에서 생성할 수 없는 목표 옵션: ${id}`);
    if (groups.has(mod.group) || ++counts[mod.type] > affixesPerSide(base)) throw new Error('같이 장착할 수 없는 목표 옵션 조합입니다.');
    groups.add(mod.group);
  }
}

export function runCraftSimulation(db: CraftDb, plan: CraftPlan): CraftResult {
  const base = index(db).bases.get(plan.item.baseId);
  if (base?.probabilityModel === 'unavailable') {
    throw new Error(`버전 ${base.dataVersion ?? db.releaseSource?.gameVersion ?? db.gameVersion ?? '1.0'} 데이터는 후보 자격만 제공하고 결과 가중치는 제공하지 않아 반복 확률 실험을 지원하지 않습니다.`);
  }
  if (!Number.isInteger(plan.trials) || plan.trials < 1000 || plan.trials > 100_000 || !plan.steps.length || plan.steps.length > 32) {
    throw new Error('1~32단계 계획과 1,000~100,000회의 시뮬레이션을 선택하세요.');
  }
  validateCraftTargets(db, plan);
  const random = rng(plan.seed);
  let hits = 0, invalidTrials = 0;
  const averageSpent: Record<string, number> = {};
  for (let i = 0; i < plan.trials; i++) {
    // The plan buys operations from its supplied starting state. Prior manual spend is sunk.
    let item = { ...plan.item, spent: {} };
    let valid = true;
    for (const step of plan.steps) {
      try { item = executeCraftStepRaw(db, item, step, random, plan.customWeights); }
      catch { invalidTrials++; valid = false; break; }
    }
    if (valid && plan.targetModIds.every(id => item.mods.some(m => m.modId === id))) hits++;
    for (const [name, count] of Object.entries<number>(item.spent)) averageSpent[name] = (averageSpent[name] ?? 0) + count;
  }
  const hitProbability = hits / plan.trials;
  const prices = plan.prices ?? {};
  const missingPrices: string[] = [];
  let cost = 0;
  for (const currency of Object.keys(averageSpent)) {
    averageSpent[currency] /= plan.trials;
    const price = prices[currency.toLowerCase()] ?? prices[currency];
    if (!Number.isFinite(price) || price <= 0) missingPrices.push(currency);
    else cost += price * averageSpent[currency];
  }
  return { hits, trials: plan.trials, hitProbability, invalidTrials, averageSpent, expectedAttempts: hits ? 1 / hitProbability : null,
    expectedCostEx: hits && !missingPrices.length ? cost / hitProbability : null, missingPrices,
    confidence95: binomialWilsonInterval(hits, plan.trials), stoppingReason: 'trials-completed' };
}
