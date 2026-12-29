import type {
  CommunityBudgetTier,
  CommunityCommentRecord,
  CommunityEntryKind,
  CommunityEntryMetrics,
  CommunityEntryRecord,
  CommunityMetaSummary,
  LeagueOption,
  MarketRatesPayload,
  PublicShareRecord,
  SquadDatasetRecord,
  SquadRoomInfo,
  SquadSharedItem,
  SquadUser,
} from '../types/poe2';
import type { SquadTimelessSeedRecord, TimelessFamily, TimelessLeader } from '../types/timeless';
import { isTauriRuntime } from './nativeBridge';

const DEFAULT_SELF_HOST_SERVER_URL = 'http://127.0.0.1:8787';

export function getDefaultServerUrl(): string {
  if (typeof window === 'undefined') return DEFAULT_SELF_HOST_SERVER_URL;
  try {
    const saved = window.localStorage.getItem('wraeclast_server_url');
    if (saved) return saved;
  } catch {
    // Restricted storage (e.g. private browsing / sandboxed WebView)
  }
  if (!isTauriRuntime() && window.location.protocol.startsWith('http')) {
    // When served directly by the Node server (including 127.0.0.1 on custom non-dev ports), use same origin automatically
    if (!['5173', '1420'].includes(window.location.port)) {
      return window.location.origin;
    }
  }
  return DEFAULT_SELF_HOST_SERVER_URL;
}

export function setSavedServerUrl(url: string): string {
  const clean = url.trim().replace(/\/+$/, '');
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem('wraeclast_server_url', clean);
    } catch {
      // Ignore storage quota or security restrictions
    }
  }
  return clean;
}

const API_REQUEST_TIMEOUT_MS = 12_000;

async function apiRequest<T>(
  serverUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<T> {
  const base = serverUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const controller = new AbortController();
  let timedOut = false;
  const timeoutMs = options.timeoutMs ?? API_REQUEST_TIMEOUT_MS;
  const onCallerAbort = () => controller.abort(options.signal?.reason);
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort(options.signal.reason);
    } else {
      options.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;
  let resp: Response;
  let json: Record<string, unknown>;
  try {
    resp = await fetch(`${base}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  } catch (err) {
    if (timedOut) {
      throw new Error('서버 응답 시간이 초과되었습니다 (12초). 서버 주소와 네트워크 상태를 확인해 주세요.');
    }
    throw err;
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (options.signal) options.signal.removeEventListener('abort', onCallerAbort);
  }
  if (!resp.ok) {
    throw new Error(String(json.error ?? `서버 오류 (${resp.status})`));
  }
  return json as T;
}

export const squadApi = {
  health(serverUrl: string) {
    return apiRequest<{
      ok: boolean;
      version: string;
      usersCount: number;
      maxUsers: number;
      maxSquadMembers?: number;
      inviteRequired?: boolean;
      publicSharesEnabled?: boolean;
    }>(serverUrl, '/api/health');
  },
  register(
    serverUrl: string,
    payload: { username: string; displayName: string; password: string; inviteCode: string; starterBuild: string },
  ) {
    return apiRequest<{ token: string; user: SquadUser; defaultDatasetId: string; squad?: SquadRoomInfo }>(
      serverUrl,
      '/api/auth/register',
      { method: 'POST', body: payload },
    );
  },
  login(serverUrl: string, payload: { username: string; password: string }) {
    return apiRequest<{ token: string; user: SquadUser; squad?: SquadRoomInfo }>(serverUrl, '/api/auth/login', {
      method: 'POST',
      body: payload,
    });
  },
  logout(serverUrl: string, token: string) {
    return apiRequest<{ ok: boolean }>(serverUrl, '/api/auth/logout', { method: 'POST', token });
  },
  me(serverUrl: string, token: string) {
    return apiRequest<{ user: SquadUser; squad?: SquadRoomInfo }>(serverUrl, '/api/auth/me', { token });
  },
  updateProfile(
    serverUrl: string,
    token: string,
    payload: { displayName?: string; starterBuild?: string; currentAct?: number; currentLevel?: number },
  ) {
    return apiRequest<{ user: SquadUser }>(serverUrl, '/api/profile', { method: 'PUT', token, body: payload });
  },
  listDatasets(serverUrl: string, token: string) {
    return apiRequest<{ datasets: SquadDatasetRecord[] }>(serverUrl, '/api/datasets', { token });
  },
  createDataset(
    serverUrl: string,
    token: string,
    payload: { name: string; starterBuild: string; payload: Record<string, unknown> },
  ) {
    return apiRequest<{ dataset: SquadDatasetRecord }>(serverUrl, '/api/datasets', {
      method: 'POST',
      token,
      body: payload,
    });
  },
  saveDataset(
    serverUrl: string,
    token: string,
    id: string,
    payload: { name?: string; starterBuild?: string; payload?: Record<string, unknown> },
  ) {
    return apiRequest<{ dataset: SquadDatasetRecord }>(serverUrl, `/api/datasets/${encodeURIComponent(id)}`, {
      method: 'PUT',
      token,
      body: payload,
    });
  },
  deleteDataset(serverUrl: string, token: string, id: string) {
    return apiRequest<{ deleted: boolean }>(serverUrl, `/api/datasets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      token,
    });
  },
  squadInfo(serverUrl: string, token: string) {
    return apiRequest<{ squad: SquadRoomInfo }>(serverUrl, '/api/squad/info', { token });
  },
  createSquadRoom(
    serverUrl: string,
    token: string,
    payload: { name: string; maxMembers?: number; inviteCode?: string },
  ) {
    return apiRequest<{ squad: SquadRoomInfo }>(serverUrl, '/api/squad/rooms', {
      method: 'POST',
      token,
      body: payload,
    });
  },
  joinSquadRoom(serverUrl: string, token: string, inviteCode: string) {
    return apiRequest<{ squad: SquadRoomInfo }>(serverUrl, '/api/squad/join', {
      method: 'POST',
      token,
      body: { inviteCode },
    });
  },
  listMembers(serverUrl: string, token: string) {
    return apiRequest<{ members: SquadUser[]; maxUsers: number; squad?: SquadRoomInfo }>(
      serverUrl,
      '/api/squad/members',
      { token },
    );
  },
  listShared(serverUrl: string, token: string, kind?: string) {
    const q = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    return apiRequest<{ items: SquadSharedItem[] }>(serverUrl, `/api/squad/shared${q}`, { token });
  },
  publishShared(
    serverUrl: string,
    token: string,
    payload: { kind: SquadSharedItem['kind']; title: string; subtitle: string; payload: Record<string, unknown> },
  ) {
    return apiRequest<{ item: SquadSharedItem }>(serverUrl, '/api/squad/shared', {
      method: 'POST',
      token,
      body: payload,
    });
  },
  deleteShared(serverUrl: string, token: string, id: string) {
    return apiRequest<{ deleted: boolean }>(serverUrl, `/api/squad/shared/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      token,
    });
  },
  listTimelessSeeds(
    serverUrl: string,
    token: string,
    params: {
      treeVersion?: '1_0' | '0_5';
      socketId?: string;
      family?: TimelessFamily;
      seed?: number;
      afterSeed?: number;
      limit?: number;
    } = {},
    signal?: AbortSignal,
  ) {
    const qs = new URLSearchParams();
    if (params.treeVersion) qs.set('treeVersion', params.treeVersion);
    if (params.socketId) qs.set('socketId', params.socketId);
    if (params.family) qs.set('family', params.family);
    if (params.seed !== undefined) qs.set('seed', String(params.seed));
    if (params.afterSeed !== undefined) qs.set('afterSeed', String(params.afterSeed));
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    const q = qs.size ? `?${qs}` : '';
    return apiRequest<{
      records: SquadTimelessSeedRecord[];
      total: number;
      hasMore?: boolean;
      nextAfterSeed?: number | null;
    }>(
      serverUrl,
      `/api/squad/timeless-seeds${q}`,
      { token, signal },
    );
  },
  saveTimelessSeed(
    serverUrl: string,
    token: string,
    payload: {
      treeVersion: '1_0' | '0_5';
      socketId: string;
      family: TimelessFamily;
      seed: number;
      notables: Record<string, string>;
      leader?: TimelessLeader;
    },
  ) {
    return apiRequest<{ record: SquadTimelessSeedRecord }>(serverUrl, '/api/squad/timeless-seeds', {
      method: 'POST',
      token,
      body: payload,
    });
  },
  saveTimelessSeedsBatch(
    serverUrl: string,
    token: string,
    records: ReadonlyArray<{
      treeVersion: '1_0' | '0_5';
      socketId: string;
      family: TimelessFamily;
      seed: number;
      notables: Record<string, string>;
      leader?: TimelessLeader;
    }>,
  ) {
    return apiRequest<{
      saved: number;
      skipped: number;
      records: SquadTimelessSeedRecord[];
      errors?: Array<{ index: number; seed?: number; status?: number; error: string }>;
    }>(
      serverUrl,
      '/api/squad/timeless-seeds',
      {
        method: 'POST',
        token,
        body: { records },
      },
    );
  },
  deleteTimelessSeed(
    serverUrl: string,
    token: string,
    params: { treeVersion: '1_0' | '0_5'; socketId: string; family: TimelessFamily; seed: number },
  ) {
    const qs = new URLSearchParams({
      treeVersion: params.treeVersion,
      socketId: params.socketId,
      family: params.family,
      seed: String(params.seed),
    });
    return apiRequest<{ deleted: boolean }>(serverUrl, `/api/squad/timeless-seeds?${qs}`, {
      method: 'DELETE',
      token,
    });
  },
  createPublicShare(
    serverUrl: string,
    payload: {
      kind: PublicShareRecord['kind'];
      title: string;
      subtitle: string;
      authorName?: string;
      payload: Record<string, unknown>;
    },
    token?: string,
  ) {
    return apiRequest<{ id: string; path: string; share: PublicShareRecord }>(serverUrl, '/api/share', {
      method: 'POST',
      token: token || undefined,
      body: payload,
    });
  },
  getPublicShare(serverUrl: string, id: string) {
    return apiRequest<{ share: PublicShareRecord }>(serverUrl, `/api/share/${encodeURIComponent(id)}`);
  },
  marketRates(serverUrl: string, league?: string, expanded = false) {
    const params = new URLSearchParams();
    if (league) params.set('league', league);
    if (expanded) params.set('expanded', '1');
    const q = params.size ? `?${params}` : '';
    return apiRequest<MarketRatesPayload>(serverUrl, `/api/market/rates${q}`);
  },
  marketLeagues(serverUrl: string) {
    return apiRequest<{ leagues: LeagueOption[]; isLive: boolean; updatedAt: string }>(
      serverUrl,
      '/api/market/leagues',
    );
  },
  listCommunityEntries(
    serverUrl: string,
    params: {
      kind?: CommunityEntryKind | 'all';
      league?: string;
      classId?: string;
      ascendancyId?: string;
      tag?: string;
      budgetTier?: CommunityBudgetTier | 'all';
      q?: string;
      sort?: 'popular' | 'newest' | 'views' | 'dps';
      limit?: number;
      offset?: number;
    } = {},
  ) {
    const qs = new URLSearchParams();
    if (params.kind && params.kind !== 'all') qs.set('kind', params.kind);
    if (params.league && params.league !== 'all') qs.set('league', params.league);
    if (params.classId && params.classId !== 'all') qs.set('classId', params.classId);
    if (params.ascendancyId && params.ascendancyId !== 'all') qs.set('ascendancyId', params.ascendancyId);
    if (params.tag && params.tag !== 'all') qs.set('tag', params.tag);
    if (params.budgetTier && params.budgetTier !== 'all') qs.set('budgetTier', params.budgetTier);
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.sort) qs.set('sort', params.sort);
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    const q = qs.size ? `?${qs}` : '';
    return apiRequest<{ entries: CommunityEntryRecord[]; total: number }>(
      serverUrl,
      `/api/community/entries${q}`,
    );
  },
  getCommunityEntry(serverUrl: string, id: string) {
    return apiRequest<{ entry: CommunityEntryRecord; comments: CommunityCommentRecord[] }>(
      serverUrl,
      `/api/community/entries/${encodeURIComponent(id)}`,
    );
  },
  createCommunityEntry(
    serverUrl: string,
    payload: {
      kind: CommunityEntryKind;
      league?: string;
      patch?: string;
      title: string;
      subtitle?: string;
      authorName?: string;
      classId?: string;
      ascendancyId?: string;
      mainSkill?: string;
      tags?: string[];
      budgetTier?: CommunityBudgetTier;
      metrics?: CommunityEntryMetrics;
      payload: Record<string, unknown>;
      forkedFromId?: string | null;
    },
    token?: string,
  ) {
    return apiRequest<{ entry: CommunityEntryRecord }>(serverUrl, '/api/community/entries', {
      method: 'POST',
      token: token || undefined,
      body: payload,
    });
  },
  voteCommunityEntry(serverUrl: string, id: string, token?: string) {
    return apiRequest<{ entryId: string; voted: boolean; votesCount: number }>(
      serverUrl,
      `/api/community/entries/${encodeURIComponent(id)}/vote`,
      { method: 'POST', token: token || undefined },
    );
  },
  addCommunityComment(
    serverUrl: string,
    id: string,
    payload: { authorName?: string; body: string },
    token?: string,
  ) {
    return apiRequest<{ comment: CommunityCommentRecord }>(
      serverUrl,
      `/api/community/entries/${encodeURIComponent(id)}/comments`,
      { method: 'POST', token: token || undefined, body: payload },
    );
  },
  reportCommunityEntry(serverUrl: string, id: string, reason: string, token?: string) {
    return apiRequest<{ report: { id: string; entryId: string; reason: string; createdAt: string } }>(
      serverUrl,
      `/api/community/entries/${encodeURIComponent(id)}/report`,
      { method: 'POST', token: token || undefined, body: { reason } },
    );
  },
  getCommunityMeta(serverUrl: string, league?: string) {
    const q = league && league !== 'all' ? `?league=${encodeURIComponent(league)}` : '';
    return apiRequest<CommunityMetaSummary>(serverUrl, `/api/community/meta${q}`);
  },
};
