import launchOverridesJson from '../data/launchTreeClassOverrides.json';
import type { Pob2TreeData, Pob2TreeNode } from '../types/pob2';

interface LaunchSkillOverride {
  officialSkillId: string;
  officialPassiveId: string;
  officialAscendancyId?: string;
  name: string;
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

const launchOverrides = launchOverridesJson as LaunchTreeOverrides;

export function resolveLaunchClassTree(
  tree: Pob2TreeData,
  classId: string,
  ascendancyId?: string | null,
): ResolvedLaunchTreeData {
  const classDef = tree.classes.find((entry) => entry.id === classId || entry.name === classId);
  const classKey = classDef?.name ?? classId;
  const classPairs = launchOverrides.classes[classKey] ?? {};
  const ascendancyDef = classDef?.ascendancies.find(
    (entry) =>
      entry.id === ascendancyId || entry.name === ascendancyId || entry.officialId === ascendancyId,
  );
  const officialAscendancyId = ascendancyDef?.officialId
    ?? (ascendancyId && launchOverrides.ascendancies[ascendancyId] ? ascendancyId : null);
  const ascendancyPairs = officialAscendancyId
    ? (launchOverrides.ascendancies[officialAscendancyId] ?? {})
    : {};
  if (Object.keys(classPairs).length === 0 && Object.keys(ascendancyPairs).length === 0) {
    return tree as ResolvedLaunchTreeData;
  }

  const targets = new Map<string, { targetId: string; kind: 'class' | 'ascendancy'; id: string }>();
  for (const [slotId, targetId] of Object.entries(classPairs)) {
    targets.set(slotId, { targetId, kind: 'class', id: classKey });
  }
  if (officialAscendancyId) {
    for (const [slotId, targetId] of Object.entries(ascendancyPairs)) {
      targets.set(slotId, { targetId, kind: 'ascendancy', id: officialAscendancyId });
    }
  }

  const nodes = { ...tree.nodes } as Record<string, ResolvedLaunchTreeNode>;
  for (const [slotId, source] of targets) {
    const base = tree.nodes[slotId];
    const override = launchOverrides.skills[source.targetId];
    if (!base || !override) continue;
    nodes[slotId] = {
      ...base,
      name: override.name,
      nameKo: tree.launchNamesKo?.[override.officialPassiveId],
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

  return { ...tree, nodes };
}
