import { REGEX_OPTIONS } from '../data/regexData';

export const POE2_REGEX_MAX_CHARS = 250;

export interface RegexBuildInput {
  mode: 'waystone' | 'vendor' | 'tablet' | 'relic';
  clientLang: 'ko' | 'en';
  selectedIds: string[];
  minPackSize: number;
  minRarity: number;
  minWaystoneDrop: number;
  customInclude: string;
  customExclude: string;
}

export interface RegexBuildResult {
  regex: string;
  charCount: number;
  maxChars: number;
  overLimit: boolean;
  blockCount: number;
  splitProposal: string[];
  omittedTokens: string[];
}

const KO_TOKENS: Record<string, string> = {
  'ws-pen': '관통',
  'ws-maxres': '최대.*저항',
  'ws-recov': '회복 속도 감',
  'ws-temp': '시간의 사슬',
  'ws-ew': '원소 약화',
  'ws-burn': '불타는 지대',
  'ws-crit': '치명타',
  'ws-proj': '추가 투사체',
  'ws-bleed': '출혈|중독',
  'ws-ailment': '상태이상 한계',
  'ws-inc-rare': '희귀 몬스터',
  'ws-inc-magic': '마법 몬스터',
  'ws-inc-deli': '환영',
  'ws-inc-boss': '지도 보스|방사능',
  'vd-ms': '이동 속도',
  'vd-sock': '홈:',
  'vd-qual': '고급',
  'vd-skills': '스킬 레벨',
  'vd-life': '최대 생명|에너지 보',
  'vd-res': '저항',
  'vd-spirit': '정신력',
  'vd-bow': '활|석궁|창',
  'vd-no-quiver': '화살통',
  'tb-quant': '수량',
  'tb-rarity': '희귀도',
  'tb-rare': '희귀 몬스터',
  'tb-pack': '무리 규모',
  'tb-breach': '균열',
  'tb-boss': '방사능|지도 보스',
  'tb-gold': '골드',
  'rl-spirit': '정신력',
  'rl-level': '유물 레벨',
  'rl-chaos': '카오스 저항',
  'rl-life': '최대 생명력',
  'rl-no-curse': '저주 효과',
};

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
  if (tens === 0) return `[${ones}-9]|\\d{2,}`;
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

  const getToken = (id: string, fallback: string) =>
    input.clientLang === 'ko' ? (KO_TOKENS[id] ?? fallback) : fallback;

  const excludeSet = new Set<string>();
  for (const o of active) {
    if (o.kind === 'exclude') excludeSet.add(getToken(o.id, o.token));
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
    if (o.kind === 'include') includeSet.add(getToken(o.id, o.token));
  }
  if (input.customInclude.trim()) {
    for (const part of input.customInclude.split(',')) {
      const safe = sanitizeCustomRegexToken(part);
      if (safe) includeSet.add(safe);
    }
  }
  const includes = [...includeSet];

  if (input.mode === 'relic') {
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

  const blocks: string[] = [];
  let usedLen = 0;
  const remainingBudget = () => POE2_REGEX_MAX_CHARS - usedLen - (blocks.length > 0 ? 1 : 0);

  if (excludes.length > 0) {
    // Leave room for at least a minimal include/threshold block when multiple groups exist,
    // while giving excludes priority up to the full 250-char budget when alone.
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

  const regex = blocks.join(' ');
  return {
    regex,
    charCount: regex.length,
    maxChars: POE2_REGEX_MAX_CHARS,
    overLimit: regex.length > POE2_REGEX_MAX_CHARS,
    blockCount: blocks.length,
    splitProposal: regex ? [regex] : [],
    omittedTokens: [],
  };
}
