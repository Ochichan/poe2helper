# Phase 3 Verification Evidence (WP-17 ~ WP-22 + Comprehensive 1.0 Cheatsheet)

Branch: `feat/v2-phase3-db-craft-economy-cheatsheet` (stacked on `feat/v2-phase2-web-pob2-map-trade` / PR #78)
Machine-readable artifact: [`results.json`](./results.json)

## 1. Monster/Boss Combat DB, PoB2 MaxHit Cross-Diagnostic & Multi-Patch Vault Audit (WP-17 & WP-18)

- Generator & verifier: `node scripts/sync-monster-boss-db.mjs --verify` (**PASS** — 13 PoE 2 1.0 Pinnacle, Conqueror, Trial, and Act 1–6 Campaign bosses).
- **Honesty invariant**: `verifiedBaseHitDamage === null` on every entry without locally extracted GGG client hit tables (zero invented numbers).
- Verified by `tests/phase3DbCraftCheatsheet.test.ts` (**6/6 PASS**):
  - `evaluateBossSurvival()` cleanly separates glass-cannon builds (all 5 Pinnacle bosses graded `위험` with specific Chaos/Ele resistance & MaxHit deficit advice) from well-defended PoB2 precise builds (100% readiness `안전`).
  - `diffCatalogSnapshots()` + `auditSavedBuildsForPatch()` detects removed/renamed bases, `0_5 -> 1_0` tree version drift, and `rule10ZeroTreeCrit` flags across saved build vaults.

## 2. Comprehensive PoE 2 1.0 Cheatsheet Upgrade & `?` Quick Modal

- Added 3 rich 1.0 cheatsheets into `src/data/cheatsheetData.ts` (total **14** cheatsheets):
  1. `app-workflow-shortcuts`: Complete shortcut table (`Ctrl+K`, `Ctrl+L`, `?`, opt-in focus-only `Alt+Shift+A/H/C/M`) + 4-step end-to-end farming/upgrade loop + GGG ToS 3.30.0 rules.
  2. `craft-currency-matrix-10`: 1.0 currency, Omen (Whittling / Dextral / Sinistral), Essence, Fracturing, Distilled Emotions, and Conqueror Bloodforged matrix.
  3. `endgame-waystone-tablet-10`: Build-specific Waystone danger reroll table (KO/EN regex keywords), 1.0 3-slot Tablet setup, and Sekhema 4th-floor Honour Resistance 75% setup.
- Mounted live **Boss MaxHit Survival Cross-Diagnostic** (`BossSurvivalCheatsheetPanel.tsx`) inside `CheatsheetView.tsx` and instant `?`-key **`QuickCheatsheetModal.tsx`** inside `AppShell.tsx`.

## 3. Visual Conditional Craft Program Builder & Bayesian Calibration (WP-19 & WP-20)

- `CraftProgramBuilder.tsx` wired into `ReforgeView.tsx` exposing `craftProgramEngine.ts`'s `if_else` / `repeat_until` / `step` AST with 3 ready-to-run 1.0 presets (Chaos loop, Whittling branch, Fracture→Exalt branch).
- `craftWeightCalibration.ts` verified in `tests/phase3DbCraftCheatsheet.test.ts`:
  - Beta-Binomial conjugate posterior shifts affix weights monotonically with user trial logs while computing 95% Wilson confidence intervals.
  - Shareable `WLCRAFT1:...` Base64URL recipe codes round-trip losslessly and reject malformed inputs.
  - `evaluateCraftVsBuyDecision()` classifies `craft_clear` / `craft_risky` / `buy_clear` using Expected, P50, P90 cost, and PoB2 DPS gain per Exalt.

## 4. Long-Term Market History Archiver, Non-Interpolated SVG Chart & Stash Diff (WP-21 & WP-22)

Verified by `tests/phase3EconomyArchive.test.ts` (**4/4 PASS**):
- **Server SQLite Market Archiver (`server/marketArchive.mjs` + `GET /api/market/history`)**: records hourly price snapshots in Node 24 SQLite and serves per-league archived item lists and 7d/30d/90d history points.
- **Non-Interpolated SVG History Chart (`MarketHistoryChart.tsx` in `ExchangeHistoryPanel.tsx`)**: renders solid observed segments, MA7 trendline, and explicit dashed gap connectors (`stroke-dasharray="4 4"`) across missing windows >18h without inventing prices.
- **Stash Net-Worth Decomposition (`stashDiffEngine.ts` + `StashDiffPanel.tsx` in `CommandView.tsx`)**: verified exact identity **`ΔTotal === PriceEffect + QuantityEffect + CrossEffect`** (`530 === 140 + 340 + 50`, residual `< 1e-9`) + IndexedDB `stash_snapshots` vault roundtrip.
- **Multi-Hop Currency Exchange Optimizer (`findBestExchangePaths`)**: discovers superior 2-hop (`Exalted -> Chaos -> Divine`: 2.20 Div) over direct (`Exalted -> Divine`: 2.00 Div) while tracking Faustus gold fees.

## 5. Full `AGENTS.md` Gate Results

| Gate | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | PASS (0 errors) |
| Boss DB Sync | `node scripts/sync-monster-boss-db.mjs --verify` | PASS (13 bosses, null honesty verified) |
| Production Build | `npm run build` | PASS |
| Bundle Entry Size | `node scripts/qa-gate-2.0.mjs` | PASS — `index-jnQ4IJ5W.js` **214.5 kB** (gzip **68.5 kB**, `< 500 kB`) |
| Full Vitest Suite | `npm test -- --maxWorkers=2 --testTimeout=30000` | PASS — **127 passed / 3 skipped** (130 files), **1,263 passed / 0 failed** |
| ToS Guard + Semgrep + Deny + Test | `tos-guard.mjs` + `semgrep --error` + `cargo deny` + `tests/tos.test.ts` | PASS — **10/10** Semgrep rules, 0 prod findings, **6/6** `tos.test.ts` |
| PoB2 Vendor Verify | `node scripts/vendor-pob2.mjs --verify` | PASS — 1,278 files |
| Rust Format, Clippy & Tests | `cargo fmt --check && cargo clippy -D warnings && cargo test` | PASS — CLI **6/6**, lib **78/78** (2 ignored live-net) |
