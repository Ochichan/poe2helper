import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { executeAiToolAsync } from '../src/ai/toolRegistry';
import { formatPriceJumpKo } from '../src/components/CraftValueLadderCard';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import {
  CRAFT_GLOSSARY_KO,
  CRAFT_GUIDE_SAMPLES,
  analyzeIlvlCutoffs,
  buildFriendlyModCatalog,
  buildGuidedCraftPlan,
  buildValueLadderStages,
  computeCraftSpecCeiling,
  diffCraftProgress,
  findAlloysAndEmotionsForBase,
  getSlotCraftPresets,
  inspectCraftGuideItem,
} from '../src/engine/craftGuideEngine';
import { affixesPerSide, eligibleCraftMods, isCraftBase } from '../src/engine/craftSimEngine';
import { convertTrade2EntriesToPobListings, summarizeTrade2PriceBand } from '../src/engine/trade2ItemToPob';
import * as craftLoader from '../src/services/pob2DataLoader';
import { mergeReleaseCraftDb } from '../src/services/pob2DataLoader';
import { searchAndFetchTrade2Listings, type Trade2ApiListingEntry } from '../src/services/trade2Client';
import type { TradeStatDictionaryPayload } from '../src/services/tradeStatDictionary';
import type { AppStore } from '../src/store/useAppStore';
import type { CraftDb, ReleaseCraftDb } from '../src/types/craftDb';

const readJson = <T,>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

const legacyDb = readJson<CraftDb>('public/data/poe2-craft-db.json');
const releaseCraft = readJson<ReleaseCraftDb>('public/data/poe2-release-craft-db.json');
const kakaoStats = readJson<TradeStatDictionaryPayload>('public/data/poe2-kakao-stats-ko-current.json');
const db = mergeReleaseCraftDb(legacyDb, releaseCraft, kakaoStats);

const TEST_PRICES: Record<string, number> = {
  'orb of transmutation': 0.2,
  'orb of augmentation': 0.2,
  'regal orb': 0.5,
  'exalted orb': 1,
  'chaos orb': 14.5,
  'orb of annulment': 38,
  'divine orb': 110,
  'fracturing orb': 260,
  'omen of sinistral exaltation': 45,
  'omen of dextral exaltation': 45,
  'omen of whittling': 420,
  'crimson iron': 34,
  'scarlet hide': 21,
  'vermilion gold': 28,
};

describe('CraftGuideEngine — Phase 1 POE2WAY feature parity & math verification', () => {
  it('inspects English fractured bow item with exact base, iLv, quality, slots, tiers, and roll%', () => {
    const bowSample = CRAFT_GUIDE_SAMPLES.find((s) => s.id === 'sample-bow-ilvl78')!;
    const inspected = inspectCraftGuideItem(db, { rawText: bowSample.rawText });

    expect(inspected.base.nameEn).toBe('Dualstring Bow');
    expect(inspected.ilvl).toBe(78);
    expect(inspected.ilvlExtracted).toBe(true);
    expect(inspected.rarity).toBe('Rare');
    expect(inspected.quality).toBe(14);
    expect(inspected.sockets).toBe(2);
    expect(inspected.corrupted).toBe(false);
    expect(inspected.hasFractured).toBe(true);
    expect(inspected.implicits).toHaveLength(1);
    expect(inspected.mods.length).toBeGreaterThanOrEqual(3);
    expect(inspected.prefixCount).toBe(2);
    expect(inspected.suffixCount).toBe(1);
    expect(inspected.openPrefixes).toBe(1);
    expect(inspected.openSuffixes).toBe(2);

    const physMod = inspected.mods.find((m) => m.mod.group === 'LocalPhysicalDamagePercent');
    expect(physMod).toBeDefined();
    expect(physMod!.isFractured).toBe(true);
    expect(physMod!.rollPercent).not.toBeNull();
    expect(physMod!.rollPercent!).toBeGreaterThanOrEqual(0);
    expect(physMod!.rollPercent!).toBeLessThanOrEqual(100);
    // At iLv 78, T1 Phys% (iLv 82) is locked, so higherTierIlvlRequired must point to 82.
    expect(physMod!.higherTierIlvlRequired).toBeGreaterThan(78);
  });

  it('inspects Korean pasted boots item accurately without losing mods or iLv', () => {
    const koBoots = CRAFT_GUIDE_SAMPLES.find((s) => s.id === 'sample-boots-ko')!;
    const inspected = inspectCraftGuideItem(db, { rawText: koBoots.rawText });

    expect(inspected.base.slot).toBe('Boots');
    expect(inspected.ilvl).toBe(82);
    expect(inspected.rarity).toBe('Rare');
    expect(inspected.mods.length).toBeGreaterThanOrEqual(2);
    expect(inspected.mods.some((m) => /이동 속도|Movement Speed/i.test(m.labelKo + ' ' + m.mod.lines.join(' ')))).toBe(true);
    expect(inspected.mods.some((m) => /생명력|Life/i.test(m.labelKo + ' ' + m.mod.lines.join(' ')))).toBe(true);
  });

  it('refuses currency crafting steps cleanly on corrupted items', () => {
    const inspected = inspectCraftGuideItem(db, {
      rawText: [
        'Item Class: Wands',
        'Rarity: Rare',
        'Doom Rod',
        'Attuned Wand',
        '--------',
        'Item Level: 82',
        '--------',
        '22% increased Cast Speed',
        '--------',
        'Corrupted',
      ].join('\n'),
    });
    expect(inspected.corrupted).toBe(true);
    const plan = buildGuidedCraftPlan(db, inspected, [], TEST_PRICES);
    expect(plan.readinessTone).toBe('crimson');
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0].titleKo).toContain('타락');
  });

  it('matches hand-computed PoE 2 weapon pDPS/APS/Crit ceiling with multiplicative 20% quality', () => {
    const bow = db.bases.find((b) => b.nameEn === 'Dualstring Bow')!;
    const pool82 = eligibleCraftMods(db, bow.id, 82);
    const physPctT1 = pool82.find((m) => m.id === 'LocalIncreasedPhysicalDamagePercent8')!;
    const flatPhysT1 = pool82.find((m) => m.id === 'LocalAddedPhysicalDamage9')!;
    const aspdT1 = pool82.find((m) => m.id === 'LocalIncreasedAttackSpeed5')!;
    const critT1 = pool82.find((m) => m.id === 'LocalIncreasedCriticalStrikeChance6')!;

    expect(physPctT1 && flatPhysT1 && aspdT1 && critT1).toBeTruthy();

    const inspected = inspectCraftGuideItem(db, { baseId: bow.id, ilvl: 82, quality: 0 });
    const ceiling = computeCraftSpecCeiling(
      db,
      inspected,
      [physPctT1.id, flatPhysT1.id, aspdT1.id, critT1.id],
    );

    expect(ceiling.kind).toBe('weapon');
    expect(ceiling.weapon).toBeDefined();

    // Hand-verify exact max roll formula:
    // LocalIncreasedPhysicalDamagePercent8: (170-179)%
    // LocalAddedPhysicalDamage9: Adds (26-39) to (44-66) Physical Damage
    // LocalIncreasedAttackSpeed5: (17-19)%
    // LocalIncreasedCriticalStrikeChance6: (57-66)%
    const baseMin = bow.weapon.PhysicalDamageMin;
    const baseMax = bow.weapon.PhysicalDamageMax;
    const baseAps = 1000 / bow.weapon.AttackTimeMs;
    const baseCrit = bow.weapon.CriticalStrikeChanceBasisPoints / 100;

    const expectedAps = Math.round(baseAps * 1.19 * 100) / 100;
    const expectedCrit = Math.round(baseCrit * 1.66 * 100) / 100;
    const expectedMinQ20 = Math.round((baseMin + 39) * 2.79 * 1.2);
    const expectedMaxQ20 = Math.round((baseMax + 66) * 2.79 * 1.2);
    const expectedPdpsQ20 = Math.round(((expectedMinQ20 + expectedMaxQ20) / 2) * expectedAps * 10) / 10;

    expect(ceiling.weapon!.targetMaxQ20.aps).toBe(expectedAps);
    expect(ceiling.weapon!.targetMaxQ20.critChancePct).toBe(expectedCrit);
    expect(ceiling.weapon!.targetMaxQ20.physMin).toBe(expectedMinQ20);
    expect(ceiling.weapon!.targetMaxQ20.physMax).toBe(expectedMaxQ20);
    expect(ceiling.weapon!.targetMaxQ20.pDps).toBe(expectedPdpsQ20);
    expect(ceiling.weapon!.targetMaxQ20.totalDps).toBeGreaterThan(ceiling.weapon!.targetMax.totalDps);
    expect(ceiling.weapon!.targetMax.totalDps).toBeGreaterThanOrEqual(ceiling.weapon!.targetMin.totalDps);
    expect(ceiling.virtualItemTextMax).toContain('Dualstring Bow');
    expect(ceiling.virtualItemTextMax).toContain('Quality: +20%');
    expect(ceiling.contributions).toHaveLength(4);

    // Hybrid Phys% + Accuracy (multi-line mod with embedded \n) must also increase pDPS cleanly.
    const hybridT1 = pool82.find((m) => m.id === 'LocalIncreasedPhysicalDamagePercentAndAccuracyRating8')!;
    expect(hybridT1).toBeDefined();
    const ceilingWithHybrid = computeCraftSpecCeiling(
      db,
      inspected,
      [physPctT1.id, flatPhysT1.id, hybridT1.id, aspdT1.id, critT1.id],
    );
    expect(ceilingWithHybrid.weapon!.targetMaxQ20.pDps).toBeGreaterThan(ceiling.weapon!.targetMaxQ20.pDps);
    const hybridContrib = ceilingWithHybrid.contributions.find((c) => c.modId === hybridT1.id)!;
    expect(hybridContrib.deltaLabelKo).toMatch(/^총 DPS \+/);
  });

  it('matches hand-computed pure Energy Shield armour ceiling with 20% multiplicative quality', () => {
    const robe = db.bases.find((b) => b.nameEn === 'Vile Robe')!;
    const pool84 = eligibleCraftMods(db, robe.id, 84);
    const esPctT1 = pool84
      .filter((m) => m.group === 'DefencesPercent' && m.lines.some((l) => /% increased Energy Shield$/i.test(l)))
      .sort((a, b) => b.level - a.level)[0]!;
    const flatEsT1 = pool84
      .filter((m) => (m.group === 'BaseLocalDefences' || m.group === 'IncreasedEnergyShield') &&
        m.lines.length === 1 && /^\+\(\d+-\d+\) to maximum Energy Shield$/i.test(m.lines[0]))
      .sort((a, b) => b.level - a.level)[0]!;

    expect(esPctT1 && flatEsT1).toBeTruthy();
    const inspected = inspectCraftGuideItem(db, { baseId: robe.id, ilvl: 84, quality: 0 });
    const ceiling = computeCraftSpecCeiling(db, inspected, [esPctT1.id, flatEsT1.id]);

    expect(ceiling.kind).toBe('armour');
    expect(ceiling.armour).toBeDefined();
    expect(ceiling.armour!.targetMaxQ20.energyShield).toBeGreaterThan(ceiling.armour!.targetMax.energyShield);
    expect(ceiling.armour!.targetMax.energyShield).toBeGreaterThan(ceiling.armour!.base.energyShield);
    expect(ceiling.armour!.targetMaxQ20.energyShield).toBe(
      Math.round(
        (robe.armour.EnergyShield + Number(flatEsT1.lines[0].match(/-(\d+)\)/)![1])) *
          (1 + Number(esPctT1.lines[0].match(/-(\d+)\)/)![1]) / 100) *
          1.2,
      ),
    );
  });

  it('tracks iLv cutoffs accurately across iLv 70, 78, 82, and 100', () => {
    const bow = db.bases.find((b) => b.nameEn === 'Dualstring Bow')!;
    const r70 = analyzeIlvlCutoffs(db, bow, 70);
    const r78 = analyzeIlvlCutoffs(db, bow, 78);
    const r82 = analyzeIlvlCutoffs(db, bow, 82);
    const r100 = analyzeIlvlCutoffs(db, bow, 100);

    expect(r70.lockedT1Mods.length).toBeGreaterThan(r78.lockedT1Mods.length);
    expect(r78.lockedT1Mods.length).toBeGreaterThan(r82.lockedT1Mods.length);
    expect(r100.lockedT1Mods).toHaveLength(0);
    expect(r100.status).toBe('t1_complete');
    // At iLv 78, T1 Phys% (level 82) must appear in lockedT1Mods and breakpoints.
    expect(r78.lockedT1Mods.some((m) => m.t1ModId === 'LocalIncreasedPhysicalDamagePercent8')).toBe(true);
    expect(r78.breakpoints.some((bp) => bp.ilvl === 82)).toBe(true);
  });

  it('attaches deterministic 1.0 sources (Essences, Omens, Verisium Alloys, Liquid Emotions)', () => {
    const ring = db.bases.find((b) => b.slot === 'Ring' && isCraftBase(b))!;
    const catalog = buildFriendlyModCatalog(db, ring, 82, { prices: TEST_PRICES });
    expect(catalog.length).toBeGreaterThan(20);
    expect(catalog.some((g) => g.deterministicSources.some((s) => s.kind === 'essence'))).toBe(true);
    expect(catalog.some((g) => g.deterministicSources.some((s) => s.kind === 'omen'))).toBe(true);
    expect(findAlloysAndEmotionsForBase(ring, TEST_PRICES).length).toBeGreaterThan(0);

    const rubyJewel = db.bases.find((b) => b.slot === 'Jewel' && b.nameEn === 'Ruby')!;
    const jewelSources = findAlloysAndEmotionsForBase(rubyJewel, TEST_PRICES);
    expect(jewelSources.some((s) => s.kind === 'emotion')).toBe(true);
  });

  it('sweeps ALL craftable 1.0 bases (1,000+ bases) and all 5 samples with zero crashes, zero NaN, and valid presets', () => {
    const craftable = db.bases.filter(isCraftBase);
    expect(craftable.length).toBeGreaterThan(1000);

    let presetVerifiedBases = 0;
    for (const base of craftable) {
      const inspected = inspectCraftGuideItem(db, { baseId: base.id, ilvl: 82 });
      const cutoffs = analyzeIlvlCutoffs(db, base, 82);
      expect(Number.isFinite(cutoffs.maxRelevantIlvl)).toBe(true);

      const presets = getSlotCraftPresets(db, base, 82);
      const poolIds = new Set(eligibleCraftMods(db, base.id, 82).map((m) => m.id));
      const limit = affixesPerSide(base);

      for (const preset of presets) {
        const groups = new Set<string>();
        const counts = { Prefix: 0, Suffix: 0 };
        for (const id of preset.targetModIds) {
          expect(poolIds.has(id), `${base.id} preset ${preset.id} has out-of-pool mod ${id}`).toBe(true);
          const mod = db.mods.find((m) => m.id === id) ?? (db.specialMods ?? []).find((m) => m.id === id);
          expect(mod, `missing mod ${id}`).toBeDefined();
          expect(groups.has(mod!.group), `duplicate group ${mod!.group} in ${base.id}`).toBe(false);
          groups.add(mod!.group);
          counts[mod!.type] += 1;
          expect(counts[mod!.type]).toBeLessThanOrEqual(limit);
        }
        presetVerifiedBases += 1;
      }

      const firstTargetIds = presets[0]?.targetModIds ?? [];
      const ceiling = computeCraftSpecCeiling(db, inspected, firstTargetIds);
      expect(ceiling.virtualItemTextMax.length).toBeGreaterThan(20);
      if (ceiling.weapon) {
        expect(Number.isFinite(ceiling.weapon.targetMaxQ20.totalDps)).toBe(true);
        expect(ceiling.weapon.targetMaxQ20.totalDps).toBeGreaterThanOrEqual(0);
      }
      if (ceiling.armour) {
        expect(Number.isFinite(ceiling.armour.targetMaxQ20.totalDefence)).toBe(true);
        expect(ceiling.armour.targetMaxQ20.totalDefence).toBeGreaterThanOrEqual(0);
      }
    }
    expect(presetVerifiedBases).toBeGreaterThan(500);

    for (const sample of CRAFT_GUIDE_SAMPLES) {
      const inspected = inspectCraftGuideItem(db, { rawText: sample.rawText });
      const presets = getSlotCraftPresets(db, inspected.base, inspected.ilvl);
      const plan = buildGuidedCraftPlan(db, inspected, presets[0]?.targetModIds ?? [], TEST_PRICES);
      expect(plan.steps.length).toBeGreaterThanOrEqual(2);
    }
    expect(CRAFT_GLOSSARY_KO.length).toBeGreaterThanOrEqual(8);
  }, 30_000);

  it('builds Value Ladder Trade2 queries and computes exact price jumps from mocked live listings', async () => {
    const wand = db.bases.find((b) => b.nameEn === 'Attuned Wand')!;
    const presets = getSlotCraftPresets(db, wand, 82);
    expect(presets.length).toBeGreaterThan(0);
    const targetIds = presets[0].targetModIds;
    const inspected = inspectCraftGuideItem(db, { baseId: wand.id, ilvl: 82 });

    const stages = buildValueLadderStages(db, inspected, targetIds, { securableOnly: true });
    expect(stages.length).toBeGreaterThanOrEqual(2);
    expect(stages[0].id).toBe('stage-base');
    expect(stages[0].queryGlobal.query.type).toBe('Attuned Wand');
    expect(stages[0].queryGlobal.query.status).toEqual({ option: 'securable' });

    const mockStagePrice = async (stageIdx: number, exPrices: number[]) => {
      const entries: Trade2ApiListingEntry[] = exPrices.map((p, idx) => ({
        id: `s${stageIdx}-${idx}`,
        listing: { method: 'securable', price: { amount: p, currency: 'exalted' } },
        item: { name: `Wand ${idx}`, baseType: 'Attuned Wand', ilvl: 82, frameType: 2, explicitMods: [] },
      }));
      const res = await searchAndFetchTrade2Listings('Conquerors of Wraeclast', stages[stageIdx].queryGlobal, {
        realm: 'global',
        fetcher: async (url) => {
          if (url.includes('/search/')) {
            return {
              status: 200,
              body: JSON.stringify({ id: `q-${stageIdx}`, result: entries.map((e) => e.id), total: entries.length }),
              headers: {},
            };
          }
          return { status: 200, body: JSON.stringify({ result: entries }), headers: {} };
        },
      });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error('expected ok');
      return summarizeTrade2PriceBand(convertTrade2EntriesToPobListings(res.data.entries));
    };

    const baseBand = await mockStagePrice(0, [10, 15, 20]);
    const finalBand = await mockStagePrice(stages.length - 1, [300, 420, 500]);
    expect(baseBand.medianEx).toBe(15);
    expect(finalBand.medianEx).toBe(420);
    const jump = formatPriceJumpKo(baseBand.medianEx, finalBand.medianEx);
    expect(jump).toContain('+405 Ex');
    expect(jump).toContain('28.0배');
  });

  it('detects live craft progress diff when a new mod is slammed onto a bow', () => {
    const beforeRaw = [
      'Item Class: Bows',
      'Rarity: Rare',
      'Tempest String',
      'Dualstring Bow',
      '--------',
      'Item Level: 82',
      '--------',
      '175% increased Physical Damage (fractured)',
      'Adds 32 to 58 Physical Damage',
    ].join('\n');
    const afterRaw = `${beforeRaw}\n19% increased Attack Speed`;

    const before = inspectCraftGuideItem(db, { rawText: beforeRaw });
    const after = inspectCraftGuideItem(db, { rawText: afterRaw });
    const targetIds = after.mods.map((m) => m.mod.id);
    const diff = diffCraftProgress(db, before, after, targetIds);

    expect(diff.addedMods).toHaveLength(1);
    expect(diff.removedMods).toHaveLength(0);
    expect(diff.targetHitAfter).toBe(diff.targetHitBefore + 1);
    expect(diff.specDeltaKo).toMatch(/^총 DPS \+/);
  });

  it('executes read-only analyze_craft_guide AI tool cleanly without clipboard or trade calls', async () => {
    const spy = vi.spyOn(craftLoader, 'loadCraftDb').mockResolvedValue(db);
    try {
      const state = createAppStartupPob2State();
      state.patchMode = '1.0';
      const mockStore = {
        selectedLeague: 'Conquerors of Wraeclast',
        pob2State: state,
        pob2Bundle: null,
        craftExchange: null,
        marketRates: {
          league: 'Conquerors of Wraeclast',
          source: 'test',
          updatedAt: new Date().toISOString(),
          isLive: true,
          items: [{ id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', category: 'currency', priceEx: 110, trend: [] }],
          craftPrices: TEST_PRICES,
        },
      } as unknown as AppStore;

      const res = await executeAiToolAsync(
        'analyze_craft_guide',
        { rawText: CRAFT_GUIDE_SAMPLES[0].rawText },
        mockStore,
      );
      expect(res.ok).toBe(true);
      expect(res.summaryKo).toContain('iLv 78');
      const data = res.data as Record<string, unknown>;
      expect(data.lockedT1Count).toBeGreaterThan(0);
      expect(Array.isArray(data.steps)).toBe(true);
      expect((data.steps as unknown[]).length).toBeGreaterThanOrEqual(2);

      // Must reject unrecognized base instead of silently falling back to an arbitrary Amulet.
      const unknownBaseRes = await executeAiToolAsync(
        'analyze_craft_guide',
        { rawText: 'Completely Unknown Text Without Any Base' },
        mockStore,
      );
      expect(unknownBaseRes.ok).toBe(false);

      // Must reject ineligible / out-of-iLv targetModIds.
      const bow = db.bases.find((b) => b.nameEn === 'Dualstring Bow')!;
      const ineligibleRes = await executeAiToolAsync(
        'analyze_craft_guide',
        { baseId: bow.id, ilvl: 70, targetModIds: ['LocalIncreasedPhysicalDamagePercent8'] },
        mockStore,
      );
      expect(ineligibleRes.ok).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('covers all PR #104 review edge cases: Korean ceiling rolls, quality override, mirrored items, magic slots, caster/glove presets, and Value Ladder filters', () => {
    // 1. Korean pasted boots must compute exact current rolled stats (not bare 0).
    const koBoots = CRAFT_GUIDE_SAMPLES.find((s) => s.id === 'sample-boots-ko')!;
    const inspectedKo = inspectCraftGuideItem(db, { rawText: koBoots.rawText });
    const koCeiling = computeCraftSpecCeiling(db, inspectedKo, []);
    expect(koCeiling.summary.current.moveSpeedPct).toBe(30);
    expect(koCeiling.summary.current.maxLife).toBe(92);
    expect(koCeiling.summary.current.totalEleRes).toBe(38);

    // 2. Explicit quality override must supersede parsed Quality line from pasted text.
    const bowSample = CRAFT_GUIDE_SAMPLES.find((s) => s.id === 'sample-bow-ilvl78')!;
    const defaultQual = inspectCraftGuideItem(db, { rawText: bowSample.rawText });
    expect(defaultQual.quality).toBe(14);
    const overriddenQual = inspectCraftGuideItem(db, { rawText: bowSample.rawText, quality: 20 });
    expect(overriddenQual.quality).toBe(20);

    // 3. Mirrored items must block crafting steps & Divine improvement.
    const mirrored = inspectCraftGuideItem(db, {
      rawText: [
        'Item Class: Wands',
        'Rarity: Rare',
        'Mirror Rod',
        'Attuned Wand',
        '--------',
        'Item Level: 82',
        '--------',
        '22% increased Cast Speed',
        '--------',
        'Mirrored',
      ].join('\n'),
    });
    expect(mirrored.mirrored).toBe(true);
    expect(mirrored.mods.every((m) => !m.canDivineImprove)).toBe(true);
    const mirroredPlan = buildGuidedCraftPlan(db, mirrored, [], TEST_PRICES);
    expect(mirroredPlan.readinessTone).toBe('crimson');
    expect(mirroredPlan.steps).toHaveLength(1);
    expect(mirroredPlan.steps[0].titleKo).toContain('복제');

    // 4. Normal & Magic items report rarity-accurate current open slots (not rare 3/3).
    const bow = db.bases.find((b) => b.nameEn === 'Dualstring Bow')!;
    const normalBow = inspectCraftGuideItem(db, { baseId: bow.id, ilvl: 82 });
    expect(normalBow.currentMaxPerSide).toBe(0);
    expect(normalBow.openPrefixes).toBe(0);
    expect(normalBow.openSuffixes).toBe(0);

    const magicBow = inspectCraftGuideItem(db, {
      rawText: [
        'Item Class: Bows',
        'Rarity: Magic',
        'Tyrannical Dualstring Bow',
        '--------',
        'Item Level: 82',
        '--------',
        '175% increased Physical Damage',
      ].join('\n'),
    });
    expect(magicBow.rarity).toBe('Magic');
    expect(magicBow.currentMaxPerSide).toBe(1);
    expect(magicBow.openPrefixes).toBe(0);
    expect(magicBow.openSuffixes).toBe(1);

    // 5. Caster weapon with nonzero weapon.PhysicalDamageMax still gets caster presets, and Gloves get glove presets.
    const wand = db.bases.find((b) => b.nameEn === 'Attuned Wand')!;
    const wandWithPhys = { ...wand, weapon: { PhysicalDamageMin: 10, PhysicalDamageMax: 20 } };
    const casterPresets = getSlotCraftPresets(db, wandWithPhys, 82);
    expect(casterPresets.some((p) => p.id === 'caster-endgame')).toBe(true);
    expect(casterPresets.some((p) => p.id === 'phys-endgame')).toBe(false);

    const gloves = db.bases.find((b) => b.slot === 'Gloves' && isCraftBase(b))!;
    const glovePresets = getSlotCraftPresets(db, gloves, 82);
    expect(glovePresets.some((p) => p.id === 'gloves-offence')).toBe(true);

    // 6. Value Ladder: stage-base enforces normal + uncorrupted, and 5-mod stage tracks cappedModCount & isPartialFilter.
    const bowPresets = getSlotCraftPresets(db, bow, 82);
    const physPreset = bowPresets.find((p) => p.id === 'phys-endgame')!;
    expect(physPreset.targetModIds.length).toBeGreaterThanOrEqual(5);
    const stages = buildValueLadderStages(db, normalBow, physPreset.targetModIds, { securableOnly: true });
    const baseStageFilters = stages[0].queryGlobal.query.filters as {
      type_filters?: { filters?: { rarity?: { option: string } } };
      misc_filters?: { filters?: { corrupted?: { option: string } } };
    };
    expect(baseStageFilters.type_filters?.filters?.rarity).toEqual({ option: 'normal' });
    expect(baseStageFilters.misc_filters?.filters?.corrupted).toEqual({ option: 'false' });
    const finalStage = stages.at(-1)!;
    expect(finalStage.mods.length).toBe(physPreset.targetModIds.length);
    expect(finalStage.isPartialFilter).toBe(true);
    expect(finalStage.cappedModCount + finalStage.unmappedModCount).toBeGreaterThan(0);
  });
});
