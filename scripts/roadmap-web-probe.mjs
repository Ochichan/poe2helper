// Optional local feasibility test. Install wasmoon-lua5.1@1.18.13 under a scratch prefix.
// WASMOON_DIR=<prefix>/node_modules/wasmoon-lua5.1 PLAYWRIGHT_MODULE=... node scripts/roadmap-web-probe.mjs
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist = resolve(process.env.WASMOON_DIR, 'dist');
const root = 'src-tauri/pob2';
const read = (p) => readFileSync(join(root, p), 'utf8');
const pin = JSON.parse(read('PIN.json'));
const sources = [
  'sandbox.lua',
  'bridge.lua',
  ...readdirSync(join(root, 'wl'))
    .filter((n) => n.endsWith('.lua'))
    .sort()
    .map((n) => 'wl/' + n),
];
const fixture = readFileSync('docs/evidence/1.0-readiness/pob025-siphoning-strike.xml', 'utf8');
const runtime = await build({
  entryPoints: [join(dist, 'index.mjs')],
  write: false,
  format: 'esm',
  bundle: true,
  platform: 'browser',
  external: ['node:*'],
});
const worker = `
import { Lua } from './runtime.mjs';
self.onmessage = async ({data}) => {
  const started = performance.now();
  let lua, stage = 'inflate';
  try {
    const response = await fetch('bundle');
    const buf = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const view = new DataView(buf), dec = new TextDecoder(), files = new Map();
    let offset = 6;
    const size = () => { const n = view.getUint32(offset,true); offset+=4;return n; };
    const str = n => { const s=dec.decode(new Uint8Array(buf,offset,n)); offset+=n;return s; };
    const count=size();
    for(let i=0;i<count;i++){
      const len=view.getUint16(offset,true);offset+=2;
      files.set(str(len),str(size()));
    }
    stage='Lua 5.1';
    lua=await Lua.create({customWasmUri:new URL('liblua5.1.wasm',location.href).href,traceAllocations:true});
    lua.ctx.__wl_read = name => files.get(name) ?? null;
    lua.ctx.__wl_pin_commit = data.pin;
    for(const [key,src] of data.lua){ stage=key; lua.doStringSync(src); }
    stage='loadBuild';
    lua.ctx.fixture = JSON.stringify({xml:data.xml});
    for(const [method,args] of [['loadBuild','fixture'],['outputs','"{}"']]){
      stage=method;
      const value=JSON.parse(lua.doStringSync('return wl.dispatch("'+method+'",'+args+')'));
      if(!value.ok) throw new Error(value.error);
      if(method==='outputs') self.postMessage({stage,skill:value.result.mainSkill,dps:value.result.player.TotalDPS,ms:Math.round(performance.now()-started)});
    }
  } catch(error) {self.postMessage({stage,error:String(error).slice(0,650),ms:Math.round(performance.now()-started)});}
};
`;
const bundle = readFileSync(join(root, 'pob2-bundle.bin'));
const wasm = readFileSync(join(dist, 'liblua5.1.wasm'));
const resources = new Map([
  ['/', ['text/html', '<!doctype html><title>Local engine parity</title>']],
  ['/worker.mjs', ['application/javascript', worker]],
  ['/runtime.mjs', ['application/javascript', runtime.outputFiles[0].contents]],
  ['/liblua5.1.wasm', ['application/wasm', wasm]],
  ['/bundle', ['application/octet-stream', bundle]],
]);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const item = url.origin === 'https://engine.invalid' && resources.get(url.pathname);
    return item ? route.fulfill({ contentType: item[0], body: Buffer.from(item[1]) }) : route.abort();
  });
  await page.goto('https://engine.invalid/');
  const result = await page.evaluate(
    (payload) =>
      new Promise((resolve) => {
        const worker = new Worker('/worker.mjs', { type: 'module' });
        const finish = (value) => {
          worker.terminate();
          resolve(value);
        };
        worker.onmessage = (e) => finish(e.data);
        worker.onerror = (e) => finish({ error: e.message, stage: 'worker' });
        setTimeout(() => finish({ error: 'timeout', stage: 'worker' }), 60000);
        worker.postMessage(payload);
      }),
    { pin: pin.commit, lua: sources.map((n) => [n, read(n)]), xml: fixture },
  );
  console.log(
    JSON.stringify(
      {
        browser: browser.version(),
        commit: pin.commit,
        wasmBytes: wasm.length,
        bundleBytes: bundle.length,
        result,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
