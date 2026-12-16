import { patchNotesEn, patchNotesKo } from '../data/passivePatchPreview';
import { isTauriRuntime } from './nativeBridge';
import {
  DEFAULT_AI_AUTH_STATUS,
  type AiAuthStatus,
  type AiMcpToolRequestEvent,
  type AiModelDef,
  type AiProviderId,
  type AiReasoningEffort,
  type AiStreamEvent,
  type AiToolDef,
  type AiWireMessage,
  type ClaudeCliProbeResult,
} from '../types/ai';

export interface AiStreamStartRequest {
  requestId: string;
  provider: Exclude<AiProviderId, 'local_coach'>;
  model: string;
  systemPrompt: string;
  messages: AiWireMessage[];
  tools: AiToolDef[];
  webSearchEnabled: boolean;
  reasoningEffort?: AiReasoningEffort;
  reasoningSupported?: boolean;
}

export type AiMcpToolCallHandler = (
  req: AiMcpToolRequestEvent,
) => Promise<{ resultJson: string; isError: boolean }>;

export type MockAiStreamHandler = (
  req: AiStreamStartRequest,
  emit: (event: AiStreamEvent) => void,
  invokeMcpTool?: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{ resultJson: string; isError: boolean }>,
) => Promise<void>;

let mockStreamHandler: MockAiStreamHandler | null = null;
let mockModelsFetcher: ((provider: AiProviderId) => Promise<AiModelDef[]>) | null = null;

export function setMockAiStreamHandler(handler: MockAiStreamHandler | null): void {
  mockStreamHandler = handler;
}

export function setMockModelsFetcher(
  fetcher: ((provider: AiProviderId) => Promise<AiModelDef[]>) | null,
): void {
  mockModelsFetcher = fetcher;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

const ALLOWED_WEB_HOSTS = new Set([
  'auth.openai.com',
  'chatgpt.com',
  'platform.openai.com',
  'console.anthropic.com',
  'claude.ai',
  'code.claude.com',
  'docs.anthropic.com',
  'poe.kakaogames.com',
  'www.pathofexile.com',
]);

/** Explicit PoE 2 build, guide, planner, filter, wiki & Korean community hosts opened by direct user UI buttons. */
const ALLOWED_POE2_SITE_HOSTS = new Set([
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
  'mobalytics.gg',
  'www.mobalytics.gg',
  'app.mobalytics.gg',
  'www.app.mobalytics.gg',
  'maxroll.gg',
  'www.maxroll.gg',
  'planners.maxroll.gg',
  'www.planners.maxroll.gg',
  'poe.ninja',
  'www.poe.ninja',
  'poe2.ninja',
  'www.poe2.ninja',
  'poe2db.tw',
  'www.poe2db.tw',
  'poe2.poedb.tw',
  'www.poe2.poedb.tw',
  'poe2scout.com',
  'www.poe2scout.com',
  'pobb.in',
  'www.pobb.in',
  'pob.gg',
  'www.pob.gg',
  'pob.party',
  'www.pob.party',
  'pobarchives.com',
  'www.pobarchives.com',
  'pob.cool',
  'www.pob.cool',
  'pastebin.com',
  'www.pastebin.com',
  'rentry.co',
  'www.rentry.co',
  'rentry.org',
  'www.rentry.org',
  'gist.githubusercontent.com',
  'raw.githubusercontent.com',
  'gist.github.com',
  'www.gist.github.com',
  'poe-vault.com',
  'www.poe-vault.com',
  'icy-veins.com',
  'www.icy-veins.com',
  'poe2builds.cc',
  'www.poe2builds.cc',
  'poe2builds.net',
  'www.poe2builds.net',
  'poe2build.com',
  'www.poe2build.com',
  'poe2.app',
  'www.poe2.app',
  'poeplanner.com',
  'www.poeplanner.com',
  'pathofexile2.wiki.fextralife.com',
  'poe2wiki.net',
  'www.poe2wiki.net',
  'craftofexile.com',
  'www.craftofexile.com',
  'filterblade.xyz',
  'www.filterblade.xyz',
  'poe2filter.com',
  'www.poe2filter.com',
  'poe2.xyz',
  'www.poe2.xyz',
  'raiddex.com',
  'www.raiddex.com',
  'data.exiledata.dev',
  'karuipolska.pl',
  'www.karuipolska.pl',
  'www.poe.kakaogames.com',
  'poe2.inven.co.kr',
  'www.poe2.inven.co.kr',
  'm.poe2.inven.co.kr',
  'webzine.inven.co.kr',
  'www.webzine.inven.co.kr',
  'm.webzine.inven.co.kr',
  'inven.co.kr',
  'www.inven.co.kr',
  'm.inven.co.kr',
  'gall.dcinside.com',
  'mini.dcinside.com',
  'm.dcinside.com',
  'dcinside.com',
  'www.dcinside.com',
  'arca.live',
  'www.arca.live',
  'm.arca.live',
  'fmkorea.com',
  'www.fmkorea.com',
  'm.fmkorea.com',
  'ruliweb.com',
  'www.ruliweb.com',
  'bbs.ruliweb.com',
  'm.ruliweb.com',
  'cafe.naver.com',
  'm.cafe.naver.com',
  'blog.naver.com',
  'm.blog.naver.com',
  'game.naver.com',
  'm.game.naver.com',
  'post.naver.com',
  'm.post.naver.com',
  'cafe.daum.net',
  'm.cafe.daum.net',
  'chzzk.naver.com',
  'm.chzzk.naver.com',
  'sooplive.co.kr',
  'www.sooplive.co.kr',
  'm.sooplive.co.kr',
  'ch.sooplive.co.kr',
  'vod.sooplive.co.kr',
  'play.sooplive.co.kr',
  'sooplive.com',
  'www.sooplive.com',
  'm.sooplive.com',
  'ch.sooplive.com',
  'vod.sooplive.com',
  'play.sooplive.com',
  'www.twitch.tv',
  'twitch.tv',
  'm.twitch.tv',
  'clips.twitch.tv',
  'discord.gg',
  'discord.com',
  'www.discord.com',
  'notion.so',
  'www.notion.so',
  'notion.site',
  'poe2.re',
  'www.poe2.re',
  'www.reddit.com',
  'reddit.com',
  'old.reddit.com',
  'm.reddit.com',
  'www.youtube.com',
  'youtube.com',
  'm.youtube.com',
  'youtu.be',
  'x.com',
  'www.x.com',
  'mobile.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
  'bilibili.com',
  'www.bilibili.com',
  'm.bilibili.com',
  'b23.tv',
]);

const TISTORY_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.tistory\.com$/;
const NOTION_SITE_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.notion\.site$/;

export function isAllowedExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password || parsed.port) return false;
    if ((parsed.origin === 'https://pathofexile2.com' || parsed.origin === 'https://poe2.kakaogames.com')
      && parsed.pathname.startsWith('/trade/search/poe2/')) return true;
    const rawPathSlice = raw.split(/[?#]/)[0];
    if (parsed.origin === 'https://github.com'
      && !rawPathSlice.includes('..') && !rawPathSlice.includes('\\') && !/%2e|%2f|%5c/i.test(rawPathSlice)
      && !parsed.pathname.includes('..') && !parsed.pathname.includes('\\')
      && (parsed.pathname === '/Ochichan/poe2helper/releases' || parsed.pathname.startsWith('/Ochichan/poe2helper/releases/'))) return true;
    return raw === patchNotesEn || raw === patchNotesKo || (parsed.protocol === 'https:' && ALLOWED_WEB_HOSTS.has(parsed.hostname.toLowerCase()));
  } catch {
    return false;
  }
}

export function isAllowedPoe2SiteUrl(raw: string): boolean {
  if (isAllowedExternalUrl(raw)) return true;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return false;
    const host = parsed.hostname.toLowerCase();
    const bareHost = host.replace(/^www\./, '');
    if (
      (bareHost === 'pathofexile2.com' || bareHost === 'poe2.kakaogames.com') &&
      (parsed.pathname === '/trade' ||
        parsed.pathname === '/trade2' ||
        parsed.pathname.startsWith('/trade/') ||
        parsed.pathname.startsWith('/trade2/') ||
        parsed.pathname === '/account' ||
        parsed.pathname.startsWith('/account/') ||
        /^\/community\/post\/\d+\/?$/.test(parsed.pathname))
    ) {
      return true;
    }
    const rawPathSlice = raw.split(/[?#]/)[0];
    const cleanPath =
      !rawPathSlice.includes('..') &&
      !rawPathSlice.includes('\\') &&
      !/%2e|%2f|%5c/i.test(rawPathSlice) &&
      !parsed.pathname.includes('..') &&
      !parsed.pathname.includes('\\');
    if (bareHost === 'github.com' && cleanPath) {
      if (
        parsed.pathname === '/grindinggear/poe2-skilltree-export' ||
        parsed.pathname.startsWith('/grindinggear/poe2-skilltree-export/')
      ) {
        return true;
      }
      const ghParts = parsed.pathname.split('/').filter(Boolean);
      if (
        ghParts.length >= 5 &&
        (ghParts[2].toLowerCase() === 'blob' || ghParts[2].toLowerCase() === 'raw') &&
        /\.(?:build|filter|xml|pob|wlp2)$/i.test(ghParts[ghParts.length - 1])
      ) {
        return true;
      }
      if (
        ghParts.length >= 6 &&
        ghParts[2].toLowerCase() === 'releases' &&
        ghParts[3].toLowerCase() === 'download' &&
        /\.(?:build|filter)$/i.test(ghParts[ghParts.length - 1])
      ) {
        return true;
      }
    }
    if (
      (host === 'cdn.discordapp.com' || host === 'media.discordapp.net') &&
      cleanPath &&
      parsed.pathname.startsWith('/attachments/') &&
      /\.(?:build|filter|xml|pob|wlp2|txt)$/i.test(parsed.pathname)
    ) {
      return true;
    }
    if (
      host === 'docs.google.com' &&
      cleanPath &&
      (parsed.pathname.startsWith('/spreadsheets/') || parsed.pathname.startsWith('/document/'))
    ) {
      return true;
    }
    if (TISTORY_HOST_RE.test(host) || NOTION_SITE_HOST_RE.test(host)) return true;
    return ALLOWED_POE2_SITE_HOSTS.has(host);
  } catch {
    return false;
  }
}

export async function openAllowedExternalUrl(raw: string): Promise<{ ok: boolean; error?: string }> {
  const normalized = raw.trim().replace(/^http:\/\//i, 'https://');
  if (!isAllowedPoe2SiteUrl(normalized)) {
    return { ok: false, error: '허용된 공식·PoE 2 관련 HTTPS 도메인만 열 수 있습니다.' };
  }
  if (isTauriRuntime()) {
    try {
      await tauriInvoke<void>('ai_open_external_url', { url: normalized });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }
  if (typeof window !== 'undefined') {
    window.open(normalized, '_blank', 'noopener,noreferrer');
    return { ok: true };
  }
  return { ok: false, error: '브라우저 환경을 찾을 수 없습니다.' };
}

export async function fetchAiAuthStatus(): Promise<AiAuthStatus> {
  if (!isTauriRuntime()) {
    return {
      ...DEFAULT_AI_AUTH_STATUS,
      desktopRuntime: false,
    };
  }
  try {
    const res = await tauriInvoke<Omit<AiAuthStatus, 'desktopRuntime'>>('ai_auth_status');
    return { ...res, desktopRuntime: true };
  } catch {
    return {
      ...DEFAULT_AI_AUTH_STATUS,
      desktopRuntime: true,
    };
  }
}

export async function probeClaudeCli(): Promise<ClaudeCliProbeResult> {
  if (!isTauriRuntime()) {
    return {
      installed: false,
      loggedIn: false,
      binaryPath: null,
      version: null,
      accountEmail: null,
      subscriptionType: null,
      planTier: null,
      authMethod: null,
      stage2Note: '웹 브라우저 모드에서는 로컬 Claude CLI를 탐지할 수 없습니다. 데스크톱 앱(Tauri)에서 사용하세요.',
    };
  }
  try {
    return await tauriInvoke<ClaudeCliProbeResult>('ai_claude_cli_probe');
  } catch (err) {
    return {
      installed: false,
      loggedIn: false,
      binaryPath: null,
      version: null,
      accountEmail: null,
      subscriptionType: null,
      planTier: null,
      authMethod: null,
      stage2Note: `탐지 실패: ${String(err)}`,
    };
  }
}

/** Keep an independently verified Claude CLI probe from being hidden by a blocked/stale vault refresh. */
export function mergeClaudeCliReadiness(
  status: AiAuthStatus,
  probe: ClaudeCliProbeResult,
): AiAuthStatus {
  return {
    ...status,
    claudeCli: probe.installed || !status.claudeCli.installed ? probe : status.claudeCli,
  };
}

export async function loginOpenAiSiwc(): Promise<AiAuthStatus> {
  if (!isTauriRuntime()) {
    throw new Error('ChatGPT 구독 OAuth 로그인은 데스크톱 앱(Windows/macOS)에서 사용할 수 있습니다.');
  }
  const res = await tauriInvoke<Omit<AiAuthStatus, 'desktopRuntime'>>('ai_openai_siwc_login');
  return { ...res, desktopRuntime: true };
}

export async function saveAiApiKey(
  provider: 'openai_api' | 'anthropic_api',
  apiKey: string,
): Promise<AiAuthStatus> {
  if (!isTauriRuntime()) {
    throw new Error('API 키 OS 키체인 저장은 데스크톱 앱에서 사용할 수 있습니다.');
  }
  const res = await tauriInvoke<Omit<AiAuthStatus, 'desktopRuntime'>>('ai_auth_save_api_key', {
    provider,
    apiKey,
  });
  return { ...res, desktopRuntime: true };
}

export async function disconnectAiProvider(
  provider: 'openai_siwc' | 'openai_api' | 'anthropic_api',
): Promise<AiAuthStatus> {
  if (!isTauriRuntime()) {
    return { ...DEFAULT_AI_AUTH_STATUS, desktopRuntime: false };
  }
  const res = await tauriInvoke<Omit<AiAuthStatus, 'desktopRuntime'>>('ai_auth_disconnect', {
    provider,
  });
  return { ...res, desktopRuntime: true };
}

export async function fetchProviderModels(provider: AiProviderId): Promise<AiModelDef[]> {
  if (mockModelsFetcher) {
    return mockModelsFetcher(provider);
  }
  if (!isTauriRuntime()) {
    return [];
  }
  try {
    const models = await tauriInvoke<AiModelDef[]>('ai_fetch_models', { provider });
    return Array.isArray(models) ? models : [];
  } catch {
    return [];
  }
}

export async function runAiStreamRequest(
  req: AiStreamStartRequest,
  onEvent: (event: AiStreamEvent) => void,
  signal?: AbortSignal,
  onMcpToolCall?: AiMcpToolCallHandler,
): Promise<void> {
  if (mockStreamHandler) {
    if (signal?.aborted) {
      onEvent({ requestId: req.requestId, kind: 'cancelled' });
      return;
    }
    let mockError: Error | null = null;
    let mockCallSeq = 0;
    const invokeMcpTool = onMcpToolCall
      ? async (name: string, args: Record<string, unknown>) =>
          onMcpToolCall({
            callId: `mock-mcp-${++mockCallSeq}`,
            requestId: req.requestId,
            name,
            arguments: args,
          })
      : undefined;
    await mockStreamHandler(
      req,
      (ev) => {
        onEvent(ev);
        if (ev.kind === 'error') {
          mockError = new Error(ev.text || 'AI 응답 중 오류가 발생했습니다.');
        }
      },
      invokeMcpTool,
    );
    if (mockError) {
      throw mockError;
    }
    return;
  }

  if (!isTauriRuntime()) {
    throw new Error(
      '외부 AI 프로바이더 스트리밍은 데스크톱 앱(Tauri)에서 실행됩니다. 웹 미리보기에서는 [내장 로컬 빌드 코치] 모드를 사용해 주세요.',
    );
  }

  const { listen } = await import('@tauri-apps/api/event');
  let finished = false;
  let streamError: Error | null = null;
  let resolveDone: (() => void) | null = null;
  const waitDone = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const unlistenStream = await listen<AiStreamEvent>('ai-stream-event', (ev) => {
    if (!ev.payload || ev.payload.requestId !== req.requestId) return;
    onEvent(ev.payload);
    if (ev.payload.kind === 'done' || ev.payload.kind === 'cancelled') {
      finished = true;
      resolveDone?.();
    } else if (ev.payload.kind === 'error') {
      streamError = new Error(ev.payload.text || 'AI 응답 중 오류가 발생했습니다.');
      finished = true;
      resolveDone?.();
    }
  });

  const unlistenMcp = onMcpToolCall
    ? await listen<AiMcpToolRequestEvent>('ai-mcp-tool-request', async (ev) => {
        if (!ev.payload || ev.payload.requestId !== req.requestId) return;
        try {
          const reply = await onMcpToolCall(ev.payload);
          await tauriInvoke<boolean>('ai_mcp_tool_reply', {
            callId: ev.payload.callId,
            resultJson: reply.resultJson,
            isError: reply.isError,
          });
        } catch (err) {
          await tauriInvoke<boolean>('ai_mcp_tool_reply', {
            callId: ev.payload.callId,
            resultJson: JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
            isError: true,
          }).catch(() => {});
        }
      })
    : null;

  const onAbort = () => {
    void tauriInvoke<boolean>('ai_chat_cancel', { requestId: req.requestId }).catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    if (signal?.aborted) {
      onEvent({ requestId: req.requestId, kind: 'cancelled' });
      return;
    }
    await tauriInvoke<void>('ai_chat_start', { request: req });
    if (!finished) {
      await waitDone;
    }
    if (streamError) {
      throw streamError;
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    unlistenStream();
    unlistenMcp?.();
  }
}
