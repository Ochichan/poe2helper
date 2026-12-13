import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import early from '../src/data/campaignAreaFacts.json';
import release from '../src/data/campaignAreaFacts10.json';
import { campaignFactsForZone } from '../src/data/campaignFacts';
import { findCampaignZone } from '../src/data/campaignZoneGuide';

it('links every release area to the same verified Korean and English guide', () => {
  expect(new Set(release.map(area => area.id)).size).toBe(26);
  for (const area of release) {
    const guide = findCampaignZone(area.name);
    expect(guide?.act, area.name).toBe(area.act);
    expect(guide?.kind).toBe('verified');
    expect(findCampaignZone(guide!.zoneKo)?.id).toBe(guide!.id);
    expect(campaignFactsForZone(guide!)?.id).toBe(area.id);
  }
});

// Keep third-party quest content outside the repository and application bundle.
const file = process.env.WL_QUEST_REFERENCE;
it.skipIf(!file)('cross-checks the pinned 1.0 quest reference without inferring any rewards', () => {
  const bytes = readFileSync(file!);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(
    '82f00bb27c53d2ac5c2d515484c872603ff198be2bfc581888ce65d35ce9b1bb',
  );
  const data: {
    game_version: string;
    areas: Record<string, { act: number; name: string }>;
    quests: { act: number; zones: string[] }[];
  } = JSON.parse(bytes.toString('utf8'));
  expect(data.game_version).toBe('1.0.0');
  expect(data.quests).toHaveLength(96);
  expect(Object.keys(data.areas)).toHaveLength(102);
  const local = new Map([...early, ...release].map(row => [row.id, row]));
  const unknown: string[] = [];
  for (const [id, { name, act }] of Object.entries(data.areas)) {
    const area = local.get(id);
    if (!area) unknown.push(id);
    else expect(area).toMatchObject({ name, act });
  }
  // The external Act 2 route splits the Dreadnought. Do not invent an ID mapping.
  expect(unknown.sort()).toEqual(['G2_12_1', 'G2_12_2']);
  const lateAreas = Object.entries(data.areas).filter(([, area]) => [5, 6].includes(area.act));
  expect(lateAreas.map(([id]) => id).sort()).toEqual(release.map(area => area.id).sort());
  const late = data.quests.filter(row => row.act === 5 || row.act === 6);
  expect(late).toHaveLength(17);
  expect(late.filter(row => row.zones.length === 0)).toHaveLength(6);
  expect(late.flatMap(row => row.zones)).toHaveLength(41);
  for (const quest of late) {
    for (const id of quest.zones) expect(local.get(id)?.act, id).toBe(quest.act);
  }
});
