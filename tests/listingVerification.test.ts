import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { verifyListingShortlist, type FrozenPobBuildRunner } from '../src/engine/listingVerification';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';
import type { PobOutputs } from '../src/types/pobPrecise';
import type { ListingBuild, ListingCandidate } from '../src/engine/listingSearch';

const data = (name: string) => JSON.parse(readFileSync(`public/data/poe2-${name}.json`, 'utf8'));
const bundle: LoadedPob2Bundle = { tree: data('tree'), gems: data('gems'), socketables: data('socketables') };
const base = createAppStartupPob2State();

const HELMET_A = `Item Class: Helmets
Rarity: RARE
Verified Crown
Imperial Greathelm
Item Level: 80
Armour: 300
Implicits: 0
+80 to maximum Life
+20% to Fire Resistance`;

const HELMET_B = `Item Class: Helmets
Rarity: RARE
Measured Crown
Imperial Greathelm
Item Level: 80
Quality: 20
Armour: 420
Implicits: 0
+120 to maximum Life
+30% to Fire Resistance`;

const BOOTS = `Item Class: Boots
Rarity: RARE
Measured Steps
Sekhema Sandals
Item Level: 80
Implicits: 0
+40 to maximum Life`;

const WAND = `Item Class: Wands
Rarity: RARE
Set Two Wand
Attuned Wand
Item Level: 80
Implicits: 0
40% increased Spell Damage`;

function listing(id: string, rawText: string, priceEx: number): ListingCandidate {
  return { id, rawText, priceEx, league: 'Standard', slotId: 'helmet', observedAt: '2026-12-11T00:00:00.000Z' };
}

function outputs(dps: number, ehp: number, res: number, playerPatch: Record<string, number> = {}): PobOutputs {
  return {
    player: {
      CombinedDPS: dps,
      TotalDPS: dps,
      TotalEHP: ehp,
      FireResist: res,
      ColdResist: res,
      LightningResist: res,
      Str: 200,
      Dex: 200,
      Int: 200,
      ReqStr: 100,
      ReqDex: 100,
      ReqInt: 100,
      ...playerPatch,
    },
    minion: null,
    mainSkill: { socketGroup: 1, name: 'Test Skill', isMinion: false },
    socketGroups: [],
    fullDps: null,
    warnings: [],
    notCounted: [],
  };
}

function mockRunner(metrics: Array<[number, number, number, Record<string, number>?]>): FrozenPobBuildRunner {
  let run = 0;
  return async <T>(state: Pob2BuildState, job: (call: <R>(method: string, args?: unknown) => Promise<R>) => Promise<T>) => {
    const current = metrics[Math.min(run++, metrics.length - 1)];
    const equipped = (['helmet', 'boots'] as const).flatMap((slotId) => {
      const item = state.gear[slotId];
      if (!item.rawText) return [];
      const slot = slotId === 'helmet' ? 'Helmet' : 'Boots';
      return [{
        ok: true, raw: item.rawText, name: item.nameKo, baseId: item.baseType,
        quality: item.rawText.includes('Quality: 20') ? 20 : 0, itemLevel: 80,
        unsupportedCount: 0, validSlots: [slot], requirements: { level: 1, str: 0, dex: 0, int: 0 }, slot,
      }];
    });
    const call = async <R>(method: string, args?: unknown): Promise<R> => {
      if (method === 'outputs') return outputs(...current) as R;
      if (method === 'parseItem') {
        const raw = (args as { raw: string }).raw;
        const slot = raw.includes('Item Class: Boots') ? 'Boots' : 'Helmet';
        return {
          ok: true, raw, name: 'Listed Item', baseId: 'base', quality: raw.includes('Quality: 20') ? 20 : 0,
          itemLevel: 80, unsupportedCount: 0, validSlots: [slot], requirements: { level: 1, str: 0, dex: 0, int: 0 },
        } as R;
      }
      if (method === 'equippedItems') return equipped as R;
      throw new Error(`unexpected ${method}`);
    };
    return job(call);
  };
}

describe('verifyListingShortlist', () => {
  it('recomputes real costs and ranks only authoritative complete-build metrics', async () => {
    const listings = [listing('a', HELMET_A, 5), listing('b', HELMET_B, 7)];
    const top: ListingBuild[] = [
      { picks: [{ listingId: 'a', slotId: 'helmet' }], costEx: 999, metrics: { dps: 99_999, ehp: 1, eleResPct: -10 } },
      { picks: [{ listingId: 'b', slotId: 'helmet' }], costEx: 0, metrics: { dps: 1, ehp: 99_999, eleResPct: 90 } },
    ];

    const result = await verifyListingShortlist(
      mockRunner([[100, 1_000, 20], [120, 1_100, 25], [110, 1_500, 30]]),
      base,
      bundle,
      listings,
      top,
      { budgetEx: 20, objective: 'ehp', minEleResPct: 25 },
    );

    expect(result.baseline).toEqual({ dps: 100, ehp: 1_000, eleResPct: 20 });
    expect(result.attempted).toBe(2);
    expect(result.verified).toBe(2);
    expect(result.top.map((row) => row.picks[0].listingId)).toEqual(['b', 'a']);
    expect(result.top.map((row) => row.costEx)).toEqual([7, 5]);
    expect(result.top[0].metrics).toEqual({ dps: 110, ehp: 1_500, eleResPct: 30 });
  });

  it('rejects a partial candidate with a reason and retains the verified keep-gear baseline', async () => {
    const top: ListingBuild[] = [
      { picks: [{ listingId: 'gone', slotId: 'helmet' }], costEx: 1, metrics: { dps: 1, ehp: 1, eleResPct: 1 } },
    ];
    const result = await verifyListingShortlist(
      mockRunner([[100, 1_000, 20]]), base, bundle, [], top, { budgetEx: 20, objective: 'balanced' },
    );
    expect(result.verified).toBe(0);
    expect(result.top).toEqual([{ picks: [], costEx: 0, metrics: result.baseline }]);
    expect(result.rejected).toEqual([expect.objectContaining({ reason: expect.stringMatching(/매물 'gone'을 찾지 못했습니다/) })]);
  });

  it('accepts a 0.1 + 0.2 Ex combination at an exact 0.3 Ex budget', async () => {
    const listings: ListingCandidate[] = [
      listing('helmet', HELMET_A, 0.1),
      { ...listing('boots', BOOTS, 0.2), slotId: 'boots' },
    ];
    const candidate: ListingBuild = {
      picks: [
        { listingId: 'helmet', slotId: 'helmet' },
        { listingId: 'boots', slotId: 'boots' },
      ],
      costEx: 0.3,
      metrics: { dps: 1, ehp: 1, eleResPct: 1 },
    };
    const result = await verifyListingShortlist(
      mockRunner([[100, 1_000, 20], [100, 1_100, 20]]),
      base, bundle, listings, [candidate], { budgetEx: 0.3, objective: 'balanced' },
    );
    expect(result.rejected).toEqual([]);
    expect(result.verified).toBe(1);
    expect(result.top[0].costEx).toBe(0.3);
  });

  it('projects weapon picks into the active second weapon set', async () => {
    const setTwoBase: Pob2BuildState = {
      ...base,
      activeWeaponSet: 2,
      weaponSet2: { weapon: base.gear.weapon, offhand: base.gear.offhand },
    };
    const seen: Pob2BuildState[] = [];
    const runner: FrozenPobBuildRunner = async (state, job) => {
      seen.push(state);
      const raw = state.weaponSet2?.weapon.rawText;
      const call = async <R>(method: string, args?: unknown): Promise<R> => {
        if (method === 'outputs') return outputs(100, 1_000, 20) as R;
        if (method === 'equippedItems') return (raw ? [{ slot: 'Weapon 1 Swap', raw }] : []) as R;
        if (method === 'parseItem') return {
          ok: true, raw: (args as { raw: string }).raw, name: 'Set Two Wand', baseId: 'wand',
          quality: 0, itemLevel: 80, unsupportedCount: 0, validSlots: ['Weapon 1'],
          requirements: { level: 1, str: 0, dex: 0, int: 0 },
        } as R;
        throw new Error(`unexpected ${method}`);
      };
      return job(call);
    };
    const wand: ListingCandidate = { ...listing('wand', WAND, 3), slotId: 'weapon' };
    const candidate: ListingBuild = {
      picks: [{ listingId: 'wand', slotId: 'weapon' }], costEx: 3,
      metrics: { dps: 100, ehp: 1_000, eleResPct: 20 },
    };
    const result = await verifyListingShortlist(
      runner, setTwoBase, bundle, [wand], [candidate], { budgetEx: 3, objective: 'dps' },
    );
    expect(result.rejected).toEqual([]);
    expect(seen[1].weaponSet2?.weapon.rawText).toBe(WAND);
    expect(seen[1].gear.weapon).toEqual(setTwoBase.gear.weapon);
  });

  it('rejects a worsened attribute deficit without recommending the already-ineligible baseline', async () => {
    const item = listing('requirements', HELMET_A, 5);
    const candidate: ListingBuild = {
      picks: [{ listingId: item.id, slotId: 'helmet' }], costEx: 5,
      metrics: { dps: 1, ehp: 1, eleResPct: 1 },
    };
    const result = await verifyListingShortlist(
      mockRunner([
        [100, 1_000, 20, { Int: 140, ReqInt: 150 }],
        [100, 1_100, 20, { Int: 120, ReqInt: 150 }],
      ]),
      base, bundle, [item], [candidate], { budgetEx: 5, objective: 'balanced' },
    );
    expect(result.verified).toBe(0);
    expect(result.top).toEqual([]);
    expect(result.rejected[0].reason).toMatch(/지능 요구치 부족이 10에서 30/);
  });

  it('does not reinsert an ineligible keep-current baseline after a lower-DPS candidate fixes spirit', async () => {
    const item = listing('spirit-fix', HELMET_A, 5);
    const candidate: ListingBuild = {
      picks: [{ listingId: item.id, slotId: 'helmet' }], costEx: 5,
      metrics: { dps: 1, ehp: 1, eleResPct: 1 },
    };
    const result = await verifyListingShortlist(
      mockRunner([
        [100, 1_000, 20, { SpiritUnreserved: -10 }],
        [90, 950, 20, { SpiritUnreserved: 0 }],
      ]),
      base, bundle, [item], [candidate],
      { budgetEx: 5, objective: 'dps', requireSpiritNonNegative: true },
    );
    expect(result.rejected).toEqual([]);
    expect(result.top).toHaveLength(1);
    expect(result.top[0].picks).toEqual(candidate.picks);
    expect(result.top[0].metrics.dps).toBe(90);
  });

  it('does not reinsert keep-current when it violates the selected chaos floor', async () => {
    const item = listing('chaos-fix', HELMET_A, 5);
    const candidate: ListingBuild = {
      picks: [{ listingId: item.id, slotId: 'helmet' }], costEx: 5,
      metrics: { dps: 1, ehp: 1, eleResPct: 1 },
    };
    const result = await verifyListingShortlist(
      mockRunner([
        [100, 1_000, 20, { ChaosResist: -60 }],
        [90, 950, 20, { ChaosResist: 0 }],
      ]),
      base, bundle, [item], [candidate],
      { budgetEx: 5, objective: 'dps', minChaosResPct: 0 },
    );
    expect(result.rejected).toEqual([]);
    expect(result.top).toHaveLength(1);
    expect(result.top[0].picks).toEqual(candidate.picks);
  });
});
