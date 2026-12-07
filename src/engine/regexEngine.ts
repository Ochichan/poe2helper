import { REGEX_OPTIONS } from '../data/regexData';

export const POE2_REGEX_MAX_CHARS = 250;

export interface RegexBuildInput {
  mode: 'waystone' | 'vendor' | 'tablet';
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
};

function buildThresholdRegex(value: number): string {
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

export function buildPoe2Regex(input: RegexBuildInput): RegexBuildResult {
  const active = REGEX_OPTIONS.filter(
    (opt) => opt.mode === input.mode && input.selectedIds.includes(opt.id),
  );

  const getToken = (id: string, fallback: string) =>
    input.clientLang === 'ko' ? (KO_TOKENS[id] ?? fallback) : fallback;

  const excludes = active
    .filter((o) => o.kind === 'exclude')
    .map((o) => getToken(o.id, o.token));
  if (input.customExclude.trim()) {
    excludes.push(
      ...input.customExclude
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }

  const includes = active
    .filter((o) => o.kind === 'include')
    .map((o) => getToken(o.id, o.token));
  if (input.customInclude.trim()) {
    includes.push(
      ...input.customInclude
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }

  const blocks: string[] = [];

  if (excludes.length > 0) {
    blocks.push(`"!${excludes.join('|')}"`);
  }

  if (includes.length > 0) {
    blocks.push(`"${includes.join('|')}"`);
  }

  if (input.mode === 'waystone') {
    if (input.minPackSize > 0) {
      const prefix = input.clientLang === 'ko' ? '무리 규모.*' : 'k siz.*';
      blocks.push(`"${prefix}${buildThresholdRegex(input.minPackSize)}%"`);
    }
    if (input.minRarity > 0) {
      const prefix = input.clientLang === 'ko' ? '희귀도.*' : 'rar.*';
      blocks.push(`"${prefix}${buildThresholdRegex(input.minRarity)}%"`);
    }
    if (input.minWaystoneDrop > 0) {
      const prefix = input.clientLang === 'ko' ? '경로석.*' : 'ne d.*';
      blocks.push(`"${prefix}${buildThresholdRegex(input.minWaystoneDrop)}%"`);
    }
  }

  const regex = blocks.join(' ');
  return {
    regex,
    charCount: regex.length,
    maxChars: POE2_REGEX_MAX_CHARS,
    overLimit: regex.length > POE2_REGEX_MAX_CHARS,
    blockCount: blocks.length,
  };
}
