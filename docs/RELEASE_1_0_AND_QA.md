# 1.0 PoB2 동기화 · SignPath 코드 서명 · 실환경 QA 가이드

## 1. 1.0 트리 동기화

공개 도판과 수치의 출처는 [전직 미리보기 검증 기록](ascendancy-preview-sources.md)에 있다. 미리보기에는 게임 노드 ID를 부여하지 않는다. 현재 계산 번들 버전과 커밋은 [PIN.json](../src-tauri/pob2/PIN.json)에서 확인한다.

1. [GGG 트리 원본](https://github.com/grindinggear/poe2-skilltree-export)의 버전과 커밋을 확인한다. [PoB2 포크](https://github.com/Ochichan/PathOfBuilding-PoE2)에서 `src/Export/Scripts/passivetree_ggg.lua`를 참고해 새 버전의 그룹·연결선·직업 시작점·궤도를 변환한다. 화면에는 `TreeData/1_0/tree.json`, 계산기에는 `TreeData/1_0/tree.lua` 및 PoB2의 트리 버전 등록이 필요하다.
2. 트리, 젬, 소켓 장착물의 출처와 계산 변경을 각각 검토한다. 트리만 공개된 단계에서 0.5 젬이나 계산 코드를 1.0으로 표시하면 안 된다. 포크 커밋을 별도 작업 디렉터리에서 먼저 검증한다. `POB2_REPO`와 `POB2_COMMIT`으로 소스를 지정할 수 있으며 커밋은 40자리 SHA를 사용한다.
3. 전환할 커밋을 핀에 지정하고 트리·젬·룬을 동기화한다. 카카오 Trade2 한글 사전도 함께 갱신한다. 앱 저장소와 포크는 각각 PR로 검토한다.
   ```bash
   node scripts/vendor-pob2.mjs
   node scripts/vendor-pob2.mjs --verify --check-source
   npm run sync:kakao-trade -- --stats
   python3 scripts/sync-guide-gem-names.py
   python3 scripts/sync-craft-item-names.py
   node scripts/sync-craft-base-levels.mjs
   POB2_TREE_VERSION=1_0 node scripts/sync-pob2-data.mjs
   # 새 버전에서 확인한 GGG·RePoE 커밋과 체크섬으로 생성기의 고정값을 먼저 갱신한다.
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
- **선제 투명 공개**: 첫 단락에 ① 인게임 오버레이·매크로·클립보드 백그라운드 감시 없음(약관 3.30.0) ② GitHub Actions 공개 빌드 + SHA-256 + VirusTotal ③ AI 로그인은 완전 선택 기능(미연결로 전 기능 사용 가능) ④ 현재 0.5 PoB2 트리 기준(1.0 공개 즉시 동기화) 명시
- **권장 4장 GIF/스크린샷**:
  1. 한글 PoB2 전체 패시브 트리 + 노드 효율 TOP 5 히트맵
  2. 한글·영문 250자 정규식 클릭 조립 & 퀵슬롯 복사
  3. 구역 입장 시 자동 열리는 세케마/리그 치트시트 + 내 빌드 위험 고난 하이라이트
  4. AI 빌드 코치 Before/After PoB2 실측 비교 카드 + 1클릭 적용/되돌리기
