# 패시브 추천과 시뮬레이터 검증

기준은 [main 6e89be0](https://github.com/Ochichan/poe2helper/commit/6e89be0df7269ff982d51e39ab426c14bf5328e6)이다. 수첩이 어떤 후보를 보여 주는지, PoB2가 어떤 수치를 계산하는지를 구분해 검사했다. 채팅에 나온 원본 빌드는 확보하지 못했다.

## 1. 잘못된 딜 추천 재현

| 입력 | 변경 전 | 변경 후 |
|---|---|---|
| 0.5 예제, DPS 후보 상한 6,000 | 후보 762개 중 DPS 증가율이 0 이하인 노드 66개 | 후보 696개 중 0개 |
| 같은 예제에서 스킬을 비우고 상위 5개 조회 | DPS가 그대로인 방어 노드 5개를 딜 추천으로 반환 | 딜 추천 0개, 유효 생명력 추천 5개 |
| 1.0 AI 도구에 CI의 EHP +10%, DPS 변화 없음 응답을 제공 | CI를 검증된 딜 추천으로 반환 | EHP에서만 추천. DPS가 양수인 대조군은 딜 추천에 유지 |
| 1.0 전쟁의 교훈 #635, 선택 효과 19993, 같은 위치의 네 후보 | 36093, 52449, 40578, 2349 모두 계산 후보 | 선택한 40578만 계산 후보 |

AI 행은 모의 응답으로 정렬 로직을 격리했다. 나머지 행은 저장소의 트리 데이터로 계산했다. [측정 JSON](ranks.json)에는 별도로 노드 미배정 90레벨 인퍼널리스트의 연쇄 번개를 내장 LuaJIT에서 계산한 대조군도 있다. CI 단독 미리보기 전후의 빌드 수치가 달라지지 않았는지 검사한다.

저장소 루트에서 Node, npm, LuaJIT를 사용한다. `--before`는 기준 커밋의 엔진 소스만 Git에서 읽고 입력 데이터와 의존성은 현재 버전으로 고정한다. 기준 커밋이 없는 얕은 복제에서는 플래그 없이 수정 후 조건만 검증할 수 있다.

```sh
npm ci
node scripts/verify-passive-ranks.mjs --before
npx vitest run tests/aiWeaponSets.test.tsx tests/pob2EngineParity.test.ts tests/passiveSearch.test.ts tests/passiveSimulation.test.tsx
```

수정 전 실패를 확인하려면 아래처럼 임시 디렉터리에서 기준 소스에 새 테스트 두 개만 이식한다. 두 테스트가 모두 실패하는 것이 예상 결과다. 현재 브랜치에서 같은 테스트를 실행하면 둘 다 통과한다.

```sh
base=$(mktemp -d)
git archive 6e89be0 src tests package.json tsconfig.json vite.config.ts | tar -x -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
ln -s "$PWD/public" "$base/public"
cp tests/aiWeaponSets.test.tsx tests/pob2EngineParity.test.ts "$base/tests/"
(cd "$base" && npx vitest run tests/aiWeaponSets.test.tsx tests/pob2EngineParity.test.ts -t 'only recommends|keeps defence-only')
npx vitest run tests/aiWeaponSets.test.tsx tests/pob2EngineParity.test.ts -t 'only recommends|keeps defence-only'
```

## 2. 같은 CI에서 경로 능력치만 바꿔 보기

새 브라우저 프로필의 기본 1.0 소서리스 아크 스타터를 사용했다. 저장된 캐릭터와 장비가 다르면 숫자도 달라진다.

1. 내 빌드 → 패시브 트리에서 `CI`를 검색하고 Enter를 누른다. 노드 상세의 **이 노드 시뮬레이션**을 누른다. 내 빌드 → 시뮬레이터에서도 `#56349`를 검색할 수 있다.
2. 경로 10개 중 능력치 9곳을 지능 +5로 두고 **배정 시뮬레이션**을 누른다.
3. 힘 +5로 바꾼다. 직전 결과가 사라지는지 확인한 뒤 다시 계산한다.
4. 이미 배정된 `#55180`을 검색해 **해제 시뮬레이션**을 누른다. 연결이 끊기는 노드를 포함해 5개가 해제되고 경로 전체의 주력 DPS가 77.04 감소한다. 원본의 배정은 유지된다.

| 선택 | 현재 주력 DPS | CI 단독 증감 | 경로 전체 증감 | 변경 후 주력 DPS | 생명력 |
|---|---:|---:|---:|---:|---:|
| [지능 +5 × 9](ci-int.png) | 4,133.57 | 0 | +129.62 | 4,263.20 | 1,884 → 1 |
| [힘 +5 × 9](ci-str.png) | 4,133.57 | 0 | 0 | 4,133.57 | 1,884 → 1 |

수치는 각 열을 독립적으로 반올림했다. 경로 전체에는 목표 노드도 들어가므로 두 증감 열을 더하지 않는다. 합산 DPS는 선택된 합산값이 없어 ‘—’로 표시됐다. 이 예제는 변경 전후에 미계산 옵션이 각각 2개 있다. 게임 실측과의 일치는 확인하지 않았다.

두 화면은 웹 WASM에서 촬영했다. [LuaJIT 회귀 테스트](../../../tests/passiveSimulation.test.tsx)는 같은 입력으로 각 경로를 XML로 다시 불러와 단독 효과, 경로 변화량, 생명력, 원본 복귀를 검사한다. 새 빌드가 장식용 아이콘 #6588을 거쳐 #60269를 배정하던 문제도 확인했다. 변경 후에는 시작 경로가 장식용 아이콘을 건너뛴다. 기존 저장본은 수정하지 않으며, 비교 전후에 요청한 패시브가 엔진에서 누락되거나 소속이 다르면 비교를 중단한다.
