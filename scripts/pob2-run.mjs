#!/usr/bin/env node
// Dev runner for the embedded PoB2 engine. Unpacks the bundle, then runs luajit on
// src-tauri/pob2/dev/host.lua with the sandbox applied, executing calls in ONE VM.
//   node scripts/pob2-run.mjs --seq calls.json [--pretty]
//   node scripts/pob2-run.mjs <method> '<jsonArgs>' [--pretty]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pob2 = join(root, 'src-tauri', 'pob2');

export function unpackBundle(file, dest) {
  const buf = gunzipSync(readFileSync(file));
  if (buf.subarray(0, 6).toString('ascii') !== 'WLPK1\n') throw new Error('bad bundle magic');
  let off = 6;
  const count = buf.readUInt32LE(off);
  off += 4;
  for (let i = 0; i < count; i++) {
    const plen = buf.readUInt16LE(off);
    off += 2;
    const path = buf.toString('utf8', off, off + plen);
    off += plen;
    const dlen = buf.readUInt32LE(off);
    off += 4;
    if (path.split('/').includes('..') || path.startsWith('/')) throw new Error('unsafe bundle path ' + path);
    const full = join(dest, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, buf.subarray(off, off + dlen));
    off += dlen;
  }
  return count;
}

function findLuajit() {
  for (const cand of [process.env.LUAJIT, 'luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']) {
    if (!cand) continue;
    const r = spawnSync(cand, ['-v'], { encoding: 'utf8' });
    if (r.status === 0) return cand;
  }
  return null;
}

function listLua(dir) {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.lua'))
        .sort()
        .map((f) => join(dir, f))
    : [];
}

// Runs a call sequence and returns the parsed array of dispatch results.
export function runSequence(seq, { devModules = true, trace = false } = {}) {
  const luajit = findLuajit();
  if (!luajit) throw new Error('luajit not found (set LUAJIT or install it, e.g. brew install luajit)');
  const tmp = mkdtempSync(join(tmpdir(), 'pob2-run-'));
  try {
    const bundleDir = join(tmp, 'bundle');
    unpackBundle(join(pob2, 'pob2-bundle.bin'), bundleDir);
    const resolved = seq.map((call) => {
      const args = { ...(call.args ?? {}) };
      if (args.xmlFile) {
        args.xml = readFileSync(resolve(root, args.xmlFile), 'utf8');
        delete args.xmlFile;
      }
      return { method: call.method, args };
    });
    const seqFile = join(tmp, 'seq.json');
    writeFileSync(seqFile, JSON.stringify(resolved));
    const pin = JSON.parse(readFileSync(join(pob2, 'PIN.json'), 'utf8'));
    const mods = [...listLua(join(pob2, 'wl')), ...(devModules ? listLua(join(pob2, 'dev', 'mods')) : [])];
    const r = spawnSync(luajit, [join(pob2, 'dev', 'host.lua'), bundleDir, pob2, seqFile, pin.commit, ...mods], {
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
      timeout: Number(process.env.POB2_TIMEOUT_MS ?? 300000),
      env: { ...process.env, ...(trace ? { WL_TRACE_READS: '1' } : {}) },
    });
    if (r.status !== 0) {
      throw new Error(`luajit host failed (status ${r.status})\n${r.stderr}`);
    }
    return { results: JSON.parse(r.stdout), stderr: r.stderr };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const pretty = argv.includes('--pretty');
  const trace = argv.includes('--trace');
  const rest = argv.filter((a) => a !== '--pretty' && a !== '--trace');
  let seq;
  if (rest[0] === '--seq') {
    seq = JSON.parse(readFileSync(resolve(rest[1]), 'utf8'));
  } else if (rest[0]) {
    seq = [{ method: rest[0], args: rest[1] ? JSON.parse(rest[1]) : {} }];
  } else {
    console.error("usage: pob2-run.mjs --seq calls.json | <method> '<jsonArgs>' [--pretty]");
    process.exit(2);
  }
  try {
    const { results, stderr } = runSequence(seq, { trace });
    process.stderr.write(stderr);
    console.log(JSON.stringify(results, null, pretty ? 2 : 0));
  } catch (e) {
    console.error(String(e.message ?? e));
    process.exit(1);
  }
}
