import legacyOverrides from '../data/legacyTreeClassOverrides.json';
import type { Pob2TreeData, Pob2TreeNode } from '../types/pob2';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';
import { isPassiveNodeAvailableForVariants } from './passiveVariantBranches';

export function passiveMatcher(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return () => false;
  if (q === 'ci') return (node: Pob2TreeNode) => node.name === 'Chaos Inoculation';
  if (/^#\d+$/.test(q)) return (node: Pob2TreeNode) => node.id === q.slice(1);
  const compact = q.replace(/\s+/g, '');
  return (node: Pob2TreeNode) =>
    node.id === q || node.officialPassiveId?.toLowerCase() === q ||
    node.name.toLowerCase().includes(q) ||
    (node.name === 'Pyromantic Pact' && compact === '화염술사의계약') ||
    localizePoe2NodeNameKo(node).toLowerCase().replace(/\s+/g, '').includes(compact) ||
    node.stats.some((s) => s.toLowerCase().includes(q) || localizePoe2StatKo(s).toLowerCase().includes(q));
}

const rank = (n: Pob2TreeNode) => n.kind === 'keystone' ? 0 : n.kind === 'notable' || n.kind === 'ascNotable' ? 1 : 2;

export function searchPassiveTree(
  tree: Pob2TreeData,
  query: string,
  focus: 'main' | 'ascendancy' | 'both',
  ascendancy: string | undefined,
  variantOverrides?: Record<string, string>,
) {
  const matches: Pob2TreeNode[] = [];
  const match = passiveMatcher(query);
  const otherAsc = new Set<string>();
  let otherTree: Pob2TreeNode | undefined;
  let hidden: Pob2TreeNode | undefined;
  for (const node of Object.values(tree.nodes)) {
    if (node.isOnlyImage || !match(node)) continue;
    if (node.asc && node.asc !== ascendancy) {
      otherAsc.add(node.asc);
    } else if (!isPassiveNodeAvailableForVariants(tree, { variantOverrides }, node.id)) {
      hidden ??= node;
    } else if (focus !== 'both' && Boolean(node.asc) !== (focus === 'ascendancy')) {
      otherTree ??= node;
    } else {
      matches.push(node);
    }
  }
  matches.sort((a, b) => rank(a) - rank(b));
  if (matches.length) return { matches };
  if (otherTree) return { matches, jump: otherTree, hint: otherTree.asc ? '전직 트리에서 보기' : '전체 트리에서 보기' };
  if (hidden) {
    const parent = Object.values(tree.nodes).find(n => n.choiceBranches?.some(slot =>
      slot.placeholderNodeId === hidden.id || Object.values(slot.nodesByEffectId).includes(hidden.id)));
    if (parent) return { matches, jump: parent, hint: `${localizePoe2NodeNameKo(parent)}에서 분기 확인` };
  }
  const q = query.trim().toLowerCase();
  const offTree = tree.version === '0_5' ? Object.values(legacyOverrides.anoints) : Object.values(tree.launchAnoints ?? {});
  const recipe = offTree.find(a => !a.inGraph && (
    a.nodeId === q.replace(/^#/, '') || a.officialPassiveId.toLowerCase() === q ||
    a.name.toLowerCase() === q || tree.launchNamesKo?.[a.officialPassiveId]?.replace(/\s+/g, '') === q.replace(/\s+/g, '')
  ));
  if (recipe) return { matches, hint: `${tree.launchNamesKo?.[recipe.officialPassiveId] || recipe.name} · 성유 전용 패시브입니다. 트리에서 직접 배정할 수 없습니다.` };
  // Both supported GGG exports contain the same five disconnected Sinister sockets.
  if (Object.values(legacyOverrides.sockets).some(socket =>
    socket.nodeId === q.replace(/^#/, '') || socket.officialPassiveId === q || socket.name.toLowerCase() === q
  )) return { matches, hint: 'Sinister Jewel Socket · 특수 주얼 소켓은 일반 트리에서 직접 배정할 수 없습니다.' };
  if (otherAsc.size) {
    const names = tree.classes.flatMap(c => c.ascendancies).filter(a => otherAsc.has(a.name)).map(a => a.nameKo || a.name);
    return { matches, hint: `다른 전직에 있어요 · ${[...new Set(names)].slice(0, 3).join(', ')}` };
  }
  return { matches, hint: `트리 ${tree.version.replace('_', '.')}에서 찾지 못했습니다. 영문명이나 #노드번호로 검색해 보세요.` };
}
