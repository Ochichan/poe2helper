import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { exportPob2Xml, parsePob2Xml } from '../src/engine/pob2XmlCodec';
import { verifyListingShortlist, type FrozenPobBuildRunner } from '../src/engine/listingVerification';
import type { ListingBuild, ListingCandidate } from '../src/engine/listingSearch';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';

const hasLua = [process.env.LUAJIT, 'luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']
  .some(bin => bin && spawnSync(bin, ['-v']).status === 0);
const data = (name: string) => JSON.parse(readFileSync(`public/data/poe2-${name}.json`, 'utf8'));
const bundle: LoadedPob2Bundle = { tree: data('tree'), gems: data('gems'), socketables: data('socketables') };

const PINNED_HELMET = `Item Class: Helmets
Rarity: RARE
Pinned Crown
Runeforged Ancestral Tiara
Energy Shield: 400
Runic Ward: 300
Quality: 20
LevelReq: 80
Implicits: 0
+100 to maximum Energy Shield
100% increased Energy Shield
+120 to maximum Life
+50 to Intelligence
+30% to all Elemental Resistances`;

const PINNED_UNIQUE_RING = `Item Class: Rings
Rarity: UNIQUE
Dream Fragments
Sapphire Ring
Implicits: 1
+25% to Cold Resistance
12% increased maximum Mana
40% increased Mana Regeneration Rate
You cannot be Chilled or Frozen`;

function runPinnedSequence(sequence: Array<{ method: string; args?: unknown }>): unknown[] {
  const dir = mkdtempSync(join(tmpdir(), 'wl-listing-pob-'));
  try {
    const file = join(dir, 'calls.json');
    writeFileSync(file, JSON.stringify(sequence));
    const rows = JSON.parse(execFileSync('node', ['scripts/pob2-run.mjs', '--seq', file], {
      encoding: 'utf8',
      timeout: 60_000,
    })) as Array<{ ok: boolean; result?: unknown; error?: string }>;
    return rows.map((row) => {
      if (!row.ok) throw new Error(row.error ?? 'PoB2 call failed');
      return row.result;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function realRunner(): FrozenPobBuildRunner {
  return async <T>(
    state: Pob2BuildState,
    job: (call: <R>(method: string, args?: unknown) => Promise<R>) => Promise<T>,
  ): Promise<T> => {
    const selectedRaws = [state.gear.helmet.rawText, state.gear.ring_2.rawText]
      .filter((raw): raw is string => raw === PINNED_HELMET || raw === PINNED_UNIQUE_RING);
    const sequence = [
      { method: 'loadBuild', args: { xml: exportPob2Xml(state, bundle) } },
      { method: 'outputs', args: {} },
      { method: 'equippedItems', args: {} },
      ...selectedRaws.map((raw) => ({ method: 'parseItem', args: { raw } })),
    ];
    const [, outputs, equipped, ...parsed] = runPinnedSequence(sequence);
    const parsedByRaw = new Map(selectedRaws.map((raw, index) => [raw, parsed[index]]));
    const call = async <R>(method: string, args?: unknown): Promise<R> => {
      if (method === 'outputs') return outputs as R;
      if (method === 'equippedItems') return equipped as R;
      if (method === 'parseItem' && parsedByRaw.has((args as { raw?: string })?.raw ?? '')) {
        return parsedByRaw.get((args as { raw: string }).raw) as R;
      }
      throw new Error(`unexpected real PoB2 call: ${method}`);
    };
    return job(call);
  };
}

it.skipIf(!hasLua)('verifies a priced rare plus unique as a complete pinned PoB2 build with exact rolls', async () => {
  const fixture = readFileSync('tests/fixtures/pob2/sorceress-stormweaver-spark-es.xml', 'utf8');
  const base = parsePob2Xml(fixture, bundle);
  expect(base).not.toBeNull();

  const listing: ListingCandidate = {
    id: 'pinned-helmet',
    league: 'Standard',
    slotId: 'helmet',
    rawText: PINNED_HELMET,
    priceEx: 12,
    observedAt: '2026-12-11T00:00:00.000Z',
  };
  const uniqueRing: ListingCandidate = {
    id: 'pinned-dream-fragments',
    league: 'Standard',
    slotId: 'ring_1',
    rawText: PINNED_UNIQUE_RING,
    priceEx: 18,
    observedAt: '2026-12-11T00:00:00.000Z',
  };
  const approximate: ListingBuild = {
    picks: [
      { listingId: listing.id, slotId: 'helmet' },
      { listingId: uniqueRing.id, slotId: 'ring_2' },
    ],
    costEx: 1,
    metrics: { dps: 1, ehp: 1, eleResPct: -100 },
  };

  const result = await verifyListingShortlist(
    realRunner(), base!, bundle, [listing, uniqueRing], [approximate], { budgetEx: 30, objective: 'balanced' },
  );

  expect(result.attempted).toBe(1);
  expect(result.baseline.dps).toBeCloseTo(2354.66, 2);
  expect(result.baseline.ehp).toBeCloseTo(4472.8723031013, 6);
  expect(result.baseline.eleResPct).toBe(-60);
  expect(result.rejected).toEqual([]);
  expect(result.verified).toBe(1);
  expect(result.top[0].costEx).toBe(30);
  expect(result.top[0].metrics.ehp).toBeGreaterThan(result.baseline.ehp);
  expect(result.top[0].metrics.eleResPct).toBeGreaterThan(result.baseline.eleResPct);
  expect(result.top[0].metrics.dps).toBeCloseTo(2354.66, 2);
  expect(result.top[0].metrics.ehp - result.baseline.ehp).toBeCloseTo(1313.4270677225, 6);
  expect(result.top[0].metrics.eleResPct - result.baseline.eleResPct).toBe(30);
}, 120_000);
