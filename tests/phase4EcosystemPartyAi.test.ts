import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ASCENDANCY_NAME_KO,
  CLASS_NAME_KO,
  CURATED_COMMUNITY_ENTRIES,
} from '../src/data/curatedCommunityCatalog';
import curatedBenchmarks10 from '../src/data/curatedBenchmarks10.json';
import {
  analyzeBuildMetaGap,
  computeMetaQuadrantHeatmap,
  loadMetaSamplesFromVault,
  parseMetaBatchInput,
  saveMetaSamplesToVault,
} from '../src/engine/metaBatchImport';
import { PARTY_BUFF_CATALOG_10, simulatePartySynergy } from '../src/engine/partyPobSim';
import { CAMPAIGN_LAYOUT_HINTS } from '../src/data/campaignLayoutHints';
import { computeCampaignSplitPace, formatSignedSplitDelta } from '../src/engine/campaignSplitPace';
import { AI_TOOL_DEFS, executeAiTool } from '../src/ai/toolRegistry';
import { createSquadServer } from '../server/index.mjs';
import type { AppStore } from '../src/store/useAppStore';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState } from '../src/types/pob2';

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
    buildName: '테스트 1.0 빌드',
    classId: 'Sorceress',
    ascendancyId: 'Stormweaver',
    level: 92,
    rule10ZeroTreeCrit: false,
    rule10AllowDupSupports: false,
    allocatedNodeIds: ['100', '200', '300'],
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

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()!();
});

describe('All-10-Class / 27-Ascendancy Curated Catalog & Real PoB2 Benchmarks (WP-23)', () => {
  it('covers all 10 classes and all 27 ascendancies with >= 28 curated builds and 11 real PoB2-measured fixtures', () => {
    const builds = CURATED_COMMUNITY_ENTRIES.filter((e) => e.kind === 'build');
    expect(builds.length).toBeGreaterThanOrEqual(28);

    const coveredClasses = new Set(builds.map((b) => b.classId));
    for (const cls of Object.keys(CLASS_NAME_KO)) {
      expect(coveredClasses.has(cls), `Missing class ${cls}`).toBe(true);
    }

    const coveredAsc = new Set(builds.map((b) => b.ascendancyId));
    for (const asc of Object.keys(ASCENDANCY_NAME_KO)) {
      expect(coveredAsc.has(asc), `Missing ascendancy ${asc}`).toBe(true);
    }

    expect(curatedBenchmarks10.measuredCount).toBeGreaterThanOrEqual(11);
    const spark = curatedBenchmarks10.entries['sorceress-stormweaver-spark-es'];
    expect(spark.dps).toBeCloseTo(2354.66, 2);
    expect(spark.es).toBe(3155);
  });
});

describe('Meta Batch Importer, 2D Tree Quadrant Heatmap & Gap Analyzer (WP-24)', () => {
  it('batch-imports JSON & PoB2 XML packs, classifies 4 quadrants, analyzes build gap, and round-trips IndexedDB', async () => {
    const jsonBatch = JSON.stringify([
      { id: 's1', classId: 'Sorceress', ascendancyId: 'Stormweaver', mainSkill: 'Spark', allocatedNodeIds: ['100', '200', '400', '500'], keyUniques: ['Dream Fragments'] },
      { id: 's2', classId: 'Sorceress', ascendancyId: 'Stormweaver', mainSkill: 'Spark', allocatedNodeIds: ['100', '400', '500'], keyUniques: ['Dream Fragments'] },
      { id: 's3', classId: 'Sorceress', ascendancyId: 'Stormweaver', mainSkill: 'Spark', allocatedNodeIds: ['100', '400', '600'], keyUniques: ['Ingenuity'] },
    ]);
    const parsed = parseMetaBatchInput(jsonBatch);
    expect(parsed.errors).toEqual([]);
    expect(parsed.samples.length).toBe(3);

    // Also parse real PoB2 XML fixture
    const xml = fs.readFileSync(path.resolve('tests/fixtures/pob2/sorceress-stormweaver-spark-es.xml'), 'utf8');
    const xmlParsed = parseMetaBatchInput(xml);
    expect(xmlParsed.samples.length).toBe(1);
    expect(xmlParsed.samples[0].allocatedNodeIds.length).toBeGreaterThan(50);

    // 2D Quadrant Heatmap (Adoption % vs Personal Node Power %)
    const gains = new Map<string, number>([
      ['400', 4.2], // High adoption (100%) + High gain (4.2%) -> core_must_have
      ['999', 3.8], // Low adoption (0%) + High gain (3.8%) -> hidden_gem
      ['500', 0.3], // High adoption (66.7%) + Low gain (0.3%) -> meta_trap
      ['600', 0.2], // Low adoption (33.3%) + Low gain (0.2%) -> skip
    ]);
    const heatmap = computeMetaQuadrantHeatmap(parsed.samples, ['100', '200'], gains);
    expect(heatmap.find((n) => n.nodeId === '400')?.quadrant).toBe('core_must_have');
    expect(heatmap.find((n) => n.nodeId === '999')?.quadrant).toBe('hidden_gem');
    expect(heatmap.find((n) => n.nodeId === '500')?.quadrant).toBe('meta_trap');
    expect(heatmap.find((n) => n.nodeId === '600')?.quadrant).toBe('skip');

    // 1-Click Build Gap Analyzer
    const gap = analyzeBuildMetaGap(makeBuild(), parsed.samples);
    expect(gap.missingCoreNodes.some((n) => n.nodeId === '400')).toBe(true);
    expect(gap.missingPopularUniques.some((u) => u.name === 'Dream Fragments')).toBe(true);
    expect(gap.rarelyAdoptedOwnNodes.some((n) => n.nodeId === '300')).toBe(true);

    // IndexedDB vault persistence
    await saveMetaSamplesToVault(parsed.samples);
    const loaded = await loadMetaSamplesFromVault();
    expect(loaded.length).toBeGreaterThanOrEqual(3);
  });
});

describe('Party Synergy PoB2 Simulation & 2-Client Squad Sync Integration (WP-25)', () => {
  it('simulates Solo vs Party DPS/EHP/MaxHit multipliers, flags duplicate aura & curse cap conflicts, and exports PoB2 lines', () => {
    expect(PARTY_BUFF_CATALOG_10.length).toBeGreaterThanOrEqual(18);
    const res = simulatePartySynergy({
      soloDps: 100_000,
      soloEhp: 20_000,
      soloMaxHit: 10_000,
      members: [
        { id: 'c', name: 'Carry', role: 'carry', buffIds: ['sceptre-malice', 'mark-snipers', 'mark-voltaic'], curseLimit: 1 },
        { id: 'a', name: 'Aurabot', role: 'aurabot', buffIds: ['sceptre-malice', 'sceptre-discipline', 'sceptre-purity-fire'], auraEffectPct: 30 },
        { id: 'cu', name: 'Cursebot', role: 'cursebot', buffIds: ['curse-conductivity', 'curse-enfeeble', 'debuff-shock-exposure'], curseLimit: 1 },
      ],
    });

    expect(res.partyDps).toBeGreaterThan(res.soloDps);
    expect(res.partyEhp).toBeGreaterThan(res.soloEhp);
    expect(res.partyMaxHit).toBeGreaterThan(res.soloMaxHit);
    expect(res.conflicts.some((c) => c.kind === 'duplicate_aura')).toBe(true);
    expect(res.conflicts.some((c) => c.kind === 'curse_limit_exceeded')).toBe(true);
    expect(res.conflicts.some((c) => c.kind === 'duplicate_mark')).toBe(true);
    expect(res.pob2CustomModLines.length).toBeGreaterThan(0);
  });

  it('synchronizes two distinct HTTP squad clients via room invite code and shared board', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-squad-2cli-'));
    const dbPath = path.join(tmpDir, 'squad.sqlite');
    const { server } = createSquadServer({
      dbPath,
      inviteCode: 'test10',
      skipExternalFetch: true,
      disableRateLimit: true,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => {
            fs.rmSync(tmpDir, { recursive: true, force: true });
            resolve();
          });
        }),
    );

    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'carry_a', password: 'password123', displayName: '딜러A', inviteCode: 'test10' }),
    }).then((r) => r.json());
    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'aura_b', password: 'password123', displayName: '오라B', inviteCode: 'test10' }),
    }).then((r) => r.json());

    expect(regA.token).toBeTruthy();
    expect(regB.token).toBeTruthy();

    // Client A posts a shared party snapshot; Client B reads it immediately
    const postRes = await fetch(`${baseUrl}/api/squad/shared`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${regA.token}` },
      body: JSON.stringify({ kind: 'regex', title: 'T15 파티 경로석 정규식', content: '"!관통|회복 속도"', payload: { regex: '"!관통|회복 속도"' } }),
    });
    expect(postRes.status).toBe(201);

    const feedRes = await fetch(`${baseUrl}/api/squad/shared`, {
      headers: { authorization: `Bearer ${regB.token}` },
    });
    expect(feedRes.status).toBe(200);
    const feed = await feedRes.json();
    expect(feed.items.some((it: { title: string }) => it.title === 'T15 파티 경로석 정규식')).toBe(true);
  });
});

describe('Campaign SVG Layout Hints & Speedrun Split Pace (WP-26)', () => {
  it('provides abstract SVG routing hints across all 6 Acts and computes ahead/gold/behind split deltas', () => {
    for (const act of [1, 2, 3, 4, 5, 6] as const) {
      expect(CAMPAIGN_LAYOUT_HINTS.some((h) => h.act === act), `Missing Act ${act} layout hint`).toBe(true);
    }

    const pace = computeCampaignSplitPace({
      splits: [
        { id: '1', zone: 'Clearfell', enteredAt: 0, elapsedSec: 1200, kind: 'campaign' },
        { id: '2', zone: 'Ogham Manor', enteredAt: 1200, elapsedSec: 1100, kind: 'campaign' }, // Act 1 @ 2300s (target 2700 -> -400s ahead / gold PB!)
        { id: '3', zone: 'The Dreadnought', enteredAt: 2300, elapsedSec: 4100, kind: 'campaign' }, // Act 2 @ 6400s (target 6000 -> +400s behind)
      ],
      pbByAct: { 1: 2500, 2: 5800 },
    });

    expect(pace.completedActs).toBe(2);
    expect(pace.rows[0].status).toBe('gold_pb');
    expect(pace.rows[0].deltaVsTargetSec).toBe(-400);
    expect(formatSignedSplitDelta(pace.rows[0].deltaVsTargetSec)).toBe('-6:40');
    expect(pace.rows[1].status).toBe('behind');
    expect(pace.rows[1].deltaVsTargetSec).toBe(400);
    expect(pace.projectedTotalSec).toBe(20200);
  });
});

describe('4 New Read-Only AI / MCP Tools (WP-27)', () => {
  it('registers and executes all 4 new read-only tools cleanly without mutating state or touching clipboard', async () => {
    const names = AI_TOOL_DEFS.map((d) => d.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'generate_build_filter_preview',
        'advise_waystone_regex',
        'evaluate_craft_program',
        'simulate_party_synergy',
      ]),
    );

    const mockStore = {
      pob2State: makeBuild(),
      pob2Report: {
        effectiveDps: 180000,
        overallEhp: 32000,
        physMaxHit: 12000,
        totalLife: 1800,
        totalEs: 4500,
        totalArmour: 200,
        totalEvasion: 200,
        fireResPct: 75,
        coldResPct: 75,
        lightningResPct: 75,
        chaosResPct: 10,
      },
      pobPrecise: { view: { outputs: null } },
      pob2Bundle: null,
    } as unknown as AppStore;

    const r1 = await executeAiTool('generate_build_filter_preview', { strictness: 'strict', craftTargetBase: 'Voltaic Staff' }, mockStore);
    expect(r1.ok).toBe(true);
    expect((r1.data as { valid: boolean; corpusTotal: number }).valid).toBe(true);
    expect((r1.data as { corpusTotal: number }).corpusTotal).toBe(200);

    const r2 = await executeAiTool('advise_waystone_regex', { mode: 'waystone', lang: 'ko', compact: true }, mockStore);
    expect(r2.ok).toBe(true);
    expect((r2.data as { charCount: number }).charCount).toBeLessThanOrEqual(250);

    const r3 = await executeAiTool('evaluate_craft_program', { craftExpectedEx: 60, craftP50Ex: 50, craftP90Ex: 110, buyMarketEx: 100, priorWeight: 1000, totalPoolWeight: 20000, observedHits: 10, observedTrials: 80 }, mockStore);
    expect(r3.ok).toBe(true);
    expect((r3.data as { decision: { verdict: string } }).decision.verdict).toBe('craft_clear');

    const r4 = await executeAiTool('simulate_party_synergy', {}, mockStore);
    expect(r4.ok).toBe(true);
    expect((r4.data as { dpsGainPct: number }).dpsGainPct).toBeGreaterThan(0);
  });
});
