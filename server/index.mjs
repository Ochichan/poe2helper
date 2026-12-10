import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createSquadDb, DEFAULT_SQUAD_ID } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIST_DIR = path.resolve(__dirname, '..', 'dist');
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_POBB_PROXY_BYTES = 1024 * 1024;
const MARKET_CACHE_TTL_MS = 10 * 60 * 1000;
const POE_NINJA_UNIQUE_CATEGORIES = ['UniqueArmour', 'UniqueWeapon', 'UniqueAccessory', 'UniqueJewel'];
const POE2SCOUT_UNIQUE_CATEGORIES = ['armour', 'weapon', 'accessory'];

function toPositiveFinite(raw) {
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function firstNonEmptyLower(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' && typeof candidate !== 'number') continue;
    const trimmed = String(candidate).trim().toLowerCase();
    if (trimmed) return trimmed;
  }
  return '';
}

function recordMinPositivePrice(target, name, rawPrice) {
  const rounded = Math.round(rawPrice * 10) / 10;
  if (!Number.isFinite(rounded) || rounded <= 0) return;
  const prev = target[name];
  target[name] = prev === undefined ? rounded : Math.min(prev, rounded);
}

function addPositiveCount(target, name, count) {
  if (count === null) return;
  target[name] = (target[name] ?? 0) + count;
}

function mergeUniqueCategoryResult(priceExByName, listingCountByName, parsed) {
  for (const [name, price] of Object.entries(parsed.priceExByName)) {
    recordMinPositivePrice(priceExByName, name, price);
  }
  for (const [name, count] of Object.entries(parsed.listingCountByName)) {
    addPositiveCount(listingCountByName, name, toPositiveFinite(count));
  }
}

function parsePoeNinjaUniqueEconomy(json, fallbackDivineExRate) {
  const priceExByName = {};
  const listingCountByName = {};
  const fallbackRate = toPositiveFinite(fallbackDivineExRate);
  let divineExRate = fallbackRate;

  if (!json || typeof json !== 'object' || !Array.isArray(json.lines)) {
    return { priceExByName, listingCountByName, divineExRate };
  }

  const corePrimary = String(json.core?.primary ?? '').trim().toLowerCase();
  const rateExalted = toPositiveFinite(json.core?.rates?.exalted);
  let exaltedPerPrimary = null;

  if (corePrimary === 'exalted') {
    exaltedPerPrimary = 1;
  } else if (rateExalted !== null) {
    exaltedPerPrimary = rateExalted;
    if (corePrimary === 'divine') {
      divineExRate = rateExalted;
    }
  } else if (corePrimary === 'divine' && fallbackRate !== null) {
    exaltedPerPrimary = fallbackRate;
    divineExRate = fallbackRate;
  } else if (fallbackRate !== null) {
    exaltedPerPrimary = fallbackRate;
  }

  const effectiveDivineRate = divineExRate ?? fallbackRate;

  for (const row of json.lines) {
    if (!row || typeof row !== 'object') continue;
    const name = firstNonEmptyLower(row.name, row.detailsId, row.id);
    if (!name) continue;

    const primaryVal = toPositiveFinite(row.primaryValue);
    const exaltedVal = toPositiveFinite(row.exaltedValue);
    const divineVal = toPositiveFinite(row.divineValue);

    let priceEx = null;
    if (primaryVal !== null && exaltedPerPrimary !== null) {
      priceEx = primaryVal * exaltedPerPrimary;
    } else if (exaltedVal !== null) {
      priceEx = exaltedVal;
    } else if (divineVal !== null && effectiveDivineRate !== null) {
      priceEx = divineVal * effectiveDivineRate;
    }

    if (priceEx !== null) {
      recordMinPositivePrice(priceExByName, name, priceEx);
    }

    const count =
      toPositiveFinite(row.count) ??
      toPositiveFinite(row.listingCount) ??
      toPositiveFinite(row.volumePrimaryValue);
    addPositiveCount(listingCountByName, name, count);
  }

  return { priceExByName, listingCountByName, divineExRate };
}

function parsePoe2ScoutUniqueEconomy(json) {
  const priceExByName = {};
  const listingCountByName = {};
  if (!json || typeof json !== 'object' || !Array.isArray(json.items)) {
    return { priceExByName, listingCountByName };
  }

  for (const row of json.items) {
    if (!row || typeof row !== 'object') continue;
    const name = firstNonEmptyLower(row.name, row.text, row.apiId);
    if (!name) continue;

    const price = toPositiveFinite(row.currentPrice);
    if (price !== null) {
      recordMinPositivePrice(priceExByName, name, price);
    }

    const count =
      toPositiveFinite(row.quantity) ??
      toPositiveFinite(row.listingCount) ??
      toPositiveFinite(row.count);
    addPositiveCount(listingCountByName, name, count);
  }

  return { priceExByName, listingCountByName };
}

function collectNormalizedPositiveEntries(record) {
  if (!record || typeof record !== 'object') return [];
  const merged = new Map();
  for (const [rawKey, rawVal] of Object.entries(record)) {
    const key = rawKey.trim().toLowerCase();
    const val = toPositiveFinite(rawVal);
    if (!key || val === null) continue;
    const prev = merged.get(key);
    merged.set(key, prev === undefined ? val : Math.max(prev, val));
  }
  return [...merged.entries()];
}

function extractPopularUniqueNames(priceExByName, listingCountByName, topFraction = 0.2) {
  const rawFraction = Number.isFinite(topFraction) ? topFraction : 0.2;
  const clampedFraction = Math.min(0.5, Math.max(0.05, rawFraction));
  const countEntries = collectNormalizedPositiveEntries(listingCountByName);
  const entries = countEntries.length >= 3 ? countEntries : collectNormalizedPositiveEntries(priceExByName);
  if (entries.length === 0) return [];

  entries.sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });

  const takeCount = Math.max(1, Math.ceil(entries.length * clampedFraction));
  return [...new Set(entries.slice(0, takeCount).map(([name]) => name))];
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const FALLBACK_MARKET_RATES = {
  league: 'Conquerors of Wraeclast',
  source: 'poe.ninja · poe2scout 공개 API (10분 캐시)',
  updatedAt: new Date().toISOString(),
  items: [
    { id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 112, change24h: 4.2, volumeLevel: '높음', trend: [101, 98, 105, 103, 109, 107, 112], category: 'currency' },
    { id: 'annul', nameKo: '소멸의 오브', nameEn: 'Orb of Annulment', priceEx: 38, change24h: 6.5, volumeLevel: '높음', trend: [33, 35, 32, 34, 37, 36, 38], category: 'currency' },
    { id: 'chaos', nameKo: '카오스 오브', nameEn: 'Chaos Orb', priceEx: 14.5, change24h: -1.8, volumeLevel: '높음', trend: [15.4, 15.8, 15.1, 14.7, 15.0, 14.8, 14.5], category: 'currency' },
    { id: 'chance', nameKo: '기회의 오브', nameEn: 'Orb of Chance', priceEx: 7.2, change24h: 2.1, volumeLevel: '높음', trend: [7.0, 6.7, 6.9, 7.3, 7.0, 7.1, 7.2], category: 'currency' },
    { id: 'vaal', nameKo: '바알 오브', nameEn: 'Vaal Orb', priceEx: 2.4, change24h: -4.0, volumeLevel: '높음', trend: [2.7, 2.9, 2.6, 2.5, 2.6, 2.5, 2.4], category: 'currency' },
    { id: 'crimson-iron', nameKo: '진홍빛 철 (무기 각인)', nameEn: 'Crimson Iron', priceEx: 34, change24h: 18.5, volumeLevel: '높음', trend: [23, 25, 24, 29, 28, 33, 34], category: 'conquest' },
    { id: 'scarlet-hide', nameKo: '주홍빛 가죽 (방어구 각인)', nameEn: 'Scarlet Hide', priceEx: 21, change24h: 9.4, volumeLevel: '높음', trend: [18, 17, 19, 18.5, 20.5, 19.5, 21], category: 'conquest' },
    { id: 'vermilion-gold', nameKo: '주사빛 황금 (장신구 각인)', nameEn: 'Vermilion Gold', priceEx: 28, change24h: 12.0, volumeLevel: '보통', trend: [22, 24, 23, 25, 27, 26, 28], category: 'conquest' },
    { id: 'vial-komaki', nameKo: '코마키의 피의 약병 (공격·치명)', nameEn: 'Bloodvial of Komaki', priceEx: 58, change24h: 15.2, volumeLevel: '보통', trend: [46, 44, 50, 48, 55, 53, 58], category: 'conquest' },
    { id: 'vial-eldra', nameKo: '엘드라의 피의 약병 (원소·주문)', nameEn: 'Bloodvial of Eldra', priceEx: 46, change24h: 6.8, volumeLevel: '보통', trend: [41, 43, 40, 42, 45, 44, 46], category: 'conquest' },
    { id: 'vial-rithva', nameKo: '리스바의 피의 약병 (생존·카오스)', nameEn: 'Bloodvial of Rithva', priceEx: 39, change24h: -3.1, volumeLevel: '보통', trend: [41, 43, 40, 42, 40, 39.8, 39], category: 'conquest' },
    { id: 'sc-azcapa', nameKo: '아즈카파 영혼 핵 (희귀도·정신력)', nameEn: 'Soul Core of Azcapa', priceEx: 168, change24h: 8.4, volumeLevel: '보통', trend: [148, 144, 155, 151, 162, 160, 168], category: 'essence_rune' },
    { id: 'sc-cita', nameKo: '시타쿠알로틀 영혼 핵 (모든 저항)', nameEn: 'Soul Core of Citaqualotl', priceEx: 44, change24h: 3.2, volumeLevel: '높음', trend: [40, 42, 39, 41, 43, 42, 44], category: 'essence_rune' },
    { id: 'ess-haste', nameKo: '상급 가속의 에센스', nameEn: 'Greater Essence of Haste', priceEx: 85, change24h: 11.2, volumeLevel: '보통', trend: [71, 74, 72, 79, 77, 83, 85], category: 'essence_rune' },
    { id: 'ess-ruin', nameKo: '상급 파멸의 에센스', nameEn: 'Greater Essence of Ruin', priceEx: 52, change24h: -2.4, volumeLevel: '보통', trend: [54, 56, 53, 55, 52.5, 53, 52], category: 'essence_rune' },
    { id: 'omen-whittling', nameKo: '깎아내기의 징조 (크래프팅)', nameEn: 'Omen of Whittling', priceEx: 420, change24h: 9.1, volumeLevel: '낮음', trend: [375, 362, 390, 384, 412, 405, 420], category: 'omen_frag' },
    { id: 'omen-sinistral', nameKo: '좌측 소멸의 징조', nameEn: 'Omen of Sinistral Annulment', priceEx: 295, change24h: 5.4, volumeLevel: '낮음', trend: [272, 280, 268, 285, 282, 291, 295], category: 'omen_frag' },
    { id: 'breachstone', nameKo: '균열석 (제슈트 입장)', nameEn: 'Breachstone', priceEx: 64, change24h: -3.5, volumeLevel: '높음', trend: [68, 71, 66, 69, 65, 66, 64], category: 'omen_frag' },
    { id: 'audience-king', nameKo: '왕과의 알현 (의식 초대장)', nameEn: 'An Audience with the King', priceEx: 310, change24h: 7.2, volumeLevel: '보통', trend: [282, 276, 294, 288, 304, 299, 310], category: 'omen_frag' },
    { id: 'uniq-astramentis', nameKo: '아스트라멘티스 (스텔라 목걸이)', nameEn: 'Astramentis', priceEx: 2450, change24h: 2.8, volumeLevel: '낮음', trend: [2360, 2410, 2340, 2390, 2440, 2415, 2450], category: 'unique' },
    { id: 'uniq-headhunter', nameKo: '헤드헌터 (중량 허리띠)', nameEn: 'Headhunter', priceEx: 1680, change24h: -1.4, volumeLevel: '보통', trend: [1710, 1745, 1690, 1720, 1675, 1700, 1680], category: 'unique' },
    { id: 'uniq-prism', nameKo: '프리즘 오브 빌리프 (주얼)', nameEn: 'Prism of Belief', priceEx: 520, change24h: 14.0, volumeLevel: '보통', trend: [440, 465, 448, 492, 480, 510, 520], category: 'unique' },
    { id: 'uniq-dreamfrag', nameKo: '꿈의 조각 (사파이어 반지)', nameEn: 'Dream Fragments', priceEx: 890, change24h: -4.2, volumeLevel: '보통', trend: [930, 955, 910, 925, 895, 912, 890], category: 'unique' },
  ],
};

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  });
  res.end(payload);
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('요청 크기가 2MB 제한을 초과했습니다.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('올바른 JSON 요청 본문이 아닙니다.'));
      }
    });
    req.on('error', reject);
  });
}

function getBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

function getClientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket?.remoteAddress || 'unknown';
}

async function readResponseWithByteLimit(resp, maxBytes) {
  const declaredLen = Number(resp.headers.get('content-length') || 0);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    return null;
  }
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const buf = Buffer.from(await resp.arrayBuffer());
    return buf.byteLength > maxBytes ? null : buf;
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock?.();
  }
  return Buffer.concat(chunks, total);
}

function normalizePobbRawUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || /(?:^|\/)\.\.(?:\/|$)|[%\s\\]/.test(trimmed)) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'pobb.in') return null;
  if (parsed.search || parsed.hash || parsed.username || parsed.password || parsed.port) return null;
  const parts = parsed.pathname.split('/').filter(Boolean);
  const segOk = (s) => /^[A-Za-z0-9_-]{1,48}$/.test(s);
  if (parts.length === 2 && parts[1] === 'raw' && segOk(parts[0])) {
    return `https://pobb.in/${parts[0]}/raw`;
  }
  if (parts.length === 4 && parts[0] === 'u' && parts[3] === 'raw' && segOk(parts[1]) && segOk(parts[2])) {
    return `https://pobb.in/u/${parts[1]}/${parts[2]}/raw`;
  }
  return null;
}

function createRateLimiter(disabled) {
  const buckets = new Map();
  return function check(key, limit, windowMs = 60_000) {
    if (disabled) return true;
    const now = Date.now();
    const list = (buckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (list.length >= limit) {
      buckets.set(key, list);
      return false;
    }
    list.push(now);
    buckets.set(key, list);
    if (buckets.size > 4000) {
      for (const [k, v] of buckets) {
        if (v.length === 0 || now - v[v.length - 1] >= windowMs) buckets.delete(k);
      }
    }
    return true;
  };
}

export function createSquadServer(options = {}) {
  const inviteCode =
    options.inviteCode !== undefined
      ? String(options.inviteCode).trim()
      : String(process.env.SQUAD_INVITE_CODE ?? 'wraeclast10').trim();
  const distDir = options.distDir ?? DEFAULT_DIST_DIR;
  const skipExternalFetch = Boolean(options.skipExternalFetch);
  const disableRateLimit = Boolean(options.disableRateLimit);
  const trustProxy = Boolean(
    options.trustProxy ?? (process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true'),
  );
  const store = createSquadDb(options.dbPath, {
    maxUsers: options.maxUsers,
    maxSquadMembers: options.maxSquadMembers,
    minPasswordLength: options.minPasswordLength,
    defaultInviteCode: inviteCode,
  });

  const checkRateLimit = createRateLimiter(disableRateLimit);
  const marketCacheByLeague = new Map();
  const uniqueMarketCacheByLeague = new Map();

  async function tryFetchJson(targetUrl) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const resp = await fetch(targetUrl, {
        method: 'GET',
        headers: { 'User-Agent': 'WraeclastLedger/2.1 (self-hosted companion cache)' },
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      return await resp.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function getMarketRates(league = 'Conquerors of Wraeclast') {
    const cleanLeague = String(league || 'Conquerors of Wraeclast').trim().slice(0, 48);
    const now = Date.now();
    const cached = marketCacheByLeague.get(cleanLeague);
    if (cached && now - cached.fetchedAt < MARKET_CACHE_TTL_MS) {
      return cached.data;
    }

    const ninjaJson = skipExternalFetch
      ? null
      : await tryFetchJson(
          `https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=${encodeURIComponent(cleanLeague)}&type=Currency`,
        );

    let liveSource = null;
    const priceByName = new Map();
    const idAliases = {
      divine: 'divine orb',
      annul: 'orb of annulment',
      chaos: 'chaos orb',
      chance: 'orb of chance',
      vaal: 'vaal orb',
      exalted: 'exalted orb',
    };
    const normalizeKey = (raw) => {
      const cleaned = String(raw || '').trim().toLowerCase();
      return idAliases[cleaned] ?? cleaned;
    };

    if (ninjaJson && Array.isArray(ninjaJson.lines) && ninjaJson.lines.length > 0) {
      liveSource = `poe.ninja 공개 Economy API (${cleanLeague} · 10분 캐시)`;
      const corePrimary = String(ninjaJson.core?.primary ?? '').trim().toLowerCase();
      const rateExalted = Number(ninjaJson.core?.rates?.exalted ?? 0);
      let exaltedPerPrimary = null;
      if (corePrimary === 'exalted') {
        exaltedPerPrimary = 1;
      } else if (Number.isFinite(rateExalted) && rateExalted > 0) {
        exaltedPerPrimary = rateExalted;
      } else {
        for (const line of ninjaJson.lines) {
          const key = normalizeKey(line.currencyTypeName || line.name || line.id);
          const pv = Number(line.primaryValue ?? 0);
          if (key === 'exalted orb' && Number.isFinite(pv) && pv > 0) {
            exaltedPerPrimary = 1 / pv;
            break;
          }
        }
      }
      for (const line of ninjaJson.lines) {
        let valEx = 0;
        if (line.primaryValue !== undefined && line.primaryValue !== null) {
          const pv = Number(line.primaryValue);
          if (!Number.isFinite(pv) || pv <= 0 || exaltedPerPrimary === null) continue;
          valEx = pv * exaltedPerPrimary;
        } else {
          const legacy = Number(line.chaosEquivalent ?? 0);
          if (!Number.isFinite(legacy) || legacy <= 0) continue;
          valEx = legacy;
        }
        const key = normalizeKey(line.currencyTypeName || line.name || line.id);
        if (key) priceByName.set(key, valEx);
        const idKey = normalizeKey(line.id);
        if (idKey && !priceByName.has(idKey)) priceByName.set(idKey, valEx);
      }
      if (corePrimary === 'divine' && exaltedPerPrimary !== null && exaltedPerPrimary > 0) {
        priceByName.set('divine orb', exaltedPerPrimary);
      }
    } else if (!skipExternalFetch) {
      const scoutJson = await tryFetchJson(
        `https://api.poe2scout.com/items/currency/currency?league=${encodeURIComponent(cleanLeague)}`,
      );
      if (scoutJson && Array.isArray(scoutJson.items) && scoutJson.items.length > 0) {
        liveSource = `poe2scout 공개 API (${cleanLeague} · 10분 캐시)`;
        for (const row of scoutJson.items) {
          const val = Number(row.currentPrice ?? 0);
          if (!Number.isFinite(val) || val <= 0) continue;
          const key = normalizeKey(row.text || row.apiId);
          if (key) priceByName.set(key, val);
          const idKey = normalizeKey(row.apiId);
          if (idKey && !priceByName.has(idKey)) priceByName.set(idKey, val);
        }
      }
    }

    let matchedCount = 0;
    const items = FALLBACK_MARKET_RATES.items.map((item) => {
      if (priceByName.size === 0) return item;
      const enLower = normalizeKey(item.nameEn);
      const matched = enLower ? priceByName.get(enLower) : undefined;
      if (matched !== undefined) {
        matchedCount += 1;
        return { ...item, priceEx: Math.round(matched * 10) / 10 };
      }
      return item;
    });

    const isLive = Boolean(liveSource) && matchedCount > 0;
    const merged = {
      league: cleanLeague,
      source: isLive ? liveSource : `오프라인 참고 스냅샷 (${cleanLeague} · API 미응답 시 표시)`,
      updatedAt: new Date().toISOString(),
      isLive,
      items,
    };

    marketCacheByLeague.set(cleanLeague, { fetchedAt: now, data: merged });
    return merged;
  }

  async function getUniqueMarketSnapshot(league = 'Conquerors of Wraeclast') {
    const cleanLeague = (String(league ?? '').trim() || 'Conquerors of Wraeclast').slice(0, 48);
    const cacheKey = cleanLeague.toLowerCase();
    const now = Date.now();
    const cached = uniqueMarketCacheByLeague.get(cacheKey);
    if (cached && now - cached.fetchedAt < MARKET_CACHE_TTL_MS) {
      return cached.data;
    }

    const buildOfflineSnapshot = () => ({
      league: cleanLeague,
      source: '오프라인 시세 미확인',
      updatedAt: new Date().toISOString(),
      isLive: false,
      divineExRate: null,
      priceExByName: {},
      popularUniqueNames: [],
    });

    const cacheSnapshot = (snap) => {
      if (!snap.isLive) return;
      if (uniqueMarketCacheByLeague.size >= 32) {
        const oldestKey = uniqueMarketCacheByLeague.keys().next().value;
        if (oldestKey !== undefined) uniqueMarketCacheByLeague.delete(oldestKey);
      }
      uniqueMarketCacheByLeague.set(cacheKey, { fetchedAt: now, data: snap });
    };

    try {
      if (skipExternalFetch) {
        return buildOfflineSnapshot();
      }

      const encodedLeague = encodeURIComponent(cleanLeague);
      const priceExByName = {};
      const listingCountByName = {};
      const fallbackRates = await getMarketRates(cleanLeague).catch(() => null);
      const fallbackDivine =
        fallbackRates?.items?.find((it) => it.id === 'divine')?.priceEx ??
        FALLBACK_MARKET_RATES.items.find((it) => it.id === 'divine')?.priceEx ??
        112;
      let divineExRate = null;
      let liveSource = '';

      const ninjaResults = await Promise.all(
        POE_NINJA_UNIQUE_CATEGORIES.map((cat) =>
          tryFetchJson(
            `https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=${encodedLeague}&type=${cat}`,
          ),
        ),
      );

      for (const json of ninjaResults) {
        if (!json) continue;
        const parsed = parsePoeNinjaUniqueEconomy(json, fallbackDivine);
        mergeUniqueCategoryResult(priceExByName, listingCountByName, parsed);
        if (parsed.divineExRate !== null) {
          divineExRate = parsed.divineExRate;
        }
      }

      if (Object.keys(priceExByName).length > 0) {
        liveSource = `poe.ninja 공개 Economy API (${cleanLeague} · 10분 캐시)`;
      } else {
        const scoutResults = await Promise.all(
          POE2SCOUT_UNIQUE_CATEGORIES.map((cat) =>
            tryFetchJson(`https://api.poe2scout.com/items/unique/${cat}?league=${encodedLeague}`),
          ),
        );
        for (const json of scoutResults) {
          if (!json) continue;
          mergeUniqueCategoryResult(priceExByName, listingCountByName, parsePoe2ScoutUniqueEconomy(json));
        }
        if (Object.keys(priceExByName).length > 0) {
          liveSource = `poe2scout 공개 API (${cleanLeague} · 10분 캐시)`;
        }
      }

      if (Object.keys(priceExByName).length === 0) {
        return buildOfflineSnapshot();
      }

      const snapshot = {
        league: cleanLeague,
        source: liveSource,
        updatedAt: new Date().toISOString(),
        isLive: true,
        divineExRate,
        priceExByName,
        popularUniqueNames: extractPopularUniqueNames(priceExByName, listingCountByName),
        ...(Object.keys(listingCountByName).length > 0 ? { listingCountByName } : {}),
      };
      cacheSnapshot(snapshot);
      return snapshot;
    } catch {
      return buildOfflineSnapshot();
    }
  }

  const server = http.createServer(async (req, res) => {
    const rawReqPath = (req.url || '/').split('?')[0];
    if (/(?:^|\/)(?:\.\.|%2e%2e)(?:\/|$)/i.test(rawReqPath)) {
      sendJson(res, 403, { error: '허용되지 않은 경로입니다.' });
      return;
    }
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const clientIp = getClientIp(req, trustProxy);

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    try {
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          version: '2.1.0',
          usersCount: store.countUsers(),
          maxUsers: store.maxUsers,
          maxSquadMembers: store.maxSquadMembers,
          inviteRequired: Boolean(inviteCode),
          publicSharesEnabled: true,
        });
        return;
      }

      if (pathname === '/api/market/rates' && method === 'GET') {
        const league = url.searchParams.get('league') || 'Conquerors of Wraeclast';
        const rates = await getMarketRates(league);
        sendJson(res, 200, rates);
        return;
      }

      if (pathname === '/api/market/uniques' && method === 'GET') {
        if (!checkRateLimit(`market:${clientIp}`, 30)) {
          sendJson(res, 429, { error: '시세 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const league = url.searchParams.get('league') || 'Conquerors of Wraeclast';
        const snapshot = await getUniqueMarketSnapshot(league);
        sendJson(res, 200, snapshot);
        return;
      }

      if (pathname === '/api/import/pobb' && method === 'GET') {
        if (!checkRateLimit(`pobb:${clientIp}`, 30)) {
          sendJson(res, 429, { error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const rawTarget = url.searchParams.get('url') || '';
        const normalized = normalizePobbRawUrl(rawTarget);
        if (!normalized) {
          sendJson(res, 400, { error: '유효한 pobb.in /raw URL만 허용됩니다.' });
          return;
        }
        if (skipExternalFetch) {
          sendJson(res, 503, { error: '외부 네트워크 조회가 비활성화된 서버입니다.' });
          return;
        }
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const resp = await fetch(normalized, {
            redirect: 'manual',
            headers: {
              Accept: 'text/plain, */*',
              'User-Agent': 'WraeclastLedger/2.1 (pobb.in build importer)',
            },
            signal: controller.signal,
          });
          if (resp.status < 200 || resp.status >= 300) {
            sendJson(res, 502, { error: `pobb.in 응답 오류 (HTTP ${resp.status})` });
            return;
          }
          const buf = await readResponseWithByteLimit(resp, MAX_POBB_PROXY_BYTES);
          if (!buf) {
            sendJson(res, 413, { error: 'pobb.in 응답 크기가 1MB 제한을 초과했습니다.' });
            return;
          }
          sendJson(res, 200, { code: buf.toString('utf8').trim() });
          return;
        } finally {
          clearTimeout(timeout);
        }
      }

      if (pathname === '/api/share' && method === 'POST') {
        if (!checkRateLimit(`share:${clientIp}`, 20)) {
          sendJson(res, 429, { error: '단축 링크 생성 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const body = await readJsonBody(req);
        const authedUser = store.getUserByToken(getBearerToken(req));
        const share = store.createPublicShare({
          kind: body.kind,
          title: body.title,
          subtitle: body.subtitle,
          authorName: authedUser?.displayName || body.authorName || '익명 유배자',
          payload: body.payload,
        });
        sendJson(res, 201, { id: share.id, path: `/b/${share.id}`, share });
        return;
      }

      const publicShareMatch = pathname.match(/^\/api\/share\/([^/]+)$/);
      if (publicShareMatch && method === 'GET') {
        const share = store.getPublicShare(decodeURIComponent(publicShareMatch[1]));
        if (!share) {
          sendJson(res, 404, { error: '존재하지 않거나 만료된 공유 링크입니다.' });
          return;
        }
        sendJson(res, 200, { share });
        return;
      }

      if (pathname === '/api/shares' && method === 'GET') {
        const kind = url.searchParams.get('kind') || undefined;
        const limit = url.searchParams.get('limit') || 30;
        sendJson(res, 200, { shares: store.listPublicShares(kind, limit) });
        return;
      }

      if (pathname === '/api/auth/register' && method === 'POST') {
        if (!checkRateLimit(`auth:${clientIp}`, 30)) {
          sendJson(res, 429, { error: '인증 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const body = await readJsonBody(req);
        const submittedCode = String(body.inviteCode || '').trim();
        let targetSquadId = DEFAULT_SQUAD_ID;
        if (submittedCode) {
          const matchedSquad = store.findSquadByInviteCode(submittedCode);
          if (matchedSquad) {
            targetSquadId = matchedSquad.id;
          } else if (inviteCode && submittedCode !== inviteCode) {
            sendJson(res, 403, { error: '파티 초대코드가 올바르지 않습니다.' });
            return;
          } else if (!inviteCode) {
            sendJson(res, 403, { error: '해당 초대코드의 파티 방을 찾을 수 없습니다.' });
            return;
          }
        } else if (inviteCode) {
          sendJson(res, 403, { error: '파티 초대코드가 올바르지 않습니다.' });
          return;
        }
        const result = store.registerUser({ ...body, squadId: targetSquadId });
        sendJson(res, 201, result);
        return;
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
        if (!checkRateLimit(`auth:${clientIp}`, 30)) {
          sendJson(res, 429, { error: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const body = await readJsonBody(req);
        const result = store.loginUser(body);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        store.logoutToken(getBearerToken(req));
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.startsWith('/api/')) {
        const user = store.getUserByToken(getBearerToken(req));
        if (!user) {
          sendJson(res, 401, { error: '로그인이 필요합니다.' });
          return;
        }

        if (pathname === '/api/auth/me' && method === 'GET') {
          sendJson(res, 200, { user, squad: store.getSquadInfo(user.squadId) });
          return;
        }

        if (pathname === '/api/profile' && method === 'PUT') {
          const body = await readJsonBody(req);
          const updated = store.updateProfile(user.id, body);
          sendJson(res, 200, { user: updated });
          return;
        }

        if (pathname === '/api/datasets' && method === 'GET') {
          sendJson(res, 200, { datasets: store.listDatasets(user.id) });
          return;
        }

        if (pathname === '/api/datasets' && method === 'POST') {
          const body = await readJsonBody(req);
          const dataset = store.createDataset(user.id, body);
          sendJson(res, 201, { dataset });
          return;
        }

        const dsMatch = pathname.match(/^\/api\/datasets\/([^/]+)$/);
        if (dsMatch) {
          const dsId = decodeURIComponent(dsMatch[1]);
          if (method === 'PUT') {
            const body = await readJsonBody(req);
            const dataset = store.saveDataset(user.id, dsId, body);
            sendJson(res, 200, { dataset });
            return;
          }
          if (method === 'DELETE') {
            const result = store.deleteDataset(user.id, dsId);
            sendJson(res, 200, result);
            return;
          }
        }

        if (pathname === '/api/squad/info' && method === 'GET') {
          sendJson(res, 200, { squad: store.getSquadInfo(user.squadId) });
          return;
        }

        if (pathname === '/api/squad/rooms' && method === 'POST') {
          const body = await readJsonBody(req);
          const squad = store.createSquadRoom(user.id, body);
          sendJson(res, 201, { squad });
          return;
        }

        if (pathname === '/api/squad/join' && method === 'POST') {
          const body = await readJsonBody(req);
          const squad = store.joinSquadRoom(user.id, body.inviteCode);
          sendJson(res, 200, { squad });
          return;
        }

        if (pathname === '/api/squad/members' && method === 'GET') {
          const squad = store.getSquadInfo(user.squadId);
          sendJson(res, 200, {
            members: store.listSquadMembers(user.squadId),
            maxUsers: squad?.maxMembers ?? store.maxSquadMembers,
            squad,
          });
          return;
        }

        if (pathname === '/api/squad/shared' && method === 'GET') {
          const kind = url.searchParams.get('kind') || undefined;
          sendJson(res, 200, { items: store.listSharedItems(kind, user.squadId) });
          return;
        }

        if (pathname === '/api/squad/shared' && method === 'POST') {
          const body = await readJsonBody(req);
          const item = store.createSharedItem(user, body);
          sendJson(res, 201, { item });
          return;
        }

        const shMatch = pathname.match(/^\/api\/squad\/shared\/([^/]+)$/);
        if (shMatch && method === 'DELETE') {
          const result = store.deleteSharedItem(user.id, decodeURIComponent(shMatch[1]));
          sendJson(res, 200, result);
          return;
        }

        sendJson(res, 404, { error: '요청한 API 경로를 찾을 수 없습니다.' });
        return;
      }

      const resolvedDist = path.resolve(distDir);
      let decodedPath = '/';
      try {
        decodedPath = decodeURIComponent(pathname);
      } catch {
        decodedPath = '/';
      }
      const rel = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
      let filePath = path.resolve(resolvedDist, rel);
      if (!filePath.startsWith(resolvedDist + path.sep) && filePath !== resolvedDist) {
        sendJson(res, 403, { error: '허용되지 않은 경로입니다.' });
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(resolvedDist, 'index.html');
      }
      if (!fs.existsSync(filePath)) {
        const shortShareMatch = pathname.match(/^\/b\/([A-Za-z0-9_-]{4,32})\/?$/);
        if (shortShareMatch) {
          const share = store.getPublicShare(shortShareMatch[1]);
          if (share) {
            const snippet = String(share.payload?.code || share.payload?.regex || '').slice(0, 4000);
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(
              `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${escapeHtml(share.title)} — 레이클라스트 수첩</title></head><body><h1>${escapeHtml(share.title)}</h1><p>${escapeHtml(share.subtitle)} (${escapeHtml(share.authorName)})</p><pre>${escapeHtml(snippet)}</pre></body></html>`,
            );
            return;
          }
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('프론트엔드 빌드 파일(dist/index.html)이 없습니다. npm run build를 먼저 실행하세요.');
        return;
      }
      const ext = path.extname(filePath);
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const compressible = ext === '.json' || ext === '.js' || ext === '.mjs' || ext === '.css' || ext === '.html' || ext === '.svg';
      const acceptsGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
      const headers = { 'Content-Type': contentType };
      if (pathname.startsWith('/data/') || pathname.startsWith('/assets/')) {
        headers['Cache-Control'] = 'public, max-age=3600';
      }
      if (compressible && acceptsGzip) {
        headers['Content-Encoding'] = 'gzip';
        headers['Vary'] = 'Accept-Encoding';
        res.writeHead(200, headers);
        fs.createReadStream(filePath).pipe(zlib.createGzip({ level: 6 })).pipe(res);
      } else {
        res.writeHead(200, headers);
        fs.createReadStream(filePath).pipe(res);
      }
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  return { server, store };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '127.0.0.1';
  const { server, store } = createSquadServer();
  const inviteLabel = process.env.SQUAD_INVITE_CODE === '' ? 'open (no invite required)' : process.env.SQUAD_INVITE_CODE || 'wraeclast10';
  const maxLabel = store.maxUsers > 0 ? `${store.maxUsers} users` : 'unlimited users';
  const roomLabel = store.maxSquadMembers > 0 ? `${store.maxSquadMembers} per room` : 'unlimited per room';
  server.listen(port, host, () => {
    console.log(`[Wraeclast Ledger Server] listening on http://${host}:${port}`);
    console.log(`[Config] invite=${inviteLabel}, capacity=${maxLabel}, squad=${roomLabel}`);
  });
}
