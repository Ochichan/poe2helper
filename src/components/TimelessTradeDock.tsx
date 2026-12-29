import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ClipboardCopy, ExternalLink, Search } from 'lucide-react';
import {
  buildTimelessTradeBatches,
  summarizeTimelessLiveListings,
  timelessTradeBatchSize,
} from '../engine/timelessTrade';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { writeClipboard } from '../services/nativeBridge';
import {
  searchAndFetchTrade2Listings,
  type Trade2SearchAndFetchData,
  type Trade2SearchQuery,
} from '../services/trade2Client';
import type {
  TimelessCatalog,
  TimelessFamily,
  TimelessLeader,
  TimelessLivePriceListing,
  TimelessPoolNotableRank,
  TimelessTradeRealm,
} from '../types/timeless';

export type TimelessTradeScope = 'page' | 'picked' | 'seed' | 'alternatives';

export interface TimelessTradeDockProps {
  catalog: TimelessCatalog;
  family: TimelessFamily;
  league: string;
  leader: TimelessLeader | null;
  onChangeLeader: (leader: TimelessLeader | null) => void;
  keystoneRanks: ReadonlyArray<TimelessPoolNotableRank & { leader: TimelessLeader }>;
  desecratedIds: readonly string[];
  pageSeeds: readonly number[];
  pickedSeeds: readonly number[];
  activeSeed: number | null;
  activeAlternativeSeeds: readonly number[];
  onNotify?: (tone: 'gold' | 'jade' | 'crimson', title: string, detail: string) => void;
  /** Optional Trade2 fetcher override (primarily for deterministic unit tests). */
  liveFetcher?: typeof searchAndFetchTrade2Listings;
}

function fmtSignedPct(v: number | null): string {
  if (v === null || !Number.isFinite(v) || Math.abs(v) < 0.05) return '';
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
}

export function TimelessTradeDock({
  catalog,
  family,
  league,
  leader,
  onChangeLeader,
  keystoneRanks,
  desecratedIds,
  pageSeeds,
  pickedSeeds,
  activeSeed,
  activeAlternativeSeeds,
  onNotify,
  liveFetcher = searchAndFetchTrade2Listings,
}: TimelessTradeDockProps) {
  const [scope, setScope] = useState<TimelessTradeScope>('page');
  const [realm, setRealm] = useState<TimelessTradeRealm>('kakao');
  const [instantBuy, setInstantBuy] = useState(true);
  const [batchIdx, setBatchIdx] = useState(0);
  const [visitedBatches, setVisitedBatches] = useState<Record<string, boolean>>({});
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveRaw, setLiveRaw] = useState<{ data: Trade2SearchAndFetchData; browserUrl: string } | null>(null);
  const liveFetchGenRef = useRef(0);

  // Auto-select the best non-empty scope when switching between search results & single seed inspect.
  const effectiveSeeds = useMemo(() => {
    if (scope === 'picked' && pickedSeeds.length > 0) return pickedSeeds;
    if (scope === 'seed' && activeSeed !== null) return [activeSeed];
    if (scope === 'alternatives' && activeSeed !== null) {
      return [activeSeed, ...activeAlternativeSeeds];
    }
    if (pageSeeds.length > 0) return pageSeeds;
    if (pickedSeeds.length > 0) return pickedSeeds;
    if (activeSeed !== null) return [activeSeed];
    return [];
  }, [scope, pageSeeds, pickedSeeds, activeSeed, activeAlternativeSeeds]);

  const plan = useMemo(
    () =>
      buildTimelessTradeBatches({
        family,
        leader,
        seeds: effectiveSeeds,
        league,
        instantBuy,
        realm,
        desecratedIds,
        catalog,
      }),
    [family, leader, effectiveSeeds, league, instantBuy, realm, desecratedIds, catalog],
  );

  useEffect(() => {
    setBatchIdx(0);
  }, [family, leader, scope, realm, instantBuy, effectiveSeeds.length]);

  const safeIdx = Math.min(batchIdx, Math.max(0, plan.batches.length - 1));
  const currentBatch = plan.batches[safeIdx] ?? null;
  const visitKey = currentBatch
    ? `${league}:${family}:${leader ?? 'any'}:${realm}:${instantBuy ? 'sec' : 'on'}:${safeIdx}:${currentBatch.seeds.join(',')}`
    : '';
  const isVisited = Boolean(visitKey && visitedBatches[visitKey]);

  // Clear stale live price response when the active batch or search query parameters change
  useEffect(() => {
    liveFetchGenRef.current += 1;
    setLiveLoading(false);
    setLiveError(null);
    setLiveRaw(null);
  }, [visitKey]);

  // Re-derive live listing summary reactively whenever Undying Hate `desecratedIds` changes
  // so `훼손 N일치` badges update immediately without extra Trade2 requests.
  const liveResult = useMemo(() => {
    if (!liveRaw) return null;
    return summarizeTimelessLiveListings(liveRaw.data.entries, {
      family,
      total: liveRaw.data.total,
      browserUrl: liveRaw.browserUrl,
      fetchedAt: liveRaw.data.fetchedAt,
      cached: liveRaw.data.cached,
      desecratedIds,
      catalog,
      maxListings: 5,
    });
  }, [liveRaw, family, desecratedIds, catalog]);

  const handleOpenBatch = async (overrideUrl?: string) => {
    const targetUrl = overrideUrl ?? currentBatch?.url;
    if (!targetUrl) return;
    if (!overrideUrl && visitKey) {
      setVisitedBatches((prev) => ({ ...prev, [visitKey]: true }));
    }
    const res = await openAllowedExternalUrl(targetUrl);
    if (!res.ok) {
      onNotify?.('crimson', '거래소 열기 실패', res.error ?? '브라우저에서 URL을 열 수 없습니다.');
    }
  };

  /**
   * Explicit user-click live Trade2 price check for the current batch (never polled automatically).
   */
  const handleLivePriceCheck = async () => {
    if (!currentBatch) return;
    const gen = ++liveFetchGenRef.current;
    setLiveLoading(true);
    setLiveError(null);
    try {
      const res = await liveFetcher(league, currentBatch.query as unknown as Trade2SearchQuery, {
        realm,
        maxResults: 10,
      });
      if (liveFetchGenRef.current !== gen) return;
      if (!res.ok) {
        setLiveRaw(null);
        setLiveError(res.error);
        onNotify?.(
          res.desktopRequired ? 'gold' : 'crimson',
          res.desktopRequired ? '데스크톱 앱 전용 라이브 시세' : '라이브 시세 조회 실패',
          res.error,
        );
        return;
      }
      setLiveRaw({ data: res.data, browserUrl: res.browserUrl });
      if (Math.max(res.data.total, res.data.entries.length) === 0) {
        onNotify?.('gold', '라이브 매물 없음', `배치 ${safeIdx + 1}의 ${currentBatch.seeds.length}개 시드에 등록된 매물이 없습니다.`);
      }
    } catch (err) {
      if (liveFetchGenRef.current !== gen) return;
      setLiveRaw(null);
      const msg = err instanceof Error ? err.message : '라이브 시세 조회 중 오류가 발생했습니다.';
      setLiveError(msg);
      onNotify?.('crimson', '라이브 시세 조회 실패', msg);
    } finally {
      if (liveFetchGenRef.current === gen) {
        setLiveLoading(false);
      }
    }
  };

  const handleCopyListingWhisper = async (item: TimelessLivePriceListing) => {
    const text =
      item.whisper ??
      (realm === 'kakao'
        ? `@${item.accountName} 안녕하세요, ${league} 리그의 군단주얼${item.seed ? ` (#${item.seed})` : ''} (${item.priceLabel}) 구매하고 싶습니다.`
        : `@${item.accountName} Hi, I would like to buy your Timeless Jewel${item.seed ? ` (#${item.seed})` : ''} listed for ${item.priceLabel} in ${league}`);
    const ok = await writeClipboard(text);
    onNotify?.(
      ok ? 'jade' : 'crimson',
      ok ? '귓속말 복사 완료' : '클립보드 복사 실패',
      ok ? `${item.accountName} · ${item.priceLabel}` : '클립보드에 복사하지 못했습니다.',
    );
  };

  const leaders = catalog.families[family].leaders;
  const anyBatchCount = Math.ceil(effectiveSeeds.length / timelessTradeBatchSize(family, null));
  const singleBatchCount = Math.ceil(effectiveSeeds.length / timelessTradeBatchSize(family, leaders[0]?.nameEn ?? null));

  return (
    <div className="tl-trade-dock" aria-label="PoE 2 거래소 자동 분할 검색">
      <div className="tl-trade-row">
        <div className="tl-subtabs" role="group" aria-label="검색 대상 시드 범위">
          <button
            type="button"
            className={`tl-subtab ${scope === 'page' ? 'active' : ''}`}
            disabled={pageSeeds.length === 0}
            onClick={() => setScope('page')}
          >
            페이지 ({pageSeeds.length})
          </button>
          <button
            type="button"
            className={`tl-subtab ${scope === 'picked' ? 'active' : ''}`}
            disabled={pickedSeeds.length === 0}
            onClick={() => setScope('picked')}
          >
            선택됨 ({pickedSeeds.length})
          </button>
          <button
            type="button"
            className={`tl-subtab ${scope === 'seed' ? 'active' : ''}`}
            disabled={activeSeed === null}
            onClick={() => setScope('seed')}
          >
            시드 {activeSeed !== null ? `#${activeSeed}` : '—'}
          </button>
          <button
            type="button"
            className={`tl-subtab ${scope === 'alternatives' ? 'active' : ''}`}
            disabled={activeSeed === null || activeAlternativeSeeds.length === 0}
            onClick={() => setScope('alternatives')}
          >
            동등 ({activeSeed !== null ? 1 + activeAlternativeSeeds.length : 0})
          </button>
        </div>

        <span className="tl-trade-divider" aria-hidden="true" />

        <select
          className="select tl-trade-leader-select"
          aria-label="정복자 필터"
          value={leader ?? ''}
          onChange={(e) => onChangeLeader((e.target.value || null) as TimelessLeader | null)}
        >
          <option value="">
            모든 정복자 · 배치당 {timelessTradeBatchSize(family, null)}시드 ({anyBatchCount}회)
          </option>
          {leaders.map((ld) => {
            const ksRank = keystoneRanks.find((k) => k.leader === ld.nameEn);
            const deltaText = ksRank
              ? [
                  fmtSignedPct(ksRank.dpsPct) ? `DPS ${fmtSignedPct(ksRank.dpsPct)}` : '',
                  fmtSignedPct(ksRank.ehpPct) ? `EHP ${fmtSignedPct(ksRank.ehpPct)}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : '';
            return (
              <option key={ld.nameEn} value={ld.nameEn}>
                {ld.nameKo} ({ld.keystone.nameKo})
                {deltaText ? ` · ${deltaText}` : ''} · {singleBatchCount}회
              </option>
            );
          })}
        </select>

        <div className="tl-subtabs" role="group" aria-label="거래소 서버">
          <button
            type="button"
            className={`tl-subtab ${realm === 'kakao' ? 'active' : ''}`}
            onClick={() => setRealm('kakao')}
          >
            카카오
          </button>
          <button
            type="button"
            className={`tl-subtab ${realm === 'global' ? 'active' : ''}`}
            onClick={() => setRealm('global')}
          >
            글로벌
          </button>
        </div>

        <label className={`tl-instant-toggle ${instantBuy ? 'checked' : ''}`}>
          <input
            type="checkbox"
            checked={instantBuy}
            onChange={(e) => setInstantBuy(e.target.checked)}
          />
          즉시 구매
        </label>

        <div className="tl-trade-stepper">
          <button
            type="button"
            className="btn btn-sm"
            disabled={!currentBatch || liveLoading}
            title="현재 배치 시드들의 실시간 거래소 최저가 매물을 1회 조회합니다"
            onClick={() => void handleLivePriceCheck()}
          >
            <Search size={12} />
            {liveLoading ? '시세 조회 중…' : '라이브 최저가 조회'}
          </button>
          <button
            type="button"
            className="tl-icon-btn"
            aria-label="이전 배치"
            disabled={!currentBatch || safeIdx <= 0}
            onClick={() => setBatchIdx((i) => Math.max(0, i - 1))}
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            className="tl-trade-open-btn"
            disabled={!currentBatch}
            onClick={() => void handleOpenBatch()}
          >
            {isVisited ? <Check size={13} /> : <ExternalLink size={13} />}
            {currentBatch
              ? `검색 ${safeIdx + 1} / ${plan.batches.length} 열기 (${currentBatch.seeds.length}시드 · ${currentBatch.filterCount}필터)`
              : '검색할 시드 없음'}
          </button>
          <button
            type="button"
            className="tl-icon-btn"
            aria-label="다음 배치"
            disabled={!currentBatch || safeIdx >= plan.batches.length - 1}
            onClick={() => setBatchIdx((i) => Math.min(plan.batches.length - 1, i + 1))}
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      {(liveResult || liveError) && (
        <div className="tl-trade-live-strip" aria-live="polite">
          {liveError ? (
            <span style={{ color: 'var(--crimson)' }}>{liveError}</span>
          ) : liveResult ? (
            <>
              <span className="num" style={{ color: 'var(--text-secondary)' }}>
                <strong style={{ color: 'var(--text-primary)' }}>라이브 매물 {liveResult.total.toLocaleString()}건</strong>
                {liveResult.lowestPriceLabel ? (
                  <>
                    {' · 최저 '}
                    <strong style={{ color: 'var(--gold-bright)' }}>{liveResult.lowestPriceLabel}</strong>
                  </>
                ) : (
                  ' · 매물 없음'
                )}
                {liveResult.cached ? ' (캐시)' : ''}
              </span>
              <div className="tl-trade-live-chips">
                {liveResult.listings.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="tl-trade-live-chip num"
                    title={`${item.accountName} · 클릭하여 귓속말 복사`}
                    onClick={() => void handleCopyListingWhisper(item)}
                  >
                    <ClipboardCopy size={11} style={{ color: 'var(--text-muted)' }} />
                    <span>
                      {item.seed !== null ? `#${item.seed}` : '시드'}
                      {item.leader ? ` ${item.leader}` : ''} · <strong style={{ color: 'var(--gold-bright)' }}>{item.priceLabel}</strong>
                    </span>
                    {item.instantBuy && <span className="tl-micro-pill alloc">즉시</span>}
                    {item.matchedDesecratedIds.length > 0 && (
                      <span className="tl-micro-pill desecrated">
                        훼손 {item.matchedDesecratedIds.length}일치
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                style={{ marginLeft: 'auto' }}
                onClick={() => void handleOpenBatch(liveResult.browserUrl)}
              >
                <ExternalLink size={12} /> 결과 열기
              </button>
            </>
          ) : null}
        </div>
      )}

      {plan.desecratedManualCheck.length > 0 && (
        <div className="tl-trade-desecrated-note">
          <strong>매물에서 직접 확인 (훼손 오버라이드):</strong>{' '}
          {plan.desecratedManualCheck.map((d) => `${d.nameKo} (${d.nameEn})`).join(', ')}
        </div>
      )}
    </div>
  );
}
