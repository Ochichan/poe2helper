import type { CraftBase, CraftDb, ReleaseCraftDb } from '../types/craftDb';
import type { Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../types/pob2';

export type Pob2CalculationVersion = '0_5' | '1_0';

const treePromises = new Map<Pob2CalculationVersion, Promise<Pob2TreeData>>();
let launchTreePromise: Promise<Pob2TreeData> | null = null;
const gemsPromises = new Map<Pob2CalculationVersion, Promise<Pob2GemsData>>();
const socketablesPromises = new Map<Pob2CalculationVersion, Promise<Pob2SocketablesData>>();

const runtimeUrl = (version: Pob2CalculationVersion, file: string): string =>
  version === '0_5' ? `/data/${file}` : `/data/pob2/1_0/${file}`;

function withLaunchNames(tree: Pob2TreeData, names: Record<string, string>): Pob2TreeData {
  for (const node of Object.values(tree.nodes)) {
    if (node.officialPassiveId) node.nameKo = names[node.officialPassiveId];
  }
  return { ...tree, launchNamesKo: names };
}

async function fetchJson<T>(url: string): Promise<T> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`데이터 로드 실패 (${url}: ${resp.status})`);
  }
  return (await resp.json()) as T;
}

export function loadPob2TreeData(version: Pob2CalculationVersion = '0_5'): Promise<Pob2TreeData> {
  const cached = treePromises.get(version);
  if (cached) return cached;
  const pending = version === '1_0'
    ? Promise.all([
        fetchJson<Pob2TreeData>(runtimeUrl(version, 'poe2-tree.json')),
        fetchJson<Record<string, string>>('/data/poe2-launch-node-names-ko.json'),
      ]).then(([tree, names]) => withLaunchNames(tree, names))
    : fetchJson<Pob2TreeData>(runtimeUrl(version, 'poe2-tree.json'));
  treePromises.set(version, pending);
  return pending;
}

/** Read-only official 1.0 graph. Kept separate from the calculator/input tree and its vendor pin. */
export function loadPob2LaunchTreeData(): Promise<Pob2TreeData> {
  if (!launchTreePromise) {
    launchTreePromise = Promise.all([
      fetchJson<Pob2TreeData>('/data/poe2-tree-1-0.json'),
      fetchJson<Record<string, string>>('/data/poe2-launch-node-names-ko.json'),
    ]).then(([tree, names]) => withLaunchNames(tree, names)).catch((error) => {
      launchTreePromise = null;
      throw error;
    });
  }
  return launchTreePromise;
}

export function loadPob2GemsData(version: Pob2CalculationVersion = '0_5'): Promise<Pob2GemsData> {
  const cached = gemsPromises.get(version);
  if (cached) return cached;
  const pending = fetchJson<Pob2GemsData>(runtimeUrl(version, 'poe2-gems.json'));
  gemsPromises.set(version, pending);
  return pending;
}

export function loadPob2SocketablesData(version: Pob2CalculationVersion = '0_5'): Promise<Pob2SocketablesData> {
  const cached = socketablesPromises.get(version);
  if (cached) return cached;
  const pending = fetchJson<Pob2SocketablesData>(runtimeUrl(version, 'poe2-socketables.json'));
  socketablesPromises.set(version, pending);
  return pending;
}

let craftDbPromise: Promise<CraftDb> | null = null;

export function mergeReleaseCraftDb(legacy: CraftDb, release: ReleaseCraftDb): CraftDb {
  const legacyBases = new Map(legacy.bases.map(base => [base.id, base]));
  const legacyMods = new Map(legacy.mods.map(mod => [mod.id, mod]));
  const releaseIds = new Set(release.bases.map(base => base.id));
  const bases: CraftBase[] = release.bases.map(({ poolKey, ...base }) => {
    const previous = legacyBases.get(base.id);
    const poolModIds = release.pools[poolKey];
    if (!poolModIds?.length) throw new Error(`1.0 제작 풀 누락: ${base.id}`);
    return {
      ...base,
      nameKo: previous?.nameKo ?? base.nameKo,
      nameKoSource: previous?.nameKoSource ?? base.nameKoSource,
      calculatorSupported: false,
      poolModIds,
    };
  });
  for (const base of legacy.bases) {
    if (!releaseIds.has(base.id)) {
      bases.push({
        ...base,
        dataVersion: base.dataVersion ?? '0.5.5.10',
        calculatorSupported: base.calculatorSupported ?? true,
        poolModIds: base.poolModIds?.length ? base.poolModIds : undefined,
      });
    }
  }
  const mods = release.mods.map(mod => ({ ...mod, stats: legacyMods.get(mod.id)?.stats ?? mod.stats }));
  return {
    ...legacy,
    gameVersion: release.source.gameVersion,
    releaseSource: release.source,
    bases,
    mods,
  };
}

/** Separate from the workstation bundle so normal startup never reads the craft catalog. */
export function loadCraftDb(version: Pob2CalculationVersion = '1_0'): Promise<CraftDb> {
  if (version === '0_5') return fetchJson<CraftDb>('/data/poe2-craft-db.json');
  craftDbPromise ??= Promise.all([
    fetchJson<CraftDb>('/data/poe2-craft-db.json'),
    fetchJson<ReleaseCraftDb>('/data/poe2-release-craft-db.json'),
  ]).then(([legacy, release]) => mergeReleaseCraftDb(legacy, release)).catch((error) => {
    craftDbPromise = null;
    throw error;
  });
  return craftDbPromise;
}

export interface LoadedPob2Bundle {
  tree: Pob2TreeData;
  gems: Pob2GemsData;
  socketables: Pob2SocketablesData;
}

export async function loadFullPob2Bundle(version: Pob2CalculationVersion = '0_5'): Promise<LoadedPob2Bundle> {
  const [tree, gems, socketables] = await Promise.all([
    loadPob2TreeData(version),
    loadPob2GemsData(version),
    loadPob2SocketablesData(version),
  ]);
  return { tree, gems, socketables };
}

/** A 1.0 mode selects only 1.0 data; callers must never silently combine it with the 0.5 PoB2 VM. */
export function calculationVersionForPatchMode(
  patchMode: '0.5' | '1.0' | undefined,
  treeVersion?: string,
): Pob2CalculationVersion {
  return patchMode === '1.0' || treeVersion === '1_0' ? '1_0' : '0_5';
}
