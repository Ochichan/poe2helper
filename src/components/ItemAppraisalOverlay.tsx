import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Clock,
  Coins,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  GitCompare,
  Hammer,
  History,
  Layers,
  PictureInPicture2,
  Pin,
  Plus,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  ShoppingCart,
  Sparkles,
  Star,
  Swords,
  Tag,
  TrendingUp,
  Wand2,
  X,
  Zap,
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
  classifyQuickValueTier,
  computeRitualTributeEfficiency,
  resolveUniqueNameCandidates,
} from '../engine/exchangeMarketLookup';
import {
  OVERLAY_SAMPLE_SCENARIOS,
  alignComparisonItems,
  computePriceDistribution,
  detectAppraisalItemSpecialty,
  evaluateComparisonItem,
  extractListingMetrics,
  filterAndSortComparisonListings,
  formatCompactNumberKo,
  normalizeModAlignShape,
  parseComparisonItem,
  resolveEquippedGearRawText,
  resolveListingPrimaryDisplay,
  type ListingAgeFilter,
  type ListingSortBy,
  type ListingSpecialFilter,
  type PriceCurrencyMode,
  type PriceDistributionSummary,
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
  applySmartModPreset,
  buildPoeStashPriceNote,
  buildStackablePoeStashPriceNote,
  buildRelaxedQuerySteps,
  countActiveDraftFilters,
  ensureTradeQueryStatDictionary,
  parseItemForTradeQuery,
  serializeTrade2QueryPayload,
  togglePropertyFilter,
  togglePseudoStat,
  updateDraftRollMargin,
  updateModBounds,
  type ModFilterPresetMode,
  type PropertyFilterKey,
  type RelaxQueryStep,
  type RollMarginPreset,
  type TradeItemQueryDraft,
} from '../engine/tradeQueryBuilder';
import { openAllowedExternalUrl } from '../services/aiBridge';
import {
  clearAppraisalHistory,
  loadAppraisalHistory,
  loadCraftOverlayUiPrefs,
  recordAppraisalHistory,
  saveCraftOverlayUiPrefs,
  updateAppraisalHistoryEstimate,
  type AppraisalHistoryItem,
} from '../services/craftOverlaySync';
import { localizeCraftCurrencyKo } from '../services/craftPrices';
import { fetchUniqueMarketSnapshot, type UniqueMarketSnapshot } from '../services/marketRates';
import { isMacPlatform, readClipboard, writeClipboard } from '../services/nativeBridge';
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
import { CraftGuidePanel, type CraftGuideCompactSubTab } from '../views/CraftGuidePanel';
import { fmtSigned, pobNum } from '../views/build/pobFormat';
import { classifyAppraisalVerdict, type AppraisalBuildDelta } from '../engine/appraisalVerdict';
import './itemAppraisalOverlay.css';

export type OverlayLayoutMode = 'compare' | 'split' | 'compact';
export type OverlayRightTab = 'market' | 'craft' | 'build';
export type OverlayCompareTarget = 'listing' | 'equipped' | 'craft_diff';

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
  onRequestClose?: () => void;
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

const ROLL_PRESETS: readonly RollMarginPreset[] = [75, 80, 85, 90, 100];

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

function PriceHistogramStrip({
  dist,
  excludeOutliers,
  onToggleExcludeOutliers,
}: {
  dist: PriceDistributionSummary;
  excludeOutliers: boolean;
  onToggleExcludeOutliers: () => void;
}) {
  const unit = dist.currency === 'divine' ? 'Div' : 'Ex';
  return (
    <div className="iao-hist-wrap" aria-label="매물 가격 분포 그래프">
      <div className="iao-hist-bars">
        {dist.bins.map((bin) => (
          <div
            key={bin.index}
            className={`iao-hist-bar ${bin.containsMedian ? 'is-median' : ''} ${bin.hasLowOutlier ? 'is-outlier' : ''}`}
            style={{ height: `${bin.heightPct}%` }}
            title={`${bin.minPrice}–${bin.maxPrice} ${unit}: ${bin.count}건${bin.containsMedian ? ' (중앙값 구간)' : ''}${bin.hasLowOutlier ? ' (저가 이상치)' : ''}`}
          />
        ))}
      </div>
      <div className="iao-hist-caption">
        <span>
          Q1–Q3: {formatCompactNumberKo(dist.p25Price)}–{formatCompactNumberKo(dist.p75Price)} {unit}
        </span>
        {dist.lowOutlierIds.length > 0 && (
          <button
            type="button"
            className={`iao-outlier-toggle ${excludeOutliers ? 'active' : ''}`}
            aria-pressed={excludeOutliers}
            title="시세 조작 의심 저가 이상치를 추정 가격과 목록에서 제외/복원합니다"
            onClick={onToggleExcludeOutliers}
          >
            <AlertTriangle size={10} />
            {excludeOutliers
              ? `이상치 ${dist.lowOutlierIds.length}건 제외됨`
              : `저가 이상치 ${dist.lowOutlierIds.length}건 제외`}
          </button>
        )}
      </div>
    </div>
  );
}

function MiniTrendSparkline({ points }: { points: readonly number[] }) {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = Math.max(0.01, max - min);
  const w = 92;
  const h = 24;
  const coords = points
    .map((v, i) => {
      const x = 2 + (i / (points.length - 1)) * (w - 4);
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const rising = points[points.length - 1] >= points[0];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ flexShrink: 0 }}>
      <polyline
        fill="none"
        stroke={rising ? '#55cf9a' : '#eb7a7a'}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords}
      />
    </svg>
  );
}

function resolvePropertyFilterState(
  draft: TradeItemQueryDraft | null,
  propKey: string,
): { filterKey: PropertyFilterKey; enabled: boolean; minLabel: string } | null {
  if (!draft) return null;
  const ef = draft.equipmentFilters;
  switch (propKey) {
    case 'evasion':
      if (!ef.evRaw) return null;
      return {
        filterKey: 'evasion',
        enabled: ef.evEnabled,
        minLabel: `≥${(ef.evMin ?? ef.evRaw).toLocaleString('ko-KR')}`,
      };
    case 'armour':
      if (!ef.arRaw) return null;
      return {
        filterKey: 'armour',
        enabled: ef.arEnabled,
        minLabel: `≥${(ef.arMin ?? ef.arRaw).toLocaleString('ko-KR')}`,
      };
    case 'energyShield':
      if (!ef.esRaw) return null;
      return {
        filterKey: 'energyShield',
        enabled: ef.esEnabled,
        minLabel: `≥${(ef.esMin ?? ef.esRaw).toLocaleString('ko-KR')}`,
      };
    case 'totalDps':
      if (!ef.dpsRaw) return null;
      return {
        filterKey: 'totalDps',
        enabled: ef.dpsEnabled,
        minLabel: `≥${Math.round(ef.dpsMin ?? ef.dpsRaw)}`,
      };
    case 'physDps':
      if (!ef.pdpsRaw) return null;
      return {
        filterKey: 'physDps',
        enabled: ef.pdpsEnabled,
        minLabel: `≥${Math.round(ef.pdpsMin ?? ef.pdpsRaw)}`,
      };
    case 'sockets':
      if (!draft.itemSockets) return null;
      return {
        filterKey: 'sockets',
        enabled: draft.minSockets > 0,
        minLabel: `≥${draft.minSockets || draft.itemSockets}`,
      };
    case 'ilvl':
      if (!draft.ilvl) return null;
      return {
        filterKey: 'ilvl',
        enabled: draft.ilvlMin > 0,
        minLabel: `≥${draft.ilvlMin || draft.ilvl}`,
      };
    default:
      return null;
  }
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
  onRequestClose,
  onOpenSimulator,
  onOpenOverlay,
  overlayVisible = false,
  onAddToDumpQueue,
  autoQueueOnAppraise = false,
  onAutoQueueChange,
  onBookmarkItem,
  onResolvedMetrics,
}: ItemAppraisalOverlayProps) {
  const initialPrefs = useMemo(() => loadCraftOverlayUiPrefs(), []);
  const [internalTab, setInternalTab] = useState<OverlayRightTab>(() => initialPrefs.activeTab ?? 'market');
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = useCallback(
    (next: OverlayRightTab) => {
      if (onActiveTabChange) onActiveTabChange(next);
      else setInternalTab(next);
      saveCraftOverlayUiPrefs({ activeTab: next });
    },
    [onActiveTabChange],
  );

  const [craftSubTab, setCraftSubTabState] = useState<CraftGuideCompactSubTab>(
    () => initialPrefs.craftSubTab ?? 'diagnosis',
  );
  const setCraftSubTab = useCallback((next: CraftGuideCompactSubTab) => {
    setCraftSubTabState(next);
    saveCraftOverlayUiPrefs({ craftSubTab: next });
  }, []);
  const [craftSideJump, setCraftSideJump] = useState<{ side: 'all' | 'Prefix' | 'Suffix'; nonce: number } | null>(null);

  const [realm, setRealmState] = useState<Trade2Realm>(() => initialPrefs.realm ?? 'kakao');
  const setRealm = useCallback((next: Trade2Realm) => {
    setRealmState(next);
    saveCraftOverlayUiPrefs({ realm: next });
  }, []);
  const [autoSearchOnPaste, setAutoSearchOnPasteState] = useState<boolean>(
    () => initialPrefs.autoSearchOnPaste ?? true,
  );
  const setAutoSearchOnPaste = useCallback((next: boolean) => {
    setAutoSearchOnPasteState(next);
    saveCraftOverlayUiPrefs({ autoSearchOnPaste: next });
  }, []);
  const [exchangeInstantFirst, setExchangeInstantFirstState] = useState<boolean>(
    () => initialPrefs.exchangeInstantFirst ?? true,
  );
  const setExchangeInstantFirst = useCallback((next: boolean) => {
    setExchangeInstantFirstState(next);
    saveCraftOverlayUiPrefs({ exchangeInstantFirst: next });
  }, []);
  const [tributeCalcOpen, setTributeCalcOpen] = useState(false);
  const [tributeCostInput, setTributeCostInput] = useState('');
  const pasteKeyLabel = isMacPlatform() ? '⌘V' : 'Ctrl+V';
  const [excludeOutliers, setExcludeOutliersState] = useState<boolean>(
    () => initialPrefs.excludeOutliers ?? false,
  );
  const setExcludeOutliers = useCallback((next: boolean) => {
    setExcludeOutliersState(next);
    saveCraftOverlayUiPrefs({ excludeOutliers: next });
  }, []);

  const [dictionary, setDictionary] = useState<readonly TradeStatDictionaryEntry[] | undefined>(undefined);
  const [draft, setDraft] = useState<TradeItemQueryDraft | null>(() =>
    rawText.trim() ? parseItemForTradeQuery(rawText, { defaultFilterPreset: 'smart' }) : null,
  );
  const [slotOverride, setSlotOverride] = useState<'auto' | GearSlotId>('auto');
  const [rawDrawerOpen, setRawDrawerOpen] = useState(false);

  // Recent appraisal history & before/after craft diff tracking
  const [history, setHistory] = useState<AppraisalHistoryItem[]>(() => loadAppraisalHistory());
  const [previousRawText, setPreviousRawText] = useState<string>('');
  const [craftDiffPromptDismissed, setCraftDiffPromptDismissed] = useState(false);
  const [compareTarget, setCompareTarget] = useState<OverlayCompareTarget>('listing');

  // Market search & listings state
  const [searching, setSearching] = useState(false);
  const searchGeneration = useRef(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [desktopNoticeUrl, setDesktopNoticeUrl] = useState<string | null>(null);
  const [liveListings, setLiveListings] = useState<Trade2FetchedListing[]>([]);
  const [listingsAreSample, setListingsAreSample] = useState(false);
  const [lastSearchWasCached, setLastSearchWasCached] = useState(false);
  const [totalResultCount, setTotalResultCount] = useState<number | null>(null);
  const [priceBand, setPriceBand] = useState<Trade2PriceBandSummary | null>(null);
  const [optionPremium, setOptionPremium] = useState<Trade2OptionPremiumSummary | null>(null);
  const [optionPremiumTargetLabel, setOptionPremiumTargetLabel] = useState<string | null>(null);
  const [lastSearchedQueryKey, setLastSearchedQueryKey] = useState<string | null>(null);
  const [uniqueSnapshot, setUniqueSnapshot] = useState<UniqueMarketSnapshot | null>(null);

  // Comparison / filter UI state
  const [selectedListingId, setSelectedListingId] = useState<string | null>(null);
  const [hoveredListingId, setHoveredListingId] = useState<string | null>(null);
  const [currencyMode, setCurrencyModeState] = useState<PriceCurrencyMode>(
    () => initialPrefs.currencyMode ?? 'divine',
  );
  const setCurrencyMode = useCallback((next: PriceCurrencyMode) => {
    setCurrencyModeState(next);
    saveCraftOverlayUiPrefs({ currencyMode: next });
  }, []);
  const [ageFilter, setAgeFilter] = useState<ListingAgeFilter>('all');
  const [specialFilter, setSpecialFilter] = useState<ListingSpecialFilter>('all');
  const [sortBy, setSortBy] = useState<ListingSortBy>('price');
  const [sortAsc, setSortAsc] = useState(true);
  const [resultsViewMode, setResultsViewMode] = useState<'table' | 'expanded'>('table');
  const [evalDetailOpen, setEvalDetailOpen] = useState(false);
  const [compactModsCollapsed, setCompactModsCollapsed] = useState(false);
  const [copiedPrice, setCopiedPrice] = useState<'summary' | 'fast' | 'fair' | null>(null);
  const [copiedWhisperId, setCopiedWhisperId] = useState<string | null>(null);
  const [bookmarked, setBookmarked] = useState(false);

  // Build delta state (for appraised item + optional selected listing comparison)
  const [buildDelta, setBuildDelta] = useState<AppraisalBuildDelta | null>(null);
  const [buildEvaluating, setBuildEvaluating] = useState(false);
  const [listingBuildDelta, setListingBuildDelta] = useState<{
    listingId: string;
    listingName: string;
    delta: AppraisalBuildDelta;
  } | null>(null);
  const [listingBuildEvaluating, setListingBuildEvaluating] = useState(false);
  const listingBuildGenRef = useRef(0);
  const rawTypingRef = useRef(false);
  const historyDebounceRef = useRef<number | null>(null);
  const [rateLimit, setRateLimit] = useState<Trade2RateLimitStatus>(() => getTrade2RateLimitStatus(realm));

  useEffect(() => {
    return () => {
      if (historyDebounceRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(historyDebounceRef.current);
      }
    };
  }, []);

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
    const prevRaw = lastRawRef.current;
    lastRawRef.current = rawText;
    if (prevRaw.trim().length > 8 && rawText.trim().length > 8 && prevRaw.trim() !== rawText.trim()) {
      setPreviousRawText(prevRaw);
      setCraftDiffPromptDismissed(false);
    }
    searchGeneration.current += 1;
    setSearching(false);
    setSlotOverride('auto');
    const parsedDraft = rawText.trim()
      ? parseItemForTradeQuery(rawText, { dictionary, defaultFilterPreset: 'smart' })
      : null;
    const prevDraft = prevRaw.trim() ? parseItemForTradeQuery(prevRaw, { dictionary }) : null;
    if (!prevDraft || !parsedDraft || prevDraft.baseType !== parsedDraft.baseType) {
      setCompareTarget('listing');
    }
    setDraft(parsedDraft);
    if (historyDebounceRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(historyDebounceRef.current);
      historyDebounceRef.current = null;
    }
    if (parsedDraft && rawText.trim().length > 8) {
      const commitHistory = () => {
        setHistory(
          recordAppraisalHistory({
            name: parsedDraft.itemName || parsedDraft.baseType || '아이템',
            baseType: parsedDraft.baseType,
            rarity: parsedDraft.rarity,
            rawText,
          }),
        );
      };
      if (rawTypingRef.current && typeof window !== 'undefined') {
        historyDebounceRef.current = window.setTimeout(() => {
          rawTypingRef.current = false;
          historyDebounceRef.current = null;
          commitHistory();
        }, 700);
      } else {
        commitHistory();
      }
    }
    setLiveListings([]);
    setListingsAreSample(false);
    setLastSearchWasCached(false);
    setTotalResultCount(null);
    setSelectedListingId(null);
    setHoveredListingId(null);
    listingBuildGenRef.current += 1;
    setListingBuildEvaluating(false);
    setListingBuildDelta(null);
    setPriceBand(null);
    setOptionPremium(null);
    setOptionPremiumTargetLabel(null);
    setLastSearchedQueryKey(null);
    setSearchError(null);
    setDesktopNoticeUrl(null);
    setBookmarked(false);
    setTributeCostInput('');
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
        defaultFilterPreset: 'smart',
      });
      if (!prev || !fresh) return fresh ?? prev;
      return {
        ...fresh,
        ilvlMin: prev.ilvlMin,
        minSockets: prev.minSockets,
        matchByBaseType: prev.matchByBaseType,
        corrupted: prev.corrupted,
        securableOnly: prev.securableOnly,
        rollMarginPct: prev.rollMarginPct,
        equipmentFilters: prev.equipmentFilters,
        pseudoTotals: fresh.pseudoTotals.map((p) => {
          const oldP = prev.pseudoTotals.find((op) => op.id === p.id);
          return oldP ? { ...p, enabled: oldP.enabled, minValue: oldP.minValue } : p;
        }),
        mods: fresh.mods.map((m, idx) => {
          const old = prev.mods[idx];
          return old && old.text === m.text && old.matched
            ? { ...m, enabled: old.enabled, minValue: old.minValue, maxValue: old.maxValue }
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

  const itemSpecialty = useMemo(
    () =>
      detectAppraisalItemSpecialty(rawText, myItemView, store.marketRates, {
        state: store.pob2State,
        report: store.pob2Report,
        preciseOutputs: store.pobPrecise?.view.outputs,
        craftExchange: store.craftExchange,
        league: store.selectedLeague,
      }),
    [
      rawText,
      myItemView,
      store.marketRates,
      store.pob2State,
      store.pob2Report,
      store.pobPrecise?.view.outputs,
      store.craftExchange,
      store.selectedLeague,
    ],
  );

  // Previous item for Craft Before-After 1:1 Diff & Equipped Gear from PoB2 build state
  const prevItemView = useMemo(
    () => (previousRawText.trim() ? parseComparisonItem(previousRawText, { db, dictionary }) : null),
    [previousRawText, db, dictionary],
  );
  const sameBaseCraftUpdate = Boolean(
    prevItemView &&
      myItemView &&
      prevItemView.baseType &&
      prevItemView.baseType === myItemView.baseType &&
      prevItemView.rawText !== myItemView.rawText,
  );

  const equippedGear = useMemo(
    () => resolveEquippedGearRawText(store.pob2State, effectiveSlotId),
    [store.pob2State, effectiveSlotId],
  );
  const equippedItemView = useMemo(
    () => (equippedGear ? parseComparisonItem(equippedGear.rawText, { db, dictionary }) : null),
    [equippedGear, db, dictionary],
  );

  // Filtered + sorted listings + Price Distribution Histogram (with optional outlier exclusion)
  const baseFilteredListings = useMemo(
    () =>
      filterAndSortComparisonListings(liveListings, {
        ageFilter,
        specialFilter,
        securableOnly: Boolean(draft?.securableOnly),
        sortAsc,
        sortBy,
        marketRates: store.marketRates,
      }),
    [liveListings, ageFilter, specialFilter, draft?.securableOnly, sortAsc, sortBy, store.marketRates],
  );

  const priceDistribution = useMemo(
    () => computePriceDistribution(baseFilteredListings, currencyMode, divineRate),
    [baseFilteredListings, currencyMode, divineRate],
  );
  const lowOutlierIdSet = useMemo(
    () => new Set(priceDistribution?.lowOutlierIds ?? []),
    [priceDistribution],
  );

  const visibleListings = useMemo(() => {
    if (!excludeOutliers || lowOutlierIdSet.size === 0) return baseFilteredListings;
    const cleaned = baseFilteredListings.filter((l) => !lowOutlierIdSet.has(l.id));
    return cleaned.length > 0 ? cleaned : baseFilteredListings;
  }, [baseFilteredListings, excludeOutliers, lowOutlierIdSet]);

  const selectedListing = useMemo(
    () => visibleListings.find((l) => l.id === selectedListingId) ?? visibleListings[0] ?? null,
    [visibleListings, selectedListingId],
  );

  const displayedListing = useMemo(
    () => (hoveredListingId ? visibleListings.find((l) => l.id === hoveredListingId) : null) ?? selectedListing,
    [hoveredListingId, visibleListings, selectedListing],
  );
  const isHoverPreviewing = Boolean(
    hoveredListingId && displayedListing && selectedListing && displayedListing.id !== selectedListing.id,
  );

  const listingItemView = useMemo(
    () =>
      displayedListing
        ? parseComparisonItem(displayedListing.pobRawText, { db, dictionary })
        : null,
    [displayedListing, db, dictionary],
  );

  // Resolve effective comparison target cleanly so stale targets fall back gracefully
  const effectiveCompareTarget: OverlayCompareTarget = useMemo(() => {
    if (compareTarget === 'craft_diff' && prevItemView) return 'craft_diff';
    if (compareTarget === 'equipped' && equippedItemView) return 'equipped';
    if (listingItemView) return 'listing';
    if (compareTarget === 'equipped') return 'equipped';
    return 'listing';
  }, [compareTarget, prevItemView, equippedItemView, listingItemView]);

  const leftColumnItem = useMemo(() => {
    if (effectiveCompareTarget === 'craft_diff' && prevItemView) return prevItemView;
    if (effectiveCompareTarget === 'equipped' && equippedItemView) return equippedItemView;
    return myItemView;
  }, [effectiveCompareTarget, prevItemView, equippedItemView, myItemView]);

  const rightColumnItem = useMemo(() => {
    if (effectiveCompareTarget === 'craft_diff' && prevItemView) return myItemView;
    if (effectiveCompareTarget === 'equipped' && equippedItemView) return myItemView;
    return listingItemView;
  }, [effectiveCompareTarget, prevItemView, equippedItemView, myItemView, listingItemView]);

  // Always keep both columns visible when actively comparing against Equipped Gear or Craft Diff,
  // even outside `compare` layout, so the appraised item never disappears.
  const showDualColumns =
    effectiveCompareTarget === 'craft_diff'
      ? Boolean(prevItemView && myItemView)
      : effectiveCompareTarget === 'equipped'
        ? Boolean(equippedItemView && myItemView)
        : layoutMode === 'compare' && Boolean(leftColumnItem && rightColumnItem);
  const allowLeftFilterEdits = effectiveCompareTarget === 'listing';

  const aligned = useMemo(
    () =>
      leftColumnItem
        ? alignComparisonItems(
            leftColumnItem,
            showDualColumns ? rightColumnItem : null,
            allowLeftFilterEdits ? draft : null,
          )
        : null,
    [leftColumnItem, showDualColumns, rightColumnItem, allowLeftFilterEdits, draft],
  );

  const displayedListingMetrics = useMemo(
    () => (displayedListing ? extractListingMetrics(displayedListing, store.marketRates) : null),
    [displayedListing, store.marketRates],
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
    for (const candidate of resolveUniqueNameCandidates(draft.itemName)) {
      addName(candidate);
    }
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
    const exchangeEx =
      itemSpecialty.kind === 'currency_or_gem' && itemSpecialty.unitEx !== null && itemSpecialty.unitEx > 0
        ? (itemSpecialty.stackEx ?? itemSpecialty.unitEx)
        : null;
    const estEx = reliableBand?.p25Ex ?? reliableBand?.medianEx ?? exchangeEx ?? uniqueRefEx ?? null;
    onResolvedMetrics({
      rawText,
      estimatedEx: estEx,
      dpsDeltaPct: buildDelta && !buildDelta.error ? buildDelta.dpsDeltaPct : null,
      ehpDeltaPct: buildDelta && !buildDelta.error ? buildDelta.ehpDeltaPct : null,
      verdict: verdict.verdict,
      uniqueSnapshot,
    });
  }, [
    onResolvedMetrics,
    rawText,
    listingsAreSample,
    priceBand,
    itemSpecialty,
    uniqueRefEx,
    buildDelta,
    verdict.verdict,
    uniqueSnapshot,
  ]);

  const currentQuery = useMemo(() => (draft ? serializeTrade2QueryPayload(draft) : null), [draft]);
  const currentQueryKey = useMemo(
    () => (currentQuery ? JSON.stringify([store.selectedLeague, realm, currentQuery]) : null),
    [store.selectedLeague, realm, currentQuery],
  );
  const activeFilterCount = useMemo(() => countActiveDraftFilters(draft), [draft]);
  const relaxSteps = useMemo(() => buildRelaxedQuerySteps(draft), [draft]);
  const hasLiveSearched = Boolean(!listingsAreSample && lastSearchedQueryKey);
  const filtersDirty = Boolean(hasLiveSearched && currentQueryKey && currentQueryKey !== lastSearchedQueryKey);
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

  const executeTradeSearch = useCallback(
    async (targetDraft: TradeItemQueryDraft, opts?: { bypassCache?: boolean; targetRawText?: string }) => {
      const targetQuery = serializeTrade2QueryPayload(targetDraft);
      const targetQueryKey = JSON.stringify([store.selectedLeague, realm, targetQuery]);
      const generation = ++searchGeneration.current;
      setSearching(true);
      setSearchError(null);
      setDesktopNoticeUrl(null);
      try {
        const res = await searchAndFetchTrade2Listings(store.selectedLeague, targetQuery, {
          realm,
          maxResults: 15,
          bypassCache: opts?.bypassCache,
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
        setLastSearchWasCached(Boolean(res.data.cached));
        setTotalResultCount(res.data.total);
        setSelectedListingId(converted[0]?.id ?? null);
        setHoveredListingId(null);
        setCompareTarget('listing');
        const nextBand = summarizeTrade2PriceBand(converted, {
          expectedLeague: store.selectedLeague,
          maxAgeMinutes: 7 * 24 * 60,
        });
        setPriceBand(nextBand);
        setLastSearchedQueryKey(targetQueryKey);
        setOptionPremium(null);
        setOptionPremiumTargetLabel(null);
        if (nextBand.medianEx && nextBand.medianEx > 0) {
          const estimateRaw = opts?.targetRawText ?? rawText;
          const label =
            divineRate > 0 && nextBand.medianEx >= divineRate * 0.7
              ? `${formatCompactNumberKo(Math.round((nextBand.medianEx / divineRate) * 10) / 10)} Div`
              : `${formatCompactNumberKo(Math.round(nextBand.medianEx))} Ex`;
          setHistory(updateAppraisalHistoryEstimate(estimateRaw, label, nextBand.medianEx));
        }
      } catch (err) {
        if (generation !== searchGeneration.current) return;
        setSearchError(err instanceof Error ? err.message : '거래소 시세 조회 중 오류가 발생했습니다.');
      } finally {
        if (generation === searchGeneration.current) setSearching(false);
      }
    },
    [store.selectedLeague, realm, divineRate, store.marketRates, rawText],
  );

  const handleLiveSearch = useCallback(
    async (opts?: { bypassCache?: boolean }) => {
      if (!draft) return;
      await executeTradeSearch(draft, opts);
    },
    [draft, executeTradeSearch],
  );

  // Explicit user-action paste pipeline (GGG ToS 3.30.0: never called in effects, timers, or global shortcuts)
  const applyExplicitPaste = useCallback(
    (pasted: string) => {
      const trimmed = pasted.trim();
      if (!trimmed) return;
      const prevRaw = lastRawRef.current;
      if (prevRaw.trim().length > 8 && prevRaw.trim() !== trimmed) {
        setPreviousRawText(prevRaw);
        setCraftDiffPromptDismissed(false);
      }
      searchGeneration.current += 1;
      setSearching(false);
      setSlotOverride('auto');
      const parsedDraft = parseItemForTradeQuery(trimmed, { dictionary, defaultFilterPreset: 'smart' });
      const prevDraft = prevRaw.trim() ? parseItemForTradeQuery(prevRaw, { dictionary }) : null;
      if (!prevDraft || !parsedDraft || prevDraft.baseType !== parsedDraft.baseType) {
        setCompareTarget('listing');
      }
      lastRawRef.current = trimmed;
      setDraft(parsedDraft);
      if (parsedDraft && trimmed.length > 8) {
        setHistory(
          recordAppraisalHistory({
            name: parsedDraft.itemName || parsedDraft.baseType || '아이템',
            baseType: parsedDraft.baseType,
            rarity: parsedDraft.rarity,
            rawText: trimmed,
          }),
        );
      }
      setLiveListings([]);
      setListingsAreSample(false);
      setLastSearchWasCached(false);
      setTotalResultCount(null);
      setSelectedListingId(null);
      setHoveredListingId(null);
      listingBuildGenRef.current += 1;
      setListingBuildEvaluating(false);
      setListingBuildDelta(null);
      setPriceBand(null);
      setOptionPremium(null);
      setOptionPremiumTargetLabel(null);
      setLastSearchedQueryKey(null);
      setSearchError(null);
      setDesktopNoticeUrl(null);
      setBookmarked(false);
      setTributeCostInput('');
      onRawTextChange(trimmed, { fromPaste: true });
      const quickView = parseComparisonItem(trimmed, { db, draft: parsedDraft, dictionary });
      const quickSpec = detectAppraisalItemSpecialty(trimmed, quickView, store.marketRates, {
        state: store.pob2State,
        report: store.pob2Report,
        preciseOutputs: store.pobPrecise?.view.outputs,
        craftExchange: store.craftExchange,
        league: store.selectedLeague,
      });
      const handledByLiveExchange = Boolean(
        exchangeInstantFirst &&
          quickSpec.kind === 'currency_or_gem' &&
          quickSpec.isExchangeBulkItem &&
          quickSpec.unitEx !== null &&
          quickSpec.unitEx > 0 &&
          quickSpec.isLiveQuote,
      );
      if (autoSearchOnPaste && store.isDesktop && !rateLimit.inCooldown && parsedDraft && !handledByLiveExchange) {
        void executeTradeSearch(parsedDraft, { targetRawText: trimmed });
      }
    },
    [
      autoSearchOnPaste,
      db,
      dictionary,
      exchangeInstantFirst,
      executeTradeSearch,
      onRawTextChange,
      rateLimit.inCooldown,
      store.craftExchange,
      store.isDesktop,
      store.marketRates,
      store.pob2Report,
      store.pob2State,
      store.pobPrecise?.view.outputs,
      store.selectedLeague,
    ],
  );

  // GGG ToS 3.30.0 Compliant: single-shot manual read ONLY inside explicit click handler
  const handleClipboardPasteClick = async () => {
    const text = await readClipboard();
    if (text && text.trim().length > 6) {
      applyExplicitPaste(text);
    } else {
      setRawDrawerOpen(true);
      store.pushToast?.(
        'gold',
        '수동 붙여넣기 필요',
        '인게임에서 Ctrl+C한 아이템을 아래 입력창에 붙여넣어 주세요.',
      );
    }
  };

  const handleRelaxAndSearch = useCallback(
    (step: RelaxQueryStep) => {
      if (!draft) return;
      const relaxed = step.apply(draft);
      setDraft(relaxed);
      if (relaxed.corrupted === 'any' && (specialFilter === 'corrupted' || specialFilter === 'uncorrupted')) {
        setSpecialFilter('all');
      }
      if (!rateLimit.inCooldown) {
        void executeTradeSearch(relaxed);
      }
    },
    [draft, executeTradeSearch, rateLimit.inCooldown, specialFilter],
  );

  const handleLoadSampleScenario = (scenarioId: string) => {
    const scenario = OVERLAY_SAMPLE_SCENARIOS.find((s) => s.id === scenarioId);
    if (scenario) {
      const prevRaw = lastRawRef.current;
      if (prevRaw.trim().length > 8 && prevRaw.trim() !== scenario.itemRawText.trim()) {
        setPreviousRawText(prevRaw);
        setCraftDiffPromptDismissed(false);
      }
      searchGeneration.current += 1;
      setSearching(false);
      setSlotOverride('auto');
      setCompareTarget('listing');
      setOptionPremium(null);
      setOptionPremiumTargetLabel(null);
      setLastSearchedQueryKey(null);
      setLastSearchWasCached(false);
      setHoveredListingId(null);
      setListingBuildDelta(null);
      setBookmarked(false);
      lastRawRef.current = scenario.itemRawText;
      onRawTextChange(scenario.itemRawText);
      const parsed = parseItemForTradeQuery(scenario.itemRawText, {
        dictionary,
        defaultFilterPreset: 'smart',
      });
      setDraft(parsed);
      const sampleBand =
        scenario.sampleListings.length > 0
          ? summarizeTrade2PriceBand(scenario.sampleListings, { minReliablePriced: 5 })
          : null;
      const sampleDivMedian =
        scenario.sampleListings.length > 0
          ? (() => {
              const vals = scenario.sampleListings
                .map((l) => l.priceDiv)
                .filter((v): v is number => v !== null && v > 0)
                .sort((a, b) => a - b);
              return vals.length > 0 ? vals[Math.floor(vals.length / 2)] : null;
            })()
          : null;
      if (parsed) {
        setHistory(
          recordAppraisalHistory({
            name: parsed.itemName || parsed.baseType || '아이템',
            baseType: parsed.baseType,
            rarity: parsed.rarity,
            rawText: scenario.itemRawText,
            ...(sampleDivMedian !== null ? { lastEstimatedText: `${formatCompactNumberKo(sampleDivMedian)} Div` } : {}),
          }),
        );
      }
      setLiveListings(scenario.sampleListings);
      setListingsAreSample(scenario.sampleListings.length > 0);
      setTotalResultCount(scenario.sampleListings.length > 0 ? scenario.sampleListings.length : null);
      setSelectedListingId(scenario.sampleListings[1]?.id ?? scenario.sampleListings[0]?.id ?? null);
      setPriceBand(sampleBand);
      setSearchError(null);
      setDesktopNoticeUrl(null);
      return;
    }
    const craftSample = CRAFT_GUIDE_SAMPLES.find((s) => s.id === scenarioId);
    if (craftSample) {
      onRawTextChange(craftSample.rawText);
    }
  };

  // Invalidate any in-flight or displayed listing build comparison when selection or slot changes
  useEffect(() => {
    listingBuildGenRef.current += 1;
    setListingBuildEvaluating(false);
    setListingBuildDelta((prev) =>
      prev && prev.listingId === selectedListing?.id && prev.delta.slotId === effectiveSlotId ? prev : null,
    );
  }, [selectedListing?.id, effectiveSlotId, rawText]);

  // Evaluate selected market listing against the user's PoB2 build on demand (guarded against stale completions)
  const handleEvaluateSelectedListingBuild = useCallback(async () => {
    if (!selectedListing) return;
    const gen = ++listingBuildGenRef.current;
    const targetListingId = selectedListing.id;
    const targetListingName = selectedListing.name;
    const targetSlotId = effectiveSlotId;
    setListingBuildEvaluating(true);
    try {
      const pobAvailable = Boolean(store.pobPrecise?.view.available && store.pobPrecise?.withBuild);
      if (pobAvailable) {
        const pobSlotName =
          targetSlotId === 'weapon' || targetSlotId === 'offhand'
            ? GEAR_SLOT_TO_POB_SLOT[targetSlotId] + ['', ' Swap', ' Set 3'][activeGearSet(store.pob2State) - 1]
            : GEAR_SLOT_TO_POB_SLOT[targetSlotId];
        const englishRaw = toPob2EnglishItemText(selectedListing.pobRawText, dictionary);
        const res = await store.pobPrecise!.withBuild((call) =>
          call<PobItemSwapPower>('itemSwapPower', { raw: englishRaw, slot: pobSlotName }),
        );
        if (gen !== listingBuildGenRef.current) return;
        setListingBuildDelta({
          listingId: targetListingId,
          listingName: targetListingName,
          delta: deltaFromSwapPower(targetSlotId, res, store.pob2State.level),
        });
      } else if (store.pob2Bundle) {
        const cmp = comparePastedItemAgainstSlot(
          store.pob2Bundle.tree,
          store.pob2Bundle.gems,
          store.pob2Bundle.socketables,
          store.pob2State,
          selectedListing.pobRawText,
          targetSlotId,
        );
        if (gen !== listingBuildGenRef.current) return;
        if (cmp) {
          const findRow = (key: string) => cmp.rows.find((r) => r.key === key)?.delta ?? 0;
          setListingBuildDelta({
            listingId: targetListingId,
            listingName: targetListingName,
            delta: {
              source: 'ts_fallback',
              slotId: targetSlotId,
              dpsDeltaPct: cmp.dpsDeltaPct,
              ehpDeltaPct: cmp.ehpDeltaPct,
              eleResDeltaPct: findRow('eleResPct'),
              chaosResDeltaPct: findRow('chaosResPct'),
              attrDelta: 0,
              spiritDelta: findRow('freeSpirit'),
              eligibilityStatus: 'unknown',
              eligibilityReasonKo: '간이 추정은 예약 후 정신력·요구치를 확정하지 않음',
            },
          });
        }
      }
    } catch (err) {
      if (gen !== listingBuildGenRef.current) return;
      store.pushToast?.(
        'crimson',
        '매물 장착 비교 실패',
        err instanceof Error ? err.message : 'PoB2 비교 중 오류가 발생했습니다.',
      );
    } finally {
      if (gen === listingBuildGenRef.current) setListingBuildEvaluating(false);
    }
  }, [selectedListing, store, effectiveSlotId, dictionary]);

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

  const handleApplyFilterPreset = (preset: ModFilterPresetMode) => {
    setDraft((prev) => (prev ? applySmartModPreset(prev, preset, 3) : prev));
  };

  const handleTogglePropertyFilter = (propKey: PropertyFilterKey) => {
    setDraft((prev) => (prev ? togglePropertyFilter(prev, propKey) : prev));
  };

  const handleTogglePseudoStat = (pseudoId: string) => {
    setDraft((prev) => (prev ? togglePseudoStat(prev, pseudoId) : prev));
  };

  const handleModBoundChange = (modId: string, field: 'minValue' | 'maxValue', rawStr: string) => {
    const trimmed = rawStr.trim();
    const parsed = trimmed === '' ? null : Number(trimmed);
    if (trimmed !== '' && !Number.isFinite(parsed)) return;
    setDraft((prev) => (prev ? updateModBounds(prev, modId, { [field]: parsed }) : prev));
  };

  const handleModBoundWheel = (
    modId: string,
    field: 'minValue' | 'maxValue',
    currentVal: number | null,
    fallbackVal: number | null,
    e: React.WheelEvent<HTMLInputElement>,
  ) => {
    if (document.activeElement !== e.currentTarget && currentVal === null) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 5 : 1;
    const base = currentVal ?? fallbackVal ?? 0;
    const dir = e.deltaY < 0 ? 1 : -1;
    const next = Math.max(0, Math.round((base + dir * step) * 10) / 10);
    setDraft((prev) => (prev ? updateModBounds(prev, modId, { [field]: next }) : prev));
  };

  const handleToggleUniqueRollFilter = (shape: string, rollValue: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const target = prev.mods.find((m) => m.matched && normalizeModAlignShape(m.text) === shape);
      if (!target) return prev;
      const nextEnabled = !target.enabled;
      return {
        ...prev,
        mods: prev.mods.map((m) =>
          m.id === target.id
            ? {
                ...m,
                enabled: nextEnabled,
                minValue: nextEnabled ? Math.floor(rollValue * 0.95) || rollValue : m.minValue,
              }
            : m,
        ),
      };
    });
  };

  const handleSortColumnClick = (col: ListingSortBy) => {
    if (sortBy === col) {
      setSortAsc((v) => !v);
    } else {
      setSortBy(col);
      setSortAsc(col === 'price' || col === 'age');
    }
  };

  const handleJumpToOpenAffixCatalog = (side: 'Prefix' | 'Suffix') => {
    setActiveTab('craft');
    setCraftSubTab('catalog');
    setCraftSideJump((prev) => ({ side, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  // Price Hero display formatting derived consistently from currently filtered visibleListings,
  // live Exchange/Omen/Fragment quotes, or Unique market snapshots.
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
      const estEx = filteredBand.medianEx ?? exValues[Math.floor(exValues.length / 2)];
      const valueTier = classifyQuickValueTier(estEx, divineRate);
      const preferDiv =
        currencyMode === 'divine' ||
        (currencyMode === 'original' && activeListings.some((l) => l.priceCurrency.toLowerCase().includes('div')));
      if (preferDiv && divValues.length > 0) {
        const midDiv = Math.round(divValues[Math.floor(divValues.length / 2)] * 10) / 10;
        const p25Div = Math.round(divValues[Math.floor((divValues.length - 1) * 0.25)] * 10) / 10;
        const minDiv = Math.round(divValues[0] * 10) / 10;
        const maxDiv = Math.round(divValues[divValues.length - 1] * 10) / 10;
        return {
          currency: 'divine' as const,
          estEx,
          valueTier,
          isExchangeInstant: false,
          sourceBadgeKo: null as string | null,
          unitSubText: null as string | null,
          mainNum: midDiv,
          fastSellNum: p25Div,
          mainText: formatCompactNumberKo(midDiv),
          fastSellText: formatCompactNumberKo(p25Div),
          rangeMin: formatCompactNumberKo(minDiv),
          rangeMax: formatCompactNumberKo(maxDiv),
          count: filteredBand.count,
          confidence: filteredBand.confidence ?? 'caution',
          confidenceReasonsKo: filteredBand.confidenceReasonsKo ?? [],
          fastSellNote: buildPoeStashPriceNote(p25Div, 'divine'),
          fairSellNote: buildPoeStashPriceNote(midDiv, 'divine'),
          copyLine: `${myItemView?.name ?? '아이템'} 추정가 ≈ ${midDiv} Div (범위 ${minDiv}–${maxDiv} Div · 매물 ${filteredBand.count}개)`,
        };
      }
      const midEx = Math.round(filteredBand.medianEx ?? exValues[Math.floor(exValues.length / 2)]);
      const p25Ex = Math.round(filteredBand.p25Ex ?? exValues[Math.floor((exValues.length - 1) * 0.25)]);
      const minEx = Math.round(filteredBand.minEx ?? exValues[0]);
      const maxEx = Math.round(exValues[exValues.length - 1]);
      return {
        currency: 'exalted' as const,
        estEx,
        valueTier,
        isExchangeInstant: false,
        sourceBadgeKo: null as string | null,
        unitSubText: null as string | null,
        mainNum: midEx,
        fastSellNum: p25Ex,
        mainText: formatCompactNumberKo(midEx),
        fastSellText: formatCompactNumberKo(p25Ex),
        rangeMin: formatCompactNumberKo(minEx),
        rangeMax: formatCompactNumberKo(maxEx),
        count: filteredBand.count,
        confidence: filteredBand.confidence ?? 'caution',
        confidenceReasonsKo: filteredBand.confidenceReasonsKo ?? [],
        fastSellNote: buildPoeStashPriceNote(p25Ex, 'exalted'),
        fairSellNote: buildPoeStashPriceNote(midEx, 'exalted'),
        copyLine: `${myItemView?.name ?? '아이템'} 추정가 ≈ ${midEx} Ex (범위 ${minEx}–${maxEx} Ex · 매물 ${filteredBand.count}개)`,
      };
    }

    if (itemSpecialty.kind === 'currency_or_gem' && itemSpecialty.unitEx !== null && itemSpecialty.unitEx > 0) {
      const hasStack = itemSpecialty.stackSize !== null && itemSpecialty.stackSize > 1 && itemSpecialty.stackEx !== null;
      const totalEx = hasStack ? itemSpecialty.stackEx! : itemSpecialty.unitEx;
      const isDivineOrbSelf = /divine orb|신성한 오브/i.test(myItemView?.name ?? '');
      const asDiv = !isDivineOrbSelf && currencyMode === 'divine' && divineRate > 0 && totalEx >= divineRate * 0.7;
      const val = asDiv
        ? Math.round((totalEx / divineRate) * 10) / 10
        : totalEx >= 10
          ? Math.round(totalEx)
          : Math.round(totalEx * 10) / 10;
      const curr = asDiv ? ('divine' as const) : ('exalted' as const);
      const rangeMinVal =
        !hasStack && itemSpecialty.minEx && itemSpecialty.minEx > 0
          ? asDiv
            ? Math.round((itemSpecialty.minEx / divineRate) * 10) / 10
            : Math.round(itemSpecialty.minEx * 10) / 10
          : null;
      const rangeMaxVal =
        !hasStack && itemSpecialty.maxEx && itemSpecialty.maxEx > 0
          ? asDiv
            ? Math.round((itemSpecialty.maxEx / divineRate) * 10) / 10
            : Math.round(itemSpecialty.maxEx * 10) / 10
          : null;
      const unitSubText = hasStack
        ? `개당 ${formatCompactNumberKo(itemSpecialty.unitEx)} Ex × ${itemSpecialty.stackSize}개`
        : asDiv
          ? `≈ ${formatCompactNumberKo(Math.round(totalEx))} Ex`
          : divineRate > 0 && totalEx >= divineRate * 0.15
            ? `≈ ${formatCompactNumberKo(Math.round((totalEx / divineRate) * 100) / 100)} Div`
            : null;
      const unitSaleNote = buildStackablePoeStashPriceNote({
        unitEx: itemSpecialty.unitEx,
        stackSize: itemSpecialty.stackSize,
        divineRate,
        preferDivine: currencyMode === 'divine',
        isDivineOrbSelf,
      });
      const unitAsDiv =
        !isDivineOrbSelf && currencyMode === 'divine' && divineRate > 0 && itemSpecialty.unitEx >= divineRate * 0.7;
      const fastSellChipLabel = hasStack
        ? unitAsDiv
          ? `개당 ${formatCompactNumberKo(Math.round((itemSpecialty.unitEx / divineRate) * 10) / 10)}D`
          : itemSpecialty.unitEx < 1
            ? `묶음 ${Math.max(1, Math.round(itemSpecialty.unitEx * Math.floor(itemSpecialty.stackSize!)))}/${Math.floor(itemSpecialty.stackSize!)}Ex`
            : `개당 ${Math.max(1, Math.round(itemSpecialty.unitEx))}Ex`
        : undefined;
      return {
        currency: curr,
        estEx: totalEx,
        valueTier: classifyQuickValueTier(totalEx, divineRate),
        isExchangeInstant: true,
        sourceBadgeKo: itemSpecialty.sourceLabelKo ?? '화폐 거래소 즉시 시세',
        unitSubText,
        mainNum: val,
        fastSellNum: val,
        mainText: formatCompactNumberKo(val),
        fastSellText: formatCompactNumberKo(val),
        fastSellChipLabel,
        rangeMin: rangeMinVal !== null ? formatCompactNumberKo(rangeMinVal) : null,
        rangeMax: rangeMaxVal !== null ? formatCompactNumberKo(rangeMaxVal) : null,
        count: itemSpecialty.tradedVolume ?? 0,
        confidence: itemSpecialty.isLiveQuote ? ('usable' as const) : ('caution' as const),
        confidenceReasonsKo: itemSpecialty.isLiveQuote
          ? ['화폐 거래소(알바/poe.ninja) 즉시 단가 · Trade2 API 미소모 (Enter로 일반 매물도 조회 가능)']
          : ['오프라인 참고 시세입니다. 실시간 시세를 갱신하거나 Enter로 거래소 실매물을 조회하세요.'],
        fastSellNote: unitSaleNote,
        fairSellNote: unitSaleNote,
        copyLine: `${myItemView?.name ?? itemSpecialty.subKindKo} 즉시 시세 ≈ ${val} ${asDiv ? 'Div' : 'Ex'}${hasStack ? ` (${itemSpecialty.stackSize}개 합계)` : ''}`,
      };
    }

    if (uniqueRefEx !== null && uniqueRefEx > 0) {
      const asDiv = currencyMode === 'divine' && uniqueRefEx >= divineRate * 0.7;
      const val = asDiv ? Math.round((uniqueRefEx / divineRate) * 10) / 10 : Math.round(uniqueRefEx);
      const curr = asDiv ? ('divine' as const) : ('exalted' as const);
      return {
        currency: curr,
        estEx: uniqueRefEx,
        valueTier: classifyQuickValueTier(uniqueRefEx, divineRate),
        isExchangeInstant: false,
        sourceBadgeKo: '고유 스냅샷 참고',
        unitSubText: asDiv ? `≈ ${formatCompactNumberKo(Math.round(uniqueRefEx))} Ex` : null,
        mainNum: val,
        fastSellNum: val,
        mainText: formatCompactNumberKo(val),
        fastSellText: formatCompactNumberKo(val),
        rangeMin: null,
        rangeMax: null,
        count: 0,
        confidence: 'caution' as const,
        confidenceReasonsKo: ['스냅샷 참고 시세입니다. 롤 수치에 따라 실시간 매물을 확인하세요.'],
        fastSellNote: buildPoeStashPriceNote(val, curr),
        fairSellNote: buildPoeStashPriceNote(val, curr),
        copyLine: `${myItemView?.name ?? '고유 아이템'} 참고 시세 ≈ ${val} ${asDiv ? 'Div' : 'Ex'}`,
      };
    }

    return null;
  }, [
    visibleListings,
    listingsAreSample,
    store.selectedLeague,
    currencyMode,
    divineRate,
    itemSpecialty,
    uniqueRefEx,
    myItemView?.name,
  ]);

  // Keep recent history price chips up-to-date for instant Exchange quotes & Unique snapshots too
  useEffect(() => {
    if (!rawText.trim() || rawText.trim().length <= 8 || listingsAreSample || !priceHero || priceHero.estEx <= 0) {
      return;
    }
    const label =
      priceHero.currency === 'divine'
        ? `${priceHero.mainText} Div`
        : `${priceHero.mainText} Ex`;
    setHistory(updateAppraisalHistoryEstimate(rawText, label, priceHero.estEx));
  }, [rawText, listingsAreSample, priceHero]);

  const topHistoryId = useMemo(() => {
    const priced = history.slice(0, 6).filter((h) => typeof h.lastEstimatedEx === 'number' && h.lastEstimatedEx > 0);
    if (priced.length < 2) return null;
    let best = priced[0];
    for (const item of priced.slice(1)) {
      if ((item.lastEstimatedEx ?? 0) > (best.lastEstimatedEx ?? 0)) best = item;
    }
    return best.id;
  }, [history]);

  const tributeEfficiency = useMemo(() => {
    const cost = Number(tributeCostInput.replace(/,/g, '').trim());
    if (!priceHero || !Number.isFinite(cost) || cost <= 0) return null;
    return computeRitualTributeEfficiency(priceHero.estEx, cost);
  }, [priceHero, tributeCostInput]);

  const handleCopyPrice = useCallback(
    async (kind: 'summary' | 'fast' | 'fair') => {
      if (!priceHero) return;
      const text =
        kind === 'fast' ? priceHero.fastSellNote : kind === 'fair' ? priceHero.fairSellNote : priceHero.copyLine;
      const ok = await writeClipboard(text);
      if (ok) {
        setCopiedPrice(kind);
        window.setTimeout(() => setCopiedPrice((cur) => (cur === kind ? null : cur)), 1800);
      }
    },
    [priceHero],
  );

  // Overlay-only focused keyboard navigation (GGG ToS 3.30.0: in-window only, zero global hooks)
  // Esc hide, Up/Down step listings, Enter search, R force refresh, C copy ~b/o, W copy whisper, S/A/D presets, 1/2/3 tabs
  useEffect(() => {
    if (typeof window === 'undefined' || mode !== 'overlay') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const inEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (rawDrawerOpen) {
          e.preventDefault();
          setRawDrawerOpen(false);
          return;
        }
        if (onRequestClose && !inEditable) {
          e.preventDefault();
          onRequestClose();
        }
        return;
      }

      if (inEditable) return;

      if (e.key === '1') {
        e.preventDefault();
        setActiveTab('market');
        return;
      }
      if (e.key === '2') {
        e.preventDefault();
        setActiveTab('craft');
        return;
      }
      if (e.key === '3') {
        e.preventDefault();
        setActiveTab('build');
        return;
      }
      const lowerKey = e.key.toLowerCase();
      if (lowerKey === 'r' && activeTab === 'market' && draft && !searching && !rateLimit.inCooldown) {
        e.preventDefault();
        void handleLiveSearch({ bypassCache: true });
        return;
      }
      if (lowerKey === 'c' && activeTab === 'market' && priceHero) {
        e.preventDefault();
        void handleCopyPrice('fast');
        return;
      }
      if (lowerKey === 'w' && activeTab === 'market' && selectedListing?.whisper) {
        e.preventDefault();
        const listingId = selectedListing.id;
        void writeClipboard(selectedListing.whisper).then((ok) => {
          if (ok) {
            setCopiedWhisperId(listingId);
            window.setTimeout(() => {
              setCopiedWhisperId((cur) => (cur === listingId ? null : cur));
            }, 1800);
          }
        });
        return;
      }
      if ((lowerKey === 's' || lowerKey === 'a' || lowerKey === 'd') && draft && allowLeftFilterEdits) {
        e.preventDefault();
        const preset: ModFilterPresetMode = lowerKey === 's' ? 'smart' : lowerKey === 'a' ? 'all' : 'none';
        setDraft((prev) => (prev ? applySmartModPreset(prev, preset, 3) : prev));
        return;
      }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && activeTab === 'market' && visibleListings.length > 0) {
        e.preventDefault();
        const curIdx = visibleListings.findIndex((l) => l.id === (selectedListing?.id ?? ''));
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx =
          curIdx < 0 ? 0 : (curIdx + delta + visibleListings.length) % visibleListings.length;
        setHoveredListingId(null);
        setSelectedListingId(visibleListings[nextIdx].id);
        setCompareTarget('listing');
        return;
      }
      if (e.key === 'Enter' && activeTab === 'market' && draft && !searching && !rateLimit.inCooldown) {
        if (target?.closest('button, a, summary, [role="button"], [role="tab"]')) return;
        e.preventDefault();
        void handleLiveSearch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab,
    allowLeftFilterEdits,
    draft,
    handleCopyPrice,
    handleLiveSearch,
    mode,
    onRequestClose,
    priceHero,
    rateLimit.inCooldown,
    rawDrawerOpen,
    searching,
    selectedListing?.id,
    selectedListing?.whisper,
    setActiveTab,
    visibleListings,
  ]);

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

  // GGG ToS 3.30.0 Compliant: explicit focused Cmd+V / Ctrl+V inside the overlay window
  // bridges macOS WKWebView NonactivatingPanel where DOM `paste` does not fire on non-editable divs.
  const handleRootKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.repeat || e.defaultPrevented || !store.isDesktop) return;
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      void handleClipboardPasteClick();
    }
  };

  return (
    <div
      className={`iao-root is-${mode} is-layout-${layoutMode}`}
      tabIndex={-1}
      onKeyDown={handleRootKeyDown}
      onPaste={(e) => {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
        const pasted = e.clipboardData?.getData('text/plain')?.trim() ?? '';
        if (pasted.length > 10) {
          e.preventDefault();
          applyExplicitPaste(pasted);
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
            title={
              autoSearchOnPaste && store.isDesktop
                ? '클립보드 아이템을 읽어오고 바로 실시간 시세를 조회합니다'
                : '클립보드에서 Ctrl+C한 아이템을 읽어옵니다'
            }
            onClick={() => void handleClipboardPasteClick()}
          >
            <ClipboardPaste size={12} />
            {mode === 'embedded' ? '클립보드 감정' : '붙여넣기'}
          </button>
          <button
            type="button"
            className={`iao-mini-btn ${autoSearchOnPaste ? 'active' : ''}`}
            aria-pressed={autoSearchOnPaste}
            title={`켜두면 데스크톱 앱에서 붙여넣기(${pasteKeyLabel} / 버튼) 직후 추가 클릭 없이 즉시 시세를 조회합니다`}
            onClick={() => setAutoSearchOnPaste(!autoSearchOnPaste)}
          >
            <Zap size={11} />
            즉시조회
          </button>
          {autoSearchOnPaste && (
            <button
              type="button"
              className={`iao-mini-btn ${exchangeInstantFirst ? 'active' : ''}`}
              aria-pressed={exchangeInstantFirst}
              title="켜두면 징조·화폐·초대장·파편은 화폐 거래소 실시간 단가를 0ms로 표시하고 Trade2 API 쿼터를 아낍니다 (Enter로 실매물도 조회 가능)"
              onClick={() => setExchangeInstantFirst(!exchangeInstantFirst)}
            >
              <Coins size={11} />
              환전즉시
            </button>
          )}
          <select
            className={`iao-mini-select ${myItemView ? 'is-compact-sample' : ''}`}
            aria-label="제작 가이드 체험 샘플"
            value=""
            onChange={(e) => {
              if (e.target.value) handleLoadSampleScenario(e.target.value);
            }}
          >
            <option value="" disabled>
              {myItemView ? '샘플…' : '샘플 아이템 불러오기...'}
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
          {history.length >= 2 && (
            <div className="iao-history-strip" aria-label="최근 감정 기록">
              <History size={11} style={{ color: 'var(--iao-text-muted)', flexShrink: 0 }} aria-hidden="true" />
              {history.slice(0, 6).map((item) => {
                const isCurrent = item.rawText.trim() === rawText.trim();
                const isTopValue = topHistoryId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`iao-history-chip ${isCurrent ? 'active' : ''} ${isTopValue ? 'is-top-value' : ''}`}
                    title={`${item.name}${item.baseType && item.baseType !== item.name ? ` (${item.baseType})` : ''}${item.lastEstimatedText ? ` · 최근 추정 ${item.lastEstimatedText}` : ''}${isTopValue ? ' · 최근 스캔 최고가' : ''}`}
                    onClick={() => onRawTextChange(item.rawText)}
                  >
                    {isTopValue && <Star size={9} fill="currentColor" style={{ flexShrink: 0 }} aria-hidden="true" />}
                    <span className="iao-history-name">{item.name}</span>
                    {item.lastEstimatedText && <span className="iao-history-price">{item.lastEstimatedText}</span>}
                  </button>
                );
              })}
              <button
                type="button"
                className="iao-tiny-icon-btn"
                style={{ width: 20, height: 20 }}
                aria-label="최근 감정 기록 비우기"
                title="최근 감정 기록 비우기"
                onClick={() => {
                  clearAppraisalHistory();
                  setHistory([]);
                }}
              >
                <X size={10} />
              </button>
            </div>
          )}
          {rateLimit.minRemaining !== null && (
            <span
              className={`iao-quota-pill ${rateLimit.nearLimit ? 'is-warn' : ''}`}
              title="공식 거래소 API 남은 호출 여유"
            >
              API {rateLimit.minRemaining}
            </span>
          )}
          <select
            className="iao-mini-select"
            aria-label="감정 거래소 서버"
            style={{ maxWidth: 112 }}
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
              인게임에서 아이템에 마우스를 올리고 <code>Ctrl+C</code> → 여기에 <code>{pasteKeyLabel}</code> (한국어·영문 지원)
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
            onPaste={() => {
              rawTypingRef.current = false;
            }}
            onChange={(e) => {
              rawTypingRef.current = true;
              onRawTextChange(e.target.value);
            }}
            onBlur={() => {
              if (!rawTypingRef.current) return;
              rawTypingRef.current = false;
              if (historyDebounceRef.current !== null && typeof window !== 'undefined') {
                window.clearTimeout(historyDebounceRef.current);
                historyDebounceRef.current = null;
              }
              if (draft && rawText.trim().length > 8) {
                setHistory(
                  recordAppraisalHistory({
                    name: draft.itemName || draft.baseType || '아이템',
                    baseType: draft.baseType,
                    rarity: draft.rarity,
                    rawText,
                  }),
                );
              }
            }}
          />
        </div>
      )}

      {/* Same-Base Craft Progress Detected Quick Diff Banner */}
      {sameBaseCraftUpdate && !craftDiffPromptDismissed && effectiveCompareTarget !== 'craft_diff' && (
        <div className="iao-craft-diff-banner" role="status">
          <span>
            <GitCompare size={12} style={{ verticalAlign: -2, marginRight: 5 }} />
            같은 베이스(<strong>{myItemView?.baseType}</strong>)의 새 상태가 감지되었습니다.
          </span>
          <div style={{ display: 'inline-flex', gap: 5 }}>
            <button
              type="button"
              className="iao-mini-btn is-primary"
              style={{ height: 22, fontSize: 11 }}
              onClick={() => setCompareTarget('craft_diff')}
            >
              제작 전후 1:1 비교 보기
            </button>
            <button
              type="button"
              className="iao-tiny-icon-btn"
              style={{ width: 22, height: 22 }}
              aria-label="제작 비교 안내 닫기"
              onClick={() => setCraftDiffPromptDismissed(true)}
            >
              <X size={11} />
            </button>
          </div>
        </div>
      )}

      {/* Empty State vs Main Split Workspace */}
      {!myItemView || !leftColumnItem || !aligned ? (
        <div style={{ padding: mode === 'overlay' ? 10 : 0 }}>
          <div className="iao-empty-stage">
            <strong style={{ fontSize: 14 }}>아이템을 복사(Ctrl+C)해 붙여넣거나 샘플을 선택하세요</strong>
            <span style={{ fontSize: 12, color: 'var(--iao-text-sec)', maxWidth: 460 }}>
              오버레이 어디서나 <code>{pasteKeyLabel}</code> 또는 <strong>붙여넣기</strong> 버튼을 누르면 징조·화폐·초대장은 즉시 단가로, 장비·고유·서판은 실시간 매물 1:1 비교로 바로 확인합니다.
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
          {/* Compact-mode sticky 1-line price & paste/search header so 480px side-overlay never hides paste or price */}
          {layoutMode === 'compact' && (
            <div className="iao-compact-quickbar" aria-label="컴팩트 빠른 시세 요약">
              <div className="iao-compact-quickbar-left">
                <strong className={`iao-compact-item-name rarity-${myItemView.rarity}`}>{myItemView.name}</strong>
                {priceHero ? (
                  <span className="iao-compact-price-pill">
                    ≈ {priceHero.mainText}
                    <CurrencyOrbIcon kind={priceHero.currency} size={12} />
                  </span>
                ) : (
                  <span className="iao-compact-filter-pill">필터 {activeFilterCount}개</span>
                )}
              </div>
              <div className="iao-compact-quickbar-right">
                <button
                  type="button"
                  className="iao-mini-btn is-primary"
                  style={{ height: 24, fontSize: 11 }}
                  title={`클립보드에서 다음 아이템 바로 붙여넣기 (${pasteKeyLabel})`}
                  onClick={() => void handleClipboardPasteClick()}
                >
                  <ClipboardPaste size={11} />
                  붙여넣기
                </button>
                <button
                  type="button"
                  className={`iao-mini-btn ${filtersDirty ? 'is-dirty' : ''}`}
                  style={{ height: 24, fontSize: 11 }}
                  disabled={!draft || searching || rateLimit.inCooldown}
                  onClick={() => {
                    setActiveTab('market');
                    void handleLiveSearch();
                  }}
                >
                  <Search size={11} />
                  {searching ? '조회 중' : filtersDirty ? '재검색' : '검색'}
                </button>
                <button
                  type="button"
                  className="iao-mini-btn"
                  style={{ height: 24, fontSize: 11 }}
                  aria-expanded={!compactModsCollapsed}
                  onClick={() => setCompactModsCollapsed((c) => !c)}
                >
                  {compactModsCollapsed ? `옵션 (${activeFilterCount})` : '접기'}
                </button>
              </div>
            </div>
          )}

          {/* LEFT: Side-by-Side Item Tooltip Comparison */}
          {!(layoutMode === 'compact' && compactModsCollapsed) && (
          <section className="iao-compare-card" aria-label="내 아이템과 검색된 매물 비교">
            {/* Compare Target Switcher Strip when Equipped Gear or Craft Diff is available */}
            {(equippedItemView || prevItemView) && (
              <div className="iao-compare-mode-bar" role="group" aria-label="1:1 비교 대상 선택">
                <span className="iao-compare-mode-label">
                  <ArrowLeftRight size={11} />
                  비교 모드
                </span>
                <div className="iao-seg-toggle">
                  <button
                    type="button"
                    className={`iao-seg-btn ${effectiveCompareTarget === 'listing' ? 'active' : ''}`}
                    onClick={() => setCompareTarget('listing')}
                  >
                    검색 매물
                  </button>
                  {equippedItemView && (
                    <button
                      type="button"
                      className={`iao-seg-btn ${effectiveCompareTarget === 'equipped' ? 'active' : ''}`}
                      onClick={() => setCompareTarget('equipped')}
                    >
                      내 장착 장비
                    </button>
                  )}
                  {prevItemView && (
                    <button
                      type="button"
                      className={`iao-seg-btn ${effectiveCompareTarget === 'craft_diff' ? 'active' : ''}`}
                      onClick={() => setCompareTarget('craft_diff')}
                    >
                      제작 전후 Diff
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className={`iao-compare-head ${showDualColumns ? '' : 'is-single'}`}>
              <div className="iao-col-head">
                {effectiveCompareTarget === 'craft_diff'
                  ? '이전 상태'
                  : effectiveCompareTarget === 'equipped'
                    ? `현재 장착 (${GEAR_SLOT_LABELS_KO[effectiveSlotId]})`
                    : '내 아이템'}
              </div>
              {showDualColumns && effectiveCompareTarget === 'craft_diff' && (
                <div className="iao-col-head is-craft-diff">
                  <GitCompare size={13} aria-hidden="true" />
                  <span>방금 제작 결과</span>
                </div>
              )}
              {showDualColumns && effectiveCompareTarget === 'equipped' && (
                <div className="iao-col-head is-equipped">
                  <Swords size={13} aria-hidden="true" />
                  <span>감정 아이템 (비교)</span>
                </div>
              )}
              {showDualColumns && effectiveCompareTarget === 'listing' && displayedListing && displayedListingMetrics && (() => {
                const headerPrice = resolveListingPrimaryDisplay(
                  displayedListing,
                  displayedListingMetrics,
                  currencyMode,
                );
                return (
                  <div className={`iao-col-head is-listing ${isHoverPreviewing ? 'is-hover-preview' : ''}`}>
                    {isHoverPreviewing ? (
                      <Eye size={13} aria-hidden="true" />
                    ) : (
                      <Pin size={12} aria-hidden="true" />
                    )}
                    <span>{isHoverPreviewing ? '미리보기' : '검색된 매물'}</span>
                    <span className="iao-col-head-price">
                      <strong>{headerPrice.amountText}</strong>
                      {headerPrice.orb ? (
                        <CurrencyOrbIcon kind={headerPrice.orb} size={13} />
                      ) : (
                        <span style={{ fontSize: 11 }}>{localizeCraftCurrencyKo(headerPrice.currencySlug)}</span>
                      )}
                      {displayedListingMetrics.convertedEx !== null && (
                        <span className="iao-col-head-sub">
                          ≈ {formatCompactNumberKo(displayedListingMetrics.convertedEx)}
                          <CurrencyOrbIcon kind="exalted" size={11} />
                          {displayedListingMetrics.convertedChaos !== null && (
                            <>
                              {' · '}
                              {formatCompactNumberKo(displayedListingMetrics.convertedChaos)}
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

            {/* Item Name & Base Header (Clickable Base Filter on Left Column, including 1-line Normal bases & Tablets) */}
            <div className={`iao-item-titles ${showDualColumns ? '' : 'is-single'}`}>
              <div className="iao-item-title-cell">
                <div className={`iao-item-name rarity-${leftColumnItem.rarity}`}>{leftColumnItem.name}</div>
                {leftColumnItem.baseType && leftColumnItem.baseType !== leftColumnItem.name ? (
                  allowLeftFilterEdits && draft && draft.rarity !== 'Unique' ? (
                    <button
                      type="button"
                      className={`iao-base-filter-btn ${draft.matchByBaseType ? 'active' : ''}`}
                      aria-pressed={draft.matchByBaseType}
                      title="클릭해 같은 베이스 아이템만 검색하도록 고정"
                      onClick={() => handleTogglePropertyFilter('baseType')}
                    >
                      {draft.baseType || leftColumnItem.baseType}
                      {draft.matchByBaseType && <span className="iao-micro-tag">고정</span>}
                    </button>
                  ) : (
                    <div className="iao-item-base">{leftColumnItem.baseType}</div>
                  )
                ) : (
                  allowLeftFilterEdits &&
                  draft &&
                  draft.baseType &&
                  draft.rarity !== 'Unique' &&
                  draft.specialtyKind !== 'currency' &&
                  draft.specialtyKind !== 'fragment' &&
                  draft.specialtyKind !== 'gem' && (
                    <button
                      type="button"
                      className={`iao-base-filter-btn ${draft.matchByBaseType ? 'active' : ''}`}
                      aria-pressed={draft.matchByBaseType}
                      title="클릭해 같은 베이스(일반/서판)만 검색하도록 고정·해제"
                      onClick={() => handleTogglePropertyFilter('baseType')}
                    >
                      베이스: {draft.baseType}
                      {draft.matchByBaseType && <span className="iao-micro-tag">고정</span>}
                    </button>
                  )
                )}
              </div>
              {showDualColumns && rightColumnItem && (
                <div className="iao-item-title-cell">
                  <div className={`iao-item-name rarity-${rightColumnItem.rarity}`}>{rightColumnItem.name}</div>
                  {rightColumnItem.baseType && rightColumnItem.baseType !== rightColumnItem.name && (
                    <div className="iao-item-base">{rightColumnItem.baseType}</div>
                  )}
                </div>
              )}
            </div>

            {/* Scrollable Middle: Core Properties + Implicits + Mods + Open Slots (keeps header & filter footer pinned) */}
            <div className="iao-compare-scroll">
            {/* Core Aligned Properties (Clickable Equipment / DPS / iLv / Socket Filters) */}
            {aligned.properties.length > 0 && (
              <div className="iao-props-section">
                {aligned.properties.map((prop) => {
                  const propFilter = allowLeftFilterEdits ? resolvePropertyFilterState(draft, prop.key) : null;
                  const propClickable = Boolean(propFilter && prop.leftText);
                  return (
                    <div key={prop.key} className={`iao-prop-row ${showDualColumns ? '' : 'is-single'}`}>
                      <div
                        className={`iao-prop-cell ${propClickable ? 'is-clickable' : ''} ${propFilter?.enabled ? 'is-filter-active' : ''}`}
                        role={propClickable ? 'button' : undefined}
                        tabIndex={propClickable ? 0 : undefined}
                        aria-pressed={propClickable ? propFilter!.enabled : undefined}
                        title={
                          propClickable
                            ? propFilter!.enabled
                              ? `${prop.labelKo} 필터 해제`
                              : `클릭해 ${prop.labelKo} ${propFilter!.minLabel} 검색 필터 추가`
                            : undefined
                        }
                        onClick={() => propClickable && handleTogglePropertyFilter(propFilter!.filterKey)}
                        onKeyDown={(e) => {
                          if (propClickable && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            e.stopPropagation();
                            handleTogglePropertyFilter(propFilter!.filterKey);
                          }
                        }}
                      >
                        <span className="iao-prop-label">{prop.labelKo}:</span>
                        <span className="iao-prop-val">{prop.leftText ?? '—'}</span>
                        {propFilter?.enabled && <span className="iao-prop-filter-pill">{propFilter.minLabel}</span>}
                      </div>
                      {showDualColumns && (
                        <div className="iao-prop-cell">
                          <span className="iao-prop-label">{prop.labelKo}:</span>
                          <span
                            className={`iao-prop-val ${
                              prop.delta !== null && prop.delta > 0 && prop.key !== 'reqLevel'
                                ? 'is-better'
                                : prop.delta !== null && prop.delta < 0 && prop.key !== 'reqLevel'
                                  ? 'is-worse'
                                  : ''
                            }`}
                          >
                            {prop.rightText ?? '—'}
                          </span>
                          {prop.delta !== null && prop.delta !== 0 && prop.key !== 'reqLevel' && (
                            <span className={`iao-delta-chip ${prop.delta > 0 ? 'is-pos' : 'is-neg'}`}>
                              {prop.delta > 0 ? '+' : ''}
                              {prop.delta.toLocaleString('ko-KR')}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Implicits (Clickable when matched in Trade2 query) */}
            {aligned.implicits.length > 0 && (
              <div className="iao-implicits-section">
                {aligned.implicits.map((imp) => {
                  const impClickable = Boolean(allowLeftFilterEdits && imp.leftText && imp.draftModId);
                  return (
                    <div
                      key={imp.key}
                      className={`iao-implicit-row ${showDualColumns ? '' : 'is-single'} ${imp.filterEnabled ? 'is-highlighted' : ''}`}
                    >
                      <div
                        className={`iao-implicit-cell ${imp.leftText ? 'has-text' : ''} ${impClickable ? 'is-clickable' : ''}`}
                        role={impClickable ? 'button' : undefined}
                        tabIndex={impClickable ? 0 : undefined}
                        aria-pressed={impClickable ? imp.filterEnabled : undefined}
                        title={
                          impClickable
                            ? imp.filterEnabled
                              ? '고정 속성 필터 활성 · 클릭해 해제'
                              : '클릭해 고정 속성 검색 필터 추가'
                            : undefined
                        }
                        onClick={() => impClickable && toggleModFilter(imp.draftModId)}
                        onKeyDown={(e) => {
                          if (impClickable && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            e.stopPropagation();
                            toggleModFilter(imp.draftModId);
                          }
                        }}
                      >
                        <span>{imp.leftText ?? '—'}</span>
                        {impClickable && imp.filterEnabled && <span className="iao-micro-tag">필터</span>}
                      </div>
                      {showDualColumns && (
                        <div className={`iao-implicit-cell ${imp.rightText ? 'has-text' : ''}`}>
                          {imp.rightText ?? '—'}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Aligned Prefix / Suffix / Rune Mod Rows with Inline Min/Max, Delta, Roll Bar & Tier Hierarchy */}
            <div className="iao-mods-section" role="list" aria-label="아이템 옵션 및 티어 비교">
              {aligned.mods.map((row) => {
                const leftMod = row.left;
                const rightMod = row.right;
                const leftClickable = Boolean(allowLeftFilterEdits && leftMod && row.draftModId);
                const leftTitleParts: string[] = [];
                if (leftMod?.tierRangeText) leftTitleParts.push(`티어 범위 [${leftMod.tierRangeText}]`);
                if (leftMod?.rollPercent !== null && leftMod?.rollPercent !== undefined) {
                  leftTitleParts.push(`롤 ${leftMod.rollPercent}%`);
                }
                if (leftClickable) {
                  leftTitleParts.push(row.filterEnabled ? '클릭해 필터 제외 (입력창 휠로 수치 증감)' : '클릭해 필터 포함');
                } else if (allowLeftFilterEdits && leftMod && !leftMod.isRune && !row.draftModId) {
                  leftTitleParts.push('거래소 스탯 ID 미매칭 옵션');
                }
                const rightTitleParts: string[] = [];
                if (rightMod?.tierRangeText) rightTitleParts.push(`티어 범위 [${rightMod.tierRangeText}]`);
                if (rightMod?.rollPercent !== null && rightMod?.rollPercent !== undefined) {
                  rightTitleParts.push(`롤 ${rightMod.rollPercent}%`);
                }
                const tierWeightClass = (tier: number | null | undefined, isTrueT1?: boolean) =>
                  isTrueT1 || tier === 1 ? 'is-t1' : tier === 2 ? 'is-t2' : tier && tier >= 5 ? 'is-t-low' : '';

                return (
                  <div
                    key={row.key}
                    role="listitem"
                    className={`iao-mod-row ${showDualColumns ? '' : 'is-single'} ${
                      effectiveCompareTarget === 'craft_diff' ? `is-diff-${row.diffStatus}` : ''
                    }`}
                  >
                    {leftMod ? (
                      <div
                        className={`iao-mod-cell ${row.filterEnabled ? 'is-highlighted' : ''} ${leftClickable ? 'is-clickable' : ''}`}
                        role={leftClickable ? 'button' : undefined}
                        tabIndex={leftClickable ? 0 : undefined}
                        aria-pressed={leftClickable ? row.filterEnabled : undefined}
                        title={leftTitleParts.length > 0 ? leftTitleParts.join(' · ') : undefined}
                        onClick={() => leftClickable && toggleModFilter(row.draftModId)}
                        onKeyDown={(e) => {
                          if (leftClickable && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            e.stopPropagation();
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
                          } ${tierWeightClass(leftMod.tier, leftMod.isTrueT1)}`}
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
                          {leftMod.tierRangeText && (
                            <span className="iao-tier-range-hint">[{leftMod.tierRangeText}]</span>
                          )}
                          {leftMod.isFractured && <span className="iao-mod-tag-inline is-fractured">분열된</span>}
                          {leftMod.isDesecrated && <span className="iao-mod-tag-inline is-desecrated">훼손된</span>}
                          {leftMod.isCrafted && <span className="iao-mod-tag-inline is-crafted">제작된</span>}
                        </span>
                        {allowLeftFilterEdits && row.filterEnabled && row.draftModId ? (
                          <span
                            className="iao-bound-editors"
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                          >
                            <span className="iao-bound-op" aria-hidden="true">
                              ≥
                            </span>
                            <input
                              type="number"
                              className="iao-bound-input"
                              aria-label={`${leftMod.text} 최소값`}
                              title="마우스 휠 ±1 (Shift+휠 ±5)"
                              value={row.filterMinValue ?? ''}
                              placeholder="최소"
                              onWheel={(e) =>
                                handleModBoundWheel(row.draftModId!, 'minValue', row.filterMinValue, leftMod.primaryValue, e)
                              }
                              onChange={(e) => handleModBoundChange(row.draftModId!, 'minValue', e.target.value)}
                            />
                            <input
                              type="number"
                              className={`iao-bound-input is-max ${row.filterMaxValue !== null ? 'has-value' : ''}`}
                              aria-label={`${leftMod.text} 최대값`}
                              title="상한값 (마우스 휠 ±1)"
                              value={row.filterMaxValue ?? ''}
                              placeholder="상한"
                              onWheel={(e) =>
                                handleModBoundWheel(row.draftModId!, 'maxValue', row.filterMaxValue, leftMod.primaryValue, e)
                              }
                              onChange={(e) => handleModBoundChange(row.draftModId!, 'maxValue', e.target.value)}
                            />
                          </span>
                        ) : effectiveCompareTarget === 'craft_diff' && row.diffStatus === 'removed' ? (
                          <span className="iao-diff-pill is-removed">- 제거</span>
                        ) : (
                          <span />
                        )}
                        {leftMod.rollPercent !== null && (
                          <span className="iao-roll-microtrack" aria-hidden="true">
                            <span
                              className={`iao-roll-microfill ${leftMod.rollPercent >= 80 ? 'is-high' : leftMod.rollPercent <= 30 ? 'is-low' : ''}`}
                              style={{ width: `${Math.max(6, leftMod.rollPercent)}%` }}
                            />
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="iao-mod-cell is-empty">—</div>
                    )}

                    {showDualColumns &&
                      (rightMod ? (
                        <div
                          className={`iao-mod-cell ${row.filterEnabled ? 'is-highlighted' : ''}`}
                          title={rightTitleParts.length > 0 ? rightTitleParts.join(' · ') : undefined}
                        >
                          <span
                            className={`iao-tier-pill ${
                              rightMod.side === 'Prefix'
                                ? 'is-prefix'
                                : rightMod.side === 'Suffix'
                                  ? 'is-suffix'
                                  : 'is-placeholder'
                            } ${tierWeightClass(rightMod.tier, rightMod.isTrueT1)}`}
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
                            {rightMod.tierRangeText && (
                              <span className="iao-tier-range-hint">[{rightMod.tierRangeText}]</span>
                            )}
                            {rightMod.isFractured && <span className="iao-mod-tag-inline is-fractured">분열된</span>}
                            {rightMod.isDesecrated && <span className="iao-mod-tag-inline is-desecrated">훼손된</span>}
                            {rightMod.isCrafted && <span className="iao-mod-tag-inline is-crafted">제작된</span>}
                          </span>
                          {effectiveCompareTarget === 'craft_diff' && row.diffStatus === 'added' ? (
                            <span className="iao-diff-pill is-added">+ 신규</span>
                          ) : row.deltaLabel ? (
                            <span
                              className={`iao-delta-chip ${
                                row.valueDelta !== null && row.valueDelta > 0 ? 'is-pos' : 'is-neg'
                              }`}
                            >
                              {row.deltaLabel}
                            </span>
                          ) : (
                            <span />
                          )}
                        </div>
                      ) : (
                        <div className="iao-mod-cell is-empty">—</div>
                      ))}
                  </div>
                );
              })}

              {/* Open Affix Ghost Slots -> 1-click jump to Craft Guide Catalog */}
              {allowLeftFilterEdits &&
                itemSpecialty.kind === 'equipment' &&
                inspectedCraft &&
                inspectedCraft.rarity !== 'Unique' &&
                (inspectedCraft.openPrefixes > 0 || inspectedCraft.openSuffixes > 0) && (
                  <div className="iao-open-slots-strip" aria-label="빈 옵션 칸 목표 추가">
                    {inspectedCraft.openPrefixes > 0 && (
                      <button
                        type="button"
                        className="iao-open-slot-btn is-prefix"
                        onClick={() => handleJumpToOpenAffixCatalog('Prefix')}
                      >
                        <Plus size={11} />
                        빈 접두어 {inspectedCraft.openPrefixes}칸 · 클릭해 목표 추가
                      </button>
                    )}
                    {inspectedCraft.openSuffixes > 0 && (
                      <button
                        type="button"
                        className="iao-open-slot-btn is-suffix"
                        onClick={() => handleJumpToOpenAffixCatalog('Suffix')}
                      >
                        <Plus size={11} />
                        빈 접미어 {inspectedCraft.openSuffixes}칸 · 클릭해 목표 추가
                      </button>
                    )}
                  </div>
                )}
            </div>
            </div>

            {/* Pinned Bottom Filter Bar: Pseudo Stat Strip + Presets + Roll-Margin */}
            {allowLeftFilterEdits && draft && draft.pseudoTotals.length > 0 && (
              <div className="iao-pseudo-strip" aria-label="합산(Pseudo) 필터">
                <span className="iao-pseudo-label">합산 필터</span>
                {draft.pseudoTotals.map((pseudo) => (
                  <button
                    key={pseudo.id}
                    type="button"
                    aria-pressed={pseudo.enabled}
                    className={`iao-pseudo-chip ${pseudo.enabled ? 'active' : ''}`}
                    title="클릭 시 개별 저항/능력치 옵션을 합산 조건으로 대체합니다"
                    onClick={() => handleTogglePseudoStat(pseudo.id)}
                  >
                    {pseudo.labelKo} ≥{pseudo.minValue}
                  </button>
                ))}
              </div>
            )}

            {/* Bottom Filter Presets & Roll-Margin Strip */}
            {allowLeftFilterEdits && draft && (
              <div className="iao-compare-footer">
                <div className="iao-preset-pills" role="group" aria-label="검색 필터 빠른 프리셋">
                  <button
                    type="button"
                    className="iao-margin-pill"
                    title="단축키 S · 장비 총방어/DPS + 핵심 옵션 자동 선택 (0건 방지)"
                    onClick={() => handleApplyFilterPreset('smart')}
                  >
                    핵심만
                  </button>
                  <button
                    type="button"
                    className="iao-margin-pill"
                    title="단축키 A · 매칭된 전체 옵션 선택"
                    onClick={() => handleApplyFilterPreset('all')}
                  >
                    전체
                  </button>
                  <button
                    type="button"
                    className="iao-margin-pill"
                    title="단축키 D · 모든 옵션 필터 해제"
                    onClick={() => handleApplyFilterPreset('none')}
                  >
                    해제
                  </button>
                  <span className="iao-active-filter-count" title="현재 활성화된 검색 조건 수">
                    {activeFilterCount}개
                  </span>
                </div>
                <div className="iao-margin-pills" role="group" aria-label="옵션 수치 허용 오차">
                  <span style={{ fontSize: 10.5, marginRight: 2 }}>오차</span>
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
          )}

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
                {/* Always-Visible 1-Line PoB2 Build Impact Banner (no tab-switching needed!) */}
                {itemSpecialty.kind === 'equipment' && (buildEvaluating || (buildDelta && !buildDelta.error)) && (
                  <div className="iao-pob-strip" role="status" aria-label="내 빌드 장착 영향 요약">
                    <span className="iao-pob-strip-left">
                      <Swords size={11} style={{ color: '#9ab0ff', flexShrink: 0 }} />
                      {buildEvaluating ? (
                        <span style={{ color: 'var(--iao-text-muted)' }}>PoB2 장착 효율 계산 중…</span>
                      ) : buildDelta ? (
                        <>
                          <span className="iao-pob-slot">{GEAR_SLOT_LABELS_KO[effectiveSlotId]}</span>
                          <span className={`num iao-pob-val ${buildDelta.dpsDeltaPct >= 0 ? 'is-pos' : 'is-neg'}`}>
                            DPS {fmtSigned(buildDelta.dpsDeltaPct)}%
                          </span>
                          <span className={`num iao-pob-val ${buildDelta.ehpDeltaPct >= 0 ? 'is-pos' : 'is-neg'}`}>
                            EHP {fmtSigned(buildDelta.ehpDeltaPct)}%
                          </span>
                          {verdict.verdict === 'equip_upgrade' && (
                            <span className="iao-pob-upgrade-pill">장착 업그레이드</span>
                          )}
                        </>
                      ) : null}
                    </span>
                    <button
                      type="button"
                      className="iao-pob-jump-btn"
                      onClick={() => {
                        if (equippedItemView) setCompareTarget('equipped');
                        else setActiveTab('build');
                      }}
                    >
                      {equippedItemView ? '장착 1:1 비교' : '빌드 상세'}
                    </button>
                  </div>
                )}

                {/* Item-Type Specialized Card: Waystone/Tablet Danger Check / Interactive Unique Roll Perfection / Currency & Gem */}
                {itemSpecialty.kind === 'waystone' && (
                  <div className="iao-specialty-card is-waystone" aria-label="경로석 위험 옵션 체크">
                    <div className="iao-specialty-head">
                      <span className="iao-eval-badge is-crimson">
                        <ShieldAlert size={11} />
                        {itemSpecialty.isTablet ? '선구자 서판 분석' : '경로석 위험 체크'}
                      </span>
                      <div className="iao-waystone-stats">
                        {itemSpecialty.tier !== null && <span className="iao-ws-pill">T{itemSpecialty.tier}</span>}
                        {itemSpecialty.remainingUses !== null && (
                          <span className="iao-ws-pill">남은 {itemSpecialty.remainingUses}회</span>
                        )}
                        {itemSpecialty.dropChancePct !== null && (
                          <span className="iao-ws-pill">드롭 +{itemSpecialty.dropChancePct}%</span>
                        )}
                        {itemSpecialty.quantityPct !== null && (
                          <span className="iao-ws-pill">수량 +{itemSpecialty.quantityPct}%</span>
                        )}
                        {itemSpecialty.rarityPct !== null && (
                          <span className="iao-ws-pill">희귀 +{itemSpecialty.rarityPct}%</span>
                        )}
                        {itemSpecialty.packSizePct !== null && (
                          <span className="iao-ws-pill">무리 +{itemSpecialty.packSizePct}%</span>
                        )}
                        {itemSpecialty.strategyTags
                          .filter((tag) => !(itemSpecialty.tier !== null && tag === `T${itemSpecialty.tier}`))
                          .map((tag) => (
                            <span key={tag} className="iao-ws-pill is-strat">
                              {tag}
                            </span>
                          ))}
                      </div>
                    </div>
                    <p className="iao-specialty-summary">{itemSpecialty.safeSummaryKo}</p>
                    {itemSpecialty.dangers.length > 0 && (
                      <div className="iao-danger-list">
                        {itemSpecialty.dangers.map((d, idx) => (
                          <div
                            key={`${d.tagKo}-${idx}`}
                            className={`iao-danger-row is-${d.severity} ${d.buildSpecific ? 'is-build-specific' : ''}`}
                            title={d.reasonKo}
                          >
                            <span className="iao-danger-tag">{d.tagKo}</span>
                            <span>{d.text}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {itemSpecialty.kind === 'unique' && (
                  <div className="iao-specialty-card is-unique" aria-label="고유 아이템 롤 완벽도">
                    <div className="iao-specialty-head">
                      <span className="iao-eval-badge is-unique">
                        <Sparkles size={11} />
                        고유 롤 분석
                      </span>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        {itemSpecialty.avgPerfectionPct !== null && (
                          <strong className="num" style={{ fontSize: 12, color: 'var(--iao-rare)' }}>
                            평균 롤 {itemSpecialty.avgPerfectionPct}%
                          </strong>
                        )}
                        <MiniTrendSparkline points={itemSpecialty.trendPoints} />
                      </div>
                    </div>
                    {itemSpecialty.rollEntries.length > 0 ? (
                      <div className="iao-unique-rolls">
                        {itemSpecialty.rollEntries.map((r, idx) => {
                          const matchedMod = draft?.mods.find(
                            (m) => m.matched && normalizeModAlignShape(m.text) === r.shape,
                          );
                          const rollClickable = Boolean(matchedMod);
                          const rollActive = Boolean(matchedMod?.enabled);
                          return (
                            <div
                              key={idx}
                              className={`iao-unique-roll-row ${rollClickable ? 'is-clickable' : ''} ${rollActive ? 'is-active' : ''}`}
                              role={rollClickable ? 'button' : undefined}
                              tabIndex={rollClickable ? 0 : undefined}
                              aria-pressed={rollClickable ? rollActive : undefined}
                              title={
                                rollClickable
                                  ? rollActive
                                    ? '고롤 필터 적용됨 · 클릭해 해제'
                                    : '클릭해 이 고롤 수치를 시세 검색 조건에 추가'
                                  : undefined
                              }
                              onClick={() => rollClickable && handleToggleUniqueRollFilter(r.shape, r.value)}
                              onKeyDown={(e) => {
                                if (rollClickable && (e.key === 'Enter' || e.key === ' ')) {
                                  e.preventDefault();
                                  handleToggleUniqueRollFilter(r.shape, r.value);
                                }
                              }}
                            >
                              <div className="iao-unique-roll-top">
                                <span>
                                  {r.text}
                                  {rollActive && <span className="iao-micro-tag" style={{ marginLeft: 5 }}>필터 ON</span>}
                                </span>
                                <span className="num">
                                  <strong>{r.value}</strong> [{r.min}–{r.max}] · {r.perfectionPct}%
                                </span>
                              </div>
                              <div className="iao-roll-track">
                                <div
                                  className={`iao-roll-fill ${r.perfectionPct >= 80 ? 'is-high' : r.perfectionPct <= 30 ? 'is-low' : ''}`}
                                  style={{ width: `${r.perfectionPct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="iao-specialty-summary">
                        게임에서 <code>Alt</code> 상세 복사 시 각 고유 옵션의 범위 대비 완벽도(%) 바가 표시됩니다.
                      </p>
                    )}
                  </div>
                )}

                {itemSpecialty.kind === 'currency_or_gem' && (
                  <div className="iao-specialty-card is-currency" aria-label="화폐 및 젬 빠른 단가">
                    <div className="iao-specialty-head">
                      <span className="iao-eval-badge">{itemSpecialty.subKindKo}</span>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {itemSpecialty.change24h !== null && itemSpecialty.change24h !== 0 && (
                          <span
                            className={`iao-delta-chip ${itemSpecialty.change24h > 0 ? 'is-pos' : 'is-neg'}`}
                            title="24시간 시세 변동률"
                          >
                            {itemSpecialty.change24h > 0 ? '+' : ''}
                            {itemSpecialty.change24h.toFixed(1)}%
                          </span>
                        )}
                        <MiniTrendSparkline points={itemSpecialty.trendPoints} />
                      </div>
                    </div>
                    <div className="iao-currency-grid">
                      {itemSpecialty.unitEx !== null && (
                        <div className="iao-currency-cell">
                          <small>{itemSpecialty.isLiveQuote ? '1개 실시간 시세' : '1개 참고 시세'}</small>
                          <strong className="num">{formatCompactNumberKo(itemSpecialty.unitEx)} Ex</strong>
                        </div>
                      )}
                      {itemSpecialty.perDivineCount !== null && (
                        <div className="iao-currency-cell">
                          <small>1 Div 환산</small>
                          <strong className="num">≈ {formatCompactNumberKo(itemSpecialty.perDivineCount)}개</strong>
                        </div>
                      )}
                      {itemSpecialty.stackSize !== null && (
                        <div className="iao-currency-cell">
                          <small>수량 ({itemSpecialty.stackSize}개)</small>
                          <strong className="num">
                            {itemSpecialty.stackEx !== null
                              ? `${formatCompactNumberKo(itemSpecialty.stackEx)} Ex${itemSpecialty.stackDiv !== null && itemSpecialty.stackDiv >= 0.5 ? ` (${itemSpecialty.stackDiv} Div)` : ''}`
                              : `${itemSpecialty.stackSize}개`}
                          </strong>
                        </div>
                      )}
                      {itemSpecialty.tradedVolume !== null && itemSpecialty.tradedVolume !== undefined && itemSpecialty.tradedVolume > 0 && (
                        <div className="iao-currency-cell">
                          <small>최근 1시간 거래량</small>
                          <strong className="num">{formatCompactNumberKo(itemSpecialty.tradedVolume)}개</strong>
                        </div>
                      )}
                      {itemSpecialty.gemLevel !== null && (
                        <div className="iao-currency-cell">
                          <small>젬 레벨 / 퀄리티</small>
                          <strong className="num">
                            Lv {itemSpecialty.gemLevel}
                            {itemSpecialty.gemQuality !== null ? ` · +${itemSpecialty.gemQuality}%` : ''}
                          </strong>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Unified Compact Appraisal Hero (Price + Quick-Sell ~b/o + Tier Score + Interactive Histogram) */}
                <div className="iao-hero-card">
                  {/* Top Strip: Price label + Quick Value Tier + Compact Tier Analysis Badge */}
                  <div className="iao-hero-header">
                    <span className="iao-hero-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span>
                        {listingsAreSample
                          ? '추정 가격 (예시 매물 기준)'
                          : priceHero?.sourceBadgeKo
                            ? priceHero.sourceBadgeKo
                            : '추정 가격'}
                      </span>
                      {priceHero?.valueTier && (
                        <span className={`iao-value-tier-pill tone-${priceHero.valueTier.tone}`}>
                          {priceHero.valueTier.labelKo}
                        </span>
                      )}
                    </span>
                    {affixEval && itemSpecialty.kind === 'equipment' && (
                      <button
                        type="button"
                        className="iao-tier-compact-pill"
                        aria-expanded={evalDetailOpen}
                        title="클릭해 티어 분석 정규분포 및 상세 근거 펼치기"
                        onClick={() => setEvalDetailOpen((o) => !o)}
                      >
                        <Sparkles size={10} style={{ color: '#9ab0ff' }} />
                        <span>티어 분석</span>
                        <span className="iao-stars" aria-label={`별 ${affixEval.stars}개`}>
                          {'★'.repeat(affixEval.stars)}
                        </span>
                        <strong className="num">{affixEval.score}점</strong>
                        <span className={`iao-grade-dot tone-${affixEval.gradeTone}`}>{affixEval.gradeLabelKo}</span>
                        {evalDetailOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                      </button>
                    )}
                  </div>

                  {/* Expandable Tier Breakdown Drawer (Bell Curve + Key Mods + Reasons) */}
                  {evalDetailOpen && affixEval && itemSpecialty.kind === 'equipment' && (
                    <div className="iao-eval-drawer">
                      <div className="iao-eval-center">
                        <AffixBellCurve position={affixEval.curvePosition} />
                        <div className="iao-eval-headline">
                          <div className="iao-eval-stars-row">
                            <span className="iao-stars">{'★'.repeat(affixEval.stars)}{'☆'.repeat(3 - affixEval.stars)}</span>
                            <span className="iao-eval-pct">{affixEval.percentileTextKo}</span>
                            <span className={`iao-grade-pill tone-${affixEval.gradeTone}`}>{affixEval.gradeLabelKo}</span>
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
                                <span style={{ fontSize: 10.5, color: 'var(--iao-text-muted)' }}>
                                  +{affixEval.extraKeyModCount}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      <ul className="iao-eval-breakdown">
                        {affixEval.breakdownLinesKo.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Main Price Figure + Quick-Sell PoE Stash ~b/o Chips */}
                  {priceHero ? (
                    <>
                      <div className="iao-price-main-row">
                        <div className="iao-price-hero-value">
                          <span>≈ {priceHero.mainText}</span>
                          <CurrencyOrbIcon kind={priceHero.currency} size={20} />
                        </div>
                        <div className="iao-quick-sell-chips">
                          <button
                            type="button"
                            className={`iao-sell-chip ${copiedPrice === 'fast' ? 'is-copied' : ''}`}
                            title={`단축키 C · 빠른 판매용 인게임 창고 메모 복사 (${priceHero.fastSellNote})`}
                            onClick={() => void handleCopyPrice('fast')}
                          >
                            {copiedPrice === 'fast' ? <Check size={10} /> : <Tag size={10} />}
                            {copiedPrice === 'fast'
                              ? '복사됨'
                              : (priceHero.fastSellChipLabel ??
                                `급처 ${priceHero.fastSellText}${priceHero.currency === 'divine' ? 'D' : 'Ex'}`)}
                          </button>
                          {priceHero.fairSellNote !== priceHero.fastSellNote && (
                            <button
                              type="button"
                              className={`iao-sell-chip ${copiedPrice === 'fair' ? 'is-copied' : ''}`}
                              title={`적정가 인게임 창고 메모 복사 (${priceHero.fairSellNote})`}
                              onClick={() => void handleCopyPrice('fair')}
                            >
                              {copiedPrice === 'fair' ? <Check size={10} /> : <Copy size={10} />}
                              {copiedPrice === 'fair'
                                ? '복사됨'
                                : `적정 ${priceHero.mainText}${priceHero.currency === 'divine' ? 'D' : 'Ex'}`}
                            </button>
                          )}
                          <button
                            type="button"
                            className="iao-tiny-icon-btn"
                            aria-label="추정 가격 복사"
                            title={copiedPrice === 'summary' ? '복사됨' : '추정 가격 요약 텍스트 복사'}
                            onClick={() => void handleCopyPrice('summary')}
                          >
                            {copiedPrice === 'summary' ? <Check size={11} /> : <Copy size={11} />}
                          </button>
                        </div>
                      </div>
                      <div className="iao-price-hero-meta">
                        {priceHero.unitSubText && <span className="num">{priceHero.unitSubText}</span>}
                        {priceHero.rangeMin && priceHero.rangeMax && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            범위 {priceHero.rangeMin}
                            <CurrencyOrbIcon kind={priceHero.currency} size={11} />– {priceHero.rangeMax}
                            <CurrencyOrbIcon kind={priceHero.currency} size={11} />
                          </span>
                        )}
                        {priceHero.count > 0 && (
                          <span>
                            {priceHero.isExchangeInstant ? `거래량 ${formatCompactNumberKo(priceHero.count)}` : `매물 ${priceHero.count}개`}
                          </span>
                        )}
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
                        <button
                          type="button"
                          className={`iao-tribute-toggle ${tributeCalcOpen ? 'active' : ''}`}
                          aria-pressed={tributeCalcOpen}
                          title="의식 제단 공물 비용을 입력해 1,000 공물당 엑잘 효율과 15% 유예 비용을 계산합니다"
                          onClick={() => setTributeCalcOpen((o) => !o)}
                        >
                          <Coins size={10} />
                          공물 효율
                        </button>
                        {inspectedCraft &&
                          inspectedCraft.rarity !== 'Unique' &&
                          (inspectedCraft.openPrefixes > 0 || inspectedCraft.openSuffixes > 0) && (
                            <button
                              type="button"
                              className="iao-craft-teaser-pill"
                              title="빈 옵션 칸이 있어 추가 제작 가능성이 있습니다 — 제작 가이드 열기"
                              onClick={() => setActiveTab('craft')}
                            >
                              <Hammer size={10} />
                              빈칸 {inspectedCraft.openPrefixes + inspectedCraft.openSuffixes} · 제작 가이드
                            </button>
                          )}
                      </div>
                      {tributeCalcOpen && (
                        <div className="iao-tribute-bar" aria-label="의식 공물 효율 계산기">
                          <label className="iao-tribute-input-wrap">
                            <span>공물</span>
                            <input
                              type="number"
                              min={1}
                              step={100}
                              className="iao-tribute-input mono"
                              aria-label="의식 제단 공물 비용"
                              placeholder="예: 4200"
                              value={tributeCostInput}
                              onChange={(e) => setTributeCostInput(e.target.value)}
                            />
                          </label>
                          {tributeEfficiency ? (
                            <div className="iao-tribute-result">
                              <strong className="num">{tributeEfficiency.exPer1kTribute} Ex / 1k</strong>
                              <span className="num">유예 ≈ {tributeEfficiency.deferCostEstimate.toLocaleString('ko-KR')}</span>
                              <span className={`iao-value-tier-pill tone-${tributeEfficiency.tone}`}>
                                {tributeEfficiency.verdictKo}
                              </span>
                            </div>
                          ) : (
                            <span style={{ fontSize: 10.5, color: 'var(--iao-text-muted)' }}>
                              제단 공물 입력 시 1k당 Ex·유예비 계산
                            </span>
                          )}
                        </div>
                      )}
                      {priceDistribution && (
                        <PriceHistogramStrip
                          dist={priceDistribution}
                          excludeOutliers={excludeOutliers}
                          onToggleExcludeOutliers={() => setExcludeOutliers(!excludeOutliers)}
                        />
                      )}
                      {priceHero.confidenceReasonsKo.length > 0 && (
                        <div className="iao-conf-reasons" role="note">
                          {priceHero.confidenceReasonsKo.slice(0, 1).map((reason, idx) => (
                            <span key={idx}>{reason}</span>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="iao-price-empty-hint">
                      <span>
                        {hasLiveSearched
                          ? '조건에 맞는 매물이 없어 가격을 산출할 수 없습니다. 아래 1클릭 완화로 바로 재검색하세요.'
                          : '아래 검색 버튼을 누르거나 Enter로 공식 거래소 실매물과 1:1 비교를 확인하세요.'}
                      </span>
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

                {/* Full-Width Smart Search CTA (Dirty-Filter Highlight + Active Filter Count) */}
                <div className="iao-search-row">
                  <button
                    type="button"
                    className={`iao-search-cta ${filtersDirty ? 'is-dirty' : ''}`}
                    disabled={!draft || searching || rateLimit.inCooldown}
                    aria-label="실시간 시세 검색"
                    onClick={() => void handleLiveSearch()}
                  >
                    {searching ? (
                      <>
                        <RefreshCw size={14} className="iao-spin" /> 조회 중…
                      </>
                    ) : rateLimit.inCooldown ? (
                      <>
                        <Clock size={14} /> 대기 ({rateLimit.cooldownRemainingSec}초)
                      </>
                    ) : filtersDirty ? (
                      <>
                        <RefreshCw size={14} /> 조건 변경됨 · 다시 검색
                        <span className="iao-cta-pill">필터 {activeFilterCount}</span>
                      </>
                    ) : (
                      <>
                        <Search size={14} />{' '}
                        {priceHero?.isExchangeInstant && !hasLiveSearched
                          ? '공식 거래소 실매물도 조회'
                          : '실시간 시세 검색'}
                        {activeFilterCount > 0 && <span className="iao-cta-pill">필터 {activeFilterCount}</span>}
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

                {/* Sparse Results (< 3) Quick-Relax 1-Line Strip */}
                {hasLiveSearched && visibleListings.length > 0 && visibleListings.length < 3 && !searching && relaxSteps.length > 0 && (
                  <div className="iao-sparse-relax-bar" role="status">
                    <span>표본 적음({visibleListings.length}건) · 넓히기:</span>
                    {relaxSteps.slice(0, 2).map((step) => (
                      <button
                        key={step.id}
                        type="button"
                        className="iao-relax-chip"
                        title={step.detailKo}
                        disabled={rateLimit.inCooldown}
                        onClick={() => handleRelaxAndSearch(step)}
                      >
                        {step.labelKo}
                      </button>
                    ))}
                  </div>
                )}

                {/* Option Premium Comparison (optional when real results loaded) */}
                {priceBand && !listingsAreSample && visibleListings.length > 0 && (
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

                {/* Results Header + Multi-Column Sortable Table / Expanded View */}
                {visibleListings.length > 0 && (
                  <>
                    <div className="iao-results-bar">
                      <span className="iao-results-title">
                        <strong>
                          {visibleListings.length}/{totalResultCount ?? visibleListings.length}
                        </strong>
                        <span>{listingsAreSample ? '비교 체험 매물' : `${realmHostLabel} 결과`}</span>
                        {listingsAreSample && <span className="iao-sample-badge">예시 매물</span>}
                        {filtersDirty && (
                          <span className="iao-stale-badge" title="필터가 변경되었습니다 — Enter로 최신 조건 재검색">
                            이전 조건
                          </span>
                        )}
                        {lastSearchWasCached && !listingsAreSample && (
                          <span className="iao-cache-badge" title="60초 캐시 결과 — R 또는 새로고침 시 최신 재조회">
                            캐시
                          </span>
                        )}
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
                          title="단축키 R · 캐시 우회하고 최신 시세 다시 조회"
                          disabled={searching || rateLimit.inCooldown}
                          onClick={() => void handleLiveSearch({ bypassCache: true })}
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
                                  className={`iao-th-sort ${sortBy === 'price' ? 'active' : ''}`}
                                  onClick={() => handleSortColumnClick('price')}
                                >
                                  가격 {sortBy === 'price' ? (sortAsc ? '↑' : '↓') : ''}
                                </button>
                              </th>
                              <th className="right">
                                <button
                                  type="button"
                                  className={`iao-th-sort ${sortBy === 'ilvl' ? 'active' : ''}`}
                                  onClick={() => handleSortColumnClick('ilvl')}
                                >
                                  iLvl {sortBy === 'ilvl' ? (sortAsc ? '↑' : '↓') : ''}
                                </button>
                              </th>
                              <th className="right">Q%</th>
                              <th className="right">
                                <button
                                  type="button"
                                  className={`iao-th-sort ${sortBy === 'primary' ? 'active' : ''}`}
                                  onClick={() => handleSortColumnClick('primary')}
                                >
                                  {primaryStatHeader} {sortBy === 'primary' ? (sortAsc ? '↑' : '↓') : ''}
                                </button>
                              </th>
                              <th className="right">
                                <button
                                  type="button"
                                  className={`iao-th-sort ${sortBy === 'age' ? 'active' : ''}`}
                                  onClick={() => handleSortColumnClick('age')}
                                >
                                  등록 {sortBy === 'age' ? (sortAsc ? '↑' : '↓') : ''}
                                </button>
                              </th>
                              <th style={{ width: 28 }} aria-label="귓속말 복사" />
                            </tr>
                          </thead>
                          <tbody onMouseLeave={() => setHoveredListingId(null)}>
                            {visibleListings.map((listing) => {
                              const metrics = extractListingMetrics(listing, store.marketRates);
                              const isSelected = selectedListing?.id === listing.id;
                              const isHovered = hoveredListingId === listing.id;
                              const isLowOutlier = lowOutlierIdSet.has(listing.id);
                              const priceDisplay = resolveListingPrimaryDisplay(listing, metrics, currencyMode);

                              return (
                                <tr
                                  key={listing.id}
                                  className={`${isSelected ? 'is-selected' : ''} ${isHovered && !isSelected ? 'is-hover-row' : ''}`}
                                  onMouseEnter={() => {
                                    if (effectiveCompareTarget === 'listing') setHoveredListingId(listing.id);
                                  }}
                                  onClick={() => {
                                    setCompareTarget('listing');
                                    setSelectedListingId(listing.id);
                                  }}
                                >
                                  <td>
                                    <button
                                      type="button"
                                      className={`iao-eye-btn ${isSelected ? 'active' : ''}`}
                                      aria-label={`${listing.name} 매물 비교 보기`}
                                      aria-pressed={isSelected}
                                      title={isSelected ? '비교 고정됨 (호버 시 다른 매물 미리보기)' : '클릭해 1:1 비교 고정'}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setCompareTarget('listing');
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
                                        {listing.securable && (
                                          <span className="iao-instant-dot" title="즉시 구매 가능 매물" />
                                        )}
                                        {metrics.goldFeeLabelKo && (
                                          <span className="iao-gold-fee" title="즉시 구매 골드 수수료">
                                            {metrics.goldFeeLabelKo}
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
                                      {(metrics.tags.length > 0 || isLowOutlier) && (
                                        <span className="iao-status-pills">
                                          {isLowOutlier && (
                                            <span
                                              className="iao-status-pill is-outlier"
                                              title="중위 가격 대비 비정상 저가 — 시세 조작 의심"
                                            >
                                              이상치
                                            </span>
                                          )}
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
                                  <td>
                                    {listing.whisper ? (
                                      <button
                                        type="button"
                                        className={`iao-whisper-icon-btn ${copiedWhisperId === listing.id ? 'is-copied' : ''}`}
                                        aria-label={`${listing.name} 귓속말 복사`}
                                        title={copiedWhisperId === listing.id ? '귓속말 복사됨' : '단축키 W · 귓속말 복사'}
                                        onClick={async (e) => {
                                          e.stopPropagation();
                                          const ok = await writeClipboard(listing.whisper ?? '');
                                          if (ok) {
                                            setCopiedWhisperId(listing.id);
                                            window.setTimeout(() => {
                                              setCopiedWhisperId((cur) => (cur === listing.id ? null : cur));
                                            }, 1800);
                                          }
                                        }}
                                      >
                                        {copiedWhisperId === listing.id ? <Check size={12} /> : <Copy size={11} />}
                                      </button>
                                    ) : null}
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
                  hasLiveSearched ? (
                    <div className="iao-relax-box" role="status" aria-label="매물 0건 조건 완화 제안">
                      <div className="iao-relax-head">
                        <Wand2 size={13} style={{ color: 'var(--iao-amber)', flexShrink: 0 }} />
                        <strong>현재 조건과 일치하는 매물이 0건입니다</strong>
                      </div>
                      {relaxSteps.length > 0 ? (
                        <>
                          <button
                            type="button"
                            className="iao-mini-btn is-primary"
                            disabled={rateLimit.inCooldown}
                            onClick={() => handleRelaxAndSearch(relaxSteps[0])}
                          >
                            <Zap size={12} />
                            1단계 자동 완화 ({relaxSteps[0].labelKo}) + 재검색
                          </button>
                          <div className="iao-relax-chips">
                            {relaxSteps.slice(1, 5).map((step) => (
                              <button
                                key={step.id}
                                type="button"
                                className="iao-relax-chip"
                                title={step.detailKo}
                                disabled={rateLimit.inCooldown}
                                onClick={() => handleRelaxAndSearch(step)}
                              >
                                {step.labelKo}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <span style={{ fontSize: 11.5, color: 'var(--iao-text-muted)' }}>
                          거래소 웹에서 조건을 직접 조정하거나 기간·서버를 변경해 보세요.
                        </span>
                      )}
                    </div>
                  ) : priceHero?.isExchangeInstant ? (
                    <div className="iao-notice-box" role="status">
                      <span>
                        화폐 거래소 즉시 단가를 표시 중입니다 (Trade2 API 미소모). 개별 매물까지 확인하려면 위{' '}
                        <strong>공식 거래소 실매물도 조회</strong> 또는 <code>Enter</code>를 누르세요.
                      </span>
                    </div>
                  ) : (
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
                  )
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
                    useCompactSubTabs
                    compactSubTab={craftSubTab}
                    onCompactSubTabChange={setCraftSubTab}
                    externalModSideRequest={craftSideJump}
                    hideDuplicateCurrentMods={mode === 'overlay' || layoutMode === 'compare'}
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
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 13 }}>{store.pob2State.buildName}</strong>
                        <span
                          className={`iao-engine-pill ${
                            buildDelta?.source === 'pob2' || store.pobPrecise?.view.available
                              ? 'is-precise'
                              : 'is-fallback'
                          }`}
                        >
                          {buildDelta?.source === 'pob2' || store.pobPrecise?.view.available
                            ? 'PoB2 정밀 실측'
                            : '로컬 간이 추정'}
                        </span>
                      </div>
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
                  {equippedItemView && (
                    <button
                      type="button"
                      className={`iao-mini-btn ${effectiveCompareTarget === 'equipped' ? 'active' : 'is-primary'}`}
                      onClick={() =>
                        setCompareTarget((cur) => (cur === 'equipped' ? 'listing' : 'equipped'))
                      }
                    >
                      <ArrowLeftRight size={12} />
                      {effectiveCompareTarget === 'equipped'
                        ? '매물 비교로 돌아가기'
                        : '좌측에서 내 장착 장비와 1:1 비교'}
                    </button>
                  )}
                  {selectedListing && (
                    <button
                      type="button"
                      className="iao-mini-btn"
                      disabled={listingBuildEvaluating}
                      onClick={() => void handleEvaluateSelectedListingBuild()}
                    >
                      <Swords size={12} />
                      {listingBuildEvaluating
                        ? '매물 계산 중…'
                        : `선택 매물(${selectedListing.name}) 장착 효율`}
                    </button>
                  )}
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

                {listingBuildDelta && (
                  <div className="iao-notice-box" role="status">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <strong>선택 매물 장착 비교 · {listingBuildDelta.listingName}</strong>
                      <span className="num">
                        DPS{' '}
                        <strong style={{ color: listingBuildDelta.delta.dpsDeltaPct >= 0 ? 'var(--iao-jade)' : 'var(--iao-corrupted)' }}>
                          {fmtSigned(listingBuildDelta.delta.dpsDeltaPct)}%
                        </strong>{' '}
                        · EHP{' '}
                        <strong style={{ color: listingBuildDelta.delta.ehpDeltaPct >= 0 ? 'var(--iao-jade)' : 'var(--iao-corrupted)' }}>
                          {fmtSigned(listingBuildDelta.delta.ehpDeltaPct)}%
                        </strong>
                      </span>
                    </div>
                    <span style={{ fontSize: 11, color: 'var(--iao-text-muted)' }}>
                      {listingBuildDelta.delta.eligibilityReasonKo}
                    </span>
                  </div>
                )}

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
