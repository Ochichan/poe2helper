import type { Pob2BuildConfig, Pob2QuestRewards } from '../types/pob2';

export const CUSTOM_MOD_LINES_MAX = 40;
export const CUSTOM_MOD_LINE_MAX_CHARS = 200;
export const RESIST_PENALTY_PER_ACT_PCT = 10;
export const RESIST_PENALTY_MAX_ACTS = 6;

/** Inclusive limits of the numeric settings. The guard, the store and the screen all use these. */
export const CONFIG_LIMITS = {
  questSpirit: [0, 300],
  questLife: [0, 500],
  questResPct: [0, 50],
  enemyDamageTakenIncPct: [0, 300],
  enemyHitDamage: [100, 100000],
} as const satisfies Record<string, readonly [number, number]>;

/**
 * The values the calculator used before the settings tab existed. A build without `config`
 * computes with these, so old saved builds and old share codes keep their numbers.
 */
export const DEFAULT_BUILD_CONFIG: Pob2BuildConfig = {
  resistPenaltyActs: null,
  quest: { spirit: 100, life: 0, fireResPct: 0, coldResPct: 0, lightningResPct: 0 },
  conditions: null,
  customModLines: [],
  enemyDamageTakenIncPct: 0,
  enemyHitDamage: 3500,
};

/**
 * Every permanent campaign reward the calculator models, with 0.5 values. The 1.0 campaign
 * releases on 2026-12-11 and may move or change them.
 */
export const QUEST_REWARDS_ALL_DONE: Pob2QuestRewards = {
  spirit: 100,
  life: 20,
  fireResPct: 10,
  coldResPct: 10,
  lightningResPct: 10,
};

export type CombatConditionGroup = 'self' | 'recent' | 'enemy';

export const COMBAT_CONDITION_GROUPS: { id: CombatConditionGroup; labelKo: string }[] = [
  { id: 'self', labelKo: '내 상태' },
  { id: 'recent', labelKo: '최근 행동' },
  { id: 'enemy', labelKo: '적 상태' },
];

export interface CombatCondition {
  id: string;
  group: CombatConditionGroup;
  labelKo: string;
  /** The game's English term, shown next to the label because the tree data is English. */
  termEn: string;
  /** The value used when the player turns conditions on and has not set this one. */
  defaultOn: boolean;
  /** A stat line matching this needs the condition to hold. */
  requires: RegExp;
  /** A stat line matching this needs the condition not to hold. */
  forbids?: RegExp;
}

/** The spans are bounded so a long line cannot make the match slow. */
const enemyState = (words: string): RegExp =>
  new RegExp(`\\b(?:against|to|on|versus)\\b[^.]{0,60}?\\b(?:${words})\\b[^.]{0,60}?\\benem(?:y|ies)\\b`, 'i');

/** A stat line longer than this is not game text. It counts without being matched against the catalogue. */
const CONDITION_LINE_MAX_CHARS = 400;

export const COMBAT_CONDITIONS: CombatCondition[] = [
  {
    id: 'lowLife',
    group: 'self',
    labelKo: '낮은 생명력',
    termEn: 'Low Life',
    defaultOn: false,
    requires: /\b(?:while|when)\s+(?:you\s+are\s+)?on\s+low\s+life\b/i,
    forbids: /\b(?:while|when)\s+(?:you\s+are\s+)?not\s+on\s+low\s+life\b/i,
  },
  {
    id: 'fullLife',
    group: 'self',
    labelKo: '생명력 가득 참',
    termEn: 'Full Life',
    defaultOn: true,
    requires: /\b(?:while|when)\s+(?:you\s+are\s+)?on\s+full\s+life\b/i,
    forbids: /\b(?:while|when)\s+(?:you\s+are\s+)?not\s+on\s+full\s+life\b/i,
  },
  { id: 'moving', group: 'self', labelKo: '이동 중', termEn: 'Moving', defaultOn: false, requires: /\bwhile\s+moving\b/i },
  { id: 'stationary', group: 'self', labelKo: '멈춰 있음', termEn: 'Stationary', defaultOn: false, requires: /\bwhile\s+stationary\b/i },
  { id: 'sprinting', group: 'self', labelKo: '질주 중', termEn: 'Sprinting', defaultOn: false, requires: /\bwhile\s+sprinting\b/i },
  {
    id: 'shapeshifted',
    group: 'self',
    labelKo: '변신 상태',
    termEn: 'Shapeshifted',
    defaultOn: false,
    requires: /\bwhile\s+shapeshifted\b|\bshapeshifted\s+to\s+an\s+animal\s+form\s+recently\b/i,
  },
  { id: 'surrounded', group: 'self', labelKo: '포위됨', termEn: 'Surrounded', defaultOn: false, requires: /\bwhile\s+surrounded\b/i },
  { id: 'channelling', group: 'self', labelKo: '집중 유지 중', termEn: 'Channelling', defaultOn: false, requires: /\bwhile\s+channelling\b/i },
  { id: 'leeching', group: 'self', labelKo: '흡수 중', termEn: 'Leeching', defaultOn: false, requires: /\bwhile\s+leeching\b/i },
  {
    id: 'parrying',
    group: 'self',
    labelKo: '쳐내기 또는 막기 중',
    termEn: 'Parrying / Actively Blocking',
    defaultOn: false,
    requires: /\bwhile\s+(?:parrying|actively\s+blocking)\b/i,
  },
  {
    id: 'companionPresent',
    group: 'self',
    labelKo: '동반자가 존재 범위 안에 있음',
    termEn: 'Companion in your Presence',
    defaultOn: false,
    requires: /\bwhile\s+your\s+companion\s+is\s+in\s+your\s+presence\b/i,
  },
  {
    id: 'allyPresent',
    group: 'self',
    labelKo: '아군이 존재 범위 안에 있음',
    termEn: 'Ally in your Presence',
    defaultOn: false,
    requires: /\bwhile\s+you\s+have\s+an\s+ally\s+in\s+your\s+presence\b/i,
  },
  {
    id: 'hasTotem',
    group: 'self',
    labelKo: '토템 소환 중',
    termEn: 'Have a Totem',
    defaultOn: false,
    requires: /\bwhile\s+you\s+have\s+a\s+totem\b|\bsummoned\s+a\s+totem\s+recently\b/i,
  },
  {
    id: 'flaskActive',
    group: 'self',
    labelKo: '플라스크 효과 중',
    termEn: 'During Flask Effect',
    defaultOn: false,
    requires: /\bduring\s+(?:any\s+|effect\s+of\s+any\s+)?(?:(?:life|mana)\s+)?flask(?:\s+effect)?\b/i,
  },
  {
    id: 'selfAilment',
    group: 'self',
    labelKo: '내가 상태 이상에 걸림',
    termEn: 'Ignited, Bleeding, Shocked, Chilled or Frozen',
    defaultOn: false,
    requires: /\bwhile\s+(?:ignited|bleeding|shocked|chilled|frozen|poisoned|affected\s+by\s+any\s+damaging\s+ailment)\b/i,
  },
  {
    id: 'killedRecently',
    group: 'recent',
    labelKo: '최근 처치함',
    termEn: 'Killed Recently',
    defaultOn: false,
    requires: /\byou(?:'ve|\s+have)\s+killed\s+recently\b/i,
  },
  {
    id: 'critRecently',
    group: 'recent',
    labelKo: '최근 치명타를 입힘',
    termEn: 'Dealt a Critical Hit Recently',
    defaultOn: false,
    requires: /\byou(?:'ve|\s+have)\s+dealt\s+a\s+critical\s+hit\s+recently\b/i,
    forbids: /\byou\s+haven't\s+dealt\s+a\s+critical\s+hit\s+recently\b/i,
  },
  {
    id: 'hitRecently',
    group: 'recent',
    labelKo: '최근 피격됨',
    termEn: 'Been Hit Recently',
    defaultOn: false,
    requires: /\byou(?:'ve|\s+have)\s+been\s+hit\s+recently\b/i,
    forbids: /\byou\s+haven't\s+been\s+hit\s+recently\b/i,
  },
  {
    id: 'stunnedRecently',
    group: 'recent',
    labelKo: '최근 기절함',
    termEn: 'Been Stunned Recently',
    defaultOn: false,
    requires: /\byou(?:'ve|\s+have)\s+been\s+(?:heavy\s+)?stunned\s+recently\b/i,
    forbids: /\byou\s+haven't\s+been\s+stunned\s+recently\b/i,
  },
  {
    id: 'chargeConsumedRecently',
    group: 'recent',
    labelKo: '최근 충전을 소모함',
    termEn: 'Consumed a Charge Recently',
    defaultOn: false,
    requires: /\bconsumed\s+an?\s+(?:power|frenzy|endurance)\s+charge\s+recently\b/i,
  },
  {
    id: 'infusionConsumedRecently',
    group: 'recent',
    labelKo: '최근 원소 주입을 소모함',
    termEn: 'Consumed an Elemental Infusion Recently',
    defaultOn: false,
    requires: /\bconsumed\s+an\s+elemental\s+infusion\s+recently\b/i,
  },
  {
    id: 'hitEnemyRecently',
    group: 'recent',
    labelKo: '최근 적을 명중함',
    termEn: 'Hit an Enemy Recently',
    defaultOn: true,
    requires: /\byou(?:'ve|\s+have)\s+hit\s+an\s+enemy\s+recently\b/i,
  },
  {
    id: 'triggeredRecently',
    group: 'recent',
    labelKo: '최근 스킬을 발동함',
    termEn: 'Triggered a Skill Recently',
    defaultOn: false,
    requires: /\byou(?:'ve|\s+have)\s+triggered\s+a\s+skill\s+recently\b/i,
  },
  {
    id: 'ailmentInflictedRecently',
    group: 'recent',
    labelKo: '최근 적에게 원소 상태 이상을 걸음',
    termEn: 'Ignited, Shocked, Chilled or Frozen an Enemy Recently',
    defaultOn: false,
    requires: /\byou(?:'ve|\s+have)\s+(?:ignited|shocked|chilled|frozen)\s+an\s+enemy\s+recently\b/i,
  },
  {
    id: 'enemyRareOrUnique',
    group: 'enemy',
    labelKo: '희귀 또는 고유 적',
    termEn: 'Rare or Unique',
    defaultOn: true,
    requires: new RegExp(
      `${enemyState('rare\\s+(?:or|and)\\s+unique').source}|\\bwhile\\s+a\\s+rare\\s+or\\s+unique\\s+enemy\\s+is\\s+in\\s+your\\s+presence\\b`,
      'i',
    ),
  },
  {
    id: 'enemyLowLife',
    group: 'enemy',
    labelKo: '적이 낮은 생명력',
    termEn: 'Enemy on Low Life',
    defaultOn: false,
    requires: /\benem(?:y|ies)\s+that\s+are\s+on\s+low\s+life\b/i,
  },
  {
    id: 'enemyFullLife',
    group: 'enemy',
    labelKo: '적이 생명력 가득 참',
    termEn: 'Enemy on Full Life',
    defaultOn: false,
    requires: /\benem(?:y|ies)\s+that\s+are\s+on\s+full\s+life\b/i,
  },
  { id: 'enemyImmobilised', group: 'enemy', labelKo: '이동 불가', termEn: 'Immobilised', defaultOn: false, requires: enemyState('immobilised') },
  { id: 'enemyStunned', group: 'enemy', labelKo: '기절', termEn: 'Stunned / Heavy Stunned', defaultOn: false, requires: enemyState('(?:heavy\\s+)?stunned') },
  { id: 'enemyDazed', group: 'enemy', labelKo: '멍해짐', termEn: 'Dazed', defaultOn: false, requires: enemyState('dazed') },
  { id: 'enemyBlinded', group: 'enemy', labelKo: '실명', termEn: 'Blinded', defaultOn: false, requires: enemyState('blinded') },
  { id: 'enemyShocked', group: 'enemy', labelKo: '감전', termEn: 'Shocked', defaultOn: false, requires: enemyState('shocked') },
  { id: 'enemyElectrocuted', group: 'enemy', labelKo: '감전사', termEn: 'Electrocuted', defaultOn: false, requires: enemyState('electrocuted') },
  { id: 'enemyIgnited', group: 'enemy', labelKo: '점화 또는 불타는 중', termEn: 'Ignited / Burning', defaultOn: false, requires: enemyState('ignited|burning') },
  { id: 'enemyChilled', group: 'enemy', labelKo: '냉각', termEn: 'Chilled', defaultOn: false, requires: enemyState('chilled') },
  { id: 'enemyFrozen', group: 'enemy', labelKo: '동결', termEn: 'Frozen', defaultOn: false, requires: enemyState('frozen') },
  { id: 'enemyBleeding', group: 'enemy', labelKo: '출혈', termEn: 'Bleeding', defaultOn: false, requires: enemyState('bleeding') },
  { id: 'enemyPoisoned', group: 'enemy', labelKo: '중독', termEn: 'Poisoned', defaultOn: false, requires: enemyState('poisoned') },
  { id: 'enemyMarked', group: 'enemy', labelKo: '표식', termEn: 'Marked', defaultOn: false, requires: enemyState('marked') },
  { id: 'enemyPinned', group: 'enemy', labelKo: '고정', termEn: 'Pinned', defaultOn: false, requires: enemyState('pinned') },
  { id: 'enemyCursed', group: 'enemy', labelKo: '저주', termEn: 'Cursed', defaultOn: false, requires: enemyState('cursed') },
];

const CONDITION_IDS = new Set(COMBAT_CONDITIONS.map((condition) => condition.id));

/** Compact 4-bitmask representation of a stat line's combat condition requirements. */
export interface CompiledConditionMask {
  readonly reqSelf: number;
  readonly forbSelf: number;
  readonly reqEnemy: number;
  readonly forbEnemy: number;
  readonly hasAny: boolean;
}

const EMPTY_CONDITION_MASK: CompiledConditionMask = {
  reqSelf: 0,
  forbSelf: 0,
  reqEnemy: 0,
  forbEnemy: 0,
  hasAny: false,
};

// Every condition in COMBAT_CONDITIONS requires at least one of these literal stems.
const COND_QUICK_RX = /while|when|recently|during|enem/i;

const COND_META: Array<{ cond: CombatCondition; isEnemy: boolean; bit: number }> = (() => {
  let selfBit = 0;
  let enemyBit = 0;
  return COMBAT_CONDITIONS.map((cond) => {
    const isEnemy = cond.group === 'enemy';
    const bit = 1 << (isEnemy ? enemyBit++ : selfBit++);
    return { cond, isEnemy, bit };
  });
})();

const condMaskCache = new Map<string, CompiledConditionMask>();

/** Compiles a stat line into cached 32-bit condition bitmasks matching `isStatLineActive`. */
export function compileConditionMask(line: string): CompiledConditionMask {
  if (line.length > CONDITION_LINE_MAX_CHARS || !COND_QUICK_RX.test(line)) return EMPTY_CONDITION_MASK;
  const cached = condMaskCache.get(line);
  if (cached) return cached;
  let reqSelf = 0;
  let forbSelf = 0;
  let reqEnemy = 0;
  let forbEnemy = 0;
  for (let i = 0; i < COND_META.length; i++) {
    const { cond, isEnemy, bit } = COND_META[i];
    if (cond.forbids?.test(line)) {
      if (isEnemy) forbEnemy |= bit;
      else forbSelf |= bit;
      continue;
    }
    if (!cond.requires.test(line)) continue;
    if (isEnemy) reqEnemy |= bit;
    else reqSelf |= bit;
  }
  const mask: CompiledConditionMask =
    (reqSelf | forbSelf | reqEnemy | forbEnemy) === 0
      ? EMPTY_CONDITION_MASK
      : { reqSelf, forbSelf, reqEnemy, forbEnemy, hasAny: true };
  if (condMaskCache.size >= 16384) condMaskCache.clear();
  condMaskCache.set(line, mask);
  return mask;
}

/** Encodes a `conditions` map (raw or resolved) into two 32-bit active masks `[activeSelf, activeEnemy]`, or `null` when off. */
const COND_PAIR: [number, number] = [0, 0];
export function encodeConditionsMask(
  conditions: Record<string, unknown> | null,
  reuse = false,
): readonly [number, number] | null {
  if (conditions === null) return null;
  let activeSelf = 0;
  let activeEnemy = 0;
  for (let i = 0; i < COND_META.length; i++) {
    const { cond, isEnemy, bit } = COND_META[i];
    const rawVal = conditions[cond.id];
    if (typeof rawVal === 'boolean' ? rawVal : cond.defaultOn) {
      if (isEnemy) activeEnemy |= bit;
      else activeSelf |= bit;
    }
  }
  if (reuse) {
    COND_PAIR[0] = activeSelf;
    COND_PAIR[1] = activeEnemy;
    return COND_PAIR;
  }
  return [activeSelf, activeEnemy];
}

/** Evaluates a compiled line mask against encoded condition masks in O(1) bitwise ops. */
export function isConditionMaskActive(
  mask: CompiledConditionMask,
  activeSelf: number,
  activeEnemy: number,
): boolean {
  if (!mask.hasAny) return true;
  if ((mask.forbSelf & activeSelf) !== 0 || (mask.forbEnemy & activeEnemy) !== 0) return false;
  if ((mask.reqSelf & ~activeSelf) !== 0) return false;
  return mask.reqEnemy === 0 || (mask.reqEnemy & activeEnemy) !== 0;
}

/** Every catalogue condition at its default, for the moment the player turns conditions on. */
export function defaultCombatConditions(): Record<string, boolean> {
  return Object.fromEntries(COMBAT_CONDITIONS.map((condition) => [condition.id, condition.defaultOn]));
}

/**
 * Whether the calculator counts a stat line under the given conditions. Null counts every line.
 * A line that names several enemy states counts when any of them holds, because the game words
 * those as alternatives. Every other condition the line names must hold.
 */
export function isStatLineActive(line: string, conditions: Record<string, boolean> | null): boolean {
  if (conditions === null) return true;
  const mask = compileConditionMask(line);
  if (!mask.hasAny) return true;
  const encoded = encodeConditionsMask(conditions, true)!;
  return isConditionMaskActive(mask, encoded[0], encoded[1]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampNumber(value: unknown, [min, max]: readonly [number, number], fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** Fast zero-overhead config resolver: clamps numbers & filters conditions without intermediate arrays. */
export function resolveBuildConfig(raw: unknown): Pob2BuildConfig {
  const base = DEFAULT_BUILD_CONFIG;
  if (!isRecord(raw)) return { ...base, quest: { ...base.quest }, customModLines: [] };

  const acts = raw.resistPenaltyActs;
  const quest = isRecord(raw.quest) ? raw.quest : null;
  let conditions: Record<string, boolean> | null = null;
  if (isRecord(raw.conditions)) {
    conditions = {};
    for (const k in raw.conditions) {
      const v = raw.conditions[k];
      if (typeof v === 'boolean' && CONDITION_IDS.has(k)) conditions[k] = v;
    }
  }
  const customModLines: string[] = [];
  if (Array.isArray(raw.customModLines) && raw.customModLines.length > 0) {
    for (let i = 0; i < raw.customModLines.length && customModLines.length < CUSTOM_MOD_LINES_MAX; i++) {
      const s = raw.customModLines[i];
      if (typeof s !== 'string') continue;
      if (s.includes('\n') || s.includes('\r')) {
        for (const p of s.split(/\r?\n/)) {
          const t = p.trim().slice(0, CUSTOM_MOD_LINE_MAX_CHARS).trim();
          if (t && customModLines.length < CUSTOM_MOD_LINES_MAX) customModLines.push(t);
        }
      } else {
        const t = s.trim().slice(0, CUSTOM_MOD_LINE_MAX_CHARS).trim();
        if (t) customModLines.push(t);
      }
    }
  }

  return {
    resistPenaltyActs:
      typeof acts === 'number' && Number.isFinite(acts)
        ? Math.min(RESIST_PENALTY_MAX_ACTS, Math.max(0, Math.round(acts)))
        : null,
    quest: {
      spirit: quest ? clampNumber(quest.spirit, CONFIG_LIMITS.questSpirit, base.quest.spirit) : base.quest.spirit,
      life: quest ? clampNumber(quest.life, CONFIG_LIMITS.questLife, base.quest.life) : base.quest.life,
      fireResPct: quest ? clampNumber(quest.fireResPct, CONFIG_LIMITS.questResPct, base.quest.fireResPct) : base.quest.fireResPct,
      coldResPct: quest ? clampNumber(quest.coldResPct, CONFIG_LIMITS.questResPct, base.quest.coldResPct) : base.quest.coldResPct,
      lightningResPct: quest ? clampNumber(quest.lightningResPct, CONFIG_LIMITS.questResPct, base.quest.lightningResPct) : base.quest.lightningResPct,
    },
    conditions,
    customModLines,
    enemyDamageTakenIncPct: clampNumber(raw.enemyDamageTakenIncPct, CONFIG_LIMITS.enemyDamageTakenIncPct, base.enemyDamageTakenIncPct),
    enemyHitDamage: clampNumber(raw.enemyHitDamage, CONFIG_LIMITS.enemyHitDamage, base.enemyHitDamage),
  };
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && sameValue(a[key], b[key]));
}

/** A change to the settings. `quest` and `conditions` merge field by field, and `conditions: null` turns conditions off. */
export type Pob2BuildConfigPatch = Partial<Omit<Pob2BuildConfig, 'quest' | 'conditions'>> & {
  quest?: Partial<Pob2QuestRewards>;
  conditions?: Record<string, boolean> | null;
};

/** The settings after a change. A condition patch on a build without conditions starts from the catalogue defaults. */
export function mergeBuildConfig(current: unknown, patch: Pob2BuildConfigPatch): Pob2BuildConfig {
  const base = resolveBuildConfig(current);
  const { quest, conditions, ...rest } = patch;
  return resolveBuildConfig({
    ...base,
    ...rest,
    quest: { ...base.quest, ...quest },
    conditions:
      conditions === undefined ? base.conditions : conditions === null ? null : { ...(base.conditions ?? defaultCombatConditions()), ...conditions },
  });
}

/** True when two builds' settings compute the same, so an absent `config` equals the defaults. */
export function sameBuildConfig(a: unknown, b: unknown): boolean {
  return sameValue(resolveBuildConfig(a), resolveBuildConfig(b));
}

/** The elemental resistance penalty, 0 or negative. `acts` null is the level rule the calculator always used. */
export function resistPenaltyPct(acts: number | null, level: number): number {
  if (acts !== null) return 0 - RESIST_PENALTY_PER_ACT_PCT * Math.min(RESIST_PENALTY_MAX_ACTS, Math.max(0, Math.round(acts)));
  return level >= 65 ? -60 : level >= 45 ? -40 : level >= 25 ? -20 : 0;
}
