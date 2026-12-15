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
    if (h >= 9) return `[9][${t}-9].`;
    return `(${h}[${t}-9].|[${h + 1}-9]..)`;
  }
  const tens = Math.floor(clamped / 10);
  const ones = clamped % 10;
  if (tens === 0) return `([${ones}-9]|\\d{2,})`;
  if (tens >= 9) return `(9[${ones}-9]|\\d{3})`;
  if (ones === 0) return `([${tens}-9].|\\d{3})`;
  return `(${tens}[${ones}-9]|[${tens + 1}-9].|\\d{3})`;
}

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeCustomRegexToken(raw: string): string {
  // Strip quotes, control chars, and leading '!' (PoE 2's block-level negation prefix).
  const cleaned = raw.replace(/["\r\n\t]/g, '').trim().replace(/^!+/, '').trim();
  if (!cleaned) return '';
  const hasBadPipe = cleaned.startsWith('|') || cleaned.endsWith('|') || cleaned.includes('||');
  if (!hasBadPipe) {
    try {
      new RegExp(cleaned, 'i');
      return cleaned;
    } catch {
      // Fall through to literal escaping.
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

function fitTokenBlock(prefix: '!' | '', tokens: readonly string[], maxLen: number): string | null {
  const overhead = 2 + prefix.length;
  if (maxLen <= overhead || tokens.length === 0) return null;
  const chosen: string[] = [];
  let innerLen = 0;
  for (const tok of tokens) {
    if (!tok) continue;
    const addLen = chosen.length === 0 ? tok.length : 1 + tok.length;
    if (overhead + innerLen + addLen > maxLen) continue;
    chosen.push(tok);
    innerLen += addLen;
  }
  if (chosen.length === 0) return null;
  return `"${prefix}${chosen.join('|')}"`;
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
    for (const part of input.customExclude.split(',')) {
      const safe = sanitizeCustomRegexToken(part);
      if (safe) excludeSet.add(safe);
    }
  }
  const excludes = [...excludeSet];

  const includeSet = new Set<string>();
  for (const o of active) {
    if (o.kind === 'include') includeSet.add(getToken(o));
  }
  if (input.customInclude.trim()) {
    for (const part of input.customInclude.split(',')) {
      const safe = sanitizeCustomRegexToken(part);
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
  let usedLen = 0;
  const remainingBudget = () => POE2_REGEX_MAX_CHARS - usedLen - (blocks.length > 0 ? 1 : 0);

  if (excludes.length > 0) {
    const reserveForOthers = (includes.length > 0 ? 18 : 0) + thresholdBlocks.length * 24;
    const rawExcludeLen = 3 + excludes.join('|').length;
    const budget =
      rawExcludeLen <= remainingBudget()
        ? remainingBudget()
        : Math.max(Math.min(remainingBudget(), 140), remainingBudget() - reserveForOthers);
    const block = fitTokenBlock('!', excludes, budget);
    if (block) {
      usedLen += (blocks.length > 0 ? 1 : 0) + block.length;
      blocks.push(block);
    }
  }

  if (includes.length > 0) {
    const reserveForThresholds = thresholdBlocks.length * 24;
    const rawIncludeLen = 2 + includes.join('|').length;
    const budget =
      rawIncludeLen <= remainingBudget()
        ? remainingBudget()
        : Math.max(Math.min(remainingBudget(), 80), remainingBudget() - reserveForThresholds);
    const block = fitTokenBlock('', includes, budget);
    if (block) {
      usedLen += (blocks.length > 0 ? 1 : 0) + block.length;
      blocks.push(block);
    }
  }

  for (const tb of thresholdBlocks) {
    if (tb.length <= remainingBudget()) {
      usedLen += (blocks.length > 0 ? 1 : 0) + tb.length;
      blocks.push(tb);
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
  return {
    regex,
    charCount: regex.length,
    maxChars: POE2_REGEX_MAX_CHARS,
    overLimit: regex.length > POE2_REGEX_MAX_CHARS,
    truncated: fullUnclippedLen > POE2_REGEX_MAX_CHARS && regex.length < fullUnclippedLen,
    blockCount: blocks.length,
    splitProposal,
    omittedTokens: [...excludeChunks.omitted, ...includeChunks.omitted],
    savedChars,
  };
}
