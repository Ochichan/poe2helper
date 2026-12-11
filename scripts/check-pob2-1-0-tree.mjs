// Read-only rehearsal against the GGG release and an immutable PoB2 tree.
import assert from 'node:assert/strict';
import { buildCodecClasses, compactTree, readPobTreeLua, resolvePob2Source } from './sync-pob2-data.mjs';
import { buildAnointSource, GGG_TREE_1_0 } from './sync-verified-tree-data.mjs';

const pob = resolvePob2Source({
  repo: 'PathOfBuildingCommunity/PathOfBuilding-PoE2', commit: '8522a8184509b53a9813fe296f57e9b6875925e1',
});
async function raw(repo, commit, file) {
  const url = `https://raw.githubusercontent.com/${repo}/${commit}/${file}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
  return response.text();
}

const [gggJson, treeLua] = await Promise.all([
  raw('grindinggear/poe2-skilltree-export', GGG_TREE_1_0.commit, 'data.json'),
  raw(pob.repo, pob.commit, 'src/TreeData/1_0/tree.lua'),
]);
const official = JSON.parse(gggJson);
const anoints = buildAnointSource(official, GGG_TREE_1_0);
const parsed = readPobTreeLua(treeLua);
const registry = buildCodecClasses(parsed, '1_0');
const tree = compactTree(parsed, '1_0');

for (const name of ['Duelist', 'Shadow']) {
  const classIndex = official.classes.findIndex(cls => cls.name === name);
  const cls = tree.classes.find(cls => cls.name === name);
  assert.ok(cls && official.nodes[cls.startNodeId]?.classStartIndex.includes(classIndex), name);
  const xml = registry.classes[name];
  assert.equal(xml.id, classIndex, name);
  for (const asc of official.classes[classIndex].ascendancies) {
    if (!asc.name) continue; // The preview reserves an unnamed third slot.
    const start = cls.ascendancies.find(a => a.name === asc.name)?.startNodeId;
    assert.equal(official.nodes[start]?.ascendancyId, asc.id, asc.name);
    assert.ok(official.nodes[start].isAscendancyStart, asc.name);
    assert.equal(xml.ascendancies[asc.name]?.internalId, asc.id, asc.name);
    assert.equal(xml.ascendancies[asc.name].index, official.classes[classIndex].ascendancies.indexOf(asc) + 1, asc.name);
  }
}

const pair = (a, b) => a < b ? a + ':' + b : b + ':' + a;
const visual = new Map(tree.edges.map(edge => [pair(edge[0], edge[1]), edge]));
const expectedVisual = new Set();
let links = 0, curves = 0;
for (const [id, entry] of Object.entries(anoints.nodes)) {
  assert.ok(Object.hasOwn(parsed.nodes, id), `Missing PoB passive ${id} (${entry.passiveId})`);
  const node = official.nodes[id];
  for (const to of node.out ?? []) {
    if (to === id || !anoints.nodes[to]) continue; // Self-links and unnamed proxies are not navigable.
    const fromNode = tree.nodes[id], toNode = tree.nodes[to];
    assert.ok(fromNode?.adj.includes(to) && toNode?.adj.includes(id), `Missing link ${id} -> ${to}`);
    links++;
    if (fromNode.asc !== toNode.asc) continue;
    const key = pair(id, to);
    expectedVisual.add(key);
    const edge = visual.get(key);
    assert.ok(edge, `Missing visible edge ${key}`);
    const arc = node.connections?.find(c => c.to === to);
    if (!arc) continue;
    if (arc.orbitX == null && arc.orbitY == null) {
      assert.equal(edge.length, 2, `Expected straight connector ${key}`);
      continue;
    }
    const target = official.nodes[to];
    const cross = (node.x - arc.orbitX) * (target.y - arc.orbitY)
      - (node.y - arc.orbitY) * (target.x - arc.orbitX);
    const sign = (cross > 0 ? -1 : 1) * (edge[0] === id ? 1 : -1);
    assert.equal(edge[2], 0, key);
    assert.equal(edge[3], sign * (arc.orbit + 1), `Incorrect arc ${key}`);
    curves++;
  }
}
assert.equal(tree.edges.length, expectedVisual.size, 'Unexpected visible edges');
console.log(`GGG ${GGG_TREE_1_0.commit}: ${anoints.nodeCount} passive IDs, ${anoints.recipeCount} recipes`);
console.log(`PoB2 ${pob.repo}@${pob.commit}: ${Object.keys(tree.nodes).length} displayed nodes, ${links} links, ${tree.edges.length} visible edges, ${curves} signed arcs, Duelist/Shadow starts and XML IDs verified`);
