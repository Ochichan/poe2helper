# 레이클라스트 수첩 (Wraeclast Ledger)

**패스 오브 엑자일 2 (1.0 레이클라스트의 정복자들)** 한국어 유저를 위한 올인원 데스크톱 · 웹 동반자 앱입니다.  
**100% 한국어 UI**와 **GGG 약관 3.30.0 완전 준수**를 원칙으로, Path of Building 2 / SolvedExile급 빌드 워크스테이션, ChatGPT · Claude 구독제 연동 **AI 빌드 코치 & A2UI v1.0 코파일럿**, 이코노미 시세, 1.0 재련 기댓값, 지휘관 파견 타이머, 1~6막 캠페인·아틀라스 효율, 250자 한글 정규식, 10인 이하 소규모 파티 공유 서버, `wl` CLI · MCP 브릿지까지 한 앱에 통합했습니다.

---

## 핵심 특징 한눈에 보기

- **PoB2 · SolvedExile급 빌드 워크스테이션**: 실제 공식 4,892노드 패시브 스킬 트리(쉐도우 1.0 포함 9개 스타팅 클래스 · 24개 이상 전직), 시간 상실 주얼 반경 증폭, 397종 액티브 스킬 · 567종 보조 젬 2~6링크 멀티 스킬 계산기, 장비 10부위 · 무기 세트 II · 305종 룬/영혼 핵/탈리스만 · 플라스크 · 1.0 6슬롯 참, **설정 탭**(저항 페널티·38종 전투 조건·퀘스트 보상·커스텀 옵션·적 능력치), **계산 탭**(생명력·방어·저항 기본/증가/배수 내역·속성별 최대 피격), **비교·실행 취소(Undo/Redo)·메모**, **빌드 보관함(Vault)·0.5/1.0 패치 모드 전환·PoB2 XML/`WLP2:` 입출력**, **거래 가중치·붙여넣기 후보 비교**, **아틀라스 패시브 트리**, **`Ctrl+K` 커맨드 팔레트** 지원
- **PoE 2 1.0 AI 빌드 코치 & A2UI v1.0 코파일럿 (`Ctrl+L` 글로벌 드로어)**:
  - **ChatGPT 구독 (Sign in with ChatGPT OAuth)** · **로컬 공식 `claude` CLI 샌드박스 구독 브릿지(Claude Pro/Max/Ultra)** · **OpenAI / Anthropic BYOK API 키**(OS 키체인 보안 저장) · **오프라인 내장 로컬 코치** 지원
  - 연결 시 `/v1/models` 실시간 모델 자동 동기화, Claude CLI 최신 자동 추적 별칭(`sonnet`/`opus`/`haiku`), GPT-6+ 추론 강도(`낮음`/`보통`/`높음`) 토글, 사용자 지정 모델 ID 직접 입력 및 실시간 웹검색 지원
  - 11개 정제 PoE 2 읽기·계산·시뮬레이션 도구를 호출해 **Before/After 실측 시뮬레이션 `BuildDiffCard`**를 렌더링하고 1클릭 적용·실행 취소를 제공 (상담 폼·`PassiveNodeCard`·`TradeSearchCard`·`RegexCopyCard`·`CheatsheetAlertCard` 포함)
- **이코노미 완전 대체**: `poe.ninja` · `poe2scout` 공개 시세 API 10분 서버 캐시 연동, 5개 카테고리 23종 시세표, 7일 추이 스파크라인, 다중 화폐 환산기, 개인 목표가 도달 알림
- **1.0 정복자 신규 시스템 완비**: 지휘관 3슬롯 파견 타이머 및 `Client.txt` 은신처 복귀 자동 알림음, 진홍빛 철/주홍빛 가죽/주사빛 황금 + 피의 약병 3종 분열 기댓값 계산기, 앙쥬 비동기 상인 보관함 거래 프리셋
- **리그 콘텐츠 치트시트 11종**: 균열, 의식, 환영, 탐험, 심연, 앗지리의 사원, 세케마의 시련, 혼돈의 시련, 최종 보스 입장 재료, 방어 기본기를 한 화면에 정리했고, `Client.txt`에서 해당 구역 입장을 읽으면 그 치트시트를 자동으로 엽니다
- **사망 분석 · 취약점 진단**: 사망 시점의 저항과 총량을 함께 기록하고, 분류한 기록에서 부족한 방어와 반복해서 겹친 지도 속성을 찾아 제외 정규식으로 저장하며 AI 코치로 즉시 원인 분석을 요청할 수 있습니다
- **인게임 공식 `.build` 한글 가이드 편집기**: 오버레이 없이 PoE 2 내장 빌드 플래너(`BuildPlanner/*.build`)에 한글 툴팁을 바로 띄우는 편집·저장 기능
- **소규모 파티(최대 10명) 비공개 서버**: Node 24 내장 SQLite 기반 초대코드 + 비밀번호 로그인, 캐릭터별 무제한 데이터셋 자동 동기화, 공략/정규식/빌드 원클릭 공유
- **AI 에이전트 동반 플레이 (`wl` CLI 155개 명령 & `wl mcp-bridge`)**: Claude Code · Cursor · Claude Desktop 같은 외부 에이전트가 터미널(`wl`) 또는 표준 stdio MCP 서버(`wl mcp-bridge`)로 실행 중인 앱의 빌드·계산기·파견·감정·정규식·AI 도구를 제어 (게임에는 입력을 보내지 않음)
- **GGG 약관 3.30.0 자동 강제 (`tos-guard`) & 데스크톱 보안 CSP**: CI `tos-guard`(Semgrep 8규칙 · `cargo-deny` · Tauri 명령/권한 allowlist)와 엄격 WebView CSP(`script-src 'self'`, `script-src-attr 'none'`), OS 키체인 토큰 격리 적용

---

## 설치 및 실행 방법

### 1. 데스크톱 앱 설치 (Windows · macOS, 권장)

**Windows**
1. 아래 링크에서 파일 하나를 내려받습니다. 두 링크는 항상 최신 정식 릴리스를 가리킵니다.
   - **포터블**: [Wraeclast-Ledger-windows-x64-portable.exe](https://github.com/Ochichan/poe2helper/releases/latest/download/Wraeclast-Ledger-windows-x64-portable.exe). 받아서 바로 실행합니다. 설치와 관리자 권한이 필요 없어 PC방에서도 쓸 수 있습니다.
   - **설치형**: [Wraeclast-Ledger-windows-x64-setup.exe](https://github.com/Ochichan/poe2helper/releases/latest/download/Wraeclast-Ledger-windows-x64-setup.exe). 현재 사용자 계정에 설치하고 시작 메뉴에 등록합니다. WebView2 런타임이 없으면 함께 설치합니다.
   - 이전 버전과 시험판은 **[Releases](../../releases)** 페이지에 있습니다.
2. 서명되지 않은 실행 파일이라 "Windows의 PC 보호" 창이 뜰 수 있습니다. **추가 정보 → 실행**을 누르면 됩니다.
3. 실행 후 우상단 **[연동]** 버튼에서 PoE 2 `Client.txt` 경로(Steam / 독립 클라이언트 / 카카오 자동 탐색 지원)와 `BuildPlanner` 폴더를 확인하면 은신처 복귀 알림과 `.build` 즉시 저장이 바로 동작합니다.

**macOS (Apple silicon)**
1. [Wraeclast-Ledger-macos-arm64.dmg](https://github.com/Ochichan/poe2helper/releases/latest/download/Wraeclast-Ledger-macos-arm64.dmg)를 내려받아 열고 `Wraeclast Ledger` 앱을 응용 프로그램 폴더로 옮깁니다. PoE 2 macOS 클라이언트처럼 Apple silicon Mac에서만 실행됩니다.
2. Apple 공증을 받지 않은 앱이라 처음 열 때 macOS가 막습니다. **시스템 설정 → 개인정보 보호 및 보안**에서 **그래도 열기**를 누르거나, 터미널에서 `xattr -dr com.apple.quarantine "/Applications/Wraeclast Ledger.app"`을 실행합니다.
3. 앱은 `~/Library/Caches`, `~/Library/Application Support`, 기본 Steam 라이브러리에서 이름에 Path of Exile 2가 들어간 폴더를 찾아 그 안의 `Client.txt`를 감시합니다. 찾지 못하면 우상단 **[연동]** 에 `Client.txt`의 전체 경로(`/Users/이름/...`)와 `BuildPlanner` 폴더를 직접 입력합니다. 앱은 입력한 경로를 저장하고 자동 탐색보다 먼저 씁니다.

### 2. AI 에이전트와 함께 쓰기 (`wl` CLI · `wl mcp-bridge`)
Claude Code · Cursor · Claude Desktop 같은 외부 AI 에이전트가 터미널 명령(`wl`) 또는 표준 MCP 프로토콜(`wl mcp-bridge`)로 실행 중인 앱을 읽고 조작합니다.

1. [wl.exe](https://github.com/Ochichan/poe2helper/releases/latest/download/wl.exe)를 받아 에이전트가 실행할 수 있는 폴더에 둡니다. macOS에서는 `curl -fL -o wl https://github.com/Ochichan/poe2helper/releases/latest/download/wl-macos-arm64 && chmod +x wl`로 받습니다.
2. 앱을 실행합니다. 우상단 **[연동]** 의 **AI 에이전트 CLI 제어**는 처음부터 켜져 있고, 같은 곳에서 끌 수 있습니다.
3. 에이전트에게 `wl commands`부터 실행하라고 알려 주면 전체 155개 명령과 인자가 JSON으로 출력됩니다.

```bash
wl state                                      # 지금 화면 요약: 지역, 지휘관, 골드, 빌드 DPS/EHP
wl state commanders                           # 한 영역만 자세히 (wl commands 에 영역 목록)
wl events                                     # 최근 이벤트와 마지막 번호(lastSeq)
wl events --since <lastSeq> --wait 30         # 그 번호 이후 이벤트를 최대 30초 기다림: 지역 이동, 사망, 파견 완료
wl commander.dispatch cmd-3 preset-t15-siege  # 대기 중인 지휘관 파견
wl item.appraise "@item.txt"                  # 게임에서 Ctrl+C 한 아이템 텍스트 감정 ("@-" 는 표준 입력)
wl build.node.power                           # 지금 찍으면 DPS/EHP가 가장 많이 오르는 노드
wl build.calcs --section maxhit               # 생명력·방어·저항 내역 및 피해 유형별 최대 피격
wl build.config.get                           # 저항 페널티·38종 전투 조건·퀘스트 보상·적 능력치 조회
wl build.precise.get                          # 내장 PoB2 엔진의 DPS·자원·저항·최대 피격·경고 (데스크톱 앱)
wl build.pob.config.set --values '{"enemyIsBoss":"Pinnacle"}'   # PoB2 계산 옵션을 변수 이름으로 지정
wl build.compare.get                          # 현재 빌드와 기준 스냅샷/보관함 빌드 차이 비교
wl ai.ask --prompt "다음 패시브 노드 DPS 효율 추천해 줘"
wl ai.models.refresh                          # 연결된 프로바이더 최신 모델 목록 동기화
wl ai.tool.list                               # MCP 노출 11종 PoE 2 읽기·계산·제안 도구 목록
wl regex.build waystone --ids "ws-pen,ws-burn" --copy
wl state deaths                               # 사망 진단(analysis), 지도 속성 id(modifiers), 사망 기록(logs)
wl death.update <death-id> --type 화염 --mods "@mods.json"
wl death.regex.save --mods "@mods.json"       # 사망과 겹친 지도 속성을 제외 정규식 퀵슬롯으로 저장
wl cheat.get sekhemas                         # 치트시트 한 장 전체: 규칙, 위험, 보상, 출처, 내 메모와 고정 항목
wl cheat.pin sekhemas <entry-id> --pinned true
wl build.profile.set es --enabled true        # 내 빌드 성향 등록: 해당 빌드에 위험한 항목을 먼저 표시
wl say "은신처에서 카옴-바엘 보상을 수령하세요" --tone jade
```

**외부 MCP 클라이언트 연결 (`wl mcp-bridge`)**  
Claude Desktop · Cursor · Claude Code 등의 MCP 설정에 아래처럼 등록하면, 실행 중인 레이클라스트 수첩의 **허용된 11종 PoE 2 읽기·계산·시뮬레이션·A2UI 도구**만 안전하게 노출됩니다(파괴적 명령은 JSON-RPC `-32601`로 차단).

```json
{
  "mcpServers": {
    "wraeclast-poe2": {
      "command": "/path/to/wl",
      "args": ["mcp-bridge"]
    }
  }
}
```

- 결과는 JSON으로 출력합니다. 종료 코드는 `0` 성공, `1` 앱이 명령을 거부, `2` 사용법 오류, `3` 앱에 연결하지 못함입니다.
- PowerShell은 `@`와 쉼표를 자체 문법으로 해석하므로 `"@item.txt"`, `"ws-pen,ws-burn"`처럼 큰따옴표로 감쌉니다. Windows PowerShell 5.1과 cmd는 JSON 값 안의 큰따옴표를 지우므로, `--patch` 같은 JSON 인자는 UTF-8 파일에 저장해 `--patch "@patch.json"`으로 넘깁니다.
- 앱은 `127.0.0.1`의 임의 포트 하나만 엽니다. 포트와 접근 토큰은 `%LOCALAPPDATA%\WraeclastLedger\agent-control.json`(macOS는 `~/Library/Application Support/WraeclastLedger/agent-control.json`)에 기록하고 앱을 닫으면 지웁니다. 이 파일은 앱을 실행한 OS 사용자만 읽을 수 있습니다. 토큰이 없는 요청과 웹 페이지에서 온 요청은 거부합니다.
- `wl` 없이 직접 호출할 수도 있습니다. `POST http://127.0.0.1:<port>/v1/call`에 헤더 `Authorization: Bearer <token>`, 본문 `{"command":"state","args":{}}`를 보냅니다.
- `wl`은 이 앱만 조작합니다. 게임에 키보드와 마우스 입력을 보내지 않고, 클립보드를 읽지 않으며, 공식 거래소 조회를 실행하지 않습니다.

### 3. 로컬 개발 / 웹 서버 직접 실행
Node.js 22 이상(자체 호스팅 SQLite 서버는 **Node.js 24+** 권장), npm, 데스크톱 빌드 시 Rust toolchain이 필요합니다.

```bash
# 1. 의존성 설치
npm ci

# 2. 타입 검사 · 단위/통합/CLI 테스트 (300+ 테스트) · Rust 테스트
npm run typecheck
npm test
(cd src-tauri && cargo test -p wraeclast-ctl && cargo test -p poe2helper --lib)

# 3. GGG ToS 3.30.0 자동 검증 게이트 (semgrep · cargo-deny 설치 시)
node scripts/tos-guard.mjs

# 4. 개발 모드 실행 (웹 브라우저 http://localhost:1420)
npm run dev

# 5. 프로덕션 빌드 후 자체 호스팅 웹 + 10인 파티 서버 실행 (http://127.0.0.1:8787)
npm run build
SQUAD_INVITE_CODE=wraeclast10 PORT=8787 node server/index.mjs
```

---

## 기능별 스크린샷 및 친절한 사용법

### 1. PoE 2 1.0 AI 빌드 코치 & A2UI v1.0 코파일럿 (`Ctrl+L` 드로어)
자신의 **ChatGPT 구독(OAuth)**, **로컬 공식 `claude` CLI 구독(Claude Pro/Max/Ultra)**, 또는 **OpenAI / Anthropic API 키**를 연결해 현재 빌드를 실시간 계산기로 검증하며 코칭받을 수 있습니다. 외부 로그인 없이도 **내장 로컬 빌드 코치**로 실측 PoB2 시뮬레이션과 A2UI 카드를 바로 체험할 수 있습니다.

![PoE 2 1.0 AI 빌드 코치 워크스페이스 및 A2UI BuildDiffCard](docs/screenshots/ai-coach.png)

![AI 프로바이더 연결 설정 모달 (ChatGPT 구독 · Claude CLI 샌드박스 · API 키)](docs/screenshots/ai-connection.png)

- **구독제 직접 연동 (별도 API 종량제 불필요):**
  - **ChatGPT 구독 (SIWC OAuth):** 공식 `auth.openai.com` PKCE OAuth로 브라우저 로그인 → 토큰은 OS 키체인(macOS Keychain / Windows Credential Manager)에만 보관되며 만료 전 자동 갱신됩니다.
  - **Claude CLI (구독 샌드박스 브릿지):** PC에 설치된 공식 `claude` CLI(`claude auth login`)를 빈 격리 디렉토리(`<app_data>/ai-sandbox`)에서 내장 파일/쉘 도구 전면 차단(`--disallowedTools`) + 1회성 Bearer HTTP MCP 서버로 실행해 Claude Pro/Max/Ultra 구독을 안전하게 활용합니다.
  - **BYOK API 키:** OpenAI / Anthropic API 키도 OS 키체인에만 저장되며 렌더러에 노출되지 않습니다.
- **최신 모델 자동 동기화 & 추론 제어:** 연결 시 `/v1/models`로 계정에서 사용 가능한 최신 모델(GPT-6 계열 `gpt-6.2-astra` / `gpt-6.2-sol` / `gpt-6-luna` 등)을 자동 동기화하며, Claude CLI는 최신 별칭(`sonnet`/`opus`/`haiku`)을 자동 추적합니다. 툴바에서 **추론 강도(`낮음`/`보통`/`높음`)**, **웹검색(`자동`/`항상`/`끄기`)**, **`+ 직접 모델 ID 입력…`**을 바로 제어할 수 있습니다.
- **검증된 1클릭 적용 & 즉시 실행 취소:** AI가 패시브·스킬·장비·설정·아틀라스 변경을 제안할 때는 메모리 클론에서 먼저 PoB2 계산기로 시뮬레이션해 **Before/After `BuildDiffCard`**로 보여 줍니다. **[적용]** 클릭 시 단일 Undo 트랜잭션으로 반영되며 언제든 1클릭으로 원복할 수 있습니다.
- **글로벌 드로어 (`Ctrl+L` / `Cmd+L`) & 문맥 연동:** 트리·장비·재련 감정·사망 분석 어느 화면에서든 `Ctrl+L`로 AI 코치를 열어 현재 보고 있는 아이템이나 사망 원인을 바로 질문할 수 있습니다.

---

### 2. 전체 패시브 트리 · 주얼 · 빌드 워크스테이션 (설정 · 계산 · 비교 · 보관함 · 아틀라스)
실제 Path of Building 2 트리 데이터를 바탕으로 **4,892개 패시브 노드**, **9개 스타팅 클래스(1.0 쉐도우 포함)**, **24개 이상 전직 트리**, **12개 연결 주얼 소켓**을 60fps HTML5 캔버스로 구현했고, SolvedExile 수준의 분석 탭을 모두 통합했습니다.

![전체 패시브 트리 및 주얼 시뮬레이터](docs/screenshots/build-tree.png)

- **트리 조작 & 최단 경로 배정**: 마우스 드래그로 이동, 휠로 커서 기준 확대/축소, 원하는 노드에 마우스를 올리면 녹색 최단 경로가 미리 표시되며 **좌클릭** 한 번으로 경로가 배정됩니다. **우클릭**하면 연결이 끊긴 하위 노드가 자동 정리됩니다.
- **주얼 소켓 & 반경 증폭**: 루비/에메랄드/사파이어, **시간 상실(Time-Lost)**, **프리즘 오브 빌리프(+3 스킬 레벨)**, **어둠에 맞서** 등을 장착하면 반경 내 배정된 소형·주요 노드 개수를 실시간 계산해 DPS/EHP에 반영합니다.
- **다음 투자 효율 TOP 노드 (Node Power) & 히트맵**: 포인트당 DPS·EHP·생명력·ES 상승량이 가장 높은 노드를 1클릭으로 탐색·배정합니다.
- **설정 탭 · 계산 탭 · 비교/기록/보관함 · 아틀라스:**
  - **설정 탭**: 막당 저항 페널티(0~6막), 퀘스트 영구 보상, 38종 전투 조건, 사용자 지정 옵션, 적 저항/피격 피해 설정
  - **계산 탭**: 생명력·ES·방어도·회피·저항의 기본/고정/증가/배수 상세 내역과 물리·원소·카오스별 최대 피격(Max Hit) 분석
  - **비교 · 기록 · 보관함**: 추천 빌드 11종 프리셋, 무제한 개인 빌드 보관함(Vault), 0.5/1.0 패치 모드 전환, 두 빌드 간 스탯 차이 비교, 전체 변경 실행 취소/다시 실행(Undo/Redo), PoB2 XML 및 `WLP2:` 코드 입출력
  - **거래 가중치 & 후보 비교**: 현재 빌드 기준 스탯별 DPS/EHP 가중치를 자동 계산해 공식 거래소 검색을 열고, 게임에서 복사한 후보 아이템을 현재 장착 장비와 즉시 수치 비교합니다.
  - **아틀라스 패시브 트리 & `Ctrl+K` 커맨드 팔레트**: 1.0 아틀라스 분기별 포인트 예산을 추적하고, `Ctrl+K`로 노드·스킬·화면·AI 명령을 키보드로 즉시 검색·이동합니다.

---

#### PoB2 정밀 계산 엔진 (데스크톱 앱)

데스크톱 앱에는 Path of Building 2의 계산 코드가 그대로 들어 있습니다. 빌드 화면의 수치는 이 엔진이 계산하며, 수치 옆에 항상 `PoB2 정밀 계산` 또는 `간이 추정`이 표시됩니다. 한 화면에 두 계산기의 숫자를 섞지 않습니다.

- **수치 요약 바**: DPS, 생명력, 에너지 보호막, 정신력, 속성별 저항, 방어도, 유효 생명력, 속성별 최대 피격을 PoB2 결과로 보여 줍니다. 수치를 누르면 계산 근거가 열립니다.
- **계산 탭의 PoB2 계산표**: PoB2 Calcs 탭의 전체 항목을 공격, 자원, 방어 세 열로 보여 줍니다. 밑줄 친 수치를 누르면 계산식과 그 수치에 영향을 준 장비·패시브 목록이 열리고, 패시브 이름을 누르면 트리에서 그 노드로 이동합니다. 스킬, 피해 종류, 계산 기준(버프 없음, 버프 적용, 전투 중, 유효 DPS)을 바꿀 수 있습니다.
- **PoB2 계산 옵션**: PoB2 설정 탭의 옵션 566개 중 지금 빌드에 영향을 주는 것만 골라 보여 주고, 전체 보기와 검색을 지원합니다.
- **PoB2 아이템 편집기**: PoB2의 베이스·접두·접미 데이터로 아이템을 만들고 티어와 수치를 조절합니다. 고유 아이템과 희귀 템플릿을 고르거나 아이템 텍스트를 붙여 넣을 수 있고, 지금 장착한 아이템과의 차이를 바로 계산합니다. 슬롯의 고유 아이템 전체를 이 빌드 기준으로 순위 매길 수 있습니다.
- **정밀 노드 파워**: 도달 가능한 모든 패시브를 하나씩 찍어 PoB2로 다시 계산한 결과를 트리 히트맵과 추천 목록에 반영합니다.
- **속성 선택 노드**: "+5 to any Attribute" 노드마다 힘·민첩·지능을 고릅니다. 미지정 노드는 한 번에 지정할 수 있습니다.
- **계산에서 빠진 옵션 표시**: PoB2가 읽지 못한 장비 옵션은 숨기지 않고 목록으로 보여 줍니다.

알아 둘 점:

- 웹 서버로 직접 실행한 화면에는 PoB2 엔진이 없습니다. 그 화면의 수치는 모두 `간이 추정`입니다.
- 엔진에 고정된 PoB2 버전에는 0.5 패시브 트리까지만 있습니다. 1.0 프리뷰 규칙은 `간이 추정`에만 반영됩니다.
- 한글 클라이언트의 아이템 옵션은 영문 문구로 바꿔 PoB2에 넘깁니다. 바꾸지 못한 줄은 "계산 제외"로 표시됩니다.
- 엔진은 첫 정밀 계산 때 켜지고 메모리를 약 300MB 씁니다.
- 포함된 코드와 라이선스는 [`src-tauri/pob2/NOTICE.md`](src-tauri/pob2/NOTICE.md)에 있습니다.

### 3. 스킬 · 쥬얼러 오브 2~6링크 확장 시뮬레이터
**397종 액티브 스킬**과 **567종 보조 젬** 데이터를 내장해 2링크부터 6링크(완벽한 쥬얼러 오브)까지 링크 확장당 화력 상승과 마나 소모량을 즉시 비교합니다.

![스킬 및 쥬얼러 링크 확장 시뮬레이터](docs/screenshots/build-skills.png)

- **멀티 스킬 & Full DPS 합산**: 메인 스킬뿐 아니라 보조 공격·토템·소환수·트리거 스킬 셋업을 여러 개 등록하고 Full DPS 포함 여부를 개별 토글할 수 있습니다.
- **링크 단계별 시뮬레이션 (2L → 6L)**: 상단 2링크~6링크 세그먼트 또는 우측 **링크별 DPS 변화** 표의 행을 클릭하면 쥬얼러 오브 단계별 예상 DPS와 단계 상승률을 즉시 비교합니다.
- **1.0 핵심 룰 토글 & 추천 보조 젬**: `[트리 치확 제외]`·`[중복 보조 허용]` 토글과 567종 보조 젬 자동 평가 TOP 추천 1클릭 장착, 정신력 오라 점유 관리를 지원합니다.

---

### 4. 장비 10부위 · 무기 세트 II · 305종 룬 · 플라스크 · 1.0 6참
주 무기부터 허리띠까지 10개 장비 부위, 무기 세트 I/II 스왑, **실제 305종 룬·영혼 핵·탈리스만**, 플라스크, 1.0 6슬롯 참(Charm)을 장착하고 스탯 변화를 즉시 확인합니다.

![장비 10부위 및 305종 룬 영혼 핵 소켓](docs/screenshots/build-gear.png)

- **부위별 슬롯 자동 필터링**: 예컨대 `폭풍 룬`을 마법봉에 장착하면 마법봉 전용 효과가, 갑옷에 장착하면 갑옷 전용 효과가 자동 적용됩니다.
- **인게임 `Ctrl+C` 아이템 장착 & 장비 세트 저장**: 게임에서 장비 위에 마우스를 올리고 `Ctrl+C`를 누른 뒤 **[Ctrl+C 아이템 장착]**을 클릭하면 옵션이 파싱되어 시뮬레이터에 반영되며, 장비 세트 프리셋을 저장해 비교할 수 있습니다.

---

### 5. 지휘관 파견 · 골드 수지 · 비동기 거래
1.0 정복자 성채의 지휘관 3슬롯 파견 타이머와 골드 수익 장부, 앙쥬 비동기 상인 보관함 거래 프리셋을 관리합니다.

![지휘관 파견 및 골드 수지](docs/screenshots/command.png)

- **3슬롯 실시간 타이머 & 완료 알림**: 각 지휘관의 파견 진행률을 실시간으로 추적하며, 데스크톱 앱에서 `Client.txt` 감시를 켜 두면 **은신처 복귀 시 완료된 파견이 있을 때 자동으로 알림음과 토스트**가 뜹니다.
- **병종 상성 치트시트 & 수익 장부**: 최근 파견의 순골드·엑잘 환산 수익과 병종 상성표를 한 탭에서 바로 확인합니다.
- **비동기 거래 탭**: 4막 앙쥬 상인 보관함(`securable`) 기반 공식 거래소/카카오 거래소 검색 프리셋과 가중치 필터를 1클릭으로 열 수 있습니다.

---

### 6. 아이템 1클릭 감정 · 1.0 정복자 재련 기댓값
인게임에서 복사(`Ctrl+C`)한 아이템을 수동 1클릭으로 감정하고, 1.0 재련 작업대의 영구 분열 성공 확률과 최적 피의 약병을 계산합니다. **[AI에게 이 아이템 질문]** 버튼으로 AI 코치에게 현재 빌드 대비 업그레이드 여부를 바로 물어볼 수도 있습니다.

![아이템 감정 및 1.0 재련 기댓값](docs/screenshots/reforge.png)

- **교체 대상 옵션 선택**: 좌측 아이템 카드에서 지우고 싶은 접두/접미 옵션을 클릭하면 해당 슬롯의 분열 후보 옵션과 성공 확률(`유효 분열 확률`, `최상급 확률`, `기대 시도 횟수`)이 즉시 재계산됩니다.
- **피의 약병 3종 비교**: 코마키(공격·치명), 엘드라(원소·주문), 리스바(생존·카오스) 약병 버튼을 눌러 가중치 집중 효과를 비교해 보고 `도박 주의` / `진행 추천` / `중단 권장` 판정을 확인하세요.
- **한-영 사전 · 도감 탭**: 한글·영문 옵션명 즉시 검색 및 3:1 재련 레시피·룬 효과 참조표를 제공합니다.

---

### 7. 이코노미 시세 · 다중 화폐 환산 · 목표가 알림
외부 사이트를 열지 않고도 주요 화폐·1.0 각인 재료·약병·에센스·영혼 핵·징조·핵심 고유 시세를 한 화면에서 확인합니다.

![이코노미 시세 및 화폐 환산기](docs/screenshots/economy.png)

- **자동 10분 캐시 시세 연동**: 자체 호스팅 서버가 `poe.ninja` 및 `poe2scout` 공개 Economy API를 10분 주기로 캐싱해 제공하며, 리그 전환(정복자 1.0 / 하드코어 / 스탠다드)과 5개 카테고리 필터를 지원합니다.
- **다중 화폐 환산기 & 개인 목표가 알림**: 신성한 오브, 엑잘티드 오브, 카오스 오브, 진홍빛 철 간 실시간 환산과 목표가 도달 알림을 지원합니다.

---

### 8. 1~6막 캠페인 · 아틀라스 맵핑 효율 · 사망 분석
액트 1~6 영구 스탯 보상 체크리스트, 아틀라스 시간당 맵핑 효율 차트, 1.0 사망 요약(Death Recap) 누적 취약 속성 분석기를 제공합니다.

![아틀라스 맵핑 효율 및 누적 사이클 차트](docs/screenshots/atlas.png)

- **맵 사냥 + 은신처 체류율(용암 지표)**: `Client.txt` 구역 입장 로그를 분석해 맵 사냥 시간과 은신처 정비 시간 비율을 누적 막대 그래프로 보여 줍니다.
- **캠페인 1~6막 탭**: 현재 입장한 구역의 필수 영구 보상(정신력·패시브·저항)을 상단 스포트라이트로 자동 안내하며, 오리아스 5~6막 신규 보스/거점 메모를 기록해 파티원과 공유할 수 있습니다.
- **사망 분석 & 취약점 진단**: 사망 로그 감지 시 저항·방어 스냅샷을 함께 기록하고, 분류된 기록이 3건 이상이면 취약 속성과 반복 지도 속성을 진단해 **[제외 정규식 저장]** 또는 **[AI 사망 원인 분석]**으로 바로 연결합니다. (클라이언트 로그에는 피해 내역이 없으므로 피해 속성은 사용자가 직접 고릅니다.)

---

### 9. 한글 · 영문 250자 정규식 퀵슬롯 빌더
경로석(지도)·상인 레벨링·아틀라스 석판 창고 필터용 정규식을 클릭만으로 조립하고 무제한 개인 퀵슬롯에 저장합니다.

![한글 영문 정규식 퀵슬롯 빌더](docs/screenshots/regex.png)

- **한글 / 영문 클라이언트 즉시 전환**: 카카오 한글 클라이언트와 글로벌 영문 클라이언트 키워드를 1클릭으로 전환합니다.
- **글자 수 자동 검증**: 50자 안전 권고 및 PoE 2 인게임 250자 상한선을 실시간 체크하며, 저장한 퀵슬롯은 개인 데이터셋에 자동 백업됩니다.

---

### 10. 10인 이하 비공개 파티 서버 · 공유 보드 · 1.0 오픈런 체크리스트
친한 지인·길드 소수정예(최대 10명)가 개인 서버 하나로 각자의 데이터를 자동 백업하고 공략·정규식·빌드를 주고받을 수 있습니다.

![10인 소규모 파티 및 공유 보드](docs/screenshots/squad.png)

- **초대코드 + 비밀번호 계정**: 우상단 **[로그인 · 저장]**에서 초대코드를 입력해 계정을 생성하면 개인별 캐릭터·리그 데이터셋을 무제한으로 만들고 전환할 수 있습니다(변경 후 1.5초 자동 저장).
- **원클릭 파티 공유 & 1.0 오픈런 탭**: 오리아스 5~6막 공략 메모, 한글 정규식, PoB2 빌드 스냅샷, 공식 `.build` 가이드를 공유 보드에 올리고 **[내 데이터셋에 담기]**로 즉시 가져올 수 있습니다.

---

### 11. 리그 콘텐츠 치트시트
리그 콘텐츠와 전직 시련, 최종 보스의 규칙을 플레이 중에 훑어볼 수 있는 길이로 정리했습니다.

![리그 콘텐츠 치트시트](docs/screenshots/cheatsheet.png)

- 치트시트 11종(1.0 정복자 리그, 균열, 의식, 환영, 탐험, 심연, 앗지리의 사원, 세케마의 시련, 혼돈의 시련, 아틀라스와 최종 보스, 사망 원인과 방어 기본기)을 제공하며 `Client.txt` 구역 입장에 맞춰 자동으로 엽니다.
- **[내 빌드]** 성향 필터, 항목 고정 핀(미니 오버레이 표시), 한·영 통합 검색, 개인 메모 및 파티 공유를 지원합니다.

---

## 1.0 정식 오픈 데이터 1줄 동기화

공식 오픈소스 [`PathOfBuildingCommunity/PathOfBuilding-PoE2`](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) 저장소에 1.0 정식 트리·스킬·룬 데이터가 올라오면 아래 명령어 한 줄로 `public/data/poe2-*.json` 전체(쉐도우 1.0 전직 좌표 포함)를 최신화할 수 있습니다.

```bash
POB2_TREE_VERSION=1_0 node scripts/sync-pob2-data.mjs
npm run build
```

---

## 소규모 파티 서버(최대 10명) 자체 호스팅 안내

별도 DB 설치 없이 **Node.js 24 내장 `node:sqlite`** 만으로 경량 운영할 수 있습니다.

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `HOST` | `127.0.0.1` | 바인딩 주소 (리버스 프록시/Tailscale Funnel 뒤 권장) |
| `PORT` | `8787` | 서버 포트 |
| `SQUAD_INVITE_CODE` | `wraeclast10` | 신규 가입 시 요구되는 파티 초대코드 (최대 10명 정원 제한) |
| `POE2_DB_PATH` | `./server/squad.db` | SQLite 데이터베이스 파일 저장 경로 |

---

## GGG 약관 3.30.0 준수 · 보안 아키텍처 · 비제휴 고지

- 본 프로그램은 **백그라운드 클립보드 감시, 화면 캡처/OCR, 게임 메모리 읽기, DLL 인젝션, 다중 입력 매크로를 일절 포함하지 않습니다.**
- **자동화된 CI `tos-guard` 게이트**가 Semgrep 8규칙, `cargo-deny`, `package-lock.json` 금지 패키지, Tauri 권한/명령 allowlist, Windows `windows` crate feature 범위, Vitest 약관 테스트로 회귀를 상시 차단합니다.
- **데스크톱 WebView 보안:** `script-src 'self'`, `script-src-attr 'none'`, `object-src 'none'`, `frame-src 'none'` 엄격 CSP를 적용하며, AI OAuth 토큰과 API 키는 OS 키체인에만 보관되어 웹뷰에 노출되지 않습니다.
- **로컬 `claude` CLI 샌드박스 격리:** 빈 `ai-sandbox` 작업 디렉토리, 내장 파일/쉘 도구 전면 차단, API 키 환경변수 제거, 요청별 1회성 `127.0.0.1:0` 256-bit Bearer 인증 HTTP MCP 서버(11개 정제 PoE 2 도구만 허용)로 실행됩니다.
- 게임 로그 감시는 PoE 2 공식 `Client.txt` 텍스트 파일 읽기 전용(tail)으로만 동작하며, 공식 거래소 요청은 사용자 수동 조작 시 GGG 호출 한도 헤더(`X-Rate-Limit-*`)를 준수합니다.
- AI 에이전트용 `wl` CLI와 `wl mcp-bridge`는 이 앱의 화면과 데이터만 조작합니다. 게임 클라이언트에 입력을 보내는 기능이 없고, 클립보드 읽기와 공식 거래소 조회는 에이전트에게 열어 두지 않았습니다.
- This product isn't affiliated with or endorsed by Grinding Gear Games in any way.
