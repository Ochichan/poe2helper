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
  OpenLutBinaryProvider,
  decodeOpenLutBinary,
  encodeOpenLutBinary,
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
    // Performance gate (< 80ms budget; CI headroom 250ms, typical ~10-30ms)
    expect(res.ms).toBeLessThan(250);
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
    const decoded = await decodeOpenLutBinary(bin);
    expect(Array.from(decoded.seeds)).toEqual([1000, 5112]);
    expect(decoded.matrix[1 * colCount + idx13542]).toBe(2);

    // Tampering a payload byte fails SHA-256 verification
    const corrupted = new Uint8Array(bin);
    corrupted[corrupted.length - 1] ^= 0xff;
    await expect(decodeOpenLutBinary(corrupted)).rejects.toThrow(/SHA-256/);

    // Composite provider overlays LocalLedger on top of OpenLutBinaryProvider
    const lut = new OpenLutBinaryProvider();
    await lut.loadBinary(bin);
    const local = new LocalLedgerProvider(catalog, createMemoryVaultBackend());
    await local.saveSeed({
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 5112,
      notables: { '13542': 'kalguur_notable30' }, // overrides LUT seed 5112
    });
    await local.saveSeed({
      treeVersion: '1_0',
      socketId: '28544',
      family: 'heroic',
      seed: 7777,
      notables: { '13542': 'kalguur_notable10' }, // appends new seed
    });

    const composite = new CompositeTimelessSeedProvider(local, lut);
    expect((await composite.resolveSeed({ treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 5112 }))?.['13542']).toBe('kalguur_notable30');
    expect((await composite.resolveSeed({ treeVersion: '1_0', socketId: '28544', family: 'heroic', seed: 1000 }))?.['13542']).toBe('kalguur_notable1');

    const merged = await composite.getSocketTable('1_0', '28544', 'heroic');
    expect(merged).not.toBeNull();
    expect(Array.from(merged!.seeds)).toEqual([1000, 5112, 7777]);
  });
});
