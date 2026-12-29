import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TimelessJewelModal } from '../src/components/TimelessJewelModal';
import { TimelessRadiusPreview } from '../src/components/TimelessRadiusPreview';
import { TimelessScatterMap } from '../src/components/TimelessScatterMap';
import { TimelessTradeDock } from '../src/components/TimelessTradeDock';
import { createFreshAppStartupPob2State } from '../src/data/pob2Defaults';
import { inferRawJewelRadius } from '../src/engine/passiveTreeRender';
import { rankPoolNotablesForBuild } from '../src/engine/timelessRanker';
import { LocalLedgerProvider, OpenLutBinaryProvider } from '../src/engine/timelessSeedProvider';
import { createMemoryVaultBackend } from '../src/services/localVaultDb';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import type { TimelessCatalog, TimelessProbeResult } from '../src/types/timeless';

const DATA_DIR = path.join(process.cwd(), 'public', 'data');
const catalog: TimelessCatalog = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'poe2-timeless-catalog.json'), 'utf8'),
);
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-socketables.json'), 'utf8')),
};

const WITCH_NODES = [
  '54447', '44871', '56216', '9485', '60685', '1826', '39037', '11672', '40783',
  '15358', '10320', '14548', '3443', '55180', '28544', '21540', '27658', '13542',
  '24035', '60741', '33922', '30346', '29695', '43736', '2254',
];

const SAMPLE_PROBE: TimelessProbeResult = {
  family: 'heroic',
  dpsMetric: 'CombinedDPS',
  baseDps: 10000,
  baseEhp: 20000,
  baseTribute: 0,
  probedTribute: 0,
  notables: [
    { id: 'kalguur_notable30', name: 'Druidic Training', parsed: true, dpsDelta100: 150000, ehpDelta100: 40000 },
    { id: 'kalguur_notable1', name: 'Scorched Earth', parsed: true, dpsDelta100: 80000, ehpDelta100: 10000 },
  ],
  desecrated: [
    { id: 'abyss_notable_override_8', name: 'Calloused Marrow', parsed: true, dpsDelta100: 0, ehpDelta100: 100000 },
    { id: 'abyss_notable_override_24', name: 'Kingslayer', parsed: true, dpsDelta100: 200000, ehpDelta100: 0 },
  ],
  keystones: [
    { id: 'kalguur_keystone_1', name: 'Black Scythe Training', leader: 'Vorana', parsed: true, dpsDelta100: 20000, ehpDelta100: 50000 },
    { id: 'kalguur_keystone_2', name: 'Circular Teachings', leader: 'Medved', parsed: true, dpsDelta100: 0, ehpDelta100: 0 },
    { id: 'kalguur_keystone_3', name: 'Heroic Tragedy', leader: 'Olroth', parsed: true, dpsDelta100: 40000, ehpDelta100: -10000 },
  ],
  lostDps100: { '13542': 10000, '33922': 5000 },
  lostEhp100: { '13542': 5000, '33922': 5000 },
  unparsedNotables: [],
  ms: 112,
  calcs: 43,
};

function makeMockStore(equipped = false): AppStore {
  const base = createFreshAppStartupPob2State();
  return {
    selectedLeague: 'Conquerors of Wraeclast',
    pob2State: {
      ...base,
      classId: 'Witch',
      ascendancyId: 'Infernalist',
      patchMode: '1.0',
      treeVersion: '1_0',
      allocatedNodeIds: WITCH_NODES,
      socketedJewels: {},
      ...(equipped
        ? {
            timelessOverrides: {
              '28544': {
                family: 'heroic',
                seed: 5112,
                leader: 'Vorana',
                conqueredNotables: { '13542': 'kalguur_notable30' },
              },
            },
          }
        : {}),
    },
    setPob2TimelessOverride: vi.fn(),
    pushToast: vi.fn(),
  } as unknown as AppStore;
}

describe('TimelessJewelModal, ScatterMap, RadiusPreview, TradeDock & Tree Render', () => {
  it('renders TimelessJewelModal workbench with 4 modes, PoB2 probe badge, pool rankings, and trade dock', () => {
    const local = new LocalLedgerProvider(catalog, createMemoryVaultBackend());
    const lut = new OpenLutBinaryProvider();
    const html = renderToStaticMarkup(
      <TimelessJewelModal
        open
        onClose={() => undefined}
        store={makeMockStore(true)}
        bundle={bundle}
        initialSocketId="28544"
        initialCatalog={catalog}
        initialProvider={{ local, lut }}
        initialProbe={SAMPLE_PROBE}
      />,
    );
    expect(html).toContain('군단주얼 워크벤치');
    expect(html).toContain('영웅적인 비극');
    expect(html).toContain('죽지 않는 증오');
    expect(html).toContain('최고 DPS');
    expect(html).toContain('최고 EHP');
    expect(html).toContain('스탯 선택');
    expect(html).toContain('시드 확인·기록');
    expect(html).toContain('PoB2 실측 완료');
    expect(html).toContain('+ 빌드에 장착');
    expect(html).toContain('아이템 텍스트 복사');
    expect(html).toContain('data-family="heroic"');
  });

  it('preserves measured DPS pill alongside partial-parse tag on partially parsed pool notables', () => {
    const local = new LocalLedgerProvider(catalog, createMemoryVaultBackend());
    const lut = new OpenLutBinaryProvider();
    const partialProbe: TimelessProbeResult = {
      ...SAMPLE_PROBE,
      notables: [
        ...SAMPLE_PROBE.notables,
        { id: 'kalguur_notable2', name: 'Powerful Energy', parsed: false, dpsDelta100: 50000, ehpDelta100: 0 },
      ],
    };
    const html = renderToStaticMarkup(
      <TimelessJewelModal
        open
        onClose={() => undefined}
        store={makeMockStore(false)}
        bundle={bundle}
        initialSocketId="28544"
        initialCatalog={catalog}
        initialProvider={{ local, lut }}
        initialProbe={partialProbe}
      />,
    );
    expect(html).toContain('DPS +5.0%');
    expect(html).toContain('부분');
  });

  it('distinguishes unavailable (null probe) impact as — instead of false 0.0% and keeps zero tone for null percentages', () => {
    const local = new LocalLedgerProvider(catalog, createMemoryVaultBackend());
    const lut = new OpenLutBinaryProvider();
    const unprobedHtml = renderToStaticMarkup(
      <TimelessJewelModal
        open
        onClose={() => undefined}
        store={makeMockStore(false)}
        bundle={bundle}
        initialSocketId="28544"
        initialCatalog={catalog}
        initialProvider={{ local, lut }}
        initialProbe={null}
      />,
    );
    expect(unprobedHtml).toContain('<span class="tl-delta-pill zero">—</span>');
    expect(unprobedHtml).toContain('class="tl-metric-val num zero"><span>—</span>');
    expect(unprobedHtml).not.toContain('<span class="tl-delta-pill zero">0.0%</span>');

    // Zero baseline DPS with positive raw delta keeps neutral zero tone & — percent
    const zeroBaseProbe: TimelessProbeResult = {
      ...SAMPLE_PROBE,
      baseDps: 0,
      baseEhp: 0,
    };
    const zeroBaseHtml = renderToStaticMarkup(
      <TimelessJewelModal
        open
        onClose={() => undefined}
        store={makeMockStore(true)}
        bundle={bundle}
        initialSocketId="28544"
        initialCatalog={catalog}
        initialProvider={{ local, lut }}
        initialProbe={zeroBaseProbe}
      />,
    );
    expect(zeroBaseHtml).toContain('class="tl-metric-val num zero"><span>—</span>');
  });

  it('renders TimelessScatterMap with Q1 highlight, origin crosshair, and seed dots', () => {
    const html = renderToStaticMarkup(
      <TimelessScatterMap
        catalog={catalog}
        selectedSeed={5112}
        pickedSeeds={new Set([6200])}
        onSelectSeed={() => undefined}
        onBoxPickSeeds={() => undefined}
        points={[
          {
            seed: 5112,
            signature: '30x1,1x1',
            count: 3,
            alternatives: [5113, 5114],
            dpsDelta: 2150,
            dpsPct: 21.5,
            ehpDelta: 400,
            ehpPct: 2.0,
            topLegionIds: ['kalguur_notable30', 'kalguur_notable1'],
          },
          {
            seed: 6200,
            signature: '1x2',
            count: 1,
            alternatives: [],
            dpsDelta: 1450,
            dpsPct: 14.5,
            ehpDelta: -200,
            ehpPct: -1.0,
            topLegionIds: ['kalguur_notable1'],
          },
        ]}
      />,
    );
    expect(html).toContain('data-testid="scatter-seed-5112"');
    expect(html).toContain('data-testid="scatter-seed-6200"');
    expect(html).toContain('예상 EHP 변화 (%)');
    expect(html).toContain('예상 DPS 변화 (%)');
    expect(html).toContain('선택됨 (1)');
  });

  it('renders TimelessRadiusPreview with Very Large circle, notable targets, and Undying Hate +5 Tribute badges', () => {
    const socket = catalog.sockets['1_0']['28544'];
    const allocSet = new Set(WITCH_NODES);
    const html = renderToStaticMarkup(
      <TimelessRadiusPreview
        tree={bundle.tree}
        catalog={catalog}
        socket={socket}
        family="hate"
        leader="Amanamu"
        allocatedNodeIds={allocSet}
        countedNotableIds={new Set(['13542', '33922'])}
        countedSmallIds={new Set(socket.smallIds.filter((id) => allocSet.has(id)))}
        conqueredNotables={{ '13542': 'abyss_notable_25', '33922': 'abyss_notable_override_8' }}
        onToggleNotable={() => undefined}
        onToggleSmall={() => undefined}
        onApplyPreset={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="radius-notable-13542"');
    expect(html).toContain('data-testid="radius-notable-33922"');
    expect(html).toContain('+5');
    expect(html).toContain('할당됨');
    expect(html).toContain('목록 편집');
  });

  it('renders TimelessTradeDock with 20-filter auto-batch count and Desecrated manual-check warning', () => {
    const ranks = rankPoolNotablesForBuild(catalog, 'hate', SAMPLE_PROBE, 'dps');
    const html = renderToStaticMarkup(
      <TimelessTradeDock
        catalog={catalog}
        family="hate"
        league="Conquerors of Wraeclast"
        leader={null}
        onChangeLeader={() => undefined}
        keystoneRanks={ranks.keystones}
        desecratedIds={['abyss_notable_override_8', 'abyss_notable_override_24']}
        pageSeeds={[1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010]}
        pickedSeeds={[]}
        activeSeed={1001}
        activeAlternativeSeeds={[]}
      />,
    );
    // 10 seeds for Any Undying Hate (5 leaders) -> 3 batches (4 seeds * 5 = 20 filters on batch 1)
    expect(html).toContain('검색 1 / 3 열기 (4시드 · 20필터)');
    expect(html).toContain('매물에서 직접 확인');
    expect(html).toContain('못 박인 골수');
    expect(html).toContain('왕 처형자');
    expect(html).toContain('즉시 구매');
  });

  it('infers exact 1260 Very Large radius for EN & KO Timeless Jewels in passiveTreeRender', () => {
    expect(inferRawJewelRadius('Heroic Tragedy\nTimeless Jewel\nRadius: Very Large')?.radius).toBe(1260);
    expect(inferRawJewelRadius('Undying Hate\nTimeless Jewel\nRadius: Very Large')?.radius).toBe(1260);
    expect(inferRawJewelRadius('영웅적인 비극\n무궁한 주얼')?.radius).toBe(1260);
    expect(inferRawJewelRadius('죽지 않는 증오\n무궁한 주얼')?.radius).toBe(1260);
  });
});
