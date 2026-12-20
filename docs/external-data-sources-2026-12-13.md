# 출시 후 추가할 PoE 2 외부 자료

> 이후 [PR #54](https://github.com/Ochichan/poe2helper/pull/54)에서 1.0 보조젬 추천과 한국어 거래 이력을 확장했다. 아래 수치와 제안은 반영 전 조사 기록이다.

2026년 12월 13일 한국 시간 기준으로 [main 044bba3](https://github.com/Ochichan/poe2helper/tree/044bba342c1a373860a00caa9f67a882a54da704)을 대조했다. **첫 적용은 1.0 가이드의 보조젬 추천, 다음은 GGG 거래 이력의 한국어 품목 확장**을 권한다. 둘 다 기존 화면에서 쓸 수 있고 새 API 호출이 필요 없다. 아래 수치는 원본과 저장소를 대조한 결과이며 앱에 반영한 건수는 아니다.

## 1. 보조젬 추천을 1.0용으로 분리

[추천 생성기](../scripts/sync-external-indices.mjs)는 구버전 RePoE와 PoB2를 사용하고, [가이드](../src/engine/guideRecommendations.ts)는 두 버전에서 추천표 하나를 읽는다. [1.0 젬 목록](https://github.com/Ochichan/poe2helper/blob/044bba342c1a373860a00caa9f67a882a54da704/public/data/pob2/1_0/poe2-gems.json)의 한글 이름과 [ExileData 젬 원본](https://data.exiledata.dev/poe2/1.0.0.2.8/skill_gems.min.json)의 추천 순서를 조합하면 회오리바람에는 포악함 I, 범위 확대 I, 기세가 먼저 나온다. 회오리바람과 칼날 소용돌이는 현재 추천이 비어 있고, 각각 13개씩 연결할 수 있다.

- **바로 검토할 127종**은 주 젬과 보조젬 모두 부여 스킬이 하나인 경우로 제한한 신규 젬 수다. 기존 추천을 대체할 때는 다중 스킬 젬의 추천이 사라지지 않도록 버전별 표를 따로 둔다.
- **최대 193종**은 주 젬의 여러 스킬을 같은 젬으로 묶고, 보조젬은 앱에서 한 스킬로만 대응되는 경우까지 포함한 신규 후보 수다. 기존 378종과 합쳐 571종이다. 다중 스킬의 개별 효과마다 추천이 유효한지는 추가 확인이 필요하다.
- 재현 시 기존 [추천표](../src/data/recommendedSupports.json)에서 1.0 액티브와 보조 ID가 모두 남는 행을 추린다. 새 표는 출시 상태인 active·spirit 젬의 `recommended_supports`를 순서대로 읽고, `guideGemIds`와 `grants_skills`가 양방향으로 일치하는지 확인한다. 두 표 모두 주 젬 메타데이터 ID로 중복을 제거한다. 회오리바람의 Blade Eruption과 Catalysing Elements는 보조 효과와 발동 효과가 함께 있어 보류했다. 추천은 저자가 연결한 젬 및 내보내기와 계속 분리한다.

## 2. 공식 거래 이력에서 한국어로 찾을 수 있는 품목 확대

[GGG 시간별 집계](https://web.poecdn.com/api/currency-exchange/poe2/1797087600)에서 12월 13일 00시부터 01시까지 한국 시간, 일반 Conquerors of Wraeclast 리그만 골랐다. 엑잘이 한쪽인 쌍 중 양쪽 거래량이 모두 양수인 444종에서 [제작용 사전](../src/data/exchangeCurrencyIds.json)이 인식하는 품목은 116종이다. [거래 이력 처리기](../src/services/gggExchange.ts)는 사전에 없는 ID를 건너뛴다. 이 집계는 해당 한 시간의 표본이며 다른 시세 제공자의 지원 범위는 포함하지 않는다.

나머지 328종 중 **294종**은 [베이스 원본](https://data.exiledata.dev/poe2/1.0.0.2.8/base_items.min.json)과 [앱의 카카오 사전](../public/data/poe2-kakao-static-ko.json) 양쪽에서 영문명이 각각 한 번만 나오고 한국어 이름이 있다. 상위·완벽한 쥬얼러 오브, 상위 철 룬, 세공사의 프리즘 등이 포함된다. 첫 적용은 젬 홈 확장과 품질 재료부터 권한다. 이름 대조는 후보 선별에 쓰고 저장 키는 GGG 메타데이터 ID로 유지한다. 시세 조회 목록과 제작 원가 적용 목록도 분리한다. [GGG 집계 명세](https://www.pathofexile.com/developer/docs/reference#currencyexchange)

## 3. 암살자 코인 옵션 검색

[ExileData 옵션](https://data.exiledata.dev/poe2/1.0.0.2.8/mods.min.json)의 `assassin_coin` 353행 중 설명이 있는 319행이 [PoB2 코인 표](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/3a815eba6c5cf38433e148e19cd2fc90b2a5112b/src/Data/ModAssassinCoin.lua)와 ID·접두/접미·요구 레벨까지 일치했다. **238행**은 PoB2의 모든 거래 해시가 [현행 한글 거래 사전](https://github.com/Ochichan/poe2helper/blob/044bba342c1a373860a00caa9f67a882a54da704/public/data/poe2-kakao-stats-ko-current.json)의 `explicit.stat_번호`에 연결된다. 번역 문구와 수치 범위는 별도로 확인해야 한다.

[기존 암살자 설명](https://github.com/Ochichan/poe2helper/blob/044bba342c1a373860a00caa9f67a882a54da704/src/data/cheatsheetData.ts)에서 옵션을 검색하는 용도로 시작할 수 있다. 설명 없는 34행은 숨기고, 장착 효과 계산은 [PoB2의 코인 처리](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/65d40e46e53487b3c7102f4143c52dd843eb1c9b)와 대조한 뒤 연결한다.

## 4. 지도 목표와 보스, 계산기 검증에 쓸 자료

- **지도 안내**에 쓸 [엔드게임 표](https://data.exiledata.dev/poe2/1.0.0.2.8/endgame_maps.min.json) 238행이 모두 [구역 표](https://data.exiledata.dev/poe2/1.0.0.2.8/world_areas.min.json)와 ID로 연결된다. 목표 문구가 있는 행은 58개, 보스 ID를 [몬스터 이름](https://data.exiledata.dev/poe2/1.0.0.2.8/monsters.min.json)까지 연결할 수 있는 행은 170개다. 예를 들어 Lost Towers는 선대의 신호기 활성화 목표와 Chetza가 연결된다. 마을·은신처도 섞여 있어 238개를 플레이 가능한 지도 수로 표시하면 안 된다.
- **지휘관 주둔**에 관한 [게임 상수](https://data.exiledata.dev/poe2/1.0.0.2.8/game_constants.min.json)에 `ConquerorsCommanderStationingSupplyCost = 20000`이 있다. 주둔과 파견을 구분하고 실제 소모 단위를 확인할 때까지 [파견 장부](../src/data/conquestData.ts)의 골드 기본값으로 쓰지 않는다.
- **계산기 검증**에는 [기존 측정](https://github.com/Ochichan/poe2helper/blob/044bba342c1a373860a00caa9f67a882a54da704/docs/evidence/1.0-readiness/independent-dps.md) 이후 [PoB2 dev의 변경 13건](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/compare/dcfa74d121b8c4763270b2524bf000428176a774...3a815eba6c5cf38433e148e19cd2fc90b2a5112b) 중 [공격 판정](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/3d33c90474dce4663e40158cad2a9b1b8029fca6), [새 방패의 룬](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/b8ba1f1e02c63f31b27389251e805438e74cecd3), [발동 스킬](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/76a451c47424c483ed5efb1e90d8ce1db524119a)을 우선 대조한다. 이번 조사에서 새 엔진으로 DPS를 재실행하지 않았다.

## 검증 범위와 원본 보관

[ExileData 배포 목록](https://data.exiledata.dev/index.json)에서 1.0.0.2.8 [주 ZIP](https://data.exiledata.dev/poe2/1.0.0.2.8/poe2-1.0.0.2.8.zip)과 [매니페스트](https://data.exiledata.dev/poe2/1.0.0.2.8/manifest.json)를 받아 압축 내부 988개 파일의 SHA-256을 모두 확인했다. 별도 PoB 트리 ZIP은 제외했다. [앱 런타임 기준](https://github.com/Ochichan/poe2helper/blob/044bba342c1a373860a00caa9f67a882a54da704/public/data/pob2/1_0/runtime-manifest.json)인 1.0.0.1과 바이트가 다른 파일은 23개다. 젬 원본에서는 아이콘 경로 하나만 바뀌어 추천 정보는 기존 캐시에서도 얻을 수 있다. [혈흔 접미](https://github.com/Ochichan/poe2helper/blob/044bba342c1a373860a00caa9f67a882a54da704/src/data/bloodforgedSuffixes.json) 70개의 ID·레벨·문구·등장 가중치는 새 자료와 일치했다.

- 주 ZIP SHA-256은 `7793d446bfd9e4e67afef883bdffec2358a4d5195af72d0a88848df147f726a1`이다.
- GGG 시간별 응답 SHA-256은 `390d6b9645b702366c7d6aa55da9571db35758fb32d61f6cf11961890f1a8a4b`다.

[ExileData는 최신 두 패치만 보관](https://docs.exiledata.dev/datasets)하므로 버전 주소도 만료된다. [게임 데이터 권리 안내](https://docs.exiledata.dev/sources#game-data-ownership)와 [GGG 공식 제공 범위](https://www.pathofexile.com/developer/docs/data)를 구분하고, 재배포 조건을 확인한 항목만 동봉한다. 이번 기록에는 원본 데이터와 실행 코드를 추가하지 않았다.
