import type {
  GearSlotId,
  Pob2ActiveSkill,
  Pob2BuildState,
  Pob2GemsData,
  Pob2SocketablesData,
  Pob2TreeData,
} from '../types/pob2';
import { calculatePob2Build, resolveEffectiveGear } from './pob2Engine';

export interface DetectedGrantedSkill {
  slotId: GearSlotId;
  slotKo: string;
  itemNameKo: string;
  rawName: string;
  matchedSkill: Pob2ActiveSkill | null;
}

export interface EvaluatedSkillRow {
  setupId: string;
  nameKo: string;
  groupName: string;
  activeSkillId: string;
  skillNameKo: string;
  enabled: boolean;
  includeInFullDps: boolean;
  count: number;
  weaponSet: 'both' | 1 | 2;
  activeInCurrentWeaponSet: boolean;
  grantedBySlot: GearSlotId | null;
  linkSockets: number;
  activeSupportCount: number;
  disabledSupportCount: number;
  spiritCost: number;
  manaCostPerCast: number;
  effectiveDps: number;
  fullDpsContribution: number;
  estimatedDotDps: number;
  dotKindKo: string | null;
}

export interface BuildSkillsSummary {
  rows: EvaluatedSkillRow[];
  fullDps: number;
  fullDpsSkillCount: number;
  totalEstimatedDotDps: number;
  grantedSkillsDetected: DetectedGrantedSkill[];
}

function normalizeSkillName(value: string): string {
  return value
    .trim()
    .replace(/\s+(?:skill|스킬)$/i, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** Scans equipped gear (of the active weapon set) for "Grants Skill: ..." or Korean equivalent lines. */
export function detectGrantedSkillsFromGear(
  state: Pob2BuildState,
  gemsData: Pob2GemsData,
): DetectedGrantedSkill[] {
  const effectiveGear = resolveEffectiveGear(state);
  const found: DetectedGrantedSkill[] = [];
  for (const slot of Object.values(effectiveGear)) {
    for (const line of slot.modLines) {
      const m =
        line.match(/grants\s+skill\s*:\s*(?:level\s+\d+\s+)?(.+?)(?:\s*\(|$)/i) ||
        line.match(/스킬\s*부여\s*:\s*(?:(?:레벨\s*\d+|\d+\s*레벨)\s+)?(.+?)(?:\s*\(|$)/);
      if (!m) continue;
      const rawName = m[1].trim();
      if (!rawName) continue;
      const target = normalizeSkillName(rawName);
      const matched =
        gemsData.activeSkills.find(
          (g) => normalizeSkillName(g.name) === target || normalizeSkillName(g.nameKo) === target,
        ) ?? null;
      found.push({
        slotId: slot.slotId,
        slotKo: slot.slotKo,
        itemNameKo: slot.nameKo,
        rawName,
        matchedSkill: matched,
      });
    }
  }
  return found;
}

/**
 * Estimates DoT / Ailment DPS (Chaos DoT, Ignite, Poison, Bleed) for skills carrying DoT/ailment tags.
 * Kept strictly separate from `report.effectiveDps` so legacy golden numbers remain untouched.
 */
export function estimateSkillDotDps(
  skill: Pob2ActiveSkill | null,
  avgHit: number,
  effectiveDps: number,
  totalIncDmgPct: number,
  totalMoreMult: number,
): { estimatedDotDps: number; dotKindKo: string | null } {
  if (!skill || effectiveDps <= 0) return { estimatedDotDps: 0, dotKindKo: null };
  const tagText = `${skill.name} ${skill.tagString} ${skill.tags.join(' ')}`.toLowerCase();

  // Pure Chaos DoT / Essence Drain / Contagion / Dark Effigy
  if (
    /essence\s*drain|contagion|despair|blight|hexblast|soulrend/i.test(skill.name) ||
    (tagText.includes('chaos') && (tagText.includes('duration') || tagText.includes('degen') || tagText.includes('damage over time')))
  ) {
    const dot = Math.round(avgHit * 1.45 * (1 + Math.max(0, totalIncDmgPct) / 220) * Math.min(3.5, Math.max(1, totalMoreMult * 0.65)));
    return { estimatedDotDps: dot, dotKindKo: '카오스 지속 피해' };
  }
  // Poison / Toxic / Concoction
  if (/poison|toxic|gas\s*arrow|plague|concoction/i.test(skill.name) || tagText.includes('poison')) {
    const dot = Math.round(effectiveDps * 0.42);
    return { estimatedDotDps: dot, dotKindKo: '중독 지속 피해' };
  }
  // Fire / Ignite
  if (tagText.includes('fire') && !skill.isBuff) {
    const dot = Math.round(avgHit * 0.25);
    return { estimatedDotDps: dot, dotKindKo: '점화 화상 피해' };
  }
  // Physical / Bleed
  if (tagText.includes('physical') && skill.isAttack && /bleed|rake|rend|lacerate|blood/i.test(tagText)) {
    const dot = Math.round(avgHit * 0.35);
    return { estimatedDotDps: dot, dotKindKo: '출혈 지속 피해' };
  }
  return { estimatedDotDps: 0, dotKindKo: null };
}

/**
 * Evaluates every skill setup in the build (individual DPS, Full DPS contribution, weapon-set status,
 * disabled supports count, spirit cost, and DoT preview).
 */
export function evaluateAllSkillSetups(
  tree: Pob2TreeData,
  gemsData: Pob2GemsData,
  socketablesData: Pob2SocketablesData,
  state: Pob2BuildState,
): BuildSkillsSummary {
  const activeWeaponSet: 1 | 2 = state.activeWeaponSet === 2 ? 2 : 1;
  const skillMap = new Map(gemsData.activeSkills.map((g) => [g.id, g]));
  const supportMap = new Map(gemsData.supportGems.map((g) => [g.id, g]));

  const rows: EvaluatedSkillRow[] = [];
  let fullDps = 0;
  let fullDpsSkillCount = 0;
  let totalEstimatedDotDps = 0;

  for (const setup of state.skills) {
    const skill = skillMap.get(setup.activeSkillId) ?? null;
    const weaponSet: 'both' | 1 | 2 = setup.weaponSet ?? 'both';
    const activeInCurrentWeaponSet = weaponSet === 'both' || weaponSet === activeWeaponSet;
    const maxSlots = Math.max(0, setup.linkSockets - 1);
    const disabledSet = new Set(setup.disabledSupportIndices ?? []);

    let activeSupportCount = 0;
    let disabledSupportCount = 0;
    let supportSpiritAdd = 0;
    for (let i = 0; i < Math.min(setup.supportIds.length, maxSlots); i++) {
      const sid = setup.supportIds[i];
      if (!sid) continue;
      if (disabledSet.has(i)) {
        disabledSupportCount++;
        continue;
      }
      const sup = supportMap.get(sid);
      if (sup) {
        activeSupportCount++;
        supportSpiritAdd += sup.spiritAdd ?? 0;
      }
    }

    const isPureBuff = Boolean(skill?.isBuff && skill.spiritCost > 0 && setup.supportIds.filter(Boolean).length === 0);
    let effectiveDps = 0;
    let manaCostPerCast = skill?.manaCost ?? 0;
    let estimatedDotDps = 0;
    let dotKindKo: string | null = null;

    if (!isPureBuff && skill) {
      const subReport = calculatePob2Build(tree, gemsData, socketablesData, {
        ...state,
        activeSkillSetupId: setup.id,
      });
      effectiveDps = subReport.effectiveDps;
      manaCostPerCast = subReport.manaCostPerCast;
      const dot = estimateSkillDotDps(
        skill,
        subReport.avgHit,
        subReport.effectiveDps,
        subReport.totalIncDmgPct,
        subReport.totalMoreMult,
      );
      estimatedDotDps = dot.estimatedDotDps;
      dotKindKo = dot.dotKindKo;
    }

    const count = Math.max(1, Math.min(50, Math.round(setup.count ?? 1)));
    const includeInFullDps = Boolean(setup.includeInFullDps);
    const fullDpsContribution =
      setup.enabled && activeInCurrentWeaponSet && includeInFullDps ? effectiveDps * count : 0;

    if (fullDpsContribution > 0) {
      fullDps += fullDpsContribution;
      fullDpsSkillCount++;
      totalEstimatedDotDps += estimatedDotDps * count;
    }

    const groupName =
      setup.groupName?.trim() ||
      (setup.grantedBySlot
        ? '부여 스킬'
        : skill && skill.spiritCost > 0 && skill.isBuff
          ? '정신력 버프'
          : setup.id === state.activeSkillSetupId
            ? '주력'
            : '보조');

    rows.push({
      setupId: setup.id,
      nameKo: setup.nameKo,
      groupName,
      activeSkillId: setup.activeSkillId,
      skillNameKo: skill?.nameKo ?? setup.nameKo,
      enabled: setup.enabled,
      includeInFullDps,
      count,
      weaponSet,
      activeInCurrentWeaponSet,
      grantedBySlot: setup.grantedBySlot ?? null,
      linkSockets: setup.linkSockets,
      activeSupportCount,
      disabledSupportCount,
      spiritCost: (skill?.spiritCost ?? 0) + supportSpiritAdd,
      manaCostPerCast,
      effectiveDps,
      fullDpsContribution,
      estimatedDotDps,
      dotKindKo,
    });
  }

  return {
    rows,
    fullDps,
    fullDpsSkillCount,
    totalEstimatedDotDps,
    grantedSkillsDetected: detectGrantedSkillsFromGear(state, gemsData),
  };
}
