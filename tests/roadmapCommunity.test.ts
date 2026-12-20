import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { adoption, parseSample } from '../src/engine/metaSample';
import { partySummary, changeSet, readMember, type SpiritPlan } from '../src/engine/partyBudget';
import { CURATED_COMMUNITY_ENTRIES } from '../src/data/curatedCommunityCatalog';
import { guideInfo } from '../src/engine/guideRank';
import { reviseGuide, type GuideProgress } from '../src/services/guideProgress';
import type { Pob2TreeData } from '../src/types/pob2';

const tree: Pob2TreeData = JSON.parse(readFileSync('public/data/pob2/1_0/poe2-tree.json', 'utf8'));
const sample = {
  source: 'Synthetic',
  league: 'Standard',
  asOf: '2026-12-14T00:00:00Z',
  rows: Array.from({ length: 100 }, (_, i) => ({
    id: 'c' + i,
    classId: i < 50 ? 'Monk' : 'Witch',
    level: i + 1,
    ascendancy: i < 30 ? 'a' : 'b',
    skill: i < 20 ? null : i < 80 ? 'Spell' : 'Attack',
    treeVersion: i < 80 ? '1_0' : '0_5',
    items: i < 25 ? { ring_1: 'X', ring_2: 'X' } : i < 75 ? { ring_1: '', ring_2: null } : undefined,
    nodes: { shared: i < 40 ? ['143', '143', '99999999'] : [], set1: [], set2: ['143'] },
  })),
};
it('uses per-field denominators, distinct IDs, visible slots and the matching tree', () => {
  const data = parseSample(JSON.stringify({ ...sample, rows: [sample.rows[0], ...sample.rows] }));
  const result = adoption(data, tree, 'shared');
  expect(result.duplicates).toBe(1);
  expect(result.rows).toHaveLength(100);
  expect(result.ascendancies.values[1]).toEqual({ name: 'a', n: 30, pct: 30 });
  expect(result.skills).toMatchObject({
    denominator: 80,
    values: [
      { n: 60, pct: 75 },
      { n: 20, pct: 25 },
    ],
  });
  expect(result.items.denominator).toBe(75);
  expect(result.items.values[0].n).toBe(25);
  expect(result.ignored).toBe(40);
  expect(result.nodes).toEqual({ denominator: 80, values: [{ name: '143', n: 40, pct: 50 }] });
  expect(adoption(data, tree, 'set2', '', 1, 'ring_2').items.denominator).toBe(25);
  expect(adoption(data, tree, 'set2', 'Monk', 21).nodes).toEqual({
    denominator: 30,
    values: [{ name: '143', n: 30, pct: 100 }],
  });
  expect(adoption(data, tree, 'set3').nodes).toEqual({ denominator: 0, values: [] });
  expect(adoption(data, tree, 'set1').nodes).toEqual({ denominator: 80, values: [] });
});
it.each([
  { source: '' },
  { asOf: '?' },
  { rows: [] },
  { rows: [{ ...sample.rows[0], nodes: { shared: ['constructor'] } }] },
  { rows: [{ ...sample.rows[0], level: 101 }] },
])('rejects an incomplete or invalid sample %#', (patch) => {
  expect(() => parseSample(JSON.stringify({ ...sample, ...patch }))).toThrow();
});
it('rates the 11 original presets only, keeping stale or unsigned copies unranked', () => {
  const curated = CURATED_COMMUNITY_ENTRIES.filter((e) => guideInfo(e, 'easy').score);
  expect(curated).toHaveLength(11);
  for (const e of curated) {
    const { reason, score, preset } = guideInfo(e, 'boss');
    expect(reason).toContain('보스');
    expect(Math.floor(score / 100)).toBe(preset!.ratings.boss);
    expect(guideInfo({ ...e, patch: '0.5' }, 'easy').score).toBe(0);
    expect(guideInfo({ ...e, isCurated: false }, 'easy').score).toBe(0);
  }
});
it('carries checked gems and options through insertion on the same guide only', () => {
  const old = {
    sourceUrl: 'https://example.org/g',
    checked: ['old'],
    starred: ['a'],
    translation: 'outdated',
    guide: {
      dataVersion: '1_0',
      stages: [{ title: 'Act 1', id: 's1', gems: [{ key: 'old', id: 'Spark' }] }],
      options: [{ slot: 'helmet', textEn: 'Life', stageId: 's1', id: 'a' }],
    },
  } as GuideProgress;
  const next = structuredClone(old.guide);
  next.stages[0].id = 'newStage';
  next.stages[0].gems[0].key = 'new';
  next.options[0].id = 'b';
  next.options[0].stageId = 'newStage';
  expect(reviseGuide(old, next, old.sourceUrl)).toMatchObject({
    checked: ['new'],
    starred: ['b'],
    translation: '',
  });
  expect(reviseGuide(old, next, '')).toMatchObject({ checked: [], starred: [] });
  next.stages[0].gems[0].id = 'Frostbolt';
  expect(reviseGuide(old, next, old.sourceUrl).checked).toEqual([]);
});
const member: SpiritPlan = { name: 'A', set: 1, total: 100, reserved: 80, role: '공격', effects: '저주,저주' };
it('handles a local solo plan with unknown spirit and zero separately', () => {
  expect(partySummary([{ ...member, total: null }]).balances).toEqual([null]);
  expect(partySummary([{ ...member, total: 0 }]).balances).toEqual([-80]);
  expect(readMember({ name: 'unknown', set: 1, total: false })?.total).toBeNull();
  expect(readMember({ name: 'unknown', set: 4 })).toBeNull();
});
it('identifies two owners once and drops prior reservations when switching sets', () => {
  const ally = { ...member, name: 'B', role: '보조', reserved: 110 };
  expect(partySummary([member, ally])).toEqual({
    balances: [20, -10],
    missing: ['방어'],
    overlap: [['저주', ['A', 'B']]],
  });
  const changed = changeSet(ally, 3);
  expect(changed).toMatchObject({ total: null, reserved: null, effects: '' });
  expect(ally.reserved).toBe(110);
  expect(partySummary([member, changed]).overlap).toHaveLength(0);
});
it('reports per-character balances for a full six without aggregating DPS', () => {
  const party = Array.from({ length: 6 }, (_, i) => ({
    ...member,
    role: ['공격', '보조', '방어'][i % 3],
    reserved: 100 + i,
  }));
  expect(partySummary(party)).toMatchObject({ balances: [0, -1, -2, -3, -4, -5], missing: [] });
});

it('measures equipment coverage and node joins on the eleven checked-in PoB2 XML fixtures', async () => {
  const { readdirSync } = await import('node:fs');
  const { parsePob2Xml } = await import('../src/engine/pob2XmlCodec');
  const { sampleBuild } = await import('../src/engine/metaSample');
  const read = (name: string) => JSON.parse(readFileSync('public/data/poe2-' + name + '.json', 'utf8'));
  const bundle = { tree: read('tree'), gems: read('gems'), socketables: read('socketables') };
  const rows = ['pob2', 'pob2-codec'].flatMap((name) => {
    const root = 'tests/fixtures/' + name + '/';
    return readdirSync(root)
      .filter((f) => f.endsWith('.xml'))
      .map((f) => {
        const imported = parsePob2Xml(readFileSync(root + f, 'utf8'), bundle);
        expect(imported, f).toBeTruthy();
        return sampleBuild(f, imported!);
      });
  });
  const result = adoption(
    { source: 'Repository fixtures', league: 'Example', asOf: '2026-12-14', rows },
    bundle.tree,
    'shared',
  );
  expect(rows).toHaveLength(11);
  expect(result.items.denominator).toBe(11);
  expect(result.items.values.length).toBeGreaterThan(0);
  expect(result.nodes.values.length).toBeGreaterThan(0);
  console.info(
    'PoB XML fixtures',
    JSON.stringify({
      rows: rows.length,
      items: result.items.values.length,
      nodes: result.nodes.values.length,
      included: result.nodes.denominator,
      ignored: result.ignored,
      skills: result.skills.denominator,
    }),
  );
});

it('records the first playable zone in each act, counts town time, and respects identity and corrections', async () => {
  const { appendCampaignSessionEvent, campaignActEntries, correctCampaignSplit, parseClientLogLine, replayCampaignSessions } =
    await import('../src/engine/clientLogParser');
  const zones = ['Clearfell', 'Clearfell Encampment', 'Clearfell', 'Vastiri Outskirts', 'Mawdun Quarry'];
  const events = zones.map((zone, minute) =>
    parseClientLogLine('2026/12/14 10:0' + minute + ':00 [INFO Client 1] : You have entered ' + zone + '.')!,
  );
  const owner = { character: 'A', league: 'Standard' };
  const [session] = replayCampaignSessions(events, owner);
  const adjusted = correctCampaignSplit(session, session.splits[0].id, 50);
  expect(campaignActEntries(adjusted)).toEqual([
    { act: 1, zone: 'Clearfell', elapsedSec: 0 },
    { act: 2, zone: 'Vastiri Outskirts', elapsedSec: 170 },
  ]);
  expect(appendCampaignSessionEvent([session],events[0],{...owner,character:'B'})).toHaveLength(2);
  const late=parseClientLogLine('2026/12/14 10:00:02 [INFO Client 1] : You have entered Clearfell.')!;
  expect(appendCampaignSessionEvent([session], late, owner)).toEqual([session]);
});
