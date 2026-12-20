import type {
  OfficialBuildGuide,
  OfficialBuildInventorySlot,
  OfficialBuildPassive,
  OfficialBuildSkill,
  OfficialBuildSupport,
} from '../data/buildData';
import { createAppStartupPob2State } from '../data/pob2Defaults';
import { POE2_UNIQUE_ITEMS, equipUniqueToSlot } from '../data/poe2ItemCatalog';
import { ascendancyNameForOfficialId, classForGuideAscendancy, parseOfficialBuildJson } from './buildCalcEngine';
import { guideEffectsByItem } from './guideGemIdentity';
import { resolveClassTree } from './launchTreeClassOverrides';
import { emptyGearSlot } from './pobItemText';
import { normalizeDirectRawBuildUrl, normalizePobbInRawUrl, parsePublicShareUrl } from '../services/buildUrlImport';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { GearSlotId, Pob2BuildState, SkillLinkSetup } from '../types/pob2';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';

export interface GuideUrlHints {
  isSupportedGuideUrl: boolean;
  hostLabel: string;
  normalizedUrl: string;
  weaponSet?: 1 | 2 | 3;
  variantId?: string;
  slugTitle?: string;
  plannerApiUrl?: string;
  isFilterSite?: boolean;
}

export type ClassifiedInputKind =
  | 'external_guide_url'
  | 'maxroll_planner_url'
  | 'external_filter_site'
  | 'external_community_url'
  | 'external_trade_url'
  | 'pobb_or_share_url'
  | 'official_build'
  | 'official_character_json'
  | 'pob2_code_or_xml'
  | 'loot_filter'
  | 'item_text'
  | 'guide_text'
  | 'unknown';

export interface ClassifiedInput {
  kind: ClassifiedInputKind;
  labelKo: string;
  extractedUrl?: string;
  hints?: GuideUrlHints;
  actionGuideKo?: string;
}

const LOCALE_SEG_RE = /^[a-z]{2}(?:-[a-z]{2})?$/i;

const KNOWN_SITE_HOSTS_PATTERN =
  '(?:(?:www\\.|m\\.|mobile\\.|app\\.|bbs\\.|ch\\.|vod\\.|play\\.|gall\\.|mini\\.|old\\.|clips\\.)?(?:mobalytics\\.gg|maxroll\\.gg|planners\\.maxroll\\.gg|poe\\.ninja|poe2\\.ninja|poe2db\\.tw|poe2\\.poedb\\.tw|poe2wiki\\.net|pobb\\.in|pob\\.gg|pob\\.party|pobarchives\\.com|pob\\.cool|pastebin\\.com|rentry\\.co|rentry\\.org|gist\\.github\\.com|gist\\.githubusercontent\\.com|raw\\.githubusercontent\\.com|github\\.com|poe-vault\\.com|icy-veins\\.com|poe2builds\\.cc|poe2builds\\.net|poe2build\\.com|poe2\\.app|poeplanner\\.com|pathofexile2\\.wiki\\.fextralife\\.com|poe2\\.inven\\.co\\.kr|webzine\\.inven\\.co\\.kr|inven\\.co\\.kr|ruliweb\\.com|dcinside\\.com|arca\\.live|fmkorea\\.com|youtu\\.be|youtube\\.com|chzzk\\.naver\\.com|cafe\\.naver\\.com|blog\\.naver\\.com|game\\.naver\\.com|post\\.naver\\.com|cafe\\.daum\\.net|sooplive\\.co\\.kr|sooplive\\.com|twitch\\.tv|discord\\.gg|discord\\.com|cdn\\.discordapp\\.com|media\\.discordapp\\.net|reddit\\.com|docs\\.google\\.com|notion\\.so|notion\\.site|poe2\\.re|(?:(?:kr|jp|tw|de|fr|ru|br|es|th)\\.)?pathofexile\\.com|pathofexile2\\.com|poe2\\.kakaogames\\.com|poe\\.kakaogames\\.com|poe\\.game\\.daum\\.net|poe2scout\\.com|craftofexile\\.com|filterblade\\.xyz|poe2filter\\.com|poe2\\.xyz|x\\.com|twitter\\.com|bilibili\\.com|b23\\.tv|bit\\.ly|tinyurl\\.com|t\\.co|linktr\\.ee|naver\\.me|han\\.gl|url\\.kr)|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.(?:tistory\\.com|notion\\.site))';

const KNOWN_SITE_HOST_RE = new RegExp(`^${KNOWN_SITE_HOSTS_PATTERN}(?:/|$)`, 'i');
const RELATIVE_SHARE_PATH_RE = /^\/b\/[A-Za-z0-9_-]{4,32}\/?$/;
const DEEP_LINK_SHARE_RE = /^wraeclast:\/\/open\?share=[A-Za-z0-9_-]{4,32}$/i;

const LOCALIZED_POE_FORUM_HOSTS = new Set([
  'pathofexile.com',
  'kr.pathofexile.com',
  'jp.pathofexile.com',
  'tw.pathofexile.com',
  'de.pathofexile.com',
  'fr.pathofexile.com',
  'ru.pathofexile.com',
  'br.pathofexile.com',
  'es.pathofexile.com',
  'th.pathofexile.com',
]);

function unwrapRedirectUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.replace(/^http:\/\//i, 'https://'));
    const host = parsed.hostname.toLowerCase().replace(/^(?:www|m|mobile)\./, '');
    const pathLower = parsed.pathname.toLowerCase();
    const isYoutubeRedirect = host === 'youtube.com' && pathLower === '/redirect';
    const isGoogleRedirect = (host === 'google.com' || host === 'google.co.kr') && pathLower === '/url';
    if (!isYoutubeRedirect && !isGoogleRedirect) return null;
    const q = (parsed.searchParams.get('q') ?? (isGoogleRedirect ? parsed.searchParams.get('url') : null))?.trim();
    if (!q) return null;
    if (/^https?:\/\//i.test(q)) return q;
    if (KNOWN_SITE_HOST_RE.test(q)) return `https://${q}`;
    return null;
  } catch {
    return null;
  }
}

// Keep only strict ASCII-ID hosts/paths here so UTF-8 Korean character/slug paths on poe.ninja, poe2db.tw, or mobalytics.gg aren't truncated.
const ASCII_SLUG_HOST_RE =
  /^https?:\/\/(?:www\.|app\.)?(?:pobb\.in|pob\.gg|maxroll\.gg|planners\.maxroll\.gg|pastebin\.com|rentry\.co|rentry\.org|pob\.party|pob\.cool|pobarchives\.com|poe-vault\.com|icy-veins\.com|poe2builds\.cc|poe2builds\.net|poe2build\.com|poe2\.app|poeplanner\.com|craftofexile\.com|filterblade\.xyz|poe2filter\.com|poe2\.xyz)\b/i;

const ASCII_SLUG_PATH_RE =
  /^https?:\/\/(?:(?:www\.)?(?:poe\.ninja|poe2\.ninja)\/(?:poe2\/)?pob\/|(?:www\.)?gist\.github(?:usercontent)?\.com\/|(?:www\.)?(?:(?:kr|jp|tw|de|fr|ru|br|es|th)\.)?pathofexile\.com\/forum\/view-thread\/\d+|(?:www\.)?(?:poe\.kakaogames\.com|poe\.game\.daum\.net)\/forum\/view-thread\/\d+|(?:www\.)?(?:pathofexile2\.com|poe2\.kakaogames\.com)\/community\/post\/\d+)/i;

const GIST_RAW_PATH_RE = /^https?:\/\/(?:www\.)?gist\.github(?:usercontent)?\.com\/[^/]+\/[^/]+\/raw\//i;

function trimExtractedUrl(raw: string): string {
  let url = raw.trim();
  // Strip glued Korean particles/text after ASCII-only slug hosts or ID paths (e.g. "https://pobb.in/AbCd12링크입니다"),
  // while preserving Korean filenames inside Gist /raw/ paths and Korean #hash fragments.
  if ((ASCII_SLUG_HOST_RE.test(url) || ASCII_SLUG_PATH_RE.test(url)) && !GIST_RAW_PATH_RE.test(url)) {
    const hashIdx = url.indexOf('#');
    const preHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
    const koIdx = preHash.search(/[\uAC00-\uD7A3\u3131-\u318E]/);
    if (koIdx > 0) url = preHash.slice(0, koIdx);
  }
  // Strip trailing sentence punctuation & CJK brackets while preserving balanced (...) in URLs like Spark_(Support)
  url = url.replace(/[,.!?;:'"」』】》〉〕”’。、…<>]+$/, '');
  while (url.endsWith(')')) {
    const opens = (url.match(/\(/g) ?? []).length;
    const closes = (url.match(/\)/g) ?? []).length;
    if (closes > opens) {
      url = url.slice(0, -1).replace(/[,.!?;:'"」』】》〉〕”’。、…<>]+$/, '');
    } else {
      break;
    }
  }
  return url;
}

/**
 * Extracts all candidate URLs from chat text, Discord `<url>`, Markdown `[label](url)`,
 * or full YouTube descriptions (up to 6,000 chars).
 */
export function extractAllUrlsFromText(rawInput: string, maxChars = 6000): string[] {
  const cleaned = rawInput.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  const normalizeCandidate = (candidate: string): string | null => {
    if (!candidate || candidate.length > 4096) return null;
    let u = trimExtractedUrl(candidate);
    const unwrappedRedirect = unwrapRedirectUrl(u);
    if (unwrappedRedirect) {
      u = trimExtractedUrl(unwrappedRedirect);
    }
    if (u.length < 8 || u.length > 2048) return null;
    if (/^(?:https?|wraeclast):\/\//i.test(u) && u.replace(/^(?:https?|wraeclast):\/\//i, '').length < 4) return null;
    return u;
  };

  if (!/\s/.test(cleaned)) {
    const unwrapped = cleaned.replace(/^<(.+)>$/, '$1');
    if (RELATIVE_SHARE_PATH_RE.test(unwrapped)) {
      return [unwrapped.replace(/\/+$/, '')];
    }
    if (/^(?:https?:\/\/|wraeclast:\/\/)/i.test(unwrapped)) {
      const normalized = normalizeCandidate(unwrapped);
      return normalized ? [normalized] : [];
    }
    if (KNOWN_SITE_HOST_RE.test(unwrapped)) {
      const normalized = normalizeCandidate(`https://${unwrapped}`);
      return normalized ? [normalized] : [];
    }
  }

  const slice = cleaned.slice(0, maxChars);
  const entries: Array<{ index: number; order: number; url: string; isBare?: boolean }> = [];
  const coveredSpans: Array<[number, number]> = [];
  const nonBareUrls: string[] = [];
  const insideCoveredSpan = (pos: number) => coveredSpans.some(([start, end]) => pos >= start && pos < end);

  // Markdown links [label](https://...) — strictly linear non-overlapping pattern (supports balanced parens + optional title)
  for (const m of slice.matchAll(
    /\[[^\]]{0,200}\]\((https?:\/\/[^\s()<>]+(?:\([^\s()<>]*\)[^\s()<>]*)*)(?:\s+[^)\r\n]{0,200})?\)/gi,
  )) {
    if (m[1]) {
      const start = m.index ?? 0;
      const urlOffset = m[0].indexOf(m[1]);
      if (urlOffset >= 0) {
        coveredSpans.push([start + urlOffset, start + urlOffset + m[1].length]);
      }
      const normalized = normalizeCandidate(m[1]);
      if (normalized) {
        entries.push({ index: start, order: 0, url: normalized });
        nonBareUrls.push(normalized);
      }
    }
  }

  // Explicit http(s):// or wraeclast:// URLs — strictly linear non-overlapping pattern
  for (const m of slice.matchAll(
    /(?:https?:\/\/|wraeclast:\/\/)[^\s<>()[\]"」』】》〉〕”’。、]+(?:\([^\s<>()[\]"]*\)[^\s<>()[\]"」』】》〉〕”’。、]*)*/gi,
  )) {
    if (m[0]) {
      const start = m.index ?? 0;
      coveredSpans.push([start, start + m[0].length]);
      const normalized = normalizeCandidate(m[0]);
      if (normalized) {
        entries.push({ index: start, order: 1, url: normalized });
        nonBareUrls.push(normalized);
      }
    }
  }

  // Bare known host embedded in a sentence ("이 빌드 어때요? pobb.in/AbCd1234" or "poe2db.tw/us/Spark_(Support)")
  const bareRe = new RegExp(
    `(?<![/A-Za-z0-9_.@-])(${KNOWN_SITE_HOSTS_PATTERN}\\/[^\\s<>()[\\]"」』】》〉〕”’。、]+(?:\\([^\\s<>()[\\]"]*\\)[^\\s<>()[\\]"」』】》〉〕”’。、]*)*)`,
    'gi',
  );
  for (const m of slice.matchAll(bareRe)) {
    const start = m.index ?? 0;
    if (m[1] && m[1].length <= 2048 && !insideCoveredSpan(start)) {
      const normalized = normalizeCandidate(`https://${m[1]}`);
      if (normalized) {
        coveredSpans.push([start, start + m[1].length]);
        entries.push({ index: start, order: 2, url: normalized, isBare: true });
      }
    }
  }

  // Relative Wraeclast public share paths embedded in text (e.g. "내 빌드 /b/abc12345")
  for (const m of slice.matchAll(
    /(?:^|[\s<(["'「『【])(\/b\/[A-Za-z0-9_-]{4,32})\/?(?=$|[\s>)\]"'」』】,.;!?。、])/g,
  )) {
    if (m[1]) {
      const pathStart = (m.index ?? 0) + m[0].indexOf(m[1]);
      if (!insideCoveredSpan(pathStart)) {
        entries.push({ index: pathStart, order: 3, url: m[1] });
      }
    }
  }

  entries.sort((a, b) => a.index - b.index || a.order - b.order);

  const found: string[] = [];
  for (const entry of entries) {
    if (
      entry.isBare &&
      nonBareUrls.some(
        (existing) =>
          existing === entry.url ||
          existing.startsWith(`${entry.url}?`) ||
          existing.startsWith(`${entry.url}#`) ||
          existing.startsWith(`${entry.url}/`),
      )
    ) {
      continue;
    }
    if (!found.includes(entry.url)) found.push(entry.url);
  }

  return found;
}

function classifyCommunityOrTradeUrl(rawUrl: string): ClassifiedInput | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.replace(/^http:\/\//i, 'https://'));
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^(?:www|m|mobile|old)\./, '');
  const pathLower = parsed.pathname.toLowerCase();

  if (
    host === 'bit.ly' ||
    host === 'tinyurl.com' ||
    host === 't.co' ||
    host === 'linktr.ee' ||
    host === 'naver.me' ||
    host === 'han.gl' ||
    host === 'url.kr'
  ) {
    return {
      kind: 'external_community_url',
      labelKo: '단축 URL 링크',
      extractedUrl: rawUrl,
      actionGuideKo:
        '단축 주소(bit.ly · tinyurl · t.co · linktr.ee · naver.me 등)는 보안상 자동 추적하지 않습니다. 브라우저에서 링크를 열어 실제 Mobalytics · Maxroll · pobb.in 주소를 복사해 붙여넣어 주세요.',
    };
  }

  if (host === 'youtube.com' || host === 'youtu.be') {
    return {
      kind: 'external_community_url',
      labelKo: '유튜브 영상 링크',
      extractedUrl: rawUrl,
      actionGuideKo:
        '유튜브 영상의 "더보기(설명란)" 글 전체를 복사해 여기에 붙여넣으면, 안에 들어 있는 Mobalytics · Maxroll · pobb.in 빌드 링크를 자동으로 꺼내 열어드립니다.',
    };
  }
  if (host === 'cdn.discordapp.com' || host === 'media.discordapp.net') {
    return {
      kind: 'external_community_url',
      labelKo: '디스코드 첨부 파일 링크',
      extractedUrl: rawUrl,
      actionGuideKo:
        '디스코드 첨부 파일(.build · .filter · .xml · .txt)은 직접 수집이 제한됩니다. 디스코드에서 파일을 기기에 저장한 뒤 앱 창 아무 곳에 끌어다 놓으면 바로 열립니다.',
    };
  }
  if (host === 'docs.google.com') {
    return {
      kind: 'external_community_url',
      labelKo: '구글 시트 · 문서 링크',
      extractedUrl: rawUrl,
      actionGuideKo:
        '구글 시트·문서는 로그인·권한 구조 때문에 직접 불러올 수 없습니다. 시트 안의 Mobalytics · Maxroll · pobb.in 주소를 복사하거나 본문을 Ctrl+A → Ctrl+C 후 붙여넣어 주세요.',
    };
  }
  if (
    host === 'notion.so' ||
    host === 'notion.site' ||
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.notion\.site$/.test(host)
  ) {
    return {
      kind: 'external_community_url',
      labelKo: '노션(Notion) 공략 링크',
      extractedUrl: rawUrl,
      actionGuideKo:
        '노션 공략 페이지는 동적 렌더링이라 자동 수집이 제한됩니다. 브라우저에서 본문을 Ctrl+A → Ctrl+C 후 붙여넣거나, 글 안의 pobb.in · Mobalytics · Maxroll 주소를 복사해 넣어 주세요.',
    };
  }
  if (host === 'poe2.re') {
    return {
      kind: 'external_community_url',
      labelKo: 'poe2.re 정규식 도구 링크',
      extractedUrl: rawUrl,
      actionGuideKo:
        'poe2.re에서 만든 검색어 문자열을 복사해 [정규식 · 필터] 탭의 외부 검색어 변환기에 붙여넣으면 한글 변환·압축까지 자동으로 처리됩니다. 아래 버튼으로 브라우저에서 열 수도 있습니다.',
    };
  }
  if (
    host === 'chzzk.naver.com' ||
    host === 'sooplive.co.kr' ||
    host === 'ch.sooplive.co.kr' ||
    host === 'vod.sooplive.co.kr' ||
    host === 'play.sooplive.co.kr' ||
    host === 'sooplive.com' ||
    host === 'ch.sooplive.com' ||
    host === 'vod.sooplive.com' ||
    host === 'play.sooplive.com' ||
    host === 'twitch.tv' ||
    host === 'clips.twitch.tv' ||
    host === 'discord.gg' ||
    host === 'discord.com'
  ) {
    const labelMap: Record<string, string> = {
      'chzzk.naver.com': '치지직 방송 · 영상 링크',
      'sooplive.co.kr': 'SOOP 방송 · 영상 링크',
      'ch.sooplive.co.kr': 'SOOP 방송 · 영상 링크',
      'vod.sooplive.co.kr': 'SOOP 방송 · 영상 링크',
      'play.sooplive.co.kr': 'SOOP 방송 · 영상 링크',
      'sooplive.com': 'SOOP 방송 · 영상 링크',
      'ch.sooplive.com': 'SOOP 방송 · 영상 링크',
      'vod.sooplive.com': 'SOOP 방송 · 영상 링크',
      'play.sooplive.com': 'SOOP 방송 · 영상 링크',
      'twitch.tv': '트위치 방송 · 영상 링크',
      'clips.twitch.tv': '트위치 클립 링크',
      'discord.gg': '디스코드 링크',
      'discord.com': '디스코드 링크',
    };
    return {
      kind: 'external_community_url',
      labelKo: labelMap[host] ?? '방송 · 커뮤니티 링크',
      extractedUrl: rawUrl,
      actionGuideKo:
        '방송/디스코드 안의 빌드 링크(Mobalytics · Maxroll · pobb.in · .build 파일)를 복사하거나 설명란 텍스트 전체를 붙여넣으면 자동으로 인식해 열어드립니다.',
    };
  }
  if (host === 'x.com' || host === 'twitter.com') {
    return {
      kind: 'external_community_url',
      labelKo: 'X (트위터) 게시물 링크',
      extractedUrl: rawUrl,
      actionGuideKo:
        'X(트위터) 게시물은 로그인 제한으로 직접 불러올 수 없습니다. 글 안의 Mobalytics · Maxroll · pobb.in 빌드 주소를 복사하거나 본문을 붙여넣어 주세요.',
    };
  }
  if (host === 'bilibili.com' || host === 'b23.tv') {
    return {
      kind: 'external_community_url',
      labelKo: 'Bilibili 영상 · 게시물 링크',
      extractedUrl: rawUrl,
      actionGuideKo:
        'Bilibili 영상·게시물은 직접 수집이 제한됩니다. 설명란이나 고정 댓글의 pobb.in · Maxroll · Mobalytics 빌드 링크나 코드를 복사해 붙여넣어 주세요.',
    };
  }
  if (host === 'inven.co.kr' || host === 'poe2.inven.co.kr' || host === 'webzine.inven.co.kr') {
    return {
      kind: 'external_community_url',
      labelKo: 'PoE 2 인벤 페이지',
      extractedUrl: rawUrl,
      actionGuideKo:
        '인벤 메인·뉴스·게시판 목록 링크는 바로 빌드 분석할 수 없습니다. 개별 공략 게시글 주소(/board/poe2/게시판번호/글번호)를 붙여넣거나 본문을 Ctrl+A → Ctrl+C 후 붙여넣어 주세요.',
    };
  }
  if (
    host === 'gall.dcinside.com' ||
    host === 'mini.dcinside.com' ||
    host === 'dcinside.com' ||
    host === 'arca.live' ||
    host === 'fmkorea.com' ||
    host === 'ruliweb.com' ||
    host === 'bbs.ruliweb.com' ||
    host === 'reddit.com' ||
    host === 'cafe.naver.com' ||
    host === 'blog.naver.com' ||
    host === 'game.naver.com' ||
    host === 'post.naver.com' ||
    host === 'cafe.daum.net' ||
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.tistory\.com$/.test(host)
  ) {
    const labelMap: Record<string, string> = {
      'gall.dcinside.com': '디시인사이드 게시글',
      'mini.dcinside.com': '디시인사이드 게시글',
      'dcinside.com': '디시인사이드 게시글',
      'arca.live': '아카라이브 게시글',
      'fmkorea.com': '에펨코리아 게시글',
      'ruliweb.com': '루리웹 게시글',
      'bbs.ruliweb.com': '루리웹 게시글',
      'reddit.com': 'Reddit 게시글',
      'cafe.naver.com': '네이버 카페 게시글',
      'blog.naver.com': '네이버 블로그 공략글',
      'game.naver.com': '네이버 게임 라운지 게시글',
      'post.naver.com': '네이버 포스트 공략글',
      'cafe.daum.net': '다음 카페 게시글',
    };
    return {
      kind: 'external_community_url',
      labelKo: host.endsWith('.tistory.com') ? '티스토리 블로그 공략글' : (labelMap[host] ?? '커뮤니티 게시글 링크'),
      extractedUrl: rawUrl,
      actionGuideKo:
        '커뮤니티·블로그 글은 자동 수집이 제한되어 있습니다. 글 본문에서 Ctrl+A → Ctrl+C 후 여기에 붙여넣거나, 글 안의 Mobalytics·Maxroll·pobb.in 주소를 복사해 넣어 주세요.',
    };
  }
  if (
    (LOCALIZED_POE_FORUM_HOSTS.has(host) ||
      host === 'pathofexile2.com' ||
      host === 'poe.kakaogames.com' ||
      host === 'poe2.kakaogames.com') &&
    (pathLower.includes('/account/view-profile') || pathLower.includes('/account/'))
  ) {
    return {
      kind: 'external_community_url',
      labelKo: 'PoE 공식 계정 프로필 링크',
      extractedUrl: host === 'poe2.kakaogames.com' ? rawUrl.replace(/poe2\.kakaogames\.com/i, 'poe.kakaogames.com') : rawUrl,
      actionGuideKo:
        '공식 계정 프로필 링크는 계정 보안 때문에 직접 불러올 수 없습니다. 인게임에서 내보낸 .build 파일이나 캐릭터 JSON을 여기에 끌어다 놓으면 바로 캐릭터를 불러옵니다.',
    };
  }
  if (host === 'poe.game.daum.net') {
    const migratedUrl = rawUrl.replace(/^https?:\/\/(?:www\.|m\.)?poe\.game\.daum\.net/i, 'https://poe.kakaogames.com');
    return {
      kind: 'external_trade_url',
      labelKo: '구 다음 PoE 링크 (카카오게임즈 이전)',
      extractedUrl: migratedUrl,
      actionGuideKo:
        '구 poe.game.daum.net 주소는 poe.kakaogames.com으로 이전되었습니다. 아래 버튼으로 카카오게임즈 공식 페이지에서 열거나, 인게임 아이템 복사(Ctrl+C) 후 붙여넣어 주세요.',
    };
  }
  if (
    host === 'poe2scout.com' ||
    host === 'craftofexile.com' ||
    (host === 'poe.ninja' && pathLower.startsWith('/poe2/economy')) ||
    (host === 'poe2.ninja' && (pathLower.startsWith('/economy') || pathLower.startsWith('/poe2/economy'))) ||
    ((LOCALIZED_POE_FORUM_HOSTS.has(host) || host === 'poe.kakaogames.com') && pathLower.includes('trade')) ||
    ((host === 'pathofexile2.com' || host === 'poe2.kakaogames.com') && pathLower.includes('trade'))
  ) {
    const tradeLabel =
      host === 'poe2scout.com'
        ? 'PoE2Scout 시세 링크'
        : host === 'craftofexile.com'
          ? 'Craft of Exile 제작 시뮬레이터'
          : host === 'poe.ninja' || host === 'poe2.ninja'
            ? 'poe.ninja 시세 링크'
            : 'PoE 2 공식 거래소 링크';
    return {
      kind: 'external_trade_url',
      labelKo: tradeLabel,
      extractedUrl: rawUrl,
      actionGuideKo:
        host === 'craftofexile.com'
          ? 'Craft of Exile 페이지를 브라우저에서 열 수 있습니다. 인게임 아이템 제작 비교는 게임에서 Ctrl+C 복사 후 여기에 Ctrl+V 하시면 됩니다.'
          : '거래소·시세 페이지는 브라우저에서 바로 열 수 있습니다. 인게임 아이템 비교는 게임에서 Ctrl+C 복사 후 여기에 Ctrl+V 하시면 됩니다.',
    };
  }
  return null;
}

const WIKI_OR_DB_HOST_RE = /^(?:www\.)?(?:poe2db\.tw|poe2\.poedb\.tw|poe2wiki\.net|pathofexile2\.wiki\.fextralife\.com)$/i;

function isWikiOrDbGuideUrl(rawUrl: string): boolean {
  try {
    const candidate = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const parsed = new URL(candidate);
    if (WIKI_OR_DB_HOST_RE.test(parsed.hostname)) return true;
    const bare = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (bare === 'maxroll.gg' && /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?poe2\/resources(?:\/|$)/i.test(parsed.pathname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Extracts the best PoE 2 build/guide/planner/filter URL from text (even when preceded by YouTube/Twitch/sponsor links).
 */
export function extractFirstUrlFromText(rawInput: string): string | null {
  const urls = extractAllUrlsFromText(rawInput);
  if (urls.length === 0) return null;
  if (urls.length === 1) return urls[0];

  // Strictly rank actionable PoE 2 URLs while preserving document order within each tier:
  // (1) direct raw PoB/build URLs
  for (const u of urls) {
    if (normalizeDirectRawBuildUrl(u) || normalizePobbInRawUrl(u)) return u;
  }

  const guideEntries = urls.map((u) => ({ url: u, hints: extractGuideUrlHintsDirect(u) }));

  // (2) Maxroll Planner API-backed URLs
  for (const { url, hints } of guideEntries) {
    if (hints?.plannerApiUrl) return url;
  }

  // (3) Dedicated build guide sites (non-filter, non-wiki/DB)
  for (const { url, hints } of guideEntries) {
    if (hints && !hints.isFilterSite && !isWikiOrDbGuideUrl(url)) return url;
  }

  // (4) Wiki / database reference pages (poe2db.tw, poe2.poedb.tw, poe2wiki.net, fextralife)
  for (const { url, hints } of guideEntries) {
    if (hints && !hints.isFilterSite && isWikiOrDbGuideUrl(url)) return url;
  }

  // (5) Public short share links (/b/<id>, ?share=<id>, or wraeclast://open?share=<id>)
  for (const u of urls) {
    if (parsePublicShareUrl(u) || RELATIVE_SHARE_PATH_RE.test(u) || DEEP_LINK_SHARE_RE.test(u)) return u;
  }

  // (6) Loot filter sites (FilterBlade / PoE2Filter / PoE2.xyz)
  for (const { url, hints } of guideEntries) {
    if (hints?.isFilterSite) return url;
  }

  return urls[0];
}

function titleFromSlug(slug: string): string {
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // Keep raw slug if not valid percent encoding.
  }
  return slug
    .replace(/\.[^.]+$/, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => (word.length <= 2 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)))
    .join(' ');
}

function extractGuideUrlHintsDirect(extracted: string): GuideUrlHints | null {
  if (!extracted || /\s/.test(extracted) || extracted.length > 2048) return null;

  let candidate = extracted;
  if (KNOWN_SITE_HOST_RE.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  if (/^http:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^http:\/\//i, 'https://');
  }
  if (!/^https:\/\//i.test(candidate)) return null;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0 && host !== 'filterblade.xyz' && host !== 'poe2filter.com' && host !== 'poe2.xyz') return null;

  const f = (segments[0] ?? '').toLowerCase();
  const s = (segments[1] ?? '').toLowerCase();

  let hostLabel = '';
  let allowed = false;
  let plannerApiUrl: string | undefined;
  let isFilterSite = false;

  if (host === 'filterblade.xyz' || host === 'poe2filter.com' || host === 'poe2.xyz') {
    hostLabel = host === 'filterblade.xyz' ? 'FilterBlade' : host === 'poe2filter.com' ? 'PoE2Filter' : 'PoE2.xyz';
    allowed = true;
    isFilterSite = true;
  } else if (host === 'mobalytics.gg' || host === 'app.mobalytics.gg') {
    hostLabel = 'Mobalytics';
    allowed =
      (f === 'poe-2' && segments.length >= 2) ||
      (segments.length >= 3 && LOCALE_SEG_RE.test(segments[0]) && s === 'poe-2');
  } else if (host === 'maxroll.gg') {
    hostLabel = 'Maxroll';
    allowed =
      (f === 'poe2' && segments.length >= 2) ||
      (segments.length >= 3 && LOCALE_SEG_RE.test(segments[0]) && s === 'poe2');
    const plannerIdx = segments.findIndex((seg) => /^(?:planner|passive-tree)$/i.test(seg));
    if (allowed && plannerIdx >= 0 && segments[plannerIdx + 1]) {
      const plannerId = segments[plannerIdx + 1];
      if (/^[A-Za-z0-9_-]{4,48}$/.test(plannerId)) {
        plannerApiUrl = `https://planners.maxroll.gg/profiles/load/poe2/${plannerId}`;
      }
    }
  } else if (host === 'planners.maxroll.gg') {
    hostLabel = 'Maxroll 플래너';
    allowed = segments.length === 4 && f === 'profiles' && s === 'load' && segments[2].toLowerCase() === 'poe2';
    if (allowed) plannerApiUrl = `https://planners.maxroll.gg/${segments.join('/')}`;
  } else if (host === 'poe.ninja') {
    hostLabel = 'poe.ninja';
    allowed = ((f === 'poe2' && s !== 'economy') || f === 'pob') && segments.length >= 2;
  } else if (host === 'poe2.ninja') {
    hostLabel = 'poe2.ninja';
    allowed =
      ((f === 'builds' || f === 'pob') && segments.length >= 2) ||
      (f === 'poe2' && (s === 'builds' || s === 'pob') && segments.length >= 3);
  } else if (host === 'poe2db.tw' || host === 'poe2.poedb.tw') {
    hostLabel = 'PoE2DB';
    allowed = segments.length >= 2 && (LOCALE_SEG_RE.test(segments[0]) || f === 'builds' || f === 'passive-skill-tree');
  } else if (host === 'poe2wiki.net') {
    hostLabel = 'PoE 2 위키';
    allowed = f === 'wiki' && segments.length >= 2;
  } else if (host === 'poe-vault.com') {
    hostLabel = 'PoE-Vault';
    allowed = f === 'poe2' && segments.length >= 2;
  } else if (host === 'icy-veins.com') {
    hostLabel = 'Icy Veins';
    allowed = f === 'poe-2' && segments.length >= 2;
  } else if (host === 'poe2builds.cc' || host === 'poe2builds.net' || host === 'poe2build.com') {
    hostLabel = host === 'poe2build.com' ? 'PoE2Build' : 'PoE2Builds';
    allowed = (f === 'builds' || f === 'build') && segments.length >= 2;
  } else if (host === 'poe2.app') {
    hostLabel = 'PoE2.app';
    allowed = (f === 'builds' || f === 'build' || f === 'planner') && segments.length >= 2;
  } else if (host === 'poeplanner.com') {
    hostLabel = 'PoE Planner';
    allowed = (f === 'poe2' || f === 'b') && segments.length >= 2;
  } else if (host === 'pathofexile2.wiki.fextralife.com') {
    hostLabel = 'Fextralife';
    allowed = segments.length === 1 && /build/i.test(segments[0]);
  } else if (host === 'poe2.inven.co.kr' || host === 'm.poe2.inven.co.kr') {
    hostLabel = 'PoE 2 인벤';
    allowed =
      (f === 'dataninfo' && segments.length >= 2) ||
      (f === 'board' && s === 'poe2' && segments.length >= 4);
  } else if (
    host === 'inven.co.kr' ||
    host === 'm.inven.co.kr' ||
    host === 'webzine.inven.co.kr' ||
    host === 'm.webzine.inven.co.kr'
  ) {
    hostLabel = 'PoE 2 인벤';
    allowed = f === 'board' && s === 'poe2' && segments.length >= 4;
  } else if (LOCALIZED_POE_FORUM_HOSTS.has(host) || host === 'poe.kakaogames.com' || host === 'poe.game.daum.net') {
    hostLabel = host === 'poe.kakaogames.com' || host === 'poe.game.daum.net' ? 'PoE 2 카카오 공식 포럼' : 'PoE 공식 포럼';
    allowed = f === 'forum' && s === 'view-thread' && segments.length >= 3 && /^\d+$/.test(segments[2]);
  } else if (host === 'pathofexile2.com' || host === 'poe2.kakaogames.com') {
    hostLabel = host === 'poe2.kakaogames.com' ? 'PoE 2 카카오 공식 공지' : 'PoE 2 공식 공지';
    allowed = f === 'community' && s === 'post' && segments.length === 3 && /^\d+$/.test(segments[2]);
  }

  if (!allowed) return null;

  let weaponSet: 1 | 2 | 3 | undefined;
  const wsParam = parsed.searchParams.get('weaponSet') ?? parsed.searchParams.get('weapon_set');
  if (wsParam) {
    if (/^(?:set)?1$/i.test(wsParam)) weaponSet = 1;
    else if (/^(?:set)?2$/i.test(wsParam)) weaponSet = 2;
    else if (/^(?:set)?3$/i.test(wsParam)) weaponSet = 3;
  }

  let variantId: string | undefined;
  for (const [key, value] of parsed.searchParams.entries()) {
    if (key === 'variant' || key === 'activeVariantId') {
      if (value.trim()) variantId = value.trim();
    } else if (/^ws-/i.test(key) && /activeVariantId/i.test(value)) {
      const parts = value.split(',');
      const idx = parts.findIndex((p) => p.toLowerCase() === 'activevariantid');
      const candidateVariant = idx >= 0 ? parts[idx + 1] : parts[1];
      if (candidateVariant?.trim()) variantId = candidateVariant.trim();
    }
  }
  if (!variantId && plannerApiUrl && parsed.hash.length > 1) {
    variantId = parsed.hash.slice(1).trim();
  }

  const UUID_SEG_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const genericSegRe = /^(?:builds|build|build-guides|poe-2|poe2|planner|passive-tree|pob|\d+)$/i;
  const candidateSlug = [...segments].reverse().find((seg) => !genericSegRe.test(seg) && !UUID_SEG_RE.test(seg)) ?? '';
  const slugTitle = candidateSlug ? titleFromSlug(candidateSlug) : undefined;
  const keepQuery =
    Boolean(parsed.search) &&
    (((host === 'poe2.inven.co.kr' || host === 'm.poe2.inven.co.kr') && f === 'dataninfo') ||
      (host === 'poe.ninja' && f === 'poe2' && s === 'api'));
  const normalizedOrigin = host === 'poe.game.daum.net' ? 'https://poe.kakaogames.com' : parsed.origin;
  const normalizedUrl = keepQuery ? `${normalizedOrigin}${parsed.pathname}${parsed.search}` : `${normalizedOrigin}${parsed.pathname}`;

  return {
    isSupportedGuideUrl: true,
    hostLabel,
    normalizedUrl,
    ...(weaponSet ? { weaponSet } : {}),
    ...(variantId ? { variantId } : {}),
    ...(slugTitle ? { slugTitle } : {}),
    ...(plannerApiUrl ? { plannerApiUrl } : {}),
    ...(isFilterSite ? { isFilterSite: true } : {}),
  };
}

/**
 * Extracts site identity, Mobalytics/Maxroll variant ID, weapon set, Maxroll planner JSON URL,
 * and slug title from any pasted external PoE 2 build/guide/planner/filter URL.
 */
export function extractGuideUrlHints(rawInput: string): GuideUrlHints | null {
  const extracted = extractFirstUrlFromText(rawInput) ?? rawInput.replace(/^\uFEFF/, '').trim();
  return extractGuideUrlHintsDirect(extracted);
}

/**
 * Classifies any dropped file or pasted text/URL so non-technical players
 * never have to pick between .build, XML, WLP2, JSON, pobb.in, Mobalytics, Maxroll, or .filter.
 */
export function classifyDroppedOrPastedInput(input: { text: string; fileName?: string }): ClassifiedInput {
  const trimmed = input.text.replace(/^\uFEFF/, '').trim();
  const rawName = (input.fileName ?? '').trim().toLowerCase();
  const ext = rawName.includes('.') ? rawName.split('.').pop() ?? '' : '';

  if (ext === 'filter') {
    return { kind: 'loot_filter', labelKo: '아이템 필터 (.filter)' };
  }
  if (ext === 'build') {
    return { kind: 'official_build', labelKo: '공식/외부 .build 파일' };
  }
  if (ext === 'wlp2' || ext === 'xml' || ext === 'pob') {
    return { kind: 'pob2_code_or_xml', labelKo: ext === 'xml' ? 'PoB2 XML 빌드 파일' : '수첩/PoB2 빌드 파일' };
  }

  if (!trimmed) return { kind: 'unknown', labelKo: '알 수 없는 입력' };

  // 1. Structured payloads MUST be classified before URL extraction so embedded website/link comments
  // inside `.filter`, `.build` JSON, PoB2 XML `<Notes>`, or full HTML never hijack the pasted payload.
  const xmlProbe = trimmed.replace(/^(?:<!--[\s\S]*?-->\s*)+/, '');
  if (/^WLP2:/i.test(trimmed) || /^<\?xml|^<PathOfBuilding/i.test(xmlProbe)) {
    return { kind: 'pob2_code_or_xml', labelKo: xmlProbe.startsWith('<') ? 'PoB2 XML 코드' : '빌드 공유 코드' };
  }

  if (trimmed.startsWith('{')) {
    const tryParseJsonObject = (rawJson: string): Record<string, unknown> | null => {
      try {
        const p = JSON.parse(rawJson) as unknown;
        return p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : null;
      } catch {
        try {
          const cleaned = rawJson.replace(/,\s*([}\]])/g, '$1');
          const p = JSON.parse(cleaned) as unknown;
          return p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : null;
        } catch {
          return null;
        }
      }
    };
    const parsed = tryParseJsonObject(trimmed);
    if (parsed) {
      if (
        ('character' in parsed && parsed.character && typeof parsed.character === 'object') ||
        ('equipment' in parsed && Array.isArray(parsed.equipment) && typeof parsed.class === 'string')
      ) {
        return { kind: 'official_character_json', labelKo: '공식 캐릭터 JSON' };
      }
      if (
        'passives' in parsed ||
        'skills' in parsed ||
        'level_intervals' in parsed ||
        'inventory_slots' in parsed ||
        'ascendancy' in parsed
      ) {
        return { kind: 'official_build', labelKo: '.build 빌드 JSON' };
      }
      const maxrollData =
        typeof parsed.data === 'string' && parsed.data.trim().startsWith('{')
          ? tryParseJsonObject(parsed.data.trim())
          : parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
            ? (parsed.data as Record<string, unknown>)
            : null;
      if (
        (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) ||
        (maxrollData &&
          (Array.isArray(maxrollData.profiles) ||
            'passiveSelection' in maxrollData ||
            'passives' in maxrollData))
      ) {
        return { kind: 'official_build', labelKo: 'Maxroll 플래너 JSON' };
      }
    }
  }

  const headLines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join('\n');
  if (
    /(?:^|\n)(?:Item Class:|아이템 종류:|Rarity:|아이템 희귀도:|희귀도:)/i.test(headLines) &&
    trimmed.includes('\n') &&
    trimmed.length < 12000
  ) {
    return { kind: 'item_text', labelKo: '인게임 복사 아이템' };
  }

  if (
    /(?:^|\n)\s*(?:Show|Hide|Minimal)\s*(?:#[^\n]*)?(?:\r?\n|$)/.test(trimmed) &&
    /(?:Class|BaseType|Rarity|ItemLevel|AreaLevel|WaystoneTier|DropLevel|SetFontSize|PlayAlertSound|PlayEffect|MinimapIcon)\b/.test(
      trimmed,
    )
  ) {
    return { kind: 'loot_filter', labelKo: '아이템 필터 텍스트' };
  }

  if (/^<!doctype\s+html|^<html\b|<body\b[\s\S]*<\/body>|__NEXT_DATA__/i.test(trimmed)) {
    return { kind: 'guide_text', labelKo: '해외 빌드 가이드 본문' };
  }

  // Pure PoB2 base64-encoded zlib code (supports line-wrapped copies, rejects multi-word prose)
  const base64Lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const compactToken = base64Lines.join('');
  if (
    compactToken.length >= 48 &&
    base64Lines.every((line) => /^[A-Za-z0-9+/_-]+=*$/.test(line)) &&
    /^(?:eJ|eN|eF|eA)[A-Za-z0-9+/_-]{46,}={0,2}$/.test(compactToken)
  ) {
    return { kind: 'pob2_code_or_xml', labelKo: 'PoB2 공유 코드' };
  }

  const GUIDE_PROSE_HEADING_RE =
    /^\s*(?:#{1,3}\s*)?(?:(?:skills?|passives?|gear|equipment|leveling|endgame)\b|스킬|패시브|장비|육성|엔드게임)/i;
  const isLongGuideProse =
    trimmed.length > 600 &&
    trimmed.includes('\n') &&
    trimmed
      .split(/\r?\n/)
      .some((line) => !/https?:\/\//i.test(line) && GUIDE_PROSE_HEADING_RE.test(line));

  // 2. Extract a URL even if surrounded by Korean chat text, Discord `<...>`, Markdown `[...](...)`, or YouTube descriptions.
  const extractedUrl = extractFirstUrlFromText(trimmed);
  if (extractedUrl) {
    const directRaw = normalizeDirectRawBuildUrl(extractedUrl);
    if (directRaw) {
      return { kind: 'pobb_or_share_url', labelKo: directRaw.sourceLabel, extractedUrl };
    }
    if (normalizePobbInRawUrl(extractedUrl)) {
      return { kind: 'pobb_or_share_url', labelKo: 'pobb.in · 공유 링크', extractedUrl };
    }
    const guideHints = extractGuideUrlHintsDirect(extractedUrl);
    if (guideHints) {
      const isReferenceOnlyInLongGuide =
        isLongGuideProse && (guideHints.isFilterSite || isWikiOrDbGuideUrl(extractedUrl));
      if (!isReferenceOnlyInLongGuide) {
        if (guideHints.isFilterSite) {
          return {
            kind: 'external_filter_site',
            labelKo: `${guideHints.hostLabel} 아이템 필터 사이트`,
            extractedUrl,
            hints: guideHints,
          };
        }
        if (guideHints.plannerApiUrl) {
          return {
            kind: 'maxroll_planner_url',
            labelKo: 'Maxroll PoE 2 플래너 링크',
            extractedUrl,
            hints: guideHints,
          };
        }
        const resolvedExtractedUrl = /^https?:\/\/(?:www\.|m\.)?poe\.game\.daum\.net\//i.test(extractedUrl)
          ? guideHints.normalizedUrl
          : extractedUrl;
        return {
          kind: 'external_guide_url',
          labelKo: `${guideHints.hostLabel} 빌드 링크`,
          extractedUrl: resolvedExtractedUrl,
          hints: guideHints,
        };
      }
    }
    if (!isLongGuideProse && (!trimmed.includes('\n') || trimmed.length <= 400)) {
      const communityOrTrade = classifyCommunityOrTradeUrl(extractedUrl);
      if (communityOrTrade) return communityOrTrade;
    }
    if (
      parsePublicShareUrl(extractedUrl) ||
      RELATIVE_SHARE_PATH_RE.test(extractedUrl) ||
      DEEP_LINK_SHARE_RE.test(extractedUrl)
    ) {
      return { kind: 'pobb_or_share_url', labelKo: '레이클라스트 수첩 공유 링크', extractedUrl };
    }
  }

  // Embedded PoB2 zlib code (eJ/eN/eF/eA) or WLP2 code inside short notes like "와글 빌드\neNzt..."
  if (trimmed.length <= 60000) {
    const embeddedCode =
      /(?<![A-Za-z0-9+/_=-])WLP2:[A-Za-z0-9+/=_-]{40,}(?![A-Za-z0-9+/_=-])/i.exec(trimmed) ??
      /(?<![A-Za-z0-9+/_=-])(?:eJ|eN|eF|eA)[A-Za-z0-9+/_-]{60,}={0,2}(?![A-Za-z0-9+/_=-])/.exec(trimmed);
    if (embeddedCode?.[0]) {
      return { kind: 'pob2_code_or_xml', labelKo: 'PoB2 공유 코드', extractedUrl: embeddedCode[0] };
    }
  }

  if (trimmed.length >= 40 && trimmed.includes('\n')) {
    return { kind: 'guide_text', labelKo: '해외 빌드 가이드 본문' };
  }

  return { kind: 'unknown', labelKo: '알 수 없는 형식' };
}

const ASCENDANCY_TO_CLASS: Record<string, string> = {
  stormweaver: 'Sorceress', chronomancer: 'Sorceress', discipleofvarashta: 'Sorceress',
  bloodmage: 'Witch', infernalist: 'Witch', lich: 'Witch', abyssallich: 'Witch',
  deadeye: 'Ranger', pathfinder: 'Ranger',
  amazon: 'Huntress', ritualist: 'Huntress', spiritwalker: 'Huntress',
  invoker: 'Monk', acolyteofchayula: 'Monk', martialartist: 'Monk',
  witchhunter: 'Mercenary', gemlinglegionnaire: 'Mercenary', tactician: 'Mercenary',
  titan: 'Warrior', warbringer: 'Warrior', smithofkitava: 'Warrior',
  shaman: 'Druid', oracle: 'Druid',
  infiltrator: 'Shadow', assassin: 'Shadow',
  masteratarms: 'Duelist', knight: 'Duelist',
};

function inferClassFromAscendancy(ascendancy: string): string {
  const fromOfficial = classForGuideAscendancy(ascendancy);
  if (fromOfficial) return fromOfficial;
  const key = ascendancy.toLowerCase().replace(/[^a-z]/g, '');
  return ASCENDANCY_TO_CLASS[key] ?? '';
}

/** Shared 1.0 launch class/ascendancy detector across guide text, URLs, `.build`, and character JSON. */
export function needsRelease10BundleForText(text: string): boolean {
  if (!text) return false;
  if (
    /\b(?:duelist|shadow|assassin|infiltrator|master at arms|knight|druid|shaman|oracle|huntress|amazon|ritualist|spirit walker|abyssal lich|disciple of varashta|martial artist)\b/i.test(
      text,
    )
  ) {
    return true;
  }
  if (
    /(?:듀얼리스트|결투가|쉐도우|섀도우|어쌔신|암살자|인필트레이터|침투자|무기의\s*달인|나이트|성기사|드루이드|샤먼|오라클|헌트리스|아마존|리추얼리스트|정령\s*보행자|심연의\s*리치|바라쉬타의\s*사도|무술가)/.test(
      text,
    )
  ) {
    return true;
  }
  return /\b(?:duelist|shadow|druid|huntress)\d/i.test(text);
}

function countReplacementChars(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 0xfffd) count += 1;
  }
  return count;
}

/** Reads a dropped or selected file safely with UTF-16LE/BE BOM and Korean CP949/EUC-KR fallback. */
export async function readDroppedTextFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    }
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return new TextDecoder('utf-8').decode(bytes.subarray(3));
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('euc-kr', { fatal: true }).decode(bytes);
    } catch {
      // Compare replacement character counts before switching away from UTF-8.
    }
    const utf8Lossy = new TextDecoder('utf-8').decode(bytes);
    const utf8Repl = countReplacementChars(utf8Lossy);
    try {
      const eucLossy = new TextDecoder('euc-kr').decode(bytes);
      const eucRepl = countReplacementChars(eucLossy);
      return eucRepl < utf8Repl ? eucLossy : utf8Lossy;
    } catch {
      return utf8Lossy;
    }
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function coerceInterval(v: unknown): number | [number, number] | undefined {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 100) return Math.trunc(v);
  if (Array.isArray(v) && v.length === 2) {
    const a = Number(v[0]);
    const b = Number(v[1]);
    if (Number.isFinite(a) && Number.isFinite(b) && a >= 1 && b >= a) {
      return [Math.max(1, Math.trunc(a)), Math.min(100, Math.trunc(b))];
    }
  }
  return undefined;
}

export interface TolerantBuildParseResult {
  guide: OfficialBuildGuide;
  warnings: string[];
}

/**
 * Tolerantly parses `.build` files exported by PoE 2 BuildPlanner or 3rd-party tools
 * (PoB2, Mobalytics, Maxroll, PoE2DB, etc.). Never discards the entire file over one
 * unrecognized field or extra metadata property.
 */
export function parseOfficialBuildJsonTolerant(
  raw: string,
  fallbackFileName?: string,
): TolerantBuildParseResult | null {
  const cleaned = raw.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // Retry after stripping simple trailing commas sometimes produced by manual/tool edits.
    try {
      parsed = JSON.parse(cleaned.replace(/,(\s*[}\]])/g, '$1'));
    } catch {
      return null;
    }
  }
  if (!isRecord(parsed)) return null;

  const hasBuildShape =
    Array.isArray(parsed.passives) ||
    Array.isArray(parsed.skills) ||
    Array.isArray(parsed.inventory_slots) ||
    Array.isArray(parsed.level_intervals) ||
    typeof parsed.ascendancy === 'string' ||
    typeof parsed.class === 'string';

  // Detect downloaded Maxroll planner JSON (`{ name, data: { profiles } }` or `{ profiles }`) BEFORE `parseOfficialBuildJson`
  // so a `{ name, data }` object is not mistakenly treated as an empty GGG `.build` shell!
  if (!hasBuildShape) {
    const maybeMaxrollData =
      typeof parsed.data === 'string' && parsed.data.trim().startsWith('{')
        ? (() => {
            try {
              const inner = JSON.parse(parsed.data) as unknown;
              return isRecord(inner) ? inner : null;
            } catch {
              return null;
            }
          })()
        : isRecord(parsed.data)
          ? parsed.data
          : null;
    if (
      Array.isArray(parsed.profiles) ||
      (maybeMaxrollData &&
        (Array.isArray(maybeMaxrollData.profiles) ||
          'passiveSelection' in maybeMaxrollData ||
          'passives' in maybeMaxrollData))
    ) {
      const fallbackTitle = fallbackFileName
        ? fallbackFileName.replace(/\.(?:build|json)$/i, '').trim() || undefined
        : undefined;
      return parseMaxrollPlannerJson(cleaned, fallbackTitle);
    }
    return null;
  }

  const strict = parseOfficialBuildJson(raw);
  if (strict) return { guide: strict, warnings: [] };

  const warnings: string[] = [];
  const rawName =
    (typeof parsed.name === 'string' && parsed.name.trim()) ||
    (typeof parsed.title === 'string' && parsed.title.trim()) ||
    (typeof parsed.buildName === 'string' && parsed.buildName.trim()) ||
    (fallbackFileName ? fallbackFileName.replace(/\.build$/i, '').trim() : '') ||
    '가져온 빌드';

  const passives: Array<string | OfficialBuildPassive> = [];
  let skippedPassives = 0;
  if (Array.isArray(parsed.passives)) {
    for (const entry of parsed.passives) {
      if (typeof entry === 'string' && entry.trim()) {
        passives.push(entry.trim());
      } else if (typeof entry === 'number' && Number.isFinite(entry)) {
        passives.push(String(Math.trunc(entry)));
      } else if (isRecord(entry)) {
        const idRaw = entry.id ?? entry.passive_id ?? entry.nodeId ?? entry.hash;
        const id =
          typeof idRaw === 'string' && idRaw.trim()
            ? idRaw.trim()
            : typeof idRaw === 'number' && Number.isFinite(idRaw)
              ? String(Math.trunc(idRaw))
              : null;
        if (!id) {
          skippedPassives++;
          continue;
        }
        const wsRaw = Number(entry.weapon_set ?? entry.weaponSet);
        const weapon_set = wsRaw === 0 || wsRaw === 1 || wsRaw === 2 || wsRaw === 3 ? (wsRaw as 0 | 1 | 2 | 3) : undefined;
        const level_interval = coerceInterval(entry.level_interval ?? entry.levelInterval);
        const additional_text =
          typeof entry.additional_text === 'string'
            ? entry.additional_text
            : typeof entry.note === 'string'
              ? entry.note
              : undefined;
        passives.push({
          id,
          ...(weapon_set === undefined ? {} : { weapon_set }),
          ...(level_interval === undefined ? {} : { level_interval }),
          ...(additional_text ? { additional_text } : {}),
        });
      } else {
        skippedPassives++;
      }
    }
  }
  if (skippedPassives > 0) warnings.push(`인식하지 못한 패시브 항목 ${skippedPassives}개는 건너뛰었습니다.`);

  const skills: Array<string | OfficialBuildSkill> = [];
  let skippedSkills = 0;
  if (Array.isArray(parsed.skills)) {
    for (const entry of parsed.skills) {
      if (typeof entry === 'string' && entry.trim()) {
        skills.push(entry.trim());
      } else if (isRecord(entry)) {
        const idRaw = entry.id ?? entry.gem_id ?? entry.skill_id ?? entry.name;
        const id = typeof idRaw === 'string' && idRaw.trim() ? idRaw.trim() : null;
        if (!id) {
          skippedSkills++;
          continue;
        }
        const rawSupports = Array.isArray(entry.support_skills)
          ? entry.support_skills
          : Array.isArray(entry.supports)
            ? entry.supports
            : [];
        const support_skills: Array<string | OfficialBuildSupport> = [];
        for (const sup of rawSupports) {
          if (typeof sup === 'string' && sup.trim()) {
            support_skills.push(sup.trim());
          } else if (isRecord(sup)) {
            const supId = sup.id ?? sup.gem_id ?? sup.name;
            if (typeof supId === 'string' && supId.trim()) {
              support_skills.push({
                id: supId.trim(),
                ...(typeof sup.additional_text === 'string' ? { additional_text: sup.additional_text } : {}),
              });
            }
          }
        }
        const level_interval = coerceInterval(entry.level_interval ?? entry.levelInterval);
        const additional_text = typeof entry.additional_text === 'string' ? entry.additional_text : undefined;
        skills.push({
          id,
          ...(level_interval === undefined ? {} : { level_interval }),
          ...(additional_text ? { additional_text } : {}),
          ...(support_skills.length > 0 ? { support_skills } : {}),
        });
      } else {
        skippedSkills++;
      }
    }
  }
  if (skippedSkills > 0) warnings.push(`인식하지 못한 스킬 항목 ${skippedSkills}개는 건너뛰었습니다.`);

  const inventorySlots: OfficialBuildInventorySlot[] = [];
  if (Array.isArray(parsed.inventory_slots)) {
    for (const entry of parsed.inventory_slots) {
      if (!isRecord(entry)) continue;
      const invId = entry.inventory_id ?? entry.slot;
      if (typeof invId !== 'string' || !invId.trim()) continue;
      const level_interval = coerceInterval(entry.level_interval ?? entry.levelInterval);
      inventorySlots.push({
        inventory_id: invId.trim(),
        ...(level_interval === undefined ? {} : { level_interval }),
        ...(typeof entry.unique_name === 'string' && entry.unique_name.trim()
          ? { unique_name: entry.unique_name.trim() }
          : {}),
        ...(typeof entry.additional_text === 'string' && entry.additional_text.trim()
          ? { additional_text: entry.additional_text.trim() }
          : {}),
      });
    }
  }

  const description = typeof parsed.description === 'string' ? parsed.description : undefined;
  const author = typeof parsed.author === 'string' ? parsed.author : undefined;
  const link = typeof parsed.link === 'string' ? parsed.link : undefined;
  const ascendancy = typeof parsed.ascendancy === 'string' ? parsed.ascendancy : '';
  const className = (typeof parsed.class === 'string' && parsed.class.trim()) || inferClassFromAscendancy(ascendancy);

  const preservedIntervals: OfficialBuildGuide['level_intervals'] = [];
  if (Array.isArray(parsed.level_intervals)) {
    for (const [idx, rawIv] of parsed.level_intervals.entries()) {
      if (!isRecord(rawIv)) continue;
      const range = coerceInterval(rawIv.level_interval ?? rawIv.levelInterval);
      const rawMin = Number(rawIv.min_level ?? rawIv.minLevel);
      const rawMax = Number(rawIv.max_level ?? rawIv.maxLevel);
      const minL = Array.isArray(range)
        ? range[0]
        : typeof range === 'number'
          ? range
          : Number.isFinite(rawMin) && rawMin >= 1
            ? Math.min(100, Math.trunc(rawMin))
            : 1;
      const maxL = Array.isArray(range)
        ? range[1]
        : typeof range === 'number'
          ? range
          : Number.isFinite(rawMax) && rawMax >= minL
            ? Math.min(100, Math.trunc(rawMax))
            : Math.max(minL, 100);
      const skillsObj = isRecord(rawIv.skills) ? rawIv.skills : null;
      const slotsObj = isRecord(rawIv.inventory_slots) ? rawIv.inventory_slots : null;
      const slotText = (key: string) => {
        if (!slotsObj) return '';
        const slotVal = slotsObj[key];
        return isRecord(slotVal) && typeof slotVal.additional_text === 'string' ? slotVal.additional_text : '';
      };
      preservedIntervals.push({
        id: typeof rawIv.id === 'string' && rawIv.id.trim() ? rawIv.id.trim() : `iv-imp-${idx}`,
        min_level: minL,
        max_level: maxL,
        title: typeof rawIv.title === 'string' && rawIv.title.trim() ? rawIv.title.trim() : `Lv.${minL}~${maxL}`,
        skills_note:
          (typeof rawIv.skills_note === 'string' && rawIv.skills_note) ||
          (skillsObj && typeof skillsObj.additional_text === 'string' ? skillsObj.additional_text : '') ||
          '',
        weapon_note: (typeof rawIv.weapon_note === 'string' && rawIv.weapon_note) || slotText('Weapon') || '',
        armour_note: (typeof rawIv.armour_note === 'string' && rawIv.armour_note) || slotText('BodyArmour') || '',
        ring_amulet_note: (typeof rawIv.ring_amulet_note === 'string' && rawIv.ring_amulet_note) || slotText('Ring') || '',
      });
    }
  }

  const guide: OfficialBuildGuide = {
    name: rawName,
    sourceFormat: 'ggg-v1',
    ...(author ? { author } : {}),
    ...(link ? { link } : {}),
    ...(description ? { description } : {}),
    class: className,
    ascendancy,
    version: typeof parsed.version === 'string' ? parsed.version : '1',
    passives,
    skills,
    inventory_slots: inventorySlots,
    level_intervals:
      preservedIntervals.length > 0
        ? preservedIntervals
        : [
            {
              id: 'iv-imp-0',
              min_level: 1,
              max_level: 100,
              title: rawName,
              skills_note: description ?? '',
              weapon_note: inventorySlots
                .filter((s) => /Weapon|Offhand|Shield|Quiver/i.test(s.inventory_id))
                .map((s) => s.unique_name || s.additional_text || '')
                .filter(Boolean)
                .join('\n'),
              armour_note: inventorySlots
                .filter((s) => /Helm|Head|Body|Chest|Gloves|Hands|Boots|Feet/i.test(s.inventory_id))
                .map((s) => s.unique_name || s.additional_text || '')
                .filter(Boolean)
                .join('\n'),
              ring_amulet_note: inventorySlots
                .filter((s) => /Ring|Finger|Amulet|Neck|Belt|Waist/i.test(s.inventory_id))
                .map((s) => s.unique_name || s.additional_text || '')
                .filter(Boolean)
                .join('\n'),
            },
          ],
  };

  return { guide, warnings };
}

/** Returns true when an imported `.build` targets 1.0 launch classes/data so the 1.0 tree bundle is loaded. */
export function needsRelease10BundleForOfficialBuild(guide: OfficialBuildGuide): boolean {
  return !resolveOfficialBuildTreeVersion(guide, '0_5').ambiguous;
}

const INVENTORY_TO_GEAR_SLOT: Record<string, GearSlotId> = {
  weapon1: 'weapon',
  weapon: 'weapon',
  mainhand: 'weapon',
  offhand1: 'offhand',
  offhand: 'offhand',
  shield: 'offhand',
  shield1: 'offhand',
  quiver: 'offhand',
  quiver1: 'offhand',
  helm: 'helmet',
  helm1: 'helmet',
  helmet: 'helmet',
  head: 'helmet',
  head1: 'helmet',
  bodyarmour1: 'body_armour',
  bodyarmour: 'body_armour',
  bodyarmor: 'body_armour',
  bodyarmor1: 'body_armour',
  chest: 'body_armour',
  chest1: 'body_armour',
  gloves1: 'gloves',
  gloves: 'gloves',
  hands: 'gloves',
  hands1: 'gloves',
  boots1: 'boots',
  boots: 'boots',
  feet: 'boots',
  feet1: 'boots',
  amulet1: 'amulet',
  amulet: 'amulet',
  neck: 'amulet',
  neck1: 'amulet',
  ring: 'ring_1',
  ring1: 'ring_1',
  leftring: 'ring_1',
  ringleft: 'ring_1',
  finger1: 'ring_1',
  ring2: 'ring_2',
  rightring: 'ring_2',
  ringright: 'ring_2',
  finger2: 'ring_2',
  belt1: 'belt',
  belt: 'belt',
  waist: 'belt',
  waist1: 'belt',
};

export interface OfficialBuildToStateResult {
  state: Pob2BuildState;
  matchedPassives: number;
  matchedSkills: number;
  matchedUniques: number;
  isGuideOnly: boolean;
  intervalCount: number;
  warnings: string[];
}

export interface OfficialBuildTreeResolution {
  version: '0_5' | '1_0';
  ambiguous: boolean;
  reasonKo: string;
}

/**
 * Resolve the game tree independently from the `.build` schema version and title.
 * `version: "1"`/`"1.0"` is used by the file format too, so it is not patch evidence.
 */
export function resolveOfficialBuildTreeVersion(
  guide: OfficialBuildGuide,
  fallback: '0_5' | '1_0',
): OfficialBuildTreeResolution {
  const identity = [guide.class, guide.ascendancy].filter(Boolean).join(' ');
  if (needsRelease10BundleForText(identity)) {
    return { version: '1_0', ambiguous: false, reasonKo: '직업·전직이 1.0 트리에만 있어 1.0을 사용합니다.' };
  }
  return {
    version: fallback,
    ambiguous: true,
    reasonKo: `파일 형식 버전과 게임 패치를 구별할 근거가 없어 현재 트리 ${fallback.replace('_', '.')}을 사용합니다. 적용 전에 패시브 누락 수를 확인하세요.`,
  };
}

/**
 * Converts an official or third-party `.build` file directly into an active,
 * editable `Pob2BuildState` so players can inspect passives, skills, gear, and DPS immediately.
 */
export function buildStateFromOfficialBuild(
  guide: OfficialBuildGuide,
  bundle: LoadedPob2Bundle | null,
): OfficialBuildToStateResult {
  const base = createAppStartupPob2State();
  const warnings: string[] = [];

  if (!bundle) {
    const gear = Object.fromEntries(
      Object.values(base.gear).map((slot) => [slot.slotId, emptyGearSlot(slot.slotId, slot.runeSlotKeys)]),
    ) as Pob2BuildState['gear'];
    return {
      state: {
        ...base,
        buildName: guide.name || '가져온 빌드',
        allocatedNodeIds: [],
        weaponSetNodes: { set1: [], set2: [] },
        gear,
        skills: [],
        activeSkillSetupId: '',
        notes: guide.description ?? '',
      },
      matchedPassives: 0,
      matchedSkills: 0,
      matchedUniques: 0,
      isGuideOnly: (guide.passives?.length ?? 0) === 0 && (guide.skills?.length ?? 0) === 0 && (guide.level_intervals?.length ?? 0) > 0,
      intervalCount: guide.level_intervals?.length ?? 0,
      warnings: ['빌드 계산 데이터를 불러오는 중이라 기본 골격만 먼저 열었습니다.'],
    };
  }

  const fold = (s: string) => s.trim().toLowerCase();
  const resolvedAscName = ascendancyNameForOfficialId(guide.ascendancy || '');
  const resolvedClassName = guide.class || classForGuideAscendancy(guide.ascendancy || '') || '';
  const classNeedle = fold(resolvedClassName);
  const ascNeedle = fold(guide.ascendancy || '');
  const ascDisplayNeedle = fold(resolvedAscName || '');

  const matchAscendancy = (a: LoadedPob2Bundle['tree']['classes'][number]['ascendancies'][number]) =>
    fold(a.id) === ascNeedle ||
    fold(a.name) === ascNeedle ||
    fold(a.nameKo) === ascNeedle ||
    (Boolean(a.officialId) && fold(a.officialId!) === ascNeedle) ||
    (Boolean(ascDisplayNeedle) && (fold(a.id) === ascDisplayNeedle || fold(a.name) === ascDisplayNeedle));

  let matchedClass = bundle.tree.classes.find(
    (c) => fold(c.id) === classNeedle || fold(c.name) === classNeedle || fold(c.nameKo) === classNeedle,
  );
  let matchedAsc = matchedClass?.ascendancies.find(matchAscendancy);

  if (!matchedAsc && (ascNeedle || ascDisplayNeedle)) {
    for (const cls of bundle.tree.classes) {
      const found = cls.ascendancies.find(matchAscendancy);
      if (found) {
        matchedClass = cls;
        matchedAsc = found;
        break;
      }
    }
  }

  const cls = matchedClass ?? bundle.tree.classes[0];
  const selectedAsc = matchedAsc ?? cls.ascendancies[0] ?? null;
  const tree = resolveClassTree(bundle.tree, cls.id, selectedAsc?.id);
  const asc = tree.classes.find(c => c.id === cls.id)?.ascendancies.find(a => a.id === selectedAsc?.id);

  // Build passive lookup maps (officialPassiveId, numeric node id, English name, Korean name).
  const byOfficialId = new Map<string, string>();
  const byName = new Map<string, string>();
  const choiceByEffect = new Map<string, { parentId: string; effectId: string }>();
  for (const node of Object.values(tree.nodes)) {
    if (node.officialPassiveId) byOfficialId.set(fold(node.officialPassiveId), node.id);
    if (node.name) byName.set(fold(node.name), node.id);
    const ko = localizePoe2NodeNameKo(node);
    if (ko) byName.set(fold(ko), node.id);
    for (const effect of node.choiceEffects ?? []) {
      choiceByEffect.set(fold(effect.id), { parentId: node.id, effectId: effect.id });
    }
  }

  const sharedSet = new Set<string>([cls.startNodeId]);
  if (asc?.startNodeId && tree.nodes[asc.startNodeId]) sharedSet.add(asc.startNodeId);
  const ws1 = new Set<string>();
  const ws2 = new Set<string>();
  const ws3 = new Set<string>();
  const variantOverrides: Record<string, string> = {};
  let matchedPassives = 0;
  let unmatchedPassives = 0;

  for (const rawEntry of guide.passives ?? []) {
    const rawId = typeof rawEntry === 'string' ? rawEntry : rawEntry.id;
    const weaponSet = typeof rawEntry === 'string' ? 0 : (rawEntry.weapon_set ?? 0);
    const key = fold(rawId);

    const choiceHit = choiceByEffect.get(key);
    if (choiceHit) {
      sharedSet.add(choiceHit.parentId);
      variantOverrides[choiceHit.parentId] = choiceHit.effectId;
      matchedPassives++;
      continue;
    }

    const nodeId = tree.nodes[rawId]
      ? rawId
      : byOfficialId.get(key) ?? byName.get(key);

    if (!nodeId || !tree.nodes[nodeId]) {
      unmatchedPassives++;
      continue;
    }
    matchedPassives++;
    if (weaponSet === 1) ws1.add(nodeId);
    else if (weaponSet === 2) ws2.add(nodeId);
    else if (weaponSet === 3) ws3.add(nodeId);
    else sharedSet.add(nodeId);
  }
  if (unmatchedPassives > 0) {
    warnings.push(`현재 트리 데이터에 없는 패시브 ${unmatchedPassives}개는 제외했습니다.`);
  }

  // Build skill lookup maps.
  const effectByItem = guideEffectsByItem(bundle.gems.guideGemIds);
  const activeById = new Map<string, (typeof bundle.gems.activeSkills)[number]>();
  const supportById = new Map<string, (typeof bundle.gems.supportGems)[number]>();
  const activeByName = new Map<string, Array<(typeof bundle.gems.activeSkills)[number]>>();
  const supportByName = new Map<string, Array<(typeof bundle.gems.supportGems)[number]>>();

  const addName = <T extends { id: string },>(map: Map<string, T[]>, key: string, gem: T) => {
    if (!key) return;
    const matches = map.get(key) ?? [];
    if (!matches.some((candidate) => candidate.id === gem.id)) map.set(key, [...matches, gem]);
  };

  for (const gem of bundle.gems.activeSkills) {
    activeById.set(fold(gem.id), gem);
    addName(activeByName, fold(gem.name), gem);
    if (gem.nameKo) addName(activeByName, fold(gem.nameKo), gem);
  }
  for (const gem of bundle.gems.supportGems) {
    supportById.set(fold(gem.id), gem);
    addName(supportByName, fold(gem.name), gem);
    if (gem.nameKo) addName(supportByName, fold(gem.nameKo), gem);
  }

  const uniqueNamed = <T,>(map: Map<string, T[]>, key: string): T | undefined => {
    const matches = map.get(key) ?? [];
    return matches.length === 1 ? matches[0] : undefined;
  };

  const resolveActive = (rawId: string) => {
    const mapped = effectByItem.get(rawId) ?? effectByItem.get(rawId.replace('/Gem/', '/Gems/')) ?? rawId;
    const tail = rawId.split('/').pop() ?? rawId;
    return (
      activeById.get(fold(mapped)) ??
      activeById.get(fold(rawId)) ??
      activeById.get(fold(tail)) ??
      uniqueNamed(activeByName, fold(tail.replace(/^SkillGem/i, ''))) ??
      uniqueNamed(activeByName, fold(rawId))
    );
  };
  const resolveSupport = (rawId: string) => {
    const mapped = effectByItem.get(rawId) ?? effectByItem.get(rawId.replace('/Gem/', '/Gems/')) ?? rawId;
    const tail = rawId.split('/').pop() ?? rawId;
    return (
      supportById.get(fold(mapped)) ??
      supportById.get(fold(rawId)) ??
      supportById.get(fold(tail)) ??
      uniqueNamed(supportByName, fold(tail.replace(/^SupportGem/i, ''))) ??
      uniqueNamed(supportByName, fold(rawId))
    );
  };

  const skills: SkillLinkSetup[] = [];
  const inputLosses: NonNullable<NonNullable<Pob2BuildState['formatDiagnostics']>['inputLosses']> = [];
  let unmatchedSkills = 0;
  for (const [idx, rawSkill] of (guide.skills ?? []).entries()) {
    const rawId = typeof rawSkill === 'string' ? rawSkill : rawSkill.id;
    const sourceGroupId = `build-skill-${idx + 1}`;
    const active = resolveActive(rawId);
    if (!active) {
      unmatchedSkills++;
      inputLosses.push({
        groupId: sourceGroupId,
        gemId: rawId,
        reason: `스킬 젬 '${rawId}'을 현재 젬 카탈로그에서 하나로 식별하지 못해 제외했습니다.`,
        scope: 'skills',
      });
      continue;
    }
    const groupId = `build-skill-${idx}-${active.id}`;
    const rawSupports = typeof rawSkill === 'string' ? [] : (rawSkill.support_skills ?? []);
    const supportIds: string[] = [];
    const linkedActiveIndices: number[] = [];
    for (const rawSup of rawSupports.slice(0, 5)) {
      const supId = typeof rawSup === 'string' ? rawSup : rawSup.id;
      const linkedActive = resolveActive(supId);
      const linkedGem = linkedActive ?? resolveSupport(supId);
      if (linkedGem) {
        if (linkedActive) linkedActiveIndices.push(supportIds.length);
        supportIds.push(linkedGem.id);
      } else {
        inputLosses.push({
          groupId,
          gemId: supId,
          reason: `'${active.name}'의 연결 젬 '${supId}'을 현재 젬 카탈로그에서 하나로 식별하지 못해 제외했습니다.`,
          scope: 'skills',
        });
        supportIds.push('');
      }
    }
    if (rawSupports.length > 5) {
      inputLosses.push({
        groupId,
        reason: `'${active.name}'의 여섯 번째 이후 연결 젬은 앱의 6링크 한도를 넘어 제외했습니다.`,
        scope: 'skills',
      });
    }
    skills.push({
      id: groupId,
      nameKo: active.nameKo || active.name,
      activeSkillId: active.id,
      gemLevel: 19,
      quality: 0,
      supportIds,
      ...(linkedActiveIndices.length > 0 ? { linkedActiveIndices } : {}),
      supportLevels: supportIds.map(() => 19),
      linkSockets: Math.max(2, Math.min(6, supportIds.length + 1)) as SkillLinkSetup['linkSockets'],
      enabled: true,
    });
  }
  if (unmatchedSkills > 0) {
    warnings.push(`일부 미지원 스킬 젬 ${unmatchedSkills}개는 계산 목록에서 제외했습니다.`);
  }

  const isGuideOnly =
    matchedPassives === 0 &&
    skills.length === 0 &&
    (guide.passives?.length ?? 0) === 0 &&
    (guide.skills?.length ?? 0) === 0 &&
    (guide.level_intervals?.length ?? 0) > 0;

  // Imported state must contain source-backed equipment only. Startup/demo gear is never import data.
  const gear = Object.fromEntries(
    Object.values(base.gear).map((slot) => [slot.slotId, emptyGearSlot(slot.slotId, slot.runeSlotKeys)]),
  ) as Pob2BuildState['gear'];
  let matchedUniques = 0;
  for (const inv of guide.inventory_slots ?? []) {
    const targetSlot = INVENTORY_TO_GEAR_SLOT[inv.inventory_id.toLowerCase().replace(/[\s_-]+/g, '')];
    if (!targetSlot) continue;
    if (inv.unique_name) {
      const needle = fold(inv.unique_name);
      const uniq = POE2_UNIQUE_ITEMS.find(
        (u) => fold(u.nameEn) === needle || fold(u.nameKo) === needle,
      );
      if (uniq) {
        gear[targetSlot] = equipUniqueToSlot(uniq, targetSlot);
        matchedUniques++;
        continue;
      }
    }
    // Free-form slot text is guidance, not an equipped item. Only a named item may enter calculations/export.
    if (inv.unique_name) {
      gear[targetSlot] = {
        ...gear[targetSlot],
        nameKo: inv.unique_name,
        modLines: inv.additional_text ? inv.additional_text.split('\n').filter(Boolean).slice(0, 6) : [],
      };
    }
  }

  const maxIntervalLevel = (guide.level_intervals ?? []).reduce(
    (max, iv) => Math.max(max, Number.isFinite(iv.max_level) ? iv.max_level : 0),
    0,
  );
  const inferredLevel = Math.max(
    1,
    Math.min(100, maxIntervalLevel > 0 ? maxIntervalLevel : matchedPassives > 40 ? 90 : 75),
  );

  // Text mentions remain in guide notes. They are not source-backed gem records and must not affect DPS/export.
  const nextSkills = skills;

  const intervalNotes = (guide.level_intervals ?? [])
    .map((iv) =>
      [
        `[Lv.${iv.min_level}~${iv.max_level}] ${iv.title}`,
        iv.skills_note ? `스킬: ${iv.skills_note}` : '',
        iv.weapon_note ? `무기: ${iv.weapon_note}` : '',
        iv.armour_note ? `방어구: ${iv.armour_note}` : '',
        iv.ring_amulet_note ? `장신구: ${iv.ring_amulet_note}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .filter(Boolean)
    .join('\n\n');

  const state: Pob2BuildState = {
    ...base,
    buildName: guide.name || '가져온 빌드',
    classId: cls.id,
    ascendancyId: asc?.id ?? '',
    level: inferredLevel,
    ...(bundle.tree.version === '1_0'
      ? { treeVersion: '1_0', patchMode: '1.0' as const, rule10ZeroTreeCrit: true, rule10AllowDupSupports: false }
      : {}),
    allocatedNodeIds: [...sharedSet],
    weaponSetNodes: {
      set1: [...ws1],
      set2: [...ws2],
      ...(ws3.size > 0 ? { set3: [...ws3] } : {}),
    },
    ...(Object.keys(variantOverrides).length > 0 ? { variantOverrides } : {}),
    skills: nextSkills,
    activeSkillSetupId: nextSkills[0]?.id ?? '',
    gear,
    notes: [
      guide.description,
      guide.author ? `원작자: ${guide.author}` : '',
      guide.link ? `원본 링크: ${guide.link}` : '',
      intervalNotes,
    ]
      .filter(Boolean)
      .join('\n\n'),
    ...(inputLosses.length > 0 ? {
      formatDiagnostics: {
        source: 'ggg_build',
        inputLosses,
        verificationBlockedReasons: [`원본 스킬 입력 ${inputLosses.length}개를 온전히 보존하지 못했습니다.`],
      },
    } : {}),
  };

  return {
    state,
    matchedPassives,
    matchedSkills: skills.length,
    matchedUniques,
    isGuideOnly,
    intervalCount: guide.level_intervals?.length ?? 0,
    warnings,
  };
}

/**
 * Parses a Maxroll PoE 2 Planner JSON response (`planners.maxroll.gg/profiles/load/poe2/<id>`)
 * into an OfficialBuildGuide so it can be loaded directly into the build workstation.
 */
export function parseMaxrollPlannerJson(raw: string, fallbackTitle?: string, variantHint?: string): TolerantBuildParseResult | null {
  const cleaned = raw.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return null;
  let root: unknown;
  try {
    root = JSON.parse(cleaned);
  } catch {
    return null;
  }
  if (!isRecord(root)) return null;

  // Maxroll stores planner data inside `data` (often a JSON-encoded string!)
  let payload: Record<string, unknown> = root;
  if (typeof root.data === 'string') {
    try {
      const inner = JSON.parse(root.data) as unknown;
      if (isRecord(inner)) payload = inner;
    } catch {
      // Keep outer object.
    }
  } else if (isRecord(root.data)) {
    payload = root.data;
  }

  // Extract profiles array FIRST when present (Maxroll PoE2 planner format: { name, profiles: [{ name, class, ascendancy, passives, skills, items }] })
  const profiles = Array.isArray(payload.profiles) ? payload.profiles.filter(isRecord) : [];
  if (profiles.length === 0) {
    const direct = parseOfficialBuildJsonTolerant(JSON.stringify(payload), fallbackTitle);
    if (direct && ((direct.guide.passives?.length ?? 0) > 0 || (direct.guide.skills?.length ?? 0) > 0)) {
      return direct;
    }
  }

  const trimmedVariant = (variantHint ?? '').trim();
  const variantNeedle = trimmedVariant.toLowerCase().replace(/[-_]+/g, ' ');
  const numericProfile =
    /^\d+$/.test(trimmedVariant) && Number(trimmedVariant) >= 1 && Number(trimmedVariant) <= profiles.length
      ? profiles[Number(trimmedVariant) - 1]
      : undefined;
  const activeProfile =
    numericProfile ??
    (variantNeedle
      ? profiles.find((p) => String(p.name ?? p.id ?? '').toLowerCase().replace(/[-_]+/g, ' ').includes(variantNeedle))
      : undefined) ??
    profiles[0] ??
    payload;

  const title =
    (typeof root.name === 'string' && root.name.trim()) ||
    (typeof payload.name === 'string' && payload.name.trim()) ||
    (typeof activeProfile.name === 'string' && activeProfile.name.trim()) ||
    fallbackTitle ||
    'Maxroll 플래너 빌드';

  const passivesRaw: unknown[] = [];
  const collectPassives = (src: unknown) => {
    if (Array.isArray(src)) passivesRaw.push(...src);
    else if (isRecord(src)) {
      if (Array.isArray(src.nodes)) passivesRaw.push(...src.nodes);
      if (Array.isArray(src.allocated)) passivesRaw.push(...src.allocated);
      if (Array.isArray(src.history)) passivesRaw.push(...src.history);
    }
  };
  collectPassives(activeProfile.passives);
  collectPassives(activeProfile.passiveSelection);
  collectPassives(activeProfile.passiveTree);
  collectPassives(activeProfile.tree);

  const skillsRaw: unknown[] = [];
  const rawSkillGroups = activeProfile.skills ?? activeProfile.skillGroups ?? activeProfile.gems;
  if (Array.isArray(rawSkillGroups)) {
    for (const grp of rawSkillGroups) {
      if (typeof grp === 'string') {
        skillsRaw.push(grp);
      } else if (isRecord(grp)) {
        const id = grp.id ?? grp.gemId ?? grp.skillId ?? grp.name;
        const supports = Array.isArray(grp.supports)
          ? grp.supports
          : Array.isArray(grp.supportGems)
            ? grp.supportGems
            : Array.isArray(grp.support_skills)
              ? grp.support_skills
              : [];
        if (typeof id === 'string' && id.trim()) {
          skillsRaw.push({
            id: id.trim(),
            support_skills: supports
              .map((sup) => (typeof sup === 'string' ? sup : isRecord(sup) ? sup.id ?? sup.gemId ?? sup.name : null))
              .filter((x): x is string => typeof x === 'string' && x.trim().length > 0),
          });
        }
      }
    }
  }

  const inventorySlotsRaw: OfficialBuildInventorySlot[] = [];
  const rawItems = activeProfile.items ?? payload.items;
  if (isRecord(rawItems)) {
    for (const [slotKey, val] of Object.entries(rawItems)) {
      if (!isRecord(val)) continue;
      const uniqueName = typeof val.uniqueName === 'string' ? val.uniqueName : typeof val.name === 'string' ? val.name : undefined;
      const baseName = typeof val.baseType === 'string' ? val.baseType : typeof val.base === 'string' ? val.base : undefined;
      const modLines = Array.isArray(val.mods) ? val.mods.filter((m): m is string => typeof m === 'string') : [];
      inventorySlotsRaw.push({
        inventory_id: slotKey,
        ...(uniqueName ? { unique_name: uniqueName } : {}),
        ...(baseName || modLines.length ? { additional_text: [baseName, ...modLines].filter(Boolean).join('\n') } : {}),
      });
    }
  }

  if (passivesRaw.length === 0 && skillsRaw.length === 0 && inventorySlotsRaw.length === 0) {
    return null;
  }

  return parseOfficialBuildJsonTolerant(
    JSON.stringify({
      name: title,
      version: '1.0.0',
      class: typeof activeProfile.class === 'string' ? activeProfile.class : typeof payload.class === 'string' ? payload.class : '',
      ascendancy:
        typeof activeProfile.ascendancy === 'string'
          ? activeProfile.ascendancy
          : typeof payload.ascendancy === 'string'
            ? payload.ascendancy
            : '',
      passives: passivesRaw,
      skills: skillsRaw,
      ...(inventorySlotsRaw.length ? { inventory_slots: inventorySlotsRaw } : {}),
      description: typeof root.description === 'string' ? root.description : undefined,
    }),
    title,
  );
}

/** Generates a clean, OS-safe Korean/English filename from a build title. */
export function safeKoreanFileName(rawName: string, ext: string): string {
  const cleanExt = ext.startsWith('.') ? ext : `.${ext}`;
  const stem = rawName
    .trim()
    // oxlint-disable-next-line no-control-regex -- Strip control bytes from exported filenames.
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 48);
  const base = stem || 'wraeclast-build';
  return base.toLowerCase().endsWith(cleanExt.toLowerCase()) ? base : `${base}${cleanExt}`;
}
