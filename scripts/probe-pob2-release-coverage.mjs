#!/usr/bin/env node
/** Execute every native gem item in the real headless PoB host and census all ascendancies. */
import { formatCoverageReport } from './format-coverage-report.mjs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POB2_DIR = path.join(ROOT, 'src-tauri', 'pob2');
const EVIDENCE_DIR = path.join(ROOT, 'docs', 'evidence', '1.0-readiness');
const OUT = path.join(EVIDENCE_DIR, 'runtime-coverage-probe.json');
const EXPECTED_GEMS = 1332;
const MODULES = [
  'wl/core.lua', 'wl/items.lua', 'wl/calcs.lua', 'wl/power.lua', 'wl/optimize.lua',
  'wl/import_character.lua', 'wl/timeless.lua', 'dev/mods/fixture_builder.lua',
].map((entry) => path.join(POB2_DIR, entry));
const PROBE_MODULE = path.join(ROOT, 'scripts', 'fixtures', 'pob2-release-coverage-probe.lua');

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

function hashText(text) {
  return createHash('sha256').update(text).digest('hex');
}

function stableJson(value) {
  return formatCoverageReport(value);
}

function sortedObject(counts) {
  return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

function bump(counts, key) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function sortedUnique(values) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function hashIndex(text, length) {
  let hash = 2166136261;
  for (const byte of Buffer.from(text)) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
  return hash % length;
}

function samples(nativeData, coverage) {
  const result = new Map();
  const unavailable = [];
  for (const family of coverage.dimensions.weaponFamilies.entries) {
    if (family.name === 'Unarmed') {
      result.set(family.name, { name: 'Unarmed', baseType: 'None', subType: null, raws: [] });
      continue;
    }
    if (!family.sampleAvailable || !family.nativeSampleSource || !family.nativeSampleName) {
      unavailable.push({ family: family.name, reason: 'static_audit_has_no_exact_native_sample' });
      continue;
    }
    const relative = family.nativeSampleSource.replace(/^Bases\//, '');
    const file = path.join(nativeData, 'Bases', relative);
    if (!existsSync(file)) {
      unavailable.push({ family: family.name, reason: 'native_sample_file_missing', source: family.nativeSampleSource });
      continue;
    }
    const selected = Object.entries(readJson(file)).find(([name, base]) => name === family.nativeSampleName
      && base.type === family.nativeSampleType
      && (family.nativeSampleSubType == null || base.subType === family.nativeSampleSubType));
    if (!selected) {
      unavailable.push({
        family: family.name, reason: 'exact_native_sample_missing', source: family.nativeSampleSource,
        name: family.nativeSampleName, type: family.nativeSampleType, subType: family.nativeSampleSubType ?? null,
      });
      continue;
    }
    const [name, base] = selected;
    const raw = `Rarity: NORMAL\n${name}\n--------\nItem Level: 82`;
    result.set(family.name, {
      name,
      baseType: base.type,
      subType: base.subType ?? null,
      raws: family.name.startsWith('One Hand ') ? [raw, raw] : [raw],
    });
  }
  return { result, unavailable };
}

function compatibleFamilies(coverageByEffect, effectId, availableFamilies) {
  const applicability = coverageByEffect.get(effectId)?.weaponApplicability;
  if (!applicability) return { families: [], basis: 'missing_static_applicability' };
  const valid = applicability.valid.filter((family) => availableFamilies.has(family));
  if (valid.length) return { families: valid, basis: 'static_valid' };
  const unresolved = applicability.unresolved.filter((family) => availableFamilies.has(family));
  return { families: unresolved, basis: unresolved.length ? 'static_unresolved' : 'no_sampled_compatible_family' };
}

function normalizeError(error) {
  return String(error ?? 'none')
    .replace(/0x[0-9a-f]+/gi, '<address>')
    .replace(/:\d+:/g, ':<line>:')
    .slice(0, 500);
}

function sourceLabel(file, hostRoot, nativeData) {
  if (file.startsWith(`${hostRoot}${path.sep}`)) return `<host-root>/${path.relative(hostRoot, file).split(path.sep).join('/')}`;
  if (file.startsWith(`${nativeData}${path.sep}`)) return `<native-data>/${path.relative(nativeData, file).split(path.sep).join('/')}`;
  return path.relative(ROOT, file).split(path.sep).join('/');
}

async function startHost({ hostRoot, luajit }) {
  const pin = readJson(path.join(POB2_DIR, 'PIN.json'));
  const args = [
    path.join(POB2_DIR, 'dev', 'host.lua'), hostRoot, POB2_DIR, '--serve', pin.commit,
    ...MODULES, PROBE_MODULE,
  ];
  const child = spawn(luajit, args, { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = [];
  let readyResolve;
  let readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const stderr = [];
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => stderr.push(chunk));
  lines.on('line', (line) => {
    let value;
    try { value = JSON.parse(line); } catch (error) {
      const next = pending.shift();
      if (next) next.reject(new Error(`invalid host JSON: ${line}`));
      else readyReject(error);
      return;
    }
    if (value.ready) readyResolve(value);
    else {
      const next = pending.shift();
      if (next) next.resolve(value);
    }
  });
  child.on('exit', (code) => {
    const error = new Error(`coverage host exited ${code}`);
    readyReject(error);
    while (pending.length) pending.shift().reject(error);
  });
  await ready;
  const request = (method, args = {}) => new Promise((resolve, reject) => {
    pending.push({ resolve, reject });
    child.stdin.write(`${method}\t${JSON.stringify(args)}\n`);
  }).then((reply) => {
    if (!reply.ok) throw new Error(`${method}: ${reply.error}`);
    return reply.result;
  });
  return {
    request,
    close: async () => {
      child.stdin.end();
      await new Promise((resolve) => child.once('exit', resolve));
      return stderr.join('');
    },
  };
}

export async function runCoverageProbe({ hostRoot, nativeData, luajit = 'luajit' }) {
  const coveragePath = path.join(EVIDENCE_DIR, 'runtime-coverage.json');
  const coverage = readJson(coveragePath);
  const { result: familySamples, unavailable: unavailableFamilySamples } = samples(nativeData, coverage);
  const familyNames = [...familySamples.keys()].sort((a, b) => a.localeCompare(b));
  const availableFamilySet = new Set(familyNames);
  const coverageByEffect = new Map(coverage.gems.map((gem) => [gem.id, gem]));
  const host = await startHost({ hostRoot, luajit });
  await host.request('newBuild');
  const catalog = await host.request('devCoverageCatalog');
  if (catalog.length !== EXPECTED_GEMS) {
    await host.close();
    throw new Error(`native gem census changed: expected ${EXPECTED_GEMS}, got ${catalog.length}`);
  }

  const attempts = [];
  let dispatchAttempts = 0;
  for (let index = 0; index < catalog.length; index++) {
    const entry = catalog[index];
    const carriers = entry.kind === 'support' ? entry.carrierCandidates : [null];
    let final;
    const triedCarrierGemIds = [];
    const choices = carriers.length ? carriers : [null];
    for (const carrier of choices) {
      if (carrier) triedCarrierGemIds.push(carrier.gemId);
      const effectId = entry.kind === 'support' ? carrier?.grantedEffectId : entry.grantedEffectId;
      const compatible = compatibleFamilies(coverageByEffect, effectId, availableFamilySet);
      const fallback = familySamples.has('Unarmed') ? ['Unarmed'] : familyNames;
      const candidates = compatible.families.length ? compatible.families : fallback;
      const family = candidates[hashIndex(entry.gemId, candidates.length)];
      const representative = familySamples.get(family);
      if (!representative) throw new Error(`no exact representative for selected family ${family}`);
      dispatchAttempts++;
      const result = await host.request('devCoverageProbe', {
        gemId: entry.gemId,
        carrierGemId: carrier?.gemId,
        itemRaws: representative.raws,
      });
      final = {
        ...entry, family, familyApplicability: compatible.basis,
        representativeBase: representative.name, representativeBaseType: representative.baseType,
        representativeBaseSubType: representative.subType, triedCarrierGemIds, ...result,
      };
      if (result.status === 'ok' || entry.kind !== 'support' || result.stage !== 'support_attachment') break;
    }
    attempts.push(final);
    if ((index + 1) % 100 === 0 || index + 1 === catalog.length) {
      console.log(`native gems ${index + 1}/${catalog.length}`);
    }
  }

  const classAttempts = [];
  const variants = coverage.classes.flatMap((entry) => entry.ascendancies.map((asc) => ({
    className: entry.name,
    ascendancyName: asc.name,
    officialId: asc.officialId,
  })));
  if (variants.length !== 27) throw new Error(`class census changed: expected 27 ascendancies, got ${variants.length}`);
  for (const variant of variants) {
    const result = await host.request('devMakeBuild', {
      class: variant.className,
      ascendancy: variant.ascendancyName,
      level: 85,
      nodes: 0,
      ascNodes: 0,
      groups: [{
        active: 'Spark', activeSkillId: 'SparkPlayer',
        activeGemId: 'Metadata/Items/Gems/SkillGemSpark', supports: [], fullDps: false,
      }],
      main: 1,
    });
    const ok = result.diag.length === 0 && result.summary.className === variant.className
      && result.summary.ascendClassName === variant.ascendancyName && result.summary.mainSkillName === 'Spark';
    classAttempts.push({ ...variant, status: ok ? 'ok' : 'failed', diag: result.diag, summary: result.summary });
  }
  const stderr = await host.close();

  const statusCounts = new Map();
  const kindCounts = new Map();
  const familyCounts = new Map();
  const cohorts = new Map();
  for (const attempt of attempts) {
    bump(statusCounts, attempt.status);
    bump(kindCounts, `${attempt.kind}:${attempt.status}`);
    bump(familyCounts, `${attempt.family}:${attempt.status}`);
    if (attempt.status !== 'ok') {
      const key = `${attempt.status}:${attempt.stage}:${normalizeError(attempt.error)}`;
      const cohort = cohorts.get(key) ?? { status: attempt.status, stage: attempt.stage, error: normalizeError(attempt.error), count: 0, examples: [] };
      cohort.count++;
      if (cohort.examples.length < 20) cohort.examples.push(attempt.gemId);
      cohorts.set(key, cohort);
    }
  }
  const classStatusCounts = new Map();
  for (const attempt of classAttempts) bump(classStatusCounts, attempt.status);

  const inputFiles = [
    coveragePath, fileURLToPath(import.meta.url), PROBE_MODULE,
    path.join(ROOT, 'scripts', 'fixtures', 'pob2-release-ancillary-statsets.lua'),
    path.join(hostRoot, 'src', 'Data', 'Gems.lua'),
    path.join(hostRoot, 'src', 'Modules', 'Data.lua'),
    path.join(hostRoot, 'src', 'Data', 'LocalReleaseMechanics.lua'),
    path.join(hostRoot, 'src', 'Data', 'LocalAncillaryStatSets.lua'),
    ...sortedUnique(coverage.dimensions.weaponFamilies.entries
      .flatMap((family) => family.nativeSampleSource ? [path.join(nativeData, family.nativeSampleSource)] : [])),
  ];
  return {
    schemaVersion: 2,
    gameVersion: coverage.gameVersion,
    dataVersion: coverage.dataVersion,
    generatedBy: 'scripts/probe-pob2-release-coverage.mjs',
    reproduce: 'node scripts/probe-pob2-release-coverage.mjs --host-root <combined-host> --native-data <export-pob/Data> --verify',
    semantics: {
      gemAttempt: 'one isolated real-host build per native data.gems item; supports retry up to eight source-compatible active carriers',
      equipment: 'one exact native base name/type/subtype selected by the static released-family audit; one-hand bases are equipped in both hands',
      applicability: 'static valid families are preferred; unresolved families are sampled only with familyApplicability=static_unresolved and are not promoted to verified compatibility',
      ok: 'exact gem resolved, host recalculated, active effect existed, and a support attached when applicable',
      zeroDamage: 'allowed for buffs, meta actions, and other non-damaging skills; zero is not promoted to verified DPS',
    },
    inputs: Object.fromEntries(inputFiles.map((file) => [sourceLabel(file, hostRoot, nativeData), sha256File(file)])),
    runtimeAttempts: {
      uniqueNativeGemItems: attempts.length,
      gemDispatches: dispatchAttempts,
      ascendancyBuilds: classAttempts.length,
      totalDispatches: dispatchAttempts + classAttempts.length + 2,
    },
    equipmentSamples: {
      exactAvailable: familySamples.size,
      unavailable: unavailableFamilySamples,
      entries: Object.fromEntries([...familySamples].map(([family, entry]) => [family, {
        name: entry.name, type: entry.baseType, subType: entry.subType,
      }])),
    },
    gemStatus: sortedObject(statusCounts),
    gemStatusByKind: sortedObject(kindCounts),
    gemStatusByFamily: sortedObject(familyCounts),
    failureCohorts: [...cohorts.values()].sort((a, b) => b.count - a.count || a.error.localeCompare(b.error)),
    classStatus: sortedObject(classStatusCounts),
    stderr: { sha256: hashText(stderr), bytes: Buffer.byteLength(stderr), lineCount: stderr ? stderr.trimEnd().split('\n').length : 0 },
    classAttempts,
    gemAttempts: attempts,
  };
}

async function main() {
  const hostArg = argValue('--host-root');
  const nativeArg = argValue('--native-data');
  if (!hostArg || !nativeArg) throw new Error('--host-root and --native-data are required');
  const hostRoot = path.resolve(hostArg);
  const nativeData = path.resolve(nativeArg);
  const output = path.resolve(argValue('--out') ?? OUT);
  for (const file of [hostRoot, nativeData, PROBE_MODULE]) if (!existsSync(file)) throw new Error(`missing probe input: ${file}`);
  const report = await runCoverageProbe({ hostRoot, nativeData, luajit: argValue('--luajit') ?? 'luajit' });
  const bytes = stableJson(report);
  if (process.argv.includes('--verify')) {
    if (!existsSync(output) || readFileSync(output, 'utf8') !== bytes) throw new Error(`runtime coverage probe is stale: ${output}`);
    console.log(`ok: ${report.runtimeAttempts.uniqueNativeGemItems} native gems, ${report.runtimeAttempts.ascendancyBuilds} ascendancies`);
  } else {
    writeFileSync(output, bytes);
    console.log(`wrote ${path.relative(ROOT, output)} ${JSON.stringify(report.gemStatus)}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
