import {
  ClipboardPaste,
  Clock,
  ExternalLink,
  Layers,
  Plus,
  RefreshCw,
  Scale,
  Search,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NumericInput } from './NumericInput';
import { GEAR_SLOT_LABELS_KO, POE2_UNIQUE_ITEMS, guessGearSlotFromItemText } from '../data/poe2ItemCatalog';
import { SAMPLE_CLIPBOARD_ITEMS } from '../data/reforgeData';
import { activeGearSet } from '../engine/activeGear';
import { comparePastedItemAgainstSlot } from '../engine/buildTradeEngine';
import { GEAR_SLOT_TO_POB_SLOT } from '../engine/pob2SynergyBridge';
import { evaluateEquipmentEligibilityRecords, type EquipmentEligibilityStatus } from '../engine/listingVerification';
import {
  convertTrade2EntriesToPobListings,
  summarizeTrade2OptionPremium,
  summarizeTrade2PriceBand,
  toPob2EnglishItemText,
  type Trade2FetchedListing,
  type Trade2PriceBandSummary,
  type Trade2OptionPremiumSummary,
} from '../engine/trade2ItemToPob';
import {
  buildTrade2BrowserUrl,
  getTrade2RateLimitStatus,
  searchAndFetchTrade2Listings,
  subscribeTrade2RateLimit,
  type Trade2RateLimitStatus,
  type Trade2Realm,
} from '../services/trade2Client';
import {
  ensureTradeQueryStatDictionary,
  parseItemForTradeQuery,
  serializeTrade2QueryPayload,
  updateDraftRollMargin,
  type CorruptedFilterOption,
  type RollMarginPreset,
  type TradeItemQueryDraft,
} from '../engine/tradeQueryBuilder';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { fetchUniqueMarketSnapshot, type UniqueMarketSnapshot } from '../services/marketRates';
import { isUnconfiguredDefaultLocalServer } from '../services/serverReachability';
import { readClipboard } from '../services/nativeBridge';
import {
  buildAppraisalQueue,
  TRIAGE_BUCKET_META,
  type AppraisalQueueSummary,
} from '../engine/appraisalQueue';
import {
  APP_SHORTCUTS_CHANGED_EVENT,
  loadAppShortcutConfig,
  saveAppShortcutConfig,
  SHORTCUT_ACTION_LABELS_KO,
  type AppShortcutAction,
  type AppShortcutConfig,
} from '../services/appShortcutManager';
import type { TradeStatDictionaryEntry } from '../services/tradeStatDictionary';
import type { AppStore } from '../store/useAppStore';
import type { GearSlotId } from '../types/pob2';
import type { PobItemSwapPower } from '../types/pobPrecise';
import { fmtSigned, pobNum } from '../views/build/pobFormat';

export type AppraisalVerdictId = 'equip_upgrade' | 'sell_recommended' | 'reforge_candidate' | 'pending_price';
export type DumpLootTierId = 'divine' | 'high' | 'mid' | 'vendor';

export interface AppraisalBuildDelta {
  source: 'pob2' | 'ts_fallback';
  slotId: GearSlotId;
  dpsDeltaPct: number;
  ehpDeltaPct: number;
  eleResDeltaPct: number;
  chaosResDeltaPct: number;
  attrDelta: number;
  spiritDelta: number;
  eligibilityStatus: EquipmentEligibilityStatus;
  eligibilityReasonKo: string;
  error?: string;
}

export interface AppraisalVerdict {
  verdict: AppraisalVerdictId;
  badgeLabelKo: string;
  tagClass: 'tag-jade' | 'tag-gold' | 'tag-quiet';
  recommendedSaleEx: number | null;
  summaryKo: string;
}

export interface DumpTabQueueItem {
  id: string;
  name: string;
  baseType: string;
  slotId: GearSlotId;
  rawText: string;
  estimatedEx: number | null;
  tier: DumpLootTierId;
  verdict: AppraisalVerdictId;
  dpsDeltaPct: number | null;
  ehpDeltaPct: number | null;
  appraisedAt: string;
}

export const DUMP_TIER_LABELS: Record<DumpLootTierId, { labelKo: string; tagClass: string }> = {
  divine: { labelKo: '신성급', tagClass: 'tag-gold' },
  high: { labelKo: '고가', tagClass: 'tag-jade' },
  mid: { labelKo: '중가', tagClass: 'tag-quiet' },
  vendor: { labelKo: '상점행', tagClass: 'tag-crimson' },
};

const ROLL_PRESETS: readonly RollMarginPreset[] = [80, 85, 90, 100];

const MOD_KIND_LABELS: Record<string, string> = {
  implicit: '고정',
  fractured: '분열',
  desecrated: '훼손',
  enchant: '인챈트',
  rune: '룬',
  explicit: '비고정',
};

export function classifyDumpTier(estimatedEx: number | null, divineExRate?: number | null): DumpLootTierId {
  if (estimatedEx === null || !Number.isFinite(estimatedEx) || estimatedEx < 5) return 'vendor';
  const divineThreshold = divineExRate && divineExRate > 20 ? Math.max(60, Math.round(divineExRate * 0.8)) : 80;
  if (estimatedEx >= divineThreshold) return 'divine';
  if (estimatedEx >= 20) return 'high';
  return 'mid';
}

export function classifyAppraisalVerdict(input: {
  dpsDeltaPct: number | null;
  ehpDeltaPct: number | null;
  priceBand: Trade2PriceBandSummary | null;
  uniqueRefEx?: number | null;
  reforgeEligible?: boolean;
  eligibilityStatus?: EquipmentEligibilityStatus;
}): AppraisalVerdict {
  const dps = input.dpsDeltaPct ?? 0;
  const ehp = input.ehpDeltaPct ?? 0;
  const isUpgrade = input.eligibilityStatus !== 'violated' &&
    input.dpsDeltaPct !== null &&
    input.ehpDeltaPct !== null &&
    ((dps >= 2 && ehp >= -5) || (ehp >= 3 && dps >= -3) || (dps >= -5 && ehp >= -5 && dps + ehp >= 4));

  const reliableBand = input.priceBand?.confidence === 'withheld' ? null : input.priceBand;
  const marketRef = reliableBand?.p25Ex ?? reliableBand?.medianEx ?? input.uniqueRefEx ?? null;
  const recommendedSaleEx =
    reliableBand?.p25Ex ??
    (reliableBand?.medianEx ? Math.round(reliableBand.medianEx * 0.9 * 10) / 10 : input.uniqueRefEx ?? null);

  if (isUpgrade) {
    return {
      verdict: 'equip_upgrade',
      badgeLabelKo: '자가 장착 업그레이드',
      tagClass: 'tag-jade',
      recommendedSaleEx,
      summaryKo: `현재 장착 대비 DPS ${fmtSigned(dps)}% · EHP ${fmtSigned(ehp)}% 향상`,
    };
  }

  if (marketRef !== null && marketRef >= 5) {
    return {
      verdict: 'sell_recommended',
      badgeLabelKo: '판매 추천가',
      tagClass: 'tag-gold',
      recommendedSaleEx,
      summaryKo: `유사 매물 기준 ${recommendedSaleEx?.toLocaleString() ?? marketRef.toLocaleString()} 엑잘대 판매 권장`,
    };
  }

  if (input.priceBand?.confidence === 'withheld' && marketRef === null) {
    return {
      verdict: 'pending_price',
      badgeLabelKo: '시세 직접 확인 필요',
      tagClass: 'tag-gold',
      recommendedSaleEx: null,
      summaryKo: '유사 매물이 부족하거나 가격 편차가 커 자동 시세를 보류했습니다. 재련·분해 전에 [공홈 검색 열기]로 직접 시세를 확인하세요.',
    };
  }

  if (input.priceBand === null && (input.uniqueRefEx ?? null) === null) {
    return {
      verdict: 'pending_price',
      badgeLabelKo: '시세 확인 필요',
      tagClass: 'tag-gold',
      recommendedSaleEx: null,
      summaryKo: '아직 거래소 시세를 조회하지 않았습니다. [실시간 시세 검색] 또는 [공홈 검색 열기]로 시세를 먼저 확인하세요.',
    };
  }

  return {
    verdict: 'reforge_candidate',
    badgeLabelKo: '재련 후보',
    tagClass: 'tag-quiet',
    recommendedSaleEx,
    summaryKo: input.reforgeEligible
      ? '장착 업그레이드 폭이 작아 재련(3:1 / 각인) 후보로 적합합니다.'
      : '거래 가치가 낮아 재련·분해 후보입니다.',
  };
}

export function sortDumpTabQueue(items: readonly DumpTabQueueItem[]): DumpTabQueueItem[] {
  return [...items].sort((a, b) => {
    const valDiff = (b.estimatedEx ?? -1) - (a.estimatedEx ?? -1);
    if (valDiff !== 0) return valDiff;
    return b.appraisedAt.localeCompare(a.appraisedAt);
  });
}

export function summarizeDumpTabQueue(
  items: readonly DumpTabQueueItem[],
  divineExRate?: number | null,
): {
  count: number;
  totalEx: number;
  totalDiv: number | null;
  byTier: Record<DumpLootTierId, number>;
} {
  let totalEx = 0;
  const byTier: Record<DumpLootTierId, number> = { divine: 0, high: 0, mid: 0, vendor: 0 };
  for (const item of items) {
    if (item.estimatedEx !== null && Number.isFinite(item.estimatedEx) && item.estimatedEx > 0) {
      totalEx += item.estimatedEx;
    }
    byTier[item.tier] += 1;
  }
  totalEx = Math.round(totalEx * 10) / 10;
  const totalDiv =
    divineExRate && Number.isFinite(divineExRate) && divineExRate > 0
      ? Math.round((totalEx / divineExRate) * 100) / 100
      : null;
  return { count: items.length, totalEx, totalDiv, byTier };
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
  const minEleResPct = fireFloor !== null && coldFloor !== null && lightningFloor !== null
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
    eligibilityStatus: eligibility.status,
    eligibilityReasonKo: eligibilityReasonKo || '장착 조건 충족',
  };
}

export interface TradeAppraisalWorkbenchProps {
  store: AppStore;
  initialRawText?: string;
}

function humanizePobDeltaError(error: string): string {
  if (/could not find an item base|unknown base|item base/i.test(error)) {
    return '이 아이템의 베이스 유형을 PoB2 엔진에서 찾지 못해 장착 비교를 생략했습니다. 거래소 시세 검색으로 가치를 먼저 확인하세요.';
  }
  if (/not ready|unavailable|wasm|worker/i.test(error)) {
    return 'PoB2 정밀 계산 엔진을 준비하는 중입니다. 잠시 후 다시 시도해 주세요.';
  }
  return `장착 비교를 계산하지 못했습니다 (${error}).`;
}

export function TradeAppraisalWorkbench({ store, initialRawText }: TradeAppraisalWorkbenchProps) {
  const [rawText, setRawText] = useState<string>(() => initialRawText ?? store.activeItemText ?? '');
  const [realm, setRealm] = useState<Trade2Realm>('kakao');
  const [dictionary, setDictionary] = useState<readonly TradeStatDictionaryEntry[] | undefined>(undefined);
  const [draft, setDraft] = useState<TradeItemQueryDraft | null>(() =>
    rawText.trim() ? parseItemForTradeQuery(rawText) : null,
  );
  const [slotOverride, setSlotOverride] = useState<'auto' | GearSlotId>('auto');

  const [searching, setSearching] = useState(false);
  const searchGeneration = useRef(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [desktopNoticeUrl, setDesktopNoticeUrl] = useState<string | null>(null);
  const [liveListings, setLiveListings] = useState<Trade2FetchedListing[]>([]);
  const [priceBand, setPriceBand] = useState<Trade2PriceBandSummary | null>(null);
  const [optionPremium, setOptionPremium] = useState<Trade2OptionPremiumSummary | null>(null);
  const [optionPremiumTargetLabel, setOptionPremiumTargetLabel] = useState<string | null>(null);
  const [lastSearchedQueryKey, setLastSearchedQueryKey] = useState<string | null>(null);
  const [uniqueSnapshot, setUniqueSnapshot] = useState<UniqueMarketSnapshot | null>(null);

  const [buildDelta, setBuildDelta] = useState<AppraisalBuildDelta | null>(null);
  const [buildEvaluating, setBuildEvaluating] = useState(false);

  const [rateLimit, setRateLimit] = useState<Trade2RateLimitStatus>(() => getTrade2RateLimitStatus(realm));
  const [dumpQueue, setDumpQueue] = useState<DumpTabQueueItem[]>([]);
  const [dumpQueueOpen, setDumpQueueOpen] = useState<boolean>(
    () => store.displayPrefs?.uiMode !== 'simple',
  );
  const [confirmClearQueue, setConfirmClearQueue] = useState(false);
  const [autoQueueOnAppraise, setAutoQueueOnAppraise] = useState(false);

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

  useEffect(() => {
    searchGeneration.current += 1;
    setSearching(false);
    setLiveListings([]);
    setPriceBand(null);
    setOptionPremium(null);
    setOptionPremiumTargetLabel(null);
    setLastSearchedQueryKey(null);
    setSearchError(null);
    setDesktopNoticeUrl(null);
  }, [realm, store.selectedLeague]);

  useEffect(() => {
    if (dumpQueue.length > 0) setDumpQueueOpen(true);
  }, [dumpQueue.length]);

  // Keep synced when store.activeItemText changes from outside (e.g. demo mode or paste) and clear stale price state.
  useEffect(() => {
    if (store.activeItemText !== rawText && initialRawText === undefined) {
      searchGeneration.current += 1;
      setSearching(false);
      setSlotOverride('auto');
      setRawText(store.activeItemText ?? '');
      setDraft(store.activeItemText?.trim() ? parseItemForTradeQuery(store.activeItemText, { dictionary }) : null);
      setLiveListings([]);
      setPriceBand(null);
      setOptionPremium(null);
      setOptionPremiumTargetLabel(null);
      setLastSearchedQueryKey(null);
      setSearchError(null);
      setDesktopNoticeUrl(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.activeItemText]);

  const divineRate = useMemo(
    () => store.marketRates.items.find((i) => i.id === 'divine')?.priceEx ?? null,
    [store.marketRates.items],
  );

  const effectiveSlotId = useMemo<GearSlotId>(() => {
    if (slotOverride !== 'auto') return slotOverride;
    return rawText.trim() ? guessGearSlotFromItemText(rawText) : 'weapon';
  }, [slotOverride, rawText]);

  const applyItemText = useCallback(
    (nextText: string, addToDump = false, emitToast = true) => {
      searchGeneration.current += 1;
      setSearching(false);
      setSlotOverride('auto');
      setRawText(nextText);
      const parsedDraft = parseItemForTradeQuery(nextText, { dictionary });
      setDraft(parsedDraft);
      setLiveListings([]);
      setPriceBand(null);
      setOptionPremium(null);
      setOptionPremiumTargetLabel(null);
      setLastSearchedQueryKey(null);
      setSearchError(null);
      setDesktopNoticeUrl(null);
      if (emitToast && nextText.trim()) {
        store.ingestClipboardItem(nextText);
      } else {
        store.setActiveItemText?.(nextText);
        store.setMarkedModId?.(null);
      }
      if (addToDump && parsedDraft) {
        setDumpQueue((prev) =>
          sortDumpTabQueue([
            {
              id: `dump-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: parsedDraft.itemName || parsedDraft.baseType,
              baseType: parsedDraft.baseType,
              slotId: guessGearSlotFromItemText(nextText),
              rawText: nextText,
              estimatedEx: null,
              tier: 'vendor',
              verdict: 'reforge_candidate',
              dpsDeltaPct: null,
              ehpDeltaPct: null,
              appraisedAt: new Date().toISOString(),
            },
            ...prev,
          ]),
        );
      }
    },
    [dictionary, store],
  );

  // Hydrate Trade2 stat IDs once dictionary loads asynchronously WITHOUT wiping user-edited draft filters.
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

  // Evaluate PoB2 build delta whenever rawText or slot changes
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
      void store.pobPrecise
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
    } else if (store.pob2Bundle && store.pob2Report?.calculation.completeDpsAvailable) {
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
          eligibilityReasonKo: 'TS 추정은 예약 후 정신력·요구치를 확정하지 않음',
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

  // Fetch unique reference snapshot when appraising a Unique item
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
        priceBand,
        uniqueRefEx,
        reforgeEligible: store.reforgeEval?.eligible,
        eligibilityStatus: buildDelta?.eligibilityStatus,
      }),
    [buildDelta, priceBand, uniqueRefEx, store.reforgeEval?.eligible],
  );

  // Patch matching dump queue entry whenever build delta or live price band finishes evaluating.
  useEffect(() => {
    if (!rawText.trim()) return;
    const reliableBand = priceBand?.confidence === 'withheld' ? null : priceBand;
    const estEx = reliableBand?.p25Ex ?? reliableBand?.medianEx ?? uniqueRefEx ?? null;
    const hasDps = buildDelta && !buildDelta.error;
    if (estEx === null && !hasDps) return;
    const divineRate =
      store.marketRates.items.find((i) => i.id === 'divine')?.priceEx ?? null;
    setDumpQueue((prev) => {
      const idx = prev.findIndex((entry) => entry.rawText === rawText);
      if (idx < 0) return prev;
      const cur = prev[idx];
      const nextEstEx = estEx ?? cur.estimatedEx;
      const nextTier = nextEstEx !== null ? classifyDumpTier(nextEstEx, divineRate) : cur.tier;
      const nextDps = hasDps ? buildDelta.dpsDeltaPct : cur.dpsDeltaPct;
      const nextEhp = hasDps ? buildDelta.ehpDeltaPct : cur.ehpDeltaPct;
      // Preserve previously resolved price verdict when revisiting a priced queue item before re-searching.
      const nextVerdict =
        estEx !== null || cur.estimatedEx === null || verdict.verdict === 'equip_upgrade'
          ? verdict.verdict
          : cur.verdict;
      if (
        cur.estimatedEx === nextEstEx &&
        cur.tier === nextTier &&
        cur.verdict === nextVerdict &&
        cur.dpsDeltaPct === nextDps &&
        cur.ehpDeltaPct === nextEhp
      ) {
        return prev;
      }
      const next = [...prev];
      next[idx] = {
        ...cur,
        estimatedEx: nextEstEx,
        tier: nextTier,
        verdict: nextVerdict,
        dpsDeltaPct: nextDps,
        ehpDeltaPct: nextEhp,
      };
      return sortDumpTabQueue(next);
    });
  }, [rawText, priceBand, uniqueRefEx, buildDelta, verdict.verdict, store.marketRates.items]);

  const currentQuery = useMemo(() => (draft ? serializeTrade2QueryPayload(draft) : null), [draft]);
  const currentQueryKey = useMemo(
    () => (currentQuery ? JSON.stringify([store.selectedLeague, realm, currentQuery]) : null),
    [store.selectedLeague, realm, currentQuery],
  );
  const optionPremiumCurrent = Boolean(
    priceBand && lastSearchedQueryKey && currentQueryKey === lastSearchedQueryKey,
  );
  const browserUrl = useMemo(
    () =>
      currentQuery
        ? buildTrade2BrowserUrl(store.selectedLeague, currentQuery, realm)
        : buildTrade2BrowserUrl(store.selectedLeague, {}, realm),
    [store.selectedLeague, currentQuery, realm],
  );

  // GGG 3.30.0 Compliant: Manual 1-click single-shot clipboard read ONLY inside click handler
  const handleClipboardAppraise = async () => {
    const text = await readClipboard();
    if (text && text.trim().length > 10) {
      applyItemText(text, autoQueueOnAppraise);
    } else {
      store.pushToast('gold', '수동 붙여넣기 필요', '인게임에서 Ctrl+C한 아이템을 아래 입력창에 붙여넣어 주세요.');
    }
  };

  const handleLivePriceSearch = async () => {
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
        if (res.desktopRequired) {
          setDesktopNoticeUrl(res.browserUrl);
        }
        return;
      }
      const converted = convertTrade2EntriesToPobListings(res.data.entries, {
        divineExRate: divineRate,
        marketRates: store.marketRates,
        league: store.selectedLeague,
      });
      setLiveListings(converted);
      setPriceBand(summarizeTrade2PriceBand(converted, {
        expectedLeague: store.selectedLeague,
        maxAgeMinutes: 7 * 24 * 60,
      }));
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
      store.pushToast('gold', '비교할 옵션 없음', '검색에 포함된 일반 옵션을 하나 이상 선택하세요.');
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
        mods: draft.mods.map((mod) => mod.id === target.id ? { ...mod, enabled: false } : mod),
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
      setOptionPremium(summarizeTrade2OptionPremium(liveListings, withoutListings, {
        expectedLeague: store.selectedLeague,
        maxAgeMinutes: 7 * 24 * 60,
      }));
    } catch (err) {
      if (generation !== searchGeneration.current) return;
      setSearchError(err instanceof Error ? err.message : '옵션 프리미엄 비교 조회 중 오류가 발생했습니다.');
    } finally {
      if (generation === searchGeneration.current) setSearching(false);
    }
  };

  const handleAddToShopCart = () => {
    if (!draft || !rawText.trim()) return;
    const reliableMin =
      priceBand &&
      priceBand.confidence !== 'withheld' &&
      typeof priceBand.minEx === 'number' &&
      priceBand.minEx > 0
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
      store.pushToast(
        hasPrice ? 'jade' : 'gold',
        '상점 장바구니 담기 완료',
        hasPrice
          ? `${GEAR_SLOT_LABELS_KO[effectiveSlotId]} · 기준가 ${priceEx.toLocaleString()} 엑잘`
          : '시세 미확인 · 임시 1 엑잘로 장바구니에 담았습니다 (직접 호가 입력 필요)',
      );
    } catch (err) {
      store.pushToast('crimson', '장바구니 담기 실패', err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddToDumpQueue = () => {
    if (!draft || !rawText.trim()) return;
    const reliableBand = priceBand?.confidence === 'withheld' ? null : priceBand;
    const estEx = reliableBand?.p25Ex ?? reliableBand?.medianEx ?? uniqueRefEx ?? null;
    const tier = classifyDumpTier(estEx, divineRate);
    const entry: DumpTabQueueItem = {
      id: `dump-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: draft.itemName || draft.baseType,
      baseType: draft.baseType,
      slotId: effectiveSlotId,
      rawText,
      estimatedEx: estEx,
      tier,
      verdict: verdict.verdict,
      dpsDeltaPct: buildDelta && !buildDelta.error ? buildDelta.dpsDeltaPct : null,
      ehpDeltaPct: buildDelta && !buildDelta.error ? buildDelta.ehpDeltaPct : null,
      appraisedAt: new Date().toISOString(),
    };
    setDumpQueue((prev) => sortDumpTabQueue([entry, ...prev]));
  };

  const dumpSummary = useMemo(() => summarizeDumpTabQueue(dumpQueue, divineRate), [dumpQueue, divineRate]);

  return (
    <section className="panel" aria-label="수동 원클릭 거래 감정 작업대" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 className="panel-title">
            <Scale size={15} style={{ marginRight: 6, verticalAlign: -3 }} />
            실시간 시세 · PoB2 실측 감정 작업대
          </h2>
          <span className="panel-hint">
            백그라운드 클립보드 감시·게임 입력 없음 · 수동 붙여넣기 또는 버튼 1회 클릭으로 시세·빌드 업그레이드·재련 3분류 판정
          </span>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            className="select"
            aria-label="감정 거래소 서버"
            value={realm}
            onChange={(e) => setRealm(e.target.value as Trade2Realm)}
          >
            <option value="kakao">카카오 거래소</option>
            <option value="global">글로벌 거래소</option>
          </select>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={autoQueueOnAppraise}
              onChange={(e) => setAutoQueueOnAppraise(e.target.checked)}
            />
            덤프 큐 자동 추가
          </label>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleClipboardAppraise()}>
            <ClipboardPaste size={13} />
            클립보드 감정
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => applyItemText(SAMPLE_CLIPBOARD_ITEMS[0].text, autoQueueOnAppraise)}
          >
            샘플 넣기
          </button>
        </div>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <textarea
          className="textarea mono"
          rows={4}
          aria-label="감정할 아이템 원문 입력"
          placeholder="인게임에서 Ctrl+C로 복사한 아이템 텍스트를 여기에 붙여넣거나 우상단 [클립보드 감정] 버튼을 클릭하세요..."
          value={rawText}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text/plain');
            if (pasted && pasted.trim().length > 10) {
              e.preventDefault();
              applyItemText(pasted, autoQueueOnAppraise, false);
            }
          }}
          onChange={(e) => applyItemText(e.target.value, false, false)}
        />

        {!draft && (
          <div className="empty-state-box" style={{ border: '1px dashed var(--border-default)', borderRadius: 8 }}>
            <strong>아이템 시세 · 내 빌드 업그레이드 자동 감정</strong>
            <span>
              1. 게임에서 아이템에 마우스를 올리고 <code>Ctrl+C</code> 복사 → 2. 위 입력창에 <code>Ctrl+V</code> 붙여넣기(또는 <strong>클립보드 감정</strong> 클릭) → 3. 내 빌드 DPS/생존 변화와 거래소 시세를 한 번에 확인하세요.
            </span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => applyItemText(SAMPLE_CLIPBOARD_ITEMS[0].text, autoQueueOnAppraise)}
              >
                예시 아이템으로 바로 체험하기
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void handleClipboardAppraise()}>
                <ClipboardPaste size={13} /> 클립보드에서 읽어오기
              </button>
            </div>
          </div>
        )}

        {draft && (
          <div className="equal-split" style={{ alignItems: 'start' }}>
            {/* Left: Interactive Mod Filter & Query Builder */}
            <section className="panel" aria-label="거래소 옵션 필터 빌더">
              <div className="panel-header" style={{ flexWrap: 'wrap', gap: 6 }}>
                <div>
                  <h3 className="panel-title" style={{ fontSize: 13.5 }}>
                    {draft.itemName}{' '}
                    <span className="meta-chip">{draft.baseType}</span>
                  </h3>
                  <span className="panel-hint">
                    아이템 레벨 {draft.ilvl || '—'} · 허용 오차 {draft.rollMarginPct}%
                  </span>
                </div>
                <select
                  className="select"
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

              <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>수치 마진:</span>
                  {ROLL_PRESETS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`filter-chip ${draft.rollMarginPct === pct ? 'active' : ''}`}
                      onClick={() => setDraft((prev) => (prev ? updateDraftRollMargin(prev, pct) : prev))}
                    >
                      {pct === 100 ? '100% 정확' : `${pct}%`}
                    </button>
                  ))}
                  <input
                    type="range"
                    min={70}
                    max={100}
                    step={5}
                    aria-label="옵션 수치 마진 슬라이더"
                    value={draft.rollMarginPct}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? updateDraftRollMargin(prev, Number(e.target.value)) : prev))
                    }
                    style={{ width: 90 }}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
                  <label className="calc-field">
                    최소 아이템 레벨
                    <NumericInput
                      integer
                      min={0}
                      max={100}
                      allowEmpty
                      emptyFallback={0}
                      className="input num"
                      value={draft.ilvlMin > 0 ? draft.ilvlMin : null}
                      placeholder="제한 없음"
                      onChangeNullable={(ilvlMin) => setDraft((prev) => (prev ? { ...prev, ilvlMin: ilvlMin ?? 0 } : prev))}
                    />
                  </label>
                  <label className="calc-field">
                    타락 여부
                    <select
                      className="select"
                      value={draft.corrupted}
                      onChange={(e) =>
                        setDraft((prev) =>
                          prev ? { ...prev, corrupted: e.target.value as CorruptedFilterOption } : prev,
                        )
                      }
                    >
                      <option value="any">전체</option>
                      <option value="no">미타락만</option>
                      <option value="yes">타락만</option>
                    </select>
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, paddingTop: 18 }}>
                    <input
                      type="checkbox"
                      checked={draft.securableOnly}
                      onChange={(e) =>
                        setDraft((prev) => (prev ? { ...prev, securableOnly: e.target.checked } : prev))
                      }
                    />
                    즉시 구매만
                  </label>
                </div>

                {draft.pseudoTotals.length > 0 && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {draft.pseudoTotals.map((pseudo) => (
                      <label key={pseudo.id} className={`filter-chip ${pseudo.enabled ? 'active' : ''}`}>
                        <input
                          type="checkbox"
                          checked={pseudo.enabled}
                          onChange={(e) =>
                            setDraft((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    pseudoTotals: prev.pseudoTotals.map((p) =>
                                      p.id === pseudo.id ? { ...p, enabled: e.target.checked } : p,
                                    ),
                                  }
                                : prev,
                            )
                          }
                          style={{ marginRight: 5 }}
                        />
                        {pseudo.labelKo} ≥ {pseudo.minValue}
                      </label>
                    ))}
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {draft.mods.map((mod) => (
                    <div
                      key={mod.id}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'auto 1fr 76px',
                        gap: 8,
                        alignItems: 'center',
                        padding: '5px 8px',
                        borderRadius: 5,
                        background: mod.enabled ? 'rgba(212, 168, 83, 0.08)' : 'var(--bg-input)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={mod.enabled}
                        disabled={!mod.matched}
                        aria-label={`${mod.text} 필터 포함`}
                        onChange={(e) =>
                          setDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  mods: prev.mods.map((m) =>
                                    m.id === mod.id ? { ...m, enabled: e.target.checked } : m,
                                  ),
                                }
                              : prev,
                          )
                        }
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, color: mod.matched ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                          <span className="meta-chip" style={{ marginRight: 6 }}>
                            {MOD_KIND_LABELS[mod.modKind] ?? mod.modKind}
                          </span>
                          {mod.text}
                        </div>
                        {!mod.matched && (
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>자동 인식 안 된 옵션</div>
                        )}
                      </div>
                      <NumericInput
                        allowEmpty
                        className="input num"
                        style={{ padding: '3px 6px', fontSize: 12 }}
                        disabled={!mod.enabled || mod.rawValue === null}
                        value={mod.minValue}
                        aria-label={`${mod.text} 최소값`}
                        onChangeNullable={(v) => {
                          setDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  mods: prev.mods.map((m) => (m.id === mod.id ? { ...m, minValue: v } : m)),
                                }
                              : prev,
                          );
                        }}
                      />
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${store.isDesktop ? 'btn-primary' : ''}`}
                    disabled={searching || rateLimit.inCooldown}
                    onClick={() => void handleLivePriceSearch()}
                  >
                    {searching ? (
                      <>
                        <RefreshCw size={13} /> 실시간 시세 조회 중…
                      </>
                    ) : rateLimit.inCooldown ? (
                      <>
                        <Clock size={13} /> 요청 대기 ({rateLimit.cooldownRemainingSec}초)
                      </>
                    ) : (
                      <>
                        <Search size={13} /> 실시간 시세 검색
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${store.isDesktop ? '' : 'btn-primary'}`}
                    onClick={() => void openAllowedExternalUrl(browserUrl)}
                  >
                    <ExternalLink size={13} /> 공홈 검색 열기
                  </button>
                  {priceBand && <button
                    type="button"
                    className="btn btn-sm"
                    disabled={searching || rateLimit.inCooldown || !optionPremiumCurrent}
                    title={!optionPremiumCurrent ? '필터가 변경되었습니다. 먼저 [실시간 시세 검색]을 다시 실행하세요.' : undefined}
                    onClick={() => void handleOptionPremiumSearch()}
                  >
                    <Layers size={13} /> 선택 옵션 있음/없음 중앙값 비교
                  </button>}
                  {rateLimit.nearLimit && !rateLimit.inCooldown && (
                    <span className="tag tag-gold">요청 여유 {rateLimit.minRemaining}회</span>
                  )}
                </div>
              </div>
            </section>

            {/* Right: Side-by-Side Results (Verdict + Live Market + PoB2 Delta + Actions) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <section className="panel" aria-label="3분류 감정 판정 및 시세 분포">
                <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className={`tag ${verdict.tagClass}`}>{verdict.badgeLabelKo}</span>
                    {verdict.recommendedSaleEx !== null && (
                      <span className="num gold" style={{ fontWeight: 700 }}>
                        추천 {verdict.recommendedSaleEx.toLocaleString()} 엑잘
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-sm" onClick={handleAddToShopCart}>
                      <ShoppingCart size={13} /> 상점 장바구니 담기
                    </button>
                    <button type="button" className="btn btn-sm" onClick={handleAddToDumpQueue}>
                      <Plus size={13} /> 감정 목록 담기
                    </button>
                  </div>
                </div>

                <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>{verdict.summaryKo}</p>

                  {/* 1. Live Trade2 Market Price Band */}
                  <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 8 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
                      실시간 거래소 시세 분포
                    </div>
                    {desktopNoticeUrl && (
                      <div className="panel-body" role="status" style={{ background: 'var(--bg-input)', borderRadius: 6, marginBottom: 8 }}>
                        <p style={{ margin: '0 0 8px', fontSize: 12.5 }}>
                          {searchError}
                        </p>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void openAllowedExternalUrl(desktopNoticeUrl)}
                        >
                          <ExternalLink size={13} /> 공홈 거래소에서 열기
                        </button>
                      </div>
                    )}
                    {searchError && !desktopNoticeUrl && (
                      <div role="alert" style={{ color: 'var(--crimson)', fontSize: 12.5, marginBottom: 8 }}>
                        {searchError}
                      </div>
                    )}
                    {priceBand ? (
                      <>
                      <div className="metric-strip">
                        <div className="metric-cell">
                          <span className="kpi-label">최저가</span>
                          <span className="kpi-value gold num">{priceBand.minEx?.toLocaleString() ?? '—'} 엑잘</span>
                        </div>
                        <div className="metric-cell" title="p25(하위 25% 시세) — 급매 기준가 / 중앙 시세 — 전체 매물의 중간 호가">
                          <span className="kpi-label">하위 25%(p25) / 중앙 시세</span>
                          <span className="kpi-value num">
                            {priceBand.p25Ex?.toLocaleString() ?? '—'} / {priceBand.medianEx?.toLocaleString() ?? '—'} 엑잘
                          </span>
                        </div>
                        <div className="metric-cell">
                          <span className="kpi-label">매물 / 즉시구매</span>
                          <span className="kpi-value jade num">
                            {priceBand.count}건 · {Math.round(priceBand.securableRatio * 100)}%
                          </span>
                          <span className="kpi-meta">
                            경과 중앙값 {priceBand.medianAgeMinutes !== null ? `${priceBand.medianAgeMinutes}분` : '—'}
                          </span>
                        </div>
                      </div>
                      <div role="status" style={{ marginTop: 7, fontSize: 11.5, color: priceBand.confidence === 'withheld' ? 'var(--crimson)' : 'var(--text-muted)' }}>
                        신뢰도 {priceBand.confidence === 'usable' ? '사용 가능' : priceBand.confidence === 'caution' ? '주의' : '보류'}
                        {priceBand.unpricedCount ? ` · 가격 미확인 ${priceBand.unpricedCount}건` : ''}
                        {priceBand.confidenceReasonsKo?.length ? ` · ${priceBand.confidenceReasonsKo.join(' · ')}` : ''}
                      </div>
                      {optionPremium && <div role="status" style={{ marginTop: 5, fontSize: 11.5, color: optionPremium.status === 'withheld' ? 'var(--crimson)' : 'var(--jade)' }}>
                        {optionPremiumTargetLabel ? `[${optionPremiumTargetLabel}] ` : ''}
                        {optionPremium.reasonKo}
                        {' · '}있음 {optionPremium.withOption.pricedCount}건 / 없음 {optionPremium.withoutOption.pricedCount}건
                      </div>}
                      </>
                    ) : (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {uniqueRefEx !== null
                          ? `고유 아이템 참고가(poe.ninja/poe2scout): 약 ${uniqueRefEx.toLocaleString()} 엑잘 · 정확한 롤 시세는 [실시간 시세 검색]을 눌러 확인하세요.`
                          : '[실시간 시세 검색]을 누르면 공식 거래소 최저가·하위 25%·중앙 시세·즉시구매 비율을 조회합니다.'}
                      </div>
                    )}

                    {liveListings.length > 0 && (
                      <div className="table-x-scroll" style={{ marginTop: 8 }}>
                        <table className="data-table compact">
                          <thead>
                            <tr>
                              <th>매물</th>
                              <th className="right">가격</th>
                              <th className="right">방식</th>
                              <th className="right">경과</th>
                            </tr>
                          </thead>
                          <tbody>
                            {liveListings.slice(0, 5).map((l) => (
                              <tr key={l.id}>
                                <td>
                                  <span className="cell-strong">{l.name}</span>{' '}
                                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>아이템 레벨 {l.ilvl}</span>
                                </td>
                                <td className="right num">
                                  {l.priceEx !== null ? `${l.priceEx.toLocaleString()} 엑잘` : `${l.priceAmount} ${l.priceCurrency}`}
                                </td>
                                <td className="right">
                                  <span className={`tag ${l.securable ? 'tag-jade' : 'tag-quiet'}`}>
                                    {l.securable ? '즉시구매' : '귓속말'}
                                  </span>
                                </td>
                                <td className="right num">{l.ageMinutes !== null ? `${l.ageMinutes}분` : '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* 2. PoB2 Native Item Swap Delta */}
                  <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 8 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
                      내 빌드 PoB2 실측 변화 ({GEAR_SLOT_LABELS_KO[effectiveSlotId]})
                    </div>
                    {buildEvaluating ? (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>PoB2 엔진 계산 중…</div>
                    ) : buildDelta && !buildDelta.error ? (<>
                      <div className="metric-strip">
                        <div className="metric-cell">
                          <span className="kpi-label">DPS 변화</span>
                          <span className={`kpi-value num ${buildDelta.dpsDeltaPct >= 0 ? 'gold' : 'crimson'}`}>
                            {fmtSigned(buildDelta.dpsDeltaPct)}%
                          </span>
                        </div>
                        <div className="metric-cell" title="실질 생존 체력 — 저항·방어도·회피를 합산해 버틸 수 있는 총 피해">
                          <span className="kpi-label">EHP 변화</span>
                          <span className={`kpi-value num ${buildDelta.ehpDeltaPct >= 0 ? 'jade' : 'crimson'}`}>
                            {fmtSigned(buildDelta.ehpDeltaPct)}%
                          </span>
                        </div>
                        <div className="metric-cell">
                          <span className="kpi-label">원소저항 / 카오스 / 정신력</span>
                          <span className="kpi-value num" style={{ fontSize: 14 }}>
                            {fmtSigned(buildDelta.eleResDeltaPct)}% / {fmtSigned(buildDelta.chaosResDeltaPct)}% /{' '}
                            {fmtSigned(buildDelta.spiritDelta)}
                          </span>
                        </div>
                      </div>
                      <div style={{ marginTop: 6, fontSize: 11.5 }}>
                        <span className={`tag ${buildDelta.eligibilityStatus === 'satisfied' ? 'tag-jade' : buildDelta.eligibilityStatus === 'violated' ? 'tag-crimson' : 'tag-gold'}`}>
                          {buildDelta.eligibilityStatus === 'satisfied' ? '장착 가능' : buildDelta.eligibilityStatus === 'violated' ? '장착 조건 위반' : '장착 확인 불가'}
                        </span>
                        <span style={{ marginLeft: 6, color: 'var(--text-muted)' }}>{buildDelta.eligibilityReasonKo}</span>
                      </div>
                    </>
                    ) : (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {buildDelta?.error
                          ? humanizePobDeltaError(buildDelta.error)
                          : 'PoB2 엔진 연결 시 장착 전후 DPS·EHP·저항 변화를 자동 실측합니다.'}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            </div>
          </div>
        )}

        {/* 3. Dump-Tab Appraisal Queue & Focus Shortcuts (always visible even before pasting an item) */}
        <details
          className="panel"
          open={dumpQueueOpen}
          onToggle={(e) => setDumpQueueOpen(e.currentTarget.open)}
          aria-label="덤프 탭 연속 감정 큐"
        >
          <summary className="panel-header" style={{ flexWrap: 'wrap', gap: 8, cursor: 'pointer' }}>
            <div>
              <h3 className="panel-title" style={{ fontSize: 13.5 }}>
                <Layers size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
                창고 연속 감정 목록 ({dumpSummary.count}건)
              </h3>
              <span className="panel-hint num">
                추정 총액 {dumpSummary.totalEx.toLocaleString()} 엑잘
                {dumpSummary.totalDiv !== null ? ` (약 ${dumpSummary.totalDiv} 디바인)` : ''}
              </span>
            </div>
          </summary>

          {dumpQueue.length === 0 ? (
            <div className="panel-body" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              감정한 아이템을 [감정 목록 담기]로 누적하면 추정 가치 등급(신성급/고가/중가/상점행)별로 자동 정렬합니다.
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '8px 12px 0', gap: 6 }}>
                {confirmClearQueue ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => {
                        setDumpQueue([]);
                        setConfirmClearQueue(false);
                      }}
                    >
                      목록 전체 비우기 확인
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setConfirmClearQueue(false)}
                    >
                      취소
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn btn-sm" onClick={() => setConfirmClearQueue(true)}>
                    목록 비우기
                  </button>
                )}
              </div>
              <div className="table-x-scroll">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>등급</th>
                      <th>아이템</th>
                      <th className="right">DPS / EHP</th>
                      <th className="right">추정가</th>
                      <th aria-label="삭제" />
                    </tr>
                  </thead>
                  <tbody>
                    {dumpQueue.map((entry) => {
                      const isPendingPrice = entry.estimatedEx === null;
                      const tierMeta = isPendingPrice
                        ? {
                            labelKo: entry.dpsDeltaPct === null ? '감정 대기' : '시세 미조회',
                            tagClass: 'tag-quiet',
                          }
                        : DUMP_TIER_LABELS[entry.tier];
                      return (
                        <tr key={entry.id}>
                          <td>
                            <span className={`tag ${tierMeta.tagClass}`}>{tierMeta.labelKo}</span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => applyItemText(entry.rawText)}
                            >
                              {entry.name}
                            </button>
                          </td>
                          <td className="right num">
                            {entry.dpsDeltaPct !== null ? `${fmtSigned(entry.dpsDeltaPct)}%` : '—'} /{' '}
                            {entry.ehpDeltaPct !== null ? `${fmtSigned(entry.ehpDeltaPct)}%` : '—'}
                          </td>
                          <td className="right num">
                            {entry.estimatedEx !== null ? `${entry.estimatedEx.toLocaleString()} 엑잘` : '—'}
                          </td>
                          <td className="right">
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              aria-label={`${entry.name} 큐에서 제거`}
                              onClick={() => setDumpQueue((prev) => prev.filter((item) => item.id !== entry.id))}
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div className="panel-body" style={{ display: 'grid', gap: 10, borderTop: '1px solid var(--border-subtle)' }}>
            <BulkTriageAndShortcutBar store={store} uniqueSnapshot={uniqueSnapshot} onLoadItem={applyItemText} />
          </div>
        </details>
      </div>
    </section>
  );
}

function BulkTriageAndShortcutBar({
  store,
  uniqueSnapshot,
  onLoadItem,
}: {
  store: AppStore;
  uniqueSnapshot: UniqueMarketSnapshot | null;
  onLoadItem: (raw: string) => void;
}) {
  const [bulkDumpDraft, setBulkDumpDraft] = useState('');
  const [bulkUniqueSnapshot, setBulkUniqueSnapshot] = useState<UniqueMarketSnapshot | null>(null);
  const [shortcutCfg, setShortcutCfg] = useState<AppShortcutConfig>(() => loadAppShortcutConfig());

  useEffect(() => {
    const sync = () => setShortcutCfg(loadAppShortcutConfig());
    window.addEventListener(APP_SHORTCUTS_CHANGED_EVENT, sync);
    return () => window.removeEventListener(APP_SHORTCUTS_CHANGED_EVENT, sync);
  }, []);

  const hasBulkUnique = useMemo(
    () => /(?:^|\n)\s*(?:Rarity|아이템 희귀도|희귀도)\s*:\s*(?:Unique|고유)\b/i.test(bulkDumpDraft),
    [bulkDumpDraft],
  );

  const reusableSnapshot = useMemo(() => {
    if (uniqueSnapshot?.isLive && uniqueSnapshot.league === store.selectedLeague) return uniqueSnapshot;
    if (store.uniqueMarketSnapshot?.isLive && store.uniqueMarketSnapshot.league === store.selectedLeague) {
      return store.uniqueMarketSnapshot;
    }
    return null;
  }, [uniqueSnapshot, store.uniqueMarketSnapshot, store.selectedLeague]);

  useEffect(() => {
    setBulkUniqueSnapshot(null);
  }, [store.selectedLeague]);

  useEffect(() => {
    if (!hasBulkUnique) return;
    if (reusableSnapshot) return;
    if (bulkUniqueSnapshot?.isLive && bulkUniqueSnapshot.league === store.selectedLeague) return;
    if (!store.isDesktop && isUnconfiguredDefaultLocalServer(store.serverUrl ?? '')) return;
    let active = true;
    void fetchUniqueMarketSnapshot(store.selectedLeague, { serverBaseUrl: store.serverUrl })
      .then((snap) => {
        if (active && snap.isLive) setBulkUniqueSnapshot(snap);
      })
      .catch(() => {
        // Optional unique market snapshot for bulk triage.
      });
    return () => {
      active = false;
    };
  }, [hasBulkUnique, reusableSnapshot, bulkUniqueSnapshot, store.selectedLeague, store.serverUrl, store.isDesktop]);

  const effectiveUniqueSnapshot = reusableSnapshot ?? bulkUniqueSnapshot;

  const coreBases = useMemo(
    () =>
      Object.values(store.pob2State.gear)
        .map((g) => g?.baseType?.trim() ?? '')
        .filter(Boolean),
    [store.pob2State.gear],
  );

  const triage: AppraisalQueueSummary | null = useMemo(
    () =>
      bulkDumpDraft.trim()
        ? buildAppraisalQueue(bulkDumpDraft, store.marketRates, effectiveUniqueSnapshot, { buildCoreBases: coreBases })
        : null,
    [bulkDumpDraft, store.marketRates, effectiveUniqueSnapshot, coreBases],
  );

  const toggleShortcuts = () => {
    const next: AppShortcutConfig = { ...shortcutCfg, enabled: !shortcutCfg.enabled };
    setShortcutCfg(next);
    saveAppShortcutConfig(next);
  };

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <details className="sub-card">
        <summary style={{ cursor: 'pointer', padding: '7px 10px', fontSize: 12, fontWeight: 600 }}>
          창고 연속 감정 6단계 자동 분류 (신성급·고가·중가·업그레이드·재련·상점행)
        </summary>
        <div style={{ padding: '0 10px 10px', display: 'grid', gap: 8 }}>
          <textarea
            className="textarea mono"
            aria-label="창고 연속 감정 일괄 원문 입력"
            style={{ minHeight: 72, fontSize: 11.5 }}
            value={bulkDumpDraft}
            onChange={(e) => setBulkDumpDraft(e.target.value)}
            placeholder="여러 아이템 Ctrl+C 블록 또는 화폐 목록을 붙여넣으면 6개 버킷으로 분류합니다."
          />
          {triage && (
            <>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
                {(Object.keys(TRIAGE_BUCKET_META) as Array<keyof typeof TRIAGE_BUCKET_META>).map((b) => (
                  <span key={b} className="tag">
                    {TRIAGE_BUCKET_META[b].labelKo}: <strong>{triage.countsByBucket[b]}</strong>
                  </span>
                ))}
                <span className="panel-hint">권장 조회 간격 {triage.recommendedDelayMs}ms (거래소 요청 속도 제한 보호)</span>
              </div>
              <div style={{ display: 'grid', gap: 4, maxHeight: 150, overflowY: 'auto', fontSize: 12 }}>
                {triage.entries.slice(0, 20).map((e) => (
                  <div key={e.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                    <span>
                      <strong>[{TRIAGE_BUCKET_META[e.bucket].labelKo}]</strong> {e.name}
                      {e.quantity > 1 ? ` ×${e.quantity}` : ''}{' '}
                      <span className="panel-hint">— {e.reasonKo}</span>
                    </span>
                    {e.rawBlock && (
                      <button type="button" className="btn btn-sm" onClick={() => onLoadItem(e.rawBlock!)}>
                        정밀 감정
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </details>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11.5 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={shortcutCfg.enabled} onChange={toggleShortcuts} />
          <span>
            포커스 전용 빠른 단축키 활성화 (기본 꺼짐 · 클립보드 자동 읽기/게임 입력 없음 · ToS 준수)
          </span>
        </label>
        {shortcutCfg.enabled && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(Object.keys(SHORTCUT_ACTION_LABELS_KO) as AppShortcutAction[])
              .filter((act) => store.isDesktop || act !== 'toggle_compact_hud')
              .map((act) => (
                <span key={act} className="tag mono">
                  {shortcutCfg.bindings[act]}: {SHORTCUT_ACTION_LABELS_KO[act].labelKo}
                </span>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
