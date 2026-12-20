# Phase 2 Verification Evidence (WP-09 ~ WP-16)

Branch: `feat/v2-phase2-web-pob2-map-trade` (stacked on `feat/v2-phase1-regex-filter` / PR #77)
Machine-readable WASM parity artifact: [`wasm-parity.json`](./wasm-parity.json)

## 1. Browser Lua 5.4 WASM PoB2 Engine & 11-XML Bit-Exact Parity (WP-09 & WP-10)

- Bundle builder & verifier: `node scripts/build-pob2-web-bundle.mjs --verify` (**PASS**)
  - Source pinned commit: `868135ae474ee4014a32e3bd6a4a1d7a6e1ad4e9`
  - Output bundle: `public/data/pob2/pob2-web-bundle.bin` (**5.57 MiB gz**, 1,286 files)
  - Transpiled Pluto/LuaJIT extensions across 14 files: 23 compound ops (`+=`/`-=`/`..=`), 12 optional chaining ops (`?.`/`?.[`), 4 bare `continue`, 1 arrow lambda (`|_, key| -> ...`), 1 `dkjson.lua` Lua 5.4 `_ENV` fix
  - Lua 5.1/LuaJIT compatibility shims in `src-tauri/pob2/sandbox-web.lua`: 32-bit two's-complement `bit` library, integer-float `tostring`/`string.gsub`/`string.format` normalization, 16 KiB chunked JS↔Lua VFS/arg/reply bridge
- **Sandbox security check inside WASM VM**: `noIoOpenOutside: true`, `noOsExecute: true`, `noLoadlib: true`, `noFfi: true`, `noStringDump: true`, `bytecodeRejected: true` (**6/6 PASS**)
- **7/7 Golden Desktop LuaJIT Parity (`node scripts/verify-pob2-web-parity.mjs`)**: **162 / 162 numeric fields checked, `worstRelErr: 0` (bit-exact match!)**

| Golden Fixture (Desktop LuaJIT vs Web Lua 5.4 WASM) | Fields Checked | CombinedDPS (Golden / WASM) | Life (G / W) | ES (G / W) | Max Rel Err |
|---|---:|---:|---:|---:|---:|
| `mercenary-tactician-explosiveshot` | 23 | 2947.1831 / 2947.1831 | 1925 / 1925 | 0 / 0 | **0** |
| `ranger-deadeye-lightningarrow` | 23 | 3224.2875 / 3224.2875 | 1893 / 1893 | 0 / 0 | **0** |
| `sorceress-stormweaver-spark-es` | 23 | 2354.6600 / 2354.6600 | 1937 / 1937 | 3155 / 3155 | **0** |
| `warrior-titan-boneshatter` | 23 | 11919.3687 / 11919.3687 | 2555 / 2555 | 0 / 0 | **0** |
| `witch-infernalist-fireball` | 23 | 6045.1833 / 6045.1833 | 2047 / 2047 | 1360 / 1360 | **0** |
| `witch-lich-essencedrain` | 23 | 5321.5670 / 5321.5670 | 1891 / 1891 | 4196 / 4196 | **0** |
| `witch-lich-skeletalwarrior` (incl. Minion DPS 1448.3338) | 24 | 0 / 0 | 2044 / 2044 | 1491 / 1491 | **0** |

- **4/4 Additional `<PathOfBuilding2>` Codec XMLs**: `sorceress-stormweaver` (808.90 DPS, 1.33s), `ranger-deadeye-two-specs` (7.47 DPS, 1.15s), `warrior-titan-weapon-set-1` (43.04 DPS, 0.97s), `warrior-titan-weapon-set-2` (206.85 DPS, 1.04s) — **4/4 PASS**.

## 2. Opt-in Self-Hosted Server PoB2 Compute Fallback (WP-11)

Verified by `tests/serverPob2.test.ts` (**2/2 PASS**):
- Default OFF (`ENABLE_SERVER_POB2` unset): `GET /api/pob2/status` reports `enabled: false, available: false`; `POST /api/pob2/calc` returns **HTTP 503**.
- Opted in (`enableServerPob2: true`): blocks unlisted methods (`_readBad` -> **HTTP 400**), enforces 256 KiB payload cap & serialized queue, and executes real `loadBuild` + `outputs` on `sorceress-stormweaver-spark-es.xml` returning exact `Life: 1937`, `EnergyShield: 3155`, `CombinedDPS: 2354.66`.

## 3. Map Farming Automation, Focus-Only Shortcuts, Triage Queue & Pareto Trade Optimizer (WP-12 ~ WP-16)

Verified by `tests/phase2MapAndTrade.test.ts` (**7/7 PASS**, 51ms):
- **Dump Loot Parser (`dumpLootParser.ts`)**: parsed 50 mixed KO/EN Ctrl+C blocks + compact lines (`Divine Orb x2`, `신성한 오브 x2`), summed stackable currencies accurately, skipped exact duplicate non-stackable rare blocks (`duplicateBlockCount: 1`), and priced via `marketRates`.
- **Waystone & Tablet One-Paste (`waystoneTabletParser.ts`)**: parsed KO/EN Waystones & Precursor Tablets, detected build-specific hazards (`ws-pen`, ES `ws-burn`), tagged strategy (`균열`, `T15`), and amortized a 45 Ex 10-use tablet into `4.5 Ex/map`.
- **500-Run Map Analytics (`mapRunAnalytics.ts`)**: processed **500 runs in < 50ms**, cleanly separated `>= 1 Div` jackpots (`400 Ex` / 4 tinks) from stable farm `Ex/hr` & `Div/hr`, ranked strategies (`균열` vs `의식`), generated 500-point cumulative timeline, and round-tripped through IndexedDB vault (`map_runs`).
- **Focus-Only App Shortcuts (`appShortcutManager.ts`, ToS 3.30.0)**: default `enabled: false`, ZERO clipboard reads, ZERO game input, verified clean under all 10 Semgrep ToS rules (including `tos-no-clipboard-in-shortcut-or-hotkey`).
- **6-Bucket Dump Triage Queue (`appraisalQueue.ts`)**: classified dump items into `divine / high / mid / upgrade / reforge / vendor` with `>= 1,500ms` Trade2 cooldown recommendation.
- **2-Stage Pareto Gear Optimizer (`paretoGearOptimizer.ts`) & Official Trade2 Weight Query (`pob2TradeWeightQuery.ts`)**: preserved diverse Pareto Rank-1 DPS/Defense/Budget candidates (up to 24 shortlist), solved multi-slot budget bundling, and generated valid Global + Kakao Trade2 `weight` query URLs reflecting build resistance deficits.

## 4. Full `AGENTS.md` Gate Results

| Gate | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | PASS (0 errors) |
| Production Build | `npm run build` | PASS (37 chunks; `wasmoon` isolated inside Web Worker chunk) |
| Bundle Entry Size | `node scripts/qa-gate-2.0.mjs` | PASS — `index-DCx-h0Rx.js` **208.3 kB** (gzip **66.8 kB**, `< 500 kB`) |
| Web PoB2 Bundle Verify | `node scripts/build-pob2-web-bundle.mjs --verify` | PASS (1,286 files, 5.57 MiB gz) |
| 11-XML WASM Parity | `node scripts/verify-pob2-web-parity.mjs` | PASS (**162/162 golden fields `worstRelErr: 0`**, 4/4 extra XMLs, 6/6 sandbox checks) |
| Full Vitest Suite | `npm test -- --maxWorkers=2 --testTimeout=30000` | PASS — **125 passed / 3 skipped** (128 files), **1,253 passed / 0 failed** |
| ToS Guard + Semgrep + Deny + Test | `tos-guard.mjs` + `semgrep --error` + `cargo deny` + `tests/tos.test.ts` | PASS — **10/10** Semgrep rules triggered on must-fail, 0 prod findings, **6/6** `tos.test.ts` |
| PoB2 Vendor Verify | `node scripts/vendor-pob2.mjs --verify` | PASS — 1,278 files, 47,487,975 raw bytes |
| Rust Format, Clippy & Tests | `cargo fmt --check && cargo clippy -D warnings && cargo test` | PASS — CLI **6/6**, lib **78/78** (2 ignored live-net) |
