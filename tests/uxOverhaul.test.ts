import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildStateFromOfficialBuild,
  classifyDroppedOrPastedInput,
  extractAllUrlsFromText,
  extractFirstUrlFromText,
  extractGuideUrlHints,
  parseMaxrollPlannerJson,
  parseOfficialBuildJsonTolerant,
  safeKoreanFileName,
} from '../src/engine/universalImport';
import { extractEmbeddedBuildLinks, parseBuildGuide } from '../src/engine/guideImportEngine';
import { classifyAppraisalVerdict } from '../src/components/TradeAppraisalWorkbench';
import { normalizeComboFromEvent } from '../src/services/appShortcutManager';
import { isAllowedExternalUrl, isAllowedPoe2SiteUrl } from '../src/services/aiBridge';
import { normalizeDirectRawBuildUrl } from '../src/services/buildUrlImport';
import { searchCraftingReference } from '../src/views/CraftingReference';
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

  it('recognizes all 20+ PoE 2 build, planner, PoB, forum, and filter sites including chat-embedded URLs', () => {
    // Embedded URL extraction from Korean chat, Discord angle brackets, Markdown links
    expect(
      extractFirstUrlFromText('형 이거 1.0 스타터 빌드야 <https://mobalytics.gg/ko/poe-2/builds/spark-stormweaver>. 한번 봐봐!'),
    ).toBe('https://mobalytics.gg/ko/poe-2/builds/spark-stormweaver');
    expect(
      extractFirstUrlFromText('[와글 빌드](https://maxroll.gg/poe2/planner/abc12345#2)'),
    ).toBe('https://maxroll.gg/poe2/planner/abc12345#2');

    // Maxroll Planner direct API URL detection
    const planner = classifyDroppedOrPastedInput({ text: 'https://maxroll.gg/poe2/planner/zk9a10bc#2' });
    expect(planner.kind).toBe('maxroll_planner_url');
    expect(planner.hints?.plannerApiUrl).toBe('https://planners.maxroll.gg/profiles/load/poe2/zk9a10bc');

    // Direct raw build/PoB hosts
    for (const url of [
      'https://pobb.in/u/Waggle/AbCdEf12',
      'https://poe.ninja/poe2/pob/7a8b9c',
      'https://poe2.ninja/pob/7a8b9c',
      'https://pastebin.com/AbCdEf12',
      'https://pob.party/share/AbCdEf12',
      'https://pobarchives.com/build/AbCdEf12',
      'https://pob.cool/AbCdEf12',
      'https://raw.githubusercontent.com/user/repo/main/my.build',
    ]) {
      expect(classifyDroppedOrPastedInput({ text: url }).kind, url).toBe('pobb_or_share_url');
      expect(normalizeDirectRawBuildUrl(url), url).not.toBeNull();
    }

    // Expanded external guide/forum sites
    for (const [url, expectedHost] of [
      ['https://www.poe-vault.com/poe2/sorceress/stormweaver-spark', 'PoE-Vault'],
      ['https://www.icy-veins.com/poe-2/spark-stormweaver-build', 'Icy Veins'],
      ['https://poe2builds.cc/builds/spark-1-0', 'PoE2Builds'],
      ['https://poeplanner.com/poe2/AAAABg', 'PoE Planner'],
      ['https://poe2.inven.co.kr/dataninfo/skill/1234', 'PoE 2 인벤'],
      ['https://www.pathofexile.com/forum/view-thread/3612345', 'PoE 공식 포럼'],
    ] as const) {
      const hints = extractGuideUrlHints(url);
      expect(hints, url).not.toBeNull();
      expect(hints!.hostLabel, url).toBe(expectedHost);
      expect(classifyDroppedOrPastedInput({ text: url }).kind, url).toBe('external_guide_url');
    }

    // Filter sites
    expect(classifyDroppedOrPastedInput({ text: 'https://www.filterblade.xyz/?game=Poe2' }).kind).toBe(
      'external_filter_site',
    );
    expect(classifyDroppedOrPastedInput({ text: 'https://poe2filter.com/filters/strict' }).kind).toBe(
      'external_filter_site',
    );

    // Korean item header with BOM & multiline PoB code
    expect(
      classifyDroppedOrPastedInput({
        text: '\uFEFF아이템 희귀도: 희귀\n폭풍 단검\n--------\n물리 피해 80% 증가',
      }).kind,
    ).toBe('item_text');
    expect(
      classifyDroppedOrPastedInput({
        text: JSON.stringify({ name: 'TestChar', class: 'Ranger', level: 88, equipment: [], passives: {} }),
      }).kind,
    ).toBe('official_character_json');
  });

  it('extracts embedded PoB2/planner links and parses Mobalytics Apollo/RSC HTML + Korean Shadow guides', () => {
    const htmlWithEmbedded = `
      <html><body>
        <h1>Waggle Impale Infiltrator</h1>
        <p>PoB2 link: <a href="https://pobb.in/u/Waggle/Impale123">pobb.in</a></p>
        <p>Planner: https://maxroll.gg/poe2/planner/xyz98765#1</p>
      </body></html>
    `;
    const embedded = extractEmbeddedBuildLinks(htmlWithEmbedded);
    expect(embedded).toContain('https://pobb.in/u/Waggle/Impale123');
    expect(embedded).toContain('https://maxroll.gg/poe2/planner/xyz98765#1');

    const apolloHtml = `<html><head><title>Spark Guide</title></head><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          apolloState: {
            'Poe2Build:1': {
              title: '섀도우 인필트레이터 스타터',
              className: 'Shadow',
              ascendancyName: 'Infiltrator',
              buildVariants: [
                {
                  name: 'Level 1-30',
                  gemGroups: [{ activeSkill: 'Spark', supportGems: ['Rapid Casting I'] }],
                },
              ],
            },
          },
        },
      },
    })}</script></body></html>`;
    const parsedApollo = parseBuildGuide(apolloHtml, bundle, craftDb);
    expect(parsedApollo.classId).toBe('Shadow');
    expect(parsedApollo.stages.flatMap((s) => s.gems).length).toBeGreaterThan(0);

    const parsedPlanner = parseMaxrollPlannerJson(
      JSON.stringify({
        name: 'Maxroll Spark 1.0',
        data: JSON.stringify({
          class: 'Sorceress',
          ascendancy: 'Stormweaver',
          level: 85,
          passiveSelection: Object.keys(bundle.tree.nodes).slice(0, 3),
        }),
      }),
      'Maxroll Fallback',
    );
    expect(parsedPlanner).not.toBeNull();
    expect(parsedPlanner!.guide.name).toBe('Maxroll Spark 1.0');
    expect(parsedPlanner!.guide.class).toBe('Sorceress');
    const convertedPlanner = buildStateFromOfficialBuild(parsedPlanner!.guide, bundle);
    expect(convertedPlanner.state.classId).toBe('Sorceress');
    expect(convertedPlanner.matchedPassives).toBe(3);
  });

  it('keeps text-only level_intervals .build guides clean without leaking Sorceress starter skills or gear', () => {
    const officialRaw = readFileSync('docs/build-guides-1.0/02-smith-white-armour-scarred-forge.build', 'utf8');
    const parsed = parseOfficialBuildJsonTolerant(officialRaw, '02-smith-white-armour-scarred-forge.build')!;
    const converted = buildStateFromOfficialBuild(parsed.guide, bundle);
    expect(converted.isGuideOnly).toBe(true);
    expect(converted.intervalCount).toBeGreaterThan(0);
    expect(converted.state.classId).toBe('Warrior');
    // Must not contain Sorceress starter Spark/Arc skills or Attuned Wand gear
    expect(converted.state.skills.some((s) => s.activeSkillId === 'SparkPlayer')).toBe(false);
    expect(converted.state.gear.weapon.baseType).toBe('');
    expect(converted.state.notes).toContain('1~2막');
  });

  it('returns pending_price verdict instead of premature salvage when no price lookup has run', () => {
    const pending = classifyAppraisalVerdict({
      dpsDeltaPct: -2,
      ehpDeltaPct: 0,
      priceBand: null,
      uniqueRefEx: null,
      reforgeEligible: true,
    });
    expect(pending.verdict).toBe('pending_price');
    expect(pending.badgeLabelKo).toBe('시세 확인 필요');
  });

  it('matches focus shortcuts via physical key code on macOS Option+Shift and Korean IME', () => {
    expect(
      normalizeComboFromEvent({
        ctrlKey: false,
        altKey: true,
        shiftKey: true,
        metaKey: false,
        key: 'Å',
        code: 'KeyA',
      }),
    ).toBe('Alt+Shift+A');
  });

  it('does not let unrelated Next.js flight payloads override the rendered guide article', () => {
    const html = `
      <html><body>
        <script>self.__next_f.push([1,"0:{\\"nav\\":{\\"title\\":\\"Site Menu\\",\\"items\\":[\\"Home\\",\\"News\\",\\"Forum\\",\\"Shop\\",\\"Contact\\",\\"Privacy Policy\\"]}}"])</script>
        <article>
          <h1>Stormweaver Spark Endgame</h1>
          <p>Class: Sorceress / Stormweaver</p>
          <h2>Skills</h2>
          <p>Spark + Rapid Casting I</p>
          <h2>Gear</h2>
          <p>Helmet: Maximum Life</p>
        </article>
      </body></html>
    `;
    const parsed = parseBuildGuide(html, bundle, craftDb);
    expect(parsed.title).toContain('스톰위버');
    expect(parsed.title).not.toContain('Site Menu');
    expect(parsed.stages.flatMap((s) => s.gems).some((g) => g.nameEn === 'Spark')).toBe(true);
  });

  it('attaches an explicit warning when a very long guide is truncated', () => {
    const header = 'Stormweaver Spark Guide\nSkills\nSpark + Rapid Casting I\n';
    const filler = `${'Note line for long endgame walkthrough section.\n'.repeat(5600)}`;
    const parsed = parseBuildGuide(header + filler, bundle, craftDb);
    expect(parsed.warnings?.length).toBeGreaterThan(0);
    expect(parsed.warnings?.[0]).toContain('앞부분 일부');
  });

  it('v3: prioritizes PoE 2 build URLs over YouTube/sponsor links, strips Korean particles, and preserves balanced parentheses', () => {
    const ytDescription =
      '스폰서: https://sponsor.example.com/deal 영상: https://youtu.be/abc12345 빌드 링크: https://pobb.in/u/Mr.Waggle/AbCd1234는 꼭 보세요!';
    const all = extractAllUrlsFromText(ytDescription);
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(extractFirstUrlFromText(ytDescription)).toBe('https://pobb.in/u/Mr.Waggle/AbCd1234');
    expect(classifyDroppedOrPastedInput({ text: ytDescription }).kind).toBe('pobb_or_share_url');
    expect(normalizeDirectRawBuildUrl('https://pobb.in/u/Mr.Waggle/AbCd1234?utm=1')?.rawUrl).toBe(
      'https://pobb.in/u/Mr.Waggle/AbCd1234/raw',
    );
    expect(normalizeDirectRawBuildUrl('https://maxroll.gg/ko/poe2/pob/AbCd1234')?.rawUrl).toBe(
      'https://maxroll.gg/poe2/pob/AbCd1234',
    );
    expect(normalizeDirectRawBuildUrl('https://github.com/user/repo/blob/main/my.build')?.rawUrl).toBe(
      'https://raw.githubusercontent.com/user/repo/main/my.build',
    );

    // Preserves balanced parentheses in wiki/db URLs while stripping trailing CJK punctuation
    expect(extractFirstUrlFromText('보조 젬: https://poe2db.tw/us/Spark_(Support)。')).toBe(
      'https://poe2db.tw/us/Spark_(Support)',
    );
  });

  it('v3: classifies community & trade URLs with actionable Korean guides and supports new Inven/Mobalytics/PoEDB hosts', () => {
    for (const url of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://gall.dcinside.com/mgallery/board/view/?id=poe2&no=12345',
      'https://arca.live/b/poe2/12345678',
      'https://www.fmkorea.com/12345678',
      'https://www.reddit.com/r/PathOfExile2/comments/abc123/spark_guide/',
      'https://cafe.naver.com/poekorea/12345',
    ]) {
      const cls = classifyDroppedOrPastedInput({ text: url });
      expect(cls.kind, url).toBe('external_community_url');
      expect(cls.actionGuideKo, url).toBeTruthy();
    }

    for (const url of [
      'https://www.pathofexile.com/trade2/search/poe2/Standard',
      'https://poe2.kakaogames.com/trade/search/poe2/Standard',
      'https://poe2scout.com/economy/currency',
    ]) {
      const cls = classifyDroppedOrPastedInput({ text: url });
      expect(cls.kind, url).toBe('external_trade_url');
      expect(cls.actionGuideKo, url).toBeTruthy();
    }

    for (const url of [
      'https://app.mobalytics.gg/poe-2/builds/spark-stormweaver',
      'https://poe2.poedb.tw/kr/Spark',
      'https://www.inven.co.kr/board/poe2/6255/1234',
      'https://m.inven.co.kr/board/poe2/6255/1234',
    ]) {
      expect(classifyDroppedOrPastedInput({ text: url }).kind, url).toBe('external_guide_url');
    }

    // NeverSink comment-header .filter & short 희귀도: item header
    expect(
      classifyDroppedOrPastedInput({ text: 'Show # Tier 1 Currency\n\tClass == "Stackable Currency"\n\tSetFontSize 45' }).kind,
    ).toBe('loot_filter');
    expect(
      classifyDroppedOrPastedInput({ text: '희귀도: 희귀\n폭풍 단검\n--------\n물리 피해 80% 증가' }).kind,
    ).toBe('item_text');
  });

  it('v3: selects Maxroll Planner 1-based #2 profile and enforces strict vs community external URL boundaries', () => {
    const multiPlanner = parseMaxrollPlannerJson(
      JSON.stringify({
        name: 'Maxroll Multi Profile',
        data: JSON.stringify({
          profiles: [
            { name: 'Leveling', class: 'Sorceress', ascendancy: 'Stormweaver', level: 40, passiveSelection: [] },
            { name: 'Endgame', class: 'Shadow', ascendancy: 'Infiltrator', level: 92, passiveSelection: [] },
          ],
        }),
      }),
      'Fallback',
      '2',
    );
    expect(multiPlanner).not.toBeNull();
    expect(multiPlanner!.guide.class).toBe('Shadow');
    expect(multiPlanner!.guide.ascendancy).toBe('Infiltrator');

    // Strict AI/A2UI allowlist stays locked down while explicit PoE 2 site opener accepts PoE 2 community hosts
    expect(isAllowedExternalUrl('https://mobalytics.gg/ko/poe-2/builds/spark')).toBe(false);
    expect(isAllowedPoe2SiteUrl('https://mobalytics.gg/ko/poe-2/builds/spark')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://www.inven.co.kr/board/poe2/6255/1234')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://evil.example.com/poe2')).toBe(false);
    expect(isAllowedPoe2SiteUrl('https://poe.game.daum.net/trade2')).toBe(false);

    // CraftingReference Korean alias search finds results across alloy (정신력/소환수) & emotion (이동 속도/쿨다운)
    expect(searchCraftingReference('alloy', '', '정신력').length).toBeGreaterThan(0);
    expect(searchCraftingReference('alloy', '', '소환수').length).toBeGreaterThan(0);
    expect(searchCraftingReference('emotion', '', '이동 속도').length).toBeGreaterThan(0);
    expect(searchCraftingReference('emotion', '', '쿨다운').length).toBeGreaterThan(0);
  });
});
