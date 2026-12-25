# 친절한 원스톱 제작 가이드 — Phase 2 (Windows · macOS 투명 오버레이) 검증 증거

2026년 12월 25일 · 브랜치 `feat/craft-overlay-phase2` · 앱 1.0.13 · macOS arm64 · Node 26.13.1 · Chromium (Playwright)

설계 문서: [craft-overlay-phase2-plan.md](../../craft-overlay-phase2-plan.md)

## 핵심 검증 결과 요약

| 검증 항목 | 관측 결과 | 재현 방법 / 근거 |
|---|---|---|
| 전체 Vitest 스위트 | **147개 파일 통과 · 1,441개 통과 · 0개 실패** (52개 조건부 제외) | `npm test` |
| 신규 Phase 2 오버레이 단위 · UI 테스트 | **4/4 통과** — 2보조키 글로벌 단축키 검증(게임 조작·`Ctrl+C`/`Alt+Tab` 차단), 불투명도 클램핑, 메인 창 1회성 핸드오프, Windows/macOS 클릭 통과 배너 SSR 렌더, 메인/오버레이 버튼 분리 | [craftOverlay.test.tsx](../../../tests/craftOverlay.test.tsx) |
| Rust 네이티브 오버레이 & 글로벌 단축키 | **`poe2helper --lib` 93/93 통과** (`overlay::tests` 3/3 포함: 다중 모니터 이탈 복구·Windows `-32000` 센티넬 무시·설정 파일 라운드트립·안전 단축키 검증) · **`wraeclast-ctl` 6/6** · **`cargo fmt --check`** · **`cargo clippy --workspace --all-targets -- -D warnings` 0경고** | [overlay.rs](../../../src-tauri/src/overlay.rs) |
| 헤드리스 Chromium 실브라우저 E2E | **5/5 시나리오 통과 · `console.error` 0건 · `pageerror` 0건** — `/?window=craft-overlay` 투명 루트(`rgba(0, 0, 0, 0)`), 활 샘플 분열/iLv 커트라인/467.9 pDPS 천장, 불투명도 슬라이더 실시간 반영(`0.75`), 클릭 통과 배너 전환/해제, **480px(`480===480`) 및 최소 폭 380px(`380===380`) 무오버플로**, 메인 창 `[오버레이로 띄우기]` 및 설정 모달 섹션 확인 | [results.json](results.json) · [craft-overlay-smoke.mjs](../../../scripts/craft-overlay-smoke.mjs) |
| 정적 분석 · 의존성 · 번들 | `tsc --noEmit` 0오류 · `oxlint` 0경고 0오류(535파일) · `depcruise` 0위반(613모듈) · `vite build` 성공 | `npm run typecheck && npm run lint && npm run depcruise && npm run build` |
| GGG ToS 3.30.0 보안 게이트 (강화됨) | `tos-guard` 통과(40 커맨드 · 1 capability 파일 허용 목록 내 · 금지 Windows feature 미사용) · `semgrep --error` **0건 탐지(321파일)** · `cargo deny check bans` 통과 · `tos.test.ts` **8/8 통과**(신규 `overlay.rs` 금지 API 부재 및 `craft_overlay_*` 커맨드 격리 검사 추가) · `vendor-pob2 --verify` 1,293파일 통과 | [tos.test.ts](../../../tests/tos.test.ts) · [tos-allowlist.json](../../../.semgrep/tos-allowlist.json) |

## 실브라우저 렌더링 스크린샷 증거

### 1. 480×820 투명 제작 가이드 오버레이 — 조작 가능 모드
- 상단 드래그 헤더, 불투명도 슬라이더(`92%`), 클릭 통과 전환, 모든 스페이스 고정, 위치 초기화, 메인 창 전환, 숨기기 버튼과 함께 Phase 1 제작 가이드 전 기능(진단·최적 iLv·467.9 pDPS 천장·원클릭 프리셋)이 가로 오버플로 없이 동작합니다.

![480x820 투명 제작 오버레이](01-overlay-480x820-interactive.png)

### 2. 클릭 통과(Click-Through) 활성 상태 & 불투명도 75% 실시간 적용
- 클릭 통과를 켜면 점선 골드 테두리와 상단 안내 배너가 표시되어 게임 클릭이 통과 중임과 해제 방법(글로벌 단축키 또는 메인 창 `[클릭 통과 해제]` 버튼)을 명확히 알려줍니다.

![클릭 통과 배너 및 불투명도 75%](02-overlay-clickthrough-banner.png)

### 3. 메인 창 설정 모달 — Windows · macOS 오버레이 및 옵트인 글로벌 단축키 안내
- 기본값 꺼짐(옵트인) 글로벌 단축키, Windows 전체 창 모드(Borderless) 권장 및 macOS 모든 스페이스/전체 화면 위 표시 안내가 설정 화면에 통합되었습니다.

![메인 창 설정 모달 오버레이 섹션](03-settings-overlay-controls.png)

## 검증 범위와 한계 (정직한 명시)
- 헤드리스 Chromium E2E는 웹 미리보기(`?window=craft-overlay`)로 투명 루트 CSS, 불투명도 슬라이더, 클릭 통과 UI 상태, 최소 폭 380px 무오버플로, 설정 UI를 검증했습니다.
- 실제 OS 합성기 레벨의 투명도·클릭 통과(`WS_EX_TRANSPARENT | WS_EX_NOACTIVATE`, `NSWindow.setIgnoresMouseEvents:`), macOS `FullScreenAuxiliary` 스페이스 표시, 글로벌 단축키(`RegisterHotKey` / `RegisterEventHotKey`)는 Rust 컴파일·단위 테스트 및 CI Windows/macOS 패키징 빌드로 검증하며, 실게임(PoE 2) 위 체감 동작은 데스크톱 앱 실행 범위입니다.
