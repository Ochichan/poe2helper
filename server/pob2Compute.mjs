/**
 * Opt-in self-hosted server PoB2 compute fallback (WP-11).
 * Disabled by default (`ENABLE_SERVER_POB2=1` required to activate).
 * Runs the identical pinned `public/data/pob2/pob2-web-bundle.bin` inside a sandboxed
 * `wasmoon` Lua 5.4 VM with strict method allowlist, payload cap, and serialized queue.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { LuaFactory } from 'wasmoon';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BUNDLE_DIR = path.resolve(__dirname, '..', 'public', 'data', 'pob2');
const CHUNK_CHARS = 16384;
const MAX_ARGS_BYTES = 256 * 1024;

// Same strict allowlist as desktop `src-tauri/src/pob2_bridge/mod.rs` (zero fs/clipboard/net methods).
export const SERVER_POB2_METHODS = new Set([
  'ablateCandidate',
  'batchEvaluateCandidates',
  'calcsBreakdown',
  'calcsSheet',
  'calcsSkillOptions',
  'configOptions',
  'craftItem',
  'equippedItems',
  'exportXml',
  'gemSwapPower',
  'importCharacter',
  'itemAffixes',
  'itemBases',
  'itemSwapPower',
  'itemTypes',
  'loadBuild',
  'newBuild',
  'nodePower',
  'outputs',
  'parseItem',
  'powerBase',
  'rareTemplate',
  'rareTemplates',
  'scanUniqueSynergies',
  'setCalcMode',
  'setCalcsSkill',
  'setConfig',
  'setFullDps',
  'setItemRolls',
  'setMainSkill',
  'slotNames',
  'socketables',
  'statBreakdown',
  'status',
  'uniqueItem',
  'uniques',
]);

function sliceChunk(str, idx) {
  const start = idx * CHUNK_CHARS;
  if (start >= str.length) return undefined;
  return str.slice(start, start + CHUNK_CHARS);
}

function unpackWLPK1(gzBuf) {
  const raw = zlib.gunzipSync(gzBuf);
  if (raw.subarray(0, 6).toString('ascii') !== 'WLPK1\n') {
    throw new Error('Invalid PoB2 web bundle magic');
  }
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
    map.set(p, raw.subarray(off, off + dlen).toString('utf8'));
    off += dlen;
  }
  return map;
}

export function createServerPob2Compute(options = {}) {
  const enabled = Boolean(options.enabled ?? process.env.ENABLE_SERVER_POB2 === '1');
  const bundleDir = options.bundleDir ?? DEFAULT_BUNDLE_DIR;
  let manifest = null;
  let lua = null;
  let dispatchChunked = null;
  let bootMs = null;
  let lastError = null;
  let pendingArgs = '';
  let lastReply = '';
  let queueTail = Promise.resolve();

  const bundleReady = () =>
    fs.existsSync(path.join(bundleDir, 'web-manifest.json')) &&
    fs.existsSync(path.join(bundleDir, 'pob2-web-bundle.bin'));

  async function ensureBooted() {
    if (!enabled) throw new Error('서버 PoB2 계산 기능이 비활성화되어 있습니다 (ENABLE_SERVER_POB2=1 필요).');
    if (lua && dispatchChunked) return;
    const t0 = performance.now();
    manifest = JSON.parse(fs.readFileSync(path.join(bundleDir, 'web-manifest.json'), 'utf8'));
    const vfs = unpackWLPK1(fs.readFileSync(path.join(bundleDir, 'pob2-web-bundle.bin')));

    const factory = new LuaFactory();
    const engine = await factory.createEngine({ openStandardLibs: true });
    engine.global.set('__wl_read_chunk', (p, idx) => {
      if (typeof p !== 'string') return undefined;
      const content = vfs.get(p);
      if (content === undefined) return undefined;
      return sliceChunk(content, idx);
    });
    engine.global.set('__wl_pin_commit', manifest.commit);
    await engine.doString(`
io = nil
debug = nil
arg = nil
package.loaded.ffi, package.preload.ffi = nil, nil
os.execute, os.remove, os.rename, os.exit, os.tmpname, os.getenv = nil, nil, nil, nil, nil, nil
package.loadlib = nil
`);
    const runChunkedHostFile = async (relPath) => {
      await engine.doString(`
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
    engine.global.set('__wl_now_ms', () => performance.now());
    await engine.doString('wl.nowMs = __wl_now_ms; __wl_now_ms = nil');
    for (const modPath of manifest.wlModules) {
      await runChunkedHostFile(modPath);
    }
    engine.global.set('__wl_arg_chunk', (idx) => sliceChunk(pendingArgs, idx));
    engine.global.set('__wl_reply_reset', () => { lastReply = ''; });
    engine.global.set('__wl_reply_push', (chunk) => { lastReply += chunk; });
    await engine.doString(`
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
    lua = engine;
    dispatchChunked = engine.global.get('__wl_dispatch_chunked');
    bootMs = Math.round(performance.now() - t0);
    lastError = null;
  }

  function status() {
    const hasFiles = bundleReady();
    if (!manifest && hasFiles) {
      try {
        manifest = JSON.parse(fs.readFileSync(path.join(bundleDir, 'web-manifest.json'), 'utf8'));
      } catch {
        // Ignore corrupt manifest until boot.
      }
    }
    return {
      enabled,
      available: enabled && hasFiles,
      booted: Boolean(lua && dispatchChunked),
      runtime: 'server_pob2',
      pobCommit: manifest?.commit ?? null,
      calculationTreeVersion: manifest?.calculation?.treeVersion ?? null,
      calculationGamePatch: manifest?.calculation?.gamePatch ?? null,
      calculationCoverage: manifest?.calculation?.coverage ?? null,
      bootMs,
      lastError,
    };
  }

  function call(method, argsJson = '{}') {
    if (!enabled) {
      return Promise.reject(Object.assign(new Error('서버 PoB2 계산 기능이 비활성화되어 있습니다 (ENABLE_SERVER_POB2=1).'), { statusCode: 503 }));
    }
    if (typeof method !== 'string' || !SERVER_POB2_METHODS.has(method)) {
      return Promise.reject(Object.assign(new Error(`허용되지 않은 PoB2 메서드입니다: ${String(method)}`), { statusCode: 400 }));
    }
    const rawArgs = typeof argsJson === 'string' ? argsJson : JSON.stringify(argsJson ?? {});
    if (Buffer.byteLength(rawArgs, 'utf8') > MAX_ARGS_BYTES) {
      return Promise.reject(Object.assign(new Error(`요청 크기가 최대 한도(${MAX_ARGS_BYTES}B)를 초과했습니다.`), { statusCode: 413 }));
    }

    const job = async () => {
      try {
        await ensureBooted();
        pendingArgs = rawArgs;
        lastReply = '';
        dispatchChunked(method);
        return lastReply;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        throw err;
      }
    };
    const next = queueTail.then(job, job);
    queueTail = next.catch(() => undefined);
    return next;
  }

  function close() {
    if (lua) {
      try {
        lua.global.close();
      } catch {
        // Ignore close errors.
      }
      lua = null;
      dispatchChunked = null;
    }
  }

  return { enabled, status, call, close };
}
