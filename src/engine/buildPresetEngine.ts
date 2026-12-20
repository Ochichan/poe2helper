import { resolveClassTree } from './launchTreeClassOverrides';
import type { BuildPreset } from '../data/buildPresets';
import { createAppStartupPob2State } from '../data/pob2Defaults';
import type { Pob2BuildState, Pob2TreeData } from '../types/pob2';
import { findShortestPassivePath } from './pob2Engine';
import { emptyGearSlot } from './pobItemText';

export interface ResolvedBuildPreset {
  classFound: boolean;
  state: Pob2BuildState;
  missingPassives: string[];
  missingAscendancy: string[];
  mainPointCount: number;
  ascendancyPointCount: number;
}

const MAX_JEWEL_DETOUR = 10;

/** An editable first skill group keeps a new build valid before the player picks a gem. */
export function createBlankWorkstationBuild(tree: Pob2TreeData, classId: string): Pob2BuildState {
  const base = createAppStartupPob2State();
  const cls = tree.classes.find(entry => entry.id === classId) ?? tree.classes[0];
  const release = tree.version === '1_0';
  for (const { slotId, runeSlotKeys } of Object.values(base.gear)) base.gear[slotId] = emptyGearSlot(slotId, runeSlotKeys);
  return {
    ...base, buildName: '새 빌드', classId: cls.id, ascendancyId: '', level: 1, enemyLevel: 1, enemyResPct: 0,
    treeVersion: tree.version, patchMode: release ? '1.0' : '0.5',
    rule10ZeroTreeCrit: release, rule10AllowDupSupports: !release,
    allocatedNodeIds: [cls.startNodeId], activeSkillSetupId: 'skill-1',
    skills: [{ id: 'skill-1', nameKo: '스킬 선택', activeSkillId: '', enabled: true, gemLevel: 1, quality: 0, linkSockets: 2, supportIds: [] }],
  };
}

export type PresetRoute = 'nearest' | 'listed' | 'reverse';

/** The coach can try different target orders without changing normal preset imports. */
export function resolveBuildPreset(
  tree: Pob2TreeData, preset: BuildPreset, route: PresetRoute = 'nearest',
): ResolvedBuildPreset {
  tree = resolveClassTree(tree, preset.classId, preset.ascendancyId);
  const cls = tree.classes.find((c) => c.id === preset.classId);
  const asc = cls?.ascendancies.find((a) => a.id === preset.ascendancyId);
  const legacy = tree.version === '0_5';
  const mainTargets = preset.passiveTargets.map(name => legacy ? preset.legacyPassiveReplacements?.[name] ?? name : name);
  const ascTargets = legacy ? preset.legacyAscendancyTargets ?? preset.ascendancyTargets : preset.ascendancyTargets;
  const variantOverrides: Record<string, string> = {};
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
    for (const name of mainTargets) {
      if (mainIdsByName.has(name)) remaining.push(name);
      else missingPassives.push(name);
    }

    if (route === 'reverse') remaining.reverse();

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
          if (route !== 'nearest') break;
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
      // Fill already-allocated empty sockets before detouring.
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
      for (const name of ascTargets) {
        const targetId = Object.keys(tree.nodes).find(
          (id) => tree.nodes[id].asc === asc.name && tree.nodes[id].name === name,
        );
        const path = targetId ? findShortestPassivePath(tree, allocated, targetId, classStartId, ascStartId) : [];
        const choice = !legacy && preset.ascendancyChoices?.[name];
        const effect = targetId && tree.nodes[targetId].choiceEffects?.find(option => option.name === choice);
        if (path.length === 0 || !targetId || (choice && !effect)) {
          missingAscendancy.push(name);
          continue;
        }
        for (const id of path) allocated.add(id);
        if (effect) variantOverrides[targetId] = effect.id;
      }
    } else {
      missingAscendancy.push(...ascTargets);
    }
  } else {
    missingPassives.push(...mainTargets);
    missingAscendancy.push(...ascTargets);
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
      ...(tree.version === '1_0' ? { treeVersion: '1_0', patchMode: '1.0' as const } : {}),
      classId: preset.classId,
      ascendancyId: preset.ascendancyId,
      level: preset.level,
      rule10ZeroTreeCrit: true,
      rule10AllowDupSupports: false,
      allocatedNodeIds: [...allocated],
      ...(Object.keys(variantOverrides).length ? { variantOverrides } : {}),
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
