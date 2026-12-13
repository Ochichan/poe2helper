# 레이클라스트 수첩 (Wraeclast Ledger)

**패스 오브 엑자일 2 (1.0 레이클라스트의 정복자들)** 한국어 유저를 위한 올인원 데스크톱 · 웹 동반자 앱입니다.  
**100% 한국어 UI**와 **GGG 약관 3.30.0 완전 준수**를 원칙으로, Path of Building 2 정밀 계산 엔진, 한글 250자 정규식, `Client.txt` 기반 구역 자동 치트시트, AI 빌드 코치, 실시간 이코노미 시세를 한 앱에 담았습니다.

> **시작 전에 알아둘 점 (포지션 안내)**
> - **인게임 가격 오버레이(Exiled Exchange 2 / Sidekick) 대체 앱이 아닙니다.** GGG 약관 준수를 위해 백그라운드 클립보드 감시·화면 캡처·게임 입력 전송 기능을 일절 넣지 않았습니다.
> - **한글 PoB2 빌드 워크스테이션 + 한글 정규식 + 리그 치트시트 + AI 빌드 코치** 용도로 함께 쓰기 좋게 만들었습니다.
> - 모든 배포 바이너리는 개인 PC가 아닌 **GitHub Actions 공개 워크플로우**가 공개 소스코드에서 직접 빌드하며, 릴리즈마다 `SHA256SUMS.txt`와 VirusTotal 조회 링크를 함께 제공합니다.

---

## 핵심 기능 한눈에 보기

- **100% 한글 PoB2 빌드 워크스테이션**: 0.5 빌드는 내장 Path of Building 2 엔진으로 정밀 계산합니다. 1.0.0.1에서는 공격 효과 211종의 레벨별 주무기 기본 적중 계수, 주문 8종의 레벨 1~40 기본 피해·시전 시간·마나, 현재 장비의 표시 방어 소계를 확인할 수 있습니다. 공격 계수와 주문 기본값은 공개 클라이언트 1.0.0.2 자료에서도 검산했습니다. 전체 캐릭터 DPS와 이에 의존하는 추천은 검증 대기 중입니다. 다음 수치는 0.5 데이터 기준입니다. 공식 4,892노드 패시브 트리(9개 클래스 · 24개 이상 전직), 시간 상실 주얼 반경 계산, 397종 액티브 스킬 · 567종 보조 젬 2~6링크 계산기, 장비 10부위 · **수동 1클릭 10부위 빠른 등록 마법사** · 무기 세트 II · 305종 룬/영혼 핵 · 플라스크 · 6슬롯 참, **`pobb.in` URL 1클릭 가져오기 · 짧은 공유 링크(`/b/...`) · 설정/계산/비교/실행 취소(Undo/Redo)/보관함/거래 가중치/아틀라스 요약 트래커/`Ctrl+K` 빠른 검색**을 지원합니다.
- **한글 · 영문 250자 정규식 퀵슬롯 빌더**: 경로석(지도)·상인 레벨링·아틀라스 석판 창고 필터 정규식을 클릭만으로 조립하고 개인 퀵슬롯에 저장합니다. 카카오 한글 / 글로벌 영문 키워드를 1클릭으로 전환합니다.
- **리그 콘텐츠 치트시트 11종 (구역 입장 자동 열기)**: 균열, 의식, 환영, 탐험, 심연, 앗지리의 사원, 세케마의 시련, 혼돈의 시련, 최종 보스 입장 재료, 방어 기본기를 한 화면에 정리했습니다. `Client.txt` 읽기 전용 감시를 켜 두면 해당 구역 입장 시 치트시트가 자동으로 열립니다.
- **AI 빌드 코치 (`Ctrl+L` 드로어)**: 본인의 **ChatGPT 구독(OAuth)**, **로컬 공식 `claude` CLI 구독(Claude Pro/Max/Ultra)**, **OpenAI / Anthropic API 키**, 또는 로그인 없는 **내장 오프라인 코치**로 빌드 업그레이드를 상담할 수 있습니다. 제안 기록은 하나씩 삭제할 수 있습니다. 0.5 빌드에서 AI가 제안한 변경은 PoB2 계산기로 **Before/After 실측 시뮬레이션** 후 1클릭 적용·실행 취소를 제공합니다. (토큰/키는 내 PC의 OS 키체인에만 저장되며 외부 중계 서버로 전송되지 않습니다.)
- **저장 매물로 빌드 비교** — 빌드 → 거래 · 매물에서 유니크·레어 아이템 원문과 호가를 저장하세요. 여러 건은 각 원문 앞에 `@12 Ex`처럼 가격을 붙여 일괄 입력할 수 있습니다. 리그별 비교함에서 예산·DPS/EHP 목표·최소 원소 저항을 정하면 현재 장비 유지까지 포함해 조합을 평가합니다. 상담 결과에서 총 호가, 기록 시각, 탐색 범위와 PoB2 정밀 검증 건수를 확인하고 추천안을 적용하거나 되돌릴 수 있습니다.
- **데스크톱 단독 실시간 이코노미 시세**: 별도 서버 없이 데스크톱 앱 단독 실행만으로 `poe.ninja` · `poe2scout` 공개 시세 API를 10분 캐시로 조회하며, 다중 화폐 환산기와 목표가 알림을 제공합니다. (API 미응답 시 오프라인 참고 스냅샷으로 명확히 표기)
- **캠페인 1~6막 · 맵핑 효율 · 사망 분석**: 액트 1~6 영구 보상 체크리스트, `Client.txt` 기반 맵 사냥/은신처 체류율 측정, 사망 시점 방어 스냅샷 기록 및 취약 지도 속성 제외 정규식 생성을 지원합니다.
- **수동 1클릭 아이템 감정 · 1.0 재련 후보 & 지휘관 타이머**: 게임에서 `Ctrl+C`한 아이템을 수동 버튼 클릭으로 감정·장착하고, 1.0.0.3.3에서 확인된 재련 후보와 수동 지휘관 파견 타이머(은신처 복귀 시 완료 알림음)를 제공합니다. 공개되지 않은 재련 확률은 계산하지 않습니다.
- **인게임 공식 `.build` 한글 가이드 양방향 편집기**: 오버레이 없이 PoE 2 내장 빌드 플래너(`BuildPlanner/*.build`) 폴더의 파일을 직접 열어 편집하고 바로 저장합니다.
- **로컬 캐릭터 가져오기** — 빌드 → 보관함 → GGG 캐릭터 JSON 파일에서 이미 내보낸 공식 캐릭터 상세 응답을 선택하면 PoB2 계산기로 변환해 별도 빌드에 보관합니다. 처리 결과에서 옮기지 못한 항목을 확인할 수 있습니다.

---

## 설치 및 실행 방법

### Windows (권장)
1. 아래 링크에서 파일 하나를 내려받습니다(항상 최신 정식 릴리즈).
   - **포터블**: [Wraeclast-Ledger-windows-x64-portable.exe](https://github.com/Ochichan/poe2helper/releases/latest/download/Wraeclast-Ledger-windows-x64-portable.exe) — 설치·관리자 권한 없이 바로 실행 (PC방 사용 가능)
   - **설치형**: [Wraeclast-Ledger-windows-x64-setup.exe](https://github.com/Ochichan/poe2helper/releases/latest/download/Wraeclast-Ledger-windows-x64-setup.exe) — 현재 사용자 계정에 설치 및 WebView2 런타임 자동 점검
   - 이전 버전과 `SHA256SUMS.txt` · VirusTotal 검증 링크는 **[Releases](../../releases)** 페이지에 있습니다.
2. Windows 코드 서명(SignPath Foundation 오픈소스 서명) 적용 전 릴리즈에서는 **"Windows의 PC 보호"** 창이 뜰 수 있습니다. **추가 정보 → 실행**을 누르면 됩니다. ([`CODE_SIGNING_POLICY.md`](CODE_SIGNING_POLICY.md) 참고)
3. 실행 후 우상단 **[연동]** 버튼에서 PoE 2 `Client.txt` 경로(Steam / 독립 클라이언트 / 카카오 자동 탐색)와 `BuildPlanner` 폴더를 확인하고 **[로그 감시 시작]**을 누르면 구역 자동 치트시트와 은신처 복귀 알림이 동작합니다.

### macOS (Apple silicon)
1. [Wraeclast-Ledger-macos-arm64.dmg](https://github.com/Ochichan/poe2helper/releases/latest/download/Wraeclast-Ledger-macos-arm64.dmg)를 내려받아 `Wraeclast Ledger` 앱을 응용 프로그램 폴더로 옮깁니다.
2. Apple 공증이 적용되지 않은 빌드의 경우 **시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기** 또는 터미널에서 `xattr -dr com.apple.quarantine "/Applications/Wraeclast Ledger.app"`을 실행합니다.
3. 앱은 기본 Steam/PoE 2 경로에서 `Client.txt`를 자동 탐색하며, 찾지 못하면 우상단 **[연동]**에서 직접 경로를 입력할 수 있습니다.

> **체험 데이터 안내**: 앱은 처음 실행 시 깨끗한 빈 상태(빌드 워크스테이션 화면)로 시작합니다. 기능을 미리 둘러보고 싶으면 우상단 **[체험] → 예시 데이터로 화면 채워보기**를 누르세요.

---

## 기능별 스크린샷 및 사용법

### 1. 전체 패시브 트리 · 주얼 · 빌드 워크스테이션
실제 Path of Building 2 트리 데이터 기반 **4,892개 패시브 노드**, **9개 스타팅 클래스**, **24개 이상 전직 트리**, **12개 주얼 소켓**을 60fps 캔버스로 구현했고, 설정·계산·비교·보관함·아틀라스 탭을 통합했습니다.

![전체 패시브 트리 및 주얼 시뮬레이터](docs/screenshots/build-tree.png)

- **트리 조작 & 최단 경로 배정**: 드래그 이동, 휠 확대/축소, 노드 호버 시 최단 경로 미리보기, **좌클릭** 1클릭 배정, **우클릭** 연결 끊긴 하위 노드 자동 정리.
- **다음 투자 효율 TOP 노드 (Node Power) & 히트맵**: 포인트당 DPS·EHP 상승량이 가장 높은 노드를 추천합니다.
- **PoB2 정밀 계산 엔진 (데스크톱 앱)**: 수치 옆에 `PoB2 정밀 계산` 또는 `간이 추정`을 항상 구분 표시하며, 계산 탭의 밑줄 수치를 클릭하면 계산식과 기여 장비/패시브 내역이 열립니다. PoB2가 읽지 못한 한글 옵션 줄은 숨기지 않고 **"계산 제외"** 목록으로 보여주며, 제보용 복사 버튼도 제공합니다.

**알아 둘 점**
- 웹 브라우저 단독 실행 화면에는 PoB2 엔진이 없으므로 모든 수치가 `간이 추정`입니다.
- **1.0 트리 열람**에서 공식 노드, 전직 시작점, 감정 주입 레시피를 확인하고 선택형 패시브의 효과를 기기에 저장할 수 있습니다. 보관함의 **1.0 부분 검증** 모드는 패치별 트리와 주얼을 따로 저장합니다. 공식 캐릭터 JSON을 가져오면 로컬 1.0 자료에서 장비·스킬·패시브를 읽고, 매핑하지 못한 항목을 표시합니다. 전체 DPS 정밀 계산은 0.5 모드에서 지원합니다.
- 엔진은 첫 정밀 계산 시 켜지고 메모리를 약 300MB 사용합니다. 라이선스 고지는 [`src-tauri/pob2/NOTICE.md`](src-tauri/pob2/NOTICE.md)에 있습니다.

---

### 2. AI 빌드 코치 & A2UI 코파일럿 (`Ctrl+L` 드로어)
자신의 **ChatGPT 구독(OAuth)**, **로컬 공식 `claude` CLI 구독**, 또는 **OpenAI / Anthropic API 키**를 연결해 현재 빌드를 실시간 계산기로 검증하며 코칭받을 수 있습니다. 외부 로그인 없이도 **내장 오프라인 코치**를 바로 쓸 수 있습니다.

**처음 시작한다면** AI 빌드 코치에서 목표를 고르고 **스타터 자동 비교**를 누르세요. 로그인 없이 1.0 스타터 11종을 각각 세 가지 순서로 연결해 봅니다. 퀘스트 24점 획득을 가정하고 연결과 포인트 상한을 확인합니다. 목표 누락이 없는 후보를 우선하고 선택한 목표의 가이드 평점과 필요한 포인트를 비교합니다. 1.0 전체 공격력과 생존력은 아직 검증 범위 밖입니다.

- **레벨별로 따라 하기**에서 초반 스킬과 장비를 확인하세요. 새 슬롯에서 예시를 열면 기존 빌드는 보관함에 남고 진행 순서는 새 빌드의 **기록 · 메모**에 저장됩니다.
- **내 빌드 자동 비교**는 전체 계산이 가능한 0.5에서 현재 장비를 유지하고 다음 일반 패시브 최대 5점의 공격·생존 후보를 간편 계산기로 비교합니다. 남은 포인트가 등록되어 있으면 그 범위 안에서 찾습니다. 제안은 직접 적용하거나 실행 취소할 수 있습니다.

![PoE 2 1.0 AI 빌드 코치 워크스페이스 및 A2UI BuildDiffCard](docs/screenshots/ai-coach.png)

![AI 프로바이더 연결 설정 모달 (ChatGPT 구독 · Claude CLI 샌드박스 · API 키)](docs/screenshots/ai-connection.png)

- **검증된 1클릭 적용 & 즉시 실행 취소**: AI가 패시브·스킬·장비·설정 변경을 제안할 때 먼저 계산기로 시뮬레이션해 **Before/After 비교 카드**를 보여 주며, **[적용]** 후 언제든 1클릭 Undo가 가능합니다.
- **최신 모델 자동 동기화 & 추론 제어**: 연결 시 `/v1/models`로 계정에서 사용 가능한 최신 모델 목록을 자동 동기화하며, 추론 강도(`낮음`/`보통`/`높음`), 웹검색(`자동`/`항상`/`끄기`), 직접 모델 ID 입력을 지원합니다.
- **보안**: 로그인 토큰과 API 키는 내 PC의 OS 키체인(Windows Credential Manager / macOS Keychain)에만 저장되며 개발자나 제3자 중계 서버로 전송되지 않습니다.

---

### 3. 스킬 링크 · 장비 10부위 · 305종 룬 · `.build` 한글 가이드
**397종 액티브 스킬**과 **567종 보조 젬**으로 2링크~6링크 확장별 DPS/마나 변화를 비교하고, 10부위 장비 · 무기 세트 II · 305종 룬/영혼 핵 · 플라스크 · 6슬롯 참을 장착할 수 있습니다. 게임에서 `Ctrl+C`한 장비 텍스트도 수동 1클릭으로 장착·비교할 수 있습니다.

1.0 가이드에서 주 젬 569종의 추천 보조젬을 볼 수 있습니다. 추천은 이미 연결한 젬을 제외하며, 가이드 체크리스트와 내보내는 파일에는 저자가 지정한 연결만 담습니다.

공식 `.build` 편집기에서 듀얼리스트의 나이트·마스터 앳 암즈를 선택하고 전직 패시브와 GGG가 공개한 1.0 젬 ID를 저장할 수 있습니다.

![스킬 및 쥬얼러 링크 확장 시뮬레이터](docs/screenshots/build-skills.png)

![장비 10부위 및 305종 룬 영혼 핵 소켓](docs/screenshots/build-gear.png)

---

### 4. 한글 · 영문 250자 정규식 퀵슬롯 빌더
경로석(지도)·상인 레벨링·아틀라스 석판 창고 필터용 정규식을 클릭만으로 조립하고 개인 퀵슬롯에 저장합니다. 카카오 한글 / 영문 클라이언트 키워드 전환과 인게임 250자 글자 수 제한 검증을 지원합니다.

1.0 아이템 필터 변경 목록에서 신규 베이스, 바뀐 이름, 삭제된 항목과 방패 분류를 검색할 수 있습니다.

![한글 영문 정규식 퀵슬롯 빌더](docs/screenshots/regex.png)

---

### 5. 리그 콘텐츠 치트시트 11종 · 캠페인 · 맵핑 · 사망 분석
리그 콘텐츠 11종 치트시트(`Client.txt` 구역 입장 시 자동 열림), 1~6막 영구 보상 체크리스트, 맵 사냥/은신처 체류율 차트, 사망 시점 저항 스냅샷 및 반복 사망 지도 속성 제외 정규식 생성을 지원합니다.

![리그 콘텐츠 치트시트](docs/screenshots/cheatsheet.png)

![아틀라스 맵핑 효율 및 누적 사이클 차트](docs/screenshots/atlas.png)

---

### 6. 아이템 감정 · 1.0 재련 후보 · 실시간 이코노미 시세 · 지휘관 타이머
- **이코노미 시세**: 데스크톱 앱에서 `poe.ninja` · `poe2scout` 공개 시세를 10분 캐시로 직접 조회하며, 다중 화폐 환산기와 목표가 알림을 제공합니다(외부 API 미응답 시 오프라인 참고 스냅샷으로 표기).
- **GGG 시간별 거래 이력** — 시세 탭에서 리그와 완료된 UTC 시간대를 선택하고 한글이나 영문으로 품목을 검색하세요. 엑잘 기준 직접 거래량과 교환비 범위를 보여 줍니다. 제작 원가에는 검색어와 관계없이 같은 리그·시간에 거래된 `제작 원가` 표시 화폐만 적용합니다.
- **통합 DB**에서 암살자 코인 옵션 319개와 엔드게임 구역 217곳을 검색할 수 있습니다. 구역은 영문명·보스 이름 또는 한글 목표로 찾을 수 있습니다. [자료 출처와 검증 방법](docs/evidence/1.0-readiness/launch-supplements.md)
- **1.0 재련 후보**는 1.0.0.3.3의 혈흔 전용 접미 70개와 피 약병 4종의 세력 태그를 사용합니다. 방패와 집중구에는 갑옷 전용 접미 3개를 제외합니다. 실제 등장 확률은 미확인으로 표시합니다.
- **지휘관 파견 타이머**: 수동 시작 3슬롯 타이머와 수익 장부, `Client.txt` 은신처 복귀 시 완료 알림음을 제공합니다.

![이코노미 시세 및 화폐 환산기](docs/screenshots/economy.png)

![아이템 감정 및 1.0 재련 후보](docs/screenshots/reforge.png)

![지휘관 파견 및 골드 수지](docs/screenshots/command.png)

---

## GGG 약관 3.30.0 준수 · 보안 원칙 · 비제휴 고지

- 본 프로그램은 **백그라운드 클립보드 감시, 화면 캡처/OCR, 게임 메모리 읽기, DLL 인젝션, 다중 입력 매크로를 일절 포함하지 않습니다.**
- 게임 로그 감시는 PoE 2 공식 `Client.txt` 텍스트 파일 **읽기 전용(tail)** 으로만 동작합니다.
- 클립보드 읽기는 사용자가 감정/붙여넣기 버튼을 직접 클릭한 순간 1회만 수행합니다.
- 외부 AI 에이전트 로컬 제어 포트(`wl` CLI)는 **기본값 OFF(옵트인)** 이며, 사용자가 **[연동]**에서 직접 켜지 않는 한 로컬 포트를 열지 않습니다.
- This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

---

<details>
<summary><strong>개발자 · 파워유저 안내 (wl CLI · MCP 브릿지 · 자체 호스팅 파티/단축링크 서버 · 로컬 빌드 · ToS 자동 검증)</strong></summary>

### 1. AI 에이전트 동반 플레이 (`wl` CLI · `wl mcp-bridge`, 옵트인)
Claude Code · Cursor · Claude Desktop 같은 외부 AI 에이전트가 터미널 명령(`wl`) 또는 표준 MCP 프로토콜(`wl mcp-bridge`)로 실행 중인 앱의 빌드·계산기·정규식·치트시트·AI 도구를 조작할 수 있습니다(게임에는 입력을 보내지 않음).

1. [wl.exe](https://github.com/Ochichan/poe2helper/releases/latest/download/wl.exe) (macOS: `wl-macos-arm64`)를 내려받습니다.
2. 앱 우상단 **[연동]**에서 **AI 에이전트 CLI 제어 (wl · 개발자용)** 체크박스를 켭니다(기본값은 꺼짐).
3. `wl commands`로 전체 162개 명령과 인자를 JSON으로 조회합니다.

```bash
wl state                                      # 지금 화면 요약: 지역, 지휘관, 골드, 빌드 DPS/EHP
wl build.node.power                           # 지금 찍으면 DPS/EHP가 가장 많이 오르는 노드
wl build.calcs --section maxhit               # 생명력·방어·저항 내역 및 피해 유형별 최대 피격
wl build.precise.get                          # 내장 PoB2 엔진의 DPS·자원·저항·최대 피격·경고
wl ai.ask --prompt "다음 패시브 노드 DPS 효율 추천해 줘"
wl regex.build waystone --ids "ws-pen,ws-burn" --copy
wl cheat.get sekhemas                         # 치트시트 한 장 전체 조회
```

[앱에서 내보낸 레인저 데드아이 1.0 .build 샘플](docs/build-guides-1.0/ranger-deadeye-lightning-arrow-sample.build)에는 번개 화살, 관통 I, 레벨 1~40 구간과 활·갑옷 지침이 들어 있습니다. 데스크톱 내보내기는 운영체제의 다운로드 폴더를 사용하며 같은 이름의 기존 파일이 있으면 번호를 붙입니다. 웹에서는 브라우저가 다운로드 위치를 정합니다.

**MCP 클라이언트 등록 (`wl mcp-bridge`)** — 기본 연결은 조회·계산·제안용입니다. 외부 AI가 스킬, 장비, 전투 설정을 직접 편집하고 공식 가이드를 다운로드 폴더에 저장하려면 아래 `args`를 `["mcp-bridge", "--edit-build"]`로 지정하세요. 앱 내장 AI에서는 “현재 스킬의 젬 레벨을 20으로 바꿔 줘” 또는 “레인저 데드아이 1~6막과 최종본 예시를 .build 파일로 내보내 줘”처럼 요청할 수 있습니다.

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

- 앱은 `127.0.0.1` 임의 포트 하나만 열며, 포트와 Bearer 토큰은 OS 사용자 전용 디렉토리(`%LOCALAPPDATA%\WraeclastLedger\agent-control.json` / `~/Library/Application Support/WraeclastLedger/agent-control.json`)에 기록되고 앱 종료 시 삭제됩니다.
- `wl`은 클립보드 읽기와 공식 거래소 조회를 노출하지 않습니다.

### 2. 파티 방 · 공개 단축 링크(`/b/<id>`) 자체 호스팅 서버
별도 DB 설치 없이 **Node.js 24 내장 `node:sqlite`** 만으로 운영할 수 있습니다. 단독 로컬 사용에는 서버가 필요 없습니다.
- **정원 제한 해제 & 멀티 파티 방**: 기존 10명 하드코딩 제한을 제거해 `MAX_USERS`(기본값 `0` = 무제한)와 방별 정원(`MAX_SQUAD_MEMBERS`, 기본값 `50`)으로 운영할 수 있으며, 유저가 독립된 파티 방을 만들고 초대코드로 합류할 수 있습니다.
- **비로그인 공개 단축 공유 링크 (`/b/<id>`)**: 빌드 코드와 한글 정규식을 짧은 URL로 공유해 브라우저에서 설치 없이 바로 열람하고, 데스크톱 앱에서 URL 붙여넣기로 바로 불러올 수 있습니다.
- **웹용 `pobb.in` 프록시 & 레이트 리밋**: 웹 모드에서도 `pobb.in` URL을 직접 가져올 수 있으며 인증·공유·프록시 엔드포인트에 IP당 레이트 리밋이 기본 적용됩니다.

![파티 방 및 공유 보드](docs/screenshots/squad.png)

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `HOST` | `127.0.0.1` | 바인딩 주소 (리버스 프록시 뒤 권장) |
| `PORT` | `8787` | 서버 포트 |
| `SQUAD_INVITE_CODE` | `wraeclast10` | 기본 파티 로비 초대코드 (`""` 설정 시 초대코드 없는 공개 가입 모드) |
| `MAX_USERS` | `0` | 전체 서버 최대 사용자 수 (`0` = 무제한) |
| `MAX_SQUAD_MEMBERS` | `50` | 파티 방당 최대 인원 (`0` = 무제한) |
| `MIN_PASSWORD_LENGTH` | `4` | 최소 비밀번호 길이 (공개 서버는 `8` 권장) |
| `TRUST_PROXY` | `false` | 리버스 프록시 뒤에서 `X-Forwarded-For` 클라이언트 IP 신뢰 여부 (`true`/`1`일 때만 사용) |
| `POE2_DB_PATH` | `./server/squad.db` | SQLite 데이터베이스 파일 저장 경로 |

### 3. 로컬 개발 · 검증 게이트 · 1.0 PoB2 데이터 동기화
Node.js 22+(자체 호스팅 서버는 Node.js 24+), npm, 데스크톱 빌드 시 Rust toolchain이 필요합니다.
이번 검산의 수치와 재현 명령은 [로컬 덤프 검증 기록](docs/evidence/1.0-readiness/local-dump-qa.md)에서 확인할 수 있습니다. 1.0 동기화 절차와 실환경 QA 체크리스트는 [`docs/RELEASE_1_0_AND_QA.md`](docs/RELEASE_1_0_AND_QA.md)에 정리되어 있습니다.

```bash
npm ci
npm run typecheck
npm test
npm run build
(cd src-tauri && cargo test -p wraeclast-ctl && cargo test -p poe2helper --lib)
node scripts/tos-guard.mjs
node scripts/vendor-pob2.mjs --verify
node scripts/check-pob2-sync-ready.mjs

# 개발 모드 (http://localhost:1420)
npm run dev

# 자체 호스팅 웹 + 파티/단축링크 서버 (http://127.0.0.1:8787)
SQUAD_INVITE_CODE= PORT=8787 node server/index.mjs

# 공식 한·영 옵션 사전 갱신 후 고정된 PoB2 번들에서 제작 DB 재생성
npm run sync:kakao-trade -- --stats
python3 scripts/sync-guide-gem-names.py
python3 scripts/sync-craft-item-names.py
node scripts/sync-craft-base-levels.mjs
node scripts/sync-verified-tree-data.mjs --verify
node scripts/sync-external-indices.mjs
node scripts/sync-external-indices.mjs --verify
node scripts/extract-pob2-craft-db.mjs
node scripts/extract-pob2-craft-db.mjs --verify

# 1.0 정식 PoB2 트리·스킬·룬·제작 데이터 동기화
POB2_TREE_VERSION=1_0 node scripts/sync-pob2-data.mjs && npm run build
```

- **라이선스 & 코드 서명 정책**: MIT [`LICENSE`](LICENSE), [`CODE_SIGNING_POLICY.md`](CODE_SIGNING_POLICY.md), 서드파티 고지 [`src-tauri/pob2/NOTICE.md`](src-tauri/pob2/NOTICE.md).
- **보안 아키텍처**: CI `tos-guard`(Semgrep 9규칙 · `cargo-deny` · Tauri 명령/권한 allowlist), 엄격 WebView CSP(`script-src 'self'`, `script-src-attr 'none'`), 로컬 `claude` CLI 빈 `ai-sandbox` 격리 + 내장 파일/쉘 도구 전면 차단 + 요청별 1회성 256-bit Bearer MCP 서버.

</details>
