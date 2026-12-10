# 1.0 PoB2 동기화 · SignPath 코드 서명 · 실환경 QA 가이드

## 1. PoE 2 1.0 공식 PoB2 출시 당일 동기화 절차 (목표: 30분 내 배포)

`PathOfBuildingCommunity/PathOfBuilding-PoE2`에 `1_0` 패시브 트리·젬 커밋이 올라오면 아래 순서대로 실행합니다.

1. `src-tauri/pob2/PIN.json`의 `commit`을 최신 `dev` 커밋 SHA로 업데이트합니다.
2. 내장 LuaJIT PoB2 번들을 재생성·검증합니다:
   ```bash
   node scripts/vendor-pob2.mjs
   node scripts/vendor-pob2.mjs --verify --check-source
   ```
3. 프론트엔드 트리·젬·룬 JSON 및 카카오 공식 Trade2 한글 사전을 `1_0`으로 동기화합니다:
   ```bash
   POB2_TREE_VERSION=1_0 FORCE_DOWNLOAD=1 node scripts/sync-pob2-data.mjs
   npm run sync:kakao-trade -- --stats
   ```
4. 아래 2곳의 기본 트리 버전을 `1_0`으로 올리고 `POB2_ABSENT_GEM_IDS`에서 1.0 신규 젬이 해결되었는지 확인합니다:
   - `src/engine/pob2XmlCodec.ts`: `POB2_TREE_VERSION = '1_0'`, `POB2_TREE_VERSIONS`에 `'1_0'` 추가
   - `scripts/sync-pob2-data.mjs`: 기본 `TREE_VERSION`을 `'1_0'`으로 변경
   - `src/views/BuildView.tsx`: 상단 배지 `PoB2 0.5 데이터` → `PoB2 1.0 데이터`
5. 일관성 검사 및 전체 게이트 실행:
   ```bash
   node scripts/check-pob2-sync-ready.mjs
   npm run typecheck && npm test && npm run build
   (cd src-tauri && cargo test -p wraeclast-ctl && cargo test -p poe2helper --lib && cargo run --release --example pob2_selftest)
   node scripts/tos-guard.mjs && semgrep --error --config .semgrep/tos.yml --metrics=off --exclude src-tauri/target --exclude src-tauri/gen src src-tauri && cargo deny --manifest-path src-tauri/Cargo.toml check bans && npx vitest run tests/tos.test.ts
   ```
6. PR 머지 후 릴리즈 태그(`v*`)를 푸시해 GitHub Actions 자동 빌드로 배포합니다.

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
