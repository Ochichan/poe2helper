# 캠페인 1.0 구역 대조

기본 테스트는 앱의 5·6장 구역 26개에서 영문 이름과 한국어 이름이 같은 가이드로 연결되고 장과 내부 구역 ID가 일치하는지 확인한다. 앱과 기본 테스트에 외부 퀘스트 파일을 포함하지 않는다.

별도 검산에는 [ExilePact2의 고정본](https://github.com/S-Borkowski/ExilePact2/blob/2b7dce47dbf2bd51421f96b90f7a676cf2654c56/apps/quest-tracker/data/quests.json)을 사용했다. [이용 조건](https://github.com/S-Borkowski/ExilePact2/blob/2b7dce47dbf2bd51421f96b90f7a676cf2654c56/LICENSE.md)을 확인하고 로컬 파일을 지정하면 SHA-256을 먼저 확인한다. 파일은 저장소 밖에 둔다.

```sh
WL_QUEST_REFERENCE=/path/to/quests.json npx vitest run tests/campaignReleaseReference.test.ts
```

- 참조 파일은 게임 버전 1.0.0, 퀘스트 96개, 구역 102개다. 100개 구역은 ID와 장, 영문 이름이 일치한다. 외부 표에서 2장 드레드노트를 나눈 `G2_12_1`, `G2_12_2`에는 임의로 내부 ID를 대응시키지 않는다.
- 5·6장의 구역 ID 집합은 26개 모두 일치한다. 퀘스트 17개 중 11개에 기재된 구역 참조 41건은 모두 해당 장에 속한다. 나머지 6개에는 구역 정보가 없다. 구역 진입만으로 퀘스트 완료나 보상 수령을 추론하지 않는다.
