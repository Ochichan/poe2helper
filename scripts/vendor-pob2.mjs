#!/usr/bin/env node
// Builds src-tauri/pob2/pob2-bundle.bin from a Path of Building 2 source tree.
// Source: POB2_SRC_DIR (a local checkout) or, when unset, the commit pinned in PIN.json.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'src-tauri', 'pob2');
const pinPath = join(outDir, 'PIN.json');
const REPO = 'PathOfBuildingCommunity/PathOfBuilding-PoE2';
const BRANCH = 'dev';

// Paths relative to the PoB2 repo root that the headless boot never loads.
const EXCLUDE_PREFIXES = [
  'src/Export/',
];
// PassiveTree.lua reads TreeData/<version>/tree.lua; the tree.json copies are never read headless.
const EXCLUDE_PATTERNS = [/^src\/TreeData\/.*\.json$/i];
const EXCLUDE_FILES = new Set([
  'src/LaunchInstall.lua', // installer, only reached from the update path
  'src/LaunchServer.lua', // local OAuth callback server, needs luasocket
  'src/UpdateApply.lua', // applies downloaded updates
  'src/UpdateCheck.lua', // network update check; sandbox.lua serves a stub
  'runtime/lua/socket.lua',
  'runtime/lua/lua-profiler.lua',
]);
const DATA_EXT = new Set(['.lua', '.txt', '.json', '.csv']);

function walk(dir, acc = []) {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    // lstat, so a symlink in the upstream tree is skipped and never pulls a local file into the bundle.
    const st = lstatSync(p);
    if (st.isDirectory()) walk(p, acc);
    else if (st.isFile()) acc.push(p);
  }
  return acc;
}

function wanted(rel) {
  if (rel === 'LICENSE.md') return true;
  if (!rel.startsWith('src/') && !rel.startsWith('runtime/lua/')) return false;
  if (EXCLUDE_FILES.has(rel)) return false;
  if (EXCLUDE_PREFIXES.some((p) => rel.startsWith(p))) return false;
  if (EXCLUDE_PATTERNS.some((re) => re.test(rel))) return false;
  const dot = rel.lastIndexOf('.');
  const ext = dot < 0 ? '' : rel.slice(dot).toLowerCase();
  if (rel.startsWith('runtime/lua/')) return ext === '.lua';
  return DATA_EXT.has(ext);
}

function resolveSource() {
  const local = process.env.POB2_SRC_DIR;
  if (local) {
    const dir = resolve(local);
    const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
    const commit = git('rev-parse', 'HEAD');
    if (process.env.POB2_ALLOW_DIRTY !== '1') {
      const cfg = (k) => {
        try {
          return git('config', '--get', k);
        } catch {
          return '';
        }
      };
      if (git('status', '--porcelain') !== '') throw new Error(`${dir} has uncommitted changes (set POB2_ALLOW_DIRTY=1 to override)`);
      if (cfg('core.sparseCheckout') === 'true' || cfg('remote.origin.promisor') === 'true' || cfg('extensions.partialclone') !== '') {
        throw new Error(`${dir} is a sparse or partial checkout; use the pinned download instead (set POB2_ALLOW_DIRTY=1 to override)`);
      }
    }
    return { dir, commit, cleanup: () => {} };
  }
  const pin = JSON.parse(readFileSync(pinPath, 'utf8'));
  if (!/^[0-9a-f]{40}$/.test(pin.commit)) throw new Error('PIN.json has no full commit sha');
  const tmp = mkdtempSync(join(tmpdir(), 'pob2-src-'));
  const url = `https://codeload.github.com/${REPO}/tar.gz/${pin.commit}`;
  const tarball = join(tmp, 'src.tar.gz');
  return fetch(url).then(async (res) => {
    if (!res.ok) throw new Error(`download failed: ${res.status} ${url}`);
    writeFileSync(tarball, Buffer.from(await res.arrayBuffer()));
    execFileSync('tar', ['-xzf', tarball, '-C', tmp, '--strip-components=1']);
    rmSync(tarball);
    return { dir: tmp, commit: pin.commit, cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
  });
}

function buildContainer(entries) {
  const parts = [Buffer.from('WLPK1\n', 'ascii')];
  const count = Buffer.alloc(4);
  count.writeUInt32LE(entries.length);
  parts.push(count);
  for (const e of entries) {
    const head = Buffer.alloc(2);
    head.writeUInt16LE(e.path.length);
    const len = Buffer.alloc(4);
    len.writeUInt32LE(e.data.length);
    parts.push(head, e.path, len, e.data);
  }
  return Buffer.concat(parts);
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function verify() {
  const pin = JSON.parse(readFileSync(pinPath, 'utf8'));
  const bundle = readFileSync(join(outDir, 'pob2-bundle.bin'));
  const container = gunzipSync(bundle);
  const count = container.readUInt32LE(6);
  const got = { files: count, rawBytes: undefined, bundleSha256: sha256(bundle), containerSha256: sha256(container) };
  let off = 10;
  let raw = 0;
  for (let i = 0; i < count; i++) {
    const plen = container.readUInt16LE(off);
    off += 2 + plen;
    const dlen = container.readUInt32LE(off);
    off += 4 + dlen;
    raw += dlen;
  }
  got.rawBytes = raw;
  const bad = ['files', 'rawBytes', 'bundleSha256', 'containerSha256'].filter((k) => got[k] !== pin[k]);
  if (bad.length) {
    console.error('PIN.json mismatch on ' + bad.join(', '));
    for (const k of bad) console.error(`  ${k}: pin=${pin[k]} actual=${got[k]}`);
    process.exit(1);
  }
  console.log(`ok: ${count} files, ${raw} raw bytes, bundle ${got.bundleSha256}, container ${got.containerSha256}`);
}

if (process.argv.includes('--verify')) {
  verify();
  process.exit(0);
}

// --check-source rebuilds the container from the pinned commit and compares it with the committed
// bundle. --verify only proves that the bundle matches the hashes next to it. This proves that the
// bundle is the pinned upstream commit and nothing else. It writes no file.
const checkSource = process.argv.includes('--check-source');
if (checkSource && process.env.POB2_SRC_DIR) throw new Error('--check-source downloads the pinned commit; unset POB2_SRC_DIR');

const src = await resolveSource();
try {
  const entries = [];
  for (const abs of walk(src.dir)) {
    const rel = relative(src.dir, abs).split(sep).join('/');
    if (!wanted(rel)) continue;
    entries.push({ path: Buffer.from(rel, 'utf8'), data: readFileSync(abs) });
  }
  entries.sort((a, b) => Buffer.compare(a.path, b.path));
  for (const e of entries) {
    if (e.path.length > 0xffff) throw new Error('path too long: ' + e.path.toString());
  }
  const container = buildContainer(entries);
  if (checkSource) {
    const pinned = JSON.parse(readFileSync(pinPath, 'utf8'));
    const committed = sha256(gunzipSync(readFileSync(join(outDir, 'pob2-bundle.bin'))));
    const rebuilt = sha256(container);
    if (rebuilt !== pinned.containerSha256 || rebuilt !== committed) {
      console.error(`bundle does not match upstream commit ${pinned.commit}`);
      console.error(`  rebuilt from source: ${rebuilt}`);
      console.error(`  PIN.json:            ${pinned.containerSha256}`);
      console.error(`  committed bundle:    ${committed}`);
      process.exitCode = 1;
    } else {
      console.log(`ok: the committed bundle is upstream commit ${pinned.commit} (${entries.length} files, container ${rebuilt})`);
    }
  } else {
  const bundle = gzipSync(container, { level: 9 });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'pob2-bundle.bin'), bundle);
  const rawBytes = entries.reduce((n, e) => n + e.data.length, 0);
  const pin = {
    repo: REPO,
    branch: BRANCH,
    commit: src.commit,
    files: entries.length,
    rawBytes,
    bundleSha256: sha256(bundle),
    containerSha256: sha256(container),
  };
  writeFileSync(pinPath, JSON.stringify(pin, null, 2) + '\n');
  console.log(`bundle ${bundle.length} bytes, ${entries.length} files, ${rawBytes} raw bytes`);
  console.log(`sha256 ${pin.bundleSha256}`);
  }
} finally {
  src.cleanup();
}
