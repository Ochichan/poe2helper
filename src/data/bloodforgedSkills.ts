import type { ItemCategory } from '../types/poe2';

export interface BloodforgedTriggerSkill {
  readonly modId: string;
  /** Exact PoB2 ModParser.lua `Grants Skill: Level N <name>` target name. */
  readonly grantedSkillNameEn: string;
  /** Official Kakao Trade2 `skill.*` Korean skill name. */
  readonly grantedSkillNameKo: string;
  /** PoB2 grantedEffectId resolved by ModParser.lua for the item-granted skill. */
  readonly skillId: string;
  /** Secondary skillId if ExileData/runtime catalogue differs from PoB2 ModParser (e.g. Ice Fragments). */
  readonly altSkillId?: string;
  /** Exact English fractured mod line(s) from PoB2 ModBloodmarked.lua. */
  readonly modLinesEn: readonly string[];
  /** Official Kakao Trade2 Korean fractured mod line(s). */
  readonly modLinesKo: readonly string[];
  /** Base spawn tags with weight > 0 in ModBloodmarked.lua / ExileData 1.0.1.2.2. */
  readonly spawnTags: readonly string[];
  /** Corresponding app ItemCategory values for UI filtering. */
  readonly categories: readonly ItemCategory[];
  readonly aliasesEn?: readonly string[];
  readonly aliasesKo?: readonly string[];
  /** True when GGG currently sets spawn weight 0 (kept for pasting/editing legacy or custom items). */
  readonly zeroWeight?: boolean;
}

export interface BloodforgedDirectGrantSkill {
  readonly modId: string;
  readonly grantedSkillNameEn: string;
  readonly grantedSkillNameKo: string;
  readonly skillId: string;
  readonly modLineEn: string;
  readonly modLineKo: string;
  readonly spawnTags: readonly string[];
  readonly categories: readonly ItemCategory[];
}

/**
 * Single source of truth for all 14 Conquerors Bloodmarked trigger skills in PoE2 1.0.1
 * (cross-verified against PoB2 0.28.1 ModBloodmarked.lua, ModParser.lua, Skills/other.lua,
 * ExileData 1.0.1.2.2, and live Kakao Trade2 stats).
 */
export const BLOODFORGED_TRIGGER_SKILLS: readonly BloodforgedTriggerSkill[] = [
  {
    modId: 'ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1',
    grantedSkillNameEn: 'Elemental Discharge',
    grantedSkillNameKo: '원소 방출',
    skillId: 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
    modLinesEn: ['Trigger Elemental Discharge when you Consume Ignite'],
    modLinesKo: ['점화 소모 시 원소 방출 발동'],
    spawnTags: ['wand', 'staff'],
    categories: ['wand', 'staff'],
  },
  {
    modId: 'ConquerorsGrantsTriggerAcceleratedGrowthOnDrench1',
    grantedSkillNameEn: 'Accelerated Growth',
    grantedSkillNameKo: '가속된 성장',
    skillId: 'TriggeredAcceleratedGrowthOnDrenchPlayer',
    modLinesEn: ['Trigger Accelerated Growth when you Drench an enemy'],
    modLinesKo: ['적을 흠뻑 적시면 가속된 성장 발동'],
    spawnTags: ['staff', 'wand'],
    categories: ['staff', 'wand'],
  },
  {
    modId: 'ConquerorsGrantsTriggerIceFragmentsOnHitVsFrozenEnemy1',
    grantedSkillNameEn: 'Ice Fragments',
    grantedSkillNameKo: '얼음 파편',
    skillId: 'IceFragmentsPlayer',
    altSkillId: 'TriggeredIceFragmentsOnHitPlayer',
    modLinesEn: ['Trigger Ice Fragments when you Hit a Frozen enemy'],
    modLinesKo: ['동결된 적 명중 시 얼음 파편 발동'],
    spawnTags: ['spear', 'crossbow', 'warstaff'],
    categories: ['spear', 'crossbow', 'quarterstaff'],
  },
  {
    modId: 'ConquerorsGrantsSpendPowerChargeToTriggerMoonbeamOnHit1',
    grantedSkillNameEn: 'Moonbeam',
    grantedSkillNameKo: '달의 광선',
    skillId: 'TriggeredMoonbeamFromPowerChargePlayer',
    modLinesEn: ['Spend a Power Charge if able when you Hit an enemy to Trigger Moonbeams'],
    modLinesKo: ['적 명중 시 가능한 경우 권능 충전을 소모하여 달의 광선 발동'],
    spawnTags: ['warstaff', 'spear', 'talisman'],
    categories: ['quarterstaff', 'spear', 'talisman'],
    aliasesEn: ['Moonbeams'],
  },
  {
    modId: 'ConquerorsGrantsSpendEnduranceChargeToTriggerCraterOnSlamLanding1',
    grantedSkillNameEn: 'Crater',
    grantedSkillNameKo: '분화구',
    skillId: 'TriggeredCraterFromEnduranceChargePlayer',
    modLinesEn: ['Spend an Endurance Charge if able when you Slam to Trigger Crater'],
    modLinesKo: ['강타 시 가능하면 인내 충전을 소모하여 분화구 발동'],
    spawnTags: ['mace', 'talisman'],
    categories: ['mace', 'talisman'],
  },
  {
    modId: 'ConquerorsGrantsTriggerSkitteringStoneOnSlam1',
    grantedSkillNameEn: 'Skittering Stone',
    grantedSkillNameKo: '달리는 돌',
    skillId: 'TriggeredSkitteringStoneOnSlamPlayer',
    modLinesEn: ['Trigger Skittering Stone on Slam'],
    modLinesKo: ['강타 시 달리는 돌 발동'],
    spawnTags: ['mace', 'talisman', 'warstaff'],
    categories: ['mace', 'talisman', 'quarterstaff'],
  },
  {
    modId: 'ConquerorsGrantsTriggerFleshChunksOnKill1',
    grantedSkillNameEn: 'Flesh Chunks',
    grantedSkillNameKo: '살점 덩어리',
    skillId: 'TriggeredFleshChunksOnKillPlayer',
    modLinesEn: ['Trigger Flesh Chunks on kill'],
    modLinesKo: ['처치 시 살점 덩어리 발동'],
    spawnTags: ['sword', 'talisman'],
    categories: ['sword', 'talisman'],
  },
  {
    modId: 'ConquerorsGrantsTriggerImpalingBladeOnHeavyStun1',
    grantedSkillNameEn: 'Impaling Blade',
    grantedSkillNameKo: '꿰뚫는 칼날',
    skillId: 'TriggeredImpalingBladeOnStunPlayer',
    modLinesEn: ['Trigger Impaling Blade when you Heavy Stun an enemy'],
    modLinesKo: ['적 강력 기절 시 꿰뚫는 칼날 발동'],
    spawnTags: ['dagger', 'sword'],
    categories: ['dagger', 'sword'],
  },
  {
    modId: 'ConquerorsGrantsTriggerToxicPustuleOnPoison1',
    grantedSkillNameEn: 'Poison Pustule',
    grantedSkillNameKo: '독성 농포',
    skillId: 'TriggeredToxicPustuleOnPoisonPlayer',
    modLinesEn: ['Trigger Toxic Pustule when you Poison an enemy'],
    modLinesKo: ['적을 중독시켰을 시 맹독성 농포 발동'],
    spawnTags: ['dagger', 'bow'],
    categories: ['dagger', 'bow'],
    aliasesEn: ['Toxic Pustule', 'Toxic Pustules'],
    aliasesKo: ['맹독성 농포'],
  },
  {
    modId: 'ConquerorsSwordVampiricSandDisks1',
    grantedSkillNameEn: 'Blood Pool',
    grantedSkillNameKo: '피 웅덩이',
    skillId: 'TriggeredSandDiskBloodGroundPlayer',
    modLinesEn: [
      'Your Sand Disks are Vampiric',
      'Trigger Blood Pool when your Sand Disks expire',
    ],
    modLinesKo: [
      '모래 원반이 흡혈',
      '모래 원반이 만료될 때 피 웅덩이 발동',
    ],
    spawnTags: ['sword'],
    categories: ['sword'],
  },
  {
    modId: 'ConquerorsDaggerEngulfInDarknessChaosSkills1',
    grantedSkillNameEn: 'Grasp of Darkness',
    grantedSkillNameKo: '어둠의 장악',
    skillId: 'EngulfedInDarknessFromHitWithChaosSkillsPlayer',
    modLinesEn: ['Trigger Engulf In Darkness on Hit with Chaos Skills'],
    modLinesKo: ['카오스 스킬 명중 시 어둠에 휩싸기 발동'],
    spawnTags: ['dagger'],
    categories: ['dagger'],
    aliasesEn: ['Engulf In Darkness'],
    aliasesKo: ['어둠에 휩싸기'],
  },
  {
    modId: 'ConquerorsBeltGrantsTriggerBloodNovaOnUsingLifeFlask1',
    grantedSkillNameEn: 'Blood Nova',
    grantedSkillNameKo: '피 폭발',
    skillId: 'TriggeredBloodNovaFromLifeFlaskPlayer',
    modLinesEn: ['Trigger Blood Nova when you use a Life Flask'],
    modLinesKo: ['생명력 플라스크 사용 시 피 폭발 발동'],
    spawnTags: ['belt'],
    categories: ['belt'],
  },
  {
    modId: 'ConquerorsGrantsTriggerBoneShrapnelOnPin1',
    grantedSkillNameEn: 'Bone Shrapnel',
    grantedSkillNameKo: '뼈 파편',
    skillId: 'TriggeredBoneShrapnelOnPinPlayer',
    modLinesEn: ['Trigger Bone Shrapnel when Pinning an enemy'],
    modLinesKo: ['적 고정 시 뼈 파편 발동'],
    spawnTags: ['wand', 'staff'],
    categories: ['wand', 'staff'],
    aliasesEn: ['Bone Shrapnel Explosion'],
    zeroWeight: true,
  },
  {
    modId: 'ConquerorsGrantsSpendFrenzyChargeToTriggerBuriedBladeOnHit1',
    grantedSkillNameEn: 'Buried Blade',
    grantedSkillNameKo: '묻힌 칼날',
    skillId: 'TriggeredBuriedBladeFromFrenzyChargePlayer',
    modLinesEn: ['Spend a Frenzy Charge if able when Hitting an enemy to Trigger Buried Blade'],
    modLinesKo: ['적 명중 시 가능한 경우 격분 충전을 소모하여 묻힌 칼날 발동'],
    spawnTags: ['sword', 'dagger', 'spear'],
    categories: ['sword', 'dagger', 'spear'],
    zeroWeight: true,
  },
];

export const BLOODFORGED_DIRECT_GRANT_SKILLS: readonly BloodforgedDirectGrantSkill[] = [
  {
    modId: 'ConquerorsAmuletUnleash1',
    grantedSkillNameEn: 'Unleash',
    grantedSkillNameKo: '촉발',
    skillId: 'UnleashPlayer',
    modLineEn: 'Grants Skill: Unleash',
    modLineKo: '스킬 부여: 촉발',
    spawnTags: ['amulet'],
    categories: ['amulet'],
  },
  {
    modId: 'ConquerorsAmuletImpurty1',
    grantedSkillNameEn: 'Impurity',
    grantedSkillNameKo: '부정함',
    skillId: 'ImpurityPlayer',
    modLineEn: 'Grants Skill: Impurity',
    modLineKo: '스킬 부여: 부정함',
    spawnTags: ['amulet'],
    categories: ['amulet'],
  },
  {
    modId: 'ConquerorsAmuletSpellslinger1',
    grantedSkillNameEn: 'Spellslinger',
    grantedSkillNameKo: '주문투척',
    skillId: 'MetaSpellslingerPlayer',
    modLineEn: 'Grants Skill: Spellslinger',
    modLineKo: '스킬 부여: 주문투척',
    spawnTags: ['amulet'],
    categories: ['amulet'],
  },
  {
    modId: 'ConquerorsAmuletSigilOfPower1',
    grantedSkillNameEn: 'Sigil of Power',
    grantedSkillNameKo: '힘의 부적',
    skillId: 'SigilOfPowerPlayer',
    modLineEn: 'Grants Skill: Sigil of Power',
    modLineKo: '스킬 부여: 힘의 부적',
    spawnTags: ['amulet'],
    categories: ['amulet'],
  },
  {
    modId: 'ConquerorsBodyArmourWitheringPresence1',
    grantedSkillNameEn: 'Withering Presence',
    grantedSkillNameKo: '고사시키는 존재',
    skillId: 'WitheringPresencePlayer',
    modLineEn: 'Grants Skill: Withering Presence',
    modLineKo: '스킬 부여: 고사시키는 존재',
    spawnTags: ['body_armour'],
    categories: ['body_armour'],
  },
  {
    modId: 'ConquerorsBodyArmourHeartOfIce1',
    grantedSkillNameEn: 'Heart of Ice',
    grantedSkillNameKo: '얼음의 심장',
    skillId: 'HeartOfIcePlayer',
    modLineEn: 'Grants Skill: Heart of Ice',
    modLineKo: '스킬 부여: 얼음의 심장',
    spawnTags: ['body_armour'],
    categories: ['body_armour'],
  },
  {
    modId: 'ConquerorsBootsDecompose1',
    grantedSkillNameEn: 'Decompose',
    grantedSkillNameKo: '부패',
    skillId: 'CorpseCloudPlayer',
    modLineEn: 'Grants Skill: Decompose',
    modLineKo: '스킬 부여: 부패',
    spawnTags: ['boots'],
    categories: ['boots'],
  },
  {
    modId: 'ConquerorsBeltPurityOfFire1',
    grantedSkillNameEn: 'Purity of Fire',
    grantedSkillNameKo: '불의 순수함',
    skillId: 'PurityOfFirePlayer',
    modLineEn: 'Grants Skill: Purity of Fire',
    modLineKo: '스킬 부여: 불의 순수함',
    spawnTags: ['belt'],
    categories: ['belt'],
  },
  {
    modId: 'ConquerorsBeltPurityOfIce1',
    grantedSkillNameEn: 'Purity of Ice',
    grantedSkillNameKo: '얼음의 순수함',
    skillId: 'PurityOfIcePlayer',
    modLineEn: 'Grants Skill: Purity of Ice',
    modLineKo: '스킬 부여: 얼음의 순수함',
    spawnTags: ['belt'],
    categories: ['belt'],
  },
  {
    modId: 'ConquerorsBeltPurityOfLightning1',
    grantedSkillNameEn: 'Purity of Lightning',
    grantedSkillNameKo: '번개의 순수함',
    skillId: 'PurityOfLightningPlayer',
    modLineEn: 'Grants Skill: Purity of Lightning',
    modLineKo: '스킬 부여: 번개의 순수함',
    spawnTags: ['belt'],
    categories: ['belt'],
  },
];

/** Official Kakao Trade2 Korean labels for all 73 PoB2 Bloodmarked mods. */
export const BLOODMARKED_MOD_KO_BY_ID: Readonly<Record<string, string>> = {
  ConquerorsAmuletBlindOnWarcry1: '함성이 실명 유발',
  ConquerorsAmuletBloodGroundBoost1: '원소 지대 효과로 향상될 수 있는 스킬이 피의 지대로도 향상될 수 있음',
  ConquerorsAmuletGainDarknessChaosSkills1: '카오스 스킬 명중 시 어둠 1 획득',
  ConquerorsAmuletImpurty1: '스킬 부여: 부정함',
  ConquerorsAmuletOpeningStrikeLeech1: '최초 일격 시 물리 공격 피해의 30%를 생명력으로 흡수',
  ConquerorsAmuletSigilOfPower1: '스킬 부여: 힘의 부적',
  ConquerorsAmuletSpellslinger1: '스킬 부여: 주문투척',
  ConquerorsAmuletUnleash1: '스킬 부여: 촉발',
  ConquerorsAmuletWarcrySkillLevels1: '모든 함성 스킬 젬 레벨 +(2-3)',
  ConquerorsBeltAdditionalCharmSlot1: '호신부 슬롯 +1',
  ConquerorsBeltGrantsTriggerBloodNovaOnUsingLifeFlask1: '생명력 플라스크 사용 시 피 폭발 발동',
  ConquerorsBeltLeftRingEffect1: '장착 중인 왼쪽 반지로 받는 보너스 (15-20)% 증가',
  ConquerorsBeltMagebloodLegacy1: 'Legacy of (1-14)',
  ConquerorsBeltPurityOfFire1: '스킬 부여: 불의 순수함',
  ConquerorsBeltPurityOfIce1: '스킬 부여: 얼음의 순수함',
  ConquerorsBeltPurityOfLightning1: '스킬 부여: 번개의 순수함',
  ConquerorsBeltRightRingEffect1: '장착 중인 오른쪽 반지로 받는 보너스 (15-20)% 증가',
  ConquerorsBodyArmourAvoidArmourBreak1: '받는 방어구 파괴 100% 감소',
  ConquerorsBodyArmourDexAppliesToEle1: '회피의 (10-15)%가 원소 피해 감소도 부여',
  ConquerorsBodyArmourGainLifeAsEnergyShield1: '최대 생명력의 (5-10)%를 추가 에너지 보호막 최대치로 획득',
  ConquerorsBodyArmourHeartOfIce1: '스킬 부여: 얼음의 심장',
  ConquerorsBodyArmourImmuneToCorruptedBlood1: '타락한 피가 플레이어에게 유발될 수 없음',
  ConquerorsBodyArmourManaRecoupFromEle1: '받은 원소 피해의 (15-20)%를 생명력으로 회생',
  ConquerorsBodyArmourWitheringPresence1: '스킬 부여: 고사시키는 존재',
  ConquerorsBootsDecompose1: '스킬 부여: 부패 (이동 시 발동)',
  ConquerorsBootsImmuneToChill1: '냉각에 면역',
  ConquerorsBootsImmuneToFreeze1: '동결될 수 없음',
  ConquerorsBowAttacksRepeat1: '반복 가능 공격이 (15-25)% 확률로 1회 추가로 반복',
  ConquerorsBowNaturesArchonOnOvergrow1: '식물이 과성장하면 (20-30)% 확률로 자연의 집정관 획득',
  ConquerorsBowPoisonOnHit1: '공격 명중 시 항상 중독 유발',
  ConquerorsCasterPhysicalSpellsInflictBleed1: '물리 주문 명중이 출혈 유발',
  ConquerorsCrossbowLastBoltBleeds1: '석궁의 마지막 볼트 명중 시 출혈 유발',
  ConquerorsCrossbowMergingProjectiles1: '(15-25)% 확률로 합쳐지는 스킬의 투사체 2배',
  ConquerorsDaggerAmbushingCorruptedBlood1: '매복 명중이 피해의 (30-50)%와 동일한 타락한 피 유발',
  ConquerorsDaggerEngulfInDarknessChaosSkills1: '카오스 스킬 명중 시 어둠에 휩싸기 발동',
  ConquerorsGlovesApplyHauntedOnBlind1: '적을 실명시키면 6초 동안 빙의 유발',
  ConquerorsGlovesBlindEffect1: '실명 효과 (40-50)% 증가',
  ConquerorsGlovesCriticalCullingStrike1: '치명타 시 마무리 타격 가능',
  ConquerorsGlovesPinConsumption1: '희귀/고유 대상에게 유발하는 고정 소모 가능 횟수 +1',
  ConquerorsGrantsSpendEnduranceChargeToTriggerCraterOnSlamLanding1: '강타 시 가능하면 인내 충전을 소모하여 분화구 발동',
  ConquerorsGrantsSpendFrenzyChargeToTriggerBuriedBladeOnHit1: '적 명중 시 가능한 경우 격분 충전을 소모하여 묻힌 칼날 발동',
  ConquerorsGrantsSpendPowerChargeToTriggerMoonbeamOnHit1: '적 명중 시 가능한 경우 권능 충전을 소모하여 달의 광선 발동',
  ConquerorsGrantsTriggerAcceleratedGrowthOnDrench1: '적을 흠뻑 적시면 가속된 성장 발동',
  ConquerorsGrantsTriggerBoneShrapnelOnPin1: '적 고정 시 뼈 파편 발동',
  ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1: '점화 소모 시 원소 방출 발동',
  ConquerorsGrantsTriggerFleshChunksOnKill1: '처치 시 살점 덩어리 발동',
  ConquerorsGrantsTriggerIceFragmentsOnHitVsFrozenEnemy1: '동결된 적 명중 시 얼음 파편 발동',
  ConquerorsGrantsTriggerImpalingBladeOnHeavyStun1: '적 강력 기절 시 꿰뚫는 칼날 발동',
  ConquerorsGrantsTriggerSkitteringStoneOnSlam1: '강타 시 달리는 돌 발동',
  ConquerorsGrantsTriggerToxicPustuleOnPoison1: '적을 중독시켰을 시 맹독성 농포 발동',
  ConquerorsHelmetGainGloryOnWarcry1: '함성 사용 시 스킬이 영광 (3-5) 생성',
  ConquerorsHelmetReducedCurseDuration1: '저주 스킬의 스킬 효과 지속시간 (-50-30)% 감소',
  ConquerorsHelmetVampireShrines1: '획득하는 성소 버프가 흡혈의 성소 버프가 됨',
  ConquerorsMaceSlamsInflictImpales1: '강타 스킬 명중 시 꿰뚫기 (1-2)회 유발',
  ConquerorsMarakethRingBreakArmourOnStun1: '적 강력 기절 시 방어구의 (10-25)% 파괴',
  ConquerorsMarakethRingEnemyStormElementalResistance1: '폭풍 안 적들의 모든 원소 저항 -(25-15)%',
  ConquerorsMarakethRingReservationEfficiency1: '스킬의 점유 효율 (5-10)% 증가',
  ConquerorsMarakethRingSkillSpeedInStorm1: '직접 사용하는 폭풍 스킬 안에서 스킬 속도 (10-12)% 증가',
  ConquerorsMarakethRingWindSkillLevel1: '모든 바람 스킬 젬 레벨 +1',
  ConquerorsMeleeStrikesSplash1: '타격이 방사 피해를 줌',
  ConquerorsQuarterstaffDazeOnHitChance1: '명중 시 (10-20)% 확률로 혼미',
  ConquerorsQuarterstaffFreezeConsumption1: '유발하는 동결이 제거되기 전 소모 가능 횟수 +1',
  ConquerorsSceptreAlliesGainRage1: '최근 격노 획득 시 존재 범위 내 동료 초당 격노 3 재생',
  ConquerorsSceptrePuppetMasterEffect1: '인형사 효과 (20-30)% 증가',
  ConquerorsShieldFociAdditionalTotem1: '소환 가능한 토템 최대치 +1',
  ConquerorsShieldFociCooldownRecovery1: '재사용 대기시간 회복 속도 (20-30)% 증가',
  ConquerorsShieldFociReducedCritDamageTaken1: '플레이어에 대한 명중의 치명타 피해 보너스 (75-100)% 감소',
  ConquerorsShieldMaxBlock1: '최대 막기 확률 +(2-4)%',
  ConquerorsSpearCorruptedBlood1: '물리 명중 피해의 (25-35)%와 동일한 타락한 피 유발',
  ConquerorsSwordVampiricSandDisks1: '모래 원반이 흡혈 / 만료 시 피 웅덩이 발동',
  ConquerorsTalismanAllFormsLunarBlessing1: '곰 및 와이번 형상일 때 달의 축복 유지',
  ConquerorsTalismanAllFormsWalkingCalamity1: '늑대인간 및 와이번 형상일 때 걸어다니는 대재난 유지',
  ConquerorsTrapExtractAdditionalImpale1: '(25-40)%의 초과 확률로 추가 꿰뚫기 1개 추출',
};

const SKILL_LEVEL_BY_MIN_ILVL: ReadonlyArray<readonly [number, number]> = [
  [90, 20],
  [81, 19],
  [78, 18],
  [72, 17],
  [66, 16],
  [64, 15],
  [58, 14],
  [52, 13],
  [46, 12],
  [41, 11],
  [36, 10],
  [31, 9],
  [26, 8],
  [22, 7],
  [18, 6],
  [14, 5],
  [10, 4],
  [6, 3],
  [3, 2],
];

export function defaultGrantedSkillLevelForItemLevel(itemLevel?: number | null): number {
  const ilvl = typeof itemLevel === 'number' && Number.isFinite(itemLevel) && itemLevel > 0 ? Math.floor(itemLevel) : 82;
  for (const [minIlvl, skillLevel] of SKILL_LEVEL_BY_MIN_ILVL) {
    if (ilvl >= minIlvl) return skillLevel;
  }
  return 1;
}

const MOD_ORIGIN_SUFFIXES = new Set([
  'implicit', 'fractured', 'rune', 'crafted', 'enchant', 'desecrated',
  '고정', '분열', '룬', '인챈트', '제작',
]);

function stripModDecorations(line: string): string {
  if (line.length > 500) return '';
  let text = line.trim();
  while (text.startsWith('{')) {
    const close = text.indexOf('}');
    if (close <= 1) break;
    text = text.slice(close + 1);
  }
  text = text.trim();
  if (text.endsWith(')')) {
    const open = text.lastIndexOf('(');
    if (open > 0) {
      const origin = text.slice(open + 1, -1).trim().toLowerCase();
      if (MOD_ORIGIN_SUFFIXES.has(origin)) {
        text = text.slice(0, open).trim();
      }
    }
  }
  return text.replace(/\s+/g, ' ');
}

function normalizeLookup(value: string): string {
  return stripModDecorations(value).toLowerCase();
}

const TRIGGER_BY_LINE = new Map<string, BloodforgedTriggerSkill>();
const TRIGGER_BY_NAME = new Map<string, BloodforgedTriggerSkill>();
const DIRECT_BY_LINE = new Map<string, BloodforgedDirectGrantSkill>();
const DIRECT_BY_NAME = new Map<string, BloodforgedDirectGrantSkill>();
export const BLOODFORGED_TRIGGER_BY_MOD_ID: ReadonlyMap<string, BloodforgedTriggerSkill> = new Map(
  BLOODFORGED_TRIGGER_SKILLS.map((entry) => [entry.modId, entry]),
);

for (const entry of BLOODFORGED_TRIGGER_SKILLS) {
  for (const line of [...entry.modLinesEn, ...entry.modLinesKo]) {
    TRIGGER_BY_LINE.set(normalizeLookup(line), entry);
  }
  for (const name of [
    entry.grantedSkillNameEn,
    entry.grantedSkillNameKo,
    ...(entry.aliasesEn ?? []),
    ...(entry.aliasesKo ?? []),
  ]) {
    TRIGGER_BY_NAME.set(normalizeLookup(name), entry);
  }
}

for (const entry of BLOODFORGED_DIRECT_GRANT_SKILLS) {
  DIRECT_BY_LINE.set(normalizeLookup(entry.modLineEn), entry);
  DIRECT_BY_LINE.set(normalizeLookup(entry.modLineKo), entry);
  DIRECT_BY_NAME.set(normalizeLookup(entry.grantedSkillNameEn), entry);
  DIRECT_BY_NAME.set(normalizeLookup(entry.grantedSkillNameKo), entry);
}

export function findBloodforgedTriggerByModLine(line: string): BloodforgedTriggerSkill | null {
  return TRIGGER_BY_LINE.get(normalizeLookup(line)) ?? null;
}

export function findBloodforgedTriggerBySkillName(name: string): BloodforgedTriggerSkill | null {
  return TRIGGER_BY_NAME.get(normalizeLookup(name)) ?? null;
}

export function findBloodforgedDirectByModLine(line: string): BloodforgedDirectGrantSkill | null {
  return DIRECT_BY_LINE.get(normalizeLookup(line)) ?? null;
}

export function findBloodforgedDirectBySkillName(name: string): BloodforgedDirectGrantSkill | null {
  return DIRECT_BY_NAME.get(normalizeLookup(name)) ?? null;
}

export function isGrantsSkillLine(line: string): boolean {
  if (line.length > 500) return false;
  const clean = stripModDecorations(line);
  return /^grants\s+skill\s*:/i.test(clean) || /^스킬\s*부여\s*:/i.test(clean);
}

/**
 * Ensures any Bloodmarked trigger mod line has a corresponding implicit `Grants Skill: Level N <Name>`
 * line so PoB2 creates the granted skill group on weapons and belts even when a user only adds
 * the fractured trigger suffix.
 */
export function ensureGrantedSkillImplicitLines(modLines: readonly string[], itemLevel?: number | null): string[] {
  const existingGrants = new Set<string>();
  for (const line of modLines) {
    const clean = stripModDecorations(line);
    const m =
      clean.match(/^grants\s+skill\s*:\s*(?:level\s+\d+(?:\.\d+)?\s+)?(.+)$/i) ||
      clean.match(/^스킬\s*부여\s*:\s*(?:(?:레벨\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*레벨)\s+)?(.+)$/);
    if (!m) continue;
    const matched = findBloodforgedTriggerBySkillName(m[1]);
    existingGrants.add((matched?.grantedSkillNameEn ?? m[1]).trim().toLowerCase());
  }

  const additions: string[] = [];
  const defaultLevel = defaultGrantedSkillLevelForItemLevel(itemLevel);
  for (const line of modLines) {
    const trig = findBloodforgedTriggerByModLine(line);
    if (!trig) continue;
    const key = trig.grantedSkillNameEn.toLowerCase();
    if (existingGrants.has(key)) continue;
    existingGrants.add(key);
    additions.push(`Grants Skill: Level ${defaultLevel} ${trig.grantedSkillNameEn}`);
  }
  return additions.length > 0 ? [...additions, ...modLines] : [...modLines];
}

export function bloodforgedTriggerSkillsForCategory(category: ItemCategory): BloodforgedTriggerSkill[] {
  return BLOODFORGED_TRIGGER_SKILLS.filter((entry) => !entry.zeroWeight && entry.categories.includes(category));
}

export function bloodforgedDirectGrantSkillsForCategory(category: ItemCategory): BloodforgedDirectGrantSkill[] {
  return BLOODFORGED_DIRECT_GRANT_SKILLS.filter((entry) => entry.categories.includes(category));
}
