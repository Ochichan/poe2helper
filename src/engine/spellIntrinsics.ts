import {
  SPELL_INTRINSIC_COVERAGE,
  SPELL_INTRINSIC_SKILLS,
  SPELL_INTRINSICS_SOURCE,
} from '../data/spellIntrinsics.generated';
import type { Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import { gemLevelWithCorruption } from './gemLevel';

export type SpellIntrinsicDamageType = 'physical' | 'fire' | 'cold' | 'lightning' | 'chaos';

interface GeneratedSpellIntrinsic {
  skillId: string;
  name: string;
  statSetId: string;
  damageType: SpellIntrinsicDamageType;
  castTimeSeconds: number;
  scopeKo: string;
  levels: Record<string, readonly [minHit: number, maxHit: number, manaCost: number]>;
}

export interface SpellIntrinsicView {
  skillId: string;
  name: string;
  statSetId: string;
  level: number;
  damageType: SpellIntrinsicDamageType;
  minHit: number;
  maxHit: number;
  castTimeSeconds: number;
  baseCost: { type: 'Mana'; amount: number };
  scopeKo: string;
  sourceVersion: string;
}

const catalog: Readonly<Record<string, GeneratedSpellIntrinsic>> = SPELL_INTRINSIC_SKILLS;
const exclusions = SPELL_INTRINSIC_COVERAGE.exclusions as Record<string, string>;

const DAMAGE_TYPE_KO: Record<SpellIntrinsicDamageType, string> = {
  physical: '물리',
  fire: '화염',
  cold: '냉기',
  lightning: '번개',
  chaos: '카오스',
};

export const spellIntrinsicCoverage = SPELL_INTRINSIC_COVERAGE;
export const spellIntrinsicsSource = SPELL_INTRINSICS_SOURCE;

/**
 * Returns a verified intrinsic base hit at one exact gem level.
 * This deliberately does not clamp or estimate missing levels and is never full-skill DPS.
 */
export function getSpellIntrinsic(skillId: string, level: number): SpellIntrinsicView | null {
  if (!Number.isInteger(level) || !Object.hasOwn(catalog, skillId)) return null;
  const skill = catalog[skillId];
  const row = skill?.levels[String(level)];
  if (!skill || !row) return null;
  return {
    skillId: skill.skillId,
    name: skill.name,
    statSetId: skill.statSetId,
    level,
    damageType: skill.damageType,
    minHit: row[0],
    maxHit: row[1],
    castTimeSeconds: skill.castTimeSeconds,
    baseCost: { type: 'Mana', amount: row[2] },
    scopeKo: skill.scopeKo,
    sourceVersion: SPELL_INTRINSICS_SOURCE.gameVersion,
  };
}

export function getSpellIntrinsicExclusion(skillId: string): string | null {
  return Object.hasOwn(exclusions, skillId) ? exclusions[skillId] : null;
}

export function selectedSpellIntrinsic(state: Pob2BuildState, gameVersion: string | null | undefined): SpellIntrinsicView | null {
  if (gameVersion !== SPELL_INTRINSICS_SOURCE.gameVersion) return null;
  const setup = state.skills.find(entry => entry.id === state.activeSkillSetupId) ?? state.skills[0];
  return setup ? getSpellIntrinsic(setup.activeSkillId, gemLevelWithCorruption(setup)) : null;
}

export function spellIntrinsicForReport(report: Pob2CalcReport | null | undefined): SpellIntrinsicView | null {
  const setup = report?.activeSetup;
  if (!setup || report?.calculation.gameVersion !== SPELL_INTRINSICS_SOURCE.gameVersion) return null;
  return getSpellIntrinsic(setup.activeSkillId, gemLevelWithCorruption(setup));
}

function formatSeconds(value: number): string {
  return value.toFixed(3).replace(/\.0+$/u, '').replace(/(\.\d*?)0+$/u, '$1');
}

export function formatSpellIntrinsicHit(intrinsic: SpellIntrinsicView): string {
  return `${DAMAGE_TYPE_KO[intrinsic.damageType]} ${intrinsic.minHit}–${intrinsic.maxHit} · 시전 ${formatSeconds(intrinsic.castTimeSeconds)}초 · 기본 마나 ${intrinsic.baseCost.amount}`;
}
