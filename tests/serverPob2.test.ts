import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSquadServer } from '../server/index.mjs';

const servers: Array<{ close: () => Promise<void>; tmpDir: string }> = [];

async function startServer(opts: { enableServerPob2: boolean }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-pob2-srv-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const { server } = createSquadServer({
    dbPath,
    skipExternalFetch: true,
    disableRateLimit: true,
    enableServerPob2: opts.enableServerPob2,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        resolve();
      });
    });
  servers.push({ close, tmpDir });
  return { baseUrl, close };
}

afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop()!;
    await s.close();
  }
});

describe('Opt-in Self-Hosted Server PoB2 Compute Fallback (WP-11)', () => {
  it('defaults to OFF and returns 503 on POST /api/pob2/calc while reporting disabled status', async () => {
    const { baseUrl } = await startServer({ enableServerPob2: false });

    const statusRes = await fetch(`${baseUrl}/api/pob2/status`);
    expect(statusRes.status).toBe(200);
    const status = await statusRes.json();
    expect(status.enabled).toBe(false);
    expect(status.available).toBe(false);

    const calcRes = await fetch(`${baseUrl}/api/pob2/calc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'outputs', args: '{}' }),
    });
    expect(calcRes.status).toBe(503);
  });

  it('when opted in (enableServerPob2: true), blocks disallowed methods & executes exact PoB2 Lua 5.4 WASM calc', async () => {
    const { baseUrl } = await startServer({ enableServerPob2: true });

    const statusRes = await fetch(`${baseUrl}/api/pob2/status`);
    const status = await statusRes.json();
    expect(status.enabled).toBe(true);
    expect(status.available).toBe(true);
    expect(status.runtime).toBe('server_pob2');

    // Disallowed method must be rejected with 400
    const badRes = await fetch(`${baseUrl}/api/pob2/calc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: '_readBad', args: '{}' }),
    });
    expect(badRes.status).toBe(400);

    // Real PoB2 build calculation via server fallback matches golden LuaJIT outputs bit-for-bit
    const xml = fs.readFileSync(
      path.resolve('tests/fixtures/pob2/sorceress-stormweaver-spark-es.xml'),
      'utf8',
    );
    const loadRes = await fetch(`${baseUrl}/api/pob2/calc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'loadBuild', args: JSON.stringify({ xml }) }),
    });
    expect(loadRes.status).toBe(200);
    const loaded = await loadRes.json();
    expect(loaded.ok).toBe(true);
    expect(loaded.result.summary.ascendClassName).toBe('Stormweaver');

    const outRes = await fetch(`${baseUrl}/api/pob2/calc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'outputs', args: '{}' }),
    });
    expect(outRes.status).toBe(200);
    const out = await outRes.json();
    expect(out.ok).toBe(true);
    expect(out.result.player.Life).toBe(1825);
    expect(out.result.player.EnergyShield).toBe(3155);
    expect(out.result.player.CombinedDPS).toBeCloseTo(2354.66, 4);
  }, 60_000);
});
