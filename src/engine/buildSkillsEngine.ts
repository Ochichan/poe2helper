import {
  defaultGrantedSkillLevelForItemLevel,
  findBloodforgedDirectByModLine,
  findBloodforgedDirectBySkillName,
  findBloodforgedTriggerByModLine,
  findBloodforgedTriggerBySkillName,
  type BloodforgedDirectGrantSkill,
  type BloodforgedTriggerSkill,
} from '../data/bloodforgedSkills';
import type {
  GearSlotId,
  Pob2ActiveSkill,
  Pob2BuildState,
  Pob2GemsData,
  Pob2SocketablesData,
  Pob2TreeData,
} from '../types/pob2';
import { skillAvailableInSet } from './weaponSetScenario';
import { calculatePob2Build, resolveEffectiveGear } from './pob2Engine';
import { activeGearSet, type ActiveGearSet } from './activeGear';

export interface DetectedGrantedSkill {
  slotId: GearSlotId;
  slotKo: string;
  itemNameKo: string;
  rawName: string;
  grantedLevel: number;
  isBloodforgedTrigger?: boolean;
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
  weaponSet: 'both' | ActiveGearSet;
  activeInCurrentWeaponSet: boolean;
  castSet: ActiveGearSet | null;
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

function syntheticGrantedSkill(
  entry: BloodforgedTriggerSkill | BloodforgedDirectGrantSkill,
): Pob2ActiveSkill {
  return {
    id: entry.skillId,
    name: entry.grantedSkillNameEn,
    nameKo: entry.grantedSkillNameKo,
    attr: 'int',
    gemType: 'Skill',
    tagString: 'Spell, Trigger',
    weaponTypes: [],
    tags: ['spell', 'trigger'],
    castTime: 1,
    baseCrit: 10,
    manaCost: 0,
    spiritCost: 0,
    isAttack: false,
    isBuff: false,
    calculationAvailable: false,
    dmgMultLv20: 0,
    baseMinLv20: 0,
    baseMaxLv20: 0,
    desc: `${entry.grantedSkillNameKo} (장비 부여 스킬)`,
  };
}

function matchActiveSkillForGrant(
  rawName: string,
  gemsData: Pob2GemsData,
  hintedTrigger?: BloodforgedTriggerSkill | null,
  hintedDirect?: BloodforgedDirectGrantSkill | null,
): Pob2ActiveSkill | null {
  const trig = hintedTrigger ?? findBloodforgedTriggerBySkillName(rawName);
  if (trig) {
    const exact = gemsData.activeSkills.find(
      (g) => g.id === trig.skillId || (trig.altSkillId && g.id === trig.altSkillId),
    );
    return exact ?? syntheticGrantedSkill(trig);
  }
  const direct = hintedDirect ?? findBloodforgedDirectBySkillName(rawName);
  if (direct) {
    const exact = gemsData.activeSkills.find((g) => g.id === direct.skillId);
    return exact ?? syntheticGrantedSkill(direct);
  }
  const target = normalizeSkillName(rawName);
  return (
    gemsData.activeSkills.find(
      (g) => normalizeSkillName(g.name) === target || normalizeSkillName(g.nameKo) === target,
    ) ?? null
  );
}

export function detectGrantedSkillsFromGear(
  state: Pob2BuildState,
  gemsData: Pob2GemsData,
): DetectedGrantedSkill[] {
  const effectiveGear = resolveEffectiveGear(state);
  const found: DetectedGrantedSkill[] = [];
  const bySlotAndKey = new Map<string, DetectedGrantedSkill>();
  for (const slot of Object.values(effectiveGear)) {
    const fallbackLevel = defaultGrantedSkillLevelForItemLevel(slot.itemLevel);
    for (const rawLine of slot.modLines) {
      const line = rawLine.replace(/^(?:\{[a-zA-Z]+(?::[^}]*)?\})+/g, '').trim();
      const mEn = line.match(/grants\s+skill\s*:\s*(?:level\s+(\d+(?:\.\d+)?)\s+)?(.+?)(?:\s*\(|$)/i);
      const mKo = !mEn
        ? line.match(/스킬\s*부여\s*:\s*(?:(?:레벨\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*레벨)\s+)?(.+?)(?:\s*\(|$)/)
        : null;
      if (mEn || mKo) {
        const parsedLevel = mEn ? Number(mEn[1]) : Number(mKo![1] ?? mKo![2]);
        const grantedLevel = Number.isFinite(parsedLevel) && parsedLevel > 0 ? Math.round(parsedLevel) : fallbackLevel;
        const rawName = (mEn ? mEn[2] : mKo![3]).trim();
        if (!rawName) continue;
        const trig = findBloodforgedTriggerBySkillName(rawName);
        const direct = findBloodforgedDirectBySkillName(rawName);
        const matched = matchActiveSkillForGrant(rawName, gemsData, trig, direct);
        const dedupKey = `${slot.slotId}:${(matched?.id ?? normalizeSkillName(rawName)).toLowerCase()}`;
        const existing = bySlotAndKey.get(dedupKey);
        if (existing) {
          if (Number.isFinite(parsedLevel) && parsedLevel > 0) existing.grantedLevel = grantedLevel;
          continue;
        }
        const entry: DetectedGrantedSkill = {
          slotId: slot.slotId,
          slotKo: slot.slotKo,
          itemNameKo: slot.nameKo,
          rawName: trig?.grantedSkillNameKo ?? direct?.grantedSkillNameKo ?? rawName,
          grantedLevel,
          ...(trig ? { isBloodforgedTrigger: true } : {}),
          matchedSkill: matched,
        };
        bySlotAndKey.set(dedupKey, entry);
        found.push(entry);
        continue;
      }

      const trig = findBloodforgedTriggerByModLine(line);
      const direct = !trig ? findBloodforgedDirectByModLine(line) : null;
      if (trig || direct) {
        const matched = matchActiveSkillForGrant(
          trig?.grantedSkillNameEn ?? direct!.grantedSkillNameEn,
          gemsData,
          trig,
          direct,
        );
        const dedupKey = `${slot.slotId}:${(matched?.id ?? (trig?.skillId ?? direct!.skillId)).toLowerCase()}`;
        if (bySlotAndKey.has(dedupKey)) continue;
        const entry: DetectedGrantedSkill = {
          slotId: slot.slotId,
          slotKo: slot.slotKo,
          itemNameKo: slot.nameKo,
          rawName: trig?.grantedSkillNameKo ?? direct!.grantedSkillNameKo,
          grantedLevel: fallbackLevel,
          ...(trig ? { isBloodforgedTrigger: true } : {}),
          matchedSkill: matched,
        };
        bySlotAndKey.set(dedupKey, entry);
        found.push(entry);
      }
    }
  }
  return found;
}

/** Estimates DoT/ailment DPS separately from report.effectiveDps. */
export function estimateSkillDotDps(
  skill: Pob2ActiveSkill | null,
  avgHit: number,
  effectiveDps: number,
  totalIncDmgPct: number,
  totalMoreMult: number,
): { estimatedDotDps: number; dotKindKo: string | null } {
  if (!skill || effectiveDps <= 0) return { estimatedDotDps: 0, dotKindKo: null };
  const tagText = `${skill.name} ${skill.tagString} ${skill.tags.join(' ')}`.toLowerCase();

  if (
    /essence\s*drain|contagion|despair|blight|hexblast|soulrend/i.test(skill.name) ||
    (tagText.includes('chaos') && (tagText.includes('duration') || tagText.includes('degen') || tagText.includes('damage over time')))
  ) {
    const dot = Math.round(avgHit * 1.45 * (1 + Math.max(0, totalIncDmgPct) / 220) * Math.min(3.5, Math.max(1, totalMoreMult * 0.65)));
    return { estimatedDotDps: dot, dotKindKo: '카오스 지속 피해' };
  }
  if (/poison|toxic|gas\s*arrow|plague|concoction/i.test(skill.name) || tagText.includes('poison')) {
    const dot = Math.round(effectiveDps * 0.42);
    return { estimatedDotDps: dot, dotKindKo: '중독 지속 피해' };
  }
  if (tagText.includes('fire') && !skill.isBuff) {
    const dot = Math.round(avgHit * 0.25);
    return { estimatedDotDps: dot, dotKindKo: '점화 화상 피해' };
  }
  if (tagText.includes('physical') && skill.isAttack && /bleed|rake|rend|lacerate|blood/i.test(tagText)) {
    const dot = Math.round(avgHit * 0.35);
    return { estimatedDotDps: dot, dotKindKo: '출혈 지속 피해' };
  }
  return { estimatedDotDps: 0, dotKindKo: null };
}

export function evaluateAllSkillSetups(
  tree: Pob2TreeData,
  gemsData: Pob2GemsData,
  socketablesData: Pob2SocketablesData,
  state: Pob2BuildState,
): BuildSkillsSummary {
  const activeWeaponSet = activeGearSet(state);
  const skillMap = new Map(gemsData.activeSkills.map((g) => [g.id, g]));
  const supportMap = new Map(gemsData.supportGems.map((g) => [g.id, g]));

  const rows: EvaluatedSkillRow[] = [];
  let fullDps = 0;
  let fullDpsSkillCount = 0;
  let totalEstimatedDotDps = 0;

  for (const setup of state.skills) {
    const skill = skillMap.get(setup.activeSkillId) ?? null;
    const weaponSet: 'both' | ActiveGearSet = setup.weaponSet ?? 'both';
    const activeInCurrentWeaponSet = skillAvailableInSet(setup, activeWeaponSet, state);
    const castSet = activeInCurrentWeaponSet
      ? activeWeaponSet
      : ([1, 2, 3] as const).find((set) => set !== activeWeaponSet && skillAvailableInSet(setup, set, state)) ?? null;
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

    if (!isPureBuff && skill && castSet) {
      const subReport = calculatePob2Build(tree, gemsData, socketablesData, {
        ...state,
        activeSkillSetupId: setup.id,
        activeWeaponSet: castSet,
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
      castSet,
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
