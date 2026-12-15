import type { GearSlotId } from '../../types/pob2';

/** Path of Building 2 slot name for each of the app's gear slots. */
export const POB_SLOT_OF_GEAR: Record<GearSlotId, string> = {
  weapon: 'Weapon 1',
  offhand: 'Weapon 2',
  helmet: 'Helmet',
  body_armour: 'Body Armour',
  gloves: 'Gloves',
  boots: 'Boots',
  amulet: 'Amulet',
  ring_1: 'Ring 1',
  ring_2: 'Ring 2',
  belt: 'Belt',
};

const SLOT_KO: Record<string, string> = {
  'Weapon 1': '주 무기',
  'Weapon 2': '보조 무기',
  'Weapon 1 Swap': '무기 세트 2 주 무기',
  'Weapon 2 Swap': '무기 세트 2 보조 무기',
  'Weapon 1 Set 3': '무기 세트 3 주 무기',
  'Weapon 2 Set 3': '무기 세트 3 보조 무기',
  Helmet: '투구',
  'Body Armour': '갑옷',
  Gloves: '장갑',
  Boots: '장화',
  Amulet: '목걸이',
  'Ring 1': '반지 1',
  'Ring 2': '반지 2',
  'Ring 3': '반지 3',
  Belt: '허리띠',
};

/** Korean label of a PoB2 slot name, for example "Body Armour", "Flask 1" or "Jewel 61419". */
export function pobSlotKo(slot: string): string {
  if (Object.prototype.hasOwnProperty.call(SLOT_KO, slot)) return SLOT_KO[slot];
  let m = slot.match(/^Flask (\d+)$/);
  if (m) return `플라스크 ${m[1]}`;
  m = slot.match(/^Charm (\d+)$/);
  if (m) return `호신부 ${m[1]}`;
  m = slot.match(/^Jewel (\d+)$/);
  if (m) return `주얼 소켓 ${m[1]}`;
  return slot;
}

const ITEM_TYPE_KO: Record<string, string> = {
  Amulet: '목걸이',
  Belt: '허리띠',
  'Body Armour': '갑옷',
  Boots: '장화',
  Bow: '활',
  Charm: '호신부',
  Claw: '클로',
  Crossbow: '쇠뇌',
  Dagger: '단검',
  'Fishing Rod': '낚싯대',
  Flail: '도리깨',
  Flask: '플라스크',
  Focus: '집중구',
  Gloves: '장갑',
  Helmet: '투구',
  Jewel: '주얼',
  'One Hand Axe': '한손 도끼',
  'One Hand Mace': '한손 철퇴',
  'One Hand Sword': '한손 검',
  Quiver: '화살통',
  Ring: '반지',
  Sceptre: '셉터',
  Shield: '방패',
  Spear: '창',
  Staff: '지팡이',
  Talisman: '부적',
  'Two Hand Axe': '양손 도끼',
  'Two Hand Mace': '양손 철퇴',
  'Two Hand Sword': '양손 검',
  Wand: '마법봉',
};

export function pobItemTypeKo(type: string): string {
  return Object.prototype.hasOwnProperty.call(ITEM_TYPE_KO, type) ? ITEM_TYPE_KO[type] : type;
}
