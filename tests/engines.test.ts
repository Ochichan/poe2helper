import { describe, expect, it } from 'vitest';
import { INITIAL_ALLOCATED_NODES, INITIAL_BUILD_CALC, INITIAL_OFFICIAL_BUILD_GUIDE } from '../src/data/buildData';
import { INITIAL_CAMPAIGN_STEPS, INITIAL_MAP_RUNS } from '../src/data/campaignData';
import { BLOODVIALS, BUILD_REFORGE_PRESETS, SAMPLE_CLIPBOARD_ITEMS } from '../src/data/reforgeData';
import { INITIAL_TRADE_PRESETS } from '../src/data/tradeData';
import {
  calculateBuildStats,
  parseOfficialBuildJson,
  parsePoe2RichText,
  serializeOfficialBuildJson,
} from '../src/engine/buildCalcEngine';
import { parseClientLogLine } from '../src/engine/clientLogParser';
import { parsePoe2ItemText } from '../src/engine/itemParser';
import { evaluateReforge, resolveForgemarkMaterial } from '../src/engine/reforgeEngine';
import { buildPoe2Regex, POE2_REGEX_MAX_CHARS } from '../src/engine/regexEngine';
import { computeCampaignSummary, computeMappingTelemetry, formatDuration } from '../src/engine/telemetryEngine';
import {
  buildOfficialTradePayload,
  buildOfficialTradeUrl,
  evaluateGoldImpact,
  parseRateLimitHeaders,
} from '../src/engine/tradeEngine';
import {
  mergeDiscoveredLeagues,
  mergeMarketPrices,
  parseOfficialTradeLeagues,
  parsePoe2ScoutEconomy,
  parsePoe2ScoutEconomyDetails,
  parsePoe2ScoutLeagues,
  parsePoeNinjaEconomy,
  parsePoeNinjaEconomyDetails,
  parsePoeNinjaLeagues,
} from '../src/services/marketRates';

describe('Client.txt 로그 파서 (한글·영문 지원)', () => {
  it('영문 은신처 입장 로그를 정확히 감지한다', () => {
    const evt = parseClientLogLine(
      '2026/12/12 14:22:15 12345678 abc [INFO Client 4820] : You have entered Shoreline Hideout.',
    );
    expect(evt).not.toBeNull();
    expect(evt?.type).toBe('zone_enter');
    expect(evt?.zone).toBe('Shoreline Hideout');
    expect(evt?.isHideout).toBe(true);
    expect(evt?.isMap).toBe(false);
  });

  it('한글 은신처 및 오리아스 구역 입장 로그를 감지한다', () => {
    const ho = parseClientLogLine(
      '2026/12/12 15:01:10 12345 [INFO Client 1] : 해안 은신처에 입장했습니다.',
    );
    expect(ho?.isHideout).toBe(true);
    expect(ho?.zone).toBe('해안 은신처');

    const oriath = parseClientLogLine(
      '2026/12/12 15:02:10 12345 [INFO Client 1] : 오리아스 사원 구역에 입장했습니다.',
    );
    expect(oriath?.isHideout).toBe(false);
    expect(oriath?.isMap).toBe(false);
    expect(oriath?.zone).toBe('오리아스 사원 구역');
  });

  it('레벨업 및 사망 로그를 파싱한다', () => {
    const lvl = parseClientLogLine('2026/12/12 15:05:00 [INFO Client 1] : 레인저님이 85 레벨이 되었습니다.');
    expect(lvl?.type).toBe('level_up');
    expect(lvl?.level).toBe(85);

    const death = parseClientLogLine('2026/12/12 15:06:00 [INFO Client 1] : RangerHero has been slain.');
    expect(death?.type).toBe('death');
  });
});

describe('아이템 클립보드 파서 & 1.0 재련/분열 엔진', () => {
  it('1.0.0.1 통화 행의 네 피 약병을 정확한 세력 태그에 연결한다', () => {
    expect(BLOODVIALS.map(vial => [vial.id, vial.nameKo, vial.factionTag])).toEqual([
      ['none', '미사용 (전체 모드 풀)', null],
      ['komaki', '코마키의 피 약병', 'conquerors_karui_mod'],
      ['eldra', '엘드라의 피 약병', 'conquerors_ezomyte_mod'],
      ['rithva', '리트바의 피 약병', 'conquerors_maraketh_mod'],
      ['sevira', '세비라의 피 약병', 'conquerors_vampire_mod'],
    ]);
  });

  it('한글 활 아이템 텍스트를 파싱하고 DPS와 슬롯을 계산한다', () => {
    const item = parsePoe2ItemText(SAMPLE_CLIPBOARD_ITEMS[0].text, BUILD_REFORGE_PRESETS[0]);
    expect(item).not.toBeNull();
    expect(item?.category).toBe('bow');
    expect(item?.rarity).toBe('Rare');
    expect(item?.itemLevel).toBe(82);
    expect(item?.totalDps).toBeGreaterThan(250);
    expect(item?.prefixCount).toBe(3);
    expect(item?.suffixCount).toBe(3);
  });

  it('부위별 1.0 각인 재료를 정확히 매핑한다', () => {
    expect(resolveForgemarkMaterial('bow')).toBe('crimson_iron');
    expect(resolveForgemarkMaterial('boots')).toBe('scarlet_hide');
    expect(resolveForgemarkMaterial('ring')).toBe('vermilion_gold');
  });

  it('후보 태그를 보여 주되 클라이언트 스폰 플래그를 확률로 환산하지 않는다', () => {
    const item = parsePoe2ItemText(SAMPLE_CLIPBOARD_ITEMS[0].text, BUILD_REFORGE_PRESETS[0])!;
    const badMod = item.mods.find((m) => m.group === 'stun_duration')!;
    const baseEval = evaluateReforge({ ...item, itemLevel: 64 }, badMod.id, BUILD_REFORGE_PRESETS[0], 'none');
    const komakiEval = evaluateReforge(item, badMod.id, BUILD_REFORGE_PRESETS[0], 'komaki');

    expect(baseEval.eligible).toBe(true);
    expect(baseEval.targetSlot).toBe('suffix');
    expect(baseEval.probabilityKnown).toBe(false);
    expect(baseEval.hitProbability).toBeNull();
    expect(baseEval.highValueProbability).toBeNull();
    expect(baseEval.expectedAttempts).toBeNull();
    expect(baseEval.totalWeight).toBeNull();
    expect(baseEval.candidates).toEqual([]);
    expect(evaluateReforge(item, badMod.id, BUILD_REFORGE_PRESETS[0], 'none')).toMatchObject({
      eligible: false,
      ineligibleReasonKo: expect.stringContaining('64 이하'),
    });
    expect(komakiEval.candidates.length).toBeGreaterThan(0);
    expect(komakiEval.candidates.every(candidate =>
      candidate.probability === null && candidate.mod.tags.includes('conquerors_karui_mod'))).toBe(true);
  });

  it('피 약병의 1.0 대상 장비군과 접미 교체 제한을 적용하고 실제 재료명을 표시한다', () => {
    const item = parsePoe2ItemText(SAMPLE_CLIPBOARD_ITEMS[0].text, BUILD_REFORGE_PRESETS[0])!;
    const prefix = item.mods.find((mod) => mod.kind === 'explicit' && mod.slot === 'prefix')!;
    const suffix = item.mods.find((mod) => mod.kind === 'explicit' && mod.slot === 'suffix')!;

    const wrongClass = evaluateReforge(item, suffix.id, BUILD_REFORGE_PRESETS[0], 'eldra');
    expect(wrongClass).toMatchObject({
      eligible: false,
      materialNameKo: '엘드라의 피 약병',
      candidates: [],
      ineligibleReasonKo: expect.stringContaining('무기'),
    });

    const wrongAffix = evaluateReforge(item, prefix.id, BUILD_REFORGE_PRESETS[0], 'komaki');
    expect(wrongAffix).toMatchObject({
      eligible: false,
      materialNameKo: '코마키의 피 약병',
      candidates: [],
      ineligibleReasonKo: expect.stringContaining('접미'),
    });

    const supported = evaluateReforge(item, suffix.id, BUILD_REFORGE_PRESETS[0], 'komaki');
    expect(supported.eligible).toBe(true);
    expect(supported.materialNameKo).toBe('코마키의 피 약병');
    expect(supported.candidates.length).toBeGreaterThan(0);

    const belowCandidateLevel = evaluateReforge({ ...item, itemLevel: 64 }, suffix.id, BUILD_REFORGE_PRESETS[0], 'komaki');
    expect(belowCandidateLevel).toMatchObject({
      eligible: false,
      candidates: [],
      ineligibleReasonKo: expect.stringContaining('아이템 레벨'),
    });
  });

  it('베이스의 방어 태그를 표시 수치가 변경된 후에도 유지한다', () => {
    const bodyArmour = (baseType: string, defences: string[]) => parsePoe2ItemText([
      'Item Class: Body Armours',
      'Rarity: Rare',
      'Verified Carapace',
      baseType,
      '--------',
      'Item Level: 82',
      ...defences,
      '--------',
      '+35% to Fire Resistance',
    ].join('\n'), BUILD_REFORGE_PRESETS[0])!;
    const evaluate = (item: ReturnType<typeof bodyArmour>) => evaluateReforge(
      item,
      item.mods.find((mod) => mod.kind === 'explicit' && mod.slot === 'suffix')!.id,
      BUILD_REFORGE_PRESETS[0],
      'eldra',
    );

    const strengthBaseWithEnergyShieldDisplay = evaluate(bodyArmour('Vaal Cuirass', ['Energy Shield: 600']));
    const hybridBaseWithArmourDisplay = evaluate(bodyArmour('Grand Regalia', ['Armour: 1200']));
    expect(strengthBaseWithEnergyShieldDisplay.candidates.map((candidate) => candidate.mod.id)).toContain(
      'ConquerorsBodyArmourAvoidArmourBreak1',
    );
    expect(strengthBaseWithEnergyShieldDisplay.candidates.map((candidate) => candidate.mod.id)).not.toContain(
      'ConquerorsBodyArmourManaRecoupFromEle1',
    );
    expect(hybridBaseWithArmourDisplay.candidates.map((candidate) => candidate.mod.id)).toEqual(expect.arrayContaining([
      'ConquerorsBodyArmourAvoidArmourBreak1',
      'ConquerorsBodyArmourDexAppliesToEle1',
      'ConquerorsBodyArmourManaRecoupFromEle1',
    ]));
  });

  it('이미 분열된 아이템은 재련 불가로 차단한다', () => {
    const fracturedText = `${SAMPLE_CLIPBOARD_ITEMS[0].text}\n+40% to Fire Resistance (fractured)`;
    const item = parsePoe2ItemText(fracturedText, BUILD_REFORGE_PRESETS[0])!;
    const ev = evaluateReforge(item, null, BUILD_REFORGE_PRESETS[0], 'none');
    expect(ev.eligible).toBe(false);
    expect(ev.verdict).toBe('SKIP');
  });

  it('지원하지 않는 장비 종류를 진홍철 무기로 추측하지 않는다', () => {
    const unsupported = parsePoe2ItemText([
      'Item Class: Relics',
      'Rarity: Rare',
      'Unknown Trophy',
      'Unverified Relic',
      '--------',
      'Item Level: 82',
      '--------',
      '+35% to Fire Resistance',
    ].join('\n'), BUILD_REFORGE_PRESETS[0])!;
    expect(unsupported.category).toBe('unknown');
    expect(evaluateReforge(unsupported, null, BUILD_REFORGE_PRESETS[0], 'none')).toMatchObject({
      eligible: false,
      candidates: [],
      ineligibleReasonKo: expect.stringContaining('지원하지 않는 장비 종류'),
    });
  });
});

describe('정규식 250자 빌더', () => {
  it('한글/영문 경로석 정규식을 250자 이내로 정확히 생성한다', () => {
    const ko = buildPoe2Regex({
      mode: 'waystone',
      clientLang: 'ko',
      selectedIds: ['ws-pen', 'ws-burn', 'ws-inc-rare'],
      minPackSize: 30,
      minRarity: 80,
      minWaystoneDrop: 0,
      customInclude: '',
      customExclude: '',
    });
    expect(ko.regex).toContain('"!관통|불타는 지대"');
    expect(ko.regex).toContain('"희귀 몬스터"');
    expect(ko.overLimit).toBe(false);
    expect(ko.charCount).toBeLessThanOrEqual(POE2_REGEX_MAX_CHARS);

    const en = buildPoe2Regex({
      mode: 'waystone',
      clientLang: 'en',
      selectedIds: ['ws-pen', 'ws-burn'],
      minPackSize: 25,
      minRarity: 0,
      minWaystoneDrop: 0,
      customInclude: '',
      customExclude: '',
    });
    expect(en.regex).toContain('"!pene|burnin"');
  });
});

describe('비동기 거래 & 골드 안전 판단 + 맵핑 텔레메트리', () => {
  it('공식 비동기 거래 쿼리 및 URL을 생성하고 골드 위험도를 판별한다', () => {
    const preset = INITIAL_TRADE_PRESETS[0];
    const payload = buildOfficialTradePayload(preset);
    expect(payload.query.status.option).toBe('securable');
    expect(payload.query.filters.misc_filters?.filters.fractured_item?.option).toBe('true');

    const url = buildOfficialTradeUrl(preset, true);
    expect(url).toContain('poe.kakaogames.com/trade2/search/poe2/');

    const safe = evaluateGoldImpact(5000, 70000, 14000);
    expect(safe.level).toBe('safe');

    const danger = evaluateGoldImpact(50000, 70000, 14000);
    expect(danger.level).toBe('danger');

    const rl = parseRateLimitHeaders(
      { 'x-rate-limit-ip': '12:6:60', 'x-rate-limit-ip-state': '4:6:0' },
      { ruleLabel: '12회 / 6초', remaining: 12, limit: 12, windowSec: 6, retryAfterSec: 0, lastCheckedAt: null },
    );
    expect(rl.remaining).toBe(8);
  });

  it('캠페인 진행률 및 아틀라스 맵핑 통계를 정확히 집계한다', () => {
    const camp = computeCampaignSummary(INITIAL_CAMPAIGN_STEPS);
    expect(camp.total).toBeGreaterThan(15);
    expect(camp.passivesEarned).toBeGreaterThan(0);

    const atlas = computeMappingTelemetry(INITIAL_MAP_RUNS);
    expect(atlas.totalMaps).toBe(INITIAL_MAP_RUNS.length);
    expect(atlas.mapsPerHour).toBeGreaterThan(10);
    expect(atlas.hideoutLavaPct).toBeGreaterThan(0);
    expect(formatDuration(125)).toBe('02:05');
  });

  it('Generating level 구역 생성 로그와 1.0 DPS/EHP 계산기 및 .build 직렬화가 동작한다', () => {
    const genEvt = parseClientLogLine(
      '2026/12/12 15:10:00 12345 [DEBUG Client 1] Generating level 68 area "Oriath Temple District" with seed 999',
    );
    expect(genEvt?.type).toBe('zone_enter');
    expect(genEvt?.zone).toBe('Oriath Temple District');
    expect(genEvt?.level).toBe(68);

    const baseRes = calculateBuildStats(INITIAL_BUILD_CALC, ['n-start']);
    const fullRes = calculateBuildStats(INITIAL_BUILD_CALC, INITIAL_ALLOCATED_NODES);
    expect(fullRes.effectiveDps).toBeGreaterThan(baseRes.effectiveDps);
    expect(fullRes.overallEhp).toBeGreaterThan(baseRes.overallEhp);
    expect(fullRes.totalRunicWard).toBeGreaterThan(baseRes.totalRunicWard);
    expect(fullRes.totalSpirit).toBeGreaterThan(baseRes.totalSpirit);

    const json = serializeOfficialBuildJson(INITIAL_OFFICIAL_BUILD_GUIDE);
    const parsed = parseOfficialBuildJson(json);
    expect(parsed?.name).toBe(INITIAL_OFFICIAL_BUILD_GUIDE.name);
    expect(parsed?.level_intervals.length).toBe(3);

    const segs = parsePoe2RichText('주의 <red>{ 저항 75% } 및 <gold>{ 핵심 스왑 }');
    expect(segs.some((s) => s.style === 'red' && s.text === '저항 75%')).toBe(true);
    expect(segs.some((s) => s.style === 'gold' && s.text === '핵심 스왑')).toBe(true);
  });

  it('확장된 한글 장비군 파싱과 재련 재료 매핑 및 데스크톱 시세 파서가 동작한다', () => {
    const helmetText = [
      '아이템 종류: 투구',
      '아이템 희귀도: 희귀',
      '영원의 왕관',
      '고대 티아라',
      '--------',
      '아이템 레벨: 82',
      '--------',
      '최대 에너지 보호막 +140',
      '화염 저항 +41%',
    ].join('\n');
    const parsedHelmet = parsePoe2ItemText(helmetText);
    expect(parsedHelmet?.category).toBe('helmet');
    expect(resolveForgemarkMaterial('helmet')).toBe('scarlet_hide');
    expect(resolveForgemarkMaterial('quiver')).toBe('crimson_iron');

    const daggerfootBoots = parsePoe2ItemText(
      [
        'Item Class: Boots',
        'Rarity: Rare',
        'Storm Stride',
        'Daggerfoot Shoes',
        '--------',
        'Item Level: 81',
        '--------',
        '30% increased Movement Speed',
      ].join('\n'),
    );
    expect(daggerfootBoots?.category).toBe('boots');
    expect(resolveForgemarkMaterial(daggerfootBoots!.category)).toBe('scarlet_hide');

    // PoE 2 poe.ninja API reports primaryValue in divine (core.primary) and converts via core.rates.exalted.
    const ninja = parsePoeNinjaEconomy({
      core: { primary: 'divine', rates: { exalted: 140 } },
      lines: [
        { id: 'divine', primaryValue: 1 },
        { id: 'annul', primaryValue: 0.3 },
      ],
    });
    expect(ninja.get('divine orb')).toBe(140);
    expect(ninja.get('orb of annulment')).toBeCloseTo(42, 5);

    // Without an exalted conversion rate, divine-denominated primaryValue must not be treated as exalted.
    const ninjaNoRate = parsePoeNinjaEconomy({
      core: { primary: 'divine' },
      lines: [{ id: 'divine', primaryValue: 1 }],
    });
    expect(ninjaNoRate.size).toBe(0);

    const scout = parsePoe2ScoutEconomy({
      items: [{ text: 'Chaos Orb', currentPrice: 12.4 }],
    });
    expect(scout.get('chaos orb')).toBe(12.4);

    const merged = mergeMarketPrices(
      {
        league: 'Standard',
        source: 'snapshot',
        updatedAt: '2026-01-01T00:00:00Z',
        isLive: false,
        items: [
          {
            id: 'divine',
            nameKo: '신성한 오브',
            nameEn: 'Divine Orb',
            priceEx: 112,
            change24h: 0,
            volumeLevel: '높음',
            trend: [100],
            category: 'currency',
          },
          {
            id: 'annul',
            nameKo: '소멸의 오브',
            nameEn: 'Orb of Annulment',
            priceEx: 38,
            change24h: 0,
            volumeLevel: '높음',
            trend: [35],
            category: 'currency',
          },
          {
            id: 'omen-sinistral',
            nameKo: '좌측 소멸의 징조',
            nameEn: 'Omen of Sinistral Annulment',
            priceEx: 295,
            change24h: 0,
            volumeLevel: '낮음',
            trend: [290],
            category: 'omen_frag',
          },
        ],
      },
      'Standard',
      ninja,
      'poe.ninja',
    );
    expect(merged.isLive).toBe(true);
    expect(merged.items[0].priceEx).toBe(140);
    expect(merged.items[1].priceEx).toBe(42);
    // Short id "annul" must never fuzzy-match "Omen of Sinistral Annulment".
    expect(merged.items.map((item) => item.id)).toEqual(['divine', 'annul']);
    expect(merged.items[0].trend).toEqual([]);
    expect(merged.items[0].change24h).toBeUndefined();

    const unmatched = mergeMarketPrices(
      {
        league: 'Standard',
        source: 'snapshot',
        updatedAt: '2026-01-01T00:00:00Z',
        isLive: false,
        items: [
          {
            id: 'uniq-astramentis',
            nameKo: '아스트라멘티스',
            nameEn: 'Astramentis',
            priceEx: 2450,
            change24h: 0,
            volumeLevel: '낮음',
            trend: [2400],
            category: 'unique',
          },
        ],
      },
      'Standard',
      ninja,
      'poe.ninja',
    );
    expect(unmatched.isLive).toBe(false);
    expect(unmatched.source).toBe('snapshot');
    expect(unmatched.items[0].priceEx).toBe(2450);
  });

  it('poe.ninja Exchange items[] 조인·sparkline과 poe2scout PascalCase·PriceLogs 및 리그 자동 탐색을 파싱한다', () => {
    const exchangeDetails = parsePoeNinjaEconomyDetails({
      core: {
        primary: 'divine',
        rates: { exalted: 200 },
        items: [{ id: 'divine', name: 'Divine Orb' }],
      },
      items: [
        { id: 'an-audience-with-the-king', name: 'An Audience with the King' },
        { id: 'soul-core-of-azcapa', name: 'Soul Core of Azcapa' },
      ],
      lines: [
        {
          id: 'an-audience-with-the-king',
          primaryValue: 1.5,
          volumePrimaryValue: 62,
          sparkline: { totalChange: 20, data: [0, 5, 10, 15, 20] },
        },
        {
          id: 'soul-core-of-azcapa',
          primaryValue: 0.8,
          volumePrimaryValue: 12,
        },
      ],
    });
    const audience = exchangeDetails.get('an audience with the king');
    expect(audience?.priceEx).toBe(300);
    expect(audience?.volumeLevel).toBe('높음');
    expect(audience?.trend?.length).toBe(5);
    expect(audience?.trend?.[audience.trend.length - 1]).toBe(300);
    expect(audience?.change24h).toBeCloseTo(4.3, 1);
    expect(exchangeDetails.get('soul core of azcapa')?.priceEx).toBe(160);

    const scoutDetails = parsePoe2ScoutEconomyDetails({
      CurrentPage: 1,
      Pages: 1,
      Total: 1,
      Items: [
        {
          ApiId: 'greater-essence-of-haste',
          Text: 'Greater Essence of Haste',
          CurrentPrice: 92.4,
          CurrentQuantity: 40,
          PriceLogs: [
            null,
            { Price: 84, Time: '2026-12-09T00:00:00Z', Quantity: 35 },
            { Price: 80, Time: '2026-12-08T00:00:00Z', Quantity: 28 },
          ],
        },
      ],
    });
    const haste = scoutDetails.get('greater essence of haste');
    expect(haste?.priceEx).toBe(92.4);
    expect(haste?.trend).toEqual([80, 84, 92.4]);
    expect(haste?.change24h).toBe(10);
    expect(haste?.volumeLevel).toBe('보통');

    const ninjaLeagues = parsePoeNinjaLeagues({
      economyLeagues: [
        { name: 'Conquerors of Wraeclast', hardcore: false, isPrivate: false },
        { name: 'Private Test', hardcore: false, isPrivate: true },
        { name: 'Early Access', hardcore: false, indexed: false },
      ],
    });
    const scoutLeagues = parsePoe2ScoutLeagues([
      { Value: 'Conquerors of Wraeclast', IsCurrent: true, DivinePrice: 128.5 },
      { Value: 'Old Archived League', IsCurrent: false, DivinePrice: 500 },
      { Value: 'Standard', IsCurrent: false, DivinePrice: 1669 },
    ]);
    const officialLeagues = parseOfficialTradeLeagues({
      result: [{ id: 'Hardcore', realm: 'poe2', text: 'Hardcore' }],
    });
    const mergedLeagues = mergeDiscoveredLeagues([...ninjaLeagues, ...scoutLeagues, ...officialLeagues]);
    expect(mergedLeagues[0].slug).toBe('Conquerors of Wraeclast');
    expect(mergedLeagues[0].isLive).toBe(true);
    expect(mergedLeagues[0].divineExRate).toBe(128.5);
    expect(mergedLeagues.some((l) => l.slug === 'Early Access')).toBe(false);
    expect(mergedLeagues.filter((l) => l.labelKo === '하드코어 정복자').map((l) => l.slug))
      .toEqual(['HC Conquerors of Wraeclast']);
    expect(mergedLeagues.some((l) => l.slug === 'Private Test')).toBe(false);
    expect(mergedLeagues.some((l) => l.slug === 'Old Archived League')).toBe(false);
    expect(mergedLeagues.some((l) => l.slug === 'Standard')).toBe(true);
    expect(mergedLeagues.some((l) => l.slug === 'Hardcore')).toBe(true);
  });
});
