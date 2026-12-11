import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TradeStatSearchResults } from '../src/components/TradeStatSearch';
import {
  normalizeTradeStatDictionary,
  searchTradeStats,
  tradeStatTemplateMatches,
  type TradeStatDictionaryPayload,
} from '../src/services/tradeStatDictionary';

const filePayload = JSON.parse(
  fs.readFileSync(path.resolve('public/data/poe2-kakao-stats-ko.json'), 'utf8'),
) as TradeStatDictionaryPayload;

const newest = [
  ['explicit.stat_175767143', '4초마다 재생으로 인한 초당 생명력 회복 #당 생명력 4 회복', 'Every 4 seconds, Recover 4 Life for every # Life Recovery per second from Regeneration'],
  ['explicit.stat_1993713050', '처치한 적의 2미터 내에 있는 적들에게 과잉살상 피해의 #%를 줌', 'Deal #% of Overkill damage to enemies within 2 metres of the enemy killed'],
  ['explicit.stat_2830644599', '마무리 타격 한계치 #% 증가', '#% increased Culling Strike Threshold'],
  ['explicit.stat_2940260479', '직접 사용하는 강타 스킬이 추가 여진 유발', 'Slam Skills you use yourself cause an additional Aftershock'],
  ['explicit.stat_3102607795', '에너지 보호막 최대치의 #%를 기절 한계치에 추가', 'Add #% of maximum Energy Shield to your Stun Threshold'],
  ['explicit.stat_3231324164', '반경 내 소형 패시브 스킬이 에너지 보호막 최대치의 #%를 기절 한계치에 추가도 부여', 'Small Passive Skills in Radius also grant Add #% of maximum Energy Shield to your Stun Threshold'],
  ['rune.stat_183811881', '기절 및 상태 이상 한계치 #', '# to Stun and Ailment Threshold'],
  ['explicit.stat_4029077262', '최초 일격 시 대상 동결', 'Freezes targets with Opening Blows'],
] as const;

describe('versioned Trade2 bilingual stat dictionary', () => {
  it('adds the 8064 and 8065 deltas without losing the prior canonical dictionary', () => {
    const dictionary = normalizeTradeStatDictionary(filePayload);
    expect(dictionary).toHaveLength(8165);
    expect(new Set(dictionary.map((entry) => entry.id))).toHaveLength(8165);
    for (const [id, textKo, textEn] of newest) {
      expect(dictionary.find((entry) => entry.id === id)).toMatchObject({ id, textKo, textEn });
    }
    expect(dictionary.some((entry) => entry.id === 'skill.wolf_pack')).toBe(true);
  });

  it('deduplicates identical grouped rows by canonical ID and rejects conflicting translations', () => {
    const row = { id: 'explicit.stat_1', group: 'explicit', textKo: '피해 # 증가', textEn: '# increased Damage' };
    expect(normalizeTradeStatDictionary({ source: 'test', count: 2, pairs: [row, { ...row }] })).toEqual([row]);
    expect(() => normalizeTradeStatDictionary({
      source: 'test', count: 2, pairs: [row, { ...row, textKo: '다른 번역' }],
    })).toThrow(/conflicting/i);
  });

  it('searches by exact ID, bilingual text, and concrete numeric ranges replacing # placeholders', () => {
    const dictionary = normalizeTradeStatDictionary(filePayload);
    expect(searchTradeStats(dictionary, '4029077262')).toEqual([
      expect.objectContaining({ id: 'explicit.stat_4029077262', textKo: '최초 일격 시 대상 동결' }),
    ]);
    expect(searchTradeStats(dictionary, 'Opening Blows')[0]?.id).toBe('explicit.stat_4029077262');
    expect(tradeStatTemplateMatches('#% increased Culling Strike Threshold', '25% increased Culling Strike Threshold')).toBe(true);
    expect(tradeStatTemplateMatches('기절 및 상태 이상 한계치 #', '기절 및 상태 이상 한계치 18-24')).toBe(true);
    expect(searchTradeStats(dictionary, '마무리 타격 한계치 25% 증가')[0]?.id).toBe('explicit.stat_2830644599');
  });

  it('renders one canonical search row with group, ID, and both official translations', () => {
    const row = normalizeTradeStatDictionary(filePayload).find((entry) => entry.id === 'explicit.stat_4029077262')!;
    const html = renderToStaticMarkup(<TradeStatSearchResults entries={[row]} league="Standard" />);
    expect(html).toContain('최초 일격 시 대상 동결');
    expect(html).toContain('Freezes targets with Opening Blows');
    expect(html).toContain('explicit.stat_4029077262');
    expect(html).toContain('비고정');
    expect(html).toContain('poe.kakaogames.com/trade2/search/poe2/Standard');
  });
});
