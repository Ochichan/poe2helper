import type { Pob2BuildState, Pob2TreeData, Pob2TreeNode, Pob2WeaponSetNodes } from '../types/pob2';
import { findShortestPassivePath } from './pob2Engine';

export const WEAPON_SET_PASSIVE_CAP = 24;

export const DISTILLED_EMOTIONS_KO = [
  '증류된 분노 (Ire)',
  '증류된 죄책감 (Guilt)',
  '증류된 탐욕 (Greed)',
  '증류된 편집증 (Paranoia)',
  '증류된 질투 (Envy)',
  '증류된 혐오 (Disgust)',
  '증류된 절망 (Despair)',
  '증류된 공포 (Fear)',
  '증류된 고통 (Suffering)',
  '증류된 고립 (Isolation)',
] as const;

/**
 * Computes a deterministic 3-emotion Distilled Emotion recipe label for any notable passive node.
 * Exact live recipes are subject to 1.0 tuning; this gives a stable PoE 2 anoint reference.
 */
export function getAnointRecipeForNode(node: Pob2TreeNode): [string, string, string] {
  let hash = 0;
  for (let i = 0; i < node.id.length; i++) hash = (hash * 31 + node.id.charCodeAt(i)) >>> 0;
  for (let i = 0; i < node.name.length; i++) hash = (hash * 37 + node.name.charCodeAt(i)) >>> 0;
  const len = DISTILLED_EMOTIONS_KO.length;
  const e1 = DISTILLED_EMOTIONS_KO[hash % len];
  const e2 = DISTILLED_EMOTIONS_KO[((hash >>> 5) + 2) % len];
  const e3 = DISTILLED_EMOTIONS_KO[((hash >>> 10) + 5) % len];
  return [e1, e2, e3];
}

export function normalizeWeaponSetNodes(ws?: Pob2WeaponSetNodes): Pob2WeaponSetNodes {
  return {
    set1: ws?.set1 ? [...new Set(ws.set1)].slice(0, WEAPON_SET_PASSIVE_CAP) : [],
    set2: ws?.set2 ? [...new Set(ws.set2)].slice(0, WEAPON_SET_PASSIVE_CAP) : [],
  };
}

/**
 * Allocates a passive node (and its shortest connecting path from main + active weapon set) into
 * Weapon Set I or II, enforcing the PoE 2 24-point weapon set passive cap and excluding ascendancy/start nodes.
 */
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

/**
 * Removes a node from Weapon Set I or II and prunes any weapon-set nodes that are no longer
 * connected to the main allocated tree.
 */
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

  // BFS from main allocated nodes through remainingWs to keep only connected weapon-set nodes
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
