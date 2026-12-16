import { activeGearSet, gearInWeaponSet } from './activeGear';
import { comparePastedItemAgainstSlot, computeSlotStatWeights, type TradeWeightObjective } from './buildTradeEngine';
import { GEAR_SLOT_TO_POB_SLOT } from './pob2SynergyBridge';
import { buildPobItemText, hasCurrentRawText, isEmptyGearSlot, socketableNames } from './pobItemText';
import { hasHangul } from './pobKoToEn';
import { toPob2EnglishItemText, type Trade2FetchedListing } from './trade2ItemToPob';
import { evaluateEquipmentEligibilityRecords } from './listingVerification';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { TradeStatDictionaryEntry } from '../services/tradeStatDictionary';
import type { GearSlotId, Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import type { PobItemSwapPower } from '../types/pobPrecise';
import { pobNum } from '../views/build/pobFormat';

export interface Pob2StatWeightProbe {
  id: string;
  statId: string;
  labelKo: string;
  sampleLine: string;
  unitDivisor: number;
  slots: GearSlotId[] | 'all';
  defaultBias: { dps: number; ehp: number };
}

export interface Pob2StatWeightRow {
  id: string;
  statId: string;
  labelKo: string;
  sampleLine: string;
  dpsGainPct: number;
  ehpGainPct: number;
  score: number;
  tradeWeight: number;
}

export interface Pob2SlotWeightsReport {
  slotId: GearSlotId;
  objective: TradeWeightObjective;
  source: 'pob2' | 'ts_calc' | 'heuristic';
  weights: Pob2StatWeightRow[];
  minWeightedSum: number;
  computedAt: number;
}

export interface RankedTrade2Candidate {
  listing: Trade2FetchedListing;
  slotId: GearSlotId;
  dpsDeltaPct: number;
  ehpDeltaPct: number;
  eleResDeltaPct: number;
  chaosResDeltaPct: number;
  spiritDelta: number;
  requirementsOk: boolean;
  eligibilityStatus: 'satisfied' | 'violated' | 'unknown';
  requirementNote: string | null;
  score: number;
  dpsPerEx: number | null;
  evalSource: 'pob2' | 'ts_fallback' | 'unverified';
  evalError?: string;
}

export type Pob2ItemSwapRunner = (raw: string, pobSlotName: string) => Promise<PobItemSwapPower>;

export const POB2_STAT_WEIGHT_PROBES: readonly Pob2StatWeightProbe[] = [
  {
    id: 'pob2-life',
    statId: 'explicit.stat_3299347043',
    labelKo: '최대 생명력 (+100)',
    sampleLine: '+100 to maximum Life',
    unitDivisor: 100,
    slots: ['helmet', 'body_armour', 'gloves', 'boots', 'offhand', 'amulet', 'ring_1', 'ring_2', 'belt'],
    defaultBias: { dps: 0, ehp: 5.5 },
  },
  {
    id: 'pob2-es-local',
    statId: 'explicit.stat_4052037485',
    labelKo: '에너지 보호막 (+120)',
    sampleLine: '+120 to maximum Energy Shield',
    unitDivisor: 120,
    slots: ['helmet', 'body_armour', 'gloves', 'boots', 'offhand'],
    defaultBias: { dps: 0, ehp: 6.0 },
  },
  {
    id: 'pob2-armour-local',
    statId: 'explicit.stat_3484657501',
    labelKo: '방어도 (+400)',
    sampleLine: '+400 to Armour',
    unitDivisor: 400,
    slots: ['helmet', 'body_armour', 'gloves', 'boots', 'offhand'],
    defaultBias: { dps: 0, ehp: 4.0 },
  },
  {
    id: 'pob2-evasion-local',
    statId: 'explicit.stat_53045048',
    labelKo: '회피 (+400)',
    sampleLine: '+400 to Evasion Rating',
    unitDivisor: 400,
    slots: ['helmet', 'body_armour', 'gloves', 'boots', 'offhand'],
    defaultBias: { dps: 0, ehp: 4.0 },
  },
  {
    id: 'pob2-all-res',
    statId: 'explicit.stat_2901986750',
    labelKo: '모든 원소 저항 (+24%)',
    sampleLine: '+24% to all Elemental Resistances',
    unitDivisor: 24,
    slots: 'all',
    defaultBias: { dps: 0, ehp: 5.0 },
  },
  {
    id: 'pob2-chaos-res',
    statId: 'explicit.stat_2923486259',
    labelKo: '카오스 저항 (+25%)',
    sampleLine: '+25% to Chaos Resistance',
    unitDivisor: 25,
    slots: 'all',
    defaultBias: { dps: 0, ehp: 3.5 },
  },
  {
    id: 'pob2-move-speed',
    statId: 'explicit.stat_2250533757',
    labelKo: '이동 속도 (+30%)',
    sampleLine: '30% increased Movement Speed',
    unitDivisor: 30,
    slots: ['boots'],
    defaultBias: { dps: 2.0, ehp: 3.5 },
  },
  {
    id: 'pob2-spell-lvl',
    statId: 'explicit.stat_124131830',
    labelKo: '모든 주문 스킬 레벨 (+2)',
    sampleLine: '+2 to Level of all Spell Skills',
    unitDivisor: 2,
    slots: ['weapon', 'offhand', 'amulet'],
    defaultBias: { dps: 10.5, ehp: 0 },
  },
  {
    id: 'pob2-proj-lvl',
    statId: 'explicit.stat_1202301673',
    labelKo: '모든 투사체 스킬 레벨 (+2)',
    sampleLine: '+2 to Level of all Projectile Skills',
    unitDivisor: 2,
    slots: ['weapon', 'offhand', 'amulet'],
    defaultBias: { dps: 9.5, ehp: 0 },
  },
  {
    id: 'pob2-melee-lvl',
    statId: 'explicit.stat_9187492',
    labelKo: '모든 근접 스킬 레벨 (+2)',
    sampleLine: '+2 to Level of all Melee Skills',
    unitDivisor: 2,
    slots: ['weapon', 'gloves', 'amulet'],
    defaultBias: { dps: 9.5, ehp: 0 },
  },
  {
    id: 'pob2-minion-lvl',
    statId: 'explicit.stat_2162097452',
    labelKo: '모든 소환수 스킬 레벨 (+2)',
    sampleLine: '+2 to Level of all Minion Skills',
    unitDivisor: 2,
    slots: ['weapon', 'offhand', 'helmet', 'amulet'],
    defaultBias: { dps: 9.5, ehp: 0 },
  },
  {
    id: 'pob2-phys-pct',
    statId: 'explicit.stat_1509134228',
    labelKo: '물리 피해 증가 (+80%)',
    sampleLine: '80% increased Physical Damage',
    unitDivisor: 80,
    slots: ['weapon'],
    defaultBias: { dps: 9.0, ehp: 0 },
  },
  {
    id: 'pob2-phys-flat-weapon',
    statId: 'explicit.stat_1940865751',
    labelKo: '무기 물리 피해 추가 (20~35)',
    sampleLine: 'Adds 20 to 35 Physical Damage',
    unitDivisor: 27.5,
    slots: ['weapon'],
    defaultBias: { dps: 7.5, ehp: 0 },
  },
  {
    id: 'pob2-phys-flat-attacks',
    statId: 'explicit.stat_3032590688',
    labelKo: '공격 물리 피해 추가 (10~18)',
    sampleLine: 'Adds 10 to 18 Physical Damage to Attacks',
    unitDivisor: 14,
    slots: ['gloves', 'ring_1', 'ring_2', 'amulet', 'offhand'],
    defaultBias: { dps: 6.5, ehp: 0 },
  },
  {
    id: 'pob2-spell-dmg',
    statId: 'explicit.stat_2974417149',
    labelKo: '주문 피해 증가 (+60%)',
    sampleLine: '60% increased Spell Damage',
    unitDivisor: 60,
    slots: ['weapon', 'offhand', 'amulet'],
    defaultBias: { dps: 7.5, ehp: 0 },
  },
  {
    id: 'pob2-attack-spd-local',
    statId: 'explicit.stat_210067635',
    labelKo: '무기 공격 속도 (+18%)',
    sampleLine: '18% increased Attack Speed',
    unitDivisor: 18,
    slots: ['weapon'],
    defaultBias: { dps: 8.5, ehp: 0 },
  },
  {
    id: 'pob2-attack-spd-global',
    statId: 'explicit.stat_681332047',
    labelKo: '공격 속도 (+12%)',
    sampleLine: '12% increased Attack Speed',
    unitDivisor: 12,
    slots: ['gloves', 'ring_1', 'ring_2', 'amulet', 'offhand'],
    defaultBias: { dps: 6.0, ehp: 0 },
  },
  {
    id: 'pob2-cast-spd',
    statId: 'explicit.stat_2891184298',
    labelKo: '시전 속도 (+18%)',
    sampleLine: '18% increased Cast Speed',
    unitDivisor: 18,
    slots: ['weapon', 'offhand', 'gloves', 'ring_1', 'ring_2', 'amulet'],
    defaultBias: { dps: 6.5, ehp: 0 },
  },
  {
    id: 'pob2-crit-chance',
    statId: 'explicit.stat_587431675',
    labelKo: '치명타 확률 (+40%)',
    sampleLine: '40% increased Critical Hit Chance',
    unitDivisor: 40,
    slots: ['weapon', 'offhand', 'helmet', 'gloves', 'amulet', 'ring_1', 'ring_2'],
    defaultBias: { dps: 5.5, ehp: 0 },
  },
  {
    id: 'pob2-crit-multi',
    statId: 'explicit.stat_3556824919',
    labelKo: '치명타 피해 보너스 (+35%)',
    sampleLine: '35% increased Critical Damage Bonus',
    unitDivisor: 35,
    slots: ['weapon', 'offhand', 'gloves', 'amulet', 'ring_1', 'ring_2'],
    defaultBias: { dps: 6.0, ehp: 0 },
  },
  {
    id: 'pob2-spirit',
    statId: 'explicit.stat_3981240776',
    labelKo: '정신력 (+40)',
    sampleLine: '+40 to Spirit',
    unitDivisor: 40,
    slots: ['body_armour', 'amulet', 'weapon', 'helmet'],
    defaultBias: { dps: 2.5, ehp: 2.0 },
  },
  {
    id: 'pob2-all-attr',
    statId: 'explicit.stat_1379411836',
    labelKo: '모든 능력치 (+30)',
    sampleLine: '+30 to all Attributes',
    unitDivisor: 30,
    slots: ['amulet', 'ring_1', 'ring_2', 'belt', 'helmet', 'gloves'],
    defaultBias: { dps: 1.5, ehp: 2.0 },
  },
];

const NEUTRAL_SLOT_BASES: Record<GearSlotId, { itemClass: string; baseName: string }> = {
  weapon: { itemClass: 'Wands', baseName: 'Attuned Wand' },
  offhand: { itemClass: 'Shields', baseName: 'War Buckler' },
  helmet: { itemClass: 'Helmets', baseName: 'Iron Hat' },
  body_armour: { itemClass: 'Body Armours', baseName: 'Simple Robe' },
  gloves: { itemClass: 'Gloves', baseName: 'Iron Gauntlets' },
  boots: { itemClass: 'Boots', baseName: 'Iron Greaves' },
  amulet: { itemClass: 'Amulets', baseName: 'Gold Amulet' },
  ring_1: { itemClass: 'Rings', baseName: 'Iron Ring' },
  ring_2: { itemClass: 'Rings', baseName: 'Iron Ring' },
  belt: { itemClass: 'Belts', baseName: 'Plate Belt' },
};

const weightCache = new Map<string, Pob2SlotWeightsReport>();

export function clearPob2SlotWeightsCache(): void {
  weightCache.clear();
}

export function resolvePobSlotName(slotId: GearSlotId, state: Pob2BuildState): string {
  if (slotId === 'weapon' || slotId === 'offhand') {
    return GEAR_SLOT_TO_POB_SLOT[slotId] + ['', ' Swap', ' Set 3'][activeGearSet(state) - 1];
  }
  return GEAR_SLOT_TO_POB_SLOT[slotId];
}

function appendProbeLine(baseText: string, sampleLine: string | null): string {
  if (!sampleLine) return baseText;
  const lines = baseText.replace(/\r\n/g, '\n').trim().split('\n');
  const tailIdx = lines.findIndex((l, i) => i > 0 && /^(?:Corrupted|Mirrored)$/i.test(l.trim()));
  if (tailIdx >= 0) {
    lines.splice(tailIdx, 0, sampleLine);
    return lines.join('\n');
  }
  lines.push(sampleLine);
  return lines.join('\n');
}

function chooseNeutralWeaponBase(
  state: Pob2BuildState,
  report?: Pob2CalcReport | null,
): { itemClass: string; baseName: string } {
  const skillText = [
    report?.activeSkill?.name ?? '',
    report?.activeSkill?.nameKo ?? '',
    report?.activeSkill?.tagString ?? '',
    ...state.skills.filter((s) => s.enabled !== false).map((s) => `${s.nameKo} ${s.activeSkillId}`),
  ]
    .join(' ')
    .toLowerCase();
  const isAttack =
    Boolean(report?.activeSkill?.isAttack) ||
    /arrow|shot|bow|crossbow|spear|slam|strike|mace|sword|axe|quarterstaff|화살|활|석궁|창|강타|타격|육척봉/.test(skillText);
  if (!isAttack) return NEUTRAL_SLOT_BASES.weapon;
  if (/crossbow|grenade|bolt|석궁|쇠뇌|유탄/.test(skillText)) {
    return { itemClass: 'Crossbows', baseName: 'Makeshift Crossbow' };
  }
  if (/bow|arrow|shot|활|화살/.test(skillText)) {
    return { itemClass: 'Bows', baseName: 'Shortbow' };
  }
  if (/quarterstaff|warstaff|bell|palm|육척봉|종/.test(skillText)) {
    return { itemClass: 'Quarterstaves', baseName: 'Wrapped Quarterstaff' };
  }
  if (/spear|창/.test(skillText)) {
    return { itemClass: 'Spears', baseName: 'Hardwood Spear' };
  }
  return { itemClass: 'One Hand Maces', baseName: 'Wooden Club' };
}

function buildProbeItemText(
  state: Pob2BuildState,
  slotId: GearSlotId,
  sampleLine: string | null,
  bundle?: LoadedPob2Bundle | null,
  report?: Pob2CalcReport | null,
): string {
  const gear = gearInWeaponSet(state, activeGearSet(state));
  const current = gear[slotId];

  if (current && !isEmptyGearSlot(current)) {
    const rawCandidate = hasCurrentRawText(current) && current.rawText
      ? toPob2EnglishItemText(current.rawText)
      : buildPobItemText(current, {
          names: bundle ? socketableNames(bundle.socketables) : undefined,
        });
    const normalized = rawCandidate.trim();
    if (normalized && !hasHangul(normalized)) {
      return appendProbeLine(normalized, sampleLine);
    }
  }

  const fallback = slotId === 'weapon' ? chooseNeutralWeaponBase(state, report) : NEUTRAL_SLOT_BASES[slotId];
  const lines = [
    `Item Class: ${fallback.itemClass}`,
    'Rarity: RARE',
    'Probe Item',
    fallback.baseName,
    'Implicits: 0',
  ];
  if (sampleLine) lines.push(sampleLine);
  return lines.join('\n');
}

function objectiveScore(dpsGainPct: number, ehpGainPct: number, objective: TradeWeightObjective): number {
  if (objective === 'dps') return dpsGainPct;
  if (objective === 'ehp') return ehpGainPct;
  return dpsGainPct + ehpGainPct * 0.85;
}

function normalizeWeights(
  raw: Array<{
    probe: Pob2StatWeightProbe;
    dpsGainPct: number;
    ehpGainPct: number;
    score: number;
  }>,
): Pob2StatWeightRow[] {
  const sorted = [...raw].sort((a, b) => b.score - a.score || b.dpsGainPct - a.dpsGainPct);
  const topScore = Math.max(1, sorted[0]?.score ?? 1);
  return sorted.map(({ probe, dpsGainPct, ehpGainPct, score }) => ({
    id: probe.id,
    statId: probe.statId,
    labelKo: probe.labelKo,
    sampleLine: probe.sampleLine,
    dpsGainPct: Math.round(dpsGainPct * 10) / 10,
    ehpGainPct: Math.round(ehpGainPct * 10) / 10,
    score: Math.round(score * 10) / 10,
    tradeWeight:
      score > 0
        ? Math.max(0.1, Math.round((((score / topScore) * 100) / probe.unitDivisor) * 100) / 100)
        : 0,
  }));
}

/**
 * Compute PoB2-native slot stat weights by probing marginal DPS%/EHP% via existing `itemSwapPower` RPC,
 * with graceful fallback to TS calculator (0.5) or slot heuristics (1.0 web mode).
 */
export async function computePob2SlotStatWeights(options: {
  state: Pob2BuildState;
  slotId: GearSlotId;
  objective?: TradeWeightObjective;
  buildRevision?: string;
  bundle?: LoadedPob2Bundle | null;
  report?: Pob2CalcReport | null;
  runItemSwapPower?: Pob2ItemSwapRunner | null;
  bypassCache?: boolean;
}): Promise<Pob2SlotWeightsReport> {
  const objective = options.objective ?? 'balanced';
  const cacheKey = `${options.buildRevision ?? 'default'}:${options.slotId}:${objective}:${options.runItemSwapPower ? 'pob2' : 'fb'}`;
  if (!options.bypassCache) {
    const cached = weightCache.get(cacheKey);
    if (cached) return cached;
  }

  const applicable = POB2_STAT_WEIGHT_PROBES.filter(
    (p) => p.slots === 'all' || p.slots.includes(options.slotId),
  );

  if (options.runItemSwapPower) {
    const pobSlot = resolvePobSlotName(options.slotId, options.state);
    try {
      const baseText = buildProbeItemText(options.state, options.slotId, null, options.bundle, options.report);
      const baseRes = await options.runItemSwapPower(baseText, pobSlot);
      const baseDps = pobNum(baseRes.with, 'CombinedDPS') ?? pobNum(baseRes.base, 'CombinedDPS') ?? 0;
      const baseEhp = pobNum(baseRes.with, 'TotalEHP') ?? pobNum(baseRes.base, 'TotalEHP') ?? 0;

      const raw: Array<{
        probe: Pob2StatWeightProbe;
        dpsGainPct: number;
        ehpGainPct: number;
        score: number;
      }> = [];

      for (const probe of applicable) {
        try {
          const modText = buildProbeItemText(options.state, options.slotId, probe.sampleLine, options.bundle, options.report);
          const probeRes = await options.runItemSwapPower(modText, pobSlot);
          const nextDps = pobNum(probeRes.with, 'CombinedDPS') ?? baseDps;
          const nextEhp = pobNum(probeRes.with, 'TotalEHP') ?? baseEhp;
          const dpsGainPct = baseDps > 0 ? ((nextDps - baseDps) / baseDps) * 100 : 0;
          const ehpGainPct = baseEhp > 0 ? ((nextEhp - baseEhp) / baseEhp) * 100 : 0;
          raw.push({
            probe,
            dpsGainPct,
            ehpGainPct,
            score: objectiveScore(dpsGainPct, ehpGainPct, objective),
          });
        } catch {
          raw.push({ probe, dpsGainPct: 0, ehpGainPct: 0, score: 0 });
        }
      }

      const weights = normalizeWeights(raw);
      const result: Pob2SlotWeightsReport = {
        slotId: options.slotId,
        objective,
        source: 'pob2',
        weights,
        minWeightedSum: weights.some((w) => w.tradeWeight > 0) ? 45 : 10,
        computedAt: Date.now(),
      };
      weightCache.set(cacheKey, result);
      return result;
    } catch {
      // Fall through to TS/heuristic fallback if PoB2 probe fails on current item.
    }
  }

  if (options.bundle && options.report?.calculation.completeDpsAvailable) {
    const tsReport = computeSlotStatWeights(
      options.bundle.tree,
      options.bundle.gems,
      options.bundle.socketables,
      options.state,
      options.slotId,
      objective,
    );
    const result: Pob2SlotWeightsReport = {
      slotId: options.slotId,
      objective,
      source: 'ts_calc',
      weights: tsReport.weights.map((w) => ({
        id: w.id,
        statId: w.statId,
        labelKo: w.labelKo,
        sampleLine: w.sampleLine,
        dpsGainPct: w.dpsGainPct,
        ehpGainPct: w.ehpGainPct,
        score: w.score,
        tradeWeight: w.tradeWeight,
      })),
      minWeightedSum: tsReport.minWeightedSum,
      computedAt: Date.now(),
    };
    weightCache.set(cacheKey, result);
    return result;
  }

  const isAttack = options.report?.activeSkill?.isAttack;
  const isMinion = Boolean(
    options.report?.activeSkill?.tags?.some((t) => t.toLowerCase() === 'minion') ||
      /minion|skeleton|zombie|spectre|소환수|해골|좀비/.test(
        `${options.report?.activeSkill?.name ?? ''} ${options.report?.activeSkill?.nameKo ?? ''} ${options.report?.activeSkill?.tagString ?? ''} ${(options.report?.activeSkill?.tags ?? []).join(' ')}`.toLowerCase(),
      ),
  );
  const heuristicRaw = applicable.map((probe) => {
    let dps = probe.defaultBias.dps;
    if (isMinion && !/(minion|spirit)/.test(probe.id)) dps *= 0.15;
    if (!isMinion && /minion/.test(probe.id)) dps *= 0.1;
    if (isAttack === true && /spell/.test(probe.id)) dps *= 0.1;
    if (isAttack === false && /(phys|attack|melee|proj)/.test(probe.id)) dps *= 0.15;
    const ehp = probe.defaultBias.ehp;
    return {
      probe,
      dpsGainPct: dps,
      ehpGainPct: ehp,
      score: objectiveScore(dps, ehp, objective),
    };
  });
  const weights = normalizeWeights(heuristicRaw);
  const result: Pob2SlotWeightsReport = {
    slotId: options.slotId,
    objective,
    source: 'heuristic',
    weights,
    minWeightedSum: 35,
    computedAt: Date.now(),
  };
  weightCache.set(cacheKey, result);
  return result;
}

/**
 * Evaluate live fetched Trade2 listings against the player's actual build via PoB2 `itemSwapPower`
 * (or TS calculator fallback), then rank by DPS%/EHP% and Exalted efficiency.
 */
export async function rankLiveListingsWithPob2(options: {
  listings: readonly Trade2FetchedListing[];
  state: Pob2BuildState;
  slotId: GearSlotId;
  objective?: TradeWeightObjective;
  bundle?: LoadedPob2Bundle | null;
  report?: Pob2CalcReport | null;
  dictionary?: readonly TradeStatDictionaryEntry[];
  runItemSwapPower?: Pob2ItemSwapRunner | null;
  onProgress?: (completed: number, total: number) => void;
}): Promise<RankedTrade2Candidate[]> {
  const objective = options.objective ?? 'balanced';
  const pobSlot = resolvePobSlotName(options.slotId, options.state);
  const ranked: RankedTrade2Candidate[] = [];
  const total = options.listings.length;

  for (let i = 0; i < total; i += 1) {
    const listing = options.listings[i];
    const englishRaw = toPob2EnglishItemText(listing.pobRawText, options.dictionary);

    if (options.runItemSwapPower) {
      try {
        const res = await options.runItemSwapPower(englishRaw, pobSlot);
        const dpsDeltaPct = Math.round((pobNum(res.pct, 'CombinedDPS') ?? 0) * 10) / 10;
        const ehpDeltaPct = Math.round((pobNum(res.pct, 'TotalEHP') ?? 0) * 10) / 10;
        const fire = pobNum(res.deltas, 'FireResist') ?? 0;
        const cold = pobNum(res.deltas, 'ColdResist') ?? 0;
        const light = pobNum(res.deltas, 'LightningResist') ?? 0;
        const chaos = pobNum(res.deltas, 'ChaosResist') ?? 0;
        const spiritDelta = Math.round((pobNum(res.deltas, 'Spirit') ?? 0) * 10) / 10;

        const eligibility = evaluateEquipmentEligibilityRecords(res.base, res.with, {
          level: options.state.level,
          requireSpiritNonNegative: true,
        });
        const eligibilityStatus = eligibility.status;
        const eligibilityNotes = eligibility.checks
          .filter((row) => row.status !== 'satisfied')
          .map((row) => row.reasonKo);
        const requirementsOk = eligibilityStatus === 'satisfied';
        const requirementNote = eligibilityNotes.length ? eligibilityNotes.join(' · ') : null;

        const score = Math.round(objectiveScore(dpsDeltaPct, ehpDeltaPct, objective) * 100) / 100;
        const dpsPerEx =
          listing.priceEx && listing.priceEx > 0
            ? Math.round((dpsDeltaPct / listing.priceEx) * 1000) / 1000
            : null;

        ranked.push({
          listing,
          slotId: options.slotId,
          dpsDeltaPct,
          ehpDeltaPct,
          eleResDeltaPct: Math.round((fire + cold + light) * 10) / 10,
          chaosResDeltaPct: Math.round(chaos * 10) / 10,
          spiritDelta,
          requirementsOk,
          eligibilityStatus,
          requirementNote,
          score,
          dpsPerEx,
          evalSource: 'pob2',
        });
      } catch (err) {
        ranked.push({
          listing,
          slotId: options.slotId,
          dpsDeltaPct: 0,
          ehpDeltaPct: 0,
          eleResDeltaPct: 0,
          chaosResDeltaPct: 0,
          spiritDelta: 0,
          requirementsOk: false,
          eligibilityStatus: 'unknown',
          requirementNote: '정밀 장착 판정 실패',
          score: -999,
          dpsPerEx: null,
          evalSource: 'unverified',
          evalError: err instanceof Error ? err.message : String(err),
        });
      }
    } else if (options.bundle && options.report?.calculation.completeDpsAvailable) {
      const cmp = comparePastedItemAgainstSlot(
        options.bundle.tree,
        options.bundle.gems,
        options.bundle.socketables,
        options.state,
        englishRaw,
        options.slotId,
      );
      if (cmp) {
        const findDelta = (key: string) => cmp.rows.find((r) => r.key === key)?.delta ?? 0;
        const score = Math.round(objectiveScore(cmp.dpsDeltaPct, cmp.ehpDeltaPct, objective) * 100) / 100;
        const dpsPerEx =
          listing.priceEx && listing.priceEx > 0
            ? Math.round((cmp.dpsDeltaPct / listing.priceEx) * 1000) / 1000
            : null;
        ranked.push({
          listing,
          slotId: options.slotId,
          dpsDeltaPct: cmp.dpsDeltaPct,
          ehpDeltaPct: cmp.ehpDeltaPct,
          eleResDeltaPct: findDelta('eleResPct'),
          chaosResDeltaPct: findDelta('chaosResPct'),
          spiritDelta: findDelta('freeSpirit'),
          requirementsOk: false,
          eligibilityStatus: 'unknown',
          requirementNote: 'TS 추정은 요구치·예약 후 정신력을 확정하지 않음',
          score,
          dpsPerEx,
          evalSource: 'ts_fallback',
        });
      } else {
        ranked.push({
          listing,
          slotId: options.slotId,
          dpsDeltaPct: 0,
          ehpDeltaPct: 0,
          eleResDeltaPct: 0,
          chaosResDeltaPct: 0,
          spiritDelta: 0,
          requirementsOk: false,
          eligibilityStatus: 'unknown',
          requirementNote: '장착 판정 엔진 없음',
          score: 0,
          dpsPerEx: null,
          evalSource: 'unverified',
        });
      }
    } else {
      ranked.push({
        listing,
        slotId: options.slotId,
        dpsDeltaPct: 0,
        ehpDeltaPct: 0,
        eleResDeltaPct: 0,
        chaosResDeltaPct: 0,
        spiritDelta: 0,
        requirementsOk: false,
        eligibilityStatus: 'unknown',
        requirementNote: '장착 판정 엔진 없음',
        score: 0,
        dpsPerEx: null,
        evalSource: 'unverified',
      });
    }

    options.onProgress?.(i + 1, total);
  }

  return ranked.sort((a, b) => {
    const eligibilityRank = { satisfied: 0, unknown: 1, violated: 2 } as const;
    if (a.eligibilityStatus !== b.eligibilityStatus) {
      return eligibilityRank[a.eligibilityStatus] - eligibilityRank[b.eligibilityStatus];
    }
    if (b.score !== a.score) return b.score - a.score;
    return (b.dpsPerEx ?? -Infinity) - (a.dpsPerEx ?? -Infinity);
  });
}
