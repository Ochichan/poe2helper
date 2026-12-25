import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { getAnointRecipeForNode } from '../src/engine/buildTreeExtras';
import type { Pob2TreeData } from '../src/types/pob2';

const tree: Pob2TreeData = JSON.parse(readFileSync('public/data/pob2/1_0/poe2-tree.json', 'utf8'));
it('resolves the recipe for Blackfire Brew without borrowing legacy data', () => {
  expect(getAnointRecipeForNode('143', tree)).toEqual(['LiquidDisgust', 'DilutedLiquidIre', 'DilutedLiquidIre']);
  expect(getAnointRecipeForNode('143')).toBeNull();
});
it('matches the independent launch lookup for every allocatable main-tree notable', () => {
  const recipes = Object.values(tree.launchAnoints!).filter(r => r.inGraph && tree.nodes[r.nodeId]?.kind === 'notable' && !tree.nodes[r.nodeId].asc);
  expect(recipes).toHaveLength(944);
  expect(recipes.filter(r => !getAnointRecipeForNode(r.nodeId)).length).toBeGreaterThanOrEqual(100);
  for (const row of recipes) {
    expect(getAnointRecipeForNode(row.nodeId, tree), row.name).toEqual(row.recipe);
  }
  expect(getAnointRecipeForNode('57617', tree)).toBeNull();
  for (const row of Object.values(tree.launchAnoints!).filter(r => !r.inGraph)) {
    expect(getAnointRecipeForNode(row.nodeId, tree)).toBeNull();
  }
  const sample = recipes.find(r => getAnointRecipeForNode(r.nodeId))!;
  expect(getAnointRecipeForNode(sample.nodeId, { ...tree, nodes: {} })).toBeNull();
});
