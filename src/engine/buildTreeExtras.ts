import type { Pob2BuildState, Pob2TreeData, Pob2TreeNode, Pob2WeaponSetNodes } from '../types/pob2';
import anointSource from '../data/poe2AnointSource.json';
import { isPassiveNodeAvailableForVariants } from './passiveVariantBranches';

export const WEAPON_SET_PASSIVE_CAP = 24;
export const WEAPON_MASTER_NODE_ID = '8272';
export const MANIFOLD_MASTER_NODE_ID = '50042';
export const MANIFOLD_MASTER_CONVERTED_POINTS = 6;

export type PassiveAllocationScope = 'shared' | 'set1' | 'set2' | 'set3';
export type PassiveNodeOwner = PassiveAllocationScope | 'unallocated' | 'conflict';

export interface PassiveAllocationBudget {
  /** Actual ordinary points earned. Omit when campaign progress is unknown. */
  ordinaryPoints?: number;
  /** Per-operation limits can further restrict the character’s specialization allowance. */
  weaponSetPoints?: Partial<Record<'set1' | 'set2' | 'set3', number>>;
}

export interface PassivePointUsage {
  shared: number;
  set1: number;
  set2: number;
  set3: number;
  ordinarySpent: number;
  ascendancySpent: number;
  ascendancyCap: number;
  ordinaryBudget: number | null;
  set1Cap: number;
  set2Cap: number;
  set3Cap: number;
}

export interface PassiveAllocationIssue {
  code: 'duplicate_owner' | 'unknown_node' | 'forbidden_set_node' | 'disconnected' | 'set_cap' | 'ordinary_budget' | 'exclusive_choice' | 'ascendancy_budget' | 'set3_locked' | 'free_mastery_limit' | 'free_mastery_locked';
  nodeId?: string;
  scope?: PassiveAllocationScope;
  messageKo: string;
}

export interface PassiveAllocationPlan {
  ok: boolean;
  scope: PassiveAllocationScope;
  targetNodeId: string;
  path: string[];
  added: string[];
  sharedAdded: string[];
  setAdded: string[];
  promotions: Array<{ nodeId: string; from: 'set1' | 'set2' | 'set3'; to: 'shared' }>;
  removed: Array<{ nodeId: string; from: PassiveAllocationScope }>;
  nextState: Pob2BuildState;
  next: Pob2WeaponSetNodes;
  usageBefore: PassivePointUsage;
  usageAfter: PassivePointUsage;
  errorKo?: string;
}

function isSupportedPassiveScope(value: unknown): value is PassiveAllocationScope {
  return value === 'shared' || value === 'set1' || value === 'set2' || value === 'set3';
}

type WeaponSetScope = Exclude<PassiveAllocationScope, 'shared'>;
const WEAPON_SET_SCOPES: readonly WeaponSetScope[] = ['set1', 'set2', 'set3'];

function setLabel(scope: WeaponSetScope): string {
  return scope === 'set1' ? 'I' : scope === 'set2' ? 'II' : 'III';
}

type VerifiedAnointNode = { passiveId: string; recipe?: [string, string, string] };

const VERIFIED_ANOINT_NODES = anointSource.nodes as unknown as Record<string, VerifiedAnointNode>;

export const ANOINT_SOURCE = {
  url: anointSource.source,
  commit: anointSource.commit,
  gameVersion: anointSource.gameVersion,
  recipeCount: anointSource.recipeCount,
} as const;

const EMOTION_NAMES_KO: Record<string, string> = {
  Ire: '분노',
  Guilt: '죄책감',
  Greed: '탐욕',
  Paranoia: '편집증',
  Envy: '질투',
  Disgust: '혐오',
  Despair: '절망',
  Fear: '공포',
  Suffering: '고통',
  Isolation: '고립',
  Contempt: '경멸',
  Ferocity: '흉포함',
  Melancholy: '우울',
};

/** Returns the exact ordered GGG ingredient IDs, or null when this pinned source has no recipe. */
export function getAnointRecipeForNode(node: Pob2TreeNode | string | number, tree?: Pob2TreeData): [string, string, string] | null {
  const numericId = typeof node === 'object' ? node.id : String(node);
  if (tree && tree.version !== '0_5') {
    const current = tree.nodes[numericId];
    if (current?.kind !== 'notable' || current.asc || !current.recipe) return null;
    return [...current.recipe];
  }
  const recipe = VERIFIED_ANOINT_NODES[numericId]?.recipe;
  return recipe ? [...recipe] : null;
}

/** Maps the numeric tree key used by this app to GGG's stable PassiveSkills string ID. */
export function getOfficialPassiveIdForNode(node: Pob2TreeNode | string | number): string | null {
  const numericId = typeof node === 'object' ? node.id : String(node);
  return VERIFIED_ANOINT_NODES[numericId]?.passiveId ?? null;
}

export function formatAnointIngredientKo(ingredientId: string): string {
  const match = /^(Diluted|Potent|Concentrated)?Liquid(.+)$/.exec(ingredientId);
  if (!match) return ingredientId;
  const grade = match[1] === 'Diluted' ? '희석된' : match[1] === 'Potent' ? '강력한' : match[1] === 'Concentrated' ? '농축된' : '증류된';
  return `${grade} ${EMOTION_NAMES_KO[match[2]] ?? match[2]} (${ingredientId})`;
}

export function normalizeWeaponSetNodes(ws?: Pob2WeaponSetNodes): Pob2WeaponSetNodes {
  return {
    // Structural normalization must not silently truncate converted-point builds or hide
    // ownership conflicts. Game rules are checked by validatePassiveAllocations instead.
    set1: ws?.set1 ? [...new Set(ws.set1)] : [],
    set2: ws?.set2 ? [...new Set(ws.set2)] : [],
    ...(ws?.set3 ? { set3: [...new Set(ws.set3)] } : {}),
  };
}

export function passiveNodeOwner(
  state: Pick<Pob2BuildState, 'allocatedNodeIds' | 'weaponSetNodes'>,
  nodeId: string,
): PassiveNodeOwner {
  const shared = state.allocatedNodeIds.includes(nodeId);
  const ws = normalizeWeaponSetNodes(state.weaponSetNodes);
  const set1 = ws.set1.includes(nodeId);
  const set2 = ws.set2.includes(nodeId);
  const set3 = (ws.set3 ?? []).includes(nodeId);
  const count = Number(shared) + Number(set1) + Number(set2) + Number(set3);
  if (count > 1) return 'conflict';
  if (shared) return 'shared';
  if (set1) return 'set1';
  if (set2) return 'set2';
  if (set3) return 'set3';
  return 'unallocated';
}

export function effectivePassiveNodeIds(
  state: Pick<Pob2BuildState, 'allocatedNodeIds' | 'weaponSetNodes'>,
  setNum: 1 | 2 | 3,
): Set<string> {
  const ws = normalizeWeaponSetNodes(state.weaponSetNodes);
  const owned = setNum === 1 ? ws.set1 : setNum === 2 ? ws.set2 : ws.set3 ?? [];
  return new Set([...state.allocatedNodeIds, ...owned]);
}

export interface PassiveSetContext {
  setNum: 1 | 2 | 3;
  scope: WeaponSetScope;
  available: boolean;
  effectiveNodeIds: Set<string>;
  freeMasteryNodeId: string | null;
}

/** Shared selector context for the editor, runtime and import validation. */
export function passiveSetContext(
  tree: Pob2TreeData,
  state: Pick<Pob2BuildState, 'allocatedNodeIds' | 'weaponSetNodes'>,
  setNum: 1 | 2 | 3,
): PassiveSetContext {
  const scope = setNum === 1 ? 'set1' : setNum === 2 ? 'set2' : 'set3';
  const ws = normalizeWeaponSetNodes(state.weaponSetNodes);
  const owned = scope === 'set1' ? ws.set1 : scope === 'set2' ? ws.set2 : ws.set3 ?? [];
  return {
    setNum,
    scope,
    available: setNum !== 3 || state.allocatedNodeIds.includes(MANIFOLD_MASTER_NODE_ID),
    effectiveNodeIds: new Set([...state.allocatedNodeIds, ...owned]),
    freeMasteryNodeId: owned.find((id) => isWeaponMastery(tree.nodes[id])) ?? null,
  };
}

function isPaidOrdinaryNode(tree: Pob2TreeData, nodeId: string): boolean {
  const node = tree.nodes[nodeId];
  return Boolean(node && !node.asc && !node.isFreeAllocate && node.kind !== 'start' && node.kind !== 'ascStart');
}

function isWeaponMastery(node: Pob2TreeNode | undefined): boolean {
  return node?.asc === 'Master at Arms' && node.isFreeAllocate === true;
}

function isSharedOnlyNode(node: Pob2TreeNode | undefined): boolean {
  if (isWeaponMastery(node)) return false;
  return Boolean(
    !node ||
    node.asc ||
    node.kind === 'start' ||
    node.kind === 'ascStart' ||
    node.kind === 'jewel' ||
    node.kind === 'keystone' ||
    node.containJewelSocket,
  );
}

function weaponSetCap(
  state: Pick<Pob2BuildState, 'allocatedNodeIds' | 'weaponSetNodes'> & Partial<Pick<Pob2BuildState, 'passivePointBudget'>>,
  key: 'set1' | 'set2' | 'set3',
  budget?: PassiveAllocationBudget,
): number {
  const explicit = budget?.weaponSetPoints?.[key];
  const earnedQuestPoints = state.passivePointBudget?.questPassivePoints ?? WEAPON_SET_PASSIVE_CAP;
  // Weapon Master adds up to 100 converted points to the independently earned quest pool.
  const cap = earnedQuestPoints
    + (state.allocatedNodeIds.includes(WEAPON_MASTER_NODE_ID) ? 100 : 0)
    + (state.allocatedNodeIds.includes(MANIFOLD_MASTER_NODE_ID) ? MANIFOLD_MASTER_CONVERTED_POINTS : 0);
  return explicit === undefined ? cap : Math.min(cap, Math.max(0, Math.floor(explicit)));
}

export function calculatePassivePointUsage(
  tree: Pob2TreeData,
  state: Pick<Pob2BuildState, 'allocatedNodeIds' | 'weaponSetNodes'> & Partial<Pick<Pob2BuildState, 'level' | 'passivePointBudget' | 'ascendancyPointBudget'>>,
  budget?: PassiveAllocationBudget,
): PassivePointUsage {
  const ws = normalizeWeaponSetNodes(state.weaponSetNodes);
  const shared = state.allocatedNodeIds.filter((id) => isPaidOrdinaryNode(tree, id)).length;
  const set1 = ws.set1.filter((id) => isPaidOrdinaryNode(tree, id)).length;
  const set2 = ws.set2.filter((id) => isPaidOrdinaryNode(tree, id)).length;
  const set3 = (ws.set3 ?? []).filter((id) => isPaidOrdinaryNode(tree, id)).length;
  const persistedBudget = state.passivePointBudget;
  const derivedOrdinaryBudget = persistedBudget
    ? persistedBudget.ordinaryPoints ?? Math.max(0, Math.floor((state.level ?? 1) - 1)) + persistedBudget.questPassivePoints
    : null;
  return {
    shared,
    set1,
    set2,
    set3,
    ordinarySpent: shared + Math.max(set1, set2, set3),
    ascendancySpent: state.allocatedNodeIds.filter(id => {
      const node = tree.nodes[id];
      return node?.asc && node.kind !== 'ascStart' && !node.isFreeAllocate && !node.isMultipleChoiceOption && !node.isOnlyImage;
    }).length,
    ascendancyCap: state.ascendancyPointBudget ?? 8,
    ordinaryBudget: budget?.ordinaryPoints === undefined
      ? derivedOrdinaryBudget
      : Math.min(derivedOrdinaryBudget ?? Infinity, Math.max(0, Math.floor(budget.ordinaryPoints))),
    set1Cap: weaponSetCap(state, 'set1', budget),
    set2Cap: weaponSetCap(state, 'set2', budget),
    set3Cap: weaponSetCap(state, 'set3', budget),
  };
}

function classRoots(tree: Pob2TreeData, state: Pick<Pob2BuildState, 'classId' | 'ascendancyId'>): string[] {
  const cls = tree.classes.find((candidate) => candidate.id === state.classId) ?? tree.classes[0];
  if (!cls) return [];
  const asc = cls.ascendancies.find((candidate) => candidate.id === state.ascendancyId);
  return [cls.startNodeId, asc?.startNodeId].filter((id): id is string => Boolean(id));
}

function reachableWithin(tree: Pob2TreeData, allowed: Set<string>, roots: readonly string[]): Set<string> {
  const reached = new Set<string>();
  const queue: string[] = [];
  for (const root of roots) {
    // Class/ascendancy roots are free anchors and some imported formats omit them.
    // Traverse outward from the virtual root without forcing it into stored paid nodes.
    if (tree.nodes[root] && !reached.has(root)) {
      reached.add(root);
      queue.push(root);
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const node = tree.nodes[queue[head]];
    if (!node) continue;
    for (const adjacent of node.adj) {
      if (allowed.has(adjacent) && !reached.has(adjacent)) {
        reached.add(adjacent);
        queue.push(adjacent);
      }
    }
  }
  return reached;
}

export function validatePassiveAllocations(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  budget?: PassiveAllocationBudget,
): PassiveAllocationIssue[] {
  const issues: PassiveAllocationIssue[] = [];
  const ws = normalizeWeaponSetNodes(state.weaponSetNodes);
  const shared = new Set(state.allocatedNodeIds);
  const set1 = new Set(ws.set1);
  const set2 = new Set(ws.set2);
  const set3 = new Set(ws.set3 ?? []);
  const allIds = new Set([...shared, ...set1, ...set2, ...set3]);
  for (const id of allIds) {
    const ownerCount = Number(shared.has(id)) + Number(set1.has(id)) + Number(set2.has(id)) + Number(set3.has(id));
    if (ownerCount > 1) issues.push({ code: 'duplicate_owner', nodeId: id, messageKo: `노드 ${id}에 소속이 둘 이상 지정되었습니다.` });
    if (!tree.nodes[id]) issues.push({ code: 'unknown_node', nodeId: id, messageKo: `트리에 없는 노드 ${id}가 배정되어 있습니다.` });
    else if (!isPassiveNodeAvailableForVariants(tree, state, id)) {
      issues.push({ code: 'exclusive_choice', nodeId: id, messageKo: `노드 ${id}는 현재 선택한 스타일의 패시브가 아닙니다.` });
    }
  }
  for (const id of shared) {
    if (isWeaponMastery(tree.nodes[id])) {
      issues.push({ code: 'forbidden_set_node', nodeId: id, scope: 'shared', messageKo: `무료 Weapon Mastery ${id}는 무기 세트 I·II·III 중 하나에 배정해야 합니다.` });
    }
  }
  for (const [scope, ids] of [['set1', set1], ['set2', set2], ['set3', set3]] as const) {
    for (const id of ids) {
      if (isSharedOnlyNode(tree.nodes[id])) {
        issues.push({ code: 'forbidden_set_node', nodeId: id, scope, messageKo: `노드 ${id}는 ${setLabel(scope)} 전용으로 배정할 수 없습니다.` });
      }
    }
    const freeMasteries = [...ids].filter((id) => isWeaponMastery(tree.nodes[id]));
    if (freeMasteries.length > 1) {
      issues.push({ code: 'free_mastery_limit', scope, messageKo: `무기 세트 ${setLabel(scope)}에는 무료 Weapon Mastery를 1개만 선택할 수 있습니다.` });
    }
  }
  const manifoldAllocated = shared.has(MANIFOLD_MASTER_NODE_ID);
  if (set3.size > 0 && !manifoldAllocated) {
    issues.push({ code: 'set3_locked', scope: 'set3', nodeId: MANIFOLD_MASTER_NODE_ID, messageKo: '무기 세트 III는 Manifold Master를 배정해야 사용할 수 있습니다.' });
  }
  if (!manifoldAllocated && [...set1, ...set2, ...set3].some((id) => isWeaponMastery(tree.nodes[id]))) {
    issues.push({ code: 'free_mastery_locked', nodeId: MANIFOLD_MASTER_NODE_ID, messageKo: '무료 Weapon Mastery는 Manifold Master를 배정해야 선택할 수 있습니다.' });
  }
  const roots = classRoots(tree, state);
  const reachedShared = reachableWithin(tree, shared, roots);
  for (const id of shared) {
    if (tree.nodes[id] && !reachedShared.has(id)) issues.push({ code: 'disconnected', nodeId: id, scope: 'shared', messageKo: `공용 노드 ${id}가 시작점과 연결되지 않았습니다.` });
  }
  for (const [scope, own] of [['set1', set1], ['set2', set2], ['set3', set3]] as const) {
    const reached = reachableWithin(tree, new Set([...reachedShared, ...own]), roots);
    for (const id of own) {
      if (tree.nodes[id] && !reached.has(id)) issues.push({ code: 'disconnected', nodeId: id, scope, messageKo: `${setLabel(scope)} 노드 ${id}가 공용 경로와 연결되지 않았습니다.` });
    }
  }
  for (const chooser of Object.values(tree.nodes)) {
    if (!chooser.isMultipleChoice) continue;
    const options = chooser.adj.filter((id) => tree.nodes[id]?.isMultipleChoiceOption);
    if (options.length < 2) continue;
    for (const [scope, effective] of [
      ['set1', new Set([...shared, ...set1])],
      ['set2', new Set([...shared, ...set2])],
      ['set3', new Set([...shared, ...set3])],
    ] as const) {
      const selected = options.filter((id) => effective.has(id));
      if (selected.length > 1) {
        issues.push({ code: 'exclusive_choice', nodeId: chooser.id, scope, messageKo: `선택 노드 ${selected.join(', ')}는 동시에 배정할 수 없습니다.` });
      }
    }
  }
  const usage = calculatePassivePointUsage(tree, state, budget);
  if (usage.ascendancySpent > usage.ascendancyCap) {
    issues.push({ code: 'ascendancy_budget', messageKo: `전직 포인트 상한(${usage.ascendancyCap}P)을 초과합니다.` });
  }
  if (usage.set1 > usage.set1Cap) issues.push({ code: 'set_cap', scope: 'set1', messageKo: `무기 세트 I 포인트 상한(${usage.set1Cap}P)을 초과합니다.` });
  if (usage.set2 > usage.set2Cap) issues.push({ code: 'set_cap', scope: 'set2', messageKo: `무기 세트 II 포인트 상한(${usage.set2Cap}P)을 초과합니다.` });
  if (usage.set3 > usage.set3Cap) issues.push({ code: 'set_cap', scope: 'set3', messageKo: `무기 세트 III 포인트 상한(${usage.set3Cap}P)을 초과합니다.` });
  if (usage.ordinaryBudget !== null && usage.ordinarySpent > usage.ordinaryBudget) {
    issues.push({ code: 'ordinary_budget', messageKo: `일반 패시브 예산(${usage.ordinaryBudget}P)을 ${usage.ordinarySpent - usage.ordinaryBudget}P 초과합니다.` });
  }
  return issues;
}

interface SearchStep {
  id: string;
  cost: number;
  hops: number;
}

const sortedAdjacencyCache = new WeakMap<Pob2TreeData, Map<string, readonly string[]>>();
function sortedAdjacentIds(tree: Pob2TreeData, nodeId: string): readonly string[] {
  let cache = sortedAdjacencyCache.get(tree);
  if (!cache) {
    cache = new Map();
    sortedAdjacencyCache.set(tree, cache);
  }
  const known = cache.get(nodeId);
  if (known) return known;
  const sorted = [...(tree.nodes[nodeId]?.adj ?? [])].sort((a, b) => {
    const numeric = Number(a) - Number(b);
    return Number.isFinite(numeric) && numeric !== 0 ? numeric : a < b ? -1 : a > b ? 1 : 0;
  });
  cache.set(nodeId, sorted);
  return sorted;
}

function compareSearchSteps(a: SearchStep, b: SearchStep): number {
  if (a.cost !== b.cost) return a.cost - b.cost;
  if (a.hops !== b.hops) return a.hops - b.hops;
  const numeric = Number(a.id) - Number(b.id);
  return Number.isFinite(numeric) && numeric !== 0 ? numeric : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function heapPush(heap: SearchStep[], value: SearchStep): void {
  let index = heap.length;
  heap.push(value);
  while (index > 0) {
    const parent = (index - 1) >> 1;
    if (compareSearchSteps(heap[parent], value) <= 0) break;
    heap[index] = heap[parent];
    index = parent;
  }
  heap[index] = value;
}

function heapPop(heap: SearchStep[]): SearchStep | undefined {
  const first = heap[0];
  const last = heap.pop();
  if (!first || !last || heap.length === 0) return first;
  let index = 0;
  while (true) {
    const left = index * 2 + 1;
    if (left >= heap.length) break;
    const right = left + 1;
    const child = right < heap.length && compareSearchSteps(heap[right], heap[left]) < 0 ? right : left;
    if (compareSearchSteps(last, heap[child]) <= 0) break;
    heap[index] = heap[child];
    index = child;
  }
  heap[index] = last;
  return first;
}

function findPlannedPath(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  scope: PassiveAllocationScope,
  targetNodeId: string,
  blockedNodeIds: ReadonlySet<string> = new Set(),
): string[] {
  const target = tree.nodes[targetNodeId];
  if (!target || target.isOnlyImage) return [];
  const ws = normalizeWeaponSetNodes(state.weaponSetNodes);
  const shared = new Set(state.allocatedNodeIds);
  const ownedByScope: Record<WeaponSetScope, string[]> = { set1: ws.set1, set2: ws.set2, set3: ws.set3 ?? [] };
  const same = new Set(scope === 'shared' ? [] : ownedByScope[scope]);
  const other = new Set(scope === 'shared' ? [] : WEAPON_SET_SCOPES.flatMap((key) => key === scope ? [] : ownedByScope[key]));
  const roots = classRoots(tree, state).filter((id) => Boolean(tree.nodes[id]) && Boolean(tree.nodes[id].asc) === Boolean(target.asc));
  if (roots.length === 0) return [];

  const distance = new Map<string, SearchStep>();
  const parent = new Map<string, string | null>();
  const open: SearchStep[] = [];
  const add = (id: string, cost: number, hops: number, from: string | null) => {
    const old = distance.get(id);
    if (old && (old.cost < cost || (old.cost === cost && old.hops <= hops))) return;
    const step = { id, cost, hops };
    distance.set(id, step);
    parent.set(id, from);
    heapPush(open, step);
  };
  for (const root of roots) add(root, 0, 0, null);

  while (open.length > 0) {
    const current = heapPop(open)!;
    if (distance.get(current.id) !== current) continue;
    if (current.id === targetNodeId) break;
    const currentNode = tree.nodes[current.id];
    if (!currentNode) continue;
    for (const adjacent of sortedAdjacentIds(tree, current.id)) {
      if (blockedNodeIds.has(adjacent) && adjacent !== targetNodeId) continue;
      const nextNode = tree.nodes[adjacent];
      if (!nextNode || nextNode.isOnlyImage || Boolean(nextNode.asc) !== Boolean(target.asc) || (target.asc && nextNode.asc !== target.asc)) continue;
      if (!isPassiveNodeAvailableForVariants(tree, state, adjacent)) continue;
      if (!target.asc && nextNode.kind === 'start' && !roots.includes(adjacent)) continue;
      if (scope !== 'shared') {
        if (other.has(adjacent)) continue;
        if (!shared.has(adjacent) && !same.has(adjacent) && isSharedOnlyNode(nextNode)) continue;
      }
      const newlyPaid = shared.has(adjacent) || same.has(adjacent) || (scope === 'shared' && other.has(adjacent)) ? 0 : 1;
      add(adjacent, current.cost + newlyPaid, current.hops + 1, current.id);
    }
  }
  if (!distance.has(targetNodeId)) return [];
  const path: string[] = [];
  for (let id: string | null = targetNodeId; id !== null; id = parent.get(id) ?? null) path.push(id);
  return path.reverse();
}

function failedPlan(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  scope: PassiveAllocationScope,
  targetNodeId: string,
  budget: PassiveAllocationBudget | undefined,
  errorKo: string,
): PassiveAllocationPlan {
  const next = normalizeWeaponSetNodes(state.weaponSetNodes);
  const usage = calculatePassivePointUsage(tree, state, budget);
  return {
    ok: false, scope, targetNodeId, path: [], added: [], sharedAdded: [], setAdded: [], promotions: [], removed: [],
    nextState: state, next, usageBefore: usage, usageAfter: usage, errorKo,
  };
}

export function planPassiveAllocation(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  request: { scope: PassiveAllocationScope; targetNodeId: string; budget?: PassiveAllocationBudget; allowSharedPromotion?: boolean },
): PassiveAllocationPlan {
  if (!isSupportedPassiveScope(request.scope)) {
    return failedPlan(tree, state, 'shared', request.targetNodeId, request.budget, `지원하지 않는 패시브 소속입니다: ${String(request.scope)}`);
  }
  const { targetNodeId, budget } = request;
  let { scope } = request;
  const node = tree.nodes[targetNodeId];
  if (!node) return failedPlan(tree, state, scope, targetNodeId, budget, '존재하지 않는 노드입니다.');
  if (node.isOnlyImage) return failedPlan(tree, state, scope, targetNodeId, budget, '표시 전용 노드는 배정하거나 경로로 사용할 수 없습니다.');
  if (!isPassiveNodeAvailableForVariants(tree, state, targetNodeId)) {
    return failedPlan(tree, state, scope, targetNodeId, budget, '현재 선택한 스타일의 패시브만 배정할 수 있습니다.');
  }
  const conflict = validatePassiveAllocations(tree, state).find((issue) => issue.code === 'duplicate_owner');
  if (conflict) return failedPlan(tree, state, scope, targetNodeId, budget, conflict.messageKo);
  const owner = passiveNodeOwner(state, targetNodeId);
  if (owner === scope) return failedPlan(tree, state, scope, targetNodeId, budget, '이미 해당 소속으로 배정된 노드입니다.');
  if (scope === 'set3' && !state.allocatedNodeIds.includes(MANIFOLD_MASTER_NODE_ID)) {
    return failedPlan(tree, state, scope, targetNodeId, budget, '무기 세트 III는 Manifold Master를 먼저 배정해야 합니다.');
  }
  if (isWeaponMastery(node)) {
    if (!state.allocatedNodeIds.includes(MANIFOLD_MASTER_NODE_ID)) {
      return failedPlan(tree, state, scope, targetNodeId, budget, '무료 Weapon Mastery는 Manifold Master를 먼저 배정해야 합니다.');
    }
    if (scope === 'shared') {
      return failedPlan(tree, state, scope, targetNodeId, budget, '무료 Weapon Mastery는 무기 세트 I·II·III 중 하나에 배정해야 합니다.');
    }
    const context = passiveSetContext(tree, state, scope === 'set1' ? 1 : scope === 'set2' ? 2 : 3);
    if (context.freeMasteryNodeId && context.freeMasteryNodeId !== targetNodeId) {
      return failedPlan(tree, state, scope, targetNodeId, budget, `무기 세트 ${setLabel(scope)}에는 무료 Weapon Mastery를 1개만 선택할 수 있습니다.`);
    }
    if (owner !== 'unallocated' && owner !== scope) {
      return failedPlan(tree, state, scope, targetNodeId, budget, '같은 무료 Weapon Mastery를 여러 무기 세트에 중복 배정할 수 없습니다.');
    }
  }
  if (scope !== 'shared' && isSharedOnlyNode(node)) {
    return failedPlan(tree, state, scope, targetNodeId, budget, '키스톤·전직·시작점·주얼 소켓은 공용으로만 배정할 수 있습니다.');
  }
  // Opposite-set allocation is represented as an explicit promotion, never duplication.
  if (scope !== 'shared' && owner !== 'unallocated' && owner !== 'shared' && owner !== scope && !isWeaponMastery(node)) {
    if (!request.allowSharedPromotion) {
      return failedPlan(tree, state, scope, targetNodeId, budget, '다른 무기 세트가 점유한 노드입니다. 공용 승격을 명시해 주세요.');
    }
    scope = 'shared';
  }

  const path = findPlannedPath(tree, state, scope, targetNodeId);
  if (path.length === 0) return failedPlan(tree, state, request.scope, targetNodeId, budget, '현재 배정된 트리에서 합법적인 경로를 찾을 수 없습니다.');
  const ws = normalizeWeaponSetNodes(state.weaponSetNodes);
  const nextShared = new Set(state.allocatedNodeIds);
  const nextSet1 = new Set(ws.set1);
  const nextSet2 = new Set(ws.set2);
  const nextSet3 = new Set(ws.set3 ?? []);
  const sharedAdded: string[] = [];
  const setAdded: string[] = [];
  const promotions: PassiveAllocationPlan['promotions'] = [];
  for (const id of path) {
    if (scope === 'shared') {
      if (nextSet1.delete(id)) promotions.push({ nodeId: id, from: 'set1', to: 'shared' });
      if (nextSet2.delete(id)) promotions.push({ nodeId: id, from: 'set2', to: 'shared' });
      if (nextSet3.delete(id)) promotions.push({ nodeId: id, from: 'set3', to: 'shared' });
      if (!nextShared.has(id)) {
        nextShared.add(id);
        sharedAdded.push(id);
      }
    } else if (!nextShared.has(id)) {
      const targetSet = scope === 'set1' ? nextSet1 : scope === 'set2' ? nextSet2 : nextSet3;
      if (!targetSet.has(id)) {
        targetSet.add(id);
        setAdded.push(id);
      }
    }
  }
  const next: Pob2WeaponSetNodes = { ...ws, set1: [...nextSet1], set2: [...nextSet2], ...(ws.set3 || nextSet3.size > 0 ? { set3: [...nextSet3] } : {}) };
  const nextState: Pob2BuildState = { ...state, allocatedNodeIds: [...nextShared], weaponSetNodes: next };
  const blocking = validatePassiveAllocations(tree, nextState, budget).find((issue) =>
    issue.code !== 'unknown_node',
  );
  if (blocking) return failedPlan(tree, state, request.scope, targetNodeId, budget, blocking.messageKo);
  const usageBefore = calculatePassivePointUsage(tree, state, budget);
  const usageAfter = calculatePassivePointUsage(tree, nextState, budget);
  return {
    ok: true, scope: request.scope, targetNodeId, path, added: [...sharedAdded, ...setAdded], sharedAdded, setAdded,
    promotions, removed: [], nextState, next, usageBefore, usageAfter,
  };
}

export function planPassiveUnallocation(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  request: { scope: PassiveAllocationScope; targetNodeId: string; budget?: PassiveAllocationBudget },
): PassiveAllocationPlan {
  if (!isSupportedPassiveScope(request.scope)) {
    return failedPlan(tree, state, 'shared', request.targetNodeId, request.budget, `지원하지 않는 패시브 소속입니다: ${String(request.scope)}`);
  }
  const { scope, targetNodeId, budget } = request;
  const unsupported = validatePassiveAllocations(tree, state).find((issue) => issue.code === 'unknown_node');
  if (unsupported) {
    return failedPlan(tree, state, scope, targetNodeId, budget, `${unsupported.messageKo} 원본을 보존하기 위해 패시브 변경을 중단했습니다.`);
  }
  if (passiveNodeOwner(state, targetNodeId) !== scope) {
    return failedPlan(tree, state, scope, targetNodeId, budget, '해당 소속에 배정되지 않은 노드입니다.');
  }
  if (classRoots(tree, state).includes(targetNodeId)) {
    return failedPlan(tree, state, scope, targetNodeId, budget, '시작점은 해제할 수 없습니다.');
  }
  const ws = normalizeWeaponSetNodes(state.weaponSetNodes);
  const nextShared = new Set(state.allocatedNodeIds);
  const nextSet1 = new Set(ws.set1);
  const nextSet2 = new Set(ws.set2);
  const nextSet3 = new Set(ws.set3 ?? []);
  (scope === 'shared' ? nextShared : scope === 'set1' ? nextSet1 : scope === 'set2' ? nextSet2 : nextSet3).delete(targetNodeId);
  const roots = classRoots(tree, state);
  const reachedShared = reachableWithin(tree, nextShared, roots);
  const keepSet1 = reachableWithin(tree, new Set([...reachedShared, ...nextSet1]), roots);
  const keepSet2 = reachableWithin(tree, new Set([...reachedShared, ...nextSet2]), roots);
  const keepSet3 = reachableWithin(tree, new Set([...reachedShared, ...nextSet3]), roots);
  const removed: PassiveAllocationPlan['removed'] = [{ nodeId: targetNodeId, from: scope }];
  for (const id of nextShared) if (!reachedShared.has(id)) { nextShared.delete(id); if (id !== targetNodeId) removed.push({ nodeId: id, from: 'shared' }); }
  for (const id of nextSet1) if (!keepSet1.has(id)) { nextSet1.delete(id); if (id !== targetNodeId) removed.push({ nodeId: id, from: 'set1' }); }
  for (const id of nextSet2) if (!keepSet2.has(id)) { nextSet2.delete(id); if (id !== targetNodeId) removed.push({ nodeId: id, from: 'set2' }); }
  for (const id of nextSet3) if (!keepSet3.has(id)) { nextSet3.delete(id); if (id !== targetNodeId) removed.push({ nodeId: id, from: 'set3' }); }
  if (!nextShared.has(MANIFOLD_MASTER_NODE_ID)) {
    for (const id of nextSet3) {
      nextSet3.delete(id);
      if (id !== targetNodeId) removed.push({ nodeId: id, from: 'set3' });
    }
  }
  const removedIds = new Set(removed.map((entry) => entry.nodeId));
  const socketedJewels = { ...state.socketedJewels };
  const jewelItems = state.jewelItems ? { ...state.jewelItems } : undefined;
  const timelessOverrides = state.timelessOverrides ? { ...state.timelessOverrides } : undefined;
  const attributeNodeChoices = { ...state.attributeNodeChoices };
  const variantOverrides = { ...state.variantOverrides };
  for (const id of removedIds) {
    delete socketedJewels[id];
    if (jewelItems) delete jewelItems[id];
    if (timelessOverrides) delete timelessOverrides[id];
    delete attributeNodeChoices[id];
    delete variantOverrides[id];
  }
  const next: Pob2WeaponSetNodes = { ...ws, set1: [...nextSet1], set2: [...nextSet2], ...(ws.set3 ? { set3: [...nextSet3] } : {}) };
  const nextState: Pob2BuildState = {
    ...state,
    allocatedNodeIds: [...nextShared],
    weaponSetNodes: next,
    socketedJewels,
    ...(jewelItems ? { jewelItems: Object.keys(jewelItems).length > 0 ? jewelItems : undefined } : {}),
    ...(timelessOverrides
      ? { timelessOverrides: Object.keys(timelessOverrides).length > 0 ? timelessOverrides : undefined }
      : {}),
    attributeNodeChoices,
    variantOverrides,
  };
  const usageBefore = calculatePassivePointUsage(tree, state, budget);
  const usageAfter = calculatePassivePointUsage(tree, nextState, budget);
  return {
    ok: true, scope, targetNodeId, path: [], added: [], sharedAdded: [], setAdded: [], promotions: [], removed,
    nextState, next, usageBefore, usageAfter,
  };
}

export function planPassiveRespec(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  request: {
    operations: ReadonlyArray<{ kind: 'allocate' | 'unallocate'; scope: PassiveAllocationScope; targetNodeId: string }>;
    budget?: PassiveAllocationBudget;
  },
): PassiveAllocationPlan {
  if (request.operations.length === 0) return failedPlan(tree, state, 'shared', '', request.budget, '적용할 패시브 변경이 없습니다.');
  const invalidScope = request.operations.find((operation) => !isSupportedPassiveScope(operation.scope));
  if (invalidScope) {
    return failedPlan(tree, state, 'shared', invalidScope.targetNodeId, request.budget, `지원하지 않는 패시브 소속입니다: ${String(invalidScope.scope)}`);
  }
  const unsupported = validatePassiveAllocations(tree, state).find((issue) => issue.code === 'unknown_node');
  if (unsupported) {
    return failedPlan(tree, state, request.operations[0].scope, request.operations[0].targetNodeId, request.budget, `${unsupported.messageKo} 원본을 보존하기 위해 원자적 리스펙을 중단했습니다.`);
  }

  const originalWs = normalizeWeaponSetNodes(state.weaponSetNodes);
  const nextShared = new Set(state.allocatedNodeIds);
  const nextSet1 = new Set(originalWs.set1);
  const nextSet2 = new Set(originalWs.set2);
  const nextSet3 = new Set(originalWs.set3 ?? []);
  const roots = classRoots(tree, state);
  const allocations = request.operations.filter((operation) => operation.kind === 'allocate');
  const explicitAdds = new Set(allocations.map((operation) => operation.targetNodeId));
  const blockedRemovals = new Set(
    request.operations
      .filter((operation) => operation.kind === 'unallocate' && !explicitAdds.has(operation.targetNodeId))
      .map((operation) => operation.targetNodeId),
  );

  // Stage exact removals without pruning. Connectivity is evaluated once after all additions,
  // so remove [a,b] and bridge replacement transactions are order-independent.
  for (const operation of request.operations) {
    if (operation.kind !== 'unallocate') continue;
    if (roots.includes(operation.targetNodeId)) {
      return failedPlan(tree, state, operation.scope, operation.targetNodeId, request.budget, '시작점은 해제할 수 없습니다.');
    }
    const ownerSet = operation.scope === 'shared' ? nextShared : operation.scope === 'set1' ? nextSet1 : operation.scope === 'set2' ? nextSet2 : nextSet3;
    ownerSet.delete(operation.targetNodeId); // idempotent when an earlier requested removal already covered it
  }

  let working: Pob2BuildState = {
    ...state,
    allocatedNodeIds: [...nextShared],
    weaponSetNodes: { ...originalWs, set1: [...nextSet1], set2: [...nextSet2], ...(originalWs.set3 ? { set3: [...nextSet3] } : {}) },
  };
  const allPaths: string[] = [];
  const promotions: PassiveAllocationPlan['promotions'] = [];
  for (const operation of allocations) {
    const target = tree.nodes[operation.targetNodeId];
    if (!target || target.isOnlyImage) {
      return failedPlan(tree, state, operation.scope, operation.targetNodeId, request.budget, target ? '표시 전용 노드는 배정할 수 없습니다.' : '존재하지 않는 노드입니다.');
    }
    const owner = passiveNodeOwner(working, operation.targetNodeId);
    if (operation.scope !== 'shared' && owner !== 'unallocated' && owner !== 'shared' && owner !== operation.scope) {
      return failedPlan(tree, state, operation.scope, operation.targetNodeId, request.budget, '다른 무기 세트가 점유한 노드는 별도의 공용 승격 작업이 필요합니다.');
    }
    if (operation.scope !== 'shared' && isSharedOnlyNode(target)) {
      return failedPlan(tree, state, operation.scope, operation.targetNodeId, request.budget, '키스톤·전직·시작점·주얼 소켓은 공용으로만 배정할 수 있습니다.');
    }
    const path = findPlannedPath(tree, working, operation.scope, operation.targetNodeId, blockedRemovals);
    if (path.length === 0) {
      return failedPlan(tree, state, operation.scope, operation.targetNodeId, request.budget, `노드 ${operation.targetNodeId}까지 최종 상태에서 연결할 수 없습니다.`);
    }
    allPaths.push(...path);
    const ws = normalizeWeaponSetNodes(working.weaponSetNodes);
    const shared = new Set(working.allocatedNodeIds);
    const set1 = new Set(ws.set1);
    const set2 = new Set(ws.set2);
    const set3 = new Set(ws.set3 ?? []);
    for (const id of path) {
      if (operation.scope === 'shared') {
        if (set1.delete(id)) promotions.push({ nodeId: id, from: 'set1', to: 'shared' });
        if (set2.delete(id)) promotions.push({ nodeId: id, from: 'set2', to: 'shared' });
        if (set3.delete(id)) promotions.push({ nodeId: id, from: 'set3', to: 'shared' });
        shared.add(id);
      } else if (!shared.has(id)) {
        (operation.scope === 'set1' ? set1 : operation.scope === 'set2' ? set2 : set3).add(id);
      }
    }
    working = { ...working, allocatedNodeIds: [...shared], weaponSetNodes: { ...ws, set1: [...set1], set2: [...set2], ...(ws.set3 || set3.size > 0 ? { set3: [...set3] } : {}) } };
  }

  // Validate and prune once against the final graph.
  const workingWs = normalizeWeaponSetNodes(working.weaponSetNodes);
  const finalShared = new Set(working.allocatedNodeIds);
  const finalSet1 = new Set(workingWs.set1);
  const finalSet2 = new Set(workingWs.set2);
  const finalSet3 = new Set(workingWs.set3 ?? []);
  const reachedShared = reachableWithin(tree, finalShared, roots);
  for (const id of finalShared) if (!reachedShared.has(id)) finalShared.delete(id);
  const reachedSet1 = reachableWithin(tree, new Set([...reachedShared, ...finalSet1]), roots);
  const reachedSet2 = reachableWithin(tree, new Set([...reachedShared, ...finalSet2]), roots);
  const reachedSet3 = reachableWithin(tree, new Set([...reachedShared, ...finalSet3]), roots);
  for (const id of finalSet1) if (!reachedSet1.has(id)) finalSet1.delete(id);
  for (const id of finalSet2) if (!reachedSet2.has(id)) finalSet2.delete(id);
  for (const id of finalSet3) if (!reachedSet3.has(id)) finalSet3.delete(id);
  if (!finalShared.has(MANIFOLD_MASTER_NODE_ID)) finalSet3.clear();

  const finalWs: Pob2WeaponSetNodes = { ...workingWs, set1: [...finalSet1], set2: [...finalSet2], ...(workingWs.set3 ? { set3: [...finalSet3] } : {}) };
  const finalState: Pob2BuildState = { ...working, allocatedNodeIds: [...finalShared], weaponSetNodes: finalWs };
  const blocking = validatePassiveAllocations(tree, finalState, request.budget).find((issue) => issue.code !== 'unknown_node');
  if (blocking) return failedPlan(tree, state, request.operations[0].scope, request.operations[0].targetNodeId, request.budget, blocking.messageKo);

  const originalOwners = new Map<string, PassiveNodeOwner>();
  for (const id of new Set([...state.allocatedNodeIds, ...originalWs.set1, ...originalWs.set2, ...(originalWs.set3 ?? [])])) originalOwners.set(id, passiveNodeOwner(state, id));
  const finalIds = new Set([...finalState.allocatedNodeIds, ...finalWs.set1, ...finalWs.set2, ...(finalWs.set3 ?? [])]);
  const removed: PassiveAllocationPlan['removed'] = [];
  for (const [id, owner] of originalOwners) {
    if (!finalIds.has(id) && owner !== 'unallocated' && owner !== 'conflict') removed.push({ nodeId: id, from: owner });
  }
  const originalIds = new Set(originalOwners.keys());
  const added = [...finalIds].filter((id) => !originalIds.has(id));
  const sharedAdded = added.filter((id) => finalShared.has(id));
  const setAdded = added.filter((id) => finalSet1.has(id) || finalSet2.has(id) || finalSet3.has(id));
  const removedIds = new Set(removed.map((entry) => entry.nodeId));
  const socketedJewels = { ...finalState.socketedJewels };
  const jewelItems = finalState.jewelItems ? { ...finalState.jewelItems } : undefined;
  const timelessOverrides = finalState.timelessOverrides ? { ...finalState.timelessOverrides } : undefined;
  const attributeNodeChoices = { ...finalState.attributeNodeChoices };
  const variantOverrides = { ...finalState.variantOverrides };
  for (const id of removedIds) {
    delete socketedJewels[id];
    if (jewelItems) delete jewelItems[id];
    if (timelessOverrides) delete timelessOverrides[id];
    delete attributeNodeChoices[id];
    delete variantOverrides[id];
  }
  const cleanedState = {
    ...finalState,
    socketedJewels,
    ...(jewelItems ? { jewelItems: Object.keys(jewelItems).length > 0 ? jewelItems : undefined } : {}),
    ...(timelessOverrides
      ? { timelessOverrides: Object.keys(timelessOverrides).length > 0 ? timelessOverrides : undefined }
      : {}),
    attributeNodeChoices,
    variantOverrides,
  };
  return {
    ok: true,
    scope: request.operations[request.operations.length - 1].scope,
    targetNodeId: request.operations[request.operations.length - 1].targetNodeId,
    path: [...new Set(allPaths)],
    added,
    sharedAdded,
    setAdded,
    promotions,
    removed,
    nextState: cleanedState,
    next: finalWs,
    usageBefore: calculatePassivePointUsage(tree, state, request.budget),
    usageAfter: calculatePassivePointUsage(tree, cleanedState, request.budget),
  };
}

export function allocateWeaponSetPassive(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  setNum: 1 | 2 | 3,
  targetNodeId: string,
): { next: Pob2WeaponSetNodes; added: string[]; errorKo?: string } {
  const current = normalizeWeaponSetNodes(state.weaponSetNodes);
  const usage = calculatePassivePointUsage(tree, state);
  const key = setNum === 1 ? 'set1' : setNum === 2 ? 'set2' : 'set3';
  const cap = setNum === 1 ? usage.set1Cap : setNum === 2 ? usage.set2Cap : usage.set3Cap;
  const currentIds = key === 'set3' ? current.set3 ?? [] : current[key];
  if (currentIds.length >= cap) {
    return { next: current, added: [], errorKo: `무기 세트 ${setNum === 1 ? 'I' : setNum === 2 ? 'II' : 'III'} 포인트 상한(${cap}P)을 초과합니다.` };
  }
  const plan = planPassiveAllocation(tree, state, { scope: setNum === 1 ? 'set1' : setNum === 2 ? 'set2' : 'set3', targetNodeId });
  if (plan.ok && plan.promotions.length > 0) {
    return {
      next: current,
      added: [],
      errorKo: '다른 무기 세트가 점유한 노드는 공용 승격이 필요합니다. 통합 배정 API를 사용해 주세요.',
    };
  }
  return { next: plan.next, added: plan.added, ...(plan.errorKo ? { errorKo: plan.errorKo } : {}) };
}

export function unallocateWeaponSetPassive(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  setNum: 1 | 2 | 3,
  targetNodeId: string,
): { next: Pob2WeaponSetNodes; removed: number } {
  const scope = setNum === 1 ? 'set1' : setNum === 2 ? 'set2' : 'set3';
  const plan = planPassiveUnallocation(tree, state, { scope, targetNodeId });
  return { next: plan.next, removed: plan.ok ? plan.removed.filter((entry) => entry.from === scope).length : 0 };
}
