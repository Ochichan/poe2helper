import { SLOT_TO_TRADE_CATEGORY } from './buildTradeEngine';
import { itemCopyForParsing } from './itemCopyText';
import { parsePoe2ItemText } from './itemParser';
import type { Trade2SearchQuery } from '../services/trade2Client';
import {
  loadTradeStatDictionary,
  tradeStatTemplateMatches,
  type TradeStatDictionaryEntry,
} from '../services/tradeStatDictionary';
import type { GearSlotId } from '../types/pob2';
import type { ItemCategory } from '../types/poe2';

export type TradeModKind = 'implicit' | 'explicit' | 'fractured' | 'rune' | 'enchant' | 'desecrated';
export type RollMarginPreset = 70 | 75 | 80 | 85 | 90 | 100;
export type CorruptedFilterOption = 'any' | 'yes' | 'no';
export type TradeDraftSpecialtyKind =
  | 'equipment'
  | 'waystone'
  | 'tablet'
  | 'jewel'
  | 'gem'
  | 'currency'
  | 'fragment'
  | 'flask'
  | 'charm';

export interface TradeQueryModFilter {
  id: string;
  statId: string | null;
  text: string;
  templateText: string | null;
  rawValue: number | null;
  minValue: number | null;
  maxValue?: number | null;
  enabled: boolean;
  modKind: TradeModKind;
  matched: boolean;
}

export type ModFilterPresetMode = 'smart' | 'all' | 'none';
export type PropertyFilterKey =
  | 'evasion'
  | 'armour'
  | 'energyShield'
  | 'totalDps'
  | 'physDps'
  | 'eleDps'
  | 'ilvl'
  | 'sockets'
  | 'baseType';

export interface TradeQueryPseudoStat {
  id: string;
  statId: string;
  labelKo: string;
  rawValue: number;
  minValue: number;
  enabled: boolean;
  /** IDs of individual mods disabled when this pseudo filter was enabled, restored on disable. */
  replacedModIds?: string[];
}

export interface TradeEquipmentFilters {
  dpsRaw?: number;
  dpsMin?: number;
  dpsEnabled: boolean;
  pdpsRaw?: number;
  pdpsMin?: number;
  pdpsEnabled: boolean;
  edpsRaw?: number;
  edpsMin?: number;
  edpsEnabled: boolean;
  arRaw?: number;
  arMin?: number;
  arEnabled: boolean;
  evRaw?: number;
  evMin?: number;
  evEnabled: boolean;
  esRaw?: number;
  esMin?: number;
  esEnabled: boolean;
}

export interface TradeItemQueryDraft {
  itemName: string;
  baseType: string;
  itemClass: string;
  category: ItemCategory;
  tradeCategory: string;
  specialtyKind?: TradeDraftSpecialtyKind;
  waystoneTier?: number;
  gemLevel?: number;
  gemQuality?: number;
  gemSockets?: number;
  rarity: 'Normal' | 'Magic' | 'Rare' | 'Unique' | 'Currency' | 'Unknown';
  ilvl: number;
  ilvlMin: number;
  itemCorrupted: boolean;
  corrupted: CorruptedFilterOption;
  itemSockets: number;
  minSockets: number;
  securableOnly: boolean;
  rollMarginPct: number;
  matchByName: boolean;
  matchByBaseType: boolean;
  mods: TradeQueryModFilter[];
  pseudoTotals: TradeQueryPseudoStat[];
  equipmentFilters: TradeEquipmentFilters;
}

export interface RelaxQueryStep {
  id: string;
  labelKo: string;
  detailKo: string;
  apply: (draft: TradeItemQueryDraft) => TradeItemQueryDraft;
}

export interface WeightedSumTermInput {
  statId: string;
  weight: number;
  minValue?: number;
}

export interface WeightedSumQueryOptions {
  category?: string;
  securableOnly?: boolean;
  maxExaltPrice?: number;
  priceCurrency?: 'exalted' | 'divine';
  minWeightedSum?: number;
  ilvlMin?: number;
  corrupted?: CorruptedFilterOption;
  baseType?: string;
  /**
   * When true, builds an anonymous-API-safe `type: 'count'` stat group (top 5 stats)
   * because GGG's Trade2 API rejects `type: 'weight'` for unauthenticated requests (code 2).
   */
  anonymousSafe?: boolean;
}

const ITEM_CATEGORY_TO_TRADE_CATEGORY: Readonly<Record<ItemCategory, string>> = {
  bow: 'weapon.bow',
  crossbow: 'weapon.crossbow',
  claw: 'weapon.claw',
  axe: 'weapon.oneaxe',
  sword: 'weapon.onesword',
  flail: 'weapon.flail',
  talisman: 'weapon.talisman',
  trap: 'weapon.trap',
  spear: 'weapon.spear',
  quarterstaff: 'weapon.warstaff',
  wand: 'weapon.wand',
  mace: 'weapon.onemace',
  staff: 'weapon.staff',
  dagger: 'weapon.dagger',
  sceptre: 'weapon.sceptre',
  quiver: 'armour.quiver',
  body_armour: 'armour.chest',
  helmet: 'armour.helmet',
  gloves: 'armour.gloves',
  boots: 'armour.boots',
  belt: 'accessory.belt',
  shield: 'armour.shield',
  focus: 'armour.focus',
  ring: 'accessory.ring',
  amulet: 'accessory.amulet',
  unknown: 'weapon',
};

const EQUIPMENT_LOCAL_CATEGORIES = new Set<ItemCategory>([
  'bow',
  'crossbow',
  'claw',
  'axe',
  'sword',
  'flail',
  'talisman',
  'trap',
  'spear',
  'quarterstaff',
  'wand',
  'mace',
  'staff',
  'dagger',
  'sceptre',
  'body_armour',
  'helmet',
  'gloves',
  'boots',
  'shield',
  'focus',
]);

/** Built-in common stat fallback so offline unit tests and SSR work without network fetches. */
export const FALLBACK_TRADE_STAT_ENTRIES: readonly TradeStatDictionaryEntry[] = [
  { id: 'explicit.stat_3299347043', group: 'explicit', textKo: '생명력 최대치 #', textEn: '# to maximum Life' },
  { id: 'explicit.stat_1050105434', group: 'explicit', textKo: '마나 최대치 #', textEn: '# to maximum Mana' },
  { id: 'explicit.stat_4052037485', group: 'explicit', textKo: '에너지 보호막 최대치 #(특정)', textEn: '# to maximum Energy Shield (Local)' },
  { id: 'explicit.stat_2482852589', group: 'explicit', textKo: '에너지 보호막 최대치 #% 증가', textEn: '#% increased maximum Energy Shield' },
  { id: 'explicit.stat_3484657501', group: 'explicit', textKo: '방어도 #(특정)', textEn: '# to Armour (Local)' },
  { id: 'explicit.stat_1062208444', group: 'explicit', textKo: '방어도 #% 증가(특정)', textEn: '#% increased Armour (Local)' },
  { id: 'explicit.stat_53045048', group: 'explicit', textKo: '회피 #(특정)', textEn: '# to Evasion Rating (Local)' },
  { id: 'explicit.stat_124859000', group: 'explicit', textKo: '회피 #% 증가(특정)', textEn: '#% increased Evasion Rating (Local)' },
  { id: 'explicit.stat_2901986750', group: 'explicit', textKo: '모든 원소 저항 #%', textEn: '#% to all Elemental Resistances' },
  { id: 'explicit.stat_3372524247', group: 'explicit', textKo: '화염 저항 #%', textEn: '#% to Fire Resistance' },
  { id: 'explicit.stat_4220027924', group: 'explicit', textKo: '냉기 저항 #%', textEn: '#% to Cold Resistance' },
  { id: 'explicit.stat_1671376347', group: 'explicit', textKo: '번개 저항 #%', textEn: '#% to Lightning Resistance' },
  { id: 'explicit.stat_2923486259', group: 'explicit', textKo: '카오스 저항 #%', textEn: '#% to Chaos Resistance' },
  { id: 'explicit.stat_2250533757', group: 'explicit', textKo: '이동 속도 #% 증가', textEn: '#% increased Movement Speed' },
  { id: 'explicit.stat_2891184298', group: 'explicit', textKo: '시전 속도 #% 증가', textEn: '#% increased Cast Speed' },
  { id: 'explicit.stat_210067635', group: 'explicit', textKo: '공격 속도 #% 증가(특정)', textEn: '#% increased Attack Speed (Local)' },
  { id: 'explicit.stat_681332047', group: 'explicit', textKo: '공격 속도 #% 증가', textEn: '#% increased Attack Speed' },
  { id: 'explicit.stat_124131830', group: 'explicit', textKo: '모든 주문 스킬 레벨 #', textEn: '# to Level of all Spell Skills' },
  { id: 'explicit.stat_1202301673', group: 'explicit', textKo: '모든 투사체 스킬 레벨 #', textEn: '# to Level of all Projectile Skills' },
  { id: 'explicit.stat_9187492', group: 'explicit', textKo: '모든 근접 스킬 레벨 #', textEn: '# to Level of all Melee Skills' },
  { id: 'explicit.stat_2162097452', group: 'explicit', textKo: '모든 소환수 스킬 레벨 #', textEn: '# to Level of all Minion Skills' },
  { id: 'explicit.stat_3035140377', group: 'explicit', textKo: '모든 공격 스킬 레벨 #', textEn: '# to Level of all Attack Skills' },
  { id: 'explicit.stat_2974417149', group: 'explicit', textKo: '주문 피해 #% 증가', textEn: '#% increased Spell Damage' },
  { id: 'explicit.stat_1509134228', group: 'explicit', textKo: '물리 피해 #% 증가', textEn: '#% increased Physical Damage' },
  { id: 'explicit.stat_1940865751', group: 'explicit', textKo: '물리 피해 #~# 추가', textEn: 'Adds # to # Physical Damage' },
  { id: 'explicit.stat_709508406', group: 'explicit', textKo: '화염 피해 #~# 추가', textEn: 'Adds # to # Fire Damage' },
  { id: 'explicit.stat_1037193709', group: 'explicit', textKo: '냉기 피해 #~# 추가', textEn: 'Adds # to # Cold Damage' },
  { id: 'explicit.stat_3336890334', group: 'explicit', textKo: '번개 피해 #~# 추가', textEn: 'Adds # to # Lightning Damage' },
  { id: 'explicit.stat_1573130764', group: 'explicit', textKo: '공격 시 화염 피해 #~# 추가', textEn: 'Adds # to # Fire damage to Attacks' },
  { id: 'explicit.stat_4067062424', group: 'explicit', textKo: '공격 시 냉기 피해 #~# 추가', textEn: 'Adds # to # Cold damage to Attacks' },
  { id: 'explicit.stat_1754445556', group: 'explicit', textKo: '공격 시 번개 피해 #~# 추가', textEn: 'Adds # to # Lightning damage to Attacks' },
  { id: 'explicit.stat_387439868', group: 'explicit', textKo: '공격 스킬의 원소 피해 #% 증가', textEn: '#% increased Elemental Damage with Attacks' },
  { id: 'explicit.stat_587431675', group: 'explicit', textKo: '치명타 확률 #% 증가', textEn: '#% increased Critical Hit Chance' },
  { id: 'explicit.stat_3556824919', group: 'explicit', textKo: '치명타 피해 보너스 #% 증가', textEn: '#% increased Critical Damage Bonus' },
  { id: 'explicit.stat_3981240776', group: 'explicit', textKo: '정신력 #', textEn: '# to Spirit' },
  { id: 'explicit.stat_1379411836', group: 'explicit', textKo: '모든 능력치 #', textEn: '# to all Attributes' },
  { id: 'explicit.stat_4080418644', group: 'explicit', textKo: '힘 #', textEn: '# to Strength' },
  { id: 'explicit.stat_3261801346', group: 'explicit', textKo: '민첩 #', textEn: '# to Dexterity' },
  { id: 'explicit.stat_328541901', group: 'explicit', textKo: '지능 #', textEn: '# to Intelligence' },
  { id: 'explicit.stat_3325883026', group: 'explicit', textKo: '1초마다 생명력 # 재생', textEn: 'Regenerate # Life per second' },
  { id: 'explicit.stat_3033371881', group: 'explicit', textKo: '회피의 #%와 동일한 튕겨내기 평점 획득', textEn: 'Gain Deflection Rating equal to #% of Evasion Rating' },
  { id: 'explicit.stat_3917489142', group: 'explicit', textKo: '발견하는 아이템 희귀도 #% 증가', textEn: '#% increased Rarity of Items found' },
  { id: 'implicit.stat_2250533757', group: 'implicit', textKo: '이동 속도 #% 증가', textEn: '#% increased Movement Speed' },
];

let cachedStatEntries: readonly TradeStatDictionaryEntry[] | null = null;

export function setTradeQueryStatDictionaryForTests(entries: readonly TradeStatDictionaryEntry[] | null): void {
  cachedStatEntries = entries;
}

export async function ensureTradeQueryStatDictionary(): Promise<readonly TradeStatDictionaryEntry[]> {
  if (cachedStatEntries) return cachedStatEntries;
  try {
    const dict = await loadTradeStatDictionary();
    cachedStatEntries = dict.entries;
    return cachedStatEntries;
  } catch {
    return FALLBACK_TRADE_STAT_ENTRIES;
  }
}

export function applyRollMargin(rawValue: number | null, marginPct: number): number | null {
  if (rawValue === null || !Number.isFinite(rawValue)) return null;
  if (marginPct >= 100) return rawValue;
  const factor = Math.max(0.1, Math.min(1, marginPct / 100));
  const scaled = rawValue * factor;
  // For small integer rolls like +2 skills, preserve at least 1 if rawValue >= 1
  if (Number.isInteger(rawValue) && rawValue > 0) {
    return Math.max(1, Math.floor(scaled));
  }
  return Math.round(scaled * 10) / 10;
}

function stripScopeTag(template: string): string {
  return template.replace(/\s*\((?:Local|Global|특정|전체)\)\s*$/i, '').trim();
}

function isLocalTemplate(template: string): boolean {
  return /\((?:Local|특정)\)\s*$/i.test(template);
}

function detectModKindFromRaw(rawLine: string): TradeModKind {
  if (/\(fractured\)|\(분열\)/i.test(rawLine)) return 'fractured';
  if (/\(desecrated\)|\(훼손\)/i.test(rawLine)) return 'desecrated';
  if (/\(enchant\)|\(인챈트\)/i.test(rawLine)) return 'enchant';
  if (/\(rune\)|\(룬\)/i.test(rawLine)) return 'rune';
  if (/\(implicit\)|\(고정\)/i.test(rawLine)) return 'implicit';
  return 'explicit';
}

function cleanModLine(rawLine: string): string {
  return rawLine
    .replace(/\s*\((?:implicit|fractured|rune|crafted|enchant|desecrated|고정|분열|룬|인챈트|훼손)\)/gi, '')
    .trim();
}

function extractModLinesWithRawTags(rawText: string): Array<{ rawLine: string; cleanText: string; modKind: TradeModKind }> {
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
    if (/^(?:Corrupted|타락함|Mirrored|복제됨|Unidentified|미확인)$/i.test(joined)) continue;
    const isMeta = sec.some((line) =>
      /^(?:Item Level|아이템 레벨|Quality|퀄리티|Sockets|홈|Requirements|요구사항|요구 레벨|Level|레벨|Str|Dex|Int|힘|민첩|지능|Armour|Evasion Rating|Evasion|Energy Shield|Runic Ward|Ward|Spirit|Block chance|Chance to Block|방어도|회피|에너지 보호막|룬 수호|정신력|막기 확률|Physical Damage|Elemental Damage|Chaos Damage|Critical Hit Chance|Attacks per Second|Reload Time|Weapon Range|물리 피해|원소 피해|카오스 피해|치명타 명중 확률|초당 공격 횟수|재장전 시간|무기 사거리)\s*:/i.test(
        line,
      ),
    );
    if (isMeta) {
      modStartIndex = i + 1;
    }
  }

  const out: Array<{ rawLine: string; cleanText: string; modKind: TradeModKind }> = [];
  for (const sec of sections.slice(modStartIndex)) {
    const joined = sec.join(' ').trim();
    if (/^(?:Corrupted|타락함|Mirrored|복제됨|Unidentified|미확인|Note:|메모:)/i.test(joined)) continue;
    for (const rawLine of sec) {
      if (/^(?:Implicits|고정 속성)\s*:/i.test(rawLine)) continue;
      const cleanText = cleanModLine(rawLine);
      if (!cleanText || /^Rune:\s/i.test(cleanText)) continue;
      out.push({
        rawLine,
        cleanText,
        modKind: detectModKindFromRaw(rawLine),
      });
    }
  }
  return out;
}

function extractPrimaryValue(cleanText: string): number | null {
  const normalized = cleanText.replace(/\b1\s*초마다/g, '초마다');
  const nums = (normalized.match(/[+-]?\d+(?:\.\d+)?/g) ?? [])
    .map((token) => Number(token))
    .filter((n) => Number.isFinite(n));
  if (nums.length === 0) return null;
  if (nums.length >= 2 && /Adds\s+\d+|피해\s+\d+/.test(normalized)) {
    return Math.round(((nums[0] + nums[1]) / 2) * 10) / 10;
  }
  return nums[0];
}

function matchStatEntry(
  cleanText: string,
  modKind: TradeModKind,
  category: ItemCategory,
  entries: readonly TradeStatDictionaryEntry[],
): TradeStatDictionaryEntry | null {
  const preferLocal = EQUIPMENT_LOCAL_CATEGORIES.has(category);
  const hasKo = /[가-힣]/.test(cleanText);
  const candidates: Array<{ entry: TradeStatDictionaryEntry; score: number }> = [];

  for (const entry of entries) {
    if (entry.legacyOnly) continue;
    const rawTemplate = hasKo ? entry.textKo : entry.textEn;
    const strippedTemplate = stripScopeTag(rawTemplate);
    const exactMatch =
      tradeStatTemplateMatches(rawTemplate, cleanText) ||
      (strippedTemplate !== rawTemplate && tradeStatTemplateMatches(strippedTemplate, cleanText));
    if (!exactMatch) continue;

    let score = 0;
    if (entry.group === modKind) score += 20;
    else if (entry.group === 'explicit' && (modKind === 'fractured' || modKind === 'desecrated')) score += 10;
    else if (entry.group === 'explicit') score += 5;
    else if (entry.group === 'pseudo') score -= 5;

    const local = isLocalTemplate(rawTemplate);
    if (preferLocal && local) score += 8;
    if (!preferLocal && !local) score += 8;

    candidates.push({ entry, score });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
  return candidates[0].entry;
}

function extractEquipmentDefences(rawText: string): { ar?: number; ev?: number; es?: number; sockets?: number } {
  const arMatch = rawText.match(/^(?:Armour|방어도)\s*:\s*(\d+)/im);
  const evMatch = rawText.match(/^(?:Evasion(?: Rating)?|회피(?: 등급)?)\s*:\s*(\d+)/im);
  const esMatch = rawText.match(/^(?:Energy Shield|에너지 보호막)\s*:\s*(\d+)/im);
  const runeSocketMatch = rawText.match(/^(?:Rune Sockets|룬 소켓)\s*:\s*(\d+)/im);
  return {
    ...(arMatch ? { ar: Number(arMatch[1]) } : {}),
    ...(evMatch ? { ev: Number(evMatch[1]) } : {}),
    ...(esMatch ? { es: Number(esMatch[1]) } : {}),
    ...(runeSocketMatch ? { sockets: Number(runeSocketMatch[1]) } : {}),
  };
}

function computePseudoTotals(
  mods: readonly TradeQueryModFilter[],
  rollMarginPct: number,
): TradeQueryPseudoStat[] {
  let eleResTotal = 0;
  let lifeTotal = 0;
  let attrTotal = 0;

  for (const mod of mods) {
    if (mod.modKind === 'rune' || mod.modKind === 'enchant') continue;
    const val = mod.rawValue ?? 0;
    if (val <= 0) continue;
    const lower = mod.text.toLowerCase();

    if (/all elemental resistances|모든 원소 저항/.test(lower)) {
      eleResTotal += val * 3;
    } else if (
      /to (?:fire|cold|lightning)(?: and (?:fire|cold|lightning))? resistance|(?:화염|냉기|번개)(?:\s*및\s*(?:화염|냉기|번개))?\s*저항/.test(
        lower,
      ) &&
      !/maximum|최대치|minions|소환수/.test(lower)
    ) {
      const count =
        (/fire|화염/.test(lower) ? 1 : 0) +
        (/cold|냉기/.test(lower) ? 1 : 0) +
        (/lightning|번개/.test(lower) ? 1 : 0);
      eleResTotal += val * Math.max(1, count);
    }

    if (/to maximum life|생명력 최대치/.test(lower) && !/%/.test(lower) && !/minions|소환수/.test(lower)) {
      lifeTotal += val;
    }

    if (/to all attributes|모든 능력치/.test(lower)) {
      attrTotal += val * 3;
    } else if (/^(?:\+?\d+\s*to\s*(?:strength|dexterity|intelligence)|(?:힘|민첩|지능)\s*[+-]?\d+)/i.test(lower)) {
      attrTotal += val;
    }
  }

  const out: TradeQueryPseudoStat[] = [];
  if (eleResTotal > 0) {
    out.push({
      id: 'pseudo-ele-res',
      statId: 'pseudo.pseudo_total_elemental_resistance',
      labelKo: '총 원소 저항 (%)',
      rawValue: eleResTotal,
      minValue: applyRollMargin(eleResTotal, rollMarginPct) ?? eleResTotal,
      enabled: false,
    });
  }
  if (lifeTotal > 0) {
    out.push({
      id: 'pseudo-life',
      statId: 'pseudo.pseudo_total_life',
      labelKo: '총 최대 생명력',
      rawValue: lifeTotal,
      minValue: applyRollMargin(lifeTotal, rollMarginPct) ?? lifeTotal,
      enabled: false,
    });
  }
  if (attrTotal > 0) {
    out.push({
      id: 'pseudo-all-attr',
      statId: 'pseudo.pseudo_total_all_attributes',
      labelKo: '총 능력치',
      rawValue: attrTotal,
      minValue: applyRollMargin(attrTotal, rollMarginPct) ?? attrTotal,
      enabled: false,
    });
  }
  return out;
}

function isIndividualEleResMod(text: string): boolean {
  const lower = text.toLowerCase();
  if (/maximum|최대치|minions|소환수/.test(lower)) return false;
  return (
    /all elemental resistances|모든 원소 저항/.test(lower) ||
    /to (?:fire|cold|lightning)(?: and (?:fire|cold|lightning))? resistance|(?:화염|냉기|번개)(?:\s*및\s*(?:화염|냉기|번개))?\s*저항/.test(
      lower,
    )
  );
}

function isIndividualAttrMod(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    /to all attributes|모든 능력치/.test(lower) ||
    /^(?:\+?\d+\s*to\s*(?:strength|dexterity|intelligence)|(?:힘|민첩|지능)\s*[+-]?\d+)/i.test(lower)
  );
}

const ARMOUR_DEFENCE_CATEGORIES = new Set<ItemCategory>([
  'body_armour',
  'helmet',
  'gloves',
  'boots',
  'shield',
  'focus',
]);

const ATTACK_WEAPON_CATEGORIES = new Set<ItemCategory>([
  'bow',
  'crossbow',
  'claw',
  'axe',
  'sword',
  'flail',
  'talisman',
  'trap',
  'spear',
  'quarterstaff',
  'mace',
  'dagger',
]);

function isLocalDefenceMod(text: string): boolean {
  const lower = text.toLowerCase();
  if (/일반|global|방패로 얻는|from equipped shield|최대치|maximum/i.test(lower)) {
    return /에너지 보호막 최대치\s*\+?\d+|to maximum energy shield/i.test(lower) && !/%/.test(lower);
  }
  return /^(?:회피|방어도|에너지 보호막|evasion|armour|energy shield)\s*[+-]?\d+|^\+?\d+%?\s*(?:to|increased)\s*(?:evasion|armour|energy shield)/i.test(
    lower,
  );
}

function isLocalWeaponDamageMod(text: string): boolean {
  const lower = text.toLowerCase();
  if (/주문|spell|반지|목걸이|장갑|소환수|minion/i.test(lower)) return false;
  return /(?:물리|화염|냉기|번개|카오스)\s*피해\s*\d+|adds\s+\d+\s+to\s+\d+\s+(?:physical|fire|cold|lightning|chaos)\s+damage|물리 피해\s*\d+%\s*증가|increased physical damage/i.test(
    lower,
  );
}

function estimateModValueBonus(mod: TradeQueryModFilter): number {
  const v = Math.abs(mod.rawValue ?? 0);
  if (!Number.isFinite(v) || v <= 0) return 0;
  const lower = mod.text.toLowerCase();
  if (/스킬 레벨|level of.*skills/.test(lower)) return Math.min(24, v * 6);
  if (/이동 속도|movement speed/.test(lower)) return v >= 30 ? 16 : v >= 25 ? 8 : v >= 20 ? 2 : -4;
  if (/카오스 저항|chaos resistance/.test(lower)) return v >= 24 ? 14 : v >= 18 ? 8 : v >= 13 ? 2 : -4;
  if (/모든 원소 저항|all elemental resistances/.test(lower)) return v >= 14 ? 14 : v >= 10 ? 7 : 0;
  if (/(?:화염|냉기|번개)\s*저항|(?:fire|cold|lightning)\s*resistance/.test(lower)) {
    return v >= 38 ? 14 : v >= 30 ? 7 : v >= 22 ? 2 : -5;
  }
  if (/(?:생명력 최대치|최대 생명력|maximum life)/.test(lower) && !/%/.test(lower)) {
    return v >= 100 ? 14 : v >= 75 ? 8 : v >= 55 ? 2 : -5;
  }
  if (/(?:회피|방어도|에너지 보호막|evasion|armour|energy shield).*%/.test(lower)) {
    return v >= 95 ? 18 : v >= 75 ? 11 : v >= 55 ? 4 : -8;
  }
  if (/(?:회피|방어도|evasion|armour)/.test(lower) && !/%/.test(lower)) {
    return v >= 220 ? 18 : v >= 140 ? 10 : v >= 90 ? 3 : -8;
  }
  if (/(?:에너지 보호막|energy shield)/.test(lower) && !/%/.test(lower)) {
    return v >= 85 ? 16 : v >= 55 ? 8 : -4;
  }
  if (/(?:물리 피해|주문 피해|원소 피해|physical damage|spell damage|elemental damage).*%/.test(lower)) {
    return v >= 135 ? 18 : v >= 95 ? 10 : v >= 65 ? 3 : -6;
  }
  if (/(?:공격 속도|시전 속도|attack speed|cast speed)/.test(lower)) {
    return v >= 20 ? 14 : v >= 15 ? 7 : 0;
  }
  if (/정신력|spirit/.test(lower)) return v >= 45 ? 14 : v >= 30 ? 8 : 2;
  return 0;
}

function scoreModForSmartPreset(mod: TradeQueryModFilter): number {
  const lower = mod.text.toLowerCase();
  let score = 10;
  if (/스킬 레벨|level of.*skills/.test(lower)) score += 60;
  if (/이동 속도|movement speed/.test(lower)) score += 55;
  if (/정신력|spirit/.test(lower)) score += 50;
  if (/카오스 저항|chaos resistance/.test(lower)) score += 38;
  if (/모든 원소 저항|all elemental resistances/.test(lower)) score += 36;
  if (/치명타|critical/.test(lower)) score += 34;
  if (/공격 속도|시전 속도|attack speed|cast speed/.test(lower)) score += 32;
  if (/(?:물리 피해|주문 피해|원소 피해|physical damage|spell damage|elemental damage).*%/.test(lower)) score += 34;
  if (/(?:회피|방어도|에너지 보호막|evasion|armour|energy shield).*%/.test(lower)) score += 30;
  if (/(?:회피|방어도|에너지 보호막|evasion|armour|energy shield)/.test(lower) && !/%/.test(lower)) score += 26;
  if (/(?:생명력 최대치|최대 생명력|maximum life)/.test(lower) && !/%/.test(lower)) score += 28;
  if (/(?:화염|냉기|번개)\s*저항|(?:fire|cold|lightning)\s*resistance/.test(lower)) score += 24;
  if (/튕겨내기|deflect/.test(lower)) score += 22;
  if (/희귀도|rarity of items/.test(lower)) score += 18;
  if (mod.modKind === 'fractured') score += 14;
  if (mod.modKind === 'desecrated') score += 8;
  if (mod.modKind === 'implicit') score -= 45;
  if (/재생|regenerat|요구|requirement|빛 반경|light radius|기절|stun/.test(lower)) score -= 14;
  score += estimateModValueBonus(mod);
  return score;
}

function clearEquipmentFilterToggles(ef: TradeEquipmentFilters): TradeEquipmentFilters {
  return {
    ...ef,
    dpsEnabled: false,
    pdpsEnabled: false,
    edpsEnabled: false,
    arEnabled: false,
    evEnabled: false,
    esEnabled: false,
  };
}

export function applySmartModPreset(
  draft: TradeItemQueryDraft,
  mode: ModFilterPresetMode,
  smartLimit = 3,
): TradeItemQueryDraft {
  const clearedPseudos = draft.pseudoTotals.map((p) => ({
    ...p,
    enabled: false,
    replacedModIds: undefined,
  }));
  const clearedEq = clearEquipmentFilterToggles(draft.equipmentFilters);

  if (mode === 'none') {
    return {
      ...draft,
      mods: draft.mods.map((m) => ({ ...m, enabled: false })),
      pseudoTotals: clearedPseudos,
      equipmentFilters: clearedEq,
    };
  }
  if (mode === 'all') {
    return {
      ...draft,
      mods: draft.mods.map((m) => ({
        ...m,
        enabled: m.matched && m.modKind !== 'rune' && m.modKind !== 'enchant',
      })),
      pseudoTotals: clearedPseudos,
      equipmentFilters: clearedEq,
    };
  }

  // Non-equipment specialties (Waystones, Currency, Fragments, Gems) and base Uniques should NOT
  // lock onto strict explicit mod filters on initial smart check.
  if (
    draft.specialtyKind === 'waystone' ||
    draft.specialtyKind === 'currency' ||
    draft.specialtyKind === 'fragment' ||
    draft.specialtyKind === 'gem' ||
    draft.rarity === 'Unique'
  ) {
    return {
      ...draft,
      mods: draft.mods.map((m) => ({ ...m, enabled: false })),
      pseudoTotals: clearedPseudos,
      equipmentFilters: clearedEq,
    };
  }

  // Smart Equipment Filter Promotion:
  // On high-defence armour/shields or high-DPS attack weapons, filtering by total EV/AR/ES or DPS
  // finds far better market comps than pinning individual local prefix rolls.
  let nextEq = clearedEq;
  let skipLocalDefenceMods = false;
  let skipLocalWeaponDmgMods = false;

  if (ARMOUR_DEFENCE_CATEGORIES.has(draft.category)) {
    const hasLocalDef = draft.mods.some((m) => m.modKind !== 'implicit' && isLocalDefenceMod(m.text));
    const ev = draft.equipmentFilters.evRaw ?? 0;
    const ar = draft.equipmentFilters.arRaw ?? 0;
    const es = draft.equipmentFilters.esRaw ?? 0;
    if (hasLocalDef) {
      if (ev >= 600 && ev >= ar && ev >= es * 2.5) {
        nextEq = { ...nextEq, evEnabled: true };
        skipLocalDefenceMods = true;
      } else if (ar >= 600 && ar >= ev && ar >= es * 2.5) {
        nextEq = { ...nextEq, arEnabled: true };
        skipLocalDefenceMods = true;
      } else if (es >= 220) {
        nextEq = { ...nextEq, esEnabled: true };
        skipLocalDefenceMods = true;
      }
    }
  } else if (ATTACK_WEAPON_CATEGORIES.has(draft.category)) {
    const dps = draft.equipmentFilters.dpsRaw ?? 0;
    const pdps = draft.equipmentFilters.pdpsRaw ?? 0;
    const edps = draft.equipmentFilters.edpsRaw ?? 0;
    if (pdps >= 150 && (edps <= 0 || pdps >= dps * 0.85)) {
      nextEq = { ...nextEq, pdpsEnabled: true };
      skipLocalWeaponDmgMods = true;
    } else if (dps >= 180) {
      nextEq = { ...nextEq, dpsEnabled: true };
      skipLocalWeaponDmgMods = true;
    }
  }

  const eligible = draft.mods
    .filter((m) => {
      if (!m.matched || m.modKind === 'rune' || m.modKind === 'enchant' || m.modKind === 'implicit') return false;
      if (skipLocalDefenceMods && isLocalDefenceMod(m.text)) return false;
      if (skipLocalWeaponDmgMods && isLocalWeaponDamageMod(m.text)) return false;
      return true;
    })
    .map((m) => ({ mod: m, score: scoreModForSmartPreset(m) }))
    .sort((a, b) => b.score - a.score || (b.mod.rawValue ?? 0) - (a.mod.rawValue ?? 0));

  const targetCount = skipLocalDefenceMods || skipLocalWeaponDmgMods ? Math.min(2, Math.max(1, smartLimit)) : Math.max(1, smartLimit);
  const picked = new Set<string>();
  const pickedStatIds = new Set<string>();
  for (const item of eligible) {
    if (picked.size >= targetCount) break;
    if (item.mod.statId && pickedStatIds.has(item.mod.statId)) continue;
    picked.add(item.mod.id);
    if (item.mod.statId) pickedStatIds.add(item.mod.statId);
  }

  return {
    ...draft,
    mods: draft.mods.map((m) => ({ ...m, enabled: picked.has(m.id) })),
    pseudoTotals: clearedPseudos,
    equipmentFilters: nextEq,
  };
}

function modMatchesPseudoComponent(pseudoId: string, mod: TradeQueryModFilter): boolean {
  if (pseudoId === 'pseudo-ele-res') return isIndividualEleResMod(mod.text);
  if (pseudoId === 'pseudo-all-attr') return isIndividualAttrMod(mod.text);
  if (pseudoId === 'pseudo-life') {
    return /to maximum life|생명력 최대치/i.test(mod.text) && !/%/.test(mod.text);
  }
  return false;
}

export function togglePseudoStat(draft: TradeItemQueryDraft, pseudoId: string): TradeItemQueryDraft {
  const target = draft.pseudoTotals.find((p) => p.id === pseudoId);
  if (!target) return draft;
  const nextEnabled = !target.enabled;

  if (nextEnabled) {
    const replacedModIds: string[] = [];
    const nextMods = draft.mods.map((m) => {
      if (modMatchesPseudoComponent(pseudoId, m)) {
        if (m.enabled) replacedModIds.push(m.id);
        return { ...m, enabled: false };
      }
      return m;
    });
    return {
      ...draft,
      pseudoTotals: draft.pseudoTotals.map((p) =>
        p.id === pseudoId ? { ...p, enabled: true, replacedModIds } : p,
      ),
      mods: nextMods,
    };
  }

  const restoreIds = new Set(target.replacedModIds ?? []);
  const nextMods = draft.mods.map((m) => {
    if (!m.matched || m.modKind === 'rune' || m.modKind === 'enchant') return m;
    if (restoreIds.size > 0) {
      return restoreIds.has(m.id) ? { ...m, enabled: true } : m;
    }
    return modMatchesPseudoComponent(pseudoId, m) ? { ...m, enabled: true } : m;
  });
  return {
    ...draft,
    pseudoTotals: draft.pseudoTotals.map((p) =>
      p.id === pseudoId ? { ...p, enabled: false, replacedModIds: undefined } : p,
    ),
    mods: nextMods,
  };
}

export function updateModBounds(
  draft: TradeItemQueryDraft,
  modId: string,
  patch: { minValue?: number | null; maxValue?: number | null },
): TradeItemQueryDraft {
  return {
    ...draft,
    mods: draft.mods.map((m) => {
      if (m.id !== modId) return m;
      return {
        ...m,
        ...(patch.minValue !== undefined ? { minValue: patch.minValue } : {}),
        ...(patch.maxValue !== undefined ? { maxValue: patch.maxValue } : {}),
      };
    }),
  };
}

export function togglePropertyFilter(
  draft: TradeItemQueryDraft,
  propKey: PropertyFilterKey,
): TradeItemQueryDraft {
  const ef = draft.equipmentFilters;
  switch (propKey) {
    case 'evasion':
      if (!ef.evRaw) return draft;
      return { ...draft, equipmentFilters: { ...ef, evEnabled: !ef.evEnabled } };
    case 'armour':
      if (!ef.arRaw) return draft;
      return { ...draft, equipmentFilters: { ...ef, arEnabled: !ef.arEnabled } };
    case 'energyShield':
      if (!ef.esRaw) return draft;
      return { ...draft, equipmentFilters: { ...ef, esEnabled: !ef.esEnabled } };
    case 'totalDps':
      if (!ef.dpsRaw) return draft;
      return { ...draft, equipmentFilters: { ...ef, dpsEnabled: !ef.dpsEnabled } };
    case 'physDps':
      if (!ef.pdpsRaw) return draft;
      return { ...draft, equipmentFilters: { ...ef, pdpsEnabled: !ef.pdpsEnabled } };
    case 'eleDps':
      if (!ef.edpsRaw) return draft;
      return { ...draft, equipmentFilters: { ...ef, edpsEnabled: !ef.edpsEnabled } };
    case 'ilvl':
      if (!draft.ilvl) return draft;
      return { ...draft, ilvlMin: draft.ilvlMin > 0 ? 0 : draft.ilvl };
    case 'sockets':
      if (!draft.itemSockets) return draft;
      return { ...draft, minSockets: draft.minSockets > 0 ? 0 : draft.itemSockets };
    case 'baseType':
      if (!draft.baseType) return draft;
      return { ...draft, matchByBaseType: !draft.matchByBaseType };
  }
}

const FRAGMENT_CLASS_RE =
  /지도 조각|보스 열쇠|최종 보스 열쇠|초대장|보관실 열쇠|유물 열쇠|성유물 보관실|파편|map fragments?|pinnacle keys?|vault keys?|reliquary keys?|invitations?|splinters?|crisis fragments?|breachstones?|simulacrums?/i;

const FRAGMENT_NAME_RE =
  /^(?:왕과의 알현|an audience with the king|그림자의 부름|call of the shadows|신성한 꽃|sacred bloom|탄원 파편|petition splinter|균열석|breachstone|복제된 영토|simulacrum|비겁한 운명|치명적인 운명|승리의 운명|cowardly fate|deadly fate|victorious fate|에스타준티의 우상|idol of estazunti|균열 파편|breach splinter|복제된 영토 파편|simulacrum splinter|룬 파편|runic splinter)$|성유물 보관실 열쇠|reliquary key/i;

const OMEN_NAME_RE = /^omen of\b|의\s*징조$/i;

const KNOWN_TABLET_BASE_RE =
  /(?:의식|균열|환영|탐험|감독관)\s*선구자\s*(?:서판|석판)|선구자\s*(?:서판|석판)|(?:의식|균열|환영|탐험|감독관)\s*(?:서판|석판)|(?:Ritual|Breach|Delirium|Expedition|Overseer)\s+Precursor\s+Tablet|Precursor\s+Tablet|(?:Ritual|Breach|Delirium|Expedition|Overseer)\s+Tablet/i;

function detectSpecialtyAndTradeCategory(
  rawText: string,
  parsed: NonNullable<ReturnType<typeof parsePoe2ItemText>>,
): {
  specialtyKind: TradeDraftSpecialtyKind;
  tradeCategory: string;
  canonicalBaseType?: string;
  waystoneTier?: number;
  gemLevel?: number;
  gemQuality?: number;
  gemSockets?: number;
} {
  const normalized = itemCopyForParsing(rawText.replace(/\r\n/g, '\n').trim());
  const cls = parsed.itemClass;
  const base = parsed.baseType;
  const name = parsed.name;

  if (
    /^(?:아이템 종류|Item Class)\s*:\s*(?:경로석|Waystones?)/im.test(normalized) ||
    /(?:경로석 등급|Waystone Tier)\s*:\s*\d+/im.test(normalized) ||
    /경로석|waystone/i.test(base)
  ) {
    const tm =
      normalized.match(/(?:경로석\s*(?:등급|티어)|Waystone Tier)\s*:\s*(\d+)/im) ??
      base.match(/\((\d+)\s*(?:등급|티어)\)|\(Tier\s*(\d+)\)/i);
    const tierNum = Number(tm?.[1] ?? tm?.[2] ?? '');
    return {
      specialtyKind: 'waystone',
      tradeCategory: 'map.waystone',
      ...(Number.isFinite(tierNum) && tierNum > 0 ? { waystoneTier: tierNum } : {}),
    };
  }

  if (/서판|석판|tablets?/i.test(cls) || KNOWN_TABLET_BASE_RE.test(normalized)) {
    const canonicalBase =
      parsed.rarity === 'Magic'
        ? base.match(KNOWN_TABLET_BASE_RE)?.[0]?.trim()
        : base.trim() || undefined;
    return {
      specialtyKind: 'tablet',
      tradeCategory: 'map.tablet',
      ...(canonicalBase ? { canonicalBaseType: canonicalBase } : {}),
    };
  }

  if (/주얼|jewels?/i.test(cls) || /(?:루비|에메랄드|사파이어|다이아몬드|시간을 잃은).*주얼|\b(?:Ruby|Emerald|Sapphire|Diamond|Time-Lost)\b/i.test(base)) {
    return { specialtyKind: 'jewel', tradeCategory: 'jewel' };
  }

  if (/스킬 젬|보조 젬|정신력 젬|미가공.*젬|skill gems?|support gems?|spirit gems?|uncut.*gems?/i.test(cls)) {
    const isUncut = /미가공.*젬|uncut\s+(?:skill|spirit|support)\s+gem/i.test(`${cls} ${name} ${base}`);
    const lvM =
      normalized.match(/^(?:레벨|Level)\s*:\s*(\d+)/im) ??
      (isUncut ? normalized.match(/^(?:아이템 레벨|Item Level)\s*:\s*(\d+)/im) : null);
    const qM = normalized.match(/^(?:퀄리티|Quality)\s*:\s*\+?(\d+)%/im);
    const gemLevel = lvM ? Number(lvM[1]) : undefined;
    const gemQuality = qM ? Number(qM[1]) : undefined;
    const gemSockets = parsed.sockets > 0 ? parsed.sockets : undefined;
    return {
      specialtyKind: 'gem',
      tradeCategory: 'gem',
      ...(gemLevel && Number.isFinite(gemLevel) ? { gemLevel } : {}),
      ...(gemQuality && Number.isFinite(gemQuality) ? { gemQuality } : {}),
      ...(gemSockets ? { gemSockets } : {}),
    };
  }

  if (/플라스크|flasks?/i.test(cls)) {
    return { specialtyKind: 'flask', tradeCategory: 'flask' };
  }

  if (/호신부|charms?/i.test(cls)) {
    return { specialtyKind: 'charm', tradeCategory: 'accessory.charm' };
  }

  if (FRAGMENT_CLASS_RE.test(cls) || FRAGMENT_NAME_RE.test(name.trim()) || FRAGMENT_NAME_RE.test(base.trim())) {
    return { specialtyKind: 'fragment', tradeCategory: '' };
  }

  if (
    parsed.rarity === 'Currency' ||
    /화폐|룬|영혼 핵|징조|촉매|기폭제|에센스|정수|우상|합금|단조 각인|currency|runes?|soul cores?|omens?|catalysts?|essences?|idols?|alloys?|forgemarks?/i.test(
      cls,
    ) ||
    OMEN_NAME_RE.test(name.trim()) ||
    OMEN_NAME_RE.test(base.trim())
  ) {
    const isUncut = /미가공.*젬|uncut\s+(?:skill|spirit|support)\s+gem/i.test(`${name} ${base}`);
    const lvM = isUncut
      ? normalized.match(/^(?:레벨|Level|아이템 레벨|Item Level)\s*:\s*(\d+)/im)
      : null;
    const gemLevel = lvM ? Number(lvM[1]) : undefined;
    return {
      specialtyKind: 'currency',
      tradeCategory: '',
      ...(gemLevel && Number.isFinite(gemLevel) ? { gemLevel } : {}),
    };
  }

  return {
    specialtyKind: 'equipment',
    tradeCategory: parsed.category === 'unknown' ? '' : ITEM_CATEGORY_TO_TRADE_CATEGORY[parsed.category] ?? '',
  };
}

export function parseItemForTradeQuery(
  rawText: string,
  options: {
    dictionary?: readonly TradeStatDictionaryEntry[];
    rollMarginPct?: number;
    securableOnly?: boolean;
    defaultFilterPreset?: 'all' | 'smart';
  } = {},
): TradeItemQueryDraft | null {
  const parsed = parsePoe2ItemText(rawText);
  if (!parsed) return null;

  const dictionary = options.dictionary ?? cachedStatEntries ?? FALLBACK_TRADE_STAT_ENTRIES;
  const rollMarginPct = options.rollMarginPct ?? 85;
  const securableOnly = options.securableOnly ?? true;

  const extractedLines = extractModLinesWithRawTags(rawText);
  const mods: TradeQueryModFilter[] = extractedLines.map((line, index) => {
    const matchedEntry = matchStatEntry(line.cleanText, line.modKind, parsed.category, dictionary);
    const rawValue = extractPrimaryValue(line.cleanText);
    const minValue = applyRollMargin(rawValue, rollMarginPct);
    const hasHangulText = /[가-힣]/.test(line.cleanText);
    return {
      id: `qmod-${index}`,
      statId: matchedEntry?.id ?? null,
      text: line.cleanText,
      templateText: matchedEntry ? (hasHangulText ? matchedEntry.textKo : matchedEntry.textEn) : null,
      rawValue,
      minValue,
      enabled: Boolean(matchedEntry) && line.modKind !== 'rune' && line.modKind !== 'enchant',
      modKind: line.modKind,
      matched: Boolean(matchedEntry),
    };
  });

  const pseudoTotals = computePseudoTotals(mods, rollMarginPct);
  const defences = extractEquipmentDefences(rawText);
  const specialty = detectSpecialtyAndTradeCategory(rawText, parsed);
  const skipAutoIlvl =
    specialty.specialtyKind === 'waystone' ||
    specialty.specialtyKind === 'currency' ||
    specialty.specialtyKind === 'fragment' ||
    specialty.specialtyKind === 'gem' ||
    specialty.specialtyKind === 'tablet' ||
    specialty.specialtyKind === 'jewel' ||
    parsed.rarity === 'Unique';

  const effectiveBaseType = specialty.canonicalBaseType ?? parsed.baseType;
  const autoMatchBase =
    (specialty.specialtyKind === 'equipment' && parsed.rarity === 'Normal' && Boolean(effectiveBaseType)) ||
    (specialty.specialtyKind === 'tablet' && Boolean(specialty.canonicalBaseType));
  const autoIlvlMin =
    !skipAutoIlvl && parsed.itemLevelKnown && parsed.itemLevel >= 75
      ? parsed.rarity === 'Normal' && parsed.itemLevel >= 81
        ? parsed.itemLevel
        : parsed.itemLevel - 2
      : 0;

  const draft: TradeItemQueryDraft = {
    itemName: parsed.name,
    baseType: effectiveBaseType,
    itemClass: parsed.itemClass,
    category: parsed.category,
    tradeCategory: specialty.tradeCategory,
    specialtyKind: specialty.specialtyKind,
    ...(specialty.waystoneTier ? { waystoneTier: specialty.waystoneTier } : {}),
    ...(specialty.gemLevel ? { gemLevel: specialty.gemLevel } : {}),
    ...(specialty.gemQuality ? { gemQuality: specialty.gemQuality } : {}),
    ...(specialty.gemSockets ? { gemSockets: specialty.gemSockets } : {}),
    rarity: parsed.rarity,
    ilvl: parsed.itemLevelKnown ? parsed.itemLevel : 0,
    ilvlMin: autoIlvlMin,
    itemCorrupted: parsed.corrupted,
    corrupted: parsed.corrupted ? 'yes' : 'any',
    itemSockets: Math.max(parsed.sockets, defences.sockets ?? 0),
    minSockets: 0,
    securableOnly,
    rollMarginPct,
    matchByName: parsed.rarity === 'Unique',
    matchByBaseType: autoMatchBase,
    mods,
    pseudoTotals,
    equipmentFilters: {
      dpsRaw: parsed.totalDps,
      dpsMin: parsed.totalDps ? applyRollMargin(parsed.totalDps, rollMarginPct) ?? undefined : undefined,
      dpsEnabled: false,
      pdpsRaw: parsed.physDps,
      pdpsMin: parsed.physDps ? applyRollMargin(parsed.physDps, rollMarginPct) ?? undefined : undefined,
      pdpsEnabled: false,
      edpsRaw: parsed.eleDps,
      edpsMin: parsed.eleDps ? applyRollMargin(parsed.eleDps, rollMarginPct) ?? undefined : undefined,
      edpsEnabled: false,
      arRaw: defences.ar,
      arMin: defences.ar ? applyRollMargin(defences.ar, rollMarginPct) ?? undefined : undefined,
      arEnabled: false,
      evRaw: defences.ev,
      evMin: defences.ev ? applyRollMargin(defences.ev, rollMarginPct) ?? undefined : undefined,
      evEnabled: false,
      esRaw: defences.es,
      esMin: defences.es ? applyRollMargin(defences.es, rollMarginPct) ?? undefined : undefined,
      esEnabled: false,
    },
  };

  if (
    options.defaultFilterPreset === 'smart' &&
    (mods.filter((m) => m.enabled).length >= 4 ||
      specialty.specialtyKind === 'waystone' ||
      specialty.specialtyKind === 'currency' ||
      specialty.specialtyKind === 'fragment' ||
      specialty.specialtyKind === 'gem' ||
      parsed.rarity === 'Unique')
  ) {
    return applySmartModPreset(draft, 'smart', 3);
  }
  return draft;
}

export function updateDraftRollMargin(draft: TradeItemQueryDraft, rollMarginPct: number): TradeItemQueryDraft {
  return {
    ...draft,
    rollMarginPct,
    mods: draft.mods.map((mod) => ({
      ...mod,
      minValue: applyRollMargin(mod.rawValue, rollMarginPct),
    })),
    pseudoTotals: draft.pseudoTotals.map((p) => ({
      ...p,
      minValue: applyRollMargin(p.rawValue, rollMarginPct) ?? p.rawValue,
    })),
    equipmentFilters: {
      ...draft.equipmentFilters,
      dpsMin: draft.equipmentFilters.dpsRaw
        ? applyRollMargin(draft.equipmentFilters.dpsRaw, rollMarginPct) ?? undefined
        : draft.equipmentFilters.dpsMin,
      pdpsMin: draft.equipmentFilters.pdpsRaw
        ? applyRollMargin(draft.equipmentFilters.pdpsRaw, rollMarginPct) ?? undefined
        : draft.equipmentFilters.pdpsMin,
      edpsMin: draft.equipmentFilters.edpsRaw
        ? applyRollMargin(draft.equipmentFilters.edpsRaw, rollMarginPct) ?? undefined
        : draft.equipmentFilters.edpsMin,
      arMin: draft.equipmentFilters.arRaw
        ? applyRollMargin(draft.equipmentFilters.arRaw, rollMarginPct) ?? undefined
        : draft.equipmentFilters.arMin,
      evMin: draft.equipmentFilters.evRaw
        ? applyRollMargin(draft.equipmentFilters.evRaw, rollMarginPct) ?? undefined
        : draft.equipmentFilters.evMin,
      esMin: draft.equipmentFilters.esRaw
        ? applyRollMargin(draft.equipmentFilters.esRaw, rollMarginPct) ?? undefined
        : draft.equipmentFilters.esMin,
    },
  };
}

/** Counts active filtering constraints on a draft so the UI can show concise query feedback. */
export function countActiveDraftFilters(draft: TradeItemQueryDraft | null): number {
  if (!draft) return 0;
  const ef = draft.equipmentFilters;
  let count = 0;
  count += draft.mods.filter((m) => m.enabled && m.statId).length;
  count += draft.pseudoTotals.filter((p) => p.enabled).length;
  if (draft.ilvlMin > 0) count += 1;
  if (draft.minSockets > 0) count += 1;
  if (draft.matchByBaseType && draft.rarity !== 'Unique') count += 1;
  if (draft.corrupted !== 'any') count += 1;
  if (ef.dpsEnabled) count += 1;
  if (ef.pdpsEnabled) count += 1;
  if (ef.edpsEnabled) count += 1;
  if (ef.arEnabled) count += 1;
  if (ef.evEnabled) count += 1;
  if (ef.esEnabled) count += 1;
  return count;
}

/**
 * Generates ordered 1-click query relaxation steps for rescuing 0-result or sparse Trade2 searches
 * with minimal pricing accuracy loss.
 */
export function buildRelaxedQuerySteps(draft: TradeItemQueryDraft | null): RelaxQueryStep[] {
  if (!draft) return [];
  const steps: RelaxQueryStep[] = [];

  if (draft.ilvlMin > 0) {
    steps.push({
      id: 'relax-ilvl',
      labelKo: `iLv ≥${draft.ilvlMin} 해제`,
      detailKo: '아이템 레벨 하한을 풀어 비슷한 옵션 매물을 넓게 조회합니다.',
      apply: (d) => ({ ...d, ilvlMin: 0 }),
    });
  }

  if (draft.matchByBaseType && draft.rarity !== 'Unique') {
    steps.push({
      id: 'relax-base',
      labelKo: '베이스 고정 해제',
      detailKo: '같은 부위 전체 베이스로 확장해 시세 표본을 늘립니다.',
      apply: (d) => ({ ...d, matchByBaseType: false }),
    });
  }

  if (draft.rollMarginPct > 70) {
    const nextMargin =
      draft.rollMarginPct >= 95 ? 85 : draft.rollMarginPct >= 88 ? 80 : draft.rollMarginPct >= 82 ? 75 : 70;
    steps.push({
      id: `relax-margin-${nextMargin}`,
      labelKo: `오차 ${nextMargin}%로 완화`,
      detailKo: `옵션 최소 수치 허용 범위를 ${draft.rollMarginPct}% → ${nextMargin}%로 낮춥니다.`,
      apply: (d) => updateDraftRollMargin(d, nextMargin),
    });
  }

  const enabledEleRes = draft.mods.filter((m) => m.enabled && isIndividualEleResMod(m.text));
  const elePseudo = draft.pseudoTotals.find((p) => p.id === 'pseudo-ele-res' && !p.enabled);
  if (enabledEleRes.length >= 2 && elePseudo) {
    steps.push({
      id: 'relax-pseudo-res',
      labelKo: '저항 합산(Pseudo) 전환',
      detailKo: `개별 원소 저항 ${enabledEleRes.length}개를 총 원소 저항 ≥${elePseudo.minValue}%로 묶어 매물을 크게 늘립니다.`,
      apply: (d) => togglePseudoStat(d, 'pseudo-ele-res'),
    });
  }

  if (draft.securableOnly) {
    steps.push({
      id: 'relax-online',
      labelKo: '전체 온라인 포함',
      detailKo: '즉시 구매 외에 일반 온라인 판매자 매물까지 포함합니다.',
      apply: (d) => ({ ...d, securableOnly: false }),
    });
  }

  const enabledMods = draft.mods.filter((m) => m.enabled && m.statId);
  const hasEqFilter = Boolean(
    draft.equipmentFilters.dpsEnabled ||
      draft.equipmentFilters.pdpsEnabled ||
      draft.equipmentFilters.edpsEnabled ||
      draft.equipmentFilters.evEnabled ||
      draft.equipmentFilters.arEnabled ||
      draft.equipmentFilters.esEnabled,
  );
  if (enabledMods.length >= 2 || (enabledMods.length === 1 && hasEqFilter)) {
    const weakest = [...enabledMods].sort((a, b) => scoreModForSmartPreset(a) - scoreModForSmartPreset(b))[0];
    const shortName = weakest.text.length > 18 ? `${weakest.text.slice(0, 17)}…` : weakest.text;
    steps.push({
      id: `relax-drop-${weakest.id}`,
      labelKo: `옵션 제외: ${shortName}`,
      detailKo: `상대적 중요도가 낮은 "${weakest.text}" 조건을 제외합니다.`,
      apply: (d) => ({
        ...d,
        mods: d.mods.map((m) => (m.id === weakest.id ? { ...m, enabled: false } : m)),
      }),
    });
  }

  if (draft.corrupted !== 'any') {
    steps.push({
      id: 'relax-corrupted',
      labelKo: '타락 여부 무관',
      detailKo: '타락/미타락 제한을 풀어 매물 표본을 확보합니다.',
      apply: (d) => ({ ...d, corrupted: 'any' }),
    });
  }

  return steps;
}

/** Formats a PoE2 stash tab quick buyout note (e.g. `~b/o 55 divine`). */
export function buildPoeStashPriceNote(
  amount: number,
  currency: 'divine' | 'exalted' | 'chaos',
  mode: 'b/o' | 'price' = 'b/o',
): string {
  const clean = currency === 'divine' ? Math.round(amount * 10) / 10 : Math.max(1, Math.round(amount));
  return `~${mode} ${clean} ${currency}`;
}

/**
 * Formats a PoE2 stash tab buyout note for exchange/stackable items.
 * PoE stash notes price each unit in a stack unless formatted as a bulk ratio (`N/M`),
 * so multi-unit stacks generate a per-unit note (or `total/stack` ratio when unit < 1 Ex).
 */
export function buildStackablePoeStashPriceNote(params: {
  unitEx: number;
  stackSize?: number | null;
  divineRate: number;
  preferDivine: boolean;
  isDivineOrbSelf?: boolean;
  mode?: 'b/o' | 'price';
}): string {
  const { unitEx, stackSize, divineRate, preferDivine, isDivineOrbSelf = false, mode = 'b/o' } = params;
  const safeUnitEx = Number.isFinite(unitEx) && unitEx > 0 ? unitEx : 1;
  const hasStack = typeof stackSize === 'number' && Number.isFinite(stackSize) && stackSize > 1;
  const unitAsDiv = !isDivineOrbSelf && preferDivine && divineRate > 0 && safeUnitEx >= divineRate * 0.7;
  if (unitAsDiv) {
    return buildPoeStashPriceNote(safeUnitEx / divineRate, 'divine', mode);
  }
  if (hasStack && safeUnitEx < 1) {
    const stackInt = Math.floor(stackSize);
    const totalExInt = Math.max(1, Math.round(safeUnitEx * stackInt));
    return `~${mode} ${totalExInt}/${stackInt} exalted`;
  }
  return buildPoeStashPriceNote(safeUnitEx, 'exalted', mode);
}

export function serializeTrade2QueryPayload(
  draft: TradeItemQueryDraft,
  options: { maxPrice?: number; priceCurrency?: 'exalted' | 'divine' } = {},
): Trade2SearchQuery {
  const statFilters: Array<{ id: string; value: { min?: number; max?: number }; disabled: boolean }> = [];

  for (const mod of draft.mods) {
    if (!mod.enabled || !mod.statId) continue;
    const value: { min?: number; max?: number } = {};
    if (mod.minValue !== null && Number.isFinite(mod.minValue)) value.min = mod.minValue;
    if (mod.maxValue !== undefined && mod.maxValue !== null && Number.isFinite(mod.maxValue)) {
      value.max = mod.maxValue;
    }
    statFilters.push({
      id: mod.statId,
      value,
      disabled: false,
    });
  }

  for (const pseudo of draft.pseudoTotals) {
    if (!pseudo.enabled) continue;
    statFilters.push({
      id: pseudo.statId,
      value: { min: pseudo.minValue },
      disabled: false,
    });
  }

  const query: Record<string, unknown> = {
    status: {
      option: draft.securableOnly ? 'securable' : 'online',
    },
    stats: [{ type: 'and', filters: statFilters }],
  };

  if (draft.rarity === 'Unique' && draft.matchByName && draft.itemName) {
    query.name = draft.itemName;
    if (draft.baseType && draft.baseType !== draft.itemName) {
      query.type = draft.baseType;
    }
  } else if (
    draft.specialtyKind === 'currency' ||
    draft.specialtyKind === 'fragment' ||
    draft.specialtyKind === 'gem'
  ) {
    const exactType = draft.baseType || draft.itemName;
    if (exactType) query.type = exactType;
  } else if (draft.matchByBaseType && draft.baseType) {
    query.type = draft.baseType;
  }

  const filters: Record<string, unknown> = {};
  if (!(draft.rarity === 'Unique' && draft.matchByName) && draft.tradeCategory) {
    filters.type_filters = {
      filters: {
        category: { option: draft.tradeCategory },
      },
    };
  }

  if (draft.specialtyKind === 'waystone' && draft.waystoneTier && draft.waystoneTier > 0) {
    filters.map_filters = {
      filters: {
        map_tier: { min: draft.waystoneTier },
      },
    };
  }

  const miscFilters: Record<string, unknown> = {};
  if (draft.ilvlMin > 0) {
    miscFilters.ilvl = { min: draft.ilvlMin };
  }
  if (draft.specialtyKind === 'gem') {
    if (draft.gemLevel && draft.gemLevel >= 2) miscFilters.gem_level = { min: draft.gemLevel };
    if (draft.gemQuality && draft.gemQuality >= 10) miscFilters.quality = { min: draft.gemQuality };
    if (draft.gemSockets && draft.gemSockets >= 3) miscFilters.gem_sockets = { min: draft.gemSockets };
  }
  if (draft.corrupted === 'yes') {
    miscFilters.corrupted = { option: 'true' };
  } else if (draft.corrupted === 'no') {
    miscFilters.corrupted = { option: 'false' };
  }
  if (Object.keys(miscFilters).length > 0) {
    filters.misc_filters = { filters: miscFilters };
  }

  const eqFilters: Record<string, unknown> = {};
  if (draft.minSockets > 0) {
    eqFilters.rune_sockets = { min: draft.minSockets };
  }
  const ef = draft.equipmentFilters;
  if (ef.dpsEnabled && ef.dpsMin && ef.dpsMin > 0) eqFilters.dps = { min: ef.dpsMin };
  if (ef.pdpsEnabled && ef.pdpsMin && ef.pdpsMin > 0) eqFilters.pdps = { min: ef.pdpsMin };
  if (ef.edpsEnabled && ef.edpsMin && ef.edpsMin > 0) eqFilters.edps = { min: ef.edpsMin };
  if (ef.arEnabled && ef.arMin && ef.arMin > 0) eqFilters.ar = { min: ef.arMin };
  if (ef.evEnabled && ef.evMin && ef.evMin > 0) eqFilters.ev = { min: ef.evMin };
  if (ef.esEnabled && ef.esMin && ef.esMin > 0) eqFilters.es = { min: ef.esMin };
  if (Object.keys(eqFilters).length > 0) {
    filters.equipment_filters = { filters: eqFilters };
  }

  if (options.maxPrice && options.maxPrice > 0) {
    filters.trade_filters = {
      filters: {
        price: {
          max: options.maxPrice,
          option: options.priceCurrency ?? 'exalted',
        },
      },
    };
  }

  if (Object.keys(filters).length > 0) {
    query.filters = filters;
  }

  return {
    query,
    sort: { price: 'asc' },
  };
}

export function buildWeightedSumTrade2Query(
  slotId: GearSlotId,
  weights: readonly WeightedSumTermInput[],
  options: WeightedSumQueryOptions = {},
): Trade2SearchQuery {
  const activeTerms = weights
    .filter((w) => w.statId && Number.isFinite(w.weight) && w.weight > 0)
    .slice(0, 8);

  const category = options.category ?? SLOT_TO_TRADE_CATEGORY[slotId];
  const minWeightedSum =
    options.minWeightedSum !== undefined && Number.isFinite(options.minWeightedSum)
      ? Math.max(0, options.minWeightedSum)
      : activeTerms.length > 0
        ? 30
        : 0;

  const query: Record<string, unknown> = {
    status: {
      option: options.securableOnly !== false ? 'securable' : 'online',
    },
    stats: activeTerms.length
      ? options.anonymousSafe
        ? [
            {
              type: 'count',
              value: { min: Math.max(1, Math.min(2, activeTerms.length)) },
              filters: activeTerms.slice(0, 5).map((term) => ({
                id: term.statId,
                value:
                  term.minValue !== undefined && Number.isFinite(term.minValue)
                    ? { min: term.minValue }
                    : {},
                disabled: false,
              })),
            },
          ]
        : [
            {
              type: 'weight',
              value: { min: minWeightedSum },
              filters: activeTerms.map((term) => ({
                id: term.statId,
                value: {
                  weight: Math.round(term.weight * 100) / 100,
                  ...(term.minValue !== undefined && Number.isFinite(term.minValue) ? { min: term.minValue } : {}),
                },
                disabled: false,
              })),
            },
          ]
      : [{ type: 'and', filters: [] }],
  };

  if (options.baseType) {
    query.type = options.baseType;
  }

  const filters: Record<string, unknown> = {
    type_filters: {
      filters: {
        category: { option: category },
      },
    },
  };

  const miscFilters: Record<string, unknown> = {};
  if (options.ilvlMin && options.ilvlMin > 0) {
    miscFilters.ilvl = { min: options.ilvlMin };
  }
  if (options.corrupted === 'yes') {
    miscFilters.corrupted = { option: 'true' };
  } else if (options.corrupted === 'no') {
    miscFilters.corrupted = { option: 'false' };
  }
  if (Object.keys(miscFilters).length > 0) {
    filters.misc_filters = { filters: miscFilters };
  }

  if (options.maxExaltPrice && options.maxExaltPrice > 0) {
    filters.trade_filters = {
      filters: {
        price: {
          max: Math.round(options.maxExaltPrice * 100) / 100,
          option: options.priceCurrency ?? 'exalted',
        },
      },
    };
  }

  query.filters = filters;

  return {
    query,
    sort: { price: 'asc' },
  };
}

export {
  TIMELESS_LEADER_TRADE_STAT_IDS,
  TIMELESS_TRADE_MAX_FILTERS,
  buildTimelessReferenceUrls,
  buildTimelessTradeBatches,
  timelessTradeBatchSize,
  type BuildTimelessTradeBatchesOptions,
} from './timelessTrade';
