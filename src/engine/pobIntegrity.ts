import type { Pob2BuildState, SkillLinkSetup } from '../types/pob2';
import type { PobOutputs } from '../types/pobPrecise';

export const isTriggerGroup = (skill: SkillLinkSetup) =>
  /^Meta(?:Cast|.*Invocation)/.test(skill.activeSkillId) || !!skill.linkedActiveIndices?.length;

export function hasPact(state: Pob2BuildState): boolean {
  return (state.treeVersion === '1_0' || (!state.treeVersion && state.patchMode === '1.0')) &&
    (state.allocatedNodeIds.includes('34419') ||
      Object.values(state.weaponSetNodes ?? {}).some(nodes => nodes.includes('34419')) ||
      state.skills.some(s => s.activeSkillId === 'PyromanticPactPlayer'));
}

export function verificationProblems(state: Pob2BuildState): string[] {
  const reasons = new Set(state.formatDiagnostics?.verificationBlockedReasons ?? []);
  for (const loss of state.formatDiagnostics?.inputLosses ?? []) reasons.add(loss.reason);
  for (const skill of state.skills) {
    if (!isTriggerGroup(skill) || !skill.enabled || skill.activeGemEnabled === false) continue;
    if (!skill.linkedActiveIndices?.some(i => i < skill.linkSockets - 1 && skill.supportIds[i])) {
      reasons.add(`${skill.nameKo}에 연결된 액티브 젬이 없습니다. 원본을 다시 가져오거나 주문을 연결하세요.`);
    }
  }
  return [...reasons];
}

export function checkPactCapability(outputs: PobOutputs): void {
  if (outputs.pactVersion !== 'wl-pact-v1' && outputs.pactVersion !== 'upstream') {
    throw new Error('이 PoB2 엔진에서는 화염술사의 계약 마나 비례 효과를 검산할 수 없습니다. 최신 수첩 엔진으로 다시 계산하세요.');
  }
}

/** FullDPS can be zero when a checked trigger has no energy. An empty selection has no aggregate. */
export function selectedFullDps(outputs: PobOutputs): number | null {
  const value = outputs.fullDps?.combinedDPS ?? outputs.player.FullDPS;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value !== 0 || outputs.fullDps || outputs.socketGroups?.some(g => g.includeInFullDPS) ? value : null;
}

/** PoB indexes enabled active effects, independently of socket order and disabled supports. */
export function enabledLinkedSockets(setup: SkillLinkSetup): number[] {
  return (setup.linkedActiveIndices ?? []).filter(i =>
    i < setup.linkSockets - 1 && !!setup.supportIds[i] && !setup.disabledSupportIndices?.includes(i));
}

export function remapMainSelection(setup: SkillLinkSetup, next: SkillLinkSetup) {
  const before = enabledLinkedSockets(setup);
  const after = enabledLinkedSockets(next);
  const remap = (selected = 1) => {
    const socket = before[selected - (setup.activeGemEnabled === false ? 1 : 2)];
    if (socket === undefined) return selected;
    const index = after.indexOf(socket);
    return index < 0 ? 1 : index + (next.activeGemEnabled === false ? 1 : 2);
  };
  return { mainActiveSkill: remap(setup.mainActiveSkill), mainActiveSkillCalcs: remap(setup.mainActiveSkillCalcs) };
}

export function socketSelection(setup: SkillLinkSetup, index: number, id: string, active: boolean): Partial<SkillLinkSetup> {
  const indices = (setup.linkedActiveIndices ?? []).filter(i => i !== index);
  if (id && active) indices.push(index);
  indices.sort((a, b) => a - b);
  const settings = { ...setup.linkedGemSettings };
  delete settings[index];
  const supportIds = [...setup.supportIds];
  supportIds[index] = id;
  const changes = {
    linkedActiveIndices: indices.length ? indices : undefined,
    linkedGemSettings: Object.keys(settings).length ? settings : undefined,
    disabledSupportIndices: setup.disabledSupportIndices?.filter(i => i !== index),
  };
  return { ...changes, ...remapMainSelection(setup, { ...setup, ...changes, supportIds }) };
}
