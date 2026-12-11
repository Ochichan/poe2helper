import { calculatePob2Build } from './pob2Engine';
import { calculationVersionForPatchMode, type LoadedPob2Bundle, type Pob2CalculationVersion } from '../services/pob2DataLoader';
import type { Pob2BuildState, Pob2CalcReport } from '../types/pob2';

export type Pob2RuntimeBundles = Partial<Record<Pob2CalculationVersion, LoadedPob2Bundle>>;

export function runtimeBundleForState(
  bundles: Pob2RuntimeBundles,
  state: Pick<Pob2BuildState, 'patchMode' | 'treeVersion'>,
): LoadedPob2Bundle | null {
  return bundles[calculationVersionForPatchMode(state.patchMode, state.treeVersion)] ?? null;
}

export function calculatePob2BuildForRuntime(
  bundles: Pob2RuntimeBundles,
  state: Pob2BuildState,
): Pob2CalcReport | null {
  const bundle = runtimeBundleForState(bundles, state);
  return bundle ? calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state) : null;
}
