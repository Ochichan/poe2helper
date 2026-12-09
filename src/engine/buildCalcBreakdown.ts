import type { Pob2BuildState, Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../types/pob2';
import {
  executePob2BuildWithTrace,
  type CalcSourceCategory,
  type CalcSourceEntry,
  type SpiritReservationTrace,
} from './pob2Engine';

export type { CalcSourceCategory, CalcSourceEntry, SpiritReservationTrace };

export interface CalcCategorySubtotal {
  category: CalcSourceCategory;
  labelKo: string;
  total: number;
  count: number;
  entries: CalcSourceEntry[];
}

export type StatPoolKey = 'life' | 'es' | 'armour' | 'evasion' | 'runicWard' | 'spirit' | 'str' | 'dex' | 'int';

/** Standard PoE Base/Flat -> Increased % -> More Multiplier -> Post/Override breakdown. */
export interface StatPoolBreakdown {
  key: StatPoolKey;
  labelKo: string;
  flatTotal: number;
  incPctTotal: number;
  moreMult: number;
  /** Value after Math.round(flatTotal * (1 + incPctTotal / 100) * moreMult). */
  computed: number;
  /** Added after % increased and more multipliers (e.g. Sacred Rituals ES-to-Armour). */
  postAdd: number;
  postAddEntries: CalcSourceEntry[];
  /** Non-null when a keystone overrides the final value (e.g. Chaos Inoculation -> 1). */
  overrideValue: number | null;
  overrideNoteKo: string | null;
  final: number;
  flatSources: CalcSourceEntry[];
  incSources: CalcSourceEntry[];
  moreSources: CalcSourceEntry[];
}

export type DamageTypeId = 'physical' | 'fire' | 'cold' | 'lightning' | 'chaos';
export type ElementResId = 'fire' | 'cold' | 'lightning';
export type ResistId = ElementResId | 'chaos';

export interface ResistanceBreakdown {
  id: ResistId;
  labelKo: string;
  /** Sum of all additive sources including campaign penalty (before doubling/clamping). */
  additivePct: number;
  /** Multiplier applied to additive sum (2 for "Chaos Resistance is doubled", else 1). */
  multiplier: number;
  multiplierNoteKo: string | null;
  /** Rounded resistance before clamping to [-60, capPct]. */
  rawPct: number;
  /** Effective resistance cap (75 + maxResBonus, clamped to [-60, 90], or 100 if immune). */
  capPct: number;
  maxResBonusPct: number;
  /** Effective resistance after [-60, capPct] clamp (100 if Chaos Inoculation). */
  effectivePct: number;
  /** rawPct - capPct (positive = overcap margin, negative = deficit below cap, null if immune). */
  overcapPct: number | null;
  immune: boolean;
  immuneNoteKo: string | null;
  sources: CalcSourceEntry[];
  maxResSources: CalcSourceEntry[];
}

export interface MaxHitBreakdown {
  type: DamageTypeId;
  labelKo: string;
  hitPool: number;
  hitPoolNoteKo: string;
  resistancePct: number | null;
  resistanceCapPct: number | null;
  overcapPct: number | null;
  armourApplied: number;
  armourSharePct: number;
  armourMitPct: number;
  effectiveMitPct: number;
  maxHit: number | null;
  immune: boolean;
  isWeakest: boolean;
}

export interface DeflectBreakdown {
  directPct: number;
  directSources: CalcSourceEntry[];
  evasionPool: number;
  armourToDeflectPct: number;
  armourContribution: number;
  deflectPool: number;
  poolBonusPct: number;
  finalPct: number;
  ehpMult: number;
}

export interface BlockBreakdown {
  hasShieldEquipped: boolean;
  basePct: number;
  incBlockPct: number;
  incSources: CalcSourceEntry[];
  maxBlockBonusPct: number;
  maxBlockPct: number;
  maxSources: CalcSourceEntry[];
  finalPct: number;
  ehpMult: number;
}

export interface EhpBreakdown {
  hitPool: number;
  life: number;
  es: number;
  runicWard: number;
  enemyHitDamage: number;
  defendArmourMult: number;
  effectiveDefendArmour: number;
  maxPhysMitCapPct: number;
  physMitPct: number;
  avgEleResPct: number;
  avgEleCapPct: number;
  eleArmourToElePct: number;
  avgEleEffectiveMitPct: number;
  avgMitPct: number;
  rawEvadeChancePct: number;
  avoidMult: number;
  deflectPct: number;
  deflectEhpMult: number;
  blockPct: number;
  blockMult: number;
  overallEhp: number;
  survivalGrade: '안정' | '주의' | '위험';
  survivalReasonsKo: string[];
}

export interface SpiritBreakdown {
  pool: StatPoolBreakdown;
  persistentBuffResMult: number;
  reservations: SpiritReservationTrace[];
  reserved: number;
  free: number;
}

export interface OffenseBreakdown {
  skillId: string;
  skillNameKo: string;
  isAttack: boolean;
  unarmedQuarterstaff: boolean;
  baseGemLevel: number;
  skillLevelBonus: number;
  skillLevelSources: CalcSourceEntry[];
  effectiveGemLevel: number;
  quality: number;
  rawBaseAvg: number;
  flatAddMin: number;
  flatAddMax: number;
  flatAddSources: CalcSourceEntry[];
  incDmgPctRaw: number;
  incDmgPctTotal: number;
  incDmgSources: CalcSourceEntry[];
  moreDmgMult: number;
  moreDmgSources: CalcSourceEntry[];
  extraDmgPct: number;
  extraDmgSources: CalcSourceEntry[];
  baseCritPct: number;
  critIncPct: number;
  critIncSources: CalcSourceEntry[];
  flatCritBonusPct: number;
  flatCritSources: CalcSourceEntry[];
  critMoreMult: number;
  critMoreSources: CalcSourceEntry[];
  critsDisabled: boolean;
  rule10ZeroTreeCrit: boolean;
  effectiveCritChancePct: number;
  effectiveCritMultiPct: number;
  critMultiSources: CalcSourceEntry[];
  critAvgMult: number;
  enemyResPct: number;
  totalPenPct: number;
  penSources: CalcSourceEntry[];
  effectiveEnemyResPct: number;
  resMult: number;
  enemyDamageTakenIncPct: number;
  enemyTakenMult: number;
  baseSpeed: number;
  incSpeedPct: number;
  incSpeedSources: CalcSourceEntry[];
  moreSpeedMult: number;
  moreSpeedSources: CalcSourceEntry[];
  actionsPerSec: number;
  avgHit: number;
  effectiveDps: number;
  manaCostPerCast: number;
  manaPerSec: number;
}

export interface Pob2CalcBreakdown {
  assumptions: {
    level: number;
    resistPenaltyActs: number | null;
    resistPenaltyPct: number;
    conditionsEnabled: boolean;
    conditionalLinesSkipped: number;
    customModLineCount: number;
    enemyResPct: number;
    enemyDamageTakenIncPct: number;
    enemyHitDamage: number;
    smallPassiveEffectPct: number;
    rule10ZeroTreeCrit: boolean;
  };
  maxHits: Record<DamageTypeId, MaxHitBreakdown>;
  ehp: EhpBreakdown;
  pools: {
    life: StatPoolBreakdown;
    es: StatPoolBreakdown;
    runicWard: StatPoolBreakdown;
    armour: StatPoolBreakdown;
    evasion: StatPoolBreakdown;
  };
  deflect: DeflectBreakdown;
  block: BlockBreakdown;
  resistances: {
    fire: ResistanceBreakdown;
    cold: ResistanceBreakdown;
    lightning: ResistanceBreakdown;
    chaos: ResistanceBreakdown;
    averageElePct: number;
    averageEleCapPct: number;
    lowestEleType: ElementResId;
    lowestElePct: number;
    /** True when the lowest single elemental resistance is below the 3-element averaged summary. */
    hasSingleElementGap: boolean;
  };
  spirit: SpiritBreakdown;
  attributes: {
    str: StatPoolBreakdown;
    dex: StatPoolBreakdown;
    int: StatPoolBreakdown;
  };
  offense: OffenseBreakdown | null;
}

const CATEGORY_ORDER: readonly CalcSourceCategory[] = [
  'base',
  'quest',
  'tree',
  'ascendancy',
  'anoint',
  'jewel',
  'gearBase',
  'gearMod',
  'rune',
  'flask',
  'charm',
  'support',
  'custom',
  'derived',
];

export const CALC_CATEGORY_LABEL_KO: Record<CalcSourceCategory, string> = {
  base: '기본',
  quest: '퀘스트 보상',
  tree: '패시브 트리',
  ascendancy: '전직 패시브',
  anoint: '목걸이 성유',
  jewel: '주얼',
  gearBase: '장비 기본',
  gearMod: '장비 옵션',
  rune: '룬 · 영혼 핵',
  flask: '플라스크',
  charm: '호신부',
  support: '보조 젬 · 퀄리티',
  custom: '사용자 지정',
  derived: '파생 규칙',
};

const round1 = (value: number): number => Math.round(value * 10) / 10;
const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Groups source entries into canonical categories with per-category subtotals. */
export function groupCalcSources(
  entries: readonly CalcSourceEntry[],
  mode: 'sum' | 'product' = 'sum',
): CalcCategorySubtotal[] {
  const buckets = new Map<CalcSourceCategory, CalcSourceEntry[]>();
  for (const entry of entries) {
    const list = buckets.get(entry.category);
    if (list) list.push(entry);
    else buckets.set(entry.category, [entry]);
  }
  const result: CalcCategorySubtotal[] = [];
  for (const category of CATEGORY_ORDER) {
    const list = buckets.get(category);
    if (!list || list.length === 0) continue;
    const sorted = [...list].sort((a, b) =>
      mode === 'product'
        ? Math.abs(b.value - 1) - Math.abs(a.value - 1)
        : Math.abs(b.value) - Math.abs(a.value),
    );
    const total =
      mode === 'product'
        ? sorted.reduce((acc, item) => acc * item.value, 1)
        : sorted.reduce((acc, item) => acc + item.value, 0);
    result.push({
      category,
      labelKo: CALC_CATEGORY_LABEL_KO[category],
      total,
      count: sorted.length,
      entries: sorted,
    });
  }
  return result;
}

function computeNonPhysMaxHit(params: {
  type: Exclude<DamageTypeId, 'physical'>;
  labelKo: string;
  hitPool: number;
  hitPoolNoteKo: string;
  res: ResistanceBreakdown;
  effectiveDefendArmour: number;
  armourSharePct: number;
  enemyHitDamage: number;
}): MaxHitBreakdown {
  const { type, labelKo, hitPool, hitPoolNoteKo, res, effectiveDefendArmour, armourSharePct, enemyHitDamage } = params;
  if (res.immune) {
    return {
      type,
      labelKo,
      hitPool: 0,
      hitPoolNoteKo: res.immuneNoteKo ?? '피해 면역',
      resistancePct: 100,
      resistanceCapPct: 100,
      overcapPct: null,
      armourApplied: 0,
      armourSharePct: 0,
      armourMitPct: 0,
      effectiveMitPct: 100,
      maxHit: null,
      immune: true,
      isWeakest: false,
    };
  }

  const baseResMit = Math.max(-0.6, res.effectivePct / 100);
  const incomingAfterRes = enemyHitDamage * (1 - Math.max(0, baseResMit));
  const armourPool = effectiveDefendArmour * (armourSharePct / 100);
  const armourMitRatio =
    armourPool > 0 ? Math.min(0.75, armourPool / (armourPool + 12 * Math.max(400, incomingAfterRes))) : 0;
  const effectiveMitRatio = Math.min(0.95, 1 - (1 - baseResMit) * (1 - armourMitRatio));
  const maxHit = Math.round(hitPool / Math.max(0.05, 1 - effectiveMitRatio));

  return {
    type,
    labelKo,
    hitPool: Math.round(hitPool),
    hitPoolNoteKo,
    resistancePct: res.effectivePct,
    resistanceCapPct: res.capPct,
    overcapPct: res.overcapPct,
    armourApplied: Math.round(armourPool),
    armourSharePct: round1(armourSharePct),
    armourMitPct: round1(armourMitRatio * 100),
    effectiveMitPct: round1(effectiveMitRatio * 100),
    maxHit,
    immune: false,
    isWeakest: false,
  };
}

function buildResistance(params: {
  id: ResistId;
  labelKo: string;
  additivePct: number;
  multiplier?: number;
  multiplierNoteKo?: string | null;
  maxResBonusPct: number;
  immune?: boolean;
  immuneNoteKo?: string | null;
  sources: CalcSourceEntry[];
  maxResSources: CalcSourceEntry[];
}): ResistanceBreakdown {
  const {
    id,
    labelKo,
    additivePct,
    multiplier = 1,
    multiplierNoteKo = null,
    maxResBonusPct,
    immune = false,
    immuneNoteKo = null,
    sources,
    maxResSources,
  } = params;
  const rawPct = Math.round(additivePct * multiplier);
  const capPct = immune ? 100 : Math.max(-60, Math.min(90, 75 + Math.round(maxResBonusPct)));
  const effectivePct = immune ? 100 : Math.min(capPct, Math.max(-60, rawPct));
  const overcapPct = immune ? null : rawPct - capPct;
  return {
    id,
    labelKo,
    additivePct: round1(additivePct),
    multiplier,
    multiplierNoteKo,
    rawPct,
    capPct,
    maxResBonusPct: Math.round(maxResBonusPct),
    effectivePct,
    overcapPct,
    immune,
    immuneNoteKo,
    sources,
    maxResSources,
  };
}

/**
 * Full transparent breakdown of the PoB2 build calculation:
 * Base/Flat -> Increased % -> More Multiplier -> Post/Override for Life, ES, Armour, Evasion,
 * Runic Ward, Spirit, Attributes, per-element & Chaos Resistances, per-damage-type Max Hits,
 * EHP formula steps, and active skill DPS stages.
 */
export function calculatePob2Breakdown(
  tree: Pob2TreeData,
  gemsData: Pob2GemsData,
  socketablesData: Pob2SocketablesData,
  state: Pob2BuildState,
): Pob2CalcBreakdown {
  const { report, trace } = executePob2BuildWithTrace(tree, gemsData, socketablesData, state);

  // Forged in Flame shares fire-only maximum resistance modifiers to cold and lightning.
  const fireOnlyMaxResSources = trace.sources.maxFireRes.filter((entry) => !/elemental|원소/i.test(entry.rawLine ?? ''));
  const fireOnlyMaxResTotal = fireOnlyMaxResSources.reduce((sum, entry) => sum + entry.value, 0);
  const maxColdSources = [...trace.sources.maxColdRes];
  const maxLightningSources = [...trace.sources.maxLightningRes];
  let maxColdBonus = trace.maxColdResBonus;
  let maxLightningBonus = trace.maxLightningResBonus;
  if (trace.forgedInFlame && fireOnlyMaxResTotal !== 0) {
    const sharedEntry: CalcSourceEntry = {
      category: 'derived',
      sourceKo: '파생 규칙',
      detailKo: '화염 속 단련 (최대 화염 저항 공유)',
      value: fireOnlyMaxResTotal,
    };
    maxColdSources.push(sharedEntry);
    maxLightningSources.push(sharedEntry);
    maxColdBonus += fireOnlyMaxResTotal;
    maxLightningBonus += fireOnlyMaxResTotal;
  }

  const fireRes = buildResistance({
    id: 'fire',
    labelKo: '화염 저항',
    additivePct: trace.fireResRaw,
    maxResBonusPct: trace.maxFireResBonus,
    sources: trace.sources.fireRes,
    maxResSources: trace.sources.maxFireRes,
  });
  const coldRes = buildResistance({
    id: 'cold',
    labelKo: '냉기 저항',
    additivePct: trace.coldResRaw,
    maxResBonusPct: maxColdBonus,
    sources: trace.sources.coldRes,
    maxResSources: maxColdSources,
  });
  const lightningRes = buildResistance({
    id: 'lightning',
    labelKo: '번개 저항',
    additivePct: trace.lightningResRaw,
    maxResBonusPct: maxLightningBonus,
    sources: trace.sources.lightningRes,
    maxResSources: maxLightningSources,
  });
  const chaosRes = buildResistance({
    id: 'chaos',
    labelKo: '카오스 저항',
    additivePct: trace.chaosResAdditive,
    multiplier: trace.doubleChaosRes ? 2 : 1,
    multiplierNoteKo: trace.doubleChaosRes ? '카오스 저항 2배 규칙 적용' : null,
    maxResBonusPct: trace.maxChaosResBonus,
    immune: trace.hasChaosInoculation,
    immuneNoteKo: trace.hasChaosInoculation ? '카오스 면역 (Chaos Inoculation)' : null,
    sources: trace.sources.chaosRes,
    maxResSources: trace.sources.maxChaosRes,
  });

  const eleEntries: Array<{ id: ElementResId; pct: number }> = [
    { id: 'fire', pct: fireRes.effectivePct },
    { id: 'cold', pct: coldRes.effectivePct },
    { id: 'lightning', pct: lightningRes.effectivePct },
  ];
  const lowestEle = eleEntries.reduce((min, item) => (item.pct < min.pct ? item : min), eleEntries[0]);

  const effectiveDefendArmour = report.totalArmour * trace.defendArmourMult;
  const hitPool = trace.hitPool;
  const stdHitPoolNoteKo =
    report.totalRunicWard > 0
      ? '생명력 + ES + 룬 수호'
      : report.totalEs > 0
        ? '생명력 + 에너지 보호막'
        : '생명력';

  const physicalMaxHit: MaxHitBreakdown = {
    type: 'physical',
    labelKo: '물리',
    hitPool,
    hitPoolNoteKo: stdHitPoolNoteKo,
    resistancePct: null,
    resistanceCapPct: null,
    overcapPct: null,
    armourApplied: Math.round(effectiveDefendArmour),
    armourSharePct: Math.round(trace.defendArmourMult * 100),
    armourMitPct: report.physMitigationPct,
    effectiveMitPct: report.physMitigationPct,
    maxHit: report.physMaxHit,
    immune: false,
    isWeakest: false,
  };

  const fireMaxHit = computeNonPhysMaxHit({
    type: 'fire',
    labelKo: '화염',
    hitPool,
    hitPoolNoteKo: stdHitPoolNoteKo,
    res: fireRes,
    effectiveDefendArmour,
    armourSharePct: trace.armourToElePct + trace.armourToFirePct,
    enemyHitDamage: trace.config.enemyHitDamage,
  });
  const coldMaxHit = computeNonPhysMaxHit({
    type: 'cold',
    labelKo: '냉기',
    hitPool,
    hitPoolNoteKo: stdHitPoolNoteKo,
    res: coldRes,
    effectiveDefendArmour,
    armourSharePct: trace.armourToElePct + trace.armourToColdPct,
    enemyHitDamage: trace.config.enemyHitDamage,
  });
  const lightningMaxHit = computeNonPhysMaxHit({
    type: 'lightning',
    labelKo: '번개',
    hitPool,
    hitPoolNoteKo: stdHitPoolNoteKo,
    res: lightningRes,
    effectiveDefendArmour,
    armourSharePct: trace.armourToElePct + trace.armourToLightningPct,
    enemyHitDamage: trace.config.enemyHitDamage,
  });
  // PoE 2: Chaos damage deals 2x damage to Energy Shield, so ES absorbs half its value against Chaos hits.
  const chaosPool = report.totalLife + report.totalEs / 2 + report.totalRunicWard;
  const chaosHitPoolNoteKo =
    report.totalEs > 0
      ? report.totalRunicWard > 0
        ? '생명력 + ES×0.5 + 룬 수호 (카오스 ES 2배 피해)'
        : '생명력 + ES×0.5 (카오스 ES 2배 피해)'
      : report.totalRunicWard > 0
        ? '생명력 + 룬 수호'
        : '생명력';
  const chaosMaxHit = computeNonPhysMaxHit({
    type: 'chaos',
    labelKo: '카오스',
    hitPool: chaosPool,
    hitPoolNoteKo: chaosHitPoolNoteKo,
    res: chaosRes,
    effectiveDefendArmour,
    armourSharePct: trace.armourToChaosPct,
    enemyHitDamage: trace.config.enemyHitDamage,
  });

  const maxHits: Record<DamageTypeId, MaxHitBreakdown> = {
    physical: physicalMaxHit,
    fire: fireMaxHit,
    cold: coldMaxHit,
    lightning: lightningMaxHit,
    chaos: chaosMaxHit,
  };
  const finiteHits = Object.values(maxHits)
    .map((m) => m.maxHit)
    .filter((v): v is number => v !== null);
  if (finiteHits.length > 0) {
    const weakestVal = Math.min(...finiteHits);
    for (const item of Object.values(maxHits)) {
      if (!item.immune && item.maxHit === weakestVal) item.isWeakest = true;
    }
  }

  // Survival grade explanation matching calculatePob2Build thresholds
  const survivalReasonsKo: string[] = [];
  if (report.eleResPct < 70) survivalReasonsKo.push(`평균 원소 저항 ${report.eleResPct}% (위험 기준 70% 미만)`);
  else if (report.eleResPct < 75) survivalReasonsKo.push(`평균 원소 저항 ${report.eleResPct}% (주의 기준 75% 미만)`);
  if (hitPool < 2800) survivalReasonsKo.push(`피격 풀 ${hitPool.toLocaleString('ko-KR')} (위험 기준 2,800 미만)`);
  if (report.overallEhp < 14000) {
    survivalReasonsKo.push(`유효 체력 ${report.overallEhp.toLocaleString('ko-KR')} (위험 기준 14,000 미만)`);
  } else if (report.overallEhp < 22000) {
    survivalReasonsKo.push(`유효 체력 ${report.overallEhp.toLocaleString('ko-KR')} (주의 기준 22,000 미만)`);
  }
  if (report.chaosResPct < 20) survivalReasonsKo.push(`카오스 저항 ${report.chaosResPct}% (주의 기준 20% 미만)`);
  if (survivalReasonsKo.length === 0) {
    survivalReasonsKo.push('평균 원소 저항 75% 이상, 카오스 저항 20% 이상, 피격 풀 2,800 이상, 유효 체력 22,000 이상을 충족합니다.');
  }

  const computedLife = Math.max(1, Math.round(Math.max(1, trace.flatLife) * Math.max(0, 1 + trace.incLifePct / 100) * Math.max(0.05, trace.moreLifeMult)));
  const lifePool: StatPoolBreakdown = {
    key: 'life',
    labelKo: '최대 생명력',
    flatTotal: round1(trace.flatLife),
    incPctTotal: round1(trace.incLifePct),
    moreMult: round2(trace.moreLifeMult),
    computed: computedLife,
    postAdd: 0,
    postAddEntries: [],
    overrideValue: trace.hasChaosInoculation ? 1 : null,
    overrideNoteKo: trace.hasChaosInoculation ? '카오스 면역 (최대 생명력 1 고정)' : null,
    final: report.totalLife,
    flatSources: trace.sources.flatLife,
    incSources: trace.sources.incLife,
    moreSources: trace.sources.moreLife,
  };

  const esPool: StatPoolBreakdown = {
    key: 'es',
    labelKo: '에너지 보호막',
    flatTotal: round1(trace.flatEs),
    incPctTotal: round1(trace.incEsPct),
    moreMult: 1,
    computed: report.totalEs,
    postAdd: 0,
    postAddEntries: [],
    overrideValue: null,
    overrideNoteKo: null,
    final: report.totalEs,
    flatSources: trace.sources.flatEs,
    incSources: trace.sources.incEs,
    moreSources: [],
  };

  const runicWardPool: StatPoolBreakdown = {
    key: 'runicWard',
    labelKo: '룬 수호',
    flatTotal: round1(trace.runicWard),
    incPctTotal: 0,
    moreMult: 1,
    computed: report.totalRunicWard,
    postAdd: 0,
    postAddEntries: [],
    overrideValue: null,
    overrideNoteKo: null,
    final: report.totalRunicWard,
    flatSources: trace.sources.runicWard,
    incSources: [],
    moreSources: [],
  };

  const armourComputed = Math.round(trace.flatArmour * (1 + trace.incArmourPct / 100));
  const armourPostEntries: CalcSourceEntry[] =
    trace.esAddedToArmour !== 0
      ? [
          {
            category: 'derived',
            sourceKo: '파생 규칙',
            detailKo: `${trace.esAddedToArmourLabels[0] ?? '보호막→방어도 전환'} (ES ${report.totalEs.toLocaleString('ko-KR')}의 ${trace.esAddedToArmourPct}%)`,
            value: trace.esAddedToArmour,
          },
        ]
      : [];
  const armourPool: StatPoolBreakdown = {
    key: 'armour',
    labelKo: '방어도',
    flatTotal: round1(trace.flatArmour),
    incPctTotal: round1(trace.incArmourPct),
    moreMult: 1,
    computed: armourComputed,
    postAdd: trace.esAddedToArmour,
    postAddEntries: armourPostEntries,
    overrideValue: null,
    overrideNoteKo: null,
    final: report.totalArmour,
    flatSources: trace.sources.flatArmour,
    incSources: trace.sources.incArmour,
    moreSources: [],
  };

  const evasionPool: StatPoolBreakdown = {
    key: 'evasion',
    labelKo: '회피',
    flatTotal: round1(trace.flatEvasion),
    incPctTotal: round1(trace.incEvasionPct),
    moreMult: 1,
    computed: report.totalEvasion,
    postAdd: 0,
    postAddEntries: [],
    overrideValue: null,
    overrideNoteKo: null,
    final: report.totalEvasion,
    flatSources: trace.sources.flatEvasion,
    incSources: trace.sources.incEvasion,
    moreSources: [],
  };

  const spiritPool: StatPoolBreakdown = {
    key: 'spirit',
    labelKo: '정신력',
    flatTotal: round1(trace.rawSpirit),
    incPctTotal: round1(trace.incSpiritPct),
    moreMult: 1,
    computed: report.totalSpirit,
    postAdd: 0,
    postAddEntries: [],
    overrideValue: null,
    overrideNoteKo: null,
    final: report.totalSpirit,
    flatSources: trace.sources.spirit,
    incSources: trace.sources.incSpirit,
    moreSources: [],
  };

  const strPool: StatPoolBreakdown = {
    key: 'str',
    labelKo: '힘',
    flatTotal: round1(trace.rawStr),
    incPctTotal: round1(trace.incStrPct),
    moreMult: 1,
    computed: report.str,
    postAdd: 0,
    postAddEntries: [],
    overrideValue: null,
    overrideNoteKo: null,
    final: report.str,
    flatSources: trace.sources.str,
    incSources: trace.sources.incStr,
    moreSources: [],
  };
  const dexPool: StatPoolBreakdown = {
    key: 'dex',
    labelKo: '민첩',
    flatTotal: round1(trace.rawDex),
    incPctTotal: round1(trace.incDexPct),
    moreMult: 1,
    computed: report.dex,
    postAdd: 0,
    postAddEntries: [],
    overrideValue: null,
    overrideNoteKo: null,
    final: report.dex,
    flatSources: trace.sources.dex,
    incSources: trace.sources.incDex,
    moreSources: [],
  };
  const intPool: StatPoolBreakdown = {
    key: 'int',
    labelKo: '지능',
    flatTotal: round1(trace.rawInt),
    incPctTotal: round1(trace.incIntPct),
    moreMult: 1,
    computed: report.int,
    postAdd: 0,
    postAddEntries: [],
    overrideValue: null,
    overrideNoteKo: null,
    final: report.int,
    flatSources: trace.sources.int,
    incSources: trace.sources.incInt,
    moreSources: [],
  };

  const offense: OffenseBreakdown | null = trace.offense
    ? {
        skillId: trace.offense.skillId,
        skillNameKo: trace.offense.skillNameKo,
        isAttack: trace.offense.isAttack,
        unarmedQuarterstaff: trace.offense.unarmedQuarterstaff,
        baseGemLevel: trace.offense.baseGemLevel,
        skillLevelBonus: trace.offense.skillLevelBonus,
        skillLevelSources: trace.sources.skillLevel,
        effectiveGemLevel: trace.offense.effectiveGemLevel,
        quality: trace.offense.quality,
        rawBaseAvg: round1(trace.offense.rawBaseAvg),
        flatAddMin: Math.round(trace.offense.flatAddMin),
        flatAddMax: Math.round(trace.offense.flatAddMax),
        flatAddSources: trace.sources.flatAdd,
        incDmgPctRaw: round1(trace.offense.rawIncDmgPct),
        incDmgPctTotal: trace.offense.totalIncDmgPct,
        incDmgSources: [...trace.sources.incDmg, ...trace.offense.supportIncDmg],
        moreDmgMult: trace.offense.totalMoreMult,
        moreDmgSources: [...trace.sources.moreDmg, ...trace.offense.supportMoreDmg],
        extraDmgPct: trace.offense.totalExtraDmgPct,
        extraDmgSources: [...trace.sources.extraDmg, ...trace.offense.supportExtraDmg],
        baseCritPct: round1(trace.offense.baseCritPct),
        critIncPct: round1(trace.offense.critIncPct),
        critIncSources: [...trace.sources.critInc, ...trace.offense.supportCritInc],
        flatCritBonusPct: round1(trace.offense.flatCritBonusPct),
        flatCritSources: trace.sources.flatCrit,
        critMoreMult: round2(trace.offense.critMoreMult),
        critMoreSources: [...trace.sources.critMore, ...trace.offense.supportCritMore],
        critsDisabled: trace.offense.critsDisabled,
        rule10ZeroTreeCrit: trace.rule10ZeroTreeCrit,
        effectiveCritChancePct: trace.offense.effectiveCritChancePct,
        effectiveCritMultiPct: trace.offense.effectiveCritMultiPct,
        critMultiSources: [...trace.sources.critMulti, ...trace.offense.supportCritMulti],
        critAvgMult: round2(trace.offense.critAvgMult),
        enemyResPct: trace.offense.enemyResPct,
        totalPenPct: trace.offense.totalPenPct,
        penSources: [...trace.sources.pen, ...trace.offense.supportPen],
        effectiveEnemyResPct: trace.offense.effectiveEnemyResPct,
        resMult: round2(trace.offense.resMult),
        enemyDamageTakenIncPct: trace.offense.enemyDamageTakenIncPct,
        enemyTakenMult: round2(trace.offense.enemyTakenMult),
        baseSpeed: round2(trace.offense.baseSpeed),
        incSpeedPct: round1(trace.offense.incSpeedPct),
        incSpeedSources: [...trace.sources.incSpeed, ...trace.offense.supportIncSpeed],
        moreSpeedMult: round2(trace.offense.moreSpeedMult),
        moreSpeedSources: [...trace.sources.moreSpeed, ...trace.offense.supportMoreSpeed],
        actionsPerSec: trace.offense.actionsPerSec,
        avgHit: trace.offense.avgHit,
        effectiveDps: trace.offense.effectiveDps,
        manaCostPerCast: trace.offense.manaCostPerCast,
        manaPerSec: trace.offense.manaPerSec,
      }
    : null;

  return {
    assumptions: {
      level: trace.level,
      resistPenaltyActs: trace.config.resistPenaltyActs,
      resistPenaltyPct: report.resistPenaltyPct,
      conditionsEnabled: trace.config.conditions !== null,
      conditionalLinesSkipped: report.conditionalLinesSkipped,
      customModLineCount: trace.config.customModLines.length,
      enemyResPct: state.enemyResPct,
      enemyDamageTakenIncPct: trace.config.enemyDamageTakenIncPct,
      enemyHitDamage: trace.config.enemyHitDamage,
      smallPassiveEffectPct: trace.smallPassiveEffectPct,
      rule10ZeroTreeCrit: trace.rule10ZeroTreeCrit,
    },
    maxHits,
    ehp: {
      hitPool,
      life: report.totalLife,
      es: report.totalEs,
      runicWard: report.totalRunicWard,
      enemyHitDamage: trace.config.enemyHitDamage,
      defendArmourMult: round2(trace.defendArmourMult),
      effectiveDefendArmour: Math.round(effectiveDefendArmour),
      maxPhysMitCapPct: Math.round(trace.maxPhysMitRatioCap * 100),
      physMitPct: report.physMitigationPct,
      avgEleResPct: report.eleResPct,
      avgEleCapPct: report.maxEleResPct,
      eleArmourToElePct: trace.armourToElePct,
      avgEleEffectiveMitPct: round1(trace.effectiveEleMit * 100),
      avgMitPct: round1(trace.avgMit * 100),
      rawEvadeChancePct: round1(trace.rawEvadeChance * 100),
      avoidMult: round2(trace.avoidMult),
      deflectPct: report.effectiveDeflectPct,
      deflectEhpMult: round2(trace.deflectEhpMult),
      blockPct: round1(trace.effectiveBlockPct),
      blockMult: round2(trace.blockMult),
      overallEhp: report.overallEhp,
      survivalGrade: report.survivalGrade,
      survivalReasonsKo,
    },
    pools: {
      life: lifePool,
      es: esPool,
      runicWard: runicWardPool,
      armour: armourPool,
      evasion: evasionPool,
    },
    deflect: {
      directPct: round1(trace.directDeflectPct),
      directSources: trace.sources.deflect,
      evasionPool: report.totalEvasion,
      armourToDeflectPct: trace.deflectFromArmourPct,
      armourContribution: Math.round(report.totalArmour * (trace.deflectFromArmourPct / 100)),
      deflectPool: trace.deflectPool,
      poolBonusPct: trace.evaDeflectBonus,
      finalPct: report.effectiveDeflectPct,
      ehpMult: round2(trace.deflectEhpMult),
    },
    block: {
      hasShieldEquipped: trace.hasShieldEquipped,
      basePct: trace.hasShieldEquipped ? 25 : 0,
      incBlockPct: round1(trace.incBlockPct),
      incSources: trace.sources.incBlock,
      maxBlockBonusPct: trace.maxBlockBonus,
      maxBlockPct: trace.maxBlockPct,
      maxSources: trace.sources.maxBlock,
      finalPct: round1(trace.effectiveBlockPct),
      ehpMult: round2(trace.blockMult),
    },
    resistances: {
      fire: fireRes,
      cold: coldRes,
      lightning: lightningRes,
      chaos: chaosRes,
      averageElePct: report.eleResPct,
      averageEleCapPct: report.maxEleResPct,
      lowestEleType: lowestEle.id,
      lowestElePct: lowestEle.pct,
      hasSingleElementGap: lowestEle.pct < report.eleResPct,
    },
    spirit: {
      pool: spiritPool,
      persistentBuffResMult: round2(trace.persistentBuffResMult),
      reservations: trace.spiritReservations,
      reserved: report.reservedSpirit,
      free: report.freeSpirit,
    },
    attributes: {
      str: strPool,
      dex: dexPool,
      int: intPool,
    },
    offense,
  };
}
