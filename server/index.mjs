import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createSquadDb, MAX_SQUAD_USERS } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIST_DIR = path.resolve(__dirname, '..', 'dist');
const MAX_BODY_BYTES = 2 * 1024 * 1024;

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

export function createSquadServer(options = {}) {
  const inviteCode = options.inviteCode ?? process.env.SQUAD_INVITE_CODE ?? 'wraeclast10';
  const distDir = options.distDir ?? DEFAULT_DIST_DIR;
  const skipExternalFetch = Boolean(options.skipExternalFetch);
  const store = createSquadDb(options.dbPath);

  const marketCacheByLeague = new Map();

  async function getMarketRates(league = 'Conquerors of Wraeclast') {
    const cleanLeague = String(league || 'Conquerors of Wraeclast').trim().slice(0, 48);
    const now = Date.now();
    const cached = marketCacheByLeague.get(cleanLeague);
    if (cached && now - cached.fetchedAt < 10 * 60 * 1000) {
      return cached.data;
    }

    const tryFetchJson = async (targetUrl) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      try {
        const resp = await fetch(targetUrl, {
          headers: { 'User-Agent': 'WraeclastLedger/2.0 (self-hosted 10-user squad cache)' },
          signal: controller.signal,
        });
        if (!resp.ok) return null;
        return await resp.json();
      } catch {
        return null;
      } finally {
        clearTimeout(timeout);
      }
    };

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

  const server = http.createServer(async (req, res) => {
    const rawReqPath = (req.url || '/').split('?')[0];
    if (/(?:^|\/)(?:\.\.|%2e%2e)(?:\/|$)/i.test(rawReqPath)) {
      sendJson(res, 403, { error: '허용되지 않은 경로입니다.' });
      return;
    }
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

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
          version: '2.0.0',
          usersCount: store.countUsers(),
          maxUsers: MAX_SQUAD_USERS,
          inviteRequired: Boolean(inviteCode),
        });
        return;
      }

      if (pathname === '/api/market/rates' && method === 'GET') {
        const league = url.searchParams.get('league') || 'Conquerors of Wraeclast';
        const rates = await getMarketRates(league);
        sendJson(res, 200, rates);
        return;
      }

      if (pathname === '/api/auth/register' && method === 'POST') {
        const body = await readJsonBody(req);
        if (inviteCode && String(body.inviteCode || '').trim() !== inviteCode) {
          sendJson(res, 403, { error: '파티 초대코드가 올바르지 않습니다.' });
          return;
        }
        const result = store.registerUser(body);
        sendJson(res, 201, result);
        return;
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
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
          sendJson(res, 200, { user });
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

        if (pathname === '/api/squad/members' && method === 'GET') {
          sendJson(res, 200, { members: store.listSquadMembers(), maxUsers: MAX_SQUAD_USERS });
          return;
        }

        if (pathname === '/api/squad/shared' && method === 'GET') {
          const kind = url.searchParams.get('kind') || undefined;
          sendJson(res, 200, { items: store.listSharedItems(kind) });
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
  const { server } = createSquadServer();
  server.listen(port, host, () => {
    console.log(`[Wraeclast Ledger Squad Server] listening on http://${host}:${port}`);
    console.log(`[Invite Code] ${process.env.SQUAD_INVITE_CODE || 'wraeclast10'} (max ${MAX_SQUAD_USERS} users)`);
  });
}
