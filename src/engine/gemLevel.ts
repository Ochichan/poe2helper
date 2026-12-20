import type { SkillLinkSetup } from '../types/pob2';

/** The gem's own level, before bonuses from equipment, supports or passives. */
export function gemLevelWithCorruption(setup: SkillLinkSetup): number {
  return Math.max(1, setup.gemLevel + (setup.corruptLevel ?? 0));
}
