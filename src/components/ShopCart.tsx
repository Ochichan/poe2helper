import type { CartReply, CartRequest } from '../engine/partialCartWorker';
import type { ShopBases } from '../engine/shopNames';
import { loadShopBaseNames } from '../services/shopBaseNamesLoader';
import { ClipboardPaste, ShoppingCart, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import { buildListingComparisonPrompt } from './ListingCollectionPanel';
import { GEAR_SLOT_LABELS_KO, guessGearSlotFromItemText } from '../data/poe2ItemCatalog';
import { isCompleteBuildState } from '../engine/buildStateGuard';
import { liveDivineRate, priceListings } from '../engine/shopPlan';
import {
  compareVerifiableItemStats,
  findPartialBudgetCombinations,
  parseShopCartPaste,
  quotePriceEx,
  similarListingUrl,
  type ShopCartCurrency,
} from '../engine/shopCart';
import { resolveEffectiveGear } from '../engine/pob2Engine';
import {
  prepareListingQuotes,
  searchListings,
  type ListingSearchResult,
} from '../engine/listingSearch';
import {
  buildOptimalMultiSlotBundle,
  extractParetoShortlist,
  type MultiSlotBundleResult,
  type ParetoCandidateResult,
} from '../engine/paretoGearOptimizer';
import { buildIncompleteBuildShortlist, verifyListingShortlist } from '../engine/listingVerification';
import { exportPob2XmlDetailed, pob2VerificationBlockers } from '../engine/pob2XmlCodec';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { readClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { isNonFatalPobExportWarning, withPobBuildState } from '../store/usePobPrecise';
import type { GearSlotId } from '../types/pob2';

export interface ShopCartProps {
  store: AppStore;
  budgetEx: number | null;
  objective: 'balanced' | 'dps' | 'ehp';
  minEleResPct?: number;
  minChaosResPct?: number;
  requireSpiritNonNegative?: boolean;
  /** Explicit caller quote wins over the live market quote, including in offline views. */
  divineRate?: number | null;
  /** A parent-routed, user-initiated paste event. Each new object is consumed once. */
  korean?: boolean;
  active?: boolean;
  pastedItem?: { text: string };
  autoOptimizeKey?: number;
}

const OBJECTIVE_KO = { balanced: '균형', dps: '공격', ehp: '생존' } as const;

function itemName(rawText: string): string {
  // The table only needs the header. Avoid tokenizing all 50 item bodies on
  // the UI thread while the worker is parsing them.
  let first = '';
  let afterRarity = false;
  for (const [raw] of rawText.matchAll(/[^\r\n]+/g)) {
    const line = raw.trim();
    if (!line || /^-{4,}$/.test(line)) continue;
    if (afterRarity) return line;
    first ||= line;
    afterRarity = /^(?:Rarity|아이템 희귀도)\s*:/i.test(line);
  }
  return afterRarity || !first ? '붙여넣은 매물' : first;
}

function formatValues(values: number[] | null): string {
  if (!values) return '없음';
  return values.map((value) => Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 3 })).join(' ~ ');
}

function formatDelta(values: number[]): string {
  return values.map((value) => `${value > 0 ? '+' : ''}${Number.isInteger(value) ? value.toLocaleString() : value.toFixed(2)}`).join(' ~ ');
}

// Reuse the bundled worker across budget changes. Never show a previous
// league, build or budget's results while a new request is in flight.
function usePartialCart(args: CartRequest['args'] | null) {
  const worker = useRef<Worker | null>(null);
  const generation = useRef(0);
  const [reply, setReply] = useState<{ args: CartRequest['args']; results: CartReply['results'] }>();
  const [fallback, setFallback] = useState(typeof Worker === 'undefined');

  useEffect(() => () => {
    worker.current?.terminate();
    worker.current = null;
  }, []);
  useEffect(() => {
    if (!args || fallback) return;
    const id = ++generation.current;
    const unavailable = () => {
      worker.current?.terminate();
      worker.current = null;
      setFallback(true);
    };
    try {
      worker.current ??= new Worker(new URL('../engine/partialCartWorker.ts', import.meta.url), { type: 'module' });
      worker.current.onmessage = ({ data }: MessageEvent<CartReply>) => {
        if (data.id === id) setReply({ args, results: data.results });
      };
      worker.current.onerror = unavailable;
      worker.current.onmessageerror = unavailable;
      worker.current.postMessage({ id, args } satisfies CartRequest);
    } catch {
      unavailable();
    }
  }, [args, fallback]);

  return useMemo(() => {
    if (!args) return [];
    if (fallback) return findPartialBudgetCombinations(...args);
    return reply?.args === args ? reply.results : null;
  }, [args, fallback, reply]);
}

export function ShopCart({ store, budgetEx, objective, minEleResPct, minChaosResPct,
  requireSpiritNonNegative = true, divineRate, pastedItem, korean = true, active = true, autoOptimizeKey }: ShopCartProps) {
  const [draft, setDraft] = useState('');
  const [slotId, setSlotId] = useState<GearSlotId>('weapon');
  const [priceAmount, setPriceAmount] = useState('');
  const [currency, setCurrency] = useState<ShopCartCurrency>('ex');
  const fallbackRate = liveDivineRate(store.marketRates, store.selectedLeague);
  const effectiveRate = divineRate !== undefined ? divineRate : fallbackRate;
  const [selectedId, setSelectedId] = useState<string | null>(store.listingCandidates[0]?.id ?? null);
  const [errorKo, setErrorKo] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchSummary, setSearchSummary] = useState('');
  const [completeResult, setCompleteResult] = useState<{
    names: string[];
    costEx: number;
    before: { dps: number; ehp: number; eleResPct: number };
    after: { dps: number; ehp: number; eleResPct: number };
    engine: '간이 추정' | 'PoB2 정밀';
    paretoShortlist?: ParetoCandidateResult[];
    paretoBundle?: MultiSlotBundleResult | null;
  } | null>(null);
  const searchGeneration = useRef(0);
  const searchAbort = useRef<AbortController | null>(null);
  const consumedPaste = useRef<{ text: string } | null>(null);
  const lastAutoOptimizeKey = useRef<number | undefined>(undefined);

  const leagueListings = useMemo(
    () => store.listingCandidates.filter((listing) => listing.league === store.selectedLeague),
    [store.listingCandidates, store.selectedLeague],
  );

  const priced = useMemo(() => priceListings(leagueListings, effectiveRate), [leagueListings, effectiveRate]);
  useEffect(() => {
    searchAbort.current?.abort();
    searchGeneration.current += 1;
    setSearchSummary('');
    setCompleteResult(null);
    setSearching(false);
  }, [budgetEx, objective, minEleResPct, minChaosResPct, requireSpiritNonNegative, store.pob2State, priced]);
  useEffect(() => () => searchAbort.current?.abort(), []);

  const amountNumber = Number(priceAmount);
  const convertedPrice = quotePriceEx(amountNumber, currency, effectiveRate);
  const selected = leagueListings.find((listing) => listing.id === selectedId) ?? leagueListings[0] ?? null;
  const [bases, setBases] = useState<ShopBases>([]);
  const hasQuotes = leagueListings.length > 0;
  useEffect(() => {
    if (!active || !hasQuotes || bases.length) return;
    let cancelled = false;
    void loadShopBaseNames().then(names => { if (!cancelled) setBases(names); }).catch(() => {
      // Keep the bundled names and category fallback if the extended catalogue is unavailable.
    });
    return () => { cancelled = true; };
  }, [active, hasQuotes, bases.length]);
  const completeBuild = Boolean(
    store.pob2Bundle &&
    store.pob2Report?.calculation.completeDpsAvailable &&
    store.pob2State?.patchMode !== '1.0' &&
    store.pob2Bundle.tree.version !== '1_0' &&
    isCompleteBuildState(store.pob2State),
  );
  const pobNativeAvailable = Boolean(
    store.pob2Bundle &&
    store.pobPrecise?.view.available &&
    isCompleteBuildState(store.pob2State),
  );
  const effectiveGear = useMemo(
    () => isCompleteBuildState(store.pob2State) ? resolveEffectiveGear(store.pob2State) : null,
    [store.pob2State],
  );
  const comparison = useMemo(
    () => selected && effectiveGear ? compareVerifiableItemStats(effectiveGear[selected.slotId], selected.rawText) : [],
    [effectiveGear, selected],
  );
  const partialRequest = useMemo<CartRequest['args'] | null>(() => {
    if (!active || completeBuild || !isCompleteBuildState(store.pob2State) ||
      !priced.length || budgetEx === null || budgetEx <= 0) return null;
    return [store.pob2State, priced, { budgetEx, objective }];
  }, [active, budgetEx, completeBuild, objective, priced, store.pob2State]);
  const partialCombinations = usePartialCart(partialRequest);

  const acceptPaste = (text: string) => {
    try {
      const parsed = parseShopCartPaste(text);
      setDraft(parsed.itemText);
      if (parsed.itemText) setSlotId(guessGearSlotFromItemText(parsed.itemText));
      setPriceAmount('');
      if (parsed.price) {
        setPriceAmount(String(parsed.price.amount));
        setCurrency(parsed.price.currency);
      }
      setErrorKo(parsed.itemText ? '' : '아이템 원문을 찾지 못했습니다.');
    } catch (error) {
      setErrorKo(error instanceof Error ? error.message : '붙여넣은 매물을 해석하지 못했습니다.');
    }
  };

  useEffect(() => {
    if (!pastedItem || consumedPaste.current === pastedItem) return;
    consumedPaste.current = pastedItem;
    acceptPaste(pastedItem.text);
  }, [pastedItem]);

  const handleTextareaPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = event.clipboardData.getData('text/plain');
    if (!text) return;
    event.preventDefault();
    acceptPaste(text);
  };

  const handleClipboardButton = async () => {
    const text = await readClipboard();
    if (!text) {
      setErrorKo('클립보드를 읽지 못했습니다. 입력칸에 Ctrl/Cmd+V로 직접 붙여넣어 주세요.');
      return;
    }
    acceptPaste(text);
  };

  const handleSave = () => {
    if (!draft.trim()) {
      setErrorKo('실제 매물의 아이템 원문을 붙여넣어 주세요.');
      return;
    }
    if (convertedPrice === null) {
      setErrorKo(currency === 'divine' && effectiveRate === null ? 'Divine 가격을 Ex로 바꿀 실제 환율을 입력해 주세요.' : '0보다 큰 가격을 입력해 주세요.');
      return;
    }
    try {
      const { itemText } = parseShopCartPaste(draft);
      const saved = store.addListingCandidate({ slotId, rawText: itemText, priceEx: convertedPrice,
        ...(currency === 'divine' ? { priceDivine: amountNumber } : {}) });
      setSelectedId(saved.id);
      setDraft('');
      setPriceAmount('');
      setErrorKo('');
      store.pushToast('jade', '장비 쇼핑 장바구니에 저장', `${GEAR_SLOT_LABELS_KO[slotId]} · 실제 호가 ${convertedPrice.toLocaleString()} 엑잘`);
    } catch (error) {
      setErrorKo(error instanceof Error ? error.message : '매물을 저장하지 못했습니다.');
    }
  };

  const handleBudgetSearch = async () => {
    if (budgetEx === null || budgetEx < 0 || !store.pob2Bundle || !isCompleteBuildState(store.pob2State)) return;
    searchAbort.current?.abort();
    const controller = new AbortController();
    searchAbort.current = controller;
    const timeoutId = globalThis.setTimeout(() => controller.abort(), 120_000);
    const generation = ++searchGeneration.current;
    setSearching(true);
    setErrorKo('');
    try {
      const options = { budgetEx, objective, minEleResPct, minChaosResPct, requireSpiritNonNegative };
      const bundle = store.pob2Bundle;
      let preciseAudit = '';
      let usedPobPrecise = false;
      let result: ListingSearchResult;
      let excluded: Array<{ id: string; reason: string }>;
      const prepared = await prepareListingQuotes(priced, bundle);
      excluded = prepared.excluded;
      result = await searchListings(
        bundle, store.pob2State, prepared.listings, options, controller.signal,
      );
      if (pobNativeAvailable) {
        const blockers = pob2VerificationBlockers(store.pob2State);
        const xmlCheck = blockers.length === 0 ? exportPob2XmlDetailed(store.pob2State, bundle) : null;
        const fatalExportWarnings = xmlCheck
          ? xmlCheck.warnings.filter((msg) => !isNonFatalPobExportWarning(msg))
          : blockers;
        if (fatalExportWarnings.length > 0) {
          preciseAudit = ` · PoB2 정밀 검증 생략 (${fatalExportWarnings[0]})`;
        } else {
          // In 1.0 mode TS DPS is 0, so also seed shortlist from raw-stat partial combinations & single-slot picks.
          let shortlist = result.precisionShortlist;
          if (!completeBuild) {
            const preparedIds = new Set(prepared.listings.map((item) => item.id));
            const preparedPriced = priced.filter((item) => preparedIds.has(item.id));
            shortlist = buildIncompleteBuildShortlist({
              preparedListings: prepared.listings,
              partialCombinations: findPartialBudgetCombinations(store.pob2State, preparedPriced, { budgetEx, objective }),
              originalShortlist: shortlist,
              baseline: result.baseline,
              budgetEx,
            });
          }
          if (shortlist.length > 0) {
            const precise = await verifyListingShortlist(
              (state, job) => withPobBuildState(state, bundle, job),
              store.pob2State,
              bundle,
              prepared.listings,
              shortlist,
              options,
              controller.signal,
            );
            preciseAudit = ` · 정밀 검증 ${precise.verified}/${precise.attempted}개 · 제외 ${precise.rejected.length}개`;
            result = { ...result, baseline: precise.baseline, top: precise.top };
            usedPobPrecise = precise.verified > 0;
          }
        }
      }
      if (generation !== searchGeneration.current) return;
      const best = completeBuild || usedPobPrecise ? result.top[0] : undefined;
      const baseDps = Math.max(1, result.baseline.dps);
      const baseEhp = Math.max(1, result.baseline.ehp);
      const singleSlotParetoInputs = result.top
        .filter((combo) => combo.picks.length === 1 && combo.costEx > 0)
        .map((combo) => {
          const pick = combo.picks[0];
          const listing = leagueListings.find((row) => row.id === pick.listingId);
          return {
            id: pick.listingId,
            slotId: pick.slotId,
            nameKo: itemName(listing?.rawText ?? ''),
            costEx: combo.costEx,
            dpsGainPct: Number((((combo.metrics.dps - result.baseline.dps) / baseDps) * 100).toFixed(2)),
            ehpGainPct: Number((((combo.metrics.ehp - result.baseline.ehp) / baseEhp) * 100).toFixed(2)),
            minMaxHitGainPct: Number((((combo.metrics.ehp - result.baseline.ehp) / baseEhp) * 100).toFixed(2)),
            resGapFixCount: combo.metrics.eleResPct > result.baseline.eleResPct ? 1 : 0,
            verifiedByPob2: usedPobPrecise,
          };
        });
      const paretoShortlist = extractParetoShortlist(singleSlotParetoInputs, { maxShortlist: 24, maxBudgetEx: budgetEx });
      const paretoObj = objective === 'ehp' ? 'defense' : objective === 'dps' ? 'dps' : 'balanced';
      const rawParetoBundle = paretoShortlist.length > 0 && budgetEx !== null
        ? buildOptimalMultiSlotBundle(paretoShortlist, budgetEx, paretoObj)
        : null;
      const bestPickIds = new Set(best?.picks.map((pick) => pick.listingId) ?? []);
      const paretoIds = rawParetoBundle?.items.map((item) => item.id) ?? [];
      const paretoDuplicatesBest =
        paretoIds.length === bestPickIds.size && paretoIds.every((id) => bestPickIds.has(id));
      const suppressPareto =
        !best ||
        best.picks.length === 0 ||
        (usedPobPrecise && best.picks.length > 1) ||
        !rawParetoBundle ||
        rawParetoBundle.items.length === 0 ||
        paretoDuplicatesBest;
      const paretoBundle = suppressPareto ? null : rawParetoBundle;
      setCompleteResult(best ? {
        names: best.picks.map((pick) => itemName(leagueListings.find((listing) => listing.id === pick.listingId)?.rawText ?? '')),
        costEx: best.costEx,
        before: result.baseline,
        after: best.metrics,
        engine: usedPobPrecise ? 'PoB2 정밀' : '간이 추정',
        paretoShortlist,
        paretoBundle,
      } : null);
      setSearchSummary(best
        ? `${usedPobPrecise ? 'PoB2 정밀 검산' : result.complete ? '전체' : '부분'} · ${result.evaluated.toLocaleString()}개 조합 비교${preciseAudit} · ${best.picks.length ? `추천 ${best.picks.length}개 · ${best.costEx.toLocaleString()} 엑잘` : '현재 장비 유지 추천'}${excluded.length ? ` · 원문 검증 제외 ${excluded.length}개` : ''}`
        : `예산과 조건을 만족하는 조합이 없습니다. ${result.evaluated.toLocaleString()}개 조합 확인${preciseAudit}.`);
    } catch (error) {
      if (generation !== searchGeneration.current) return;
      setErrorKo(error instanceof Error ? error.message : '예산 조합을 계산하지 못했습니다.');
    } finally {
      globalThis.clearTimeout(timeoutId);
      if (generation === searchGeneration.current) setSearching(false);
    }
  };

  const pobState = store.pobPrecise?.view.state;
  const pobAvailableFlag = Boolean(store.pobPrecise?.view.available);
  useEffect(() => {
    if (!autoOptimizeKey || lastAutoOptimizeKey.current === autoOptimizeKey) return;
    if (budgetEx === null || budgetEx <= 0) {
      // Consume immediately when budget/rate is unavailable so a later manual rate edit does not trigger a stale auto-run.
      lastAutoOptimizeKey.current = autoOptimizeKey;
      return;
    }
    if ((completeBuild || pobNativeAvailable) && priced.length > 0) {
      lastAutoOptimizeKey.current = autoOptimizeKey;
      void handleBudgetSearch();
      return;
    }
    const pobWarmingUp = pobAvailableFlag && (pobState === 'idle' || pobState === 'calculating');
    if (priced.length === 0 || !pobWarmingUp) {
      lastAutoOptimizeKey.current = autoOptimizeKey;
    }
  }, [autoOptimizeKey, completeBuild, pobNativeAvailable, pobAvailableFlag, pobState, budgetEx, priced.length]);

  return (
    <section className="panel" aria-label="장비 쇼핑 장바구니">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 className="panel-title"><ShoppingCart size={15} style={{ marginRight: 6, verticalAlign: -3 }} />장비 쇼핑 장바구니</h2>
          <div style={{ marginTop: 3, fontSize: 11.5, color: 'var(--text-muted)' }}>
            {store.selectedLeague} 실제 호가 · {store.pob2State?.patchMode === '1.0' ? '1.0' : store.pob2State?.patchMode ?? '현재'} 장비 슬롯 기준
          </div>
        </div>
        <span className="meta-chip">{leagueListings.length}개</span>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            거래소의 아이템 복사 원문과 판매자 호가를 붙여넣으세요. 가격 줄도 함께 붙이면 자동 입력됩니다.
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void handleClipboardButton()}>
            <ClipboardPaste size={13} /> 수동 클립보드 읽기
          </button>
        </div>
        <textarea
          id="shop-item-paste"
          className="textarea mono"
          rows={7}
          aria-label="상점 매물 아이템 원문"
          placeholder={'Ctrl/Cmd+V로 아이템 원문 붙여넣기\n가격 예: @12 Ex 또는 Note: ~price 1.5 divine'}
          value={draft}
          onPaste={handleTextareaPaste}
          onChange={(event) => setDraft(event.target.value)}
        />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, alignItems: 'end' }}>
          <label className="calc-field">장비 부위
            <select className="select" value={slotId} aria-label="장바구니 장비 부위" onChange={(event) => setSlotId(event.target.value as GearSlotId)}>
              {(Object.keys(GEAR_SLOT_LABELS_KO) as GearSlotId[]).map((id) => <option key={id} value={id}>{GEAR_SLOT_LABELS_KO[id]}</option>)}
            </select>
          </label>
          <label className="calc-field">실제 판매자 호가
            <input className="input num" type="number" min="0.01" step="0.01" value={priceAmount} aria-label="장바구니 매물 가격" onChange={(event) => setPriceAmount(event.target.value)} />
          </label>
          <label className="calc-field">가격 단위
            <select className="select" value={currency} aria-label="장바구니 가격 단위" onChange={(event) => setCurrency(event.target.value as ShopCartCurrency)}>
              <option value="ex">엑잘</option><option value="divine">디바인</option>
            </select>
          </label>
          <button type="button" className="btn btn-primary" onClick={handleSave}>실제 매물 저장</button>
        </div>
        {currency === 'divine' && convertedPrice !== null && <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          호가 환산 · {priceAmount || 0} 디바인 × {effectiveRate?.toLocaleString()} = {convertedPrice.toLocaleString()} 엑잘
        </div>}
        {errorKo && <div role="alert" style={{ color: '#f39595', fontSize: 12 }}>{errorKo}</div>}

        {priced.length !== leagueListings.length && <p role="status">환산할 수 없는 디바인 매물은 조합에서 제외됩니다. 위에서 환율을 입력하세요.</p>}
        {leagueListings.length > 0 && <div className="table-x-scroll">
          <table className="data-table compact">
            <thead><tr><th>실제 매물</th><th>부위</th><th className="right">호가</th><th aria-label="삭제" /></tr></thead>
            <tbody>{leagueListings.map((listing) => <tr key={listing.id} onClick={() => setSelectedId(listing.id)} style={{ cursor: 'pointer' }}>
              <td className="cell-strong"><button className="btn btn-sm btn-ghost" type="button" onClick={() => setSelectedId(listing.id)}>{itemName(listing.rawText)}</button>{selected?.id === listing.id && <span className="tag tag-jade" style={{ marginLeft: 6 }}>비교 중</span>}</td>
              <td>{GEAR_SLOT_LABELS_KO[listing.slotId]}</td>
              <td className="right num nowrap">
                {listing.priceDivine && <small>{listing.priceDivine} 디바인 · </small>}
                {priced.find(item => item.id === listing.id)?.priceEx.toLocaleString() ?? '—'} 엑잘
              </td>
              <td className="right"><button type="button" className="btn btn-sm" aria-label={`${itemName(listing.rawText)} 삭제`} onClick={(event) => {
                event.stopPropagation();
                try {
                  store.removeListingCandidate(listing.id);
                  if (selectedId === listing.id) setSelectedId(null);
                  setErrorKo('');
                } catch (error) {
                  setErrorKo(error instanceof Error ? error.message : '매물을 삭제하지 못했습니다.');
                }
              }}><Trash2 size={12} /></button></td>
            </tr>)}</tbody>
          </table>
        </div>}

        {selected && <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
          <div className="shop-inline">
            <strong>{GEAR_SLOT_LABELS_KO[selected.slotId]} · {itemName(selected.rawText)}</strong>
            <small>{new Date(selected.observedAt).toLocaleString('ko-KR')} 저장</small>
            <button type="button" className="btn btn-sm" onClick={async () => {
              const result = await openAllowedExternalUrl(similarListingUrl(selected, korean, bases));
              if (!result.ok) setErrorKo(result.error ?? '거래소를 열 수 없습니다.');
            }}>공홈에서 비슷한 매물 찾기</button>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 8 }}>
            복사 원문에서 확인되는 같은 옵션과 장비 기본 수치만 표시합니다. 전체 DPS/EHP, 구매 후 성능, 저항 충족을 보장하지 않습니다.
          </div>
          {comparison.length > 0 ? <div className="table-x-scroll"><table className="data-table compact">
            <thead><tr><th>확인 가능한 원문 항목</th><th className="right">현재</th><th className="right">매물</th><th className="right">산술 차이</th></tr></thead>
            <tbody>{comparison.map((row) => <tr key={row.key}><td>{row.label}</td><td className="right num">{formatValues(row.before)}</td><td className="right num">{formatValues(row.after)}</td><td className="right num">{formatDelta(row.delta)}</td></tr>)}</tbody>
          </table></div> : <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>서로 비교할 수 있는 수치 항목이 없습니다.</div>}
        </div>}

        <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div>
              <div className="cell-strong">예산 조합 · {budgetEx === null ? '예산 미지정' : `${budgetEx.toLocaleString()} 엑잘`} · {OBJECTIVE_KO[objective]}</div>
              <div style={{ marginTop: 3, color: 'var(--text-muted)', fontSize: 11.5 }}>
                {completeBuild
                  ? '0.5 간이 추정 · 장비를 그대로 유지하는 경우도 비교합니다.'
                  : pobNativeAvailable
                    ? 'PoB2 정밀 엔진으로 현재 장비 교체 전후 공격력·생존력을 직접 검증합니다.'
                    : '현재 장비와 비교해 높아진 옵션 수치를 합산한 참고 점수입니다. DPS/EHP로 환산하지 않습니다. 장착 가능 여부와 저항 충족은 직접 확인하세요.'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(completeBuild || pobNativeAvailable) && <button type="button" className="btn btn-sm" disabled={searching || budgetEx === null || priced.length === 0} onClick={() => void handleBudgetSearch()}>
                {searching ? '조합 계산 중…' : '예산 조합 찾기'}
              </button>}
              {(completeBuild || pobNativeAvailable) && <button type="button" className="btn btn-jade-outline btn-sm" disabled={budgetEx === null || priced.length === 0} onClick={() => {
                if (budgetEx !== null) {
                  void store.sendAiMessage(
                    buildListingComparisonPrompt(
                      budgetEx,
                      objective,
                      minEleResPct === undefined ? '' : String(minEleResPct),
                      effectiveRate,
                      { minChaosResPct, requireSpiritNonNegative },
                    ),
                    { openDrawer: true },
                  );
                }
              }}><Sparkles size={13} /> AI에 비교 요청</button>}
            </div>
          </div>
          {searchSummary && <div role="status" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{searchSummary}</div>}
          {completeResult && <div style={{ display: 'grid', gap: 8 }}>
            <div className="table-x-scroll"><table className="data-table compact">
              <thead><tr><th>{completeResult.engine} 1순위</th><th className="right">현재</th><th className="right">조합 후</th><th className="right">차이</th></tr></thead>
              <tbody>
                <tr><td>{completeResult.names.join(' + ') || '현재 장비 유지'} · {completeResult.costEx.toLocaleString()} 엑잘</td><td /><td /><td /></tr>
                {([
                  ['dps', 'DPS', '', '초당 피해량'],
                  ['ehp', 'EHP', '', '실질 생존 체력 — 저항·방어도·회피를 합산해 버틸 수 있는 총 피해'],
                  ['eleResPct', '최저 원소 저항', '%', '화염·냉기·번개 저항 중 가장 낮은 수치'],
                ] as const).map(([key, label, unit, tip]) => {
                  const before = completeResult.before[key];
                  const after = completeResult.after[key];
                  const delta = after - before;
                  return <tr key={key}><td title={tip}>{label}</td><td className="right num">{before.toLocaleString()}{unit}</td><td className="right num">{after.toLocaleString()}{unit}</td><td className="right num">{delta > 0 ? '+' : ''}{delta.toLocaleString()}{unit}</td></tr>;
                })}
              </tbody>
            </table></div>
            {completeResult.paretoBundle && completeResult.paretoBundle.items.length > 0 && (
              <div className="sub-card" style={{ padding: 8, fontSize: 12 }} title="파레토 최적: 같은 예산 안에서 더 나은 대안이 없는 최고 효율 후보">
                <strong>단일 부위 가성비 대안 (파레토)</strong> ({completeResult.paretoBundle.items.length}부위 · {completeResult.paretoBundle.totalCostEx} 엑잘 · 잔여 {completeResult.paretoBundle.remainingBudgetEx} 엑잘):{' '}
                {completeResult.paretoBundle.items.map((item) => `${GEAR_SLOT_LABELS_KO[item.slotId]} ${item.nameKo}`).join(' + ')}
              </div>
            )}
          </div>}
          {partialCombinations === null && <div role="status">표시 옵션 점수 계산 중…</div>}
          {!completeBuild && !completeResult && partialCombinations && partialCombinations.length > 0 && <div className="table-x-scroll"><table className="data-table compact">
            <thead><tr><th>부분 빌드 후보</th><th>실제 매물</th><th className="right">합계</th><th className="right">표시 옵션 점수</th><th className="right">증가한 수치</th></tr></thead>
            <tbody>{partialCombinations.map((combo, index) => <tr key={combo.picks.map((pick) => pick.listingId).join('|')}>
              <td className="cell-strong">#{index + 1}</td><td>{combo.picks.map((pick) => itemName(leagueListings.find((row) => row.id === pick.listingId)?.rawText ?? '')).join(' + ')}</td>
              <td className="right num nowrap">{combo.costEx.toLocaleString()} 엑잘</td>
              <td className="right num">{combo.rawDeltaScore.toFixed(3)}</td><td className="right num">{combo.positiveRawDeltas}개</td>
            </tr>)}</tbody>
          </table></div>}
          {leagueListings.length === 0 && (
            <div className="empty-state-box">
              <strong>아직 장바구니에 비교할 매물이 없습니다</strong>
              <span>위 입력창에 거래소·게임 아이템(Ctrl+C)을 붙여넣거나, [빌드 → 거래 · 업그레이드]의 실시간 매물 검색에서 &quot;담기&quot; 버튼으로 후보를 추가하세요.</span>
            </div>
          )}
          {!completeBuild && !completeResult && budgetEx !== null && budgetEx > 0 && leagueListings.length > 0 && partialCombinations?.length === 0 && (
            <div className="empty-state-box">
              <strong>예산 안에서 현재 장비와 직접 비교 가능한 매물이 없습니다</strong>
              <span>위 목록에서 저장한 매물을 클릭하면 상세 옵션을 바로 확인할 수 있습니다.</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
