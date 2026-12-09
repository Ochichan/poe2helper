# Decision log

## 2026-12-09

Owner approved:

- Provision poe2helper first, then Loupe.
- Bots never merge. Required CI on `main` is the owner's branch protection, not something a bot sets.
- reviewdog may be granted `pull-requests: write`.
- Homebrew installs are allowed on maintainer machines.
- Passive background features are allowed when they send nothing to the game (a global app shortcut, a read-only `Client.txt` tail).
- Add a Content Security Policy now (separate pull request).

## 2026-12-09 — windows feature exemption

Owner chose option A for the `windows` crate features `Win32_System_Diagnostics_Debug` and `Win32_UI_Input_KeyboardAndMouse`.

Those features may be enabled only by Tauri's own runtime chain: `tao`, `wry`, `tauri`, `tauri-runtime`, `tauri-runtime-wry`, and `webview2-com` (the WebView2 binding `wry` depends on). `webview2-com` is in that chain because its crate manifest, not only `tao` and `wry`, requests `Win32_UI_Input_KeyboardAndMouse`. cargo-deny 0.22 cannot scope a feature ban to the enabling crate, so `scripts/tos-guard.mjs` reads the resolved `windows` edges.

Still a failure: any other crate enabling either feature, and any of this repo's `Cargo.toml` files listing either feature. The crate deny list and the Semgrep API-call bans are unchanged.

## 2026-12-09 — rustfmt and clippy

`src-tauri` uses default rustfmt. No `rustfmt.toml`.

`cargo clippy --workspace --all-targets -- -D warnings` is a gate. The one warning was `clippy::unnecessary_get_then_check` in a test (`get(...).is_some()` → `contains_key`, same result). No `#[allow]` was required. A later non-trivial lint gets a narrow `#[allow(clippy::…)]` with `// TODO(harness): …`, or a crate allow list written here. Never `#![allow(clippy::all)]` or `#![allow(warnings)]`.

CI is `.github/workflows/rust-hygiene.yml`. `cargo fmt --all --check` runs on Ubuntu. Clippy runs on Ubuntu after the WebKitGTK packages, because this workspace cannot type-check without them. `build.yml` and `tos-guard.yml` are unchanged.

## 2026-12-09 — post-#10/#11 `ai_bridge` ToS audit

Rebased `tos-guard` onto `main` after PR #9, #10, and #11 merged. Audited the 10 new `ai_bridge::*` Tauri commands, the sandboxed `claude` CLI child-process runner (`src-tauri/src/ai_bridge/claude_cli.rs`), and the loopback HTTP servers (`mcp_server.rs`, `openai_siwc.rs`):

- None of the `ai_bridge` commands or `src/ai/**` tools read the clipboard, capture the screen, read process memory, or inject game input.
- Added the 10 audited `ai_bridge::*` commands to `.claude/harness/tos-allowlist.json`.
- Tightened `tos-agent-no-clipboard-or-trade-fetch` in `.semgrep/tos.yml` and `tests/tos.test.ts` to cover `src/ai/**` as well as `src/agent/**`.
- Verified `cargo deny check bans` and the scoped `windows` feature check both pass with `keyring` and `tokio/process`.

## 2026-12-09 — TS lint and boundaries

oxlint 1.97.0 uses the default correctness category as errors, on `src`, `tests`, and `scripts`. `npm run lint` fails on errors.

Mechanical, behavior-preserving fixes from the first run (18 errors):

- `scripts/sync-pob2-data.mjs` had 11 object keys written twice. JavaScript keeps the later value. The earlier entries were removed, including `Biting Frost` and `Immolate`, whose earlier Korean strings were already overwritten at runtime.
- `matched.slice(0, 12)` was copied with a spread that `slice` already returns.
- `Boolean(nextNode.asc)` in a condition was the same test as the value itself. #15 replaced that path search, so the merge keeps main's stat-compiler lines and the `Boolean` site is gone.

#15 added code that oxlint's correctness rules flag. The keystone outline used `i ? ctx.lineTo(...) : ctx.moveTo(...)` for the side effect. That is now `if (i) ctx.lineTo(...); else ctx.moveTo(...)`, the same calls. Five `new Array(length)` sites stay, with `oxlint-disable-next-line no-new-array`: `getTreeIdx` and `nodeLines` in `src/engine/pob2Engine.ts`, and the bench sample buffer in `scripts/bench-pob2-engine.ts`. Each array's length is the argument, and slots are written by index or read as holes. `Array.from({ length })` would fill those holes with `undefined` up front, which is a different allocation on the 4,892-node index. The rule itself stays an error.
- `{...conditions}` and `{...saved.displayPrefs}` match `{...(x ?? {})}` because object spread ignores null and undefined.
- The eval fixture's `?.startNodeId!` is now a throw when the foreign class start is missing. The success path is the same string.

Two disables, because changing them would change behavior:

- `src/data/poe2AtlasTree.ts`: `for (const id of [...next])` copies the set. Deleting from the set while iterating it skips later nodes. `oxlint-disable-next-line no-useless-spread`.
- `tests/wlBinaryLive.test.ts`: `/^[\x00-\x7f]+$/` checks that `--ascii` stays in the ASCII byte range. `oxlint-disable-next-line no-control-regex`.

dependency-cruiser 18.9.1 rules, matched to this repo: `no-circular` and `not-to-unresolvable` are errors, `no-orphans` is a warning, `src/` may not import Node built-ins or `tests/`, `scripts/`, `server/`, or `src-tauri/`. Tests, scripts, and `server/` may use Node. Type-only imports are not followed. Following them reported a cycle that exists only because `AppStore` is `ReturnType<typeof useAppStore>` inside the module the store's value imports already depend on. The three modules that are imported only as types (`src/types/poe2.ts`, `src/types/pob2.ts`, `src/ai/a2ui/types.ts`) are excluded from the orphan warning for that reason.

knip 6.54.0 is report-only. CI passes `--no-exit-code`. It flagged 24 unused exports, 32 unused exported types, and 1 duplicate export (`App` and `default` in `src/App.tsx`). None of that code was deleted. `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono` are ignored because `src/styles/tokens.css` loads their woff2 files. `semgrep` is ignored as a binary because `scripts/tos-guard.mjs` spawns the CI-installed tool, not an npm package. `server/index.d.mts` is an entry because it types `server/index.mjs`.

reviewdog runs in `.github/workflows/reviewdog.yml` on `pull_request` only, with `GITHUB_TOKEN` and `pull-requests: write`. The reporter is `github-pr-review`. reviewdog has no `unix` format name, so both tools use `-efm='%f:%l:%c: %m'` and `-fail-level=none`. A dependency finding is pinned to the import line in the source file. Findings do not fail the job, and the job does not change the result of tos-guard, rust hygiene, or the build. Blocking `npm run lint` and `npm run depcruise` are new jobs in `.github/workflows/ts-lint.yml`. `build.yml`, `tos-guard.yml`, and `rust-hygiene.yml` are unchanged.
