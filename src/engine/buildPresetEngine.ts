import type { BuildPreset } from '../data/buildPresets';
import type { Pob2BuildState, Pob2TreeData } from '../types/pob2';
import { findShortestPassivePath } from './pob2Engine';

export interface ResolvedBuildPreset {
  /** False when the tree has no such class. The state then holds no passives and should not be applied. */
  classFound: boolean;
  state: Pob2BuildState;
  /** Main tree notables and keystones the preset names that the loaded tree data does not have. */
  missingPassives: string[];
  /** Ascendancy notables the preset names that the loaded tree data does not have. */
  missingAscendancy: string[];
  mainPointCount: number;
  ascendancyPointCount: number;
}

/** A jewel socket further than this many points from the allocated tree is left alone. */
const MAX_JEWEL_DETOUR = 10;

/**
 * Turns a preset into a full simulator state against the loaded tree.
 * Passives are named, not hard-coded by id, so the same preset resolves against a newer tree export.
 * Targets are connected nearest first, which keeps the travel cost close to the shortest tree that links them.
 */
export function resolveBuildPreset(tree: Pob2TreeData, preset: BuildPreset): ResolvedBuildPreset {
  const cls = tree.classes.find((c) => c.id === preset.classId);
  const asc = cls?.ascendancies.find((a) => a.id === preset.ascendancyId);
  const allocated = new Set<string>();
  const socketedJewels: Record<string, string> = {};
  const missingPassives: string[] = [];
  const missingAscendancy: string[] = [];

  if (cls && tree.nodes[cls.startNodeId]) {
    const classStartId = cls.startNodeId;
    allocated.add(classStartId);

    const mainIdsByName = new Map<string, string[]>();
    for (const [id, node] of Object.entries(tree.nodes)) {
      if (node.asc || (node.kind !== 'notable' && node.kind !== 'keystone')) continue;
      const ids = mainIdsByName.get(node.name);
      if (ids) ids.push(id);
      else mainIdsByName.set(node.name, [id]);
    }

    let remaining: string[] = [];
    for (const name of preset.passiveTargets) {
      if (mainIdsByName.has(name)) remaining.push(name);
      else missingPassives.push(name);
    }

    const shortestTo = (targetIds: string[]): string[] | null => {
      let best: string[] | null = null;
      for (const id of targetIds) {
        const path = findShortestPassivePath(tree, allocated, id, classStartId, null);
        if (path.length > 0 && (!best || path.length < best.length)) best = path;
      }
      return best;
    };

    while (remaining.length > 0) {
      let bestName: string | null = null;
      let bestPath: string[] | null = null;
      for (const name of remaining) {
        const path = shortestTo(mainIdsByName.get(name) ?? []);
        if (path && (!bestPath || path.length < bestPath.length)) {
          bestName = name;
          bestPath = path;
        }
      }
      if (!bestName || !bestPath) {
        missingPassives.push(...remaining);
        break;
      }
      for (const id of bestPath) allocated.add(id);
      const done = bestName;
      remaining = remaining.filter((name) => name !== done);
    }

    for (const jewelId of preset.jewelIds) {
      // A socket the paths above already crossed costs nothing, so it is filled before buying another.
      const crossed = tree.jewelSocketIds.find((id) => allocated.has(id) && !socketedJewels[id]);
      if (crossed) {
        socketedJewels[crossed] = jewelId;
        continue;
      }
      const path = shortestTo(tree.jewelSocketIds.filter((id) => !allocated.has(id)));
      if (!path || path.length > MAX_JEWEL_DETOUR) break;
      for (const id of path) allocated.add(id);
      socketedJewels[path[path.length - 1]] = jewelId;
    }

    const ascStartId = asc?.startNodeId ?? null;
    if (asc && ascStartId && tree.nodes[ascStartId]) {
      allocated.add(ascStartId);
      for (const name of preset.ascendancyTargets) {
        const targetId = Object.keys(tree.nodes).find(
          (id) => tree.nodes[id].asc === asc.name && tree.nodes[id].name === name,
        );
        const path = targetId ? findShortestPassivePath(tree, allocated, targetId, classStartId, ascStartId) : [];
        if (path.length === 0) {
          missingAscendancy.push(name);
          continue;
        }
        for (const id of path) allocated.add(id);
      }
    } else {
      missingAscendancy.push(...preset.ascendancyTargets);
    }
  } else {
    missingPassives.push(...preset.passiveTargets);
    missingAscendancy.push(...preset.ascendancyTargets);
  }

  let mainPointCount = 0;
  let ascendancyPointCount = 0;
  for (const id of allocated) {
    const node = tree.nodes[id];
    if (!node || node.kind === 'start' || node.kind === 'ascStart') continue;
    if (node.asc) ascendancyPointCount++;
    else mainPointCount++;
  }

  return {
    classFound: allocated.size > 0,
    state: {
      buildName: preset.nameKo,
      classId: preset.classId,
      ascendancyId: preset.ascendancyId,
      level: preset.level,
      rule10ZeroTreeCrit: true,
      rule10AllowDupSupports: true,
      allocatedNodeIds: [...allocated],
      socketedJewels,
      gear: structuredClone(preset.gear),
      skills: structuredClone(preset.skills),
      activeSkillSetupId: preset.activeSkillSetupId,
      enemyResPct: preset.enemyResPct,
      enemyLevel: 82,
    },
    missingPassives,
    missingAscendancy,
    mainPointCount,
    ascendancyPointCount,
  };
}
