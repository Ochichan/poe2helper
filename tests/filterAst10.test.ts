import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  evaluateFilterAst,
  validateFilterAst,
  type FilterDocumentAst,
  type FilterStrictnessId,
} from '../src/engine/filterAst';
import { diffFilterDocuments, parsePoe2Filter, serializePoe2Filter } from '../src/engine/filterParser';
import { createPoe2FilterPreset, createFilterTestCorpus200 } from '../src/engine/filterPresets10';
import { applyMarketTiering } from '../src/engine/filterMarketTiering';
import { injectBuildAwareFilterRules } from '../src/engine/filterBuildRules';
import { OfficialLaunchFilterPanel } from '../src/components/OfficialLaunchFilterPanel';
import { FilterDropPreview } from '../src/components/FilterDropPreview';
import type { MarketRatesPayload } from '../src/types/poe2';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState } from '../src/types/pob2';

function makeEmptyGearMap(): Record<GearSlotId, EquippedGearSlot> {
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

describe('PoE 2 1.0 Filter AST, Evaluator & Lossless Parser (WP-05)', () => {
  it('validates and evaluates Continue fall-through style merging accurately', () => {
    const doc: FilterDocumentAst = {
      version: 2,
      strictness: 'regular',
      presetVersion: '2.0.0',
      updatedAt: '2026-12-14T00:00:00Z',
      coreBaseTypes: ['Gemini Bow'],
      rules: [
        {
          id: 'fractured-overlay',
          labelKo: '분열 빔 오버레이',
          enabled: true,
          action: 'Show',
          priority: 10,
          continue: true,
          conditions: { fracturedItem: true },
          style: {
            borderColor: [0, 255, 255, 255],
            playEffect: { color: 'Cyan' },
            minimapIcon: { size: 0, color: 'Cyan', shape: 'Star' },
          },
        },
        {
          id: 'rare-bow',
          labelKo: '희귀 활',
          enabled: true,
          action: 'Show',
          priority: 20,
          conditions: { classes: { exact: true, values: ['Bows'] }, rarity: { op: '>=', values: ['Rare'] } },
          style: {
            textColor: [255, 220, 120, 255],
            backgroundColor: [30, 20, 10, 240],
            fontSize: 42,
          },
        },
      ],
    };

    const res = evaluateFilterAst(doc, {
      className: 'Bows',
      baseType: 'Gemini Bow',
      rarity: 'Rare',
      itemLevel: 82,
      fracturedItem: true,
    });
    expect(res.action).toBe('Show');
    expect(res.matchedRuleIds).toEqual(['fractured-overlay', 'rare-bow']);
    expect(res.style.playEffect).toEqual({ color: 'Cyan' });
    expect(res.style.borderColor).toEqual([0, 255, 255, 255]);
    expect(res.style.textColor).toEqual([255, 220, 120, 255]);
    expect(res.style.fontSize).toBe(42);
  });

  it('catches invalid RGBA, fontSize, sound volume, and unprotected Hide on coreBaseTypes', () => {
    const broken: FilterDocumentAst = {
      version: 2,
      strictness: 'strict',
      presetVersion: '2.0.0',
      updatedAt: '2026-12-14T00:00:00Z',
      coreBaseTypes: ['Gemini Bow'],
      rules: [
        {
          id: 'bad-hide',
          labelKo: '위험 숨김',
          enabled: true,
          action: 'Hide',
          priority: 10,
          conditions: { baseTypes: { exact: true, values: ['Gemini Bow'] } },
          style: {
            textColor: [300, 0, 0, 255],
            fontSize: 99,
            alertSound: { id: 25, volume: 400 },
          },
        },
      ],
    };
    const report = validateFilterAst(broken);
    expect(report.valid).toBe(false);
    expect(report.errors.length).toBeGreaterThanOrEqual(4);
  });

  it('round-trips a 500+ line NeverSink-style PoE 2 .filter with 100% evaluation parity on 200 items', () => {
    const strictDoc = createPoe2FilterPreset('semi-strict', ['Gemini Bow', 'Expert Dualstring Bow']);
    const expanded: FilterDocumentAst = {
      ...strictDoc,
      rules: [
        ...strictDoc.rules.slice(0, -1),
        ...Array.from({ length: 30 }, (_, idx) => ({
          id: `custom-block-${idx + 1}`,
          section: '커스텀 확장',
          labelKo: `확장 제작 베이스 ${idx + 1}`,
          enabled: true,
          action: 'Show' as const,
          priority: 420 + idx,
          conditions: {
            baseTypes: { exact: true, values: [`Synthetic Base ${idx + 1}`] },
            itemLevel: [{ op: '>=' as const, value: 80 }],
            quality: [{ op: '>=' as const, value: 0 }],
          },
          style: {
            textColor: [240, 240, 255, 255] as [number, number, number, number],
            borderColor: [90, 200, 230, 255] as [number, number, number, number],
            backgroundColor: [18, 36, 44, 235] as [number, number, number, number],
            fontSize: 38,
            minimapIcon: { size: 1 as const, color: 'Cyan' as const, shape: 'Circle' as const },
            playEffect: { color: 'Cyan' as const, temp: true },
          },
        })),
        strictDoc.rules[strictDoc.rules.length - 1],
      ],
    };

    const serialized = serializePoe2Filter(expanded);
    const lineCount = serialized.split('\n').length;
    expect(lineCount).toBeGreaterThanOrEqual(500);
    expect(serialized.startsWith('# Wraeclast Ledger ')).toBe(true);

    const reparsed = parsePoe2Filter(serialized, 'roundtrip');
    const validation = validateFilterAst(reparsed);
    expect(validation.valid, validation.errors.join('; ')).toBe(true);

    const corpus = createFilterTestCorpus200();
    expect(corpus.length).toBe(200);
    const diffs = diffFilterDocuments(expanded, reparsed, corpus);
    const actionOrStyleDiffs = diffs.filter((d) => d.beforeAction !== d.afterAction || d.styleChanged);
    expect(actionOrStyleDiffs).toEqual([]);
  });
});

describe('5-Strictness Presets × 200-Item Corpus Matrix (WP-06)', () => {
  it('all 5 strictness tiers validate cleanly, serialize with WL header, and tighten monotonically', () => {
    const tiers: FilterStrictnessId[] = ['soft', 'regular', 'semi-strict', 'strict', 'uber-strict'];
    const corpus = createFilterTestCorpus200();
    const shownCounts: number[] = [];

    for (const tier of tiers) {
      const doc = createPoe2FilterPreset(tier, ['Gemini Bow']);
      const report = validateFilterAst(doc);
      expect(report.valid, `${tier} invalid: ${report.errors.join('; ')}`).toBe(true);

      const text = serializePoe2Filter(doc);
      expect(text.startsWith('# Wraeclast Ledger ')).toBe(true);
      expect(text).toContain('PlayEffect');
      expect(text).toContain('MinimapIcon');

      const shown = corpus.filter((item) => evaluateFilterAst(doc, item).action === 'Show').length;
      shownCounts.push(shown);

      const divRes = evaluateFilterAst(doc, {
        className: 'Stackable Currency',
        baseType: 'Divine Orb',
        rarity: 'Normal',
        itemLevel: 1,
        stackSize: 1,
      });
      expect(divRes.action).toBe('Show');
      expect(divRes.style.playEffect?.color).toBe('Red');
      expect(divRes.style.minimapIcon?.shape).toBe('Star');
      expect(divRes.style.alertSound?.volume).toBeGreaterThanOrEqual(250);
    }

    for (let i = 1; i < shownCounts.length; i += 1) {
      expect(shownCounts[i], `${tiers[i]} (${shownCounts[i]}) should be <= ${tiers[i - 1]} (${shownCounts[i - 1]})`).toBeLessThanOrEqual(shownCounts[i - 1]);
    }
    expect(shownCounts[0]).toBeGreaterThan(shownCounts[shownCounts.length - 1]);
  });
});

describe('Live Market Auto-Tiering & Build-Aware Injection (WP-07 & WP-08)', () => {
  it('promotes rising currency & high-value unique bases while safely skipping unpriced items', () => {
    const baseDoc = createPoe2FilterPreset('strict', ['Gemini Bow']);
    const rates: MarketRatesPayload = {
      league: 'Conquerors',
      source: 'poe2scout',
      updatedAt: '2026-12-14T00:00:00Z',
      items: [
        { id: 'div', nameEn: 'Divine Orb', nameKo: '신성한 오브', priceEx: 100, trend: [], category: 'currency' },
        { id: 'vaal', nameEn: 'Vaal Orb', nameKo: '바알 오브', priceEx: 28, trend: [], category: 'currency' },
        { id: 'regal', nameEn: 'Regal Orb', nameKo: '제왕의 오브', priceEx: 0.5, trend: [], category: 'currency' },
        { id: 'artificer', nameEn: "Artificer's Orb", nameKo: '장인의 오브', priceEx: 0.2, trend: [], category: 'currency' },
        { id: 'broken', nameEn: 'Mystery Orb', nameKo: '미확인 오브', priceEx: 0, trend: [], category: 'currency' },
      ],
    };

    const result = applyMarketTiering(baseDoc, rates, {
      league: 'Conquerors',
      source: 'poe2scout',
      updatedAt: '2026-12-14T00:00:00Z',
      isLive: true,
      divineExRate: 100,
      priceExByName: {
        "alpha's howl": 250,
        'unpriced unique': 0,
      },
      popularUniqueNames: ["alpha's howl"],
    });

    expect(result.skippedUnpricedCount).toBe(2);
    expect(result.changes.some((c) => c.nameEn === 'Vaal Orb' && c.beforeTier === 'B' && c.afterTier === 'A')).toBe(true);
    // Core floor currency Regal Orb stays protected from C-tier Hide, while non-core Artificer's Orb at 0.2 Ex demotes B -> C
    expect(result.changes.some((c) => c.nameEn === 'Regal Orb' && c.afterTier === 'C')).toBe(false);
    expect(result.changes.some((c) => c.nameEn === "Artificer's Orb" && c.beforeTier === 'B' && c.afterTier === 'C')).toBe(true);
    expect(result.changes.some((c) => c.kind === 'unique' && c.nameEn.includes('Armoured Cap') && c.afterTier === 'S')).toBe(true);
    expect(validateFilterAst(result.document).valid).toBe(true);

    const vaalEval = evaluateFilterAst(result.document, {
      className: 'Stackable Currency',
      baseType: 'Vaal Orb',
      rarity: 'Normal',
      itemLevel: 1,
    });
    expect(vaalEval.ruleId).toBe('currency-tier-a');
  });

  it('injects build core bases, weapon upgrade class, and craft target highlight into AST', () => {
    const baseDoc = createPoe2FilterPreset('uber-strict', []);
    const gear = makeEmptyGearMap();
    gear.weapon = {
      slotId: 'weapon',
      slotKo: '주 무기',
      runeSlotKeys: [],
      nameKo: '쌍둥이 활',
      baseType: 'Gemini Bow',
      itemLevel: 82,
      maxSockets: 2,
      socketedIds: [],
      modLines: [],
    };
    gear.body_armour = {
      slotId: 'body_armour',
      slotKo: '갑옷',
      runeSlotKeys: [],
      nameKo: '매사냥꾼 재킷',
      baseType: 'Falconer Jacket',
      itemLevel: 82,
      maxSockets: 2,
      socketedIds: [],
      modLines: [],
    };

    const build: Pob2BuildState = {
      buildName: '1.0 활 레인저',
      classId: 'Ranger',
      ascendancyId: 'Deadeye',
      level: 88,
      rule10ZeroTreeCrit: false,
      rule10AllowDupSupports: false,
      allocatedNodeIds: [],
      socketedJewels: {},
      gear,
      skills: [],
      activeSkillSetupId: '',
      enemyResPct: 0,
      enemyLevel: 82,
    };

    const updated = injectBuildAwareFilterRules(baseDoc, {
      state: build,
      craftTargetBase: 'Dualstring Bow',
      craftMinIlvl: 82,
    });

    expect(validateFilterAst(updated).valid).toBe(true);
    expect(updated.coreBaseTypes).toEqual(expect.arrayContaining(['Gemini Bow', 'Falconer Jacket']));

    const craftDrop = evaluateFilterAst(updated, {
      className: 'Bows',
      baseType: 'Dualstring Bow',
      rarity: 'Normal',
      itemLevel: 82,
    });
    expect(craftDrop.action).toBe('Show');
    expect(craftDrop.ruleId).toBe('build-craft-target');
    expect(craftDrop.style.playEffect?.color).toBe('Cyan');
  });

  it('renders FilterDropPreview and OfficialLaunchFilterPanel cleanly via SSR', () => {
    const doc = createPoe2FilterPreset('regular', ['Gemini Bow']);
    const corpus = createFilterTestCorpus200();
    const previewHtml = renderToStaticMarkup(React.createElement(FilterDropPreview, { document: doc, items: corpus.slice(0, 12) }));
    expect(previewHtml).toContain('Divine Orb');

    const panelHtml = renderToStaticMarkup(React.createElement(OfficialLaunchFilterPanel, { onCopy: async () => true }));
    expect(panelHtml).toContain('.filter 다운로드');
    expect(panelHtml).toContain('기존 .filter 파일 불러오기');
  });
});
