import {
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Hammer,
  Layers,
  PictureInPicture2,
  Plus,
  RefreshCw,
  Scale,
  Search,
  ShoppingCart,
  Sparkles,
  Star,
  Swords,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GEAR_SLOT_LABELS_KO, POE2_UNIQUE_ITEMS, guessGearSlotFromItemText } from '../data/poe2ItemCatalog';
import { activeGearSet } from '../engine/activeGear';
import { comparePastedItemAgainstSlot } from '../engine/buildTradeEngine';
import {
  CRAFT_GUIDE_SAMPLES,
  analyzeIlvlCutoffs,
  inspectCraftGuideItem,
  type InspectedCraftItem,
} from '../engine/craftGuideEngine';
import {
  OVERLAY_SAMPLE_SCENARIOS,
  alignComparisonItems,
  evaluateComparisonItem,
  extractListingMetrics,
  filterAndSortComparisonListings,
  formatCompactNumberKo,
  parseComparisonItem,
  resolveListingPrimaryDisplay,
  type ListingAgeFilter,
  type ListingSpecialFilter,
  type PriceCurrencyMode,
} from '../engine/itemComparisonEngine';
import { evaluateEquipmentEligibilityRecords, type EquipmentEligibilityStatus } from '../engine/listingVerification';
import { GEAR_SLOT_TO_POB_SLOT } from '../engine/pob2SynergyBridge';
import {
  convertTrade2EntriesToPobListings,
  resolveCurrencyRateEx,
  summarizeTrade2OptionPremium,
  summarizeTrade2PriceBand,
  toPob2EnglishItemText,
  type Trade2FetchedListing,
  type Trade2OptionPremiumSummary,
  type Trade2PriceBandSummary,
} from '../engine/trade2ItemToPob';
import {
  ensureTradeQueryStatDictionary,
  parseItemForTradeQuery,
  serializeTrade2QueryPayload,
  updateDraftRollMargin,
  type RollMarginPreset,
  type TradeItemQueryDraft,
} from '../engine/tradeQueryBuilder';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { localizeCraftCurrencyKo } from '../services/craftPrices';
import { fetchUniqueMarketSnapshot, type UniqueMarketSnapshot } from '../services/marketRates';
import { readClipboard, writeClipboard } from '../services/nativeBridge';
import { isUnconfiguredDefaultLocalServer } from '../services/serverReachability';
import {
  buildTrade2BrowserUrl,
  getTrade2RateLimitStatus,
  searchAndFetchTrade2Listings,
  subscribeTrade2RateLimit,
  type Trade2RateLimitStatus,
  type Trade2Realm,
} from '../services/trade2Client';
import type { TradeStatDictionaryEntry } from '../services/tradeStatDictionary';
import type { AppStore } from '../store/useAppStore';
import type { CraftDb } from '../types/craftDb';
import type { CraftSelection } from '../types/craftSelection';
import type { GearSlotId } from '../types/pob2';
import type { PobItemSwapPower } from '../types/pobPrecise';
import { CraftGuidePanel } from '../views/CraftGuidePanel';
import { fmtSigned, pobNum } from '../views/build/pobFormat';
import { classifyAppraisalVerdict, type AppraisalBuildDelta } from '../engine/appraisalVerdict';
import './itemAppraisalOverlay.css';

export type OverlayLayoutMode = 'compare' | 'split' | 'compact';
export type OverlayRightTab = 'market' | 'craft' | 'build';

export interface ItemAppraisalOverlayProps {
  store: AppStore;
  mode: 'overlay' | 'embedded';
  rawText: string;
  onRawTextChange: (nextRawText: string, meta?: { fromPaste?: boolean }) => void;
  db?: CraftDb | null;
  craftSelection?: CraftSelection;
  onCraftSelectionChange?: (next: CraftSelection) => void;
  layoutMode?: OverlayLayoutMode;
  activeTab?: OverlayRightTab;
  onActiveTabChange?: (next: OverlayRightTab) => void;
  onOpenSimulator?: () => void;
  onOpenOverlay?: (rawText: string) => void;
  overlayVisible?: boolean;
  onAddToDumpQueue?: (payload: {
    name: string;
    baseType: string;
    slotId: GearSlotId;
    rawText: string;
    estimatedEx: number | null;
    dpsDeltaPct: number | null;
    ehpDeltaPct: number | null;
    verdict: ReturnType<typeof classifyAppraisalVerdict>['verdict'];
  }) => void;
  autoQueueOnAppraise?: boolean;
  onAutoQueueChange?: (next: boolean) => void;
  onBookmarkItem?: (payload: { name: string; rawText: string }) => void;
  onResolvedMetrics?: (metrics: {
    rawText: string;
    estimatedEx: number | null;
    dpsDeltaPct: number | null;
    ehpDeltaPct: number | null;
    verdict: ReturnType<typeof classifyAppraisalVerdict>['verdict'];
    uniqueSnapshot: UniqueMarketSnapshot | null;
  }) => void;
}

const ROLL_PRESETS: readonly RollMarginPreset[] = [80, 85, 90, 100];

function CurrencyOrbIcon({ kind, size = 14 }: { kind: 'divine' | 'exalted' | 'chaos'; size?: number }) {
  if (kind === 'divine') {
    return (
      <span className="iao-orb-icon" title="신성한 오브 (Divine)" aria-hidden="true">
        <svg width={size} height={size} viewBox="0 0 20 20">
          <defs>
            <radialGradient id="orbDivGrad" cx="38%" cy="32%" r="65%">
              <stop offset="0%" stopColor="#f8e8b0" />
              <stop offset="55%" stopColor="#c7a052" />
              <stop offset="100%" stopColor="#5c4724" />
            </radialGradient>
          </defs>
          <circle cx="10" cy="10" r="8.2" fill="url(#orbDivGrad)" stroke="#e6cc86" strokeWidth="1.1" />
          <polygon points="10,3.8 13.8,10 10,16.2 6.2,10" fill="#2c2214" fillOpacity="0.45" stroke="#f7e3a4" strokeWidth="0.9" />
          <line x1="10" y1="4.8" x2="10" y2="15.2" stroke="#f7e3a4" strokeWidth="0.9" strokeOpacity="0.85" />
          <circle cx="10" cy="10" r="1.7" fill="#fff2c2" />
        </svg>
      </span>
    );
  }
  if (kind === 'exalted') {
    return (
      <span className="iao-orb-icon" title="엑잘티드 오브 (Exalted)" aria-hidden="true">
        <svg width={size} height={size} viewBox="0 0 20 20">
          <defs>
            <radialGradient id="orbExGrad" cx="38%" cy="30%" r="68%">
              <stop offset="0%" stopColor="#ffd788" />
              <stop offset="58%" stopColor="#c57f2c" />
              <stop offset="100%" stopColor="#543311" />
            </radialGradient>
          </defs>
          <circle cx="10" cy="10" r="8.2" fill="url(#orbExGrad)" stroke="#e8b25a" strokeWidth="1.1" />
          <path d="M10 4.2 L12.8 8.2 L15.4 10 L12.8 11.8 L10 15.8 L7.2 11.8 L4.6 10 L7.2 8.2 Z" fill="#3a230b" fillOpacity="0.4" stroke="#ffe1a3" strokeWidth="0.9" />
        </svg>
      </span>
    );
  }
  return (
    <span className="iao-orb-icon" title="카오스 오브 (Chaos)" aria-hidden="true">
      <svg width={size} height={size} viewBox="0 0 20 20">
        <defs>
          <radialGradient id="orbChaosGrad" cx="38%" cy="32%" r="68%">
            <stop offset="0%" stopColor="#d9c6ad" />
            <stop offset="60%" stopColor="#86725c" />
            <stop offset="100%" stopColor="#3b3127" />
          </radialGradient>
        </defs>
        <circle cx="10" cy="10" r="8.2" fill="url(#orbChaosGrad)" stroke="#baa58b" strokeWidth="1.1" />
        <polygon points="10,5 14.3,12.8 5.7,12.8" fill="none" stroke="#efe0cc" strokeWidth="1.1" strokeLinejoin="round" />
        <circle cx="10" cy="10.4" r="1.4" fill="#efe0cc" />
      </svg>
    </span>
  );
}

function AffixBellCurve({ position }: { position: number }) {
  const clamped = Math.min(0.95, Math.max(0.08, position));
  const dotX = 6 + clamped * 68;
  // Bell curve height around center x=40 (sigma ~15)
  const norm = (dotX - 40) / 14.5;
  const bellY = 26 - Math.exp(-0.5 * norm * norm) * 20;
  return (
    <svg width="80" height="30" viewBox="0 0 80 30" aria-hidden="true" style={{ flexShrink: 0 }}>
      <defs>
        <linearGradient id="iaoCurveFill" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#6c80dc" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#ebd071" stopOpacity="0.32" />
        </linearGradient>
      </defs>
      <path
        d="M 4 26 C 18 26, 26 6, 40 6 C 54 6, 62 26, 76 26"
        fill="url(#iaoCurveFill)"
        stroke="#7885a3"
        strokeWidth="1.4"
      />
      <line x1="4" y1="26" x2="76" y2="26" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
      <circle cx={dotX} cy={bellY} r="3.2" fill="#f0c95c" stroke="#181a21" strokeWidth="1.2" />
    </svg>
  );
}

function deltaFromSwapPower(slotId: GearSlotId, power: PobItemSwapPower, level: number): AppraisalBuildDelta {
  const dpsPctRaw =
    pobNum(power.pct, 'FullDPS') ??
    pobNum(power.pct, 'CombinedDPS') ??
    pobNum(power.pct, 'TotalDPS') ??
    pobNum(power.pct, 'MinionCombinedDPS') ??
    0;
  const dpsDeltaPct = Math.round(dpsPctRaw * 10) / 10;
  const ehpDeltaPct = Math.round((pobNum(power.pct, 'TotalEHP') ?? 0) * 10) / 10;
  const fire = pobNum(power.deltas, 'FireResist') ?? 0;
  const cold = pobNum(power.deltas, 'ColdResist') ?? 0;
  const light = pobNum(power.deltas, 'LightningResist') ?? 0;
  const chaos = pobNum(power.deltas, 'ChaosResist') ?? 0;
  const str = pobNum(power.deltas, 'Str') ?? 0;
  const dex = pobNum(power.deltas, 'Dex') ?? 0;
  const int = pobNum(power.deltas, 'Int') ?? 0;
  const spirit = pobNum(power.deltas, 'SpiritUnreserved') ?? pobNum(power.deltas, 'Spirit') ?? 0;
  const fireFloor = pobNum(power.base, 'FireResist');
  const coldFloor = pobNum(power.base, 'ColdResist');
  const lightningFloor = pobNum(power.base, 'LightningResist');
  const minEleResPct =
    fireFloor !== null && coldFloor !== null && lightningFloor !== null
      ? Math.min(fireFloor, coldFloor, lightningFloor)
      : undefined;
  const eligibility = evaluateEquipmentEligibilityRecords(power.base, power.with, {
    level,
    minEleResPct,
    requireSpiritNonNegative: true,
  });
  const eligibilityReasonKo = eligibility.checks
    .filter((row) => row.status !== 'satisfied')
    .map((row) => row.reasonKo)
    .join(' · ');

  return {
    source: 'pob2',
    slotId,
    dpsDeltaPct,
    ehpDeltaPct,
    eleResDeltaPct: Math.round((fire + cold + light) * 10) / 10,
    chaosResDeltaPct: Math.round(chaos * 10) / 10,
    attrDelta: Math.round((str + dex + int) * 10) / 10,
    spiritDelta: Math.round(spirit * 10) / 10,
    eligibilityStatus: eligibility.status as EquipmentEligibilityStatus,
    eligibilityReasonKo: eligibilityReasonKo || '장착 조건 충족',
  };
}

function humanizePobDeltaError(error: string): string {
  if (/could not find an item base|unknown base|item base/i.test(error)) {
    return '이 아이템의 베이스 유형을 PoB2 엔진에서 찾지 못해 장착 비교를 생략했습니다. 시세 탭에서 유사 매물을 먼저 확인하세요.';
  }
  if (/not ready|unavailable|wasm|worker/i.test(error)) {
    return 'PoB2 정밀 계산 엔진을 준비하는 중입니다. 잠시 후 다시 시도해 주세요.';
  }
  return `장착 비교를 계산하지 못했습니다 (${error}).`;
}

export function ItemAppraisalOverlay({
  store,
  mode,
  rawText,
  onRawTextChange,
  db = null,
  craftSelection,
  onCraftSelectionChange,
  layoutMode = 'compare',
  activeTab: controlledTab,
  onActiveTabChange,
  onOpenSimulator,
  onOpenOverlay,
  overlayVisible = false,
  onAddToDumpQueue,
  autoQueueOnAppraise = false,
  onAutoQueueChange,
  onBookmarkItem,
  onResolvedMetrics,
}: ItemAppraisalOverlayProps) {
  const [internalTab, setInternalTab] = useState<OverlayRightTab>('market');
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = useCallback(
    (next: OverlayRightTab) => {
      if (onActiveTabChange) onActiveTabChange(next);
      else setInternalTab(next);
    },
    [onActiveTabChange],
  );

  const [realm, setRealm] = useState<Trade2Realm>('kakao');
  const [dictionary, setDictionary] = useState<readonly TradeStatDictionaryEntry[] | undefined>(undefined);
  const [draft, setDraft] = useState<TradeItemQueryDraft | null>(() =>
    rawText.trim() ? parseItemForTradeQuery(rawText) : null,
  );
  const [slotOverride, setSlotOverride] = useState<'auto' | GearSlotId>('auto');
  const [rawDrawerOpen, setRawDrawerOpen] = useState(false);

  // Market search & listings state
  const [searching, setSearching] = useState(false);
  const searchGeneration = useRef(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [desktopNoticeUrl, setDesktopNoticeUrl] = useState<string | null>(null);
  const [liveListings, setLiveListings] = useState<Trade2FetchedListing[]>([]);
  const [listingsAreSample, setListingsAreSample] = useState(false);
  const [totalResultCount, setTotalResultCount] = useState<number | null>(null);
  const [priceBand, setPriceBand] = useState<Trade2PriceBandSummary | null>(null);
  const [optionPremium, setOptionPremium] = useState<Trade2OptionPremiumSummary | null>(null);
  const [optionPremiumTargetLabel, setOptionPremiumTargetLabel] = useState<string | null>(null);
  const [lastSearchedQueryKey, setLastSearchedQueryKey] = useState<string | null>(null);
  const [uniqueSnapshot, setUniqueSnapshot] = useState<UniqueMarketSnapshot | null>(null);

  // Comparison / filter UI state
  const [selectedListingId, setSelectedListingId] = useState<string | null>(null);
  const [currencyMode, setCurrencyMode] = useState<PriceCurrencyMode>('divine');
  const [ageFilter, setAgeFilter] = useState<ListingAgeFilter>('all');
  const [specialFilter, setSpecialFilter] = useState<ListingSpecialFilter>('all');
  const [sortAsc, setSortAsc] = useState(true);
  const [resultsViewMode, setResultsViewMode] = useState<'table' | 'expanded'>('table');
  const [evalDetailOpen, setEvalDetailOpen] = useState(false);
  const [copiedPrice, setCopiedPrice] = useState(false);
  const [copiedWhisperId, setCopiedWhisperId] = useState<string | null>(null);
  const [bookmarked, setBookmarked] = useState(false);

  // Build delta state
  const [buildDelta, setBuildDelta] = useState<AppraisalBuildDelta | null>(null);
  const [buildEvaluating, setBuildEvaluating] = useState(false);
  const [rateLimit, setRateLimit] = useState<Trade2RateLimitStatus>(() => getTrade2RateLimitStatus(realm));

  useEffect(() => {
    let active = true;
    void ensureTradeQueryStatDictionary().then((entries) => {
      if (active) setDictionary(entries);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setRateLimit(getTrade2RateLimitStatus(realm));
    return subscribeTrade2RateLimit((next) => {
      if (next.realm === realm) setRateLimit(next);
    });
  }, [realm]);

  useEffect(() => {
    if (!rateLimit.inCooldown) return;
    const timer = window.setInterval(() => {
      setRateLimit(getTrade2RateLimitStatus(realm));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [rateLimit.inCooldown, realm]);

  // Reset search results when league or realm changes
  useEffect(() => {
    searchGeneration.current += 1;
    setSearching(false);
    setLiveListings([]);
    setListingsAreSample(false);
    setTotalResultCount(null);
    setSelectedListingId(null);
    setPriceBand(null);
    setOptionPremium(null);
    setOptionPremiumTargetLabel(null);
    setLastSearchedQueryKey(null);
    setSearchError(null);
    setDesktopNoticeUrl(null);
  }, [realm, store.selectedLeague]);

  // Re-parse draft whenever rawText changes from outside or user paste
  const lastRawRef = useRef(rawText);
  useEffect(() => {
    if (lastRawRef.current === rawText) return;
    lastRawRef.current = rawText;
    searchGeneration.current += 1;
    setSearching(false);
    setSlotOverride('auto');
    setDraft(rawText.trim() ? parseItemForTradeQuery(rawText, { dictionary }) : null);
    setLiveListings([]);
    setListingsAreSample(false);
    setTotalResultCount(null);
    setSelectedListingId(null);
    setPriceBand(null);
    setOptionPremium(null);
    setOptionPremiumTargetLabel(null);
    setLastSearchedQueryKey(null);
    setSearchError(null);
    setDesktopNoticeUrl(null);
    setBookmarked(false);
  }, [rawText, dictionary]);

  // Hydrate Trade2 stat IDs once dictionary finishes loading without wiping user edits
  const prevDictRef = useRef(dictionary);
  useEffect(() => {
    if (!dictionary || prevDictRef.current === dictionary || !rawText.trim()) return;
    prevDictRef.current = dictionary;
    setDraft((prev) => {
      const fresh = parseItemForTradeQuery(rawText, {
        dictionary,
        rollMarginPct: prev?.rollMarginPct ?? 85,
        securableOnly: prev?.securableOnly ?? true,
      });
      if (!prev || !fresh) return fresh ?? prev;
      return {
        ...fresh,
        ilvlMin: prev.ilvlMin,
        corrupted: prev.corrupted,
        securableOnly: prev.securableOnly,
        rollMarginPct: prev.rollMarginPct,
        mods: fresh.mods.map((m, idx) => {
          const old = prev.mods[idx];
          return old && old.text === m.text && old.matched
            ? { ...m, enabled: old.enabled, minValue: old.minValue }
            : m;
        }),
      };
    });
  }, [dictionary, rawText]);

  const divineRate = useMemo(
    () => resolveCurrencyRateEx('divine', { marketRates: store.marketRates }) ?? 110,
    [store.marketRates],
  );
  const chaosRate = useMemo(
    () => resolveCurrencyRateEx('chaos', { marketRates: store.marketRates }) ?? 14,
    [store.marketRates],
  );

  const effectiveSlotId = useMemo<GearSlotId>(() => {
    if (slotOverride !== 'auto') return slotOverride;
    return rawText.trim() ? guessGearSlotFromItemText(rawText) : 'weapon';
  }, [slotOverride, rawText]);

  // Evaluate CraftDb inspection for exact 1.0 tiers and iLv cutoffs
  const inspectedCraft = useMemo<InspectedCraftItem | null>(() => {
    if (!db || !rawText.trim()) return null;
    try {
      return inspectCraftGuideItem(db, {
        rawText,
        baseId: craftSelection?.baseId,
        ilvl: craftSelection?.ilvl,
      });
    } catch {
      return null;
    }
  }, [db, rawText, craftSelection?.baseId, craftSelection?.ilvl]);

  const ilvlReport = useMemo(() => {
    if (!db || !inspectedCraft) return null;
    try {
      return analyzeIlvlCutoffs(db, inspectedCraft.base, inspectedCraft.ilvl, craftSelection?.targetModIds ?? []);
    } catch {
      return null;
    }
  }, [db, inspectedCraft, craftSelection?.targetModIds]);

  const myItemView = useMemo(
    () =>
      parseComparisonItem(rawText, {
        db,
        inspected: inspectedCraft,
        draft,
        dictionary,
      }),
    [rawText, db, inspectedCraft, draft, dictionary],
  );

  const affixEval = useMemo(
    () => (myItemView ? evaluateComparisonItem(myItemView, inspectedCraft, ilvlReport) : null),
    [myItemView, inspectedCraft, ilvlReport],
  );

  // Filtered + sorted listings
  const visibleListings = useMemo(
    () =>
      filterAndSortComparisonListings(liveListings, {
        ageFilter,
        specialFilter,
        securableOnly: Boolean(draft?.securableOnly),
        sortAsc,
      }),
    [liveListings, ageFilter, specialFilter, draft?.securableOnly, sortAsc],
  );

  const selectedListing = useMemo(
    () => visibleListings.find((l) => l.id === selectedListingId) ?? visibleListings[0] ?? null,
    [visibleListings, selectedListingId],
  );

  const listingItemView = useMemo(
    () =>
      selectedListing
        ? parseComparisonItem(selectedListing.pobRawText, { db, dictionary })
        : null,
    [selectedListing, db, dictionary],
  );

  const showDualColumns = layoutMode === 'compare' && Boolean(listingItemView);

  const aligned = useMemo(
    () => (myItemView ? alignComparisonItems(myItemView, showDualColumns ? listingItemView : null, draft) : null),
    [myItemView, showDualColumns, listingItemView, draft],
  );

  const selectedListingMetrics = useMemo(
    () => (selectedListing ? extractListingMetrics(selectedListing, store.marketRates) : null),
    [selectedListing, store.marketRates],
  );

  // Evaluate PoB2 build swap delta whenever rawText or slot changes
  useEffect(() => {
    if (!rawText.trim()) {
      setBuildEvaluating(false);
      setBuildDelta(null);
      return;
    }
    let cancelled = false;
    const pobAvailable = Boolean(store.pobPrecise?.view.available && store.pobPrecise?.withBuild);

    if (pobAvailable) {
      setBuildEvaluating(true);
      const pobSlotName =
        effectiveSlotId === 'weapon' || effectiveSlotId === 'offhand'
          ? GEAR_SLOT_TO_POB_SLOT[effectiveSlotId] + ['', ' Swap', ' Set 3'][activeGearSet(store.pob2State) - 1]
          : GEAR_SLOT_TO_POB_SLOT[effectiveSlotId];
      const englishRaw = toPob2EnglishItemText(rawText, dictionary);
      void store.pobPrecise!
        .withBuild((call) => call<PobItemSwapPower>('itemSwapPower', { raw: englishRaw, slot: pobSlotName }))
        .then((res) => {
          if (!cancelled) setBuildDelta(deltaFromSwapPower(effectiveSlotId, res, store.pob2State.level));
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setBuildDelta({
            source: 'pob2',
            slotId: effectiveSlotId,
            dpsDeltaPct: 0,
            ehpDeltaPct: 0,
            eleResDeltaPct: 0,
            chaosResDeltaPct: 0,
            attrDelta: 0,
            spiritDelta: 0,
            eligibilityStatus: 'unknown',
            eligibilityReasonKo: '정밀 장착 판정 실패',
            error: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => {
          if (!cancelled) setBuildEvaluating(false);
        });
    } else if (
      store.pob2Bundle &&
      (store.pob2Report ? store.pob2Report.calculation.completeDpsAvailable : true)
    ) {
      setBuildEvaluating(false);
      const cmp = comparePastedItemAgainstSlot(
        store.pob2Bundle.tree,
        store.pob2Bundle.gems,
        store.pob2Bundle.socketables,
        store.pob2State,
        rawText,
        effectiveSlotId,
      );
      if (cmp) {
        const findRow = (key: string) => cmp.rows.find((r) => r.key === key)?.delta ?? 0;
        setBuildDelta({
          source: 'ts_fallback',
          slotId: effectiveSlotId,
          dpsDeltaPct: cmp.dpsDeltaPct,
          ehpDeltaPct: cmp.ehpDeltaPct,
          eleResDeltaPct: findRow('eleResPct'),
          chaosResDeltaPct: findRow('chaosResPct'),
          attrDelta: 0,
          spiritDelta: findRow('freeSpirit'),
          eligibilityStatus: 'unknown',
          eligibilityReasonKo: '간이 추정은 예약 후 정신력·요구치를 확정하지 않음',
        });
      } else {
        setBuildDelta(null);
      }
    } else {
      setBuildEvaluating(false);
      setBuildDelta(null);
    }

    return () => {
      cancelled = true;
    };
  }, [rawText, effectiveSlotId, dictionary, store.pobPrecise, store.pob2State, store.pob2Bundle, store.pob2Report]);

  // Unique reference snapshot
  useEffect(() => {
    setUniqueSnapshot(null);
    if (!draft || draft.rarity !== 'Unique') return;
    if (store.uniqueMarketSnapshot?.isLive && store.uniqueMarketSnapshot.league === store.selectedLeague) {
      setUniqueSnapshot(store.uniqueMarketSnapshot);
      return;
    }
    if (!store.isDesktop && isUnconfiguredDefaultLocalServer(store.serverUrl ?? '')) return;
    let active = true;
    void fetchUniqueMarketSnapshot(store.selectedLeague, { serverBaseUrl: store.serverUrl })
      .then((snap) => {
        if (active && snap.isLive) setUniqueSnapshot(snap);
      })
      .catch(() => {
        // Optional unique market snapshot.
      });
    return () => {
      active = false;
    };
  }, [draft?.rarity, store.selectedLeague, store.serverUrl, store.isDesktop, store.uniqueMarketSnapshot]);

  const uniqueRefEx = useMemo(() => {
    if (!draft || draft.rarity !== 'Unique') return null;
    const candidates = new Set<string>();
    const addName = (name?: string | null) => {
      const trimmed = (name ?? '').trim().toLowerCase();
      if (trimmed) candidates.add(trimmed);
    };
    addName(draft.itemName);
    const lowerItem = draft.itemName.trim().toLowerCase();
    const catalogHit = POE2_UNIQUE_ITEMS.find(
      (u) => u.nameKo.trim().toLowerCase() === lowerItem || u.nameEn.trim().toLowerCase() === lowerItem,
    );
    if (catalogHit) {
      addName(catalogHit.nameEn);
      addName(catalogHit.nameKo);
    }
    if (rawText.trim()) {
      const translated = toPob2EnglishItemText(rawText, dictionary);
      const tLines = translated
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !/^-{4,}$/.test(l));
      const rarityIdx = tLines.findIndex((l) => /^Rarity:/i.test(l));
      if (rarityIdx >= 0 && tLines[rarityIdx + 1]) {
        addName(tLines[rarityIdx + 1]);
      }
    }
    if (uniqueSnapshot) {
      for (const key of candidates) {
        const direct = uniqueSnapshot.priceExByName[key];
        if (direct && direct > 0) return direct;
      }
      for (const [snapName, price] of Object.entries(uniqueSnapshot.priceExByName)) {
        if (price > 0 && candidates.has(snapName.trim().toLowerCase())) return price;
      }
    }
    const fromRates = store.marketRates.items.find(
      (i) =>
        candidates.has((i.nameEn ?? '').trim().toLowerCase()) ||
        candidates.has(i.nameKo.trim().toLowerCase()),
    )?.priceEx;
    return fromRates && fromRates > 0 ? fromRates : null;
  }, [draft, rawText, dictionary, uniqueSnapshot, store.marketRates.items]);

  const verdict = useMemo(
    () =>
      classifyAppraisalVerdict({
        dpsDeltaPct: buildDelta && !buildDelta.error ? buildDelta.dpsDeltaPct : null,
        ehpDeltaPct: buildDelta && !buildDelta.error ? buildDelta.ehpDeltaPct : null,
        priceBand: listingsAreSample ? null : priceBand,
        uniqueRefEx,
        reforgeEligible: store.reforgeEval?.eligible,
        eligibilityStatus: buildDelta?.eligibilityStatus,
      }),
    [buildDelta, listingsAreSample, priceBand, uniqueRefEx, store.reforgeEval?.eligible],
  );

  // Notify parent workbench whenever real metrics resolve
  useEffect(() => {
    if (!onResolvedMetrics || !rawText.trim()) return;
    const reliableBand = !listingsAreSample && priceBand?.confidence !== 'withheld' ? priceBand : null;
    const estEx = reliableBand?.p25Ex ?? reliableBand?.medianEx ?? uniqueRefEx ?? null;
    onResolvedMetrics({
      rawText,
      estimatedEx: estEx,
      dpsDeltaPct: buildDelta && !buildDelta.error ? buildDelta.dpsDeltaPct : null,
      ehpDeltaPct: buildDelta && !buildDelta.error ? buildDelta.ehpDeltaPct : null,
      verdict: verdict.verdict,
      uniqueSnapshot,
    });
  }, [onResolvedMetrics, rawText, listingsAreSample, priceBand, uniqueRefEx, buildDelta, verdict.verdict, uniqueSnapshot]);

  const currentQuery = useMemo(() => (draft ? serializeTrade2QueryPayload(draft) : null), [draft]);
  const currentQueryKey = useMemo(
    () => (currentQuery ? JSON.stringify([store.selectedLeague, realm, currentQuery]) : null),
    [store.selectedLeague, realm, currentQuery],
  );
  const optionPremiumCurrent = Boolean(
    !listingsAreSample && priceBand && lastSearchedQueryKey && currentQueryKey === lastSearchedQueryKey,
  );
  const browserUrl = useMemo(
    () =>
      currentQuery
        ? buildTrade2BrowserUrl(store.selectedLeague, currentQuery, realm)
        : buildTrade2BrowserUrl(store.selectedLeague, {}, realm),
    [store.selectedLeague, currentQuery, realm],
  );

  // GGG ToS 3.30.0 Compliant: single-shot manual read ONLY inside explicit click handler
  const handleClipboardPasteClick = async () => {
    const text = await readClipboard();
    if (text && text.trim().length > 6) {
      onRawTextChange(text, { fromPaste: true });
    } else {
      setRawDrawerOpen(true);
      store.pushToast?.(
        'gold',
        '수동 붙여넣기 필요',
        '인게임에서 Ctrl+C한 아이템을 아래 입력창에 붙여넣어 주세요.',
      );
    }
  };

  const handleLoadSampleScenario = (scenarioId: string) => {
    const scenario = OVERLAY_SAMPLE_SCENARIOS.find((s) => s.id === scenarioId);
    if (scenario) {
      searchGeneration.current += 1;
      setSearching(false);
      setSlotOverride('auto');
      setOptionPremium(null);
      setOptionPremiumTargetLabel(null);
      setLastSearchedQueryKey(null);
      setBookmarked(false);
      lastRawRef.current = scenario.itemRawText;
      onRawTextChange(scenario.itemRawText);
      const parsed = parseItemForTradeQuery(scenario.itemRawText, { dictionary });
      setDraft(parsed);
      setLiveListings(scenario.sampleListings);
      setListingsAreSample(true);
      setTotalResultCount(scenario.sampleListings.length);
      setSelectedListingId(scenario.sampleListings[1]?.id ?? scenario.sampleListings[0]?.id ?? null);
      setPriceBand(
        summarizeTrade2PriceBand(scenario.sampleListings, {
          minReliablePriced: 5,
        }),
      );
      setSearchError(null);
      setDesktopNoticeUrl(null);
      return;
    }
    const craftSample = CRAFT_GUIDE_SAMPLES.find((s) => s.id === scenarioId);
    if (craftSample) {
      onRawTextChange(craftSample.rawText);
    }
  };

  const handleLiveSearch = async () => {
    if (!draft || !currentQuery) return;
    const generation = ++searchGeneration.current;
    setSearching(true);
    setSearchError(null);
    setDesktopNoticeUrl(null);
    try {
      const res = await searchAndFetchTrade2Listings(store.selectedLeague, currentQuery, {
        realm,
        maxResults: 15,
      });
      if (generation !== searchGeneration.current) return;
      setRateLimit(res.rateLimit);
      if (!res.ok) {
        setSearchError(res.error);
        if (res.desktopRequired) setDesktopNoticeUrl(res.browserUrl);
        return;
      }
      const converted = convertTrade2EntriesToPobListings(res.data.entries, {
        divineExRate: divineRate,
        marketRates: store.marketRates,
        league: store.selectedLeague,
      });
      setLiveListings(converted);
      setListingsAreSample(false);
      setTotalResultCount(res.data.total);
      setSelectedListingId(converted[0]?.id ?? null);
      setPriceBand(
        summarizeTrade2PriceBand(converted, {
          expectedLeague: store.selectedLeague,
          maxAgeMinutes: 7 * 24 * 60,
        }),
      );
      setLastSearchedQueryKey(currentQueryKey);
      setOptionPremium(null);
      setOptionPremiumTargetLabel(null);
    } catch (err) {
      if (generation !== searchGeneration.current) return;
      setSearchError(err instanceof Error ? err.message : '거래소 시세 조회 중 오류가 발생했습니다.');
    } finally {
      if (generation === searchGeneration.current) setSearching(false);
    }
  };

  const handleOptionPremiumSearch = async () => {
    if (!draft || liveListings.length === 0 || !optionPremiumCurrent) return;
    const target = draft.mods.find((mod) => mod.enabled && mod.matched);
    if (!target) {
      store.pushToast?.('gold', '비교할 옵션 없음', '검색에 포함된 옵션을 하나 이상 선택하세요.');
      return;
    }
    const generation = ++searchGeneration.current;
    setSearching(true);
    setSearchError(null);
    setOptionPremium(null);
    setOptionPremiumTargetLabel(target.text);
    try {
      const withoutTarget: TradeItemQueryDraft = {
        ...draft,
        mods: draft.mods.map((mod) => (mod.id === target.id ? { ...mod, enabled: false } : mod)),
      };
      const res = await searchAndFetchTrade2Listings(
        store.selectedLeague,
        serializeTrade2QueryPayload(withoutTarget),
        { realm, maxResults: 15 },
      );
      if (generation !== searchGeneration.current) return;
      setRateLimit(res.rateLimit);
      if (!res.ok) {
        setSearchError(res.error);
        if (res.desktopRequired) setDesktopNoticeUrl(res.browserUrl);
        return;
      }
      const withoutListings = convertTrade2EntriesToPobListings(res.data.entries, {
        divineExRate: divineRate,
        marketRates: store.marketRates,
        league: store.selectedLeague,
      });
      setOptionPremium(
        summarizeTrade2OptionPremium(liveListings, withoutListings, {
          expectedLeague: store.selectedLeague,
          maxAgeMinutes: 7 * 24 * 60,
        }),
      );
    } catch (err) {
      if (generation !== searchGeneration.current) return;
      setSearchError(err instanceof Error ? err.message : '옵션 프리미엄 비교 조회 중 오류가 발생했습니다.');
    } finally {
      if (generation === searchGeneration.current) setSearching(false);
    }
  };

  const toggleModFilter = (draftModId: string | null) => {
    if (!draftModId) return;
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        mods: prev.mods.map((m) =>
          m.id === draftModId && m.matched ? { ...m, enabled: !m.enabled } : m,
        ),
      };
    });
  };

  // Price Hero display formatting derived consistently from currently filtered visibleListings
  const priceHero = useMemo(() => {
    const activeListings = visibleListings;
    const filteredBand =
      activeListings.length > 0
        ? summarizeTrade2PriceBand(
            activeListings,
            listingsAreSample
              ? { minReliablePriced: 5 }
              : { expectedLeague: store.selectedLeague, maxAgeMinutes: 7 * 24 * 60 },
          )
        : null;
    const divValues = activeListings
      .map((l) => l.priceDiv ?? (l.priceEx !== null && divineRate > 0 ? l.priceEx / divineRate : null))
      .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0)
      .sort((a, b) => a - b);
    const exValues = activeListings
      .map((l) => l.priceEx)
      .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0)
      .sort((a, b) => a - b);

    if (filteredBand && filteredBand.pricedCount > 0 && exValues.length > 0) {
      const preferDiv =
        currencyMode === 'divine' ||
        (currencyMode === 'original' && activeListings.some((l) => l.priceCurrency.toLowerCase().includes('div')));
      if (preferDiv && divValues.length > 0) {
        const midDiv = divValues[Math.floor(divValues.length / 2)];
        const minDiv = divValues[0];
        const maxDiv = divValues[divValues.length - 1];
        return {
          currency: 'divine' as const,
          mainText: formatCompactNumberKo(Math.round(midDiv * 10) / 10),
          rangeMin: formatCompactNumberKo(Math.round(minDiv * 10) / 10),
          rangeMax: formatCompactNumberKo(Math.round(maxDiv * 10) / 10),
          count: filteredBand.count,
          confidence: filteredBand.confidence ?? 'caution',
          copyLine: `${myItemView?.name ?? '아이템'} 추정가 ≈ ${Math.round(midDiv * 10) / 10} Div (범위 ${Math.round(minDiv * 10) / 10}–${Math.round(maxDiv * 10) / 10} Div · 매물 ${filteredBand.count}개)`,
        };
      }
      const midEx = filteredBand.medianEx ?? exValues[Math.floor(exValues.length / 2)];
      const minEx = filteredBand.minEx ?? exValues[0];
      const maxEx = exValues[exValues.length - 1];
      return {
        currency: 'exalted' as const,
        mainText: formatCompactNumberKo(Math.round(midEx)),
        rangeMin: formatCompactNumberKo(Math.round(minEx)),
        rangeMax: formatCompactNumberKo(Math.round(maxEx)),
        count: filteredBand.count,
        confidence: filteredBand.confidence ?? 'caution',
        copyLine: `${myItemView?.name ?? '아이템'} 추정가 ≈ ${Math.round(midEx)} Ex (범위 ${Math.round(minEx)}–${Math.round(maxEx)} Ex · 매물 ${filteredBand.count}개)`,
      };
    }

    if (uniqueRefEx !== null && uniqueRefEx > 0) {
      const asDiv = currencyMode === 'divine' && uniqueRefEx >= divineRate * 0.7;
      const val = asDiv ? Math.round((uniqueRefEx / divineRate) * 10) / 10 : Math.round(uniqueRefEx);
      return {
        currency: asDiv ? ('divine' as const) : ('exalted' as const),
        mainText: formatCompactNumberKo(val),
        rangeMin: null,
        rangeMax: null,
        count: 0,
        confidence: 'caution' as const,
        copyLine: `${myItemView?.name ?? '고유 아이템'} 참고 시세 ≈ ${val} ${asDiv ? 'Div' : 'Ex'}`,
      };
    }

    return null;
  }, [visibleListings, listingsAreSample, store.selectedLeague, currencyMode, divineRate, uniqueRefEx, myItemView?.name]);

  const primaryStatHeader = useMemo(() => {
    for (const l of visibleListings) {
      const m = extractListingMetrics(l, store.marketRates);
      if (m.primaryStatLabel !== '—') return m.primaryStatLabel;
    }
    if (myItemView?.properties.totalDps) return 'DPS';
    if (myItemView?.properties.evasion) return 'EV';
    if (myItemView?.properties.energyShield) return 'ES';
    if (myItemView?.properties.armour) return 'AR';
    return '방어';
  }, [visibleListings, store.marketRates, myItemView]);

  const handleBookmarkClick = () => {
    if (!draft || !rawText.trim()) return;
    const reliableBand = !listingsAreSample && priceBand?.confidence !== 'withheld' ? priceBand : null;
    const estEx = reliableBand?.p25Ex ?? reliableBand?.medianEx ?? uniqueRefEx ?? null;
    if (onAddToDumpQueue) {
      onAddToDumpQueue({
        name: draft.itemName || draft.baseType,
        baseType: draft.baseType,
        slotId: effectiveSlotId,
        rawText,
        estimatedEx: estEx,
        dpsDeltaPct: buildDelta && !buildDelta.error ? buildDelta.dpsDeltaPct : null,
        ehpDeltaPct: buildDelta && !buildDelta.error ? buildDelta.ehpDeltaPct : null,
        verdict: verdict.verdict,
      });
      setBookmarked(true);
      return;
    }
    if (typeof store.addListingCandidate === 'function') {
      try {
        store.addListingCandidate({
          slotId: effectiveSlotId,
          rawText: toPob2EnglishItemText(rawText, dictionary),
          priceEx: Math.max(1, estEx ?? 1),
        });
        setBookmarked(true);
        store.pushToast?.('jade', '상점 장바구니 담기 완료', `${GEAR_SLOT_LABELS_KO[effectiveSlotId]} 후보에 추가했습니다.`);
      } catch (err) {
        store.pushToast?.('crimson', '장바구니 담기 실패', err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (onBookmarkItem) {
      onBookmarkItem({ name: draft.itemName || draft.baseType, rawText });
      setBookmarked(true);
      return;
    }
    setBookmarked(true);
    store.pushToast?.('jade', '아이템 저장됨', `${draft.itemName || draft.baseType} · 오버레이 세션에 고정했습니다.`);
  };

  const handleAddToShopCart = () => {
    if (!draft || !rawText.trim() || typeof store.addListingCandidate !== 'function') return;
    const reliableMin =
      !listingsAreSample && priceBand && priceBand.confidence !== 'withheld' && priceBand.minEx
        ? priceBand.minEx
        : null;
    const resolvedPrice = verdict.recommendedSaleEx ?? reliableMin ?? uniqueRefEx ?? null;
    const hasPrice = resolvedPrice !== null && resolvedPrice > 0;
    const priceEx = Math.max(1, resolvedPrice ?? 1);
    try {
      store.addListingCandidate({
        slotId: effectiveSlotId,
        rawText: toPob2EnglishItemText(rawText, dictionary),
        priceEx,
      });
      store.pushToast?.(
        hasPrice ? 'jade' : 'gold',
        '상점 장바구니 담기 완료',
        hasPrice
          ? `${GEAR_SLOT_LABELS_KO[effectiveSlotId]} · 기준가 ${priceEx.toLocaleString()} 엑잘`
          : '시세 미확인 · 임시 1 엑잘로 장바구니에 담았습니다.',
      );
    } catch (err) {
      store.pushToast?.('crimson', '장바구니 담기 실패', err instanceof Error ? err.message : String(err));
    }
  };

  const realmHostLabel = realm === 'kakao' ? 'poe.kakaogames.com' : 'pathofexile.com';

  return (
    <div
      className={`iao-root is-${mode} is-layout-${layoutMode}`}
      onPaste={(e) => {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
        const pasted = e.clipboardData?.getData('text/plain')?.trim() ?? '';
        if (pasted.length > 10) {
          e.preventDefault();
          onRawTextChange(pasted, { fromPaste: true });
        }
      }}
    >
      {/* Top Action & Sample Bar */}
      <div className="iao-toolbar">
        <div className="iao-toolbar-left">
          {mode === 'embedded' && (
            <>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13 }}>
                <Scale size={14} style={{ color: '#8ea2f5' }} />
                아이템 평가 · 가격 비교
              </span>
              <span className="iao-season-pill">
                시즌 <strong>{store.selectedLeague}</strong>
              </span>
            </>
          )}
          <button
            type="button"
            className="iao-mini-btn is-primary"
            onClick={() => void handleClipboardPasteClick()}
          >
            <ClipboardPaste size={12} />
            {mode === 'embedded' ? '클립보드 감정' : '붙여넣기'}
          </button>
          <select
            className="iao-mini-select"
            aria-label="제작 가이드 체험 샘플"
            value=""
            onChange={(e) => {
              if (e.target.value) handleLoadSampleScenario(e.target.value);
            }}
          >
            <option value="" disabled>
              샘플 아이템 불러오기...
            </option>
            {OVERLAY_SAMPLE_SCENARIOS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.labelKo}
              </option>
            ))}
            {CRAFT_GUIDE_SAMPLES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.labelKo}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`iao-mini-btn ${rawDrawerOpen ? 'active' : ''}`}
            aria-expanded={rawDrawerOpen}
            onClick={() => setRawDrawerOpen((o) => !o)}
          >
            <FileText size={12} />
            원문
          </button>
        </div>

        <div className="iao-toolbar-right">
          <select
            className="iao-mini-select"
            aria-label="감정 거래소 서버"
            style={{ maxWidth: 118 }}
            value={realm}
            onChange={(e) => setRealm(e.target.value as Trade2Realm)}
          >
            <option value="kakao">카카오 거래소</option>
            <option value="global">글로벌 거래소</option>
          </select>
          {mode === 'embedded' && onAutoQueueChange && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: 'var(--iao-text-sec)' }}>
              <input
                type="checkbox"
                checked={autoQueueOnAppraise}
                onChange={(e) => onAutoQueueChange(e.target.checked)}
              />
              덤프 큐 자동 추가
            </label>
          )}
          {mode === 'embedded' && onOpenOverlay && (
            <button
              type="button"
              className={`iao-mini-btn ${overlayVisible ? 'active' : ''}`}
              onClick={() => onOpenOverlay(rawText)}
            >
              <PictureInPicture2 size={12} />
              {overlayVisible ? '오버레이 숨기기' : '오버레이로 띄우기'}
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Raw Text Editor */}
      {rawDrawerOpen && (
        <div className="iao-raw-drawer">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 11, color: 'var(--iao-text-muted)' }}>
              인게임에서 아이템에 마우스를 올리고 <code>Ctrl+C</code> → 여기에 <code>Ctrl+V</code> (한국어·영문 지원)
            </span>
            {rawText.trim() && (
              <button type="button" className="iao-mini-btn" onClick={() => onRawTextChange('')}>
                비우기
              </button>
            )}
          </div>
          <textarea
            className="mono"
            rows={4}
            aria-label="감정할 아이템 원문 입력"
            placeholder="아이템 원문을 붙여넣으세요..."
            value={rawText}
            onChange={(e) => onRawTextChange(e.target.value)}
          />
        </div>
      )}

      {/* Empty State vs Main Split Workspace */}
      {!myItemView || !aligned ? (
        <div style={{ padding: mode === 'overlay' ? 10 : 0 }}>
          <div className="iao-empty-stage">
            <strong style={{ fontSize: 14 }}>아이템을 복사(Ctrl+C)해 붙여넣거나 샘플을 선택하세요</strong>
            <span style={{ fontSize: 12, color: 'var(--iao-text-sec)', maxWidth: 460 }}>
              오버레이 어디서나 <code>Ctrl+V</code> 또는 <strong>붙여넣기</strong> 버튼을 누르면 내 아이템과 검색된 매물의 옵션 티어(P1/S1), 실시간 시세, 제작 가이드를 한눈에 비교합니다.
            </span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                type="button"
                className="iao-mini-btn is-primary"
                onClick={() => handleLoadSampleScenario(OVERLAY_SAMPLE_SCENARIOS[0].id)}
              >
                <Eye size={13} />
                회피 갑옷 1:1 비교 체험
              </button>
              <button
                type="button"
                className="iao-mini-btn"
                onClick={() => handleLoadSampleScenario(CRAFT_GUIDE_SAMPLES[0].id)}
              >
                <Hammer size={13} />
                물리 활 제작 가이드 체험
              </button>
              <button type="button" className="iao-mini-btn" onClick={() => void handleClipboardPasteClick()}>
                <ClipboardPaste size={13} />
                클립보드에서 읽어오기
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="iao-workspace">
          {/* LEFT: Side-by-Side Item Tooltip Comparison */}
          <section className="iao-compare-card" aria-label="내 아이템과 검색된 매물 비교">
            <div className={`iao-compare-head ${showDualColumns ? '' : 'is-single'}`}>
              <div className="iao-col-head">내 아이템</div>
              {showDualColumns && selectedListing && selectedListingMetrics && (() => {
                const headerPrice = resolveListingPrimaryDisplay(
                  selectedListing,
                  selectedListingMetrics,
                  currencyMode,
                );
                return (
                  <div className="iao-col-head is-listing">
                    <Eye size={13} aria-hidden="true" />
                    <span>검색된 매물</span>
                    <span className="iao-col-head-price">
                      <strong>{headerPrice.amountText}</strong>
                      {headerPrice.orb ? (
                        <CurrencyOrbIcon kind={headerPrice.orb} size={13} />
                      ) : (
                        <span style={{ fontSize: 11 }}>{localizeCraftCurrencyKo(headerPrice.currencySlug)}</span>
                      )}
                      {selectedListingMetrics.convertedEx !== null && (
                        <span className="iao-col-head-sub">
                          ≈ {formatCompactNumberKo(selectedListingMetrics.convertedEx)}
                          <CurrencyOrbIcon kind="exalted" size={11} />
                          {selectedListingMetrics.convertedChaos !== null && (
                            <>
                              {' · '}
                              {formatCompactNumberKo(selectedListingMetrics.convertedChaos)}
                              <CurrencyOrbIcon kind="chaos" size={11} />
                            </>
                          )}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })()}
            </div>

            {/* Item Name & Base Header */}
            <div className={`iao-item-titles ${showDualColumns ? '' : 'is-single'}`}>
              <div className="iao-item-title-cell">
                <div className={`iao-item-name rarity-${myItemView.rarity}`}>{myItemView.name}</div>
                {myItemView.baseType && myItemView.baseType !== myItemView.name && (
                  <div className="iao-item-base">{myItemView.baseType}</div>
                )}
              </div>
              {showDualColumns && listingItemView && (
                <div className="iao-item-title-cell">
                  <div className={`iao-item-name rarity-${listingItemView.rarity}`}>{listingItemView.name}</div>
                  {listingItemView.baseType && listingItemView.baseType !== listingItemView.name && (
                    <div className="iao-item-base">{listingItemView.baseType}</div>
                  )}
                </div>
              )}
            </div>

            {/* Core Aligned Properties */}
            {aligned.properties.length > 0 && (
              <div className="iao-props-section">
                {aligned.properties.map((prop) => (
                  <div key={prop.key} className={`iao-prop-row ${showDualColumns ? '' : 'is-single'}`}>
                    <div className="iao-prop-cell">
                      <span className="iao-prop-label">{prop.labelKo}:</span>
                      <span className="iao-prop-val">{prop.leftText ?? '—'}</span>
                    </div>
                    {showDualColumns && (
                      <div className="iao-prop-cell">
                        <span className="iao-prop-label">{prop.labelKo}:</span>
                        <span
                          className={`iao-prop-val ${
                            prop.delta !== null && prop.delta > 0 && prop.key !== 'reqLevel' ? 'is-better' : ''
                          }`}
                        >
                          {prop.rightText ?? '—'}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Implicits */}
            {aligned.implicits.length > 0 && (
              <div className="iao-implicits-section">
                {aligned.implicits.map((imp) => (
                  <div
                    key={imp.key}
                    className={`iao-implicit-row ${showDualColumns ? '' : 'is-single'} ${imp.highlighted ? 'is-highlighted' : ''}`}
                  >
                    <div className={`iao-implicit-cell ${imp.leftText ? 'has-text' : ''}`}>
                      {imp.leftText ?? '—'}
                    </div>
                    {showDualColumns && (
                      <div className={`iao-implicit-cell ${imp.rightText ? 'has-text' : ''}`}>
                        {imp.rightText ?? '—'}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Aligned Prefix / Suffix / Rune Mod Rows */}
            <div className="iao-mods-section" role="list" aria-label="아이템 옵션 및 티어 비교">
              {aligned.mods.map((row) => {
                const leftMod = row.left;
                const rightMod = row.right;
                const leftClickable = Boolean(leftMod && row.draftModId);
                return (
                  <div
                    key={row.key}
                    role="listitem"
                    className={`iao-mod-row ${showDualColumns ? '' : 'is-single'}`}
                  >
                    {leftMod ? (
                      <div
                        className={`iao-mod-cell ${row.highlighted ? 'is-highlighted' : ''} ${leftClickable ? 'is-clickable' : ''}`}
                        role={leftClickable ? 'button' : undefined}
                        tabIndex={leftClickable ? 0 : undefined}
                        aria-pressed={leftClickable ? row.filterEnabled : undefined}
                        title={
                          leftClickable
                            ? row.filterEnabled
                              ? '클릭해 시세 검색 필터에서 제외'
                              : '클릭해 시세 검색 필터에 포함'
                            : undefined
                        }
                        onClick={() => leftClickable && toggleModFilter(row.draftModId)}
                        onKeyDown={(e) => {
                          if (leftClickable && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            toggleModFilter(row.draftModId);
                          }
                        }}
                      >
                        <span
                          className={`iao-tier-pill ${
                            leftMod.side === 'Prefix'
                              ? 'is-prefix'
                              : leftMod.side === 'Suffix'
                                ? 'is-suffix'
                                : 'is-placeholder'
                          }`}
                        >
                          {leftMod.tierBadge ?? ''}
                        </span>
                        <span
                          className={`iao-mod-text ${
                            leftMod.isDesecrated
                              ? 'is-desecrated'
                              : leftMod.isFractured
                                ? 'is-fractured'
                                : leftMod.isCrafted
                                  ? 'is-crafted'
                                  : leftMod.isRune
                                    ? 'is-rune'
                                    : ''
                          }`}
                        >
                          {leftMod.text}
                          {leftMod.isFractured && <span className="iao-mod-tag-inline is-fractured">분열된</span>}
                          {leftMod.isDesecrated && <span className="iao-mod-tag-inline is-desecrated">훼손된</span>}
                          {leftMod.isCrafted && <span className="iao-mod-tag-inline is-crafted">제작된</span>}
                        </span>
                        {row.filterEnabled && row.filterMinValue !== null ? (
                          <span className="iao-mod-min-badge">≥{row.filterMinValue}</span>
                        ) : (
                          <span />
                        )}
                      </div>
                    ) : (
                      <div className="iao-mod-cell is-empty">—</div>
                    )}

                    {showDualColumns &&
                      (rightMod ? (
                        <div className={`iao-mod-cell ${row.highlighted ? 'is-highlighted' : ''}`}>
                          <span
                            className={`iao-tier-pill ${
                              rightMod.side === 'Prefix'
                                ? 'is-prefix'
                                : rightMod.side === 'Suffix'
                                  ? 'is-suffix'
                                  : 'is-placeholder'
                            }`}
                          >
                            {rightMod.tierBadge ?? ''}
                          </span>
                          <span
                            className={`iao-mod-text ${
                              rightMod.isDesecrated
                                ? 'is-desecrated'
                                : rightMod.isFractured
                                  ? 'is-fractured'
                                  : rightMod.isCrafted
                                    ? 'is-crafted'
                                    : rightMod.isRune
                                      ? 'is-rune'
                                      : ''
                            }`}
                          >
                            {rightMod.text}
                            {rightMod.isFractured && <span className="iao-mod-tag-inline is-fractured">분열된</span>}
                            {rightMod.isDesecrated && <span className="iao-mod-tag-inline is-desecrated">훼손된</span>}
                            {rightMod.isCrafted && <span className="iao-mod-tag-inline is-crafted">제작된</span>}
                          </span>
                          <span />
                        </div>
                      ) : (
                        <div className="iao-mod-cell is-empty">—</div>
                      ))}
                  </div>
                );
              })}
            </div>

            {/* Bottom Roll-Margin Strip */}
            {draft && (
              <div className="iao-compare-footer">
                <span>옵션 클릭 시 검색 필터 토글 · 허용 오차</span>
                <div className="iao-margin-pills" role="group" aria-label="옵션 수치 허용 오차">
                  {ROLL_PRESETS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`iao-margin-pill ${draft.rollMarginPct === pct ? 'active' : ''}`}
                      onClick={() => setDraft((prev) => (prev ? updateDraftRollMargin(prev, pct) : prev))}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* RIGHT: Segmented Tabs (시세 | 제작 가이드 | 내 빌드) */}
          <section className="iao-right-card" aria-label="시세 · 제작 가이드 · 내 빌드 패널">
            <div className="iao-tabs" role="tablist" aria-label="오버레이 기능 탭">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'market'}
                className={`iao-tab ${activeTab === 'market' ? 'active' : ''}`}
                onClick={() => setActiveTab('market')}
              >
                <TrendingUp size={13} />
                시세
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'craft'}
                className={`iao-tab ${activeTab === 'craft' ? 'active' : ''}`}
                onClick={() => setActiveTab('craft')}
              >
                <Hammer size={13} />
                제작 가이드
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'build'}
                className={`iao-tab ${activeTab === 'build' ? 'active' : ''}`}
                onClick={() => setActiveTab('build')}
              >
                <Swords size={13} />
                내 빌드
              </button>
            </div>

            {/* TAB 1: MARKET PRICE COMPARISON */}
            {activeTab === 'market' && (
              <div className="iao-tab-body" role="tabpanel" aria-label="실시간 시세 비교">
                {/* Affix Tier Evaluation Card (Bell Curve + Key Mod Chips) */}
                {affixEval && (
                  <div className="iao-eval-card">
                    <div className="iao-eval-top">
                      <span className="iao-eval-badge">
                        <Sparkles size={11} />
                        티어 분석
                      </span>
                      <div className="iao-eval-center">
                        <AffixBellCurve position={affixEval.curvePosition} />
                        <div className="iao-eval-headline">
                          <div className="iao-eval-stars-row">
                            <span className="iao-stars" aria-label={`별 ${affixEval.stars}개`}>
                              {'★'.repeat(affixEval.stars)}
                              {'☆'.repeat(3 - affixEval.stars)}
                            </span>
                            <span className="iao-eval-pct">{affixEval.percentileTextKo}</span>
                          </div>
                          <span className={`iao-grade-pill tone-${affixEval.gradeTone}`}>
                            {affixEval.gradeLabelKo}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="iao-eval-detail-btn"
                        aria-expanded={evalDetailOpen}
                        onClick={() => setEvalDetailOpen((o) => !o)}
                      >
                        상세 {evalDetailOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      </button>
                    </div>

                    {affixEval.keyMods.length > 0 && (
                      <div className="iao-keymod-chips">
                        {affixEval.keyMods.map((km) => (
                          <span key={km.id} className="iao-keymod-chip">
                            <span className="iao-keymod-chip-badge">핵심</span>
                            <span>{km.labelKo}</span>
                            <span className="iao-keymod-chip-val">{km.tierBadge ?? `${km.weightPct}%`}</span>
                          </span>
                        ))}
                        {affixEval.extraKeyModCount > 0 && (
                          <span style={{ fontSize: 11, color: 'var(--iao-text-muted)' }}>
                            +{affixEval.extraKeyModCount}
                          </span>
                        )}
                      </div>
                    )}

                    {evalDetailOpen && (
                      <ul className="iao-eval-breakdown">
                        {affixEval.breakdownLinesKo.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Estimated Price Hero */}
                <div className="iao-price-hero">
                  <div className="iao-price-hero-top">
                    <span>
                      {listingsAreSample ? '추정 가격 (예시 매물 기준)' : '추정 가격'}
                    </span>
                    {priceHero && (
                      <button
                        type="button"
                        className="iao-tiny-icon-btn"
                        aria-label="추정 가격 복사"
                        title={copiedPrice ? '복사됨' : '추정 가격 요약 복사'}
                        onClick={async () => {
                          const ok = await writeClipboard(priceHero.copyLine);
                          if (ok) {
                            setCopiedPrice(true);
                            window.setTimeout(() => setCopiedPrice(false), 1800);
                          }
                        }}
                      >
                        <Copy size={12} />
                      </button>
                    )}
                  </div>

                  {priceHero ? (
                    <>
                      <div className="iao-price-hero-value">
                        <span>≈ {priceHero.mainText}</span>
                        <CurrencyOrbIcon kind={priceHero.currency} size={22} />
                      </div>
                      <div className="iao-price-hero-meta">
                        {priceHero.rangeMin && priceHero.rangeMax && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            범위 {priceHero.rangeMin}
                            <CurrencyOrbIcon kind={priceHero.currency} size={12} />– {priceHero.rangeMax}
                            <CurrencyOrbIcon kind={priceHero.currency} size={12} />
                          </span>
                        )}
                        {priceHero.count > 0 && <span>매물 {priceHero.count}개</span>}
                        <span>
                          신뢰도{' '}
                          <span className={`iao-conf-text is-${priceHero.confidence}`}>
                            {priceHero.confidence === 'usable'
                              ? '적정'
                              : priceHero.confidence === 'caution'
                                ? '주의'
                                : '낮음'}
                          </span>
                        </span>
                      </div>
                    </>
                  ) : (
                    <div style={{ fontSize: 12, color: 'var(--iao-text-muted)', padding: '4px 0' }}>
                      아래 <strong>검색</strong> 버튼을 눌러 공식 거래소 실매물 가격대와 1:1 매물 비교를 확인하세요.
                    </div>
                  )}
                </div>

                {/* 4-Filter Control Bar */}
                {draft && (
                  <div className="iao-filter-strip" aria-label="시세 검색 필터">
                    <select
                      className="iao-filter-select"
                      aria-label="가격 환산 화폐"
                      value={currencyMode}
                      onChange={(e) => setCurrencyMode(e.target.value as PriceCurrencyMode)}
                    >
                      <option value="divine">디바인</option>
                      <option value="exalted">엑잘 환산</option>
                      <option value="original">원래 화폐</option>
                    </select>
                    <select
                      className="iao-filter-select"
                      aria-label="거래 방식 필터"
                      value={draft.securableOnly ? 'securable' : 'online'}
                      onChange={(e) =>
                        setDraft((prev) =>
                          prev ? { ...prev, securableOnly: e.target.value === 'securable' } : prev,
                        )
                      }
                    >
                      <option value="securable">즉시 구매</option>
                      <option value="online">전체 온라인</option>
                    </select>
                    <select
                      className="iao-filter-select"
                      aria-label="등록 기간 필터"
                      value={ageFilter}
                      onChange={(e) => setAgeFilter(e.target.value as ListingAgeFilter)}
                    >
                      <option value="all">전체 기간</option>
                      <option value="24h">24시간</option>
                      <option value="3d">3일 이내</option>
                      <option value="7d">7일 이내</option>
                    </select>
                    <select
                      className="iao-filter-select"
                      aria-label="분열·훼손·타락 필터"
                      value={specialFilter}
                      onChange={(e) => {
                        const next = e.target.value as ListingSpecialFilter;
                        setSpecialFilter(next);
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                corrupted: next === 'uncorrupted' ? 'no' : next === 'corrupted' ? 'yes' : 'any',
                              }
                            : prev,
                        );
                      }}
                    >
                      <option value="all">특수 전체</option>
                      <option value="uncorrupted">미타락만</option>
                      <option value="corrupted">타락만</option>
                      <option value="special">분열·훼손</option>
                    </select>
                  </div>
                )}

                {/* Full-Width Indigo Search CTA + External & Star Buttons */}
                <div className="iao-search-row">
                  <button
                    type="button"
                    className="iao-search-cta"
                    disabled={!draft || searching || rateLimit.inCooldown}
                    aria-label="실시간 시세 검색"
                    onClick={() => void handleLiveSearch()}
                  >
                    {searching ? (
                      <>
                        <RefreshCw size={14} /> 조회 중…
                      </>
                    ) : rateLimit.inCooldown ? (
                      <>
                        <Clock size={14} /> 대기 ({rateLimit.cooldownRemainingSec}초)
                      </>
                    ) : (
                      <>
                        <Search size={14} /> 실시간 시세 검색
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="iao-icon-square"
                    aria-label="공홈 거래소에서 열기"
                    title="공식 거래소 웹에서 이 검색 조건 열기"
                    onClick={() => void openAllowedExternalUrl(browserUrl)}
                  >
                    <ExternalLink size={14} />
                  </button>
                  <button
                    type="button"
                    className={`iao-icon-square ${bookmarked ? 'active' : ''}`}
                    aria-label={onAddToDumpQueue ? '감정 목록 담기' : '장바구니 담기'}
                    title={onAddToDumpQueue ? '연속 감정 목록에 담기' : '상점 장바구니에 담기'}
                    onClick={handleBookmarkClick}
                  >
                    <Star size={14} fill={bookmarked ? 'currentColor' : 'none'} />
                  </button>
                </div>

                {/* Error or Web Desktop-Required Notice */}
                {desktopNoticeUrl && (
                  <div className="iao-notice-box" role="status">
                    <span>{searchError}</span>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="iao-mini-btn is-primary"
                        onClick={() => void openAllowedExternalUrl(desktopNoticeUrl)}
                      >
                        <ExternalLink size={12} /> 공홈 거래소에서 열기
                      </button>
                      <button
                        type="button"
                        className="iao-mini-btn"
                        onClick={() => handleLoadSampleScenario(OVERLAY_SAMPLE_SCENARIOS[0].id)}
                      >
                        <Eye size={12} /> 예시 매물 1:1 비교 보기
                      </button>
                    </div>
                  </div>
                )}
                {searchError && !desktopNoticeUrl && (
                  <div className="iao-notice-box is-error" role="alert">
                    {searchError}
                  </div>
                )}

                {/* Option Premium Comparison (optional when real results loaded) */}
                {priceBand && !listingsAreSample && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="iao-mini-btn"
                      disabled={searching || rateLimit.inCooldown || !optionPremiumCurrent}
                      onClick={() => void handleOptionPremiumSearch()}
                    >
                      <Layers size={12} />
                      선택 옵션 있음/없음 중앙값 비교
                    </button>
                    {optionPremium && (
                      <span style={{ fontSize: 11, color: optionPremium.status === 'withheld' ? 'var(--iao-corrupted)' : 'var(--iao-jade)' }}>
                        {optionPremiumTargetLabel ? `[${optionPremiumTargetLabel}] ` : ''}
                        {optionPremium.reasonKo}
                      </span>
                    )}
                  </div>
                )}

                {/* Results Header + Table / Expanded View */}
                {visibleListings.length > 0 && (
                  <>
                    <div className="iao-results-bar">
                      <span className="iao-results-title">
                        <strong>
                          {visibleListings.length}/{totalResultCount ?? visibleListings.length}
                        </strong>
                        <span>{listingsAreSample ? '비교 체험 매물' : `${realmHostLabel} 결과`}</span>
                        {listingsAreSample && <span className="iao-sample-badge">예시 매물</span>}
                      </span>
                      <div className="iao-results-controls">
                        <div className="iao-seg-toggle" role="group" aria-label="매물 표시 형식">
                          <button
                            type="button"
                            className={`iao-seg-btn ${resultsViewMode === 'table' ? 'active' : ''}`}
                            onClick={() => setResultsViewMode('table')}
                          >
                            표로 보기
                          </button>
                          <button
                            type="button"
                            className={`iao-seg-btn ${resultsViewMode === 'expanded' ? 'active' : ''}`}
                            onClick={() => setResultsViewMode('expanded')}
                          >
                            옵션 펼치기
                          </button>
                        </div>
                        <button
                          type="button"
                          className="iao-tiny-icon-btn"
                          aria-label="시세 다시 조회"
                          title="시세 다시 조회"
                          disabled={searching || rateLimit.inCooldown}
                          onClick={() => void handleLiveSearch()}
                        >
                          <RefreshCw size={12} />
                        </button>
                        <button
                          type="button"
                          className="iao-tiny-icon-btn"
                          aria-label="거래소 사이트에서 결과 열기"
                          title="거래소 사이트에서 열기"
                          onClick={() => void openAllowedExternalUrl(browserUrl)}
                        >
                          <ExternalLink size={12} />
                        </button>
                      </div>
                    </div>

                    {resultsViewMode === 'table' ? (
                      <div className="iao-listings-wrap">
                        <table className="iao-table" aria-label="검색된 매물 목록">
                          <thead>
                            <tr>
                              <th style={{ width: 28 }} aria-label="비교 선택" />
                              <th>
                                <button
                                  type="button"
                                  style={{
                                    border: 'none',
                                    background: 'transparent',
                                    color: 'inherit',
                                    font: 'inherit',
                                    padding: 0,
                                    cursor: 'pointer',
                                  }}
                                  onClick={() => setSortAsc((v) => !v)}
                                >
                                  가격 {sortAsc ? '↑' : '↓'}
                                </button>
                              </th>
                              <th className="right">iLvl</th>
                              <th className="right">Q%</th>
                              <th className="right">{primaryStatHeader}</th>
                              <th className="right">등록</th>
                            </tr>
                          </thead>
                          <tbody>
                            {visibleListings.map((listing) => {
                              const metrics = extractListingMetrics(listing, store.marketRates);
                              const isSelected = selectedListing?.id === listing.id;
                              const priceDisplay = resolveListingPrimaryDisplay(listing, metrics, currencyMode);

                              return (
                                <tr
                                  key={listing.id}
                                  className={isSelected ? 'is-selected' : ''}
                                  onClick={() => setSelectedListingId(listing.id)}
                                >
                                  <td>
                                    <button
                                      type="button"
                                      className={`iao-eye-btn ${isSelected ? 'active' : ''}`}
                                      aria-label={`${listing.name} 매물 비교 보기`}
                                      aria-pressed={isSelected}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedListingId(listing.id);
                                      }}
                                    >
                                      <Eye size={13} />
                                    </button>
                                  </td>
                                  <td>
                                    <div className="iao-price-cell">
                                      <span className="iao-price-main">
                                        <span>{priceDisplay.amountText}</span>
                                        {priceDisplay.orb ? (
                                          <CurrencyOrbIcon kind={priceDisplay.orb} size={13} />
                                        ) : (
                                          <span style={{ fontSize: 10.5, fontWeight: 500 }}>
                                            {localizeCraftCurrencyKo(priceDisplay.currencySlug)}
                                          </span>
                                        )}
                                      </span>
                                      {metrics.convertedEx !== null && (
                                        <span className="iao-price-conv">
                                          ≈ {formatCompactNumberKo(metrics.convertedEx)}
                                          <CurrencyOrbIcon kind="exalted" size={10} />
                                          {metrics.convertedChaos !== null && (
                                            <>
                                              · {formatCompactNumberKo(metrics.convertedChaos)}
                                              <CurrencyOrbIcon kind="chaos" size={10} />
                                            </>
                                          )}
                                        </span>
                                      )}
                                      {metrics.tags.length > 0 && (
                                        <span className="iao-status-pills">
                                          {metrics.tags.map((t) => (
                                            <span key={t.key} className={`iao-status-pill is-${t.key}`}>
                                              {t.labelKo}
                                            </span>
                                          ))}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="right">{metrics.ilvl || '—'}</td>
                                  <td className="right">{metrics.quality !== null ? `${metrics.quality}%` : '—'}</td>
                                  <td className="right">
                                    {metrics.primaryStatValue !== null
                                      ? metrics.primaryStatValue.toLocaleString('ko-KR')
                                      : '—'}
                                  </td>
                                  <td className="right" style={{ color: 'var(--iao-text-muted)', whiteSpace: 'nowrap' }}>
                                    {metrics.ageLabelKo}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="iao-expanded-list">
                        {visibleListings.map((listing) => {
                          const metrics = extractListingMetrics(listing, store.marketRates);
                          const isSelected = selectedListing?.id === listing.id;
                          const parsedListing = parseComparisonItem(listing.pobRawText, { db, dictionary });
                          return (
                            <article
                              key={listing.id}
                              className={`iao-expanded-item ${isSelected ? 'is-selected' : ''}`}
                              onClick={() => setSelectedListingId(listing.id)}
                            >
                              <div className="iao-expanded-head">
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <Eye size={13} style={{ color: isSelected ? '#9bb0ff' : 'var(--iao-text-muted)' }} />
                                  <strong style={{ color: 'var(--iao-rare)' }}>{listing.name}</strong>
                                  <span style={{ fontSize: 11, color: 'var(--iao-text-muted)' }}>iLv {metrics.ilvl}</span>
                                </span>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <strong className="num">
                                    {listing.priceAmount} {localizeCraftCurrencyKo(listing.priceCurrency)}
                                  </strong>
                                  {listing.whisper && (
                                    <button
                                      type="button"
                                      className="iao-mini-btn"
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        const ok = await writeClipboard(listing.whisper ?? '');
                                        if (ok) setCopiedWhisperId(listing.id);
                                      }}
                                    >
                                      <Copy size={11} />
                                      {copiedWhisperId === listing.id ? '복사됨' : '귓속말'}
                                    </button>
                                  )}
                                </span>
                              </div>
                              {parsedListing && parsedListing.mods.length > 0 && (
                                <div className="iao-expanded-mods">
                                  {parsedListing.mods.slice(0, 7).map((m) => (
                                    <span key={m.id}>
                                      {m.tierBadge ? `[${m.tierBadge}] ` : ''}
                                      {m.text}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}

                {visibleListings.length === 0 && !searching && !searchError && (
                  <div className="iao-notice-box">
                    <span>
                      조회된 매물이 아직 없습니다. 좌측 아이템 옵션을 클릭해 검색 조건을 조정한 뒤{' '}
                      <strong>실시간 시세 검색</strong>을 누르세요.
                    </span>
                    {!store.isDesktop && (
                      <div>
                        <button
                          type="button"
                          className="iao-mini-btn"
                          onClick={() => handleLoadSampleScenario(OVERLAY_SAMPLE_SCENARIOS[0].id)}
                        >
                          <Eye size={12} /> 예시 매물 1:1 비교 미리보기
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: INTEGRATED CRAFTING GUIDE */}
            {activeTab === 'craft' && (
              <div className="iao-tab-body iao-craft-embed" role="tabpanel" aria-label="제작 가이드">
                {db && craftSelection && onCraftSelectionChange ? (
                  <CraftGuidePanel
                    store={store}
                    db={db}
                    selection={craftSelection}
                    onChange={onCraftSelectionChange}
                    onOpenSimulator={onOpenSimulator}
                    initialRawText={rawText}
                    onRawTextChange={(nextRaw) => onRawTextChange(nextRaw)}
                    compact
                  />
                ) : (
                  <div className="iao-notice-box" role="status">
                    제작 가이드 DB를 준비하는 중입니다…
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: MY BUILD SWAP IMPACT & VERDICT */}
            {activeTab === 'build' && (
              <div className="iao-tab-body" role="tabpanel" aria-label="내 빌드 장착 비교">
                <div className="iao-eval-card">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <div>
                      <strong style={{ fontSize: 13 }}>{store.pob2State.buildName}</strong>
                      <div style={{ fontSize: 11, color: 'var(--iao-text-muted)' }}>
                        장착 부위별 PoB2 실측 변화 & 3분류 판정
                      </div>
                    </div>
                    <select
                      className="iao-mini-select"
                      aria-label="감정 비교 부위"
                      value={slotOverride}
                      onChange={(e) => setSlotOverride(e.target.value as 'auto' | GearSlotId)}
                    >
                      <option value="auto">자동 ({GEAR_SLOT_LABELS_KO[effectiveSlotId]})</option>
                      {(Object.keys(GEAR_SLOT_LABELS_KO) as GearSlotId[]).map((sid) => (
                        <option key={sid} value={sid}>
                          {GEAR_SLOT_LABELS_KO[sid]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className={`tag ${verdict.tagClass}`}>{verdict.badgeLabelKo}</span>
                    {verdict.recommendedSaleEx !== null && (
                      <span className="num" style={{ color: 'var(--iao-rare)', fontWeight: 700 }}>
                        추천 {verdict.recommendedSaleEx.toLocaleString()} 엑잘
                      </span>
                    )}
                  </div>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--iao-text-sec)' }}>{verdict.summaryKo}</p>
                </div>

                {buildEvaluating ? (
                  <div className="iao-notice-box" role="status">
                    PoB2 엔진으로 장착 전후 DPS·EHP 변화를 계산하는 중입니다…
                  </div>
                ) : buildDelta && !buildDelta.error ? (
                  <>
                    <div className="iao-build-metrics">
                      <div className="iao-build-metric">
                        <small>DPS 변화</small>
                        <strong className={buildDelta.dpsDeltaPct >= 0 ? 'is-pos' : 'is-neg'}>
                          {fmtSigned(buildDelta.dpsDeltaPct)}%
                        </strong>
                      </div>
                      <div className="iao-build-metric">
                        <small>EHP (생존력) 변화</small>
                        <strong className={buildDelta.ehpDeltaPct >= 0 ? 'is-pos' : 'is-neg'}>
                          {fmtSigned(buildDelta.ehpDeltaPct)}%
                        </strong>
                      </div>
                    </div>
                    <div className="iao-notice-box">
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <span>원소저항 / 카오스 / 정신력</span>
                        <strong className="num">
                          {fmtSigned(buildDelta.eleResDeltaPct)}% / {fmtSigned(buildDelta.chaosResDeltaPct)}% /{' '}
                          {fmtSigned(buildDelta.spiritDelta)}
                        </strong>
                      </div>
                      <div>
                        <span
                          className={`tag ${
                            buildDelta.eligibilityStatus === 'satisfied'
                              ? 'tag-jade'
                              : buildDelta.eligibilityStatus === 'violated'
                                ? 'tag-crimson'
                                : 'tag-gold'
                          }`}
                        >
                          {buildDelta.eligibilityStatus === 'satisfied'
                            ? '장착 가능'
                            : buildDelta.eligibilityStatus === 'violated'
                              ? '장착 조건 위반'
                              : '장착 확인 불가'}
                        </span>
                        <span style={{ marginLeft: 6, color: 'var(--iao-text-muted)' }}>
                          {buildDelta.eligibilityReasonKo}
                        </span>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="iao-notice-box">
                    {buildDelta?.error
                      ? humanizePobDeltaError(buildDelta.error)
                      : 'PoB2 엔진이 연결된 상태에서 장착 전후 DPS·EHP·저항 변화를 자동 실측합니다.'}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {typeof store.addListingCandidate === 'function' && (
                    <button type="button" className="iao-mini-btn is-primary" onClick={handleAddToShopCart}>
                      <ShoppingCart size={12} /> 상점 장바구니 담기
                    </button>
                  )}
                  {onAddToDumpQueue && (
                    <button type="button" className="iao-mini-btn" onClick={handleBookmarkClick}>
                      <Plus size={12} /> 감정 목록 담기
                    </button>
                  )}
                  {typeof store.sendAiMessage === 'function' && (
                    <button
                      type="button"
                      className="iao-mini-btn"
                      onClick={() =>
                        void store.sendAiMessage(
                          `현재 감정 중인 "${myItemView.name}" (${myItemView.baseType})의 시세 가치, 장착 효율, 추가 제작 가능성을 내 빌드(${store.pob2State.buildName}) 기준으로 분석해 줘.\n\n${rawText}`,
                          { openDrawer: true },
                        )
                      }
                    >
                      <Sparkles size={12} style={{ color: 'var(--iao-rare)' }} /> AI 코치 질문
                    </button>
                  )}
                  {onOpenSimulator && (
                    <button type="button" className="iao-mini-btn" onClick={onOpenSimulator}>
                      <Hammer size={12} /> 시뮬레이터 연습
                    </button>
                  )}
                </div>

                {/* Exchange Rate Reference Footer */}
                <div style={{ marginTop: 'auto', fontSize: 11, color: 'var(--iao-text-muted)', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <span>환율 기준: 1 Div ≈ {Math.round(divineRate)} Ex</span>
                  <span>1 Chaos ≈ {Math.round(chaosRate * 10) / 10} Ex</span>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
