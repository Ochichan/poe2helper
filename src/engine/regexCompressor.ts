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

const REGEX_META_RE = /[.*+?^${}()|[\]\\]/;

const TOOLTIP_BOILERPLATE_EN: readonly string[] = [
  'item', 'items', 'level', 'relic', 'relics', 'increased', 'reduced', 'more', 'less',
  'cannot', 'has', 'have', 'monsters', 'monster', 'rare', 'magic', 'normal', 'unique',
  'rarity', 'area', 'map', 'maps', 'players', 'damage', 'chance', 'found', 'quantity',
  'honour', 'spirit', 'speed', 'resistance', 'resistances', 'skills', 'skill',
  'waystone', 'waystones', 'rooms', 'room', 'chaos', 'projectile', 'projectiles',
  'minion', 'minions', 'elemental', 'attack', 'attacks', 'fire', 'cold', 'lightning',
  'physical', 'cast', 'melee', 'spell', 'spells', 'life', 'mana', 'armour', 'evasion',
  'shield', 'energy', 'maximum', 'extra', 'additional', 'drop', 'dropped', 'deal', 'deals',
  'take', 'move', 'movement', 'flask', 'charges', 'pack', 'size', 'gold', 'boss', 'bosses',
  'attributes', 'curse', 'prices', 'choice', 'start', 'complete', 'avoid', 'double',
  'destroyed', 'zero', 'sockets', 'quality', 'key', 'keys',
  'a', 'to', 'of', 'in', 'the', 'and', 'all', 'for', 'on', 'with', 'are', 'is', 'an', 'at', 'as',
];

const TOOLTIP_BOILERPLATE_KO: readonly string[] = [
  '아이템', '지도', '은혜', '불가', '몬스터', '증가', '감소', '감폭', '증폭',
  '회복', '회복량', '확률', '유물', '희귀', '마법', '일반', '고유', '지역', '플레이어',
  '피해', '레벨', '효과', '획득', '속성', '저항', '속도', '스킬', '수량', '추가',
  '명예', '최대', '모든', '정신력', '없음',
  '경로석', '수', '수 없음', '방', '카오스', '투사체', '소환수', '원소', '공격',
  '화염', '냉기', '번개', '물리', '시전', '근접', '주문', '생명력', '마나', '방어도',
  '회피', '에너지', '보호막', '발견', '지대', '보스', '플라스크', '충전', '무리', '규모',
  '골드', '능력치', '받는', '주는', '및', '이동', '상인', '가격', '시간', '고난',
  '신성한', '물', '시련', '시작', '완료', '처치', '거리', '선택지', '열쇠', '할', '때',
  '드러남', '파괴됨', '적용되면', '획득해야',
];

const TOOLTIP_BOILERPLATE_EN_SET = new Set(TOOLTIP_BOILERPLATE_EN);
const TOOLTIP_BOILERPLATE_KO_SET = new Set(TOOLTIP_BOILERPLATE_KO);
const NEGATION_RE_EN = /\b(?:cannot|less|reduced|zero)\b/i;
const NEGATION_RE_KO = /불가|없음|감폭|감소/;

function isBoilerplateWord(word: string, lang: 'ko' | 'en'): boolean {
  if (!word) return true;
  if (lang === 'en') {
    if (TOOLTIP_BOILERPLATE_EN_SET.has(word)) return true;
    return word.length >= 2 && TOOLTIP_BOILERPLATE_EN.some((bp) => bp.length >= 4 && bp.startsWith(word));
  }
  if (TOOLTIP_BOILERPLATE_KO_SET.has(word)) return true;
  const stem = word.replace(/(?:의|에|이|가|을|를|은|는|도|와|과|로|으로)$/, '');
  if (stem && TOOLTIP_BOILERPLATE_KO_SET.has(stem)) return true;
  return (
    (word.length >= 2 && TOOLTIP_BOILERPLATE_KO.some((bp) => bp.length >= 2 && bp.startsWith(word))) ||
    (stem.length >= 2 && TOOLTIP_BOILERPLATE_KO.some((bp) => bp.length >= 2 && bp.startsWith(stem)))
  );
}

function isOnlyBoilerplate(sub: string, lang: 'ko' | 'en'): boolean {
  const trimmed = sub.trim();
  if (!trimmed) return true;
  if (lang === 'ko' && TOOLTIP_BOILERPLATE_KO_SET.has(trimmed)) return true;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  return words.every((word) => isBoilerplateWord(word, lang));
}

function isWordSafeCandidate(target: string, start: number, len: number, lang: 'ko' | 'en'): boolean {
  const sub = target.slice(start, start + len);
  const end = start + len;
  // Skip leading/trailing spaces, digits, punctuation, or pure numbers.
  if (/^\s|\s$|\d|[%+\-:.,'"\\/]/.test(sub)) return false;
  // Candidate must start on a word boundary inside the curated fallback token.
  if (start > 0 && target[start - 1] !== ' ') return false;
  // Avoid cutting right after a space with a 1-char trailing stub (e.g. "to l", "스킬 레").
  if (/\s\S$/.test(sub)) return false;
  const targetWordCount = target.split(/\s+/).filter(Boolean).length;
  const subWordCount = sub.split(/\s+/).filter(Boolean).length;
  if (lang === 'ko') {
    if (end < target.length && target[end] !== ' ') return false;
    if (!/[가-힣]{3,}/.test(sub.replace(/\s+/g, ''))) return false;
  } else {
    // Disallow cutting mid-word across spaces: multi-word EN substrings must end on a word boundary.
    if (subWordCount >= 2 && end < target.length && target[end] !== ' ') return false;
    if (/\s[a-z]{1,3}$/.test(sub) && end < target.length && target[end] !== ' ') return false;
    // Never strip a multi-word EN curated token down to a single word (e.g. "waystone drop" -> "drop", "to spirit" -> "spirit").
    if (targetWordCount >= 2 && subWordCount < 2) return false;
    if (!/[a-z]{3,}/.test(sub.replace(/\s+/g, ''))) return false;
  }
  return true;
}

/**
 * Finds the shortest safe literal substring within `option`'s curated fallback token
 * (`tokenKo`/`token`) that collides with ZERO unselected/opposite-kind options and
 * ZERO common PoE 2 tooltip/header boilerplate words.
 * Never mines sample-specific words from `sampleKo`/`sampleEn`.
 */
export function computeMinimalDistinguishingToken(
  option: RegexOption,
  unselectedCorpus: readonly RegexOption[],
  lang: 'ko' | 'en',
): string {
  const fallback = defaultTokenOf(option, lang);
  // Preserve any curated regex token containing regex metacharacters intact.
  if (REGEX_META_RE.test(fallback)) return fallback;

  const target = fallback.toLowerCase();
  const boilerplate = lang === 'ko' ? TOOLTIP_BOILERPLATE_KO : TOOLTIP_BOILERPLATE_EN;
  const negatives: string[] = [...boilerplate];
  for (const other of unselectedCorpus) {
    negatives.push(sampleTextOf(other, lang).toLowerCase());
    negatives.push(defaultTokenOf(other, lang).toLowerCase());
  }

  const minLen = lang === 'ko' ? 3 : 4;
  const maxLen = Math.min(fallback.length - 1, 14);
  if (maxLen < minLen) return fallback;

  const requiresNegation = lang === 'ko' ? NEGATION_RE_KO.test(target) : NEGATION_RE_EN.test(target);

  for (let len = minLen; len <= maxLen; len += 1) {
    for (let start = 0; start <= target.length - len; start += 1) {
      if (!isWordSafeCandidate(target, start, len, lang)) continue;
      const sub = target.slice(start, start + len);
      if (requiresNegation && !(lang === 'ko' ? NEGATION_RE_KO.test(sub) : NEGATION_RE_EN.test(sub))) {
        continue;
      }
      if (isOnlyBoilerplate(sub, lang)) continue;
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
    const oppositeKindSelected = selectedOptions.filter((o) => o.kind !== option.kind);
    result.set(
      option.id,
      computeMinimalDistinguishingToken(option, [...unselected, ...oppositeKindSelected], lang),
    );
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
        return tok === part.toLowerCase() || splitTopLevelPipes(tok).includes(part.toLowerCase());
      });

      if (exactMatch) {
        matchedOptionIds.add(exactMatch.id);
        continue;
      }

      const isGenericBoilerplatePart = !REGEX_META_RE.test(part) && isOnlyBoilerplate(part.toLowerCase(), detectedLang);
      const sampleMatches =
        partRe && !isGenericBoilerplatePart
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
