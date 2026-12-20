# 외부 데이터 검증 기록

2026년 12월 11일 macOS arm64에서 확인했다. GGG 0.5.5, RePoE 0.5.5.10, PoB2 `8909711e`를 사용했다. 실제 출시 빌드에서 확인해야 하는 1.0 전용 구역과 보스 기믹은 캠페인 화면에서 미확인으로 표시한다.

로컬 필수 게이트 13개가 통과했다. TypeScript/Vitest 674개, Rust 앱 테스트 67개, CLI 테스트 5개를 실행했다. 네트워크가 필요한 GGG CDN 테스트 1개는 별도로 실행해 통과했다. 브라우저 시나리오 7개와 릴리스 모드 PoB2 자체 진단도 통과했다. Vite는 주 번들이 500 kB를 초과한다는 경고를 출력했다. [실행 결과](verified.txt)

## 가이드와 패시브

- GGG의 Titan Warrior 예제를 앱의 파일 선택기로 열고 다운로드한 JSON을 원본과 비교했다. 패시브 34개, 스킬 그룹 4개, 장비 슬롯 9개의 값과 순서, 보조젬, 마크업까지 일치했다. 해외 가이드에서 변환한 Stormweaver는 `Sorceress1`으로 저장된다. [GGG 예제](https://www.pathofexile.com/developer/docs/game#exampleBuild) · [재현 스크립트](../../../scripts/guide-smoke.mjs)
- 고정된 GGG 트리에는 레시피가 875개 있다. 앱 트리에서 858개 노드가 일치한다. Self Immolation의 재료는 원본 순서인 `ConcentratedLiquidSuffering`, `LiquidDespair`, `ConcentratedLiquidFear`다. 아틀라스는 노드 575개, 연결선 586개, 루트 7개다. 브라우저에서 배정·해제·재시작과 이전 저장 ID의 보존을 확인했다. [GGG 트리](https://github.com/grindinggear/poe2-skilltree-export/blob/bd87e6512c92b868542eddfb1ba4ea8b6dc2da36/data.json) · [브라우저 검증](../../../scripts/tree-data-smoke.mjs)
- 1~4막 구역 83곳의 자료를 추출했다. 클리어펠은 레벨 2, 거점 1곳, 연결 구역 3곳과 베이라의 냉기 저항 +10% 보상을 표시했다. Spark 추천 보조젬 15개는 저자의 장착 목록과 분리한다. 브라우저에서 추천을 펼친 뒤에도 가이드 원문에 있던 체크박스 2개가 유지됐다. [구역·추천 검증](../../../scripts/campaign-guide-smoke.mjs)

## 로컬 캐릭터 파일

공식 캐릭터 상세 응답 형식을 따른 테스트 파일을 앱의 보관함 파일 선택기로 읽었다. 실제 PoB2에서 레벨 42 Stormweaver, Ashen Staff, Spark 레벨 12·퀄리티 5%, Rapid Casting I 레벨 1, 주 트리와 무기 세트 패시브를 확인했다. 내부 변환이 이미 시작된 뒤 실패하는 파일도 시험해 기존 빌드와 보관함 항목 수가 유지됨을 확인했다. 현재 계산기가 보존하지 못하는 세 번째 무기 세트의 전용 패시브가 있으면 가져오기를 중단한다. 실계정 로그인과 게임 내 표시는 이 검증에 포함되지 않았다. [테스트 파일](../../../tests/fixtures/official-character/sorceress-stormweaver.json) · [보관함 시나리오](../../../scripts/official-character-smoke.mjs)

## 제작과 PoB2

플라스크 78개, 호신부 51개, 주얼 377개, 경로석 108개의 전용 옵션을 DB에서 확인했다. 실제 제작 화면에서 플라스크와 호신부는 마법 옵션 2개, 루비는 희귀 옵션 4개, 1등급 경로석은 희귀 옵션 6개까지 생성했다. 일반 장비는 마법봉의 수동 제작, 실행 취소와 1,000회 반복 실험을 다시 통과했다. 가중치에 실제 드롭 빈도가 없어 확률과 비용은 추정값이다. [제작 검증](../../../scripts/craft-smoke.mjs)

![경로석 1등급에서 옵션 6개와 제작 화폐 소모량을 확인한 화면](waystone.png)

동일한 LuaJIT 호스트와 입력으로 이전 핀 `0ed218c5`와 새 핀을 비교했다. 냉각 30%에서 일반 몬스터의 행동 속도 배율은 0.40에서 0.70, 정점 보스는 0.40에서 0.85가 됐다. 몬스터 레벨 1에 물리 피해 흡수 5%·4%·3%를 설정한 철퇴 공격에서 새 초당 흡수량은 생명력 8.52653, 마나 6.82122, 에너지 보호막 5.11592였다. 이전 생명력 획득량은 9.425였다. 재현 입력과 허용 오차를 네이티브 테스트에 포함했다. [네이티브 회귀 테스트](../../../src-tauri/src/pob2_bridge/tests.rs) · [상위 변경 내역](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/compare/0ed218c5477844352ee8b1465ae895a64245a6e1...8909711e5eb8ff5fd212d4787eb84cf1f380eb1c)

기존 공유 코드의 아틀라스 노드 상한은 200개였다. 공유 코드 검증에서는 현재 배정 가능한 530개 노드와 구형 ID 200개를 한 빌드에 담아 공유 코드로 저장하고 다시 읽어 전체 목록을 비교했다. [공유 코드 회귀 테스트](../../../tests/verifiedTreeData.test.ts)

## GGG 거래소 표본

2026년 12월 10일 09시(KST) 시간대의 CDN 응답에서 시장 818건을 확인했다. Standard의 일반 엑잘티드 오브와 디바인 오브 쌍은 엑잘 160,485개, 디바인 89개가 거래됐다. 이 시간의 거래량 비율은 디바인 1개당 약 1,803.20엑잘이고 거래비 범위는 901~2,667엑잘이었다. 같은 응답의 상위 등급 엑잘 통화는 다른 ID를 쓴다. 데스크톱의 실제 HTTP 경로로 이 응답을 읽고, 앱의 파서에서 Standard 통화 28개의 엑잘 환산값을 확인했다. [GGG 응답](https://web.poecdn.com/api/currency-exchange/poe2/1796860800) · [필드·시간대 명세](https://www.pathofexile.com/developer/docs/reference#currencyexchange)

## 재현

```sh
node scripts/vendor-pob2.mjs --verify --check-source
node scripts/sync-pob2-data.mjs --verify
node scripts/sync-verified-tree-data.mjs --verify
node scripts/sync-external-indices.mjs --verify
node scripts/extract-pob2-craft-db.mjs --verify
npm run build
# Playwright Chromium이 설치된 환경에서 실행한다. 외부 모듈 경로는 PLAYWRIGHT_MODULE로 지정할 수 있다.
node scripts/browser-smoke.mjs
node scripts/guide-smoke.mjs
node scripts/campaign-guide-smoke.mjs
node scripts/craft-smoke.mjs
node scripts/tree-data-smoke.mjs
node scripts/official-character-smoke.mjs
node scripts/exchange-smoke.mjs
cargo test --manifest-path src-tauri/Cargo.toml -p poe2helper --lib official_exchange_hour_through_desktop_transport -- --ignored --nocapture
cargo run --manifest-path src-tauri/Cargo.toml --release --example pob2_selftest
```
