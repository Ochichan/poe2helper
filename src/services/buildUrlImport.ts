import { fetchGuidePage, hasConfiguredSquadServer, isGuideAuthRequiredError } from './guidePage';
import { fetchOfficialTradeApi, isTauriRuntime } from './nativeBridge';

const POBB_SEGMENT_RE = /^[A-Za-z0-9_.-]{1,48}$/;
const SHARE_ID_RE = /^[A-Za-z0-9_-]{4,32}$/;
const MAXROLL_ID_RE = /^[A-Za-z0-9_-]{4,48}$/;
const POB_SHORT_ID_RE = /^[A-Za-z0-9_-]{3,32}$/;
const RENTRY_SLUG_RE = /^[A-Za-z0-9_-]{2,64}$/;
const GIST_USER_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const GIST_HEX_RE = /^[a-f0-9]{16,40}$/i;
const GIST_REV_RE = /^[A-Za-z0-9_-]{1,64}$/;
// oxlint-disable-next-line no-control-regex -- Reject control bytes in Gist filenames.
const GIST_RAW_FILE_INVALID_RE = /[\u0000-\u001f\u007f/\\]/;
const BANNED_GIST_EXT_RE =
  /\.(?:exe|dll|so|dylib|dmg|pkg|msi|zip|tar|gz|tgz|bz2|xz|7z|rar|png|jpg|jpeg|gif|webp|bmp|ico|svg|pdf|mp4|mov|avi|mkv|mp3|wav|bin|apk|jar|wasm|iso|bat|cmd|scr|ps1|vbs)$/i;

function isSafeGistRawFilename(name: string): boolean {
  if (!name || name.length > 255 || GIST_RAW_FILE_INVALID_RE.test(name)) return false;
  if (name.startsWith('.') || name.endsWith('.') || name.includes('..')) return false;
  if (/%2e|%2f|%5c|%00/i.test(name)) return false;
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {
    return false;
  }
  if (!decoded || decoded.startsWith('.') || decoded.endsWith('.') || decoded.includes('..')) return false;
  if (GIST_RAW_FILE_INVALID_RE.test(decoded)) return false;
  return !BANNED_GIST_EXT_RE.test(name) && !BANNED_GIST_EXT_RE.test(decoded);
}

function isSafeGistRawTail(parts: string[]): boolean {
  if (parts.length === 3) return true;
  if (parts.length === 4) {
    return GIST_HEX_RE.test(parts[3]) || isSafeGistRawFilename(parts[3]);
  }
  if (parts.length === 5) {
    return GIST_REV_RE.test(parts[3]) && isSafeGistRawFilename(parts[4]);
  }
  return false;
}

const EXTERNAL_NON_SHARE_HOSTS = new Set([
  'poeplanner.com',
  'arca.live',
  'reddit.com',
  'mobalytics.gg',
  'app.mobalytics.gg',
  'maxroll.gg',
  'planners.maxroll.gg',
  'poe.ninja',
  'poe2.ninja',
  'poe2db.tw',
  'poe2.poedb.tw',
  'poe2wiki.net',
  'poe-vault.com',
  'icy-veins.com',
  'poe2builds.cc',
  'poe2builds.net',
  'poe2build.com',
  'poe2.app',
  'pobb.in',
  'pob.gg',
  'pob.party',
  'pobarchives.com',
  'pob.cool',
  'pastebin.com',
  'rentry.co',
  'rentry.org',
  'github.com',
  'gist.github.com',
  'raw.githubusercontent.com',
  'gist.githubusercontent.com',
  'inven.co.kr',
  'poe2.inven.co.kr',
  'webzine.inven.co.kr',
  'dcinside.com',
  'gall.dcinside.com',
  'mini.dcinside.com',
  'fmkorea.com',
  'ruliweb.com',
  'bbs.ruliweb.com',
  'cafe.naver.com',
  'blog.naver.com',
  'game.naver.com',
  'post.naver.com',
  'cafe.daum.net',
  'youtube.com',
  'youtu.be',
  'twitch.tv',
  'clips.twitch.tv',
  'chzzk.naver.com',
  'sooplive.co.kr',
  'ch.sooplive.co.kr',
  'vod.sooplive.co.kr',
  'play.sooplive.co.kr',
  'sooplive.com',
  'ch.sooplive.com',
  'vod.sooplive.com',
  'play.sooplive.com',
  'discord.com',
  'discord.gg',
  'cdn.discordapp.com',
  'media.discordapp.net',
  'docs.google.com',
  'google.com',
  'google.co.kr',
  'notion.so',
  'notion.site',
  'trello.com',
  'poe2.re',
  'poe.game.daum.net',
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
  'pathofexile2.com',
  'poe.kakaogames.com',
  'poe2.kakaogames.com',
  'poe2scout.com',
  'craftofexile.com',
  'filterblade.xyz',
  'poe2filter.com',
  'poe2.xyz',
  'x.com',
  'twitter.com',
  'bilibili.com',
  'b23.tv',
  'bit.ly',
  'tinyurl.com',
  't.co',
  'linktr.ee',
  'naver.me',
  'han.gl',
  'url.kr',
]);

/**
 * Strictly normalizes a canonical HTTPS (or bare) `pobb.in` share URL into its `/raw` endpoint.
 * Accepts `www.`, `/raw`, `/pob`, `/xml`, and `.` in usernames; rejects `http://`, queries, fragments,
 * and path traversal. (Use `normalizeDirectRawBuildUrl` to tolerate `http://`, tracking queries, and `#hash`.)
 */
export function normalizePobbInRawUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (/^(?:www\.)?pobb\.in\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  if (!/^https:\/\/(?:www\.)?pobb\.in\//i.test(candidate)) return null;
  if (/(?:^|\/)\.\.(?:\/|$)|[%\s\\?#]/.test(candidate)) return null;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (parsed.protocol !== 'https:' || host !== 'pobb.in') return null;
  if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) {
    return null;
  }

  const parts = parsed.pathname.split('/').filter(Boolean);
  const segOk = (s: string) =>
    POBB_SEGMENT_RE.test(s) && !s.startsWith('.') && !s.endsWith('.') && !s.includes('..');
  if (parts.length === 1 && segOk(parts[0])) {
    return `https://pobb.in/${parts[0]}/raw`;
  }
  if (parts.length === 2 && /^(?:raw|pob|xml)$/i.test(parts[1]) && segOk(parts[0])) {
    return `https://pobb.in/${parts[0]}/raw`;
  }
  if (parts.length === 3 && parts[0] === 'u' && segOk(parts[1]) && segOk(parts[2])) {
    return `https://pobb.in/u/${parts[1]}/${parts[2]}/raw`;
  }
  if (
    parts.length === 4 &&
    parts[0] === 'u' &&
    /^(?:raw|pob|xml)$/i.test(parts[3]) &&
    segOk(parts[1]) &&
    segOk(parts[2])
  ) {
    return `https://pobb.in/u/${parts[1]}/${parts[2]}/raw`;
  }
  return null;
}

export interface DirectRawBuildTarget {
  rawUrl: string;
  fallbackUrl?: string;
  sourceLabel: string;
  isPobbIn?: boolean;
}

/**
 * Recognizes direct raw PoB2/build-code/file URLs across PoE 2 code-sharing & paste hosts:
 * pobb.in, poe.ninja/poe2/pob, poe2.ninja/pob, maxroll.gg/poe2/pob, pastebin.com,
 * pob.party, pobarchives.com, pob.cool, gist.githubusercontent.com, raw.githubusercontent.com.
 */
export function normalizeDirectRawBuildUrl(input: string): DirectRawBuildTarget | null {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  const pobb = normalizePobbInRawUrl(trimmed) ??
    (/^(?:https?:\/\/)?(?:www\.)?pobb\.in\//i.test(trimmed)
      ? normalizePobbInRawUrl(trimmed.replace(/^http:\/\//i, 'https://').split(/[?#]/)[0])
      : null);
  if (pobb) {
    return { rawUrl: pobb, sourceLabel: 'pobb.in 링크', isPobbIn: true };
  }

  let candidate = trimmed;
  if (
    /^(?:www\.)?(?:poe\.ninja|poe2\.ninja|pastebin\.com|rentry\.co|rentry\.org|pob\.gg|pob\.party|pobarchives\.com|pob\.cool|maxroll\.gg|gist\.github\.com|gist\.githubusercontent\.com|raw\.githubusercontent\.com|github\.com)\//i.test(
      candidate,
    )
  ) {
    candidate = `https://${candidate}`;
  }
  if (!/^https?:\/\//i.test(candidate)) return null;
  candidate = candidate.replace(/^http:\/\//i, 'https://');

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.port) return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) return null;

  if (host === 'poe.ninja') {
    // https://poe.ninja/poe2/pob/<id> or /poe2/pob/raw/<id> or /pob/<id>
    if (parts[0].toLowerCase() === 'poe2' && parts[1]?.toLowerCase() === 'pob' && parts.length >= 3) {
      const id = parts[2].toLowerCase() === 'raw' ? parts[3] : parts[2];
      if (id && POB_SHORT_ID_RE.test(id)) {
        return {
          rawUrl: `https://poe.ninja/poe2/pob/raw/${id}`,
          fallbackUrl: `https://poe.ninja/poe2/pob/${id}`,
          sourceLabel: 'poe.ninja PoB 링크',
        };
      }
    }
    if (parts[0].toLowerCase() === 'pob' && parts.length >= 2) {
      const id = parts[1].toLowerCase() === 'raw' ? parts[2] : parts[1];
      if (id && POB_SHORT_ID_RE.test(id)) {
        return {
          rawUrl: `https://poe.ninja/pob/raw/${id}`,
          fallbackUrl: `https://poe.ninja/pob/${id}`,
          sourceLabel: 'poe.ninja PoB 링크',
        };
      }
    }
  }

  if (host === 'poe2.ninja') {
    if (parts[0].toLowerCase() === 'pob' && parts.length >= 2) {
      const id = parts[1].toLowerCase() === 'raw' ? parts[2] : parts[1];
      if (id && POB_SHORT_ID_RE.test(id)) {
        return {
          rawUrl: `https://poe.ninja/poe2/pob/raw/${id}`,
          fallbackUrl: `https://poe2.ninja/pob/${id}`,
          sourceLabel: 'poe2.ninja PoB 링크',
        };
      }
    }
    if (parts[0].toLowerCase() === 'poe2' && parts[1]?.toLowerCase() === 'pob' && parts.length >= 3) {
      const id = parts[2].toLowerCase() === 'raw' ? parts[3] : parts[2];
      if (id && POB_SHORT_ID_RE.test(id)) {
        return {
          rawUrl: `https://poe.ninja/poe2/pob/raw/${id}`,
          fallbackUrl: `https://poe2.ninja/poe2/pob/${id}`,
          sourceLabel: 'poe2.ninja PoB 링크',
        };
      }
    }
  }

  if (host === 'maxroll.gg') {
    const offset = /^[a-z]{2}(?:-[a-z]{2})?$/i.test(parts[0]) ? 1 : 0;
    if (parts[offset]?.toLowerCase() === 'poe2') {
      // /poe2/pob/<id> or /poe2/api/pob/<id> (with optional locale prefix)
      const isDirectPob = parts[offset + 1]?.toLowerCase() === 'pob';
      const isApiPob =
        parts[offset + 1]?.toLowerCase() === 'api' && parts[offset + 2]?.toLowerCase() === 'pob';
      const id = isDirectPob ? parts[offset + 2] : isApiPob ? parts[offset + 3] : undefined;
      if (id && MAXROLL_ID_RE.test(id)) {
        return {
          rawUrl: `https://maxroll.gg/poe2/api/pob/${id}`,
          fallbackUrl: `https://maxroll.gg/poe2/pob/${id}`,
          sourceLabel: 'Maxroll PoB 링크',
        };
      }
    }
  }

  if (host === 'pastebin.com') {
    const id = parts[0].toLowerCase() === 'raw' ? parts[1] : parts.length === 1 ? parts[0] : null;
    if (id && /^[A-Za-z0-9]{6,16}$/.test(id)) {
      return {
        rawUrl: `https://pastebin.com/raw/${id}`,
        sourceLabel: 'Pastebin 링크',
      };
    }
  }

  if (host === 'rentry.co' || host === 'rentry.org') {
    const slug =
      parts.length === 1
        ? parts[0]
        : parts.length === 2 && parts[1].toLowerCase() === 'raw'
          ? parts[0]
          : null;
    if (slug && RENTRY_SLUG_RE.test(slug)) {
      return {
        rawUrl: `https://${host}/${slug}/raw`,
        sourceLabel: 'Rentry 링크',
      };
    }
  }

  if (host === 'pob.gg') {
    const id =
      parts.length === 1
        ? parts[0]
        : parts.length === 2 && parts[0].toLowerCase() === 'raw'
          ? parts[1]
          : parts.length === 2 && /^(?:raw|pob|xml)$/i.test(parts[1])
            ? parts[0]
            : null;
    if (id && POB_SHORT_ID_RE.test(id)) {
      return {
        rawUrl: `https://pob.gg/${id}/raw`,
        fallbackUrl: `https://pob.gg/${id}`,
        sourceLabel: 'pob.gg 링크',
      };
    }
  }

  if (host === 'pob.party' && parts.length === 2 && /^(?:share|raw)$/i.test(parts[0]) && POB_SHORT_ID_RE.test(parts[1])) {
    return {
      rawUrl: `https://pob.party/raw/${parts[1]}`,
      fallbackUrl: `https://pob.party/share/${parts[1]}`,
      sourceLabel: 'pob.party 링크',
    };
  }

  if (
    host === 'pobarchives.com' &&
    ((parts.length >= 2 && parts.length <= 3 && /^(?:build|builds)$/i.test(parts[0])) ||
      (parts.length >= 2 && parts.length <= 4 && parts[0].toLowerCase() === 'poe2'))
  ) {
    return {
      rawUrl: `https://pobarchives.com/${parts.join('/')}`,
      sourceLabel: 'PoB Archives 링크',
    };
  }

  if (
    host === 'pob.cool' &&
    ((parts.length === 1 && POB_SHORT_ID_RE.test(parts[0])) ||
      (parts.length === 2 && /^(?:poe2|raw|pob)$/i.test(parts[0]) && POB_SHORT_ID_RE.test(parts[1])))
  ) {
    return {
      rawUrl: `https://pob.cool/${parts.join('/')}`,
      sourceLabel: 'pob.cool 링크',
    };
  }

  // Auto-convert gist.github.com/<user>/<gist_id> (or /<id>/raw/...) to gist.githubusercontent.com raw
  if (
    host === 'gist.github.com' &&
    parts.length >= 2 &&
    GIST_USER_RE.test(parts[0]) &&
    GIST_HEX_RE.test(parts[1]) &&
    (parts.length === 2 || (parts[2].toLowerCase() === 'raw' && isSafeGistRawTail(parts)))
  ) {
    const rawSuffix =
      parts.length >= 3 && parts[2].toLowerCase() === 'raw' ? parts.slice(2).join('/') : 'raw';
    return {
      rawUrl: `https://gist.githubusercontent.com/${parts[0]}/${parts[1]}/${rawSuffix}`,
      sourceLabel: 'GitHub Gist 파일',
    };
  }

  if (
    host === 'gist.githubusercontent.com' &&
    parts.length >= 3 &&
    GIST_USER_RE.test(parts[0]) &&
    GIST_HEX_RE.test(parts[1]) &&
    parts[2].toLowerCase() === 'raw' &&
    isSafeGistRawTail(parts)
  ) {
    return {
      rawUrl: `https://gist.githubusercontent.com/${parts.join('/')}`,
      sourceLabel: 'GitHub Gist 파일',
    };
  }

  // Auto-convert github.com/<owner>/<repo>/(blob|raw)/<ref>/<path>.(build|filter|pob|xml|wlp2) to raw.githubusercontent.com!
  if (
    host === 'github.com' &&
    parts.length >= 5 &&
    (parts[2].toLowerCase() === 'blob' || parts[2].toLowerCase() === 'raw') &&
    /\.(?:build|xml|filter|pob|wlp2)$/i.test(parts[parts.length - 1])
  ) {
    return {
      rawUrl: `https://raw.githubusercontent.com/${parts[0]}/${parts[1]}/${parts.slice(3).join('/')}`,
      sourceLabel: 'GitHub 원본 파일',
    };
  }

  // Support GitHub Release asset downloads for .filter and .build files
  if (
    host === 'github.com' &&
    parts.length >= 6 &&
    parts[2].toLowerCase() === 'releases' &&
    parts[3].toLowerCase() === 'download' &&
    /\.(?:filter|build)$/i.test(parts[parts.length - 1])
  ) {
    return {
      rawUrl: `https://github.com/${parts.join('/')}`,
      sourceLabel: 'GitHub 릴리스 파일',
    };
  }

  if (
    host === 'raw.githubusercontent.com' &&
    parts.length >= 4 &&
    /\.(?:build|xml|filter|pob|wlp2)$/i.test(parts[parts.length - 1])
  ) {
    return {
      rawUrl: `https://raw.githubusercontent.com/${parts.join('/')}`,
      sourceLabel: 'GitHub 원본 파일',
    };
  }

  return null;
}

function isBuildOrPlannerJsonObject(obj: Record<string, unknown>): boolean {
  if (
    'passives' in obj ||
    'skills' in obj ||
    'level_intervals' in obj ||
    'inventory_slots' in obj ||
    'ascendancy' in obj ||
    ('character' in obj && Boolean(obj.character) && typeof obj.character === 'object') ||
    ('equipment' in obj && Array.isArray(obj.equipment)) ||
    ('profiles' in obj && Array.isArray(obj.profiles))
  ) {
    return true;
  }
  const dataVal = obj.data;
  if (dataVal && typeof dataVal === 'object' && !Array.isArray(dataVal)) {
    const inner = dataVal as Record<string, unknown>;
    if (
      'profiles' in inner ||
      'passives' in inner ||
      'passiveSelection' in inner ||
      'skills' in inner ||
      'level_intervals' in inner ||
      'inventory_slots' in inner ||
      'ascendancy' in inner
    ) {
      return true;
    }
  } else if (typeof dataVal === 'string' && dataVal.trim().startsWith('{')) {
    try {
      const inner = JSON.parse(dataVal) as unknown;
      if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
        return isBuildOrPlannerJsonObject(inner as Record<string, unknown>);
      }
    } catch {
      // Ignore malformed nested data string.
    }
  }
  return false;
}

function isLineWrappedPobBase64(text: string, minLength: number): string | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  if (!lines.every((line) => /^[A-Za-z0-9+/_-]+=*$/.test(line))) return null;
  const compact = lines.join('');
  if (compact.length < minLength) return null;
  if (!/^(?:eJ|eN|eF|eA)[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) return null;
  return compact;
}

/** Extracts an embedded PoB2 base64 code, WLP2 code, XML, or build JSON from a fetched payload. */
export function extractCodeFromFetchedPayload(body: string, depth = 0): string {
  const trimmed = body.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return '';
  const xmlProbe = trimmed.replace(/^(?:<!--[\s\S]*?-->\s*)+/, '');
  if (/^(?:<PathOfBuilding|<\?xml)/i.test(xmlProbe)) return xmlProbe;
  if (/^WLP2:/i.test(trimmed)) return `WLP2:${trimmed.slice(5)}`;
  if (trimmed.startsWith('{')) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      try {
        parsed = JSON.parse(trimmed.replace(/,\s*([}\]])/g, '$1'));
      } catch {
        parsed = null;
      }
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      if (isBuildOrPlannerJsonObject(rec)) return trimmed;
      if (depth < 2) {
        for (const key of ['code', 'pob', 'pob2', 'xml', 'export', 'data'] as const) {
          const val = rec[key];
          if (typeof val !== 'string') continue;
          const candidate = val.trim();
          if (candidate.length <= 20) continue;
          const innerXml = candidate.replace(/^(?:<!--[\s\S]*?-->\s*)+/, '');
          const looksLikeCodeOrXml =
            /^(?:<PathOfBuilding|<\?xml|WLP2:)/i.test(innerXml) ||
            Boolean(isLineWrappedPobBase64(candidate, 21));
          if (looksLikeCodeOrXml) {
            const unwrapped = extractCodeFromFetchedPayload(candidate, depth + 1);
            if (unwrapped) return unwrapped;
          }
        }
      }
      return '';
    }
    return '';
  }
  const pureBase64 = isLineWrappedPobBase64(trimmed, 48);
  if (pureBase64 && !/<html|<body/i.test(trimmed)) {
    return pureBase64;
  }
  const textareaMatch = /<textarea[^>]*>([\s\S]{30,}?)<\/textarea>/i.exec(trimmed);
  if (textareaMatch?.[1]) {
    const inner = textareaMatch[1].trim();
    if (/^(?:WLP2:|<PathOfBuilding|<\?xml)/i.test(inner)) return inner;
    const textareaBase64 = isLineWrappedPobBase64(inner, 48);
    if (textareaBase64) return textareaBase64;
  }
  const wlp2Token = /(?<![A-Za-z0-9+/_=-])(WLP2:[A-Za-z0-9+/_=-]{30,})(?![A-Za-z0-9+/_=-])/i.exec(trimmed);
  if (wlp2Token?.[1]) return `WLP2:${wlp2Token[1].slice(5)}`;
  const pobToken = /(?<![A-Za-z0-9+/_=-])((?:eJ|eN|eF|eA)[A-Za-z0-9+/_-]{60,}={0,2})(?![A-Za-z0-9+/_=-])/.exec(trimmed);
  if (pobToken?.[1]) return pobToken[1];
  if (/^<!doctype\s+html|^<html\b/i.test(trimmed)) return '';
  return trimmed;
}

export interface ParsedPublicShareUrl {
  origin: string;
  shareId: string;
}

/**
 * Parses a Wraeclast Ledger public short share link (`https://<host>/b/<id>`, `https://<host>/?share=<id>`, `/b/<id>`, or `wraeclast://open?share=<id>`).
 */
export function parsePublicShareUrl(input: string, fallbackServerUrl?: string): ParsedPublicShareUrl | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const deepLinkMatch = /^wraeclast:\/\/open\?share=([A-Za-z0-9_-]{4,32})$/i.exec(trimmed);
  if (deepLinkMatch) {
    const base = (fallbackServerUrl || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '');
    if (!base) return null;
    return { origin: base, shareId: deepLinkMatch[1] };
  }

  const relMatch = /^\/b\/([A-Za-z0-9_-]{4,32})\/?$/.exec(trimmed);
  if (relMatch) {
    const base = (fallbackServerUrl || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '');
    if (!base) return null;
    return { origin: base, shareId: relMatch[1] };
  }

  if (!/^https?:\/\//i.test(trimmed)) return null;
  if (/[\s\\]/.test(trimmed)) return null;
  const pathPart = trimmed.split('#')[0].split('?')[0];
  if (/(?:^|\/)\.\.(?:\/|$)|%/.test(pathPart)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  const normalizedHost = parsed.hostname.toLowerCase().replace(/^(?:www|m|mobile|old)\./, '');
  if (
    EXTERNAL_NON_SHARE_HOSTS.has(normalizedHost) ||
    normalizedHost.endsWith('.tistory.com') ||
    normalizedHost.endsWith('.notion.site')
  ) {
    return null;
  }
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length === 2 && parts[0] === 'b' && SHARE_ID_RE.test(parts[1])) {
    return { origin: parsed.origin, shareId: parts[1] };
  }
  if (parts.length === 0) {
    const shareParam = parsed.searchParams.get('share')?.trim() ?? '';
    if (SHARE_ID_RE.test(shareParam)) {
      return { origin: parsed.origin, shareId: shareParam };
    }
  }
  return null;
}

export type ResolvedBuildImport =
  | { ok: true; codeText: string; sourceLabel: string }
  | { ok: false; error: string; requiresAuth?: boolean };

/**
 * Resolves a user-pasted build input:
 * - `https://pobb.in/...` -> fetches raw PoB2 export via desktop GET allowlist or server proxy
 * - `https://<host>/b/<id>` -> fetches public short-link share payload
 * - Anything else -> returned directly for `importUniversalBuildCode`
 */
export async function resolveBuildImportInput(
  rawInput: string,
  serverUrl?: string,
  authToken?: string,
  signal?: AbortSignal,
): Promise<ResolvedBuildImport> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: '불러올 빌드 코드나 URL을 입력해 주세요.' };
  }
  if (signal?.aborted) {
    return { ok: false, error: '가져오기를 취소했습니다.' };
  }

  const directTarget = normalizeDirectRawBuildUrl(trimmed);
  if (directTarget) {
    if (directTarget.isPobbIn) {
      if (isTauriRuntime()) {
        try {
          const resp = await fetchOfficialTradeApi(directTarget.rawUrl, 'GET');
          if (signal?.aborted) {
            return { ok: false, error: '가져오기를 취소했습니다.' };
          }
          const extracted = extractCodeFromFetchedPayload(resp.body);
          if (
            resp.status >= 200 &&
            resp.status < 300 &&
            extracted.length > 10 &&
            !/^<!doctype\s+html|^<html\b/i.test(extracted)
          ) {
            return { ok: true, codeText: extracted, sourceLabel: directTarget.sourceLabel };
          }
          return {
            ok: false,
            error: `pobb.in 빌드를 불러오지 못했습니다 (HTTP ${resp.status || '오류'}). 링크가 공개 상태인지 확인해 주세요.`,
          };
        } catch (err) {
          return {
            ok: false,
            error: `pobb.in 연결 실패: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
      }

      const base = (serverUrl || '').replace(/\/+$/, '');
      if (!base || !hasConfiguredSquadServer(base)) {
        return {
          ok: false,
          error: '웹 미리보기에서는 pobb.in 원문 코드를 복사해 붙여넣거나 데스크톱 앱을 사용해 주세요.',
        };
      }
      try {
        const resp = await fetch(`${base}/api/import/pobb?url=${encodeURIComponent(directTarget.rawUrl)}`, { signal });
        const json = (await resp.json().catch(() => ({}))) as { code?: string; error?: string };
        if (!resp.ok || !json.code) {
          const serverReason = typeof json.error === 'string' && json.error.trim() ? ` (${json.error.trim()})` : '';
          return {
            ok: false,
            error: `pobb.in 링크를 서버에서 가져오지 못했습니다${serverReason}. 데스크톱 앱을 쓰거나 pobb.in에서 코드를 복사해 붙여넣어 주세요.`,
          };
        }
        const extracted = extractCodeFromFetchedPayload(json.code);
        if (extracted.length <= 10 || /^<!doctype\s+html|^<html\b/i.test(extracted)) {
          return {
            ok: false,
            error: 'pobb.in 페이지에서 PoB2 빌드 코드를 추출하지 못했습니다. pobb.in에서 코드를 복사해 붙여넣어 주세요.',
          };
        }
        return { ok: true, codeText: extracted, sourceLabel: directTarget.sourceLabel };
      } catch {
        if (signal?.aborted) {
          return { ok: false, error: '가져오기를 취소했습니다.' };
        }
        return {
          ok: false,
          error: 'pobb.in 링크를 직접 가져올 수 없습니다. 데스크톱 앱을 쓰거나 pobb.in에서 코드를 복사해 붙여넣어 주세요.',
        };
      }
    }

    // Non-pobb.in raw build/paste hosts (poe.ninja/poe2/pob, pastebin, rentry, pob.gg, pob.party, gist, raw github, etc.)
    const tryUrls = [directTarget.rawUrl, ...(directTarget.fallbackUrl ? [directTarget.fallbackUrl] : [])];
    let lastError = `${directTarget.sourceLabel}에서 빌드 코드를 가져오지 못했습니다.`;
    let requiresAuth = false;
    for (const candidateUrl of tryUrls) {
      if (signal?.aborted) {
        return { ok: false, error: '가져오기를 취소했습니다.' };
      }
      try {
        const payload = await fetchGuidePage(candidateUrl, serverUrl, authToken, signal);
        const extracted = extractCodeFromFetchedPayload(payload);
        if (extracted.length > 10 && !/^<!doctype\s+html|^<html\b/i.test(extracted)) {
          return { ok: true, codeText: extracted, sourceLabel: directTarget.sourceLabel };
        }
        lastError = `${directTarget.sourceLabel} 페이지에서 PoB2 빌드 코드를 찾지 못했습니다. 사이트에서 코드를 직접 복사해 붙여넣어 주세요.`;
      } catch (err) {
        if (signal?.aborted) {
          return { ok: false, error: '가져오기를 취소했습니다.' };
        }
        if (isGuideAuthRequiredError(err)) {
          requiresAuth = true;
          lastError = err instanceof Error ? err.message : lastError;
          break;
        }
        lastError = err instanceof Error ? err.message : lastError;
      }
    }
    return { ok: false, error: lastError, ...(requiresAuth ? { requiresAuth: true } : {}) };
  }

  const shareTarget = parsePublicShareUrl(trimmed, serverUrl);
  if (shareTarget) {
    try {
      const resp = await fetch(
        `${shareTarget.origin}/api/share/${encodeURIComponent(shareTarget.shareId)}`,
        { signal },
      );
      const json = (await resp.json().catch(() => ({}))) as {
        share?: { kind?: string; payload?: { code?: string; pob2Code?: string } };
        error?: string;
      };
      if (!resp.ok || !json.share) {
        return { ok: false, error: json.error || `공유 링크를 찾을 수 없습니다 (HTTP ${resp.status}).` };
      }
      const code = json.share.payload?.pob2Code || json.share.payload?.code;
      if (typeof code !== 'string' || !code.trim()) {
        return { ok: false, error: '이 공유 링크에는 빌드 코드가 포함되어 있지 않습니다.' };
      }
      return { ok: true, codeText: code.trim(), sourceLabel: '단축 공유 링크' };
    } catch {
      if (signal?.aborted) {
        return { ok: false, error: '가져오기를 취소했습니다.' };
      }
      return { ok: false, error: '공유 서버에 연결하지 못했습니다. 서버 주소와 링크를 확인해 주세요.' };
    }
  }

  return { ok: true, codeText: trimmed, sourceLabel: '붙여넣기 코드' };
}
