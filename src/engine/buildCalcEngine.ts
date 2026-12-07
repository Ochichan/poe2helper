import { PASSIVE_TREE_NODES, type BuildCalculatorState, type OfficialBuildGuide } from '../data/buildData';

export interface BuildCalcResult {
  allocatedCount: number;
  // Offense
  avgHit: number;
  effectiveCritChancePct: number;
  effectiveCritMultiPct: number;
  totalMoreMultiplier: number;
  totalIncreasedPct: number;
  effectiveDps: number;
  upgradeImpact: {
    plus20IncPct: number;
    plus25CritMultiPct: number;
    plus10SpeedPct: number;
    plus1GemLevelPct: number;
  };
  // Defense
  totalLife: number;
  totalEs: number;
  totalRunicWard: number;
  totalEvasion: number;
  effectiveDeflectPct: number;
  effectiveEleResPct: number;
  effectiveChaosResPct: number;
  physMitigationPct: number;
  physMaxHit: number;
  eleMaxHit: number;
  chaosMaxHit: number;
  overallEhp: number;
  survivalGrade: '안정' | '주의' | '위험';
  // Spirit
  totalSpirit: number;
  reservedSpirit: number;
  freeSpirit: number;
}

export function calculateBuildStats(
  state: BuildCalculatorState,
  allocatedNodeIds: string[],
): BuildCalcResult {
  const allocated = PASSIVE_TREE_NODES.filter((n) => allocatedNodeIds.includes(n.id));

  let treeIncDmg = 0;
  let treeMore = 1;
  let treeLife = 0;
  let treeEs = 0;
  let treeEvasion = 0;
  let treeDeflect = 0;
  let treeWard = 0;
  let treeCritMulti = 0;
  let treeSpirit = 0;
  let treeEleRes = 0;
  let treeChaosRes = 0;

  for (const node of allocated) {
    const b = node.bonuses;
    treeIncDmg += b.incDmg ?? 0;
    if (b.moreMult) treeMore *= 1 + b.moreMult / 100;
    treeLife += b.maxLife ?? 0;
    treeEs += b.maxEs ?? 0;
    treeEvasion += b.evasion ?? 0;
    treeDeflect += b.deflectPct ?? 0;
    treeWard += b.runicWard ?? 0;
    treeCritMulti += b.critMulti ?? 0;
    treeSpirit += b.spirit ?? 0;
    treeEleRes += b.eleRes ?? 0;
    treeChaosRes += b.chaosRes ?? 0;
  }

  // Offense (PoE 2 1.0: Passive tree gives 0% crit chance; crit chance from base * gear + weakness)
  const baseAvg = (state.baseMinDmg + state.baseMaxDmg) / 2;
  const totalIncreasedPct = state.increasedDmgPct + treeIncDmg;
  const supportMult = state.supportMorePcts.reduce((acc, m) => acc * (1 + Math.max(0, m) / 100), 1);
  const totalMoreMultiplier = supportMult * treeMore;

  const rawCritChance =
    state.baseCritChancePct * (1 + state.gearCritIncPct / 100) + state.flatCritBonusPct;
  const effectiveCritChancePct = Math.max(0, Math.min(100, Math.round(rawCritChance * 10) / 10));
  const effectiveCritMultiPct = Math.max(100, state.critMultiPct + treeCritMulti);

  const critFactor = 1 + (effectiveCritChancePct / 100) * ((effectiveCritMultiPct - 100) / 100);
  const netEnemyRes = Math.max(-50, Math.min(75, state.enemyResPct - state.exposurePenPct));
  const enemyResFactor = 1 - netEnemyRes / 100;

  const avgHit = Math.round(baseAvg * (1 + totalIncreasedPct / 100) * totalMoreMultiplier * critFactor * enemyResFactor);
  const effectiveDps = Math.round(avgHit * Math.max(0.1, state.attacksPerSec));

  // Upgrade marginal sensitivity
  const plus20IncPct = Math.round(((1 + (totalIncreasedPct + 20) / 100) / (1 + totalIncreasedPct / 100) - 1) * 1000) / 10;
  const nextCritFactor = 1 + (effectiveCritChancePct / 100) * ((effectiveCritMultiPct + 25 - 100) / 100);
  const plus25CritMultiPct = Math.round((nextCritFactor / critFactor - 1) * 1000) / 10;
  const plus10SpeedPct = 10.0;
  const plus1GemLevelPct = 11.5; // PoE 2 +1 gem level average scalar

  // Defense (PoE 2 1.0: Life + ES + Runic Ward + Armour + Evasion/Deflect capped 95%)
  const totalLife = state.baseLife + treeLife;
  const totalEs = state.baseEs + treeEs;
  const totalRunicWard = state.runicWard + treeWard;
  const totalEvasion = state.evasion + treeEvasion;
  const effectiveDeflectPct = Math.min(95, state.deflectPct + treeDeflect);
  const effectiveEleResPct = Math.min(state.maxEleResPct, state.eleResPct + treeEleRes);
  const effectiveChaosResPct = Math.min(75, state.chaosResPct + treeChaosRes);

  const rawPool = totalLife + totalEs + totalRunicWard;
  const physMitigation =
    state.armour > 0 ? Math.min(0.9, state.armour / (state.armour + 10 * Math.max(100, state.incomingPhysHit))) : 0;

  const physMaxHit = Math.round(rawPool / Math.max(0.1, 1 - physMitigation));
  const eleMaxHit = Math.round(rawPool / Math.max(0.1, 1 - effectiveEleResPct / 100));
  const chaosMaxHit = Math.round(rawPool / Math.max(0.25, 1 - effectiveChaosResPct / 100));

  // Evasion + Deflect (0.5/1.0 formula: Deflect reduces deflected hit by 40%, up to 95% chance)
  const evasionChance = Math.min(0.85, totalEvasion / (totalEvasion + 9500));
  const deflectReduction = (effectiveDeflectPct / 100) * 0.4;
  const avoidanceMult = 1 / Math.max(0.15, (1 - evasionChance) * (1 - deflectReduction));
  const overallEhp = Math.round(((physMaxHit + eleMaxHit) / 2) * Math.min(3.8, avoidanceMult));

  let survivalGrade: BuildCalcResult['survivalGrade'] = '안정';
  if (physMaxHit < state.incomingPhysHit * 1.4 || eleMaxHit < state.incomingEleHit * 1.6 || effectiveEleResPct < 75) {
    survivalGrade = '위험';
  } else if (physMaxHit < state.incomingPhysHit * 2.1 || effectiveChaosResPct < 30) {
    survivalGrade = '주의';
  }

  // Spirit
  const totalSpirit = state.totalSpirit + treeSpirit;
  const reservedSpirit = state.auras.filter((a) => a.active).reduce((s, a) => s + a.spiritCost, 0);
  const freeSpirit = totalSpirit - reservedSpirit;

  return {
    allocatedCount: allocated.length,
    avgHit,
    effectiveCritChancePct,
    effectiveCritMultiPct,
    totalMoreMultiplier: Math.round(totalMoreMultiplier * 100) / 100,
    totalIncreasedPct,
    effectiveDps,
    upgradeImpact: {
      plus20IncPct,
      plus25CritMultiPct,
      plus10SpeedPct,
      plus1GemLevelPct,
    },
    totalLife,
    totalEs,
    totalRunicWard,
    totalEvasion,
    effectiveDeflectPct,
    effectiveEleResPct,
    effectiveChaosResPct,
    physMitigationPct: Math.round(physMitigation * 1000) / 10,
    physMaxHit,
    eleMaxHit,
    chaosMaxHit,
    overallEhp,
    survivalGrade,
    totalSpirit,
    reservedSpirit,
    freeSpirit,
  };
}

export function serializeOfficialBuildJson(guide: OfficialBuildGuide): string {
  const officialSchema = {
    version: guide.version,
    name: guide.name,
    class: guide.class,
    ascendancy: guide.ascendancy,
    level_intervals: guide.level_intervals.map((iv) => ({
      level_interval: [iv.min_level, iv.max_level],
      title: iv.title,
      skills: {
        additional_text: iv.skills_note,
      },
      inventory_slots: {
        Weapon: { additional_text: iv.weapon_note },
        BodyArmour: { additional_text: iv.armour_note },
        Ring: { additional_text: iv.ring_amulet_note },
      },
    })),
  };
  return JSON.stringify(officialSchema, null, 2);
}

export function parseOfficialBuildJson(raw: string): OfficialBuildGuide | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const rawIntervals = Array.isArray(parsed.level_intervals) ? parsed.level_intervals : [];
    const intervals = rawIntervals.map((item, idx) => {
      const obj = item as Record<string, unknown>;
      const pair = Array.isArray(obj.level_interval) ? obj.level_interval : [1, 90];
      const skills = (obj.skills ?? {}) as Record<string, unknown>;
      const slots = (obj.inventory_slots ?? {}) as Record<string, Record<string, unknown>>;
      return {
        id: `iv-imp-${idx}`,
        min_level: Number(pair[0] ?? 1),
        max_level: Number(pair[1] ?? 90),
        title: String(obj.title ?? `구간 ${idx + 1}`),
        skills_note: String(skills.additional_text ?? ''),
        weapon_note: String(slots.Weapon?.additional_text ?? ''),
        armour_note: String(slots.BodyArmour?.additional_text ?? ''),
        ring_amulet_note: String(slots.Ring?.additional_text ?? ''),
      };
    });

    return {
      name: String(parsed.name ?? '가져온 빌드 가이드'),
      class: String(parsed.class ?? 'Sorceress'),
      ascendancy: String(parsed.ascendancy ?? ''),
      version: String(parsed.version ?? '1.0.0'),
      level_intervals: intervals.length > 0 ? intervals : [],
    };
  } catch {
    return null;
  }
}

export interface RichSegment {
  text: string;
  style: 'plain' | 'red' | 'gold' | 'bold';
}

export function parsePoe2RichText(input: string): RichSegment[] {
  const segments: RichSegment[] = [];
  const regex = /<(red|gold|b)>\{([^}]*)\}/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: input.slice(lastIndex, match.index), style: 'plain' });
    }
    const tag = match[1];
    segments.push({
      text: match[2].trim(),
      style: tag === 'red' ? 'red' : tag === 'gold' ? 'gold' : 'bold',
    });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < input.length) {
    segments.push({ text: input.slice(lastIndex), style: 'plain' });
  }
  return segments;
}
