/**
 * Meta Batch Importer, 2D Passive Tree Quadrant Heatmap & 1-Click Build Gap Analyzer (WP-24).
 *
 * Imports batches of `.build` JSON, PoB2 XML, or JSON pack samples into IndexedDB `meta_samples`,
 * computes per-node adoption rates, classifies nodes into 4 strategic quadrants by combining
 * meta adoption % with personal `nodePower` DPS/EHP gain, and produces a 1-click Build Gap report.
 */
import { getLocalVault } from '../services/localVaultDb';
import type { Pob2BuildState } from '../types/pob2';

export interface MetaBuildSample {
  id: string;
  label: string;
  classId: string;
  ascendancyId: string;
  mainSkill: string;
  allocatedNodeIds: string[];
  keyUniques: string[];
  dps?: number | null;
  ehp?: number | null;
  importedAt: string;
}

export type HeatmapQuadrant = 'core_must_have' | 'hidden_gem' | 'meta_trap' | 'skip';

export interface MetaTreeQuadrantNode {
  nodeId: string;
  adoptionPct: number;
  adoptedCount: number;
  sampleCount: number;
  personalGainPct: number;
  alreadyAllocated: boolean;
  quadrant: HeatmapQuadrant;
}

export interface BuildMetaGapReport {
  sampleCount: number;
  matchedAscendancyCount: number;
  missingCoreNodes: Array<{ nodeId: string; adoptionPct: number }>;
  rarelyAdoptedOwnNodes: Array<{ nodeId: string; adoptionPct: number }>;
  missingPopularUniques: Array<{ name: string; adoptionPct: number }>;
  similarityPct: number;
}

function parseSingleXmlSample(xml: string, idx: number): MetaBuildSample | null {
  if (!/<PathOfBuilding2?\b/i.test(xml)) return null;
  const className = xml.match(/className="([^"]+)"/)?.[1] ?? 'Unknown';
  const ascendancy = xml.match(/ascendClassName="([^"]+)"/)?.[1] ?? '';
  const nodesAttr = xml.match(/<Spec[^>]*nodes="([^"]*)"/)?.[1] ?? '';
  const allocatedNodeIds = nodesAttr
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s));
  const skillName = xml.match(/<Gem[^>]*nameSpec="([^"]+)"/)?.[1] ?? 'Unknown';
  const uniqueMatches = [...xml.matchAll(/Rarity:\s*UNIQUE\s*\r?\n([^\r\n]+)/gi)].map((m) => m[1].trim());
  return {
    id: `xml-${Date.now()}-${idx}`,
    label: `${ascendancy || className} · ${skillName}`,
    classId: className,
    ascendancyId: ascendancy,
    mainSkill: skillName,
    allocatedNodeIds,
    keyUniques: [...new Set(uniqueMatches)],
    importedAt: new Date().toISOString(),
  };
}

function parseSingleBuildJson(obj: Record<string, unknown>, idx: number): MetaBuildSample | null {
  const nodes = Array.isArray(obj.allocatedNodeIds)
    ? obj.allocatedNodeIds.map(String)
    : Array.isArray(obj.nodes)
      ? obj.nodes.map(String)
      : [];
  const classId = String(obj.classId ?? obj.class ?? 'Unknown');
  const ascendancyId = String(obj.ascendancyId ?? obj.ascendancy ?? '');
  const mainSkill = String(obj.mainSkill ?? obj.skill ?? 'Unknown');
  if (nodes.length === 0 && classId === 'Unknown') return null;
  return {
    id: String(obj.id ?? `json-${Date.now()}-${idx}`),
    label: String(obj.label ?? obj.buildName ?? `${ascendancyId || classId} · ${mainSkill}`),
    classId,
    ascendancyId,
    mainSkill,
    allocatedNodeIds: nodes,
    keyUniques: Array.isArray(obj.keyUniques) ? obj.keyUniques.map(String) : [],
    dps: typeof obj.dps === 'number' ? obj.dps : null,
    ehp: typeof obj.ehp === 'number' ? obj.ehp : null,
    importedAt: new Date().toISOString(),
  };
}

/**
 * Parses a batch input string containing:
 * - JSON array of MetaBuildSample / `.build` objects, OR
 * - Single JSON `.build` object, OR
 * - One or more concatenated `<PathOfBuilding2>` XML documents.
 */
export function parseMetaBatchInput(raw: string): { samples: MetaBuildSample[]; errors: string[] } {
  const trimmed = raw.trim();
  if (!trimmed) return { samples: [], errors: ['입력이 비어 있습니다.'] };
  const samples: MetaBuildSample[] = [];
  const errors: string[] = [];

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      list.forEach((item, idx) => {
        if (item && typeof item === 'object') {
          const s = parseSingleBuildJson(item as Record<string, unknown>, idx);
          if (s) samples.push(s);
          else errors.push(`항목 #${idx + 1}: 유효한 노드 또는 클래스 필드가 없습니다.`);
        }
      });
      return { samples, errors };
    } catch (err) {
      return { samples: [], errors: [`JSON 파싱 실패: ${err instanceof Error ? err.message : String(err)}`] };
    }
  }

  // Split concatenated XML documents
  const xmlDocs = trimmed.split(/(?=<\?xml|<PathOfBuilding2?\b)/i).map((s) => s.trim()).filter((s) => /<PathOfBuilding2?\b/i.test(s));
  xmlDocs.forEach((doc, idx) => {
    const s = parseSingleXmlSample(doc, idx);
    if (s) samples.push(s);
    else errors.push(`XML #${idx + 1}: 파싱 실패`);
  });
  if (samples.length === 0 && errors.length === 0) {
    errors.push('지원되는 JSON 팩 또는 PoB2 XML 형식을 찾지 못했습니다.');
  }
  return { samples, errors };
}

/**
 * Computes 2D Quadrant Heatmap combining meta adoption % across `samples` with
 * personal per-node power gain % (`personalGainByNodeId`).
 */
export function computeMetaQuadrantHeatmap(
  samples: readonly MetaBuildSample[],
  allocatedNodeIds: readonly string[],
  personalGainByNodeId: ReadonlyMap<string, number>,
  options?: { highAdoptionPct?: number; highGainPct?: number },
): MetaTreeQuadrantNode[] {
  const sampleCount = samples.length;
  if (sampleCount === 0) return [];
  const highAdoption = options?.highAdoptionPct ?? 45;
  const highGain = options?.highGainPct ?? 1.5;
  const allocated = new Set(allocatedNodeIds);

  const counts = new Map<string, number>();
  for (const s of samples) {
    for (const nodeId of new Set(s.allocatedNodeIds)) {
      counts.set(nodeId, (counts.get(nodeId) ?? 0) + 1);
    }
  }

  const allNodes = new Set<string>([...counts.keys(), ...personalGainByNodeId.keys()]);
  const out: MetaTreeQuadrantNode[] = [];

  for (const nodeId of allNodes) {
    const adoptedCount = counts.get(nodeId) ?? 0;
    const adoptionPct = Number(((adoptedCount / sampleCount) * 100).toFixed(1));
    const personalGainPct = Number((personalGainByNodeId.get(nodeId) ?? 0).toFixed(2));
    const isHighAdopt = adoptionPct >= highAdoption;
    const isHighGain = personalGainPct >= highGain;

    const quadrant: HeatmapQuadrant =
      isHighAdopt && isHighGain
        ? 'core_must_have'
        : !isHighAdopt && isHighGain
          ? 'hidden_gem'
          : isHighAdopt && !isHighGain
            ? 'meta_trap'
            : 'skip';

    out.push({
      nodeId,
      adoptionPct,
      adoptedCount,
      sampleCount,
      personalGainPct,
      alreadyAllocated: allocated.has(nodeId),
      quadrant,
    });
  }

  return out.sort((a, b) => b.personalGainPct - a.personalGainPct || b.adoptionPct - a.adoptionPct);
}

export function analyzeBuildMetaGap(
  state: Pob2BuildState,
  samples: readonly MetaBuildSample[],
): BuildMetaGapReport {
  const matching = samples.filter(
    (s) => !state.ascendancyId || s.ascendancyId.toLowerCase() === state.ascendancyId.toLowerCase(),
  );
  const pool = matching.length >= 2 ? matching : samples;
  if (pool.length === 0) {
    return {
      sampleCount: 0,
      matchedAscendancyCount: 0,
      missingCoreNodes: [],
      rarelyAdoptedOwnNodes: [],
      missingPopularUniques: [],
      similarityPct: 0,
    };
  }

  const ownSet = new Set(state.allocatedNodeIds);
  const nodeCounts = new Map<string, number>();
  const uniqueCounts = new Map<string, number>();

  for (const s of pool) {
    for (const n of new Set(s.allocatedNodeIds)) nodeCounts.set(n, (nodeCounts.get(n) ?? 0) + 1);
    for (const u of new Set(s.keyUniques)) uniqueCounts.set(u, (uniqueCounts.get(u) ?? 0) + 1);
  }

  const missingCoreNodes: Array<{ nodeId: string; adoptionPct: number }> = [];
  const coreNodes: string[] = [];
  for (const [nodeId, cnt] of nodeCounts) {
    const pct = Number(((cnt / pool.length) * 100).toFixed(1));
    if (pct >= 60) {
      coreNodes.push(nodeId);
      if (!ownSet.has(nodeId)) missingCoreNodes.push({ nodeId, adoptionPct: pct });
    }
  }
  missingCoreNodes.sort((a, b) => b.adoptionPct - a.adoptionPct);

  const rarelyAdoptedOwnNodes: Array<{ nodeId: string; adoptionPct: number }> = [];
  for (const nodeId of ownSet) {
    const pct = Number((((nodeCounts.get(nodeId) ?? 0) / pool.length) * 100).toFixed(1));
    if (pct <= 15) rarelyAdoptedOwnNodes.push({ nodeId, adoptionPct: pct });
  }
  rarelyAdoptedOwnNodes.sort((a, b) => a.adoptionPct - b.adoptionPct);

  const ownGearNames = new Set(
    Object.values(state.gear)
      .flatMap((g) => [g?.nameKo?.toLowerCase(), g?.baseType?.toLowerCase()])
      .filter((x): x is string => Boolean(x)),
  );
  const missingPopularUniques: Array<{ name: string; adoptionPct: number }> = [];
  for (const [name, cnt] of uniqueCounts) {
    const pct = Number(((cnt / pool.length) * 100).toFixed(1));
    if (pct >= 40 && !ownGearNames.has(name.toLowerCase())) {
      missingPopularUniques.push({ name, adoptionPct: pct });
    }
  }
  missingPopularUniques.sort((a, b) => b.adoptionPct - a.adoptionPct);

  const overlapCore = coreNodes.filter((id) => ownSet.has(id)).length;
  const similarityPct = coreNodes.length > 0 ? Math.round((overlapCore / coreNodes.length) * 100) : 0;

  return {
    sampleCount: pool.length,
    matchedAscendancyCount: matching.length,
    missingCoreNodes: missingCoreNodes.slice(0, 15),
    rarelyAdoptedOwnNodes: rarelyAdoptedOwnNodes.slice(0, 15),
    missingPopularUniques: missingPopularUniques.slice(0, 10),
    similarityPct,
  };
}

export async function saveMetaSamplesToVault(samples: readonly MetaBuildSample[]): Promise<void> {
  if (samples.length === 0) return;
  const vault = getLocalVault();
  await vault.setMany(
    'meta_samples',
    samples.map((s) => ({ key: s.id, value: s })),
  );
}

export async function loadMetaSamplesFromVault(): Promise<MetaBuildSample[]> {
  const vault = getLocalVault();
  const rows = await vault.getAll<MetaBuildSample>('meta_samples');
  return rows.map((r) => r.value);
}
