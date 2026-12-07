import type { MarketRatesPayload, SquadDatasetRecord, SquadSharedItem, SquadUser } from '../types/poe2';
import { isTauriRuntime } from './nativeBridge';

const DEFAULT_MINI_SERVER_URL = 'https://mini.taildab666.ts.net:8443';

export function getDefaultServerUrl(): string {
  if (typeof window === 'undefined') return DEFAULT_MINI_SERVER_URL;
  const saved = window.localStorage.getItem('wraeclast_server_url');
  if (saved) return saved;
  if (!isTauriRuntime() && window.location.protocol.startsWith('http')) {
    // When served directly by the mini Node server, use same origin automatically
    if (!['5173', '1420'].includes(window.location.port) && !window.location.hostname.startsWith('127.0.0.1')) {
      return window.location.origin;
    }
  }
  return DEFAULT_MINI_SERVER_URL;
}

export function setSavedServerUrl(url: string): string {
  const clean = url.trim().replace(/\/+$/, '');
  if (typeof window !== 'undefined') {
    window.localStorage.setItem('wraeclast_server_url', clean);
  }
  return clean;
}

async function apiRequest<T>(
  serverUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const base = serverUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const resp = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(String(json.error ?? `서버 오류 (${resp.status})`));
  }
  return json as T;
}

export const squadApi = {
  health(serverUrl: string) {
    return apiRequest<{ ok: boolean; version: string; usersCount: number; maxUsers: number }>(
      serverUrl,
      '/api/health',
    );
  },
  register(
    serverUrl: string,
    payload: { username: string; displayName: string; password: string; inviteCode: string; starterBuild: string },
  ) {
    return apiRequest<{ token: string; user: SquadUser; defaultDatasetId: string }>(
      serverUrl,
      '/api/auth/register',
      { method: 'POST', body: payload },
    );
  },
  login(serverUrl: string, payload: { username: string; password: string }) {
    return apiRequest<{ token: string; user: SquadUser }>(serverUrl, '/api/auth/login', {
      method: 'POST',
      body: payload,
    });
  },
  logout(serverUrl: string, token: string) {
    return apiRequest<{ ok: boolean }>(serverUrl, '/api/auth/logout', { method: 'POST', token });
  },
  me(serverUrl: string, token: string) {
    return apiRequest<{ user: SquadUser }>(serverUrl, '/api/auth/me', { token });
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
  listMembers(serverUrl: string, token: string) {
    return apiRequest<{ members: SquadUser[]; maxUsers: number }>(serverUrl, '/api/squad/members', { token });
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
  marketRates(serverUrl: string, league?: string) {
    const q = league ? `?league=${encodeURIComponent(league)}` : '';
    return apiRequest<MarketRatesPayload>(serverUrl, `/api/market/rates${q}`);
  },
};
