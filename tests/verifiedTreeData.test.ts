import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { encodePob2BuildCode, decodePob2BuildCode } from '../src/engine/pob2Engine';
import atlasSource from '../src/data/poe2AtlasSource.json';
import anointSource from '../src/data/poe2AnointSource.json';
import {
  LEGACY_ATLAS_ID_MAP,
  POE2_ATLAS_NODES,
  migrateAtlasNodeIds,
  summarizeAtlasBonuses,
  tryToggleAtlasNodeWithDeps,
} from '../src/data/poe2AtlasTree';
import {
  ANOINT_SOURCE,
  getAnointRecipeForNode,
  getOfficialPassiveIdForNode,
} from '../src/engine/buildTreeExtras';

describe('pinned GGG anoint source', () => {
  it('preserves exact ingredient IDs and ordering without synthesizing missing recipes', () => {
    expect(ANOINT_SOURCE.commit).toBe('bd87e6512c92b868542eddfb1ba4ea8b6dc2da36');
    expect(anointSource.recipeCount).toBe(875);
    expect(getOfficialPassiveIdForNode('23630')).toBe('ignite_mitigation13');
    expect(getAnointRecipeForNode('23630')).toEqual([
      'ConcentratedLiquidSuffering',
      'LiquidDespair',
      'ConcentratedLiquidFear',
    ]);
    expect(getAnointRecipeForNode('not-a-source-node')).toBeNull();
  });
});

describe('pinned ExileData 1.0.0.1 Atlas graph', () => {
  it('contains the complete source graph and only exposes allocatable named nodes', () => {
    expect(atlasSource.artifactSha256).toBe('ef5198bd8d498a252b43c4a930b9817a95fe3944f6f10a3582e3805e94855bec');
    expect(atlasSource.sourceSha256).toBe('6a066759b4ccb1152300ce3ed9842e5f7e73c1ebc811da168dc8adbd08f2af54');
    expect(atlasSource.nodeCount).toBe(281);
    expect(atlasSource.edgeCount).toBe(300);
    expect(atlasSource.rootIds).toHaveLength(7);
    expect(POE2_ATLAS_NODES).toHaveLength(274);

    for (const [id, node] of Object.entries(atlasSource.nodes)) {
      for (const adjacent of node.adj) {
        expect(atlasSource.nodes[adjacent as keyof typeof atlasSource.nodes]?.adj).toContain(id);
      }
    }
  });

  it('allocates a real root-connected path and prunes descendants after an edge is broken', () => {
    const target = POE2_ATLAS_NODES.find((node) => tryToggleAtlasNodeWithDeps([], node.id).addedIds.length >= 4)!;
    const allocated = tryToggleAtlasNodeWithDeps([], target.id);
    expect(allocated.changed).toBe(true);
    expect(allocated.addedIds).toContain(target.id);
    expect(summarizeAtlasBonuses(allocated.next).totalPoints).toBe(allocated.addedIds.length);

    const rootAdjacent = allocated.addedIds[allocated.addedIds.length - 1];
    const pruned = tryToggleAtlasNodeWithDeps(allocated.next, rootAdjacent);
    expect(pruned.removedIds).toContain(target.id);
    expect(pruned.next).not.toContain(target.id);
  });

  it('round-trips all allocatable nodes through the shared-build codec together with legacy IDs', () => {
    const retired = Array.from({ length: 200 }, (_, n) => 'retired-' + n);
    let selection = retired;
    for (const node of POE2_ATLAS_NODES) {
      if (!selection.includes(node.id)) selection = tryToggleAtlasNodeWithDeps(selection, node.id).next;
    }
    const state = { ...createAppStartupPob2State(), atlasNodeIds: selection };
    expect(selection).toHaveLength(retired.length + POE2_ATLAS_NODES.length);
    expect(decodePob2BuildCode(encodePob2BuildCode(state))?.atlasNodeIds).toEqual(selection);
    expect(decodePob2BuildCode(encodePob2BuildCode({ ...state, atlasNodeIds: [...selection, 'one-too-many'] }))).toBeNull();
  });

  it('migrates only exact legacy matches and preserves unsupported saved IDs for recovery', () => {
    expect(LEGACY_ATLAS_ID_MAP['at-ritual-reroll']).toBe('62548');
    const migration = migrateAtlasNodeIds(['at-ritual-reroll', 'at-boss-pinnacle']);
    expect(migration.canonicalIds).toContain('62548');
    expect(summarizeAtlasBonuses(['at-ritual-reroll']).totalPoints).toBeGreaterThan(1);
    expect(migration.unmappedLegacyIds).toEqual(['at-boss-pinnacle']);

    const toggled = tryToggleAtlasNodeWithDeps(['at-boss-pinnacle'], '62548');
    expect(toggled.next).toContain('at-boss-pinnacle');
    expect(toggled.next).toContain('62548');
  });
});
