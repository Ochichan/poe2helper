/// <reference types="vite/client" />
/// <reference lib="webworker" />
/**
 * Dedicated Web Worker hosting the sandboxed Path of Building 2 Lua 5.4 WASM engine (`wasmoon`).
 * Fetches `public/data/pob2/web-manifest.json` + `pob2-web-bundle.bin`, verifies SHA-256,
 * caches via Cache Storage, and executes all PoB2 bridge methods off the main UI thread.
 */
import { LuaFactory, type LuaEngine } from 'wasmoon';
import glueWasmUrl from 'wasmoon/dist/glue.wasm?url';

interface WebBundleManifest {
  version: number;
  luaRuntime: string;
  repo: string;
  commit: string;
  calculation?: { treeVersion?: string | null; gamePatch?: string | null; coverage?: string | null };
  wlModules: string[];
  bundleSha256: string;
  bundleBytes: number;
}

interface WorkerRequest {
  id: number;
  type: 'status' | 'call' | 'preload';
  method?: string;
  argsJson?: string;
  baseUrl?: string;
}

const CACHE_NAME = 'wl-pob2-web-bundle-v1';
const CHUNK_CHARS = 16384;

let manifest: WebBundleManifest | null = null;
let engine: LuaEngine | null = null;
let dispatchChunked: ((method: string) => void) | null = null;
let pendingArgs = '';
let lastReply = '';
let bootMs: number | null = null;
let lastError: string | null = null;
let bootPromise: Promise<void> | null = null;

function sliceChunk(str: string, idx: number): string | undefined {
  const start = idx * CHUNK_CHARS;
  if (start >= str.length) return undefined;
  return str.slice(start, start + CHUNK_CHARS);
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function gunzipBytes(gzBuf: ArrayBuffer): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('이 브라우저는 DecompressionStream(gzip)을 지원하지 않습니다.');
  }
  const stream = new Blob([gzBuf]).stream().pipeThrough(new DecompressionStream('gzip'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

function unpackWLPK1(raw: Uint8Array): Map<string, string> {
  const dec = new TextDecoder('utf-8');
  const magic = dec.decode(raw.subarray(0, 6));
  if (magic !== 'WLPK1\n') throw new Error('잘못된 PoB2 웹 번들 형식입니다.');
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const count = view.getUint32(6, true);
  let off = 10;
  const map = new Map<string, string>();
  for (let i = 0; i < count; i += 1) {
    const plen = view.getUint16(off, true);
    off += 2;
    const p = dec.decode(raw.subarray(off, off + plen));
    off += plen;
    const dlen = view.getUint32(off, true);
    off += 4;
    const text = dec.decode(raw.subarray(off, off + dlen));
    off += dlen;
    map.set(p, text);
  }
  return map;
}

async function fetchCachedBundle(bundleUrl: string, expectedSha256: string): Promise<ArrayBuffer> {
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(bundleUrl);
      if (cached) {
        const ab = await cached.arrayBuffer();
        const got = await sha256Hex(ab);
        if (got === expectedSha256) return ab;
      }
    } catch {
      // Private browsing or opaque origin: fall back to direct network fetch.
    }
  }
  const res = await fetch(bundleUrl, { cache: 'force-cache' });
  if (!res.ok) throw new Error(`PoB2 웹 번들 다운로드 실패 (${res.status})`);
  const ab = await res.arrayBuffer();
  const got = await sha256Hex(ab);
  if (got !== expectedSha256) {
    throw new Error(`PoB2 웹 번들 SHA-256 불일치 (${got.slice(0, 12)} != ${expectedSha256.slice(0, 12)})`);
  }
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(bundleUrl, new Response(ab.slice(0), { headers: { 'content-type': 'application/octet-stream' } }));
    } catch {
      // Ignore cache quota errors.
    }
  }
  return ab;
}

async function ensureBooted(baseUrl = ''): Promise<void> {
  if (engine && dispatchChunked) return;
  if (bootPromise) return bootPromise;

  bootPromise = (async () => {
    const t0 = performance.now();
    lastError = null;
    const prefix = baseUrl.replace(/\/$/, '');
    const manifestRes = await fetch(`${prefix}/data/pob2/web-manifest.json`, { cache: 'no-cache' });
    if (!manifestRes.ok) throw new Error(`PoB2 웹 매니페스트 로드 실패 (${manifestRes.status})`);
    manifest = (await manifestRes.json()) as WebBundleManifest;

    const gzBuf = await fetchCachedBundle(`${prefix}/data/pob2/pob2-web-bundle.bin`, manifest.bundleSha256);
    const raw = await gunzipBytes(gzBuf);
    const vfs = unpackWLPK1(raw);

    const resolvedWasmUrl = (() => {
      try {
        return new URL(glueWasmUrl, self.location.href).href;
      } catch {
        return glueWasmUrl;
      }
    })();
    const factory = new LuaFactory(resolvedWasmUrl);
    const lua = await factory.createEngine({ openStandardLibs: true });

    lua.global.set('__wl_read_chunk', (p: unknown, idx: number) => {
      if (typeof p !== 'string') return undefined;
      const content = vfs.get(p);
      if (content === undefined) return undefined;
      return sliceChunk(content, idx);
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

    const runChunkedHostFile = async (relPath: string) => {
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

    lua.global.set('__wl_arg_chunk', (idx: number) => sliceChunk(pendingArgs, idx));
    lua.global.set('__wl_reply_reset', () => { lastReply = ''; });
    lua.global.set('__wl_reply_push', (chunk: string) => { lastReply += chunk; });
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
    dispatchChunked = lua.global.get('__wl_dispatch_chunked') as (method: string) => void;
    engine = lua;
    bootMs = Math.round(performance.now() - t0);
  })().catch((err) => {
    lastError = err instanceof Error ? err.message : String(err);
    bootPromise = null;
    throw err;
  });

  return bootPromise;
}

function currentStatus() {
  return {
    available: true,
    booted: Boolean(engine && dispatchChunked),
    runtime: 'web_wasm' as const,
    pobCommit: manifest?.commit ?? null,
    calculationTreeVersion: manifest?.calculation?.treeVersion ?? null,
    calculationGamePatch: manifest?.calculation?.gamePatch ?? null,
    calculationCoverage: manifest?.calculation?.coverage ?? null,
    bootMs,
    lastError,
  };
}

const ALLOWED_WEB_POB2_METHODS = new Set([
  'ablateCandidate', 'batchEvaluateCandidates', 'calcsBreakdown', 'calcsSheet', 'calcsSkillOptions',
  'configOptions', 'craftItem', 'equippedItems', 'exportXml', 'gemSwapPower', 'importCharacter',
  'itemAffixes', 'itemBases', 'itemSwapPower', 'itemTypes', 'loadBuild', 'newBuild', 'nodePower',
  'outputs', 'parseItem', 'powerBase', 'rareTemplate', 'rareTemplates', 'scanUniqueSynergies',
  'setCalcMode', 'setCalcsSkill', 'setConfig', 'setFullDps', 'setItemRolls', 'setMainSkill',
  'slotNames', 'socketables', 'statBreakdown', 'status', 'timelessProbe', 'uniqueItem', 'uniques',
]);

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === 'status') {
      self.postMessage({ id: req.id, ok: true, status: currentStatus() });
      return;
    }
    if (req.type === 'preload') {
      await ensureBooted(req.baseUrl ?? '');
      self.postMessage({ id: req.id, ok: true, status: currentStatus() });
      return;
    }
    if (req.type === 'call') {
      const method = req.method ?? '';
      if (!ALLOWED_WEB_POB2_METHODS.has(method)) {
        self.postMessage({ id: req.id, ok: false, error: `허용되지 않은 PoB2 메서드입니다: ${method}` });
        return;
      }
      await ensureBooted(req.baseUrl ?? '');
      if (!dispatchChunked) throw new Error('PoB2 WASM 엔진이 초기화되지 않았습니다.');
      pendingArgs = req.argsJson ?? '{}';
      lastReply = '';
      dispatchChunked(method);
      self.postMessage({ id: req.id, ok: true, reply: lastReply });
      return;
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    self.postMessage({ id: req.id, ok: false, error: lastError });
  }
};
