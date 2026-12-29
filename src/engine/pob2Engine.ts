import { resolveClassTree } from './launchTreeClassOverrides';
import { isEmptyGearSlot } from './pobItemText';
import { isPassiveNodeAvailableForVariants } from './passiveVariantBranches';
import { gemLevelWithCorruption } from './gemLevel';
import { activeGearSet, gearInWeaponSet, type ActiveGearSet } from './activeGear';
import type {
  EquippedGearSlot,
  GearSlotId,
  LinkExpansionStep,
  Pob2ActiveSkill,
  Pob2BuildConfig,
  Pob2BuildState,
  Pob2CalcReport,
  Pob2ClassDef,
  Pob2GemsData,
  Pob2HeatmapNodeEntry,
  Pob2JewelItem,
  Pob2NodePowerEntry,
  Pob2OptimalSupportLinkStep,
  Pob2OptimalSupportLinksResult,
  Pob2SocketableItem,
  Pob2SocketablesData,
  Pob2SupportGem,
  Pob2TreeData,
  Pob2TreeHeatmapResult,
  Pob2TreeNode,
  SkillLinkSetup,
  SupportRecommendation,
} from '../types/pob2';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import {
  compileConditionMask,
  DEFAULT_BUILD_CONFIG,
  encodeConditionsMask,
  isConditionMaskActive,
  resistPenaltyPct,
  resolveBuildConfig,
  type CompiledConditionMask,
} from './buildConfigEngine';
import { skillAvailableInSet, skillWeaponCompatible } from './weaponSetScenario';
import { isCompleteBuildState } from './buildStateGuard';
export { getSocketableModsForGearSlot, isSocketableCompatibleWithSlot, isSocketableLimitCompatible } from './pob2Socketables';

const MAX_SAFE = 1_000_000;
const safeFinite = (v: number, fb = 0) => (Number.isFinite(v) ? v : fb);
const safeModNum = (raw: string | undefined, cap = MAX_SAFE) => {
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(-cap, Math.min(cap, n)) : 0;
};
const clampMult = (v: number, min = 0.05, max = MAX_SAFE) => (Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : 1);

export type CalcSourceCategory =
  | 'base' | 'quest' | 'tree' | 'ascendancy' | 'anoint' | 'jewel'
  | 'gearBase' | 'gearMod' | 'rune' | 'flask' | 'charm' | 'support' | 'custom' | 'derived';

export function resolveEffectiveGear(state: Pob2BuildState): Record<GearSlotId, EquippedGearSlot> {
  return gearInWeaponSet(state, activeGearSet(state));
}

export function resolveEffectiveAllocatedNodeIds(state: Pob2BuildState): string[] {
  const ws = state.weaponSetNodes;
  if (!ws) return state.allocatedNodeIds;
  const set = activeGearSet(state);
  const a = set === 3 ? ws.set3 : set === 2 ? ws.set2 : ws.set1;
  return !a || a.length === 0 ? state.allocatedNodeIds : [...new Set([...state.allocatedNodeIds, ...a])];
}

export interface CalcSourceEntry {
  category: CalcSourceCategory; sourceKo: string; detailKo: string; value: number; rawLine?: string;
}
export interface SpiritReservationTrace {
  setupId: string; skillNameKo: string; baseCost: number; afterMultCost: number; supportAdd: number; totalCost: number;
}
export interface OffenseTrace {
  skillId: string; skillNameKo: string; isAttack: boolean; unarmedQuarterstaff: boolean;
  baseGemLevel: number; skillLevelBonus: number; effectiveGemLevel: number; quality: number; qualityIncPct: number;
  rawBaseAvg: number; flatAddMin: number; flatAddMax: number; rawIncDmgPct: number; totalIncDmgPct: number;
  totalMoreMult: number; totalExtraDmgPct: number; baseCritPct: number; critIncPct: number; flatCritBonusPct: number;
  critMoreMult: number; critsDisabled: boolean; effectiveCritChancePct: number; effectiveCritMultiPct: number;
  critAvgMult: number; enemyResPct: number; totalPenPct: number; effectiveEnemyResPct: number; resMult: number;
  enemyDamageTakenIncPct: number; enemyTakenMult: number; baseSpeed: number; incSpeedPct: number;
  moreSpeedMult: number; actionsPerSec: number; avgHit: number; effectiveDps: number;
  manaCostPerCast: number; manaPerSec: number;
  supportIncDmg: CalcSourceEntry[]; supportMoreDmg: CalcSourceEntry[]; supportExtraDmg: CalcSourceEntry[];
  supportPen: CalcSourceEntry[]; supportCritInc: CalcSourceEntry[]; supportCritMore: CalcSourceEntry[];
  supportCritMulti: CalcSourceEntry[]; supportIncSpeed: CalcSourceEntry[]; supportMoreSpeed: CalcSourceEntry[];
}
export interface Pob2CalcTrace {
  config: ReturnType<typeof resolveBuildConfig>; level: number; rule10ZeroTreeCrit: boolean;
  smallPassiveEffectPct: number; hasChaosInoculation: boolean; doubleChaosRes: boolean; forgedInFlame: boolean;
  strLifePerPoint: number; esAddedToArmourPct: number; esAddedToArmour: number; esAddedToArmourLabels: string[];
  fireResSharePct: number; fireResShareLabels: string[]; defendArmourMult: number; maxPhysMitRatioCap: number;
  deflectFromArmourPct: number; armourToElePct: number; armourToFirePct: number; armourToColdPct: number;
  armourToLightningPct: number; armourToChaosPct: number; hasShieldEquipped: boolean; incBlockPct: number;
  maxBlockBonus: number; maxBlockPct: number; effectiveBlockPct: number; blockMult: number;
  persistentBuffResMult: number; rawStr: number; incStrPct: number; rawDex: number; incDexPct: number;
  rawInt: number; incIntPct: number; flatLife: number; incLifePct: number; moreLifeMult: number;
  flatEs: number; incEsPct: number; flatArmour: number; incArmourPct: number; flatEvasion: number;
  incEvasionPct: number; runicWard: number; directDeflectPct: number; deflectPool: number;
  evaDeflectBonus: number; deflectEhpMult: number; rawEvadeChance: number; avoidMult: number;
  hitPool: number; physMitRatio: number; effectiveEleMit: number; avgMit: number;
  rawSpirit: number; incSpiritPct: number; spiritReservations: SpiritReservationTrace[];
  fireResRaw: number; coldResRaw: number; lightningResRaw: number; chaosResAdditive: number;
  maxFireResBonus: number; maxColdResBonus: number; maxLightningResBonus: number; maxChaosResBonus: number;
  sources: {
    str: CalcSourceEntry[]; incStr: CalcSourceEntry[]; dex: CalcSourceEntry[]; incDex: CalcSourceEntry[];
    int: CalcSourceEntry[]; incInt: CalcSourceEntry[]; flatLife: CalcSourceEntry[]; incLife: CalcSourceEntry[];
    moreLife: CalcSourceEntry[]; flatEs: CalcSourceEntry[]; incEs: CalcSourceEntry[]; flatArmour: CalcSourceEntry[];
    incArmour: CalcSourceEntry[]; flatEvasion: CalcSourceEntry[]; incEvasion: CalcSourceEntry[]; runicWard: CalcSourceEntry[];
    deflect: CalcSourceEntry[]; incBlock: CalcSourceEntry[]; maxBlock: CalcSourceEntry[]; spirit: CalcSourceEntry[];
    incSpirit: CalcSourceEntry[]; fireRes: CalcSourceEntry[]; coldRes: CalcSourceEntry[]; lightningRes: CalcSourceEntry[];
    chaosRes: CalcSourceEntry[]; maxFireRes: CalcSourceEntry[]; maxColdRes: CalcSourceEntry[];
    maxLightningRes: CalcSourceEntry[]; maxChaosRes: CalcSourceEntry[]; skillLevel: CalcSourceEntry[];
    flatAdd: CalcSourceEntry[]; incDmg: CalcSourceEntry[]; moreDmg: CalcSourceEntry[]; extraDmg: CalcSourceEntry[];
    pen: CalcSourceEntry[]; critInc: CalcSourceEntry[]; flatCrit: CalcSourceEntry[]; critMore: CalcSourceEntry[];
    critMulti: CalcSourceEntry[]; incSpeed: CalcSourceEntry[]; moreSpeed: CalcSourceEntry[];
  };
  offense: OffenseTrace | null;
}
export interface StatAccumulator {
  str: number; dex: number; int: number; incStrPct: number; incDexPct: number; incIntPct: number;
  flatLife: number; incLifePct: number; moreLifeMult: number; flatEs: number; incEsPct: number;
  flatArmour: number; incArmourPct: number; flatEvasion: number; incEvasionPct: number;
  deflectPct: number; runicWard: number; eleResPct: number; fireResPct: number; maxEleResBonus: number;
  chaosResPct: number; maxChaosResBonus: number; spirit: number; incSpiritPct: number;
  incDmgPct: number; moreDmgMult: number; incSpeedPct: number; moreSpeedMult: number;
  critChanceIncPct: number; critChanceMoreMult: number; flatCritBonusPct: number; critMultiPct: number;
  penPct: number; extraDmgPct: number; flatAddMin: number; flatAddMax: number; skillLevelBonus: number;
}

// 0:str 1:dex 2:int 3:incStr 4:incDex 5:incInt 6:flatLife 7:incLife 8:moreLife 9:flatEs 10:incEs
// 11:flatArm 12:incArm 13:flatEva 14:incEva 15:deflect 16:ward 17:eleRes 18:fireRes 19:maxEle
// 20:chaosRes 21:maxChaos 22:spirit 23:incSpirit 24:incDmg 25:moreDmg 26:incSpd 27:moreSpd
// 28:critInc 29:critMore 30:flatCrit 31:critMulti 32:pen 33:extra 34:addMin 35:addMax 36:skillLvl
// 37:incBlk 38:maxBlk 39:armEle 40:flatMana 41:incMana 42:incManaRegen 43:flatManaRegen 44:moveSpd
// 45:coldRes 46:lightningRes 47:allEleRes
// ops: 50:moreLife 51:moreDmg 52:spdAtk 53:spdCast 54:dmgAtk 55:dmgSpell
const STRIDE = 48;
const ACC_KEYS = 'str,dex,int,incStrPct,incDexPct,incIntPct,flatLife,incLifePct,moreLifeMult,flatEs,incEsPct,flatArmour,incArmourPct,flatEvasion,incEvasionPct,deflectPct,runicWard,eleResPct,fireResPct,maxEleResBonus,chaosResPct,maxChaosResBonus,spirit,incSpiritPct,incDmgPct,moreDmgMult,incSpeedPct,moreSpeedMult,critChanceIncPct,critChanceMoreMult,flatCritBonusPct,critMultiPct,penPct,extraDmgPct,flatAddMin,flatAddMax,skillLevelBonus'.split(',') as Array<keyof StatAccumulator>;

export function createEmptyAccumulator(): StatAccumulator {
  const a = {} as Record<keyof StatAccumulator, number>;
  for (let i = 0; i < ACC_KEYS.length; i++) a[ACC_KEYS[i]] = 0;
  a.moreLifeMult = a.moreDmgMult = a.moreSpeedMult = a.critChanceMoreMult = 1;
  return a;
}

const TRACE_SRC_KEYS = 'str,incStr,dex,incDex,int,incInt,flatLife,incLife,moreLife,flatEs,incEs,flatArmour,incArmour,flatEvasion,incEvasion,runicWard,deflect,incBlock,maxBlock,spirit,incSpirit,fireRes,coldRes,lightningRes,chaosRes,maxFireRes,maxColdRes,maxLightningRes,maxChaosRes,skillLevel,flatAdd,incDmg,moreDmg,extraDmg,pen,critInc,flatCrit,critMore,critMulti,incSpeed,moreSpeed'.split(',') as Array<keyof Pob2CalcTrace['sources']>;
const TRACE_ZERO_KEYS = 'smallPassiveEffectPct,esAddedToArmourPct,esAddedToArmour,fireResSharePct,deflectFromArmourPct,armourToElePct,armourToFirePct,armourToColdPct,armourToLightningPct,armourToChaosPct,incBlockPct,maxBlockBonus,effectiveBlockPct,rawStr,incStrPct,rawDex,incDexPct,rawInt,incIntPct,flatLife,incLifePct,flatEs,incEsPct,flatArmour,incArmourPct,flatEvasion,incEvasionPct,runicWard,directDeflectPct,deflectPool,evaDeflectBonus,rawEvadeChance,hitPool,physMitRatio,effectiveEleMit,avgMit,rawSpirit,incSpiritPct,fireResRaw,coldResRaw,lightningResRaw,chaosResAdditive,maxFireResBonus,maxColdResBonus,maxLightningResBonus,maxChaosResBonus'.split(',');

function createEmptyTrace(config: Pob2BuildConfig, state: Pob2BuildState): Pob2CalcTrace {
  const sources = {} as Record<string, CalcSourceEntry[]>;
  for (const k of TRACE_SRC_KEYS) sources[k] = [];
  const t: Record<string, unknown> = {
    config, level: state.level, rule10ZeroTreeCrit: state.rule10ZeroTreeCrit,
    hasChaosInoculation: false, doubleChaosRes: false, forgedInFlame: false, hasShieldEquipped: false,
    strLifePerPoint: 2, maxPhysMitRatioCap: 0.9, maxBlockPct: 50,
    defendArmourMult: 1, blockMult: 1, persistentBuffResMult: 1, moreLifeMult: 1, deflectEhpMult: 1, avoidMult: 1,
    esAddedToArmourLabels: [], fireResShareLabels: [], spiritReservations: [], sources, offense: null,
  };
  for (const k of TRACE_ZERO_KEYS) t[k] = 0;
  return t as unknown as Pob2CalcTrace;
}

interface TraceMeta { category: CalcSourceCategory; sourceKo: string; detailKo: string; rawLine?: string; }
type StatLineSubject = 'player' | 'minion' | 'totem' | 'ally' | 'enemy';

const RX_E = /^(?:(?:cursed|burning|frozen|shocked|ignited|chilled|blinded|pinned)\s+)?(?:enemies|monsters?)\b|^hits\s+against\s+you\b|\bdamage\s+of\s+enemies\s+hitting\s+you\b|^(?:(?:저주받은|불타는|동결된|감전된|점화된|냉각된|실명된)\s*)?(?:적(?:이|은|의|에게)?|몬스터(?:가|는|의)?|당신에게\s*가해지는\s*명중)(?:\s|$)/i;
const RX_M = /^(?:minions?|companions?)\b|\b(?:minion|companion)\s+(?:maximum\s+)?(?:life|energy\s+shield|armour|evasion|resistances?|damage|attack|cast|skill|critical)|^(?:소환수|동반자)(?:의|는|가|에게)?(?:\s|$)|(?:소환수|동반자)(?:의)?\s*(?:최대\s*)?(?:생명력|에너지\s*보호막|방어도|회피|원소\s*저항|화염\s*저항|냉기\s*저항|번개\s*저항|카오스\s*저항|저항|피해|공격|시전|치명타|스킬)/i;
const RX_T = /^(?:totems?|(?:spells|attacks|skills)\s+(?:cast|used)\s+by\s+totems?)\b|\btotem\s+(?:maximum\s+)?(?:life|energy\s+shield|armour|evasion|resistances?|damage|attack|cast|skill|critical)|^(?:토템(?:의|은|이|이\s*사용하는)?)(?:\s|$)|토템(?:의)?\s*(?:최대\s*)?(?:생명력|에너지\s*보호막|방어도|회피|원소\s*저항|화염\s*저항|냉기\s*저항|번개\s*저항|카오스\s*저항|저항|피해|공격|시전|치명타|스킬)/i;
const RX_A = /^allies\b|^(?:존재\s*범위\s*내\s*)?아군(?:의|은|이|에게)?(?:\s|$)/i;
const subjectCode = (t: string): 0 | 1 | 2 | 3 | 4 => (!t ? 0 : RX_E.test(t) ? 4 : RX_M.test(t) ? 1 : RX_T.test(t) ? 2 : RX_A.test(t) ? 3 : 0);

export function classifyStatLineSubject(rawLine: string): StatLineSubject {
  return (['player', 'minion', 'totem', 'ally', 'enemy'] as const)[subjectCode(rawLine.trim())];
}

const SLOT_IDS = ['helmet', 'body_armour', 'gloves', 'boots', 'offhand'] as const;
const SLOT_KO = ['투구', '갑옷', '장갑', '장화', '보조 장비'] as const;
const slotCodeOf = (s: string) => (s === 'helmet' ? 0 : s === 'body armour' ? 1 : s === 'gloves' ? 2 : s === 'boots' ? 3 : 4);
const mNum = (m: RegExpMatchArray, cap = MAX_SAFE) => safeModNum(m[1] ?? m[2], cap);

interface CompiledLine {
  raw: string; subj: 0 | 1 | 2 | 3 | 4; cond: CompiledConditionMask;
  ops: number[]; pEnd: number; dOps: number[] | null; dTier: 0 | 1 | 2 | 3;
}

const lineCache = new Map<string, CompiledLine>();
const EMPTY_LINE: CompiledLine = { raw: '', subj: 0, cond: compileConditionMask(''), ops: [], pEnd: 0, dOps: null, dTier: 0 };

const RX_ALL_ELE = /([+-]?\d+)%\s+to\s+all\s+elemental\s+resistances|모든\s*원소\s*저항\s*([+-]?\d+)%/i;
const RX_ONE_ELE = /([+-]?\d+)%\s+to\s+(fire|cold|lightning)\s+resistance|(화염|냉기|번개)\s*저항\s*([+-]?\d+)%/i;
const ATTR_RX: ReadonlyArray<[RegExp, RegExp, number]> = [
  [/\+?(\d+)\s+to\s+strength|힘\s*\+(\d+)/i, /(-?\d+)%\s+increased\s+strength|힘\s*(-?\d+)%\s*증가/i, 0],
  [/\+?(\d+)\s+to\s+dexterity|민첩\s*\+(\d+)/i, /(-?\d+)%\s+increased\s+dexterity|민첩\s*(-?\d+)%\s*증가/i, 1],
  [/\+?(\d+)\s+to\s+intelligence|지능\s*\+(\d+)/i, /(-?\d+)%\s+increased\s+intelligence|지능\s*(-?\d+)%\s*증가/i, 2],
];
// [rx, op, flags, cap]: bit 1 = !isPer, bit 2 = moreLife (1+v/100)
const PLAYER_SIMPLE_RX: ReadonlyArray<[RegExp, number, number, number]> = [
  [/([+-]?\d+)\s+to\s+maximum\s+life|최대\s*생명력\s*([+-]?\d+)/i, 6, 1, 100_000],
  [/(-?\d+)%\s+increased\s+maximum\s+life|최대\s*생명력\s*(-?\d+)%\s*증가/i, 7, 0, 10_000],
  [/(\d+)%\s+more\s+maximum\s+life|최대\s*생명력\s*(\d+)%\s*증폭/i, 50, 2, 500],
  [/([+-]?\d+)\s+to\s+maximum\s+energy\s+shield|최대\s*에너지\s*보호막\s*([+-]?\d+)/i, 9, 1, 100_000],
  [/([+-]?\d+)\s+to\s+evasion\s+rating/i, 13, 1, 200_000],
  [/\+?(\d+)%\s+(?:chance\s+to\s+deflect|to\s+deflect)|굴절(?:\s*확률)?\s*\+?(\d+)%/i, 15, 0, 1000],
  [/([+-]?\d+)\s+to\s+runic\s+ward|룬\s*수호\s*([+-]?\d+)/i, 16, 0, 100_000],
  [/\+?(\d+)\s+to\s+(?:maximum\s+)?spirit|정신력\s*\+(\d+)/i, 22, 0, 10_000],
  [/(-?\d+)%\s+increased\s+(?:maximum\s+)?spirit|정신력\s*(-?\d+)%\s*증가/i, 23, 1, 10_000],
  [/([+-]?\d+)\s+to\s+maximum\s+mana|최대\s*마나\s*([+-]?\d+)/i, 40, 1, 100_000],
  [/(-?\d+)%\s+increased\s+maximum\s+mana|최대\s*마나\s*(-?\d+)%\s*증가/i, 41, 0, 10_000],
  [/(-?\d+)%\s+increased\s+mana\s+regeneration\s+rate|마나\s*재생\s*속도\s*(-?\d+)%\s*증가/i, 42, 0, 10_000],
  [/regenerate\s+(\d+(?:\.\d+)?)\s+mana\s+per\s+second|초당\s*마나\s*(\d+(?:\.\d+)?)\s*재생/i, 43, 0, 10_000],
  [/(-?\d+)%\s+increased\s+movement\s+speed|이동\s*속도\s*(-?\d+)%\s*증가/i, 44, 0, 500],
];
const OFFENSE_SIMPLE_RX: ReadonlyArray<[RegExp, number, number]> = [
  [/\+(\d+)\s+to\s+level\s+of\s+(?:all\s+)?(?:[\w\s]+\s+)?(?:skills|skill\s+gems|main\s+skill)|(?:모든\s*)?(?:주문|공격|근접|투사체|소환수|주력)?\s*스킬\s*(?:젬\s*)?레벨\s*\+(\d+)/i, 36, 50],
  [/gain\s+(\d+)%\s+of\s+(?:[\w\s]+\s+)?damage\s+as\s+extra/i, 33, 10_000],
  [/penetrates?\s+(\d+)%\s+(?:elemental|fire|cold|lightning|chaos)/i, 32, 500],
  [/(-?\d+)%\s+increased\s+(?:[\w\s]+\s+)?critical\s+(?:hit|strike)\s+chance|치명타\s*(?:명중\s*)?확률\s*(\d+)%\s*증가/i, 28, 10_000],
  [/\+?(-?\d+)%\s+(?:to|increased)\s+critical\s+(?:damage\s+bonus|strike\s+multiplier)|치명타\s*피해\s*보너스\s*\+?(\d+)%/i, 31, 10_000],
];
const DERIVED_SIMPLE_RX: ReadonlyArray<[RegExp, number, 1 | 3, number]> = [
  [/^maximum life is 1$|immune to chaos damage/i, 1, 3, -1],
  [/^chaos resistance is doubled$/i, 2, 3, -1],
  [/can attack as though using a quarterstaff while both of your hand slots are empty/i, 3, 3, -1],
  [/evasion\s+rating\s+from\s+equipped\s+helmet,\s*gloves\s+and\s+boots\s+is\s+doubled/i, 10, 3, -1],
  [/evasion\s+rating\s+from\s+equipped\s+body\s+armour\s+is\s+halved/i, 11, 3, -1],
  [/inherent\s+life\s+granted\s+by\s+strength\s+is\s+halved/i, 17, 3, -1],
  [/modifiers\s+to\s+maximum\s+fire\s+resistance\s+also\s+grant\s+maximum\s+cold\s+and\s+lightning\s+resistance/i, 9, 1, -1],
  [/non-unique\s+time-lost\s+jewels\s+have\s+(\d+)%\s+increased\s+radius/i, 6, 3, 100],
  [/(\d+)%\s+of\s+your\s+current\s+energy\s+shield\s+is\s+added\s+to\s+your\s+armour/i, 7, 3, 1],
  [/modifiers\s+to\s+fire\s+resistance\s+also\s+grant\s+cold\s+and\s+lightning\s+resistance\s+at\s+(\d+)%\s+of\s+their\s+value/i, 8, 3, 1],
  [/\+?(\d+)\s+to\s+armour\s+per\s+strength/i, 15, 3, 1],
  [/(\d+)%\s+increased\s+effect\s+of\s+small\s+passive\s+skills/i, 18, 3, 1],
  [/^defend\s+with\s+(\d+)%\s+of\s+armour$/i, 20, 3, 100],
  [/maximum\s+physical\s+damage\s+reduction\s+is\s+(\d+)%/i, 21, 3, 100],
  [/gain\s+deflection\s+rating\s+equal\s+to\s+(\d+)%\s+of\s+armour/i, 22, 3, 1],
  [/\+?(\d+)%\s+to\s+maximum\s+block\s+chance/i, 26, 1, 1],
];

function compileStatLine(rawLine: string): CompiledLine {
  const hit = lineCache.get(rawLine);
  if (hit) return hit;
  const line = rawLine.trim();
  if (!line) return EMPTY_LINE;

  const cond = compileConditionMask(rawLine), subj = subjectCode(line);
  if (subj === 4) {
    const res: CompiledLine = { raw: rawLine, subj, cond, ops: [], pEnd: 0, dOps: null, dTier: 0 };
    if (lineCache.size >= 16384) lineCache.clear();
    lineCache.set(rawLine, res);
    return res;
  }

  const lower = line.toLowerCase();
  const isPer = /\bper\s+(?:\d+\s+)?(?:item|spirit|strength|dexterity|intelligence|armour|evasion|energy\s+shield|summoned\s+totem|idol|minion)\b|\bfor\s+each\b/i.test(line);
  const ops: number[] = [];
  let dOps: number[] | null = null, dTier: 0 | 1 | 2 | 3 = 0, m: RegExpMatchArray | null;
  const pushD = (tier: 1 | 2 | 3, ...vals: number[]) => { (dOps ??= []).push(...vals); if (tier > dTier) dTier = tier; };

  if (subj === 0) {
    if ((m = line.match(/\+?(\d+)\s+to\s+all\s+attributes|모든\s*능력치\s*\+(\d+)/i))) { const v = mNum(m, 10_000); ops.push(0, v, 1, v, 2, v); }
    else for (const [rx, , op] of ATTR_RX) if ((m = line.match(rx))) ops.push(op, mNum(m, 10_000));
    if ((m = line.match(/(-?\d+)%\s+increased\s+(?:all\s+)?attributes|모든\s*능력치\s*(-?\d+)%\s*증가/i))) { const v = mNum(m, 10_000); ops.push(3, v, 4, v, 5, v); }
    else for (const [, rx, op] of ATTR_RX) if ((m = line.match(rx))) ops.push(op + 3, mNum(m, 10_000));

    for (const [rx, op, fl, cap] of PLAYER_SIMPLE_RX) {
      if ((fl & 1) && isPer) continue;
      if ((m = line.match(rx))) { const v = mNum(m, cap); ops.push(op, (fl & 2) ? 1 + v / 100 : v); }
    }
    if ((m = line.match(/(\d+)%\s+reduced\s+movement\s+speed|이동\s*속도\s*(\d+)%\s*감소/i))) ops.push(44, -mNum(m, 500));
    if ((m = line.match(/(\d+)%\s+reduced\s+mana\s+regeneration\s+rate|마나\s*재생\s*속도\s*(\d+)%\s*감소/i))) ops.push(42, -mNum(m, 1000));
    if (!isPer && !lower.includes('applies') && (m = line.match(/([+-]?\d+)\s+to\s+armour/i))) ops.push(11, safeModNum(m[1], 200_000));
    if (!/\bfrom\s+equipped\b/i.test(line)) {
      if ((m = line.match(/(-?\d+)%\s+increased\s+((?:armour|evasion(?:\s+rating)?|(?:maximum\s+)?energy\s+shield)(?:(?:\s*,\s*|\s+and\s+)(?:armour|evasion(?:\s+rating)?|(?:maximum\s+)?energy\s+shield))*)/i))) {
        const val = safeModNum(m[1], 10_000), body = m[2].toLowerCase();
        if (body.includes('armour')) ops.push(12, val);
        if (body.includes('evasion')) ops.push(14, val);
        if (body.includes('energy shield')) ops.push(10, val);
      } else {
        if ((m = line.match(/(?:최대\s*)?에너지\s*보호막\s*(-?\d+)%\s*증가/))) ops.push(10, safeModNum(m[1], 10_000));
        if ((m = line.match(/방어도\s*(-?\d+)%\s*증가/))) ops.push(12, safeModNum(m[1], 10_000));
        if ((m = line.match(/회피\s*(-?\d+)%\s*증가/))) ops.push(14, safeModNum(m[1], 10_000));
      }
    }
    if (lower.includes('resistan') || line.includes('저항')) {
      const noMax = !lower.includes('maximum') && !line.includes('최대');
      if ((m = line.match(/([+-]?\d+)%\s+to\s+maximum\s+(?:all\s+)?elemental\s+resistances?/i))) ops.push(19, safeModNum(m[1], 100));
      else if ((m = line.match(RX_ALL_ELE))) {
        const val = mNum(m, 1000);
        ops.push(17, val, 47, val);
      } else if (noMax && (m = line.match(RX_ONE_ELE))) {
        const val = safeModNum(m[1] ?? m[4], 1000);
        ops.push(17, val / 3);
        const el = m[2]?.toLowerCase() ?? m[3];
        if (el === 'fire' || el === '화염') ops.push(18, val);
        else if (el === 'cold' || el === '냉기') ops.push(45, val);
        else if (el === 'lightning' || el === '번개') ops.push(46, val);
      }
      if ((m = line.match(/([+-]?\d+)%\s+to\s+maximum\s+chaos\s+resistance/i))) ops.push(21, safeModNum(m[1], 100));
      else if (noMax && (m = line.match(/([+-]?\d+)%\s+to\s+chaos\s+resistance|카오스\s*저항\s*([+-]?\d+)%/i))) ops.push(20, mNum(m, 1000));
    }

    for (const [rx, dOp, tier, div] of DERIVED_SIMPLE_RX) if ((m = line.match(rx))) pushD(tier, ...(div < 0 ? [dOp] : [dOp, +m[1] / div]));
    if ((m = line.match(/\+?(\d+(?:\.\d+)?)%\s+to\s+critical\s+hit\s+chance\s+per\s+(\d+)\s+item\s+energy\s+shield\s+on\s+equipped\s+armour/i))) pushD(3, 4, +m[1], +m[2]);
    if ((m = line.match(/(\d+(?:\.\d+)?)%\s+more\s+attack\s+speed\s+per\s+(\d+)\s+item\s+evasion\s+on\s+equipped\s+armour/i))) pushD(3, 5, +m[1], +m[2]);
    if ((m = line.match(/(\d+)%\s+reduced\s+bonuses\s+gained\s+from\s+equipped\s+focus/i))) pushD(3, 12, Math.max(0, 1 - +m[1] / 100));
    if ((m = line.match(/\+?(\d+)\s+to\s+armour\s+for\s+each\s+connected\s+notable\s+passive\s+skill\s+allocated/i))) pushD(3, 13, +m[1]);
    if ((m = line.match(/\+?(\d+)\s+to\s+armour\s+per\s+(\d+)\s+spirit/i))) pushD(3, 14, +m[1] / Math.max(1, +m[2]));
    if ((m = line.match(/(\d+)%\s+increased\s+(spell\s+)?damage\s+per\s+(\d+)\s+strength/i))) pushD(3, 16, +m[1], +m[3], m[2] ? 1 : 0);
    if ((m = line.match(/persistent\s+buffs\s+have\s+(\d+)%\s+less\s+reservation/i))) pushD(3, 19, Math.max(0.1, 1 - +m[1] / 100));
    if ((m = line.match(/\+?(\d+)%\s+of\s+armour\s+also\s+applies\s+to\s+elemental\s+damage/i))) pushD(1, 23, +m[1], /while\s+shapeshifted/i.test(line) ? 1 : 0);
    if ((m = line.match(/\+?(\d+)%\s+of\s+armour\s+also\s+applies\s+to\s+(fire|cold|lightning|chaos)\s+damage/i))) {
      const t = m[2].toLowerCase();
      pushD(1, 24, +m[1], t === 'fire' ? 0 : t === 'cold' ? 1 : t === 'lightning' ? 2 : 3, /while\s+shapeshifted/i.test(line) ? 1 : 0);
    }
    if ((m = line.match(/(\d+)%\s+increased\s+block\s+chance|막기\s*확률\s*(\d+)%\s*증가/i))) pushD(1, 25, mNum(m), /while\s+your\s+companion/i.test(line) ? 1 : 0);
    if ((m = line.match(/(\d+)%\s+increased\s+damage\s+per\s+(\d+)\s+of\s+your\s+lowest\s+attribute/i))) pushD(3, 27, +m[1], +m[2]);
    if ((m = line.match(/(\d+)%\s+(?:increased|more)\s+(armour|evasion(?:\s+rating)?|energy\s+shield)\s+from\s+equipped\s+(helmet|body\s+armour|gloves|boots|focus)/i))) {
      const sr = m[2].toLowerCase();
      pushD(2, 28, +m[1], sr.includes('armour') ? 0 : sr.includes('evasion') ? 1 : 2, slotCodeOf(m[3].toLowerCase()));
    }
    if ((m = line.match(/\+?(\d+)\s+to\s+(evasion\s+rating|maximum\s+energy\s+shield|armour|maximum\s+life)\s+per\s+(\d+)\s+(?:item\s+)?(energy\s+shield|evasion(?:\s+rating)?|armour)\s+on\s+equipped\s+(helmet|body\s+armour|gloves|boots)/i))) {
      const tr = m[2].toLowerCase(), sr = m[4].toLowerCase();
      pushD(2, 29, +m[1], tr.includes('evasion') ? 1 : tr.includes('energy') ? 2 : tr.includes('life') ? 3 : 0, +m[3], sr.includes('evasion') ? 1 : sr.includes('armour') ? 0 : 2, slotCodeOf(m[5].toLowerCase()));
    }
  }

  const pEnd = ops.length;
  for (const [rx, op, cap] of OFFENSE_SIMPLE_RX) if ((m = line.match(rx))) ops.push(op, mNum(m, cap));
  if ((m = line.match(/adds\s+(\d+)\s+to\s+(\d+)\s+(?:physical|fire|cold|lightning|chaos)\s+damage|(?:물리|화염|냉기|번개|카오스)\s*피해\s*(\d+)~(\d+)\s*추가/i))) {
    ops.push(34, safeModNum(m[1] ?? m[3], 100_000), 35, safeModNum(m[2] ?? m[4], 100_000));
  }
  if (!lower.includes('movement') && !line.includes('이동') && (m = line.match(/(-?\d+)%\s+increased\s+(?:attack\s+and\s+cast|attack|cast|skill)\s+speed|(?:공격\s*및\s*시전|공격|시전)\s*속도\s*(-?\d+)%\s*증가/i))) {
    const isAtk = (lower.includes('attack') && !lower.includes('cast')) || (line.includes('공격') && !line.includes('시전'));
    const isCast = (lower.includes('cast') && !lower.includes('attack')) || (line.includes('시전') && !line.includes('공격'));
    ops.push(isAtk ? 52 : isCast ? 53 : 26, mNum(m, 10_000));
  }
  if (!isPer && !lower.includes('taken') && !lower.includes('critical damage') && !line.includes('치명타 피해') && !lower.includes('ailment')) {
    if ((m = line.match(/(-?\d+)%\s+increased\s+(?:(?:spell|attack|elemental|physical|lightning|cold|fire|chaos|minion|area|projectile|melee|bow|crossbow|quarterstaff|spear|dagger|trap|critical)\s+)*damage|(?:물리|원소|주문|공격|소환수|카오스|화염|냉기|번개|범위|투사체|모든)?\s*피해\s*(-?\d+)%\s*증가/i))) {
      const isSp = (lower.includes('spell damage') && !lower.includes('attack')) || (line.includes('주문 피해') && !line.includes('공격'));
      const isAt = (lower.includes('attack damage') && !lower.includes('spell')) || (line.includes('공격 피해') && !line.includes('주문'));
      ops.push(isAt ? 54 : isSp ? 55 : 24, mNum(m, 50_000));
    }
  }
  if (!lower.includes('taken') && !lower.includes('stun') && !lower.includes('ailment')) {
    if ((m = line.match(/(\d+)%\s+more\s+(?:[\w\s]+\s+)?damage/i))) { const v = safeModNum(m[1], 500); if (v <= 60) ops.push(51, 1 + v / 100); }
    if ((m = line.match(/(\d+)%\s+less\s+(?:[\w\s]+\s+)?damage/i))) { const v = safeModNum(m[1], 500); if (v <= 60) ops.push(51, Math.max(0.25, 1 - v / 100)); }
  }

  const res: CompiledLine = { raw: rawLine, subj, cond, ops, pEnd, dOps, dTier };
  if (lineCache.size >= 16384) lineCache.clear();
  lineCache.set(rawLine, res);
  return res;
}

const allowOff = (subj: 0 | 1 | 2 | 3 | 4, isMin?: boolean, isTot?: boolean) =>
  subj === 0 || (subj === 1 ? isMin !== false : subj === 2 ? isTot !== false : subj === 3 && (isMin === true || isTot === true || (isMin === undefined && isTot === undefined)));

function initBuf(buf: Float64Array, off: number): void {
  buf.fill(0, off, off + STRIDE);
  buf[off + 8] = buf[off + 25] = buf[off + 27] = buf[off + 29] = 1;
}

function applyLineToBuf(
  cl: CompiledLine, buf: Float64Array, off: number, scale: number, skipCrit: boolean,
  isAtk?: boolean, isMin?: boolean, isTot?: boolean, multOut?: [number, number],
): void {
  const ops = cl.ops, pEnd = cl.pEnd;
  for (let i = 0; i < pEnd; i += 2) {
    const op = ops[i], v = ops[i + 1];
    if (op === 50) { if (multOut) multOut[0] = clampMult(multOut[0] * v); else buf[off + 8] = clampMult(buf[off + 8] * v); }
    else buf[off + op] += v * scale;
  }
  if (pEnd < ops.length && allowOff(cl.subj, isMin, isTot)) {
    for (let i = pEnd; i < ops.length; i += 2) {
      const op = ops[i], v = ops[i + 1];
      if (op < 36) { if (op !== 28 || !skipCrit) buf[off + op] += v * scale; }
      else if (op === 36) buf[off + 36] += v;
      else if (op === 52) { if (isAtk !== false) buf[off + 26] += v * scale; }
      else if (op === 53) { if (isAtk !== true) buf[off + 26] += v * scale; }
      else if (op === 54) { if (isAtk !== false) buf[off + 24] += v * scale; }
      else if (op === 55) { if (isAtk !== true) buf[off + 24] += v * scale; }
      else if (op === 51) { if (multOut) multOut[1] = clampMult(multOut[1] * v); else buf[off + 25] = clampMult(buf[off + 25] * v); }
    }
  }
}

const MULT_PAIR: [number, number] = [1, 1];
function applyScaledNodeLines(
  lines: CompiledLine[], buf: Float64Array, off: number, scale: number, skipCrit: boolean,
  isAtk: boolean | undefined, isMin: boolean | undefined, isTot: boolean | undefined,
  cMask: readonly [number, number] | null,
): number {
  let skipped = 0;
  MULT_PAIR[0] = MULT_PAIR[1] = 1;
  for (let i = 0; i < lines.length; i++) {
    const cl = lines[i];
    if (cMask !== null && !isConditionMaskActive(cl.cond, cMask[0], cMask[1])) { skipped++; continue; }
    applyLineToBuf(cl, buf, off, scale, skipCrit, isAtk, isMin, isTot, MULT_PAIR);
  }
  if (MULT_PAIR[0] !== 1) buf[off + 8] = clampMult(buf[off + 8] * (1 + (MULT_PAIR[0] - 1) * scale));
  if (MULT_PAIR[1] !== 1) buf[off + 25] = clampMult(buf[off + 25] * (1 + (MULT_PAIR[1] - 1) * scale));
  return skipped;
}

const TMP_ACC_BUF = new Float64Array(STRIDE);
export function applyStatLine(
  rawLine: string, acc: StatAccumulator,
  opts: { isPassiveTree?: boolean; rule10ZeroTreeCrit?: boolean; isAttackSkill?: boolean; isMinionSkill?: boolean; isTotemSkill?: boolean } = {},
): void {
  const cl = compileStatLine(rawLine);
  if (cl.ops.length === 0) return;
  initBuf(TMP_ACC_BUF, 0);
  applyLineToBuf(cl, TMP_ACC_BUF, 0, 1, Boolean(opts.isPassiveTree && opts.rule10ZeroTreeCrit), opts.isAttackSkill, opts.isMinionSkill, opts.isTotemSkill);
  const rec = acc as unknown as Record<string, number>;
  for (let i = 0; i < ACC_KEYS.length; i++) {
    const v = TMP_ACC_BUF[i];
    if (i === 8 || i === 25 || i === 27 || i === 29) { if (v !== 1) rec[ACC_KEYS[i]] = clampMult(rec[ACC_KEYS[i]] * v); }
    else if (v !== 0) rec[ACC_KEYS[i]] += v;
  }
}

const TRACE_SLOTS: ReadonlyArray<[number, keyof Pob2CalcTrace['sources']]> = [
  [0, 'str'], [3, 'incStr'], [1, 'dex'], [4, 'incDex'], [2, 'int'], [5, 'incInt'], [6, 'flatLife'], [7, 'incLife'],
  [9, 'flatEs'], [10, 'incEs'], [11, 'flatArmour'], [12, 'incArmour'], [13, 'flatEvasion'], [14, 'incEvasion'],
  [16, 'runicWard'], [15, 'deflect'], [20, 'chaosRes'], [22, 'spirit'], [23, 'incSpirit'],
  [24, 'incDmg'], [33, 'extraDmg'], [32, 'pen'], [28, 'critInc'], [30, 'flatCrit'], [31, 'critMulti'], [26, 'incSpeed'],
];
const ELE_KEYS = [['fireRes', 'fireResRaw', 'maxFireRes', 'maxFireResBonus'], ['coldRes', 'coldResRaw', 'maxColdRes', 'maxColdResBonus'], ['lightningRes', 'lightningResRaw', 'maxLightningRes', 'maxLightningResBonus']] as const;

const T_BUF = new Float64Array(STRIDE);
function addSrc(trace: Pob2CalcTrace, k: keyof Pob2CalcTrace['sources'], cat: CalcSourceCategory, src: string, det: string, val: number, raw?: string): void {
  if (val !== 0) trace.sources[k].push(raw !== undefined ? { category: cat, sourceKo: src, detailKo: det, value: val, rawLine: raw } : { category: cat, sourceKo: src, detailKo: det, value: val });
}
const addDer = (trace: Pob2CalcTrace, k: keyof Pob2CalcTrace['sources'], det: string, val: number) => addSrc(trace, k, 'derived', '파생 규칙', det, val);

function recordBufToTrace(trace: Pob2CalcTrace, meta: TraceMeta, buf: Float64Array, sc: number): void {
  const s = trace.sources;
  for (let i = 0; i < TRACE_SLOTS.length; i++) { const v = buf[TRACE_SLOTS[i][0]] * sc; if (v !== 0) s[TRACE_SLOTS[i][1]].push({ ...meta, value: v }); }
  if (buf[8] !== 1) s.moreLife.push({ ...meta, value: 1 + (buf[8] - 1) * sc });
  if (buf[19] !== 0) {
    const v = buf[19] * sc;
    for (let i = 0; i < 3; i++) { trace[ELE_KEYS[i][3]] += v; s[ELE_KEYS[i][2]].push({ ...meta, value: v }); }
  }
  if (buf[21] !== 0) { const v = buf[21] * sc; trace.maxChaosResBonus += v; s.maxChaosRes.push({ ...meta, value: v }); }
  if (buf[36] !== 0) s.skillLevel.push({ ...meta, value: buf[36] });
  if (buf[34] !== 0 || buf[35] !== 0) {
    const mn = buf[34] * sc, mx = buf[35] * sc;
    s.flatAdd.push({ ...meta, detailKo: `${meta.detailKo} (${Math.round(mn)}~${Math.round(mx)})`, value: (mn + mx) / 2 });
  }
  if (buf[25] !== 1) s.moreDmg.push({ ...meta, value: 1 + (buf[25] - 1) * sc });
  if (buf[29] !== 1) s.critMore.push({ ...meta, value: 1 + (buf[29] - 1) * sc });
  if (buf[27] !== 1) s.moreSpeed.push({ ...meta, value: 1 + (buf[27] - 1) * sc });
}

function recordPerElemResist(trace: Pob2CalcTrace, rawLine: string, meta: TraceMeta, sc: number, hasAllMax: boolean): void {
  const line = rawLine.trim();
  if (!line || subjectCode(line) !== 0 || hasAllMax) return;
  const lower = line.toLowerCase(), isCond = /\b(?:per\s+\d+|if\s+you\s+have\s+at\s+least)\b/i.test(line);
  const push = (idx: number, v: number, mx: boolean) => {
    if (!v) return;
    const ek = ELE_KEYS[idx];
    if (mx) { trace[ek[3]] += v; trace.sources[ek[2]].push({ ...meta, value: v }); }
    else { trace[ek[1]] += v; trace.sources[ek[0]].push({ ...meta, value: v }); }
  };
  const eIdx = (el: string) => (el === 'fire' || el === '화염' ? 0 : el === 'cold' || el === '냉기' ? 1 : 2);
  let m = line.match(/([+-]?\d+)%\s+to\s+all\s+maximum\s+elemental\s+resistances?|최대\s*모든\s*원소\s*저항\s*([+-]?\d+)%/i);
  if (m && !isCond) { const v = mNum(m, 100) * sc; push(0, v, true); push(1, v, true); push(2, v, true); return; }
  m = line.match(/([+-]?\d+)%\s+to\s+maximum\s+(fire|cold|lightning)\s+resistance|최대\s*(화염|냉기|번개)\s*저항\s*([+-]?\d+)%/i);
  if (m && !isCond) { push(eIdx((m[2] ?? m[3]).toLowerCase()), safeModNum(m[1] ?? m[4], 100) * sc, true); return; }
  if ((m = line.match(RX_ALL_ELE))) { const v = mNum(m, 1000) * sc; push(0, v, false); push(1, v, false); push(2, v, false); return; }
  if (!lower.includes('maximum') && !line.includes('최대') && (m = line.match(RX_ONE_ELE))) push(eIdx((m[2] ?? m[3]).toLowerCase()), safeModNum(m[1] ?? m[4], 1000) * sc, false);
}

function traceLine(trace: Pob2CalcTrace, cl: CompiledLine, skipC: boolean, isAtk: boolean, isMin: boolean, isTot: boolean, meta: TraceMeta, sc: number): void {
  initBuf(T_BUF, 0);
  applyLineToBuf(cl, T_BUF, 0, 1, skipC, isAtk, isMin, isTot);
  recordBufToTrace(trace, meta, T_BUF, sc);
  recordPerElemResist(trace, cl.raw, meta, sc, T_BUF[19] !== 0);
}

function emitInitTrace(trace: Pob2CalcTrace, cls: Pob2ClassDef | undefined, state: Pob2BuildState, cfg: Pob2BuildConfig, bStr: number, bDex: number, bInt: number, lvlLife: number, penPct: number): void {
  const cn = cls?.nameKo ?? state.classId;
  addSrc(trace, 'str', 'base', '기본', `${cn} 기본 힘`, bStr);
  addSrc(trace, 'dex', 'base', '기본', `${cn} 기본 민첩`, bDex);
  addSrc(trace, 'int', 'base', '기본', `${cn} 기본 지능`, bInt);
  addSrc(trace, 'flatLife', 'base', '기본', `레벨 ${state.level} 기본 생명력 (28 + ${state.level} × 12)`, lvlLife);
  addSrc(trace, 'flatLife', 'quest', '퀘스트 보상', '캠페인 영구 생명력', cfg.quest.life);
  addSrc(trace, 'spirit', 'quest', '퀘스트 보상', '캠페인 영구 정신력', cfg.quest.spirit);
  const pd = cfg.resistPenaltyActs === null ? `캠페인 저항 페널티 (자동 · 레벨 ${state.level})` : `캠페인 저항 페널티 (${cfg.resistPenaltyActs}막 완료)`;
  const qVals = [cfg.quest.fireResPct, cfg.quest.coldResPct, cfg.quest.lightningResPct];
  const qLbls = ['캠페인 영구 화염 저항', '캠페인 영구 냉기 저항', '캠페인 영구 번개 저항'];
  for (let i = 0; i < 3; i++) {
    if (penPct) { trace[ELE_KEYS[i][1]] += penPct; addSrc(trace, ELE_KEYS[i][0], 'base', '캠페인 페널티', pd, penPct); }
    if (qVals[i]) { trace[ELE_KEYS[i][1]] += qVals[i]; addSrc(trace, ELE_KEYS[i][0], 'quest', '퀘스트 보상', qLbls[i], qVals[i]); }
  }
}

function emitDerivedTrace(
  trace: Pob2CalcTrace, buf: Float64Array, gear: Record<GearSlotId, EquippedGearSlot>, isAtk: boolean,
  dDblEva: number, dHalfEva: number, dFocus: number, hpCritB: number, hpSpdM: number, hpEs: number, hpEva: number,
): void {
  trace.rawStr = buf[0]; trace.incStrPct = buf[3]; trace.rawDex = buf[1]; trace.incDexPct = buf[4]; trace.rawInt = buf[2]; trace.incIntPct = buf[5];
  const strV = Math.round(buf[0] * (1 + buf[3] / 100)), dexV = Math.round(buf[1] * (1 + buf[4] / 100)), intV = Math.round(buf[2] * (1 + buf[5] / 100));
  addDer(trace, 'flatLife', `힘 보정 (${strV} × ${D[15]}${D[15] === 1 ? ' · 거인의 피' : ''})`, strV * D[15]);
  if (D[11] > 0 && buf[18] > 0) {
    const sh = buf[18] * (D[11] / 100), det = `${trace.fireResShareLabels[0] ?? '화염 저항 공유'} (화염 저항 +${Math.round(buf[18])}%의 ${D[11]}%)`;
    trace.coldResRaw += sh; trace.lightningResRaw += sh; addDer(trace, 'coldRes', det, sh); addDer(trace, 'lightningRes', det, sh);
  }
  if (dDblEva) addDer(trace, 'flatEvasion', `${DR.dblEvaLbl} (투구·장갑·장화 회피 2배)`, dDblEva);
  if (dHalfEva) addDer(trace, 'flatEvasion', `${DR.halfEvaLbl} (갑옷 회피 절반)`, dHalfEva);
  if (dFocus) addDer(trace, 'flatEs', `${DR.focusLbl} (집중구 보너스 감소)`, dFocus);
  if (D[13] > 0) addDer(trace, 'flatArmour', `${DR.armSpLbl?.join(', ') || '정신력 기반 방어도'} (정신력 비례 방어도)`, Math.round(buf[22] * (1 + buf[23] / 100) * D[13]));
  if (D[14] > 0) addDer(trace, 'flatArmour', `${DR.armStrLbl?.join(', ') || '힘 기반 방어도'} (힘 ${strV} × ${D[14]})`, Math.round(strV * D[14]));
  if (DR.dmgStr) for (let i = 0; i < DR.dmgStr.length; i++) { const [pct, div, spO] = DR.dmgStr[i]; if (!(spO && isAtk)) addDer(trace, 'incDmg', `${DR.dmgStrLbl?.[i] ?? '힘 비례 피해'} (힘 ${strV}, ${div}당 +${pct}%)`, Math.floor(strV / Math.max(1, div)) * pct); }
  if (DR.dmgLow) { const lo = Math.min(strV, dexV, intV); for (let i = 0; i < DR.dmgLow.length; i++) { const [pct, div] = DR.dmgLow[i]; addDer(trace, 'incDmg', `${DR.dmgLowLbl?.[i] ?? '최저 능력치 비례 피해'} (최저 ${lo}, ${div}당 +${pct}%)`, Math.floor(lo / Math.max(1, div)) * pct); } }
  if (DR.slotRules) {
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < DR.slotRules.length; i++) {
      const r = DR.slotRules[i];
      if (r[0] !== (pass === 0)) continue;
      const res = applySlotRule(r[0], r[1], r[2], r[3], r[4], r[5], gear, null, 0);
      if (res && res[1]) addDer(trace, res[0], `${r[6] ?? (r[0] ? (r[2] === 0 ? '부위 방어도 증폭' : r[2] === 1 ? '부위 회피 증폭' : '부위 ES 증폭') : '부위 교차 스케일링')} (${res[2]})`, res[1]);
    }
  }
  if (hpCritB) addDer(trace, 'flatCrit', `공허한 손바닥 기법 (방어구 ES ${hpEs})`, hpCritB);
  if (hpSpdM !== 1) addDer(trace, 'moreSpeed', `공허한 손바닥 기법 (방어구 회피 ${hpEva})`, hpSpdM);
}

function emitOffenseTrace(
  trace: Pob2CalcTrace, sk: Pob2ActiveSkill, setup: SkillLinkSetup, actSups: CSup[], buf: Float64Array,
  unarmed: boolean, sNoCrit: boolean, enemyResPct: number, enemyTakenPct: number,
  rawInc: number, totInc: number, totMore: number, totExt: number, totPen: number,
  effERes: number, resMult: number, effCritCh: number, effCritM: number, critAvg: number,
  aps: number, avgHit: number, effDps: number, manaCast: number,
): void {
  const sInc: CalcSourceEntry[] = [], sMore: CalcSourceEntry[] = [], sEx: CalcSourceEntry[] = [], sPn: CalcSourceEntry[] = [];
  const sCI: CalcSourceEntry[] = [], sCM: CalcSourceEntry[] = [], sCMu: CalcSourceEntry[] = [], sIS: CalcSourceEntry[] = [], sMS: CalcSourceEntry[] = [];
  if (SB_OUT[1]) sInc.push({ category: 'support', sourceKo: '스킬 퀄리티', detailKo: `젬 퀄리티 ${setup.quality}%`, value: SB_OUT[1] });
  for (const cs of actSups) {
    const g = cs.g, meta = { category: 'support' as const, sourceKo: '보조 젬', detailKo: g.nameKo };
    if (g.incDmgPct) sInc.push({ ...meta, value: g.incDmgPct });
    if (g.moreDmgPct) sMore.push({ ...meta, value: cs.mDmg });
    if (g.extraDmgPct) sEx.push({ ...meta, value: g.extraDmgPct });
    if (g.penPct) sPn.push({ ...meta, value: g.penPct });
    if (g.critChancePct) sCI.push({ ...meta, value: g.critChancePct });
    if (g.critChanceMorePct) sCM.push({ ...meta, value: cs.cMore });
    if (g.critMultiPct) sCMu.push({ ...meta, value: g.critMultiPct });
    if (g.incSpeedPct) sIS.push({ ...meta, value: g.incSpeedPct });
    if (g.moreSpeedPct) sMS.push({ ...meta, value: cs.mSpd });
  }
  const corruptionBonus = gemLevelWithCorruption(setup) - setup.gemLevel;
  addSrc(trace, 'skillLevel', 'base', setup.nameKo, '타락으로 인한 젬 레벨', corruptionBonus);
  trace.offense = {
    skillId: sk.id, skillNameKo: sk.nameKo, isAttack: sk.isAttack, unarmedQuarterstaff: unarmed,
    baseGemLevel: setup.gemLevel, skillLevelBonus: buf[36] + corruptionBonus, effectiveGemLevel: SB_OUT[0],
    quality: setup.quality, qualityIncPct: SB_OUT[1], rawBaseAvg: SB_OUT[2],
    flatAddMin: buf[34], flatAddMax: buf[35], rawIncDmgPct: rawInc,
    totalIncDmgPct: totInc, totalMoreMult: totMore, totalExtraDmgPct: totExt,
    baseCritPct: SB_OUT[4], critIncPct: buf[28] + SUP_V[4], flatCritBonusPct: buf[30],
    critMoreMult: buf[29] * SUP_V[5], critsDisabled: sNoCrit, effectiveCritChancePct: effCritCh,
    effectiveCritMultiPct: effCritM, critAvgMult: critAvg, enemyResPct,
    totalPenPct: totPen, effectiveEnemyResPct: effERes, resMult,
    enemyDamageTakenIncPct: enemyTakenPct, enemyTakenMult: SB_OUT[6],
    baseSpeed: SB_OUT[3], incSpeedPct: buf[26] + SUP_V[3], moreSpeedMult: buf[27] * SUP_V[2],
    actionsPerSec: aps, avgHit, effectiveDps: effDps, manaCostPerCast: manaCast, manaPerSec: Math.round(manaCast * aps),
    supportIncDmg: sInc, supportMoreDmg: sMore, supportExtraDmg: sEx, supportPen: sPn,
    supportCritInc: sCI, supportCritMore: sCM, supportCritMulti: sCMu, supportIncSpeed: sIS, supportMoreSpeed: sMS,
  };
}

function finalizeTrace(trace: Pob2CalcTrace, buf: Float64Array, shield: boolean): void {
  const d = DEF_OUT;
  Object.assign(trace, {
    smallPassiveEffectPct: D[16], hasChaosInoculation: D[0] !== 0, doubleChaosRes: D[1] !== 0, strLifePerPoint: D[15],
    esAddedToArmourPct: D[10], esAddedToArmour: d[2], fireResSharePct: D[11], defendArmourMult: D[18],
    maxPhysMitRatioCap: D[19], deflectFromArmourPct: D[20], armourToElePct: buf[39],
    hasShieldEquipped: shield, incBlockPct: buf[37], maxBlockBonus: buf[38], maxBlockPct: d[21], effectiveBlockPct: d[22], blockMult: d[23],
    persistentBuffResMult: D[17], flatLife: buf[6], incLifePct: buf[7], moreLifeMult: buf[8],
    flatEs: buf[9], incEsPct: buf[10], flatArmour: buf[11], incArmourPct: buf[12], flatEvasion: buf[13], incEvasionPct: buf[14],
    runicWard: buf[16], directDeflectPct: buf[15], deflectPool: d[6], evaDeflectBonus: d[7], deflectEhpMult: d[20],
    rawEvadeChance: d[18], avoidMult: d[19], hitPool: d[12], physMitRatio: d[13], effectiveEleMit: d[15], avgMit: d[17],
    rawSpirit: buf[22], incSpiritPct: buf[23], chaosResAdditive: buf[20],
  });
}

interface TreeIdx {
  n: number; id2i: Map<string, number>; i2id: string[]; nodes: Pob2TreeNode[];
  kind: Uint8Array; asc: Uint8Array; ascN: (string | undefined)[];
  x: Float64Array; y: Float64Array; aOff: Int32Array; aTgt: Int32Array;
  clsMap: Map<string, Pob2ClassDef>; lines: (CompiledLine[] | undefined)[];
  dTier: Uint8Array; allDone: boolean;
  bEp: number; bSeen: Int32Array; bQ: Int32Array; bPar: Int32Array; bDist: Int32Array; bCpx: Uint8Array;
  aEp: number; aSeen: Int32Array; tmpNodes: Int32Array; sBuf: Float64Array | null;
}
const treeIdxCache = new WeakMap<Pob2TreeData, TreeIdx>();
function getTreeIdx(tree: Pob2TreeData): TreeIdx {
  const hit = treeIdxCache.get(tree);
  if (hit) return hit;
  const i2id = Object.keys(tree.nodes), n = i2id.length, id2i = new Map<string, number>();
  // Length, then every index is written. A hole reads as undefined, same as a filled slot before assignment.
  // oxlint-disable-next-line no-new-array
  const nodes: Pob2TreeNode[] = new Array(n), kind = new Uint8Array(n), asc = new Uint8Array(n);
  // oxlint-disable-next-line no-new-array
  const ascN: (string | undefined)[] = new Array(n), x = new Float64Array(n), y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const id = i2id[i], nd = tree.nodes[id];
    id2i.set(id, i); nodes[i] = nd; x[i] = nd.x; y[i] = nd.y; asc[i] = nd.asc ? 1 : 0; ascN[i] = nd.asc;
    kind[i] = nd.kind === 'small' ? 1 : nd.kind === 'notable' ? 2 : nd.kind === 'keystone' ? 3
      : nd.kind === 'jewel' ? 4 : nd.kind === 'start' ? 0 : nd.kind === 'ascStart' ? 5 : nd.kind === 'ascSmall' ? 6 : 7;
  }
  let tot = 0;
  for (let i = 0; i < n; i++) tot += nodes[i].adj.length;
  const aOff = new Int32Array(n + 1), aTgt = new Int32Array(tot);
  let cur = 0;
  for (let i = 0; i < n; i++) {
    aOff[i] = cur;
    // Mastery artwork is linked in the export, but cannot connect two paid passives.
    if (nodes[i].isOnlyImage) continue;
    for (const aj of nodes[i].adj) {
      const t = id2i.get(aj);
      if (t !== undefined && !nodes[t].isOnlyImage) aTgt[cur++] = t;
    }
  }
  aOff[n] = cur;
  const ti: TreeIdx = {
    n, id2i, i2id, nodes, kind, asc, ascN, x, y, aOff, aTgt: cur === tot ? aTgt : aTgt.subarray(0, cur),
    clsMap: new Map(tree.classes.map((c) => [c.id, c])),
    // oxlint-disable-next-line no-new-array -- index reads only; empty slots stay holes until nodeLines fills them
    lines: new Array(n),
    dTier: new Uint8Array(n),
    allDone: false,
    bEp: 0, bSeen: new Int32Array(n), bQ: new Int32Array(n), bPar: new Int32Array(n), bDist: new Int32Array(n),
    bCpx: new Uint8Array(n), aEp: 0, aSeen: new Int32Array(n), tmpNodes: new Int32Array(n), sBuf: null,
  };
  treeIdxCache.set(tree, ti);
  return ti;
}

function nodeLines(ti: TreeIdx, u: number): CompiledLine[] {
  const hit = ti.lines[u];
  if (hit) return hit;
  const stats = ti.nodes[u].stats;
  if (stats.length === 0) return (ti.lines[u] = []);
  // oxlint-disable-next-line no-new-array -- length, then every index is assigned in the loop below
  const arr = new Array<CompiledLine>(stats.length);
  let tier = 0;
  for (let i = 0; i < stats.length; i++) { const cl = compileStatLine(stats[i]); arr[i] = cl; if (cl.dTier > tier) tier = cl.dTier; }
  ti.dTier[u] = tier;
  return (ti.lines[u] = arr);
}

interface CSup { g: Pob2SupportGem; idx: number; mDmg: number; mSpd: number; cMore: number; mana: number; fl: number; }
interface CAct { sk: Pob2ActiveSkill; min: boolean; tot: boolean; totTag: boolean; wcTag: boolean; }
interface GemsIdx { actMap: Map<string, CAct>; supMap: Map<string, CSup>; topNext: CSup[]; anyPos: CSup[]; topBySk: Map<string, CSup[]>; }
const gemsIdxCache = new WeakMap<Pob2GemsData, GemsIdx>();
function getGemsIdx(data: Pob2GemsData): GemsIdx {
  const hit = gemsIdxCache.get(data);
  if (hit) return hit;
  const actMap = new Map<string, CAct>();
  for (let i = 0; i < data.activeSkills.length; i++) {
    const sk = data.activeSkills[i], low = sk.tags.map((t) => t.toLowerCase());
    const ca: CAct = { sk, min: sk.tags.includes('minion'), tot: sk.tags.includes('totem'), totTag: low.includes('totem'), wcTag: low.includes('warcry') };
    if (sk.calculationAvailable !== false) actMap.set(sk.id, ca);
  }
  const supMap = new Map<string, CSup>(), topNext: CSup[] = [], anyPos: CSup[] = [];
  for (let i = 0; i < data.supportGems.length; i++) {
    const g = data.supportGems[i];
    if (g.calculationAvailable === false) continue;
    const hasTop = g.moreDmgPct > 0 || g.moreSpeedPct > 0 || g.incSpeedPct > 0 || g.critMultiPct > 0 || g.penPct > 0 || g.extraDmgPct > 0;
    const hasPos = hasTop || g.incDmgPct > 0 || g.critChancePct > 0 || g.critChanceMorePct > 0;
    const tags = new Set(g.tags.map((t) => t.toLowerCase())), ts = g.tagString.toLowerCase(), nl = g.name.toLowerCase();
    let fl = 0;
    if (tags.has('totem') || nl.includes('totem')) fl |= 1;
    if (tags.has('warcry') || nl.includes('warcry')) fl |= 2;
    if (nl.includes('retaliat') || nl.includes('combo finisher') || nl.includes('alignment') || nl.includes('long fuse')) fl |= 4;
    if ((tags.has('spell') || ts.includes('spell')) && !tags.has('attack')) fl |= 8;
    if ((tags.has('melee') || tags.has('attack') || ts.includes('melee') || ts.includes('attack')) && !tags.has('spell')) fl |= 16;
    if (g.id === 'SupportControlledDestructionPlayer' || g.desc.toLowerCase().includes('preventing them from dealing critical hits')) fl |= 32;
    const cs: CSup = { g, idx: i, mDmg: Math.max(0.25, 1 + g.moreDmgPct / 100), mSpd: Math.max(0.35, 1 + g.moreSpeedPct / 100), cMore: Math.max(0.2, 1 + g.critChanceMorePct / 100), mana: Math.max(0.5, g.manaMult / 100), fl };
    supMap.set(g.id, cs);
    if (hasTop) topNext.push(cs);
    if (hasPos) anyPos.push(cs);
  }
  const gi: GemsIdx = { actMap, supMap, topNext, anyPos, topBySk: new Map() };
  gemsIdxCache.set(data, gi);
  return gi;
}

const supCompat = (cs: CSup, ca: CAct) =>
  ((cs.fl & 1) === 0 || ca.totTag) && ((cs.fl & 2) === 0 || ca.wcTag) && (ca.sk.isAttack ? (cs.fl & 8) === 0 : (cs.fl & 20) === 0);

interface CJewel { j: Pob2JewelItem; hasLvl: boolean; tl: boolean; st: CompiledLine[]; pS: CompiledLine | null; pN: CompiledLine | null; }
interface CRune { item: Pob2SocketableItem; slots: Record<string, CompiledLine[]>; }
interface SockIdx { jMap: Map<string, CJewel>; rMap: Map<string, CRune>; }
const sockIdxCache = new WeakMap<Pob2SocketablesData, SockIdx>();
function getSockIdx(data: Pob2SocketablesData): SockIdx {
  const hit = sockIdxCache.get(data);
  if (hit) return hit;
  const jMap = new Map<string, CJewel>(), rMap = new Map<string, CRune>();
  for (const j of data.jewels) {
    jMap.set(j.id, {
      j, hasLvl: j.stats.some((st) => /\+\d+\s+to\s+level\s+of|스킬\s*(?:젬\s*)?레벨\s*\+/i.test(st)),
      tl: j.id.includes('timelost') || j.nameKo.includes('시간 상실'), st: j.stats.map(compileStatLine),
      pS: j.perAllocatedSmall ? compileStatLine(j.perAllocatedSmall) : null,
      pN: j.perAllocatedNotable ? compileStatLine(j.perAllocatedNotable) : null,
    });
  }
  for (const item of data.socketables) {
    const slots: Record<string, CompiledLine[]> = {};
    if (item.calculationAvailable !== false) {
      for (const k in item.slots) slots[k] = item.slots[k].map(compileStatLine);
    }
    rMap.set(item.id, { item, slots });
  }
  const si: SockIdx = { jMap, rMap };
  sockIdxCache.set(data, si);
  return si;
}

export function findShortestPassivePath(
  tree: Pob2TreeData, allocatedIds: Set<string>, targetId: string, classStartId: string, ascStartId: string | null,
): string[] {
  const ti = getTreeIdx(tree), tgt = ti.id2i.get(targetId);
  if (tgt === undefined || ti.nodes[tgt].isOnlyImage) return [];
  if (allocatedIds.has(targetId)) return [targetId];
  const tAsc = ti.ascN[tgt], isTAsc = Boolean(tAsc);
  if (!isTAsc && ti.kind[tgt] === 0 && targetId !== classStartId) return [];
  const ascIdx = ascStartId ? ti.id2i.get(ascStartId) : undefined;
  if (isTAsc && (ascIdx === undefined || ti.ascN[ascIdx] !== tAsc)) return [];
  const clsIdx = ti.id2i.get(classStartId);

  const ep = ++ti.bEp, seen = ti.bSeen, q = ti.bQ, par = ti.bPar;
  let tail = 0;
  for (const id of allocatedIds) {
    const u = ti.id2i.get(id);
    if (u !== undefined && (isTAsc ? ti.ascN[u] === tAsc : ti.asc[u] === 0) && seen[u] !== ep) { seen[u] = ep; par[u] = -1; q[tail++] = u; }
  }
  if (tail === 0) {
    const s = isTAsc ? ascIdx : clsIdx;
    if (s !== undefined) { seen[s] = ep; par[s] = -1; q[tail++] = s; }
  }
  if (tail === 0) return [];
  let found = false;
  for (let h = 0; h < tail; ) {
    const curr = q[h++];
    if (curr === tgt) { found = true; break; }
    for (let e = ti.aOff[curr], end = ti.aOff[curr + 1]; e < end; e++) {
      const nx = ti.aTgt[e];
      if (seen[nx] === ep) continue;
      if (isTAsc ? ti.ascN[nx] !== tAsc : ti.asc[nx] !== 0 || (ti.kind[nx] === 0 && nx !== clsIdx)) continue;
      seen[nx] = ep; par[nx] = curr; q[tail++] = nx;
    }
  }
  if (!found) return [];
  const path: string[] = [];
  for (let cur = tgt; cur !== -1; cur = par[cur]) { const id = ti.i2id[cur]; if (!allocatedIds.has(id)) path.push(id); }
  return path.reverse();
}

export function removeNodeAndPruneOrphans(
  tree: Pob2TreeData, allocatedIds: string[], removeId: string, classStartId: string, ascStartId: string | null,
): string[] {
  if (removeId === classStartId || removeId === ascStartId) return allocatedIds;
  const ti = getTreeIdx(tree), remEp = ++ti.aEp, aSeen = ti.aSeen;
  for (const id of allocatedIds) if (id !== removeId) { const u = ti.id2i.get(id); if (u !== undefined) aSeen[u] = remEp; }
  const keepEp = ++ti.bEp, seen = ti.bSeen, q = ti.bQ;
  for (let p = 0; p < 2; p++) {
    const sid = p === 0 ? classStartId : ascStartId, s = sid ? ti.id2i.get(sid) : undefined;
    if (s === undefined || aSeen[s] !== remEp) continue;
    const sAsc = ti.ascN[s];
    seen[s] = keepEp; q[0] = s;
    for (let h = 0, t = 1; h < t; ) {
      const c = q[h++];
      for (let e = ti.aOff[c], end = ti.aOff[c + 1]; e < end; e++) {
        const nx = ti.aTgt[e];
        if (seen[nx] === keepEp || aSeen[nx] !== remEp) continue;
        if (p === 1 ? ti.ascN[nx] !== sAsc : ti.asc[nx] !== 0) continue;
        seen[nx] = keepEp; q[t++] = nx;
      }
    }
  }
  const out: string[] = [], dedupEp = ++ti.aEp;
  for (let i = 0; i < allocatedIds.length; i++) {
    const id = allocatedIds[i], u = ti.id2i.get(id);
    if (u !== undefined && seen[u] === keepEp && aSeen[u] !== dedupEp) { aSeen[u] = dedupEp; out.push(id); }
  }
  return out;
}

export function findAllocatedNodesInRadius(
  tree: Pob2TreeData, allocatedSet: Set<string>, socketNodeId: string, radius: number,
): { smallCount: number; notableCount: number; nodeIds: string[] } {
  const socket = tree.nodes[socketNodeId];
  if (!socket || radius <= 0) return { smallCount: 0, notableCount: 0, nodeIds: [] };
  const r2 = radius * radius, nodeIds: string[] = [];
  let smallCount = 0, notableCount = 0;
  for (const id of allocatedSet) {
    if (id === socketNodeId) continue;
    const n = tree.nodes[id];
    if (!n || n.asc) continue;
    const dx = n.x - socket.x, dy = n.y - socket.y;
    if (dx * dx + dy * dy <= r2) { nodeIds.push(id); if (n.kind === 'small') smallCount++; else if (n.kind === 'notable') notableCount++; }
  }
  return { smallCount, notableCount, nodeIds };
}

function clampedSkillLevel(skill: Pob2ActiveSkill, requestedLevel: number): number {
  const level = Math.max(1, requestedLevel);
  const rows = skill.damageMultiplierByLevel;
  if (rows?.[level] !== undefined) return level;
  const knownLevels = rows ? Object.keys(rows).map(Number).filter(Number.isFinite) : [];
  return Math.min(level, knownLevels.length ? Math.max(...knownLevels) : 35);
}

const SB_OUT = new Float64Array(7);
function calcSkillBaseInto(out: Float64Array, sk: Pob2ActiveSkill, setup: SkillLinkSetup, lvlB: number, mn: number, mx: number, wpn: EquippedGearSlot, unarmed: boolean, eTakenPct: number): void {
  const lvl = clampedSkillLevel(sk, gemLevelWithCorruption(setup) + lvlB), diff = lvl - 20;
  let rawAvg = 0, spd = 1 / Math.max(0.2, sk.castTime), crit = sk.baseCrit;
  if (sk.isAttack) {
    const verifiedMultiplier = sk.damageMultiplierByLevel?.[String(lvl)];
    const sM = verifiedMultiplier ?? (sk.dmgMultLv20 || 210) * Math.pow(1.06, diff);
    if (unarmed) { const u = Math.pow(1.08, diff); rawAvg = ((155 * u + mn + 235 * u + mx) / 2) * (sM / 100); spd = 1.4; crit = 5; }
    else { rawAvg = (((wpn.physMin ?? 110) + (wpn.eleMin ?? 45) + mn + (wpn.physMax ?? 210) + (wpn.eleMax ?? 95) + mx) / 2) * (sM / 100); spd = wpn.attacksPerSec ?? 1.45; crit = wpn.weaponCritPct ?? sk.baseCrit; }
  } else {
    const ls = Math.pow(1.115, diff);
    rawAvg = ((sk.baseMinLv20 || 420) * ls + mn * 0.85 + (sk.baseMaxLv20 || 720) * ls + mx * 0.85) / 2;
  }
  out[0] = lvl; out[1] = Math.round(setup.quality); out[2] = rawAvg; out[3] = spd; out[4] = crit;
  out[5] = sk.manaCost * Math.pow(1.05, diff); out[6] = Math.max(0.1, 1 + safeFinite(eTakenPct) / 100);
}

export function calculationRuntimeInfo(
  tree: Pob2TreeData,
  gemsData: Pob2GemsData,
  socketablesData: Pob2SocketablesData,
  state: Pob2BuildState,
): Pob2CalcReport['calculation'] {
  const setup = state.skills.find((skill) => skill.id === state.activeSkillSetupId) ?? state.skills[0];
  const skill = setup ? gemsData.activeSkills.find((entry) => entry.id === setup.activeSkillId) : undefined;
  const provenance = gemsData.calculation;
  const losses = state.formatDiagnostics?.inputLosses ?? [];
  if (!provenance) {
    return {
      dataVersion: gemsData.version,
      gameVersion: null,
      engine: 'ts_fast',
      confidence: 'estimate',
      scope: 'whole_character_estimate',
      context: {
        classId: state.classId, ascendancyId: state.ascendancyId,
        activeWeaponSet: activeGearSet(state), variantOverrides: { ...state.variantOverrides },
      },
      includesCharacterModifiers: true,
      verifiedBaseMultiplier: false,
      verifiedBaseMultiplierPct: null,
      primaryWeaponBaseHit: null,
      verifiedAttackSpeedModifierPct: null,
      verifiedWeaponPhysicalRate: false,
      weaponPhysicalRateModel: null,
      weaponPhysicalAverage: null,
      weaponAttacksPerSecond: null,
      rawWeaponPhysicalDps: null,
      verifiedUnlinkedPrimaryPhysicalRate: false,
      primaryWeaponOriginHit: null,
      primaryWeaponOriginDps: null,
      primaryWeaponOriginDpsWithSupports: null,
      primaryPhysicalHit: null,
      primaryPhysicalDps: null,
      primaryPhysicalDpsWithSupports: null,
      primaryConvertedHit: null,
      primaryConvertedDps: null,
      primaryConvertedDamageType: null,
      appliedVerifiedSupportIds: [],
      scopedDps: { value: null, scope: 'whole_character_estimate', includesSupports: true, wholeCharacter: true, reason: null },
      completeDpsAvailable: !losses.length && !state.skills.some(s => s.linkedActiveIndices?.length),
      limitations: [...losses.map(loss => loss.reason), 'compact PoB2 data estimate; use the embedded PoB2 engine for precise 0.5 verification'],
    };
  }

  const limitations = [...provenance.limitations, ...losses.map(loss => loss.reason)];
  // The verified base hit uses the gem's intrinsic level, including corruption.
  const gemMultiplier = setup && skill?.damageMultiplierByLevel?.[clampedSkillLevel(skill, gemLevelWithCorruption(setup))];
  const verifiedBaseMultiplier = skill?.calculationAvailable !== false && Boolean(gemMultiplier) && skill?.isAttack === true;
  if (!verifiedBaseMultiplier) limitations.push(`active skill ${setup?.activeSkillId ?? '<none>'} is outside verified 1.0 coverage`);
  const enabledSupportIds = (setup?.supportIds ?? []).slice(0, Math.max(0, (setup?.linkSockets ?? 1) - 1))
    .filter((_, index) => !(setup?.disabledSupportIndices ?? []).includes(index));
  if (enabledSupportIds.some((id) => gemsData.supportGems.find((support) => support.id === id)?.calculationAvailable !== true)) {
    limitations.push('one or more enabled supports are outside verified 1.0 coverage');
  }
  if (state.allocatedNodeIds.some((id) => tree.nodes[id] && !['start', 'ascStart'].includes(tree.nodes[id].kind))) limitations.push('allocated passive effects use the partial compact parser');
  if (Object.values(state.gear).some((item) => item.modLines.length > 0)) limitations.push('item modifier effects use the compact parser');
  if (
    Object.values(state.socketedJewels).some(Boolean) ||
    Object.keys(state.timelessOverrides ?? {}).length > 0 ||
    Object.values(state.gear).some((item) => item.socketedIds.length > 0)
  ) limitations.push('jewels and socketables are outside verified 1.0 coverage');
  if (Object.keys(state.variantOverrides ?? {}).length > 0) limitations.push('selected ascendancy style effects are recorded but not applied to the verified weapon rate');
  if (tree.version !== provenance.dataVersion || socketablesData.version !== provenance.dataVersion) limitations.push('runtime dataset versions do not match');
  return {
    dataVersion: provenance.dataVersion,
    gameVersion: provenance.gameVersion,
    engine: 'ts_fast',
    confidence: verifiedBaseMultiplier && limitations.length === provenance.limitations.length ? 'verified_base' : 'partial',
    scope: 'verified_base_hit',
    context: {
      classId: state.classId, ascendancyId: state.ascendancyId,
      activeWeaponSet: activeGearSet(state), variantOverrides: { ...state.variantOverrides },
    },
    includesCharacterModifiers: false,
    verifiedBaseMultiplier,
    verifiedBaseMultiplierPct: verifiedBaseMultiplier ? (gemMultiplier ?? null) : null,
    primaryWeaponBaseHit: null,
    verifiedAttackSpeedModifierPct: verifiedBaseMultiplier ? (skill?.attackSpeedModifierPct ?? null) : null,
    verifiedWeaponPhysicalRate: false,
    weaponPhysicalRateModel: skill?.weaponPhysicalRateModel ?? null,
    weaponPhysicalAverage: null,
    weaponAttacksPerSecond: null,
    rawWeaponPhysicalDps: null,
    verifiedUnlinkedPrimaryPhysicalRate: false,
    primaryWeaponOriginHit: null,
    primaryWeaponOriginDps: null,
    primaryWeaponOriginDpsWithSupports: null,
    primaryPhysicalHit: null,
    primaryPhysicalDps: null,
    primaryPhysicalDpsWithSupports: null,
    primaryConvertedHit: null,
    primaryConvertedDps: null,
    primaryConvertedDamageType: null,
    appliedVerifiedSupportIds: [],
    scopedDps: { value: null, scope: 'unavailable', includesSupports: false, wholeCharacter: false, reason: 'no safe DPS scope is available' },
    completeDpsAvailable: false,
    limitations: [...new Set(limitations)],
  };
}

export interface VerifiedWeaponPhysicalRateResult {
  available: boolean;
  reason: string | null;
  model: 'ordinary_primary' | 'cyclone_primary' | 'projectile_primary' | null;
  weaponPhysicalAverage: number | null;
  attacksPerSecond: number | null;
  physicalHit: number | null;
  physicalDps: number | null;
  physicalDpsWithSupports: number | null;
  weaponOriginHit: number | null;
  weaponOriginDps: number | null;
  weaponOriginDpsWithSupports: number | null;
  convertedHit: number | null;
  convertedDps: number | null;
  convertedDamageType: 'fire' | 'cold' | 'lightning' | 'chaos' | 'generic' | null;
  appliedSupportIds: string[];
}

const rateRound = (value: number): number => Math.round(value * 10_000) / 10_000;

export function calculateVerifiedWeaponPhysicalRate(
  skill: Pob2ActiveSkill | null | undefined,
  setup: SkillLinkSetup | null | undefined,
  weapon: EquippedGearSlot,
  offhand: EquippedGearSlot,
  supports: Pob2SupportGem[],
  coefficientPct: number | null,
  releaseClasses: Record<string, string> = {},
): VerifiedWeaponPhysicalRateResult {
  const unavailable = (reason: string): VerifiedWeaponPhysicalRateResult => ({
    available: false, reason, model: skill?.weaponPhysicalRateModel ?? null,
    weaponPhysicalAverage: null, attacksPerSecond: null, physicalHit: null, physicalDps: null,
    physicalDpsWithSupports: null, weaponOriginHit: null, weaponOriginDps: null,
    weaponOriginDpsWithSupports: null, convertedHit: null, convertedDps: null,
    convertedDamageType: null, appliedSupportIds: [],
  });
  if (!skill?.weaponPhysicalRateModel || coefficientPct === null) return unavailable('active skill has no independently verified primary weapon-rate model');
  if (!setup) return unavailable('active skill setup is missing');
  if (!Number.isFinite(weapon.physMin) || !Number.isFinite(weapon.physMax) || !Number.isFinite(weapon.attacksPerSec)) {
    return unavailable('complete displayed main-hand physical damage and attacks per second are required');
  }
  const physicalAverage = (weapon.physMin! + weapon.physMax!) / 2;
  const weaponAps = weapon.attacksPerSec!;
  if (weapon.physMin! < 0 || weapon.physMax! < weapon.physMin! || !(physicalAverage > 0) || !(weaponAps > 0)) {
    return unavailable('valid displayed main-hand physical damage and attacks per second are required');
  }
  const classOf = (item: EquippedGearSlot) => {
    const key = item.baseType.trim().toLowerCase();
    return Object.hasOwn(releaseClasses, key) ? releaseClasses[key] : null;
  };
  const weaponClass = classOf(weapon);
  if (!weaponClass) return unavailable('main-hand base is absent from the verified 1.0 weapon catalogue');
  if (!skill.rateWeaponClasses?.includes(weaponClass)) {
    return unavailable(`main-hand weapon is not in the skill's verified weapon restrictions (${skill.weaponTypes?.join(', ')})`);
  }
  if (skill.rateRequiresBothHands && !weaponClass.startsWith('Two Hand ')) {
    return unavailable('skill requires both hands; a one-handed main hand needs a supported dual-wield calculation');
  }
  if (!isEmptyGearSlot(offhand)) {
    const offhandClass = classOf(offhand);
    if (!offhandClass) return unavailable('offhand base is absent from the verified 1.0 equipment catalogue');
    if (!['TowerShield', 'CrestShield', 'Targe', 'Buckler', 'Shield', 'Focus', 'Quiver'].includes(offhandClass)) {
      return unavailable('dual-wield hit ordering is outside the verified primary weapon-rate model');
    }
    if (weaponClass === 'Bow' && offhandClass !== 'Quiver') {
      return unavailable('a bow may only be paired with a quiver in the verified primary weapon-rate model');
    }
    if (weaponClass !== 'Bow' && offhandClass === 'Quiver') {
      return unavailable('a quiver requires a bow in the verified primary weapon-rate model');
    }
    if (weaponClass.startsWith('Two Hand ') || ['Warstaff', 'Talisman'].includes(weaponClass)) {
      return unavailable('this offhand combination is outside the verified primary weapon-rate model');
    }
  }
  const enabledIds = setup.supportIds.slice(0, Math.max(0, setup.linkSockets - 1))
    .filter((_, index) => !(setup.disabledSupportIndices ?? []).includes(index));
  const linked = enabledIds.map((id) => supports.find((support) => support.id === id));
  if (linked.some((support) => !support || support.calculationAvailable !== true)) {
    return unavailable('one or more enabled supports are outside verified 1.0 coverage');
  }
  if (linked.some((support) => support!.id !== 'SupportBrutalityPlayer')) {
    return unavailable('only Brutality I is supported by the verified primary weapon-rate model');
  }
  if (enabledIds.filter((id) => id === 'SupportBrutalityPlayer').length > 1) {
    return unavailable('duplicate Brutality I links are not a supported game configuration');
  }
  const brutality = linked.find((support) => support?.id === 'SupportBrutalityPlayer');
  if (brutality && ((weapon.eleMin ?? 0) > 0 || (weapon.eleMax ?? 0) > 0)) {
    return unavailable('Brutality I with mixed physical and elemental weapon damage is outside the verified operation-order scope');
  }
  if (skill.rateAddedAttackTimeByDistanceMs !== undefined &&
      (!Number.isFinite(skill.rateAddedAttackTimeByDistanceMs) || skill.rateAddedAttackTimeByDistanceMs < 0)) {
    return unavailable('verified distance-dependent attack-time field is invalid');
  }
  if (skill.rateAddedAttackTimeByDistanceMs !== undefined && skill.rateAddedAttackTimeByDistanceMs > 0) {
    return unavailable('skill action time varies by travel distance; a verified primary weapon rate requires that distance');
  }
  const speedFactor = 1 + (skill.attackSpeedModifierPct ?? 0) / 100;
  if (!(speedFactor > 0)) return unavailable('verified attack-speed field does not produce a positive action rate');
  const uncappedAttacksPerSecond = weaponAps * speedFactor;
  if (skill.rateMinimumUseTimeMs !== undefined &&
      (!Number.isFinite(skill.rateMinimumUseTimeMs) || !(skill.rateMinimumUseTimeMs > 0))) {
    return unavailable('verified minimum use time does not produce a positive action rate');
  }
  const attacksPerSecond = skill.rateMinimumUseTimeMs !== undefined
    ? Math.min(uncappedAttacksPerSecond, 1000 / skill.rateMinimumUseTimeMs)
    : uncappedAttacksPerSecond;
  const convertedPct = skill.convertedPhysicalPct;
  if (convertedPct === undefined || !Number.isFinite(convertedPct) || convertedPct < 0 || convertedPct > 100) {
    return unavailable('skill conversion has no verified release value');
  }
  if (brutality && convertedPct > 0) return unavailable('Brutality I with intrinsic skill conversion requires a verified damage-order model');
  const weaponOriginHit = physicalAverage * coefficientPct / 100;
  const physicalHit = weaponOriginHit * (1 - convertedPct / 100);
  const convertedHit = weaponOriginHit - physicalHit;
  const physicalDps = physicalHit * attacksPerSecond;
  const weaponOriginDps = weaponOriginHit * attacksPerSecond;
  const convertedDps = convertedHit * attacksPerSecond;
  const gainPct = brutality?.verifiedEffects?.gainAllAsPhysicalPct ?? 0;
  if (brutality && (gainPct !== 25 || brutality.verifiedEffects?.elementalDamageFinalPct !== -50)) {
    return unavailable('Brutality I source constants do not match the pinned verified effect');
  }
  const convertedDamageType = skill.convertedPhysicalDamageType;
  const verifiedConvertedDamageType = convertedDamageType === 'fire' || convertedDamageType === 'cold' ||
    convertedDamageType === 'lightning' || convertedDamageType === 'chaos' || convertedDamageType === 'generic'
    ? convertedDamageType : 'generic';
  return {
    available: true,
    reason: null,
    model: skill.weaponPhysicalRateModel,
    weaponPhysicalAverage: rateRound(physicalAverage),
    attacksPerSecond: rateRound(attacksPerSecond),
    physicalHit: rateRound(physicalHit),
    physicalDps: rateRound(physicalDps),
    physicalDpsWithSupports: rateRound(physicalDps * (1 + gainPct / 100)),
    weaponOriginHit: rateRound(weaponOriginHit),
    weaponOriginDps: rateRound(weaponOriginDps),
    weaponOriginDpsWithSupports: rateRound(weaponOriginDps * (1 + gainPct / 100)),
    convertedHit: rateRound(convertedHit),
    convertedDps: rateRound(convertedDps),
    convertedDamageType: convertedPct > 0 ? verifiedConvertedDamageType : null,
    appliedSupportIds: brutality ? [brutality.id] : [],
  };
}

function evalDps(sb: Float64Array, rawAvg: number, incD: number, mD: number, incS: number, mS: number, cInc: number, fC: number, cM: number, cMu: number, pen: number, ext: number, eRes: number, noC: boolean): number {
  const effRes = Math.max(-50, Math.min(75, safeFinite(eRes) - safeFinite(pen)));
  const resM = Math.max(0.25, 1 - effRes / 100);
  const cCh = noC ? 0 : Math.min(100, Math.max(0, safeFinite((sb[4] * Math.max(0, 1 + cInc / 100) + fC) * clampMult(cM, 0, 1000))));
  const cAvg = 1 + (cCh / 100) * (Math.max(100, safeFinite(200 + cMu, 200)) / 100 - 1);
  const aps = Math.max(0.2, safeFinite(sb[3] * Math.max(0.1, 1 + incS / 100) * clampMult(mS, 0.1, 1000), 0.2));
  const hit = Math.max(0, safeFinite(Math.max(0, safeFinite(rawAvg)) * (1 + Math.max(0, safeFinite(incD + sb[1])) / 100) * clampMult(mD) * (1 + Math.max(0, safeFinite(ext)) / 100) * resM * cAvg * sb[6]));
  return Math.round(Math.max(0, safeFinite(hit * aps)));
}

// D[0..20]: 0:CI 1:dblChaos 2:hollow 3:dblEva 4:halfEva 5:hpCPer 6:hpCDiv 7:hpSPer 8:hpSDiv 9:tlRadM
// 10:esArmPct 11:fireShare 12:focusScale 13:armSpirit 14:armStr 15:strLife 16:smEffPct 17:buffResM 18:defArmM 19:maxPhysC 20:deflArm
const D = new Float64Array(21);
const DR: {
  dmgStr: Array<[number, number, number]> | null; dmgStrLbl: string[] | null;
  dmgLow: Array<[number, number]> | null; dmgLowLbl: string[] | null;
  slotRules: Array<[boolean, number, number, number, number, number, string | undefined]> | null;
  connNodes: number[] | null; armSpLbl: string[] | null; armStrLbl: string[] | null;
  dblEvaLbl: string; halfEvaLbl: string; focusLbl: string;
} = { dmgStr: null, dmgStrLbl: null, dmgLow: null, dmgLowLbl: null, slotRules: null, connNodes: null, armSpLbl: null, armStrLbl: null, dblEvaLbl: '', halfEvaLbl: '', focusLbl: '' };

function resetDer(): void {
  D.fill(0); D[6] = 10; D[8] = 75; D[9] = D[12] = D[17] = D[18] = 1; D[15] = 2; D[19] = 0.9;
  DR.dmgStr = DR.dmgStrLbl = DR.dmgLow = DR.dmgLowLbl = DR.slotRules = DR.connNodes = DR.armSpLbl = DR.armStrLbl = null;
  DR.dblEvaLbl = '투구·장갑·장화 회피 2배'; DR.halfEvaLbl = '갑옷 회피 절반'; DR.focusLbl = '집중구 보너스 감소';
}

const DEF_OUT = new Float64Array(26);
function evalDefense(buf: Float64Array, off: number, fLife: number, fArm: number, eResRaw: number, d: Float64Array, shield: boolean, inPhys: number): void {
  const hasCI = d[0] !== 0;
  const life = hasCI ? 1 : Math.max(1, Math.round(safeFinite(Math.max(1, fLife) * Math.max(0, 1 + buf[off + 7] / 100) * clampMult(buf[off + 8]), 1)));
  const es = Math.max(0, Math.round(safeFinite(Math.max(0, buf[off + 9]) * Math.max(0, 1 + buf[off + 10] / 100))));
  const esArm = d[10] > 0 ? Math.round(es * (d[10] / 100)) : 0;
  const arm = Math.max(0, Math.round(safeFinite(Math.max(0, fArm) * Math.max(0, 1 + buf[off + 12] / 100))) + esArm);
  const eva = Math.max(0, Math.round(safeFinite(Math.max(0, buf[off + 13]) * Math.max(0, 1 + buf[off + 14] / 100))));
  const ward = Math.max(0, Math.round(safeFinite(buf[off + 16])));
  const dPool = Math.max(0, eva + Math.round(arm * (Math.max(0, d[20]) / 100)));
  const evaDefl = dPool > 0 ? Math.min(48, Math.round((dPool / (dPool + 9500)) * 55)) : 0;
  const defl = Math.max(0, Math.min(95, Math.round(safeFinite(buf[off + 15]) + evaDefl)));
  const maxEle = Math.max(-60, Math.min(90, 75 + Math.round(safeFinite(buf[off + 19]))));
  const eleRes = Math.min(maxEle, Math.max(-60, Math.round(safeFinite(eResRaw))));
  const maxCh = Math.max(-60, Math.min(90, 75 + Math.round(safeFinite(buf[off + 21]))));
  const rawCh = d[1] !== 0 ? safeFinite(buf[off + 20]) * 2 : safeFinite(buf[off + 20]);
  const chaos = hasCI ? 100 : Math.min(maxCh, Math.max(-60, Math.round(rawCh)));
  const hitP = Math.max(1, life + es + ward), inP = Math.max(1, safeFinite(inPhys, 2500)), effArm = Math.max(0, arm * Math.max(0, d[18]));
  const pMit = effArm > 0 ? Math.min(d[19], effArm / (effArm + 12 * inP)) : 0;
  const bEle = Math.max(-0.6, eleRes / 100), inEle = inP * (1 - Math.max(0, bEle));
  const ePool = effArm * (Math.max(0, buf[off + 39]) / 100);
  const eArmM = ePool > 0 ? Math.min(0.75, ePool / (ePool + 12 * Math.max(400, inEle))) : 0;
  const eMit = Math.min(0.95, 1 - (1 - bEle) * (1 - eArmM)), avgM = (pMit + Math.max(0, eMit) * 3) / 4;
  const rEva = eva > 0 ? Math.min(0.75, eva / (eva + 3200)) : 0;
  const avM = 1 / Math.max(0.35, 1 - rEva * 0.45), dM = 1 / Math.max(0.25, 1 - (defl / 100) * 0.4);
  const mxBlk = Math.min(75, Math.max(0, 50 + buf[off + 38]));
  const efBlk = shield ? Math.max(0, Math.min(mxBlk, 25 * Math.max(0, 1 + buf[off + 37] / 100))) : 0;
  const bM = 1 / Math.max(0.45, 1 - (efBlk / 100) * 0.65);

  DEF_OUT[0] = life; DEF_OUT[1] = es; DEF_OUT[2] = esArm; DEF_OUT[3] = arm; DEF_OUT[4] = eva; DEF_OUT[5] = ward;
  DEF_OUT[6] = dPool; DEF_OUT[7] = evaDefl; DEF_OUT[8] = defl; DEF_OUT[9] = maxEle; DEF_OUT[10] = eleRes; DEF_OUT[11] = chaos;
  DEF_OUT[12] = hitP; DEF_OUT[13] = pMit; DEF_OUT[14] = Math.max(1, Math.round(hitP / Math.max(0.1, 1 - pMit)));
  DEF_OUT[15] = eMit; DEF_OUT[16] = Math.max(1, Math.round(hitP / Math.max(0.05, 1 - eMit))); DEF_OUT[17] = avgM;
  DEF_OUT[18] = rEva; DEF_OUT[19] = avM; DEF_OUT[20] = dM; DEF_OUT[21] = mxBlk; DEF_OUT[22] = efBlk; DEF_OUT[23] = bM;
  DEF_OUT[24] = Math.max(1, Math.round((hitP / Math.max(0.12, 1 - avgM)) * avM * dM * bM));
  const chaosMit = hasCI ? 1 : Math.max(-0.6, chaos / 100);
  DEF_OUT[25] = hasCI ? MAX_SAFE : Math.max(1, Math.round(hitP / Math.max(0.05, 1 - chaosMit)));
}

const FIN_OUT = new Float64Array(7);
function finalizeDerived(buf: Float64Array, off: number, d: Float64Array, isAtk: boolean, dmgStr: Array<[number, number, number]> | null, dmgLow: Array<[number, number]> | null): void {
  const s = Math.round(buf[off] * (1 + buf[off + 3] / 100));
  const dx = Math.round(buf[off + 1] * (1 + buf[off + 4] / 100));
  const n = Math.round(buf[off + 2] * (1 + buf[off + 5] / 100));
  let eRes = buf[off + 17];
  if (d[11] > 0 && buf[off + 18] > 0) eRes += (buf[off + 18] * (d[11] / 100) * 2) / 3;
  let fArm = buf[off + 11];
  if (d[13] > 0) fArm += Math.round(buf[off + 22] * (1 + buf[off + 23] / 100) * d[13]);
  if (d[14] > 0) fArm += Math.round(s * d[14]);
  let incD = buf[off + 24];
  if (dmgStr) for (let i = 0; i < dmgStr.length; i++) if (!(dmgStr[i][2] && isAtk)) incD += Math.floor(s / Math.max(1, dmgStr[i][1])) * dmgStr[i][0];
  if (dmgLow) { const lo = Math.min(s, dx, n); for (let i = 0; i < dmgLow.length; i++) incD += Math.floor(lo / Math.max(1, dmgLow[i][1])) * dmgLow[i][0]; }
  FIN_OUT[0] = buf[off + 6] + s * d[15]; FIN_OUT[1] = fArm; FIN_OUT[2] = eRes; FIN_OUT[3] = incD;
  FIN_OUT[4] = s; FIN_OUT[5] = dx; FIN_OUT[6] = n;
}

function applySlotRule(
  isInc: boolean, a: number, b: number, c: number, d: number, e: number,
  gear: Record<GearSlotId, EquippedGearSlot>, buf: Float64Array | null, off: number,
): [keyof Pob2CalcTrace['sources'], number, string] | null {
  const slot = gear[SLOT_IDS[isInc ? c : e]];
  if (!slot || (!isInc && c <= 0)) return null;
  if (isInc) {
    const val = Math.round((b === 0 ? (slot.armour ?? 0) : b === 1 ? (slot.evasion ?? 0) : (slot.energyShield ?? 0)) * (a / 100));
    if (buf) buf[off + (b === 0 ? 11 : b === 1 ? 13 : 9)] += val;
    return [b === 0 ? 'flatArmour' : b === 1 ? 'flatEvasion' : 'flatEs', val, `${SLOT_KO[c]} +${a}%`];
  }
  const src = d === 1 ? (slot.evasion ?? 0) : d === 0 ? (slot.armour ?? 0) : (slot.energyShield ?? 0);
  const val = Math.floor(src / c) * a;
  if (buf) buf[off + (b === 1 ? 13 : b === 2 ? 9 : b === 3 ? 6 : 11)] += val;
  return [b === 1 ? 'flatEvasion' : b === 2 ? 'flatEs' : b === 3 ? 'flatLife' : 'flatArmour', val, `${SLOT_KO[e]} ${d === 1 ? '회피' : d === 0 ? '방어도' : 'ES'} ${src}`];
}

function applyDOps(
  dOps: number[], ownerIdx: number, ti: TreeIdx, aSeen: Int32Array, aEp: number,
  buf: Float64Array, cMask: readonly [number, number] | null, trace: Pob2CalcTrace | null, meta?: TraceMeta, raw?: string,
): void {
  for (let i = 0; i < dOps.length; ) {
    switch (dOps[i++]) {
      case 1: D[0] = 1; break;
      case 2: D[1] = 1; break;
      case 3: D[2] = 1; break;
      case 4: D[5] = dOps[i++]; D[6] = dOps[i++]; break;
      case 5: D[7] = dOps[i++]; D[8] = dOps[i++]; break;
      case 6: D[9] += dOps[i++]; break;
      case 7: D[10] += dOps[i++]; if (trace && meta) trace.esAddedToArmourLabels.push(meta.detailKo); break;
      case 8: D[11] += dOps[i++]; if (trace && meta) trace.fireResShareLabels.push(meta.detailKo); break;
      case 9: if (trace) trace.forgedInFlame = true; break;
      case 10: D[3] = 1; if (trace && meta) DR.dblEvaLbl = meta.detailKo; break;
      case 11: D[4] = 1; if (trace && meta) DR.halfEvaLbl = meta.detailKo; break;
      case 12: D[12] *= dOps[i++]; if (trace && meta) DR.focusLbl = meta.detailKo; break;
      case 13: {
        const per = dOps[i++];
        if (ownerIdx >= 0) {
          (DR.connNodes ??= []).push(ownerIdx);
          let cnt = 0;
          for (let e = ti.aOff[ownerIdx], end = ti.aOff[ownerIdx + 1]; e < end; e++) {
            const aj = ti.aTgt[e];
            if (aSeen[aj] === aEp && (ti.kind[aj] === 2 || ti.kind[aj] === 7)) cnt++;
          }
          const delta = cnt * per;
          buf[11] += delta;
          if (trace && delta && meta) trace.sources.flatArmour.push({ ...meta, detailKo: `${meta.detailKo} (연결 주요 노드 ${cnt}개 × +${per})`, value: delta, rawLine: raw?.trim() });
        }
        break;
      }
      case 14: D[13] += dOps[i++]; if (trace && meta) (DR.armSpLbl ??= []).push(meta.detailKo); break;
      case 15: D[14] += dOps[i++]; if (trace && meta) (DR.armStrLbl ??= []).push(meta.detailKo); break;
      case 16: (DR.dmgStr ??= []).push([dOps[i++], dOps[i++], dOps[i++]]); if (trace) (DR.dmgStrLbl ??= []).push(meta?.detailKo ?? '힘 비례 피해'); break;
      case 17: D[15] = 1; break;
      case 18: D[16] += dOps[i++]; break;
      case 19: D[17] *= dOps[i++]; break;
      case 20: D[18] = Math.max(D[18], dOps[i++]); break;
      case 21: D[19] = Math.min(D[19], dOps[i++]); break;
      case 22: D[20] += dOps[i++]; break;
      case 23: { const v = dOps[i++], skN = dOps[i++]; if (!(cMask === null && skN)) buf[39] += v; break; }
      case 24: {
        const v = dOps[i++], el = dOps[i++], skN = dOps[i++];
        if (trace && !(cMask === null && skN)) {
          if (el === 0) trace.armourToFirePct += v; else if (el === 1) trace.armourToColdPct += v; else if (el === 2) trace.armourToLightningPct += v; else trace.armourToChaosPct += v;
        }
        break;
      }
      case 25: { const v = dOps[i++], skN = dOps[i++]; if (!(cMask === null && skN)) { buf[37] += v; if (trace && meta) trace.sources.incBlock.push({ ...meta, value: v, rawLine: raw?.trim() }); } break; }
      case 26: { const v = dOps[i++]; buf[38] += v; if (trace && meta) trace.sources.maxBlock.push({ ...meta, value: v, rawLine: raw?.trim() }); break; }
      case 27: (DR.dmgLow ??= []).push([dOps[i++], dOps[i++]]); if (trace) (DR.dmgLowLbl ??= []).push(meta?.detailKo ?? '최저 능력치 비례 피해'); break;
      case 28: (DR.slotRules ??= []).push([true, dOps[i++], dOps[i++], dOps[i++], 0, 0, meta?.detailKo]); break;
      case 29: (DR.slotRules ??= []).push([false, dOps[i++], dOps[i++], dOps[i++], dOps[i++], dOps[i++], meta?.detailKo]); break;
    }
  }
}

function applyNonTree(
  cl: CompiledLine, runD: boolean, ti: TreeIdx, aSeen: Int32Array, aEp: number, buf: Float64Array,
  cMask: readonly [number, number] | null, isAtk: boolean, isMin: boolean, isTot: boolean,
  trace: Pob2CalcTrace | null, cat: CalcSourceCategory, src: string, det: string,
): number {
  if (cMask !== null && !isConditionMaskActive(cl.cond, cMask[0], cMask[1])) return 1;
  const meta: TraceMeta | undefined = trace ? { category: cat, sourceKo: src, detailKo: det, rawLine: cl.raw } : undefined;
  if (runD && cl.dOps) applyDOps(cl.dOps, -1, ti, aSeen, aEp, buf, cMask, trace, meta, cl.raw);
  applyLineToBuf(cl, buf, 0, 1, false, isAtk, isMin, isTot);
  if (trace && meta) traceLine(trace, cl, false, isAtk, isMin, isTot, meta, 1);
  return 0;
}

const LINK_ORB_NAMES: Record<2 | 3 | 4 | 5 | 6, string> = {
  2: '2링크 (보조 1홈)', 3: '기본 3링크 (보조 2홈)', 4: '하급 쥬얼러 · 4링크 (3홈)',
  5: '상급 쥬얼러 · 5링크 (4홈)', 6: '완벽한 쥬얼러 · 6링크 (5홈)',
};
const fmtNode = (nd: Pob2TreeNode) => { const ko = localizePoe2NodeNameKo(nd); return ko === nd.name ? ko : `${ko} (${nd.name})`; };

const SUP_V = new Float64Array(10), PROG_V = new Float64Array(10);
function resetSupV(v: Float64Array): void { v.fill(0); v[0] = v[2] = v[5] = v[9] = 1; }
function addSupV(v: Float64Array, cs: CSup): boolean {
  const g = cs.g;
  v[0] *= cs.mDmg; v[1] += g.incDmgPct; v[2] *= cs.mSpd; v[3] += g.incSpeedPct;
  v[4] += g.critChancePct; v[5] *= cs.cMore; v[6] += g.critMultiPct; v[7] += g.penPct; v[8] += g.extraDmgPct; v[9] *= cs.mana;
  return (cs.fl & 32) !== 0;
}

interface CoreSnap {
  buf: Float64Array; d: Float64Array; ti: TreeIdx; gi: GemsIdx; cls: Pob2ClassDef; setup: SkillLinkSetup | null; cAct: CAct | null;
  cfg: Pob2BuildConfig; cMask: readonly [number, number] | null; gear: Record<GearSlotId, EquippedGearSlot>;
  nIdx: Int32Array; nLen: number; aEp: number; anointIdx: number; smMult: number; unarmed: boolean; shield: boolean;
  dmgStr: Array<[number, number, number]> | null; dmgLow: Array<[number, number]> | null;
  radJewels: Array<{ si: number; sx: number; sy: number; r2: number; pS: CompiledLine | null; pN: CompiledLine | null }> | null;
  connNodes: number[] | null; supV: Float64Array; sNoCrit: boolean;
}

const EXEC_BUF = new Float64Array(STRIDE);

const REQ_RAW_STR_RX = /(?:^|\n)\s*Str:\s*(\d+)/i;
const REQ_RAW_DEX_RX = /(?:^|\n)\s*Dex:\s*(\d+)/i;
const REQ_RAW_INT_RX = /(?:^|\n)\s*Int:\s*(\d+)/i;
const REQ_INLINE_STR_RX = /Requires\b[^\n]*?(\d+)\s+Str\b/i;
const REQ_INLINE_DEX_RX = /Requires\b[^\n]*?(\d+)\s+Dex\b/i;
const REQ_INLINE_INT_RX = /Requires\b[^\n]*?(\d+)\s+Int\b/i;

function estimateAttrRequirements(
  gear: Record<GearSlotId, EquippedGearSlot>,
  skills: readonly SkillLinkSetup[],
  gi: GemsIdx,
  actWs: ActiveGearSet,
  state: Pob2BuildState,
): [number, number, number] {
  let reqStr = 0;
  let reqDex = 0;
  let reqInt = 0;
  for (const skey in gear) {
    const slot = gear[skey as GearSlotId];
    if (!slot) continue;
    if (slot.rawText) {
      const mS = slot.rawText.match(REQ_RAW_STR_RX) ?? slot.rawText.match(REQ_INLINE_STR_RX);
      const mD = slot.rawText.match(REQ_RAW_DEX_RX) ?? slot.rawText.match(REQ_INLINE_DEX_RX);
      const mI = slot.rawText.match(REQ_RAW_INT_RX) ?? slot.rawText.match(REQ_INLINE_INT_RX);
      if (mS) reqStr = Math.max(reqStr, safeModNum(mS[1], 1000));
      if (mD) reqDex = Math.max(reqDex, safeModNum(mD[1], 1000));
      if (mI) reqInt = Math.max(reqInt, safeModNum(mI[1], 1000));
    }
  }
  for (let i = 0; i < skills.length; i++) {
    const s = skills[i];
    if (!skillAvailableInSet(s, actWs, state)) continue;
    const act = gi.actMap.get(s.activeSkillId)?.sk;
    if (act) {
      const gReq = Math.max(0, Math.round(8 + Math.max(0, s.gemLevel - 1) * 7.5));
      if (act.attr === 'str') reqStr = Math.max(reqStr, gReq);
      else if (act.attr === 'dex') reqDex = Math.max(reqDex, gReq);
      else if (act.attr === 'int') reqInt = Math.max(reqInt, gReq);
    }
  }
  return [reqStr, reqDex, reqInt];
}

export function calculatePob2Build(tree: Pob2TreeData, gemsData: Pob2GemsData, socketablesData: Pob2SocketablesData, state: Pob2BuildState): Pob2CalcReport {
  return executePob2Build(tree, gemsData, socketablesData, state, false, false).report;
}

export function executePob2BuildWithTrace(tree: Pob2TreeData, gemsData: Pob2GemsData, socketablesData: Pob2SocketablesData, state: Pob2BuildState): { report: Pob2CalcReport; trace: Pob2CalcTrace } {
  const r = executePob2Build(tree, gemsData, socketablesData, state, true, false);
  return { report: r.report, trace: r.trace! };
}

function executePob2Build(
  tree: Pob2TreeData, gemsData: Pob2GemsData, socketablesData: Pob2SocketablesData, state: Pob2BuildState,
  collectTrace: boolean, skipExtras: boolean, extraPath?: number[], capture?: { out: CoreSnap | null },
): { report: Pob2CalcReport; trace: Pob2CalcTrace | null } {
  tree = resolveClassTree(tree, state.classId, state.ascendancyId);
  const ti = getTreeIdx(tree), gi = getGemsIdx(gemsData), si = getSockIdx(socketablesData);
  const cls = ti.clsMap.get(state.classId) ?? tree.classes[0];
  let setup: SkillLinkSetup | null = null;
  for (let i = 0; i < state.skills.length; i++) if (state.skills[i].id === state.activeSkillSetupId) { setup = state.skills[i]; break; }
  if (!setup && state.skills.length > 0) setup = state.skills[0];
  const actWs = activeGearSet(state);
  if (setup && !skillAvailableInSet(setup, actWs, state)) setup = null;
  let cAct = setup ? (gi.actMap.get(setup.activeSkillId) ?? null) : null;
  if (setup && (state.activeWeaponSet || state.weaponSet2 || setup.weaponSet) &&
      !skillWeaponCompatible(state, actWs, cAct?.sk.weaponTypes, gemsData.weaponTypesByBase)) {
    setup = null;
    cAct = null;
  }
  const sk = cAct?.sk ?? null, isAtk = sk ? sk.isAttack : false, isMin = cAct ? cAct.min : false, isTot = cAct ? cAct.tot : false;

  const cfg = state.config === undefined ? (collectTrace ? resolveBuildConfig(undefined) : DEFAULT_BUILD_CONFIG) : resolveBuildConfig(state.config);
  const trace = collectTrace ? createEmptyTrace(cfg, state) : null;
  const cMask = encodeConditionsMask(cfg.conditions, !capture);
  let condSkipped = 0;

  const buf = capture ? new Float64Array(STRIDE) : EXEC_BUF;
  initBuf(buf, 0);
  resetDer();

  const bStr = cls?.baseStr ?? 10, bDex = cls?.baseDex ?? 10, bInt = cls?.baseInt ?? 10;
  const lvlLife = 28 + state.level * 12, penPct = resistPenaltyPct(cfg.resistPenaltyActs, state.level);
  buf[0] = bStr; buf[1] = bDex; buf[2] = bInt;
  buf[6] = lvlLife + cfg.quest.life; buf[22] = cfg.quest.spirit;
  buf[17] = penPct + cfg.quest.fireResPct / 3 + cfg.quest.coldResPct / 3 + cfg.quest.lightningResPct / 3;
  buf[18] = cfg.quest.fireResPct;
  buf[45] = cfg.quest.coldResPct;
  buf[46] = cfg.quest.lightningResPct;
  buf[47] = penPct;
  if (trace) emitInitTrace(trace, cls, state, cfg, bStr, bDex, bInt, lvlLife, penPct);

  const gear = resolveEffectiveGear(state);
  const scopedNodes = actWs === 3
    ? state.weaponSetNodes?.set3
    : actWs === 2
      ? state.weaponSetNodes?.set2
      : state.weaponSetNodes?.set1;
  const aEp = ++ti.aEp, aSeen = ti.aSeen;
  const nArr = capture ? new Int32Array(state.allocatedNodeIds.length + (scopedNodes?.length ?? 0) + (extraPath?.length ?? 0)) : ti.tmpNodes;
  let nLen = 0;
  for (let i = 0; i < state.allocatedNodeIds.length; i++) {
    const u = ti.id2i.get(state.allocatedNodeIds[i]);
    if (u !== undefined && aSeen[u] !== aEp) { aSeen[u] = aEp; nArr[nLen++] = u; }
  }
  if (scopedNodes) {
    for (let i = 0; i < scopedNodes.length; i++) {
      const u = ti.id2i.get(scopedNodes[i]);
      if (u !== undefined && aSeen[u] !== aEp) { aSeen[u] = aEp; nArr[nLen++] = u; }
    }
  }
  if (extraPath) for (let i = 0; i < extraPath.length; i++) { const u = extraPath[i]; if (aSeen[u] !== aEp) { aSeen[u] = aEp; nArr[nLen++] = u; } }
  let anointIdx = -1;
  if (state.anointedNodeId) { const idx = ti.id2i.get(state.anointedNodeId); if (idx !== undefined && aSeen[idx] !== aEp) anointIdx = idx; }

  for (let i = 0; i < nLen; i++) {
    const u = nArr[i], lines = nodeLines(ti, u);
    if (ti.dTier[u] === 0 && !trace) continue;
    let meta: TraceMeta | undefined;
    for (let j = 0; j < lines.length; j++) {
      const cl = lines[j];
      if (!cl.dOps || (cMask !== null && !isConditionMaskActive(cl.cond, cMask[0], cMask[1]))) continue;
      if (trace && !meta) { const nd = ti.nodes[u]; meta = { category: nd.asc ? 'ascendancy' : 'tree', sourceKo: nd.asc ? '전직 패시브' : '패시브 트리', detailKo: fmtNode(nd) }; }
      applyDOps(cl.dOps, u, ti, aSeen, aEp, buf, cMask, trace, meta, cl.raw);
    }
  }
  if (anointIdx >= 0) {
    const lines = nodeLines(ti, anointIdx);
    const meta: TraceMeta | undefined = trace ? { category: 'anoint', sourceKo: '목걸이 성유', detailKo: `${fmtNode(ti.nodes[anointIdx])} (성유)` } : undefined;
    for (let j = 0; j < lines.length; j++) {
      const cl = lines[j];
      if (cl.dOps && (cMask === null || isConditionMaskActive(cl.cond, cMask[0], cMask[1]))) applyDOps(cl.dOps, -1, ti, aSeen, aEp, buf, cMask, trace, meta, cl.raw);
    }
  }
  const cCustom = cfg.customModLines.length > 0 ? cfg.customModLines.map(compileStatLine) : null;
  if (cCustom) for (let j = 0; j < cCustom.length; j++) {
    const cl = cCustom[j];
    if (cl.dOps && (cMask === null || isConditionMaskActive(cl.cond, cMask[0], cMask[1]))) {
      applyDOps(cl.dOps, -1, ti, aSeen, aEp, buf, cMask, trace, trace ? { category: 'custom', sourceKo: '사용자 지정', detailKo: cl.raw, rawLine: cl.raw } : undefined, cl.raw);
    }
  }

  const smMult = 1 + D[16] / 100, skipC = state.rule10ZeroTreeCrit;
  let allocPas = 0, allocAsc = 0;
  for (let i = 0; i < nLen; i++) {
    const u = nArr[i], kc = ti.kind[u], isA = ti.asc[u];
    // Counts describe allocated nodes in the report. Paid points are calculated by the allocation planner.
    if (kc !== 0 && kc !== 5) { if (isA) allocAsc++; else allocPas++; }
    const choice = state.attributeNodeChoices?.[ti.nodes[u].id];
    const attr = choice && ti.nodes[u].stats.includes('+5 to any Attribute') ? choice : undefined;
    const lines = attr ? [compileStatLine('+5 to ' + ({ str: 'Strength', dex: 'Dexterity', int: 'Intelligence' }[attr]))] : nodeLines(ti, u);
    if (lines.length === 0) continue;
    if (kc === 1 && isA === 0 && smMult !== 1) {
      condSkipped += applyScaledNodeLines(lines, buf, 0, smMult, skipC, isAtk, isMin, isTot, cMask);
      if (trace) {
        const det = `${fmtNode(ti.nodes[u])} (소형 ×${smMult})`;
        for (let j = 0; j < lines.length; j++) if (cMask === null || isConditionMaskActive(lines[j].cond, cMask[0], cMask[1])) {
          traceLine(trace, lines[j], skipC, isAtk, isMin, isTot, { category: 'tree', sourceKo: '패시브 트리', detailKo: det, rawLine: lines[j].raw }, smMult);
        }
      }
    } else {
      const det = trace ? fmtNode(ti.nodes[u]) : '', cat: CalcSourceCategory = isA ? 'ascendancy' : 'tree', src = isA ? '전직 패시브' : '패시브 트리';
      for (let j = 0; j < lines.length; j++) {
        const cl = lines[j];
        if (cMask !== null && !isConditionMaskActive(cl.cond, cMask[0], cMask[1])) { condSkipped++; continue; }
        applyLineToBuf(cl, buf, 0, 1, skipC, isAtk, isMin, isTot);
        if (trace) traceLine(trace, cl, skipC, isAtk, isMin, isTot, { category: cat, sourceKo: src, detailKo: det, rawLine: cl.raw }, 1);
      }
    }
  }
  if (anointIdx >= 0) {
    const det = trace ? `${fmtNode(ti.nodes[anointIdx])} (성유)` : '', lines = nodeLines(ti, anointIdx);
    for (let j = 0; j < lines.length; j++) {
      const cl = lines[j];
      if (cMask !== null && !isConditionMaskActive(cl.cond, cMask[0], cMask[1])) { condSkipped++; continue; }
      applyLineToBuf(cl, buf, 0, 1, skipC, isAtk, isMin, isTot);
      if (trace) traceLine(trace, cl, skipC, isAtk, isMin, isTot, { category: 'anoint', sourceKo: '목걸이 성유', detailKo: det, rawLine: cl.raw }, 1);
    }
  }

  let sockJewels = 0, radAmp = 0;
  let radJewels: CoreSnap['radJewels'] = null;
  for (const sockId in state.socketedJewels) {
    const jId = state.socketedJewels[sockId];
    if (!jId) continue;
    const sIdx = ti.id2i.get(sockId);
    if (sIdx === undefined || aSeen[sIdx] !== aEp) continue;
    const cj = si.jMap.get(jId);
    if (!cj) continue;
    const jw = cj.j; sockJewels++;
    if (jw.skillLevelBonus && !cj.hasLvl) { buf[36] += jw.skillLevelBonus; if (trace) addSrc(trace, 'skillLevel', 'jewel', '주얼', jw.nameKo, jw.skillLevelBonus); }
    for (let j = 0; j < cj.st.length; j++) condSkipped += applyNonTree(cj.st[j], false, ti, aSeen, aEp, buf, cMask, isAtk, isMin, isTot, trace, 'jewel', '주얼', jw.nameKo);
    if (jw.radius > 0) {
      const effR = cj.tl ? jw.radius * D[9] : jw.radius, r2 = effR * effR, sx = ti.x[sIdx], sy = ti.y[sIdx];
      let smC = 0, nbC = 0;
      for (let i = 0; i < nLen; i++) {
        const u = nArr[i];
        if (u === sIdx || ti.asc[u] !== 0) continue;
        const dx = ti.x[u] - sx, dy = ti.y[u] - sy;
        if (dx * dx + dy * dy <= r2) { if (ti.kind[u] === 1) smC++; else if (ti.kind[u] === 2) nbC++; }
      }
      radAmp += smC + nbC;
      let pSOn = false, pNOn = false;
      for (let pass = 0; pass < 2; pass++) {
        const cl = pass === 0 ? cj.pS : cj.pN, cnt = pass === 0 ? smC : nbC;
        if (!cl) continue;
        if (cMask !== null && !isConditionMaskActive(cl.cond, cMask[0], cMask[1])) { if (cnt > 0) condSkipped++; continue; }
        if (pass === 0) pSOn = true; else pNOn = true;
        if (cnt > 0) {
          if (trace) initBuf(T_BUF, 0);
          for (let k = 0; k < cnt; k++) { applyLineToBuf(cl, buf, 0, 1, false, isAtk, isMin, isTot); if (trace) applyLineToBuf(cl, T_BUF, 0, 1, false, isAtk, isMin, isTot); }
          if (trace) {
            const meta: TraceMeta = { category: 'jewel', sourceKo: '주얼 반경', detailKo: `${jw.nameKo} (반경 내 ${pass === 0 ? '소형' : '주요'} ${cnt}개)`, rawLine: pass === 0 ? jw.perAllocatedSmall : jw.perAllocatedNotable };
            recordBufToTrace(trace, meta, T_BUF, 1); recordPerElemResist(trace, cl.raw, meta, cnt, T_BUF[19] !== 0);
          }
        }
      }
      if (capture) (radJewels ??= []).push({ si: sIdx, sx, sy, r2, pS: pSOn ? cj.pS : null, pN: pNOn ? cj.pN : null });
    }
  }

  let sockRunes = 0;
  for (const skey in gear) {
    const slot = gear[skey as GearSlotId], det = trace ? (slot.nameKo ? `${slot.slotKo} · ${slot.nameKo}` : slot.slotKo) : '';
    if (slot.armour) { buf[11] += slot.armour; if (trace) addSrc(trace, 'flatArmour', 'gearBase', '장비 기본', det, slot.armour); }
    if (slot.evasion) { buf[13] += slot.evasion; if (trace) addSrc(trace, 'flatEvasion', 'gearBase', '장비 기본', det, slot.evasion); }
    if (slot.energyShield) { buf[9] += slot.energyShield; if (trace) addSrc(trace, 'flatEs', 'gearBase', '장비 기본', det, slot.energyShield); }
    if (slot.runicWard) { buf[16] += slot.runicWard; if (trace) addSrc(trace, 'runicWard', 'gearBase', '장비 기본', det, slot.runicWard); }
    if (slot.spirit) { buf[22] += slot.spirit; if (trace) addSrc(trace, 'spirit', 'gearBase', '장비 기본', det, slot.spirit); }
    const gSrc = trace ? `장비 · ${slot.slotKo}` : '';
    for (let i = 0; i < slot.modLines.length; i++) condSkipped += applyNonTree(compileStatLine(slot.modLines[i]), true, ti, aSeen, aEp, buf, cMask, isAtk, isMin, isTot, trace, 'gearMod', gSrc, det);
    for (let i = 0, mx = Math.min(slot.socketedIds.length, slot.maxSockets); i < mx; i++) {
      const r = slot.socketedIds[i] ? si.rMap.get(slot.socketedIds[i]) : undefined;
      if (!r) continue;
      let mods: CompiledLine[] | undefined;
      for (let k = 0; k < slot.runeSlotKeys.length; k++) { const mL = r.slots[slot.runeSlotKeys[k]]; if (mL?.length) { mods = mL; break; } }
      if (!mods) continue;
      sockRunes++;
      const rDet = trace ? `${r.item.nameKo} (${slot.slotKo})` : '';
      for (let j = 0; j < mods.length; j++) condSkipped += applyNonTree(mods[j], true, ti, aSeen, aEp, buf, cMask, isAtk, isMin, isTot, trace, 'rune', '룬 · 영혼 핵', rDet);
    }
  }
  if (state.flasks) for (let i = 0; i < state.flasks.length; i++) if (state.flasks[i].enabled) for (const l of state.flasks[i].modLines) condSkipped += applyNonTree(compileStatLine(l), true, ti, aSeen, aEp, buf, cMask, isAtk, isMin, isTot, trace, 'flask', '플라스크', state.flasks[i].nameKo);
  if (state.charms) for (let i = 0, lim = Math.min(state.charms.length, state.patchMode === '1.0' ? 6 : 3); i < lim; i++) if (state.charms[i].enabled) for (const l of state.charms[i].modLines) condSkipped += applyNonTree(compileStatLine(l), true, ti, aSeen, aEp, buf, cMask, isAtk, isMin, isTot, trace, 'charm', '호신부', state.charms[i].nameKo);
  if (cCustom) for (let i = 0; i < cCustom.length; i++) condSkipped += applyNonTree(cCustom[i], false, ti, aSeen, aEp, buf, cMask, isAtk, isMin, isTot, trace, 'custom', '사용자 지정', cCustom[i].raw);

  const dDblEva = D[3] ? (gear.helmet?.evasion ?? 0) + (gear.gloves?.evasion ?? 0) + (gear.boots?.evasion ?? 0) : 0;
  const dHalfEva = D[4] && gear.body_armour?.evasion ? -Math.round(gear.body_armour.evasion * 0.5) : 0;
  const dFocus = D[12] < 1 && gear.offhand?.energyShield && gear.offhand.runeSlotKeys.includes('focus') ? -Math.round(gear.offhand.energyShield * (1 - D[12])) : 0;
  buf[13] += dDblEva + dHalfEva; buf[9] += dFocus;
  if (DR.slotRules) for (let i = 0; i < DR.slotRules.length; i++) { const r = DR.slotRules[i]; applySlotRule(r[0], r[1], r[2], r[3], r[4], r[5], gear, buf, 0); }
  const wpn = gear.weapon, offh = gear.offhand;
  const unarmed = D[2] !== 0 && !(wpn.physMin || wpn.physMax || wpn.eleMin || wpn.eleMax) && !(offh.armour || offh.evasion || offh.energyShield || offh.physMin || offh.eleMin);
  let hpCritB = 0, hpSpdM = 1, hpEs = 0, hpEva = 0;
  if (unarmed) {
    hpEs = (gear.helmet?.energyShield ?? 0) + (gear.body_armour?.energyShield ?? 0) + (gear.gloves?.energyShield ?? 0) + (gear.boots?.energyShield ?? 0);
    hpEva = (gear.helmet?.evasion ?? 0) + (gear.body_armour?.evasion ?? 0) + (gear.gloves?.evasion ?? 0) + (gear.boots?.evasion ?? 0);
    if (D[5] > 0 && D[6] > 0) { hpCritB = Math.floor(hpEs / D[6]) * D[5]; buf[30] += hpCritB; }
    if (D[7] > 0 && D[8] > 0) { hpSpdM = 1 + (Math.floor(hpEva / D[8]) * D[7]) / 100; buf[27] *= hpSpdM; }
  }
  const defensiveOffhand = Boolean((offh.armour ?? 0) > 0 || (offh.evasion ?? 0) > 0 || (offh.energyShield ?? 0) > 0);
  // The 0.5 calculator historically received the broad default offhand keys when creating or
  // importing a Focus, which enabled its estimated block multiplier. Keep that frozen model
  // stable even though release socket matching now uses precise item classes.
  const shield = defensiveOffhand && ((tree.version === '0_5' && (offh.itemClass === 'Focus' || state.treeVersion === '0_1'))
    || offh.runeSlotKeys.includes('shield')
    || offh.runeSlotKeys.includes('buckler')
    || ['Shield', 'TowerShield', 'CrestShield', 'Targe', 'Buckler'].includes(offh.itemClass ?? ''));

  const actSups: CSup[] = [];
  resetSupV(SUP_V);
  let sNoCrit = false;
  if (setup) {
    const dis = setup.disabledSupportIndices;
    for (let i = 0, lim = Math.min(setup.supportIds.length, Math.max(1, setup.linkSockets - 1)); i < lim; i++) {
      if (dis?.length && dis.includes(i)) continue;
      const cs = gi.supMap.get(setup.supportIds[i]);
      if (!cs) continue;
      if (!state.rule10AllowDupSupports) { let dup = false; for (let k = 0; k < actSups.length; k++) if (actSups[k].g.id === cs.g.id) { dup = true; break; } if (dup) continue; }
      actSups.push(cs);
      if (addSupV(SUP_V, cs)) sNoCrit = true;
    }
  }

  if (capture) {
    const snap = new Float64Array(STRIDE); snap.set(buf);
    const sv = new Float64Array(10); sv.set(SUP_V);
    capture.out = {
      buf: snap, d: D.slice(), ti, gi, cls, setup, cAct, cfg, cMask, gear, nIdx: nArr, nLen, aEp, anointIdx, smMult,
      unarmed, shield, dmgStr: DR.dmgStr, dmgLow: DR.dmgLow, radJewels, connNodes: DR.connNodes, supV: sv, sNoCrit,
    };
  }

  if (trace) emitDerivedTrace(trace, buf, gear, isAtk, dDblEva, dHalfEva, dFocus, hpCritB, hpSpdM, hpEs, hpEva);
  finalizeDerived(buf, 0, D, isAtk, DR.dmgStr, DR.dmgLow);
  buf[6] = FIN_OUT[0]; buf[11] = FIN_OUT[1]; buf[17] = FIN_OUT[2]; buf[24] = FIN_OUT[3];
  buf[0] = FIN_OUT[4]; buf[1] = FIN_OUT[5]; buf[2] = FIN_OUT[6];

  let effGemLvl = 20, effDps = 0, avgHit = 0, aps = 1, baseSkillSpeed = 1, effCritCh = 0, effCritM = 200;
  let totMore = 1, totInc = buf[24], totPen = buf[32], totExt = buf[33], manaCast = 0;
  const linkProgression: LinkExpansionStep[] = [], topNextSupports: SupportRecommendation[] = [];

  if (sk && setup) {
    calcSkillBaseInto(SB_OUT, sk, setup, buf[36], buf[34], buf[35], wpn, unarmed, cfg.enemyDamageTakenIncPct);
    effGemLvl = SB_OUT[0];
    baseSkillSpeed = Math.round(Math.max(0.2, safeFinite(SB_OUT[3], 1)) * 100) / 100;
    const rawInc = safeFinite(buf[24] + SUP_V[1] + SB_OUT[1]), rTotInc = Math.max(0, rawInc), rTotMore = clampMult(buf[25] * SUP_V[0]);
    const rTotExt = Math.max(0, safeFinite(buf[33] + SUP_V[8])), rTotPen = safeFinite(buf[32] + SUP_V[7]);
    const effERes = Math.max(-50, Math.min(75, safeFinite(state.enemyResPct) - rTotPen)), resMult = Math.max(0.25, 1 - effERes / 100);
    const rCritCh = sNoCrit ? 0 : Math.min(100, Math.max(0, safeFinite((SB_OUT[4] * Math.max(0, 1 + (buf[28] + SUP_V[4]) / 100) + buf[30]) * clampMult(buf[29] * SUP_V[5], 0, 1000))));
    const rCritM = Math.max(100, safeFinite(200 + buf[31] + SUP_V[6], 200));
    const critAvg = 1 + (rCritCh / 100) * (rCritM / 100 - 1);
    const rAps = Math.max(0.2, safeFinite(SB_OUT[3] * Math.max(0.1, 1 + (buf[26] + SUP_V[3]) / 100) * clampMult(buf[27] * SUP_V[2], 0.1, 1000), 0.2));
    const rHit = Math.max(0, safeFinite(Math.max(0, safeFinite(SB_OUT[2])) * (1 + rTotInc / 100) * rTotMore * (1 + rTotExt / 100) * resMult * critAvg * SB_OUT[6]));
    effDps = Math.round(Math.max(0, safeFinite(rHit * rAps))); avgHit = Math.round(rHit); aps = Math.round(rAps * 100) / 100;
    effCritCh = Math.round(rCritCh * 10) / 10; effCritM = Math.round(rCritM);
    totMore = Math.round(rTotMore * 100) / 100; totInc = Math.round(rTotInc); totPen = Math.round(rTotPen); totExt = Math.round(rTotExt);
    manaCast = Math.max(0, Math.round(safeFinite(SB_OUT[5] * SUP_V[9])));
    if (gemsData.calculation) {
      // Versioned 1.0 outputs live only in report.calculation. Never leak the legacy compact
      // character estimate into fields consumers historically treat as whole-skill DPS.
      effDps = 0;
      avgHit = 0;
      aps = 0;
      manaCast = 0;
    }

    if (trace) emitOffenseTrace(trace, sk, setup, actSups, buf, unarmed, sNoCrit, state.enemyResPct, cfg.enemyDamageTakenIncPct, rawInc, totInc, totMore, totExt, totPen, effERes, resMult, effCritCh, effCritM, critAvg, aps, avgHit, effDps, manaCast);

    if (!collectTrace && !skipExtras && !gemsData.calculation) {
      resetSupV(PROG_V);
      let pNC = false, pCnt = 0, prevD = 0;
      const dis = setup.disabledSupportIndices, seenIds: string[] = [];
      for (let needed = 1; needed <= 5; needed++) {
        const links = (needed + 1) as 2 | 3 | 4 | 5 | 6, sIdx = needed - 1;
        const rawCs = setup.supportIds[sIdx] ? gi.supMap.get(setup.supportIds[sIdx]) : undefined;
        let isDup = false;
        if (rawCs) {
          if (!state.rule10AllowDupSupports) for (let k = 0; k < sIdx; k++) if (setup.supportIds[k] === rawCs.g.id) { isDup = true; break; }
          if (!(dis?.length && dis.includes(sIdx)) && (state.rule10AllowDupSupports || !seenIds.includes(rawCs.g.id))) {
            seenIds.push(rawCs.g.id);
            if (addSupV(PROG_V, rawCs)) pNC = true;
            pCnt++;
          }
        }
        const sDps = evalDps(SB_OUT, SB_OUT[2], buf[24] + PROG_V[1], buf[25] * PROG_V[0], buf[26] + PROG_V[3], buf[27] * PROG_V[2], buf[28] + PROG_V[4], buf[30], buf[29] * PROG_V[5], buf[31] + PROG_V[6], buf[32] + PROG_V[7], buf[33] + PROG_V[8], state.enemyResPct, pNC);
        linkProgression.push({
          links, orbNameKo: LINK_ORB_NAMES[links], supportCount: pCnt,
          addedSupportNameKo: rawCs ? (isDup ? `${rawCs.g.nameKo} (중복 제외)` : rawCs.g.nameKo) : '빈 슬롯 (보조 젬 선택)',
          dps: sDps, gainFromPrevPct: prevD > 0 ? Math.round(((sDps - prevD) / prevD) * 1000) / 10 : 0, manaCost: Math.max(0, Math.round(safeFinite(SB_OUT[5] * PROG_V[9]))),
        });
        prevD = sDps;
      }

      if (effDps > 0 && cAct) {
        let pool = gi.topBySk.get(sk.id);
        if (!pool) { pool = gi.topNext.filter((cs) => supCompat(cs, cAct)); gi.topBySk.set(sk.id, pool); }
        const allowDup = state.rule10AllowDupSupports;
        const bI = buf[24] + SUP_V[1], bM = buf[25] * SUP_V[0], bIS = buf[26] + SUP_V[3], bMS = buf[27] * SUP_V[2];
        const bCI = buf[28] + SUP_V[4], bFC = buf[30], bCM = buf[29] * SUP_V[5], bCMu = buf[31] + SUP_V[6], bP = buf[32] + SUP_V[7], bE = buf[33] + SUP_V[8];
        for (let i = 0; i < pool.length; i++) {
          const cs = pool[i], g = cs.g;
          if (!allowDup) { let has = false; for (let k = 0; k < actSups.length; k++) if (actSups[k].g.id === g.id) { has = true; break; } if (has) continue; }
          const tDps = evalDps(SB_OUT, SB_OUT[2], bI + g.incDmgPct, bM * cs.mDmg, bIS + g.incSpeedPct, bMS * cs.mSpd, bCI + g.critChancePct, bFC, bCM * cs.cMore, bCMu + g.critMultiPct, bP + g.penPct, bE + g.extraDmgPct, state.enemyResPct, sNoCrit || (cs.fl & 32) !== 0);
          const gPct = Math.round(((tDps - effDps) / effDps) * 1000) / 10;
          if (gPct > 0 && (topNextSupports.length < 5 || gPct > topNextSupports[4].gainPct)) {
            let pos = topNextSupports.length;
            while (pos > 0 && gPct > topNextSupports[pos - 1].gainPct) pos--;
            if (pos < 5) { topNextSupports.splice(pos, 0, { gem: g, projectedDps: tDps, gainPct: gPct }); if (topNextSupports.length > 5) topNextSupports.length = 5; }
          }
        }
      }
    }
  }

  let resSpirit = 0;
  if (!skipExtras) {
    for (let i = 0; i < state.skills.length; i++) {
      const s = state.skills[i];
      if (!skillAvailableInSet(s, actWs, state)) continue;
      const act = gi.actMap.get(s.activeSkillId)?.sk;
      if (!act || act.spiritCost <= 0) continue;
      const bSp = Math.max(0, act.isBuff ? Math.round(act.spiritCost * D[17]) : act.spiritCost);
      let sAdd = 0;
      const dis = s.disabledSupportIndices, seenSup: string[] = [];
      for (let j = 0, mx = Math.min(s.supportIds.length, Math.max(0, s.linkSockets - 1)); j < mx; j++) {
        if (dis?.length && dis.includes(j)) continue;
        const sup = gi.supMap.get(s.supportIds[j])?.g;
        if (!sup) continue;
        if (!state.rule10AllowDupSupports && seenSup.includes(sup.id)) continue;
        seenSup.push(sup.id);
        if (sup.spiritAdd > 0) sAdd += sup.spiritAdd;
      }
      resSpirit += bSp + sAdd;
      if (trace) trace.spiritReservations.push({ setupId: s.id, skillNameKo: act.nameKo, baseCost: act.spiritCost, afterMultCost: bSp, supportAdd: sAdd, totalCost: bSp + sAdd });
    }
  }

  evalDefense(buf, 0, buf[6], buf[11], buf[17], D, shield, cfg.enemyHitDamage);
  const d = DEF_OUT;
  const survivalGrade: '안정' | '주의' | '위험' = d[10] < 70 || d[12] < 2800 || d[24] < 14000 ? '위험' : d[10] < 75 || d[11] < 20 || d[24] < 22000 ? '주의' : '안정';
  const totalSpirit = Math.max(0, Math.round(safeFinite(Math.max(0, buf[22]) * Math.max(0, 1 + buf[23] / 100))));
  const totalStr = Math.round(buf[0]), totalDex = Math.round(buf[1]), totalInt = Math.round(buf[2]);
  const baseMana = 34 + state.level * 4 + totalInt * 2;
  const estManaPool = Math.max(1, Math.round(safeFinite((baseMana + buf[40]) * Math.max(0.1, 1 + buf[41] / 100), baseMana)));
  const estManaRegenPerSec = Math.round(safeFinite((estManaPool * 0.04) * Math.max(0, 1 + buf[42] / 100) + Math.max(0, buf[43])) * 10) / 10;
  const manaPerSecVal = Math.round(manaCast * aps);
  const netManaPerSec = Math.round((estManaRegenPerSec - manaPerSecVal) * 10) / 10;
  const effectiveMoveSpeedMod = Math.round(Math.max(0.3, Math.min(3.0, 1 + safeFinite(buf[44]) / 100)) * 100) / 100;
  const [reqStr, reqDex, reqInt] = skipExtras ? [0, 0, 0] : estimateAttrRequirements(gear, state.skills, gi, actWs, state);
  if (trace) finalizeTrace(trace, buf, shield);

  const fireResShare = D[11] > 0 ? buf[18] * (D[11] / 100) : 0;
  const fireResPct = Math.round(Math.min(d[9], Math.max(-200, buf[47] + buf[18])));
  const coldResPct = Math.round(Math.min(d[9], Math.max(-200, buf[47] + buf[45] + fireResShare)));
  const lightningResPct = Math.round(Math.min(d[9], Math.max(-200, buf[47] + buf[46] + fireResShare)));

  const calculation = calculationRuntimeInfo(tree, gemsData, socketablesData, state);
  const hasCompleteDisplayedPhysicalWeapon = Number.isFinite(wpn.physMin)
    && Number.isFinite(wpn.physMax)
    && Number.isFinite(wpn.attacksPerSec)
    && wpn.physMin! >= 0
    && wpn.physMax! >= wpn.physMin!;
  const displayedPhysicalAverage = hasCompleteDisplayedPhysicalWeapon ? (wpn.physMin! + wpn.physMax!) / 2 : 0;
  const displayedWeaponAps = hasCompleteDisplayedPhysicalWeapon ? wpn.attacksPerSec! : 0;
  if (displayedPhysicalAverage > 0 && displayedWeaponAps > 0) {
    calculation.rawWeaponPhysicalDps = rateRound(displayedPhysicalAverage * displayedWeaponAps);
  }
  if (calculation.completeDpsAvailable) {
    calculation.scopedDps = {
      value: effDps,
      scope: 'whole_character_estimate',
      includesSupports: true,
      wholeCharacter: true,
      reason: null,
    };
  } else if (calculation.rawWeaponPhysicalDps !== null) {
    calculation.scopedDps = {
      value: calculation.rawWeaponPhysicalDps,
      scope: 'raw_weapon_physical_dps',
      includesSupports: false,
      wholeCharacter: false,
      reason: 'no verified skill-rate result is available; this is weapon-only physical DPS',
    };
  }
  if (calculation.verifiedBaseMultiplierPct !== null) {
    calculation.primaryWeaponBaseHit = Math.round(displayedPhysicalAverage * calculation.verifiedBaseMultiplierPct) / 100;
    const unlinkedSetup = setup ? {
      ...setup,
      supportIds: [],
      disabledSupportIndices: [],
    } : setup;
    const unlinkedRate = calculateVerifiedWeaponPhysicalRate(
      sk, unlinkedSetup, wpn, offh, gemsData.supportGems, calculation.verifiedBaseMultiplierPct, gemsData.releaseWeaponClasses,
    );
    if (unlinkedRate.available) {
      calculation.verifiedUnlinkedPrimaryPhysicalRate = true;
      calculation.weaponPhysicalRateModel = unlinkedRate.model;
      calculation.weaponPhysicalAverage = unlinkedRate.weaponPhysicalAverage;
      calculation.weaponAttacksPerSecond = unlinkedRate.attacksPerSecond;
      calculation.primaryWeaponOriginHit = unlinkedRate.weaponOriginHit;
      calculation.primaryWeaponOriginDps = unlinkedRate.weaponOriginDps;
      calculation.primaryPhysicalHit = unlinkedRate.physicalHit;
      calculation.primaryPhysicalDps = unlinkedRate.physicalDps;
      calculation.primaryConvertedHit = unlinkedRate.convertedHit;
      calculation.primaryConvertedDps = unlinkedRate.convertedDps;
      calculation.primaryConvertedDamageType = unlinkedRate.convertedDamageType;
      calculation.scopedDps = {
        value: unlinkedRate.weaponOriginDps,
        scope: unlinkedRate.convertedDps ? 'verified_unlinked_primary_weapon_origin_rate' : 'verified_unlinked_primary_physical_rate',
        includesSupports: false,
        wholeCharacter: false,
        reason: null,
      };
    } else if (unlinkedRate.reason) {
      calculation.limitations = [...new Set([...calculation.limitations, unlinkedRate.reason])];
      if (calculation.scopedDps.scope === 'raw_weapon_physical_dps') calculation.scopedDps.reason = unlinkedRate.reason;
    }
    const linkedRate = calculateVerifiedWeaponPhysicalRate(
      sk, setup, wpn, offh, gemsData.supportGems, calculation.verifiedBaseMultiplierPct, gemsData.releaseWeaponClasses,
    );
    if (linkedRate.available) {
      calculation.confidence = 'verified_rate';
      calculation.scope = linkedRate.convertedDps ? 'verified_primary_weapon_origin_rate' : 'verified_primary_weapon_physical_rate';
      calculation.verifiedWeaponPhysicalRate = true;
      calculation.weaponPhysicalRateModel = linkedRate.model;
      calculation.weaponPhysicalAverage = linkedRate.weaponPhysicalAverage;
      calculation.weaponAttacksPerSecond = linkedRate.attacksPerSecond;
      calculation.primaryWeaponOriginHit = linkedRate.weaponOriginHit;
      calculation.primaryWeaponOriginDps = linkedRate.weaponOriginDps;
      calculation.primaryWeaponOriginDpsWithSupports = linkedRate.weaponOriginDpsWithSupports;
      calculation.primaryPhysicalHit = linkedRate.physicalHit;
      calculation.primaryPhysicalDps = linkedRate.physicalDps;
      calculation.primaryPhysicalDpsWithSupports = linkedRate.physicalDpsWithSupports;
      calculation.primaryConvertedHit = linkedRate.convertedHit;
      calculation.primaryConvertedDps = linkedRate.convertedDps;
      calculation.primaryConvertedDamageType = linkedRate.convertedDamageType;
      calculation.appliedVerifiedSupportIds = linkedRate.appliedSupportIds;
      calculation.scopedDps = {
        value: linkedRate.weaponOriginDpsWithSupports,
        scope: linkedRate.convertedDps ? 'verified_linked_primary_weapon_origin_rate' : 'verified_linked_primary_physical_rate',
        includesSupports: linkedRate.appliedSupportIds.length > 0,
        wholeCharacter: false,
        reason: null,
      };
    } else if (calculation.weaponPhysicalRateModel && linkedRate.reason) {
      calculation.limitations = [...new Set([...calculation.limitations, linkedRate.reason])];
      if (calculation.scopedDps.scope === 'verified_unlinked_primary_physical_rate' ||
          calculation.scopedDps.scope === 'verified_unlinked_primary_weapon_origin_rate') {
        calculation.scopedDps.reason = linkedRate.reason;
      }
    }
  }
  return {
    trace,
    report: {
      calculation,
      activeSkill: sk, activeSetup: setup, effectiveGemLevel: effGemLvl, effectiveDps: effDps,
      avgHit, actionsPerSec: aps, baseSkillSpeed, effectiveCritChancePct: effCritCh, effectiveCritMultiPct: effCritM,
      totalMoreMult: totMore, totalIncDmgPct: totInc, totalPenPct: totPen, totalExtraDmgPct: totExt,
      manaCostPerCast: manaCast, manaPerSec: manaPerSecVal, estManaPool, estManaRegenPerSec, netManaPerSec,
      linkProgression, topNextSupports,
      totalLife: d[0], totalEs: d[1], totalArmour: d[3], totalEvasion: d[4], effectiveDeflectPct: d[8],
      totalRunicWard: d[5], eleResPct: d[10], fireResPct, coldResPct, lightningResPct, maxEleResPct: d[9], chaosResPct: d[11],
      physMitigationPct: Math.round(d[13] * 1000) / 10, physMaxHit: d[14], eleMaxHit: d[16], chaosMaxHit: d[25],
      overallEhp: d[24], effectiveMoveSpeedMod, survivalGrade, str: totalStr, dex: totalDex, int: totalInt,
      reqStr, reqDex, reqInt,
      totalSpirit, reservedSpirit: resSpirit, freeSpirit: totalSpirit - resSpirit,
      allocatedPassiveCount: allocPas, allocatedAscendancyCount: allocAsc,
      socketedJewelCount: sockJewels, socketedRuneCount: sockRunes, radiusAmplifiedNodes: radAmp,
      resistPenaltyPct: penPct, conditionalLinesSkipped: condSkipped,
    },
  };
}

function runTreeSweep(
  tree: Pob2TreeData, gemsData: Pob2GemsData, socketablesData: Pob2SocketablesData,
  state: Pob2BuildState, metric: 'dps' | 'ehp' | 'life' | 'es', topLimit: number, fullHm: boolean,
) {
  tree = resolveClassTree(tree, state.classId, state.ascendancyId);
  const ti = getTreeIdx(tree);
  if (!ti.allDone) { for (let i = 0; i < ti.n; i++) if (!ti.lines[i]) nodeLines(ti, i); ti.allDone = true; }
  const cls = ti.clsMap.get(state.classId) ?? tree.classes[0];
  if (!cls) return null;
  const clsStartIdx = ti.id2i.get(cls.startNodeId) ?? -1;

  const cap: { out: CoreSnap | null } = { out: null };
  const baseRep = executePob2Build(tree, gemsData, socketablesData, state, false, true, undefined, cap).report;
  const c = cap.out as CoreSnap, N = ti.n;
  const sBuf = ti.sBuf && ti.sBuf.length >= N * STRIDE ? ti.sBuf : (ti.sBuf = new Float64Array(N * STRIDE));
  const pLenA = fullHm ? new Int16Array(N) : new Int16Array(0);
  const metA = fullHm ? new Float32Array(N * 5) : new Float32Array(0);
  const inten = fullHm ? new Float32Array(N) : new Float32Array(0);
  const parSnap = fullHm ? new Int32Array(N).fill(-1) : new Int32Array(0);

  const cpxTrig = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (ti.dTier[i] === 3) cpxTrig[i] = 1;
  for (const sockId in state.socketedJewels) {
    if (!state.socketedJewels[sockId]) continue;
    const u = ti.id2i.get(sockId);
    if (u !== undefined && ti.aSeen[u] !== c.aEp) cpxTrig[u] = 1;
  }
  if (c.connNodes) {
    const cns: number[] = c.connNodes;
    for (let i = 0; i < cns.length; i++) {
      const cn: number = cns[i];
      for (let e: number = ti.aOff[cn], end: number = ti.aOff[cn + 1]; e < end; e++) {
        const aj = ti.aTgt[e];
        if (ti.kind[aj] === 2 || ti.kind[aj] === 7) cpxTrig[aj] = 1;
      }
    }
  }

  const baseSB = new Float64Array(7), tmpSB = new Float64Array(7);
  const hasSk = Boolean(c.cAct && c.setup);
  if (c.cAct && c.setup) calcSkillBaseInto(baseSB, c.cAct.sk, c.setup, c.buf[36], c.buf[34], c.buf[35], c.gear.weapon, c.unarmed, c.cfg.enemyDamageTakenIncPct);
  const bLvl = c.buf[36], bMin = c.buf[34], bMax = c.buf[35], sv = c.supV;
  const isAtk = c.cAct?.sk.isAttack ?? false, isMin = c.cAct?.min ?? false, isTot = c.cAct?.tot ?? false;
  const skipC = state.rule10ZeroTreeCrit, cMask = c.cMask;
  const bDps = baseRep.effectiveDps, bEhp = baseRep.overallEhp, bLife = baseRep.totalLife, bEs = baseRep.totalEs;

  const applyNode = (u: number, off: number) => {
    const kc = ti.kind[u], isA = ti.asc[u];
    if (u !== c.anointIdx) {
      const lines = nodeLines(ti, u);
      if (kc === 1 && isA === 0 && c.smMult !== 1) applyScaledNodeLines(lines, sBuf, off, c.smMult, skipC, isAtk, isMin, isTot, cMask);
      else for (let j = 0; j < lines.length; j++) if (cMask === null || isConditionMaskActive(lines[j].cond, cMask[0], cMask[1])) applyLineToBuf(lines[j], sBuf, off, 1, skipC, isAtk, isMin, isTot);
      if (ti.dTier[u] === 1 || ti.dTier[u] === 2) {
        for (let j = 0; j < lines.length; j++) {
          const dOps = lines[j].dOps;
          if (!dOps || (cMask !== null && !isConditionMaskActive(lines[j].cond, cMask[0], cMask[1]))) continue;
          for (let k = 0; k < dOps.length; ) {
            switch (dOps[k++]) {
              case 25: { const v = dOps[k++], skN = dOps[k++]; if (!(cMask === null && skN)) sBuf[off + 37] += v; break; }
              case 26: sBuf[off + 38] += dOps[k++]; break;
              case 23: { const v = dOps[k++], skN = dOps[k++]; if (!(cMask === null && skN)) sBuf[off + 39] += v; break; }
              case 24: k += 3; break;
              case 9: break;
              case 28: applySlotRule(true, dOps[k++], dOps[k++], dOps[k++], 0, 0, c.gear, sBuf, off); break;
              case 29: applySlotRule(false, dOps[k++], dOps[k++], dOps[k++], dOps[k++], dOps[k++], c.gear, sBuf, off); break;
            }
          }
        }
      }
    }
    if (isA === 0 && (kc === 1 || kc === 2) && c.radJewels) {
      const ux = ti.x[u], uy = ti.y[u];
      for (let j = 0; j < c.radJewels.length; j++) {
        const rj = c.radJewels[j];
        if (u === rj.si) continue;
        const dx = ux - rj.sx, dy = uy - rj.sy;
        if (dx * dx + dy * dy <= rj.r2) { const bl = kc === 1 ? rj.pS : rj.pN; if (bl) applyLineToBuf(bl, sBuf, off, 1, false, isAtk, isMin, isTot); }
      }
    }
  };

  const ranked: Array<Pob2NodePowerEntry & { sc: number }> = [];
  let evalCnt = 0, maxScore = 0;

  const sweep = (wantAsc: number, ascName: string | undefined, fallbackId: string | null, rankNK: boolean) => {
    const ep = ++ti.bEp, seen = ti.bSeen, q = ti.bQ, par = ti.bPar, dist = ti.bDist, cpx = ti.bCpx;
    let tail = 0;
    for (let i = 0; i < c.nLen; i++) {
      const u = c.nIdx[i];
      if ((wantAsc ? ti.ascN[u] === ascName : ti.asc[u] === 0) && seen[u] !== ep) {
        if (!isPassiveNodeAvailableForVariants(tree, state, ti.i2id[u])) continue;
        seen[u] = ep; par[u] = -1; dist[u] = 0; cpx[u] = 0; sBuf.set(c.buf, u * STRIDE); q[tail++] = u;
      }
    }
    if (tail === 0 && fallbackId) {
      const s = ti.id2i.get(fallbackId);
      if (s !== undefined) {
        seen[s] = ep; par[s] = -1; dist[s] = 1; cpx[s] = cpxTrig[s]; sBuf.set(c.buf, s * STRIDE);
        if (cpx[s] === 0) applyNode(s, s * STRIDE);
        q[tail++] = s;
      }
    }
    if (tail === 0) return;
    for (let h = 0; h < tail; ) {
      const curr = q[h++], nd = dist[curr] + 1;
      for (let e = ti.aOff[curr], end = ti.aOff[curr + 1]; e < end; e++) {
        const nx = ti.aTgt[e];
        if (seen[nx] === ep) continue;
        if (wantAsc ? ti.ascN[nx] !== ascName : ti.asc[nx] !== 0 || (ti.kind[nx] === 0 && nx !== clsStartIdx)) continue;
        if (!isPassiveNodeAvailableForVariants(tree, state, ti.i2id[nx])) continue;
        seen[nx] = ep; par[nx] = curr; dist[nx] = nd; q[tail++] = nx;
      }
    }

    const pBuf: number[] = [];
    for (let qi = 0; qi < tail; qi++) {
      const u = q[qi], pLen = dist[u];
      if (pLen === 0) continue;
      const p = par[u];
      if (fullHm) parSnap[u] = p;
      const isCpx = (p >= 0 ? cpx[p] : 0) | cpxTrig[u];
      cpx[u] = isCpx;
      const uOff = u * STRIDE;
      if (isCpx === 0 && p >= 0) { sBuf.copyWithin(uOff, p * STRIDE, p * STRIDE + STRIDE); applyNode(u, uOff); }
      const kc = ti.kind[u], isNK = (kc === 2 || kc === 3) && ti.nodes[u].stats.length > 0;
      if (!fullHm && !(rankNK && isNK)) continue;

      let nDps = 0, nEhp = 0, nLife = 0, nEs = 0;
      if (isCpx === 0) {
        finalizeDerived(sBuf, uOff, c.d, isAtk, c.dmgStr, c.dmgLow);
        if (hasSk && c.cAct && c.setup) {
          const lv = sBuf[uOff + 36], mn = sBuf[uOff + 34], mx = sBuf[uOff + 35];
          let rAvg = baseSB[2];
          if (lv !== bLvl || mn !== bMin || mx !== bMax) { calcSkillBaseInto(tmpSB, c.cAct.sk, c.setup, lv, mn, mx, c.gear.weapon, c.unarmed, c.cfg.enemyDamageTakenIncPct); rAvg = tmpSB[2]; }
          nDps = evalDps(baseSB, rAvg, FIN_OUT[3] + sv[1], sBuf[uOff + 25] * sv[0], sBuf[uOff + 26] + sv[3], sBuf[uOff + 27] * sv[2], sBuf[uOff + 28] + sv[4], sBuf[uOff + 30], sBuf[uOff + 29] * sv[5], sBuf[uOff + 31] + sv[6], sBuf[uOff + 32] + sv[7], sBuf[uOff + 33] + sv[8], state.enemyResPct, c.sNoCrit);
        }
        evalDefense(sBuf, uOff, FIN_OUT[0], FIN_OUT[1], FIN_OUT[2], c.d, c.shield, c.cfg.enemyHitDamage);
        nEhp = DEF_OUT[24]; nLife = DEF_OUT[0]; nEs = DEF_OUT[1];
      } else {
        pBuf.length = 0;
        for (let cur = u; cur !== -1; cur = par[cur]) if (dist[cur] > 0) pBuf.push(cur);
        pBuf.reverse();
        const r = executePob2Build(tree, gemsData, socketablesData, state, false, true, pBuf).report;
        nDps = r.effectiveDps; nEhp = r.overallEhp; nLife = r.totalLife; nEs = r.totalEs;
      }

      const dG = bDps > 0 ? Math.round(((nDps - bDps) / bDps) * 1000) / 10 : 0;
      const eG = bEhp > 0 ? Math.round(((nEhp - bEhp) / bEhp) * 1000) / 10 : 0;
      const lG = bLife > 0 ? Math.round(((nLife - bLife) / bLife) * 1000) / 10 : 0;
      const sG = bEs > 0 ? Math.round(((nEs - bEs) / bEs) * 1000) / 10 : 0;
      const dpp = Math.round((dG / pLen) * 10) / 10;
      const sc = metric === 'ehp' ? eG / pLen : metric === 'life' ? lG / pLen : metric === 'es' ? sG / pLen : dpp;

      if (fullHm) {
        evalCnt++; pLenA[u] = pLen;
        const mOff = u * 5;
        metA[mOff] = dG; metA[mOff + 1] = eG; metA[mOff + 2] = lG; metA[mOff + 3] = sG; metA[mOff + 4] = sc;
        if (sc > maxScore) maxScore = sc;
      }
      if (rankNK && isNK && (metric === 'life' ? lG > 0.2 : metric === 'es' ? sG > 0.2 : metric === 'ehp' ? eG > 0.3 : dG > 0.2)) {
        const nd = ti.nodes[u];
        ranked.push({ nodeId: nd.id, name: localizePoe2NodeNameKo(nd), kind: nd.kind, pathLen: pLen, dpsGainPct: dG, ehpGainPct: eG, dpsPerPoint: dpp, sc });
      }
    }
  };

  sweep(0, undefined, cls.startNodeId, true);
  if (fullHm) {
    const asc = cls.ascendancies.find((a) => a.id === state.ascendancyId);
    if (asc?.startNodeId) sweep(1, asc.name, asc.startNodeId, false);
    if (maxScore > 0) {
      const inv = 1 / maxScore;
      for (let i = 0; i < N; i++) { const s = metA[i * 5 + 4]; if (s > 0 && pLenA[i] > 0) inten[i] = Math.min(1, Math.sqrt(s * inv)); }
    }
  }
  ranked.sort((a, b) => b.sc - a.sc || b.dpsPerPoint - a.dpsPerPoint || b.ehpGainPct - a.ehpGainPct);
  return { topNodes: ranked.slice(0, topLimit).map(({ sc: _s, ...e }) => e), evalCnt, pLenA, metA, inten, parSnap, ti };
}

export function computeTopNodePower(
  tree: Pob2TreeData, gemsData: Pob2GemsData, socketablesData: Pob2SocketablesData,
  state: Pob2BuildState, limit = 6, metric: 'dps' | 'ehp' | 'life' | 'es' = 'dps',
): Pob2NodePowerEntry[] {
  return runTreeSweep(tree, gemsData, socketablesData, state, metric, limit, false)?.topNodes ?? [];
}

export function computeFullTreeNodeHeatmap(
  tree: Pob2TreeData, gemsData: Pob2GemsData, socketablesData: Pob2SocketablesData,
  state: Pob2BuildState, metric: 'dps' | 'ehp' | 'life' | 'es' = 'dps', topLimit = 6,
): Pob2TreeHeatmapResult {
  const sw = runTreeSweep(tree, gemsData, socketablesData, state, metric, topLimit, true);
  if (!sw) {
    const ti = getTreeIdx(tree);
    return { metric, topNodes: [], evaluatedNodeCount: 0, intensities: new Float32Array(ti.n), idToIdx: ti.id2i, getNode: () => null, getShortestPath: () => [] };
  }
  const { ti, pLenA, metA, inten, parSnap } = sw;
  return {
    metric, topNodes: sw.topNodes, evaluatedNodeCount: sw.evalCnt, intensities: inten, idToIdx: ti.id2i,
    getNode(nodeId: string): Pob2HeatmapNodeEntry | null {
      const u = ti.id2i.get(nodeId);
      if (u === undefined || pLenA[u] <= 0) return null;
      const o = u * 5;
      return {
        nodeId, pathLen: pLenA[u],
        dpsGainPct: Math.round(metA[o] * 10) / 10, ehpGainPct: Math.round(metA[o + 1] * 10) / 10,
        lifeGainPct: Math.round(metA[o + 2] * 10) / 10, esGainPct: Math.round(metA[o + 3] * 10) / 10,
        scorePerPoint: Math.round(metA[o + 4] * 10) / 10, intensity: inten[u],
      };
    },
    getShortestPath(targetNodeId: string): string[] {
      const t = ti.id2i.get(targetNodeId);
      if (t === undefined || pLenA[t] <= 0) return [];
      const out: string[] = [];
      for (let cur = t; cur !== -1 && pLenA[cur] > 0; cur = parSnap[cur]) out.push(ti.i2id[cur]);
      return out.reverse();
    },
  };
}

interface SupClass { v: Float64Array; nc: boolean; gems: CSup[]; cap: number; }

export function computeOptimalSupportLinks(
  tree: Pob2TreeData, gemsData: Pob2GemsData, socketablesData: Pob2SocketablesData, state: Pob2BuildState,
): Pob2OptimalSupportLinksResult {
  const cap: { out: CoreSnap | null } = { out: null };
  executePob2Build(tree, gemsData, socketablesData, state, false, true, undefined, cap);
  const c = cap.out as CoreSnap;
  if (!c.cAct || !c.setup) return { activeSkillId: '', baseUnlinkedDps: 0, compatibleCandidateCount: 0, steps: [] };

  const sk = c.cAct.sk, b = c.buf, sb = new Float64Array(7);
  finalizeDerived(b, 0, c.d, sk.isAttack, c.dmgStr, c.dmgLow);
  const baseIncD = FIN_OUT[3];
  calcSkillBaseInto(sb, sk, c.setup, b[36], b[34], b[35], c.gear.weapon, c.unarmed, c.cfg.enemyDamageTakenIncPct);
  const evalC = (mD: number, iD: number, mS: number, iS: number, cI: number, cM: number, cMu: number, p: number, e: number, nc: boolean) =>
    evalDps(sb, sb[2], baseIncD + iD, b[25] * mD, b[26] + iS, b[27] * mS, b[28] + cI, b[30], b[29] * cM, b[31] + cMu, b[32] + p, b[33] + e, state.enemyResPct, nc);
  const baseDps = evalC(1, 0, 1, 0, 0, 1, 0, 0, 0, false);

  const allowDup = state.rule10AllowDupSupports, clsMap = new Map<string, SupClass>();
  let compatCnt = 0;
  for (const cs of c.gi.anyPos) {
    if (!supCompat(cs, c.cAct)) continue;
    compatCnt++;
    const g = cs.g, nc = (cs.fl & 32) !== 0;
    const key = `${g.moreDmgPct}|${g.incDmgPct}|${g.moreSpeedPct}|${g.incSpeedPct}|${g.critChancePct}|${g.critChanceMorePct}|${g.critMultiPct}|${g.penPct}|${g.extraDmgPct}|${nc ? 1 : 0}`;
    let sc = clsMap.get(key);
    if (!sc) { sc = { v: new Float64Array([cs.mDmg, g.incDmgPct, cs.mSpd, g.incSpeedPct, g.critChancePct, cs.cMore, g.critMultiPct, g.penPct, g.extraDmgPct]), nc, gems: [cs], cap: 1 }; clsMap.set(key, sc); }
    else sc.gems.push(cs);
  }

  const critRaw: SupClass[] = [], ncRaw: SupClass[] = [];
  for (const sc of clsMap.values()) {
    sc.gems.sort((a, x) => a.mana - x.mana || a.idx - x.idx);
    sc.cap = allowDup ? 5 : Math.min(5, sc.gems.length);
    (sc.nc ? ncRaw : critRaw).push(sc);
  }

  const prune = (pool: SupClass[], ignC: boolean) => pool
    .filter((bCls, i) => {
      const bv = bCls.v;
      let dom = 0;
      for (let j = 0; j < pool.length; j++) {
        if (i === j) continue;
        const av = pool[j].v;
        if (av[0] >= bv[0] && av[1] >= bv[1] && av[2] >= bv[2] && av[3] >= bv[3] && av[7] >= bv[7] && av[8] >= bv[8] && (ignC || (av[4] >= bv[4] && av[5] >= bv[5] && av[6] >= bv[6]))) {
          if ((dom += pool[j].cap) >= 5) return false;
        }
      }
      return true;
    })
    .sort((a, x) => evalC(x.v[0], x.v[1], x.v[2], x.v[3], x.v[4], x.v[5], x.v[6], x.v[7], x.v[8], ignC) - evalC(a.v[0], a.v[1], a.v[2], a.v[3], a.v[4], a.v[5], a.v[6], a.v[7], a.v[8], ignC));

  const bestDps = new Float64Array(6), bestMana = new Float64Array(6), bestPicks: CSup[][] = [[], [], [], [], [], []];
  const solve = (pool: SupClass[], forceNC: boolean, mustNC: boolean) => {
    const M = pool.length;
    if (M === 0) return;
    const sMax = new Float64Array((M + 1) * 9);
    for (let i = 0; i <= M; i++) sMax[i * 9] = sMax[i * 9 + 2] = sMax[i * 9 + 5] = 1;
    for (let i = M - 1; i >= 0; i--) { const v = pool[i].v, o = i * 9; for (let d = 0; d < 9; d++) sMax[o + d] = Math.max(sMax[o + 9 + d], v[d]); }
    const cnts = new Int8Array(M), maxK = Math.min(5, allowDup ? 5 : pool.reduce((s, p) => s + p.cap, 0));
    for (let k = 1; k <= maxK; k++) {
      const dfs = (i: number, dep: number, hasNC: boolean, mD: number, iD: number, mS: number, iS: number, cI: number, cM: number, cMu: number, pen: number, ext: number, mn: number) => {
        if (dep === k) {
          if (mustNC && !hasNC) return;
          const dps = evalC(mD, iD, mS, iS, cI, cM, cMu, pen, ext, forceNC);
          if (dps > bestDps[k] || (dps === bestDps[k] && mn < bestMana[k])) {
            bestDps[k] = dps; bestMana[k] = mn;
            const picks: CSup[] = [];
            for (let j = 0; j < M; j++) for (let r = 0; r < cnts[j]; r++) picks.push(allowDup ? pool[j].gems[0] : pool[j].gems[r]);
            bestPicks[k] = picks;
          }
          return;
        }
        if (i >= M) return;
        const rem = k - dep;
        if (bestDps[k] > 0) {
          const o = i * 9;
          if (evalC(mD * Math.pow(sMax[o], rem), iD + sMax[o + 1] * rem, mS * Math.pow(sMax[o + 2], rem), iS + sMax[o + 3] * rem, forceNC ? 0 : cI + sMax[o + 4] * rem, forceNC ? 1 : cM * Math.pow(sMax[o + 5], rem), forceNC ? 0 : cMu + sMax[o + 6] * rem, pen + sMax[o + 7] * rem, ext + sMax[o + 8] * rem, forceNC) < bestDps[k]) return;
        }
        const p = pool[i], v = p.v;
        for (let t = Math.min(rem, p.cap); t >= 0; t--) {
          cnts[i] = t;
          let nmD = mD, nmS = mS, ncM = cM, nMn = mn;
          for (let r = 0; r < t; r++) { nmD *= v[0]; nmS *= v[2]; ncM *= v[5]; nMn *= (allowDup ? p.gems[0] : p.gems[r]).mana; }
          dfs(i + 1, dep + t, hasNC || (t > 0 && p.nc), nmD, iD + v[1] * t, nmS, iS + v[3] * t, cI + v[4] * t, ncM, cMu + v[6] * t, pen + v[7] * t, ext + v[8] * t, nMn);
        }
        cnts[i] = 0;
      };
      dfs(0, 0, false, 1, 0, 1, 0, 0, 1, 0, 0, 0, 1);
    }
  };

  solve(prune(critRaw, false), false, false);
  if (ncRaw.length > 0) solve(prune([...critRaw, ...ncRaw], true), true, true);

  const steps: Pob2OptimalSupportLinkStep[] = [];
  let prev = baseDps;
  for (let k = 1; k <= 5; k++) {
    const picks = bestPicks[k], dps = picks.length > 0 ? bestDps[k] : baseDps;
    steps.push({
      links: (k + 1) as 2 | 3 | 4 | 5 | 6, supportCount: picks.length, supports: picks.map((p) => p.g), dps,
      gainFromBasePct: baseDps > 0 ? Math.round(((dps - baseDps) / baseDps) * 1000) / 10 : 0,
      gainFromPrevPct: prev > 0 ? Math.round(((dps - prev) / prev) * 1000) / 10 : 0,
      manaCostPerCast: Math.max(0, Math.round(safeFinite(sb[5] * (picks.length > 0 ? bestMana[k] : 1)))),
    });
    prev = dps;
  }
  return { activeSkillId: sk.id, baseUnlinkedDps: baseDps, compatibleCandidateCount: compatCnt, steps };
}

export function encodePob2BuildCode(state: Pob2BuildState): string {
  let bin = '';
  for (const b of new TextEncoder().encode(JSON.stringify(state))) bin += String.fromCharCode(b);
  return 'WLP2:' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodePob2BuildCode(code: string): Pob2BuildState | null {
  try {
    const trimmed = code.replace(/^\uFEFF/, '').trim();
    if (!trimmed.startsWith('WLP2:')) return null;
    const clean = trimmed.slice(5).replace(/\s+/g, '');
    if (!clean || clean.length > 2_000_000 || !/^[A-Za-z0-9_-]+={0,2}$/.test(clean) || clean.length % 4 === 1) return null;
    const b64 = clean.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + (b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4))));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return isCompleteBuildState(parsed) ? parsed : null;
  } catch { return null; }
}

export function buildInitialAllocatedNodesForClass(
  tree: Pob2TreeData, classId: string, ascendancyId: string,
): { allocatedNodeIds: string[]; defaultJewelSocketId: string | null } {
  tree = resolveClassTree(tree, classId, ascendancyId);
  const ti = getTreeIdx(tree), cls = ti.clsMap.get(classId) ?? tree.classes[0];
  const sIdx = cls ? ti.id2i.get(cls.startNodeId) : undefined;
  if (!cls || sIdx === undefined) return { allocatedNodeIds: [], defaultJewelSocketId: null };
  const ep = ++ti.bEp, seen = ti.bSeen, q = ti.bQ, par = ti.bPar;
  seen[sIdx] = ep; par[sIdx] = -1; q[0] = sIdx;
  let jIdx = -1;
  for (let h = 0, t = 1; h < t; ) {
    const c = q[h++];
    if (ti.kind[c] === 4 && ti.aOff[c + 1] > ti.aOff[c] && c !== sIdx) { jIdx = c; break; }
    for (let e = ti.aOff[c], end = ti.aOff[c + 1]; e < end; e++) {
      const nx = ti.aTgt[e];
      if (seen[nx] !== ep && ti.asc[nx] === 0 && !ti.nodes[nx].isOnlyImage) { seen[nx] = ep; par[nx] = c; q[t++] = nx; }
    }
  }
  const allocated = new Set<string>([cls.startNodeId]);
  for (let cur = jIdx; cur !== -1; cur = par[cur]) allocated.add(ti.i2id[cur]);
  const nearestJewel = jIdx >= 0 ? ti.i2id[jIdx] : null;

  const eq = nearestJewel ? [nearestJewel, cls.startNodeId] : [cls.startNodeId], vis = new Set(allocated);
  for (let h = 0; h < eq.length && allocated.size < 24; ) {
    const nd = tree.nodes[eq[h++]];
    if (!nd) continue;
    for (const nx of [...nd.adj].sort((a, b) => (tree.nodes[b]?.kind === 'notable' ? 3 : tree.nodes[b]?.kind === 'small' ? 2 : 1) - (tree.nodes[a]?.kind === 'notable' ? 3 : tree.nodes[a]?.kind === 'small' ? 2 : 1))) {
      const next = tree.nodes[nx];
      if (vis.has(nx) || !next || next.isOnlyImage || next.asc || next.kind === 'keystone') continue;
      vis.add(nx); allocated.add(nx); eq.push(nx);
      if (allocated.size >= 24) break;
    }
  }
  const asc = cls.ascendancies.find((a) => a.id === ascendancyId);
  if (asc?.startNodeId && tree.nodes[asc.startNodeId]) {
    allocated.add(asc.startNodeId);
    const aq = [asc.startNodeId], avis = new Set([asc.startNodeId]);
    for (let h = 0, added = 0; h < aq.length && added < 4; ) {
      for (const nx of tree.nodes[aq[h++]]?.adj ?? []) {
        if (avis.has(nx) || tree.nodes[nx]?.asc !== asc.name || tree.nodes[nx].isOnlyImage || !isPassiveNodeAvailableForVariants(tree, {}, nx)) continue;
        avis.add(nx); allocated.add(nx); aq.push(nx);
        if (++added >= 4) break;
      }
    }
  }
  return { allocatedNodeIds: [...allocated], defaultJewelSocketId: nearestJewel };
}

// ============================================================================
// High-Throughput Incremental Mathematical Tree Model (50,000+ evals/sec)
// ============================================================================

export interface FastTreeEvalMetrics {
  offenseScore: number;
  effectiveDps: number;
  overallEhp: number;
  totalLife: number;
  totalEs: number;
  totalArmour: number;
  totalEvasion: number;
  physMaxHit: number;
  eleMaxHit: number;
  chaosMaxHit: number;
  minMaxHit: number;
  eleResPct: number;
  fireResPct: number;
  coldResPct: number;
  lightningResPct: number;
  maxEleResPct: number;
  chaosResPct: number;
  str: number;
  dex: number;
  int: number;
  totalSpirit: number;
  moveSpeedPct: number;
}

export interface BuildStatSensitivity {
  id: string;
  labelKo: string;
  unitLabelKo: string;
  dpsGainPct: number;
  ehpGainPct: number;
  lifeDelta: number;
  esDelta: number;
}

export interface FastTreeMathModelOptions {
  /** Filter passive offensive mods against active skill/weapon tags so optimizers do not pick off-archetype damage. Default: true. */
  skillTagFilter?: boolean;
  /** Include radius-jewel per-allocated-node bonuses inside nodeVec. Set false for unallocated amulet anoints. Default: true. */
  includeJewelRadiusBonuses?: boolean;
  /** Optional PoB2 LuaJIT/WASM live CombinedDPS anchor for exact absolute DPS calibration on 1.0 builds. */
  calibratedBaseDps?: number | null;
  /** Optional PoB2 live effective CritChance % for more faithful crit scaling on 1.0 builds. */
  calibratedCritChancePct?: number | null;
  /** Optional PoB2 live CritMultiplier % (e.g. 240) for faithful crit scaling on 1.0 builds. */
  calibratedCritMultiPct?: number | null;
  /** Reuse pre-derived intrinsic base crit chance % from a baseline model across equipment comparisons. */
  overrideCritBasePct?: number | null;
  /** Reuse pre-derived intrinsic base crit multiplier % from a baseline model across equipment comparisons. */
  overrideCritMultiBasePct?: number | null;
}

export interface FastTreeMathModel {
  readonly N: number;
  readonly stride: number;
  readonly id2i: ReadonlyMap<string, number>;
  readonly i2id: readonly string[];
  readonly nodes: readonly Pob2TreeNode[];
  readonly kind: Uint8Array;
  readonly asc: Uint8Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly aOff: Int32Array;
  readonly aTgt: Int32Array;
  readonly classStartIdx: number;
  readonly classStartId: string;
  readonly walkableMain: Uint8Array;
  readonly isTravelAttr: Uint8Array;
  readonly isComplex: Uint8Array;
  readonly nodeVec: Float64Array;
  readonly baseEmptyMainLogBuf: Float64Array;
  readonly baseFullLogBuf: Float64Array;
  readonly baseEditableMainIndices: Int32Array;
  readonly baseAttrChoices: Int8Array;
  readonly smMult: number;
  readonly reqStr: number;
  readonly reqDex: number;
  readonly reqInt: number;
  readonly baseReport: Pob2CalcReport;
  readonly baseMetrics: FastTreeEvalMetrics;
  readonly calibratedToPob2: boolean;
  readonly intrinsicCritBasePct: number;
  readonly intrinsicCritMultiBasePct: number;
  readonly hasActiveSkill: boolean;
  readonly skillNameKo: string;
  readonly isAttackSkill: boolean;
  addNodeToLogBuf: (logBuf: Float64Array, u: number, attrChoice: number, sign: 1 | -1) => void;
  evaluateLogBuf: (logBuf: Float64Array, out: FastTreeEvalMetrics) => void;
  computeStatSensitivities: () => BuildStatSensitivity[];
}

export function createEmptyFastTreeMetrics(): FastTreeEvalMetrics {
  return {
    offenseScore: 0, effectiveDps: 0, overallEhp: 0, totalLife: 0, totalEs: 0,
    totalArmour: 0, totalEvasion: 0, physMaxHit: 0, eleMaxHit: 0, chaosMaxHit: 0,
    minMaxHit: 0, eleResPct: 0, fireResPct: 0, coldResPct: 0, lightningResPct: 0,
    maxEleResPct: 75, chaosResPct: 0, str: 0, dex: 0, int: 0, totalSpirit: 0, moveSpeedPct: 0,
  };
}

interface SkillDamageProfile {
  isAttack: boolean;
  isSpell: boolean;
  isMinion: boolean;
  isTotem: boolean;
  hasFire: boolean;
  hasCold: boolean;
  hasLightning: boolean;
  hasChaos: boolean;
  hasPhysical: boolean;
  hasElemental: boolean;
  isMelee: boolean;
  isProjectile: boolean;
  isArea: boolean;
  isTrap: boolean;
  isSlam: boolean;
  isStrike: boolean;
  isWarcry: boolean;
  isGrenade: boolean;
  isChannelling: boolean;
  isDot: boolean;
  hasShield: boolean;
  isUnarmed: boolean;
  weapons: Set<string>;
}

function buildSkillDamageProfile(
  sk: Pob2ActiveSkill | null,
  cAct: CAct | null,
  gear: Record<GearSlotId, EquippedGearSlot>,
  shield: boolean,
  unarmed: boolean,
): SkillDamageProfile {
  const tags = new Set((sk?.tags ?? []).map((t) => t.toLowerCase()));
  const isMinion = cAct?.min ?? false;
  const isTotem = cAct?.tot ?? false;
  const isAttack = sk ? sk.isAttack : false;
  const isSpell = Boolean(sk && !isAttack && !isMinion && !isTotem);

  let hasFire = tags.has('fire');
  let hasCold = tags.has('cold');
  let hasLightning = tags.has('lightning');
  let hasChaos = tags.has('chaos');
  let hasPhysical = tags.has('physical') || (isAttack && ((gear.weapon.physMax ?? 0) > 0 || !(hasFire || hasCold || hasLightning || hasChaos)));

  const conv = sk?.convertedPhysicalDamageType?.toLowerCase();
  if (conv === 'fire') hasFire = true;
  else if (conv === 'cold') hasCold = true;
  else if (conv === 'lightning') hasLightning = true;
  else if (conv === 'chaos') hasChaos = true;

  if (isAttack && (gear.weapon.eleMax ?? 0) > 0 && !(hasFire || hasCold || hasLightning)) {
    hasFire = hasCold = hasLightning = true;
  }
  if (!hasFire && !hasCold && !hasLightning && !hasChaos && !hasPhysical) {
    hasFire = hasCold = hasLightning = hasChaos = hasPhysical = true;
  }

  const weapons = new Set<string>();
  const addWeaponHints = (raw: string | undefined) => {
    if (!raw) return;
    const s = raw.toLowerCase();
    if (s.includes('bow') && !s.includes('crossbow')) weapons.add('bow');
    if (s.includes('crossbow')) weapons.add('crossbow');
    if (s.includes('quarterstaff') || s.includes('warstaff')) weapons.add('quarterstaff');
    if (s.includes('spear')) weapons.add('spear');
    if (s.includes('mace') || s.includes('hammer')) weapons.add('mace');
    if (s.includes('axe')) weapons.add('axe');
    if (s.includes('sword')) weapons.add('sword');
    if (s.includes('dagger')) weapons.add('dagger');
    if (s.includes('claw')) weapons.add('claw');
    if (s.includes('flail')) weapons.add('flail');
    if (s.includes('wand')) weapons.add('wand');
    if (s.includes('staff') && !s.includes('quarterstaff') && !s.includes('warstaff')) weapons.add('staff');
    if (s.includes('sceptre')) weapons.add('sceptre');
    if (s.includes('talisman')) weapons.add('talisman');
  };
  addWeaponHints(gear.weapon.itemClass);
  addWeaponHints(gear.weapon.baseType);
  for (const k of gear.weapon.runeSlotKeys ?? []) addWeaponHints(k);
  for (const wt of sk?.weaponTypes ?? []) addWeaponHints(wt);

  return {
    isAttack,
    isSpell,
    isMinion,
    isTotem,
    hasFire,
    hasCold,
    hasLightning,
    hasChaos,
    hasPhysical,
    hasElemental: hasFire || hasCold || hasLightning,
    isMelee: tags.has('melee') || tags.has('strike') || tags.has('slam'),
    isProjectile: tags.has('projectile') || tags.has('bow') || tags.has('crossbow'),
    isArea: tags.has('area') || tags.has('aoe') || tags.has('slam') || tags.has('nova'),
    isTrap: tags.has('trap') || tags.has('mine'),
    isSlam: tags.has('slam'),
    isStrike: tags.has('strike'),
    isWarcry: tags.has('warcry'),
    isGrenade: tags.has('grenade'),
    isChannelling: tags.has('channelling') || tags.has('channelled'),
    isDot: tags.has('dot') || tags.has('damage_over_time') || tags.has('ignite') || tags.has('bleed') || tags.has('poison'),
    hasShield: shield,
    isUnarmed: unarmed,
    weapons,
  };
}

const WEAPON_TAG_CHECKS: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:with\s+)?bows?\b|\bbow\s+(?:damage|skills?|attacks?)/i, 'bow'],
  [/\b(?:with\s+)?crossbows?\b|\bcrossbow\s+(?:damage|skills?|attacks?)/i, 'crossbow'],
  [/\b(?:with\s+)?quarterstaves\b|\bquarterstaff\b/i, 'quarterstaff'],
  [/\b(?:with\s+)?spears?\b|\bspear\s+(?:damage|skills?|attacks?)/i, 'spear'],
  [/\b(?:with\s+)?maces?\b|\bmace\s+(?:damage|skills?|attacks?)/i, 'mace'],
  [/\b(?:with\s+)?axes?\b|\baxe\s+(?:damage|skills?|attacks?)/i, 'axe'],
  [/\b(?:with\s+)?swords?\b|\bsword\s+(?:damage|skills?|attacks?)/i, 'sword'],
  [/\b(?:with\s+)?daggers?\b|\bdagger\s+(?:damage|skills?|attacks?)/i, 'dagger'],
  [/\b(?:with\s+)?claws?\b|\bclaw\s+(?:damage|skills?|attacks?)/i, 'claw'],
  [/\b(?:with\s+)?flails?\b|\bflail\s+(?:damage|skills?|attacks?)/i, 'flail'],
  [/\b(?:with\s+)?wands?\b|\bwand\s+(?:damage|skills?|attacks?)/i, 'wand'],
  [/\b(?:with\s+)?staves\b|\bstaff\s+(?:damage|skills?)/i, 'staff'],
];

function isOffenseLineCompatible(rawLine: string, p: SkillDamageProfile, nodeHeaderContext = ''): boolean {
  const lower = nodeHeaderContext ? `${nodeHeaderContext} ${rawLine}`.toLowerCase() : rawLine.toLowerCase();

  // Exclude narrow situational / conditional / monster-type-specific lines that PoB2 defaults leave OFF
  if (
    /\b(?:if\s+you(?:'ve|\s+have)\s+|if\s+on\s+low\s+|while\s+on\s+low\s+|against\s+(?:heavy\s+stunned|demons|undead|beasts|constructs|immobilised|pinned|blighted|burning|chilled|frozen|shocked|ignited|poisoned|bleeding)|recently\b)/i.test(
      lower,
    )
  ) {
    return false;
  }

  // Exclude niche skill-family headers (e.g. "Storm and Plant Spells:") unless matching tags
  if (/\b(?:storm\s+and\s+plant|plant\s+skills?|hazard|banner|offering|companion|shapeshift|bear|wolf|wyvern)\b/i.test(lower)) {
    return false;
  }

  // Weapon-specific lines: allow if ANY mentioned weapon matches equipped/skill weapons.
  let mentionedWeapon = false;
  let matchedWeapon = false;
  for (let i = 0; i < WEAPON_TAG_CHECKS.length; i++) {
    if (WEAPON_TAG_CHECKS[i][0].test(lower)) {
      mentionedWeapon = true;
      if (p.weapons.has(WEAPON_TAG_CHECKS[i][1])) matchedWeapon = true;
    }
  }
  if (mentionedWeapon && !matchedWeapon) return false;

  if (/\bunarmed\b/i.test(lower) && !p.isUnarmed) return false;
  if (/\bwhile\s+holding\s+a\s+shield\b|\bshield\s+skills?\b/i.test(lower) && !p.hasShield) return false;

  // Delivery / archetype checks
  if (/\bmelee\b/i.test(lower) && !p.isMelee) return false;
  if (/\bprojectile\b/i.test(lower) && !p.isProjectile) return false;
  if (/\barea\s+(?:damage|of\s+effect\s+damage)\b/i.test(lower) && !p.isArea) return false;
  if (/\b(?:trap|mine)\b/i.test(lower) && !p.isTrap) return false;
  if (/\bslams?\b/i.test(lower) && !p.isSlam) return false;
  if (/\bwarcry|warcries\b/i.test(lower) && !p.isWarcry) return false;
  if (/\bgrenades?\b/i.test(lower) && !p.isGrenade) return false;
  if (/\bchannell?(?:ed|ing)\b/i.test(lower) && !p.isChannelling) return false;
  if (/\b(?:damage\s+over\s+time|burning\s+damage|bleeding\s+damage|poison\s+damage|ignite\s+damage)\b/i.test(lower) && !p.isDot) return false;

  // Elemental / damage-type checks (ignore "as extra X" target element, check source/main damage type)
  const stripped = lower.replace(/as\s+extra\s+(?:fire|cold|lightning|chaos|physical|elemental)\s+damage/g, '');
  const mentionsFire = /\bfire\s+(?:damage|skills?|spells?|penetration)|penetrates?\s+\d+%\s+fire\b/.test(stripped);
  const mentionsCold = /\bcold\s+(?:damage|skills?|spells?|penetration)|penetrates?\s+\d+%\s+cold\b/.test(stripped);
  const mentionsLightning = /\blightning\s+(?:damage|skills?|spells?|penetration)|penetrates?\s+\d+%\s+lightning\b/.test(stripped);
  const mentionsChaos = /\bchaos\s+(?:damage|skills?|spells?|penetration)|penetrates?\s+\d+%\s+chaos\b/.test(stripped);
  const mentionsPhys = /\bphysical\s+(?:damage|skills?|spells?)/.test(stripped);
  const mentionsEle = /\belemental\s+(?:damage|skills?|penetration)|penetrates?\s+\d+%\s+elemental\b/.test(stripped);

  if (mentionsFire || mentionsCold || mentionsLightning || mentionsChaos || mentionsPhys || mentionsEle) {
    const ok =
      (mentionsFire && p.hasFire) ||
      (mentionsCold && p.hasCold) ||
      (mentionsLightning && p.hasLightning) ||
      (mentionsChaos && p.hasChaos) ||
      (mentionsPhys && p.hasPhysical) ||
      (mentionsEle && p.hasElemental);
    if (!ok) return false;
  }

  return true;
}

const LOG_SLOTS = [8, 25, 27, 29] as const;

export function createFastTreeMathModel(
  treeInput: Pob2TreeData,
  gemsData: Pob2GemsData,
  socketablesData: Pob2SocketablesData,
  baseState: Pob2BuildState,
  options: FastTreeMathModelOptions = {},
): FastTreeMathModel {
  const tree = resolveClassTree(treeInput, baseState.classId, baseState.ascendancyId);
  const ti = getTreeIdx(tree);
  if (!ti.allDone) {
    for (let i = 0; i < ti.n; i++) if (!ti.lines[i]) nodeLines(ti, i);
    ti.allDone = true;
  }

  const cap: { out: CoreSnap | null } = { out: null };
  const baseReport = executePob2Build(tree, gemsData, socketablesData, baseState, false, false, undefined, cap).report;
  const c = cap.out as CoreSnap;
  const N = ti.n;
  const cls = c.cls ?? tree.classes[0];
  const classStartId = cls?.startNodeId ?? '';
  const classStartIdx = ti.id2i.get(classStartId) ?? -1;

  const resolvedSetup = c.setup ?? baseState.skills.find((s) => s.id === baseState.activeSkillSetupId) ?? baseState.skills[0] ?? null;
  const resolvedSk = c.cAct?.sk ?? (resolvedSetup ? gemsData.activeSkills.find((a) => a.id === resolvedSetup.activeSkillId) ?? null : null);
  const resolvedCAct: CAct | null = c.cAct ?? (resolvedSk
    ? {
        sk: resolvedSk,
        min: resolvedSk.tags.includes('minion'),
        tot: resolvedSk.tags.includes('totem'),
        totTag: resolvedSk.tags.some((t) => t.toLowerCase() === 'totem'),
        wcTag: resolvedSk.tags.some((t) => t.toLowerCase() === 'warcry'),
      }
    : null);

  const isAtk = resolvedCAct?.sk.isAttack ?? false;
  const isMin = resolvedCAct?.min ?? false;
  const isTot = resolvedCAct?.tot ?? false;
  // In PoE 2 1.0 (where gemsData.calculation is present), real PoB2 counts passive tree crit chance.
  const skipC = Boolean(baseState.rule10ZeroTreeCrit && !gemsData.calculation);
  const cMask = encodeConditionsMask(c.cfg.conditions, true);
  const execCMask = c.cMask;
  const smMult = c.smMult;
  const useSkillFilter = options.skillTagFilter !== false;
  const includeRadius = options.includeJewelRadiusBonuses !== false;
  const profile = buildSkillDamageProfile(resolvedSk, resolvedCAct, c.gear, c.shield, c.unarmed);

  const walkableMain = new Uint8Array(N);
  const isTravelAttr = new Uint8Array(N);
  const isComplex = new Uint8Array(N);

  const socketedUnalloc = new Uint8Array(N);
  for (const sockId in baseState.socketedJewels) {
    if (!baseState.socketedJewels[sockId]) continue;
    const u = ti.id2i.get(sockId);
    if (u !== undefined && ti.aSeen[u] !== c.aEp) socketedUnalloc[u] = 1;
  }

  const nodeVec = new Float64Array(N * STRIDE);
  const tmpBuf = new Float64Array(STRIDE);

  for (let u = 0; u < N; u++) {
    const nd = ti.nodes[u];
    const kc = ti.kind[u];
    const isA = ti.asc[u];
    const okVar = isPassiveNodeAvailableForVariants(tree, baseState, ti.i2id[u]);
    walkableMain[u] = !nd.isOnlyImage && okVar && isA === 0 && kc < 5 && (kc !== 0 || u === classStartIdx) ? 1 : 0;
    isTravelAttr[u] = nd.stats.includes('+5 to any Attribute') ? 1 : 0;
    if (ti.dTier[u] === 3 || socketedUnalloc[u] === 1) isComplex[u] = 1;

    if (isA !== 0 || kc === 0 || kc >= 5) continue;

    initBuf(tmpBuf, 0);
    if (u !== c.anointIdx) {
      const lines = nodeLines(ti, u);
      const scale = kc === 1 && isA === 0 && smMult !== 1 ? smMult : 1;
      const headerCtx = nd.stats.filter((s) => s.trim().endsWith(':')).join(' ');
      MULT_PAIR[0] = MULT_PAIR[1] = 1;
      for (let j = 0; j < lines.length; j++) {
        const cl = lines[j];
        if (cMask !== null && !isConditionMaskActive(cl.cond, cMask[0], cMask[1])) continue;
        if (useSkillFilter && cl.pEnd < cl.ops.length) {
          // Route "X% increased Critical Spell/Attack/... Damage Bonus" to critMulti (slot 31) rather than generic incDmg (slot 24)
          // without altering the frozen legacy compileStatLine parser.
          const critBonusMatch = cl.raw.match(/\+?(-?\d+)%\s+(?:to|increased)\s+critical\s+(spell|attack|melee|projectile|bow|quarterstaff)\s+damage\s+bonus/i);
          if (critBonusMatch) {
            if (isOffenseLineCompatible(cl.raw, profile, headerCtx)) {
              const kindTag = critBonusMatch[2].toLowerCase();
              const okKind =
                (kindTag === 'spell' && !isAtk) ||
                (kindTag === 'attack' && isAtk) ||
                (kindTag === 'melee' && profile.isMelee) ||
                (kindTag === 'projectile' && profile.isProjectile) ||
                profile.weapons.has(kindTag);
              if (okKind) tmpBuf[31] += safeModNum(critBonusMatch[1], 10_000) * scale;
            }
            continue;
          }
          if (!isOffenseLineCompatible(cl.raw, profile, headerCtx)) {
            // Still apply defensive ops (0..pEnd) even if offense ops on the same line are off-archetype.
            if (cl.pEnd > 0) {
              const ops = cl.ops;
              for (let k = 0; k < cl.pEnd; k += 2) {
                const op = ops[k], v = ops[k + 1];
                if (op === 50) MULT_PAIR[0] = clampMult(MULT_PAIR[0] * v);
                else tmpBuf[op] += v * scale;
              }
            }
            continue;
          }
        }
        applyLineToBuf(cl, tmpBuf, 0, scale, skipC, isAtk, isMin, isTot, MULT_PAIR);
      }
      if (MULT_PAIR[0] !== 1) tmpBuf[8] = clampMult(tmpBuf[8] * (1 + (MULT_PAIR[0] - 1) * scale));
      if (MULT_PAIR[1] !== 1) tmpBuf[25] = clampMult(tmpBuf[25] * (1 + (MULT_PAIR[1] - 1) * scale));

      if (ti.dTier[u] === 1 || ti.dTier[u] === 2) {
        for (let j = 0; j < lines.length; j++) {
          const dOps = lines[j].dOps;
          if (!dOps || (cMask !== null && !isConditionMaskActive(lines[j].cond, cMask[0], cMask[1]))) continue;
          for (let k = 0; k < dOps.length; ) {
            switch (dOps[k++]) {
              case 25: { const v = dOps[k++], skN = dOps[k++]; if (!(cMask === null && skN)) tmpBuf[37] += v; break; }
              case 26: tmpBuf[38] += dOps[k++]; break;
              case 23: { const v = dOps[k++], skN = dOps[k++]; if (!(cMask === null && skN)) tmpBuf[39] += v; break; }
              case 24: k += 3; break;
              case 9: break;
              case 28: applySlotRule(true, dOps[k++], dOps[k++], dOps[k++], 0, 0, c.gear, tmpBuf, 0); break;
              case 29: applySlotRule(false, dOps[k++], dOps[k++], dOps[k++], dOps[k++], dOps[k++], c.gear, tmpBuf, 0); break;
            }
          }
        }
      }
    }

    if (includeRadius && (kc === 1 || kc === 2) && c.radJewels) {
      const ux = ti.x[u], uy = ti.y[u];
      for (let j = 0; j < c.radJewels.length; j++) {
        const rj = c.radJewels[j];
        if (u === rj.si) continue;
        const dx = ux - rj.sx, dy = uy - rj.sy;
        if (dx * dx + dy * dy <= rj.r2) {
          const bl = kc === 1 ? rj.pS : rj.pN;
          if (bl && (!useSkillFilter || bl.pEnd === bl.ops.length || isOffenseLineCompatible(bl.raw, profile))) {
            applyLineToBuf(bl, tmpBuf, 0, 1, false, isAtk, isMin, isTot);
          }
        }
      }
    }

    const baseOff = u * STRIDE;
    for (let s = 0; s < STRIDE; s++) {
      if (s === 8 || s === 25 || s === 27 || s === 29) {
        nodeVec[baseOff + s] = tmpBuf[s] === 1 ? 0 : Math.log(clampMult(tmpBuf[s]));
      } else {
        nodeVec[baseOff + s] = tmpBuf[s];
      }
    }
  }

  // Identify shared main-tree editable nodes (excluding classStartIdx, ascendancy, and weapon-set-only nodes)
  const baseAttrChoices = new Int8Array(N).fill(-1);
  if (baseState.attributeNodeChoices) {
    for (const nid in baseState.attributeNodeChoices) {
      const u = ti.id2i.get(nid);
      if (u === undefined) continue;
      const ch = baseState.attributeNodeChoices[nid];
      baseAttrChoices[u] = ch === 'str' ? 0 : ch === 'dex' ? 1 : ch === 'int' ? 2 : -1;
    }
  }

  const editableList: number[] = [];
  const seenEditable = new Uint8Array(N);
  for (let i = 0; i < baseState.allocatedNodeIds.length; i++) {
    const u = ti.id2i.get(baseState.allocatedNodeIds[i]);
    if (u === undefined || seenEditable[u] || u === classStartIdx) continue;
    if (ti.asc[u] !== 0 || ti.kind[u] === 0 || ti.kind[u] >= 5) continue;
    seenEditable[u] = 1;
    editableList.push(u);
  }
  const baseEditableMainIndices = Int32Array.from(editableList);

  const addNodeToLogBuf = (logBuf: Float64Array, u: number, attrChoice: number, sign: 1 | -1): void => {
    const off = u * STRIDE;
    for (let s = 0; s < STRIDE; s++) {
      const v = nodeVec[off + s];
      if (v !== 0) logBuf[s] += v * sign;
    }
    if (isTravelAttr[u] === 1 && attrChoice >= 0 && attrChoice <= 2) {
      logBuf[attrChoice] += 5 * smMult * sign;
    }
  };

  // Subtract each initially allocated main node's EXACT unfiltered executePob2Build contribution from c.buf
  // so baseEmptyMainLogBuf never retains phantom off-archetype stats from removed nodes.
  const execIsAtk = c.cAct?.sk.isAttack ?? false;
  const execIsMin = c.cAct?.min ?? false;
  const execIsTot = c.cAct?.tot ?? false;
  const execSkipC = baseState.rule10ZeroTreeCrit;
  const baseEmptyMainLogBuf = new Float64Array(STRIDE);
  for (let s = 0; s < STRIDE; s++) {
    if (s === 8 || s === 25 || s === 27 || s === 29) {
      baseEmptyMainLogBuf[s] = Math.log(clampMult(c.buf[s]));
    } else {
      baseEmptyMainLogBuf[s] = c.buf[s];
    }
  }
  const attrStatLines = [
    compileStatLine('+5 to Strength'),
    compileStatLine('+5 to Dexterity'),
    compileStatLine('+5 to Intelligence'),
  ] as const;
  for (let i = 0; i < baseEditableMainIndices.length; i++) {
    const u = baseEditableMainIndices[i];
    const kc = ti.kind[u];
    initBuf(tmpBuf, 0);
    if (u !== c.anointIdx) {
      const ch = isTravelAttr[u] === 1 ? baseAttrChoices[u] : -1;
      const lines = ch >= 0 && ch <= 2 ? [attrStatLines[ch]] : nodeLines(ti, u);
      const scale = kc === 1 && smMult !== 1 ? smMult : 1;
      if (scale !== 1) {
        applyScaledNodeLines(lines, tmpBuf, 0, scale, execSkipC, execIsAtk, execIsMin, execIsTot, execCMask);
      } else {
        for (let j = 0; j < lines.length; j++) {
          if (execCMask === null || isConditionMaskActive(lines[j].cond, execCMask[0], execCMask[1])) {
            applyLineToBuf(lines[j], tmpBuf, 0, 1, execSkipC, execIsAtk, execIsMin, execIsTot);
          }
        }
      }
      if (ti.dTier[u] === 1 || ti.dTier[u] === 2) {
        for (let j = 0; j < lines.length; j++) {
          const dOps = lines[j].dOps;
          if (!dOps || (execCMask !== null && !isConditionMaskActive(lines[j].cond, execCMask[0], execCMask[1]))) continue;
          for (let k = 0; k < dOps.length; ) {
            switch (dOps[k++]) {
              case 25: { const v = dOps[k++], skN = dOps[k++]; if (!(execCMask === null && skN)) tmpBuf[37] += v; break; }
              case 26: tmpBuf[38] += dOps[k++]; break;
              case 23: { const v = dOps[k++], skN = dOps[k++]; if (!(execCMask === null && skN)) tmpBuf[39] += v; break; }
              case 24: k += 3; break;
              case 9: break;
              case 28: applySlotRule(true, dOps[k++], dOps[k++], dOps[k++], 0, 0, c.gear, tmpBuf, 0); break;
              case 29: applySlotRule(false, dOps[k++], dOps[k++], dOps[k++], dOps[k++], dOps[k++], c.gear, tmpBuf, 0); break;
            }
          }
        }
      }
    }
    if ((kc === 1 || kc === 2) && c.radJewels) {
      const ux = ti.x[u], uy = ti.y[u];
      for (let j = 0; j < c.radJewels.length; j++) {
        const rj = c.radJewels[j];
        if (u === rj.si) continue;
        const dx = ux - rj.sx, dy = uy - rj.sy;
        if (dx * dx + dy * dy <= rj.r2) {
          const bl = kc === 1 ? rj.pS : rj.pN;
          if (bl) applyLineToBuf(bl, tmpBuf, 0, 1, false, execIsAtk, execIsMin, execIsTot);
        }
      }
    }
    for (let s = 0; s < STRIDE; s++) {
      if (s === 8 || s === 25 || s === 27 || s === 29) {
        if (tmpBuf[s] !== 1) baseEmptyMainLogBuf[s] -= Math.log(clampMult(tmpBuf[s]));
      } else if (tmpBuf[s] !== 0) {
        baseEmptyMainLogBuf[s] -= tmpBuf[s];
      }
    }
  }

  // Reconstruct baseFullLogBuf from clean baseEmptyMainLogBuf + filtered nodeVec so add/remove is strictly lossless.
  const baseFullLogBuf = baseEmptyMainLogBuf.slice();
  for (let i = 0; i < baseEditableMainIndices.length; i++) {
    const u = baseEditableMainIndices[i];
    addNodeToLogBuf(baseFullLogBuf, u, baseAttrChoices[u], 1);
  }
  const baseFullLinearBuf = new Float64Array(STRIDE);
  for (let s = 0; s < STRIDE; s++) baseFullLinearBuf[s] = baseFullLogBuf[s];
  for (let k = 0; k < LOG_SLOTS.length; k++) {
    const slot = LOG_SLOTS[k];
    baseFullLinearBuf[slot] = clampMult(Math.exp(baseFullLogBuf[slot]));
  }

  const hasSk = Boolean(resolvedCAct && resolvedSetup);
  const baseSB = new Float64Array(7);
  const tmpSB = new Float64Array(7);
  if (resolvedCAct && resolvedSetup) {
    calcSkillBaseInto(baseSB, resolvedCAct.sk, resolvedSetup, baseFullLinearBuf[36], baseFullLinearBuf[34], baseFullLinearBuf[35], c.gear.weapon, c.unarmed, c.cfg.enemyDamageTakenIncPct);
  }
  const syntheticOffenseMode = hasSk && (baseSB[2] <= 0 || Boolean(gemsData.calculation));
  if (syntheticOffenseMode && resolvedCAct && resolvedSetup) {
    const sk = resolvedCAct.sk;
    if (baseSB[2] <= 0) baseSB[2] = 100;
    if (baseSB[3] <= 0.05) baseSB[3] = 1 / Math.max(0.25, sk.castTime || 0.8);
    if (baseSB[4] <= 0) baseSB[4] = sk.baseCrit > 0 ? sk.baseCrit : (sk.isAttack ? 5 : 7);
    if (baseSB[6] <= 0) baseSB[6] = 1 + Math.max(-90, c.cfg.enemyDamageTakenIncPct) / 100;
  }

  const bLvl = baseFullLinearBuf[36], bMin = baseFullLinearBuf[34], bMax = baseFullLinearBuf[35];
  const sv = c.supV;
  const evalBufScratch = new Float64Array(STRIDE);

  // Derive intrinsic base crit constants ONCE (accounting for flat crit buf[30]!), or reuse overridden baseline constants.
  const intrinsicCritBasePct =
    options.overrideCritBasePct !== undefined && options.overrideCritBasePct !== null && Number.isFinite(options.overrideCritBasePct)
      ? Math.max(0, options.overrideCritBasePct)
      : options.calibratedCritChancePct && options.calibratedCritChancePct > 0 && syntheticOffenseMode
        ? Math.max(
            0,
            (options.calibratedCritChancePct / Math.max(0.1, clampMult(baseFullLinearBuf[29] * sv[5], 0.1, 1000)) - baseFullLinearBuf[30]) /
              Math.max(0.2, 1 + (baseFullLinearBuf[28] + sv[4]) / 100),
          )
        : baseSB[4];
  const intrinsicCritMultiBasePct =
    options.overrideCritMultiBasePct !== undefined && options.overrideCritMultiBasePct !== null && Number.isFinite(options.overrideCritMultiBasePct)
      ? options.overrideCritMultiBasePct
      : options.calibratedCritMultiPct && options.calibratedCritMultiPct >= 100 && syntheticOffenseMode
        ? options.calibratedCritMultiPct - (baseFullLinearBuf[31] + sv[6])
        : 200;

  const evalRawOffense = (buf: Float64Array, incD: number): number => {
    if (!hasSk || !resolvedCAct || !resolvedSetup) return 0;
    const lv = buf[36], mn = buf[34], mx = buf[35];
    let rAvg = baseSB[2];
    if (!syntheticOffenseMode && (lv !== bLvl || mn !== bMin || mx !== bMax)) {
      calcSkillBaseInto(tmpSB, resolvedCAct.sk, resolvedSetup, lv, mn, mx, c.gear.weapon, c.unarmed, c.cfg.enemyDamageTakenIncPct);
      rAvg = tmpSB[2];
    } else if (syntheticOffenseMode) {
      const lvlDelta = lv - bLvl;
      const lvlFactor = lvlDelta === 0 ? 1 : Math.pow(isAtk ? 1.04 : 1.11, Math.max(-10, Math.min(20, lvlDelta)));
      const flatDelta = ((mn + mx) - (bMin + bMax)) * 0.5;
      const flatFactor = flatDelta === 0 ? 1 : Math.max(0.2, 1 + flatDelta / Math.max(40, baseSB[2]));
      rAvg = baseSB[2] * lvlFactor * flatFactor;
    }
    // PoE 2 1.0 penetration cannot reduce enemy resistance below 0% (unlike PoE 1).
    const penFloor = gemsData.calculation ? 0 : -50;
    const effRes = Math.max(penFloor, Math.min(75, safeFinite(baseState.enemyResPct) - safeFinite(buf[32] + sv[7])));
    const resM = Math.max(0.25, 1 - effRes / 100);
    const cCh = c.sNoCrit ? 0 : Math.min(100, Math.max(0, safeFinite((intrinsicCritBasePct * Math.max(0, 1 + (buf[28] + sv[4]) / 100) + buf[30]) * clampMult(buf[29] * sv[5], 0, 1000))));
    const cAvg = 1 + (cCh / 100) * (Math.max(100, safeFinite(intrinsicCritMultiBasePct + buf[31] + sv[6], 200)) / 100 - 1);
    const aps = Math.max(0.2, safeFinite(baseSB[3] * Math.max(0.1, 1 + (buf[26] + sv[3]) / 100) * clampMult(buf[27] * sv[2], 0.1, 1000), 0.2));
    const hit = Math.max(0, safeFinite(
      Math.max(0, safeFinite(rAvg)) *
      (1 + Math.max(0, safeFinite(incD + sv[1] + baseSB[1])) / 100) *
      clampMult(buf[25] * sv[0]) *
      (1 + Math.max(0, safeFinite(buf[33] + sv[8])) / 100) *
      resM * cAvg * baseSB[6],
    ));
    return Math.max(0, safeFinite(hit * aps));
  };

  // Calibrate scaling factor if PoB2 live DPS was provided
  finalizeDerived(baseFullLinearBuf, 0, c.d, isAtk, c.dmgStr, c.dmgLow);
  const rawBaseOffense = evalRawOffense(baseFullLinearBuf, FIN_OUT[3]);
  const calibratedBaseDps = options.calibratedBaseDps && Number.isFinite(options.calibratedBaseDps) && options.calibratedBaseDps > 0
    ? options.calibratedBaseDps
    : null;
  const dpsScale = calibratedBaseDps && rawBaseOffense > 0 ? calibratedBaseDps / rawBaseOffense : 1;
  const calibratedToPob2 = Boolean(calibratedBaseDps && rawBaseOffense > 0);

  const evaluateLogBuf = (logBuf: Float64Array, out: FastTreeEvalMetrics): void => {
    for (let s = 0; s < STRIDE; s++) evalBufScratch[s] = logBuf[s];
    for (let k = 0; k < LOG_SLOTS.length; k++) {
      const slot = LOG_SLOTS[k];
      evalBufScratch[slot] = clampMult(Math.exp(logBuf[slot]));
    }
    finalizeDerived(evalBufScratch, 0, c.d, isAtk, c.dmgStr, c.dmgLow);
    const rawOff = evalRawOffense(evalBufScratch, FIN_OUT[3]);
    const scaledOff = rawOff * dpsScale;
    evalDefense(evalBufScratch, 0, FIN_OUT[0], FIN_OUT[1], FIN_OUT[2], c.d, c.shield, c.cfg.enemyHitDamage);

    const maxEle = DEF_OUT[9];
    const fireShare = c.d[11] > 0 ? evalBufScratch[18] * (c.d[11] / 100) : 0;
    const fireRes = Math.round(Math.min(maxEle, Math.max(-200, evalBufScratch[47] + evalBufScratch[18])));
    const coldRes = Math.round(Math.min(maxEle, Math.max(-200, evalBufScratch[47] + evalBufScratch[45] + fireShare)));
    const lightRes = Math.round(Math.min(maxEle, Math.max(-200, evalBufScratch[47] + evalBufScratch[46] + fireShare)));
    const physMax = DEF_OUT[14];
    const eleMax = DEF_OUT[16];
    const chaosMax = DEF_OUT[25];

    out.offenseScore = scaledOff;
    out.effectiveDps = Math.round(scaledOff);
    out.overallEhp = DEF_OUT[24];
    out.totalLife = DEF_OUT[0];
    out.totalEs = DEF_OUT[1];
    out.totalArmour = DEF_OUT[3];
    out.totalEvasion = DEF_OUT[4];
    out.physMaxHit = physMax;
    out.eleMaxHit = eleMax;
    out.chaosMaxHit = chaosMax;
    out.minMaxHit = Math.min(physMax, eleMax, chaosMax);
    out.eleResPct = DEF_OUT[10];
    out.fireResPct = fireRes;
    out.coldResPct = coldRes;
    out.lightningResPct = lightRes;
    out.maxEleResPct = maxEle;
    out.chaosResPct = DEF_OUT[11];
    out.str = Math.round(FIN_OUT[4]);
    out.dex = Math.round(FIN_OUT[5]);
    out.int = Math.round(FIN_OUT[6]);
    out.totalSpirit = Math.max(0, Math.round(safeFinite(Math.max(0, evalBufScratch[22]) * Math.max(0, 1 + evalBufScratch[23] / 100))));
    out.moveSpeedPct = Math.round(safeFinite(evalBufScratch[44]));
  };

  const baseMetrics = createEmptyFastTreeMetrics();
  evaluateLogBuf(baseFullLogBuf, baseMetrics);

  const computeStatSensitivities = (): BuildStatSensitivity[] => {
    const probes: ReadonlyArray<{ id: string; labelKo: string; unitLabelKo: string; apply: (b: Float64Array) => void }> = [
      { id: 'inc_dmg', labelKo: '피해 증가', unitLabelKo: '+10%', apply: (b) => { b[24] += 10; } },
      { id: 'inc_spd', labelKo: isAtk ? '공격 속도' : '시전 속도', unitLabelKo: '+10%', apply: (b) => { b[26] += 10; } },
      { id: 'crit_ch', labelKo: '치명타 확률 증가', unitLabelKo: '+25%', apply: (b) => { b[28] += 25; } },
      { id: 'crit_mul', labelKo: '치명타 피해 보너스', unitLabelKo: '+15%', apply: (b) => { b[31] += 15; } },
      { id: 'pen', labelKo: '원소/저항 관통', unitLabelKo: '+10%', apply: (b) => { b[32] += 10; } },
      { id: 'skill_lvl', labelKo: '주력 스킬 레벨', unitLabelKo: '+1', apply: (b) => { b[36] += 1; } },
      { id: 'flat_life', labelKo: '최대 생명력', unitLabelKo: '+50', apply: (b) => { b[6] += 50; } },
      { id: 'inc_life', labelKo: '생명력 증가', unitLabelKo: '+10%', apply: (b) => { b[7] += 10; } },
      { id: 'flat_es', labelKo: '최대 에너지 보호막', unitLabelKo: '+50', apply: (b) => { b[9] += 50; } },
      { id: 'inc_es', labelKo: '에너지 보호막 증가', unitLabelKo: '+15%', apply: (b) => { b[10] += 15; } },
      { id: 'ele_res', labelKo: '모든 원소 저항', unitLabelKo: '+10%', apply: (b) => { b[17] += 10; b[47] += 10; } },
      { id: 'arm_eva', labelKo: baseMetrics.totalArmour >= baseMetrics.totalEvasion ? '방어도 증가' : '회피 증가', unitLabelKo: '+25%', apply: (b) => { if (baseMetrics.totalArmour >= baseMetrics.totalEvasion) b[12] += 25; else b[14] += 25; } },
    ];
    const probeBuf = new Float64Array(STRIDE);
    const probeMetrics = createEmptyFastTreeMetrics();
    const out: BuildStatSensitivity[] = [];
    for (let i = 0; i < probes.length; i++) {
      probeBuf.set(baseFullLogBuf);
      probes[i].apply(probeBuf);
      evaluateLogBuf(probeBuf, probeMetrics);
      const dpsGainPct = baseMetrics.offenseScore > 0
        ? Math.round(((probeMetrics.offenseScore - baseMetrics.offenseScore) / baseMetrics.offenseScore) * 1000) / 10
        : 0;
      const ehpGainPct = baseMetrics.overallEhp > 0
        ? Math.round(((probeMetrics.overallEhp - baseMetrics.overallEhp) / baseMetrics.overallEhp) * 1000) / 10
        : 0;
      out.push({
        id: probes[i].id,
        labelKo: probes[i].labelKo,
        unitLabelKo: probes[i].unitLabelKo,
        dpsGainPct,
        ehpGainPct,
        lifeDelta: probeMetrics.totalLife - baseMetrics.totalLife,
        esDelta: probeMetrics.totalEs - baseMetrics.totalEs,
      });
    }
    return out;
  };

  return {
    N,
    stride: STRIDE,
    id2i: ti.id2i,
    i2id: ti.i2id,
    nodes: ti.nodes,
    kind: ti.kind,
    asc: ti.asc,
    x: ti.x,
    y: ti.y,
    aOff: ti.aOff,
    aTgt: ti.aTgt,
    classStartIdx,
    classStartId,
    walkableMain,
    isTravelAttr,
    isComplex,
    nodeVec,
    baseEmptyMainLogBuf,
    baseFullLogBuf,
    baseEditableMainIndices,
    baseAttrChoices,
    smMult,
    reqStr: baseReport.reqStr,
    reqDex: baseReport.reqDex,
    reqInt: baseReport.reqInt,
    baseReport,
    baseMetrics,
    calibratedToPob2,
    intrinsicCritBasePct,
    intrinsicCritMultiBasePct,
    hasActiveSkill: hasSk,
    skillNameKo: resolvedCAct?.sk.nameKo ?? baseState.skills[0]?.nameKo ?? '주력 스킬 없음',
    isAttackSkill: isAtk,
    addNodeToLogBuf,
    evaluateLogBuf,
    computeStatSensitivities,
  };
}
