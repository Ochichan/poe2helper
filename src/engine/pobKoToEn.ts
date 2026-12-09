import { POE2_ITEM_BASES, POE2_UNIQUE_ITEMS } from '../data/poe2ItemCatalog';

/**
 * Converts the Korean content of the app (modifier lines, base type names, unique names) into the English
 * wording that the Path of Building 2 parser reads. A pattern counts only when `parseItem` of the real
 * PoB2 engine marks the result as supported. A Korean line without a PoB2 equivalent is left unchanged,
 * so PoB2 lists it as not counted.
 */

const HANGUL = /[ㄱ-ㆎ가-힣]/;

export function hasHangul(text: string): boolean {
  return HANGUL.test(text);
}

/** Own property of a table keyed by text that came from a file. Names such as `constructor` find nothing. */
export function ownValue<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/** Longest modifier line the translator reads. Real lines are under 200 characters, and longer text is not a modifier. */
const MAX_MOD_LINE_CHARS = 500;
/** Longest item or base name the translator searches. */
const MAX_NAME_CHARS = 300;

// ---------------------------------------------------------------- modifier lines

type Replacement = string | ((m: RegExpMatchArray) => string);
export type KoModPattern = readonly [RegExp, Replacement];

const SIGNED = '([+-]?)(\\d+(?:\\.\\d+)?)';
const PLAIN = '(\\d+(?:\\.\\d+)?)';

/** The Korean wording writes `+85`, and PoB2 wants the sign kept, with a plus for an unsigned number. */
function signed(sign: string, value: string): string {
  return `${sign === '-' ? '-' : '+'}${value}`;
}

/** Korean numbers may carry thousands separators. */
function noSeparators(text: string): string {
  return text.replace(/(\d),(?=\d{3}\b)/g, '$1');
}

const re = (source: string): RegExp => new RegExp(`^${source}$`);

/** `<ko> +N` becomes `+N to <en>`. */
function flat(ko: string, en: string): KoModPattern {
  return [re(`${ko}\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to ${en}`];
}

/** `<ko> +N%` becomes `+N% to <en>`. */
function percentTo(ko: string, en: string): KoModPattern {
  return [re(`${ko}\\s*${SIGNED}%`), (m) => `${signed(m[1], m[2])}% to ${en}`];
}

/** `<ko> N% 증가` becomes `N% increased <en>`, and `감소` becomes `reduced`. */
function increased(ko: string, en: string): KoModPattern[] {
  return [
    [re(`${ko}\\s*${PLAIN}%\\s*증가`), `$1% increased ${en}`],
    [re(`${ko}\\s*${PLAIN}%\\s*감소`), `$1% reduced ${en}`],
    [re(`${ko}\\s*-${PLAIN}%\\s*증가`), `-$1% increased ${en}`],
  ];
}

/** `<ko> N% 증폭` becomes `N% more <en>`, and `감폭` becomes `less`. */
function more(ko: string, en: string): KoModPattern[] {
  return [
    [re(`${ko}\\s*${PLAIN}%\\s*증폭`), `$1% more ${en}`],
    [re(`${ko}\\s*${PLAIN}%\\s*감폭`), `$1% less ${en}`],
  ];
}

const ELEMENTS: ReadonlyArray<[string, string]> = [
  ['화염', 'Fire'],
  ['냉기', 'Cold'],
  ['번개', 'Lightning'],
  ['카오스', 'Chaos'],
];

const LEVEL_GROUPS: ReadonlyArray<[string, string]> = [
  ['주문', 'Spell'],
  ['공격', 'Attack'],
  ['근접', 'Melee'],
  ['투사체', 'Projectile'],
  ['소환수', 'Minion'],
  ['물리 주문', 'Physical Spell'],
  ['화염 주문', 'Fire Spell'],
  ['냉기 주문', 'Cold Spell'],
  ['번개 주문', 'Lightning Spell'],
  ['카오스 주문', 'Chaos Spell'],
];

const DAMAGE_KINDS: ReadonlyArray<[string, string]> = [
  ['모든', 'Damage'],
  ['물리', 'Physical Damage'],
  ['화염', 'Fire Damage'],
  ['냉기', 'Cold Damage'],
  ['번개', 'Lightning Damage'],
  ['카오스', 'Chaos Damage'],
  ['원소', 'Elemental Damage'],
  ['주문', 'Spell Damage'],
  ['공격', 'Attack Damage'],
  ['소환수', 'Minion Damage'],
  ['범위', 'Area Damage'],
  ['투사체', 'Projectile Damage'],
  ['근접', 'Melee Damage'],
  ['토템', 'Totem Damage'],
  ['지속', 'Damage over Time'],
  ['공격 시 원소', 'Elemental Damage with Attacks'],
];

const WEAPON_DAMAGE: ReadonlyArray<[string, string]> = [
  ['활', 'Bows'],
  ['석궁', 'Crossbows'],
  ['육척봉', 'Quarterstaves'],
  ['창', 'Spears'],
  ['철퇴', 'Maces'],
  ['단검', 'Daggers'],
  ['검', 'Swords'],
  ['도끼', 'Axes'],
  ['마법봉', 'Wands'],
];

const SPEEDS: ReadonlyArray<[string, string]> = [
  ['공격 및 시전 속도', 'Attack and Cast Speed'],
  ['공격 속도', 'Attack Speed'],
  ['시전 속도', 'Cast Speed'],
  ['스킬 속도', 'Skill Speed'],
  ['이동 속도', 'Movement Speed'],
  ['투사체 속도', 'Projectile Speed'],
  ['재사용 대기시간 회복 속도', 'Cooldown Recovery Rate'],
  ['효과 범위', 'Area of Effect'],
  ['스킬 효과 지속시간', 'Skill Effect Duration'],
];

function buildPatterns(): KoModPattern[] {
  const out: KoModPattern[] = [];
  const push = (...entries: KoModPattern[]) => out.push(...entries);

  // Damage added to or converted into other damage.
  for (const [ko, en] of [['물리', 'Physical'], ...ELEMENTS]) {
    push([re(`피해의\\s*${PLAIN}%를?\\s*추가\\s*${ko}\\s*피해로\\s*획득`), `Gain $1% of Damage as Extra ${en} Damage`]);
    push([re(`물리\\s*피해의\\s*${PLAIN}%를?\\s*추가\\s*${ko}\\s*피해로\\s*획득`), `Gain $1% of Physical Damage as Extra ${en} Damage`]);
  }
  push([re(`최대\\s*생명력의\\s*${PLAIN}%를?\\s*추가\\s*최대\\s*에너지\\s*보호막으로\\s*획득`), 'Gain $1% of Maximum Life as Extra Maximum Energy Shield']);
  push([re(`물리\\s*피해의\\s*${PLAIN}%를?\\s*생명력으로\\s*흡수`), 'Leeches $1% of Physical Damage as Life']);
  push([re(`물리\\s*피해의\\s*${PLAIN}%를?\\s*마나로\\s*흡수`), 'Leeches $1% of Physical Damage as Mana']);
  for (const [ko, en] of [...ELEMENTS, ['원소', 'Elemental']]) {
    const plural = en === 'Elemental' ? 'Elemental Resistances' : `${en} Resistance`;
    push([re(`${ko}\\s*저항\\s*${PLAIN}%\\s*관통`), `Damage Penetrates $1% ${plural}`]);
  }
  for (const [ko, en] of [['물리', 'Physical'], ...ELEMENTS]) {
    push([re(`${ko}\\s*피해\\s*${PLAIN}\\s*[~-]\\s*${PLAIN}\\s*추가`), `Adds $1 to $2 ${en} Damage`]);
  }

  // Skill levels and extra projectiles.
  for (const [ko, en] of LEVEL_GROUPS) {
    push([re(`모든\\s*${ko}\\s*스킬\\s*레벨\\s*\\+?${PLAIN}`), `+$1 to Level of all ${en} Skills`]);
  }
  push([re(`모든\\s*스킬\\s*레벨\\s*\\+?${PLAIN}`), '+$1 to Level of all Skills']);
  push([re(`스킬\\s*젬\\s*레벨\\s*\\+?${PLAIN}`), '+$1 to Level of all Skills']);
  push([re('투사체\\s*추가\\s*발사\\s*\\+?1'), 'Skills fire an additional Projectile']);
  push([re(`투사체\\s*추가\\s*발사\\s*\\+?${PLAIN}`), 'Skills fire $1 additional Projectiles']);
  push([re('유탄\\s*추가\\s*발사\\s*\\+?1'), 'Grenade Skills Fire an additional Projectile']);
  push([re(`유탄\\s*추가\\s*발사\\s*\\+?${PLAIN}`), 'Grenade Skills fire $1 additional Projectiles']);

  // Attributes.
  push([re(`모든\\s*능력치\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to all Attributes`]);
  push(...increased('모든\\s*능력치', 'all Attributes'));
  push([re(`힘과\\s*민첩\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to Strength and Dexterity`]);
  push([re(`힘과\\s*지능\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to Strength and Intelligence`]);
  push([re(`민첩과\\s*지능\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to Dexterity and Intelligence`]);
  for (const [ko, en] of [['힘', 'Strength'], ['민첩', 'Dexterity'], ['지능', 'Intelligence']]) {
    push(flat(ko, en), ...increased(ko, en));
  }

  // Life, mana, energy shield, spirit and the defences.
  push(flat('최대\\s*생명력', 'maximum Life'), ...increased('최대\\s*생명력', 'maximum Life'), ...more('최대\\s*생명력', 'maximum Life'));
  push(flat('최대\\s*마나', 'maximum Mana'), ...increased('최대\\s*마나', 'maximum Mana'), ...more('최대\\s*마나', 'maximum Mana'));
  push(flat('최대\\s*에너지\\s*보호막', 'maximum Energy Shield'), ...increased('최대\\s*에너지\\s*보호막', 'maximum Energy Shield'));
  push(...increased('에너지\\s*보호막', 'maximum Energy Shield'));
  push(flat('에너지\\s*보호막', 'Energy Shield'));
  push(flat('정신력', 'Spirit'), ...increased('정신력', 'Spirit'));
  push(flat('방어도', 'Armour'), ...increased('방어도', 'Armour'));
  push(flat('회피(?:\\s*등급)?', 'Evasion Rating'), ...increased('회피(?:\\s*등급)?', 'Evasion Rating'));
  push(flat('룬\\s*수호', 'Runic Ward'), ...increased('룬\\s*수호', 'Runic Ward'));
  push(...increased('방어도[\\s·]*및[\\s·]*회피[\\s·]*및[\\s·]*에너지\\s*보호막', 'Armour, Evasion and Energy Shield'));
  push(...increased('방어도·회피·에너지\\s*보호막', 'Armour, Evasion and Energy Shield'));
  push(...increased('회피\\s*및\\s*에너지\\s*보호막', 'Evasion and Energy Shield'));
  push(...increased('방어도\\s*및\\s*에너지\\s*보호막', 'Armour and Energy Shield'));
  push(...increased('방어도\\s*및\\s*회피', 'Armour and Evasion'));
  push(...increased('굴절\\s*등급', 'Deflection Rating'));
  push(...increased('막기\\s*확률', 'Block chance'), percentTo('막기\\s*확률', 'Block chance'));
  push(flat('기절\\s*한계치', 'Stun Threshold'), ...increased('기절\\s*한계치', 'Stun Threshold'));
  push(...increased('원소\\s*상태\\s*이상\\s*한계치', 'Elemental Ailment Threshold'));

  // Resistances.
  push(percentTo('모든\\s*원소\\s*저항', 'all Elemental Resistances'));
  push(percentTo('최대\\s*모든\\s*원소\\s*저항', 'all maximum Elemental Resistances'));
  for (const [ko, en] of ELEMENTS) {
    push(percentTo(`${ko}\\s*저항`, `${en} Resistance`));
    push(percentTo(`최대\\s*${ko}\\s*저항`, `maximum ${en} Resistance`));
  }

  // Damage.
  for (const [ko, en] of DAMAGE_KINDS) push(...increased(`${ko}\\s*피해`, en === 'Damage' ? 'Damage' : en));
  for (const [ko, en] of WEAPON_DAMAGE) {
    push(...increased(`${ko}\\s*공격\\s*피해`, `Attack Damage with ${en}`));
    push(...increased(`${ko}\\s*피해`, `Damage with ${en}`));
  }
  push([re(`존재\\s*범위\\s*내\\s*아군\\s*피해\\s*${PLAIN}%\\s*증가`), 'Allies in your Presence deal $1% increased Damage']);
  push([re(`소환수\\s*최대\\s*생명력\\s*${PLAIN}%\\s*증가`), 'Minions have $1% increased maximum Life']);
  push([re(`소환수\\s*공격\\s*속도\\s*${PLAIN}%\\s*증가`), '$1% increased Minion Attack Speed']);

  // Speeds, area and duration.
  for (const [ko, en] of SPEEDS) push(...increased(ko.replace(/ /g, '\\s*'), en));

  // Critical hits and accuracy.
  push(...increased('주문\\s*치명타\\s*확률', 'Critical Hit Chance for Spells'));
  push(...increased('공격\\s*치명타\\s*확률', 'Critical Hit Chance for Attacks'));
  push(...increased('치명타\\s*확률', 'Critical Hit Chance'));
  push(percentTo('치명타\\s*(?:피해\\s*보너스|배율)', 'Critical Damage Bonus'));
  push(...increased('치명타\\s*피해\\s*보너스', 'Critical Damage Bonus'));
  push(flat('명중률?', 'Accuracy Rating'), ...increased('명중률?', 'Accuracy Rating'));

  // Regeneration, recharge and flasks.
  push(...increased('마나\\s*재생(?:\\s*속도)?', 'Mana Regeneration Rate'));
  push(...increased('생명력\\s*재생(?:\\s*속도)?', 'Life Regeneration rate'));
  push([re(`초당\\s*생명력\\s*${PLAIN}\\s*재생`), 'Regenerate $1 Life per second']);
  push([re(`초당\\s*마나\\s*${PLAIN}\\s*재생`), 'Regenerate $1 Mana per second']);
  push(...increased('에너지\\s*보호막\\s*재충전\\s*속도', 'Energy Shield Recharge Rate'));
  push([re(`에너지\\s*보호막\\s*재충전\\s*시작\\s*속도\\s*${PLAIN}%\\s*증가`), '$1% faster start of Energy Shield Recharge']);
  push([re(`플라스크\\s*충전\\s*초당\\s*${PLAIN}\\s*획득`), 'Flasks gain $1 charges per Second']);
  push(...increased('플라스크\\s*생명력\\s*회복', 'Life Recovery from Flasks'));
  push(...increased('플라스크\\s*마나\\s*회복', 'Mana Recovery from Flasks'));
  push(...increased('플라스크\\s*효과\\s*지속시간', 'Flask Effect Duration'));
  push(...increased('플라스크\\s*충전\\s*획득', 'Flask Charges gained'));
  push(...increased('아이템\\s*희귀도', 'Rarity of Items found'));

  // Ailments.
  push(...increased('동결\\s*축적', 'Freeze Buildup'));
  push(...increased('점화\\s*강도', 'Ignite Magnitude'));
  push(...increased('유발하는\\s*감전\\s*강도', 'Magnitude of Shock you inflict'));

  return out;
}

/** Patterns from most to least specific. Every pattern is anchored, so the first match wins. */
export const KO_MOD_PATTERNS: ReadonlyArray<KoModPattern> = buildPatterns();

function applyPatterns(line: string): string | null {
  for (const [pattern, replacement] of KO_MOD_PATTERNS) {
    const match = line.match(pattern);
    if (!match) continue;
    return typeof replacement === 'string' ? line.replace(pattern, replacement) : replacement(match);
  }
  return null;
}

function midpoint(low: string, high: string): string {
  return String(Number(((Number(low) + Number(high)) / 2).toFixed(2)));
}

/**
 * Converts one modifier line to the wording PoB2 parses. English input passes through with
 * `translated: false`. A Korean line without a PoB2 equivalent returns unchanged with `translated: false`.
 * A trailing note in parentheses, such as `(암시)`, is dropped because PoB2 has no place for it.
 */
export function translateModLineToPob(line: string): { text: string; translated: boolean } {
  if (!hasHangul(line) || line.length > MAX_MOD_LINE_CHARS) return { text: line, translated: false };
  const trimmed = noSeparators(line.trim().replace(/\s+/g, ' '));
  // A percentage range such as `30~40%` becomes the value PoB2 uses by default, the middle of the range.
  const ranged = trimmed.replace(/(\d+(?:\.\d+)?)\s*~\s*(\d+(?:\.\d+)?)(?=\s*%)/g, (_all, low: string, high: string) => midpoint(low, high));
  const withoutNote = withoutTrailingNote(ranged);
  for (const candidate of withoutNote === ranged ? [ranged] : [ranged, withoutNote]) {
    const english = applyPatterns(candidate);
    if (english !== null) return { text: english, translated: true };
  }
  return { text: line, translated: false };
}

// ---------------------------------------------------------------- base types

/**
 * App placeholders that name a defence type or an item class and not a base. Each maps to a current
 * high-level PoB2 base of that kind. The rest of the Korean base names come from the item catalogue.
 */
const GENERIC_BASES: Readonly<Record<string, string>> = {
  // Weapons and off-hand items.
  '양손 지팡이': 'Permafrost Staff',
  '양손 지팡이 (Staff)': 'Permafrost Staff',
  '쿼터스태프': 'Aegis Quarterstaff',
  '양손 철퇴': 'Ruination Maul',
  '양손 철퇴 (Two Hand Mace)': 'Ruination Maul',
  '한손 철퇴 (Mace)': 'Fortified Hammer',
  '창 (Spear)': 'Grand Spear',
  '활 (Bow)': 'Fanatic Bow',
  '화살통 (Quiver)': 'Visceral Quiver',
  '셉터 (Sceptre)': 'Hallowed Sceptre',
  '타워 실드 (Tower Shield)': 'Tawhoan Tower Shield',
  '버클러': 'Desert Buckler',
  // Armour by defence type: armour, armour/energy shield, energy shield, evasion, evasion/energy shield, armour/evasion.
  '방어도 투구': 'Imperial Greathelm',
  '판금 투구': 'Imperial Greathelm',
  '방어도 · 에너지 보호막 투구': 'Cryptic Crown',
  '에너지 보호막 투구': 'Ancestral Tiara',
  '회피 투구': 'Freebooter Cap',
  '회피 · 에너지 보호막 투구': 'Grinning Mask',
  '방어/회피 투구': 'Gladiatorial Helm',
  '일반 방어도 갑옷': 'Ornate Plate',
  '판금 갑옷': 'Ornate Plate',
  '방어도 · 에너지 보호막 갑옷': 'Seastorm Mantle',
  '에너지 보호막 갑옷': 'Feathered Raiment',
  '에너지 보호막 로브': 'Feathered Raiment',
  '회피 갑옷': 'Corsair Coat',
  '회피 · 에너지 보호막 갑옷': 'Austere Garb',
  '방어/회피 갑옷': 'Thane Mail',
  '방어도 장갑': 'Massive Mitts',
  '판금 장갑': 'Massive Mitts',
  '방어도 · 에너지 보호막 장갑': 'Adherent Cuffs',
  '에너지 보호막 장갑': 'Sirenscale Gloves',
  '회피 장갑': 'Polished Bracers',
  '회피 · 에너지 보호막 장갑': 'Secured Wraps',
  '방어/회피 장갑': 'Blacksteel Gauntlets',
  '판금 장화': 'Tasalian Greaves',
  '방어도 · 에너지 보호막 장화': 'Cryptic Leggings',
  '에너지 보호막 장화': 'Sekhema Sandals',
  '회피 장화': 'Drakeskin Boots',
  '회피 · 에너지 보호막 장화': 'Daggerfoot Shoes',
  '방어/회피 장화': 'Blacksteel Sabatons',
  // Jewellery and belts.
  '목걸이': 'Solar Amulet',
  '루비 반지': 'Ruby Ring',
  '토파즈 반지': 'Topaz Ring',
  '철 반지': 'Iron Ring',
  '허리띠': 'Heavy Belt',
  '크리스탈 허리띠': 'Heavy Belt',
  // Flasks and charms.
  '궁극의 생명력 플라스크': 'Ultimate Life Flask',
  '궁극의 마나 플라스크': 'Ultimate Mana Flask',
  '해동 호신부': 'Thawing Charm',
  '접지 호신부': 'Grounding Charm',
  '자수정 호신부': 'Amethyst Charm',
  '소화 호신부': 'Dousing Charm',
  '석재 호신부': 'Stone Charm',
  '황금 호신부': 'Golden Charm',
};

/** Catalogue base names that are not PoB2 bases, with the PoB2 base they stand for. */
const ENGLISH_BASE_FIXES: Readonly<Record<string, string>> = {
  'Falconer Jacket': "Falconer's Jacket",
};

let koBaseMap: Map<string, string> | null = null;

function koBases(): Map<string, string> {
  if (koBaseMap) return koBaseMap;
  const map = new Map<string, string>();
  for (const base of POE2_ITEM_BASES) {
    const english = ownValue(ENGLISH_BASE_FIXES, base.nameEn) ?? base.nameEn;
    // The catalogue marks 1.0 preview bases with a suffix, and PoB2 has no such base.
    if (base.nameKo.includes('(1.0)')) continue;
    map.set(base.nameKo, english);
  }
  for (const [ko, en] of Object.entries(GENERIC_BASES)) map.set(ko, en);
  koBaseMap = map;
  return map;
}

/** Removes a trailing note such as `(Bow)`. Linear in the length of the text. */
function withoutTrailingNote(name: string): string {
  const trimmed = name.trim();
  if (!trimmed.endsWith(')')) return trimmed;
  const open = trimmed.lastIndexOf('(');
  if (open < 0 || trimmed.slice(open + 1, -1).includes(')')) return trimmed;
  return trimmed.slice(0, open).trim();
}

/** A trailing note such as `(Bow)` is not part of the base name. */
function withoutNote(name: string): string {
  return withoutTrailingNote(name);
}

/**
 * The PoB2 base name for a Korean or English base name, or null for a Korean name the app does not know.
 * An English name passes through, because the app has no list of the roughly 1,800 PoB2 bases. The engine
 * rejects an unknown English name when it reads the item.
 */
export function translateBaseTypeToPob(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return null;
  if (!hasHangul(trimmed)) return ownValue(ENGLISH_BASE_FIXES, trimmed) ?? trimmed;
  const map = koBases();
  return map.get(trimmed) ?? map.get(withoutNote(trimmed)) ?? null;
}

// ---------------------------------------------------------------- uniques

/** Uniques that PoB2 0.5 has, with the base PoB2 gives each. The first group is the item catalogue. */
const POB_UNIQUE_BASES: Readonly<Record<string, string>> = {
  Astramentis: 'Stellar Amulet',
  'Choir of the Storm': 'Jade Amulet',
  'The Everlasting Gaze': 'Azure Amulet',
  Headhunter: 'Heavy Belt',
  Ingenuity: 'Utility Belt',
  'Dream Fragments': 'Sapphire Ring',
  "Ming's Heart": 'Amethyst Ring',
  Polcirkeln: 'Sapphire Ring',
  "Thief's Torment": 'Emerald Ring',
  Temporalis: 'Silk Robe',
  'Morior Invictus': 'Grand Regalia',
  'Cloak of Flame': 'Silk Robe',
  "Kaom's Heart": 'Conqueror Plate',
  'Hand of Wisdom and Action': 'Spiral Wraps',
  "Atziri's Disdain": 'Gold Circlet',
  "Alpha's Howl": 'Armoured Cap',
  Trampletoe: 'Trimmed Greaves',
  'Pillar of the Caged God': 'Long Quarterstaff',
  Widowhail: 'Crude Bow',
  "Mahuxotl's Machination": 'Omen Crest Shield',
  'Rathpith Globe': 'Sacred Focus',
  // Named in the built-in presets and not in the item catalogue.
  'Black Sun Crest': 'Wrapped Greathelm',
  'Titanrot Cataphract': 'Maraketh Cuirass',
  Trenchtimbre: 'Spiked Club',
};

const EXTRA_UNIQUE_NAMES_KO: Readonly<Record<string, string>> = {
  '검은 태양의 관': 'Black Sun Crest',
  '타이탄 부패 갑주': 'Titanrot Cataphract',
  참호목: 'Trenchtimbre',
};

interface UniqueIndex {
  byKo: Map<string, string>;
  /** Lower-case English title to PoB2 title. */
  byEn: Map<string, string>;
}

let uniqueIndex: UniqueIndex | null = null;

function uniques(): UniqueIndex {
  if (uniqueIndex) return uniqueIndex;
  const byKo = new Map<string, string>();
  const byEn = new Map<string, string>();
  for (const unique of POE2_UNIQUE_ITEMS) {
    if (ownValue(POB_UNIQUE_BASES, unique.nameEn) === undefined) continue;
    byKo.set(unique.nameKo, unique.nameEn);
    byEn.set(unique.nameEn.toLowerCase(), unique.nameEn);
  }
  for (const [ko, en] of Object.entries(EXTRA_UNIQUE_NAMES_KO)) {
    byKo.set(ko, en);
    byEn.set(en.toLowerCase(), en);
  }
  uniqueIndex = { byKo, byEn };
  return uniqueIndex;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The PoB2 unique title when an app item is a known unique, else null. An item is a known unique when its
 * Korean name, with any note in parentheses removed, is a catalogue unique, or when its name contains the
 * English title of one.
 */
export function resolveUniqueForPob(nameKo: string, nameEn?: string): string | null {
  const { byKo, byEn } = uniques();
  if (nameEn) {
    const direct = byEn.get(nameEn.trim().toLowerCase());
    if (direct) return direct;
  }
  const trimmed = nameKo.trim();
  if (trimmed.length > MAX_NAME_CHARS) return null;
  const direct = byKo.get(trimmed) ?? byKo.get(withoutNote(trimmed)) ?? byEn.get(trimmed.toLowerCase());
  if (direct) return direct;
  for (const [lower, title] of byEn) {
    // Titles are compared as whole words so a short title cannot match inside another word.
    if (new RegExp(`(?<![A-Za-z'])${escapeRegExp(lower)}(?![A-Za-z])`, 'i').test(trimmed)) return title;
  }
  for (const [ko, title] of byKo) {
    if (trimmed.startsWith(ko) && /^(?:\s|\(|·|\/|$)/.test(trimmed.slice(ko.length))) return title;
  }
  return null;
}

/** The base PoB2 gives a unique, for a title that `resolveUniqueForPob` returned. */
export function pobUniqueBase(title: string): string | null {
  return ownValue(POB_UNIQUE_BASES, title) ?? null;
}
