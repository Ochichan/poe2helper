import type { CraftDb } from '../types/craftDb';
import type { Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../types/pob2';

let treePromise: Promise<Pob2TreeData> | null = null;
let launchTreePromise: Promise<Pob2TreeData> | null = null;
let gemsPromise: Promise<Pob2GemsData> | null = null;
let socketablesPromise: Promise<Pob2SocketablesData> | null = null;

async function fetchJson<T>(url: string): Promise<T> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`데이터 로드 실패 (${url}: ${resp.status})`);
  }
  return (await resp.json()) as T;
}

export function loadPob2TreeData(): Promise<Pob2TreeData> {
  if (!treePromise) {
    treePromise = fetchJson<Pob2TreeData>('/data/poe2-tree.json');
  }
  return treePromise;
}

/** Read-only official 1.0 graph. Kept separate from the calculator/input tree and its vendor pin. */
export function loadPob2LaunchTreeData(): Promise<Pob2TreeData> {
  if (!launchTreePromise) {
    launchTreePromise = fetchJson<Pob2TreeData>('/data/poe2-tree-1-0.json').catch((error) => {
      launchTreePromise = null;
      throw error;
    });
  }
  return launchTreePromise;
}

export function loadPob2GemsData(): Promise<Pob2GemsData> {
  if (!gemsPromise) {
    gemsPromise = fetchJson<Pob2GemsData>('/data/poe2-gems.json');
  }
  return gemsPromise;
}

export function loadPob2SocketablesData(): Promise<Pob2SocketablesData> {
  if (!socketablesPromise) {
    socketablesPromise = fetchJson<Pob2SocketablesData>('/data/poe2-socketables.json');
  }
  return socketablesPromise;
}

let craftDbPromise: Promise<CraftDb> | null = null;

/** Separate from the workstation bundle so normal startup never reads the craft catalog. */
export function loadCraftDb(): Promise<CraftDb> {
  craftDbPromise ??= fetchJson<CraftDb>('/data/poe2-craft-db.json').catch((error) => {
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

export async function loadFullPob2Bundle(): Promise<LoadedPob2Bundle> {
  const [tree, gems, socketables] = await Promise.all([
    loadPob2TreeData(),
    loadPob2GemsData(),
    loadPob2SocketablesData(),
  ]);
  return { tree, gems, socketables };
}
