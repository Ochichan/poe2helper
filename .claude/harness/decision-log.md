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
