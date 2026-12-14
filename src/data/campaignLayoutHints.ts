/**
 * Campaign Act 1–6 Abstract Geometric SVG Zone-Routing Landmark Hints (WP-26).
 * Uses clean vector schematic diagrams (zero game screenshots or copyrighted art)
 * to show directional heuristics and boss/quest landmarks during leveling runs.
 */

export interface CampaignLayoutHint {
  id: string;
  act: 1 | 2 | 3 | 4 | 5 | 6;
  zoneKo: string;
  zoneEn: string;
  ruleHeadlineKo: string;
  tipsKo: string[];
  /** Abstract schematic nodes on a 0..200 x 0..110 coordinate plane. */
  nodes: Array<{ x: number; y: number; label: string; kind: 'start' | 'landmark' | 'boss' | 'exit' }>;
  edges: Array<[number, number]>;
}

export const CAMPAIGN_LAYOUT_HINTS: readonly CampaignLayoutHint[] = [
  {
    id: 'act1-grelwood',
    act: 1,
    zoneKo: '그렐우드',
    zoneEn: 'The Grelwood',
    ruleHeadlineKo: '중앙 거점(나무) 기준 3갈래 — 외곽 반시계 순회',
    tipsKo: ['중앙 거점(죄악의 나무)을 먼저 찍으면 붉은 계곡/음산한 덩굴 출구가 외곽 대각선에 배치됩니다.'],
    nodes: [
      { x: 25, y: 85, label: '입구', kind: 'start' },
      { x: 100, y: 55, label: '중앙 거점', kind: 'landmark' },
      { x: 170, y: 25, label: '붉은 계곡', kind: 'exit' },
      { x: 35, y: 25, label: '음산한 덩굴', kind: 'exit' },
    ],
    edges: [[0, 1], [1, 2], [1, 3]],
  },
  {
    id: 'act1-ogham-farmlands',
    act: 1,
    zoneKo: '오검 농지',
    zoneEn: 'Ogham Farmlands',
    ruleHeadlineKo: '포장 도로 따라 우상단 직진 → 중앙 류트 확인',
    tipsKo: ['돌담길 축을 유지하면 중앙 부근 우나(Una)의 류트와 북동쪽 오검 마을 출구가 자연 연결됩니다.'],
    nodes: [
      { x: 24, y: 88, label: '입구', kind: 'start' },
      { x: 96, y: 58, label: '류트 (퀘스트)', kind: 'landmark' },
      { x: 174, y: 24, label: '오검 마을', kind: 'exit' },
    ],
    edges: [[0, 1], [1, 2]],
  },
  {
    id: 'act1-ogham-manor',
    act: 1,
    zoneKo: '오검 저택',
    zoneEn: 'Ogham Manor',
    ruleHeadlineKo: '성벽 외곽 직각 회랑 — 지하 계단은 항상 반대쪽 끝',
    tipsKo: ['1층·2층 모두 입구 반대쪽 대각선 끝에 계단이 위치합니다. 캔들마스(생명력 +20)는 1층 중앙 방.'],
    nodes: [
      { x: 24, y: 24, label: '입구', kind: 'start' },
      { x: 102, y: 52, label: '캔들마스 (+20 생명)', kind: 'boss' },
      { x: 174, y: 86, label: '지하/게오노르', kind: 'exit' },
    ],
    edges: [[0, 1], [1, 2]],
  },
  {
    id: 'act2-deshar',
    act: 2,
    zoneKo: '데샤르',
    zoneEn: 'Deshar',
    ruleHeadlineKo: '서쪽→동쪽 폐허 골목, 쓰러진 병사(패시브 +2) 필수 체크',
    tipsKo: ['중앙 광장 인근 쓰러진 병사에게서 마지막 편지를 챙긴 뒤 동쪽 애도의 길로 진입합니다.'],
    nodes: [
      { x: 24, y: 55, label: '입구', kind: 'start' },
      { x: 102, y: 34, label: '마지막 편지 (+2 패시브)', kind: 'landmark' },
      { x: 174, y: 55, label: '애도의 길', kind: 'exit' },
    ],
    edges: [[0, 1], [1, 2]],
  },
  {
    id: 'act2-dreadnought',
    act: 2,
    zoneKo: '드레드노트',
    zoneEn: 'The Dreadnought',
    ruleHeadlineKo: '좁은 선체 다리 일직선 전진 (우상단 축)',
    tipsKo: ['선체 브릿지가 좁아 이동기·냉기/번개 저항 60%+ 정비 후 돌입하면 사망 없이 통과 가능합니다.'],
    nodes: [
      { x: 24, y: 84, label: '승선 입구', kind: 'start' },
      { x: 100, y: 55, label: '선봉대 연결 다리', kind: 'landmark' },
      { x: 174, y: 24, label: '자만라 보스', kind: 'boss' },
    ],
    edges: [[0, 1], [1, 2]],
  },
  {
    id: 'act3-jungle-ruins',
    act: 3,
    zoneKo: '정글 폐허',
    zoneEn: 'Jungle Ruins',
    ruleHeadlineKo: '거점 확보 후 좌측 외곽 — 은빛 주먹(패시브 +2) & 베놈 지하실',
    tipsKo: ['거점 근처 돌길에서 외곽으로 돌면 강력한 은빛 주먹과 베놈 지하실 입구를 빠르게 찾습니다.'],
    nodes: [
      { x: 26, y: 84, label: '입구', kind: 'start' },
      { x: 86, y: 66, label: '거점', kind: 'landmark' },
      { x: 148, y: 28, label: '은빛 주먹 (+2)', kind: 'boss' },
      { x: 174, y: 84, label: '베놈 지하실', kind: 'exit' },
    ],
    edges: [[0, 1], [1, 2], [1, 3]],
  },
  {
    id: 'act3-apex-filth',
    act: 3,
    zoneKo: '오물의 정점',
    zoneEn: 'The Apex of Filth',
    ruleHeadlineKo: '소용돌이 외곽 벽타기 → 중앙 고지대 보스',
    tipsKo: ['외곽 링에서 안쪽 경사로가 보이면 즉시 올라가면 여왕의 오물(도리아니 루트)로 직결됩니다.'],
    nodes: [
      { x: 24, y: 82, label: '입구', kind: 'start' },
      { x: 158, y: 82, label: '외곽 링', kind: 'landmark' },
      { x: 100, y: 30, label: '중앙 정점 보스', kind: 'boss' },
    ],
    edges: [[0, 1], [1, 2]],
  },
  {
    id: 'act4-karui-islands',
    act: 4,
    zoneKo: '4막 카루이 군도 핵심 동선',
    zoneEn: 'Act 4 Karui Archipelago',
    ruleHeadlineKo: '킹스마치 항구 기준 해안 외곽 루프 + 앙쥬 상인 해금',
    tipsKo: ['항구에서 해안선을 따라가며 저항 보강 후 섬 보스를 공략합니다.'],
    nodes: [
      { x: 28, y: 55, label: '킹스마치 항구', kind: 'start' },
      { x: 100, y: 26, label: '앙쥬 상인·보급', kind: 'landmark' },
      { x: 172, y: 55, label: '군도 최종 보스', kind: 'boss' },
    ],
    edges: [[0, 1], [1, 2]],
  },
  {
    id: 'act5-plaza-of-patrons',
    act: 5,
    zoneKo: '5막 후원자의 광장 · 대투기장 분기',
    zoneEn: 'Plaza of Patrons & The Grand Arena',
    ruleHeadlineKo: '저수조 → 후원자의 광장 → 대투기장(전문화의 서) 확인 후 영원한 판테온 진입',
    tipsKo: [
      '저수조에서 후원자의 광장으로 진입하면 대투기장(친애하는 베로니카·전문화의 서)과 영원한 판테온으로 갈라집니다.',
      '5막 최종 구역은 구원자의 광장(Square of the Saviour)이며 6막 마을 남겨진 모든 것으로 연결됩니다.',
    ],
    nodes: [
      { x: 24, y: 80, label: '저수조 입구', kind: 'start' },
      { x: 96, y: 55, label: '후원자의 광장', kind: 'landmark' },
      { x: 160, y: 22, label: '대투기장 (보상)', kind: 'boss' },
      { x: 174, y: 82, label: '영원한 판테온', kind: 'exit' },
    ],
    edges: [[0, 1], [1, 2], [1, 3]],
  },
  {
    id: 'act6-endgame-gate',
    act: 6,
    zoneKo: '6막 최종 관문 & 아틀라스 진입',
    zoneEn: 'Act 6 Finale & Atlas Gate',
    ruleHeadlineKo: '-60% 저항 페널티 대비 → 3원소 75% 점검 후 최종전',
    tipsKo: ['최종전 직전 은신처/마을에서 룬·반지로 화/냉/번 75%, 카오스 30%+를 맞춘 뒤 진입합니다.'],
    nodes: [
      { x: 24, y: 55, label: '6막 거점', kind: 'start' },
      { x: 100, y: 55, label: '저항 75% 정비', kind: 'landmark' },
      { x: 174, y: 55, label: '최종 보스 → 아틀라스', kind: 'boss' },
    ],
    edges: [[0, 1], [1, 2]],
  },
];
