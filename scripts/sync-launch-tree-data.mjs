#!/usr/bin/env node
/**
 * Build the read-only 1.0 launch tree used by PatchTreePreview.
 *
 * This intentionally does not replace public/data/poe2-tree.json: that file is
 * still the calculator/input tree pinned by src-tauri/pob2/PIN.json.
 *
 * Usage:
 *   node scripts/sync-launch-tree-data.mjs
 *   node scripts/sync-launch-tree-data.mjs --verify
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildLaunchTreeClassOverrides,
  formatLaunchTreeClassOverrides,
  validatePinnedLaunchTreeClassOverrides,
} from './launch-tree-class-overrides.mjs';
import { compactTree, readPobTreeLua } from './sync-pob2-data.mjs';
import { buildAnointSource, GGG_TREE_1_0 } from './sync-verified-tree-data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'public', 'data', 'poe2-tree-1-0.json');
const OVERRIDES_OUTPUT = path.join(ROOT, 'src', 'data', 'launchTreeClassOverrides.json');

export const POB2_TREE_1_0 = {
  repo: 'PathOfBuildingCommunity/PathOfBuilding-PoE2',
  commit: 'cce19dded62c037ef570ebbcb7080dc18adb83cb',
  treeVersion: '1_0',
};

function rawUrl(repo, commit, file) {
  return `https://raw.githubusercontent.com/${repo}/${commit}/${file}`;
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { 'user-agent': 'poe2helper-launch-tree-sync' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Failed to fetch ${url} (${response.status})`);
  return response.text();
}

function readableText(value) {
  return String(value)
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/<underline>\{([^}]+)\}(?:<\/underline>)?/g, '$1')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

function compactChoiceEffects(node, pobNode) {
  if (!Array.isArray(node.variantEffects)) return undefined;
  const options = Object.values(pobNode.options ?? {});
  if (options.length !== node.variantEffects.length) throw new Error(`Choice count differs for ${node.id}`);
  const effects = node.variantEffects.map((effect, i) => {
    const option = options[i];
    if (String(option.effectId) !== String(effect.effect) || !option.name) {
      throw new Error(`Choice ID differs for ${node.id} at option ${i + 1}`);
    }
    const stats = Array.isArray(effect.stats) ? effect.stats.map(readableText).filter(Boolean) : [];
    const grantedSkill = effect.grantedSkill?.name || effect.grantedSkill?.typeLine;
    const grantedSkillProperties = (effect.grantedSkill?.properties ?? []).map((property) => {
      const name = readableText(property.name ?? '');
      const values = (property.values ?? []).map((value) => readableText(Array.isArray(value) ? value[0] : value)).filter(Boolean);
      return values.length ? `${name}: ${values.join(', ')}` : name;
    }).filter(Boolean);
    const grantedSkillStats = [...new Set((effect.grantedSkill?.gemTabs ?? []).flatMap((tab) =>
      (tab.pages ?? []).flatMap((page) => (page.stats ?? []).map(readableText)),
    ).filter(Boolean))];
    return {
      id: String(effect.effect),
      name: option.name,
      ...(grantedSkill ? { grantedSkill: readableText(grantedSkill) } : {}),
      ...(grantedSkillProperties.length ? { grantedSkillProperties } : {}),
      ...(grantedSkillStats.length ? { grantedSkillStats } : {}),
      stats,
    };
  });
  return effects.length ? effects : undefined;
}

export function buildLaunchTreeData(official, parsedPobTree) {
  const tree = compactTree(parsedPobTree, POB2_TREE_1_0.treeVersion);
  const anoints = buildAnointSource(official, GGG_TREE_1_0);
  let displayedRecipeCount = 0;
  let choiceNodeCount = 0;

  for (const [id, node] of Object.entries(tree.nodes)) {
    const source = official.nodes?.[id];
    if (!source) {
      const pobNode = parsedPobTree.nodes?.[id];
      if (pobNode?.isQuestFlagNode && typeof pobNode.stringId === 'string') {
        node.officialPassiveId = pobNode.stringId;
        continue;
      }
      throw new Error(`PoB2 tree node ${id} is missing from the pinned GGG export`);
    }
    node.officialPassiveId = source.id;
    if (source.ascendancyId) node.officialAscendancyId = source.ascendancyId;
    const recipe = anoints.nodes[id]?.recipe;
    if (recipe) {
      node.recipe = recipe;
      displayedRecipeCount += 1;
    }
    const choiceEffects = compactChoiceEffects(source, parsedPobTree.nodes[id]);
    if (choiceEffects) {
      node.choiceEffects = choiceEffects;
      choiceNodeCount += 1;
    }
    if (source.isMultipleChoiceOption) node.choiceOption = true;
    if (source.multipleChoiceParent != null) node.choiceParentId = String(source.multipleChoiceParent);
  }

  // GGG encodes choice-dependent branches with exact unlockConstraint effect IDs. Pair each
  // released node with the blank positional node that shares its orbit slot. Official ID
  // substrings are deliberately not used: placeholder/mastery names are not reliable indices.
  for (const [parentId, parent] of Object.entries(tree.nodes)) {
    const effectIds = (parent.choiceEffects ?? []).map((effect) => effect.id);
    if (effectIds.length === 0) continue;
    const effectIdSet = new Set(effectIds);
    const conditional = Object.entries(official.nodes ?? {}).flatMap(([nodeId, source]) => {
      if (!tree.nodes[nodeId]) return [];
      const unlockEffectIds = (source.unlockConstraint?.nodes ?? [])
        .map(String)
        .filter((effectId) => effectIdSet.has(effectId));
      return unlockEffectIds.map((effectId) => ({ nodeId, effectId, source }));
    });
    if (conditional.length === 0) continue;
    const slots = (official.nodes?.[parentId]?.out ?? []).flatMap((placeholderIdRaw) => {
      const placeholderNodeId = String(placeholderIdRaw);
      const placeholder = official.nodes?.[placeholderNodeId];
      if (!placeholder || !tree.nodes[placeholderNodeId]) return [];
      const nodesByEffectId = Object.fromEntries(effectIds.flatMap((effectId) => {
        const matches = conditional.filter((entry) =>
          entry.effectId === effectId &&
          entry.source.orbit === placeholder.orbit &&
          entry.source.orbitIndex === placeholder.orbitIndex
        );
        if (matches.length > 1) throw new Error(`Multiple conditional nodes for ${parentId}/${effectId}/${placeholderNodeId}`);
        return matches.length === 1 ? [[effectId, matches[0].nodeId]] : [];
      }));
      return Object.keys(nodesByEffectId).length === effectIds.length
        ? [{ placeholderNodeId, nodesByEffectId }]
        : [];
    });
    if (slots.length > 0) parent.choiceBranches = slots;
  }

  for (const cls of tree.classes) {
    const officialClass = (official.classes ?? []).find((entry) => entry.name === cls.name);
    if (!officialClass) throw new Error(`PoB2 class ${cls.name} is missing from the pinned GGG export`);
    for (const asc of cls.ascendancies) {
      const officialAsc = (officialClass.ascendancies ?? []).find((entry) => entry.name === asc.name);
      if (!officialAsc?.id) throw new Error(`PoB2 ascendancy ${cls.name}/${asc.name} is missing its official ID`);
      asc.officialId = officialAsc.id;
    }
  }

  const launchAnoints = {};
  for (const [nodeId, entry] of Object.entries(anoints.nodes)) {
    if (!entry.recipe) continue;
    const source = official.nodes[nodeId];
    launchAnoints[nodeId] = {
      nodeId,
      officialPassiveId: entry.passiveId,
      name: source?.name || entry.passiveId,
      recipe: entry.recipe,
      inGraph: Boolean(tree.nodes[nodeId]),
    };
  }
  if (Object.keys(launchAnoints).length !== GGG_TREE_1_0.recipeCount) {
    throw new Error(`Expected ${GGG_TREE_1_0.recipeCount} launch anoints`);
  }

  return {
    ...tree,
    launchAnoints,
    provenance: {
      generatedBy: 'scripts/sync-launch-tree-data.mjs',
      ggg: {
        source: rawUrl('grindinggear/poe2-skilltree-export', GGG_TREE_1_0.commit, 'data.json'),
        commit: GGG_TREE_1_0.commit,
        gameVersion: GGG_TREE_1_0.gameVersion,
        nodeCount: GGG_TREE_1_0.nodeCount,
        recipeCount: GGG_TREE_1_0.recipeCount,
      },
      pob2: {
        source: rawUrl(POB2_TREE_1_0.repo, POB2_TREE_1_0.commit, 'src/TreeData/1_0/tree.lua'),
        repo: POB2_TREE_1_0.repo,
        commit: POB2_TREE_1_0.commit,
        treeVersion: POB2_TREE_1_0.treeVersion,
      },
      displayedNodeCount: Object.keys(tree.nodes).length,
      displayedEdgeCount: tree.edges.length,
      displayedRecipeCount,
      choiceNodeCount,
    },
  };
}

async function generate() {
  const gggUrl = rawUrl('grindinggear/poe2-skilltree-export', GGG_TREE_1_0.commit, 'data.json');
  const pobUrl = rawUrl(POB2_TREE_1_0.repo, POB2_TREE_1_0.commit, 'src/TreeData/1_0/tree.lua');
  const [officialRaw, pobRaw] = await Promise.all([fetchText(gggUrl), fetchText(pobUrl)]);
  const official = JSON.parse(officialRaw);
  return {
    tree: `${JSON.stringify(buildLaunchTreeData(official, readPobTreeLua(pobRaw)))}\n`,
    overrides: formatLaunchTreeClassOverrides(
      validatePinnedLaunchTreeClassOverrides(buildLaunchTreeClassOverrides(official, {
        repo: 'grindinggear/poe2-skilltree-export',
        commit: GGG_TREE_1_0.commit,
        url: gggUrl,
      })),
    ),
  };
}

async function main() {
  const generated = await generate();
  const outputs = [
    { path: OUTPUT, contents: generated.tree },
    { path: OVERRIDES_OUTPUT, contents: generated.overrides },
  ];
  if (process.argv.includes('--verify')) {
    const mismatches = outputs.filter((output) =>
      !fs.existsSync(output.path) || fs.readFileSync(output.path, 'utf8') !== output.contents,
    );
    if (mismatches.length) {
      for (const output of mismatches) console.error(`out of date: ${path.relative(ROOT, output.path)}`);
      process.exitCode = 1;
      return;
    }
    console.log(`verified pinned launch tree: ${outputs.map((output) => path.relative(ROOT, output.path)).join(', ')}`);
    return;
  }
  for (const output of outputs) {
    fs.mkdirSync(path.dirname(output.path), { recursive: true });
    fs.writeFileSync(output.path, output.contents, 'utf8');
  }
  console.log(`wrote ${outputs.map((output) => path.relative(ROOT, output.path)).join(' and ')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
