#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'src', 'data', 'launchTreeClassOverrides.json');

export const GGG_LAUNCH_TREE_SOURCE = Object.freeze({
  repo: 'grindinggear/poe2-skilltree-export',
  commit: '73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18',
  url: 'https://raw.githubusercontent.com/grindinggear/poe2-skilltree-export/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18/data.json',
});

const PINNED_COUNTS = Object.freeze({ skillOverrides: 324, classPairs: 223, ascendancyPairs: 13 });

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

async function loadOfficial(input) {
  if (input) return JSON.parse(fs.readFileSync(path.resolve(input), 'utf8'));
  const response = await fetch(GGG_LAUNCH_TREE_SOURCE.url, {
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
  const data = validatePinnedLaunchTreeClassOverrides(
    buildLaunchTreeClassOverrides(await loadOfficial(input)),
  );
  const output = formatLaunchTreeClassOverrides(data);
  if (verify) {
    if (!fs.existsSync(OUTPUT) || fs.readFileSync(OUTPUT, 'utf8') !== output) {
      throw new Error(`out of date: ${path.relative(ROOT, OUTPUT)}`);
    }
    console.log(`verified launch tree class overrides: ${path.relative(ROOT, OUTPUT)}`);
    return;
  }
  fs.writeFileSync(OUTPUT, output, 'utf8');
  console.log(`wrote ${path.relative(ROOT, OUTPUT)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
