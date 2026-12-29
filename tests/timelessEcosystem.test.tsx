import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSquadServer } from '../server/index.mjs';
import { buildAiContextBlock } from '../src/ai/contextBuilder';
import { runAnalyzeTimelessSocketTool } from '../src/ai/timelessTool';
import { AI_TOOL_DEFS } from '../src/ai/toolRegistry';
import { TimelessTradeDock } from '../src/components/TimelessTradeDock';
import { createFreshAppStartupPob2State } from '../src/data/pob2Defaults';
import { rankPoolNotablesForBuild } from '../src/engine/timelessRanker';
import {
  CompositeTimelessSeedProvider,
  LocalLedgerProvider,
  OpenLutBinaryProvider,
  SquadServerSeedProvider,
  encodeOpenLutBinary,
  resolveSeedFromTable,
} from '../src/engine/timelessSeedProvider';
import { summarizeTimelessLiveListings } from '../src/engine/timelessTrade';
import { createMemoryVaultBackend } from '../src/services/localVaultDb';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import { squadApi } from '../src/services/squadApi';
import type { Trade2ApiListingEntry } from '../src/services/trade2Client';
import type { AppStore } from '../src/store/useAppStore';
import type { TimelessCatalog, TimelessProbeResult, TimelessSeedTable } from '../src/types/timeless';

const STATIC_FIXTURE_DIR = fileURLToPath(new URL('../public', import.meta.url));
const DATA_DIR = path.join(process.cwd(), 'public', 'data');
const catalog: TimelessCatalog = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'poe2-timeless-catalog.json'), 'utf8'),
);
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-socketables.json'), 'utf8')),
};

const SOCKET_28544 = catalog.sockets['1_0']['28544'];
const HEROIC_PALETTE = catalog.families.heroic.notables.map((n) => n.id);
const HATE_PALETTE = catalog.families.hate.notables.map((n) => n.id);

let activeServer: ReturnType<typeof createSquadServer> | null = null;

async function startTestServer() {
  const instance = createSquadServer({
    dbPath: ':memory:',
    inviteCode: 'timeless-test',
    skipExternalFetch: true,
    disableRateLimit: true,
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

describe('Phase 3B: Squad Server Shared Timeless Seed DB & 3-Layer Composite Provider', () => {
  it('supports CRUD, multi-member confirmations, squad room isolation, strict validation, and 3-layer precedence', async () => {
    const base = await startTestServer();

    // Unauthenticated request is rejected
    const unauth = await fetch(`${base}/api/squad/timeless-seeds`);
    expect(unauth.status).toBe(401);

    // Register two users in default squad and a third user in an isolated squad room
    const reg1 = await squadApi.register(base, {
      username: 'exile_a',
      displayName: '유배자A',
      password: 'password1',
      inviteCode: 'timeless-test',
      starterBuild: '위치',
    });
    const reg2 = await squadApi.register(base, {
      username: 'exile_b',
      displayName: '유배자B',
      password: 'password2',
      inviteCode: 'timeless-test',
      starterBuild: '레인저',
    });
    const reg3 = await squadApi.register(base, {
      username: 'exile_c',
      displayName: '유배자C',
      password: 'password3',
      inviteCode: 'timeless-test',
      starterBuild: '워리어',
    });
    await squadApi.createSquadRoom(base, reg3.token, { name: '별도 파티', inviteCode: 'isolated-room-1' });

    // Validation rejects out-of-range seeds, unknown sockets, out-of-radius nodes, unknown legion IDs, & Desecrated overrides
    await expect(
      squadApi.saveTimelessSeed(base, reg1.token, {
        treeVersion: '1_0',
        socketId: '28544',
        family: 'heroic',
        seed: 99999,
        notables: { '13542': 'kalguur_notable30' },
      }),
    ).rejects.toThrow();

    await expect(
      squadApi.saveTimelessSeed(base, reg1.token, {
        treeVersion: '1_0',
        socketId: '999999', // unknown socketId
        family: 'heroic',
        seed: 5112,
        notables: { '13542': 'kalguur_notable30' },
      }),
    ).rejects.toThrow();

    await expect(
      squadApi.saveTimelessSeed(base, reg1.token, {
        treeVersion: '1_0',
        socketId: '28544',
        family: 'heroic',
        seed: 5112,
        notables: { '2254': 'kalguur_notable30' }, // node 2254 is outside socket 28544 radius
      }),
    ).rejects.toThrow();

    await expect(
      squadApi.saveTimelessSeed(base, reg1.token, {
        treeVersion: '1_0',
        socketId: '28544',
        family: 'heroic',
        seed: 5112,
        notables: { '13542': 'kalguur_notable99' }, // nonexistent catalog notable
      }),
    ).rejects.toThrow();

    await expect(
      squadApi.saveTimelessSeed(base, reg1.token, {
        treeVersion: '1_0',
        socketId: '28544',
        family: 'hate',
        seed: 12345,
        notables: { '13542': 'abyss_notable_override_8' },
      }),
    ).rejects.toThrow();

    // User A posts seed #5112 -> confirmations = 1
    const first = await squadApi.saveTimelessSeed(base, reg1.token, {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
      leader: 'Vorana',
      notables: { '13542': 'kalguur_notable30', '33922': 'kalguur_notable1' },
    });
    expect(first.record.confirmations).toBe(1);
    expect(first.record.authorName).toBe('유배자A');

    // User A re-submitting identical mapping stays idempotent (confirmations stays 1)
    const repeatSameUser = await squadApi.saveTimelessSeed(base, reg1.token, {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
      notables: { '33922': 'kalguur_notable1', '13542': 'kalguur_notable30' },
    });
    expect(repeatSameUser.record.confirmations).toBe(1);

    // User B confirming identical mapping increments confirmations to 2!
    const confirmed = await squadApi.saveTimelessSeed(base, reg2.token, {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
      notables: { '13542': 'kalguur_notable30', '33922': 'kalguur_notable1' },
    });
    expect(confirmed.record.confirmations).toBe(2);

    // Conflicting overwrite by non-author User B returns 409 Conflict and preserves author + confirmations
    const conflictResp = await fetch(`${base}/api/squad/timeless-seeds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reg2.token}` },
      body: JSON.stringify({
        treeVersion: '1_0',
        socketId: '28544',
        family: 'heroic',
        seed: 5112,
        notables: { '13542': 'kalguur_notable5' },
      }),
    });
    expect(conflictResp.status).toBe(409);
    const afterConflict = await squadApi.listTimelessSeeds(base, reg1.token, {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
    });
    expect(afterConflict.records[0].authorName).toBe('유배자A');
    expect(afterConflict.records[0].confirmations).toBe(2);
    expect(afterConflict.records[0].leader).toBe('Vorana');

    // Original author User A updating mapping resets confirmations and drops stale leader when omitted
    const authorEdit = await squadApi.saveTimelessSeed(base, reg1.token, {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
      notables: { '13542': 'kalguur_notable30', '33922': 'kalguur_notable2' },
    });
    expect(authorEdit.record.confirmations).toBe(1);
    expect(authorEdit.record.leader).toBeUndefined();

    // User C in isolated room sees 0 seeds
    const isolatedList = await squadApi.listTimelessSeeds(base, reg3.token, {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
    });
    expect(isolatedList.total).toBe(0);
    expect(isolatedList.records).toHaveLength(0);

    // Non-author User B cannot delete User A's record
    await expect(
      squadApi.deleteTimelessSeed(base, reg2.token, {
        treeVersion: '1_0',
        socketId: '28544',
        family: 'heroic',
        seed: 5112,
      }),
    ).rejects.toThrow();

    // Batch upload saves valid rows, skips invalid/conflicting rows, and reports per-item error details
    const batchRes = await squadApi.saveTimelessSeedsBatch(base, reg2.token, [
      {
        treeVersion: '1_0',
        socketId: '28544',
        family: 'heroic',
        seed: 2500,
        notables: { '13542': 'kalguur_notable5' },
      },
      {
        treeVersion: '1_0',
        socketId: '28544',
        family: 'heroic',
        seed: 12, // invalid (< 100) -> skipped with index 1
        notables: { '13542': 'kalguur_notable5' },
      },
      {
        treeVersion: '1_0',
        socketId: '28544',
        family: 'heroic',
        seed: 5112, // conflicting non-author overwrite -> skipped with status 409
        notables: { '13542': 'kalguur_notable9' },
      },
    ]);
    expect(batchRes.saved).toBe(1);
    expect(batchRes.skipped).toBe(2);
    expect(batchRes.errors).toHaveLength(2);
    expect(batchRes.errors![0]).toMatchObject({ index: 1, seed: 12, status: 400 });
    expect(batchRes.errors![1]).toMatchObject({ index: 2, seed: 5112, status: 409 });

    // 3-layer CompositeTimelessSeedProvider: Local > Squad > Open LUT
    const colCount = SOCKET_28544.notableIds.length;
    const idx13542 = SOCKET_28544.notableIds.indexOf('13542');
    const idx33922 = SOCKET_28544.notableIds.indexOf('33922');
    const lutMatrix = new Uint16Array(3 * colCount);
    lutMatrix[idx13542] = 1; // seed 1000 (LUT only)
    lutMatrix[colCount + idx13542] = 2; // seed 2500 (overridden by Squad!)
    lutMatrix[colCount + idx33922] = 3; // seed 2500 extra notable cleared by Squad override!
    lutMatrix[2 * colCount + idx13542] = 4; // seed 5112 (overridden by Squad AND then by Local!)
    const lutTable: TimelessSeedTable = {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      notableNodeIds: SOCKET_28544.notableIds,
      notablePalette: HEROIC_PALETTE,
      seeds: new Int32Array([1000, 2500, 5112]),
      matrix: lutMatrix,
      coverage: { knownSeeds: 3, totalSeeds: 7901, kind: 'crowd_local', labelKo: 'Test LUT' },
    };
    const lut = new OpenLutBinaryProvider();
    await lut.loadBinary(await encodeOpenLutBinary(lutTable, 'Test LUT'), catalog);

    const squad = new SquadServerSeedProvider(catalog, () => ({ serverUrl: base, token: reg1.token }));
    const refreshed = await squad.refreshSocket('1_0', '28544', 'heroic');
    expect(refreshed.count).toBe(2);

    const local = new LocalLedgerProvider(catalog, createMemoryVaultBackend());
    await local.saveSeed({
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
      notables: { '13542': 'kalguur_notable37' }, // Local wins over Squad & LUT!
    });

    const composite = new CompositeTimelessSeedProvider(local, lut, squad);
    const merged = await composite.getSocketTable('1_0', '28544', 'heroic');
    expect(merged).not.toBeNull();
    expect(Array.from(merged!.seeds)).toEqual([1000, 2500, 5112]);
    // Seed 1000 -> LUT
    expect(resolveSeedFromTable(merged!, 1000)).toEqual({ '13542': HEROIC_PALETTE[0] });
    // Seed 2500 -> Squad (replaces entire row so LUT's 33922 is cleared!)
    expect(resolveSeedFromTable(merged!, 2500)).toEqual({ '13542': 'kalguur_notable5' });
    // Seed 5112 -> Local (highest precedence over Squad and LUT!)
    expect(resolveSeedFromTable(merged!, 5112)).toEqual({ '13542': 'kalguur_notable37' });
    expect(await composite.resolveSeed({ treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 2500 })).toEqual({
      '13542': 'kalguur_notable5',
    });

    // Author User A deletes seed #5112 cleanly
    const del = await squadApi.deleteTimelessSeed(base, reg1.token, {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
    });
    expect(del.deleted).toBe(true);
  });

  it('paginates >2000 squad seeds cleanly, rolls back batch DB write failures, and ignores late writes after logout', async () => {
    // 1. Keyset pagination > 2000 records against real server
    const base = await startTestServer();
    const reg = await squadApi.register(base, {
      username: 'pager_user',
      displayName: '페이저',
      password: 'password1',
      inviteCode: 'timeless-test',
      starterBuild: '위치',
    });
    // Bulk-seed 2,005 rows directly into the test server's SQLite store (seeds 100..2104)
    const serverStore = activeServer!.store as unknown as {
      db: { exec: (sql: string) => void; prepare: (sql: string) => { run: (...args: unknown[]) => void } };
    };
    const now = new Date().toISOString();
    serverStore.db.exec('BEGIN IMMEDIATE');
    const insertStmt = serverStore.db.prepare(
      `INSERT INTO timeless_seeds (
        squad_id, tree_version, socket_id, family, seed, leader,
        notables_json, author_id, author_name, confirmers_json, confirmations, updated_at
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 1, ?)`,
    );
    const notablesJson = JSON.stringify({ '13542': 'kalguur_notable1' });
    const confirmersJson = JSON.stringify([reg.user.id]);
    for (let s = 100; s < 2105; s += 1) {
      insertStmt.run(reg.user.squadId ?? 'sq-default', '1_0', '28544', 'heroic', s, notablesJson, reg.user.id, reg.user.displayName, confirmersJson, now);
    }
    serverStore.db.exec('COMMIT');

    let conn = { serverUrl: base, token: reg.token as string | null };
    const squad = new SquadServerSeedProvider(catalog, () => conn);
    const refreshed = await squad.refreshSocket('1_0', '28544', 'heroic');
    expect(refreshed.count).toBe(2005);
    expect(refreshed.total).toBe(2005);
    expect(await squad.resolveSeed({ treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 2104 })).toEqual({
      '13542': 'kalguur_notable1',
    });

    // 2. Late publishSeed completing after logout + clearCache must NOT repopulate cache
    let resolvePublish!: (val: { record: Awaited<ReturnType<typeof squadApi.saveTimelessSeed>>['record'] }) => void;
    const deferredPublish = new Promise<{ record: Awaited<ReturnType<typeof squadApi.saveTimelessSeed>>['record'] }>((r) => {
      resolvePublish = r;
    });
    const fakeTransport = {
      ...squadApi,
      saveTimelessSeed: vi.fn(() => deferredPublish),
    };
    const gatedSquad = new SquadServerSeedProvider(catalog, () => conn, fakeTransport);
    const pendingWrite = gatedSquad.publishSeed({
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 3333,
      notables: { '13542': 'kalguur_notable5' },
    });
    // User logs out while write is in flight
    conn = { serverUrl: base, token: null };
    gatedSquad.clearCache();
    resolvePublish({
      record: {
        squadId: 'sq-default',
        treeVersion: '1_0',
        socketId: '28544',
        family: 'heroic',
        seed: 3333,
        notables: { '13542': 'kalguur_notable5' },
        source: 'squad',
        authorId: reg.user.id,
        authorName: reg.user.displayName,
        confirmations: 1,
        updatedAt: Date.now(),
        updatedAtIso: now,
      },
    });
    await pendingWrite;
    expect(await gatedSquad.resolveSeed({ treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 3333 })).toBeNull();

    // 3. Unexpected SQLite write error inside batch upload returns HTTP 500 and rolls back atomically
    serverStore.db.exec(`
      CREATE TRIGGER fail_seed_4501 BEFORE INSERT ON timeless_seeds
      WHEN NEW.seed = 4501
      BEGIN
        SELECT RAISE(ABORT, 'simulated sqlite write failure');
      END;
    `);
    const dbFailResp = await fetch(`${base}/api/squad/timeless-seeds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reg.token}` },
      body: JSON.stringify({
        records: [
          { treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 4500, notables: { '13542': 'kalguur_notable1' } },
          { treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 4501, notables: { '13542': 'kalguur_notable2' } },
        ],
      }),
    });
    expect(dbFailResp.status).toBe(500);
    // Seed 4500 must have been rolled back atomically!
    const rolledBack = await squadApi.listTimelessSeeds(base, reg.token, {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 4500,
    });
    expect(rolledBack.records).toHaveLength(0);
  });
});

describe('Phase 6A: Live Trade2 Timeless Listing Summarizer & Explicit-Click Dock', () => {
  it('parses live EN/KO Timeless listings, detects instant-buy and Undying Hate Desecrated matches', () => {
    const entries: Trade2ApiListingEntry[] = [
      {
        id: 'list-1',
        listing: {
          method: 'securable',
          indexed: '2026-12-29T12:00:00Z',
          account: { name: 'exile_seller', lastCharacterName: 'AbyssMerchant' },
          price: { type: '~b/o', amount: 3, currency: 'divine' },
          whisper: '@AbyssMerchant Hi, buy Undying Hate',
        },
        item: {
          name: 'Undying Hate',
          typeLine: 'Timeless Jewel',
          explicitMods: [
            'Glorifying the defilement of 12345 souls in tribute to Amanamu',
            'Passives in radius are Conquered by the Abyssals',
          ],
          desecratedMods: ['One Conquered Notable Passive Skill becomes Calloused Marrow'],
        },
      },
      {
        id: 'list-2',
        listing: {
          method: 'online',
          account: { name: 'kakao_seller' },
          price: { type: '~price', amount: 45, currency: 'exalted' },
        },
        item: {
          name: '죽지 않는 증오',
          typeLine: '무궁한 주얼',
          explicitMods: ['아마나무에게 바치는 영혼 18888개를 더럽힌 것을 찬미함'],
          desecratedMods: ['정복된 주요 패시브 스킬 1개가 못 박인 골수(으)로 변경됨'],
        },
      },
    ];

    const summary = summarizeTimelessLiveListings(entries, {
      family: 'hate',
      total: 14,
      browserUrl: 'https://poe2.kakaogames.com/trade/search/poe2/Conquerors/abc123',
      fetchedAt: '2026-12-29T12:01:00Z',
      desecratedIds: ['abyss_notable_override_8', 'abyss_notable_override_24'],
      catalog,
    });

    expect(summary.total).toBe(14);
    expect(summary.fetched).toBe(2);
    expect(summary.lowestPriceLabel).toBe('3 디바인');
    expect(summary.listings).toHaveLength(2);
    expect(summary.listings[0]).toMatchObject({
      id: 'list-1',
      seed: 12345,
      leader: 'Amanamu',
      priceLabel: '3 디바인',
      instantBuy: true,
      matchedDesecratedIds: ['abyss_notable_override_8'],
    });
    expect(summary.listings[1]).toMatchObject({
      id: 'list-2',
      seed: 18888,
      leader: 'Amanamu',
      priceLabel: '45 엑잘',
      instantBuy: false,
      matchedDesecratedIds: ['abyss_notable_override_8'],
    });
  });

  it('renders explicit 라이브 최저가 조회 button in TimelessTradeDock without auto-fetching', () => {
    const liveFetcher = vi.fn();
    const html = renderToStaticMarkup(
      <TimelessTradeDock
        catalog={catalog}
        family="heroic"
        league="Conquerors of Wraeclast"
        leader="Vorana"
        onChangeLeader={() => undefined}
        keystoneRanks={rankPoolNotablesForBuild(catalog, 'heroic', null, 'dps').keystones}
        desecratedIds={[]}
        pageSeeds={[5112, 6200]}
        pickedSeeds={[]}
        activeSeed={5112}
        activeAlternativeSeeds={[]}
        liveFetcher={liveFetcher}
      />,
    );
    expect(html).toContain('라이브 최저가 조회');
    expect(liveFetcher).not.toHaveBeenCalled();
  });
});

describe('Phase 6B: AI Coach analyze_timeless_socket Read-Only Tool & Context', () => {
  const WITCH_NODES = [
    '54447', '44871', '56216', '9485', '60685', '1826', '39037', '11672', '40783',
    '15358', '10320', '14548', '3443', '55180', '28544', '21540', '27658', '13542',
    '24035', '60741', '33922', '30346', '29695', '43736', '2254',
  ];

  function makeStore(): AppStore {
    const base = createFreshAppStartupPob2State();
    return {
      activeView: 'build',
      buildSubTab: 'tree',
      selectedLeague: 'Conquerors of Wraeclast',
      pob2Bundle: bundle,
      pob2State: {
        ...base,
        classId: 'Witch',
        ascendancyId: 'Infernalist',
        patchMode: '1.0',
        treeVersion: '1_0',
        allocatedNodeIds: WITCH_NODES,
        timelessOverrides: {
          '28544': {
            family: 'heroic',
            seed: 5112,
            leader: 'Vorana',
            conqueredNotables: { '13542': 'kalguur_notable30' },
          },
        },
      },
      pob2Report: null,
      deathLogs: [],
      parsedItem: null,
      listingCandidates: [],
    } as unknown as AppStore;
  }

  it('registers analyze_timeless_socket in AI_TOOL_DEFS and analyzes both Heroic & Hate with PoB2 probe + local seeds', async () => {
    expect(AI_TOOL_DEFS.some((t) => t.name === 'analyze_timeless_socket')).toBe(true);

    const store = makeStore();
    const ledger = new LocalLedgerProvider(catalog, createMemoryVaultBackend());
    await ledger.saveSeed({
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
      leader: 'Vorana',
      notables: { '13542': 'kalguur_notable30', '33922': 'kalguur_notable1' },
    });

    const mockProbe = vi.fn(async (_pob, _bundle, req): Promise<TimelessProbeResult> => {
      const palette = req.family === 'heroic' ? HEROIC_PALETTE : HATE_PALETTE;
      return {
        family: req.family,
        dpsMetric: 'CombinedDPS',
        baseDps: 10000,
        baseEhp: 20000,
        baseTribute: 0,
        probedTribute: req.extraTribute ?? 0,
        notables: palette.map((id, idx) => ({
          id,
          name: id,
          parsed: true,
          dpsDelta100: (idx + 1) * 1000,
          ehpDelta100: (palette.length - idx) * 400,
        })),
        desecrated:
          req.family === 'hate'
            ? [
                { id: 'abyss_notable_override_24', name: 'Kingslayer', parsed: true, dpsDelta100: 25000, ehpDelta100: 0 },
                { id: 'abyss_notable_override_8', name: 'Calloused Marrow', parsed: true, dpsDelta100: 0, ehpDelta100: 15000 },
              ]
            : [],
        keystones:
          req.family === 'heroic'
            ? [
                { id: 'kalguur_keystone_1', name: 'Black Scythe Training', leader: 'Vorana', parsed: true, dpsDelta100: 1500, ehpDelta100: 4000 },
                { id: 'kalguur_keystone_3', name: 'Heroic Tragedy', leader: 'Olroth', parsed: true, dpsDelta100: 5000, ehpDelta100: -1000 },
              ]
            : [
                { id: 'abyss_keystone_1', name: 'Sacrifice of Blood', leader: 'Amanamu', parsed: true, dpsDelta100: 4000, ehpDelta100: 2000 },
              ],
        lostDps100: { '13542': 800, '33922': 500 },
        lostEhp100: { '13542': 400, '33922': 200 },
        unparsedNotables: [],
        ms: 95,
        calcs: 42,
      };
    });

    const result = await runAnalyzeTimelessSocketTool(
      { family: 'both', objective: 'dps', manualTribute: 115, topNotables: 4 },
      store,
      { catalog, probeFn: mockProbe, localLedger: ledger },
    );

    expect(result.ok).toBe(true);
    expect(mockProbe).toHaveBeenCalledTimes(2);
    const data = result.data as {
      engineVerified: string;
      targetSocket: { socketId: string };
      families: {
        heroic: {
          topNotables: Array<{ id: string }>;
          keystones: Array<{ leader: string }>;
          knownLocalSeeds: number;
          topKnownSeeds: Array<{ seed: number }>;
        };
        hate: {
          effectiveTribute: number;
          tributeBreakdown: { desecratedThreshold100Met: boolean };
          topDesecrated: Array<{ id: string; tributeThresholdMet: boolean }>;
        };
      };
    };
    expect(data.engineVerified).toBe('pob2');
    expect(data.targetSocket.socketId).toBe('28544');
    expect(data.families.heroic.topNotables).toHaveLength(4);
    expect(data.families.heroic.keystones[0].leader).toBe('Olroth');
    expect(data.families.heroic.knownLocalSeeds).toBe(1);
    expect(data.families.heroic.topKnownSeeds[0].seed).toBe(5112);
    expect(data.families.hate.effectiveTribute).toBe(115);
    expect(data.families.hate.tributeBreakdown.desecratedThreshold100Met).toBe(true);
    expect(data.families.hate.topDesecrated[0].id).toBe('abyss_notable_override_24');
    expect(data.families.hate.topDesecrated[0].tributeThresholdMet).toBe(true);

    // Unknown socket ID fails cleanly with available candidate sockets
    const badSock = await runAnalyzeTimelessSocketTool({ socketId: '9999999' }, store, { catalog });
    expect(badSock.ok).toBe(false);

    // Context builder exposes equipped timeless socket summary
    const ctx = buildAiContextBlock(store, {
      buildSummary: true,
      gearAndGaps: false,
      recentDeaths: false,
      appraisedItem: false,
    });
    expect(ctx).toContain('equippedTimelessSockets');
    expect(ctx).toContain('"seed":5112');
    expect(ctx).toContain('"leader":"Vorana"');
  });

  it('reports partial_pob2 on partial probe failure and ranks balanced known seeds by combined DPS%+EHP%', async () => {
    const store = makeStore();
    const ledger = new LocalLedgerProvider(catalog, createMemoryVaultBackend());
    // Seed 1001..1003: high DPS (+12%), bad EHP (-10%) -> balanced = +2%
    // Seed 2001: moderate DPS (+8%), huge EHP (+20%) -> balanced = +28% (must rank #1 under balanced!)
    for (const s of [1001, 1002, 1003]) {
      await ledger.saveSeed({
        treeVersion: '1_0',
        socketId: '28544',
        family: 'heroic',
        seed: s,
        notables: { '13542': HEROIC_PALETTE[0], '33922': HEROIC_PALETTE[0] },
      });
    }
    await ledger.saveSeed({
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 2001,
      notables: { '13542': HEROIC_PALETTE[1], '33922': HEROIC_PALETTE[1] },
    });

    const partialProbe = vi.fn(async (_pob, _bundle, req): Promise<TimelessProbeResult> => {
      if (req.family === 'hate') {
        throw new Error('simulated hate probe timeout');
      }
      return {
        family: 'heroic',
        dpsMetric: 'CombinedDPS',
        baseDps: 10000,
        baseEhp: 20000,
        baseTribute: 0,
        probedTribute: 0,
        notables: [
          { id: HEROIC_PALETTE[0], name: 'GlassCannon', parsed: true, dpsDelta100: 60000, ehpDelta100: -100000 }, // each +6% DPS, -5% EHP
          { id: HEROIC_PALETTE[1], name: 'BalancedNode', parsed: true, dpsDelta100: 40000, ehpDelta100: 200000 }, // each +4% DPS, +10% EHP
        ],
        desecrated: [],
        keystones: [
          { id: 'kalguur_keystone_1', name: 'Black Scythe Training', leader: 'Vorana', parsed: true, dpsDelta100: 0, ehpDelta100: 0 },
        ],
        lostDps100: {},
        lostEhp100: {},
        unparsedNotables: [],
        ms: 40,
        calcs: 20,
      };
    });

    const res = await runAnalyzeTimelessSocketTool(
      { family: 'both', objective: 'balanced', topNotables: 2 },
      store,
      { catalog, probeFn: partialProbe, localLedger: ledger },
    );
    expect(res.ok).toBe(true);
    expect(res.summaryKo).toContain('PoB2 부분 실측');
    const data = res.data as {
      engineVerified: string;
      families: {
        heroic: { engineVerified: string; topKnownSeeds: Array<{ seed: number }> };
        hate: { engineVerified: string; probeWarning?: string };
      };
    };
    expect(data.engineVerified).toBe('partial_pob2');
    expect(data.families.heroic.engineVerified).toBe('pob2');
    expect(data.families.hate.engineVerified).toBe('catalog_only');
    expect(data.families.hate.probeWarning).toContain('simulated hate probe timeout');
    expect(data.families.heroic.topKnownSeeds[0].seed).toBe(2001);
  });
});
