import type { Pob2TreeNode } from '../types/pob2';

export const NODE_NAME_KO: Record<string, string> = {
  'Jewel Socket': '주얼 소켓',
  'Attribute': '능력치 선택',
  'Strength': '힘',
  'Dexterity': '민첩',
  'Intelligence': '지능',
  'Spell Damage': '주문 피해',
  'Energy Shield': '에너지 보호막',
  'Maximum Energy Shield': '최대 에너지 보호막',
  'Energy Shield Recharge': '에너지 보호막 재충전',
  'Mana': '마나',
  'Mana Regeneration': '마나 재생',
  'Maximum Life': '최대 생명력',
  'Life Regeneration': '생명력 재생',
  'Attack Damage': '공격 피해',
  'Physical Damage': '물리 피해',
  'Elemental Damage': '원소 피해',
  'Fire Damage': '화염 피해',
  'Cold Damage': '냉기 피해',
  'Lightning Damage': '번개 피해',
  'Chaos Damage': '카오스 피해',
  'Minion Damage': '소환수 피해',
  'Minion Life': '소환수 생명력',
  'Projectile Damage': '투사체 피해',
  'Area Damage': '범위 피해',
  'Area of Effect': '효과 범위',
  'Cast Speed': '시전 속도',
  'Attack Speed': '공격 속도',
  'Skill Speed': '스킬 속도',
  'Movement Speed': '이동 속도',
  'Critical Hit Chance': '치명타 확률',
  'Critical Damage Bonus': '치명타 피해 보너스',
  'Armour': '방어도',
  'Evasion': '회피',
  'Evasion Rating': '회피',
  'Armour and Evasion': '방어도 및 회피',
  'Armour and Energy Shield': '방어도 및 에너지 보호막',
  'Evasion and Energy Shield': '회피 및 에너지 보호막',
  'Deflect': '굴절',
  'Block Chance': '막기 확률',
  'Elemental Resistance': '원소 저항',
  'Elemental Resistances': '원소 저항',
  'Chaos Resistance': '카오스 저항',
  'Accuracy': '명중',
  'Stun Threshold': '기절 한계치',
  'Stun Buildup': '기절 축적',
  'Freeze Buildup': '동결 축적',
  'Shock Chance': '감전 확률',
  'Ignite Chance': '점화 확률',
  'Spirit': '정신력',
  'Passive': '패시브 노드',

  'Ancestral Bond': '선조의 유대',
  'Avatar of Fire': '화염의 화신',
  'Blackflame Covenant': '흑염의 서약',
  'Blood Magic': '혈마법',
  'Bulwark': '성채',
  'Chaos Inoculation': '카오스 면역',
  'Conduit': '전도체',
  'Crimson Assault': '진홍빛 강습',
  'Dance with Death': '죽음과의 춤',
  'Eldritch Battery': '섬뜩한 충전기',
  'Elemental Equilibrium': '원소 균형',
  'Eternal Youth': '영원한 젊음',
  "Giant's Blood": '거인의 피',
  'Glancing Blows': '빗겨치는 일격',
  'Heartstopper': '심장 정지',
  'Hollow Palm Technique': '공허한 손바닥 기법',
  'Iron Reflexes': '강철의 반사 신경',
  'Lord of the Wilds': '야생의 군주',
  'Mind Over Matter': '물질보다 정신',
  'Necromantic Talisman': '강령술 탈리스만',
  'Oasis': '오아시스',
  'Pain Attunement': '고통 격화',
  'Primal Hunger': '원시적 갈망',
  'Resolute Technique': '단호한 기술',
  'Resonance': '공명',
  'Ritual Cadence': '의식의 운율',
  'Scarred Faith': '상처 입은 신념',
  'Trusted Kinship': '신뢰하는 혈연',
  'Unwavering Stance': '흔들림 없는 태세',
  'Vaal Pact': '바알의 서약',
  'Whispers of Doom': '파멸의 속삭임',
  'Wildsurge Incantation': '야생 쇄도 주문',
  "Zealot's Oath": '광신도의 맹세',

  'Raw Power': '순수한 힘',
  'Practiced Signs': '숙련된 징표',
  'Open Mind': '열린 마음',
  'Potent Incantation': '강력한 영창',
  'Pure Energy': '순수 에너지',
  'Dampening Shield': '완충 방패',
  'Rapid Recharge': '급속 재충전',
  'Melding': '융합',
  'Breath of Fire': '화염의 숨결',
  'Breath of Ice': '얼음의 숨결',
  'Breath of Lightning': '번개의 숨결',
  'Climate Change': '기후 변화',
  'Empowering Infusions': '주입 강화',
  'Empowering Remains': '유해 강화',
  'Harness the Elements': '원소 제어',
  'Elemental Force': '원소의 힘',
  'Lasting Incantations': '지속되는 영창',
  'Echoing Flames': '메아리치는 화염',
  'Echoing Frost': '메아리치는 서리',
  'Essence of the Storm': '폭풍의 정수',
  'Essence of the Mountain': '산악의 정수',
  'Essence Infusion': '정수 주입',
  'Arcane Alchemy': '비전 연금술',
  'Arcane Mixtures': '비전 조합',
  'Arcane Remnants': '비전 잔재',
  'Conservative Casting': '절제된 시전',
  'Efficient Casting': '효율적 시전',
  'Powerful Casting': '강력한 시전',
  'Mana Blessing': '마나의 축복',
  'Shimmering': '아지랑이',
  'Insightfulness': '통찰력',
  'Sturdy Mind': '견고한 정신',
  'Siphon': '흡수',
  'Deadly Swarm': '치명적인 무리',
  'Gravedigger': '무덤 도굴꾼',
  'Life from Death': '죽음 속의 생명',
  'Necromantic Ward': '강령 수호',
  'Mass Hysteria': '집단 광기',
  'Mass Rejuvenation': '집단 활력',
  'Restless Dead': '안식 없는 망자',
  'Lord of Horrors': '공포의 군주',
  'Crystalline Flesh': '수정 피부',
  'Flow State': '몰입 상태',
  'Flow Like Water': '흐르는 물처럼',
  'Escape Velocity': '탈출 속도',
  'Blur': '흐릿한 잔상',
  'Blurred Motion': '잔상 기동',
  'Finesse': '기교',
  'Catlike Agility': '고양이의 민첩성',
  'Step Like Mist': '안개 걸음',
  'Freedom of Movement': '자유로운 움직임',
  'Honed Instincts': '연마된 본능',
  'Eagle Eye': '매의 눈',
  'Careful Aim': '신중한 조준',
  'Clean Shot': '정확한 사격',
  'Master Fletching': '화살 제작 숙련',
  'Ricochet': '도탄 사격',
  'Pin and Run': '고정 후 이동',
  'Moment of Truth': '진실의 순간',
  'Critical Exploit': '치명타 공략',
  'Critical Overload': '치명타 과부하',
  'Brutal': '잔혹함',
  'Smash': '분쇄 타격',
  'Devastation': '파괴',
  'Hard to Kill': '질긴 생명력',
  'Relentless': '무자비한 진격',
  'Savagery': '야만성',
  'Viciousness': '포악함',
  'Beef': '강인한 육체',
  'Battle-hardened': '역전의 용사',
  'Heavy Weaponry': '중화기 숙련',
  'Colossal Weapon': '거대 무기',
  'Unstoppable Barrier': '저지 불가 방벽',
  'Sturdy Metal': '견고한 강철',
  'Polished Iron': '연마된 철갑',
  'Bolstering Presence': '고무적인 위엄',
  'Adrenaline Rush': '아드레날린 분출',
  'Blood Rush': '피의 격동',
  'Taste for Blood': '피의 갈증',
  'Vile Wounds': '악성 상처',
  'Exposed Wounds': '노출된 상처',
  'Crippling Toxins': '마비 독소',
  'Volatile Catalyst': '불안정한 촉매',
  'The Power Within': '내면의 힘',
  'Tides of Change': '변화의 물결',
  'Radial Force': '방사형 힘',
  'Quick Recovery': '신속한 회복',
  'Full Recovery': '완전 회복',
  'Hastening Barrier': '가속 방벽',
  'Stripped Defences': '방어 무력화',
  'Strike True': '정확한 일격',
  'Unerring Impact': '빗나감 없는 충격',
  'Reverberating Impact': '울려 퍼지는 충격',
  'Resilient Soul': '불굴의 영혼',
  'Resolution': '결의',
  'Steady Footing': '견고한 발디딤',
  'Heavy Ammunition': '중량 탄약',
  'Remorseless': '무정함',
  'Dispatch Foes': '적 섬멸',
  'Efficient Killing': '효율적 처치',
  'Cruel Fate': '잔혹한 운명',
  'Cruel Methods': '잔혹한 수단',
  'Perpetual Freeze': '영구 동결',
  'Burning Strikes': '불타는 일격',
  'Burn Away': '태워버리기',
  'Crashing Wave': '부서지는 파도',
  'Nurturing Nature': '풍요로운 자연',
  'Carved Earth': '깎아낸 대지',
  'Grounded in the Earth': '대지와의 결속',
  'The Ancient Serpent': '고대 뱀',
  "Titan's Determination": '타이탄의 결의',
  'Infused Flesh': '주입된 육신',
  'Spiral into Insanity': '광기의 소용돌이',
  'Mental Perseverance': '정신적 인내',
  'Eldritch Will': '섬뜩한 의지',
  'Illuminated Crown': '빛나는 왕관',
  'Direct Approach': '정면 돌파',
  'Overwhelming Strike': '압도적인 일격',
  'Heartbreaking': '심장 파쇄',
  'True Strike': '진정한 일격',
  'Spaghetti': '강화된 매듭',
  'Thin Ice': '살얼음판',
  'Heavy Frost': '짙은 서리',
  'Stormcharged': '폭풍 충전',
  'Lightning Quick': '번개 같은 신속함',
  'Electrocution': '감전사',
  'Pure Power': '순수 출력',
  'Drenched': '흠뻑 젖음',
  'Wild Storm': '거친 폭풍',
  'Explosive Impact': '폭발 충격',
  'Incineration': '소각',
  'Cremation': '화장',
  'Searing Heat': '작열하는 열기',
  'Dark Entries': '어둠의 통로',
  'Wither Away': '시들어가는 힘',
  'Event Horizon': '사건의 지평선',
  'Lingering Whispers': '잔존하는 속삭임',
  'Pure Chaos': '순수 카오스',
  'Void': '공허',
  'Sinister': '불길한 기운',
};

const STAT_TERM_KO: Array<[RegExp, string]> = [
  [/^Adds (\d+) to (\d+) Lightning Damage$/i, '번개 피해 $1~$2 추가'],
  [/^Adds (\d+) to (\d+) Cold Damage$/i, '냉기 피해 $1~$2 추가'],
  [/^Adds (\d+) to (\d+) Fire Damage$/i, '화염 피해 $1~$2 추가'],
  [/^Adds (\d+) to (\d+) Physical Damage$/i, '물리 피해 $1~$2 추가'],
  [/^Adds (\d+) to (\d+) Chaos Damage$/i, '카오스 피해 $1~$2 추가'],
  [/^Gain (\d+)% of Damage as Extra Lightning Damage$/i, '피해의 $1%를 추가 번개 피해로 획득'],
  [/^Gain (\d+)% of Damage as Extra Cold Damage$/i, '피해의 $1%를 추가 냉기 피해로 획득'],
  [/^Gain (\d+)% of Damage as Extra Fire Damage$/i, '피해의 $1%를 추가 화염 피해로 획득'],
  [/^Gain (\d+)% of Damage as Extra Chaos Damage$/i, '피해의 $1%를 추가 카오스 피해로 획득'],
  [/^Gain (\d+)% of Damage as Extra Physical Damage$/i, '피해의 $1%를 추가 물리 피해로 획득'],
  [/^([+-]?\d+)% increased Armour, Evasion and Energy Shield$/i, '방어도·회피·에너지 보호막 $1% 증가'],
  [/^([+-]?\d+)% increased Evasion and Energy Shield$/i, '회피 및 에너지 보호막 $1% 증가'],
  [/^([+-]?\d+)% increased Armour and Energy Shield$/i, '방어도 및 에너지 보호막 $1% 증가'],
  [/^([+-]?\d+)% increased Armour and Evasion$/i, '방어도 및 회피 $1% 증가'],
  [/^\+?(\d+) to Level of all Spell Skills$/i, '모든 주문 스킬 레벨 +$1'],
  [/^\+?(\d+) to Level of all ([\w\s]+) Skills$/i, '모든 스킬 레벨 +$1'],
  [/^\+?(\d+) to Level of Main Skill(?: Gem)?$/i, '주력 스킬 젬 레벨 +$1'],
  [/^([+-]?\d+) to maximum Life$/i, '최대 생명력 $1'],
  [/^([+-]?\d+) to maximum Energy Shield$/i, '최대 에너지 보호막 $1'],
  [/^([+-]?\d+) to maximum Mana$/i, '최대 마나 $1'],
  [/^([+-]?\d+) to (?:maximum )?Spirit$/i, '정신력 $1'],
  [/^([+-]?\d+) to all Attributes$/i, '모든 능력치 $1'],
  [/^([+-]?\d+) to Strength$/i, '힘 $1'],
  [/^([+-]?\d+) to Dexterity$/i, '민첩 $1'],
  [/^([+-]?\d+) to Intelligence$/i, '지능 $1'],
  [/^([+-]?\d+)% to all Elemental Resistances$/i, '모든 원소 저항 $1%'],
  [/^([+-]?\d+)% to Fire Resistance$/i, '화염 저항 $1%'],
  [/^([+-]?\d+)% to Cold Resistance$/i, '냉기 저항 $1%'],
  [/^([+-]?\d+)% to Lightning Resistance$/i, '번개 저항 $1%'],
  [/^([+-]?\d+)% to Chaos Resistance$/i, '카오스 저항 $1%'],
  [/^([+-]?\d+)% to Critical Damage Bonus$/i, '치명타 피해 보너스 $1%'],
  [/^([+-]?\d+)% increased Critical (?:Hit|Strike) Chance$/i, '치명타 확률 $1% 증가'],
  [/^([+-]?\d+)% increased Spell Damage$/i, '주문 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Attack Damage$/i, '공격 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Elemental Damage with Attacks$/i, '공격 시 원소 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Elemental Damage$/i, '원소 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Physical Damage$/i, '물리 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Lightning Damage$/i, '번개 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Cold Damage$/i, '냉기 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Fire Damage$/i, '화염 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Chaos Damage$/i, '카오스 피해 $1% 증가'],
  [/^Dodging can expend up to (\d+) Owl Feathers, granting Primal Bounty (\d+)% more\s+Empowerment effect per additional Feather expended$/i, '구르기 시 올빼미 깃털을 최대 $1개 소모할 수 있으며, 추가로 소모한 깃털 하나당 원시 하사품 강화 효과 $2% 증폭'],
  [/^Gain Owl Feathers (\d+)% faster$/i, '올빼미 깃털 획득 속도 $1% 증가'],
  [/^Grants (\d+) Passive Skill Points?$/i, '패시브 스킬 포인트 $1개 부여'],
  [/^(\d+)% reduced Spirit Reservation Efficiency of Skills$/i, '스킬의 정신력 점유 효율 $1% 감소'],
  [/^(\d+)% increased Reservation Efficiency of Minion Skills$/i, '소환수 스킬의 점유 효율 $1% 증가'],
  [/^Minions deal (\d+)% increased Damage$/i, '소환수 피해 $1% 증가'],
  [/^Minions have (\d+)% increased Attack and Cast Speed$/i, '소환수 공격 및 시전 속도 $1% 증가'],
  [/^Minions have (\d+)% increased maximum Life$/i, '소환수 최대 생명력 $1% 증가'],
  [/^Minions Revive (\d+)% faster$/i, '소환수 부활 속도 $1% 증가'],
  [/^([+-]?\d+)% increased Minion Damage$/i, '소환수 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Area Damage$/i, '범위 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Projectile Damage$/i, '투사체 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Damage$/i, '모든 피해 $1% 증가'],
  [/^([+-]?\d+)% increased Attack and Cast Speed$/i, '공격 및 시전 속도 $1% 증가'],
  [/^([+-]?\d+)% increased Cast Speed$/i, '시전 속도 $1% 증가'],
  [/^([+-]?\d+)% increased Attack Speed$/i, '공격 속도 $1% 증가'],
  [/^([+-]?\d+)% increased Movement Speed$/i, '이동 속도 $1% 증가'],
  [/^([+-]?\d+)% increased maximum Life$/i, '최대 생명력 $1% 증가'],
  [/^([+-]?\d+)% increased (?:maximum )?Energy Shield$/i, '최대 에너지 보호막 $1% 증가'],
  [/^([+-]?\d+)% increased maximum Mana$/i, '최대 마나 $1% 증가'],
  [/^([+-]?\d+)% increased Armour$/i, '방어도 $1% 증가'],
  [/^([+-]?\d+)% increased Evasion(?: Rating)?$/i, '회피 $1% 증가'],
  [/^([+-]?\d+)% chance to Deflect$/i, '굴절 확률 $1%'],
  [/^(\d+)% increased Magnitude of Shock you inflict$/i, '유발하는 감전 강도 $1% 증가'],
  [/^(\d+)% increased Freeze Buildup$/i, '동결 축적 $1% 증가'],
  [/^(\d+)% increased Ignite Magnitude$/i, '점화 강도 $1% 증가'],
  [/^(\d+)% increased Quantity of Gold Dropped by Slain Enemies$/i, '처치한 적의 골드 획득량 $1% 증가'],
  [/^(\d+)% increased Rarity of Items found$/i, '아이템 희귀도 $1% 증가'],
  [/^Leeches (\d+)% of Physical Damage as Mana$/i, '물리 피해의 $1%를 마나로 흡수'],
  [/^Leeches (\d+)% of Physical Damage as Life$/i, '물리 피해의 $1%를 생명력으로 흡수'],
  [/^(\d+)% increased Mana Regeneration Rate$/i, '마나 재생 속도 $1% 증가'],
  [/^(\d+)% faster start of Energy Shield Recharge$/i, '에너지 보호막 재충전 시작 속도 $1% 증가'],
  [/^(\d+)% increased Energy Shield Recharge Rate$/i, '에너지 보호막 재충전 속도 $1% 증가'],
  [/^(\d+)% increased Area of Effect$/i, '효과 범위 $1% 증가'],
  [/^(\d+)% increased Skill Effect Duration$/i, '스킬 효과 지속시간 $1% 증가'],
  [/^Penetrates? (\d+)% (?:Elemental|Fire|Cold|Lightning) Resistance/i, '원소 저항 $1% 관통'],
];

export function localizePoe2StatKo(raw: string): string {
  const line = raw.trim();
  if (!line) return '';
  if (line === 'Maximum Life is 1\nImmune to Chaos Damage and Bleeding') return '최대 생명력이 1로 고정됩니다. 카오스 피해와 출혈에 면역이 됩니다.';
  if (line === 'Maximum Life is 1') return '최대 생명력이 1로 고정됩니다.';
  if (line === 'Immune to Chaos Damage and Bleeding') return '카오스 피해와 출혈에 면역이 됩니다.';
  if (/[가-힣]/.test(line)) return line;

  for (const [re, rep] of STAT_TERM_KO) {
    if (re.test(line)) {
      return line.replace(re, rep).replace(/^\+/, '').replace(/\+\+/, '+');
    }
  }

  return line
    .replace(/\bincreased\b/gi, '증가')
    .replace(/\breduced\b/gi, '감소')
    .replace(/\bmore\b/gi, '증폭')
    .replace(/\bless\b/gi, '감폭')
    .replace(/\bSpell Damage\b/gi, '주문 피해')
    .replace(/\bAttack Damage\b/gi, '공격 피해')
    .replace(/\bElemental Damage\b/gi, '원소 피해')
    .replace(/\bLightning Damage\b/gi, '번개 피해')
    .replace(/\bCold Damage\b/gi, '냉기 피해')
    .replace(/\bFire Damage\b/gi, '화염 피해')
    .replace(/\bPhysical Damage\b/gi, '물리 피해')
    .replace(/\bChaos Damage\b/gi, '카오스 피해')
    .replace(/\bMinion Damage\b/gi, '소환수 피해')
    .replace(/\bCritical Hit Chance\b/gi, '치명타 확률')
    .replace(/\bCritical Damage Bonus\b/gi, '치명타 피해 보너스')
    .replace(/\bEnergy Shield\b/gi, '에너지 보호막')
    .replace(/\bEvasion Rating\b/gi, '회피')
    .replace(/\bArmour\b/gi, '방어도')
    .replace(/\bMaximum Life\b/gi, '최대 생명력')
    .replace(/\bMaximum Mana\b/gi, '최대 마나')
    .replace(/\bCast Speed\b/gi, '시전 속도')
    .replace(/\bAttack Speed\b/gi, '공격 속도')
    .replace(/\bMovement Speed\b/gi, '이동 속도')
    .replace(/\bSpirit\b/gi, '정신력')
    .replace(/\bStrength\b/gi, '힘')
    .replace(/\bDexterity\b/gi, '민첩')
    .replace(/\bIntelligence\b/gi, '지능')
    .replace(/\bResistance\b/gi, '저항')
    .replace(/\bDamage\b/gi, '피해')
    .replace(/\bLife\b/gi, '생명력')
    .replace(/\bMana\b/gi, '마나');
}

export function localizePoe2NodeNameKo(node: Pick<Pob2TreeNode, 'name' | 'nameKo' | 'kind' | 'stats'>): string {
  if (node.nameKo) return node.nameKo;
  if (/[가-힣]/.test(node.name)) return node.name;
  if (NODE_NAME_KO[node.name]) return NODE_NAME_KO[node.name];
  if (node.kind === 'jewel') return '주얼 소켓';

  const statsJoined = (node.stats || []).join(' ').toLowerCase();
  if (statsJoined.includes('lightning')) return '번개 전문화 노드';
  if (statsJoined.includes('cold') || statsJoined.includes('freeze')) return '냉기 전문화 노드';
  if (statsJoined.includes('fire') || statsJoined.includes('ignite')) return '화염 전문화 노드';
  if (statsJoined.includes('chaos') || statsJoined.includes('poison')) return '카오스 전문화 노드';
  if (statsJoined.includes('minion')) return '소환수 강화 노드';
  if (statsJoined.includes('energy shield')) return '에너지 보호막 노드';
  if (statsJoined.includes('spell')) return '주문 강화 노드';
  if (statsJoined.includes('critical')) return '치명타 전문화 노드';
  if (statsJoined.includes('evasion')) return '회피 특화 노드';
  if (statsJoined.includes('armour')) return '방어 특화 노드';
  if (statsJoined.includes('life')) return '생명력 강화 노드';
  if (statsJoined.includes('mana')) return '마나 효율 노드';
  if (statsJoined.includes('projectile') || statsJoined.includes('bow')) return '투사체 강화 노드';
  if (statsJoined.includes('attack') || statsJoined.includes('melee')) return '공격 강화 노드';
  if (statsJoined.includes('elemental')) return '원소 강화 노드';
  if (statsJoined.includes('totem')) return '토템 강화 노드';
  if (statsJoined.includes('spirit')) return '정신력 노드';
  return node.kind === 'keystone' ? '핵심 키스톤' : node.kind === 'notable' ? '주요 패시브 노드' : '소형 패시브';
}
