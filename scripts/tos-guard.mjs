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
  'tos-clipboard-read-only-in-bridge-fn',
  'tos-clipboard-read-in-background',
  'tos-no-clipboard-in-shortcut-or-hotkey',
  'tos-agent-no-clipboard-or-trade-fetch',
  'tos-no-screen-capture-or-ocr',
  'tos-rust-banned-process-and-input-apis',
  'tos-arboard-gettext-only-in-command',
  'tos-arboard-gettext-not-in-background',
  'tos-lua-vm-restricted-stdlib',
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

// The webview reaches the embedded Path of Building 2 engine through one command, `pob2_call`,
// whose `method` argument Rust checks against POB2_METHODS. A new method is a new capability, so it
// is held to the same rule as a new command: it must be listed in tos-allowlist.json first.
const POB2_BRIDGE_DIR = path.join(root, 'src-tauri', 'src', 'pob2_bridge');

function pob2MethodsInSource(source) {
  const match = stripRustComments(source).match(
    /\bconst\s+POB2_METHODS\s*:\s*(?:&\[\s*&str\s*\]|\[\s*&str\s*;\s*[^\]]+\])\s*=\s*&?\[([\s\S]*?)\];/,
  );
  if (!match) return null;
  if (/#\s*\[\s*cfg\b/.test(match[1])) {
    fail('POB2_METHODS must not use #[cfg(...)] entries');
    return [];
  }
  return [...match[1].matchAll(/"([^"\\]*)"/g)].map((m) => m[1]);
}

function selfTestPob2Methods() {
  const got = pob2MethodsInSource('pub const POB2_METHODS: &[&str] = &[\n  "a", // "hidden"\n  "b",\n];');
  if (!got || got.join(',') !== 'a,b') fail(`POB2_METHODS parser self-test failed: got ${got}`);
  const sized = pob2MethodsInSource('pub const POB2_METHODS: [&str; 2] = ["a", "b"];');
  if (!sized || sized.join(',') !== 'a,b') fail(`POB2_METHODS sized-array self-test failed: got ${sized}`);
  if (pob2MethodsInSource('const OTHER: &[&str] = &["x"];') !== null) fail('POB2_METHODS parser self-test matched the wrong constant');
}

function checkPob2Methods(allow) {
  const files = walkFiles(POB2_BRIDGE_DIR, (file) => file.endsWith('.rs'));
  if (files.length === 0) return;
  const sources = files.map((file) => ({ file, src: fs.readFileSync(file, 'utf8') }));
  const lists = sources
    .map((entry) => ({ file: entry.file, methods: pob2MethodsInSource(entry.src) }))
    .filter((entry) => entry.methods !== null);
  if (lists.length !== 1) {
    fail(`expected exactly one POB2_METHODS constant under src-tauri/src/pob2_bridge, found ${lists.length}`);
    return;
  }
  const hasDispatchCheck = sources.some(
    (entry) => !entry.file.endsWith('tests.rs') && /\bPOB2_METHODS\s*\.\s*contains\s*\(/.test(stripRustComments(entry.src)),
  );
  if (!hasDispatchCheck) {
    fail('POB2_METHODS.contains(...) dispatch check is missing from src-tauri/src/pob2_bridge');
  }
  const baseline = new Set(allow.pob2Methods ?? []);
  const methods = lists[0].methods;
  for (const method of methods) {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(method)) fail(`pob2_call method has an unexpected name: ${JSON.stringify(method)}`);
    else if (!baseline.has(method)) {
      fail(
        `new pob2_call method: ${method}. Check that it reads no clipboard, captures no screen, touches no other process ` +
          'and sends no input, then add it to pob2Methods in .semgrep/tos-allowlist.json.',
      );
    }
  }
  if (methods.length === 0) fail('POB2_METHODS is empty');
  else console.log(`tos-guard: ${methods.length} pob2_call methods within the allowlist`);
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
  const allow = readJson('.semgrep/tos-allowlist.json');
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

  checkPob2Methods(allow);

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

const BANNED_WINDOWS_FEATURES = ['Win32_System_Diagnostics_Debug', 'Win32_UI_Input_KeyboardAndMouse'];

// cargo-deny 0.22 [[bans.features]] cannot name the crate that enabled a feature.
// Only Tauri's runtime chain may enable these features.
const TAURI_RUNTIME_CHAIN = new Set([
  'tao',
  'wry',
  'tauri',
  'tauri-runtime',
  'tauri-runtime-wry',
  'webview2-com',
]);

function readToml(file) {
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
    throw new Error(result.stderr || result.stdout || `python3 failed to parse ${file}`);
  }
  return JSON.parse(result.stdout);
}

function bannedWindowsFeaturesInValue(value, found = new Set()) {
  if (typeof value === 'string') {
    for (const feature of BANNED_WINDOWS_FEATURES) {
      if (value === feature || value === `windows/${feature}`) found.add(feature);
    }
    return found;
  }
  if (Array.isArray(value)) {
    for (const item of value) bannedWindowsFeaturesInValue(item, found);
    return found;
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) bannedWindowsFeaturesInValue(item, found);
  }
  return found;
}

function windowsFeatureEnablers(metadata) {
  const nameById = new Map(metadata.packages.map((pkg) => [pkg.id, pkg.name]));
  const pkgById = new Map(metadata.packages.map((pkg) => [pkg.id, pkg]));
  const hits = [];
  for (const node of metadata.resolve?.nodes ?? []) {
    const parent = pkgById.get(node.id);
    if (!parent) continue;
    const usesWindows = (node.deps ?? []).some((dep) => nameById.get(dep.pkg) === 'windows');
    if (!usesWindows) continue;
    const features = new Set(
      (parent.dependencies ?? []).filter((dep) => dep.name === 'windows').flatMap((dep) => dep.features ?? []),
    );
    for (const feature of parent.features ? Object.values(parent.features).flat() : []) {
      for (const banned of BANNED_WINDOWS_FEATURES) {
        if (feature === banned || feature === `windows/${banned}`) features.add(banned);
      }
    }
    for (const feature of features) {
      if (BANNED_WINDOWS_FEATURES.includes(feature)) hits.push({ crate: parent.name, feature });
    }
  }
  return hits;
}

function outsideRuntimeChain(hits) {
  return hits.filter((hit) => !TAURI_RUNTIME_CHAIN.has(hit.crate));
}

function selfTestWindowsFeatures() {
  const fixture = path.join(root, 'scripts/fixtures/windows-feature-must-fail.toml');
  let parsed;
  try {
    parsed = readToml(fixture);
  } catch (err) {
    fail(`windows feature must-fail fixture did not parse: ${err instanceof Error ? err.message : err}`);
    return;
  }
  const found = bannedWindowsFeaturesInValue(parsed);
  const missing = BANNED_WINDOWS_FEATURES.filter((feature) => !found.has(feature));
  if (missing.length > 0) {
    fail(`windows feature must-fail fixture does not list ${missing.join(', ')}`);
  }

  const allowed = windowsFeatureEnablers({
    packages: [
      { id: 'windows', name: 'windows', dependencies: [], features: {} },
      {
        id: 'tao',
        name: 'tao',
        features: {},
        dependencies: [{ name: 'windows', features: [...BANNED_WINDOWS_FEATURES] }],
      },
      {
        id: 'wry',
        name: 'wry',
        features: {},
        dependencies: [{ name: 'windows', features: ['Win32_UI_Input_KeyboardAndMouse'] }],
      },
    ],
    resolve: {
      nodes: [
        { id: 'windows', deps: [] },
        { id: 'tao', deps: [{ pkg: 'windows' }] },
        { id: 'wry', deps: [{ pkg: 'windows' }] },
      ],
    },
  });
  if (outsideRuntimeChain(allowed).length !== 0) {
    fail('windows feature self-test rejected the Tauri runtime chain');
  }

  const sneaky = windowsFeatureEnablers({
    packages: [
      { id: 'windows', name: 'windows', dependencies: [], features: {} },
      {
        id: 'poe2helper',
        name: 'poe2helper',
        features: { inject: ['windows/Win32_System_Diagnostics_Debug'] },
        dependencies: [{ name: 'windows', features: ['Win32_UI_Input_KeyboardAndMouse'] }],
      },
    ],
    resolve: {
      nodes: [
        { id: 'windows', deps: [] },
        { id: 'poe2helper', deps: [{ pkg: 'windows' }] },
      ],
    },
  });
  const sneakyCrates = new Set(outsideRuntimeChain(sneaky).map((hit) => hit.crate));
  if (!sneakyCrates.has('poe2helper')) {
    fail('windows feature self-test did not fail a workspace crate that enables the features');
  }
  const other = outsideRuntimeChain(
    windowsFeatureEnablers({
      packages: [
        { id: 'windows', name: 'windows', dependencies: [], features: {} },
        {
          id: 'extra-input',
          name: 'extra-input',
          features: {},
          dependencies: [{ name: 'windows', features: ['Win32_UI_Input_KeyboardAndMouse'] }],
        },
      ],
      resolve: {
        nodes: [
          { id: 'windows', deps: [] },
          { id: 'extra-input', deps: [{ pkg: 'windows' }] },
        ],
      },
    }),
  );
  if (!other.some((hit) => hit.crate === 'extra-input')) {
    fail('windows feature self-test did not fail a non-Tauri crate that enables the features');
  }
}

function workspaceCargoTomls() {
  return walkFiles(
    path.join(root, 'src-tauri'),
    (file) => file.endsWith('Cargo.toml') && !file.split(path.sep).includes('target'),
  );
}

function checkWindowsFeatures() {
  selfTestWindowsFeatures();
  for (const file of workspaceCargoTomls()) {
    let parsed;
    try {
      parsed = readToml(file);
    } catch (err) {
      fail(`cannot parse ${file}: ${err instanceof Error ? err.message : err}`);
      continue;
    }
    const found = [...bannedWindowsFeaturesInValue(parsed)];
    if (found.length > 0) {
      fail(`${path.relative(root, file)} enables banned windows features: ${found.join(', ')}`);
    }
  }

  const metadata = spawnSync(
    'cargo',
    [
      'metadata',
      '--format-version',
      '1',
      '--manifest-path',
      'src-tauri/Cargo.toml',
      '--filter-platform',
      'x86_64-pc-windows-msvc',
      '--locked',
    ],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (metadata.status !== 0) {
    fail(`cargo metadata failed (exit ${metadata.status}): ${metadata.stderr}`);
    return;
  }
  let graph;
  try {
    graph = JSON.parse(metadata.stdout);
  } catch (err) {
    fail(`cargo metadata was not JSON: ${err instanceof Error ? err.message : err}`);
    return;
  }
  const violations = outsideRuntimeChain(windowsFeatureEnablers(graph));
  if (violations.length > 0) {
    const lines = violations.map((hit) => `${hit.crate} enables windows feature ${hit.feature}`);
    fail(`windows features outside the Tauri runtime chain:\n${lines.join('\n')}`);
  } else {
    console.log('tos-guard: windows features are only enabled by the Tauri runtime chain');
  }
}

selfTestParser();
selfTestPob2Methods();
checkNpmLock();
checkAllowlist();
checkWindowsFeatures();
checkSemgrep();

if (failures.length > 0) {
  console.error(`tos-guard: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log('tos-guard: ok');
