/**
 * 5-tier PoE 2 1.0 strictness presets (`soft`, `regular`, `semi-strict`, `strict`, `uber-strict`)
 * with rich Currency, Unique, Waystone, Tablet, Relic, Omen, Essence, Salvage, and Crafting Base rules,
 * plus a deterministic 200-item test corpus for preview and regression matrix checks.
 */
import type {
  FilterDocumentAst,
  FilterEvaluationItem,
  FilterRuleNode,
  FilterStrictnessId,
  FilterStyle,
} from './filterAst';

export const FILTER_STRICTNESS_META: Record<
  FilterStrictnessId,
  { labelKo: string; summaryKo: string }
> = {
  soft: { labelKo: '입문 (Soft)', summaryKo: '캠페인·첫 캐릭터용. 화폐·장비 대부분 표시, 저급 흰템만 정리.' },
  regular: { labelKo: '일반 (Regular)', summaryKo: '초반 맵핑용. 저레벨 일반·마법 숨김, 분해·제작 베이스 모두 유지.' },
  'semi-strict': { labelKo: '준엄격 (Semi-Strict)', summaryKo: 'T10+ 맵핑 표준. 저가 화폐·하위 경로석·일반 장비 정리.' },
  strict: { labelKo: '엄격 (Strict)', summaryKo: 'T15 고속 파밍용. 고가 화폐·T13+ 경로석·iLv81+ 핵심 베이스 집중.' },
  'uber-strict': { labelKo: '초엄격 (Uber-Strict)', summaryKo: '초고속 주스 파밍용. 신성급/고가 화폐·T15 경로석·분열·최상급 고유만 표시.' },
};

const STRICTNESS_LEVEL: Record<FilterStrictnessId, number> = {
  soft: 0,
  regular: 1,
  'semi-strict': 2,
  strict: 3,
  'uber-strict': 4,
};

const STYLES: Record<string, FilterStyle> = {
  jackpot: {
    textColor: [255, 0, 0, 255],
    borderColor: [255, 0, 0, 255],
    backgroundColor: [255, 255, 255, 255],
    fontSize: 45,
    alertSound: { id: 6, volume: 300 },
    minimapIcon: { size: 0, color: 'Red', shape: 'Star' },
    playEffect: { color: 'Red' },
  },
  tierA: {
    textColor: [255, 255, 255, 255],
    borderColor: [255, 210, 90, 255],
    backgroundColor: [210, 110, 20, 240],
    fontSize: 44,
    alertSound: { id: 1, volume: 260 },
    minimapIcon: { size: 0, color: 'Yellow', shape: 'Diamond' },
    playEffect: { color: 'Yellow' },
  },
  tierB: {
    textColor: [255, 228, 155, 255],
    borderColor: [215, 165, 70, 255],
    backgroundColor: [42, 32, 18, 235],
    fontSize: 40,
    alertSound: { id: 2, volume: 200 },
    minimapIcon: { size: 1, color: 'Brown', shape: 'Circle' },
    playEffect: { color: 'Brown', temp: true },
  },
  tierC: {
    textColor: [210, 195, 160, 255],
    borderColor: [110, 100, 80, 220],
    backgroundColor: [22, 20, 18, 210],
    fontSize: 34,
  },
  uniqueHigh: {
    textColor: [175, 96, 37, 255],
    borderColor: [175, 96, 37, 255],
    backgroundColor: [255, 255, 255, 255],
    fontSize: 45,
    alertSound: { id: 3, volume: 300 },
    minimapIcon: { size: 0, color: 'Orange', shape: 'Star' },
    playEffect: { color: 'Orange' },
  },
  uniqueStd: {
    textColor: [255, 165, 85, 255],
    borderColor: [195, 105, 40, 255],
    backgroundColor: [45, 22, 10, 240],
    fontSize: 40,
    alertSound: { id: 3, volume: 220 },
    minimapIcon: { size: 1, color: 'Brown', shape: 'Star' },
    playEffect: { color: 'Brown', temp: true },
  },
  waystoneTop: {
    textColor: [255, 255, 255, 255],
    borderColor: [255, 80, 80, 255],
    backgroundColor: [120, 22, 22, 240],
    fontSize: 43,
    alertSound: { id: 5, volume: 240 },
    minimapIcon: { size: 0, color: 'Red', shape: 'Square' },
    playEffect: { color: 'Red' },
  },
  waystoneMid: {
    textColor: [240, 240, 240, 255],
    borderColor: [235, 195, 70, 255],
    backgroundColor: [45, 40, 25, 230],
    fontSize: 38,
    minimapIcon: { size: 1, color: 'Yellow', shape: 'Square' },
  },
  leagueDrop: {
    textColor: [255, 255, 255, 255],
    borderColor: [180, 95, 255, 255],
    backgroundColor: [55, 22, 90, 240],
    fontSize: 41,
    alertSound: { id: 4, volume: 220 },
    minimapIcon: { size: 1, color: 'Purple', shape: 'Hexagon' },
    playEffect: { color: 'Purple' },
  },
  craftBase: {
    textColor: [235, 255, 255, 255],
    borderColor: [70, 220, 220, 255],
    backgroundColor: [18, 48, 56, 235],
    fontSize: 40,
    minimapIcon: { size: 1, color: 'Cyan', shape: 'Circle' },
    playEffect: { color: 'Cyan', temp: true },
  },
  salvage: {
    textColor: [220, 235, 255, 255],
    borderColor: [110, 165, 235, 255],
    backgroundColor: [20, 30, 48, 220],
    fontSize: 35,
  },
  rareShow: {
    textColor: [255, 240, 120, 255],
    borderColor: [180, 160, 60, 220],
    backgroundColor: [28, 24, 14, 220],
    fontSize: 36,
  },
  coreBuild: {
    textColor: [255, 245, 190, 255],
    borderColor: [65, 230, 150, 255],
    backgroundColor: [15, 55, 38, 245],
    fontSize: 44,
    alertSound: { id: 6, volume: 240 },
    minimapIcon: { size: 0, color: 'Green', shape: 'Star' },
    playEffect: { color: 'Green' },
  },
};

export const CURRENCY_TIER_S = [
  'Mirror of Kalandra',
  'Divine Orb',
  "Hinekora's Lock",
  "Perfect Jeweller's Orb",
  'Fracturing Orb',
];

export const CURRENCY_TIER_A = [
  'Exalted Orb',
  'Chaos Orb',
  'Orb of Annulment',
  'Orb of Chance',
  "Greater Jeweller's Orb",
  "Gemcutter's Prism",
  "Glassblower's Bauble",
];

export const CURRENCY_TIER_B = [
  'Regal Orb',
  'Vaal Orb',
  'Orb of Alchemy',
  "Artificer's Orb",
  "Lesser Jeweller's Orb",
  "Armourer's Scrap",
  "Blacksmith's Whetstone",
  "Arcanist's Etcher",
  'Exalted Shard',
  'Chance Shard',
];

export const CURRENCY_TIER_C = [
  'Orb of Augmentation',
  'Orb of Transmutation',
  'Regal Shard',
  'Transmutation Shard',
  'Scroll of Wisdom',
];

export const UNIQUE_HIGH_BASES = [
  'Heavy Belt',
  'Stellar Amulet',
  'Sapphire Ring',
  'Diamond Ring',
  'Silk Robe',
  'Utility Belt',
  'Solar Amulet',
];

export const TOP_CRAFT_BASES_10 = [
  'Fanatic Bow',
  'Gemini Bow',
  'Extravagant Crossbow',
  'Aegis Quarterstaff',
  'Dueling Wand',
  'Molten Shortsword',
  'Crescent Dagger',
  'Grand Spear',
  'Austere Garb',
  'Corsair Coat',
  'Ancestral Tiara',
  'Adherent Cuffs',
  'Blacksteel Sabatons',
  'Tasalian Focus',
  'Breach Ring',
  'Amethyst Ring',
  'Prismatic Ring',
  'Gold Amulet',
];

export function createPoe2FilterPreset(
  strictness: FilterStrictnessId,
  coreBaseTypes: readonly string[] = [],
): FilterDocumentAst {
  const lvl = STRICTNESS_LEVEL[strictness];
  const uniqueCore = [...new Set(coreBaseTypes.map((b) => b.trim()).filter(Boolean))];
  const rules: FilterRuleNode[] = [];
  let p = 0;
  const push = (rule: Omit<FilterRuleNode, 'priority'>) => {
    p += 10;
    rules.push({ ...rule, priority: p });
  };

  // 1. Build Core Protection
  push({
    id: 'build-core-bases',
    section: '빌드 핵심 보호',
    labelKo: '빌드 핵심 베이스 최우선 보호',
    enabled: uniqueCore.length > 0,
    action: 'Show',
    protected: true,
    tierTag: 'build',
    conditions: { baseTypes: { exact: true, values: uniqueCore } },
    style: STYLES.coreBuild,
  });

  // 2. S/A/B/C Currency Tiers
  push({
    id: 'currency-tier-s',
    section: '화폐 티어',
    labelKo: 'S티어 최상급 화폐 (미러·디바인·완벽 쥬얼러·분열)',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'S',
    conditions: { classes: { exact: true, values: ['Stackable Currency', 'Currency'] }, baseTypes: { exact: true, values: CURRENCY_TIER_S } },
    style: STYLES.jackpot,
  });
  push({
    id: 'currency-tier-a',
    section: '화폐 티어',
    labelKo: 'A티어 핵심 화폐 (엑잘·카오스·소멸·상급 쥬얼러)',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'A',
    conditions: { classes: { exact: true, values: ['Stackable Currency', 'Currency'] }, baseTypes: { exact: true, values: CURRENCY_TIER_A } },
    style: STYLES.tierA,
  });
  push({
    id: 'currency-tier-b',
    section: '화폐 티어',
    labelKo: 'B티어 일반 제작 화폐 (제왕·바알·연금·장인)',
    enabled: true,
    action: lvl >= 4 ? 'Hide' : 'Show',
    tierTag: 'B',
    conditions: { classes: { exact: true, values: ['Stackable Currency', 'Currency'] }, baseTypes: { exact: true, values: CURRENCY_TIER_B } },
    style: STYLES.tierB,
  });
  push({
    id: 'currency-tier-c-stack',
    section: '화폐 티어',
    labelKo: 'C티어 소모 화폐 묶음 (스택 5+)',
    enabled: lvl <= 2,
    action: 'Show',
    tierTag: 'C',
    conditions: {
      classes: { exact: true, values: ['Stackable Currency', 'Currency'] },
      baseTypes: { exact: true, values: CURRENCY_TIER_C },
      stackSize: [{ op: '>=', value: 5 }],
    },
    style: STYLES.tierC,
  });
  push({
    id: 'currency-tier-c',
    section: '화폐 티어',
    labelKo: 'C티어 저가 화폐 (확장·변화·지혜)',
    enabled: true,
    action: lvl >= 2 ? 'Hide' : 'Show',
    tierTag: 'C',
    conditions: { classes: { exact: true, values: ['Stackable Currency', 'Currency'] }, baseTypes: { exact: true, values: CURRENCY_TIER_C } },
    style: STYLES.tierC,
  });

  // 3. League Mechanics: Omens, Essences, Distilled Emotions, Runes, Soul Cores, Catalysts, Splinters
  push({
    id: 'league-omens',
    section: '리그 특수 재화',
    labelKo: '의식 징조 (Omen) 전종 강조',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'A',
    conditions: { classes: { exact: true, values: ['Omen', 'Omens'] } },
    style: STYLES.leagueDrop,
  });
  push({
    id: 'league-greater-essences',
    section: '리그 특수 재화',
    labelKo: '상급·완벽 에센스 강조',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'A',
    conditions: { baseTypes: { exact: false, values: ['Greater Essence', 'Perfect Essence'] } },
    style: STYLES.tierA,
  });
  push({
    id: 'league-essences',
    section: '리그 특수 재화',
    labelKo: '일반 에센스',
    enabled: true,
    action: lvl >= 4 ? 'Hide' : 'Show',
    tierTag: 'B',
    conditions: { baseTypes: { exact: false, values: ['Essence of'] } },
    style: STYLES.tierB,
  });
  push({
    id: 'league-distilled',
    section: '리그 특수 재화',
    labelKo: '액체 감정 (성유·환영 도포 재료)',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'A',
    conditions: { baseTypes: { exact: false, values: ['Distilled'] } },
    style: STYLES.leagueDrop,
  });
  push({
    id: 'league-soul-cores',
    section: '리그 특수 재화',
    labelKo: '영혼 핵 · 합금 · 고급 소켓 재료',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'A',
    conditions: { classes: { exact: true, values: ['Socketable'] }, baseTypes: { exact: false, values: ['Soul Core', 'Alloy'] } },
    style: STYLES.tierA,
  });
  push({
    id: 'league-runes',
    section: '리그 특수 재화',
    labelKo: '일반 룬',
    enabled: true,
    action: lvl >= 3 ? 'Hide' : 'Show',
    tierTag: 'C',
    conditions: { classes: { exact: true, values: ['Socketable'] }, baseTypes: { exact: false, values: ['Rune'] } },
    style: STYLES.tierC,
  });
  push({
    id: 'league-catalysts',
    section: '리그 특수 재화',
    labelKo: '균열 기폭제 · 파편',
    enabled: true,
    action: 'Show',
    tierTag: 'B',
    conditions: { baseTypes: { exact: false, values: ['Catalyst', 'Splinter', 'Breachstone'] } },
    style: STYLES.leagueDrop,
  });
  push({
    id: 'league-catchall-currency',
    section: '리그 특수 재화',
    labelKo: '신규·미분류 화폐 안전 보호',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'B',
    conditions: { classes: { exact: true, values: ['Stackable Currency', 'Currency'] } },
    style: STYLES.tierB,
  });

  // 4. Waystones, Tablets, Sekhema Relics & Trial Keys
  push({
    id: 'waystone-t15',
    section: '경로석 · 석판 · 시련',
    labelKo: '최상급 경로석 (T15+)',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'S',
    conditions: { classes: { exact: true, values: ['Waystones'] }, waystoneTier: [{ op: '>=', value: 15 }] },
    style: STYLES.waystoneTop,
  });
  push({
    id: 'waystone-t11',
    section: '경로석 · 석판 · 시련',
    labelKo: '고티어 경로석 (T11~14)',
    enabled: true,
    action: lvl >= 4 ? 'Hide' : 'Show',
    tierTag: 'A',
    conditions: { classes: { exact: true, values: ['Waystones'] }, waystoneTier: [{ op: '>=', value: 11 }] },
    style: STYLES.waystoneMid,
  });
  push({
    id: 'waystone-t6',
    section: '경로석 · 석판 · 시련',
    labelKo: '중티어 경로석 (T6~10)',
    enabled: true,
    action: lvl >= 3 ? 'Hide' : 'Show',
    tierTag: 'B',
    conditions: { classes: { exact: true, values: ['Waystones'] }, waystoneTier: [{ op: '>=', value: 6 }] },
    style: STYLES.tierC,
  });
  push({
    id: 'waystone-low',
    section: '경로석 · 석판 · 시련',
    labelKo: '저티어 경로석 (T1~5)',
    enabled: true,
    action: lvl >= 2 ? 'Hide' : 'Show',
    tierTag: 'C',
    conditions: { classes: { exact: true, values: ['Waystones'] } },
    style: STYLES.tierC,
  });
  push({
    id: 'atlas-tablets',
    section: '경로석 · 석판 · 시련',
    labelKo: '아틀라스 석판 전종',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'A',
    conditions: { classes: { exact: true, values: ['Tablet', 'Tablets'] } },
    style: STYLES.leagueDrop,
  });
  push({
    id: 'sekhema-relics',
    section: '경로석 · 석판 · 시련',
    labelKo: '세케마 유물 · 바리야 · 새겨진 결전 · 일지',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'A',
    conditions: { classes: { exact: true, values: ['Relics', 'Relic', 'Trial Coins', 'Inscribed Ultimatum', 'Expedition Logbooks', 'Pinnacle Keys'] } },
    style: STYLES.leagueDrop,
  });

  // 5. Uniques
  push({
    id: 'unique-high-value',
    section: '고유 아이템',
    labelKo: '고가 고유 베이스 (벨트·목걸이·반지 등)',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'S',
    conditions: { rarity: { op: '==', values: ['Unique'] }, baseTypes: { exact: true, values: UNIQUE_HIGH_BASES } },
    style: STYLES.uniqueHigh,
  });
  push({
    id: 'unique-default',
    section: '고유 아이템',
    labelKo: '기타 고유 아이템 전체 표시',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'B',
    conditions: { rarity: { op: '==', values: ['Unique'] } },
    style: STYLES.uniqueStd,
  });

  // 6. Gems & Jewels
  push({
    id: 'gems-high',
    section: '젬 · 주얼',
    labelKo: '고레벨 스킬·정신력·보조 젬 (iLv 19+)',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'A',
    conditions: { classes: { exact: true, values: ['Skill Gems', 'Support Gems', 'Uncut Skill Gems', 'Uncut Spirit Gems', 'Uncut Support Gems'] }, itemLevel: [{ op: '>=', value: 19 }] },
    style: STYLES.tierA,
  });
  push({
    id: 'gems-low',
    section: '젬 · 주얼',
    labelKo: '일반 미가공 젬',
    enabled: true,
    action: lvl >= 3 ? 'Hide' : 'Show',
    tierTag: 'C',
    conditions: { classes: { exact: true, values: ['Skill Gems', 'Support Gems', 'Uncut Skill Gems', 'Uncut Spirit Gems', 'Uncut Support Gems'] } },
    style: STYLES.tierC,
  });
  push({
    id: 'jewels-all',
    section: '젬 · 주얼',
    labelKo: '주얼 전종 (희귀·마법)',
    enabled: true,
    action: 'Show',
    tierTag: 'B',
    conditions: { classes: { exact: true, values: ['Jewels'] } },
    style: STYLES.craftBase,
  });

  // 7. Fractured & High-iLv Crafting Bases
  push({
    id: 'craft-fractured',
    section: '제작 베이스 · 분해',
    labelKo: '분열된 아이템 최우선 표시',
    enabled: true,
    action: 'Show',
    protected: true,
    tierTag: 'A',
    conditions: { fracturedItem: true },
    style: STYLES.craftBase,
  });
  push({
    id: 'craft-ilvl82-top',
    section: '제작 베이스 · 분해',
    labelKo: '최상급 iLv 82+ 제작 베이스',
    enabled: true,
    action: 'Show',
    tierTag: 'A',
    conditions: { baseTypes: { exact: true, values: TOP_CRAFT_BASES_10 }, itemLevel: [{ op: '>=', value: 82 }] },
    style: STYLES.craftBase,
  });
  const coreLowerSet = new Set(uniqueCore.map((b) => b.toLowerCase()));
  const rareTopBases = lvl >= 4
    ? TOP_CRAFT_BASES_10.filter((base) => !coreLowerSet.has(base.toLowerCase()))
    : TOP_CRAFT_BASES_10;
  push({
    id: 'craft-ilvl81-rare',
    section: '제작 베이스 · 분해',
    labelKo: 'iLv 81+ 희귀 핵심 베이스',
    enabled: rareTopBases.length > 0,
    action: lvl >= 4 ? 'Hide' : 'Show',
    tierTag: 'B',
    conditions: { baseTypes: { exact: true, values: rareTopBases }, rarity: { op: '==', values: ['Rare'] }, itemLevel: [{ op: '>=', value: 81 }] },
    style: STYLES.rareShow,
  });
  push({
    id: 'salvage-sockets',
    section: '제작 베이스 · 분해',
    labelKo: '홈 있는 장비 (장인 오브 분해용)',
    enabled: true,
    action: lvl >= 3 ? 'Hide' : 'Show',
    tierTag: 'B',
    conditions: { sockets: [{ op: '>=', value: 1 }], rarity: { op: '<=', values: ['Magic'] } },
    style: STYLES.salvage,
  });
  push({
    id: 'salvage-quality',
    section: '제작 베이스 · 분해',
    labelKo: '퀄리티 10%+ 장비 (분해용)',
    enabled: true,
    action: lvl >= 3 ? 'Hide' : 'Show',
    tierTag: 'B',
    conditions: { quality: [{ op: '>=', value: 10 }], rarity: { op: '<=', values: ['Magic'] } },
    style: STYLES.salvage,
  });

  // 8. Rare / Magic / Normal Equipment Progression
  push({
    id: 'equip-rare-jewelry',
    section: '장비 등급 정리',
    labelKo: '희귀 반지 · 목걸이 · 허리띠',
    enabled: true,
    action: lvl >= 4 ? 'Hide' : 'Show',
    tierTag: 'B',
    conditions: { classes: { exact: true, values: ['Rings', 'Amulets', 'Belts'] }, rarity: { op: '==', values: ['Rare'] } },
    style: STYLES.rareShow,
  });
  push({
    id: 'equip-rare-general',
    section: '장비 등급 정리',
    labelKo: '일반 희귀 장비',
    enabled: true,
    action: lvl >= 3 ? 'Hide' : 'Show',
    tierTag: 'C',
    conditions: { rarity: { op: '==', values: ['Rare'] } },
    style: STYLES.rareShow,
  });
  push({
    id: 'equip-magic-hide',
    section: '장비 등급 정리',
    labelKo: '마법 등급 일반 장비',
    enabled: true,
    action: lvl >= 2 ? 'Hide' : 'Show',
    tierTag: 'C',
    conditions: { rarity: { op: '==', values: ['Magic'] }, itemLevel: [{ op: '<=', value: lvl >= 2 ? 100 : 67 }] },
    style: STYLES.tierC,
  });
  push({
    id: 'equip-normal-hide',
    section: '장비 등급 정리',
    labelKo: '일반 등급 장비 정리',
    enabled: true,
    action: lvl >= 1 ? 'Hide' : 'Show',
    tierTag: 'C',
    conditions: { rarity: { op: '==', values: ['Normal'] }, itemLevel: [{ op: '<=', value: lvl >= 2 ? 100 : 67 }] },
    style: {},
  });

  // 9. Safety Catch-all
  push({
    id: 'catchall-show',
    section: '안전 폴백',
    labelKo: '미분류·신규 아이템 안전 표시',
    enabled: true,
    action: 'Show',
    protected: true,
    conditions: {},
    style: { textColor: [235, 235, 235], fontSize: 34 },
  });
  // Keep catchall at priority 999 so validator allows catch-all empty condition
  rules[rules.length - 1].priority = 999;

  return {
    version: 2,
    strictness,
    presetVersion: '2.0.0-phase1',
    updatedAt: new Date().toISOString(),
    sourceLabel: `레이클라스트 수첩 1.0 (${FILTER_STRICTNESS_META[strictness].labelKo})`,
    coreBaseTypes: uniqueCore,
    rules,
  };
}

/**
 * Generates a deterministic 200-item PoE 2 1.0 ground-drop test corpus spanning
 * all item classes, rarities, tiers, sockets, quality, fractured, and endgame bases.
 */
export function createFilterTestCorpus200(): FilterEvaluationItem[] {
  const items: FilterEvaluationItem[] = [];
  for (const name of CURRENCY_TIER_S) items.push({ className: 'Stackable Currency', baseType: name, rarity: 'Normal', itemLevel: 1, stackSize: 1 });
  for (const name of CURRENCY_TIER_A) items.push({ className: 'Stackable Currency', baseType: name, rarity: 'Normal', itemLevel: 1, stackSize: 1 });
  for (const name of CURRENCY_TIER_B) items.push({ className: 'Stackable Currency', baseType: name, rarity: 'Normal', itemLevel: 1, stackSize: 1 });
  for (const name of CURRENCY_TIER_C) {
    items.push({ className: 'Stackable Currency', baseType: name, rarity: 'Normal', itemLevel: 1, stackSize: 1 });
    items.push({ className: 'Stackable Currency', baseType: name, rarity: 'Normal', itemLevel: 1, stackSize: 10 });
  }
  for (let tier = 1; tier <= 16; tier += 1) {
    items.push({ className: 'Waystones', baseType: `Waystone (Tier ${tier})`, rarity: tier >= 11 ? 'Rare' : 'Normal', itemLevel: 65 + tier, waystoneTier: tier });
  }
  const leagueDrops: FilterEvaluationItem[] = [
    { className: 'Omen', baseType: 'Omen of Whittling', rarity: 'Normal', itemLevel: 80 },
    { className: 'Omen', baseType: 'Omen of Dextral Erasure', rarity: 'Normal', itemLevel: 80 },
    { className: 'Stackable Currency', baseType: 'Greater Essence of Haste', rarity: 'Normal', itemLevel: 80 },
    { className: 'Stackable Currency', baseType: 'Essence of the Body', rarity: 'Normal', itemLevel: 72 },
    { className: 'Stackable Currency', baseType: 'Distilled Isolation', rarity: 'Normal', itemLevel: 80 },
    { className: 'Stackable Currency', baseType: 'Distilled Ire', rarity: 'Normal', itemLevel: 70 },
    { className: 'Socketable', baseType: 'Soul Core of Azcapa', rarity: 'Normal', itemLevel: 80 },
    { className: 'Socketable', baseType: 'Iron Rune', rarity: 'Normal', itemLevel: 70 },
    { className: 'Stackable Currency', baseType: 'Breach Splinter', rarity: 'Normal', itemLevel: 80, stackSize: 3 },
    { className: 'Tablets', baseType: 'Breach Precursor Tablet', rarity: 'Magic', itemLevel: 80 },
    { className: 'Tablets', baseType: 'Ritual Precursor Tablet', rarity: 'Magic', itemLevel: 80 },
    { className: 'Relics', baseType: 'Seal Relic', rarity: 'Magic', itemLevel: 80 },
    { className: 'Trial Coins', baseType: 'Djinn Barya', rarity: 'Normal', itemLevel: 80 },
    { className: 'Inscribed Ultimatum', baseType: 'Inscribed Ultimatum', rarity: 'Normal', itemLevel: 80 },
    { className: 'Jewels', baseType: 'Sapphire', rarity: 'Rare', itemLevel: 80 },
    { className: 'Uncut Skill Gems', baseType: 'Uncut Skill Gem', rarity: 'Normal', itemLevel: 20 },
    { className: 'Uncut Skill Gems', baseType: 'Uncut Skill Gem', rarity: 'Normal', itemLevel: 14 },
  ];
  items.push(...leagueDrops);

  for (const base of UNIQUE_HIGH_BASES) {
    items.push({ className: 'Belts', baseType: base, rarity: 'Unique', itemLevel: 80, identified: false });
  }
  for (let i = 0; i < 12; i += 1) {
    items.push({ className: 'Body Armours', baseType: `Unique Base ${i + 1}`, rarity: 'Unique', itemLevel: 75, identified: false });
  }
  for (const base of TOP_CRAFT_BASES_10) {
    items.push({ className: 'Bows', baseType: base, rarity: 'Normal', itemLevel: 82 });
    items.push({ className: 'Bows', baseType: base, rarity: 'Rare', itemLevel: 81 });
  }
  // Fractured items
  for (let i = 0; i < 6; i += 1) {
    items.push({ className: 'Gloves', baseType: `Fractured Gloves ${i + 1}`, rarity: 'Rare', itemLevel: 80, fracturedItem: true });
  }
  // Salvage items (sockets & quality)
  for (let i = 0; i < 8; i += 1) {
    items.push({ className: 'Body Armours', baseType: `Socketed Armour ${i + 1}`, rarity: 'Normal', itemLevel: 76, sockets: 2 });
    items.push({ className: 'Helmets', baseType: `Superior Helmet ${i + 1}`, rarity: 'Magic', itemLevel: 76, quality: 14 });
  }
  // Fill exact 200 items with varied rare/magic/normal gear & jewelry
  const fillClasses = ['Rings', 'Amulets', 'Belts', 'Body Armours', 'Boots', 'Gloves', 'Helmets', 'Swords', 'Daggers', 'Wands'];
  const fillRarities: Array<'Rare' | 'Magic' | 'Normal'> = ['Rare', 'Magic', 'Normal'];
  let idx = 0;
  while (items.length < 200) {
    const className = fillClasses[idx % fillClasses.length];
    const rarity = fillRarities[idx % fillRarities.length];
    const itemLevel = 40 + (idx % 45);
    items.push({
      className,
      baseType: `${className.slice(0, -1)} Sample ${idx + 1}`,
      rarity,
      itemLevel,
      identified: rarity === 'Normal',
    });
    idx += 1;
  }
  return items.slice(0, 200);
}
