export type AtlasTreeBranchId = 'core' | 'boss' | 'breach' | 'ritual' | 'expedition' | 'delirium' | 'conquest';

export interface AtlasTreeNode {
  id: string;
  branch: AtlasTreeBranchId;
  nameKo: string;
  nameEn: string;
  cost: number;
  kind: 'notable' | 'keystone';
  requires?: string[];
  statsKo: string[];
  bonuses: Partial<{
    waystoneDropPct: number;
    itemRarityPct: number;
    itemQuantityPct: number;
    packSizePct: number;
    tabletEffectPct: number;
    bossLootPct: number;
    leagueLootPct: number;
  }>;
}

export interface AtlasTreeBranch {
  id: AtlasTreeBranchId;
  labelKo: string;
  maxPoints: number;
  descKo: string;
}

export const ATLAS_TREE_BRANCHES: AtlasTreeBranch[] = [
  { id: 'core', labelKo: '핵심 아틀라스', maxPoints: 40, descKo: '경로석 드롭, 무리 규모, 희귀도, 석판 증폭' },
  { id: 'boss', labelKo: '지도 보스', maxPoints: 10, descKo: '보스 난이도 상승 및 고유·파편 드롭 강화' },
  { id: 'breach', labelKo: '균열', maxPoints: 8, descKo: '균열 밀도, 손 개수, 파편 드롭 극대화' },
  { id: 'ritual', labelKo: '의식', maxPoints: 8, descKo: '징조·초대장 등장 확률 및 연기 비용 감소' },
  { id: 'expedition', labelKo: '탐험', maxPoints: 8, descKo: '유물 폭발 반경, 룬 몬스터, 일지 드롭' },
  { id: 'delirium', labelKo: '환영', maxPoints: 8, descKo: '증류된 감정·시뮬라크럼 파편 증폭' },
  { id: 'conquest', labelKo: '정복자 (1.0)', maxPoints: 8, descKo: '1.0 요새 정복·피의 약병·지휘관 보급 증폭' },
];

export const POE2_ATLAS_NODES: AtlasTreeNode[] = [
  // Core Atlas (40P budget)
  {
    id: 'at-core-waystone-1',
    branch: 'core',
    nameKo: '끝없는 여정',
    nameEn: 'Constant Crossroads',
    cost: 4,
    kind: 'notable',
    statsKo: ['경로석 발견 확률 25% 증가', '상위 티어 경로석 업그레이드 확률 +15%'],
    bonuses: { waystoneDropPct: 25 },
  },
  {
    id: 'at-core-rarity-1',
    branch: 'core',
    nameKo: '풍요의 조류',
    nameEn: 'Bountiful Tides',
    cost: 4,
    kind: 'notable',
    statsKo: ['지도 아이템 희귀도 20% 증가', '희귀 몬스터 수 15% 증가'],
    bonuses: { itemRarityPct: 20, packSizePct: 8 },
  },
  {
    id: 'at-core-pack-1',
    branch: 'core',
    nameKo: '과밀한 전선',
    nameEn: 'Teeming Hordes',
    cost: 4,
    kind: 'notable',
    statsKo: ['몬스터 무리 규모 12% 증가', '마법 몬스터 무리 20% 증가'],
    bonuses: { packSizePct: 12 },
  },
  {
    id: 'at-core-tablet-1',
    branch: 'core',
    nameKo: '고대 석판 공명',
    nameEn: 'Precursor Resonance',
    cost: 6,
    kind: 'notable',
    requires: ['at-core-waystone-1'],
    statsKo: ['선구자 석판 효과 25% 증가', '선구자 탑 영향 반경 확장'],
    bonuses: { tabletEffectPct: 25, itemQuantityPct: 10 },
  },
  {
    id: 'at-core-explicit-1',
    branch: 'core',
    nameKo: '극한의 경로석',
    nameEn: 'Deadly Evolution',
    cost: 6,
    kind: 'notable',
    requires: ['at-core-rarity-1'],
    statsKo: ['경로석 명시적 속성 효과 20% 증가', '아이템 수량 12% 증가, 희귀도 24% 증가'],
    bonuses: { itemQuantityPct: 12, itemRarityPct: 24 },
  },
  {
    id: 'at-core-shrine-strongbox',
    branch: 'core',
    nameKo: '금고와 성소 수집가',
    nameEn: 'Vaults & Shrines',
    cost: 4,
    kind: 'notable',
    statsKo: ['지도 내 금고·성소 추가 등장', '연구자·화폐 금고 확률 40% 증가'],
    bonuses: { itemRarityPct: 10, itemQuantityPct: 6 },
  },
  {
    id: 'at-core-essence',
    branch: 'core',
    nameKo: '결정화된 정수맥',
    nameEn: 'Crystal Resonance',
    cost: 4,
    kind: 'notable',
    statsKo: ['상급 에센스 등장 확률 35% 증가', '에센스 몬스터 추가 1마리'],
    bonuses: { leagueLootPct: 15 },
  },
  {
    id: 'at-core-keystone-unseen',
    branch: 'core',
    nameKo: '위험한 정복 (키스톤)',
    nameEn: 'Unstable Energies',
    cost: 4,
    kind: 'keystone',
    requires: ['at-core-explicit-1'],
    statsKo: ['경로석 긍정·부정 속성 효과 모두 25% 추가 증폭', '수량 +15% · 희귀도 +30%'],
    bonuses: { itemQuantityPct: 15, itemRarityPct: 30, packSizePct: 10 },
  },
  {
    id: 'at-core-sustain',
    branch: 'core',
    nameKo: '선구자의 길잡이',
    nameEn: 'Waystone Sustainment',
    cost: 4,
    kind: 'notable',
    requires: ['at-core-pack-1'],
    statsKo: ['경로석 발견 확률 30% 증가', '석판 효과 15% 증가'],
    bonuses: { waystoneDropPct: 30, tabletEffectPct: 15 },
  },
  {
    id: 'at-core-corrupted',
    branch: 'core',
    nameKo: '타락한 중심지 (키스톤)',
    nameEn: 'Corrupted Nexus',
    cost: 4,
    kind: 'keystone',
    requires: ['at-core-tablet-1'],
    statsKo: ['타락 지역 몬스터 무리 규모 +16% · 아이템 수량 +14%', '경로석 난이도 상승 및 특수 타락 보상'],
    bonuses: { packSizePct: 16, itemQuantityPct: 14, leagueLootPct: 12 },
  },

  // Boss Tree (10P)
  {
    id: 'at-boss-diff-1',
    branch: 'boss',
    nameKo: '강화된 지도 보스 I',
    nameEn: 'Radiant Waystones',
    cost: 2,
    kind: 'notable',
    statsKo: ['지도 보스 난이도 +1', '보스 고유·화폐 드롭 30% 증가'],
    bonuses: { bossLootPct: 30, waystoneDropPct: 15 },
  },
  {
    id: 'at-boss-diff-2',
    branch: 'boss',
    nameKo: '강화된 지도 보스 II',
    nameEn: 'Pinnacle Pressure',
    cost: 2,
    kind: 'notable',
    requires: ['at-boss-diff-1'],
    statsKo: ['지도 보스 난이도 +1', '보스 경로석 드롭 +1개 보장'],
    bonuses: { bossLootPct: 35, waystoneDropPct: 20 },
  },
  {
    id: 'at-boss-tablet',
    branch: 'boss',
    nameKo: '감독관의 유산',
    nameEn: 'Overseer Legacy',
    cost: 3,
    kind: 'notable',
    requires: ['at-boss-diff-1'],
    statsKo: ['지도 보스가 선구자 석판 추가 드롭', '보스 처치 시 아이템 희귀도 35% 증가'],
    bonuses: { bossLootPct: 40, itemRarityPct: 18 },
  },
  {
    id: 'at-boss-pinnacle',
    branch: 'boss',
    nameKo: '성채의 부름 (키스톤)',
    nameEn: 'Citadel Seeker',
    cost: 3,
    kind: 'keystone',
    requires: ['at-boss-diff-2'],
    statsKo: ['성채 보스 파편 드롭량 40% 증가', '보스 체력 30% 증폭'],
    bonuses: { bossLootPct: 50, itemQuantityPct: 10 },
  },
  {
    id: 'at-boss-arbiter',
    branch: 'boss',
    nameKo: '심판관의 제단 (키스톤)',
    nameEn: "Arbiter's Tribute",
    cost: 3,
    kind: 'keystone',
    requires: ['at-boss-tablet'],
    statsKo: ['최상위 보스 고유 아이템 드롭 확률 +45%', '보스 피해 20% 증폭 · 석판 효과 +10%'],
    bonuses: { bossLootPct: 45, tabletEffectPct: 10 },
  },

  // Breach (8P)
  {
    id: 'at-breach-density',
    branch: 'breach',
    nameKo: '균열의 파도',
    nameEn: 'Rising Pyre',
    cost: 2,
    kind: 'notable',
    statsKo: ['균열 몬스터 밀도 25% 증가', '균열 지속시간 +20%'],
    bonuses: { packSizePct: 10, leagueLootPct: 25 },
  },
  {
    id: 'at-breach-hands',
    branch: 'breach',
    nameKo: '억수 같은 손아귀',
    nameEn: 'Grasping Hands',
    cost: 2,
    kind: 'notable',
    requires: ['at-breach-density'],
    statsKo: ['균열 내 매달린 손 추가 등장', '균열 파편 드롭 30% 증가'],
    bonuses: { leagueLootPct: 30 },
  },
  {
    id: 'at-breach-multi',
    branch: 'breach',
    nameKo: '다중 균열',
    nameEn: 'Crumbling Walls',
    cost: 2,
    kind: 'notable',
    requires: ['at-breach-density'],
    statsKo: ['일정 확률로 1개 이상 추가 균열 생성'],
    bonuses: { packSizePct: 8, leagueLootPct: 35 },
  },
  {
    id: 'at-breach-xesht',
    branch: 'breach',
    nameKo: '제슈트의 부름',
    nameEn: 'Interdimensional Assault',
    cost: 2,
    kind: 'keystone',
    requires: ['at-breach-hands'],
    statsKo: ['균열석 조각 획득량 40% 증가', '균열 보스 처치 보상 증폭'],
    bonuses: { leagueLootPct: 40, bossLootPct: 15 },
  },

  // Ritual (8P)
  {
    id: 'at-ritual-omen',
    branch: 'ritual',
    nameKo: '징조의 제단',
    nameEn: 'Ominous Portents',
    cost: 2,
    kind: 'notable',
    statsKo: ['의식 보상 창에 징조 등장 확률 50% 증가'],
    bonuses: { leagueLootPct: 35 },
  },
  {
    id: 'at-ritual-defer',
    branch: 'ritual',
    nameKo: '유예의 서약',
    nameEn: 'Promised Devotion',
    cost: 2,
    kind: 'notable',
    requires: ['at-ritual-omen'],
    statsKo: ['보상 연기 비용 30% 감소', '연기된 아이템 더 빠르게 재등장'],
    bonuses: { leagueLootPct: 25 },
  },
  {
    id: 'at-ritual-reroll',
    branch: 'ritual',
    nameKo: '풍부한 공물',
    nameEn: 'Tempting Offers',
    cost: 2,
    kind: 'notable',
    requires: ['at-ritual-omen'],
    statsKo: ['의식 보상 리롤 횟수 +1', '리롤 비용 25% 감소'],
    bonuses: { leagueLootPct: 30 },
  },
  {
    id: 'at-ritual-king',
    branch: 'ritual',
    nameKo: '왕과의 알현 추적',
    nameEn: 'From the Mists',
    cost: 2,
    kind: 'keystone',
    requires: ['at-ritual-reroll'],
    statsKo: ['왕과의 알현 초대장 등장 확률 45% 증가'],
    bonuses: { leagueLootPct: 45, bossLootPct: 20 },
  },

  // Expedition (8P)
  {
    id: 'at-exp-radius',
    branch: 'expedition',
    nameKo: '광역 폭파',
    nameEn: 'Extreme Archaeology',
    cost: 2,
    kind: 'notable',
    statsKo: ['폭발 반경 35% 증가', '룬 몬스터 표식 +20%'],
    bonuses: { leagueLootPct: 30, packSizePct: 6 },
  },
  {
    id: 'at-exp-logbook',
    branch: 'expedition',
    nameKo: '탐험 일지 발굴',
    nameEn: 'Buried Knowledge',
    cost: 2,
    kind: 'notable',
    requires: ['at-exp-radius'],
    statsKo: ['탐험 일지 드롭 확률 50% 증가'],
    bonuses: { leagueLootPct: 35 },
  },
  {
    id: 'at-exp-artifacts',
    branch: 'expedition',
    nameKo: '유물 대량 회수',
    nameEn: 'Ancient Supplies',
    cost: 2,
    kind: 'notable',
    requires: ['at-exp-radius'],
    statsKo: ['유물 및 화폐 교환량 30% 증가'],
    bonuses: { leagueLootPct: 30 },
  },
  {
    id: 'at-exp-olroth',
    branch: 'expedition',
    nameKo: '올로스의 흔적',
    nameEn: 'Unearthed Relics',
    cost: 2,
    kind: 'keystone',
    requires: ['at-exp-logbook'],
    statsKo: ['유적 잔재 효과 25% 증폭 · 희귀도 +20%'],
    bonuses: { leagueLootPct: 40, itemRarityPct: 20 },
  },

  // Delirium (8P)
  {
    id: 'at-deli-emotions',
    branch: 'delirium',
    nameKo: '농축된 감정',
    nameEn: 'Would You Like to See My Face',
    cost: 2,
    kind: 'notable',
    statsKo: ['증류된 감정 드롭 확률 35% 증가', '상위 등급 감정 업그레이드'],
    bonuses: { leagueLootPct: 35 },
  },
  {
    id: 'at-deli-splinters',
    branch: 'delirium',
    nameKo: '거울 파편 수확',
    nameEn: 'Mirror of Mirrors',
    cost: 2,
    kind: 'notable',
    requires: ['at-deli-emotions'],
    statsKo: ['시뮬라크럼 파편 드롭량 40% 증가'],
    bonuses: { leagueLootPct: 40 },
  },
  {
    id: 'at-deli-density',
    branch: 'delirium',
    nameKo: '끝없는 안개',
    nameEn: 'Endless Fog',
    cost: 2,
    kind: 'notable',
    requires: ['at-deli-emotions'],
    statsKo: ['환영 안개 소멸 속도 30% 감소 · 무리 규모 +10%'],
    bonuses: { packSizePct: 10, leagueLootPct: 25 },
  },
  {
    id: 'at-deli-boss',
    branch: 'delirium',
    nameKo: '코시스 · 옴니포비아',
    nameEn: 'Get Out of My Head',
    cost: 2,
    kind: 'keystone',
    requires: ['at-deli-splinters'],
    statsKo: ['환영 고유 보스 등장 확률 60% 증가'],
    bonuses: { bossLootPct: 25, leagueLootPct: 40 },
  },

  // Conquerors of Wraeclast 1.0 (8P)
  {
    id: 'at-conq-vials',
    branch: 'conquest',
    nameKo: '피의 약병 수급',
    nameEn: 'Sanguine Supply',
    cost: 2,
    kind: 'notable',
    statsKo: ['정복자 전초기지에서 피의 약병 드롭 확률 40% 증가'],
    bonuses: { leagueLootPct: 35 },
  },
  {
    id: 'at-conq-ingots',
    branch: 'conquest',
    nameKo: '각인 광맥 확보',
    nameEn: 'Crimson Veins',
    cost: 2,
    kind: 'notable',
    requires: ['at-conq-vials'],
    statsKo: ['진홍빛 철·가죽·황금 드롭량 35% 증가'],
    bonuses: { leagueLootPct: 35 },
  },
  {
    id: 'at-conq-gold',
    branch: 'conquest',
    nameKo: '요새 국고 증대',
    nameEn: 'Fortress Treasury',
    cost: 2,
    kind: 'notable',
    requires: ['at-conq-vials'],
    statsKo: ['지도 내 골드 드롭 30% 증가 · 파견 유지비 압박 완화'],
    bonuses: { itemQuantityPct: 10, leagueLootPct: 25 },
  },
  {
    id: 'at-conq-commander',
    branch: 'conquest',
    nameKo: '정복자의 깃발 (키스톤)',
    nameEn: "Conqueror's Banner",
    cost: 2,
    kind: 'keystone',
    requires: ['at-conq-ingots'],
    statsKo: ['정복자 정예 부대 추가 등장 · 희귀도 +25% · 리그 보상 +45%'],
    bonuses: { itemRarityPct: 25, leagueLootPct: 45 },
  },
];

export interface AtlasSummary {
  totalPoints: number;
  byBranch: Record<AtlasTreeBranchId, number>;
  waystoneDropPct: number;
  itemRarityPct: number;
  itemQuantityPct: number;
  packSizePct: number;
  tabletEffectPct: number;
  bossLootPct: number;
  leagueLootPct: number;
}

export function summarizeAtlasBonuses(selectedIds: readonly string[]): AtlasSummary {
  const byBranch: Record<AtlasTreeBranchId, number> = {
    core: 0,
    boss: 0,
    breach: 0,
    ritual: 0,
    expedition: 0,
    delirium: 0,
    conquest: 0,
  };
  let totalPoints = 0;
  let waystoneDropPct = 0;
  let itemRarityPct = 0;
  let itemQuantityPct = 0;
  let packSizePct = 0;
  let tabletEffectPct = 0;
  let bossLootPct = 0;
  let leagueLootPct = 0;

  const set = new Set(selectedIds);
  for (const node of POE2_ATLAS_NODES) {
    if (!set.has(node.id)) continue;
    totalPoints += node.cost;
    byBranch[node.branch] += node.cost;
    waystoneDropPct += node.bonuses.waystoneDropPct ?? 0;
    itemRarityPct += node.bonuses.itemRarityPct ?? 0;
    itemQuantityPct += node.bonuses.itemQuantityPct ?? 0;
    packSizePct += node.bonuses.packSizePct ?? 0;
    tabletEffectPct += node.bonuses.tabletEffectPct ?? 0;
    bossLootPct += node.bonuses.bossLootPct ?? 0;
    leagueLootPct += node.bonuses.leagueLootPct ?? 0;
  }

  return {
    totalPoints,
    byBranch,
    waystoneDropPct,
    itemRarityPct,
    itemQuantityPct,
    packSizePct,
    tabletEffectPct,
    bossLootPct,
    leagueLootPct,
  };
}

export interface AtlasToggleResult {
  next: string[];
  changed: boolean;
  action: 'added' | 'removed' | 'rejected';
  addedIds: string[];
  removedIds: string[];
  errorKo?: string;
}

export function tryToggleAtlasNodeWithDeps(selectedIds: readonly string[], nodeId: string): AtlasToggleResult {
  const nodeMap = new Map(POE2_ATLAS_NODES.map((n) => [n.id, n]));
  const target = nodeMap.get(nodeId);
  if (!target) {
    return {
      next: [...selectedIds],
      changed: false,
      action: 'rejected',
      addedIds: [],
      removedIds: [],
      errorKo: `알 수 없는 아틀라스 노드입니다: ${nodeId}`,
    };
  }
  const next = new Set(selectedIds);

  if (next.has(nodeId)) {
    const removedIds: string[] = [nodeId];
    next.delete(nodeId);
    // Prune any nodes whose requirements are no longer satisfied
    let changed = true;
    while (changed) {
      changed = false;
      // Copy first. Deleting from `next` while iterating it skips later nodes.
      // oxlint-disable-next-line no-useless-spread
      for (const id of [...next]) {
        const n = nodeMap.get(id);
        if (n?.requires?.some((req) => !next.has(req))) {
          next.delete(id);
          removedIds.push(id);
          changed = true;
        }
      }
    }
    return {
      next: [...next],
      changed: true,
      action: 'removed',
      addedIds: [],
      removedIds,
    };
  }

  // Add node + its prerequisite chain if branch budget allows
  const toAdd: AtlasTreeNode[] = [];
  const collect = (id: string) => {
    if (next.has(id) || toAdd.some((x) => x.id === id)) return;
    const n = nodeMap.get(id);
    if (!n) return;
    for (const req of n.requires ?? []) collect(req);
    toAdd.push(n);
  };
  collect(nodeId);

  const currentSummary = summarizeAtlasBonuses(selectedIds);
  const addedByBranch = new Map<AtlasTreeBranchId, number>();
  for (const n of toAdd) {
    addedByBranch.set(n.branch, (addedByBranch.get(n.branch) ?? 0) + n.cost);
  }
  for (const [branchId, addedCost] of addedByBranch.entries()) {
    const branchDef = ATLAS_TREE_BRANCHES.find((b) => b.id === branchId);
    const currentUsed = currentSummary.byBranch[branchId];
    if (branchDef && currentUsed + addedCost > branchDef.maxPoints) {
      const prereqNote = toAdd.length > 1 ? ` (선행 노드 포함 ${addedCost}P 필요)` : ` (${addedCost}P 필요)`;
      return {
        next: [...selectedIds],
        changed: false,
        action: 'rejected',
        addedIds: [],
        removedIds: [],
        errorKo: `${branchDef.labelKo} 포인트 한도(${branchDef.maxPoints}P)를 초과합니다: 현재 ${currentUsed}P 사용 중${prereqNote}`,
      };
    }
  }

  for (const n of toAdd) next.add(n.id);
  return {
    next: [...next],
    changed: true,
    action: 'added',
    addedIds: toAdd.map((n) => n.id),
    removedIds: [],
  };
}

export function toggleAtlasNodeWithDeps(selectedIds: readonly string[], nodeId: string): string[] {
  return tryToggleAtlasNodeWithDeps(selectedIds, nodeId).next;
}
