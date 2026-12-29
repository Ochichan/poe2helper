import {
  DEFAULT_BUILD_CONFIG,
  QUEST_REWARDS_ALL_DONE,
  mergeBuildConfig,
  sameBuildConfig,
} from '../engine/buildConfigEngine';
import { gearTextSignature } from '../engine/gearTextSignature';
import { itemCopyForParsing } from '../engine/itemCopyText';
import { readWeaponDamageProperties } from '../engine/weaponDamageProperties';
import { DEFAULT_PATCH_05_ESTIMATE_RULES } from './pob2Defaults';
import type {
  EquippedGearSlot,
  GearSlotId,
  Pob2BuildState,
  Pob2CharmSlot,
  Pob2FlaskSlot,
  Pob2PatchMode,
  Pob2PatchModeProfile,
} from '../types/pob2';

export interface Poe2ItemBaseTemplate {
  id: string;
  slotId: GearSlotId;
  nameKo: string;
  nameEn: string;
  runeSlotKeys: string[];
  itemLevel: number;
  maxSockets: number;
  physMin?: number;
  physMax?: number;
  eleMin?: number;
  eleMax?: number;
  attacksPerSec?: number;
  weaponCritPct?: number;
  armour?: number;
  evasion?: number;
  energyShield?: number;
  runicWard?: number;
  spirit?: number;
  implicitMods: string[];
}

export interface Poe2UniqueItemDef {
  id: string;
  slotId: GearSlotId;
  nameKo: string;
  nameEn: string;
  baseTypeKo: string;
  runeSlotKeys: string[];
  itemLevel: number;
  maxSockets: number;
  physMin?: number;
  physMax?: number;
  eleMin?: number;
  eleMax?: number;
  attacksPerSec?: number;
  weaponCritPct?: number;
  armour?: number;
  evasion?: number;
  energyShield?: number;
  runicWard?: number;
  spirit?: number;
  modLines: string[];
  tagsKo: string[];
  summaryKo: string;
}

export interface Poe2AffixTemplate {
  id: string;
  labelKo: string;
  modLine: string;
  slots: GearSlotId[] | 'all';
  group: 'offense' | 'defense' | 'resist' | 'resource';
}

export const GEAR_SLOT_LABELS_KO: Record<GearSlotId, string> = {
  weapon: '주 무기',
  offhand: '보조 장비',
  helmet: '투구',
  body_armour: '갑옷',
  gloves: '장갑',
  boots: '장화',
  amulet: '목걸이',
  ring_1: '반지 1',
  ring_2: '반지 2',
  belt: '허리띠',
};

export const POE2_ITEM_BASES: Poe2ItemBaseTemplate[] = [
  {
    id: 'base-attuned-wand',
    slotId: 'weapon',
    nameKo: '조율 마법봉',
    nameEn: 'Attuned Wand',
    runeSlotKeys: ['wand', 'caster', 'weapon'],
    itemLevel: 82,
    maxSockets: 2,
    physMin: 24,
    physMax: 45,
    attacksPerSec: 1.4,
    weaponCritPct: 9,
    implicitMods: ['주문 피해 25% 증가'],
  },
  {
    id: 'base-siphoning-wand',
    slotId: 'weapon',
    nameKo: '착취 마법봉',
    nameEn: 'Siphoning Wand',
    runeSlotKeys: ['wand', 'caster', 'weapon'],
    itemLevel: 82,
    maxSockets: 2,
    physMin: 28,
    physMax: 52,
    attacksPerSec: 1.45,
    weaponCritPct: 10,
    implicitMods: ['Grants Skill: Power Siphon'],
  },
  {
    id: 'base-cracking-quarterstaff',
    slotId: 'weapon',
    nameKo: '균열 육척봉',
    nameEn: 'Crackling Quarterstaff',
    runeSlotKeys: ['quarterstaff', 'martial weapon', 'weapon'],
    itemLevel: 82,
    maxSockets: 2,
    physMin: 58,
    physMax: 118,
    eleMin: 40,
    eleMax: 145,
    attacksPerSec: 1.45,
    weaponCritPct: 11.5,
    implicitMods: ['치명타 확률 20% 증가'],
  },
  {
    id: 'base-dualstring-bow',
    slotId: 'weapon',
    nameKo: '쌍현 활',
    nameEn: 'Dualstring Bow',
    runeSlotKeys: ['bow', 'martial weapon', 'weapon'],
    itemLevel: 82,
    maxSockets: 2,
    physMin: 82,
    physMax: 156,
    attacksPerSec: 1.25,
    weaponCritPct: 7.5,
    implicitMods: ['투사체 추가 발사 +1'],
  },
  {
    id: 'base-bombard-crossbow',
    slotId: 'weapon',
    nameKo: '폭격 석궁',
    nameEn: 'Bombard Crossbow',
    runeSlotKeys: ['crossbow', 'martial weapon', 'weapon'],
    itemLevel: 82,
    maxSockets: 2,
    physMin: 96,
    physMax: 192,
    attacksPerSec: 1.55,
    weaponCritPct: 6.5,
    implicitMods: ['유탄 추가 발사 +1'],
  },
  {
    id: 'base-cultist-greathammer',
    slotId: 'weapon',
    nameKo: '광신도 대형 철퇴',
    nameEn: 'Cultist Greathammer',
    runeSlotKeys: ['two hand mace', 'martial weapon', 'weapon'],
    itemLevel: 82,
    maxSockets: 2,
    physMin: 145,
    physMax: 245,
    attacksPerSec: 1.1,
    weaponCritPct: 5.5,
    implicitMods: ['공격 피해 30% 증가'],
  },
  {
    id: 'base-rattling-sceptre',
    slotId: 'weapon',
    nameKo: '해골 셉터',
    nameEn: 'Rattling Sceptre',
    runeSlotKeys: ['sceptre', 'caster', 'weapon'],
    itemLevel: 82,
    maxSockets: 2,
    spirit: 100,
    physMin: 22,
    physMax: 44,
    attacksPerSec: 1.2,
    weaponCritPct: 7,
    implicitMods: ['Grants Skill: Skeletal Warrior', '정신력 +100'],
  },
  {
    id: 'base-voltaxic-spear',
    slotId: 'weapon',
    nameKo: '강철 창',
    nameEn: 'Seaglass Spear',
    runeSlotKeys: ['spear', 'martial weapon', 'weapon'],
    itemLevel: 82,
    maxSockets: 2,
    physMin: 72,
    physMax: 148,
    attacksPerSec: 1.6,
    weaponCritPct: 10,
    implicitMods: ['치명타 확률 25% 증가'],
  },
  {
    id: 'base-shadow-dagger',
    slotId: 'weapon',
    nameKo: '암살자 단검 (1.0)',
    nameEn: 'Shadowfang Dagger',
    runeSlotKeys: ['dagger', 'martial weapon', 'weapon'],
    itemLevel: 82,
    maxSockets: 2,
    physMin: 56,
    physMax: 112,
    attacksPerSec: 1.7,
    weaponCritPct: 12,
    implicitMods: ['치명타 피해 보너스 +25%'],
  },
  {
    id: 'base-tasalian-focus',
    slotId: 'offhand',
    nameKo: '타살리오 집중구',
    nameEn: 'Tasalian Focus',
    runeSlotKeys: ['focus', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    energyShield: 320,
    runicWard: 160,
    implicitMods: ['주문 피해 20% 증가'],
  },
  {
    id: 'base-blacksteel-tower-shield',
    slotId: 'offhand',
    nameKo: '흑강철 타워 방패',
    nameEn: 'Blacksteel Tower Shield',
    runeSlotKeys: ['shield', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    armour: 920,
    implicitMods: ['막기 확률 25% 증가', '최대 생명력 +45'],
  },
  {
    id: 'base-ornate-buckler',
    slotId: 'offhand',
    nameKo: '화려한 버클러',
    nameEn: 'Ornate Buckler',
    runeSlotKeys: ['buckler', 'shield', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    evasion: 640,
    implicitMods: ['굴절 확률 +12%'],
  },
  {
    id: 'base-primed-quiver',
    slotId: 'offhand',
    nameKo: '장전된 화살통',
    nameEn: 'Primed Quiver',
    runeSlotKeys: ['quiver'],
    itemLevel: 82,
    maxSockets: 0,
    implicitMods: ['공격 속도 10% 증가'],
  },
  {
    id: 'base-kamasan-tiara',
    slotId: 'helmet',
    nameKo: '카마산 티아라',
    nameEn: 'Kamasan Tiara',
    runeSlotKeys: ['helmet', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    energyShield: 290,
    implicitMods: [],
  },
  {
    id: 'base-elite-greathelm',
    slotId: 'helmet',
    nameKo: '정예 대형 투구',
    nameEn: 'Elite Greathelm',
    runeSlotKeys: ['helmet', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    armour: 620,
    implicitMods: [],
  },
  {
    id: 'base-viper-cap',
    slotId: 'helmet',
    nameKo: '독사 두건',
    nameEn: 'Viper Cap',
    runeSlotKeys: ['helmet', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    evasion: 580,
    implicitMods: [],
  },
  {
    id: 'base-vile-robe',
    slotId: 'body_armour',
    nameKo: '사악한 예복',
    nameEn: 'Vile Robe',
    runeSlotKeys: ['body armour', 'armour'],
    itemLevel: 82,
    maxSockets: 2,
    energyShield: 740,
    runicWard: 260,
    implicitMods: [],
  },
  {
    id: 'base-ornate-plate',
    slotId: 'body_armour',
    nameKo: '화려한 판금 갑옷',
    nameEn: 'Ornate Plate',
    runeSlotKeys: ['body armour', 'armour'],
    itemLevel: 82,
    maxSockets: 2,
    armour: 1850,
    implicitMods: ['최대 생명력 +60'],
  },
  {
    id: 'base-falconer-jacket',
    slotId: 'body_armour',
    nameKo: '매사냥꾼 재킷',
    nameEn: 'Falconer Jacket',
    runeSlotKeys: ['body armour', 'armour'],
    itemLevel: 82,
    maxSockets: 2,
    evasion: 1750,
    implicitMods: ['이동 속도 5% 증가'],
  },
  {
    id: 'base-intricate-gloves',
    slotId: 'gloves',
    nameKo: '정교한 장갑',
    nameEn: 'Intricate Gloves',
    runeSlotKeys: ['gloves', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    evasion: 420,
    energyShield: 190,
    implicitMods: [],
  },
  {
    id: 'base-moulded-mitts',
    slotId: 'gloves',
    nameKo: '주조 건틀릿',
    nameEn: 'Moulded Mitts',
    runeSlotKeys: ['gloves', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    armour: 480,
    implicitMods: [],
  },
  {
    id: 'base-sekhema-sandals',
    slotId: 'boots',
    nameKo: '세케마 샌들',
    nameEn: 'Sekhema Sandals',
    runeSlotKeys: ['boots', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    evasion: 480,
    energyShield: 220,
    implicitMods: [],
  },
  {
    id: 'base-stone-greaves',
    slotId: 'boots',
    nameKo: '석조 경갑 장화',
    nameEn: 'Stone Greaves',
    runeSlotKeys: ['boots', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    armour: 540,
    implicitMods: [],
  },
  {
    id: 'base-solar-amulet',
    slotId: 'amulet',
    nameKo: '태양 목걸이',
    nameEn: 'Solar Amulet',
    runeSlotKeys: ['amulet', 'jewellery'],
    itemLevel: 82,
    maxSockets: 0,
    spirit: 15,
    implicitMods: ['정신력 +15'],
  },
  {
    id: 'base-stellar-amulet',
    slotId: 'amulet',
    nameKo: '스텔라 목걸이',
    nameEn: 'Stellar Amulet',
    runeSlotKeys: ['amulet', 'jewellery'],
    itemLevel: 82,
    maxSockets: 0,
    implicitMods: ['모든 능력치 +14'],
  },
  {
    id: 'base-sapphire-ring',
    slotId: 'ring_1',
    nameKo: '사파이어 반지',
    nameEn: 'Sapphire Ring',
    runeSlotKeys: ['ring', 'jewellery'],
    itemLevel: 82,
    maxSockets: 0,
    implicitMods: ['냉기 저항 +28%'],
  },
  {
    id: 'base-amethyst-ring',
    slotId: 'ring_2',
    nameKo: '자수정 반지',
    nameEn: 'Amethyst Ring',
    runeSlotKeys: ['ring', 'jewellery'],
    itemLevel: 82,
    maxSockets: 0,
    implicitMods: ['카오스 저항 +16%'],
  },
  {
    id: 'base-prismatic-ring',
    slotId: 'ring_1',
    nameKo: '분광 반지',
    nameEn: 'Prismatic Ring',
    runeSlotKeys: ['ring', 'jewellery'],
    itemLevel: 82,
    maxSockets: 0,
    implicitMods: ['모든 원소 저항 +10%'],
  },
  {
    id: 'base-utility-belt',
    slotId: 'belt',
    nameKo: '실용 허리띠',
    nameEn: 'Utility Belt',
    runeSlotKeys: ['belt'],
    itemLevel: 82,
    maxSockets: 0,
    armour: 320,
    implicitMods: ['최대 생명력 +40'],
  },
  {
    id: 'base-heavy-belt',
    slotId: 'belt',
    nameKo: '중량 허리띠',
    nameEn: 'Heavy Belt',
    runeSlotKeys: ['belt'],
    itemLevel: 82,
    maxSockets: 0,
    armour: 400,
    implicitMods: ['힘 +30'],
  },
];

export const POE2_AFFIX_TEMPLATES: Poe2AffixTemplate[] = [
  { id: 'aff-life-100', labelKo: '최대 생명력 +100', modLine: '+100 to maximum Life', slots: 'all', group: 'defense' },
  { id: 'aff-es-120', labelKo: '최대 에너지 보호막 +120', modLine: '+120 to maximum Energy Shield', slots: 'all', group: 'defense' },
  { id: 'aff-es-inc-40', labelKo: '에너지 보호막 40% 증가', modLine: '40% increased Energy Shield', slots: 'all', group: 'defense' },
  { id: 'aff-armour-inc-45', labelKo: '방어도 45% 증가', modLine: '45% increased Armour', slots: 'all', group: 'defense' },
  { id: 'aff-eva-inc-45', labelKo: '회피 45% 증가', modLine: '45% increased Evasion Rating', slots: 'all', group: 'defense' },
  { id: 'aff-deflect-18', labelKo: '굴절 확률 +18%', modLine: '+18% chance to Deflect', slots: ['body_armour', 'boots', 'gloves', 'offhand'], group: 'defense' },
  { id: 'aff-ward-200', labelKo: '룬 수호 +200', modLine: '+200 to Runic Ward', slots: ['helmet', 'body_armour', 'offhand', 'belt'], group: 'defense' },
  { id: 'aff-all-res-24', labelKo: '모든 원소 저항 +24%', modLine: '+24% to all Elemental Resistances', slots: 'all', group: 'resist' },
  { id: 'aff-fire-res-38', labelKo: '화염 저항 +38%', modLine: '+38% to Fire Resistance', slots: 'all', group: 'resist' },
  { id: 'aff-cold-res-38', labelKo: '냉기 저항 +38%', modLine: '+38% to Cold Resistance', slots: 'all', group: 'resist' },
  { id: 'aff-light-res-38', labelKo: '번개 저항 +38%', modLine: '+38% to Lightning Resistance', slots: 'all', group: 'resist' },
  { id: 'aff-chaos-res-26', labelKo: '카오스 저항 +26%', modLine: '+26% to Chaos Resistance', slots: 'all', group: 'resist' },
  { id: 'aff-max-res-2', labelKo: '최대 모든 원소 저항 +2%', modLine: '+2% to maximum Elemental Resistances', slots: ['body_armour', 'offhand', 'amulet'], group: 'resist' },
  { id: 'aff-spell-lvl-3', labelKo: '모든 주문 스킬 레벨 +3', modLine: '+3 to Level of all Spell Skills', slots: ['weapon', 'offhand', 'amulet'], group: 'offense' },
  { id: 'aff-atk-lvl-3', labelKo: '모든 공격 스킬 레벨 +3', modLine: '+3 to Level of all Attack Skills', slots: ['weapon', 'offhand', 'amulet', 'gloves'], group: 'offense' },
  { id: 'aff-spell-dmg-80', labelKo: '주문 피해 80% 증가', modLine: '80% increased Spell Damage', slots: ['weapon', 'offhand', 'amulet', 'ring_1', 'ring_2'], group: 'offense' },
  { id: 'aff-ele-dmg-55', labelKo: '원소 피해 55% 증가', modLine: '55% increased Elemental Damage', slots: 'all', group: 'offense' },
  { id: 'aff-speed-18', labelKo: '공격 및 시전 속도 18% 증가', modLine: '18% increased Attack and Cast Speed', slots: ['weapon', 'offhand', 'gloves', 'ring_1', 'ring_2', 'amulet'], group: 'offense' },
  { id: 'aff-crit-40', labelKo: '치명타 확률 40% 증가', modLine: '40% increased Critical Hit Chance', slots: ['weapon', 'offhand', 'helmet', 'gloves', 'amulet', 'ring_1', 'ring_2'], group: 'offense' },
  { id: 'aff-crit-multi-35', labelKo: '치명타 피해 보너스 +35%', modLine: '+35% to Critical Damage Bonus', slots: ['weapon', 'offhand', 'gloves', 'amulet', 'ring_1', 'ring_2'], group: 'offense' },
  { id: 'aff-extra-ele-22', labelKo: '추가 원소 피해 22% 획득', modLine: 'Gain 22% of Damage as Extra Elemental Damage', slots: ['weapon', 'offhand', 'amulet'], group: 'offense' },
  { id: 'aff-spirit-45', labelKo: '정신력 +45', modLine: '+45 to Spirit', slots: ['body_armour', 'amulet', 'weapon', 'helmet'], group: 'resource' },
  { id: 'aff-all-attr-30', labelKo: '모든 능력치 +30', modLine: '+30 to all Attributes', slots: ['amulet', 'ring_1', 'ring_2', 'belt', 'helmet'], group: 'resource' },
  { id: 'aff-ms-30', labelKo: '이동 속도 30% 증가', modLine: '30% increased Movement Speed', slots: ['boots'], group: 'resource' },
];

export const POE2_UNIQUE_ITEMS: Poe2UniqueItemDef[] = [
  {
    id: 'uniq-astramentis',
    slotId: 'amulet',
    nameKo: '아스트라멘티스',
    nameEn: 'Astramentis',
    baseTypeKo: '스텔라 목걸이',
    runeSlotKeys: ['amulet', 'jewellery'],
    itemLevel: 84,
    maxSockets: 0,
    modLines: ['+115 to all Attributes', '+15% to all Elemental Resistances'],
    tagsKo: ['능력치 스태킹', '올스탯'],
    summaryKo: '모든 능력치를 대폭 올려 스태킹 빌드 핵심 목걸이',
  },
  {
    id: 'uniq-choir-of-the-storm',
    slotId: 'amulet',
    nameKo: '폭풍의 합창',
    nameEn: 'Choir of the Storm',
    baseTypeKo: '옥 목걸이',
    runeSlotKeys: ['amulet', 'jewellery'],
    itemLevel: 82,
    maxSockets: 0,
    modLines: ['Grants Skill: Lightning Bolt', '+30% to Lightning Resistance', '45% increased Critical Hit Chance', '35% increased Spell Damage'],
    tagsKo: ['번개', '치명타', '부여 스킬'],
    summaryKo: '치명타 시 번개 화살을 자동 발동하는 번개 주문 핵심 목걸이',
  },
  {
    id: 'uniq-everlasting-gaze',
    slotId: 'amulet',
    nameKo: '영원한 시선',
    nameEn: 'The Everlasting Gaze',
    baseTypeKo: '하늘색 목걸이',
    runeSlotKeys: ['amulet', 'jewellery'],
    itemLevel: 80,
    maxSockets: 0,
    energyShield: 180,
    modLines: ['+240 to maximum Energy Shield', '+25% to all Elemental Resistances', '+35 to Intelligence'],
    tagsKo: ['에너지 보호막', '생존'],
    summaryKo: '최대 마나 비례 추가 에너지 보호막으로 극강의 생존력을 제공',
  },
  {
    id: 'uniq-headhunter',
    slotId: 'belt',
    nameKo: '헤드헌터',
    nameEn: 'Headhunter',
    baseTypeKo: '중량 허리띠',
    runeSlotKeys: ['belt'],
    itemLevel: 84,
    maxSockets: 0,
    armour: 480,
    modLines: ['+60 to Strength', '+60 to Dexterity', '+95 to maximum Life', '30% increased Damage'],
    tagsKo: ['고속 맵핑', '희귀 처치'],
    summaryKo: '희귀 몬스터 처치 시 속성을 60초간 훔치는 최고급 맵핑 허리띠',
  },
  {
    id: 'uniq-ingenuity',
    slotId: 'belt',
    nameKo: '기발함',
    nameEn: 'Ingenuity',
    baseTypeKo: '실용 허리띠',
    runeSlotKeys: ['belt'],
    itemLevel: 84,
    maxSockets: 0,
    modLines: ['+60 to maximum Life', '+20% to all Elemental Resistances', '+25% to Critical Damage Bonus', '25% increased Damage'],
    tagsKo: ['반지 증폭', '엔드게임'],
    summaryKo: '장착한 양쪽 반지의 효과를 대폭 증폭시키는 엔드게임 종결 허리띠',
  },
  {
    id: 'uniq-dream-fragments',
    slotId: 'ring_1',
    nameKo: '꿈의 조각',
    nameEn: 'Dream Fragments',
    baseTypeKo: '사파이어 반지',
    runeSlotKeys: ['ring', 'jewellery'],
    itemLevel: 82,
    maxSockets: 0,
    modLines: ['+35% to Cold Resistance', '+45 to Intelligence', '20% increased Cast Speed', '+80 to maximum Energy Shield'],
    tagsKo: ['마나', '동결 면역', '시전'],
    summaryKo: '동결·냉각 면역과 마나/시전 속도를 동시에 챙기는 주문 반지',
  },
  {
    id: 'uniq-mings-heart',
    slotId: 'ring_2',
    nameKo: '밍의 심장',
    nameEn: "Ming's Heart",
    baseTypeKo: '자수정 반지',
    runeSlotKeys: ['ring', 'jewellery'],
    itemLevel: 82,
    maxSockets: 0,
    modLines: ['+30% to Chaos Resistance', 'Gain 35% of Damage as Extra Chaos Damage', '-15% increased maximum Life'],
    tagsKo: ['카오스 추가 피해', '고화력'],
    summaryKo: '생명력을 일부 희생하는 대신 강력한 추가 카오스 피해를 획득',
  },
  {
    id: 'uniq-polcirkeln',
    slotId: 'ring_1',
    nameKo: '폴시르켈른',
    nameEn: 'Polcirkeln',
    baseTypeKo: '사파이어 반지',
    runeSlotKeys: ['ring', 'jewellery'],
    itemLevel: 80,
    maxSockets: 0,
    modLines: ['+25% to Cold Resistance', '30% increased Cold Damage', '+20 to Strength', '+40 to maximum Life'],
    tagsKo: ['냉기', '산산조각', '맵핑'],
    summaryKo: '냉각된 적도 산산조각나게 만들어 얼음 전령 맵핑을 폭발시킴',
  },
  {
    id: 'uniq-thiefs-torment',
    slotId: 'ring_2',
    nameKo: '도둑의 고통',
    nameEn: "Thief's Torment",
    baseTypeKo: '분광 반지',
    runeSlotKeys: ['ring', 'jewellery'],
    itemLevel: 80,
    maxSockets: 0,
    modLines: ['+16% to all Elemental Resistances', '+35 to all Attributes', '15% increased Attack Speed'],
    tagsKo: ['명중 회복', '보스 유지력'],
    summaryKo: '명중 시 생명력/마나 대량 회복으로 보스전 마나 문제를 해결',
  },
  {
    id: 'uniq-temporalis',
    slotId: 'body_armour',
    nameKo: '템포랄리스',
    nameEn: 'Temporalis',
    baseTypeKo: '비단 예복',
    runeSlotKeys: ['body armour', 'armour'],
    itemLevel: 84,
    maxSockets: 2,
    energyShield: 580,
    modLines: ['+25% to all Elemental Resistances', '30% increased Cast Speed', '+180 to maximum Energy Shield'],
    tagsKo: ['재사용 대기시간 감소', '초고속'],
    summaryKo: '스킬 재사용 대기시간을 대폭 줄여 점멸·연쇄 콤보를 가능케 함',
  },
  {
    id: 'uniq-morior-invictus',
    slotId: 'body_armour',
    nameKo: '모리오르 인빅투스',
    nameEn: 'Morior Invictus',
    baseTypeKo: '웅장한 예복',
    runeSlotKeys: ['body armour', 'armour'],
    itemLevel: 84,
    maxSockets: 4,
    armour: 980,
    evasion: 980,
    energyShield: 420,
    modLines: ['+160 to maximum Life', '+28% to all Elemental Resistances', '15% increased all Attributes'],
    tagsKo: ['4소켓', '영혼 핵', '올라운더'],
    summaryKo: '4개 룬/영혼 핵 소켓마다 추가 능력치·저항·생명력을 증폭',
  },
  {
    id: 'uniq-cloak-of-flame',
    slotId: 'body_armour',
    nameKo: '화염의 망토',
    nameEn: 'Cloak of Flame',
    baseTypeKo: '비단 예복',
    runeSlotKeys: ['body armour', 'armour'],
    itemLevel: 80,
    maxSockets: 2,
    energyShield: 240,
    modLines: ['+45% to Fire Resistance', '+2% to maximum Elemental Resistances', '+90 to maximum Life', '40% of Armour also applies to Elemental Damage'],
    tagsKo: ['물리→화염 전환', '방어'],
    summaryKo: '받는 물리 피해의 상당량을 화염 저항으로 받아내는 방어 갑옷',
  },
  {
    id: 'uniq-kaoms-heart',
    slotId: 'body_armour',
    nameKo: '카옴의 심장',
    nameEn: "Kaom's Heart",
    baseTypeKo: '정복자 판금 갑옷',
    runeSlotKeys: ['body armour', 'armour'],
    itemLevel: 82,
    maxSockets: 0,
    armour: 1450,
    modLines: ['+1000 to maximum Life', '+30% to Fire Resistance'],
    tagsKo: ['극생명력', '워리어'],
    summaryKo: '정신력을 포기하는 대신 최대 생명력 +1,000을 부여하는 갑옷',
  },
  {
    id: 'uniq-howa',
    slotId: 'gloves',
    nameKo: '지혜와 행동의 손 (HoWA)',
    nameEn: 'Hand of Wisdom and Action',
    baseTypeKo: '고리 장갑',
    runeSlotKeys: ['gloves', 'armour'],
    itemLevel: 84,
    maxSockets: 1,
    evasion: 360,
    energyShield: 180,
    modLines: ['+25 to Dexterity', '+25 to Intelligence', '24% increased Attack Speed', 'Adds 15 to 180 Lightning Damage to Attacks'],
    tagsKo: ['민첩·지능 스태킹', '번개 공격'],
    summaryKo: '민첩으로 공격 속도, 지능으로 번개 추가 피해를 얻는 종결 장갑',
  },
  {
    id: 'uniq-atiziris-disdain',
    slotId: 'helmet',
    nameKo: '앗지리의 경멸',
    nameEn: "Atziri's Disdain",
    baseTypeKo: '황금 티아라',
    runeSlotKeys: ['helmet', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    energyShield: 310,
    modLines: ['+260 to maximum Energy Shield', '+18% to all Elemental Resistances', '+60 to maximum Life'],
    tagsKo: ['하이브리드 ES', '생존'],
    summaryKo: '최대 생명력 비례 추가 에너지 보호막을 부여하는 생존 투구',
  },
  {
    id: 'uniq-alpha-howl',
    slotId: 'helmet',
    nameKo: '우두머리의 울부짖음',
    nameEn: "Alpha's Howl",
    baseTypeKo: '늑대 가죽 투구',
    runeSlotKeys: ['helmet', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    evasion: 680,
    spirit: 100,
    modLines: ['+100 to Spirit', '+30% to Cold Resistance', '+40 to Dexterity'],
    tagsKo: ['정신력 +100', '오라/소환'],
    summaryKo: '정신력 +100과 존재 범위 2배로 오라·소환수 빌드의 핵심 투구',
  },
  {
    id: 'uniq-trampletoe',
    slotId: 'boots',
    nameKo: '짓밟는 발가락',
    nameEn: 'Trampletoe',
    baseTypeKo: '강철 장화',
    runeSlotKeys: ['boots', 'armour'],
    itemLevel: 80,
    maxSockets: 1,
    armour: 520,
    modLines: ['30% increased Movement Speed', '+30 to Strength', '+70 to maximum Life', '25% increased Damage'],
    tagsKo: ['과잉 피해 폭발', '클리어'],
    summaryKo: '과잉 처치 피해를 주변 적에게 폭발시켜 보스·맵핑 모두 강력',
  },
  {
    id: 'uniq-pillar-of-the-caged-god',
    slotId: 'weapon',
    nameKo: '갇힌 신의 기둥',
    nameEn: 'Pillar of the Caged God',
    baseTypeKo: '긴 육척봉',
    runeSlotKeys: ['quarterstaff', 'martial weapon', 'weapon'],
    itemLevel: 82,
    maxSockets: 2,
    physMin: 68,
    physMax: 122,
    attacksPerSec: 1.55,
    weaponCritPct: 10,
    modLines: ['10% increased Damage per 5 Strength', '18% increased Attack Speed', '+35 to all Attributes'],
    tagsKo: ['능력치 스태킹', '육척봉'],
    summaryKo: '힘·민첩·지능 투자마다 피해·공속·범위가 폭발하는 스태킹 육척봉',
  },
  {
    id: 'uniq-widowhail',
    slotId: 'weapon',
    nameKo: '과부 우박',
    nameEn: 'Widowhail',
    baseTypeKo: '조잡한 활',
    runeSlotKeys: ['bow', 'martial weapon', 'weapon'],
    itemLevel: 82,
    maxSockets: 2,
    physMin: 60,
    physMax: 110,
    attacksPerSec: 1.4,
    weaponCritPct: 8,
    modLines: ['+3 to Level of all Projectile Skills', '95% increased Projectile Damage', '20% increased Attack Speed'],
    tagsKo: ['화살통 250% 증폭', '활'],
    summaryKo: '장착한 화살통 보너스를 최대 250%까지 증폭하는 활',
  },
  {
    id: 'uniq-mahuxotl',
    slotId: 'offhand',
    nameKo: '마후소틀의 책략',
    nameEn: "Mahuxotl's Machination",
    baseTypeKo: '징조의 방패',
    runeSlotKeys: ['shield', 'armour'],
    itemLevel: 84,
    maxSockets: 3,
    armour: 720,
    energyShield: 260,
    modLines: ['+3% to maximum Elemental Resistances', '+25% to Chaos Resistance', '+110 to maximum Life', '막기 확률 30% 증가'],
    tagsKo: ['3소켓 방패', '영혼 핵 증폭'],
    summaryKo: '소켓된 영혼 핵 효과를 증폭하고 최대 저항을 끌어올리는 방패',
  },
  {
    id: 'uniq-rathpith',
    slotId: 'offhand',
    nameKo: '라스피스 구체',
    nameEn: 'Rathpith Globe',
    baseTypeKo: '성스러운 집중구',
    runeSlotKeys: ['focus', 'armour'],
    itemLevel: 82,
    maxSockets: 1,
    energyShield: 360,
    modLines: ['10% increased maximum Life', '80% increased Spell Damage', '60% increased Critical Hit Chance', '+18% to all Elemental Resistances'],
    tagsKo: ['생명력 스태킹 주문', '치명타'],
    summaryKo: '최대 생명력에 비례해 주문 피해와 치명타 확률을 증폭하는 집중구',
  },
];

export function createDefaultFlasks(): Pob2FlaskSlot[] {
  return [
    {
      id: 'flask-life',
      kind: 'life',
      nameKo: '궁극의 생명력 플라스크',
      baseType: '궁극의 생명력 플라스크',
      enabled: false,
      recoveryAmount: 920,
      chargesMax: 75,
      modLines: ['+30 to maximum Life'],
    },
    {
      id: 'flask-mana',
      kind: 'mana',
      nameKo: '궁극의 마나 플라스크',
      baseType: '궁극의 마나 플라스크',
      enabled: false,
      recoveryAmount: 360,
      chargesMax: 75,
      modLines: ['12% increased Cast Speed'],
    },
  ];
}

export function createDefaultCharms(count = 3): Pob2CharmSlot[] {
  const catalog: Pob2CharmSlot[] = [
    {
      id: 'charm-1',
      nameKo: '해동 호신부 (동결 방어)',
      baseType: '해동 호신부',
      enabled: false,
      triggerKo: '동결 시 자동 발동',
      modLines: ['+25% to Cold Resistance'],
    },
    {
      id: 'charm-2',
      nameKo: '접지 호신부 (감전 방어)',
      baseType: '접지 호신부',
      enabled: false,
      triggerKo: '감전 시 자동 발동',
      modLines: ['+25% to Lightning Resistance'],
    },
    {
      id: 'charm-3',
      nameKo: '자수정 호신부 (카오스 방어)',
      baseType: '자수정 호신부',
      enabled: false,
      triggerKo: '카오스 피해 피격 시 발동',
      modLines: ['+25% to Chaos Resistance'],
    },
    {
      id: 'charm-4',
      nameKo: '소화 호신부 (점화 방어)',
      baseType: '소화 호신부',
      enabled: false,
      triggerKo: '점화 시 자동 발동',
      modLines: ['+25% to Fire Resistance'],
    },
    {
      id: 'charm-5',
      nameKo: '석재 호신부 (기절 방어)',
      baseType: '석재 호신부',
      enabled: false,
      triggerKo: '기절 시 자동 발동',
      modLines: ['+400 to Armour'],
    },
    {
      id: 'charm-6',
      nameKo: '황금 호신부 (행운)',
      baseType: '황금 호신부',
      enabled: false,
      triggerKo: '희귀/고유 처치 시 발동',
      modLines: ['10% increased Movement Speed'],
    },
  ];
  return catalog.slice(0, Math.max(1, Math.min(6, count)));
}

export function createWeaponSet2FromGear(gear: Record<GearSlotId, EquippedGearSlot>): {
  weapon: EquippedGearSlot;
  offhand: EquippedGearSlot;
} {
  return {
    weapon: {
      ...structuredClone(gear.weapon),
      nameKo: `${gear.weapon.nameKo} (세트 II)`,
    },
    offhand: {
      ...structuredClone(gear.offhand),
      nameKo: `${gear.offhand.nameKo} (세트 II)`,
    },
  };
}

export function craftGearSlotFromBase(
  base: Poe2ItemBaseTemplate,
  targetSlot: GearSlotId,
  customNameKo?: string,
  extraModLines: string[] = [],
): EquippedGearSlot {
  return {
    slotId: targetSlot,
    slotKo: GEAR_SLOT_LABELS_KO[targetSlot],
    runeSlotKeys: [...base.runeSlotKeys],
    nameKo: customNameKo?.trim() || `제작 ${base.nameKo}`,
    baseType: base.nameKo,
    itemLevel: base.itemLevel,
    physMin: base.physMin,
    physMax: base.physMax,
    eleMin: base.eleMin,
    eleMax: base.eleMax,
    attacksPerSec: base.attacksPerSec,
    weaponCritPct: base.weaponCritPct,
    armour: base.armour,
    evasion: base.evasion,
    energyShield: base.energyShield,
    runicWard: base.runicWard,
    spirit: base.spirit,
    maxSockets: base.maxSockets,
    socketedIds: [],
    modLines: [...base.implicitMods, ...extraModLines.filter((l) => l.trim().length > 0)],
  };
}

export function equipUniqueToSlot(unique: Poe2UniqueItemDef, targetSlot: GearSlotId): EquippedGearSlot {
  return {
    slotId: targetSlot,
    slotKo: GEAR_SLOT_LABELS_KO[targetSlot],
    runeSlotKeys: [...unique.runeSlotKeys],
    nameKo: `${unique.nameKo} (${unique.nameEn})`,
    baseType: unique.baseTypeKo,
    itemLevel: unique.itemLevel,
    physMin: unique.physMin,
    physMax: unique.physMax,
    eleMin: unique.eleMin,
    eleMax: unique.eleMax,
    attacksPerSec: unique.attacksPerSec,
    weaponCritPct: unique.weaponCritPct,
    armour: unique.armour,
    evasion: unique.evasion,
    energyShield: unique.energyShield,
    runicWard: unique.runicWard,
    spirit: unique.spirit,
    maxSockets: unique.maxSockets,
    socketedIds: [],
    modLines: [...unique.modLines],
  };
}

export function extractPoe2ItemNumbers(rawText: string): Partial<EquippedGearSlot> {
  const patch: Partial<EquippedGearSlot> = {};
  const lines = itemCopyForParsing(rawText).split('\n').map((l) => l.trim());
  const { physical, elemental } = readWeaponDamageProperties(lines);
  if (physical) {
    patch.physMin = physical.min;
    patch.physMax = physical.max;
  }
  if (elemental) {
    patch.eleMin = elemental.min;
    patch.eleMax = elemental.max;
  }
  for (const line of lines) {
    const apsM = line.match(/^(?:Attacks per Second|초당 공격 횟수)\s*:\s*(\d+(?:\.\d+)?)/i);
    if (apsM) patch.attacksPerSec = Number(apsM[1]);
    const critM = line.match(/^(?:Critical Hit Chance|치명타 명중 확률)\s*:\s*(\d+(?:\.\d+)?)%/i);
    if (critM) patch.weaponCritPct = Number(critM[1]);
    const armM = line.match(/^(?:Armour|방어도)\s*:\s*(\d+)/i);
    if (armM) patch.armour = Number(armM[1]);
    const evaM = line.match(/^(?:Evasion Rating|Evasion|회피)\s*:\s*(\d+)/i);
    if (evaM) patch.evasion = Number(evaM[1]);
    const esM = line.match(/^(?:Energy Shield|에너지 보호막)\s*:\s*(\d+)/i);
    if (esM) patch.energyShield = Number(esM[1]);
    const wardM = line.match(/^(?:Runic Ward|Ward|룬 수호)\s*:\s*(\d+)/i);
    if (wardM) patch.runicWard = Number(wardM[1]);
    const spiritM = line.match(/^(?:Spirit|정신력)\s*:\s*(\d+)/i);
    if (spiritM) patch.spirit = Number(spiritM[1]);
  }
  return patch;
}

const DEFAULT_RUNE_SLOT_KEYS: Record<GearSlotId, string[]> = {
  weapon: ['martial weapon', 'weapon'],
  offhand: ['shield', 'armour'],
  helmet: ['helmet', 'armour'],
  body_armour: ['body armour', 'armour'],
  gloves: ['gloves', 'armour'],
  boots: ['boots', 'armour'],
  amulet: ['amulet', 'jewellery'],
  ring_1: ['ring', 'jewellery'],
  ring_2: ['ring', 'jewellery'],
  belt: ['belt'],
};

function inferItemClassFromText(
  rawText: string,
  baseType = '',
  releaseWeaponClasses?: Readonly<Record<string, string>>,
): string | undefined {
  const lower = rawText.toLowerCase();
  const classes: Array<[RegExp, string]> = [
    [/(?:item class:\s*two hand maces?|아이템 종류:\s*양손 철퇴)/i, 'Two Hand Mace'],
    [/(?:item class:\s*one hand maces?|아이템 종류:\s*한손 철퇴)/i, 'One Hand Mace'],
    [/(?:item class:\s*two hand swords?|아이템 종류:\s*양손 검)/i, 'Two Hand Sword'],
    [/(?:item class:\s*one hand swords?|아이템 종류:\s*한손 검)/i, 'One Hand Sword'],
    [/(?:item class:\s*(?:quarterstaff|quarterstaves|warstaff|warstaves)|아이템 종류:\s*육척봉)/i, 'Warstaff'],
    [/(?:item class:\s*(?:staff|staves)|아이템 종류:\s*지팡이)/i, 'Staff'],
    [/(?:item class:\s*wands?|아이템 종류:\s*마법봉)/i, 'Wand'],
    [/(?:item class:\s*sceptres?|아이템 종류:\s*셉터)/i, 'Sceptre'],
    [/(?:item class:\s*crossbows?|아이템 종류:\s*석궁)/i, 'Crossbow'],
    [/(?:item class:\s*bows?|아이템 종류:\s*활)/i, 'Bow'],
    [/(?:item class:\s*spears?|아이템 종류:\s*창)/i, 'Spear'],
    [/(?:item class:\s*(?:traps?|trap\s*tools?)|아이템 종류:\s*덫(?: 도구)?)\s*$/im, 'TrapTool'],
    [/(?:item class:\s*daggers?|아이템 종류:\s*단검)/i, 'Dagger'],
    [/(?:item class:\s*(?:focus|foci)|아이템 종류:\s*집중구)/i, 'Focus'],
    [/(?:item class:\s*bucklers?|아이템 종류:\s*버클러)/i, 'Buckler'],
    [/(?:item class:\s*targes?|아이템 종류:\s*타지)/i, 'Targe'],
    [/(?:item class:\s*tower shields?|아이템 종류:\s*대형 방패)/i, 'TowerShield'],
    [/(?:item class:\s*shields?|아이템 종류:\s*방패)/i, 'CrestShield'],
    [/(?:item class:\s*quivers?|아이템 종류:\s*화살통)/i, 'Quiver'],
    [/(?:item class:\s*body armours?|아이템 종류:\s*갑옷)/i, 'Body Armour'],
    [/(?:item class:\s*helmets?|아이템 종류:\s*투구)/i, 'Helmet'],
    [/(?:item class:\s*gloves|아이템 종류:\s*장갑)/i, 'Gloves'],
    [/(?:item class:\s*boots|아이템 종류:\s*장화)/i, 'Boots'],
    [/(?:item class:\s*amulets|아이템 종류:\s*목걸이)/i, 'Amulet'],
    [/(?:item class:\s*rings|아이템 종류:\s*반지)/i, 'Ring'],
    [/(?:item class:\s*belts|아이템 종류:\s*허리띠)/i, 'Belt'],
  ];
  return classes.find(([pattern]) => pattern.test(lower))?.[1]
    ?? releaseWeaponClasses?.[baseType.trim().toLowerCase()];
}

function inferRuneSlotKeysFromText(slotId: GearSlotId, itemClass?: string): string[] {
  if (slotId === 'weapon') {
    if (itemClass === 'Wand') return ['wand', 'caster', 'weapon'];
    if (itemClass === 'Staff') return ['staff', 'caster', 'weapon'];
    if (itemClass === 'Sceptre') return ['sceptre', 'caster', 'weapon'];
    if (itemClass === 'Warstaff') return ['quarterstaff', 'martial weapon', 'weapon'];
    if (itemClass) return [itemClass.toLowerCase(), 'martial weapon', 'weapon'];
    return ['martial weapon', 'weapon'];
  }
  if (slotId === 'offhand') {
    if (itemClass === 'Focus') return ['focus', 'armour'];
    if (itemClass === 'Quiver') return ['quiver'];
    if (itemClass === 'Buckler') return ['buckler', 'shield', 'armour'];
    if (itemClass === 'Targe') return ['targe', 'shield', 'armour'];
    if (itemClass === 'TowerShield') return ['tower shield', 'shield', 'armour'];
    if (itemClass === 'CrestShield') return ['crest shield', 'shield', 'armour'];
    return ['shield', 'armour'];
  }
  return [...DEFAULT_RUNE_SLOT_KEYS[slotId]];
}

export function createGearSlotFromPastedItem(
  slotId: GearSlotId,
  rawText: string,
  parsed: {
    name: string;
    baseType: string;
    itemLevel: number;
    sockets: number;
    mods: Array<{ text: string }>;
  },
  releaseWeaponClasses?: Readonly<Record<string, string>>,
): EquippedGearSlot {
  const nums = extractPoe2ItemNumbers(rawText);
  const itemClass = inferItemClassFromText(rawText, parsed.baseType, releaseWeaponClasses);
  const slot: EquippedGearSlot = {
    slotId,
    slotKo: GEAR_SLOT_LABELS_KO[slotId],
    runeSlotKeys: inferRuneSlotKeysFromText(slotId, itemClass),
    itemClass,
    rarity: /(?:rarity:\s*unique|(?:아이템 )?희귀도:\s*고유)/i.test(rawText)
      ? 'unique'
      : /(?:rarity:\s*magic|(?:아이템 )?희귀도:\s*마법)/i.test(rawText)
        ? 'magic'
        : /(?:rarity:\s*normal|(?:아이템 )?희귀도:\s*일반)/i.test(rawText) ? 'normal' : 'rare',
    corruptedSanctified: /corrupted sanctified|타락[^\n]*성화/i.test(rawText),
    nameKo: parsed.name || GEAR_SLOT_LABELS_KO[slotId],
    baseType: parsed.baseType || '',
    itemLevel: parsed.itemLevel || 80,
    ...(slotId === 'weapon'
      ? {
          physMin: nums.physMin ?? 0,
          physMax: nums.physMax ?? 0,
          eleMin: nums.eleMin ?? 0,
          eleMax: nums.eleMax ?? 0,
        }
      : {
          physMin: nums.physMin,
          physMax: nums.physMax,
          eleMin: nums.eleMin,
          eleMax: nums.eleMax,
        }),
    attacksPerSec: nums.attacksPerSec,
    weaponCritPct: nums.weaponCritPct,
    armour: nums.armour,
    evasion: nums.evasion,
    energyShield: nums.energyShield,
    runicWard: nums.runicWard,
    spirit: nums.spirit,
    maxSockets: parsed.sockets || 0,
    socketedIds: [],
    modLines: parsed.mods.map((m) => m.text),
  };
  if (isEnglishItemText(rawText)) {
    slot.rawText = rawText;
    slot.rawTextKey = gearTextSignature(slot);
  }
  return slot;
}

function isEnglishItemText(rawText: string): boolean {
  return /^\s*(?:Item Class|Rarity):\s*[A-Za-z]/m.test(rawText) && !/[\uAC00-\uD7A3]/.test(rawText);
}

export function restoreGearSetSnapshot(prev: Pob2BuildState, setId: string): Pob2BuildState {
  const found = (prev.gearSets ?? []).find((gs) => gs.id === setId);
  if (!found) return prev;
  return {
    ...prev,
    gear: structuredClone(found.gear),
    weaponSet2Shared: found.weaponSet2Shared ? { ...found.weaponSet2Shared } : undefined,
    weaponSet3: found.weaponSet3 ? structuredClone(found.weaponSet3) : undefined,
    weaponSet2: found.weaponSet2 ? structuredClone(found.weaponSet2) : undefined,
    flasks: found.flasks ? structuredClone(found.flasks) : undefined,
    charms: found.charms ? structuredClone(found.charms) : undefined,
    activeWeaponSet: prev.activeWeaponSet === 3 ? (found.weaponSet3 ? 3 : 1) : found.weaponSet2 ? prev.activeWeaponSet : 1,
    activeGearSetId: found.id,
  };
}

export function legacyModeUnavailable(state: Pob2BuildState): boolean {
  return state.treeVersion === '1_0' && !state.patchModeProfiles?.['0.5'] && !state.patch05EstimateRules;
}

function cloneOptional<T>(value: T | undefined): T | undefined {
  return value === undefined ? undefined : structuredClone(value);
}

function patchModeProfile(state: Pob2BuildState): Pob2PatchModeProfile {
  return {
    treeVersion: state.treeVersion,
    classId: state.classId,
    ascendancyId: state.ascendancyId,
    rule10ZeroTreeCrit: state.rule10ZeroTreeCrit,
    rule10AllowDupSupports: state.rule10AllowDupSupports,
    allocatedNodeIds: structuredClone(state.allocatedNodeIds),
    socketedJewels: structuredClone(state.socketedJewels),
    config: cloneOptional(state.config),
    charms: cloneOptional(state.charms),
    activeWeaponSet: state.activeWeaponSet,
    weaponSetNodes: cloneOptional(state.weaponSetNodes),
    anointedNodeId: state.anointedNodeId,
    treeSpecs: cloneOptional(state.treeSpecs),
    activeTreeSpecId: state.activeTreeSpecId,
    atlasNodeIds: cloneOptional(state.atlasNodeIds),
    attributeNodeChoices: cloneOptional(state.attributeNodeChoices),
    variantOverrides: cloneOptional(state.variantOverrides),
    jewelItems: cloneOptional(state.jewelItems),
    timelessOverrides: cloneOptional(state.timelessOverrides),
    customModifierBlocks: cloneOptional(state.customModifierBlocks),
    grantedSkills: cloneOptional(state.grantedSkills),
    activeGrantedSkillId: state.activeGrantedSkillId,
    pobConfig: cloneOptional(state.pobConfig),
    pobMappedAtImport: cloneOptional(state.pobMappedAtImport),
    formatDiagnostics: cloneOptional(state.formatDiagnostics),
    passivePointBudget: cloneOptional(state.passivePointBudget),
    ascendancyPointBudget: state.ascendancyPointBudget,
  };
}

function freshReleaseProfile(state: Pob2BuildState): Pob2PatchModeProfile {
  const existingCharms = state.charms ? structuredClone(state.charms) : createDefaultCharms(3);
  const existingIds = new Set(existingCharms.map((charm) => charm.id));
  const charms = [
    ...existingCharms,
    ...createDefaultCharms(6).filter((charm) => !existingIds.has(charm.id)),
  ].slice(0, 6);
  return {
    treeVersion: '1_0',
    classId: state.classId,
    ascendancyId: state.ascendancyId,
    rule10ZeroTreeCrit: true,
    rule10AllowDupSupports: false,
    allocatedNodeIds: [],
    socketedJewels: {},
    config: mergeBuildConfig(state.config, {
      resistPenaltyActs: 6,
      quest: { ...QUEST_REWARDS_ALL_DONE, life: 40 },
    }),
    charms,
    activeWeaponSet: state.activeWeaponSet,
  };
}

function applyPatchModeProfile(
  state: Pob2BuildState,
  mode: Pob2PatchMode,
  profile: Pob2PatchModeProfile,
  profiles: NonNullable<Pob2BuildState['patchModeProfiles']>,
): Pob2BuildState {
  return {
    ...state,
    patchMode: mode,
    treeVersion: mode === '1.0' ? '1_0' : profile.treeVersion === '1_0' ? undefined : profile.treeVersion,
    classId: profile.classId,
    ascendancyId: profile.ascendancyId,
    rule10ZeroTreeCrit: profile.rule10ZeroTreeCrit,
    rule10AllowDupSupports: profile.rule10AllowDupSupports,
    allocatedNodeIds: structuredClone(profile.allocatedNodeIds),
    socketedJewels: structuredClone(profile.socketedJewels),
    config: cloneOptional(profile.config),
    charms: cloneOptional(profile.charms),
    activeWeaponSet: profile.activeWeaponSet,
    weaponSetNodes: cloneOptional(profile.weaponSetNodes),
    anointedNodeId: profile.anointedNodeId,
    treeSpecs: cloneOptional(profile.treeSpecs),
    activeTreeSpecId: profile.activeTreeSpecId,
    atlasNodeIds: cloneOptional(profile.atlasNodeIds),
    attributeNodeChoices: cloneOptional(profile.attributeNodeChoices),
    variantOverrides: cloneOptional(profile.variantOverrides),
    jewelItems: cloneOptional(profile.jewelItems),
    timelessOverrides: cloneOptional(profile.timelessOverrides),
    customModifierBlocks: cloneOptional(profile.customModifierBlocks),
    grantedSkills: cloneOptional(profile.grantedSkills),
    activeGrantedSkillId: profile.activeGrantedSkillId,
    pobConfig: cloneOptional(profile.pobConfig),
    pobMappedAtImport: cloneOptional(profile.pobMappedAtImport),
    formatDiagnostics: cloneOptional(profile.formatDiagnostics),
    passivePointBudget: cloneOptional(profile.passivePointBudget),
    ascendancyPointBudget: profile.ascendancyPointBudget,
    patchModeProfiles: structuredClone(profiles),
  };
}

export function applyPob2PatchModeTransition(
  prev: Pob2BuildState,
  nextMode: Pob2PatchMode,
): Pob2BuildState {
  const currentMode: Pob2PatchMode = prev.treeVersion === '1_0' ? '1.0' : prev.patchMode ?? '0.5';
  if (currentMode === nextMode || (nextMode === '0.5' && legacyModeUnavailable(prev))) return prev;

  if (nextMode === '1.0') {
    const profiles = structuredClone(prev.patchModeProfiles ?? {});
    const legacyProfile = patchModeProfile(prev);
    legacyProfile.charms ??= createDefaultCharms(3);
    profiles['0.5'] = legacyProfile;
    const target = profiles['1.0'] ?? freshReleaseProfile(prev);
    const next = applyPatchModeProfile(prev, '1.0', target, profiles);
    return {
      ...next,
      patch05EstimateRules: {
        treeVersion: prev.treeVersion,
        quest: { ...(prev.config?.quest ?? DEFAULT_BUILD_CONFIG.quest) },
        resistPenaltyActs: prev.config?.resistPenaltyActs ?? null,
        rule10ZeroTreeCrit: prev.rule10ZeroTreeCrit,
        rule10AllowDupSupports: prev.rule10AllowDupSupports,
      },
    };
  }

  const profiles = structuredClone(prev.patchModeProfiles ?? {});
  let target = profiles['0.5'];
  if (target) {
    profiles['1.0'] = patchModeProfile(prev);
  } else {
    const legacyRules: NonNullable<Pob2BuildState['patch05EstimateRules']> = {
      ...DEFAULT_PATCH_05_ESTIMATE_RULES,
      ...prev.patch05EstimateRules,
    };
    const revertedConfig = mergeBuildConfig(prev.config, {
      resistPenaltyActs: legacyRules.resistPenaltyActs ?? null,
      quest: { ...(legacyRules.quest ?? DEFAULT_BUILD_CONFIG.quest) },
    });
    target = {
      ...patchModeProfile(prev),
      treeVersion: legacyRules.treeVersion === '1_0' ? undefined : legacyRules.treeVersion,
      rule10ZeroTreeCrit: legacyRules.rule10ZeroTreeCrit,
      rule10AllowDupSupports: legacyRules.rule10AllowDupSupports,
      charms: prev.charms ? structuredClone(prev.charms.slice(0, 3)) : undefined,
      config: sameBuildConfig(revertedConfig, DEFAULT_BUILD_CONFIG) ? undefined : revertedConfig,
      activeWeaponSet: prev.activeWeaponSet === 3 ? 1 : prev.activeWeaponSet,
    };
    profiles['0.5'] = target;
  }
  const restored = applyPatchModeProfile(prev, '0.5', target, profiles);
  const { patch05EstimateRules: _legacyRules, ...result } = restored;
  return result;
}

export function guessGearSlotFromItemText(rawText: string): GearSlotId {
  const lower = rawText.toLowerCase();
  if (/item class:\s*.*(?:helmet|투구)|아이템 종류:\s*.*투구/i.test(lower)) return 'helmet';
  if (/item class:\s*.*(?:body armour|갑옷)|아이템 종류:\s*.*갑옷/i.test(lower)) return 'body_armour';
  if (/item class:\s*.*(?:gloves|장갑)|아이템 종류:\s*.*장갑/i.test(lower)) return 'gloves';
  if (/item class:\s*.*(?:boots|장화)|아이템 종류:\s*.*장화/i.test(lower)) return 'boots';
  if (/item class:\s*.*(?:amulet|목걸이)|아이템 종류:\s*.*목걸이/i.test(lower)) return 'amulet';
  if (/item class:\s*.*(?:ring|반지)|아이템 종류:\s*.*반지/i.test(lower)) return 'ring_1';
  if (/item class:\s*.*(?:belt|허리띠)|아이템 종류:\s*.*허리띠/i.test(lower)) return 'belt';
  if (/item class:\s*.*(?:shield|buckler|focus|quiver|방패|버클러|집중구|화살통)|아이템 종류:\s*.*(?:방패|집중구|화살통)/i.test(lower)) return 'offhand';
  return 'weapon';
}

