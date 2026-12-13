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
  ['implicit.stat_1964837119', '이 무기로 매복 명중 시 방어구 # 파괴', 'Ambushing Hits with this weapon Break # Armour'],
  ['rune.stat_2881298780', '#~# 물리 가시 피해', '# to # Physical Thorns damage'],
  ['explicit.stat_2886964002', '주문 피해 #% 증폭', '#% more Spell Damage'],
  ['explicit.stat_3217704906', '주문 피해 #% 증폭', '#% more Spell Damage'],
  ['explicit.stat_586295982', '주문 피해 #% 증폭', '#% more Spell Damage'],
  ['explicit.stat_239953100', '모든 덫 스킬 레벨 #', '# to Level of all Trap Skills'],
  ['implicit.stat_2439995214', '균열이 #%의 초과 확률로 1회 추가 파생', 'Fissures Branch an additional time'],
  ['explicit.stat_1538237135', '혼백 없음', 'Has No Spirit'],
  ['skill.trap_lightning_beam', '스킬 부여: #레벨 도관', 'Grants Skill: Level # Conduit'],
  ['explicit.stat_3868419741', '접근해 있는 동료들이 플레이어의\n주 무기 피해의 #%와 동일한 추가 공격 피해 획득', 'Allies in your Presence gain added Attack Damage equal\nto #% of your main hand Weapon\'s damage'],
  ['fractured.stat_3217704906', '주문 피해 #% 증폭', '#% more Spell Damage'],
  ['explicit.stat_4228756144', '물리 피해의 #%를 카오스 피해로 획득', '#% of Physical Damage taken as Chaos Damage'],
  ['desecrated.stat_239953100', '모든 덫 스킬 레벨 #', '# to Level of all Trap Skills'],
  ['fractured.stat_239953100', '모든 덫 스킬 레벨 #', '# to Level of all Trap Skills'],
  ['skill.poison_coating', '스킬 부여: #레벨 DNT Poison Coating', 'Grants Skill: Level # DNT Poison Coating'],
  ['desecrated.stat_586295982', '주문 피해 #% 증폭', '#% more Spell Damage'],
  ['skill.radiance', '스킬 부여: #레벨 광휘', 'Grants Skill: Level # Radiance'],
  ['skill.blessing_of_lunaris', '스킬 부여: #레벨 루나리스의 축복', 'Grants Skill: Level # Blessing of Lunaris'],
  ['explicit.stat_3686924792', '5초마다 번갈아 적용:\n방어도 #% 증가\n회피 #% 증가', 'Alternating every 5 seconds:\n#% increased Armour\n#% increased Evasion Rating'],
  ['implicit.stat_2041668411', '물리 피해가 고정 유발', 'Physical Damage is Pinning'],
  ['skill.shadowstep', '스킬 부여: #레벨 그림자걸음', 'Grants Skill: Level # Shadowstep'],
  ['explicit.forgemarked|16', '제련의 징표 업그레이드', 'Upgrading Forgemark'],
  ['implicit.stat_2427429583', '흘려보내기의 추가 지속시간 #초', 'Parried lasts for an additional # second'],
  ['skill.fangs_of_agnar', '스킬 부여: #레벨 아그나의 송곳니', 'Grants Skill: Level # Fangs of Agnar'],
  ['explicit.stat_177874018', '주 무기의 힘 요구사항 무시', 'Ignore Strength Requirements of main hand Weapon'],
  ['fractured.stat_2886964002', '주문 피해 #% 증폭', '#% more Spell Damage'],
  ['skill.fungal_terrain', '스킬 부여: #레벨 곰팡이 지형', 'Grants Skill: Level # Fungal Terrain'],
  ['explicit.stat_3725547027', '음영 생명력 최대치 #% 증가', 'Shades have #% increased maximum Life'],
  ['implicit.stat_2177210146', '고유 적에게 마무리 타격 가능', 'Culling Strike against Unique Enemies'],
  ['implicit.stat_3314057862', '플레이어가 유발한 점화가 0.5초 동안 1.5미터 내에 머무르는\n다른 적들에게 확산', 'Ignites you inflict spread to other Enemies that\nstay within 1.5 metres for 0.5 seconds'],
  ['skill.shadow_illusion', '스킬 부여: #레벨 그림자 환상', 'Grants Skill: Level # Shadow Illusion'],
  ['explicit.forgemarked|17', '제련의 징표 업그레이드 (무기)', 'Upgrading Forgemark (Weapons)'],
  ['explicit.forgemarked|18', '제련의 징표 업그레이드 (방어구)', 'Upgrading Forgemark (Armour)'],
] as const;

describe('versioned Trade2 bilingual stat dictionary', () => {
  it('pins the byte-audited 8359-row current join and its verified checkpoints', () => {
    const dictionary = normalizeTradeStatDictionary(currentPayload);
    expect(currentPayload).toMatchObject({
      verifiedAt: '2026-12-11T22:42:09Z',
      globalSha256: '7d45d8bdeadf24bf9b75fe02c4c97b794c9ca404374d24d8382204094bf1a78c',
      kakaoSha256: '17c20a3e96c1cfaa4241766c77d1222d2df46a13be4438d45dae54affe326e67',
      canonicalSha256: 'c414ca68a48ef299cd04eaab82af186c83dc801727c9c5d79d02ec19d8039f26',
      snapshotSha256: 'fd0fdfc35bca6f748e78934a0ba445449820c19a4a4e8a575384b76c318a8d37',
      globalSourceFile: 'www.pathofexile.com-stats-7d45d8bdeadf24bf9b75fe02c4c97b794c9ca404374d24d8382204094bf1a78c.json',
      kakaoSourceFile: 'poe.kakaogames.com-stats-17c20a3e96c1cfaa4241766c77d1222d2df46a13be4438d45dae54affe326e67.json',
      count: 8359,
    });
    expect(dictionary).toHaveLength(8359);
    expect(new Set(dictionary.map((entry) => entry.id))).toHaveLength(8359);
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
    expect(dictionary).toMatchObject({ currentCount: 8359, legacyOnlyCount: 118 });
    expect(dictionary.entries).toHaveLength(8477);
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

  it('keeps mixed-language templates, bare values and flexible spacing searchable', () => {
    expect(tradeStatTemplateMatches('방어도 # Armour', '방어도   42 armour')).toBe(true);
    expect(tradeStatTemplateMatches('#', '12–15')).toBe(true);
    expect(tradeStatTemplateMatches('방어도 # Armour', '방어도 42')).toBe(false);
    expect(tradeStatTemplateMatches('방어도 #', '42')).toBe(false);
  });

  it('matches the projectile damage roll while keeping both distance thresholds and the starting bonus fixed', () => {
    const dictionary = normalizeTradeStatDictionary(currentPayload);
    const id = 'explicit.stat_4097623660';
    const row = dictionary.find((entry) => entry.id === id)!;
    for (const template of [row.textEn, row.textKo]) {
      const copied = template.replace('#', '25');
      expect(searchTradeStats(dictionary, copied).map((entry) => entry.id)).toContain(id);
      for (const changed of [copied.replace('3.5', '3.6'), copied.replace('7', '8'), copied.replace('0%', '5%')]) {
        expect(tradeStatTemplateMatches(template, changed)).toBe(false);
      }
    }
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

  it('shows the Korean Trade2 group on actual pseudo, sanctum, desecrated and augment rows', () => {
    const entries = normalizeTradeStatDictionary(currentPayload);
    for (const [group, korean] of [
      ['pseudo', '유사'], ['sanctum', '성역'], ['desecrated', '훼손된'], ['rune', '증강물'],
    ]) {
      const entry = entries.find(row => row.group === group)!;
      const html = renderToStaticMarkup(<TradeStatSearchResults entries={[entry]} league="Standard" />);
      expect(html).toContain(`<span class="meta-chip">${korean}</span>`);
    }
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
