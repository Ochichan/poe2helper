#!/usr/bin/env node

import { GGG_TREE_COMMIT, GGG_TREE_URL } from './sync-verified-tree-data.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'src', 'data');

export const GGG_LAUNCH_TREE_SOURCE = Object.freeze({
  repo: 'grindinggear/poe2-skilltree-export',
  commit: '1a72b08b75823aae3110523a81f164a99511e7e7',
  url: 'https://raw.githubusercontent.com/grindinggear/poe2-skilltree-export/1a72b08b75823aae3110523a81f164a99511e7e7/data.json',
});

const PINNED_COUNTS = Object.freeze({ skillOverrides: 337, classPairs: 223, ascendancyPairs: 13 });

function readableText(value) {
  return String(value)
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/<underline>\{([^}]+)\}(?:<\/underline>)?/g, '$1')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

function normalizePairs(value, label, skills) {
  if (value == null || (Array.isArray(value) && value.length === 0)) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} overridePairs must be an object or an empty array.`);
  }
  const pairs = {};
  for (const [slotId, target] of Object.entries(value)) {
    const targetId = String(target);
    if (!skills[targetId]) throw new Error(`${label} references missing skill override ${targetId}.`);
    pairs[String(slotId)] = targetId;
  }
  return pairs;
}

export function buildLaunchTreeClassOverrides(official, source = GGG_LAUNCH_TREE_SOURCE) {
  if (!official || typeof official !== 'object') throw new Error('GGG launch tree data is required.');
  if (!official.skillOverrides || typeof official.skillOverrides !== 'object') {
    throw new Error('GGG launch tree skillOverrides are required.');
  }
  if (!Array.isArray(official.classes)) throw new Error('GGG launch tree classes are required.');

  const skills = {};
  for (const [key, value] of Object.entries(official.skillOverrides)) {
    if (!value || typeof value !== 'object') throw new Error(`Invalid skill override ${key}.`);
    const officialSkillId = String(value.skill);
    if (officialSkillId !== String(key)) {
      throw new Error(`Skill override key ${key} does not match skill ${officialSkillId}.`);
    }
    if (typeof value.id !== 'string' || typeof value.name !== 'string' || !Array.isArray(value.stats)) {
      throw new Error(`Skill override ${key} is missing its official id, name, or stats.`);
    }
    skills[officialSkillId] = {
      officialSkillId,
      officialPassiveId: value.id,
      name: readableText(value.name),
      stats: value.stats.map(readableText).filter(Boolean),
      ...(typeof value.ascendancyId === 'string'
        ? { officialAscendancyId: value.ascendancyId }
        : {}),
    };
  }

  const classes = {};
  const ascendancies = {};
  for (const cls of official.classes) {
    if (!cls || typeof cls.name !== 'string') throw new Error('Every GGG class requires a name.');
    if (classes[cls.name]) throw new Error(`Duplicate GGG class override group: ${cls.name}.`);
    classes[cls.name] = normalizePairs(cls.overridePairs, `Class ${cls.name}`, skills);
    for (const asc of cls.ascendancies ?? []) {
      if (!asc?.id) continue;
      if (ascendancies[asc.id]) throw new Error(`Duplicate GGG ascendancy override group: ${asc.id}.`);
      ascendancies[asc.id] = normalizePairs(
        asc.overridePairs,
        `Ascendancy ${asc.id}`,
        skills,
      );
    }
  }

  const classPairs = Object.values(classes).reduce(
    (total, pairs) => total + Object.keys(pairs).length,
    0,
  );
  const ascendancyPairs = Object.values(ascendancies).reduce(
    (total, pairs) => total + Object.keys(pairs).length,
    0,
  );
  return {
    schemaVersion: 1,
    source,
    counts: {
      skillOverrides: Object.keys(skills).length,
      classPairs,
      ascendancyPairs,
    },
    skills,
    classes,
    ascendancies,
  };
}

export function validatePinnedLaunchTreeClassOverrides(data) {
  for (const [key, expected] of Object.entries(PINNED_COUNTS)) {
    if (data.counts[key] !== expected) {
      throw new Error(`Expected ${expected} ${key}, received ${data.counts[key]}.`);
    }
  }
  return data;
}

export function formatLaunchTreeClassOverrides(data) {
  return `${JSON.stringify(data, null, 2)}\n`;
}

export function buildLegacyTreeClassOverrides(official) {
  const data = buildLaunchTreeClassOverrides(official, {
    repo: 'grindinggear/poe2-skilltree-export', commit: GGG_TREE_COMMIT, url: GGG_TREE_URL,
  });
  if (data.counts.classPairs !== 61 || data.counts.ascendancyPairs !== 13 || data.counts.skillOverrides !== 80) {
    throw new Error('Unexpected 0.5 class override counts');
  }
  // Reuse translations only for matching metadata IDs. Stats always come from 0.5.
  const names = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/poe2-launch-node-names-ko.json'), 'utf8'));
  for (const skill of Object.values(data.skills)) skill.nameKo = names[skill.officialPassiveId];

  // Known differences between the bundled 0.5 PoB graph and the 0.5.5 export.
  // PoB supplies the graph and ascendancy membership. Never overwrite a populated
  // node with a blank GGG placeholder (30100 and 38813).
  const corrections = {};
  for (const slot of [4367, 9994, 12795, 23710, 33812, 37778, 55536, 57253]) {
    const node = official.nodes[slot];
    if (!node?.id || !node.name) throw new Error(`Missing legacy passive ${slot}`);
    corrections[slot] = {
      officialPassiveId: node.id, name: readableText(node.name), nameKo: names[node.id],
      stats: node.stats.map(readableText),
    };
  }
  const anoints = {};
  const sockets = {};
  for (const node of Object.values(official.nodes)) {
    if (!node.isBlighted || node.in.length || node.out.length || !node.id) continue;
    const entry = { nodeId: String(node.skill), officialPassiveId: node.id, name: readableText(node.name), nameKo: names[node.id] };
    if (node.isJewelSocket && !node.recipe) sockets[node.skill] = entry;
    else if (node.recipe?.length === 3) anoints[node.skill] = { ...entry, recipe: node.recipe, inGraph: false };
  }
  if (Object.keys(anoints).length !== 17 || Object.keys(sockets).length !== 5) throw new Error('Unexpected legacy off-tree passives');
  return { ...data, corrections, anoints, sockets };
}

async function loadOfficial(input, url) {
  if (input) return JSON.parse(fs.readFileSync(path.resolve(input), 'utf8'));
  const response = await fetch(url, {
    headers: { 'user-agent': 'poe2helper-launch-tree-override-sync' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Failed to fetch pinned GGG tree (${response.status}).`);
  return response.json();
}

async function main() {
  const verify = process.argv.includes('--verify');
  const inputIndex = process.argv.indexOf('--input');
  const input = inputIndex >= 0 ? process.argv[inputIndex + 1] : null;
  if (inputIndex >= 0 && !input) throw new Error('--input requires a path.');
  const legacy = process.argv.includes('--legacy');
  const file = path.join(DATA, legacy ? 'legacyTreeClassOverrides.json' : 'launchTreeClassOverrides.json');
  const official = await loadOfficial(input, legacy ? GGG_TREE_URL : GGG_LAUNCH_TREE_SOURCE.url);
  const output = legacy
    ? JSON.stringify(buildLegacyTreeClassOverrides(official)) + '\n'
    : formatLaunchTreeClassOverrides(validatePinnedLaunchTreeClassOverrides(buildLaunchTreeClassOverrides(official)));
  if (verify) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== output) {
      throw new Error(`out of date: ${path.relative(ROOT, file)}`);
    }
    console.log(`verified tree class overrides: ${path.relative(ROOT, file)}`);
    return;
  }
  fs.writeFileSync(file, output, 'utf8');
  console.log(`wrote ${path.relative(ROOT, file)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
