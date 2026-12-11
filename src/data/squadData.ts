import type { DeathLogEntry } from '../types/cheatsheet';

export type { DeathLogEntry } from '../types/cheatsheet';

export interface LaunchChecklistItem {
  id: string;
  group: 'patch_5min' | 'prep_5day';
  titleKo: string;
  detailKo: string;
  completed: boolean;
}

export interface StarterScorecardItem {
  id: string;
  track: 'A' | 'B' | 'C';
  nameKo: string;
  classKo: string;
  riskLabel: string;
  riskTone: 'jade' | 'gold' | 'crimson';
  summaryKo: string;
  patchCheckKo: string;
}

export interface KrEnModBridge {
  kr: string;
  en: string;
  tradeStatId: string;
}

export const INITIAL_DEATH_LOGS: DeathLogEntry[] = [
  { id: 'd-1', timestamp: '14:35', zone: '진홍빛 해안 (15티어)', damageType: '카오스', mapModNote: '저주 중첩', contentId: 'map', modIds: ['ws-pen'] },
  { id: 'd-2', timestamp: '14:12', zone: '진흙 수렁 (14티어)', damageType: '지속피해(DoT)', mapModNote: '', contentId: 'map', modIds: ['ws-burn', 'ws-recov'] },
  { id: 'd-3', timestamp: '13:44', zone: '사바나 (15티어)', damageType: '번개', mapModNote: '감전 폭발', contentId: 'map', modIds: ['ws-pen'] },
  { id: 'd-4', timestamp: '13:05', zone: '오리아스 사원 구역', damageType: '물리', mapModNote: '정복자 공성 보스 내려찍기', contentId: 'campaign' },
  { id: 'd-5', timestamp: '12:20', zone: '만개한 들판 (14티어)', damageType: '카오스', mapModNote: '독성 장판', contentId: 'map', modIds: ['ws-recov'] },
];

export const INITIAL_LAUNCH_CHECKLIST: LaunchChecklistItem[] = [
  {
    id: 'p-1',
    group: 'patch_5min',
    titleKo: '치명타 보상 수치 확인 (활 · 주문 · 단검)',
    detailKo: '일반 패시브 트리 치명타 명중 확률 증가 옵션 축소에 따른 무기 기본 치확 보정 확인. 활 보정이 약하면 바라쉬타/오라클/침투자 선택.',
    completed: false,
  },
  {
    id: 'p-2',
    group: 'patch_5min',
    titleKo: '소환수 · 토템 · 보조 젬 계수 점검',
    detailKo: '바라쉬타 진 명령 쿨타임·ES 재충전, 오라클 휘감기/음산한 기둥 너프 여부 5분 Ctrl+F 확인.',
    completed: false,
  },
  {
    id: 'p-3',
    group: 'patch_5min',
    titleKo: '신규 전직 4종 1일차 출시 확정 (기사 · 무기 전문가 · 암살자 · 침투자)',
    detailKo: '1.0.0 패치 노트 확인: 듀얼리스트는 기사와 무기 전문가, 쉐도우는 암살자와 침투자가 출시와 함께 나옵니다. 노드 수치는 패치 노트에 없어 출시 후 점검.',
    completed: false,
  },
  {
    id: 'p-4',
    group: 'patch_5min',
    titleKo: '리워크 4인방 최종 계수 (머서너리 · 위치 · 차율라)',
    detailKo: '석궁 백그라운드 재장전 속도, 인퍼널리스트 3사냥개·블러드 메이지 타락한 피 발동 조건 확인.',
    completed: false,
  },
  {
    id: 'p-5',
    group: 'patch_5min',
    titleKo: '1.0 아이템 희귀도(MF) 변경 폭 확인',
    detailKo: '장비 희귀도 화폐 영향 축소 시 초반 깡딜·클리어 속도 스타터 가치 상승.',
    completed: false,
  },
  {
    id: 'prep-1',
    group: 'prep_5day',
    titleKo: '0.1 프리미엄 보관함 → 상인 보관함 무료 전환',
    detailKo: '2025년 8월 29일 이전 구매 프리미엄 탭(쿼드 제외)을 공식 홈페이지 계정 관리에서 무료 전환.',
    completed: true,
  },
  {
    id: 'prep-2',
    group: 'prep_5day',
    titleKo: '12월 11일(금) 16:00 서버 점검 및 사전 다운로드 시작',
    detailKo: '공식 FAQ 기준 전체 설치 용량은 약 160GB입니다. 사용하는 클라이언트에서 사전 패치를 받으세요.',
    completed: false,
  },
  {
    id: 'prep-3',
    group: 'prep_5day',
    titleKo: '12월 12일(토) 04:00 오픈 — 정복자 챌린지 리그 선택 & 액트 4 앙쥬 해금',
    detailKo: '스탠다드 오선택 주의! 1막 바렉 구출 + 액트 4 앙쥬 해금으로 캠페인 중 오프라인 판매 가동.',
    completed: false,
  },
];

export const STARTER_SCORECARD: StarterScorecardItem[] = [
  {
    id: 'st-varashta',
    track: 'A',
    nameKo: '바라쉬타의 제자 (진 소환)',
    classKo: '소서리스 · 안정 1순위',
    riskLabel: '저위험',
    riskTone: 'jade',
    summaryKo: '무적 진 3인방 명령 + ES 60% 방어도 합산. 0.5.5 SSF 1위·유지율 92%, 트리 치확 축소 영향 최소.',
    patchCheckKo: '진 명령 피해 계수 및 ES 재충전 조정 여부 확인',
  },
  {
    id: 'st-oracle',
    track: 'A',
    nameKo: '오라클 (식물 · 주문 토템)',
    classKo: '드루이드 · 저조작 1순위',
    riskLabel: '저위험',
    riskTone: 'jade',
    summaryKo: '휘감기·음산한 기둥 토템으로 신규 5~6막 보스 패턴 회피 최적화. 조건부 확정 치명타 보유.',
    patchCheckKo: '1.0 트리 토템 노드 확장 및 휘감기 계수 확인',
  },
  {
    id: 'st-merc',
    track: 'A',
    nameKo: '전술가 / 위치헌터 (석궁·유탄)',
    classKo: '머서너리 · 개편 수혜',
    riskLabel: '리워크 수혜',
    riskTone: 'jade',
    summaryKo: '1.0 석궁 백그라운드 자동 재장전 개편 직접 수혜. 폭발 유탄·전류 파편으로 고속 매핑.',
    patchCheckKo: '재장전 속도 체감 및 유탄 보조 젬 리밸런싱 확인',
  },
  {
    id: 'st-infiltrator',
    track: 'B',
    nameKo: '침투자 (단검 · 덫 · 룬 수호)',
    classKo: '쉐도우 · 1.0 신규 모험 픽',
    riskLabel: '신규 유망',
    riskTone: 'gold',
    summaryKo: '이자로 프로토타입 반복 기폭 + 괴사성 독 + 캐디건 대장간 룬 수호. 단검 높은 기본 치확 유리.',
    patchCheckKo: '단검 기본 치확 확정치 및 초반 장비 시세 주의',
  },
  {
    id: 'st-infernalist',
    track: 'B',
    nameKo: '인퍼널리스트 (3사냥개 리워크)',
    classKo: '위치 · 리치 백업 보험',
    riskLabel: '안전한 모험',
    riskTone: 'gold',
    summaryKo: '3마리 지옥 사냥개·악마 마도사 리워크. 기대 미달 시 같은 클래스 내 리치(ED/전염)로 즉시 전직 초기화.',
    patchCheckKo: '사냥개 자폭 계수 및 서약 생존 패널티 확인',
  },
  {
    id: 'st-bait-gemling',
    track: 'C',
    nameKo: '화염파·트위스터 젬링 / 저자본 CoC',
    classKo: '함정(Bait) 빌드 경고',
    riskLabel: '너프 · 치확 주의',
    riskTone: 'crimson',
    summaryKo: '개발진이 젬링·트위스터 하향을 직접 예고했고, 일반 트리 치확 축소로 저자본 CoC 에너지 수급 급감 우려.',
    patchCheckKo: '머서너리는 전술가/위치헌터로, CoC는 비치확 스타터 후 후반 전환',
  },
];

export const KR_EN_MOD_BRIDGE: KrEnModBridge[] = [
  { kr: '물리 피해 증가', en: '#% increased Physical Damage', tradeStatId: 'explicit.stat_1509134228' },
  { kr: '공격 속도 증가', en: '#% increased Attack Speed', tradeStatId: 'explicit.stat_210067635' },
  { kr: '치명타 명중 확률', en: '+#% to Critical Hit Chance', tradeStatId: 'explicit.stat_587431675' },
  { kr: '치명타 피해 보너스', en: '+#% to Critical Damage Bonus', tradeStatId: 'explicit.stat_3556824919' },
  { kr: '모든 투사체 스킬 레벨', en: '+# to Level of all Projectile Skills', tradeStatId: 'explicit.stat_2250533757' },
  { kr: '모든 주문 스킬 레벨', en: '+# to Level of all Spell Skills', tradeStatId: 'explicit.stat_124131830' },
  { kr: '모든 소환수 스킬 레벨', en: '+# to Level of all Minion Skills', tradeStatId: 'explicit.stat_2162097452' },
  { kr: '최대 생명력', en: '+# to maximum Life', tradeStatId: 'pseudo.pseudo_total_life' },
  { kr: '최대 에너지 보호막', en: '+# to maximum Energy Shield', tradeStatId: 'explicit.stat_3489782002' },
  { kr: '정신력 증가', en: '+# to Spirit', tradeStatId: 'explicit.stat_3981240776' },
  { kr: '이동 속도 증가', en: '#% increased Movement Speed', tradeStatId: 'explicit.stat_2250533758' },
  { kr: '원소 저항', en: '+#% to Elemental Resistances', tradeStatId: 'pseudo.pseudo_total_elemental_resistance' },
  { kr: '카오스 저항', en: '+#% to Chaos Resistance', tradeStatId: 'explicit.stat_2923486259' },
];
