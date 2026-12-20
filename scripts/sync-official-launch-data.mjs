#!/usr/bin/env node

import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const OFFICIAL_LAUNCH_POST_ID = 1420;
export const OFFICIAL_LAUNCH_POST_URL =
  'https://pathofexile2.com/internal-api/community/posts/1420';
export const OFFICIAL_LAUNCH_CATALOG_PATH = 'src/data/officialLaunchBaseTypes.json';
export const OFFICIAL_LAUNCH_SNAPSHOT_PATH = 'scripts/data/official-post-1420.json';

const EXPECTED_COUNTS = Object.freeze({
  classChanges: 47,
  newItems: 394,
  renamedItems: 59,
  removedItems: 91,
  skillMetadata: 57,
  supportMetadata: 92,
});

function nodeText(node) {
  if (!node || typeof node !== 'object') return '';
  if (typeof node.text === 'string') return node.text;
  if (!Array.isArray(node.content)) return '';
  return node.content.map(nodeText).join('');
}

function slug(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function listLiterals(node, label) {
  if (!node || node.type !== 'bulletList' || !Array.isArray(node.content)) {
    throw new Error(`Expected a bullet list after ${label}.`);
  }
  const values = node.content.map(nodeText).map((value) => value.trim());
  if (values.length === 0 || values.some((value) => value.length === 0)) {
    throw new Error(`Expected non-empty list items after ${label}.`);
  }
  return values;
}

function baseEntry(name, status, relation, literal = name) {
  return { id: name, name, status, literal, relation };
}

function categoryGroup({ id, section, category, relation, filterField, copyable = true, entries }) {
  return { id, section, category, relation, filterField, copyable, entries };
}

function parseRename(literal) {
  const match = /^"([^"]+)" renamed to "([^"]+)"$/.exec(literal);
  if (!match) throw new Error(`Invalid renamed item literal: ${literal}`);
  const [, from, to] = match;
  return baseEntry(to, 'renamed', { kind: 'renamed', from, to }, literal);
}

function metadataPaths(nodes) {
  const paths = [];
  for (const node of nodes) {
    if (node.type !== 'paragraph' || !Array.isArray(node.content)) continue;
    for (const child of node.content) {
      if (
        child?.type === 'text' &&
        typeof child.text === 'string' &&
        /^Metadata\/Items\/Gems?\//.test(child.text)
      ) {
        paths.push(child.text);
      }
    }
  }
  return [...new Set(paths)];
}

export function buildOfficialLaunchCatalog(payload) {
  if (!payload || typeof payload !== 'object' || !payload.data || typeof payload.data !== 'object') {
    throw new Error('Official post payload must contain data.');
  }
  const post = payload.data;
  if (post.id !== OFFICIAL_LAUNCH_POST_ID) {
    throw new Error(`Expected official post ${OFFICIAL_LAUNCH_POST_ID}, received ${String(post.id)}.`);
  }
  const nodes = post.content?.content;
  if (!Array.isArray(nodes)) {
    throw new Error('Official post content must be a document node array.');
  }
  if (typeof post.title !== 'string' || typeof post.createTime !== 'string') {
    throw new Error('Official post title and publication time are required.');
  }

  const categories = [];
  let section = '';
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (node.type === 'heading') {
      section = nodeText(node).trim();
      continue;
    }

    if (section === 'Item Class Changes' && node.type === 'paragraph') {
      const literal = nodeText(node).trim();
      const match = /^Item Class:\s*(.+)$/i.exec(literal);
      if (!match) continue;
      const category = match[1];
      const entries = listLiterals(nodes[index + 1], literal).map((name) =>
        baseEntry(
          name,
          'reclassified',
          { kind: 'class-change', from: 'Shields', to: category },
        ),
      );
      categories.push(
        categoryGroup({
          id: `item-class-changes-${slug(category)}`,
          section,
          category,
          relation: 'split-from-shields',
          filterField: 'Class',
          entries,
        }),
      );
      index += 1;
      continue;
    }

    if (section === 'New Items' && node.type === 'paragraph') {
      const literal = nodeText(node).trim();
      const match = /^Item class:\s*(.+)$/i.exec(literal);
      if (!match) continue;
      const category = match[1];
      const entries = listLiterals(nodes[index + 1], literal).map((name) =>
        baseEntry(name, 'new', { kind: 'new' }),
      );
      categories.push(
        categoryGroup({
          id: `new-items-${slug(category)}`,
          section,
          category,
          relation: 'new',
          filterField: 'BaseType',
          entries,
        }),
      );
      index += 1;
      continue;
    }

    if (section === 'Renamed Items' && node.type === 'bulletList') {
      const entries = listLiterals(node, section).map(parseRename);
      categories.push(
        categoryGroup({
          id: 'renamed-items',
          section,
          category: 'Base Types',
          relation: 'renamed',
          filterField: 'BaseType',
          entries,
        }),
      );
      continue;
    }

    if (section === 'Removed Items' && node.type === 'bulletList') {
      const entries = listLiterals(node, section).map((name) =>
        baseEntry(name, 'removed', { kind: 'removed' }),
      );
      categories.push(
        categoryGroup({
          id: 'removed-items',
          section,
          category: 'Base Types',
          relation: 'removed',
          filterField: 'BaseType',
          copyable: false,
          entries,
        }),
      );
    }
  }

  const buildGuideIndex = nodes.findIndex(
    (node) => node.type === 'heading' && nodeText(node).trim() === 'Build Guide Information',
  );
  if (buildGuideIndex < 0) throw new Error('Build Guide Information heading is missing.');
  const paths = metadataPaths(nodes.slice(buildGuideIndex + 1));
  const skillMetadata = [];
  const supportMetadata = [];
  for (const path of paths) {
    const basename = path.split('/').at(-1) ?? '';
    const entry = baseEntry(path, 'new', { kind: 'metadata-id' });
    if (/^(?:Unique)?SkillGem/.test(basename)) skillMetadata.push(entry);
    else if (basename.startsWith('SupportGem')) supportMetadata.push(entry);
    else throw new Error(`Unclassified build-guide metadata path: ${path}`);
  }
  for (const [id, category, entries] of [
    ['build-guide-information-skill-gems', 'Skill Gems', skillMetadata],
    ['build-guide-information-support-gems', 'Support Gems', supportMetadata],
  ]) {
    categories.push(
      categoryGroup({
        id,
        section: 'Build Guide Information',
        category,
        relation: 'metadata-id',
        filterField: null,
        entries,
      }),
    );
  }

  return {
    schemaVersion: 1,
    source: {
      postId: post.id,
      url: OFFICIAL_LAUNCH_POST_URL,
      snapshot: OFFICIAL_LAUNCH_SNAPSHOT_PATH,
      title: post.title,
      publishedAt: post.createTime,
    },
    categories,
  };
}

export function validateOfficialLaunchCatalog(catalog) {
  const count = (section) =>
    catalog.categories
      .filter((group) => group.section === section)
      .reduce((total, group) => total + group.entries.length, 0);
  const metadataGroups = catalog.categories.filter(
    (group) => group.section === 'Build Guide Information',
  );
  const metadata = metadataGroups.flatMap((group) => group.entries.map((entry) => entry.id));
  const actual = {
    classChanges: count('Item Class Changes'),
    newItems: count('New Items'),
    renamedItems: count('Renamed Items'),
    removedItems: count('Removed Items'),
    skillMetadata:
      metadataGroups.find((group) => group.category === 'Skill Gems')?.entries.length ?? 0,
    supportMetadata:
      metadataGroups.find((group) => group.category === 'Support Gems')?.entries.length ?? 0,
  };
  for (const [label, expected] of Object.entries(EXPECTED_COUNTS)) {
    if (actual[label] !== expected) {
      throw new Error(`Expected ${expected} ${label} entries, received ${actual[label]}.`);
    }
  }
  if (new Set(metadata).size !== metadata.length) {
    throw new Error('Build Guide Information contains duplicate metadata IDs.');
  }
  return catalog;
}

export function formatOfficialLaunchCatalog(catalog) {
  return `${JSON.stringify(catalog, null, 2)}\n`;
}

export function compactOfficialLaunchPost(payload) {
  const post = payload?.data;
  if (!post || typeof post !== 'object') throw new Error('Official post payload must contain data.');
  return {
    data: {
      id: post.id,
      title: post.title,
      locale: post.locale,
      createTime: post.createTime,
      content: post.content,
    },
  };
}

function parseArgs(argv) {
  const args = { input: null, output: OFFICIAL_LAUNCH_CATALOG_PATH, verify: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--verify') args.verify = true;
    else if (value === '--input') args.input = argv[++index] ?? null;
    else if (value === '--output') args.output = argv[++index] ?? '';
    else throw new Error(`Unknown argument: ${value}`);
  }
  if (!args.output) throw new Error('--output requires a path.');
  return args;
}

async function loadPayload(input) {
  if (input) return JSON.parse(await readFile(resolve(input), 'utf8'));
  const response = await fetch(OFFICIAL_LAUNCH_POST_URL, {
    headers: { Accept: 'application/json', 'User-Agent': 'Wraeclast-Ledger-data-sync' },
  });
  if (!response.ok) throw new Error(`Official post request failed: HTTP ${response.status}.`);
  return response.json();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const payload = await loadPayload(args.input);
  const catalog = validateOfficialLaunchCatalog(buildOfficialLaunchCatalog(payload));
  const generated = formatOfficialLaunchCatalog(catalog);
  const outputPath = resolve(args.output);
  if (args.verify) {
    const current = await readFile(outputPath, 'utf8');
    if (current !== generated) {
      throw new Error(`${args.output} is stale; run node scripts/sync-official-launch-data.mjs.`);
    }
    console.log(`Verified ${args.output} (${catalog.categories.length} categories).`);
    return;
  }
  await writeFile(
    resolve(OFFICIAL_LAUNCH_SNAPSHOT_PATH),
    `${JSON.stringify(compactOfficialLaunchPost(payload))}\n`,
  );
  await writeFile(outputPath, generated);
  console.log(
    `Wrote ${args.output} and ${OFFICIAL_LAUNCH_SNAPSHOT_PATH} (${catalog.categories.length} categories).`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
