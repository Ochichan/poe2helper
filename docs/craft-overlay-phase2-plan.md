# 친절한 원스톱 제작 가이드 — Phase 2 설계 (Windows · macOS 투명 클릭통과 오버레이)

## 목표

1단계에서 완성한 원스톱 제작 가이드(`CraftGuidePanel compact={true}`)를 **Windows와 macOS 모두에서 게임 화면 위에 바로 띄워 쓸 수 있는 프레임리스 반투명 오버레이 창(`craft-overlay`)**으로 래핑하되, **GGG ToS 3.30.0 불변 조건을 100% 유지**합니다.

## 플랫폼별 네이티브 창 설계 (`src-tauri/src/overlay.rs`)

| 항목 | Windows (Win32 / WebView2) | macOS (AppKit / WKWebView) |
|---|---|---|
| 프레임리스 투명 창 | `WebviewWindowBuilder`: `decorations(false)`, `transparent(true)`, `always_on_top(true)`, `shadow(false)`, `skip_taskbar(true)` | 동일 (Tauri 2.13 네이티브 투명 지원) |
| 클릭 통과 & 포커스 비탈취 | `set_ignore_cursor_events(true)` (`WS_EX_TRANSPARENT \| WS_EX_LAYERED`) + `set_focusable(false)` (`WS_EX_NOACTIVATE`) | `set_ignore_cursor_events(true)` (`NSWindow.setIgnoresMouseEvents:`) + `set_focusable(false)` |
| 전체 화면 · 스페이스 대응 | PoE 2 **전체 창 모드(Borderless)** 또는 창 모드 위에 항시 표시 | `NSFloatingWindowLevel` + `NSWindowCollectionBehavior::CanJoinAllSpaces \| FullScreenAuxiliary` (`objc2-app-kit`) |
| 글로벌 단축키 (옵트인, 기본 OFF) | `tauri-plugin-global-shortcut` (Win32 `RegisterHotKey`) · IME 충돌 회피 `Ctrl+Alt+G / X` 프리셋 | `tauri-plugin-global-shortcut` (Carbon `RegisterEventHotKey`, 손쉬운 사용 권한 불필요) |
| 다중 모니터 안전 복구 | 저장 좌표가 분리된 모니터이거나 Windows 최소화 센티넬(`-32000`)이면 주 모니터 우측(`480×820`)으로 자동 복귀 | 동일 (`clamp_bounds_to_monitors`) |
| 창 간 상태 동기화 | 오버레이는 `STORAGE_KEY`를 읽기 전용으로 구독하고 `wl.craftOverlay.handoff.v1` / `wl.craftOverlay.market.v1`로 아이템·시세·시뮬레이터/AI 코치 핸드오프 | 동일 |

## GGG ToS 3.30.0 불변 조건 검증

- **글로벌 단축키 기본 꺼짐 (`globalShortcutsEnabled: false`)**: 사용자가 설정에서 직접 켤 때만 등록됩니다.
- **보조키 2개 이상 강제**: 단일 키·`Ctrl+C`/`Ctrl+V`/`Cmd+C`/`Alt+Tab` 등 게임 조작·OS 기본 키 등록을 Rust/TS 양쪽에서 차단합니다.
- **단축키 기능 엄격 제한**: 글로벌 단축키 콜백은 오직 `toggle_overlay_visibility`와 `toggle_overlay_click_through`만 호출합니다. 클립보드 읽기, 거래소 조회, 화면 캡처/OCR, 프로세스 메모리 접근, 게임 입력 전송을 절대 수행하지 않습니다.
- **권한 최소화**: `src-tauri/capabilities/default.json`에 `"craft-overlay"` 창 라벨만 추가했고 새로운 WebView 권한이나 금지 크레이트를 추가하지 않았습니다.
- **정적 가드 강화**: `tests/tos.test.ts`에서 `src-tauri/src/overlay.rs`의 금지 API 미사용과 `craft_overlay_*` 커맨드의 `src/services/nativeBridge.ts` 격리를 강제합니다.
