import type { Pob2BuildState, Pob2TreeData, Pob2TreeNode, Pob2WeaponSetNodes } from '../types/pob2';
import anointSource from '../data/poe2AnointSource.json';
import { findShortestPassivePath } from './pob2Engine';

export const WEAPON_SET_PASSIVE_CAP = 24;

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
export function getAnointRecipeForNode(node: Pob2TreeNode | string | number): [string, string, string] | null {
  const numericId = typeof node === 'object' ? node.id : String(node);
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
    set1: ws?.set1 ? [...new Set(ws.set1)].slice(0, WEAPON_SET_PASSIVE_CAP) : [],
    set2: ws?.set2 ? [...new Set(ws.set2)].slice(0, WEAPON_SET_PASSIVE_CAP) : [],
  };
}

export function allocateWeaponSetPassive(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  setNum: 1 | 2,
  targetNodeId: string,
): { next: Pob2WeaponSetNodes; added: string[]; errorKo?: string } {
  const node = tree.nodes[targetNodeId];
  const current = normalizeWeaponSetNodes(state.weaponSetNodes);
  if (!node) return { next: current, added: [], errorKo: '존재하지 않는 노드입니다.' };
  if (node.asc || node.kind === 'start' || node.kind === 'ascStart' || node.kind === 'jewel') {
    return { next: current, added: [], errorKo: '전직·시작점·주얼 소켓은 무기 세트 포인트로 배정할 수 없습니다.' };
  }

  const mainSet = new Set(state.allocatedNodeIds);
  if (mainSet.has(targetNodeId)) {
    return { next: current, added: [], errorKo: '이미 공용 트리에 배정된 노드입니다.' };
  }

  const setKey = setNum === 1 ? 'set1' : 'set2';
  const activeWs = current[setKey];
  if (activeWs.includes(targetNodeId)) return { next: current, added: [] };

  const cls = tree.classes.find((c) => c.id === state.classId) ?? tree.classes[0];
  if (!cls) return { next: current, added: [], errorKo: '클래스 정보를 찾을 수 없습니다.' };

  const baseAllocated = new Set([...state.allocatedNodeIds, ...activeWs]);
  const path = findShortestPassivePath(tree, baseAllocated, targetNodeId, cls.startNodeId, null);
  const newNodes = path.filter((id) => !baseAllocated.has(id));
  if (newNodes.length === 0) {
    return { next: current, added: [], errorKo: '현재 배정된 트리에서 이 노드로 연결할 수 없습니다.' };
  }
  if (newNodes.some((id) => tree.nodes[id]?.kind === 'jewel' || Boolean(tree.nodes[id]?.asc))) {
    return { next: current, added: [], errorKo: '경로에 주얼 소켓 또는 전직 노드가 포함되어 무기 세트 포인트로 찍을 수 없습니다.' };
  }
  if (activeWs.length + newNodes.length > WEAPON_SET_PASSIVE_CAP) {
    return {
      next: current,
      added: [],
      errorKo: `무기 세트 ${setNum === 1 ? 'I' : 'II'} 포인트 상한(${WEAPON_SET_PASSIVE_CAP}P)을 초과합니다. (현재 ${activeWs.length}P + ${newNodes.length}P)`,
    };
  }

  return {
    next: {
      ...current,
      [setKey]: [...activeWs, ...newNodes],
    },
    added: newNodes,
  };
}

export function unallocateWeaponSetPassive(
  tree: Pob2TreeData,
  state: Pob2BuildState,
  setNum: 1 | 2,
  targetNodeId: string,
): { next: Pob2WeaponSetNodes; removed: number } {
  const current = normalizeWeaponSetNodes(state.weaponSetNodes);
  const setKey = setNum === 1 ? 'set1' : 'set2';
  const activeWs = current[setKey];
  if (!activeWs.includes(targetNodeId)) return { next: current, removed: 0 };

  const remainingWs = new Set(activeWs.filter((id) => id !== targetNodeId));
  const mainSet = new Set(state.allocatedNodeIds);

  const reachable = new Set<string>();
  const queue: string[] = [];
  for (const mainId of mainSet) {
    const mNode = tree.nodes[mainId];
    if (!mNode) continue;
    for (const adj of mNode.adj) {
      if (remainingWs.has(adj) && !reachable.has(adj)) {
        reachable.add(adj);
        queue.push(adj);
      }
    }
  }
  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    const n = tree.nodes[curr];
    if (!n) continue;
    for (const adj of n.adj) {
      if (remainingWs.has(adj) && !reachable.has(adj)) {
        reachable.add(adj);
        queue.push(adj);
      }
    }
  }

  const kept = activeWs.filter((id) => reachable.has(id));
  return {
    next: {
      ...current,
      [setKey]: kept,
    },
    removed: activeWs.length - kept.length,
  };
}
