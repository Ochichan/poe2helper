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

/** Tauri loads json, toml, and (with config-json5) json5 from capabilities/**. */
const CAPABILITY_EXTENSIONS = new Set(['.json', '.json5', '.toml']);

function permissionsFromCapabilityValue(value, label) {
  if (Array.isArray(value)) {
    const permissions = [];
    for (const item of value) {
      if (!item || typeof item !== 'object' || !Array.isArray(item.permissions)) {
        fail(`unrecognized capability list in ${label}`);
        return permissions;
      }
      permissions.push(...item.permissions.map(permissionKey));
    }
    return permissions;
  }
  if (value && typeof value === 'object' && Array.isArray(value.capabilities)) {
    return permissionsFromCapabilityValue(value.capabilities, label);
  }
  if (value && typeof value === 'object' && Array.isArray(value.permissions)) {
    return value.permissions.map(permissionKey);
  }
  fail(`unrecognized capability shape in ${label}`);
  return [];
}

function permissionsFromToml(file) {
  const result = spawnSync(
    'python3',
    [
      '-c',
      `import json, tomllib, sys
with open(sys.argv[1], "rb") as handle:
    print(json.dumps(tomllib.load(handle)))
`,
      file,
    ],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) {
    fail(`cannot parse capability toml ${file}: ${result.stderr || result.stdout}`);
    return [];
  }
  return permissionsFromCapabilityValue(JSON.parse(result.stdout), file);
}

function permissionsFromJson5(file) {
  const text = fs.readFileSync(file, 'utf8');
  // JSON5 comments and trailing commas are enough for capability files. Unquoted keys fail closed.
  const stripped = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/,(\s*[}\]])/g, '$1');
  try {
    return permissionsFromCapabilityValue(JSON.parse(stripped), file);
  } catch (err) {
    fail(`cannot parse capability json5 ${file}: ${err instanceof Error ? err.message : err}`);
    return [];
  }
}

function collectCapabilityFiles() {
  const dir = path.join(root, 'src-tauri', 'capabilities');
  const files = walkFiles(dir, (file) => !file.split(path.sep).includes('schemas'));
  const out = {};
  for (const file of files.sort()) {
    const rel = path.relative(dir, file).split(path.sep).join('/');
    const ext = path.extname(file).toLowerCase();
    if (!CAPABILITY_EXTENSIONS.has(ext)) {
      fail(`capability file ${rel} is not json, json5, or toml; tos-guard will not skip it`);
      out[rel] = [];
      continue;
    }
    if (ext === '.json') {
      out[rel] = permissionsFromCapabilityValue(JSON.parse(fs.readFileSync(file, 'utf8')), rel);
    } else if (ext === '.toml') {
      out[rel] = permissionsFromToml(file);
    } else {
      out[rel] = permissionsFromJson5(file);
    }
  }
  const inline = inlineCapabilityPermissions();
  if (inline.length > 0) out['inline'] = inline;
  return out;
}

function inlineCapabilityPermissions() {
  const dir = path.join(root, 'src-tauri');
  const configs = ['tauri.conf.json', 'tauri.conf.json5', 'Tauri.toml']
    .map((name) => path.join(dir, name))
    .filter((file) => fs.existsSync(file));
  const permissions = [];
  for (const file of configs) {
    const name = path.basename(file);
    if (!name.endsWith('.json')) {
      fail(`${name} can carry inline capabilities; extend tos-guard to parse it before adding that config`);
      continue;
    }
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    const entries = json.app?.security?.capabilities;
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (typeof entry === 'string') continue;
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.permissions)) {
        fail(`inline capability in ${name} is not a permission list`);
        continue;
      }
      permissions.push(...entry.permissions.map(permissionKey));
    }
  }
  return permissions;
}

const MACRO_NAME = 'generate_handler!';

/** Last index consumed by a char literal or a lifetime starting at `'`. */
function endOfTick(source, i) {
  const next = source[i + 1];
  if (next === '\\') {
    let j = i + 2;
    if (source[j] === 'u' && source[j + 1] === '{') {
      const end = source.indexOf('}', j);
      j = end < 0 ? source.length : end + 1;
    } else {
      j += 1;
    }
    return source[j] === "'" ? j : Math.max(i, j - 1);
  }
  if (next && /[A-Za-z0-9_]/.test(next)) {
    let j = i + 1;
    while (j < source.length && /[A-Za-z0-9_]/.test(source[j])) j += 1;
    if (j === i + 2 && source[j] === "'") return j;
    return j - 1;
  }
  return next === "'" ? i + 1 : i;
}

function readMacroBody(source, from) {
  let j = from;
  while (j < source.length && /\s/.test(source[j])) j++;
  const open = source[j];
  const close = open === '(' ? ')' : open === '[' ? ']' : open === '{' ? '}' : '';
  if (!close) return null;
  j += 1;
  let depth = 1;
  let body = '';
  let mode = 'code';
  while (j < source.length && depth > 0) {
    const c = source[j];
    const next = source[j + 1];
    if (mode === 'code') {
      if (c === '/' && next === '/') {
        mode = 'line';
        body += c;
      } else if (c === '/' && next === '*') {
        mode = 'block';
        body += c;
      } else if (c === '"') {
        mode = 'string';
        body += c;
      } else if (c === "'") {
        mode = 'char';
        body += c;
      } else if (c === open) {
        depth += 1;
        body += c;
      } else if (c === close) {
        depth -= 1;
        if (depth > 0) body += c;
      } else {
        body += c;
      }
    } else if (mode === 'line') {
      body += c;
      if (c === '\n') mode = 'code';
    } else if (mode === 'block') {
      body += c;
      if (c === '*' && next === '/') {
        body += next;
        j += 1;
        mode = 'code';
      }
    } else if (mode === 'string' || mode === 'char') {
      const quote = mode === 'string' ? '"' : "'";
      body += c;
      if (c === '\\') {
        body += next ?? '';
        j += 1;
      } else if (c === quote) mode = 'code';
    }
    j += 1;
  }
  if (depth !== 0) return null;
  return { body, end: j };
}

function stripRustComments(source) {
  let out = '';
  let mode = 'code';
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const next = source[i + 1];
    if (mode === 'code') {
      if (c === '/' && next === '/') {
        mode = 'line';
        i += 1;
        out += ' ';
      } else if (c === '/' && next === '*') {
        mode = 'block';
        i += 1;
        out += ' ';
      } else {
        out += c;
      }
    } else if (mode === 'line') {
      if (c === '\n') {
        mode = 'code';
        out += '\n';
      } else out += ' ';
    } else if (mode === 'block') {
      if (c === '*' && next === '/') {
        mode = 'code';
        i += 1;
      }
      out += c === '\n' ? '\n' : ' ';
    }
  }
  return out;
}

function splitCommandList(body) {
  const stripped = stripRustComments(body);
  const parts = [];
  let current = '';
  let depth = 0;
  let mode = 'code';
  for (let i = 0; i < stripped.length; i++) {
    const c = stripped[i];
    const next = stripped[i + 1];
    if (mode === 'code') {
      if (c === '"') mode = 'string';
      else if (c === "'") mode = 'char';
      else if (c === '(' || c === '[' || c === '{') depth += 1;
      else if (c === ')' || c === ']' || c === '}') depth -= 1;
      else if (c === ',' && depth === 0) {
        parts.push(current);
        current = '';
        continue;
      }
      current += c;
    } else {
      current += c;
      const quote = mode === 'string' ? '"' : "'";
      if (c === '\\') {
        current += next ?? '';
        i += 1;
      } else if (c === quote) mode = 'code';
    }
  }
  if (current.trim()) parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

function commandsInSource(source) {
  const commands = [];
  let mode = 'code';
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const next = source[i + 1];
    if (mode === 'code') {
      if (c === '/' && next === '/') {
        mode = 'line';
        i += 1;
        continue;
      }
      if (c === '/' && next === '*') {
        mode = 'block';
        i += 1;
        continue;
      }
      if (c === '"') {
        mode = 'string';
        continue;
      }
      if (c === "'") {
        i = endOfTick(source, i);
        continue;
      }
      const identOk = i === 0 || !/[\w]/.test(source[i - 1]);
      if (identOk && source.startsWith(MACRO_NAME, i)) {
        const parsed = readMacroBody(source, i + MACRO_NAME.length);
        if (!parsed) {
          fail('generate_handler! is missing a delimiter or is unclosed');
          break;
        }
        commands.push(...splitCommandList(parsed.body));
        i = parsed.end - 1;
      }
    } else if (mode === 'line') {
      if (c === '\n') mode = 'code';
    } else if (mode === 'block') {
      if (c === '*' && next === '/') {
        mode = 'code';
        i += 1;
      }
    } else if (mode === 'string' || mode === 'char') {
      const quote = mode === 'string' ? '"' : "'";
      if (c === '\\') i += 1;
      else if (c === quote) mode = 'code';
    }
  }
  return commands;
}

function collectCommands() {
  const files = walkFiles(path.join(root, 'src-tauri', 'src'), (file) => file.endsWith('.rs'));
  const commands = [];
  for (const file of files) commands.push(...commandsInSource(fs.readFileSync(file, 'utf8')));
  return commands;
}

function selfTestParser() {
  const cases = [
    ['generate_handler![alpha, beta::gamma]', ['alpha', 'beta::gamma']],
    ['generate_handler!(alpha, /* ] */ beta)', ['alpha', 'beta']],
    ['generate_handler!{ alpha, // ]\n beta }', ['alpha', 'beta']],
    ['// generate_handler![hidden]\ngenerate_handler![visible]', ['visible']],
    ["fn f<'a>(x: &'a str) { generate_handler![visible] }", ['visible']],
    ["let _ = b'\\n'; generate_handler![kept]", ['kept']],
    ["fn g() -> Result<&'static str, ()> { generate_handler!(kept) }", ['kept']],
    ['generate_handler![alpha, /* ] */ beta]', ['alpha', 'beta']],
    ['tauri::generate_handler![visible]', ['visible']],
  ];
  for (const [source, expected] of cases) {
    const got = commandsInSource(source);
    if (got.join(',') !== expected.join(',')) {
      fail(`command parser self-test failed for ${JSON.stringify(source)}: got ${got.join(', ')}`);
    }
  }
}

function checkAllowlist() {
  const allow = readJson('.claude/harness/tos-allowlist.json');
  const baselineCaps = allow.capabilities ?? {};
  const baselineCommands = new Set(allow.commands ?? []);
  const actualCaps = collectCapabilityFiles();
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

selfTestParser();
checkNpmLock();
checkAllowlist();
checkSemgrep();

if (failures.length > 0) {
  console.error(`tos-guard: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log('tos-guard: ok');
