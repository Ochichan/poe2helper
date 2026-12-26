import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  OVERLAY_SAMPLE_SCENARIOS,
  alignComparisonItems,
  computePriceDistribution,
  detectAppraisalItemSpecialty,
  evaluateComparisonItem,
  extractListingMetrics,
  filterAndSortComparisonListings,
  formatCompactNumberKo,
  formatRelativeAgeKo,
  parseComparisonItem,
  resolveEquippedGearRawText,
  resolveListingPrimaryDisplay,
} from '../src/engine/itemComparisonEngine';
import { withRawText } from '../src/engine/pobItemText';
import {
  applySmartModPreset,
  buildPoeStashPriceNote,
  buildRelaxedQuerySteps,
  countActiveDraftFilters,
  parseItemForTradeQuery,
  serializeTrade2QueryPayload,
  togglePropertyFilter,
  togglePseudoStat,
  updateModBounds,
} from '../src/engine/tradeQueryBuilder';
import {
  clampOverlayOpacity,
  OVERLAY_SHORTCUT_PRESETS,
  overlayShortcutUsesAlt,
  setPendingMainGuideHandoff,
  takePendingMainGuideHandoff,
  validateOverlayShortcutInput,
} from '../src/services/craftOverlaySync';
import {
  clearTrade2QueryCacheForTests,
  searchAndFetchTrade2Listings,
} from '../src/services/trade2Client';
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
    expect(validateOverlayShortcutInput('Ctrl+Shift+G', 'windows')).toEqual({
      ok: true,
      normalized: 'Ctrl+Shift+G',
    });
    expect(validateOverlayShortcutInput('Ctrl+Shift+X', 'macos')).toEqual({
      ok: true,
      normalized: 'Ctrl+Shift+X',
    });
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

    expect(OVERLAY_SHORTCUT_PRESETS.default.toggleShortcut).toBe('Ctrl+Shift+G');
    expect(OVERLAY_SHORTCUT_PRESETS.default.clickThroughShortcut).toBe('Ctrl+Shift+X');
    expect(OVERLAY_SHORTCUT_PRESETS.fnSafe.toggleShortcut).toBe('Ctrl+Shift+F8');
    expect(OVERLAY_SHORTCUT_PRESETS.fnSafe.clickThroughShortcut).toBe('Ctrl+Shift+F9');
    expect(OVERLAY_SHORTCUT_PRESETS.imeSafe.toggleShortcut).toBe('Ctrl+Alt+G');
    expect(DEFAULT_CRAFT_OVERLAY_STATUS.toggleShortcut).toBe('Ctrl+Shift+G');
    expect(DEFAULT_CRAFT_OVERLAY_STATUS.clickThroughShortcut).toBe('Ctrl+Shift+X');
    expect(DEFAULT_CRAFT_OVERLAY_STATUS.globalShortcutsEnabled).toBe(false);

    expect(overlayShortcutUsesAlt('Ctrl+Shift+G')).toBe(false);
    expect(overlayShortcutUsesAlt('Ctrl+Shift+F8')).toBe(false);
    expect(overlayShortcutUsesAlt('Alt+Shift+G')).toBe(true);
    expect(overlayShortcutUsesAlt('Option+Shift+X')).toBe(true);
    expect(overlayShortcutUsesAlt('Ctrl+Alt+G')).toBe(true);

    // Regression guard: native global shortcuts must fire on Key Release (not Press) and default to Alt-free combos
    // so PoE 2 never misses an Alt KeyUp event and misinterprets chat Enter as Alt+Enter (fullscreen toggle).
    const overlayRs = readFileSync('src-tauri/src/overlay.rs', 'utf8');
    expect(overlayRs).toContain('ShortcutState::Released');
    expect(overlayRs).not.toContain('ShortcutState::Pressed');
    expect(overlayRs).toContain('DEFAULT_TOGGLE_SHORTCUT: &str = "Ctrl+Shift+G"');
    expect(overlayRs).toContain('DEFAULT_CLICK_THROUGH_SHORTCUT: &str = "Ctrl+Shift+X"');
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
        useCompactSubTabs
      />,
    );
    expect(compactHtml).not.toContain('오버레이 숨기기');
    expect(compactHtml).not.toContain('오버레이 클릭 통과 해제');
    expect(compactHtml).toContain('진단 · 천장');
    expect(compactHtml).toContain('단계별 레시피');
    expect(compactHtml).toContain('옵션 도감');
    expect(compactHtml).toContain('가치 사다리');
  });

  it('supports P0 smart filter presets, inline min/max bounds, property/base/pseudo toggles, and price distribution outliers', () => {
    const scenario = OVERLAY_SAMPLE_SCENARIOS[0];
    const smartDraft = parseItemForTradeQuery(scenario.itemRawText, { defaultFilterPreset: 'smart' })!;
    expect(smartDraft.mods.filter((m) => m.enabled).length).toBeLessThanOrEqual(3);

    const allDraft = applySmartModPreset(smartDraft, 'all');
    expect(allDraft.mods.filter((m) => m.enabled).length).toBeGreaterThanOrEqual(5);

    const noneDraft = applySmartModPreset(allDraft, 'none');
    expect(noneDraft.mods.filter((m) => m.enabled).length).toBe(0);

    // Inline min/max bounds serialize cleanly to Trade2 stat filters
    const firstMod = allDraft.mods.find((m) => m.matched && m.statId)!;
    const bounded = updateModBounds(allDraft, firstMod.id, { minValue: 25, maxValue: 35 });
    const withProps = togglePropertyFilter(
      togglePropertyFilter(togglePropertyFilter(bounded, 'evasion'), 'sockets'),
      'baseType',
    );
    const payload = serializeTrade2QueryPayload(withProps);
    const statsGroup = (payload.query.stats as Array<{ filters: Array<{ id: string; value: { min?: number; max?: number } }> }>)[0];
    const serializedFirst = statsGroup.filters.find((f) => f.id === firstMod.statId);
    expect(serializedFirst?.value).toEqual({ min: 25, max: 35 });
    expect(payload.query.type).toBe('해적 외투');
    const eqFilters = (payload.query.filters as { equipment_filters?: { filters?: Record<string, unknown> } }).equipment_filters?.filters;
    expect(eqFilters?.ev).toBeDefined();
    expect(eqFilters?.rune_sockets).toEqual({ min: 2 });

    // Enabling Pseudo Total Ele Res auto-disables individual elemental res mods,
    // disabling it restores those exact mods, and 'all' preset clears pseudoTotals cleanly
    const pseudoOn = togglePseudoStat(allDraft, 'pseudo-ele-res');
    expect(pseudoOn.pseudoTotals.find((p) => p.id === 'pseudo-ele-res')?.enabled).toBe(true);
    expect(pseudoOn.mods.find((m) => m.text.includes('번개 저항'))?.enabled).toBe(false);

    const pseudoOff = togglePseudoStat(pseudoOn, 'pseudo-ele-res');
    expect(pseudoOff.pseudoTotals.find((p) => p.id === 'pseudo-ele-res')?.enabled).toBe(false);
    expect(pseudoOff.mods.find((m) => m.text.includes('번개 저항'))?.enabled).toBe(true);

    const resetAllFromPseudo = applySmartModPreset(pseudoOn, 'all');
    expect(resetAllFromPseudo.pseudoTotals.every((p) => !p.enabled)).toBe(true);
    expect(resetAllFromPseudo.mods.find((m) => m.text.includes('번개 저항'))?.enabled).toBe(true);

    // Price distribution histogram detects low price-fixer outlier (11 Div vs 55–99 Div cluster)
    const dist = computePriceDistribution(scenario.sampleListings, 'divine', 112);
    expect(dist).not.toBeNull();
    expect(dist!.bins.length).toBeGreaterThanOrEqual(5);
    expect(dist!.lowOutlierIds).toContain('sample-coat-1');
    expect(dist!.bins.some((b) => b.containsMedian)).toBe(true);

    // Numeric mod deltas & craft diff status computed accurately on aligned rows
    const mine = parseComparisonItem(scenario.itemRawText, { db: DB, draft: allDraft })!;
    const listing = parseComparisonItem(scenario.sampleListings[1].pobRawText, { db: DB })!;
    const aligned = alignComparisonItems(mine, listing, allDraft);
    const lightRow = aligned.mods.find((r) => r.left?.text.includes('번개 저항') && r.right?.text.includes('번개 저항'));
    expect(lightRow?.valueDelta).toBe(4);
    expect(lightRow?.deltaLabel).toBe('+4%');
    expect(lightRow?.diffStatus).toBe('upgraded');
  });

  it('detects Waystone danger mods, Unique roll perfection, Currency rates, and PoB2 equipped gear text', () => {
    const waystone = OVERLAY_SAMPLE_SCENARIOS.find((s) => s.id === 'sample-waystone-t15-ko')!;
    const wsView = parseComparisonItem(waystone.itemRawText, { db: DB })!;
    const wsSpec = detectAppraisalItemSpecialty(waystone.itemRawText, wsView);
    expect(wsSpec.kind).toBe('waystone');
    if (wsSpec.kind === 'waystone') {
      expect(wsSpec.tier).toBe(15);
      expect(wsSpec.quantityPct).toBe(38);
      expect(wsSpec.dangers.some((d) => d.severity === 'critical' && d.tagKo === '피해 반사')).toBe(true);
      expect(wsSpec.dangers.some((d) => d.severity === 'critical' && d.tagKo === '최대 저항 감소')).toBe(true);
    }

    const uniq = OVERLAY_SAMPLE_SCENARIOS.find((s) => s.id === 'sample-unique-ingenuity-ko')!;
    const uniqView = parseComparisonItem(uniq.itemRawText, { db: DB })!;
    const uniqSpec = detectAppraisalItemSpecialty(uniq.itemRawText, uniqView, makeStubStore().marketRates);
    expect(uniqSpec.kind).toBe('unique');
    if (uniqSpec.kind === 'unique') {
      expect(uniqSpec.rollEntries.length).toBe(2);
      expect(uniqSpec.rollEntries[0].perfectionPct).toBe(90);
      expect(uniqSpec.avgPerfectionPct).toBe(85);
    }

    // Actual PoE2 Alt-copy format `72(50-75)%` must preserve roll ranges before itemCopyForParsing strips them
    const altUniqueRaw = [
      'Item Class: Body Armours',
      'Rarity: Unique',
      'Ghostwrithe',
      'Tattered Robe',
      '--------',
      'Item Level: 80',
      '--------',
      '72(50-75)% increased Energy Shield',
      '+115(100-120) to maximum Energy Shield',
    ].join('\n');
    const altUniqView = parseComparisonItem(altUniqueRaw, { db: DB })!;
    const altUniqSpec = detectAppraisalItemSpecialty(altUniqueRaw, altUniqView);
    expect(altUniqSpec.kind).toBe('unique');
    if (altUniqSpec.kind === 'unique') {
      expect(altUniqSpec.rollEntries.length).toBe(2);
      expect(altUniqSpec.rollEntries[0]).toMatchObject({ value: 72, min: 50, max: 75, perfectionPct: 88 });
      expect(altUniqSpec.rollEntries[1]).toMatchObject({ value: 115, min: 100, max: 120, perfectionPct: 75 });
    }

    const currencyRaw = '아이템 종류: 중첩 가능 화폐\n아이템 희귀도: 화폐\n신성한 오브\n--------\n중첩 크기: 5/20';
    const currView = parseComparisonItem(currencyRaw, { db: DB })!;
    const currSpec = detectAppraisalItemSpecialty(currencyRaw, currView, makeStubStore().marketRates);
    expect(currSpec.kind).toBe('currency_or_gem');
    if (currSpec.kind === 'currency_or_gem') {
      expect(currSpec.unitEx).toBe(112);
      expect(currSpec.stackEx).toBe(560);
    }

    // Equipped gear resolver respects active weapon set AND ignores stale rawText when rawTextKey mismatches
    const stub = makeStubStore();
    stub.pob2State.gear.body_armour = {
      slotId: 'body_armour',
      slotKo: '갑옷',
      runeSlotKeys: ['armour', 'body_armour'],
      nameKo: '최신 갑옷',
      baseType: 'Vile Robe',
      rarity: 'rare',
      itemLevel: 82,
      energyShield: 745,
      maxSockets: 3,
      socketedIds: [],
      modLines: ['+90 to maximum Energy Shield'],
      rawText: 'Rarity: Rare\n구버전 갑옷\nOld Robe\n--------\nEnergy Shield: 120',
      rawTextKey: 'stale-signature-mismatch',
    };
    const equippedStale = resolveEquippedGearRawText(stub.pob2State, 'body_armour');
    expect(equippedStale?.name).toBe('최신 갑옷');
    expect(equippedStale?.rawText).toContain('Vile Robe');
    expect(equippedStale?.rawText).toContain('Energy Shield: 745');
    expect(equippedStale?.rawText).not.toContain('구버전 갑옷');

    const matchingWeapon2 = withRawText(
      {
        slotId: 'weapon',
        slotKo: '무기',
        runeSlotKeys: ['weapon'],
        nameKo: '2세트 지팡이',
        baseType: 'Chiming Staff',
        rarity: 'rare',
        itemLevel: 80,
        maxSockets: 1,
        socketedIds: [],
        modLines: ['+3 to Level of all Spell Skills'],
      },
      'Rarity: Rare\n2세트 지팡이\nChiming Staff\n--------\n+3 to Level of all Spell Skills',
    );
    stub.pob2State.activeWeaponSet = 2;
    stub.pob2State.gear.weapon = {
      ...matchingWeapon2,
      nameKo: '1세트 마법봉',
      baseType: 'Twisted Wand',
      rawText: undefined,
      rawTextKey: undefined,
    };
    stub.pob2State.weaponSet2 = {
      weapon: matchingWeapon2,
      offhand: stub.pob2State.gear.offhand,
    };
    const equippedSet2 = resolveEquippedGearRawText(stub.pob2State, 'weapon');
    expect(equippedSet2?.name).toBe('2세트 지팡이');
    expect(equippedSet2?.rawText).toContain('Chiming Staff');

    // Query cache helper resets cleanly
    clearTrade2QueryCacheForTests();
    expect(typeof searchAndFetchTrade2Listings).toBe('function');
  });

  it('promotes armour EV / weapon DPS in smart preset, fixes non-equipment Trade2 categories, and generates 1-click relax steps', () => {
    // 1. Evasion body armour smart preset promotes total EV and picks high-value secondary mods (never P7 local evasion or implicit)
    const coat = OVERLAY_SAMPLE_SCENARIOS[0];
    const smartCoat = parseItemForTradeQuery(coat.itemRawText, { defaultFilterPreset: 'smart' })!;
    expect(smartCoat.equipmentFilters.evEnabled).toBe(true);
    const enabledCoatTexts = smartCoat.mods.filter((m) => m.enabled).map((m) => m.text);
    expect(enabledCoatTexts).toContain('카오스 저항 +27%');
    expect(enabledCoatTexts).toContain('번개 저항 +33%');
    expect(enabledCoatTexts).not.toContain('회피 39% 증가');
    expect(enabledCoatTexts).not.toContain('이동 속도 5% 증가');
    expect(countActiveDraftFilters(smartCoat)).toBeGreaterThanOrEqual(4);

    // 2. Non-equipment specialties never fall back to category: 'weapon'
    const ws = OVERLAY_SAMPLE_SCENARIOS.find((s) => s.id === 'sample-waystone-t15-ko')!;
    const wsDraft = parseItemForTradeQuery(ws.itemRawText, { defaultFilterPreset: 'smart' })!;
    expect(wsDraft.specialtyKind).toBe('waystone');
    expect(wsDraft.tradeCategory).toBe('map.waystone');
    expect(wsDraft.ilvlMin).toBe(0);
    expect(wsDraft.mods.every((m) => !m.enabled)).toBe(true);
    const wsPayload = serializeTrade2QueryPayload(wsDraft);
    const wsFilters = wsPayload.query.filters as {
      type_filters?: { filters?: { category?: { option?: string } } };
      map_filters?: { filters?: { map_tier?: { min?: number } } };
    };
    expect(wsFilters.type_filters?.filters?.category?.option).toBe('map.waystone');
    expect(wsFilters.map_filters?.filters?.map_tier?.min).toBe(15);

    const gemRaw = '아이템 종류: 스킬 젬\n아이템 희귀도: 젬\n번개 화살\n--------\n레벨: 20\n퀄리티: +20%\n홈: S S S S';
    const gemDraft = parseItemForTradeQuery(gemRaw, { defaultFilterPreset: 'smart' })!;
    expect(gemDraft.specialtyKind).toBe('gem');
    expect(gemDraft.tradeCategory).toBe('gem');
    const gemPayload = serializeTrade2QueryPayload(gemDraft);
    expect(gemPayload.query.type).toBe('번개 화살');
    const gemMisc = (gemPayload.query.filters as { misc_filters?: { filters?: Record<string, unknown> } }).misc_filters?.filters;
    expect(gemMisc?.gem_level).toEqual({ min: 20 });
    expect(gemMisc?.quality).toEqual({ min: 20 });

    const currencyRaw = '아이템 종류: 중첩 가능 화폐\n아이템 희귀도: 화폐\n신성한 오브\n--------\n중첩 크기: 5/20';
    const currDraft = parseItemForTradeQuery(currencyRaw, { defaultFilterPreset: 'smart' })!;
    expect(currDraft.specialtyKind).toBe('currency');
    const currPayload = serializeTrade2QueryPayload(currDraft);
    expect(currPayload.query.type).toBe('신성한 오브');
    expect((currPayload.query.filters as { type_filters?: unknown } | undefined)?.type_filters).toBeUndefined();

    const jewelRaw = 'Item Class: Jewels\nRarity: Rare\nGale Shard\nEmerald\n--------\nItem Level: 81\n--------\n15% increased Critical Hit Chance\n10% increased Attack Speed';
    const jewelDraft = parseItemForTradeQuery(jewelRaw, { defaultFilterPreset: 'smart' })!;
    expect(jewelDraft.specialtyKind).toBe('jewel');
    expect(jewelDraft.tradeCategory).toBe('jewel');

    // 3. Unique smart check keeps base lookup clean (mods unchecked initially)
    const uniq = OVERLAY_SAMPLE_SCENARIOS.find((s) => s.id === 'sample-unique-ingenuity-ko')!;
    const uniqDraft = parseItemForTradeQuery(uniq.itemRawText, { defaultFilterPreset: 'smart' })!;
    expect(uniqDraft.matchByName).toBe(true);
    expect(uniqDraft.mods.every((m) => !m.enabled)).toBe(true);

    // 4. 1-Click Relax Ladder steps cleanly from ilvl -> margin -> securable -> drop mod
    const relaxSteps = buildRelaxedQuerySteps(smartCoat);
    expect(relaxSteps.length).toBeGreaterThanOrEqual(3);
    expect(relaxSteps[0].id).toBe('relax-ilvl');
    const afterStep1 = relaxSteps[0].apply(smartCoat);
    expect(afterStep1.ilvlMin).toBe(0);
    const nextSteps = buildRelaxedQuerySteps(afterStep1);
    expect(nextSteps.some((s) => s.id.startsWith('relax-margin'))).toBe(true);
    expect(nextSteps.some((s) => s.id === 'relax-online')).toBe(true);

    // 5. PoE2 stash buyout note formatting & multi-column listing sorting + gold fee
    expect(buildPoeStashPriceNote(55.4, 'divine')).toBe('~b/o 55.4 divine');
    expect(buildPoeStashPriceNote(120.2, 'exalted')).toBe('~b/o 120 exalted');
    const byIlvlDesc = filterAndSortComparisonListings(coat.sampleListings, {
      ageFilter: 'all',
      specialFilter: 'all',
      securableOnly: true,
      sortBy: 'ilvl',
      sortAsc: false,
    });
    expect(byIlvlDesc[0].ilvl).toBeGreaterThanOrEqual(byIlvlDesc[byIlvlDesc.length - 1].ilvl);
    const metrics = extractListingMetrics(coat.sampleListings[0], makeStubStore().marketRates);
    expect(metrics.goldFeeLabelKo).toBe('4.2k G');
  });
});
