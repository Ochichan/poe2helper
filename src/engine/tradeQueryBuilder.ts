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
export type RollMarginPreset = 80 | 85 | 90 | 100;
export type CorruptedFilterOption = 'any' | 'yes' | 'no';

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
  if (/(?:생명력 최대치|최대 생명력|maximum life)/.test(lower) && !/%/.test(lower)) score += 28;
  if (/(?:화염|냉기|번개)\s*저항|(?:fire|cold|lightning)\s*resistance/.test(lower)) score += 22;
  if (/튕겨내기|deflect/.test(lower)) score += 20;
  if (mod.modKind === 'fractured') score += 16;
  if (mod.modKind === 'desecrated') score += 10;
  if (/재생|regenerat|요구|requirement|빛 반경|light radius|기절|stun/.test(lower)) score -= 12;
  return score;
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
  if (mode === 'none') {
    return {
      ...draft,
      mods: draft.mods.map((m) => ({ ...m, enabled: false })),
      pseudoTotals: clearedPseudos,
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
    };
  }
  const eligible = draft.mods
    .filter((m) => m.matched && m.modKind !== 'rune' && m.modKind !== 'enchant')
    .map((m) => ({ id: m.id, score: scoreModForSmartPreset(m) }))
    .sort((a, b) => b.score - a.score);
  const picked = new Set(eligible.slice(0, Math.max(1, smartLimit)).map((x) => x.id));
  return {
    ...draft,
    mods: draft.mods.map((m) => ({ ...m, enabled: picked.has(m.id) })),
    pseudoTotals: clearedPseudos,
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
  const tradeCategory = ITEM_CATEGORY_TO_TRADE_CATEGORY[parsed.category] ?? 'weapon';

  const draft: TradeItemQueryDraft = {
    itemName: parsed.name,
    baseType: parsed.baseType,
    itemClass: parsed.itemClass,
    category: parsed.category,
    tradeCategory,
    rarity: parsed.rarity,
    ilvl: parsed.itemLevelKnown ? parsed.itemLevel : 0,
    ilvlMin: parsed.itemLevelKnown && parsed.itemLevel >= 75 ? parsed.itemLevel - 2 : 0,
    itemCorrupted: parsed.corrupted,
    corrupted: parsed.corrupted ? 'yes' : 'any',
    itemSockets: Math.max(parsed.sockets, defences.sockets ?? 0),
    minSockets: 0,
    securableOnly,
    rollMarginPct,
    matchByName: parsed.rarity === 'Unique',
    matchByBaseType: false,
    mods,
    pseudoTotals,
    equipmentFilters: {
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

  if (options.defaultFilterPreset === 'smart' && mods.filter((m) => m.enabled).length >= 5) {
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

  const miscFilters: Record<string, unknown> = {};
  if (draft.ilvlMin > 0) {
    miscFilters.ilvl = { min: draft.ilvlMin };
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
