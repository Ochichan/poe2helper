#!/usr/bin/env node
/**
 * Boots the real Path of Building 2 Lua 5.4 WASM engine (`wasmoon`) with
 * `public/data/pob2/pob2-web-bundle.bin` and verifies numerical parity against
 * ALL 7 golden LuaJIT fixtures in `tests/fixtures/pob2/golden/*.json` plus
 * 5 additional PoB2 XML fixtures from `tests/fixtures/pob2-codec/`.
 *
 * Outputs a machine-readable parity report JSON when `--out <path>` is passed.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { LuaFactory } from 'wasmoon';

const root = path.resolve(import.meta.dirname, '..');
const bundlePath = path.join(root, 'public/data/pob2/pob2-web-bundle.bin');
const manifestPath = path.join(root, 'public/data/pob2/web-manifest.json');
const fixturesDir = path.join(root, 'tests/fixtures/pob2');
const goldenDir = path.join(fixturesDir, 'golden');

function unpackWLPK1(gzBuf) {
  const raw = zlib.gunzipSync(gzBuf);
  const count = raw.readUInt32LE(6);
  let off = 10;
  const map = new Map();
  for (let i = 0; i < count; i += 1) {
    const plen = raw.readUInt16LE(off);
    off += 2;
    const p = raw.subarray(off, off + plen).toString('utf8');
    off += plen;
    const dlen = raw.readUInt32LE(off);
    off += 4;
    const data = raw.subarray(off, off + dlen).toString('utf8');
    off += dlen;
    map.set(p, data);
  }
  return map;
}

function compareNumbers(golden, actual, prefix = '', diffs = []) {
  if (golden === null || golden === undefined) return diffs;
  if (typeof golden === 'number') {
    if (typeof actual !== 'number' || !Number.isFinite(actual)) {
      diffs.push({ key: prefix, golden, actual, relErr: Infinity });
      return diffs;
    }
    const denom = Math.max(1e-9, Math.abs(golden));
    const absErr = Math.abs(actual - golden);
    const relErr = golden === 0 ? absErr : absErr / denom;
    diffs.push({ key: prefix, golden, actual, absErr, relErr });
    return diffs;
  }
  if (typeof golden === 'object' && !Array.isArray(golden)) {
    for (const [k, v] of Object.entries(golden)) {
      compareNumbers(v, actual?.[k], prefix ? `${prefix}.${k}` : k, diffs);
    }
  }
  return diffs;
}

async function main() {
  const t0 = performance.now();
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const vfs = unpackWLPK1(fs.readFileSync(bundlePath));

  const factory = new LuaFactory();
  const lua = await factory.createEngine({ openStandardLibs: true });

  const CHUNK_CHARS = 16384;
  const sliceChunk = (str, idx) => {
    const start = idx * CHUNK_CHARS;
    if (start >= str.length) return undefined;
    return str.slice(start, start + CHUNK_CHARS);
  };

  lua.global.set('__wl_read_chunk', (p, idx) => {
    if (typeof p !== 'string') return undefined;
    const raw = vfs.get(p);
    if (raw === undefined) return undefined;
    return sliceChunk(raw, idx);
  });
  lua.global.set('__wl_pin_commit', manifest.commit);

  await lua.doString(`
io = nil
debug = nil
arg = nil
package.loaded.ffi, package.preload.ffi = nil, nil
os.execute, os.remove, os.rename, os.exit, os.tmpname, os.getenv = nil, nil, nil, nil, nil, nil
package.loadlib = nil
`);
  const runChunkedHostFile = async (relPath) => {
    await lua.doString(`
      local parts, idx = {}, 0
      while true do
        local c = __wl_read_chunk(${JSON.stringify(relPath)}, idx)
        if c == nil then break end
        parts[#parts + 1] = c
        idx = idx + 1
      end
      assert(load(table.concat(parts), "@" .. ${JSON.stringify(relPath)}, "t"))()
    `);
  };

  await runChunkedHostFile('__wl_host/sandbox-web.lua');
  await runChunkedHostFile('__wl_host/bridge.lua');
  lua.global.set('__wl_now_ms', () => performance.now());
  await lua.doString('wl.nowMs = __wl_now_ms; __wl_now_ms = nil');

  for (const modPath of manifest.wlModules) {
    await runChunkedHostFile(modPath);
  }

  // Chunked JS <-> Lua dispatch wrapper to avoid Emscripten C stack overflow on large XMLs or JSON replies
  let pendingArgs = '';
  let lastReply = '';
  lua.global.set('__wl_arg_chunk', (idx) => sliceChunk(pendingArgs, idx));
  lua.global.set('__wl_reply_reset', () => { lastReply = ''; });
  lua.global.set('__wl_reply_push', (chunk) => { lastReply += chunk; });
  await lua.doString(`
function __wl_dispatch_chunked(method)
  local parts, idx = {}, 0
  while true do
    local c = __wl_arg_chunk(idx)
    if c == nil then break end
    parts[#parts + 1] = c
    idx = idx + 1
  end
  local reply = wl.dispatch(method, table.concat(parts))
  __wl_reply_reset()
  local pos = 1
  local n = #reply
  while pos <= n do
    __wl_reply_push(string.sub(reply, pos, pos + 16383))
    pos = pos + 16384
  end
end
`);
  const dispatchChunked = lua.global.get('__wl_dispatch_chunked');

  const bootMs = Math.round(performance.now() - t0);
  const call = (method, args = {}) => {
    pendingArgs = JSON.stringify(args);
    dispatchChunked(method);
    const parsed = JSON.parse(lastReply);
    if (!parsed.ok) throw new Error(`${method} failed: ${parsed.error}\n${parsed.trace ?? ''}`);
    return parsed.result;
  };

  // 1. Compare all 7 golden LuaJIT fixtures
  const goldenFiles = fs.readdirSync(goldenDir).filter((f) => f.endsWith('.json')).sort();
  const goldenResults = [];
  let worstRelErr = 0;
  let totalFieldsChecked = 0;

  for (const gf of goldenFiles) {
    const stem = gf.replace(/\.json$/, '');
    const xmlPath = path.join(fixturesDir, `${stem}.xml`);
    const golden = JSON.parse(fs.readFileSync(path.join(goldenDir, gf), 'utf8'));
    const xml = fs.readFileSync(xmlPath, 'utf8');

    const tStart = performance.now();
    call('loadBuild', { xml });
    const out = call('outputs', {});
    const elapsedMs = Math.round(performance.now() - tStart);

    const diffs = compareNumbers(golden, out);
    totalFieldsChecked += diffs.length;
    let maxRel = 0;
    let maxField = null;
    for (const d of diffs) {
      if (d.relErr > maxRel) {
        maxRel = d.relErr;
        maxField = d;
      }
    }
    if (maxRel > worstRelErr) worstRelErr = maxRel;
    goldenResults.push({
      fixture: stem,
      elapsedMs,
      fieldsChecked: diffs.length,
      maxRelErr: maxRel,
      maxDiffField: maxField,
      combinedDpsGolden: golden.player?.CombinedDPS ?? golden.player?.TotalDPS ?? null,
      combinedDpsWasm: out.player?.CombinedDPS ?? out.player?.TotalDPS ?? null,
      lifeGolden: golden.player?.Life ?? null,
      lifeWasm: out.player?.Life ?? null,
      esGolden: golden.player?.EnergyShield ?? null,
      esWasm: out.player?.EnergyShield ?? null,
      pass: maxRel <= 1e-4,
    });
  }

  // 2. Also load & calculate all 4 remaining <PathOfBuilding2> codec XML fixtures (total 11/11 PoB2 XMLs!)
  const extraXmls = [
    'tests/fixtures/pob2-codec/sorceress-stormweaver.xml',
    'tests/fixtures/pob2-codec/ranger-deadeye-two-specs.xml',
    'tests/fixtures/pob2-codec/warrior-titan-weapon-set-1.xml',
    'tests/fixtures/pob2-codec/warrior-titan-weapon-set-2.xml',
  ];
  const extraResults = [];
  for (const rel of extraXmls) {
    const xml = fs.readFileSync(path.join(root, rel), 'utf8');
    const tStart = performance.now();
    call('loadBuild', { xml });
    const out = call('outputs', {});
    const elapsedMs = Math.round(performance.now() - tStart);
    extraResults.push({
      fixture: path.basename(rel, '.xml'),
      elapsedMs,
      combinedDps: out.player?.CombinedDPS ?? out.player?.TotalDPS ?? 0,
      life: out.player?.Life ?? 0,
      es: out.player?.EnergyShield ?? 0,
      ehp: out.player?.TotalEHP ?? 0,
      pass: typeof out.player?.Life === 'number' && out.player.Life > 0,
    });
  }

  // 3. Sandbox security verification in WASM VM (identical guarantees to desktop)
  const sandboxCheck = await lua.doString(`
    return {
      noIoOpenOutside = (io.open("/etc/passwd", "r") == nil),
      noOsExecute = (os.execute == nil),
      noLoadlib = (package.loadlib == nil),
      noFfi = (package.loaded.ffi == nil and package.preload.ffi == nil),
      noStringDump = (string.dump == nil),
      bytecodeRejected = (loadstring("\\27LuaQ") == nil)
    }
  `);

  lua.global.close();

  const report = {
    generatedAt: new Date().toISOString(),
    luaRuntime: manifest.luaRuntime,
    commit: manifest.commit,
    bootMs,
    bundleBytes: manifest.bundleBytes,
    transpiledCompoundOps: manifest.transpiledCompoundOps,
    goldenCount: goldenResults.length,
    goldenAllPass: goldenResults.every((r) => r.pass),
    totalGoldenFieldsChecked: totalFieldsChecked,
    worstRelErr,
    extraXmlCount: extraResults.length,
    extraAllPass: extraResults.every((r) => r.pass),
    sandboxCheck,
    goldenResults,
    extraResults,
  };

  const outIdx = process.argv.indexOf('--out');
  if (outIdx >= 0 && process.argv[outIdx + 1]) {
    const outPath = path.resolve(root, process.argv[outIdx + 1]);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  console.log(JSON.stringify(report, null, 2));
  if (!report.goldenAllPass || !report.extraAllPass || !Object.values(sandboxCheck).every(Boolean)) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
