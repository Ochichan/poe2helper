import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { computeFullTreeNodeHeatmap } from '../src/engine/pob2Engine';
import { passiveMatcher, searchPassiveTree } from '../src/engine/passiveSearch';
import { prepareTreeRenderCache } from '../src/engine/passiveTreeRender';
import type { Pob2TreeData } from '../src/types/pob2';

const tree: Pob2TreeData = JSON.parse(readFileSync('public/data/pob2/1_0/poe2-tree.json', 'utf8'));
const names = JSON.parse(readFileSync('public/data/poe2-launch-node-names-ko.json', 'utf8'));
tree.launchNamesKo = names;
for (const node of Object.values(tree.nodes)) if (node.officialPassiveId) node.nameKo = names[node.officialPassiveId];

it('finds the same CI on the canvas and in the results without matching incidental substrings', () => {
  for (const q of ['CI', ' ci ', '카오스면역', 'Chaos Inoculation', '#56349', 'passive_keystone_chaos_inoculation']) {
    const results = searchPassiveTree(tree, q, 'main', 'Infernalist');
    expect(results.matches[0].id).toBe('56349');
    if (q.trim().toLowerCase() === 'ci') expect(results.matches).toHaveLength(1);
    expect(prepareTreeRenderCache(tree, 'main', 'Infernalist').visibleNodes.filter(passiveMatcher(q)).map(n => n.id).sort())
      .toEqual(results.matches.map(n => n.id).sort());
  }
});

it('offers the right tree or explains the ascendancy without changing the build', () => {
  expect(searchPassiveTree(tree, 'CI', 'ascendancy', 'Infernalist').jump?.id).toBe('56349');
  for (const q of ['화염술의 맹약', '화염술사의 계약', 'Pyromantic Pact', '#34419']) {
    expect(searchPassiveTree(tree, q, 'main', 'Infernalist').jump?.id).toBe('34419');
    const other = searchPassiveTree(tree, q, 'main', 'Lich');
    expect(other.jump).toBeUndefined();
    expect(other.hint).toContain('인퍼널리스트');
  }
});

it('directs a hidden branch to its parent until that branch is selected', () => {
  const hidden = searchPassiveTree(tree, '#52449', 'ascendancy', 'Master at Arms', { 635: '19993' });
  expect(hidden.matches).toEqual([]);
  expect(hidden.jump?.id).toBe('635');
  const visible = searchPassiveTree(tree, '#52449', 'ascendancy', 'Master at Arms', { 635: '19007' });
  expect(visible.matches.map(n => n.id)).toEqual(['52449']);
});

it('only submits visible Warband passives as candidates for the precise sweep', () => {
  const read = (part: string) => JSON.parse(readFileSync(`public/data/pob2/1_0/poe2-${part}.json`, 'utf8'));
  const gems = read('gems'), socketables = read('socketables');
  const candidates = ['36093', '52449', '40578', '2349'];
  for (const [i, choice] of ['', '19007', '19993', '20051'].entries()) {
    const state = {
      ...createInitialPob2State(), classId: 'Duelist', ascendancyId: 'Master at Arms',
      allocatedNodeIds: ['635'], variantOverrides: choice ? { 635: choice } : undefined,
    };
    const sweep = computeFullTreeNodeHeatmap(tree, gems, socketables, state);
    expect(candidates.filter(id => sweep.getNode(id))).toEqual([candidates[i]]);
  }
});

it('distinguishes all anoint-only passives from an unknown node', () => {
  const recipes = Object.values(tree.launchAnoints!).filter(a => !a.inGraph);
  expect(recipes).toHaveLength(18);
  for (const a of recipes) {
    expect(searchPassiveTree(tree, '#' + a.nodeId, 'main', 'Lich').hint).toContain('성유 전용');
  }
  expect(searchPassiveTree(tree, '#999999', 'main', 'Lich').hint).toContain('트리 1.0');
});
