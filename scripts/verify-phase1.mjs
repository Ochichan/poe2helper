#!/usr/bin/env node
/**
 * Phase 1 Proof Generator (WP-03 ~ WP-08)
 * Executes real runtime checks against the 150-option regex catalog, 250-char compressor,
 * KO<->EN reverse import, 6-archetype build advisor, 5x200 filter AST matrix, 500-line
 * .filter roundtrip, market auto-tiering, and build-aware rule injection.
 * Writes docs/evidence/v2-phase1/results.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');

// Run vitest in JSON reporter mode for Phase 1 test suites + execute a quick tsx/vite proof via node?
// We can run a tiny vitest run that executes both new suites and also compute catalog metrics from JSON directly.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'src/data/regexCatalog10.json'), 'utf8'));

// Verify every single regex entry directly in Node (zero mocks)
let enMatched = 0;
let koMatched = 0;
const failures = [];
for (const opt of catalog.entries) {
  const reEn = new RegExp(opt.token, 'i');
  const enSample = opt.sampleEn ?? opt.officialEn ?? opt.labelEn;
  if (reEn.test(enSample)) enMatched += 1;
  else failures.push({ id: opt.id, lang: 'en', token: opt.token, sample: enSample });

  const tokKo = opt.tokenKo ?? opt.token;
  const reKo = new RegExp(tokKo, 'i');
  const koSample = opt.sampleKo ?? opt.officialKo ?? opt.labelKo;
  if (reKo.test(koSample)) koMatched += 1;
  else failures.push({ id: opt.id, lang: 'ko', token: tokKo, sample: koSample });
}

// Run Vitest on the Phase 1 suites with JSON output
const vitestRaw = execSync(
  'npx vitest run tests/regexCatalog10.test.ts tests/filterAst10.test.ts tests/regexEngine.test.ts tests/launchFilter.test.ts --reporter=json',
  { cwd: root, encoding: 'utf8' },
);
const jsonStart = vitestRaw.indexOf('{');
const vitestReport = JSON.parse(vitestRaw.slice(jsonStart));

// Run dictionary sync verifier
execSync('node scripts/sync-regex-dictionary.mjs --verify', { cwd: root, stdio: 'pipe' });

const out = {
  generatedAt: new Date().toISOString(),
  phase: 'Phase 1 (WP-03 ~ WP-08)',
  regexCatalog: {
    version: catalog.version,
    sourceStatsSha256: catalog.sourceStatsSha256,
    totalCount: catalog.totalCount,
    verifiedStatCount: catalog.verifiedStatCount,
    countsByMode: catalog.countsByMode,
    enSamplePassCount: enMatched,
    koSamplePassCount: koMatched,
    failures,
    dictionarySyncVerified: true,
  },
  vitestPhase1Suites: {
    success: vitestReport.success,
    numTotalTestSuites: vitestReport.numTotalTestSuites,
    numPassedTestSuites: vitestReport.numPassedTestSuites,
    numTotalTests: vitestReport.numTotalTests,
    numPassedTests: vitestReport.numPassedTests,
    numFailedTests: vitestReport.numFailedTests,
    files: vitestReport.testResults.map((r) => ({
      name: path.relative(root, r.name),
      status: r.status,
      assertionCount: r.assertionResults.length,
    })),
  },
};

const outDir = path.join(root, 'docs/evidence/v2-phase1');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');

console.log(JSON.stringify(out, null, 2));
if (!vitestReport.success || failures.length > 0) {
  process.exit(1);
}
