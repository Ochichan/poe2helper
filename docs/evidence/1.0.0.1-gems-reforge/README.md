# PoE 2 1.0.0.1 젬 피해와 재련 근거

2026년 12월 11일 KST, 정식 오픈 전 패치 서버가 가리킨 클라이언트에서 추출했다. [GGG 패치 인덱스](https://patch-poe2.poecdn.com/1.0.0.1/Bundles2/_.index.bin)와 [원본 번들 경로·슬라이스·SHA-256](sources.json)을 기준으로 한다. 슬라이스의 offset과 size는 번들을 풀었을 때의 바이트 단위다.

## 기본 타격

[레벨별 CSV](primary-attack-levels.csv)는 신규 공격 젬 3종의 기본 타격을 담는다. 장비로 올린 레벨을 포함해 원본에 있는 1~40을 그대로 남겼다. CSV의 마지막 열은 평균 무기 피해 100과 초당 실제 명중 2회를 고정한 예시다. 치명타, 적 방어, 자세, 폭발, 출혈, 파도, 원반, 쌍수 추가타는 예시에서 제외했다. 공격 속도를 조정하면 초당 명중 수도 다시 산출해야 한다.

- GGG가 공개한 젬 경로에서 출발해 BaseItemTypes → SkillGems → GemEffects → GrantedEffects → 기본 GrantedEffectStatSets를 연결했다. 세 젬 모두 효과 ID와 기본 스탯 세트 ID의 문자열이 일치한다. [GGG 공식 젬 경로](https://pathofexile2.com/news/1420)
- 이 패치와 위 SHA에서 GrantedEffects의 행 폭은 298바이트, 기본 스탯 세트 외래 키의 시작은 169바이트다. GrantedEffectStatSetsPerLevel의 행 폭은 180바이트다. 각 행 시작에서 스탯 세트 키는 0, 젬 레벨은 16, 기본 피해 보정 정수는 176바이트에 있다. 정수는 리틀 엔디언이다. 당시 커뮤니티 스키마의 두 행 폭은 각각 297, 185였다. 다음 패치에서는 파일 해시와 구조를 다시 확인해야 한다.
- 무기 피해 배율은 1 + 원시 보정 정수 / 10000이다. 공격 속도 보정은 GrantedEffectsPerLevel의 동일 효과·레벨 행에서 읽었다. 각 스탯 세트에 레벨 1~40이 중복·누락 없이 있다. 보조 효과의 배율 결합 규칙은 별도로 적용해야 한다. [PoB2 추출 코드](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/45fa34211c8f920adbe704b239be1159bfb96861/src/Export/Scripts/skills.lua)

## 재련

[특수 접미 CSV](bloodforged-suffixes.csv)는 1.0.0.1 Mods에서 ConquerorsCurrencyTypes의 혈흔 재료가 참조하는 세력 태그(1354~1358)를 ImplicitTags에 가진 67행이다. 67개 행의 Domain은 30, GenerationType은 2다. 희귀도·실전 등장 가능 여부와 개별 아이템의 최종 후보 풀은 추가 검증이 필요하다.

- KeywordPopups는 일반 각인이 아이템의 통상 옵션 풀에서 교체되고 혈흔 각인은 전용 옵션으로 교체된다고 설명한다. 일반 각인은 여러 개를 붙일 수 있고, 이미 분열된 아이템에는 새 일반 각인을 못 붙이며, 혈흔 각인은 아이템당 하나다. 업그레이드 각인은 기존 옵션의 티어를 한 단계 올리는 별도 방식이다.
- 전체 Mods 18,605행의 SpawnWeight_Values에 등장한 값은 0과 1뿐이었다. 위 67행에는 0이 60개, 1이 113개 있었고 GenerationWeight_Values는 모두 비어 있었다. CSV에는 태그 순서를 보존했다. 실제 확률을 추정하려면 동일 패치·재료·베이스·아이템 레벨·남은 옵션·다른 각인 조건의 실제 시도 결과를 성공과 실패 모두 기록하고, 목표별 빈도와 이항 신뢰구간을 산출해야 한다.

앱의 기존 재련 모델은 약병을 태그 필터로 사용하며 수기 가중치를 합산한다. 이번 조사는 실제 플레이나 앱 배포에 앞서 클라이언트 원본에서 확인할 수 있는 범위를 기록한 것이다.
