# 1.0.0 출시 후보 검증 기록

2026년 12월 11일 KST, 게임 출시 전 검증이다. 1.0.0.1 장비·스킬 데이터와 0.5용 PoB2 계산 번들은 서로 다른 버전이다. 1.0 전체 캐릭터 DPS, 보조 젬 시너지, 실제 게임 클라이언트의 가이드 소비, 출시 리그 실거래, Windows 설치는 검증 대기 중이다.

| 검증 대상 | 관찰 결과 |
| --- | --- |
| 설치본과 네이티브 PoB | 카카오 설치본과 GGG CDN에서 DAT 1,105개와 내보내기 결과 1,793개가 일치했다. 실제 호스트에서 젬 1,332개와 전직 27개를 실행했다. [방법과 결과](local-export.md) |
| 마스터 앳 암즈 | 선택한 전투단에 따라 네 자리의 효과가 바뀐다. Manifold Master를 배정하면 무기 세트 III를 쓸 수 있다. [전투단 매핑](warband-branches.md) · [Chromium 재현](../1.0-launch-data/master-at-arms-set3-browser-smoke.json) |
| 바탕 무기 피해율 | 현재 범위는 508개 무기 레코드 × 스킬 26종 × 40레벨 × 보조 젬 2개 조건이다. 활은 출시된 화살통을 함께 장착해 검사했다. 1,056,640건 중 81,840건을 계산하고 974,800건은 범위 밖으로 거절했다. 이전 날짜의 25종 probe JSON은 당시 결과로 유지한다. [현재 결과](weapon-matrix.json) |
| 실제 데스크톱 AI | 마스터 앳 암즈 세트 III의 회오리바람 기본 물리 피해율 277.2를 Claude CLI가 올바른 범위로 설명했다. 세트 I에 놓은 노드는 세트 III의 계산에서 제외됐다. [실측](claude-live-set3.json) |
| 한국어 검색 | 공식 클라이언트에서 제작 베이스 1,852개, 룬·영혼 핵 등 318개의 한국어 이름을 반영했다. 글로벌·카카오 Trade2 속성 8쌍을 기존 번역에 추가했다. [거래 검색](trade-stats-update.md) |
| 상위 소스 | [시각별 변경과 직접 확인한 원본](upstream-update.md) |
| PoB2 선택형 패시브 | 15개 부모의 47개 효과 ID·순서·이름·효과를 대조했다. PoB2 개발판에서 57141의 선택을 38004에서 18940으로 바꾸고 XML 저장·복원 후 트리에서 Shattering 스킬을 받았다. [재현 결과](../1.0-launch-data/passive-variant-native-report.json) |
| 1.0 계산 | GGG 원시 테이블에서 공격 주 스탯셋 211개의 레벨 1–40 배율과 속도 필드를 ExileData와 대조했다. 8,440개 레벨이 일치했다. 현재 26종은 장착 무기, 젬 기본 레벨, 고정 물리 전환을 적용해 주무기 기원 기본률까지 계산한다. 번개 화살은 주 투사체의 합계 450을 잔여 물리 90과 전환 번개 360으로 나누며 연쇄 광선·추가 원소·전체 DPS는 포함하지 않는다. 기술 식별자 913개, 보조 식별자 832개의 검색 데이터에 계산 지원 여부가 따로 있다. [모든 ID와 산출물 해시](../../../public/data/pob2/1_0/runtime-manifest.json) |
| 외부 .build | 7명의 공개 파일 38개 중 정규화 후 고유 파일은 37개다. 4개는 1.0 대비용이다. 패시브 4,391개, 스킬 그룹 392개, 장비 슬롯 491개를 파일 선택·다운로드로 왕복했다. 별도 합성 예시 4개를 포함한 파서 검사도 통과했다. [파일별 원본과 재현 방법](../1.0.0.1-build-guide-corpus/README.md) |
| 캠페인·제작 | 5막과 6막의 신규 플레이 구역 24개, 아틀라스 노드 281개와 연결 300개를 대조했다. 18시 58분에 생성된 ExileData ZIP에서 장비 카탈로그 1,853종, 제작 가능한 베이스 1,852종, 일반 옵션 1,628개와 중복 제거된 풀 79개를 생성했다. 재련에는 혈흔 접미 후보 67개가 있다. 1.0 화폐 제작 확률은 미확인이다. |
| AI | 0.5 테스트 빌드에서 오프라인 코치와 모의 도구 호출 전송을 각 40개 시나리오로 실행했다. 두 경로 모두 40/40 목표 달성, 기대 변화량 일치율 100%, 금지 노드 제안 0건이었다. 별도로 macOS 앱에서 구독형 Claude CLI의 실제 도구 호출을 확인했다. 미처리·기각·적용한 제안의 삭제, 재시작 후 기록과 빌드 보존도 브라우저에서 검사했다. |
| 네이티브 | 0.5 PoB2에서 XML 로드, 실수치 출력, 시간 초과 후 VM 복구, 400개 스펙 거절, 메모리 한도 후 재실행을 검사했다. 부하 테스트 종료 시 측정한 RSS는 1,246 MiB였다. 공식 환전 API의 과거 시간 한 건은 데스크톱 전송 경로에서 818개 시장을 반환했다. |

자동 테스트 908개와 브라우저 시나리오 15종이 통과했다. 실제 앱의 1.0 도구 호출은 전체 DPS를 조회할 수 없다고 반환했다. 검증되지 않은 보조 젬 변경 제안을 거절했고, CLI도 해당 빌드의 DPS를 null로 반환했다. 공식 앱 식별자를 가진 macOS 1.0.0 번들의 로컬 서명 검증이 통과했다. Apple 공증과 Windows 실행은 별도 검증 항목이다. Vite는 기존 주 번들의 500 kB 초과 경고를 출력했다. [시나리오별 결과와 로컬 바이너리 해시](verification.json)

## 아카이브와 한글 이름 재현

ExileData의 게임 버전 URL은 같은 날 두 번 다른 내용을 반환했다. 아래 명령은 09:58:11 UTC 생성본을 사용한다. ZIP 내부의 988개 파일을 각각 풀어 매니페스트의 SHA-256과 대조했으며 전부 일치했다. ZIP의 SHA-256은 `ef5198bd8d498a252b43c4a930b9817a95fe3944f6f10a3582e3805e94855bec`, 매니페스트의 SHA-256은 `612865107b852d234889072c6e42c760f16acfb19c3757f26ef64577462d5fd0`이다. [ExileData 매니페스트](https://data.exiledata.dev/poe2/1.0.0.1/manifest.json)

```sh
node scripts/sync-release-readiness.mjs --archive "$EXILEDATA_ARCHIVE" --manifest "$EXILEDATA_MANIFEST" --verify
node scripts/sync-pob2-runtime-1-0.mjs --archive "$EXILEDATA_ARCHIVE" --pob-data "$POB_EXPORT_DATA" --verify
python3 scripts/verify-launch-attacks.py "$GGG_TABLES_DIR" "$EXILEDATA_ARCHIVE" --verify
python3 scripts/extract-launch-names.py "$GGG_NAMES_DIR" --verify
```

GGG 1.0.0.1 압축을 푼 번들의 바이트 오프셋과 길이는 아래와 같다. 파일 이름과 조각별 SHA-256은 [추출기](../../../scripts/extract-launch-names.py)에 있다. [공식 번들 인덱스](https://patch-poe2.poecdn.com/1.0.0.1/Bundles2/_.index.bin) · [스킬 스탯셋 표의 해시와 위치](../1.0.0.1-gems-reforge/sources.json)

| 파일 | GGG 원본 번들 | 시작 바이트 | 길이 |
| --- | --- | ---: | ---: |
| enPassiveSkills.bin | [3E](https://patch-poe2.poecdn.com/1.0.0.1/Bundles2/Folders/data/3E/balance.datc64.bundle.bin) | 2134095 | 6356448 |
| koPassiveSkills.bin | [C5](https://patch-poe2.poecdn.com/1.0.0.1/Bundles2/Folders/data/C5/balance.datc64.bundle.bin) | 117139 | 6263736 |
| enBaseItemTypes.bin | [A1](https://patch-poe2.poecdn.com/1.0.0.1/Bundles2/Folders/data/A1/statdescriptions.bundle.bin) | 40010 | 3077483 |
| koBaseItemTypes.bin | [DA](https://patch-poe2.poecdn.com/1.0.0.1/Bundles2/Folders/data/DA/balance.datc64.bundle.bin) | 0 | 2976407 |
| enWords.bin | [6F](https://patch-poe2.poecdn.com/1.0.0.1/Bundles2/Folders/data/6F/statdescriptions.bundle.bin) | 2533705 | 453286 |
| koWords.bin | [AC](https://patch-poe2.poecdn.com/1.0.0.1/Bundles2/Folders/data/AC/balance.datc64.bundle.bin) | 8731225 | 492226 |
| layout.bin (UniqueStashLayout) | [A1](https://patch-poe2.poecdn.com/1.0.0.1/Bundles2/Folders/data/A1/statdescriptions.bundle.bin) | 3310618 | 42923 |

고유 장비는 `UniqueStashLayout.WordsKey`가 가리키는 영·한 `Words.Text2`를 출시 카탈로그 517행의 영문명과 대조한다. 중복 이름을 합친 509개의 한국어 표시명은 `python3 scripts/extract-launch-names.py --unique-items --verify <DAT 디렉터리>`로 재검증할 수 있다.

## 테스트 실행

Node 24에서 패키지 설치, 타입 검사, Vitest, Vite 빌드를 수행했다. 외부 파일과 선택형 패시브 재현, AI 평가, 실제 CLI 실행을 포함하려면 아래 환경 변수를 지정한다. 두 PoB2 소스의 커밋은 각각 9749e7f와 8522a818이다.

```sh
EXTERNAL_GUIDE_CORPUS=1 AI_COACH_EVAL=1 \
POB2_UPSTREAM_SRC="$HISTORICAL_POB2" POB2_NATIVE_VARIANTS_SRC="$FIXED_POB2" \
POB2_1_0_QA_SRC="$NATIVE_1_0_HOST" POE2_RELEASE_DATA_DIR="$EXPANDED_RELEASE_DATA" \
WL_TEST_BINARY="$BUILT_WL" npm test
```

Rust CLI·라이브러리 테스트, rustfmt, Clippy, ToS guard, Semgrep, cargo-deny 및 내장 PoB2 파일 1,004개의 해시 대조가 통과했다. 공개 웹 자료는 조회 시점에 종속된다. 브라우저 검사는 출시 빌드의 Chromium UI를 사용했다. 게임 조작, Windows 실행, 미연결 AI 제공자별 실제 로그인은 이 결과에 포함되지 않는다.

1.0.0 QA 후보를 Mac의 사용자 응용 프로그램 폴더에 기존 공개판과 함께 설치하고 서명과 CLI 기동을 확인했다. 공개 최신판은 v0.5.0이다. 외부 계산기에서 같은 범위의 값을 재현한 결과는 [별도 검산 기록](independent-dps.md)에 있다.

21:36 KST에 기본 설치 위치의 macOS 앱을 1.0.0으로 교체했다. 교체 전후에 앱 식별자와 실행 파일 SHA-256을 위 기록과 대조하고 `codesign --verify --deep --strict`로 서명을 검증했다. 기존 0.5.0 번들은 별도로 보관했다. 같은 커밋의 깨끗한 체크아웃에서도 전체 테스트 908개와 저장소 필수 검사가 다시 통과했다.

## AI 빌드 편집과 1.0 DPS

격리된 macOS 앱의 실제 로컬 코치에 “내 번개 화살 DPS를 계산해 줘”라고 요청했다. 물리 100~200, 초당 1.2회인 활에 레벨 20 번개 화살과 관통 I을 연결한 상태였다. 답변 첫 줄은 **무보조 주 투사체 무기 기원 기본률 450 DPS**였다. 산식은 `(100 + 200) / 2 × 1.2 × 2.5 = 450`으로, 물리 90과 번개 전환 360이 합계와 일치한다. 이 수치에는 관통, 광선, 추가 타격, 치명타, 적 방어가 들어가지 않는다. [스킬·무기별 계산 범위와 출처](weapon-rate.md) · [조합 1,056,640건의 검증 결과](weapon-matrix.json)

같은 앱에 레인저 데드아이의 1~6막과 최종본 예시를 요청해 시스템 다운로드 폴더에 서로 다른 공식 `.build` 7개가 생성됐고, 앱의 가이드 가져오기로 단계별 젬과 레벨 구간을 다시 읽었다. 별도로 다운로드한 단일 샘플의 SHA-256은 `1d85500972f6dfa704316e39e6d70dbfff353c6429210245325f72730368ba02`다. Chromium에서는 외부 가이드 38개를 왕복하고 AI 제안 삭제와 마스터 앳 암즈의 세 번째 무기 세트도 확인했다. [앱에서 내보낸 단일 샘플](../../build-guides-1.0/ranger-deadeye-lightning-arrow-sample.build)

Mac에 설치한 후속 1.0.0 실행 파일의 SHA-256은 `16025d16faed5523a070457a7a3b9ce9b8ea0f570cc2d5437d2635561954e83f`다. 설치 경로에서 앱 식별자와 로컬 서명을 재검증했다. Windows와 Linux의 다운로드 위치는 Tauri의 운영체제별 디렉터리 조회를 사용한다. 이 실행 기록은 macOS에서 측정했다.
