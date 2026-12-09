import fs from 'node:fs';
import path from 'node:path';
import { BUILD_PRESETS } from '../../src/data/buildPresets';
import { createInitialPob2State } from '../../src/data/pob2Defaults';
import { resolveBuildPreset } from '../../src/engine/buildPresetEngine';
import { buildInitialAllocatedNodesForClass, calculatePob2Build } from '../../src/engine/pob2Engine';
import type { Pob2BuildState } from '../../src/types/pob2';
import { legacyReportDigest } from './legacyReportDigest';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8'));

/** The builds whose numbers `tests/fixtures/buildLegacyGolden.json` pins: the default build twice and every preset. */
export function legacyGoldenStates(): Record<string, Pob2BuildState> {
  const tree = read('poe2-tree.json');
  const initial = createInitialPob2State();
  const starter = buildInitialAllocatedNodesForClass(tree, initial.classId, initial.ascendancyId);
  const states: Record<string, Pob2BuildState> = {
    'initial:empty-tree': initial,
    'initial:starter-tree': { ...initial, allocatedNodeIds: starter.allocatedNodeIds },
  };
  for (const preset of BUILD_PRESETS) states[`preset:${preset.id}`] = resolveBuildPreset(tree, preset).state;
  return states;
}

/** Runs the calculator over the golden builds. `edit` changes each build first. */
export function legacyGoldenCases(edit: (state: Pob2BuildState) => Pob2BuildState = (state) => state) {
  const tree = read('poe2-tree.json');
  const gems = read('poe2-gems.json');
  const socketables = read('poe2-socketables.json');
  return Object.fromEntries(
    Object.entries(legacyGoldenStates()).map(([name, state]) => [
      name,
      legacyReportDigest(calculatePob2Build(tree, gems, socketables, edit(state))),
    ]),
  );
}
