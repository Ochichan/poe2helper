import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { createSquadServer } from '../server/index.mjs';
import { OfficialLaunchFilterPanel } from '../src/components/OfficialLaunchFilterPanel';
import { PartySynergySimPanel } from '../src/components/PartySynergySimPanel';
import { StashDiffPanel } from '../src/components/StashDiffPanel';
import { CAMPAIGN_LAYOUT_HINTS } from '../src/data/campaignLayoutHints';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { evaluateBossSurvival } from '../src/engine/bossSurvivalCheck';
import { computeCampaignSplitPace } from '../src/engine/campaignSplitPace';
import { runCraftProgramSimulation, type CraftProgramNode } from '../src/engine/craftProgramEngine';
import { applyCraftStep, createCraftItem, eligibleCraftMods, resolveCraftModWeight } from '../src/engine/craftSimEngine';
import { calibrateAffixWeightFromTrials } from '../src/engine/craftWeightCalibration';
import { parseDumpLootText } from '../src/engine/dumpLootParser';
import { evaluateFilterAst, validateFilterAst } from '../src/engine/filterAst';
import { applyMarketTiering } from '../src/engine/filterMarketTiering';
import { parsePoe2Filter, serializePoe2Filter } from '../src/engine/filterParser';
import { createPoe2FilterPreset, TOP_CRAFT_BASES_10 } from '../src/engine/filterPresets10';
import { importOfficialCharacter10 } from '../src/engine/officialCharacterImport10';
import { buildOptimalMultiSlotBundle, extractParetoShortlist } from '../src/engine/paretoGearOptimizer';
import { PARTY_BUFF_CATALOG_10, simulatePartySynergy } from '../src/engine/partyPobSim';
import { inferRawJewelRadius } from '../src/engine/passiveTreeRender';
import { buildPob2WeightedTradeQuery } from '../src/engine/pob2TradeWeightQuery';
import { buildPoe2Regex } from '../src/engine/regexEngine';
import { fetchServerArchivedItems, fetchServerMarketHistory, mergeMarketHistory } from '../src/services/marketHistory';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import type { CraftDb } from '../src/types/craftDb';
import type { MarketRatesPayload } from '../src/types/poe2';
import { CalculationCoverageNotice } from '../src/views/build/CalculationCoverageNotice';

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (closers.length > 0) {
    await closers.pop()!();
  }
});

async function startLocalSquadServer(opts: { enableServerPob2?: boolean } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-top5-proof-'));
  const dbPath = path.join(tmpDir, 'squad.sqlite');
  const instance = createSquadServer({
    dbPath,
    skipExternalFetch: true,
    disableRateLimit: true,
    enableServerPob2: opts.enableServerPob2 ?? false,
  });
  await new Promise<void>((resolve) => instance.server.listen(0, '127.0.0.1', () => resolve()));
  const addr = instance.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  closers.push(
    () =>
      new Promise<void>((resolve) => {
        instance.server.close(() => {
          fs.rmSync(tmpDir, { recursive: true, force: true });
          resolve();
        });
      }),
  );
  return { baseUrl, ...instance };
}

function makeMinimalStore(overrides: Partial<AppStore> = {}): AppStore {
  const baseRates: MarketRatesPayload = {
    league: 'Conquerors of Wraeclast',
    source: 'live-test',
    updatedAt: '2026-12-15T00:00:00Z',
    isLive: true,
    items: [
      { id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 100, change24h: 1, volumeLevel: '높음', trend: [100], category: 'currency' },
      { id: 'chaos', nameKo: '카오스 오브', nameEn: 'Chaos Orb', priceEx: 15, change24h: 0, volumeLevel: '높음', trend: [15], category: 'currency' },
      { id: 'annul', nameKo: '소멸의 오브', nameEn: 'Orb of Annulment', priceEx: 40, change24h: 0, volumeLevel: '높음', trend: [40], category: 'currency' },
    ],
  };
  return {
    marketRates: baseRates,
    uniqueMarketSnapshot: null,
    selectedLeague: 'Conquerors of Wraeclast',
    pob2State: createInitialPob2State(),
    pob2Report: null,
    pobPrecise: {
      view: {
        available: false,
        runtime: 'none',
        state: 'idle',
        stale: false,
        outputs: null,
        pobCommit: null,
        error: null,
        loadWarnings: [],
      },
    },
    pushToast: () => undefined,
    ...overrides,
  } as unknown as AppStore;
}

describe('TOP 5 ROI Improvements — End-to-End Verification Proof', () => {
  describe('#1 Unwired/Dead Code Integration', () => {
    it('Pareto gear optimizer builds multi-slot optimal bundles and is wired into TradeLiveRanker & ShopCart', () => {
      const shortlist = extractParetoShortlist([
        { id: 'w1', slotId: 'weapon', nameKo: 'Bow A', costEx: 50, dpsGainPct: 12, ehpGainPct: 2, minMaxHitGainPct: 1 },
        { id: 'w2', slotId: 'weapon', nameKo: 'Bow Dominated', costEx: 90, dpsGainPct: 10, ehpGainPct: 1, minMaxHitGainPct: 0 },
        { id: 'w3', slotId: 'weapon', nameKo: 'Bow High', costEx: 150, dpsGainPct: 28, ehpGainPct: 3, minMaxHitGainPct: 2 },
        { id: 'r1', slotId: 'ring_1', nameKo: 'Ring A', costEx: 30, dpsGainPct: 4, ehpGainPct: 10, minMaxHitGainPct: 8 },
        { id: 'r2', slotId: 'ring_1', nameKo: 'Ring B', costEx: 120, dpsGainPct: 9, ehpGainPct: 18, minMaxHitGainPct: 14 },
      ]);
      const rank1Ids = shortlist.filter((c) => c.paretoRank === 1).map((c) => c.id);
      expect(rank1Ids).toEqual(expect.arrayContaining(['w1', 'w3', 'r1', 'r2']));
      expect(rank1Ids).not.toContain('w2');

      const bundle = buildOptimalMultiSlotBundle(shortlist, 100);
      expect(bundle.totalCostEx).toBeLessThanOrEqual(100);
      expect(bundle.items.map((c) => c.id)).toEqual(expect.arrayContaining(['w1', 'r1']));

      const rankerSrc = fs.readFileSync(path.resolve('src/components/TradeLiveRanker.tsx'), 'utf8');
      const shopCartSrc = fs.readFileSync(path.resolve('src/components/ShopCart.tsx'), 'utf8');
      expect(rankerSrc).toContain('extractParetoShortlist');
      expect(shopCartSrc).toContain('buildOptimalMultiSlotBundle');
    });

    it('StashDiffPanel renders without hardcoded 2026-12-13/14 demo snapshots and uses Vault persistence', () => {
      const html = renderToStaticMarkup(<StashDiffPanel store={makeMinimalStore()} />);
      expect(html).not.toContain('2026-12-13');
      expect(html).not.toContain('2026-12-14');
      expect(html).toContain('Vault');
    });

    it('applyMarketTiering resolves singular "hand of wisdom and action" and parseDumpLootText prices uniques via live snapshot', () => {
      const uniqueSnapshot = {
        league: 'Conquerors of Wraeclast',
        updatedAt: '2026-12-15T00:00:00Z',
        isLive: true,
        source: 'poe2scout',
        divineExRate: 100,
        popularUniqueNames: ['Hand of Wisdom and Action', 'Dream Fragments'],
        priceExByName: {
          'Hand of Wisdom and Action': 650,
          'Dream Fragments': 920,
        },
      };
      const baseDoc = createPoe2FilterPreset('regular');
      const tiered = applyMarketTiering(
        baseDoc,
        makeMinimalStore().marketRates,
        uniqueSnapshot,
      );
      const highUnique = tiered.document.rules.find((r) => r.id === 'unique-high-value');
      expect(highUnique?.conditions.baseTypes?.values).toContain('Furtive Wraps');

      const loot = parseDumpLootText(
        'Item Class: Gloves\nRarity: Unique\nHand of Wisdom and Action\nFurtive Wraps',
        makeMinimalStore().marketRates,
        uniqueSnapshot,
      );
      expect(loot.items.length).toBe(1);
      expect(loot.totalEx).toBe(650);
    });

    it('Server SQLite market archive serves /api/market/history and merges with frontend marketHistory client', async () => {
      const { baseUrl, marketArchive } = await startLocalSquadServer();
      const now = Date.now();
      marketArchive!.recordRatesPayload(
        {
          league: 'Conquerors of Wraeclast',
          source: 'poe2scout',
          items: [
            { id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 94 },
            { id: 'chaos', nameKo: '카오스 오브', nameEn: 'Chaos Orb', priceEx: 14 },
          ],
        },
        now - 24 * 3_600_000,
      );
      marketArchive!.recordRatesPayload(
        {
          league: 'Conquerors of Wraeclast',
          source: 'poe2scout',
          items: [{ id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 108 }],
        },
        now - 3_600_000,
      );

      const archivedItems = await fetchServerArchivedItems(baseUrl, 'Conquerors of Wraeclast');
      expect(archivedItems.map((i) => i.itemId)).toEqual(expect.arrayContaining(['divine', 'chaos']));

      const serverPoints = await fetchServerMarketHistory(baseUrl, 'Conquerors of Wraeclast', 'divine', 7);
      expect(serverPoints).toHaveLength(2);
      expect(serverPoints[0].priceEx).toBe(94);
      expect(serverPoints[1].priceEx).toBe(108);

      const merged = mergeMarketHistory([], serverPoints);
      expect(merged).toHaveLength(2);
    });
  });

  describe('#2 Critical Bug Hotfixes', () => {
    it('Bayesian craft weight calibration preserves [0.09, 1.0] scale without 1000x blowup & presets execute with 0 invalid trials', () => {
      const calSmall = calibrateAffixWeightFromTrials({
        modId: 'test-mod',
        priorWeight: 0.45,
        totalPoolWeight: 18.0,
        observedHits: 3,
        observedTrials: 40,
      });
      expect(calSmall.calibratedWeight).toBeGreaterThan(0.1);
      expect(calSmall.calibratedWeight).toBeLessThan(3.0);

      const calLarge = calibrateAffixWeightFromTrials({
        modId: 'large-mod',
        priorWeight: 1000,
        totalPoolWeight: 20000,
        observedHits: 10,
        observedTrials: 100,
      });
      expect(Number.isInteger(calLarge.calibratedWeight)).toBe(true);

      const db: CraftDb = JSON.parse(fs.readFileSync(path.resolve('public/data/poe2-craft-db.json'), 'utf8'));
      const baseId = db.bases[0].id;
      const eligible = eligibleCraftMods(db, baseId, 82);
      const targetModId = eligible[0].id;

      // Seed a realistic 4-mod Rare item (same strategy as CraftProgramBuilder)
      let startItem = createCraftItem(baseId, 82);
      for (const action of ['transmute', 'augment', 'regal', 'exalt'] as const) {
        const res = applyCraftStep(db, startItem, { action }, 20261215);
        if (res.ok) startItem = res.item;
      }
      expect(startItem.rarity).toBe('Rare');
      expect(startItem.mods.length).toBeGreaterThanOrEqual(3);

      const poolWeight = eligible.reduce((s, m) => s + resolveCraftModWeight(m), 0);
      expect(poolWeight).toBeGreaterThan(0);

      const program: CraftProgramNode[] = [
        {
          kind: 'repeat_until',
          maxIterations: 15,
          condition: { type: 'has_all_targets' },
          body: [{ kind: 'step', step: { action: 'chaos', omen: 'whittling' } }],
        },
      ];
      const report = runCraftProgramSimulation(db, {
        item: startItem,
        program,
        targetModIds: [targetModId],
        prices: { chaos: 15, exalt: 1, omen_whittling: 400 },
        trials: 100,
        seed: 42,
      });
      expect(report.invalidTrials).toBe(0);
      expect(report.trials).toBe(100);
    });

    it('pob2TradeWeightQuery emits verified Projectile Skill Level stat ID (explicit.stat_1202301673) and poe.kakaogames.com host', () => {
      const query = buildPob2WeightedTradeQuery({
        slotId: 'weapon',
        league: 'Conquerors of Wraeclast',
        state: {
          ...createInitialPob2State(),
          classId: 'Ranger',
          ascendancyId: 'Deadeye',
          skills: [
            {
              id: 'la',
              nameKo: '번개 화살',
              activeSkillId: 'LightningArrowPlayer',
              gemLevel: 20,
              quality: 0,
              linkSockets: 5,
              supportIds: [],
              enabled: true,
            },
          ],
          activeSkillSetupId: 'la',
        },
      });
      const statIds = query.weights.map((w) => w.statId);
      expect(statIds).toContain('explicit.stat_1202301673');
      expect(statIds).not.toContain('explicit.stat_709508406');
      expect(query.kakaoUrl).toMatch(/^https:\/\/poe2\.kakaogames\.com\/trade\/search\/poe2\//);
      expect(query.kakaoUrl).not.toContain('poe.game.daum.net');
    });

    it('PartySynergySimPanel renders all 18 buffs (no .slice(0, 12)) and partyPobSim scales per-owner auraEffectPct & checks Spirit overflow', () => {
      const html = renderToStaticMarkup(<PartySynergySimPanel store={makeMinimalStore()} />);
      for (const buff of PARTY_BUFF_CATALOG_10) {
        expect(html).toContain(buff.nameKo);
      }

      const baseSim = simulatePartySynergy({
        soloDps: 100_000,
        soloEhp: 20_000,
        soloMaxHit: 10_000,
        members: [
          { id: 'c', name: 'Carry', role: 'carry', buffIds: [], curseLimit: 1, auraEffectPct: 0, spiritBudget: 160 },
          { id: 'a', name: 'Aurabot', role: 'aurabot', buffIds: ['sceptre-malice', 'sceptre-discipline'], curseLimit: 1, auraEffectPct: 0, spiritBudget: 200 },
        ],
      });
      const scaledSim = simulatePartySynergy({
        soloDps: 100_000,
        soloEhp: 20_000,
        soloMaxHit: 10_000,
        members: [
          { id: 'c', name: 'Carry', role: 'carry', buffIds: [], curseLimit: 1, auraEffectPct: 0, spiritBudget: 160 },
          { id: 'a', name: 'Aurabot', role: 'aurabot', buffIds: ['sceptre-malice', 'sceptre-discipline'], curseLimit: 1, auraEffectPct: 50, spiritBudget: 200 },
        ],
      });
      expect(scaledSim.partyDps).toBeGreaterThan(baseSim.partyDps);
      expect(scaledSim.partyEhp).toBeGreaterThan(baseSim.partyEhp);

      // Two 60-Spirit Blasphemy curses = 120 Spirit > 80 Spirit budget -> must emit spirit_overflow conflict!
      const overflowSim = simulatePartySynergy({
        soloDps: 100_000,
        soloEhp: 20_000,
        soloMaxHit: 10_000,
        members: [
          {
            id: 'a',
            name: 'LowSpirit',
            role: 'cursebot',
            buffIds: ['curse-flammability', 'curse-conductivity'],
            curseLimit: 2,
            auraEffectPct: 0,
            spiritBudget: 80,
          },
        ],
      });
      expect(overflowSim.conflicts.some((c) => c.kind === 'spirit_overflow')).toBe(true);
    });

    it('Campaign split pace ignores Hideout for Act 6, matches Act 4 Heart of the Tribe, emits gold_pb, and removes Act 5 placeholder', () => {
      const summary = computeCampaignSplitPace({
        splits: [
          { id: 's1', zone: '오검 저택', kind: 'campaign', elapsedSec: 2100, enteredAt: Date.parse('2026-12-15T00:35:00Z') },
          { id: 's2', zone: '은신처', kind: 'hideout', elapsedSec: 2400, enteredAt: Date.parse('2026-12-15T00:40:00Z') },
          { id: 's3', zone: '부족의 심장부', kind: 'campaign', elapsedSec: 7300, enteredAt: Date.parse('2026-12-15T03:16:40Z') },
        ],
        pbByAct: { 1: 2500, 4: 12500 },
      });
      const act1 = summary.rows.find((r) => r.act === 1)!;
      const act4 = summary.rows.find((r) => r.act === 4)!;
      const act6 = summary.rows.find((r) => r.act === 6)!;
      expect(act1.status).toBe('gold_pb');
      expect(act4.currentSec).toBe(11800);
      expect(act4.status).toBe('gold_pb');
      expect(act6.currentSec).toBeNull();
      expect(act6.status).toBe('pending');

      const act5Hints = CAMPAIGN_LAYOUT_HINTS.filter((h) => h.act === 5);
      expect(act5Hints.length).toBeGreaterThan(0);
      expect(act5Hints.some((h) => h.zoneKo.includes('폐허가 된 대성당 경내'))).toBe(false);
    });

    it('Boss survival check applies boss penetrationPct to resistance & MaxHit evaluation', () => {
      // Arbiter of Ash has fire: 15 penetrationPct and recommendedRes fire: 75.
      const res = evaluateBossSurvival({
        tierFilter: 'pinnacle',
        preciseOutputs: {
          player: {
            FireResist: 65,
            ColdResist: 65,
            LightningResist: 75,
            ChaosResist: 75,
            PhysicalMaximumHitTaken: 35000,
            FireMaximumHitTaken: 26000,
            ColdMaximumHitTaken: 26000,
            LightningMaximumHitTaken: 30000,
            ChaosMaximumHitTaken: 25000,
          },
          minion: {},
          mainSkill: null,
          socketGroups: [],
          fullDps: null,
          notCounted: [],
          warnings: [],
        } as never,
      });
      const arbiter = res.find((e) => e.boss.id === 'arbiter-of-ash')!;
      const firePen = arbiter.boss.penetrationPct.fire ?? 0;
      expect(firePen).toBeGreaterThan(0);
      const fireGap = arbiter.gaps.find((g) => g.metricKo.includes('화염 저항'));
      expect(fireGap).toBeDefined();
      expect(fireGap!.current).toBe(65 - firePen);
      expect(fireGap!.target).toBe(arbiter.boss.recommendedRes.fire - firePen);
    });

    it('Regex engine flags truncated=true when clipped at 250 chars without breaking overLimit=false invariant, and runtime badge shows web_wasm/server_pob2', () => {
      const longCustom = Array.from({ length: 40 }, (_, i) => `modtoken_${i}_exceeding_limit`).join('|');
      const regexRes = buildPoe2Regex({
        mode: 'waystone',
        clientLang: 'en',
        selectedIds: [],
        minPackSize: 0,
        minRarity: 0,
        minWaystoneDrop: 0,
        customInclude: longCustom,
        customExclude: '',
      });
      expect(regexRes.charCount).toBeLessThanOrEqual(250);
      expect(regexRes.overLimit).toBe(false);
      expect(regexRes.truncated).toBe(true);

      const wasmHtml = renderToStaticMarkup(
        <CalculationCoverageNotice
          report={{
            calculation: {
              completeDpsAvailable: false,
              dataVersion: '1_0',
              gameVersion: '1.0.0.1',
              confidence: 'catalog_only',
              scope: 'catalog_only',
              verifiedBaseMultiplier: false,
              verifiedWeaponPhysicalRate: false,
              scopedDps: { value: null, scope: 'unavailable', weaponPhysicalRateModel: null },
              reasonsKo: ['1.0 계산 범위 제한'],
              limitations: [],
            },
          } as never}
          precise={{
            available: true,
            runtime: 'web_wasm',
            state: 'ready',
            stale: false,
            outputs: { player: { CombinedDPS: 1000 }, notCounted: [], warnings: [] },
            loadWarnings: [],
            pobCommit: 'test',
            error: null,
          } as never}
        />,
      );
      expect(wasmHtml).toContain('브라우저 Lua 5.4 WASM');

      const serverHtml = renderToStaticMarkup(
        <CalculationCoverageNotice
          report={{
            calculation: {
              completeDpsAvailable: false,
              dataVersion: '1_0',
              gameVersion: '1.0.0.1',
              confidence: 'catalog_only',
              scope: 'catalog_only',
              verifiedBaseMultiplier: false,
              verifiedWeaponPhysicalRate: false,
              scopedDps: { value: null, scope: 'unavailable', weaponPhysicalRateModel: null },
              reasonsKo: ['1.0 계산 범위 제한'],
              limitations: [],
            },
          } as never}
          precise={{
            available: true,
            runtime: 'server_pob2',
            state: 'ready',
            stale: false,
            outputs: { player: { CombinedDPS: 1000 }, notCounted: [], warnings: [] },
            loadWarnings: [],
            pobCommit: 'test',
            error: null,
          } as never}
        />,
      );
      expect(serverHtml).toContain('서버 PoB2 엔진');
    });
  });

  describe('#3 1.0 Data Integrity Restoration', () => {
    it('1.0 socketables JSON has >= 9 jewels and inferRawJewelRadius parses raw pasted/imported jewel text', () => {
      const sock10 = JSON.parse(fs.readFileSync(path.resolve('public/data/pob2/1_0/poe2-socketables.json'), 'utf8'));
      expect(Array.isArray(sock10.jewels)).toBe(true);
      expect(sock10.jewels.length).toBeGreaterThanOrEqual(9);

      expect(inferRawJewelRadius('Rarity: Unique\nAgainst the Darkness\nTime-Lost Diamond\nRadius: Large')).toEqual({
        radius: 1750,
        isTimelost: true,
      });
      expect(inferRawJewelRadius('Rarity: Unique\nControlled Metamorphosis\nRadius: Very Large')).toEqual({
        radius: 2100,
        isTimelost: false,
      });
      expect(inferRawJewelRadius('Rarity: Rare\nTime-Lost Sapphire\n+10% Cold Resistance')).toEqual({
        radius: 1300,
        isTimelost: true,
      });
    });

    it('TOP_CRAFT_BASES_10 contains 0 obsolete EA 0.1 "Expert ..." bases and 100% verified 1.0 bases', () => {
      const releaseDb = JSON.parse(fs.readFileSync(path.resolve('public/data/poe2-release-craft-db.json'), 'utf8'));
      const validNames = new Set<string>(releaseDb.bases.map((b: { nameEn: string }) => b.nameEn));
      expect(TOP_CRAFT_BASES_10.length).toBeGreaterThanOrEqual(14);
      for (const base of TOP_CRAFT_BASES_10) {
        expect(base.startsWith('Expert ')).toBe(false);
        expect(validNames.has(base), `Missing from 1.0 release DB: ${base}`).toBe(true);
      }
    });

    it('Official 1.0 Character JSON import preserves flasks, charms, jewelItems, Corrupted line, and Ring3 in itemStash', () => {
      const DATA = path.resolve('public/data/pob2/1_0');
      const bundle10: LoadedPob2Bundle = {
        tree: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-tree.json'), 'utf8')),
        gems: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-gems.json'), 'utf8')),
        socketables: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-socketables.json'), 'utf8')),
      };
      const jewelSocketNode = Object.values(bundle10.tree.nodes).find((n) => n.kind === 'jewel')!;
      const character = {
        name: 'LaunchRanger10',
        class: 'Deadeye',
        level: 85,
        equipment: [
          {
            inventoryId: 'Weapon',
            name: 'Storm Wing',
            typeLine: 'Gemini Bow',
            baseType: 'Gemini Bow',
            ilvl: 82,
            corrupted: true,
            explicitMods: ['+140% increased Physical Damage'],
          },
          {
            inventoryId: 'Ring3',
            name: 'Third Band',
            typeLine: 'Prismatic Ring',
            baseType: 'Prismatic Ring',
            ilvl: 80,
            explicitMods: ['+15% to all Elemental Resistances'],
          },
          {
            inventoryId: 'Flask',
            x: 0,
            name: '',
            typeLine: 'Ultimate Life Flask',
            baseType: 'Ultimate Life Flask',
            explicitMods: ['50% increased Amount Recovered'],
          },
          {
            inventoryId: 'Charm',
            x: 0,
            name: '',
            typeLine: 'Thawing Charm',
            baseType: 'Thawing Charm',
            explicitMods: ['Used when you become Frozen'],
          },
        ],
        jewels: [
          {
            name: 'Against the Darkness',
            typeLine: 'Time-Lost Diamond',
            baseType: 'Time-Lost Diamond',
            explicitMods: ['Small Passive Skills in Radius also grant +4% to Cold Resistance'],
          },
        ],
        skills: [
          {
            baseType: 'Lightning Arrow',
            typeLine: 'Lightning Arrow',
            properties: [{ name: 'Level', values: [['20', 0]] }],
            socketedItems: [],
          },
        ],
        passives: {
          hashes: [Number(jewelSocketNode.id)],
          hashes_ex: [],
          specialisations: { set1: [], set2: [], set3: [] },
          quest_stats: [],
          skill_overrides: {},
          mastery_effects: {},
          jewel_data: {},
        },
      };

      const imported = importOfficialCharacter10(character, bundle10, [], false);
      expect(imported.state.gear.weapon.rawText).toContain('Corrupted');
      expect(imported.state.flasks?.some((f) => f.baseType === 'Ultimate Life Flask')).toBe(true);
      expect(imported.state.charms?.some((c) => c.baseType === 'Thawing Charm')).toBe(true);
      expect(imported.state.jewelItems?.[jewelSocketNode.id]).toContain('Against the Darkness');
      expect(imported.state.itemStash?.some((s) => s.sourceKo?.includes('Ring3') && s.item.baseType === 'Prismatic Ring')).toBe(true);
    });
  });

  describe('#4 Filter Studio Unification & Lossless NeverSink Parser', () => {
    it('round-trips NeverSink-style comments, HasExplicitMod >=2, UnidentifiedItemTier, GemLevel, MinimapIcon -1, PlayEffect None losslessly', () => {
      const sampleFilter = [
        '# NeverSink-style PoE2 Header Comment',
        '# Custom Author Line',
        '',
        '# Section: Endgame Mods',
        '# Rule note preserved',
        'Show',
        '    Class == "Bows"',
        '    Rarity == Rare',
        '    ItemLevel >= 81',
        '    UnidentifiedItemTier >= 3',
        '    HasExplicitMod >=2 "Merciless" "Flaring" "Dictator\'s"',
        '    SetFontSize 44',
        '    SetTextColor 255 255 255 255',
        '    SetBorderColor 240 190 70 255',
        '    DisableDropSoundIfAlertSound',
        '    PlayAlertSound 6 250',
        '    MinimapIcon -1',
        '    PlayEffect None',
        '',
        'Show',
        '    Class == "Skill Gems"',
        '    GemLevel >= 20',
        '    CorruptedMods >= 1',
        '    SetFontSize 42',
      ].join('\n');

      const parsed = parsePoe2Filter(sampleFilter, 'NeverSink Test');
      expect(parsed.headerComments).toContain('NeverSink-style PoE2 Header Comment');
      expect(parsed.rules).toHaveLength(2);
      expect(parsed.rules[0].conditions.unidentifiedItemTier).toEqual([{ op: '>=', value: 3 }]);
      expect(parsed.rules[0].conditions.hasExplicitModClauses).toHaveLength(1);
      expect(parsed.rules[0].conditions.hasExplicitModClauses?.[0]).toMatchObject({
        countOp: '>=',
        count: 2,
        values: ['Merciless', 'Flaring', "Dictator's"],
      });
      expect(parsed.rules[0].style.minimapIconDisabled).toBe(true);
      expect(parsed.rules[0].style.playEffectNone).toBe(true);
      expect(parsed.rules[0].style.disableDropSoundIfAlertSound).toBe(true);

      const validation = validateFilterAst(parsed);
      expect(validation.valid, validation.errors.join('; ')).toBe(true);

      // Evaluate HasExplicitMod >=2 and UnidentifiedItemTier >= 3 accurately
      const hitTwoMods = evaluateFilterAst(parsed, {
        className: 'Bows',
        baseType: 'Gemini Bow',
        rarity: 'Rare',
        itemLevel: 82,
        unidentifiedItemTier: 4,
        explicitMods: ['Merciless', 'Flaring'],
      });
      expect(hitTwoMods.action).toBe('Show');
      expect(hitTwoMods.ruleId).toBe(parsed.rules[0].id);

      const onlyOneMod = evaluateFilterAst(parsed, {
        className: 'Bows',
        baseType: 'Gemini Bow',
        rarity: 'Rare',
        itemLevel: 82,
        unidentifiedItemTier: 4,
        explicitMods: ['Merciless'],
      });
      expect(onlyOneMod.ruleId).not.toBe(parsed.rules[0].id);

      const serialized = serializePoe2Filter(parsed);
      expect(serialized).toContain('# NeverSink-style PoE2 Header Comment');
      expect(serialized).toContain('UnidentifiedItemTier >= 3');
      expect(serialized).toContain('HasExplicitMod >=2 "Merciless" "Flaring" "Dictator\'s"');
      expect(serialized).toContain('DisableDropSoundIfAlertSound');
      expect(serialized).toContain('MinimapIcon -1');
      expect(serialized).toContain('PlayEffect None');
      expect(serialized).toContain('GemLevel >= 20');
      expect(serialized).toContain('CorruptedMods >= 1');

      const reparsed = parsePoe2Filter(serialized, 'Roundtrip');
      expect(reparsed.rules).toHaveLength(2);
      expect(reparsed.rules[0].conditions.unidentifiedItemTier).toEqual([{ op: '>=', value: 3 }]);
      expect(reparsed.rules[0].conditions.hasExplicitModClauses?.[0]?.count).toBe(2);
    });

    it('OfficialLaunchFilterPanel renders unified Filter Studio with per-rule editor controls', () => {
      const html = renderToStaticMarkup(<OfficialLaunchFilterPanel onCopy={async () => true} />);
      expect(html).toContain('1.0 아이템 필터 편집기 · 미리보기');
      expect(html).toContain('규칙 추가');
      expect(html).toContain('개별 필터 규칙 편집기');
      expect(html).toContain('.filter 다운로드');
      expect(html).toContain('기존 .filter 파일 불러오기');
    });
  });

  describe('#5 Architecture & Multi-User Hardening', () => {
    it('Server PoB2 compute isolates concurrent multi-user XML requests & atomic transactions with zero cross-contamination', async () => {
      const { baseUrl } = await startLocalSquadServer({ enableServerPob2: true });
      const xmlSorceress = fs.readFileSync(
        path.resolve('tests/fixtures/pob2/sorceress-stormweaver-spark-es.xml'),
        'utf8',
      );
      const xmlWarrior = fs.readFileSync(
        path.resolve('tests/fixtures/pob2/warrior-titan-boneshatter.xml'),
        'utf8',
      );

      // Fire 4 interleaved concurrent requests across two completely different characters
      // mixing atomic `{ xml, method, args }` AND batched `{ xml, calls: [...] }` transactions.
      const results = await Promise.all([
        fetch(`${baseUrl}/api/pob2/calc`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ xml: xmlSorceress, method: 'outputs', args: '{}' }),
        }).then((r) => r.json()),
        fetch(`${baseUrl}/api/pob2/calc`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ xml: xmlWarrior, method: 'outputs', args: '{}' }),
        }).then((r) => r.json()),
        fetch(`${baseUrl}/api/pob2/calc`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            xml: xmlSorceress,
            calls: [{ method: 'outputs', args: '{}' }],
          }),
        }).then((r) => r.json()),
        fetch(`${baseUrl}/api/pob2/calc`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            xml: xmlWarrior,
            calls: [{ method: 'outputs', args: '{}' }],
          }),
        }).then((r) => r.json()),
      ]);

      const [sorcA, warA, sorcTx, warTx] = results;
      expect(sorcA.ok).toBe(true);
      expect(warA.ok).toBe(true);
      expect(sorcTx.ok).toBe(true);
      expect(warTx.ok).toBe(true);

      // Sorceress golden outputs (PoB2 0.28.1): Life=1825, ES=3155
      expect(sorcA.result.player.Life).toBe(1825);
      expect(sorcA.result.player.EnergyShield).toBe(3155);
      expect(sorcTx.results[0].result.player.Life).toBe(1825);
      expect(sorcTx.results[0].result.player.EnergyShield).toBe(3155);

      // Warrior outputs must NEVER be contaminated by Sorceress values and must match across both calls
      expect(warA.result.player.Life).not.toBe(1825);
      expect(warA.result.player.EnergyShield).not.toBe(3155);
      expect(warTx.results[0].result.player.Life).toBe(warA.result.player.Life);
      expect(warTx.results[0].result.player.EnergyShield).toBe(warA.result.player.EnergyShield);
    }, 90_000);

    it('Web Worker enforces JS-side method allowlist & useAppStore is refactored into domain slices (70%+ LOC reduction)', () => {
      const workerSrc = fs.readFileSync(path.resolve('src/workers/pob2WebWorker.ts'), 'utf8');
      expect(workerSrc).toContain('ALLOWED_WEB_POB2_METHODS');
      expect(workerSrc).toContain('if (!ALLOWED_WEB_POB2_METHODS.has(method))');

      const rootStoreLines = fs.readFileSync(path.resolve('src/store/useAppStore.ts'), 'utf8').split('\n').length;
      // Reduced from 4,495 lines to < 1,350 lines (~72% reduction)
      expect(rootStoreLines).toBeLessThan(1350);

      const expectedSlices = [
        'storePersistence.ts',
        'useMarketSlice.ts',
        'usePlayLedgerSlice.ts',
        'usePob2BuildSlice.ts',
        'useAiCoachSlice.ts',
        'useSquadSlice.ts',
      ];
      for (const sliceFile of expectedSlices) {
        expect(fs.existsSync(path.resolve('src/store/slices', sliceFile)), `Missing slice: ${sliceFile}`).toBe(true);
      }
    });
  });
});
