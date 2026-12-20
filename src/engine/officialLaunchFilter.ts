export interface OfficialLaunchFilterEntry {
  name: string;
  status: string;
  relation?: { kind: string; from?: string; to?: string };
}

export interface OfficialLaunchFilterGroup {
  section: string;
  category: string;
  filterField: 'Class' | 'BaseType' | null;
  copyable?: boolean;
  entries: readonly OfficialLaunchFilterEntry[];
}

export function escapePoe2FilterValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function buildOfficialLaunchFilterCondition(
  group: OfficialLaunchFilterGroup,
  entry?: OfficialLaunchFilterEntry,
): string {
  if (!group.filterField || group.copyable === false) return '';
  const field = entry ? 'BaseType' : group.filterField;
  const entries = entry ? [entry] : group.entries;
  const values = field === 'Class' ? [group.category] : entries.map(item => item.name);
  const unique = [...new Set(values.filter((value) => value.trim().length > 0))];
  if (unique.length === 0) return '';
  return `${field} == ${unique
    .map((value) => `"${escapePoe2FilterValue(value)}"`)
    .join(' ')}`;
}

export type OfficialFilterPresetId = 'starter' | 'regular' | 'strict';
export type OfficialFilterRarity = 'Normal' | 'Magic' | 'Rare' | 'Unique';

export interface OfficialFilterStyle {
  textColor?: [number, number, number, number?];
  borderColor?: [number, number, number, number?];
  backgroundColor?: [number, number, number, number?];
  fontSize?: number;
  alertSound?: number;
}

export interface OfficialFilterConditions {
  classes?: string[];
  baseTypes?: string[];
  rarities?: OfficialFilterRarity[];
  minItemLevel?: number;
  maxItemLevel?: number;
  identified?: boolean;
}

export interface OfficialFilterRule {
  id: string;
  enabled: boolean;
  action: 'Show' | 'Hide';
  labelKo: string;
  priority: number;
  protected?: boolean;
  conditions: OfficialFilterConditions;
  style: OfficialFilterStyle;
  rawDirectives?: string[];
}

export interface OfficialFilterDocument {
  version: 1;
  presetId: OfficialFilterPresetId;
  presetVersion: string;
  updatedAt: string;
  coreBaseTypes: string[];
  rules: OfficialFilterRule[];
}

export interface OfficialFilterItem {
  className: string;
  baseType: string;
  rarity: OfficialFilterRarity;
  itemLevel: number;
  identified?: boolean;
}

export interface OfficialFilterDecision {
  action: 'Show' | 'Hide';
  ruleId: string | null;
  ruleLabelKo: string;
  protected: boolean;
  style: OfficialFilterStyle;
}

export interface OfficialFilterValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

const PRESET_VERSION = '1.0.4-1';
const safeClasses = ['Currency', 'Waystones', 'Tablets', 'Relics'];

export function createOfficialFilterPreset(
  presetId: OfficialFilterPresetId,
  coreBaseTypes: readonly string[] = [],
): OfficialFilterDocument {
  const fontSize = presetId === 'starter' ? 42 : presetId === 'regular' ? 38 : 34;
  const rules: OfficialFilterRule[] = [
    {
      id: 'protect-core', enabled: coreBaseTypes.length > 0, action: 'Show', labelKo: '빌드 핵심 베이스 보호', priority: 0,
      protected: true, conditions: { baseTypes: [...new Set(coreBaseTypes.filter(Boolean))] },
      style: { textColor: [255, 235, 170], borderColor: [220, 168, 83], fontSize: 45, alertSound: 6 },
    },
    {
      id: 'protect-unidentified', enabled: true, action: 'Show', labelKo: '미확인 아이템 보호', priority: 10,
      protected: true, conditions: { identified: false },
      style: { textColor: [235, 235, 235], borderColor: [90, 180, 150], fontSize: 40 },
    },
    {
      id: 'protect-system', enabled: true, action: 'Show', labelKo: '통화·경로석·석판·유물 보호', priority: 20,
      protected: true, conditions: { classes: safeClasses },
      style: { textColor: [255, 255, 255], borderColor: [220, 168, 83], fontSize },
    },
    {
      id: 'show-rare', enabled: true, action: 'Show', labelKo: '희귀·고유 아이템 표시', priority: 40,
      conditions: { rarities: ['Rare', 'Unique'] },
      style: { textColor: [255, 220, 120], fontSize },
    },
  ];
  if (presetId !== 'starter') {
    rules.push({
      id: 'hide-normal', enabled: true, action: 'Hide', labelKo: presetId === 'strict' ? '일반·마법 장비 숨김' : '저레벨 일반 장비 숨김',
      priority: 80, conditions: presetId === 'strict'
        ? { rarities: ['Normal', 'Magic'] }
        : { rarities: ['Normal'], maxItemLevel: 67 },
      style: {},
    });
  }
  return {
    version: 1,
    presetId,
    presetVersion: PRESET_VERSION,
    updatedAt: new Date().toISOString(),
    coreBaseTypes: [...new Set(coreBaseTypes.filter(Boolean))],
    rules,
  };
}

function matchesConditions(conditions: OfficialFilterConditions, item: OfficialFilterItem): boolean {
  if (conditions.classes?.length && !conditions.classes.includes(item.className)) return false;
  if (conditions.baseTypes?.length && !conditions.baseTypes.includes(item.baseType)) return false;
  if (conditions.rarities?.length && !conditions.rarities.includes(item.rarity)) return false;
  if (conditions.minItemLevel !== undefined && item.itemLevel < conditions.minItemLevel) return false;
  if (conditions.maxItemLevel !== undefined && item.itemLevel > conditions.maxItemLevel) return false;
  if (conditions.identified !== undefined && Boolean(item.identified) !== conditions.identified) return false;
  return true;
}

export function evaluateOfficialFilter(
  document: OfficialFilterDocument,
  item: OfficialFilterItem,
): OfficialFilterDecision {
  const isUnknown = !item.className.trim() || item.className === 'Unknown' || !item.baseType.trim();
  const isCore = document.coreBaseTypes.includes(item.baseType);
  if (isUnknown || isCore) {
    return {
      action: 'Show', ruleId: isCore ? 'protect-core' : null,
      ruleLabelKo: isCore ? '빌드 핵심 베이스 보호' : '신규·미분류 베이스 기본 보호', protected: true,
      style: isCore ? document.rules.find(rule => rule.id === 'protect-core')?.style ?? {} : {},
    };
  }
  const match = [...document.rules]
    .filter(rule => rule.enabled)
    .sort((a, b) => a.priority - b.priority)
    .find(rule => matchesConditions(rule.conditions, item));
  return match
    ? { action: match.action, ruleId: match.id, ruleLabelKo: match.labelKo, protected: Boolean(match.protected), style: match.style }
    : { action: 'Show', ruleId: null, ruleLabelKo: '일치 규칙 없음 · 기본 표시', protected: true, style: {} };
}

function conditionKey(conditions: OfficialFilterConditions): string {
  return JSON.stringify({
    classes: [...(conditions.classes ?? [])].sort(),
    baseTypes: [...(conditions.baseTypes ?? [])].sort(),
    rarities: [...(conditions.rarities ?? [])].sort(),
    minItemLevel: conditions.minItemLevel ?? null,
    maxItemLevel: conditions.maxItemLevel ?? null,
    identified: conditions.identified ?? null,
  });
}

function colorValid(color: OfficialFilterStyle['textColor']): boolean {
  return !color || (color.length >= 3 && color.length <= 4 && color.every(value => value !== undefined && Number.isInteger(value) && value >= 0 && value <= 255));
}

export function validateOfficialFilter(document: OfficialFilterDocument): OfficialFilterValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const enabled = document.rules.filter(rule => rule.enabled);
  for (const rule of enabled) {
    const hasCondition = Object.values(rule.conditions).some(value => Array.isArray(value) ? value.length > 0 : value !== undefined);
    if (!hasCondition) errors.push(`${rule.labelKo}: 빈 조건은 허용되지 않습니다.`);
    if ((rule.conditions.baseTypes ?? []).some(value => /["\r\n]/.test(value))) errors.push(`${rule.labelKo}: 베이스 이름의 따옴표 또는 줄바꿈을 제거하세요.`);
    if (!colorValid(rule.style.textColor) || !colorValid(rule.style.borderColor) || !colorValid(rule.style.backgroundColor)) {
      errors.push(`${rule.labelKo}: 색상은 0~255 정수 RGB(A)여야 합니다.`);
    }
    if (rule.style.fontSize !== undefined && (!Number.isInteger(rule.style.fontSize) || rule.style.fontSize < 18 || rule.style.fontSize > 45)) {
      errors.push(`${rule.labelKo}: 글자 크기는 18~45여야 합니다.`);
    }
    if (rule.style.alertSound !== undefined && (!Number.isInteger(rule.style.alertSound) || rule.style.alertSound < 1 || rule.style.alertSound > 16)) {
      errors.push(`${rule.labelKo}: 내장 알림음은 1~16이어야 합니다.`);
    }
    if (rule.rawDirectives?.some(value => value.trim())) errors.push(`${rule.labelKo}: 지원하지 않는 지시문은 원문을 보관하지만 내보낼 수 없습니다.`);
    if (rule.action === 'Hide' && (rule.conditions.baseTypes ?? []).some(base => document.coreBaseTypes.includes(base))) {
      errors.push(`${rule.labelKo}: 보호 중인 핵심 베이스(${rule.conditions.baseTypes!.filter(base => document.coreBaseTypes.includes(base)).join(', ')})를 숨길 수 없습니다.`);
    }
  }
  const byCondition = new Map<string, OfficialFilterRule>();
  for (const rule of enabled) {
    const key = conditionKey(rule.conditions);
    const existing = byCondition.get(key);
    if (existing && existing.action !== rule.action) errors.push(`${existing.labelKo} / ${rule.labelKo}: 같은 조건의 표시·숨김 규칙이 충돌합니다.`);
    else byCondition.set(key, rule);
  }
  if (document.coreBaseTypes.length === 0) warnings.push('빌드 핵심 베이스가 비어 있습니다. 필요한 장비를 직접 추가하세요.');
  return { valid: errors.length === 0, errors, warnings };
}

function renderColor(name: string, color: [number, number, number, number?] | undefined): string | null {
  return color ? `  ${name} ${color.join(' ')}` : null;
}

function renderRule(rule: OfficialFilterRule): string {
  const lines = [rule.action, `  # ${rule.labelKo}`];
  const conditions = rule.conditions;
  if (conditions.classes?.length) lines.push(`  Class == ${conditions.classes.map(value => `"${escapePoe2FilterValue(value)}"`).join(' ')}`);
  if (conditions.baseTypes?.length) lines.push(`  BaseType == ${conditions.baseTypes.map(value => `"${escapePoe2FilterValue(value)}"`).join(' ')}`);
  if (conditions.rarities?.length) lines.push(`  Rarity == ${conditions.rarities.join(' ')}`);
  if (conditions.minItemLevel !== undefined) lines.push(`  ItemLevel >= ${conditions.minItemLevel}`);
  if (conditions.maxItemLevel !== undefined) lines.push(`  ItemLevel <= ${conditions.maxItemLevel}`);
  if (conditions.identified !== undefined) lines.push(`  Identified ${conditions.identified ? 'True' : 'False'}`);
  for (const rendered of [
    renderColor('SetTextColor', rule.style.textColor),
    renderColor('SetBorderColor', rule.style.borderColor),
    renderColor('SetBackgroundColor', rule.style.backgroundColor),
    rule.style.fontSize === undefined ? null : `  SetFontSize ${rule.style.fontSize}`,
    rule.style.alertSound === undefined ? null : `  PlayAlertSound ${rule.style.alertSound} 100`,
  ]) if (rendered) lines.push(rendered);
  return lines.join('\n');
}

export function serializeOfficialFilter(document: OfficialFilterDocument): string {
  const validation = validateOfficialFilter(document);
  if (!validation.valid) throw new Error(`필터를 내보낼 수 없습니다: ${validation.errors.join(' ')}`);
  const metadata = encodeURIComponent(JSON.stringify(document));
  const rules = [...document.rules].filter(rule => rule.enabled).sort((a, b) => a.priority - b.priority);
  return [
    `# Wraeclast Ledger ${document.presetVersion}`,
    `# 프리셋: ${document.presetId} · 변경 요약: ${rules.length}개 규칙, 핵심 베이스 ${document.coreBaseTypes.length}개`,
    '# 실제 1.0 클라이언트 수동 로드 확인 전 · 생성기 검증 통과',
    `# WL_DOCUMENT ${metadata}`,
    '',
    ...rules.flatMap(rule => [renderRule(rule), '']),
  ].join('\n').trimEnd() + '\n';
}

export function parseGeneratedOfficialFilter(text: string): OfficialFilterDocument {
  const match = text.match(/^# WL_DOCUMENT (.+)$/m);
  if (!match) throw new Error('레이클라스트 수첩에서 생성한 필터 메타데이터가 없습니다.');
  const parsed = JSON.parse(decodeURIComponent(match[1])) as OfficialFilterDocument;
  if (parsed.version !== 1 || !Array.isArray(parsed.rules)) throw new Error('지원하지 않는 필터 문서 버전입니다.');
  return parsed;
}

export function safeOfficialFilterFilename(raw: string): string {
  const stem = raw.trim().replace(/\.filter$/i, '').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '') || 'wraeclast-ledger';
  return `${stem}.filter`;
}
