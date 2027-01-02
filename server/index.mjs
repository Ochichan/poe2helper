import { NINJA_EXTRA_MARKETS, parseNinjaMarketRows, marketReadFailed } from '../src/services/ninjaMarketRows.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createSquadDb, DEFAULT_SQUAD_ID } from './db.mjs';
import { createMarketArchive } from './marketArchive.mjs';
import { createServerPob2Compute } from './pob2Compute.mjs';
import { renderSharePreviewHtml } from './sharePreview.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIST_DIR = path.resolve(__dirname, '..', 'dist');
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_POBB_PROXY_BYTES = 1024 * 1024;
const MARKET_CACHE_TTL_MS = 10 * 60 * 1000;
const OFFLINE_MARKET_CACHE_TTL_MS = 60 * 1000;
const POE_NINJA_EXCHANGE_CATEGORIES = [
  'Currency',
  'Essences',
  'SoulCores',
  'Ritual',
  'Breach',
  'Fragments',
  'Runes',
  'Delirium',
  'Expedition',
  'Abyss',
  'UncutGems',
  'LineageSupportGems',
  'Idols',
];
const POE_NINJA_UNIQUE_CATEGORIES = [
  'UniqueArmours',
  'UniqueWeapons',
  'UniqueAccessories',
  'UniqueJewels',
  'UniqueFlasks',
  'UniqueCharms',
];
const POE2SCOUT_EXTRA_CURRENCY_CATEGORIES = [
  'essences',
  'ultimatum',
  'ritual',
  'breach',
  'fragments',
  'runes',
  'delirium',
  'expedition',
  'abyss',
  'uncutgems',
  'lineagesupportgems',
  'idol',
  'verisium',
  'vaal',
  'incursion',
  'vaultkeys',
];
const POE2SCOUT_UNIQUE_CATEGORIES = ['armour', 'weapon', 'accessory', 'jewel', 'flask', 'map', 'sanctum'];
const DEFAULT_LEAGUE_OPTIONS = [
  { slug: 'Conquerors of Wraeclast', labelKo: '정복자 리그 1.0', hardcore: false },
  { slug: 'HC Conquerors of Wraeclast', labelKo: '하드코어 정복자', hardcore: true },
  { slug: 'Standard', labelKo: '스탠다드', hardcore: false },
  { slug: 'Hardcore', labelKo: '하드코어', hardcore: true },
];
const KNOWN_LEAGUE_LABELS_KO = {
  'conquerors of wraeclast': '정복자 리그 1.0',
  'hardcore conquerors': '하드코어 정복자',
  'hc conquerors of wraeclast': '하드코어 정복자',
  'hardcore conquerors of wraeclast': '하드코어 정복자',
  standard: '스탠다드',
  hardcore: '하드코어',
  'forbidden rites': '금지된 의례 (0.5)',
  'hc forbidden rites': '하드코어 금지된 의례 (0.5)',
  'runes of aldur': '알두르의 룬 (0.4)',
  'hc runes of aldur': '하드코어 알두르의 룬 (0.4)',
};
const MARKET_ID_ALIASES = {
  divine: 'divine orb',
  annul: 'orb of annulment',
  chaos: 'chaos orb',
  chance: 'orb of chance',
  vaal: 'vaal orb',
  exalted: 'exalted orb',
};

function normalizeMarketKey(raw) {
  const cleaned = String(raw || '').trim().toLowerCase();
  if (!cleaned) return '';
  return MARKET_ID_ALIASES[cleaned] ?? cleaned;
}

function toFiniteNumber(raw) {
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function round1(val) {
  return Math.round(val * 10) / 10;
}

function parseNinjaSparkline(priceEx, rawSparkline) {
  if (!rawSparkline || typeof rawSparkline !== 'object') return {};
  const totalChange = toFiniteNumber(rawSparkline.totalChange);
  const rawData = Array.isArray(rawSparkline.data)
    ? rawSparkline.data.map((d) => toFiniteNumber(d)).filter((d) => d !== null)
    : [];
  let change24h;
  let trend;
  if (rawData.length >= 2) {
    const lastPct = rawData[rawData.length - 1];
    const prevPct = rawData[rawData.length - 2];
    const lastFactor = Math.max(0.05, 1 + lastPct / 100);
    const prevFactor = Math.max(0.05, 1 + prevPct / 100);
    const baseEx = priceEx / lastFactor;
    const built = rawData.slice(-7).map((pct) => round1(Math.max(0.1, baseEx * Math.max(0.05, 1 + pct / 100))));
    if (built.length >= 2) {
      built[built.length - 1] = round1(priceEx);
      trend = built;
    }
    change24h = round1(((lastFactor / prevFactor) - 1) * 100);
  } else if (totalChange !== null) {
    change24h = round1(totalChange);
  }
  return {
    ...(change24h !== undefined ? { change24h } : {}),
    ...(trend ? { trend } : {}),
  };
}

function parseScoutPriceLogs(currentPrice, rawLogs) {
  if (!Array.isArray(rawLogs)) return {};
  const historical = [];
  for (const entry of rawLogs) {
    if (!entry || typeof entry !== 'object') continue;
    const p = toPositiveFinite(entry.Price ?? entry.price);
    if (p !== null) historical.push(p);
  }
  if (historical.length === 0) return {};
  const chronological = historical.reverse().slice(-6).map((p) => round1(p));
  const roundedCurrent = round1(currentPrice);
  const trend = [...chronological, roundedCurrent];
  const prev = chronological[chronological.length - 1];
  const change24h = prev > 0 ? round1(((roundedCurrent - prev) / prev) * 100) : undefined;
  return {
    ...(change24h !== undefined ? { change24h } : {}),
    ...(trend.length >= 2 ? { trend } : {}),
  };
}

function parsePoeNinjaExchangeDetails(json) {
  const detailsByName = new Map();
  if (!json || typeof json !== 'object' || !Array.isArray(json.lines)) return detailsByName;

  const nameById = new Map();
  const registerMeta = (list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id ?? '').trim().toLowerCase();
      const name = String(item.name ?? item.currencyTypeName ?? '').trim();
      if (id && name && !nameById.has(id)) nameById.set(id, name);
    }
  };
  registerMeta(json.items);
  registerMeta(json.core?.items);

  const corePrimary = String(json.core?.primary ?? '').trim().toLowerCase();
  const rateExalted = Number(json.core?.rates?.exalted ?? 0);
  let exaltedPerPrimary = null;
  if (corePrimary === 'exalted') {
    exaltedPerPrimary = 1;
  } else if (Number.isFinite(rateExalted) && rateExalted > 0) {
    exaltedPerPrimary = rateExalted;
  } else {
    for (const line of json.lines) {
      if (!line || typeof line !== 'object') continue;
      const rawId = String(line.id ?? '').trim().toLowerCase();
      const resolvedName = (rawId ? nameById.get(rawId) : undefined) || line.currencyTypeName || line.name || line.id;
      const pv = Number(line.primaryValue ?? 0);
      if (normalizeMarketKey(resolvedName) === 'exalted orb' && Number.isFinite(pv) && pv > 0) {
        exaltedPerPrimary = 1 / pv;
        break;
      }
    }
  }

  for (const line of json.lines) {
    if (!line || typeof line !== 'object') continue;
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
    const rawId = String(line.id ?? '').trim().toLowerCase();
    const resolvedName = (rawId ? nameById.get(rawId) : undefined) || line.currencyTypeName || line.name || line.id;
    const spark = parseNinjaSparkline(valEx, line.sparkline);
    const vol = toPositiveFinite(line.volumePrimaryValue);
    const volumeLevel = vol !== null ? (vol >= 50 ? '높음' : vol >= 5 ? '보통' : '낮음') : undefined;
    const detail = { priceEx: valEx, ...spark, ...(volumeLevel ? { volumeLevel } : {}) };

    const key = normalizeMarketKey(resolvedName);
    if (key) detailsByName.set(key, detail);
    const idKey = normalizeMarketKey(line.id);
    if (idKey && !detailsByName.has(idKey)) detailsByName.set(idKey, detail);
  }
  if (corePrimary === 'divine' && exaltedPerPrimary !== null && exaltedPerPrimary > 0 && !detailsByName.has('divine orb')) {
    detailsByName.set('divine orb', { priceEx: exaltedPerPrimary });
  }
  return detailsByName;
}

function parsePoe2ScoutCurrencyDetails(json) {
  const detailsByName = new Map();
  if (!json || typeof json !== 'object') return detailsByName;
  const items = json.Items ?? json.items;
  if (!Array.isArray(items)) return detailsByName;

  for (const row of items) {
    if (!row || typeof row !== 'object') continue;
    const val = Number(row.CurrentPrice ?? row.currentPrice ?? 0);
    if (!Number.isFinite(val) || val <= 0) continue;
    const logs = parseScoutPriceLogs(val, row.PriceLogs ?? row.priceLogs);
    const qty = toPositiveFinite(row.CurrentQuantity ?? row.quantity ?? row.listingCount ?? row.count);
    const volumeLevel = qty !== null ? (qty >= 100 ? '높음' : qty >= 15 ? '보통' : '낮음') : undefined;
    const detail = { priceEx: val, ...logs, ...(volumeLevel ? { volumeLevel } : {}) };

    const key = normalizeMarketKey(row.Text ?? row.text ?? row.Name ?? row.name ?? row.ApiId ?? row.apiId);
    if (key) detailsByName.set(key, detail);
    const idKey = normalizeMarketKey(row.ApiId ?? row.apiId);
    if (idKey && !detailsByName.has(idKey)) detailsByName.set(idKey, detail);
  }
  return detailsByName;
}

function formatLeagueLabelKo(slug, hardcore) {
  const known = KNOWN_LEAGUE_LABELS_KO[String(slug || '').trim().toLowerCase()];
  if (known) return known;
  return hardcore ? `${slug} (하드코어)` : slug;
}

function mergeDiscoveredLeagues(discovered) {
  const byLower = new Map();
  for (const lg of discovered) {
    const key = String(lg.slug || '').trim().toLowerCase();
    if (!key) continue;
    const existing = byLower.get(key);
    if (!existing) {
      byLower.set(key, {
        slug: String(lg.slug).trim(),
        labelKo: lg.labelKo || formatLeagueLabelKo(lg.slug, lg.hardcore),
        hardcore: Boolean(lg.hardcore),
        isLive: Boolean(lg.isLive),
        ...(lg.divineExRate !== undefined ? { divineExRate: lg.divineExRate } : {}),
      });
    } else {
      byLower.set(key, {
        ...existing,
        isLive: Boolean(existing.isLive || lg.isLive),
        divineExRate: existing.divineExRate ?? lg.divineExRate ?? null,
      });
    }
  }
  for (const def of DEFAULT_LEAGUE_OPTIONS) {
    const key = def.slug.toLowerCase();
    if (!byLower.has(key)) byLower.set(key, { ...def });
  }
  const rank = (lg) => {
    const lower = lg.slug.toLowerCase();
    const isPerm = lower === 'standard' || lower === 'hardcore';
    if (lg.isLive && !isPerm && !lg.hardcore) return 0;
    if (lg.isLive && !isPerm && lg.hardcore) return 1;
    if (lower === 'conquerors of wraeclast') return 2;
    if (lower === 'hc conquerors of wraeclast') return 3;
    if (lower === 'standard') return 4;
    if (lower === 'hardcore') return 5;
    return 6;
  };
  return [...byLower.values()].sort((a, b) => rank(a) - rank(b));
}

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
  let liveDivineExRate = null;

  if (!json || typeof json !== 'object' || !Array.isArray(json.lines)) {
    return { priceExByName, listingCountByName, divineExRate: fallbackRate, liveDivineExRate };
  }

  const corePrimary = String(json.core?.primary ?? '').trim().toLowerCase();
  const rateExalted = toPositiveFinite(json.core?.rates?.exalted);
  let exaltedPerPrimary = null;

  if (corePrimary === 'exalted') {
    exaltedPerPrimary = 1;
  } else if (rateExalted !== null) {
    exaltedPerPrimary = rateExalted;
    if (corePrimary === 'divine') {
      liveDivineExRate = rateExalted;
    }
  } else if (fallbackRate !== null) {
    exaltedPerPrimary = fallbackRate;
  }

  const effectiveDivineRate = liveDivineExRate ?? fallbackRate;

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

  return { priceExByName, listingCountByName, divineExRate: effectiveDivineRate, liveDivineExRate };
}

function parsePoe2ScoutUniqueEconomy(json) {
  const priceExByName = {};
  const listingCountByName = {};
  if (!json || typeof json !== 'object') {
    return { priceExByName, listingCountByName };
  }
  const items = json.Items ?? json.items;
  if (!Array.isArray(items)) {
    return { priceExByName, listingCountByName };
  }

  for (const row of items) {
    if (!row || typeof row !== 'object') continue;
    const name = firstNonEmptyLower(row.Name, row.name, row.Text, row.text, row.ApiId, row.apiId);
    if (!name) continue;

    const price = toPositiveFinite(row.CurrentPrice ?? row.currentPrice);
    if (price !== null) {
      recordMinPositivePrice(priceExByName, name, price);
    }

    const count =
      toPositiveFinite(row.CurrentQuantity ?? row.quantity) ??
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
  source: '오프라인 예시 시세',
  updatedAt: '2026-12-07T15:50:00.000Z',
  items: [
    { id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 112, change24h: 4.2, volumeLevel: '높음', trend: [101, 98, 105, 103, 109, 107, 112], category: 'currency' },
    { id: 'annul', nameKo: '소멸의 오브', nameEn: 'Orb of Annulment', priceEx: 38, change24h: 6.5, volumeLevel: '높음', trend: [33, 35, 32, 34, 37, 36, 38], category: 'currency' },
    { id: 'chaos', nameKo: '카오스 오브', nameEn: 'Chaos Orb', priceEx: 14.5, change24h: -1.8, volumeLevel: '높음', trend: [15.4, 15.8, 15.1, 14.7, 15.0, 14.8, 14.5], category: 'currency' },
    { id: 'chance', nameKo: '기회의 오브', nameEn: 'Orb of Chance', priceEx: 7.2, change24h: 2.1, volumeLevel: '높음', trend: [7.0, 6.7, 6.9, 7.3, 7.0, 7.1, 7.2], category: 'currency' },
    { id: 'vaal', nameKo: '바알 오브', nameEn: 'Vaal Orb', priceEx: 2.4, change24h: -4.0, volumeLevel: '높음', trend: [2.7, 2.9, 2.6, 2.5, 2.6, 2.5, 2.4], category: 'currency' },
    { id: 'crimson-iron', nameKo: '진홍철 (무기 각인)', nameEn: 'Crimson Iron', priceEx: 34, change24h: 18.5, volumeLevel: '높음', trend: [23, 25, 24, 29, 28, 33, 34], category: 'conquest' },
    { id: 'scarlet-hide', nameKo: '다홍색 가죽 (방어구 각인)', nameEn: 'Scarlet Hide', priceEx: 21, change24h: 9.4, volumeLevel: '높음', trend: [18, 17, 19, 18.5, 20.5, 19.5, 21], category: 'conquest' },
    { id: 'vermilion-gold', nameKo: '주홍빛 골드 (장신구 각인)', nameEn: 'Vermilion Gold', priceEx: 28, change24h: 12.0, volumeLevel: '보통', trend: [22, 24, 23, 25, 27, 26, 28], category: 'conquest' },
    { id: 'vial-komaki', nameKo: '코마키의 피 약병', nameEn: 'Bloodvial of Komaki', priceEx: 58, change24h: 15.2, volumeLevel: '보통', trend: [46, 44, 50, 48, 55, 53, 58], category: 'conquest' },
    { id: 'vial-eldra', nameKo: '엘드라의 피 약병', nameEn: 'Bloodvial of Eldra', priceEx: 46, change24h: 6.8, volumeLevel: '보통', trend: [41, 43, 40, 42, 45, 44, 46], category: 'conquest' },
    { id: 'vial-rithva', nameKo: '리트바의 피 약병', nameEn: 'Bloodvial of Rithva', priceEx: 39, change24h: -3.1, volumeLevel: '보통', trend: [41, 43, 40, 42, 40, 39.8, 39], category: 'conquest' },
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

const KOREAN_LEGACY_CHARSETS = new Set([
  'euc-kr',
  'cp949',
  'ks_c_5601-1987',
  'ks_c_5601-1989',
  'ms949',
  'x-windows-949',
  'windows-949',
  'ksc5601',
  'ksc_5601',
  'korean',
  'cseuckr',
]);

const UTF8_CHARSETS = new Set(['utf-8', 'utf8', 'unicode-1-1-utf-8']);

function countReplacementChars(text) {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 0xfffd) count += 1;
  }
  return count;
}

function decodeResponseBytes(buf, contentType) {
  if (buf.length >= 2) {
    if (buf[0] === 0xff && buf[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(buf.subarray(2));
    }
    if (buf[0] === 0xfe && buf[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(buf.subarray(2));
    }
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      return new TextDecoder('utf-8').decode(buf.subarray(3));
    }
  }
  const charsetMatch = /charset\s*=\s*["']?([a-z0-9._-]+)["']?/i.exec(String(contentType || ''));
  const declared = charsetMatch?.[1]?.toLowerCase() ?? '';
  if (KOREAN_LEGACY_CHARSETS.has(declared)) {
    try {
      return new TextDecoder('euc-kr').decode(buf);
    } catch {
      // Fall through to UTF-8 fallback.
    }
  } else if (declared === 'utf-16le' || declared === 'utf-16be') {
    try {
      return new TextDecoder(declared).decode(buf);
    } catch {
      // Fall through to UTF-8 fallback.
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    const utf8Lossy = new TextDecoder('utf-8').decode(buf);
    const utf8Repl = countReplacementChars(utf8Lossy);
    if (UTF8_CHARSETS.has(declared)) {
      const massiveUtf8Failure =
        (utf8Repl >= 8 && (utf8Repl * 20 >= utf8Lossy.length || utf8Repl >= 32)) ||
        (utf8Repl >= 4 && utf8Repl * 4 >= utf8Lossy.length);
      if (massiveUtf8Failure) {
        try {
          return new TextDecoder('euc-kr', { fatal: true }).decode(buf);
        } catch {
          // Keep declared UTF-8 decoding when fatal EUC-KR also fails.
        }
      }
      return utf8Lossy;
    }
    try {
      return new TextDecoder('euc-kr', { fatal: true }).decode(buf);
    } catch {
      // Compare non-fatal replacement counts before switching away from UTF-8.
    }
    try {
      const eucLossy = new TextDecoder('euc-kr').decode(buf);
      const eucRepl = countReplacementChars(eucLossy);
      return eucRepl < utf8Repl ? eucLossy : utf8Lossy;
    } catch {
      return utf8Lossy;
    }
  }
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
  const segOk = (s) => /^[A-Za-z0-9_.-]{1,48}$/.test(s) && !s.startsWith('.') && !s.endsWith('.') && !s.includes('..');
  if (parts.length === 2 && parts[1] === 'raw' && segOk(parts[0])) {
    return `https://pobb.in/${parts[0]}/raw`;
  }
  if (parts.length === 4 && parts[0] === 'u' && parts[3] === 'raw' && segOk(parts[1]) && segOk(parts[2])) {
    return `https://pobb.in/u/${parts[1]}/${parts[2]}/raw`;
  }
  return null;
}

const MAX_EXTERNAL_IMPORT_PROXY_BYTES = 8 * 1024 * 1024;
const LOCALE_SEG_CI = /^[A-Za-z]{2}(?:-[A-Za-z]{2})?$/;
const SHORT_ID_SEG = /^[A-Za-z0-9_-]{3,32}$/;
const RENTRY_SLUG_SEG = /^[A-Za-z0-9_-]{2,64}$/;
const GIST_USER_SEG = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const GIST_HEX_SEG = /^[a-f0-9]{16,40}$/i;
const GIST_REV_SEG = /^[A-Za-z0-9_-]{1,64}$/;
const GIST_RAW_FILE_INVALID_RE = /[\u0000-\u001f\u007f/\\]/;
const BANNED_GIST_EXT_RE =
  /\.(?:exe|dll|so|dylib|dmg|pkg|msi|zip|tar|gz|tgz|bz2|xz|7z|rar|png|jpg|jpeg|gif|webp|bmp|ico|svg|pdf|mp4|mov|avi|mkv|mp3|wav|bin|apk|jar|wasm|iso|bat|cmd|scr|ps1|vbs)$/i;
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

function isSafeGistRawFilename(name) {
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

function isSafeGistRawTail(segs) {
  if (segs.length === 3) return true;
  if (segs.length === 4) {
    return GIST_HEX_SEG.test(segs[3]) || isSafeGistRawFilename(segs[3]);
  }
  if (segs.length === 5) {
    return GIST_REV_SEG.test(segs[3]) && isSafeGistRawFilename(segs[4]);
  }
  return false;
}

function canonicalMobalyticsFallbackUrl(raw) {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    const canonical = host.replace(/^www\./, '');
    if (canonical !== 'mobalytics.gg' && canonical !== 'app.mobalytics.gg') return null;
    const segs = parsed.pathname.split('/').filter(Boolean);
    if (segs.length >= 3 && LOCALE_SEG_CI.test(segs[0]) && segs[1].toLowerCase() === 'poe-2') {
      return `https://${host}/${segs.slice(1).join('/')}`;
    }
  } catch {
    return null;
  }
  return null;
}

function normalizeExternalImportUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 2048 || /\s|\\/.test(trimmed)) return null;
  if (trimmed.toLowerCase().includes('%00')) return null;
  const pathOnly = trimmed.split('#')[0].split('?')[0].toLowerCase();
  if (pathOnly.includes('%2e') || pathOnly.includes('%2f') || pathOnly.includes('%5c')) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const segs = parsed.pathname.split('/').filter(Boolean);
  if (segs.length === 0 || segs.some((s) => s === '.' || s === '..')) return null;
  const f = segs[0].toLowerCase();
  const s = (segs[1] ?? '').toLowerCase();

  let allowed = false;
  let keepQuery = false;
  if (host === 'mobalytics.gg' || host === 'app.mobalytics.gg') {
    allowed = (f === 'poe-2' && segs.length >= 2) || (segs.length >= 3 && LOCALE_SEG_CI.test(segs[0]) && s === 'poe-2');
  } else if (host === 'maxroll.gg') {
    allowed = (f === 'poe2' && segs.length >= 2) || (segs.length >= 3 && LOCALE_SEG_CI.test(segs[0]) && s === 'poe2');
  } else if (host === 'planners.maxroll.gg') {
    allowed = segs.length === 4 && f === 'profiles' && s === 'load' && segs[2].toLowerCase() === 'poe2';
  } else if (host === 'poe.ninja') {
    allowed = (f === 'poe2' || f === 'pob') && segs.length >= 2;
    keepQuery = f === 'poe2' && s === 'api';
  } else if (host === 'poe2.ninja') {
    allowed =
      (['builds', 'pob'].includes(f) && segs.length >= 2) ||
      (f === 'poe2' && ['builds', 'pob'].includes(s) && segs.length >= 3);
  } else if (host === 'pobb.in') {
    const segOk = (seg) => /^[A-Za-z0-9_.-]{1,48}$/.test(seg) && !seg.startsWith('.') && !seg.endsWith('.') && !seg.includes('..');
    if (segs.length === 1 && segOk(segs[0])) {
      return `https://pobb.in/${segs[0]}/raw`;
    }
    if (segs.length === 2 && segOk(segs[0]) && /^(?:raw|pob|xml)$/i.test(segs[1])) {
      return `https://pobb.in/${segs[0]}/raw`;
    }
    if (segs.length === 3 && f === 'u' && segOk(segs[1]) && segOk(segs[2])) {
      return `https://pobb.in/u/${segs[1]}/${segs[2]}/raw`;
    }
    if (segs.length === 4 && f === 'u' && segOk(segs[1]) && segOk(segs[2]) && /^(?:raw|pob|xml)$/i.test(segs[3])) {
      return `https://pobb.in/u/${segs[1]}/${segs[2]}/raw`;
    }
  } else if (host === 'pob.gg') {
    allowed =
      (segs.length === 1 && SHORT_ID_SEG.test(segs[0])) ||
      (segs.length === 2 && f === 'raw' && SHORT_ID_SEG.test(segs[1])) ||
      (segs.length === 2 && SHORT_ID_SEG.test(segs[0]) && /^(?:raw|pob|xml)$/i.test(segs[1]));
  } else if (host === 'pob.party') {
    allowed = (f === 'share' || f === 'raw') && segs.length === 2 && SHORT_ID_SEG.test(segs[1]);
  } else if (host === 'pobarchives.com') {
    allowed =
      ((f === 'build' || f === 'builds') && segs.length >= 2 && segs.length <= 3) ||
      (f === 'poe2' && segs.length >= 2 && segs.length <= 4);
  } else if (host === 'pob.cool') {
    allowed = (segs.length === 1 && SHORT_ID_SEG.test(segs[0])) ||
      (segs.length === 2 && /^(?:poe2|raw|pob)$/i.test(f) && SHORT_ID_SEG.test(segs[1]));
  } else if (host === 'pastebin.com') {
    const id = segs.length === 1 ? segs[0] : segs.length === 2 && f === 'raw' ? segs[1] : null;
    if (id && /^[A-Za-z0-9]{6,16}$/.test(id)) {
      return `https://pastebin.com/raw/${id}`;
    }
  } else if (host === 'rentry.co' || host === 'rentry.org') {
    const slug = segs.length === 1 ? segs[0] : segs.length === 2 && segs[1].toLowerCase() === 'raw' ? segs[0] : null;
    if (slug && RENTRY_SLUG_SEG.test(slug)) {
      return `https://${host}/${slug}/raw`;
    }
  } else if (host === 'gist.github.com') {
    const validGistId = GIST_USER_SEG.test(segs[0]) && GIST_HEX_SEG.test(segs[1] ?? '');
    if (validGistId && (segs.length === 2 || (segs.length === 3 && segs[2].toLowerCase() === 'raw'))) {
      return `https://gist.githubusercontent.com/${segs[0]}/${segs[1]}/raw`;
    }
    if (validGistId && segs.length >= 4 && segs[2].toLowerCase() === 'raw' && isSafeGistRawTail(segs)) {
      return `https://gist.githubusercontent.com/${segs[0]}/${segs[1]}/${segs.slice(2).join('/')}`;
    }
  } else if (host === 'gist.githubusercontent.com') {
    const validGistId = GIST_USER_SEG.test(segs[0]) && GIST_HEX_SEG.test(segs[1] ?? '');
    allowed = validGistId && segs.length >= 3 && segs[2].toLowerCase() === 'raw' && isSafeGistRawTail(segs);
  } else if (host === 'raw.githubusercontent.com') {
    allowed = segs.length >= 4 && /\.(?:build|xml|filter|pob|wlp2)$/i.test(segs[segs.length - 1]);
  } else if (host === 'github.com') {
    allowed =
      segs.length >= 6 &&
      segs[2].toLowerCase() === 'releases' &&
      segs[3].toLowerCase() === 'download' &&
      /\.(?:filter|build)$/i.test(segs[segs.length - 1]);
  } else if (host === 'poe2db.tw' || host === 'poe2.poedb.tw') {
    allowed = segs.length >= 2 && (LOCALE_SEG_CI.test(segs[0]) || f === 'builds' || f === 'passive-skill-tree');
  } else if (host === 'poe2wiki.net') {
    allowed = f === 'wiki' && segs.length >= 2;
  } else if (host === 'poe-vault.com') {
    allowed = f === 'poe2' && segs.length >= 2;
  } else if (host === 'icy-veins.com') {
    allowed = f === 'poe-2' && segs.length >= 2;
  } else if (host === 'poe2builds.cc' || host === 'poe2builds.net' || host === 'poe2build.com') {
    allowed = (f === 'builds' || f === 'build') && segs.length >= 2;
  } else if (host === 'poe2.app') {
    allowed = (f === 'builds' || f === 'build' || f === 'planner') && segs.length >= 2;
  } else if (host === 'poeplanner.com') {
    allowed = (f === 'poe2' || f === 'b') && segs.length >= 2;
  } else if (host === 'pathofexile2.wiki.fextralife.com') {
    allowed = segs.length === 1 && /build/i.test(segs[0]);
  } else if (host === 'poe2.inven.co.kr' || host === 'm.poe2.inven.co.kr') {
    allowed = (f === 'dataninfo' && segs.length >= 2) || (f === 'board' && s === 'poe2' && segs.length >= 4);
    keepQuery = f === 'dataninfo';
  } else if (
    host === 'inven.co.kr' ||
    host === 'm.inven.co.kr' ||
    host === 'webzine.inven.co.kr' ||
    host === 'm.webzine.inven.co.kr'
  ) {
    allowed = f === 'board' && s === 'poe2' && segs.length >= 4;
  } else if (host === 'poe.game.daum.net') {
    if (f === 'forum' && s === 'view-thread' && segs.length >= 3 && /^\d+$/.test(segs[2])) {
      return `https://poe.kakaogames.com${parsed.pathname}`;
    }
  } else if (LOCALIZED_POE_FORUM_HOSTS.has(host) || host === 'poe.kakaogames.com') {
    allowed = f === 'forum' && s === 'view-thread' && segs.length >= 3 && /^\d+$/.test(segs[2]);
  } else if (host === 'pathofexile2.com' || host === 'poe2.kakaogames.com') {
    allowed = f === 'community' && s === 'post' && segs.length === 3 && /^\d+$/.test(segs[2]);
  }
  if (!allowed) return null;
  const cleanOriginPath = `https://${parsed.hostname.toLowerCase()}${parsed.pathname}`;
  return keepQuery && parsed.search ? `${cleanOriginPath}${parsed.search}` : cleanOriginPath;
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
  const marketArchivePath =
    options.marketArchivePath ??
    (options.dbPath && options.dbPath !== ':memory:' ? `${options.dbPath}.market.sqlite` : ':memory:');
  const marketArchive = createMarketArchive(marketArchivePath);
  const pob2Compute = createServerPob2Compute({
    enabled: options.enableServerPob2 ?? process.env.ENABLE_SERVER_POB2 === '1',
    bundleDir: options.pob2BundleDir,
    timeoutMs: options.pob2TimeoutMs,
  });
  const marketArchiveLeagues =
    Array.isArray(options.marketArchiveLeagues) && options.marketArchiveLeagues.length > 0
      ? options.marketArchiveLeagues.map((l) => String(l).trim()).filter(Boolean)
      : ['Conquerors of Wraeclast'];
  const envPollMs = Number(process.env.MARKET_ARCHIVE_POLL_MS);
  const marketArchivePollMs =
    options.marketArchivePollMs !== undefined
      ? Math.max(0, Number(options.marketArchivePollMs) || 0)
      : skipExternalFetch
        ? 0
        : Number.isFinite(envPollMs) && envPollMs >= 0
          ? envPollMs
          : 3_600_000;
  let marketArchiveTimer = null;
  const fetchImpl = options.fetchFn ?? fetch;
  const marketCacheByLeague = new Map();
  const uniqueMarketCacheByLeague = new Map();
  const inFlightMarketByLeague = new Map();
  const inFlightUniqueMarketByLeague = new Map();
  let leaguesCache = null;
  let inFlightLeagues = null;

  function setBoundedCache(map, key, value, ttlMs) {
    if (map.size >= 32 && !map.has(key)) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
    map.set(key, { fetchedAt: Date.now(), ttlMs, data: value });
  }

  async function tryFetchJson(targetUrl) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const resp = await fetchImpl(targetUrl, {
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

  async function getAvailableLeagues() {
    const now = Date.now();
    if (leaguesCache && now - leaguesCache.fetchedAt < leaguesCache.ttlMs) {
      return leaguesCache.data;
    }
    if (inFlightLeagues) return inFlightLeagues;

    const run = async () => {
      if (skipExternalFetch) {
        const fallback = { leagues: [...DEFAULT_LEAGUE_OPTIONS], isLive: false, updatedAt: new Date().toISOString() };
        leaguesCache = { fetchedAt: Date.now(), ttlMs: MARKET_CACHE_TTL_MS, data: fallback };
        return fallback;
      }

      const [ninjaIndex, scoutLeagues, officialLeagues] = await Promise.all([
        tryFetchJson('https://poe.ninja/poe2/api/data/index-state'),
        tryFetchJson('https://api.poe2scout.com/poe2/Leagues'),
        tryFetchJson('https://www.pathofexile.com/api/trade2/data/leagues'),
      ]);

      const discovered = [];
      if (ninjaIndex && Array.isArray(ninjaIndex.economyLeagues)) {
        for (const row of ninjaIndex.economyLeagues) {
          if (!row || typeof row !== 'object' || row.isPrivate === true || row.indexed === false) continue;
          const slug = String(row.name ?? row.displayName ?? '').trim();
          if (!slug) continue;
          discovered.push({
            slug,
            labelKo: formatLeagueLabelKo(slug, Boolean(row.hardcore)),
            hardcore: Boolean(row.hardcore),
            isLive: true,
          });
        }
      }
      if (Array.isArray(scoutLeagues)) {
        for (const row of scoutLeagues) {
          if (!row || typeof row !== 'object') continue;
          const slug = String(row.Value ?? row.value ?? row.name ?? '').trim();
          if (!slug) continue;
          const isCurrent = Boolean(row.IsCurrent ?? row.isCurrent);
          const lower = slug.toLowerCase();
          if (!isCurrent && lower !== 'standard' && lower !== 'hardcore') continue;
          const hardcore = /^hc\b|\bhardcore\b/i.test(slug);
          discovered.push({
            slug,
            labelKo: formatLeagueLabelKo(slug, hardcore),
            hardcore,
            isLive: true,
            divineExRate: toPositiveFinite(row.DivinePrice ?? row.divinePrice),
          });
        }
      }
      if (officialLeagues && Array.isArray(officialLeagues.result)) {
        for (const row of officialLeagues.result) {
          if (!row || typeof row !== 'object') continue;
          if (row.realm && String(row.realm).toLowerCase() !== 'poe2') continue;
          const slug = String(row.id ?? '').trim();
          if (!slug) continue;
          const hardcore = /\bhardcore\b|^hc\b/i.test(slug);
          discovered.push({
            slug,
            labelKo: formatLeagueLabelKo(slug, hardcore),
            hardcore,
            isLive: true,
          });
        }
      }

      const payload = {
        leagues: mergeDiscoveredLeagues(discovered),
        isLive: discovered.length > 0,
        updatedAt: new Date().toISOString(),
      };
      leaguesCache = {
        fetchedAt: Date.now(),
        ttlMs: discovered.length > 0 ? MARKET_CACHE_TTL_MS : OFFLINE_MARKET_CACHE_TTL_MS,
        data: payload,
      };
      return payload;
    };

    inFlightLeagues = run().finally(() => {
      inFlightLeagues = null;
    });
    return inFlightLeagues;
  }

  async function isKnownLeagueName(cleanLeague) {
    const lower = cleanLeague.toLowerCase();
    if (Object.hasOwn(KNOWN_LEAGUE_LABELS_KO, lower)) return true;
    const { leagues } = await getAvailableLeagues();
    return leagues.some((lg) => lg.slug.toLowerCase() === lower);
  }

  function mergeDetailsMaps(targetDetails, incoming) {
    for (const [key, detail] of incoming) {
      if (!targetDetails.has(key)) {
        targetDetails.set(key, detail);
      }
    }
  }

  async function fetchAllScoutPages(baseUrlWithQuery, maxPages = 10) {
    const sep = baseUrlWithQuery.includes('?') ? '&' : '?';
    const first = await tryFetchJson(`${baseUrlWithQuery}${sep}page=1`);
    if (!first || typeof first !== 'object') return null;
    const firstItems = first.Items ?? first.items;
    if (!Array.isArray(firstItems)) return null;

    const declaredPages = Number(first.Pages ?? first.pages ?? 1);
    const totalPages = Math.min(maxPages, Math.max(1, Number.isFinite(declaredPages) ? Math.floor(declaredPages) : 1));
    if (totalPages <= 1) return first;

    const allItems = [...firstItems];
    const restPages = await Promise.all(
      Array.from({ length: totalPages - 1 }, (_, i) => tryFetchJson(`${baseUrlWithQuery}${sep}page=${i + 2}`)),
    );
    for (const pageJson of restPages) {
      if (!pageJson || typeof pageJson !== 'object') continue;
      const pageItems = pageJson.Items ?? pageJson.items;
      if (Array.isArray(pageItems)) {
        allItems.push(...pageItems);
      }
    }
    return { ...first, Items: allItems };
  }

  async function fetchLiveExchangeDivineRate(encodedLeague) {
    const json = await tryFetchJson(
      `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodedLeague}&type=Currency`,
    );
    if (!json) return null;
    const details = parsePoeNinjaExchangeDetails(json);
    return toPositiveFinite(details.get('divine orb')?.priceEx);
  }

  function extractLiveDivineFromNinjaPayloads(payloads) {
    for (const json of payloads) {
      if (!json || typeof json !== 'object') continue;
      const corePrimary = String(json.core?.primary ?? '').trim().toLowerCase();
      const rateExalted = toPositiveFinite(json.core?.rates?.exalted);
      if (corePrimary === 'divine' && rateExalted !== null) {
        return rateExalted;
      }
    }
    return null;
  }

  async function getMarketRates(league = 'Conquerors of Wraeclast', expanded = false) {
    const cleanLeague = (String(league || 'Conquerors of Wraeclast').trim() || 'Conquerors of Wraeclast').slice(0, 48);
    const cacheKey = JSON.stringify([cleanLeague.toLowerCase(), expanded]);
    const now = Date.now();
    const cached = marketCacheByLeague.get(cacheKey);
    if (cached && now - cached.fetchedAt < cached.ttlMs) {
      return cached.data;
    }

    const buildOfflineRates = () => ({
      league: cleanLeague,
      source: `오프라인 예시 시세 (${cleanLeague} · 실거래 미확인)`,
      updatedAt: FALLBACK_MARKET_RATES.updatedAt,
      isLive: false,
      items: FALLBACK_MARKET_RATES.items,
    });

    if (skipExternalFetch) {
      return buildOfflineRates();
    }
    // Never store unknown/arbitrary league names in the bounded cache so random queries cannot evict live entries.
    if (!(await isKnownLeagueName(cleanLeague))) {
      return buildOfflineRates();
    }

    const existingInFlight = inFlightMarketByLeague.get(cacheKey);
    if (existingInFlight) return existingInFlight;

    const run = async () => {
      const detailsByName = new Map();
      let liveSource = null;
      const extraRows = [];
      const missingMarkets = [];

      const encodedLeague = encodeURIComponent(cleanLeague);
      let usedCategories = 0;

      // Stage 1: probe poe.ninja exchange Currency before fanning out to other categories.
      const ninjaCurrencyJson = await tryFetchJson(
        `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodedLeague}&type=Currency`,
      );
      const parsedCurrency = parsePoeNinjaExchangeDetails(ninjaCurrencyJson);
      if (parsedCurrency.size > 0) {
        mergeDetailsMaps(detailsByName, parsedCurrency);
        usedCategories += 1;

        const restJsons = await Promise.all(
          POE_NINJA_EXCHANGE_CATEGORIES.slice(1).map((cat) =>
            tryFetchJson(
              `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodedLeague}&type=${cat}`,
            ),
          ),
        );
        for (const json of restJsons) {
          if (!json) continue;
          const parsed = parsePoeNinjaExchangeDetails(json);
          if (parsed.size > 0) {
            usedCategories += 1;
            mergeDetailsMaps(detailsByName, parsed);
          }
        }
        const extraTypes = expanded ? Object.keys(NINJA_EXTRA_MARKETS) : ['Forgemarks'];
        for (const type of extraTypes) {
          const { endpoint } = NINJA_EXTRA_MARKETS[type];
          const json = await tryFetchJson(
            `https://poe.ninja/poe2/api/economy/${endpoint}?league=${encodedLeague}&type=${type}`,
          );
          const rows = parseNinjaMarketRows(json, type);
          if (marketReadFailed(json, rows)) missingMarkets.push(type);
          if (rows.length) usedCategories += 1;
          extraRows.push(...rows);
        }
        liveSource = `poe.ninja 공개 이코노미 API (${cleanLeague} · ${usedCategories}개 카테고리 · 10분 캐시)`;
      } else {
        // Fallback to new realm-scoped poe2scout API with full pagination (probe currency first).
        const scoutCurrencyJson = await fetchAllScoutPages(
          `https://api.poe2scout.com/poe2/Leagues/${encodedLeague}/Currencies/ByCategory?category=currency&perPage=100`,
        );
        const ninjaLines = ninjaCurrencyJson?.lines;
        const scoutItems = scoutCurrencyJson?.Items ?? scoutCurrencyJson?.items;
        if (Array.isArray(ninjaLines) && !ninjaLines.length && Array.isArray(scoutItems) && !scoutItems.length) {
          const data = {
            league: cleanLeague, source: 'poe.ninja · PoE2Scout 화폐 시세 미집계',
            isLive: false, awaitingQuotes: true, updatedAt: new Date().toISOString(), items: [],
          };
          setBoundedCache(marketCacheByLeague, cacheKey, data, OFFLINE_MARKET_CACHE_TTL_MS);
          return data;
        }
        const parsedScoutCurrency = parsePoe2ScoutCurrencyDetails(scoutCurrencyJson);
        if (parsedScoutCurrency.size > 0) {
          mergeDetailsMaps(detailsByName, parsedScoutCurrency);
          usedCategories += 1;

          const extraJsons = await Promise.all(
            POE2SCOUT_EXTRA_CURRENCY_CATEGORIES.map((cat) =>
              fetchAllScoutPages(
                `https://api.poe2scout.com/poe2/Leagues/${encodedLeague}/Currencies/ByCategory?category=${cat}&perPage=100`,
              ),
            ),
          );
          for (const json of extraJsons) {
            if (!json) continue;
            const parsed = parsePoe2ScoutCurrencyDetails(json);
            if (parsed.size > 0) {
              usedCategories += 1;
              mergeDetailsMaps(detailsByName, parsed);
            }
          }
          liveSource = `poe2scout 공개 API (${cleanLeague} · ${usedCategories}개 카테고리 · 10분 캐시)`;
        }
      }

      // Also enrich unique items in the market table when exchange prices succeeded.
      if (liveSource) {
        const divineHint = detailsByName.get('divine orb')?.priceEx;
        const uniqueSnap = await getUniqueMarketSnapshot(cleanLeague, divineHint).catch(() => null);
        if (uniqueSnap?.isLive && uniqueSnap.priceExByName) {
          for (const [name, priceEx] of Object.entries(uniqueSnap.priceExByName)) {
            if (!detailsByName.has(name)) {
              detailsByName.set(name, { priceEx });
            }
          }
        }
      }

      const items = [];
      for (const item of FALLBACK_MARKET_RATES.items) {
        const name = normalizeMarketKey(item.nameEn);
        const alias = MARKET_ID_ALIASES[item.id.toLowerCase()];
        const detail = detailsByName.get(name) ?? detailsByName.get(alias);
        if (!detail || toPositiveFinite(detail.priceEx) === null) continue;
        items.push({
          ...item,
          priceEx: detail.priceEx,
          change24h: detail.change24h,
          trend: detail.trend ?? [],
          volumeLevel: detail.volumeLevel,
        });
      }

      for (const row of extraRows) {
        const index = items.findIndex(item => item.id === row.id);
        if (index < 0) items.push(row);
        else items[index] = row;
      }

      const isLive = Boolean(liveSource) && items.length > 0;
      const craftPriceDetails = {};
      for (const [name, quote] of detailsByName) {
        if (
          quote.change24h !== undefined ||
          (Array.isArray(quote.trend) && quote.trend.length >= 2) ||
          quote.volumeLevel !== undefined
        ) {
          craftPriceDetails[name] = {
            ...(quote.change24h !== undefined ? { change24h: quote.change24h } : {}),
            ...(Array.isArray(quote.trend) && quote.trend.length >= 2 ? { trend: quote.trend } : {}),
            ...(quote.volumeLevel ? { volumeLevel: quote.volumeLevel } : {}),
          };
        }
      }
      const merged = {
        league: cleanLeague,
        source: isLive ? liveSource : `오프라인 예시 시세 (${cleanLeague} · 실거래 미확인)`,
        updatedAt: isLive ? new Date().toISOString() : FALLBACK_MARKET_RATES.updatedAt,
        isLive,
        craftPrices: Object.fromEntries(Array.from(detailsByName, ([name, quote]) => [name, quote.priceEx])),
        ...(Object.keys(craftPriceDetails).length > 0 ? { craftPriceDetails } : {}),
        items: isLive ? items : FALLBACK_MARKET_RATES.items,
        ...(missingMarkets.length ? { missingMarkets } : {}),
      };

      if (!expanded || !missingMarkets.length) setBoundedCache(
        marketCacheByLeague,
        cacheKey,
        merged,
        isLive ? MARKET_CACHE_TTL_MS : OFFLINE_MARKET_CACHE_TTL_MS,
      );
      return merged;
    };

    const promise = run().finally(() => {
      if (inFlightMarketByLeague.get(cacheKey) === promise) {
        inFlightMarketByLeague.delete(cacheKey);
      }
    });
    inFlightMarketByLeague.set(cacheKey, promise);
    return promise;
  }

  async function getUniqueMarketSnapshot(league = 'Conquerors of Wraeclast', divineHint = null) {
    const cleanLeague = (String(league ?? '').trim() || 'Conquerors of Wraeclast').slice(0, 48);
    const cacheKey = cleanLeague.toLowerCase();
    const liveHint = toPositiveFinite(divineHint);
    const now = Date.now();
    const cached = uniqueMarketCacheByLeague.get(cacheKey);
    if (cached && now - cached.fetchedAt < cached.ttlMs) {
      if (!liveHint || cached.data.divineExRate === liveHint) return cached.data;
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

    if (skipExternalFetch) {
      return buildOfflineSnapshot();
    }

    // Never store unknown/arbitrary league names in the bounded cache so random queries cannot evict live entries.
    if (!(await isKnownLeagueName(cleanLeague))) {
      return buildOfflineSnapshot();
    }

    const existingInFlight = inFlightUniqueMarketByLeague.get(cacheKey);
    if (existingInFlight) return existingInFlight;

    const run = async () => {
      try {
        const encodedLeague = encodeURIComponent(cleanLeague);
        const priceExByName = {};
        const listingCountByName = {};
        const cachedMarket = marketCacheByLeague.get(JSON.stringify([cacheKey, false]));
        const leagueDivineFromCache = toPositiveFinite(
          leaguesCache?.data?.leagues?.find((l) => l.slug.toLowerCase() === cacheKey)?.divineExRate,
        );
        let liveDivineExRate =
          liveHint ??
          (cachedMarket?.data?.isLive
            ? toPositiveFinite(cachedMarket.data.items.find((it) => it.id === 'divine')?.priceEx)
            : null) ??
          leagueDivineFromCache;
        let liveSource = '';

        // Stage 1: collect raw poe.ninja probe payloads (UniqueArmours + UniqueWeapons).
        const probeNinjaRaw = (
          await Promise.all(
            POE_NINJA_UNIQUE_CATEGORIES.slice(0, 2).map((cat) =>
              tryFetchJson(
                `https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=${encodedLeague}&type=${cat}`,
              ),
            ),
          )
        ).filter(Boolean);

        const probeHasLines = probeNinjaRaw.some((j) => Array.isArray(j.lines) && j.lines.length > 0);
        if (probeHasLines) {
          const restNinjaRaw = (
            await Promise.all(
              POE_NINJA_UNIQUE_CATEGORIES.slice(2).map((cat) =>
                tryFetchJson(
                  `https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=${encodedLeague}&type=${cat}`,
                ),
              ),
            )
          ).filter(Boolean);
          const allNinjaRaw = [...probeNinjaRaw, ...restNinjaRaw];

          // Resolve live divine -> exalted rate before converting any divine-denominated prices.
          const ninjaPayloadDivine = extractLiveDivineFromNinjaPayloads(allNinjaRaw);
          if (ninjaPayloadDivine !== null) {
            liveDivineExRate = ninjaPayloadDivine;
          } else if (liveDivineExRate === null) {
            liveDivineExRate = await fetchLiveExchangeDivineRate(encodedLeague);
          }

          for (const json of allNinjaRaw) {
            const parsed = parsePoeNinjaUniqueEconomy(json, liveDivineExRate);
            mergeUniqueCategoryResult(priceExByName, listingCountByName, parsed);
          }
          if (Object.keys(priceExByName).length > 0) {
            liveSource = `poe.ninja 공개 Economy API (${cleanLeague} · 10분 캐시)`;
          }
        }

        if (Object.keys(priceExByName).length === 0) {
          // Fallback to new realm-scoped poe2scout API with full pagination (probe armour + weapon first).
          const probeScout = await Promise.all(
            POE2SCOUT_UNIQUE_CATEGORIES.slice(0, 2).map((cat) =>
              fetchAllScoutPages(
                `https://api.poe2scout.com/poe2/Leagues/${encodedLeague}/Uniques/ByCategory?category=${cat}&perPage=250`,
              ),
            ),
          );
          for (const json of probeScout) {
            if (!json) continue;
            mergeUniqueCategoryResult(priceExByName, listingCountByName, parsePoe2ScoutUniqueEconomy(json));
          }
          if (Object.keys(priceExByName).length > 0) {
            const restScout = await Promise.all(
              POE2SCOUT_UNIQUE_CATEGORIES.slice(2).map((cat) =>
                fetchAllScoutPages(
                  `https://api.poe2scout.com/poe2/Leagues/${encodedLeague}/Uniques/ByCategory?category=${cat}&perPage=250`,
                ),
              ),
            );
            for (const json of restScout) {
              if (!json) continue;
              mergeUniqueCategoryResult(priceExByName, listingCountByName, parsePoe2ScoutUniqueEconomy(json));
            }
            liveSource = `poe2scout 공개 API (${cleanLeague} · 10분 캐시)`;
          }
        }

        if (Object.keys(priceExByName).length === 0) {
          const offline = buildOfflineSnapshot();
          setBoundedCache(uniqueMarketCacheByLeague, cacheKey, offline, OFFLINE_MARKET_CACHE_TTL_MS);
          return offline;
        }

        const snapshot = {
          league: cleanLeague,
          source: liveSource,
          updatedAt: new Date().toISOString(),
          isLive: true,
          divineExRate: liveDivineExRate,
          priceExByName,
          popularUniqueNames: extractPopularUniqueNames(priceExByName, listingCountByName),
          ...(Object.keys(listingCountByName).length > 0 ? { listingCountByName } : {}),
        };
        setBoundedCache(
          uniqueMarketCacheByLeague,
          cacheKey,
          snapshot,
          MARKET_CACHE_TTL_MS,
        );
        return snapshot;
      } catch {
        const offline = buildOfflineSnapshot();
        setBoundedCache(uniqueMarketCacheByLeague, cacheKey, offline, OFFLINE_MARKET_CACHE_TTL_MS);
        return offline;
      }
    };

    const promise = run().finally(() => {
      if (inFlightUniqueMarketByLeague.get(cacheKey) === promise) {
        inFlightUniqueMarketByLeague.delete(cacheKey);
      }
    });
    inFlightUniqueMarketByLeague.set(cacheKey, promise);
    return promise;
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
          serverPob2Enabled: pob2Compute.enabled,
        });
        return;
      }

      if (pathname === '/api/pob2/status' && method === 'GET') {
        sendJson(res, 200, pob2Compute.status());
        return;
      }

      if (pathname === '/api/pob2/calc' && method === 'POST') {
        if (!pob2Compute.enabled) {
          sendJson(res, 503, { error: '서버 PoB2 계산 기능이 비활성화되어 있습니다 (ENABLE_SERVER_POB2=1 필요).' });
          return;
        }
        if (!checkRateLimit(`pob2:${clientIp}`, 20)) {
          sendJson(res, 429, { error: 'PoB2 서버 계산 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const body = await readJsonBody(req);
        try {
          const reply = Array.isArray(body.calls)
            ? await pob2Compute.callTransaction(body.xml ?? null, body.calls)
            : typeof body.xml === 'string' && body.xml.trim().length > 0 && body.method !== 'loadBuild'
              ? await pob2Compute.callAtomic(body.xml, body.method, body.args ?? '{}')
              : await pob2Compute.call(body.method, body.args ?? '{}');
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(reply);
        } catch (err) {
          const code = err && typeof err === 'object' && 'statusCode' in err ? Number(err.statusCode) : 500;
          sendJson(res, code, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (pathname === '/api/market/rates' && method === 'GET') {
        const league = url.searchParams.get('league') || 'Conquerors of Wraeclast';
        const rates = await getMarketRates(league, url.searchParams.get('expanded') === '1');
        if (rates?.isLive) {
          try {
            marketArchive.recordRatesPayload(rates);
          } catch {
            // Never block live rate responses on archive write failure.
          }
        }
        sendJson(res, 200, rates);
        return;
      }

      if (pathname === '/api/market/history' && method === 'GET') {
        const league = url.searchParams.get('league') || 'Conquerors of Wraeclast';
        const itemId = url.searchParams.get('item') || '';
        const days = Number(url.searchParams.get('days') || 30);
        if (!itemId) {
          sendJson(res, 200, { league, items: marketArchive.listArchivedItems(league) });
          return;
        }
        sendJson(res, 200, marketArchive.queryHistory({ league, itemId, days }));
        return;
      }

      if (pathname === '/api/market/leagues' && method === 'GET') {
        if (!checkRateLimit(`market:${clientIp}`, 30)) {
          sendJson(res, 429, { error: '시세 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const payload = await getAvailableLeagues();
        sendJson(res, 200, payload);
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
          let currentTarget = normalized;
          let resp = null;
          for (let hop = 0; hop <= 3; hop++) {
            resp = await fetchImpl(currentTarget, {
              redirect: 'manual',
              headers: {
                Accept: 'text/plain, */*',
                'User-Agent': 'WraeclastLedger/2.1 (pobb.in build importer)',
              },
              signal: controller.signal,
            });
            if (resp.status >= 300 && resp.status < 400 && hop < 3) {
              const loc = resp.headers.get('location');
              if (!loc) break;
              let resolvedLoc;
              try {
                resolvedLoc = new URL(loc, currentTarget).toString();
              } catch {
                break;
              }
              const nextAllowed = normalizePobbRawUrl(resolvedLoc);
              if (!nextAllowed) break;
              await resp.body?.cancel().catch(() => {});
              currentTarget = nextAllowed;
              continue;
            }
            break;
          }
          if (!resp || resp.status < 200 || resp.status >= 300) {
            await resp?.body?.cancel().catch(() => {});
            sendJson(res, 502, { error: `pobb.in 응답 오류 (HTTP ${resp?.status ?? 0})` });
            return;
          }
          const buf = await readResponseWithByteLimit(resp, MAX_POBB_PROXY_BYTES);
          if (!buf) {
            sendJson(res, 413, { error: 'pobb.in 응답 크기가 1MB 제한을 초과했습니다.' });
            return;
          }
          sendJson(res, 200, { code: decodeResponseBytes(buf, resp.headers?.get?.('content-type')).trim() });
          return;
        } catch (err) {
          const isTimeout = controller.signal.aborted || err?.name === 'AbortError';
          sendJson(res, 502, {
            error: isTimeout
              ? 'pobb.in 응답 시간이 초과되었습니다. 잠시 후 다시 시도하거나 코드를 직접 복사해 붙여넣어 주세요.'
              : 'pobb.in 서버에 연결하지 못했습니다. 코드를 직접 복사해 붙여넣어 주세요.',
          });
          return;
        } finally {
          clearTimeout(timeout);
        }
      }

      if (pathname === '/api/import/url' && method === 'GET') {
        const authedUser = store.getUserByToken(getBearerToken(req));
        if (!authedUser) {
          sendJson(res, 401, { error: '외부 사이트 프록시 불러오기는 로그인 후 이용할 수 있습니다.' });
          return;
        }
        if (!checkRateLimit(`import-url:${authedUser.id}`, 15)) {
          sendJson(res, 429, { error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const rawTarget = url.searchParams.get('url') || '';
        const normalized = normalizeExternalImportUrl(rawTarget);
        if (!normalized) {
          sendJson(res, 400, { error: '지원하는 PoE 2 빌드·플래너·가이드 주소만 불러올 수 있습니다.' });
          return;
        }
        if (skipExternalFetch) {
          sendJson(res, 503, { error: '외부 네트워크 조회가 비활성화된 서버입니다.' });
          return;
        }
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        try {
          const fetchWithAllowlistedRedirects = async (startUrl, acceptLanguage) => {
            let target = startUrl;
            let lastResp = null;
            for (let hop = 0; hop <= 3; hop++) {
              lastResp = await fetchImpl(target, {
                redirect: 'manual',
                headers: {
                  Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8',
                  'Accept-Language': acceptLanguage,
                  'User-Agent': 'WraeclastLedger/1.0 (+https://github.com/Ochichan/poe2helper)',
                },
                signal: controller.signal,
              });
              if (lastResp.status >= 300 && lastResp.status < 400 && hop < 3) {
                const loc = lastResp.headers.get('location');
                if (!loc) break;
                let resolvedLoc;
                try {
                  resolvedLoc = new URL(loc, target).toString();
                } catch {
                  break;
                }
                const nextAllowed = normalizeExternalImportUrl(resolvedLoc);
                if (!nextAllowed) break;
                await lastResp.body?.cancel().catch(() => {});
                target = nextAllowed;
                continue;
              }
              break;
            }
            return { resp: lastResp, finalUrl: target };
          };

          let { resp, finalUrl: currentUrl } = await fetchWithAllowlistedRedirects(
            normalized,
            'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
          );
          if (!resp || resp.status < 200 || resp.status >= 300) {
            const fallbackUrl = canonicalMobalyticsFallbackUrl(currentUrl);
            if (fallbackUrl) {
              await resp?.body?.cancel().catch(() => {});
              const alt = await fetchWithAllowlistedRedirects(fallbackUrl, 'en-US,en;q=0.9');
              if (alt.resp && alt.resp.status >= 200 && alt.resp.status < 300) {
                resp = alt.resp;
                currentUrl = alt.finalUrl;
              } else {
                await alt.resp?.body?.cancel().catch(() => {});
              }
            }
          }
          if (!resp || resp.status < 200 || resp.status >= 300) {
            await resp?.body?.cancel().catch(() => {});
            sendJson(res, 502, { error: `사이트 응답 오류 (HTTP ${resp?.status ?? 0})` });
            return;
          }
          const buf = await readResponseWithByteLimit(resp, MAX_EXTERNAL_IMPORT_PROXY_BYTES);
          if (!buf) {
            sendJson(res, 413, { error: '페이지 크기가 8MB 안전 한도를 초과했습니다.' });
            return;
          }
          sendJson(res, 200, {
            body: decodeResponseBytes(buf, resp.headers?.get?.('content-type')),
            finalUrl: currentUrl,
          });
          return;
        } catch (err) {
          const isTimeout = controller.signal.aborted || err?.name === 'AbortError';
          sendJson(res, 502, {
            error: isTimeout
              ? '외부 사이트 응답 시간이 초과되었습니다. 페이지 글을 복사해 붙여넣어 주세요.'
              : '외부 사이트에 연결하지 못했습니다. 페이지 글을 복사해 붙여넣어 주세요.',
          });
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

      if (pathname === '/api/community/entries' && method === 'GET') {
        const result = store.listCommunityEntries({
          kind: url.searchParams.get('kind') || undefined,
          league: url.searchParams.get('league') || undefined,
          classId: url.searchParams.get('classId') || undefined,
          ascendancyId: url.searchParams.get('ascendancyId') || undefined,
          tag: url.searchParams.get('tag') || undefined,
          budgetTier: url.searchParams.get('budgetTier') || undefined,
          q: url.searchParams.get('q') || undefined,
          sort: url.searchParams.get('sort') || 'popular',
          limit: url.searchParams.get('limit') || 40,
          offset: url.searchParams.get('offset') || 0,
        });
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/community/entries' && method === 'POST') {
        if (!checkRateLimit(`community_post:${clientIp}`, 20)) {
          sendJson(res, 429, { error: '커뮤니티 등록 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const body = await readJsonBody(req);
        const authedUser = store.getUserByToken(getBearerToken(req));
        const entry = store.createCommunityEntry({
          kind: body.kind,
          league: body.league,
          patch: body.patch,
          title: body.title,
          subtitle: body.subtitle,
          authorId: authedUser?.id ?? null,
          authorName: authedUser?.displayName || body.authorName || '익명 유배자',
          classId: body.classId,
          ascendancyId: body.ascendancyId,
          mainSkill: body.mainSkill,
          tags: body.tags,
          budgetTier: body.budgetTier,
          metrics: body.metrics,
          payload: body.payload,
          forkedFromId: body.forkedFromId,
        });
        sendJson(res, 201, { entry });
        return;
      }

      if (pathname === '/api/community/meta' && method === 'GET') {
        const league = url.searchParams.get('league') || undefined;
        sendJson(res, 200, store.getCommunityMetaSummary({ league }));
        return;
      }

      const communityDetailMatch = pathname.match(/^\/api\/community\/entries\/([^/]+)$/);
      if (communityDetailMatch && method === 'GET') {
        const detail = store.getCommunityEntry(decodeURIComponent(communityDetailMatch[1]));
        if (!detail) {
          sendJson(res, 404, { error: '존재하지 않는 커뮤니티 게시글입니다.' });
          return;
        }
        sendJson(res, 200, detail);
        return;
      }

      const communityVoteMatch = pathname.match(/^\/api\/community\/entries\/([^/]+)\/vote$/);
      if (communityVoteMatch && method === 'POST') {
        if (!checkRateLimit(`community_vote:${clientIp}`, 40)) {
          sendJson(res, 429, { error: '추천 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const entryId = decodeURIComponent(communityVoteMatch[1]);
        const authedUser = store.getUserByToken(getBearerToken(req));
        const ipHash = crypto.createHash('sha256').update(`${clientIp}|${inviteCode}`).digest('hex').slice(0, 24);
        const voterKey = authedUser ? `user:${authedUser.id}` : `ip:${ipHash}`;
        try {
          const vote = store.voteCommunityEntry(entryId, voterKey);
          sendJson(res, 200, vote);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          sendJson(res, msg.includes('존재하지 않는') ? 404 : 400, { error: msg });
        }
        return;
      }

      const communityCommentMatch = pathname.match(/^\/api\/community\/entries\/([^/]+)\/comments$/);
      if (communityCommentMatch && method === 'POST') {
        if (!checkRateLimit(`community_comment:${clientIp}`, 20)) {
          sendJson(res, 429, { error: '댓글 작성 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const entryId = decodeURIComponent(communityCommentMatch[1]);
        const body = await readJsonBody(req);
        const authedUser = store.getUserByToken(getBearerToken(req));
        try {
          const comment = store.addCommunityComment(entryId, {
            authorName: authedUser?.displayName || body.authorName || '익명 유배자',
            body: body.body,
          });
          sendJson(res, 201, { comment });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          sendJson(res, msg.includes('존재하지 않는') ? 404 : 400, { error: msg });
        }
        return;
      }

      const communityReportMatch = pathname.match(/^\/api\/community\/entries\/([^/]+)\/report$/);
      if (communityReportMatch && method === 'POST') {
        if (!checkRateLimit(`community_report:${clientIp}`, 10)) {
          sendJson(res, 429, { error: '신고 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
          return;
        }
        const entryId = decodeURIComponent(communityReportMatch[1]);
        const body = await readJsonBody(req);
        try {
          const report = store.reportCommunityEntry(entryId, body.reason);
          sendJson(res, 201, { report });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          sendJson(res, msg.includes('존재하지 않는') ? 404 : 400, { error: msg });
        }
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

        if (pathname === '/api/squad/timeless-seeds' && method === 'GET') {
          const result = store.listTimelessSeeds(user.squadId, {
            treeVersion: url.searchParams.get('treeVersion') || undefined,
            socketId: url.searchParams.get('socketId') || undefined,
            family: url.searchParams.get('family') || undefined,
            seed: url.searchParams.get('seed') || undefined,
            afterSeed: url.searchParams.get('afterSeed') || undefined,
            limit: url.searchParams.get('limit') || undefined,
          });
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/squad/timeless-seeds' && method === 'POST') {
          const body = await readJsonBody(req);
          if (Array.isArray(body?.records)) {
            const result = store.upsertTimelessSeedsBatch(user, body.records);
            sendJson(res, 201, result);
            return;
          }
          const record = store.upsertTimelessSeed(user, body);
          sendJson(res, 201, { record });
          return;
        }

        if (pathname === '/api/squad/timeless-seeds' && method === 'DELETE') {
          const result = store.deleteTimelessSeed(user, {
            treeVersion: url.searchParams.get('treeVersion'),
            socketId: url.searchParams.get('socketId'),
            family: url.searchParams.get('family'),
            seed: url.searchParams.get('seed'),
          });
          sendJson(res, 200, result);
          return;
        }

        sendJson(res, 404, { error: '요청한 API 경로를 찾을 수 없습니다.' });
        return;
      }

      const shortShareMatch = pathname.match(/^\/b\/([A-Za-z0-9_-]{4,32})\/?$/);
      if (shortShareMatch && method === 'GET') {
        const share = store.getPublicShare(shortShareMatch[1]);
        if (!share) {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><title>404 — 레이클라스트 수첩</title><body style="background:#0c0e13;color:#eef1f7;font-family:sans-serif;padding:40px;"><h1>공유 링크를 찾을 수 없습니다</h1><p>존재하지 않거나 만료된 공유 링크입니다.</p></body></html>');
          return;
        }
        if (url.searchParams.get('format') === 'raw') {
          const p = share.payload && typeof share.payload === 'object' ? share.payload : {};
          const rawText = String(p.pob2Code || p.code || p.regex || p.recipe || p.note || p.content || JSON.stringify(p, null, 2));
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(rawText);
          return;
        }
        const proto = trustProxy ? String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim() : 'http';
        const origin = req.headers.host ? `${proto}://${req.headers.host}` : '';
        const nonce = crypto.randomBytes(16).toString('hex');
        const html = renderSharePreviewHtml(share, origin, { nonce });
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(html);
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
      const status =
        err && typeof err === 'object' && Number.isInteger(err.statusCode) && err.statusCode >= 400 && err.statusCode < 600
          ? err.statusCode
          : 400;
      sendJson(res, status, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  async function pollMarketArchiveOnce() {
    let archived = 0;
    const polledLeagues = [];
    for (const lg of marketArchiveLeagues) {
      try {
        const rates = await getMarketRates(lg, true);
        if (rates?.isLive) {
          archived += marketArchive.recordRatesPayload(rates);
          polledLeagues.push(lg);
        }
      } catch {
        // Non-fatal: archive poller retries on the next cycle.
      }
    }
    return { archived, leagues: polledLeagues };
  }

  if (marketArchivePollMs > 0 && !skipExternalFetch) {
    marketArchiveTimer = setInterval(() => {
      void pollMarketArchiveOnce();
    }, marketArchivePollMs);
    if (typeof marketArchiveTimer.unref === 'function') {
      marketArchiveTimer.unref();
    }
  }

  server.on('close', () => {
    if (marketArchiveTimer) {
      clearInterval(marketArchiveTimer);
      marketArchiveTimer = null;
    }
    pob2Compute.close();
    marketArchive.close();
  });

  return {
    server,
    store,
    pob2Compute,
    marketArchive: { ...marketArchive, pollNow: pollMarketArchiveOnce },
  };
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
