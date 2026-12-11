import type {
  BudgetTierId,
  HardFloorId,
  VerificationCertificate,
} from '../types/ai';
import type {
  EquippedGearSlot,
  Pob2ActiveSkill,
  Pob2BuildState,
  Pob2CalcReport,
  Pob2GemsData,
  Pob2SupportGem,
} from '../types/pob2';
import type { PobOutputMap } from '../types/pobPrecise';
import {
  COMBAT_CONDITIONS,
  mergeBuildConfig,
  resistPenaltyPct,
} from './buildConfigEngine';

export type BossBaselinePresetId = 'pinnacle' | 'map_boss' | 'campaign_boss';

export interface HardFloorSpec {
  minPhysMaxHit: number;
  minEleMaxHit: number;
  minChaosMaxHit: number;
  minEleResPct: number;
  minChaosResPct?: number;
  requireAttrReq: boolean;
  requireSpiritNonNeg: boolean;
  requireResourceSustain: boolean;
  minMoveSpeedMod: number;
  minActionSpeedRatio: number;
  minActionsPerSec?: number;
}

export interface BossBaselinePreset {
  id: BossBaselinePresetId;
  labelKo: string;
  pobEnemyIsBoss: 'Pinnacle' | 'Boss';
  enemyHitDamage: number;
  resistPenaltyActs: number | null;
  floors: HardFloorSpec;
}

export const BOSS_BASELINE_PRESETS: Record<BossBaselinePresetId, BossBaselinePreset> = {
  campaign_boss: {
    id: 'campaign_boss',
    labelKo: '일반 보스 기본 설정 (캠페인/초반)',
    pobEnemyIsBoss: 'Boss',
    enemyHitDamage: 3500,
    resistPenaltyActs: null,
    floors: {
      minPhysMaxHit: 5000,
      minEleMaxHit: 12000,
      minChaosMaxHit: 3500,
      minEleResPct: 75,
      requireAttrReq: true,
      requireSpiritNonNeg: true,
      requireResourceSustain: true,
      minMoveSpeedMod: 1.0,
      minActionSpeedRatio: 0.8,
    },
  },
  map_boss: {
    id: 'map_boss',
    labelKo: '맵 보스 기본 설정',
    pobEnemyIsBoss: 'Boss',
    enemyHitDamage: 4000,
    resistPenaltyActs: 6,
    floors: {
      minPhysMaxHit: 7500,
      minEleMaxHit: 20000,
      minChaosMaxHit: 6000,
      minEleResPct: 75,
      requireAttrReq: true,
      requireSpiritNonNeg: true,
      requireResourceSustain: true,
      minMoveSpeedMod: 1.0,
      minActionSpeedRatio: 0.8,
    },
  },
  pinnacle: {
    id: 'pinnacle',
    labelKo: '피너클 보스 기본 설정',
    pobEnemyIsBoss: 'Pinnacle',
    enemyHitDamage: 5000,
    resistPenaltyActs: 6,
    floors: {
      minPhysMaxHit: 11000,
      minEleMaxHit: 30000,
      minChaosMaxHit: 9000,
      minEleResPct: 75,
      requireAttrReq: true,
      requireSpiritNonNeg: true,
      requireResourceSustain: true,
      minMoveSpeedMod: 1.0,
      minActionSpeedRatio: 0.8,
    },
  },
};

export function defaultBossPresetForLevel(level: number): BossBaselinePresetId {
  if (level >= 90) return 'pinnacle';
  if (level >= 80) return 'map_boss';
  return 'campaign_boss';
}

const BASELINE_TRUE_CONDITION_IDS = new Set(['enemyRareOrUnique', 'hitEnemyRecently']);

export const BOSS_BASELINE_CONDITIONS: Readonly<Record<string, boolean>> = Object.freeze(
  Object.fromEntries(
    COMBAT_CONDITIONS.map((condition) => [
      condition.id,
      BASELINE_TRUE_CONDITION_IDS.has(condition.id),
    ]),
  ),
);

export interface SelfAppliedDebuffProof {
  conditionId: string;
  debuffKo: string;
  sourceKo: string;
}

type SelfDebuffId =
  | 'enemyCursed'
  | 'enemyMarked'
  | 'enemyShocked'
  | 'enemyIgnited'
  | 'enemyChilled'
  | 'enemyBleeding'
  | 'enemyPoisoned';

const DEBUFF_LABELS_KO: Record<SelfDebuffId, string> = {
  enemyCursed: '적 저주',
  enemyMarked: '적 표식',
  enemyShocked: '적 감전',
  enemyIgnited: '적 점화',
  enemyChilled: '적 냉각',
  enemyBleeding: '적 출혈',
  enemyPoisoned: '적 중독',
};

const CURSE_SKILL_FALLBACK_RX =
  /\b(?:despair|enfeeble|vulnerability|temporal\s*chains|elemental\s*weakness|flammability|conductivity|hypothermia|curse)\b|저주|절망|취약성|쇠약|시간의\s*사슬|원소\s*약화/i;
const MARK_SKILL_FALLBACK_RX =
  /\bmark\b|징표|표식/i;

const ACTIVE_SHOCK_DESC_RX =
  /\b(?:inflicts?\s+shock|always\s+shocks?|creates?\s+(?:a\s+)?shocked\s+ground|shock\s+(?:all\s+|nearby\s+)?enemies|shocking\s+bolt|boosts\s+your\s+shock\s+chance)\b/i;
const ACTIVE_IGNITE_DESC_RX =
  /\b(?:ignites?\s+(?:all\s+|nearby\s+)?enemies|always\s+ignites?|inflicts?\s+ignite|ignite\s+(?:all\s+|nearby\s+)?enemies|creates?\s+(?:a\s+)?burning\s+ground)\b/i;
const ACTIVE_CHILL_DESC_RX =
  /\b(?:chills?\s+(?:all\s+|nearby\s+)?enemies|chilling\s+enemies|can\s+chill|creates?\s+(?:a\s+)?chilled\s+ground)\b/i;
const ACTIVE_BLEED_DESC_RX =
  /\b(?:inflict(?:s|ing)?\s+bleeding|chance\s+to\s+(?:cause|inflict)\s+bleed(?:ing)?|bleed\s+enemies)\b/i;
const ACTIVE_POISON_DESC_RX =
  /\b(?:(?:burst|cloud)\s+of\s+poison(?:ous)?|inflict(?:s|ing)?\s+poison|poisons?\s+enemies|chance\s+to\s+poison)\b/i;

const SUPPORT_SHOCK_ID_RX = /^Support(?:Shock|ShockConduction|ShockingLeap|StaticShocks)/i;
const SUPPORT_IGNITE_ID_RX = /^Support(?:Ignite|DeadlyIgnites)/i;
const SUPPORT_CHILL_ID_RX = /^Support(?:CreepingChill|ChillingIce)/i;
const SUPPORT_BLEED_ID_RX = /^SupportBleedPlayer(?:$|Two|Three)/i;
const SUPPORT_POISON_ID_RX = /^Support(?:Poison|DeadlyPoison|EscalatingPoison)/i;
const SUPPORT_CURSE_ID_RX = /^Support(?:CursedGround|Blasphemy)/i;

const SUPPORT_SHOCK_DESC_RX =
  /\b(?:more\s+likely\s+to\s+shock|always\s+shocks?|inflicts?\s+shock|shocked\s+ground)\b/i;
const SUPPORT_IGNITE_DESC_RX =
  /\b(?:more\s+likely\s+to\s+ignite|always\s+ignites?|inflicts?\s+ignite)\b/i;
const SUPPORT_CHILL_DESC_RX =
  /\b(?:chilled\s+ground|chills?\s+enemies|leaving\s+them\s+chilled)\b/i;
const SUPPORT_BLEED_DESC_RX =
  /\b(?:chance\s+to\s+inflict|causing\s+it\s+to\s+inflict)\s+bleeding\b/i;
const SUPPORT_POISON_DESC_RX =
  /\b(?:chance\s+to\s+poison|inflicts?\s+poison|more\s+potent\s+poison)\b/i;

const GEAR_EXCLUDE_PAYOFF_RX = /\bagainst\s+(?:cursed|marked|shocked|ignited|chilled|bleeding|poisoned)\s+enem/i;
const GEAR_EXCLUDE_SELF_AILMENT_RX = /\bon\s+you\b|\bchance\s+to\s+be\s+(?:shocked|ignited|chilled|bleeding|poisoned)\b|적\s*처치|피격\s*시|자신에게/i;

const GEAR_DEBUFF_RULES: ReadonlyArray<{ id: SelfDebuffId; rx: RegExp }> = [
  {
    id: 'enemyCursed',
    rx: /\bcurse\s+enemies\s+with\b|\bon\s+hit[^.]{0,40}\bcurse\b|\bapplies?\s+[^.]{0,30}\bcurse\b|명중\s*시\s*[^\n]{0,20}저주/i,
  },
  {
    id: 'enemyMarked',
    rx: /\bmark\s+enemies\b|\bon\s+hit[^.]{0,40}\bmark\b|\bapplies?\s+[^.]{0,30}\bmark\b|명중\s*시\s*[^\n]{0,20}(?:징표|표식)/i,
  },
  {
    id: 'enemyShocked',
    rx: /\bchance\s+to\s+shock\b|\balways\s+shocks?\b|\binflicts?\s+shock\b|\bshocked\s+ground\b|감전\s*확률|명중\s*시\s*감전|항상\s*감전/i,
  },
  {
    id: 'enemyIgnited',
    rx: /\bchance\s+to\s+ignite\b|\balways\s+ignites?\b|\binflicts?\s+ignite\b|\bignite\s+enemies\b|점화\s*확률|명중\s*시\s*점화|항상\s*점화/i,
  },
  {
    id: 'enemyChilled',
    rx: /\bchance\s+to\s+chill\b|\balways\s+chills?\b|\bchilled\s+ground\b|\bchill\s+(?:all\s+|nearby\s+)?enemies\b|냉각\s*확률|명중\s*시\s*냉각|냉각\s*지대/i,
  },
  {
    id: 'enemyBleeding',
    rx: /\bchance\s+to\s+(?:cause|inflict)\s+bleed(?:ing)?\b|\bchance\s+to\s+bleed\b|\battacks?\s+(?:always\s+)?inflict\s+bleeding\b|출혈\s*확률|명중\s*시\s*출혈/i,
  },
  {
    id: 'enemyPoisoned',
    rx: /\bchance\s+to\s+(?:inflict\s+)?poison\b|\balways\s+poisons?\b|\binflicts?\s+poison\b|중독\s*확률|명중\s*시\s*중독/i,
  },
];

function activeGearSlots(state: Pob2BuildState): EquippedGearSlot[] {
  const gearMap: Record<string, EquippedGearSlot | undefined> = { ...state.gear };
  if (state.activeWeaponSet === 2 && state.weaponSet2) {
    if (!state.weaponSet2Shared?.weapon) gearMap.weapon = state.weaponSet2.weapon;
    if (!state.weaponSet2Shared?.offhand) gearMap.offhand = state.weaponSet2.offhand;
  }
  return Object.values(gearMap).filter((slot): slot is EquippedGearSlot => Boolean(slot));
}

export function detectSelfAppliedDebuffs(
  state: Pob2BuildState,
  gemsData?: Pob2GemsData | null,
): SelfAppliedDebuffProof[] {
  const proofs = new Map<SelfDebuffId, SelfAppliedDebuffProof>();
  const addProof = (id: SelfDebuffId, sourceKo: string) => {
    if (proofs.has(id)) return;
    proofs.set(id, {
      conditionId: id,
      debuffKo: DEBUFF_LABELS_KO[id],
      sourceKo,
    });
  };

  const activeMap = new Map<string, Pob2ActiveSkill>();
  const supportMap = new Map<string, Pob2SupportGem>();
  if (gemsData) {
    for (const sk of gemsData.activeSkills) activeMap.set(sk.id, sk);
    for (const sup of gemsData.supportGems) supportMap.set(sup.id, sup);
  }

  const activeWs = state.activeWeaponSet ?? 1;
  for (const setup of state.skills) {
    if (!setup.enabled) continue;
    if (setup.weaponSet && setup.weaponSet !== 'both' && setup.weaponSet !== activeWs) continue;

    const sk = activeMap.get(setup.activeSkillId);
    const skillLabel = sk?.nameKo || setup.nameKo || sk?.name || setup.activeSkillId;
    const tags = sk?.tags.map((t) => t.toLowerCase()) ?? [];
    const gemTypeLower = sk?.gemType.toLowerCase() ?? '';
    const desc = sk?.desc ?? '';

    const isMetaTrigger = tags.includes('meta') && !tags.includes('mark') && !tags.includes('curse');

    if (
      tags.includes('curse') ||
      gemTypeLower === 'curse' ||
      (!sk && !/^Meta/i.test(setup.activeSkillId) && CURSE_SKILL_FALLBACK_RX.test(`${setup.activeSkillId} ${setup.nameKo}`))
    ) {
      addProof('enemyCursed', `스킬 · ${skillLabel}`);
    }

    if (
      tags.includes('mark') ||
      gemTypeLower === 'mark' ||
      (!sk && !/^Meta/i.test(setup.activeSkillId) && MARK_SKILL_FALLBACK_RX.test(`${setup.activeSkillId} ${setup.nameKo}`))
    ) {
      addProof('enemyMarked', `스킬 · ${skillLabel}`);
    }

    if (!isMetaTrigger && desc) {
      if (ACTIVE_SHOCK_DESC_RX.test(desc) && !/unable to shock/i.test(desc)) {
        addProof('enemyShocked', `스킬 · ${skillLabel}`);
      }
      if (ACTIVE_IGNITE_DESC_RX.test(desc) && !/unable to ignite/i.test(desc)) {
        addProof('enemyIgnited', `스킬 · ${skillLabel}`);
      }
      if (ACTIVE_CHILL_DESC_RX.test(desc) && !/unable to chill/i.test(desc)) {
        addProof('enemyChilled', `스킬 · ${skillLabel}`);
      }
      if (ACTIVE_BLEED_DESC_RX.test(desc) && !/unable to inflict bleeding/i.test(desc)) {
        addProof('enemyBleeding', `스킬 · ${skillLabel}`);
      }
      if (ACTIVE_POISON_DESC_RX.test(desc) && !/unable to poison/i.test(desc)) {
        addProof('enemyPoisoned', `스킬 · ${skillLabel}`);
      }
    }

    const disabledSet = new Set(setup.disabledSupportIndices ?? []);
    const supLimit = Math.min(setup.supportIds.length, Math.max(0, setup.linkSockets - 1));
    for (let i = 0; i < supLimit; i++) {
      if (disabledSet.has(i)) continue;
      const supId = setup.supportIds[i];
      if (!supId) continue;
      const sup = supportMap.get(supId);
      const supLabel = sup?.nameKo || sup?.name || supId;
      const supDesc = sup?.desc ?? '';
      const src = `보조 젬 · ${supLabel} (${skillLabel})`;

      if (SUPPORT_CURSE_ID_RX.test(supId)) {
        addProof('enemyCursed', src);
      }
      if (
        !/unable to shock/i.test(supDesc) &&
        (SUPPORT_SHOCK_ID_RX.test(supId) || (supDesc && SUPPORT_SHOCK_DESC_RX.test(supDesc)))
      ) {
        addProof('enemyShocked', src);
      }
      if (
        !/unable to ignite/i.test(supDesc) &&
        (SUPPORT_IGNITE_ID_RX.test(supId) || (supDesc && SUPPORT_IGNITE_DESC_RX.test(supDesc)))
      ) {
        addProof('enemyIgnited', src);
      }
      if (
        !/unable to chill/i.test(supDesc) &&
        (SUPPORT_CHILL_ID_RX.test(supId) || (supDesc && SUPPORT_CHILL_DESC_RX.test(supDesc)))
      ) {
        addProof('enemyChilled', src);
      }
      if (
        !/unable to inflict bleeding/i.test(supDesc) &&
        (SUPPORT_BLEED_ID_RX.test(supId) || (supDesc && SUPPORT_BLEED_DESC_RX.test(supDesc)))
      ) {
        addProof('enemyBleeding', src);
      }
      if (
        !/unable to poison/i.test(supDesc) &&
        (SUPPORT_POISON_ID_RX.test(supId) || (supDesc && SUPPORT_POISON_DESC_RX.test(supDesc)))
      ) {
        addProof('enemyPoisoned', src);
      }
    }
  }

  for (const slot of activeGearSlots(state)) {
    const slotLabel = slot.nameKo ? `${slot.slotKo} (${slot.nameKo})` : slot.slotKo;
    for (const line of slot.modLines) {
      if (!line || GEAR_EXCLUDE_PAYOFF_RX.test(line) || GEAR_EXCLUDE_SELF_AILMENT_RX.test(line)) continue;
      for (const rule of GEAR_DEBUFF_RULES) {
        if (rule.rx.test(line)) {
          addProof(rule.id, `장비 · ${slotLabel}`);
        }
      }
    }
  }

  return Array.from(proofs.values());
}

function cloneBuildState(state: Pob2BuildState): Pob2BuildState {
  if (typeof structuredClone === 'function') {
    return structuredClone(state);
  }
  return JSON.parse(JSON.stringify(state)) as Pob2BuildState;
}

export function buildBossBaselineState(
  state: Pob2BuildState,
  opts?: {
    preset?: BossBaselinePresetId;
    floorOverrides?: Partial<HardFloorSpec>;
    allowSelfAppliedDebuffs?: boolean;
    gemsData?: Pob2GemsData | null;
  },
): {
  evalState: Pob2BuildState;
  configLock: VerificationCertificate['configLock'];
  preset: BossBaselinePresetId;
  floorSpec: HardFloorSpec;
} {
  const preset = opts?.preset ?? defaultBossPresetForLevel(state.level);
  const presetDef = BOSS_BASELINE_PRESETS[preset];

  const floorSpec: HardFloorSpec = { ...presetDef.floors };
  if (opts?.floorOverrides) {
    for (const [key, value] of Object.entries(opts.floorOverrides) as Array<
      [keyof HardFloorSpec, HardFloorSpec[keyof HardFloorSpec]]
    >) {
      if (value !== undefined) {
        (floorSpec as unknown as Record<string, unknown>)[key] = value;
      }
    }
  }

  const evalState = cloneBuildState(state);
  const disabledUserBuffsKo: string[] = [];

  if (evalState.flasks) {
    for (const flask of evalState.flasks) {
      if (flask.enabled) {
        disabledUserBuffsKo.push(`플라스크: ${flask.nameKo || flask.baseType || flask.id}`);
        flask.enabled = false;
      }
    }
  }

  const lockedConditions: Record<string, boolean> = { ...BOSS_BASELINE_CONDITIONS };
  const selfAppliedDebuffsKo: Array<{ debuffKo: string; sourceKo: string }> = [];
  if (opts?.allowSelfAppliedDebuffs) {
    const proofs = detectSelfAppliedDebuffs(state, opts.gemsData);
    for (const proof of proofs) {
      lockedConditions[proof.conditionId] = true;
      selfAppliedDebuffsKo.push({
        debuffKo: proof.debuffKo,
        sourceKo: proof.sourceKo,
      });
    }
  }

  const origConfig = state.config;
  if (!origConfig || origConfig.conditions === null || origConfig.conditions === undefined) {
    disabledUserBuffsKo.push('미지정 조건부 옵션 일괄 활성(null) → 보스 기준 고정');
  } else {
    for (const condition of COMBAT_CONDITIONS) {
      if (origConfig.conditions[condition.id] === true && !lockedConditions[condition.id]) {
        disabledUserBuffsKo.push(condition.labelKo);
      }
    }
  }

  if (origConfig && origConfig.enemyDamageTakenIncPct > 0) {
    disabledUserBuffsKo.push(
      `적 받는 피해 증가 +${origConfig.enemyDamageTakenIncPct}% → 0% 고정`,
    );
  }

  if (evalState.pobConfig) {
    const cleanedPobConfig: Record<string, number | boolean | string> = {};
    for (const [key, val] of Object.entries(evalState.pobConfig)) {
      if (key.startsWith('condition')) continue;
      if (key === 'resistancePenalty' || key === 'enemyPhysicalDamage') continue;
      if (
        (key === 'usePowerCharges' ||
          key === 'useFrenzyCharges' ||
          key === 'useEnduranceCharges') &&
        val === true
      ) {
        const label =
          key === 'usePowerCharges'
            ? '권능 충전'
            : key === 'useFrenzyCharges'
              ? '격분 충전'
              : '인내 충전';
        disabledUserBuffsKo.push(`${label} 강제 해제`);
        continue;
      }
      cleanedPobConfig[key] = val;
    }
    cleanedPobConfig.enemyIsBoss = presetDef.pobEnemyIsBoss;
    cleanedPobConfig.usePowerCharges = false;
    cleanedPobConfig.useFrenzyCharges = false;
    cleanedPobConfig.useEnduranceCharges = false;
    evalState.pobConfig = cleanedPobConfig;
  }

  evalState.config = mergeBuildConfig(evalState.config, {
    conditions: lockedConditions,
    enemyDamageTakenIncPct: 0,
    enemyHitDamage: presetDef.enemyHitDamage,
    resistPenaltyActs: presetDef.resistPenaltyActs,
  });

  const configLock: VerificationCertificate['configLock'] = {
    bossPreset: presetDef.pobEnemyIsBoss,
    bossPresetLabelKo: presetDef.labelKo,
    resistPenaltyPct: resistPenaltyPct(presetDef.resistPenaltyActs, evalState.level),
    chargesForcedOff: true,
    flasksForcedOff: true,
    unprovenDebuffsForbidden: true,
    selfAppliedDebuffsKo,
    customModsUntouched: true,
    disabledUserBuffsKo,
  };

  return {
    evalState,
    configLock,
    preset,
    floorSpec,
  };
}

export interface FloorEvaluationInput {
  physMaxHit: number;
  eleMaxHit: number;
  chaosMaxHit: number;
  hasChaosInoculation?: boolean;
  fireResPct: number;
  coldResPct: number;
  lightningResPct: number;
  chaosResPct: number;
  str: number;
  dex: number;
  int: number;
  reqStr: number;
  reqDex: number;
  reqInt: number;
  freeSpirit: number;
  netResourcePerSec: number;
  resourceCostType?: 'mana' | 'life' | 'zero_cost';
  effectiveMoveSpeedMod: number;
  actionsPerSec: number;
  baseSkillSpeed: number;
  isCooldownOrMinion?: boolean;
}

function safeNum(val: number | undefined, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function readPobNum(map: PobOutputMap, key: string): number | undefined {
  const val = map[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

function detectLifeCostSkill(report: Pob2CalcReport, state: Pob2BuildState): boolean {
  const setup = report.activeSetup;
  const activeSupports = setup?.supportIds ?? [];
  for (const supId of activeSupports) {
    const low = supId.toLowerCase();
    if (low.includes('lifetap') || low.includes('bloodmagic') || low.includes('blood_magic')) {
      return true;
    }
  }
  const lifeCostRx = /skills\s+cost\s+life\s+instead\s+of\s+mana|spend\s+life\s+instead\s+of\s+mana|마나\s*대신\s*생명력/i;
  for (const line of state.config?.customModLines ?? []) {
    if (lifeCostRx.test(line)) return true;
  }
  for (const slot of Object.values(state.gear ?? {})) {
    for (const line of slot?.modLines ?? []) {
      if (lifeCostRx.test(line)) return true;
    }
  }
  return false;
}

export function floorInputFromTsReport(
  report: Pob2CalcReport,
  state: Pob2BuildState,
): FloorEvaluationInput {
  const sk = report.activeSkill;
  const tags = sk?.tags.map((t) => t.toLowerCase()) ?? [];
  const isMinionOrBuff =
    !sk ||
    tags.includes('minion') ||
    tags.includes('companion') ||
    (sk.isBuff && tags.includes('persistent')) ||
    report.actionsPerSec <= 0 ||
    report.baseSkillSpeed <= 0;

  const isLifeCost = detectLifeCostSkill(report, state);
  const zeroManaCost =
    !isLifeCost &&
    report.manaCostPerCast <= 0 &&
    report.manaPerSec <= 0 &&
    (isMinionOrBuff || (sk?.manaCost ?? 0) <= 0);

  let resourceCostType: FloorEvaluationInput['resourceCostType'] = 'mana';
  let netResourcePerSec = safeNum(report.netManaPerSec);
  if (isLifeCost) {
    resourceCostType = 'life';
    const lifeCostPerSec =
      report.manaPerSec > 0
        ? report.manaPerSec
        : Math.max(0, (sk?.manaCost ?? 0) * Math.max(0, report.actionsPerSec));
    // Conservative baseline life recovery estimate (1.5% max life/s) when TS fast engine has no dedicated life regen total.
    const estLifeRecovery = report.totalLife > 1 ? report.totalLife * 0.015 : 0;
    netResourcePerSec = Math.round((estLifeRecovery - lifeCostPerSec) * 10) / 10;
  } else if (zeroManaCost) {
    resourceCostType = 'zero_cost';
  }

  return {
    physMaxHit: safeNum(report.physMaxHit),
    eleMaxHit: safeNum(report.eleMaxHit),
    chaosMaxHit: safeNum(report.chaosMaxHit),
    hasChaosInoculation: report.totalLife <= 1 && report.chaosResPct >= 100,
    fireResPct: safeNum(report.fireResPct ?? report.eleResPct),
    coldResPct: safeNum(report.coldResPct ?? report.eleResPct),
    lightningResPct: safeNum(report.lightningResPct ?? report.eleResPct),
    chaosResPct: safeNum(report.chaosResPct),
    str: safeNum(report.str),
    dex: safeNum(report.dex),
    int: safeNum(report.int),
    reqStr: safeNum(report.reqStr),
    reqDex: safeNum(report.reqDex),
    reqInt: safeNum(report.reqInt),
    freeSpirit: safeNum(report.freeSpirit),
    netResourcePerSec,
    resourceCostType,
    effectiveMoveSpeedMod: safeNum(report.effectiveMoveSpeedMod, 1),
    actionsPerSec: safeNum(report.actionsPerSec),
    baseSkillSpeed: safeNum(report.baseSkillSpeed),
    isCooldownOrMinion: isMinionOrBuff,
  };
}

export function floorInputFromPobOutputs(
  player: PobOutputMap,
  isMinion = false,
  opts?: { baseSkillSpeed?: number },
): FloorEvaluationInput {
  const fireMaxHit = readPobNum(player, 'FireMaximumHitTaken');
  const coldMaxHit = readPobNum(player, 'ColdMaximumHitTaken');
  const lightningMaxHit = readPobNum(player, 'LightningMaximumHitTaken');
  const eleMaxHits = [fireMaxHit, coldMaxHit, lightningMaxHit].filter(
    (v): v is number => v !== undefined,
  );
  const eleMaxHit = eleMaxHits.length > 0 ? Math.min(...eleMaxHits) : 0;

  const life = readPobNum(player, 'Life');
  const chaosResPct = readPobNum(player, 'ChaosResist') ?? 0;
  const hasChaosInoculation = life === 1 && chaosResPct >= 100;

  const speed = readPobNum(player, 'Speed') ?? 0;
  const manaCost = readPobNum(player, 'ManaCost') ?? 0;
  const manaPerSecCost =
    readPobNum(player, 'ManaPerSecondCost') ?? (manaCost > 0 && speed > 0 ? manaCost * speed : 0);
  const lifeCost = readPobNum(player, 'LifeCost') ?? 0;
  const lifePerSecCost =
    readPobNum(player, 'LifePerSecondCost') ?? (lifeCost > 0 && speed > 0 ? lifeCost * speed : 0);

  let resourceCostType: FloorEvaluationInput['resourceCostType'];
  let netResourcePerSec: number;

  if ((lifeCost > 0 || lifePerSecCost > 0) && manaCost <= 0 && manaPerSecCost <= 0) {
    resourceCostType = 'life';
    const netLifeRegen =
      readPobNum(player, 'NetLifeRegen') ?? readPobNum(player, 'LifeRegenRecovery') ?? 0;
    const lifeLeech = readPobNum(player, 'LifeLeechGainRate') ?? 0;
    netResourcePerSec = netLifeRegen + lifeLeech - lifePerSecCost;
  } else if (manaCost <= 0 && manaPerSecCost <= 0 && lifeCost <= 0 && lifePerSecCost <= 0) {
    resourceCostType = 'zero_cost';
    const netManaRegen =
      readPobNum(player, 'NetManaRegen') ?? readPobNum(player, 'ManaRegenRecovery') ?? 0;
    const manaLeech = readPobNum(player, 'ManaLeechGainRate') ?? 0;
    netResourcePerSec = netManaRegen + manaLeech;
  } else {
    resourceCostType = 'mana';
    const netManaRegen =
      readPobNum(player, 'NetManaRegen') ?? readPobNum(player, 'ManaRegenRecovery') ?? 0;
    const manaLeech = readPobNum(player, 'ManaLeechGainRate') ?? 0;
    netResourcePerSec = netManaRegen + manaLeech - manaPerSecCost;
  }

  return {
    physMaxHit: readPobNum(player, 'PhysicalMaximumHitTaken') ?? 0,
    eleMaxHit,
    chaosMaxHit: readPobNum(player, 'ChaosMaximumHitTaken') ?? 0,
    hasChaosInoculation,
    fireResPct: readPobNum(player, 'FireResist') ?? 0,
    coldResPct: readPobNum(player, 'ColdResist') ?? 0,
    lightningResPct: readPobNum(player, 'LightningResist') ?? 0,
    chaosResPct,
    str: readPobNum(player, 'Str') ?? 0,
    dex: readPobNum(player, 'Dex') ?? 0,
    int: readPobNum(player, 'Int') ?? 0,
    reqStr: readPobNum(player, 'ReqStr') ?? 0,
    reqDex: readPobNum(player, 'ReqDex') ?? 0,
    reqInt: readPobNum(player, 'ReqInt') ?? 0,
    freeSpirit: readPobNum(player, 'SpiritUnreserved') ?? readPobNum(player, 'Spirit') ?? 0,
    netResourcePerSec: Math.round(netResourcePerSec * 100) / 100,
    resourceCostType,
    effectiveMoveSpeedMod: readPobNum(player, 'EffectiveMovementSpeedMod') ?? 1,
    actionsPerSec: speed,
    baseSkillSpeed: isMinion
      ? 0
      : typeof opts?.baseSkillSpeed === 'number' && Number.isFinite(opts.baseSkillSpeed) && opts.baseSkillSpeed > 0
        ? opts.baseSkillSpeed
        : (() => {
            const baseCast = readPobNum(player, 'BaseCastTime') ?? readPobNum(player, 'CastTime');
            return baseCast && baseCast > 0 ? Math.round((1 / baseCast) * 100) / 100 : 1;
          })(),
    isCooldownOrMinion: Boolean(isMinion),
  };
}

export interface FloorEvaluationResult {
  feasible: boolean;
  violationScore: number;
  failedIds: HardFloorId[];
  bottlenecksKo: string[];
  floors: VerificationCertificate['floors'];
}

export function evaluateHardFloors(
  input: FloorEvaluationInput,
  spec: HardFloorSpec,
): FloorEvaluationResult {
  const floors: VerificationCertificate['floors'] = [];
  const failedIds: HardFloorId[] = [];
  const bottlenecksKo: string[] = [];
  let rawViolationSum = 0;

  const recordFloor = (
    id: HardFloorId,
    labelKo: string,
    requiredText: string,
    actualText: string,
    passed: boolean,
    violation: number,
  ) => {
    floors.push({ id, labelKo, requiredText, actualText, passed });
    if (!passed) {
      failedIds.push(id);
      bottlenecksKo.push(`${labelKo}: ${actualText} (기준 ${requiredText})`);
      rawViolationSum += Math.max(0.0001, violation);
    }
  };

  // 1. physMaxHit
  const physMaxHit = safeNum(input.physMaxHit);
  const physPassed = physMaxHit >= spec.minPhysMaxHit;
  recordFloor(
    'physMaxHit',
    '물리 최대 피격',
    `≥ ${spec.minPhysMaxHit.toLocaleString()}`,
    `${Math.round(physMaxHit).toLocaleString()}`,
    physPassed,
    physPassed ? 0 : (spec.minPhysMaxHit - physMaxHit) / Math.max(1, spec.minPhysMaxHit),
  );

  // 2. eleMaxHit
  const eleMaxHit = safeNum(input.eleMaxHit);
  const elePassed = eleMaxHit >= spec.minEleMaxHit;
  recordFloor(
    'eleMaxHit',
    '원소 최대 피격',
    `≥ ${spec.minEleMaxHit.toLocaleString()}`,
    `${Math.round(eleMaxHit).toLocaleString()}`,
    elePassed,
    elePassed ? 0 : (spec.minEleMaxHit - eleMaxHit) / Math.max(1, spec.minEleMaxHit),
  );

  // 3. chaosMaxHit
  const chaosMaxHit = safeNum(input.chaosMaxHit);
  const chaosResPct = safeNum(input.chaosResPct);
  const isCI = Boolean(input.hasChaosInoculation || chaosResPct >= 100);
  const chaosReqText =
    spec.minChaosResPct !== undefined
      ? `≥ ${spec.minChaosMaxHit.toLocaleString()} (저항 ≥ ${spec.minChaosResPct}%)`
      : `≥ ${spec.minChaosMaxHit.toLocaleString()}`;
  if (isCI) {
    recordFloor('chaosMaxHit', '카오스 최대 피격', chaosReqText, '면역 (CI)', true, 0);
  } else {
    const chaosHitOk = chaosMaxHit >= spec.minChaosMaxHit;
    const chaosResOk =
      spec.minChaosResPct === undefined || chaosResPct >= spec.minChaosResPct;
    const chaosPassed = chaosHitOk && chaosResOk;
    const chaosActualText =
      spec.minChaosResPct !== undefined
        ? `${Math.round(chaosMaxHit).toLocaleString()} (${Math.round(chaosResPct)}%)`
        : `${Math.round(chaosMaxHit).toLocaleString()}`;
    let chaosViol = 0;
    if (!chaosHitOk) {
      chaosViol += (spec.minChaosMaxHit - chaosMaxHit) / Math.max(1, spec.minChaosMaxHit);
    }
    if (!chaosResOk && spec.minChaosResPct !== undefined) {
      chaosViol += (spec.minChaosResPct - chaosResPct) / 100;
    }
    recordFloor('chaosMaxHit', '카오스 최대 피격', chaosReqText, chaosActualText, chaosPassed, chaosViol);
  }

  // 4. eleResCap
  const fireRes = safeNum(input.fireResPct);
  const coldRes = safeNum(input.coldResPct);
  const lightningRes = safeNum(input.lightningResPct);
  const minEleRes = Math.min(fireRes, coldRes, lightningRes);
  const eleResPassed = minEleRes >= spec.minEleResPct;
  recordFloor(
    'eleResCap',
    '원소 저항',
    `화/냉/번 ≥ ${spec.minEleResPct}%`,
    `${Math.round(fireRes)}/${Math.round(coldRes)}/${Math.round(lightningRes)}%`,
    eleResPassed,
    eleResPassed
      ? 0
      : (spec.minEleResPct - minEleRes) / Math.max(1, Math.abs(spec.minEleResPct)),
  );

  // 5. resourceSustain
  if (!spec.requireResourceSustain) {
    recordFloor(
      'resourceSustain',
      '자원 유지력',
      '제한 없음',
      `${Math.round(safeNum(input.netResourcePerSec) * 10) / 10}/s`,
      true,
      0,
    );
  } else if (input.resourceCostType === 'zero_cost') {
    recordFloor(
      'resourceSustain',
      '자원 유지력',
      '비용 없음 또는 순회복 ≥ 0/s',
      '0 코스트 (무소모)',
      true,
      0,
    );
  } else {
    const netRes = safeNum(input.netResourcePerSec);
    const resPassed = netRes >= 0;
    const resNameKo = input.resourceCostType === 'life' ? '생명력' : '마나';
    recordFloor(
      'resourceSustain',
      '자원 유지력',
      `순 ${resNameKo} ≥ 0/s`,
      `${netRes >= 0 ? '+' : ''}${Math.round(netRes * 10) / 10}/s`,
      resPassed,
      resPassed ? 0 : Math.abs(netRes) / 50,
    );
  }

  // 6. spiritAndAttr
  const freeSpirit = safeNum(input.freeSpirit);
  const str = safeNum(input.str);
  const dex = safeNum(input.dex);
  const int = safeNum(input.int);
  const reqStr = safeNum(input.reqStr);
  const reqDex = safeNum(input.reqDex);
  const reqInt = safeNum(input.reqInt);
  const spiritOk = !spec.requireSpiritNonNeg || freeSpirit >= 0;
  const strGap = Math.max(0, reqStr - str);
  const dexGap = Math.max(0, reqDex - dex);
  const intGap = Math.max(0, reqInt - int);
  const attrOk = !spec.requireAttrReq || (strGap === 0 && dexGap === 0 && intGap === 0);
  const spiritAttrPassed = spiritOk && attrOk;

  const spiritReqParts: string[] = [];
  if (spec.requireSpiritNonNeg) spiritReqParts.push('여유 정신력 ≥ 0');
  if (spec.requireAttrReq) spiritReqParts.push(`힘${reqStr}/민${reqDex}/지${reqInt}`);
  const spiritAttrReqText = spiritReqParts.length > 0 ? spiritReqParts.join(' · ') : '제한 없음';
  const spiritAttrActualText = `정신력 ${Math.round(freeSpirit)} · 힘${Math.round(str)}/민${Math.round(dex)}/지${Math.round(int)}`;
  let spiritAttrViol = 0;
  if (!spiritOk) spiritAttrViol += Math.abs(freeSpirit) / 50;
  if (!attrOk) spiritAttrViol += (strGap + dexGap + intGap) / Math.max(1, reqStr + reqDex + reqInt);
  recordFloor(
    'spiritAndAttr',
    '정신력 · 능력치 요구',
    spiritAttrReqText,
    spiritAttrActualText,
    spiritAttrPassed,
    spiritAttrViol,
  );

  // 7. moveSpeed
  const moveSpeed = safeNum(input.effectiveMoveSpeedMod, 1);
  const moveSpeedPassed = moveSpeed + 1e-9 >= spec.minMoveSpeedMod;
  recordFloor(
    'moveSpeed',
    '이동 속도',
    `≥ ${Math.round(spec.minMoveSpeedMod * 100)}%`,
    `${Math.round(moveSpeed * 100)}%`,
    moveSpeedPassed,
    moveSpeedPassed
      ? 0
      : (spec.minMoveSpeedMod - moveSpeed) / Math.max(0.1, spec.minMoveSpeedMod),
  );

  // 8. actionSpeed
  const actionsPerSec = safeNum(input.actionsPerSec);
  const baseSkillSpeed = safeNum(input.baseSkillSpeed);
  const minActionReq =
    Math.round(
      Math.max(spec.minActionsPerSec ?? 0, baseSkillSpeed * spec.minActionSpeedRatio) * 1e6,
    ) / 1e6;
  const actionReqText = `≥ ${minActionReq.toFixed(2)}/s`;
  if (input.isCooldownOrMinion) {
    recordFloor('actionSpeed', '공격/시전 속도', actionReqText, '소환수/0속도 예외', true, 0);
  } else {
    const actionPassed = actionsPerSec + 1e-9 >= minActionReq;
    recordFloor(
      'actionSpeed',
      '공격/시전 속도',
      actionReqText,
      `${actionsPerSec.toFixed(2)}/s`,
      actionPassed,
      actionPassed || minActionReq <= 0 ? 0 : (minActionReq - actionsPerSec) / minActionReq,
    );
  }

  const feasible = failedIds.length === 0;
  const violationScore = feasible ? 0 : Math.round(rawViolationSum * 10000) / 10000;

  return {
    feasible,
    violationScore,
    failedIds,
    bottlenecksKo,
    floors,
  };
}

export function buildVerificationCertificate(
  configLock: VerificationCertificate['configLock'],
  evalResult: FloorEvaluationResult,
  opts?: {
    budgetTier?: BudgetTierId;
    antiMetaBlockedKo?: string[];
  },
): VerificationCertificate {
  return {
    configLock,
    feasible: evalResult.feasible,
    ...(opts?.budgetTier !== undefined ? { budgetTier: opts.budgetTier } : {}),
    ...(opts?.antiMetaBlockedKo !== undefined ? { antiMetaBlockedKo: opts.antiMetaBlockedKo } : {}),
    floors: evalResult.floors,
  };
}
