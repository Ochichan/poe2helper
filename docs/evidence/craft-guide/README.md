# 친절한 원스톱 제작 가이드 (Phase 1) 검증 증거

2026년 12월 25일 · 브랜치 `feat/craft-guide-phase1-parity` · 앱 1.0.13 · macOS arm64 · Node 26.13.1 · Chromium (Playwright)

설계 문서 및 POE2WAY Premium 기능 패리티 표: [craft-guide-phase1-plan.md](../../craft-guide-phase1-plan.md)

## 핵심 검증 결과 요약

| 검증 항목 | 관측 결과 | 재현 방법 / 근거 |
|---|---|---|
| 전체 Vitest 스위트 | **146개 파일 통과 · 1,436개 통과 · 0개 실패** (52개 조건부 제외) | `npm test` |
| 신규 제작 가이드 엔진 & 1.0 전 베이스 코퍼스 | **12/12 통과** — 병합 1.0 DB 제작 가능 베이스 **1,000종 이상 전수 순회(충돌 0, NaN 0, 잘못된 프리셋 0)**, 무기 곱연산 품질 20% pDPS·하이브리드 물리%+명중·순수 ES 방어구 수식 손계산 일치, 한/영 붙여넣기, iLv 커트라인, 가치 사다리, 진행 Diff, `analyze_craft_guide` AI 도구, 리뷰 회귀 방지 | [craftGuide.test.ts](../../../tests/craftGuide.test.ts) |
| 신규 제작 가이드 UI & 2단계 오버레이 대비 모드 | **3/3 통과** — 일반 데스크톱 모드, `compact={true}` 오버레이 대비 모드, 웹 폴백 안내 SSR 렌더 확인 | [craftGuideUi.test.tsx](../../../tests/craftGuideUi.test.tsx) |
| 헤드리스 Chromium 실브라우저 E2E | **6/6 시나리오 통과 · `pageerror` 0건 · `console.error` 0건** — 활 iLv 78→82 해금, 순수 물리 종결 467.9 pDPS 천장, 가치 사다리, 단계별 레시피·4전략·용어 사전 강조, 한글 장화(`홀린 신발`) 실시간 Diff, 480px 오버레이 폭 무오버플로(`480 === 480`), 시뮬레이터 연동 | [results.json](results.json) · [craft-guide-smoke.mjs](../../../scripts/craft-guide-smoke.mjs) |
| 정적 분석 · 의존성 · 번들 | `tsc --noEmit` 0오류 · `oxlint` 0경고 0오류(530파일) · `depcruise` 0위반(607모듈) · `vite build` 성공 | `npm run typecheck && npm run lint && npm run depcruise && npm run build` |
| Rust 워크스페이스 & `wl` CLI MCP 동기화 | `cargo fmt --check` 통과 · `wraeclast-ctl` 6/6 · `poe2helper --lib` 90/90 · `clippy -D warnings` 0경고 · 실 바이너리 `wlBinaryLive.test.ts` 통과 | `src-tauri/cli/src/mcp.rs` · `tests/wlBinaryLive.test.ts` |
| GGG ToS 3.30.0 보안 게이트 | `tos-guard` 통과 · `semgrep --error` **0건 탐지(신규 파일 포함)** · `cargo deny check bans` 통과 · `tos.test.ts` 7/7 통과 · `vendor-pob2 --verify` 1,293파일 무결성 확인 | `scripts/tos-guard.mjs`, `.semgrep/tos.yml` |

## 실브라우저 렌더링 스크린샷 증거

### 1. 현재 아이템 정밀 진단 · iLv 커트라인 · 최대 스펙 천장 (1440×1000)

- `Dualstring Bow` 분열 고정 옵션(`T3/8`, 롤 37%), `T1` 플랫 물리(롤 24%, 신성 오브 개선 여지), `T1` 공격 속도(롤 50%) 및 iLv 82 해금 상태 확인
- 순수 물리 종결 프리셋 적용 시 하이브리드 물리%+명중 포함 **최대 총 DPS 467.9 (품질 20% 기준)** 및 옵션별 기여도(`+233.6`, `+309`, `+103.5`) 표시

![활 정밀 진단 및 스펙 천장](01-bow-diagnosis-ceiling.png)

### 2. 상태별 단계별 레시피 · 1.0 특수 재료 · 4가지 제작 전략 비교 (1440×1000)

- 현재 반제품(품질 14%, 열린 접두 1칸·접미 2칸)에 맞춘 단계별 레시피, 위험도 배지, 손절·판매 팁, 1.0 합금/진홍철/신성 오브 시세, 용어 해설 바로가기, 해석적 4전략 비교표(1.0 출처 명시) 표시

![단계별 레시피 및 4전략 비교](02-roadmap-and-glossary.png)

### 3. Phase 2 오버레이 대비 좁은 창(480×860) 레이아웃 무오버플로 검증

- 한국어 원문 붙여넣기(`홀린 신발`, iLv 82, 4옵션 인식) 상태에서 뷰포트 `480×860` 축소 시 `scrollWidth === 480 === clientWidth` 확인 (가로 스크롤·깨짐 0건)

![480px 오버레이 대비 좁은 창 검증](03-overlay-ready-480px.png)

## 검증 범위와 한계 (정직한 명시)

- 실브라우저 스모크는 외부 트래픽을 차단한 오프라인 프로덕션 번들(`dist/`) 환경에서 수행했습니다. 공식 거래소(카카오/글로벌) 가치 사다리 실매물 파싱·가격 점프 계산은 [craftGuide.test.ts](../../../tests/craftGuide.test.ts)의 모의 Trade2 API 응답으로 검증했으며, 라이브 서버 실호출은 수동 데스크톱 실행 범위입니다.
- PoE 2 1.0 서버 측 모디파이어 등장 가중치는 GGG가 비공개하므로, 4가지 제작 전략 비용 비교는 `1.0 mods_by_base 확정 풀 · PoB2 레벨 감쇠 가중치 모델 (서버 실가중치 미공개 — 전략 비교용)`임을 UI와 AI 도구 응답에 모두 명시합니다.
- Phase 2(Windows·macOS 전용 투명/클릭통과 오버레이 창 및 포커스 전용 글로벌 단축키)는 본 PR 범위 밖이며 후속 PR로 진행합니다.
