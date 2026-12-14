export interface RegexOption {
  id: string;
  mode: 'waystone' | 'vendor' | 'tablet' | 'relic';
  kind: 'exclude' | 'include';
  labelKo: string;
  labelEn: string;
  token: string;
  severity?: 'high' | 'medium' | 'value';
}

export const REGEX_OPTIONS: RegexOption[] = [
  { id: 'ws-pen', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 원소 저항 관통', labelEn: 'Elemental Penetration', token: 'pene', severity: 'high' },
  { id: 'ws-maxres', mode: 'waystone', kind: 'exclude', labelKo: '플레이어 최대 저항 감소', labelEn: '-Max Resistances', token: 'mum re', severity: 'high' },
  { id: 'ws-recov', mode: 'waystone', kind: 'exclude', labelKo: '생명력·보호막 회복 속도 감소', labelEn: 'Less Life/ES Recovery', token: 'less rec', severity: 'high' },
  { id: 'ws-temp', mode: 'waystone', kind: 'exclude', labelKo: '시간의 사슬 저주', labelEn: 'Temporal Chains', token: 'temporal', severity: 'medium' },
  { id: 'ws-ew', mode: 'waystone', kind: 'exclude', labelKo: '원소 약화 저주', labelEn: 'Elemental Weakness', token: 'weakn', severity: 'medium' },
  { id: 'ws-burn', mode: 'waystone', kind: 'exclude', labelKo: '불타는 지대 생성', labelEn: 'Burning Ground', token: 'burnin', severity: 'high' },
  { id: 'ws-crit', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 치명타 확률/배율', labelEn: 'Monster Crit Chance/Bonus', token: 'crit', severity: 'medium' },
  { id: 'ws-proj', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 추가 투사체', labelEn: 'Extra Projectiles', token: 'nal proj', severity: 'medium' },
  { id: 'ws-bleed', mode: 'waystone', kind: 'exclude', labelKo: '명중 시 출혈/중독 유발', labelEn: 'Poison / Bleed on Hit', token: 'pois|blee', severity: 'medium' },
  { id: 'ws-ailment', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 상태이상 한계치 증가', labelEn: 'Increased Ailment Threshold', token: 'ailment t', severity: 'medium' },

  { id: 'ws-inc-rare', mode: 'waystone', kind: 'include', labelKo: '희귀 몬스터 수 증가', labelEn: 'Increased Rare Monsters', token: 'rare m', severity: 'value' },
  { id: 'ws-inc-magic', mode: 'waystone', kind: 'include', labelKo: '마법 몬스터 무리 증가', labelEn: 'Magic Pack Size', token: 'magic m', severity: 'value' },
  { id: 'ws-inc-deli', mode: 'waystone', kind: 'include', labelKo: '환영 도포됨', labelEn: 'Delirious Layer', token: 'delir', severity: 'value' },
  { id: 'ws-inc-boss', mode: 'waystone', kind: 'include', labelKo: '지도 보스 · 방사능 구역', labelEn: 'Map Boss / Irradiated', token: 'boss|irrad', severity: 'value' },

  { id: 'vd-ms', mode: 'vendor', kind: 'include', labelKo: '이동 속도 신발', labelEn: 'Movement Speed Boots', token: 'ent sp', severity: 'value' },
  { id: 'vd-sock', mode: 'vendor', kind: 'include', labelKo: '홈 있는 장비 (분해용)', labelEn: 'Socketed (Salvage)', token: 'sockets:', severity: 'value' },
  { id: 'vd-qual', mode: 'vendor', kind: 'include', labelKo: '퀄리티 장비 (분해용)', labelEn: 'Superior / Quality (Salvage)', token: 'superior', severity: 'value' },
  { id: 'vd-skills', mode: 'vendor', kind: 'include', labelKo: '스킬 레벨 +옵션', labelEn: '+Level of Skills', token: 'level of', severity: 'value' },
  { id: 'vd-life', mode: 'vendor', kind: 'include', labelKo: '최대 생명력 · 에너지 보호막', labelEn: 'Max Life / Energy Shield', token: 'm li|m en', severity: 'value' },
  { id: 'vd-res', mode: 'vendor', kind: 'include', labelKo: '원소 저항', labelEn: 'Elemental Resistance', token: 'resi', severity: 'value' },
  { id: 'vd-spirit', mode: 'vendor', kind: 'include', labelKo: '정신력 증가 장비', labelEn: '+Spirit Gear', token: 'to spir', severity: 'value' },
  { id: 'vd-bow', mode: 'vendor', kind: 'include', labelKo: '활 · 석궁 · 창 베이스', labelEn: 'Bow / Crossbow / Spear', token: 'bow|sbo|spear', severity: 'value' },
  { id: 'vd-no-quiver', mode: 'vendor', kind: 'exclude', labelKo: '화살통 제외', labelEn: 'Exclude Quivers', token: 'quiver', severity: 'medium' },

  { id: 'tb-quant', mode: 'tablet', kind: 'include', labelKo: '아이템 수량 증가', labelEn: 'Item Quantity', token: 'quant', severity: 'value' },
  { id: 'tb-rarity', mode: 'tablet', kind: 'include', labelKo: '아이템 희귀도 증가', labelEn: 'Item Rarity', token: 'rarit', severity: 'value' },
  { id: 'tb-rare', mode: 'tablet', kind: 'include', labelKo: '희귀 몬스터 추가', labelEn: 'Additional Rare Monsters', token: 'rare m', severity: 'value' },
  { id: 'tb-pack', mode: 'tablet', kind: 'include', labelKo: '무리 규모 증가', labelEn: 'Pack Size', token: 'pack s', severity: 'value' },
  { id: 'tb-breach', mode: 'tablet', kind: 'include', labelKo: '균열 추가', labelEn: 'Additional Breach', token: 'breach', severity: 'value' },
  { id: 'tb-boss', mode: 'tablet', kind: 'include', labelKo: '지도 보스 · 방사능', labelEn: 'Map Boss / Irradiated', token: 'irrad|boss', severity: 'value' },
  { id: 'tb-gold', mode: 'tablet', kind: 'include', labelKo: '골드 획득량 증가', labelEn: 'Gold Found', token: 'gold', severity: 'value' },

  { id: 'rl-spirit', mode: 'relic', kind: 'include', labelKo: '정신력', labelEn: 'Spirit', token: 'spirit', severity: 'value' },
  { id: 'rl-level', mode: 'relic', kind: 'include', labelKo: '유물 레벨', labelEn: 'Relic Level', token: 'level', severity: 'value' },
  { id: 'rl-chaos', mode: 'relic', kind: 'include', labelKo: '카오스 저항', labelEn: 'Chaos Resistance', token: 'chaos res', severity: 'value' },
  { id: 'rl-life', mode: 'relic', kind: 'include', labelKo: '최대 생명력', labelEn: 'Maximum Life', token: 'maximum life', severity: 'value' },
  { id: 'rl-no-curse', mode: 'relic', kind: 'exclude', labelKo: '저주 효과 제외', labelEn: 'Exclude Curse Effect', token: 'curse effect', severity: 'medium' },
];

export const STARTER_REGEX_PRESETS = [
  {
    id: 'rp-safe-t15',
    mode: 'waystone' as const,
    nameKo: '안전한 T15 파밍 (관통·회복감소·불장판 제외)',
    nameEn: 'Safe T15 Farm (No Pen / Recov / Burning)',
    selectedIds: ['ws-pen', 'ws-maxres', 'ws-recov', 'ws-burn', 'ws-inc-rare'],
    minPackSize: 25,
    minRarity: 80,
    minWaystoneDrop: 0,
    customInclude: '',
    customExclude: '',
  },
  {
    id: 'rp-act-vendor',
    mode: 'vendor' as const,
    nameKo: '캠페인 상인 고속 체크 (이속·소켓·+스킬)',
    nameEn: 'Act Leveling Vendor Sweep',
    selectedIds: ['vd-ms', 'vd-sock', 'vd-qual', 'vd-skills'],
    minPackSize: 0,
    minRarity: 0,
    minWaystoneDrop: 0,
    customInclude: '',
    customExclude: '',
  },
  {
    id: 'rp-juiced-tablet',
    mode: 'tablet' as const,
    nameKo: '고효율 아틀라스 석판 (수량·희귀·골드)',
    nameEn: 'Juiced Atlas Tablets (Quant + Rare + Gold)',
    selectedIds: ['tb-quant', 'tb-rare', 'tb-pack', 'tb-gold'],
    minPackSize: 0,
    minRarity: 0,
    minWaystoneDrop: 0,
    customInclude: '',
    customExclude: '',
  },
  {
    id: 'rp-relic-spirit',
    mode: 'relic' as const,
    nameKo: '정신력 유물 (정신력·레벨·생명력)',
    nameEn: 'Spirit Relics (Spirit + Level + Life)',
    selectedIds: ['rl-spirit', 'rl-level', 'rl-life'],
    minPackSize: 0,
    minRarity: 0,
    minWaystoneDrop: 0,
    customInclude: '',
    customExclude: '',
  },
];
