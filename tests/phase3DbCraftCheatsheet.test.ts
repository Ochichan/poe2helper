import { describe, expect, it } from 'vitest';
import { BOSS_COMBAT_CATALOG, evaluateBossSurvival } from '../src/engine/bossSurvivalCheck';
import { auditSavedBuildsForPatch, diffCatalogSnapshots } from '../src/engine/buildPatchAudit';
import {
  calibrateAffixWeightFromTrials,
  decodeCraftProgramCode,
  encodeCraftProgramCode,
  evaluateCraftVsBuyDecision,
} from '../src/engine/craftWeightCalibration';
import { CHEAT_SHEETS } from '../src/data/cheatsheetData';
import { searchCheatSheets } from '../src/engine/cheatsheetEngine';
import type { CatalogEntry } from '../src/engine/craftCatalog';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState, Pob2CalcReport, SavedBuildEntry } from '../src/types/pob2';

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

describe('Boss Combat DB & PoB2 MaxHit Cross-Diagnostic (WP-17)', () => {
  it('contains >= 13 PoE 2 1.0 Pinnacle/Conqueror/Trial/Campaign bosses with null unverifiedBaseHitDamage honesty', () => {
    expect(BOSS_COMBAT_CATALOG.length).toBeGreaterThanOrEqual(13);
    for (const b of BOSS_COMBAT_CATALOG) {
      expect(b.verifiedBaseHitDamage).toBeNull();
      expect(b.damageTypes.length).toBeGreaterThan(0);
    }
  });

  it('distinguishes glass-cannon vs well-defended builds across Arbiter of Ash, Xesht, Severa, and campaign bosses', () => {
    const glassReport = {
      fireResPct: 55,
      coldResPct: 60,
      lightningResPct: 60,
      chaosResPct: -10,
      physMaxHit: 4000,
      eleMaxHit: 7500,
      chaosMaxHit: 2500,
    } as Pob2CalcReport;

    const glassRes = evaluateBossSurvival({ report: glassReport, tierFilter: 'pinnacle' });
    expect(glassRes.every((r) => r.grade === '위험')).toBe(true);
    expect(glassRes.find((r) => r.boss.id === 'xesht-breach')?.gaps.some((g) => g.metricKo === '카오스 저항')).toBe(true);

    const tankRes = evaluateBossSurvival({
      preciseOutputs: {
        player: {
          FireResist: 82,
          ColdResist: 80,
          LightningResist: 80,
          ChaosResist: 75,
          PhysicalMaximumHitTaken: 22000,
          FireMaximumHitTaken: 45000,
          ColdMaximumHitTaken: 38000,
          LightningMaximumHitTaken: 38000,
          ChaosMaximumHitTaken: 22000,
        },
        minion: null,
        mainSkill: { socketGroup: 1, name: 'Spark', isMinion: false },
        socketGroups: [],
        fullDps: null,
        warnings: [],
        notCounted: [],
      },
      tierFilter: 'pinnacle',
    });
    expect(tankRes.every((r) => r.grade === '안전' && r.readinessPct === 100 && r.dataSource === 'pob2_precise')).toBe(true);
  });
});

describe('Multi-Patch Diff & Vault-Wide Build Audit (WP-18)', () => {
  it('detects removed/renamed bases and 0.5 -> 1.0 tree version drift across saved builds', () => {
    const prev: CatalogEntry[] = [
      { kind: 'base', id: 'b1', nameEn: 'Legacy Wand', nameKo: '구 마법봉', detail: 'Wand', keywords: 'wand' },
      { kind: 'base', id: 'b2', nameEn: 'Gemini Bow', nameKo: '쌍둥이 활', detail: 'Bow', keywords: 'bow' },
    ];
    const cur: CatalogEntry[] = [
      { kind: 'base', id: 'b2', nameEn: 'Gemini Bow', nameKo: '쌍둥이 활', detail: 'Bow v1.0', keywords: 'bow' },
      { kind: 'base', id: 'b3', nameEn: 'Conqueror Staff', nameKo: '정복자 지팡이', detail: 'Staff', keywords: 'staff' },
    ];
    const diff = diffCatalogSnapshots({ fromVersion: '0.5', toVersion: '1.0', previousEntries: prev, currentEntries: cur });
    expect(diff.countsByStatus.removed).toBe(1);
    expect(diff.countsByStatus.changed).toBe(1);
    expect(diff.countsByStatus.added).toBe(1);

    const gear = makeEmptyGear();
    gear.weapon = { ...gear.weapon, baseType: 'Legacy Wand', slotKo: '주 무기' };
    const saved: SavedBuildEntry[] = [
      {
        id: 'sb-1',
        nameKo: '0.5 구 스파크',
        tags: [],
        updatedAt: Date.now(),
        state: {
          buildName: '0.5 구 스파크',
          classId: 'Sorceress',
          ascendancyId: 'Stormweaver',
          level: 90,
          rule10ZeroTreeCrit: true,
          rule10AllowDupSupports: false,
          allocatedNodeIds: [],
          socketedJewels: {},
          gear,
          skills: [],
          activeSkillSetupId: '',
          enemyResPct: 0,
          enemyLevel: 82,
          treeVersion: '0_5',
        } as Pob2BuildState,
      },
    ];

    const audit = auditSavedBuildsForPatch(saved, diff, '1_0');
    expect(audit[0].breakingCount).toBe(1);
    expect(audit[0].issues.some((i) => i.category === 'base_removed')).toBe(true);
    expect(audit[0].issues.some((i) => i.category === 'tree_version')).toBe(true);
    expect(audit[0].issues.some((i) => i.category === 'rule_1_0')).toBe(true);
  });
});

describe('Comprehensive PoE 2 1.0 Cheatsheets (Shortcuts, Craft Matrix, Endgame Waystone/Tablet)', () => {
  it('registers all 3 new 1.0 cheatsheets cleanly and makes them searchable', () => {
    const ids = CHEAT_SHEETS.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(['app-workflow-shortcuts', 'craft-currency-matrix-10', 'endgame-waystone-tablet-10']));

    const shortcutHits = searchCheatSheets(CHEAT_SHEETS, 'Alt + Shift');
    expect(shortcutHits.some((h) => h.sheet.id === 'app-workflow-shortcuts')).toBe(true);

    const craftHits = searchCheatSheets(CHEAT_SHEETS, 'Whittling');
    expect(craftHits.some((h) => h.sheet.id === 'craft-currency-matrix-10')).toBe(true);

    const wsHits = searchCheatSheets(CHEAT_SHEETS, '명예 저항');
    expect(wsHits.some((h) => h.sheet.id === 'endgame-waystone-tablet-10')).toBe(true);
  });
});

describe('Bayesian Weight Calibration, Recipe Code & Craft-vs-Buy (WP-19 & WP-20)', () => {
  it('updates affix weight monotonically via Beta-Binomial posterior and round-trips WLCRAFT1 codes', () => {
    const higher = calibrateAffixWeightFromTrials({
      modId: 'mod_life_t1',
      priorWeight: 1000,
      totalPoolWeight: 20000, // prior p = 5%
      observedHits: 12,
      observedTrials: 100, // observed p = 12%
    });
    expect(higher.calibratedWeight).toBeGreaterThan(1000);
    expect(higher.posteriorProb).toBeGreaterThan(0.05);
    expect(higher.posteriorProb).toBeLessThan(0.12);

    const lower = calibrateAffixWeightFromTrials({
      modId: 'mod_life_t1',
      priorWeight: 1000,
      totalPoolWeight: 20000,
      observedHits: 0,
      observedTrials: 100,
    });
    expect(lower.calibratedWeight).toBeLessThan(1000);

    const code = encodeCraftProgramCode({
      v: 1,
      titleKo: '징조 분기 테스트',
      baseId: 'base-bow',
      ilvl: 82,
      targetModIds: ['m1', 'm2'],
      program: [
        {
          kind: 'repeat_until',
          condition: { type: 'has_all_targets' },
          maxIterations: 20,
          body: [{ kind: 'step', step: { action: 'chaos' } }],
        },
      ],
    });
    expect(code.startsWith('WLCRAFT1:')).toBe(true);
    const decoded = decodeCraftProgramCode(code);
    expect(decoded?.titleKo).toBe('징조 분기 테스트');
    expect(decoded?.program.length).toBe(1);
    expect(decodeCraftProgramCode('INVALID:123')).toBeNull();
  });

  it('evaluates Craft Expected/P50/P90 vs Trade Buy decisions accurately', () => {
    const clearCraft = evaluateCraftVsBuyDecision({
      craftExpectedEx: 60,
      craftP50Ex: 52,
      craftP90Ex: 110,
      buyMarketEx: 100,
      pobDpsGainPct: 12,
    });
    expect(clearCraft.verdict).toBe('craft_clear');
    expect(clearCraft.dpsGainPerExCraft).toBeGreaterThan(clearCraft.dpsGainPerExBuy!);

    const riskyCraft = evaluateCraftVsBuyDecision({
      craftExpectedEx: 85,
      craftP50Ex: 70,
      craftP90Ex: 240,
      buyMarketEx: 100,
    });
    expect(riskyCraft.verdict).toBe('craft_risky');

    const buyClear = evaluateCraftVsBuyDecision({
      craftExpectedEx: 145,
      craftP50Ex: 130,
      craftP90Ex: 300,
      buyMarketEx: 100,
    });
    expect(buyClear.verdict).toBe('buy_clear');
  });
});
