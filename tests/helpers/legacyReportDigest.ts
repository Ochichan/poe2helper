import type { Pob2CalcReport } from '../../src/types/pob2';

/** The fields of a report that existed before the settings tab, in a form that compares as JSON. */
export function legacyReportDigest(report: Pob2CalcReport) {
  const {
    activeSkill,
    activeSetup,
    topNextSupports,
    resistPenaltyPct: _resistPenaltyPct,
    conditionalLinesSkipped: _conditionalLinesSkipped,
    ...numbers
  } = report;
  return {
    ...numbers,
    activeSkillId: activeSkill?.id ?? null,
    activeSetupId: activeSetup?.id ?? null,
    topNextSupports: topNextSupports.map((entry) => [entry.gem.id, entry.projectedDps, entry.gainPct]),
  };
}
