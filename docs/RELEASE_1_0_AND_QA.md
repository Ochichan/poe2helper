# 1.0 PoB2 동기화 · SignPath 코드 서명 · 실환경 QA 가이드

## 1. 1.0 트리 동기화

공개 도판과 수치의 출처는 [전직 미리보기 검증 기록](ascendancy-preview-sources.md)에 있다. 미리보기에는 게임 노드 ID를 부여하지 않는다. [1.0 출시 자료 검증 기록](evidence/1.0-launch-data/README.md)에 실제 트리 열람, 듀얼리스트 가이드 파일 왕복, 필터 복사 결과가 있다. 현재 계산 번들 버전과 커밋은 [PIN.json](../src-tauri/pob2/PIN.json)에서 확인한다.

1. `node scripts/check-pob2-1-0-tree.mjs`와 `node scripts/sync-launch-tree-data.mjs --verify`로 오프라인 열람 자료를 검증한다. [GGG 1.0.0 원본](https://github.com/grindinggear/poe2-skilltree-export/releases/tag/1.0.0)과 [PoB2 #2711 반영 커밋](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/8522a8184509b53a9813fe296f57e9b6875925e1)의 연결, 곡선 방향, 감정 주입 레시피와 신규 직업·전직 시작점을 대조한다.
2. 계산 번들을 전환할 때는 다음 소스를 검증한다.
   - **PoB2** — 트리 버전 `1_0`이 병합됐다. 별도 데이터 export 커밋에서 신규 젬의 레벨별 수치, 베이스·모드·룬을 대조한다. 듀얼리스트·쉐도우의 무기 미장착 계산과 대표 빌드를 실측한다.
     - 공식 1.0.0 트리의 `isMultipleChoiceVariant` 부모 15개와 효과 47개는 이동 연결과 별도로 검사한다. 효과 ID·이름·능력치를 모두 고정 GGG 입력과 대조하되, PoB2가 각 선택지에 반복한 공통 부모 능력치도 보존한다. 패스파인더의 Brew Concoction(57141)을 Explosive에서 Shattering Concoction(효과 18940)으로 바꾼 뒤 XML 저장·재로드와 실제 패시브 부여 스킬 계산을 확인한다. [PoB2 #2711 네이티브 저장·재로드 및 계산 결과](evidence/1.0-launch-data/README.md#선택형-패시브)를 엔진 전환 시 다시 실행한다. [공식 원본](https://github.com/grindinggear/poe2-skilltree-export/blob/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18/data.json)
     - [PoB2 병합 수정](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2707)는 빈 능력치 노드와 역병 주얼 소켓 6개의 `sinister` 표시를 처리한다. 채택할 커밋에서 빈 능력치 노드 열기와 Zarokh’s Gift·Voices의 소켓 계산을 검증한다. 기존 스킬 테스트는 목걸이로 Shattering Concoction을 부여하므로 위의 패시브 선택 경로도 직접 확인한다.
   - **RePoE** — 게임 버전이 명시된 커밋에서 `skill_gems`, `base_items`, `mods`, `mods_by_base`, `world_areas`, `passive_skill_trees/Atlas`를 확인한다. 5·6막의 실제 구역 ID와 액트를 확인해 `sync-external-indices.mjs`의 기존 1~4막 필터를 갱신한다.
   - **거래 사전** — 글로벌·카카오 Trade2의 items/static/stats에서 신규 항목의 양쪽 표기와 대응 ID를 확인한다. 리그 목록과 항목 수만으로 한글 사전 반영을 판정하지 않는다.
3. 소스가 갖춰지면 별도 작업 디렉터리에서 [PoB2 포크](https://github.com/Ochichan/PathOfBuilding-PoE2)의 검증된 커밋을 번들로 만든다. 먼저 트리 동기화 기본값과 XML 코덱을 1.0으로 전환하고, 기존 빌드의 지원 버전을 보존한다. `sync-verified-tree-data.mjs`의 GGG 원본·레시피 프로필과 RePoE 아틀라스 고정값, `sync-craft-base-levels.mjs`의 RePoE 리비전, `sync-external-indices.mjs`의 리비전과 네 파일의 SHA-256을 갱신한다. 아틀라스 노드·루트·연결 수는 새 덤프에서 검증한다. 포크와 앱 변경은 각각 PR로 검토한다.
   ```bash
   # FORK_SHA는 위에서 검증한 포크의 40자리 커밋으로 설정한다.
   POB2_COMMIT="${FORK_SHA:?}" node scripts/vendor-pob2.mjs
   node scripts/vendor-pob2.mjs --verify --check-source
   npm run sync:kakao-trade -- --stats
   python3 scripts/sync-guide-gem-names.py
   python3 scripts/sync-craft-item-names.py
   node scripts/sync-craft-base-levels.mjs
   POB2_TREE_VERSION=1_0 node scripts/sync-pob2-data.mjs
   node scripts/extract-pob2-gem-display.mjs
   node scripts/sync-verified-tree-data.mjs
   node scripts/sync-verified-tree-data.mjs --verify
   node scripts/sync-external-indices.mjs
   node scripts/sync-external-indices.mjs --verify
   node scripts/extract-pob2-craft-db.mjs
   POB2_TREE_VERSION=1_0 node scripts/sync-pob2-data.mjs --verify
   ```
4. 동기화가 만든 XML 직업·전직 ID 표와 XML 코덱의 현재·지원 버전, 이전 빌드의 가져오기·내보내기, 지원되지 않던 젬, 동기화 기본 버전을 점검한다. 게임 노드 ID가 없는 공개 도판의 임시 배정을 내보내지 않는다. 기준 빌드로 Lua 계산을 재검증하고 미리보기 표시를 갱신한다.
5. `node scripts/check-pob2-sync-ready.mjs`와 [프로젝트 게이트](../AGENTS.md)를 실행한다. 실제 클라이언트 검증 항목은 아래 3절에 있다.

동기화와 번들 생성은 저장소 루트의 `.pob2-publish.sqlite`를 공유한다. 프로세스가 종료되면 운영체제가 잠금을 해제한다. 데이터베이스 파일은 그대로 둔다. 파일 교체 도중 강제 종료했다면 같은 핀으로 다시 생성한 뒤 두 검증 명령을 실행한다.

---

## 2. Windows SmartScreen 제거 — SignPath Foundation 무료 오픈소스 서명 설정

레포지토리에는 이미 MIT [`LICENSE`](../LICENSE), [`CODE_SIGNING_POLICY.md`](../CODE_SIGNING_POLICY.md), 그리고 [`.github/workflows/build.yml`](../.github/workflows/build.yml)의 SignPath 연동 단계가 준비되어 있습니다.

1. [SignPath Foundation](https://signpath.org/)에 `https://github.com/Ochichan/poe2helper` 오픈소스 서명 신청을 제출합니다.
2. 승인 후 SignPath 대시보드에서 GitHub Actions artifact configuration을 `.zip` 내부 `*.exe` 서명 규칙으로 설정합니다.
3. GitHub Repository Secrets에 아래 4개를 모두 등록합니다(하나라도 누락되면 릴리즈 워크플로우가 안전하게 실패하도록 구성됨):
   - `SIGNPATH_API_TOKEN`
   - `SIGNPATH_ORGANIZATION_ID`
   - `SIGNPATH_PROJECT_SLUG`
   - `SIGNPATH_SIGNING_POLICY_SLUG`
4. 다음 `v*` 릴리즈 태그부터 `Wraeclast-Ledger-windows-x64-setup.exe`, `Wraeclast-Ledger-windows-x64-portable.exe`, `wl.exe`에 Authenticode 서명이 자동 적용되고 `Get-AuthenticodeSignature`로 검증됩니다.

---

## 3. 커뮤니티 공개 전 Windows 실환경 QA 체크리스트

- [ ] **첫 실행 경험**: 깨끗한 상태(로컬스토리지 비움)로 `Wraeclast-Ledger-windows-x64-portable.exe` 실행 시 첫 화면에서 `소서리스 아크 번개 주문 스타터`의 PoB2 정밀 DPS가 경고 0건으로 정상 표시되는지 확인
- [ ] **`pobb.in` URL 가져오기**: 실제 공개 `https://pobb.in/...` 링크 3개를 [코드 공유] 입력창에 붙여넣어 1클릭 임포트 확인
- [ ] **카카오 한글 클라이언트 `Ctrl+C` 10부위 빠른 등록**: 무기·보조·방어구·장신구 10부위를 [10부위 빠른 등록] 버튼으로 연속 장착 후 미변환 줄 표시 여부 확인
- [ ] **인게임 `Client.txt` 자동 탐지 & 구역 치트시트**: Steam / 독립 / 카카오 클라이언트에서 `Client.txt` 자동 탐색 및 세케마의 시련·은신처 이동 시 치트시트/알림음 동작 확인
- [ ] **인게임 `.build` 양방향 검증**: `BuildPlanner` 폴더의 `.build` 파일 목록 스캔 → 열기 → 수정 → 저장 후 게임 내 빌드 플래너 반영 확인
- [ ] **단독 실시간 시세**: 파티 서버 없이 앱 단독 실행 시 `poe.ninja` / `poe2scout` 실시간 시세(디바인→엑잘 환산) 갱신 확인
- [ ] **단축 공유 링크 (`/b/<id>`)**: 서버 실행 후 빌드·정규식 [짧은 링크 공유] 생성 → 시크릿 브라우저 창에서 비로그인 열람 및 앱 임포트 확인

---

## 4. 디시인사이드(포갤·포2갤) 홍보 시 권장 구성

- **포지셔닝**: "SolvedExile / Exiled Exchange 2 대체"가 아니라 **"함께 켜두는 카카오 한글 유저용 듀얼모니터 올인원 수첩(오픈소스·무료)"**
- **선제 투명 공개**: 첫 단락에 ① 인게임 오버레이·매크로·클립보드 백그라운드 감시 없음(약관 3.30.0) ② GitHub Actions 공개 빌드 + SHA-256 + VirusTotal ③ AI 로그인은 완전 선택 기능(미연결로 전 기능 사용 가능) ④ 공식 1.0 트리 열람과 현재 PoB2 계산 버전 명시
- **권장 4장 GIF/스크린샷**:
  1. 한글 PoB2 전체 패시브 트리 + 노드 효율 TOP 5 히트맵
  2. 한글·영문 250자 정규식 클릭 조립 & 퀵슬롯 복사
  3. 구역 입장 시 자동 열리는 세케마/리그 치트시트 + 내 빌드 위험 고난 하이라이트
  4. AI 빌드 코치 Before/After PoB2 실측 비교 카드 + 1클릭 적용/되돌리기
