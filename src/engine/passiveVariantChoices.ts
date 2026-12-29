import { resolveClassTree } from './launchTreeClassOverrides';
import type { Pob2BuildState, Pob2TreeChoiceEffect, Pob2TreeData } from '../types/pob2';
import { MANIFOLD_MASTER_NODE_ID, normalizeWeaponSetNodes } from './buildTreeExtras';
import { remapPassiveVariantBranchAllocations } from './passiveVariantBranches';
export { isPassiveNodeAvailableForVariants } from './passiveVariantBranches';

export interface PassiveVariantSelectionContext {
  parentNodeId: string;
  ascendancyName: string | null;
  allocated: boolean;
  applicable: boolean;
  selectedEffectId: string | null;
  options: readonly Pob2TreeChoiceEffect[];
  requiresSelection: boolean;
}

export interface PassiveVariantChoiceResult {
  nextState: Pob2BuildState;
  changed: boolean;
  errorKo?: string;
}

function currentAscendancyName(tree: Pob2TreeData, state: Pick<Pob2BuildState, 'classId' | 'ascendancyId'>): string | null {
  const cls = tree.classes.find((entry) => entry.id === state.classId);
  return cls?.ascendancies.find((entry) => entry.id === state.ascendancyId)?.name ?? null;
}

export function passiveVariantSelectionContext(
  tree: Pob2TreeData,
  state: Pick<Pob2BuildState, 'classId' | 'ascendancyId' | 'allocatedNodeIds' | 'variantOverrides'>,
  parentNodeId: string,
): PassiveVariantSelectionContext | null {
  const node = tree.nodes[parentNodeId];
  if (!node?.choiceEffects?.length) return null;
  const ascendancyName = currentAscendancyName(tree, state);
  const applicable = !node.asc || node.asc === ascendancyName;
  const allocated = state.allocatedNodeIds.includes(parentNodeId);
  const selected = state.variantOverrides?.[parentNodeId];
  const selectedEffectId = node.choiceEffects.some((effect) => effect.id === selected) ? selected! : null;
  return {
    parentNodeId,
    ascendancyName: node.asc ?? null,
    allocated,
    applicable,
    selectedEffectId,
    options: node.choiceEffects,
    requiresSelection: applicable && allocated && selectedEffectId === null,
  };
}

/** Removes stale, cross-ascendancy, unallocated and unknown selections without inventing defaults. */
export function normalizePassiveVariantChoices(tree: Pob2TreeData, state: Pob2BuildState): Pob2BuildState {
  const normalized: Record<string, string> = {};
  for (const [parentNodeId, effectId] of Object.entries(state.variantOverrides ?? {})) {
    const context = passiveVariantSelectionContext(tree, state, parentNodeId);
    if (context?.applicable && context.allocated && context.options.some((effect) => effect.id === effectId)) {
      normalized[parentNodeId] = effectId;
    }
  }
  const before = state.variantOverrides ?? {};
  const same = Object.keys(before).length === Object.keys(normalized).length
    && Object.entries(normalized).every(([key, value]) => before[key] === value);
  return remapPassiveVariantBranchAllocations(
    tree,
    same ? state : { ...state, variantOverrides: normalized },
  );
}

/** Selection never allocates the parent; callers must allocate it explicitly first. */
export function setPassiveVariantChoice(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  parentNodeId: string,
  effectId: string | null,
): PassiveVariantChoiceResult {
  const context = passiveVariantSelectionContext(tree, state, parentNodeId);
  if (!context) return { nextState: state, changed: false, errorKo: '선택 효과가 없는 패시브입니다.' };
  if (!context.applicable) return { nextState: state, changed: false, errorKo: '현재 전직에 속한 선택형 패시브가 아닙니다.' };
  const next = { ...state.variantOverrides };
  if (effectId === null) {
    if (!Object.hasOwn(next, parentNodeId)) return { nextState: state, changed: false };
    delete next[parentNodeId];
    return { nextState: remapPassiveVariantBranchAllocations(tree, { ...state, variantOverrides: next }), changed: true };
  }
  if (!context.allocated) {
    return { nextState: state, changed: false, errorKo: '부모 패시브를 먼저 배정해야 선택 효과를 고를 수 있습니다.' };
  }
  if (!context.options.some((effect) => effect.id === effectId)) {
    return { nextState: state, changed: false, errorKo: '공식 트리에 없는 선택 효과입니다.' };
  }
  if (next[parentNodeId] === effectId) return { nextState: state, changed: false };
  next[parentNodeId] = effectId;
  return { nextState: remapPassiveVariantBranchAllocations(tree, { ...state, variantOverrides: next }), changed: true };
}

/**
 * Applies a user-selected 1.0 class/ascendancy without importing the legacy sample BFS.
 * Existing allocations survive only when they still belong to the same class/ascendancy.
 */
export function selectPassiveClassAscendancy(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  classId: string,
  ascendancyId?: string,
): Pob2BuildState {
  tree = resolveClassTree(tree, classId, ascendancyId);
  const cls = tree.classes.find((entry) => entry.id === classId) ?? tree.classes[0];
  if (!cls) return state;
  const asc = cls.ascendancies.find((entry) => entry.id === ascendancyId) ?? cls.ascendancies[0] ?? null;
  const sameClass = state.classId === cls.id;
  const sameAscendancy = sameClass && state.ascendancyId === (asc?.id ?? '');
  const keepNode = (id: string) => {
    const node = tree.nodes[id];
    return Boolean(sameClass && node && (!node.asc || (sameAscendancy && node.asc === asc?.name)));
  };
  const allocatedNodeIds = state.allocatedNodeIds.filter(keepNode);
  if (!allocatedNodeIds.includes(cls.startNodeId)) allocatedNodeIds.push(cls.startNodeId);
  if (asc?.startNodeId && !allocatedNodeIds.includes(asc.startNodeId)) allocatedNodeIds.push(asc.startNodeId);

  const currentSets = normalizeWeaponSetNodes(state.weaponSetNodes);
  const set1 = currentSets.set1.filter(keepNode);
  const set2 = currentSets.set2.filter(keepNode);
  const set3 = allocatedNodeIds.includes(MANIFOLD_MASTER_NODE_ID)
    ? (currentSets.set3 ?? []).filter(keepNode)
    : [];
  const keptIds = new Set([...allocatedNodeIds, ...set1, ...set2, ...set3]);
  const socketedJewels = Object.fromEntries(
    Object.entries(state.socketedJewels).filter(([nodeId]) => keptIds.has(nodeId)),
  );
  const jewelItemsEntries = Object.entries(state.jewelItems ?? {}).filter(([nodeId]) => keptIds.has(nodeId));
  const timelessEntries = Object.entries(state.timelessOverrides ?? {}).filter(([nodeId]) => keptIds.has(nodeId));
  const attributeNodeChoices = Object.fromEntries(
    Object.entries(state.attributeNodeChoices ?? {}).filter(([nodeId]) => keptIds.has(nodeId)),
  );
  return normalizePassiveVariantChoices(tree, {
    ...state,
    classId: cls.id,
    ascendancyId: asc?.id ?? '',
    allocatedNodeIds,
    weaponSetNodes: { ...currentSets, set1, set2, set3 },
    socketedJewels,
    jewelItems: jewelItemsEntries.length > 0 ? Object.fromEntries(jewelItemsEntries) : undefined,
    timelessOverrides: timelessEntries.length > 0 ? Object.fromEntries(timelessEntries) : undefined,
    attributeNodeChoices,
    variantOverrides: { ...state.variantOverrides },
  });
}
