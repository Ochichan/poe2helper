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
  resolveOfficialBuildTreeVersion,
  safeKoreanFileName,
} from '../src/engine/universalImport';
import { isEmptyGearSlot } from '../src/engine/pobItemText';
import { extractEmbeddedBuildLinks, parseBuildGuide } from '../src/engine/guideImportEngine';
import { classifyAppraisalVerdict } from '../src/components/TradeAppraisalWorkbench';
import { formatBatchImportSummary } from '../src/components/UniversalImportModal';
import { normalizeComboFromEvent } from '../src/services/appShortcutManager';
import { isAllowedExternalUrl, isAllowedPoe2SiteUrl } from '../src/services/aiBridge';
import { normalizeDirectRawBuildUrl } from '../src/services/buildUrlImport';
import { detectPoe1PobInput, isPoe1PobXml } from '../src/engine/pob2XmlCodec';
import { computeMapRunAnalytics } from '../src/engine/mapRunAnalytics';
import { simulatePartySynergy } from '../src/engine/partyPobSim';
import { runAiTurn } from '../src/ai/orchestrator';
import { buildIncompleteBuildShortlist } from '../src/engine/listingVerification';
import { shopIntent } from '../src/ai/shopTool';
import { DEFAULT_AI_SETTINGS } from '../src/types/ai';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { searchCraftingReference } from '../src/views/CraftingReference';
import { buildPoe2Regex, formatImportedCustomToken } from '../src/engine/regexEngine';
import { compressOptionTokens, importExternalRegex } from '../src/engine/regexCompressor';
import { REGEX_OPTIONS } from '../src/data/regexData';
import { STAT_WEIGHT_PROBES } from '../src/engine/buildTradeEngine';
import { calculateDeterministicCraftOdds, inferCraftTargetsFromItemText } from '../src/engine/craftProbability';
import { parseDumpLootText } from '../src/engine/dumpLootParser';
import { parseWaystoneOrTablet } from '../src/engine/waystoneTabletParser';
import { KR_EN_MOD_BRIDGE } from '../src/data/squadData';
import { shopStats } from '../src/engine/shopPlan';
import { evaluateFilterAst } from '../src/engine/filterAst';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import { injectBuildAwareFilterRules } from '../src/engine/filterBuildRules';
import { applyMarketTiering } from '../src/engine/filterMarketTiering';
import { createPoe2FilterPreset } from '../src/engine/filterPresets10';
import { extractCodeFromFetchedPayload } from '../src/services/buildUrlImport';
import { parsePoe2Filter, serializePoe2Filter } from '../src/engine/filterParser';
import { parsePublicShareUrl } from '../src/services/buildUrlImport';
import { isUnconfiguredDefaultLocalServer } from '../src/services/serverReachability';
import { buildCreatorPublishPackage } from '../src/engine/guidePublishPackage';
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

  it('keeps passive-only .build imports source-faithful without demo skills, gear, or title-based patch guessing', () => {
    for (const ascendancy of ['Sorceress1', 'Ranger1']) {
      const parsed = parseOfficialBuildJsonTolerant(JSON.stringify({
        name: '1.0 Just a passive',
        version: '1.0',
        ascendancy,
        passives: ['lightning14'],
      }))!;
      const resolution = resolveOfficialBuildTreeVersion(parsed.guide, '0_5');
      expect(resolution).toMatchObject({ version: '0_5', ambiguous: true });

      const converted = buildStateFromOfficialBuild(parsed.guide, bundle);
      expect(converted.state.skills).toEqual([]);
      expect(converted.state.activeSkillSetupId).toBe('');
      expect(Object.values(converted.state.gear).every(isEmptyGearSlot)).toBe(true);
      expect(converted.matchedSkills).toBe(0);
      expect(converted.matchedUniques).toBe(0);

      const skeleton = buildStateFromOfficialBuild(parsed.guide, null).state;
      expect(skeleton.allocatedNodeIds).toEqual([]);
      expect(skeleton.skills).toEqual([]);
      expect(Object.values(skeleton.gear).every(isEmptyGearSlot)).toBe(true);
    }
  });

  it('reports every successful, failed, and unprocessed batch file by name', () => {
    expect(formatBatchImportSummary(
      ['one.build', 'two.wlp2'],
      [{ name: 'broken.json', error: '공식 캐릭터 JSON은 4MB 이하' }],
      ['later.xml'],
    )).toBe(
      '2개 성공 · 1개 실패 · 1개 미처리 · 성공 목록: one.build, two.wlp2 · 실패 목록: broken.json — 공식 캐릭터 JSON은 4MB 이하 · 미처리 목록: later.xml',
    );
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
      'https://maxroll.gg/poe2/api/pob/AbCd1234',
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
            { name: 'Leveling', class: 'Sorceress', ascendancy: 'Stormweaver', level: 40, passiveSelection: ['101'] },
            { name: 'Endgame', class: 'Shadow', ascendancy: 'Infiltrator', level: 92, passiveSelection: ['202'] },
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

  it('v4: expands PoE 2 site coverage, Gist raw rules, Korean poe.ninja URLs, PoE 1 detection, and article-scoped link extraction', async () => {
    // Gist URL normalization & strict typed-file / 3-segment raw allowlist
    const gistId = '0123456789abcdef0123456789abcdef';
    expect(normalizeDirectRawBuildUrl(`https://gist.github.com/waggle/${gistId}`)?.rawUrl).toBe(
      `https://gist.githubusercontent.com/waggle/${gistId}/raw`,
    );
    expect(normalizeDirectRawBuildUrl(`https://gist.githubusercontent.com/waggle/${gistId}/raw`)?.rawUrl).toBe(
      `https://gist.githubusercontent.com/waggle/${gistId}/raw`,
    );
    expect(normalizeDirectRawBuildUrl(`https://gist.githubusercontent.com/waggle/${gistId}/raw/rev1/char.build`)?.rawUrl).toBe(
      `https://gist.githubusercontent.com/waggle/${gistId}/raw/rev1/char.build`,
    );
    expect(normalizeDirectRawBuildUrl(`https://gist.githubusercontent.com/user/id/raw/file.txt`)).toBeNull();
    expect(normalizeDirectRawBuildUrl('https://maxroll.gg/poe2/api/pob/abc12345')?.rawUrl).toBe(
      'https://maxroll.gg/poe2/api/pob/abc12345',
    );

    // Korean Hangul character URLs on poe.ninja & mobalytics are preserved, plus query on poe.ninja API
    expect(extractFirstUrlFromText('내 캐릭: https://poe.ninja/poe2/builds/conquerors/character/오치/번개화살')).toBe(
      'https://poe.ninja/poe2/builds/conquerors/character/오치/번개화살',
    );
    expect(extractGuideUrlHints('https://poe.ninja/poe2/api/builds/pob?id=abc123')?.normalizedUrl).toContain('?id=abc123');

    // New community/guide/wiki/migration URL classifications
    expect(classifyDroppedOrPastedInput({ text: 'https://www.poe2wiki.net/wiki/Spirit' }).kind).toBe('external_guide_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://blog.naver.com/poe2kr/22334455' }).kind).toBe('external_community_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://poe2guide.tistory.com/42' }).kind).toBe('external_community_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://chzzk.naver.com/live/abcdef1234' }).kind).toBe('external_community_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://www.sooplive.co.kr/station/test' }).kind).toBe('external_community_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://www.twitch.tv/waggle' }).kind).toBe('external_community_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://discord.gg/pathofexile' }).kind).toBe('external_community_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://poe.game.daum.net/trade2/search/poe2/Standard' }).actionGuideKo).toContain(
      'poe.kakaogames.com',
    );

    // Site opener allowlist parity
    expect(isAllowedPoe2SiteUrl('https://www.poe2wiki.net/wiki/Spirit')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://poe2guide.tistory.com/42')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://nested.sub.tistory.com/42')).toBe(false);
    expect(isAllowedPoe2SiteUrl('https://chzzk.naver.com/live/abcdef')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://www.pathofexile2.com/trade2/search/poe2/Standard')).toBe(true);

    // PoE 1 XML detection blocks PoE 1 builds without breaking legacy PoE 2 XML
    const poe1Xml = '<PathOfBuilding><Build targetVersion="3_0" className="Templar" level="95"/><Tree><Spec treeVersion="3_25"/></Tree></PathOfBuilding>';
    expect(isPoe1PobXml(poe1Xml)).toBe(true);
    expect(await detectPoe1PobInput(poe1Xml)).toBe(true);
    const legacyPoe2Xml = '<PathOfBuilding><Build targetVersion="0_1" className="Sorceress" ascendClassName="Stormweaver" level="80"/></PathOfBuilding>';
    expect(isPoe1PobXml(legacyPoe2Xml)).toBe(false);
    expect(await detectPoe1PobInput(legacyPoe2Xml)).toBe(false);

    // Embedded link extraction stays inside <article> and ignores comment hijack links
    const commentHijackHtml = `
      <html><body>
        <article>
          <h1>Real Guide</h1>
          <p>Official PoB: https://pobb.in/u/Author/RealBuild12</p>
          <p>Gist File: https://gist.githubusercontent.com/waggle/${gistId}/raw/rev1/char.build</p>
        </article>
        <section class="comments">
          <p>Check my build instead: https://pobb.in/u/Troll/Hijack999</p>
        </section>
      </body></html>
    `;
    const extracted = extractEmbeddedBuildLinks(commentHijackHtml);
    expect(extracted).toContain('https://pobb.in/u/Author/RealBuild12');
    expect(extracted).toContain(`https://gist.githubusercontent.com/waggle/${gistId}/raw/rev1/char.build`);
    expect(extracted).not.toContain('https://pobb.in/u/Troll/Hijack999');

    // Resolves previously missing ascendancy IDs cleanly (Disciple of Varashta / Martial Artist / etc.)
    const varashtaGuide = parseOfficialBuildJsonTolerant(
      JSON.stringify({ name: '바라쉬타 테스트', class: 'Sorceress', ascendancy: 'Disciple of Varashta', passives: [] }),
    )!;
    expect(buildStateFromOfficialBuild(varashtaGuide.guide, bundle).state.ascendancyId).toBe('Disciple of Varashta');
  });

  it('v4: prevents 0-duration map runs from exploding hourly profit and fixes Purity per-element res & 0-spirit budget', () => {
    const analytics = computeMapRunAnalytics([
      {
        id: 'timed-1',
        zone: '사바나',
        tier: 15,
        startedAt: '2026-12-15T10:00:00Z',
        durationSec: 180,
        hideoutBeforeSec: 20,
        deaths: 0,
        completed: true,
        costs: [{ id: 'c1', kind: 'waystone', name: '경로석', quantity: 1, unitPriceEx: 10, priceSource: 'manual' }],
        loot: [{ id: 'l1', name: '엑잘', quantity: 1, snapshotUnitPriceEx: 40, currentUnitPriceEx: null, soldTotalEx: null }],
      },
      {
        id: 'manual-untimed',
        zone: '수동 장부',
        tier: 15,
        startedAt: '2026-12-15T10:05:00Z',
        durationSec: 0,
        hideoutBeforeSec: 0,
        deaths: 0,
        completed: true,
        costs: [],
        loot: [{ id: 'l2', name: '보스 드롭', quantity: 1, snapshotUnitPriceEx: 100, currentUnitPriceEx: null, soldTotalEx: null }],
      },
    ]);
    // Hourly profit and avgDurationSec must be derived only from timed runs (30 Ex / 200s = 540 Ex/hr, avg 200s)
    expect(analytics.rawNetEx).toBe(130);
    expect(analytics.rawExPerHour).toBeLessThan(2000);
    expect(analytics.rawExPerHour).toBeGreaterThan(400);
    expect(analytics.strategies[0].avgDurationSec).toBe(200);

    // Partial single-element Purity must NOT inflate all-element aggregate resistance
    const fireOnlySim = simulatePartySynergy({
      soloDps: 100000,
      soloEhp: 25000,
      soloMaxHit: 8000,
      members: [
        { id: 'm1', name: '오라봇', role: 'aurabot', spiritBudget: 100, buffIds: ['sceptre-purity-fire'] },
      ],
    });
    expect(fireOnlySim.allyFireResBonusPct).toBe(28);
    expect(fireOnlySim.allyColdResBonusPct).toBe(0);
    expect(fireOnlySim.allyLightningResBonusPct).toBe(0);
    expect(fireOnlySim.allyEleResBonusPct).toBe(0);

    // Budgeted weapon-set passive prompts must NOT be swallowed by equipment shopIntent
    expect(shopIntent('200엑잘 예산으로 무기 세트 2 패시브 최적화해줘')).toBeNull();
    expect(shopIntent('5디바인으로 무기 맞춰줘')).toMatchObject({ amount: 5, currency: 'Div', slot: 'weapon' });

    // Per-element Purity resist bonus should not sum Fire+Cold+Lightning into one shared +84% eleResBonus
    const sim = simulatePartySynergy({
      soloDps: 100000,
      soloEhp: 25000,
      soloMaxHit: 8000,
      members: [
        {
          id: 'm1',
          name: '오라봇',
          role: 'aurabot',
          spiritBudget: 0,
          buffIds: ['sceptre-purity-fire', 'sceptre-purity-ice', 'sceptre-purity-lightning', 'curse-flammability'],
        },
        {
          id: 'm2',
          name: '딜러',
          role: 'carry',
          spiritBudget: 100,
          buffIds: [],
        },
      ],
    });
    expect(sim.allyFireResBonusPct).toBe(28);
    expect(sim.allyColdResBonusPct).toBe(28);
    expect(sim.allyLightningResBonusPct).toBe(28);
    expect(sim.allyEleResBonusPct).toBe(28);
    expect(sim.conflicts.some((c) => c.kind === 'spirit_overflow')).toBe(true);
  });

  it('v4: AI coach shopIntent updates the live bubble and answers beginner questions without a paid API key', async () => {
    const pob2State = createAppStartupPob2State();
    const fakeStore = {
      pob2State,
      pob2Bundle: bundle,
      pob2Report: null,
      pobPrecise: { view: { available: false, state: 'idle', outputs: null, stale: false, runtime: null, loadWarnings: [] } },
      aiSettings: { provider: 'local_coach', model: 'poe2-local-coach', temperature: 0.2 },
      aiProposals: [],
      selectedLeague: 'Conquerors of Wraeclast',
      activeItemText: '',
      marketRates: {
        league: 'Conquerors of Wraeclast',
        source: 'test',
        updatedAt: '2026-12-12T00:00:00Z',
        isLive: true,
        items: [{ id: 'divine', nameKo: '디바인 오브', nameEn: 'Divine Orb', priceEx: 112, change24h: 0, volumeLevel: '높음', trend: [112], category: 'currency' }],
      },
      savedListings: [],
      cheatSheets: [],
      deathLogs: [],
      campaignSteps: [],
      mapRuns: [],
      pushToast: () => {},
    } as unknown as Parameters<typeof runAiTurn>[0]['store'];

    const localSettings = { ...DEFAULT_AI_SETTINGS };

    let streamedShopText = '';
    const shopResult = await runAiTurn({
      store: fakeStore,
      settings: localSettings,
      history: [],
      userText: '5디바인으로 무기 맞춰줘',
      onUpdate: (partial) => {
        if (partial.content) streamedShopText = partial.content;
      },
      onRegisterProposal: () => {},
    });
    expect(shopResult.content.length).toBeGreaterThan(10);
    expect(streamedShopText).toBe(shopResult.content);

    const respecResult = await runAiTurn({
      store: fakeStore,
      settings: localSettings,
      history: [],
      userText: '패시브 초기화 골드 어디서 해?',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(respecResult.content).toContain('골드');
    expect(respecResult.content).toContain('후드 쓴 자');

    const ascendResult = await runAiTurn({
      store: fakeStore,
      settings: localSettings,
      history: [],
      userText: '전직 시련 8포인트 어떻게 얻어?',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(ascendResult.content).toContain('세케마');
  });

  it('v5: enforces payload-over-URL priority, blocks /b/ false positives, supports eN... PoB2 codes, apostrophe URLs, and 15+ new PoE2 sites', () => {
    // P0-6: .filter and .build payloads with embedded external URLs must stay loot_filter / official_build_json
    const filterWithSource = '# Source: https://www.filterblade.xyz/\nShow\n  BaseType == "Divine Orb"\n  SetFontSize 45';
    expect(classifyDroppedOrPastedInput({ text: filterWithSource }).kind).toBe('loot_filter');

    const buildJsonWithLink = JSON.stringify({
      name: 'Waggle Infiltrator',
      class: 'Shadow',
      ascendancy: 'Infiltrator',
      link: 'https://mobalytics.gg/poe-2/builds/waggle-impale',
      passives: [],
    });
    expect(classifyDroppedOrPastedInput({ text: buildJsonWithLink }).kind).toBe('official_build');

    // P0-7: External hosts containing /b/<id> must NOT be hijacked as Wraeclast public share links
    expect(parsePublicShareUrl('https://maxroll.gg/poe2/b/abc12345')).toBeNull();
    expect(parsePublicShareUrl('https://mobalytics.gg/poe-2/b/abc12345')).toBeNull();
    expect(parsePublicShareUrl('https://wraeclast.example.com/b/abc12345')).toMatchObject({
      shareId: 'abc12345',
    });

    // P0-9: zlib-default eN... PoB2 codes and embedded eN... codes are recognized
    const fakeEnCode = `eN${'A'.repeat(90)}`;
    expect(classifyDroppedOrPastedInput({ text: fakeEnCode }).kind).toBe('pob2_code_or_xml');
    expect(classifyDroppedOrPastedInput({ text: `빌드 코드: ${fakeEnCode}` }).kind).toBe('pob2_code_or_xml');

    // P0-10: URLs with internal apostrophes and standalone single-token URLs are preserved cleanly
    expect(extractFirstUrlFromText("https://www.poe2wiki.net/wiki/Sniper's_Mark")).toBe(
      "https://www.poe2wiki.net/wiki/Sniper's_Mark",
    );
    expect(extractAllUrlsFromText('https://poe2db.tw/kr/Spark')).toEqual(['https://poe2db.tw/kr/Spark']);

    // P0-8 & P1-3 & P1-4: Expanded site allowlists & raw build URLs
    expect(isAllowedPoe2SiteUrl('https://pathofexile2.com/community/post/1420')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://pathofexile2.com/trade')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://poe2.kakaogames.com/trade')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://raiddex.com/poe2')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://data.exiledata.dev/poe2')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://karuipolska.pl/poe2')).toBe(true);
    expect(isAllowedExternalUrl('https://pathofexile2.com/api/trade/search/poe2/Standard')).toBe(false);
    expect(isAllowedPoe2SiteUrl('https://pathofexile2.com/api/trade/search/poe2/Standard')).toBe(false);
    expect(isAllowedExternalUrl('https://poe.game.daum.net/trade2/search/poe2/Standard')).toBe(false);
    expect(isAllowedPoe2SiteUrl('https://poe.game.daum.net/trade2/search/poe2/Standard')).toBe(false);

    expect(isAllowedPoe2SiteUrl('https://bbs.ruliweb.com/game/86738')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://rentry.co/poe2spark')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://www.craftofexile.com/?game=poe2')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://pob.gg/abc12345')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://poe2build.com/builds/spark')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://poe2.app/builds/spark')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://m.chzzk.naver.com/live/abcdef')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://play.sooplive.co.kr/test/123')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://www.arca.live/b/poe2/12345')).toBe(true);

    expect(normalizeDirectRawBuildUrl('https://rentry.co/poe2spark')?.rawUrl).toBe('https://rentry.co/poe2spark/raw');
    expect(normalizeDirectRawBuildUrl('https://pob.gg/abc12345')).toMatchObject({
      rawUrl: 'https://pob.gg/abc12345/raw',
      fallbackUrl: 'https://pob.gg/abc12345',
    });
    expect(normalizeDirectRawBuildUrl('https://maxroll.gg/poe2/pob/abc12345')).toMatchObject({
      rawUrl: 'https://maxroll.gg/poe2/api/pob/abc12345',
      fallbackUrl: 'https://maxroll.gg/poe2/pob/abc12345',
    });
    expect(normalizeDirectRawBuildUrl('https://maxroll.gg/poe2/api/pob/abc12345')).toMatchObject({
      rawUrl: 'https://maxroll.gg/poe2/api/pob/abc12345',
      fallbackUrl: 'https://maxroll.gg/poe2/pob/abc12345',
    });

    expect(classifyDroppedOrPastedInput({ text: 'https://poe.kakaogames.com/forum/view-thread/12345' }).kind).toBe('external_guide_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://bbs.ruliweb.com/game/86738/read/9412345' }).kind).toBe('external_community_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://poe.ninja/poe2/economy/conquerors/currency' }).kind).toBe('external_trade_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://poe.ninja/poe2/builds/conquerors/character/test/char' }).kind).toBe('external_guide_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://maxroll.gg/poe2/passive-tree/abcd1234' }).kind).toBe('maxroll_planner_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://poe2build.com/builds/spark-10' }).kind).toBe('external_guide_url');

    // P2-4: Spiritwalker maps to Huntress and UUID slugs are not used as titles
    const spiritGuide = parseOfficialBuildJsonTolerant(
      JSON.stringify({ name: 'Spiritwalker Test', class: 'Spiritwalker', ascendancy: 'Amazon', passives: [] }),
    )!;
    expect(buildStateFromOfficialBuild(spiritGuide.guide, bundle).state.classId).toBe('Huntress');
    expect(extractGuideUrlHints('https://mobalytics.gg/poe-2/builds/123e4567-e89b-12d3-a456-426614174000')?.slugTitle).toBeUndefined();
  });

  it('v5: fixes appraisal withheld verdict, 1-9% threshold regex precedence, external filter core-base injection, slang shopIntent, and per-element max res', () => {
    // P0-12: Withheld price estimation must NOT be misclassified as reforge_candidate
    expect(
      classifyAppraisalVerdict({
        dpsDeltaPct: 0,
        ehpDeltaPct: 0,
        priceBand: {
          count: 1,
          pricedCount: 1,
          securableCount: 0,
          securableRatio: 0,
          medianAgeMinutes: 5,
          minEx: 2,
          p25Ex: 2,
          medianEx: 2,
          p75Ex: 2,
          confidence: 'withheld',
        },
        reforgeEligible: true,
      }).verdict,
    ).toBe('pending_price');

    // P0-19: Single-digit threshold regex (1..9%) must wrap alternation in parentheses
    const rx = buildPoe2Regex({
      mode: 'waystone',
      clientLang: 'ko',
      selectedIds: [],
      minPackSize: 5,
      minRarity: 0,
      minWaystoneDrop: 0,
      customInclude: '',
      customExclude: '',
      compact: true,
    });
    expect(rx.regex).toBe('"무리 규모.*([5-9]|\\d{2,})%"');
    const expr = rx.regex.slice(1, -1);
    expect(new RegExp(expr, 'i').test('몬스터 무리 규모: +7%')).toBe(true);
    expect(new RegExp(expr, 'i').test('몬스터 무리 규모: +3%\n아이템 희귀도: +50%')).toBe(false);

    // P0-20: Injecting build-aware rules into an imported external .filter creates build-core-bases
    const extDoc = parsePoe2Filter('Show\n  BaseType == "Divine Orb"\n  SetFontSize 45', 'NeverSink');
    const pob2State = createAppStartupPob2State();
    const injected = injectBuildAwareFilterRules(extDoc, { state: pob2State });
    const coreRule = injected.rules.find((r) => r.id === 'build-core-bases');
    expect(coreRule).toBeDefined();
    expect(coreRule?.action).toBe('Show');
    expect(coreRule?.enabled).toBe(true);
    expect(coreRule?.conditions.baseTypes?.values.length).toBeGreaterThan(0);

    // P1-16: Korean trading slang (디바 / 딥 / 엑) recognized in shopIntent
    expect(shopIntent('3디바로 활 추천해줘')).toMatchObject({ amount: 3, currency: 'Div' });
    expect(shopIntent('50엑으로 투구 사려는데')).toMatchObject({ amount: 50, currency: 'Ex', slot: 'helmet' });

    // P1-28: Per-element max res exposed accurately
    const fireOnly = simulatePartySynergy({
      soloDps: 100000,
      soloEhp: 25000,
      soloMaxHit: 8000,
      members: [{ id: 'm1', name: '오라봇', role: 'aurabot', spiritBudget: 100, buffIds: ['sceptre-purity-fire'] }],
    });
    expect(fireOnly.allyFireMaxResBonusPct).toBe(3);
    expect(fireOnly.allyColdMaxResBonusPct).toBe(0);
    expect(fireOnly.allyLightningMaxResBonusPct).toBe(0);

    // PR #88 Bugbot fixes: incomplete-build shortlist respects MAX_PRECISE_CANDIDATES (6),
    // excludes dropped/unprepared listing IDs, omits empty baseline, and preserves singles + original picks.
    const mkCandidate = (id: string, slotId: 'helmet' | 'boots' | 'gloves' | 'belt' | 'ring_1' | 'amulet', priceEx: number) => ({
      id,
      slotId,
      priceEx,
      league: 'Conquerors',
      observedAt: '2026-12-16T00:00:00Z',
      rawText: `Item Class: Gloves\nRarity: Rare\nItem ${id}`,
    });
    const preparedListings = [
      mkCandidate('p1', 'helmet', 10),
      mkCandidate('p2', 'boots', 15),
      mkCandidate('p3', 'gloves', 20),
      mkCandidate('p4', 'belt', 25),
      mkCandidate('p5', 'ring_1', 30),
      mkCandidate('p6', 'amulet', 35),
    ];
    const zeroMetrics = { dps: 0, ehp: 0, eleResPct: 0, chaosResPct: 0, freeSpirit: 0 };
    const seeded = buildIncompleteBuildShortlist({
      preparedListings,
      partialCombinations: [
        // Contains an excluded ID ('excluded_99') — must be dropped!
        { picks: [{ slotId: 'helmet', listingId: 'excluded_99' }, { slotId: 'boots', listingId: 'p2' }], costEx: 25 },
        { picks: [{ slotId: 'helmet', listingId: 'p1' }, { slotId: 'boots', listingId: 'p2' }], costEx: 25 },
        { picks: [{ slotId: 'gloves', listingId: 'p3' }, { slotId: 'belt', listingId: 'p4' }], costEx: 45 },
        { picks: [{ slotId: 'ring_1', listingId: 'p5' }, { slotId: 'amulet', listingId: 'p6' }], costEx: 65 },
        { picks: [{ slotId: 'helmet', listingId: 'p1' }, { slotId: 'gloves', listingId: 'p3' }], costEx: 30 },
        { picks: [{ slotId: 'boots', listingId: 'p2' }, { slotId: 'belt', listingId: 'p4' }], costEx: 40 },
        { picks: [{ slotId: 'gloves', listingId: 'p3' }, { slotId: 'ring_1', listingId: 'p5' }], costEx: 50 },
        { picks: [{ slotId: 'belt', listingId: 'p4' }, { slotId: 'amulet', listingId: 'p6' }], costEx: 60 },
      ],
      originalShortlist: [
        { picks: [], costEx: 0, metrics: zeroMetrics },
        { picks: [{ slotId: 'helmet', listingId: 'p1' }, { slotId: 'amulet', listingId: 'p6' }], costEx: 45, metrics: zeroMetrics },
        { picks: [{ slotId: 'boots', listingId: 'p2' }, { slotId: 'ring_1', listingId: 'p5' }], costEx: 45, metrics: zeroMetrics },
      ],
      baseline: zeroMetrics,
      budgetEx: 100,
    });
    expect(seeded).toHaveLength(6);
    expect(seeded.every((entry) => entry.picks.length > 0)).toBe(true);
    expect(seeded.every((entry) => entry.picks.every((p) => p.listingId !== 'excluded_99'))).toBe(true);
    // Must include single-item upgrades AND original shortlist picks within the 6-slot cap
    expect(seeded.some((entry) => entry.picks.length === 1 && entry.picks[0].listingId === 'p1')).toBe(true);
    expect(
      seeded.some(
        (entry) =>
          entry.picks.length === 2 &&
          entry.picks.some((p) => p.listingId === 'p1') &&
          entry.picks.some((p) => p.listingId === 'p6'),
      ),
    ).toBe(true);
  });

  it('v6: prevents Markdown ReDoS, preserves PoB2 trailing padding, unwraps YouTube redirect, supports new PoE2 sites & >400-char trade URLs, and rejects empty Maxroll JSON', () => {
    // P0-1: Linear URL extraction even on titled Markdown links or unclosed parens (no catastrophic backtracking)
    const t0 = Date.now();
    const mdUrls = extractAllUrlsFromText(
      '[Spark](https://mobalytics.gg/ko/poe-2/builds/spark-infiltrator-long-slug-1234567890 "Mobalytics")',
    );
    const unclosedUrls = extractAllUrlsFromText(
      '[build](https://mobalytics.gg/ko/poe-2/builds/very-long-unclosed-slug-123456789012345678901234567890',
    );
    expect(Date.now() - t0).toBeLessThan(200);
    expect(mdUrls).toContain('https://mobalytics.gg/ko/poe-2/builds/spark-infiltrator-long-slug-1234567890');
    expect(unclosedUrls[0]).toContain('https://mobalytics.gg/ko/poe-2/builds/very-long-unclosed-slug');

    // P0-2: Embedded PoB2/WLP2 codes keep trailing =, ==, -, +, /
    const embeddedCode = `eN${'A'.repeat(60)}-==`;
    const classifiedEmbedded = classifyDroppedOrPastedInput({ text: `친구 빌드\n${embeddedCode}` });
    expect(classifiedEmbedded.kind).toBe('pob2_code_or_xml');
    expect(extractCodeFromFetchedPayload(`<div>${embeddedCode}</div>`)).toBe(embeddedCode);

    // P0-5: Long copied guide prose with cross-links parses as guide_text (never loops back to URL fetch)
    const longProse = [
      '## 스킬 세팅',
      '스파크 - 주문 메아리 - 제어된 파괴',
      '## 패시브 트리',
      '참고 가이드: https://maxroll.gg/poe2/resources/defence-guide',
      '## 장비 옵션',
      '최대 생명력, 원소 저항, 시전 속도, 주문 피해 증가, 에너지 보호막'.repeat(24),
    ].join('\n');
    expect(classifyDroppedOrPastedInput({ text: longProse }).kind).toBe('guide_text');

    // P0-7: Empty Maxroll planner JSON returns null instead of blank Sorceress
    expect(parseMaxrollPlannerJson(JSON.stringify({ name: 'Empty', data: JSON.stringify({ profiles: [{ name: 'Empty', passiveSelection: [] }] }) }))).toBeNull();

    // P0-9: >400-char official Trade2 URL classifies as external_trade_url and normalizes www.poe.game.daum.net
    const longTradeUrl = `https://www.pathofexile.com/trade2/search/poe2/Conquerors?q=${encodeURIComponent(JSON.stringify({ query: { stats: Array.from({ length: 12 }, (_, i) => ({ id: `explicit.stat_${100000 + i}`, weight: 1 })) } }))}`;
    expect(longTradeUrl.length).toBeGreaterThan(400);
    expect(classifyDroppedOrPastedInput({ text: longTradeUrl }).kind).toBe('external_trade_url');
    const daumTrade = classifyDroppedOrPastedInput({ text: 'https://www.poe.game.daum.net/trade2/search/poe2/Conquerors' });
    expect(daumTrade.kind).toBe('external_trade_url');
    expect(daumTrade.extractedUrl).toContain('poe.kakaogames.com');
    expect(isAllowedPoe2SiteUrl(daumTrade.extractedUrl!)).toBe(true);

    // P1-1 & P1-2: YouTube redirect unwrap, Discord CDN, Docs/Notion/poe2.re/Naver Game, Gist Raw, 3-char poe.ninja PoB
    const ytRedirect = 'https://www.youtube.com/redirect?event=video_description&q=https%3A%2F%2Fmobalytics.gg%2Fko%2Fpoe-2%2Fbuilds%2Fspark';
    expect(extractFirstUrlFromText(ytRedirect)).toBe('https://mobalytics.gg/ko/poe-2/builds/spark');
    expect(classifyDroppedOrPastedInput({ text: 'https://docs.google.com/spreadsheets/d/abc123456789' }).kind).toBe('external_community_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://poe2.re/' }).kind).toBe('external_community_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://game.naver.com/lounge/Path_of_Exile_2/board/detail/12345' }).kind).toBe('external_community_url');
    expect(classifyDroppedOrPastedInput({ text: 'https://poe.ninja/poe2/pob/7a2' }).kind).toBe('pobb_or_share_url');
    expect(normalizeDirectRawBuildUrl('https://gist.githubusercontent.com/user/0123456789abcdef/raw/deadbeef/gistfile1.txt')).not.toBeNull();
    expect(isAllowedPoe2SiteUrl('https://poe2.re/')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://docs.google.com/spreadsheets/d/abc123')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://docs.google.com/document/d/abc123')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://docs.google.com/forms/d/e/phishing')).toBe(false);
    expect(isAllowedPoe2SiteUrl('https://www.auth.openai.com/')).toBe(false);
    expect(isAllowedPoe2SiteUrl('https://www.poe2.poedb.tw/us/Spark')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://game.naver.com/lounge/Path_of_Exile_2')).toBe(true);
    expect(isAllowedPoe2SiteUrl('https://github.com/user/repo/blob/main/my.build')).toBe(true);
    expect(extractEmbeddedBuildLinks('Filter: https://github.com/NeverSinkDev/Filter/blob/main/Strict.filter')).toEqual([]);
  });

  it('v6: fixes poe2.re negated regex, 3-digit thresholds, empty Hide currency tiering, weapon class collisions, shopIntent Q&A, and aura-scaled PoB2 mods', () => {
    // P0-3 & P0-26: poe2.re !"..." stays negated & 150% rarity parses as 150 (not 15)
    const imported = importExternalRegex('!"temporal chains|chilled ground|ele weak" "희귀도.*(1[5-9].|[2-9]..|\\d{4,})%"', 'waystone');
    expect(imported.minRarity).toBe(150);
    expect(imported.unmatchedIncludes.join(' ')).not.toContain('chilled');
    expect(imported.unmatchedIncludes.join(' ')).not.toContain('ele');

    // P0-25: 3-digit threshold 125% rejects 120%..124% and matches 125%, 130%, 1000%
    const rx125 = buildPoe2Regex({
      mode: 'waystone',
      clientLang: 'ko',
      selectedIds: [],
      minPackSize: 0,
      minRarity: 125,
      minWaystoneDrop: 0,
      customInclude: '',
      customExclude: '',
      compact: true,
    });
    const re125 = new RegExp(rx125.regex.slice(1, -1), 'i');
    expect(re125.test('아이템 희귀도: +120%')).toBe(false);
    expect(re125.test('아이템 희귀도: +124%')).toBe(false);
    expect(re125.test('아이템 희귀도: +125%')).toBe(true);
    expect(re125.test('아이템 희귀도: +130%')).toBe(true);
    expect(re125.test('아이템 희귀도: +1050%')).toBe(true);

    // P0-29: Market tiering never leaves an enabled Hide rule with empty BaseType, and reports 0 changes on imported filters
    const extDoc = parsePoe2Filter('Show\n  BaseType == "Divine Orb"\n  SetFontSize 45', 'NeverSink');
    const extTier = applyMarketTiering(extDoc, {
      league: 'Conquerors',
      updatedAt: '2026-12-16T00:00:00Z',
      source: 'test',
      isLive: true,
      items: [{ id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 100, trend: [], category: 'currency' }],
    });
    expect(extTier.changes).toHaveLength(0);

    const presetDoc = createPoe2FilterPreset('strict');
    const allHighTier = applyMarketTiering(presetDoc, {
      league: 'Conquerors',
      updatedAt: '2026-12-16T00:00:00Z',
      source: 'test',
      isLive: true,
      items: [
        { id: 'aug', nameKo: '증강의 오브', nameEn: 'Orb of Augmentation', priceEx: 50, trend: [], category: 'currency' },
        { id: 'trans', nameKo: '진화의 오브', nameEn: 'Orb of Transmutation', priceEx: 50, trend: [], category: 'currency' },
        { id: 'alt', nameKo: '변화의 오브', nameEn: 'Orb of Alteration', priceEx: 50, trend: [], category: 'currency' },
      ],
    });
    const emptyEnabledHide = allHighTier.document.rules.find(
      (r) => r.action === 'Hide' && r.enabled && r.conditions.baseTypes && r.conditions.baseTypes.values.length === 0,
    );
    expect(emptyEnabledHide).toBeUndefined();

    // P1-31: Crossbow does NOT inject Bows; Quarterstaff does NOT inject Staves
    const crossbowState = {
      ...createAppStartupPob2State(),
      gear: {
        ...createAppStartupPob2State().gear,
        weapon: { ...createAppStartupPob2State().gear.weapon, baseType: 'Dyad Crossbow', nameKo: '석궁' },
      },
    };
    const injectedCb = injectBuildAwareFilterRules(createPoe2FilterPreset('semi-strict'), { state: crossbowState });
    const weaponCb = injectedCb.rules.find((r) => r.id === 'build-weapon-upgrades');
    expect(weaponCb?.conditions.classes?.values).toContain('Crossbows');
    expect(weaponCb?.conditions.classes?.values).not.toContain('Bows');

    // P0-17: Trade Q&A is NOT swallowed by shopIntent, while colloquial buy phrasing works
    expect(shopIntent('거래소 즉시 구매 어떻게 해?')).toBeNull();
    expect(shopIntent('5디바인으로 뭐 사야 해?')).toMatchObject({ amount: 5, currency: 'Div' });

    // P1-39: Party synergy scales exported PoB2 custom mod lines by auraEffectPct
    const scaledParty = simulatePartySynergy({
      soloDps: 100000,
      soloEhp: 25000,
      soloMaxHit: 8000,
      members: [{ id: 'a1', name: '오라봇', role: 'aurabot', spiritBudget: 100, auraEffectPct: 100, buffIds: ['sceptre-purity-fire'] }],
    });
    expect(scaledParty.pob2CustomModLines.some((line) => line.includes('+56%') || line.includes('+6%'))).toBe(true);
  });

  it('v7: fixes Maxroll API priority, Trade2 stat IDs, regex compressor safety, iLv 80/82 regex, multi-link priority, and craft/filter/map regressions', () => {
    // P0-1: Maxroll /poe2/pob/<id> prefers /api/pob/ with HTML /pob/ as fallback, and HTML shell does not look like a build code
    expect(normalizeDirectRawBuildUrl('https://maxroll.gg/poe2/pob/abc12345')).toMatchObject({
      rawUrl: 'https://maxroll.gg/poe2/api/pob/abc12345',
      fallbackUrl: 'https://maxroll.gg/poe2/pob/abc12345',
    });
    expect(extractCodeFromFetchedPayload('<!doctype html><html><body>SPA shell</body></html>')).toBe('');
    expect(extractCodeFromFetchedPayload('{"class":"Witch","passives":[]}')).toBe('{"class":"Witch","passives":[]}');

    // P0-3: Every STAT_WEIGHT_PROBES Trade2 statId exists in official Kakao PoE 2 stats and maps semantically
    const kakaoStatsRaw = JSON.parse(readFileSync('public/data/poe2-kakao-stats-ko-current.json', 'utf8')) as {
      pairs: Array<{ id: string; textKo: string; textEn: string }>;
    };
    const statTextById = new Map<string, string>();
    for (const entry of kakaoStatsRaw.pairs) {
      statTextById.set(entry.id, entry.textKo);
    }
    for (const probe of STAT_WEIGHT_PROBES) {
      expect(statTextById.has(probe.statId), `missing statId ${probe.statId} for ${probe.id}`).toBe(true);
    }
    expect(statTextById.get(STAT_WEIGHT_PROBES.find((p) => p.id === 'w-ward')!.statId)).toContain('룬 수호');
    expect(statTextById.get(STAT_WEIGHT_PROBES.find((p) => p.id === 'w-max-res')!.statId)).toContain('최대치');
    expect(statTextById.get(STAT_WEIGHT_PROBES.find((p) => p.id === 'w-extra-ele')!.statId)).toContain('추가');

    // P0-9: Regex compressor never produces corrupted tokens from sample text or boilerplate
    const optById = (id: string) => REGEX_OPTIONS.find((o) => o.id === id)!;
    expect(compressOptionTokens('stash', [optById('st-skills')], 'ko').get('st-skills')).not.toContain('번개');
    expect(compressOptionTokens('stash', [optById('st-skills')], 'en').get('st-skills')).not.toBe('lig');
    expect(compressOptionTokens('relic', [optById('rl-no-boons')], 'ko').get('rl-no-boons')).not.toBe('은혜');
    expect(compressOptionTokens('relic', [optById('rl-relic-quant')], 'en').get('rl-relic-quant')).not.toBe('ics');
    expect(compressOptionTokens('waystone', [optById('ws-inc-rare')], 'ko').get('ws-inc-rare')).not.toBe('도에 희');

    // P1-39: iLv 80+ and 82+ regexes reject iLv 8/9 and match 80/82/99/100
    const ilvl80 = buildPoe2Regex({
      mode: 'stash',
      clientLang: 'en',
      selectedIds: ['st-ilvl80'],
      minPackSize: 0,
      minRarity: 0,
      minWaystoneDrop: 0,
      customInclude: '',
      customExclude: '',
      compact: false,
    });
    const ilvl82 = buildPoe2Regex({
      mode: 'stash',
      clientLang: 'ko',
      selectedIds: ['st-ilvl82'],
      minPackSize: 0,
      minRarity: 0,
      minWaystoneDrop: 0,
      customInclude: '',
      customExclude: '',
      compact: false,
    });
    const re80 = new RegExp(ilvl80.regex.replace(/^"|"$/g, ''), 'i');
    const re82 = new RegExp(ilvl82.regex.replace(/^"|"$/g, ''), 'i');
    expect(re80.test('Item Level: 8')).toBe(false);
    expect(re80.test('Item Level: 9')).toBe(false);
    expect(re80.test('Item Level: 80')).toBe(true);
    expect(re80.test('Item Level: 99')).toBe(true);
    expect(re80.test('Item Level: 100')).toBe(true);
    expect(re82.test('아이템 레벨: 81')).toBe(false);
    expect(re82.test('아이템 레벨: 9')).toBe(false);
    expect(re82.test('아이템 레벨: 82')).toBe(true);
    expect(re82.test('아이템 레벨: 100')).toBe(true);

    // P1-38: Comma inside {2,} quantifiers or /pattern,with,comma/ survives custom keywords & import
    const customRegex = buildPoe2Regex({
      mode: 'stash',
      clientLang: 'en',
      selectedIds: [],
      minPackSize: 0,
      minRarity: 0,
      minWaystoneDrop: 0,
      customInclude: '/\\d{2,3}/, /foo,bar/',
      customExclude: '',
      compact: false,
    });
    expect(customRegex.regex).toContain('\\d{2,3}');
    expect(customRegex.regex).toContain('foo,bar');
    const importedRegex = importExternalRegex('"\\+30%|\\d{2,}"', 'stash');
    const formattedCustom = importedRegex.unmatchedIncludes.map(formatImportedCustomToken);
    expect(formattedCustom).toContain('+30%');
    expect(formattedCustom).toContain('/\\d{2,}/');

    // P1-2: Multi-link text ranks Planner/Build guides above FilterBlade, and preserves document order
    const multiLinkText =
      '필터: [네버싱크](https://www.filterblade.xyz/?game=Poe2) · 빌드: https://mobalytics.gg/poe-2/builds/spark-stormweaver · 플래너: https://maxroll.gg/poe2/planner/abc12345';
    expect(extractAllUrlsFromText(multiLinkText)).toEqual([
      'https://www.filterblade.xyz/?game=Poe2',
      'https://mobalytics.gg/poe-2/builds/spark-stormweaver',
      'https://maxroll.gg/poe2/planner/abc12345',
    ]);
    expect(extractFirstUrlFromText(multiLinkText)).toBe('https://maxroll.gg/poe2/planner/abc12345');

    // P1-11: Maxroll American-English gear slot keys map cleanly to Wraeclast slots
    const americanGuide = parseMaxrollPlannerJson(
      JSON.stringify({
        name: 'Maxroll US Slots',
        data: {
          profiles: [
            {
              name: 'Endgame',
              class: 'Witch',
              ascendancy: 'Stormweaver',
              passives: [],
              items: {
                bodyArmor: { name: 'Vaal Regalia', baseType: 'Vaal Regalia', mods: ['+100 to maximum Energy Shield'] },
                head: { name: 'Hubris Circlet', baseType: 'Hubris Circlet', mods: ['+80 to maximum Energy Shield'] },
                hands: { name: 'Sorcerer Gloves', baseType: 'Sorcerer Gloves', mods: ['+30% to Fire Resistance'] },
                feet: { name: 'Sorcerer Boots', baseType: 'Sorcerer Boots', mods: ['30% increased Movement Speed'] },
                waist: { name: 'Heavy Belt', baseType: 'Heavy Belt', mods: ['+80 to maximum Life'] },
                neck: { name: 'Gold Amulet', baseType: 'Gold Amulet', mods: ['+2 to Level of all Spell Skills'] },
                leftRing: { name: 'Breach Ring', baseType: 'Breach Ring', mods: ['+40% to Cold Resistance'] },
                rightRing: { name: 'Prismatic Ring', baseType: 'Prismatic Ring', mods: ['+40% to Lightning Resistance'] },
              },
            },
          ],
        },
      }),
    )!;
    const mappedUs = buildStateFromOfficialBuild(americanGuide.guide, bundle).state;
    expect(mappedUs.gear.body_armour.nameKo).toBe('Vaal Regalia');
    expect(mappedUs.gear.helmet.nameKo).toBe('Hubris Circlet');
    expect(mappedUs.gear.gloves.nameKo).toBe('Sorcerer Gloves');
    expect(mappedUs.gear.boots.nameKo).toBe('Sorcerer Boots');
    expect(mappedUs.gear.belt.nameKo).toBe('Heavy Belt');
    expect(mappedUs.gear.amulet.nameKo).toBe('Gold Amulet');
    expect(mappedUs.gear.ring_1.nameKo).toBe('Breach Ring');
    expect(mappedUs.gear.ring_2.nameKo).toBe('Prismatic Ring');

    // P1-40: Korean (특정) local mod lines match craftDb targets
    const koLocalItem = [
      '희귀도: 희귀',
      '테스트 지팡이',
      'Siphoning Wand',
      '--------',
      '아이템 레벨: 82',
      '--------',
      '시전 속도 24% 증가',
      '최대 마나 +110',
    ].join('\n');
    const inferred = inferCraftTargetsFromItemText(craftDb, koLocalItem);
    expect(inferred.baseId).not.toBeNull();
    expect(inferred.extractedItemLevel).toBe(82);

    // P1-44: Fractional map loot quantity does not clamp up to 1 or trigger false jackpots
    const fractionalAnalytics = computeMapRunAnalytics(
      [
        {
          id: 'r-frac',
          startedAt: '2026-12-16T00:00:00Z',
          endedAt: '2026-12-16T00:05:00Z',
          durationSec: 300,
          hideoutBeforeSec: 0,
          completed: true,
          zone: 'Savannah',
          tier: 15,
          strategyTags: ['Breach'],
          costs: [],
          loot: [{ id: 'l1', name: '신성한 오브', quantity: 0.5, snapshotUnitPriceEx: 200, currentUnitPriceEx: null, soldTotalEx: null }],
          deaths: 0,
        },
      ],
      { divineExRate: 100 },
    );
    expect(fractionalAnalytics.rawRevenueEx).toBeCloseTo(100, 1);

    // P2-13: Korean "검은 심연 철퇴" (Blackened Mace) must NOT match One Hand Swords
    const blackenedMaceState = {
      ...createAppStartupPob2State(),
      gear: {
        ...createAppStartupPob2State().gear,
        weapon: { ...createAppStartupPob2State().gear.weapon, baseType: 'Blackened Mace', nameKo: '검은 심연 철퇴' },
      },
    };
    const injectedMace = injectBuildAwareFilterRules(createPoe2FilterPreset('semi-strict'), { state: blackenedMaceState });
    const maceRule = injectedMace.rules.find((r) => r.id === 'build-weapon-upgrades');
    expect(maceRule?.conditions.classes?.values).toContain('One Hand Maces');
    expect(maceRule?.conditions.classes?.values).not.toContain('One Hand Swords');

    // P2-14: Filter parse → serialize round-trip does not duplicate `# === ... ===` section headers
    const presetSerialized1 = serializePoe2Filter(createPoe2FilterPreset('strict'));
    const roundTripped = serializePoe2Filter(parsePoe2Filter(presetSerialized1, 'strict'));
    const sectionHeaders1 = (presetSerialized1.match(/^# === .+ ===$/gm) ?? []).length;
    const sectionHeaders2 = (roundTripped.match(/^# === .+ ===$/gm) ?? []).length;
    expect(sectionHeaders2).toBe(sectionHeaders1);

    // P2-15: Guide publish package does not duplicate active skill setup name
    const startupState = createAppStartupPob2State();
    const startupReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, startupState);
    const pkg = buildCreatorPublishPackage(startupState, startupReport, { bundle });
    for (const line of pkg.skillLines) {
      expect(line).not.toMatch(/^(\[주력\] )?([^(\n]+)\s*\(\2/);
    }

    // P1-1 / P1-20: Shared reachability helper guards unconfigured localhost on Web while permitting explicit Desktop
    expect(isUnconfiguredDefaultLocalServer('http://127.0.0.1:8787', false)).toBe(true);
    expect(isUnconfiguredDefaultLocalServer('http://127.0.0.1:8787', true)).toBe(false);
    expect(isUnconfiguredDefaultLocalServer('https://squad.example.com', false)).toBe(false);
  });

  it('v8: fixes Trade2 IDs, filter core currency protection, Exalted dump pricing, regex catalog/compressor, craft probability math, shopIntent, and 3-layer URL parsing', () => {
    // P0-8 & P0-9: Verified official Trade2 stat IDs across shopPlan, buildTradeEngine, and KR_EN_MOD_BRIDGE
    const kakaoStatsRaw = JSON.parse(readFileSync('public/data/poe2-kakao-stats-ko-current.json', 'utf8')) as {
      pairs: Array<{ id: string; textKo: string; textEn: string }>;
    };
    const statEnById = new Map<string, string>();
    for (const entry of kakaoStatsRaw.pairs) statEnById.set(entry.id, entry.textEn);

    expect(shopStats.attackLocal[1]).toBe('explicit.stat_210067635');
    expect(statEnById.get(shopStats.attackLocal[1])).toContain('(Local)');
    expect(STAT_WEIGHT_PROBES.find((p) => p.id === 'w-deflect')?.statId).toBe('explicit.stat_3033371881');
    expect(statEnById.get('explicit.stat_3033371881')).toContain('Deflection');
    for (const probe of STAT_WEIGHT_PROBES) {
      expect(statEnById.has(probe.statId), `invalid STAT_WEIGHT_PROBES statId ${probe.statId}`).toBe(true);
    }
    const projBridge = KR_EN_MOD_BRIDGE.find((b) => b.kr.includes('투사체'));
    const msBridge = KR_EN_MOD_BRIDGE.find((b) => b.kr.includes('이동 속도'));
    expect(projBridge?.tradeStatId).toBe('explicit.stat_1202301673');
    expect(msBridge?.tradeStatId).toBe('explicit.stat_2250533757');

    // P0-11: Filter market auto-tiering NEVER hides Vaal Orb or Exalted Orb in semi-strict
    const semiStrict = createPoe2FilterPreset('semi-strict');
    const tiered = applyMarketTiering(semiStrict, {
      league: 'Conquerors',
      updatedAt: '2026-12-16T00:00:00Z',
      source: 'test',
      isLive: true,
      items: [
        { id: 'ex', nameEn: 'Exalted Orb', nameKo: '엑잘티드 오브', priceEx: 1, trend: [], category: 'currency' },
        { id: 'vaal', nameEn: 'Vaal Orb', nameKo: '바알 오브', priceEx: 2.4, trend: [], category: 'currency' },
      ],
    });
    expect(
      evaluateFilterAst(tiered.document, { className: 'Stackable Currency', baseType: 'Vaal Orb', rarity: 'Normal', itemLevel: 1 })
        .action,
    ).toBe('Show');
    expect(
      evaluateFilterAst(tiered.document, { className: 'Stackable Currency', baseType: 'Exalted Orb', rarity: 'Normal', itemLevel: 1 })
        .action,
    ).toBe('Show');

    // P0-12: Dump loot parser prices Exalted Orb as 1 Ex (never 0 Ex unpriced)
    const dumpRes = parseDumpLootText('Divine Orb x2\n엑잘티드 오브 15', {
      league: 'Conquerors',
      updatedAt: '2026-12-16T00:00:00Z',
      source: 'test',
      isLive: true,
      items: [{ id: 'div', nameEn: 'Divine Orb', nameKo: '신성한 오브', priceEx: 112, trend: [], category: 'currency' }],
    });
    const exItem = dumpRes.items.find((i) => i.name.includes('엑잘'));
    expect(exItem?.unitPriceEx).toBe(1);
    expect(exItem?.totalPriceEx).toBe(15);
    expect(dumpRes.totalEx).toBe(239);

    // P0-13 & P0-14: Regex catalog & compact=true compressor safety
    const optById = (id: string) => REGEX_OPTIONS.find((o) => o.id === id)!;
    const koRarityRe = new RegExp(optById('ws-inc-rarity').tokenKo!, 'i');
    expect(koRarityRe.test('아이템 희귀도: 일반')).toBe(false);
    expect(koRarityRe.test('아이템 희귀도 80% 증가')).toBe(true);
    const enNoShieldRe = new RegExp(optById('vd-no-shield').token, 'i');
    expect(enNoShieldRe.test('Energy Shield: 350')).toBe(false);
    const enLowUsesRe = new RegExp(optById('tb-no-low-uses').token, 'i');
    expect(enLowUsesRe.test('12 uses remaining')).toBe(false);
    expect(enLowUsesRe.test('1 use remaining')).toBe(true);
    const koLifeRe = new RegExp(optById('vd-life').tokenKo!, 'i');
    expect(koLifeRe.test('생명력 최대치 +85')).toBe(true);
    expect(compressOptionTokens('waystone', [optById('ws-inc-wsdrop')], 'ko').get('ws-inc-wsdrop')).not.toBe('경로석');
    expect(compressOptionTokens('waystone', [optById('ws-inc-wsdrop')], 'en').get('ws-inc-wsdrop')).not.toBe('ways');
    expect(compressOptionTokens('relic', [optById('rl-unknown-rooms')], 'en').get('rl-unknown-rooms')).not.toBe('rooms');
    expect(compressOptionTokens('vendor', [optById('vd-spirit')], 'en').get('vd-spirit')).not.toBe('to sp');

    // P0-15: Chaos 2-target probability is <= 1-target (monotonic, no inversion)
    const rustedBase = craftDb.bases.find((b: { nameEn: string }) => b.nameEn === 'Rusted Cuirass');
    if (rustedBase) {
      const lifeMod = craftDb.mods.find((m: { id: string }) => m.id === 'IncreasedLife11');
      const regenMod = craftDb.mods.find((m: { id: string }) => m.id === 'LifeRegeneration1');
      if (lifeMod && regenMod) {
        const oneTarget = calculateDeterministicCraftOdds(craftDb, {
          baseId: rustedBase.id,
          ilvl: 82,
          targetModIds: [lifeMod.id],
          method: 'chaos',
        });
        const twoTargets = calculateDeterministicCraftOdds(craftDb, {
          baseId: rustedBase.id,
          ilvl: 82,
          targetModIds: [lifeMod.id, regenMod.id],
          method: 'chaos',
        });
        expect(twoTargets.singleAttemptProbability).toBeLessThanOrEqual(oneTarget.singleAttemptProbability);
      }
    }

    // P1-3, P1-5, P1-6, P1-8: JSON error unwrap, long YouTube desc Mobalytics extraction, English gem list, /?share=<id>
    expect(extractCodeFromFetchedPayload('{"error":"Not found"}')).toBe('');
    const longYt = [
      '영상 설명 '.repeat(90),
      '육성 가이드: https://mobalytics.gg/ko/poe-2/builds/waggle-impale-daggers-infiltrator',
      '타임스탬프 00:00 인트로',
    ].join('\n');
    expect(classifyDroppedOrPastedInput({ text: longYt }).kind).toBe('external_guide_url');
    const enGemList = 'Stormweaver\nSkills\nSpark\nSpell Echo\nArcane Tempo\nControlled Destruction';
    expect(classifyDroppedOrPastedInput({ text: enGemList }).kind).not.toBe('pob2_code_or_xml');
    expect(parsePublicShareUrl('https://ledger.example.com/?share=AbCd1234')).toEqual({
      origin: 'https://ledger.example.com',
      shareId: 'AbCd1234',
    });

    // P1-23: shopIntent parses chaos resistance separately and does not classify "방어구" as ehp
    const chaosShop = shopIntent('5디바인으로 카오스 저항 50% 딜 위주 방어구 맞춰줘');
    expect(chaosShop).toMatchObject({ amount: 5, currency: 'Div', minChaosResPct: 50, objective: 'dps' });
    expect(chaosShop?.minEleResPct).toBeUndefined();

    // P1-38 & P1-39: Korean "경로석 등급: 15", EN "12 uses remaining", and offhand shield never injects Bows
    const parsedKoWaystone = parseWaystoneOrTablet('경로석 (15등급)\n경로석 등급: 15\n아이템 희귀도 80% 증가');
    expect(parsedKoWaystone?.tier).toBe(15);
    const parsedEnTablet = parseWaystoneOrTablet('Breach Precursor Tablet\n12 uses remaining\nArea contains an additional Breach');
    expect(parsedEnTablet?.remainingUses).toBe(12);

    const shieldState = {
      ...createAppStartupPob2State(),
      gear: {
        ...createAppStartupPob2State().gear,
        weapon: { ...createAppStartupPob2State().gear.weapon, baseType: 'Expert Cultist Greathammer', nameKo: '전투 망치' },
        offhand: { ...createAppStartupPob2State().gear.offhand, baseType: 'Tower Shield', nameKo: '활력의 타워 방패' },
      },
    };
    const shieldInjected = injectBuildAwareFilterRules(createPoe2FilterPreset('semi-strict'), { state: shieldState });
    const shieldWeaponRule = shieldInjected.rules.find((r) => r.id === 'build-weapon-upgrades');
    expect(shieldWeaponRule?.conditions.classes?.values).not.toContain('Bows');
  });
});
