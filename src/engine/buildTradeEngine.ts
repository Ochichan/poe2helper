import { activeGearSet, equipActiveSlot, gearInWeaponSet } from './activeGear';
import {
  GEAR_SLOT_LABELS_KO,
  createGearSlotFromPastedItem,
  guessGearSlotFromItemText,
} from '../data/poe2ItemCatalog';
import type {
  EquippedGearSlot,
  GearSlotId,
  Pob2BuildState,
  Pob2CalcReport,
  Pob2GemsData,
  Pob2SocketablesData,
  Pob2TreeData,
} from '../types/pob2';
import type { TradePreset } from '../types/poe2';
import type { PobOutputs } from '../types/pobPrecise';
import { parsePoe2ItemText } from './itemParser';
import { calculatePob2Build, resolveEffectiveGear } from './pob2Engine';
import { buildOfficialTradeUrl } from './tradeEngine';

export type TradeWeightObjective = 'balanced' | 'dps' | 'ehp';

export interface StatWeightProbe {
  id: string;
  statId: string;
  labelKo: string;
  labelEn: string;
  sampleLine: string;
  unitDivisor: number;
  slots: GearSlotId[] | 'all';
  archetype?: 'spell' | 'attack' | 'attack_proj' | 'attack_melee' | 'minion';
}

export interface StatWeightResult {
  id: string;
  statId: string;
  labelKo: string;
  labelEn: string;
  sampleLine: string;
  dpsGainPct: number;
  ehpGainPct: number;
  score: number;
  tradeWeight: number;
}

export interface SlotTradeWeightsReport {
  slotId: GearSlotId;
  slotKo: string;
  objective: TradeWeightObjective;
  weights: StatWeightResult[];
  tradeUrlKr: string;
  tradeUrlGlobal: string;
  minWeightedSum: number;
  maxExaltPrice: number;
}

export interface ItemComparisonDelta {
  key: string;
  labelKo: string;
  before: number;
  after: number;
  delta: number;
  deltaPct: number | null;
  unit: '' | '%';
  higherIsBetter: boolean;
}

export interface PastedItemComparisonResult {
  slotId: GearSlotId;
  slotKo: string;
  candidate: EquippedGearSlot;
  currentItemNameKo: string;
  dpsBefore: number;
  dpsAfter: number;
  dpsDeltaPct: number;
  ehpBefore: number;
  ehpAfter: number;
  ehpDeltaPct: number;
  verdict: 'upgrade' | 'sidegrade' | 'downgrade';
  verdictLabelKo: string;
  rows: ItemComparisonDelta[];
}

export const SLOT_TO_TRADE_CATEGORY: Record<GearSlotId, string> = {
  weapon: 'weapon',
  offhand: 'armour.shield',
  helmet: 'armour.helmet',
  body_armour: 'armour.chest',
  gloves: 'armour.gloves',
  boots: 'armour.boots',
  amulet: 'accessory.amulet',
  ring_1: 'accessory.ring',
  ring_2: 'accessory.ring',
  belt: 'accessory.belt',
};

export const STAT_WEIGHT_PROBES: StatWeightProbe[] = [
  {
    id: 'w-life',
    statId: 'explicit.stat_3299347043',
    labelKo: '최대 생명력 (+100 기준)',
    labelEn: '+maximum Life',
    sampleLine: '+100 to maximum Life',
    unitDivisor: 100,
    slots: 'all',
  },
  {
    id: 'w-es',
    statId: 'explicit.stat_4052037485',
    labelKo: '최대 에너지 보호막 (+120 기준 · 방어구)',
    labelEn: '+maximum Energy Shield (Local)',
    sampleLine: '+120 to maximum Energy Shield',
    unitDivisor: 120,
    slots: ['helmet', 'body_armour', 'gloves', 'boots', 'offhand'],
  },
  {
    id: 'w-es-global',
    statId: 'explicit.stat_3489782002',
    labelKo: '최대 에너지 보호막 (+60 기준 · 장신구)',
    labelEn: '+maximum Energy Shield',
    sampleLine: '+60 to maximum Energy Shield',
    unitDivisor: 60,
    slots: ['amulet', 'ring_1', 'ring_2'],
  },
  {
    id: 'w-armour',
    statId: 'explicit.stat_3484657501',
    labelKo: '방어도 (+400 기준 · 방어구)',
    labelEn: '+Armour (Local)',
    sampleLine: '+400 to Armour',
    unitDivisor: 400,
    slots: ['helmet', 'body_armour', 'gloves', 'boots', 'offhand'],
  },
  {
    id: 'w-armour-global',
    statId: 'explicit.stat_809229260',
    labelKo: '방어도 (+300 기준 · 허리띠)',
    labelEn: '+Armour',
    sampleLine: '+300 to Armour',
    unitDivisor: 300,
    slots: ['belt'],
  },
  {
    id: 'w-evasion',
    statId: 'explicit.stat_53045048',
    labelKo: '회피 (+400 기준)',
    labelEn: '+Evasion Rating',
    sampleLine: '+400 to Evasion Rating',
    unitDivisor: 400,
    slots: ['helmet', 'body_armour', 'gloves', 'boots', 'offhand'],
  },
  {
    id: 'w-deflect',
    statId: 'explicit.stat_3033371881',
    labelKo: '회피 기반 굴절 평점 (+20% 기준)',
    labelEn: 'Gain Deflection Rating equal to % of Evasion Rating',
    sampleLine: 'Gain Deflection Rating equal to 20% of Evasion Rating',
    unitDivisor: 20,
    slots: ['body_armour', 'gloves', 'boots', 'offhand'],
  },
  {
    id: 'w-ward',
    statId: 'explicit.stat_3336230913',
    labelKo: '룬 수호 (+180 기준)',
    labelEn: '+Runic Ward',
    sampleLine: '+180 to Runic Ward',
    unitDivisor: 180,
    slots: ['helmet', 'body_armour', 'offhand', 'belt'],
  },
  {
    id: 'w-all-res',
    statId: 'explicit.stat_2901986750',
    labelKo: '모든 원소 저항 (+24% 기준)',
    labelEn: '+all Elemental Resistances',
    sampleLine: '+24% to all Elemental Resistances',
    unitDivisor: 24,
    slots: 'all',
  },
  {
    id: 'w-chaos-res',
    statId: 'explicit.stat_2923486259',
    labelKo: '카오스 저항 (+25% 기준)',
    labelEn: '+Chaos Resistance',
    sampleLine: '+25% to Chaos Resistance',
    unitDivisor: 25,
    slots: 'all',
  },
  {
    id: 'w-max-res',
    statId: 'explicit.stat_1978899297',
    labelKo: '최대 원소 저항 (+2% 기준)',
    labelEn: '+maximum Elemental Resistances',
    sampleLine: '+2% to maximum Elemental Resistances',
    unitDivisor: 2,
    slots: ['body_armour', 'offhand', 'amulet'],
  },
  {
    id: 'w-skill-lvl',
    statId: 'explicit.stat_124131830',
    labelKo: '모든 주문 스킬 레벨 (+2 기준)',
    labelEn: '+Level of all Spell Skills',
    sampleLine: '+2 to Level of all Spell Skills',
    unitDivisor: 2,
    slots: ['weapon', 'offhand', 'amulet'],
    archetype: 'spell',
  },
  {
    id: 'w-proj-lvl',
    statId: 'explicit.stat_1202301673',
    labelKo: '모든 투사체 스킬 레벨 (+2 기준)',
    labelEn: '+Level of all Projectile Skills',
    sampleLine: '+2 to Level of all Projectile Skills',
    unitDivisor: 2,
    slots: ['weapon', 'offhand', 'amulet'],
    archetype: 'attack_proj',
  },
  {
    id: 'w-melee-lvl',
    statId: 'explicit.stat_9187492',
    labelKo: '모든 근접 스킬 레벨 (+2 기준)',
    labelEn: '+Level of all Melee Skills',
    sampleLine: '+2 to Level of all Melee Skills',
    unitDivisor: 2,
    slots: ['weapon', 'gloves', 'amulet'],
    archetype: 'attack_melee',
  },
  {
    id: 'w-minion-lvl',
    statId: 'explicit.stat_2162097452',
    labelKo: '모든 소환수 스킬 레벨 (+2 기준)',
    labelEn: '+Level of all Minion Skills',
    sampleLine: '+2 to Level of all Minion Skills',
    unitDivisor: 2,
    slots: ['weapon', 'offhand', 'helmet', 'amulet'],
    archetype: 'minion',
  },
  {
    id: 'w-inc-dmg',
    statId: 'explicit.stat_2974417149',
    labelKo: '주문 피해 증가 (+60% 기준)',
    labelEn: '% increased Spell Damage',
    sampleLine: '60% increased Spell Damage',
    unitDivisor: 60,
    slots: ['weapon', 'offhand', 'amulet', 'ring_1', 'ring_2', 'gloves'],
    archetype: 'spell',
  },
  {
    id: 'w-phys-dmg',
    statId: 'explicit.stat_1509134228',
    labelKo: '무기 물리 피해 증가 (+60% 기준)',
    labelEn: '% increased Physical Damage',
    sampleLine: '60% increased Physical Damage',
    unitDivisor: 60,
    slots: ['weapon'],
    archetype: 'attack',
  },
  {
    id: 'w-attack-dmg',
    statId: 'explicit.stat_2843214518',
    labelKo: '공격 피해 증가 (+40% 기준)',
    labelEn: '% increased Attack Damage',
    sampleLine: '40% increased Attack Damage',
    unitDivisor: 40,
    slots: ['offhand', 'amulet', 'ring_1', 'ring_2', 'gloves'],
    archetype: 'attack',
  },
  {
    id: 'w-minion-dmg',
    statId: 'explicit.stat_1589917703',
    labelKo: '소환수 피해 증가 (+60% 기준)',
    labelEn: 'Minions deal % increased Damage',
    sampleLine: 'Minions deal 60% increased Damage',
    unitDivisor: 60,
    slots: ['weapon', 'offhand', 'amulet', 'ring_1', 'ring_2', 'helmet'],
    archetype: 'minion',
  },
  {
    id: 'w-extra-ele',
    statId: 'explicit.stat_3015669065',
    labelKo: '추가 화염 피해 (+20% 기준)',
    labelEn: 'Gain % as Extra Fire Damage',
    sampleLine: 'Gain 20% of Damage as Extra Fire Damage',
    unitDivisor: 20,
    slots: ['weapon', 'offhand', 'amulet'],
  },
  {
    id: 'w-speed',
    statId: 'explicit.stat_2891184298',
    labelKo: '시전 속도 (+16% 기준)',
    labelEn: '% increased Cast Speed',
    sampleLine: '16% increased Cast Speed',
    unitDivisor: 16,
    slots: ['weapon', 'offhand', 'gloves', 'ring_1', 'ring_2', 'amulet'],
    archetype: 'spell',
  },
  {
    id: 'w-attack-speed-local',
    statId: 'explicit.stat_210067635',
    labelKo: '무기 공격 속도 (+16% 기준)',
    labelEn: '% increased Attack Speed (Local)',
    sampleLine: '16% increased Attack Speed',
    unitDivisor: 16,
    slots: ['weapon'],
    archetype: 'attack',
  },
  {
    id: 'w-attack-speed',
    statId: 'explicit.stat_681332047',
    labelKo: '공격 속도 (+12% 기준)',
    labelEn: '% increased Attack Speed',
    sampleLine: '12% increased Attack Speed',
    unitDivisor: 12,
    slots: ['offhand', 'gloves', 'ring_1', 'ring_2', 'amulet'],
    archetype: 'attack',
  },
  {
    id: 'w-minion-speed',
    statId: 'explicit.stat_3091578504',
    labelKo: '소환수 공격/시전 속도 (+16% 기준)',
    labelEn: 'Minions have % increased Attack and Cast Speed',
    sampleLine: 'Minions have 16% increased Attack and Cast Speed',
    unitDivisor: 16,
    slots: ['weapon', 'offhand', 'gloves', 'ring_1', 'ring_2', 'amulet'],
    archetype: 'minion',
  },
  {
    id: 'w-crit-chance',
    statId: 'explicit.stat_587431675',
    labelKo: '치명타 확률 (+40% 기준)',
    labelEn: '% increased Critical Hit Chance',
    sampleLine: '40% increased Critical Hit Chance',
    unitDivisor: 40,
    slots: ['weapon', 'offhand', 'helmet', 'gloves', 'amulet', 'ring_1', 'ring_2'],
  },
  {
    id: 'w-crit-multi',
    statId: 'explicit.stat_3556824919',
    labelKo: '치명타 피해 보너스 (+35% 기준)',
    labelEn: '+Critical Damage Bonus',
    sampleLine: '+35% to Critical Damage Bonus',
    unitDivisor: 35,
    slots: ['weapon', 'offhand', 'gloves', 'amulet', 'ring_1', 'ring_2'],
  },
  {
    id: 'w-spirit',
    statId: 'explicit.stat_3981240776',
    labelKo: '정신력 (+40 기준)',
    labelEn: '+Spirit',
    sampleLine: '+40 to Spirit',
    unitDivisor: 40,
    slots: ['body_armour', 'amulet', 'weapon', 'helmet'],
  },
  {
    id: 'w-all-attr',
    statId: 'explicit.stat_1379411836',
    labelKo: '모든 능력치 (+30 기준)',
    labelEn: '+all Attributes',
    sampleLine: '+30 to all Attributes',
    unitDivisor: 30,
    slots: ['amulet', 'ring_1', 'ring_2', 'belt', 'helmet', 'gloves'],
  },
];

function withAddedModOnSlot(state: Pob2BuildState, slotId: GearSlotId, modLine: string): Pob2BuildState {
  const item = gearInWeaponSet(state, activeGearSet(state))[slotId];
  return equipActiveSlot(state, slotId, { ...item, modLines: [...item.modLines, modLine] });
}

function withReplacedSlot(state: Pob2BuildState, slotId: GearSlotId, candidate: EquippedGearSlot): Pob2BuildState {
  return equipActiveSlot(state, slotId, candidate);
}

export function computeSlotStatWeights(
  tree: Pob2TreeData,
  gemsData: Pob2GemsData,
  socketablesData: Pob2SocketablesData,
  state: Pob2BuildState,
  slotId: GearSlotId,
  objective: TradeWeightObjective = 'balanced',
  maxExaltPrice = 80,
  league = 'Conquerors of Wraeclast',
): SlotTradeWeightsReport {
  const base = calculatePob2Build(tree, gemsData, socketablesData, state);
  const skillTagText = `${base.activeSkill?.name ?? ''} ${base.activeSkill?.nameKo ?? ''} ${base.activeSkill?.tagString ?? ''} ${(base.activeSkill?.tags ?? []).join(' ')}`.toLowerCase();
  const isMinion =
    Boolean(base.activeSkill?.tags?.some((t) => t.toLowerCase() === 'minion')) ||
    /\bminion\b|소환수|스켈레톤|좀비|레이징|해골/.test(skillTagText);
  const isAttack = !isMinion && Boolean(base.activeSkill?.isAttack);
  const isProj = isAttack && /\bprojectile\b|\bbow\b|\bcrossbow\b|\bspear\b|\bgrenade\b|투사체|활|화살|석궁|창|수류탄/.test(skillTagText);
  const applicable = STAT_WEIGHT_PROBES.filter((p) => {
    if (p.slots !== 'all' && !p.slots.includes(slotId)) return false;
    if (!p.archetype) return true;
    if (isMinion) return p.archetype === 'minion';
    if (isAttack) {
      if (p.archetype === 'attack') return true;
      if (p.archetype === 'attack_proj') return isProj;
      if (p.archetype === 'attack_melee') return !isProj;
      return false;
    }
    return p.archetype === 'spell';
  });

  const raw: Array<Omit<StatWeightResult, 'tradeWeight'>> = [];
  for (const probe of applicable) {
    const next = calculatePob2Build(tree, gemsData, socketablesData, withAddedModOnSlot(state, slotId, probe.sampleLine));
    const dpsGainPct =
      base.effectiveDps > 0 ? Math.round(((next.effectiveDps - base.effectiveDps) / base.effectiveDps) * 1000) / 10 : 0;
    const ehpGainPct =
      base.overallEhp > 0 ? Math.round(((next.overallEhp - base.overallEhp) / base.overallEhp) * 1000) / 10 : 0;
    const spiritNeedBoost = probe.id === 'w-spirit' && base.freeSpirit < 0 ? 6 : 0;
    const score =
      objective === 'dps'
        ? dpsGainPct + spiritNeedBoost * 0.3
        : objective === 'ehp'
          ? ehpGainPct + spiritNeedBoost * 0.5
          : dpsGainPct + ehpGainPct + spiritNeedBoost;

    raw.push({
      id: probe.id,
      statId: probe.statId,
      labelKo: probe.labelKo,
      labelEn: probe.labelEn,
      sampleLine: probe.sampleLine,
      dpsGainPct,
      ehpGainPct,
      score: Math.round(score * 10) / 10,
    });
  }

  raw.sort((a, b) => b.score - a.score || b.dpsGainPct - a.dpsGainPct);
  const topScore = Math.max(1, raw[0]?.score ?? 1);

  const weights: StatWeightResult[] = raw.map((item) => {
    const probe = applicable.find((p) => p.id === item.id)!;
    const normalized = item.score > 0 ? Math.max(0.1, Math.round(((item.score / topScore) * 100 / probe.unitDivisor) * 100) / 100) : 0;
    return {
      ...item,
      tradeWeight: normalized,
    };
  });

  const activeTerms = weights
    .filter((w) => w.tradeWeight > 0)
    .slice(0, 6)
    .map((w) => ({
      id: w.id,
      statId: w.statId,
      labelKo: w.labelKo,
      labelEn: w.labelEn,
      weight: w.tradeWeight,
    }));

  const minWeightedSum = activeTerms.length > 0 ? 45 : 10;
  const preset: TradePreset = {
    id: `build-trade-${slotId}`,
    nameKo: `${GEAR_SLOT_LABELS_KO[slotId]} 업그레이드`,
    nameEn: `${slotId} upgrade`,
    category: SLOT_TO_TRADE_CATEGORY[slotId],
    league,
    instantBuyoutOnly: true,
    maxExaltPrice: Math.max(1, Math.round(maxExaltPrice)),
    maxGoldFee: 15000,
    requireOpenSuffix: false,
    requireFractured: false,
    minWeightedSum,
    terms: activeTerms,
  };

  return {
    slotId,
    slotKo: GEAR_SLOT_LABELS_KO[slotId],
    objective,
    weights,
    tradeUrlKr: buildOfficialTradeUrl(preset, true),
    tradeUrlGlobal: buildOfficialTradeUrl(preset, false),
    minWeightedSum,
    maxExaltPrice: preset.maxExaltPrice,
  };
}

export function comparePastedItemAgainstSlot(
  tree: Pob2TreeData,
  gemsData: Pob2GemsData,
  socketablesData: Pob2SocketablesData,
  state: Pob2BuildState,
  rawText: string,
  slotOverride?: GearSlotId,
): PastedItemComparisonResult | null {
  const parsed = parsePoe2ItemText(rawText);
  if (!parsed) return null;

  const slotId = slotOverride ?? guessGearSlotFromItemText(rawText);
  const effectiveGear = resolveEffectiveGear(state);
  const current = effectiveGear[slotId];
  const candidate = createGearSlotFromPastedItem(
    slotId,
    rawText,
    parsed,
    gemsData.version === '1_0' ? gemsData.releaseWeaponClasses : undefined,
  );

  const before = calculatePob2Build(tree, gemsData, socketablesData, state);
  const after = calculatePob2Build(tree, gemsData, socketablesData, withReplacedSlot(state, slotId, candidate));

  const pct = (b: number, a: number) => (b === 0 ? null : Math.round(((a - b) / Math.abs(b)) * 1000) / 10);
  const dpsDeltaPct = pct(before.effectiveDps, after.effectiveDps) ?? 0;
  const ehpDeltaPct = pct(before.overallEhp, after.overallEhp) ?? 0;

  const metricSpecs: Array<{
    key: keyof Pob2CalcReport;
    labelKo: string;
    unit: '' | '%';
  }> = [
    { key: 'effectiveDps', labelKo: '유효 DPS', unit: '' },
    { key: 'overallEhp', labelKo: '유효 체력 (EHP)', unit: '' },
    { key: 'totalLife', labelKo: '생명력', unit: '' },
    { key: 'totalEs', labelKo: '에너지 보호막', unit: '' },
    { key: 'totalArmour', labelKo: '방어도', unit: '' },
    { key: 'totalEvasion', labelKo: '회피', unit: '' },
    { key: 'eleResPct', labelKo: '원소 저항', unit: '%' },
    { key: 'chaosResPct', labelKo: '카오스 저항', unit: '%' },
    { key: 'physMaxHit', labelKo: '물리 최대 피격', unit: '' },
    { key: 'eleMaxHit', labelKo: '원소 최대 피격', unit: '' },
    { key: 'freeSpirit', labelKo: '잔여 정신력', unit: '' },
  ];

  const rows: ItemComparisonDelta[] = metricSpecs.map((spec) => {
    const bVal = Number(before[spec.key]);
    const aVal = Number(after[spec.key]);
    return {
      key: spec.key,
      labelKo: spec.labelKo,
      before: bVal,
      after: aVal,
      delta: aVal - bVal,
      deltaPct: pct(bVal, aVal),
      unit: spec.unit,
      higherIsBetter: true,
    };
  });

  const combined = dpsDeltaPct + ehpDeltaPct;
  const verdict: PastedItemComparisonResult['verdict'] =
    combined >= 2 ? 'upgrade' : combined <= -2 ? 'downgrade' : 'sidegrade';
  const verdictLabelKo =
    verdict === 'upgrade' ? '업그레이드 추천' : verdict === 'downgrade' ? '기존 장비 우세' : '상황별 선택 (비슷함)';

  return {
    slotId,
    slotKo: GEAR_SLOT_LABELS_KO[slotId],
    candidate,
    currentItemNameKo: current.nameKo,
    dpsBefore: before.effectiveDps,
    dpsAfter: after.effectiveDps,
    dpsDeltaPct,
    ehpBefore: before.overallEhp,
    ehpAfter: after.overallEhp,
    ehpDeltaPct,
    verdict,
    verdictLabelKo,
    rows,
  };
}

export function buildVendorRegexFromBuild(
  state: Pob2BuildState,
  report: Pob2CalcReport,
  clientLang: 'ko' | 'en' = 'ko',
  preciseOutputs?: PobOutputs | null,
): { regex: string; charCount: number; reasonsKo: string[] } {
  const tokens: string[] = [];
  const reasonsKo: string[] = [];
  const isKo = clientLang === 'ko';

  const p = preciseOutputs?.player;
  const readN = (key: string): number | null => {
    const v = p?.[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const fireRes = readN('FireResist');
  const coldRes = readN('ColdResist');
  const lightRes = readN('LightningResist');
  const hasNativeEleRes = fireRes !== null && coldRes !== null && lightRes !== null;
  const eleResPct = hasNativeEleRes ? Math.round(Math.min(fireRes, coldRes, lightRes)) : report.eleResPct;
  const maxEleResPct = hasNativeEleRes
    ? Math.round(
        Math.min(
          readN('FireResistMax') ?? 75,
          readN('ColdResistMax') ?? 75,
          readN('LightningResistMax') ?? 75,
        ),
      )
    : report.maxEleResPct;
  const chaosResPct = Math.round(readN('ChaosResist') ?? report.chaosResPct);
  const totalLife = readN('Life') ?? report.totalLife;
  const totalEs = readN('EnergyShield') ?? report.totalEs;
  const freeSpirit = Math.round(readN('SpiritUnreserved') ?? report.freeSpirit);
  const isCI = totalLife <= 1 && chaosResPct >= 100;

  if (report.activeSkill?.isAttack) {
    tokens.push(isKo ? '물리 피해|공격 속도|공격 스킬' : 'physical dam|attack spe|level of.*attack');
    reasonsKo.push('공격 스킬 주력');
  } else {
    tokens.push(isKo ? '주문 피해|시전 속도|주문 스킬' : 'spell dam|cast spe|level of.*spell');
    reasonsKo.push('주문 스킬 주력');
  }

  if (eleResPct < maxEleResPct) {
    tokens.push(isKo ? '원소 저항|화염 저항|냉기 저항|번개 저항' : 'elemental res|fire res|cold res|lightning res');
    reasonsKo.push(`원소 저항 부족 (${eleResPct}%/${maxEleResPct}%)`);
  }
  if (!isCI && chaosResPct < 40) {
    tokens.push(isKo ? '카오스 저항' : 'chaos res');
    reasonsKo.push(`카오스 저항 보강 (${chaosResPct}%)`);
  }
  if (isCI || totalEs > totalLife * 0.7) {
    tokens.push(isKo ? '에너지 보호막' : 'energy shield');
    reasonsKo.push('에너지 보호막 기반');
  } else {
    tokens.push(isKo ? '최대 생명력' : 'maximum life');
    reasonsKo.push('생명력 기반');
  }
  if (freeSpirit < 20) {
    tokens.push(isKo ? '정신력' : 'spirit');
    reasonsKo.push(`정신력 여유 부족 (${freeSpirit})`);
  }
  const hasHighMsBoots = state.gear.boots.modLines.some((m) => /(?:3[0-9]|4\d)%\s+increased\s+movement|이동\s*속도\s*(?:3[0-9]|4\d)%/i.test(m));
  if (!hasHighMsBoots) {
    tokens.push(isKo ? '이동 속도|홈:' : 'movement spe|sockets:');
    reasonsKo.push('장화 이동 속도 업그레이드');
  } else {
    tokens.push(isKo ? '홈:|고급' : 'sockets:|superior');
  }

  const fitted: string[] = [];
  let innerLen = 0;
  for (const tok of tokens) {
    const cleanTok = tok.replace(/"/g, '').trim();
    if (!cleanTok) continue;
    const addLen = fitted.length === 0 ? cleanTok.length : 1 + cleanTok.length;
    if (2 + innerLen + addLen > 250) continue;
    fitted.push(cleanTok);
    innerLen += addLen;
  }
  const regex = fitted.length > 0 ? `"${fitted.join('|')}"` : '';
  return { regex, charCount: regex.length, reasonsKo };
}
