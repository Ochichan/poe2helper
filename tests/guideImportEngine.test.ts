import { guideStageHasCalculableSkill, officialGuideFromImport, workstationFromGuide } from '../src/engine/guideExport';
import { parseOfficialBuildJson, serializeOfficialBuildJson } from '../src/engine/buildCalcEngine';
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
const releaseData = (name: string) => JSON.parse(read('public/data/pob2/1_0/poe2-' + name + '.json'));
const release: LoadedPob2Bundle = { tree: releaseData('tree'), gems: releaseData('gems'), socketables: releaseData('socketables') };

it.each(['Cyclone', '회오리바람', 'CyclonePlayer', 'Metadata/Items/Gem/SkillGemCyclone'])('preserves the release skill and support through guide, vault and official export: %s', (name) => {
  const guide = parseBuildGuide(['Duelist / Knight', 'Skills', name + ' - Brutality I'].join('\n'), release, db);
  expect(guide.dataVersion).toBe('1_0');
  const stage = guide.stages[0];
  expect(stage.gems.map(gem => gem.id)).toEqual(['CyclonePlayer', 'SupportBrutalityPlayer']);
  const build = workstationFromGuide(guide, stage.id, 'Duelist', release);
  expect(build).toMatchObject({ patchMode: '1.0', treeVersion: '1_0', classId: 'Duelist', ascendancyId: 'Knight' });
  expect(build?.skills[0].supportIds).toEqual(['SupportBrutalityPlayer']);
  expect(workstationFromGuide(guide, stage.id, 'Duelist', bundle)).toBeNull();
  const official = officialGuideFromImport(guide, 'Duelist', '', release.gems.guideGemIds);
  expect(official.skills?.[0]).toMatchObject({ id: 'Metadata/Items/Gem/SkillGemCyclone', support_skills: [
    expect.objectContaining({ id: 'Metadata/Items/Gems/SupportGemBrutality' }),
  ] });
});
it('restores a saved launch guide with item metadata IDs and selects its native primary effect', () => {
  const input = 'Duelist / Knight\nSkills\nArcane Parry - Brutality I';
  const current = parseBuildGuide(input, release, db);
  expect(current.stages[0].gems[0].id).toBe('ArcaneParryPlayer');
  const old = parse(input);
  delete old.dataVersion;
  const stage = old.stages[0];
  expect(stage.gems[0].id).toBe('Metadata/Items/Gem/SkillGemArcaneParry');
  expect(guideStageHasCalculableSkill(stage, release)).toBe(true);
  expect(workstationFromGuide(old, stage.id, 'Duelist', release)?.skills[0]).toMatchObject({
    activeSkillId: 'ArcaneParryPlayer', supportIds: ['SupportBrutalityPlayer'],
  });
});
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

it('uses the displayed Mobalytics variant for numbered gems in a full-page paste', () => {
  const guide = parse([
    'LoL', 'Builds', 'PoE 2 Spark build - starter', 'Sorceress', 'Stormweaver', 'End Game', 'Build Overview',
    'Build Variants', '1-14 (A1)', '15-29 (A2)', '43-60 (A4 + IL)', 'Map Start',
    'VARIANT: 1-14 (Act 1)', 'Skill Gems', '1 - Spark (do not use Arc yet)', '2 - Rapid Casting I',
    'Bossing / Skill Progression', 'Use Frost Bomb / Arc for other encounters.',
    'Skill Gems', 'Track Build', '1-14 (A1)', '15-29 (A2)', '43-60 (A4 + IL)', 'Map Start', 'Spark',
  ].join('\n'));
  expect(guide.title).toContain('전기불꽃');
  expect(guide.body).not.toContain('LoL');
  expect(guide.stages.map(s => [s.minLevel, s.maxLevel])).toEqual([[1, 14]]);
  expect(guide.stages[0].gems.map(g => [g.nameEn, g.linkedTo])).toEqual([
    ['Spark', null], ['Rapid Casting I', 'SparkPlayer'],
  ]);
});

it('keeps separately pasted variants and preserves annotations in the translated body', () => {
  const guide = parse('VARIANT: 43-60 (A4 + IL)\nSkills\n1 - Arc\n2 - Spell Echo (later: Rapid Casting I)\nVARIANT: Map Start\nSpark');
  expect(guide.stages.map(s => [s.title, s.minLevel, s.maxLevel])).toEqual([
    ['43-60 (A4 + IL)', 43, 60], ['Map Start', null, null],
  ]);
  expect(guide.stages[0].gems.map(g => g.nameEn)).toEqual(['Arc', 'Spell Echo']);
  expect(guide.body).toContain('빠른 시전 I');
});

it('recovers tabbed HTML rows after gear and reads a support gem icon label', () => {
  const guide = parse('<article><h1>Arc starter</h1><h2>VARIANT: Map Start</h2><p>Helmet: maximum life</p>' +
    '<p>1 - Arc</p><p><img alt="rapid-casting-i" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></p></article>');
  expect(guide.options).toHaveLength(1);
  expect(guide.stages[0].gems.map(g => [g.nameEn, g.linkedTo])).toEqual([
    ['Arc', null], ['Rapid Casting I', 'ArcPlayer'],
  ]);
});

it('retains a base setup before a variant and accepts comma-separated links', () => {
  const guide = parse('Stormweaver starter\nSkills\nSpark - Rapid Casting I\nVariant: Bossing\nSkills: Arc, Spell Echo');
  expect(guide.stages.map(s => s.gems.map(g => [g.nameEn, g.linkedTo]))).toEqual([
    [['Spark', null], ['Rapid Casting I', 'SparkPlayer']], [['Arc', null], ['Spell Echo', 'ArcPlayer']],
  ]);
});

it('resolves a shared gem name explicitly identified as a support while preserving exact active IDs', () => {
  const guide = parse('VARIANT: 1-14 (Act 1)\nSkills\n1 - Spark\n2 - Unleash\n3 - Rapid Casting I\nNotes\nSpark uses an Unleash support here.\nVARIANT: Other\nUnleash\nUnleashPlayer');
  expect(guide.stages[0].gems.map(g => [g.id, g.linkedTo])).toEqual([
    ['SparkPlayer', null], ['SupportUnleashPlayer', 'SparkPlayer'], ['SupportRapidCastingPlayer', 'SparkPlayer'],
  ]);
  expect(guide.stages[1].gems.map(g => [g.id, g.kind])).toEqual([['UnleashPlayer', 'active']]);
});

it('matches official launch gems by either client language and preserves the exact metadata ID', () => {
  const korean = parse('Duelist\nSkills\n비전 흘려보내기');
  expect(korean.stages[0].gems).toContainEqual(expect.objectContaining({
    id: 'Metadata/Items/Gem/SkillGemArcaneParry',
    nameEn: 'Arcane Parry',
    nameKo: '비전 흘려보내기',
  }));
  const english = parse('Duelist\nSkills\nArcane Parry');
  expect(english.stages[0].gems).toContainEqual(expect.objectContaining({
    id: 'Metadata/Items/Gem/SkillGemArcaneParry',
    nameEn: 'Arcane Parry',
    nameKo: '비전 흘려보내기',
  }));

  const exact = parse('Shadow\nSkills\nMetadata/Items/Gems/UniqueSkillGemRendingDash');
  expect(exact.stages[0].gems).toContainEqual(expect.objectContaining({
    id: 'Metadata/Items/Gems/UniqueSkillGemRendingDash',
    nameEn: 'Rending Dash',
    nameKo: '찢는 질주',
  }));
});

it('does not guess a metadata ID when multiple official gems share a display name', () => {
  const guide = parse('Shadow\nSkills\nRending Dash\n찢는 질주');
  expect(guide.stages.flatMap(stage => stage.gems)).toEqual([]);
});

describe('1.0 듀얼리스트 .build 가이드', () => {
  const launch = { ...bundle, tree: data('tree-1-0') } satisfies LoadedPob2Bundle;
  it.each([
    ['Master at Arms', 'Duelist1', 'Karui Artefacts', 'AscendancyDuelist1Style3Choice3Notable1'],
    ['Knight', 'Duelist2', 'Honourbound', 'AscendancyDuelist2Notable7'],
    ['Master at Arms', 'Duelist1', 'Lessons in War', 'AscendancyDuelist1StyleSelection2'],
  ])('%s retains its official ascendancy and passive ID through .build export', (asc, id, notable, passiveId) => {
    const text = ['Duelist / ' + asc, 'Passives', notable, 'Skills', 'Spark'].join('\n');
    const guide = parseBuildGuide(text, launch, db);
    expect(guide).toMatchObject({ classId: 'Duelist', ascendancyId: asc });
    const definition = launch.tree.classes.find((c: { id: string }) => c.id === 'Duelist');
    expect(definition.ascendancies.find((a: { name: string }) => a.name === asc).officialId).toBe(id);
    const output = serializeOfficialBuildJson(officialGuideFromImport(guide, 'Duelist', ''));
    const file = JSON.parse(output);
    expect(file.ascendancy).toBe(id);
    expect(file.passives).toContain(passiveId);
    expect(JSON.parse(serializeOfficialBuildJson(parseOfficialBuildJson(output)!))).toEqual(file);
    expect(workstationFromGuide(guide, guide.stages[0].id, 'Duelist', bundle)).toBeNull();
  });

  it('carries an explicitly named Master at Arms style into the opened workstation build', () => {
    const guide = parseBuildGuide([
      'Duelist / Master at Arms',
      'Passives',
      'Lessons in War: Mutewind',
      'Skills',
      'Spark',
    ].join('\n'), launch, db);
    expect(guide.passives).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: '635' }),
      expect.objectContaining({ variantParentId: '635', variantEffectId: '19993' }),
    ]));
    const state = workstationFromGuide(guide, guide.stages[0].id, 'Duelist', launch);
    expect(state).toMatchObject({
      classId: 'Duelist',
      ascendancyId: 'Master at Arms',
      variantOverrides: { 635: '19993' },
    });
    expect(state?.allocatedNodeIds).toContain('635');
  });
});

it('resolves gems and passives with the same display name by section', () => {
  const guide = parse('Ranger\nSkills\nWhirling Assault\nStaggering Palm\nLightning Rod\nApocalypse\nPassives\nLightning Rod');
  expect(guide.stages.flatMap(stage => stage.gems.map(g => g.id))).toEqual([
    'WhirlingAssaultPlayer', 'StaggeringPalmPlayer', 'LightningRodPlayer', 'ApocalypsePlayer',
  ]);
  expect(guide.passives.some(p => p.nameEn === 'Lightning Rod')).toBe(true);
  expect(guide.body).toContain('피뢰침');
});
