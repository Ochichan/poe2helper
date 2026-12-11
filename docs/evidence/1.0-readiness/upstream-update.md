# 정식 출시 전 1.0 공개 자료 변경 기록

재확인 기준은 2026-12-11 19:22 KST이다. 이 시각 이후의 upstream 변경은 포함하지 않았고, 다운로드·API 응답은 가능한 한 고정 URL과 로컬 SHA로 기록했다.

## 1. PoB2 최신 head·공개 PR

### 확인 결과

PoB2 `dev`의 새 head는 `9a094f8`(#2712)지만, `8522a81` 이후 변경은 CHANGELOG 두 개와 `manifest.xml`뿐이다. 1.0 게임 데이터/젬 bulk snapshot을 추가한 공개 PR은 찾지 못했고, 열린 #2654는 dat-schema 기반 exporter/spec 생성 plumbing일 뿐 “새 데이터”가 아니다.

### 원본 대조

- [최신 commit 9a094f8](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/9a094f80853e72e5ca4a71530363dd5ea478dcb0)은 `Release 0.25.0 (#2712)`이며 부모는 `8522a81`이다. [raw CHANGELOG](https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/9a094f80853e72e5ca4a71530363dd5ea478dcb0/CHANGELOG.md)의 1.0 항목은 1.0 패시브 트리, 3번째 무기 세트, Critical Weakness/Withered/Inevitable Crits, 여러 1.0 mod·condition, Fully Broken armour 25%, Arcane Archery, Trarthan Ingenuity 부분 지원 등 runtime 기능이다.
- [commit 비교](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/compare/8522a8184509b53a9813fe296f57e9b6875925e1...9a094f80853e72e5ca4a71530363dd5ea478dcb0)에서 변경 파일은 `CHANGELOG.md`, `changelog.txt`, `manifest.xml` 세 개뿐이다. 확인 시 [GitHub Releases](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases)의 최신 공개 release는 `v0.24.0`이고 `v0.25.0` tag/release binary는 아직 공개되지 않았다.
- 열린 [#2654](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2654)는 `schema-poe2.min.json`으로 `spec.lua`를 생성하고 `skillGemList.lua`·`skills.lua` exporter의 `GemType`을 고치는 PR이다. 본문도 “Exports are the exact same”이라고 하므로 1.0 데이터 스냅샷으로 분류하지 않는다.
- 현재 열린 1.0 관련 PR은 [#2710](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2710) passive wording, [#2709](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2709) capped scaling/hazard, [#2708](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2708) mod parser, [#2701](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2701) Keystone, [#2683](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2683) Keystone 부분 지원, [#2687](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2687) support-granted skill 계산, [#2713](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2713) item parser 수정이다. 확인한 변경 파일은 Lua 계산/parser/spec이며 `skill_gems.json`, `mods.json`, item bulk export는 없다.

### 앱 반영 판단

- `9a094f8`는 이미 통합된 runtime 변경의 최신 기준으로는 유용하지만, 앱의 1.0 젬·mod·base catalog를 갱신할 다운로드 source는 아니다. PoB2의 기존 1.0 tree/#2707은 이번 조사에서 새 자료로 세지 않는다.
- #2654는 새 client를 읽어 다음 export를 재현할 수 있게 하는 경로이므로 dat-schema 및 GGPK exporter와 함께 “재추출 도구”로 추적할 가치가 있다.

### 미확인 항목

- `v0.25.0`의 실제 설치 release/asset이 아직 없으므로 dev head를 release binary pin으로 사용할 수 없다. 열린 PR의 head branch를 병합하거나 release할 권한/의도는 이 조사 범위에 없다.

## 2. GGG 공지·ExileData와 현재 craft DB

### 확인 결과

GGG #683의 현재 body에만 “오류로 삭제된” caster prefix 네 줄이 복원되어 있고, 현재 craft DB의 52개 ID·문구·최대 수치가 모두 일치한다. ExileData는 같은 `1.0.0.1` 고정 경로가 재생성되어 이전 08:40 UTC archive pin을 대체한다.

### 원본 대조

- 현재 [GGG #683 API](https://pathofexile2.com/internal-api/community/posts/683)의 body SHA-256은 `dac71c3cc3771014864297a88ffd8c533ead8a07bbba8edad8afb4d26342ee8e`이고 `Restored Patch Notes` 아래에 Staff all `+4`(이전 `+6`), Staff specific Spell Gem tags `+5`(이전 `+7`), Wand all `+3`(이전 `+4`), Wand specific Spell Gem tags `+4`(이전 `+5`)를 prefixes로 복원한다. 이전 스냅샷은 `/tmp/ggg-683.json`, 현재 응답은 `/tmp/ggg-683-current.json`에 보존했다.
- [GGG #1420 API](https://pathofexile2.com/internal-api/community/posts/1420)의 body SHA는 `b9c3005ac0cf729cb3271e537bd2cc2c8ae3ff08782732ec2cab25a865b2ca9a`로 기존 스냅샷과 같고, [Kakao #1278 API](https://pathofexile2.com/internal-api/community/posts/1278)의 body SHA도 `3d2d0ec83261a9818ecd01e66504da40f3695185e9ef270e51b12991cc266f08`로 같다. 새 [GGG #1425](https://pathofexile2.com/internal-api/community/posts/1425)와 [Kakao #1442](https://pathofexile2.com/internal-api/community/posts/1442)는 출시/pre-download 안내이며 게임 데이터 표를 추가하지 않는다.
- 현재 [ExileData index](https://data.exiledata.dev/index.json)와 [1.0.0.1 manifest](https://data.exiledata.dev/poe2/1.0.0.1/manifest.json)는 `generatedAt=2026-12-11T09:58:11.437Z`, 1,110 manifest files, archive 9,291,026 bytes, SHA-256 `ef5198bd8d498a252b43c4a930b9817a95fe3944f6f10a3582e3805e94855bec`를 가리킨다. [현재 ZIP](https://data.exiledata.dev/poe2/1.0.0.1/poe2-1.0.0.1.zip)은 로컬 `/private/tmp/poe2helper-release-checks/latest-data/poe2-1.0.0.1.zip`에서 988 entries와 CRC OK로 재확인했다.
- 이전 `/private/tmp/poe2helper-research-trade-20261211/exiledata-manifest.json`/ZIP은 `generatedAt=2026-12-11T08:40:36.134Z`, 1,109 files, SHA-256 `25c98ea4d015c37f1bfc3d7902fd8680fd2647c5d57b2aed1506c0f3e06acce7`이다. 두 manifest의 per-file SHA 비교 결과 added 1개(`pob_tree/1_0/keywords.json`), removed 0개, changed 23개다. 변경 경로는 `base_items.json`, `normalized/base_items.json`, `mods.json`, `mods_by_base.json`, 9개 `base_items/*.json`, 10개 `stat_translations/*_stat_descriptions.json`이며 전체 old/new SHA는 [이전 manifest](</private/tmp/poe2helper-research-trade-20261211/exiledata-manifest.json>)와 [현재 manifest](</private/tmp/poe2helper-release-checks/latest-data/manifest.json>)에 보존했다.
- ZIP 내용의 핵심 record 수는 old/new 모두 mods 18,605, base items 5,921, normalized bases 5,500, mods-by-base top groups 85다. 로컬 expanded tree(`/private/tmp/poe2helper-release-checks/latest-data/old-expanded/poe2-1.0.0.1` 및 `new-expanded/poe2-1.0.0.1`)의 semantic diff는 mod record 676개(domain  변경 676, text 변경 146), base domain 47개 변경, stale stat-translation `trade_stats` 제거를 보인다. 이는 새 ID 수가 늘었다기보다 1.0.0.1 pool/domain·번역 정정이다.
- 현재 direct asset은 [PoB tree.lua](https://data.exiledata.dev/poe2/1.0.0.1/pob_tree/1_0/tree.lua), [tree keywords](https://data.exiledata.dev/poe2/1.0.0.1/pob_tree/1_0/keywords.json)다. tree archive SHA는 `11bc7992d26e0a34403fc1b32fcfbd35ff81c179c535a6c3ec69d4b1162cc1cb`이며, old archive SHA `755e7928050976a5dc9384afb9ada7a56f8a1a73d9c1d1adcd8c74e5c4e9a811`과 다르다.
- [raw mods.min.json](https://data.exiledata.dev/poe2/1.0.0.1/mods.min.json)과 현재 [craft DB](../../../public/data/poe2-release-craft-db.json)는 복원 prefix 52개를 모두 보유한다. 원본 ID를 기준으로 `generation_type=prefix`, ID 존재, token을 제거한 text, source `stats` max와 DB `lines`의 `+N`, required level을 대조한 결과 mismatch 0이다. 그룹별 수/최대치는 wand all 3/+3 (levels 5,35,60), staff all 4/+4 (5,33,55,78), wand element/tag 20/+4 (2,24,48,75), staff element/tag 25/+5 (2,18,36,55,78)이다. DB의 `tier`는 52개 모두 `null`; 이 원본 records에는 명시적 tier field가 없으므로 max는 source stats/text와 required level로만 검증된다.

### 앱 반영 판단

- 앱이 채택할 ExileData pin은 이전 `25c98e...`가 아니라 현재 `ef5198...` manifest/archive여야 한다. 특히 `mods_by_base`와 stat translation은 값이 “추가”된 것이 아니라 invalid pool과 stale trade mapping이 정리된 것이므로, 이전 JSON과 합치면 후보가 되살아날 수 있다.
- 복원 caster prefix는 공식 공지의 네 최대치와 현재 DB가 이미 일치하므로 이 항목만을 이유로 별도 수기 override를 추가할 근거가 없다. 단, `tier:null`은 tier 이름을 확정했다는 뜻이 아니다.

### 미확인 항목

- ExileData는 GGG 공식 배포물이 아닌 독립 community extraction이며 최신 두 patch 보존 정책에 의존한다. [sources/provenance](https://docs.exiledata.dev/sources)와 [downloads policy](https://docs.exiledata.dev/downloads)를 확인했지만, 앱 번들 보존·재배포 정책은 별도 결정이 필요하다.
- ExileData stat translation에서 제거된 `trade_stats`와 raw mod의 spawn weight만으로 실제 crafting 확률/tier odds를 주장할 수 없다. 현재 craft DB 역시 explicit tier를 갖지 않는다.

## 3. dat-schema·exporter·PoE2DB·RePoE·필터

### 확인 결과

마지막 cutoff 직전의 실질적인 새 upstream은 dat-schema와 GGPK exporter다. RePoE와 NeverSink는 1.0 pin으로 사용할 수 없고, PoE2DB는 1.0 사실 확인용 정적 reference이지 검증된 bulk download source가 아니다.

### 원본 대조

- [dat-schema main Atom](https://github.com/poe-tool-dev/dat-schema/commits/main.atom)의 cutoff 직전 head는 `cd9f3ed980b70d7cab32573a6c07b1178e904437`(2026-12-11 10:19:56Z), “Add the PoE 2 columns 1.0.0.1 appended to 9 more tables (#269)”이다. [#269 commit](https://github.com/poe-tool-dev/dat-schema/commit/cd9f3ed980b70d7cab32573a6c07b1178e904437)은 새 `KillstreakThresholds`와 1.0.0.1 appended fields를 포함하지만, 그 appended fields의 의미는 아직 검증되지 않았다. 앞선 [#266](https://github.com/poe-tool-dev/dat-schema/commit/d0ded8de52e872906d9a6a58d3bb4413070ff923)은 1.0.0.1 client가 다르게 읽는 table을 고쳤다.
- [최신 schema-poe2.min.json](https://github.com/poe-tool-dev/dat-schema/releases/download/latest/schema-poe2.min.json)은 release `latest` asset으로, cutoff 직전 metadata는 schema version 7, 1,312 tables, 144 enumerations, `createdAt=2026-12-11T10:20:16Z`다. 이는 DAT layout 해석 입력이지 게임 데이터 snapshot이 아니다.
- [GGPK Explorer v1.17.4](https://github.com/juddisjudd/ggpk-explorer/releases/tag/v1.17.4)은 2026-12-11 09:47:40Z의 최신 exporter release이며, [export 명령](https://github.com/juddisjudd/ggpk-explorer#export)은 설치된 client에서 Game Data/PoB Data/PoB Tree를 추출한다. release asset은 [SHA256SUMS](https://github.com/juddisjudd/ggpk-explorer/releases/download/v1.17.4/SHA256SUMS.txt)를 제공하지만, v1.17.4 자체가 1.0 JSON snapshot은 아니다.
- [RePoE fork 최신 commit](https://github.com/repoe-fork/poe2/commit/4eb0262760c83dde068921479bfa689bb9d576cd)은 `Version 0.5.5.10`(2026-11-29)이다. [NeverSink PoE2 main](https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2/commit/1fc5b3ab99644388263fc991f832d9fac24a1f5d)은 `0.10.4.a`(2026-10-15) 이후 갱신이 없어 1.0 filter download로 확인되지 않는다.
- 현재 [PoE2DB home](https://poe2db.tw/us/)과 [Version 1.0.0 page](https://poe2db.tw/us/Version_1.0.0)은 Release 1.0, Act 5/6와 신규 gem/item reference를 보여주지만, 안정적인 versioned bulk API/download 계약은 확인하지 못했다.

### 앱 반영 판단

- 다음 client patch에서도 재현 가능한 경로는 `dat-schema latest → GGPK Explorer v1.17.4로 1.0 client export → ExileData manifest/record/SHA 비교`다. schema가 새 table/field를 읽는다고 해서 그 field의 앱 의미론이 확정되는 것은 아니다.
- 지금 앱에 바로 pin할 새 결과물은 현재 ExileData archive/manifest이고, dat-schema와 GGPK Explorer는 다음 regeneration을 위한 도구다. RePoE/PoE2DB/NeverSink를 1.0 bulk source로 pin하지 않는다.

### 미확인 항목

- `KillstreakThresholds` 및 #269의 appended fields는 이름/배치만 확인했고 값의 의미·실제 runtime 사용처는 확인하지 않았다. exporter를 실행해 1.0.0.1 client와 row size/enum을 대조해야 한다.
- PoE2DB에는 현재 확인 가능한 static HTML만 있고 공식 bulk snapshot/API가 없다. NeverSink/RePoE에서도 cutoff까지 1.0 downloadable data/filter release를 찾지 못했다.

## 4. 카카오·글로벌 Trade2

카카오 items는 일시적으로 HTTP 502를 반환했으나 재조회에서 정상 응답했다. 양쪽 언어에서 items, stats, static의 각 행을 정규화해 마지막 정상 캐시와 비교했다. 항목 추가·삭제·내용 변경은 0건이었고 일부 stats 행의 순서만 달랐다.

| API | 글로벌 행 | 카카오 행 |
| --- | ---: | ---: |
| items | 3,898 | 3,892 |
| stats | 8,217 | 8,217 |
| static | 673 | 673 |

이 수치는 API 원본의 행 수다. 앱의 기존 저장본과 공통 키로 비교하면 stats는 추가 18개·누락 118개·내용 차이 318개, static은 추가 24개·누락 148개·내용 차이 1개였다. 마지막 API 응답이 그대로라는 결과와 앱 사전이 일치하는지는 비교 기준이 다르다. 양쪽 리그 목록은 Standard와 Hardcore였으며 출시 리그의 호가·거래량을 측정할 수 없었다. [글로벌 items](https://www.pathofexile.com/api/trade2/data/items) · [카카오 items](https://poe.kakaogames.com/api/trade2/data/items) · [카카오 stats](https://poe.kakaogames.com/api/trade2/data/stats) · [카카오 static](https://poe.kakaogames.com/api/trade2/data/static) · [리그 목록](https://www.pathofexile.com/api/trade2/data/leagues)

## 21:22 KST 재확인

`repoe-fork/poe2`와 별도로 PoBR이 사용하는 `ackness/repoe`에서 20:48 KST에 1.0.0.1 국제판 facts ZIP을 공개했다. 실제 다운로드의 SHA-256을 배포 체크섬과 대조했고, 공격 계수·속도 8,440개가 앱과 일치했다. PoBR의 공개 WASM은 0.5.5.10이며 1.0 데이터 채택 PR은 검증 중이다. [배포 파일](https://github.com/ackness/repoe/releases/tag/facts/1.0.0.1-1) · [채택 PR](https://github.com/ackness/pobr/pull/447) · [다른 계산기 검산](independent-dps.md)

20:26·20:41의 Trade2 신규 8쌍은 글로벌과 카카오 원문에서 확인했다. 앱 사전은 기존 8,157행에 8행을 추가했고, 1.0 제작 모드와 연결할 때는 현행 API 양쪽에 남아 있는 8,065쌍을 별도로 사용한다. [거래 속성 대조](trade-stats-update.md)

## 21:29 KST 공식 PoB2 배포

PoB2가 2026-12-11 21:29:48 KST에 정식판 v0.25.0을 공개했다. 태그는 앞서 검사한 `dev` 커밋 `9a094f80853e72e5ca4a71530363dd5ea478dcb0`을 가리킨다. Windows 설치 파일과 포터블 ZIP이 공개됐고 포터블 ZIP 420,499,210바이트를 내려받아 게시된 SHA-256과 대조했다. 1.0 트리와 세 번째 무기 세트가 포함됐다. 배포본에 포함된 젬과 계산기의 실제 검사는 [DPS 검산 기록](independent-dps.md)에 있다. [공식 릴리스](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases/tag/v0.25.0)
