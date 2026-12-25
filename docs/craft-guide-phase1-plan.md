# 친절한 원스톱 제작 가이드 — Phase 1 설계 및 POE2WAY Premium 기능 패리티 계획

## 배경과 목표

게임 중 베이스 아이템이나 반제품을 얻었을 때, **외부 사이트(PoE2DB, Craft of Exile, 공식 거래소 웹, POE2WAY 웹)를 오가지 않고** 앱 안에서 바로:

1. **현재 아이템 정밀 진단** (베이스 · iLv · 품질 · 홈 · 분열 여부 · 접두/접미 빈칸 · 옵션별 티어/롤% · 잠겨 있는 상위 T1 iLv 커트라인)
2. **스펙 천장 계산** (선택한 옵션을 붙였을 때 무기 pDPS/eDPS/총 DPS/공속/치확, 방어구 방어/회피/ES/막기, 스킬 레벨·생명력·정신력·저항·이속의 최소/최대/품질 20% 천장 + 내 빌드 PoB2 장착 전후 DPS·EHP 변화)
3. **앱 내 시세 천장 · 가치 사다리** (베이스 단가 → 현재 상태 → 2유효 → 3~4유효 완성까지 공식 거래소 카카오/글로벌 실매물 가격대·단계별 가격 점프 폭·실제 매물 옵션 목록·직접 제작 vs 완제품 구매 판정)
4. **초보자 친화 단계별 제작 레시피** (현재 희귀도·빈칸·분열 상태에 맞춘 다음 한 수 · 4가지 제작 전략 기대 비용/P50/P90 비교 · 1.0 에센스/베리시움 합금/액체 감정/각인 재련 자동 매칭 · 손절/판매 기준 · 내장 용어 사전)

까지 한 화면에서 확인하고, **2단계에서 Windows·macOS 창 기반 오버레이(프레임리스·투명·클릭 통과·글로벌 단축키)로 즉시 래핑**할 수 있도록 반응형·컴팩트 구조로 구축합니다.

---

## POE2WAY Premium / PoE2Craft / PoE2DB 기능 패리티 표

| 영역 | POE2WAY / Premium / 외부 도구 기준 | Phase 1 구현 (GGG ToS 3.30.0 준수) |
|---|---|---|
| 베이스·반제품 투입 | 인게임 단축키/복사 입력 | 수동 1클릭 `[클립보드에서 붙여넣기]` + 한국어/영문 원문 붙여넣기 + 1.0 전체 베이스 검색 + 5종 체험 샘플 |
| 아이템 레벨(iLv) 프리미엄·커트라인 | 베이스 iLv별 티어 해금 확인 | `analyzeIlvlCutoffs`: 잠긴 T1 전체 목록, 해금 레벨 브레이크포인트 표, iLv 미리보기 버튼, 목표 기준 최적 Sweet-Spot iLv |
| 옵션 풀 · 확정 재료 조회 | PoE2DB 별도 창 조회 | `buildFriendlyModCatalog`: 9개 카테고리 분류, 쉬운 한글 해설("왜 좋은가"), 전체 티어표, 해당 에센스·징조·1.0 베리시움 합금·액체 감정 자동 매칭 |
| 스펙 천장 계산 | 수동 계산 또는 PoB 별도 입력 | `computeCraftSpecCeiling`: PoE 2 곱연산 품질(20%) 반영 무기 pDPS/eDPS/총 DPS/APS/치확, 방어구 방어/회피/ES/막기, 옵션별 +Δ 기여도 |
| 내 빌드(PoB2) 연동 | POE2WAY PoB 연동 | 원클릭 내장 PoB2 `itemSwapPower`(및 TS 폴백)로 최소/평균/최대 천장 장착 시 DPS·EHP Δ% 즉시 산출 |
| 시세 확인 · 가치 상승 비교 | POE2WAY Price Check / Trade 웹 | `CraftValueLadderCard`: 앱 내 공식 거래소 API 직접 조회(카카오/글로벌, 즉시 구매 필터), 단계별 가격 점프(`+Δ Ex · N배`), 실매물 옵션 열람, 제작 vs 구매 판정 |
| 단계별 제작 레시피 + 시뮬레이터 | POE2WAY 제작 가이드 + 시뮬레이터 | `buildGuidedCraftPlan`: 상태별 1~4단계 레시피, 4전략 비용 비교(P50/P90), 실시간 진행 변화 Diff, `CraftSimPanel` 무료 연습 원클릭 연동 |
| AI 코치 · CLI/MCP 도구 | POE2WAY Premium AI Agent / Connected Tools | `[AI 코치에게 질문]` 원클릭 컨텍스트 주입 + 읽기 전용 AI/MCP 도구 `analyze_craft_guide` + `wl` CLI `reforge:guide` 탭 연동 |
| 2단계 오버레이 대비 | 데스크톱 오버레이 앱 | `compact` prop + 480px 좁은 창 1열 무오버플로 레이아웃 (Phase 2에서 Tauri 투명/클릭통과/글로벌 단축키 창으로 래핑) |

---

## GGG ToS 3.30.0 불변 조건

- **화면 캡처 / OCR / 메모리 읽기 / 게임 입력 전송 없음**
- **클립보드 읽기**: 사용자가 `[클립보드에서 붙여넣기]` 버튼을 직접 클릭할 때만 기존 `readClipboard()` 1회 호출 (백그라운드 감시·타이머·포커스 리스너·글로벌 단축키 내 호출 금지)
- **거래소 API 호출**: UI 버튼 클릭 시에만 `searchAndFetchTrade2Listings` 실행 (`src/ai/**`, `src/agent/**` 접근 금지, 레이트 리밋 잔량 실시간 표시)
- **정직한 출처 표기**: 1.0 `mods_by_base` 확정 풀·요구 iLv·수치 범위·거래소 실매물은 실데이터로, 서버 미공개 가중치 기반 전략 비용은 `PoB2 레벨 감쇠 가중치 모델 (서버 실가중치 미공개 — 전략 비교용)`임을 항상 명시

---

## 2단계(Phase 2) 오버레이 래핑 로드맵 (후속 PR)

1. Tauri 보조 오버레이 창(`label: "craft-overlay"`, `decorations: false`, `transparent: true`, `always_on_top: true`) 생성 및 `CraftGuidePanel compact={true}` 마운트
2. 클릭 통과 토글(`set_ignore_cursor_events`) + 투명도/위치 저장
3. 포커스·표시 전용 글로벌 단축키(`tauri-plugin-global-shortcut`, 클립보드/거래소 호출 절대 금지)
4. Windows `WS_EX_NOACTIVATE` 및 macOS `NSPanel`(`canJoinAllSpaces | fullScreenAuxiliary`) 대응 + `.semgrep/tos-allowlist.json` 심사 갱신
