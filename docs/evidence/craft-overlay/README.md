# 가격 비교 · 제작 가이드 오버레이 풀 폴리시 (P0 + P1 + P2) 검증 증거

2026년 12월 26일 · 브랜치 `feat/overlay-ux-full-polish` · 앱 1.0.14 · macOS arm64 · Chromium (Playwright)

## 핵심 변경 요약 (P0 · P1 · P2 전체 반영)

1. **P0 — 검색 필터 정밀도 · 매물 스캔 속도 · 시장 신뢰도 · 오버레이 제작 가이드 컴팩트화**:
   - **인라인 Min/Max 편집 + 클릭형 장비/베이스/소켓/iLv 필터 + Pseudo 합산 필터 + 스마트 프리셋 (`src/engine/tradeQueryBuilder.ts`, `src/components/ItemAppraisalOverlay.tsx`)**:
     - 좌측 카드의 베이스명(`해적 외투`), 핵심 수치(`회피`/`방어도`/`에너지 보호막`/`물리 DPS`), `룬 소켓`, `아이템 레벨`을 직접 클릭해 Trade2 검색 조건에 ON/OFF합니다.
     - 활성화된 옵션 행 우측에서 **Min/Max 수치를 인라인 입력**으로 바로 조절하며, `총 원소 저항 (%)`·`총 최대 생명력`·`총 능력치` Pseudo 합산 칩 클릭 시 개별 원소 저항·능력치 옵션이 중복 필터링되지 않도록 자동 해제됩니다.
     - 5옵션 이상 희귀 아이템의 0건 검색을 방지하는 **스마트 초기 선택(핵심 상위 3개)** 및 **`핵심만` / `전체` / `해제`** 1클릭 프리셋을 제공합니다.
   - **호버 즉시 미리보기 + 클릭 고정(Pin) + 수치 델타/티어 범위 + 표 1클릭 귓속말 복사**:
     - 매물 테이블 행에 마우스를 올리면 좌측 1:1 비교 컬럼이 즉시 `미리보기`로 갱신되고, 클릭 시 핀 고정됩니다.
     - 우측 비교 행에 수치 차이 델타(`+218`, `+4%`, `-62%`)와 CraftDb 1.0 티어 범위(`[24-27]`, `[36-40]`)를 표시하며, `표로 보기` 행 끝에서 바로 1클릭 귓속말 복사가 가능합니다.
   - **가격 분포 히스토그램 · 시세조작(저가 이상치) 경고 · 60초 쿼리 캐시 · API 여유 표시**:
     - 추정 가격 카드에 5~7구간 미니 가격 분포 그래프(`Q1–Q3` 및 중앙값 하이라이트), 신뢰도 사유(`confidenceReasonsKo`), 저가 이상치 경고(`이상치` 배지)를 노출합니다.
     - `searchAndFetchTrade2Listings`에 60초 단기 인메모리 캐시(수동 새로고침 시 `bypassCache: true` 우회)와 상단 `API 여유` 배지를 추가해 불필요한 레이트리밋 소모를 방지합니다.
   - **오버레이 `제작 가이드` 4분할 서브탭 + 빈 접두/접미 칸 클릭 연동 (`src/views/CraftGuidePanel.tsx`)**:
     - 우측 탭 상단 고정 서브탭(**`진단 · 천장` / `단계별 레시피` / `옵션 도감` / `가치 사다리`**)으로 수직 스크롤 벽과 중복 진단을 해소하고, 좌측 `+ 빈 접두어/접미어` 클릭 시 `옵션 도감` 해당 사이드로 즉시 이동합니다.

2. **P1 — 워크플로우 단축키 · 최근 감정 히스토리 · 설정 영속화 · 아이템 유형 특화 뷰**:
   - **키보드 내비게이션**: `Esc`(오버레이 숨김/원문 닫기), `↑`/`↓`(매물 순회 비교), `Enter`(검색 실행), `1`/`2`/`3`(시세·제작·빌드 탭 전환).
   - **최근 감정 히스토리(최대 8건) & 설정 영속화 (`src/services/craftOverlaySync.ts`)**: `layoutMode`, `activeTab`, `craftSubTab`, `currencyMode`, `realm`을 `localStorage`에 기억하고, 동일 아이템의 제작 업데이트는 중복 없이 최신 상태로 갱신합니다.
   - **아이템 유형별 특화 카드 (`src/engine/itemComparisonEngine.ts`)**:
     - **경로석(Waystone)**: 등급·드롭·수량·희귀·무리 요약 + 치명/주의 위험 옵션(`피해 반사`, `최대 저항 감소`, `저항 관통`, `몬스터 치명타`, `위험 지대` 등) 컬러 경고 카드 (장비용 가짜 P/S 배지 제거).
     - **고유(Unique)**: 옵션별 `[min–max]` 롤 완벽도(%) 바 + 평균 롤% + 시세 추이 스파크라인.
     - **화폐 · 젬 · 룬 · 서판**: 1개 단가·스택 총액·젬 레벨/퀄리티 요약 카드.

3. **P2 — 제작 전후 1:1 Diff 비교 + 내 장착 장비 1:1 비교 & 오버레이 내 PoB2 정밀 엔진 연동**:
   - **제작 전후 1:1 Diff**: 같은 베이스 아이템을 다시 붙여넣으면 변화 감지 배너와 `제작 전후 Diff` 비교 모드가 열리며 `이전 상태` vs `방금 제작 결과`에서 `+ 신규`, `- 제거`, 수치 상승(`+163`, `+6%`)을 직관적으로 대조합니다.
   - **내 장착 장비 1:1 비교 & PoB2 정밀 엔진 (`src/views/CraftOverlayView.tsx`)**: 독립 오버레이 창에서도 `usePobPrecise`를 연결해 `내 빌드` 탭의 정밀 실측(`PoB2 정밀 실측` / `로컬 간이 추정` 배지), `좌측에서 내 장착 장비와 1:1 비교`, `선택 매물 장착 효율` 비교를 지원합니다.

## 검증 게이트 결과

| 검증 항목 | 관측 결과 | 재현 방법 / 근거 |
|---|---|---|
| 전체 Vitest 스위트 | **148개 파일 통과 · 1,454개 통과 · 0개 실패** (3파일/52개 조건부 제외) | `npm test` |
| 오버레이 · 비교 · 특화뷰 단위/SSR 테스트 | **7/7 통과** (스마트 프리셋·인라인 Min/Max·장비/베이스/소켓/Pseudo·히스토그램 이상치·경로석/고유/화폐·장착 장비·서브탭) | [craftOverlay.test.tsx](../../../tests/craftOverlay.test.tsx) |
| Rust 네이티브 오버레이 & CLI | `cargo fmt --all --check` PASS · `cargo clippy --workspace --all-targets -- -D warnings` **0경고** · `wraeclast-ctl` **6/6** · `poe2helper --lib` **96 passed / 0 failed** (2 ignored) | [overlay.rs](../../../src-tauri/src/overlay.rs) |
| 헤드리스 Chromium 실브라우저 E2E | **6/6 시나리오 통과 · `console.error` 0건 · `pageerror` 0건** — `1080×700` P0 필터/히스토그램/이상치/호버 미리보기/`↑↓` 키보드 전환 · 경로석 위험 체크 · 제작 전후 Diff(`+ 신규`) · 제작 가이드 4서브탭 · `480×820` 클릭통과 · `380×720` 무오버플로(`380===380`) · 메인 창 작업대 | [results.json](results.json) · [craft-overlay-smoke.mjs](../../../scripts/craft-overlay-smoke.mjs) |
| 정적 분석 · 의존성 · 번들 · 벤더 | `tsc --noEmit` 0오류 · `oxlint` **0경고 0오류**(539파일) · `depcruise` **0위반**(618모듈) · `vite build` 성공 · `vendor-pob2 --verify` 1,293파일 통과 | `npm run typecheck && npm run lint && npm run depcruise && npm run build` |
| GGG ToS 3.30.0 보안 게이트 | `tos-guard` 통과(40 커맨드 · 1 capability 허용 목록 내) · `semgrep --error` **0건 탐지** · `cargo deny check bans` 통과 · `tests/tos.test.ts` **8/8 통과** | [tos.test.ts](../../../tests/tos.test.ts) |

## 실브라우저 렌더링 스크린샷 증거

### 1. 1080×700 1:1 비교 — 클릭형 베이스/회피/iLv 필터 · 인라인 Min/Max · 델타 · 가격 히스토그램 · 이상치 경고 · 1클릭 귓속말
![1080x700 1:1 가격 비교 오버레이](01-overlay-1080x700-compare.png)

### 2. 경로석(Waystone) 위험 옵션 체크 카드 & 최근 감정 히스토리 스트립
![경로석 위험 옵션 체크](02-overlay-waystone-danger.png)

### 3. 제작 전후 1:1 Diff 모드 (`이전 상태` vs `방금 제작 결과` · `+163` · `+6%` · `+ 신규`)
![제작 전후 1:1 Diff 비교](03-overlay-craft-diff.png)

### 4. 오버레이 `제작 가이드` 4분할 고정 서브탭 (`진단 · 천장` / `단계별 레시피` / `옵션 도감` / `가치 사다리`)
![오버레이 제작 가이드 4분할 서브탭](04-overlay-craft-guide-subtabs.png)

### 5. 컴팩트 480×820 모드 · 빈 접미어 1클릭 목표 추가 · 합산(Pseudo) 필터 · 클릭 통과 배너 (및 380px 무오버플로)
![컴팩트 모드 및 클릭 통과 배너](05-overlay-compact-clickthrough.png)

### 6. 메인 창 `아이템 감정 · 시세 확인` 작업대 (1440×960)
![메인 창 아이템 감정 작업대](06-main-appraisal-workbench.png)

## 검증 범위와 한계 (정직한 명시)
- 헤드리스 Chromium 검증은 웹 미리보기(`?window=craft-overlay` 및 `/?view=reforge&tab=appraise`)에서 실행되었으며, 웹 브라우저 CORS 제약 때문에 공식 거래소 API 대신 명시적으로 `예시 매물` 배지가 표시되는 체험 매물 데이터로 1:1 비교·호버 미리보기·가격 히스토그램·이상치 감지·귓속말 복사 UI를 검증했습니다.
- 데스크톱 앱(Windows/macOS)에서는 `[실시간 시세 검색]` 클릭 시 기존 Tauri 네이티브 브릿지(`searchAndFetchTrade2Listings`)를 통해 60초 캐시와 함께 `poe.kakaogames.com` / `pathofexile.com` 실매물을 조회하며, `usePobPrecise`는 Tauri 내장 LuaJIT PoB2 엔진 또는 브라우저 WASM PoB2 런타임이 활성화된 환경에서 자동 연결됩니다.
