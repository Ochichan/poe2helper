import type { Pob2CalcReport } from '../../src/types/pob2';

/** The fields of a report that existed before the settings tab, in a form that compares as JSON. */
export function legacyReportDigest(report: Pob2CalcReport) {
  const {
    calculation: _calculation,
    activeSkill,
    activeSetup,
    topNextSupports,
    resistPenaltyPct: _resistPenaltyPct,
    conditionalLinesSkipped: _conditionalLinesSkipped,
    baseSkillSpeed: _baseSkillSpeed,
    chaosMaxHit: _chaosMaxHit,
    effectiveMoveSpeedMod: _effectiveMoveSpeedMod,
    estManaPool: _estManaPool,
    estManaRegenPerSec: _estManaRegenPerSec,
    netManaPerSec: _netManaPerSec,
    fireResPct: _fireResPct,
    coldResPct: _coldResPct,
    lightningResPct: _lightningResPct,
    reqStr: _reqStr,
    reqDex: _reqDex,
    reqInt: _reqInt,
    ...numbers
  } = report;
  return {
    ...numbers,
    activeSkillId: activeSkill?.id ?? null,
    activeSetupId: activeSetup?.id ?? null,
    topNextSupports: topNextSupports.map((entry) => [entry.gem.id, entry.projectedDps, entry.gainPct]),
  };
}
