export interface PassiveNodeDef {
  id: string;
  x: number;
  y: number;
  kind: 'start' | 'notable' | 'keystone' | 'jewel' | 'ascendancy';
  nameKo: string;
  shortLabelKo: string;
  summaryKo: string;
  pickRatePct: number;
  bonuses: {
    incDmg?: number;
    moreMult?: number;
    maxLife?: number;
    maxEs?: number;
    evasion?: number;
    deflectPct?: number;
    runicWard?: number;
    critMulti?: number;
    spirit?: number;
    eleRes?: number;
    chaosRes?: number;
  };
}

export interface BuildCalculatorState {
  buildName: string;
  classNameKo: string;
  ascendancyKo: string;
  level: number;
  baseMinDmg: number;
  baseMaxDmg: number;
  attacksPerSec: number;
  increasedDmgPct: number;
  supportMorePcts: [number, number, number, number, number];
  baseCritChancePct: number;
  gearCritIncPct: number;
  flatCritBonusPct: number;
  critMultiPct: number;
  enemyResPct: number;
  exposurePenPct: number;
  baseLife: number;
  baseEs: number;
  armour: number;
  evasion: number;
  deflectPct: number;
  runicWard: number;
  eleResPct: number;
  maxEleResPct: number;
  chaosResPct: number;
  incomingPhysHit: number;
  incomingEleHit: number;
  totalSpirit: number;
  auras: Array<{ id: string; nameKo: string; spiritCost: number; active: boolean }>;
  mainSkillKo: string;
  supportGemsKo: string[];
  gearHighlights: Array<{ slotKo: string; summaryKo: string }>;
}

export type OfficialBuildLevelInterval = number | [number, number];

export interface OfficialBuildPassive {
  id: string;
  level_interval?: OfficialBuildLevelInterval;
  weapon_set?: number;
  additional_text?: string;
}

export interface OfficialBuildSupport {
  id: string;
  level_interval?: OfficialBuildLevelInterval;
  additional_text?: string;
}

export interface OfficialBuildSkill {
  id: string;
  level_interval?: OfficialBuildLevelInterval;
  additional_text?: string;
  support_skills?: Array<string | OfficialBuildSupport>;
}

export interface OfficialBuildInventorySlot {
  inventory_id: string;
  slot_x?: number;
  slot_y?: number;
  level_interval?: OfficialBuildLevelInterval;
  unique_name?: string;
  additional_text?: string;
}

export interface OfficialBuildGuide {
  sourceFormat?: 'ggg-v1';
  name: string;
  author?: string;
  link?: string;
  description?: string;
  passives?: Array<string | OfficialBuildPassive>;
  skills?: Array<string | OfficialBuildSkill>;
  inventory_slots?: OfficialBuildInventorySlot[];
  /** Legacy Wraeclast Ledger editor metadata. Never written to a v1 .build file. */
  class: string;
  ascendancy: string;
  /** Legacy Wraeclast Ledger editor metadata. The official file format version is 1. */
  version: string;
  level_intervals: Array<{
    id: string;
    min_level: number;
    max_level: number;
    title: string;
    skills_note: string;
    weapon_note: string;
    armour_note: string;
    ring_amulet_note: string;
  }>;
}

export const PASSIVE_TREE_NODES: PassiveNodeDef[] = [
  { id: 'n-start', x: 270, y: 158, kind: 'start', nameKo: '전직 시작점', shortLabelKo: '시작점', summaryKo: '기본 능력치 +15 · 시작 노드', pickRatePct: 100, bonuses: { maxLife: 60, maxEs: 60 } },
  { id: 'n-asc-1', x: 188, y: 112, kind: 'ascendancy', nameKo: '켈라리의 명령 (치명타 약점)', shortLabelKo: '켈라리 명령', summaryKo: '치명타 약점 중첩 부여 · 치명타 배율 +30%', pickRatePct: 94, bonuses: { critMulti: 30, incDmg: 35 } },
  { id: 'n-asc-2', x: 352, y: 112, kind: 'ascendancy', nameKo: '신성한 의식 / 캐디건 대장간', shortLabelKo: '신성한 의식', summaryKo: 'ES·방어 비례 룬 수호 +420 · 생존 핵심', pickRatePct: 91, bonuses: { maxEs: 260, runicWard: 420 } },
  { id: 'n-asc-3', x: 188, y: 204, kind: 'ascendancy', nameKo: '네 번째 가르침 / 속죄양', shortLabelKo: '네번째 가르침', summaryKo: 'ES 재충전 지연 단축 · 피해 분산 · 원소 저항 +12%', pickRatePct: 86, bonuses: { maxEs: 220, eleRes: 12 } },
  { id: 'n-asc-4', x: 352, y: 204, kind: 'ascendancy', nameKo: '루잔의 화염 / 이자로 프로토타입', shortLabelKo: '루잔의 화염', summaryKo: '추가 증폭 피해 +18% · 원소 노출 부여', pickRatePct: 88, bonuses: { moreMult: 18, incDmg: 25 } },

  { id: 'n-top-1', x: 270, y: 90, kind: 'notable', nameKo: '원소 과부하 군집', shortLabelKo: '원소 과부하', summaryKo: '원소·주문·소환수 피해 +48% 증가', pickRatePct: 82, bonuses: { incDmg: 48 } },
  { id: 'n-top-2', x: 152, y: 42, kind: 'jewel', nameKo: '1.0 치명타 군집 주얼 소켓', shortLabelKo: '치명 주얼', summaryKo: '치명타 확률·배율 주얼 장착 핵심 슬롯', pickRatePct: 95, bonuses: { critMulti: 25, incDmg: 20 } },
  { id: 'n-top-3', x: 388, y: 42, kind: 'jewel', nameKo: '1.0 가속·정신력 주얼 소켓', shortLabelKo: '가속 주얼', summaryKo: '공격/시전 속도·정신력 주얼 슬롯', pickRatePct: 89, bonuses: { spirit: 20, incDmg: 22 } },
  { id: 'n-key-1', x: 270, y: 22, kind: 'keystone', nameKo: '보이지 않는 길 · 치명타 극대화', shortLabelKo: '치명타 극대', summaryKo: '1.0 트리 치확 축소 대응: 치명타 배율 +45% (치확은 무기/주얼 확보)', pickRatePct: 74, bonuses: { critMulti: 45, incDmg: 30 } },

  { id: 'n-left-1', x: 112, y: 158, kind: 'notable', nameKo: '민첩한 굴절 방어선', shortLabelKo: '굴절 방어선', summaryKo: '회피 +900 · 굴절 확률 +28%', pickRatePct: 79, bonuses: { evasion: 900, deflectPct: 28 } },
  { id: 'n-left-2', x: 46, y: 98, kind: 'jewel', nameKo: '1.0 회피·이속 군집 주얼 소켓', shortLabelKo: '회피 주얼', summaryKo: '회피·이동속도 주얼 슬롯', pickRatePct: 71, bonuses: { evasion: 450, maxLife: 90 } },
  { id: 'n-left-3', x: 46, y: 218, kind: 'keystone', nameKo: '바람의 무희 (회피·굴절 특화)', shortLabelKo: '바람의 무희', summaryKo: '굴절 확률 +22% · 회피 +1,200', pickRatePct: 68, bonuses: { evasion: 1200, deflectPct: 22 } },

  { id: 'n-right-1', x: 428, y: 158, kind: 'notable', nameKo: '고대 룬 수호 결계', shortLabelKo: '룬 수호 결계', summaryKo: '최대 에너지 보호막 +380 · 룬 수호 +350', pickRatePct: 85, bonuses: { maxEs: 380, runicWard: 350 } },
  { id: 'n-right-2', x: 494, y: 98, kind: 'jewel', nameKo: '1.0 룬 수호·ES 군집 주얼 소켓', shortLabelKo: '수호 주얼', summaryKo: '에너지 보호막·정신력 주얼 슬롯', pickRatePct: 83, bonuses: { maxEs: 180, spirit: 15 } },
  { id: 'n-right-3', x: 494, y: 218, kind: 'keystone', nameKo: '카오스 면역 / 영혼 장벽', shortLabelKo: '영혼 장벽', summaryKo: '카오스 저항 +35% · 최대 ES +320', pickRatePct: 62, bonuses: { chaosRes: 35, maxEs: 320 } },

  { id: 'n-bot-1', x: 270, y: 230, kind: 'notable', nameKo: '불굴의 생명력과 원소 저항', shortLabelKo: '불굴 생명력', summaryKo: '최대 생명력 +240 · 모든 원소 저항 +16%', pickRatePct: 87, bonuses: { maxLife: 240, eleRes: 16 } },
  { id: 'n-bot-2', x: 152, y: 268, kind: 'notable', nameKo: '영혼 조율 (정신력 군집)', shortLabelKo: '영혼 조율', summaryKo: '최대 정신력 +30 · 마나 재생 강화', pickRatePct: 76, bonuses: { spirit: 30, maxLife: 110 } },
  { id: 'n-bot-3', x: 388, y: 268, kind: 'jewel', nameKo: '1.0 저항·생존 군집 주얼 소켓', shortLabelKo: '저항 주얼', summaryKo: '저항 캡·카오스 저항 보강 주얼', pickRatePct: 80, bonuses: { eleRes: 10, chaosRes: 15, maxLife: 80 } },
];

export interface MetaRankerRef {
  id: string;
  track: string;
  ascendancyKo: string;
  mainSkillKo: string;
  defenseKo: string;
  ninjaUrl: string;
  mobaUrl: string;
}

export const META_RANKER_REFS: MetaRankerRef[] = [
  {
    id: 'meta-1',
    track: '트랙 A · 안전',
    ascendancyKo: '바라쉬타의 제자 (소서리스)',
    mainSkillKo: '켈라리 · 루잔 진 교대 명령',
    defenseKo: 'ES + 신성한 의식 방어 + 룬 수호',
    ninjaUrl: 'https://poe.ninja/poe2/builds?class=Sorceress',
    mobaUrl: 'https://mobalytics.gg/poe-2/builds',
  },
  {
    id: 'meta-2',
    track: '트랙 B · 토템',
    ascendancyKo: '오라클 (드루이드)',
    mainSkillKo: '식물 · 주문 토템 (보이지 않는 길)',
    defenseKo: '생명력 + 회피·굴절 70%+',
    ninjaUrl: 'https://poe.ninja/poe2/builds',
    mobaUrl: 'https://mobalytics.gg/poe-2/builds',
  },
  {
    id: 'meta-3',
    track: '트랙 C · 고속',
    ascendancyKo: '침투자 (쉐도우 1.0 신규)',
    mainSkillKo: '단검 · 덫 반복 기폭 (이자로)',
    defenseKo: '회피 80% + 룬 수호 1,200+',
    ninjaUrl: 'https://poe.ninja/poe2/builds',
    mobaUrl: 'https://mobalytics.gg/poe-2/builds',
  },
];

export const PASSIVE_TREE_EDGES: Array<[string, string]> = [
  ['n-start', 'n-asc-1'],
  ['n-start', 'n-asc-2'],
  ['n-start', 'n-asc-3'],
  ['n-start', 'n-asc-4'],
  ['n-start', 'n-top-1'],
  ['n-start', 'n-bot-1'],
  ['n-asc-1', 'n-top-1'],
  ['n-asc-2', 'n-top-1'],
  ['n-top-1', 'n-top-2'],
  ['n-top-1', 'n-top-3'],
  ['n-top-2', 'n-key-1'],
  ['n-top-3', 'n-key-1'],
  ['n-asc-1', 'n-left-1'],
  ['n-asc-3', 'n-left-1'],
  ['n-left-1', 'n-left-2'],
  ['n-left-1', 'n-left-3'],
  ['n-asc-2', 'n-right-1'],
  ['n-asc-4', 'n-right-1'],
  ['n-right-1', 'n-right-2'],
  ['n-right-1', 'n-right-3'],
  ['n-asc-3', 'n-bot-1'],
  ['n-asc-4', 'n-bot-1'],
  ['n-bot-1', 'n-bot-2'],
  ['n-bot-1', 'n-bot-3'],
];

export const INITIAL_ALLOCATED_NODES = [
  'n-start',
  'n-asc-1',
  'n-asc-2',
  'n-asc-4',
  'n-top-1',
  'n-top-2',
  'n-top-3',
  'n-left-1',
  'n-right-1',
  'n-bot-1',
  'n-bot-2',
];

export const INITIAL_BUILD_CALC: BuildCalculatorState = {
  buildName: '1.0 바라쉬타 진 명령 스타터',
  classNameKo: '소서리스',
  ascendancyKo: '바라쉬타의 제자',
  level: 84,
  baseMinDmg: 680,
  baseMaxDmg: 1120,
  attacksPerSec: 2.35,
  increasedDmgPct: 310,
  supportMorePcts: [35, 30, 28, 25, 22],
  baseCritChancePct: 12,
  gearCritIncPct: 140,
  flatCritBonusPct: 18,
  critMultiPct: 245,
  enemyResPct: 30,
  exposurePenPct: 25,
  baseLife: 1650,
  baseEs: 2450,
  armour: 4200,
  evasion: 6800,
  deflectPct: 32,
  runicWard: 450,
  eleResPct: 76,
  maxEleResPct: 75,
  chaosResPct: 42,
  incomingPhysHit: 3500,
  incomingEleHit: 5800,
  totalSpirit: 165,
  auras: [
    { id: 'au-1', nameKo: '켈라리 명령 (불사 진)', spiritCost: 45, active: true },
    { id: 'au-2', nameKo: '루잔 화염 노출 오라', spiritCost: 45, active: true },
    { id: 'au-3', nameKo: '나비라 마나·ES 회복', spiritCost: 35, active: true },
    { id: 'au-4', nameKo: '바람의 무희 (회피·굴절)', spiritCost: 30, active: true },
    { id: 'au-5', nameKo: '원소 정화 (저항 보충)', spiritCost: 30, active: false },
  ],
  mainSkillKo: '진 명령: 켈라리 폭발 (20레벨)',
  supportGemsKo: ['원소 집중', '집중 효과', '소환수 피해', '가속 명령', '치명타 피해'],
  gearHighlights: [
    { slotKo: '주 무기', summaryKo: '소환수 스킬 +4 마법봉 · 시전 속도 22%' },
    { slotKo: '갑옷', summaryKo: 'ES 620 · 정신력 +48 · 룬 수호 각인' },
    { slotKo: '목걸이', summaryKo: '모든 주문 스킬 +3 · 정신력 +42' },
    { slotKo: '장화', summaryKo: '이동 속도 30% · 화염/냉기 저항 78%' },
  ],
};

export const INITIAL_OFFICIAL_BUILD_GUIDE: OfficialBuildGuide = {
  name: '1.0 바라쉬타 진 스타터 (한글 커스텀)',
  class: 'Sorceress',
  ascendancy: 'Disciple of Varashta',
  version: '1.0.0',
  level_intervals: [
    {
      id: 'iv-1',
      min_level: 1,
      max_level: 30,
      title: '1~2막 초반 돌파 구간',
      skills_note: '<gold>{ 핵심 스왑 } 14레벨부터 켈라리 + 루잔 진 교대 명령으로 보스 극딜. 보조 젬 중복 장착 활용!',
      weapon_note: '상점에서 <b>{ 주문 스킬 +1~2 마법봉 }</b> 최우선 체크 (정규식 퀵슬롯 사용).',
      armour_note: '이동 속도 15%+ 장화 및 1막 베이라 냉기 저항 +10% 반드시 확보.',
      ring_amulet_note: '최대 생명력 + 화염/번개 저항 반지 우선 착용.',
    },
    {
      id: 'iv-2',
      min_level: 31,
      max_level: 60,
      title: '3~4막 전직 · 비동기 거래 개방',
      skills_note: '<gold>{ 2차 전직 } 신성한 의식(ES의 60% 방어도 합산) 확보로 생존 급상승.',
      weapon_note: '3막 용암 금고 재련 작업대 해금 후 하위 에센스 3:1 압축.',
      armour_note: '<red>{ 주의 } 액트 4 진입 전 원소 저항 75% 캡 점검! 망자의 전당 문신은 비가역 선택.',
      ring_amulet_note: '액트 4 앙쥬 해금 즉시 남는 희귀 장비 상인 보관함 등록.',
    },
    {
      id: 'iv-3',
      min_level: 61,
      max_level: 90,
      title: '5~6막 오리아스 · 아틀라스 진입',
      skills_note: '<b>{ 1.0 트리 치명타 확률 축소 대응 }</b> 일반 트리 치확 대신 켈라리 치명타 약점 + 주얼 소켓 63개 군집 집중.',
      weapon_note: '분열 재련 전 게임 안에서 재료 대상과 후보를 다시 확인하세요. 약병별 후보 연결과 실제 확률은 현재 미확인입니다.',
      armour_note: '회피/ES 하이브리드 + 룬 수호(Runic Ward) 세팅으로 T15 보스 1타 방지.',
      ring_amulet_note: '정신력 +40 이상 목걸이 확보 시 4오라 풀가동 가능.',
    },
  ],
};
