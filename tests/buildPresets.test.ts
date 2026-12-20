import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILD_PRESETS, BUILD_RATING_LABELS } from '../src/data/buildPresets';
import { resolveClassTree } from '../src/engine/launchTreeClassOverrides';
import { validatePassiveAllocations } from '../src/engine/buildTreeExtras';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import { calculatePob2Build, isSocketableCompatibleWithSlot } from '../src/engine/pob2Engine';
import type { GearSlotId, Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../src/types/pob2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const tree: Pob2TreeData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8'));
const gems: Pob2GemsData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8'));
const socketables: Pob2SocketablesData = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8'),
);

const GEAR_SLOTS: GearSlotId[] = [
  'weapon',
  'offhand',
  'helmet',
  'body_armour',
  'gloves',
  'boots',
  'amulet',
  'ring_1',
  'ring_2',
  'belt',
];

const releaseTree: Pob2TreeData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2/1_0/poe2-tree.json'), 'utf8'));

const QUEST_PASSIVE_POINTS = 24;
const ASCENDANCY_POINTS = 8;

describe('build presets', () => {
  it('has unique ids and a rating from 1 to 5 for every axis', () => {
    const ids = BUILD_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const preset of BUILD_PRESETS) {
      for (const { key } of BUILD_RATING_LABELS) {
        expect(preset.ratings[key], `${preset.id} ${key}`).toBeGreaterThanOrEqual(1);
        expect(preset.ratings[key], `${preset.id} ${key}`).toBeLessThanOrEqual(5);
      }
    }
  });

  it('selects the shock effect on Threads of Chaos only in 1.0', () => {
    const preset = BUILD_PRESETS.find(p => p.id === 'chayula-twin-dreamer')!;
    const release = resolveBuildPreset(releaseTree, preset).state;
    expect(release.allocatedNodeIds).toContain('3781');
    expect(release.variantOverrides).toEqual({ '3781': '53592' });
    expect(resolveBuildPreset(tree, preset).state.variantOverrides).toBeUndefined();
  });

  for (const preset of BUILD_PRESETS) {
    describe(preset.id, () => {
      const resolved = resolveBuildPreset(tree, preset);
      const cls = tree.classes.find((c) => c.id === preset.classId);
      const asc = cls?.ascendancies.find((a) => a.id === preset.ascendancyId);

      it('names a class and ascendancy the tree has', () => {
        expect(cls).toBeDefined();
        expect(asc).toBeDefined();
      });

      it('uses only skill gems, support gems, runes and jewels the data has', () => {
        const activeIds = new Set(gems.activeSkills.map((g) => g.id));
        const supportIds = new Set(gems.supportGems.map((g) => g.id));
        const runeById = new Map(socketables.socketables.map((r) => [r.id, r]));
        const jewelIds = new Set(socketables.jewels.map((j) => j.id));

        const setupIds = preset.skills.map((s) => s.id);
        expect(new Set(setupIds).size).toBe(setupIds.length);
        expect(setupIds).toContain(preset.activeSkillSetupId);
        for (const setup of preset.skills) {
          expect(activeIds.has(setup.activeSkillId), `${setup.id} ${setup.activeSkillId}`).toBe(true);
          expect(setup.supportIds.length).toBeLessThanOrEqual(setup.linkSockets - 1);
          for (const id of setup.supportIds) expect(supportIds.has(id), `${setup.id} ${id}`).toBe(true);
        }

        expect(Object.keys(preset.gear).sort()).toEqual([...GEAR_SLOTS].sort());
        for (const slotId of GEAR_SLOTS) {
          const slot = preset.gear[slotId];
          expect(slot.slotId).toBe(slotId);
          for (const runeId of slot.socketedIds) {
            const rune = runeById.get(runeId);
            expect(rune, `${slotId} ${runeId}`).toBeDefined();
            if (rune) expect(isSocketableCompatibleWithSlot(rune, slot), `${slotId} ${runeId}`).toBe(true);
          }
        }
        for (const id of preset.jewelIds) expect(jewelIds.has(id), id).toBe(true);
      });

      it.each([tree, releaseTree])('allocates all targets and jewels on playable paths in $version', raw => {
        const graph = resolveClassTree(raw, preset.classId, preset.ascendancyId);
        const result = resolveBuildPreset(graph, preset);
        expect(result.missingPassives).toEqual([]);
        expect(result.missingAscendancy).toEqual([]);
        expect(result.classFound).toBe(true);
        expect(result.mainPointCount).toBeGreaterThan(40);
        expect(result.mainPointCount).toBeLessThanOrEqual(preset.level - 1 + QUEST_PASSIVE_POINTS);
        expect(result.ascendancyPointCount).toBeLessThanOrEqual(ASCENDANCY_POINTS);
        expect(Object.keys(result.state.socketedJewels)).toHaveLength(preset.jewelIds.length);
        expect(validatePassiveAllocations(graph, result.state, { ordinaryPoints: preset.level - 1 + QUEST_PASSIVE_POINTS })).toEqual([]);
        for (const id of result.state.allocatedNodeIds) {
          const node = graph.nodes[id];
          expect(node.isOnlyImage, id).not.toBe(true);
          if (node.choiceEffects?.length) {
            expect(node.choiceEffects.map(choice => choice.id)).toContain(result.state.variantOverrides?.[id]);
          }
        }
      });

      it('fills a jewel socket its paths cross before paying for a dead-end one', () => {
        const allocated = new Set(resolved.state.allocatedNodeIds);
        const sockets = tree.jewelSocketIds.filter((id) => allocated.has(id));
        const emptySockets = sockets.filter((id) => !resolved.state.socketedJewels[id]);
        const deadEndSocketed = Object.keys(resolved.state.socketedJewels).filter(
          (id) => tree.nodes[id].adj.filter((next) => allocated.has(next)).length === 1,
        );
        if (emptySockets.length > 0) expect(deadEndSocketed).toEqual([]);
      });

      it('allocates one connected tree with no keystone it did not ask for', () => {
        const allocated = new Set(resolved.state.allocatedNodeIds);
        const seeds = [cls?.startNodeId, asc?.startNodeId].filter((id): id is string => Boolean(id));
        const seen = new Set(seeds);
        const queue = [...seeds];
        while (queue.length > 0) {
          const id = queue.pop() as string;
          for (const next of tree.nodes[id].adj) {
            if (!allocated.has(next) || seen.has(next)) continue;
            if (Boolean(tree.nodes[next].asc) !== Boolean(tree.nodes[id].asc)) continue;
            seen.add(next);
            queue.push(next);
          }
        }
        expect(seen.size).toBe(allocated.size);

        for (const id of allocated) {
          const node = tree.nodes[id];
          if (node.kind === 'keystone') expect(preset.passiveTargets).toContain(node.name);
          if (node.kind === 'start') expect(id).toBe(cls?.startNodeId);
        }
      });

      it('caps elemental resistances, fits its spirit and deals damage in the simulator', () => {
        const report = calculatePob2Build(tree, gems, socketables, resolved.state);
        expect(Number.isFinite(report.effectiveDps)).toBe(true);
        expect(report.effectiveDps).toBeGreaterThan(0);
        expect(report.eleResPct).toBeGreaterThanOrEqual(75);
        expect(report.chaosResPct).toBeGreaterThanOrEqual(40);
        expect(report.freeSpirit).toBeGreaterThanOrEqual(0);
        const hasCi = resolved.state.allocatedNodeIds.some((id) =>
          tree.nodes[id]?.stats.some((s) => /^maximum life is 1$/i.test(s)),
        );
        if (hasCi) {
          expect(report.totalLife).toBe(1);
          expect(report.chaosResPct).toBe(100);
          expect(report.totalEs).toBeGreaterThan(2500);
        } else {
          expect(report.totalLife).toBeGreaterThan(1500);
        }
      });

      it('has a leveling guide that covers level 1 to its target level without gaps', () => {
        const intervals = preset.guide.level_intervals;
        expect(intervals[0].min_level).toBe(1);
        expect(intervals[intervals.length - 1].max_level).toBe(preset.level);
        for (let i = 1; i < intervals.length; i++) {
          expect(intervals[i].min_level).toBe(intervals[i - 1].max_level + 1);
        }
        expect(preset.guide.class).toBe(preset.classId);
        expect(preset.guide.ascendancy).toBe(preset.ascendancyId);
      });
    });
  }
});
