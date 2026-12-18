# PoB2 빌드 가져오기와 화염술사의 계약 DPS 수정 계획

2026-12-18 · 수첩 1.0.8 · main `7076213` · 내장 PoB2 [고정 버전](../src-tauri/pob2/PIN.json) `868135ae` · 구현 전 조사

> 아래 재현 수치와 명령은 수정 전 커밋 `7076213` 기준이다. [수정 결과와 재검증 방법](evidence/pob2-dps/README.md)에서 현재 동작과 원시 출력을 확인할 수 있다.

**우선순위는 가져온 빌드의 누락 감지와 복원, 그다음 계약 계산이다.** CoA에 연결된 주문이 수첩에서 사라지면 엔진을 고쳐도 그 주문의 피해는 돌아오지 않는다. 계약은 원본 XML을 그대로 계산해도 마나 비례 효과가 빠진다. 두 문제를 따로 검증한다.

## 1. 재현 결과

90레벨 지옥불술사, 트리 `1_0`, 연쇄 번개(Arc), 원소 상태 이상 시 시전(CoA)에 연결한 혜성(Comet)을 사용했다. 조건 차이를 분리하려고 지능과 정신력, 주문 피해를 사용자 지정 옵션으로 넣었다. 수치는 합성 빌드의 비교용 값이다. 제보자의 실제 빌드와 게임 내 발동 횟수는 확인하지 못했다.

| 변경한 조건 | 관찰한 결과 | 해석 |
|---|---|---|
| 계약 활성, 마나 1,102 → 2,182 | 연쇄 번개 DPS 1,762.58, 마나 소모 81, 평균 화염 적중 84.75로 고정 | 기본 5% 추가 화염은 적용된다. 마나 비례 추가 피해와 추가 비용은 빠진다. 엔진 경고와 미계산 줄은 각각 0개였다. |
| 위 두 조건에 대마법사(Archmage) 추가 | DPS 2,501.05 → 3,172.40, 비용 149 → 215, 평균 화염 적중은 84.75 유지 | 같은 마나 입력에 대마법사 효과는 반응한다. |
| 원본 XML → 수첩 상태 → XML, 사용자 지정 옵션만 원본과 동일하게 복원 | Full DPS 1,767.50 → 1,762.90. 합산 목록에서 혜성 4.60 DPS가 사라지고 연쇄 번개 DPS는 동일 | 가져올 때 두 번째 액티브를 버린다는 경고가 뜬다. 변환 뒤 검산 차단 사유는 비어 있다. |
| 연결 주문 없이 수첩이 직접 내보낸 `+100 to maximum Mana` 한 줄을 다시 가져오기 | 마나 562 → 454. 가져오기와 내보내기 모두 경고 없음 | `CustomModifierBlock`이 사라진다. 제보와 무관한 빌드도 영향을 받는다. |
| 활성 그룹 안에서 연쇄 번개 젬만 끄고 변환 | Full DPS 0 → 1,762.90. 비활성 보조 젬은 정상 유지 | 그룹과 개별 젬 활성 상태를 분리해야 한다. 누락으로 피해가 높아질 수도 있다. |
| 트리에서 받은 계약 그룹만 끄고 변환 | 꺼 둔 그룹이 다시 켜진다. 현재는 마나 효과가 빠져 DPS 차이가 없다. | 계산을 추가하기 전에 부여 스킬의 켜짐 상태를 보존해야 한다. |

첫 세 행은 LuaJIT 개발 호스트와 [서버 계산 모듈](../server/pob2Compute.mjs)이 읽는 웹용 Lua 5.4 WASM 번들에서 같은 결과를 얻었다. 설치 앱 화면과 실게임은 시험하지 않았다. 위의 첫 세 행은 원본 입력을 기준으로 한다. 사용자 지정 옵션까지 잃은 순수 변환 결과는 Full DPS 160.28이다. 이 차이 전체를 CoA의 기여도로 해석하면 안 된다.

### 함께 재현한 입력 손실

- **PoB XML 및 공유 코드가 사용하는 변환기** — [가져오기](https://github.com/Ochichan/poe2helper/blob/7076213d909b3e0f0409a526532d304bc00b0077/src/engine/pob2XmlCodec.ts#L1402)는 그룹당 액티브 하나만 남기고 [내보내기](https://github.com/Ochichan/poe2helper/blob/7076213d909b3e0f0409a526532d304bc00b0077/src/engine/pob2XmlCodec.ts#L764)는 주력 인덱스를 1로 고정한다. XML로 치명타 시 시전(CoC)과 원소 기원에서도 혜성 누락을 확인했다. 원소 기원 사례에는 민첩 요구치 경고가 있었다. CoA에 혜성과 화염구를 함께 넣으면 둘 다 사라진다. 혜성을 주력으로 선택한 원본은 변환 후 CoA가 주력으로 바뀐다. 일반 보조 젬 Rapid Casting I의 활성·비활성 비교는 통과했다.
- **공식 캐릭터 JSON** — [1.0 변환기](https://github.com/Ochichan/poe2helper/blob/7076213d909b3e0f0409a526532d304bc00b0077/src/engine/officialCharacterImport10.ts#L176)는 연결 젬을 보조 목록에서만 찾는다. 합성 JSON에서 CoA의 혜성을 제외하고 제한 사항에 기재했지만 검산은 차단하지 않았다. CoC는 카탈로그의 `SkillGemCastOnCritical`을 주면 그룹 전체가 빠지고 PoB의 `SkillGemCastOnCriticalStrike`를 주면 그룹만 남았다. 실제 API가 어떤 표기를 반환하는지는 추가 확인 대상이다.
- **공략 파일** — [공략 변환기](https://github.com/Ochichan/poe2helper/blob/7076213d909b3e0f0409a526532d304bc00b0077/src/engine/universalImport.ts#L1551)에 1.0 카탈로그 ID를 넣은 합성 `.build`를 통과시켰다. `support_skills` 안의 혜성이 경고 없이 빠지고 같은 위치의 일반 보조는 남았다. 게임이 해당 형식으로 발동 주문을 저장하는지는 실제 파일로 검증해야 한다.
- **버전과 패시브** — 새 예제 상태의 기본 계산 버전은 0.5다. 지옥불술사 이름만으로는 [캐릭터 가져오기](https://github.com/Ochichan/poe2helper/blob/7076213d909b3e0f0409a526532d304bc00b0077/src/components/UniversalImportModal.tsx#L460)가 1.0을 강제하지 않는다. 트리 없는 XML은 0.5, `Spec`에 버전만 없으면 번들 선택은 0.5인데 내부 상태는 0.1이 된다. 활성 1.0에 비활성 0.5가 섞이면 [전체 검증](https://github.com/Ochichan/poe2helper/blob/7076213d909b3e0f0409a526532d304bc00b0077/src/engine/pob2XmlCodec.ts#L1301)이 활성 트리까지 막는다. 원본에 1.0이 명시된 단일 트리는 정상 선택됐다. 첨부 화면의 경로는 미확정이다.

| 패시브 ID | 0.5 | 1.0 |
|---|---|---|
| 34419 | Grinning Immolation | Pyromantic Pact |
| 13174 | Pyromantic Pact | Vassal of K'Tash |
| 24135 | Critical Chance | Mana |

두 트리에 모두 있는 숫자 ID도 의미가 달라진다. 누락 노드 수가 0이라는 이유로 자동 변환하면 안 된다.

## 2. 제안하는 구현 순서와 완료 조건

### P0-1. 손실된 입력과 계산 한계를 먼저 표시

- 원본을 해석할 때 그룹 ID, 젬 ID, 누락 이유와 영향 범위를 구조화해 [빌드 상태](../src/types/pob2.ts)에 남긴다. 번역된 경고 문자열에 의존하지 않는다. 입력이 사라진 경우에는 저장·재열기 뒤에도 [검산 차단](https://github.com/Ochichan/poe2helper/blob/7076213d909b3e0f0409a526532d304bc00b0077/src/engine/pob2XmlCodec.ts#L942)이 유지되게 한다. 가져오기와 편집은 허용한다.
- 입력은 온전해도 계약 계산이 빠진 버전이면 해당 결과에 한계를 표시한다. [계산 근거](../src/engine/calculationEvidence.ts), 비교, 거래·최적화, AI와 CLI가 같은 상태를 읽게 한다. 마나 관련 장비의 순위나 증감률을 확정값으로 추천하지 않는다. 기존 저장본에서 이미 버린 젬은 추측해 채우지 않고 원본 재가져오기를 안내한다.
- **완료 조건** — 정상 빌드는 기존 검산을 유지한다. 누락 사례에서는 사유와 해당 스킬을 확인할 수 있고, 다시 가져와 누락이 해소되면 이전 경고가 사라진다.

### P0-2. 입력 보존과 트리 선택

1. [SkillLinkSetup](https://github.com/Ochichan/poe2helper/blob/7076213d909b3e0f0409a526532d304bc00b0077/src/types/pob2.ts#L361)에 순서와 역할을 가진 연결 젬을 표현한다. 메타 젬, 발동 주문, 보조 젬, 빈칸을 구별하고 레벨·품질·타락·활성·파트·통계 세트·그룹 내 선택·무기 세트·합산 수량을 함께 보존한다. 기존 단일 액티브 저장본은 그대로 읽고 편집 데이터의 기준은 한 곳에 둔다. 트리와 아이템이 부여하는 그룹은 출처에 설정을 연결해 엔진 재생성 시 한 번만 적용한다.
2. XML, 압축 코드, 공식 JSON, 공략, 보관함과 WLP2 공유에 같은 변환 규칙을 적용한다. 연결 주문을 독립 시전 스킬로 분리하지 않는다. [젬 식별](../src/engine/guideGemIdentity.ts)에서 검증된 ID 별칭을 우선하고 이름 충돌은 보류한다. [스킬 편집기](../src/views/BuildSkillsPanel.tsx)에서 메타 젬에 주문을 연결하고 주력 주문과 Full DPS 포함 여부를 각각 선택하게 한다.
3. [설정 읽기](https://github.com/Ochichan/poe2helper/blob/7076213d909b3e0f0409a526532d304bc00b0077/src/engine/pob2XmlCodec.ts#L1510)에서 활성 설정의 사용자 지정 블록별 제목·순서·본문·활성 상태를 보존한다. 구형 `Input customMods`와 수첩 생성 옵션이 공존할 때 PoB의 우선순위를 따르고 중복 적용을 막는다. [저장 한도](../src/engine/buildStateGuard.ts)와 XML 이스케이프를 유지하고 잘린 옵션은 표시한다.
4. XML 버전 판정과 실제 파싱을 한 함수로 통일한다. 명시된 활성 트리가 우선이다. 불명확할 때는 두 버전의 전직과 노드 의미를 미리 보여 주고 선택을 받는다. 새 빌드의 1.0 기본값 전환은 예제와 초기 장비 검증 후 적용한다. 기존 0.5 저장본은 유지한다. 진단은 트리별로 보관하고 전환 시 해당 버전으로 다시 검증한다.
5. **완료 조건** — 같은 XML을 엔진에 직접 로드한 결과와 수첩에서 가져와 저장하고 다시 내보낸 결과의 주력 ID, 연결 순서, 설정, 개별 기여 DPS와 합산이 일치한다. 비활성 항목은 꺼진 채로 남는다. 혼합 트리에서 활성 트리 변경 시 이전 결과를 재사용하지 않는다.

### P0-3. 화염술사의 계약을 내장 PoB2 계산에 연결

- [공식 1.0 패치 노트](https://pathofexile2.com/community/post/683), [계약 수치](https://poe2db.tw/Pyromantic_Pact), [높은 마나 기준](https://poe2db.tw/us/High_Mana)을 기준으로 한다. 내장 스킬 데이터에 수치는 있으나 계약 전용 피해와 비용을 적용할 매핑이 빠져 있다. 대마법사의 전역 버프 매핑을 참고하되 피해는 **현재 마나**, 비용은 **최대 마나**로 계산한다.
- 1.0 계약 버프가 켜져 있을 때 집중 유지가 필요 없는 주문에만 적용한다. 현재 마나 100당 4%를 추가 화염 피해로 얻고, 비용률은 스킬 레벨·품질 데이터에서 읽는다. 높은 마나에서는 두 효과가 두 배다. 패시브의 고정 5%는 기존 계산에 한 번만 남긴다. 최대 마나 2,000, 품질 0, 20레벨 예시에서 현재 마나 1,299와 1,300의 버프 기여는 각각 추가 화염 48%와 104%, 다른 비용 보정 전 추가 비용은 122와 244다. 최종 DPS 증가율과 구분한다.
- [공통 Lua 부팅부](../src-tauri/pob2/bridge.lua)에서 로드되는 스킬 매핑에 버전 한정 보완을 적용할 수 있는지 먼저 작은 테스트로 확인한다. 스킬 데이터 초기화와 전역 버프 등록 순서를 지키고 [기존 보완 예시](../scripts/fixtures/pob2-release-mechanics.lua)의 원본 구조 검사 방식을 참고한다. 이 예시 파일 수정만으로 배포 번들에 적용되지는 않는다. 고정 원본, 자체 보완 버전, 지원 여부를 분리하고 상위 PoB2가 효과를 구현하면 이중 적용을 검사한다.
- 현재 마나 입력과 높은 마나 판정 근거를 표시한다. 미입력 시 명시한 가정으로 시나리오를 비교하되 지속 DPS로 단정하지 않는다. 마나 부족·점유·회복·발동 빈도 및 비용 반올림은 실제 동작과 대조한다. 최종 DPS에 일괄 배율을 곱하면 점화·전환·저항·발동과 장비 비교가 어긋난다.
- **완료 조건** — 경계값, 비용과 화염 적중의 독립 기대값이 맞고, 버프를 껐을 때 고정 5%만 남는다. 대마법사 동시 사용, 집중 유지 주문, 공격, 소환수, 발동 주문, 구버전과 상위 버전의 중복 적용을 각각 확인한다.

### P1. 발동 기여도와 회귀 검사

- [Lua 출력](https://github.com/Ochichan/poe2helper/blob/7076213d909b3e0f0409a526532d304bc00b0077/src-tauri/pob2/wl/core.lua#L418)의 발동 출처를 [화면 데이터 타입](https://github.com/Ochichan/poe2helper/blob/7076213d909b3e0f0409a526532d304bc00b0077/src/types/pobPrecise.ts#L58)에 반영한다. 주력 DPS와 합산 DPS, 발동 주문별 기여와 포함 여부를 구분한다. 합산이 0이면 주력값으로 대체하지 않는다. 발동이 없을 때는 연결 누락, 비활성, 무기 세트, 합산 제외, 상태 이상 기회와 에너지 부족을 확인 가능한 범위에서 구별한다.
- **회귀 사례** — 현재 마나 0·99·100·101, 최대치의 65% 직전·정확히 65%·직후, 최대치 0, 예약/비용 변경, 레벨·품질 변화, 다중 주문과 중복 젬, 비활성 보조·액티브, 무기 세트 I/II/III, 구성 전환 A→B→A, 잘못된 선택 인덱스, 큰 설정 블록과 특수문자, 버전 없는 트리와 혼합 트리를 넣는다. 일반 보조 젬과 기존 0.5 빌드는 대조군이다.
- **출시 전** — [실제 엔진 왕복 테스트](../tests/pob2XmlCodecEngine.test.ts)에 합성 빌드를 추가하고 공식 JSON·공략·저장·재열기·AI/CLI 경로를 검사한다. [웹 번들 생성](../scripts/build-pob2-web-bundle.mjs) 후 [동일성 검사](../scripts/verify-pob2-web-parity.mjs)에 새 사례를 포함한다. LuaJIT와 WASM의 합치, 독립 기대값, 실제 게임의 동일 조건 비교를 따로 기록한다. PR 전 [저장소 검사](../AGENTS.md)를 전부 실행한다.

## 3. 재현 명령

현재 관련 Vitest 8개 파일, 176개 테스트는 통과했다. 이번 사례를 추가하기 전의 기준선이다. 아래 명령은 저장소 루트에서 Node와 LuaJIT로 실행했다. 파일을 변경하지 않는다. 테스트 빌더의 `supports` 배열은 두 번째 젬을 같은 그룹에 넣기 위한 입력이다. 판정은 엔진이 내보낸 XML과 `outputs`에서 한다.

- `original`과 `moreMana`에서 마나가 달라져도 연쇄 번개 DPS와 비용이 같다.
- `roundTrip`에서는 혜성과 사용자 지정 옵션이 빠진다. `sameMods`는 사용자 지정 블록만 복원해 주문 누락을 분리한다.

```sh
node --input-type=module <<'JS'
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { runSequence } from './scripts/pob2-run.mjs'
const { outputFiles } = await build({
  entryPoints: ['src/engine/pob2XmlCodec.ts'], bundle: true,
  platform: 'node', format: 'esm', write: false
})
const codec = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
const bundle = Object.fromEntries(['tree','gems','socketables'].map(k =>
  [k, JSON.parse(readFileSync('public/data/pob2/1_0/poe2-' + k + '.json', 'utf8'))]))
const args = {
  class: 'Witch', ascendancy: 'Infernalist', level: 90, nodes: 0,
  ascNodes: 2, keywords: { 'pyromantic pact': 50 },
  groups: [{ active: 'Arc', fullDps: true },
    { active: 'Cast on Elemental Ailment', supports: ['Comet'], fullDps: true }],
  config: { customMods: '+300 to Intelligence\n+200 to Spirit\n1000% increased Spell Damage' }
}
const run = seq => runSequence(seq).results.map(r => {
  if (!r.ok) throw Error(r.error)
  return r.result
})
const { xml } = run([{method:'newBuild'}, {method:'devMakeBuild',args}, {method:'exportXml'}])[2]
const { state, warnings } = await codec.importUniversalBuildCode(xml, bundle)
const exported = codec.exportPob2Xml(state, bundle)
const block = xml.match(/<CustomModifierBlock[^>]*>[\s\S]*?<\/CustomModifierBlock>/)[0]
const cases = {
  original: xml,
  moreMana: xml.replace('+200 to Spirit', '+200 to Spirit\n+1000 to maximum Mana'),
  roundTrip: exported,
  sameMods: exported.includes('<CustomModifierBlock') ? exported : exported.replace('</ConfigSet>', block + '</ConfigSet>')
}
console.log(warnings, codec.pob2VerificationBlockers(state))
const results = run(Object.values(cases).flatMap(xml => [{method:'loadBuild',args:{xml}}, {method:'outputs'}]))
for (const [i, name] of Object.keys(cases).entries()) {
  const { player, fullDps } = results[2*i+1]
  console.log(name, player.Mana, player.ManaCost, player.TotalDPS, player.FullDPS, fullDps?.skills.map(s=>s.name))
}
JS
```
