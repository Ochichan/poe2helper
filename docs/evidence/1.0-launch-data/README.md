# 1.0 출시 자료 검증

2026년 12월 11일, macOS의 Chrome에서 배포용 빌드를 열었다. 외부 요청을 차단하고 앱에 동봉한 자료만 사용했다.

## 듀얼리스트와 인게임 가이드 형식

| 편집기에서 선택한 전직 | 다운로드한 파일의 `ascendancy` | 다운로드한 파일의 패시브 ID |
|---|---|---|
| 나이트 · Knight | `Duelist2` | `AscendancyDuelist2Notable7` (Honourbound) |
| 마스터 앳 암즈 · Master at Arms | `Duelist1` | `AscendancyDuelist1StyleSelection2` (Lessons in War) |

각 전직으로 무기 세트 III 패시브와 주무기·보조 장비 메모가 있는 가이드 파일을 열어 패시브와 Null Trap을 추가하고 보조 젬을 연결했다. 다운로드한 JSON에서 `Metadata/Items/Gems/SkillGemNullTrap`과 `Metadata/Items/Gem/SupportGemDeatheater`의 철자를 확인했다. 다른 파일로 편집기를 비운 뒤 다운로드본을 다시 열고 새로고침했다. 두 번째 다운로드의 모든 필드가 첫 번째와 같았고 계산기의 활성 빌드도 처음과 같았다. 직업이 없는 가이드에 듀얼리스트를 직접 지정한 경우에도 Resolute Technique의 공식 ID가 저장됐다. [브라우저 재현 스크립트](../../../scripts/launch-data-smoke.mjs)

[듀얼리스트 편집 화면](duelist-guide.png) · [마스터 앳 암즈 트리 화면](duelist-tree.png)

PoB2 개발판이 내보내는 `weapon_set: 3`, `Weapon3`, `Offhand3`도 보존된다. 세트 III의 슬롯 메모는 해당 레벨 구간의 무기 메모에 표시된다. 공식 젬 경로 149개와 세트 III 패시브·장비 메모를 한 파일에 넣어 브라우저에서 열고 다시 내려받았으며, 입력과 출력의 JSON 필드가 모두 일치했다. 이 검사는 가이드 파일의 호환성을 확인한다. [상위 PoB2의 세트 III 내보내기 테스트](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/45fa34211c8f920adbe704b239be1159bfb96861/spec/System/TestBuildExportPoE2_spec.lua)

## 패시브와 감정 주입

GGG의 패시브 ID 5,422개와 주입 레시피 960개를 고정된 PoB2 데이터에 대조했다. 앱에는 노드 5,399개와 화면 연결선 6,408개가 표시된다. 레시피 942개는 표시 노드에 연결된다. 나머지 18개는 레시피 검색에서 찾을 수 있다. 브라우저에서 그래프 밖의 Kaom’s Blessing을 검색해 재료 3개의 순서를 확인했다. [GGG 1.0.0](https://github.com/grindinggear/poe2-skilltree-export/releases/tag/1.0.0) · [검증한 PoB2 #2711 반영본](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/8522a8184509b53a9813fe296f57e9b6875925e1)

듀얼리스트로 노드 2455를 열면 GGG가 그 직업에 지정한 `duelist_class_start2`와 공격 피해 8%가 보인다. 같은 위치의 기본 노드는 투사체 피해다. 클래스별 교체 223쌍과 전직별 교체 13쌍을 확인했다. 드루이드의 두 쌍은 원본 그래프에 위치가 없어 좌표를 부여하지 않았다. [교체 데이터 회귀 테스트](../../../tests/launchTreeClassOverrides.test.ts)

## 선택형 패시브

GGG가 `variantEffects`에 공개한 부모 노드 15개와 선택 효과 47개를 읽었다. 패스파인더의 Brew Concoction(57141)에서 Explosive를 선택한 뒤 Shattering(18940)으로 변경했다. 새로고침 후 다시 같은 노드를 열었을 때 보이는 5개 중 Shattering만 선택돼 있었다. 앱은 GGG가 공개한 1레벨 스킬 정보와 캐릭터 계산 결과를 구별해 표시한다. [저장된 선택 화면](shattering-choice.png) · [GGG 1.0.0 원본](https://raw.githubusercontent.com/grindinggear/poe2-skilltree-export/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18/data.json)

고정 PoB2 커밋 `8522a818…`의 실제 트리 객체를 GGG 고정 입력과 독립 대조했다. 부모 15개와 선택 효과 47개의 순서·ID·이름·능력치가 모두 일치했다. PoB2가 공통 능력치를 각 선택지에 반복하는 Target: Cadigan's Forge(15622), Path Seeker, Lead the Crusade, Lucid Dreaming도 별도로 확인했다. 같은 이름인 15622의 네 선택지는 앱에서 부여 스킬을 함께 표시해 구별한다.

브라우저의 [저장값](brew-selection.json)을 같은 커밋의 LuaJIT 계산에 입력했다. 90레벨 패스파인더, 장비 0개에서 Brew Concoction(57141)을 Explosive(38004)로 배정·저장·재로드한 뒤 Shattering(18940)으로 변경해 다시 저장·재로드했다. 두 XML 모두 네이티브 `VariantOverride`를 보존했다. 재로드 후 패시브가 직접 부여한 `ExplosiveConcoctionPlayer`(519.9909 DPS)와 `ShatteringConcoctionPlayer`(471.661872 DPS)가 `fromTree`로 계산됐으며 아이템은 0개였다. 이 수치는 무장비 재현 빌드의 엔진 진단값이다. [네이티브 결과 JSON](passive-variant-native-report.json) · [검증 스크립트](../../../scripts/check-pob2-passive-variants.mjs)

[이전 계산 결과](passive-choice-report.json)는 PoB2 #2711 이전 `9749e7f0…`에서 선택 효과 노드가 없었던 상태와 진단 어댑터를 기록한 역사적 대조군으로 그대로 보존한다. 현재 지원 판정에는 위 네이티브 결과를 사용한다.

## 필터와 젬

GGG 공지에서 방패 재분류 47개, 신규 아이템 394개, 이름 변경 59개, 삭제 91개와 빌드 가이드용 젬 경로 149개를 추출했다. 브라우저에서 그룹 복사는 `Class == "Tower Shields"`, 개별 행 복사는 `BaseType == "Splintered Tower Shield"`가 클립보드에 쓰였다. 옛 이름 Ancient Greatblade로 검색했을 때 `BaseType == "Chieftain Sword"`가 복사됐다. 삭제된 Marching Mace는 검색으로만 확인할 수 있다. [GGG 공지](https://pathofexile2.com/community/post/1420) · [검증에 사용한 공지 본문](../../../scripts/data/official-post-1420.json)

[이름 변경 검색과 복사 화면](filter-rename.png)

## 재현 명령

아래 명령을 저장소 루트에서 실행한다. 브라우저 검증에는 Playwright와 Chrome 또는 Chromium이 필요하다. 기본 설치 경로와 다르면 `PLAYWRIGHT_MODULE`과 `CHROMIUM_PATH`로 지정한다.

```sh
npm ci
npm run verify:official-launch
node scripts/sync-launch-tree-data.mjs --verify
node scripts/launch-tree-class-overrides.mjs --verify
node scripts/check-pob2-1-0-tree.mjs
node scripts/check-pob2-sync-ready.mjs
npm run build
node scripts/launch-data-smoke.mjs
node scripts/guide-smoke.mjs
node scripts/tree-data-smoke.mjs
```

네이티브 선택 검사는 LuaJIT과 [정확한 PoB2 소스](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/tree/8522a8184509b53a9813fe296f57e9b6875925e1)로 재현한다. `POB2_NATIVE_VARIANTS_SRC`에 체크아웃의 절대 경로를 지정한다.

```sh
node scripts/check-pob2-passive-variants.mjs --source-dir "$POB2_NATIVE_VARIANTS_SRC" \
  --selection-file docs/evidence/1.0-launch-data/brew-selection.json > /tmp/poe2-passive-variants.json
cmp /tmp/poe2-passive-variants.json docs/evidence/1.0-launch-data/passive-variant-native-report.json
```

현재 계산 번들은 0.5다. 공식 1.0 ID로 가이드를 만들 수 있는 것과 해당 빌드의 DPS를 계산할 수 있는 것은 각각 검증했다. 실제 게임 클라이언트의 파일 로드는 출시 후 확인할 항목이다. 젬 레벨별 전체 수치, 제작 확률, 아틀라스 연결과 5·6막 보상은 버전이 확인되는 추출본이 필요하다. [계산 번들 핀](../../../src-tauri/pob2/PIN.json) · [실환경 QA 절차](../../RELEASE_1_0_AND_QA.md)

## 로컬 게이트 결과

- Node 26.13.1에서 설치, TypeScript, Vite 빌드를 실행했다. PoB2 소스 경로와 로컬·모의 AI 평가를 켠 Vitest는 68개 파일의 782개 테스트가 모두 통과했다. Vite는 메인 번들의 크기 경고를 출력했다.
- Rust CLI 5개와 앱 라이브러리 67개 테스트가 통과했다. 기본 제외된 GGG CDN 실호출 테스트 1개도 별도로 실행해 통과했다. rustfmt, Clippy, ToS 가드, Semgrep, cargo-deny 및 PoB2 1,004개 번들 파일 원본 대조가 통과했다.
- 출시 자료·가이드·아틀라스 브라우저 검증이 통과했다. #46 통합 후 무기 세트별 캔버스·키보드 배정과 AI 제안 승인·재로드도 확인했다. 필터·젬 공지는 공식 응답을 저장한 자료로 다시 생성했다. 출시판 Windows 게임 클라이언트에서의 가이드 로드와 인게임 수치는 별도 QA 대상이다.
