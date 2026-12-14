#!/usr/bin/env node
/**
 * Measures real Path of Building 2 benchmarks using the pinned Lua 5.4 WASM bundle
 * (`public/data/pob2/pob2-web-bundle.bin`) across all repo `<PathOfBuilding2>` XML builds
 * and writes `src/data/curatedBenchmarks10.json` (WP-23).
 *
 * Usage:
 *   node scripts/measure-curated-benchmarks.mjs
 *   node scripts/measure-curated-benchmarks.mjs --verify
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { LuaFactory } from 'wasmoon';

const root = path.resolve(import.meta.dirname, '..');
const bundlePath = path.join(root, 'public/data/pob2/pob2-web-bundle.bin');
const manifestPath = path.join(root, 'public/data/pob2/web-manifest.json');
const outPath = path.join(root, 'src/data/curatedBenchmarks10.json');

const FIXTURES = [
  'tests/fixtures/pob2/mercenary-tactician-explosiveshot.xml',
  'tests/fixtures/pob2/ranger-deadeye-lightningarrow.xml',
  'tests/fixtures/pob2/sorceress-stormweaver-spark-es.xml',
  'tests/fixtures/pob2/warrior-titan-boneshatter.xml',
  'tests/fixtures/pob2/witch-infernalist-fireball.xml',
  'tests/fixtures/pob2/witch-lich-essencedrain.xml',
  'tests/fixtures/pob2/witch-lich-skeletalwarrior.xml',
  'tests/fixtures/pob2-codec/sorceress-stormweaver.xml',
  'tests/fixtures/pob2-codec/ranger-deadeye-two-specs.xml',
  'tests/fixtures/pob2-codec/warrior-titan-weapon-set-1.xml',
  'tests/fixtures/pob2-codec/warrior-titan-weapon-set-2.xml',
];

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
    map.set(p, raw.subarray(off, off + dlen).toString('utf8'));
    off += dlen;
  }
  return map;
}

async function measureAll() {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const vfs = unpackWLPK1(fs.readFileSync(bundlePath));
  const CHUNK = 16384;
  const slice = (s, idx) => (idx * CHUNK >= s.length ? undefined : s.slice(idx * CHUNK, (idx + 1) * CHUNK));

  const factory = new LuaFactory();
  const lua = await factory.createEngine({ openStandardLibs: true });
  lua.global.set('__wl_read_chunk', (p, idx) => (vfs.has(p) ? slice(vfs.get(p), idx) : undefined));
  lua.global.set('__wl_pin_commit', manifest.commit);

  const runHost = async (rel) =>
    lua.doString(`local p,i={},0; while true do local c=__wl_read_chunk(${JSON.stringify(rel)},i); if c==nil then break end; p[#p+1]=c; i=i+1 end; assert(load(table.concat(p),"@"..${JSON.stringify(rel)},"t"))()`);

  await runHost('__wl_host/sandbox-web.lua');
  await runHost('__wl_host/bridge.lua');
  lua.global.set('__wl_now_ms', () => performance.now());
  await lua.doString('wl.nowMs = __wl_now_ms; __wl_now_ms = nil');
  for (const modPath of manifest.wlModules) await runHost(modPath);

  let pa = '';
  let lr = '';
  lua.global.set('__wl_arg_chunk', (i) => slice(pa, i));
  lua.global.set('__wl_reply_reset', () => { lr = ''; });
  lua.global.set('__wl_reply_push', (c) => { lr += c; });
  await lua.doString(`function __d(m) local p,i={},0; while true do local c=__wl_arg_chunk(i); if c==nil then break end; p[#p+1]=c; i=i+1 end; local r=wl.dispatch(m,table.concat(p)); __wl_reply_reset(); for k=1,#r,16384 do __wl_reply_push(string.sub(r,k,k+16383)) end end`);
  const call = (m, a) => {
    pa = JSON.stringify(a);
    lua.global.get('__d')(m);
    const parsed = JSON.parse(lr);
    if (!parsed.ok) throw new Error(`${m}: ${parsed.error}`);
    return parsed.result;
  };

  const entries = {};
  for (const rel of FIXTURES) {
    const id = path.basename(rel, '.xml');
    const xml = fs.readFileSync(path.join(root, rel), 'utf8');
    const loaded = call('loadBuild', { xml });
    const out = call('outputs', {});
    const p = out.player ?? {};
    const m = out.minion ?? null;
    const rawDps =
      (typeof p.CombinedDPS === 'number' && p.CombinedDPS > 0 ? p.CombinedDPS : null) ??
      (typeof m?.CombinedDPS === 'number' && m.CombinedDPS > 0 ? m.CombinedDPS : null) ??
      (typeof m?.TotalDPS === 'number' && m.TotalDPS > 0 ? m.TotalDPS : null) ??
      (typeof p.TotalDPS === 'number' ? p.TotalDPS : 0);

    entries[id] = {
      fixture: rel,
      className: loaded.summary.className,
      ascendClassName: loaded.summary.ascendClassName,
      level: loaded.summary.level,
      mainSkill: loaded.summary.mainSkillName,
      dps: Math.round(rawDps * 100) / 100,
      ehp: Math.round((typeof p.TotalEHP === 'number' ? p.TotalEHP : 0) * 10) / 10,
      life: Math.round(typeof p.Life === 'number' ? p.Life : 0),
      es: Math.round(typeof p.EnergyShield === 'number' ? p.EnergyShield : 0),
      eleResPct: Math.round(Math.min(p.FireResist ?? 0, p.ColdResist ?? 0, p.LightningResist ?? 0)),
      chaosResPct: Math.round(typeof p.ChaosResist === 'number' ? p.ChaosResist : 0),
      physMaxHit: Math.round(typeof p.PhysicalMaximumHitTaken === 'number' ? p.PhysicalMaximumHitTaken : 0),
      measurementMethod: 'pob2_wasm_measured',
    };
  }

  lua.global.close();
  return {
    version: '1.0.0',
    pobCommit: manifest.commit,
    luaRuntime: manifest.luaRuntime,
    measuredCount: Object.keys(entries).length,
    entries,
  };
}

async function main() {
  const verify = process.argv.includes('--verify');
  if (verify) {
    if (!fs.existsSync(outPath)) {
      console.error('curatedBenchmarks10.json missing; run node scripts/measure-curated-benchmarks.mjs');
      process.exit(1);
    }
    const existing = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (existing.pobCommit !== manifest.commit || existing.measuredCount < 11) {
      console.error('curatedBenchmarks10.json commit or count mismatch');
      process.exit(1);
    }
    console.log(`ok: curatedBenchmarks10.json verified (${existing.measuredCount} PoB2-measured builds @ ${existing.pobCommit.slice(0, 8)})`);
    return;
  }

  const payload = await measureAll();
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(`measured: ${path.relative(root, outPath)} (${payload.measuredCount} builds @ ${payload.pobCommit.slice(0, 8)})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
