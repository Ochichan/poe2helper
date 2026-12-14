# Phase 1 Verification Evidence (WP-03 ~ WP-08)

Branch: `feat/v2-phase1-regex-filter` (stacked on `feat/v2-phase0-foundation` / PR #76)
Machine-readable artifact: [`results.json`](./results.json)

## 1. PoE 2 1.0 Regex Catalog & Dictionary Sync (WP-03)

- Generator & verifier: `node scripts/sync-regex-dictionary.mjs --verify` (**PASS**)
- Pinned official stat source SHA-256 (`public/data/poe2-kakao-stats-ko-current.json`): `c414ca68a48ef299cd04eaab82af186c83dc801727c9c5d79d02ec19d8039f26`
- **Total options**: **150** across all 5 modes (`waystone: 46`, `relic: 36`, `tablet: 24`, `vendor: 26`, `stash: 18`)
- **Official stat-pinned options**: **64**
- **Self-match validation**:
  - English (`token` vs `sampleEn`/`officialEn`): **150 / 150 PASS (0 failures)**
  - Korean (`tokenKo` vs `sampleKo`/`officialKo`): **150 / 150 PASS (0 failures)**

## 2. 250-Char Shortest Distinguishing Compressor, KO↔EN Reverse Import & Build Advisor (WP-04)

Verified by `tests/regexCatalog10.test.ts` (**7/7 PASS**):
- **Shortest distinguishing substring compression**: 12-mod waystone selection compressed cleanly under 250 characters in both `en` and `ko`, saving characters with **0 collisions** against unselected mode options.
- **External regex reverse import & KO↔EN translation**: external EN waystone regex (including pack-size `25%` and rarity `80%` thresholds) parsed back into catalog option IDs, translated cleanly to KO (`관통`, `무리 규모`), and round-tripped back KO → EN.
- **Stash mode**: 5th mode (`보관함`) supported end-to-end with lossless `splitProposal` chunks each `<= 250` chars.
- **6-Archetype Build Regex Advisor (`adviseRegexForBuild`)**: verified tailored recommendations & Korean rationale across ES Lich (excludes burning ground, skips chaos-extra on CI-like), Armour Warrior (`ws-armour-break`), Evasion Ranger (`ws-evasion-less`, bow/proj vendor), Poison Pathfinder (`ws-ailment`), Duelist Sword/Dagger vendor, and Minion Witch (`vd-minion-lvl`, `vd-spirit`) plus Relic/Tablet/Stash modes.

## 3. Full PoE 2 1.0 Filter AST, Lossless Parser, 5×200 Matrix, Market Auto-Tiering & Build Injection (WP-05 ~ WP-08)

Verified by `tests/filterAst10.test.ts` (**7/7 PASS**):
- **`Continue` fall-through evaluator & static validator**: merges styles across `Continue` blocks; catches out-of-range RGBA, fontSize, alert sound ID/volume, conflicting rules, and unprotected `Hide` on `coreBaseTypes`.
- **500+ line NeverSink-style `.filter` roundtrip**: serialized -> `parsePoe2Filter()` -> validated -> evaluated on 200-item deterministic ground-drop corpus with **0 action or style mismatches (100% parity)**.
- **5-Strictness Presets (`soft`, `regular`, `semi-strict`, `strict`, `uber-strict`) × 200-item matrix**: all 5 tiers pass `validateFilterAst()`, serialize with `# Wraeclast Ledger ` header + `PlayEffect` + `MinimapIcon`, protect Divine Orb/Mirror across all tiers, and tighten monotonically (`soft >= regular >= semi-strict >= strict >= uber-strict`).
- **Live Market Auto-Tiering (`applyMarketTiering`)**: promotes rising currency (`Vaal Orb` B → A), demotes falling currency (`Regal Orb` B → C), promotes high-value unique base (`Alpha's Howl` → `Armoured Cap` S tier), and safely skips unpriced (`priceEx <= 0`) entries (`skippedUnpricedCount: 2`).
- **Build-Aware Rule Injection (`injectBuildAwareFilterRules`)**: injects active PoB2 build core bases, weapon class upgrade rules, and crafting target highlight (`Dualstring Bow` iLv 82+ shown with Cyan beam even under `uber-strict`).
- **Drop Label Simulator & Panel SSR**: `FilterDropPreview` and `OfficialLaunchFilterPanel` render cleanly via SSR; filter downloads remain exclusively routed through `OfficialLaunchFilterPanel.tsx` -> `downloadFilterFile` (ToS invariant preserved).

## 4. Full `AGENTS.md` Gate Results

| Gate | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | PASS (0 errors) |
| Production Build | `npm run build` | PASS (36 chunks) |
| Bundle Entry Size | `node scripts/qa-gate-2.0.mjs` | PASS — `index-JpKLrxTo.js` **206.3 kB** (gzip **65.9 kB**, `< 500 kB`) |
| Dictionary Sync | `node scripts/sync-regex-dictionary.mjs --verify` | PASS (150 options verified) |
| Phase 1 Proof Script | `node scripts/verify-phase1.mjs` | PASS (150/150 EN & KO, 14/14 tests) |
| Full Vitest Suite | `npm test -- --maxWorkers=2 --testTimeout=30000` | PASS — **123 passed / 3 skipped** (126 files), **1,244 passed / 0 failed** |
| ToS Guard + Semgrep + Deny + Test | `node scripts/tos-guard.mjs` + `semgrep --error` + `cargo deny check bans` + `vitest run tests/tos.test.ts` | PASS — all **10** Semgrep rules triggered on must-fail, 0 prod findings, 6/6 `tos.test.ts` |
| PoB2 Vendor Verify | `node scripts/vendor-pob2.mjs --verify` | PASS — 1,278 files, 47,487,975 raw bytes |
| Rust Format & Clippy | `cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings` | PASS (0 warnings) |
| Rust Tests | `cargo test -p wraeclast-ctl && cargo test -p poe2helper --lib` | PASS — CLI **6/6**, lib **78/78** (2 ignored live-net) |

> **Honest Scope Note**: All `.filter` syntax validation is verified by our static AST validator and 500-line roundtrip suite; live in-game PoE 2 1.0 client file-load QA remains flagged as client-side manual QA.
