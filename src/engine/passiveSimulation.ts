import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import { isFatalPobLoadWarning, withPobBuildState } from '../store/usePobPrecise';
import type { Pob2BuildState, Pob2TreeData } from '../types/pob2';
import type { PobNodePowerResult, PobOutputs } from '../types/pobPrecise';
import { passiveNodeOwner, planPassiveAllocation, planPassiveUnallocation, validatePassiveAllocations } from './buildTreeExtras';
import { selectedFullDps } from './pobIntegrity';

export type TravelAttribute = 'str' | 'dex' | 'int';

export function planSimulation(tree: Pob2TreeData, base: Pob2BuildState, id: string, attribute: TravelAttribute) {
  const owner = passiveNodeOwner(base, id);
  const removing = owner !== 'unallocated';
  const plan = removing
    ? planPassiveUnallocation(tree, base, { scope: owner === 'conflict' ? 'shared' : owner, targetNodeId: id })
    : planPassiveAllocation(tree, base, { scope: 'shared', targetNodeId: id });
  const ids = removing ? plan.removed.map(r => r.nodeId) : plan.added;
  const attributes = plan.added.filter(n => tree.nodes[n].stats.includes('+5 to any Attribute') && !base.attributeNodeChoices?.[n]);
  const next = { ...plan.nextState };
  if (attributes.length) {
    next.attributeNodeChoices = { ...next.attributeNodeChoices };
    for (const n of attributes) next.attributeNodeChoices[n] = attribute;
  }
  if (removing && next.jewelItems) {
    next.jewelItems = { ...next.jewelItems };
    for (const n of ids) delete next.jewelItems[n];
    if (Object.keys(next.jewelItems).length === 0) next.jewelItems = undefined;
  }
  if (removing && next.timelessOverrides) {
    next.timelessOverrides = { ...next.timelessOverrides };
    for (const n of ids) delete next.timelessOverrides[n];
    if (Object.keys(next.timelessOverrides).length === 0) next.timelessOverrides = undefined;
  }
  const error = owner === 'conflict' ? '여러 소속에 중복된 패시브입니다. 먼저 소속을 확인하세요.'
    : !plan.ok ? plan.errorKo ?? '경로를 만들 수 없습니다.'
    : validatePassiveAllocations(tree, next)[0]?.messageKo;
  return {
    base, next, id, removing, ids, attributes, error, promotions: plan.promotions,
    ordinary: plan.usageAfter.ordinarySpent - plan.usageBefore.ordinarySpent,
    ascendancy: plan.usageAfter.ascendancySpent - plan.usageBefore.ascendancySpent,
  };
}

export type SimulationPlan = ReturnType<typeof planSimulation>;

const metrics = [
  ['CombinedDPS', '주력 DPS'], ['FullDPS', '합산 DPS'], ['TotalEHP', '유효 생명력'],
  ['Life', '생명력'], ['EnergyShield', '에너지 보호막'], ['SpiritUnreserved', '남은 정신력'],
] as const;

function skillIdentity(out: PobOutputs) {
  const main = out.mainSkill;
  const group = out.socketGroups.find(g => g.index === main.socketGroup);
  return JSON.stringify([out.weaponSet, main.name, main.skillId, main.isMinion, main.socketGroup, group?.part, group?.statSet]);
}

function read(out: PobOutputs, key: string) {
  if (key === 'FullDPS') return selectedFullDps(out);
  const value = key === 'CombinedDPS' && out.mainSkill.isMinion ? out.minion?.[key] : out.player[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function verifyOwnership(state: Pob2BuildState, out: PobOutputs, stage: string) {
  const { set1, set2, set3 } = state.weaponSetNodes ?? {};
  // PoB2 can add implicit class roots. Every explicitly requested ID must still have its exact owner.
  const missing = [state.allocatedNodeIds, set1, set2, set3].flatMap((ids, mode) =>
    (ids ?? []).filter(id => out.passiveOwnership?.[id] !== mode));
  if (!out.passiveOwnership || missing.length) {
    const ids = missing.slice(0, 6).map(id => '#' + id).join(', ');
    throw new Error(`${stage} 패시브 소속이 PoB2에 반영되지 않았습니다. ${ids} 트리 버전과 연결 경로를 확인하세요.`);
  }
}

export function comparePassiveOutputs(before: PobOutputs, after: PobOutputs, power: PobNodePowerResult, plan: SimulationPlan) {
  if (skillIdentity(before) !== skillIdentity(after)) throw new Error('주력 스킬 또는 무기 세트가 바뀌어 비교를 중단했습니다.');
  verifyOwnership(plan.base, before, '변경 전');
  verifyOwnership(plan.next, after, '변경 후');
  if (plan.ids.some(id => Object.hasOwn(plan.removing ? after.passiveOwnership! : before.passiveOwnership!, id))) {
    throw new Error('변경한 패시브가 PoB2 트리에 정확히 반영되지 않았습니다.');
  }
  const node = power.results.find(r => String(r.id) === plan.id);
  const rows = metrics.map(([key, label]) => {
    const current = read(before, key);
    const result = read(after, key);
    const delta = current === null || result === null ? null : result - current;
    // nodePower omits unchanged values. Missing rows or unknown baselines are not zero changes.
    const single = node && current !== null && Number.isFinite(power.base[key]) ? node.deltas[key] ?? 0 : null;
    return { key, label, current, result, single, delta };
  });
  const warnings = new Set([...before.warnings, ...after.warnings]);
  if (!node) warnings.add('목표 노드 단독 계산을 건너뛰었습니다. 전체 경로 결과만 확인하세요.');
  if (before.notCounted.length || after.notCounted.length) {
    warnings.add(`계산에 빠진 옵션이 있습니다. 변경 전 ${before.notCounted.length}개 · 변경 후 ${after.notCounted.length}개`);
  }
  return { rows, warnings: [...warnings], skill: before.mainSkill.name, weaponSet: before.weaponSet };
}

export async function simulatePassive(bundle: LoadedPob2Bundle, plan: SimulationPlan, signal: AbortSignal) {
  if (plan.error) throw new Error(plan.error);
  const warnings = new Set<string>();
  const accept = (warning: string) => {
    if (isFatalPobLoadWarning(warning)) return false;
    warnings.add(warning);
    return true;
  };
  const { before, power } = await withPobBuildState(plan.base, bundle, async call => {
    signal.throwIfAborted();
    const before = await call<PobOutputs>('outputs');
    signal.throwIfAborted();
    const power = await call<PobNodePowerResult>('nodePower', {
      nodeIds: [Number(plan.id)], mode: plan.removing ? 'remove' : 'add', fullDps: true,
    });
    return { before, power };
  }, accept, true);
  signal.throwIfAborted();
  const after = await withPobBuildState(plan.next, bundle, call => call<PobOutputs>('outputs'), accept, true);
  signal.throwIfAborted();
  const result = comparePassiveOutputs(before, after, power, plan);
  return { ...result, warnings: [...new Set([...warnings, ...result.warnings])] };
}
