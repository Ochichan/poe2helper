import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CraftValueLadderCard } from '../src/components/CraftValueLadderCard';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import {
  CRAFT_GUIDE_SAMPLES,
  buildValueLadderStages,
  getSlotCraftPresets,
  inspectCraftGuideItem,
} from '../src/engine/craftGuideEngine';
import { mergeReleaseCraftDb } from '../src/services/pob2DataLoader';
import type { TradeStatDictionaryPayload } from '../src/services/tradeStatDictionary';
import type { AppStore } from '../src/store/useAppStore';
import type { CraftDb, ReleaseCraftDb } from '../src/types/craftDb';
import { CraftGuidePanel } from '../src/views/CraftGuidePanel';

const readJson = <T,>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

const legacyDb = readJson<CraftDb>('public/data/poe2-craft-db.json');
const releaseCraft = readJson<ReleaseCraftDb>('public/data/poe2-release-craft-db.json');
const kakaoStats = readJson<TradeStatDictionaryPayload>('public/data/poe2-kakao-stats-ko-current.json');
const db = mergeReleaseCraftDb(legacyDb, releaseCraft, kakaoStats);

function makeMockStore(isDesktop = true): AppStore {
  const state = createAppStartupPob2State();
  state.patchMode = '1.0';
  return {
    isDesktop,
    selectedLeague: 'Conquerors of Wraeclast',
    marketRates: {
      league: 'Conquerors of Wraeclast',
      source: 'test',
      updatedAt: new Date().toISOString(),
      isLive: true,
      items: [{ id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', category: 'currency', priceEx: 110, trend: [] }],
      craftPrices: {
        'orb of transmutation': 0.2,
        'orb of augmentation': 0.2,
        'regal orb': 0.5,
        'exalted orb': 1,
        'chaos orb': 14.5,
        'divine orb': 110,
      },
    },
    craftExchange: null,
    pob2State: state,
    pob2Bundle: null,
    pobPrecise: {
      view: {
        available: false,
        state: 'unavailable',
        engine: 'pob2',
        stale: false,
        outputs: null,
        summary: null,
        loadWarnings: [],
        error: null,
        calcMs: null,
        pobCommit: null,
        calculationTreeVersion: null,
        epoch: 0,
      },
      withBuild: async () => {
        throw new Error('unavailable in SSR');
      },
      refresh: () => {},
    },
    sendAiMessage: vi.fn(),
  } as unknown as AppStore;
}

describe('CraftGuidePanel & CraftValueLadderCard UI rendering (desktop & overlay-ready compact mode)', () => {
  it('renders complete all-in-one CraftGuidePanel with bow diagnosis, iLv lock warning, spec ceiling, value ladder, roadmap, and glossary', () => {
    const bowSample = CRAFT_GUIDE_SAMPLES[0];
    const inspected = inspectCraftGuideItem(db, { rawText: bowSample.rawText });
    const presets = getSlotCraftPresets(db, inspected.base, inspected.ilvl);
    const store = makeMockStore(true);

    const html = renderToStaticMarkup(
      <CraftGuidePanel
        store={store}
        db={db}
        selection={{
          baseId: inspected.base.id,
          ilvl: inspected.ilvl,
          targetModIds: presets[0]?.targetModIds ?? [],
        }}
        onChange={vi.fn()}
        onOpenSimulator={vi.fn()}
        initialRawText={bowSample.rawText}
      />,
    );

    expect(html).toContain('친절한 원스톱 제작 가이드');
    expect(html).toContain('클립보드에서 붙여넣기');
    expect(html).toContain('1. 현재 아이템 정밀 진단');
    expect(html).toContain('분열 고정');
    expect(html).toContain('잠겨 있는 T1 옵션');
    expect(html).toContain('2. 어떤 옵션을 넣으면 스펙이 얼마까지 갈 수 있나?');
    expect(html).toContain('목표 완성 최대 천장 (품질 20%)');
    expect(html).toContain('이 베이스에서 뜰 수 있는 전체 옵션 도감');
    expect(html).toContain('앱 내 시세 천장 · 가치 사다리');
    expect(html).toContain('앱 내 시세 조회');
    expect(html).toContain('4. 지금 상태에서 어떻게 만드나?');
    expect(html).toContain('4가지 제작 전략 예상 비용 비교');
    expect(html).toContain('1.0 mods_by_base 확정 풀');
    expect(html).toContain('초보자 PoE 2 제작 용어 사전');
  });

  it('renders Phase 2 overlay-ready compact mode cleanly without losing core cards', () => {
    const wandSample = CRAFT_GUIDE_SAMPLES[1];
    const inspected = inspectCraftGuideItem(db, { rawText: wandSample.rawText });
    const store = makeMockStore(true);

    const html = renderToStaticMarkup(
      <CraftGuidePanel
        store={store}
        db={db}
        selection={{
          baseId: inspected.base.id,
          ilvl: inspected.ilvl,
          targetModIds: inspected.mods.map((m) => m.mod.id),
        }}
        onChange={vi.fn()}
        initialRawText={wandSample.rawText}
        compact
      />,
    );

    expect(html).toContain('craft-guide-root is-compact');
    expect(html).toContain('앱 내 시세 천장 · 가치 사다리');
    expect(html).toContain('초보자 PoE 2 제작 용어 사전');
  });

  it('renders CraftValueLadderCard web fallback cleanly when isDesktop is false', () => {
    const wand = db.bases.find((b) => b.nameEn === 'Attuned Wand')!;
    const inspected = inspectCraftGuideItem(db, { baseId: wand.id, ilvl: 82 });
    const presets = getSlotCraftPresets(db, wand, 82);
    const stages = buildValueLadderStages(db, inspected, presets[0]?.targetModIds ?? []);
    const webStore = makeMockStore(false);

    const html = renderToStaticMarkup(
      <CraftValueLadderCard
        store={webStore}
        stages={stages}
        bestStrategyNameKo="카오스 스팸"
        expectedCostEx={90}
        p90CostEx={180}
        securableOnly
        onChangeSecurableOnly={vi.fn()}
      />,
    );

    expect(html).toContain('데스크톱 앱(Windows/macOS)에서는 아래 버튼 클릭만으로');
    expect(html).toContain('거래소 열기');
    expect(html).toContain('베이스 단가 (iLv 82+)');
  });
});
