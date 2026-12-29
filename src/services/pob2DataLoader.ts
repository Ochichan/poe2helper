import { withLegacyTreeCorrections } from '../engine/launchTreeClassOverrides';
import type { CraftBase, CraftDb, ReleaseCraftDb } from '../types/craftDb';
import type { Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../types/pob2';
import type { TimelessCatalog } from '../types/timeless';
import type { TradeStatDictionaryEntry, TradeStatDictionaryPayload } from './tradeStatDictionary';

export type Pob2CalculationVersion = '0_5' | '1_0';

const treePromises = new Map<Pob2CalculationVersion, Promise<Pob2TreeData>>();
let launchTreePromise: Promise<Pob2TreeData> | null = null;
const gemsPromises = new Map<Pob2CalculationVersion, Promise<Pob2GemsData>>();
const socketablesPromises = new Map<Pob2CalculationVersion, Promise<Pob2SocketablesData>>();
let timelessCatalogPromise: Promise<TimelessCatalog> | null = null;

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
  const pending = (
    version === '1_0'
      ? Promise.all([
          fetchJson<Pob2TreeData>(runtimeUrl(version, 'poe2-tree.json')),
          fetchJson<Record<string, string>>('/data/poe2-launch-node-names-ko.json'),
        ]).then(([tree, names]) => withLaunchNames(tree, names))
      : fetchJson<Pob2TreeData>(runtimeUrl(version, 'poe2-tree.json')).then(withLegacyTreeCorrections)
  ).catch((error) => {
    if (treePromises.get(version) === pending) treePromises.delete(version);
    throw error;
  });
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
  const pending = fetchJson<Pob2GemsData>(runtimeUrl(version, 'poe2-gems.json')).catch((error) => {
    if (gemsPromises.get(version) === pending) gemsPromises.delete(version);
    throw error;
  });
  gemsPromises.set(version, pending);
  return pending;
}

export function loadPob2SocketablesData(version: Pob2CalculationVersion = '0_5'): Promise<Pob2SocketablesData> {
  const cached = socketablesPromises.get(version);
  if (cached) return cached;
  const pending = fetchJson<Pob2SocketablesData>(runtimeUrl(version, 'poe2-socketables.json')).catch((error) => {
    if (socketablesPromises.get(version) === pending) socketablesPromises.delete(version);
    throw error;
  });
  socketablesPromises.set(version, pending);
  return pending;
}

export function loadTimelessCatalog(): Promise<TimelessCatalog> {
  if (!timelessCatalogPromise) {
    timelessCatalogPromise = fetchJson<TimelessCatalog>('/data/poe2-timeless-catalog.json').catch((error) => {
      timelessCatalogPromise = null;
      throw error;
    });
  }
  return timelessCatalogPromise;
}

let craftDbPromise: Promise<CraftDb> | null = null;

function craftStatShape(text: string): string {
  return text
    .toLowerCase()
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/\(?[+-]?\d+(?:\.\d+)?(?:\s*(?:-|~|–|to)\s*[+-]?\d+(?:\.\d+)?)?\)?/g, '#')
    .replace(/\+#/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

function officialExplicitStats(payload?: TradeStatDictionaryPayload): Map<string, TradeStatDictionaryEntry> {
  const byShape = new Map<string, TradeStatDictionaryEntry | null>();
  for (const entry of payload?.pairs ?? []) {
    if (entry.group !== 'explicit' || !entry.id.startsWith('explicit.stat_')) continue;
    const shape = craftStatShape(entry.textEn);
    const previous = byShape.get(shape);
    if (!byShape.has(shape)) byShape.set(shape, entry);
    else if (previous === null) continue;
    else if (previous && previous.id !== entry.id) byShape.set(shape, null);
  }
  return new Map([...byShape].flatMap(([shape, entry]) => entry ? [[shape, entry]] : []));
}

function mergeReleaseModStats(
  releaseLines: string[],
  releaseStats: CraftDb['mods'][number]['stats'],
  legacyStats: CraftDb['mods'][number]['stats'],
  officialByShape: ReadonlyMap<string, TradeStatDictionaryEntry>,
): CraftDb['mods'][number]['stats'] {
  const linesByShape = new Map<string, string[]>();
  for (const line of releaseLines) {
    const shape = craftStatShape(line);
    linesByShape.set(shape, [...(linesByShape.get(shape) ?? []), line]);
  }
  const result = new Map<string, CraftDb['mods'][number]['stats'][number]>();
  const acceptMapped = (stat: CraftDb['mods'][number]['stats'][number]) => {
    const probes = stat.lines.length ? stat.lines : stat.textEn ? [stat.textEn] : [];
    const shapes = probes.map(craftStatShape);
    if (shapes.length === 0 || shapes.some((shape) => !linesByShape.has(shape))) return;
    const official = shapes.length === 1 ? officialByShape.get(shapes[0]) : undefined;
    const tradeHash = official?.id.replace(/^explicit\.stat_/, '') ?? stat.tradeHash;
    result.set(tradeHash, {
      tradeHash,
      textEn: official?.textEn ?? stat.textEn,
      textKo: official?.textKo ?? stat.textKo,
      lines: shapes.flatMap((shape) => linesByShape.get(shape) ?? []),
    });
  };
  for (const stat of releaseStats) acceptMapped(stat);
  for (const stat of legacyStats) acceptMapped(stat);
  for (const [shape, lines] of linesByShape) {
    const official = officialByShape.get(shape);
    if (!official) continue;
    const tradeHash = official.id.replace(/^explicit\.stat_/, '');
    result.set(tradeHash, { tradeHash, textEn: official.textEn, textKo: official.textKo, lines });
  }
  return [...result.values()];
}

export const CRAFT_PROVENANCE_MODEL_LABEL_KO =
  '1.0 mods_by_base 확정 풀 · PoB2 레벨 감쇠 가중치 모델 (서버 실가중치 미공개 — 전략 비교용)';

export function mergeReleaseCraftDb(
  legacy: CraftDb,
  release: ReleaseCraftDb,
  tradeStats?: TradeStatDictionaryPayload,
): CraftDb {
  const legacyBases = new Map(legacy.bases.map(base => [base.id, base]));
  const legacyMods = new Map(legacy.mods.map(mod => [mod.id, mod]));
  const bases: CraftBase[] = release.bases.map(({ poolKey, ...base }) => {
    const previous = legacyBases.get(base.id);
    const poolModIds = release.pools[poolKey];
    if (!poolModIds?.length) throw new Error(`1.0 제작 풀 누락: ${base.id}`);
    return {
      ...base,
      nameKo: base.nameKo ?? previous?.nameKo ?? null,
      nameKoSource: base.nameKo ? base.nameKoSource : previous?.nameKoSource ?? null,
      probabilityModel: 'pob2-level-model',
      calculatorSupported: true,
      poolModIds,
    };
  });
  const officialByShape = officialExplicitStats(tradeStats);
  const mods = release.mods.map(mod => ({
    ...mod,
    stats: mergeReleaseModStats(mod.lines, mod.stats, legacyMods.get(mod.id)?.stats ?? [], officialByShape),
  }));
  const releaseModIds = new Set(mods.map(mod => mod.id));
  const existingEssenceOnlyIds = new Set((legacy.essenceOnlyMods ?? []).map(mod => mod.id));
  const essenceExclusiveMods: CraftDb['essenceOnlyMods'] = [];
  const seenEssenceModIds = new Set<string>();
  for (const essence of legacy.essences ?? []) {
    for (const modId of Object.values(essence.mods ?? {})) {
      if (releaseModIds.has(modId) || existingEssenceOnlyIds.has(modId) || seenEssenceModIds.has(modId)) continue;
      const legacyMod = legacyMods.get(modId);
      if (!legacyMod) continue;
      seenEssenceModIds.add(modId);
      essenceExclusiveMods.push({
        ...legacyMod,
        stats: mergeReleaseModStats(legacyMod.lines, legacyMod.stats, legacyMod.stats, officialByShape),
      });
    }
  }
  return {
    ...legacy,
    gameVersion: release.source.gameVersion,
    releaseSource: release.source,
    bases,
    mods,
    essenceOnlyMods: [...(legacy.essenceOnlyMods ?? []), ...essenceExclusiveMods],
  };
}

/** Separate from the workstation bundle so normal startup never reads the craft catalog. */
export function loadCraftDb(version: Pob2CalculationVersion = '1_0'): Promise<CraftDb> {
  if (version === '0_5') return fetchJson<CraftDb>('/data/poe2-craft-db.json');
  craftDbPromise ??= Promise.all([
    fetchJson<CraftDb>('/data/poe2-craft-db.json'),
    fetchJson<ReleaseCraftDb>('/data/poe2-release-craft-db.json'),
    fetchJson<TradeStatDictionaryPayload>('/data/poe2-kakao-stats-ko-current.json'),
  ]).then(([legacy, release, tradeStats]) => mergeReleaseCraftDb(legacy, release, tradeStats)).catch((error) => {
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
