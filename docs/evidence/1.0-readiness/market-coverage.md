# 1.0 거래 시세 범위

GGG의 2026-12-14 05:00–06:00 KST 집계(시간 키 `1797192000`)에서 정복자 리그의 양방향 거래량이 양수인 엑잘 직접 거래는 586개다. 수첩 거래 이력에서 이름을 확인할 수 있는 품목은 539개에서 556개로 늘었고, 제작 원가 허용 목록의 집계는 123개다.

재련 재료 17개의 ID 및 영문명은 [ExileData 1.0.0.3.3 base_items](https://data.exiledata.dev/poe2/1.0.0.3.3/base_items.min.json), 한국어명은 저장소의 `scripts/data/release-client-names-ko.json`에서 대조했다. Crimson Copper의 거래 ID는 `ConquerorsReforgeWeaponModTier`다. 같은 이름을 가진 `ConquerorsReforgeWeaponLowQuest` 및 `Metadata/Items/QuestItems/Gallows/Conquerors/CrimsonIron`은 등록에서 제외했다.

```sh
curl -fsSL https://web.poecdn.com/api/currency-exchange/poe2/1797192000 -o /tmp/wl-exchange-1797192000.json
WL_EXCHANGE_SAMPLE=/tmp/wl-exchange-1797192000.json npm test -- tests/gggExchange.test.ts
```

[poe.ninja 공개 이코노미 API](https://poe.ninja/docs/api)에서 재련 재료·피 약병 17행, 베리시움 24행(합금 13종 포함), 고유 서판 9행, 고유 성역 유물 5행, 선구자 서판 23행(8가지 이름 및 일반·마법·희귀 등급)을 확인했다. 재련 재료는 기존 화폐 시세 갱신에 포함하고, 나머지는 시세 화면에서 추가 조회할 때 가져온다. 조회 결과는 선택 리그와 추가 조회 여부에 따라 기존 캐시 유효 기간을 적용한다. 보관함 매물 추정값과 거래소 집계는 출처를 각 행에 표시하고, 추가 카테고리 값은 제작 원가 입력에서 제외한다.
