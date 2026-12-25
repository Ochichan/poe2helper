/**
 * Friendly all-in-one PoE 2 Crafting Guide engine (Phase 1 — overlay-ready).
 *
 * Pure, deterministic calculations over CraftDb + 1.0 Crafting Reference + Market Prices:
 *  - Full pasted-item diagnosis (base, iLv, rarity, quality, sockets, fractured/open slots, exact tier & roll%)
 *  - iLv cutoff & T1 unlock breakpoint ladder + optimal sweet-spot iLv
 *  - Friendly Korean categorized affix catalog with deterministic sources (Essence, Verisium Alloy, Liquid Emotion, Omen, Forgemark)
 *  - Item Spec Ceiling calculator (weapon pDPS/eDPS/totalDPS/APS/Crit, armour Armour/Evasion/ES/Block, caster/accessory summary)
 *  - Slot-aware curated goal presets resolved dynamically against the base's live 1.0 pool
 *  - State-aware beginner-friendly step-by-step crafting roadmap + Value Ladder Trade2 queries + live progress diff
 *  - Beginner crafting glossary (Korean)
 *
 * GGG ToS 3.30.0: pure computation only. No clipboard, no network, no timers, no input.
 */

import craftingReference10 from '../data/craftingReference10.json';
import exchangeItems10 from '../data/exchangeItems10.json';
import { FORGEMARK_MATERIALS } from '../data/reforgeData';
import type { StatWeightResult } from './buildTradeEngine';
import { tradeCategories } from './craftCatalog';
import {
  calculateDeterministicCraftOdds,
  findOptimalCraftIlvl,
  type OptimalIlvlAdvice,
} from './craftProbability';
import type { CraftStrategyComparisonRow } from './craftProgramEngine';
import {
  affixesPerSide,
  availableEssences,
  craftGearSlot,
  craftItemText,
  createCraftItem,
  eligibleCraftMods,
  getCraftDbBase,
  getCraftDbMod,
  isCraftBase,
  modSeriesKey,
  resolveEssenceChoices,
  specialCraftBase,
  type CraftItem,
} from './craftSimEngine';
import { itemCopyForParsing } from './itemCopyText';
import { detectItemCategory } from './itemParser';
import { resolveForgemarkMaterial } from './reforgeEngine';
import type { Trade2Realm, Trade2SearchQuery } from '../services/trade2Client';
import type { CraftBase, CraftDb, CraftMod } from '../types/craftDb';
import type { GearSlotId } from '../types/pob2';
import { localizePoe2StatKo } from '../utils/pob2Ko';

export type CraftModCategoryId =
  | 'damage'
  | 'skill_level'
  | 'defence'
  | 'life_mana'
  | 'speed'
  | 'crit'
  | 'resistance'
  | 'attribute'
  | 'utility';

export const CRAFT_MOD_CATEGORY_LABELS_KO: Readonly<Record<CraftModCategoryId, string>> = {
  damage: '피해 · 공격',
  skill_level: '스킬 레벨',
  defence: '방어 · 보호막',
  life_mana: '생명력 · 마나 · 정신력',
  speed: '속도 · 이속',
  crit: '치명타',
  resistance: '저항',
  attribute: '능력치',
  utility: '기타 · 유틸',
};

export interface NumericRange {
  min: number;
  max: number;
}

export interface InspectedModEntry {
  rawLine: string;
  mod: CraftMod;
  side: 'Prefix' | 'Suffix';
  labelKo: string;
  tier: number | null;
  tierCountAtIlvl: number;
  tierCountOverall: number;
  isTopTierAtIlvl: boolean;
  isTrueT1: boolean;
  isFractured: boolean;
  rolledValues: number[];
  tierRanges: NumericRange[];
  /** 0-100 roll perfection within this tier; null when mod has no variable range. */
  rollPercent: number | null;
  /** Whether a higher tier exists at iLv 100 than this mod's tier. */
  higherTierIlvlRequired: number | null;
  canDivineImprove: boolean;
}

export interface InspectedCraftItem {
  base: CraftBase;
  slotId: GearSlotId | null;
  ilvl: number;
  ilvlExtracted: boolean;
  rarity: 'Normal' | 'Magic' | 'Rare' | 'Unique';
  quality: number;
  sockets: number;
  corrupted: boolean;
  mirrored: boolean;
  implicits: string[];
  enchants: string[];
  runes: string[];
  mods: InspectedModEntry[];
  unmatchedLines: string[];
  ambiguousLines: string[];
  prefixCount: number;
  suffixCount: number;
  /** Affix capacity per side for the item's CURRENT rarity (0 for Normal, 1 for Magic, rare cap for Rare). */
  currentMaxPerSide: number;
  /** Rare affix capacity per side for this base (typically 3; 2 for Jewels, 1 for Flasks/Charms). */
  maxPerSide: number;
  openPrefixes: number;
  openSuffixes: number;
  hasFractured: boolean;
  sourceKind: 'pasted' | 'base_only';
  rawText: string;
}

export interface LockedT1ModInfo {
  seriesKey: string;
  side: 'Prefix' | 'Suffix';
  category: CraftModCategoryId;
  labelKo: string;
  group: string;
  currentBestTier: number | null;
  currentBestLevel: number | null;
  currentBestRangeText: string | null;
  t1ModId: string;
  t1RequiredIlvl: number;
  t1RangeText: string;
}

export interface IlvlBreakpoint {
  ilvl: number;
  unlockCount: number;
  sampleLabelsKo: string[];
  unlockedMods: LockedT1ModInfo[];
}

export interface IlvlCutoffReport {
  currentIlvl: number;
  maxRelevantIlvl: number;
  recommendedIlvl: number;
  status: 't1_complete' | 'some_t1_locked' | 'low_ilvl';
  headlineKo: string;
  detailKo: string;
  lockedT1Mods: LockedT1ModInfo[];
  breakpoints: IlvlBreakpoint[];
  optimalForTargets: OptimalIlvlAdvice | null;
}

export interface DeterministicModSource {
  kind: 'essence' | 'alloy' | 'emotion' | 'omen' | 'forgemark';
  nameKo: string;
  nameEn: string;
  detailKo: string;
  priceEx: number | null;
}

export interface FriendlyModGroup {
  seriesKey: string;
  group: string;
  side: 'Prefix' | 'Suffix';
  category: CraftModCategoryId;
  labelKo: string;
  whyGoodKo: string;
  tiersAtIlvl: CraftMod[];
  allTiers: CraftMod[];
  bestAtIlvl: CraftMod;
  trueT1: CraftMod;
  t1LockedUntilIlvl: number | null;
  hasTradeHash: boolean;
  deterministicSources: DeterministicModSource[];
  buildImpact: { dpsGainPct: number; ehpGainPct: number; sampleLine: string } | null;
  alreadyOnItem: boolean;
  isSelectedTarget: boolean;
}

export interface WeaponSpecSnapshot {
  physMin: number;
  physMax: number;
  eleMin: number;
  eleMax: number;
  chaosMin: number;
  chaosMax: number;
  aps: number;
  critChancePct: number;
  pDps: number;
  eDps: number;
  cDps: number;
  totalDps: number;
}

export interface ArmourSpecSnapshot {
  armour: number;
  evasion: number;
  energyShield: number;
  blockPct: number;
  totalDefence: number;
}

export interface SummarySpecSnapshot {
  skillLevels: number;
  spellOrEleDamagePct: number;
  maxLife: number;
  maxMana: number;
  spirit: number;
  totalEleRes: number;
  chaosRes: number;
  moveSpeedPct: number;
  castSpeedPct: number;
  attackSpeedPct: number;
  critBonusPct: number;
  totalAttributes: number;
}

export interface ModCeilingContribution {
  modId: string;
  labelKo: string;
  side: 'Prefix' | 'Suffix';
  tier: number | null;
  source: 'existing' | 'target';
  maxRollText: string;
  deltaLabelKo: string;
}

export interface CraftSpecCeilingReport {
  kind: 'weapon' | 'armour' | 'general';
  baseNameKo: string;
  ilvl: number;
  qualityApplied: number;
  qualityCeiling: number;
  weapon?: {
    base: WeaponSpecSnapshot;
    current: WeaponSpecSnapshot;
    targetMin: WeaponSpecSnapshot;
    targetMax: WeaponSpecSnapshot;
    targetMaxQ20: WeaponSpecSnapshot;
  };
  armour?: {
    base: ArmourSpecSnapshot;
    current: ArmourSpecSnapshot;
    targetMin: ArmourSpecSnapshot;
    targetMax: ArmourSpecSnapshot;
    targetMaxQ20: ArmourSpecSnapshot;
  };
  summary: {
    current: SummarySpecSnapshot;
    targetMin: SummarySpecSnapshot;
    targetMax: SummarySpecSnapshot;
  };
  contributions: ModCeilingContribution[];
  virtualItemTextMin: string;
  virtualItemTextMid: string;
  virtualItemTextMax: string;
  headlineKo: string;
  sublineKo: string;
}

export interface SlotCraftPreset {
  id: string;
  nameKo: string;
  tierTagKo: '종결 (T1)' | '실속 가성비' | '입문 추천';
  summaryKo: string;
  targetModIds: string[];
  resolvedLabelsKo: string[];
}

export interface GuidedCraftMaterial {
  nameKo: string;
  nameEn: string;
  unitPriceEx: number | null;
  noteKo?: string;
}

export interface GuidedCraftStep {
  stepNumber: number;
  phaseKo: string;
  titleKo: string;
  actionSummaryKo: string;
  whyKo: string;
  riskLevel: 'safe' | 'moderate' | 'high';
  materials: GuidedCraftMaterial[];
  stopOrSellTipKo?: string;
  glossaryKeys: string[];
}

export interface GuidedCraftPlan {
  headlineKo: string;
  readinessBadgeKo: string;
  readinessTone: 'jade' | 'gold' | 'crimson';
  steps: GuidedCraftStep[];
  matchingEssences: DeterministicModSource[];
  matchingAlloysAndEmotions: DeterministicModSource[];
  forgemarkNoteKo: string | null;
  strategyRows: CraftStrategyComparisonRow[];
  bestStrategy: CraftStrategyComparisonRow | null;
  divineAdviceKo: string | null;
}

export interface ValueLadderStage {
  id: string;
  stageIndex: number;
  titleKo: string;
  subtitleKo: string;
  mods: CraftMod[];
  mappedFilterCount: number;
  unmappedModCount: number;
  /** Number of mapped mods omitted because Trade2 query keeps at most 4 explicit stat filters. */
  cappedModCount: number;
  /** True when the Trade2 query does not enforce every mod in this stage (unmapped or >4 stats). */
  isPartialFilter: boolean;
  queryKakao: Trade2SearchQuery;
  queryGlobal: Trade2SearchQuery;
}

export interface CraftProgressDiff {
  previousModCount: number;
  currentModCount: number;
  addedMods: InspectedModEntry[];
  removedMods: InspectedModEntry[];
  keptMods: InspectedModEntry[];
  targetHitBefore: number;
  targetHitAfter: number;
  targetTotal: number;
  specDeltaKo: string | null;
  summaryKo: string;
}

export interface CraftGlossaryEntry {
  key: string;
  termKo: string;
  termEn: string;
  shortKo: string;
  detailKo: string;
  tipKo: string;
}

export const CRAFT_GLOSSARY_KO: readonly CraftGlossaryEntry[] = [
  {
    key: 'affix',
    termKo: '접두어 / 접미어',
    termEn: 'Prefix / Suffix',
    shortKo: '희귀 장비는 기본 접두 3개 + 접미 3개(최대 6개)까지 붙습니다.',
    detailKo: '피해·방어·생명력 등은 주로 접두어, 공격/시전 속도·저항·치명타·능력치는 주로 접미어에 배정됩니다. 주얼은 2+2, 플라스크·호신부는 1+1이 한계입니다.',
    tipKo: '원하는 옵션이 접두인지 접미인지 먼저 확인하면 징조(좌측/우측)로 빈칸을 정확히 겨냥할 수 있습니다.',
  },
  {
    key: 'ilvl',
    termKo: '아이템 레벨 (iLv)',
    termEn: 'Item Level',
    shortKo: '이 베이스에서 뜰 수 있는 최고 티어(T1)의 상한선을 결정합니다.',
    detailKo: '옵션마다 요구 iLv가 다릅니다. 예를 들어 요구 iLv 82인 T1 물리 피해는 iLv 79 베이스에서 아무리 화폐를 써도 절대 뜰 수 없습니다.',
    tipKo: '반대로 목표 옵션이 모두 iLv 75에서 열린다면 iLv 75~77 베이스가 고레벨 잡옵션을 막아 확률이 더 높습니다.',
  },
  {
    key: 'tier',
    termKo: '티어 (T1 ~ Tn) & 롤%',
    termEn: 'Tier & Roll %',
    shortKo: 'T1이 가장 높은 등급이며, 롤%는 같은 티어 안에서의 수치 위치입니다.',
    detailKo: '화폐로 티어를 결정하고, 신성한 오브(Divine Orb)는 현재 티어 범위 안에서 수치만 다시 굴립니다.',
    tipKo: 'T1이지만 롤%가 20% 미만으로 낮다면 신성한 오브로 크게 끌어올릴 수 있고, T2 이하엔 신성한 오브를 쓰지 않는 것이 보통 이득입니다.',
  },
  {
    key: 'essence',
    termKo: '에센스 (일반 · 상급 · 완벽)',
    termEn: 'Essence',
    shortKo: '원하는 계열 옵션 1개를 확정으로 보장하는 가장 안정적인 출발 수단입니다.',
    detailKo: 'PoE 2에서는 일반→마법 또는 마법→희귀 업그레이드 단계에서 특정 옵션을 확정 부여해 무작위 운 요소를 크게 줄입니다.',
    tipKo: '카오스 스팸보다 에센스로 핵심 1유효를 확정하고 시작하는 편이 초보자 예산 관리에 훨씬 유리합니다.',
  },
  {
    key: 'omen',
    termKo: '징조 (좌측 · 우측 · 깎아내기)',
    termEn: 'Omen (Sinistral / Dextral / Whittling)',
    shortKo: '엑잘·소멸·카오스 오브가 접두(좌측) 또는 접미(우측)만 건드리게 제한합니다.',
    detailKo: '좌측 고귀/소멸은 접두어만, 우측 고귀/소멸은 접미어만 대상으로 삼습니다. 깎아내기 징조(Omen of Whittling)는 카오스 오브 사용 시 요구 iLv가 가장 낮은 옵션을 우선 교체합니다.',
    tipKo: '접두가 완성됐고 접미만 채워야 할 때 우측 고귀의 징조를 쓰면 접두를 망치지 않고 안전하게 접미를 채웁니다.',
  },
  {
    key: 'fracture',
    termKo: '분열의 오브',
    termEn: 'Fracturing Orb',
    shortKo: '옵션 4개 이상인 희귀 아이템의 옵션 1개를 영구 고정(1/4 확률)합니다.',
    detailKo: '분열 고정된 황금색 옵션은 이후 카오스 오브나 소멸의 오브를 써도 절대 지워지지 않습니다.',
    tipKo: '희귀 T1 핵심 옵션이 떴을 때만 시도하세요. 4개 중 1개 무작위 고정이므로 성공 시 종결 제작 난이도가 급감합니다.',
  },
  {
    key: 'alloy_emotion',
    termKo: '베리시움 합금 · 액체 감정',
    termEn: 'Verisium Alloy / Liquid Emotion',
    shortKo: 'PoE 2 1.0 정복자 시즌에서 장비·주얼에 특화 옵션을 부여하는 재료입니다.',
    detailKo: '베리시움 합금은 부위별로 지정된 특수 효과를, 액체 감정은 주얼(루비·에메랄드·사파이어·다이아몬드)에 접두/접미 효과를 부여합니다.',
    tipKo: '이 가이드에서 현재 베이스에 맞는 합금·감정 후보를 자동으로 골라 보여주므로 외부 도감을 찾을 필요가 없습니다.',
  },
  {
    key: 'forgemark',
    termKo: '각인 재련 (혈흔 접미)',
    termEn: 'Forgemark / Bloodforged',
    shortKo: '진홍철·다홍 가죽·주홍 골드 + 피 약병으로 희귀 장비에 특수 재련을 적용합니다.',
    detailKo: '1.0 정복자 콘텐츠 재료로, 부위(무기/방어구/장신구)에 맞는 각인 금속과 피 약병을 조합해 전용 접미 후보를 노립니다.',
    tipKo: '전용 옵션은 거래소 일반 검색에서 놓치기 쉬우므로 완성 전 가이드를 확인하세요.',
  },
  {
    key: 'vaal',
    termKo: '바알 오브 (타락)',
    termEn: 'Vaal Orb (Corruption)',
    shortKo: '성공 시 룬 홈 추가나 타락 인챈트를 얻지만, 실패 시 아이템이 망가질 수 있습니다.',
    detailKo: '타락한 아이템은 이후 어떤 화폐·품질·소켓 작업도 할 수 없습니다. 반드시 품질 20%와 소켓 작업을 모두 마친 최후의 단계에서만 고려하세요.',
    tipKo: '대체 장비가 없거나 본체 핵심 장비라면 바알 오브를 바르지 않고 안전하게 쓰는 것이 정석입니다.',
  },
];

export interface CraftGuideSample {
  id: string;
  labelKo: string;
  slotHintKo: string;
  rawText: string;
}

export const CRAFT_GUIDE_SAMPLES: readonly CraftGuideSample[] = [
  {
    id: 'sample-bow-ilvl78',
    labelKo: '물리 활 반제품 (iLv 78 · T1 잠김 예시)',
    slotHintKo: '활 · 물리 pDPS 천장 & iLv 82 경고 체험',
    rawText: [
      'Item Class: Bows',
      'Rarity: Rare',
      'Tempest String',
      'Dualstring Bow',
      '--------',
      'Quality: +14%',
      'Sockets: S S',
      '--------',
      'Item Level: 78',
      '--------',
      'Bow Attacks fire an additional Arrow (implicit)',
      '--------',
      '142% increased Physical Damage (fractured)',
      'Adds 28 to 51 Physical Damage',
      '18% increased Attack Speed',
    ].join('\n'),
  },
  {
    id: 'sample-wand-ilvl82',
    labelKo: '주문 마법봉 반제품 (iLv 82 · 접두 1개 남음)',
    slotHintKo: '마법봉 · 주문 스킬 레벨 + 시전 속도',
    rawText: [
      'Item Class: Wands',
      'Rarity: Rare',
      'Aether Song',
      'Attuned Wand',
      '--------',
      'Item Level: 82',
      '--------',
      '96% increased Spell Damage',
      '23% increased Cast Speed',
      '42% increased Critical Hit Chance for Spells',
    ].join('\n'),
  },
  {
    id: 'sample-es-body-ilvl84',
    labelKo: '순수 에너지 보호막 갑옷 (iLv 84 · 노멀 베이스)',
    slotHintKo: '갑옷 · ES 천장 & 에센스/징조 로드맵',
    rawText: [
      'Item Class: Body Armours',
      'Rarity: Normal',
      'Vile Robe',
      '--------',
      'Item Level: 84',
    ].join('\n'),
  },
  {
    id: 'sample-boots-ko',
    labelKo: '한국어 원문 장화 (iLv 82 · 이속+생명력)',
    slotHintKo: '장화 · 한글 원문 그대로 붙여넣기 테스트',
    rawText: [
      '아이템 종류: 장화',
      '아이템 희귀도: 희귀',
      '폭풍의 발걸음',
      '홀린 신발',
      '--------',
      '아이템 레벨: 82',
      '--------',
      '이동 속도 30% 증가',
      '생명력 최대치 +92',
      '번개 저항 +38%',
    ].join('\n'),
  },
  {
    id: 'sample-ring-ilvl82',
    labelKo: '반지 반제품 (iLv 82 · 생명력 + 저항)',
    slotHintKo: '반지 · 공격/저항/능력치 가치 사다리',
    rawText: [
      'Item Class: Rings',
      'Rarity: Rare',
      'Grim Loop',
      'Breach Ring',
      '--------',
      'Item Level: 82',
      '--------',
      '+96 to maximum Life',
      '+41% to Fire Resistance',
    ].join('\n'),
  },
];

// --- Internal helpers ---

function stripTrailingModTags(line: string): string {
  return line
    .replace(
      /(?:\s*\((?:fractured|crafted|augmented|unmet|local|implicit|enchant|rune|desecrated|분열됨|분열|제작됨|강화됨|특정|고정 속성|고정|인챈트|룬|훼손됨)\))+\s*$/gi,
      '',
    )
    .trim();
}

function normalizeLineShape(line: string): string {
  return stripTrailingModTags(line)
    .toLowerCase()
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/[+-]?\(-?\d+(?:\.\d+)?\s*(?:-|~|–|to)\s*-?\d+(?:\.\d+)?\)/g, '#')
    .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
    .replace(/[+-]#/g, '#')
    .replace(/최대\s*생명력/g, '생명력 최대치')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractNumericRanges(templateLine: string): NumericRange[] {
  const ranges: NumericRange[] = [];
  const tokenRe = /\((-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\)|([+-]?\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(templateLine)) !== null) {
    if (match[1] !== undefined && match[2] !== undefined) {
      const a = Number(match[1]);
      const b = Number(match[2]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        ranges.push({ min: Math.min(a, b), max: Math.max(a, b) });
      }
    } else if (match[3] !== undefined) {
      const n = Number(match[3]);
      if (Number.isFinite(n)) ranges.push({ min: n, max: n });
    }
  }
  return ranges;
}

function extractRolledNumbers(pastedLine: string): number[] {
  const cleaned = stripTrailingModTags(pastedLine);
  const normalized = cleaned.replace(/(\d)\s*[~–-]\s*(\d)/g, '$1 $2');
  const nums: number[] = [];
  const numRe = /(?:^|[^\d.])([+-]?\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = numRe.exec(normalized)) !== null) {
    const val = Number(match[1]);
    if (Number.isFinite(val)) nums.push(val);
  }
  return nums;
}

function rolledValuesFitRanges(rolled: readonly number[], ranges: readonly NumericRange[]): boolean {
  if (rolled.length === 0 || rolled.length !== ranges.length) return false;
  for (let i = 0; i < rolled.length; i += 1) {
    const val = rolled[i];
    const { min, max } = ranges[i];
    const fitsRaw = val >= min && val <= max;
    const fitsAbs =
      Math.abs(val) >= Math.min(Math.abs(min), Math.abs(max)) &&
      Math.abs(val) <= Math.max(Math.abs(min), Math.abs(max));
    if (!fitsRaw && !fitsAbs) return false;
  }
  return true;
}

function computeRollPercent(rolled: readonly number[], ranges: readonly NumericRange[]): number | null {
  if (rolled.length === 0 || rolled.length !== ranges.length) return null;
  const variablePcts: number[] = [];
  for (let i = 0; i < rolled.length; i += 1) {
    const { min, max } = ranges[i];
    const span = max - min;
    if (span <= 0) continue;
    const raw = rolled[i];
    const effective = raw >= min && raw <= max ? raw : Math.abs(raw);
    const pct = Math.max(0, Math.min(100, ((effective - min) / span) * 100));
    variablePcts.push(pct);
  }
  if (!variablePcts.length) return null;
  return Math.round(variablePcts.reduce((sum, p) => sum + p, 0) / variablePcts.length);
}

export function friendlyModLabelKo(mod: CraftMod): string {
  const mappedKo = mod.stats.map((s) => s.textKo).filter(Boolean).join(' / ');
  if (mappedKo) return mappedKo;
  const localized = mod.lines
    .flatMap((line) => line.split('\n'))
    .map((sub) => localizePoe2StatKo(sub.trim()))
    .filter(Boolean)
    .join(' · ');
  return localized || mod.lines.join(' / ');
}

function friendlyModRangeText(mod: CraftMod): string {
  return mod.lines.join(' / ');
}

function fillModLinesAtFraction(lines: readonly string[], fraction: number): string[] {
  const clamped = Math.max(0, Math.min(1, fraction));
  return lines.map((line) =>
    line.replace(/\((-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\)/g, (_, lowStr: string, highStr: string) => {
      const low = Number(lowStr);
      const high = Number(highStr);
      const decimals = Math.max(lowStr.split('.')[1]?.length ?? 0, highStr.split('.')[1]?.length ?? 0);
      const val = low + (high - low) * clamped;
      return decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
    }),
  );
}

function classifyCraftModCategory(mod: CraftMod): CraftModCategoryId {
  const hay = `${mod.group} ${mod.modTags.join(' ')} ${mod.lines.join(' ')}`.toLowerCase();
  if (/level of all|gemlevel|skill.*level/.test(hay)) return 'skill_level';
  if (/movement speed|attack speed|cast speed|skill speed|movementvelocity|increasedattackspeed|increasedcastspeed/.test(hay)) {
    return 'speed';
  }
  if (/critical|crit/.test(hay)) return 'crit';
  if (/resistance|resist/.test(hay)) return 'resistance';
  if (/maximum life|maximum mana|spirit|life regeneration|mana regeneration|leech/.test(hay)) return 'life_mana';
  if (/armour|evasion|energy shield|block|deflection|ward|stun threshold|defences/.test(hay)) return 'defence';
  if (/strength|dexterity|intelligence|all attributes/.test(hay)) return 'attribute';
  if (/damage|physical|fire|cold|lightning|chaos|minion|projectile|spell|melee|arrow|accuracy/.test(hay)) return 'damage';
  return 'utility';
}

function explainCraftModWhyGoodKo(mod: CraftMod, base: CraftBase): string {
  const cat = classifyCraftModCategory(mod);
  const hay = `${mod.group} ${mod.lines.join(' ')}`.toLowerCase();
  const isWeapon = Object.keys(base.weapon).length > 0;
  const isArmour = Object.keys(base.armour).length > 0;

  if (cat === 'skill_level') {
    return 'PoE 2에서 스킬 레벨 +1당 최종 피해가 크게 곱연산되어 가장 값비싼 핵심 종결 옵션입니다.';
  }
  if (isWeapon && /localphysicaldamagepercent|localincreasedphysicaldamage/.test(hay)) {
    return '무기 기본 물리 피해에 직접 곱연산되어 물리 DPS(pDPS) 천장을 결정하는 최우선 접두어입니다.';
  }
  if (isWeapon && /adds .* physical damage/.test(hay)) {
    return '무기 기본 물리 피해에 플랫 수치를 더해 % 물리 피해·품질과 시너지가 극대화됩니다.';
  }
  if (isWeapon && /adds .* (fire|cold|lightning) damage/.test(hay)) {
    return '무기 자체 원소 피해(eDPS)를 크게 끌어올리는 원소 공격 빌드의 핵심 접두어입니다.';
  }
  if (isWeapon && /increased attack speed/.test(hay)) {
    return '무기 자체 초당 공격 횟수(APS)를 올려 pDPS·eDPS 전체에 곱연산으로 적용됩니다.';
  }
  if (isWeapon && /additional arrow|additional projectile/.test(hay)) {
    return '활/투사체 클리어 속도와 보스 화력을 동시에 끌어올리는 고가 종결 접미어입니다.';
  }
  if (/spell damage|gain .* as extra/.test(hay)) {
    return '주문/원소 캐스터의 기본 화력을 직접 증폭시키는 핵심 접두어입니다.';
  }
  if (cat === 'speed' && /movement speed/.test(hay)) {
    return '장화에서 최우선으로 챙기는 옵션으로, 파밍 속도와 보스 패턴 회피력을 동시에 결정합니다.';
  }
  if (cat === 'speed') {
    return '공격·시전 속도를 올려 DPS와 조작 쾌적함을 함께 높입니다.';
  }
  if (cat === 'crit') {
    return '치명타 빌드에서 최종 화력 배율을 크게 끌어올리는 고효율 접미어입니다.';
  }
  if (isArmour && cat === 'defence') {
    return '방어구 기본 방어도·회피·에너지 보호막에 직접 적용되어 생존력(EHP) 천장을 크게 높입니다.';
  }
  if (cat === 'life_mana' && /spirit/.test(hay)) {
    return '정신력은 오라·버프·소환수 슬롯을 늘려주므로 갑옷·목걸이·셉터에서 최상급 가치를 가집니다.';
  }
  if (cat === 'life_mana') {
    return '최대 생명력·마나는 모든 빌드의 생존 안정성과 마나 유지력을 받쳐주는 범용 유효 옵션입니다.';
  }
  if (cat === 'resistance') {
    return '저항 상한(75%)을 맞추기 위한 필수 생존 접미어로, 고티어 이중·삼중 저항일수록 거래 가치가 급상승합니다.';
  }
  if (cat === 'attribute') {
    return '고레벨 스킬 젬·장비 착용 요구치를 해결하고 능력치 스택 빌드의 화력을 올려줍니다.';
  }
  return '빌드 성향에 따라 보조 효율을 높여주는 유틸리티 옵션입니다.';
}

function stripBaseParens(name: string): string {
  const trimmed = name.trim();
  if (!trimmed.endsWith(')')) return trimmed;
  const open = trimmed.lastIndexOf('(');
  if (open <= 0 || trimmed.slice(open + 1, -1).includes(')')) return trimmed;
  return trimmed.slice(0, open).trim();
}

function fillModLinesWithRolledValues(
  templateLines: readonly string[],
  rolledValues: readonly number[],
  fallbackFraction: number,
): string[] {
  if (rolledValues.length === 0) {
    return fillModLinesAtFraction(templateLines, fallbackFraction);
  }
  const tokenRe = /\((-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\)|([+-]?\d+(?:\.\d+)?)/g;
  const totalPlaceholders = templateLines.reduce(
    (sum, line) => sum + [...line.matchAll(tokenRe)].length,
    0,
  );
  if (totalPlaceholders !== rolledValues.length) {
    return fillModLinesAtFraction(templateLines, fallbackFraction);
  }
  let cursor = 0;
  return templateLines.map((line) =>
    line.replace(tokenRe, (full, low: string | undefined, high: string | undefined) => {
      const val = rolledValues[cursor++];
      if (!Number.isFinite(val)) return full;
      if (low !== undefined && high !== undefined) return String(val);
      return full.startsWith('+') && val >= 0 ? `+${val}` : String(val);
    }),
  );
}

function resolveCraftBaseFromLines(
  db: CraftDb,
  lines: readonly string[],
  fallbackBaseId?: string,
  strictBase = false,
): CraftBase | null {
  const craftable = db.bases.filter(isCraftBase);
  for (const line of lines.slice(0, 14)) {
    const trimmed = line.trim();
    const stripped = stripBaseParens(trimmed);
    const exact = craftable.find(
      (b) =>
        b.nameEn.localeCompare(trimmed, undefined, { sensitivity: 'accent' }) === 0 ||
        b.nameEn.localeCompare(stripped, undefined, { sensitivity: 'accent' }) === 0 ||
        (b.nameKo !== null && (b.nameKo === trimmed || b.nameKo === stripped)),
    );
    if (exact) return exact;
  }
  // Support Magic items whose name line embeds the base name (e.g. "Tyrannical Dualstring Bow of Alacrity").
  for (const line of lines.slice(0, 8)) {
    if (line.includes(':')) continue;
    const low = line.toLowerCase();
    const matches = craftable.filter(
      (b) =>
        (b.nameEn.length >= 4 && low.includes(b.nameEn.toLowerCase())) ||
        (b.nameKo && b.nameKo.length >= 2 && line.includes(b.nameKo)),
    );
    if (matches.length > 0) {
      matches.sort((a, b) => Math.max(b.nameEn.length, b.nameKo?.length ?? 0) - Math.max(a.nameEn.length, a.nameKo?.length ?? 0));
      return matches[0];
    }
  }
  if (fallbackBaseId) {
    const fb = getCraftDbBase(db, fallbackBaseId);
    if (fb && isCraftBase(fb)) return fb;
  }
  if (strictBase) return null;
  const classLine = lines.find((line) => /^(?:Item Class|아이템 종류)\s*:/i.test(line));
  if (classLine) {
    const cls = classLine.split(':').slice(1).join(':').trim();
    const cat = detectItemCategory(cls, '');
    const slotMatch = craftable.find((b) => detectItemCategory(b.itemClass ?? b.slot, b.nameEn) === cat);
    if (slotMatch) return slotMatch;
  }
  return craftable[0] ?? null;
}

function buildSeriesLookup(mods: readonly CraftMod[], hasExactPool: boolean): Map<string, CraftMod[]> {
  const map = new Map<string, CraftMod[]>();
  for (const mod of mods) {
    const key = modSeriesKey(mod, hasExactPool);
    const list = map.get(key) ?? [];
    list.push(mod);
    map.set(key, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => b.level - a.level || a.id.localeCompare(b.id));
  }
  return map;
}

// --- A. Pasted Item & Base Inspector ---

export function inspectCraftGuideItem(
  db: CraftDb,
  options: {
    rawText?: string;
    baseId?: string;
    ilvl?: number;
    /** Explicit quality override (e.g. slider). When omitted, parsed Quality line (or 0) is used. */
    quality?: number;
    sockets?: number;
    /** When true, throws if neither rawText nor baseId matches a craftable base (no silent fallback). */
    strictBase?: boolean;
  },
): InspectedCraftItem {
  const rawText = (options.rawText ?? '').replace(/\r\n/g, '\n').trim();
  const hasRawText = rawText.length > 0;
  const parsedRaw = hasRawText ? itemCopyForParsing(rawText) : '';
  const lines = parsedRaw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const base = resolveCraftBaseFromLines(db, lines, options.baseId, Boolean(options.strictBase));
  if (!base) {
    throw new Error('인식할 수 있는 제작 베이스를 찾지 못했습니다. 유효한 baseId 또는 베이스 이름이 포함된 아이템 원문을 입력하세요.');
  }

  const ilvlMatch = parsedRaw.match(/^(?:Item Level|아이템 레벨)\s*:\s*(\d{1,3})/mi);
  const ilvlExtracted = Boolean(ilvlMatch);
  const ilvl = Math.max(
    1,
    Math.min(100, ilvlMatch ? Number(ilvlMatch[1]) : Math.trunc(options.ilvl ?? 82)),
  );

  const rarityMatch = parsedRaw.match(/^(?:Rarity|아이템 희귀도|희귀도)\s*:\s*(.+)$/mi);
  let rarity: InspectedCraftItem['rarity'] = 'Normal';
  if (rarityMatch) {
    const val = rarityMatch[1].trim();
    if (/rare|희귀/i.test(val)) rarity = 'Rare';
    else if (/magic|마법/i.test(val)) rarity = 'Magic';
    else if (/unique|고유/i.test(val)) rarity = 'Unique';
    else rarity = 'Normal';
  }

  const qualMatch = parsedRaw.match(/^(?:Quality|퀄리티)\s*:\s*\+?(\d{1,2})%/mi);
  const resolvedQuality =
    options.quality !== undefined ? Math.trunc(options.quality) : qualMatch ? Number(qualMatch[1]) : 0;
  const quality = Math.max(0, Math.min(30, resolvedQuality));

  const socketMatch = parsedRaw.match(/^(?:Sockets|홈)\s*:\s*(.+)$/mi);
  const sockets = socketMatch
    ? (socketMatch[1].match(/[SRGBWA]/gi) ?? []).length
    : Math.max(0, Math.min(base.socketLimit || 3, Math.trunc(options.sockets ?? 0)));

  const corrupted = /^(?:Corrupted|타락함|타락)$/mi.test(parsedRaw);
  const mirrored = /^(?:Mirrored|복제됨)$/mi.test(parsedRaw);

  const implicits: string[] = [];
  const enchants: string[] = [];
  const runes: string[] = [];
  const mods: InspectedModEntry[] = [];
  const unmatchedLines: string[] = [];
  const ambiguousLines: string[] = [];

  const maxPerSide = affixesPerSide(base);
  const hasExactPool = Boolean(base.poolModIds);

  if (hasRawText) {
    const poolAll = eligibleCraftMods(db, base.id, 100);
    const poolAtIlvl = eligibleCraftMods(db, base.id, ilvl);
    const seriesAll = buildSeriesLookup(poolAll, hasExactPool);
    const seriesAtIlvl = buildSeriesLookup(poolAtIlvl, hasExactPool);

    interface ShapeCandidate {
      mod: CraftMod;
      rangeLine: string;
    }
    const byShape = new Map<string, ShapeCandidate[]>();
    const registerShape = (text: string, mod: CraftMod, rangeLine: string) => {
      if (!text.trim()) return;
      const shape = normalizeLineShape(text);
      if (!shape) return;
      const list = byShape.get(shape) ?? [];
      if (!list.some((c) => c.mod.id === mod.id && c.rangeLine === rangeLine)) {
        list.push({ mod, rangeLine });
        byShape.set(shape, list);
      }
    };
    for (const mod of poolAll) {
      for (const line of mod.lines) {
        registerShape(line, mod, line);
        const koFallback = localizePoe2StatKo(line);
        if (koFallback && koFallback !== line) registerShape(koFallback, mod, line);
      }
      for (const stat of mod.stats) {
        const rangeLine = stat.lines[0] ?? mod.lines[0] ?? '';
        if (stat.textKo) registerShape(stat.textKo, mod, rangeLine);
        if (stat.textEn) registerShape(stat.textEn, mod, rangeLine);
        for (const line of stat.lines) registerShape(line, mod, line);
      }
    }

    const baseLineIdx = lines.findIndex(
      (line) =>
        line.localeCompare(base.nameEn, undefined, { sensitivity: 'accent' }) === 0 ||
        (base.nameKo !== null && line === base.nameKo),
    );
    const firstDividerIdx = lines.indexOf('--------');
    const isRareOrUnique = rarity === 'Rare' || rarity === 'Unique';
    const headerIgnored =
      /^(?:item class|rarity|item level|quality|sockets|requirements|level|str|dex|int|armour|evasion(?:\s+rating)?|energy shield|block|chance to block|physical damage|elemental damage|chaos damage|fire damage|cold damage|lightning damage|critical(?:\s+(?:hit|strike)\s+chance)?|attacks per second|weapon range|note|spirit)\s*:|^(?:corrupted|mirrored|unidentified|split|fractured item|requirements)\s*$|^(?:아이템 종류|아이템 희귀도|희귀도|아이템 레벨|퀄리티|홈|요구사항|요구 사항|레벨|힘|민첩|지능|방어도|회피|에너지 보호막|막기|물리 피해|원소 피해|카오스 피해|화염 피해|냉기 피해|번개 피해|치명타(?:\s*(?:명중\s*)?확률)?|초당 공격 횟수|무기 범위|타락함|타락|복제됨|미확인|분할됨|분열됨|고정 속성|인챈트|메모|정신력)(?:\s*:|$)|^-{4,}$/i;

    const seenModIds = new Set<string>();
    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      if (/\((?:implicit|고정 속성|고정)\)\s*$/i.test(line)) {
        implicits.push(stripTrailingModTags(line));
        continue;
      }
      if (/\((?:enchant|인챈트)\)\s*$/i.test(line)) {
        enchants.push(stripTrailingModTags(line));
        continue;
      }
      if (/\((?:rune|룬)\)\s*$/i.test(line)) {
        runes.push(stripTrailingModTags(line));
        continue;
      }
      if (
        headerIgnored.test(line) ||
        line.localeCompare(base.nameEn, undefined, { sensitivity: 'accent' }) === 0 ||
        (base.nameKo !== null && line === base.nameKo) ||
        /^(?:normal|magic|rare|unique|일반|마법|희귀|고유)$/i.test(line)
      ) {
        continue;
      }
      if (
        isRareOrUnique &&
        baseLineIdx > 0 &&
        idx === baseLineIdx - 1 &&
        (firstDividerIdx < 0 || idx < firstDividerIdx) &&
        !line.includes(':')
      ) {
        continue;
      }
      if (rarity === 'Magic' && (firstDividerIdx < 0 || idx < firstDividerIdx) && !line.includes(':')) {
        continue;
      }

      const isFractured = /\((?:fractured|분열됨|분열)\)\s*$/i.test(line);
      const candidates = byShape.get(normalizeLineShape(line)) ?? [];
      const uniqueByModId = new Map<string, ShapeCandidate>();
      for (const c of candidates) {
        if (!uniqueByModId.has(c.mod.id)) uniqueByModId.set(c.mod.id, c);
      }
      const uniqueEntries = [...uniqueByModId.values()];
      if (uniqueEntries.length === 0) {
        unmatchedLines.push(line);
        continue;
      }

      const rolled = extractRolledNumbers(line);
      let chosen: ShapeCandidate | null = null;
      if (uniqueEntries.length === 1) {
        chosen = uniqueEntries[0];
      } else {
        const distinctGroups = new Set(uniqueEntries.map((e) => e.mod.group));
        if (distinctGroups.size === 1) {
          let narrowed = uniqueEntries.filter((e) =>
            rolledValuesFitRanges(rolled, extractNumericRanges(e.rangeLine)),
          );
          if (narrowed.length > 1) {
            const byIlvl = narrowed.filter((e) => e.mod.level <= ilvl);
            if (byIlvl.length > 0) narrowed = byIlvl;
          }
          if (narrowed.length === 1) {
            chosen = narrowed[0];
          } else if (narrowed.length > 1) {
            // Multiple tiers share overlapping ranges; pick highest level <= ilvl deterministically.
            narrowed.sort((a, b) => b.mod.level - a.mod.level);
            chosen = narrowed[0];
          }
        }
      }

      if (!chosen) {
        ambiguousLines.push(line);
        continue;
      }
      if (seenModIds.has(chosen.mod.id)) continue;
      seenModIds.add(chosen.mod.id);

      const sKey = modSeriesKey(chosen.mod, hasExactPool);
      const allInSeries = seriesAll.get(sKey) ?? [chosen.mod];
      const ilvlInSeries = seriesAtIlvl.get(sKey) ?? [chosen.mod];
      const tierRanges = extractNumericRanges(chosen.rangeLine);
      const rollPercent = computeRollPercent(rolled, tierRanges);
      const topOverall = allInSeries[0];
      const topAtIlvl = ilvlInSeries[0];
      const isTopTierAtIlvl = topAtIlvl?.id === chosen.mod.id || chosen.mod.level >= (topAtIlvl?.level ?? 0);
      const isTrueT1 = topOverall?.id === chosen.mod.id || chosen.mod.tier === 1;
      const higherTierIlvlRequired =
        topOverall && topOverall.level > chosen.mod.level ? topOverall.level : null;
      const hasVariableRange = tierRanges.some((r) => r.max > r.min);

      mods.push({
        rawLine: stripTrailingModTags(line),
        mod: chosen.mod,
        side: chosen.mod.type,
        labelKo: friendlyModLabelKo(chosen.mod),
        tier: chosen.mod.tier,
        tierCountAtIlvl: ilvlInSeries.length,
        tierCountOverall: allInSeries.length,
        isTopTierAtIlvl,
        isTrueT1,
        isFractured,
        rolledValues: rolled,
        tierRanges,
        rollPercent,
        higherTierIlvlRequired,
        canDivineImprove:
          !isFractured && !corrupted && !mirrored && hasVariableRange && rollPercent !== null && rollPercent < 80,
      });
    }
  }

  if (rarity === 'Normal' && mods.length > 0) {
    rarity = mods.length <= 2 ? 'Magic' : 'Rare';
  }

  const prefixCount = mods.filter((m) => m.side === 'Prefix').length;
  const suffixCount = mods.filter((m) => m.side === 'Suffix').length;
  const currentMaxPerSide =
    rarity === 'Normal' || rarity === 'Unique' ? 0 : rarity === 'Magic' ? Math.min(1, maxPerSide) : maxPerSide;

  return {
    base,
    slotId: specialCraftBase(base) ? null : craftGearSlot(base),
    ilvl,
    ilvlExtracted,
    rarity,
    quality,
    sockets,
    corrupted,
    mirrored,
    implicits,
    enchants,
    runes,
    mods,
    unmatchedLines,
    ambiguousLines,
    prefixCount,
    suffixCount,
    currentMaxPerSide,
    maxPerSide,
    openPrefixes: Math.max(0, currentMaxPerSide - prefixCount),
    openSuffixes: Math.max(0, currentMaxPerSide - suffixCount),
    hasFractured: mods.some((m) => m.isFractured),
    sourceKind: hasRawText ? 'pasted' : 'base_only',
    rawText,
  };
}

// --- B. iLv Cutoff & Breakpoint Analyzer ---

export function analyzeIlvlCutoffs(
  db: CraftDb,
  base: CraftBase,
  currentIlvl: number,
  targetModIds: readonly string[] = [],
): IlvlCutoffReport {
  const hasExactPool = Boolean(base.poolModIds);
  const allMods = eligibleCraftMods(db, base.id, 100);
  const currentMods = eligibleCraftMods(db, base.id, currentIlvl);
  const allSeries = buildSeriesLookup(allMods, hasExactPool);
  const curSeries = buildSeriesLookup(currentMods, hasExactPool);

  let maxRelevantIlvl = 1;
  const lockedT1Mods: LockedT1ModInfo[] = [];

  for (const [seriesKey, tiers] of allSeries.entries()) {
    const t1 = tiers[0];
    if (!t1) continue;
    if (t1.level > maxRelevantIlvl) maxRelevantIlvl = t1.level;
    if (t1.level > currentIlvl) {
      const curBest = curSeries.get(seriesKey)?.[0] ?? null;
      lockedT1Mods.push({
        seriesKey,
        side: t1.type,
        category: classifyCraftModCategory(t1),
        labelKo: friendlyModLabelKo(t1),
        group: t1.group,
        currentBestTier: curBest?.tier ?? null,
        currentBestLevel: curBest?.level ?? null,
        currentBestRangeText: curBest ? friendlyModRangeText(curBest) : null,
        t1ModId: t1.id,
        t1RequiredIlvl: t1.level,
        t1RangeText: friendlyModRangeText(t1),
      });
    }
  }

  lockedT1Mods.sort((a, b) => b.t1RequiredIlvl - a.t1RequiredIlvl || a.labelKo.localeCompare(b.labelKo, 'ko'));

  const byLevel = new Map<number, LockedT1ModInfo[]>();
  for (const item of lockedT1Mods) {
    const list = byLevel.get(item.t1RequiredIlvl) ?? [];
    list.push(item);
    byLevel.set(item.t1RequiredIlvl, list);
  }

  const breakpoints: IlvlBreakpoint[] = [...byLevel.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([level, list]) => ({
      ilvl: level,
      unlockCount: list.length,
      sampleLabelsKo: list.slice(0, 4).map((m) => m.labelKo),
      unlockedMods: list,
    }));

  const recommendedIlvl = Math.min(100, Math.max(currentIlvl, maxRelevantIlvl));

  let optimalForTargets: OptimalIlvlAdvice | null = null;
  if (targetModIds.length > 0 && base.probabilityModel !== 'unavailable') {
    try {
      optimalForTargets = findOptimalCraftIlvl(db, base.id, targetModIds, {
        currentIlvl,
        method: 'chaos',
        matchTierOrBetter: true,
      });
    } catch {
      optimalForTargets = null;
    }
  }

  let status: IlvlCutoffReport['status'];
  let headlineKo: string;
  let detailKo: string;

  if (lockedT1Mods.length === 0) {
    status = 't1_complete';
    headlineKo = `iLv ${currentIlvl} — 이 베이스의 모든 최고 티어(T1) 해금 완료`;
    detailKo = `최대 요구 레벨(iLv ${maxRelevantIlvl})을 충족해 잠겨 있는 상위 티어가 없습니다.`;
  } else if (currentIlvl < Math.max(60, maxRelevantIlvl - 10)) {
    status = 'low_ilvl';
    headlineKo = `iLv ${currentIlvl} — 핵심 T1 옵션 ${lockedT1Mods.length}종이 잠겨 있습니다 (종결 권장 iLv ${recommendedIlvl}+)`;
    detailKo = `고급 화폐를 투자하기 전 iLv ${recommendedIlvl} 이상 베이스를 구하면 최고 티어 수치 천장이 크게 올라갑니다.`;
  } else {
    status = 'some_t1_locked';
    headlineKo = `iLv ${currentIlvl} — 상위 T1 ${lockedT1Mods.length}종 잠김 (iLv ${breakpoints[0]?.ilvl ?? recommendedIlvl}에서 추가 해금)`;
    detailKo = `실속 제작은 가능하지만, 잠긴 T1(${breakpoints[0]?.sampleLabelsKo.slice(0, 2).join(', ') ?? ''})을 노린다면 더 높은 iLv 베이스가 필요합니다.`;
  }

  return {
    currentIlvl,
    maxRelevantIlvl,
    recommendedIlvl,
    status,
    headlineKo,
    detailKo,
    lockedT1Mods,
    breakpoints,
    optimalForTargets,
  };
}

// --- C. Friendly Mod Catalog with Deterministic Sources ---

const ALLOY_EFFECTS: Readonly<Record<string, string>> = craftingReference10.effects;
const EXCHANGE_ITEMS: Readonly<Record<string, { nameKo: string; nameEn: string }>> = exchangeItems10;

function craftRefSlotKey(base: CraftBase): string {
  if (base.tags.includes('buckler') || base.itemClass === 'Buckler') return 'Buckler';
  if (base.tags.includes('targe') || base.itemClass === 'Targe') return 'Targe';
  if (base.tags.includes('crest') || base.itemClass === 'CrestShield') return 'CrestShield';
  if (base.itemClass === 'TowerShield' || (base.slot === 'Shield' && base.tags.includes('str_shield'))) {
    return 'TowerShield';
  }
  if (base.subType === 'Warstaff' || base.itemClass === 'Warstaff') return 'Warstaff';
  if (base.slot === 'Jewel') return base.nameEn.toLowerCase();
  return base.slot;
}

function lookupPriceEx(prices: Readonly<Record<string, number>>, nameEn: string): number | null {
  const exact = prices[nameEn.toLowerCase()] ?? prices[nameEn];
  return typeof exact === 'number' && Number.isFinite(exact) && exact > 0 ? exact : null;
}

export function findAlloysAndEmotionsForBase(
  base: CraftBase,
  prices: Readonly<Record<string, number>> = {},
): DeterministicModSource[] {
  const slotKey = craftRefSlotKey(base);
  const out: DeterministicModSource[] = [];

  for (const alloy of craftingReference10.alloys) {
    const item = EXCHANGE_ITEMS[alloy.itemId];
    if (!item) continue;
    for (const opt of alloy.options) {
      if (!opt.slots.includes(slotKey)) continue;
      const rawEffect = ALLOY_EFFECTS[opt.effect] ?? opt.effect;
      out.push({
        kind: 'alloy',
        nameKo: item.nameKo,
        nameEn: item.nameEn,
        detailKo: localizePoe2StatKo(rawEffect) || rawEffect,
        priceEx: lookupPriceEx(prices, item.nameEn),
      });
    }
  }

  if (base.slot === 'Jewel') {
    for (const emotion of craftingReference10.emotions) {
      const item = EXCHANGE_ITEMS[emotion.itemId];
      if (!item) continue;
      const jewelMap = emotion.jewels as Record<string, Record<string, string> | undefined>;
      const mods = jewelMap[slotKey];
      if (!mods) continue;
      const lines = Object.entries(mods).map(([affix, effKey]) => {
        const eff = ALLOY_EFFECTS[effKey] ?? effKey;
        return `${affix === 'prefix' ? '접두' : '접미'}: ${localizePoe2StatKo(eff) || eff}`;
      });
      out.push({
        kind: 'emotion',
        nameKo: item.nameKo,
        nameEn: item.nameEn,
        detailKo: `${emotion.radiusJewel ? '[시간에 갇힌 주얼] ' : ''}${lines.join(' / ')}`,
        priceEx: lookupPriceEx(prices, item.nameEn),
      });
    }
  }
  return out;
}

export function buildFriendlyModCatalog(
  db: CraftDb,
  base: CraftBase,
  ilvl: number,
  options: {
    existingModIds?: ReadonlySet<string>;
    targetModIds?: ReadonlySet<string>;
    prices?: Readonly<Record<string, number>>;
    buildWeights?: ReadonlyMap<string, StatWeightResult>;
  } = {},
): FriendlyModGroup[] {
  const hasExactPool = Boolean(base.poolModIds);
  const allMods = eligibleCraftMods(db, base.id, 100);
  const currentMods = eligibleCraftMods(db, base.id, ilvl);
  const allSeries = buildSeriesLookup(allMods, hasExactPool);
  const curSeries = buildSeriesLookup(currentMods, hasExactPool);
  const prices = options.prices ?? {};

  // Pre-index essences by mod group for this base
  const essencesByGroup = new Map<string, DeterministicModSource[]>();
  for (const ess of availableEssences(db, base)) {
    const resolved = resolveEssenceChoices(db, base, ess);
    for (const mod of resolved) {
      const list = essencesByGroup.get(mod.group) ?? [];
      if (!list.some((s) => s.nameEn === ess.nameEn)) {
        list.push({
          kind: 'essence',
          nameKo: ess.nameKo ?? ess.nameEn,
          nameEn: ess.nameEn,
          detailKo: `확정 부여: ${friendlyModLabelKo(mod)} (${mod.lines.join(' / ')})`,
          priceEx: lookupPriceEx(prices, ess.nameEn),
        });
      }
      essencesByGroup.set(mod.group, list);
    }
  }

  const alloys = findAlloysAndEmotionsForBase(base, prices);
  const result: FriendlyModGroup[] = [];

  for (const [seriesKey, tiersAtIlvl] of curSeries.entries()) {
    const bestAtIlvl = tiersAtIlvl[0];
    if (!bestAtIlvl) continue;
    const allTiers = allSeries.get(seriesKey) ?? tiersAtIlvl;
    const trueT1 = allTiers[0] ?? bestAtIlvl;
    const t1LockedUntilIlvl = trueT1.level > ilvl ? trueT1.level : null;
    const cat = classifyCraftModCategory(bestAtIlvl);

    const sources: DeterministicModSource[] = [...(essencesByGroup.get(bestAtIlvl.group) ?? [])];
    const sideOmenName = bestAtIlvl.type === 'Prefix' ? 'Omen of Sinistral Exaltation' : 'Omen of Dextral Exaltation';
    sources.push({
      kind: 'omen',
      nameKo: bestAtIlvl.type === 'Prefix' ? '좌측 고귀의 징조 (접두 엑잘)' : '우측 고귀의 징조 (접미 엑잘)',
      nameEn: sideOmenName,
      detailKo: `${bestAtIlvl.type === 'Prefix' ? '접두어' : '접미어'} 칸만 겨냥해 엑잘티드 오브 적용`,
      priceEx: lookupPriceEx(prices, sideOmenName),
    });

    const keyword = bestAtIlvl.modTags.find((t) =>
      ['life', 'mana', 'fire', 'cold', 'lightning', 'chaos', 'physical', 'speed', 'critical', 'defences', 'resistance'].includes(t),
    );
    if (keyword) {
      for (const alloy of alloys) {
        if (alloy.detailKo.toLowerCase().includes(keyword) || alloy.nameEn.toLowerCase().includes(keyword)) {
          sources.push(alloy);
        }
      }
    }

    let buildImpact: FriendlyModGroup['buildImpact'] = null;
    if (options.buildWeights && options.buildWeights.size > 0) {
      for (const stat of bestAtIlvl.stats) {
        if (!stat.tradeHash) continue;
        const probe = options.buildWeights.get(`explicit.stat_${stat.tradeHash}`);
        if (probe) {
          buildImpact = {
            dpsGainPct: probe.dpsGainPct,
            ehpGainPct: probe.ehpGainPct,
            sampleLine: probe.sampleLine,
          };
          break;
        }
      }
    }

    const alreadyOnItem = tiersAtIlvl.some((m) => options.existingModIds?.has(m.id));
    const isSelectedTarget = tiersAtIlvl.some((m) => options.targetModIds?.has(m.id));

    result.push({
      seriesKey,
      group: bestAtIlvl.group,
      side: bestAtIlvl.type,
      category: cat,
      labelKo: friendlyModLabelKo(bestAtIlvl),
      whyGoodKo: explainCraftModWhyGoodKo(bestAtIlvl, base),
      tiersAtIlvl,
      allTiers,
      bestAtIlvl,
      trueT1,
      t1LockedUntilIlvl,
      hasTradeHash: bestAtIlvl.stats.some((s) => Boolean(s.tradeHash)),
      deterministicSources: sources,
      buildImpact,
      alreadyOnItem,
      isSelectedTarget,
    });
  }

  result.sort((a, b) => {
    if (a.isSelectedTarget !== b.isSelectedTarget) return a.isSelectedTarget ? -1 : 1;
    if (a.alreadyOnItem !== b.alreadyOnItem) return a.alreadyOnItem ? -1 : 1;
    const aImpact = Math.abs(a.buildImpact?.dpsGainPct ?? 0) + Math.abs(a.buildImpact?.ehpGainPct ?? 0);
    const bImpact = Math.abs(b.buildImpact?.dpsGainPct ?? 0) + Math.abs(b.buildImpact?.ehpGainPct ?? 0);
    if (aImpact !== bImpact) return bImpact - aImpact;
    return b.bestAtIlvl.level - a.bestAtIlvl.level || a.labelKo.localeCompare(b.labelKo, 'ko');
  });

  return result;
}

// --- D. Spec Ceiling Calculator ---

interface ParsedSpecValues {
  localPhysFlatMin: number;
  localPhysFlatMax: number;
  localPhysPct: number;
  localFireMin: number;
  localFireMax: number;
  localColdMin: number;
  localColdMax: number;
  localLightMin: number;
  localLightMax: number;
  localChaosMin: number;
  localChaosMax: number;
  localAttackSpeedPct: number;
  localCritPct: number;
  localCritFlatPct: number;
  localArmourFlat: number;
  localArmourPct: number;
  localEvasionFlat: number;
  localEvasionPct: number;
  localEsFlat: number;
  localEsPct: number;
  localBlockPct: number;
  summary: SummarySpecSnapshot;
}

function emptySpecValues(): ParsedSpecValues {
  return {
    localPhysFlatMin: 0,
    localPhysFlatMax: 0,
    localPhysPct: 0,
    localFireMin: 0,
    localFireMax: 0,
    localColdMin: 0,
    localColdMax: 0,
    localLightMin: 0,
    localLightMax: 0,
    localChaosMin: 0,
    localChaosMax: 0,
    localAttackSpeedPct: 0,
    localCritPct: 0,
    localCritFlatPct: 0,
    localArmourFlat: 0,
    localArmourPct: 0,
    localEvasionFlat: 0,
    localEvasionPct: 0,
    localEsFlat: 0,
    localEsPct: 0,
    localBlockPct: 0,
    summary: {
      skillLevels: 0,
      spellOrEleDamagePct: 0,
      maxLife: 0,
      maxMana: 0,
      spirit: 0,
      totalEleRes: 0,
      chaosRes: 0,
      moveSpeedPct: 0,
      castSpeedPct: 0,
      attackSpeedPct: 0,
      critBonusPct: 0,
      totalAttributes: 0,
    },
  };
}

function accumulateLineIntoSpec(acc: ParsedSpecValues, rawLine: string, isWeapon: boolean, isArmour: boolean): void {
  const subLines = rawLine.split('\n').map((s) => s.trim()).filter(Boolean);
  if (subLines.length > 1) {
    for (const sub of subLines) {
      accumulateLineIntoSpec(acc, sub, isWeapon, isArmour);
    }
    return;
  }
  const clean = stripTrailingModTags(subLines[0] ?? rawLine);

  // Local flat weapon damage (lines WITHOUT "to Attacks" or "to Spells")
  const flatDmg = clean.match(
    /^Adds\s+(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)\s+(Physical|Fire|Cold|Lightning|Chaos)\s+Damage$/i,
  );
  if (flatDmg && isWeapon) {
    const min = Number(flatDmg[1]);
    const max = Number(flatDmg[2]);
    const kind = flatDmg[3].toLowerCase();
    if (kind === 'physical') {
      acc.localPhysFlatMin += min;
      acc.localPhysFlatMax += max;
    } else if (kind === 'fire') {
      acc.localFireMin += min;
      acc.localFireMax += max;
    } else if (kind === 'cold') {
      acc.localColdMin += min;
      acc.localColdMax += max;
    } else if (kind === 'lightning') {
      acc.localLightMin += min;
      acc.localLightMax += max;
    } else if (kind === 'chaos') {
      acc.localChaosMin += min;
      acc.localChaosMax += max;
    }
    return;
  }

  // Local % physical damage on weapon
  const physPct = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Physical\s+Damage$/i);
  if (physPct && isWeapon) {
    acc.localPhysPct += Number(physPct[1]);
    return;
  }

  // Attack speed (local on weapon, global elsewhere)
  const aspd = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Attack\s+Speed$/i);
  if (aspd) {
    const val = Number(aspd[1]);
    if (isWeapon) acc.localAttackSpeedPct += val;
    acc.summary.attackSpeedPct += val;
    return;
  }

  // Cast speed
  const cspd = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Cast\s+Speed$/i);
  if (cspd) {
    acc.summary.castSpeedPct += Number(cspd[1]);
    return;
  }

  // Movement speed
  const mspd = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Movement\s+Speed$/i);
  if (mspd) {
    acc.summary.moveSpeedPct += Number(mspd[1]);
    return;
  }

  // Local critical hit chance on weapon
  const localCritPct = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Critical\s+Hit\s+Chance$/i);
  if (localCritPct && isWeapon) {
    acc.localCritPct += Number(localCritPct[1]);
    return;
  }
  const localCritFlat = clean.match(/^\+(\d+(?:\.\d+)?)%\s+to\s+Critical\s+Hit\s+Chance$/i);
  if (localCritFlat && isWeapon) {
    acc.localCritFlatPct += Number(localCritFlat[1]);
    return;
  }

  // Critical damage bonus
  const critBonus = clean.match(/^\+?(\d+(?:\.\d+)?)%\s+(?:to|increased)\s+Critical(?:\s+Spell)?\s+Damage\s+Bonus/i);
  if (critBonus) {
    acc.summary.critBonusPct += Number(critBonus[1]);
    return;
  }

  // Local armour / evasion / energy shield flat & %
  if (isArmour) {
    const flatArm = clean.match(/^\+(\d+(?:\.\d+)?)\s+to\s+Armour$/i);
    if (flatArm) {
      acc.localArmourFlat += Number(flatArm[1]);
      return;
    }
    const flatEva = clean.match(/^\+(\d+(?:\.\d+)?)\s+to\s+Evasion\s+Rating$/i);
    if (flatEva) {
      acc.localEvasionFlat += Number(flatEva[1]);
      return;
    }
    const flatEs = clean.match(/^\+(\d+(?:\.\d+)?)\s+to\s+maximum\s+Energy\s+Shield$/i);
    if (flatEs) {
      acc.localEsFlat += Number(flatEs[1]);
      return;
    }
    const pctDef = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+(Armour|Evasion(?:\s+Rating)?|Energy\s+Shield)(?:,\s*(Evasion(?:\s+Rating)?))?(?:\s+and\s+(Evasion(?:\s+Rating)?|Energy\s+Shield))?$/i);
    if (pctDef) {
      const val = Number(pctDef[1]);
      const targets = [pctDef[2], pctDef[3], pctDef[4]].filter(Boolean).join(' ').toLowerCase();
      if (targets.includes('armour')) acc.localArmourPct += val;
      if (targets.includes('evasion')) acc.localEvasionPct += val;
      if (targets.includes('energy shield')) acc.localEsPct += val;
      return;
    }
    const blockPct = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Block\s+chance$/i);
    if (blockPct) {
      acc.localBlockPct += Number(blockPct[1]);
      return;
    }
  }

  // Skill gem levels
  const skillLv = clean.match(/^\+(\d+)\s+to\s+Level\s+of\s+all\s+.+\s+Skills$/i);
  if (skillLv) {
    acc.summary.skillLevels += Number(skillLv[1]);
    return;
  }

  // Spell / Elemental / Fire / Cold / Lightning / Chaos / Attack Damage %
  const dmgPct = clean.match(
    /^(\d+(?:\.\d+)?)%\s+increased\s+(?:Spell|Elemental|Fire|Cold|Lightning|Chaos|Attack|Projectile|Melee|Minion)\s+Damage/i,
  );
  if (dmgPct) {
    acc.summary.spellOrEleDamagePct += Number(dmgPct[1]);
    return;
  }

  // Life / Mana / Spirit
  const life = clean.match(/^\+(\d+(?:\.\d+)?)\s+to\s+maximum\s+Life$/i);
  if (life) {
    acc.summary.maxLife += Number(life[1]);
    return;
  }
  const mana = clean.match(/^\+(\d+(?:\.\d+)?)\s+to\s+maximum\s+Mana$/i);
  if (mana) {
    acc.summary.maxMana += Number(mana[1]);
    return;
  }
  const spirit = clean.match(/^\+(\d+(?:\.\d+)?)\s+to\s+Spirit$/i);
  if (spirit) {
    acc.summary.spirit += Number(spirit[1]);
    return;
  }

  // Resistances
  const allRes = clean.match(/^\+(\d+(?:\.\d+)?)%\s+to\s+all\s+Elemental\s+Resistances$/i);
  if (allRes) {
    acc.summary.totalEleRes += Number(allRes[1]) * 3;
    return;
  }
  const singleEleRes = clean.match(/^\+(\d+(?:\.\d+)?)%\s+to\s+(?:Fire|Cold|Lightning)\s+Resistance$/i);
  if (singleEleRes) {
    acc.summary.totalEleRes += Number(singleEleRes[1]);
    return;
  }
  const chaosRes = clean.match(/^\+(\d+(?:\.\d+)?)%\s+to\s+Chaos\s+Resistance$/i);
  if (chaosRes) {
    acc.summary.chaosRes += Number(chaosRes[1]);
    return;
  }

  // Attributes
  const allAttr = clean.match(/^\+(\d+(?:\.\d+)?)\s+to\s+all\s+Attributes$/i);
  if (allAttr) {
    acc.summary.totalAttributes += Number(allAttr[1]) * 3;
    return;
  }
  const singleAttr = clean.match(/^\+(\d+(?:\.\d+)?)\s+to\s+(?:Strength|Dexterity|Intelligence)$/i);
  if (singleAttr) {
    acc.summary.totalAttributes += Number(singleAttr[1]);
  }
}

function evaluateWeaponSnapshot(base: CraftBase, acc: ParsedSpecValues, quality: number): WeaponSpecSnapshot {
  const baseMin = base.weapon.PhysicalDamageMin ?? 0;
  const baseMax = base.weapon.PhysicalDamageMax ?? 0;
  const attackTimeMs = base.weapon.AttackTimeMs ?? 1000;
  const baseCritBp = base.weapon.CriticalStrikeChanceBasisPoints ?? 500;

  // PoE 2: Quality is a multiplicative (MORE) modifier on local weapon physical damage.
  const physMult = (1 + acc.localPhysPct / 100) * (1 + quality / 100);
  const physMin = Math.round((baseMin + acc.localPhysFlatMin) * physMult);
  const physMax = Math.round((baseMax + acc.localPhysFlatMax) * physMult);

  const eleMin = Math.round(acc.localFireMin + acc.localColdMin + acc.localLightMin);
  const eleMax = Math.round(acc.localFireMax + acc.localColdMax + acc.localLightMax);
  const chaosMin = Math.round(acc.localChaosMin);
  const chaosMax = Math.round(acc.localChaosMax);

  const baseAps = attackTimeMs > 0 ? 1000 / attackTimeMs : 1;
  const aps = Math.round(baseAps * (1 + acc.localAttackSpeedPct / 100) * 100) / 100;
  const baseCritPct = baseCritBp / 100;
  const critChancePct =
    Math.round((baseCritPct + acc.localCritFlatPct) * (1 + acc.localCritPct / 100) * 100) / 100;

  const pDps = Math.round(((physMin + physMax) / 2) * aps * 10) / 10;
  const eDps = Math.round(((eleMin + eleMax) / 2) * aps * 10) / 10;
  const cDps = Math.round(((chaosMin + chaosMax) / 2) * aps * 10) / 10;
  const totalDps = Math.round((pDps + eDps + cDps) * 10) / 10;

  return { physMin, physMax, eleMin, eleMax, chaosMin, chaosMax, aps, critChancePct, pDps, eDps, cDps, totalDps };
}

function evaluateArmourSnapshot(base: CraftBase, acc: ParsedSpecValues, quality: number): ArmourSpecSnapshot {
  const qualMult = 1 + quality / 100;
  const baseArm = base.armour.Armour ?? 0;
  const baseEva = base.armour.Evasion ?? 0;
  const baseEs = base.armour.EnergyShield ?? 0;
  const baseBlock = base.armour.Block ?? 0;

  const armour = baseArm > 0 || acc.localArmourFlat > 0
    ? Math.round((baseArm + acc.localArmourFlat) * (1 + acc.localArmourPct / 100) * qualMult)
    : 0;
  const evasion = baseEva > 0 || acc.localEvasionFlat > 0
    ? Math.round((baseEva + acc.localEvasionFlat) * (1 + acc.localEvasionPct / 100) * qualMult)
    : 0;
  const energyShield = baseEs > 0 || acc.localEsFlat > 0
    ? Math.round((baseEs + acc.localEsFlat) * (1 + acc.localEsPct / 100) * qualMult)
    : 0;
  const blockPct = baseBlock > 0 ? Math.round(baseBlock * (1 + acc.localBlockPct / 100)) : 0;

  return {
    armour,
    evasion,
    energyShield,
    blockPct,
    totalDefence: armour + evasion + energyShield,
  };
}

function buildVirtualItemText(
  db: CraftDb,
  base: CraftBase,
  ilvl: number,
  quality: number,
  sockets: number,
  mods: readonly CraftMod[],
  fraction: number,
): string {
  const item: CraftItem = {
    ...createCraftItem(base.id, ilvl),
    rarity: mods.length === 0 ? 'Normal' : mods.length <= 2 ? 'Magic' : 'Rare',
    quality,
    sockets,
    mods: mods.map((m) => ({
      modId: m.id,
      lines: fillModLinesAtFraction(m.lines, fraction),
      fractured: false,
    })),
  };
  return craftItemText(db, item);
}

export function computeCraftSpecCeiling(
  db: CraftDb,
  inspected: InspectedCraftItem,
  targetModIds: readonly string[],
): CraftSpecCeilingReport {
  const { base, ilvl, quality, sockets } = inspected;
  const isWeapon = (base.weapon.PhysicalDamageMax ?? 0) > 0 && (base.weapon.AttackTimeMs ?? 0) > 0;
  const isArmour =
    (base.armour.Armour ?? 0) > 0 ||
    (base.armour.Evasion ?? 0) > 0 ||
    (base.armour.EnergyShield ?? 0) > 0 ||
    (base.armour.Block ?? 0) > 0;
  const kind: CraftSpecCeilingReport['kind'] = isWeapon ? 'weapon' : isArmour ? 'armour' : 'general';

  const targetMods: CraftMod[] = [];
  const seenGroups = new Set<string>();
  for (const id of targetModIds) {
    const mod = getCraftDbMod(db, id);
    if (!mod || seenGroups.has(mod.group)) continue;
    seenGroups.add(mod.group);
    targetMods.push(mod);
  }

  // Combined mods for target preview: start with selected targets, and keep non-conflicting existing mods if room remains.
  const limit = affixesPerSide(base);
  const combinedMods: Array<{ mod: CraftMod; source: 'existing' | 'target'; rolledLines?: string[] }> = [];
  const combinedGroups = new Set<string>();
  const sideCounts = { Prefix: 0, Suffix: 0 };

  for (const mod of targetMods) {
    if (combinedGroups.has(mod.group) || sideCounts[mod.type] >= limit) continue;
    combinedGroups.add(mod.group);
    sideCounts[mod.type] += 1;
    combinedMods.push({ mod, source: 'target' });
  }
  for (const entry of inspected.mods) {
    if (combinedGroups.has(entry.mod.group) || sideCounts[entry.side] >= limit) continue;
    combinedGroups.add(entry.mod.group);
    sideCounts[entry.side] += 1;
    combinedMods.push({ mod: entry.mod, source: 'existing', rolledLines: [entry.rawLine] });
  }

  const baseAcc = emptySpecValues();
  const currentAcc = emptySpecValues();
  const minAcc = emptySpecValues();
  const maxAcc = emptySpecValues();

  // Base implicits (apply at mid roll)
  const implicitLines = base.implicit
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of fillModLinesAtFraction(implicitLines, 0.5)) {
    accumulateLineIntoSpec(baseAcc, line, isWeapon, isArmour);
    accumulateLineIntoSpec(currentAcc, line, isWeapon, isArmour);
    accumulateLineIntoSpec(minAcc, line, isWeapon, isArmour);
    accumulateLineIntoSpec(maxAcc, line, isWeapon, isArmour);
  }

  // Current item mods: always reconstruct concrete English lines using actual rolled values
  // so both Korean and English pasted items compute exact current DPS/defences/stats.
  for (const entry of inspected.mods) {
    const linesToParse = fillModLinesWithRolledValues(
      entry.mod.lines,
      entry.rolledValues,
      (entry.rollPercent ?? 50) / 100,
    );
    for (const line of linesToParse) {
      accumulateLineIntoSpec(currentAcc, line, isWeapon, isArmour);
    }
  }

  // Target min & max rolls
  for (const item of combinedMods) {
    for (const line of fillModLinesAtFraction(item.mod.lines, 0).flatMap((l) => l.split('\n'))) {
      accumulateLineIntoSpec(minAcc, line, isWeapon, isArmour);
    }
    for (const line of fillModLinesAtFraction(item.mod.lines, 1).flatMap((l) => l.split('\n'))) {
      accumulateLineIntoSpec(maxAcc, line, isWeapon, isArmour);
    }
  }

  const qualityCeiling = Math.max(quality, 20);
  const weapon = isWeapon
    ? {
        base: evaluateWeaponSnapshot(base, baseAcc, 0),
        current: evaluateWeaponSnapshot(base, currentAcc, quality),
        targetMin: evaluateWeaponSnapshot(base, minAcc, quality),
        targetMax: evaluateWeaponSnapshot(base, maxAcc, quality),
        targetMaxQ20: evaluateWeaponSnapshot(base, maxAcc, qualityCeiling),
      }
    : undefined;

  const armour = isArmour
    ? {
        base: evaluateArmourSnapshot(base, baseAcc, 0),
        current: evaluateArmourSnapshot(base, currentAcc, quality),
        targetMin: evaluateArmourSnapshot(base, minAcc, quality),
        targetMax: evaluateArmourSnapshot(base, maxAcc, quality),
        targetMaxQ20: evaluateArmourSnapshot(base, maxAcc, qualityCeiling),
      }
    : undefined;

  // Per-mod incremental contribution (ablation from max ceiling)
  const contributions: ModCeilingContribution[] = combinedMods.map((entry) => {
    const withoutAcc = emptySpecValues();
    for (const line of fillModLinesAtFraction(implicitLines, 0.5)) {
      accumulateLineIntoSpec(withoutAcc, line, isWeapon, isArmour);
    }
    for (const other of combinedMods) {
      if (other.mod.id === entry.mod.id) continue;
      for (const line of fillModLinesAtFraction(other.mod.lines, 1).flatMap((l) => l.split('\n'))) {
        accumulateLineIntoSpec(withoutAcc, line, isWeapon, isArmour);
      }
    }
    let deltaLabelKo = fillModLinesAtFraction(entry.mod.lines, 1).join(' / ');
    if (weapon) {
      const withoutSnap = evaluateWeaponSnapshot(base, withoutAcc, qualityCeiling);
      const dDps = Math.round((weapon.targetMaxQ20.totalDps - withoutSnap.totalDps) * 10) / 10;
      const dCrit = Math.round((weapon.targetMaxQ20.critChancePct - withoutSnap.critChancePct) * 100) / 100;
      if (dDps > 0) deltaLabelKo = `총 DPS +${dDps.toLocaleString('ko-KR')}`;
      else if (dCrit > 0) deltaLabelKo = `무기 치명타 +${dCrit}%`;
    } else if (armour) {
      const withoutSnap = evaluateArmourSnapshot(base, withoutAcc, qualityCeiling);
      const parts: string[] = [];
      if (armour.targetMaxQ20.armour - withoutSnap.armour > 0) {
        parts.push(`방어도 +${(armour.targetMaxQ20.armour - withoutSnap.armour).toLocaleString('ko-KR')}`);
      }
      if (armour.targetMaxQ20.evasion - withoutSnap.evasion > 0) {
        parts.push(`회피 +${(armour.targetMaxQ20.evasion - withoutSnap.evasion).toLocaleString('ko-KR')}`);
      }
      if (armour.targetMaxQ20.energyShield - withoutSnap.energyShield > 0) {
        parts.push(`ES +${(armour.targetMaxQ20.energyShield - withoutSnap.energyShield).toLocaleString('ko-KR')}`);
      }
      if (parts.length > 0) deltaLabelKo = parts.join(' · ');
    }
    return {
      modId: entry.mod.id,
      labelKo: friendlyModLabelKo(entry.mod),
      side: entry.mod.type,
      tier: entry.mod.tier,
      source: entry.source,
      maxRollText: fillModLinesAtFraction(entry.mod.lines, 1).join(' / '),
      deltaLabelKo,
    };
  });

  const combinedModObjects = combinedMods.map((c) => c.mod);
  const virtualItemTextMin = buildVirtualItemText(db, base, ilvl, quality, sockets, combinedModObjects, 0);
  const virtualItemTextMid = buildVirtualItemText(db, base, ilvl, quality, sockets, combinedModObjects, 0.5);
  const virtualItemTextMax = buildVirtualItemText(db, base, ilvl, qualityCeiling, sockets, combinedModObjects, 1);

  let headlineKo = `${base.nameKo ?? base.nameEn} (iLv ${ilvl})`;
  let sublineKo = '목표 옵션을 선택하면 최대 스펙 천장이 실시간으로 계산됩니다.';

  if (weapon) {
    headlineKo = `최대 총 DPS ${weapon.targetMaxQ20.totalDps.toLocaleString('ko-KR')} (품질 ${qualityCeiling}% 기준)`;
    sublineKo = `현재 ${weapon.current.totalDps.toLocaleString('ko-KR')} → 목표 최소 ${weapon.targetMin.totalDps.toLocaleString('ko-KR')} ~ 최대 ${weapon.targetMaxQ20.totalDps.toLocaleString('ko-KR')} (pDPS ${weapon.targetMaxQ20.pDps} · eDPS ${weapon.targetMaxQ20.eDps} · 공속 ${weapon.targetMaxQ20.aps} · 치확 ${weapon.targetMaxQ20.critChancePct}%)`;
  } else if (armour) {
    const parts: string[] = [];
    if (armour.targetMaxQ20.armour > 0) parts.push(`방어도 ${armour.targetMaxQ20.armour.toLocaleString('ko-KR')}`);
    if (armour.targetMaxQ20.evasion > 0) parts.push(`회피 ${armour.targetMaxQ20.evasion.toLocaleString('ko-KR')}`);
    if (armour.targetMaxQ20.energyShield > 0) parts.push(`에너지 보호막 ${armour.targetMaxQ20.energyShield.toLocaleString('ko-KR')}`);
    if (armour.targetMaxQ20.blockPct > 0) parts.push(`막기 ${armour.targetMaxQ20.blockPct}%`);
    headlineKo = `최대 방어 스펙: ${parts.join(' · ') || '일반 방어구'} (품질 ${qualityCeiling}% 기준)`;
    sublineKo = `현재 합계 ${armour.current.totalDefence.toLocaleString('ko-KR')} → 목표 최소 ${armour.targetMin.totalDefence.toLocaleString('ko-KR')} ~ 최대 ${armour.targetMaxQ20.totalDefence.toLocaleString('ko-KR')}`;
  } else {
    const bits: string[] = [];
    if (maxAcc.summary.skillLevels > 0) bits.push(`스킬 +${maxAcc.summary.skillLevels}`);
    if (maxAcc.summary.moveSpeedPct > 0) bits.push(`이속 +${maxAcc.summary.moveSpeedPct}%`);
    if (maxAcc.summary.spellOrEleDamagePct > 0) bits.push(`피해 +${maxAcc.summary.spellOrEleDamagePct}%`);
    if (maxAcc.summary.maxLife > 0) bits.push(`생명력 +${maxAcc.summary.maxLife}`);
    if (maxAcc.summary.spirit > 0) bits.push(`정신력 +${maxAcc.summary.spirit}`);
    if (maxAcc.summary.totalEleRes > 0) bits.push(`원소 저항 합 +${maxAcc.summary.totalEleRes}%`);
    if (maxAcc.summary.chaosRes > 0) bits.push(`카오스 저항 +${maxAcc.summary.chaosRes}%`);
    if (maxAcc.summary.castSpeedPct > 0) bits.push(`시속 +${maxAcc.summary.castSpeedPct}%`);
    if (maxAcc.summary.attackSpeedPct > 0) bits.push(`공속 +${maxAcc.summary.attackSpeedPct}%`);
    if (bits.length > 0) {
      headlineKo = `목표 최대 수치 천장: ${bits.slice(0, 4).join(' · ')}`;
      sublineKo = `선택한 ${combinedModObjects.length}개 옵션이 현재 iLv(${ilvl}) 최고 롤로 붙었을 때의 합산입니다.`;
    }
  }

  return {
    kind,
    baseNameKo: base.nameKo ?? base.nameEn,
    ilvl,
    qualityApplied: quality,
    qualityCeiling,
    weapon,
    armour,
    summary: {
      current: currentAcc.summary,
      targetMin: minAcc.summary,
      targetMax: maxAcc.summary,
    },
    contributions,
    virtualItemTextMin,
    virtualItemTextMid,
    virtualItemTextMax,
    headlineKo,
    sublineKo,
  };
}

// --- E. Curated Beginner-Friendly Slot Craft Presets ---

function pickBestModByPatterns(
  pool: readonly CraftMod[],
  patterns: readonly RegExp[],
  usedGroups: Set<string>,
  sideCounts: { Prefix: number; Suffix: number },
  limit: number,
  preferTopTier = true,
): CraftMod | null {
  for (const pat of patterns) {
    const matches = pool.filter(
      (m) =>
        !usedGroups.has(m.group) &&
        sideCounts[m.type] < limit &&
        (pat.test(m.group) || m.lines.some((l) => pat.test(l))),
    );
    if (!matches.length) continue;
    matches.sort((a, b) => b.level - a.level);
    const chosen = preferTopTier ? matches[0] : matches[Math.min(1, matches.length - 1)];
    usedGroups.add(chosen.group);
    sideCounts[chosen.type] += 1;
    return chosen;
  }
  return null;
}

export function getSlotCraftPresets(db: CraftDb, base: CraftBase, ilvl: number): SlotCraftPreset[] {
  const pool = eligibleCraftMods(db, base.id, ilvl);
  if (!pool.length) return [];
  const limit = affixesPerSide(base);
  const presets: SlotCraftPreset[] = [];

  const buildPreset = (
    id: string,
    nameKo: string,
    tierTagKo: SlotCraftPreset['tierTagKo'],
    summaryKo: string,
    slotPatterns: ReadonlyArray<readonly RegExp[]>,
    preferTopTier = true,
  ) => {
    const usedGroups = new Set<string>();
    const sideCounts = { Prefix: 0, Suffix: 0 };
    const picked: CraftMod[] = [];
    for (const patterns of slotPatterns) {
      const m = pickBestModByPatterns(pool, patterns, usedGroups, sideCounts, limit, preferTopTier);
      if (m) picked.push(m);
    }
    if (picked.length >= 2) {
      presets.push({
        id,
        nameKo,
        tierTagKo,
        summaryKo,
        targetModIds: picked.map((m) => m.id),
        resolvedLabelsKo: picked.map((m) => `${friendlyModLabelKo(m)} (${m.tier ? `T${m.tier}` : `iLv ${m.level}`})`),
      });
    }
  };

  const isWarstaff =
    base.subType === 'Warstaff' || base.itemClass === 'Warstaff' || base.tags.includes('warstaff');
  const isCasterWeapon = !isWarstaff && ['Wand', 'Staff', 'Sceptre'].includes(base.slot);
  const isPhysWeapon = !isCasterWeapon && (base.weapon.PhysicalDamageMax ?? 0) > 0;

  if (isCasterWeapon) {
    buildPreset(
      'caster-endgame',
      '주문 캐스터 종결 (주문 피해 + 스킬 레벨 + 시전 속도 + 주문 치명타)',
      '종결 (T1)',
      '스킬 레벨과 주문 피해·시전 속도를 함께 챙겨 주문 화력을 극대화하는 조합입니다.',
      [
        [/^WeaponCasterDamagePrefix$/i, /increased Spell Damage/i],
        [/^IncreaseSocketedGemLevel$/i, /to Level of all .* Skills/i],
        [/^IncreasedCastSpeed$/i],
        [/^SpellCriticalStrikeChanceIncrease$/i, /^CriticalStrikeMultiplier$/i],
      ],
      true,
    );
    buildPreset(
      'caster-budget',
      '주문 실속 스타터 (주문 피해 + 마나/정신력 + 시속)',
      '실속 가성비',
      '적은 예산으로 스킬 레벨 또는 주문 피해 + 시전 속도 2~3유효를 먼저 확보하는 조합입니다.',
      [
        [/^WeaponCasterDamagePrefix$/i, /^LocalIncreasedSpiritPercent$/i, /^BaseSpirit$/i],
        [/^IncreasedMana$/i, /^BaseSpirit$/i],
        [/^IncreasedCastSpeed$/i],
      ],
      false,
    );
  } else if (isPhysWeapon) {
    buildPreset(
      'phys-endgame',
      '순수 물리 종결 (물리% + 플랫 + 공속 + 치명타)',
      '종결 (T1)',
      '물리 DPS 천장을 노리는 정석 조합입니다. 물리% 또는 플랫 물리를 분열 고정하는 것이 핵심입니다.',
      [
        [/^LocalPhysicalDamagePercent$/i],
        [/^PhysicalDamage$/i],
        [/^LocalIncreasedPhysicalDamagePercentAndAccuracyRating$/i],
        [/^IncreasedAttackSpeed$/i],
        [/^CriticalStrikeChanceIncrease$/i, /^AdditionalArrows$/i, /^IncreaseSocketedGemLevel$/i],
      ],
      true,
    );
    buildPreset(
      'ele-attack',
      '원소 트리플 플랫 공격 무기 (번개 + 냉기 + 화염 + 공속)',
      '실속 가성비',
      '물리 하이브리드보다 확보가 쉬워 가성비 높게 eDPS를 뽑는 원소 공격 조합입니다.',
      [
        [/^LightningDamage$/i],
        [/^ColdDamage$/i],
        [/^FireDamage$/i],
        [/^IncreasedAttackSpeed$/i],
        [/^CriticalStrikeChanceIncrease$/i, /^IncreaseSocketedGemLevel$/i],
      ],
      true,
    );
  } else if (base.slot === 'Boots') {
    buildPreset(
      'boots-endgame',
      '종결 이속 장화 (최고 이동 속도 + 생명력/보호막 + 이중 저항)',
      '종결 (T1)',
      '이동 속도 T1을 중심으로 생존과 저항을 채우는 장화 정석 제작 목표입니다.',
      [
        [/^MovementVelocity$/i, /Movement Speed/i],
        [/^IncreasedLife$/i, /^IncreasedEnergyShield$/i, /^DefencesPercent$/i],
        [/^FireResistance$/i, /^ColdResistance$/i, /^LightningResistance$/i],
        [/^ChaosResistance$/i, /^ColdResistance$/i, /^LightningResistance$/i],
      ],
      true,
    );
  } else if (base.slot === 'Gloves') {
    buildPreset(
      'gloves-offence',
      '공격·생존 균형 장갑 (생명력/ES + 플랫 피해 + 공격 속도 + 저항)',
      '종결 (T1)',
      '장갑 전용 공격 속도·플랫 피해와 생명력/저항을 함께 챙기는 실전 종결 목표입니다.',
      [
        [/^IncreasedLife$/i, /^IncreasedEnergyShield$/i, /^BaseLocalDefences$/i],
        [/^PhysicalDamage$/i, /^LightningDamage$/i, /^ColdDamage$/i, /^FireDamage$/i],
        [/^IncreasedAttackSpeed$/i, /^CriticalStrikeMultiplier$/i, /^IncreaseSocketedGemLevel$/i],
        [/^FireResistance$/i, /^ColdResistance$/i, /^LightningResistance$/i, /^ChaosResistance$/i],
      ],
      true,
    );
    buildPreset(
      'gloves-defence',
      '방어 특화 장갑 (방어/ES% + 플랫 방어 + 이중 저항)',
      '실속 가성비',
      '방어구 자체 수치와 저항 보강에 집중하는 안정적인 장갑 제작 목표입니다.',
      [
        [/^DefencesPercent$/i, /^IncreasedPhysicalDamageReductionRatingPercent$/i, /^EvasionRatingPercent$/i],
        [/^BaseLocalDefences$/i, /^IncreasedEnergyShield$/i, /^IncreasedLife$/i],
        [/^FireResistance$/i, /^ColdResistance$/i, /^LightningResistance$/i],
        [/^ChaosResistance$/i, /^ColdResistance$/i, /^LightningResistance$/i],
      ],
      true,
    );
  } else if (Object.keys(base.armour).length > 0) {
    const hasEs = (base.armour.EnergyShield ?? 0) > 0;
    buildPreset(
      'armour-endgame',
      hasEs ? '고보호막 종결 방어구 (ES% + 플랫 ES + 이중 저항)' : '고방어 종결 방어구 (방어% + 플랫 + 생명력 + 저항)',
      '종결 (T1)',
      '방어구 자체 수치 천장을 극대화한 뒤 접미어에 저항과 정신력/능력치를 채우는 조합입니다.',
      hasEs
        ? [
            [/^DefencesPercent$/i, /increased Energy Shield/i],
            [/^IncreasedEnergyShield$/i, /^BaseLocalDefences$/i],
            [/^BaseLocalDefencesAndDefencePercent$/i, /^BaseSpirit$/i, /^IncreasedLife$/i],
            [/^FireResistance$/i, /^ColdResistance$/i, /^LightningResistance$/i],
            [/^ChaosResistance$/i, /^ColdResistance$/i, /^Intelligence$/i],
          ]
        : [
            [/^IncreasedLife$/i],
            [/^DefencesPercent$/i, /^IncreasedPhysicalDamageReductionRatingPercent$/i, /^EvasionRatingPercent$/i],
            [/^IncreasedPhysicalDamageReductionRating$/i, /^IncreasedEvasionRating$/i, /^BaseLocalDefences$/i],
            [/^FireResistance$/i, /^ColdResistance$/i, /^LightningResistance$/i],
            [/^ChaosResistance$/i, /^ColdResistance$/i, /^Strength$/i],
          ],
      true,
    );
  } else if (base.slot === 'Amulet') {
    buildPreset(
      'amulet-endgame',
      '종결 목걸이 (스킬 레벨 + 생명력/정신력 + 치명타/저항)',
      '종결 (T1)',
      '목걸이 전용 핵심인 +스킬 레벨과 정신력/생명력을 함께 노리는 고가치 조합입니다.',
      [
        [/^BaseSpirit$/i, /^IncreasedLife$/i],
        [/^IncreasedLife$/i, /^IncreasedEnergyShield$/i, /^IncreasedMana$/i],
        [/^IncreaseSocketedGemLevel$/i, /to Level of all/i],
        [/^AllResistances$/i, /^ChaosResistance$/i, /^CriticalStrikeMultiplier$/i],
      ],
      true,
    );
  } else if (base.slot === 'Ring' || base.slot === 'Belt' || base.slot === 'Quiver') {
    buildPreset(
      'acc-endgame',
      '생존 + 화력 균형 종결 (생명력 + 플랫 피해 + 이중 저항)',
      '종결 (T1)',
      '거래소 수요가 가장 탄탄한 생명력 + 공격/원소 피해 + 저항 조합입니다.',
      [
        [/^IncreasedLife$/i, /^IncreasedEnergyShield$/i],
        [/^PhysicalDamage$/i, /^LightningDamage$/i, /^ColdDamage$/i, /^FireDamage$/i, /^IncreasedWeaponElementalDamagePercent$/i],
        [/^FireResistance$/i, /^ColdResistance$/i, /^LightningResistance$/i, /^IncreasedAttackSpeed$/i],
        [/^ChaosResistance$/i, /^AllResistances$/i, /^CriticalStrikeChanceIncrease$/i],
      ],
      true,
    );
  } else {
    buildPreset(
      'generic-top',
      '핵심 상위 옵션 2유효 조합',
      '입문 추천',
      '현재 아이템 레벨에서 가장 우선순위가 높은 접두·접미 조합입니다.',
      [
        [/Damage|Life|EnergyShield|Armour|Evasion/i],
        [/Speed|Crit|Resistance|Attributes/i],
      ],
      true,
    );
  }

  return presets;
}

// --- F. Step-by-Step Friendly Crafting Roadmap ---

function buildAnalyticStrategyRows(
  db: CraftDb,
  base: CraftBase,
  ilvl: number,
  targetModIds: readonly string[],
  targetMods: readonly CraftMod[],
  prices: Readonly<Record<string, number>>,
): CraftStrategyComparisonRow[] {
  if (!targetModIds.length || base.probabilityModel === 'unavailable') return [];

  const rows: CraftStrategyComparisonRow[] = [];
  const p50Factor = Math.LN2; // Geometric median = ln(2) / p ≈ 0.693 * E[N]
  const p90Factor = Math.log(10); // 90th percentile = ln(10) / p ≈ 2.303 * E[N]

  const fromOdds = (
    strategyId: CraftStrategyComparisonRow['strategyId'],
    nameKo: string,
    summaryKo: string,
    odds: ReturnType<typeof calculateDeterministicCraftOdds>,
    extraFixedCostEx = 0,
  ): CraftStrategyComparisonRow => {
    const expAtt = odds.expectedAttempts;
    const expCost = odds.expectedCostEx !== null ? odds.expectedCostEx + extraFixedCostEx : null;
    const p50Cost =
      odds.expectedCostEx !== null
        ? Math.max(odds.unitCostEx ?? 0, odds.expectedCostEx * p50Factor) + extraFixedCostEx
        : null;
    const p90Cost =
      odds.confidence90CostEx !== null
        ? odds.confidence90CostEx + extraFixedCostEx
        : odds.expectedCostEx !== null
          ? odds.expectedCostEx * p90Factor + extraFixedCostEx
          : null;
    return {
      strategyId,
      nameKo,
      summaryKo,
      hitProbability: odds.singleAttemptProbability,
      expectedAttempts: expAtt,
      expectedCostEx: expCost,
      p50CostEx: p50Cost,
      p90CostEx: p90Cost,
      averageSpent: {},
      missingPrices: odds.missingPrices,
      isRecommended: false,
      applicable: true,
    };
  };

  // 1. Chaos Spam
  try {
    const chaosOdds = calculateDeterministicCraftOdds(db, {
      baseId: base.id,
      ilvl,
      targetModIds,
      method: 'chaos',
      tier: 'normal',
      matchTierOrBetter: true,
      prices,
    });
    rows.push(
      fromOdds(
        'chaos_spam',
        '카오스 스팸 (Chaos Spam)',
        '희귀 상태에서 목표 조합이 뜰 때까지 카오스 오브 반복 (해석적 기대값)',
        chaosOdds,
      ),
    );
  } catch (err) {
    rows.push({
      strategyId: 'chaos_spam',
      nameKo: '카오스 스팸 (Chaos Spam)',
      summaryKo: '카오스 오브 반복',
      hitProbability: 0,
      expectedAttempts: null,
      expectedCostEx: null,
      p50CostEx: null,
      p90CostEx: null,
      averageSpent: {},
      missingPrices: [],
      isRecommended: false,
      applicable: false,
      skipReason: err instanceof Error ? err.message : '미지원 베이스',
    });
  }

  // 2. Essence + Exalt
  const targetGroups = new Set(targetMods.map((m) => m.group));
  const bestEssence = availableEssences(db, base).find((ess) =>
    resolveEssenceChoices(db, base, ess).some((m) => targetGroups.has(m.group)),
  );
  if (bestEssence) {
    try {
      const essOdds = calculateDeterministicCraftOdds(db, {
        baseId: base.id,
        ilvl,
        targetModIds,
        method: 'essence',
        essenceId: bestEssence.id,
        matchTierOrBetter: true,
        prices,
      });
      rows.push(
        fromOdds(
          'essence_exalt',
          '에센스 확정 + 엑잘 슬램 (Essence + Exalt)',
          `${bestEssence.nameKo ?? bestEssence.nameEn}로 핵심 1유효 확정 후 잔여 슬롯 노리기`,
          essOdds,
        ),
      );
    } catch {
      rows.push({
        strategyId: 'essence_exalt',
        nameKo: '에센스 확정 + 엑잘 슬램',
        summaryKo: '에센스 확정 출발',
        hitProbability: 0,
        expectedAttempts: null,
        expectedCostEx: null,
        p50CostEx: null,
        p90CostEx: null,
        averageSpent: {},
        missingPrices: [],
        isRecommended: false,
        applicable: false,
        skipReason: '이 목표 조합에 에센스 경로를 적용할 수 없습니다.',
      });
    }
  } else {
    rows.push({
      strategyId: 'essence_exalt',
      nameKo: '에센스 확정 + 엑잘 슬램',
      summaryKo: '목표 옵션을 직접 보장하는 에센스 없음',
      hitProbability: 0,
      expectedAttempts: null,
      expectedCostEx: null,
      p50CostEx: null,
      p90CostEx: null,
      averageSpent: {},
      missingPrices: [],
      isRecommended: false,
      applicable: false,
      skipReason: '선택한 목표에 일치하는 확정 에센스가 없습니다.',
    });
  }

  // 3. Fracture Lock + Reroll (lock hardest target at 1/4 odds, then roll remaining)
  if (!specialCraftBase(base) && targetMods.length >= 2) {
    const sorted = [...targetMods].sort((a, b) => b.level - a.level);
    const hardest = sorted[0];
    const remainingIds = sorted.slice(1).map((m) => m.id);
    const fractureEx = lookupPriceEx(prices, 'Fracturing Orb');
    try {
      const remOdds = calculateDeterministicCraftOdds(db, {
        baseId: base.id,
        ilvl,
        targetModIds: remainingIds,
        method: 'chaos',
        tier: 'normal',
        matchTierOrBetter: true,
        prices,
      });
      // Expected 4 fracturing orb attempts to lock 1 chosen target on a 4-mod rare.
      const lockCostEx = fractureEx !== null ? fractureEx * 4 : 0;
      const missingPrices = fractureEx === null ? [...remOdds.missingPrices, 'Fracturing Orb'] : remOdds.missingPrices;
      const row = fromOdds(
        'fracture_roll',
        '분열 잠금 + 반복 재련 (Fractured Lock)',
        `[${friendlyModLabelKo(hardest)}] 분열 고정(1/4 확률 기대 4회분 반영) 후 나머지 ${remainingIds.length}개 재련`,
        remOdds,
        lockCostEx,
      );
      row.missingPrices = [...new Set(missingPrices)];
      if (fractureEx === null) {
        row.expectedCostEx = null;
        row.p50CostEx = null;
        row.p90CostEx = null;
      }
      rows.push(row);
    } catch {
      // Skip if remaining odds cannot be computed
    }
  } else {
    rows.push({
      strategyId: 'fracture_roll',
      nameKo: '분열 잠금 + 반복 재련 (Fractured Lock)',
      summaryKo: '목표 2개 이상 일반 장비에서 핵심 T1 분열 고정',
      hitProbability: 0,
      expectedAttempts: null,
      expectedCostEx: null,
      p50CostEx: null,
      p90CostEx: null,
      averageSpent: {},
      missingPrices: [],
      isRecommended: false,
      applicable: false,
      skipReason: '분열 고정 전략은 목표 옵션 2개 이상의 일반 장비에 적용됩니다.',
    });
  }

  // 4. Omen-Guided Side Targeting (Prefix or Suffix Exalt)
  const prefixCount = targetMods.filter((m) => m.type === 'Prefix').length;
  const suffixCount = targetMods.filter((m) => m.type === 'Suffix').length;
  if (!specialCraftBase(base) && (prefixCount === 0 || suffixCount === 0)) {
    const omenMethod = prefixCount > 0 ? 'omen_prefix' : 'omen_suffix';
    try {
      const omenOdds = calculateDeterministicCraftOdds(db, {
        baseId: base.id,
        ilvl,
        targetModIds,
        method: omenMethod,
        tier: 'normal',
        matchTierOrBetter: true,
        prices,
      });
      rows.push(
        fromOdds(
          'omen_guided',
          omenMethod === 'omen_prefix' ? '접두 징조 정밀 제작 (Sinistral Omen)' : '접미 징조 정밀 제작 (Dextral Omen)',
          `${omenMethod === 'omen_prefix' ? '접두어' : '접미어'}만 겨냥해 불필요한 반대쪽 풀을 차단`,
          omenOdds,
        ),
      );
    } catch {
      // Fall through
    }
  } else if (!specialCraftBase(base)) {
    // Mixed prefix + suffix targets: evaluate Prefix Omen for prefixes + Suffix Omen for suffixes combined
    try {
      const preIds = targetMods.filter((m) => m.type === 'Prefix').map((m) => m.id);
      const sufIds = targetMods.filter((m) => m.type === 'Suffix').map((m) => m.id);
      const preOdds = calculateDeterministicCraftOdds(db, {
        baseId: base.id,
        ilvl,
        targetModIds: preIds,
        method: 'omen_prefix',
        tier: 'normal',
        matchTierOrBetter: true,
        prices,
      });
      const sufOdds = calculateDeterministicCraftOdds(db, {
        baseId: base.id,
        ilvl,
        targetModIds: sufIds,
        method: 'omen_suffix',
        tier: 'normal',
        matchTierOrBetter: true,
        prices,
      });
      const totalAttempts =
        preOdds.expectedAttempts !== null && sufOdds.expectedAttempts !== null
          ? preOdds.expectedAttempts + sufOdds.expectedAttempts
          : null;
      const totalCost =
        preOdds.expectedCostEx !== null && sufOdds.expectedCostEx !== null
          ? preOdds.expectedCostEx + sufOdds.expectedCostEx
          : null;
      const totalP90 =
        preOdds.confidence90CostEx !== null && sufOdds.confidence90CostEx !== null
          ? preOdds.confidence90CostEx + sufOdds.confidence90CostEx
          : totalCost !== null
            ? totalCost * p90Factor
            : null;
      rows.push({
        strategyId: 'omen_guided',
        nameKo: '좌·우측 징조 분리 제작 (Prefix/Suffix Omen)',
        summaryKo: `접두 ${preIds.length}개(좌측 징조) + 접미 ${sufIds.length}개(우측 징조)를 분리 공략`,
        hitProbability: preOdds.singleAttemptProbability * sufOdds.singleAttemptProbability,
        expectedAttempts: totalAttempts,
        expectedCostEx: totalCost,
        p50CostEx: totalCost !== null ? totalCost * p50Factor : null,
        p90CostEx: totalP90,
        averageSpent: {},
        missingPrices: [...new Set([...preOdds.missingPrices, ...sufOdds.missingPrices])],
        isRecommended: false,
        applicable: true,
      });
    } catch {
      // Skip if unavailable
    }
  }

  // Mark cheapest applicable strategy as recommended
  let bestIdx = -1;
  let bestCost = Infinity;
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    if (r.applicable && r.expectedCostEx !== null && r.expectedCostEx < bestCost) {
      bestCost = r.expectedCostEx;
      bestIdx = i;
    }
  }
  if (bestIdx >= 0) {
    rows[bestIdx] = { ...rows[bestIdx], isRecommended: true };
  }
  return rows;
}

export function buildGuidedCraftPlan(
  db: CraftDb,
  inspected: InspectedCraftItem,
  targetModIds: readonly string[],
  prices: Readonly<Record<string, number>> = {},
): GuidedCraftPlan {
  const { base, ilvl, rarity, corrupted, mirrored, openPrefixes, openSuffixes, hasFractured } = inspected;
  const targetMods = targetModIds
    .map((id) => getCraftDbMod(db, id))
    .filter((m): m is CraftMod => Boolean(m));

  const existingGroups = new Set(inspected.mods.map((m) => m.mod.group));
  const hitTargets = targetMods.filter((t) => existingGroups.has(t.group));
  const missingTargets = targetMods.filter((t) => !existingGroups.has(t.group));
  const missingPrefixes = missingTargets.filter((m) => m.type === 'Prefix');
  const missingSuffixes = missingTargets.filter((m) => m.type === 'Suffix');

  // Matching essences for missing (or all) targets
  const essenceTargets = missingTargets.length > 0 ? missingTargets : targetMods;
  const targetGroupSet = new Set(essenceTargets.map((m) => m.group));
  const matchingEssences: DeterministicModSource[] = [];
  for (const ess of availableEssences(db, base)) {
    const choices = resolveEssenceChoices(db, base, ess);
    const hit = choices.find((m) => targetGroupSet.has(m.group));
    if (hit) {
      matchingEssences.push({
        kind: 'essence',
        nameKo: ess.nameKo ?? ess.nameEn,
        nameEn: ess.nameEn,
        detailKo: `${friendlyModLabelKo(hit)} 확정`,
        priceEx: lookupPriceEx(prices, ess.nameEn),
      });
    }
  }

  const matchingAlloysAndEmotions = findAlloysAndEmotionsForBase(base, prices);
  const category = detectItemCategory(base.itemClass ?? base.slot, base.nameEn);
  const forgemarkId = resolveForgemarkMaterial(category);
  const forgemarkMat = forgemarkId ? FORGEMARK_MATERIALS[forgemarkId] : null;
  const forgemarkNoteKo = forgemarkMat
    ? `1.0 각인 재련 대상 부위입니다. [${forgemarkMat.nameKo}] (${lookupPriceEx(prices, forgemarkMat.nameEn) !== null ? `${lookupPriceEx(prices, forgemarkMat.nameEn)} Ex` : '시세 참고'}) + 피 약병으로 전용 혈흔 접미 후보를 노릴 수 있습니다.`
    : null;

  const mat = (nameKo: string, nameEn: string, noteKo?: string): GuidedCraftMaterial => ({
    nameKo,
    nameEn,
    unitPriceEx: lookupPriceEx(prices, nameEn),
    noteKo,
  });

  // Fast exact analytical 4-strategy comparison (<2ms, works even for 4-5 T1 targets)
  const strategyRows = buildAnalyticStrategyRows(db, base, ilvl, targetModIds, targetMods, prices);
  const bestStrategy =
    strategyRows.find((r) => r.isRecommended && r.applicable) ??
    strategyRows.find((r) => r.applicable) ??
    null;

  const steps: GuidedCraftStep[] = [];
  let stepNo = 1;

  if (corrupted || mirrored) {
    steps.push({
      stepNumber: stepNo++,
      phaseKo: '제작 불가',
      titleKo: mirrored
        ? '복제(Mirrored) 상태라 추가 화폐 제작이 불가능합니다'
        : '타락(Corrupted) 상태라 추가 화폐 제작이 불가능합니다',
      actionSummaryKo:
        '이 아이템은 그대로 사용하거나 거래소에 판매하고, 새 미타락·미복제 베이스로 제작을 시작하세요.',
      whyKo: mirrored
        ? 'PoE 2에서 복제된 장비는 화폐·품질·소켓·에센스를 전혀 적용할 수 없습니다.'
        : 'PoE 2에서 타락한 장비는 화폐·품질·소켓·에센스를 전혀 적용할 수 없습니다.',
      riskLevel: 'high',
      materials: [],
      glossaryKeys: ['vaal'],
    });
  } else if (rarity === 'Unique') {
    if (inspected.quality < 20 && (Object.keys(base.weapon).length > 0 || Object.keys(base.armour).length > 0)) {
      const qualNameKo = Object.keys(base.weapon).length > 0 ? '대장장이의 숫돌 (무기 품질 20%)' : '방어구 장인의 고철 (방어구 품질 20%)';
      const qualNameEn = Object.keys(base.weapon).length > 0 ? "Blacksmith's Whetstone" : "Armourer's Scrap";
      steps.push({
        stepNumber: stepNo++,
        phaseKo: '1단계 · 품질 & 소켓',
        titleKo: `품질 20% 및 최대 룬 홈 확보 (현재 품질 +${inspected.quality}%)`,
        actionSummaryKo: '고유 장비도 품질 20%와 장인의 오브(룬 홈)는 안전하게 적용할 수 있습니다.',
        whyKo: '품질은 무기 물리 피해와 방어구 수치에 곱연산으로 적용되며, 룬·영혼 핵 슬롯을 최대로 열어 두는 것이 기본입니다.',
        riskLevel: 'safe',
        materials: [mat(qualNameKo, qualNameEn), mat('장인의 오브 (룬 홈)', "Artificer's Orb")],
        glossaryKeys: ['affix'],
      });
    }
    steps.push({
      stepNumber: stepNo++,
      phaseKo: '2단계 · 고유(유니크) 강화 한계',
      titleKo: '일반 화폐 제작 불가 — 신성한 오브(수치 리롤) · 바알 오브(타락)만 가능',
      actionSummaryKo:
        '고유 아이템에는 카오스·엑잘티드·에센스·징조를 사용할 수 없습니다. 핵심 고유 옵션의 수치가 낮을 때만 신성한 오브로 리롤하고, 바알 오브(타락)는 여분이 있을 때만 최후의 선택으로 시도하세요.',
      whyKo: '고유 아이템은 정해진 고유 옵션 조합을 가지며, 일반 희귀 제작 시스템을 따르지 않습니다.',
      riskLevel: 'moderate',
      materials: [
        mat('신성한 오브', 'Divine Orb', '고유 옵션 수치 범위 내 리롤'),
        mat('바알 오브', 'Vaal Orb', '고위험 타락(추가 소켓/인챈트 또는 손상)'),
      ],
      stopOrSellTipKo: '신성한 오브 1개 가격보다 더 높은 롤의 매물을 거래소에서 사는 편이 저렴할 때가 많으니 [아이템 감정 · 시세 확인] 탭에서 먼저 비교하세요.',
      glossaryKeys: ['vaal'],
    });
  } else {
    // Step 1: Base & quality / iLv prep
    const ilvlReport = analyzeIlvlCutoffs(db, base, ilvl, targetModIds);
    const lockedTargetCount = targetMods.filter((t) => t.level > ilvl).length;
    if (lockedTargetCount > 0 || ilvlReport.status === 'low_ilvl') {
      steps.push({
        stepNumber: stepNo++,
        phaseKo: '1단계 · 베이스 점검',
        titleKo: `베이스 iLv 확인 (현재 iLv ${ilvl} → 권장 iLv ${ilvlReport.recommendedIlvl}+)`,
        actionSummaryKo:
          lockedTargetCount > 0
            ? `선택한 목표 중 ${lockedTargetCount}개가 현재 iLv보다 높은 레벨을 요구합니다. 상위 iLv 베이스로 교체하거나 목표 티어를 조정하세요.`
            : `현재 iLv ${ilvl}에서는 일부 T1 옵션(${ilvlReport.lockedT1Mods.length}종)이 잠겨 있습니다. 종결 제작이라면 iLv ${ilvlReport.recommendedIlvl}+ 베이스를 권장합니다.`,
        whyKo: '요구 iLv가 부족한 베이스에 고급 화폐를 쓰면 절대 T1이 뜨지 않아 화폐를 낭비하게 됩니다.',
        riskLevel: 'moderate',
        materials: [],
        stopOrSellTipKo: '가성비 실사용(T2~T3 목표)이라면 현재 베이스로 저렴하게만 제작하고 멈추세요.',
        glossaryKeys: ['ilvl', 'tier'],
      });
    } else if (inspected.quality < 20 && (Object.keys(base.weapon).length > 0 || Object.keys(base.armour).length > 0)) {
      const qualNameKo = Object.keys(base.weapon).length > 0 ? '대장장이의 숫돌 (무기 품질 20%)' : '방어구 장인의 고철 (방어구 품질 20%)';
      const qualNameEn = Object.keys(base.weapon).length > 0 ? "Blacksmith's Whetstone" : "Armourer's Scrap";
      steps.push({
        stepNumber: stepNo++,
        phaseKo: '1단계 · 베이스 준비',
        titleKo: `품질 20% & 룬 홈 먼저 작업 (현재 품질 +${inspected.quality}%)`,
        actionSummaryKo: '타락 전 품질 20%와 최대 룬 홈(장인의 오브)을 먼저 확보해 두면 물리 DPS·방어 천장이 1.2배 곱연산으로 오릅니다.',
        whyKo: 'PoE 2에서 품질은 최종 무기 물리 피해와 방어구 수치에 곱연산(More)으로 적용됩니다.',
        riskLevel: 'safe',
        materials: [mat(qualNameKo, qualNameEn), mat('장인의 오브 (룬 홈)', "Artificer's Orb")],
        glossaryKeys: ['affix'],
      });
    }

    // Step 2: Core target acquisition based on current rarity
    if (rarity === 'Normal') {
      const firstEss = matchingEssences[0];
      steps.push({
        stepNumber: stepNo++,
        phaseKo: '2단계 · 핵심 1유효 확보',
        titleKo: firstEss
          ? `[추천] ${firstEss.nameKo}로 핵심 옵션 확정 출발`
          : '상급/완벽 진화의 오브 + 확장의 오브로 마법 2유효 노리기',
        actionSummaryKo: firstEss
          ? `노멀 베이스에 ${firstEss.nameKo}를 바르면 "${firstEss.detailKo}"이 확정으로 붙은 마법/희귀 상태로 시작합니다.`
          : '진화의 오브(또는 상급/완벽 진화)로 1번째 유효옵을 띄우고, 확장의 오브로 2번째 옵션을 확인하세요.',
        whyKo: '처음부터 무작위 희귀로 올리는 것보다, 저렴한 단계에서 1~2개 핵심 고티어를 먼저 확보하는 편이 기대 비용이 훨씬 낮습니다.',
        riskLevel: 'safe',
        materials: firstEss
          ? [mat(firstEss.nameKo, firstEss.nameEn, firstEss.detailKo)]
          : [mat('진화의 오브', 'Orb of Transmutation'), mat('확장의 오브', 'Orb of Augmentation')],
        stopOrSellTipKo: '마법 단계에서 핵심 T1이 안 떴다면 제왕/엑잘을 쓰지 말고 새 노멀 베이스로 다시 시도하세요.',
        glossaryKeys: ['essence', 'tier'],
      });
    } else if (rarity === 'Magic') {
      const firstEss = matchingEssences[0];
      steps.push({
        stepNumber: stepNo++,
        phaseKo: '2단계 · 희귀 승급',
        titleKo: firstEss
          ? `${firstEss.nameKo} 또는 제왕의 오브로 희귀 승급`
          : '제왕의 오브로 희귀(3옵션) 승급',
        actionSummaryKo:
          hitTargets.length > 0
            ? `현재 유효 옵션 ${hitTargets.length}개를 확보했습니다! ${firstEss ? `상급 에센스(${firstEss.nameKo})로 2번째 유효옵을 확정 승급하거나 ` : ''}제왕의 오브로 희귀로 올리세요.`
            : '현재 마법 아이템에 원하는 핵심 옵션이 아직 없습니다. 새 베이스에 에센스/진화로 다시 시작하는 편이 저렴합니다.',
        whyKo: '마법(최대 2옵션)에서 희귀(최대 6옵션)로 넘어갈 때 상급 에센스를 쓰면 원하는 옵션을 확정으로 얹을 수 있습니다.',
        riskLevel: hitTargets.length > 0 ? 'safe' : 'moderate',
        materials: firstEss
          ? [mat(firstEss.nameKo, firstEss.nameEn, firstEss.detailKo), mat('제왕의 오브', 'Regal Orb')]
          : [mat('제왕의 오브', 'Regal Orb')],
        glossaryKeys: ['essence', 'affix'],
      });
    } else if (rarity === 'Rare') {
      // Check Fracture opportunity
      if (!hasFractured && inspected.mods.length >= 4 && hitTargets.some((t) => t.tier === 1 || t.level >= 75)) {
        steps.push({
          stepNumber: stepNo++,
          phaseKo: '2단계 · 종결 분기 (선택)',
          titleKo: '분열의 오브로 핵심 T1 고정 검토 (1/4 확률)',
          actionSummaryKo: `현재 희귀 옵션 ${inspected.mods.length}개 중 핵심 상위 옵션(${hitTargets.map((t) => friendlyModLabelKo(t)).slice(0, 2).join(', ')})이 붙어 있습니다. 종결 제작이라면 분열의 오브로 1개를 영구 고정할 수 있습니다.`,
          whyKo: '핵심 T1이 분열 고정되면 이후 카오스 오브나 깎아내기 징조로 나머지 칸을 안전하게 반복 재굴림할 수 있습니다.',
          riskLevel: 'high',
          materials: [mat('분열의 오브', 'Fracturing Orb', '4옵션 이상 희귀 전용 · 1/4 확률')],
          stopOrSellTipKo: '분열의 오브 가격 대비 현재 상태 그대로 팔아도 충분히 수익이 난다면 분열 도박 없이 판매하는 게 안전합니다.',
          glossaryKeys: ['fracture', 'tier'],
        });
      }

      // Open prefix / suffix filling with Omens
      if ((missingPrefixes.length > 0 && openPrefixes > 0) || (missingSuffixes.length > 0 && openSuffixes > 0)) {
        const focusPrefix = missingPrefixes.length > 0 && openPrefixes > 0;
        const focusSuffix = missingSuffixes.length > 0 && openSuffixes > 0;
        const omenMats: GuidedCraftMaterial[] = [mat('엑잘티드 오브', 'Exalted Orb')];
        if (focusPrefix && !focusSuffix) {
          omenMats.push(mat('좌측 고귀의 징조 (접두 전용)', 'Omen of Sinistral Exaltation'));
        } else if (focusSuffix && !focusPrefix) {
          omenMats.push(mat('우측 고귀의 징조 (접미 전용)', 'Omen of Dextral Exaltation'));
        }
        steps.push({
          stepNumber: stepNo++,
          phaseKo: '3단계 · 빈칸 정밀 채우기',
          titleKo:
            focusPrefix && focusSuffix
              ? `열린 접두 ${openPrefixes}칸 · 접미 ${openSuffixes}칸 엑잘티드 채우기`
              : focusPrefix
                ? `열린 접두 ${openPrefixes}칸에 좌측 고귀의 징조 + 엑잘티드`
                : `열린 접미 ${openSuffixes}칸에 우측 고귀의 징조 + 엑잘티드`,
          actionSummaryKo: `남은 목표(${missingTargets.slice(0, 3).map(friendlyModLabelKo).join(', ')})가 있는 쪽만 징조로 지정해 엑잘티드 오브를 적용하세요.`,
          whyKo: '반대쪽 빈칸에 원치 않는 잡옵션이 붙는 것을 막고 원하는 접두/접미 풀에서만 확률을 뽑을 수 있습니다.',
          riskLevel: 'moderate',
          materials: omenMats,
          stopOrSellTipKo: '유효 3~4개가 이미 모였고 시세가 만족스럽다면 무리하게 6옵션 풀작을 노리기보다 여기서 완성/판매하세요.',
          glossaryKeys: ['omen', 'affix'],
        });
      } else if (missingTargets.length > 0) {
        // Need to remove/reroll junk mods
        steps.push({
          stepNumber: stepNo++,
          phaseKo: '3단계 · 잡옵션 정리 & 재굴림',
          titleKo: hasFractured
            ? '분열 고정 유지 + 깎아내기 징조 / 카오스 오브로 잡옵션 교체'
            : '깎아내기 징조(최저 iLv 제거) 또는 소멸 징조로 빈칸 확보',
          actionSummaryKo:
            '빈칸이 부족합니다. 가장 낮은 요구 레벨의 잡옵션이 붙어 있다면 깎아내기 징조 + 카오스 오브로 그 옵션만 정밀 교체하고, 그렇지 않다면 좌측/우측 소멸 징조로 빈칸을 만든 뒤 다시 시도하세요.',
          whyKo: '일반 소멸/카오스는 아껴둔 유효 옵션까지 지울 위험이 크므로, 고가 반제품은 징조를 동반하는 것이 기대 손실이 적습니다.',
          riskLevel: 'high',
          materials: [
            mat('카오스 오브', 'Chaos Orb'),
            mat('깎아내기의 징조', 'Omen of Whittling', '요구 iLv 최저 옵션 교체'),
            mat('소멸의 오브', 'Orb of Annulment'),
          ],
          stopOrSellTipKo: '징조+카오스 누적 비용이 완제품 거래소 구매가의 70%를 넘기 전에 손절하고 새 베이스로 갈아타세요.',
          glossaryKeys: ['omen', 'fracture'],
        });
      }
    }

    // Step 4: 1.0 Special Finishing (Alloys / Emotions / Forgemark / Divine / Vaal warning)
    const finishingMats: GuidedCraftMaterial[] = [];
    if (matchingAlloysAndEmotions[0]) {
      finishingMats.push({
        nameKo: matchingAlloysAndEmotions[0].nameKo,
        nameEn: matchingAlloysAndEmotions[0].nameEn,
        unitPriceEx: matchingAlloysAndEmotions[0].priceEx,
        noteKo: matchingAlloysAndEmotions[0].detailKo,
      });
    }
    if (forgemarkMat) {
      finishingMats.push(mat(forgemarkMat.nameKo, forgemarkMat.nameEn, '1.0 각인 재련 재료'));
    }
    const lowRollT1s = inspected.mods.filter((m) => m.canDivineImprove && (m.isTrueT1 || (m.tier !== null && m.tier <= 2)));
    if (lowRollT1s.length > 0) {
      finishingMats.push(mat('신성한 오브', 'Divine Orb', `롤% 낮은 상위 티어 ${lowRollT1s.length}개 수치 개선 가능`));
    }

    steps.push({
      stepNumber: stepNo++,
      phaseKo: '4단계 · 1.0 마감 & 주의사항',
      titleKo: '소켓 룬·영혼 핵 장착, 1.0 특수 재료 검토 및 바알 오브 주의',
      actionSummaryKo:
        '목표 옵션이 완성되면 품질 20%·최대 룬 홈을 최종 확인하고 빌드에 맞는 룬/영혼 핵을 장착하세요. 바알 오브(타락)는 대체 장비가 있을 때만 최후의 선택으로 시도하세요.',
      whyKo: '타락 이후에는 수정이 불가능합니다. 반대로 룬·영혼 핵과 베리시움 합금은 안전하게 최종 스펙을 끌어올릴 수 있습니다.',
      riskLevel: 'safe',
      materials: finishingMats,
      stopOrSellTipKo: '완제품을 판매할 계획이라면 바알 오브를 바르지 않고 미타락 상태로 올리는 편이 구매층이 훨씬 넓습니다.',
      glossaryKeys: ['alloy_emotion', 'forgemark', 'vaal'],
    });
  }

  // Divine advice
  const improvable = inspected.mods.filter((m) => m.canDivineImprove && m.rollPercent !== null);
  const divineAdviceKo =
    improvable.length > 0
      ? `현재 붙은 옵션 중 ${improvable
          .map((m) => `${m.labelKo}(${m.rollPercent}%)`)
          .slice(0, 2)
          .join(', ')}의 롤 위치가 낮아, 최종 완성 후 신성한 오브로 수치를 더 끌어올릴 여지가 있습니다.`
      : inspected.mods.length > 0
        ? '현재 붙은 옵션들의 롤 위치가 전반적으로 양호해 신성한 오브 우선순위는 낮습니다.'
        : null;

  let readinessBadgeKo = '제작 준비 완료';
  let readinessTone: GuidedCraftPlan['readinessTone'] = 'jade';
  let headlineKo = `${base.nameKo ?? base.nameEn} · ${targetMods.length > 0 ? `목표 ${targetMods.length}개 기준 단계별 로드맵` : '목표 옵션을 고르면 맞춤 제작 순서가 자동 완성됩니다'}`;

  if (corrupted || mirrored) {
    readinessBadgeKo = mirrored ? '복제 · 제작 불가' : '타락 · 제작 불가';
    readinessTone = 'crimson';
    headlineKo = mirrored
      ? '복제된 아이템이라 추가 제작할 수 없습니다'
      : '타락한 아이템이라 추가 제작할 수 없습니다';
  } else if (rarity === 'Unique') {
    readinessBadgeKo = '고유 아이템 · 일반 화폐 제작 불가';
    readinessTone = 'gold';
    headlineKo = '고유(유니크) 아이템은 품질·소켓·신성한 오브·타락만 적용할 수 있습니다';
  } else if (targetMods.length > 0 && missingTargets.length === 0) {
    readinessBadgeKo = '목표 옵션 전부 달성!';
    readinessTone = 'jade';
    headlineKo = `목표 ${targetMods.length}개 옵션을 모두 보유 중입니다 — 마감·시세 확인 단계로 넘어가세요`;
  } else if (targetMods.length > 0 && hitTargets.length > 0) {
    readinessBadgeKo = `목표 ${hitTargets.length}/${targetMods.length} 달성 중`;
    readinessTone = 'gold';
    headlineKo = `유효 ${hitTargets.length}개 확보됨 · 남은 ${missingTargets.length}개 옵션을 위한 최적 다음 한 수`;
  } else if (targetMods.length > 0 && bestStrategy?.expectedCostEx != null) {
    readinessBadgeKo = `추천: ${bestStrategy.nameKo}`;
    readinessTone = 'jade';
    headlineKo = `추천 전략 기대 비용 약 ${bestStrategy.expectedCostEx.toLocaleString('ko-KR', { maximumFractionDigits: 1 })} Ex (P90 ${bestStrategy.p90CostEx?.toLocaleString('ko-KR', { maximumFractionDigits: 1 }) ?? '—'} Ex)`;
  }

  return {
    headlineKo,
    readinessBadgeKo,
    readinessTone,
    steps,
    matchingEssences,
    matchingAlloysAndEmotions,
    forgemarkNoteKo,
    strategyRows,
    bestStrategy,
    divineAdviceKo,
  };
}

// --- G. Value Ladder (Progressive In-App Trade2 Queries) ---

function extractMinRollForTrade(line: string | undefined): number | undefined {
  if (!line) return undefined;
  const ranges = [...line.matchAll(/\((-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\)/g)];
  if (ranges.length >= 2) {
    const a1 = Number(ranges[0][1]);
    const b1 = Number(ranges[0][2]);
    const a2 = Number(ranges[1][1]);
    const b2 = Number(ranges[1][2]);
    if ([a1, b1, a2, b2].every(Number.isFinite)) {
      return Number(((Math.min(a1, b1) + Math.min(a2, b2)) / 2).toFixed(2));
    }
  }
  if (ranges.length === 1) {
    const a = Number(ranges[0][1]);
    const b = Number(ranges[0][2]);
    if (Number.isFinite(a) && Number.isFinite(b)) return Math.min(a, b);
  }
  const single = line.match(/([+-]?\d+(?:\.\d+)?)/);
  if (single) {
    const v = Number(single[1]);
    return Number.isFinite(v) && v > 0 ? v : undefined;
  }
  return undefined;
}

function buildStageTradeQuery(
  base: CraftBase,
  ilvl: number,
  mods: readonly CraftMod[],
  realm: Trade2Realm,
  securableOnly: boolean,
  baseOnly = false,
): { query: Trade2SearchQuery; mappedCount: number; unmappedCount: number; cappedCount: number } {
  let category = tradeCategories[base.slot];
  if (base.tags.includes('buckler')) category = 'armour.buckler';
  if (base.subType === 'Warstaff' || base.itemClass === 'Warstaff') category = 'weapon.warstaff';

  const statFilters: Array<{ id: string; value: { min?: number }; disabled: boolean }> = [];
  const seen = new Set<string>();
  let unmappedCount = 0;
  let cappedCount = 0;

  for (const mod of mods) {
    const stat = mod.stats.find((s) => Boolean(s.tradeHash));
    if (!stat?.tradeHash) {
      unmappedCount += 1;
      continue;
    }
    const id = `explicit.stat_${stat.tradeHash}`;
    if (seen.has(id)) continue;
    if (statFilters.length >= 4) {
      cappedCount += 1;
      continue;
    }
    seen.add(id);
    const minVal = extractMinRollForTrade(stat.lines[0] ?? mod.lines[0]);
    statFilters.push({
      id,
      value: minVal !== undefined ? { min: minVal } : {},
      disabled: false,
    });
  }

  const query: Record<string, unknown> = {
    status: { option: securableOnly ? 'securable' : 'online' },
    stats: [{ type: 'and', filters: statFilters }],
  };
  if (realm === 'global') query.type = base.nameEn;
  else if (base.nameKo) query.type = base.nameKo;

  const filters: Record<string, unknown> = {};
  const typeFilters: Record<string, unknown> = {};
  if (category) typeFilters.category = { option: category };
  if (baseOnly) typeFilters.rarity = { option: 'normal' };
  if (Object.keys(typeFilters).length > 0) filters.type_filters = { filters: typeFilters };

  const miscFilters: Record<string, unknown> = {};
  if (ilvl > 0) miscFilters.ilvl = { min: ilvl };
  if (baseOnly) miscFilters.corrupted = { option: 'false' };
  if (Object.keys(miscFilters).length > 0) filters.misc_filters = { filters: miscFilters };

  if (Object.keys(filters).length > 0) query.filters = filters;

  return {
    query: { query, sort: { price: 'asc' } },
    mappedCount: statFilters.length,
    unmappedCount,
    cappedCount,
  };
}

export function buildValueLadderStages(
  db: CraftDb,
  inspected: InspectedCraftItem,
  targetModIds: readonly string[],
  options: { securableOnly?: boolean } = {},
): ValueLadderStage[] {
  const securableOnly = options.securableOnly ?? true;
  const { base, ilvl } = inspected;

  const targetMods = targetModIds
    .map((id) => getCraftDbMod(db, id))
    .filter((m): m is CraftMod => Boolean(m));

  const stagesRaw: Array<{ id: string; titleKo: string; subtitleKo: string; mods: CraftMod[]; baseOnly?: boolean }> = [];

  // Stage 0: Uncrafted normal base only (useful for checking base iLv premium, like POE2WAY Base Prices!)
  stagesRaw.push({
    id: 'stage-base',
    titleKo: `일반 베이스 단가 (iLv ${ilvl}+)`,
    subtitleKo: `${base.nameKo ?? base.nameEn} iLv ${ilvl} 이상 미타락 노멀 베이스 시세`,
    mods: [],
    baseOnly: true,
  });

  // If user pasted an item with mods, include current item state stage
  if (inspected.mods.length > 0) {
    const currentMods = inspected.mods.map((m) => m.mod);
    stagesRaw.push({
      id: 'stage-current',
      titleKo: `현재 내 아이템 상태 (${currentMods.length}옵션)`,
      subtitleKo: currentMods.slice(0, 3).map(friendlyModLabelKo).join(' + '),
      mods: currentMods,
    });
  }

  // Progressive target stages: keep the true final stage with ALL targetMods (never silently dropping targets 5-6)
  if (targetMods.length > 0) {
    const checkpoints =
      targetMods.length <= 2
        ? [targetMods.length]
        : targetMods.length === 3
          ? [2, 3]
          : [2, 3, targetMods.length];
    for (const count of checkpoints) {
      const slice = targetMods.slice(0, count);
      const isFinal = count === targetMods.length;
      stagesRaw.push({
        id: `stage-target-${count}`,
        titleKo: isFinal ? `목표 완성 (${count}유효 조합)` : `중간 단계 (${count}유효 확보 시)`,
        subtitleKo: slice.map((m) => `${friendlyModLabelKo(m)} ${m.tier ? `T${m.tier}` : ''}`).join(' + '),
        mods: slice,
      });
    }
  }

  return stagesRaw.map((raw, idx) => {
    const kakao = buildStageTradeQuery(base, ilvl, raw.mods, 'kakao', securableOnly, Boolean(raw.baseOnly));
    const global = buildStageTradeQuery(base, ilvl, raw.mods, 'global', securableOnly, Boolean(raw.baseOnly));
    return {
      id: raw.id,
      stageIndex: idx,
      titleKo: raw.titleKo,
      subtitleKo: raw.subtitleKo,
      mods: raw.mods,
      mappedFilterCount: kakao.mappedCount,
      unmappedModCount: kakao.unmappedCount,
      cappedModCount: kakao.cappedCount,
      isPartialFilter: kakao.unmappedCount > 0 || kakao.cappedCount > 0,
      queryKakao: kakao.query,
      queryGlobal: global.query,
    };
  });
}

// --- H. Live Progress Diff (Before vs After Crafting) ---

export function diffCraftProgress(
  db: CraftDb,
  previous: InspectedCraftItem,
  current: InspectedCraftItem,
  targetModIds: readonly string[],
): CraftProgressDiff {
  const prevById = new Map(previous.mods.map((m) => [m.mod.id, m]));
  const currById = new Map(current.mods.map((m) => [m.mod.id, m]));

  const addedMods = current.mods.filter((m) => !prevById.has(m.mod.id));
  const removedMods = previous.mods.filter((m) => !currById.has(m.mod.id));
  const keptMods = current.mods.filter((m) => prevById.has(m.mod.id));

  const targetGroups = new Set(
    targetModIds
      .map((id) => getCraftDbMod(db, id)?.group)
      .filter((g): g is string => Boolean(g)),
  );
  const prevGroups = new Set(previous.mods.map((m) => m.mod.group));
  const currGroups = new Set(current.mods.map((m) => m.mod.group));

  let targetHitBefore = 0;
  let targetHitAfter = 0;
  for (const g of targetGroups) {
    if (prevGroups.has(g)) targetHitBefore += 1;
    if (currGroups.has(g)) targetHitAfter += 1;
  }

  let specDeltaKo: string | null = null;
  if (previous.base.id === current.base.id) {
    const prevSpec = computeCraftSpecCeiling(db, previous, []);
    const currSpec = computeCraftSpecCeiling(db, current, []);
    if (prevSpec.weapon && currSpec.weapon) {
      const diff = Math.round((currSpec.weapon.current.totalDps - prevSpec.weapon.current.totalDps) * 10) / 10;
      if (diff !== 0) specDeltaKo = `총 DPS ${diff > 0 ? '+' : ''}${diff.toLocaleString('ko-KR')}`;
    } else if (prevSpec.armour && currSpec.armour) {
      const diff = currSpec.armour.current.totalDefence - prevSpec.armour.current.totalDefence;
      if (diff !== 0) specDeltaKo = `총 방어 ${diff > 0 ? '+' : ''}${diff.toLocaleString('ko-KR')}`;
    }
  }

  const parts: string[] = [];
  if (addedMods.length > 0) parts.push(`신규 +${addedMods.length}개`);
  if (removedMods.length > 0) parts.push(`제거 -${removedMods.length}개`);
  if (targetGroups.size > 0) parts.push(`목표 달성 ${targetHitBefore}/${targetGroups.size} → ${targetHitAfter}/${targetGroups.size}`);
  if (specDeltaKo) parts.push(specDeltaKo);

  return {
    previousModCount: previous.mods.length,
    currentModCount: current.mods.length,
    addedMods,
    removedMods,
    keptMods,
    targetHitBefore,
    targetHitAfter,
    targetTotal: targetGroups.size,
    specDeltaKo,
    summaryKo: parts.length > 0 ? parts.join(' · ') : '이전 스냅샷과 옵션 구성이 동일합니다.',
  };
}

// --- I. Deterministic Odds Summary Helper for Guide ---

export function quickCraftOddsSummary(
  db: CraftDb,
  base: CraftBase,
  ilvl: number,
  targetModIds: readonly string[],
  prices: Readonly<Record<string, number>> = {},
) {
  if (!targetModIds.length || base.probabilityModel === 'unavailable') return null;
  try {
    return calculateDeterministicCraftOdds(db, {
      baseId: base.id,
      ilvl,
      targetModIds,
      method: 'chaos',
      tier: 'normal',
      matchTierOrBetter: true,
      prices,
    });
  } catch {
    return null;
  }
}
