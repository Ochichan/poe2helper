# Risk map

## Tag push is a release

`.github/workflows/build.yml` runs on tags matching `v*`. The `release` job has `contents: write` and calls `gh release create` for that tag. Pushing `v*` publishes a GitHub Release. Bots do not tag.

## `src-tauri/src/agent_control.rs`

The `wl` control endpoint binds `127.0.0.1` on an ephemeral port and writes a bearer token into a per-user file (mode `0600` on Unix). Limits that apply before the token is checked:

- header cap `MAX_HEAD_BYTES` (16 KiB) and `HEAD_DEADLINE` (3s)
- body cap `MAX_BODY_BYTES` (1 MiB) and `BODY_DEADLINE` (10s)
- `MAX_UNAUTHENTICATED` (32) and `MAX_IN_FLIGHT` (16)

A change to this file needs a human review and a security checklist: bind address stays loopback, the token stays unguessable, pre-auth limits stay in front of any work, and the control file is removed on shutdown. Do not widen who can call the port.

## `src-tauri/src/ai_bridge/`

Houses the AI Coach Rust bridge: OS keychain credential storage (`keyring_store.rs`), OpenAI Sign-in-with-ChatGPT OAuth loopback callback (`openai_siwc.rs`), sandboxed official `claude` CLI runner (`claude_cli.rs`), and per-turn ephemeral `127.0.0.1:0` Streamable HTTP MCP server (`mcp_server.rs`).

Security invariants:
- Secrets stay in Rust/OS keychain and are never returned to the webview.
- `mcp_server.rs` binds `127.0.0.1:0`, enforces `Origin` rejection, `Host` validation, and constant-time 256-bit Bearer auth before reading request bodies, and executes only tools in `wraeclast_ctl::mcp::ALLOWED_MCP_TOOLS` ∩ the turn's advertised tools.
- `claude_cli.rs` runs in an empty `ai-sandbox` directory with `--setting-sources ""`, `--disable-slash-commands`, `--no-session-persistence`, `--strict-mcp-config`, built-in file/shell tools disabled via `--disallowedTools`, and API keys stripped from the child environment.
- `ai_open_external_url` enforces a strict HTTPS host allowlist.

## `src-tauri/src/pob2_bridge/` and `src-tauri/pob2/`

The embedded Path of Building 2 engine runs about 39 MB of third-party Lua inside the app process. The Lua is pinned by commit and hash (`src-tauri/pob2/PIN.json`), and the build inputs a webview passes to it (build XML, item text) are untrusted.

Security invariants:
- The VM is created with `Lua::new_with` and an explicit library list. No `io`, `debug`, or `ffi`. `sandbox.lua` replaces `require`, `loadfile`, and `dofile` with versions that read only the embedded bundle and reject bytecode.
- The host gives Lua two functions, a bundle read and the pin commit. It starts no process, opens no socket, and reads or writes no file for Lua.
- `pob2_call` accepts only names in `POB2_METHODS`. Arguments are capped at 4 MiB and replies at 32 MiB. Each call has a deadline: the instruction hook stops the script, and the watchdog abandons a VM that still does not return. At most three VM threads exist at once.
- The release profile must keep `panic = "unwind"`. Under abort a Lua error that crosses a Rust frame ends the app.
- A new method, a new host function, a wider library list, or a new bundle commit needs a human review. Rebuild the bundle only with `scripts/vendor-pob2.mjs`, and read the upstream diff before raising the pin.

The engine uses about 300 MiB of memory once booted. It boots on the first precise calculation, not at app start.

## `csp: null`

`src-tauri/tauri.conf.json` sets `app.security.csp` to `null`, so the webview has no Content-Security-Policy. A script that runs in that webview can `invoke` every command in `generate_handler!`, including `read_clipboard_text`. The CSP pull request is what closes that gap. Until it merges, treat any new webview script or remote asset as a clipboard-read risk.

## Squad invite code

`server/index.mjs` defaults `SQUAD_INVITE_CODE` to `wraeclast10` when the environment variable is unset. That default is public (it is also in the README). A deployed server must set `SQUAD_INVITE_CODE` to a private value. This file is a warning only: tos-guard does not fail the build on it.

## ToS boundary (GGG 3.30.0)

Out of bounds: background clipboard watching, screen reading, capture, or OCR, process memory access, and game input injection or macros.

In bounds, because nothing is sent to the game: a global app shortcut, and a read-only tail of `Client.txt`. `tauri-plugin-global-shortcut` is not banned. `File::open` on the log is read-only.

The `tos-guard` gate (`.semgrep/tos.yml`, `scripts/tos-guard.mjs`, `src-tauri/deny.toml`, `tests/tos.test.ts`) enforces this boundary. Do not weaken a tos-guard rule to make a change pass. Tighten only.

## `windows` features on the Tauri runtime

`Win32_System_Diagnostics_Debug` and `Win32_UI_Input_KeyboardAndMouse` export `ReadProcessMemory` / `WriteProcessMemory` and `SendInput` / `keybd_event` / `mouse_event`. This repo does not call those APIs. Semgrep still bans the calls.

`tao`, `wry`, and `webview2-com` enable the features so Tauri can build its window and WebView2 backend. Owner decision 2026-12-09 (option A): that runtime chain may keep them (`tao`, `wry`, `tauri`, `tauri-runtime`, `tauri-runtime-wry`, `webview2-com`). cargo-deny 0.22 cannot express "banned except when this crate enabled it", so the scoped check is in `scripts/tos-guard.mjs`, not `[[bans.features]]`.

A `Cargo.toml` in this repo that lists either feature fails (`scripts/fixtures/windows-feature-must-fail.toml` is the proof). Any crate outside the runtime chain that enables either feature fails. The banned-crate list in `src-tauri/deny.toml` is separate and unchanged.
