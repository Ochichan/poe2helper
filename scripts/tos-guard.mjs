/**
 * GGG ToS 3.30.0 gate (lockfile, Tauri allowlist, semgrep fixtures).
 *
 * Semgrep does not walk the hidden `.semgrep/` directory, so fixture files are
 * passed explicitly. `semgrep --error` on production sources is also run here
 * and again as its own CI step.
 *
 * Exit 0 only when every check below passes. cargo-deny and the vitest file
 * are separate steps; see `.github/workflows/tos-guard.yml`.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const BANNED_NPM = [
  'robotjs',
  '@nut-tree/nut-js',
  'iohook',
  'uiohook-napi',
  'screenshot-desktop',
  'clipboardy',
  'clipboard-event',
  'tesseract.js',
  'memoryjs',
];

const RULE_IDS = [
  'tos-clipboard-read-outside-bridge',
  'tos-clipboard-read-in-background',
  'tos-agent-no-clipboard-or-trade-fetch',
  'tos-no-screen-capture-or-ocr',
  'tos-rust-banned-process-and-input-apis',
  'tos-arboard-gettext-only-in-command',
  'tos-arboard-gettext-not-in-background',
];

const failures = [];

function fail(message) {
  failures.push(message);
  console.error(`tos-guard: ${message}`);
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
}

function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}

function packageNameFromLockKey(key) {
  if (!key.includes('node_modules/')) return null;
  const parts = key.split('node_modules/');
  return parts[parts.length - 1] || null;
}

function collectNpmNames(lock) {
  const names = new Set();
  const addTree = (deps) => {
    if (!deps) return;
    for (const [name, meta] of Object.entries(deps)) {
      names.add(name);
      if (meta && typeof meta === 'object') addTree(meta.dependencies);
    }
  };
  addTree(lock.dependencies);
  for (const [key, value] of Object.entries(lock.packages ?? {})) {
    const fromKey = packageNameFromLockKey(key);
    if (fromKey) names.add(fromKey);
    if (value && typeof value.name === 'string') names.add(value.name);
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      if (value?.[field]) for (const name of Object.keys(value[field])) names.add(name);
    }
  }
  return names;
}

function checkNpmLock() {
  const names = collectNpmNames(readJson('package-lock.json'));
  const found = BANNED_NPM.filter((name) => names.has(name));
  if (found.length > 0) fail(`package-lock.json contains banned packages: ${found.join(', ')}`);
  else console.log('tos-guard: package-lock.json has none of the banned packages');
}

function permissionKey(permission) {
  return typeof permission === 'string' ? permission : JSON.stringify(permission);
}

function collectCapabilities() {
  const dir = path.join(root, 'src-tauri', 'capabilities');
  const files = fs.readdirSync(dir).filter((name) => name.endsWith('.json')).sort();
  const out = {};
  for (const name of files) {
    const json = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    const list = Array.isArray(json.permissions) ? json.permissions.map(permissionKey) : [];
    out[name] = list;
  }
  return out;
}

function collectCommands() {
  const files = walkFiles(path.join(root, 'src-tauri', 'src'), (file) => file.endsWith('.rs'));
  const commands = [];
  const re = /generate_handler!\s*\[([\s\S]*?)\]/g;
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(re)) {
      for (const raw of match[1].split(',')) {
        const token = raw.replace(/\/\/.*$/gm, '').trim();
        if (token) commands.push(token);
      }
    }
  }
  return commands;
}

function checkAllowlist() {
  const allow = readJson('.claude/harness/tos-allowlist.json');
  const baselineCaps = allow.capabilities ?? {};
  const baselineCommands = new Set(allow.commands ?? []);
  const actualCaps = collectCapabilities();
  const actualCommands = collectCommands();

  for (const [file, permissions] of Object.entries(actualCaps)) {
    const baseline = baselineCaps[file];
    if (!baseline) {
      fail(`new capability file ${file} is not in tos-allowlist.json`);
      continue;
    }
    const allowed = new Set(baseline);
    for (const permission of permissions) {
      if (!allowed.has(permission)) fail(`new capability permission in ${file}: ${permission}`);
    }
  }

  for (const command of actualCommands) {
    if (!baselineCommands.has(command)) fail(`new generate_handler! command: ${command}`);
  }

  if (actualCommands.length === 0) fail('found no generate_handler! commands under src-tauri/src');
  else console.log(`tos-guard: ${actualCommands.length} commands and ${Object.keys(actualCaps).length} capability file(s) within the allowlist`);
}

function runSemgrep(args) {
  const result = spawnSync('semgrep', args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, SEMGREP_SEND_METRICS: 'off' },
  });
  if (result.error) {
    fail(`semgrep failed to start (${result.error.message}). Install semgrep and put it on PATH.`);
    return null;
  }
  return result;
}

function checkSemgrep() {
  const mustFail = walkFiles(path.join(root, '.semgrep', 'tests', 'must-fail'), () => true).sort();
  const shouldPass = walkFiles(path.join(root, '.semgrep', 'tests', 'should-pass'), () => true).sort();
  if (mustFail.length === 0 || shouldPass.length === 0) {
    fail('semgrep fixtures are missing under .semgrep/tests');
    return;
  }

  const fixture = runSemgrep([
    '--config',
    '.semgrep/tos.yml',
    '--metrics=off',
    '--quiet',
    '--json',
    ...mustFail,
  ]);
  if (!fixture) return;
  let parsed;
  try {
    parsed = JSON.parse(fixture.stdout || '{}');
  } catch {
    fail(`semgrep fixture scan did not return JSON (exit ${fixture.status}): ${fixture.stderr}`);
    return;
  }
  if ((parsed.errors ?? []).length > 0) {
    fail(`semgrep fixture scan reported errors: ${JSON.stringify(parsed.errors)}`);
  }
  const seen = new Set((parsed.results ?? []).map((result) => String(result.check_id).split('.').pop()));
  const missing = RULE_IDS.filter((id) => !seen.has(id));
  if (missing.length > 0) fail(`must-fail fixtures did not trigger: ${missing.join(', ')}`);
  else console.log(`tos-guard: must-fail fixtures triggered all ${RULE_IDS.length} rules`);

  const clean = runSemgrep([
    '--config',
    '.semgrep/tos.yml',
    '--metrics=off',
    '--error',
    '--quiet',
    '--json',
    ...shouldPass,
  ]);
  if (!clean) return;
  if (clean.status !== 0) {
    fail(`should-pass fixtures were flagged (exit ${clean.status}): ${clean.stdout || clean.stderr}`);
  } else console.log('tos-guard: should-pass fixtures are clean');

  const production = runSemgrep([
    '--config',
    '.semgrep/tos.yml',
    '--metrics=off',
    '--error',
    '--quiet',
    '--exclude',
    'src-tauri/target',
    '--exclude',
    'src-tauri/gen',
    'src',
    'src-tauri',
  ]);
  if (!production) return;
  if (production.status !== 0) {
    fail(`production semgrep --error failed (exit ${production.status}):\n${production.stdout || production.stderr}`);
  } else console.log('tos-guard: production sources passed semgrep --error');
}

checkNpmLock();
checkAllowlist();
checkSemgrep();

if (failures.length > 0) {
  console.error(`tos-guard: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log('tos-guard: ok');
