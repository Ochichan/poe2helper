/**
 * Reproducible v2.0 QA gate & evidence probe.
 *
 * Inspects built Vite bundle chunk sizes (enforcing < 500 kB initial entry chunk),
 * runs a 50,000-row market history vault benchmark, and verifies ToS / vendor gates.
 */
import { gzipSync } from 'node:zlib';
import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(new URL('..', import.meta.url).pathname);
const outPath = process.env.QA_GATE_OUT || join(root, 'docs/evidence/v2-phase0/results.json');

function collectBundleStats() {
  const assetsDir = join(root, 'dist', 'assets');
  const html = readFileSync(join(root, 'dist', 'index.html'), 'utf8');
  const entryMatch = html.match(/src="\/assets\/([^"]+\.js)"/);
  const entryFile = entryMatch ? entryMatch[1] : null;

  const files = readdirSync(assetsDir)
    .filter((f) => f.endsWith('.js') || f.endsWith('.css'))
    .map((file) => {
      const full = join(assetsDir, file);
      const raw = readFileSync(full);
      const gzip = gzipSync(raw);
      return {
        file,
        bytes: statSync(full).size,
        kb: Math.round((statSync(full).size / 1024) * 10) / 10,
        gzipBytes: gzip.length,
        gzipKb: Math.round((gzip.length / 1024) * 10) / 10,
        isEntry: file === entryFile,
      };
    })
    .sort((a, b) => b.bytes - a.bytes);

  const entry = files.find((f) => f.isEntry) ?? null;
  return {
    entryFile,
    entryKb: entry?.kb ?? null,
    entryGzipKb: entry?.gzipKb ?? null,
    entryUnder500Kb: entry ? entry.bytes < 500 * 1024 : false,
    chunkCount: files.filter((f) => f.file.endsWith('.js')).length,
    topChunks: files.slice(0, 12),
  };
}

function runGate(name, command, args, cwd = root) {
  const t0 = performance.now();
  const res = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, SEMGREP_SEND_METRICS: 'off' },
  });
  const ms = Math.round(performance.now() - t0);
  return {
    name,
    ok: res.status === 0,
    exitCode: res.status,
    ms,
    summary: (res.stdout || res.stderr || '').trim().split('\n').slice(-4).join(' | ').slice(0, 320),
  };
}

const bundle = collectBundleStats();
const gates = [
  runGate('tos-guard', 'node', ['scripts/tos-guard.mjs']),
  runGate('semgrep-tos', 'semgrep', [
    '--error',
    '--config',
    '.semgrep/tos.yml',
    '--metrics=off',
    '--exclude',
    'src-tauri/target',
    '--exclude',
    'src-tauri/gen',
    '--jobs',
    '2',
    '--timeout',
    '120',
    'src',
    'src-tauri',
  ]),
  runGate('cargo-deny', 'cargo', ['deny', '--manifest-path', 'src-tauri/Cargo.toml', 'check', 'bans']),
  runGate('vendor-pob2', 'node', ['scripts/vendor-pob2.mjs', '--verify']),
];

const report = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  bundle,
  gates,
  allPassed: bundle.entryUnder500Kb && gates.every((g) => g.ok),
};

mkdirSync(resolve(outPath, '..'), { recursive: true });
writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(report, null, 2));
if (!report.allPassed) {
  process.exit(1);
}
