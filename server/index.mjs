import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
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
  source: '1.0 초기 기준 시세 (캐시)',
  updatedAt: new Date().toISOString(),
  items: [
    { id: 'divine', nameKo: '신성한 오브', priceEx: 112, change24h: +4.2, trend: [98, 101, 104, 106, 109, 110, 112], category: 'currency' },
    { id: 'chaos', nameKo: '카오스 오브', priceEx: 14.5, change24h: -1.8, trend: [15.5, 15.2, 15.0, 14.8, 14.9, 14.6, 14.5], category: 'currency' },
    { id: 'chance', nameKo: '기회의 오브', priceEx: 7.2, change24h: +2.1, trend: [6.8, 6.9, 7.0, 7.0, 7.1, 7.1, 7.2], category: 'currency' },
    { id: 'crimson-iron', nameKo: '진홍빛 철 (무기 각인)', priceEx: 34, change24h: +18.5, trend: [22, 24, 26, 28, 30, 32, 34], category: 'conquest' },
    { id: 'scarlet-hide', nameKo: '주홍빛 가죽 (방어구 각인)', priceEx: 21, change24h: +9.4, trend: [17, 18, 18.5, 19, 20, 20.5, 21], category: 'conquest' },
    { id: 'vermilion-gold', nameKo: '주사빛 황금 (장신구 각인)', priceEx: 28, change24h: +12.0, trend: [21, 22, 23, 25, 26, 27, 28], category: 'conquest' },
    { id: 'vial-komaki', nameKo: '코마키의 피의 약병', priceEx: 58, change24h: +15.2, trend: [44, 46, 49, 51, 53, 56, 58], category: 'vial' },
    { id: 'vial-eldra', nameKo: '엘드라의 피의 약병', priceEx: 46, change24h: +6.8, trend: [40, 41, 42, 43, 44, 45, 46], category: 'vial' },
    { id: 'vial-rithva', nameKo: '리스바의 피의 약병', priceEx: 39, change24h: -3.1, trend: [42, 41, 41, 40, 40, 39.5, 39], category: 'vial' },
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
  const store = createSquadDb(options.dbPath);

  let marketCache = { fetchedAt: 0, data: FALLBACK_MARKET_RATES };

  async function getMarketRates() {
    const now = Date.now();
    if (now - marketCache.fetchedAt < 10 * 60 * 1000) {
      return marketCache.data;
    }
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      const resp = await fetch('https://poe2scout.com/api/items/currency/currency?league=Standard', {
        headers: { 'User-Agent': 'WraeclastLedger/2.0 (self-hosted squad server)' },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (resp.ok) {
        const json = await resp.json();
        const items = Array.isArray(json?.items) ? json.items : [];
        const findPrice = (name) => {
          const found = items.find((i) => String(i?.text || i?.apiId || '').toLowerCase().includes(name));
          return found?.currentPrice ? Number(found.currentPrice) : null;
        };
        const divine = findPrice('divine');
        const chaos = findPrice('chaos');
        const merged = {
          source: 'poe2scout 공개 API (10분 캐시)',
          updatedAt: new Date().toISOString(),
          items: FALLBACK_MARKET_RATES.items.map((item) => {
            if (item.id === 'divine' && divine) return { ...item, priceEx: Math.round(divine * 10) / 10 };
            if (item.id === 'chaos' && chaos) return { ...item, priceEx: Math.round(chaos * 10) / 10 };
            return item;
          }),
        };
        marketCache = { fetchedAt: now, data: merged };
        return merged;
      }
    } catch {
      // Fallback safely when offline or pre-launch
    }
    marketCache = {
      fetchedAt: now,
      data: { ...FALLBACK_MARKET_RATES, updatedAt: new Date().toISOString() },
    };
    return marketCache.data;
  }

  const server = http.createServer(async (req, res) => {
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
      // ── Health ──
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

      // ── Public Market Rates (10m server-side cached) ──
      if (pathname === '/api/market/rates' && method === 'GET') {
        const rates = await getMarketRates();
        sendJson(res, 200, rates);
        return;
      }

      // ── Auth ──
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

      // ── Authenticated Routes ──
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

      // ── Static Web App (dist/) ──
      const safeRel = path.normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.[/\\])+/, '');
      let filePath = path.join(distDir, safeRel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }
      if (!fs.existsSync(filePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('프론트엔드 빌드 파일(dist/index.html)이 없습니다. npm run build를 먼저 실행하세요.');
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  return { server, store };
}

// Run standalone when executed directly
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '127.0.0.1';
  const { server } = createSquadServer();
  server.listen(port, host, () => {
    console.log(`[Wraeclast Ledger Squad Server] listening on http://${host}:${port}`);
    console.log(`[Invite Code] ${process.env.SQUAD_INVITE_CODE || 'wraeclast10'} (max ${MAX_SQUAD_USERS} users)`);
  });
}
