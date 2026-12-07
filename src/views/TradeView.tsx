import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, ExternalLink, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { buildOfficialTradeUrl, evaluateGoldImpact } from '../engine/tradeEngine';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';

interface TradeViewProps {
  store: AppStore;
}

export function TradeView({ store }: TradeViewProps) {
  const [editorOpen, setEditorOpen] = useState(false);

  const activePreset = useMemo(
    () =>
      store.tradePresets.find((p) => p.id === store.selectedTradePresetId) ?? store.tradePresets[0],
    [store.tradePresets, store.selectedTradePresetId],
  );

  const tradeUrl = useMemo(() => buildOfficialTradeUrl(activePreset, true), [activePreset]);

  const handleCopyUrl = async () => {
    await writeClipboard(tradeUrl);
    store.pushToast('jade', '거래소 검색 링크 복사 완료', '브라우저 주소창에 붙여넣어 즉시 구매 매물을 확인하세요.');
  };

  const updateTermWeight = (termId: string, weight: number) => {
    store.updateTradePreset({
      ...activePreset,
      terms: activePreset.terms.map((t) => (t.id === termId ? { ...t, weight } : t)),
    });
  };

  return (
    <div className="view-container">
      {/* Focused Header with Inline Rate Limit & Gold Budget */}
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">비동기 거래 맞춤 필터</h1>
          <div className="inline-summary">
            <span>
              호출 여유 <strong className="num jade">{store.rateLimit.remaining}/{store.rateLimit.limit}</strong>
            </span>
            <span className="inline-dot" />
            <span>
              요새 가용 골드 <strong className="num gold">{store.fortressGoldReserve.toLocaleString()}</strong>
            </span>
            <span className="inline-dot" />
            <span>상인 보관함 즉시 구매 전용</span>
          </div>
        </div>

        <div className="page-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void store.syncTradePresetNow(activePreset)}
          >
            <RefreshCw size={14} />
            안전 스캔
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => window.open(tradeUrl, '_blank', 'noopener,noreferrer')}
          >
            <ExternalLink size={14} />
            공식 거래소 열기
          </button>
        </div>
      </div>

      {/* Horizontal Preset Selector + Collapsible Weight Editor Trigger */}
      <div className="preset-pill-row">
        <div className="act-pills" role="tablist" aria-label="거래 검색 프리셋">
          {store.tradePresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="tab"
              aria-selected={preset.id === activePreset.id}
              className={`act-pill ${preset.id === activePreset.id ? 'active' : ''}`}
              onClick={() => store.setSelectedTradePresetId(preset.id)}
            >
              <span>{preset.nameKo.split('(')[0].trim()}</span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                ~{preset.maxExaltPrice}엑잘
              </span>
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={() => void handleCopyUrl()}>
            <Copy size={13} />
            검색 링크 복사
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setEditorOpen((v) => !v)}
          >
            <SlidersHorizontal size={13} />
            가중치 편집
            {editorOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
      </div>

      {/* Collapsible Weight Editor (Out of the way until needed!) */}
      {editorOpen && (
        <section className="panel panel-body trade-drawer-grid" aria-label="스탯 가중치 편집기">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <strong style={{ fontSize: 13.5 }}>{activePreset.nameKo} 조건</strong>
            <div className="trade-inputs-row">
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, color: 'var(--text-muted)' }}>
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
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, color: 'var(--text-muted)' }}>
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
          </div>

          <div>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
              스탯별 가중치
            </div>
            {activePreset.terms.map((term) => (
              <div key={term.id} className="weight-row">
                <span style={{ fontSize: 13, color: 'var(--text-primary)' }}>{term.labelKo}</span>
                <input
                  type="number"
                  step="0.5"
                  className="input mono"
                  style={{ padding: '5px 8px' }}
                  value={term.weight}
                  aria-label={`${term.labelKo} 가중치`}
                  onChange={(e) => updateTermWeight(term.id, Number(e.target.value) || 0)}
                />
                <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'right' }}>
                  {term.minValue !== undefined ? `≥ ${term.minValue}` : '자유'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Clean Full-Width Watchlist Table */}
      <section className="panel panel-flex" style={{ flex: 1 }} aria-label="포착된 저평가 비동기 매물">
        <div className="panel-header">
          <h2 className="panel-title">포착된 저평가 매물</h2>
          <span className="panel-hint">시세 하한 대비 할인율 및 요새 골드 영향</span>
        </div>

        <table className="data-table">
          <thead>
            <tr>
              <th>매물 · 핵심 옵션</th>
              <th className="right">가중 점수</th>
              <th className="right">가격</th>
              <th className="right">골드 수수료</th>
              <th>요새 유지 영향</th>
              <th className="right">이동</th>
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
                        · {item.baseType} ({item.ilvl}레벨)
                      </span>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                      {item.highlights.join(' · ')}
                    </div>
                  </td>
                  <td className="right num cell-strong nowrap" style={{ color: 'var(--gold-bright)' }}>
                    {item.weightedScore}
                  </td>
                  <td className="right nowrap">
                    <div className="num cell-strong">{item.priceAmount} 엑잘</div>
                    <div
                      className="num"
                      style={{
                        fontSize: 12,
                        color: item.deltaPercent <= -20 ? 'var(--jade)' : 'var(--text-muted)',
                      }}
                    >
                      하한 대비 {item.deltaPercent}%
                    </div>
                  </td>
                  <td className="right num nowrap">{item.goldFee.toLocaleString()} 골드</td>
                  <td className="nowrap">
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
                  <td className="right nowrap">
                    <button
                      type="button"
                      className="btn btn-sm btn-gold-outline"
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
        <div className="panel-footer">
          <span>비동기 상인 보관함(안지) 즉시 구매 매물 기준 · 호출 규칙 {store.rateLimit.ruleLabel}</span>
          <span className="num">마지막 점검 {store.rateLimit.lastCheckedAt ?? '-'}</span>
        </div>
      </section>
    </div>
  );
}
