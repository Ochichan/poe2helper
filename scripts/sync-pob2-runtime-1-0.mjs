#!/usr/bin/env node
/**
 * Generate the deliberately bounded PoE 2 1.0 calculation dataset.
 *
 * Public PoB2 has a 1.0 passive tree and 1.0.1 runtime data. This generator
 * imports only attack-skill fields independently verified against ExileData 1.0.1.2.2 and the
 * checked-in client-extraction evidence. Never fill missing 1.0 values from the 0.5 bundle.
 *
 * Usage:
 *   node scripts/sync-pob2-runtime-1-0.mjs --archive /path/to/poe2-1.0.1.2.2.zip
 *   node scripts/sync-pob2-runtime-1-0.mjs --archive /path/to/archive.zip --verify
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unpackBundle } from './pob2-run.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'data', 'pob2', '1_0');
const SOURCE_SHA256 = '2dc206549f9a11f98aa30991bbe261e3d0f60734cb5ff918a2510238d1e86620';
const SOURCE_PREFIX = 'poe2-1.0.1.2.2';
const SOURCE_URL = 'https://data.exiledata.dev/poe2/1.0.1.2.2/poe2-1.0.1.2.2.zip';

const VERIFIED_ATTACKS_PATH = path.join(ROOT, 'scripts', 'data', 'verified-launch-attacks.json');
const clientNames = JSON.parse(readFileSync(path.join(ROOT, 'scripts/data/release-client-names-ko.json'), 'utf8'));
const tradeStaticNames = new Map(
  JSON.parse(readFileSync(path.join(ROOT, 'public/data/poe2-kakao-static-ko.json'), 'utf8')).items.map((item) => [item.nameEn, item.nameKo]),
);
const tradeItemNames = JSON.parse(readFileSync(path.join(ROOT, 'scripts/data/craft-item-names.json'), 'utf8')).bases ?? {};
const guideGemNames = JSON.parse(readFileSync(path.join(ROOT, 'src/data/guideGemNames.json'), 'utf8'));
const tradeSkillNamesKo = new Map();
for (const statsFile of ['public/data/poe2-kakao-stats-ko.json', 'public/data/poe2-kakao-stats-ko-current.json']) {
  const fullPath = path.join(ROOT, statsFile);
  if (!existsSync(fullPath)) continue;
  for (const pair of JSON.parse(readFileSync(fullPath, 'utf8')).pairs ?? []) {
    if (!pair.id.startsWith('skill.')) continue;
    const en = /^Grants Skill:\s*(?:Level #\s+)?(.+)$/i.exec(pair.textEn)?.[1]?.trim();
    const ko = /^스킬 부여:\s*(?:#레벨\s+)?(.+)$/.exec(pair.textKo)?.[1]?.trim();
    if (en && ko) tradeSkillNamesKo.set(en.toLowerCase(), ko);
  }
}
const CONQUEROR_TRIGGER_NAME_KO = {
  TriggeredElementalDischargeOnConsumeIgnitePlayer: '원소 방출',
  TriggeredAcceleratedGrowthOnDrenchPlayer: '가속된 성장',
  TriggeredBloodNovaFromLifeFlaskPlayer: '피 폭발',
  TriggeredBoneShrapnelOnPinPlayer: '뼈 파편',
  TriggeredBuriedBladeFromFrenzyChargePlayer: '묻힌 칼날',
  TriggeredCraterFromEnduranceChargePlayer: '분화구',
  TriggeredFleshChunksOnKillPlayer: '살점 덩어리',
  TriggeredIceFragmentsOnHitPlayer: '얼음 파편',
  TriggeredImpalingBladeOnStunPlayer: '꿰뚫는 칼날',
  TriggeredMoonbeamFromPowerChargePlayer: '달의 광선',
  TriggeredToxicPustuleOnPoisonPlayer: '독성 농포',
  TriggeredSkitteringStoneOnSlamPlayer: '달리는 돌',
  TriggeredSandDiskBloodGroundPlayer: '피 웅덩이',
  EngulfedInDarknessFromHitWithChaosSkillsPlayer: '어둠의 장악',
};
const VERIFIED_RATE_SKILL_IDS = new Set([
  'ArmourBreakerPlayer', 'BloodHuntPlayer', 'CullTheWeakPlayer', 'CyclonePlayer', 'DisengagePlayer',
  'EarthquakePlayer', 'EngagePlayer', 'FlickerStrikePlayer', 'GlacialCascadePlayer', 'HaemorrhagePlayer',
  'HandOfChayulaPlayer', 'IceStrikePlayer', 'KillingPalmPlayer', 'LeapSlamPlayer', 'LunarAssaultPlayer',
  'LightningArrowPlayer', 'PrimalStrikesPlayer', 'RakePlayer', 'ShatteringSpitePlayer', 'SiphoningStrikePlayer', 'SkewerPlayer',
  'StormWavePlayer', 'ThunderousLeapPlayer', 'WaveOfFrostPlayer', 'GaleStrikePlayer', 'WingBlastPlayer',
]);
const INDEPENDENT_FILES = {
  'Skills/act_str.lua': '6c0a2f47202e88752d3aa9e30b5e30702bd48ec7e70dc22b22643a1cb6b2ac17',
  'Skills/act_dex.lua': '8165aa675b1fee1ee3cdfcac7f44bcab9cd927596459c5d5b92a56f2bda499d6',
  'Skills/act_int.lua': 'cc2360dbe848680d1367abfbf3d19ac215790ccf0a33b7ee30c61be57767c97f',
  'Skills/sup_str.lua': '3baa3287f5c58c3150a7bdb5bdd175a90159b128c2e1f9fb8f6df28c5e933566',
  'ModRunes.lua': 'faf4464807b2c960913739377237d9024996bca3cc24ae74531da1b3fe0e1db8',
};
const EXPECTED_SOCKETABLE_TEXT_VARIANCES = {
  normal: [],
  bonded: ['Rune of the Blossom'],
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

function sourceText(text) {
  return String(text ?? '')
    .replace(/\[([^\]|]+)\|([^\]]+)]/g, '$2')
    .replace(/\[([^\]]+)]/g, '$1')
    .trim();
}

function sourceLines(lines) {
  return (lines ?? []).flatMap((line) => sourceText(line).split('\n').map((part) => part.trim()).filter(Boolean));
}

function socketableSlotKey(category) {
  const aliases = {
    All: 'all equipment',
    Armour: 'armour',
    'Caster Weapon': 'caster',
    'Martial Weapon': 'martial weapon',
    'Martial Or Caster Weapon': 'weapon',
  };
  return aliases[category] ?? category.toLowerCase();
}

function buildSocketables(augments, baseItems) {
  return Object.entries(augments).sort(([a], [b]) => a.localeCompare(b)).map(([id, augment]) => {
    const base = baseItems[id];
    if (!base?.name || base.release_state !== 'released') throw new Error(`released augment base is missing for ${id}`);
    const slots = {};
    const slotRules = Object.entries(augment.categories ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([category, entry]) => {
      const key = socketableSlotKey(category);
      const mods = sourceLines(entry.stat_text);
      const bondedMods = sourceLines(entry.bonded_stat_text);
      if (slots[key]) throw new Error(`duplicate socketable slot key ${key} for ${id}`);
      slots[key] = mods;
      return {
        key,
        category,
        itemClasses: [...(entry.target_item_classes ?? [])],
        targets: (entry.target ?? []).map(sourceText),
        mods,
        ...(bondedMods.length ? { bondedMods } : {}),
      };
    });
    return {
      id,
      name: base.name,
      nameKo: clientNames.names[id] ?? tradeStaticNames.get(base.name) ?? base.name,
      kind: augment.type_id ?? augment.type_name ?? base.item_class,
      levelReq: Number(augment.required_level ?? 0),
      slots,
      slotRules,
      gates: {
        uniqueItems: augment.can_socket_in_unique_items === true,
        corruptedSanctified: augment.can_socket_in_corrupted_sanctified === true,
        jewellery: augment.can_socket_in_jewellery === true,
        chakraSlots: augment.can_socket_in_martial_artist_slots === true,
        socketBound: augment.is_socket_bound === true,
      },
      ...(augment.limit ? { limit: sourceText(augment.limit) } : {}),
      ...(augment.limit_id ? { limitId: augment.limit_id } : {}),
      ...(Number.isFinite(augment.limit_count) ? { limitCount: augment.limit_count } : {}),
      calculationAvailable: false,
      unavailableReason: '1.0 socketable effects are source-visible but are not applied to the bounded verified weapon-rate calculation',
      ...(EXPECTED_SOCKETABLE_TEXT_VARIANCES.bonded.includes(base.name)
        ? { sourceDisagreements: ['bonded effect text differs between the pinned CDN archive and independent GGPK export'] }
        : {}),
    };
  });
}

function normalizedName(value) {
  return value.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function independentLines(variants, bonded) {
  const lines = [];
  for (const variant of Object.values(variants ?? {})) {
    const source = bonded ? variant.bonded : variant;
    if (!source) continue;
    for (const key of Object.keys(source).filter((key) => /^\d+$/.test(key)).sort((a, b) => Number(a) - Number(b))) {
      lines.push(sourceText(source[key]));
    }
  }
  return [...new Set(lines)].sort();
}

const convertedPhysicalStat = /^active_skill_base_physical_damage_%_to_convert_to_(fire|cold|lightning|chaos)$/;
function convertedPhysicalProfile(entries) {
  const conversions = entries.flatMap(([id, value]) => {
    const match = id.match(convertedPhysicalStat);
    return match && value !== 0 ? [{ type: match[1], value }] : [];
  });
  const total = conversions.reduce((sum, entry) => sum + entry.value, 0);
  if (!Number.isFinite(total) || total < 0 || total > 100) throw new Error('Invalid primary physical conversion total');
  const types = [...new Set(conversions.map((entry) => entry.type))];
  return { pct: total, damageType: total === 0 ? undefined : types.length === 1 ? types[0] : 'generic' };
}

function verifyIndependentExport(pobRoot, verifiedSkills, brutality, socketables) {
  const dataDir = path.join(pobRoot, 'src', 'Data');
  for (const [relative, expected] of Object.entries(INDEPENDENT_FILES)) {
    const bytes = readFileSync(path.join(dataDir, relative));
    const actual = sha256(bytes);
    if (actual !== expected) throw new Error(`pinned PoB2 export hash mismatch for ${relative}: expected ${expected}, got ${actual}`);
  }
  const wantedIds = [...VERIFIED_RATE_SKILL_IDS, 'SupportBrutalityPlayer'];
  const lua = `
local json = require("dkjson")
SkillType = setmetatable({}, { __index = function(_, k) return k end })
ModFlag = setmetatable({}, { __index = function() return 0 end })
KeywordFlag = setmetatable({}, { __index = function() return 0 end })
local skills = {}
local function loadSkill(file)
  local fn = assert(dofile(file))
  fn(skills, function() return {} end, function() return {} end, function() return {} end)
end
loadSkill(arg[0] .. "/src/Data/Skills/act_str.lua")
loadSkill(arg[0] .. "/src/Data/Skills/act_dex.lua")
loadSkill(arg[0] .. "/src/Data/Skills/act_int.lua")
loadSkill(arg[0] .. "/src/Data/Skills/sup_str.lua")
local runes = dofile(arg[0] .. "/src/Data/ModRunes.lua")
local wanted = ${JSON.stringify(wantedIds).replace(/^\[/, '{').replace(/\]$/, '}')}
local out = { skills = {}, runes = runes }
for _, id in ipairs(wanted) do
  local s = skills[id]
  if s then
    local lv = {}
    for i = 1, 40 do
      local row = s.levels and s.levels[i] or {}
      lv[i] = { baseMultiplier = row.baseMultiplier, attackSpeedMultiplier = row.attackSpeedMultiplier }
    end
    local ss = {}
    for i, set in ipairs(s.statSets or {}) do
      ss[i] = { label = set.label, constantStats = set.constantStats }
    end
    out.skills[id] = { skillTypes = s.skillTypes, weaponTypes = s.weaponTypes, levels = lv, statSets = ss }
  end
end
print(json.encode(out))
os.exit()
`;
  const exported = JSON.parse(execFileSync('luajit', ['-e', lua, pobRoot], {
    env: { ...process.env, LUA_PATH: `${path.join(pobRoot, 'runtime', 'lua', '?.lua')};;` },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }));
  const loaded = exported.skills;
  const modRunes = exported.runes;
  const byId = new Map(verifiedSkills.map((skill) => [skill.id, skill]));
  for (const id of VERIFIED_RATE_SKILL_IDS) {
    const source = loaded[id];
    const generated = byId.get(id);
    if (!source || !generated) throw new Error(`pinned PoB2 export is missing verified rate skill ${id}`);
    const independentConversion = convertedPhysicalProfile(source.statSets[0].constantStats ?? []);
    if (independentConversion.pct !== generated.convertedPhysicalPct ||
        independentConversion.damageType !== generated.convertedPhysicalDamageType) {
      throw new Error(`pinned PoB2 physical conversion mismatch for ${id}`);
    }
    for (let level = 1; level <= 40; level++) {
      if (Math.round(Number(source.levels[level - 1]?.baseMultiplier) * 100) !== generated.damageMultiplierByLevel[String(level)]) {
        throw new Error(`pinned PoB2 coefficient mismatch for ${id} level ${level}`);
      }
    }
    if (Number(source.levels[0]?.attackSpeedMultiplier ?? 0) !== generated.attackSpeedModifierPct) {
      throw new Error(`pinned PoB2 attack speed mismatch for ${id}`);
    }
    const independentStats = Object.fromEntries(source.statSets[0].constantStats ?? []);
    const independentRequiresBothHands = source.skillTypes?.RequiresBothHands === true;
    if (independentRequiresBothHands !== (generated.rateRequiresBothHands === true) ||
        independentStats.skill_minimum_use_time_ms !== generated.rateMinimumUseTimeMs ||
        independentStats.skill_added_attack_time_by_distance_ms !== generated.rateAddedAttackTimeByDistanceMs) {
      throw new Error(`pinned PoB2 rate profile mismatch for ${id}`);
    }
    if (id === 'LightningArrowPlayer') {
      const independentRestrictions = Object.keys(source.weaponTypes ?? {}).sort();
      if (JSON.stringify(independentRestrictions) !== JSON.stringify([...(generated.rateWeaponClasses ?? [])].sort())) {
        throw new Error(`pinned PoB2 weapon restriction mismatch for ${id}`);
      }
      const projectile = source.statSets?.find((set) => set.label === 'Projectile');
      const beam = source.statSets?.find((set) => set.label === 'Beam');
      if (!projectile || convertedPhysicalProfile(projectile.constantStats ?? []).pct !== 80 ||
          !beam || convertedPhysicalProfile(beam.constantStats ?? []).pct !== 100) {
        throw new Error('pinned PoB2 Lightning Arrow projectile/beam conversion constants changed');
      }
    }
  }
  const support = loaded.SupportBrutalityPlayer;
  const constants = Object.fromEntries(support?.statSets?.[0]?.constantStats ?? []);
  if (constants['non_skill_base_all_damage_%_to_gain_as_physical'] !== brutality.gainAllAsPhysicalPct ||
      constants['support_steel_infusion_elemental_damage_+%_final'] !== brutality.elementalDamageFinalPct) {
    throw new Error('pinned PoB2 Brutality I constants do not match ExileData');
  }
  if (!modRunes || Object.keys(modRunes).length !== 319 || socketables.length !== 319) {
    throw new Error(`pinned PoB2 socketable census mismatch: archive=${socketables.length}, PoB2=${Object.keys(modRunes ?? {}).length}`);
  }
  const byName = new Map(Object.entries(modRunes).map(([name, variants]) => [normalizedName(name), variants]));
  const normalLineMismatches = [];
  const bondedLineMismatches = [];
  for (const item of socketables) {
    const variants = byName.get(normalizedName(item.name));
    if (!variants) throw new Error(`pinned PoB2 export is missing socketable ${item.name}`);
    const expectedNormal = [...new Set(item.slotRules.flatMap((rule) => rule.mods))].sort();
    const expectedBonded = [...new Set(item.slotRules.flatMap((rule) => rule.bondedMods ?? []))].sort();
    if (JSON.stringify(expectedNormal) !== JSON.stringify(independentLines(variants, false))) {
      normalLineMismatches.push(item.name);
    }
    if (JSON.stringify(expectedBonded) !== JSON.stringify(independentLines(variants, true))) {
      bondedLineMismatches.push(item.name);
    }
  }
  if (JSON.stringify(normalLineMismatches) !== JSON.stringify(EXPECTED_SOCKETABLE_TEXT_VARIANCES.normal) ||
      JSON.stringify(bondedLineMismatches) !== JSON.stringify(EXPECTED_SOCKETABLE_TEXT_VARIANCES.bonded)) {
    throw new Error(`pinned PoB2 socketable line mismatches: normal=${normalLineMismatches.join('|')}; bonded=${bondedLineMismatches.join('|')}`);
  }
}

export function generateRuntimeFiles(archive, independentDirectory) {
  const actualSha = sha256(readFileSync(archive));
  if (actualSha !== SOURCE_SHA256) throw new Error(`ExileData archive hash mismatch: expected ${SOURCE_SHA256}, got ${actualSha}`);

  const skillGems = archiveJson(archive, 'skill_gems.min.json');
  const skills = archiveJson(archive, 'skills.min.json');
  const baseItems = archiveJson(archive, 'base_items.min.json');
  const socketableItems = buildSocketables(archiveJson(archive, 'augments.min.json'), baseItems);
  const weaponClasses = new Map();
  const offhandClasses = new Set(['TowerShield', 'CrestShield', 'Targe', 'Buckler', 'Focus', 'Quiver', 'Shield']);
  for (const [id, base] of Object.entries(baseItems)) {
    if (base.release_state !== 'released' || !base.name || base.item_class === 'HiddenItem') continue;
    if (!id.startsWith('Metadata/Items/Weapons/') && !offhandClasses.has(base.item_class)) continue;
    for (const name of [base.name, clientNames.names[id] ?? tradeItemNames[base.name]].filter(Boolean)) {
      const key = name.toLowerCase();
      weaponClasses.set(key, weaponClasses.has(key) && weaponClasses.get(key) !== base.item_class ? null : base.item_class);
    }
  }
  const releaseWeaponClasses = Object.fromEntries([...weaponClasses].filter(([, type]) => type).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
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
    const conversion = VERIFIED_RATE_SKILL_IDS.has(wanted.id)
      ? convertedPhysicalProfile((statSet.static.stats ?? []).map(stat => [stat.id, stat.value]))
      : null;
    const primaryStats = Object.fromEntries((statSet.static.stats ?? []).map((stat) => [stat.id, stat.value]));
    return {
      id: wanted.id,
      name: gem.base_item.display_name,
      nameKo: CONQUEROR_TRIGGER_NAME_KO[wanted.id] ?? clientNames.names[gem.base_item.id] ?? guideGemNames[gem.base_item.display_name] ?? tradeSkillNamesKo.get(gem.base_item.display_name.toLowerCase()) ?? gem.base_item.display_name,
      attr: attribute(gem),
      gemType: 'Attack',
      tagString: tags.join(', '),
      ...(VERIFIED_RATE_SKILL_IDS.has(wanted.id) ? {
        rateWeaponClasses: skill.active_skill.weapon_restrictions,
        convertedPhysicalPct: conversion.pct,
        ...(conversion.damageType ? { convertedPhysicalDamageType: conversion.damageType } : {}),
      } : {}),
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
      ...(VERIFIED_RATE_SKILL_IDS.has(wanted.id)
        ? {
          weaponPhysicalRateModel: wanted.id === 'CyclonePlayer'
            ? 'cyclone_primary'
            : wanted.id === 'LightningArrowPlayer' ? 'projectile_primary' : 'ordinary_primary',
          ...(skill.active_skill.types.includes('RequiresBothHands') ? { rateRequiresBothHands: true } : {}),
          ...(Number.isFinite(primaryStats.skill_minimum_use_time_ms)
            ? { rateMinimumUseTimeMs: primaryStats.skill_minimum_use_time_ms } : {}),
          ...(Number.isFinite(primaryStats.skill_added_attack_time_by_distance_ms)
            ? { rateAddedAttackTimeByDistanceMs: primaryStats.skill_added_attack_time_by_distance_ms } : {}),
        }
        : {}),
      baseMinLv20: 0,
      baseMaxLv20: 0,
      desc: skill.active_skill.description,
    };
  });
  const verifiedById = new Map(verifiedSkills.map((skill) => [skill.id, skill]));
  const brutalitySkill = skills.SupportBrutalityPlayer;
  const brutalityStats = Object.fromEntries(brutalitySkill?.stat_sets?.[0]?.static?.stats?.map((entry) => [entry.id, entry.value]) ?? []);
  const brutality = {
    gainAllAsPhysicalPct: brutalityStats['non_skill_base_all_damage_%_to_gain_as_physical'],
    elementalDamageFinalPct: brutalityStats['support_steel_infusion_elemental_damage_+%_final'],
  };
  if (brutality.gainAllAsPhysicalPct !== 25 || brutality.elementalDamageFinalPct !== -50) {
    throw new Error(`Brutality I source constants changed: ${JSON.stringify(brutality)}`);
  }
  const tmpPob = independentDirectory ? null : mkdtempSync(path.join(tmpdir(), 'wl-pob2-runtime-'));
  try {
    const pobRoot = independentDirectory ?? tmpPob;
    if (tmpPob) unpackBundle(path.join(ROOT, 'src-tauri/pob2/pob2-bundle.bin'), tmpPob);
    verifyIndependentExport(pobRoot, verifiedSkills, brutality, socketableItems);
  } finally {
    if (tmpPob) rmSync(tmpPob, { recursive: true, force: true });
  }
  // Build guides take BaseItemTypes metadata, which can differ from PoB's gem XML gameId.
  const guideItems = new Map();
  const activeById = new Map();
  const supportById = new Map();
  for (const [, gem] of Object.entries(skillGems).sort(([a], [b]) => a.localeCompare(b))) {
    if (gem.base_item?.release_state !== 'released') continue;
    const tags = (gem.tags ?? []).filter((tag) => !['strength', 'dexterity', 'intelligence', 'grants_active_skill'].includes(tag));
    for (const skillId of gem.grants_skills ?? []) {
      const itemId = gem.base_item.id;
      if (/^Metadata\/Items\/Gems?\//.test(itemId)) {
        guideItems.set(skillId, !guideItems.has(skillId) || guideItems.get(skillId) === itemId ? itemId : null);
      }
      const label = gem.base_item.display_name;
      const nameKo = CONQUEROR_TRIGGER_NAME_KO[skillId]
        ?? clientNames.names[gem.base_item.id]
        ?? (!label.startsWith('[DNT') ? clientNames.activeSkills[skills[skillId]?.active_skill?.id] : undefined)
        ?? guideGemNames[label]
        ?? tradeSkillNamesKo.get(label.toLowerCase())
        ?? label;
      if (gem.gem_type === 'support') {
        if (skills[skillId]?.is_support === false) continue;
        if (supportById.has(skillId)) continue;
        const verifiedBrutality = skillId === 'SupportBrutalityPlayer';
        supportById.set(skillId, {
          id: skillId, name: label, nameKo, attr: attribute(gem),
          tagString: tags.join(', '), tags, moreDmgPct: 0, incDmgPct: 0, moreSpeedPct: 0, incSpeedPct: 0,
          critChancePct: 0, critChanceMorePct: 0, critMultiPct: 0, penPct: 0, extraDmgPct: 0,
          manaMult: Number(skills[skillId]?.static?.cost_multiplier ?? 100), spiritAdd: 0,
          desc: gem.support_text ?? skills[skillId]?.active_skill?.description ?? '',
          calculationAvailable: verifiedBrutality,
          ...(verifiedBrutality
            ? { verifiedEffects: brutality }
            : { unavailableReason: '1.0 support effect has not been exported into a compatible PoB2 calculation runtime' }),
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
        id: skillId, name: label, nameKo, attr: attribute(gem),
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
    gameVersion: '1.0.1.2.2', dataVersion: '1_0', source: SOURCE_URL, sourceSha256: SOURCE_SHA256,
    generatedBy: 'scripts/sync-pob2-runtime-1-0.mjs', levelRange: [1, 40],
    activeSkillIds: verifiedSkills.map((skill) => skill.id),
    weaponPhysicalRateSkillIds: [...VERIFIED_RATE_SKILL_IDS],
    coverage: 'verified_attack_base_multiplier_and_weapon_rate',
    independentVerification: {
      source: 'PoB2 0.28.1 (cce19dded6)', matchedRateSkills: VERIFIED_RATE_SKILL_IDS.size, matchedSocketables: socketableItems.length,
      socketableTextVariances: EXPECTED_SOCKETABLE_TEXT_VARIANCES,
      files: INDEPENDENT_FILES,
    },
    limitations: [
      'complete PoB2 1.0 calculation semantics are not available in the pinned public engine',
      'only Brutality I has a verified support effect',
      'socketable catalogue and compatibility are verified, but socketable numerical effects are not applied',
      'passive stat parsing is partial',
      'weapon-origin rate excludes secondary hits, ailments, conversion effects beyond pinned innate conversion, criticals, enemy mitigation, and other skill mechanics',
      'resource costs and skill-specific sustained/channel behaviour are unavailable',
    ],
  };
  const launchTree = JSON.parse(readFileSync(path.join(ROOT, 'public', 'data', 'poe2-tree-1-0.json'), 'utf8'));
  const tree = { ...launchTree, version: '1_0', calculation };
  const guideGemIds = Object.fromEntries([...guideItems].filter(([, id]) => id));
  const gems = { version: '1_0', calculation, releaseWeaponClasses, guideGemIds, activeSkills, supportGems };
  const legacySocketablesPath = path.join(ROOT, 'public', 'data', 'poe2-socketables.json');
  const defaultJewels = existsSync(legacySocketablesPath)
    ? (JSON.parse(readFileSync(legacySocketablesPath, 'utf8')).jewels ?? [])
    : [];
  const socketables = { version: '1_0', calculation, socketables: socketableItems, jewels: defaultJewels };
  const files = {
    'poe2-tree.json': stableJson(tree), 'poe2-gems.json': stableJson(gems),
    'poe2-socketables.json': stableJson(socketables),
  };
  files['runtime-manifest.json'] = stableJson({
    ...calculation,
    files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, { bytes: Buffer.byteLength(text), sha256: sha256(text) }])),
    counts: {
      treeNodes: Object.keys(tree.nodes).length, activeSkills: activeSkills.length, supportGems: supportGems.length,
      calculableActiveSkills: verifiedSkills.length, weaponPhysicalRateSkills: VERIFIED_RATE_SKILL_IDS.size,
      calculableSupportGems: 1, socketables: socketableItems.length,
    },
  });
  return files;
}

function main() {
  const archive = argValue('--archive') ?? process.env.EXILEDATA_1_0_ARCHIVE;
  if (!archive) throw new Error('pass --archive or set EXILEDATA_1_0_ARCHIVE to the pinned ExileData 1.0.0.1 ZIP');
  const independent = argValue('--pob-data');
  const generated = generateRuntimeFiles(path.resolve(archive), independent ? path.resolve(independent) : undefined);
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
