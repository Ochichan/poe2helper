import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildStateFromOfficialBuild,
  classifyDroppedOrPastedInput,
  extractGuideUrlHints,
  parseOfficialBuildJsonTolerant,
  safeKoreanFileName,
} from '../src/engine/universalImport';
import { parseBuildGuide } from '../src/engine/guideImportEngine';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

const data = (name: string) => JSON.parse(readFileSync(`public/data/poe2-${name}.json`, 'utf8'));
const bundle: LoadedPob2Bundle = { tree: data('tree-1-0'), gems: data('gems'), socketables: data('socketables') };
const craftDb = data('craft-db');

const USER_MOBALYTICS_KO_URL =
  'https://mobalytics.gg/ko/poe-2/builds/waggle-impale-daggers-infiltrator?weaponSet=set1&ws-ngf5-f7d82102-7e77-4a44-ad24-33b67e8ae7bf=activeVariantId%2Cdefault-variant';

describe('Non-technical gamer UX overhaul — universal import & Korean guide parsing', () => {
  it('extracts localized Mobalytics /ko/ URL hints including weaponSet and activeVariantId', () => {
    const hints = extractGuideUrlHints(USER_MOBALYTICS_KO_URL);
    expect(hints).not.toBeNull();
    expect(hints).toMatchObject({
      isSupportedGuideUrl: true,
      hostLabel: 'Mobalytics',
      normalizedUrl: 'https://mobalytics.gg/ko/poe-2/builds/waggle-impale-daggers-infiltrator',
      weaponSet: 1,
      variantId: 'default-variant',
      slugTitle: 'Waggle Impale Daggers Infiltrator',
    });

    expect(extractGuideUrlHints('maxroll.gg/poe2/build-guides/spark-stormweaver?variant=endgame')).toMatchObject({
      hostLabel: 'Maxroll',
      variantId: 'endgame',
      slugTitle: 'Spark Stormweaver',
    });
    expect(extractGuideUrlHints('https://poe.ninja/poe2/builds/conquerors/character/test')).toMatchObject({
      hostLabel: 'poe.ninja',
    });
    expect(extractGuideUrlHints('https://poe2.ninja/builds/conquerors')).toMatchObject({
      hostLabel: 'poe2.ninja',
    });
    expect(extractGuideUrlHints('https://poe2db.tw/kr/Spark')).toMatchObject({
      hostLabel: 'PoE2DB',
    });
    expect(extractGuideUrlHints('https://poe2.ninja/api/internal')).toBeNull();
    expect(extractGuideUrlHints('https://poe2db.tw/admin/status')).toBeNull();
    expect(extractGuideUrlHints('https://example.com/not-poe2')).toBeNull();
  });

  it('classifies dropped files and pasted text accurately without asking technical format questions', () => {
    expect(classifyDroppedOrPastedInput({ text: USER_MOBALYTICS_KO_URL })).toMatchObject({
      kind: 'external_guide_url',
      labelKo: 'Mobalytics 빌드 링크',
    });
    expect(classifyDroppedOrPastedInput({ text: 'https://pobb.in/AbCdEf123456' }).kind).toBe('pobb_or_share_url');
    expect(classifyDroppedOrPastedInput({ text: '{}', fileName: 'my-char.build' }).kind).toBe('official_build');
    expect(classifyDroppedOrPastedInput({ text: '<PathOfBuilding/>', fileName: 'export.xml' }).kind).toBe('pob2_code_or_xml');
    expect(classifyDroppedOrPastedInput({ text: 'WLP2:abc', fileName: 'saved.wlp2' }).kind).toBe('pob2_code_or_xml');
    expect(classifyDroppedOrPastedInput({ text: 'Show\n  BaseType "Divine Orb"', fileName: 'strict.filter' }).kind).toBe('loot_filter');
    expect(
      classifyDroppedOrPastedInput({
        text: '아이템 종류: 마법봉\n희귀도: 희귀\n폭풍 지배자\n--------\n주문 피해 90% 증가',
      }).kind,
    ).toBe('item_text');
    expect(
      classifyDroppedOrPastedInput({
        text: JSON.stringify({ character: { name: 'Tester', class: 'Warrior', level: 85 } }),
      }).kind,
    ).toBe('official_character_json');
  });

  it('tolerantly parses strict GGG .build files and third-party messy .build exports', () => {
    const officialRaw = readFileSync('docs/build-guides-1.0/01-shaman-empty-charm-reactor.build', 'utf8');
    const officialParsed = parseOfficialBuildJsonTolerant(officialRaw, '01-shaman-empty-charm-reactor.build');
    expect(officialParsed).not.toBeNull();
    expect(officialParsed!.warnings).toHaveLength(0);
    expect(officialParsed!.guide.name.length).toBeGreaterThan(0);

    // Messy third-party export: UTF-8 BOM, trailing comma, missing name, custom keys, 1 bad passive entry
    const messyRaw = `\uFEFF{
      "ascendancy": "Shadow2",
      "class": "Shadow",
      "passives": [
        { "nodeId": "440", "weaponSet": 1 },
        { "bad": true },
        "65",
      ],
      "skills": [
        { "gem_id": "Metadata/Items/Gems/SkillGemSpark", "supports": ["Metadata/Items/Gems/SupportGemArcaneTempo"] },
      ],
      "inventory_slots": [
        { "slot": "Weapon", "additional_text": "Physical Dagger" },
      ],
    }`;
    const messyParsed = parseOfficialBuildJsonTolerant(messyRaw, 'waggle-infiltrator.build');
    expect(messyParsed).not.toBeNull();
    expect(messyParsed!.guide.name).toBe('waggle-infiltrator');
    expect(messyParsed!.guide.ascendancy).toBe('Shadow2');
    expect(messyParsed!.guide.passives).toHaveLength(2);
    expect(messyParsed!.guide.skills).toHaveLength(1);
    expect(messyParsed!.warnings.length).toBeGreaterThan(0);
  });

  it('converts an imported .build guide directly into a playable Pob2BuildState', () => {
    const officialRaw = readFileSync('docs/build-guides-1.0/01-shaman-empty-charm-reactor.build', 'utf8');
    const parsed = parseOfficialBuildJsonTolerant(officialRaw, '01-shaman-empty-charm-reactor.build')!;
    const converted = buildStateFromOfficialBuild(parsed.guide, bundle);
    expect(converted.state.buildName).toBe(parsed.guide.name);
    expect(converted.state.classId).toBe('Druid');
    expect(converted.state.ascendancyId).toBe('Shaman');
    expect(converted.state.patchMode).toBe('1.0');
    expect(converted.state.allocatedNodeIds.length).toBeGreaterThan(0);

    // Also verify a .build file containing explicit passive IDs and skill gems maps them cleanly.
    const someNodeIds = Object.keys(bundle.tree.nodes).slice(0, 5);
    const richBuild = parseOfficialBuildJsonTolerant(
      JSON.stringify({
        name: '테스트 번개 빌드',
        class: 'Sorceress',
        ascendancy: 'Sorceress1',
        passives: someNodeIds,
        skills: [
          {
            id: bundle.gems.activeSkills[0].id,
            support_skills: [bundle.gems.supportGems[0].id],
          },
        ],
      }),
    )!;
    const richConverted = buildStateFromOfficialBuild(richBuild.guide, bundle);
    expect(richConverted.matchedPassives).toBe(someNodeIds.length);
    expect(richConverted.matchedSkills).toBe(1);
    expect(richConverted.state.allocatedNodeIds).toEqual(expect.arrayContaining(someNodeIds));
  });

  it('parses Korean localized Mobalytics-style guide headings into build sections', () => {
    const koGuide = `
임페일 단검 인필트레이터 (섀도우)
스킬
Spark - Arcane Tempo
장비
무기: Attuned Wand
투구: Kamasan Tiara
`;
    const parsed = parseBuildGuide(koGuide, bundle, craftDb);
    expect(parsed.stages.length).toBeGreaterThan(0);
    expect(parsed.stages[0].gems.length).toBeGreaterThan(0);
  });

  it('preserves Korean characters in exported filenames while stripping OS-forbidden characters', () => {
    expect(safeKoreanFileName('번개 화살 데드아이 (1.0)', 'build')).toBe('번개-화살-데드아이-(1.0).build');
    expect(safeKoreanFileName('  내/빌드:테스트*?<>|  ', 'build')).toBe('내-빌드-테스트.build');
    expect(safeKoreanFileName('///', 'wlp2')).toBe('wraeclast-build.wlp2');
  });
});
