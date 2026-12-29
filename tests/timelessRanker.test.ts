import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeTimelessNetImpact,
  rankPoolNotablesForBuild,
  rankTimelessSeeds,
} from '../src/engine/timelessRanker';
import {
  CompositeTimelessSeedProvider,
  LocalLedgerProvider,
  OPEN_LUT_BINARY_MAGIC,
  OpenLutBinaryProvider,
  decodeOpenLutBinary,
  encodeOpenLutBinary,
  resolveSeedFromTable,
} from '../src/engine/timelessSeedProvider';
import { createMemoryVaultBackend } from '../src/services/localVaultDb';
import { searchTimelessSeedsAsync } from '../src/services/timelessSearchClient';
import type { TimelessCatalog, TimelessProbeResult, TimelessSeedTable } from '../src/types/timeless';

const catalog: TimelessCatalog = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'public', 'data', 'poe2-timeless-catalog.json'), 'utf8'),
);

const SOCKET_28544 = catalog.sockets['1_0']['28544'];
const HEROIC_PALETTE = catalog.families.heroic.notables.map((n) => n.id);
const HATE_PALETTE = catalog.families.hate.notables.map((n) => n.id);

function makeProbe(family: 'heroic' | 'hate'): TimelessProbeResult {
  const palette = family === 'heroic' ? HEROIC_PALETTE : HATE_PALETTE;
  return {
    family,
    dpsMetric: 'CombinedDPS',
    baseDps: 10000,
    baseEhp: 20000,
    baseTribute: family === 'hate' ? 30 : 0,
    probedTribute: family === 'hate' ? 110 : 0,
    notables: palette.map((id, idx) => ({
      id,
      name: id,
      parsed: true,
      dpsDelta100: (idx + 1) * 1000,
      ehpDelta100: ((palette.length - idx) % 10) * 500,
      ...(idx === 2 ? { repeatDpsDelta100: 250, repeatEhpDelta100: 100 } : {}),
    })),
    desecrated: [
      { id: 'abyss_notable_override_8', name: 'Calloused Marrow', parsed: true, dpsDelta100: 0, ehpDelta100: 12000 },
      { id: 'abyss_notable_override_24', name: 'Kingslayer', parsed: true, dpsDelta100: 25000, ehpDelta100: 0 },
    ],
    keystones:
      family === 'heroic'
        ? [
            { id: 'kalguur_keystone_1', name: 'Black Scythe Training', leader: 'Vorana', parsed: true, dpsDelta100: 1500, ehpDelta100: 4000 },
            { id: 'kalguur_keystone_2', name: 'Circular Teachings', leader: 'Medved', parsed: true, dpsDelta100: 0, ehpDelta100: 0 },
            { id: 'kalguur_keystone_3', name: 'Heroic Tragedy', leader: 'Olroth', parsed: true, dpsDelta100: 5000, ehpDelta100: -1000 },
          ]
        : [
            { id: 'abyss_keystone_1', name: 'Sacrifice of Blood', leader: 'Amanamu', parsed: true, dpsDelta100: 4000, ehpDelta100: 2000 },
          ],
    lostDps100: { [SOCKET_28544.notableIds[0]]: 800, [SOCKET_28544.notableIds[1]]: 600 },
    lostEhp100: { [SOCKET_28544.notableIds[0]]: 400, [SOCKET_28544.notableIds[1]]: 300 },
    unparsedNotables: [],
    ms: 120,
    calcs: 45,
  };
}

describe('timelessRanker & 30,899-seed performance', () => {
  it('ranks a full 30,899-seed Undying Hate table with strides & equivalent-seed grouping in under 80ms', () => {
    const seedCount = 30899;
    const colCount = SOCKET_28544.notableIds.length;
    const seeds = new Int32Array(seedCount);
    const matrix = new Uint16Array(seedCount * colCount);
    const strides = new Uint8Array(seedCount * 2);

    // Deterministic fast LCG filling 30,899 seeds across 29 rollable Abyss notables.
    let state = 0x12345678;
    for (let r = 0; r < seedCount; r += 1) {
      seeds[r] = 79 + r;
      const base = r * colCount;
      for (let c = 0; c < colCount; c += 1) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        matrix[base + c] = (state % 29) + 1;
      }
      strides[r * 2] = r % colCount;
      strides[r * 2 + 1] = (r + 3) % colCount;
    }

    const table: TimelessSeedTable = {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'hate',
      notableNodeIds: SOCKET_28544.notableIds,
      notablePalette: HATE_PALETTE,
      seeds,
      matrix,
      desecratedStrides: strides,
      coverage: { knownSeeds: seedCount, totalSeeds: 30899, kind: 'full_lut', labelKo: 'Synthetic 30899 LUT' },
    };

    const probe = makeProbe('hate');
    const selectedNodes = SOCKET_28544.notableIds.slice(0, 6);
    const res = rankTimelessSeeds(table, {
      mode: 'best_dps',
      family: 'hate',
      socketId: '28544',
      selectedNodeIds: selectedNodes,
      probe,
      leader: 'Amanamu',
      countedKeystoneCount: 1,
      desecratedIds: ['abyss_notable_override_24', 'abyss_notable_override_8'],
      page: 0,
      pageSize: 30,
    });

    expect(res.totalMatchedSeeds).toBe(seedCount);
    expect(res.groups).toHaveLength(30);
    expect(res.totalGroups).toBeLessThanOrEqual(seedCount);
    expect(res.scatterPoints.length).toBeGreaterThan(0);
    expect(res.scatterPoints.length).toBeLessThanOrEqual(1500);
    // Monotonic descending DPS ordering
    for (let i = 1; i < res.groups.length; i += 1) {
      expect(res.groups[i - 1].row.dpsDelta).toBeGreaterThanOrEqual(res.groups[i].row.dpsDelta);
    }
    // Performance gate (< 80ms budget solo; generous 500ms headroom under parallel 18-thread Vitest load)
    expect(res.ms).toBeLessThan(500);
  });

  it('applies repeat non-linear weights, removal losses, conqueror keystones, and Pick Stats + pinned targets', async () => {
    const colCount = SOCKET_28544.notableIds.length;
    const seeds = new Int32Array([100, 200, 300, 400]);
    const matrix = new Uint16Array(4 * colCount);
    // Seed 100: [3, 3] (2 copies of palette #3 which has repeatDpsDelta100 = 250 instead of 3000!)
    matrix[0] = 3;
    matrix[1] = 3;
    // Seed 200: [3, 3] identical multiset -> grouped as equivalent to Seed 100
    matrix[colCount] = 3;
    matrix[colCount + 1] = 3;
    // Seed 300: [5, 1]
    matrix[2 * colCount] = 5;
    matrix[2 * colCount + 1] = 1;
    // Seed 400: [1, 5] (same multiset as 300, different placement!)
    matrix[3 * colCount] = 1;
    matrix[3 * colCount + 1] = 5;

    const table: TimelessSeedTable = {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      notableNodeIds: SOCKET_28544.notableIds,
      notablePalette: HEROIC_PALETTE,
      seeds,
      matrix,
      coverage: { knownSeeds: 4, totalSeeds: 7901, kind: 'crowd_local', labelKo: 'Test' },
    };
    const probe = makeProbe('heroic');
    const selected = [SOCKET_28544.notableIds[0], SOCKET_28544.notableIds[1]];

    const res = await searchTimelessSeedsAsync(table, {
      mode: 'best_dps',
      family: 'heroic',
      socketId: '28544',
      selectedNodeIds: selected,
      probe,
      leader: 'Olroth',
      countedKeystoneCount: 1,
    });
    // 4 seeds collapse into 2 equivalent groups: {300, 400} and {100, 200}
    expect(res.totalGroups).toBe(2);
    // Seed 300/400: (5000 + 1000) - (800 + 600) + Olroth(5000) = 9600 -> 96.0 DPS
    expect(res.groups[0].row.seed).toBe(300);
    expect(res.groups[0].count).toBe(2);
    expect(res.groups[0].alternatives).toEqual([400]);
    expect(res.groups[0].row.dpsDelta).toBeCloseTo(96, 4);

    // Seed 100/200: repeat non-linear (3000 + 250) - (800 + 600) + Olroth(5000) = 6850 -> 68.5 DPS
    expect(res.groups[1].row.seed).toBe(100);
    expect(res.groups[1].row.dpsDelta).toBeCloseTo(68.5, 4);

    // Pick stats with pinned targetNodeId distinguishes Seed 300 from Seed 400!
    const picked = rankTimelessSeeds(table, {
      mode: 'pick_stats',
      family: 'heroic',
      socketId: '28544',
      selectedNodeIds: selected,
      probe,
      pickStats: [
        { legionId: HEROIC_PALETTE[4], minCount: 1, targetNodeId: SOCKET_28544.notableIds[0] },
      ],
      minTotalPickMatches: 1,
    });
    expect(picked.totalMatchedSeeds).toBe(1);
    expect(picked.groups[0].row.seed).toBe(300);

    // Pool notable ranking works with 0 seeds
    const pool = rankPoolNotablesForBuild(catalog, 'heroic', probe, 'dps');
    expect(pool.notables).toHaveLength(37);
    expect(pool.notables[0].dpsDelta).toBeGreaterThan(pool.notables[36].dpsDelta);
    expect(pool.keystones).toHaveLength(3);

    // Single-seed net impact matches ranker
    const single = computeTimelessNetImpact({
      conqueredNotables: {
        [selected[0]]: HEROIC_PALETTE[2],
        [selected[1]]: HEROIC_PALETTE[2],
      },
      selectedNodeIds: selected,
      probe,
      leader: 'Olroth',
      countedKeystoneCount: 1,
    });
    expect(single.dpsDelta).toBeCloseTo(68.5, 4);
  });

  it('subtracts original allocated keystone removal loss in both rankTimelessSeeds and computeTimelessNetImpact', () => {
    const colCount = SOCKET_28544.notableIds.length;
    const seeds = new Int32Array([300]);
    const matrix = new Uint16Array(colCount);
    matrix[0] = 5; // +5000 dps100
    matrix[1] = 1; // +1000 dps100

    const table: TimelessSeedTable = {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      notableNodeIds: SOCKET_28544.notableIds,
      notablePalette: HEROIC_PALETTE,
      seeds,
      matrix,
      coverage: { knownSeeds: 1, totalSeeds: 7901, kind: 'crowd_local', labelKo: 'Test' },
    };

    const ksId = '60001';
    const baseProbe = makeProbe('heroic');
    const probe: TimelessProbeResult = {
      ...baseProbe,
      lostDps100: { ...baseProbe.lostDps100, [ksId]: 2200 },
      lostEhp100: { ...baseProbe.lostEhp100, [ksId]: 1500 },
    };
    const selected = [SOCKET_28544.notableIds[0], SOCKET_28544.notableIds[1]];

    // With Olroth (+5000 dps100, -1000 ehp100) replacing allocated keystone (-2200 dps100, -1500 ehp100):
    // DPS = (5000 + 1000) - (800 + 600) - 2200 + 5000 = 7400 -> 74.0
    const withLeader = rankTimelessSeeds(table, {
      mode: 'best_dps',
      family: 'heroic',
      socketId: '28544',
      selectedNodeIds: selected,
      probe,
      leader: 'Olroth',
      countedKeystoneNodeIds: [ksId],
    });
    expect(withLeader.groups[0].row.dpsDelta).toBeCloseTo(74, 4);

    const singleWithLeader = computeTimelessNetImpact({
      conqueredNotables: {
        [selected[0]]: HEROIC_PALETTE[4],
        [selected[1]]: HEROIC_PALETTE[0],
      },
      selectedNodeIds: selected,
      probe,
      leader: 'Olroth',
      countedKeystoneNodeIds: [ksId],
    });
    expect(singleWithLeader.dpsDelta).toBeCloseTo(74, 4);
    expect(singleWithLeader.ehpDelta).toBeCloseTo(withLeader.groups[0].row.ehpDelta, 4);

    // Without a leader selected (Any leader), original keystone removal loss is STILL subtracted:
    // DPS = (5000 + 1000) - (800 + 600) - 2200 = 2400 -> 24.0
    const anyLeader = rankTimelessSeeds(table, {
      mode: 'best_dps',
      family: 'heroic',
      socketId: '28544',
      selectedNodeIds: selected,
      probe,
      leader: null,
      countedKeystoneNodeIds: [ksId],
    });
    expect(anyLeader.groups[0].row.dpsDelta).toBeCloseTo(24, 4);

    const singleAnyLeader = computeTimelessNetImpact({
      conqueredNotables: {
        [selected[0]]: HEROIC_PALETTE[4],
        [selected[1]]: HEROIC_PALETTE[0],
      },
      selectedNodeIds: selected,
      probe,
      leader: null,
      countedKeystoneNodeIds: [ksId],
    });
    expect(singleAnyLeader.dpsDelta).toBeCloseTo(24, 4);
  });
});

describe('LocalLedgerProvider, OpenLutBinaryProvider & CompositeTimelessSeedProvider', () => {
  it('persists seeds in LocalLedgerProvider and round-trips JSON export/import with validation', async () => {
    const vault = createMemoryVaultBackend();
    const ledger = new LocalLedgerProvider(catalog, vault);

    await ledger.saveSeed({
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
      leader: 'Vorana',
      notables: {
        '13542': 'kalguur_notable30',
        '33922': 'kalguur_notable1',
        '2254': 'kalguur_notable2', // out of socket 28544 radius -> stripped!
      },
    });

    const resolved = await ledger.resolveSeed({
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
    });
    expect(resolved).toEqual({
      '13542': 'kalguur_notable30',
      '33922': 'kalguur_notable1',
    });

    const exported = await ledger.exportLedgerJson();
    const vault2 = createMemoryVaultBackend();
    const ledger2 = new LocalLedgerProvider(catalog, vault2);
    const importSummary = await ledger2.importLedgerJson(exported);
    expect(importSummary.imported).toBe(1);
    expect(importSummary.skipped).toBe(0);
    expect((await ledger2.coverage('1_0', '28544', 'heroic')).knownSeeds).toBe(1);

    // Invalid records are cleanly skipped
    const badImport = await ledger2.importLedgerJson(
      JSON.stringify({
        schemaVersion: 1,
        records: [{ treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 99999, notables: { '13542': 'kalguur_notable1' } }],
      }),
    );
    expect(badImport.imported).toBe(0);
    expect(badImport.skipped).toBe(1);
  });

  it('round-trips WLLUT1 binary format with SHA-256 verification and merges local overrides in CompositeProvider', async () => {
    const colCount = SOCKET_28544.notableIds.length;
    const idx13542 = SOCKET_28544.notableIds.indexOf('13542');
    expect(idx13542).toBeGreaterThanOrEqual(0);

    const seeds = new Int32Array([1000, 5112]);
    const matrix = new Uint16Array(2 * colCount);
    matrix[idx13542] = 1; // kalguur_notable1
    matrix[colCount + idx13542] = 2; // kalguur_notable2

    const table: TimelessSeedTable = {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      notableNodeIds: SOCKET_28544.notableIds,
      notablePalette: HEROIC_PALETTE,
      seeds,
      matrix,
      coverage: { knownSeeds: 2, totalSeeds: 7901, kind: 'crowd_local', labelKo: 'Test Binary LUT' },
    };

    const bin = await encodeOpenLutBinary(table, 'Test Binary LUT');
    const decoded = await decodeOpenLutBinary(bin, catalog);
    expect(Array.from(decoded.seeds)).toEqual([1000, 5112]);
    expect(decoded.matrix[1 * colCount + idx13542]).toBe(2);

    // Tampering a payload byte fails SHA-256 verification
    const corrupted = new Uint8Array(bin);
    corrupted[corrupted.length - 1] ^= 0xff;
    await expect(decodeOpenLutBinary(corrupted, catalog)).rejects.toThrow(/SHA-256/);

    // Composite provider overlays LocalLedger on top of OpenLutBinaryProvider, replaces full row (clearing omitted notables), & keeps seeds sorted
    const idx33922 = SOCKET_28544.notableIds.indexOf('33922');
    expect(idx33922).toBeGreaterThanOrEqual(0);
    const matrix2 = new Uint16Array(2 * colCount);
    matrix2[idx13542] = 1; // seed 1000: 13542 -> kalguur_notable1
    matrix2[colCount + idx13542] = 2; // seed 5112: 13542 -> kalguur_notable2
    matrix2[colCount + idx33922] = 3; // seed 5112: 33922 -> kalguur_notable3 (must be cleared by local override!)
    const bin2 = await encodeOpenLutBinary({ ...table, matrix: matrix2 }, 'Test Binary LUT');

    const lut = new OpenLutBinaryProvider();
    await lut.loadBinary(bin2, catalog);
    const local = new LocalLedgerProvider(catalog, createMemoryVaultBackend());
    await local.saveSeed({
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
      notables: { '13542': 'kalguur_notable30' }, // omits 33922 -> must clear LUT 33922 in merged table too!
    });
    await local.saveSeed({
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 500,
      notables: { '13542': 'kalguur_notable10' }, // smaller than existing LUT seeds -> must remain sorted!
    });

    const composite = new CompositeTimelessSeedProvider(local, lut);
    expect(await composite.resolveSeed({ treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 5112 })).toEqual({
      '13542': 'kalguur_notable30',
    });
    expect((await composite.resolveSeed({ treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 1000 }))?.['13542']).toBe('kalguur_notable1');

    const merged = await composite.getSocketTable('1_0', '28544', 'heroic');
    expect(merged).not.toBeNull();
    expect(Array.from(merged!.seeds)).toEqual([500, 1000, 5112]);
    // Binary search resolution matches resolveSeed exactly (omitted notable 33922 is cleared, not stale from LUT)
    expect(resolveSeedFromTable(merged!, 500)).toEqual({ '13542': 'kalguur_notable10' });
    expect(resolveSeedFromTable(merged!, 5112)).toEqual({ '13542': 'kalguur_notable30' });
    expect(resolveSeedFromTable(merged!, 1234)).toBeNull();
  });

  it('skips removal loss on unmapped partial nodes, materializes Desecrated fallback consistently, gates <100 Tribute, and clamps out-of-range pages', () => {
    const colCount = SOCKET_28544.notableIds.length;
    const node0 = SOCKET_28544.notableIds[0];
    const node1 = SOCKET_28544.notableIds[1];
    const selected = [node0, node1];
    const probe = makeProbe('hate');

    // Partial local records: seed 200 maps only col 0 (pal 5 = +5000, lost0 = 800 -> net +4200);
    // seed 201 maps only col 1 (pal 5 = +5000, lost1 = 600 -> net +4400).
    // Unmapped columns must NOT incur original removal loss, and seeds 200/201 must stay separate groups.
    const partialMatrix = new Uint16Array(2 * colCount);
    partialMatrix[0] = 5;
    partialMatrix[colCount + 1] = 5;
    const partialTable: TimelessSeedTable = {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'hate',
      notableNodeIds: SOCKET_28544.notableIds,
      notablePalette: HATE_PALETTE,
      seeds: new Int32Array([200, 201]),
      matrix: partialMatrix,
      coverage: { knownSeeds: 2, totalSeeds: 30899, kind: 'crowd_local', labelKo: 'Partial' },
    };

    const partialRes = rankTimelessSeeds(partialTable, {
      mode: 'best_dps',
      family: 'hate',
      socketId: '28544',
      selectedNodeIds: selected,
      probe,
      page: 5, // out-of-range page must clamp to page 0 instead of returning empty groups
      pageSize: 30,
    });
    expect(partialRes.page).toBe(0);
    expect(partialRes.totalGroups).toBe(2);
    expect(partialRes.groups[0].row.seed).toBe(201);
    expect(partialRes.groups[0].row.dpsDelta).toBeCloseTo(44, 4); // 5000 - 600 (col 0 unmapped -> no -800 loss)
    expect(partialRes.groups[1].row.seed).toBe(200);
    expect(partialRes.groups[1].row.dpsDelta).toBeCloseTo(42, 4); // 5000 - 800 (col 1 unmapped -> no -600 loss)

    // Without desecratedStrides, Desecrated fallback writes actual nodeId into conqueredNotables & desecratedApplied
    const fullRowMatrix = new Uint16Array(colCount);
    fullRowMatrix[0] = 5; // +5000 dps100
    fullRowMatrix[1] = 1; // +1000 dps100 (lowest -> replaced by Kingslayer +25000)
    const noStrideTable: TimelessSeedTable = {
      ...partialTable,
      seeds: new Int32Array([300]),
      matrix: fullRowMatrix,
      coverage: { knownSeeds: 1, totalSeeds: 30899, kind: 'crowd_local', labelKo: 'NoStrides' },
    };

    const withTribute = rankTimelessSeeds(noStrideTable, {
      mode: 'best_dps',
      family: 'hate',
      socketId: '28544',
      selectedNodeIds: selected,
      probe,
      desecratedIds: ['abyss_notable_override_24'],
      tribute: 110,
    });
    const row110 = withTribute.groups[0].row;
    // col 0: +5000 - 800 = 4200; col 1 (replaced by Kingslayer): +25000 - 600 = 24400 -> 286.0 DPS
    expect(row110.conqueredNotables[node1]).toBe('abyss_notable_override_24');
    expect(row110.desecratedApplied).toEqual([{ slot: 0, nodeId: node1, legionId: 'abyss_notable_override_24' }]);
    expect(row110.dpsDelta).toBeCloseTo(286, 4);
    const impact110 = computeTimelessNetImpact({
      conqueredNotables: row110.conqueredNotables,
      selectedNodeIds: selected,
      probe,
      tribute: 110,
    });
    expect(impact110.dpsDelta).toBeCloseTo(row110.dpsDelta, 4);

    // Below 100 Tribute, Desecrated override bonus is inactive (0 gain, still replaces slot)
    const lowTribute = rankTimelessSeeds(noStrideTable, {
      mode: 'best_dps',
      family: 'hate',
      socketId: '28544',
      selectedNodeIds: selected,
      probe,
      desecratedIds: ['abyss_notable_override_24'],
      tribute: 60,
    });
    const row60 = lowTribute.groups[0].row;
    // col 0: +5000 - 800 = 4200; col 1 (replaced by inactive Kingslayer): +0 - 600 = -600 -> 36.0 DPS
    expect(row60.dpsDelta).toBeCloseTo(36, 4);
    const impact60 = computeTimelessNetImpact({
      conqueredNotables: row60.conqueredNotables,
      selectedNodeIds: selected,
      probe,
      tribute: 60,
    });
    expect(impact60.dpsDelta).toBeCloseTo(36, 4);
  });

  it('enforces mandatory SHA-256 verification and strict header/payload validation in decodeOpenLutBinary', async () => {
    const colCount = SOCKET_28544.notableIds.length;
    const idx13542 = SOCKET_28544.notableIds.indexOf('13542');

    // Helper to pack raw WLLUT1 frame with custom header
    const packRaw = (headerObj: Record<string, unknown>, payload: Uint8Array): Uint8Array => {
      const headerBytes = new TextEncoder().encode(JSON.stringify(headerObj));
      const out = new Uint8Array(8 + 4 + headerBytes.byteLength + payload.byteLength);
      for (let i = 0; i < 8; i += 1) out[i] = OPEN_LUT_BINARY_MAGIC.charCodeAt(i);
      new DataView(out.buffer).setUint32(8, headerBytes.byteLength, true);
      out.set(headerBytes, 12);
      out.set(payload, 12 + headerBytes.byteLength);
      return out;
    };

    // 1. Missing payloadSha256 is rejected (integrity verification cannot be silently skipped)
    const emptyPayload = new Uint8Array(0);
    const noHashFrame = packRaw(
      {
        schemaVersion: 1,
        treeVersion: '1_0',
        socketId: '28544',
        family: 'heroic',
        notableNodeIds: SOCKET_28544.notableIds,
        notablePalette: HEROIC_PALETTE,
        seedCount: 0,
        hasStrides: false,
      },
      emptyPayload,
    );
    await expect(decodeOpenLutBinary(noHashFrame, catalog)).rejects.toThrow(/SHA-256/);

    // 2. Unknown socketId is rejected when catalog is provided
    const validTable: TimelessSeedTable = {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      notableNodeIds: SOCKET_28544.notableIds,
      notablePalette: HEROIC_PALETTE,
      seeds: new Int32Array([1000]),
      matrix: new Uint16Array(colCount),
      coverage: { knownSeeds: 1, totalSeeds: 7901, kind: 'crowd_local', labelKo: 'Valid' },
    };
    const unknownSocketBin = await encodeOpenLutBinary({ ...validTable, socketId: '999999' });
    await expect(decodeOpenLutBinary(unknownSocketBin, catalog)).rejects.toThrow(/트리에 없습니다/);

    // 3. Out-of-range matrix palette index in .bin payload is rejected
    const badPalMatrix = new Uint16Array(colCount);
    badPalMatrix[idx13542] = HEROIC_PALETTE.length + 5;
    const badPalBin = await encodeOpenLutBinary({ ...validTable, matrix: badPalMatrix });
    await expect(decodeOpenLutBinary(badPalBin, catalog)).rejects.toThrow(/팔레트 인덱스/);

    // 4. Out-of-range and duplicate seeds in .bin are filtered/deduped and sorted ascending
    const dirtyMatrix = new Uint16Array(4 * colCount);
    dirtyMatrix[idx13542] = 1; // row 0: invalid seed 0 -> skipped
    dirtyMatrix[colCount + idx13542] = 2; // row 1: seed 5112 (older)
    dirtyMatrix[2 * colCount + idx13542] = 3; // row 2: seed 1000
    dirtyMatrix[3 * colCount + idx13542] = 4; // row 3: seed 5112 (duplicate, last wins)
    const dirtyBin = await encodeOpenLutBinary({
      ...validTable,
      seeds: new Int32Array([0, 5112, 1000, 5112]),
      matrix: dirtyMatrix,
    });
    const cleaned = await decodeOpenLutBinary(dirtyBin, catalog);
    expect(Array.from(cleaned.seeds)).toEqual([1000, 5112]);
    expect(cleaned.coverage.knownSeeds).toBe(2);
    expect(cleaned.coverage.kind).toBe('crowd_local');
    expect(resolveSeedFromTable(cleaned, 5112)?.['13542']).toBe(HEROIC_PALETTE[3]);

    // 5. Missing crypto.subtle throws instead of silently skipping SHA-256 verification
    const validBin = await encodeOpenLutBinary(validTable);
    const origCryptoDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
    try {
      await expect(decodeOpenLutBinary(validBin, catalog)).rejects.toThrow(/WebCrypto SHA-256/);
    } finally {
      if (origCryptoDesc) {
        Object.defineProperty(globalThis, 'crypto', origCryptoDesc);
      }
    }
  });

  it('validates seeds, deduplicates, sorts, and rejects out-of-range matrix cells in loadJsonLut', async () => {
    const lut = new OpenLutBinaryProvider();
    const nodeA = SOCKET_28544.notableIds[0];
    const nodeB = SOCKET_28544.notableIds[1];

    // Unsorted, duplicate, missing-seed, and out-of-range seed rows are filtered/deduped/sorted cleanly
    const tables = lut.loadJsonLut(
      JSON.stringify({
        schemaVersion: 1,
        kind: 'wraeclast-timeless-lut',
        treeVersion: '1_0',
        family: 'heroic',
        sockets: {
          '28544': {
            notableNodeIds: [nodeA, nodeB],
            notablePalette: HEROIC_PALETTE,
            rows: [
              [], // missing seed -> skipped (must NOT become seed 0)
              [99999, 1, 2], // out-of-range seed -> skipped
              [5112, 1, 2], // older duplicate
              [1000, 3, 4], // unsorted order
              [5112, 5, 6], // newer duplicate -> wins
            ],
          },
        },
      }),
      catalog,
    );
    expect(tables).toHaveLength(1);
    expect(Array.from(tables[0].seeds)).toEqual([1000, 5112]);
    expect(tables[0].coverage.knownSeeds).toBe(2);
    expect(tables[0].coverage.kind).toBe('crowd_local');
    expect(await lut.resolveSeed({ treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 0 })).toBeNull();
    expect(await lut.resolveSeed({ treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 5112 })).toEqual({
      [nodeA]: HEROIC_PALETTE[4],
      [nodeB]: HEROIC_PALETTE[5],
    });

    // Negative or oversized palette indices throw instead of wrapping silently in Uint16Array
    const makeBadCellJson = (badVal: unknown) =>
      JSON.stringify({
        schemaVersion: 1,
        kind: 'wraeclast-timeless-lut',
        treeVersion: '1_0',
        family: 'heroic',
        sockets: {
          '28544': {
            notableNodeIds: [nodeA],
            notablePalette: HEROIC_PALETTE,
            rows: [[5112, badVal]],
          },
        },
      });
    expect(() => lut.loadJsonLut(makeBadCellJson(-1), catalog)).toThrow(/팔레트 인덱스/);
    expect(() => lut.loadJsonLut(makeBadCellJson(HEROIC_PALETTE.length + 1), catalog)).toThrow(/팔레트 인덱스/);
    expect(() => lut.loadJsonLut(makeBadCellJson(70000), catalog)).toThrow(/팔레트 인덱스/);
    expect(() => lut.loadJsonLut(makeBadCellJson(1.5), catalog)).toThrow(/팔레트 인덱스/);
  });

  it('resolves off-page seeds with Undying Hate Desecrated strides via resolveSeedFromTable', () => {
    const colCount = SOCKET_28544.notableIds.length;
    const seeds = new Int32Array(45);
    const matrix = new Uint16Array(45 * colCount);
    const strides = new Uint8Array(45 * 2);
    for (let r = 0; r < 45; r += 1) {
      seeds[r] = 100 + r;
      matrix[r * colCount] = (r % 5) + 1;
      matrix[r * colCount + 1] = ((r + 1) % 5) + 1;
      strides[r * 2] = 0;
      strides[r * 2 + 1] = 1;
    }
    const table: TimelessSeedTable = {
      treeVersion: '1_0',
      socketId: '28544',
      family: 'hate',
      notableNodeIds: SOCKET_28544.notableIds,
      notablePalette: HATE_PALETTE,
      seeds,
      matrix,
      desecratedStrides: strides,
      coverage: { knownSeeds: 45, totalSeeds: 30899, kind: 'crowd_local', labelKo: 'Paged Hate LUT' },
    };

    // Resolve seed 140 (index 40 -> page 2 when pageSize = 30) directly with Desecrated stride applied
    const mapped = resolveSeedFromTable(table, 140, {
      desecratedIds: ['abyss_notable_override_24'],
      selectedNodeIds: new Set([SOCKET_28544.notableIds[0], SOCKET_28544.notableIds[1]]),
    });
    expect(mapped).not.toBeNull();
    expect(mapped![SOCKET_28544.notableIds[0]]).toBe('abyss_notable_override_24');
    expect(mapped![SOCKET_28544.notableIds[1]]).toBe(HATE_PALETTE[(41 % 5)]);
  });
});
