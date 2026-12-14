import { describe, expect, it } from 'vitest';
import { appendCampaignSessionEvent, parseClientLogLine, replayCampaignSessions } from '../src/engine/clientLogParser';
import {
  calculateMapRunProfit,
  exportMapRunsCsv,
  parseLootBulkText,
  snapshotMarketPrice,
} from '../src/engine/mapRunLedger';
import { buildPoe2Regex } from '../src/engine/regexEngine';
import {
  createOfficialFilterPreset,
  evaluateOfficialFilter,
  parseGeneratedOfficialFilter,
  serializeOfficialFilter,
  validateOfficialFilter,
} from '../src/engine/officialLaunchFilter';
import type { MapRunRecord, MarketRatesPayload } from '../src/types/poe2';

describe('roadmap 19: durable Client.txt sessions', () => {
  it('deduplicates replaced log lines, sorts reverse timestamps and preserves re-entry splits', () => {
    const lines = [
      '2026/12/14 10:05:00 [INFO Client 1] : You have entered Clearfell Encampment.',
      '2026/12/14 10:00:00 [INFO Client 1] : You have entered Clearfell.',
      '2026/12/14 10:00:00 [INFO Client 1] : You have entered Clearfell.',
      '2026/12/14 10:08:00 [INFO Client 1] : You have entered Clearfell.',
      '2026/12/14 10:12:00 [INFO Client 1] : You have entered Hunting Grounds.',
    ];
    const events = lines.map((line, index) => parseClientLogLine(line, `e-${index}`)).filter(Boolean);
    const sessions = replayCampaignSessions(events, { character: 'Ranger', league: 'Standard' });

    expect(sessions).toHaveLength(1);
    expect(sessions[0].splits.map(split => [split.zone, split.elapsedSec])).toEqual([
      ['Clearfell', 300],
      ['Clearfell Encampment', 180],
      ['Clearfell', 240],
      ['Hunting Grounds', 0],
    ]);
    expect(sessions[0].splits.every(split => split.elapsedSec >= 0)).toBe(true);
  });

  it('keeps the first split after 31 later entries and separates character/league identities', () => {
    const lines = Array.from({ length: 32 }, (_, index) =>
      `2026/12/14 10:${String(index).padStart(2, '0')}:00 [INFO Client 1] : You have entered ${index % 2 ? 'Clearfell' : 'Hunting Grounds'}.`);
    const events = lines.map((line, index) => parseClientLogLine(line, `long-${index}`)!);
    const [session] = replayCampaignSessions(events, { character: 'A', league: 'Standard', sessionGapSec: 3600 });
    expect(session.splits).toHaveLength(32);
    expect(session.splits[0].zone).toBe('Hunting Grounds');

    const duplicate = appendCampaignSessionEvent([session], events[0], { character: 'A', league: 'Standard', sessionGapSec: 3600 });
    expect(duplicate[0].splits).toHaveLength(32);
    const next = parseClientLogLine('2026/12/14 11:00:00 [INFO Client 1] : You have entered Clearfell.', 'other')!;
    const separated = appendCampaignSessionEvent(duplicate, next, { character: 'B', league: 'Hardcore', sessionGapSec: 3600 });
    expect(separated).toHaveLength(2);
  });
});

describe('roadmap 20-21: per-run investment and manual loot', () => {
  const run: MapRunRecord = {
    id: 'r1', zone: 'Test Map', tier: 15, startedAt: '2026-12-14T10:00:00Z',
    durationSec: 480, hideoutBeforeSec: 120, deaths: 0, completed: true,
    costs: [{ id: 'c1', name: '경로석', kind: 'waystone', quantity: 1, unitPriceEx: 12, priceSource: 'manual' }],
    loot: [
      { id: 'l1', name: '판매 완료', quantity: 1, snapshotUnitPriceEx: 20, currentUnitPriceEx: 22, soldTotalEx: 20 },
      { id: 'l2', name: '미판매', quantity: 2, snapshotUnitPriceEx: 4, currentUnitPriceEx: 5, soldTotalEx: null },
      { id: 'l3', name: '가격 미상', quantity: 1, snapshotUnitPriceEx: null, currentUnitPriceEx: null, soldTotalEx: null },
    ],
  };

  it('does not double-count sold loot and includes preparation time in hourly profit', () => {
    expect(calculateMapRunProfit(run)).toMatchObject({
      costEx: 12,
      estimatedGrossEx: 28,
      estimatedNetEx: 16,
      realizedGrossEx: 20,
      realizedNetEx: 8,
      estimatedPerHourEx: 96,
      unpricedCount: 1,
    });
  });

  it('snapshots a current league quote and exports stable CSV columns', () => {
    const rates: MarketRatesPayload = {
      league: 'Standard', source: 'test', updatedAt: '2026-12-14T09:00:00Z', items: [
        { id: 'tablet', nameKo: '선구자 석판', priceEx: 7.5, trend: [], category: 'tablets' },
      ],
    };
    expect(snapshotMarketPrice(rates, 'tablet')).toEqual({ unitPriceEx: 7.5, updatedAt: rates.updatedAt });
    const csv = exportMapRunsCsv([run]);
    expect(csv).toContain('평가 순이익 (Ex),실현 순이익 (Ex)');
    expect(csv).toContain('Test Map');
  });

  it('parses bulk CSV/TSV loot while retaining valid rows and explaining invalid rows', () => {
    const parsed = parseLootBulkText([
      '신성한 오브, 1, 112',
      '판매 아이템\t2\t4\t10',
      '잘못된 행, -1, nope',
    ].join('\n'));
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]).toMatchObject({ name: '신성한 오브', quantity: 1, snapshotUnitPriceEx: 112, soldTotalEx: null });
    expect(parsed.items[1]).toMatchObject({ name: '판매 아이템', quantity: 2, snapshotUnitPriceEx: 4, soldTotalEx: 10 });
    expect(parsed.errors).toEqual([expect.stringContaining('3행')]);
  });

  it('matches a 20-case hand oracle including free, missing, sold and zero-time runs', () => {
    const cases = [
      [12, 20, 2, 4, 16], [0, null, 1, 0, 0], [5, 10, 0, 0, 5], [10, null, 2, 3, -4],
      [2, null, 1, null, -2], [4, 4, 0, 0, 0], [1, null, 3, 2, 5], [8, 20, 0, 0, 12],
      [6, null, 2, 10, 14], [15, 10, 1, 5, 0], [3, 2, 2, 2, 3], [7, null, 4, 1, -3],
      [9, 9, 2, 100, 200], [1, 0, 1, 1, 0], [20, 50, 5, 2, 40], [0, null, 3, 3, 9],
      [30, 20, 2, 4, -2], [2, 1, 1, 1, 0], [5, null, 0, 0, -5], [100, 200, 1, 50, 150],
    ] as const;
    cases.forEach(([cost, sold, quantity, unitPrice, expectedNet], index) => {
      const candidate: MapRunRecord = {
        id: `oracle-${index}`, zone: `Zone ${index}`, tier: 1, startedAt: '2026-12-14T00:00:00Z',
        durationSec: index === 1 ? 0 : 600, hideoutBeforeSec: 0, deaths: 0, completed: index % 3 !== 0,
        costs: [{ id: 'cost', name: 'investment', kind: 'other', quantity: 1, unitPriceEx: cost, priceSource: 'manual' }],
        loot: [
          ...(sold === null ? [] : [{ id: 'sold', name: 'sold', quantity: 1, snapshotUnitPriceEx: 999, currentUnitPriceEx: 999, soldTotalEx: sold }]),
          ...(quantity === 0 ? [] : [{ id: 'loot', name: 'loot', quantity, snapshotUnitPriceEx: unitPrice, currentUnitPriceEx: unitPrice, soldTotalEx: null }]),
        ],
      };
      const result = calculateMapRunProfit(candidate);
      expect(result.estimatedNetEx, `case ${index + 1}`).toBe(expectedNet);
      if (index === 1) expect(result.estimatedPerHourEx).toBeNull();
      if (unitPrice === null) expect(result.unpricedCount).toBe(1);
    });
  });
});

describe('roadmap 22: relic regex', () => {
  it('keeps semantic IDs across Korean/English output and proposes lossless chunks over 250 chars', () => {
    const base = {
      mode: 'relic' as const,
      selectedIds: ['rl-spirit', 'rl-level', 'rl-chaos', 'rl-life'],
      minPackSize: 0, minRarity: 0, minWaystoneDrop: 0,
      customInclude: Array.from({ length: 45 }, (_, index) => `추가조건${index}`).join(','), customExclude: '',
    };
    const ko = buildPoe2Regex({ ...base, clientLang: 'ko' as const });
    const en = buildPoe2Regex({ ...base, clientLang: 'en' as const });
    expect(ko.regex).toContain('정신력');
    expect(en.regex).toContain('spirit');
    expect(ko.overLimit).toBe(true);
    expect(ko.splitProposal.length).toBeGreaterThan(1);
    expect(ko.splitProposal.every(chunk => chunk.length <= 250)).toBe(true);
    expect(ko.omittedTokens).toEqual([]);
  });

  it('reports the exact 249/250/251 character boundary without mutating direct input', () => {
    const build = (length: number) => buildPoe2Regex({
      mode: 'relic', clientLang: 'en', selectedIds: [], minPackSize: 0, minRarity: 0, minWaystoneDrop: 0,
      customInclude: 'x'.repeat(length - 2), customExclude: '',
    });
    expect(build(249)).toMatchObject({ charCount: 249, overLimit: false });
    expect(build(250)).toMatchObject({ charCount: 250, overLimit: false });
    expect(build(251)).toMatchObject({ charCount: 251, overLimit: true });
    expect(build(251).regex).toContain('x'.repeat(249));
  });
});

describe('roadmap 23-25: editable official filter', () => {
  it('traces preset decisions, protects unknown/core bases, and round-trips generated filters', () => {
    const preset = createOfficialFilterPreset('regular', ['Solar Amulet']);
    const core = evaluateOfficialFilter(preset, { className: 'Amulets', baseType: 'Solar Amulet', rarity: 'Rare', itemLevel: 80 });
    const unknown = evaluateOfficialFilter(preset, { className: 'Unknown', baseType: 'Future Base', rarity: 'Normal', itemLevel: 1, identified: false });
    expect(core).toMatchObject({ action: 'Show', protected: true });
    expect(unknown).toMatchObject({ action: 'Show', protected: true });

    const validation = validateOfficialFilter(preset);
    expect(validation.valid).toBe(true);
    const text = serializeOfficialFilter(preset);
    const parsed = parseGeneratedOfficialFilter(text);
    expect(parsed.rules).toEqual(preset.rules);
    expect(evaluateOfficialFilter(parsed, { className: 'Amulets', baseType: 'Solar Amulet', rarity: 'Rare', itemLevel: 80 })).toEqual(core);
  });

  it('blocks export on Show/Hide conflicts or unsupported directives without discarding raw text', () => {
    const preset = createOfficialFilterPreset('strict', ['Solar Amulet']);
    preset.rules.push({
      id: 'bad', enabled: true, action: 'Hide', labelKo: '충돌', priority: 0,
      conditions: { baseTypes: ['Solar Amulet'] }, style: {}, rawDirectives: ['PlayEffect Nope'],
    });
    const result = validateOfficialFilter(preset);
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/보호|지원하지 않는/);
    expect(preset.rules.at(-1)?.rawDirectives).toEqual(['PlayEffect Nope']);
    expect(() => serializeOfficialFilter(preset)).toThrow(/내보낼 수 없습니다/);
  });

  it('makes the three presets visibly different and traces 100 synthetic item decisions', () => {
    const item = { className: 'Boots', baseType: 'Rawhide Boots', rarity: 'Magic' as const, itemLevel: 80, identified: true };
    expect(evaluateOfficialFilter(createOfficialFilterPreset('starter'), item).action).toBe('Show');
    expect(evaluateOfficialFilter(createOfficialFilterPreset('regular'), item).action).toBe('Show');
    expect(evaluateOfficialFilter(createOfficialFilterPreset('strict'), item).action).toBe('Hide');
    const strict = createOfficialFilterPreset('strict', ['Core Base']);
    const decisions = Array.from({ length: 100 }, (_, index) => evaluateOfficialFilter(strict, {
      className: index % 10 === 0 ? 'Unknown' : 'Boots',
      baseType: index % 9 === 0 ? 'Core Base' : `Base ${index}`,
      rarity: index % 4 === 0 ? 'Rare' : 'Normal', itemLevel: index, identified: index % 7 !== 0,
    }));
    expect(decisions).toHaveLength(100);
    expect(decisions.every(decision => decision.ruleLabelKo.length > 0)).toBe(true);
    expect(decisions.filter(decision => decision.protected).length).toBeGreaterThan(10);
  });
});
