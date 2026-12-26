# 가격 비교 · 제작 가이드 오버레이 UI 리워크 검증 증거

2026년 12월 26일 · 브랜치 `feat/overlay-appraisal-rework` · 앱 1.0.14 · macOS arm64 · Chromium (Playwright)

## 핵심 변경 요약

1. **1:1 아이템 비교 엔진 (`src/engine/itemComparisonEngine.ts`)**:
   - 한국어·영문 PoE 2 아이템 원문을 파싱해 `내 아이템`과 `검색된 매물`의 핵심 수치(퀄리티·방어/회피/ES/DPS·룬 소켓·요구 레벨·아이템 레벨), 고정 속성, 접두(`P1`~`P8`)/접미(`S1`~`S6`) 옵션을 **동일 스탯 기준 가로 정렬**하고 미보유 칸은 `—`로 표시합니다.
   - `CraftDb` 1.0 데이터 기반으로 정확한 티어 배지(`P1`, `S1`, `S5` 등)와 롤%를 산출하며, 훼손(`훼손된`)·분열(`분열된`)·제작(`제작된`)·룬(`결속됨`) 속성을 깔끔한 색상·미니 태그로 구분합니다.
   - 과장이나 임의 추정 없이 실제 파싱된 티어·롤 밀도만을 근거로 **옵션 티어 분석(벨 커브 분포 + 별점 + 핵심 옵션 칩 + 상세 근거)**을 제공합니다.
2. **통합 분할 오버레이 & 메인 작업대 리워크 (`src/components/ItemAppraisalOverlay.tsx`, `src/views/CraftOverlayView.tsx`, `src/components/TradeAppraisalWorkbench.tsx`)**:
   - 차분한 다크 슬레이트 톤과 인디고 하이라이트(`내 아이템` 옵션 클릭 시 검색 필터 토글 및 좌측 인디고 강조선 반영)로 시각적 노이즈를 줄였습니다.
   - 우측 패널을 **`시세` | `제작 가이드` | `내 빌드`** 3개 탭으로 통합하고, 상단 3종 레이아웃 전환 버튼(컴팩트 1단 `480×820` · 분할 `880×680` · 1:1 비교 `1080×700`)으로 네이티브 오버레이 창 크기를 즉시 전환합니다.
   - `시세` 탭에 추정 가격 히어로(디바인/엑잘/카오스 환산), 4종 컴팩트 필터(화폐 환산·거래 방식·등록 기간·특수/타락 필터), 인디고 검색 CTA, `표로 보기` / `옵션 펼치기` 전환 및 **눈(👁) 아이콘 클릭 1:1 매물 교체 비교**를 제공합니다.
   - 메인 창 `감정 · 제작 · 시세 → 아이템 감정 · 재련` 작업대에도 동일한 비교 UI와 `[오버레이로 띄우기]` 버튼을 적용했습니다.
3. **네이티브 오버레이 창 크기 확장 (`src-tauri/src/overlay.rs`, `src/services/nativeBridge.ts`)**:
   - `DEFAULT_OVERLAY_WIDTH = 1040.0`, `DEFAULT_OVERLAY_HEIGHT = 680.0`, `MAX_OVERLAY_WIDTH = 1280.0` (최소 폭 `380.0` 유지) 및 `CraftOverlayUpdate`의 `width`/`height` 선택 필드를 추가했습니다. 신규 Tauri 커맨드나 권한 추가 없음.

## 검증 게이트 결과

| 검증 항목 | 관측 결과 | 재현 방법 / 근거 |
|---|---|---|
| 전체 Vitest 스위트 | **148개 파일 통과 · 1,452개 통과 · 0개 실패** (3파일/52개 조건부 제외) | `npm test` |
| 오버레이 · 비교 엔진 단위/SSR 테스트 | **5/5 통과** (`itemComparisonEngine` 한국어 1:1 가로 정렬·`P/S` 티어 배지·`1초마다 생명력 13.8 재생` 수치 추출·필터링 + `CraftOverlayView` 시세/제작 탭·클릭통과 SSR) | [craftOverlay.test.tsx](../../../tests/craftOverlay.test.tsx) |
| 작업대 · 제작 가이드 · 회귀 테스트 | `tradeAppraisalWorkbench.test.tsx` 4/4 · `craftGuideUi.test.tsx` 3/3 · `ultrapolishRegressions.test.tsx` 10/10 통과 | `npx vitest run ...` |
| Rust 네이티브 오버레이 & CLI | `cargo fmt --all --check` PASS · `cargo clippy --workspace --all-targets -- -D warnings` **0경고** · `wraeclast-ctl` **6/6** · `poe2helper --lib` **95 passed / 0 failed** (2 ignored) | [overlay.rs](../../../src-tauri/src/overlay.rs) |
| 헤드리스 Chromium 실브라우저 E2E | **6/6 시나리오 통과 · `console.error` 0건 · `pageerror` 0건** — `1080×700` 투명 루트(`rgba(0, 0, 0, 0)`) 1:1 비교·눈 아이콘 매물 전환·`옵션 펼치기`·`제작 가이드` 탭 활 천장(467.9 DPS)·`480×820` 클릭통과/불투명도 `0.75`·최소 폭 **`380×720` 무오버플로(`380===380`)**·메인 창 작업대 및 설정 모달 | [results.json](results.json) · [craft-overlay-smoke.mjs](../../../scripts/craft-overlay-smoke.mjs) |
| 정적 분석 · 의존성 · 번들 · 벤더 | `tsc --noEmit` 0오류 · `oxlint` **0경고 0오류**(539파일) · `depcruise` **0위반**(618모듈) · `vite build` 성공 · `vendor-pob2 --verify` 1,293파일 통과 | `npm run typecheck && npm run lint && npm run depcruise && npm run build` |
| GGG ToS 3.30.0 보안 게이트 | `tos-guard` 통과(40 커맨드 · 1 capability 파일 허용 목록 내) · `semgrep --error` **0건 탐지** · `cargo deny check bans` 통과 · `tests/tos.test.ts` **8/8 통과** | [tos.test.ts](../../../tests/tos.test.ts) |

## 실브라우저 렌더링 스크린샷 증거

### 1. 1080×700 투명 오버레이 — `내 아이템` vs `검색된 매물` 1:1 비교 (`시세` 탭)
- 상단 타이틀 바(시즌 배지 · 3종 레이아웃 전환 · 불투명도 · 클릭 통과 · 설정 · 숨기기), 좌측 `P1`/`S1` 티어 배지 정렬 비교 및 인디고 검색 필터 하이라이트, 우측 티어 분석 벨 커브 · 추정 가격 히어로 · 4종 필터 · 인디고 검색 CTA · 눈(👁) 비교 매물 표가 한 화면에 깔끔하게 구성됩니다.

![1080x700 1:1 가격 비교 오버레이](01-overlay-1080x700-compare.png)

### 2. 눈(👁) 아이콘 매물 전환 (`밤의 장막`) & `옵션 펼치기` 모드
- 표의 눈 아이콘 클릭 시 좌측 비교 매물 컬럼이 즉시 교체되며, `옵션 펼치기` 전환 시 매물별 옵션 목록과 귓속말 복사를 확인할 수 있습니다.

![매물 전환 및 옵션 펼치기](02-overlay-expanded-mods.png)

### 3. 오버레이 내 `제작 가이드` 탭 — 활 반제품 진단 · iLv 82 천장 · 1클릭 프리셋
- 좌측에 현재 아이템 툴팁을 유지한 채 우측 `제작 가이드` 탭에서 iLv 커트라인, 최적 iLv(Sweet-Spot), 최대 DPS 천장(467.9), 추천 프리셋, 가치 사다리, 단계별 레시피를 즉시 이어서 확인합니다.

![오버레이 제작 가이드 탭](03-overlay-craft-guide-tab.png)

### 4. 컴팩트 480×820 모드 · 불투명도 75% · 클릭 통과 배너 (및 380px 무오버플로 검증)
- 좁은 창 폭에서는 단일 컬럼으로 자동 전환되어 불필요한 빈 비교 행 없이 전체 옵션과 시세 카드가 자연스럽게 스크롤됩니다.

![컴팩트 모드 및 클릭 통과 배너](04-overlay-compact-clickthrough.png)

### 5. 메인 창 `아이템 감정 · 시세 확인` 작업대 (1440×960)
- 메인 창에서도 동일한 1:1 비교 UI, `[오버레이로 띄우기]` 버튼, 하단 창고 연속 감정 목록이 매끄럽게 통합되었습니다.

![메인 창 아이템 감정 작업대](05-main-appraisal-workbench.png)

## 검증 범위와 한계 (정직한 명시)
- 헤드리스 Chromium 검증은 웹 미리보기(`?window=craft-overlay` 및 `/?view=reforge&tab=appraise`)에서 실행되었으며, 웹 브라우저 CORS 제약 때문에 공식 거래소 API 대신 명시적으로 `예시 매물` 배지가 표시되는 체험 매물 데이터로 1:1 비교 테이블 및 매물 전환 UI를 검증했습니다.
- 데스크톱 앱(Windows/macOS)에서는 `[실시간 시세 검색]` 클릭 시 기존 Tauri 네이티브 브릿지(`searchAndFetchTrade2Listings`)를 통해 `poe.kakaogames.com` / `pathofexile.com` 실매물을 조회하며, OS 레벨 투명도·클릭 통과·창 리사이즈는 `overlay.rs` 컴파일 및 단위 테스트로 검증했습니다.
