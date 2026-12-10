import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runAiTurn } from '../src/ai/orchestrator';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import { CAMPAIGN_ZONE_GUIDES, findCampaignZone } from '../src/data/campaignZoneGuide';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import { parseOfficialBuildJson, serializeOfficialBuildJson } from '../src/engine/buildCalcEngine';
import { runBuildOptimization } from '../src/engine/buildOptimizer';
import {
  applyCraftStep,
  createCraftItem,
  eligibleCraftMods,
  isCraftBase,
  specialCraftBase,
  type CraftItem,
  type CraftStep,
} from '../src/engine/craftSimEngine';
import { parseClientLogLine } from '../src/engine/clientLogParser';
import { parseBuildGuide } from '../src/engine/guideImportEngine';
import { buildInitialAllocatedNodesForClass, calculatePob2Build } from '../src/engine/pob2Engine';
import { buildPoe2Regex, POE2_REGEX_MAX_CHARS } from '../src/engine/regexEngine';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import { parsePoeNinjaEconomyDetails } from '../src/services/marketRates';
import type { AppStore } from '../src/store/useAppStore';
import type { CraftDb } from '../src/types/craftDb';
import { DEFAULT_AI_SETTINGS } from '../src/types/ai';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const readJson = <T,>(name: string): T => JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')) as T;
const bundle: LoadedPob2Bundle = {
  tree: readJson('poe2-tree.json'),
  gems: readJson('poe2-gems.json'),
  socketables: readJson('poe2-socketables.json'),
};
const craftDb = readJson<CraftDb>('poe2-craft-db.json');

function apply(item: CraftItem, step: CraftStep, seed: number): CraftItem {
  const result = applyCraftStep(craftDb, item, step, seed);
  if (!result.ok) throw new Error(result.error);
  return result.item;
}

function makeOfflineStore(): AppStore {
  const initial = createInitialPob2State();
  const allocated = buildInitialAllocatedNodesForClass(bundle.tree, initial.classId, initial.ascendancyId);
  const pob2State = { ...initial, allocatedNodeIds: allocated.allocatedNodeIds };
  return {
    activeView: 'ai',
    buildSubTab: 'tree',
    selectedLeague: 'Conquerors of Wraeclast',
    pob2Bundle: bundle,
    pob2State,
    pob2Report: calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob2State),
    deathLogs: [],
    deathAnalysis: { total: 0, unclassified: 0, deathsPerHour: 0, byDamage: [], byContent: [], byMod: [], gaps: [] },
    parsedItem: null,
    marketRates: {
      league: 'Conquerors of Wraeclast', source: 'offline-test', updatedAt: '', isLive: false, items: [],
    },
  } as unknown as AppStore;
}

describe('bounded non-PoB domain stress invariants', () => {
  it('executes 9,600 craft steps across 60 bases with paired deterministic replays', () => {
    const bases = craftDb.bases.filter((base) => {
      if (!isCraftBase(base) || specialCraftBase(base)) return false;
      const eligible = eligibleCraftMods(craftDb, base.id, 82);
      return new Set(eligible.filter((mod) => mod.type === 'Prefix').map((mod) => mod.group)).size >= 3
        && new Set(eligible.filter((mod) => mod.type === 'Suffix').map((mod) => mod.group)).size >= 3;
    }).slice(0, 60);
    expect(bases).toHaveLength(60);
    const definitions = new Map(craftDb.mods.map((mod) => [mod.id, mod]));

    for (const [baseIndex, base] of bases.entries()) {
      const original = createCraftItem(base.id, 82);
      const originalSnapshot = structuredClone(original);
      for (let replay = 0; replay < 20; replay++) {
        const seed = baseIndex * 1000 + replay * 10;
        let item = apply(original, { action: 'transmute' }, seed);
        item = apply(item, { action: 'augment' }, seed + 1);
        item = apply(item, { action: 'regal' }, seed + 2);
        item = apply(item, { action: 'exalt' }, seed + 3);
        const groups = item.mods.map((mod) => definitions.get(mod.modId)!.group);
        const prefixes = item.mods.filter((mod) => definitions.get(mod.modId)!.type === 'Prefix');
        const suffixes = item.mods.filter((mod) => definitions.get(mod.modId)!.type === 'Suffix');
        expect(new Set(groups).size).toBe(groups.length);
        expect(prefixes.length).toBeLessThanOrEqual(3);
        expect(suffixes.length).toBeLessThanOrEqual(3);

        let replayed = apply(original, { action: 'transmute' }, seed);
        replayed = apply(replayed, { action: 'augment' }, seed + 1);
        replayed = apply(replayed, { action: 'regal' }, seed + 2);
        replayed = apply(replayed, { action: 'exalt' }, seed + 3);
        expect(replayed).toEqual(item);
      }
      expect(original).toEqual(originalSnapshot);
    }
  });

  it('normalizes 12,000 live market rows and ignores 2,000 malformed rows without external requests', () => {
    const validCount = 12_000;
    const items = Array.from({ length: validCount }, (_, index) => ({ id: `currency-${index}`, name: `Currency ${index}` }));
    const lines = items.map((item, index) => ({
      id: item.id,
      primaryValue: (index + 1) / 100,
      volumePrimaryValue: index % 75 + 1,
      sparkline: { data: [-2, -1, 0, 1], totalChange: 3 },
    }));
    lines.push(...Array.from({ length: 2_000 }, (_, index) => ({
      id: `broken-${index}`, primaryValue: index % 2 === 0 ? 0 : Number.NaN, volumePrimaryValue: 0,
      sparkline: { data: [], totalChange: 0 },
    })));
    const input = { core: { primary: 'divine', rates: { exalted: 100 } }, items, lines };
    const snapshot = structuredClone(input);
    const parsed = parsePoeNinjaEconomyDetails(input);

    expect(parsed.size).toBe(validCount * 2 + 1);
    expect(parsed.get('currency 0')?.priceEx).toBe(1);
    expect(parsed.get(`currency ${validCount - 1}`)?.priceEx).toBe(validCount);
    expect(parsed.get('divine orb')?.priceEx).toBe(100);
    expect([...parsed.values()].every((detail) => Number.isFinite(detail.priceEx) && detail.priceEx > 0)).toBe(true);
    expect(input).toEqual(snapshot);
  });

  it('parses 25,000 mixed Client.txt lines and resolves 20,000 campaign aliases deterministically', () => {
    const lines = Array.from({ length: 25_000 }, (_, index) => {
      const second = String(index % 60).padStart(2, '0');
      if (index % 5 === 0) return `2026/12/11 08:00:${second} [INFO Client 1] : You have entered Clearfell.`;
      if (index % 5 === 1) return `2026/12/11 08:00:${second} [INFO Client 1] : 해안 은신처에 입장했습니다.`;
      if (index % 5 === 2) return `2026/12/11 08:00:${second} [INFO Client 1] : Ranger${index} has been slain.`;
      if (index % 5 === 3) return `2026/12/11 08:00:${second} [INFO Client 1] : Ranger${index} (Deadeye) is now level 90`;
      return `2026/12/11 08:00:${second} [INFO Client 1] : ordinary chat ${index}`;
    });
    const events = lines.map((line, index) => parseClientLogLine(line, `stress-${index}`));
    expect(events.filter(Boolean)).toHaveLength(20_000);
    expect(events.filter((event) => event?.type === 'zone_enter')).toHaveLength(10_000);
    expect(events.filter((event) => event?.type === 'death')).toHaveLength(5_000);
    expect(events.filter((event) => event?.type === 'level_up')).toHaveLength(5_000);
    expect(new Set(events.filter(Boolean).map((event) => event!.id)).size).toBe(20_000);

    for (let index = 0; index < 20_000; index++) {
      const source = CAMPAIGN_ZONE_GUIDES[index % CAMPAIGN_ZONE_GUIDES.length];
      const alias = index % 2 === 0 ? source.zoneEn : source.zoneKo;
      expect(findCampaignZone(alias)?.id).toBe(source.id);
    }
  });

  it('matches the exact 1..999 threshold truth table on full labels without leaking to unrelated lines', () => {
    for (let threshold = 1; threshold <= 999; threshold++) {
      const result = buildPoe2Regex({
        mode: 'waystone', clientLang: 'en', selectedIds: [], minPackSize: 0,
        minRarity: threshold, minWaystoneDrop: 0, customInclude: '', customExclude: '',
      });
      if (result.regex.length > POE2_REGEX_MAX_CHARS) {
        throw new Error(`threshold ${threshold} emitted ${result.regex.length} characters`);
      }
      if (!result.regex.startsWith('"') || !result.regex.endsWith('"')) {
        throw new Error(`threshold ${threshold} did not emit one quoted filter block: ${result.regex}`);
      }
      const fullExpression = new RegExp(result.regex.slice(1, -1), 'i');
      for (const unrelated of ['Monster Level: 1000%', 'Item Level: 999', 'Pack Size: 999%']) {
        if (fullExpression.test(unrelated)) {
          throw new Error(`threshold ${threshold} leaked into unrelated line: ${unrelated}`);
        }
      }
      for (let value = 1; value <= 1001; value++) {
        const matched = fullExpression.test(`Item Rarity: ${value}%`);
        if (matched !== (value >= threshold)) {
          throw new Error(`Item Rarity: ${value}% against minimum ${threshold} returned ${matched}`);
        }
      }
    }
  });

  it('parses a 300-stage guide repeatedly and round-trips 12,000 official .build entries', () => {
    const guideSource = [
      'Stormweaver stress guide',
      'Sorceress / Stormweaver',
      ...Array.from({ length: 300 }, (_, index) => [
        `VARIANT: Stage ${index + 1}`,
        'Skills',
        'Spark - Rapid Casting I',
        `Helmet: +${80 + index} to maximum Life`,
      ]).flat(),
    ].join('\n');
    for (let replay = 0; replay < 10; replay++) {
      const parsed = parseBuildGuide(guideSource, bundle, craftDb);
      expect(parsed.stages).toHaveLength(300);
      expect(parsed.stages.every((stage) => stage.gems.length === 2)).toBe(true);
      expect(new Set(parsed.stages.map((stage) => stage.id)).size).toBe(300);
      expect(parsed.classId).toBe('Sorceress');
      expect(parsed.ascendancyId).toBe('Stormweaver');
    }

    const official = {
      name: 'High-volume official build',
      author: 'Stress fixture',
      ascendancy: 'Warrior1',
      passives: Array.from({ length: 4_000 }, (_, index) => `passive-${index}`),
      skills: Array.from({ length: 4_000 }, (_, index) => ({
        id: `skill-${index}`, level_interval: [index % 100, index % 100],
        support_skills: [`support-${index}`],
      })),
      inventory_slots: Array.from({ length: 4_000 }, (_, index) => ({
        inventory_id: `Slot${index}`, slot_x: index % 12, slot_y: Math.floor(index / 12),
        level_interval: [index % 100, index % 100], unique_name: `Unique ${index}`,
      })),
    };
    const parsed = parseOfficialBuildJson(JSON.stringify(official));
    expect(parsed).not.toBeNull();
    expect(JSON.parse(serializeOfficialBuildJson(parsed!))).toEqual(official);
  });

  it('runs 40 local-coach turns offline and stops pre-aborted and midflight-aborted turns', async () => {
    const store = makeOfflineStore();
    const prompts = ['보스 치트시트 알려 줘', '거래 가중치 계산해 줘', '최근 사망 로그 분석해 줘', '새 빌드 상담 폼 열어 줘'];
    for (let index = 0; index < 40; index++) {
      const result = await runAiTurn({
        store,
        settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
        history: [],
        userText: prompts[index % prompts.length],
        onUpdate: () => {},
        onRegisterProposal: () => {},
      });
      expect(result.status).toBe('done');
      expect(result.content.length).toBeGreaterThan(0);
    }

    const controller = new AbortController();
    controller.abort();
    const updates: string[] = [];
    const cancelled = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: '새 빌드 상담 폼 열어 줘',
      signal: controller.signal,
      onUpdate: (patch) => updates.push(patch.status ?? ''),
      onRegisterProposal: () => {},
    });
    expect(cancelled).toEqual({ content: '', status: 'cancelled', toolTraces: [], surfaces: [], proposalIds: [] });
    expect(updates).toEqual(['cancelled']);

    const midflightController = new AbortController();
    const midflightStatuses: string[] = [];
    const registered: string[] = [];
    const midflight = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: '[빌드 상담 선택 조건] goal: 보스 · defense: 균형 방어 · budgetEx: 80',
      signal: midflightController.signal,
      onUpdate: (patch) => {
        midflightStatuses.push(patch.status ?? 'progress');
        if (patch.toolTraces?.length === 1 && patch.toolTraces[0].status !== 'running') {
          midflightController.abort();
        }
      },
      onRegisterProposal: (proposal) => registered.push(proposal.id),
    });
    expect(midflight.status).toBe('cancelled');
    expect(midflight.toolTraces).toHaveLength(1);
    expect(midflight.toolTraces[0].status).toBe('ok');
    expect(midflight.surfaces).toEqual([]);
    expect(midflight.proposalIds).toEqual([]);
    expect(registered).toEqual([]);
    expect(midflightStatuses).not.toContain('done');
    expect(midflightStatuses.at(-1)).toBe('cancelled');
  });

  it('bounds 12 optimizer searches by evaluation count, preserves input, and stops on pre-abort', () => {
    const state = resolveBuildPreset(bundle.tree, BUILD_PRESETS[0]).state;
    const snapshot = structuredClone(state);
    for (let seed = 1; seed <= 12; seed++) {
      const result = runBuildOptimization(bundle, state, {
        objective: seed % 2 === 0 ? 'dps' : 'balanced',
        maxEvaluations: 40,
        seed,
        runAntiMetaPass: false,
      });
      expect(result.diagnostics.evaluations).toBeLessThanOrEqual(40);
      expect(result.tierResults).toHaveLength(4);
      expect(result.candidates.every((candidate) => candidate.certificate.feasible)).toBe(true);
    }
    expect(state).toEqual(snapshot);

    const controller = new AbortController();
    controller.abort();
    const cancelled = runBuildOptimization(bundle, state, { maxEvaluations: 200, seed: 99 }, { signal: controller.signal });
    expect(cancelled.diagnostics.evaluations).toBe(1);
    expect(cancelled.candidates).toEqual([]);
  });
});
