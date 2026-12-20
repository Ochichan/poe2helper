# Code Signing Policy — Wraeclast Ledger (poe2helper)

This document describes the code signing and build integrity policy for **Wraeclast Ledger (`poe2helper`)**.

## Purpose

Free Windows code signing is requested / provided through **SignPath.io**, with a certificate issued by the **SignPath Foundation** (for open-source projects). macOS releases are signed with an Apple Developer ID certificate and notarized via Apple's notary service when configured.

## Trust & Reproducibility Guarantees

- **CI-Only Release Builds**: Official release binaries (`Wraeclast-Ledger-windows-x64-setup.exe`, `Wraeclast-Ledger-windows-x64-portable.exe`, `wl.exe`, `Wraeclast-Ledger-macos-arm64.dmg`, `wl-macos-arm64`) are built exclusively by the public GitHub Actions workflow [`.github/workflows/build.yml`](.github/workflows/build.yml) from tagged commits (`v*`) on the public repository `https://github.com/Ochichan/poe2helper`.
- **No Developer-Machine Signing**: No private Windows code-signing keys are ever stored on developer laptops or committed to the repository.
- **Public Verification**: Every GitHub Release publishes:
  - `SHA256SUMS.txt` for all release binaries
  - GitHub Artifact Attestations (`actions/attest-build-provenance`)
  - Direct VirusTotal file lookup links derived from each SHA-256 hash

## Team Roles

- **Committers / Reviewers / Approvers**: Repository maintainers with write/admin access on `Ochichan/poe2helper`.
- **Automated Quality & Security Gates**: Every release build runs TypeScript typecheck, unit & property tests, Rust tests (`cargo test`, `cargo clippy`, `cargo fmt`), embedded PoB2 bundle verification (`scripts/vendor-pob2.mjs --verify --check-source`), and GGG ToS 3.30.0 compliance checks (`scripts/tos-guard.mjs`, Semgrep `.semgrep/tos.yml`, `cargo-deny`).

## Privacy & GGG ToS 3.30.0 Policy

- The application does **not** collect telemetry, analytics, or user credentials on any developer-operated server.
- AI provider OAuth tokens and API keys (optional opt-in) are stored exclusively in the local OS keychain (Windows Credential Manager / macOS Keychain) and sent only to the user's chosen AI provider.
- The application strictly complies with Grinding Gear Games ToS 3.30.0: no background clipboard monitoring, no screen capture or OCR, no game process memory access, and no game input injection.
