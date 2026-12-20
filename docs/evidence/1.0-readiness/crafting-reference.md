# 1.0 제작 검색 자료

정복자 리그, 탐험, 환영 치트시트에서 베리시움 합금의 장비 부위별 속성과 액체 감정의 주얼별 속성을 찾을 수 있습니다. 재료명, 장비 부위, 영문 효과 문구와 일부 한국어 효과 용어를 함께 검색할 수 있습니다. 환영 탭에서는 액체 감정 목록이 먼저 열립니다. 액체 감정은 일반 주얼과 시간에 갇힌 주얼을 구별해 표시합니다.

효과 문구와 수치 범위는 ExileData 원본을 사용합니다. 검색 범위는 합금과 주얼의 속성 표이며, 일반 에센스 확률 및 목걸이 주입은 각각 별도 기능입니다. 표는 획득률, 옵션 수치별 확률, DPS를 산출하지 않습니다.

[ExileData 1.0.0.3.3 아카이브](https://data.exiledata.dev/poe2/1.0.0.3.3/poe2-1.0.0.3.3.zip)의 SHA-256은 `97077cd5037ab1e3c96ed29e5b99525c4381fe57fd93fc37e5b46a094256ab88`입니다. 생성기는 `essences.min.json`, `liquid_emotions.min.json`, `mods.min.json`과 저장소의 한국어·영어 재료명 표 `exchangeItems10.json`을 사용합니다. 이름 표와 ID가 일치하는 출시 재료는 합금 13종(옵션 47개, 장비 부위 연결 137개)과 액체 감정 26종(비어 있지 않은 주얼 조합 84개, 속성 참조 96개, 고유 속성 ID 69개)입니다.

내려받은 ZIP을 지정해 로컬에서 생성하거나 검증합니다. 앱에 포함되는 자료는 생성된 JSON이며 앱 사용 중에는 아카이브를 다운로드하지 않습니다.

```sh
python3 scripts/generate-crafting-reference.py /path/to/poe2-1.0.0.3.3.zip
python3 scripts/generate-crafting-reference.py /path/to/poe2-1.0.0.3.3.zip --verify
```
