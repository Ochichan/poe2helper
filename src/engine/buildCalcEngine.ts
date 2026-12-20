import releaseClasses from '../data/pob2CodecClasses10.json';
import { duelistAscendancies } from '../data/duelistAscendancies';
import classTable from '../data/pob2CodecClasses.json';
import {
  PASSIVE_TREE_NODES,
  type BuildCalculatorState,
  type OfficialBuildGuide,
  type OfficialBuildInventorySlot,
  type OfficialBuildLevelInterval,
  type OfficialBuildPassive,
  type OfficialBuildSkill,
  type OfficialBuildSupport,
} from '../data/buildData';

export interface BuildCalcResult {
  allocatedCount: number;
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

  // Offense (This estimate excludes tree crit chance; 1.0 removes most such sources)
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

  const plus20IncPct = Math.round(((1 + (totalIncreasedPct + 20) / 100) / (1 + totalIncreasedPct / 100) - 1) * 1000) / 10;
  const nextCritFactor = 1 + (effectiveCritChancePct / 100) * ((effectiveCritMultiPct + 25 - 100) / 100);
  const plus25CritMultiPct = Math.round((nextCritFactor / critFactor - 1) * 1000) / 10;
  const plus10SpeedPct = 10.0;
  const plus1GemLevelPct = 11.5; // PoE 2 +1 gem level average scalar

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

export function officialAscendancyId(className: string, ascendancy: string): string {
  if (className === 'Duelist') return duelistAscendancies.find(asc => asc.name === ascendancy)?.id ?? ascendancy;
  const classes: Record<string, { ascendancies: Record<string, { internalId: string }> }> = classTable.classes;
  const release: typeof classes = releaseClasses.classes;
  return release[className]?.ascendancies?.[ascendancy]?.internalId ?? classes[className]?.ascendancies?.[ascendancy]?.internalId ?? ascendancy;
}

/** The native guide identifies a class through its ascendancy (e.g. Ranger1). */
export function classForGuideAscendancy(ascendancy: string): string | undefined {
  if (!ascendancy) return undefined;
  const needle = ascendancy.trim().toLowerCase();
  if (duelistAscendancies.some((asc) => asc.id.toLowerCase() === needle || asc.name.toLowerCase() === needle)) {
    return 'Duelist';
  }
  for (const classes of [releaseClasses.classes, classTable.classes]) {
    for (const [name, cls] of Object.entries(classes)) {
      if (
        Object.entries(cls.ascendancies).some(
          ([label, asc]) => label.toLowerCase() === needle || asc.internalId.toLowerCase() === needle,
        )
      ) {
        return name;
      }
    }
  }
  return undefined;
}

/** Maps a GGG internal ascendancy ID (e.g. Ranger3, Witch2, Warrior3, Shadow2) to its display name (e.g. Pathfinder). */
export function ascendancyNameForOfficialId(ascendancy: string): string | undefined {
  if (!ascendancy) return undefined;
  const needle = ascendancy.trim().toLowerCase();
  const duelist = duelistAscendancies.find((asc) => asc.id.toLowerCase() === needle || asc.name.toLowerCase() === needle);
  if (duelist) return duelist.name;
  for (const classes of [releaseClasses.classes, classTable.classes]) {
    for (const cls of Object.values(classes)) {
      for (const [label, asc] of Object.entries(cls.ascendancies)) {
        if (asc.internalId.toLowerCase() === needle || label.toLowerCase() === needle) return label;
      }
    }
  }
  return undefined;
}

export function isStructuredGuide(guide: OfficialBuildGuide): boolean {
  return guide.sourceFormat === 'ggg-v1' || guide.passives !== undefined || guide.skills !== undefined || guide.inventory_slots !== undefined;
}

export function serializeOfficialBuildJson(guide: OfficialBuildGuide): string {
  const officialSchema: Record<string, unknown> = {
    name: guide.name,
  };
  if (guide.author !== undefined) officialSchema.author = guide.author;
  if (guide.link !== undefined) officialSchema.link = guide.link;
  const legacyDescription = isStructuredGuide(guide) ? '' : guide.level_intervals
    .map((interval) => [interval.title, interval.skills_note].filter(Boolean).join('\n'))
    .filter(Boolean).join('\n\n');
  if (guide.description !== undefined || legacyDescription) officialSchema.description = guide.description ?? legacyDescription;
  if (guide.ascendancy) officialSchema.ascendancy = officialAscendancyId(guide.class, guide.ascendancy);
  if (guide.passives !== undefined) officialSchema.passives = guide.passives;
  if (guide.skills !== undefined) officialSchema.skills = guide.skills;
  const inventorySlots = guide.inventory_slots !== undefined
    ? guide.inventory_slots
    : guide.level_intervals.flatMap((interval) => {
      const level_interval: [number, number] = [interval.min_level, interval.max_level];
      return [
        interval.weapon_note && { inventory_id: 'Weapon1', level_interval, additional_text: interval.weapon_note },
        interval.armour_note && { inventory_id: 'BodyArmour1', level_interval, additional_text: interval.armour_note },
        interval.ring_amulet_note && { inventory_id: 'Ring1', level_interval, additional_text: interval.ring_amulet_note },
      ].filter(Boolean) as OfficialBuildInventorySlot[];
    });
  if (guide.inventory_slots !== undefined || inventorySlots.length) officialSchema.inventory_slots = inventorySlots;
  return JSON.stringify(officialSchema, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown): string | undefined | null {
  return value === undefined ? undefined : typeof value === 'string' ? value : null;
}

function parseLevelInterval(value: unknown): OfficialBuildLevelInterval | undefined | null {
  if (value === undefined) return undefined;
  if (Number.isInteger(value) && (value as number) >= 0) return value as number;
  if (!Array.isArray(value) || value.length !== 2 ||
    !value.every((level) => Number.isInteger(level) && level >= 0) || value[0] > value[1]) return null;
  return [value[0], value[1]];
}

function parsePassive(value: unknown): string | OfficialBuildPassive | null {
  if (typeof value === 'string' && value) return value;
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null;
  const level_interval = parseLevelInterval(value.level_interval);
  const additional_text = optionalText(value.additional_text);
  if (level_interval === null || additional_text === null ||
    (value.weapon_set !== undefined && (!Number.isInteger(value.weapon_set) || (value.weapon_set as number) < 0 || (value.weapon_set as number) > 3))) return null;
  return {
    id: value.id,
    ...(level_interval === undefined ? {} : { level_interval }),
    ...(value.weapon_set === undefined ? {} : { weapon_set: value.weapon_set as number }),
    ...(additional_text === undefined ? {} : { additional_text }),
  };
}

function parseSupport(value: unknown): string | OfficialBuildSupport | null {
  if (typeof value === 'string' && value) return value;
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null;
  const level_interval = parseLevelInterval(value.level_interval);
  const additional_text = optionalText(value.additional_text);
  if (level_interval === null || additional_text === null) return null;
  return {
    id: value.id,
    ...(level_interval === undefined ? {} : { level_interval }),
    ...(additional_text === undefined ? {} : { additional_text }),
  };
}

function parseSkill(value: unknown): string | OfficialBuildSkill | null {
  if (typeof value === 'string' && value) return value;
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null;
  const level_interval = parseLevelInterval(value.level_interval);
  const additional_text = optionalText(value.additional_text);
  const rawSupports = value.support_skills;
  if (level_interval === null || additional_text === null || (rawSupports !== undefined && !Array.isArray(rawSupports))) return null;
  const support_skills = Array.isArray(rawSupports) ? rawSupports.map(parseSupport) : undefined;
  if (support_skills?.some((support) => support === null)) return null;
  return {
    id: value.id,
    ...(level_interval === undefined ? {} : { level_interval }),
    ...(additional_text === undefined ? {} : { additional_text }),
    ...(support_skills === undefined ? {} : { support_skills: support_skills as Array<string | OfficialBuildSupport> }),
  };
}

function parseInventorySlot(value: unknown): OfficialBuildInventorySlot | null {
  if (!isRecord(value) || typeof value.inventory_id !== 'string' || !value.inventory_id) return null;
  const level_interval = parseLevelInterval(value.level_interval);
  const unique_name = optionalText(value.unique_name);
  const additional_text = optionalText(value.additional_text);
  const coordinates = [value.slot_x, value.slot_y];
  if (level_interval === null || unique_name === null || additional_text === null || coordinates.some((coordinate) =>
    coordinate !== undefined && (!Number.isInteger(coordinate) || (coordinate as number) < 0))) return null;
  return {
    inventory_id: value.inventory_id,
    ...(value.slot_x === undefined ? {} : { slot_x: value.slot_x as number }),
    ...(value.slot_y === undefined ? {} : { slot_y: value.slot_y as number }),
    ...(level_interval === undefined ? {} : { level_interval }),
    ...(unique_name === undefined ? {} : { unique_name }),
    ...(additional_text === undefined ? {} : { additional_text }),
  };
}

function intervalBounds(value: OfficialBuildLevelInterval | undefined): [number, number] {
  if (typeof value === 'number') return [value, value];
  return value ?? [1, 100];
}

function compatibilityIntervals(
  name: string,
  description: string,
  passives: Array<string | OfficialBuildPassive>,
  skills: Array<string | OfficialBuildSkill>,
  inventorySlots: OfficialBuildInventorySlot[],
): OfficialBuildGuide['level_intervals'] {
  const ranges = new Map<string, [number, number]>();
  for (const entry of [...passives, ...skills, ...inventorySlots]) {
    if (typeof entry === 'string') continue;
    const range = intervalBounds(entry.level_interval);
    ranges.set(range.join(':'), range);
  }
  if (!ranges.size) ranges.set('1:100', [1, 100]);
  return [...ranges.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([min_level, max_level], index) => {
    const matches = (value: OfficialBuildLevelInterval | undefined) => {
      const range = intervalBounds(value);
      return range[0] === min_level && range[1] === max_level;
    };
    const skillNotes = skills.flatMap((entry) => typeof entry === 'string' || !matches(entry.level_interval) || !entry.additional_text
      ? [] : [entry.additional_text]);
    const slots = inventorySlots.filter((slot) => matches(slot.level_interval));
    const notes = (ids: string[]) => slots.filter((slot) => ids.includes(slot.inventory_id)).map((slot) => slot.additional_text ?? '').filter(Boolean).join('\n');
    return {
      id: `iv-imp-${index}`,
      min_level: Math.max(1, min_level),
      max_level: Math.max(1, max_level),
      title: ranges.size === 1 ? name : `레벨 ${min_level}~${max_level}`,
      skills_note: skillNotes.join('\n') || (index === 0 ? description : ''),
      weapon_note: notes(['Weapon1', 'Weapon2', 'Weapon3', 'Offhand1', 'Offhand2', 'Offhand3', 'Shield1', 'Quiver1']),
      armour_note: notes(['BodyArmour1', 'Helm1', 'Gloves1', 'Boots1']),
      ring_amulet_note: notes(['Ring1', 'Ring2', 'Amulet1', 'Belt1']),
    };
  });
}

export function parseOfficialBuildJson(raw: string): OfficialBuildGuide | null {
  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as unknown;
    if (!isRecord(parsed) || typeof parsed.name !== 'string' || !parsed.name) return null;
    const rawIntervals = Array.isArray(parsed.level_intervals) ? parsed.level_intervals : [];
    const intervals = rawIntervals
      .filter(isRecord)
      .map((obj, idx) => {
        const pair = Array.isArray(obj.level_interval)
          ? obj.level_interval
          : typeof obj.level_interval === 'number' && Number.isFinite(obj.level_interval)
            ? [obj.level_interval, obj.level_interval]
            : null;
        const rawMin = pair ? Number(pair[0]) : Number(obj.min_level ?? obj.minLevel);
        const rawMax = pair ? Number(pair[1]) : Number(obj.max_level ?? obj.maxLevel);
        const min_level = Number.isFinite(rawMin) && rawMin >= 1 ? Math.min(100, Math.trunc(rawMin)) : 1;
        const max_level =
          Number.isFinite(rawMax) && rawMax >= min_level ? Math.min(100, Math.trunc(rawMax)) : Math.max(min_level, 90);
        const skills = isRecord(obj.skills) ? obj.skills : {};
        const slots = isRecord(obj.inventory_slots) ? (obj.inventory_slots as Record<string, unknown>) : {};
        const slotNote = (key: string) => {
          const entry = slots[key];
          return isRecord(entry) && typeof entry.additional_text === 'string' ? entry.additional_text : '';
        };
        return {
          id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `iv-imp-${idx}`,
          min_level,
          max_level,
          title: typeof obj.title === 'string' && obj.title.trim() ? obj.title : `구간 ${idx + 1}`,
          skills_note:
            (typeof obj.skills_note === 'string' && obj.skills_note) ||
            (typeof skills.additional_text === 'string' ? skills.additional_text : ''),
          weapon_note: (typeof obj.weapon_note === 'string' && obj.weapon_note) || slotNote('Weapon'),
          armour_note: (typeof obj.armour_note === 'string' && obj.armour_note) || slotNote('BodyArmour'),
          ring_amulet_note: (typeof obj.ring_amulet_note === 'string' && obj.ring_amulet_note) || slotNote('Ring'),
        };
      });

    const rawPassives = parsed.passives === undefined ? [] : parsed.passives;
    const rawSkills = parsed.skills === undefined ? [] : parsed.skills;
    const rawInventorySlots = parsed.inventory_slots === undefined ? [] : parsed.inventory_slots;
    if (!Array.isArray(rawPassives) || !Array.isArray(rawSkills) || !Array.isArray(rawInventorySlots)) return null;
    const passives = rawPassives.map(parsePassive);
    const skills = rawSkills.map(parseSkill);
    const inventorySlots = rawInventorySlots.map(parseInventorySlot);
    if (passives.some((entry) => entry === null) || skills.some((entry) => entry === null) || inventorySlots.some((entry) => entry === null)) return null;
    const author = optionalText(parsed.author);
    const link = optionalText(parsed.link);
    const description = optionalText(parsed.description);
    const ascendancy = optionalText(parsed.ascendancy);
    if (author === null || link === null || description === null || ascendancy === null) return null;
    const officialPassives = passives as Array<string | OfficialBuildPassive>;
    const officialSkills = skills as Array<string | OfficialBuildSkill>;
    const officialInventorySlots = inventorySlots as OfficialBuildInventorySlot[];
    const isLegacy = rawIntervals.length > 0 && parsed.passives === undefined && parsed.skills === undefined && parsed.inventory_slots === undefined;
    return {
      name: parsed.name,
      ...(!isLegacy ? { sourceFormat: 'ggg-v1' as const } : {}),
      ...(author === undefined ? {} : { author }),
      ...(link === undefined ? {} : { link }),
      ...(description === undefined ? {} : { description }),
      ...(!isLegacy && parsed.passives !== undefined ? { passives: officialPassives } : {}),
      ...(!isLegacy && parsed.skills !== undefined ? { skills: officialSkills } : {}),
      ...(!isLegacy && parsed.inventory_slots !== undefined ? { inventory_slots: officialInventorySlots } : {}),
      class: typeof parsed.class === 'string' && parsed.class ? parsed.class : classForGuideAscendancy(ascendancy ?? '') ?? '',
      ascendancy: ascendancy ?? '',
      version: typeof parsed.version === 'string' ? parsed.version : '1',
      level_intervals: intervals.length > 0
        ? intervals
        : compatibilityIntervals(parsed.name, description ?? '', officialPassives, officialSkills, officialInventorySlots),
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
