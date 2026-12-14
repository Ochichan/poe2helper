import { calculatePassivePointUsage } from '../engine/buildTreeExtras';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import { withPobBuildState } from '../store/usePobPrecise';
import type { Pob2BuildState } from '../types/pob2';
import type { PobOutputs } from '../types/pobPrecise';
import { applyProposalOperationsToClone, createVerifiedProposal } from './proposalEngine';

export function pathMetrics(before: PobOutputs, after: PobOutputs) {
  const skill = (out: PobOutputs) => {
    const main = out.mainSkill;
    const group = out.socketGroups.find((g) => g.index === main.socketGroup);
    return [out.weaponSet, main.name, main.skillId, main.socketGroup, main.isMinion, group?.part, group?.statSet];
  };
  if (JSON.stringify(skill(before)) !== JSON.stringify(skill(after)) || !before.mainSkill.name)
    throw new Error('주력 스킬 또는 세트가 변경되었습니다.');
  const dps = (out: PobOutputs) => (out.mainSkill.isMinion ? out.minion : out.player)?.CombinedDPS;
  const metrics = [
    ['effectiveDps', 'PoB2 유효 DPS', dps(before), dps(after)],
    ['overallEhp', '유효 체력', before.player.TotalEHP, after.player.TotalEHP],
  ] as const;
  return metrics.map(([key, labelKo, a, b]) => {
    if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b) || a <= 0)
      throw new Error('비교 가능한 DPS와 유효 체력이 모두 필요합니다.');
    return {
      key,
      labelKo,
      before: a,
      after: b,
      delta: b - a,
      deltaPct: Math.round(((b - a) / a) * 1000) / 10,
      unit: '' as const,
    };
  });
}

export async function verifyPath(
  bundle: LoadedPob2Bundle,
  base: Pob2BuildState,
  nodeId: string,
  commit?: string | null,
  baseline?: PobOutputs,
) {
  const operations = [{ kind: 'allocate_node_path' as const, nodeId }];
  const before = calculatePassivePointUsage(bundle.tree, base);
  const sim = applyProposalOperationsToClone(bundle, base, operations);
  const points = calculatePassivePointUsage(bundle.tree, sim.nextState).ordinarySpent - before.ordinarySpent;
  if (
    sim.warningsKo.length ||
    points < 1 ||
    points > 5 ||
    (before.ordinaryBudget !== null && before.ordinarySpent + points > before.ordinaryBudget)
  )
    throw new Error('현재 경로 또는 포인트 한도를 확인하세요.');
  const measure = (state: Pob2BuildState) =>
    withPobBuildState(state, bundle, (call) => call<PobOutputs>('outputs'), undefined, true);
  const original = baseline ?? (await measure(base));
  const updated = await measure(sim.nextState);
  const deltas = pathMetrics(original, updated);
  const [attack, survival] = deltas.map((d) => d.deltaPct);
  if (attack <= 0 && survival <= 0) throw new Error('검산 결과 개선이 없습니다.');
  const summary = deltas.map((d) => d.labelKo + ' ' + (d.deltaPct > 0 ? '+' : '') + d.deltaPct + '%').join(' · ');
  const proposal = createVerifiedProposal(
    bundle,
    base,
    '일반 ' + points + '포인트 · ' + bundle.tree.nodes[nodeId].name,
    summary + ' · 전체 경로 재계산 · 경고 ' + updated.warnings.length + '건',
    operations,
    deltas,
    commit,
  );
  return { proposal, attack, survival, points };
}
