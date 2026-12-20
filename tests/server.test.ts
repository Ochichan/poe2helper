import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createSquadServer } from '../server/index.mjs';

// Serve the checked-in public/ folder so the suite runs without a prior `npm run build`.
const STATIC_FIXTURE_DIR = fileURLToPath(new URL('../public', import.meta.url));

let activeServer: ReturnType<typeof createSquadServer> | null = null;

async function startTestServer(overrides: Parameters<typeof createSquadServer>[0] = {}) {
  const instance = createSquadServer({
    dbPath: ':memory:',
    inviteCode: 'test-squad',
    skipExternalFetch: true,
    disableRateLimit: true,
    distDir: STATIC_FIXTURE_DIR,
    ...overrides,
  });
  activeServer = instance;
  await new Promise<void>((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const addr = instance.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
  if (activeServer) {
    activeServer.server.closeAllConnections?.();
    await new Promise<void>((resolve) => activeServer!.server.close(() => resolve()));
    activeServer.store.close();
    activeServer = null;
  }
});

describe('파티 방 · 공개 단축 링크 · 동기화 백엔드', () => {
  it('초대코드 검증, 회원가입, 로그인 및 개인 데이터셋 격리 저장이 동작한다', async () => {
    const base = await startTestServer();

    const bad = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'user1', password: 'secret', inviteCode: 'wrong' }),
    });
    expect(bad.status).toBe(403);

    const reg1 = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'ochi',
        displayName: '오치',
        password: 'mypassword',
        inviteCode: 'test-squad',
        starterBuild: '소서리스 아크 스타터',
      }),
    });
    expect(reg1.status).toBe(201);
    const data1 = (await reg1.json()) as { token: string; defaultDatasetId: string; user: { username: string } };
    expect(data1.user.username).toBe('ochi');

    const saveRes = await fetch(`${base}/api/datasets/${data1.defaultDatasetId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${data1.token}`,
      },
      body: JSON.stringify({
        name: '1호기 아크',
        payload: { fortressGoldReserve: 99999 },
      }),
    });
    expect(saveRes.status).toBe(200);

    const reg2 = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'friend2',
        displayName: '파티원2',
        password: 'pw22',
        inviteCode: 'test-squad',
      }),
    });
    const data2 = (await reg2.json()) as { token: string };

    const hijack = await fetch(`${base}/api/datasets/${data1.defaultDatasetId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${data2.token}`,
      },
      body: JSON.stringify({ name: '해킹시도', payload: {} }),
    });
    expect(hijack.status).toBe(400);

    const pub = await fetch(`${base}/api/squad/shared`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${data1.token}`,
      },
      body: JSON.stringify({
        kind: 'poi',
        title: '5막 사원 구역 정신력 보스 위치',
        subtitle: '북동쪽 제단 뒤 숨겨진 통로',
        payload: { act: 5, zone: '오리아스 사원 구역' },
      }),
    });
    expect(pub.status).toBe(201);

    const sharedList = await fetch(`${base}/api/squad/shared?kind=poi`, {
      headers: { Authorization: `Bearer ${data2.token}` },
    });
    const sharedJson = (await sharedList.json()) as { items: Array<{ title: string }> };
    expect(sharedJson.items).toHaveLength(1);
    expect(sharedJson.items[0].title).toContain('정신력 보스');

    const loginOk = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ochi', password: 'mypassword' }),
    });
    expect(loginOk.status).toBe(200);

    const loginFail = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ochi', password: 'wrong' }),
    });
    expect(loginFail.status).toBe(400);
  });

  it('기본 설정에서는 10명 제한이 해제되어 12명 이상 가입할 수 있고, 공개 모드에서는 초대코드 없이 가입된다', async () => {
    const base = await startTestServer({ inviteCode: '' });
    const health = (await (await fetch(`${base}/api/health`)).json()) as {
      maxUsers: number;
      inviteRequired: boolean;
      publicSharesEnabled: boolean;
    };
    expect(health.maxUsers).toBe(0);
    expect(health.inviteRequired).toBe(false);
    expect(health.publicSharesEnabled).toBe(true);

    for (let i = 1; i <= 12; i++) {
      const r = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: `exile${i}`, password: 'pass' }),
      });
      expect(r.status).toBe(201);
    }
  });

  it('명시적으로 maxUsers를 지정하면 해당 정원을 강제한다', async () => {
    const base = await startTestServer({ maxUsers: 3, maxSquadMembers: 3 });
    for (let i = 1; i <= 3; i++) {
      const r = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: `cap${i}`, password: 'pass', inviteCode: 'test-squad' }),
      });
      expect(r.status).toBe(201);
    }
    const fourth = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'cap4', password: 'pass', inviteCode: 'test-squad' }),
    });
    expect(fourth.status).toBe(400);
  });

  it('파티 방을 새로 만들고 방별 멤버와 공유 보드가 격리된다', async () => {
    const base = await startTestServer();
    const r1 = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alpha', password: 'pass', inviteCode: 'test-squad' }),
    });
    const u1 = (await r1.json()) as { token: string };

    const r2 = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'beta', password: 'pass', inviteCode: 'test-squad' }),
    });
    const u2 = (await r2.json()) as { token: string };

    // alpha creates a new isolated party room
    const roomRes = await fetch(`${base}/api/squad/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({ name: '길드 1팀', inviteCode: 'guild-team-1' }),
    });
    expect(roomRes.status).toBe(201);
    const { squad } = (await roomRes.json()) as { squad: { id: string; inviteCode: string; memberCount: number } };
    expect(squad.inviteCode).toBe('guild-team-1');
    expect(squad.memberCount).toBe(1);

    // alpha posts to guild-team-1 shared board
    await fetch(`${base}/api/squad/shared`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({ kind: 'regex', title: '길드 비밀 정규식', subtitle: 'T15', payload: { regex: '"희귀"' } }),
    });

    // beta (still in default room) cannot see guild-team-1 shared board or alpha
    const betaShared = (await (
      await fetch(`${base}/api/squad/shared`, { headers: { Authorization: `Bearer ${u2.token}` } })
    ).json()) as { items: unknown[] };
    expect(betaShared.items).toHaveLength(0);

    // gamma registers directly using guild-team-1 invite code and sees alpha's item
    const r3 = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'gamma', password: 'pass', inviteCode: 'guild-team-1' }),
    });
    expect(r3.status).toBe(201);
    const u3 = (await r3.json()) as { token: string };
    const gammaShared = (await (
      await fetch(`${base}/api/squad/shared`, { headers: { Authorization: `Bearer ${u3.token}` } })
    ).json()) as { items: Array<{ title: string }> };
    expect(gammaShared.items).toHaveLength(1);
    expect(gammaShared.items[0].title).toBe('길드 비밀 정규식');
  });

  it('비로그인 공개 단축 공유 링크(/b/:id)를 생성하고 조회·조회수 집계를 수행한다', async () => {
    const base = await startTestServer();
    const createRes = await fetch(`${base}/api/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'build',
        title: '아크 스톰위버 1.0 스타터',
        subtitle: '소서리스 · 스톰위버 Lv.84',
        authorName: '갤럼유배자',
        payload: { code: 'WLP2:eyJ0ZXN0IjoxfQ==' },
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; path: string };
    expect(created.path).toBe(`/b/${created.id}`);

    const getRes = await fetch(`${base}/api/share/${created.id}`);
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as { share: { title: string; views: number; payload: { code: string } } };
    expect(fetched.share.title).toBe('아크 스톰위버 1.0 스타터');
    expect(fetched.share.views).toBe(1);
    expect(fetched.share.payload.code).toBe('WLP2:eyJ0ZXN0IjoxfQ==');

    // Direct HTML visit to /b/:id works even without dist/index.html
    const htmlRes = await fetch(`${base}/b/${created.id}`);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain('아크 스톰위버 1.0 스타터');

    // Invalid share kind is rejected
    const badKind = await fetch(`${base}/api/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'executable', title: 'bad', payload: {} }),
    });
    expect(badKind.status).toBe(400);
  });

  it('pobb.in 프록시는 허용되지 않은 URL을 차단하고 레이트 리밋을 적용한다', async () => {
    const base = await startTestServer({ disableRateLimit: false });
    const bad1 = await fetch(`${base}/api/import/pobb?url=${encodeURIComponent('https://evil.com/abc/raw')}`);
    expect(bad1.status).toBe(400);
    const bad2 = await fetch(`${base}/api/import/pobb?url=${encodeURIComponent('https://pobb.in/abc/raw?x=1')}`);
    expect(bad2.status).toBe(400);
    // Strict /api/import/pobb contract rejects bare /ID, www.pobb.in, and /xml
    const bad3 = await fetch(`${base}/api/import/pobb?url=${encodeURIComponent('https://pobb.in/abc123')}`);
    expect(bad3.status).toBe(400);
    const bad4 = await fetch(`${base}/api/import/pobb?url=${encodeURIComponent('https://www.pobb.in/abc123/raw')}`);
    expect(bad4.status).toBe(400);
    const bad5 = await fetch(`${base}/api/import/pobb?url=${encodeURIComponent('https://pobb.in/abc123/xml')}`);
    expect(bad5.status).toBe(400);
    // Valid URL hits skipExternalFetch guard cleanly (503) rather than 400
    const okFormat = await fetch(`${base}/api/import/pobb?url=${encodeURIComponent('https://pobb.in/abc123/raw')}`);
    expect(okFormat.status).toBe(503);

    // /api/import/url requires session auth (blocks anonymous CORS proxy abuse)
    const anonImport = await fetch(
      `${base}/api/import/url?url=${encodeURIComponent('https://mobalytics.gg/ko/poe-2/builds/test')}`,
    );
    expect(anonImport.status).toBe(401);

    // Register a test user to verify authenticated /api/import/url allowlist tightening
    const reg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'import_guard_user', password: 'secret', inviteCode: 'test-squad' }),
    });
    const { token } = (await reg.json()) as { token: string };
    const authHeaders = { Authorization: `Bearer ${token}` };
    for (const disallowed of [
      'https://raw.githubusercontent.com/user/repo/main/data.json',
      'https://gist.githubusercontent.com/user/id/raw/file.txt',
      'https://poeplanner.com/other',
      'https://pathofexile2.wiki.fextralife.com/About',
      'https://pob.cool/a/b/c',
    ]) {
      const rejected = await fetch(`${base}/api/import/url?url=${encodeURIComponent(disallowed)}`, {
        headers: authHeaders,
      });
      expect(rejected.status).toBe(400);
    }
    const allowedGuide = await fetch(
      `${base}/api/import/url?url=${encodeURIComponent('https://mobalytics.gg/ko/poe-2/builds/test')}`,
      { headers: authHeaders },
    );
    expect(allowedGuide.status).toBe(503);
    const allowedPlanner = await fetch(
      `${base}/api/import/url?url=${encodeURIComponent('https://poeplanner.com/poe2/abc123')}`,
      { headers: authHeaders },
    );
    expect(allowedPlanner.status).toBe(503);
    for (const v3Allowed of [
      'https://app.mobalytics.gg/poe-2/builds/spark',
      'https://poe2.poedb.tw/kr/Spark',
      'https://www.inven.co.kr/board/poe2/6255/1234',
      'https://m.inven.co.kr/board/poe2/6255/1234',
      'https://pobb.in/u/Mr.Waggle/AbCd1234/raw',
    ]) {
      const res = await fetch(`${base}/api/import/url?url=${encodeURIComponent(v3Allowed)}`, {
        headers: authHeaders,
      });
      expect(res.status, v3Allowed).toBe(503);
    }

    // Exceeding share rate limit (20/min) triggers 429 even when caller spoofs X-Forwarded-For (trustProxy=false)
    let saw429 = false;
    for (let i = 0; i < 25; i++) {
      const res = await fetch(`${base}/api/share`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `203.0.113.${i + 1}`,
        },
        body: JSON.stringify({ kind: 'regex', title: `rx-${i}`, payload: { regex: '"희귀"' } }),
      });
      if (res.status === 429) {
        saw429 = true;
        break;
      }
    }
    expect(saw429).toBe(true);
  });

  it('maxMembers: 0으로 방 정원 상한을 우회할 수 없으며, 재시작 시 기본 초대코드 충돌로 크래시하지 않는다', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-squad-reboot-'));
    const dbFile = path.join(tmpDir, 'squad.db');
    try {
      const base = await startTestServer({ dbPath: dbFile, inviteCode: 'first-code', maxSquadMembers: 5 });
      const reg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'owner1', password: 'pass', inviteCode: 'first-code' }),
      });
      const { token } = (await reg.json()) as { token: string };

      // Passing maxMembers: 0 must clamp to server cap (5), never 0 (unlimited)
      const room0 = await fetch(`${base}/api/squad/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: '상한 우회 시도', maxMembers: 0 }),
      });
      expect(room0.status).toBe(201);
      const room0Json = (await room0.json()) as { squad: { maxMembers: number; inviteCode: string } };
      expect(room0Json.squad.maxMembers).toBe(5);
      expect(room0Json.squad.inviteCode).toMatch(/^wl-[0-9a-f]{16}$/);

      // Reserved 'open-lobby' invite code is rejected
      const reserved = await fetch(`${base}/api/squad/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: '예약어 테스트', inviteCode: 'open-lobby' }),
      });
      expect(reserved.status).toBe(400);

      // User creates a room with invite code 'next-operator-code'
      const colliding = await fetch(`${base}/api/squad/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: '선점 방', inviteCode: 'next-operator-code' }),
      });
      expect(colliding.status).toBe(201);

      // Shut down and reboot server with SQUAD_INVITE_CODE='next-operator-code' — must NOT crash!
      activeServer!.server.closeAllConnections?.();
      await new Promise<void>((resolve) => activeServer!.server.close(() => resolve()));
      activeServer!.store.close();
      activeServer = null;

      const rebootBase = await startTestServer({
        dbPath: dbFile,
        inviteCode: 'next-operator-code',
        maxSquadMembers: 8,
      });
      const health = await fetch(`${rebootBase}/api/health`);
      expect(health.status).toBe(200);
    } finally {
      if (activeServer) {
        activeServer.server.closeAllConnections?.();
        await new Promise<void>((resolve) => activeServer!.server.close(() => resolve()));
        activeServer.store.close();
        activeServer = null;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('이코노미 시세 API가 5개 카테고리 23종 품목과 리그명을 반환한다', async () => {
    const base = await startTestServer();
    const resp = await fetch(`${base}/api/market/rates?league=${encodeURIComponent('Hardcore Conquerors')}`);
    expect(resp.status).toBe(200);
    const data = (await resp.json()) as { league: string; items: Array<{ category: string; priceEx: number }> };
    expect(data.league).toBe('Hardcore Conquerors');
    expect(data.items.length).toBeGreaterThanOrEqual(20);
    const categories = new Set(data.items.map((i) => i.category));
    expect(categories.has('currency')).toBe(true);
    expect(categories.has('conquest')).toBe(true);
    expect(categories.has('essence_rune')).toBe(true);
    expect(categories.has('omen_frag')).toBe(true);
    expect(categories.has('unique')).toBe(true);
  });

  it('정적 PoB2 JSON 데이터를 gzip 압축으로 서빙하고 경로 탈출(path traversal)을 차단한다', async () => {
    const base = await startTestServer();
    const treeResp = await fetch(`${base}/data/poe2-tree.json`, {
      headers: { 'Accept-Encoding': 'gzip' },
    });
    expect(treeResp.status).toBe(200);
    expect(treeResp.headers.get('cache-control')).toContain('max-age=3600');
    const treeJson = (await treeResp.json()) as { classes: unknown[] };
    expect(treeJson.classes.length).toBe(9);

    // Raw HTTP request (bypassing fetch URL normalization) must be blocked with 403
    const u = new URL(base);
    const rawStatus = await new Promise<number>((resolve, reject) => {
      const req = http.get(
        { hostname: u.hostname, port: Number(u.port), path: '/%2e%2e/package.json' },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
    });
    expect(rawStatus).toBe(403);
  });
});
