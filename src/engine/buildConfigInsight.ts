import type { Pob2BuildState, Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../types/pob2';
import { resolveBuildConfig } from './buildConfigEngine';
import { calculatePob2Build } from './pob2Engine';

/**
 * The custom lines that change no number of this build: a line the calculator cannot read, a line
 * for another kind of skill, or a line whose condition is off. Each line costs one full
 * calculation, so call this only where the result is shown.
 */
export function findCustomLinesWithoutEffect(
  tree: Pob2TreeData,
  gems: Pob2GemsData,
  socketables: Pob2SocketablesData,
  state: Pob2BuildState,
): string[] {
  const config = resolveBuildConfig(state.config);
  if (config.customModLines.length === 0) return [];
  // The skipped-line count goes up for a line whose condition is off, and that line still changes no number.
  const digest = (lines: string[]) =>
    JSON.stringify({
      ...calculatePob2Build(tree, gems, socketables, { ...state, config: { ...config, customModLines: lines } }),
      conditionalLinesSkipped: 0,
    });
  const withAll = digest(config.customModLines);
  return config.customModLines.filter((_, index) => digest(config.customModLines.filter((__, other) => other !== index)) === withAll);
}
