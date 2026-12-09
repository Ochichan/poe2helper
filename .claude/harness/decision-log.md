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
