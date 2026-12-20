import { resolveClassTree } from './launchTreeClassOverrides';
import { calculatePob2Build } from './pob2Engine';
import { calculationVersionForPatchMode, type LoadedPob2Bundle, type Pob2CalculationVersion } from '../services/pob2DataLoader';
import type { Pob2BuildState, Pob2CalcReport } from '../types/pob2';

export type Pob2RuntimeBundles = Partial<Record<Pob2CalculationVersion, LoadedPob2Bundle>>;

type BundleCache = WeakMap<LoadedPob2Bundle['tree'], LoadedPob2Bundle>;
const resolvedBundles = new WeakMap<LoadedPob2Bundle, BundleCache>();

export function runtimeBundleForState(
  bundles: Pob2RuntimeBundles,
  state: Pick<Pob2BuildState, 'patchMode' | 'treeVersion' | 'classId' | 'ascendancyId'>,
): LoadedPob2Bundle | null {
  const bundle = bundles[calculationVersionForPatchMode(state.patchMode, state.treeVersion)];
  if (!bundle) return null;
  const tree = resolveClassTree(bundle.tree, state.classId, state.ascendancyId);
  if (tree === bundle.tree) return bundle;
  const cache: BundleCache = resolvedBundles.get(bundle) ?? new WeakMap();
  let resolved = cache.get(tree);
  if (!resolved) {
    resolved = { ...bundle, tree };
    cache.set(tree, resolved);
    resolvedBundles.set(bundle, cache);
  }
  return resolved;
}

export function calculatePob2BuildForRuntime(
  bundles: Pob2RuntimeBundles,
  state: Pob2BuildState,
): Pob2CalcReport | null {
  const bundle = runtimeBundleForState(bundles, state);
  return bundle ? calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state) : null;
}
