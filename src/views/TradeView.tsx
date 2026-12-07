import { useMemo, useState } from 'react';
import { Copy, ExternalLink, RefreshCw, ShieldCheck, Store } from 'lucide-react';
import {
  buildOfficialTradePayload,
  buildOfficialTradeUrl,
  evaluateGoldImpact,
} from '../engine/tradeEngine';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';

interface TradeViewProps {
  store: AppStore;
}

export function TradeView({ store }: TradeViewProps) {
  const [showJsonQuery, setShowJsonQuery] = useState(false);

  const activePreset = useMemo(
    () =>
      store.tradePresets.find((p) => p.id === store.selectedTradePresetId) ?? store.tradePresets[0],
    [store.tradePresets, store.selectedTradePresetId],
  );

  const tradeUrl = useMemo(() => buildOfficialTradeUrl(activePreset, true), [activePreset]);
  const queryPayloadJson = useMemo(
    () => JSON.stringify(buildOfficialTradePayload(activePreset), null, 2),
    [activePreset],
  );

  const handleCopyUrl = async () => {
    await writeClipboard(tradeUrl);
    store.pushToast('jade', '공식 거래소 검색 URL 복사 완료', '브라우저 주소창에 붙여넣어 즉시 구매 매물을 확인하세요.');
  };

  const handleOpenTrade = () => {
    window.open(tradeUrl, '_blank', 'noopener,noreferrer');
  };

  const updateTermWeight = (termId: string, weight: number) => {
    store.updateTradePreset({
      ...activePreset,
      terms: activePreset.terms.map((t) => (t.id === termId ? { ...t, weight } : t)),
    });
  };

  return (
    <div className="view-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">비동기 거래 맞춤 필터 및 골드 효율 스캐너</h1>
          <p className="page-subtitle">
            상인 보관함 즉시 구매 매물을 빌드 가중치(Weighted Sum)로 필터링하고, 요새 골드 유지비와 비교해 안전한 매수 시점을 판단합니다.
          </p>
        </div>

        <div className="page-actions">
          <button
            type="button"
            className="btn"
            onClick={() => void store.syncTradePresetNow(activePreset)}
          >
            <RefreshCw size={14} />
            안전 시세 스캔
          </button>
          <button type="button" className="btn btn-primary" onClick={handleOpenTrade}>
            <ExternalLink size={14} />
            공식 거래소 열기
          </button>
        </div>
      </div>

      {/* Rate-Limit & Gold Safety KPI Strip */}
      <section className="kpi-strip" aria-label="거래소 레이트 리밋 및 골드 예산 상태">
        <div className="kpi-cell">
          <span className="kpi-label">공식 API 레이트 리밋</span>
          <span className="kpi-value jade">
            {store.rateLimit.remaining} / {store.rateLimit.limit}
          </span>
          <span className="kpi-meta">
            규칙 {store.rateLimit.ruleLabel} · ToS 100% 준수
          </span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">요새 가용 골드 예산</span>
          <span className="kpi-value gold">{store.fortressGoldReserve.toLocaleString()} G</span>
          <span className="kpi-meta">시간당 지휘관 유지비 {store.goldStats.activeHourlyUpkeep.toLocaleString()} G</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">저평가 포착 매물</span>
          <span className="kpi-value">
            {store.watchlist.filter((w) => w.deltaPercent <= -20).length}건
          </span>
          <span className="kpi-meta">시세 하한 대비 20% 이상 저렴</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">최근 안전 동기화</span>
          <span className="kpi-value mono">{store.rateLimit.lastCheckedAt ?? '-'}</span>
          <span className="kpi-meta">비동기 즉시 구매(상인 보관함) 전용</span>
        </div>
      </section>

      <div className="trade-grid">
        {/* Left: Weighted Sum Preset Manager */}
        <section className="panel" aria-label="빌드 가중치 프리셋">
          <div className="panel-header">
            <h2 className="panel-title">
              <Store size={15} style={{ color: 'var(--gold)' }} />
              가중치 검색 프리셋
            </h2>
            <span className="tag tag-jade">즉시 구매</span>
          </div>

          <div className="preset-list">
            {store.tradePresets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`preset-btn ${preset.id === activePreset.id ? 'active' : ''}`}
                onClick={() => store.setSelectedTradePresetId(preset.id)}
              >
                <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>
                  {preset.nameKo}
                </span>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  최대 {preset.maxExaltPrice} 엑잘 · 골드 상한 {preset.maxGoldFee.toLocaleString()} G
                </span>
              </button>
            ))}
          </div>

          <div className="panel-body" style={{ borderTop: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                최대 화폐 (엑잘)
                <input
                  type="number"
                  className="input mono"
                  value={activePreset.maxExaltPrice}
                  onChange={(e) =>
                    store.updateTradePreset({
                      ...activePreset,
                      maxExaltPrice: Number(e.target.value) || 0,
                    })
                  }
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                최소 가중 합계
                <input
                  type="number"
                  className="input mono"
                  value={activePreset.minWeightedSum}
                  onChange={(e) =>
                    store.updateTradePreset({
                      ...activePreset,
                      minWeightedSum: Number(e.target.value) || 0,
                    })
                  }
                />
              </label>
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
                스탯 가중치 설정
              </div>
              {activePreset.terms.map((term) => (
                <div key={term.id} className="weight-row">
                  <span style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>{term.labelKo}</span>
                  <input
                    type="number"
                    step="0.5"
                    className="input mono"
                    style={{ padding: '4px 7px', fontSize: 12 }}
                    value={term.weight}
                    aria-label={`${term.labelKo} 가중치`}
                    onChange={(e) => updateTermWeight(term.id, Number(e.target.value) || 0)}
                  />
                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', textAlign: 'right' }}>
                    {term.minValue !== undefined ? `≥ ${term.minValue}` : '자유'}
                  </span>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-primary btn-sm" style={{ flex: 1 }} onClick={() => void handleCopyUrl()}>
                <Copy size={13} />
                거래소 URL 복사
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowJsonQuery((v) => !v)}
              >
                {showJsonQuery ? '쿼리 숨기기' : 'JSON 쿼리'}
              </button>
            </div>

            {showJsonQuery && (
              <pre
                className="mono"
                style={{
                  margin: 0,
                  padding: 10,
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 6,
                  fontSize: 11,
                  color: 'var(--text-secondary)',
                  maxHeight: 170,
                  overflow: 'auto',
                }}
              >
                {queryPayloadJson}
              </pre>
            )}
          </div>
        </section>

        {/* Right: Live Watchlist & Gold Efficiency Table */}
        <section className="panel" aria-label="포착된 비동기 매물 목록">
          <div className="panel-header">
            <h2 className="panel-title">
              <ShieldCheck size={15} style={{ color: 'var(--jade)' }} />
              관심 검색 저평가 매물 워치리스트
            </h2>
            <span className="tag">상인 보관함(안지) 즉시 이동 가능</span>
          </div>

          <table className="data-table">
            <thead>
              <tr>
                <th>매물 및 핵심 옵션</th>
                <th className="right">가중 점수</th>
                <th className="right">가격 · 시세 대비</th>
                <th className="right">골드 수수료</th>
                <th>요새 수지 영향</th>
                <th className="right">실행</th>
              </tr>
            </thead>
            <tbody>
              {store.watchlist.map((item) => {
                const goldImpact = evaluateGoldImpact(
                  item.goldFee,
                  store.fortressGoldReserve,
                  store.goldStats.activeHourlyUpkeep,
                );
                return (
                  <tr key={item.id}>
                    <td>
                      <div className="cell-strong">
                        {item.itemName}{' '}
                        <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
                          · {item.baseType} (Lv.{item.ilvl})
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 5 }}>
                        {item.highlights.map((h) => (
                          <span key={h} className="tag">
                            {h}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="right mono cell-strong" style={{ color: 'var(--gold-bright)' }}>
                      {item.weightedScore}
                    </td>
                    <td className="right">
                      <div className="mono cell-strong">{item.priceAmount} 엑잘</div>
                      <div
                        className="mono"
                        style={{
                          fontSize: 11.5,
                          color: item.deltaPercent <= -20 ? 'var(--jade)' : 'var(--text-secondary)',
                        }}
                      >
                        하한 대비 {item.deltaPercent}%
                      </div>
                    </td>
                    <td className="right mono">{item.goldFee.toLocaleString()} G</td>
                    <td>
                      <span
                        className={`tag ${
                          goldImpact.level === 'safe'
                            ? 'tag-jade'
                            : goldImpact.level === 'caution'
                              ? 'tag-gold'
                              : 'tag-crimson'
                        }`}
                      >
                        {goldImpact.labelKo}
                      </span>
                    </td>
                    <td className="right">
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => window.open(item.tradeUrl, '_blank', 'noopener,noreferrer')}
                      >
                        즉시 구매
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
