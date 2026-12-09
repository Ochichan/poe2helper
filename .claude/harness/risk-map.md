# Risk map

## Tag push is a release

`.github/workflows/build.yml` runs on tags matching `v*`. The `release` job has `contents: write` and calls `gh release create` for that tag. Pushing `v*` publishes a GitHub Release. Bots do not tag.

## `src-tauri/src/agent_control.rs`

The `wl` control endpoint binds `127.0.0.1` on an ephemeral port and writes a bearer token into a per-user file (mode `0600` on Unix). Limits that apply before the token is checked:

- header cap `MAX_HEAD_BYTES` (16 KiB) and `HEAD_DEADLINE` (3s)
- body cap `MAX_BODY_BYTES` (1 MiB) and `BODY_DEADLINE` (10s)
- `MAX_UNAUTHENTICATED` (32) and `MAX_IN_FLIGHT` (16)

A change to this file needs a human review and a security checklist: bind address stays loopback, the token stays unguessable, pre-auth limits stay in front of any work, and the control file is removed on shutdown. Do not widen who can call the port.

## `csp: null`

`src-tauri/tauri.conf.json` sets `app.security.csp` to `null`, so the webview has no Content-Security-Policy. A script that runs in that webview can `invoke` every command in `generate_handler!`, including `read_clipboard_text`. The CSP pull request is what closes that gap. Until it merges, treat any new webview script or remote asset as a clipboard-read risk.

## Squad invite code

`server/index.mjs` defaults `SQUAD_INVITE_CODE` to `wraeclast10` when the environment variable is unset. That default is public (it is also in the README). A deployed server must set `SQUAD_INVITE_CODE` to a private value. This file is a warning only: tos-guard does not fail the build on it.

## ToS boundary (GGG 3.30.0)

Out of bounds: background clipboard watching, screen reading, capture, or OCR, process memory access, and game input injection or macros.

In bounds, because nothing is sent to the game: a global app shortcut, and a read-only tail of `Client.txt`. `tauri-plugin-global-shortcut` is not banned. `File::open` on the log is read-only.

Do not weaken a tos-guard rule to make a change pass. Tighten only.
