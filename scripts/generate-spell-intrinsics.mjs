#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const GAME_VERSION = '1.0.1.2.2';
const ARCHIVE_SHA256 = '2dc206549f9a11f98aa30991bbe261e3d0f60734cb5ff918a2510238d1e86620';
const POB_SHA256 = {
  'Gems.lua': '89fc159cb2a8fb62b8bdfdeb5ba38e5a88b8a42a757de6baf1af73c558d6de89',
  'Skills/act_int.lua': 'cc2360dbe848680d1367abfbf3d19ac215790ccf0a33b7ee30c61be57767c97f',
};

function verifiedFile(file, expected) {
  const contents = fs.readFileSync(file);
  if (createHash('sha256').update(contents).digest('hex') !== expected) {
    throw new Error(`SHA-256 mismatch for ${path.basename(file)} (expected ${expected})`);
  }
  return contents;
}

const SPELLS = [
  {
    skillId: 'ArcPlayer',
    statSetId: 'ArcPlayer',
    pobLabel: 'Arc',
    damageType: 'lightning',
    scopeKo: '첫 대상 1회 기본 적중 · 연쇄 횟수, 반복, 번개 주입 효과 제외',
  },
  {
    skillId: 'BoneCagePlayer',
    statSetId: 'BoneCagePlayer',
    pobLabel: 'Bone Cage',
    damageType: 'physical',
    scopeKo: '뼈 가시 1개 기본 적중 · 동시 적중 수와 고정 효과 제외',
  },
  {
    skillId: 'CometPlayer',
    statSetId: 'CometPlayer',
    pobLabel: 'Comet',
    damageType: 'cold',
    scopeKo: '기본 혜성 1회 냉기 적중 · 화염 주입 변형과 반복 제외',
  },
  {
    skillId: 'EyeOfWinterPlayer',
    statSetId: 'EyeOfWinterPlayer',
    pobLabel: 'Eye of Winter',
    damageType: 'cold',
    scopeKo: '파편 투사체 1개 기본 적중 · 파편 수와 지면 흡수 효과 제외',
  },
  {
    skillId: 'HexblastPlayer',
    statSetId: 'HexblastPlayer',
    pobLabel: 'Hexblast',
    damageType: 'chaos',
    scopeKo: '폭발 1회 기본 적중 · 저주 경과 시간 배율과 대상 수 제외',
  },
  {
    skillId: 'IceNovaPlayer',
    statSetId: 'IceNovaPlayer',
    pobLabel: 'Ice Nova',
    damageType: 'cold',
    scopeKo: '기본 시전 1회 냉기 적중 · 서리 구체와 냉기 주입 변형 제외',
  },
  {
    skillId: 'LightningConduitPlayer',
    statSetId: 'LightningConduitPlayer',
    pobLabel: 'Lightning Conduit',
    damageType: 'lightning',
    scopeKo: '번개 1회 기본 적중 · 감전 배율, 추가 번개와 대상 수 제외',
  },
  {
    skillId: 'SparkPlayer',
    statSetId: 'SparkPlayer',
    pobLabel: 'Base',
    damageType: 'lightning',
    scopeKo: '전기불꽃 투사체 1개 기본 적중 · 투사체 수, 재적중과 냉기 주입 제외',
  },
];

const EXCLUDED = [
  ['BallLightningPlayer', '지속 펄스, 주입 폭발, 점화 지면을 단일 적중으로 합칠 수 없음'],
  ['EmberFusilladePlayer', '투사체, 폭발, 광선과 축적 단계를 단일 적중으로 합칠 수 없음'],
  ['FireballPlayer', '주 투사체, 폭발, 보조 투사체가 별도 스탯 세트임'],
  ['FirestormPlayer', '지속 낙하 횟수와 두 주입 변형이 별도 스탯 세트임'],
  ['FlameblastPlayer', '채널 단계별 배율 없이는 단일 기본 적중이 오해를 부름'],
  ['FrostboltPlayer', '주 투사체와 폭발이 별도 스탯 세트임'],
];

function usage(message) {
  if (message) process.stderr.write(`${message}\n\n`);
  process.stderr.write(
    'Usage: node scripts/generate-spell-intrinsics.mjs --source <poe2-version.zip> --pob <local-pob-data> --output <generated.ts> [--check] [--compare-hotfix <poe2-1.0.0.2.zip>]\n',
  );
  process.exit(2);
}

function parseArgs(argv) {
  const args = { check: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--check') args.check = true;
    else if (token === '--source' || token === '--pob' || token === '--output' || token === '--compare-hotfix') {
      const value = argv[index + 1];
      if (!value) usage(`Missing value for ${token}`);
      args[token.slice(2)] = value;
      index += 1;
    } else usage(`Unknown argument: ${token}`);
  }
  if (!args.source || !args.pob || !args.output) usage('All source paths are required');
  return args;
}

function readZipJson(archive, suffix, version = GAME_VERSION) {
  const entry = `poe2-${version}/${suffix}`;
  return JSON.parse(execFileSync('unzip', ['-p', archive, entry], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
}

function damageStatIds(damageType) {
  return [
    `spell_minimum_base_${damageType}_damage`,
    `spell_maximum_base_${damageType}_damage`,
  ];
}

function numericDumpValue(row, index, label) {
  const value = row?.stats?.[index]?.value;
  if (!Number.isInteger(value)) throw new Error(`${label}: expected an encoded integer value`);
  return value;
}

function numericPobValue(row, index, label) {
  const value = row?.[index] ?? row?.[String(index + 1)];
  if (!Number.isInteger(value)) throw new Error(`${label}: expected an encoded PoB integer value`);
  return value;
}

function countDumpSpellHitCandidates(pobGems, skills, pobSkills) {
  const forbiddenTypes = new Set(['Attack', 'Channel', 'DamageOverTime', 'HasReservation', 'InbuiltTrigger', 'Minion', 'OngoingSkill', 'Triggered']);
  let count = 0;
  for (const gem of Object.values(pobGems)) {
    if (gem.gemType !== 'Spell' || !gem.grantedEffectId) continue;
    const skill = skills[gem.grantedEffectId];
    const pobSkill = pobSkills[gem.grantedEffectId];
    const types = skill?.active_skill?.types ?? [];
    if (!skill?.active_skill?.is_manually_casted || !pobSkill || !types.includes('Spell') || !types.includes('Hit')) continue;
    if (types.some((type) => forbiddenTypes.has(type))) continue;
    const statSet = skill.stat_sets?.find((candidate) => candidate.id === gem.grantedEffectId);
    if (!statSet) continue;
    const ids = statSet.static?.stats?.map((stat) => stat.id).filter(Boolean) ?? [];
    const damagePairs = ['physical', 'fire', 'cold', 'lightning', 'chaos'].filter((damageType) => {
      const [minId, maxId] = damageStatIds(damageType);
      return ids.includes(minId) && ids.includes(maxId);
    });
    if (damagePairs.length === 1) count += 1;
  }
  return count;
}

function extractSkill(config, skills, pobSkills) {
  const skill = skills[config.skillId];
  if (!skill) throw new Error(`Missing dump skill ${config.skillId}`);
  const types = skill.active_skill?.types ?? [];
  if (!skill.active_skill?.is_manually_casted || !types.includes('Spell') || !types.includes('Hit')) {
    throw new Error(`${config.skillId}: expected a manually cast Spell Hit`);
  }
  const statSet = skill.stat_sets?.find((candidate) => candidate.id === config.statSetId);
  if (!statSet) throw new Error(`${config.skillId}: missing exact stat set ${config.statSetId}`);
  const [minId, maxId] = damageStatIds(config.damageType);
  const definitions = statSet.static?.stats ?? [];
  const minIndex = definitions.findIndex((stat) => stat.id === minId);
  const maxIndex = definitions.findIndex((stat) => stat.id === maxId);
  if (minIndex < 0 || maxIndex < 0) throw new Error(`${config.skillId}: missing ${config.damageType} damage pair`);

  const pobSkill = pobSkills[config.skillId];
  if (!pobSkill) throw new Error(`${config.skillId}: missing independent PoB skill`);
  if (Math.abs(pobSkill.castTime - skill.cast_time / 1000) > 1e-9) {
    throw new Error(`${config.skillId}: cast time differs between dump and PoB`);
  }
  const pobStatSet = pobSkill.statSets?.find((candidate) => candidate.label === config.pobLabel);
  if (!pobStatSet) throw new Error(`${config.skillId}: missing PoB stat set label ${config.pobLabel}`);
  const pobMinIndex = pobStatSet.stats.indexOf(minId);
  const pobMaxIndex = pobStatSet.stats.indexOf(maxId);
  if (pobMinIndex < 0 || pobMaxIndex < 0) throw new Error(`${config.skillId}: PoB damage pair is missing`);

  const levelNumbers = Object.keys(statSet.per_level).map(Number).sort((a, b) => a - b);
  const levels = {};
  for (const level of levelNumbers) {
    const dumpRow = statSet.per_level[String(level)];
    const minHit = numericDumpValue(dumpRow, minIndex, `${config.skillId} level ${level} minimum`);
    const maxHit = numericDumpValue(dumpRow, maxIndex, `${config.skillId} level ${level} maximum`);
    const manaCost = skill.per_level?.[String(level)]?.costs?.Mana;
    if (!Number.isInteger(manaCost)) throw new Error(`${config.skillId} level ${level}: missing integer base mana cost`);

    const pobRow = pobStatSet.levels?.[level - 1];
    const pobMin = numericPobValue(pobRow, pobMinIndex, `${config.skillId} PoB level ${level} minimum`);
    const pobMax = numericPobValue(pobRow, pobMaxIndex, `${config.skillId} PoB level ${level} maximum`);
    const pobCost = pobSkill.levels?.[level - 1]?.cost?.Mana;
    if (minHit !== pobMin || maxHit !== pobMax || manaCost !== pobCost) {
      throw new Error(`${config.skillId} level ${level}: dump/PoB values differ`);
    }
    levels[level] = [minHit, maxHit, manaCost];
  }
  if (levelNumbers.length !== 40 || levelNumbers[0] !== 1 || levelNumbers.at(-1) !== 40) {
    throw new Error(`${config.skillId}: expected verified levels 1 through 40`);
  }

  return {
    skillId: config.skillId,
    name: skill.active_skill.display_name,
    statSetId: config.statSetId,
    damageType: config.damageType,
    castTimeSeconds: skill.cast_time / 1000,
    scopeKo: config.scopeKo,
    levels,
  };
}

function renderGenerated(catalog, coverage) {
  const header = `// Generated by scripts/generate-spell-intrinsics.mjs from local verified data.\n// Do not edit by hand; intrinsic hit ranges are not full-skill DPS.\n\n`;
  return `${header}export const SPELL_INTRINSICS_SOURCE = ${JSON.stringify({
    gameVersion: GAME_VERSION,
    gameDump: `poe2-${GAME_VERSION}/skills.min.json`,
    archiveSha256: ARCHIVE_SHA256,
    independentVerification: 'PoB2 0.28.1 (cce19dded6): Gems.lua and Skills/act_int.lua',
  }, null, 2)} as const;\n\nexport const SPELL_INTRINSIC_SKILLS = ${JSON.stringify(catalog, null, 2)} as const;\n\nexport const SPELL_INTRINSIC_COVERAGE = ${JSON.stringify(coverage, null, 2)} as const;\n`;
}

const args = parseArgs(process.argv.slice(2));
verifiedFile(args.source, ARCHIVE_SHA256);
const skills = readZipJson(args.source, 'skills.min.json');
const pobRoot = path.resolve(args.pob);
verifiedFile(path.join(pobRoot, 'src', 'Data', 'Gems.lua'), POB_SHA256['Gems.lua']);
verifiedFile(path.join(pobRoot, 'src', 'Data', 'Skills', 'act_int.lua'), POB_SHA256['Skills/act_int.lua']);
const luaLoader = `
local json = require("dkjson")
SkillType = setmetatable({}, { __index = function(_, k) return k end })
ModFlag = setmetatable({}, { __index = function() return 0 end })
KeywordFlag = setmetatable({}, { __index = function() return 0 end })
local gems = dofile(arg[0] .. "/src/Data/Gems.lua")
local skills = {}
assert(dofile(arg[0] .. "/src/Data/Skills/act_int.lua"))(skills, function() return {} end, function() return {} end, function() return {} end)
local outSkills = {}
for id, s in pairs(skills) do
  local lv = {}
  for i = 1, 40 do
    local row = s.levels and s.levels[i] or {}
    lv[i] = { cost = row.cost }
  end
  local sets = {}
  for i, set in ipairs(s.statSets or {}) do
    local slv = {}
    for l = 1, 40 do
      local row = set.levels and set.levels[l] or {}
      local nums = {}
      for k = 1, 8 do
        if type(row[k]) == "number" then nums[k] = row[k] end
      end
      slv[l] = nums
    end
    sets[i] = { label = set.label, stats = set.stats or {}, levels = slv }
  end
  outSkills[id] = { castTime = s.castTime, levels = lv, statSets = sets }
end
local outGems = {}
for k, g in pairs(gems) do
  outGems[k] = { gemType = g.gemType, grantedEffectId = g.grantedEffectId }
end
print(json.encode({ gems = outGems, skills = outSkills }))
os.exit()
`;
const { gems: pobGems, skills: pobSkills } = JSON.parse(execFileSync('luajit', ['-e', luaLoader, pobRoot], {
  env: { ...process.env, LUA_PATH: `${path.join(pobRoot, 'runtime', 'lua', '?.lua')};;` },
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
}));
const extracted = SPELLS.map((config) => extractSkill(config, skills, pobSkills));
if (args['compare-hotfix']) {
  const archive = args['compare-hotfix'];
  verifiedFile(archive, '3a163c75f968ead37f3b233c2fb21d7fc1e2202277127e5d0543e8d38ee4f3ee');
  const hotfixSkills = readZipJson(archive, 'skills.min.json', '1.0.0.2');
  const compared = SPELLS.map(config => extractSkill(config, hotfixSkills, pobSkills));
  if (JSON.stringify(compared) !== JSON.stringify(extracted)) throw new Error('Hotfix spell intrinsics differ from the release catalogue');
  console.log(`Verified ${compared.length} spells / 320 levels against pinned 1.0.0.2.`);
}
const catalog = Object.fromEntries(extracted.map((skill) => [skill.skillId, skill]));
const includedLevelCount = extracted.reduce((sum, skill) => sum + Object.keys(skill.levels).length, 0);
const coverage = {
  includedSkillCount: extracted.length,
  includedLevelCount,
  dumpSpellHitCandidateCount: countDumpSpellHitCandidates(pobGems, skills, pobSkills),
  excludedSkillIds: EXCLUDED.map(([skillId]) => skillId),
  exclusions: Object.fromEntries(EXCLUDED),
  policyKo: '단일 기본 적중으로 분리 가능한 수동 시전 주문만 포함. 지속 피해, 소환수, 채널 단계, 다단계 합산 및 조건부 배율은 제외.',
};
const output = renderGenerated(catalog, coverage);
const outputPath = path.resolve(args.output);

if (args.check) {
  const current = fs.readFileSync(outputPath, 'utf8');
  if (current !== output) {
    process.stderr.write(`${path.relative(process.cwd(), outputPath)} is stale; regenerate it.\n`);
    process.exit(1);
  }
  process.stdout.write(`Verified ${extracted.length} skills / ${includedLevelCount} levels against dump and independent PoB data.\n`);
} else {
  fs.writeFileSync(outputPath, output);
  process.stdout.write(`Wrote ${path.relative(process.cwd(), outputPath)} (${extracted.length} skills / ${includedLevelCount} levels).\n`);
}
