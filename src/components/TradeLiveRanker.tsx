import {
  Clock,
  Copy,
  ExternalLink,
  RefreshCw,
  Search,
  ShoppingCart,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fingerprintBuildState } from '../ai/proposalEngine';
import { NumericInput } from './NumericInput';
import { GEAR_SLOT_LABELS_KO } from '../data/poe2ItemCatalog';
import type { TradeWeightObjective } from '../engine/buildTradeEngine';
import { inferSlotTradeCategory } from '../engine/shopPlan';
import {
  buildOptimalMultiSlotBundle,
  extractParetoShortlist,
  type GearUpgradeCandidate,
} from '../engine/paretoGearOptimizer';
import {
  computePob2SlotStatWeights,
  rankLiveListingsWithPob2,
  type Pob2ItemSwapRunner,
  type Pob2SlotWeightsReport,
  type RankedTrade2Candidate,
} from '../engine/pob2TradeWeights';
import { convertTrade2EntriesToPobListings, toPob2EnglishItemText } from '../engine/trade2ItemToPob';
import {
  loadTradeSearchPresets,
  saveTradeSearchPreset,
  type TradeSearchPreset,
} from '../engine/tradeSearchPresets';
import { buildWeightedSumTrade2Query, ensureTradeQueryStatDictionary } from '../engine/tradeQueryBuilder';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { writeClipboard } from '../services/nativeBridge';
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
import type { GearSlotId } from '../types/pob2';
import type { PobItemSwapPower } from '../types/pobPrecise';
import { fmtSigned } from '../views/build/pobFormat';

export interface TradeLiveRankerProps {
  store: AppStore;
  slotId?: GearSlotId;
  objective?: TradeWeightObjective;
  maxExaltPrice?: number;
  realm?: Trade2Realm;
  onSlotChange?: (slot: GearSlotId) => void;
  onObjectiveChange?: (objective: TradeWeightObjective) => void;
  onMaxExaltChange?: (maxExalt: number) => void;
  onRealmChange?: (realm: Trade2Realm) => void;
}

const SLOTS: readonly GearSlotId[] = [
  'weapon',
  'offhand',
  'helmet',
  'body_armour',
  'gloves',
  'boots',
  'amulet',
  'ring_1',
  'ring_2',
  'belt',
];

export function TradeLiveRanker({
  store,
  slotId: controlledSlotId,
  objective: controlledObjective,
  maxExaltPrice: controlledMaxExalt,
  realm: controlledRealm,
  onSlotChange,
  onObjectiveChange,
  onMaxExaltChange,
  onRealmChange,
}: TradeLiveRankerProps) {
  const [slotId, setSlotId] = useState<GearSlotId>(controlledSlotId ?? 'weapon');
  const [objective, setObjective] = useState<TradeWeightObjective>(controlledObjective ?? 'balanced');
  const [maxExalt, setMaxExalt] = useState<number>(controlledMaxExalt ?? 100);
  const [priceCurrency, setPriceCurrency] = useState<'exalted' | 'divine'>('exalted');
  const [realm, setRealm] = useState<Trade2Realm>(controlledRealm ?? 'kakao');
  const [securableOnly, setSecurableOnly] = useState<boolean>(true);
  const [customWeights, setCustomWeights] = useState<Record<string, { enabled: boolean; weight: number }>>({});
  const [weightsReport, setWeightsReport] = useState<Pob2SlotWeightsReport | null>(null);
  const [computingWeights, setComputingWeights] = useState(false);

  const [searching, setSearching] = useState(false);
  const searchGeneration = useRef(0);
  const [progressText, setProgressText] = useState<string>('');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [desktopNoticeUrl, setDesktopNoticeUrl] = useState<string | null>(null);
  const [ranked, setRanked] = useState<RankedTrade2Candidate[]>([]);
  const [paretoOnly, setParetoOnly] = useState(false);
  const [multiSlotPool, setMultiSlotPool] = useState<Map<string, { candidate: GearUpgradeCandidate; ranked: RankedTrade2Candidate }>>(() => new Map());
  const [dictionary, setDictionary] = useState<readonly TradeStatDictionaryEntry[] | undefined>(undefined);
  const [rateLimit, setRateLimit] = useState<Trade2RateLimitStatus>(() => getTrade2RateLimitStatus(realm));
  const [savedSearches, setSavedSearches] = useState<TradeSearchPreset[]>(() => loadTradeSearchPresets());

  useEffect(() => {
    searchGeneration.current += 1;
    setSearching(false);
    setRanked([]);
  }, [slotId, objective, maxExalt, priceCurrency, realm, securableOnly]);

  useEffect(() => {
    if (controlledSlotId) setSlotId(controlledSlotId);
  }, [controlledSlotId]);
  useEffect(() => {
    if (controlledObjective) setObjective(controlledObjective);
  }, [controlledObjective]);
  useEffect(() => {
    if (controlledMaxExalt !== undefined) {
      setMaxExalt(controlledMaxExalt);
      setPriceCurrency('exalted');
    }
  }, [controlledMaxExalt]);
  useEffect(() => {
    if (controlledRealm) setRealm(controlledRealm);
  }, [controlledRealm]);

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

  const divineRate = useMemo(
    () => store.marketRates.items.find((i) => i.id === 'divine')?.priceEx ?? null,
    [store.marketRates.items],
  );

  const effectiveMaxBudgetEx = useMemo(() => {
    if (maxExalt <= 0) return null;
    if (priceCurrency === 'divine') {
      return divineRate && divineRate > 0 ? Math.round(maxExalt * divineRate) : null;
    }
    return maxExalt;
  }, [maxExalt, priceCurrency, divineRate]);

  useEffect(() => {
    if (ranked.length === 0) return;
    setMultiSlotPool((prev) => {
      const next = new Map(prev);
      for (const cand of ranked) {
        if (cand.eligibilityStatus === 'violated' || cand.listing.priceEx === null || cand.listing.priceEx <= 0) continue;
        const candidate: GearUpgradeCandidate = {
          id: cand.listing.id,
          slotId,
          nameKo: cand.listing.name,
          nameEn: cand.listing.baseType,
          costEx: cand.listing.priceEx,
          dpsGainPct: cand.dpsDeltaPct,
          ehpGainPct: cand.ehpDeltaPct,
          minMaxHitGainPct: Math.min(cand.ehpDeltaPct, cand.eleResDeltaPct),
          resGapFixCount: cand.eleResDeltaPct > 0 ? 1 : 0,
          verifiedByPob2: cand.evalSource === 'pob2',
        };
        next.set(`${slotId}:${cand.listing.id}`, { candidate, ranked: cand });
      }
      return next;
    });
  }, [ranked, slotId]);

  const paretoInfoById = useMemo(() => {
    const candidates: GearUpgradeCandidate[] = ranked
      .filter((c) => c.listing.priceEx !== null && c.listing.priceEx > 0)
      .map((c) => ({
        id: c.listing.id,
        slotId,
        nameKo: c.listing.name,
        nameEn: c.listing.baseType,
        costEx: c.listing.priceEx ?? 0,
        dpsGainPct: c.dpsDeltaPct,
        ehpGainPct: c.ehpDeltaPct,
        minMaxHitGainPct: Math.min(c.ehpDeltaPct, c.eleResDeltaPct),
        resGapFixCount: c.eleResDeltaPct > 0 ? 1 : 0,
        verifiedByPob2: c.evalSource === 'pob2',
      }));
    const shortlist = extractParetoShortlist(candidates, { maxShortlist: 24, maxBudgetEx: effectiveMaxBudgetEx });
    return new Map(shortlist.map((entry) => [entry.id, entry]));
  }, [ranked, slotId, effectiveMaxBudgetEx]);

  const multiSlotParetoBundle = useMemo(() => {
    if (effectiveMaxBudgetEx === null || effectiveMaxBudgetEx <= 0) return null;
    const allCandidates = [...multiSlotPool.values()].map((v) => v.candidate);
    if (allCandidates.length === 0) return null;
    const shortlist = extractParetoShortlist(allCandidates, { maxShortlist: 24, maxBudgetEx: effectiveMaxBudgetEx });
    if (shortlist.length === 0) return null;
    const paretoObj = objective === 'ehp' ? 'defense' : objective === 'dps' ? 'dps' : 'balanced';
    return buildOptimalMultiSlotBundle(shortlist, effectiveMaxBudgetEx, paretoObj);
  }, [multiSlotPool, effectiveMaxBudgetEx, objective]);

  const displayedRanked = useMemo(
    () => (paretoOnly ? ranked.filter((c) => paretoInfoById.get(c.listing.id)?.paretoRank === 1) : ranked),
    [paretoOnly, ranked, paretoInfoById],
  );

  const pobAvailable = Boolean(store.pobPrecise?.view.available && store.pobPrecise?.withBuild);
  const buildRevision = useMemo(() => fingerprintBuildState(store.pob2State), [store.pob2State]);
  const slotCategory = useMemo(
    () => inferSlotTradeCategory(slotId, store.pob2State, store.pob2Bundle),
    [slotId, store.pob2State, store.pob2Bundle],
  );

  useEffect(() => {
    searchGeneration.current += 1;
    setSearching(false);
    setRanked([]);
    setMultiSlotPool(new Map());
  }, [store.selectedLeague, buildRevision]);

  const runSwapPower: Pob2ItemSwapRunner | null = useMemo(() => {
    if (!pobAvailable || !store.pobPrecise?.withBuild) return null;
    return (raw, pobSlot) =>
      store.pobPrecise.withBuild((call) => call<PobItemSwapPower>('itemSwapPower', { raw, slot: pobSlot }));
  }, [pobAvailable, store.pobPrecise]);

  useEffect(() => {
    let cancelled = false;
    setComputingWeights(true);
    void computePob2SlotStatWeights({
      state: store.pob2State,
      slotId,
      objective,
      buildRevision,
      bundle: store.pob2Bundle,
      report: store.pob2Report,
      runItemSwapPower: runSwapPower,
    })
      .then((res) => {
        if (cancelled) return;
        setWeightsReport(res);
        setCustomWeights({});
      })
      .finally(() => {
        if (!cancelled) setComputingWeights(false);
      });
    return () => {
      cancelled = true;
    };
  }, [store.pob2State, slotId, objective, buildRevision, store.pob2Bundle, store.pob2Report, runSwapPower]);

  const effectiveWeights = useMemo(() => {
    if (!weightsReport) return [];
    return weightsReport.weights.map((row) => {
      const custom = customWeights[row.id];
      const enabled = custom ? custom.enabled : row.tradeWeight > 0;
      const weight = custom ? custom.weight : row.tradeWeight;
      return { ...row, enabled, weight };
    });
  }, [weightsReport, customWeights]);

  const weightedQuery = useMemo(() => {
    const activeTerms = effectiveWeights
      .filter((w) => w.enabled && w.weight > 0)
      .slice(0, 8)
      .map((w) => ({ statId: w.statId, weight: w.weight }));
    return buildWeightedSumTrade2Query(slotId, activeTerms, {
      category: slotCategory,
      securableOnly,
      maxExaltPrice: maxExalt > 0 ? maxExalt : undefined,
      priceCurrency,
      minWeightedSum: weightsReport?.minWeightedSum ?? 30,
    });
  }, [effectiveWeights, slotId, slotCategory, securableOnly, maxExalt, priceCurrency, weightsReport?.minWeightedSum]);

  const liveApiQuery = useMemo(() => {
    const activeTerms = effectiveWeights
      .filter((w) => w.enabled && w.weight > 0)
      .slice(0, 5)
      .map((w) => ({ statId: w.statId, weight: w.weight }));
    return buildWeightedSumTrade2Query(slotId, activeTerms, {
      category: slotCategory,
      securableOnly,
      maxExaltPrice: maxExalt > 0 ? maxExalt : undefined,
      priceCurrency,
      anonymousSafe: true,
    });
  }, [effectiveWeights, slotId, slotCategory, securableOnly, maxExalt, priceCurrency]);

  const browserUrl = useMemo(
    () => buildTrade2BrowserUrl(store.selectedLeague, weightedQuery, realm),
    [store.selectedLeague, weightedQuery, realm],
  );

  const handleSearchAndRank = async () => {
    const generation = ++searchGeneration.current;
    setSearching(true);
    setSearchError(null);
    setDesktopNoticeUrl(null);
    setProgressText('공식 거래소 매물 검색 중…');
    try {
      const res = await searchAndFetchTrade2Listings(store.selectedLeague, liveApiQuery, {
        realm,
        maxResults: 12,
      });
      if (generation !== searchGeneration.current) return;
      setRateLimit(res.rateLimit);
      if (!res.ok) {
        setSearchError(res.error);
        if (res.desktopRequired) setDesktopNoticeUrl(res.browserUrl);
        setRanked([]);
        return;
      }

      const listings = convertTrade2EntriesToPobListings(res.data.entries, {
        divineExRate: divineRate,
        marketRates: store.marketRates,
        league: store.selectedLeague,
      });
      if (listings.length === 0) {
        setRanked([]);
        setSearchError('조건에 맞는 라이브 매물이 없습니다. 예산이나 선택한 옵션 가중치를 조정해 보세요.');
        return;
      }

      setProgressText(`PoB2 실측 순위 계산 중 (0/${listings.length})…`);
      const scored = await rankLiveListingsWithPob2({
        listings,
        state: store.pob2State,
        slotId,
        objective,
        bundle: store.pob2Bundle,
        report: store.pob2Report,
        dictionary,
        runItemSwapPower: runSwapPower,
        onProgress: (done, total) => {
          if (generation === searchGeneration.current) setProgressText(`PoB2 실측 순위 계산 중 (${done}/${total})…`);
        },
      });
      if (generation === searchGeneration.current) setRanked(scored);
    } finally {
      if (generation === searchGeneration.current) {
        setSearching(false);
        setProgressText('');
      }
    }
  };

  const handleCopyWhisper = async (candidate: RankedTrade2Candidate) => {
    const fallbackWhisper =
      realm === 'kakao'
        ? `@${candidate.listing.accountName} 안녕하세요, ${store.selectedLeague} 리그의 ${candidate.listing.name} (${candidate.listing.priceAmount} ${candidate.listing.priceCurrency}) 구매하고 싶습니다.`
        : `@${candidate.listing.accountName} Hi, I would like to buy your ${candidate.listing.name} listed for ${candidate.listing.priceAmount} ${candidate.listing.priceCurrency} in ${store.selectedLeague}`;
    const whisper = candidate.listing.whisper ?? fallbackWhisper;
    const ok = await writeClipboard(whisper);
    store.pushToast(
      ok ? 'jade' : 'crimson',
      ok ? '거래 귓속말 복사 완료' : '귓속말 복사 실패',
      candidate.listing.name,
    );
  };

  const applySavedSearch = (preset: TradeSearchPreset) => {
    if (preset.league !== store.selectedLeague) {
      store.pushToast('crimson', '리그 불일치', `${preset.league} 저장 조건은 현재 ${store.selectedLeague}에 적용하지 않습니다.`);
      return;
    }
    setSlotId(preset.slotId);
    setObjective(preset.objective);
    setMaxExalt(preset.maxPrice);
    setPriceCurrency(preset.priceCurrency);
    setRealm(preset.realm);
    setSecurableOnly(preset.securableOnly);
  };

  const saveCurrentSearch = () => {
    if (!(maxExalt > 0)) return;
    const objectiveKo = objective === 'dps' ? 'DPS 우선' : objective === 'ehp' ? '생존 우선' : '종합';
    const id = [store.selectedLeague, slotId, objective, priceCurrency, realm].join(':');
    try {
      const next = saveTradeSearchPreset({
        id,
        nameKo: `${GEAR_SLOT_LABELS_KO[slotId]} · ${maxExalt} ${priceCurrency === 'divine' ? '디바인' : '엑잘'} · ${objectiveKo}`,
        league: store.selectedLeague,
        slotId,
        objective,
        maxPrice: maxExalt,
        priceCurrency,
        realm,
        securableOnly,
        updatedAt: new Date().toISOString(),
      });
      setSavedSearches(next);
      store.pushToast('jade', '검색 조건 저장', `${store.selectedLeague} · ${maxExalt} ${priceCurrency === 'divine' ? '디바인' : '엑잘'}`);
    } catch (error) {
      store.pushToast('crimson', '검색 조건 저장 실패', error instanceof Error ? error.message : String(error));
    }
  };

  const handleAddCandidateToCart = (candidate: RankedTrade2Candidate, targetSlotId: GearSlotId = slotId): boolean => {
    if (candidate.eligibilityStatus === 'violated') {
      store.pushToast(
        'crimson',
        '장착 불가 매물',
        candidate.requirementNote ?? '능력치·레벨 요구 조건이 부족합니다.',
      );
      return false;
    }
    const resolvedPriceEx =
      candidate.listing.priceEx ??
      (candidate.listing.priceCurrency === 'exalted' && candidate.listing.priceAmount > 0
        ? candidate.listing.priceAmount
        : null);
    if (!resolvedPriceEx || resolvedPriceEx <= 0) {
      store.pushToast(
        'crimson',
        '환율 확인 필요',
        '디바인 매물 가격을 엑잘로 환산할 수 없습니다. 상단 시세를 갱신하거나 수동 환율을 입력한 뒤 다시 담아 주세요.',
      );
      return false;
    }
    const priceEx = Math.max(1, resolvedPriceEx);
    const priceDivine =
      candidate.listing.priceCurrency === 'divine' && candidate.listing.priceAmount > 0
        ? candidate.listing.priceAmount
        : undefined;
    try {
      store.addListingCandidate({
        slotId: targetSlotId,
        rawText: toPob2EnglishItemText(candidate.listing.pobRawText, dictionary),
        priceEx,
        ...(priceDivine ? { priceDivine } : {}),
      });
      store.pushToast(
        'jade',
        '장바구니 후보 추가',
        `${GEAR_SLOT_LABELS_KO[targetSlotId]} · ${candidate.listing.name} (${priceEx.toLocaleString()} 엑잘)${
          candidate.eligibilityStatus === 'unknown' ? ' · 착용 조건 직접 확인' : ''
        }`,
      );
      return true;
    } catch (err) {
      store.pushToast('crimson', '장바구니 추가 실패', err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  return (
    <section className="panel" aria-label="PoB2 네이티브 스탯 가중치 · 실시간 매물 업그레이드 순위" style={{ minWidth: 0, maxWidth: '100%' }}>
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <h2 className="panel-title">
            <Sparkles size={15} style={{ marginRight: 6, verticalAlign: -3, color: 'var(--gold)' }} />
            실시간 매물 업그레이드 순위
          </h2>
          <span className="panel-hint">
            {weightsReport?.source === 'pob2'
              ? '정밀 장착 시뮬레이션 기반 (1.0 / 0.5 모두 지원)'
              : weightsReport?.source === 'ts_calc'
                ? '내장 계산기 기반 옵션 중요도'
                : '부위별 기본 옵션 중요도 (정밀 엔진 연결 시 자동 전환)'}
          </span>
        </div>

        <div className="segmented" role="group" aria-label="라이브 랭커 목표" style={{ flexWrap: 'wrap', maxWidth: '100%' }}>
          {(
            [
              { id: 'balanced', label: '종합' },
              { id: 'dps', label: '화력 우선' },
              { id: 'ehp', label: '생존 우선' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`segmented-btn ${objective === opt.id ? 'active' : ''}`}
              style={{ padding: '3px 9px', fontSize: 12 }}
              onClick={() => {
                setObjective(opt.id);
                onObjectiveChange?.(opt.id);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))', gap: 8, alignItems: 'end' }}>
          <label className="calc-field" style={{ minWidth: 0 }}>
            대상 부위
            <select
              className="select"
              style={{ width: '100%', minWidth: 0 }}
              aria-label="라이브 랭커 대상 부위"
              value={slotId}
              onChange={(e) => {
                const next = e.target.value as GearSlotId;
                setSlotId(next);
                onSlotChange?.(next);
              }}
            >
              {SLOTS.map((sid) => (
                <option key={sid} value={sid}>
                  {GEAR_SLOT_LABELS_KO[sid]}
                </option>
              ))}
            </select>
          </label>
          <label className="calc-field" style={{ minWidth: 0 }}>
            최대 가격
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', minWidth: 0 }}><NumericInput
              min={0}
              allowEmpty
              emptyFallback={0}
              className="input num"
              style={{ flex: '1 1 70px', minWidth: 0 }}
              aria-label="라이브 랭커 최대 예산"
              value={maxExalt > 0 ? maxExalt : null}
              onChangeNullable={(v) => {
                const next = v ?? 0;
                setMaxExalt(next);
                if (priceCurrency === 'exalted') onMaxExaltChange?.(next);
              }}
            /><select className="select" style={{ flex: '0 1 auto', minWidth: 0, maxWidth: '100%' }} aria-label="라이브 랭커 가격 화폐" value={priceCurrency}
              onChange={(e) => setPriceCurrency(e.target.value as 'exalted' | 'divine')}>
              <option value="exalted">엑잘</option><option value="divine">디바인</option>
            </select></div>
          </label>
          <label className="calc-field" style={{ minWidth: 0 }}>
            거래소 서버
            <select
              className="select"
              style={{ width: '100%', minWidth: 0 }}
              aria-label="라이브 랭커 거래소 서버"
              value={realm}
              onChange={(e) => {
                const next = e.target.value as Trade2Realm;
                setRealm(next);
                onRealmChange?.(next);
              }}
            >
              <option value="kakao">카카오 (한글)</option>
              <option value="global">글로벌 (영문)</option>
            </select>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, paddingBottom: 7 }}>
            <input
              type="checkbox"
              checked={securableOnly}
              onChange={(e) => setSecurableOnly(e.target.checked)}
            />
            즉시 구매만
          </label>
        </div>

        {/* Stat Weights Table with user-editable toggle & weight */}
        {computingWeights && !weightsReport ? (
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>내 빌드에 맞는 부위별 옵션 효율을 계산하는 중…</div>
        ) : (
          <details open={store.displayPrefs?.uiMode === 'expert'} style={{ minWidth: 0, maxWidth: '100%' }}>
            <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600 }}>
              세부 옵션별 가중치 미세 조정 ({effectiveWeights.filter((r) => r.enabled).length}개 옵션 자동 선택됨 · 선택)
            </summary>
            <div className="table-x-scroll" style={{ marginTop: 8 }}>
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>포함</th>
                    <th>옵션</th>
                    <th className="right">공격 기여</th>
                    <th className="right">생존 기여</th>
                    <th className="right">거래소 가중값</th>
                  </tr>
                </thead>
                <tbody>
                  {effectiveWeights.slice(0, 8).map((row) => (
                    <tr key={row.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={row.enabled}
                          aria-label={`${row.labelKo} 검색 포함`}
                          onChange={(e) =>
                            setCustomWeights((prev) => ({
                              ...prev,
                              [row.id]: { enabled: e.target.checked, weight: row.weight },
                            }))
                          }
                        />
                      </td>
                      <td className="cell-strong">{row.labelKo}</td>
                      <td className="right num" style={{ color: row.dpsGainPct > 0 ? 'var(--gold-bright)' : 'var(--text-muted)' }}>
                        {fmtSigned(row.dpsGainPct)}%
                      </td>
                      <td className="right num" style={{ color: row.ehpGainPct > 0 ? 'var(--jade)' : 'var(--text-muted)' }}>
                        {fmtSigned(row.ehpGainPct)}%
                      </td>
                      <td className="right">
                        <NumericInput
                          min={0}
                          emptyFallback={0}
                          className="input num"
                          style={{ width: 76, minHeight: 28, padding: '3px 6px', fontSize: 12, textAlign: 'right' }}
                          aria-label={`${row.labelKo} 가중값`}
                          value={row.weight}
                          onChangeValue={(weight) =>
                            setCustomWeights((prev) => ({
                              ...prev,
                              [row.id]: { enabled: row.enabled, weight },
                            }))
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className={`btn btn-sm ${store.isDesktop ? 'btn-primary' : ''}`}
            style={{ whiteSpace: 'normal', maxWidth: '100%', textAlign: 'left', height: 'auto' }}
            disabled={searching || rateLimit.inCooldown}
            title={
              !store.isDesktop
                ? '실시간 공식 거래소 자동 조회는 데스크톱 앱 전용입니다. 웹에서는 옆의 [공홈 가중합 검색 열기]를 이용해 주세요.'
                : undefined
            }
            onClick={() => void handleSearchAndRank()}
          >
            {searching ? (
              <>
                <RefreshCw size={13} /> {progressText || '검색 중…'}
              </>
            ) : rateLimit.inCooldown ? (
              <>
                <Clock size={13} /> 요청 대기 ({rateLimit.cooldownRemainingSec}초)
              </>
            ) : (
              <>
                <Search size={13} /> 실제 매물 검색 &amp; PoB2 실측 순위{!store.isDesktop ? ' (데스크톱 전용)' : ''}
              </>
            )}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${store.isDesktop ? '' : 'btn-primary'}`}
            onClick={() => void openAllowedExternalUrl(browserUrl)}
          >
            <ExternalLink size={13} /> 공홈 가중합 검색 열기
          </button>
          <button type="button" className="btn btn-sm" disabled={maxExalt <= 0} onClick={saveCurrentSearch}>
            현재 조건 저장
          </button>
          <select className="select" style={{ maxWidth: '100%', minWidth: 0 }} aria-label="저장한 거래 검색 조건" value=""
            onChange={(e) => {
              const preset = savedSearches.find((row) => row.id === e.target.value);
              if (preset) applySavedSearch(preset);
            }}>
            <option value="">저장 조건 다시 열기…</option>
            {savedSearches.filter((preset) => preset.league === store.selectedLeague).map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.league} · {preset.nameKo}</option>
            ))}
          </select>
        </div>

        {desktopNoticeUrl && (
          <div className="panel-body" role="status" style={{ background: 'var(--bg-input)', borderRadius: 6 }}>
            <p style={{ margin: '0 0 8px', fontSize: 12.5 }}>{searchError}</p>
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
          <div role="alert" style={{ color: 'var(--crimson)', fontSize: 12.5 }}>
            {searchError}
          </div>
        )}

        {ranked.length === 0 && !searching && !searchError && !desktopNoticeUrl && (
          <div className="empty-state-box">
            <strong>바꾸고 싶은 부위와 예산만 고르고 검색해 보세요</strong>
            <span>
              {store.isDesktop
                ? <>위 <strong>실제 매물 검색 &amp; PoB2 실측 순위</strong> 버튼을 누르면 내 캐릭터에 직접 끼워 봤을 때 가장 효율이 좋은 거래소 매물을 순서대로 보여줍니다.</>
                : <>웹 브라우저에서는 공식 거래소 보안 정책으로 실시간 자동 조회가 제한됩니다. 위 <strong>공홈 가중합 검색 열기</strong> 버튼으로 검색한 뒤 마음에 드는 매물을 Ctrl+C로 복사해 장바구니에 담아 비교해 보세요.</>}
            </span>
          </div>
        )}

        {ranked.length > 0 && (
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span className="panel-hint" title="파레토 최적: 같은 예산 안에서 더 나은 대안이 없는 최고 효율 후보">
                최적 추천 후보 (파레토 · 공격·생존·저항·가성비 종합 상위):{' '}
                <strong>{[...paretoInfoById.values()].filter((p) => p.paretoRank === 1).length}건</strong> / 전체 {ranked.length}건
              </span>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }} title="같은 예산 안에서 더 나은 대안이 없는 최고 효율 후보만 표시">
                <input type="checkbox" checked={paretoOnly} onChange={(e) => setParetoOnly(e.target.checked)} />
                핵심 추천 매물만 보기
              </label>
            </div>
            <div className="table-x-scroll">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>순위 · 매물</th>
                    <th className="right">가격</th>
                    <th className="right">공격 변화</th>
                    <th className="right" title="실질 생존 체력(EHP) — 저항·방어도·회피를 합산해 버틸 수 있는 총 피해">생존 변화</th>
                    <th className="right">가성비 (딜%/엑잘)</th>
                    <th>착용 조건</th>
                    <th className="right">작업</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedRanked.map((cand, index) => {
                    const pareto = paretoInfoById.get(cand.listing.id);
                    return (
                  <tr key={cand.listing.id}>
                    <td>
                      <div className="cell-strong" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span>#{index + 1} {cand.listing.name}</span>
                        {pareto?.paretoRank === 1 && (
                          <span className="tag tag-gold">
                            추천 · {pareto.profileTag === 'dps' ? '딜 최고' : pareto.profileTag === 'defense' ? '생존 최고' : pareto.profileTag === 'budget' ? '가성비 최고' : '균형 추천'}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {cand.listing.baseType} · 아이템 Lv.{cand.listing.ilvl} ·{' '}
                        {cand.listing.securable ? '즉시구매' : '귓속말'}
                      </div>
                    </td>
                    <td className="right num nowrap">
                      {cand.listing.priceEx !== null
                        ? `${cand.listing.priceEx.toLocaleString()} 엑잘`
                        : `${cand.listing.priceAmount} ${cand.listing.priceCurrency}`}
                    </td>
                    <td className="right num nowrap" style={{ color: cand.dpsDeltaPct >= 0 ? 'var(--gold-bright)' : 'var(--crimson)' }}>
                      {fmtSigned(cand.dpsDeltaPct)}%
                    </td>
                    <td className="right num nowrap" style={{ color: cand.ehpDeltaPct >= 0 ? 'var(--jade)' : 'var(--crimson)' }}>
                      {fmtSigned(cand.ehpDeltaPct)}%
                    </td>
                    <td className="right num nowrap">
                      {cand.dpsPerEx !== null ? cand.dpsPerEx.toFixed(2) : '—'}
                    </td>
                    <td className="nowrap">
                      {cand.eligibilityStatus === 'satisfied' ? (
                        <span className="tag tag-jade">
                          충족 (원소 {fmtSigned(cand.eleResDeltaPct)}%)
                        </span>
                      ) : cand.eligibilityStatus === 'unknown' ? (
                        <span className="tag tag-gold">{cand.requirementNote ?? '확인 불가'}</span>
                      ) : (
                        <span className="tag tag-crimson">{cand.requirementNote ?? '요구치 부족'}</span>
                      )}
                    </td>
                    <td className="right nowrap">
                      <div style={{ display: 'inline-flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="현재 조건의 공식 가중합 거래소 검색 페이지 열기 (개별 매물 거래는 옆 귓속말 복사 이용)"
                          onClick={() => void openAllowedExternalUrl(browserUrl)}
                        >
                          <ExternalLink size={12} /> 가중합 거래소 열기
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="구매 귓속말 복사"
                          onClick={() => void handleCopyWhisper(cand)}
                        >
                          <Copy size={12} /> 귓속말
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          title={
                            cand.eligibilityStatus === 'violated'
                              ? (cand.requirementNote ?? '능력치 요구가 부족합니다')
                              : cand.eligibilityStatus === 'unknown'
                                ? '장바구니에 담기 (착용 조건 직접 확인)'
                                : '장바구니에 담기'
                          }
                          disabled={cand.eligibilityStatus === 'violated'}
                          onClick={() => handleAddCandidateToCart(cand)}
                        >
                          <ShoppingCart size={12} /> 담기
                        </button>
                      </div>
                    </td>
                  </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {multiSlotPool.size > 0 && (effectiveMaxBudgetEx === null || effectiveMaxBudgetEx <= 0) && (
              <div className="sub-card" role="status" style={{ padding: 10, fontSize: 12, color: 'var(--text-secondary)' }}>
                {priceCurrency === 'divine' && (!divineRate || divineRate <= 0)
                  ? '디바인 환율이 연동되지 않아 다부위 예산 조합 계산을 건너뛰었습니다. 상단 시세를 갱신하거나 엑잘 예산을 입력해 주세요.'
                  : '다부위 추천 조합을 계산하려면 위 최대 가격(예산)을 0보다 크게 입력해 주세요.'}
              </div>
            )}
            {multiSlotParetoBundle && multiSlotParetoBundle.items.length > 0 && (
              <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                    <Sparkles size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                    예산 맞춤 다부위 추천 조합 ({multiSlotParetoBundle.items.length}부위 · 총 {multiSlotParetoBundle.totalCostEx} 엑잘 / 남은 예산 {multiSlotParetoBundle.remainingBudgetEx} 엑잘)
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      let added = 0;
                      for (const item of multiSlotParetoBundle.items) {
                        const found = multiSlotPool.get(`${item.slotId}:${item.id}`);
                        if (found && handleAddCandidateToCart(found.ranked, item.slotId)) {
                          added += 1;
                        }
                      }
                      if (added > 0) {
                        store.pushToast(
                          added === multiSlotParetoBundle.items.length ? 'jade' : 'gold',
                          `추천 조합 ${added}/${multiSlotParetoBundle.items.length}건 장바구니에 담기 완료`,
                          `총 ${multiSlotParetoBundle.totalCostEx} 엑잘`,
                        );
                      }
                    }}
                  >
                    <ShoppingCart size={12} /> 추천 조합 한 번에 담기
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
                  <span className="tag tag-gold">합산 공격력 {fmtSigned(multiSlotParetoBundle.combinedDpsGainPct)}%</span>
                  <span className="tag tag-jade">합산 생존력 {fmtSigned(multiSlotParetoBundle.combinedEhpGainPct)}%</span>
                  {multiSlotParetoBundle.items.map((item) => (
                    <span key={`${item.slotId}-${item.id}`} className="tag">
                      {GEAR_SLOT_LABELS_KO[item.slotId]}: {item.nameKo} ({item.costEx} 엑잘)
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
