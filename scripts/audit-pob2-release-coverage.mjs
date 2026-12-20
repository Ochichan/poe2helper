#!/usr/bin/env node
/**
 * Census released PoE 2 1.0 gem grants against native PoB data, weapon families,
 * and every class/ascendancy exposed by the 1.0 tree.
 *
 * This audit is intentionally not a runtime smoke test. "verified" means the
 * checked-in runtime explicitly declares calculation coverage and both the raw
 * released catalogue and native PoB export contain the grant. Missing source is
 * unsupported; exact weapon mismatches are invalid; all other source-backed but
 * unproved cases remain unverified.
 *
 * Usage:
 *   node scripts/audit-pob2-release-coverage.mjs \
 *     --native-data /path/to/export-pob/Data \
 *     --pob-source /path/to/pob2/source \
 *     --release-skills /path/to/ExileData/skills.min.json
 *   node scripts/audit-pob2-release-coverage.mjs ... --verify
 */
import { formatCoverageReport } from './format-coverage-report.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_RUNTIME_DIR = path.join(ROOT, 'public', 'data', 'pob2', '1_0');
const DEFAULT_OUTPUT = path.join(ROOT, 'docs', 'evidence', '1.0-readiness', 'runtime-coverage.json');
const SKILL_FILES = [
  'act_str.json', 'act_dex.json', 'act_int.json', 'other.json', 'minion.json',
  'spectre.json', 'sup_str.json', 'sup_dex.json', 'sup_int.json',
];
const WEAPON_SOURCES = [
  ['Axe', 'axe'], ['Bow', 'bow'], ['Claw', 'claw'], ['Crossbow', 'crossbow'],
  ['Dagger', 'dagger'], ['Fishing Rod', 'fishing'], ['Flail', 'flail'],
  ['Mace', 'mace'], ['Spear', 'spear'], ['Staff', 'staff'],
  ['Sceptre', 'sceptre'], ['Sword', 'sword'], ['Talisman', 'talisman'],
  ['Trap Tool', 'traptool'], ['Wand', 'wand'],
];
const OFF_HAND_FAMILIES = new Set(['Buckler', 'CrestShield', 'Focus', 'Quiver', 'Targe', 'TowerShield']);
const RELEASED_EQUIPMENT_CLASSES = new Set([
  'One Hand Axe', 'Two Hand Axe', 'Bow', 'Claw', 'Crossbow', 'Dagger', 'Flail',
  'One Hand Mace', 'Two Hand Mace', 'Spear', 'Staff', 'Warstaff', 'Sceptre',
  'One Hand Sword', 'Two Hand Sword', 'Talisman', 'TrapTool', 'Wand',
  ...OFF_HAND_FAMILIES,
]);
const NATIVE_SAMPLE_SOURCES = {
  'One Hand Axe': 'axe.json', 'Two Hand Axe': 'axe.json', Bow: 'bow.json', Claw: 'claw.json',
  Crossbow: 'crossbow.json', Dagger: 'dagger.json', Flail: 'flail.json',
  'One Hand Mace': 'mace.json', 'Two Hand Mace': 'mace.json', Spear: 'spear.json',
  Staff: 'staff.json', Sceptre: 'sceptre.json', 'One Hand Sword': 'sword.json',
  'Two Hand Sword': 'sword.json', Talisman: 'talisman.json', TrapTool: 'traptool.json',
  Wand: 'wand.json', Focus: 'focus.json', Quiver: 'quiver.json', Warstaff: 'staff.json',
  Buckler: 'shield.json', CrestShield: 'shield.json', Targe: 'shield.json', TowerShield: 'shield.json',
};

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function stableJson(value) {
  return formatCoverageReport(value);
}

function countBy(values, key) {
  const result = {};
  for (const value of values) {
    const name = typeof key === 'function' ? key(value) : value[key];
    result[name] = (result[name] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

function sortedUnique(values) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function sample(values, limit = 20) {
  return sortedUnique(values).slice(0, limit);
}

function loadNativeSkills(nativeData) {
  const skills = {};
  const sources = {};
  for (const file of SKILL_FILES) {
    const absolute = path.join(nativeData, 'Skills', file);
    const entries = readJson(absolute);
    for (const [id, skill] of Object.entries(entries)) {
      if (skills[id]) throw new Error(`duplicate native skill ${id} in ${sources[id]} and ${file}`);
      skills[id] = skill;
      sources[id] = `Skills/${file}`;
    }
  }
  return { skills, sources };
}

function loadLegacyNativeWeaponCensus(nativeData) {
  const families = WEAPON_SOURCES.map(([name, file]) => {
    const absolute = path.join(nativeData, 'Bases', `${file}.json`);
    const bases = Object.values(readJson(absolute));
    if (!bases.length) throw new Error(`native weapon family ${file} has no bases`);
    return {
      name,
      source: `Bases/${file}.json`,
      baseCount: bases.length,
      baseTypes: sortedUnique(bases.map((base) => base.type).filter(Boolean)),
    };
  });
  families.push({ name: 'Unarmed', source: 'native weaponTypes=None', baseCount: 0, baseTypes: ['None'] });
  return families.sort((a, b) => a.name.localeCompare(b.name));
}

export function releasedEquipmentFamilies(baseItems) {
  const counts = new Map();
  for (const base of Object.values(baseItems)) {
    if (!['released', 'unique_only'].includes(base.release_state)) continue;
    const family = String(base.item_class ?? '');
    if (!RELEASED_EQUIPMENT_CLASSES.has(family)) continue;
    counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  const families = [...counts].map(([name, baseCount]) => {
    const nativeSource = NATIVE_SAMPLE_SOURCES[name];
    return {
      name,
      role: OFF_HAND_FAMILIES.has(name) ? 'off_hand' : 'weapon',
      source: 'base_items.min.json',
      baseCount,
      baseTypes: [name],
      sampleAvailable: Boolean(nativeSource),
      nativeSampleSource: nativeSource ? `Bases/${nativeSource}` : null,
      nativeSampleType: nativeSource ? name : null,
      nativeSampleName: null,
    };
  });
  families.push({
    name: 'Unarmed', role: 'unarmed', source: 'skills.min.json', baseCount: 0,
    baseTypes: ['Unarmed'], sampleAvailable: true, nativeSampleSource: null, nativeSampleType: 'None',
    nativeSampleName: 'Unarmed',
  });
  return families.sort((a, b) => a.name.localeCompare(b.name));
}

export function nativeBaseMatchesFamily(name, base, family, releasedNames) {
  if (!releasedNames.has(name)) return false;
  const tags = base.tags ?? {};
  if (family === 'Warstaff') return base.subType === 'Warstaff' || tags.warstaff === true;
  if (family === 'Staff') return base.type === 'Staff' && base.subType !== 'Warstaff' && tags.warstaff !== true;
  if (family === 'Buckler') return base.type === 'Shield' && tags.buckler === true;
  if (family === 'CrestShield') return base.type === 'Shield' && tags.crest === true;
  if (family === 'Targe') return base.type === 'Shield' && tags.targe === true;
  if (family === 'TowerShield') {
    return base.type === 'Shield' && tags.buckler !== true && tags.crest !== true && tags.targe !== true;
  }
  return base.type === family;
}

function attachNativeFamilySamples(nativeData, releaseBaseItems, families) {
  const releasedNamesByFamily = new Map();
  for (const base of Object.values(releaseBaseItems)) {
    if (!['released', 'unique_only'].includes(base.release_state) || !base.name) continue;
    const names = releasedNamesByFamily.get(base.item_class) ?? new Set();
    names.add(base.name);
    releasedNamesByFamily.set(base.item_class, names);
  }
  return families.map((family) => {
    if (family.name === 'Unarmed') return family;
    if (!family.nativeSampleSource) return { ...family, sampleAvailable: false };
    const nativeFile = path.join(nativeData, family.nativeSampleSource);
    if (!existsSync(nativeFile)) return { ...family, sampleAvailable: false, nativeSampleName: null };
    const releasedNames = releasedNamesByFamily.get(family.name) ?? new Set();
    const selected = Object.entries(readJson(nativeFile))
      .sort(([a], [b]) => a.localeCompare(b))
      .find(([name, base]) => nativeBaseMatchesFamily(name, base, family.name, releasedNames));
    if (!selected) return { ...family, sampleAvailable: false, nativeSampleName: null };
    const [nativeSampleName, base] = selected;
    return {
      ...family,
      sampleAvailable: true,
      nativeSampleName,
      nativeSampleType: base.type,
      nativeSampleSubType: base.subType ?? null,
    };
  });
}

export function classifyWeaponApplicability({
  releaseSkill,
  families,
  contextual = false,
  support = false,
}) {
  const familyNames = families.map((family) => family.name);
  if (support) {
    return { mode: 'support_requires_active_skill', valid: [], invalid: [], unresolved: [...familyNames], restrictions: [], unmatchedRestrictions: [] };
  }
  if (contextual) {
    return { mode: 'additional_effect_requires_parent', valid: [], invalid: [], unresolved: [...familyNames], restrictions: [], unmatchedRestrictions: [] };
  }
  if (!releaseSkill) {
    return { mode: 'missing_release_skill', valid: [], invalid: [], unresolved: [...familyNames], restrictions: [], unmatchedRestrictions: [] };
  }
  if (!releaseSkill.active_skill) {
    return { mode: 'missing_release_active_skill', valid: [], invalid: [], unresolved: [...familyNames], restrictions: [], unmatchedRestrictions: [] };
  }
  const raw = releaseSkill.active_skill.weapon_restrictions;
  if (!Array.isArray(raw)) {
    return { mode: 'missing_release_weapon_restrictions', valid: [], invalid: [], unresolved: [...familyNames], restrictions: [], unmatchedRestrictions: [] };
  }
  const restrictions = sortedUnique(raw.map(String));
  const releasedNames = new Set(familyNames);
  const unmatchedRestrictions = restrictions.filter((restriction) => !releasedNames.has(restriction));
  if (restrictions.length === 0) {
    const valid = families.filter((family) => family.role !== 'off_hand').map((family) => family.name);
    const unresolved = families.filter((family) => family.role === 'off_hand').map((family) => family.name);
    return { mode: 'release_explicit_unrestricted', valid, invalid: [], unresolved, restrictions, unmatchedRestrictions };
  }
  const valid = familyNames.filter((family) => restrictions.includes(family));
  const unresolved = families.filter((family) => !valid.includes(family.name)
    && (family.role === 'off_hand' || unmatchedRestrictions.length > 0)).map((family) => family.name);
  const invalid = familyNames.filter((family) => !valid.includes(family) && !unresolved.includes(family));
  return { mode: 'release_weapon_restrictions', valid, invalid, unresolved, restrictions, unmatchedRestrictions };
}

function loadPobTreeClasses(treeFile, luajit) {
  const source = String.raw`
local tree = assert(loadfile(arg[0]))()
for _, class in ipairs(tree.classes or {}) do
  io.write("C\t", tostring(class.name), "\t", tostring(class.base_str), "\t", tostring(class.base_dex), "\t", tostring(class.base_int), "\n")
  for _, asc in ipairs(class.ascendancies or {}) do
    io.write("A\t", tostring(class.name), "\t", tostring(asc.id), "\t", tostring(asc.internalId), "\t", tostring(asc.name), "\n")
  end
end
`;
  const output = execFileSync(luajit, ['-e', source, treeFile], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const classes = new Map();
  for (const line of output.trim().split('\n')) {
    if (!line) continue;
    const fields = line.split('\t');
    if (fields[0] === 'C') {
      classes.set(fields[1], {
        name: fields[1],
        baseStr: Number(fields[2]),
        baseDex: Number(fields[3]),
        baseInt: Number(fields[4]),
        ascendancies: [],
      });
    } else if (fields[0] === 'A') {
      const owner = classes.get(fields[1]);
      if (!owner) throw new Error(`PoB tree listed ascendancy before class: ${line}`);
      owner.ascendancies.push({ id: fields[2], officialId: fields[3], name: fields[4] });
    } else {
      throw new Error(`unexpected PoB tree census line: ${line}`);
    }
  }
  return classes;
}

function nativeGrantIndex(nativeGems) {
  const grants = new Map();
  const add = (effectId, role, metadataId, gem) => {
    if (!effectId) return;
    const entry = grants.get(effectId) ?? { primary: [], additional: [], names: [] };
    entry[role].push(metadataId);
    entry.names.push(gem.name);
    grants.set(effectId, entry);
  };
  for (const [metadataId, gem] of Object.entries(nativeGems)) {
    add(gem.grantedEffectId, 'primary', metadataId, gem);
    for (const [key, effectId] of Object.entries(gem)) {
      if (/^additionalGrantedEffectId\d+$/.test(key)) add(effectId, 'additional', metadataId, gem);
    }
  }
  for (const entry of grants.values()) {
    entry.primary = sortedUnique(entry.primary);
    entry.additional = sortedUnique(entry.additional);
    entry.names = sortedUnique(entry.names);
  }
  return grants;
}

function classCensus(runtimeTree, pobClasses) {
  const classes = [];
  const variants = [];
  for (const runtimeClass of runtimeTree.classes) {
    const sourceClass = pobClasses.get(runtimeClass.name);
    const classReasons = [];
    if (!sourceClass) classReasons.push('missing_pob_tree_class');
    if (sourceClass && (runtimeClass.baseStr !== sourceClass.baseStr
      || runtimeClass.baseDex !== sourceClass.baseDex || runtimeClass.baseInt !== sourceClass.baseInt)) {
      classReasons.push('base_attributes_mismatch_pob_tree');
    }
    if (!runtimeClass.startNodeId) classReasons.push('missing_runtime_start_node');
    const classStatus = classReasons.includes('missing_pob_tree_class') ? 'unsupported'
      : classReasons.length ? 'unverified' : 'verified';
    variants.push({
      id: runtimeClass.id,
      classId: runtimeClass.id,
      className: runtimeClass.name,
      ascendancyId: null,
      ascendancyName: null,
      status: classStatus,
      reasons: classReasons,
    });
    const ascendancies = runtimeClass.ascendancies.map((asc) => {
      const sourceAsc = sourceClass?.ascendancies.find((candidate) => candidate.officialId === asc.officialId && candidate.name === asc.name);
      const reasons = [];
      if (!sourceAsc) reasons.push('missing_pob_tree_ascendancy');
      if (!asc.startNodeId) reasons.push('missing_runtime_start_node');
      const status = reasons.includes('missing_pob_tree_ascendancy') ? 'unsupported'
        : reasons.length ? 'unverified' : 'verified';
      variants.push({
        id: `${runtimeClass.id}/${asc.id}`,
        classId: runtimeClass.id,
        className: runtimeClass.name,
        ascendancyId: asc.id,
        ascendancyName: asc.name,
        officialId: asc.officialId,
        status,
        reasons,
      });
      return { ...asc, status, reasons };
    });
    classes.push({
      id: runtimeClass.id,
      name: runtimeClass.name,
      startNodeId: runtimeClass.startNodeId,
      status: classStatus,
      reasons: classReasons,
      ascendancies,
    });
  }
  const sourceOnlyClasses = [...pobClasses.keys()].filter((name) => !runtimeTree.classes.some((entry) => entry.name === name));
  const sourceOnlyAscendancies = [...pobClasses.values()].flatMap((sourceClass) => sourceClass.ascendancies
    .filter((asc) => !runtimeTree.classes.some((runtimeClass) => runtimeClass.name === sourceClass.name
      && runtimeClass.ascendancies.some((runtimeAsc) => runtimeAsc.officialId === asc.officialId)))
    .map((asc) => `${sourceClass.name}/${asc.name}`));
  return { classes, variants, sourceOnlyClasses, sourceOnlyAscendancies };
}

function classifyGem(entry, kind, nativeSkills, nativeSources, grants, runtimeCalculation, releaseSkills, families) {
  const nativeSkill = nativeSkills[entry.id];
  const grant = grants.get(entry.id);
  const reasons = [];
  if (!nativeSkill) reasons.push('missing_native_skill');
  if (!grant) reasons.push('missing_native_gem_grant');
  const explicitlyCalculable = entry.calculationAvailable === true;
  const declaredActive = kind === 'active' && runtimeCalculation.activeSkillIds.has(entry.id);
  if (explicitlyCalculable && kind === 'active' && !declaredActive) reasons.push('calculation_flag_not_in_manifest');
  if (explicitlyCalculable && !nativeSkill) reasons.push('calculation_claim_without_native_skill');
  const unsupported = reasons.some((reason) => ['missing_native_skill', 'missing_native_gem_grant'].includes(reason));
  const verified = explicitlyCalculable && !unsupported && (kind !== 'active' || declaredActive);
  if (!verified && !unsupported) reasons.push('calculation_not_verified');

  const directSupport = kind === 'support' || nativeSkill?.support === true || releaseSkills[entry.id]?.is_support === true;
  const contextual = !directSupport && (grant?.primary.length ?? 0) === 0 && (grant?.additional.length ?? 0) > 0;
  const weaponApplicability = classifyWeaponApplicability({
    releaseSkill: releaseSkills[entry.id], families, contextual, support: directSupport,
  });

  return {
    id: entry.id,
    name: entry.name,
    kind,
    catalogueKinds: entry.catalogueKinds ?? [kind],
    status: unsupported ? 'unsupported' : verified ? 'verified' : 'unverified',
    verificationScope: verified ? (kind === 'active' ? runtimeCalculation.coverage : 'declared_support_effect') : null,
    reasons: sortedUnique(reasons),
    native: {
      skillSource: nativeSources[entry.id] ?? null,
      support: directSupport,
      primaryGemIds: grant?.primary ?? [],
      additionalGemIds: grant?.additional ?? [],
      grantNames: grant?.names ?? [],
    },
    weaponApplicability,
  };
}

function matrixStatus(gem, family, variant) {
  const applicability = gem.weaponApplicability;
  if (applicability.invalid.includes(family)) return 'invalid';
  if (gem.status === 'unsupported' || variant.status === 'unsupported') return 'unsupported';
  if (applicability.unresolved.includes(family)) return 'unverified';
  if (gem.status === 'unverified' || variant.status === 'unverified') return 'unverified';
  return 'verified';
}

export function buildCoverage({ nativeData, pobSource, runtimeDir, releaseSkillsFile, luajit = 'luajit' }) {
  const runtimeGemsPath = path.join(runtimeDir, 'poe2-gems.json');
  const runtimeTreePath = path.join(runtimeDir, 'poe2-tree.json');
  const nativeGemsPath = path.join(nativeData, 'Gems.json');
  const pobTreePath = path.join(pobSource, 'src', 'TreeData', '1_0', 'tree.lua');
  const releaseBaseItemsPath = path.join(path.dirname(releaseSkillsFile), 'base_items.min.json');
  const required = [runtimeGemsPath, runtimeTreePath, nativeGemsPath, pobTreePath, releaseSkillsFile, releaseBaseItemsPath];
  for (const file of required) if (!existsSync(file)) throw new Error(`missing coverage input: ${file}`);

  const runtimeGems = readJson(runtimeGemsPath);
  const runtimeTree = readJson(runtimeTreePath);
  const nativeGems = readJson(nativeGemsPath);
  const releaseSkills = readJson(releaseSkillsFile);
  const releaseBaseItems = readJson(releaseBaseItemsPath);
  const { skills: nativeSkills, sources: nativeSources } = loadNativeSkills(nativeData);
  const legacyNativeWeaponCensus = loadLegacyNativeWeaponCensus(nativeData);
  const weaponFamilies = attachNativeFamilySamples(nativeData, releaseBaseItems, releasedEquipmentFamilies(releaseBaseItems));
  const familyNames = weaponFamilies.map((family) => family.name);
  const pobClasses = loadPobTreeClasses(pobTreePath, luajit);
  const classData = classCensus(runtimeTree, pobClasses);
  const grants = nativeGrantIndex(nativeGems);
  const activeSkillIds = new Set(runtimeGems.calculation?.activeSkillIds ?? []);
  const runtimeCalculation = {
    coverage: runtimeGems.calculation?.coverage ?? 'unspecified',
    activeSkillIds,
  };

  const catalogue = new Map();
  const duplicateCatalogueKinds = [];
  for (const [kind, entries] of [['active', runtimeGems.activeSkills], ['support', runtimeGems.supportGems]]) {
    for (const entry of entries) {
      const candidates = catalogue.get(entry.id) ?? [];
      candidates.push({ kind, entry });
      catalogue.set(entry.id, candidates);
    }
  }
  const gems = [];
  for (const [id, candidates] of catalogue) {
    const kinds = sortedUnique(candidates.map((candidate) => candidate.kind));
    const kind = kinds.length === 1 ? kinds[0] : 'ambiguous';
    if (kinds.length > 1) duplicateCatalogueKinds.push(id);
    const preferred = candidates.find((candidate) => nativeSkills[id]?.support === (candidate.kind === 'support')) ?? candidates[0];
    gems.push(classifyGem({ ...preferred.entry, catalogueKinds: kinds }, kind,
      nativeSkills, nativeSources, grants, runtimeCalculation, releaseSkills, weaponFamilies));
  }
  gems.sort((a, b) => a.id.localeCompare(b.id));

  const statuses = ['verified', 'unverified', 'unsupported', 'invalid'];
  const matrixCounts = Object.fromEntries(statuses.map((status) => [status, 0]));
  const byWeaponFamily = Object.fromEntries(familyNames.map((family) => [family,
    Object.fromEntries(statuses.map((status) => [status, 0]))]));
  const byClassVariant = Object.fromEntries(classData.variants.map((variant) => [variant.id,
    Object.fromEntries(statuses.map((status) => [status, 0]))]));
  for (const gem of gems) {
    for (const family of familyNames) {
      for (const variant of classData.variants) {
        const status = matrixStatus(gem, family, variant);
        matrixCounts[status]++;
        byWeaponFamily[family][status]++;
        byClassVariant[variant.id][status]++;
      }
    }
  }
  const totalCells = gems.length * familyNames.length * classData.variants.length;
  if (Object.values(matrixCounts).reduce((sum, value) => sum + value, 0) !== totalCells) {
    throw new Error('coverage matrix counts do not add up');
  }

  const missingNativeSkill = gems.filter((gem) => gem.reasons.includes('missing_native_skill'));
  const missingNativeGrant = gems.filter((gem) => gem.reasons.includes('missing_native_gem_grant'));
  const claimedWithoutNative = gems.filter((gem) => gem.reasons.includes('calculation_claim_without_native_skill'));
  const directSupports = gems.filter((gem) => gem.weaponApplicability.mode === 'support_requires_active_skill');
  const contextualEffects = gems.filter((gem) => gem.weaponApplicability.mode === 'additional_effect_requires_parent');
  const missingReleaseRestrictions = gems.filter((gem) => [
    'missing_release_skill', 'missing_release_active_skill', 'missing_release_weapon_restrictions',
  ].includes(gem.weaponApplicability.mode));
  const unmatchedReleaseRestrictions = gems.filter((gem) => gem.weaponApplicability.unmatchedRestrictions.length > 0);
  const unverifiedGems = gems.filter((gem) => gem.status === 'unverified');
  const invalidWeaponPairs = gems.reduce((sum, gem) => sum + gem.weaponApplicability.invalid.length, 0);
  const sourceOnlyGrants = [...grants.keys()].filter((id) => !catalogue.has(id));
  const unverifiedVariants = classData.variants.filter((variant) => variant.status !== 'verified');
  const masterAtArms = classData.variants.find((variant) => variant.officialId === 'Duelist1');
  if (!masterAtArms || masterAtArms.ascendancyName !== 'Master at Arms') {
    throw new Error('1.0 class census is missing Master at Arms (Duelist1)');
  }

  const inputFiles = {
    runtimeGems: runtimeGemsPath,
    runtimeTree: runtimeTreePath,
    nativeGems: nativeGemsPath,
    releaseSkills: releaseSkillsFile,
    releaseBaseItems: releaseBaseItemsPath,
    nativeExportReport: path.join(nativeData, 'export_report.json'),
    pobTree: pobTreePath,
    pobSkillStatMap: path.join(pobSource, 'src', 'Data', 'SkillStatMap.lua'),
    pobCalcOffence: path.join(pobSource, 'src', 'Modules', 'CalcOffence.lua'),
    auditScript: fileURLToPath(import.meta.url),
    releaseMechanics: path.join(ROOT, 'scripts', 'fixtures', 'pob2-release-mechanics.lua'),
    ancillaryStatSets: path.join(ROOT, 'scripts', 'fixtures', 'pob2-release-ancillary-statsets.lua'),
  };
  for (const file of SKILL_FILES) inputFiles[`native:${file}`] = path.join(nativeData, 'Skills', file);
  const releaseDataDir = path.dirname(releaseSkillsFile);
  const sourceLabel = (file) => file.startsWith(`${nativeData}${path.sep}`)
    ? `<native-data>/${path.relative(nativeData, file).split(path.sep).join('/')}`
    : file.startsWith(`${pobSource}${path.sep}`)
      ? `<pob-source>/${path.relative(pobSource, file).split(path.sep).join('/')}`
      : file.startsWith(`${releaseDataDir}${path.sep}`)
        ? `<release-data>/${path.relative(releaseDataDir, file).split(path.sep).join('/')}`
        : path.relative(ROOT, file).split(path.sep).join('/');
  const inputs = Object.fromEntries(Object.entries(inputFiles).map(([name, file]) => [name, {
    path: sourceLabel(file),
    sha256: existsSync(file) ? sha256File(file) : null,
  }]));

  const failingCategories = [
    {
      code: 'missing_native_skill', status: 'unsupported', count: missingNativeSkill.length,
      examples: sample(missingNativeSkill.map((gem) => gem.id)),
    },
    {
      code: 'missing_native_gem_grant', status: 'unsupported', count: missingNativeGrant.length,
      examples: sample(missingNativeGrant.map((gem) => gem.id)),
    },
    {
      code: 'calculation_claim_without_native_skill', status: 'unsupported', count: claimedWithoutNative.length,
      examples: sample(claimedWithoutNative.map((gem) => gem.id)),
    },
    {
      code: 'calculation_not_verified', status: 'unverified', count: unverifiedGems.length,
      examples: sample(unverifiedGems.map((gem) => gem.id)),
    },
    {
      code: 'support_requires_active_skill_context', status: 'unverified', count: directSupports.length,
      matrixCells: directSupports.length * familyNames.length * classData.variants.length,
      examples: sample(directSupports.map((gem) => gem.id)),
    },
    {
      code: 'additional_effect_requires_parent_context', status: 'unverified', count: contextualEffects.length,
      matrixCells: contextualEffects.length * familyNames.length * classData.variants.length,
      examples: sample(contextualEffects.map((gem) => gem.id)),
    },
    {
      code: 'missing_release_weapon_restriction_source', status: 'unverified', count: missingReleaseRestrictions.length,
      matrixCells: missingReleaseRestrictions.length * familyNames.length * classData.variants.length,
      examples: sample(missingReleaseRestrictions.map((gem) => gem.id)),
    },
    {
      code: 'restriction_token_without_released_item_family', status: 'unverified', count: unmatchedReleaseRestrictions.length,
      examples: sample(unmatchedReleaseRestrictions.map((gem) => gem.id)),
    },
    {
      code: 'game_declared_weapon_mismatch', status: 'invalid', count: invalidWeaponPairs,
      matrixCells: invalidWeaponPairs * classData.variants.length,
      examples: sample(gems.filter((gem) => gem.weaponApplicability.invalid.length).map((gem) => gem.id)),
    },
    {
      code: 'class_variant_not_source_verified', status: 'unverified', count: unverifiedVariants.length,
      examples: unverifiedVariants.map((variant) => variant.id),
    },
    {
      code: 'native_grant_not_in_released_catalogue', status: 'unverified', count: sourceOnlyGrants.length,
      examples: sample(sourceOnlyGrants),
    },
    {
      code: 'released_catalogue_kind_collision', status: 'unsupported', count: duplicateCatalogueKinds.length,
      examples: sample(duplicateCatalogueKinds),
    },
  ];

  return {
    schemaVersion: 2,
    gameVersion: runtimeGems.calculation?.gameVersion ?? null,
    dataVersion: runtimeTree.version,
    generatedBy: 'scripts/audit-pob2-release-coverage.mjs',
    reproduce: 'node scripts/audit-pob2-release-coverage.mjs --native-data <export-pob/Data> --pob-source <PoB2-source> --release-skills <ExileData/skills.min.json> --verify',
    semantics: {
      gemUnit: 'released granted-effect ID from poe2-gems.json (not a claim that every additional effect is standalone)',
      matrix: 'released grant ID × exact released item family/equipment state × base-class-or-ascendancy build variant',
      precedence: ['invalid', 'unsupported', 'unverified', 'verified'],
      verified: 'runtime explicitly declares calculation coverage and native PoB has both the skill and a released gem grant',
      unverified: 'source-backed but calculation semantics or required active-skill context are not proved',
      unsupported: 'native PoB skill or gem-grant source is absent',
      invalid: 'pinned ExileData active_skill.weapon_restrictions explicitly excludes this exact main-weapon family with no unmatched restriction token',
      weaponSource: 'exact active_skill.weapon_restrictions from pinned ExileData skills.min.json; missing fields, off-hand pairing, support carriers and additional granted effects remain unresolved',
      caveat: 'verified is bounded by the calculation coverage string and is not a complete DPS claim',
    },
    inputs,
    runtimeCalculation: {
      coverage: runtimeGems.calculation?.coverage ?? null,
      declaredActiveSkillCount: activeSkillIds.size,
      declaredWeaponRateSkillCount: runtimeGems.calculation?.weaponPhysicalRateSkillIds?.length ?? 0,
      limitations: runtimeGems.calculation?.limitations ?? [],
    },
    dimensions: {
      grants: { total: gems.length, byKind: countBy(gems, 'kind') },
      weaponFamilies: { total: familyNames.length, entries: weaponFamilies },
      legacyNativeWeaponCensus: {
        total: legacyNativeWeaponCensus.length,
        meaning: 'normalized ggpk-explorer/PoB base-file census only; never used to infer compatibility',
        entries: legacyNativeWeaponCensus,
      },
      classes: { total: classData.classes.length, ascendancies: classData.classes.reduce((sum, entry) => sum + entry.ascendancies.length, 0) },
      buildVariants: { total: classData.variants.length, baseClasses: classData.classes.length, ascendancies: classData.variants.length - classData.classes.length },
      matrixCells: totalCells,
    },
    sourceParity: {
      nativeSkillCount: Object.keys(nativeSkills).length,
      nativeGemItemCount: Object.keys(nativeGems).length,
      nativeGrantCount: grants.size,
      releaseSkillRecordCount: Object.keys(releaseSkills).length,
      releasedEquipmentFamilyCount: familyNames.length,
      releasedCatalogueGrantCount: catalogue.size,
      releasedCatalogueKindCollisionCount: duplicateCatalogueKinds.length,
      sourceOnlyGrantCount: sourceOnlyGrants.length,
      pobOnlyClasses: classData.sourceOnlyClasses,
      pobOnlyAscendancies: classData.sourceOnlyAscendancies,
      masterAtArms,
    },
    coverage: {
      gemStatus: countBy(gems, 'status'),
      gemStatusByKind: Object.fromEntries(sortedUnique(gems.map((gem) => gem.kind)).map((kind) =>
        [kind, countBy(gems.filter((gem) => gem.kind === kind), 'status')])),
      matrixStatus: matrixCounts,
      byWeaponFamily,
      byClassVariant,
    },
    failingCategories,
    classes: classData.classes,
    gems,
  };
}

async function main() {
  const nativeData = path.resolve(argValue('--native-data') ?? process.env.POB2_NATIVE_DATA_DIR ?? '');
  const pobSource = path.resolve(argValue('--pob-source') ?? process.env.POB2_SRC_DIR ?? '');
  if (!argValue('--native-data') && !process.env.POB2_NATIVE_DATA_DIR) {
    throw new Error('--native-data or POB2_NATIVE_DATA_DIR is required');
  }
  if (!argValue('--pob-source') && !process.env.POB2_SRC_DIR) {
    throw new Error('--pob-source or POB2_SRC_DIR is required');
  }
  const releaseSkillsArg = argValue('--release-skills') ?? process.env.POB2_RELEASE_SKILLS_FILE;
  if (!releaseSkillsArg) throw new Error('--release-skills or POB2_RELEASE_SKILLS_FILE is required');
  const releaseSkillsFile = path.resolve(releaseSkillsArg);
  const runtimeDir = path.resolve(argValue('--runtime-dir') ?? DEFAULT_RUNTIME_DIR);
  const output = path.resolve(argValue('--out') ?? DEFAULT_OUTPUT);
  const report = buildCoverage({
    nativeData, pobSource, runtimeDir, releaseSkillsFile, luajit: argValue('--luajit') ?? 'luajit',
  });
  const bytes = stableJson(report);
  if (process.argv.includes('--verify')) {
    if (!existsSync(output)) throw new Error(`coverage summary is missing: ${output}`);
    if (readFileSync(output, 'utf8') !== bytes) throw new Error(`coverage summary is stale: ${output}`);
    console.log(`ok: ${report.dimensions.matrixCells} coverage cells; ${JSON.stringify(report.coverage.matrixStatus)}`);
  } else {
    writeFileSync(output, bytes);
    console.log(`wrote ${path.relative(ROOT, output)} (${report.dimensions.matrixCells} cells)`);
    console.log(JSON.stringify(report.coverage.matrixStatus));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
