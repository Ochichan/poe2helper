import { describe, expect, it } from 'vitest';
import { evaluateEquipmentEligibility } from '../src/engine/listingVerification';
import {
  summarizeTrade2OptionPremium,
  summarizeTrade2PriceBand,
  type Trade2FetchedListing,
} from '../src/engine/trade2ItemToPob';
import type { PobOutputs } from '../src/types/pobPrecise';
import { classifyAppraisalVerdict } from '../src/components/TradeAppraisalWorkbench';
import {
  loadTradeSearchPresets,
  saveTradeSearchPreset,
  TRADE_SEARCH_PRESETS_KEY,
  type TradeSearchPresetStorage,
} from '../src/engine/tradeSearchPresets';

function outputs(player: Record<string, number>): PobOutputs {
  return {
    player: {
      Str: 100, ReqStr: 80,
      Dex: 100, ReqDex: 80,
      Int: 100, ReqInt: 80,
      FireResist: 75, ColdResist: 75, LightningResist: 75, ChaosResist: 0,
      ...player,
    },
    minion: null,
    mainSkill: { socketGroup: 1, name: 'roadmap', isMinion: false },
    socketGroups: [],
    fullDps: null,
    warnings: [],
    notCounted: [],
  };
}

function listing(
  id: string,
  priceEx: number | null,
  patch: Partial<Trade2FetchedListing> = {},
): Trade2FetchedListing {
  return {
    id,
    pobRawText: '',
    name: id,
    typeLine: 'Ruby Ring',
    baseType: 'Ruby Ring',
    rarity: 'Rare',
    ilvl: 80,
    corrupted: false,
    icon: null,
    priceAmount: priceEx ?? 0,
    priceCurrency: priceEx === null ? '' : 'exalted',
    priceEx,
    priceDiv: null,
    indexedAt: '2026-12-14T00:00:00Z',
    ageMinutes: 10,
    securable: true,
    goldFee: 1,
    accountName: 'synthetic',
    whisper: null,
    league: 'Standard',
    ...patch,
  };
}

describe('roadmap 08 equipment eligibility', () => {
  const boundaries: Array<{
    name: string;
    before?: Record<string, number>;
    after?: Record<string, number>;
    policy: Parameters<typeof evaluateEquipmentEligibility>[2];
    expected: 'satisfied' | 'violated' | 'unknown';
  }> = [
    { name: 'level equal', policy: { level: 90, itemRequirements: [{ level: 90 }] }, expected: 'satisfied' },
    { name: 'level one short', policy: { level: 90, itemRequirements: [{ level: 91 }] }, expected: 'violated' },
    { name: 'strength equal', policy: { level: 90, itemRequirements: [{ str: 100 }] }, expected: 'satisfied' },
    { name: 'strength one short', policy: { level: 90, itemRequirements: [{ str: 101 }] }, expected: 'violated' },
    { name: 'dexterity equal', policy: { level: 90, itemRequirements: [{ dex: 100 }] }, expected: 'satisfied' },
    { name: 'dexterity one short', policy: { level: 90, itemRequirements: [{ dex: 101 }] }, expected: 'violated' },
    { name: 'intelligence equal', policy: { level: 90, itemRequirements: [{ int: 100 }] }, expected: 'satisfied' },
    { name: 'intelligence one short', policy: { level: 90, itemRequirements: [{ int: 101 }] }, expected: 'violated' },
    { name: 'fire floor equal', after: { FireResist: 75 }, policy: { level: 90, minEleResPct: 75 }, expected: 'satisfied' },
    { name: 'fire one short', after: { FireResist: 74 }, policy: { level: 90, minEleResPct: 75 }, expected: 'violated' },
    { name: 'cold floor equal', after: { ColdResist: 75 }, policy: { level: 90, minEleResPct: 75 }, expected: 'satisfied' },
    { name: 'cold one short', after: { ColdResist: 74 }, policy: { level: 90, minEleResPct: 75 }, expected: 'violated' },
    { name: 'lightning floor equal', after: { LightningResist: 75 }, policy: { level: 90, minEleResPct: 75 }, expected: 'satisfied' },
    { name: 'lightning one short', after: { LightningResist: 74 }, policy: { level: 90, minEleResPct: 75 }, expected: 'violated' },
    { name: 'chaos floor equal', after: { ChaosResist: 0 }, policy: { level: 90, minChaosResPct: 0 }, expected: 'satisfied' },
    { name: 'chaos one short', after: { ChaosResist: -1 }, policy: { level: 90, minChaosResPct: 0 }, expected: 'violated' },
    { name: 'free spirit zero', before: { SpiritUnreserved: 0 }, after: { SpiritUnreserved: 0 }, policy: { level: 90, requireSpiritNonNegative: true }, expected: 'satisfied' },
    { name: 'free spirit negative', before: { SpiritUnreserved: 0 }, after: { SpiritUnreserved: -1 }, policy: { level: 90, requireSpiritNonNegative: true }, expected: 'violated' },
    { name: 'existing deficit remains', before: { Int: 90, ReqInt: 100 }, after: { Int: 95, ReqInt: 100 }, policy: { level: 90 }, expected: 'violated' },
    { name: 'existing deficit recovers', before: { Int: 90, ReqInt: 100 }, after: { Int: 100, ReqInt: 100 }, policy: { level: 90 }, expected: 'satisfied' },
  ];

  it.each(boundaries)('checks 1.0 equipment boundary: $name', ({ before, after, policy, expected }) => {
    const result = evaluateEquipmentEligibility(outputs(before ?? {}), outputs(after ?? {}), policy);
    expect(result.status).toBe(expected);
    expect(result.recommendationAllowed).toBe(expected === 'satisfied');
  });

  it('keeps total-only spirit unknown and rejects a known negative post-reservation value', () => {
    const baseline = outputs({ Spirit: 120, SpiritUnreserved: 10 });
    const totalOnly = outputs({ Spirit: 100 });
    const unknown = evaluateEquipmentEligibility(baseline, totalOnly, {
      level: 90,
      requireSpiritNonNegative: true,
    });
    expect(unknown.status).toBe('unknown');
    expect(unknown.recommendationAllowed).toBe(false);
    expect(unknown.checks.find((row) => row.id === 'free_spirit')).toMatchObject({
      after: null,
      transition: 'unknown',
    });

    const negative = evaluateEquipmentEligibility(baseline, outputs({ Spirit: 100, SpiritUnreserved: -10 }), {
      level: 90,
      requireSpiritNonNegative: true,
    });
    expect(negative.status).toBe('violated');
    expect(negative.checks.find((row) => row.id === 'free_spirit')?.transition).toBe('new_violation');
  });

  it('distinguishes a single-slot resistance failure from a valid complementary combination', () => {
    const baseline = outputs({ SpiritUnreserved: 10 });
    const glovesOnly = evaluateEquipmentEligibility(baseline, outputs({ FireResist: 67, SpiritUnreserved: 10 }), {
      level: 90,
      minEleResPct: 75,
      requireSpiritNonNegative: true,
    });
    expect(glovesOnly.status).toBe('violated');
    expect(glovesOnly.checks.find((row) => row.id === 'fire_resistance')?.transition).toBe('new_violation');

    const glovesAndRing = evaluateEquipmentEligibility(baseline, outputs({ FireResist: 77, SpiritUnreserved: 10 }), {
      level: 90,
      minEleResPct: 75,
      requireSpiritNonNegative: true,
    });
    expect(glovesAndRing.status).toBe('satisfied');
    expect(glovesAndRing.recommendationAllowed).toBe(true);
  });

  it('labels existing, worsened, recovered, and new attribute violations', () => {
    const baseline = outputs({ Int: 140, ReqInt: 150, SpiritUnreserved: 0 });
    const worsened = evaluateEquipmentEligibility(
      baseline,
      outputs({ Int: 120, ReqInt: 150, SpiritUnreserved: 0 }),
      { level: 90 },
    );
    expect(worsened.checks.find((row) => row.id === 'intelligence')?.transition).toBe('worsened_violation');

    const recovered = evaluateEquipmentEligibility(
      baseline,
      outputs({ Int: 155, ReqInt: 150, SpiritUnreserved: 0 }),
      { level: 90 },
    );
    expect(recovered.checks.find((row) => row.id === 'intelligence')?.transition).toBe('recovered');

    const existing = evaluateEquipmentEligibility(
      baseline,
      outputs({ Int: 145, ReqInt: 150, SpiritUnreserved: 0 }),
      { level: 90 },
    );
    expect(existing.checks.find((row) => row.id === 'intelligence')?.transition).toBe('existing_violation');
  });
});

describe('roadmap 11 appraisal evidence', () => {
  it('deduplicates IDs, separates unpriced and mixed-league rows, and reports extreme asks', () => {
    const rows = [
      listing('a', 10),
      listing('a', 10),
      listing('b', 11),
      listing('c', 12),
      listing('d', 13),
      listing('e', 1_000),
      listing('unpriced', null),
      listing('other-league', 1, { league: 'Hardcore' }),
    ];
    const result = summarizeTrade2PriceBand(rows, { expectedLeague: 'Standard' });
    expect(result).toMatchObject({
      count: 6,
      pricedCount: 5,
      duplicateCount: 1,
      unpricedCount: 1,
      excludedMixedLeagueCount: 1,
      extremeCount: 1,
      confidence: 'caution',
      medianEx: 12,
    });
    expect(result.confidenceReasonsKo?.join(' ')).toMatch(/중복 제거/);
    expect(result.confidenceReasonsKo?.join(' ')).toMatch(/다른 리그/);
  });

  it('withholds confidence when priced evidence is sparse or mostly unsold', () => {
    const sparse = summarizeTrade2PriceBand([
      listing('priced', 10),
      listing('u1', null),
      listing('u2', null),
      listing('u3', null),
    ]);
    expect(sparse.confidence).toBe('withheld');
    expect(sparse.pricedCount).toBe(1);
    expect(sparse.unpricedCount).toBe(3);
    const verdict = classifyAppraisalVerdict({
      dpsDeltaPct: -1,
      ehpDeltaPct: -1,
      priceBand: sparse,
    });
    expect(verdict.verdict).toBe('pending_price');
    expect(verdict.recommendedSaleEx).toBeNull();
  });

  it('reports an option median premium only when both matched samples are sufficient', () => {
    const withOption = [10, 11, 12, 13, 14].map((price, index) => listing(`with-${index}`, price));
    const withoutOption = [4, 5, 6, 7, 8].map((price, index) => listing(`without-${index}`, price));
    const premium = summarizeTrade2OptionPremium(withOption, withoutOption);
    expect(premium).toMatchObject({ status: 'usable', medianDeltaEx: 6 });

    const withheld = summarizeTrade2OptionPremium(withOption.slice(0, 2), withoutOption);
    expect(withheld).toMatchObject({ status: 'withheld', medianDeltaEx: null });
  });

  it('reopens locally saved price cap, currency, league and ranking controls unchanged', () => {
    const values = new Map<string, string>();
    const storage: TradeSearchPresetStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
    };
    saveTradeSearchPreset({
      id: 'standard-ring-div',
      nameKo: '반지 실험',
      league: 'Standard',
      slotId: 'ring_1',
      objective: 'ehp',
      maxPrice: 2.5,
      priceCurrency: 'divine',
      realm: 'kakao',
      securableOnly: false,
      updatedAt: '2026-12-14T06:00:00.000Z',
    }, storage);
    expect(values.has(TRADE_SEARCH_PRESETS_KEY)).toBe(true);
    expect(loadTradeSearchPresets(storage)).toEqual([{
      id: 'standard-ring-div',
      nameKo: '반지 실험',
      league: 'Standard',
      slotId: 'ring_1',
      objective: 'ehp',
      maxPrice: 2.5,
      priceCurrency: 'divine',
      realm: 'kakao',
      securableOnly: false,
      updatedAt: '2026-12-14T06:00:00.000Z',
    }]);
  });
});
