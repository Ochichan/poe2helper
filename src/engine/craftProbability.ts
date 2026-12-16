import type { CraftBase, CraftDb, CraftMod } from '../types/craftDb';
import {
  CRAFT_PROVENANCE_BADGE_KO,
  affixesPerSide,
  availableEssences,
  eligibleCraftMods,
  getCraftDbBase,
  getCraftDbMod,
  isCraftBase,
  modSeriesKey,
  resolveCraftModWeight,
  resolveEssenceChoices,
  specialCraftBase,
  supportedCraftAction,
} from './craftSimEngine';

export type DeterministicCraftMethod =
  | 'chaos'
  | 'exalt'
  | 'transmute_augment'
  | 'regal'
  | 'essence'
  | 'omen_prefix'
  | 'omen_suffix';

export type CraftCurrencyTier = 'normal' | 'greater' | 'perfect';

export interface DeterministicCraftOddsInput {
  baseId: string;
  ilvl: number;
  targetModIds: readonly string[];
  method: DeterministicCraftMethod;
  tier?: CraftCurrencyTier;
  essenceId?: string;
  matchTierOrBetter?: boolean;
  customWeights?: Readonly<Record<string, number>>;
  prices?: Readonly<Record<string, number>>;
}

export interface TargetRollBreakdown {
  modId: string;
  labelKo: string;
  singleRollProb: number;
  eligibleFromIlvl: number;
}

export interface DeterministicCraftOddsResult {
  singleAttemptProbability: number;
  expectedAttempts: number | null;
  confidence63Attempts: number | null;
  confidence90Attempts: number | null;
  expectedCostEx: number | null;
  confidence90CostEx: number | null;
  unitCostEx: number | null;
  missingPrices: string[];
  poolSize: number;
  targetPoolWeight: number;
  totalPoolWeight: number;
  perTarget: TargetRollBreakdown[];
  weightModelLabelKo: string;
}

export interface OptimalIlvlPoint {
  ilvl: number;
  probability: number;
  poolSize: number;
}

export interface OptimalIlvlAdvice {
  currentIlvl: number;
  currentProbability: number;
  optimalIlvl: number;
  optimalProbability: number;
  minRequiredIlvl: number;
  improvementPct: number;
  excludedDilutingModsCount: number;
  excludedModSamples: string[];
  curve: OptimalIlvlPoint[];
}

export interface ReverseCraftTargetResult {
  baseId: string | null;
  targetModIds: string[];
  minimumIlvl: number | null;
  extractedItemLevel?: number | null;
  unmatchedLines: string[];
  ambiguousLines: string[];
}

function stripModTrailingTag(line: string): string {
  return line
    .replace(/(?:\s*\((?:fractured|crafted|augmented|unmet|local|분열됨|제작됨|강화됨|특정)\))+\s*$/i, '')
    .trim();
}

function craftLineShape(line: string): string {
  return stripModTrailingTag(line)
    .toLowerCase()
    .replace(/[+-]?\(-?\d+(?:\.\d+)?\s*(?:-|~|–|to)\s*-?\d+(?:\.\d+)?\)/g, '#')
    .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
    .replace(/\+#/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractNumericRangesFromTemplate(templateLine: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const tokenRe = /\((-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\)|([+-]?\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(templateLine)) !== null) {
    if (match[1] !== undefined && match[2] !== undefined) {
      const a = Number(match[1]);
      const b = Number(match[2]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        ranges.push([Math.min(a, b), Math.max(a, b)]);
      }
    } else if (match[3] !== undefined) {
      const n = Number(match[3]);
      if (Number.isFinite(n)) {
        ranges.push([n, n]);
      }
    }
  }
  return ranges;
}

function extractRolledNumbers(pastedLine: string): number[] {
  const cleaned = stripModTrailingTag(pastedLine);
  const nums: number[] = [];
  // Treat `12~24` or `12-24` range separators as two positive numbers rather than `[12, -24]`
  const normalized = cleaned.replace(/(\d)\s*[~–-]\s*(\d)/g, '$1 $2');
  const numRe = /(?:^|[^\d.])([+-]?\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = numRe.exec(normalized)) !== null) {
    const val = Number(match[1]);
    if (Number.isFinite(val)) nums.push(val);
  }
  return nums;
}

function rolledValuesFitRanges(rolled: readonly number[], ranges: readonly [number, number][]): boolean {
  if (rolled.length === 0 || rolled.length !== ranges.length) return false;
  for (let i = 0; i < rolled.length; i += 1) {
    const val = rolled[i];
    const [min, max] = ranges[i];
    const fitsRaw = val >= min && val <= max;
    const fitsAbs = Math.abs(val) >= Math.min(Math.abs(min), Math.abs(max)) &&
      Math.abs(val) <= Math.max(Math.abs(min), Math.abs(max));
    if (!fitsRaw && !fitsAbs) return false;
  }
  return true;
}

/** Reverse-search exact mod text shapes (EN + KO) and narrow multi-tier matches within the same mod group using rolled values. */
export function inferCraftTargetsFromItemText(
  db: CraftDb,
  text: string,
  preferredBaseId?: string,
): ReverseCraftTargetResult {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const ilvlMatch = text.match(/^(?:Item Level|아이템 레벨)\s*:\s*(\d{1,3})/mi);
  const extractedItemLevel = ilvlMatch ? Math.max(1, Math.min(100, Number(ilvlMatch[1]))) : null;

  const explicitBase = preferredBaseId ? getCraftDbBase(db, preferredBaseId) : undefined;
  const inferredBase = explicitBase ?? db.bases.find((base) => lines.some((line) =>
    line.localeCompare(base.nameEn, undefined, { sensitivity: 'accent' }) === 0 ||
    Boolean(base.nameKo && line === base.nameKo)));
  if (!inferredBase || !isCraftBase(inferredBase)) {
    return {
      baseId: null,
      targetModIds: [],
      minimumIlvl: null,
      extractedItemLevel,
      unmatchedLines: lines,
      ambiguousLines: [],
    };
  }
  const eligible = eligibleCraftMods(db, inferredBase.id, 100);
  interface ShapeCandidate {
    mod: CraftMod;
    rangeLine: string;
  }
  const byShape = new Map<string, ShapeCandidate[]>();
  const registerShape = (shapeText: string, mod: CraftMod, rangeLine: string) => {
    if (!shapeText.trim()) return;
    const shape = craftLineShape(shapeText);
    if (!shape) return;
    const list = byShape.get(shape) ?? [];
    if (!list.some((entry) => entry.mod.id === mod.id && entry.rangeLine === rangeLine)) {
      list.push({ mod, rangeLine });
      byShape.set(shape, list);
    }
  };
  for (const mod of eligible) {
    for (const line of mod.lines) {
      registerShape(line, mod, line);
    }
    for (const stat of mod.stats) {
      const rangeLine = stat.lines[0] ?? mod.lines[0] ?? '';
      if (stat.textKo) registerShape(stat.textKo, mod, rangeLine);
      if (stat.textEn) registerShape(stat.textEn, mod, rangeLine);
      for (const line of stat.lines) {
        registerShape(line, mod, line);
      }
    }
  }

  // Locate header section & custom rare/unique item name line (line right before base name inside header)
  const baseLineIdx = lines.findIndex(
    (line) =>
      line.localeCompare(inferredBase.nameEn, undefined, { sensitivity: 'accent' }) === 0 ||
      Boolean(inferredBase.nameKo && line === inferredBase.nameKo),
  );
  const firstDividerIdx = lines.indexOf('--------');
  const isRareOrUnique = /^(?:Rarity|아이템 희귀도|희귀도)\s*:\s*(?:Rare|Unique|희귀|고유)/mi.test(text);

  const targetModIds: string[] = [];
  const unmatchedLines: string[] = [];
  const ambiguousLines: string[] = [];
  const ignored =
    /^(?:item class|rarity|item level|quality|sockets|requirements|level|str|dex|int|armour|evasion(?:\s+rating)?|energy shield|block|chance to block|physical damage|elemental damage|chaos damage|critical(?:\s+(?:hit|strike)\s+chance)?|attacks per second|weapon range|note)\s*:|^(?:corrupted|mirrored|unidentified|split|fractured item|requirements)\s*$|^(?:아이템 종류|아이템 희귀도|희귀도|아이템 레벨|퀄리티|홈|요구사항|요구 사항|레벨|힘|민첩|지능|방어도|회피|에너지 보호막|막기|물리 피해|원소 피해|카오스 피해|치명타(?:\s*(?:명중\s*)?확률)?|초당 공격 횟수|무기 범위|타락함|타락|복제됨|미확인|분할됨|분열됨|고정 속성|인챈트|메모)(?:\s*:|$)|^-{4,}$/i;
  const nonExplicitSuffix = /\((?:implicit|enchant|고정 속성|인챈트)\)\s*$/i;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (
      ignored.test(line) ||
      nonExplicitSuffix.test(line) ||
      line.localeCompare(inferredBase.nameEn, undefined, { sensitivity: 'accent' }) === 0 ||
      (inferredBase.nameKo && line === inferredBase.nameKo) ||
      /^(?:normal|magic|rare|unique|일반|마법|희귀|고유)$/i.test(line)
    ) {
      continue;
    }
    // Skip custom Rare/Unique item name line sitting directly above base name in header
    if (
      isRareOrUnique &&
      baseLineIdx > 0 &&
      idx === baseLineIdx - 1 &&
      (firstDividerIdx < 0 || idx < firstDividerIdx) &&
      !line.includes(':')
    ) {
      continue;
    }
    const candidates = byShape.get(craftLineShape(line)) ?? [];
    const uniqueModsById = new Map<string, ShapeCandidate>();
    for (const c of candidates) {
      if (!uniqueModsById.has(c.mod.id)) uniqueModsById.set(c.mod.id, c);
    }
    const uniqueEntries = [...uniqueModsById.values()];
    if (uniqueEntries.length === 1) {
      targetModIds.push(uniqueEntries[0].mod.id);
      continue;
    }
    if (uniqueEntries.length > 1) {
      // Narrow multi-tier matches within the SAME mod group using rolled numeric values
      // (preserve ambiguity when multiple distinct mod groups collide).
      const distinctGroups = new Set(uniqueEntries.map((e) => e.mod.group));
      if (distinctGroups.size === 1) {
        const rolled = extractRolledNumbers(line);
        let narrowed = uniqueEntries.filter((e) => {
          const ranges = extractNumericRangesFromTemplate(e.rangeLine);
          return rolledValuesFitRanges(rolled, ranges);
        });
        if (narrowed.length > 1 && extractedItemLevel !== null) {
          const byIlvl = narrowed.filter((e) => e.mod.level <= extractedItemLevel);
          if (byIlvl.length > 0) narrowed = byIlvl;
        }
        if (narrowed.length === 1) {
          targetModIds.push(narrowed[0].mod.id);
          continue;
        }
      }
      ambiguousLines.push(line);
      continue;
    }
    unmatchedLines.push(line);
  }
  const uniqueTargets = [...new Set(targetModIds)];
  const levels = uniqueTargets.map((id) => getCraftDbMod(db, id)?.level ?? 1);
  return {
    baseId: inferredBase.id,
    targetModIds: uniqueTargets,
    minimumIlvl: uniqueTargets.length ? Math.max(...levels) : null,
    extractedItemLevel,
    unmatchedLines,
    ambiguousLines,
  };
}

export interface FindOptimalIlvlOptions {
  currentIlvl?: number;
  method?: DeterministicCraftMethod;
  tier?: CraftCurrencyTier;
  essenceId?: string;
  matchTierOrBetter?: boolean;
  customWeights?: Readonly<Record<string, number>>;
}

export function modWeight(
  mod: Pick<CraftMod, 'id' | 'group' | 'level'>,
  customWeights?: Readonly<Record<string, number>>,
): number {
  return resolveCraftModWeight(mod, customWeights);
}

function currencyFloor(method: DeterministicCraftMethod, tier: CraftCurrencyTier): number {
  if (method === 'essence' || tier === 'normal') return 0;
  const early = method === 'transmute_augment';
  return tier === 'greater' ? (early ? 44 : 35) : (early ? 70 : 50);
}

function tierPrefix(tier: CraftCurrencyTier): string {
  return tier === 'greater' ? 'Greater ' : tier === 'perfect' ? 'Perfect ' : '';
}

function modLabelKo(mod: CraftMod): string {
  return mod.stats.find((s) => s.textKo)?.textKo ?? mod.lines.join(' / ');
}

function acceptableModsForTarget(
  target: CraftMod,
  pool: readonly CraftMod[],
  hasExactPool: boolean,
  matchTierOrBetter: boolean,
): CraftMod[] {
  if (!matchTierOrBetter) {
    return pool.filter((m) => m.id === target.id);
  }
  const targetKey = modSeriesKey(target, hasExactPool);
  return pool.filter((m) => {
    if (m.id === target.id) return true;
    if (modSeriesKey(m, hasExactPool) !== targetKey) return false;
    if (m.tier !== null && target.tier !== null) return m.tier <= target.tier;
    return m.level >= target.level;
  });
}

function resolveValidatedContext(
  db: CraftDb,
  baseId: string,
  ilvl: number,
  targetModIds: readonly string[],
) {
  if (!Number.isInteger(ilvl) || ilvl < 1 || ilvl > 100) {
    throw new Error('아이템 레벨은 1~100이어야 합니다.');
  }
  const base = getCraftDbBase(db, baseId);
  if (!base || !isCraftBase(base)) {
    throw new Error('제작 가능한 베이스를 선택하세요.');
  }
  if (base.probabilityModel === 'unavailable') {
    throw new Error(
      `버전 ${base.dataVersion ?? db.releaseSource?.gameVersion ?? db.gameVersion ?? '1.0'} 데이터는 후보 자격만 제공하고 결과 가중치는 제공하지 않아 확률 계산을 지원하지 않습니다.`,
    );
  }
  if (targetModIds.length < 1 || targetModIds.length > 6) {
    throw new Error('목표 옵션 1~6개를 선택하세요.');
  }
  const maxPool = eligibleCraftMods(db, baseId, 100);
  const maxPoolIds = new Set(maxPool.map((m) => m.id));
  const limit = affixesPerSide(base);
  const groups = new Set<string>();
  const sides = { Prefix: 0, Suffix: 0 };
  const targetMods: CraftMod[] = [];
  for (const id of targetModIds) {
    const mod = getCraftDbMod(db, id);
    if (!mod) {
      throw new Error(`알 수 없는 목표 옵션입니다: ${id}`);
    }
    if (groups.has(mod.group) || ++sides[mod.type] > limit) {
      throw new Error('같이 장착할 수 없는 목표 옵션 조합입니다.');
    }
    groups.add(mod.group);
    targetMods.push(mod);
  }
  return { base, maxPool, maxPoolIds, limit, targetMods };
}

function sequentialExactHitProbability(
  targets: readonly { groupWeight: number; acceptableWeight: number }[],
  totalPoolWeight: number,
  slots: number,
  nonTargetGroupCount: number,
): number {
  const k = targets.length;
  if (k === 0) return 1;
  if (slots < k || totalPoolWeight <= 0) return 0;
  if (targets.some((t) => t.acceptableWeight <= 0)) return 0;

  const totalStates = 1 << k;
  const maxMisses = slots - k;
  const allTargetGroupWeight = targets.reduce((s, t) => s + t.groupWeight, 0);
  const nonTargetWeight = Math.max(0, totalPoolWeight - allTargetGroupWeight);
  const avgNonTargetGroupWeight = nonTargetGroupCount > 0 ? nonTargetWeight / nonTargetGroupCount : 0;

  // DP over (mask, missesUsed) where popcount(mask) + missesUsed === step
  let cur = new Float64Array(totalStates * (maxMisses + 1));
  cur[0] = 1;

  for (let step = 0; step < slots; step++) {
    const next = new Float64Array(totalStates * (maxMisses + 1));
    for (let mask = 0; mask < totalStates; mask++) {
      let hitCount = 0;
      let usedTargetWeight = 0;
      for (let j = 0; j < k; j++) {
        if ((mask & (1 << j)) !== 0) {
          hitCount++;
          usedTargetWeight += targets[j].groupWeight;
        }
      }
      const misses = step - hitCount;
      if (misses < 0 || misses > maxMisses) continue;
      const prob = cur[mask * (maxMisses + 1) + misses];
      if (prob <= 0) continue;

      const denom = totalPoolWeight - usedTargetWeight - misses * avgNonTargetGroupWeight;
      if (denom <= 1e-12) continue;

      let remainingTargetAcceptable = 0;
      for (let j = 0; j < k; j++) {
        if ((mask & (1 << j)) !== 0) continue;
        const pHit = Math.min(1, targets[j].acceptableWeight / denom);
        remainingTargetAcceptable += targets[j].acceptableWeight;
        next[(mask | (1 << j)) * (maxMisses + 1) + misses] += prob * pHit;
      }

      if (misses < maxMisses) {
        const pMiss = Math.max(0, 1 - remainingTargetAcceptable / denom);
        next[mask * (maxMisses + 1) + (misses + 1)] += prob * pMiss;
      }
    }
    cur = next;
  }

  let total = 0;
  const fullMask = totalStates - 1;
  for (let m = 0; m <= maxMisses; m++) {
    total += cur[fullMask * (maxMisses + 1) + m];
  }
  return Math.max(0, Math.min(1, total));
}

function computeUnitCurrencyCost(
  method: DeterministicCraftMethod,
  tier: CraftCurrencyTier,
  targetCount: number,
  essenceNameEn: string | undefined,
  prices: Readonly<Record<string, number>> | undefined,
  essenceExaltCount?: number,
): { unitCostEx: number | null; missingPrices: string[] } {
  const missing: string[] = [];
  const lookup = (name: string): number | null => {
    const price = prices?.[name.toLowerCase()] ?? prices?.[name];
    if (typeof price === 'number' && Number.isFinite(price) && price > 0) return price;
    missing.push(name);
    return null;
  };

  const prefix = tierPrefix(tier);
  const currencies: Array<{ name: string; count: number }> = [];
  switch (method) {
    case 'chaos':
      currencies.push({ name: `${prefix}Chaos Orb`, count: Math.max(1, targetCount) });
      break;
    case 'exalt':
      currencies.push({ name: `${prefix}Exalted Orb`, count: Math.max(1, targetCount) });
      break;
    case 'regal':
      currencies.push({ name: `${prefix}Regal Orb`, count: 1 });
      break;
    case 'transmute_augment':
      currencies.push({ name: `${prefix}Orb of Transmutation`, count: 1 });
      currencies.push({ name: `${prefix}Orb of Augmentation`, count: 1 });
      break;
    case 'essence': {
      if (essenceNameEn) {
        currencies.push({ name: essenceNameEn, count: 1 });
      }
      const exaltsNeeded = essenceExaltCount ?? Math.max(0, targetCount - 1);
      if (exaltsNeeded > 0) {
        currencies.push({ name: 'Exalted Orb', count: exaltsNeeded });
      }
      break;
    }
    case 'omen_prefix':
      currencies.push({ name: `${prefix}Exalted Orb`, count: Math.max(1, targetCount) });
      currencies.push({ name: 'Omen of Sinistral Exaltation', count: Math.max(1, targetCount) });
      break;
    case 'omen_suffix':
      currencies.push({ name: `${prefix}Exalted Orb`, count: Math.max(1, targetCount) });
      currencies.push({ name: 'Omen of Dextral Exaltation', count: Math.max(1, targetCount) });
      break;
  }

  let total = 0;
  for (const entry of currencies) {
    const p = lookup(entry.name);
    if (p !== null) total += p * entry.count;
  }
  return {
    unitCostEx: missing.length === 0 && currencies.length > 0 ? total : null,
    missingPrices: [...new Set(missing)],
  };
}

function resolveSelectedEssence(
  db: CraftDb,
  base: CraftBase,
  essenceId: string | undefined,
  targetMods: readonly CraftMod[],
  matchTierOrBetter = false,
) {
  const essences = availableEssences(db, base);
  if (essenceId) {
    const found = essences.find((e) => e.id === essenceId) ?? db.essences.find((e) => e.id === essenceId);
    if (!found) throw new Error('지원하지 않는 에센스입니다.');
    return found;
  }
  const hasExactPool = Boolean(base.poolModIds);
  const matching = essences.find((e) => {
    const choices = resolveEssenceChoices(db, base, e);
    return targetMods.some((t) => acceptableModsForTarget(t, choices, hasExactPool, matchTierOrBetter).length > 0);
  });
  return matching ?? essences[0] ?? null;
}

export function isSupportedDeterministicCraftMethod(
  base: CraftBase,
  method: DeterministicCraftMethod,
): boolean {
  if (base.probabilityModel === 'unavailable') return false;
  switch (method) {
    case 'transmute_augment':
      return supportedCraftAction(base, 'transmute') && supportedCraftAction(base, 'augment');
    case 'chaos':
      return supportedCraftAction(base, 'chaos');
    case 'exalt':
      return supportedCraftAction(base, 'exalt');
    case 'regal':
      return supportedCraftAction(base, 'regal');
    case 'essence':
      return !specialCraftBase(base) && supportedCraftAction(base, 'essence');
    case 'omen_prefix':
    case 'omen_suffix':
      return !specialCraftBase(base) && supportedCraftAction(base, 'exalt');
  }
}

export function calculateDeterministicCraftOdds(
  db: CraftDb,
  input: DeterministicCraftOddsInput,
): DeterministicCraftOddsResult {
  const {
    baseId,
    ilvl,
    targetModIds,
    method,
    tier = 'normal',
    essenceId,
    matchTierOrBetter = false,
    customWeights,
    prices,
  } = input;

  const { base, maxPoolIds, limit, targetMods } = resolveValidatedContext(db, baseId, ilvl, targetModIds);
  if (!isSupportedDeterministicCraftMethod(base, method)) {
    throw new Error('선택한 베이스에서 지원하지 않는 제작 방식입니다.');
  }
  if (specialCraftBase(base) && tier !== 'normal') {
    throw new Error('특수 베이스(플라스크·부적·주얼·경로석)에서는 상급/완벽한 화폐 등급을 지원하지 않습니다.');
  }
  const floor = currencyFloor(method, tier);
  const hasExactPool = Boolean(base.poolModIds);

  const selectedEssence =
    method === 'essence' ? resolveSelectedEssence(db, base, essenceId, targetMods, matchTierOrBetter) : null;
  const essenceMods = selectedEssence ? resolveEssenceChoices(db, base, selectedEssence) : [];

  for (const mod of targetMods) {
    const matchedByEssence =
      acceptableModsForTarget(mod, essenceMods, hasExactPool, matchTierOrBetter).length > 0;
    if (!maxPoolIds.has(mod.id) && !matchedByEssence) {
      throw new Error(`이 베이스·공정에서 생성할 수 없는 목표 옵션: ${mod.id}`);
    }
  }

  const eligibleAtIlvl = eligibleCraftMods(db, baseId, ilvl).filter((m) => m.level >= floor);
  const activePool =
    method === 'omen_prefix'
      ? eligibleAtIlvl.filter((m) => m.type === 'Prefix')
      : method === 'omen_suffix'
        ? eligibleAtIlvl.filter((m) => m.type === 'Suffix')
        : eligibleAtIlvl;

  const totalPoolWeight = activePool.reduce((sum, m) => sum + modWeight(m, customWeights), 0);

  const groupTotals = new Map<string, number>();
  for (const m of activePool) {
    groupTotals.set(m.group, (groupTotals.get(m.group) ?? 0) + modWeight(m, customWeights));
  }

  const targetGroupSet = new Set(targetMods.map((m) => m.group));
  const nonTargetGroupCount = [...groupTotals.keys()].filter((g) => !targetGroupSet.has(g)).length;

  let singleAttemptProbability = 0;
  let targetPoolWeight = 0;
  let essenceExaltCount: number | undefined;
  const perTarget: TargetRollBreakdown[] = [];

  if (method === 'transmute_augment') {
    const prefixPool = eligibleAtIlvl.filter((m) => m.type === 'Prefix');
    const suffixPool = eligibleAtIlvl.filter((m) => m.type === 'Suffix');
    const prefixWeight = prefixPool.reduce((s, m) => s + modWeight(m, customWeights), 0);
    const suffixWeight = suffixPool.reduce((s, m) => s + modWeight(m, customWeights), 0);
    const prefixTargets = targetMods.filter((m) => m.type === 'Prefix');
    const suffixTargets = targetMods.filter((m) => m.type === 'Suffix');

    let prob = prefixTargets.length <= 1 && suffixTargets.length <= 1 && !specialCraftBase(base) || (prefixTargets.length <= 1 && suffixTargets.length <= 1)
      ? 1
      : 0;
    if (prefixTargets.length > 1 || suffixTargets.length > 1) {
      prob = 0;
    }

    for (const target of targetMods) {
      const sidePool = target.type === 'Prefix' ? prefixPool : suffixPool;
      const sideWeight = target.type === 'Prefix' ? prefixWeight : suffixWeight;
      const acceptable = acceptableModsForTarget(target, sidePool, hasExactPool, matchTierOrBetter);
      const w = acceptable.reduce((s, m) => s + modWeight(m, customWeights), 0);
      targetPoolWeight += w;
      const p = sideWeight > 0 ? w / sideWeight : 0;
      perTarget.push({
        modId: target.id,
        labelKo: modLabelKo(target),
        singleRollProb: p,
        eligibleFromIlvl: target.level,
      });
      if (prob > 0) prob *= p;
    }
    singleAttemptProbability = prob;
  } else if (method === 'essence') {
    if (!selectedEssence || essenceMods.length === 0 || specialCraftBase(base)) {
      for (const target of targetMods) {
        perTarget.push({
          modId: target.id,
          labelKo: modLabelKo(target),
          singleRollProb: 0,
          eligibleFromIlvl: target.level,
        });
      }
      singleAttemptProbability = 0;
    } else {
      const essenceGroupSet = new Set(essenceMods.map((m) => m.group));
      let guaranteedTarget: CraftMod | undefined;
      let matchedEssenceChoices: CraftMod[] = [];
      for (const t of targetMods) {
        const matched = acceptableModsForTarget(t, essenceMods, hasExactPool, matchTierOrBetter);
        if (matched.length > 0) {
          guaranteedTarget = t;
          matchedEssenceChoices = matched;
          break;
        }
      }
      const essenceHitProb =
        guaranteedTarget && essenceMods.length > 0
          ? matchedEssenceChoices.length / essenceMods.length
          : 0;
      const remainingTargets = targetMods.filter((t) => t.id !== guaranteedTarget?.id);
      essenceExaltCount = remainingTargets.length;
      const remainingPool = activePool.filter((m) => !essenceGroupSet.has(m.group));
      const remainingPoolWeight = remainingPool.reduce((s, m) => s + modWeight(m, customWeights), 0);
      const remainingGroupTotals = new Map<string, number>();
      for (const m of remainingPool) {
        remainingGroupTotals.set(m.group, (remainingGroupTotals.get(m.group) ?? 0) + modWeight(m, customWeights));
      }

      const dpTargets: Array<{ groupWeight: number; acceptableWeight: number }> = [];
      let blockedByEssenceGroup = false;

      for (const target of targetMods) {
        if (target.id === guaranteedTarget?.id) {
          perTarget.push({
            modId: target.id,
            labelKo: modLabelKo(target),
            singleRollProb: essenceHitProb,
            eligibleFromIlvl: 1,
          });
          continue;
        }
        if (essenceGroupSet.has(target.group)) {
          blockedByEssenceGroup = true;
        }
        const acceptable = acceptableModsForTarget(target, remainingPool, hasExactPool, matchTierOrBetter);
        const w = acceptable.reduce((s, m) => s + modWeight(m, customWeights), 0);
        targetPoolWeight += w;
        const p = remainingPoolWeight > 0 ? w / remainingPoolWeight : 0;
        perTarget.push({
          modId: target.id,
          labelKo: modLabelKo(target),
          singleRollProb: p,
          eligibleFromIlvl: target.level,
        });
        dpTargets.push({
          groupWeight: remainingGroupTotals.get(target.group) ?? 0,
          acceptableWeight: w,
        });
      }

      if (blockedByEssenceGroup) {
        singleAttemptProbability = 0;
      } else if (guaranteedTarget) {
        const remProb =
          remainingTargets.length === 0
            ? 1
            : sequentialExactHitProbability(
                dpTargets,
                remainingPoolWeight,
                remainingTargets.length,
                [...remainingGroupTotals.keys()].filter((g) => !targetGroupSet.has(g)).length,
              );
        singleAttemptProbability = essenceHitProb * remProb;
      } else {
        // Essence adds 1 non-target mod; align remaining rolls strictly with remainingTargets.length (no free extra slams).
        const maxRemainingSlots = Math.max(0, 2 * limit - 1);
        singleAttemptProbability =
          remainingTargets.length > maxRemainingSlots
            ? 0
            : sequentialExactHitProbability(
                dpTargets,
                remainingPoolWeight,
                remainingTargets.length,
                [...remainingGroupTotals.keys()].filter((g) => !targetGroupSet.has(g)).length,
              );
      }
    }
  } else {
    const dpTargets: Array<{ groupWeight: number; acceptableWeight: number }> = [];
    let sideMismatch = false;

    for (const target of targetMods) {
      if (
        (method === 'omen_prefix' && target.type !== 'Prefix') ||
        (method === 'omen_suffix' && target.type !== 'Suffix')
      ) {
        sideMismatch = true;
      }
      const acceptable = acceptableModsForTarget(target, activePool, hasExactPool, matchTierOrBetter);
      const w = acceptable.reduce((s, m) => s + modWeight(m, customWeights), 0);
      targetPoolWeight += w;
      const singleRollProb = totalPoolWeight > 0 ? w / totalPoolWeight : 0;
      perTarget.push({
        modId: target.id,
        labelKo: modLabelKo(target),
        singleRollProb,
        eligibleFromIlvl: target.level,
      });
      dpTargets.push({
        groupWeight: groupTotals.get(target.group) ?? 0,
        acceptableWeight: w,
      });
    }

    if (sideMismatch) {
      singleAttemptProbability = 0;
    } else if (method === 'regal') {
      singleAttemptProbability =
        targetMods.length === 1 && totalPoolWeight > 0 ? perTarget[0].singleRollProb : 0;
    } else if (method === 'chaos') {
      // PoE 2 Chaos replaces 1 modifier per orb: compound sequential 1-mod attainment keeps P(k) monotonically non-increasing.
      singleAttemptProbability =
        totalPoolWeight > 0 && perTarget.length > 0
          ? perTarget.reduce((acc, entry) => acc * entry.singleRollProb, 1)
          : 0;
    } else {
      // exalt, omen_prefix, omen_suffix: k sequential slams
      singleAttemptProbability = sequentialExactHitProbability(
        dpTargets,
        totalPoolWeight,
        targetMods.length,
        nonTargetGroupCount,
      );
    }
  }

  const p = singleAttemptProbability;
  const expectedAttempts = p > 0 ? 1 / p : null;
  const confidence63Attempts =
    p >= 1 ? 1 : p > 0 ? Math.ceil(Math.log(1 - 0.632) / Math.log(1 - p)) : null;
  const confidence90Attempts =
    p >= 1 ? 1 : p > 0 ? Math.ceil(Math.log(0.1) / Math.log(1 - p)) : null;

  const { unitCostEx, missingPrices } = computeUnitCurrencyCost(
    method,
    tier,
    targetMods.length,
    selectedEssence?.nameEn,
    prices,
    essenceExaltCount,
  );
  const expectedCostEx =
    expectedAttempts !== null && unitCostEx !== null ? expectedAttempts * unitCostEx : null;
  const confidence90CostEx =
    confidence90Attempts !== null && unitCostEx !== null ? confidence90Attempts * unitCostEx : null;

  return {
    singleAttemptProbability: p,
    expectedAttempts,
    confidence63Attempts,
    confidence90Attempts,
    expectedCostEx,
    confidence90CostEx,
    unitCostEx,
    missingPrices,
    poolSize: activePool.length,
    targetPoolWeight,
    totalPoolWeight,
    perTarget,
    weightModelLabelKo:
      base.probabilityModel === 'pob2-level-model'
        ? CRAFT_PROVENANCE_BADGE_KO
        : 'PoB2 0.5 레벨 감쇠 가중치 근사 모델',
  };
}

export function findOptimalCraftIlvl(
  db: CraftDb,
  baseId: string,
  targetModIds: readonly string[],
  options: FindOptimalIlvlOptions = {},
): OptimalIlvlAdvice {
  const tier = options.tier ?? 'normal';
  const matchTierOrBetter = options.matchTierOrBetter ?? false;

  const { base, maxPoolIds, targetMods } = resolveValidatedContext(db, baseId, 100, targetModIds);
  const method = options.method ?? (affixesPerSide(base) === 1 ? 'transmute_augment' : 'chaos');
  if (!isSupportedDeterministicCraftMethod(base, method)) {
    throw new Error('선택한 베이스에서 지원하지 않는 제작 방식입니다.');
  }
  if (specialCraftBase(base) && tier !== 'normal') {
    throw new Error('특수 베이스(플라스크·부적·주얼·경로석)에서는 상급/완벽한 화폐 등급을 지원하지 않습니다.');
  }
  const floor = currencyFloor(method, tier);
  const hasExactPoolForOptimal = Boolean(base.poolModIds);
  const selectedEssence =
    method === 'essence' ? resolveSelectedEssence(db, base, options.essenceId, targetMods, matchTierOrBetter) : null;
  const essenceMods = selectedEssence ? resolveEssenceChoices(db, base, selectedEssence) : [];

  for (const mod of targetMods) {
    const matchedByEssence =
      acceptableModsForTarget(mod, essenceMods, hasExactPoolForOptimal, matchTierOrBetter).length > 0;
    if (!maxPoolIds.has(mod.id) && !matchedByEssence) {
      throw new Error(`이 베이스·공정에서 생성할 수 없는 목표 옵션: ${mod.id}`);
    }
  }

  const requiredLevels = targetMods.map((m) =>
    acceptableModsForTarget(m, essenceMods, hasExactPoolForOptimal, matchTierOrBetter).length > 0 ? 1 : m.level,
  );
  const minRequiredIlvl = Math.max(1, floor, ...requiredLevels);
  const currentIlvl = options.currentIlvl ?? Math.max(82, minRequiredIlvl);

  const curve: OptimalIlvlPoint[] = [];
  let optimalIlvl = minRequiredIlvl;
  let optimalProbability = -1;

  for (let ilvl = minRequiredIlvl; ilvl <= 100; ilvl++) {
    const odds = calculateDeterministicCraftOdds(db, {
      baseId,
      ilvl,
      targetModIds,
      method,
      tier,
      essenceId: options.essenceId,
      matchTierOrBetter,
      customWeights: options.customWeights,
    });
    curve.push({
      ilvl,
      probability: odds.singleAttemptProbability,
      poolSize: odds.poolSize,
    });
    if (odds.singleAttemptProbability > optimalProbability + 1e-15) {
      optimalProbability = odds.singleAttemptProbability;
      optimalIlvl = ilvl;
    }
  }

  if (optimalProbability < 0) optimalProbability = 0;

  const currentPoint =
    currentIlvl >= minRequiredIlvl
      ? curve.find((pt) => pt.ilvl === currentIlvl) ??
        curve[curve.length - 1]
      : null;
  const currentProbability = currentPoint ? currentPoint.probability : 0;

  const improvementPct =
    currentProbability > 0
      ? ((optimalProbability - currentProbability) / currentProbability) * 100
      : optimalProbability > 0
        ? 100
        : 0;

  const hasExactPool = Boolean(base.poolModIds);
  const acceptableAtCurrent = new Set<string>();
  const eligibleAtCurrent =
    currentIlvl > optimalIlvl
      ? eligibleCraftMods(db, baseId, currentIlvl).filter((m) => m.level >= floor)
      : [];
  for (const t of targetMods) {
    for (const m of acceptableModsForTarget(t, eligibleAtCurrent, hasExactPool, matchTierOrBetter)) {
      acceptableAtCurrent.add(m.id);
    }
  }
  const dilutingMods = eligibleAtCurrent.filter(
    (m) => m.level > optimalIlvl && !acceptableAtCurrent.has(m.id),
  );

  return {
    currentIlvl,
    currentProbability,
    optimalIlvl,
    optimalProbability,
    minRequiredIlvl,
    improvementPct,
    excludedDilutingModsCount: dilutingMods.length,
    excludedModSamples: dilutingMods.slice(0, 6).map(modLabelKo),
    curve,
  };
}
