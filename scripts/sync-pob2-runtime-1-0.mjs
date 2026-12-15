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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'data', 'pob2', '1_0');
const SOURCE_SHA256 = 'ef5198bd8d498a252b43c4a930b9817a95fe3944f6f10a3582e3805e94855bec';
const SOURCE_PREFIX = 'poe2-1.0.0.1';
const SOURCE_URL = 'https://data.exiledata.dev/poe2/1.0.0.1/poe2-1.0.0.1.zip';

const VERIFIED_ATTACKS_PATH = path.join(ROOT, 'scripts', 'data', 'verified-launch-attacks.json');
const clientNames = JSON.parse(readFileSync(path.join(ROOT, 'scripts/data/release-client-names-ko.json'), 'utf8'));
const VERIFIED_RATE_SKILL_IDS = new Set([
  'ArmourBreakerPlayer', 'BloodHuntPlayer', 'CullTheWeakPlayer', 'CyclonePlayer', 'DisengagePlayer',
  'EarthquakePlayer', 'EngagePlayer', 'FlickerStrikePlayer', 'GlacialCascadePlayer', 'HaemorrhagePlayer',
  'HandOfChayulaPlayer', 'IceStrikePlayer', 'KillingPalmPlayer', 'LeapSlamPlayer', 'LunarAssaultPlayer',
  'LightningArrowPlayer', 'PrimalStrikesPlayer', 'RakePlayer', 'ShatteringSpitePlayer', 'SiphoningStrikePlayer', 'SkewerPlayer',
  'StormWavePlayer', 'ThunderousLeapPlayer', 'WaveOfFrostPlayer', 'GaleStrikePlayer', 'WingBlastPlayer',
]);
const INDEPENDENT_FILES = {
  'Skills/act_str.min.json': 'd6bcfcd176e7f2aecb7eeef2c7eea19bf3a00dea7f1d62a18d811e754d726ac3',
  'Skills/act_dex.min.json': '4b637c51ce54d648acbc131f2e77ed96541d72f9dc317e4beb9b0c048ecba559',
  'Skills/act_int.min.json': 'deba7e3dc1cdd34e9f1168b6f7c2aac369fe0516f2a6f7804fea5a022eb0741a',
  'Skills/sup_str.min.json': '38b6e89346f683cca07dc4e760067d6fbaf99b794f5e633de911305d2f74e7d8',
  'ModRunes.min.json': '50b3da39e8e4d8c45b021cfb6b25896d3ceffe29c55b2849ceeaf9120d88be77',
};
const EXPECTED_SOCKETABLE_TEXT_VARIANCES = {
  normal: [],
  bonded: ['Rune of the Blossom'],
};
// The independent export stores active skill types as one-based numeric keys;
// active_skill_types.min.json identifies zero-based entry 247 as RequiresBothHands.
const INDEPENDENT_REQUIRES_BOTH_HANDS_SKILL_TYPE = '248';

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
      nameKo: clientNames.names[id] ?? base.name,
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

function verifyIndependentExport(directory, verifiedSkills, brutality, socketables) {
  const loaded = {};
  let modRunes;
  for (const [relative, expected] of Object.entries(INDEPENDENT_FILES)) {
    const bytes = readFileSync(path.join(directory, relative));
    const actual = sha256(bytes);
    if (actual !== expected) throw new Error(`independent GGPK export hash mismatch for ${relative}: expected ${expected}, got ${actual}`);
    if (relative === 'ModRunes.min.json') modRunes = JSON.parse(bytes);
    else Object.assign(loaded, JSON.parse(bytes));
  }
  const byId = new Map(verifiedSkills.map((skill) => [skill.id, skill]));
  for (const id of VERIFIED_RATE_SKILL_IDS) {
    const source = loaded[id];
    const generated = byId.get(id);
    if (!source || !generated) throw new Error(`independent GGPK export is missing verified rate skill ${id}`);
    const independentConversion = convertedPhysicalProfile(source.statSets[0].constantStats ?? []);
    if (independentConversion.pct !== generated.convertedPhysicalPct ||
        independentConversion.damageType !== generated.convertedPhysicalDamageType) {
      throw new Error(`independent GGPK physical conversion mismatch for ${id}`);
    }
    for (let level = 1; level <= 40; level++) {
      if (Math.round(Number(source.levels[level - 1]?.baseMultiplier) * 100) !== generated.damageMultiplierByLevel[String(level)]) {
        throw new Error(`independent GGPK coefficient mismatch for ${id} level ${level}`);
      }
    }
    if (Number(source.levels[0]?.attackSpeedMultiplier ?? 0) !== generated.attackSpeedModifierPct) {
      throw new Error(`independent GGPK attack speed mismatch for ${id}`);
    }
    const independentStats = Object.fromEntries(source.statSets[0].constantStats ?? []);
    const independentRequiresBothHands = source.skillTypes?.[INDEPENDENT_REQUIRES_BOTH_HANDS_SKILL_TYPE] === true;
    if (independentRequiresBothHands !== (generated.rateRequiresBothHands === true) ||
        independentStats.skill_minimum_use_time_ms !== generated.rateMinimumUseTimeMs ||
        independentStats.skill_added_attack_time_by_distance_ms !== generated.rateAddedAttackTimeByDistanceMs) {
      throw new Error(`independent GGPK rate profile mismatch for ${id}`);
    }
    if (id === 'LightningArrowPlayer') {
      const independentRestrictions = Object.keys(source.weaponTypes ?? {}).sort();
      if (JSON.stringify(independentRestrictions) !== JSON.stringify([...(generated.rateWeaponClasses ?? [])].sort())) {
        throw new Error(`independent GGPK weapon restriction mismatch for ${id}`);
      }
      const projectile = source.statSets?.find((set) => set.label === 'Projectile');
      const beam = source.statSets?.find((set) => set.label === 'Beam');
      if (!projectile || convertedPhysicalProfile(projectile.constantStats ?? []).pct !== 80 ||
          !beam || convertedPhysicalProfile(beam.constantStats ?? []).pct !== 100) {
        throw new Error('independent GGPK Lightning Arrow projectile/beam conversion constants changed');
      }
    }
  }
  const support = loaded.SupportBrutalityPlayer;
  const constants = Object.fromEntries(support?.statSets?.[0]?.constantStats ?? []);
  if (constants['non_skill_base_all_damage_%_to_gain_as_physical'] !== brutality.gainAllAsPhysicalPct ||
      constants['support_steel_infusion_elemental_damage_+%_final'] !== brutality.elementalDamageFinalPct) {
    throw new Error('independent GGPK Brutality I constants do not match ExileData');
  }
  if (!modRunes || Object.keys(modRunes).length !== 318 || socketables.length !== 318) {
    throw new Error(`independent socketable census mismatch: archive=${socketables.length}, GGPK=${Object.keys(modRunes ?? {}).length}`);
  }
  const byName = new Map(Object.entries(modRunes).map(([name, variants]) => [normalizedName(name), variants]));
  const normalLineMismatches = [];
  const bondedLineMismatches = [];
  for (const item of socketables) {
    const variants = byName.get(normalizedName(item.name));
    if (!variants) throw new Error(`independent GGPK export is missing socketable ${item.name}`);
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
    throw new Error(`independent GGPK socketable line mismatches: normal=${normalLineMismatches.join('|')}; bonded=${bondedLineMismatches.join('|')}`);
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
    for (const name of [base.name, clientNames.names[id]].filter(Boolean)) {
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
      nameKo: clientNames.names[gem.base_item.id] ?? gem.base_item.display_name,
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
  if (!independentDirectory) throw new Error('--pob-data is required to verify the 1.0 socketable catalogue against the GGPK export');
  verifyIndependentExport(independentDirectory, verifiedSkills, brutality, socketableItems);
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
      const nameKo = clientNames.names[gem.base_item.id] ?? (!label.startsWith('[DNT')
        ? clientNames.activeSkills[skills[skillId]?.active_skill?.id] : undefined) ?? label;
      if (gem.gem_type === 'support') {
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
    gameVersion: '1.0.0.1', dataVersion: '1_0', source: SOURCE_URL, sourceSha256: SOURCE_SHA256,
    generatedBy: 'scripts/sync-pob2-runtime-1-0.mjs', levelRange: [1, 40],
    activeSkillIds: verifiedSkills.map((skill) => skill.id),
    weaponPhysicalRateSkillIds: [...VERIFIED_RATE_SKILL_IDS],
    coverage: 'verified_attack_base_multiplier_and_weapon_rate',
    independentVerification: {
      source: 'GGPK export-pob', matchedRateSkills: VERIFIED_RATE_SKILL_IDS.size, matchedSocketables: socketableItems.length,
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
