# Phase 0 검증 증거 (WP-01 · WP-02)

> 기준 브랜치: `feat/v2-phase0-foundation` (base: `main` `3e672fa`) · 실행 환경: macOS arm64 · Node `v26.13.1` · Cargo `1.96.0` · Vitest `4.1.12`

## 1. 번들 분할 실측 (WP-01)

| 지표 | 변경 전 (`main` 1.0.5) | 변경 후 (Phase 0) | 변화 |
|---|---:|---:|---:|
| 초기 엔트리 청크 (`index-*.js`) | 4,096.0 kB (4.0 MB) | **206.3 kB** | **-95.0%** |
| 초기 엔트리 gzip | — | **65.9 kB** | `< 150 kB` 달성 |
| `< 500 kB` 기준 충족 | 미달 | **통과 (`true`)** | — |
| 분할된 JS 청크 수 | 15개 | **36개** (`React.lazy` 10개 뷰 + 순수 데이터 청크) | — |

원본 측정 JSON: [results.json](results.json)

## 2. IndexedDB 로컬 저장소 (`localVaultDb`) & 50,000건 시세 벤치마크 (WP-01)

- `src/services/localVaultDb.ts`: 7개 스토어(`market_history`, `map_runs`, `stash_snapshots`, `filter_docs`, `meta_samples`, `pob_web_cache`, `kv_meta`), 자동 메모리 폴백 및 1회 멱등 `localStorage` 마이그레이션 구현.
- `tests/localVaultDb.test.ts` 실행 결과: **3/3 통과 (371 ms)** — 50,000건 시세 행 저장·조회·30일 필터·JSON 내보내기/재가져오기 왕복 및 `localStorage` 5,000건 상한 분리 검증 완료.

## 3. ToS 3.30.0 게이트 강화 (WP-02)

- 신규 Semgrep 규칙 `tos-no-clipboard-in-shortcut-or-hotkey` 추가 (`.semgrep/tos.yml`, `scripts/tos-guard.mjs`).
- 글로벌 단축키/핫키 콜백 내 클립보드 읽기·거래 API 호출을 정적으로 차단하며 `.semgrep/tests/must-fail/shortcut-clipboard.ts` 및 `.semgrep/tests/should-pass/shortcut-focus.ts`로 양·음성 동작을 검증.

## 4. 전수 게이트 실행 결과

| 게이트 | 결과 | 세부 내역 |
|---|---|---|
| `npm run typecheck` | 통과 | `tsc --noEmit` 오류 0건 |
| `npm run build` | 통과 | 2,146모듈 변환, 엔트리 `206.3 kB` (gzip `65.9 kB`) |
| `npm test` | 통과 | **121 passed / 3 skipped (124 files), 1,230 passed / 0 failed** |
| `cargo fmt --all --check` | 통과 | 0 diff |
| `cargo clippy --workspace --all-targets -- -D warnings` | 통과 | 경고 0건 |
| `cargo test -p wraeclast-ctl` | 통과 | 6 passed / 0 failed |
| `cargo test -p poe2helper --lib` | 통과 | 78 passed / 2 ignored (live network) / 0 failed |
| `node scripts/tos-guard.mjs` | 통과 | 10개 must-fail 규칙 전부 탐지, should-pass 클린, 프로덕션 0건 |
| `semgrep --error --config .semgrep/tos.yml` | 통과 | 252파일 10규칙, 0 findings |
| `cargo deny check bans` | 통과 | `bans ok` |
| `node scripts/vendor-pob2.mjs --verify` | 통과 | 1,278파일 SHA-256 일치 |
| `node scripts/qa-gate-2.0.mjs` | 통과 | `allPassed: true` ([results.json](results.json)) |
