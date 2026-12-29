import type { Pob2TreeData } from '../types/pob2';
import type {
  Pob2TimelessSocketOverride,
  TimelessCatalog,
  TimelessDesecratedOverrideCatalog,
  TimelessFamily,
  TimelessFamilyCatalog,
  TimelessLeader,
  TimelessLeaderCatalog,
  TimelessLocalizedNode,
  TimelessNotableCatalog,
  TimelessSocketCatalog,
  TimelessTributeBreakdown,
} from '../types/timeless';

export const TIMELESS_HEROIC_LEADERS: readonly TimelessLeader[] = ['Vorana', 'Medved', 'Olroth'];
export const TIMELESS_HATE_LEADERS: readonly TimelessLeader[] = ['Amanamu', 'Kulemak', 'Kurgal', 'Tecrod', 'Ulaman'];

export const TIMELESS_SEED_BOUNDS: Readonly<Record<TimelessFamily, { min: number; max: number }>> = {
  heroic: { min: 100, max: 8000 },
  hate: { min: 79, max: 30977 },
};

export const TIMELESS_DESECRATED_MAX = 2;

export function isValidTimelessFamily(value: unknown): value is TimelessFamily {
  return value === 'heroic' || value === 'hate';
}

export function isValidTimelessLeader(family: TimelessFamily, value: unknown): value is TimelessLeader {
  if (typeof value !== 'string') return false;
  return family === 'heroic'
    ? TIMELESS_HEROIC_LEADERS.includes(value as TimelessLeader)
    : TIMELESS_HATE_LEADERS.includes(value as TimelessLeader);
}

export function isValidTimelessSeed(family: TimelessFamily, seed: unknown): seed is number {
  if (typeof seed !== 'number' || !Number.isInteger(seed)) return false;
  const bounds = TIMELESS_SEED_BOUNDS[family];
  return seed >= bounds.min && seed <= bounds.max;
}

export function isValidTimelessLegionNodeId(id: string): boolean {
  return /^(?:kalguur_notable\d{1,2}|abyss_notable_\d{1,2}|abyss_notable_override_\d{1,2})$/.test(id);
}

export function getTimelessFamily(catalog: TimelessCatalog, family: TimelessFamily): TimelessFamilyCatalog {
  return catalog.families[family];
}

export function findTimelessLeader(
  catalog: TimelessCatalog,
  family: TimelessFamily,
  leaderNameOrKo: string,
): TimelessLeaderCatalog | null {
  const needle = leaderNameOrKo.trim().toLowerCase();
  if (!needle) return null;
  return (
    catalog.families[family].leaders.find(
      (leader) => leader.nameEn.toLowerCase() === needle || leader.nameKo.toLowerCase() === needle,
    ) ?? null
  );
}

export function findTimelessNotableById(
  catalog: TimelessCatalog,
  legionNodeId: string,
): TimelessLocalizedNode | null {
  for (const family of ['heroic', 'hate'] as const) {
    const fam = catalog.families[family];
    const notable = fam.notables.find((n) => n.id === legionNodeId);
    if (notable) return notable;
    const leader = fam.leaders.find((l) => l.keystone.id === legionNodeId);
    if (leader) return leader.keystone;
  }
  return catalog.desecratedOverrides.find((o) => o.id === legionNodeId) ?? null;
}

export function getRollableTimelessNotables(
  catalog: TimelessCatalog,
  family: TimelessFamily,
): TimelessNotableCatalog[] {
  return catalog.families[family].notables.filter((n) => n.rollable);
}

export function findDesecratedOverride(
  catalog: TimelessCatalog,
  idOrHashOrName: string | number,
): TimelessDesecratedOverrideCatalog | null {
  if (typeof idOrHashOrName === 'number') {
    return catalog.desecratedOverrides.find((o) => o.hash === idOrHashOrName) ?? null;
  }
  const trimmed = idOrHashOrName.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const hash = Number(trimmed);
    const byHash = catalog.desecratedOverrides.find((o) => o.hash === hash);
    if (byHash) return byHash;
  }
  const lower = trimmed.toLowerCase();
  return (
    catalog.desecratedOverrides.find(
      (o) =>
        o.id === trimmed ||
        o.nameEn.toLowerCase() === lower ||
        o.nameKo.toLowerCase() === lower,
    ) ?? null
  );
}

export interface SortedTimelessSocketChoice {
  socket: TimelessSocketCatalog;
  nearNameEn: string;
  nearNameKo: string;
  allocated: boolean;
  equipped: boolean;
  allocatedNotables: number;
  totalNotables: number;
}

export function listTimelessSocketsSorted(
  catalog: TimelessCatalog,
  tree: Pob2TreeData,
  allocatedNodeIds: readonly string[],
  equippedTimelessSocketIds: ReadonlySet<string> = new Set(),
): SortedTimelessSocketChoice[] {
  const version: '1_0' | '0_5' = tree.version === '1_0' ? '1_0' : '0_5';
  const socketTable = catalog.sockets[version] ?? {};
  const allocatedSet = new Set(allocatedNodeIds);
  const choices: SortedTimelessSocketChoice[] = [];

  for (const socket of Object.values(socketTable)) {
    if (socket.notableIds.length === 0) continue;
    const nearNode = socket.nearNotableId ? tree.nodes[socket.nearNotableId] : undefined;
    const nearNameEn = nearNode?.name ?? socket.socketId;
    const nearNameKo = nearNode?.nameKo ?? nearNameEn;
    let allocatedNotables = 0;
    for (const id of socket.notableIds) {
      if (allocatedSet.has(id)) allocatedNotables += 1;
    }
    choices.push({
      socket,
      nearNameEn,
      nearNameKo,
      allocated: allocatedSet.has(socket.socketId),
      equipped: equippedTimelessSocketIds.has(socket.socketId),
      allocatedNotables,
      totalNotables: socket.notableIds.length,
    });
  }

  return choices.sort(
    (a, b) =>
      Number(b.equipped) - Number(a.equipped) ||
      Number(b.allocated) - Number(a.allocated) ||
      b.allocatedNotables - a.allocatedNotables ||
      b.totalNotables - a.totalNotables ||
      a.nearNameEn.localeCompare(b.nearNameEn),
  );
}

/**
 * Computes Undying Hate Tribute from small passives in socket radius:
 * - Regular small passive: replaced with `+5 to Tribute` (original stats lost)
 * - Attribute small passive: keeps original stats and adds `+3 to Tribute`
 */
export function calculateTimelessTribute(
  socket: TimelessSocketCatalog,
  countedSmallIds: ReadonlySet<string>,
  tributePerSmall = 5,
  tributePerAttribute = 3,
): TimelessTributeBreakdown {
  let smallCount = 0;
  let attributeCount = 0;
  const replacedSmallIds: string[] = [];

  for (const id of socket.smallIds) {
    if (countedSmallIds.has(id)) {
      smallCount += 1;
      replacedSmallIds.push(id);
    }
  }
  for (const id of socket.attributeSmallIds) {
    if (countedSmallIds.has(id)) {
      attributeCount += 1;
    }
  }

  return {
    total: smallCount * tributePerSmall + attributeCount * tributePerAttribute,
    smallCount,
    attributeCount,
    replacedSmallIds,
  };
}

export function normalizeTimelessSocketOverride(
  override: Pob2TimelessSocketOverride,
): Pob2TimelessSocketOverride | null {
  if (!isValidTimelessFamily(override.family)) return null;
  if (!isValidTimelessSeed(override.family, override.seed)) return null;
  if (!isValidTimelessLeader(override.family, override.leader)) return null;

  const familyPrefix = override.family === 'heroic' ? 'kalguur_' : 'abyss_';
  const conqueredNotables: Record<string, string> = {};
  for (const [nodeId, legionId] of Object.entries(override.conqueredNotables ?? {})) {
    if (
      /^\d{1,10}$/.test(nodeId) &&
      isValidTimelessLegionNodeId(legionId) &&
      legionId.startsWith(familyPrefix)
    ) {
      conqueredNotables[nodeId] = legionId;
    }
  }

  const desecrated =
    override.family === 'hate' && Array.isArray(override.desecrated)
      ? [...new Set(
          override.desecrated.filter(
            (id): id is string => typeof id === 'string' && /^abyss_notable_override_\d{1,2}$/.test(id),
          ),
        )].slice(0, TIMELESS_DESECRATED_MAX)
      : undefined;

  const tributeOverride =
    override.family === 'hate' &&
    typeof override.tributeOverride === 'number' &&
    Number.isFinite(override.tributeOverride) &&
    override.tributeOverride >= 0 &&
    override.tributeOverride <= 1000
      ? Math.round(override.tributeOverride)
      : undefined;

  return {
    family: override.family,
    seed: override.seed,
    leader: override.leader,
    ...(desecrated && desecrated.length > 0 ? { desecrated } : {}),
    conqueredNotables,
    ...(tributeOverride !== undefined ? { tributeOverride } : {}),
  };
}
