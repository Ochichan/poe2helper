import { resolveClassTree } from '../engine/launchTreeClassOverrides';
import { BUILD_PRESETS, type BuildPreset, type BuildRatingKey } from '../data/buildPresets';
import { resolveBuildPreset, type PresetRoute } from '../engine/buildPresetEngine';
import { calculatePassivePointUsage, validatePassiveAllocations } from '../engine/buildTreeExtras';
import type { Pob2TreeData } from '../types/pob2';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';

export const starterGoals = {
  easy: '쉽게 시작하기',
  survival: '덜 죽기',
  boss: '보스 잡기',
  mapping: '빠른 사냥',
} as const;
export type StarterGoal = keyof typeof starterGoals;
export const ratingOrder: Record<StarterGoal, BuildRatingKey[]> = {
  easy: ['ease', 'budget', 'survival'],
  survival: ['survival', 'budget'],
  boss: ['boss', 'survival', 'ease'],
  mapping: ['mapping', 'ease', 'budget'],
};
export const routeNames = { nearest: '가까운 목표부터', listed: '가이드 순서', reverse: '가이드 역순' } as const;
const routes = Object.keys(routeNames) as PresetRoute[];

export interface StarterCandidate {
  id: string;
  classKo: string;
  ascendancyKo: string;
  route: PresetRoute;
  costs: Partial<Record<PresetRoute, number>>;
  points: number;
  ascendancyPoints: number;
  missing: string[];
  firstTargets: string[];
}

export interface StarterSimulation {
  goal: StarterGoal;
  preferredClassKo?: string;
  candidates: StarterCandidate[];
  attempted: number;
  excluded: number;
}

export function simulateStarter(tree: Pob2TreeData, preset: BuildPreset): StarterCandidate | null {
  if (tree.version !== '1_0') throw new Error('스타터 비교에는 1.0 트리가 필요합니다.');
  tree = resolveClassTree(tree, preset.classId, preset.ascendancyId);
  const cls = tree.classes.find(c => c.id === preset.classId);
  const asc = cls?.ascendancies.find(a => a.id === preset.ascendancyId);
  if (!cls || !asc?.startNodeId || !tree.nodes[asc.startNodeId]) return null;
  const costs: StarterCandidate['costs'] = {};
  let best: StarterCandidate | null = null;
  for (const route of routes) {
    const resolved = resolveBuildPreset(tree, preset, route);
    const { state } = resolved;
    // The same endgame quest assumption as the tree editor. Never infer a player's earned points.
    if (!resolved.classFound || validatePassiveAllocations(tree, state, { ordinaryPoints: preset.level - 1 + 24 }).length) continue;
    const { ordinarySpent: points, ascendancySpent } = calculatePassivePointUsage(tree, state);
    const missing = [...resolved.missingPassives, ...resolved.missingAscendancy,
      ...preset.jewelIds.slice(Object.keys(state.socketedJewels).length)];
    const targets = state.allocatedNodeIds.map(id => tree.nodes[id])
      .filter(node => !node.asc && preset.passiveTargets.includes(node.name));
    if (!targets.length) continue;
    costs[route] = points;
    if (best && (missing.length > best.missing.length ||
      (missing.length === best.missing.length && points >= best.points))) continue;
    best = {
      id: preset.id, classKo: cls.nameKo, ascendancyKo: asc.nameKo, route, costs, points,
      ascendancyPoints: ascendancySpent, missing,
      firstTargets: targets.slice(0, 3).map(localizePoe2NodeNameKo),
    };
  }
  return best;
}

export function rankStarters(candidates: readonly StarterCandidate[], goal: StarterGoal) {
  const rating = (row: StarterCandidate) => BUILD_PRESETS.find(p => p.id === row.id)!.ratings;
  return [...candidates].sort((a, b) => {
    const x = rating(a), y = rating(b);
    if (!!a.missing.length !== !!b.missing.length) return a.missing.length ? 1 : -1;
    for (const key of ratingOrder[goal]) {
      if (x[key] !== y[key]) return y[key] - x[key];
    }
    return a.missing.length - b.missing.length || a.points - b.points;
  });
}

export async function simulateStarters(
  tree: Pob2TreeData, goal: StarterGoal, signal?: AbortSignal, progress?: (note: string) => void,
): Promise<StarterSimulation | null> {
  const candidates: StarterCandidate[] = [];
  for (const [index, preset] of BUILD_PRESETS.entries()) {
    if (signal?.aborted) return null;
    progress?.(`패시브 경로 비교 중 · ${index + 1}/${BUILD_PRESETS.length}`);
    // Yield between presets so the chat can paint progress and process cancellation.
    await new Promise(resolve => setTimeout(resolve, 0));
    if (signal?.aborted) return null;
    const candidate = simulateStarter(tree, preset);
    if (candidate) candidates.push(candidate);
  }
  return { candidates: rankStarters(candidates, goal), goal,
    attempted: routes.length * BUILD_PRESETS.length, excluded: BUILD_PRESETS.length - candidates.length };
}
