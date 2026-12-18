import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { parseBuildGuide } from '../src/engine/guideImportEngine';
import { officialGuideFromImport, officialPassivesFromBuildState, workstationFromGuide } from '../src/engine/guideExport';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { serializeOfficialBuildJson } from '../src/engine/buildCalcEngine';
import { isEmptyGearSlot } from '../src/engine/pobItemText';
import { getNextGuideGem, readGuideProgress, saveGuideProgress } from '../src/services/guideProgress';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

const data = (name: string) => JSON.parse(readFileSync('public/data/poe2-' + name + '.json', 'utf8'));
const bundle: LoadedPob2Bundle = { tree: data('tree'), gems: data('gems'), socketables: data('socketables') };
const guide = parseBuildGuide(readFileSync('tests/fixtures/guides/next-guide.html', 'utf8'), bundle, data('craft-db'));
afterEach(() => vi.unstubAllGlobals());

it('reports guide progress persistence failure instead of silently succeeding', () => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => { throw new DOMException('quota exceeded', 'QuotaExceededError'); },
  });
  const result = saveGuideProgress({
    guide,
    checked: [],
    starred: [],
    translation: '',
    sourceUrl: '',
  });
  expect(result.ok).toBe(false);
  expect(result.error).toContain('quota exceeded');
});

it('uses the selected stage and clears sample equipment when creating a guide build', () => {
  const stage = guide.stages[1];
  const state = workstationFromGuide(guide, stage.id, guide.classId!, bundle)!;
  expect(state).toMatchObject({ classId: 'Sorceress', ascendancyId: 'Stormweaver', level: 61 });
  expect(state.skills).toHaveLength(1);
  expect(state.skills[0]).toMatchObject({ activeSkillId: 'ArcPlayer', supportIds: ['SupportSpellEchoPlayer'] });
  expect(Object.values(state.gear).every(isEmptyGearSlot)).toBe(true);
  expect(workstationFromGuide(guide, 'missing-stage', 'Sorceress', bundle)).toBeNull();
});

it.each([[150, null, 100], [-5, null, 1], [45, 30, 30]])('clamps workstation levels to game and interval limits', (minLevel, maxLevel, expected) => {
  const stage = { ...guide.stages[0], minLevel, maxLevel };
  const state = workstationFromGuide({ ...guide, stages: [stage] }, stage.id, 'Sorceress', bundle);
  expect(state?.level).toBe(expected);
});

it('exports actual level ranges, translated notes and armour options to .build fields', () => {
  const result = officialGuideFromImport(guide, 'Sorceress', '번역 본문');
  expect(result.level_intervals.map(s => [s.min_level, s.max_level])).toEqual([[1, 60], [61, 100]]);
  expect(result.level_intervals[0].skills_note).toContain('번역 본문');
  expect(result.level_intervals[0].armour_note).toContain('생명력 최대치 +35');
  expect(result.level_intervals[0].weapon_note).toBe('');
  const output = JSON.parse(serializeOfficialBuildJson(result));
  expect(output).toMatchObject({ name: guide.title, author: 'Wraeclast Ledger', ascendancy: 'Sorceress1', description: '번역 본문' });
  expect(output).not.toHaveProperty('class');
  expect(output).not.toHaveProperty('version');
  expect(output).not.toHaveProperty('level_intervals');
  expect(output.passives).toContain('passive_keystone_mind_over_matter');
  expect(output.passives).not.toContain('45918');
  expect(output.skills).toEqual(expect.arrayContaining([
    expect.objectContaining({
      id: 'Metadata/Items/Gems/SkillGemSpark', level_interval: [1, 60],
      support_skills: [expect.objectContaining({ id: 'Metadata/Items/Gems/SupportGemArcaneTempo', level_interval: [1, 60] })],
    }),
    expect.objectContaining({ id: 'Metadata/Items/Gems/SkillGemArc', level_interval: [61, 100] }),
  ]));
  expect(output.inventory_slots).toContainEqual(expect.objectContaining({ inventory_id: 'Helm1', level_interval: [1, 60] }));
});

it.each([2, 3] as const)('exports structured passive ownership and inventory linkage for set %i', (weaponSet) => {
  const passive = guide.passives[0];
  const result = officialGuideFromImport({
    ...guide,
    passives: [{ ...passive, weaponSet, levelInterval: [20, 100], additionalText: 'boss branch' }],
    options: [{
      id: 'scoped-weapon', slot: 'Weapon', weaponSet, textEn: 'boss weapon', textKo: null,
      slotX: 1, slotY: 0, uniqueName: 'Test Unique',
    }],
  }, 'Sorceress', '');
  expect(result.passives).toContainEqual(expect.objectContaining({
    weapon_set: weaponSet,
    level_interval: [20, 100],
    additional_text: 'boss branch',
  }));
  expect(result.inventory_slots).toContainEqual(expect.objectContaining({
    inventory_id: `Weapon${weaponSet}`,
    slot_x: 1,
    slot_y: 0,
    unique_name: 'Test Unique',
  }));
});

it('exports active workstation passives with ownership only when the official ID mapping is complete', () => {
  const state = createInitialPob2State();
  const passiveId = guide.passives[0].id;
  const result = officialPassivesFromBuildState({
    ...state,
    allocatedNodeIds: [],
    weaponSetNodes: { set1: [passiveId], set2: [] },
  });
  expect(result).toMatchObject({ blocked: false, warnings: [] });
  expect(result.passives).toContainEqual(expect.objectContaining({ weapon_set: 1 }));

  const third = officialPassivesFromBuildState({
    ...state,
    allocatedNodeIds: [],
    weaponSetNodes: { set1: [], set2: [], set3: [passiveId] },
  });
  expect(third).toMatchObject({ blocked: false, warnings: [], passives: [{ weapon_set: 3, id: 'passive_keystone_mind_over_matter' }] });
});

it('closes open level ranges at the next starting level and clears a superseded ascendancy', () => {
  const stages = guide.stages.map((stage, i) => ({ ...stage, minLevel: i ? 30 : 1, maxLevel: null }));
  const result = officialGuideFromImport({ ...guide, stages }, 'Warrior', '');
  expect(result.level_intervals.map(s => [s.min_level, s.max_level])).toEqual([[1, 29], [30, 100]]);
  expect(result.ascendancy).toBe('');
});

it.each([
  [[null, null], [null, null]], [[1, 60], [30, 65]], [[70, null], [30, null]],
  [[0, 20], [21, 100]], [[1, 60], [61, 101]], [[5, 3], [10, 30]],
])('preserves every heading and linked gem when levels do not define disjoint intervals', (first, second) => {
  const ranges = [first, second];
  const stages = guide.stages.map((stage, i) => ({ ...stage, minLevel: ranges[i][0], maxLevel: ranges[i][1] }));
  const result = officialGuideFromImport({ ...guide, stages, body: '' }, 'Sorceress', '');
  expect(result.level_intervals).toHaveLength(1);
  expect(result.level_intervals[0]).toMatchObject({ min_level: 1, max_level: 100 });
  const notes = result.level_intervals[0].skills_note;
  for (const stage of stages) {
    expect(notes).toContain(stage.title);
    for (const gem of stage.gems) expect(notes).toContain(gem.nameKo);
  }
  expect(notes.indexOf(stages[0].title)).toBeLessThan(notes.indexOf(stages[1].title));
});

it('exports global and stage-specific gear in the proper intervals and labels a merged interval', () => {
  const options = [undefined, ...guide.stages.map(s => s.id)].map((stageId, index) => ({
    id: String(index), stageId, slot: 'Weapon', textEn: ['global', 'early', 'late'][index], textKo: null,
  }));
  const result = officialGuideFromImport({ ...guide, options }, 'Sorceress', '');
  expect(result.level_intervals.map(s => s.weapon_note)).toEqual([
    'Weapon · global\nWeapon · early', 'Weapon · global\nWeapon · late',
  ]);
  const stages = guide.stages.map(s => ({ ...s, minLevel: null }));
  const merged = officialGuideFromImport({ ...guide, stages, options }, 'Sorceress', '').level_intervals[0];
  expect(merged.weapon_note).toBe(`Weapon · global\n${stages[0].title} · Weapon · early\n${stages[1].title} · Weapon · late`);
});

it('reads the next unchecked gem from saved progress and tolerates a damaged record', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  });
  const checked = [guide.stages[0].gems[0].key];
  saveGuideProgress({ guide, checked, starred: [], translation: '', sourceUrl: '' });
  expect(getNextGuideGem()).toBe(guide.stages[0].title + ' · 빠른 시전 I');
  saveGuideProgress({ ...readGuideProgress()!, checked: guide.stages.flatMap(s => s.gems.map(g => g.key)) });
  expect(getNextGuideGem()).toBeNull();
  storage.set([...storage.keys()][0], '{"guide":{"stages":[null]}}');
  expect(readGuideProgress()).toBeNull();
});
