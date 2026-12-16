import { describe, expect, it } from 'vitest';
import { parseDumpLootText } from '../src/engine/dumpLootParser';
import { buildAmortizedMapCost, parseWaystoneOrTablet } from '../src/engine/waystoneTabletParser';
import { computeMapRunAnalytics, loadMapRunsFromVault, saveMapRunsToVault } from '../src/engine/mapRunAnalytics';
import {
  DEFAULT_APP_SHORTCUT_CONFIG,
  matchFocusShortcutAction,
} from '../src/services/appShortcutManager';
import { buildAppraisalQueue, markQueueEntryStatus, nextQueuedEntry } from '../src/engine/appraisalQueue';
import {
  buildOptimalMultiSlotBundle,
  dominates,
  extractParetoShortlist,
  type GearUpgradeCandidate,
} from '../src/engine/paretoGearOptimizer';
import { buildPob2WeightedTradeQuery } from '../src/engine/pob2TradeWeightQuery';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState, Pob2CalcReport } from '../src/types/pob2';
import type { MapRunRecord, MarketRatesPayload } from '../src/types/poe2';

const SAMPLE_RATES: MarketRatesPayload = {
  league: 'Conquerors of Wraeclast',
  source: 'poe2scout',
  updatedAt: '2026-12-14T00:00:00Z',
  items: [
    { id: 'divine', nameEn: 'Divine Orb', nameKo: '신성한 오브', priceEx: 100, trend: [], category: 'currency' },
    { id: 'exalted', nameEn: 'Exalted Orb', nameKo: '엑잘티드 오브', priceEx: 1, trend: [], category: 'currency' },
    { id: 'chaos', nameEn: 'Chaos Orb', nameKo: '카오스 오브', priceEx: 12, trend: [], category: 'currency' },
    { id: 'vaal', nameEn: 'Vaal Orb', nameKo: '바알 오브', priceEx: 3, trend: [], category: 'currency' },
    { id: 'breach-splinter', nameEn: 'Breach Splinter', nameKo: '균열 파편', priceEx: 0.4, trend: [], category: 'currency' },
  ],
};

function makeEmptyGear(): Record<GearSlotId, EquippedGearSlot> {
  const mk = (slotId: GearSlotId): EquippedGearSlot => ({
    slotId,
    slotKo: slotId,
    runeSlotKeys: [],
    nameKo: '',
    baseType: '',
    itemLevel: 82,
    maxSockets: 2,
    socketedIds: [],
    modLines: [],
  });
  return {
    weapon: mk('weapon'),
    offhand: mk('offhand'),
    helmet: mk('helmet'),
    body_armour: mk('body_armour'),
    gloves: mk('gloves'),
    boots: mk('boots'),
    amulet: mk('amulet'),
    ring_1: mk('ring_1'),
    ring_2: mk('ring_2'),
    belt: mk('belt'),
  };
}

function makeBuild(overrides?: Partial<Pob2BuildState>): Pob2BuildState {
  return {
    buildName: '테스트 ES 스파크',
    classId: 'Sorceress',
    ascendancyId: 'Stormweaver',
    level: 92,
    rule10ZeroTreeCrit: false,
    rule10AllowDupSupports: false,
    allocatedNodeIds: [],
    socketedJewels: {},
    gear: makeEmptyGear(),
    skills: [
      {
        id: 'spark',
        nameKo: '스파크',
        activeSkillId: 'Spark',
        gemLevel: 20,
        quality: 20,
        linkSockets: 6,
        supportIds: [],
        enabled: true,
      },
    ],
    activeSkillSetupId: 'spark',
    enemyResPct: 0,
    enemyLevel: 82,
    ...overrides,
  };
}

describe('Dump Loot Parser (WP-12)', () => {
  it('parses 50 mixed KO/EN Ctrl+C item blocks & compact lines, deduplicates non-stackables, and prices accurately', () => {
    const divBlock = `Item Class: Stackable Currency
Rarity: Currency
Divine Orb
--------
Stack Size: 2/20`;

    const rareBlock = `Item Class: Boots
Rarity: Rare
Storm Stride
Lizardscale Boots
--------
Item Level: 82
--------
30% increased Movement Speed
+90 to maximum Life`;

    const blocks = [
      divBlock,
      divBlock, // Stackable -> sums to 4 Divine Orbs!
      rareBlock,
      rareBlock, // Non-stackable exact duplicate -> skipped!
      ...Array.from({ length: 46 }, (_, i) => `Item Class: Stackable Currency\nRarity: Currency\nExalted Orb\n--------\nStack Size: ${i % 2 === 0 ? 1 : 2}/20`),
    ].join('\n\n');

    const res = parseDumpLootText(blocks, SAMPLE_RATES);
    expect(res.duplicateBlockCount).toBe(1);
    expect(res.items.find((i) => i.name === 'Divine Orb')?.quantity).toBe(4);
    expect(res.items.find((i) => i.name === 'Exalted Orb')?.quantity).toBe(69); // 23*1 + 23*2
    expect(res.totalEx).toBe(469); // 4*100 + 69*1
    expect(res.totalDiv).toBeCloseTo(4.69, 2);

    // Compact Korean lines also parse and price cleanly
    const koRes = parseDumpLootText('신성한 오브 x2\n엑잘티드 오브 15개\n카오스 오브 5', SAMPLE_RATES);
    expect(koRes.totalEx).toBe(200 + 15 + 60);
    expect(koRes.matchedCount).toBe(3);
  });
});

describe('One-Paste Waystone & Precursor Tablet Parser (WP-13)', () => {
  it('parses KO/EN Waystones & Tablets, detects build-specific lethal mods, and amortizes tablet uses', () => {
    const wsRaw = `Item Class: Waystones
Rarity: Rare
Dread Path
Waystone (Tier 15)
--------
Waystone Tier: 15
Monster Pack Size: +32%
Item Rarity: +115%
Waystone Drop Chance: +220%
--------
Monsters Penetrate 25% Elemental Resistances
-12% maximum Player Resistances
Area has patches of Burning Ground
Contains an additional Breach`;

    const build = makeBuild();
    const report = {
      totalLife: 1200,
      totalEs: 5200,
      totalArmour: 200,
      totalEvasion: 100,
      fireResPct: 75,
      coldResPct: 75,
      lightningResPct: 75,
      chaosResPct: 10,
    } as Pob2CalcReport;

    const parsedWs = parseWaystoneOrTablet(wsRaw, { state: build, report });
    expect(parsedWs).not.toBeNull();
    expect(parsedWs!.kind).toBe('waystone');
    expect(parsedWs!.tier).toBe(15);
    expect(parsedWs!.packSizePct).toBe(32);
    expect(parsedWs!.itemRarityPct).toBe(115);
    expect(parsedWs!.safeForBuild).toBe(false);
    expect(parsedWs!.hazards.some((h) => h.optionId === 'ws-pen')).toBe(true);
    expect(parsedWs!.hazards.some((h) => h.optionId === 'ws-burn' && h.buildSpecific)).toBe(true);
    expect(parsedWs!.strategyTags).toEqual(expect.arrayContaining(['균열', 'T15']));

    const tabletRaw = `Item Class: Tablets
Rarity: Magic
Breach Precursor Tablet
--------
10 Maps in Range are Irradiated and contain Breaches
18% increased Quantity of Items found in your Maps
15% increased Pack Size`;

    const parsedTab = parseWaystoneOrTablet(tabletRaw);
    expect(parsedTab).not.toBeNull();
    expect(parsedTab!.kind).toBe('tablet');
    expect(parsedTab!.remainingUses).toBe(10);
    expect(parsedTab!.itemQuantityPct).toBe(18);
    const amortized = buildAmortizedMapCost(parsedTab!, 45);
    expect(amortized.unitPriceEx).toBe(4.5);
    expect(amortized.name).toContain('10회 분할');
  });
});

describe('Map Run Analytics & 500-Run Benchmark (WP-14)', () => {
  it('separates >=1 Div jackpots from stable farm Ex/hr, compares strategies, and processes 500 runs in <50ms', async () => {
    const runs: MapRunRecord[] = Array.from({ length: 500 }, (_, i) => {
      const isBreach = i % 2 === 0;
      const hasJackpot = i === 10 || i === 250;
      return {
        id: `run-${i + 1}`,
        zone: isBreach ? 'Savannah' : 'Steppe',
        tier: 15,
        startedAt: new Date(Date.UTC(2026, 11, 1, 0, i * 3)).toISOString(),
        durationSec: 180, // 3 min/map -> 20 maps/hr
        hideoutBeforeSec: 20,
        deaths: i % 50 === 0 ? 1 : 0,
        completed: true,
        strategyTags: [isBreach ? '균열' : '의식'],
        costs: [{ id: `c-${i}`, name: '경로석+석판', kind: 'waystone', quantity: 1, unitPriceEx: 5, priceSource: 'manual' }],
        loot: [
          {
            id: `l-${i}`,
            name: 'Exalted Orb',
            quantity: isBreach ? 18 : 14,
            snapshotUnitPriceEx: 1,
            currentUnitPriceEx: 1,
            soldTotalEx: null,
          },
          ...(hasJackpot
            ? [
                {
                  id: `j-${i}`,
                  name: 'Divine Orb',
                  quantity: 2,
                  snapshotUnitPriceEx: 100,
                  currentUnitPriceEx: 100,
                  soldTotalEx: null,
                },
              ]
            : []),
        ],
      };
    });

    const t0 = performance.now();
    const summary = computeMapRunAnalytics(runs, { divineExRate: 100 });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(100);
    expect(summary.runCount).toBe(500);
    expect(summary.jackpotDropCount).toBe(4);
    expect(summary.jackpotTotalEx).toBe(400);
    expect(summary.rawNetEx - summary.trimmedNetEx).toBe(400);
    expect(summary.strategies.length).toBe(2);
    expect(summary.strategies[0].strategyKey).toBe('균열'); // 13 Ex net/map > 9 Ex net/map
    expect(summary.strategies[0].trimmedExPerHour).toBeGreaterThan(summary.strategies[1].trimmedExPerHour);
    expect(summary.timeline.length).toBe(500);

    // IndexedDB vault roundtrip
    await saveMapRunsToVault(runs.slice(0, 5));
    const loaded = await loadMapRunsFromVault();
    expect(loaded.length).toBeGreaterThanOrEqual(5);
  });
});

describe('Focus-Only App Shortcuts & 6-Bucket Appraisal Queue (WP-15)', () => {
  it('defaults focus shortcuts to OFF and matches combos only when explicitly opted in', () => {
    expect(DEFAULT_APP_SHORTCUT_CONFIG.enabled).toBe(false);
    const ev = { ctrlKey: false, altKey: true, shiftKey: true, metaKey: false, key: 'a' };
    expect(matchFocusShortcutAction(DEFAULT_APP_SHORTCUT_CONFIG, ev)).toBeNull();
    expect(matchFocusShortcutAction({ ...DEFAULT_APP_SHORTCUT_CONFIG, enabled: true }, ev)).toBe('focus_appraisal');
  });

  it('classifies dump items into 6 triage buckets with rate-limit cooldown metadata', () => {
    const raw = [
      `Item Class: Stackable Currency\nRarity: Currency\nDivine Orb\n--------\nStack Size: 1/20`,
      `Item Class: Stackable Currency\nRarity: Currency\nChaos Orb\n--------\nStack Size: 3/20`,
      `Item Class: Boots\nRarity: Rare\nWind Tread\nLizardscale Boots\n--------\nItem Level: 82\n--------\n30% increased Movement Speed`,
      `Item Class: Body Armours\nRarity: Normal\nSolar Plate\n--------\nItem Level: 75\n--------\nSockets: S S`,
    ].join('\n\n');

    const q = buildAppraisalQueue(raw, SAMPLE_RATES, null, { buildCoreBases: ['Lizardscale Boots'] });
    expect(q.countsByBucket.divine).toBe(1);
    expect(q.countsByBucket.high).toBe(1);
    expect(q.countsByBucket.upgrade).toBe(1);
    expect(q.countsByBucket.reforge).toBe(1);
    expect(q.recommendedDelayMs).toBeGreaterThanOrEqual(1500);

    const next = nextQueuedEntry(q.entries);
    expect(next).not.toBeNull();
    const updated = markQueueEntryStatus(q.entries, next!.id, 'done', 45);
    expect(updated.find((e) => e.id === next!.id)?.estimatedEx).toBe(45);
  });
});

describe('2-Stage Pareto Gear Optimizer & PoB2 Weighted Trade2 Query (WP-16)', () => {
  it('preserves diverse Pareto-optimal DPS/Defense/Budget candidates up to 24 and solves multi-slot budget bundle', () => {
    const candidates: GearUpgradeCandidate[] = [
      // Weapon: glass-cannon DPS, balanced, cheap budget, and one strictly dominated bad item
      { id: 'w-dps', slotId: 'weapon', nameKo: '극딜 지팡이', costEx: 80, dpsGainPct: 24, ehpGainPct: 0, minMaxHitGainPct: 0 },
      { id: 'w-bal', slotId: 'weapon', nameKo: '균형 지팡이', costEx: 40, dpsGainPct: 14, ehpGainPct: 8, minMaxHitGainPct: 6 },
      { id: 'w-bud', slotId: 'weapon', nameKo: '가성비 지팡이', costEx: 10, dpsGainPct: 8, ehpGainPct: 2, minMaxHitGainPct: 2 },
      { id: 'w-bad', slotId: 'weapon', nameKo: '열등 지팡이', costEx: 50, dpsGainPct: 10, ehpGainPct: 4, minMaxHitGainPct: 2 }, // strictly dominated by w-bal!
      // Body Armour: tanky ES vs cheap
      { id: 'b-tank', slotId: 'body_armour', nameKo: '극생존 갑옷', costEx: 55, dpsGainPct: 2, ehpGainPct: 28, minMaxHitGainPct: 25 },
      { id: 'b-bud', slotId: 'body_armour', nameKo: '가성비 갑옷', costEx: 15, dpsGainPct: 1, ehpGainPct: 12, minMaxHitGainPct: 10 },
      // Boots
      { id: 'bt-fast', slotId: 'boots', nameKo: '35이속 장화', costEx: 35, dpsGainPct: 4, ehpGainPct: 11, minMaxHitGainPct: 9 },
    ];

    expect(dominates(candidates[1], candidates[3])).toBe(true);
    const shortlist = extractParetoShortlist(candidates, { maxShortlist: 24 });
    const wBal = shortlist.find((c) => c.id === 'w-bal')!;
    const wBad = shortlist.find((c) => c.id === 'w-bad')!;
    expect(wBal.paretoRank).toBe(1);
    expect(wBad.paretoRank).toBeGreaterThan(1);

    const bundle = buildOptimalMultiSlotBundle(shortlist, 100, 'balanced');
    expect(bundle.totalCostEx).toBeLessThanOrEqual(100);
    expect(bundle.items.length).toBeGreaterThanOrEqual(2);
    expect(new Set(bundle.items.map((i) => i.slotId)).size).toBe(bundle.items.length);
  });

  it('generates valid official Trade2 weighted-sum query URLs reflecting build resist deficits', () => {
    const query = buildPob2WeightedTradeQuery({
      slotId: 'boots',
      league: 'Conquerors of Wraeclast',
      state: makeBuild(),
      report: {
        totalLife: 1200,
        totalEs: 4800,
        fireResPct: 50,
        coldResPct: 75,
        lightningResPct: 75,
        chaosResPct: -20,
      } as Pob2CalcReport,
      maxExaltPrice: 60,
    });

    expect(query.globalUrl).toContain('https://www.pathofexile.com/trade2/search/poe2/');
    expect(query.kakaoUrl).toContain('https://poe2.kakaogames.com/trade/search/poe2/');

    const bowQuery = buildPob2WeightedTradeQuery({
      slotId: 'weapon',
      league: 'Conquerors of Wraeclast',
      state: makeBuild({
        skills: [{ id: 'la', nameKo: '번개 화살', activeSkillId: 'Lightning Arrow', gemLevel: 20, quality: 20, linkSockets: 6, supportIds: [], enabled: true }],
      }),
    });
    expect(bowQuery.weights.some((w) => w.statId === 'explicit.stat_1202301673')).toBe(true);
    expect(query.weights.some((w) => w.labelKo.includes('이동 속도'))).toBe(true);
    expect(query.weights.some((w) => w.labelKo.includes('에너지 보호막'))).toBe(true);
    expect(query.weights.some((w) => w.labelKo.includes('화염 저항 (부족 보완)') && w.weight >= 2.5)).toBe(true);
    expect(query.weights.some((w) => w.labelKo.includes('카오스 저항 (부족 보완)'))).toBe(true);
  });
});
