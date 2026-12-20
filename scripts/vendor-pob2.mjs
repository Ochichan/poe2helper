#!/usr/bin/env node
// Builds src-tauri/pob2/pob2-bundle.bin from a Path of Building 2 source tree.
// Source: POB2_SRC_DIR (a local checkout) or, when unset, the repository and commit in PIN.json.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { publishFileSet, withPublishLock } from './pob2-publish.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'src-tauri', 'pob2');
const pinPath = join(outDir, 'PIN.json');
const publishLockPath = join(root, '.pob2-publish.sqlite');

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

export function resolvePinnedSource(pin, env = process.env) {
  const repo = env.POB2_REPO || pin.repo;
  const commit = env.POB2_COMMIT || pin.commit;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error(`invalid PoB2 repository: ${repo}`);
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('PoB2 source must use a full 40-character commit SHA');
  return { repo, commit, branch: pin.branch || 'dev' };
}

function resolveSource() {
  const selected = resolvePinnedSource(JSON.parse(readFileSync(pinPath, 'utf8')));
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
    if (process.env.POB2_COMMIT && commit !== selected.commit) {
      throw new Error(`POB2_SRC_DIR is ${commit}, expected POB2_COMMIT ${selected.commit}`);
    }
    return { ...selected, dir, commit, cleanup: () => {} };
  }
  const tmp = mkdtempSync(join(tmpdir(), 'pob2-src-'));
  const url = `https://codeload.github.com/${selected.repo}/tar.gz/${selected.commit}`;
  const tarball = join(tmp, 'src.tar.gz');
  return fetch(url)
    .then(async (res) => {
      if (!res.ok) throw new Error(`download failed: ${res.status} ${url}`);
      writeFileSync(tarball, Buffer.from(await res.arrayBuffer()));
      execFileSync('tar', ['-xzf', tarball, '-C', tmp, '--strip-components=1']);
      rmSync(tarball);
      return { ...selected, dir: tmp, cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
    })
    .catch((error) => {
      rmSync(tmp, { recursive: true, force: true });
      throw error;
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

function calculationPin(sourceDir) {
  const versions = readFileSync(join(sourceDir, 'src', 'GameVersions.lua'), 'utf8');
  const latest = versions.match(/latestTreeVersion\s*=\s*treeVersionList\[#treeVersionList\]/)
    ? [...versions.matchAll(/"(\d+_\d+)"/g)].map((m) => m[1]).at(-1)
    : versions.match(/latestTreeVersion\s*=\s*"(\d+_\d+)"/)?.[1];
  if (!latest) throw new Error('cannot determine the PoB2 calculation tree version');
  return { treeVersion: latest, gamePatch: null, coverage: 'pob2-generated-data-at-commit' };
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
    const details = bad.map((k) => `  ${k}: pin=${pin[k]} actual=${got[k]}`).join('\n');
    throw new Error(`PIN.json mismatch on ${bad.join(', ')}\n${details}`);
  }
  console.log(`ok: ${count} files, ${raw} raw bytes, bundle ${got.bundleSha256}, container ${got.containerSha256}`);
}

async function main() {
  const verifyRequested = process.argv.includes('--verify');
  const checkSource = process.argv.includes('--check-source');
  if (verifyRequested && !checkSource) {
    try {
      return verify();
    } catch (error) {
      // A publisher replaces the bundle and PIN separately. Retry a mixed snapshot under its lock.
      if (!existsSync(publishLockPath)) throw error;
      return withPublishLock(publishLockPath, verify);
    }
  }
  return withPublishLock(publishLockPath, async () => {
    if (checkSource && (process.env.POB2_SRC_DIR || process.env.POB2_REPO || process.env.POB2_COMMIT)) {
      throw new Error('--check-source downloads PIN.json exactly; unset POB2_SRC_DIR, POB2_REPO, and POB2_COMMIT');
    }
    if (verifyRequested) verify();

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
          throw new Error(
            `bundle does not match upstream commit ${pinned.commit}\n` +
              `  rebuilt from source: ${rebuilt}\n` +
              `  PIN.json:            ${pinned.containerSha256}\n` +
              `  committed bundle:    ${committed}`,
          );
        }
        console.log(`ok: the committed bundle is ${pinned.repo}@${pinned.commit} (${entries.length} files, container ${rebuilt})`);
      } else {
        const bundle = gzipSync(container, { level: 9 });
        const rawBytes = entries.reduce((n, e) => n + e.data.length, 0);
        const pin = {
          repo: src.repo,
          branch: src.branch,
          commit: src.commit,
          files: entries.length,
          rawBytes,
          calculation: calculationPin(src.dir),
          bundleSha256: sha256(bundle),
          containerSha256: sha256(container),
        };
        const staging = mkdtempSync(join(tmpdir(), 'pob2-publication-'));
        try {
          const stagedBundle = join(staging, 'pob2-bundle.bin');
          const stagedPin = join(staging, 'PIN.json');
          writeFileSync(stagedBundle, bundle);
          writeFileSync(stagedPin, JSON.stringify(pin, null, 2) + '\n');
          mkdirSync(outDir, { recursive: true });
          publishFileSet(
            [
              { source: stagedBundle, target: join(outDir, 'pob2-bundle.bin') },
              { source: stagedPin, target: pinPath },
            ],
            { prepareRoot: root },
          );
        } finally {
          rmSync(staging, { recursive: true, force: true });
        }
        console.log(`bundle ${bundle.length} bytes, ${entries.length} files, ${rawBytes} raw bytes`);
        console.log(`sha256 ${pin.bundleSha256}`);
      }
    } finally {
      src.cleanup();
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
