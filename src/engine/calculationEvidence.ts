import { verificationProblems } from './pobIntegrity';
import type { Pob2BuildState, Pob2TreeData } from '../types/pob2';
import type { PobPreciseView } from '../types/pobPrecise';

export function currentResults(view: PobPreciseView | undefined | null) {
  return view?.available && view.state === 'ready' && !view.stale ? view.outputs : null;
}

/** Neutral facts shared by the foreground UI, coach and wl. Never include raw XML or config text. */
export function calculationEvidence(
  state: Pob2BuildState,
  tree: Pob2TreeData | undefined,
  view?: PobPreciseView | null,
) {
  const blockers = verificationProblems(state);
  const outputs = blockers.length ? null : currentResults(view);
  const group = outputs?.socketGroups.find((row) => row.index === outputs.mainSkill.socketGroup);
  const status = blockers.length ? 'blocked' : outputs
    ? 'native'
    : view?.state === 'error'
      ? 'error'
      : view?.stale && view.epoch > 0
        ? 'stale'
        : view?.available
          ? 'loading'
          : 'local';
  const boss = state.pobConfig?.enemyIsBoss;
  return {
    status,
    ...(blockers.length ? { blockers } : {}),
    ...(outputs?.pact ? { pact: outputs.pact } : {}),
    ...(outputs?.fullDps?.skills.some(s => s.trigger) ? {
      triggers: outputs.fullDps.skills.filter(s => s.trigger).map(({ name, trigger, dps, count }) => ({ name, trigger, dps, count })),
    } : {}),
    revision: outputs ? (view?.revision ?? null) : null,
    source: outputs ? 'pob2' : tree?.version === '1_0' ? 'scoped' : tree ? 'estimate' : 'pending',
    treeVersion: tree?.version ?? state.treeVersion ?? null,
    gameVersion: tree?.calculation?.gameVersion ?? tree?.provenance?.ggg.gameVersion ?? state.patchMode ?? null,
    engineCommit: view?.pobCommit ?? null,
    weaponSet: outputs?.weaponSet ?? state.activeWeaponSet ?? 1,
    skill: outputs?.mainSkill.name ?? state.skills.find((s) => s.id === state.activeSkillSetupId)?.nameKo ?? null,
    actor: outputs ? (outputs.mainSkill.isMinion ? 'minion' : 'player') : null,
    part: group?.part ?? null,
    statSet: group?.statSet ?? null,
    includedGroups:
      outputs?.socketGroups
        .filter((row) => row.enabled && row.includeInFullDPS)
        .map((row) => ({ index: row.index, count: row.count ?? 1, skill: row.displaySkillName })) ?? [],
    // The Calcs sheet has its own local selection. outputs() always reports Effective.
    mode: outputs ? 'EFFECTIVE' : null,
    enemyLevel: state.enemyLevel,
    boss: typeof boss === 'string' || typeof boss === 'boolean' ? boss : null,
    conditions: Object.keys(state.config?.conditions ?? {}).filter((k) => state.config?.conditions?.[k]),
    warningCount: outputs ? new Set([...(view?.loadWarnings ?? []), ...outputs.warnings]).size : 0,
    ignoredLines: outputs?.notCounted.length ?? 0,
  };
}

export function preciseSummary(view: PobPreciseView | undefined | null) {
  const outputs = currentResults(view);
  if (!outputs) return null;
  const actor = outputs.mainSkill.isMinion ? outputs.minion : outputs.player;
  const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    combinedDps: finite(actor?.CombinedDPS),
    fullDps: finite(outputs.fullDps?.combinedDPS ?? outputs.player.FullDPS),
    ehp: finite(outputs.player.TotalEHP),
    freeSpirit: finite(outputs.player.SpiritUnreserved),
  };
}
