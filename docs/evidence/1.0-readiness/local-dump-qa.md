# 로컬 덤프로 검산한 1.0 계산과 저장 기능

아래 1.0.0.2 제작 검산을 재현할 때는 [당시 검증 스크립트](https://github.com/Ochichan/poe2helper/blob/044bba342c1a373860a00caa9f67a882a54da704/scripts/verify-release-craft-hotfix.py)와 같은 커밋의 데이터를 사용한다. 현재 제작 데이터와 방패·집중구 제외 조건은 [1.0.0.3.3 갱신 기록](launch-supplements.md)에 정리했다.

2026년 12월 12일에 macOS arm64와 Node 24에서 실행했다. 빌드의 1.0 계산 데이터는 로컬 클라이언트 **1.0.0.1**, 제작 후보는 **1.0.0.2**로 고정했다. 공개된 **1.0.0.2**의 GGG DAT 네 개와 ExileData 아카이브로 공격 수치를 다시 확인했다. 주문은 .2 아카이브와 .1 GGPK의 별도 추출물을 대조했다. [GGG .2 인덱스](https://patch-poe2.poecdn.com/1.0.0.2/Bundles2/_.index.bin) · [ExileData .2 명세](https://data.exiledata.dev/poe2/1.0.0.2/manifest.json) · [로컬 추출 재현 방법](local-export.md)

| 검증 대상 | 입력과 관측값 |
| --- | --- |
| 공격 효과 211종 | 주 스탯셋 ID와 레벨 1~40의 피해 배율·공격 속도 보정을 대조했다. .2 원본과 앱의 8,440행에서 불일치가 없었다. .1 RePoE facts에서도 같은 결과였다. |
| 무기 장착과 주 타격 | 무기 508종, 스킬 26종, 40레벨, 링크 조건 2개로 1,056,640건을 검사했다. 초당 피해를 계산한 경우가 72,880건, 조건이나 입력이 부족해 해당 값을 내지 않은 경우가 983,760건이었다. [무기별 건수](weapon-matrix.json) · [모델과 계산식](weapon-rate.md) |
| 회오리바람 20레벨 | 일반 Bastard Sword의 물리 12~22와 초당 공격 1.25회를 넣으면 주 타격은 9.52, 초당 피해는 39.27이다. 한손 Gothic Sword만 장착하면 무기 자체 물리 DPS만 얻는다. 쌍수 공격 순서와 추가 타격은 계산 범위 밖이다. |
| 주문 8종 | 연쇄 번개, 뼈 창살, 혜성, 겨울의 눈, 사술 폭발, 얼음 폭발, 번개 도관, 전기불꽃의 레벨 1~40에서 기본 적중 범위·기본 마나와 해당 주문의 시전 시간을 대조했다. 전기불꽃 10레벨은 번개 3~61, 시전 0.7초, 기본 마나 19다. 개별 효과의 범위는 [생성된 카탈로그](../../../src/data/spellIntrinsics.generated.ts)에 기록했다. |
| 방어와 장비 | 현재 무기 세트에서 장비에 표시된 방어도·회피·에너지 보호막·룬 수호를 합산했다. 모르는 값, 빈 슬롯, 명시적 0을 구분한다. 1.0 전체 캐릭터 DPS, EHP, 저항 및 최대 피격은 검증 범위 밖이다. |
| 네이티브 호스트 | 로컬 데이터로 재구성한 1.0 PoB 시험 호스트에서 젬 1,332개와 전직 27개를 로드하고 계산 호출을 마쳤다. 무기·보조장비 베이스 720종을 별도 추출물과 맞췄다. 내장 0.5 PoB는 잘못된 XML, 400개 트리 스펙, 타임아웃, 메모리 고갈 후 후속 호출이 정상적으로 동작했다. |
| 제작 | 1,852개 베이스와 1,628개 일반 옵션으로 구성된 79개 풀을 대조했다. 1.0.0.2의 혈흔 접미 70개, 원본 스탯 범위 2,083개, 장비·일반 옵션 조합 273,572개가 일치했다. 동결·점화·감전 옵션 9개가 빠진 베이스 1,807종에서 이전의 잘못된 조합 16,263개가 제거됐다. 장비 이름을 한글과 영문으로 감정해 혈흔 후보를 원본과 장비별로 대조했다. 일치한 약병·베이스·옵션 조합은 코마키 1,681개, 엘드라 4,577개, 리트바 296개, 세비라 290개다. 실제 성공 확률은 미확인이다. |

02:28 KST에 PoBR v0.1.0의 독립 Rust/WASM 엔진과 실제 배포 데이터 82개를 확인했다. 무기 원본의 공격 시간과 동일한 조건으로 계산한 착취 타격·회오리바람의 보조 없는 주 타격 및 DPS가 80개 레벨 사례에서 일치했다. 단독 한손 검과 포악함 I에서는 엔진 사이의 차이가 재현됐다. [조건별 수치와 실행 방법](independent-dps.md#pobr-v010-standalone-replay)

## 거래 옵션 사전

12월 12일 00:22, 00:36, 00:51, 01:06, 01:36, 02:28 KST 보관본에서 같은 stat ID와 그룹에 대응하는 영문·한글 쌍이 차례로 21개, 8개, 3개, 2개, 4개, 2개 추가됐다. 02:28 원본을 다시 조인한 결과는 8,105쌍이다. 직전 앱 현행판 8,065쌍에서 삭제되거나 문구가 달라진 쌍은 없었다. 이 수치는 패치 버전과 별개로 변하는 거래 API 사전의 스냅샷이다. [글로벌 원본](https://www.pathofexile.com/api/trade2/data/stats) · [카카오 원본](https://poe.kakaogames.com/api/trade2/data/stats)

앱은 현행 사전의 한글·영문 검색 결과에 같은 ID의 거래 필터 링크를 제공한다. 이전 번역 자료에만 남은 118개는 레거시로 표시하고 설명을 읽을 수 있게 했다. 현행과 레거시를 합친 8,223개 ID를 각각 검색해 모두 해당 항목이 맨 앞에 나오는지 확인했다. 01:06에 추가된 두 룬 옵션은 마나 200 사용 후 다음 식물 스킬 과성장(`rune.stat_4185805262`), 결속 시 격노 효과 증가(`rune.stat_4267287107`)다. 01:36에는 묵직한 검·날카로운 폭풍·교묘한 구조물 할당과 과잉살상 피해 룬이 추가됐다. 02:28에는 매복 명중 시 방어구 파괴 고정 옵션과 물리 가시 피해 룬이 추가됐다. 브라우저에서 패시브 번호까지 포함한 전체 ID가 두 거래소 링크에 들어가는지 확인했다. 02:28에 추가된 옵션 두 개는 글로벌·카카오 Standard에서 같은 필터로 실제 검색 요청을 보냈다. 네 요청 모두 HTTP 200과 검색 ID를 반환했고 당시 일치 매물은 0건이었다. 두 원본 파일의 바이트 SHA-256과 보관 시각은 [현행 사전](../../../public/data/poe2-kakao-stats-ko-current.json)에 기록돼 있다.

## 저장과 사용 흐름

- 0.5 패시브 151번은 정확도, 1.0의 같은 번호는 격분 충전 지속시간이다. 두 버전의 트리·주얼·무기 세트·설정을 따로 저장하고 WLP2 직렬화를 포함해 100회 왕복했다.
- 공식 캐릭터 JSON은 1.0 보관함에서 로컬 자료로 불러온다. 보조 효과가 딸린 젬은 원본의 주 효과를 사용하고, 지원하지 않는 퀘스트·주얼·마스터리 정보는 가져오기 결과에 표시한다.
- 실제 Chromium에서 빌드·정규식·캠페인·아틀라스·거래·제작·파티·HUD 흐름을 열었다. 고정 해시를 확인한 공개 빌드와 합성 사례 42개를 화면에서 읽고 내보낸 뒤 원본 JSON과 비교했다. [외부 파일 목록](../../../tests/fixtures/official-build/external-corpus.ts)
- 실제 macOS 앱에서 BuildPlanner 폴더를 바꾼 직후 기존 가이드 3개를 읽었다. 같은 Titan 가이드의 LF, CRLF, UTF-8 BOM과 CRLF 조합이 모두 열렸다. 파일을 하나 더 넣고 `wl build.file.list`로 다시 검색해 읽었다. Chromium에서는 이전 폴더의 응답을 늦게 도착시켜도 새 폴더의 가이드가 유지됐다.
- 패키지에 실제 `wl` 8개가 동시에 보관함 저장을 요청했다. 남은 슬롯 42개를 채웠고 초과 요청 8개를 거절했다. 앱 재시작 후 기존 항목을 포함한 50개 슬롯이 일치했다.
- 별도의 로컬 SQLite 파티 서버에 동시 요청 32개씩 공유 항목 256개를 썼다. 서버를 재시작한 뒤 1,024회 읽어 내용과 조회수를 확인했다.
- 공식 거래소의 Standard 시간별 스냅샷을 데스크톱 전송 경로에서 실제로 조회해 거래쌍 818개를 읽었다. 이 기록은 테스트 시점의 응답이다.

## 실행 결과

| 검사 | 결과 |
| --- | --- |
| TypeScript, Vitest, Vite | 클린 설치 후 타입 검사와 프로덕션 빌드 통과. 외부 가이드·실제 `wl` 바이너리·추출 데이터·1.0 원본 호스트와 PoBR 정식 배포본을 연결한 95개 테스트 파일, 1,024개 테스트 통과. Vite의 대형 메인 청크 경고가 남아 있다. |
| Chromium | 브라우저 스모크 15개 통과. 보관함 50개를 채운 상태에서 저장·복제·새 빌드를 시도해 기존 슬롯과 편집 중인 빌드를 보존했다. 저장·복제·새 빌드 생성·비교를 한 렌더 사이에 연달아 실행하는 회귀 테스트도 통과했다. |
| macOS 앱과 CLI | 별도 프로필에 패키징한 앱에서 `wl`로 1.0 빈 빌드 생성, 전기불꽃 10레벨 설정, 장비 조회와 보관함 저장을 실행했다. 앱 재실행 후 동일한 적중·마나와 빈 장비를 읽었다. 약병 감정에서 활·쇠뇌·덫 도구의 64·65·82레벨 후보, 한손 검 제외·양손 검 포함, 방패·집중구의 상속 태그와 미확인 확률의 `null` 반환을 확인했다. 읽기 전용 파일 감시로 자정을 넘는 테스트 로그를 읽어 맵 321초·은신처 45초·사망 1회를 확인했다. |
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
node scripts/sync-release-readiness.mjs --craft-only --craft-archive "$DUMP2" --craft-manifest "$CRAFT_MANIFEST" --verify
python3 scripts/verify-release-craft-hotfix.py "$DAT2" "$DUMP2"
```

거래 사전은 같은 시점에 저장한 두 응답 파일을 지정해 재현할 수 있다. `GLOBAL_STATS`와 `KAKAO_STATS`에 각각 글로벌·카카오 원본 경로를 넣는다.

```sh
node scripts/sync-kakao-trade2-ko.mjs --stats-current \
  --stats-en="$GLOBAL_STATS" --stats-ko="$KAKAO_STATS" --verified-at=2026-12-11T17:28:39Z
```

제작 검산에서 `DAT2`에는 GGG `data/balance`의 `Mods.bin`, `Tags.bin`, `Stats.bin`, `ModFamily.bin`, `BaseItemTypes.bin`, `ConquerorsCurrencyTypes.bin` 및 `metadata/items` 아래의 장비 템플릿이 필요하다. .2 패치 인덱스의 SHA-256은 `d159a1e75b5dfd444ad7412b71c1e061110c70af0bbaa4b702044a9271511deb`이다. 38개 템플릿의 상속 태그와 베이스 고유 태그를 합쳐 비교했다. 각인 재료 테이블의 최대 아이템 레벨 필드(오프셋 32)는 진홍철·다홍색 가죽·주홍빛 골드 세 가지 모두 64다. 같은 테이블의 대상 장비군에서 진홍철은 화살통을 포함하고 코마키는 제외하며, 다홍색 가죽은 허리띠를 포함하고 엘드라는 제외한다. 검증 스크립트에는 원시 테이블별 SHA-256과 바이트 오프셋이 있다. [공식 GGG 인덱스](https://patch-poe2.poecdn.com/1.0.0.2/Bundles2/_.index.bin) · [제작 검산 스크립트](../../../scripts/verify-release-craft-hotfix.py)

GGG 1.0.0.2에서 코마키는 셉터 장비군을 허용한다. 셉터 베이스 16개와 공통 장비 템플릿은 `sceptre`(Tags 37번)를 사용한다. 레벨 65 접미어 `ConquerorsSceptreAlliesGainRage1`, `ConquerorsSceptrePuppetMasterEffect1`은 `scepter`(115번)에만 양의 가중치가 있고 기본 가중치는 0이다. 영문·한글 덜컹대는 셉터에서 레벨 64는 약병 사용 레벨 미달, 레벨 65는 장비 조건 충족·후보 미확인으로 표시했다. 서버에서 두 접미어가 실제로 붙는지는 확인되지 않았다. [베이스의 원본 태그](https://poe2db.tw/us/Rattling_Sceptre) · [GGG 테이블 대조](../../../scripts/verify-release-craft-hotfix.py)

무기 조합 전수 검사는 `POE2_RELEASE_DATA_DIR`에 .1 ZIP을 푼 디렉터리를 지정하고 `npx vitest run tests/pob2ReleaseWeaponMatrix.test.ts`로 실행한다. 웹 스모크는 `npm run build` 후 `PLAYWRIGHT_MODULE`과 `CHROMIUM_PATH`를 지정하고 `node scripts/browser-smoke.mjs`로 시작한다. [보관함·가이드 검사](../../../scripts/guide-smoke.mjs) · [공식 캐릭터 검사](../../../scripts/official-character-smoke.mjs)
