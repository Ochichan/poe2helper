import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { joinTrade2StatTemplates, joinTrade2StaticDictionaries, parseTrade2SyncOptions } from '../scripts/sync-kakao-trade2-ko.mjs';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import {
  POE2_AFFIX_TEMPLATES,
  POE2_ITEM_BASES,
  POE2_UNIQUE_ITEMS,
  createDefaultCharms,
  createDefaultFlasks,
} from '../src/data/poe2ItemCatalog';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { DEFAULT_BUILD_CONFIG } from '../src/engine/buildConfigEngine';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import { exportPob2XmlDetailed, mapBuildSettingsToPob, parsePob2Xml } from '../src/engine/pob2XmlCodec';
import { buildPobItemText, isEmptyGearSlot } from '../src/engine/pobItemText';
import {
  KO_MOD_PATTERNS,
  hasHangul,
  pobUniqueBase,
  resolveUniqueForPob,
  translateBaseTypeToPob,
  translateModLineToPob,
} from '../src/engine/pobKoToEn';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

interface Expected {
  engine: Record<
    string,
    { itemsWritten: number; itemsRead: number; notCountedBefore: number; notCounted: string[]; unmappedSettings: number }
  >;
  translations: Record<string, string | null>;
}
const expected: Expected = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'tests', 'fixtures', 'pob2-ko', 'expected.json'), 'utf8'),
);

const builds: Array<[string, Pob2BuildState]> = [
  ['default', createInitialPob2State()],
  ...BUILD_PRESETS.map((preset): [string, Pob2BuildState] => [`preset:${preset.id}`, resolveBuildPreset(bundle.tree, preset).state]),
];

/** Every modifier line the app's own data holds, with the build or catalogue entry that holds it. */
function collectCorpus(): Set<string> {
  const lines = new Set<string>();
  for (const base of POE2_ITEM_BASES) base.implicitMods.forEach((l) => lines.add(l));
  for (const affix of POE2_AFFIX_TEMPLATES) lines.add(affix.modLine);
  for (const unique of POE2_UNIQUE_ITEMS) unique.modLines.forEach((l) => lines.add(l));
  for (const jewel of bundle.socketables.jewels) jewel.stats.forEach((l) => lines.add(l));
  for (const flask of createDefaultFlasks()) flask.modLines.forEach((l) => lines.add(l));
  for (const charm of createDefaultCharms(6)) charm.modLines.forEach((l) => lines.add(l));
  for (const [, state] of builds) {
    for (const slot of Object.values(state.gear)) slot.modLines.forEach((l) => lines.add(l));
    for (const slot of Object.values(state.weaponSet2 ?? {})) slot.modLines.forEach((l) => lines.add(l));
    for (const item of [...(state.flasks ?? []), ...(state.charms ?? [])]) item.modLines.forEach((l) => lines.add(l));
  }
  return lines;
}

function unescapeXml(text: string): string {
  return text.replace(/&(lt|gt|amp|apos|quot);/g, (_all, name: string) => ({ lt: '<', gt: '>', amp: '&', apos: "'", quot: '"' })[name]!);
}

/** The text of each `<Item>` element of an exported file. */
function itemTexts(xml: string): string[] {
  return [...xml.matchAll(/<Item id="\d+">\n([\s\S]*?)\n\s*<\/Item>/g)].map((m) => unescapeXml(m[1]));
}

/** Lines of an item text that follow the `Implicits:` header, which is where modifier lines start. */
function modifierLines(text: string): string[] {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.startsWith('Implicits:'));
  return at === -1 ? [] : lines.slice(at + 1);
}

describe('translateModLineToPob', () => {
  it('passes English through unchanged', () => {
    for (const line of ['+100 to maximum Life', '20% increased Spell Damage', 'Grants Skill: Lightning Bolt']) {
      expect(translateModLineToPob(line)).toEqual({ text: line, translated: false });
    }
  });

  it('keeps the numbers of a Korean line', () => {
    expect(translateModLineToPob('모든 능력치 +38')).toEqual({ text: '+38 to all Attributes', translated: true });
    expect(translateModLineToPob('주문 피해 120% 증가')).toEqual({ text: '120% increased Spell Damage', translated: true });
    expect(translateModLineToPob('화염 저항 -12%')).toEqual({ text: '-12% to Fire Resistance', translated: true });
    expect(translateModLineToPob('번개 피해 6~58 추가')).toEqual({ text: 'Adds 6 to 58 Lightning Damage', translated: true });
    expect(translateModLineToPob('최대 생명력 +1,200')).toEqual({ text: '+1200 to maximum Life', translated: true });
    expect(translateModLineToPob('마나 재생 속도 12.5% 증가')).toEqual({ text: '12.5% increased Mana Regeneration Rate', translated: true });
    expect(translateModLineToPob('공격 시 번개 피해 12~45 추가')).toEqual({ text: 'Adds 12 to 45 Lightning Damage to Attacks', translated: true });
    expect(translateModLineToPob('주문 시 화염 피해 8~16 추가')).toEqual({ text: 'Adds 8 to 16 Fire Damage to Spells', translated: true });
    expect(translateModLineToPob('모든 화염 스킬 레벨 +3')).toEqual({ text: '+3 to Level of all Fire Skills', translated: true });
    expect(translateModLineToPob('치명타 명중 확률 +2.5%')).toEqual({ text: '+2.5% to Critical Hit Chance', translated: true });
    expect(translateModLineToPob('적 처치 시 생명력 18 획득')).toEqual({ text: 'Gain 18 Life per Enemy Killed', translated: true });
    expect(translateModLineToPob('초당 최대 생명력의 1.5% 재생')).toEqual({ text: 'Regenerate 1.5% of Life per second', translated: true });
    expect(translateModLineToPob('유발하는 출혈 강도 22% 증가')).toEqual({ text: '22% increased Magnitude of Bleeding you inflict', translated: true });
    expect(translateModLineToPob('소환수 모든 원소 저항 +12%')).toEqual({ text: 'Minions have +12% to all Elemental Resistances', translated: true });
  });

  it('writes a percentage range as its middle value', () => {
    expect(translateModLineToPob('플라스크 생명력 회복 30~40% 증가')).toEqual({
      text: '35% increased Life Recovery from Flasks',
      translated: true,
    });
  });

  it('drops a trailing note in parentheses', () => {
    expect(translateModLineToPob('카오스 피해 88% 증가 (Betrayal of Aldur 원소→카오스 변환)').text).toBe('88% increased Chaos Damage');
    expect(translateModLineToPob('플라스크 충전 초당 0.3 획득 (암시)').text).toBe('Flasks gain 0.3 charges per Second');
  });

  it('returns an unknown Korean line unchanged and untranslated', () => {
    for (const line of ['굴절 확률 +12%', '국부 물리 피해 증가 접두', '반경 내 배정 소형 노드당 주문 피해 +4%']) {
      expect(translateModLineToPob(line)).toEqual({ text: line, translated: false });
    }
  });

  it('uses only anchored patterns, so a line with extra words does not match a shorter pattern', () => {
    expect(translateModLineToPob('적에게 주문 피해 20% 증가').translated).toBe(false);
    for (const [pattern] of KO_MOD_PATTERNS) expect(pattern.source.startsWith('^') && pattern.source.endsWith('$')).toBe(true);
  });

  it('has a pattern table of real size', () => {
    expect(KO_MOD_PATTERNS.length).toBeGreaterThan(250);
  });
});

describe('Korean content of the app against the expected translations', () => {
  const corpus = collectCorpus();
  const korean = [...corpus].filter(hasHangul).sort();

  it('knows every Korean line the app data holds', () => {
    const missing = korean.filter((line) => !(line in expected.translations));
    expect(missing).toEqual([]);
  });

  it('translates each line to the stored English wording', () => {
    const actual: Record<string, string | null> = {};
    for (const line of Object.keys(expected.translations)) {
      const result = translateModLineToPob(line);
      actual[line] = result.translated ? result.text : null;
    }
    expect(actual).toEqual(expected.translations);
  });

  it('leaves no Hangul in a translated line', () => {
    for (const english of Object.values(expected.translations)) if (english) expect(hasHangul(english)).toBe(false);
  });

  it('translates at least 90% of the Korean lines in the app data', () => {
    const translated = korean.filter((line) => translateModLineToPob(line).translated).length;
    expect(translated / korean.length).toBeGreaterThan(0.9);
  });
});

describe('translateBaseTypeToPob', () => {
  it('maps catalogue base names', () => {
    expect(translateBaseTypeToPob('조율 마법봉')).toBe('Attuned Wand');
    expect(translateBaseTypeToPob('타살리오 집중구')).toBe('Tasalian Focus');
    expect(translateBaseTypeToPob('매사냥꾼 재킷')).toBe("Falconer's Jacket");
  });

  it('maps the generic placeholders of the presets to real bases', () => {
    expect(translateBaseTypeToPob('에너지 보호막 장화')).toBe('Sekhema Sandals');
    expect(translateBaseTypeToPob('활 (Bow)')).toBe('Fanatic Bow');
    expect(translateBaseTypeToPob('궁극의 생명력 플라스크')).toBe('Ultimate Life Flask');
  });

  it('passes English through and returns null for an unknown Korean name', () => {
    expect(translateBaseTypeToPob('Attuned Wand')).toBe('Attuned Wand');
    expect(translateBaseTypeToPob('Falconer Jacket')).toBe("Falconer's Jacket");
    expect(translateBaseTypeToPob('알 수 없는 기반')).toBeNull();
    expect(translateBaseTypeToPob('')).toBeNull();
  });

  it('gives every base type in the app data a PoB2 name', () => {
    const names = new Set<string>();
    for (const base of POE2_ITEM_BASES) if (!base.nameKo.includes('(1.0)')) names.add(base.nameKo);
    for (const [, state] of builds) {
      for (const slot of Object.values(state.gear)) if (!isEmptyGearSlot(slot)) names.add(slot.baseType);
      for (const item of [...(state.flasks ?? []), ...(state.charms ?? [])]) names.add(item.baseType);
    }
    const unknown = [...names].filter((name) => translateBaseTypeToPob(name) === null);
    expect(unknown).toEqual([]);
  });
});

describe('resolveUniqueForPob', () => {
  it('finds every catalogue unique by its Korean name', () => {
    for (const unique of POE2_UNIQUE_ITEMS) {
      expect(resolveUniqueForPob(unique.nameKo, unique.nameEn)).toBe(unique.nameEn);
      expect(resolveUniqueForPob(unique.nameKo)).toBe(unique.nameEn);
      expect(pobUniqueBase(unique.nameEn)).not.toBeNull();
    }
  });

  it('finds a unique named inside a preset item name', () => {
    expect(resolveUniqueForPob("아찌리의 경멸 (Atziri's Disdain · ES+생명력 이중 방어)")).toBe("Atziri's Disdain");
    expect(resolveUniqueForPob('아스트라멘티스(Astramentis) · 전능력치 스태킹 목걸이')).toBe('Astramentis');
  });

  it('does not take an ordinary item for a unique', () => {
    expect(resolveUniqueForPob('성소의 왕관')).toBeNull();
    expect(resolveUniqueForPob('수호자의 중량 허리띠')).toBeNull();
  });
});

describe('exported item text', () => {
  it('writes PoB2 wording for the default build and every preset', () => {
    for (const [id, state] of builds) {
      const { xml } = exportPob2XmlDetailed(state, bundle);
      const texts = itemTexts(xml);
      const expectedBuild = expected.engine[id];
      expect(expectedBuild, id).toBeDefined();
      expect(texts.length, id).toBe(expectedBuild.itemsWritten);

      // The base line is the third line of an item text, or the second for a normal or magic item.
      for (const text of texts) {
        const lines = text.split('\n');
        expect(hasHangul(lines[2] ?? ''), `${id}: base line of ${lines[1]}`).toBe(false);
      }
      const hangul = new Set(texts.flatMap(modifierLines).filter(hasHangul));
      const expectedHangul = new Set(expectedBuild.notCounted.filter(hasHangul));
      expect([...hangul].sort(), id).toEqual([...expectedHangul].sort());
    }
  });

  it('writes a catalogue unique with PoB2 rarity, title and base', () => {
    const state = createInitialPob2State();
    const unique = POE2_UNIQUE_ITEMS.find((u) => u.id === 'uniq-headhunter')!;
    const slot = { ...state.gear.belt, nameKo: unique.nameKo, baseType: unique.baseTypeKo, modLines: unique.modLines };
    const text = buildPobItemText(slot);
    expect(text.split('\n').slice(0, 3)).toEqual(['Rarity: UNIQUE', 'Headhunter', 'Heavy Belt']);
  });

  it('treats the placeholder bases for nothing equipped as empty slots', () => {
    const state = createInitialPob2State();
    for (const baseType of ['', '보조 장비 없음', '무기 없음', '빈 슬롯 (양손 지팡이)']) {
      expect(isEmptyGearSlot({ ...state.gear.offhand, baseType })).toBe(true);
    }
    expect(isEmptyGearSlot(state.gear.weapon)).toBe(false);
  });

  it('writes the translated lines of a catalogue jewel', () => {
    const jewel = bundle.socketables.jewels.find((j) => j.id === 'jewel-ruby-dmg')!;
    const state: Pob2BuildState = { ...createInitialPob2State(), socketedJewels: { '61419': jewel.id } };
    const { xml } = exportPob2XmlDetailed(state, bundle);
    const text = itemTexts(xml).find((t) => t.includes(jewel.nameEn))!;
    expect(modifierLines(text)).toEqual(['18% increased Attack Damage', '14% increased Armour', '+45 to maximum Life', '+12% to Fire Resistance']);
  });
});

describe('settings sent to PoB2', () => {
  it('maps the default settings', () => {
    const { inputs, customLines, unmapped } = mapBuildSettingsToPob(createInitialPob2State());
    expect(inputs.resistancePenalty).toBe(-60);
    expect(inputs["questAct 3Jiquani's MachinariumBlackjaw"]).toBe(false);
    expect(inputs['questAct 1Ogham ManorCandlemass']).toBe(false);
    expect(['questAct 1FreythornKing In The Mists', 'questAct 3Azak BogIgnagduk', 'questInterlude 3Kriar VillageLythara'].map((k) => inputs[k])).toEqual([true, true, true]);
    expect(inputs.enemyFireResist).toBe(30);
    expect(inputs.enemyLevel).toBe(82);
    expect(inputs.enemyPhysicalDamage).toBe(DEFAULT_BUILD_CONFIG.enemyHitDamage);
    expect(customLines).toEqual([]);
    expect(unmapped.some((line) => line.includes('모든 조건부 줄 적용'))).toBe(true);
  });

  it('maps acts, quest rewards, conditions, enemy and custom lines', () => {
    const base = createInitialPob2State();
    const state: Pob2BuildState = {
      ...base,
      enemyResPct: 40,
      enemyLevel: 84,
      config: {
        resistPenaltyActs: 3,
        quest: { spirit: 60, life: 20, fireResPct: 10, coldResPct: 0, lightningResPct: 10 },
        conditions: { lowLife: true, fullLife: false, enemyShocked: true, parrying: true },
        customModLines: ['최대 생명력 +100', '모르는 한국어 줄', '+5 to Spirit'],
        enemyDamageTakenIncPct: 15,
        enemyHitDamage: 5000,
      },
    };
    const { inputs, customLines, unmapped } = mapBuildSettingsToPob(state);
    expect(inputs.resistancePenalty).toBe(-30);
    expect(inputs["questAct 3Jiquani's MachinariumBlackjaw"]).toBe(true);
    expect(inputs['questAct 1ClearfellBeira']).toBe(false);
    expect(inputs['questAct 1Ogham ManorCandlemass']).toBe(true);
    expect(['questAct 1FreythornKing In The Mists', 'questAct 3Azak BogIgnagduk', 'questInterlude 3Kriar VillageLythara'].map((k) => inputs[k])).toEqual([true, true, false]);
    expect(inputs.conditionLowLife).toBe(true);
    expect(inputs.conditionFullLife).toBeUndefined();
    expect(inputs.conditionEnemyShocked).toBe(true);
    expect(inputs.enemyColdResist).toBe(40);
    expect(inputs.enemyLevel).toBe(84);
    expect(inputs.enemyPhysicalDamage).toBe(5000);
    expect(customLines).toEqual(['Nearby Enemies take 15% increased Damage', '+100 to maximum Life', '+5 to Spirit']);
    expect(unmapped.some((line) => line.includes('쳐내기 또는 막기 중'))).toBe(true);
    expect(unmapped.some((line) => line.includes('모르는 한국어 줄'))).toBe(true);
  });

  it('derives the resistance penalty from the level when no act is set', () => {
    const base = createInitialPob2State();
    expect(mapBuildSettingsToPob({ ...base, level: 50 }).inputs.resistancePenalty).toBe(-40);
    expect(mapBuildSettingsToPob({ ...base, level: 20 }).inputs.resistancePenalty).toBe(0);
  });

  it('lets an explicit pobConfig entry win and writes the settings into the XML', () => {
    const base = createInitialPob2State();
    const state: Pob2BuildState = {
      ...base,
      pobConfig: { resistancePenalty: -10, customFlag: true },
      config: { ...DEFAULT_BUILD_CONFIG, customModLines: ['+7 to Spirit'] },
    };
    const result = exportPob2XmlDetailed(state, bundle);
    expect(result.xml).toContain('<Input name="resistancePenalty" number="-10"/>');
    expect(result.xml).not.toContain('number="-60"');
    expect(result.xml).toContain('<Input name="customFlag" boolean="true"/>');
    expect(result.xml).toContain('<Input name="enemyLevel" number="82" source="wraeclast-ledger"/>');
    expect(result.xml).toContain('<CustomModifierBlock title="Wraeclast Ledger" enabled="true">+7 to Spirit</CustomModifierBlock>');
    expect(result.xml).toContain("name=\"questAct 3Jiquani&apos;s MachinariumBlackjaw\"");
    expect(result.unmappedSettings.length).toBeGreaterThan(0);
  });

  it('does not read the derived inputs back as PoB2 settings', () => {
    const state: Pob2BuildState = { ...createInitialPob2State(), pobConfig: { enemyIsBoss: 'Pinnacle' } };
    const back = parsePob2Xml(exportPob2XmlDetailed(state, bundle).xml, bundle);
    expect(back?.pobConfig).toEqual({ enemyIsBoss: 'Pinnacle' });
  });

  it('reports the unmapped settings of each build as in the fixture', () => {
    for (const [id, state] of builds) {
      expect(exportPob2XmlDetailed(state, bundle).unmappedSettings.length, id).toBe(expected.engine[id].unmappedSettings);
    }
  });

  it('translates official Kakao Trade2 client phrasings and joins stable-ID static/stat dictionaries', () => {
    expect(translateModLineToPob('생명력 최대치 +85')).toEqual({ text: '+85 to maximum Life', translated: true });
    expect(translateModLineToPob('마나 최대치 +60')).toEqual({ text: '+60 to maximum Mana', translated: true });
    expect(translateModLineToPob('에너지 보호막 최대치 +120')).toEqual({ text: '+120 to maximum Energy Shield', translated: true });
    expect(translateModLineToPob('에너지 보호막 최대치 18% 증가')).toEqual({ text: '18% increased maximum Energy Shield', translated: true });
    expect(translateModLineToPob('튕겨내기 평점 22% 증가')).toEqual({ text: '22% increased Deflection Rating', translated: true });
    expect(translateModLineToPob('발견하는 아이템 희귀도 25% 증가')).toEqual({ text: '25% increased Rarity of Items found', translated: true });

    const staticJoined = joinTrade2StaticDictionaries(
      { result: [{ id: 'Currency', entries: [{ id: 'divine', text: 'Divine Orb' }] }] },
      { result: [{ id: 'Currency', entries: [{ id: 'divine', text: '신성한 오브' }, { id: 'only-kr', text: '미매칭' }] }] },
    );
    expect(staticJoined).toEqual([
      { id: 'divine', category: 'Currency', nameKo: '신성한 오브', nameEn: 'Divine Orb' },
    ]);

    const statJoined = joinTrade2StatTemplates(
      { result: [{ id: 'explicit', entries: [{ id: 'explicit.stat_3299347043', text: '# to maximum Life' }] }] },
      { result: [{ id: 'explicit', entries: [{ id: 'explicit.stat_3299347043', text: '생명력 최대치 #' }] }] },
    );
    expect(statJoined).toEqual([
      { id: 'explicit.stat_3299347043', group: 'explicit', textKo: '생명력 최대치 #', textEn: '# to maximum Life' },
    ]);
  });

  it('reads archived Trade2 paths and timestamps in both CLI forms', () => {
    const at = '2026-12-11T20:00:48Z';
    const separate = ['--stats-current', '--stats-en', 'raw/en.json', '--stats-ko', 'raw/ko.json', '--verified-at', at];
    const inline = ['--stats-current', '--stats-en=raw/en.json', '--stats-ko=raw/ko.json', `--verified-at=${at}`];
    const expected = { 'stats-current': true, 'stats-en': 'raw/en.json', 'stats-ko': 'raw/ko.json', 'verified-at': at };
    expect(parseTrade2SyncOptions(separate)).toEqual(expected);
    expect(parseTrade2SyncOptions(inline)).toEqual(expected);
    expect(() => parseTrade2SyncOptions(['--stats-en'])).toThrow();
    expect(() => parseTrade2SyncOptions(['--stats-en=', '--stats-ko='])).toThrow();
  });

  it('skips stat IDs with ambiguous variants in either locale and deduplicates identical entries', () => {
    const manifest = (entries: string[][]) => ({
      result: [{ id: 'explicit', entries: entries.map(([id, text]) => ({ id, text })) }],
    });
    const en = manifest([['z', 'Life'], ['a', 'Mana'], ['x', 'Area'], ['x', 'Map'], ['y', 'Damage']]);
    const ko = manifest([['z', '생명력'], ['z', '생명력'], ['x', '지역'], ['y', '피해'], ['y', '지도 피해'], ['a', '마나']]);
    ko.result[0].entries.push({ id: 'only-ko', text: '한국어 원본에만 있는 문구' });
    expect(joinTrade2StatTemplates(en, ko).map(({ id, textEn, textKo }) => [id, textEn, textKo]))
      .toEqual([['a', 'Mana', '마나'], ['z', 'Life', '생명력']]);

    const duplicateGroup = (text: string) => ({
      result: [
        { id: 'explicit', entries: [{ id: 'same-id', text }] },
        { id: 'implicit', entries: [{ id: 'same-id', text }] },
      ],
    });
    expect(joinTrade2StatTemplates(duplicateGroup('Same text'), duplicateGroup('같은 문구'))).toEqual([]);
  });

});
