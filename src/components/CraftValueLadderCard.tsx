import { ArrowDownRight, ArrowUpRight, Copy, ExternalLink, Scale, Search, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { evaluateCraftVsBuyVerdict } from './CraftVsBuyCard';
import type { ValueLadderStage } from '../engine/craftGuideEngine';
import {
  convertTrade2EntriesToPobListings,
  summarizeTrade2PriceBand,
  type Trade2FetchedListing,
  type Trade2PriceBandSummary,
} from '../engine/trade2ItemToPob';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { localizeCraftCurrencyKo } from '../services/craftPrices';
import { writeClipboard } from '../services/nativeBridge';
import {
  buildTrade2BrowserUrl,
  getTrade2RateLimitStatus,
  searchAndFetchTrade2Listings,
  subscribeTrade2RateLimit,
  type Trade2RateLimitStatus,
  type Trade2Realm,
} from '../services/trade2Client';
import type { AppStore } from '../store/useAppStore';

export interface StageLookupState {
  loading: boolean;
  error: string | null;
  desktopNotice: string | null;
  total: number | null;
  priceBand: Trade2PriceBandSummary | null;
  listings: Trade2FetchedListing[];
  browserUrl: string | null;
}

export interface CraftValueLadderCardProps {
  store: AppStore;
  stages: readonly ValueLadderStage[];
  bestStrategyNameKo?: string;
  expectedCostEx: number | null;
  p90CostEx: number | null;
  securableOnly: boolean;
  onChangeSecurableOnly: (next: boolean) => void;
  compact?: boolean;
}

const fmtEx = (val: number | null | undefined, divRate: number | null): string => {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const exStr = `${val.toLocaleString('ko-KR', { maximumFractionDigits: 1 })} Ex`;
  if (divRate && divRate > 0 && val >= divRate * 0.7) {
    const divStr = (val / divRate).toLocaleString('ko-KR', { maximumFractionDigits: 1 });
    return `${exStr} (약 ${divStr} Div)`;
  }
  return exStr;
};

export function formatPriceJumpKo(
  prevEx: number | null | undefined,
  currEx: number | null | undefined,
): string | null {
  if (
    prevEx === null ||
    prevEx === undefined ||
    currEx === null ||
    currEx === undefined ||
    !Number.isFinite(prevEx) ||
    !Number.isFinite(currEx)
  ) {
    return null;
  }
  const delta = currEx - prevEx;
  const sign = delta >= 0 ? '+' : '';
  const ratio = prevEx > 0 ? currEx / prevEx : null;
  const ratioText = ratio !== null && Number.isFinite(ratio) ? ` · ${ratio.toFixed(1)}배` : '';
  return `이전 단계 대비 ${sign}${delta.toLocaleString('ko-KR', { maximumFractionDigits: 1 })} Ex${ratioText}`;
}

export function CraftValueLadderCard({
  store,
  stages,
  bestStrategyNameKo,
  expectedCostEx,
  p90CostEx,
  securableOnly,
  onChangeSecurableOnly,
  compact = false,
}: CraftValueLadderCardProps) {
  const [realm, setRealm] = useState<Trade2Realm>('kakao');
  const [results, setResults] = useState<Record<string, StageLookupState>>({});
  const [expandedStageId, setExpandedStageId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rateLimit, setRateLimit] = useState<Trade2RateLimitStatus>(() => getTrade2RateLimitStatus('kakao'));
  const reqSeqRef = useRef(0);

  const stageSignature = useMemo(
    () =>
      JSON.stringify([
        store.selectedLeague,
        realm,
        securableOnly,
        stages.map((s) => [s.id, realm === 'kakao' ? s.queryKakao : s.queryGlobal]),
      ]),
    [realm, securableOnly, stages, store.selectedLeague],
  );

  useEffect(() => {
    reqSeqRef.current += 1;
    setResults({});
    setExpandedStageId(null);
    setCopiedId(null);
  }, [stageSignature]);

  useEffect(() => {
    setRateLimit(getTrade2RateLimitStatus(realm));
    return subscribeTrade2RateLimit((status) => {
      if (status.realm === realm) setRateLimit(status);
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

  async function lookupStage(stage: ValueLadderStage) {
    const seq = reqSeqRef.current;
    const query = realm === 'kakao' ? stage.queryKakao : stage.queryGlobal;
    setResults((prev) => ({
      ...prev,
      [stage.id]: {
        loading: true,
        error: null,
        desktopNotice: null,
        total: prev[stage.id]?.total ?? null,
        priceBand: prev[stage.id]?.priceBand ?? null,
        listings: prev[stage.id]?.listings ?? [],
        browserUrl: prev[stage.id]?.browserUrl ?? null,
      },
    }));

    try {
      const res = await searchAndFetchTrade2Listings(store.selectedLeague, query, {
        realm,
        maxResults: 8,
      });
      if (seq !== reqSeqRef.current) return;
      if (!res.ok) {
        setResults((prev) => ({
          ...prev,
          [stage.id]: {
            loading: false,
            error: res.desktopRequired ? null : res.error,
            desktopNotice: res.desktopRequired ? res.error : null,
            total: null,
            priceBand: null,
            listings: [],
            browserUrl: res.browserUrl,
          },
        }));
        return;
      }

      const converted = convertTrade2EntriesToPobListings(res.data.entries, {
        divineExRate: divineRate,
        marketRates: store.marketRates,
      });
      const priceBand = converted.length > 0 ? summarizeTrade2PriceBand(converted) : null;
      setResults((prev) => ({
        ...prev,
        [stage.id]: {
          loading: false,
          error: null,
          desktopNotice: null,
          total: res.data.total,
          priceBand,
          listings: converted,
          browserUrl: res.browserUrl,
        },
      }));
      if (converted.length > 0) setExpandedStageId(stage.id);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setResults((prev) => ({
        ...prev,
        [stage.id]: {
          loading: false,
          error: err instanceof Error ? err.message : '거래소 시세 조회 중 오류가 발생했습니다.',
          desktopNotice: null,
          total: null,
          priceBand: null,
          listings: [],
          browserUrl: null,
        },
      }));
    }
  }

  const finalStage = stages.at(-1);
  const finalResult = finalStage ? results[finalStage.id] : undefined;
  const craftVsBuyVerdict = useMemo(() => {
    if (
      !finalStage ||
      !finalStage.id.startsWith('stage-target-') ||
      !finalResult?.priceBand ||
      finalResult.priceBand.pricedCount <= 0 ||
      expectedCostEx === null
    ) {
      return null;
    }
    return evaluateCraftVsBuyVerdict({
      expectedCostEx,
      p90CostEx,
      priceBand: finalResult.priceBand,
    });
  }, [expectedCostEx, finalResult?.priceBand, finalStage, p90CostEx]);

  return (
    <section
      className={`panel panel-body craft-guide-card ${compact ? 'is-compact' : ''}`}
      aria-label="단계별 시세 천장 및 가치 사다리"
    >
      <div className="craft-guide-card-head">
        <div>
          <h3 className="panel-title">
            <TrendingUp size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
            3. 앱 내 시세 천장 · 가치 사다리 (외부 사이트 없이 바로 조회)
          </h3>
          <p className="panel-hint">
            베이스 → 현재 상태 → 목표 옵션 추가 단계별로 클릭 시 공식 거래소({store.selectedLeague}) 실매물 가격대와 매물 옵션을 바로 불러옵니다.
          </p>
        </div>
        <div className="craft-guide-inline-controls">
          <label className="craft-guide-inline-label">
            서버
            <select
              className="select"
              aria-label="가치 사다리 거래소 서버"
              value={realm}
              onChange={(e) => setRealm(e.target.value as Trade2Realm)}
            >
              <option value="kakao">카카오 (한국)</option>
              <option value="global">글로벌 (영문)</option>
            </select>
          </label>
          <label className="craft-guide-check-label">
            <input
              type="checkbox"
              checked={securableOnly}
              onChange={(e) => onChangeSecurableOnly(e.target.checked)}
            />
            즉시 구매만
          </label>
          {rateLimit.inCooldown ? (
            <span className="tag tag-crimson">API 대기 {rateLimit.cooldownRemainingSec}초</span>
          ) : rateLimit.minRemaining !== null ? (
            <span className="tag tag-quiet">호출 여유 {rateLimit.minRemaining}회</span>
          ) : null}
        </div>
      </div>

      {store.isDesktop === false && (
        <p className="panel-hint" role="note">
          웹 브라우저 모드에서는 브라우저 보안 정책(CORS) 때문에 공식 거래소 API 직접 조회가 제한됩니다. 데스크톱 앱(Windows/macOS)에서는 아래 버튼 클릭만으로 앱 안에서 실매물과 가격이 바로 표시됩니다.
        </p>
      )}

      <div className="craft-ladder-grid">
        {stages.map((stage, idx) => {
          const state = results[stage.id];
          const prevStage = idx > 0 ? stages[idx - 1] : null;
          const prevBand = prevStage ? results[prevStage.id]?.priceBand : null;
          const prevMedian = prevBand?.medianEx ?? prevBand?.minEx ?? null;
          const currMedian = state?.priceBand?.medianEx ?? state?.priceBand?.minEx ?? null;
          const jumpText = formatPriceJumpKo(prevMedian, currMedian);
          const isNegativeJump = prevMedian !== null && currMedian !== null && currMedian < prevMedian;
          const query = realm === 'kakao' ? stage.queryKakao : stage.queryGlobal;
          const fallbackUrl = state?.browserUrl ?? buildTrade2BrowserUrl(store.selectedLeague, query, realm);
          const isExpanded = expandedStageId === stage.id && (state?.listings.length ?? 0) > 0;
          const unsearchableStage = stage.mods.length > 0 && stage.mappedFilterCount === 0;
          const previewCount = Math.min(5, state?.listings.length ?? 0);

          return (
            <article key={stage.id} className="craft-ladder-stage">
              <div className="craft-ladder-stage-head">
                <div>
                  <span className="craft-step-pill">단계 {idx + 1}</span>
                  <strong className="craft-ladder-title">{stage.titleKo}</strong>
                  <p className="craft-ladder-sub">{stage.subtitleKo}</p>
                </div>
                <div className="craft-ladder-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={
                      Boolean(state?.loading) ||
                      rateLimit.inCooldown ||
                      store.isDesktop === false ||
                      unsearchableStage
                    }
                    title={
                      store.isDesktop === false
                        ? '데스크톱 앱에서 앱 내 직접 조회를 지원합니다.'
                        : unsearchableStage
                          ? '이 단계의 옵션에 매핑된 공식 거래소 스탯 ID가 없어 자동 시세 조회를 생략합니다.'
                          : '클릭하여 이 단계의 실시간 거래소 시세를 앱 안에서 조회합니다.'
                    }
                    onClick={() => void lookupStage(stage)}
                  >
                    <Search size={13} />
                    {state?.loading ? '조회 중...' : state?.priceBand ? '다시 조회' : '앱 내 시세 조회'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    title="공식 거래소 웹에서 이 단계 검색 조건 열기"
                    onClick={() => void openAllowedExternalUrl(fallbackUrl)}
                  >
                    <ExternalLink size={13} />
                    거래소 열기
                  </button>
                </div>
              </div>

              {stage.unmappedModCount > 0 && (
                <p className="panel-hint">
                  선택 옵션 중 {stage.unmappedModCount}개는 공식 거래소 스탯 ID가 없어 나머지 {stage.mappedFilterCount}개 기준으로 검색합니다.
                </p>
              )}
              {stage.cappedModCount > 0 && (
                <p className="panel-hint">
                  거래소 검색 복잡도 제한으로 전체 {stage.mods.length}개 중 상위 {stage.mappedFilterCount}개 스탯만 필터에 적용됩니다 (제외된 목표 {stage.cappedModCount}개 — 실매물 목록에서 추가 옵션을 확인하세요).
                </p>
              )}

              {state?.error && (
                <p className="craft-guide-warn" role="alert">
                  {state.error}
                </p>
              )}
              {state?.desktopNotice && (
                <p className="panel-hint" role="status">
                  {state.desktopNotice}
                </p>
              )}

              {state && !state.loading && !state.error && !state.desktopNotice && state.total === 0 && (
                <p className="panel-hint" role="status">
                  현재 조건에 등록된 매물이 0건입니다. 매우 희귀한 고티어 조합이거나 즉시 구매 필터를 해제해 확인해 보세요.
                </p>
              )}

              {state &&
                !state.loading &&
                !state.error &&
                !state.desktopNotice &&
                state.total !== null &&
                state.total > 0 &&
                state.listings.length === 0 && (
                  <p className="panel-hint" role="status">
                    총 {state.total.toLocaleString('ko-KR')}건이 검색되었지만 상세 매물을 불러오지 못했습니다. 위 [거래소 열기]로 직접 확인해 보세요.
                  </p>
                )}

              {state?.priceBand && (
                <div className="craft-ladder-metrics">
                  <div className="craft-mini-metric">
                    <small>최저가</small>
                    <strong>{fmtEx(state.priceBand.minEx, divineRate)}</strong>
                  </div>
                  <div className="craft-mini-metric">
                    <small>하위 25% (P25)</small>
                    <strong>{fmtEx(state.priceBand.p25Ex, divineRate)}</strong>
                  </div>
                  <div className="craft-mini-metric">
                    <small>중앙값</small>
                    <strong>{fmtEx(state.priceBand.medianEx, divineRate)}</strong>
                  </div>
                  <div className="craft-mini-metric">
                    <small>검색 매물</small>
                    <strong>{(state.total ?? state.listings.length).toLocaleString('ko-KR')}건</strong>
                  </div>
                </div>
              )}

              {jumpText && (
                <div className={`craft-jump-banner ${isNegativeJump ? 'is-down' : ''}`}>
                  {isNegativeJump ? <ArrowDownRight size={14} /> : <ArrowUpRight size={14} />}
                  <span>{jumpText}</span>
                </div>
              )}

              {state && state.listings.length > 0 && (
                <div className="craft-ladder-listings-wrap">
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    aria-expanded={isExpanded}
                    onClick={() => setExpandedStageId(isExpanded ? null : stage.id)}
                  >
                    {isExpanded ? '실매물 목록 접기' : `앱 내에서 실매물 상위 ${previewCount}건 바로 보기`}
                  </button>
                  {isExpanded && (
                    <ul className="craft-listing-list">
                      {state.listings.slice(0, 5).map((item) => {
                        const modLines = item.pobRawText
                          .split('--------')
                          .slice(2)
                          .flatMap((sec) => sec.split('\n').map((l) => l.trim()).filter(Boolean))
                          .filter(
                            (l) =>
                              !/^(Item Level|Quality|Sockets|Corrupted|Requirements|Level:|Str:|Dex:|Int:|Implicits:|Rune:)/i.test(
                                l,
                              ),
                          );
                        const currencyKo = localizeCraftCurrencyKo(item.priceCurrency);
                        return (
                          <li key={item.id} className="craft-listing-row">
                            <div className="craft-listing-head">
                              <strong>{item.name || item.baseType}</strong>
                              <span className="tag tag-gold">
                                {item.priceAmount} {currencyKo}
                                {item.priceEx !== null && item.priceCurrency.toLowerCase() !== 'exalted'
                                  ? ` (≈ ${item.priceEx.toLocaleString('ko-KR', { maximumFractionDigits: 1 })} Ex)`
                                  : ''}
                              </span>
                              {item.ilvl > 0 && <span className="tag tag-quiet">iLv {item.ilvl}</span>}
                              {item.whisper && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  onClick={async () => {
                                    const ok = await writeClipboard(item.whisper ?? '');
                                    if (ok) {
                                      setCopiedId(item.id);
                                    } else {
                                      store.pushToast?.(
                                        'crimson',
                                        '귓속말 복사 실패',
                                        '클립보드 접근 권한을 확인해 주세요.',
                                      );
                                    }
                                  }}
                                >
                                  <Copy size={12} />
                                  {copiedId === item.id ? '귓속말 복사됨' : '귓속말 복사'}
                                </button>
                              )}
                            </div>
                            {modLines.length > 0 && (
                              <div className="craft-listing-mods">
                                {modLines.slice(0, 6).map((modLine, mIdx) => (
                                  <span key={mIdx}>{modLine}</span>
                                ))}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {craftVsBuyVerdict && finalStage && (
        <div className="craft-verdict-box" role="status">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Scale size={15} />
            <strong>직접 제작 vs 완제품 구매 판정</strong>
            <span className={`tag ${finalStage.isPartialFilter ? 'tag-quiet' : craftVsBuyVerdict.tagClass}`}>
              {finalStage.isPartialFilter ? '부분 조건 참고 비교' : craftVsBuyVerdict.badgeLabelKo}
            </span>
            {bestStrategyNameKo && <small>기준 전략: {bestStrategyNameKo}</small>}
          </div>
          <p>
            {finalStage.isPartialFilter
              ? `최종 목표 ${finalStage.mods.length}유효 중 ${finalStage.mappedFilterCount}개 스탯만 매물 필터에 반영된 참고 가격입니다. 실제 ${finalStage.mods.length}유효 완제품 시세는 더 높을 수 있습니다. (${craftVsBuyVerdict.summaryKo})`
              : craftVsBuyVerdict.summaryKo}
          </p>
        </div>
      )}
    </section>
  );
}
