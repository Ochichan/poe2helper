import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { buildTimelessTradeBatches, timelessTradeBatchSize } from '../engine/timelessTrade';
import { openAllowedExternalUrl } from '../services/aiBridge';
import type {
  TimelessCatalog,
  TimelessFamily,
  TimelessLeader,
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
}

function fmtSignedPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '';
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
}: TimelessTradeDockProps) {
  const [scope, setScope] = useState<TimelessTradeScope>('page');
  const [realm, setRealm] = useState<TimelessTradeRealm>('kakao');
  const [instantBuy, setInstantBuy] = useState(true);
  const [batchIdx, setBatchIdx] = useState(0);
  const [visitedBatches, setVisitedBatches] = useState<Record<string, boolean>>({});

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
  const visitKey = currentBatch ? `${family}:${leader ?? 'any'}:${realm}:${safeIdx}:${currentBatch.seeds.join(',')}` : '';
  const isVisited = Boolean(visitKey && visitedBatches[visitKey]);

  const handleOpenBatch = async () => {
    if (!currentBatch) return;
    setVisitedBatches((prev) => ({ ...prev, [visitKey]: true }));
    const res = await openAllowedExternalUrl(currentBatch.url);
    if (!res.ok) {
      onNotify?.('crimson', '거래소 열기 실패', res.error ?? '브라우저에서 URL을 열 수 없습니다.');
    }
  };

  const leaders = catalog.families[family].leaders;
  const anyBatchCount = Math.ceil(effectiveSeeds.length / timelessTradeBatchSize(family, null));
  const singleBatchCount = Math.ceil(effectiveSeeds.length / timelessTradeBatchSize(family, leaders[0]?.nameEn ?? null));

  return (
    <div className="tl-trade-dock" aria-label="PoE 2 거래소 자동 분할 검색">
      <div className="tl-trade-row">
        <div className="segmented" role="group" aria-label="검색 대상 시드 범위">
          <button
            type="button"
            className={`segmented-btn ${scope === 'page' ? 'active' : ''}`}
            disabled={pageSeeds.length === 0}
            onClick={() => setScope('page')}
          >
            페이지 ({pageSeeds.length})
          </button>
          <button
            type="button"
            className={`segmented-btn ${scope === 'picked' ? 'active' : ''}`}
            disabled={pickedSeeds.length === 0}
            onClick={() => setScope('picked')}
          >
            선택됨 ({pickedSeeds.length})
          </button>
          <button
            type="button"
            className={`segmented-btn ${scope === 'seed' ? 'active' : ''}`}
            disabled={activeSeed === null}
            onClick={() => setScope('seed')}
          >
            시드 {activeSeed !== null ? `#${activeSeed}` : '—'}
          </button>
          <button
            type="button"
            className={`segmented-btn ${scope === 'alternatives' ? 'active' : ''}`}
            disabled={activeSeed === null || activeAlternativeSeeds.length === 0}
            onClick={() => setScope('alternatives')}
          >
            동등 ({activeSeed !== null ? 1 + activeAlternativeSeeds.length : 0})
          </button>
        </div>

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
                  ksRank.dpsPct !== null && ksRank.dpsPct !== 0 ? `DPS ${fmtSignedPct(ksRank.dpsPct)}` : '',
                  ksRank.ehpPct !== null && ksRank.ehpPct !== 0 ? `EHP ${fmtSignedPct(ksRank.ehpPct)}` : '',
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

        <div className="segmented" role="group" aria-label="거래소 서버">
          <button
            type="button"
            className={`segmented-btn ${realm === 'kakao' ? 'active' : ''}`}
            onClick={() => setRealm('kakao')}
          >
            카카오
          </button>
          <button
            type="button"
            className={`segmented-btn ${realm === 'global' ? 'active' : ''}`}
            onClick={() => setRealm('global')}
          >
            글로벌
          </button>
        </div>

        <label className="tl-instant-toggle">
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
            aria-label="이전 배치"
            disabled={!currentBatch || safeIdx <= 0}
            onClick={() => setBatchIdx((i) => Math.max(0, i - 1))}
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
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
            className="btn btn-sm"
            aria-label="다음 배치"
            disabled={!currentBatch || safeIdx >= plan.batches.length - 1}
            onClick={() => setBatchIdx((i) => Math.min(plan.batches.length - 1, i + 1))}
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      {plan.desecratedManualCheck.length > 0 && (
        <div className="tl-trade-desecrated-note">
          <strong>매물에서 직접 확인 (훼손 오버라이드):</strong>{' '}
          {plan.desecratedManualCheck.map((d) => `${d.nameKo} (${d.nameEn})`).join(', ')}
        </div>
      )}
    </div>
  );
}
