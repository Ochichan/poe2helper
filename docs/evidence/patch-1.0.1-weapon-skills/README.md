# PoE 2 1.0.1 (12월 24일 패치) 및 무기 부여 스킬(원소 방출 등) 검증 증거

이 디렉터리는 **v1.0.13** 릴리스에 포함된 **무기 부여 스킬(혈흔/원소 방출 포함)** 지원과 **PoE 2 1.0.1 (2026-12-23~24 패치)** 전수 동기화가 실제 PoB2 0.28.1 LuaJIT·Lua 5.4 WASM 엔진에서 정확히 동작함을 기계적으로 검증한 결과물입니다.

## 1. 업스트림 고정 버전

| 데이터 소스 | 고정 커밋 / 버전 | SHA-256 |
|---|---|---|
| PoB2 (`PathOfBuildingCommunity/PathOfBuilding-PoE2`) | `cce19dded62c037ef570ebbcb7080dc18adb83cb` (v0.28.1) | 번들 `6900a5cd35a33efd4aa402dd36af6bf949cfa8adcd56d435931cc8c2d278b261` |
| ExileData | `1.0.1.2.2` (`poe2-1.0.1.2.2.zip`) | 아카이브 `2dc206549f9a11f98aa30991bbe261e3d0f60734cb5ff918a2510238d1e86620` |
| GGG 공식 패시브 트리 (`grindinggear/poe2-skilltree-export`) | `1a72b08b75823aae3110523a81f164a99511e7e7` | 5,417 노드 · 6,430 엣지 · 963 성유 레시피 · 337 skillOverrides |
| Kakao Trade2 1.0.1 스탯 사전 | `2026-12-25T04:38:38.050Z` (9,459 스탯 쌍) | `canonicalSha256` `a5e757e31fc628a9ecc295438ebcefef609b7bed1522c9b879589f4cc9ec9ae4` |

## 2. 무기 부여 스킬 · 원소 방출(Elemental Discharge) 실측 증거

- 증거 JSON: [weapon-skills-proof.json](./weapon-skills-proof.json)
- 자동화 테스트:
  - TypeScript / Vitest (LuaJIT + WASM): `tests/weaponGrantedSkills101.test.ts`
  - Rust / Tauri PoB2 브리지: `src-tauri/src/pob2_bridge/tests.rs` (`bloodmarked_weapon_skill_crafting_and_damage_scaling`)

### 2-1. 원소 방출(`TriggeredElementalDischargeOnConsumeIgnitePlayer`) 마법봉 단계별 실측 (Lv90 인퍼널리스트, 적 저항 30%)

| 시나리오 | PoB2 LuaJIT 평균 피해 | PoB2 WASM 평균 피해 | 절대 오차 |
|---|---:|---:|---:|
| `Attuned Wand` + `Grants Skill: Level 19 Elemental Discharge` (기본) | `1122.66` | `1122.66` | `0` |
| + `+3 to Level of all Spell Skills` (`+3 주문 스킬 레벨`) | `1747.13` | `1747.13` | `0` |
| + `Elemental Focus` + `Concentrated Area` (`source="Item:1:..."` 보조 젬 연결) | `2839.375` | `2839.375` | `0` |

> 기본 피나클 보스 저항(50%) 조건의 Rust 브리지 테스트에서도 동일하게 `801.9` → `1247.95` (+3 주문 스킬) → `2028.125` (+원소 집중·집중된 범위)으로 정확히 스케일링됩니다.

### 2-2. 정복자 혈흔 발동 스킬 14종 전수 검증

`weapon-skills-proof.json`의 `bloodmarkedTriggerSkillsVerified` 결과: **14 / 14 통과** (`Elemental Discharge`, `Accelerated Growth`, `Ice Fragments`, `Moonbeam`, `Crater`, `Skittering Stone`, `Flesh Chunks`, `Impaling Blade`, `Poison Pustule`, `Blood Pool`, `Grasp of Darkness`, `Blood Nova`, `Bone Shrapnel`, `Buried Blade`).

## 3. LuaJIT ↔ WASM 패리티 및 화염술의 맹약(Pyromantic Pact) 검증

- WASM 골든 패리티: [wasm-parity.json](./wasm-parity.json)
  - 7종 골든 빌드 × 162개 핵심 필드 전체 통과 (**최대 상대 오차 `worstRelErr: 0`**)
  - 추가 XML 4종 및 샌드박스 보안 검사 6종 전체 통과
- 화염술의 맹약(`wl-pact-v1`) 패리티: [pact-parity.json](./pact-parity.json)
  - 1.0.1 인퍼널리스트 마나 노드 변경(`8% → 3%`) 반영 후 7개 시나리오 · 14회 LuaJIT↔WASM 비교 · `nodePower` 추가/제거 프리뷰 전부 통과

## 4. 12월 24일 (1.0.1) 주요 패치 반영 확인

- **회오리바람(Cyclone) +28% 버프**: Lv1 / Lv20 / Lv40 계수 `18 / 56 / 149` → **`23 / 72 / 190`**
- **엘드라의 피 약병(Bloodvial of Eldra) 방패·집중구·버클러 4종 추가** (혈흔 접미어 `70 → 74`종):
  - `ConquerorsShieldFociAdditionalTotem1`, `ConquerorsShieldFociCooldownRecovery1`, `ConquerorsShieldFociReducedCritDamageTaken1`, `ConquerorsShieldMaxBlock1`
- **코마키의 피 약병(Bloodvial of Komaki) 셉터 2종 활성화**:
  - `ConquerorsSceptreAlliesGainRage1`, `ConquerorsSceptrePuppetMasterEffect1`
- **신규 소켓 장착물**: `Bat Idol` (`박쥐 우상`, 소켓 장착물 `318 → 319`종)
- **패시브 트리 1.0.1**: `Explosives Expert` 등 반영 (5,417 노드 · 963 성유 레시피 · 337 클래스 오버라이드)
- **PoB2 1.0 XML `gemId` 정합성 수정**: `pob2CodecGemIds10.json`이 PoB2 `gemsByGameId`의 공식 `gameId`를 내보내도록 수정하여 `Tree:`/`Item:` 부여 스킬 토글 및 모든 1.0 보조 젬 라운드트립 보장
