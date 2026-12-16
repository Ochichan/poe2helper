import { REGEX_OPTIONS, type RegexMode, type RegexOption } from '../data/regexData';

function escapeLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sampleTextOf(option: RegexOption, lang: 'ko' | 'en'): string {
  return lang === 'ko'
    ? (option.sampleKo ?? option.officialKo ?? option.labelKo)
    : (option.sampleEn ?? option.officialEn ?? option.labelEn);
}

function defaultTokenOf(option: RegexOption, lang: 'ko' | 'en'): string {
  return lang === 'ko' ? (option.tokenKo ?? option.token) : option.token;
}

/**
 * Finds the shortest literal substring of `option`'s sample text that matches `option`
 * and collides with ZERO unselected options in the same mode (poe2.re-style compression).
 * Falls back to the option's curated token when shorter or when regex alternation is required.
 */
export function computeMinimalDistinguishingToken(
  option: RegexOption,
  unselectedCorpus: readonly RegexOption[],
  lang: 'ko' | 'en',
): string {
  const fallback = defaultTokenOf(option, lang);
  // Multi-branch regexes (e.g. `bow|sbo|spear`, `출혈|중독`) represent multiple variants; keep intact.
  if (/[|[\]()]/.test(fallback)) return fallback;

  const target = sampleTextOf(option, lang).toLowerCase();
  const negatives = unselectedCorpus.map((other) => sampleTextOf(other, lang).toLowerCase());
  const minLen = lang === 'ko' ? 2 : 3;
  const maxLen = Math.min(fallback.length - 1, 14);
  if (maxLen < minLen) return fallback;

  for (let len = minLen; len <= maxLen; len += 1) {
    for (let start = 0; start <= target.length - len; start += 1) {
      const sub = target.slice(start, start + len);
      // Skip leading/trailing spaces, digits, punctuation, or pure numbers.
      if (/^\s|\s$|\d|[%+\-:.,'"\\/]/.test(sub)) continue;
      if (lang === 'en' && !/[a-z]{2,}/.test(sub)) continue;
      if (lang === 'ko' && !/[가-힣]{2,}/.test(sub)) continue;
      const escaped = escapeLiteral(sub);
      if (escaped.length >= fallback.length) continue;
      const collides = negatives.some((neg) => neg.includes(sub));
      if (!collides) {
        return escaped;
      }
    }
  }
  return fallback;
}

export function compressOptionTokens(
  mode: RegexMode,
  selectedOptions: readonly RegexOption[],
  lang: 'ko' | 'en',
): Map<string, string> {
  const selectedIds = new Set(selectedOptions.map((o) => o.id));
  const unselected = REGEX_OPTIONS.filter((o) => o.mode === mode && !selectedIds.has(o.id));
  const result = new Map<string, string>();
  for (const option of selectedOptions) {
    result.set(option.id, computeMinimalDistinguishingToken(option, unselected, lang));
  }
  return result;
}

export interface ImportedRegexResult {
  detectedLang: 'ko' | 'en';
  matchedOptionIds: string[];
  unmatchedIncludes: string[];
  unmatchedExcludes: string[];
  minPackSize: number;
  minRarity: number;
  minWaystoneDrop: number;
}

/** Splits a regex alternation on `|` ONLY at parenthesis/bracket depth 0 (ignoring escaped chars). */
export function splitTopLevelPipes(expr: string): string[] {
  const parts: string[] = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let current = '';
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    if (ch === '\\' && i + 1 < expr.length) {
      current += ch + expr[i + 1];
      i += 1;
      continue;
    }
    if (bracketDepth === 0) {
      if (ch === '[') {
        bracketDepth += 1;
      } else if (ch === '(') {
        parenDepth += 1;
      } else if (ch === ')' && parenDepth > 0) {
        parenDepth -= 1;
      } else if (ch === '|' && parenDepth === 0) {
        const trimmed = current.trim();
        if (trimmed) parts.push(trimmed);
        current = '';
        continue;
      }
    } else if (ch === ']') {
      bracketDepth -= 1;
    }
    current += ch;
  }
  const trimmed = current.trim();
  if (trimmed) parts.push(trimmed);
  return parts;
}

function splitExternalBlocks(raw: string): Array<{ negated: boolean; body: string }> {
  const blocks: Array<{ negated: boolean; body: string }> = [];
  const regex = /(!?)"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const leadingBang = match[1] === '!';
    const inner = (match[2] ?? match[3] ?? '').trim();
    if (!inner) continue;
    const negated = leadingBang || inner.startsWith('!');
    const body = inner.replace(/^!+/, '').trim();
    if (!body) continue;
    blocks.push({ negated, body });
  }
  return blocks;
}

function parseThresholdFromBlock(body: string): { kind: 'pack' | 'rarity' | 'drop'; value: number } | null {
  const lower = body.toLowerCase();
  let kind: 'pack' | 'rarity' | 'drop' | null = null;
  if (/k siz|pack|무리 규모/.test(lower)) {
    kind = 'pack';
  } else if (/rar\.\*|rarity|희귀도\.\*|희귀도/.test(lower)) {
    kind = 'rarity';
  } else if (/ne d\.\*|waystone|경로석\.\*|경로석/.test(lower)) {
    kind = 'drop';
  }
  if (!kind) return null;

  // 3-digit thresholds first so `(\d)\[(\d)-9\]` does not truncate `12[5-9]` or `1[5-9].`
  const hto = body.match(/(\d)(\d)\[(\d)-9\]/);
  if (hto) return { kind, value: Number(hto[1]) * 100 + Number(hto[2]) * 10 + Number(hto[3]) };

  const htBracket = body.match(/\[(\d)\]\[(\d)-9\]\./);
  if (htBracket) return { kind, value: Number(htBracket[1]) * 100 + Number(htBracket[2]) * 10 };

  const ht = body.match(/(\d)\[(\d)-9\]\./);
  if (ht) return { kind, value: Number(ht[1]) * 100 + Number(ht[2]) * 10 };

  const cleanHundreds = body.match(/\[(\d)-9\]\.\./);
  if (cleanHundreds) return { kind, value: Number(cleanHundreds[1]) * 100 };

  const nineHundred = body.match(/\(?9\.\.(?:\||\)|%|$)/);
  if (nineHundred) return { kind, value: 900 };

  // 2-digit thresholds: e.g. `2[5-9]` or `9[0-9]` or `[8-9].`
  const tens = body.match(/(\d)\[(\d)-9\]/);
  if (tens) return { kind, value: Number(tens[1]) * 10 + Number(tens[2]) };

  const cleanTens = body.match(/\[(\d)-9\]\./);
  if (cleanTens) return { kind, value: Number(cleanTens[1]) * 10 };

  // 1-digit thresholds: e.g. `([5-9]|\d{2,})`
  const singleDigit = body.match(/\[([1-9])-9\]\|\\d\{2,\}/);
  if (singleDigit) return { kind, value: Number(singleDigit[1]) };

  return null;
}

/**
 * Reverse-parses an external PoE2 regex string (e.g. from poe2.re or another player)
 * into catalog option IDs + thresholds + preserved custom terms so users can translate
 * EN ↔ KO losslessly.
 */
export function importExternalRegex(raw: string, mode: RegexMode): ImportedRegexResult {
  const detectedLang: 'ko' | 'en' = /[가-힣]/.test(raw) ? 'ko' : 'en';
  const modeOptions = REGEX_OPTIONS.filter((o) => o.mode === mode);
  const matchedOptionIds = new Set<string>();
  const unmatchedIncludes: string[] = [];
  const unmatchedExcludes: string[] = [];
  let minPackSize = 0;
  let minRarity = 0;
  let minWaystoneDrop = 0;

  for (const block of splitExternalBlocks(raw)) {
    if (!block.negated && mode === 'waystone') {
      const threshold = parseThresholdFromBlock(block.body);
      if (threshold) {
        if (threshold.kind === 'pack') minPackSize = Math.max(minPackSize, threshold.value);
        if (threshold.kind === 'rarity') minRarity = Math.max(minRarity, threshold.value);
        if (threshold.kind === 'drop') minWaystoneDrop = Math.max(minWaystoneDrop, threshold.value);
        continue;
      }
    }

    const parts = splitTopLevelPipes(block.body);
    for (const part of parts) {
      let partRe: RegExp | null = null;
      try {
        partRe = new RegExp(part, 'i');
      } catch {
        partRe = null;
      }

      const targetKind = block.negated ? 'exclude' : 'include';
      const candidates = modeOptions.filter((o) => o.kind === targetKind);
      const exactMatch = candidates.find((o) => {
        const tok = defaultTokenOf(o, detectedLang).toLowerCase();
        return tok === part.toLowerCase() || tok.split('|').includes(part.toLowerCase());
      });

      if (exactMatch) {
        matchedOptionIds.add(exactMatch.id);
        continue;
      }

      const sampleMatches = partRe
        ? candidates.filter((o) => partRe!.test(sampleTextOf(o, detectedLang)))
        : [];
      if (sampleMatches.length === 1) {
        matchedOptionIds.add(sampleMatches[0].id);
      } else if (sampleMatches.length > 1 && sampleMatches.length <= 3) {
        for (const m of sampleMatches) matchedOptionIds.add(m.id);
      } else if (block.negated) {
        unmatchedExcludes.push(part);
      } else {
        unmatchedIncludes.push(part);
      }
    }
  }

  return {
    detectedLang,
    matchedOptionIds: [...matchedOptionIds],
    unmatchedIncludes,
    unmatchedExcludes,
    minPackSize,
    minRarity,
    minWaystoneDrop,
  };
}
