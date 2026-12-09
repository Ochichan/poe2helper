import type {
  EquippedGearSlot,
  LinkExpansionStep,
  Pob2ActiveSkill,
  Pob2BuildState,
  Pob2CalcReport,
  Pob2GemsData,
  Pob2NodePowerEntry,
  Pob2SocketableItem,
  Pob2SocketablesData,
  Pob2SupportGem,
  Pob2TreeData,
  SkillLinkSetup,
  SupportRecommendation,
} from '../types/pob2';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import { isStatLineActive, resistPenaltyPct, resolveBuildConfig } from './buildConfigEngine';

export interface StatAccumulator {
  str: number;
  dex: number;
  int: number;
  incStrPct: number;
  incDexPct: number;
  incIntPct: number;
  flatLife: number;
  incLifePct: number;
  moreLifeMult: number;
  flatEs: number;
  incEsPct: number;
  flatArmour: number;
  incArmourPct: number;
  flatEvasion: number;
  incEvasionPct: number;
  deflectPct: number;
  runicWard: number;
  eleResPct: number;
  fireResPct: number;
  maxEleResBonus: number;
  chaosResPct: number;
  maxChaosResBonus: number;
  spirit: number;
  incSpiritPct: number;
  incDmgPct: number;
  moreDmgMult: number;
  incSpeedPct: number;
  moreSpeedMult: number;
  critChanceIncPct: number;
  critChanceMoreMult: number;
  flatCritBonusPct: number;
  critMultiPct: number;
  penPct: number;
  extraDmgPct: number;
  flatAddMin: number;
  flatAddMax: number;
  skillLevelBonus: number;
}

export function createEmptyAccumulator(): StatAccumulator {
  return {
    str: 0,
    dex: 0,
    int: 0,
    incStrPct: 0,
    incDexPct: 0,
    incIntPct: 0,
    flatLife: 0,
    incLifePct: 0,
    moreLifeMult: 1,
    flatEs: 0,
    incEsPct: 0,
    flatArmour: 0,
    incArmourPct: 0,
    flatEvasion: 0,
    incEvasionPct: 0,
    deflectPct: 0,
    runicWard: 0,
    eleResPct: 0,
    fireResPct: 0,
    maxEleResBonus: 0,
    chaosResPct: 0,
    maxChaosResBonus: 0,
    spirit: 0,
    incSpiritPct: 0,
    incDmgPct: 0,
    moreDmgMult: 1,
    incSpeedPct: 0,
    moreSpeedMult: 1,
    critChanceIncPct: 0,
    critChanceMoreMult: 1,
    flatCritBonusPct: 0,
    critMultiPct: 0,
    penPct: 0,
    extraDmgPct: 0,
    flatAddMin: 0,
    flatAddMax: 0,
    skillLevelBonus: 0,
  };
}

function addScaledAccumulator(target: StatAccumulator, delta: StatAccumulator, mult: number): void {
  target.str += delta.str * mult;
  target.dex += delta.dex * mult;
  target.int += delta.int * mult;
  target.incStrPct += delta.incStrPct * mult;
  target.incDexPct += delta.incDexPct * mult;
  target.incIntPct += delta.incIntPct * mult;
  target.flatLife += delta.flatLife * mult;
  target.incLifePct += delta.incLifePct * mult;
  target.flatEs += delta.flatEs * mult;
  target.incEsPct += delta.incEsPct * mult;
  target.flatArmour += delta.flatArmour * mult;
  target.incArmourPct += delta.incArmourPct * mult;
  target.flatEvasion += delta.flatEvasion * mult;
  target.incEvasionPct += delta.incEvasionPct * mult;
  target.deflectPct += delta.deflectPct * mult;
  target.runicWard += delta.runicWard * mult;
  target.eleResPct += delta.eleResPct * mult;
  target.fireResPct += delta.fireResPct * mult;
  target.maxEleResBonus += delta.maxEleResBonus * mult;
  target.chaosResPct += delta.chaosResPct * mult;
  target.maxChaosResBonus += delta.maxChaosResBonus * mult;
  target.spirit += delta.spirit * mult;
  target.incSpiritPct += delta.incSpiritPct * mult;
  target.incDmgPct += delta.incDmgPct * mult;
  target.incSpeedPct += delta.incSpeedPct * mult;
  target.critChanceIncPct += delta.critChanceIncPct * mult;
  target.flatCritBonusPct += delta.flatCritBonusPct * mult;
  target.critMultiPct += delta.critMultiPct * mult;
  target.penPct += delta.penPct * mult;
  target.extraDmgPct += delta.extraDmgPct * mult;
  target.flatAddMin += delta.flatAddMin * mult;
  target.flatAddMax += delta.flatAddMax * mult;
  target.skillLevelBonus += delta.skillLevelBonus;
  if (delta.moreLifeMult !== 1) target.moreLifeMult *= 1 + (delta.moreLifeMult - 1) * mult;
  if (delta.moreDmgMult !== 1) target.moreDmgMult *= 1 + (delta.moreDmgMult - 1) * mult;
  if (delta.moreSpeedMult !== 1) target.moreSpeedMult *= 1 + (delta.moreSpeedMult - 1) * mult;
  if (delta.critChanceMoreMult !== 1) target.critChanceMoreMult *= 1 + (delta.critChanceMoreMult - 1) * mult;
}

type StatLineSubject = 'player' | 'minion' | 'totem' | 'ally' | 'enemy';

/**
 * Determine which entity a PoE 2 stat line applies to so non-player stats
 * (Minions, Companions, Totems, Allies, Enemies) never leak into player defenses
 * or unrelated player skill DPS.
 */
export function classifyStatLineSubject(rawLine: string): StatLineSubject {
  const trimmed = rawLine.trim();
  if (!trimmed) return 'player';

  // Hostile / enemy-scoped lines (e.g. "Enemies Frozen by you have -8% to Cold Resistance",
  // "Enemies affected by your Hazards Recently have 25% reduced Armour", "Hits against you have ...")
  if (
    /^(?:(?:cursed|burning|frozen|shocked|ignited|chilled|blinded|pinned)\s+)?(?:enemies|monsters?)\b/i.test(trimmed) ||
    /^hits\s+against\s+you\b/i.test(trimmed) ||
    /\bdamage\s+of\s+enemies\s+hitting\s+you\b/i.test(trimmed) ||
    /^(?:(?:저주받은|불타는|동결된|감전된|점화된|냉각된|실명된)\s*)?(?:적(?:이|은|의|에게)?|몬스터(?:가|는|의)?|당신에게\s*가해지는\s*명중)(?:\s|$)/.test(
      trimmed,
    )
  ) {
    return 'enemy';
  }

  // Minion / Companion-scoped lines (keep player-subject conditionals like
  // "10% increased Armour... while your Companion is in your Presence" as 'player')
  if (
    /^(?:minions?|companions?)\b/i.test(trimmed) ||
    /^(?:소환수|동반자)(?:의|는|가|에게)?(?:\s|$)/.test(trimmed) ||
    /\b(?:minion|companion)\s+(?:maximum\s+)?(?:life|energy\s+shield|armour|evasion|resistances?|damage|attack|cast|skill|critical)/i.test(
      trimmed,
    ) ||
    /(?:소환수|동반자)(?:의)?\s*(?:최대\s*)?(?:생명력|에너지\s*보호막|방어도|회피|원소\s*저항|화염\s*저항|냉기\s*저항|번개\s*저항|카오스\s*저항|저항|피해|공격|시전|치명타|스킬)/.test(
      trimmed,
    )
  ) {
    return 'minion';
  }

  // Totem-scoped lines (keep player-subject conditionals like "25% increased Damage while you have a Totem" as 'player')
  if (
    /^(?:totems?|(?:spells|attacks|skills)\s+(?:cast|used)\s+by\s+totems?)\b/i.test(trimmed) ||
    /^(?:토템(?:의|은|이|이\s*사용하는)?)(?:\s|$)/.test(trimmed) ||
    /\btotem\s+(?:maximum\s+)?(?:life|energy\s+shield|armour|evasion|resistances?|damage|attack|cast|skill|critical)/i.test(
      trimmed,
    ) ||
    /토템(?:의)?\s*(?:최대\s*)?(?:생명력|에너지\s*보호막|방어도|회피|원소\s*저항|화염\s*저항|냉기\s*저항|번개\s*저항|카오스\s*저항|저항|피해|공격|시전|치명타|스킬)/.test(
      trimmed,
    )
  ) {
    return 'totem';
  }

  // Allies-only lines (in PoE 2 you do not count as your own Ally;
  // lines starting with "While you... you and Allies..." stay 'player')
  if (/^allies\b/i.test(trimmed) || /^(?:존재\s*범위\s*내\s*)?아군(?:의|은|이|에게)?(?:\s|$)/.test(trimmed)) {
    return 'ally';
  }

  return 'player';
}

/**
 * Parse a real PoE 2 English or Korean stat string from passive nodes, jewels, runes, soul cores, or gear.
 */
export function applyStatLine(
  rawLine: string,
  acc: StatAccumulator,
  opts: {
    isPassiveTree?: boolean;
    rule10ZeroTreeCrit?: boolean;
    isAttackSkill?: boolean;
    isMinionSkill?: boolean;
    isTotemSkill?: boolean;
  } = {},
): void {
  const line = rawLine.trim();
  if (!line) return;
  const lower = line.toLowerCase();
  const subject = classifyStatLineSubject(line);

  // Enemy-scoped debuffs / enemy stats never apply directly to player stats
  if (subject === 'enemy') return;

  const isPlayerLine = subject === 'player';
  const allowOffense =
    isPlayerLine ||
    (subject === 'minion' && opts.isMinionSkill !== false) ||
    (subject === 'totem' && opts.isTotemSkill !== false) ||
    (subject === 'ally' &&
      (opts.isMinionSkill === true ||
        opts.isTotemSkill === true ||
        (opts.isMinionSkill === undefined && opts.isTotemSkill === undefined)));

  const isPerScaling =
    /\bper\s+(?:\d+\s+)?(?:item|spirit|strength|dexterity|intelligence|armour|evasion|energy\s+shield|summoned\s+totem|idol|minion)\b/i.test(
      line,
    ) || /\bfor\s+each\b/i.test(line);

  // Player-only core stats & defenses: NEVER accept Minion / Companion / Totem / Ally lines!
  if (isPlayerLine) {
    // Attributes (flat + percentage increased)
    const allAttr = line.match(/\+?(\d+)\s+to\s+all\s+attributes/i) || line.match(/모든\s*능력치\s*\+(\d+)/);
    if (allAttr) {
      const v = Number(allAttr[1]);
      acc.str += v;
      acc.dex += v;
      acc.int += v;
    } else {
      const strM = line.match(/\+?(\d+)\s+to\s+strength/i) || line.match(/힘\s*\+(\d+)/);
      if (strM) acc.str += Number(strM[1]);
      const dexM = line.match(/\+?(\d+)\s+to\s+dexterity/i) || line.match(/민첩\s*\+(\d+)/);
      if (dexM) acc.dex += Number(dexM[1]);
      const intM = line.match(/\+?(\d+)\s+to\s+intelligence/i) || line.match(/지능\s*\+(\d+)/);
      if (intM) acc.int += Number(intM[1]);
    }
    const incAllAttrM =
      line.match(/(-?\d+)%\s+increased\s+(?:all\s+)?attributes/i) || line.match(/모든\s*능력치\s*(-?\d+)%\s*증가/);
    if (incAllAttrM) {
      const v = Number(incAllAttrM[1]);
      acc.incStrPct += v;
      acc.incDexPct += v;
      acc.incIntPct += v;
    } else {
      const incStrM = line.match(/(-?\d+)%\s+increased\s+strength/i) || line.match(/힘\s*(-?\d+)%\s*증가/);
      if (incStrM) acc.incStrPct += Number(incStrM[1]);
      const incDexM = line.match(/(-?\d+)%\s+increased\s+dexterity/i) || line.match(/민첩\s*(-?\d+)%\s*증가/);
      if (incDexM) acc.incDexPct += Number(incDexM[1]);
      const incIntM = line.match(/(-?\d+)%\s+increased\s+intelligence/i) || line.match(/지능\s*(-?\d+)%\s*증가/);
      if (incIntM) acc.incIntPct += Number(incIntM[1]);
    }

    // Life & ES
    const flatLifeM = line.match(/([+-]?\d+)\s+to\s+maximum\s+life/i) || line.match(/최대\s*생명력\s*([+-]?\d+)/);
    if (flatLifeM && !isPerScaling) acc.flatLife += Number(flatLifeM[1]);

    const incLifeM = line.match(/(-?\d+)%\s+increased\s+maximum\s+life/i) || line.match(/최대\s*생명력\s*(-?\d+)%\s*증가/);
    if (incLifeM) acc.incLifePct += Number(incLifeM[1]);

    const moreLifeM = line.match(/(\d+)%\s+more\s+maximum\s+life/i) || line.match(/최대\s*생명력\s*(\d+)%\s*증폭/);
    if (moreLifeM) acc.moreLifeMult *= 1 + Number(moreLifeM[1]) / 100;

    const flatEsM =
      line.match(/([+-]?\d+)\s+to\s+maximum\s+energy\s+shield/i) || line.match(/최대\s*에너지\s*보호막\s*([+-]?\d+)/);
    if (flatEsM && !isPerScaling) acc.flatEs += Number(flatEsM[1]);

    // Armour / Evasion / Energy Shield (handles single AND combined hybrid defense mods!)
    const flatArmM = line.match(/([+-]?\d+)\s+to\s+armour/i);
    if (flatArmM && !lower.includes('applies') && !isPerScaling) acc.flatArmour += Number(flatArmM[1]);

    const flatEvaM = line.match(/([+-]?\d+)\s+to\s+evasion\s+rating/i);
    if (flatEvaM && !isPerScaling) acc.flatEvasion += Number(flatEvaM[1]);

    const isSlotScopedDef = /\bfrom\s+equipped\b/i.test(line);
    const hybridDefM = line.match(
      /(-?\d+)%\s+increased\s+((?:armour|evasion(?:\s+rating)?|(?:maximum\s+)?energy\s+shield)(?:(?:\s*,\s*|\s+and\s+)(?:armour|evasion(?:\s+rating)?|(?:maximum\s+)?energy\s+shield))*)/i,
    );
    if (hybridDefM && !isSlotScopedDef) {
      const val = Number(hybridDefM[1]);
      const body = hybridDefM[2].toLowerCase();
      if (body.includes('armour')) acc.incArmourPct += val;
      if (body.includes('evasion')) acc.incEvasionPct += val;
      if (body.includes('energy shield')) acc.incEsPct += val;
    } else if (!isSlotScopedDef) {
      const incEsKo = line.match(/(?:최대\s*)?에너지\s*보호막\s*(-?\d+)%\s*증가/);
      if (incEsKo) acc.incEsPct += Number(incEsKo[1]);
      const incArmKo = line.match(/방어도\s*(-?\d+)%\s*증가/);
      if (incArmKo) acc.incArmourPct += Number(incArmKo[1]);
      const incEvaKo = line.match(/회피\s*(-?\d+)%\s*증가/);
      if (incEvaKo) acc.incEvasionPct += Number(incEvaKo[1]);
    }

    const deflM =
      line.match(/\+?(\d+)%\s+(?:chance\s+to\s+deflect|to\s+deflect)/i) || line.match(/굴절(?:\s*확률)?\s*\+?(\d+)%/);
    if (deflM) acc.deflectPct += Number(deflM[1]);

    const wardM = line.match(/([+-]?\d+)\s+to\s+runic\s+ward/i) || line.match(/룬\s*수호\s*([+-]?\d+)/);
    if (wardM) acc.runicWard += Number(wardM[1]);

    // Resistances (+Maximum Resistance & All / Single Elemental / Chaos)
    const maxEleResM = line.match(/([+-]?\d+)%\s+to\s+maximum\s+(?:all\s+)?elemental\s+resistances?/i);
    if (maxEleResM) {
      acc.maxEleResBonus += Number(maxEleResM[1]);
    } else {
      const allEleM =
        line.match(/([+-]?\d+)%\s+to\s+all\s+elemental\s+resistances/i) ||
        line.match(/모든\s*원소\s*저항\s*([+-]?\d+)%/);
      if (allEleM) {
        acc.eleResPct += Number(allEleM[1]);
      } else if (!lower.includes('maximum')) {
        const singleEle =
          line.match(/([+-]?\d+)%\s+to\s+(fire|cold|lightning)\s+resistance/i) ||
          line.match(/(화염|냉기|번개)\s*저항\s*([+-]?\d+)%/);
        if (singleEle) {
          const isKo = singleEle[1] === '화염' || singleEle[1] === '냉기' || singleEle[1] === '번개';
          const val = Number(isKo ? singleEle[2] : singleEle[1]);
          acc.eleResPct += val / 3;
          if ((isKo && singleEle[1] === '화염') || (!isKo && singleEle[2].toLowerCase() === 'fire')) {
            acc.fireResPct += val;
          }
        }
      }
    }
    const maxChaosResM = line.match(/([+-]?\d+)%\s+to\s+maximum\s+chaos\s+resistance/i);
    if (maxChaosResM) {
      acc.maxChaosResBonus += Number(maxChaosResM[1]);
    } else if (!lower.includes('maximum')) {
      const chaosM =
        line.match(/([+-]?\d+)%\s+to\s+chaos\s+resistance/i) || line.match(/카오스\s*저항\s*([+-]?\d+)%/);
      if (chaosM) acc.chaosResPct += Number(chaosM[1]);
    }

    // Spirit
    const spiritM = line.match(/\+?(\d+)\s+to\s+(?:maximum\s+)?spirit/i) || line.match(/정신력\s*\+(\d+)/);
    if (spiritM) acc.spirit += Number(spiritM[1]);
    const incSpiritM =
      line.match(/(-?\d+)%\s+increased\s+(?:maximum\s+)?spirit/i) || line.match(/정신력\s*(-?\d+)%\s*증가/);
    if (incSpiritM && !isPerScaling) acc.incSpiritPct += Number(incSpiritM[1]);
  }

  if (!allowOffense) return;

  // Skill Level Bonuses (+X to Level of ... Skills)
  const lvlM =
    line.match(/\+(\d+)\s+to\s+level\s+of\s+(?:all\s+)?(?:[\w\s]+\s+)?(?:skills|skill\s+gems|main\s+skill)/i) ||
    line.match(/(?:모든\s*)?(?:주문|공격|근접|투사체|소환수|주력)?\s*스킬\s*(?:젬\s*)?레벨\s*\+(\d+)/);
  if (lvlM) {
    acc.skillLevelBonus += Number(lvlM[1]);
  }

  // Flat Added Damage
  const addRange =
    line.match(/adds\s+(\d+)\s+to\s+(\d+)\s+(?:physical|fire|cold|lightning|chaos)\s+damage/i) ||
    line.match(/(?:물리|화염|냉기|번개|카오스)\s*피해\s*(\d+)~(\d+)\s*추가/);
  if (addRange) {
    acc.flatAddMin += Number(addRange[1]);
    acc.flatAddMax += Number(addRange[2]);
  }

  // Gain as Extra Damage
  const extraM = line.match(/gain\s+(\d+)%\s+of\s+(?:[\w\s]+\s+)?damage\s+as\s+extra/i);
  if (extraM) acc.extraDmgPct += Number(extraM[1]);

  // Penetration
  const penM = line.match(/penetrates?\s+(\d+)%\s+(?:elemental|fire|cold|lightning|chaos)/i);
  if (penM) acc.penPct += Number(penM[1]);

  // Critical Chance (1.0 rule: passive tree crit chance disabled when rule10ZeroTreeCrit is ON!)
  const critIncM =
    line.match(/(-?\d+)%\s+increased\s+(?:[\w\s]+\s+)?critical\s+(?:hit|strike)\s+chance/i) ||
    line.match(/치명타\s*(?:명중\s*)?확률\s*(\d+)%\s*증가/);
  if (critIncM) {
    if (!(opts.isPassiveTree && opts.rule10ZeroTreeCrit)) {
      acc.critChanceIncPct += Number(critIncM[1]);
    }
  }

  // Critical Damage Bonus / Multiplier
  const critMultiM =
    line.match(/\+?(-?\d+)%\s+(?:to|increased)\s+critical\s+(?:damage\s+bonus|strike\s+multiplier)/i) ||
    line.match(/치명타\s*피해\s*보너스\s*\+?(\d+)%/);
  if (critMultiM) acc.critMultiPct += Number(critMultiM[1]);

  // Attack / Cast / Skill Speed
  const speedIncM =
    line.match(/(-?\d+)%\s+increased\s+(?:attack\s+and\s+cast|attack|cast|skill)\s+speed/i) ||
    line.match(/(?:공격\s*및\s*시전|공격|시전)\s*속도\s*(-?\d+)%\s*증가/);
  if (speedIncM && !lower.includes('movement') && !line.includes('이동')) {
    const isAtkMod = (lower.includes('attack') && !lower.includes('cast')) || (line.includes('공격') && !line.includes('시전'));
    const isCastMod = (lower.includes('cast') && !lower.includes('attack')) || (line.includes('시전') && !line.includes('공격'));
    if (
      opts.isAttackSkill === undefined ||
      (!isAtkMod && !isCastMod) ||
      (isAtkMod && opts.isAttackSkill) ||
      (isCastMod && !opts.isAttackSkill)
    ) {
      acc.incSpeedPct += Number(speedIncM[1]);
    }
  }

  // Generic Increased Damage (spell / attack / elemental / physical / chaos / minion / area / projectile / melee)
  const incDmgM =
    line.match(/(-?\d+)%\s+increased\s+(?:(?:spell|attack|elemental|physical|lightning|cold|fire|chaos|minion|area|projectile|melee|bow|crossbow|quarterstaff|spear|dagger|trap|critical)\s+)*damage/i) ||
    line.match(/(?:물리|원소|주문|공격|소환수|카오스|화염|냉기|번개|범위|투사체|모든)?\s*피해\s*(-?\d+)%\s*증가/);
  if (incDmgM && !isPerScaling && !lower.includes('taken') && !lower.includes('critical damage') && !line.includes('치명타 피해') && !lower.includes('ailment')) {
    const isSpellOnly = (lower.includes('spell damage') && !lower.includes('attack')) || (line.includes('주문 피해') && !line.includes('공격'));
    const isAttackOnly = (lower.includes('attack damage') && !lower.includes('spell')) || (line.includes('공격 피해') && !line.includes('주문'));
    if (
      opts.isAttackSkill === undefined ||
      (!isSpellOnly && !isAttackOnly) ||
      (isAttackOnly && opts.isAttackSkill) ||
      (isSpellOnly && !opts.isAttackSkill)
    ) {
      acc.incDmgPct += Number(incDmgM[1]);
    }
  }

  // More / Less Damage
  const moreDmgM = line.match(/(\d+)%\s+more\s+(?:[\w\s]+\s+)?damage/i);
  if (moreDmgM && !lower.includes('taken') && !lower.includes('stun') && !lower.includes('ailment') && Number(moreDmgM[1]) <= 60) {
    acc.moreDmgMult *= 1 + Number(moreDmgM[1]) / 100;
  }
  const lessDmgM = line.match(/(\d+)%\s+less\s+(?:[\w\s]+\s+)?damage/i);
  if (lessDmgM && !lower.includes('taken') && !lower.includes('stun') && !lower.includes('ailment') && Number(lessDmgM[1]) <= 60) {
    acc.moreDmgMult *= Math.max(0.25, 1 - Number(lessDmgM[1]) / 100);
  }
}

/**
 * BFS shortest path from any currently allocated node (or class/ascendancy start) to targetId.
 */
export function findShortestPassivePath(
  tree: Pob2TreeData,
  allocatedIds: Set<string>,
  targetId: string,
  classStartId: string,
  ascStartId: string | null,
): string[] {
  const target = tree.nodes[targetId];
  if (!target) return [];
  if (allocatedIds.has(targetId)) return [targetId];

  const isTargetAsc = Boolean(target.asc);
  const seeds: string[] = [];

  for (const id of allocatedIds) {
    const n = tree.nodes[id];
    if (!n) continue;
    if (isTargetAsc ? n.asc === target.asc : !n.asc) {
      seeds.push(id);
    }
  }

  if (seeds.length === 0) {
    if (isTargetAsc && ascStartId && tree.nodes[ascStartId]) {
      seeds.push(ascStartId);
    } else if (!isTargetAsc && tree.nodes[classStartId]) {
      seeds.push(classStartId);
    }
  }
  if (seeds.length === 0) return [targetId];

  const parent = new Map<string, string | null>();
  const queue: string[] = [];
  for (const s of seeds) {
    parent.set(s, null);
    queue.push(s);
  }

  let head = 0;
  let found = false;
  while (head < queue.length) {
    const curr = queue[head++];
    if (curr === targetId) {
      found = true;
      break;
    }
    const currNode = tree.nodes[curr];
    if (!currNode) continue;
    for (const nextId of currNode.adj) {
      if (parent.has(nextId)) continue;
      const nextNode = tree.nodes[nextId];
      if (!nextNode) continue;
      // Keep BFS inside main tree for main nodes, or inside matching ascendancy for asc nodes
      if (isTargetAsc ? nextNode.asc !== target.asc : Boolean(nextNode.asc)) continue;
      parent.set(nextId, curr);
      queue.push(nextId);
    }
  }

  if (!found) return [];

  const path: string[] = [];
  let cur: string | null = targetId;
  while (cur !== null) {
    if (!allocatedIds.has(cur)) path.push(cur);
    cur = parent.get(cur) ?? null;
  }
  path.reverse();
  return path;
}

/**
 * After unallocating a node, prune any downstream nodes disconnected from classStartId / ascStartId.
 */
export function removeNodeAndPruneOrphans(
  tree: Pob2TreeData,
  allocatedIds: string[],
  removeId: string,
  classStartId: string,
  ascStartId: string | null,
): string[] {
  if (removeId === classStartId || removeId === ascStartId) return allocatedIds;
  const remaining = new Set(allocatedIds.filter((id) => id !== removeId));
  const keep = new Set<string>();

  const bfsKeep = (seedId: string | null, isAsc: boolean) => {
    if (!seedId || !remaining.has(seedId) || !tree.nodes[seedId]) return;
    const q = [seedId];
    keep.add(seedId);
    let head = 0;
    while (head < q.length) {
      const curr = q[head++];
      const node = tree.nodes[curr];
      if (!node) continue;
      for (const nextId of node.adj) {
        if (keep.has(nextId) || !remaining.has(nextId)) continue;
        const next = tree.nodes[nextId];
        if (!next) continue;
        if (isAsc ? !next.asc : Boolean(next.asc)) continue;
        keep.add(nextId);
        q.push(nextId);
      }
    }
  };

  bfsKeep(classStartId, false);
  bfsKeep(ascStartId, true);

  return allocatedIds.filter((id) => keep.has(id));
}

/**
 * Find allocated small & notable nodes geometrically inside a Jewel Socket's radius (for Time-Lost / Against the Darkness).
 */
export function findAllocatedNodesInRadius(
  tree: Pob2TreeData,
  allocatedSet: Set<string>,
  socketNodeId: string,
  radius: number,
): { smallCount: number; notableCount: number; nodeIds: string[] } {
  const socket = tree.nodes[socketNodeId];
  if (!socket || radius <= 0) return { smallCount: 0, notableCount: 0, nodeIds: [] };
  const r2 = radius * radius;
  let smallCount = 0;
  let notableCount = 0;
  const nodeIds: string[] = [];

  for (const id of allocatedSet) {
    if (id === socketNodeId) continue;
    const n = tree.nodes[id];
    if (!n || n.asc) continue;
    const dx = n.x - socket.x;
    const dy = n.y - socket.y;
    if (dx * dx + dy * dy <= r2) {
      nodeIds.push(id);
      if (n.kind === 'small') smallCount++;
      else if (n.kind === 'notable') notableCount++;
    }
  }
  return { smallCount, notableCount, nodeIds };
}

/**
 * Resolve compatible mods of a Rune / Soul Core / Talisman when socketed into a specific gear slot.
 */
export function getSocketableModsForGearSlot(item: Pob2SocketableItem, slot: EquippedGearSlot): string[] {
  for (const key of slot.runeSlotKeys) {
    if (item.slots[key] && item.slots[key].length > 0) {
      return item.slots[key];
    }
  }
  const firstKey = Object.keys(item.slots)[0];
  return firstKey ? item.slots[firstKey] : [];
}

export function isSocketableCompatibleWithSlot(item: Pob2SocketableItem, slot: EquippedGearSlot): boolean {
  return slot.runeSlotKeys.some((k) => Boolean(item.slots[k]?.length));
}

/**
 * Compute spell or attack skill base average hit & actions/sec for a given skill setup and accumulated stats.
 */
function computeSkillDpsFromSetup(
  skill: Pob2ActiveSkill,
  setup: SkillLinkSetup,
  activeSupports: Pob2SupportGem[],
  baseAcc: StatAccumulator,
  weapon: EquippedGearSlot,
  enemyResPct: number,
  unarmedQuarterstaff = false,
  enemyDamageTakenIncPct = 0,
): {
  dps: number;
  avgHit: number;
  actionsPerSec: number;
  effectiveCritChancePct: number;
  effectiveCritMultiPct: number;
  totalMoreMult: number;
  totalIncDmgPct: number;
  totalPenPct: number;
  totalExtraDmgPct: number;
  manaCostPerCast: number;
  effectiveGemLevel: number;
} {
  const effectiveGemLevel = Math.min(35, Math.max(1, setup.gemLevel + baseAcc.skillLevelBonus));
  const levelDiff = effectiveGemLevel - 20;

  // Support gem cumulative stats
  let supMoreDmg = 1;
  let supIncDmg = 0;
  let supMoreSpeed = 1;
  let supIncSpeed = 0;
  let supCritInc = 0;
  let supCritMore = 1;
  let supCritMulti = 0;
  let supPen = 0;
  let supExtra = 0;
  let supManaMult = 1;
  let disableCrits = false;

  for (const sup of activeSupports) {
    supMoreDmg *= Math.max(0.25, 1 + sup.moreDmgPct / 100);
    supIncDmg += sup.incDmgPct;
    supMoreSpeed *= Math.max(0.35, 1 + sup.moreSpeedPct / 100);
    supIncSpeed += sup.incSpeedPct;
    supCritInc += sup.critChancePct;
    supCritMore *= Math.max(0.2, 1 + sup.critChanceMorePct / 100);
    supCritMulti += sup.critMultiPct;
    supPen += sup.penPct;
    supExtra += sup.extraDmgPct;
    supManaMult *= Math.max(0.5, sup.manaMult / 100);
    if (
      sup.id === 'SupportControlledDestructionPlayer' ||
      sup.desc.toLowerCase().includes('preventing them from dealing critical hits')
    ) {
      disableCrits = true;
    }
  }

  // Quality bonus (typical PoE 2: +1% increased damage or +0.5% more per 1% quality)
  const qualityIncPct = Math.round(setup.quality * 1.0);

  let rawBaseAvg = 0;
  let baseSpeed = 1 / Math.max(0.2, skill.castTime);
  let baseCrit = skill.baseCrit;

  if (skill.isAttack) {
    if (unarmedQuarterstaff) {
      // Hollow Palm Technique: base unarmed physical damage scales with Quarterstaff attack skill gem level
      const unarmedScale = Math.pow(1.08, levelDiff);
      const wMin = 155 * unarmedScale + baseAcc.flatAddMin;
      const wMax = 235 * unarmedScale + baseAcc.flatAddMax;
      const skillMultPct = (skill.dmgMultLv20 || 210) * Math.pow(1.06, levelDiff);
      rawBaseAvg = ((wMin + wMax) / 2) * (skillMultPct / 100);
      baseSpeed = 1.4;
      baseCrit = 5;
    } else {
      const wMin = (weapon.physMin ?? 110) + (weapon.eleMin ?? 45) + baseAcc.flatAddMin;
      const wMax = (weapon.physMax ?? 210) + (weapon.eleMax ?? 95) + baseAcc.flatAddMax;
      const skillMultPct = (skill.dmgMultLv20 || 210) * Math.pow(1.06, levelDiff);
      rawBaseAvg = ((wMin + wMax) / 2) * (skillMultPct / 100);
      baseSpeed = weapon.attacksPerSec ?? 1.45;
      baseCrit = weapon.weaponCritPct ?? skill.baseCrit;
    }
  } else {
    // Spell / Minion base scaling: ~11.5% exponential per gem level around Lv 20
    const lvlScale = Math.pow(1.115, levelDiff);
    const sMin = (skill.baseMinLv20 || 420) * lvlScale + baseAcc.flatAddMin * 0.85;
    const sMax = (skill.baseMaxLv20 || 720) * lvlScale + baseAcc.flatAddMax * 0.85;
    rawBaseAvg = (sMin + sMax) / 2;
  }

  const totalIncDmgPct = Math.max(0, baseAcc.incDmgPct + supIncDmg + qualityIncPct);
  const totalMoreMult = baseAcc.moreDmgMult * supMoreDmg;
  const totalExtraDmgPct = Math.max(0, baseAcc.extraDmgPct + supExtra);
  const totalPenPct = baseAcc.penPct + supPen;

  const effectiveEnemyRes = Math.max(-50, Math.min(75, enemyResPct - totalPenPct));
  const resMult = 1 - effectiveEnemyRes / 100;

  const effectiveCritChancePct = disableCrits
    ? 0
    : Math.min(
        100,
        Math.max(
          0,
          (baseCrit * (1 + (baseAcc.critChanceIncPct + supCritInc) / 100) + baseAcc.flatCritBonusPct) *
            baseAcc.critChanceMoreMult *
            supCritMore,
        ),
      );
  // PoE 2 base crit damage bonus is +100% (2.0x total)
  const effectiveCritMultiPct = Math.max(100, 200 + baseAcc.critMultiPct + supCritMulti);
  const critAvgMult = 1 + (effectiveCritChancePct / 100) * (effectiveCritMultiPct / 100 - 1);

  const actionsPerSec = Math.max(
    0.2,
    baseSpeed * (1 + (baseAcc.incSpeedPct + supIncSpeed) / 100) * baseAcc.moreSpeedMult * supMoreSpeed,
  );

  const avgHit = rawBaseAvg * (1 + totalIncDmgPct / 100) * totalMoreMult * (1 + totalExtraDmgPct / 100) * resMult * critAvgMult * (1 + enemyDamageTakenIncPct / 100);
  const dps = avgHit * actionsPerSec;
  const manaCostPerCast = Math.round(skill.manaCost * Math.pow(1.05, levelDiff) * supManaMult);

  return {
    dps: Math.round(dps),
    avgHit: Math.round(avgHit),
    actionsPerSec: Math.round(actionsPerSec * 100) / 100,
    effectiveCritChancePct: Math.round(effectiveCritChancePct * 10) / 10,
    effectiveCritMultiPct: Math.round(effectiveCritMultiPct),
    totalMoreMult: Math.round(totalMoreMult * 100) / 100,
    totalIncDmgPct: Math.round(totalIncDmgPct),
    totalPenPct: Math.round(totalPenPct),
    totalExtraDmgPct: Math.round(totalExtraDmgPct),
    manaCostPerCast: Math.max(0, manaCostPerCast),
    effectiveGemLevel,
  };
}

const LINK_ORB_NAMES: Record<2 | 3 | 4 | 5 | 6, string> = {
  2: '2링크 (보조 1홈)',
  3: '기본 3링크 (보조 2홈)',
  4: '하급 쥬얼러 · 4링크 (3홈)',
  5: '상급 쥬얼러 · 5링크 (4홈)',
  6: '완벽한 쥬얼러 · 6링크 (5홈)',
};

/**
 * Full unified PoB2 build calculation engine:
 * Passive Tree (4,903 nodes) + Jewel Sockets (incl. Time-Lost Radius) + 10 Gear Slots + 305 Runes/Soul Cores + Active Skill & 2~6L Support Scaling.
 */
export function calculatePob2Build(
  tree: Pob2TreeData,
  gemsData: Pob2GemsData,
  socketablesData: Pob2SocketablesData,
  state: Pob2BuildState,
): Pob2CalcReport {
  const cls = tree.classes.find((c) => c.id === state.classId) ?? tree.classes[0];
  const activeSetup = state.skills.find((s) => s.id === state.activeSkillSetupId) ?? state.skills[0] ?? null;
  const activeSkill =
    (activeSetup ? gemsData.activeSkills.find((g) => g.id === activeSetup.activeSkillId) : null) ??
    gemsData.activeSkills[0] ??
    null;

  const isAttackSkill = activeSkill ? activeSkill.isAttack : false;
  const isMinionSkill = activeSkill ? activeSkill.tags.includes('minion') : false;
  const isTotemSkill = activeSkill ? activeSkill.tags.includes('totem') : false;
  const acc = createEmptyAccumulator();
  const config = resolveBuildConfig(state.config);
  const conditions = config.conditions;
  let conditionalLinesSkipped = 0;
  const isLineActive = (line: string): boolean => conditions === null || isStatLineActive(line, conditions);

  // Base class attributes + level life + PoE 2 campaign resistance penalty
  acc.str += cls?.baseStr ?? 10;
  acc.dex += cls?.baseDex ?? 10;
  acc.int += cls?.baseInt ?? 10;
  acc.flatLife += 28 + state.level * 12;
  acc.flatLife += config.quest.life;
  acc.spirit += config.quest.spirit;
  const penaltyPct = resistPenaltyPct(config.resistPenaltyActs, state.level);
  acc.eleResPct += penaltyPct;
  // A single-element resistance line adds a third to the elemental total, and fire also feeds the fire-share rule.
  acc.eleResPct += config.quest.fireResPct / 3;
  acc.fireResPct += config.quest.fireResPct;
  acc.eleResPct += config.quest.coldResPct / 3;
  acc.eleResPct += config.quest.lightningResPct / 3;

  const allocatedSet = new Set(state.allocatedNodeIds);
  let allocatedPassiveCount = 0;
  let allocatedAscendancyCount = 0;

  // 1. Passive Tree 4,903-node real stat aggregation
  let hasChaosInoculation = false;
  let doubleChaosRes = false;
  let hasHollowPalm = false;
  let hollowPalmCritPer = 0;
  let hollowPalmCritDiv = 10;
  let hollowPalmSpeedPer = 0;
  let hollowPalmSpeedDiv = 75;
  let timeLostRadiusMult = 1;
  let esAddedToArmourPct = 0;
  let fireResSharePct = 0;
  let doubleHelmGloveBootEva = false;
  let halveBodyEva = false;
  let focusBonusScale = 1;
  let armourPerSpirit = 0;
  let armourPerStr = 0;
  let strLifePerPoint = 2;
  let smallPassiveEffectPct = 0;
  let persistentBuffResMult = 1;
  let defendArmourMult = 1;
  let maxPhysMitRatioCap = 0.9;
  let deflectFromArmourPct = 0;
  let armourToElePct = 0;
  let incBlockPct = 0;
  let maxBlockBonus = 0;
  let incDmgPerLowestAttr: Array<{ pct: number; div: number }> = [];
  let incDmgPerStr: Array<{ pct: number; div: number; spellOnly: boolean }> = [];
  const slotIncBonuses: Array<{
    pct: number;
    stat: 'armour' | 'evasion' | 'es';
    slotId: 'helmet' | 'body_armour' | 'gloves' | 'boots' | 'offhand';
  }> = [];
  const slotCrossScalings: Array<{
    target: 'evasion' | 'es' | 'armour' | 'life';
    amount: number;
    divisor: number;
    sourceStat: 'es' | 'evasion' | 'armour';
    slotId: 'helmet' | 'body_armour' | 'gloves' | 'boots';
  }> = [];

  const collectDerivedRule = (raw: string, ownerNodeId?: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (classifyStatLineSubject(trimmed) !== 'player') return;
    if (/^maximum life is 1$/i.test(trimmed) || /immune to chaos damage/i.test(trimmed)) {
      hasChaosInoculation = true;
    }
    if (/^chaos resistance is doubled$/i.test(trimmed)) {
      doubleChaosRes = true;
    }
    if (/can attack as though using a quarterstaff while both of your hand slots are empty/i.test(trimmed)) {
      hasHollowPalm = true;
    }
    const hpCritM = trimmed.match(
      /\+?(\d+(?:\.\d+)?)%\s+to\s+critical\s+hit\s+chance\s+per\s+(\d+)\s+item\s+energy\s+shield\s+on\s+equipped\s+armour/i,
    );
    if (hpCritM) {
      hollowPalmCritPer = Number(hpCritM[1]);
      hollowPalmCritDiv = Number(hpCritM[2]);
    }
    const hpSpeedM = trimmed.match(
      /(\d+(?:\.\d+)?)%\s+more\s+attack\s+speed\s+per\s+(\d+)\s+item\s+evasion\s+on\s+equipped\s+armour/i,
    );
    if (hpSpeedM) {
      hollowPalmSpeedPer = Number(hpSpeedM[1]);
      hollowPalmSpeedDiv = Number(hpSpeedM[2]);
    }
    const tlRadM = trimmed.match(/non-unique\s+time-lost\s+jewels\s+have\s+(\d+)%\s+increased\s+radius/i);
    if (tlRadM) timeLostRadiusMult += Number(tlRadM[1]) / 100;

    const esArmM = trimmed.match(/(\d+)%\s+of\s+your\s+current\s+energy\s+shield\s+is\s+added\s+to\s+your\s+armour/i);
    if (esArmM) esAddedToArmourPct += Number(esArmM[1]);

    const fireShareM = trimmed.match(
      /modifiers\s+to\s+fire\s+resistance\s+also\s+grant\s+cold\s+and\s+lightning\s+resistance\s+at\s+(\d+)%\s+of\s+their\s+value/i,
    );
    if (fireShareM) fireResSharePct += Number(fireShareM[1]);

    if (/evasion\s+rating\s+from\s+equipped\s+helmet,\s*gloves\s+and\s+boots\s+is\s+doubled/i.test(trimmed)) {
      doubleHelmGloveBootEva = true;
    }
    if (/evasion\s+rating\s+from\s+equipped\s+body\s+armour\s+is\s+halved/i.test(trimmed)) {
      halveBodyEva = true;
    }
    const focusRedM = trimmed.match(/(\d+)%\s+reduced\s+bonuses\s+gained\s+from\s+equipped\s+focus/i);
    if (focusRedM) focusBonusScale *= Math.max(0, 1 - Number(focusRedM[1]) / 100);

    if (ownerNodeId) {
      const connArmM = trimmed.match(
        /\+?(\d+)\s+to\s+armour\s+for\s+each\s+connected\s+notable\s+passive\s+skill\s+allocated/i,
      );
      if (connArmM) {
        const adjNotables = (tree.nodes[ownerNodeId]?.adj ?? []).filter(
          (adjId) =>
            allocatedSet.has(adjId) &&
            (tree.nodes[adjId]?.kind === 'notable' || tree.nodes[adjId]?.kind === 'ascNotable'),
        ).length;
        acc.flatArmour += adjNotables * Number(connArmM[1]);
      }
    }

    const armSpiritM = trimmed.match(/\+?(\d+)\s+to\s+armour\s+per\s+(\d+)\s+spirit/i);
    if (armSpiritM) armourPerSpirit += Number(armSpiritM[1]) / Math.max(1, Number(armSpiritM[2]));

    const armStrM = trimmed.match(/\+?(\d+)\s+to\s+armour\s+per\s+strength/i);
    if (armStrM) armourPerStr += Number(armStrM[1]);

    const dmgStrM = trimmed.match(/(\d+)%\s+increased\s+(spell\s+)?damage\s+per\s+(\d+)\s+strength/i);
    if (dmgStrM) {
      incDmgPerStr.push({ pct: Number(dmgStrM[1]), div: Number(dmgStrM[3]), spellOnly: Boolean(dmgStrM[2]) });
    }

    if (/inherent\s+life\s+granted\s+by\s+strength\s+is\s+halved/i.test(trimmed)) {
      strLifePerPoint = 1;
    }

    const smallEffM = trimmed.match(/(\d+)%\s+increased\s+effect\s+of\s+small\s+passive\s+skills/i);
    if (smallEffM) smallPassiveEffectPct += Number(smallEffM[1]);

    const buffResM = trimmed.match(/persistent\s+buffs\s+have\s+(\d+)%\s+less\s+reservation/i);
    if (buffResM) persistentBuffResMult *= Math.max(0.1, 1 - Number(buffResM[1]) / 100);

    const defArmM = trimmed.match(/^defend\s+with\s+(\d+)%\s+of\s+armour$/i);
    if (defArmM) defendArmourMult = Math.max(defendArmourMult, Number(defArmM[1]) / 100);

    const maxPhysM = trimmed.match(/maximum\s+physical\s+damage\s+reduction\s+is\s+(\d+)%/i);
    if (maxPhysM) maxPhysMitRatioCap = Math.min(maxPhysMitRatioCap, Number(maxPhysM[1]) / 100);

    const deflArmM = trimmed.match(/gain\s+deflection\s+rating\s+equal\s+to\s+(\d+)%\s+of\s+armour/i);
    if (deflArmM) deflectFromArmourPct += Number(deflArmM[1]);

    const armEleM = trimmed.match(/\+?(\d+)%\s+of\s+armour\s+also\s+applies\s+to\s+elemental\s+damage/i);
    if (armEleM && !(conditions === null && /while\s+shapeshifted/i.test(trimmed))) armourToElePct += Number(armEleM[1]);

    const blkIncM =
      trimmed.match(/(\d+)%\s+increased\s+block\s+chance/i) || trimmed.match(/막기\s*확률\s*(\d+)%\s*증가/);
    if (blkIncM && !(conditions === null && /while\s+your\s+companion/i.test(trimmed))) incBlockPct += Number(blkIncM[1]);

    const maxBlkM = trimmed.match(/\+?(\d+)%\s+to\s+maximum\s+block\s+chance/i);
    if (maxBlkM) maxBlockBonus += Number(maxBlkM[1]);

    const lowAttrM = trimmed.match(/(\d+)%\s+increased\s+damage\s+per\s+(\d+)\s+of\s+your\s+lowest\s+attribute/i);
    if (lowAttrM) incDmgPerLowestAttr.push({ pct: Number(lowAttrM[1]), div: Number(lowAttrM[2]) });

    const slotIncM = trimmed.match(
      /(\d+)%\s+(?:increased|more)\s+(armour|evasion(?:\s+rating)?|energy\s+shield)\s+from\s+equipped\s+(helmet|body\s+armour|gloves|boots|focus)/i,
    );
    if (slotIncM) {
      const statRaw = slotIncM[2].toLowerCase();
      const slotRaw = slotIncM[3].toLowerCase();
      slotIncBonuses.push({
        pct: Number(slotIncM[1]),
        stat: statRaw.includes('armour') ? 'armour' : statRaw.includes('evasion') ? 'evasion' : 'es',
        slotId: slotRaw === 'focus' ? 'offhand' : (slotRaw.replace(' ', '_') as 'helmet' | 'body_armour' | 'gloves' | 'boots'),
      });
    }

    const crossM = trimmed.match(
      /\+?(\d+)\s+to\s+(evasion\s+rating|maximum\s+energy\s+shield|armour|maximum\s+life)\s+per\s+(\d+)\s+(?:item\s+)?(energy\s+shield|evasion(?:\s+rating)?|armour)\s+on\s+equipped\s+(helmet|body\s+armour|gloves|boots)/i,
    );
    if (crossM) {
      const targetRaw = crossM[2].toLowerCase();
      const srcRaw = crossM[4].toLowerCase();
      const slotKey = crossM[5].toLowerCase().replace(' ', '_') as 'helmet' | 'body_armour' | 'gloves' | 'boots';
      slotCrossScalings.push({
        amount: Number(crossM[1]),
        target: targetRaw.includes('evasion')
          ? 'evasion'
          : targetRaw.includes('energy')
            ? 'es'
            : targetRaw.includes('life')
              ? 'life'
              : 'armour',
        divisor: Number(crossM[3]),
        sourceStat: srcRaw.includes('evasion') ? 'evasion' : srcRaw.includes('armour') ? 'armour' : 'es',
        slotId: slotKey,
      });
    }
  };

  // First collect derived rules (e.g. small passive effect multiplier) before aggregating node stats
  for (const nodeId of allocatedSet) {
    const node = tree.nodes[nodeId];
    if (!node) continue;
    for (const statLine of node.stats) {
      if (!isLineActive(statLine)) continue;
      collectDerivedRule(statLine, nodeId);
    }
  }
  for (const line of config.customModLines) {
    if (!isLineActive(line)) continue;
    collectDerivedRule(line);
  }

  const smallPassiveMult = 1 + smallPassiveEffectPct / 100;
  for (const nodeId of allocatedSet) {
    const node = tree.nodes[nodeId];
    if (!node) continue;
    if (node.kind !== 'start' && node.kind !== 'ascStart') {
      if (node.asc) allocatedAscendancyCount++;
      else allocatedPassiveCount++;
    }
    if (node.kind === 'small' && !node.asc && smallPassiveMult !== 1) {
      const smallAcc = createEmptyAccumulator();
      for (const statLine of node.stats) {
        if (!isLineActive(statLine)) {
          conditionalLinesSkipped++;
          continue;
        }
        applyStatLine(statLine, smallAcc, {
          isPassiveTree: true,
          rule10ZeroTreeCrit: state.rule10ZeroTreeCrit,
          isAttackSkill,
          isMinionSkill,
          isTotemSkill,
        });
      }
      addScaledAccumulator(acc, smallAcc, smallPassiveMult);
    } else {
      for (const statLine of node.stats) {
        if (!isLineActive(statLine)) {
          conditionalLinesSkipped++;
          continue;
        }
        applyStatLine(statLine, acc, {
          isPassiveTree: true,
          rule10ZeroTreeCrit: state.rule10ZeroTreeCrit,
          isAttackSkill,
          isMinionSkill,
          isTotemSkill,
        });
      }
    }
  }

  // 2. Socketed Jewels (including Time-Lost / Against the Darkness radius scans!)
  let socketedJewelCount = 0;
  let radiusAmplifiedNodes = 0;
  const jewelMap = new Map(socketablesData.jewels.map((j) => [j.id, j]));

  for (const [socketId, jewelId] of Object.entries(state.socketedJewels)) {
    if (!jewelId || !allocatedSet.has(socketId)) continue;
    const jewel = jewelMap.get(jewelId);
    if (!jewel) continue;
    socketedJewelCount++;

    const statsHasLevelLine = jewel.stats.some((st) =>
      /\+\d+\s+to\s+level\s+of|스킬\s*(?:젬\s*)?레벨\s*\+/i.test(st),
    );
    if (jewel.skillLevelBonus && !statsHasLevelLine) acc.skillLevelBonus += jewel.skillLevelBonus;

    for (const st of jewel.stats) {
      if (!isLineActive(st)) {
        conditionalLinesSkipped++;
        continue;
      }
      applyStatLine(st, acc, { isPassiveTree: false, isAttackSkill, isMinionSkill, isTotemSkill });
    }

    if (jewel.radius > 0) {
      const isTimeLost = jewel.id.includes('timelost') || jewel.nameKo.includes('시간 상실');
      const effectiveRadius = isTimeLost ? jewel.radius * timeLostRadiusMult : jewel.radius;
      const inside = findAllocatedNodesInRadius(tree, allocatedSet, socketId, effectiveRadius);
      radiusAmplifiedNodes += inside.smallCount + inside.notableCount;
      if (jewel.perAllocatedSmall && !isLineActive(jewel.perAllocatedSmall)) {
        if (inside.smallCount > 0) conditionalLinesSkipped++;
      } else if (jewel.perAllocatedSmall) {
        for (let i = 0; i < inside.smallCount; i++) {
          applyStatLine(jewel.perAllocatedSmall, acc, { isPassiveTree: false, isAttackSkill, isMinionSkill, isTotemSkill });
        }
      }
      if (jewel.perAllocatedNotable && !isLineActive(jewel.perAllocatedNotable)) {
        if (inside.notableCount > 0) conditionalLinesSkipped++;
      } else if (jewel.perAllocatedNotable) {
        for (let i = 0; i < inside.notableCount; i++) {
          applyStatLine(jewel.perAllocatedNotable, acc, { isPassiveTree: false, isAttackSkill, isMinionSkill, isTotemSkill });
        }
      }
    }
  }

  // 3. 10 Equipment Slots + 305 real Runes / Soul Cores / Talismans
  let socketedRuneCount = 0;
  const runeMap = new Map(socketablesData.socketables.map((r) => [r.id, r]));

  for (const slot of Object.values(state.gear)) {
    if (slot.armour) acc.flatArmour += slot.armour;
    if (slot.evasion) acc.flatEvasion += slot.evasion;
    if (slot.energyShield) acc.flatEs += slot.energyShield;
    if (slot.runicWard) acc.runicWard += slot.runicWard;
    if (slot.spirit) acc.spirit += slot.spirit;

    for (const modLine of slot.modLines) {
      if (!isLineActive(modLine)) {
        conditionalLinesSkipped++;
        continue;
      }
      collectDerivedRule(modLine);
      applyStatLine(modLine, acc, { isPassiveTree: false, isAttackSkill, isMinionSkill, isTotemSkill });
    }

    for (const sockId of slot.socketedIds.slice(0, slot.maxSockets)) {
      if (!sockId) continue;
      const rune = runeMap.get(sockId);
      if (!rune) continue;
      socketedRuneCount++;
      const mods = getSocketableModsForGearSlot(rune, slot);
      for (const mLine of mods) {
        if (!isLineActive(mLine)) {
          conditionalLinesSkipped++;
          continue;
        }
        collectDerivedRule(mLine);
        applyStatLine(mLine, acc, { isPassiveTree: false, isAttackSkill, isMinionSkill, isTotemSkill });
      }
    }
  }

  for (const line of config.customModLines) {
    if (!isLineActive(line)) {
      conditionalLinesSkipped++;
      continue;
    }
    applyStatLine(line, acc, { isPassiveTree: false, isAttackSkill, isMinionSkill, isTotemSkill });
  }

  // Apply percentage increased attributes & derived Life (PoE 2: 1 Str = +2 Life, halved by Giant's Blood)
  acc.str = Math.round(acc.str * (1 + acc.incStrPct / 100));
  acc.dex = Math.round(acc.dex * (1 + acc.incDexPct / 100));
  acc.int = Math.round(acc.int * (1 + acc.incIntPct / 100));
  acc.flatLife += acc.str * strLifePerPoint;

  // Derived gear cross-scalings (Subterfuge Mask, Spectral Ward, Iron Slippers, Emergent Vigour, Atmohua, Stalking Panther, Coal Stoker, etc.)
  if (fireResSharePct > 0 && acc.fireResPct > 0) {
    acc.eleResPct += (acc.fireResPct * (fireResSharePct / 100) * 2) / 3;
  }
  if (doubleHelmGloveBootEva) {
    acc.flatEvasion +=
      (state.gear.helmet?.evasion ?? 0) + (state.gear.gloves?.evasion ?? 0) + (state.gear.boots?.evasion ?? 0);
  }
  if (halveBodyEva && state.gear.body_armour?.evasion) {
    acc.flatEvasion -= Math.round(state.gear.body_armour.evasion * 0.5);
  }
  if (focusBonusScale < 1 && state.gear.offhand?.energyShield && state.gear.offhand.runeSlotKeys.includes('focus')) {
    acc.flatEs -= Math.round(state.gear.offhand.energyShield * (1 - focusBonusScale));
  }
  if (armourPerSpirit > 0) acc.flatArmour += Math.round(acc.spirit * (1 + acc.incSpiritPct / 100) * armourPerSpirit);
  if (armourPerStr > 0) acc.flatArmour += Math.round(acc.str * armourPerStr);
  for (const ds of incDmgPerStr) {
    if (ds.spellOnly && isAttackSkill) continue;
    acc.incDmgPct += Math.floor(acc.str / Math.max(1, ds.div)) * ds.pct;
  }
  const lowestAttr = Math.min(acc.str, acc.dex, acc.int);
  for (const la of incDmgPerLowestAttr) {
    acc.incDmgPct += Math.floor(lowestAttr / Math.max(1, la.div)) * la.pct;
  }
  for (const sb of slotIncBonuses) {
    const slot = state.gear[sb.slotId];
    if (!slot) continue;
    const baseVal = sb.stat === 'armour' ? (slot.armour ?? 0) : sb.stat === 'evasion' ? (slot.evasion ?? 0) : (slot.energyShield ?? 0);
    const delta = Math.round(baseVal * (sb.pct / 100));
    if (sb.stat === 'armour') acc.flatArmour += delta;
    else if (sb.stat === 'evasion') acc.flatEvasion += delta;
    else acc.flatEs += delta;
  }
  for (const sc of slotCrossScalings) {
    const srcSlot = state.gear[sc.slotId];
    if (!srcSlot || sc.divisor <= 0) continue;
    const srcVal =
      sc.sourceStat === 'evasion'
        ? (srcSlot.evasion ?? 0)
        : sc.sourceStat === 'armour'
          ? (srcSlot.armour ?? 0)
          : (srcSlot.energyShield ?? 0);
    const bonus = Math.floor(srcVal / sc.divisor) * sc.amount;
    if (sc.target === 'evasion') acc.flatEvasion += bonus;
    else if (sc.target === 'es') acc.flatEs += bonus;
    else if (sc.target === 'life') acc.flatLife += bonus;
    else acc.flatArmour += bonus;
  }

  const mainWeapon = state.gear.weapon;
  const offhandSlot = state.gear.offhand;
  const handsEmpty =
    !(mainWeapon.physMin || mainWeapon.physMax || mainWeapon.eleMin || mainWeapon.eleMax) &&
    !(offhandSlot.armour || offhandSlot.evasion || offhandSlot.energyShield || offhandSlot.physMin || offhandSlot.eleMin);
  const unarmedQuarterstaff = hasHollowPalm && handsEmpty;
  if (unarmedQuarterstaff) {
    const armourSlotIds = ['helmet', 'body_armour', 'gloves', 'boots'] as const;
    let totalItemEs = 0;
    let totalItemEvasion = 0;
    for (const sid of armourSlotIds) {
      totalItemEs += state.gear[sid]?.energyShield ?? 0;
      totalItemEvasion += state.gear[sid]?.evasion ?? 0;
    }
    if (hollowPalmCritPer > 0 && hollowPalmCritDiv > 0) {
      acc.flatCritBonusPct += Math.floor(totalItemEs / hollowPalmCritDiv) * hollowPalmCritPer;
    }
    if (hollowPalmSpeedPer > 0 && hollowPalmSpeedDiv > 0) {
      acc.moreSpeedMult *= 1 + (Math.floor(totalItemEvasion / hollowPalmSpeedDiv) * hollowPalmSpeedPer) / 100;
    }
  }

  // 4. Active Skill & Support Gems (2L–6L Jeweller's Orb Scaling + 1.0 Duplicate Rule Enforcement)
  const supportMap = new Map(gemsData.supportGems.map((g) => [g.id, g]));
  const maxSupportSlots = activeSetup ? Math.max(1, activeSetup.linkSockets - 1) : 5;
  const resolveEffectiveSupports = (rawIds: string[], limit: number): Pob2SupportGem[] => {
    const out: Pob2SupportGem[] = [];
    const seen = new Set<string>();
    for (const id of rawIds.slice(0, limit)) {
      const gem = supportMap.get(id);
      if (!gem) continue;
      if (!state.rule10AllowDupSupports && seen.has(gem.id)) continue;
      seen.add(gem.id);
      out.push(gem);
    }
    return out;
  };
  const activeSupports: Pob2SupportGem[] = activeSetup
    ? resolveEffectiveSupports(activeSetup.supportIds, maxSupportSlots)
    : [];

  const mainResult =
    activeSkill && activeSetup
      ? computeSkillDpsFromSetup(
          activeSkill,
          activeSetup,
          activeSupports,
          acc,
          mainWeapon,
          state.enemyResPct,
          unarmedQuarterstaff,
          config.enemyDamageTakenIncPct,
        )
      : {
          dps: 0,
          avgHit: 0,
          actionsPerSec: 1,
          effectiveCritChancePct: 0,
          effectiveCritMultiPct: 200,
          totalMoreMult: 1,
          totalIncDmgPct: acc.incDmgPct,
          totalPenPct: acc.penPct,
          totalExtraDmgPct: acc.extraDmgPct,
          manaCostPerCast: 0,
          effectiveGemLevel: 20,
        };

  // Link Expansion Simulator Table (2L → 3L → 4L → 5L → 6L)
  const linkProgression: LinkExpansionStep[] = [];
  if (activeSkill && activeSetup) {
    let prevDps = 0;
    for (const links of [2, 3, 4, 5, 6] as const) {
      const needed = links - 1;
      const slice = resolveEffectiveSupports(activeSetup.supportIds, needed);
      const stepRes = computeSkillDpsFromSetup(
        activeSkill,
        activeSetup,
        slice,
        acc,
        mainWeapon,
        state.enemyResPct,
        unarmedQuarterstaff,
        config.enemyDamageTakenIncPct,
      );
      const gainFromPrevPct = prevDps > 0 ? Math.round(((stepRes.dps - prevDps) / prevDps) * 1000) / 10 : 0;
      const rawGem = supportMap.get(activeSetup.supportIds[needed - 1] ?? '');
      const isIgnoredDup =
        Boolean(rawGem) &&
        !state.rule10AllowDupSupports &&
        activeSetup.supportIds.slice(0, needed - 1).includes(rawGem!.id);
      linkProgression.push({
        links,
        orbNameKo: LINK_ORB_NAMES[links],
        supportCount: slice.length,
        addedSupportNameKo: rawGem
          ? isIgnoredDup
            ? `${rawGem.nameKo} (중복 제외)`
            : rawGem.nameKo
          : '빈 슬롯 (보조 젬 선택)',
        dps: stepRes.dps,
        gainFromPrevPct,
        manaCost: stepRes.manaCostPerCast,
      });
      prevDps = stepRes.dps;
    }
  }

  // Best Next Support Gem Recommendation (Top 5 DPS upgrades across all 567 real supports, filtered by Spell/Attack compatibility)
  const topNextSupports: SupportRecommendation[] = [];
  if (activeSkill && activeSetup) {
    const usedIds = new Set(activeSupports.map((s) => s.id));
    const activeTagSet = new Set(activeSkill.tags.map((t) => t.toLowerCase()));
    const candidates = gemsData.supportGems.filter((g) => {
      if (!state.rule10AllowDupSupports && usedIds.has(g.id)) return false;
      const hasOffensiveStat =
        g.moreDmgPct > 0 || g.moreSpeedPct > 0 || g.incSpeedPct > 0 || g.critMultiPct > 0 || g.penPct > 0 || g.extraDmgPct > 0;
      if (!hasOffensiveStat) return false;
      const tags = new Set(g.tags.map((t) => t.toLowerCase()));
      const ts = g.tagString.toLowerCase();
      const nl = g.name.toLowerCase();
      // Exclude niche archetype-locked supports (Totem / Warcry / Mark / Banner / Shapeshift / Combo / Retaliate) unless active skill matches
      if ((tags.has('totem') || nl.includes('totem')) && !activeTagSet.has('totem')) return false;
      if ((tags.has('warcry') || nl.includes('warcry')) && !activeTagSet.has('warcry')) return false;
      if ((nl.includes('retaliat') || nl.includes('combo finisher') || nl.includes('alignment') || nl.includes('long fuse')) && !activeSkill.isAttack) {
        return false;
      }
      if (activeSkill.isAttack) {
        if ((tags.has('spell') || ts.includes('spell')) && !tags.has('attack')) return false;
      } else {
        if ((tags.has('melee') || tags.has('attack') || ts.includes('melee') || ts.includes('attack')) && !tags.has('spell')) {
          return false;
        }
      }
      return true;
    });

    for (const cand of candidates) {
      const testRes = computeSkillDpsFromSetup(
        activeSkill,
        activeSetup,
        [...activeSupports, cand],
        acc,
        mainWeapon,
        state.enemyResPct,
        unarmedQuarterstaff,
        config.enemyDamageTakenIncPct,
      );
      const gainPct = mainResult.dps > 0 ? Math.round(((testRes.dps - mainResult.dps) / mainResult.dps) * 1000) / 10 : 0;
      if (gainPct > 0) {
        topNextSupports.push({ gem: cand, projectedDps: testRes.dps, gainPct });
      }
    }
    topNextSupports.sort((a, b) => b.gainPct - a.gainPct);
  }

  // 5. Spirit Reservation across all enabled Spirit/Aura skills + support spiritAdd
  let reservedSpirit = 0;
  for (const sk of state.skills) {
    if (!sk.enabled) continue;
    const act = gemsData.activeSkills.find((g) => g.id === sk.activeSkillId);
    if (act && act.spiritCost > 0) {
      const baseSpirit = act.isBuff ? Math.round(act.spiritCost * persistentBuffResMult) : act.spiritCost;
      reservedSpirit += baseSpirit;
      for (const sid of sk.supportIds.slice(0, Math.max(0, sk.linkSockets - 1))) {
        const sup = supportMap.get(sid);
        if (sup?.spiritAdd) reservedSpirit += sup.spiritAdd;
      }
    }
  }

  // 6. Defenses & EHP (PoE 2 1.0 Armour + Evasion/Deflect + Runic Ward + Resistances)
  const totalLife = hasChaosInoculation ? 1 : Math.round(acc.flatLife * (1 + acc.incLifePct / 100) * acc.moreLifeMult);
  const totalEs = Math.round(acc.flatEs * (1 + acc.incEsPct / 100));
  const totalArmour =
    Math.round(acc.flatArmour * (1 + acc.incArmourPct / 100)) +
    (esAddedToArmourPct > 0 ? Math.round(totalEs * (esAddedToArmourPct / 100)) : 0);
  const totalEvasion = Math.round(acc.flatEvasion * (1 + acc.incEvasionPct / 100));
  const totalRunicWard = Math.round(acc.runicWard);

  const deflectPool = totalEvasion + Math.round(totalArmour * (deflectFromArmourPct / 100));
  const evaDeflectBonus = Math.min(48, Math.round((deflectPool / (deflectPool + 9500)) * 55));
  const effectiveDeflectPct = Math.min(95, Math.round(acc.deflectPct + evaDeflectBonus));
  const maxEleCap = Math.min(90, 75 + Math.round(acc.maxEleResBonus));
  const eleResPct = Math.min(maxEleCap, Math.max(-60, Math.round(acc.eleResPct)));
  const maxChaosCap = Math.min(90, 75 + Math.round(acc.maxChaosResBonus));
  const rawChaosRes = doubleChaosRes ? acc.chaosResPct * 2 : acc.chaosResPct;
  const chaosResPct = hasChaosInoculation ? 100 : Math.min(maxChaosCap, Math.max(-60, Math.round(rawChaosRes)));

  const hitPool = totalLife + totalEs + totalRunicWard;
  const incomingPhys = config.enemyHitDamage;
  const effectiveDefendArmour = totalArmour * defendArmourMult;
  const physMitRatio = Math.min(maxPhysMitRatioCap, effectiveDefendArmour / (effectiveDefendArmour + 12 * incomingPhys));
  const physMaxHit = Math.round(hitPool / Math.max(0.1, 1 - physMitRatio));

  const baseEleResMit = Math.max(-0.6, eleResPct / 100);
  const incomingEleAfterRes = incomingPhys * (1 - Math.max(0, baseEleResMit));
  const eleArmourPool = effectiveDefendArmour * (armourToElePct / 100);
  const eleArmourMit =
    eleArmourPool > 0 ? Math.min(0.75, eleArmourPool / (eleArmourPool + 12 * Math.max(400, incomingEleAfterRes))) : 0;
  const effectiveEleMit = Math.min(0.95, 1 - (1 - baseEleResMit) * (1 - eleArmourMit));
  const eleMaxHit = Math.round(hitPool / Math.max(0.05, 1 - effectiveEleMit));

  const avgMit = (physMitRatio + Math.max(0, effectiveEleMit) * 3) / 4;
  // PoE 2 Evasion avoidance against Lv82 enemy accuracy (~1400), conservatively weighted at 50% for mixed spell/attack incoming damage
  const rawEvadeChance = totalEvasion > 0 ? Math.min(0.75, totalEvasion / (totalEvasion + 3200)) : 0;
  const avoidMult = 1 / Math.max(0.35, 1 - rawEvadeChance * 0.45);
  const deflectEhpMult = 1 / Math.max(0.25, 1 - (effectiveDeflectPct / 100) * 0.4);
  const hasShieldEquipped =
    (offhandSlot.runeSlotKeys.includes('shield') || offhandSlot.runeSlotKeys.includes('buckler')) &&
    Boolean((offhandSlot.armour ?? 0) > 0 || (offhandSlot.evasion ?? 0) > 0 || (offhandSlot.energyShield ?? 0) > 0);
  const maxBlockPct = Math.min(75, 50 + maxBlockBonus);
  const effectiveBlockPct = hasShieldEquipped ? Math.min(maxBlockPct, 25 * (1 + incBlockPct / 100)) : 0;
  const blockMult = 1 / Math.max(0.45, 1 - (effectiveBlockPct / 100) * 0.65);
  const overallEhp = Math.round((hitPool / Math.max(0.12, 1 - avgMit)) * avoidMult * deflectEhpMult * blockMult);

  let survivalGrade: '안정' | '주의' | '위험' = '안정';
  if (eleResPct < 70 || hitPool < 2800 || overallEhp < 14000) survivalGrade = '위험';
  else if (eleResPct < 75 || chaosResPct < 20 || overallEhp < 22000) survivalGrade = '주의';

  const totalSpirit = Math.round(acc.spirit * (1 + acc.incSpiritPct / 100));

  return {
    activeSkill,
    activeSetup,
    effectiveGemLevel: mainResult.effectiveGemLevel,
    effectiveDps: mainResult.dps,
    avgHit: mainResult.avgHit,
    actionsPerSec: mainResult.actionsPerSec,
    effectiveCritChancePct: mainResult.effectiveCritChancePct,
    effectiveCritMultiPct: mainResult.effectiveCritMultiPct,
    totalMoreMult: mainResult.totalMoreMult,
    totalIncDmgPct: mainResult.totalIncDmgPct,
    totalPenPct: mainResult.totalPenPct,
    totalExtraDmgPct: mainResult.totalExtraDmgPct,
    manaCostPerCast: mainResult.manaCostPerCast,
    manaPerSec: Math.round(mainResult.manaCostPerCast * mainResult.actionsPerSec),
    linkProgression,
    topNextSupports: topNextSupports.slice(0, 5),
    totalLife,
    totalEs,
    totalArmour,
    totalEvasion,
    effectiveDeflectPct,
    totalRunicWard,
    eleResPct,
    maxEleResPct: maxEleCap,
    chaosResPct,
    physMitigationPct: Math.round(physMitRatio * 1000) / 10,
    physMaxHit,
    eleMaxHit,
    overallEhp,
    survivalGrade,
    str: Math.round(acc.str),
    dex: Math.round(acc.dex),
    int: Math.round(acc.int),
    totalSpirit,
    reservedSpirit,
    freeSpirit: totalSpirit - reservedSpirit,
    allocatedPassiveCount,
    allocatedAscendancyCount,
    socketedJewelCount,
    socketedRuneCount,
    radiusAmplifiedNodes,
    resistPenaltyPct: penaltyPct,
    conditionalLinesSkipped,
  };
}

/**
 * PoB-style "Show Node Power": rank nearby unallocated notables/keystones by DPS% and EHP% per point.
 */
export function computeTopNodePower(
  tree: Pob2TreeData,
  gemsData: Pob2GemsData,
  socketablesData: Pob2SocketablesData,
  state: Pob2BuildState,
  limit = 6,
): Pob2NodePowerEntry[] {
  const base = calculatePob2Build(tree, gemsData, socketablesData, state);
  const allocatedSet = new Set(state.allocatedNodeIds);
  const cls = tree.classes.find((c) => c.id === state.classId) ?? tree.classes[0];
  const asc = cls?.ascendancies.find((a) => a.id === state.ascendancyId);
  if (!cls) return [];

  // BFS up to 5 hops from allocated nodes to gather nearby candidate notables/keystones
  const dist = new Map<string, number>();
  const queue: string[] = [];
  for (const id of allocatedSet) {
    const n = tree.nodes[id];
    if (!n || n.asc) continue;
    dist.set(id, 0);
    queue.push(id);
  }
  let head = 0;
  const candidates: Array<{ id: string; dist: number }> = [];
  while (head < queue.length) {
    const curr = queue[head++];
    const d = dist.get(curr) ?? 0;
    if (d >= 5) continue;
    const node = tree.nodes[curr];
    if (!node) continue;
    for (const nextId of node.adj) {
      if (dist.has(nextId)) continue;
      const next = tree.nodes[nextId];
      if (!next || next.asc) continue;
      dist.set(nextId, d + 1);
      queue.push(nextId);
      if ((next.kind === 'notable' || next.kind === 'keystone') && !allocatedSet.has(nextId) && next.stats.length > 0) {
        candidates.push({ id: nextId, dist: d + 1 });
      }
    }
  }

  const results: Pob2NodePowerEntry[] = [];
  for (const cand of candidates.slice(0, 35)) {
    const path = findShortestPassivePath(tree, allocatedSet, cand.id, cls.startNodeId, asc?.startNodeId ?? null);
    if (path.length === 0) continue;
    const testState: Pob2BuildState = {
      ...state,
      allocatedNodeIds: [...state.allocatedNodeIds, ...path],
    };
    const nextReport = calculatePob2Build(tree, gemsData, socketablesData, testState);
    const dpsGainPct =
      base.effectiveDps > 0 ? Math.round(((nextReport.effectiveDps - base.effectiveDps) / base.effectiveDps) * 1000) / 10 : 0;
    const ehpGainPct =
      base.overallEhp > 0 ? Math.round(((nextReport.overallEhp - base.overallEhp) / base.overallEhp) * 1000) / 10 : 0;
    if (dpsGainPct > 0.2 || ehpGainPct > 0.5) {
      const node = tree.nodes[cand.id];
      results.push({
        nodeId: cand.id,
        name: localizePoe2NodeNameKo(node),
        kind: node.kind,
        pathLen: path.length,
        dpsGainPct,
        ehpGainPct,
        dpsPerPoint: Math.round((dpsGainPct / Math.max(1, path.length)) * 10) / 10,
      });
    }
  }

  results.sort((a, b) => b.dpsPerPoint - a.dpsPerPoint || b.ehpGainPct - a.ehpGainPct);
  return results.slice(0, limit);
}

/**
 * Compact URL-safe Build Share Code (PoB2-style export/import).
 */
export function encodePob2BuildCode(state: Pob2BuildState): string {
  const json = JSON.stringify(state);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return 'WLP2:' + btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodePob2BuildCode(code: string): Pob2BuildState | null {
  try {
    const clean = code.trim().replace(/^WLP2:/, '');
    const b64 = clean.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const binary = atob(b64 + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Pob2BuildState;
    if (!parsed || typeof parsed.classId !== 'string' || !Array.isArray(parsed.allocatedNodeIds)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Build realistic starter allocated path from a class's real starting node to its nearest connected Jewel Socket + nearby notables.
 */
export function buildInitialAllocatedNodesForClass(
  tree: Pob2TreeData,
  classId: string,
  ascendancyId: string,
): { allocatedNodeIds: string[]; defaultJewelSocketId: string | null } {
  const cls = tree.classes.find((c) => c.id === classId) ?? tree.classes[0];
  if (!cls || !tree.nodes[cls.startNodeId]) return { allocatedNodeIds: [], defaultJewelSocketId: null };
  const startId = cls.startNodeId;
  const allocated = new Set<string>([startId]);

  // 1. BFS from startId to find the nearest real connected Jewel Socket (~10 hops on PoE 2 tree)
  let nearestJewel: string | null = null;
  {
    const parent = new Map<string, string | null>([[startId, null]]);
    const q: string[] = [startId];
    let head = 0;
    while (head < q.length) {
      const curr = q[head++];
      const node = tree.nodes[curr];
      if (!node) continue;
      if (node.kind === 'jewel' && node.adj.length > 0 && curr !== startId) {
        nearestJewel = curr;
        break;
      }
      for (const nextId of node.adj) {
        if (parent.has(nextId)) continue;
        const next = tree.nodes[nextId];
        if (!next || next.asc) continue;
        parent.set(nextId, curr);
        q.push(nextId);
      }
    }
    if (nearestJewel) {
      let cur: string | null = nearestJewel;
      while (cur !== null) {
        allocated.add(cur);
        cur = parent.get(cur) ?? null;
      }
    }
  }

  // 2. Expand ~14 additional connected notables/small passives near the jewel socket & starting branch
  const expandSeeds = nearestJewel ? [nearestJewel, startId] : [startId];
  const eq: string[] = [...expandSeeds];
  const visited = new Set<string>(allocated);
  let head = 0;
  const targetMainCount = 24;

  while (head < eq.length && allocated.size < targetMainCount) {
    const curr = eq[head++];
    const node = tree.nodes[curr];
    if (!node) continue;
    const sortedAdj = [...node.adj].sort((a, b) => {
      const na = tree.nodes[a];
      const nb = tree.nodes[b];
      const score = (n?: { kind: string }) => (n?.kind === 'notable' ? 3 : n?.kind === 'small' ? 2 : 1);
      return score(nb) - score(na);
    });
    for (const nextId of sortedAdj) {
      if (visited.has(nextId)) continue;
      const next = tree.nodes[nextId];
      if (!next || next.asc || next.kind === 'keystone') continue;
      visited.add(nextId);
      allocated.add(nextId);
      eq.push(nextId);
      if (allocated.size >= targetMainCount) break;
    }
  }

  // 3. Allocate ascendancy start + 4 connected ascendancy nodes (2 ascendancy notables = 4 points)
  const asc = cls.ascendancies.find((a) => a.id === ascendancyId);
  if (asc?.startNodeId && tree.nodes[asc.startNodeId]) {
    const ascStart = asc.startNodeId;
    allocated.add(ascStart);
    const aq = [ascStart];
    const avis = new Set([ascStart]);
    let ah = 0;
    let ascAdded = 0;
    while (ah < aq.length && ascAdded < 4) {
      const curr = aq[ah++];
      const n = tree.nodes[curr];
      if (!n) continue;
      for (const nextId of n.adj) {
        if (avis.has(nextId)) continue;
        const next = tree.nodes[nextId];
        if (!next || next.asc !== asc.name) continue;
        avis.add(nextId);
        allocated.add(nextId);
        aq.push(nextId);
        ascAdded++;
        if (ascAdded >= 4) break;
      }
    }
  }

  return { allocatedNodeIds: [...allocated], defaultJewelSocketId: nearestJewel };
}
