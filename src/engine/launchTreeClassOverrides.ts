import legacyOverridesJson from '../data/legacyTreeClassOverrides.json';
import launchOverridesJson from '../data/launchTreeClassOverrides.json';
import type { Pob2TreeData, Pob2TreeNode } from '../types/pob2';

interface LaunchSkillOverride {
  officialSkillId: string;
  officialPassiveId: string;
  officialAscendancyId?: string;
  name: string;
  nameKo?: string;
  stats: string[];
}

interface LaunchTreeOverrides {
  skills: Record<string, LaunchSkillOverride>;
  classes: Record<string, Record<string, string>>;
  ascendancies: Record<string, Record<string, string>>;
}

export interface ResolvedLaunchTreeNode extends Pob2TreeNode {
  /** Numeric GGG skill identifier selected by the class/ascendancy override pair. */
  officialSkillId?: string;
  /** The graph slot's default official metadata ID before an override was applied. */
  baseOfficialPassiveId?: string;
  officialOverrideSource?: { kind: 'class' | 'ascendancy'; id: string };
}

export type ResolvedLaunchTreeData = Omit<Pob2TreeData, 'nodes'> & {
  nodes: Record<string, ResolvedLaunchTreeNode>;
};

// A guide, preset or comparison may start with another build's already resolved tree.
// Always switch from the raw graph, keeping indices and React dependencies stable.
const baseTrees = new WeakMap<Pob2TreeData, Pob2TreeData>();
const classTrees = new WeakMap<Pob2TreeData, Map<string, ResolvedLaunchTreeData>>();

/** Fill the legacy PoB graph from the pinned 0.5.5 export once, before class selection. */
export function withLegacyTreeCorrections(input: Pob2TreeData): Pob2TreeData {
  if (input.version !== '0_5') return input;
  const cached = baseTrees.get(input);
  if (cached) return cached;
  const nodes = { ...input.nodes };
  for (const [id, correction] of Object.entries(legacyOverridesJson.corrections)) {
    if (nodes[id]) nodes[id] = { ...nodes[id], ...correction, stats: [...correction.stats] };
  }
  const tree = { ...input, nodes };
  baseTrees.set(input, tree);
  baseTrees.set(tree, tree);
  return tree;
}

export function resolveClassTree(
  input: Pob2TreeData,
  classId: string,
  ascendancyId?: string | null,
): ResolvedLaunchTreeData {
  const tree = baseTrees.get(input) ?? withLegacyTreeCorrections(input);
  const overrides: LaunchTreeOverrides | null = tree.version === '1_0' ? launchOverridesJson
    : tree.version === '0_5' ? legacyOverridesJson : null;
  const classDef = tree.classes.find((entry) => entry.id === classId || entry.name === classId);
  if (!overrides || !classDef) return tree;
  const classKey = classDef.name;
  const classPairs = overrides.classes[classKey] ?? {};
  const ascendancyDef = classDef.ascendancies.find(
    (entry) => entry.id === ascendancyId || entry.name === ascendancyId || (ascendancyId && entry.officialId === ascendancyId),
  );
  // PoB's alternate Lich replaces the original tree, sharing its root and unchanged nodes.
  const replacesLich = ascendancyDef?.name === 'Abyssal Lich';
  const officialAscendancyId = ascendancyDef?.officialId ?? (replacesLich ? 'Witch3b' : undefined);
  const ascendancyPairs = officialAscendancyId ? overrides.ascendancies[officialAscendancyId] ?? {} : {};
  const hasAscendancyOverrides = Object.keys(ascendancyPairs).length > 0;
  const key = hasAscendancyOverrides ? classKey + '/' + officialAscendancyId : classKey;
  const cached = classTrees.get(tree)?.get(key);
  if (cached) return cached;
  if (!Object.keys(classPairs).length && !hasAscendancyOverrides) return tree;

  const targets = new Map<string, { targetId: string; kind: 'class' | 'ascendancy'; id: string }>();
  for (const [slotId, targetId] of Object.entries(classPairs)) {
    targets.set(slotId, { targetId, kind: 'class', id: classKey });
  }
  if (officialAscendancyId) {
    for (const [slotId, targetId] of Object.entries(ascendancyPairs)) {
      targets.set(slotId, { targetId, kind: 'ascendancy', id: officialAscendancyId });
    }
  }

  const nodes: Record<string, ResolvedLaunchTreeNode> = { ...tree.nodes };
  let classes = tree.classes;
  if (replacesLich) {
    const lich = classDef.ascendancies.find(entry => entry.name === 'Lich');
    if (lich?.startNodeId) {
      classes = tree.classes.map(cls => cls !== classDef ? cls : {
        ...cls,
        ascendancies: cls.ascendancies.map(asc => asc !== ascendancyDef ? asc : { ...asc, startNodeId: lich.startNodeId }),
      });
      for (const node of Object.values(tree.nodes)) {
        if (node.asc === lich.name) nodes[node.id] = { ...node, asc: ascendancyDef.name, officialAscendancyId };
      }
    }
  }
  for (const [slotId, source] of targets) {
    const base = tree.nodes[slotId];
    const override = overrides.skills[source.targetId];
    if (!base || !override) continue;
    nodes[slotId] = {
      ...base,
      name: override.name,
      nameKo: tree.launchNamesKo?.[override.officialPassiveId] ?? override.nameKo,
      stats: [...override.stats],
      officialPassiveId: override.officialPassiveId,
      officialSkillId: override.officialSkillId,
      baseOfficialPassiveId: base.officialPassiveId,
      officialOverrideSource: { kind: source.kind, id: source.id },
      ...(source.kind === 'ascendancy' && ascendancyDef
        ? {
            asc: ascendancyDef.name,
            officialAscendancyId: officialAscendancyId ?? override.officialAscendancyId,
          }
        : override.officialAscendancyId
          ? { officialAscendancyId: override.officialAscendancyId }
          : {}),
    };
  }

  const resolved = { ...tree, classes, nodes };
  baseTrees.set(resolved, tree);
  const cache = classTrees.get(tree) ?? new Map<string, ResolvedLaunchTreeData>();
  cache.set(key, resolved);
  classTrees.set(tree, cache);
  return resolved;
}
