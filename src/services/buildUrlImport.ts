import { fetchOfficialTradeApi, isTauriRuntime } from './nativeBridge';

const POBB_SEGMENT_RE = /^[A-Za-z0-9_-]{1,48}$/;
const SHARE_ID_RE = /^[A-Za-z0-9_-]{4,32}$/;

/**
 * Normalizes a `pobb.in` share URL into its canonical HTTPS `/raw` endpoint.
 * Returns `null` for non-pobb.in inputs or malformed/unsafe URLs.
 */
export function normalizePobbInRawUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (/^pobb\.in\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  if (!/^https?:\/\/pobb\.in\//i.test(candidate)) return null;
  if (/(?:^|\/)\.\.(?:\/|$)|[%\s\\]/.test(candidate)) return null;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== 'pobb.in') return null;
  if (parsed.search || parsed.hash || parsed.username || parsed.password || parsed.port) {
    return null;
  }

  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length === 1 && POBB_SEGMENT_RE.test(parts[0])) {
    return `https://pobb.in/${parts[0]}/raw`;
  }
  if (parts.length === 2 && parts[1] === 'raw' && POBB_SEGMENT_RE.test(parts[0])) {
    return `https://pobb.in/${parts[0]}/raw`;
  }
  if (parts.length === 3 && parts[0] === 'u' && POBB_SEGMENT_RE.test(parts[1]) && POBB_SEGMENT_RE.test(parts[2])) {
    return `https://pobb.in/u/${parts[1]}/${parts[2]}/raw`;
  }
  if (
    parts.length === 4 &&
    parts[0] === 'u' &&
    parts[3] === 'raw' &&
    POBB_SEGMENT_RE.test(parts[1]) &&
    POBB_SEGMENT_RE.test(parts[2])
  ) {
    return `https://pobb.in/u/${parts[1]}/${parts[2]}/raw`;
  }
  return null;
}

export interface ParsedPublicShareUrl {
  origin: string;
  shareId: string;
}

/**
 * Parses a Wraeclast Ledger public short share link (`https://<host>/b/<id>`, `/b/<id>`, or `wraeclast://open?share=<id>`).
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
  if (/(?:^|\/)\.\.(?:\/|$)|[%\s\\]/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length === 2 && parts[0] === 'b' && SHARE_ID_RE.test(parts[1])) {
    return { origin: parsed.origin, shareId: parts[1] };
  }
  return null;
}

export type ResolvedBuildImport =
  | { ok: true; codeText: string; sourceLabel: string }
  | { ok: false; error: string };

/**
 * Resolves a user-pasted build input:
 * - `https://pobb.in/...` -> fetches raw PoB2 export via desktop GET allowlist or server proxy
 * - `https://<host>/b/<id>` -> fetches public short-link share payload
 * - Anything else -> returned directly for `importUniversalBuildCode`
 */
export async function resolveBuildImportInput(
  rawInput: string,
  serverUrl?: string,
): Promise<ResolvedBuildImport> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: '불러올 빌드 코드나 URL을 입력해 주세요.' };
  }

  const pobbRaw = normalizePobbInRawUrl(trimmed);
  if (pobbRaw) {
    if (isTauriRuntime()) {
      try {
        const resp = await fetchOfficialTradeApi(pobbRaw, 'GET');
        if (resp.status >= 200 && resp.status < 300 && resp.body.trim().length > 10) {
          return { ok: true, codeText: resp.body.trim(), sourceLabel: 'pobb.in 링크' };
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

    const base = (serverUrl || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '');
    if (!base) {
      return {
        ok: false,
        error: '웹 단독 모드에서는 pobb.in 원문 코드를 복사해 붙여넣거나 데스크톱 앱을 사용해 주세요.',
      };
    }
    try {
      const resp = await fetch(`${base}/api/import/pobb?url=${encodeURIComponent(pobbRaw)}`);
      const json = (await resp.json().catch(() => ({}))) as { code?: string; error?: string };
      if (!resp.ok || !json.code) {
        return {
          ok: false,
          error: json.error || `pobb.in 서버 프록시 오류 (HTTP ${resp.status})`,
        };
      }
      return { ok: true, codeText: json.code.trim(), sourceLabel: 'pobb.in 링크' };
    } catch {
      return {
        ok: false,
        error: 'pobb.in 링크를 직접 가져올 수 없습니다. 데스크톱 앱을 쓰거나 pobb.in에서 코드를 복사해 붙여넣어 주세요.',
      };
    }
  }

  const shareTarget = parsePublicShareUrl(trimmed, serverUrl);
  if (shareTarget) {
    try {
      const resp = await fetch(
        `${shareTarget.origin}/api/share/${encodeURIComponent(shareTarget.shareId)}`,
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
      return { ok: false, error: '공유 서버에 연결하지 못했습니다. 서버 주소와 링크를 확인해 주세요.' };
    }
  }

  return { ok: true, codeText: trimmed, sourceLabel: '붙여넣기 코드' };
}
