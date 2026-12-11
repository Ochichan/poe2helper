# Mac 설치본에서 재현한 PoE 2 1.0.0.1 검증

CrossOver의 카카오 PoE 2 설치 폴더에 있는 154,000,386,818바이트의 `Content.ggpk`를 읽었다. 별도의 CrossOver 병에서 PoB가 문서화한 Windows 추출 도구를 실행했고, 같은 Mac에서 ARM64 GGPK Explorer와 LuaJIT를 실행했다. 로컬 DAT 1,105개와 GGPK Explorer 산출물 1,793개가 각각 공식 패치 CDN에서 독립 추출한 파일과 바이트 단위로 일치했다. [도구와 파일 해시](local-export.json) · [PoB2 추출 지침](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/8522a8184509b53a9813fe296f57e9b6875925e1/CONTRIBUTING.md) · [Windows 추출 도구](https://github.com/zao/ooz/releases/tag/v0.2.4)

| 재현된 문제 | 수정과 확인 |
| --- | --- |
| 젬·스킬 추출 중 빈 행 참조 | PoB의 스키마 생성기와 1.0 DAT 레이아웃을 사용했다. 현재 클라이언트의 효과 ID 1,617개로 목록을 재생성했다. [사용한 스키마 생성기](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2654) |
| 세트 III XML에서 전직이 소서리스로 바뀜 | 1.0 트리에서 별도로 만든 10개 클래스의 ID 표로 읽고 쓴다. 27개 전직, 무기 세트 허용 마스크 8개, 같은 이름인 Spark의 정확한 스킬·젬 ID를 테스트했다. [전직·장비 왕복 테스트](../../../tests/thirdWeaponSet.test.ts) |
| 함정 무기가 비어 네이티브 호출 48개 실패 | 클라이언트의 새 아이템 템플릿 경로와 무기 클래스 `TrapTool`을 사용했다. 기본 함정 한도 5는 `GameConstants.TrapBaseLimit`에서 읽는다. 실제 Bladed Trap 장착 시 Null Trap의 투척은 명중 피해 0, 발동 부분은 이 조건에서 평균 명중 피해 135.379104였다. |
| 소환수 명령 연관 호출 15개 실패 | 11개 명령 버튼에는 플레이어 자신의 피해 스탯셋이 없다. 빈 비활성 스탯셋으로 명령 버튼을 로드하고 하수인 피해를 플레이어에게 붙이지 않는다. 두 보조 젬의 검사용 연결 대상도 실제 호환 스킬로 교체했다. [네이티브 호출별 결과](runtime-coverage-probe.json) |
| 구형 무기·방패 소켓 수와 1.0 불일치 | 게임 아이템 템플릿에서 소켓 수와 상속을 읽었다. 주·보조 장비 720종의 이름·종류·기본 소켓 수를 독립 대조했다. 이 중 공격 무기 413종의 물리 최소·최대, 속도, 기본 치명타 확률, 사거리도 일치했다. [장비 재검사 스크립트](../../../scripts/check-pob2-release-bases.py) |

현재 공개 계산 범위는 주무기 물리 피해율 26개(번개 화살 주 투사체 포함), 그 밖의 주 공격 배율을 합친 총 211개 스킬이다. 네이티브 시험에서 젬 1,332개와 전직 27개를 선택하고 실행한 결과와 캐릭터 전체 수치의 정확성은 별도 검증 대상이다. 소환수 본체의 행동, 조건부 패시브, 복수 무기 공격 순서, 번개 화살의 연쇄 광선 등은 전체 캐릭터 DPS의 출시 판정에 남아 있다. 날짜가 기록된 기존 `runtime-coverage.json`은 25개였던 당시의 census다. [현재 수치 지원 범위](weapon-rate.md) · [과거 무기·젬·전직 조합 판정 결과](runtime-coverage.json)

## 재현

1. `bun_extract_file.exe extract-files --regex`로 `data/balance/.*\.datc64`, `data/statdescriptions/.*\.csd`, `metadata/items/.*\.it`를 추출한다. `metadata/characters/character.ot`와 `metadata/monsters/monster.ot`도 추출한다. `ggpk-explorer export-pob --poe2 --flat --ggpk <Content.ggpk> --schema <schema.json> --out <flat-data>`로 대조 자료를 만든다.
2. 아래 명령에서 `POB`는 고정된 PoB 소스 디렉터리, `EXPORTER`는 PR 2654의 `src/Export`, `RAW`는 추출 루트, `FLAT`은 비교 자료, `RELEASE_SKILLS`는 고정 ExileData의 `skills.min.json`이다. `LUA_OUT`과 `HOST`에는 새 출력 경로를 지정한다. 입력 해시는 [검증 기록](local-export.json)에 있다.

```sh
python3 scripts/rehearse-local-pob-export.py --source "$POB" --exporter "$EXPORTER" \
  --schema "$SCHEMA" --tables "$RAW/data/balance" --pob-data "$FLAT" \
  --raw-files "$RAW" --actor-files "$RAW" --output "$LUA_OUT"
python3 scripts/prepare-pob2-release-host.py --source "$POB" --generated "$LUA_OUT" \
  --tables "$RAW/data/balance" --pob-data "$FLAT" --output "$HOST"
python3 scripts/check-pob2-release-bases.py --source "$POB" --generated "$LUA_OUT" --pob-data "$FLAT"
node scripts/sync-pob2-release-identities.mjs --source "$POB" --generated "$LUA_OUT" --verify
node scripts/audit-pob2-release-coverage.mjs --native-data "$FLAT" --pob-source "$POB" \
  --release-skills "$RELEASE_SKILLS" --verify
node scripts/probe-pob2-release-coverage.mjs --host-root "$HOST" --native-data "$FLAT" --verify
luajit scripts/fixtures/pob2-release-mechanics-proof.lua scripts/fixtures/pob2-release-mechanics.lua "$LUA_OUT/src/Data"
POB2_1_0_QA_SRC="$HOST" npx vitest run tests/pob2XmlCodecNative10.test.ts tests/thirdWeaponSet.test.ts
```
