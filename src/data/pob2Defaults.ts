import type { EquippedGearSlot, GearSlotId, Pob2BuildState, SkillLinkSetup } from '../types/pob2';

export const INITIAL_POB2_GEAR: Record<GearSlotId, EquippedGearSlot> = {
  weapon: {
    slotId: 'weapon',
    slotKo: '주 무기',
    runeSlotKeys: ['wand', 'caster', 'weapon'],
    itemClass: 'Wand',
    rarity: 'rare',
    nameKo: '심연의 시선 (조율 마법봉)',
    baseType: '조율 마법봉',
    itemLevel: 82,
    physMin: 48,
    physMax: 84,
    eleMin: 95,
    eleMax: 185,
    attacksPerSec: 1.5,
    weaponCritPct: 10.5,
    maxSockets: 2,
    socketedIds: ['storm-rune', 'soul-core-of-azcapa'],
    modLines: [
      '모든 주문 스킬 레벨 +4',
      '주문 피해 92% 증가',
      '시전 속도 22% 증가',
      '치명타 확률 45% 증가',
      '치명타 피해 보너스 +38%',
    ],
  },
  offhand: {
    slotId: 'offhand',
    slotKo: '보조 장비',
    runeSlotKeys: ['focus', 'armour'],
    itemClass: 'Focus',
    rarity: 'rare',
    nameKo: '오리아스 성물 집중구',
    baseType: '타살리오 집중구',
    itemLevel: 81,
    energyShield: 310,
    runicWard: 220,
    maxSockets: 1,
    socketedIds: ['soul-core-of-citaqualotl'],
    modLines: [
      '모든 주문 스킬 레벨 +2',
      '주문 피해 68% 증가',
      '시전 속도 18% 증가',
      '모든 원소 저항 +24%',
    ],
  },
  helmet: {
    slotId: 'helmet',
    slotKo: '투구',
    runeSlotKeys: ['helmet', 'armour'],
    nameKo: '성소의 왕관',
    baseType: '카마산 티아라',
    itemLevel: 81,
    energyShield: 280,
    evasion: 420,
    runicWard: 160,
    maxSockets: 1,
    socketedIds: ['mind-rune'],
    modLines: [
      '최대 생명력 +85',
      '최대 에너지 보호막 +110',
      '지능 +32',
      '카오스 저항 +28%',
    ],
  },
  body_armour: {
    slotId: 'body_armour',
    slotKo: '갑옷',
    runeSlotKeys: ['body armour', 'armour'],
    nameKo: '정복자의 룬 수호 예복',
    baseType: '사악한 예복',
    itemLevel: 83,
    armour: 1450,
    evasion: 1850,
    energyShield: 620,
    runicWard: 420,
    maxSockets: 2,
    socketedIds: ['soul-core-of-citaqualotl', 'iron-rune'],
    modLines: [
      '최대 생명력 +120',
      '정신력 +48',
      '모든 원소 저항 +28%',
      '굴절 확률 +22%',
    ],
  },
  gloves: {
    slotId: 'gloves',
    slotKo: '장갑',
    runeSlotKeys: ['gloves', 'armour'],
    nameKo: '신속의 비단 장갑',
    baseType: '정교한 장갑',
    itemLevel: 80,
    evasion: 680,
    energyShield: 190,
    maxSockets: 1,
    socketedIds: ['glacial-rune'],
    modLines: [
      '최대 생명력 +74',
      '공격 및 시전 속도 14% 증가',
      '치명타 피해 보너스 +28%',
      '카오스 저항 +18%',
    ],
  },
  boots: {
    slotId: 'boots',
    slotKo: '장화',
    runeSlotKeys: ['boots', 'armour'],
    nameKo: '질풍 발걸음 장화',
    baseType: '세케마 샌들',
    itemLevel: 81,
    evasion: 760,
    energyShield: 210,
    maxSockets: 1,
    socketedIds: ['desert-rune'],
    modLines: [
      '최대 생명력 +88',
      '이동 속도 30% 증가',
      '모든 원소 저항 +22%',
      '민첩 +24',
    ],
  },
  amulet: {
    slotId: 'amulet',
    slotKo: '목걸이',
    runeSlotKeys: ['amulet', 'jewellery'],
    nameKo: '바라쉬타 성좌 목걸이',
    baseType: '태양 목걸이',
    itemLevel: 82,
    spirit: 15,
    maxSockets: 0,
    socketedIds: [],
    modLines: [
      '모든 주문 스킬 레벨 +3',
      '정신력 +35',
      '치명타 피해 보너스 +36%',
      '모든 능력치 +38',
    ],
  },
  ring_1: {
    slotId: 'ring_1',
    slotKo: '반지 1',
    runeSlotKeys: ['ring', 'jewellery'],
    nameKo: '폭풍의 서약 반지',
    baseType: '사파이어 반지',
    itemLevel: 80,
    maxSockets: 0,
    socketedIds: [],
    modLines: [
      '최대 생명력 +72',
      '시전 속도 14% 증가',
      '모든 원소 저항 +22%',
      '카오스 저항 +16%',
    ],
  },
  ring_2: {
    slotId: 'ring_2',
    slotKo: '반지 2',
    runeSlotKeys: ['ring', 'jewellery'],
    nameKo: '천둥 각인 반지',
    baseType: '자수정 반지',
    itemLevel: 80,
    maxSockets: 0,
    socketedIds: [],
    modLines: [
      '최대 생명력 +68',
      '원소 피해 34% 증가',
      '치명타 확률 25% 증가',
      '카오스 저항 +18%',
    ],
  },
  belt: {
    slotId: 'belt',
    slotKo: '허리띠',
    runeSlotKeys: ['belt'],
    nameKo: '수호자의 중량 허리띠',
    baseType: '실용 허리띠',
    itemLevel: 81,
    armour: 520,
    runicWard: 180,
    maxSockets: 0,
    socketedIds: [],
    modLines: [
      '최대 생명력 +105',
      '힘 +34',
      '모든 원소 저항 +22%',
    ],
  },
};

export const INITIAL_POB2_SKILLS: SkillLinkSetup[] = [
  {
    id: 'sk-main-1',
    nameKo: '주력 6링크 딜링 스킬',
    activeSkillId: 'VarashtaKelariCommand10',
    gemLevel: 20,
    quality: 20,
    linkSockets: 6,
    supportIds: [
      'SupportConcentratedAreaPlayer',
      'SupportElementalFocusPlayer',
      'SupportLightningPenetrationPlayer',
      'SupportRapidCastingPlayerTwo',
      'SupportIncreasedCriticalDamagePlayer',
    ],
    enabled: true,
  },
  {
    id: 'sk-sub-arc',
    nameKo: '보조 맵핑 스킬 (아크 5링크)',
    activeSkillId: 'ArcPlayer',
    gemLevel: 20,
    quality: 15,
    linkSockets: 5,
    supportIds: [
      'SupportElementalFocusPlayer',
      'SupportControlledDestructionPlayer',
      'SupportLightningPenetrationPlayer',
      'SupportRapidCastingPlayerTwo',
    ],
    enabled: true,
  },
  {
    id: 'sk-aura-1',
    nameKo: '정신력 버프: 바람의 무희',
    activeSkillId: 'WindDancerPlayer',
    gemLevel: 20,
    quality: 0,
    linkSockets: 3,
    supportIds: [],
    enabled: true,
  },
  {
    id: 'sk-aura-2',
    nameKo: '정신력 버프: 음산한 연회',
    activeSkillId: 'GrimFeastPlayer',
    gemLevel: 20,
    quality: 0,
    linkSockets: 3,
    supportIds: [],
    enabled: true,
  },
  {
    id: 'sk-aura-3',
    nameKo: '정신력 버프: 대마법사',
    activeSkillId: 'ArchmagePlayer',
    gemLevel: 20,
    quality: 0,
    linkSockets: 3,
    supportIds: [],
    enabled: true,
  },
];

export function createInitialPob2State(): Pob2BuildState {
  return {
    buildName: '1.0 바라쉬타 진 명령 스타터',
    classId: 'Sorceress',
    ascendancyId: 'Disciple of Varashta',
    level: 84,
    rule10ZeroTreeCrit: true,
    rule10AllowDupSupports: false,
    allocatedNodeIds: [],
    socketedJewels: {},
    gear: INITIAL_POB2_GEAR,
    skills: INITIAL_POB2_SKILLS,
    activeSkillSetupId: 'sk-main-1',
    enemyResPct: 30,
    enemyLevel: 82,
  };
}

/**
 * Compatibility baseline reused by legacy estimates, tests, and version transitions.
 * Uses 100% PoB2 0.5-compatible skills and translatable Korean gear mods so the
 * embedded PoB2 LuaJIT engine calculates real DPS with zero missing-gem warnings
 * while `createFreshAppStartupPob2State()` owns the current new-user version.
 */
export const APP_STARTUP_POB2_GEAR: Record<GearSlotId, EquippedGearSlot> = {
  ...INITIAL_POB2_GEAR,
  body_armour: {
    ...INITIAL_POB2_GEAR.body_armour,
    modLines: [
      '최대 생명력 +120',
      '정신력 +48',
      '모든 원소 저항 +28%',
      '굴절 등급 22% 증가',
    ],
  },
};

export const APP_STARTUP_POB2_SKILLS: SkillLinkSetup[] = [
  {
    id: 'sk-main-arc',
    nameKo: '주력 6링크 주문 (아크)',
    activeSkillId: 'ArcPlayer',
    gemLevel: 20,
    quality: 20,
    linkSockets: 6,
    supportIds: [
      'SupportElementalFocusPlayer',
      'SupportLightningPenetrationPlayer',
      'SupportRapidCastingPlayerTwo',
      'SupportConsideredCastingPlayer',
      'SupportIncreasedCriticalDamagePlayer',
    ],
    enabled: true,
  },
  {
    id: 'sk-sub-spark',
    nameKo: '보조 맵핑 스킬 (스파크 5링크)',
    activeSkillId: 'SparkPlayer',
    gemLevel: 20,
    quality: 15,
    linkSockets: 5,
    supportIds: [
      'SupportElementalFocusPlayer',
      'SupportLightningPenetrationPlayer',
      'SupportRapidCastingPlayerTwo',
      'SupportIncreasedCriticalDamagePlayer',
    ],
    enabled: true,
  },
  ...INITIAL_POB2_SKILLS.slice(2),
];

export const DEFAULT_PATCH_05_ESTIMATE_RULES = {
  rule10ZeroTreeCrit: false,
  rule10AllowDupSupports: true,
} as const;

export function createAppStartupPob2State(): Pob2BuildState {
  return {
    buildName: '소서리스 아크 번개 주문 스타터',
    classId: 'Sorceress',
    ascendancyId: 'Stormweaver',
    level: 84,
    ...DEFAULT_PATCH_05_ESTIMATE_RULES,
    allocatedNodeIds: [],
    socketedJewels: {},
    gear: structuredClone(APP_STARTUP_POB2_GEAR),
    skills: structuredClone(APP_STARTUP_POB2_SKILLS),
    activeSkillSetupId: 'sk-main-arc',
    enemyResPct: 30,
    enemyLevel: 82,
  };
}

/** New installations start on 1.0 without rewriting existing or compatibility 0.5 states. */
export function createFreshAppStartupPob2State(): Pob2BuildState {
  const legacy = createAppStartupPob2State();
  const gear = structuredClone(legacy.gear);
  // PoB2 0.28.1 (1.0.1) moved campaign Spirit bonuses to detached quest-reward passive nodes,
  // so give the fresh 1.0 starter enough Spirit on gear to reserve Grim Feast (30) + Archmage (100).
  gear.body_armour.modLines = gear.body_armour.modLines.map((line) =>
    line === '정신력 +48' ? '정신력 +68' : line,
  );
  gear.amulet.modLines = [
    ...gear.amulet.modLines.map((line) => (line === '정신력 +35' ? '정신력 +68' : line)),
    '지능 +80',
    '민첩 +80',
  ];
  const skills = legacy.skills
    .filter((setup) => setup.activeSkillId !== 'WindDancerPlayer')
    .map((setup) => ({
      ...setup,
      gemLevel: 10,
      supportIds: setup.supportIds.map((id) =>
        id === 'SupportLightningPenetrationPlayer' ? 'SupportElementalPenetrationPlayer' : id,
      ),
    }));
  return {
    ...legacy,
    patchMode: '1.0',
    treeVersion: '1_0',
    rule10ZeroTreeCrit: true,
    rule10AllowDupSupports: false,
    gear,
    skills,
  };
}
