# 무기 세트별 패시브 트리와 AI 빌드 설계

## 구현 후 확인한 결과

세트 I/II의 편집·저장·상담원 제안과 승인을 같은 포인트 규칙으로 연결했다. 아래 실험은 동봉된 PoB2 커밋 `8909711e`와 트리 `0_5`에서 검증했다. 1.0 세트 III가 들어 있는 캐릭터와 트리는 소속을 보존하고 정밀 검산의 지원 범위를 표시한다.

| 시험 | 관측한 결과 |
|---|---|
| 타이탄 Leap Slam | II에 6노드를 추가하면 II의 힘 165→175, EHP 2,102.73→2,125.56이다. I의 DPS 51.00, EHP 2,177.11은 그대로였다. 각 실행에서 Lua가 실제 채택한 소속·스킬 ID·무기 세트를 검사한다. |
| 위치헌터 Weapon Master | PoB에 II 전용 28개를 입력해 28개 전부가 II 소속으로 로드되는 것을 확인했다. |
| 브라우저 트리 | 실제 캔버스의 두 색, I/II 필터, 편집 소속과 계산 무기의 독립, 공식 가이드의 I 3개·II 6개, 키보드 환불 후 재실행을 확인했다. |
| 오프라인 상담원 | «무기 I는 그대로 두고 II만 DPS 우선으로 24포인트 이내에서 강화» 요청으로 제안을 만들고 승인했다. 새로고침 후 공용·I가 그대로이고 II에 전용 노드가 생겼다. 후보는 제한 탐색 결과이며 기기별 탐색 시간에 따라 달라질 수 있다. |

![타이탄의 금색 공용 경로에서 갈라지는 빨간 I와 초록 II](screenshots/weapon-set-passives.png)

재현은 `npm ci && npm run build` 후 아래 명령으로 실행한다. 브라우저 실행기에는 로컬 Playwright 설치와 Chromium이 필요하다. `PLAYWRIGHT_MODULE`과 `CHROMIUM_PATH`로 설치 경로를 지정할 수 있다. LuaJIT이 있으면 첫 명령에 실제 엔진 테스트가 포함된다.

```sh
npx vitest run tests/weaponSetPlanner.test.ts tests/passiveAllocationPlanner.test.ts tests/aiWeaponSets.test.tsx
node scripts/weapon-set-tree-smoke.mjs
node scripts/weapon-set-coach-smoke.mjs
```

[실제 엔진 시험](../tests/weaponSetPlanner.test.ts) · [트리 브라우저 시험](../scripts/weapon-set-tree-smoke.mjs) · [상담원 승인 시험](../scripts/weapon-set-coach-smoke.mjs)

## 구현 전 조사

2026년 12월 11일 KST. 레이클라스트 수첩 커밋 `118c11d`, 앱 트리 `0_5`(4,892노드), 내장 PoB2 커밋 `8909711e`, GGG의 1.0.0 미리보기 트리 `73854d1d`를 조사했다. 로컬 앱 함수와 동봉된 Lua 엔진으로 아래 예제를 실행했다. 실제 게임 클라이언트에서의 조작과 외부 LLM 응답은 별도 인수 시험 대상이다. [앱의 PoB 핀](../src-tauri/pob2/PIN.json) · [GGG 1.0 트리](https://github.com/grindinggear/poe2-skilltree-export/commit/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18)

**먼저 고칠 부분은 배정과 계산이다.** 앱에는 이미 공용·무기 I·무기 II 편집, 빨강·초록 연결선, 세트별 장비와 스킬, PoB XML이 있다. 그런데 편집기가 만든 노드 소속이 XML 왕복에서 바뀔 수 있고, AI 최적화는 이미 찍은 전용 노드를 비운 상태에서 후보를 평가한다. 플레이어가 원하는 결과는 «무기 I로 맵을 돌고 II로 보스를 잡는 빌드를 짜 줘»라고 했을 때, 같은 캐릭터가 실제로 찍을 수 있는 두 갈래를 제안하고 각 무기를 들었을 때의 득실을 보여주는 것이다. 아래 내용은 그 기능의 구현 설계다. [트리 UI](../src/views/BuildView.tsx) · [렌더러](../src/engine/passiveTreeRender.ts) · [최적화기](../src/engine/buildOptimizer.ts)

## 1. 무엇을 게임 규칙으로 삼을 것인가

| 항목 | 확인한 동작과 구현 기준 |
|---|---|
| 소속과 색 | 고정 PoB에서 공용은 모드 0, I는 1, II는 2다. 기본 PoB 색은 I 빨강 `#DD0022`, II 초록 `#33FF77`이다. 앱은 이미 같은 순서로 노드에 `#e26d5a`와 `#4fd1a5`를 쓴다. 게임 화면의 정확한 RGB는 측정하지 않았다. [PoB 소속](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Classes/PassiveSpec.lua#L51-L52) · [PoB 렌더링](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Classes/PassiveTreeView.lua#L730-L766) · [팔레트](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Data/Global.lua#L28-L31) |
| 일반 2세트의 포인트 | 유료 일반 노드만 세어 공용 C개, I 전용 A개, II 전용 B개라면 지출은 `C + max(A,B)`다. I 사용 중 효과는 공용+I, II는 공용+II다. 각 전용 개수에도 별도 상한이 있다. 시작점·무료 할당·전직은 각각의 카운터 규칙을 적용한다. [PoB 원시 집계](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Classes/PassiveSpec.lua#L1078-L1104) · [포인트 계산](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Modules/Build.lua#L1027-L1096) |
| 연결과 전환 | 일반 경로에서 공용 노드는 공용 경로로 시작점에 닿아야 한다. I는 공용과 I를, II는 공용과 II를 경유할 수 있다. PoB에서 전용 가지를 경유해 공용 노드를 찍으면 연결에 필요한 기존 가지도 공용으로 전환할 수 있다. 경로와 전환 비용을 함께 미리 보여줘야 한다. [PoB 경로·공용 전환](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Classes/PassiveSpec.lua#L897-L1027) |
| 공용 전용 노드 | 고정 PoB는 핵심노드(키스톤), 주얼 소켓, 소켓을 포함한 노드 및 전직 대상에 공용 소속을 부여한다. 이미 찍은 공용 소켓·키스톤에서 전용 가지를 뻗을 수 있다. 새 전용 경로의 중간에 미할당 키스톤·소켓이 있으면 다른 합법 경로를 찾는다. PoB UI에는 전용 노드에 바로 인접한 새 키스톤·소켓의 배정을 제한하는 추가 검사도 있다. 마지막 검사는 게임 실측과 구분한다. [할당](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Classes/PassiveSpec.lua#L897-L912) · [UI 검사](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Classes/PassiveTreeView.lua#L404-L438) |
| 진행도와 전직 | 고정 PoB의 캠페인 보상은 2점씩 12회다. 이는 해당 버전 완주 기준이다. 1.0 퀘스트 보상표나 초반 캐릭터에게 그대로 적용할 근거는 없다. 위치헌터의 **Weapon Master**는 기존 패시브 100점을 무기 세트 포인트로 전환한다. 앱의 0_5 트리에도 이 노드 `8272`가 있다. 전환분을 전체 일반 포인트에 다시 더하면 과다 배정된다. [고정 버전 보상](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Data/QuestRewards.lua) · [GGG 패치 노트](https://www.pathofexile.com/forum/view-thread/3826682) · [GGG 노드](https://github.com/grindinggear/poe2-skilltree-export/blob/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18/data.json#L45382-L45393) |
| 스킬 사용 | GGG는 무기 교체를 즉시 처리하고 같은 무기를 두 세트에 지정하는 기능을 추가했다. 스킬은 현재 세트, 사용 가능한 무기, 스킬의 지정 세트에 따라 교체될 수 있다. 무기 부여 스킬은 제공 슬롯에 종속되고 특정 지속 스킬은 양 세트 지정이 강제된다. 비활성 세트의 오라·보조 효과가 넘어가는 문제는 실제 패치 대상이었다. [GGG 0.3.0](https://www.pathofexile.com/forum/view-thread/3826682) · [GGG 0.5.5](https://www.pathofexile.com/forum/view-thread/4000864) · [PoB 스킬 지정](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Classes/SkillsTab.lua#L1379-L1414) |
| 1.0 세 번째 세트 | 듀얼리스트 Master at Arms의 **Manifold Master**(`50042`)는 무기 세트 하나를 추가하고, 세트마다 무료 Weapon Mastery 하나를 고르게 하며, 6점을 전환한다. 공식 캐릭터 API도 전용 노드를 `set1/set2/set3`로 표현한다. 고정 PoB의 계산·색·편집은 I/II 기준이다. III의 색·세 갈래 비용·게임 가이드 인코딩은 별도 검증 항목이다. [GGG 노드](https://github.com/grindinggear/poe2-skilltree-export/blob/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18/data.json#L116262-L116275) · [GGG 캐릭터 API](https://www.pathofexile.com/developer/docs/reference#type-Character) · [앱의 전직 미리보기](../src/data/ascendancyPreview.ts) |

**화면에 나올 비용의 예.** 공용 60, I 8, II 5면 일반 지출은 68이다. II에 3개를 더 찍으면 양쪽 모두 8이고 지출은 여전히 68이다. 이때 I에서만 하나를 지우면 지출도 여전히 68이다. 양쪽이 모두 7 이하가 되면 일반 포인트 1점이 돌아온다. 따라서 버튼에는 «경로 3노드 · 일반 추가 지출 0P · II 전용 3P 사용»을 구분해 표시해야 한다. 전용 한도, 전체 지출 한도, 환불로 되찾는 점수는 서로 다른 값이다. [PoB 포인트 표시와 잔여 경고](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Modules/Build.lua#L1053-L1096)

## 2. 현재 앱에서 직접 재현한 세 가지 문제

1. **같은 노드의 소속이 저장 경로에 따라 바뀐다.** 기본 소서리스에 앱의 초기 클래스 트리를 적용했다. `21560 Lightning Damage`를 I에 찍고 같은 ID를 II에 찍자 두 배열 모두 `21560`이 됐다. 현재 렌더러의 분기 순서는 I 색을 우선한다. 이 상태를 `exportPob2Xml → parsePob2Xml`로 왕복하면 I는 비고 II만 남는다. 원인은 편집기가 상대 세트 점유를 검사하지 않고, 가져오기는 중복 시 II를 우선하기 때문이다. 세트 중복 데이터는 저장 이전에 설명 가능한 전환 또는 거부로 처리해야 한다. [할당 함수](../src/engine/buildTreeExtras.ts) · [렌더러](../src/engine/passiveTreeRender.ts) · [XML 가져오기](../src/engine/pob2XmlCodec.ts)
2. **키스톤을 빨강 전용으로 찍을 수 있다.** 같은 초기 상태에서 `allocateWeaponSetPassive(tree, state, 1, '9085')`가 `Crimson Assault`까지 23개를 I 전용으로 추가했다. 현재 검사는 시작·전직·주얼을 다루지만 키스톤을 놓친다. 또한 최단 경로를 일단 구한 뒤 금지 노드를 찾기 때문에 합법적인 우회로가 있어도 첫 경로에서 거절할 수 있다. [현재 할당 함수](../src/engine/buildTreeExtras.ts) · [경로 검색](../src/engine/pob2Engine.ts) · [PoB 기준](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Classes/PassiveSpec.lua#L916-L987)
3. **사용할 수 없는 조합에도 주력 DPS 숫자가 생긴다.** 초기 소서리스에서 주력 `VarashtaKelariCommand10` 하나만 남기고 `enabled=true, weaponSet=1`로 제한했다. TS 계산기에 같은 장비로 `activeWeaponSet=1`과 `2`를 각각 주면 두 번 모두 `effectiveDps=56,743`이다. 이어 II의 무기에만 실험용 옵션 `100% increased Damage`, `100% increased Spell Damage`, `100% increased Minion Damage`를 추가했다. I를 선택하면 56,743이 유지되지만 II를 선택하면 **I 전용 스킬이 II 무기 옵션을 받아 105,943**으로 올라갔다. 세트별 정신력 예약·요구 능력치는 이미 필터링하지만 주력 스킬 선택에는 같은 필터가 없다. «II를 든 상태에서 이 스킬을 누르면 I로 교체»와 «II로 이 스킬을 시전»은 서로 다른 질문이므로 결과에 실제 시전 세트를 넣어야 한다. 이 숫자는 재현용 앱 추정치다. [주력 계산](../src/engine/pob2Engine.ts) · [세팅별 Full DPS 처리](../src/engine/buildSkillsEngine.ts)

### 나머지 구현 접점

| 경로 | 지금 되는 부분 | 손볼 지점 |
|---|---|---|
| 수동 트리와 상태 | I/II 편집 버튼, 노드·선 색칠, 전용 경로 할당·해제, 트리 스펙 저장이 있다. | 편집 버튼이 계산 대상 무기도 바꾼다. II가 없으면 I 장비를 복제한다. 공용 해제·리스펙 후 전용 가지 고립, hover와 실제 경로, 전용 능력치 노드의 선택 UI를 같은 검증기로 통일한다. [빌드 화면](../src/views/BuildView.tsx) · [스토어](../src/store/useAppStore.ts) · [장비 복제](../src/data/poe2ItemCatalog.ts) |
| 입력 제한 | TS 상태 검사, 정규화, PoB XML 가져오기, 공식 캐릭터 TS·Lua 수입기에 각각 제한이 있다. | 24개 초과 시 경로에 따라 거절·절삭이 달라진다. `normalizeWeaponSetNodes`까지 자르므로 정상 위치헌터 빌드도 보존할 수 없다. 계산 버퍼의 고정 여유 48도 함께 검사한다. 파일 크기·총 ID 수 안전 제한과 게임상 합법 한도를 별도로 둔다. [상태 검사](../src/engine/buildStateGuard.ts) · [정규화](../src/engine/buildTreeExtras.ts) · [XML](../src/engine/pob2XmlCodec.ts) · [캐릭터 TS](../src/engine/officialCharacterImport.ts) · [캐릭터 Lua](../src-tauri/pob2/wl/import_character.lua) · [계산 버퍼](../src/engine/pob2Engine.ts) |
| CLI와 AI 상담원 | 로컬 명령 `build.tree.weaponset.allocate` 등과 스냅샷은 세트를 안다. 상담원의 요약에는 현재 무기 번호가 있다. | 상담원의 `allocate_node_path`, `unallocate_node`, `respec_tree`에는 소속이 없고 미리보기 diff는 공용 ID만 비교한다. CLI 기능이 있다는 사실만으로 상담원이 세트별 제안을 만들 수는 없다. [CLI 명령](../src/agent/commands.ts) · [상담원 컨텍스트](../src/ai/contextBuilder.ts) · [제안 타입](../src/types/ai.ts) · [미리보기](../src/ai/proposalEngine.ts) |
| 최적화와 검산 | 워커 탐색, 빠른 TS 계산, 내장 PoB 후보 검증, 승인·재계산 흐름이 있다. | `runBuildOptimization`이 평가 기초 상태에서 `weaponSetNodes`를 비운다. 검산·승인 때는 실제 빌드를 사용하므로 후보를 고른 기준과 적용 결과가 달라질 수 있다. 평가용 복제에서 비우는 것이며 저장 빌드를 즉시 지우는 동작은 아니다. [탐색](../src/engine/buildOptimizer.ts) · [후보를 제안으로 변환](../src/ai/toolRegistry.ts) · [승인](../src/ai/proposalEngine.ts) |

## 3. 내장 PoB로 검증한 타이탄 사례

저장소의 타이탄 XML 두 개는 활성 무기가 서로 다르지만 둘 다 `WeaponSet1` 자식만 가진다. 이 둘만 통과하면 양쪽에 전용 가지가 동시에 있는 경우를 놓친다. 첫 XML의 공용 `56935`에서 시작하는 기존 두 가지를 다음처럼 나눴다. 장비와 메인 소켓 그룹 2번 **Leap Slam**은 원본 그대로 유지했다. [타이탄 원본](../tests/fixtures/pob2-codec/warrior-titan-weapon-set-1.xml) · [기존 엔진 테스트](../tests/pob2XmlCodecEngine.test.ts) · [내장 엔진 실행기](../scripts/pob2-run.mjs)

- I의 경로는 `56935 → 60230 → 10192 → 3823`이다.
- II의 경로는 `56935 → 34058 → 59376 → 15969 → 41129 → 24338 → 48581`이다.
- 대조 빌드는 위 II의 노드 여섯 개를 `Spec.nodes`와 `WeaponSet2`에서 함께 제거했다. 각 빌드에서 `Items`와 활성 `ItemSet`의 `useSecondWeaponSet`을 함께 바꾸고 `loadBuild → outputs`를 호출했다. 두 가지가 있는 입력은 `exportXml` 후 I 3개와 II 6개가 모두 보존됐다.

| 조건 | 실제 출력 스킬 | CombinedDPS | TotalEHP | 힘 |
|---|---|---:|---:|---:|
| II 가지 추가 전, I 사용 | Leap Slam | 51.00 | 2,177.11 | 178 |
| II 가지 추가 후, I 사용 | Leap Slam | 51.00 | 2,177.11 | 178 |
| II 가지 추가 전, II 사용 | Leap Slam | 212.75 | 2,102.73 | 165 |
| II 가지 추가 후, II 사용 | Leap Slam | 212.75 | 2,125.56 | 175 |

이 결과는 **II 가지의 힘 +10과 EHP 증가가 I로 새지 않는지** 확인하는 회귀 기준이다. I와 II 사이의 DPS 차이에는 원래 무기 차이도 포함된다. 해당 빌드에는 원본 장비의 지능 요구량 부족 경고가 있다. 두 가지를 채운 뒤에는 I에 3점을 더 쓸 수 있다는 PoB 알림도 나온다. 현행 `withPobBuildState`는 로드 경고가 하나라도 있으면 작업을 중단하므로 추천 검증에서는 «잔여 전용점», «장비 요구량 부족», «지원하지 않는 노드 손실»을 따로 처리해야 한다. 잔여점은 정보, 장비 요구량은 실사용 판정, 데이터 손실은 정확한 비교 불가 사유다. [정밀 계산 래퍼](../src/store/usePobPrecise.ts) · [PoB 출력](../src-tauri/pob2/wl/core.lua)

<details>
<summary>같은 번들에서 타이탄 결과를 재현하는 명령</summary>

저장소 루트에서 Node와 LuaJIT로 실행한다. 원본 XML을 메모리에서 변형한다.

```bash
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { runSequence } from './scripts/pob2-run.mjs';

const fixture = 'tests/fixtures/pob2-codec/warrior-titan-weapon-set-1.xml';
const template = readFileSync(fixture, 'utf8');
const set1 = '60230,10192,3823';
const set2 = '34058,59376,15969,41129,24338,48581';
const excluded = new Set(set2.split(','));
const both = template.replace(/<WeaponSet1[^>]*\/>/,
  `<WeaponSet1 nodes="${set1}"/><WeaponSet2 nodes="${set2}"/>`);
const before = both
  .replace(/(<Spec\s[^>]*?\bnodes=")([^"]+)"/, (_, prefix, ids) =>
    prefix + ids.split(',').filter(id => !excluded.has(id)).join(',') + '"')
  .replace(/<WeaponSet2[^>]*\/>/, '');
for (const [label, xml] of [['추가 전', before], ['추가 후', both]]) {
  const inputs = [xml, xml.replaceAll('useSecondWeaponSet="false"', 'useSecondWeaponSet="true"')];
  const calls = inputs.flatMap(xml => [
    { method: 'loadBuild', args: { xml } },
    { method: 'outputs', args: {} },
  ]);
  const { results } = runSequence(calls);
  if (results.some(reply => !reply.ok)) throw Error('PoB 호출 실패');
  for (const [index, set] of [[1, 'I'], [3, 'II']]) {
    const { mainSkill, player } = results[index].result;
    console.log(label, set, mainSkill.name, player.CombinedDPS, player.TotalEHP, player.Str);
  }
}
JS
```

</details>

## 4. 구현 설계

### 4.1 저장 상태와 배정 규칙

**소속을 판정하는 함수를 하나 둔다.** 기존 `allocatedNodeIds`는 공용, `weaponSetNodes.set1/set2`는 전용이라는 구조를 우선 재사용한다. 같은 스펙 안에서 유료 노드 ID 하나에는 소속 하나만 허용한다. 조회 시 `ownerOf(nodeId)`와 `effectiveNodes(set)`를 제공하고, 변경 시 `planAllocation`이 명시적 소속, 대상, 현재 스펙, 패치 규칙, 예산을 입력받게 한다. 화면·CLI·AI·가져오기에서 결과를 공유한다. 세트 수를 고정해야 하는 PoB 어댑터는 지원하는 세트 목록을 선언한다. UI 탭이나 배열 길이로 지원을 추론하지 않는다. [기존 상태 타입](../src/types/pob2.ts) · [PoB 코덱](../src/engine/pob2XmlCodec.ts)

| 구분 | 저장 또는 계산할 정보 |
|---|---|
| 빌드 자체 | 트리 버전·스펙 ID, 클래스·전직, 노드 소속, 능력치 선택, 주얼·성유·장비 부여 출처, 무기 칸이 가리키는 장비, 스킬별 허용 세트 및 부여 슬롯. 같은 실물 무기를 양쪽에서 쓰면 참조로 표현해 한쪽 수정이 양쪽에 반영되게 한다. |
| 편집 화면 | 현재 색칠할 소속, 표시할 가지, 가리키는 노드와 경로. 편집 탭을 바꿔도 다른 무기를 새로 만들지 않는다. «이 세트로 계산» 동작은 따로 제공하거나 명시적으로 연동한다. |
| 검산 시나리오 | 시작 세트, 실제로 스킬을 사용하는 세트, 주력 스킬·그룹, 적과 전투 조건, 엔진·트리 버전. 화면 상태를 바꾸지 않고 여러 시나리오를 계산한다. |
| 예산 | 레벨, 실제 획득 캠페인 패시브, 전환점과 출처, 전직 등 별도 풀, 사용자가 정한 추가 지출/환불 한도. 현재 캐릭터와 목표 레벨 빌드를 구분한다. 보상 진행도가 빠졌으면 출처를 «가정»으로 표시하고 확정 배정 가능 여부는 유보한다. |

**할당 알고리즘.** 일반 경로에서는 출발 가능한 공용 루트를 먼저 계산한다. 소속별로 통과할 수 있는 노드·간선을 제한한 그래프에서 최소 신규 지출 경로를 찾는다. 시작·이미 할당된 노드는 무료, 신규 전용 노드 수와 전체 지출 변화는 별도 집계한다. 비용이 같을 때 기존 경로 보존, 적은 전환, 안정적인 ID 순서처럼 재현 가능한 기준을 둔다. 공용 전환의 경우 필요한 전용 조상까지 포함한 후보와 공용 우회 후보를 각각 검증한다. 금지 노드에서 탐색을 계속해 합법 우회로를 찾는다. 다른 세트가 점유한 노드를 클릭하면 소속·필요 환불·연결 변화를 보여주고 명시적으로 전환한다. 같은 ID를 두 배열에 넣는 것은 허용하지 않는다.

**해제와 리스펙.** 최종 상태에서 공용 및 각 세트가 자기 루트에 연결되는지 다시 검사한다. 공용 줄기를 없애면 양쪽 고립 가지, 소켓·장착 주얼, 능력치 선택, 장비·스킬 요구치의 연쇄 영향을 미리 보여준다. 복수 변경은 중간 편집 순서 때문에 멀쩡한 가지를 버리지 않도록 최종 그래프를 검증한 뒤 한 번에 저장한다. 성유·장비 부여·특수 주얼의 반경 배정은 지불한 경로 노드와 출처를 구별한다. *From Nothing*, *Split Personality* 등 특수 도달 규칙이 TS 트리의 축약 데이터에 없으면 원본을 유지하고 PoB에서 지원을 확인한 경우에만 해당 경로를 자동 제안한다. [축약 데이터 생성](../scripts/sync-pob2-data.mjs) · [PoB 특수 경로](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Classes/PassiveSpec.lua#L1509-L1520)

### 4.2 트리 조작과 표시

- 공용은 기존 금색, I는 빨강과 **I**, II는 초록과 **II**를 쓴다. 노드 테두리·연결선에도 소속을 표시하고, 범례와 세트별 노드 목록을 제공한다. 확대 시 노드 유형 아이콘을 유지하고 축소 시 선 종류·밝기로 가지를 구분한다. 빨강·초록을 구별하기 어려운 사용자도 문자와 선무늬로 같은 정보를 얻는다.
- «전체 / I만 / II만»은 보기 필터다. I만 보기에서는 공용과 I를 함께 보여준다. I·II 경계의 서로 인접한 두 전용 노드 사이에는 활성 연결선을 그리지 않는다. 한꺼번에 선택되는 미할당 경로에는 색칠될 소속, 개수, 비용을 표시한다. hover와 실제 클릭은 동일한 계획 결과를 사용한다.
- AI 변경 미리보기에서 색은 소속을, 외곽선·플러스·마이너스는 추가/제거를, 화살표는 소속 이동을 뜻하게 한다. 현재 렌더러는 제안 색이 세트 채움을 덮을 수 있다. `I → 공용`처럼 전체 노드 집합이 같은 변경도 diff에 보여야 한다. 노드 상세 패널·키보드 검색에서도 같은 작업이 가능해야 한다. [렌더러](../src/engine/passiveTreeRender.ts) · [캔버스](../src/components/PassiveTreeCanvas.tsx) · [AI 트리 미리보기](../src/views/BuildView.tsx)

### 4.3 AI가 실제로 두 세트를 설계하는 방법

1. **목표를 시나리오로 표현한다.** «I 맵핑, II 보스», «I 주력·II 저주용», «두 세트 모두 생존 기준 유지»는 서로 다른 목표다. 입력에는 스펙·패치, 각 세트의 실물 무기·보조 장비, 보유 스킬·부여 슬롯, 보호할 노드, 획득 포인트·환불 한도·예산을 담는다. 주력·보조 역할과 보스 조건을 응답에 되돌려준다. 정보가 없으면 현재 저장 상태와 목표 상태의 차이를 표시한다.
2. **LLM에는 조회와 제안 권한을 준다.** 기존 `search_passive_nodes`·`rank_passive_nodes`에 `scope`와 평가할 스킬·세트를 추가한다. 응답은 노드 ID·이름·소속·실제 경로·이동할 노드·일반/전용 비용·불가 이유를 포함한다. 4,892개 노드 전체를 프롬프트에 넣지 않는다. 컨텍스트에는 세트별 요약, 스킬과 경고를 주고 자세한 가지는 도구로 조회한다. 기존 CLI 직접 변경 경로를 상담원의 승인 우회로로 연결하지 않는다. [도구 정의](../src/ai/toolRegistry.ts) · [컨텍스트](../src/ai/contextBuilder.ts) · [로컬 명령](../src/agent/commands.ts)
3. **제안을 실제 작업으로 표현한다.** 패시브 할당·해제·리스펙에 명시적 소속, 무기·보조 장비 op에 대상 세트, 스킬에 허용 세트 변경 op를 넣는다. 예를 들면 `allocate_node_path(scope="set2", nodeId="48581")`을 요청했을 때 엔진이 실제 경로와 비용을 채운다. 구형 패시브 op의 누락 소속은 기존 의미인 공용으로 읽는다. 모르는 세트·존재하지 않는 ID·지원하지 않는 스킬 지정은 구조화된 오류를 준다. 세트 연동 제안은 유효한 일부만 승인되는 일을 막도록 원자적으로 검증한다. [제안 타입](../src/types/ai.ts) · [적용·재검산](../src/ai/proposalEngine.ts)
4. **합법 후보를 워커에서 만든다.** 첫 단계는 기존 전용 가지를 보호한 상태에서 한쪽만 손보는 탐색이다. 다음 단계는 공용 방어·이동 경로 후보와 두 전용 가지 후보를 조합하고, 전용 가지의 공용 승격과 재분배도 후보로 둔다. 각 후보에 연결성, 포인트, 스킬의 허용 세트, 무기 종류·손 점유·귀속, 요구 능력치, 예약 정신력과 사용자가 요구한 생존 하한을 먼저 검사한다. 보호한 가지를 깨거나 목표 스킬을 사용할 수 없는 후보는 탈락시킨다. 기존 시간·평가 수·취소 제한과 seed를 사용하고, 제한에 도달한 경우 탐색 범위를 기록한다. [기존 탐색기](../src/engine/buildOptimizer.ts) · [워커](../src/engine/buildOptimizerWorker.ts) · [생존 기준](../src/engine/buildFloors.ts)
5. **역할별로 후보를 비교한다.** 맵핑에는 해당 스킬의 공격/시전 속도·유지 자원·생존, 보스에는 보스 설정과 실제 주력 스킬의 지속 가능한 피해, 보조 세트에는 저주 적용 가능 여부·지속시간·전환 후 유지 여부를 본다. 보조 세트 단독 DPS가 낮아도 역할을 충족할 수 있다. 양쪽 DPS의 합을 캐릭터 DPS로 보고하지 않는다. 사용 시간 비중이나 효과 지속·중첩이 검증된 로테이션만 별도 산출한다. 그렇지 않으면 두 결과와 조건을 나란히 제시한다. 공통 방어 기준을 지킨 후보 중 한쪽을 개선하면서 다른 쪽이 더 나빠지지 않는 대안을 먼저 남긴다.
6. **내장 PoB로 최종 후보를 검산한다.** 동일 패치·트리·장비·적 설정으로 기존 I, 후보 I, 기존 II, 후보 II를 각각 계산한다. 올바른 소켓 그룹, 실제 선택된 스킬·세트, 장비 귀속, 능력치·정신력과 경고까지 확인한다. 스킬 선택이 자동 교체를 일으키면 실제 평가 세트를 기록한다. 양쪽에서 다른 스킬을 쓴다면 각각의 동일 역할 전후만 비교한다. `loadBuild/outputs`는 하나의 VM을 쓰므로 기존 `pob2Exclusive` 직렬화·상태 지문을 재사용한다. 비동기 결과가 돌아온 뒤 패치·트리·빌드 지문이 다르면 폐기하거나 재계산한다. 캐시 키에 엔진 핀, 세트, 소켓 그룹, 시나리오도 넣는다. 브라우저에서 PoB를 사용할 수 없는 경우 TS 추정값에 출처를 표기한다. [정밀 계산](../src/store/usePobPrecise.ts) · [빌드별 검산 패턴](../src/engine/listingVerification.ts) · [Lua 출력](../src-tauri/pob2/wl/core.lua)
7. **사용자가 확인하는 결과를 고정한다.** 제안 카드에는 공용·I·II별 변경 노드와 실제 경로, 장비/스킬 지정, 일반·전용·환불 비용, 세트별 전후 수치, 약해지는 항목과 차단 사유를 표시한다. 승인 전 원본은 유지하고 승인 시 한 번에 적용한다. 제안 후 사용자가 공용 줄기를 수정했다면 기존 stale/rebase 경로에서 양 세트를 다시 검산한다. 로컬 상담원·모델 연동·저장 후 복원에도 같은 계약을 적용한다. [승인 엔진](../src/ai/proposalEngine.ts) · [상담원 런타임](../src/ai/orchestrator.ts) · [제안 카드](../src/components/AiProposalDeck.tsx)

**상담원 인수 예시.** «타이탄의 무기 I는 그대로 두고, II만 힘을 올려줘. 일반 포인트와 환불 비용을 먼저 알려줘.» 위 타이탄의 II 가지 추가 전 상태에서 예시 6개를 후보로 검증하면 I 전용 3·II 전용 0에서 I 3·II 6이 된다. 추가 일반 지출은 3P, II 전용 사용은 6P, 노드 환불은 0개다. 보유 예산이 충분하면 I 수치가 그대로이고 II에서 힘이 165→175, EHP가 약 2,103→2,126이 되는 것을 제시할 수 있다. 장비의 지능 요구량 경고를 별도로 표시한다. 예산이 2P이면 같은 전체 경로는 승인 대상에서 제외한다. 실제 추천에서는 더 싼 대안도 탐색하며 이 예시 경로가 최적이라고 가정하지 않는다.

### 4.4 저장·공유·버전 호환

| 형식 | 구현·검증할 계약 |
|---|---|
| 앱 저장, 빌드 코드, 트리 스펙 | 세트가 없는 구형 상태는 모두 공용. 스펙마다 독립적인 소속·속성 선택과 저장 당시 트리 버전을 보존한다. 중복·미지 ID·초과치가 있는 수입본은 원본과 진단을 보존하고 복구 미리보기를 거친다. 같은 트리에서 유효한 25개 이상의 전용 가지가 저장·복원 뒤 줄어들면 실패다. |
| PoB XML | `Spec.nodes`에 세 소속의 합집합, `WeaponSet1/2.nodes`에 전용 ID를 기록한다. `activeSpec`, 장비 세트, `useSecondWeaponSet`, 소켓 그룹의 `set1/set2`, 능력치 선택과 주얼도 함께 왕복한다. II만 있는 경우와 I·II 모두 있는 경우를 시험한다. 구형 XML 속성 형식도 유지한다. 스킬 그룹의 양쪽 false·무기 부여 스킬처럼 앱 표현력이 다른 경우 원본 의미나 진단을 남긴다. [코덱](../src/engine/pob2XmlCodec.ts) · [PoB 저장 구조](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Classes/PassiveSpec.lua#L252-L320) |
| GGG 캐릭터 JSON | `passives.hashes`와 `specialisations.set1/set2/set3`를 해시 ID 기준으로 처리한다. 빈 배열과 실제 할당을 구분한다. 현행 TS/Lua는 24 초과 및 값이 있는 set3을 거부한다. 새 수입기는 원본 소속을 먼저 보존하고 현재 엔진이 계산할 수 있는 범위를 설명한다. III를 II로 합치면 안 된다. [GGG 캐릭터 명세](https://www.pathofexile.com/developer/docs/reference#type-Character) · [앱 캐릭터 파서](../src/engine/officialCharacterImport.ts) · [Lua 브리지](../src-tauri/pob2/wl/import_character.lua) |
| 인게임 가이드 `.build` | GGG의 `BuildPassive.id`는 PassiveSkills 문자열 ID이고 `weapon_set` 명세 범위는 0~2다. 고정 PoB 내보내기는 `node.allocMode`를 그대로 쓴다. 공용·I·II 예제를 패치가 일치하는 게임에서 최종 대조한다. `BuildSkill`에는 무기 지정 필드가 없다. 필요하면 사용자 안내문으로 표현하고 계산용 원본은 앱/PoB에 둔다. 앱의 공식 JSON 파서가 세트 값을 보존해도, 가이드 변환의 별도 경로는 패시브를 단순 ID 문자열로 만들므로 생성 경로까지 검사한다. [GGG 가이드 명세](https://www.pathofexile.com/developer/docs/game#type-BuildPassive) · [PoB 가이드 출력](https://github.com/Ochichan/PathOfBuilding-PoE2/blob/8909711e5eb8ff5fd212d4787eb84cf1f380eb1c/src/Modules/BuildExportPoE2.lua#L71-L88) · [앱 가이드 변환](../src/engine/guideExport.ts) · [공식 포맷 처리](../src/engine/buildCalcEngine.ts) |

**1.0 지원 판정.** 1.0 버튼과 공식 미리보기 데이터의 존재만으로 라이브 1.0 계산을 보증할 수 없다. 실제 탑재 트리는 `0_5`다. 1.0 지원 단위는 «실제 노드 ID·연결·전직 규칙·퀘스트 보상·계산 엔진이 일치하는 버전»으로 둔다. 기존 트리 동기화 리허설을 재사용해 클래스 시작점·전직·키스톤·소켓을 검증한다. 세트 III는 원본 보존·읽기, 규칙 확인, 호환 엔진 검산 순서로 확장한다. 확정 전에는 해당 전직을 I/II만으로 축소한 빌드에 «완전 검증» 표시를 붙일 수 없다. [1.0 리허설](../scripts/check-pob2-1-0-tree.mjs) · [출시 QA](RELEASE_1_0_AND_QA.md) · [GGG 1.0 원본](https://github.com/grindinggear/poe2-skilltree-export/commit/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18)

## 5. 구현 순서와 완료 기준

| 순서 | 작업 범위 | 다음 단계로 넘어가는 조건 |
|---|---|---|
| 1. 포인트·경로·보존 | 공용 변경 함수, 소속 판정, 버전별 예산, 규칙 메타데이터, 상태 가드와 각 포맷의 제한. | `21560` 중복 및 `9085` 전용 배정 재현이 해결된다. 공용 전환·가지 삭제·취소·저장 복원이 일관되고 초과 입력이 조용히 잘리지 않는다. |
| 2. 트리 편집 UX | 기존 빨강/초록 렌더러와 키보드 접근, 통합 범례, 비용·경로·연쇄 효과 미리보기. | 공용↔I↔II 전환 전후를 사용자와 엔진이 같은 방식으로 해석한다. 노드·연결선·상세 패널·공유 후 재열기까지 확인한다. |
| 3. 세트별 계산 | 스킬 실제 사용 세트, 장비 참조, 양 세트 결과, 오류·정보 구분, PoB 대조. | 위 타이탄 4회 실험을 재현하고 세트 전용 장비·오라·스킬이 반대쪽 수치로 새지 않는다. 장비 요구량과 예산 경고가 구분된다. |
| 4. 상담원 제안 | 도구 스키마·런타임·컨텍스트·원자적 제안·diff·승인·재검산. | «II만 수정» 요청이 구조화된 II op·정확한 비용·양 세트 전후 결과로 끝난다. 상담원 설명, 화면 미리보기, 승인 후 상태가 일치한다. |
| 5. 두 세트 공동 최적화 | 양 세트 가지 조합·공용 승격, 워커 제한, 시나리오별 순위와 PoB 후보 재검증. | 예산 또는 양 세트 생존 기준을 위반하는 후보를 걸러낸다. 보조 세트, 비대칭 세트, 한쪽 보호, 대안 부재를 설명하고 실제 탐색한 범위를 보고한다. |
| 6. 패치 인수 시험 | 현재 지원 버전 실클라이언트 대조, 1.0 실데이터·특수 전직·공식 가이드 호환. | 버전별로 지원·미검증 범위를 표시한다. 실제 게임에서 무기 교체 전후 효과와 노드 소속을 수동 확인한 케이스만 게임 일치로 표기한다. |

**자동 회귀 시험.** 작은 그래프에서는 전용 가지가 반대쪽을 다리로 쓰는 경우, 금지 지름길과 합법 우회로가 공존하는 경우, 공용 다리 삭제, 양쪽에 같은 ID 요청, 키스톤·소켓·전직·무료 노드를 고정 예제로 둔다. 생성형 테스트는 소속 상호배타성, 양 세트 연결, 예산 상한, 취소 시 원상복구, 유효 상태의 왕복 동등성을 검사한다. 순서만 달라진 배열은 집합으로 비교하되 소속과 속성 선택은 정확히 비교한다. 캐릭터·가이드·PoB에서 숫자 키와 문자열 ID가 섞이는 입력, 미지 ID와 다른 패치, 오래된 제안도 포함한다. [기존 속성 테스트](../tests/invariants.property.test.ts) · [기존 세트 회귀](../tests/solvedExileParity.test.ts) · [공식 가이드 회귀](../tests/officialBuildV1.test.ts)

**AI/엔진 시험.** «II만 보스용으로», «II에서만 쓸 저주를 I DPS에 더해줘», «포인트 2개로 위의 6노드 가지를 완성해줘», «스킬은 바꾸되 기존 I를 유지해줘», «Manifold Master로 셋째 세트를 짜줘»를 평가 입력으로 둔다. 응답 문장 키워드 대신 도구 인자·실제 소속 변화·승인 전후 상태·불가능 사유·선택한 스킬과 엔진 출처를 검증한다. 실제 PoB에서는 비대칭 가지·II만 있는 스펙·25개 이상 합법 가지·무기 부여 스킬·활/화살통·양손/보조 장비·동일 무기 공유·세트별 정신력 부족을 대조한다. 캐시와 비동기 취소는 검산 도중 세트 및 스펙을 바꿔 이전 결과가 덮어쓰지 않는지 검사한다. [기존 AI 평가](../tests/aiCoachEval.test.ts) · [실제 PoB 왕복 테스트](../tests/pob2XmlCodecEngine.test.ts) · [CLI 경로 시험](../tests/agentFullParity.test.ts)

**게임 인수 시험.** 패치·직업·전직, 실제 획득 포인트, 시작 트리, 두 무기와 스킬 할당을 기록한다. 사용자가 게임에서 직접 공용과 전용 가지를 배정하고 I→II→I로 바꿔 노드 색, 남은 포인트, 실제 사용 스킬·장비·효과를 대조한다. 키스톤·소켓 인접, 공용 전환, 같은 무기 양 세트 공유, 전용 스킬로 자동 교체, III의 무료 숙련과 계수는 각각 독립 사례로 기록한다. 앱은 저장한 빌드와 사용자가 요청한 파일을 다루는 현재 구조를 유지한다. 게임 화면 판독·메모리 읽기·입력 전달은 이 시험에 필요하지 않다. [프로젝트 원칙](../AGENTS.md) · [GGG 빌드 플래너](https://www.pathofexile.com/developer/docs/game#buildplanner)

**이번 조사에서 실행한 검증.** `tests/solvedExileParity.test.ts`, `tests/pob2XmlCodec.test.ts`, `tests/officialBuildV1.test.ts`, `tests/aiCoach.test.ts` 합계 88개가 통과했다. 여기에 위 세 가지 TS 재현과 내장 LuaJIT 타이탄 실험을 따로 수행했다. 기존 테스트의 24점 상한과 단일 세트 검사는 현행 동작을 확인한다. 향후 출시 판정은 새 회귀 시험, 저장소의 전체 PR 게이트, 패치별 실클라이언트 대조까지 포함한다. [프로젝트 게이트](../AGENTS.md)
