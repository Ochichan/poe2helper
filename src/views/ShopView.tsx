import { Copy, ExternalLink, RefreshCw, RotateCcw, ShoppingBag, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fingerprintBuildState } from '../ai/proposalEngine';
import { NumericInput } from '../components/NumericInput';
import { ShopCart } from '../components/ShopCart';
import { ShopGuide } from '../components/ShopGuide';
import { ShopWeapon } from '../components/ShopWeapon';
import { GEAR_SLOT_LABELS_KO } from '../data/poe2ItemCatalog';
import { activeGearSet } from '../engine/activeGear';
import type { TradeWeightObjective } from '../engine/buildTradeEngine';
import { validateListing } from '../engine/listingSearch';
import { computePob2SlotStatWeights, type Pob2ItemSwapRunner } from '../engine/pob2TradeWeights';
import {
  convertedBudget, createShopPlan, liveDivineRate, shopStats, shopTradeUrl, splitShopBudget,
  type ShopBudget, type ShopCurrency, type ShopMinimums, type ShopPlanRow, type ShopStat,
} from '../engine/shopPlan';
import { convertTrade2EntriesToPobListings, toPob2EnglishItemText } from '../engine/trade2ItemToPob';
import { buildWeightedSumTrade2Query, ensureTradeQueryStatDictionary } from '../engine/tradeQueryBuilder';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { writeClipboard } from '../services/nativeBridge';
import { searchAndFetchTrade2Listings } from '../services/trade2Client';
import type { AppStore } from '../store/useAppStore';
import type { NewListingCandidate } from '../store/useListingCollection';
import type { GearSlotId } from '../types/pob2';
import type { PobItemSwapPower } from '../types/pobPrecise';
import '../styles/shop.css';

const goals = { balanced: '균형', dps: '공격', ehp: '생존' };
const tabs = { plan: '교체 순서', cart: '장바구니', guide: '가이드 쇼핑 목록' };
const quickBudgets: ShopBudget[] = [
  { amount: 50, currency: 'Ex' }, { amount: 1, currency: 'Div' },
  { amount: 5, currency: 'Div' }, { amount: 10, currency: 'Div' },
];

function readPreferences(league: string) {
  const defaults = { amount: '50', currency: 'Ex' as ShopCurrency, objective: 'balanced' as TradeWeightObjective, korean: true };
  if (typeof window === 'undefined') return defaults;
  try {
    const saved = JSON.parse(localStorage.getItem(`wl_shop_v1:${league}`) ?? 'null');
    if (saved && typeof saved.amount === 'string' && Number(saved.amount) > 0 && Number(saved.amount) <= 1e9
      && ['Div', 'Ex'].includes(saved.currency) && Object.hasOwn(goals, saved.objective) && typeof saved.korean === 'boolean') {
      return saved as typeof defaults;
    }
  } catch { /* Optional storage may be disabled. */ }
  return defaults;
}

type ShopPreferences = ReturnType<typeof readPreferences>;

function SearchEditor({ store, row, budget, korean, share, useShare, setUseShare }: {
  useShare: boolean; setUseShare: (value: boolean) => void;
  store: AppStore; row: ShopPlanRow; budget: ShopBudget | null; korean: boolean; share?: ShopBudget;
}) {
  const [edits, setEdits] = useState<ShopMinimums>({});
  const [instant, setInstant] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const minimums: ShopMinimums = {};
  for (const [k, v] of Object.entries({ ...row.minimums, ...edits }) as Array<[ShopStat, number | undefined]>) {
    if (v !== undefined && Number.isFinite(v) && v > 0) minimums[k] = v;
  }
  const price = useShare && share ? share : budget;
  const url = price ? shopTradeUrl(store.selectedLeague, { ...row, minimums }, price, korean, instant) : null;
  const stats = (Object.keys(shopStats) as ShopStat[]).filter(
    (key) => key !== (row.slot === 'weapon' ? 'attack' : 'attackLocal') || key in row.minimums || key in minimums,
  );
  const open = async () => {
    if (!url) return;
    const result = await openAllowedExternalUrl(url);
    if (!result.ok) store.pushToast('crimson', '거래소를 열지 못했습니다.', result.error ?? '링크를 복사해 브라우저에서 여세요.');
  };
  const copy = async () => {
    if (!url) return;
    const copied = await writeClipboard(url);
    store.pushToast(copied ? 'jade' : 'crimson', copied ? '검색 링크 복사 완료' : '검색 링크 복사 실패', GEAR_SLOT_LABELS_KO[row.slot]);
  };
  return (
    <section className="panel shop-editor" aria-label="부위별 검색 조건">
      <div className="panel-header">
        <h2 className="panel-title">{GEAR_SLOT_LABELS_KO[row.slot]} 검색 조건</h2>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEdits({})}><RotateCcw size={13} /> 추천값 복원</button>
      </div>
      <div className="panel-body shop-stack">
        <div className="shop-summary">
          <strong>{row.current}</strong>
          <span>{row.reason}</span>
          {row.unique && <span className="gold">교체 전 이 고유 장비의 전용 효과가 빌드에 필요한지 확인하세요.</span>}
        </div>
        <div className="shop-inline">
          <strong>옵션별 최소 수치</strong>
          <button type="button" className="btn btn-sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? '추천 옵션만 보기' : '옵션 추가'}
          </button>
        </div>
        <div className="shop-stat-grid">
          {stats.filter(key => expanded || key in row.minimums || key in minimums).map(key =>
            <label className="calc-field" key={key}>
              {shopStats[key][0]}
              <NumericInput
                integer
                min={0}
                allowEmpty
                className="input num"
                placeholder="제한 없음"
                value={minimums[key] ?? null}
                onChangeNullable={(next) => {
                  setEdits((prev) => {
                    const copy: ShopMinimums = { ...prev };
                    if (next === null || next <= 0) {
                      if (Object.prototype.hasOwnProperty.call(row.minimums, key)) {
                        copy[key] = undefined;
                      } else {
                        delete copy[key];
                      }
                    } else {
                      copy[key] = next;
                    }
                    return copy;
                  });
                }}
              />
            </label>)}
        </div>
        <small>빈칸은 검색에서 제외합니다. 결과가 적으면 조건을 하나씩 지워 보세요.</small>
        <div className="shop-inline">
          <label><input type="checkbox" checked={instant} onChange={e => setInstant(e.target.checked)} /> 즉시 구매만</label>
          <label title={share ? '상위 3부위에 총예산을 50% / 30% / 20%로 나눠 검색합니다.' : '상위 1~3순위 부위 선택 시 50 / 30 / 20% 배분이 적용됩니다.'}>
            <input type="checkbox" checked={useShare} onChange={e => setUseShare(e.target.checked)} /> 상위 세 부위에 50 / 30 / 20% 배분
          </label>
        </div>
        <div className="shop-inline">
          <button className="btn btn-primary" disabled={!url} onClick={() => void open()}>
            <ExternalLink size={15} /> {korean ? '카카오' : '글로벌'} 거래소 열기{price && ` · 최대 ${price.amount} ${price.currency === 'Ex' ? '엑잘' : '디바인'}`}
          </button>
          <button className="btn" disabled={!url} onClick={() => void copy()}><Copy size={14} /> 링크 복사</button>
        </div>
        <small>공홈에서 실시간 검색을 켜고 매물을 복사하세요. 이 화면에서 Ctrl / ⌘ + V로 장바구니에 붙여넣을 수 있습니다.</small>
      </div>
    </section>
  );
}

export function ShopView({ store }: { store: AppStore }) {
  const { selectedLeague, marketRates, pob2State, pob2Bundle, pob2Report } = store;
  const [prefsState, setPrefsState] = useState<{ league: string; prefs: ShopPreferences }>(() => ({
    league: selectedLeague,
    prefs: readPreferences(selectedLeague),
  }));
  const prefs = prefsState.league === selectedLeague ? prefsState.prefs : readPreferences(selectedLeague);
  const setPrefs = (next: ShopPreferences) => setPrefsState({ league: selectedLeague, prefs: next });
  const { amount, currency, objective, korean } = prefs;
  const [useShare, setUseShare] = useState(false);
  const [floor, setFloor] = useState('');
  const [chaosFloor, setChaosFloor] = useState('');
  const [requireSpirit, setRequireSpirit] = useState(true);
  const [tab, setTab] = useState<keyof typeof tabs>('plan');
  const [selected, setSelected] = useState<GearSlotId | null>(null);
  const [manualRate, setManualRate] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [pastedItem, setPastedItem] = useState<{ text: string }>();
  const [now, setNow] = useState(Date.now);
  const [autoCollecting, setAutoCollecting] = useState(false);
  const [autoCollectStatus, setAutoCollectStatus] = useState('');
  const [autoCollectUrl, setAutoCollectUrl] = useState<string | null>(null);
  const [autoOptimizeKey, setAutoOptimizeKey] = useState(0);
  const complete = pob2Report?.calculation.completeDpsAvailable;
  const preciseAvailable = Boolean(store.pobPrecise?.view.available);
  const precisePlayer = store.pobPrecise?.view.outputs?.player;
  const nativeResists = useMemo(() => {
    if (!precisePlayer) return null;
    const num = (k: string) => {
      const v = precisePlayer[k];
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    };
    const uncapped = (k: string) => {
      const base = num(k);
      if (base === null) return null;
      const over = num(`${k}OverCap`);
      return base + (over !== null && over > 0 ? over : 0);
    };
    const fireResPct = uncapped('FireResist');
    const coldResPct = uncapped('ColdResist');
    const lightningResPct = uncapped('LightningResist');
    const chaosResPct = uncapped('ChaosResist');
    if (fireResPct === null && coldResPct === null && lightningResPct === null && chaosResPct === null) return null;
    return {
      fireResPct,
      coldResPct,
      lightningResPct,
      chaosResPct,
      fireResCappedPct: num('FireResist'),
      coldResCappedPct: num('ColdResist'),
      lightningResCappedPct: num('LightningResist'),
      chaosResCappedPct: num('ChaosResist'),
    };
  }, [precisePlayer]);
  const buildFingerprint = useMemo(() => fingerprintBuildState(pob2State), [pob2State]);
  const canConfigureFit = Boolean(complete || preciseAvailable);
  const validFloor = !canConfigureFit || !floor || (Number(floor) >= 0 && Number(floor) <= 90);
  const validChaosFloor = !canConfigureFit || !chaosFloor || (Number(chaosFloor) >= -60 && Number(chaosFloor) <= 90);
  const minEleResPct = canConfigureFit && floor && validFloor ? Number(floor) : undefined;
  const minChaosResPct = canConfigureFit && chaosFloor && validChaosFloor ? Number(chaosFloor) : undefined;
  const plan = useMemo(() => pob2Bundle && pob2Report
    ? createShopPlan(pob2Bundle, pob2State, pob2Report, objective, minEleResPct, nativeResists, minChaosResPct) : [],
  [pob2Bundle, pob2State, pob2Report, objective, minEleResPct, nativeResists, minChaosResPct]);
  const row = plan.find(item => item.slot === selected) ?? plan[0];
  const budget = Number(amount) > 0 && Number(amount) <= 1e9 && validFloor && validChaosFloor ? { amount: Number(amount), currency } : null;
  const liveRate = liveDivineRate(marketRates, selectedLeague, Math.max(now, Date.now()));
  const divineRate = manualRate ? (Number(manualRate) > 0 && Number.isFinite(Number(manualRate)) ? Number(manualRate) : null) : liveRate;
  const budgetEx = budget && convertedBudget(budget, divineRate);
  const shares = budget ? splitShopBudget(budget) : [];
  const share = shares.length === 3 ? shares[plan.indexOf(row)] : undefined;
  const nativeMinEleRes =
    nativeResists &&
    nativeResists.fireResCappedPct !== null &&
    nativeResists.coldResCappedPct !== null &&
    nativeResists.lightningResCappedPct !== null
      ? Math.min(nativeResists.fireResCappedPct, nativeResists.coldResCappedPct, nativeResists.lightningResCappedPct)
      : undefined;
  const cartFloor =
    minEleResPct ??
    (complete && pob2Report
      ? Math.min(pob2Report.fireResPct, pob2Report.coldResPct, pob2Report.lightningResPct)
      : preciseAvailable
        ? nativeMinEleRes
        : undefined);

  useEffect(() => {
    if (prefsState.league !== selectedLeague) {
      setPrefsState({ league: selectedLeague, prefs: readPreferences(selectedLeague) });
      return;
    }
    try {
      localStorage.setItem(`wl_shop_v1:${selectedLeague}`, JSON.stringify(prefsState.prefs));
    } catch {
      /* session only */
    }
  }, [prefsState, selectedLeague]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setNow(Date.now());
        if (Date.now() - Date.parse(marketRates.updatedAt) >= 3_600_000 && marketRates.isLive) {
          void store.refreshMarketRates(undefined, { silent: true });
        }
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [marketRates, store.refreshMarketRates]);
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      if (
        event.defaultPrevented ||
        !(event.target instanceof Element) ||
        event.target.closest('input,textarea,select,[contenteditable],[role="dialog"]') ||
        document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')
      ) {
        return;
      }
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!/^(?:아이템 종류|Item Class)\s*:/im.test(text)) return;
      event.preventDefault();
      setTab('cart');
      setPastedItem({ text });
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, []);

  const collectGenRef = useRef(0);
  const [detailsOpen, setDetailsOpen] = useState<boolean>(() => store.displayPrefs?.uiMode === 'expert');
  useEffect(() => () => {
    collectGenRef.current += 1;
  }, []);

  const handleAutoCollectTopThree = async () => {
    if (!plan.length || !budget || autoCollecting) return;
    const gen = ++collectGenRef.current;
    setAutoCollecting(true);
    setAutoCollectUrl(null);
    setAutoCollectStatus('공식 옵션 사전 준비 중…');

    try {
      const dictionary = await ensureTradeQueryStatDictionary();
      if (gen !== collectGenRef.current) return;
      const nonUnique = plan.filter((item) => !item.unique);
      const targets = (nonUnique.length >= 3 ? nonUnique : plan).slice(0, 3);
      const realm = korean ? 'kakao' : 'global';
      const runSwap: Pob2ItemSwapRunner | null =
        store.pobPrecise?.view.available && store.pobPrecise?.withBuild
          ? (raw, pobSlot) =>
              store.pobPrecise.withBuild((call) => call<PobItemSwapPower>('itemSwapPower', { raw, slot: pobSlot }))
          : null;

      const collected: NewListingCandidate[] = [];
      let skippedUnpricedDivine = 0;
      let blockedByDesktop = false;

      for (let i = 0; i < targets.length; i += 1) {
        if (gen !== collectGenRef.current) return;
        const target = targets[i];
        const shareBudget = useShare ? (shares[i] ?? budget) : budget;
        const slotBudgetEx = shareBudget ? convertedBudget(shareBudget, divineRate) : budgetEx;
        const useNativeDivineCap = shareBudget?.currency === 'Div' && slotBudgetEx === null;
        setAutoCollectStatus(`${i + 1}/${targets.length} ${GEAR_SLOT_LABELS_KO[target.slot]} 가중치·라이브 매물 수집 중…`);

        const weightsReport = await computePob2SlotStatWeights({
          state: pob2State,
          slotId: target.slot,
          objective,
          bundle: pob2Bundle,
          report: pob2Report,
          runItemSwapPower: runSwap,
          buildRevision: buildFingerprint,
        });
        if (gen !== collectGenRef.current) return;
        const activeTerms = weightsReport.weights
          .filter((w) => w.tradeWeight > 0)
          .slice(0, 6)
          .map((w) => ({ statId: w.statId, weight: w.tradeWeight }));

        const query = buildWeightedSumTrade2Query(target.slot, activeTerms, {
          category: target.category,
          securableOnly: true,
          maxExaltPrice: useNativeDivineCap
            ? shareBudget.amount
            : slotBudgetEx && slotBudgetEx > 0
              ? slotBudgetEx
              : undefined,
          priceCurrency: useNativeDivineCap ? 'divine' : 'exalted',
          minWeightedSum: weightsReport.minWeightedSum,
          anonymousSafe: true,
        });

        const res = await searchAndFetchTrade2Listings(selectedLeague, query, {
          realm,
          maxResults: 5,
          waitForCooldown: true,
          maxWaitMs: 12_000,
        });
        if (gen !== collectGenRef.current) return;

        if (!res.ok) {
          setAutoCollectStatus(res.error);
          if (res.desktopRequired) {
            setAutoCollectUrl(res.browserUrl);
            blockedByDesktop = true;
            break;
          }
          continue;
        }

        const fetched = convertTrade2EntriesToPobListings(res.data.entries, {
          divineExRate: divineRate,
          marketRates,
          league: selectedLeague,
          allowDefaultDivineFallback: false,
        });
        for (const item of fetched) {
          const priceDivine =
            item.priceCurrency === 'divine' && item.priceAmount > 0 ? item.priceAmount : undefined;
          const priceEx =
            item.priceEx ??
            (item.priceCurrency === 'exalted' && item.priceAmount > 0 ? item.priceAmount : null);
          if (!priceEx || priceEx <= 0) {
            if (priceDivine) skippedUnpricedDivine += 1;
            continue;
          }
          const englishRaw = toPob2EnglishItemText(item.pobRawText, dictionary);
          try {
            validateListing({
              id: `auto-${target.slot}-${item.id}`,
              league: selectedLeague,
              slotId: target.slot,
              rawText: englishRaw,
              priceEx,
              ...(priceDivine ? { priceDivine } : {}),
              observedAt: new Date().toISOString(),
            });
            collected.push({
              slotId: target.slot,
              rawText: englishRaw,
              priceEx,
              ...(priceDivine ? { priceDivine } : {}),
            });
          } catch {
            // Skip listings whose translated text cannot be validated for the slot.
          }
        }
      }

      if (gen !== collectGenRef.current) return;
      if (collected.length > 0) {
        try {
          store.addListingCandidates(collected);
        } catch {
          for (const candidate of collected) {
            try {
              store.addListingCandidate(candidate);
            } catch {
              // Ignore per-league cap overflow.
            }
          }
        }
        const divSkipNote =
          skippedUnpricedDivine > 0
            ? ` (디바인 환율 미연동으로 디바인 호가 ${skippedUnpricedDivine}건 제외)`
            : '';
        setAutoCollectStatus(`상위 ${targets.length}개 부위에서 ${collected.length}개 라이브 후보를 수집했습니다.${divSkipNote}`);
        setTab('cart');
        if (budgetEx !== null) {
          setAutoOptimizeKey((k) => k + 1);
          store.pushToast('jade', '라이브 후보 자동 수집 완료', `${collected.length}개 매물을 장바구니에 담아 전역 최적화를 실행합니다.${divSkipNote}`);
        } else {
          store.pushToast('gold', '라이브 후보 자동 수집 완료', `${collected.length}개 매물을 장바구니에 담았습니다. 디바인 환율을 입력한 뒤 전역 최적화를 실행하세요.${divSkipNote}`);
        }
      } else if (!blockedByDesktop) {
        setAutoCollectStatus(
          skippedUnpricedDivine > 0
            ? `디바인 환율이 연동되지 않아 디바인 호가 매물 ${skippedUnpricedDivine}건을 엑잘로 환산할 수 없습니다. 상단에서 시세를 갱신하거나 수동 환율을 입력한 뒤 다시 시도하세요.`
            : '예산 내 수집 가능한 라이브 매물을 찾지 못했습니다.',
        );
      }
    } catch (err) {
      if (gen === collectGenRef.current) {
        setAutoCollectStatus(
          err instanceof Error ? `자동 수집 오류: ${err.message}` : '매물 자동 수집 중 오류가 발생했습니다.',
        );
      }
    } finally {
      if (gen === collectGenRef.current) {
        setAutoCollecting(false);
      }
    }
  };

  return (
    <div className="view-container shop-view">
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">장비 쇼핑 · 업그레이드</h1>
          <div className="inline-summary">{pob2State.buildName} · 무기 세트 {activeGearSet(pob2State)}</div>
        </div>
        <div className="shop-inline">
          <select className="select" aria-label="상점 리그" value={selectedLeague} onChange={e => void store.refreshMarketRates(e.target.value)}>
            {!store.availableLeagues.some(league => league.slug === selectedLeague) && <option>{selectedLeague}</option>}
            {store.availableLeagues.map(league => <option key={league.slug} value={league.slug}>{league.labelKo}</option>)}
          </select>
          <select className="select" aria-label="공식 거래소" value={korean ? 'ko' : 'en'} onChange={e => setPrefs({ ...prefs, korean: e.target.value === 'ko' })}>
            <option value="ko">카카오</option><option value="en">글로벌</option>
          </select>
        </div>
      </div>
      <section className="panel shop-budget" aria-label="구매 계획 설정">
        <div className="panel-body shop-stack">
          <div className="shop-inline">
            <strong>총예산</strong>
            <NumericInput
              aria-label="상점 총예산"
              min={0}
              max={1e9}
              allowEmpty
              className="input num shop-amount"
              value={amount === '' ? null : Number(amount)}
              onChangeNullable={(next) => setPrefs({ ...prefs, amount: next === null ? '' : String(next) })}
            />
            <select className="select" aria-label="예산 화폐" value={currency}
              onChange={e => setPrefs({ ...prefs, currency: e.target.value as ShopCurrency })}>
              <option value="Ex">엑잘</option>
              <option value="Div">디바인</option>
            </select>
            {quickBudgets.map(q => <button type="button" className="btn btn-sm" key={q.amount}
              onClick={() => setPrefs({ ...prefs, amount: String(q.amount), currency: q.currency })}>
              {q.amount} {q.currency === 'Ex' ? '엑잘' : '디바인'}
            </button>)}
            <div className="act-pills shop-goals" role="group" aria-label="교체 목표">
              {(Object.keys(goals) as TradeWeightObjective[]).map(key => <button type="button" key={key}
                className={`act-pill ${key === objective ? 'active' : ''}`} aria-pressed={key === objective}
                onClick={() => { setPrefs({ ...prefs, objective: key }); setSelected(null); }}>{goals[key]}</button>)}
            </div>
          </div>
          <details open={detailsOpen} onToggle={(e) => setDetailsOpen(e.currentTarget.open)} style={{ width: '100%' }}>
            <summary style={{ cursor: 'pointer', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              {liveRate ? `현재 시세: 1 디바인 ≈ ${liveRate} 엑잘` : '현재 리그 환율 미연동'} · 상세 저항/환율 조건
            </summary>
            <div className="shop-inline shop-rates" style={{ marginTop: 8 }}>
              <span>{liveRate ? `1 디바인 ≈ ${liveRate} 엑잘 · ${new Date(marketRates.updatedAt).toLocaleString('ko-KR')} 조회` : '현재 리그 환율 없음'}</span>
              <button type="button" className="btn btn-sm btn-ghost" disabled={refreshing} onClick={async () => {
                setRefreshing(true);
                try { await store.refreshMarketRates(); } finally { setRefreshing(false); }
              }}><RefreshCw size={13} /> {refreshing ? '조회 중' : '시세 갱신'}</button>
              <label>수동 환율 <NumericInput className="input num" placeholder="엑잘 / 디바인" min={0} allowEmpty value={manualRate === '' ? null : Number(manualRate)} onChangeNullable={(next) => setManualRate(next === null ? '' : String(next))} /></label>
              {canConfigureFit && <label>최소 원소 저항 % <NumericInput integer className="input num" min={0} max={90} allowEmpty placeholder="유지"
                value={floor === '' ? null : Number(floor)} onChangeNullable={(next) => setFloor(next === null ? '' : String(next))} /></label>}
              {canConfigureFit && <label>최소 카오스 저항 % <NumericInput integer className="input num" min={-60} max={90} allowEmpty placeholder="선택 안 함"
                value={chaosFloor === '' ? null : Number(chaosFloor)} onChangeNullable={(next) => setChaosFloor(next === null ? '' : String(next))} /></label>}
              {canConfigureFit && <label><input type="checkbox" checked={requireSpirit} onChange={e => setRequireSpirit(e.target.checked)} /> 예약 후 정신력 0 이상 확인</label>}
              {currency === 'Div' && budgetEx && <strong className="gold">총 {budgetEx.toLocaleString()} 엑잘</strong>}
            </div>
          </details>
          {!budget && <span role="alert">{!validFloor ? '최소 원소 저항은 0~90%입니다.' : !validChaosFloor ? '최소 카오스 저항은 -60~90%입니다.' : '총예산을 0보다 크게 입력하세요. 최대 10억까지 가능합니다.'}</span>}
          {currency === 'Div' && !divineRate && <span role="status">디바인 검색은 가능합니다. 장바구니와 가이드 견적에는 환율이 필요합니다.</span>}
        </div>
      </section>
      <nav className="page-tabbar" aria-label="상점 메뉴">
        <div className="underline-tabs" role="tablist">
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map(key => <button type="button" role="tab" key={key} aria-selected={key === tab}
            className={`underline-tab ${key === tab ? 'active' : ''}`} onClick={() => setTab(key)}>
            {tabs[key]}{key === 'cart' && ` (${store.listingCandidates.filter((c) => c.league === selectedLeague).length})`}
          </button>)}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {store.isDesktop ? (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!row || !budget || autoCollecting}
              title={!budget ? '총예산을 0보다 크게 입력한 뒤 자동 수집을 실행하세요.' : undefined}
              onClick={() => void handleAutoCollectTopThree()}
            >
              <Sparkles size={13} />
              {autoCollecting ? '추천 매물 찾는 중…' : '핵심 3부위 매물 자동 찾기 → 예산 맞춤 추천'}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!row || !budget}
              onClick={() => {
                if (!row || !budget) return;
                const targetPrice = useShare && share ? share : budget;
                const tradeUrl = shopTradeUrl(selectedLeague, row, targetPrice, korean, true);
                void openAllowedExternalUrl(tradeUrl).then((res) => {
                  if (!res.ok) store.pushToast('crimson', '거래소 열기 실패', res.error ?? '브라우저에서 공홈 거래소를 열어 주세요.');
                });
              }}
            >
              <ExternalLink size={13} />
              {korean ? '카카오' : '글로벌'} 공홈 거래소 열기
            </button>
          )}
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => { store.setBuildSubTab('trade'); store.setActiveView('build'); }}>실시간 매물 순위 · 상세 비교</button>
        </div>
      </nav>
      {(autoCollectStatus || autoCollectUrl) && (
        <div className="panel panel-body" role="status" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <span style={{ fontSize: 12.5 }}>{autoCollectStatus}</span>
          {autoCollectUrl && (
            <button type="button" className="btn btn-sm" onClick={() => void openAllowedExternalUrl(autoCollectUrl)}>
              <ExternalLink size={13} /> 공홈 거래소에서 열기
            </button>
          )}
        </div>
      )}
      {!row ? <p role="status">빌드 데이터를 불러오고 있습니다.</p> : <>
        {tab === 'plan' && <>
          <div className="shop-plan">
            <section className="panel">
              <div className="panel-header"><h2 className="panel-title"><ShoppingBag size={16} /> 교체 우선순위</h2>
                <span className="panel-hint">
                  {complete
                    ? '부위별 간이 추정'
                    : nativeResists
                      ? 'PoB2 1.0 정밀 저항 반영'
                      : preciseAvailable
                        ? 'PoB2 정밀 계산 중'
                        : '1.0 표시 옵션 기준'}
                </span>
              </div>
              <div className="shop-slots">
                {plan.map((item, index) => <button type="button" key={item.slot} className="shop-slot" aria-pressed={row.slot === item.slot}
                  onClick={() => setSelected(item.slot)}>
                  <span className="num">{String(index + 1).padStart(2, '0')}</span>
                  <strong>{GEAR_SLOT_LABELS_KO[item.slot]}</strong>
                  <span>{useShare && shares.length === 3 && shares[index]
                    ? <strong className="gold">{shares[index].amount} {currency === 'Ex' ? '엑잘' : '디바인'} · </strong> : null}{item.reason}</span>
                </button>)}
              </div>
            </section>
            <SearchEditor key={`${selectedLeague}:${buildFingerprint}:${row.slot}:${objective}:${floor}:${chaosFloor}`} store={store} row={row}
              budget={budget} korean={korean} useShare={useShare} setUseShare={setUseShare} share={share} />
          </div>
          <small>{complete
            ? '장비를 한 부위씩 뺀 상태에서 저항과 기존 능력치 유지에 필요한 수치를 추정합니다. 이미 부족한 능력치는 별도로 확인하세요. 여러 부위를 바꿀 때는 장바구니에서 다시 계산하세요.'
            : nativeResists
              ? 'PoB2 1.0 정밀 엔진의 현재 저항(오버캡 포함)과 장착 옵션 기준으로 교체 시 필요한 최소 저항을 계산합니다. 룬·조건부 효과와 동시 교체 결과는 장바구니에서 다시 검증하세요.'
              : '1.0 웹 모드에서는 현재 장비에서 읽은 저항과 능력치를 검색에 반영합니다. 룬·조건부 효과와 최종 캐릭터 저항은 직접 확인하세요.'}
            {' '}순서는 빈 부위와 목표에 따른 추천입니다. 실제 가격·재고는 공홈에서 확인하세요.</small>
        </>}
        <div hidden={tab !== 'cart'}>
          <ShopCart active={tab === 'cart'} store={store} budgetEx={budgetEx} objective={objective}
            minEleResPct={cartFloor} minChaosResPct={minChaosResPct} requireSpiritNonNegative={requireSpirit}
            divineRate={divineRate} korean={korean} pastedItem={pastedItem} autoOptimizeKey={autoOptimizeKey} />
          {tab === 'cart' && <ShopWeapon store={store} budgetEx={budgetEx} divineRate={divineRate} />}
        </div>
        <div hidden={tab === 'cart'}>
          <ShopGuide store={store} budgetEx={tab === 'plan' && useShare && share ? convertedBudget(share, divineRate) : budgetEx}
            korean={korean} browse={tab === 'plan' ? row : undefined} active={tab !== 'cart'} />
        </div>
      </>}
    </div>
  );
}
