# Phase 4 Working Proof — Ecosystem, Party PoB2 Sim, Campaign Layout/Pace, AI/MCP & v2.0 Final QA (`WP-23` ~ `WP-28`)

- **Branch**: `feat/v2-phase4-ecosystem-party-ai-qa` (stacked on `feat/v2-phase3-db-craft-economy-cheatsheet`)
- **Date**: 2026-12-14
- **Machine**: `darwin-arm64`, Node `v26.13.1`, PoB2 embedded snapshot `868135ae`
- **Machine-readable summary**: [`results.json`](./results.json)

---

## 1. Work Package Proof Matrix (`WP-23` ~ `WP-28`)

| WP | Deliverable | Verification Evidence | Result |
|---|---|---|---|
| **WP-23** | 10개 직업 · 27개 전직 1.0 스타터 카탈로그 + PoB2 실측 벤치마크 파이프라인 (`scripts/measure-curated-benchmarks.mjs`, `src/data/curatedBenchmarks10.json`, `src/data/curatedCommunityCatalog.ts`) | `node scripts/measure-curated-benchmarks.mjs --verify` (`11 PoB2-measured builds @ 868135ae`), `tests/phase4EcosystemPartyAi.test.ts` (10 classes & 27 ascendancies 100% coverage, honest `completeDpsAvailable` flag) | **PASS** |
| **WP-24** | 배치 `.build`/PoB2 XML 메타 수집 + IndexedDB `meta_samples` 저장 + 2D 사분면 트리 히트맵 + 1-클릭 빌드 갭 분석 (`src/engine/metaBatchImport.ts`) | `tests/phase4EcosystemPartyAi.test.ts` (batch import → `core_must_have`/`hidden_gem`/`meta_trap`/`skip` quadrant classification → build gap detection) | **PASS** |
| **WP-25** | 6역할 · 18종 구조화 버프 파티 시너지 PoB2 시뮬레이터 + 오라/저주/징표 충돌 감지기 + PoB2 커스텀 모드 추출 + 2-클라이언트 스쿼드 HTTP 동기화 (`src/engine/partyPobSim.ts`, `src/components/PartySynergySimPanel.tsx`, `src/views/SquadView.tsx`) | `tests/phase4EcosystemPartyAi.test.ts` (duplicate aura, curse limit overflow, duplicate mark detection, Solo vs Party DPS/EHP delta, 2-client HTTP squad room sync), `tests/squadView.test.tsx` (3/3 PASS) | **PASS** |
| **WP-26** | 액트 1~6 기하 SVG 랜드마크 라우팅 힌트(10개 핵심 구역, 저작권 게임 에셋 미사용) + 스피드런 스플릿 페이스 트래커 (`src/data/campaignLayoutHints.ts`, `src/engine/campaignSplitPace.ts`, `src/components/CampaignPaceAndLayoutPanel.tsx`, `src/views/CampaignView.tsx`) | `tests/phase4EcosystemPartyAi.test.ts` (Act 1~6 layout hint coverage + PB vs target split ahead/behind delta & finish projection) | **PASS** |
| **WP-27** | 읽기 전용 AI/MCP 도구 4종 추가 (`generate_build_filter_preview`, `advise_waystone_regex`, `evaluate_craft_program`, `simulate_party_synergy`) — `src/ai/toolRegistry.ts` & `src-tauri/cli/src/mcp.rs` 동기화 | `tests/aiCoachEval.test.ts` (27/27 tools multi-turn + 40/40 scenarios 100% goal attainment, 0% illegal nodes, 100% Korean accuracy), `tests/wlBinaryLive.test.ts` (real compiled Rust `wl` MCP `tools/list` 23/23 exact parity), `tests/invariants.property.test.ts` (ToS 3.30.0 zero clipboard/fetch/timer invariant) | **PASS** |
| **WP-28** | v2.0 전체 게이트 통과, 번들 크기 유지, `README.md` 업데이트, 16개 분야 정량 재평가 및 실기 수동 QA 체크리스트 | All 16 verification commands below exit code 0; `dist/assets/index-B4AUQ6Gs.js` = `214.5 KiB` (`68.5 KiB` gzip, `-94.8%` vs v1.0.5 `4,096 KiB`) | **PASS** |

---

## 2. Automated Gate Results (All 16 Gates Executed & Passed)

| # | Gate Command | Measured Output | Status |
|---:|---|---|---|
| 1 | `npm run typecheck` | 0 TypeScript errors | **PASS** |
| 2 | `node scripts/sync-regex-dictionary.mjs --verify` | `150 options (64 stat-pinned)` across 5 modes | **PASS** |
| 3 | `node scripts/build-pob2-web-bundle.mjs --verify` | `1286 files, 5.57 MiB gz, 23 compound ops transpiled` | **PASS** |
| 4 | `node scripts/sync-monster-boss-db.mjs --verify` | `13 bosses` (honest `verifiedBaseHitDamage: null` invariant) | **PASS** |
| 5 | `node scripts/measure-curated-benchmarks.mjs --verify` | `11 PoB2-measured builds @ 868135ae` | **PASS** |
| 6 | `node scripts/vendor-pob2.mjs --verify` | `1278 files, 47487975 raw bytes`, hashes verified | **PASS** |
| 7 | `cd src-tauri && cargo fmt --all --check` | 0 formatting diffs | **PASS** |
| 8 | `cd src-tauri && cargo clippy --workspace --all-targets -- -D warnings` | 0 warnings | **PASS** |
| 9 | `cd src-tauri && cargo test -p wraeclast-ctl` | `6 passed; 0 failed` (2 lib + 4 bin) | **PASS** |
| 10 | `cd src-tauri && cargo test -p poe2helper --lib` | `78 passed; 0 failed; 2 ignored` | **PASS** |
| 11 | `npm run build` | `dist/assets/index-B4AUQ6Gs.js` **214.5 KiB** (`68.5 KiB` gzip), 37 chunks | **PASS** |
| 12 | `node scripts/qa-gate-2.0.mjs` | `entryUnder500Kb: true`, ToS + Semgrep + cargo-deny PASS | **PASS** |
| 13 | `npm test -- --maxWorkers=2 --testTimeout=30000` | **128 passed / 3 skipped (131 files) · 1,269 passed / 52 skipped / 0 failed** | **PASS** |
| 14 | `npx vitest run tests/tos.test.ts` | **6 passed / 0 failed** | **PASS** |
| 15 | `tos-guard.mjs` + `semgrep --error` + `cargo deny check bans` | **10 rules, 0 findings, must-fail 10/10 caught, `bans ok`** | **PASS** |
| 16 | `env -u OPENAI_API_KEY -u ANTHROPIC_API_KEY npm run eval:ai` | **40/40 scenarios PASS**: 0% illegal nodes, 100% goal attainment, 100% delta match, 100% Korean term accuracy (`local_coach` & `mock_tool_calling`) | **PASS** |

---

## 3. v1.0.5 → v2.0.0 16-Category Quantitative Re-Scoring (5-PR Stack Complete)

> **Scoring Rubric (identical to initial benchmark)**: Practical Competitiveness Index `0–100` = Scope(20) + Engine Depth(20) + Automation/UX(20) + Data/Scale(20) + Integration/Korean(20). Excludes official GGG partnership/OAuth; strictly enforces GGG ToS 3.30.0.

| Category | v1.0.5 | v2.0.0 Target | v2.0.0 Achieved (Verified Code/Tests) | Delta | Backing PR & Proof |
|---|---:|---:|---:|---:|---|
| **M · Loot Filter** | 41 | 83 | **82** | **+41** | PR #2 (`#77`): full AST/parser/5-strictness/market-tier/build-aware/200-item preview (live PoE2 client load pending manual QA) |
| **G · Ladder / Meta** | 31 | 64 | **64** | **+33** | PR #5 (this PR): batch `.build`/PoB2 XML ingest, IndexedDB `meta_samples`, 2D quadrant heatmap, gap analyzer (G3 full-ladder scraping intentionally 0) |
| **K · Mapping & Profit** | 65 | 85 | **85** | **+20** | PR #3 (`#78`): multi-item dump parser, waystone/tablet cost engine, profit/hr & currency/map analytics |
| **L · Search Regex** | 74 | 93 | **93** | **+19** | PR #2 (`#77`): 150 stat-pinned EN/KO options, 250-char shortest distinguishing compressor, KO↔EN reverse import, 6-archetype build advisor |
| **I · Game Data Search** | 68 | 87 | **87** | **+19** | PR #4 (`#79`): 13-boss combat catalog (honest `verifiedBaseHitDamage: null`), survival check, build patch diff audit, 14 cheatsheets + `?` modal |
| **C · Starter & Guides** | 60 | 79 | **79** | **+19** | PR #5 (this PR): 10 classes / 27 ascendancies starter coverage + 11 real PoB2-measured fixtures (`868135ae`) |
| **D · Trade & Appraisal** | 59 | 77 | **77** | **+18** | PR #3 (`#78`): opt-in focus-only shortcut (default OFF), 6-bucket appraisal queue, PoB2 weighted Trade2 Global/Kakao URLs (D4 in-game overlay intentionally 0 per ToS) |
| **P · Korean & Accessibility** | 79 | 96 | **95** | **+16** | PR #1 (`#76`) + PR #3 (`#78`) + PR #4 (`#79`): 214.5 KiB initial JS (`-94.8%`), zero-install WASM PoB2 (0.0 relErr vs LuaJIT), `?` quick cheatsheet |
| **F · Market & Economy** | 74 | 87 | **87** | **+13** | PR #4 (`#79`): SQLite market archive + `/api/market/history`, non-interpolated gap chart + MA7, exact 3-term stash diff (`ΔTotal === Price+Qty+Cross`), 1–3 hop exchange optimizer |
| **N · Party Collaboration** | 77 | 90 | **89** | **+12** | PR #5 (this PR): 6-role / 18-buff party PoB2 sim, conflict detection, PoB2 custom mods export, 2-client HTTP squad sync verified (multi-PC LAN manual QA pending) |
| **E · Gear Upgrades** | 86 | 95 | **95** | **+9** | PR #3 (`#78`): 2-stage Pareto gear optimizer (24 candidates) + multi-slot budget bundler |
| **H · Craft Simulation** | 83 | 91 | **91** | **+8** | PR #4 (`#79`): Beta-Binomial Bayesian weight calibration, `WLCRAFT1:` share codec, Craft Expected/P50/P90 vs Buy decision builder |
| **J · Campaign Progression** | 84 | 92 | **92** | **+8** | PR #5 (this PR): 10 Act 1–6 abstract geometric SVG landmark hints + PB vs target split pace tracker |
| **A · Character Calculation** | 92 | 96 | **96** | **+4** | PR #3 (`#78`): pure-browser Lua 5.4 WASM PoB2 with **0.0 relative error** across all 162 golden LuaJIT fields + opt-in server PoB2 fallback |
| **B · Build Design & Compat** | 94 | 97 | **96** | **+2** | PR #3 (`#78`) + PR #5: web+desktop identical engine, PoB2 XML/JSON batch import (live PoE2 `.build` client import pending manual QA) |
| **O · AI & Tool Integration** | 96 | 98 | **98** | **+2** | PR #5 (this PR): 27 AI tools / 23 read-only MCP tools synced with `wl` binary, 40/40 `eval:ai` 100% pass |
| **16-Category Mean** | **72.7** | **88.1** | **87.8** | **+15.1** | **All automated software/engine targets achieved; remaining +0.3 requires live PoE 2 game client manual QA below** |

---

## 4. Honest Manual In-Game PoE 2 Client QA Checklist (Cannot Be Automated Headlessly)

Because GGG ToS 3.30.0 prohibits driving or reading the live PoE 2 client automatically, the following final smoke checks are intentionally reserved for a human player before cutting a release tag:

- [ ] Load a Filter Studio-exported `.filter` file inside the live PoE 2 `1.0` client and confirm 0 parser warnings/errors.
- [ ] Paste a compressed `<250`-char Korean & English waystone/relic regex into the live PoE 2 stash/vendor search bar and confirm highlighting matches expected mods.
- [ ] Export a `.build` file from Wraeclast Ledger and import it in the PoE 2 `1.0` in-game planner.
- [ ] Test a live Global / Kakao Trade2 weighted query URL generated by `pob2TradeWeightQuery.ts` in a logged-in user browser.
- [ ] Smoke-test packaged Tauri `.dmg` (macOS) and `.msi`/`.exe` (Windows) builds on clean desktop installs (including opt-in focus-only shortcut and `Client.txt` read-only tailing).
