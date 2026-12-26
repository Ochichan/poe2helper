import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  OVERLAY_SAMPLE_SCENARIOS,
  alignComparisonItems,
  evaluateComparisonItem,
  extractListingMetrics,
  filterAndSortComparisonListings,
  formatCompactNumberKo,
  formatRelativeAgeKo,
  parseComparisonItem,
  resolveListingPrimaryDisplay,
} from '../src/engine/itemComparisonEngine';
import { parseItemForTradeQuery } from '../src/engine/tradeQueryBuilder';
import {
  clampOverlayOpacity,
  OVERLAY_SHORTCUT_PRESETS,
  setPendingMainGuideHandoff,
  takePendingMainGuideHandoff,
  validateOverlayShortcutInput,
} from '../src/services/craftOverlaySync';
import { DEFAULT_CRAFT_OVERLAY_STATUS, type CraftOverlayStatus } from '../src/services/nativeBridge';
import { mergeReleaseCraftDb } from '../src/services/pob2DataLoader';
import type { TradeStatDictionaryPayload } from '../src/services/tradeStatDictionary';
import type { AppStore } from '../src/store/useAppStore';
import type { CraftDb, ReleaseCraftDb } from '../src/types/craftDb';
import { CraftGuidePanel } from '../src/views/CraftGuidePanel';
import { CraftOverlayView } from '../src/views/CraftOverlayView';

const readJson = <T,>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const DB: CraftDb = mergeReleaseCraftDb(
  readJson<CraftDb>('public/data/poe2-craft-db.json'),
  readJson<ReleaseCraftDb>('public/data/poe2-release-craft-db.json'),
  readJson<TradeStatDictionaryPayload>('public/data/poe2-kakao-stats-ko-current.json'),
);

const DUALSTRING_BOW_ID =
  DB.bases.find((b) => b.nameEn === 'Dualstring Bow')?.id ?? DB.bases[0].id;

function makeStubStore(): AppStore {
  return {
    isDesktop: true,
    selectedLeague: 'Conquerors of Wraeclast',
    marketRates: {
      league: 'Conquerors of Wraeclast',
      source: 'test',
      updatedAt: '2026-12-25T00:00:00Z',
      isLive: true,
      items: [
        { id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 112, change24h: 0, volumeLevel: '높음', trend: [112], category: 'currency' },
        { id: 'chaos', nameKo: '카오스 오브', nameEn: 'Chaos Orb', priceEx: 14.5, change24h: 0, volumeLevel: '높음', trend: [14.5], category: 'currency' },
      ],
    },
    craftExchange: null,
    pob2State: {
      buildName: '테스트 레인저',
      classId: 'Ranger',
      ascendancyId: 'Deadeye',
      level: 90,
      allocatedNodeIds: [],
      socketedJewels: {},
      gear: {},
      skills: [],
      activeSkillSetupId: '',
      enemyResPct: 30,
      enemyLevel: 82,
    },
    pob2Bundle: null,
    pobPrecise: undefined,
    sendAiMessage: async () => {},
  } as unknown as AppStore;
}

describe('Phase 2 Craft Overlay — shortcuts, sync, comparison engine, and reworked translucent UI', () => {
  it('validates safe 2-modifier global shortcuts and rejects gameplay/OS conflicts', () => {
    expect(validateOverlayShortcutInput('Alt+Shift+G', 'windows')).toEqual({
      ok: true,
      normalized: 'Alt+Shift+G',
    });
    expect(validateOverlayShortcutInput('Option+Shift+X', 'macos')).toEqual({
      ok: true,
      normalized: 'Alt+Shift+X',
    });
    expect(validateOverlayShortcutInput('Ctrl+Alt+G', 'windows')).toEqual({
      ok: true,
      normalized: 'Ctrl+Alt+G',
    });
    expect(validateOverlayShortcutInput('Cmd+Shift+G', 'macos')).toEqual({
      ok: true,
      normalized: 'Shift+Cmd+G',
    });
    expect(validateOverlayShortcutInput('Ctrl+Shift+F9', 'windows')).toEqual({
      ok: true,
      normalized: 'Ctrl+Shift+F9',
    });

    for (const unsafe of ['', 'G', 'F1', 'Ctrl+C', 'Ctrl+V', 'Cmd+C', 'Alt+Tab', 'Alt+Shift', 'Ctrl+Alt+Space']) {
      expect(validateOverlayShortcutInput(unsafe).ok, `expected "${unsafe}" to be rejected`).toBe(false);
    }

    expect(OVERLAY_SHORTCUT_PRESETS.default.toggleShortcut).toBe('Alt+Shift+G');
    expect(OVERLAY_SHORTCUT_PRESETS.imeSafe.toggleShortcut).toBe('Ctrl+Alt+G');
    expect(DEFAULT_CRAFT_OVERLAY_STATUS.globalShortcutsEnabled).toBe(false);
  });

  it('clamps overlay opacity safely and consumes pending main-guide handoff exactly once', () => {
    expect(clampOverlayOpacity(0.1)).toBe(0.35);
    expect(clampOverlayOpacity(1.4)).toBe(1);
    expect(clampOverlayOpacity(0.846)).toBe(0.85);
    expect(clampOverlayOpacity(Number.NaN)).toBe(DEFAULT_CRAFT_OVERLAY_STATUS.opacity);

    setPendingMainGuideHandoff('Rarity: Rare\nDualstring Bow\nItem Level: 82');
    expect(takePendingMainGuideHandoff()).toContain('Dualstring Bow');
    expect(takePendingMainGuideHandoff()).toBeNull();
  });

  it('parses and horizontally aligns Korean items with P/S tier badges, desecrated/rune tags, and evaluation', () => {
    const scenario = OVERLAY_SAMPLE_SCENARIOS[0];
    const draft = parseItemForTradeQuery(scenario.itemRawText);
    const mine = parseComparisonItem(scenario.itemRawText, { db: DB, draft });
    const listing = parseComparisonItem(scenario.sampleListings[1].pobRawText, { db: DB });

    expect(mine).not.toBeNull();
    expect(listing).not.toBeNull();
    expect(mine!.name).toBe('역병 가죽');
    expect(mine!.baseType).toBe('해적 외투');
    expect(mine!.properties.evasion).toBe(2347);
    expect(mine!.properties.quality).toBe(20);
    expect(mine!.properties.sockets).toBe(2);
    expect(mine!.properties.reqLevel).toBe(80);
    expect(mine!.properties.ilvl).toBe(81);
    expect(mine!.implicits).toContain('이동 속도 5% 증가');

    const aligned = alignComparisonItems(mine!, listing!, draft);
    const chaosRow = aligned.mods.find(
      (r) => r.left?.text.includes('카오스 저항') && r.right?.text.includes('카오스 저항'),
    );
    expect(chaosRow).toBeDefined();
    expect(chaosRow!.left!.tierBadge).toBe('S1');
    expect(chaosRow!.right!.tierBadge).toBe('S1');

    const regenRow = aligned.mods.find((r) => r.left?.text.includes('생명력 13.8 재생'));
    expect(regenRow).toBeDefined();
    expect(regenRow!.left!.tierBadge).toBe('S5');
    expect(regenRow!.right).toBeNull();

    const evalSummary = evaluateComparisonItem(mine!);
    expect(evalSummary.score).toBeGreaterThanOrEqual(50);
    expect(evalSummary.t1Count).toBeGreaterThanOrEqual(2);
    expect(evalSummary.keyMods.length).toBeGreaterThan(0);

    const metrics = extractListingMetrics(scenario.sampleListings[1], makeStubStore().marketRates);
    expect(metrics.ilvl).toBe(81);
    expect(metrics.quality).toBe(20);
    expect(metrics.primaryStatLabel).toBe('EV');
    expect(metrics.primaryStatValue).toBe(2560);
    expect(metrics.tags.some((t) => t.key === 'desecrated')).toBe(true);
    expect(formatCompactNumberKo(19000)).toBe('1.9만');
    expect(formatRelativeAgeKo(540)).toBe('9시간 전');

    const filteredUncorrupted = filterAndSortComparisonListings(scenario.sampleListings, {
      ageFilter: 'all',
      specialFilter: 'uncorrupted',
      securableOnly: true,
      sortAsc: true,
    });
    expect(filteredUncorrupted.every((l) => !l.corrupted)).toBe(true);
    expect(filteredUncorrupted.length).toBe(4);

    // Unpriced listings always remain last even on descending price sort
    const withUnpriced = [
      ...scenario.sampleListings.slice(0, 2),
      { ...scenario.sampleListings[0], id: 'unpriced-1', priceEx: null, priceDiv: null, priceAmount: 0 },
    ];
    const sortedDesc = filterAndSortComparisonListings(withUnpriced, {
      ageFilter: 'all',
      specialFilter: 'all',
      securableOnly: true,
      sortAsc: false,
    });
    expect(sortedDesc.at(-1)?.id).toBe('unpriced-1');

    // Currency amount and orb denomination stay paired across all conversion modes
    const divListing = { priceAmount: 2, priceCurrency: 'divine' };
    const divMetrics = { convertedDiv: 2, convertedEx: 224 };
    expect(resolveListingPrimaryDisplay(divListing, divMetrics, 'exalted')).toEqual({
      amountText: '224',
      orb: 'exalted',
      currencySlug: 'exalted',
    });
    expect(resolveListingPrimaryDisplay(divListing, divMetrics, 'divine')).toEqual({
      amountText: '2',
      orb: 'divine',
      currencySlug: 'divine',
    });
    const chaosListing = { priceAmount: 3, priceCurrency: 'chaos' };
    const chaosMetrics = { convertedDiv: 0.39, convertedEx: 43.5 };
    expect(resolveListingPrimaryDisplay(chaosListing, chaosMetrics, 'original')).toEqual({
      amountText: '3',
      orb: 'chaos',
      currencySlug: 'chaos',
    });
    expect(resolveListingPrimaryDisplay(chaosListing, chaosMetrics, 'divine')).toEqual({
      amountText: '44',
      orb: 'exalted',
      currencySlug: 'exalted',
    });
  });

  it('renders reworked CraftOverlayView cleanly on Windows interactive mode, Craft tab, and macOS click-through mode', () => {
    const scenario = OVERLAY_SAMPLE_SCENARIOS[0];
    const winStatus: CraftOverlayStatus = {
      ...DEFAULT_CRAFT_OVERLAY_STATUS,
      open: true,
      visible: true,
      clickThrough: false,
      opacity: 0.9,
      pinnedAllSpaces: true,
      globalShortcutsEnabled: true,
      toggleShortcut: 'Ctrl+Alt+G',
      clickThroughShortcut: 'Ctrl+Alt+X',
      platform: 'windows',
    };
    const winHtml = renderToStaticMarkup(
      <CraftOverlayView
        initialDb={DB}
        initialStatus={winStatus}
        initialRawText={scenario.itemRawText}
      />,
    );
    expect(winHtml).toContain('아이템 평가 · 제작 가이드 오버레이');
    expect(winHtml).toContain('시즌 <strong>Conquerors of Wraeclast</strong>');
    expect(winHtml).toContain('Windows 전체 창 모드(Borderless) 권장');
    expect(winHtml).toContain('90%');
    expect(winHtml).toContain('표시 Ctrl+Alt+G · 통과 Ctrl+Alt+X');
    expect(winHtml).toContain('역병 가죽');
    expect(winHtml).toContain('티어 분석');
    expect(winHtml).toContain('실시간 시세 검색');
    expect(winHtml).not.toContain('클릭 통과 활성');

    const craftTabHtml = renderToStaticMarkup(
      <CraftOverlayView
        initialDb={DB}
        initialStatus={winStatus}
        initialTab="craft"
        initialRawText={scenario.itemRawText}
      />,
    );
    expect(craftTabHtml).toContain('craft-guide-root is-compact');
    expect(craftTabHtml).toContain('친절한 원스톱 제작 가이드');

    const macClickThrough: CraftOverlayStatus = {
      ...winStatus,
      clickThrough: true,
      opacity: 0.75,
      toggleShortcut: 'Alt+Shift+G',
      clickThroughShortcut: 'Alt+Shift+X',
      platform: 'macos',
    };
    const macHtml = renderToStaticMarkup(<CraftOverlayView initialDb={DB} initialStatus={macClickThrough} />);
    expect(macHtml).toContain('is-click-through');
    expect(macHtml).toContain('클릭 통과 활성');
    expect(macHtml).toContain('Alt+Shift+X');
    expect(macHtml).toContain('macOS 모든 스페이스/전체 화면 위 지원');
  });

  it('renders main-window overlay launch & click-through unlock buttons only in non-compact mode', () => {
    const mainHtml = renderToStaticMarkup(
      <CraftGuidePanel
        store={makeStubStore()}
        db={DB}
        selection={{ baseId: DUALSTRING_BOW_ID, ilvl: 82, targetModIds: [] }}
        onChange={() => {}}
        onOpenOverlay={() => {}}
        overlayVisible
        overlayClickThrough
        onUnlockOverlayClickThrough={() => {}}
      />,
    );
    expect(mainHtml).toContain('오버레이 숨기기');
    expect(mainHtml).toContain('오버레이 클릭 통과 해제');

    const compactHtml = renderToStaticMarkup(
      <CraftGuidePanel
        store={makeStubStore()}
        db={DB}
        selection={{ baseId: DUALSTRING_BOW_ID, ilvl: 82, targetModIds: [] }}
        onChange={() => {}}
        onOpenOverlay={() => {}}
        overlayVisible
        overlayClickThrough
        onUnlockOverlayClickThrough={() => {}}
        compact
      />,
    );
    expect(compactHtml).not.toContain('오버레이 숨기기');
    expect(compactHtml).not.toContain('오버레이 클릭 통과 해제');
  });
});
