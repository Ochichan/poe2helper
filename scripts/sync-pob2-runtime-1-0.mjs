#!/usr/bin/env node
/**
 * Generate the deliberately bounded PoE 2 1.0 calculation dataset.
 *
 * Public PoB2 has a 1.0 passive tree but no 1.0 generated game data yet. This generator
 * imports only attack-skill fields independently verified against ExileData 1.0.0.1 and the
 * checked-in client-extraction evidence. Never fill missing 1.0 values from the 0.5 bundle.
 *
 * Usage:
 *   node scripts/sync-pob2-runtime-1-0.mjs --archive /path/to/exiledata-1.0.0.1.zip
 *   node scripts/sync-pob2-runtime-1-0.mjs --archive /path/to/archive.zip --verify
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'data', 'pob2', '1_0');
const SOURCE_SHA256 = 'ef5198bd8d498a252b43c4a930b9817a95fe3944f6f10a3582e3805e94855bec';
const SOURCE_PREFIX = 'poe2-1.0.0.1';
const SOURCE_URL = 'https://data.exiledata.dev/poe2/1.0.0.1/poe2-1.0.0.1.zip';

const VERIFIED_ATTACKS_PATH = path.join(ROOT, 'scripts', 'data', 'verified-launch-attacks.json');
const SKILL_NAME_KO = {
  CyclonePlayer: '회오리바람',
  ChannelledBloodiedBladePlayer: '피묻은 칼날',
  ChannelledSandScourPlayer: '모래 훑쓸기',
};

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const stableJson = (value) => `${JSON.stringify(value)}\n`;

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function archiveJson(archive, relativePath) {
  return JSON.parse(execFileSync('unzip', ['-p', archive, `${SOURCE_PREFIX}/${relativePath}`], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  }));
}

export function generateRuntimeFiles(archive) {
  const actualSha = sha256(readFileSync(archive));
  if (actualSha !== SOURCE_SHA256) throw new Error(`ExileData archive hash mismatch: expected ${SOURCE_SHA256}, got ${actualSha}`);

  const skillGems = archiveJson(archive, 'skill_gems.min.json');
  const skills = archiveJson(archive, 'skills.min.json');
  const verifiedAttacks = JSON.parse(readFileSync(VERIFIED_ATTACKS_PATH, 'utf8'));
  const attribute = (gem) => {
    const weights = gem.requirement_weights ?? {};
    return Number(weights.strength ?? 0) >= Number(weights.dexterity ?? 0) && Number(weights.strength ?? 0) >= Number(weights.intelligence ?? 0)
      ? 'str' : Number(weights.dexterity ?? 0) >= Number(weights.intelligence ?? 0) ? 'dex' : 'int';
  };
  const verifiedSkills = verifiedAttacks.map((wanted) => {
    const gem = Object.values(skillGems).find((entry) => entry.grants_skills?.includes(wanted.id));
    const skill = skills[wanted.id];
    if (!gem || !skill) throw new Error(`1.0 source is missing ${wanted.id}`);
    const statSet = skill.stat_sets?.find((entry) => entry.id === wanted.statSet);
    if (!statSet) throw new Error(`1.0 source is missing stat set ${wanted.statSet} for ${wanted.id}`);
    const damageMultiplierByLevel = Object.fromEntries(Object.entries(statSet.per_level ?? {})
      .map(([level, row]) => [level, row.damage_multiplier])
      .filter(([level, value]) => Number(level) >= 1 && Number(level) <= 40 && Number.isFinite(value)));
    if (Object.keys(damageMultiplierByLevel).length !== 40) throw new Error(`${wanted.id} does not have all 40 verified damage multipliers`);
    const tags = gem.tags.filter((tag) => !['strength', 'dexterity', 'intelligence', 'grants_active_skill'].includes(tag));
    return {
      id: wanted.id,
      name: gem.base_item.display_name,
      nameKo: SKILL_NAME_KO[wanted.id] ?? gem.base_item.display_name,
      attr: attribute(gem),
      gemType: 'Attack',
      tagString: tags.join(', '),
      weaponTypes: [...new Set((skill.active_skill.weapon_restrictions ?? []).map((type) => type.replace(/^One Hand |^Two Hand /, '')))],
      tags,
      castTime: Number(skill.cast_time ?? 1000) / 1000,
      baseCrit: 5,
      manaCost: 0,
      spiritCost: 0,
      isAttack: true,
      isBuff: false,
      calculationAvailable: true,
      dmgMultLv20: damageMultiplierByLevel['20'],
      damageMultiplierByLevel,
      attackSpeedModifierPct: Number(skill.static?.attack_speed_multiplier ?? 0),
      baseMinLv20: 0,
      baseMaxLv20: 0,
      desc: skill.active_skill.description,
    };
  });
  const verifiedById = new Map(verifiedSkills.map((skill) => [skill.id, skill]));
  const activeById = new Map();
  const supportById = new Map();
  for (const [, gem] of Object.entries(skillGems).sort(([a], [b]) => a.localeCompare(b))) {
    if (gem.base_item?.release_state !== 'released') continue;
    const tags = (gem.tags ?? []).filter((tag) => !['strength', 'dexterity', 'intelligence', 'grants_active_skill'].includes(tag));
    for (const skillId of gem.grants_skills ?? []) {
      if (gem.gem_type === 'support') {
        if (supportById.has(skillId)) continue;
        supportById.set(skillId, {
          id: skillId, name: gem.base_item.display_name, nameKo: gem.base_item.display_name, attr: attribute(gem),
          tagString: tags.join(', '), tags, moreDmgPct: 0, incDmgPct: 0, moreSpeedPct: 0, incSpeedPct: 0,
          critChancePct: 0, critChanceMorePct: 0, critMultiPct: 0, penPct: 0, extraDmgPct: 0,
          manaMult: 100, spiritAdd: 0, desc: skills[skillId]?.active_skill?.description ?? '',
          calculationAvailable: false,
          unavailableReason: '1.0 support effect has not been exported into a compatible PoB2 calculation runtime',
        });
        continue;
      }
      if (activeById.has(skillId)) continue;
      const verified = verifiedById.get(skillId);
      if (verified) {
        activeById.set(skillId, verified);
        continue;
      }
      const skill = skills[skillId];
      const types = skill?.active_skill?.types ?? [];
      activeById.set(skillId, {
        id: skillId, name: gem.base_item.display_name, nameKo: gem.base_item.display_name, attr: attribute(gem),
        gemType: gem.gem_type === 'spirit' ? 'Spirit' : 'Skill', tagString: tags.join(', '), tags,
        weaponTypes: [...new Set((skill?.active_skill?.weapon_restrictions ?? []).map((type) => type.replace(/^One Hand |^Two Hand /, '')))],
        castTime: Number(skill?.cast_time ?? 1000) / 1000, baseCrit: 0, manaCost: 0, spiritCost: 0,
        isAttack: types.includes('Attack') || tags.includes('attack'),
        isBuff: types.includes('Buff') || tags.some((tag) => ['buff', 'aura', 'persistent'].includes(tag)),
        calculationAvailable: false, dmgMultLv20: 0, baseMinLv20: 0, baseMaxLv20: 0,
        desc: skill?.active_skill?.description ?? '',
        unavailableReason: '1.0 numerical skill data has not been exported into a compatible PoB2 calculation runtime',
      });
    }
  }
  for (const verified of verifiedSkills) if (!activeById.has(verified.id)) throw new Error(`released 1.0 catalogue is missing ${verified.id}`);
  const activeSkills = [...activeById.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const supportGems = [...supportById.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  const calculation = {
    gameVersion: '1.0.0.1', dataVersion: '1_0', source: SOURCE_URL, sourceSha256: SOURCE_SHA256,
    generatedBy: 'scripts/sync-pob2-runtime-1-0.mjs', levelRange: [1, 40],
    activeSkillIds: verifiedSkills.map((skill) => skill.id), coverage: 'verified_attack_base_multiplier',
    limitations: [
      'full PoB2 1.0 generated game data is not publicly available',
      'support gem effects are unavailable', 'socketable effects are unavailable', 'passive stat parsing is partial',
      'verified attack-speed modifiers are recorded but not applied without complete PoB semantics',
      'resource costs and skill-specific sustained/channel behaviour are unavailable',
    ],
  };
  const launchTree = JSON.parse(readFileSync(path.join(ROOT, 'public', 'data', 'poe2-tree-1-0.json'), 'utf8'));
  const tree = { ...launchTree, version: '1_0', calculation };
  const gems = { version: '1_0', calculation, activeSkills, supportGems };
  const socketables = { version: '1_0', calculation, socketables: [], jewels: [] };
  const files = {
    'poe2-tree.json': stableJson(tree), 'poe2-gems.json': stableJson(gems),
    'poe2-socketables.json': stableJson(socketables),
  };
  files['runtime-manifest.json'] = stableJson({
    ...calculation,
    files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, { bytes: Buffer.byteLength(text), sha256: sha256(text) }])),
    counts: {
      treeNodes: Object.keys(tree.nodes).length, activeSkills: activeSkills.length, supportGems: supportGems.length,
      calculableActiveSkills: verifiedSkills.length, calculableSupportGems: 0, socketables: 0,
    },
  });
  return files;
}

function main() {
  const archive = argValue('--archive') ?? process.env.EXILEDATA_1_0_ARCHIVE;
  if (!archive) throw new Error('pass --archive or set EXILEDATA_1_0_ARCHIVE to the pinned ExileData 1.0.0.1 ZIP');
  const generated = generateRuntimeFiles(path.resolve(archive));
  if (process.argv.includes('--verify')) {
    const mismatches = Object.entries(generated).filter(([name, text]) => readFileSync(path.join(OUT_DIR, name), 'utf8') !== text).map(([name]) => name);
    if (mismatches.length) throw new Error(`generated 1.0 runtime data differs: ${mismatches.join(', ')}`);
    console.log(`ok: verified ${Object.keys(generated).length} pinned 1.0 runtime files`);
    return;
  }
  mkdirSync(OUT_DIR, { recursive: true });
  for (const [name, text] of Object.entries(generated)) writeFileSync(path.join(OUT_DIR, name), text);
  console.log(`generated ${Object.keys(generated).length} pinned 1.0 runtime files in ${path.relative(ROOT, OUT_DIR)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
