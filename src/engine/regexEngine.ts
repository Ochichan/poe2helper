import { REGEX_OPTIONS, type RegexMode } from '../data/regexData';
import { compressOptionTokens } from './regexCompressor';

export const POE2_REGEX_MAX_CHARS = 250;

export interface RegexBuildInput {
  mode: RegexMode;
  clientLang: 'ko' | 'en';
  selectedIds: string[];
  minPackSize: number;
  minRarity: number;
  minWaystoneDrop: number;
  customInclude: string;
  customExclude: string;
  /** When true, shortens unambiguous tokens against the mode corpus to pack more conditions inside 250 chars. */
  compact?: boolean;
  /** When true, treats customInclude/customExclude tokens as pre-escaped regex patterns (for programmatic callers like buildGuideRegex). */
  rawCustomRegex?: boolean;
}

export interface RegexBuildResult {
  regex: string;
  charCount: number;
  maxChars: number;
  overLimit: boolean;
  /** True when tokens had to be truncated to stay within the 250-char in-game limit. */
  truncated?: boolean;
  blockCount: number;
  splitProposal: string[];
  omittedTokens: string[];
  savedChars?: number;
}

function splitTokenBlocks(prefix: '!' | '', tokens: readonly string[]): { blocks: string[]; omitted: string[] } {
  const blocks: string[] = [];
  const omitted: string[] = [];
  let pending: string[] = [];
  for (const token of tokens) {
    if (`"${prefix}${token}"`.length > POE2_REGEX_MAX_CHARS) {
      omitted.push(token);
      continue;
    }
    const candidate = `"${prefix}${[...pending, token].join('|')}"`;
    if (candidate.length > POE2_REGEX_MAX_CHARS && pending.length > 0) {
      blocks.push(`"${prefix}${pending.join('|')}"`);
      pending = [token];
    } else {
      pending.push(token);
    }
  }
  if (pending.length > 0) blocks.push(`"${prefix}${pending.join('|')}"`);
  return { blocks, omitted };
}

function buildThresholdRegex(value: number): string {
  if (!Number.isFinite(value)) return '';
  const clamped = Math.max(0, Math.min(999, Math.floor(value)));
  if (clamped <= 0) return '';
  if (clamped >= 100) {
    const h = Math.floor(clamped / 100);
    const t = Math.floor((clamped % 100) / 10);
    const o = clamped % 10;
    const parts: string[] = [];
    if (o === 0) {
      if (t === 0) {
        parts.push(h >= 9 ? '9..' : `[${h}-9]..`);
      } else {
        parts.push(`${h}[${t}-9].`);
        if (h < 9) parts.push(`[${h + 1}-9]..`);
      }
    } else {
      parts.push(`${h}${t}[${o}-9]`);
      if (t < 9) parts.push(`${h}[${t + 1}-9].`);
      if (h < 9) parts.push(`[${h + 1}-9]..`);
    }
    parts.push('\\d{4,}');
    return `(${parts.join('|')})`;
  }
  const tens = Math.floor(clamped / 10);
  const ones = clamped % 10;
  if (tens === 0) return `([${ones}-9]|\\d{2,})`;
  if (tens >= 9) return `(9[${ones}-9]|\\d{3,})`;
  if (ones === 0) return `([${tens}-9].|\\d{3,})`;
  return `(${tens}[${ones}-9]|[${tens + 1}-9].|\\d{3,})`;
}

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const REGEX_META_CHAR_RE = /[.*+?^${}()|[\]\\]/;

function hasClosingSlash(raw: string, startIdx: number): boolean {
  let inClass = false;
  for (let j = startIdx + 1; j < raw.length; j += 1) {
    const ch = raw[j];
    if (ch === '\\' && j + 1 < raw.length) {
      j += 1;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === ']' && inClass) inClass = false;
    else if (ch === '/' && !inClass && /^\s*(?:,|$)/.test(raw.slice(j + 1))) {
      return true;
    }
  }
  return false;
}

/**
 * Splits a comma-separated custom keyword list while respecting character classes `[...]`,
 * quantifier braces `{2,}`, backslash escapes, and explicit `/pattern,with,comma/` regex literals.
 */
export function splitCustomKeywords(raw: string): string[] {
  const parts: string[] = [];
  let current = '';
  let bracketDepth = 0;
  let braceDepth = 0;
  let inSlashRegex = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      current += ch + raw[i + 1];
      i += 1;
      continue;
    }
    if (bracketDepth > 0) {
      if (ch === ']') bracketDepth -= 1;
      current += ch;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
      current += ch;
      continue;
    }
    if (!inSlashRegex && ch === '/' && braceDepth === 0 && current.trim() === '' && hasClosingSlash(raw, i)) {
      inSlashRegex = true;
      current += ch;
      continue;
    }
    if (inSlashRegex && ch === '/' && /^\s*(?:,|$)/.test(raw.slice(i + 1))) {
      inSlashRegex = false;
      current += ch;
      continue;
    }
    if (!inSlashRegex) {
      if (ch === '{') {
        braceDepth += 1;
        current += ch;
        continue;
      }
      if (ch === '}' && braceDepth > 0) {
        braceDepth -= 1;
        current += ch;
        continue;
      }
      if (ch === ',' && braceDepth === 0) {
        const trimmed = current.trim();
        if (trimmed) parts.push(trimmed);
        current = '';
        continue;
      }
    }
    current += ch;
  }

  const trimmed = current.trim();
  if (trimmed) parts.push(trimmed);
  return parts;
}

/**
 * Formats an imported regex token for the comma-separated customInclude/customExclude fields:
 * unescapes pure literal tokens (`\+30%` -> `+30%`) and wraps genuine regex patterns or tokens
 * containing commas in `/.../` so re-importing never double-escapes literals or splits quantifiers.
 */
export function formatImportedCustomToken(rawToken: string): string {
  const token = rawToken.trim();
  if (!token) return '';

  let isPureLiteral = true;
  let unescaped = '';
  for (let i = 0; i < token.length; i += 1) {
    const ch = token[i];
    if (ch === '\\') {
      if (i + 1 < token.length && REGEX_META_CHAR_RE.test(token[i + 1])) {
        unescaped += token[i + 1];
        i += 1;
        continue;
      }
      isPureLiteral = false;
      break;
    }
    if (REGEX_META_CHAR_RE.test(ch)) {
      isPureLiteral = false;
      break;
    }
    unescaped += ch;
  }

  if (
    isPureLiteral &&
    !unescaped.includes(',') &&
    !unescaped.startsWith('!') &&
    !(unescaped.length >= 3 && unescaped.startsWith('/') && unescaped.endsWith('/'))
  ) {
    return unescaped;
  }
  return `/${token}/`;
}

function sanitizeCustomRegexToken(raw: string, allowRawRegex = false): string {
  // Strip quotes, control chars, and leading '!' (PoE 2's block-level negation prefix).
  const cleaned = raw.replace(/["\r\n\t]/g, '').trim().replace(/^!+/, '').trim();
  if (!cleaned) return '';
  // Programmatic callers (e.g. buildGuideRegex) pass pre-escaped regex patterns directly.
  if (allowRawRegex) {
    const hasBadPipe = cleaned.startsWith('|') || cleaned.endsWith('|') || cleaned.includes('||');
    if (!hasBadPipe) {
      try {
        new RegExp(cleaned, 'i');
        return cleaned;
      } catch {
        // Fall through to literal escaping.
      }
    }
  }
  // Treat plain keywords as literal text by default (so "+100", "+30%", "(...)" match in-game).
  // Allow raw regex syntax only when explicitly wrapped in /pattern/.
  if (cleaned.length >= 3 && cleaned.startsWith('/') && cleaned.endsWith('/')) {
    const inner = cleaned.slice(1, -1).trim().replace(/^!+/, '').trim();
    if (!inner) return '';
    const hasBadPipe = inner.startsWith('|') || inner.endsWith('|') || inner.includes('||');
    if (!hasBadPipe) {
      try {
        new RegExp(inner, 'i');
        return inner;
      } catch {
        // Fall through to literal escaping of inner text.
      }
    }
    const escapedInner = escapeRegexLiteral(inner);
    try {
      new RegExp(escapedInner, 'i');
      return escapedInner;
    } catch {
      return '';
    }
  }
  const escaped = escapeRegexLiteral(cleaned);
  try {
    new RegExp(escaped, 'i');
    return escaped;
  } catch {
    return '';
  }
}

function fitTokenBlock(
  prefix: '!' | '',
  tokens: readonly string[],
  maxLen: number,
): { block: string | null; dropped: string[] } {
  const overhead = 2 + prefix.length;
  if (tokens.length === 0) return { block: null, dropped: [] };
  if (maxLen <= overhead) return { block: null, dropped: tokens.filter(Boolean) };
  const chosen: string[] = [];
  const dropped: string[] = [];
  let innerLen = 0;
  for (const tok of tokens) {
    if (!tok) continue;
    const addLen = chosen.length === 0 ? tok.length : 1 + tok.length;
    if (overhead + innerLen + addLen > maxLen) {
      dropped.push(tok);
      continue;
    }
    chosen.push(tok);
    innerLen += addLen;
  }
  if (chosen.length === 0) return { block: null, dropped };
  return { block: `"${prefix}${chosen.join('|')}"`, dropped };
}

export function buildPoe2Regex(input: RegexBuildInput): RegexBuildResult {
  const active = REGEX_OPTIONS.filter(
    (opt) => opt.mode === input.mode && input.selectedIds.includes(opt.id),
  );

  const compressedMap = input.compact
    ? compressOptionTokens(input.mode, active, input.clientLang)
    : null;

  let savedChars = 0;
  const getToken = (opt: (typeof active)[number]) => {
    const base = input.clientLang === 'ko' ? (opt.tokenKo ?? opt.token) : opt.token;
    if (!compressedMap) return base;
    const compactTok = compressedMap.get(opt.id) ?? base;
    if (compactTok.length < base.length) {
      savedChars += base.length - compactTok.length;
    }
    return compactTok;
  };

  const excludeSet = new Set<string>();
  for (const o of active) {
    if (o.kind === 'exclude') excludeSet.add(getToken(o));
  }
  if (input.customExclude.trim()) {
    for (const part of splitCustomKeywords(input.customExclude)) {
      const safe = sanitizeCustomRegexToken(part, input.rawCustomRegex);
      if (safe) excludeSet.add(safe);
    }
  }
  const excludes = [...excludeSet];

  const includeSet = new Set<string>();
  for (const o of active) {
    if (o.kind === 'include') includeSet.add(getToken(o));
  }
  if (input.customInclude.trim()) {
    for (const part of splitCustomKeywords(input.customInclude)) {
      const safe = sanitizeCustomRegexToken(part, input.rawCustomRegex);
      if (safe) includeSet.add(safe);
    }
  }
  const includes = [...includeSet];

  if (input.mode === 'relic' || input.mode === 'stash') {
    const excludeChunks = splitTokenBlocks('!', excludes);
    const includeChunks = splitTokenBlocks('', includes);
    const splitProposal = [...excludeChunks.blocks, ...includeChunks.blocks];
    const regex = [
      excludes.length > 0 ? `"!${excludes.join('|')}"` : '',
      includes.length > 0 ? `"${includes.join('|')}"` : '',
    ].filter(Boolean).join(' ');
    return {
      regex,
      charCount: regex.length,
      maxChars: POE2_REGEX_MAX_CHARS,
      overLimit: regex.length > POE2_REGEX_MAX_CHARS,
      blockCount: splitProposal.length,
      splitProposal,
      omittedTokens: [...excludeChunks.omitted, ...includeChunks.omitted],
      savedChars,
    };
  }

  const thresholdBlocks: string[] = [];
  if (input.mode === 'waystone') {
    const packPat = buildThresholdRegex(input.minPackSize);
    if (packPat) {
      const prefix = input.clientLang === 'ko' ? '무리 규모.*' : 'k siz.*';
      thresholdBlocks.push(`"${prefix}${packPat}%"`);
    }
    const rarityPat = buildThresholdRegex(input.minRarity);
    if (rarityPat) {
      const prefix = input.clientLang === 'ko' ? '희귀도.*' : 'rar.*';
      thresholdBlocks.push(`"${prefix}${rarityPat}%"`);
    }
    const dropPat = buildThresholdRegex(input.minWaystoneDrop);
    if (dropPat) {
      const prefix = input.clientLang === 'ko' ? '경로석.*' : 'ne d.*';
      thresholdBlocks.push(`"${prefix}${dropPat}%"`);
    }
  }

  // Build exact lossless split proposal when full combined expression exceeds 250 chars
  const rawFull = [
    excludes.length > 0 ? `"!${excludes.join('|')}"` : '',
    includes.length > 0 ? `"${includes.join('|')}"` : '',
    ...thresholdBlocks,
  ].filter(Boolean).join(' ');

  if (rawFull.length <= POE2_REGEX_MAX_CHARS) {
    return {
      regex: rawFull,
      charCount: rawFull.length,
      maxChars: POE2_REGEX_MAX_CHARS,
      overLimit: false,
      blockCount: (excludes.length > 0 ? 1 : 0) + (includes.length > 0 ? 1 : 0) + thresholdBlocks.length,
      splitProposal: rawFull ? [rawFull] : [],
      omittedTokens: [],
      savedChars,
    };
  }

  const blocks: string[] = [];
  const droppedTokens: string[] = [];
  let usedLen = 0;
  const remainingBudget = () => POE2_REGEX_MAX_CHARS - usedLen - (blocks.length > 0 ? 1 : 0);

  if (excludes.length > 0) {
    const reserveForOthers = (includes.length > 0 ? 18 : 0) + thresholdBlocks.length * 24;
    const rawExcludeLen = 3 + excludes.join('|').length;
    const budget =
      rawExcludeLen <= remainingBudget()
        ? remainingBudget()
        : Math.max(Math.min(remainingBudget(), 140), remainingBudget() - reserveForOthers);
    const fit = fitTokenBlock('!', excludes, budget);
    if (fit.block) {
      usedLen += (blocks.length > 0 ? 1 : 0) + fit.block.length;
      blocks.push(fit.block);
    }
    droppedTokens.push(...fit.dropped);
  }

  if (includes.length > 0) {
    const reserveForThresholds = thresholdBlocks.length * 24;
    const rawIncludeLen = 2 + includes.join('|').length;
    const budget =
      rawIncludeLen <= remainingBudget()
        ? remainingBudget()
        : Math.max(Math.min(remainingBudget(), 80), remainingBudget() - reserveForThresholds);
    const fit = fitTokenBlock('', includes, budget);
    if (fit.block) {
      usedLen += (blocks.length > 0 ? 1 : 0) + fit.block.length;
      blocks.push(fit.block);
    }
    droppedTokens.push(...fit.dropped);
  }

  for (const tb of thresholdBlocks) {
    if (tb.length <= remainingBudget()) {
      usedLen += (blocks.length > 0 ? 1 : 0) + tb.length;
      blocks.push(tb);
    } else {
      droppedTokens.push(tb);
    }
  }

  const excludeChunks = splitTokenBlocks('!', excludes);
  const includeChunks = splitTokenBlocks('', includes);
  const splitProposal = [...excludeChunks.blocks, ...includeChunks.blocks, ...thresholdBlocks];
  const regex = blocks.join(' ');
  const fullUnclippedLen = [
    excludes.length > 0 ? `"!${excludes.join('|')}"` : '',
    includes.length > 0 ? `"${includes.join('|')}"` : '',
    ...thresholdBlocks,
  ].filter(Boolean).join(' ').length;
  const omittedTokens = [...new Set([...excludeChunks.omitted, ...includeChunks.omitted, ...droppedTokens])];
  return {
    regex,
    charCount: regex.length,
    maxChars: POE2_REGEX_MAX_CHARS,
    overLimit: regex.length > POE2_REGEX_MAX_CHARS,
    truncated: droppedTokens.length > 0 || (fullUnclippedLen > POE2_REGEX_MAX_CHARS && regex.length < fullUnclippedLen),
    blockCount: blocks.length,
    splitProposal,
    omittedTokens,
    savedChars,
  };
}
