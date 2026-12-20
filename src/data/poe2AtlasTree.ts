import atlasSource from './poe2AtlasSource.json';

export type AtlasTreeBranchId = 'atlas' | 'ritual' | 'breach' | 'delirium' | 'abyss' | 'incursion' | 'expedition';

type AtlasSourceKind = 'root' | 'keystone' | 'notable' | 'small' | 'icon';
interface AtlasSourceNode {
  gameId: string;
  name: string;
  branch: AtlasTreeBranchId;
  kind: AtlasSourceKind;
  stats: string[];
  adj: string[];
}

export interface AtlasTreeNode {
  /** Numeric passive hash used by the source graph and persisted in builds. */
  id: string;
  /** Stable game data identifier from PassiveSkills.dat. */
  gameId: string;
  branch: AtlasTreeBranchId;
  /** Kept for existing consumers; sourced data is currently English-only. */
  nameKo: string;
  nameEn: string;
  cost: number;
  kind: 'small' | 'notable' | 'keystone';
  stats: string[];
  adj: string[];
  /** The real graph uses adjacency rather than the retired tracker prerequisite chain. */
  requires?: string[];
}

export interface AtlasTreeBranch {
  id: AtlasTreeBranchId;
  labelKo: string;
  labelEn: string;
  descKo: string;
}

export const ATLAS_SOURCE = {
  url: atlasSource.source,
  artifactSha256: atlasSource.artifactSha256,
  manifestSha256: atlasSource.manifestSha256,
  sourceSha256: atlasSource.sourceSha256,
  gameVersion: atlasSource.gameVersion,
  nodeCount: atlasSource.nodeCount,
  edgeCount: atlasSource.edgeCount,
} as const;

export const ATLAS_TREE_BRANCHES: AtlasTreeBranch[] = [
  { id: 'atlas', labelKo: '아틀라스', labelEn: 'Atlas', descKo: '일반 아틀라스 패시브 트리' },
  { id: 'ritual', labelKo: '의식', labelEn: 'Ritual', descKo: '의식 전용 패시브 트리' },
  { id: 'breach', labelKo: '균열', labelEn: 'Breach', descKo: '균열 전용 패시브 트리' },
  { id: 'delirium', labelKo: '환영', labelEn: 'Delirium', descKo: '환영 전용 패시브 트리' },
  { id: 'abyss', labelKo: '심연', labelEn: 'Abyss', descKo: '심연 전용 패시브 트리' },
  { id: 'incursion', labelKo: '기습', labelEn: 'Incursion', descKo: '기습 전용 패시브 트리' },
  { id: 'expedition', labelKo: '탐험', labelEn: 'Expedition', descKo: '탐험 전용 패시브 트리' },
];

const SOURCE_NODES = atlasSource.nodes as Record<string, AtlasSourceNode>;
const ROOT_IDS = new Set(atlasSource.rootIds.map(String));

export const POE2_ATLAS_NODES: AtlasTreeNode[] = Object.entries(SOURCE_NODES)
  .filter(([, node]) => node.kind !== 'root' && node.kind !== 'icon' && Boolean(node.name))
  .map(([id, node]) => ({
    id,
    gameId: node.gameId,
    branch: node.branch,
    nameKo: node.name,
    nameEn: node.name,
    cost: 1,
    kind: node.kind as AtlasTreeNode['kind'],
    stats: node.stats,
    adj: node.adj,
  }))
  .sort((a, b) => {
    const branchOrder = ATLAS_TREE_BRANCHES.findIndex((branch) => branch.id === a.branch)
      - ATLAS_TREE_BRANCHES.findIndex((branch) => branch.id === b.branch);
    return branchOrder || a.nameEn.localeCompare(b.nameEn) || Number(a.id) - Number(b.id);
  });

const NODE_MAP = new Map(POE2_ATLAS_NODES.map((node) => [node.id, node]));

/** Exact-name matches from the retired hand-authored tracker. Other legacy IDs remain visible as unmapped. */
export const LEGACY_ATLAS_ID_MAP: Readonly<Record<string, string>> = {
  'at-ritual-reroll': '62548', // Tempting Offers
  'at-ritual-king': '57558', // From the Mists
};

export function resolveAtlasNodeId(nodeId: string): string | null {
  if (NODE_MAP.has(nodeId)) return nodeId;
  const migrated = LEGACY_ATLAS_ID_MAP[nodeId];
  return migrated && NODE_MAP.has(migrated) ? migrated : null;
}

export interface AtlasIdMigration {
  canonicalIds: string[];
  unmappedLegacyIds: string[];
  migratedIds: Array<{ from: string; to: string }>;
}

export function migrateAtlasNodeIds(selectedIds: readonly string[]): AtlasIdMigration {
  const canonical = new Set<string>();
  const unmappedLegacyIds: string[] = [];
  const migratedIds: Array<{ from: string; to: string }> = [];
  for (const rawId of selectedIds) {
    const id = resolveAtlasNodeId(rawId);
    if (!id) {
      if (!unmappedLegacyIds.includes(rawId)) unmappedLegacyIds.push(rawId);
      continue;
    }
    if (id !== rawId) {
      for (const pathId of shortestAllocationPath(canonical, id) ?? [id]) canonical.add(pathId);
      migratedIds.push({ from: rawId, to: id });
    } else {
      canonical.add(id);
    }
  }
  return { canonicalIds: [...canonical], unmappedLegacyIds, migratedIds };
}

function connectedSelection(ids: ReadonlySet<string>): Set<string> {
  const connected = new Set<string>();
  const queue = [...ROOT_IDS];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    for (const adjacentId of SOURCE_NODES[queue[cursor]]?.adj ?? []) {
      if (!ids.has(adjacentId) || connected.has(adjacentId)) continue;
      connected.add(adjacentId);
      queue.push(adjacentId);
    }
  }
  return connected;
}

function shortestAllocationPath(selected: ReadonlySet<string>, targetId: string): string[] | null {
  const queue = [targetId];
  const previous = new Map<string, string | null>([[targetId, null]]);
  let endpoint: string | null = null;
  for (let cursor = 0; cursor < queue.length && !endpoint; cursor += 1) {
    const current = queue[cursor];
    if (ROOT_IDS.has(current) || (current !== targetId && selected.has(current))) {
      endpoint = current;
      break;
    }
    for (const adjacentId of SOURCE_NODES[current]?.adj ?? []) {
      const adjacent = SOURCE_NODES[adjacentId];
      if (!adjacent || adjacent.kind === 'icon' || previous.has(adjacentId)) continue;
      previous.set(adjacentId, current);
      queue.push(adjacentId);
    }
  }
  if (!endpoint) return null;

  const path: string[] = [];
  let current: string | null = endpoint;
  while (current !== null) {
    if (!ROOT_IDS.has(current) && !selected.has(current)) path.push(current);
    current = previous.get(current) ?? null;
  }
  return path.reverse();
}

export interface AtlasSummary {
  totalPoints: number;
  byBranch: Record<AtlasTreeBranchId, number>;
  allocatedNodes: number;
  unmappedLegacyIds: string[];
}

export function summarizeAtlasBonuses(selectedIds: readonly string[]): AtlasSummary {
  const migration = migrateAtlasNodeIds(selectedIds);
  const connected = connectedSelection(new Set(migration.canonicalIds));
  const byBranch: Record<AtlasTreeBranchId, number> = {
    atlas: 0,
    ritual: 0,
    breach: 0,
    delirium: 0,
    abyss: 0,
    incursion: 0,
    expedition: 0,
  };
  for (const id of connected) {
    const node = NODE_MAP.get(id);
    if (node) byBranch[node.branch] += node.cost;
  }
  return {
    totalPoints: connected.size,
    allocatedNodes: connected.size,
    byBranch,
    unmappedLegacyIds: migration.unmappedLegacyIds,
  };
}

export interface AtlasToggleResult {
  next: string[];
  changed: boolean;
  action: 'added' | 'removed' | 'rejected';
  addedIds: string[];
  removedIds: string[];
  errorKo?: string;
}

export function tryToggleAtlasNodeWithDeps(selectedIds: readonly string[], rawNodeId: string): AtlasToggleResult {
  const nodeId = resolveAtlasNodeId(rawNodeId);
  const migration = migrateAtlasNodeIds(selectedIds);
  const passthrough = migration.unmappedLegacyIds;
  if (!nodeId) {
    return {
      next: [...migration.canonicalIds, ...passthrough],
      changed: false,
      action: 'rejected',
      addedIds: [],
      removedIds: [],
      errorKo: `고정된 1.0.0.1 원본에 없는 아틀라스 노드입니다: ${rawNodeId}`,
    };
  }

  const validCurrent = connectedSelection(new Set(migration.canonicalIds));
  if (validCurrent.has(nodeId)) {
    const before = new Set(validCurrent);
    before.delete(nodeId);
    const kept = connectedSelection(before);
    const removedIds = [...validCurrent].filter((id) => !kept.has(id));
    return {
      next: [...kept, ...passthrough],
      changed: true,
      action: 'removed',
      addedIds: [],
      removedIds,
    };
  }

  const path = shortestAllocationPath(validCurrent, nodeId);
  if (!path) {
    return {
      next: [...validCurrent, ...passthrough],
      changed: false,
      action: 'rejected',
      addedIds: [],
      removedIds: [],
      errorKo: `아틀라스 루트까지 연결되는 원본 경로가 없습니다: ${nodeId}`,
    };
  }
  for (const id of path) validCurrent.add(id);
  return {
    next: [...validCurrent, ...passthrough],
    changed: path.length > 0 || migration.migratedIds.length > 0,
    action: 'added',
    addedIds: path,
    removedIds: [],
  };
}

export function toggleAtlasNodeWithDeps(selectedIds: readonly string[], nodeId: string): string[] {
  return tryToggleAtlasNodeWithDeps(selectedIds, nodeId).next;
}
