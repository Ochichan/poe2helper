# Wraeclast Ledger (poe2helper)

Korean Path of Exile 2 companion (레이클라스트 수첩). Vite + React lives in `src/`, Tauri v2 in `src-tauri/`, the Node 24 SQLite squad server in `server/`, and the `wl` CLI is the `wraeclast-ctl` crate.

The desktop shell tails `Client.txt` read-only, writes `.build` files the player asked for, and exposes a loopback control port for `wl`. It does not send input to the game.

## Gates

Run these before a pull request is ready:

- `npm ci`
- `npm run typecheck`
- `npm test`
- `npm run build`
- `cd src-tauri && cargo test -p wraeclast-ctl`
- `cd src-tauri && cargo test -p poe2helper --lib`
- `cd src-tauri && cargo fmt --all --check`
- `cd src-tauri && cargo clippy --workspace --all-targets -- -D warnings`
- `npm run lint`
- `npm run depcruise`
- `npm run knip -- --no-exit-code` (report only)
- `node scripts/tos-guard.mjs && semgrep --error --config .semgrep/tos.yml --metrics=off --exclude src-tauri/target --exclude src-tauri/gen src src-tauri && cargo deny --manifest-path src-tauri/Cargo.toml check bans && npx vitest run tests/tos.test.ts`
- `node scripts/vendor-pob2.mjs --verify`

## Invariants

- GGG ToS 3.30.0: no background clipboard watching, no screen reading, capture, or OCR, no process memory access, and no game input injection or macros. Background features that send nothing to the game are allowed. A global app shortcut and a read-only `Client.txt` tail are in bounds.
- Pull requests only. Bots never merge, tag, release, or deploy. Pushing a `v*` tag auto-publishes a GitHub Release from `.github/workflows/build.yml`, so a tag is a release.
- Never pass `--no-verify`. Never weaken tos-guard; tighten it only. Never commit secrets.
