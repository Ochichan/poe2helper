# 1.0 가이드·거래 이력·통합 DB 갱신

2026년 12월 13일 한국 시간 16시 32분에 [ExileData 배포 목록](https://data.exiledata.dev/index.json)에서 확인한 버전은 1.0.0.3.3이다. [주 ZIP](https://data.exiledata.dev/poe2/1.0.0.3.3/poe2-1.0.0.3.3.zip)의 988개 파일은 [매니페스트](https://data.exiledata.dev/poe2/1.0.0.3.3/manifest.json)의 각 압축용 JSON 해시와 일치했다. 별도 트리 ZIP은 이번 갱신 대상에서 제외했다. 기존 0.5 PoB2 계산 번들과 1.0 주 타격·주문 계수의 검증 범위는 유지했다.

## 사용자에게 달라지는 점

- **빌드 가이드**에서 1.0 젬 원본의 추천 순서를 사용한다. 기존 추천표를 1.0의 주 젬 아이템 ID로 중복 제거하면 378종이다. 새 표는 569종을 제공한다. 젬 아이템 ID와 부여 스킬 ID가 서로 일치하고, 보조젬이 앱의 보조 효과 하나에만 대응할 때 추천한다. 내부용 표시가 있는 젬과 여러 발동 효과 중 하나를 골라야 하는 보조젬은 제외했다. 다중 스킬 젬은 젬 단위의 추천을 공유한다. 회오리바람에 포악함 I를 이미 연결하면 나머지 12개가 보이고 빌드에는 포악함 I만 저장된다.
- **GGG 시간별 거래 이력**에서 베이스와 [카카오 정적 사전](../../../public/data/poe2-kakao-static-ko.json) 양쪽에 영문명이 한 번씩 나타나는 751개 ID에 한글 이름을 연결했다. [12월 13일 15시~16시 한국 시간 집계](https://web.poecdn.com/api/currency-exchange/poe2/1797141600)에서 일반 Conquerors of Wraeclast 리그의 엑잘 직접 거래 쌍 중 양쪽 거래량이 양수인 품목은 555개였다. 앱에서 실제 응답을 읽은 결과 514개를 표시할 수 있었고 이 중 기존 제작 화폐는 120개였다. 나머지 41개는 매칭이 확실하지 않아 표시하지 않는다. 이 수치는 한 시간의 표본이다. [공식 집계 규칙](https://www.pathofexile.com/developer/docs/reference#currencyexchange)
- **암살자 코인**은 ExileData에서 설명이 있는 319개와 [PoB2 코인 표](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/868135ae474ee4014a32e3bd6a4a1d7a6e1ad4e9/src/Data/ModAssassinCoin.lua)의 ID·접두/접미·요구 레벨을 대조했다. 현행 거래 사전과 모든 명시적 옵션 해시가 연결되는 238개 중 영문 문구와 수치 위치까지 일치한 233개에 한글 검색 문구를 붙였다. 수치 범위는 원문에 표시한다. 장착 계산과 제작 후보에는 포함하지 않는다.
- **엔드게임 구역**은 구역 ID와 보스 ID를 연결했다. 목표 또는 보스가 있는 219행 중 내부용 보스만 있는 2행을 제외했다. 217개 구역 중 168개에 보스 이름, 58개에 목표가 있으며 두 항목이 겹치는 구역도 있다. 한글 목표는 영문 목표 18종을 요약 번역했다. 같은 이름의 구역은 ID로 구분한다.
- **재련**은 1.0.0.2와 1.0.0.3.3의 장비 베이스·옵션 풀·옵션 원본을 비교했다. 차이는 갑옷 접미 3개의 순서 있는 태그 목록 앞에 추가된 방패·집중구 제외 조건이다. 1,852개 베이스에서 엘드라 후보 조합이 4,577개에서 4,235개로 줄었다. 나머지 세 약병의 조합은 동일하다. 원본의 0과 1은 자격 판단에만 사용한다.

## 재현

[동기화 스크립트](../../../scripts/sync-release-readiness.mjs)는 ZIP과 매니페스트, PoB2 코인 파일의 SHA-256을 고정한다. [추출기](../../../scripts/launch-supplements.mjs)는 Lua 파일을 실행하지 않고 표의 필드만 읽는다. [ExileData는 최근 두 패치만 유지](https://docs.exiledata.dev/datasets)하므로 고정 주소가 만료되면 같은 해시의 보관본이 필요하다. 다음 명령은 저장소 루트에서 실행하며 마지막의 `--verify`를 빼면 결과를 다시 생성한다.

```sh
node scripts/sync-release-readiness.mjs --craft-only \
  --craft-archive poe2-1.0.0.3.3.zip --craft-manifest manifest.json \
  --coin-data ModAssassinCoin.lua --verify
python3 scripts/verify-release-craft-hotfix.py /path/to/1.0.0.2/hotfix-raw poe2-1.0.0.3.3.zip
```

두 번째 명령은 기존에 해시를 확인한 GGG 1.0.0.2 DAT와 템플릿을 기준으로, 새 ZIP에서 확인한 세 가지 제외 규칙을 반영해 대조한다. 1.0.0.3.3의 GGG DAT는 직접 대조하지 않았다. [ExileData는 커뮤니티 추출 자료이며 게임 데이터 권리는 GGG에 있다.](https://docs.exiledata.dev/sources#game-data-ownership)
