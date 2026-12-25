import {
  BLOODFORGED_DIRECT_GRANT_SKILLS,
  BLOODFORGED_TRIGGER_SKILLS,
  findBloodforgedDirectByModLine,
  findBloodforgedDirectBySkillName,
  findBloodforgedTriggerByModLine,
  findBloodforgedTriggerBySkillName,
} from '../data/bloodforgedSkills';
import guideGemNames from '../data/guideGemNames.json';
import { POE2_ITEM_BASES, POE2_UNIQUE_ITEMS } from '../data/poe2ItemCatalog';

const HANGUL = /[ㄱ-ㆎ가-힣]/;

export function hasHangul(text: string): boolean {
  return HANGUL.test(text);
}

/** Own property of a table keyed by text that came from a file. Names such as `constructor` find nothing. */
export function ownValue<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

const MAX_MOD_LINE_CHARS = 500;
const MAX_NAME_CHARS = 300;

type Replacement = string | ((m: RegExpMatchArray) => string);
export type KoModPattern = readonly [RegExp, Replacement];

const SIGNED = '([+-]?)(\\d+(?:\\.\\d+)?)';
const PLAIN = '(\\d+(?:\\.\\d+)?)';

function signed(sign: string, value: string): string {
  return `${sign === '-' ? '-' : '+'}${value}`;
}

function noSeparators(text: string): string {
  return text.replace(/(\d),(?=\d{3}\b)/g, '$1');
}

const re = (source: string): RegExp => new RegExp(`^${source}$`);

function flat(ko: string, en: string): KoModPattern {
  return [re(`${ko}\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to ${en}`];
}

function percentTo(ko: string, en: string): KoModPattern {
  return [re(`${ko}\\s*${SIGNED}%`), (m) => `${signed(m[1], m[2])}% to ${en}`];
}

function increased(ko: string, en: string): KoModPattern[] {
  return [
    [re(`${ko}\\s*${PLAIN}%\\s*증가`), `$1% increased ${en}`],
    [re(`${ko}\\s*${PLAIN}%\\s*감소`), `$1% reduced ${en}`],
    [re(`${ko}\\s*-${PLAIN}%\\s*증가`), `-$1% increased ${en}`],
  ];
}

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
  ['물리 주문', 'Physical Spell'],
  ['화염 주문', 'Fire Spell'],
  ['냉기 주문', 'Cold Spell'],
  ['번개 주문', 'Lightning Spell'],
  ['카오스 주문', 'Chaos Spell'],
  ['주문', 'Spell'],
  ['공격', 'Attack'],
  ['근접', 'Melee'],
  ['투사체', 'Projectile'],
  ['소환수', 'Minion'],
  ['물리', 'Physical'],
  ['화염', 'Fire'],
  ['냉기', 'Cold'],
  ['번개', 'Lightning'],
  ['카오스', 'Chaos'],
  ['원소', 'Elemental'],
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
    push([re(`공격\\s*시\\s*${ko}\\s*피해\\s*${PLAIN}\\s*[~-]\\s*${PLAIN}\\s*추가`), `Adds $1 to $2 ${en} Damage to Attacks`]);
    push([re(`주문\\s*시\\s*${ko}\\s*피해\\s*${PLAIN}\\s*[~-]\\s*${PLAIN}\\s*추가`), `Adds $1 to $2 ${en} Damage to Spells`]);
    push([re(`${ko}\\s*피해\\s*${PLAIN}\\s*[~-]\\s*${PLAIN}\\s*추가`), `Adds $1 to $2 ${en} Damage`]);
  }

  for (const [ko, en] of LEVEL_GROUPS) {
    push([re(`모든\\s*${ko}\\s*스킬\\s*레벨\\s*\\+?${PLAIN}`), `+$1 to Level of all ${en} Skills`]);
  }
  push([re(`모든\\s*스킬\\s*레벨\\s*\\+?${PLAIN}`), '+$1 to Level of all Skills']);
  push([re(`스킬\\s*젬\\s*레벨\\s*\\+?${PLAIN}`), '+$1 to Level of all Skills']);
  push([re('투사체\\s*추가\\s*발사\\s*\\+?1'), 'Skills fire an additional Projectile']);
  push([re(`투사체\\s*추가\\s*발사\\s*\\+?${PLAIN}`), 'Skills fire $1 additional Projectiles']);
  push([re('유탄\\s*추가\\s*발사\\s*\\+?1'), 'Grenade Skills Fire an additional Projectile']);
  push([re(`유탄\\s*추가\\s*발사\\s*\\+?${PLAIN}`), 'Grenade Skills fire $1 additional Projectiles']);

  push([re(`모든\\s*능력치\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to all Attributes`]);
  push(...increased('모든\\s*능력치', 'all Attributes'));
  push([re(`힘과\\s*민첩\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to Strength and Dexterity`]);
  push([re(`힘과\\s*지능\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to Strength and Intelligence`]);
  push([re(`민첩과\\s*지능\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to Dexterity and Intelligence`]);
  for (const [ko, en] of [['힘', 'Strength'], ['민첩', 'Dexterity'], ['지능', 'Intelligence']]) {
    push(flat(ko, en), ...increased(ko, en));
  }

  push(
    flat('(?:최대\\s*생명력|생명력\\s*최대치)', 'maximum Life'),
    ...increased('(?:최대\\s*생명력|생명력\\s*최대치)', 'maximum Life'),
    ...more('(?:최대\\s*생명력|생명력\\s*최대치)', 'maximum Life'),
  );
  push(
    flat('(?:최대\\s*마나|마나\\s*최대치)', 'maximum Mana'),
    ...increased('(?:최대\\s*마나|마나\\s*최대치)', 'maximum Mana'),
    ...more('(?:최대\\s*마나|마나\\s*최대치)', 'maximum Mana'),
  );
  push(
    flat('(?:최대\\s*에너지\\s*보호막|에너지\\s*보호막\\s*최대치)', 'maximum Energy Shield'),
    ...increased('(?:최대\\s*에너지\\s*보호막|에너지\\s*보호막\\s*최대치)', 'maximum Energy Shield'),
  );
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
  push(...increased('(?:굴절\\s*등급|튕겨내기\\s*평점)', 'Deflection Rating'));
  push(...increased('막기\\s*확률', 'Block chance'), percentTo('막기\\s*확률', 'Block chance'));
  push(flat('기절\\s*한계치', 'Stun Threshold'), ...increased('기절\\s*한계치', 'Stun Threshold'));
  push(...increased('원소\\s*상태\\s*이상\\s*한계치', 'Elemental Ailment Threshold'));

  push(percentTo('모든\\s*원소\\s*저항', 'all Elemental Resistances'));
  push(percentTo('최대\\s*모든\\s*원소\\s*저항', 'all maximum Elemental Resistances'));
  for (const [ko, en] of ELEMENTS) {
    push(percentTo(`${ko}\\s*저항`, `${en} Resistance`));
    push(percentTo(`최대\\s*${ko}\\s*저항`, `maximum ${en} Resistance`));
  }

  for (const [ko, en] of DAMAGE_KINDS) push(...increased(`${ko}\\s*피해`, en === 'Damage' ? 'Damage' : en));
  for (const [ko, en] of WEAPON_DAMAGE) {
    push(...increased(`${ko}\\s*공격\\s*피해`, `Attack Damage with ${en}`));
    push(...increased(`${ko}\\s*피해`, `Damage with ${en}`));
  }
  push([re(`존재\\s*범위\\s*내\\s*아군\\s*피해\\s*${PLAIN}%\\s*증가`), 'Allies in your Presence deal $1% increased Damage']);
  push([re(`소환수\\s*최대\\s*생명력\\s*${PLAIN}%\\s*증가`), 'Minions have $1% increased maximum Life']);
  push([re(`소환수\\s*공격\\s*속도\\s*${PLAIN}%\\s*증가`), '$1% increased Minion Attack Speed']);

  for (const [ko, en] of SPEEDS) push(...increased(ko.replace(/ /g, '\\s*'), en));

  push(...increased('주문\\s*치명타\\s*확률', 'Critical Hit Chance for Spells'));
  push(...increased('공격\\s*치명타\\s*확률', 'Critical Hit Chance for Attacks'));
  push(percentTo('치명타\\s*명중\\s*확률', 'Critical Hit Chance'));
  push(...increased('치명타\\s*(?:명중\\s*)?확률', 'Critical Hit Chance'));
  push(percentTo('주문\\s*치명타\\s*(?:피해\\s*보너스|배율)', 'Critical Damage Bonus for Spells'));
  push(percentTo('공격\\s*치명타\\s*(?:피해\\s*보너스|배율)', 'Critical Damage Bonus for Attacks'));
  push(percentTo('치명타\\s*(?:피해\\s*보너스|배율)', 'Critical Damage Bonus'));
  push(...increased('치명타\\s*피해\\s*보너스', 'Critical Damage Bonus'));
  push(flat('명중률?', 'Accuracy Rating'), ...increased('명중률?', 'Accuracy Rating'));

  push(...increased('마나\\s*재생(?:\\s*속도)?', 'Mana Regeneration Rate'));
  push(...increased('생명력\\s*재생(?:\\s*속도)?', 'Life Regeneration rate'));
  push([re(`초당\\s*최대\\s*생명력의\\s*${PLAIN}%\\s*재생`), 'Regenerate $1% of Life per second']);
  push([re(`초당\\s*생명력\\s*${PLAIN}\\s*재생`), 'Regenerate $1 Life per second']);
  push([re(`초당\\s*마나\\s*${PLAIN}\\s*재생`), 'Regenerate $1 Mana per second']);
  push([re(`적\\s*처치\\s*시\\s*생명력\\s*${PLAIN}\\s*획득`), 'Gain $1 Life per Enemy Killed']);
  push([re(`적\\s*처치\\s*시\\s*마나\\s*${PLAIN}\\s*획득`), 'Gain $1 Mana per Enemy Killed']);
  push([re(`공격\\s*명중\\s*시\\s*생명력\\s*${PLAIN}\\s*획득`), 'Gain $1 Life per Enemy Hit with Attacks']);
  push([re(`공격\\s*명중\\s*시\\s*마나\\s*${PLAIN}\\s*획득`), 'Gain $1 Mana per Enemy Hit with Attacks']);
  push(...increased('에너지\\s*보호막\\s*재충전\\s*속도', 'Energy Shield Recharge Rate'));
  push([re(`에너지\\s*보호막\\s*재충전\\s*시작\\s*속도\\s*${PLAIN}%\\s*증가`), '$1% faster start of Energy Shield Recharge']);
  push([re(`소환수\\s*공격\\s*및\\s*시전\\s*속도\\s*${PLAIN}%\\s*증가`), '$1% increased Minion Attack and Cast Speed']);
  push([re(`소환수\\s*시전\\s*속도\\s*${PLAIN}%\\s*증가`), '$1% increased Minion Cast Speed']);
  push([re(`소환수\\s*치명타\\s*피해\\s*보너스\\s*${SIGNED}%`), (m) => `Minions have ${signed(m[1], m[2])}% to Critical Damage Bonus`]);
  push([re(`공격\\s*시\\s*물리\\s*피해의\\s*${PLAIN}%를?\\s*생명력으로\\s*흡수`), 'Leeches $1% of Physical Damage as Life']);
  push([re(`공격\\s*시\\s*물리\\s*피해의\\s*${PLAIN}%를?\\s*마나로\\s*흡수`), 'Leeches $1% of Physical Damage as Mana']);
  push(...increased('생명력\\s*회복\\s*속도', 'Life Recovery rate'));
  push([re(`마나\\s*소모량\\s*${PLAIN}%\\s*감소`), '$1% reduced Mana Cost of Skills']);
  push([re(`스킬\\s*마나\\s*소모\\s*${PLAIN}%\\s*감소`), '$1% reduced Mana Cost of Skills']);
  push([re(`플라스크\\s*충전\\s*초당\\s*${PLAIN}\\s*획득`), 'Flasks gain $1 charges per Second']);
  push(...increased('플라스크\\s*생명력\\s*회복', 'Life Recovery from Flasks'));
  push(...increased('플라스크\\s*마나\\s*회복', 'Mana Recovery from Flasks'));
  push(...increased('플라스크\\s*효과\\s*지속시간', 'Flask Effect Duration'));
  push(...increased('플라스크\\s*충전\\s*획득', 'Flask Charges gained'));
  push(...increased('(?:발견하는\\s*)?아이템\\s*희귀도', 'Rarity of Items found'));
  push(...increased('획득하는\\s*골드', 'Gold found'));
  push(...increased('빛\\s*반경', 'Light Radius'));
  push([re(`능력치\\s*요구사항\\s*${PLAIN}%\\s*감소`), '$1% reduced Attribute Requirements']);

  push(...increased('동결\\s*축적', 'Freeze Buildup'));
  push(...increased('기절\\s*축적', 'Stun Buildup'));
  push(...increased('기절\\s*지속시간', 'Stun Duration'));
  push(...increased('점화\\s*확률', 'Chance to Ignite'));
  push(...increased('감전\\s*확률', 'Chance to Shock'));
  push(...increased('출혈\\s*확률', 'Chance to Bleed'));
  push(...increased('중독\\s*확률', 'Chance to Poison'));
  push(...increased('원소\\s*상태\\s*이상\\s*확률', 'Elemental Ailment Chance'));
  push(...increased('점화\\s*강도', 'Ignite Magnitude'));
  push(...increased('유발하는\\s*감전\\s*강도', 'Magnitude of Shock you inflict'));
  push(...increased('유발하는\\s*출혈\\s*강도', 'Magnitude of Bleeding you inflict'));
  push(...increased('유발하는\\s*중독\\s*강도', 'Magnitude of Poison you inflict'));
  push(...increased('상태\\s*이상\\s*지속시간', 'Ailment Duration on Enemies'));
  push([re(`소환수\\s*모든\\s*원소\\s*저항\\s*${SIGNED}%`), (m) => `Minions have ${signed(m[1], m[2])}% to all Elemental Resistances`]);
  push([re(`소환수\\s*치명타\\s*확률\\s*${PLAIN}%\\s*증가`), 'Minions have $1% increased Critical Hit Chance']);

  // PoE2 1.0.1 Bloodmarked & shield/focus/weapon mods
  push([re(`소환\\s*가능한\\s*토템\\s*최대치\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to maximum number of Summoned Totems`]);
  push([re(`최대\\s*막기\\s*확률\\s*${SIGNED}%`), (m) => `${signed(m[1], m[2])}% to maximum Block chance`]);
  push([re(`플레이어에\\s*대한\\s*명중의\\s*치명타\\s*피해\\s*보너스\\s*${PLAIN}%\\s*감소`), 'Hits against you have $1% reduced Critical Damage Bonus']);
  push([re(`모든\\s*함성\\s*스킬\\s*젬\\s*레벨\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to Level of all Warcry Skill Gems`]);
  push([re(`모든\\s*바람\\s*스킬\\s*젬\\s*레벨\\s*${SIGNED}`), (m) => `${signed(m[1], m[2])} to Level of all Wind Skill Gems`]);
  push([re(`스킬의\\s*점유\\s*효율\\s*${PLAIN}%\\s*증가`), '$1% increased Reservation Efficiency of Skills']);
  push([re('치명타\\s*시\\s*마무리\\s*타격\\s*가능'), 'Critical Strikes have Culling Strike']);
  push([re('냉각에\\s*면역'), 'Immune to Chill']);
  push([re('동결될\\s*수\\s*없음'), 'Cannot be Frozen']);
  push([re('타락한\\s*피가\\s*플레이어에게\\s*유발될\\s*수\\s*없음'), 'Corrupted Blood cannot be inflicted on you']);
  push([re('물리\\s*주문\\s*명중이\\s*출혈\\s*유발'), 'Physical Spell Hits inflict Bleeding']);
  push([re('타격이\\s*방사\\s*피해를\\s*줌'), 'Strikes deal Splash Damage']);
  push([re('함성이\\s*실명\\s*유발'), 'Warcries inflict Blind']);

  return out;
}

let koSkillNameMap: Map<string, string> | null = null;
function koSkillNames(): Map<string, string> {
  if (koSkillNameMap) return koSkillNameMap;
  const map = new Map<string, string>();
  for (const [en, ko] of Object.entries(guideGemNames as Record<string, string>)) {
    const key = ko.trim().toLowerCase();
    if (key && !map.has(key)) map.set(key, en);
  }
  for (const entry of BLOODFORGED_TRIGGER_SKILLS) {
    map.set(entry.grantedSkillNameKo.toLowerCase(), entry.grantedSkillNameEn);
    for (const alias of entry.aliasesKo ?? []) map.set(alias.toLowerCase(), entry.grantedSkillNameEn);
  }
  for (const entry of BLOODFORGED_DIRECT_GRANT_SKILLS) {
    map.set(entry.grantedSkillNameKo.toLowerCase(), entry.grantedSkillNameEn);
  }
  // Common innate wand/staff/sceptre granted skills in Korean client
  const extra: ReadonlyArray<readonly [string, string]> = [
    ['마나 흡수', 'Mana Drain'],
    ['영혼 흡수', 'Soul Drain'],
    ['전력 질주', 'Sprint'],
    ['불꽃의 벽', 'Flame Wall'],
    ['동결 파편', 'Freezing Shards'],
    ['번개 화살', 'Lightning Bolt'],
    ['혼돈의 화살', 'Chaos Bolt'],
    ['뼈 폭발', 'Bone Blast'],
    ['불안정한 시체', 'Volatile Dead'],
    ['해골 전사', 'Skeletal Warrior'],
    ['악의', 'Malice'],
    ['규율', 'Discipline'],
    ['불의 순수함', 'Purity of Fire'],
    ['얼음의 순수함', 'Purity of Ice'],
    ['번개의 순수함', 'Purity of Lightning'],
    ['신성화', 'Consecrate'],
  ];
  for (const [ko, en] of extra) {
    if (!map.has(ko.toLowerCase())) map.set(ko.toLowerCase(), en);
  }
  koSkillNameMap = map;
  return map;
}

function translateBloodforgedOrGrantedLine(candidate: string): string | null {
  const direct = findBloodforgedDirectByModLine(candidate);
  if (direct) return direct.modLineEn;
  const trigger = findBloodforgedTriggerByModLine(candidate);
  if (trigger) {
    const norm = candidate.replace(/\s+/g, ' ').trim().toLowerCase();
    const idx = trigger.modLinesKo.findIndex((ko) => ko.toLowerCase() === norm);
    return trigger.modLinesEn[idx >= 0 ? idx : 0] ?? trigger.modLinesEn[0];
  }
  const grantWithLevel = candidate.match(/^스킬\s*부여\s*:\s*(?:(\d+)\s*레벨|레벨\s*(\d+))\s+(.+?)(?:\s*스킬)?$/);
  if (grantWithLevel) {
    const level = grantWithLevel[1] ?? grantWithLevel[2];
    const rawSkill = grantWithLevel[3].trim();
    const enSkill =
      findBloodforgedTriggerBySkillName(rawSkill)?.grantedSkillNameEn
      ?? findBloodforgedDirectBySkillName(rawSkill)?.grantedSkillNameEn
      ?? koSkillNames().get(rawSkill.toLowerCase())
      ?? (!hasHangul(rawSkill) ? rawSkill : null);
    if (enSkill) return `Grants Skill: Level ${level} ${enSkill}`;
  }
  const grantBare = candidate.match(/^스킬\s*부여\s*:\s*(.+?)(?:\s*스킬)?$/);
  if (grantBare) {
    const rawSkill = grantBare[1].trim();
    const enSkill =
      findBloodforgedDirectBySkillName(rawSkill)?.grantedSkillNameEn
      ?? findBloodforgedTriggerBySkillName(rawSkill)?.grantedSkillNameEn
      ?? koSkillNames().get(rawSkill.toLowerCase())
      ?? (!hasHangul(rawSkill) ? rawSkill : null);
    if (enSkill) return `Grants Skill: ${enSkill}`;
  }
  return null;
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

export function translateModLineToPob(line: string): { text: string; translated: boolean } {
  if (!hasHangul(line) || line.length > MAX_MOD_LINE_CHARS) return { text: line, translated: false };
  const trimmed = noSeparators(line.trim().replace(/\s+/g, ' '));
  // A percentage range such as `30~40%` becomes the value PoB2 uses by default, the middle of the range.
  const ranged = trimmed.replace(/(\d+(?:\.\d+)?)\s*~\s*(\d+(?:\.\d+)?)(?=\s*%)/g, (_all, low: string, high: string) => midpoint(low, high));
  const withoutNote = withoutTrailingNote(ranged);
  for (const candidate of withoutNote === ranged ? [ranged] : [ranged, withoutNote]) {
    const special = translateBloodforgedOrGrantedLine(candidate);
    if (special !== null) return { text: special, translated: true };
    const english = applyPatterns(candidate);
    if (english !== null) return { text: english, translated: true };
  }
  return { text: line, translated: false };
}

/** Fallback high-level PoB2 bases for generic Korean class labels. */
const GENERIC_BASES: Readonly<Record<string, string>> = {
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
  '목걸이': 'Solar Amulet',
  '루비 반지': 'Ruby Ring',
  '토파즈 반지': 'Topaz Ring',
  '철 반지': 'Iron Ring',
  '허리띠': 'Heavy Belt',
  '크리스탈 허리띠': 'Heavy Belt',
  '궁극의 생명력 플라스크': 'Ultimate Life Flask',
  '궁극의 마나 플라스크': 'Ultimate Mana Flask',
  '해동 호신부': 'Thawing Charm',
  '접지 호신부': 'Grounding Charm',
  '자수정 호신부': 'Amethyst Charm',
  '소화 호신부': 'Dousing Charm',
  '석재 호신부': 'Stone Charm',
  '황금 호신부': 'Golden Charm',
  '숙련된 이중시위 활': 'Gemini Bow',
  '이중시위 활': 'Dualstring Bow',
  // Official 1.0 Kakao client caster/weapon base spellings (used when pasting Bloodmarked weapons).
  '조율된 마법봉': 'Attuned Wand',
  '휘발성 마법봉': 'Volatile Wand',
  '흡수 마법봉': 'Siphoning Wand',
  '뼈 마법봉': 'Bone Wand',
  '결투 마법봉': 'Duelling Wand',
  '재의 지팡이': 'Ashen Staff',
  '전압 지팡이': 'Voltaic Staff',
  '화염식물 지팡이': 'Pyrophyte Staff',
  '혹한의 지팡이': 'Gelid Staff',
  '수확 지팡이': 'Reaping Staff',
  '고딕 육척봉': 'Gothic Quarterstaff',
  '갈라진 탑 방패': 'Splintered Tower Shield',
  '사슴뿔 집중구': 'Antler Focus',
};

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

function withoutTrailingNote(name: string): string {
  const trimmed = name.trim();
  if (!trimmed.endsWith(')')) return trimmed;
  const open = trimmed.lastIndexOf('(');
  if (open < 0 || trimmed.slice(open + 1, -1).includes(')')) return trimmed;
  return trimmed.slice(0, open).trim();
}

function withoutNote(name: string): string {
  return withoutTrailingNote(name);
}

export function translateBaseTypeToPob(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return null;
  if (!hasHangul(trimmed)) return ownValue(ENGLISH_BASE_FIXES, trimmed) ?? trimmed;
  const map = koBases();
  return map.get(trimmed) ?? map.get(withoutNote(trimmed)) ?? null;
}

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

export function pobUniqueBase(title: string): string | null {
  return ownValue(POB_UNIQUE_BASES, title) ?? null;
}
