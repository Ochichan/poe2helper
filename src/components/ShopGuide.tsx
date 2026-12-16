import { affordableUniques } from '../engine/shopUniques';
import { GEAR_SLOT_LABELS_KO } from '../data/poe2ItemCatalog';
import type { ShopPlanRow } from '../engine/shopPlan';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildShopGuide,
  isUsableUniqueMarketSnapshot,
  SHOP_GUIDE_PRICE_MAX_AGE_MS,
} from '../engine/shopGuide';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { fetchUniqueMarketSnapshot, type UniqueMarketSnapshot } from '../services/marketRates';
import { isUnconfiguredDefaultLocalServer } from '../services/serverReachability';
import type { AppStore } from '../store/useAppStore';

export interface ShopGuideProps {
  store: AppStore;
  budgetEx: number | null;
  korean: boolean;
  browse?: ShopPlanRow;
  active?: boolean;
}

const COMPARISON_LABEL = {
  equipped: '장착 확인',
  different: '교체 후보',
  empty: '빈 슬롯',
  manual_review: '직접 비교',
} as const;

const AFFORDABILITY_LABEL = {
  within_budget: '예산 배정',
  over_budget: '예산 초과',
  unknown: '가격 미확인',
  no_budget: '예산 미설정',
  equipped: '구매 불필요',
} as const;

export function ShopGuide({ store, budgetEx, korean, browse, active = true }: ShopGuideProps) {
  const [market, setMarket] = useState<UniqueMarketSnapshot | null>(() =>
    store.uniqueMarketSnapshot && isUsableUniqueMarketSnapshot(store.uniqueMarketSnapshot, store.selectedLeague)
      ? store.uniqueMarketSnapshot
      : null,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [marketNotice, setMarketNotice] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const effectiveMarket = useMemo(() => {
    if (market && isUsableUniqueMarketSnapshot(market, store.selectedLeague, nowMs)) return market;
    if (store.uniqueMarketSnapshot && isUsableUniqueMarketSnapshot(store.uniqueMarketSnapshot, store.selectedLeague, nowMs)) {
      return store.uniqueMarketSnapshot;
    }
    return market;
  }, [market, store.uniqueMarketSnapshot, store.selectedLeague, nowMs]);
  const result = useMemo(() => buildShopGuide({
    guide: store.officialBuildGuide,
    state: store.pob2State,
    league: store.selectedLeague,
    budgetEx,
    market: effectiveMarket,
    nowMs,
  }), [store.officialBuildGuide, store.pob2State, store.selectedLeague, budgetEx, effectiveMarket, nowMs]);

  useEffect(() => {
    if (!effectiveMarket || !isUsableUniqueMarketSnapshot(effectiveMarket, store.selectedLeague)) return;
    const expiresAt = Date.parse(effectiveMarket.updatedAt) + SHOP_GUIDE_PRICE_MAX_AGE_MS;
    const timer = window.setTimeout(() => setNowMs(Date.now()), Math.max(0, expiresAt - Date.now() + 25));
    return () => window.clearTimeout(timer);
  }, [effectiveMarket, store.selectedLeague]);

  const pending = useRef<symbol | null>(null);
  const refreshPrices = useCallback(async (force: boolean) => {
    if (pending.current) return;
    const requestedLeague = store.selectedLeague;
    if (
      !force &&
      store.uniqueMarketSnapshot &&
      isUsableUniqueMarketSnapshot(store.uniqueMarketSnapshot, requestedLeague)
    ) {
      setNowMs(Date.now());
      setMarket(store.uniqueMarketSnapshot);
      setMarketNotice('');
      return;
    }
    if (!store.isDesktop && isUnconfiguredDefaultLocalServer(store.serverUrl ?? '')) {
      setMarket(null);
      setMarketNotice(
        force
          ? '시세 서버 주소가 설정되지 않아 고유 장비 참고가를 조회할 수 없습니다. 공홈 거래소에서 직접 확인해 주세요.'
          : '웹 모드에서는 원격 시세 서버가 설정되지 않아 고유 참고가 자동 조회를 건너뛰었습니다. 공홈 거래소에서 직접 확인하세요.',
      );
      return;
    }
    const request = Symbol();
    pending.current = request;
    setRefreshing(true);
    setMarketNotice('');
    try {
      const next = await fetchUniqueMarketSnapshot(requestedLeague, {
        force,
        serverBaseUrl: store.serverUrl,
      });
      if (pending.current !== request) return;
      if (!isUsableUniqueMarketSnapshot(next, requestedLeague)) {
        setMarket(null);
        setMarketNotice('현재 리그의 고유 장비 참고가를 확인하지 못했습니다. 거래소 매물에서 직접 확인해 주세요.');
        return;
      }
      setNowMs(Date.now());
      setMarket(next);
      setMarketNotice('');
    } catch {
      if (pending.current !== request) return;
      setMarket(null);
      setMarketNotice('고유 시세를 불러오지 못했습니다. 거래소 매물에서 직접 확인해 주세요.');
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setRefreshing(false);
      }
    }
  }, [store.selectedLeague, store.serverUrl, store.isDesktop, store.uniqueMarketSnapshot]);

  useEffect(() => {
    if (!active) return;
    void refreshPrices(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshPrices(false);
    }, SHOP_GUIDE_PRICE_MAX_AGE_MS);
    return () => {
      window.clearInterval(timer);
      // A late response must not overwrite or unlock the next league's request.
      pending.current = null;
    };
  }, [active, refreshPrices]);

  const openTrade = async (url: string) => {
    const opened = await openAllowedExternalUrl(url);
    if (!opened.ok) store.pushToast('crimson', '공식 거래소를 열지 못했습니다.', opened.error ?? '외부 브라우저 열기 실패');
  };

  const tradeButtons = (krUrl: string | null, globalUrl: string | null, suffix = '거래소') => {
    const buttons = [
      krUrl && <button key="kr" type="button" className={`btn btn-sm ${korean ? 'btn-gold-outline' : ''}`} onClick={() => void openTrade(krUrl)}>
        카카오 {suffix}
      </button>,
      globalUrl && <button key="global" type="button" className={`btn btn-sm ${!korean ? 'btn-gold-outline' : ''}`} onClick={() => void openTrade(globalUrl)}>
        글로벌 {suffix}
      </button>,
    ];
    return korean ? buttons : buttons.reverse();
  };

  if (browse) {
    const candidates = affordableUniques(effectiveMarket, store.selectedLeague, browse.category, budgetEx, korean, nowMs);
    return (
      <section className="panel" aria-label="예산 내 고유 장비" style={{ minWidth: 0, maxWidth: '100%' }}>
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h2 className="panel-title">{GEAR_SLOT_LABELS_KO[browse.slot]} · 예산 내 고유 장비</h2>
          <button type="button" className="btn btn-sm" disabled={refreshing} onClick={() => void refreshPrices(true)}>
            {refreshing ? '조회 중…' : '고유 시세 새로고침'}
          </button>
        </div>
        <div className="panel-body shop-stack" style={{ minWidth: 0 }}>
          <small>{marketNotice || (result.marketFresh
            ? `${result.marketSource} · ${new Date(result.marketUpdatedAt!).toLocaleString('ko-KR')} 조회`
            : '현재 리그의 고유 장비 참고가를 조회합니다.')}</small>
          {candidates.length ? <>
            <small>부위와 예산으로 추린 참고가 순서입니다. 개별 판매자의 옵션과 재고는 공홈에서 확인하세요.</small>
            <div className="flat-list">
              {candidates.slice(0, 5).map(item => <div key={item.english} className="flat-list-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{item.name}</strong>
                <button className="btn btn-sm" onClick={() => void openTrade(item.url)}>{item.price} Ex · 공홈 검색</button>
              </div>)}
            </div>
          </> : result.marketFresh && <small>{budgetEx === null ? 'Ex 예산 또는 환율을 입력하세요.' : '이 부위에 예산 내 참고가가 없습니다.'}</small>}
        </div>
      </section>
    );
  }

  return (
    <section className="panel" aria-label="AI 상점 가이드 쇼핑 목록" style={{ minWidth: 0, maxWidth: '100%' }}>
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <h2 className="panel-title">AI 상점 가이드 · 쇼핑 목록</h2>
          <span className="panel-hint">
            {result.guideName} · Lv.{result.level} · {result.league}
          </span>
        </div>
        <div className="page-actions" style={{ flexWrap: 'wrap', maxWidth: '100%' }}>
          <button type="button" className="btn btn-sm" onClick={() => {
            store.setActiveView('build');
            store.setBuildSubTab('guide');
          }}>
            가이드 변경
          </button>
          <button type="button" className="btn btn-sm btn-primary" disabled={refreshing} onClick={() => void refreshPrices(true)}>
            {refreshing ? '시세 확인 중…' : '고유 시세 새로고침'}
          </button>
        </div>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
        <div className="inline-summary" style={{ flexWrap: 'wrap' }}>
          <span>예산 <strong className="num">{budgetEx === null ? '미설정' : `${budgetEx.toLocaleString()} Ex`}</strong></span>
          {budgetEx !== null && <>
            <span className="inline-dot" />
            <span>배정 <strong className="num">{result.allocatedBudgetEx.toLocaleString()} Ex</strong></span>
            <span className="inline-dot" />
            <span>남음 <strong className="num">{result.remainingBudgetEx?.toLocaleString()} Ex</strong></span>
          </>}
        </div>

        <p className="panel-hint" role="status">
          {marketNotice || (result.marketFresh
            ? `${result.marketSource} · 갱신 ${new Date(result.marketUpdatedAt!).toLocaleString('ko-KR')}`
            : effectiveMarket
              ? '시세 유효기간이 만료되었거나 리그가 바뀌었습니다. 새로고침 후 가격을 사용합니다.'
              : '현재 리그의 고유 장비 참고가를 조회합니다.')}
        </p>

        {result.items.length === 0 ? (
          <p className="panel-hint">현재 레벨에 해당하는 장비 항목이 선택한 가이드에 없습니다.</p>
        ) : (
          <div className="flat-list">
            {result.items.map((item) => (
              <div className="flat-list-row" key={item.id} style={{ flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 }}>
                <div style={{ minWidth: 0, flex: '1 1 200px', overflowWrap: 'anywhere' }}>
                  <div className="cell-strong">
                    <span className="meta-chip num">{item.priority}</span>{' '}
                    {item.slotKo} · {item.targetName}
                  </div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: 12.5, lineHeight: 1.5 }}>
                    현재: {item.currentName} · {COMPARISON_LABEL[item.comparison]}
                    {item.targetDetail && item.targetDetail !== item.targetName ? ` · 가이드: ${item.targetDetail}` : ''}
                  </div>
                  <div style={{ marginTop: 4, display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    <span className={`tag ${item.affordability === 'within_budget' || item.affordability === 'equipped' ? 'tag-jade' : item.affordability === 'over_budget' ? 'tag-crimson' : 'tag-quiet'}`}>
                      {AFFORDABILITY_LABEL[item.affordability]}
                    </span>
                    {item.priceEx !== null && <span className="meta-chip">{item.priceEx.toLocaleString()} Ex 참고가</span>}
                    {item.affordability !== 'unknown' && <span className="meta-chip">{item.priorityReasonKo}</span>}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5, flex: '0 1 auto', maxWidth: '100%', minWidth: 0 }}>
                  {item.tradeUrlKr || item.tradeUrlGlobal
                    ? <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', maxWidth: '100%' }}>{tradeButtons(item.tradeUrlKr, item.tradeUrlGlobal)}</div>
                    : <span className="panel-hint">슬롯 미확정 · 검색 생략</span>}
                  {item.cheaperTradeUrlKr && item.cheaperTradeUrlGlobal && (
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', maxWidth: '100%' }}>
                      {tradeButtons(item.cheaperTradeUrlKr, item.cheaperTradeUrlGlobal, '동일 슬롯 예산 매물')}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <p className="panel-hint">
          참고가는 확정 구매가가 아닙니다. 가이드의 자유문 장비 노트는 옵션을 추측하지 않고 직접 비교로 표시하며,
          예산 매물 검색은 같은 슬롯과 최대 Ex 가격만 적용합니다. 최종 옵션·가격·리그는 공식 거래소에서 확인하세요.
        </p>
      </div>
    </section>
  );
}
