import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TradeStatSearchResults, tradeStatCoverageLabel } from '../src/components/TradeStatSearch';
import {
  mergeTradeStatDictionaries,
  normalizeTradeStatDictionary,
  searchTradeStats,
  tradeStatTemplateMatches,
  type TradeStatDictionaryPayload,
} from '../src/services/tradeStatDictionary';

const historicalPayload = JSON.parse(
  fs.readFileSync(path.resolve('public/data/poe2-kakao-stats-ko.json'), 'utf8'),
) as TradeStatDictionaryPayload;
const currentPayload = JSON.parse(
  fs.readFileSync(path.resolve('public/data/poe2-kakao-stats-ko-current.json'), 'utf8'),
) as TradeStatDictionaryPayload & Record<string, unknown>;

const priorVerified = [
  ['explicit.stat_175767143', '4초마다 재생으로 인한 초당 생명력 회복 #당 생명력 4 회복', 'Every 4 seconds, Recover 4 Life for every # Life Recovery per second from Regeneration'],
  ['explicit.stat_1993713050', '처치한 적의 2미터 내에 있는 적들에게 과잉살상 피해의 #%를 줌', 'Deal #% of Overkill damage to enemies within 2 metres of the enemy killed'],
  ['explicit.stat_2830644599', '마무리 타격 한계치 #% 증가', '#% increased Culling Strike Threshold'],
  ['explicit.stat_2940260479', '직접 사용하는 강타 스킬이 추가 여진 유발', 'Slam Skills you use yourself cause an additional Aftershock'],
  ['explicit.stat_3102607795', '에너지 보호막 최대치의 #%를 기절 한계치에 추가', 'Add #% of maximum Energy Shield to your Stun Threshold'],
  ['explicit.stat_3231324164', '반경 내 소형 패시브 스킬이 에너지 보호막 최대치의 #%를 기절 한계치에 추가도 부여', 'Small Passive Skills in Radius also grant Add #% of maximum Energy Shield to your Stun Threshold'],
  ['rune.stat_183811881', '기절 및 상태 이상 한계치 #', '# to Stun and Ailment Threshold'],
  ['explicit.stat_4029077262', '최초 일격 시 대상 동결', 'Freezes targets with Opening Blows'],
] as const;

const latestCheckpoints = [
  ['skill.sand_blink', '스킬 부여: #레벨 모래 점멸', 'Grants Skill: Level # Sand Blink'],
  ['rune.stat_3177172878', '이 아이템에 장착한 다른 우상이 결속된 속성의 혜택을 받음', 'Other Idols socketed in this item gain the benefits of their Bonded modifiers'],
  ['fractured.stat_316295639', '반경 내 소형 패시브 스킬이 에너지 보호막 최대치의 #%를 상태 이상 한계치에 추가도 부여', 'Small Passive Skills in Radius also grant Add #% of maximum Energy Shield to your Ailment Threshold'],
  ['fractured.stat_3231324164', '반경 내 소형 패시브 스킬이 에너지 보호막 최대치의 #%를 기절 한계치에 추가도 부여', 'Small Passive Skills in Radius also grant Add #% of maximum Energy Shield to your Stun Threshold'],
  ['rune.stat_1551750347', '결속됨: 유발하는 부패 #% 증가', 'Bonded: #% increased Decay inflicted'],
  ['rune.stat_4185805262', '마나를 200 사용한 후 다음 식물 스킬이 과성장', 'After spending 200 mana your next Plant skill will be Overgrown'],
  ['rune.stat_4267287107', '결속됨: 격노 효과 #% 증가', 'Bonded: #% increased effects of Rage'],
  ['fractured.stat_2954116742|27290', '할당 묵직한 검', 'Allocates Heavy Blade'],
  ['fractured.stat_2954116742|62001', '할당 날카로운 폭풍', 'Allocates Sharpened Storm'],
  ['fractured.stat_2954116742|63659', '할당 교묘한 구조물', 'Allocates Clever Construction'],
  ['rune.stat_1993713050', '처치한 적의 2미터 내에 있는 적들에게 과잉살상 피해의 #%를 줌', 'Deal #% of Overkill damage to enemies within 2 metres of the enemy killed'],
] as const;

describe('versioned Trade2 bilingual stat dictionary', () => {
  it('pins the byte-audited 8103-row current join and its verified checkpoints', () => {
    const dictionary = normalizeTradeStatDictionary(currentPayload);
    expect(currentPayload).toMatchObject({
      verifiedAt: '2026-12-11T16:36:43Z',
      globalSha256: '785e7a4eb12d0e3afb8eaf771ecaff9651a7b96814f8f433fdf18de8694b2b43',
      kakaoSha256: '0c0acccf193ba70d2ec2610efb2d946009b9884996fabc9742157608662e0226',
      canonicalSha256: '913297338ee7f0bc93bbc6ea7d984dbacb86d38f73ac58aeee3614638a8b682e',
      snapshotSha256: '0e46ad7d05bea8142a4d0efc095631f6071481106d972dfe6fee343c582210b2',
      globalSourceFile: 'www.pathofexile.com-stats-62ba8f60f53fb84c85c8a511e1ca56e943479115e12e003b6ef2f2df3f6a8d67.json',
      kakaoSourceFile: 'poe.kakaogames.com-stats-e2e6b2b70d3962ea6d978924d166792e1c8ea087f365c4e4681b70ecfaecc7ba.json',
      count: 8103,
    });
    expect(dictionary).toHaveLength(8103);
    expect(new Set(dictionary.map((entry) => entry.id))).toHaveLength(8103);
    for (const [id, textKo, textEn] of [...priorVerified, ...latestCheckpoints]) {
      expect(dictionary.find((entry) => entry.id === id)).toMatchObject({ id, textKo, textEn });
    }
    expect(dictionary.some((entry) => entry.id === 'skill.wolf_pack')).toBe(true);
    const { source, count, pairs } = currentPayload;
    const canonical = JSON.stringify({ source, count, pairs }) + '\n';
    expect(createHash('sha256').update(canonical).digest('hex')).toBe(currentPayload.canonicalSha256);
  });

  it('uses current translations by ID while retaining 118 historical-only lookups', () => {
    const dictionary = mergeTradeStatDictionaries(currentPayload, historicalPayload);
    expect(dictionary).toMatchObject({ currentCount: 8103, legacyOnlyCount: 118 });
    expect(dictionary.entries).toHaveLength(8221);
    const currentRow = dictionary.entries.find((entry) => entry.id === 'skill.life_remnants');
    expect(currentRow).toMatchObject({
      textKo: '스킬 부여: #레벨 생명력 잔류물',
      textEn: 'Grants Skill: Level # Life Remnants',
    });
    expect(currentRow?.legacyOnly).toBeUndefined();
    expect(dictionary.entries.find((entry) => entry.id === 'crafted.stat_2954116742|13407')).toMatchObject({
      textKo: '할당 심장 분쇄', textEn: 'Allocates Heartbreaking', legacyOnly: true,
    });
  });

  it('deduplicates identical grouped rows by canonical ID and rejects conflicting translations', () => {
    const row = { id: 'explicit.stat_1', group: 'explicit', textKo: '피해 # 증가', textEn: '# increased Damage' };
    expect(normalizeTradeStatDictionary({ source: 'test', count: 2, pairs: [row, { ...row }] })).toEqual([row]);
    expect(() => normalizeTradeStatDictionary({
      source: 'test', count: 2, pairs: [row, { ...row, textKo: '다른 번역' }],
    })).toThrow(/conflicting/i);
  });

  it('searches by exact ID, bilingual text, and concrete numeric ranges replacing # placeholders', () => {
    const dictionary = mergeTradeStatDictionaries(currentPayload, historicalPayload).entries;
    expect(searchTradeStats(dictionary, '4029077262')).toEqual([
      expect.objectContaining({ id: 'explicit.stat_4029077262', textKo: '최초 일격 시 대상 동결' }),
    ]);
    expect(searchTradeStats(dictionary, 'Freezes targets with Opening Blows')[0]?.id).toBe('explicit.stat_4029077262');
    expect(tradeStatTemplateMatches('#% increased Culling Strike Threshold', '25% increased Culling Strike Threshold')).toBe(true);
    expect(tradeStatTemplateMatches('기절 및 상태 이상 한계치 #', '기절 및 상태 이상 한계치 18-24')).toBe(true);
    expect(searchTradeStats(dictionary, '마무리 타격 한계치 25% 증가')[0]?.id).toBe('explicit.stat_2830644599');
  });

  it('prefers current text ties before limiting while preserving exact legacy ID lookup', () => {
    const current = {
      id: 'crafted.stat_current', group: 'crafted', textKo: '같은 문구', textEn: 'Same text',
    };
    const legacy = {
      id: 'explicit.stat_legacy', group: 'explicit', textKo: '같은 문구', textEn: 'Same text', legacyOnly: true,
    };
    expect(searchTradeStats([legacy, current], 'Same text', 1)).toEqual([current]);
    expect(searchTradeStats([current, legacy], 'explicit.stat_legacy', 1)).toEqual([legacy]);
  });

  it('renders one canonical search row with group, ID, and both official translations', () => {
    const row = mergeTradeStatDictionaries(currentPayload, historicalPayload).entries
      .find((entry) => entry.id === 'explicit.stat_4029077262')!;
    const html = renderToStaticMarkup(<TradeStatSearchResults entries={[row]} league="Standard" />);
    expect(html).toContain('최초 일격 시 대상 동결');
    expect(html).toContain('Freezes targets with Opening Blows');
    expect(html).toContain('explicit.stat_4029077262');
    expect(html).toContain('비고정');
    expect(html).toContain('poe.kakaogames.com/trade2/search/poe2/Standard');
  });

  it('marks historical-only rows without altering their exact Trade2 ID', () => {
    const row = mergeTradeStatDictionaries(currentPayload, historicalPayload).entries
      .find((entry) => entry.id === 'crafted.stat_2954116742|13407')!;
    const html = renderToStaticMarkup(<TradeStatSearchResults entries={[row]} league="Standard" />);
    expect(html).toContain('crafted.stat_2954116742|13407');
    expect(html).toContain('레거시');
    expect(html).toContain('현재 검색 미지원');
    expect(html).not.toContain('href=');
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('Trade2 dictionary asset fallback', () => {
  const row = { id: 'explicit.stat_1', group: 'explicit', textKo: '피해 # 증가', textEn: '# increased Damage' };
  const payload = { source: 'current', count: 1, pairs: [row] };

  it('rejects a truncated current asset and keeps valid current rows when the truncated asset is historical', () => {
    const truncated = { ...payload, pairs: [] };
    expect(() => mergeTradeStatDictionaries(truncated, payload)).toThrow(/Invalid Trade2/);
    expect(() => mergeTradeStatDictionaries({ ...truncated, count: 0 }, payload)).toThrow(/Empty current/);
    expect(mergeTradeStatDictionaries(payload, truncated)).toMatchObject({ entries: [row], historicalAvailable: false });
  });

  it('keeps a valid current glossary when the optional historical asset fails', async () => {
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('-current.json')
      ? Response.json(payload)
      : new Response(null, { status: 503 })));
    const { loadTradeStatDictionary } = await import('../src/services/tradeStatDictionary');
    const dictionary = await loadTradeStatDictionary();
    expect(dictionary).toEqual({
      entries: [row], currentCount: 1, legacyOnlyCount: 0, historicalAvailable: false,
    });
    expect(tradeStatCoverageLabel(dictionary)).toBe('글로벌 · 카카오 최신 1개 · 레거시 사전 미사용');
  });

  it('rejects a missing current glossary even when the historical asset is valid', async () => {
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('-current.json')
      ? new Response(null, { status: 503 })
      : Response.json({ ...payload, source: 'historical' })));
    const { loadTradeStatDictionary } = await import('../src/services/tradeStatDictionary');
    await expect(loadTradeStatDictionary()).rejects.toThrow('HTTP 503');
  });
});
