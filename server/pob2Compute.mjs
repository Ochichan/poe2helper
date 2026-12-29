/**
 * Opt-in self-hosted server PoB2 compute fallback (WP-11).
 * Disabled by default (`ENABLE_SERVER_POB2=1` required to activate).
 * Runs the identical pinned `public/data/pob2/pob2-web-bundle.bin` inside a sandboxed
 * `wasmoon` Lua 5.4 VM with strict method allowlist, payload cap, and serialized queue.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { LuaFactory } from 'wasmoon';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BUNDLE_DIR = path.resolve(__dirname, '..', 'public', 'data', 'pob2');
const CHUNK_CHARS = 16384;
const MAX_ARGS_BYTES = 256 * 1024;
const DEFAULT_CALL_TIMEOUT_MS = 30_000;
const MAX_TRANSACTION_CALLS = 16;

const MUTATING_METHODS = new Set([
  'importCharacter',
  'loadBuild',
  'newBuild',
  'setCalcMode',
  'setCalcsSkill',
  'setConfig',
  'setFullDps',
  'setItemRolls',
  'setMainSkill',
]);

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
  'timelessProbe',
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
  const timeoutMs = Math.max(1_000, Number(options.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS) || DEFAULT_CALL_TIMEOUT_MS);
  let manifest = null;
  let lua = null;
  let dispatchChunked = null;
  let bootMs = null;
  let lastError = null;
  let pendingArgs = '';
  let lastReply = '';
  let lastLoadedXmlHash = null;
  let vmStateDirty = false;
  let queueTail = Promise.resolve();

  function hashXml(xml) {
    return crypto.createHash('sha256').update(xml, 'utf8').digest('hex');
  }

  function validateMethodAndArgs(method, argsJson) {
    if (typeof method !== 'string' || !SERVER_POB2_METHODS.has(method)) {
      throw Object.assign(new Error(`허용되지 않은 PoB2 메서드입니다: ${String(method)}`), { statusCode: 400 });
    }
    const rawArgs = typeof argsJson === 'string' ? argsJson : JSON.stringify(argsJson ?? {});
    if (Buffer.byteLength(rawArgs, 'utf8') > MAX_ARGS_BYTES) {
      throw Object.assign(new Error(`요청 크기가 최대 한도(${MAX_ARGS_BYTES}B)를 초과했습니다.`), { statusCode: 413 });
    }
    return rawArgs;
  }

  function runSingleUnlocked(method, rawArgs) {
    pendingArgs = rawArgs;
    lastReply = '';
    dispatchChunked(method);
    return lastReply;
  }

  async function withTimeout(fn) {
    let timer = null;
    try {
      return await Promise.race([
        fn(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            close();
            reject(Object.assign(new Error(`서버 PoB2 계산 시간 초과 (${Math.round(timeoutMs / 1000)}초)`), { statusCode: 504 }));
          }, timeoutMs);
          if (typeof timer.unref === 'function') timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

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

  function enqueue(job) {
    const next = queueTail.then(job, job);
    queueTail = next.catch(() => undefined);
    return next;
  }

  function ensureXmlLoadedUnlocked(xml) {
    if (typeof xml !== 'string' || !xml.trim()) return;
    if (Buffer.byteLength(xml, 'utf8') > MAX_ARGS_BYTES) {
      throw Object.assign(new Error(`XML 크기가 최대 한도(${MAX_ARGS_BYTES}B)를 초과했습니다.`), { statusCode: 413 });
    }
    const h = hashXml(xml);
    if (!vmStateDirty && lastLoadedXmlHash === h) return;
    const loadReply = runSingleUnlocked('loadBuild', JSON.stringify({ xml }));
    let parsed = null;
    try {
      parsed = JSON.parse(loadReply);
    } catch {
      parsed = null;
    }
    if (!parsed || parsed.ok !== true) {
      lastLoadedXmlHash = null;
      vmStateDirty = true;
      throw Object.assign(new Error(parsed?.error || '서버 PoB2 XML 로드에 실패했습니다.'), { statusCode: 400 });
    }
    lastLoadedXmlHash = h;
    vmStateDirty = false;
  }

  function call(method, argsJson = '{}') {
    if (!enabled) {
      return Promise.reject(Object.assign(new Error('서버 PoB2 계산 기능이 비활성화되어 있습니다 (ENABLE_SERVER_POB2=1).'), { statusCode: 503 }));
    }
    let rawArgs;
    try {
      rawArgs = validateMethodAndArgs(method, argsJson);
    } catch (err) {
      return Promise.reject(err);
    }

    return enqueue(() =>
      withTimeout(async () => {
        try {
          await ensureBooted();
          const reply = runSingleUnlocked(method, rawArgs);
          if (method === 'loadBuild') {
            try {
              const parsedArgs = JSON.parse(rawArgs);
              const parsedReply = JSON.parse(reply);
              if (parsedReply?.ok && typeof parsedArgs?.xml === 'string') {
                lastLoadedXmlHash = hashXml(parsedArgs.xml);
                vmStateDirty = false;
              } else {
                lastLoadedXmlHash = null;
                vmStateDirty = true;
              }
            } catch {
              lastLoadedXmlHash = null;
              vmStateDirty = true;
            }
          } else if (MUTATING_METHODS.has(method)) {
            vmStateDirty = true;
          }
          return reply;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          vmStateDirty = true;
          throw err;
        }
      }),
    );
  }

  function callAtomic(xml, method, argsJson = '{}') {
    if (!enabled) {
      return Promise.reject(Object.assign(new Error('서버 PoB2 계산 기능이 비활성화되어 있습니다 (ENABLE_SERVER_POB2=1).'), { statusCode: 503 }));
    }
    let rawArgs;
    try {
      rawArgs = validateMethodAndArgs(method, argsJson);
    } catch (err) {
      return Promise.reject(err);
    }
    if (typeof xml !== 'string' || !xml.trim()) {
      return call(method, rawArgs);
    }

    return enqueue(() =>
      withTimeout(async () => {
        try {
          await ensureBooted();
          ensureXmlLoadedUnlocked(xml);
          const reply = runSingleUnlocked(method, rawArgs);
          if (MUTATING_METHODS.has(method)) {
            vmStateDirty = true;
          }
          return reply;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          vmStateDirty = true;
          throw err;
        }
      }),
    );
  }

  function callTransaction(xml, calls) {
    if (!enabled) {
      return Promise.reject(Object.assign(new Error('서버 PoB2 계산 기능이 비활성화되어 있습니다 (ENABLE_SERVER_POB2=1).'), { statusCode: 503 }));
    }
    if (!Array.isArray(calls) || calls.length === 0 || calls.length > MAX_TRANSACTION_CALLS) {
      return Promise.reject(Object.assign(new Error(`트랜잭션 호출 목록은 1~${MAX_TRANSACTION_CALLS}개여야 합니다.`), { statusCode: 400 }));
    }
    const prepared = [];
    try {
      for (const item of calls) {
        prepared.push({
          method: item?.method,
          rawArgs: validateMethodAndArgs(item?.method, item?.args ?? '{}'),
        });
      }
    } catch (err) {
      return Promise.reject(err);
    }

    return enqueue(() =>
      withTimeout(async () => {
        try {
          await ensureBooted();
          if (typeof xml === 'string' && xml.trim()) {
            ensureXmlLoadedUnlocked(xml);
          }
          const results = [];
          for (const step of prepared) {
            const replyStr = runSingleUnlocked(step.method, step.rawArgs);
            if (MUTATING_METHODS.has(step.method)) {
              vmStateDirty = true;
            }
            try {
              results.push(JSON.parse(replyStr));
            } catch {
              results.push({ ok: false, raw: replyStr });
            }
          }
          return JSON.stringify({ ok: true, results });
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          vmStateDirty = true;
          throw err;
        }
      }),
    );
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
    lastLoadedXmlHash = null;
    vmStateDirty = false;
  }

  return { enabled, status, call, callAtomic, callTransaction, close };
}
