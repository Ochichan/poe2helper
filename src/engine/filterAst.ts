/**
 * Full PoE 2 1.0 loot filter AST, evaluator (with `Continue` fall-through),
 * and static validator (RGBA, font size, sounds, minimap icons, beams, shadowing).
 */

export type FilterAction = 'Show' | 'Hide' | 'Minimal';
export type FilterOperator = '==' | '=' | '!=' | '>=' | '<=' | '>' | '<';
export type FilterRarity = 'Normal' | 'Magic' | 'Rare' | 'Unique';
export type FilterStrictnessId = 'soft' | 'regular' | 'semi-strict' | 'strict' | 'uber-strict';

export const FILTER_COLOR_NAMES = [
  'Red', 'Green', 'Blue', 'Brown', 'White', 'Yellow', 'Cyan', 'Grey', 'Orange', 'Pink', 'Purple',
] as const;
export type FilterColorName = (typeof FILTER_COLOR_NAMES)[number];

export const FILTER_ICON_SHAPES = [
  'Circle', 'Diamond', 'Hexagon', 'Square', 'Star', 'Triangle', 'Cross', 'Moon', 'Raindrop', 'Kite', 'Pentagon', 'UpsideDownHouse',
] as const;
export type FilterIconShape = (typeof FILTER_ICON_SHAPES)[number];

export interface NumericComparison {
  op: FilterOperator;
  value: number;
}

export interface RarityComparison {
  op: FilterOperator;
  values: FilterRarity[];
}

export interface FilterStringListCondition {
  exact?: boolean;
  values: string[];
}

export interface ExplicitModClause {
  countOp?: FilterOperator;
  count?: number;
  exact?: boolean;
  values: string[];
}

export interface FilterStyle {
  textColor?: [number, number, number, number?];
  borderColor?: [number, number, number, number?];
  backgroundColor?: [number, number, number, number?];
  fontSize?: number;
  alertSound?: { id: number; volume: number; positional?: boolean };
  customAlertSound?: { path: string; volume?: number; optional?: boolean };
  disableDropSound?: boolean;
  disableDropSoundIfAlertSound?: boolean;
  minimapIcon?: { size: 0 | 1 | 2; color: FilterColorName; shape: FilterIconShape };
  minimapIconDisabled?: boolean;
  playEffect?: { color: FilterColorName; temp?: boolean };
  playEffectNone?: boolean;
}

export interface FilterConditions {
  classes?: FilterStringListCondition;
  baseTypes?: FilterStringListCondition;
  rarity?: RarityComparison;
  itemLevel?: NumericComparison[];
  areaLevel?: NumericComparison[];
  dropLevel?: NumericComparison[];
  quality?: NumericComparison[];
  sockets?: NumericComparison[];
  stackSize?: NumericComparison[];
  waystoneTier?: NumericComparison[];
  unidentifiedItemTier?: NumericComparison[];
  gemLevel?: NumericComparison[];
  corruptedMods?: NumericComparison[];
  height?: NumericComparison[];
  width?: NumericComparison[];
  baseArmour?: NumericComparison[];
  baseEvasion?: NumericComparison[];
  baseEnergyShield?: NumericComparison[];
  baseDefencePercentile?: NumericComparison[];
  hasExplicitMod?: FilterStringListCondition;
  hasExplicitModClauses?: ExplicitModClause[];
  hasEnchantment?: FilterStringListCondition;
  enchantmentPassiveNode?: FilterStringListCondition;
  identified?: boolean;
  corrupted?: boolean;
  mirrored?: boolean;
  fracturedItem?: boolean;
  anyEnchantment?: boolean;
}

export interface FilterRuleNode {
  id: string;
  section?: string;
  labelKo: string;
  enabled: boolean;
  action: FilterAction;
  priority: number;
  protected?: boolean;
  continue?: boolean;
  tierTag?: 'S' | 'A' | 'B' | 'C' | 'build' | 'custom';
  conditions: FilterConditions;
  style: FilterStyle;
  comments?: string[];
  rawDirectives?: string[];
}

export interface FilterDocumentAst {
  version: 2;
  strictness: FilterStrictnessId;
  presetVersion: string;
  updatedAt: string;
  sourceLabel?: string;
  coreBaseTypes: string[];
  headerComments?: string[];
  rules: FilterRuleNode[];
}

export interface FilterEvaluationItem {
  className: string;
  baseType: string;
  rarity: FilterRarity;
  itemLevel: number;
  areaLevel?: number;
  dropLevel?: number;
  quality?: number;
  sockets?: number;
  stackSize?: number;
  waystoneTier?: number;
  unidentifiedItemTier?: number;
  gemLevel?: number;
  corruptedMods?: number;
  height?: number;
  width?: number;
  baseArmour?: number;
  baseEvasion?: number;
  baseEnergyShield?: number;
  baseDefencePercentile?: number;
  explicitMods?: string[];
  enchantments?: string[];
  identified?: boolean;
  corrupted?: boolean;
  mirrored?: boolean;
  fracturedItem?: boolean;
  anyEnchantment?: boolean;
}

export interface FilterEvaluationResult {
  action: FilterAction;
  ruleId: string | null;
  ruleLabelKo: string;
  matchedRuleIds: string[];
  protected: boolean;
  style: FilterStyle;
}

export interface FilterValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  shadowedRuleIds: string[];
}

const RARITY_RANK: Record<FilterRarity, number> = {
  Normal: 0,
  Magic: 1,
  Rare: 2,
  Unique: 3,
};

function compareNumber(actual: number | undefined, cmp: NumericComparison): boolean {
  if (actual === undefined || !Number.isFinite(actual)) return false;
  switch (cmp.op) {
    case '==':
    case '=':
      return actual === cmp.value;
    case '!=':
      return actual !== cmp.value;
    case '>=':
      return actual >= cmp.value;
    case '<=':
      return actual <= cmp.value;
    case '>':
      return actual > cmp.value;
    case '<':
      return actual < cmp.value;
  }
}

function compareNumericList(actual: number | undefined, list?: NumericComparison[]): boolean {
  if (!list || list.length === 0) return true;
  return list.every((cmp) => compareNumber(actual, cmp));
}

function matchStringCondition(actual: string, cond?: FilterStringListCondition): boolean {
  if (!cond || cond.values.length === 0) return true;
  const hay = actual.toLowerCase();
  if (cond.exact) {
    return cond.values.some((v) => v.toLowerCase() === hay);
  }
  return cond.values.some((v) => hay.includes(v.toLowerCase()));
}

function matchStringArrayCondition(actuals: readonly string[] | undefined, cond?: FilterStringListCondition): boolean {
  if (!cond || cond.values.length === 0) return true;
  if (!actuals || actuals.length === 0) return false;
  return actuals.some((line) => matchStringCondition(line, cond));
}

function matchRarity(actual: FilterRarity, cond?: RarityComparison): boolean {
  if (!cond || cond.values.length === 0) return true;
  const rank = RARITY_RANK[actual];
  if (cond.op === '==' || cond.op === '=') {
    return cond.values.includes(actual);
  }
  const ref = RARITY_RANK[cond.values[0]];
  switch (cond.op) {
    case '!=':
      return !cond.values.includes(actual);
    case '>=':
      return rank >= ref;
    case '<=':
      return rank <= ref;
    case '>':
      return rank > ref;
    case '<':
      return rank < ref;
  }
}

function matchExplicitModClauses(
  actuals: readonly string[] | undefined,
  clauses?: readonly ExplicitModClause[],
): boolean {
  if (!clauses || clauses.length === 0) return true;
  if (!actuals || actuals.length === 0) return false;
  return clauses.every((clause) => {
    if (clause.values.length === 0) return true;
    let matches = 0;
    for (const line of actuals) {
      if (matchStringCondition(line, { exact: clause.exact, values: clause.values })) {
        matches += 1;
      }
    }
    if (clause.count !== undefined && clause.countOp) {
      return compareNumber(matches, { op: clause.countOp, value: clause.count });
    }
    return matches > 0;
  });
}

export function ruleMatchesItem(rule: FilterRuleNode, item: FilterEvaluationItem): boolean {
  const c = rule.conditions;
  if (!matchStringCondition(item.className, c.classes)) return false;
  if (!matchStringCondition(item.baseType, c.baseTypes)) return false;
  if (!matchRarity(item.rarity, c.rarity)) return false;
  if (!compareNumericList(item.itemLevel, c.itemLevel)) return false;
  if (!compareNumericList(item.areaLevel, c.areaLevel)) return false;
  if (!compareNumericList(item.dropLevel, c.dropLevel)) return false;
  if (!compareNumericList(item.quality ?? 0, c.quality)) return false;
  if (!compareNumericList(item.sockets ?? 0, c.sockets)) return false;
  if (!compareNumericList(item.stackSize ?? 1, c.stackSize)) return false;
  if (!compareNumericList(item.waystoneTier, c.waystoneTier)) return false;
  if (!compareNumericList(item.unidentifiedItemTier, c.unidentifiedItemTier)) return false;
  if (!compareNumericList(item.gemLevel, c.gemLevel)) return false;
  if (!compareNumericList(item.corruptedMods, c.corruptedMods)) return false;
  if (!compareNumericList(item.height, c.height)) return false;
  if (!compareNumericList(item.width, c.width)) return false;
  if (!compareNumericList(item.baseArmour, c.baseArmour)) return false;
  if (!compareNumericList(item.baseEvasion, c.baseEvasion)) return false;
  if (!compareNumericList(item.baseEnergyShield, c.baseEnergyShield)) return false;
  if (!compareNumericList(item.baseDefencePercentile, c.baseDefencePercentile)) return false;
  if (!matchStringArrayCondition(item.explicitMods, c.hasExplicitMod)) return false;
  if (!matchExplicitModClauses(item.explicitMods, c.hasExplicitModClauses)) return false;
  if (!matchStringArrayCondition(item.enchantments, c.hasEnchantment)) return false;
  if (!matchStringArrayCondition(item.enchantments, c.enchantmentPassiveNode)) return false;
  if (c.identified !== undefined && Boolean(item.identified) !== c.identified) return false;
  if (c.corrupted !== undefined && Boolean(item.corrupted) !== c.corrupted) return false;
  if (c.mirrored !== undefined && Boolean(item.mirrored) !== c.mirrored) return false;
  if (c.fracturedItem !== undefined && Boolean(item.fracturedItem) !== c.fracturedItem) return false;
  if (c.anyEnchantment !== undefined && Boolean(item.anyEnchantment) !== c.anyEnchantment) return false;
  return true;
}

function mergeStyle(base: FilterStyle, patch: FilterStyle): FilterStyle {
  const next: FilterStyle = {
    ...base,
    ...(patch.textColor ? { textColor: patch.textColor } : {}),
    ...(patch.borderColor ? { borderColor: patch.borderColor } : {}),
    ...(patch.backgroundColor ? { backgroundColor: patch.backgroundColor } : {}),
    ...(patch.fontSize !== undefined ? { fontSize: patch.fontSize } : {}),
    ...(patch.alertSound ? { alertSound: patch.alertSound } : {}),
    ...(patch.customAlertSound ? { customAlertSound: patch.customAlertSound } : {}),
    ...(patch.disableDropSound !== undefined ? { disableDropSound: patch.disableDropSound } : {}),
    ...(patch.disableDropSoundIfAlertSound !== undefined ? { disableDropSoundIfAlertSound: patch.disableDropSoundIfAlertSound } : {}),
    ...(patch.minimapIcon ? { minimapIcon: patch.minimapIcon, minimapIconDisabled: false } : {}),
    ...(patch.playEffect ? { playEffect: patch.playEffect, playEffectNone: false } : {}),
  };
  if (patch.minimapIconDisabled) {
    delete next.minimapIcon;
    next.minimapIconDisabled = true;
  }
  if (patch.playEffectNone) {
    delete next.playEffect;
    next.playEffectNone = true;
  }
  return next;
}

/**
 * Evaluates a PoE 2 filter AST against an item, supporting `Continue` fall-through
 * where matching styles merge sequentially until a non-Continue rule terminates evaluation.
 */
export function evaluateFilterAst(
  doc: FilterDocumentAst,
  item: FilterEvaluationItem,
): FilterEvaluationResult {
  const isUnknown = !item.className.trim() || item.className === 'Unknown' || !item.baseType.trim();
  const isCore = doc.coreBaseTypes.some((b) => b.toLowerCase() === item.baseType.toLowerCase());
  if (isUnknown) {
    return {
      action: 'Show',
      ruleId: null,
      ruleLabelKo: '신규·미분류 베이스 기본 보호',
      matchedRuleIds: [],
      protected: true,
      style: { textColor: [255, 255, 255], borderColor: [110, 210, 180], fontSize: 38 },
    };
  }

  const ordered = [...doc.rules]
    .filter((r) => r.enabled)
    .sort((a, b) => a.priority - b.priority);

  let accumulatedStyle: FilterStyle = {};
  const matchedRuleIds: string[] = [];
  let lastMatched: FilterRuleNode | null = null;

  for (const rule of ordered) {
    if (!ruleMatchesItem(rule, item)) continue;
    matchedRuleIds.push(rule.id);
    accumulatedStyle = mergeStyle(accumulatedStyle, rule.style);
    lastMatched = rule;
    if (!rule.continue) {
      return {
        action: rule.action,
        ruleId: rule.id,
        ruleLabelKo: rule.labelKo,
        matchedRuleIds,
        protected: Boolean(rule.protected) || isCore,
        style: accumulatedStyle,
      };
    }
  }

  if (lastMatched) {
    return {
      action: lastMatched.action,
      ruleId: lastMatched.id,
      ruleLabelKo: lastMatched.labelKo,
      matchedRuleIds,
      protected: Boolean(lastMatched.protected) || isCore,
      style: accumulatedStyle,
    };
  }

  return {
    action: 'Show',
    ruleId: null,
    ruleLabelKo: isCore ? '빌드 핵심 베이스 보호' : '일치 규칙 없음 · 기본 표시',
    matchedRuleIds,
    protected: isCore,
    style: isCore ? { textColor: [255, 235, 170], borderColor: [220, 168, 83], fontSize: 42 } : {},
  };
}

function validRgba(color?: [number, number, number, number?]): boolean {
  if (!color) return true;
  if (color.length < 3 || color.length > 4) return false;
  return color.every((v) => v !== undefined && Number.isInteger(v) && v >= 0 && v <= 255);
}

function hasAnyCondition(c: FilterConditions, rawDirectives?: readonly string[]): boolean {
  return Boolean(
    c.classes?.values.length ||
    c.baseTypes?.values.length ||
    c.rarity?.values.length ||
    c.itemLevel?.length ||
    c.areaLevel?.length ||
    c.dropLevel?.length ||
    c.quality?.length ||
    c.sockets?.length ||
    c.stackSize?.length ||
    c.waystoneTier?.length ||
    c.unidentifiedItemTier?.length ||
    c.gemLevel?.length ||
    c.corruptedMods?.length ||
    c.height?.length ||
    c.width?.length ||
    c.baseArmour?.length ||
    c.baseEvasion?.length ||
    c.baseEnergyShield?.length ||
    c.baseDefencePercentile?.length ||
    c.hasExplicitMod?.values.length ||
    c.hasExplicitModClauses?.some((clause) => clause.values.length > 0) ||
    c.hasEnchantment?.values.length ||
    c.enchantmentPassiveNode?.values.length ||
    c.identified !== undefined ||
    c.corrupted !== undefined ||
    c.mirrored !== undefined ||
    c.fracturedItem !== undefined ||
    c.anyEnchantment !== undefined ||
    (rawDirectives && rawDirectives.some((d) => d.trim().length > 0)),
  );
}

export function validateFilterAst(doc: FilterDocumentAst): FilterValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const shadowedRuleIds: string[] = [];
  const enabled = [...doc.rules].filter((r) => r.enabled).sort((a, b) => a.priority - b.priority);
  const seenSignatures = new Map<string, FilterRuleNode>();

  for (let idx = 0; idx < enabled.length; idx += 1) {
    const rule = enabled[idx];
    const isLastEnabled = idx === enabled.length - 1;
    // Allow catch-all Hide/Show rules only when explicitly placed last or at priority >= 900
    if (!hasAnyCondition(rule.conditions, rule.rawDirectives) && !isLastEnabled && rule.priority < 900) {
      errors.push(`${rule.labelKo}: 조건이 비어 있는 규칙은 마지막 폴백 위치에만 허용됩니다.`);
    }
    if ((rule.conditions.baseTypes?.values ?? []).some((v) => /["\r\n]/.test(v))) {
      errors.push(`${rule.labelKo}: 베이스 이름에 따옴표나 줄바꿈이 포함되었습니다.`);
    }
    if ((rule.conditions.classes?.values ?? []).some((v) => /["\r\n]/.test(v))) {
      errors.push(`${rule.labelKo}: 아이템 종류(Class)에 따옴표나 줄바꿈이 포함되었습니다.`);
    }
    if (
      (rule.conditions.hasExplicitMod?.values ?? []).some((v) => /["\r\n]/.test(v)) ||
      (rule.conditions.hasExplicitModClauses ?? []).some((clause) =>
        clause.values.some((v) => /["\r\n]/.test(v)),
      )
    ) {
      errors.push(`${rule.labelKo}: 명시 속성(HasExplicitMod)에 따옴표나 줄바꿈이 포함되었습니다.`);
    }
    if (
      (rule.conditions.hasEnchantment?.values ?? []).some((v) => /["\r\n]/.test(v)) ||
      (rule.conditions.enchantmentPassiveNode?.values ?? []).some((v) => /["\r\n]/.test(v))
    ) {
      errors.push(`${rule.labelKo}: 인챈트(HasEnchantment) 조건에 따옴표나 줄바꿈이 포함되었습니다.`);
    }
    if (!validRgba(rule.style.textColor) || !validRgba(rule.style.borderColor) || !validRgba(rule.style.backgroundColor)) {
      errors.push(`${rule.labelKo}: 색상은 0~255 정수 RGB(A)여야 합니다.`);
    }
    if (rule.style.fontSize !== undefined && (!Number.isInteger(rule.style.fontSize) || rule.style.fontSize < 18 || rule.style.fontSize > 45)) {
      errors.push(`${rule.labelKo}: 글자 크기는 18~45 정수여야 합니다.`);
    }
    if (rule.style.alertSound) {
      const { id, volume } = rule.style.alertSound;
      if (!Number.isInteger(id) || id < 1 || id > 16 || !Number.isInteger(volume) || volume < 0 || volume > 300) {
        errors.push(`${rule.labelKo}: 알림음은 ID 1~16, 음량 0~300이어야 합니다.`);
      }
    }
    if (rule.style.minimapIcon) {
      const { size, color, shape } = rule.style.minimapIcon;
      if (![0, 1, 2].includes(size) || !FILTER_COLOR_NAMES.includes(color) || !FILTER_ICON_SHAPES.includes(shape)) {
        errors.push(`${rule.labelKo}: 미니맵 아이콘 설정이 PoE2 문법과 맞지 않습니다.`);
      }
    }
    if (rule.style.playEffect && !FILTER_COLOR_NAMES.includes(rule.style.playEffect.color)) {
      errors.push(`${rule.labelKo}: 빛기둥 색상이 지원 목록에 없습니다.`);
    }
    if (rule.action === 'Hide') {
      const hiddenCore = (rule.conditions.baseTypes?.values ?? []).filter((b) =>
        doc.coreBaseTypes.some((c) => c.toLowerCase() === b.toLowerCase()),
      );
      if (hiddenCore.length > 0) {
        errors.push(`${rule.labelKo}: 빌드 핵심 베이스(${hiddenCore.join(', ')})를 숨길 수 없습니다.`);
      }
      if (rule.conditions.rarity?.values.includes('Unique') && !rule.conditions.baseTypes?.values.length) {
        warnings.push(`${rule.labelKo}: 베이스 지정 없이 고유 등급 전체를 숨기고 있습니다.`);
      }
    }

    const sig = JSON.stringify({ c: rule.conditions, raw: rule.rawDirectives ?? [] });
    const prev = seenSignatures.get(sig);
    if (prev && !prev.continue) {
      if (prev.action !== rule.action) {
        errors.push(`${prev.labelKo} / ${rule.labelKo}: 동일 조건에 상충하는 표시·숨김 규칙이 있습니다.`);
      } else {
        shadowedRuleIds.push(rule.id);
        warnings.push(`${rule.labelKo}: 상위 규칙 "${prev.labelKo}"에 가려져 도달할 수 없습니다.`);
      }
    } else {
      seenSignatures.set(sig, rule);
    }
  }

  return { valid: errors.length === 0, errors, warnings, shadowedRuleIds };
}
