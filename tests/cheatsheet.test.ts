import { describe, expect, it } from 'vitest';
import {
  deathContentLabel,
  entryMatchesProfile,
  guessDeathContent,
  matchCheatSheetForZone,
  searchCheatSheets,
  topDangers,
} from '../src/engine/cheatsheetEngine';
import {
  analyzeDeaths,
  LEGACY_AUTO_DEATH_NOTE,
  migrateDeathLogs,
  type DeathDefenceNow,
} from '../src/engine/deathAnalysisEngine';
import { CHEAT_SHEETS } from '../src/data/cheatsheetData';
import { GENERIC_DEATH_CONTENTS, type CheatEntry, type CheatSheet, type DeathDamageType, type DeathLogEntry } from '../src/types/cheatsheet';

function sheet(id: string, over: Partial<CheatSheet> = {}): CheatSheet {
  return {
    id,
    nameKo: `${id}-이름`,
    nameEn: `${id}-name`,
    category: 'mechanic',
    summaryKo: `${id} 요약`,
    patch: '0.5',
    verification: 'verified',
    zoneKeywords: [],
    keyFacts: [],
    sections: [],
    sources: [],
    ...over,
  };
}

function entry(id: string, over: Partial<CheatEntry> = {}): CheatEntry {
  return { id, nameKo: `${id}-항목`, text: `${id} 본문`, ...over };
}

const SHEETS: CheatSheet[] = [
  sheet('breach', { nameKo: '균열', nameEn: 'Breach', zoneKeywords: ['breach', '균열'] }),
  sheet('breach-lord', { nameKo: '균열 군주', nameEn: 'Breach Lord', zoneKeywords: ['breach lord', 'xesht'] }),
  sheet('empty-kw', { zoneKeywords: [] }),
];

describe('matchCheatSheetForZone', () => {
  it('matches by substring, case-insensitively', () => {
    expect(matchCheatSheetForZone(SHEETS, 'The BREACH Hive')?.id).toBe('breach');
  });
  it('matches Korean keywords', () => {
    expect(matchCheatSheetForZone(SHEETS, '균열 지역')?.id).toBe('breach');
  });
  it('prefers the longest matching keyword', () => {
    expect(matchCheatSheetForZone(SHEETS, 'Breach Lord Arena')?.id).toBe('breach-lord');
  });
  it('returns null for empty zone, no match, and empty keyword lists', () => {
    expect(matchCheatSheetForZone(SHEETS, '')).toBeNull();
    expect(matchCheatSheetForZone(SHEETS, 'Random Place')).toBeNull();
    expect(matchCheatSheetForZone([sheet('x')], 'anything')).toBeNull();
  });
});

describe('searchCheatSheets', () => {
  const a = sheet('a', {
    nameKo: '알파',
    sections: [{ id: 's1', titleKo: '섹션', kind: 'rules', entries: [entry('e1', { text: '불꽃 장판' })] }],
  });
  const b = sheet('b', {
    nameKo: '불꽃 의식',
    sections: [
      {
        id: 's2',
        titleKo: '섹션2',
        kind: 'rules',
        entries: [entry('e2', { note: '불꽃 주의' })],
      },
    ],
  });
  const c = sheet('c', {
    nameKo: '씨',
    sections: [
      {
        id: 's3',
        titleKo: '표',
        kind: 'table',
        table: { columns: ['이름', '효과'], rows: [['가', '얼음'], ['나', '불꽃 폭발']] },
      },
      { id: 's4', titleKo: '규칙', kind: 'rules', entries: [entry('e3', { nameEn: 'Flame' })] },
    ],
  });
  const d = sheet('d', { nameKo: '무관' });

  it('returns every sheet in input order for an empty query', () => {
    const res = searchCheatSheets([a, b, c, d], '   ');
    expect(res.map((r) => r.sheet.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(res.every((r) => r.sheetMatched && r.hits.length === 0)).toBe(true);
  });
  it('puts name matches first and counts entry hits', () => {
    const res = searchCheatSheets([a, b, c, d], ' 불꽃 ');
    expect(res.map((r) => r.sheet.id)).toEqual(['b', 'a', 'c']);
    expect(res[0].sheetMatched).toBe(true);
    expect(res[0].hits).toEqual([{ sectionId: 's2', entryId: 'e2' }]);
    expect(res[1].sheetMatched).toBe(false);
  });
  it('adds table row hits as row-<index>', () => {
    const res = searchCheatSheets([c], '불꽃');
    expect(res[0].hits).toEqual([{ sectionId: 's3', entryId: 'row-1' }]);
  });
  it('searches English names and drops sheets with no match', () => {
    const res = searchCheatSheets([a, c, d], 'flame');
    expect(res.map((r) => r.sheet.id)).toEqual(['c']);
    expect(res[0].hits).toEqual([{ sectionId: 's4', entryId: 'e3' }]);
  });
  it('matches damage chips in Korean and English when the prose does not', () => {
    const phys = sheet('phys', {
      sections: [
        {
          id: 'boss',
          titleKo: '보스',
          kind: 'bosses',
          entries: [entry('slam', { text: '그림자를 보고 구릅니다.', damage: ['물리'] })],
        },
      ],
    });
    expect(searchCheatSheets([phys], '물리')[0]?.hits).toEqual([{ sectionId: 'boss', entryId: 'slam' }]);
    expect(searchCheatSheets([phys], 'physical')[0]?.hits).toEqual([{ sectionId: 'boss', entryId: 'slam' }]);
    expect(searchCheatSheets([phys], '화염')).toEqual([]);
  });
  it('orders by hit count descending and keeps input order on ties', () => {
    const many = sheet('many', {
      sections: [{ id: 'm', titleKo: 'm', kind: 'rules', entries: [entry('1', { text: 'xx' }), entry('2', { text: 'xx' })] }],
    });
    const one1 = sheet('one1', { sections: [{ id: 'm', titleKo: 'm', kind: 'rules', entries: [entry('1', { text: 'xx' })] }] });
    const one2 = sheet('one2', { sections: [{ id: 'm', titleKo: 'm', kind: 'rules', entries: [entry('1', { text: 'xx' })] }] });
    expect(searchCheatSheets([one1, one2, many], 'xx').map((r) => r.sheet.id)).toEqual(['many', 'one1', 'one2']);
  });
});

describe('entryMatchesProfile', () => {
  it('is true only when a tag is in the profile', () => {
    expect(entryMatchesProfile(entry('a', { buildTags: ['life', 'melee'] }), ['melee'])).toBe(true);
    expect(entryMatchesProfile(entry('a', { buildTags: ['life'] }), ['es'])).toBe(false);
    expect(entryMatchesProfile(entry('a'), ['es'])).toBe(false);
  });
});

describe('topDangers', () => {
  const s = sheet('danger', {
    sections: [
      {
        id: 'avoid',
        titleKo: '피할 것',
        kind: 'avoid',
        entries: [
          entry('c1', { severity: 'caution' }),
          entry('d1', { severity: 'danger', buildTags: ['es'] }),
          entry('good', { severity: 'good' }),
          entry('nosev'),
        ],
      },
      { id: 'tips', titleKo: '팁', kind: 'tips', entries: [entry('ignored', { severity: 'fatal' })] },
      {
        id: 'boss',
        titleKo: '보스',
        kind: 'bosses',
        entries: [entry('f1', { severity: 'fatal' }), entry('d2', { severity: 'danger' }), entry('c2', { severity: 'caution', buildTags: ['es'] })],
      },
    ],
  });
  it('sorts by severity then original order without a profile', () => {
    expect(topDangers(s, 10).map((e) => e.id)).toEqual(['f1', 'd1', 'd2', 'c1', 'c2']);
  });
  it('puts profile matches first with a profile', () => {
    expect(topDangers(s, 10, ['es']).map((e) => e.id)).toEqual(['d1', 'c2', 'f1', 'd2', 'c1']);
  });
  it('applies the limit', () => {
    expect(topDangers(s, 2).map((e) => e.id)).toEqual(['f1', 'd1']);
  });
});

describe('guessDeathContent and deathContentLabel', () => {
  it('returns the sheet id for a sheet zone', () => {
    expect(guessDeathContent(SHEETS, 'Breach Hive')).toBe('breach');
  });
  it('returns map for a map zone and campaign for a campaign zone', () => {
    expect(guessDeathContent(SHEETS, 'Mesa Wastes')).toBe('map');
    expect(guessDeathContent(SHEETS, 'Clearfell')).toBe('campaign');
  });
  it('labels sheets, generic ids, and unknown ids', () => {
    expect(deathContentLabel(SHEETS, 'breach')).toBe('균열');
    expect(deathContentLabel(SHEETS, 'map')).toBe('일반 지도');
    expect(deathContentLabel(SHEETS, 'campaign')).toBe('캠페인');
    expect(deathContentLabel(SHEETS, undefined)).toBe('기타');
    expect(deathContentLabel(SHEETS, 'nope')).toBe('기타');
  });
});

describe('migrateDeathLogs', () => {
  const base = (over: Partial<DeathLogEntry>): DeathLogEntry => ({
    id: 'x',
    timestamp: '10:00',
    zone: 'z',
    damageType: '미분류',
    mapModNote: '',
    ...over,
  });
  it('reclassifies legacy auto entries', () => {
    const logs = [base({ id: '1', damageType: '지속피해(DoT)', mapModNote: LEGACY_AUTO_DEATH_NOTE })];
    const out = migrateDeathLogs(logs);
    expect(out[0].damageType).toBe('미분류');
    expect(out[0].mapModNote).toBe('');
  });
  it('leaves other entries untouched and returns the same reference when unchanged', () => {
    const logs = [
      base({ id: '1', damageType: '지속피해(DoT)', mapModNote: '직접 입력' }),
      base({ id: '2', damageType: '화염', mapModNote: LEGACY_AUTO_DEATH_NOTE }),
    ];
    expect(migrateDeathLogs(logs)).toBe(logs);
  });
  it('keeps untouched entries when others change', () => {
    const keep = base({ id: 'k', damageType: '물리' });
    const out = migrateDeathLogs([keep, base({ id: 'm', damageType: '지속피해(DoT)', mapModNote: LEGACY_AUTO_DEATH_NOTE })]);
    expect(out[0]).toBe(keep);
  });
});

describe('analyzeDeaths', () => {
  let n = 0;
  const log = (damageType: DeathDamageType, over: Partial<DeathLogEntry> = {}): DeathLogEntry => ({
    id: `d${n++}`,
    timestamp: '10:00',
    zone: 'z',
    damageType,
    mapModNote: '',
    ...over,
  });
  const many = (type: DeathDamageType, count: number) => Array.from({ length: count }, () => log(type));
  const DEF: DeathDefenceNow = {
    eleResPct: 60,
    eleResCapPct: 75,
    chaosResPct: -20,
    chaosResCapPct: 75,
    physMitigationPct: 40,
    physMaxHit: 12345,
    eleMaxHit: 6789,
    life: 1000,
    es: 500,
  };
  const run = (logs: DeathLogEntry[], over: Partial<Parameters<typeof analyzeDeaths>[0]> = {}) =>
    analyzeDeaths({ logs, defence: null, mapRuns: [], modLabels: {}, sheets: [], ...over });
  const find = (a: ReturnType<typeof analyzeDeaths>, id: string) => a.findings.find((f) => f.id === id);

  it('returns exactly the empty finding for no logs', () => {
    const a = run([]);
    expect(a.findings).toEqual([
      { id: 'empty', severity: 'jade', titleKo: '기록된 사망이 없습니다', detailKo: '게임 로그 감시를 켜면 사망이 자동으로 쌓입니다.' },
    ]);
    expect(a.total).toBe(0);
    expect(a.byDamage.map((r) => r.sharePct)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('adds the classify finding with exact strings', () => {
    const a = run([...many('미분류', 2), log('물리')]);
    expect(a.unclassified).toBe(2);
    expect(a.classified).toBe(1);
    expect(a.findings[0]).toEqual({
      id: 'classify',
      severity: 'gold',
      titleKo: '미분류 사망 2회',
      detailKo: '게임의 사망 요약 화면에서 가장 많이 받은 피해 속성을 골라 주세요. 피해 속성 진단에는 분류한 기록만 반영됩니다.',
      action: { kind: 'classify' },
    });
  });

  it('reports need-more under 3 classified deaths and omits damage and modifier findings', () => {
    const a = run([...many('화염', 2), ...many('미분류', 1)], { defence: DEF });
    expect(a.findings.map((f) => f.id)).toEqual(['classify', 'need-more']);
    expect(find(a, 'need-more')).toEqual({
      id: 'need-more',
      severity: 'jade',
      titleKo: '진단까지 기록이 더 필요합니다',
      detailKo: '분류한 사망이 2회입니다. 3회부터 피해 속성별 취약점을 진단합니다.',
    });
  });

  it('computes byDamage shares and elementalCount over classified logs', () => {
    const a = run([...many('화염', 2), log('냉기'), log('물리'), ...many('미분류', 4)]);
    expect(a.byDamage.map((r) => r.type)).toEqual(['물리', '화염', '냉기', '번개', '카오스', '지속피해(DoT)']);
    expect(a.byDamage.map((r) => r.sharePct)).toEqual([25, 50, 25, 0, 0, 0]);
    expect(a.elementalCount).toBe(3);
  });

  describe('elemental finding', () => {
    const logs = [log('화염'), log('화염'), log('냉기'), log('번개'), ...many('물리', 3)];
    it('with defence below cap', () => {
      const f = find(run(logs, { defence: DEF }), 'ele-res')!;
      expect(f.severity).toBe('crimson');
      expect(f.titleKo).toBe('원소 저항 60%, 상한까지 15% 부족');
      expect(f.detailKo).toBe('분류한 사망 7회 중 4회가 원소 피해입니다. 화염 2회, 냉기 1회, 번개 1회.');
      expect(f.action).toEqual({ kind: 'build', focus: 'ele' });
    });
    it('with defence at cap', () => {
      const f = find(run(logs, { defence: { ...DEF, eleResPct: 75 } }), 'ele-pool')!;
      expect(f.severity).toBe('gold');
      expect(f.titleKo).toBe('원소 저항은 상한 75%, 원소 한 방 한계 6,789');
      expect(f.detailKo).toBe(
        '분류한 사망 7회 중 4회가 원소 피해입니다. 저항이 상한이므로 생명력과 에너지 보호막 총량을 늘려야 합니다.',
      );
      expect(f.action).toEqual({ kind: 'build', focus: 'pool' });
    });
    it('without defence', () => {
      const f = find(run(logs), 'ele-res')!;
      expect(f.severity).toBe('gold');
      expect(f.titleKo).toBe('원소 피해 사망 4회');
      expect(f.detailKo).toBe('빌드 탭에 장비와 패시브를 입력하면 저항 부족분을 계산합니다.');
      expect(f.action).toEqual({ kind: 'build', focus: 'ele' });
    });
    it('uses the 0.3 share boundary and the 2 count minimum', () => {
      expect(find(run([...many('화염', 3), ...many('물리', 7)]), 'ele-res')).toBeDefined();
      expect(find(run([...many('화염', 3), ...many('물리', 8)]), 'ele-res')).toBeUndefined();
      expect(find(run([log('화염'), ...many('물리', 2)]), 'ele-res')).toBeUndefined();
    });
  });

  describe('chaos finding', () => {
    const logs = [...many('카오스', 2), ...many('물리', 1), ...many('화염', 1)];
    it('without defence', () => {
      const f = find(run(logs), 'chaos-res')!;
      expect(f.titleKo).toBe('카오스 피해 사망 2회');
      expect(f.detailKo).toBe('빌드 탭에 장비와 패시브를 입력하면 저항 부족분을 계산합니다.');
      expect(f.action).toEqual({ kind: 'build', focus: 'chaos' });
    });
    it('below cap is crimson when negative, gold otherwise', () => {
      const neg = find(run(logs, { defence: DEF }), 'chaos-res')!;
      expect(neg.severity).toBe('crimson');
      expect(neg.titleKo).toBe('카오스 저항 -20% (상한 75%)');
      expect(neg.detailKo).toBe('분류한 사망 4회 중 2회가 카오스 피해입니다.');
      const pos = find(run(logs, { defence: { ...DEF, chaosResPct: 10 } }), 'chaos-res')!;
      expect(pos.severity).toBe('gold');
    });
    it('at cap points to the pool', () => {
      const f = find(run(logs, { defence: { ...DEF, chaosResPct: 75 } }), 'chaos-res')!;
      expect(f.severity).toBe('gold');
      expect(f.titleKo).toBe('카오스 저항은 상한 75%');
      expect(f.detailKo).toBe(
        '분류한 사망 4회 중 2회가 카오스 피해입니다. 저항이 상한이므로 생명력과 에너지 보호막 총량을 늘려야 합니다.',
      );
      expect(f.action).toEqual({ kind: 'build', focus: 'pool' });
    });
    it('uses the 0.25 share boundary', () => {
      expect(find(run([...many('카오스', 2), ...many('물리', 6)]), 'chaos-res')).toBeDefined();
      expect(find(run([...many('카오스', 2), ...many('물리', 7)]), 'chaos-res')).toBeUndefined();
    });
  });

  describe('physical finding', () => {
    const logs = [...many('물리', 2), ...many('냉기', 1)];
    it('with defence', () => {
      const f = find(run(logs, { defence: DEF }), 'phys')!;
      expect(f.titleKo).toBe('물리 피해 감소 40%, 물리 한 방 한계 12,345');
      expect(f.detailKo).toBe('분류한 사망 3회 중 2회가 물리 피해입니다.');
      expect(f.action).toEqual({ kind: 'build', focus: 'phys' });
    });
    it('without defence', () => {
      const f = find(run(logs), 'phys')!;
      expect(f.titleKo).toBe('물리 피해 사망 2회');
      expect(f.detailKo).toBe('빌드 탭에 장비와 패시브를 입력하면 저항 부족분을 계산합니다.');
    });
    it('uses the 0.25 share boundary', () => {
      expect(find(run([...many('물리', 2), ...many('냉기', 6)]), 'phys')).toBeDefined();
      expect(find(run([...many('물리', 2), ...many('냉기', 7)]), 'phys')).toBeUndefined();
    });
  });

  it('flags DoT deaths with a regex action', () => {
    const f = find(run([...many('지속피해(DoT)', 2), log('물리')]), 'dot')!;
    expect(f.titleKo).toBe('지속 피해 사망 2회');
    expect(f.detailKo).toBe('장판과 상태 이상에서 죽고 있습니다. 불타는 지대와 회복 속도 감소 지도를 정규식으로 걸러 내세요.');
    expect(f.action).toEqual({ kind: 'regex', modIds: ['ws-burn', 'ws-recov'] });
  });

  it('leaves the DoT regex action to the repeated-modifier finding when that one covers the same modifiers', () => {
    const tagged = { modIds: ['ws-burn', 'ws-recov'] };
    const a = run([log('지속피해(DoT)', tagged), log('지속피해(DoT)', tagged), log('지속피해(DoT)', tagged)]);
    expect(find(a, 'dot')!.action).toBeUndefined();
    expect(find(a, 'mods')!.action).toEqual({ kind: 'regex', modIds: ['ws-burn', 'ws-recov'] });
  });

  describe('mods', () => {
    const logs = [
      log('물리', { modIds: ['ws-burn', 'ws-pen'] }),
      log('물리', { modIds: ['ws-burn', 'ws-pen', 'ws-crit'] }),
      log('물리', { modIds: ['ws-burn'] }),
      log('물리', { modIds: ['ws-temp'] }),
    ];
    it('orders byMod by count then label with id fallback', () => {
      const a = run(logs, { modLabels: { 'ws-burn': '불타는 지대', 'ws-pen': '관통' } });
      expect(a.byMod).toEqual([
        { modId: 'ws-burn', labelKo: '불타는 지대', count: 3 },
        { modId: 'ws-pen', labelKo: '관통', count: 2 },
        { modId: 'ws-crit', labelKo: 'ws-crit', count: 1 },
        { modId: 'ws-temp', labelKo: 'ws-temp', count: 1 },
      ]);
    });
    it('emits one finding for rows with count >= 2', () => {
      const a = run(logs, { modLabels: { 'ws-burn': '불타는 지대', 'ws-pen': '관통' } });
      const f = find(a, 'mods')!;
      expect(f.titleKo).toBe('사망과 겹친 지도 속성 2개');
      expect(f.detailKo).toBe('불타는 지대 3회, 관통 2회');
      expect(f.action).toEqual({ kind: 'regex', modIds: ['ws-burn', 'ws-pen'] });
    });
    it('includes every modifier that appears on at least two deaths', () => {
      const four = ['a', 'b', 'c', 'd'].flatMap((id) => [log('물리', { modIds: [id] }), log('물리', { modIds: [id] })]);
      const f = find(run(four), 'mods')!;
      expect(f.titleKo).toBe('사망과 겹친 지도 속성 4개');
      expect(f.detailKo).toBe('a 2회, b 2회, c 2회, d 2회');
      expect(f.action).toEqual({ kind: 'regex', modIds: ['a', 'b', 'c', 'd'] });
    });
    it('is skipped when no mod reaches 2', () => {
      expect(find(run([log('물리', { modIds: ['a'] }), ...many('물리', 2)]), 'mods')).toBeUndefined();
    });
  });

  describe('content', () => {
    const sheets = [sheet('breach', { nameKo: '균열' })];
    it('orders byContent by count then label, treating undefined as other', () => {
      const a = run(
        [
          log('물리', { contentId: 'map' }),
          log('물리', { contentId: 'breach' }),
          log('물리', { contentId: 'breach' }),
          log('미분류'),
        ],
        { sheets },
      );
      expect(a.byContent).toEqual([
        { contentId: 'breach', labelKo: '균열', count: 2, sharePct: 50 },
        { contentId: 'other', labelKo: '기타', count: 1, sharePct: 25 },
        { contentId: 'map', labelKo: '일반 지도', count: 1, sharePct: 25 },
      ]);
    });
    it('flags a cheat sheet with repeated deaths', () => {
      const a = run([log('물리', { contentId: 'breach' }), log('냉기', { contentId: 'breach' }), log('물리', { contentId: 'map' })], {
        sheets,
      });
      const f = find(a, 'content')!;
      expect(f.titleKo).toBe('균열에서 2회 사망');
      expect(f.detailKo).toBe('이 콘텐츠의 위험 요소 목록을 다시 확인하세요.');
      expect(f.action).toEqual({ kind: 'cheatsheet', sheetId: 'breach' });
    });
    it('ignores generic ids, single deaths, and low shares', () => {
      expect(find(run(many('물리', 3).map((l) => ({ ...l, contentId: 'map' })), { sheets }), 'content')).toBeUndefined();
      const one = [log('물리', { contentId: 'breach' }), log('물리'), log('물리')];
      expect(find(run(one, { sheets }), 'content')).toBeUndefined();
      const low = [log('물리', { contentId: 'breach' }), log('물리', { contentId: 'breach' }), ...many('냉기', 5)];
      expect(find(run(low, { sheets }), 'content')).toBeUndefined();
    });
    it('still applies content when classified is under 3', () => {
      const a = run(
        [log('미분류', { contentId: 'breach' }), log('미분류', { contentId: 'breach' }), log('미분류', { contentId: 'breach' })],
        { sheets },
      );
      expect(a.findings.map((f) => f.id)).toEqual(['classify', 'need-more', 'content']);
    });
  });

  describe('deathsPerHour', () => {
    it('is null under 600 seconds', () => {
      expect(run(many('물리', 1), { mapRuns: [{ durationSec: 599, deaths: 3 }] }).deathsPerHour).toBeNull();
      expect(run(many('물리', 1)).deathsPerHour).toBeNull();
    });
    it('rounds to one decimal from 600 seconds', () => {
      expect(run(many('물리', 1), { mapRuns: [{ durationSec: 600, deaths: 1 }] }).deathsPerHour).toBe(6);
      expect(
        run(many('물리', 1), { mapRuns: [{ durationSec: 1000, deaths: 1 }, { durationSec: 1100, deaths: 1 }] }).deathsPerHour,
      ).toBe(3.4);
    });
  });
});

describe('shipped cheat sheet data', () => {
  it('has unique sheet ids and unique entry and section ids inside each sheet', () => {
    expect(new Set(CHEAT_SHEETS.map((sheet) => sheet.id)).size).toBe(CHEAT_SHEETS.length);
    for (const sheet of CHEAT_SHEETS) {
      const sectionIds = sheet.sections.map((section) => section.id);
      expect(new Set(sectionIds).size, `${sheet.id} sections`).toBe(sectionIds.length);
      // Pins and the cheat.pin command address a row by `<sheetId>:<entryId>`.
      const entryIds = sheet.sections.flatMap((section) => section.entries ?? []).map((entry) => entry.id);
      expect(new Set(entryIds).size, `${sheet.id} entries`).toBe(entryIds.length);
    }
  });

  it('gives every sheet a source, lower-case zone keywords and content in every section', () => {
    for (const sheet of CHEAT_SHEETS) {
      expect(sheet.sources.length, sheet.id).toBeGreaterThan(0);
      for (const source of sheet.sources) expect(source.url, sheet.id).toMatch(/^https:\/\//);
      for (const keyword of sheet.zoneKeywords) expect(keyword, sheet.id).toBe(keyword.toLowerCase());
      for (const section of sheet.sections) {
        const size = section.table ? section.table.rows.length : (section.entries ?? []).length;
        expect(size, `${sheet.id}/${section.id}`).toBeGreaterThan(0);
        for (const tableRow of section.table?.rows ?? []) {
          expect(tableRow.length, `${sheet.id}/${section.id}`).toBe(section.table!.columns.length);
        }
      }
    }
  });

  it('opens the right sheet for the area ids and zone names the game log writes', () => {
    const idFor = (zone: string) => matchCheatSheetForZone(CHEAT_SHEETS, zone)?.id ?? null;
    expect(idFor('G2_13')).toBe('sekhemas');
    expect(idFor('세케마의 시련')).toBe('sekhemas');
    expect(idFor('G3_10_Airlock')).toBe('chaos-trial');
    expect(idFor('The Trial of Chaos')).toBe('chaos-trial');
    expect(idFor('BreachDomain_01')).toBe('breach');
    expect(idFor('RitualLeagueBoss')).toBe('ritual');
    expect(idFor('IncursionTemple')).toBe('vaal-temple');
    expect(idFor('영혼의 우물')).toBe('abyss');
    expect(idFor('사바나 (15티어)')).toBeNull();
    expect(idFor('해안 은신처')).toBeNull();
  });

  it('never matches a sheet without zone keywords, and keeps the generic death contents apart from sheet ids', () => {
    for (const sheet of CHEAT_SHEETS) expect(Object.keys(GENERIC_DEATH_CONTENTS)).not.toContain(sheet.id);
    expect(guessDeathContent(CHEAT_SHEETS, '사바나 (15티어)')).toBe('map');
  });
});
