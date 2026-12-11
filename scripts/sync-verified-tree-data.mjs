#!/usr/bin/env node
/**
 * Generate the small, runtime-oriented tree data sets whose upstream sources are
 * pinned independently from the bundled Path of Building checkout.
 *
 * Usage:
 *   node scripts/sync-verified-tree-data.mjs
 *   node scripts/sync-verified-tree-data.mjs --verify
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'src', 'data');

export const GGG_TREE_1_0 = {
  commit: '73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18',
  gameVersion: '1.0.0', nodeCount: 5422, recipeCount: 960,
};
const BUNDLED_ANOINT_SOURCE = {
  commit: 'bd87e6512c92b868542eddfb1ba4ea8b6dc2da36',
  gameVersion: '0.5.5', nodeCount: 4912, recipeCount: 875,
};
export const GGG_TREE_COMMIT = BUNDLED_ANOINT_SOURCE.commit;
export const GGG_TREE_URL = `https://raw.githubusercontent.com/grindinggear/poe2-skilltree-export/${GGG_TREE_COMMIT}/data.json`;
export const ATLAS_URL = 'https://data.exiledata.dev/poe2/1.0.0.1/passive_skill_trees/Atlas.min.json';
const EXILEDATA_ATLAS = {
  version: '1.0.0.1',
  sourceSha256: '6a066759b4ccb1152300ce3ed9842e5f7e73c1ebc811da168dc8adbd08f2af54',
  artifactSha256: 'ef5198bd8d498a252b43c4a930b9817a95fe3944f6f10a3582e3805e94855bec',
  manifestSha256: '612865107b852d234889072c6e42c760f16acfb19c3757f26ef64577462d5fd0',
};

const OUTPUTS = {
  anoints: path.join(OUT_DIR, 'poe2AnointSource.json'),
  atlas: path.join(OUT_DIR, 'poe2AtlasSource.json'),
};

async function fetchJson(url) {
  const response = await fetch(url, { headers: { 'user-agent': 'poe2helper-source-sync' } });
  if (!response.ok) throw new Error(`Failed to fetch ${url} (${response.status})`);
  return response.json();
}

async function fetchPinnedJson(url, expectedSha256) {
  const response = await fetch(url, { headers: { 'user-agent': 'poe2helper-source-sync' } });
  if (!response.ok) throw new Error(`Failed to fetch ${url} (${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expectedSha256) throw new Error(`Source checksum mismatch: ${url} (${actual})`);
  return JSON.parse(bytes);
}

export function buildAnointSource(source, pin = BUNDLED_ANOINT_SOURCE) {
  const nodes = {};
  let recipeCount = 0;
  for (const [numericId, node] of Object.entries(source.nodes ?? {})) {
    if (!/^\d+$/.test(numericId) || typeof node?.id !== 'string' || !node.id) continue;
    const recipe = Array.isArray(node.recipe) && node.recipe.length === 3
      ? node.recipe.map(String)
      : undefined;
    if (recipe) recipeCount += 1;
    nodes[numericId] = recipe ? { passiveId: node.id, recipe } : { passiveId: node.id };
  }
  if (Object.keys(nodes).length !== pin.nodeCount || recipeCount !== pin.recipeCount) {
    throw new Error(`Unexpected GGG tree shape: ${Object.keys(nodes).length} nodes, ${recipeCount} recipes`);
  }
  return {
    source: `https://raw.githubusercontent.com/grindinggear/poe2-skilltree-export/${pin.commit}/data.json`,
    commit: pin.commit,
    gameVersion: pin.gameVersion,
    nodeCount: Object.keys(nodes).length,
    recipeCount,
    nodes,
  };
}

function buildUndirectedAdjacency(groups) {
  const adjacency = new Map();
  for (const group of Object.values(groups ?? {})) {
    for (const passive of group.passives ?? []) {
      const from = String(passive.hash);
      if (!adjacency.has(from)) adjacency.set(from, new Set());
      for (const rawTarget of passive.connections ?? []) {
        const target = String(rawTarget);
        if (!adjacency.has(target)) adjacency.set(target, new Set());
        adjacency.get(from).add(target);
        adjacency.get(target).add(from);
      }
    }
  }
  return adjacency;
}

const BRANCH_BY_ROOT = {
  '25703': 'atlas',
  '18887': 'ritual',
  '5477': 'breach',
  '30679': 'delirium',
  '63227': 'abyss',
  '14255': 'incursion',
  '25844': 'expedition',
};

export function buildAtlasSource(source) {
  const passives = source.passives ?? {};
  const rootIds = (source.roots ?? []).map(String);
  const adjacency = buildUndirectedAdjacency(source.groups);
  const branchById = new Map();

  for (const rootId of rootIds) {
    const branch = BRANCH_BY_ROOT[rootId];
    if (!branch) throw new Error(`Unexpected Atlas root ${rootId}`);
    const queue = [rootId];
    branchById.set(rootId, branch);
    for (let i = 0; i < queue.length; i += 1) {
      for (const next of adjacency.get(queue[i]) ?? []) {
        const existing = branchById.get(next);
        if (existing && existing !== branch) throw new Error(`Atlas components overlap at ${next}`);
        if (!existing) {
          branchById.set(next, branch);
          queue.push(next);
        }
      }
    }
  }

  const nodes = {};
  for (const [rawId, passive] of Object.entries(passives)) {
    const id = String(rawId);
    const branch = branchById.get(id) ?? (passive.is_icon_only ? (passive.atlas_subtree?.id?.toLowerCase() || 'atlas') : null);
    if (!branch) throw new Error(`Atlas passive ${id} is not connected to a source root`);
    nodes[id] = {
      gameId: passive.id,
      name: passive.name,
      branch,
      kind: passive.is_atlas_root
        ? 'root'
        : passive.is_keystone
          ? 'keystone'
          : passive.is_notable
            ? 'notable'
            : passive.is_icon_only
              ? 'icon'
              : 'small',
      stats: Array.isArray(passive.stat_text) ? passive.stat_text.map(String) : [],
      adj: [...(adjacency.get(id) ?? [])].sort((a, b) => Number(a) - Number(b)),
    };
  }

  const edgeCount = [...adjacency.entries()].reduce((sum, [, next]) => sum + next.size, 0) / 2;
  if (Object.keys(nodes).length !== 281 || rootIds.length !== 7 || edgeCount !== 300) {
    throw new Error(`Unexpected Atlas shape: ${Object.keys(nodes).length} nodes, ${rootIds.length} roots, ${edgeCount} edges`);
  }
  return {
    source: 'https://data.exiledata.dev/poe2/1.0.0.1/poe2-1.0.0.1.zip#passive_skill_trees/Atlas.min.json',
    manifest: 'https://data.exiledata.dev/poe2/1.0.0.1/manifest.json',
    artifactSha256: EXILEDATA_ATLAS.artifactSha256,
    manifestSha256: EXILEDATA_ATLAS.manifestSha256,
    sourceSha256: EXILEDATA_ATLAS.sourceSha256,
    gameVersion: EXILEDATA_ATLAS.version,
    nodeCount: Object.keys(nodes).length,
    edgeCount,
    rootIds,
    nodes,
  };
}

function serialize(value) {
  return `${JSON.stringify(value)}\n`;
}

async function main() {
  const [gggTree, atlas] = await Promise.all([
    fetchJson(GGG_TREE_URL),
    fetchPinnedJson(ATLAS_URL, EXILEDATA_ATLAS.sourceSha256),
  ]);
  const generated = {
    anoints: serialize(buildAnointSource(gggTree)),
    atlas: serialize(buildAtlasSource(atlas)),
  };
  if (process.argv.includes('--verify')) {
    const mismatches = Object.entries(OUTPUTS).filter(([key, output]) =>
      !fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== generated[key],
    );
    if (mismatches.length) {
      for (const [, output] of mismatches) console.error(`out of date: ${path.relative(ROOT, output)}`);
      process.exitCode = 1;
      return;
    }
    console.log(`verified pinned tree data: ${path.relative(ROOT, OUTPUTS.anoints)}, ${path.relative(ROOT, OUTPUTS.atlas)}`);
    return;
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const [key, output] of Object.entries(OUTPUTS)) fs.writeFileSync(output, generated[key], 'utf8');
  console.log(`wrote ${path.relative(ROOT, OUTPUTS.anoints)} and ${path.relative(ROOT, OUTPUTS.atlas)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
