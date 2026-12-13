# 레이클라스트 수첩 · Wraeclast Ledger

**패스 오브 엑자일 2 한국어 빌드 도우미**입니다. 처음에는 AI 코치와 함께 직업과 스킬을 고르고, 플레이 중에는 다음 패시브에 포인트를 쓰거나 장비를 바꾸기 전에 효과를 비교할 수 있습니다. 내장 코치는 로그인이나 API 키 없이 작동합니다.

[최신 정식 버전 다운로드](https://github.com/Ochichan/poe2helper/releases/latest) · [예제 빌드 가이드](docs/build-guides-1.0/) · [자동 비교 검증 기록](docs/evidence/coach-simulation/README.md)

## 설치하기

| 환경 | 다운로드 | 실행 방법 |
| --- | --- | --- |
| Windows x64 · 설치형 | [설치 프로그램](https://github.com/Ochichan/poe2helper/releases/latest/download/Wraeclast-Ledger-windows-x64-setup.exe) | 현재 사용자 계정에 설치한 뒤 시작 메뉴에서 엽니다. |
| Windows x64 · 포터블 | [실행 파일](https://github.com/Ochichan/poe2helper/releases/latest/download/Wraeclast-Ledger-windows-x64-portable.exe) | 설치 없이 내려받은 파일을 바로 실행합니다. |
| macOS · Apple Silicon | [디스크 이미지](https://github.com/Ochichan/poe2helper/releases/latest/download/Wraeclast-Ledger-macos-arm64.dmg) | DMG를 열고 **Wraeclast Ledger**를 응용 프로그램 폴더로 옮깁니다. |

위 링크는 가장 최근에 **게시된** 정식 버전을 가리킵니다. 아래 자동 비교 기능은 **앱 v1.0.2부터** 사용할 수 있습니다. [릴리스 목록](https://github.com/Ochichan/poe2helper/releases)에서 버전, 파일별 SHA-256, 서명과 공증 여부를 확인하세요.

## 처음이라면 목표 하나만 고르세요

1. 왼쪽 **AI 빌드 코치**에서 **쉽게 시작하기**, **덜 죽기**, **보스 잡기**, **빠른 사냥** 중 하나를 고르고 **스타터 자동 비교**를 누릅니다.
2. 첫 추천과 다른 후보를 눌러 주력 스킬, 조작 방법, 주의할 점을 비교합니다. 이미 직업을 골랐다면 **모든 직업**에서 원하는 직업만 볼 수 있습니다.
3. **레벨별로 따라 하기**를 펼칩니다. 새 캐릭터라면 **1~30레벨**부터 어떤 스킬을 쓰고 어떤 장비를 찾을지 확인하세요.
4. 마음에 들면 **새 슬롯에서 90레벨 예시 열기**를 누릅니다. 빌드에 따라 예시 레벨이 다릅니다. 기존 빌드는 보관함에 남습니다. 진행 순서는 **빌드 · 트리 · 계산 → 기록 · 메모**에서 다시 볼 수 있습니다.

![빠른 사냥을 고른 뒤 아마존의 패시브 경로 비용과 1~30레벨 진행 방법을 비교하는 화면](docs/evidence/coach-simulation/paths.png)

**왜 이 경로를 추천하나요?** 예를 들어 아마존은 같은 목표를 가까운 순서로 연결하면 일반 패시브 102점, 가이드 순서로는 100점, 역순으로는 106점이 듭니다. 코치는 스타터 11종마다 세 순서를 시도합니다. 이 예시에서는 목표를 빠뜨리지 않으면서 가장 적은 100점을 쓰는 경로를 고릅니다.

빌드 간 순위에는 목표별 가이드 평점을 사용합니다. 포인트 한도는 예시 레벨에서 퀘스트 보상 24점을 모두 받았다고 가정합니다. **일부 누락** 표시가 있으면 해당 빌드에서 연결하지 못한 목표를 먼저 확인하세요.

## 캐릭터나 빌드 가이드 불러오기

**빌드 · 트리 · 계산**을 열고 가지고 있는 자료에 맞는 탭을 선택하세요.

| 가지고 있는 자료 | 여는 방법 |
| --- | --- |
| GGG 캐릭터 상세 JSON | **보관함 → GGG 캐릭터 JSON 파일**을 눌러 선택합니다. 새 슬롯에 저장된 장비·스킬·패시브와 **가져오기 제한 사항**을 확인합니다. |
| `pobb.in` 주소, PoB2 코드·XML, WLP2 코드, 수첩 공유 링크 | **보관함 → 통합 빌드 코드 입력**에 붙여넣고 **자동 인식 불러오기**를 누릅니다. |
| 게임용 `.build` 가이드 | **.build 가이드 → PC 파일 열기**에서 엽니다. [레인저 번개 화살 예제](docs/build-guides-1.0/ranger-deadeye-lightning-arrow-sample.build)로 연습할 수 있습니다. |

## 1.0과 0.5의 계산 범위

앱 버전과 **게임 데이터 버전**은 별개입니다. **보관함 → 패치 데이터 모드**에서 현재 빌드가 사용하는 데이터를 확인하세요.

| 게임 데이터 | 코치에서 할 수 있는 일 | 수치의 범위 |
| --- | --- | --- |
| **1.0 부분 검증** | **내 직업 스타터**로 같은 직업의 예시를 찾고 경로와 포인트 비용을 비교합니다. | 지원하는 공격·주문의 기본 수치와 장비에 표시된 방어 소계를 확인합니다. 전체 캐릭터의 초당 피해와 생존력은 아직 검증 범위 밖입니다. |
| **0.5 번들 기준** | **내 빌드 자동 비교**로 현재 장비를 유지하며 다음 일반 패시브 최대 5점의 공격·생존 후보를 비교합니다. | 자동 비교는 간편 계산기의 추정값입니다. 데스크톱에서는 내장 Path of Building 2 엔진으로 정밀 계산도 할 수 있습니다. |

**DPS**는 초당 피해, **EHP**는 피해를 얼마나 견딜 수 있는지 나타내는 유효 체력입니다. 아래는 0.5 기본 예시에서 공용 경로 23개를 비교한 결과입니다. 두 제안은 각각 같은 원본에서 출발합니다.

| 선택 | 추가 포인트 | 초당 피해 | 유효 체력 |
| --- | ---: | ---: | ---: |
| 현재 빌드 유지 | 0 | 7,881 | 20,969 |
| 더 오래 버티기 | 1 | 7,881 | 23,080 (+10.1%) |
| 빠르게 처치 | 3 | 9,904 (+25.7%) | 21,531 (+2.7%) |

남은 포인트를 등록하면 그 범위 안에서 찾습니다. **트리 미리보기**에서 경로를 확인하세요. 제안을 받은 뒤 빌드를 수정했다면 **현재 빌드로 재계산**을 누릅니다. **적용** 직후에는 **실행 취소**로 되돌릴 수 있습니다.

<details>
<summary>두 제안의 실제 화면과 계산 근거 보기</summary>

![84레벨 소서리스의 생존 1점과 공격 3점 제안](docs/evidence/coach-simulation/proposals.png)

[경로별 원본 결과](docs/evidence/coach-simulation/results.json) · [1.0 계산 검증 범위](docs/evidence/1.0-readiness/README.md) · [무기 세트별 패시브와 AI 계산](docs/weapon-set-passives-and-ai-2026-12-11.md)

</details>

## AI 상점에서 장비 고르기

1. **AI 상점**에서 리그와 예산을 고르고 **균형**, **공격**, **생존** 중 하나를 선택합니다. 내장 코치에게 “5디바인으로 보스용 장비를 맞춰 줘”라고 물어도 됩니다.
2. **교체 순서**에서 부위를 선택하고 추천 최소 수치를 조절합니다. 빈칸은 검색에서 빠집니다. 상위 세 부위에 예산을 나누면 50%, 30%, 20%를 기준으로 각 검색의 가격 상한을 정합니다.
3. **카카오 거래소 열기** 또는 **글로벌 거래소 열기**를 누르고 공홈에서 실시간 검색을 켭니다. 매물의 아이템 원문을 복사한 뒤 상점에서 `Ctrl+V` 또는 `⌘V`로 붙여넣습니다. 호가가 빠져 있으면 직접 적고 **실제 매물 저장**을 누릅니다.
4. **장바구니**에서 후보를 비교합니다. 0.5에서는 총예산과 최저 원소 저항을 적용해 현재 장비를 유지하는 경우까지 계산합니다. 1.0에서는 표시 옵션의 증감을 비교하고, 검증된 공격만 동일한 범위의 주 무기 피해율을 표시합니다. 전체 캐릭터의 DPS와 생존력은 계산하지 않습니다.
5. **가이드 쇼핑 목록**에서는 선택한 가이드의 현재 레벨 장비와 착용 장비를 대조합니다. 시세가 확인되는 고유 장비는 저렴한 순서로 남은 예산을 배정합니다.

공개 시세의 참고가와 개별 매물의 호가는 다를 수 있습니다. 환율이 없으면 수동 환율을 입력하거나 Ex로 비교하세요. 새로 저장한 Div 호가는 비교할 때 예산과 같은 환율로 다시 계산합니다. 이전 버전에서 Ex로만 저장한 호가는 원래 환산액을 사용합니다. **비슷한 매물 찾기**는 새로운 검색을 엽니다. 판매 여부, 옵션과 가격을 공홈에서 확인하고 구매는 직접 진행하세요.

## 플레이하면서 자주 쓰는 기능

| 하고 싶은 일 | 메뉴와 사용법 |
| --- | --- |
| 보조 젬 고르기 | 가져온 가이드에서 **게임 추천 보조젬**을 펼쳐 보세요. 1.0 주 젬 569종을 지원합니다. 이미 연결한 젬은 추천에서 빠지고 원본 가이드의 연결은 유지됩니다. |
| 거래소에서 찾은 장비 비교 | **빌드 · 트리 · 계산 → 거래 · 매물**에 아이템 원문과 호가를 저장합니다. 여러 건은 각 원문 앞에 `@12 Ex`처럼 가격을 적으세요. 0.5에서 예산과 최소 저항을 정하면 기존 장비를 유지하는 경우도 함께 비교합니다. |
| 아이템 감정과 재련 후보 확인 | 게임에서 아이템을 복사한 뒤 **제작 · DB · 시세 → 클립보드 감정**을 누릅니다. 통합 DB에서 베이스와 옵션 조건도 찾을 수 있습니다. 공개되지 않은 재련 확률은 추정하지 않습니다. |
| 제작 원가와 거래 이력 확인 | **제작 · DB · 시세 → 이코노미 시세**에서 리그와 완료된 UTC 시간대를 선택합니다. 시세가 없을 때는 집계 대기 또는 오프라인 참고값 표시를 확인하세요. |
| 창고나 상점 검색식 만들기 | **정규식 퀵슬롯**에서 한글·영문을 선택하고 경로석, 상인, 석판 조건을 조합합니다. 250자 제한을 확인하고 저장합니다. |
| 다음 구역과 보상 찾기 | **캠페인 · 맵핑 · 사망**에서 구역 동선, 영구 보상, 지도 체류 시간과 사망 기록을 확인합니다. **리그 콘텐츠 치트시트**에서는 콘텐츠별 공략을 찾을 수 있습니다. |
| 파견과 파티 준비 | **지휘관 · 거래**에서 파견 타이머와 장부를 관리합니다. **오픈런 · 파티**에서 파티원과 공략 메모, 정규식, 빌드 스냅샷을 공유할 수 있습니다. |

[전체 트리 화면](docs/screenshots/build-tree.png) · [캠페인 동선](docs/evidence/campaign/wl-phase1-route.png) · [제작 DB](docs/evidence/craft/catalog.png) · [정규식 화면](docs/screenshots/regex.png) · [1.0 자료 출처](docs/evidence/1.0-readiness/launch-supplements.md)

## 연동과 데이터 사용

- **빠른 검색**은 Windows에서 `Ctrl+K`, macOS에서 `⌘K`입니다. 다른 화면에서 **AI 코치**를 열려면 `Ctrl+L` 또는 `⌘L`을 누르세요.
- **게임 로그**를 쓰려면 데스크톱 앱 오른쪽 위 **연동**에서 `Client.txt` 경로를 확인하고 **로그 감시 시작**을 누릅니다. 구역 이동과 은신처 복귀를 읽어 안내합니다. 게임에 저장할 가이드는 같은 창에서 `BuildPlanner` 폴더를 지정하세요.
- **외부 AI**는 **AI 빌드 코치 → 구독 · API 연결**에서 선택합니다. ChatGPT 구독, Claude CLI, OpenAI·Anthropic API 키를 지원합니다. 질문을 보내기 전에 **상담에 포함**에서 현재 빌드, 장비, 사망 로그, 감정 아이템 중 공유할 항목을 확인하세요.
- **게임 연동**은 로그 파일을 읽기 전용으로 열고, 사용자가 요청한 가이드 파일을 저장합니다. 클립보드는 직접 붙여넣거나 읽기 버튼을 누를 때만 사용합니다. 게임 화면 캡처·OCR, 게임 메모리 접근, 자동 입력과 매크로를 사용하지 않습니다.

## 개발자와 서버 운영자

<details>
<summary><strong>wl CLI와 MCP 연결</strong></summary>

[Windows용 wl.exe](https://github.com/Ochichan/poe2helper/releases/latest/download/wl.exe) 또는 [Apple Silicon용 wl-macos-arm64](https://github.com/Ochichan/poe2helper/releases/latest/download/wl-macos-arm64)를 받습니다. 아래 예시는 실행 파일을 `wl`이라는 이름으로 PATH에 등록한 경우입니다.

앱의 **연동 → AI 에이전트 CLI 제어**를 켜면 실행 중인 수첩에 로컬로 연결합니다. 기본값은 꺼짐입니다.

```sh
wl info
wl commands build
wl state
wl build.calcs --section maxhit
wl build.precise.get
wl ai.ask --prompt "다음 패시브 후보를 비교해 줘"
```

MCP 클라이언트의 `command`를 실제 실행 파일 경로로 바꾸세요. 기본 연결은 조회와 시뮬레이션을 지원합니다. 빌드 편집과 다운로드 폴더로의 가이드 내보내기도 허용할 때만 `args`에 `--edit-build`를 추가하세요.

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

</details>

<details>
<summary><strong>로컬 개발, 데스크톱 빌드와 검증</strong></summary>

Node.js 24와 npm을 권장합니다. 데스크톱 앱에는 Rust와 플랫폼별 Tauri 빌드 도구가 필요합니다.

```sh
npm ci
npm run dev
```

웹 개발 서버는 기본적으로 `http://localhost:1420`에서 열립니다. 데스크톱 개발에는 `npm run tauri -- dev`, 설치 파일 생성에는 `npm run tauri -- build`를 사용합니다.

```sh
npm run typecheck
npm test
npm run build
(cd src-tauri && cargo test -p wraeclast-ctl && cargo test -p poe2helper --lib)
node scripts/tos-guard.mjs
node scripts/vendor-pob2.mjs --verify
```

[PR 전 필수 검사](AGENTS.md) · [코치 브라우저 테스트 재현](docs/evidence/coach-simulation/README.md) · [릴리스 QA와 데이터 동기화](docs/RELEASE_1_0_AND_QA.md) · [계산기 검산 기록](docs/evidence/1.0-readiness/local-dump-qa.md)

</details>

<details>
<summary><strong>파티 방과 공개 공유 링크 서버 운영</strong></summary>

개인용 데스크톱 앱은 서버 없이 쓸 수 있습니다. 파티 방과 공개 단축 링크(`/b/<id>`)를 운영하려면 Node.js 24의 내장 SQLite를 사용합니다. 공개 링크로 공유한 자료는 링크를 가진 사람이 열람할 수 있습니다.

```sh
npm ci
npm run build
npm run server
```

| 환경 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `HOST`, `PORT` | `127.0.0.1`, `8787` | 서버 주소와 포트 |
| `POE2_DB_PATH` | `~/.local/share/poe2helper/squad.db` | SQLite 파일 경로 |
| `SQUAD_INVITE_CODE` | `wraeclast10` | 기본 로비 초대 코드. 외부에 공개하기 전에 변경하세요. 빈 문자열이면 초대 없이 가입할 수 있습니다. |
| `MAX_USERS`, `MAX_SQUAD_MEMBERS` | `0`, `50` | 전체 사용자와 방별 인원 상한. 0은 무제한입니다. |
| `MIN_PASSWORD_LENGTH` | `4` | 최소 비밀번호 길이 |
| `TRUST_PROXY` | `false` | 신뢰하는 리버스 프록시를 사용하는 경우에만 켜세요. |

[서버 구현](server/index.mjs) · [저장소 설정](server/db.mjs) · [파티 화면](docs/screenshots/squad.png)

</details>

---

[MIT 라이선스](LICENSE) · [코드 서명 정책](CODE_SIGNING_POLICY.md) · [공개 빌드 워크플로](.github/workflows/build.yml) · [Path of Building 2 고지](src-tauri/pob2/NOTICE.md)

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.
