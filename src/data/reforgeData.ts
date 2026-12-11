import type {
  BloodvialId,
  BuildReforgePreset,
  ForgemarkMaterialId,
  ItemCategory,
  ModPoolEntry,
  ReforgeRecipeRef,
  RuneReference,
} from '../types/poe2';

export const FORGEMARK_MATERIALS: Record<
  ForgemarkMaterialId,
  {
    nameKo: string;
    nameEn: string;
    categories: ItemCategory[];
    accent: string;
    sourceKo: string;
    sourceEn: string;
  }
> = {
  crimson_iron: {
    nameKo: '진홍철',
    nameEn: 'Crimson Iron',
    categories: ['bow', 'crossbow', 'claw', 'axe', 'sword', 'flail', 'talisman', 'trap', 'spear', 'quarterstaff',
      'wand', 'mace', 'staff', 'dagger', 'sceptre', 'quiver'],
    accent: '#C84B4B',
    sourceKo: '무기 · 화살통 전용 각인 재료 (지휘관 보물고 드랍)',
    sourceEn: 'Weapons & Quivers Forgemark (Commander Treasuries)',
  },
  scarlet_hide: {
    nameKo: '다홍색 가죽',
    nameEn: 'Scarlet Hide',
    categories: ['body_armour', 'helmet', 'gloves', 'boots', 'belt', 'shield', 'focus'],
    accent: '#D47B4A',
    sourceKo: '방어구 · 허리띠 전용 각인 재료',
    sourceEn: 'Armour & Belts Forgemark',
  },
  vermilion_gold: {
    nameKo: '주홍빛 골드',
    nameEn: 'Vermilion Gold',
    categories: ['ring', 'amulet'],
    accent: '#D4A853',
    sourceKo: '반지 · 목걸이 전용 각인 재료',
    sourceEn: 'Rings & Amulets Forgemark',
  },
};

export const BLOODVIALS: {
  id: BloodvialId;
  nameKo: string;
  nameEn: string;
  factionTag: string | null;
  focusKo: string;
  focusEn: string;
}[] = [
  {
    id: 'none',
    nameKo: '미사용 (전체 모드 풀)',
    nameEn: 'None (Full Pool)',
    factionTag: null,
    focusKo: '일반 각인 · 후보 확률 미확인',
    focusEn: 'Standard Forgemark; candidate odds unverified',
  },
  {
    id: 'komaki',
    nameKo: '코마키의 피 약병',
    nameEn: 'Bloodvial of Komaki',
    factionTag: 'conquerors_karui_mod',
    focusKo: '카루이 태그 혈흔 후보 · 실제 확률 미확인',
    focusEn: 'Karui-tag Bloodforged candidates; outcome odds unverified',
  },
  {
    id: 'eldra',
    nameKo: '엘드라의 피 약병',
    nameEn: 'Bloodvial of Eldra',
    factionTag: 'conquerors_ezomyte_mod',
    focusKo: '에조미어 태그 혈흔 후보 · 실제 확률 미확인',
    focusEn: 'Ezomyte-tag Bloodforged candidates; outcome odds unverified',
  },
  {
    id: 'rithva',
    nameKo: '리트바의 피 약병',
    nameEn: 'Bloodvial of Rithva',
    factionTag: 'conquerors_maraketh_mod',
    focusKo: '마라케스 태그 혈흔 후보 · 실제 확률 미확인',
    focusEn: 'Maraketh-tag Bloodforged candidates; outcome odds unverified',
  },
  {
    id: 'sevira',
    nameKo: '세비라의 피 약병',
    nameEn: 'Bloodvial of Sevira',
    factionTag: 'conquerors_vampire_mod',
    focusKo: '흡혈귀 장신구 태그 혈흔 후보 · 실제 확률 미확인',
    focusEn: 'Vampire-jewellery-tag Bloodforged candidates; outcome odds unverified',
  },
];

export const BUILD_REFORGE_PRESETS: BuildReforgePreset[] = [
  {
    id: 'deadeye-bow',
    nameKo: '데드아이 물리/원소 활',
    nameEn: 'Deadeye Phys/Ele Bow',
    classTag: '레인저 · 활',
    preferredCategories: ['bow', 'gloves', 'boots', 'ring', 'amulet'],
    desiredGroups: ['phys_pct', 'phys_flat', 'lightning_flat', 'attack_speed', 'crit_chance', 'crit_multi', 'proj_skills', 'max_life', 'move_speed', 'ele_res'],
    highValueGroups: ['phys_pct', 'proj_skills', 'attack_speed', 'crit_chance', 'move_speed'],
  },
  {
    id: 'huntress-spear',
    nameKo: '헌트리스 번개 창',
    nameEn: 'Huntress Lightning Spear',
    classTag: '헌트리스 · 창',
    preferredCategories: ['spear', 'gloves', 'boots', 'ring', 'amulet'],
    desiredGroups: ['lightning_flat', 'phys_pct', 'attack_speed', 'crit_chance', 'melee_skills', 'ele_damage_attack', 'max_life', 'move_speed', 'ele_res'],
    highValueGroups: ['lightning_flat', 'melee_skills', 'attack_speed', 'crit_chance'],
  },
  {
    id: 'stormweaver-es',
    nameKo: '스톰위버 ES 번개 주문',
    nameEn: 'Stormweaver ES Caster',
    classTag: '소서리스 · 마법봉',
    preferredCategories: ['wand', 'body_armour', 'boots', 'ring', 'amulet'],
    desiredGroups: ['spell_skills', 'spell_dmg', 'cast_speed', 'mana_max', 'es_pct', 'es_flat', 'spirit', 'ele_res', 'move_speed'],
    highValueGroups: ['spell_skills', 'cast_speed', 'es_pct', 'spirit'],
  },
  {
    id: 'mercenary-xbow',
    nameKo: '머서너리 치명타 석궁',
    nameEn: 'Mercenary Crit Crossbow',
    classTag: '머서너리 · 석궁',
    preferredCategories: ['crossbow', 'gloves', 'boots', 'ring', 'amulet'],
    desiredGroups: ['phys_pct', 'phys_flat', 'crit_chance', 'crit_multi', 'attack_speed', 'proj_skills', 'max_life', 'ele_res'],
    highValueGroups: ['phys_pct', 'phys_flat', 'crit_chance', 'proj_skills'],
  },
];

export const MOD_POOL: ModPoolEntry[] = [
  {
    id: 'm-phys-pct',
    group: 'phys_pct',
    slot: 'prefix',
    labelKo: '물리 피해 110~179% 증가',
    labelEn: '#% increased Physical Damage',
    minIlvl: 1,
    weight: 1000,
    tiers: 8,
    tags: ['physical', 'damage', 'attack'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff'],
    pattern: 'increased physical damage|물리 피해.*증가',
  },
  {
    id: 'm-phys-flat',
    group: 'phys_flat',
    slot: 'prefix',
    labelKo: '물리 피해 22~56 추가',
    labelEn: 'Adds # to # Physical Damage',
    minIlvl: 1,
    weight: 1000,
    tiers: 8,
    tags: ['physical', 'damage', 'attack'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff', 'gloves', 'ring'],
    pattern: 'adds \\d+ to \\d+ physical damage|물리 피해 \\d+~\\d+ 추가',
  },
  {
    id: 'm-phys-hybrid',
    group: 'phys_hybrid',
    slot: 'prefix',
    labelKo: '물리 피해 55~79% 증가 · 명중률',
    labelEn: '#% increased Physical Damage + Accuracy',
    minIlvl: 1,
    weight: 750,
    tiers: 7,
    tags: ['physical', 'attack'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff'],
    pattern: 'accuracy rating',
  },
  {
    id: 'm-light-flat',
    group: 'lightning_flat',
    slot: 'prefix',
    labelKo: '번개 피해 12~240 추가',
    labelEn: 'Adds # to # Lightning Damage',
    minIlvl: 1,
    weight: 950,
    tiers: 8,
    tags: ['elemental', 'lightning', 'attack'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff', 'gloves', 'ring'],
    pattern: 'adds \\d+ to \\d+ lightning damage|번개 피해 \\d+~\\d+ 추가',
  },
  {
    id: 'm-cold-flat',
    group: 'cold_flat',
    slot: 'prefix',
    labelKo: '냉기 피해 28~64 추가',
    labelEn: 'Adds # to # Cold Damage',
    minIlvl: 1,
    weight: 950,
    tiers: 8,
    tags: ['elemental', 'cold', 'attack'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff', 'gloves', 'ring'],
    pattern: 'adds \\d+ to \\d+ cold damage|냉기 피해 \\d+~\\d+ 추가',
  },
  {
    id: 'm-fire-flat',
    group: 'fire_flat',
    slot: 'prefix',
    labelKo: '화염 피해 32~72 추가',
    labelEn: 'Adds # to # Fire Damage',
    minIlvl: 1,
    weight: 950,
    tiers: 8,
    tags: ['elemental', 'fire', 'attack'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff', 'gloves', 'ring'],
    pattern: 'adds \\d+ to \\d+ fire damage|화염 피해 \\d+~\\d+ 추가',
  },
  {
    id: 'm-ele-atk',
    group: 'ele_damage_attack',
    slot: 'prefix',
    labelKo: '공격 스킬의 원소 피해 65~99% 증가',
    labelEn: '#% increased Elemental Damage with Attacks',
    minIlvl: 25,
    weight: 600,
    tiers: 5,
    tags: ['elemental', 'attack'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'ring', 'amulet'],
    pattern: 'elemental damage with attacks|공격 스킬의 원소 피해',
  },
  {
    id: 'm-spell-dmg',
    group: 'spell_dmg',
    slot: 'prefix',
    labelKo: '주문 피해 70~109% 증가',
    labelEn: '#% increased Spell Damage',
    minIlvl: 1,
    weight: 1000,
    tiers: 7,
    tags: ['spell', 'elemental'],
    bloodvials: [],
    categories: ['wand', 'amulet'],
    pattern: 'increased spell damage|주문 피해.*증가',
  },
  {
    id: 'm-atk-spd',
    group: 'attack_speed',
    slot: 'suffix',
    labelKo: '공격 속도 16~25% 증가',
    labelEn: '#% increased Attack Speed',
    minIlvl: 1,
    weight: 900,
    tiers: 6,
    tags: ['speed', 'attack'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff', 'gloves'],
    pattern: 'increased attack speed|공격 속도.*증가',
  },
  {
    id: 'm-crit-chance',
    group: 'crit_chance',
    slot: 'suffix',
    labelKo: '치명타 명중 확률 +3.5~5.0%',
    labelEn: '+#% to Critical Hit Chance',
    minIlvl: 15,
    weight: 700,
    tiers: 6,
    tags: ['critical', 'attack'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff', 'wand', 'amulet'],
    pattern: 'critical hit chance|치명타 명중 확률',
  },
  {
    id: 'm-crit-multi',
    group: 'crit_multi',
    slot: 'suffix',
    labelKo: '치명타 피해 보너스 +25~38%',
    labelEn: '+#% to Critical Damage Bonus',
    minIlvl: 20,
    weight: 650,
    tiers: 6,
    tags: ['critical'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff', 'wand', 'amulet'],
    pattern: 'critical damage bonus|치명타 피해 보너스',
  },
  {
    id: 'm-proj-skills',
    group: 'proj_skills',
    slot: 'suffix',
    labelKo: '모든 투사체 스킬 레벨 +2~4',
    labelEn: '+# to Level of all Projectile Skills',
    minIlvl: 55,
    weight: 300,
    tiers: 5,
    tags: ['gem', 'attack'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'amulet'],
    pattern: 'level of all projectile skills|모든 투사체 스킬 레벨',
  },
  {
    id: 'm-melee-skills',
    group: 'melee_skills',
    slot: 'suffix',
    labelKo: '모든 근접 스킬 레벨 +2~4',
    labelEn: '+# to Level of all Melee Skills',
    minIlvl: 55,
    weight: 300,
    tiers: 5,
    tags: ['gem', 'attack'],
    bloodvials: [],
    categories: ['spear', 'quarterstaff', 'gloves', 'amulet'],
    pattern: 'level of all melee skills|모든 근접 스킬 레벨',
  },
  {
    id: 'm-spell-skills',
    group: 'spell_skills',
    slot: 'suffix',
    labelKo: '모든 번개·주문 스킬 레벨 +2~4',
    labelEn: '+# to Level of all Spell / Lightning Skills',
    minIlvl: 55,
    weight: 280,
    tiers: 5,
    tags: ['gem', 'spell', 'elemental'],
    bloodvials: [],
    categories: ['wand', 'amulet'],
    pattern: 'level of all (spell|lightning|fire|cold) skills|스킬 레벨',
  },
  {
    id: 'm-cast-spd',
    group: 'cast_speed',
    slot: 'suffix',
    labelKo: '시전 속도 16~25% 증가',
    labelEn: '#% increased Cast Speed',
    minIlvl: 10,
    weight: 850,
    tiers: 6,
    tags: ['speed', 'spell'],
    bloodvials: [],
    categories: ['wand', 'ring', 'amulet'],
    pattern: 'increased cast speed|시전 속도.*증가',
  },
  {
    id: 'm-leech-mana',
    group: 'mana_on_kill',
    slot: 'suffix',
    labelKo: '처치 시 마나 4~12 획득 (비선호)',
    labelEn: 'Gain # Mana per Enemy Killed',
    minIlvl: 1,
    weight: 1100,
    tiers: 5,
    tags: ['resource'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff', 'wand', 'ring'],
    pattern: 'mana per enemy killed|처치 시 마나',
  },
  {
    id: 'm-light-radius',
    group: 'light_radius',
    slot: 'suffix',
    labelKo: '빛 반경 증가 · 요구 능력치 감소 (비선호)',
    labelEn: '#% increased Light Radius / Reduced Attribute Req',
    minIlvl: 1,
    weight: 1000,
    tiers: 4,
    tags: ['utility'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff', 'body_armour', 'gloves', 'boots'],
    pattern: 'light radius|reduced attribute requirements|빛 반경|요구 능력치',
  },
  {
    id: 'm-stun-dur',
    group: 'stun_duration',
    slot: 'suffix',
    labelKo: '기절 지속시간 18~30% 증가 (비선호)',
    labelEn: '#% increased Stun Duration',
    minIlvl: 1,
    weight: 950,
    tiers: 5,
    tags: ['utility'],
    bloodvials: [],
    categories: ['bow', 'crossbow', 'spear', 'quarterstaff', 'body_armour'],
    pattern: 'stun duration|기절 지속시간',
  },
  {
    id: 'm-life',
    group: 'max_life',
    slot: 'prefix',
    labelKo: '최대 생명력 +75~115',
    labelEn: '+# to maximum Life',
    minIlvl: 1,
    weight: 1100,
    tiers: 9,
    tags: ['life', 'defence'],
    bloodvials: [],
    categories: ['body_armour', 'gloves', 'boots', 'ring', 'amulet'],
    pattern: 'to maximum life|최대 생명력',
  },
  {
    id: 'm-es-pct',
    group: 'es_pct',
    slot: 'prefix',
    labelKo: '에너지 보호막 70~110% 증가',
    labelEn: '#% increased Energy Shield',
    minIlvl: 1,
    weight: 900,
    tiers: 7,
    tags: ['defence'],
    bloodvials: [],
    categories: ['body_armour', 'gloves', 'boots', 'amulet'],
    pattern: 'increased energy shield|에너지 보호막.*증가',
  },
  {
    id: 'm-es-flat',
    group: 'es_flat',
    slot: 'prefix',
    labelKo: '최대 에너지 보호막 +45~78',
    labelEn: '+# to maximum Energy Shield',
    minIlvl: 1,
    weight: 950,
    tiers: 7,
    tags: ['defence'],
    bloodvials: [],
    categories: ['body_armour', 'gloves', 'boots', 'ring', 'amulet'],
    pattern: 'to maximum energy shield|최대 에너지 보호막',
  },
  {
    id: 'm-spirit',
    group: 'spirit',
    slot: 'prefix',
    labelKo: '정신력 +35~60 (최고 가치)',
    labelEn: '+# to Spirit',
    minIlvl: 35,
    weight: 420,
    tiers: 5,
    tags: ['spirit', 'resource'],
    bloodvials: [],
    categories: ['body_armour', 'amulet'],
    pattern: 'to spirit|정신력 \\+',
  },
  {
    id: 'm-move-spd',
    group: 'move_speed',
    slot: 'prefix',
    labelKo: '이동 속도 30~35% 증가',
    labelEn: '#% increased Movement Speed',
    minIlvl: 1,
    weight: 650,
    tiers: 6,
    tags: ['speed'],
    bloodvials: [],
    categories: ['boots'],
    pattern: 'increased movement speed|이동 속도.*증가',
  },
  {
    id: 'm-mana-max',
    group: 'mana_max',
    slot: 'prefix',
    labelKo: '최대 마나 +65~110',
    labelEn: '+# to maximum Mana',
    minIlvl: 1,
    weight: 1000,
    tiers: 8,
    tags: ['resource'],
    bloodvials: [],
    categories: ['body_armour', 'gloves', 'boots', 'ring', 'amulet', 'wand'],
    pattern: 'to maximum mana|최대 마나',
  },
  {
    id: 'm-ele-res',
    group: 'ele_res',
    slot: 'suffix',
    labelKo: '원소 저항 (화염·냉기·번개) +35~45%',
    labelEn: '+#% to Fire / Cold / Lightning Resistance',
    minIlvl: 1,
    weight: 1650,
    tiers: 7,
    tags: ['elemental', 'resistance'],
    bloodvials: [],
    categories: ['body_armour', 'gloves', 'boots', 'ring', 'amulet'],
    pattern: '(fire|cold|lightning|all elemental) resistance|(화염|냉기|번개|모든 원소) 저항',
  },
  {
    id: 'm-chaos-res',
    group: 'chaos_res',
    slot: 'suffix',
    labelKo: '카오스 저항 +23~32%',
    labelEn: '+#% to Chaos Resistance',
    minIlvl: 25,
    weight: 550,
    tiers: 5,
    tags: ['chaos', 'resistance'],
    bloodvials: [],
    categories: ['body_armour', 'gloves', 'boots', 'ring', 'amulet'],
    pattern: 'chaos resistance|카오스 저항',
  },
  {
    id: 'm-attr',
    group: 'attributes',
    slot: 'suffix',
    labelKo: '힘 · 민첩 · 지능 +25~45',
    labelEn: '+# to Strength / Dexterity / Intelligence',
    minIlvl: 1,
    weight: 1200,
    tiers: 6,
    tags: ['attribute'],
    bloodvials: [],
    categories: ['body_armour', 'gloves', 'boots', 'ring', 'amulet', 'bow', 'spear'],
    pattern: 'to (strength|dexterity|intelligence|all attributes)|(힘|민첩|지능|모든 능력치)',
  },
  {
    id: 'm-life-regen',
    group: 'life_regen',
    slot: 'suffix',
    labelKo: '초당 생명력 재생 8~16 (비선호)',
    labelEn: 'Regenerate # Life per second',
    minIlvl: 1,
    weight: 1050,
    tiers: 6,
    tags: ['life'],
    bloodvials: [],
    categories: ['body_armour', 'gloves', 'boots', 'ring', 'amulet'],
    pattern: 'regenerate .* life per second|초당 생명력',
  },
  {
    id: 'm-thorns',
    group: 'thorns',
    slot: 'prefix',
    labelKo: '가시 물리 피해 반사 (비선호)',
    labelEn: '# to # Physical Thorns damage',
    minIlvl: 1,
    weight: 900,
    tiers: 5,
    tags: ['defence'],
    bloodvials: [],
    categories: ['body_armour', 'gloves', 'boots'],
    pattern: 'thorns|가시 피해',
  },
];

export const SAMPLE_CLIPBOARD_ITEMS: {
  id: string;
  labelKo: string;
  labelEn: string;
  text: string;
}[] = [
  {
    id: 'sample-bow',
    labelKo: '희귀 활 (한글 · 레벨 82 이중시위 활)',
    labelEn: 'Rare Bow (KR · ilvl 82 Dualstring)',
    text: `아이템 종류: 활
아이템 희귀도: 희귀
질풍의 침
숙련된 이중시위 활
--------
퀄리티: +20% (augmented)
물리 피해: 162-284 (augmented)
치명타 명중 확률: 5.00%
초당 공격 횟수: 1.38 (augmented)
--------
요구사항:
레벨: 78
민첩: 192
--------
홈: S S
--------
아이템 레벨: 82
--------
활 공격이 화살 1개 추가 발사 (고정)
--------
물리 피해 148% 증가
물리 피해 24~48 추가
번개 피해 12~186 추가
공격 속도 16% 증가
처치 시 마나 6 획득
기절 지속시간 18% 증가`,
  },
  {
    id: 'sample-spear-kr',
    labelKo: '희귀 창 (한글 · 레벨 81)',
    labelEn: 'Rare Spear (KR Client · ilvl 81)',
    text: `아이템 종류: 창
아이템 희귀도: 희귀
폭풍의 송곳니
숙련된 갈래 창
--------
퀄리티: +20% (augmented)
물리 피해: 92-174 (augmented)
치명타 명중 확률: 6.40%
초당 공격 횟수: 1.62 (augmented)
--------
아이템 레벨: 81
--------
번개 피해 18~244 추가
물리 피해 118% 증가
공격 속도 19% 증가
치명타 명중 확률 +3.4%
빛 반경 15% 증가`,
  },
  {
    id: 'sample-boots',
    labelKo: '희귀 장화 (영문 클라 테스트 · 레벨 80)',
    labelEn: 'Rare Boots (ilvl 80 · 30% MS)',
    text: `Item Class: Boots
Rarity: Rare
Bramble Stride
Expert Feathered Sandals
--------
Energy Shield: 142 (augmented)
--------
Item Level: 80
--------
30% increased Movement Speed
+94 to maximum Life
12 to 24 Physical Thorns damage
+38% to Fire Resistance
+41% to Lightning Resistance
Regenerate 9.4 Life per second`,
  },
  {
    id: 'sample-ring',
    labelKo: '희귀 반지 (한글 · 레벨 83 균열 반지)',
    labelEn: 'Rare Ring (ilvl 83 · Res Ring)',
    text: `아이템 종류: 반지
아이템 희귀도: 희귀
독사의 매듭
균열 반지
--------
아이템 레벨: 83
--------
공격 시 물리 피해 14~26 추가
최대 생명력 +86
냉기 저항 +36%
화염 저항 +42%
처치 시 마나 4 획득`,
  },
];

export const REFORGE_RECIPES: ReforgeRecipeRef[] = [
  {
    id: 'rec-waystone',
    inputKo: '동일 티어 비타락 경로석 3개',
    inputEn: '3x Uncorrupted Waystones (Same Tier)',
    outputKo: '+1 티어 경로석 1개',
    outputEn: '1x Waystone (+1 Tier)',
    noteKo: '초반 T11~T15 티어 등반 시 남는 하위 경로석 압축 필수',
    noteEn: 'Best way to push T11–T15 map sustain early.',
  },
  {
    id: 'rec-essence',
    inputKo: '동일 하위 에센스 3개',
    inputEn: '3x Same Lesser Essence',
    outputKo: '상위 에센스 1개 (랜덤/상위 티어)',
    outputEn: '1x Upgraded / Greater Essence',
    noteKo: '저가 에센스 일괄 승급 후 상인 보관함 대량 판매',
    noteEn: 'Batch upgrade cheap essences for higher liquidity.',
  },
  {
    id: 'rec-rune',
    inputKo: '동일 룬 3개',
    inputEn: '3x Identical Runes',
    outputKo: '상위 등급 룬 1개',
    outputEn: '1x Higher Tier Rune',
    noteKo: '캠페인 중 얻은 하위 저항 룬을 엔드게임 등급으로 변환',
    noteEn: 'Converts campaign runes into endgame socket tiers.',
  },
  {
    id: 'rec-tablet',
    inputKo: '사용하지 않는 석판 3개',
    inputEn: '3x Precursor Tablets',
    outputKo: '새 옵션 석판 1개 재굴림',
    outputEn: '1x Rerolled Precursor Tablet',
    noteKo: '수량/희귀도 없는 저효율 석판 정리에 활용',
    noteEn: 'Recycle low-roll tablets into fresh Atlas mods.',
  },
  {
    id: 'rec-forgemark',
    inputKo: '각인된 희귀 아이템 + 재련 작업대',
    inputEn: "Forgemarked Rare + Forgemaster's Bench",
    outputKo: '지정 옵션 1개 → 잠긴 분열(Fractured) 옵션 교체',
    outputEn: 'Marked affix → Locked Fractured replacement',
    noteKo: '진홍철(무기) · 다홍색 가죽(방어구) · 주홍빛 골드(장신구)',
    noteEn: 'Crimson Iron (Weapons) · Scarlet Hide (Armour) · Vermilion Gold (Jewellery)',
  },
];

export const RUNE_REFERENCES: RuneReference[] = [
  {
    id: 'r-iron',
    nameKo: '철의 룬',
    nameEn: 'Iron Rune',
    kind: 'rune',
    weaponEffect: '물리 피해 20% 증가',
    armourEffect: '방어도/회피/ES 20% 증가',
    tag: 'dmg',
  },
  {
    id: 'r-storm',
    nameKo: '폭풍의 룬',
    nameEn: 'Storm Rune',
    kind: 'rune',
    weaponEffect: '번개 피해 1~20 추가',
    armourEffect: '번개 저항 +12%',
    tag: 'res',
  },
  {
    id: 'r-desert',
    nameKo: '사막의 룬',
    nameEn: 'Desert Rune',
    kind: 'rune',
    weaponEffect: '화염 피해 7~11 추가',
    armourEffect: '화염 저항 +12%',
    tag: 'res',
  },
  {
    id: 'r-glacial',
    nameKo: '빙하의 룬',
    nameEn: 'Glacial Rune',
    kind: 'rune',
    weaponEffect: '냉기 피해 6~10 추가',
    armourEffect: '냉기 저항 +12%',
    tag: 'res',
  },
  {
    id: 'sc-azcapa',
    nameKo: '아즈카파 영혼 핵',
    nameEn: 'Soul Core of Azcapa',
    kind: 'soul_core',
    weaponEffect: '정신력 +15 (셉터/특수)',
    armourEffect: '아이템 희귀도 +10%',
    tag: 'util',
  },
  {
    id: 'sc-citaqualotl',
    nameKo: '시타쿠알로틀 영혼 핵',
    nameEn: 'Soul Core of Citaqualotl',
    kind: 'soul_core',
    weaponEffect: '공격 원소 피해 +30%',
    armourEffect: '모든 원소 저항 +5%',
    tag: 'res',
  },
  {
    id: 'sc-zalatl',
    nameKo: '잘라틀 영혼 핵',
    nameEn: 'Soul Core of Zalatl',
    kind: 'soul_core',
    weaponEffect: '공격 속도 +4%',
    armourEffect: '최대 마나 +2%',
    tag: 'dmg',
  },
  {
    id: 'sc-jiquani',
    nameKo: '지쿠아니 영혼 핵',
    nameEn: 'Soul Core of Jiquani',
    kind: 'soul_core',
    weaponEffect: '처치 시 생명력 2% 회복',
    armourEffect: '최대 생명력 +2%',
    tag: 'def',
  },
];
