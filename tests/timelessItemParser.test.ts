import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFreshAppStartupPob2State } from '../src/data/pob2Defaults';
import { applyPob2PatchModeTransition } from '../src/data/poe2ItemCatalog';
import { describeBuildChange } from '../src/engine/buildCompareEngine';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import { planPassiveUnallocation } from '../src/engine/buildTreeExtras';
import { planSimulation } from '../src/engine/passiveSimulation';
import { selectPassiveClassAscendancy } from '../src/engine/passiveVariantChoices';
import { exportPob2Xml, parsePob2XmlDetailed } from '../src/engine/pob2XmlCodec';
import { snapshotActivePob2TreeSpec, switchPob2TreeSpecState } from '../src/engine/pob2TreeSpecs';
import {
  formatTimelessItemText,
  formatTimelessItemTextKo,
  parseTimelessJewelText,
} from '../src/engine/timelessItemParser';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import { setPob2Transport } from '../src/services/pob2Bridge';
import { probeTimelessWithBuild, resetPobPreciseForTests } from '../src/store/usePobPrecise';
import type { Pob2BuildState } from '../src/types/pob2';
import type { Pob2TimelessSocketOverride, TimelessCatalog } from '../src/types/timeless';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const catalog: TimelessCatalog = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'poe2-timeless-catalog.json'), 'utf8'),
);
const launchBundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-socketables.json'), 'utf8')),
};

const WITCH_SOCKET_28544_NODES = [
  '54447', '44871', '56216', '9485', '60685', '1826', '39037', '11672', '40783',
  '15358', '10320', '14548', '3443', '55180', '28544', '21540', '27658', '13542',
  '24035', '60741', '33922', '30346', '29695', '43736', '2254',
];

function makeWitchTimelessState(overrides: Record<string, Pob2TimelessSocketOverride>): Pob2BuildState {
  const base = createFreshAppStartupPob2State();
  return {
    ...base,
    classId: 'Witch',
    ascendancyId: 'Infernalist',
    patchMode: '1.0',
    treeVersion: '1_0',
    allocatedNodeIds: [...WITCH_SOCKET_28544_NODES],
    socketedJewels: {},
    timelessOverrides: overrides,
  };
}

afterEach(() => {
  setPob2Transport(null);
  resetPobPreciseForTests();
});

describe('timelessItemParser (EN & KO)', () => {
  it('parses English Heroic Tragedy including PoB2 tags and range annotations', () => {
    const raw = [
      'Rarity: UNIQUE',
      'Heroic Tragedy',
      'Timeless Jewel',
      'Limited to: 1 Historic',
      'Radius: Very Large',
      'Implicits: 0',
      '{variant:1}Remembrancing 5112(100-8000) songworthy deeds by the line of Vorana — Unscalable Value',
      'Passives in radius are Conquered by the Kalguur',
      'Historic',
    ].join('\n');
    const parsed = parseTimelessJewelText(raw, catalog);
    expect(parsed).toEqual({
      family: 'heroic',
      seed: 5112,
      leader: 'Vorana',
      desecratedIds: [],
      unknownDesecratedNames: [],
    });
  });

  it('parses Korean Heroic Tragedy from Kakao client copy-paste', () => {
    const raw = [
      '아이템 희귀도: 고유',
      '영웅적인 비극',
      '무궁한 주얼',
      '--------',
      '제한: 역사 1개',
      '반경: 매우 큼',
      '--------',
      '올로스의 핏줄이 행한 노래로 남을 공적 7420개 추모 — 변경이 불가능한 값',
      '반경 내 패시브 스킬이 칼구르의 지배를 받음',
    ].join('\n');
    const parsed = parseTimelessJewelText(raw, catalog);
    expect(parsed).toEqual({
      family: 'heroic',
      seed: 7420,
      leader: 'Olroth',
      desecratedIds: [],
      unknownDesecratedNames: [],
    });
  });

  it('parses English Undying Hate with up to 2 Desecrated overrides', () => {
    const raw = [
      'Rarity: UNIQUE',
      'Undying Hate',
      'Timeless Jewel',
      'Limited to: 1 Historic',
      'Radius: Very Large',
      'Glorifying the defilement of 12345 souls in tribute to Amanamu',
      'Passives in radius are Conquered by the Abyssals',
      'One Conquered Notable Passive Skill becomes Calloused Marrow (desecrated)',
      'One Conquered Notable Passive Skill becomes Kingslayer (desecrated)',
      'One Conquered Notable Passive Skill becomes Ephemeral Contact (desecrated)',
      'Desecration makes this item unstable',
      'Historic',
    ].join('\n');
    const parsed = parseTimelessJewelText(raw, catalog);
    expect(parsed).toEqual({
      family: 'hate',
      seed: 12345,
      leader: 'Amanamu',
      desecratedIds: ['abyss_notable_override_8', 'abyss_notable_override_24'],
      unknownDesecratedNames: [],
    });
  });

  it('parses Korean Undying Hate with Desecrated overrides and round-trips formatters', () => {
    const koText = formatTimelessItemTextKo({
      family: 'hate',
      seed: 28411,
      leader: 'Tecrod',
      desecratedIds: ['abyss_notable_override_8', 'abyss_notable_override_21'],
      catalog,
    });
    expect(koText).toContain('죽지 않는 증오');
    expect(koText).toContain('테크로드에게 바치는 영혼 28411개를 더럽힌 것을 찬미함');
    expect(koText).toContain('못 박인 골수');
    expect(koText).toContain('혼백수호자');
    expect(parseTimelessJewelText(koText, catalog)).toEqual({
      family: 'hate',
      seed: 28411,
      leader: 'Tecrod',
      desecratedIds: ['abyss_notable_override_8', 'abyss_notable_override_21'],
      unknownDesecratedNames: [],
    });

    const enText = formatTimelessItemText({
      family: 'hate',
      seed: 28411,
      leader: 'Tecrod',
      desecratedIds: ['abyss_notable_override_8', 'abyss_notable_override_21'],
      catalog,
    });
    expect(parseTimelessJewelText(enText, catalog)).toEqual({
      family: 'hate',
      seed: 28411,
      leader: 'Tecrod',
      desecratedIds: ['abyss_notable_override_8', 'abyss_notable_override_21'],
      unknownDesecratedNames: [],
    });
  });

  it('rejects non-timeless jewels, out-of-range seeds, and mismatched leaders', () => {
    expect(parseTimelessJewelText('Rarity: RARE\nDoom Eye\nSapphire\n+15% to Fire Resistance')).toBeNull();
    expect(
      parseTimelessJewelText(
        'Heroic Tragedy\nRemembrancing 99 songworthy deeds by the line of Vorana',
      ),
    ).toBeNull();
    expect(
      parseTimelessJewelText(
        'Heroic Tragedy\nRemembrancing 8001 songworthy deeds by the line of Vorana',
      ),
    ).toBeNull();
    expect(
      parseTimelessJewelText(
        'Undying Hate\nGlorifying the defilement of 78 souls in tribute to Amanamu',
      ),
    ).toBeNull();
    expect(
      parseTimelessJewelText(
        'Heroic Tragedy\nRemembrancing 5000 songworthy deeds by the line of Amanamu',
      ),
    ).toBeNull();
  });
});

describe('Timeless Jewel XML round-trip, state guard, tree lifecycle, and probe bridge', () => {
  it('round-trips <WlTimelessOverrides> through PoB2 XML and auto-synthesizes jewel item text', () => {
    const state = makeWitchTimelessState({
      '28544': {
        family: 'hate',
        seed: 12345,
        leader: 'Amanamu',
        desecrated: ['abyss_notable_override_8', 'abyss_notable_override_24'],
        tributeOverride: 110,
        conqueredNotables: {
          '13542': 'abyss_notable_25',
          '33922': 'abyss_notable_override_8',
        },
      },
    });
    expect(isCompleteBuildState(state)).toBe(true);

    const xml = exportPob2Xml(state, launchBundle);
    expect(xml).toContain('<WlTimelessOverrides>');
    expect(xml).toContain('socketId="28544" family="hate" seed="12345" leader="Amanamu"');
    expect(xml).toContain('desecrated="abyss_notable_override_8,abyss_notable_override_24"');
    expect(xml).toContain('tributeOverride="110"');
    expect(xml).toContain('<Notable nodeId="13542" legionId="abyss_notable_25"/>');
    expect(xml).toContain('Glorifying the defilement of 12345 souls in tribute to Amanamu');

    const parsed = parsePob2XmlDetailed(xml, launchBundle);
    expect(parsed).not.toBeNull();
    expect(parsed!.state.timelessOverrides).toEqual(state.timelessOverrides);
    expect(parsed!.state.jewelItems?.['28544']).toContain('Undying Hate');
    expect(isCompleteBuildState(parsed!.state)).toBe(true);
  });

  it('preserves timelessOverrides across tree spec switches and patch mode profiles, and cleans up on unallocation/class switch', () => {
    const base = makeWitchTimelessState({
      '28544': {
        family: 'heroic',
        seed: 5112,
        leader: 'Vorana',
        conqueredNotables: { '13542': 'kalguur_notable30' },
      },
    });
    const withJewelItem: Pob2BuildState = {
      ...base,
      jewelItems: {
        '28544': formatTimelessItemText({ family: 'heroic', seed: 5112, leader: 'Vorana' }),
      },
    };

    // Tree spec snapshot + switch
    const spec1 = snapshotActivePob2TreeSpec(withJewelItem, {
      id: 'spec-1',
      nameKo: 'Timeless Spec',
      allocatedNodeIds: [],
      socketedJewels: {},
    });
    const spec2 = snapshotActivePob2TreeSpec(
      { ...withJewelItem, timelessOverrides: undefined, jewelItems: undefined },
      { id: 'spec-2', nameKo: 'Plain Spec', allocatedNodeIds: [], socketedJewels: {} },
    );
    const multiSpec: Pob2BuildState = { ...withJewelItem, treeSpecs: [spec1, spec2], activeTreeSpecId: 'spec-1' };
    const switchedPlain = switchPob2TreeSpecState(multiSpec, 'spec-2', launchBundle);
    expect(switchedPlain.timelessOverrides).toBeUndefined();
    const switchedBack = switchPob2TreeSpecState(switchedPlain, 'spec-1', launchBundle);
    expect(switchedBack.timelessOverrides).toEqual(withJewelItem.timelessOverrides);

    // Patch mode profile snapshot/restore
    const withLegacyProfile: Pob2BuildState = {
      ...withJewelItem,
      patchModeProfiles: {
        '0.5': {
          classId: 'Witch',
          ascendancyId: 'Infernalist',
          rule10ZeroTreeCrit: false,
          rule10AllowDupSupports: true,
          allocatedNodeIds: ['54447'],
          socketedJewels: {},
        },
      },
    };
    const to05 = applyPob2PatchModeTransition(withLegacyProfile, '0.5');
    expect(to05.timelessOverrides).toBeUndefined();
    const backTo10 = applyPob2PatchModeTransition(to05, '1.0');
    expect(backTo10.timelessOverrides).toEqual(withJewelItem.timelessOverrides);

    // Build change label
    expect(describeBuildChange(switchedPlain, withJewelItem)?.labelKo).toContain('군단주얼 변경');

    // Unallocating socket 28544 removes both jewelItems and timelessOverrides
    const unalloc = planPassiveUnallocation(launchBundle.tree, withJewelItem, {
      scope: 'shared',
      targetNodeId: '28544',
    });
    expect(unalloc.ok).toBe(true);
    expect(unalloc.nextState.timelessOverrides).toBeUndefined();
    expect(unalloc.nextState.jewelItems).toBeUndefined();

    // Passive simulation also clears timelessOverrides on removal
    const sim = planSimulation(launchBundle.tree, withJewelItem, '28544', 'int');
    expect(sim.removing).toBe(true);
    expect(sim.next.timelessOverrides).toBeUndefined();

    // Switching class clears socket 28544 timelessOverrides; staying Witch keeps it
    const sameClass = selectPassiveClassAscendancy(launchBundle.tree, withJewelItem, 'Witch', 'Blood Mage');
    expect(sameClass.timelessOverrides?.['28544']?.seed).toBe(5112);
    const otherClass = selectPassiveClassAscendancy(launchBundle.tree, withJewelItem, 'Ranger', 'Deadeye');
    expect(otherClass.timelessOverrides).toBeUndefined();
  });

  it('rejects malformed timelessOverrides in buildStateGuard', () => {
    const badSeed = makeWitchTimelessState({
      '28544': {
        family: 'heroic',
        seed: 99999,
        leader: 'Vorana',
        conqueredNotables: {},
      },
    });
    expect(isCompleteBuildState(badSeed)).toBe(false);

    const badLeader = makeWitchTimelessState({
      '28544': {
        family: 'heroic',
        seed: 5112,
        leader: 'Amanamu',
        conqueredNotables: {},
      },
    });
    expect(isCompleteBuildState(badLeader)).toBe(false);
  });

  it('wires probeTimelessWithBuild through pob2Exclusive loadBuild + timelessProbe', async () => {
    const calls: Array<{ method: string; args: unknown }> = [];
    setPob2Transport({
      status: async () => ({ available: true, booted: true, pobCommit: 'abc', bootMs: 1, lastError: null }),
      call: async (method, argsJson) => {
        const args = JSON.parse(argsJson);
        calls.push({ method, args });
        if (method === 'loadBuild') {
          return JSON.stringify({ ok: true, result: { warnings: [] } });
        }
        if (method === 'timelessProbe') {
          return JSON.stringify({
            ok: true,
            result: {
              family: 'heroic',
              dpsMetric: 'CombinedDPS',
              baseDps: 1000,
              baseEhp: 5000,
              baseTribute: 0,
              probedTribute: 0,
              notables: [{ id: 'kalguur_notable30', name: 'Druidic Training', parsed: true, dpsDelta100: 7401, ehpDelta100: 0 }],
              desecrated: [],
              keystones: [],
              lostDps100: { '13542': 1200 },
              lostEhp100: { '13542': 500 },
              unparsedNotables: [],
              ms: 120,
              calcs: 43,
            },
          });
        }
        throw new Error(`unexpected method ${method}`);
      },
    });

    const state = makeWitchTimelessState({});
    const result = await probeTimelessWithBuild(state, launchBundle, {
      family: 'heroic',
      lossNodeIds: [13542],
    });
    expect(calls.map((c) => c.method)).toEqual(['loadBuild', 'timelessProbe']);
    expect(result.family).toBe('heroic');
    expect(result.notables[0].id).toBe('kalguur_notable30');
    expect(result.lostDps100['13542']).toBe(1200);
  });
});
