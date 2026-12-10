import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGuideRegex, parseBuildGuide } from '../src/engine/guideImportEngine';
import type { CraftDb } from '../src/types/craftDb';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

const read = (path: string) => readFileSync(path, 'utf8');
const data = (name: string) => JSON.parse(read('public/data/poe2-' + name + '.json'));
const db: CraftDb = data('craft-db');
const bundle: LoadedPob2Bundle = { tree: data('tree'), gems: data('gems'), socketables: data('socketables') };
const parse = (s: string) => parseBuildGuide(s, bundle, db);
const markdown = `# Stormweaver starter
Sorceress / Stormweaver
## Leveling (Levels 1-60)
Spark - Rapid Casting I
Mind Over Matter
Helmet: +35 to maximum Life
## Endgame (Levels 61-100)
Arc - Spell Echo
Try Unknown Sigil later.`;

describe.each([
  ['Next.js page', read('tests/fixtures/guides/next-guide.html')],
  ['Maxroll-style post JSON', read('tests/fixtures/guides/maxroll-post.json')],
  ['Markdown pasted from an unsupported page', markdown],
])('%s', (_, raw) => {
  it('keeps stage boundaries, real PoB gem IDs and explicit links', () => {
    const guide = parse(raw);
    expect(guide.classId).toBe('Sorceress');
    expect(guide.ascendancyId).toBe('Stormweaver');
    expect(guide.stages.map(s => [s.minLevel, s.maxLevel])).toEqual([[1, 60], [61, 100]]);
    expect(guide.stages.map(s => s.gems.map(g => [g.id, g.linkedTo]))).toEqual([
      [['SparkPlayer', null], ['SupportRapidCastingPlayer', 'SparkPlayer']],
      [['ArcPlayer', null], ['SupportSpellEchoPlayer', 'ArcPlayer']],
    ]);
    expect(guide.passives.some(n => n.nameEn === 'Mind Over Matter')).toBe(true);
    expect(guide.body).toContain('Unknown Sigil');
    expect(guide.glossary).toContainEqual({ en: 'Rapid Casting I', ko: '빠른 시전 I' });
    const opt = guide.options.find(o => o.slot === 'Helmet')!;
    expect(opt).toMatchObject({ textEn: '+35 to maximum Life', textKo: '생명력 최대치 +35' });
    expect('+72 to maximum Life').toMatch(new RegExp(buildGuideRegex(guide.options, [opt.id], 'en').slice(1, -1)));
    expect('생명력 최대치 +72').toMatch(new RegExp(buildGuideRegex(guide.options, [opt.id], 'ko').slice(1, -1)));
  });
});

it('ignores scripts and metadata while preserving visible text and image labels', () => {
  const guide = parse('<main><h1>My guide</h1><h2>Skills</h2><img alt="Spark" src="https://example.com/foo"/><script>Arc - Spell Echo</script><p>Rapid Casting I</p></main>');
  expect(guide.stages[0].gems.map(g => g.nameKo)).toEqual(['전기불꽃', '빠른 시전 I']);
  expect(guide.body).not.toContain('example.com');
});

it('preserves unresolved gear prose without inventing a Korean search term', () => {
  const guide = parse('Ranger\nBoots: unfamiliar mod\nNotes\nUse Lightning Arrowsmith');
  expect(guide.options).toHaveLength(1);
  expect(guide.options[0].textKo).toBeNull();
  expect(buildGuideRegex(guide.options, [guide.options[0].id], 'ko')).toBe('');
  expect(guide.body).toContain('Lightning Arrowsmith');
});

it('caps a starred search at 250 characters and escapes user-provided regex operators', () => {
  const options = Array.from({ length: 40 }, (_, i) => ({ id: String(i), slot: 'Any', textEn: 'gear.*(' + i + ')', textKo: null }));
  const result = buildGuideRegex(options, options.map(o => o.id), 'en');
  expect(result).toContain('gear\\.\\*\\(0\\)');
  expect(result.length).toBeLessThanOrEqual(250);
});

it('asks for pasted text when the URL contains only a challenge or client shell', () => {
  for (const html of ['<title>Just a moment...</title><div>Checking your browser</div>', '<div id="root"></div><script src="app.js"></script>']) {
    expect(() => parse(html)).toThrow('본문');
  }
});

it('reads compact campaign stage labels and keeps every numeric stat placeholder', () => {
  const guide = parse('Ranger\n1-14 (A1)\nLightning Arrow - Pierce I\nHelmet: 7 to 10 Physical Thorns damage');
  const option = guide.options[0];
  expect(guide.stages[0]).toMatchObject({ minLevel: 1, maxLevel: 14 });
  expect(option.textKo).toBe('7~10 물리 가시 피해');
  expect('2~6 물리 가시 피해').toMatch(new RegExp(buildGuideRegex([option], [option.id], 'ko').slice(1, -1)));
});

it('ignores generic configuration when the article has a guide', () => {
  const page = '<script type="application/json">{"title":"Other","name":"Navigation","description":"Footer"}</script>' +
    '<article><h1>Sorceress</h1><h2>Skills</h2><p>Spark</p></article>';
  expect(parse(page)).toMatchObject({ title: '소서리스', classId: 'Sorceress' });
  expect(() => parse('['.repeat(30100))).toThrow('구간을');
});

it('prioritizes the guide ascendancy over a class mentioned in passing', () => {
  expect(parse('League starter\nUnlike Warrior, play a Stormweaver.\nSkills\nSpark'))
    .toMatchObject({ classId: 'Sorceress', ascendancyId: 'Stormweaver' });
});

it('reads bare linked gems after a gear suggestion and localizes a punctuated numeric roll', () => {
  const guide = parse('Sorceress\nLevel 1\nHelmet: +35 to maximum Life.\nSpark - Rapid Casting I');
  expect(guide.options).toHaveLength(1);
  expect(guide.options[0].textKo).toBe('생명력 최대치 +35');
  expect(guide.stages[0].gems.map(g => [g.nameEn, g.linkedTo])).toEqual([
    ['Spark', null], ['Rapid Casting I', 'SparkPlayer'],
  ]);
});
