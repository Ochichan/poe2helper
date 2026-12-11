import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import {
  BUILD_ITEM_TEXT_MAX_CHARS,
  BUILD_ITEM_TEXT_TOTAL_MAX_CHARS,
  capItemTextBudget,
  isCompleteBuildState,
} from '../src/engine/buildStateGuard';
import { encodePob2BuildCode } from '../src/engine/pob2Engine';
import {
  exportPob2Xml,
  exportPob2XmlDetailed,
  importUniversalBuildCode,
  parsePob2Xml,
  parsePob2XmlDetailed,
} from '../src/engine/pob2XmlCodec';
import {
  buildPobCharmText,
  buildPobFlaskText,
  buildPobItemText,
  charmSlotFromPobItemText,
  findAllocatesName,
  flaskSlotFromPobItemText,
  gearSlotFromPobItemText,
  gearTextSignature,
  parsePobItemText,
  socketableNames,
} from '../src/engine/pobItemText';
import { translateBaseTypeToPob, translateModLineToPob } from '../src/engine/pobKoToEn';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const FIXTURE_DIR = path.resolve(process.cwd(), 'tests', 'fixtures');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};
const names = socketableNames(bundle.socketables);
const fixture = (name: string): string => fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8');
const STORM = 'pob2-codec/sorceress-stormweaver.xml';

const imported = (xml: string) => {
  const result = parsePob2XmlDetailed(xml, bundle);
  expect(result).not.toBeNull();
  return result!;
};

const pobCode = (xml: string): string => zlib.deflateSync(Buffer.from(xml)).toString('base64url');
const wrap = (inner: string, build = '<Build level="80" className="Witch" ascendClassName="None"/>'): string =>
  `<PathOfBuilding2>${build}${inner}</PathOfBuilding2>`;
const time = async <T>(run: () => Promise<T> | T): Promise<{ result: T; ms: number }> => {
  const start = performance.now();
  const result = await run();
  return { result, ms: performance.now() - start };
};

describe('linear-time parsing of item text and Korean translations', () => {
  const spaces = ' '.repeat(200_000);

  it('reads a mod line made of 200,000 spaces in linear time', () => {
    const text = `Rarity: RARE\nA\nRuby Ring\nImplicits: 0\na${spaces}b\n+10 to maximum Life${spaces}(implicit)`;
    const start = performance.now();
    const parsed = parsePobItemText(text);
    expect(performance.now() - start).toBeLessThan(500);
    expect(parsed.modLines).toContain('+10 to maximum Life');
    const allocates = performance.now();
    expect(findAllocatesName(`Rarity: RARE\nA\nB\nAllocates${spaces}x ${spaces}(enchant)`)).toBe('x');
    expect(performance.now() - allocates).toBeLessThan(500);
  });

  it('keeps reading the origin note of a line', () => {
    const parsed = parsePobItemText('Rarity: RARE\nA\nRuby Ring\nImplicits: 1\n+5 to Strength (implicit)\n+3 to Dexterity (crafted)');
    expect(parsed.implicitLines).toEqual(['+5 to Strength']);
    expect(parsed.explicitLines).toEqual(['+3 to Dexterity']);
  });

  it('returns from the import path within 500 ms for a line of 200,000 spaces and drops the oversized item', async () => {
    const item = `Rarity: RARE\nA\nRuby Ring\nImplicits: 0\na${spaces}b`;
    const xml = wrap(`<Items activeItemSet="1"><Item id="1">\n${item}\n</Item><ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet></Items>`);
    const { result, ms } = await time(() => importUniversalBuildCode(pobCode(xml), bundle));
    expect(ms).toBeLessThan(500);
    expect(result?.format).toBe('pob2_code');
    expect(result?.state.gear.ring_1.rawText).toBeUndefined();
    expect(result?.warnings?.some((w) => w.includes(String(BUILD_ITEM_TEXT_MAX_CHARS)))).toBe(true);
  });

  it('translates long lines and base names in linear time', () => {
    const start = performance.now();
    expect(translateModLineToPob(`최대 생명력 ${'1'.repeat(200_000)}~`).translated).toBe(false);
    expect(translateModLineToPob(`최대 생명력 +5${' '.repeat(200_000)}(암시)`).translated).toBe(false);
    expect(translateBaseTypeToPob(`${' '.repeat(200_000)}(`)).toBe('(');
    expect(translateBaseTypeToPob(`${' '.repeat(200_000)}(가`)).toBeNull();
    expect(translateBaseTypeToPob('constructor')).toBe('constructor');
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('total item text size budget', () => {
  const jewelOf = (chars: number): string => `Rarity: RARE\nA\nRuby\nImplicits: 0\n${'+1 to maximum Life\n'.repeat(Math.ceil(chars / 19))}`.slice(0, chars);
  const sockets = Array.from({ length: 50 }, (_, i) => `<Socket nodeId="${i + 1}" itemId="1"/>`).join('');
  const specs = (count: number) => Array.from({ length: count }, (_, i) => `<Spec title="s${i}" nodes="1"><Sockets>${sockets}</Sockets></Spec>`).join('');
  const jewelXml = (chars: number, specCount: number) =>
    wrap(`<Items><Item id="1">${jewelOf(chars)}</Item></Items><Tree activeSpec="1">${specs(specCount)}</Tree>`);

  it('drops an oversized jewel text and warns', async () => {
    const code = pobCode(jewelXml(9990, 20));
    expect(code.length).toBeLessThan(1000);
    const result = await importUniversalBuildCode(code, bundle);
    expect(result).not.toBeNull();
    expect(JSON.stringify(result!.state).length).toBeLessThan(100_000);
    expect(result!.warnings?.some((w) => w.includes('텍스트가'))).toBe(true);
  });

  it('keeps jewels that fit one by one and stops at the budget', async () => {
    const result = await importUniversalBuildCode(pobCode(jewelXml(3900, 20)), bundle);
    expect(result).not.toBeNull();
    const state = result!.state;
    const kept = [state.jewelItems ?? {}, ...(state.treeSpecs ?? []).map((s) => s.jewelItems ?? {})];
    const total = kept.flatMap((m) => Object.values(m)).reduce((sum, text) => sum + text.length, 0);
    expect(total).toBeLessThanOrEqual(BUILD_ITEM_TEXT_TOTAL_MAX_CHARS);
    expect(total).toBeGreaterThan(BUILD_ITEM_TEXT_TOTAL_MAX_CHARS - 3900);
    expect(JSON.stringify(state).length).toBeLessThan(BUILD_ITEM_TEXT_TOTAL_MAX_CHARS + 200_000);
    expect(result!.warnings?.some((w) => w.includes('합계'))).toBe(true);
    expect(isCompleteBuildState(state)).toBe(true);
  });

  it('takes text from the entries that overflow and keeps their structured fields', () => {
    const state = createInitialPob2State();
    const big = 'x'.repeat(3000);
    const gear = { ...state.gear };
    const order = ['weapon', 'offhand', 'helmet', 'body_armour'] as const;
    for (const slotId of order) gear[slotId] = { ...gear[slotId], rawText: big, rawTextKey: 'k' };
    const result = capItemTextBudget({ ...state, gear }, 7000);
    expect(result.droppedCount).toBe(2);
    expect(result.state.gear.weapon.rawText).toBe(big);
    expect(result.state.gear.offhand.rawText).toBe(big);
    expect(result.state.gear.helmet.rawText).toBeUndefined();
    expect(result.state.gear.helmet.rawTextKey).toBeUndefined();
    expect(result.state.gear.helmet.nameKo).toBe(gear.helmet.nameKo);
    expect(capItemTextBudget(state).state).toBe(state);
  });

  it('trims a share code whose entries each fit the guard but not together', async () => {
    const state: Pob2BuildState = {
      ...createInitialPob2State(),
      treeSpecs: Array.from({ length: 6 }, (_, i) => ({
        id: `t${i}`,
        nameKo: `s${i}`,
        allocatedNodeIds: [],
        socketedJewels: {},
        jewelItems: Object.fromEntries(Array.from({ length: 50 }, (_, n) => [String(n + 1), jewelOf(3900)])),
      })),
    };
    const code = encodePob2BuildCode(state);
    expect(isCompleteBuildState(JSON.parse(JSON.stringify(state)))).toBe(true);
    const result = await importUniversalBuildCode(code, bundle);
    expect(result?.format).toBe('wlp2');
    const total = (result!.state.treeSpecs ?? []).flatMap((s) => Object.values(s.jewelItems ?? {})).reduce((sum, t) => sum + t.length, 0);
    expect(total).toBeLessThanOrEqual(BUILD_ITEM_TEXT_TOTAL_MAX_CHARS);
    expect(result!.warnings?.some((w) => w.includes('합계'))).toBe(true);
  });
});

describe('raw item text integrity checks', () => {
  const plain = 'Rarity: RARE\nPlain Ring\nRuby Ring\nItem Level: 80\nImplicits: 0\n+10 to maximum Life';
  const crafted = plain.replace('+10 to', '+9999 to');

  it('does not export text that the key of the fields does not cover', () => {
    const honest = gearSlotFromPobItemText('ring_1', plain, names);
    expect(buildPobItemText(honest, { names })).toBe(plain);
    const forged = { ...honest, rawText: crafted };
    expect(forged.rawTextKey).toBe(gearTextSignature(forged));
    const text = buildPobItemText(forged, { names });
    expect(text).not.toContain('9999');
    expect(text).toContain('+10 to maximum Life');
  });

  it('does the same for flasks and charms', () => {
    const flaskText = 'Rarity: MAGIC\nLife Flask\nUltimate Life Flask\nImplicits: 0\n10% increased Flask Effect Duration';
    const flask = flaskSlotFromPobItemText(flaskText, 1, true);
    expect(buildPobFlaskText(flask)).toBe(flaskText);
    expect(buildPobFlaskText({ ...flask, rawText: flaskText.replace('10%', '999%') })).not.toContain('999');
    const charmText = 'Rarity: MAGIC\nStone Charm\nStone Charm\nImplicits: 0\n10% increased Stun Threshold';
    const charm = charmSlotFromPobItemText(charmText, 1, true);
    expect(buildPobCharmText(charm)).toBe(charmText);
    expect(buildPobCharmText({ ...charm, rawText: charmText.replace('10%', '999%') })).not.toContain('999');
  });

  it('drops the text of a crafted share code on import and warns', async () => {
    const state = createInitialPob2State();
    const ring = { ...gearSlotFromPobItemText('ring_1', plain, names), rawText: crafted };
    const code = encodePob2BuildCode({ ...state, gear: { ...state.gear, ring_1: ring } });
    const result = await importUniversalBuildCode(code, bundle);
    expect(result?.format).toBe('wlp2');
    expect(result!.state.gear.ring_1.rawText).toBeUndefined();
    expect(result!.state.gear.ring_1.rawTextKey).toBeUndefined();
    expect(result!.state.gear.ring_1.modLines).toEqual(['+10 to maximum Life']);
    expect(result!.warnings?.[0]).toContain('원문');
    expect(exportPob2Xml(result!.state, bundle)).not.toContain('9999');
  });

  it('keeps the text of an honest share code', async () => {
    const state = parsePob2Xml(fixture(STORM), bundle)!;
    const result = await importUniversalBuildCode(encodePob2BuildCode(state), bundle);
    expect(result?.warnings).toBeUndefined();
    expect(result!.state.gear.helmet.rawText).toBe(state.gear.helmet.rawText);
    expect(result!.state.gear.weapon.rawText).toBe(state.gear.weapon.rawText);
  });
});

describe('amulet anoint serialization in item text', () => {
  const node = '1169';
  const nodeName = bundle.tree.nodes[node].name;
  // The fixture's jewel has variant lines that also say Allocates, and they are not the amulet's.
  const allocatesLine = (xml: string): string[] => xml.split('\n').filter((l) => l.includes('Allocates ') && !l.includes('Sinister'));

  it('writes a new anoint into an amulet whose stored text has none', () => {
    const state = parsePob2Xml(fixture(STORM), bundle)!;
    expect(allocatesLine(exportPob2Xml(state, bundle))).toEqual([]);
    const xml = exportPob2Xml({ ...state, anointedNodeId: node }, bundle);
    expect(allocatesLine(xml)).toEqual([`{enchant}Allocates ${nodeName}`]);
  });

  it('keeps the line out of the mod lines and clears it when the anoint is cleared', () => {
    const state = parsePob2Xml(fixture(STORM), bundle)!;
    const again = parsePob2Xml(exportPob2Xml({ ...state, anointedNodeId: node }, bundle), bundle)!;
    expect(again.anointedNodeId).toBe(node);
    expect(again.gear.amulet.modLines.some((l) => l.includes('Allocates'))).toBe(false);
    expect(allocatesLine(exportPob2Xml(again, bundle))).toEqual([`{enchant}Allocates ${nodeName}`]);
    const cleared = { ...again, anointedNodeId: null };
    expect(allocatesLine(exportPob2Xml(cleared, bundle))).toEqual([]);
    const otherNode = Object.entries(bundle.tree.nodes).find(([id, n]) => id !== node && !n.asc && n.kind === 'notable')!;
    const swapped = exportPob2Xml({ ...again, anointedNodeId: otherNode[0] }, bundle);
    expect(allocatesLine(swapped)).toEqual([`{enchant}Allocates ${otherNode[1].name}`]);
  });

  it('reuses the stored amulet text while its anoint is the current one', () => {
    const state = parsePob2Xml(fixture(STORM), bundle)!;
    const anointed = parsePob2Xml(exportPob2Xml({ ...state, anointedNodeId: node }, bundle), bundle)!;
    expect(buildPobItemText(anointed.gear.amulet, { names, anointName: nodeName })).toBe(anointed.gear.amulet.rawText);
    expect(buildPobItemText(anointed.gear.amulet, { names, anointName: null })).not.toContain('Allocates');
  });

  it('keeps an enchant it cannot name as an ordinary line, so PoB2 still counts it', () => {
    const xml = wrap(
      `<Items activeItemSet="1"><Item id="1">Rarity: RARE\nA\nAzure Amulet\nImplicits: 1\n{enchant}Allocates Not A Real Notable\n+20 to maximum Life</Item>` +
        `<ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items>`,
    );
    const { state } = imported(xml);
    expect(state.anointedNodeId).toBeUndefined();
    expect(state.gear.amulet.modLines).toEqual(['Allocates Not A Real Notable', '+20 to maximum Life']);
    expect(exportPob2Xml(state, bundle)).toContain('Allocates Not A Real Notable');
  });
});

describe('Korean item text translation on import and export', () => {
  const koreanItem = 'Rarity: RARE\n테스트 반지\n루비 반지\nItem Level: 80\nImplicits: 0\n최대 생명력 +50';

  it('does not keep Hangul text as stored text and exports English', () => {
    const xml = wrap(`<Items activeItemSet="1"><Item id="1">${koreanItem}</Item><ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet></Items>`);
    const { state } = imported(xml);
    expect(state.gear.ring_1.rawText).toBeUndefined();
    expect(state.gear.ring_1.modLines).toEqual(['최대 생명력 +50']);
    const out = exportPob2Xml(state, bundle);
    expect(out).toContain('+50 to maximum Life');
    expect(out).toContain('Ruby Ring');
    expect(out).not.toContain('최대 생명력');
  });

  it('applies to flasks and charms too', () => {
    expect(flaskSlotFromPobItemText('Rarity: RARE\n테스트\nUltimate Life Flask\nImplicits: 0\n최대 생명력 +5', 1, true).rawText).toBeUndefined();
    expect(charmSlotFromPobItemText('Rarity: RARE\n테스트\nStone Charm\nImplicits: 0\n최대 생명력 +5', 1, true).rawText).toBeUndefined();
    expect(gearSlotFromPobItemText('ring_1', koreanItem, names).rawTextKey).toBeUndefined();
  });
});

describe('import warnings and gem corruption metadata', () => {
  it('warns when the main skill of a PoB2 fixture is an item granted group', () => {
    const xml = fixture('pob2/witch-lich-skeletalwarrior.xml').replace('mainSocketGroup="1"', 'mainSocketGroup="3"');
    const { warnings, state } = imported(xml);
    expect(warnings).toContainEqual(expect.stringContaining('주력 스킬 그룹 3'));
    expect(state.activeSkillSetupId).toBe(state.skills[0].id);
    expect(imported(fixture('pob2/witch-lich-skeletalwarrior.xml')).warnings.filter((w) => w.includes('주력 스킬 그룹'))).toEqual([]);
  });

  it('warns about the main skill of an item granted group', () => {
    const xml = wrap(
      `<Skills activeSkillSet="1"><SkillSet id="1">` +
        `<Skill enabled="true" label="Main"><Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true"/></Skill>` +
        `<Skill enabled="true" source="Item:1:Wand" slot="Weapon 1"><Gem nameSpec="Firebolt" skillId="FireboltPlayer" level="1" enabled="true"/></Skill>` +
        `</SkillSet></Skills>`,
      '<Build level="80" className="Witch" ascendClassName="None" mainSocketGroup="2"/>',
    );
    const { warnings, state } = imported(xml);
    expect(state.skills).toHaveLength(1);
    expect(warnings.some((w) => w.includes('주력 스킬 그룹 2') && w.includes('아이템이 부여한'))).toBe(true);
  });

  it('carries the corruption level of gems through import and export', () => {
    const xml = fixture('pob2/warrior-titan-boneshatter.xml');
    const changed = xml.replace('corruptLevel="nil" corrupted="nil"', 'corruptLevel="1" corrupted="true"');
    expect(changed).not.toBe(xml);
    const { state } = imported(changed);
    expect(state.skills[0].corruptLevel).toBe(1);
    expect(state.skills[0].supportCorruptLevels).toBeUndefined();
    expect(isCompleteBuildState(state)).toBe(true);
    expect(exportPob2Xml(state, bundle)).toMatch(/skillId="BoneshatterPlayer"[^>]* level="20" quality="0" corruptLevel="1"/);
    const support = xml.replace(/(<Gem corruptLevel=)"nil"( corrupted="nil" count="1" enableGlobal1="true" enableGlobal2="nil" enabled="true" gemId="[^"]*SupportGemHeavySwing")/, '$1"-1"$2');
    expect(support).not.toBe(xml);
    const supported = imported(support).state;
    expect(supported.skills[0].supportCorruptLevels).toEqual([-1, 0, 0, 0, 0].slice(0, supported.skills[0].supportIds.length));
    expect(exportPob2Xml(supported, bundle)).toMatch(/corruptLevel="-1"/);
  });

  it('warns about item sets, skill sets and config sets it does not import', () => {
    const xml = wrap(
      `<Items activeItemSet="2"><ItemSet id="1" title="Mapping"/><ItemSet id="2" title="Bossing"/></Items>` +
        `<Skills activeSkillSet="1"><SkillSet id="1" title="A"/><SkillSet id="2" title="B"/></Skills>` +
        `<Config activeConfigSet="1"><ConfigSet id="1" title="C1"/><ConfigSet id="2" title="C2"/><ConfigSet id="3" title="C3"/></Config>`,
    );
    const { warnings } = imported(xml);
    expect(warnings).toContainEqual(expect.stringContaining("아이템 세트 2개 중 활성 세트 'Bossing'만"));
    expect(warnings).toContainEqual(expect.stringContaining("스킬 세트 2개 중 활성 세트 'A'만"));
    expect(warnings).toContainEqual(expect.stringContaining("설정 세트 3개 중 활성 세트 'C1'만 가져왔고 나머지 2개"));
  });
});

describe('malformed input handling and guard limits', () => {
  it('leaves an entity that names no character as written', () => {
    for (const entity of ['&#99999999999;', '&#xD800;', '&#x110000;', '&#xFFFFFFFFFFFF;']) {
      const state = parsePob2Xml(`<PathOfBuilding2><Notes>a${entity}b</Notes></PathOfBuilding2>`, bundle);
      expect(state?.notes, entity).toBe(`a${entity}b`);
    }
    expect(parsePob2Xml('<PathOfBuilding2><Notes>&#65;&#x42;&amp;&constructor;</Notes></PathOfBuilding2>', bundle)?.notes).toBe('AB&&constructor;');
  });

  it('exports a share code with a class named like an object property', () => {
    const state = { ...createInitialPob2State(), classId: 'constructor', ascendancyId: '__proto__' };
    const result = exportPob2XmlDetailed(state, bundle);
    expect(result.xml).toContain('className="Sorceress"');
    expect(result.warnings.some((w) => w.includes("'constructor'"))).toBe(true);
    for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(() => exportPob2Xml({ ...state, classId: key, ascendancyId: key }, bundle), key).not.toThrow();
    }
  });

  it('does not read object properties as slot names, entities or items', () => {
    const xml = wrap(
      `<Items activeItemSet="1"><Item id="1">Rarity: RARE\nA\nRuby Ring\nImplicits: 0</Item>` +
        `<ItemSet id="1"><Slot name="constructor" itemId="1"/><Slot name="__proto__" itemId="1"/></ItemSet></Items>`,
    );
    expect(imported(xml).warnings.filter((w) => w.includes('슬롯'))).toHaveLength(2);
  });

  it('clips a custom modifier string over 1,000 characters instead of refusing the build', () => {
    const xml = wrap(`<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="${'a'.repeat(1500)}"/></ConfigSet></Config>`);
    const { state, warnings } = imported(xml);
    expect((state.pobConfig?.customMods as string).length).toBe(1000);
    expect(warnings.some((w) => w.includes('customMods'))).toBe(true);
  });

  it('keeps the first 20 of 21 tree specs', () => {
    const specs = Array.from({ length: 21 }, (_, i) => `<Spec title="Spec ${i}" nodes="1"/>`).join('');
    const { state, warnings } = imported(wrap(`<Tree activeSpec="21">${specs}</Tree>`));
    expect(state.treeSpecs).toHaveLength(20);
    expect(state.activeTreeSpecId).toBe('tspec-pob-20');
    expect(warnings.some((w) => w.includes('트리 스펙 21개'))).toBe(true);
  });

  it('keeps legitimate weapon set allocations above the historical 24-point default', () => {
    const ids = Object.keys(bundle.tree.nodes).slice(0, 30);
    const set1 = ids.slice(0, 25).join(',');
    const { state, warnings } = imported(wrap(`<Tree activeSpec="1"><Spec title="Default" nodes="${ids.join(',')}"><WeaponSet1 nodes="${set1}"/></Spec></Tree>`));
    expect(state.weaponSetNodes?.set1).toHaveLength(25);
    expect(warnings.some((w) => w.includes('세트당 24개'))).toBe(false);
    expect(isCompleteBuildState(state)).toBe(true);
  });

  it('keeps going over other guard limits', () => {
    const flasks = Array.from({ length: 7 }, (_, i) => `<Item id="${i + 1}">Rarity: MAGIC\nF${i}\nUltimate Life Flask\nImplicits: 0</Item>`).join('');
    const slots = Array.from({ length: 7 }, (_, i) => `<Slot name="Flask ${i + 1}" itemId="${i + 1}"/>`).join('');
    const xml = wrap(
      `<Items activeItemSet="1">${flasks}<ItemSet id="1">${slots}</ItemSet></Items>` +
        `<Tree activeSpec="1"><Spec title="Default" nodes="1"><Sockets><Socket nodeId="not-a-node" itemId="1"/></Sockets></Spec></Tree>` +
        `<Config activeConfigSet="1"><ConfigSet id="1"><Input name="${'n'.repeat(120)}" number="1"/></ConfigSet></Config>`,
    );
    const { state, warnings } = imported(xml);
    expect(state.flasks).toHaveLength(5);
    expect(warnings.some((w) => w.includes('플라스크 7개'))).toBe(true);
    expect(warnings.some((w) => w.includes('설정 입력'))).toBe(true);
  });

  it('keeps long numbers in item text from making the state invalid', () => {
    const item = `Rarity: RARE\nA\nRuby Ring\nItem Level: ${'9'.repeat(400)}\nArmour: ${'9'.repeat(400)}\nImplicits: 0`;
    const xml = wrap(`<Items activeItemSet="1"><Item id="1">${item}</Item><ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet></Items>`);
    const { state } = imported(xml);
    expect(isCompleteBuildState(state)).toBe(true);
    expect(Number.isFinite(state.gear.ring_1.itemLevel)).toBe(true);
  });
});

describe('export warnings, tree versions, and support gem alignment', () => {
  it('names the untranslated lines of each item in the export warnings', () => {
    const state = createInitialPob2State();
    const ring = { ...state.gear.ring_1, nameKo: '시험 반지', modLines: ['최대 생명력 +50', '아무도 모르는 줄 7%'] };
    const { warnings } = exportPob2XmlDetailed({ ...state, gear: { ...state.gear, ring_1: ring } }, bundle);
    const mine = warnings.find((w) => w.includes("'시험 반지'"));
    expect(mine).toContain('"아무도 모르는 줄 7%"');
    expect(mine).not.toContain('최대 생명력 +50');
  });

  it('warns about a tree version only when PoB2 does not have it', () => {
    const spec = (version: string) => wrap(`<Tree activeSpec="1"><Spec title="Default" treeVersion="${version}" nodes="1"/></Tree>`);
    for (const version of ['0_1', '0_3', '0_5']) expect(imported(spec(version)).warnings.filter((w) => w.includes('트리 버전'))).toEqual([]);
    expect(imported(spec('0_9')).warnings.filter((w) => w.includes('트리 버전 0_9'))).toHaveLength(1);
    const old = '<PathOfBuilding><Build level="50" className="Witch" ascendClassName="Infernalist"/><Tree activeSpec="1"><Spec title="Default" nodes="54447"/></Tree></PathOfBuilding>';
    expect(imported(old).warnings.filter((w) => w.includes('트리'))).toEqual([]);
  });

  it('does not move support levels onto another gem when the lists and the support list differ in length', () => {
    const state = createInitialPob2State();
    const supports = ['SupportElementalFocusPlayer', '', 'SupportConcentratedAreaPlayer'];
    const setup = (levels: number[]) => ({ ...state.skills[0], supportIds: supports, supportLevels: levels, supportQualities: [5, 5], linkSockets: 4 as const });
    const aligned = exportPob2XmlDetailed({ ...state, skills: [setup([3, 20, 7])] }, bundle);
    expect(aligned.xml).toMatch(/skillId="SupportElementalFocusPlayer"[^>]* level="3"/);
    expect(aligned.xml).toMatch(/skillId="SupportConcentratedAreaPlayer"[^>]* level="7"/);
    const misaligned = exportPob2XmlDetailed({ ...state, skills: [setup([3, 7])] }, bundle);
    expect(misaligned.xml).toMatch(/skillId="SupportElementalFocusPlayer"[^>]* level="20" quality="0"/);
    expect(misaligned.xml).toMatch(/skillId="SupportConcentratedAreaPlayer"[^>]* level="20" quality="0"/);
    expect(misaligned.warnings.filter((w) => w.includes('보조 젬'))).toHaveLength(2);
  });

  it('names the app gems that the pinned PoB2 data lacks', () => {
    const state = createInitialPob2State();
    const { warnings } = exportPob2XmlDetailed(state, bundle);
    expect(warnings.filter((w) => w.includes('VarashtaKelariCommand10'))).toHaveLength(1);
    const other = { ...state, skills: [{ ...state.skills[0], activeSkillId: 'SparkPlayer', supportIds: [], linkSockets: 2 as const }], activeSkillSetupId: state.skills[0].id };
    expect(exportPob2XmlDetailed(other, bundle).warnings.filter((w) => w.includes('PoB2 0.5 데이터에 없는 젬'))).toEqual([]);
  });
});

describe('guard', () => {
  it('validates gem corruption and imported mapping fields', () => {
    const state = createInitialPob2State();
    const withSkill = (patch: Record<string, unknown>) => ({ ...state, skills: [{ ...state.skills[0], ...patch }] });
    expect(isCompleteBuildState(withSkill({ corruptLevel: 1, supportCorruptLevels: [0, -1] }))).toBe(true);
    for (const bad of [{ corruptLevel: 1.5 }, { corruptLevel: 99 }, { supportCorruptLevels: [1, 2, 3, 4, 5, 6] }, { supportCorruptLevels: 'x' }]) {
      expect(isCompleteBuildState(withSkill(bad)), JSON.stringify(bad)).toBe(false);
    }
    expect(isCompleteBuildState({ ...state, pobMappedAtImport: { a: 1 } })).toBe(true);
    expect(isCompleteBuildState({ ...state, pobMappedAtImport: { a: { b: 1 } } })).toBe(false);
  });
});
