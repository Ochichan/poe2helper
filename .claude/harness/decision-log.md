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

## 2026-12-09 — embedded Path of Building 2 engine

Owner chose to embed the real Path of Building 2 calculation code in the desktop app, so the build planner's numbers come from the same code PoB2 runs. The TypeScript engine stays for the tree heatmap, instant previews, the AI tools, and the web self-host build, which has no PoB2 engine.

- Source: `PathOfBuildingCommunity/PathOfBuilding-PoE2`, commit in `src-tauri/pob2/PIN.json`, MIT. `scripts/vendor-pob2.mjs` builds `src-tauri/pob2/pob2-bundle.bin` from that commit and `--verify` checks the committed file against the pin. The bundle is committed and compiled into the executable, because the Windows portable download is a bare exe.
- Host: `src-tauri/src/pob2_bridge/`. One OS thread owns a LuaJIT VM (`mlua`, vendored LuaJIT). The VM has no `io`, `debug`, or `ffi` library. Lua reads files only through a host function that serves the embedded bundle. Semgrep rule `tos-lua-vm-restricted-stdlib` fails the gate on `Lua::new()`, `Lua::unsafe_new*`, and `StdLib::{ALL,ALL_SAFE,IO,DEBUG,FFI}`.
- Allowlist loosening, recorded here because the gate normally only tightens: `pob2_bridge::pob2_status` and `pob2_bridge::pob2_call` joined `commands` in `tos-allowlist.json`. `pob2_call` takes a method name, so the allowlist gained `pob2Methods` and `scripts/tos-guard.mjs` fails on any name in `POB2_METHODS` that is not listed. None of the methods reads the clipboard, captures the screen, touches another process, or sends input. They calculate on a build the webview passes in.
- `[profile.release]` changed from `panic = "abort"` to `panic = "unwind"`. LuaJIT reports errors by unwinding, and under abort an out-of-memory error raised while a Rust frame is on the stack ended the whole app (review reproduced it with a 564 KB build XML). With unwind the error is an ordinary `Err`, and the instruction hook can stop a runaway script at its deadline. Side effect outside the engine: a Rust panic in another thread no longer ends the process. That is the default of every Tauri app, and the owner can revert the line if the old crash behaviour is preferred, at the cost of the engine's memory safety net.
- Failure handling in `engine.rs`: a call that fails outside the Lua dispatcher, or leaves the heap above three quarters of its 2 GiB limit after a full collection, ends that VM thread and the next call boots a fresh VM. A fresh VM answers `no build is loaded` until `loadBuild` succeeds. The watchdog abandons a VM that ignores its deadline, and the engine refuses to start a fourth VM while three are still running. `loadBuild` refuses XML with more than 64 specs, item sets, skill sets or config sets. `cargo run --release --example pob2_selftest` covers these paths, and CI runs it on Windows and macOS.
- One screen never shows or subtracts numbers from both engines. Every result carries the engine name. PoB2 has no 1.0 tree data at the pinned commit, so precise numbers use 0.5 data and the app's 1.0 preview rules exist only in the TypeScript estimate.

