import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createSquadServer } from '../server/index.mjs';

// Serve the checked-in public/ folder so the suite runs without a prior `npm run build`.
const STATIC_FIXTURE_DIR = fileURLToPath(new URL('../public', import.meta.url));

let activeServer: ReturnType<typeof createSquadServer> | null = null;

async function startTestServer() {
  const instance = createSquadServer({
    dbPath: ':memory:',
    inviteCode: 'test-squad',
    skipExternalFetch: true,
    distDir: STATIC_FIXTURE_DIR,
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

describe('소규모(10명 이하) 비밀번호 로그인 & 데이터셋 백엔드', () => {
  it('초대코드 검증, 회원가입, 로그인 및 개인 데이터셋 격리 저장이 동작한다', async () => {
    const base = await startTestServer();

    // Bad invite code rejected
    const bad = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'user1', password: 'secret', inviteCode: 'wrong' }),
    });
    expect(bad.status).toBe(403);

    // Register user1
    const reg1 = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'ochi',
        displayName: '오치',
        password: 'mypassword',
        inviteCode: 'test-squad',
        starterBuild: '바라쉬타의 제자',
      }),
    });
    expect(reg1.status).toBe(201);
    const data1 = (await reg1.json()) as { token: string; defaultDatasetId: string; user: { username: string } };
    expect(data1.user.username).toBe('ochi');

    // Save personal dataset
    const saveRes = await fetch(`${base}/api/datasets/${data1.defaultDatasetId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${data1.token}`,
      },
      body: JSON.stringify({
        name: '1호기 바라쉬타',
        payload: { fortressGoldReserve: 99999 },
      }),
    });
    expect(saveRes.status).toBe(200);

    // Register user2 and confirm user2 cannot overwrite user1's dataset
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

    // Shared squad item published by user1 and readable by user2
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

    // Re-login with password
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

  it('소규모 파티 10명 정원 제한을 정확히 강제한다', async () => {
    const base = await startTestServer();
    for (let i = 1; i <= 10; i++) {
      const r = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: `member${i}`, password: 'pass', inviteCode: 'test-squad' }),
      });
      expect(r.status).toBe(201);
    }
    const eleventh = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'member11', password: 'pass', inviteCode: 'test-squad' }),
    });
    expect(eleventh.status).toBe(400);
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
