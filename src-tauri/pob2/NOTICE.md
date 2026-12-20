# Third-party code in the embedded Path of Building 2 engine

The desktop app embeds the calculation code of Path of Building 2 and runs it in a LuaJIT VM. This file lists what is embedded and under which licence.

## Path of Building Community (PoE2)

- Source: <https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2>, maintained fork <https://github.com/Ochichan/PathOfBuilding-PoE2>. The exact repository and commit are recorded in `PIN.json`.
- Licence: MIT, Copyright (c) 2016 David Gowor. The full licence text, including the notices for the libraries Path of Building ships, is the file `LICENSE.md` inside `pob2-bundle.bin`.
- What is embedded: the `src/` Lua code and data (`.lua`, `.txt`, `.json`, `.csv`) and the pure-Lua libraries under `runtime/lua/` (`dkjson`, `xml`, `base64`, `sha1`, `sha2`). `scripts/vendor-pob2.mjs` lists the exact rules. No Path of Building binary, image, or font is embedded.
- The code is unmodified. `sandbox.lua`, `bridge.lua`, and `wl/*.lua` in this directory are this project's own files and load Path of Building through its headless entry point.

Path of Building is a community project and is not affiliated with Grinding Gear Games.

## LuaJIT

- Source: <https://luajit.org>, built from the `luajit-src` crate (version in `src-tauri/Cargo.lock`).
- Licence: MIT, Copyright (C) 2005-2025 Mike Pall.

## mlua

- Source: <https://github.com/mlua-rs/mlua> (version in `src-tauri/Cargo.lock`).
- Licence: MIT.

## Updating

Run `node scripts/vendor-pob2.mjs` after changing `commit` in `PIN.json`, read the upstream diff first, and keep this file in step with what the script embeds. `node scripts/vendor-pob2.mjs --check-source` proves that the committed bundle is the pinned commit.
