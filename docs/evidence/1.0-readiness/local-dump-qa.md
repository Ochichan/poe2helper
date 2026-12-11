# 로컬 덤프로 검산한 1.0 계산과 저장 기능

2026년 12월 12일에 macOS arm64와 Node 24에서 실행했다. 앱의 1.0 데이터는 로컬 클라이언트 **1.0.0.1**로 고정했다. 공개된 **1.0.0.2**의 GGG DAT 네 개와 ExileData 아카이브로 공격 수치를 다시 확인했다. 주문은 .2 아카이브와 .1 GGPK의 별도 추출물을 대조했다. [GGG .2 인덱스](https://patch-poe2.poecdn.com/1.0.0.2/Bundles2/_.index.bin) · [ExileData .2 명세](https://data.exiledata.dev/poe2/1.0.0.2/manifest.json) · [로컬 추출 재현 방법](local-export.md)

| 검증 대상 | 입력과 관측값 |
| --- | --- |
| 공격 효과 211종 | 주 스탯셋 ID와 레벨 1~40의 피해 배율·공격 속도 보정을 대조했다. .2 원본과 앱의 8,440행에서 불일치가 없었다. .1 RePoE facts에서도 같은 결과였다. |
| 무기 장착과 주 타격 | 무기 508종, 스킬 26종, 40레벨, 링크 조건 2개로 1,056,640건을 검사했다. 초당 피해를 계산한 경우가 72,880건, 조건이나 입력이 부족해 해당 값을 내지 않은 경우가 983,760건이었다. [무기별 건수](weapon-matrix.json) · [모델과 계산식](weapon-rate.md) |
| 회오리바람 20레벨 | 일반 Bastard Sword의 물리 12~22와 초당 공격 1.25회를 넣으면 주 타격은 9.52, 초당 피해는 39.27이다. 한손 Gothic Sword만 장착하면 무기 자체 물리 DPS만 얻는다. 쌍수 공격 순서와 추가 타격은 계산 범위 밖이다. |
| 주문 8종 | 연쇄 번개, 뼈 창살, 혜성, 겨울의 눈, 사술 폭발, 얼음 폭발, 번개 도관, 전기불꽃의 레벨 1~40에서 기본 적중 범위·기본 마나와 해당 주문의 시전 시간을 대조했다. 전기불꽃 10레벨은 번개 3~61, 시전 0.7초, 기본 마나 19다. 개별 효과의 범위는 [생성된 카탈로그](../../../src/data/spellIntrinsics.generated.ts)에 기록했다. |
| 방어와 장비 | 현재 무기 세트에서 장비에 표시된 방어도·회피·에너지 보호막·룬 수호를 합산했다. 모르는 값, 빈 슬롯, 명시적 0을 구분한다. 1.0 전체 캐릭터 DPS, EHP, 저항 및 최대 피격은 검증 범위 밖이다. |
| 네이티브 호스트 | 로컬 데이터로 재구성한 1.0 PoB 시험 호스트에서 젬 1,332개와 전직 27개를 로드하고 계산 호출을 마쳤다. 무기·보조장비 베이스 720종을 별도 추출물과 맞췄다. 내장 0.5 PoB는 잘못된 XML, 400개 트리 스펙, 타임아웃, 메모리 고갈 후 후속 호출이 정상적으로 동작했다. |
| 제작 | 1,852개 베이스, 1,628개 제작 옵션, 79개 풀에서 같은 계열 안의 등급을 사용한다. 혈흔 접미 67개의 아이템 종류·요구 레벨·접미 자리를 검사한다. 실제 성공 확률은 미확인이다. |

## 저장과 사용 흐름

- 0.5 패시브 151번은 정확도, 1.0의 같은 번호는 격분 충전 지속시간이다. 두 버전의 트리·주얼·무기 세트·설정을 따로 저장하고 WLP2 직렬화를 포함해 100회 왕복했다.
- 공식 캐릭터 JSON은 1.0 보관함에서 로컬 자료로 불러온다. 보조 효과가 딸린 젬은 원본의 주 효과를 사용하고, 지원하지 않는 퀘스트·주얼·마스터리 정보는 가져오기 결과에 표시한다.
- 실제 Chromium에서 빌드·정규식·캠페인·아틀라스·거래·제작·파티·HUD 흐름을 열었다. 고정 해시를 확인한 공개 빌드와 합성 사례 42개를 화면에서 읽고 내보낸 뒤 원본 JSON과 비교했다. [외부 파일 목록](../../../tests/fixtures/official-build/external-corpus.ts)
- 별도의 로컬 SQLite 파티 서버에 동시 요청 32개씩 공유 항목 256개를 썼다. 서버를 재시작한 뒤 1,024회 읽어 내용과 조회수를 확인했다.
- 공식 거래소의 Standard 시간별 스냅샷을 데스크톱 전송 경로에서 실제로 조회해 거래쌍 818개를 읽었다. 이 기록은 테스트 시점의 응답이다.

## 실행 결과

| 검사 | 결과 |
| --- | --- |
| TypeScript, Vitest, Vite | 클린 설치 후 타입 검사와 프로덕션 빌드 통과. 외부 가이드·실제 `wl` 바이너리·추출 데이터·1.0 원본 호스트를 연결한 91개 테스트 파일, 1,007개 테스트 통과. Vite의 대형 메인 청크 경고가 남아 있다. |
| Chromium | 브라우저 스모크 15개 통과. 보관함 50개를 채운 상태에서 저장·복제·새 빌드를 시도해 기존 슬롯과 편집 중인 빌드를 보존했다. |
| macOS 앱과 CLI | 별도 프로필에 패키징한 앱에서 `wl`로 1.0 빈 빌드 생성, 전기불꽃 10레벨 설정, 장비 조회와 보관함 저장을 실행했다. 앱 재실행 후 동일한 적중·마나와 빈 장비를 읽었다. 읽기 전용 파일 감시로 자정을 넘는 테스트 로그를 읽어 맵 321초·은신처 45초·사망 1회를 확인했다. |
| Rust·배포 데이터 | 데스크톱 라이브러리 68개와 CLI 6개 테스트 통과. 기본 실행에서 제외된 공식 거래소 실시간 검사도 별도로 통과했다. rustfmt, Clippy, ToS 검사, Semgrep, cargo deny 및 내장 PoB 번들 1,004개 파일의 고정 커밋 재생성을 확인했다. |

## 재현

`DUMP1`, `DUMP2`는 각각 고정된 버전의 ExileData ZIP, `DAT1`, `DAT2`는 각 버전의 GGG 원본 테이블을 `GrantedEffects.bin` 등으로 저장한 디렉터리다. `FLAT`은 로컬 GGPK의 `export-pob` 결과다. 소스 해시 또는 수치가 달라지면 아래 명령은 실패한다.

```sh
python3 scripts/verify-launch-attacks.py "$DAT1" "$DUMP1" --verify
python3 scripts/verify-launch-attacks.py "$DAT2" "$DUMP2" --compare-hotfix
node scripts/generate-spell-intrinsics.mjs --source "$DUMP1" --pob "$FLAT" \
  --output src/data/spellIntrinsics.generated.ts --check --compare-hotfix "$DUMP2"
node scripts/sync-pob2-runtime-1-0.mjs --archive "$DUMP1" --pob-data "$FLAT" --verify
python3 scripts/check-pobr-release-facts.py "$REPOE_FACTS_ZIP"
```

무기 조합 전수 검사는 `POE2_RELEASE_DATA_DIR`에 .1 ZIP을 푼 디렉터리를 지정하고 `npx vitest run tests/pob2ReleaseWeaponMatrix.test.ts`로 실행한다. 웹 스모크는 `npm run build` 후 `PLAYWRIGHT_MODULE`과 `CHROMIUM_PATH`를 지정하고 `node scripts/browser-smoke.mjs`로 시작한다. [보관함·가이드 검사](../../../scripts/guide-smoke.mjs) · [공식 캐릭터 검사](../../../scripts/official-character-smoke.mjs)
