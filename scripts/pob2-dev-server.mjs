#!/usr/bin/env node
// Dev stand-in for the desktop PoB2 engine. It keeps one sandboxed LuaJIT VM alive and serves it
// on loopback so `npm run dev` in a browser can use the real engine:
//   node scripts/pob2-dev-server.mjs [--port 1429]
//   VITE_POB2_DEV_BRIDGE=http://127.0.0.1:1429 npm run dev
// The shipped app never uses this. It talks to the Rust backend.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { unpackBundle } from './pob2-run.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pob2 = join(root, 'src-tauri', 'pob2');
const portArg = process.argv.indexOf('--port');
const port = portArg >= 0 ? Number(process.argv[portArg + 1]) : 1429;
const MAX_BODY = 8 * 1024 * 1024;

function findLuajit() {
  for (const cand of [process.env.LUAJIT, 'luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']) {
    if (cand && spawnSync(cand, ['-v']).status === 0) return cand;
  }
  throw new Error('luajit not found (set LUAJIT or install it)');
}

const tmp = mkdtempSync(join(tmpdir(), 'pob2-dev-'));
const bundleDir = join(tmp, 'bundle');
unpackBundle(join(pob2, 'pob2-bundle.bin'), bundleDir);
const pin = JSON.parse(readFileSync(join(pob2, 'PIN.json'), 'utf8'));
const wlDir = join(pob2, 'wl');
const modules = existsSync(wlDir)
  ? readdirSync(wlDir)
      .filter((f) => f.endsWith('.lua'))
      .sort()
      .map((f) => join(wlDir, f))
  : [];

const child = spawn(findLuajit(), [join(pob2, 'dev', 'host.lua'), bundleDir, pob2, '--serve', pin.commit, ...modules], {
  stdio: ['pipe', 'pipe', 'inherit'],
});
const lines = createInterface({ input: child.stdout });
const waiting = [];
let bootMs = null;
let lastError = null;

lines.on('line', (line) => {
  if (bootMs === null) {
    try {
      bootMs = JSON.parse(line).bootMs ?? 0;
      console.log(`pob2-dev-server: engine ready in ${bootMs} ms, http://127.0.0.1:${port}`);
    } catch {
      lastError = `unexpected boot line: ${line.slice(0, 200)}`;
    }
    return;
  }
  const next = waiting.shift();
  if (next) next.resolve(line);
});

function cleanup() {
  rmSync(tmp, { recursive: true, force: true });
}
child.on('exit', (code) => {
  lastError = `engine exited with status ${code}`;
  for (const w of waiting.splice(0)) w.reject(new Error(lastError));
  cleanup();
  process.exit(code === 0 ? 0 : 1);
});
process.on('SIGINT', () => child.kill());
process.on('SIGTERM', () => child.kill());

// Replies come back in request order, so one queue pairs each stdin line with its stdout line.
function call(method, argsJson) {
  return new Promise((resolveCall, reject) => {
    if (/[\t\n\r]/.test(method)) return reject(new Error('bad method name'));
    waiting.push({ resolve: resolveCall, reject });
    child.stdin.write(`${method}\t${argsJson.replace(/[\n\r]/g, ' ')}\n`);
  });
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const ALLOWED_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/;
// Host check blocks DNS rebinding; JSON content-type forces CORS preflight against ALLOWED_ORIGIN.
const ALLOWED_HOST = new RegExp(`^(localhost|127\\.0\\.0\\.1):${port}$`);

function allowedMethods() {
  const src = readFileSync(join(root, 'src-tauri', 'src', 'pob2_bridge', 'mod.rs'), 'utf8');
  const block = src.match(/pub const POB2_METHODS: &\[&str\] = &\[([\s\S]*?)\];/);
  if (!block) throw new Error('POB2_METHODS not found in src-tauri/src/pob2_bridge/mod.rs');
  return new Set([...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]));
}
const METHODS = allowedMethods();

createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!ALLOWED_HOST.test(req.headers.host ?? '') || (origin !== undefined && !ALLOWED_ORIGIN.test(origin))) {
    return res.writeHead(403, { 'content-type': 'application/json' }).end('{"ok":false,"error":"forbidden"}');
  }
  if (origin) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('access-control-allow-headers', 'content-type');
    res.setHeader('vary', 'origin');
  }
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  try {
    if (req.method === 'GET' && req.url === '/status') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({
          available: true,
          booted: bootMs !== null,
          pobCommit: pin.commit,
          calculationTreeVersion: pin.calculation?.treeVersion ?? null,
          calculationGamePatch: pin.calculation?.gamePatch ?? null,
          calculationCoverage: pin.calculation?.coverage ?? null,
          bootMs,
          lastError,
        }),
      );
    }
    if (req.method === 'POST' && req.url === '/call') {
      if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new Error('content-type must be application/json');
      const body = JSON.parse(await readBody(req));
      if (typeof body.method !== 'string' || typeof body.args !== 'string') throw new Error('method and args must be strings');
      if (!METHODS.has(body.method)) throw new Error(`unknown PoB2 method: ${body.method}`);
      const reply = await call(body.method, body.args);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(reply);
    }
    res.writeHead(404).end();
  } catch (err) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: String(err.message ?? err) }));
  }
}).listen(port, '127.0.0.1');
