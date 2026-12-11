import type { Pob2BuildState, Pob2TreeChoiceBranchSlot, Pob2TreeData } from '../types/pob2';

interface BranchNodeLocation {
  parentNodeId: string;
  slot: Pob2TreeChoiceBranchSlot;
  effectId: string | null;
}

const branchIndexCache = new WeakMap<Pob2TreeData, Map<string, BranchNodeLocation>>();

function branchIndex(tree: Pob2TreeData): Map<string, BranchNodeLocation> {
  let cached = branchIndexCache.get(tree);
  if (cached) return cached;
  cached = new Map();
  for (const parent of Object.values(tree.nodes)) {
    for (const slot of parent.choiceBranches ?? []) {
      cached.set(slot.placeholderNodeId, { parentNodeId: parent.id, slot, effectId: null });
      for (const [effectId, nodeId] of Object.entries(slot.nodesByEffectId)) {
        cached.set(nodeId, { parentNodeId: parent.id, slot, effectId });
      }
    }
  }
  branchIndexCache.set(tree, cached);
  return cached;
}

function selectedEffectForSlot(
  variantOverrides: Readonly<Record<string, string>> | undefined,
  location: BranchNodeLocation,
): string | null {
  const selected = variantOverrides?.[location.parentNodeId];
  return selected && Object.hasOwn(location.slot.nodesByEffectId, selected) ? selected : null;
}

export function isPassiveNodeAvailableForVariants(
  tree: Pob2TreeData,
  state: Pick<Pob2BuildState, 'variantOverrides'>,
  nodeId: string,
): boolean {
  const location = branchIndex(tree).get(nodeId);
  if (!location) return true;
  const selected = selectedEffectForSlot(state.variantOverrides, location);
  return selected === null ? location.effectId === null : location.effectId === selected;
}

function remapIds(
  tree: Pob2TreeData,
  ids: readonly string[],
  variantOverrides: Readonly<Record<string, string>> | undefined,
): string[] {
  const index = branchIndex(tree);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const location = index.get(id);
    const selected = location ? selectedEffectForSlot(variantOverrides, location) : null;
    const mapped = !location
      ? id
      : selected === null
        ? location.slot.placeholderNodeId
        : location.slot.nodesByEffectId[selected];
    if (!seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  return out;
}

/** Preserve allocated positions while swapping their released passive IDs with the selected style. */
export function remapPassiveVariantBranchAllocations(tree: Pob2TreeData, state: Pob2BuildState): Pob2BuildState {
  const allocatedNodeIds = remapIds(tree, state.allocatedNodeIds, state.variantOverrides);
  const ws = state.weaponSetNodes;
  const weaponSetNodes = ws ? {
    ...ws,
    set1: remapIds(tree, ws.set1, state.variantOverrides),
    set2: remapIds(tree, ws.set2, state.variantOverrides),
    ...(ws.set3 ? { set3: remapIds(tree, ws.set3, state.variantOverrides) } : {}),
  } : ws;
  const same = (left: readonly string[] | undefined, right: readonly string[] | undefined) =>
    left === right || Boolean(left && right && left.length === right.length && left.every((id, index) => id === right[index]));
  const sameWeaponSets = weaponSetNodes === ws || Boolean(ws && weaponSetNodes
    && same(weaponSetNodes.set1, ws.set1)
    && same(weaponSetNodes.set2, ws.set2)
    && same(weaponSetNodes.set3, ws.set3));
  return same(allocatedNodeIds, state.allocatedNodeIds) && sameWeaponSets
    ? state
    : { ...state, allocatedNodeIds, weaponSetNodes };
}
