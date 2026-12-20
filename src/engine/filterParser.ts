/**
 * Lossless PoE 2 1.0 `.filter` parser, serializer, and evaluation diff engine.
 * Can import NeverSink / community / Wraeclast Ledger `.filter` files and round-trip cleanly.
 */
import {
  evaluateFilterAst,
  FILTER_COLOR_NAMES,
  FILTER_ICON_SHAPES,
  validateFilterAst,
  type ExplicitModClause,
  type FilterAction,
  type FilterColorName,
  type FilterConditions,
  type FilterDocumentAst,
  type FilterEvaluationItem,
  type FilterIconShape,
  type FilterOperator,
  type FilterRarity,
  type FilterRuleNode,
  type FilterStrictnessId,
  type NumericComparison,
} from './filterAst';

function escapeQuoted(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function parseQuotedTokens(rest: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest)) !== null) {
    if (m[1] !== undefined) out.push(m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
    else if (m[2] !== undefined) out.push(m[2]);
  }
  return out;
}

function parseOperatorAndRest(raw: string): { op: FilterOperator; rest: string } {
  const m = raw.trim().match(/^(==|!=|>=|<=|=|>|<)\s*(.+)$/);
  if (m) return { op: m[1] as FilterOperator, rest: m[2].trim() };
  return { op: '=', rest: raw.trim() };
}

function parseNumeric(raw: string): NumericComparison | null {
  const { op, rest } = parseOperatorAndRest(raw);
  const value = Number(rest);
  if (!Number.isFinite(value)) return null;
  return { op, value };
}

function parseRgba(raw: string): [number, number, number, number?] | null {
  const nums = raw.trim().split(/\s+/).map(Number);
  if (nums.length < 3 || nums.length > 4 || nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return nums.length === 4 ? [nums[0], nums[1], nums[2], nums[3]] : [nums[0], nums[1], nums[2]];
}

const VALID_RARITIES = new Set<FilterRarity>(['Normal', 'Magic', 'Rare', 'Unique']);

const NUMERIC_CONDITION_MAP: Record<string, keyof FilterConditions> = {
  ItemLevel: 'itemLevel',
  AreaLevel: 'areaLevel',
  DropLevel: 'dropLevel',
  Quality: 'quality',
  Sockets: 'sockets',
  StackSize: 'stackSize',
  WaystoneTier: 'waystoneTier',
  UnidentifiedItemTier: 'unidentifiedItemTier',
  GemLevel: 'gemLevel',
  CorruptedMods: 'corruptedMods',
  Height: 'height',
  Width: 'width',
  BaseArmour: 'baseArmour',
  BaseEvasion: 'baseEvasion',
  BaseEnergyShield: 'baseEnergyShield',
  BaseDefencePercentile: 'baseDefencePercentile',
};

const BOOL_CONDITION_MAP: Record<string, keyof FilterConditions> = {
  Identified: 'identified',
  Corrupted: 'corrupted',
  Mirrored: 'mirrored',
  FracturedItem: 'fracturedItem',
  AnyEnchantment: 'anyEnchantment',
};

function stripInlineComment(line: string): { code: string; comment: string | null } {
  let inQuote = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\\' && inQuote) {
      i += 1;
      continue;
    }
    if (ch === '"') inQuote = !inQuote;
    else if (ch === '#' && !inQuote) {
      return { code: line.slice(0, i).trim(), comment: line.slice(i + 1).trim() };
    }
  }
  return { code: line.trim(), comment: null };
}

export function parsePoe2Filter(text: string, sourceLabel = '가져온 필터'): FilterDocumentAst {
  const lines = text.split(/\r?\n/);
  const headerComments: string[] = [];
  const rules: FilterRuleNode[] = [];
  let current: FilterRuleNode | null = null;
  let activeSection = '일반';
  let strictness: FilterStrictnessId = 'regular';
  let presetVersion = '2.0.0';
  let coreBaseTypes: string[] = [];

  const flush = () => {
    if (current) {
      rules.push(current);
      current = null;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('#')) {
      const textBody = trimmed.replace(/^#+\s*/, '');
      const strictMatch = textBody.match(/프리셋:\s*(soft|regular|semi-strict|strict|uber-strict)/i);
      if (strictMatch) strictness = strictMatch[1].toLowerCase() as FilterStrictnessId;
      const verMatch = textBody.match(/^Wraeclast Ledger\s+([^\s]+)/);
      if (verMatch) presetVersion = verMatch[1];
      const coreMatch = textBody.match(/^WL_CORE_BASES\s+(.+)$/);
      if (coreMatch) {
        coreBaseTypes = parseQuotedTokens(coreMatch[1]);
        continue;
      }
      if (/^={3,}/.test(textBody)) {
        const sec = textBody.replace(/=/g, '').trim();
        if (sec) activeSection = sec;
        continue;
      }
      if (current) {
        if (!current.labelKo || current.labelKo.startsWith('규칙 #')) {
          current.labelKo = textBody.slice(0, 80);
        }
        current.comments = [...(current.comments ?? []), textBody];
      } else {
        headerComments.push(textBody);
      }
      continue;
    }

    const { code, comment } = stripInlineComment(rawLine);
    if (!code) continue;

    if (code === 'Show' || code === 'Hide' || code === 'Minimal') {
      flush();
      const idx = rules.length + 1;
      current = {
        id: `rule-${idx}`,
        section: activeSection,
        labelKo: comment || `규칙 #${idx} (${code})`,
        enabled: true,
        action: code as FilterAction,
        priority: idx * 10,
        conditions: {},
        style: {},
      };
      continue;
    }

    if (!current) continue;

    if (code === 'Continue') {
      current.continue = true;
      continue;
    }
    if (code === 'DisableDropSound' || /^DisableDropSound\s+True$/i.test(code)) {
      current.style.disableDropSound = true;
      continue;
    }
    if (code === 'DisableDropSoundIfAlertSound' || /^DisableDropSoundIfAlertSound\s+True$/i.test(code)) {
      current.style.disableDropSoundIfAlertSound = true;
      continue;
    }

    const spaceIdx = code.search(/\s/);
    if (spaceIdx < 0) {
      current.rawDirectives = [...(current.rawDirectives ?? []), code];
      continue;
    }
    const keyword = code.slice(0, spaceIdx);
    const argStr = code.slice(spaceIdx + 1).trim();

    if (keyword === 'HasExplicitMod') {
      const countMatch = argStr.match(/^(==|!=|>=|<=|=|>|<)\s*(\d+)\s+(.+)$/);
      const bareCountMatch = !countMatch ? argStr.match(/^(\d+)\s+(.+)$/) : null;
      let clause: ExplicitModClause;
      if (countMatch) {
        const countOp = countMatch[1] as FilterOperator;
        const count = Number(countMatch[2]);
        const values = parseQuotedTokens(countMatch[3]);
        clause = { countOp, count, values };
      } else if (bareCountMatch) {
        const count = Number(bareCountMatch[1]);
        const values = parseQuotedTokens(bareCountMatch[2]);
        clause = { countOp: '=', count, values };
      } else {
        const { op, rest } = parseOperatorAndRest(argStr);
        const values = parseQuotedTokens(rest);
        clause = { exact: op === '==', values };
      }
      current.conditions.hasExplicitModClauses = [...(current.conditions.hasExplicitModClauses ?? []), clause];
      continue;
    }

    if (keyword === 'Class' || keyword === 'BaseType' || keyword === 'HasEnchantment' || keyword === 'EnchantmentPassiveNode') {
      const { op, rest } = parseOperatorAndRest(argStr);
      const values = parseQuotedTokens(rest);
      const target = { exact: op === '==', values };
      if (keyword === 'Class') current.conditions.classes = target;
      else if (keyword === 'BaseType') current.conditions.baseTypes = target;
      else if (keyword === 'HasEnchantment') current.conditions.hasEnchantment = target;
      else current.conditions.enchantmentPassiveNode = target;
      continue;
    }

    if (keyword === 'Rarity') {
      const { op, rest } = parseOperatorAndRest(argStr);
      const values = parseQuotedTokens(rest).filter((v): v is FilterRarity => VALID_RARITIES.has(v as FilterRarity));
      if (values.length > 0) current.conditions.rarity = { op, values };
      continue;
    }

    if (keyword in NUMERIC_CONDITION_MAP) {
      const key = NUMERIC_CONDITION_MAP[keyword];
      const parsed = parseNumeric(argStr);
      if (parsed) {
        const list = (current.conditions[key] as NumericComparison[] | undefined) ?? [];
        (current.conditions as Record<string, unknown>)[key] = [...list, parsed];
      } else {
        current.rawDirectives = [...(current.rawDirectives ?? []), code];
      }
      continue;
    }

    if (keyword in BOOL_CONDITION_MAP) {
      const key = BOOL_CONDITION_MAP[keyword];
      (current.conditions as Record<string, unknown>)[key] = /^true$/i.test(argStr);
      continue;
    }

    if (keyword === 'SetTextColor' || keyword === 'SetBorderColor' || keyword === 'SetBackgroundColor') {
      const rgba = parseRgba(argStr);
      if (rgba) {
        if (keyword === 'SetTextColor') current.style.textColor = rgba;
        else if (keyword === 'SetBorderColor') current.style.borderColor = rgba;
        else current.style.backgroundColor = rgba;
      } else {
        current.rawDirectives = [...(current.rawDirectives ?? []), code];
      }
      continue;
    }

    if (keyword === 'SetFontSize') {
      const size = Number(argStr);
      if (Number.isInteger(size)) current.style.fontSize = size;
      else current.rawDirectives = [...(current.rawDirectives ?? []), code];
      continue;
    }

    if (keyword === 'PlayAlertSound' || keyword === 'PlayAlertSoundPositional') {
      const parts = argStr.split(/\s+/);
      const id = Number(parts[0]);
      const volume = parts[1] !== undefined ? Number(parts[1]) : 100;
      if (Number.isInteger(id) && Number.isInteger(volume)) {
        const positional = keyword === 'PlayAlertSoundPositional';
        current.style.alertSound = positional ? { id, volume, positional: true } : { id, volume };
      } else {
        current.rawDirectives = [...(current.rawDirectives ?? []), code];
      }
      continue;
    }

    if (keyword === 'CustomAlertSound' || keyword === 'CustomAlertSoundOptional') {
      const tokens = parseQuotedTokens(argStr);
      if (tokens[0]) {
        const vol = tokens[1] !== undefined && Number.isFinite(Number(tokens[1])) ? Number(tokens[1]) : undefined;
        current.style.customAlertSound = {
          path: tokens[0],
          ...(vol !== undefined ? { volume: vol } : {}),
          optional: keyword === 'CustomAlertSoundOptional',
        };
      }
      continue;
    }

    if (keyword === 'MinimapIcon') {
      const parts = argStr.split(/\s+/);
      const size = Number(parts[0]);
      if (size === -1) {
        current.style.minimapIconDisabled = true;
        continue;
      }
      const color = parts[1] as FilterColorName;
      const shape = parts[2] as FilterIconShape;
      if ([0, 1, 2].includes(size) && FILTER_COLOR_NAMES.includes(color) && FILTER_ICON_SHAPES.includes(shape)) {
        current.style.minimapIcon = { size: size as 0 | 1 | 2, color, shape };
      } else {
        current.rawDirectives = [...(current.rawDirectives ?? []), code];
      }
      continue;
    }

    if (keyword === 'PlayEffect') {
      const parts = argStr.split(/\s+/);
      if (parts[0]?.toLowerCase() === 'none') {
        current.style.playEffectNone = true;
        continue;
      }
      const color = parts[0] as FilterColorName;
      if (FILTER_COLOR_NAMES.includes(color)) {
        const temp = parts[1]?.toLowerCase() === 'temp';
        current.style.playEffect = temp ? { color, temp: true } : { color };
      } else {
        current.rawDirectives = [...(current.rawDirectives ?? []), code];
      }
      continue;
    }

    current.rawDirectives = [...(current.rawDirectives ?? []), code];
  }

  flush();

  return {
    version: 2,
    strictness,
    presetVersion,
    updatedAt: new Date().toISOString(),
    sourceLabel,
    coreBaseTypes,
    headerComments,
    rules,
  };
}

function renderStringCond(keyword: string, cond?: { exact?: boolean; values: string[] }): string | null {
  if (!cond || cond.values.length === 0) return null;
  const op = cond.exact ? '==' : '=';
  return `  ${keyword} ${op} ${cond.values.map((v) => `"${escapeQuoted(v)}"`).join(' ')}`;
}

function renderNumericConds(keyword: string, list?: NumericComparison[]): string[] {
  if (!list || list.length === 0) return [];
  return list.map((c) => `  ${keyword} ${c.op} ${c.value}`);
}

function renderExplicitModClause(clause: ExplicitModClause): string | null {
  if (clause.values.length === 0) return null;
  const quoted = clause.values.map((v) => `"${escapeQuoted(v)}"`).join(' ');
  if (clause.count !== undefined && clause.countOp) {
    return `  HasExplicitMod ${clause.countOp}${clause.count} ${quoted}`;
  }
  const op = clause.exact ? '==' : '=';
  return `  HasExplicitMod ${op} ${quoted}`;
}

function renderRuleAst(rule: FilterRuleNode): string {
  const lines: string[] = [rule.action, `  # ${rule.labelKo}`];
  if (rule.comments?.length) {
    for (const comment of rule.comments) {
      const trimmed = comment.trim();
      if (trimmed && trimmed !== rule.labelKo.trim()) {
        lines.push(`  # ${trimmed}`);
      }
    }
  }
  const c = rule.conditions;
  const s = rule.style;

  const strConds = [
    renderStringCond('Class', c.classes),
    renderStringCond('BaseType', c.baseTypes),
    renderStringCond('HasExplicitMod', c.hasExplicitMod),
    ...(c.hasExplicitModClauses ?? []).map(renderExplicitModClause),
    renderStringCond('HasEnchantment', c.hasEnchantment),
    renderStringCond('EnchantmentPassiveNode', c.enchantmentPassiveNode),
  ].filter((x): x is string => Boolean(x));
  lines.push(...strConds);

  if (c.rarity && c.rarity.values.length > 0) {
    lines.push(`  Rarity ${c.rarity.op} ${c.rarity.values.join(' ')}`);
  }

  for (const [kw, key] of Object.entries(NUMERIC_CONDITION_MAP)) {
    lines.push(...renderNumericConds(kw, c[key] as NumericComparison[] | undefined));
  }
  for (const [kw, key] of Object.entries(BOOL_CONDITION_MAP)) {
    const val = c[key] as boolean | undefined;
    if (val !== undefined) lines.push(`  ${kw} ${val ? 'True' : 'False'}`);
  }

  if (s.textColor) lines.push(`  SetTextColor ${s.textColor.join(' ')}`);
  if (s.borderColor) lines.push(`  SetBorderColor ${s.borderColor.join(' ')}`);
  if (s.backgroundColor) lines.push(`  SetBackgroundColor ${s.backgroundColor.join(' ')}`);
  if (s.fontSize !== undefined) lines.push(`  SetFontSize ${s.fontSize}`);
  if (s.alertSound) {
    const kw = s.alertSound.positional ? 'PlayAlertSoundPositional' : 'PlayAlertSound';
    lines.push(`  ${kw} ${s.alertSound.id} ${s.alertSound.volume}`);
  }
  if (s.customAlertSound) {
    const kw = s.customAlertSound.optional ? 'CustomAlertSoundOptional' : 'CustomAlertSound';
    const vol = s.customAlertSound.volume !== undefined ? ` ${s.customAlertSound.volume}` : '';
    lines.push(`  ${kw} "${escapeQuoted(s.customAlertSound.path)}"${vol}`);
  }
  if (s.disableDropSound) lines.push('  DisableDropSound');
  if (s.disableDropSoundIfAlertSound) lines.push('  DisableDropSoundIfAlertSound');
  if (s.minimapIconDisabled) {
    lines.push('  MinimapIcon -1');
  } else if (s.minimapIcon) {
    lines.push(`  MinimapIcon ${s.minimapIcon.size} ${s.minimapIcon.color} ${s.minimapIcon.shape}`);
  }
  if (s.playEffectNone) {
    lines.push('  PlayEffect None');
  } else if (s.playEffect) {
    lines.push(`  PlayEffect ${s.playEffect.color}${s.playEffect.temp ? ' Temp' : ''}`);
  }
  if (rule.rawDirectives?.length) {
    for (const raw of rule.rawDirectives) lines.push(`  ${raw}`);
  }
  if (rule.continue) lines.push('  Continue');

  return lines.join('\n');
}

export function serializePoe2Filter(doc: FilterDocumentAst): string {
  const validation = validateFilterAst(doc);
  if (!validation.valid) {
    throw new Error(`필터를 내보낼 수 없습니다: ${validation.errors.join(' ')}`);
  }
  const ordered = [...doc.rules].filter((r) => r.enabled).sort((a, b) => a.priority - b.priority);
  const out: string[] = [
    `# Wraeclast Ledger ${doc.presetVersion}`,
    `# 프리셋: ${doc.strictness} · 규칙 ${ordered.length}개 · 핵심 베이스 ${doc.coreBaseTypes.length}개`,
    '# PoE 2 1.0 문법 AST 생성기 검증 통과 (실클라이언트 로드 여부는 별도 QA 표기)',
  ];
  if (doc.coreBaseTypes.length > 0) {
    out.push(`# WL_CORE_BASES ${doc.coreBaseTypes.map((b) => `"${escapeQuoted(b)}"`).join(' ')}`);
  }
  if (doc.headerComments?.length) {
    const preserved = doc.headerComments.filter(
      (line) =>
        line.trim().length > 0 &&
        !/^Wraeclast Ledger\s+/i.test(line) &&
        !line.startsWith('프리셋:') &&
        !/^PoE 2 1\.0 문법 AST/i.test(line) &&
        !/^={3,}/.test(line),
    );
    for (const line of preserved) {
      out.push(`# ${line}`);
    }
  }
  out.push('');

  let lastSection = '';
  for (const rule of ordered) {
    const sec = rule.section || '일반';
    if (sec !== lastSection) {
      out.push(`# === ${sec} ===`);
      lastSection = sec;
    }
    out.push(renderRuleAst(rule));
    out.push('');
  }
  return out.join('\n').trimEnd() + '\n';
}

export interface FilterDiffEntry {
  item: FilterEvaluationItem;
  beforeAction: FilterAction;
  afterAction: FilterAction;
  beforeRule: string;
  afterRule: string;
  styleChanged: boolean;
}

export function diffFilterDocuments(
  before: FilterDocumentAst,
  after: FilterDocumentAst,
  corpus: readonly FilterEvaluationItem[],
): FilterDiffEntry[] {
  const diffs: FilterDiffEntry[] = [];
  for (const item of corpus) {
    const a = evaluateFilterAst(before, item);
    const b = evaluateFilterAst(after, item);
    const styleChanged = JSON.stringify(a.style) !== JSON.stringify(b.style);
    if (a.action !== b.action || a.ruleLabelKo !== b.ruleLabelKo || styleChanged) {
      diffs.push({
        item,
        beforeAction: a.action,
        afterAction: b.action,
        beforeRule: a.ruleLabelKo,
        afterRule: b.ruleLabelKo,
        styleChanged,
      });
    }
  }
  return diffs;
}
