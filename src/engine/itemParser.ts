import bloodforgedSuffixes from '../data/bloodforgedSuffixes.json';
import { MOD_POOL } from '../data/reforgeData';
import { itemCopyForParsing } from './itemCopyText';
import { readWeaponDamageProperties, weaponDamageLabel } from './weaponDamageProperties';
import type { BuildReforgePreset, ItemCategory, ParsedItem, ParsedModLine } from '../types/poe2';

const BASE_TAG_TO_CATEGORY: Readonly<Record<string, ItemCategory>> = {
  bow: 'bow',
  crossbow: 'crossbow',
  claw: 'claw',
  axe: 'axe',
  sword: 'sword',
  flail: 'flail',
  talisman: 'talisman',
  trap: 'trap',
  spear: 'spear',
  warstaff: 'quarterstaff',
  wand: 'wand',
  mace: 'mace',
  staff: 'staff',
  dagger: 'dagger',
  sceptre: 'sceptre',
  quiver: 'quiver',
  body_armour: 'body_armour',
  helmet: 'helmet',
  gloves: 'gloves',
  boots: 'boots',
  belt: 'belt',
  shield: 'shield',
  focus: 'focus',
  ring: 'ring',
  amulet: 'amulet',
};

const EXACT_BASE_CATEGORY = new Map<string, ItemCategory>();
for (const group of bloodforgedSuffixes.baseTagGroups) {
  const tag = group.tags.find((t) => Object.hasOwn(BASE_TAG_TO_CATEGORY, t));
  if (!tag) continue;
  const category = BASE_TAG_TO_CATEGORY[tag];
  for (const name of group.names) {
    const key = name.trim().toLowerCase();
    if (key) EXACT_BASE_CATEGORY.set(key, category);
  }
}

const CLASS_MAP: Array<{ pattern: RegExp; category: ItemCategory }> = [
  { pattern: /\bcrossbows?\b|석궁|쇠뇌/i, category: 'crossbow' },
  { pattern: /\bclaws?\b|클로/i, category: 'claw' },
  { pattern: /\baxes?\b|도끼/i, category: 'axe' },
  { pattern: /\bdaggers?\b|단검/i, category: 'dagger' },
  { pattern: /\bswords?\b|검/i, category: 'sword' },
  { pattern: /\bflails?\b|도리깨/i, category: 'flail' },
  { pattern: /\btalismans?\b|부적/i, category: 'talisman' },
  { pattern: /\btrap\s*tools?\b|\btraps?\b|덫\s*도구|(?:\s|^)덫$/i, category: 'trap' },
  { pattern: /\bquivers?\b|화살통/i, category: 'quiver' },
  { pattern: /\bbows?\b|활/i, category: 'bow' },
  { pattern: /\bspears?\b|창/i, category: 'spear' },
  { pattern: /\bquartersta\w*|\bwarsta(?:ff|ves|ffs)\b|육척봉|쿼터스태프/i, category: 'quarterstaff' },
  { pattern: /\bstaves?\b|\bstaff\b|지팡이/i, category: 'staff' },
  { pattern: /\bsceptres?\b|셉터/i, category: 'sceptre' },
  { pattern: /\bwands?\b|마법봉/i, category: 'wand' },
  { pattern: /\bmaces?\b|철퇴/i, category: 'mace' },
  { pattern: /\bbody armours?\b|갑옷/i, category: 'body_armour' },
  { pattern: /\bhelmets?\b|투구/i, category: 'helmet' },
  { pattern: /\bgloves\b|장갑/i, category: 'gloves' },
  { pattern: /\bboots\b|\bshoes\b|\bgreaves\b|\bsandals\b|\bsabatons\b|장화/i, category: 'boots' },
  { pattern: /\bbelts?\b|허리띠/i, category: 'belt' },
  { pattern: /\bshields?\b|\bbucklers?\b|\btarges?\b|\b(?:tower|crest)\s*shields?\b|방패|버클러/i, category: 'shield' },
  { pattern: /\bfoci\b|\bfocus\b|집중구/i, category: 'focus' },
  { pattern: /\brings?\b|반지/i, category: 'ring' },
  { pattern: /\bamulets?\b|목걸이/i, category: 'amulet' },
];

function stripBaseSuffixNote(name: string): string {
  const trimmed = name.trim();
  if (!trimmed.endsWith(')')) return trimmed;
  const open = trimmed.lastIndexOf('(');
  if (open <= 0 || trimmed.slice(open + 1, -1).includes(')')) return trimmed;
  return trimmed.slice(0, open).trim();
}

export function detectItemCategory(itemClass: string, baseType: string): ItemCategory {
  if (itemClass) {
    for (const entry of CLASS_MAP) {
      if (entry.pattern.test(itemClass)) {
        return entry.category;
      }
    }
  }
  if (baseType) {
    const lower = baseType.trim().toLowerCase();
    const exact = EXACT_BASE_CATEGORY.get(lower) ?? EXACT_BASE_CATEGORY.get(stripBaseSuffixNote(lower));
    if (exact) return exact;
    for (const entry of CLASS_MAP) {
      if (entry.pattern.test(baseType)) {
        return entry.category;
      }
    }
  }
  return 'unknown';
}

function estimateModTier(values: number[], group: string): number {
  const maxVal = values.length > 0 ? Math.max(...values) : 0;
  if (group === 'phys_pct') {
    if (maxVal >= 155) return 1;
    if (maxVal >= 135) return 2;
    if (maxVal >= 110) return 3;
    if (maxVal >= 85) return 4;
    return 5;
  }
  if (group === 'move_speed') {
    if (maxVal >= 35) return 1;
    if (maxVal >= 30) return 2;
    if (maxVal >= 25) return 3;
    return 4;
  }
  if (group === 'max_life') {
    if (maxVal >= 100) return 1;
    if (maxVal >= 85) return 2;
    if (maxVal >= 70) return 3;
    if (maxVal >= 55) return 4;
    return 5;
  }
  if (group === 'ele_res') {
    if (maxVal >= 42) return 1;
    if (maxVal >= 36) return 2;
    if (maxVal >= 30) return 3;
    if (maxVal >= 24) return 4;
    return 5;
  }
  if (group === 'attack_speed' || group === 'cast_speed') {
    if (maxVal >= 22) return 1;
    if (maxVal >= 18) return 2;
    if (maxVal >= 14) return 3;
    return 4;
  }
  if (group === 'lightning_flat' || group === 'cold_flat' || group === 'fire_flat') {
    if (maxVal >= 200) return 1;
    if (maxVal >= 140) return 2;
    if (maxVal >= 90) return 3;
    return 4;
  }
  if (group === 'phys_flat') {
    if (maxVal >= 45) return 1;
    if (maxVal >= 32) return 2;
    if (maxVal >= 22) return 3;
    return 4;
  }
  if (group === 'proj_skills' || group === 'melee_skills' || group === 'spell_skills') {
    if (maxVal >= 4) return 1;
    if (maxVal >= 3) return 2;
    if (maxVal >= 2) return 3;
    return 4;
  }
  if (group === 'crit_chance') {
    if (maxVal >= 4) return 1;
    if (maxVal >= 3) return 2;
    return 3;
  }
  if (maxVal >= 30) return 3;
  return 5;
}

function classifyModLine(
  rawLine: string,
  index: number,
  preset?: BuildReforgePreset,
): ParsedModLine {
  const isFractured = /\(fractured\)|\(분열\)/i.test(rawLine);
  const isRune = /\(rune\)|\(룬\)/i.test(rawLine);
  const cleanText = rawLine
    .replace(/\s*\((implicit|fractured|rune|crafted|enchant|고정|분열|룬|인챈트)\)/gi, '')
    .trim();
  const isGrantedSkill = /^(?:grants\s+skill\s*:|스킬\s*부여\s*:)/i.test(cleanText);
  const isImplicit = /\(implicit\)|\(고정\)|\(enchant\)|\(인챈트\)/i.test(rawLine) || (isGrantedSkill && !isFractured);
  const kind: ParsedModLine['kind'] = isFractured
    ? 'fractured'
    : isImplicit
      ? 'implicit'
      : isRune
        ? 'rune'
        : 'explicit';

  const numbers = (cleanText.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

  let matchedGroup = 'misc';
  let matchedSlot: ParsedModLine['slot'] = 'unknown';

  for (const entry of MOD_POOL) {
    const regex = new RegExp(entry.pattern, 'i');
    if (regex.test(cleanText)) {
      matchedGroup = entry.group;
      matchedSlot = entry.slot;
      break;
    }
  }

  const tier = kind === 'explicit' || kind === 'fractured' ? estimateModTier(numbers, matchedGroup) : null;
  const isCoreForBuild = preset ? preset.desiredGroups.includes(matchedGroup) : false;

  return {
    id: `mod-${index}`,
    text: cleanText,
    kind,
    slot: matchedSlot,
    group: matchedGroup,
    tier,
    isCoreForBuild,
    numericValues: numbers,
  };
}

function parseRarity(line: string): ParsedItem['rarity'] {
  if (/rare|희귀/i.test(line)) return 'Rare';
  if (/magic|마법/i.test(line)) return 'Magic';
  if (/unique|고유/i.test(line)) return 'Unique';
  if (/normal|일반/i.test(line)) return 'Normal';
  if (/currency|화폐/i.test(line)) return 'Currency';
  return 'Unknown';
}

export function parsePoe2ItemText(rawText: string, preset?: BuildReforgePreset): ParsedItem | null {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return null;

  const sections = itemCopyForParsing(normalized)
    .split(/\n-{4,}\n/)
    .map((sec) =>
      sec
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    )
    .filter((lines) => lines.length > 0);

  if (sections.length === 0) return null;

  const header = sections[0];
  let itemClass = '';
  let rarity: ParsedItem['rarity'] = 'Unknown';
  const nameLines: string[] = [];

  for (const line of header) {
    if (/^(Item Class|아이템 종류)\s*:/i.test(line)) {
      itemClass = line.split(':').slice(1).join(':').trim();
    } else if (/^(Rarity|아이템 희귀도|희귀도)\s*:/i.test(line)) {
      rarity = parseRarity(line.slice(line.indexOf(':') + 1).trim());
    } else {
      nameLines.push(line);
    }
  }

  const name = nameLines[0] ?? '미확인 아이템';
  const baseType = nameLines[1] ?? nameLines[0] ?? '미확인 베이스';
  const category = detectItemCategory(itemClass, baseType);

  let itemLevel = 1;
  let itemLevelKnown = false;
  let quality = 0;
  let sockets = 0;
  let corrupted = false;
  let aps = 0;
  const damageLines: string[] = [];

  let modStartIndex = 1;
  for (let i = 1; i < sections.length; i++) {
    const sec = sections[i];
    const joined = sec.join('\n');

    if (/^(Corrupted|타락함)$/i.test(joined.trim())) {
      corrupted = true;
      continue;
    }

    let isMetaSection = false;
    for (const line of sec) {
      if (/^(Item Level|아이템 레벨)\s*:/i.test(line)) {
        const value = line.slice(line.indexOf(':') + 1).trim();
        const parsed = /^\d+$/.test(value) ? Number(value) : Number.NaN;
        if (Number.isSafeInteger(parsed) && parsed > 0) {
          itemLevel = parsed;
          itemLevelKnown = true;
        }
        isMetaSection = true;
      } else if (/^(Quality|퀄리티)\s*:/i.test(line)) {
        quality = Number(line.match(/\d+/)?.[0] ?? 0);
        isMetaSection = true;
      } else if (/^(Sockets|홈)\s*:/i.test(line)) {
        const after = line.split(':')[1] ?? '';
        sockets = (after.match(/[SRGBW]/gi) ?? []).length;
        isMetaSection = true;
      } else if (weaponDamageLabel(line)) {
        damageLines.push(line);
        isMetaSection = true;
      } else if (/^(Attacks per Second|초당 공격 횟수)\s*:/i.test(line)) {
        aps = Number(line.match(/\d+(?:\.\d+)?/)?.[0] ?? 0);
        isMetaSection = true;
      } else if (/^(?:Requirements|요구사항|요구 레벨|Level|레벨|Str|Dex|Int|힘|민첩|지능|Armour|Evasion Rating|Evasion|Energy Shield|Runic Ward|Ward|Spirit|Block chance|방어도|회피|에너지 보호막|룬 수호|정신력|막기 확률|Critical Hit Chance|치명타 명중 확률|Reload Time|재장전 시간|Weapon Range|무기 사거리|Chaos Damage|카오스 피해)\s*:/i.test(line)) {
        isMetaSection = true;
      }
    }

    if (isMetaSection) {
      modStartIndex = i + 1;
    }
  }

  const modSections = sections.slice(modStartIndex).filter((sec) => {
    const txt = sec.join(' ').trim();
    return !/^(Corrupted|타락함|Mirrored|복제됨|Unidentified|미확인|Note:|메모:)/i.test(txt);
  });

  const allRawMods = modSections.flat();
  const mods = allRawMods.map((line, idx) => classifyModLine(line, idx, preset));

  const explicitMods = mods.filter((m) => m.kind === 'explicit' || m.kind === 'fractured');
  const prefixCount = explicitMods.filter((m) => m.slot === 'prefix').length;
  const suffixCount = explicitMods.filter((m) => m.slot === 'suffix').length;
  const hasFractured = mods.some((m) => m.kind === 'fractured');

  const { physical, elemental } = readWeaponDamageProperties(damageLines);
  const physAvg = physical ? (physical.min + physical.max) / 2 : 0;
  const eleAvg = elemental ? (elemental.min + elemental.max) / 2 : 0;
  const physDps = aps > 0 && physAvg > 0 ? Math.round(physAvg * aps) : undefined;
  const eleDps = aps > 0 && eleAvg > 0 ? Math.round(eleAvg * aps) : undefined;
  const totalDps =
    physDps !== undefined || eleDps !== undefined
      ? (physDps ?? 0) + (eleDps ?? 0)
      : undefined;

  return {
    rawText: normalized,
    itemClass: itemClass || 'Unknown',
    category,
    rarity,
    name,
    baseType,
    itemLevel,
    itemLevelKnown,
    quality,
    corrupted,
    hasFractured,
    sockets,
    physDps,
    eleDps,
    totalDps,
    mods,
    prefixCount,
    suffixCount,
  };
}
