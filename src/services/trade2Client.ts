import { fetchOfficialTradeApi, isTauriRuntime, type TradeApiBridgeResponse } from './nativeBridge';

export type Trade2Realm = 'kakao' | 'global';
export type Trade2EndpointKind = 'search' | 'fetch';

export interface Trade2RateLimitRuleState {
  maxHits: number;
  windowSec: number;
  penaltySec: number;
  currentHits: number;
  activePenaltySec: number;
  remaining: number;
}

export interface Trade2RateLimitStatus {
  realm: Trade2Realm;
  inCooldown: boolean;
  cooldownUntilMs: number;
  cooldownRemainingSec: number;
  nearLimit: boolean;
  minRemaining: number | null;
  lastStatus: number | null;
  lastUpdatedAt: number | null;
  rules: Trade2RateLimitRuleState[];
}

export interface Trade2SearchQuery {
  query: Record<string, unknown>;
  sort?: Record<string, 'asc' | 'desc'>;
}

export interface Trade2SearchResponseData {
  id: string;
  result: string[];
  total: number;
  complexity?: number;
  inexact?: boolean;
}

export type Trade2ApiModEntry =
  | string
  | {
      description?: string;
      domain?: string;
      hash?: string;
      mods?: Array<{
        name?: string;
        tier?: string;
        level?: number;
        magnitudes?: Array<{ min?: string | number; max?: string | number }>;
      }>;
    };

export interface Trade2ApiListingEntry {
  id: string;
  listing?: {
    method?: string;
    indexed?: string;
    account?: {
      name?: string;
      lastCharacterName?: string;
      online?: {
        league?: string;
        status?: string;
      } | null;
    };
    whisper?: string;
    whisper_token?: string;
    fee?: number;
    price?: {
      type?: string;
      amount?: number;
      currency?: string;
    };
  };
  item?: {
    id?: string;
    name?: string;
    typeLine?: string;
    baseType?: string;
    ilvl?: number;
    corrupted?: boolean;
    identified?: boolean;
    frameType?: number;
    rarity?: string;
    icon?: string;
    note?: string;
    properties?: Array<{
      name?: string;
      values?: Array<[string, number]>;
      displayMode?: number;
      type?: number;
    }>;
    grantedSkills?: Array<{
      name?: string;
      values?: Array<[string, number]>;
      displayMode?: number;
    }>;
    requirements?: Array<{
      name?: string;
      values?: Array<[string, number]>;
      displayMode?: number;
    }>;
    sockets?: Array<{
      group?: number;
      attr?: string;
      type?: string;
    }>;
    socketedItems?: Array<{
      name?: string;
      typeLine?: string;
      baseType?: string;
      explicitMods?: string[];
    }>;
    enchantMods?: Trade2ApiModEntry[];
    implicitMods?: Trade2ApiModEntry[];
    fracturedMods?: Trade2ApiModEntry[];
    desecratedMods?: Trade2ApiModEntry[];
    runeMods?: Trade2ApiModEntry[];
    explicitMods?: Trade2ApiModEntry[];
    craftedMods?: Trade2ApiModEntry[];
    extended?: {
      dps?: number;
      pdps?: number;
      edps?: number;
      ar?: number;
      ev?: number;
      es?: number;
    };
  };
}

export interface Trade2ClientOptions {
  realm?: Trade2Realm;
  signal?: AbortSignal;
  waitForCooldown?: boolean;
  maxWaitMs?: number;
  /** Optional override for tests; defaults to native Tauri `fetchOfficialTradeApi`. */
  fetcher?: (url: string, method: 'GET' | 'POST', body?: string) => Promise<TradeApiBridgeResponse>;
}

export interface Trade2SearchAndFetchOptions extends Trade2ClientOptions {
  maxResults?: number;
  /** Skip short-TTL in-memory query cache (e.g. explicit manual refresh). */
  bypassCache?: boolean;
}

export type Trade2ApiResult<T> =
  | {
      ok: true;
      data: T;
      status: number;
      browserUrl: string;
      rateLimit: Trade2RateLimitStatus;
    }
  | {
      ok: false;
      error: string;
      status?: number;
      desktopRequired?: boolean;
      rateLimited?: boolean;
      retryAfterSec?: number;
      browserUrl: string;
      rateLimit: Trade2RateLimitStatus;
    };

export interface Trade2SearchAndFetchData {
  searchId: string;
  total: number;
  entries: Trade2ApiListingEntry[];
  fetchedAt: string;
  cached?: boolean;
}

const REALM_HOSTS: Record<Trade2Realm, { apiBase: string; webBase: string }> = {
  kakao: {
    apiBase: 'https://poe.kakaogames.com/api/trade2',
    webBase: 'https://poe2.kakaogames.com/trade/search/poe2',
  },
  global: {
    apiBase: 'https://www.pathofexile.com/api/trade2',
    webBase: 'https://pathofexile2.com/trade/search/poe2',
  },
};

interface BucketRecord {
  realm: Trade2Realm;
  kind: Trade2EndpointKind;
  cooldownUntilMs: number;
  lastStatus: number | null;
  lastUpdatedAt: number | null;
  rules: Trade2RateLimitRuleState[];
}

const bucketStore = new Map<string, BucketRecord>();
const listeners = new Set<(status: Trade2RateLimitStatus) => void>();

function bucketKey(realm: Trade2Realm, kind: Trade2EndpointKind): string {
  return `${realm}:${kind}`;
}

function getOrCreateBucket(realm: Trade2Realm, kind: Trade2EndpointKind): BucketRecord {
  const key = bucketKey(realm, kind);
  let bucket = bucketStore.get(key);
  if (!bucket) {
    bucket = {
      realm,
      kind,
      cooldownUntilMs: 0,
      lastStatus: null,
      lastUpdatedAt: null,
      rules: [],
    };
    bucketStore.set(key, bucket);
  }
  return bucket;
}

function parseTriples(raw: string | undefined): Array<[number, number, number]> {
  if (!raw) return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [a, b, c] = part.split(':').map((num) => Number(num.trim()));
      return [
        Number.isFinite(a) ? a : 0,
        Number.isFinite(b) ? b : 0,
        Number.isFinite(c) ? c : 0,
      ] as [number, number, number];
    });
}

function normalizeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === 'string') out[key.toLowerCase()] = value;
  }
  return out;
}

/**
 * Parse GGG Trade2 `x-rate-limit-*` and `retry-after` headers into rule states.
 */
export function parseTrade2RateLimitHeaders(
  headers: Record<string, string> | undefined,
  status: number,
  nowMs = Date.now(),
): {
  rules: Trade2RateLimitRuleState[];
  cooldownUntilMs: number;
  retryAfterSec: number;
} {
  const normalized = normalizeHeaders(headers);
  const rulesHeader = (normalized['x-rate-limit-rules'] ?? '').toLowerCase();
  const limitRaw =
    normalized['x-rate-limit-ip'] ??
    (rulesHeader.includes('account') ? normalized['x-rate-limit-account'] : undefined);
  const stateRaw =
    normalized['x-rate-limit-ip-state'] ??
    (rulesHeader.includes('account') ? normalized['x-rate-limit-account-state'] : undefined);

  const limits = parseTriples(limitRaw);
  const states = parseTriples(stateRaw);
  const rules: Trade2RateLimitRuleState[] = [];
  let cooldownUntilMs = 0;

  for (let i = 0; i < limits.length; i += 1) {
    const [maxHits, windowSec, penaltySec] = limits[i];
    const matchedState =
      states.find((s) => s[1] === windowSec) ??
      states[i] ??
      ([0, windowSec, 0] as [number, number, number]);
    const [currentHits, , activePenaltySec] = matchedState;
    const remaining = Math.max(0, maxHits - currentHits);
    rules.push({
      maxHits,
      windowSec,
      penaltySec,
      currentHits,
      activePenaltySec,
      remaining,
    });
    if (activePenaltySec > 0) {
      cooldownUntilMs = Math.max(cooldownUntilMs, nowMs + activePenaltySec * 1000);
    } else if (remaining <= 0 && windowSec > 0) {
      // Proactive pacing so the next call does not trigger a longer GGG IP penalty.
      cooldownUntilMs = Math.max(cooldownUntilMs, nowMs + windowSec * 1000);
    }
  }

  const retryAfterRaw = Number(normalized['retry-after'] ?? '');
  let retryAfterSec = Number.isFinite(retryAfterRaw) && retryAfterRaw > 0 ? Math.ceil(retryAfterRaw) : 0;
  if (status === 429 && retryAfterSec === 0 && cooldownUntilMs <= nowMs) {
    retryAfterSec = 10;
  }
  if (retryAfterSec > 0) {
    cooldownUntilMs = Math.max(cooldownUntilMs, nowMs + retryAfterSec * 1000);
  }

  return {
    rules,
    cooldownUntilMs,
    retryAfterSec: cooldownUntilMs > nowMs ? Math.ceil((cooldownUntilMs - nowMs) / 1000) : 0,
  };
}

function buildRealmStatus(realm: Trade2Realm, nowMs = Date.now()): Trade2RateLimitStatus {
  const search = getOrCreateBucket(realm, 'search');
  const fetchBucket = getOrCreateBucket(realm, 'fetch');
  const all = [search, fetchBucket];
  const cooldownUntilMs = Math.max(search.cooldownUntilMs, fetchBucket.cooldownUntilMs);
  const cooldownRemainingSec = cooldownUntilMs > nowMs ? Math.ceil((cooldownUntilMs - nowMs) / 1000) : 0;
  const rules = all.flatMap((b) => b.rules);
  const minRemaining = rules.length > 0 ? Math.min(...rules.map((r) => r.remaining)) : null;
  const latest = all.reduce<BucketRecord | null>((acc, cur) => {
    if (!cur.lastUpdatedAt) return acc;
    if (!acc || !acc.lastUpdatedAt || cur.lastUpdatedAt > acc.lastUpdatedAt) return cur;
    return acc;
  }, null);

  return {
    realm,
    inCooldown: cooldownRemainingSec > 0,
    cooldownUntilMs,
    cooldownRemainingSec,
    nearLimit: minRemaining !== null && minRemaining <= 2,
    minRemaining,
    lastStatus: latest?.lastStatus ?? null,
    lastUpdatedAt: latest?.lastUpdatedAt ?? null,
    rules,
  };
}

function notifyListeners(realm: Trade2Realm): void {
  if (listeners.size === 0) return;
  const snapshot = buildRealmStatus(realm);
  for (const listener of listeners) {
    try {
      listener(snapshot);
    } catch {
      // Ignore subscriber errors.
    }
  }
}

export function getTrade2RateLimitStatus(realm: Trade2Realm = 'kakao', nowMs = Date.now()): Trade2RateLimitStatus {
  return buildRealmStatus(realm, nowMs);
}

export function subscribeTrade2RateLimit(
  listener: (status: Trade2RateLimitStatus) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetTrade2RateLimitForTests(): void {
  bucketStore.clear();
  listeners.clear();
}

export function buildTrade2BrowserUrl(
  league: string,
  query: Trade2SearchQuery | object,
  realm: Trade2Realm = 'kakao',
  searchId?: string,
): string {
  const { webBase } = REALM_HOSTS[realm];
  const encodedLeague = encodeURIComponent(league);
  if (searchId) {
    return `${webBase}/${encodedLeague}/${encodeURIComponent(searchId)}`;
  }
  return `${webBase}/${encodedLeague}?q=${encodeURIComponent(JSON.stringify(query))}`;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseApiErrorMessage(body: string, status: number): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    if (parsed?.error?.message) return parsed.error.message;
  } catch {
    // Non-JSON response body.
  }
  return `공식 거래소 API 요청 실패 (HTTP ${status})`;
}

async function performTrade2Request(
  realm: Trade2Realm,
  kind: Trade2EndpointKind,
  url: string,
  method: 'GET' | 'POST',
  body: string | undefined,
  browserUrl: string,
  options: Trade2ClientOptions,
): Promise<Trade2ApiResult<TradeApiBridgeResponse>> {
  const fetcher = options.fetcher;
  if (!fetcher && !isTauriRuntime()) {
    return {
      ok: false,
      desktopRequired: true,
      error: '실시간 공식 거래소 API 조회는 데스크톱 앱(Windows/macOS)에서만 동작합니다. 아래 버튼으로 공식 거래소를 여세요.',
      browserUrl,
      rateLimit: buildRealmStatus(realm),
    };
  }

  const bucket = getOrCreateBucket(realm, kind);
  const now = Date.now();
  if (bucket.cooldownUntilMs > now) {
    const waitMs = bucket.cooldownUntilMs - now;
    if (options.waitForCooldown && waitMs <= (options.maxWaitMs ?? 15_000)) {
      await sleepWithAbort(waitMs, options.signal);
    } else {
      const retryAfterSec = Math.ceil(waitMs / 1000);
      return {
        ok: false,
        rateLimited: true,
        status: 429,
        retryAfterSec,
        error: `공식 거래소 요청 제한 대기 중 (${retryAfterSec}초 후 재시도 가능)`,
        browserUrl,
        rateLimit: buildRealmStatus(realm),
      };
    }
  }

  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const invokeFetch = fetcher ?? fetchOfficialTradeApi;
  let response: TradeApiBridgeResponse;
  try {
    response = await invokeFetch(url, method, body);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      browserUrl,
      rateLimit: buildRealmStatus(realm),
    };
  }

  const afterMs = Date.now();
  const parsedLimit = parseTrade2RateLimitHeaders(response.headers, response.status, afterMs);
  bucket.lastStatus = response.status;
  bucket.lastUpdatedAt = afterMs;
  if (parsedLimit.rules.length > 0) bucket.rules = parsedLimit.rules;
  if (parsedLimit.cooldownUntilMs > afterMs) {
    bucket.cooldownUntilMs = Math.max(bucket.cooldownUntilMs, parsedLimit.cooldownUntilMs);
  } else if (response.status >= 200 && response.status < 300) {
    bucket.cooldownUntilMs = 0;
  }
  notifyListeners(realm);

  const rateLimit = buildRealmStatus(realm, afterMs);

  if (response.status === 429) {
    const retrySec = Math.max(1, parsedLimit.retryAfterSec || rateLimit.cooldownRemainingSec || 10);
    return {
      ok: false,
      rateLimited: true,
      status: 429,
      retryAfterSec: retrySec,
      error: `거래소 요청 한도(429)에 도달했습니다. ${retrySec}초 후 다시 시도하세요.`,
      browserUrl,
      rateLimit,
    };
  }

  if (response.status < 200 || response.status >= 300) {
    return {
      ok: false,
      status: response.status,
      error: parseApiErrorMessage(response.body, response.status),
      browserUrl,
      rateLimit,
    };
  }

  return {
    ok: true,
    data: response,
    status: response.status,
    browserUrl,
    rateLimit,
  };
}

function parseApiErrorCode(body: string): number | null {
  try {
    const parsed = JSON.parse(body) as { error?: { code?: number } };
    return typeof parsed?.error?.code === 'number' ? parsed.error.code : null;
  } catch {
    return null;
  }
}

/**
 * Simplify a Trade2 search query that exceeded GGG's anonymous complexity cap (error code 2):
 * converts `type: 'weight'` to anonymous-safe `type: 'count'` and caps filters to top 4.
 */
function simplifyQueryForAnonymousLimit(query: Trade2SearchQuery): Trade2SearchQuery | null {
  const stats = Array.isArray(query.query?.stats)
    ? (query.query.stats as Array<{
        type?: string;
        value?: { min?: number };
        filters?: Array<{ id?: string; value?: { min?: number; weight?: number }; disabled?: boolean }>;
      }>)
    : null;
  if (!stats?.length) return null;

  let changed = false;
  const nextStats = stats.map((group) => {
    const enabled = (group.filters ?? []).filter((f) => f && f.id && !f.disabled);
    if (group.type === 'weight') {
      changed = true;
      const top = [...enabled]
        .sort((a, b) => Number(b.value?.weight ?? 0) - Number(a.value?.weight ?? 0))
        .slice(0, 4);
      return {
        type: 'count',
        value: { min: Math.max(1, Math.min(2, top.length)) },
        filters: top.map((f) => ({
          id: f.id,
          value: f.value?.min !== undefined ? { min: f.value.min } : {},
          disabled: false,
        })),
      };
    }
    if (enabled.length > 4) {
      changed = true;
      return {
        ...group,
        ...(group.type === 'count' ? { value: { min: Math.max(1, Math.min(group.value?.min ?? 2, 4)) } } : {}),
        filters: enabled.slice(0, 4),
      };
    }
    return group;
  });
  if (!changed) return null;
  return {
    ...query,
    query: {
      ...query.query,
      stats: nextStats,
    },
  };
}

export async function searchTrade2(
  league: string,
  query: Trade2SearchQuery,
  options: Trade2ClientOptions = {},
): Promise<Trade2ApiResult<Trade2SearchResponseData>> {
  const realm = options.realm ?? 'kakao';
  let activeQuery: Trade2SearchQuery = {
    query: query.query,
    sort: query.sort ?? { price: 'asc' },
  };
  const browserUrl = buildTrade2BrowserUrl(league, activeQuery, realm);
  const url = `${REALM_HOSTS[realm].apiBase}/search/poe2/${encodeURIComponent(league)}`;
  let rawResult = await performTrade2Request(
    realm,
    'search',
    url,
    'POST',
    JSON.stringify(activeQuery),
    browserUrl,
    options,
  );
  if (!rawResult.ok && rawResult.status === 400) {
    const simplified = simplifyQueryForAnonymousLimit(activeQuery);
    const looksTooComplex =
      /복잡|complex/i.test(rawResult.error) ||
      parseApiErrorCode(rawResult.error) === 2;
    if (simplified && looksTooComplex) {
      activeQuery = simplified;
      rawResult = await performTrade2Request(
        realm,
        'search',
        url,
        'POST',
        JSON.stringify(activeQuery),
        browserUrl,
        options,
      );
    }
  }
  if (!rawResult.ok) return rawResult;

  try {
    const parsed = JSON.parse(rawResult.data.body) as Partial<Trade2SearchResponseData>;
    if (!parsed || typeof parsed.id !== 'string' || !Array.isArray(parsed.result)) {
      return {
        ok: false,
        status: rawResult.status,
        error: '거래소 검색 응답 형식이 올바르지 않습니다.',
        browserUrl,
        rateLimit: rawResult.rateLimit,
      };
    }
    const data: Trade2SearchResponseData = {
      id: parsed.id,
      result: parsed.result.filter((id): id is string => typeof id === 'string'),
      total: typeof parsed.total === 'number' ? parsed.total : parsed.result.length,
      complexity: parsed.complexity,
      inexact: parsed.inexact,
    };
    return {
      ok: true,
      data,
      status: rawResult.status,
      browserUrl: buildTrade2BrowserUrl(league, activeQuery, realm, data.id),
      rateLimit: rawResult.rateLimit,
    };
  } catch {
    return {
      ok: false,
      status: rawResult.status,
      error: '거래소 검색 JSON을 해석하지 못했습니다.',
      browserUrl,
      rateLimit: rawResult.rateLimit,
    };
  }
}

export async function fetchTrade2Listings(
  ids: readonly string[],
  searchId: string,
  options: Trade2ClientOptions & { league?: string } = {},
): Promise<Trade2ApiResult<Trade2ApiListingEntry[]>> {
  const realm = options.realm ?? 'kakao';
  const batch = ids.filter(Boolean).slice(0, 10);
  const browserUrl = options.league
    ? buildTrade2BrowserUrl(options.league, {}, realm, searchId)
    : `${REALM_HOSTS[realm].webBase}`;
  if (batch.length === 0) {
    return {
      ok: true,
      data: [],
      status: 200,
      browserUrl,
      rateLimit: buildRealmStatus(realm),
    };
  }

  const url = `${REALM_HOSTS[realm].apiBase}/fetch/${batch.map(encodeURIComponent).join(',')}?query=${encodeURIComponent(searchId)}`;
  const rawResult = await performTrade2Request(realm, 'fetch', url, 'GET', undefined, browserUrl, options);
  if (!rawResult.ok) return rawResult;

  try {
    const parsed = JSON.parse(rawResult.data.body) as { result?: unknown };
    const entries = Array.isArray(parsed?.result)
      ? parsed.result.filter((row): row is Trade2ApiListingEntry => Boolean(row && typeof row === 'object' && 'id' in row))
      : [];
    return {
      ok: true,
      data: entries,
      status: rawResult.status,
      browserUrl,
      rateLimit: rawResult.rateLimit,
    };
  } catch {
    return {
      ok: false,
      status: rawResult.status,
      error: '거래소 매물 상세 JSON을 해석하지 못했습니다.',
      browserUrl,
      rateLimit: rawResult.rateLimit,
    };
  }
}

const QUERY_CACHE_TTL_MS = 60_000;
const QUERY_CACHE_MAX_ENTRIES = 24;

interface CachedSearchEntry {
  expiresAt: number;
  browserUrl: string;
  data: Trade2SearchAndFetchData;
}

const searchQueryCache = new Map<string, CachedSearchEntry>();

export function clearTrade2QueryCacheForTests(): void {
  searchQueryCache.clear();
}

export async function searchAndFetchTrade2Listings(
  league: string,
  query: Trade2SearchQuery,
  options: Trade2SearchAndFetchOptions = {},
): Promise<Trade2ApiResult<Trade2SearchAndFetchData>> {
  const realm = options.realm ?? 'kakao';
  const maxResults = Math.max(1, Math.min(20, Math.floor(options.maxResults ?? 10)));
  const cacheKey = `${realm}::${league}::${maxResults}::${JSON.stringify(query)}`;

  if (!options.bypassCache && !options.fetcher) {
    const hit = searchQueryCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return {
        ok: true,
        data: { ...hit.data, cached: true },
        status: 200,
        browserUrl: hit.browserUrl,
        rateLimit: buildRealmStatus(realm),
      };
    }
    if (hit) searchQueryCache.delete(cacheKey);
  }

  const searchRes = await searchTrade2(league, query, options);
  if (!searchRes.ok) return searchRes;

  const targetIds = searchRes.data.result.slice(0, maxResults);
  const entries: Trade2ApiListingEntry[] = [];
  let lastRateLimit = searchRes.rateLimit;

  for (let offset = 0; offset < targetIds.length; offset += 10) {
    const chunk = targetIds.slice(offset, offset + 10);
    const fetchRes = await fetchTrade2Listings(chunk, searchRes.data.id, {
      ...options,
      realm,
      league,
    });
    if (!fetchRes.ok) {
      if (entries.length > 0) {
        return {
          ok: true,
          data: {
            searchId: searchRes.data.id,
            total: searchRes.data.total,
            entries,
            fetchedAt: new Date().toISOString(),
          },
          status: 200,
          browserUrl: searchRes.browserUrl,
          rateLimit: fetchRes.rateLimit,
        };
      }
      return fetchRes;
    }
    entries.push(...fetchRes.data);
    lastRateLimit = fetchRes.rateLimit;
  }

  const resultData: Trade2SearchAndFetchData = {
    searchId: searchRes.data.id,
    total: searchRes.data.total,
    entries,
    fetchedAt: new Date().toISOString(),
    cached: false,
  };

  if (!options.fetcher) {
    if (searchQueryCache.size >= QUERY_CACHE_MAX_ENTRIES) {
      const oldestKey = searchQueryCache.keys().next().value;
      if (oldestKey) searchQueryCache.delete(oldestKey);
    }
    searchQueryCache.set(cacheKey, {
      expiresAt: Date.now() + QUERY_CACHE_TTL_MS,
      browserUrl: searchRes.browserUrl,
      data: resultData,
    });
  }

  return {
    ok: true,
    data: resultData,
    status: 200,
    browserUrl: searchRes.browserUrl,
    rateLimit: lastRateLimit,
  };
}
