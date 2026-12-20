# PoE2 동반자에 추가할 외부 데이터

2026년 12월 11일 한국 시간 기준. 설치한 앱의 소스 `d601205`를 기준으로 GGG 공개 문서·응답, 앱에 고정된 PoB2 번들, RePoE 덤프를 대조했다. 가장 먼저 적용할 자료는 GGG의 공식 빌드 예제와 패시브 노드별 주입 레시피다. 둘 다 계정이나 새 런타임 네트워크 권한 없이 쓸 수 있다.

구현 후 같은 입력으로 다시 측정한 수치와 재현 명령은 [외부 데이터 검증 기록](evidence/external-data/README.md)에 있다.

## 1. GGG 예제로 .build 호환성 복구

GGG의 Titan Warrior 예제에는 최상위 `passives` 34개, `skills` 4개, `inventory_slots` 9개가 있다. 예제 JSON을 현재 `parseOfficialBuildJson`에 입력하자 이름은 유지됐지만 클래스는 기본값 `Sorceress`, 전직은 `Warrior1`, 레벨 구간은 빈 배열이 됐다. 이를 다시 내보낸 파일에도 세 배열이 없다. 기존 브라우저 테스트는 앱이 만든 파일의 `level_intervals`를 검사하므로 이 문제를 잡지 못한다. 이 재현은 앱의 가져오기·재출력에 관한 것이며 게임 클라이언트가 기존 파일을 어떻게 표시하는지는 별도 검증이 필요하다. [GGG 객체 명세와 예제](https://www.pathofexile.com/developer/docs/game#exampleBuild) · [앱 파서와 직렬화기](../src/engine/buildCalcEngine.ts) · [브라우저 테스트](../scripts/guide-smoke.mjs)

**첫 작업.** 공식 예제를 회귀 테스트 입력으로 사용한다. 패시브 문자열 ID, 젬의 BaseItemTypes ID, 보조젬 연결과 레벨 범위, 장비 칸을 왕복 후 대조한다. 앱에서 이미 만든 구형 가이드도 계속 읽되 새로 내보낼 때 공식 구조를 사용한다. PoB2의 동종 내보내기 구현도 비교할 수 있다. [GGG Build Planner](https://www.pathofexile.com/developer/docs/game#buildplanner) · [PoB2 .build 내보내기 변경](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2432)

## 2. GGG 패시브 트리의 실제 주입 레시피

현재 빌드 화면과 에이전트 명령은 노드 ID와 이름을 해시해 감정 재료 세 개를 만든다. GGG의 0.5.5 원본에는 실제 재료 ID 세 개가 있는 노드가 **875개**다. 원본의 노드 숫자 키와 영문 이름을 앱 트리와 대조하니 **858개가 일치**했고, 나머지 17개 키는 앱 트리에 없었다. 앱의 생성 JSON에서 `recipe`를 보존하는 노드는 0개다. 예를 들어 23630번 Self Immolation에는 `ConcentratedLiquidSuffering → LiquidDespair → ConcentratedLiquidFear`가 이 순서로 기록돼 있다. [고정한 GGG 원본](https://github.com/grindinggear/poe2-skilltree-export/blob/bd87e6512c92b868542eddfb1ba4ea8b6dc2da36/data.json) · [현재 조합 생성 함수](../src/engine/buildTreeExtras.ts) · [앱 트리](../public/data/poe2-tree.json)

**첫 작업.** 빌드 타임에 동일 버전의 노드 키로 결합하고, 재료의 순서와 농도까지 원본 ID로 보존한다. 빌드 화면과 에이전트가 같은 값을 읽게 하고 원본에 없는 조합은 미확인으로 표시한다. 숫자 키와 GGG의 문자열 패시브 ID도 구분해 보존하면 공식 `.build` 변환에 재사용할 수 있다. 조사 당시 GGG 저장소의 최신 커밋 표기는 0.5.5였다. [GGG 트리 커밋](https://github.com/grindinggear/poe2-skilltree-export/commit/bd87e6512c92b868542eddfb1ba4ea8b6dc2da36) · [현재 동기화 스크립트](../scripts/sync-pob2-data.mjs)

## 3. 제작 비용에 GGG 화폐 거래 이력 추가

현재 앱은 poe.ninja와 PoE2Scout로 리그별 시세를 가져온다. GGG에는 OAuth 없이 읽을 수 있는 PoE2 거래소 시간별 집계가 별도로 있다. 12월 10일 09시(KST)에 해당하는 응답에서 **시장 레코드 818개**를 직접 읽었다. 쌍을 이루는 메타데이터 ID, 리그, 양쪽 거래량, 교환비 범위를 구분할 수 있다. 거래량 0인 레코드도 있으므로 레코드 존재만으로 체결 가격을 표시하면 안 된다. 현재 진행 중인 시간대는 제공하지 않는다. [GGG 명세](https://www.pathofexile.com/developer/docs/reference#currencyexchange) · [조회한 원본 시간대](https://web.poecdn.com/api/currency-exchange/poe2/1796860800) · [기존 시세 처리](../src/services/marketRates.ts)

**첫 작업.** 동일 리그의 엑잘·디바인 등 일부 통화 쌍부터 기존 시세와 병행 비교한다. 양쪽 ID와 단위를 고정하고, 거래량 0·누락·오래된 시간대에는 미확인을 유지한다. 제작 비용에는 환산 기준 시각을 표시한다. 고유 아이템 시세와 개별 장비 매물은 기존 경로를 유지한다. [거래 이력의 필드와 커서 규칙](https://www.pathofexile.com/developer/docs/reference#currencyexchange)

## 4. PoB2와 RePoE에서 가져올 다음 후보

- **캠페인 구역과 영구 보상.** 고정된 RePoE `world_areas.json` 448행에는 구역 ID, 연결된 구역, 거점 유무, 레벨, 보스 ID가 있다. 클리어펠 `G1_2`는 거점이 있고 세 구역과 연결된다. 앱 번들에는 `WorldAreas.lua`와 `QuestRewards.lua`가 이미 들어 있으며 후자는 베이라의 냉기 저항 +10%처럼 실제 보상을 제공한다. 1~4막의 수동 작성 자료를 대조하기 좋다. 구버전에서 `act: 6`인 `P1_1`은 막간의 Scorched Farmlands다. 이를 1.0의 6막으로 가져오면 안 된다. 출시판 동선·보스 기믹은 해당 패치 자료가 필요하다. [RePoE 구역](https://github.com/repoe-fork/poe2/blob/4eb0262760c83dde068921479bfa689bb9d576cd/data/world_areas.json) · [PoB2 보상](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/0ed218c5477844352ee8b1465ae895a64245a6e1/src/Data/QuestRewards.lua)
- **젬 추천 보조.** RePoE 젬 레코드 1,191개 중 409개에 비어 있지 않은 `recommended_supports`가 있다. 일반 Spark는 추천 15개이고 동명의 고유 장비 발동 Spark는 14개다. 이름 대신 젬 메타데이터 ID와 부여 스킬 ID를 함께 연결해야 한다. 가이드에서 비어 있는 슬롯에 추천을 표시하되 저자가 실제로 연결한 보조젬과 구분한다. [RePoE 젬 덤프](https://github.com/repoe-fork/poe2/blob/4eb0262760c83dde068921479bfa689bb9d576cd/data/skill_gems.json) · [현재 젬 데이터](../public/data/poe2-gems.json)
- **주얼·플라스크·호신부·지도 옵션.** 설치 번들에서 `ModJewel.lua`, `ModFlask.lua`, `ModCharm.lua`, `ModMap.lua`를 확인했다. 현재 제작 엔진은 주얼·플라스크·호신부를 일반 장비 제작에서 제외한다. 우선 전용 옵션을 읽기 전용 DB에서 검색하게 하고, 이후 종류별 화폐 규칙을 검증한 것부터 시뮬레이션에 연결하는 순서가 적절하다. [PoB2 고정 데이터 목록](https://github.com/Ochichan/PathOfBuilding-PoE2/tree/0ed218c5477844352ee8b1465ae895a64245a6e1/src/Data) · [앱 제작 대상 판정](../src/engine/craftSimEngine.ts)
- **아틀라스 트리.** RePoE의 0.5.5.10 `Atlas.json`에는 패시브 레코드 575개와 루트 7개가 있다. 앱은 별도 수기 트리와 저장 ID를 사용한다. 노드 연결·실제 할당 가능 여부와 기존 선택의 ID 대응을 먼저 비교할 만하다. GGG가 PoE2용 공식 Data Exports에 열거한 트리는 캐릭터 패시브 트리다. 공식 PoE1 아틀라스 데이터를 PoE2용으로 사용할 수 없다. [RePoE Atlas](https://github.com/repoe-fork/poe2/blob/4eb0262760c83dde068921479bfa689bb9d576cd/data/passive_skill_trees/Atlas.json) · [GGG Data Exports](https://www.pathofexile.com/developer/docs/data) · [앱 아틀라스](../src/data/poe2AtlasTree.ts)
- **PoB2 계산 수정.** 설치 버전의 포크 핀은 이미 상위 프로젝트 v0.24.0의 변경을 포함한다. 조사 시점 상위 `dev`는 앱 핀보다 18커밋 앞서 있었다. 흡수 계산, 냉각 중복·보스 감속, 고유 주얼 태그 변경부터 현재 앱의 계산 결과와 비교할 수 있다. 개발 브랜치 반영과 게임 1.0 데이터 전환은 별도로 검증한다. [앱 핀](../src-tauri/pob2/PIN.json) · [고정 SHA 간 차이](https://github.com/Ochichan/PathOfBuilding-PoE2/compare/0ed218c5477844352ee8b1465ae895a64245a6e1...PathOfBuildingCommunity:8909711e5eb8ff5fd212d4787eb84cf1f380eb1c) · [상위 릴리스](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases/tag/v0.24.0)

## 제작 확률과 API 이용 조건

앱의 일반 장비 옵션 ID **2,550개 모두** RePoE 0.5.5.10과 매칭됐다. 각 옵션에서 순서가 있는 `(태그, 가중치)` 목록을 비교하니 2,550개 전부 동일했고 값은 0·1뿐이었다. 별도 `generation_weights`도 이 표본에서는 모두 비어 있었다. 이 덤프를 다시 받아도 티어별 실제 등장 확률을 복원할 수 없다. 시뮬레이터의 성공률과 기대 비용에는 추정 표시를 유지하는 것이 맞다. [RePoE 원본](https://github.com/repoe-fork/poe2/blob/4eb0262760c83dde068921479bfa689bb9d576cd/data/mods.json) · [앱 제작 DB](../public/data/poe2-craft-db.json) · [현재 추정식](../src/engine/craftSimEngine.ts)

공식 캐릭터 가져오기는 PoE2 `account:characters`와 사용자 동의가 필요한 후보다. 조사 시점 GGG는 신규 OAuth 클라이언트 등록을 중단한 상태였으며, 인증이 필요한 API는 이번에 실호출하지 않았다. 기존 카카오 Trade2 수집 경로와 커뮤니티 덤프는 GGG가 문서로 지원하는 API와 구분한다. PoB2 번들의 라이선스 고지를 유지하고, RePoE 저장소에서 별도 배포 라이선스를 확인하지 못했으므로 데이터를 새로 동봉하는 경우 게임 데이터의 재배포 조건을 따로 확인한다. [GGG 개발자 정책·등록 현황](https://www.pathofexile.com/developer/docs) · [캐릭터 API](https://www.pathofexile.com/developer/docs/reference#characters) · [PoB2 번들 고지](../src-tauri/pob2/NOTICE.md) · [RePoE 고정 저장소](https://github.com/repoe-fork/poe2/tree/4eb0262760c83dde068921479bfa689bb9d576cd)
