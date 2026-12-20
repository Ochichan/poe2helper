import { useEffect, useMemo, useState } from 'react';
import { Download, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  calculateMapRunProfit,
  exportMapRunsCsv,
  exportMapRunsJson,
  parseLootBulkText,
} from '../engine/mapRunLedger';
import { isImeComposing } from '../utils/ime';
import { NumericInput } from './NumericInput';
import type { AppStore } from '../store/useAppStore';
import type { MapRunCost, MapRunLoot } from '../types/poe2';

function downloadText(filename: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function MapRunLedgerPanel({ store }: { store: AppStore }) {
  const [selectedId, setSelectedId] = useState(store.mapRuns[0]?.id ?? '');
  const [zoneDraft, setZoneDraft] = useState('');
  const [costName, setCostName] = useState('');
  const [costQty, setCostQty] = useState(1);
  const [costPrice, setCostPrice] = useState(0);
  const [costKind, setCostKind] = useState<MapRunCost['kind']>('waystone');
  const [costMarketId, setCostMarketId] = useState('');
  const [lootName, setLootName] = useState('');
  const [lootQty, setLootQty] = useState(1);
  const [lootPrice, setLootPrice] = useState<number | null>(null);
  const [lootSale, setLootSale] = useState<number | null>(null);
  const [lootMarketId, setLootMarketId] = useState('');
  const [bulkLoot, setBulkLoot] = useState('');
  const [bulkErrors, setBulkErrors] = useState<string[]>([]);
  const [planName, setPlanName] = useState('');
  const [useCurrentValuation, setUseCurrentValuation] = useState(false);
  const selected = store.mapRuns.find((run) => run.id === selectedId) ?? store.mapRuns[0] ?? null;
  const summary = useMemo(() => (selected ? calculateMapRunProfit(selected) : null), [selected]);
  const strategySummary = useMemo(() => {
    const grouped = new Map<string, { samples: number; totalNet: number; totalSec: number }>();
    for (const run of store.mapRuns) {
      const key = `${run.zone} · ${(run.strategyTags ?? []).join('+') || '태그 없음'}`;
      const value = grouped.get(key) ?? { samples: 0, totalNet: 0, totalSec: 0 };
      const profit = calculateMapRunProfit(run);
      value.samples += 1;
      value.totalNet += profit.estimatedNetEx;
      value.totalSec += Math.max(0, run.durationSec) + Math.max(0, run.hideoutBeforeSec);
      grouped.set(key, value);
    }
    return [...grouped.entries()]
      .map(([label, value]) => ({
        label,
        samples: value.samples,
        perHour: value.totalSec > 0 ? Math.round((value.totalNet * 360_000) / value.totalSec) / 100 : null,
      }))
      .sort((a, b) => (b.perHour ?? Number.NEGATIVE_INFINITY) - (a.perHour ?? Number.NEGATIVE_INFINITY))
      .slice(0, 5);
  }, [store.mapRuns]);

  const chooseMarket = (id: string, target: 'cost' | 'loot') => {
    const item = store.marketRates.items.find((entry) => entry.id === id);
    if (target === 'cost') {
      setCostMarketId(id);
      if (item) {
        setCostName(item.nameKo);
        setCostPrice(item.priceEx);
      }
    } else {
      setLootMarketId(id);
      if (item) {
        setLootName(item.nameKo);
        setLootPrice(item.priceEx);
      }
    }
  };

  const addCost = () => {
    if (!selected || !costName.trim() || costQty <= 0 || costPrice < 0) return;
    const cost: MapRunCost = {
      id: crypto.randomUUID(),
      name: costName.trim(),
      kind: costKind,
      quantity: costQty,
      unitPriceEx: costPrice,
      priceSource: costMarketId ? 'market' : 'manual',
      marketItemId: costMarketId || undefined,
      marketUpdatedAt: costMarketId ? store.marketRates.updatedAt : undefined,
    };
    store.updateMapRun(selected.id, { costs: [...(selected.costs ?? []), cost] });
    setCostName('');
    setCostQty(1);
    setCostPrice(0);
    setCostMarketId('');
    setCostKind('waystone');
  };

  const addLoot = () => {
    if (!selected || !lootName.trim() || lootQty <= 0) return;
    const loot: MapRunLoot = {
      id: crypto.randomUUID(),
      name: lootName.trim(),
      quantity: lootQty,
      snapshotUnitPriceEx: lootPrice,
      currentUnitPriceEx: lootPrice,
      soldTotalEx: lootSale,
      marketItemId: lootMarketId || undefined,
      priceUpdatedAt: lootMarketId ? store.marketRates.updatedAt : undefined,
    };
    store.updateMapRun(selected.id, { loot: [...(selected.loot ?? []), loot] });
    setLootName('');
    setLootQty(1);
    setLootPrice(null);
    setLootSale(null);
    setLootMarketId('');
  };

  const refreshCurrentPrices = () => {
    if (!selected) return;
    let updatedCount = 0;
    const nextLoot = (selected.loot ?? []).map((item) => {
      const rate = store.marketRates.items.find((entry) => entry.id === item.marketItemId);
      if (!rate) return item;
      updatedCount += 1;
      return { ...item, currentUnitPriceEx: rate.priceEx, priceUpdatedAt: store.marketRates.updatedAt };
    });
    store.updateMapRun(selected.id, { loot: nextLoot });
    if (updatedCount > 0) {
      setUseCurrentValuation(true);
      store.pushToast(
        'jade',
        '전리품 현재가 갱신 완료',
        `시세 연동 전리품 ${updatedCount}건의 현재가를 최신 시세(${store.marketRates.league})로 반영했습니다.`,
      );
    } else {
      store.pushToast(
        'gold',
        '현재가 갱신 대상 없음',
        '시세 드롭다운에서 선택한 전리품만 현재가로 자동 갱신할 수 있습니다.',
      );
    }
  };

  const addBulkLoot = () => {
    if (!selected) return;
    const parsed = parseLootBulkText(bulkLoot);
    setBulkErrors(parsed.errors);
    if (parsed.items.length > 0) {
      store.updateMapRun(selected.id, { loot: [...(selected.loot ?? []), ...parsed.items] });
      if (parsed.errors.length === 0) setBulkLoot('');
    }
  };

  const savePlanPreset = () => {
    if (!planName.trim()) return;
    const preset = {
      ...structuredClone(store.mapRunPlan),
      id: crypto.randomUUID(),
      name: planName.trim(),
      updatedAt: new Date().toISOString(),
    };
    store.setMapRunPlanPresets((previous) => [...previous, preset]);
    setPlanName('');
  };

  return (
    <section className="panel" aria-label="회차별 투자비와 전리품 장부">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 className="panel-title">회차별 투자·전리품·순이익</h2>
          <span className="panel-hint">
            현재 시세 {store.marketRates.league} · {store.marketRates.updatedAt} · {store.marketRates.source}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={store.mapRuns.length === 0}
            title={store.mapRuns.length === 0 ? '내보낼 지도 사냥 회차가 아직 없습니다.' : undefined}
            onClick={() =>
              store.mapRuns.length > 0 &&
              downloadText('poe2-map-runs.csv', exportMapRunsCsv(store.mapRuns), 'text/csv;charset=utf-8')
            }
          >
            <Download size={12} /> CSV
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={store.mapRuns.length === 0}
            title={store.mapRuns.length === 0 ? '내보낼 지도 사냥 회차가 아직 없습니다.' : undefined}
            onClick={() =>
              store.mapRuns.length > 0 &&
              downloadText('poe2-map-runs.json', exportMapRunsJson(store.mapRuns), 'application/json')
            }
          >
            <Download size={12} /> JSON
          </button>
        </div>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select
            className="select"
            value={selected?.id ?? ''}
            onChange={(event) => setSelectedId(event.target.value)}
            aria-label="편집할 지도 회차"
          >
            {store.mapRuns.map((run) => (
              <option key={run.id} value={run.id}>
                {run.zone} · {run.startedAt.slice(0, 16)}
              </option>
            ))}
          </select>
          <input
            className="input"
            value={zoneDraft}
            onChange={(event) => setZoneDraft(event.target.value)}
            placeholder="수동 회차 지도명"
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const id = store.addManualMapRun(zoneDraft);
              setSelectedId(id);
              setZoneDraft('');
            }}
          >
            <Plus size={12} /> 수동 회차
          </button>
        </div>
        <div
          className="sub-card"
          style={{ padding: 10, display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}
        >
          <span>
            <strong>다음 회차 계획</strong> · 비용 {store.mapRunPlan.costs.length}건 ·{' '}
            {store.mapRunPlan.strategyTags.join(', ') || '태그 없음'}
            <br />
            <small className="panel-hint">
              맵 진입 시 이 값을 실제 회차에 복사하며, 과거 회차 원가는 바꾸지 않습니다.
            </small>
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!selected}
            onClick={() =>
              selected &&
              store.setMapRunPlan({
                id: 'next-run',
                name: '다음 회차',
                costs: structuredClone(selected.costs ?? []),
                strategyTags: [...(selected.strategyTags ?? [])],
                note: selected.note ?? '',
                updatedAt: new Date().toISOString(),
              })
            }
          >
            현재 회차를 다음 계획으로
          </button>
        </div>
        <div
          style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}
          aria-label="저장된 투자 계획 프리셋"
        >
          <input
            className="input"
            value={planName}
            onChange={(event) => setPlanName(event.target.value)}
            placeholder="계획 프리셋 이름"
          />
          <button type="button" className="btn btn-sm" onClick={savePlanPreset} disabled={!planName.trim()}>
            계획 저장
          </button>
          {store.mapRunPlanPresets.map((preset) => (
            <span key={preset.id} style={{ display: 'inline-flex', gap: 3 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  store.setMapRunPlan({ ...structuredClone(preset), id: 'next-run', name: '다음 회차' })
                }
              >
                {preset.name}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-label={`${preset.name} 계획 삭제`}
                onClick={() =>
                  store.setMapRunPlanPresets((previous) => previous.filter((item) => item.id !== preset.id))
                }
              >
                <Trash2 size={11} />
              </button>
            </span>
          ))}
        </div>
        {(() => {
          const activeFindings = store.deathAnalysis.findings.filter((f) => f.id !== 'empty');
          if (activeFindings.length === 0) return null;
          return (
            <div className="sub-card" style={{ padding: 10 }} role="note" aria-label="현재 빌드와 맵 위험 예고">
              <strong>입장 전 위험 예고</strong>
              {activeFindings.slice(0, 2).map((finding) => (
                <p key={finding.id} className="panel-hint" style={{ margin: '5px 0 0' }}>
                  {finding.titleKo} · {finding.detailKo}
                </p>
              ))}
            </div>
          );
        })()}
        {!selected && (
          <div className="empty-state-box">
            <strong>아직 기록된 지도 사냥 회차가 없습니다</strong>
            <span>위 입력창에 지도명을 적고 &quot;수동 회차&quot;를 누르거나, 데스크톱 앱에서 게임 자동 연동을 켜면 회차가 자동으로 쌓입니다.</span>
          </div>
        )}
        {selected && summary && (
          <>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))',
                gap: 8,
                alignItems: 'end',
              }}
            >
              <label className="calc-field">
                지도명
                <input
                  className="input"
                  value={selected.zone}
                  onChange={(event) => store.updateMapRun(selected.id, { zone: event.target.value })}
                />
              </label>
              <label className="calc-field">
                티어
                <NumericInput
                  className="input num"
                  integer
                  min={1}
                  max={18}
                  emptyFallback={1}
                  value={selected.tier}
                  onChangeValue={(tier) => store.updateMapRun(selected.id, { tier })}
                />
              </label>
              <label className="calc-field">
                사냥 초
                <NumericInput
                  className="input num"
                  integer
                  min={0}
                  value={selected.durationSec}
                  onChangeValue={(durationSec) => store.updateMapRun(selected.id, { durationSec })}
                />
              </label>
              <label className="calc-field">
                준비 초
                <NumericInput
                  className="input num"
                  integer
                  min={0}
                  value={selected.hideoutBeforeSec}
                  onChangeValue={(hideoutBeforeSec) => store.updateMapRun(selected.id, { hideoutBeforeSec })}
                />
              </label>
              <label className="calc-field">
                사망
                <NumericInput
                  className="input num"
                  integer
                  min={0}
                  value={selected.deaths}
                  onChangeValue={(deaths) => store.updateMapRun(selected.id, { deaths })}
                />
              </label>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  store.deleteMapRun(selected.id);
                  setSelectedId('');
                }}
              >
                <Trash2 size={12} /> 회차 삭제
              </button>
            </div>
            <input
              className="input"
              value={selected.note ?? ''}
              onChange={(event) => store.updateMapRun(selected.id, { note: event.target.value })}
              placeholder="전략·사원 배치·중단 사유 메모"
            />
            <StrategyTagsInput
              runId={selected.id}
              tags={selected.strategyTags ?? []}
              onCommit={(strategyTags) => store.updateMapRun(selected.id, { strategyTags })}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
              <span className="panel-hint">순이익 평가 기준</span>
              <div className="segmented" role="group" aria-label="순이익 평가 기준 전환">
                <button
                  type="button"
                  className={`segmented-btn ${!useCurrentValuation ? 'active' : ''}`}
                  style={{ padding: '2px 8px', fontSize: 11.5 }}
                  onClick={() => setUseCurrentValuation(false)}
                >
                  당시 스냅샷
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${useCurrentValuation ? 'active' : ''}`}
                  style={{ padding: '2px 8px', fontSize: 11.5 }}
                  onClick={() => setUseCurrentValuation(true)}
                >
                  현재가 기준
                </button>
              </div>
            </div>
            <div className="metric-strip" style={{ border: 0 }}>
              <div className="metric-cell">
                <span className="kpi-label">투자비</span>
                <span className="kpi-value">{summary.costEx} 엑잘</span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">{useCurrentValuation ? '현재가 순이익' : '평가 순이익'}</span>
                {(() => {
                  const activeNet = useCurrentValuation ? summary.currentNetEx : summary.estimatedNetEx;
                  const activePerHour = useCurrentValuation ? summary.currentPerHourEx : summary.estimatedPerHourEx;
                  const altLabel = useCurrentValuation
                    ? `스냅샷 ${summary.estimatedNetEx} 엑잘`
                    : `현재가 ${summary.currentNetEx} 엑잘`;
                  return (
                    <>
                      <span className={`kpi-value ${activeNet < 0 ? 'crimson' : 'jade'}`}>
                        {activeNet} 엑잘
                      </span>
                      <span className="kpi-meta">
                        {activePerHour !== null
                          ? `시간당 ${activePerHour} 엑잘 · ${altLabel}`
                          : `사냥 시간 기록 후 집계 · ${altLabel}`}
                      </span>
                    </>
                  );
                })()}
              </div>
              <div className="metric-cell">
                <span className="kpi-label">실현 순이익</span>
                <span className={`kpi-value ${summary.realizedNetEx < 0 ? 'crimson' : 'gold'}`}>
                  {summary.realizedNetEx} 엑잘
                </span>
                <span className="kpi-meta">판매 확정액만 합산</span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">미평가</span>
                <span className="kpi-value">{summary.unpricedCount}건</span>
              </div>
            </div>
            <div className="equal-split">
              <div className="sub-card" style={{ padding: 12 }}>
                <strong>회차 투자비</strong>
                <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                  <select
                    className="select"
                    value={costMarketId}
                    onChange={(event) => chooseMarket(event.target.value, 'cost')}
                  >
                    <option value="">수동 단가</option>
                    {store.marketRates.items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.nameKo} · {item.priceEx} Ex
                      </option>
                    ))}
                  </select>
                  <select
                    className="select"
                    value={costKind}
                    onChange={(event) => setCostKind(event.target.value as MapRunCost['kind'])}
                  >
                    <option value="waystone">경로석</option>
                    <option value="tablet">석판</option>
                    <option value="material">재료</option>
                    <option value="special">특수 콘텐츠</option>
                    <option value="other">기타</option>
                  </select>
                  <input
                    className="input"
                    value={costName}
                    onChange={(event) => setCostName(event.target.value)}
                    placeholder="경로석·석판·재료"
                  />
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 6, alignItems: 'end' }}>
                    <label className="calc-field">
                      수량
                      <NumericInput
                        className="input num"
                        min={0}
                        emptyFallback={1}
                        value={costQty}
                        onChangeValue={setCostQty}
                        aria-label="투자 수량"
                      />
                    </label>
                    <label className="calc-field">
                      개당 엑잘
                      <NumericInput
                        className="input num"
                        min={0}
                        value={costPrice}
                        onChangeValue={setCostPrice}
                        aria-label="투자 개당 엑잘"
                      />
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!costName.trim() || costQty <= 0}
                      title={!costName.trim() ? '투자 항목 이름을 입력해 주세요.' : undefined}
                      onClick={addCost}
                    >
                      <Plus size={12} /> 추가
                    </button>
                  </div>
                  {(selected.costs ?? []).map((item) => (
                    <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                      <span>
                        {item.name} · {item.quantity} × {item.unitPriceEx} 엑잘{' '}
                        <small>{item.priceSource === 'market' ? '시세 스냅샷' : '직접 입력'}</small>
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        aria-label={`${item.name} 투자비 삭제`}
                        onClick={() =>
                          store.updateMapRun(selected.id, {
                            costs: (selected.costs ?? []).filter((entry) => entry.id !== item.id),
                          })
                        }
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
              <div className="sub-card" style={{ padding: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <strong>수동 전리품</strong>
                  <button type="button" className="btn btn-sm" onClick={refreshCurrentPrices}>
                    <RefreshCw size={12} /> 현재가
                  </button>
                </div>
                <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                  <select
                    className="select"
                    value={lootMarketId}
                    onChange={(event) => chooseMarket(event.target.value, 'loot')}
                  >
                    <option value="">평가가 없음/수동</option>
                    {store.marketRates.items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.nameKo} · {item.priceEx} Ex
                      </option>
                    ))}
                  </select>
                  <input
                    className="input"
                    value={lootName}
                    onChange={(event) => setLootName(event.target.value)}
                    placeholder="전리품 이름"
                  />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(92px, 1fr))', gap: 6, alignItems: 'end' }}>
                    <label className="calc-field">
                      수량
                      <NumericInput
                        className="input num"
                        min={0}
                        emptyFallback={1}
                        value={lootQty}
                        onChangeValue={setLootQty}
                        aria-label="전리품 수량"
                      />
                    </label>
                    <label className="calc-field">
                      개당 엑잘
                      <NumericInput
                        className="input num"
                        min={0}
                        allowEmpty
                        value={lootPrice}
                        onChangeValue={() => {}}
                        onChangeNullable={setLootPrice}
                        placeholder="선택"
                      />
                    </label>
                    <label className="calc-field">
                      판매 총액
                      <NumericInput
                        className="input num"
                        min={0}
                        allowEmpty
                        value={lootSale}
                        onChangeValue={() => {}}
                        onChangeNullable={setLootSale}
                        placeholder="선택"
                      />
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!lootName.trim() || lootQty <= 0}
                      title={!lootName.trim() ? '전리품 이름을 입력해 주세요.' : undefined}
                      onClick={addLoot}
                    >
                      <Plus size={12} /> 추가
                    </button>
                  </div>
                  <textarea
                    className="input"
                    value={bulkLoot}
                    onChange={(event) => setBulkLoot(event.target.value)}
                    placeholder={
                      '일괄 붙여넣기: 이름, 수량, 당시 개당 엑잘, 판매 총액(선택)\n예: 신성한 오브, 1, 112'
                    }
                  />
                  <button type="button" className="btn btn-sm" onClick={addBulkLoot} disabled={!bulkLoot.trim()}>
                    전리품 일괄 추가
                  </button>
                  {bulkErrors.map((error) => (
                    <p key={error} style={{ color: '#f39595', margin: 0 }}>
                      {error}
                    </p>
                  ))}
                  {(selected.loot ?? []).map((item) => (
                    <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                      <span>
                        {item.name} · {item.quantity}개 ·{' '}
                        {item.soldTotalEx !== null
                          ? `판매 ${item.soldTotalEx} 엑잘`
                          : `당시 ${item.snapshotUnitPriceEx ?? '미상'} / 현재 ${item.currentUnitPriceEx ?? '미상'} 엑잘`}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        aria-label={`${item.name} 전리품 삭제`}
                        onClick={() =>
                          store.updateMapRun(selected.id, {
                            loot: (selected.loot ?? []).filter((entry) => entry.id !== item.id),
                          })
                        }
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
        {strategySummary.length > 0 && (
          <div className="sub-card" style={{ padding: 12 }}>
            <strong>지도·전략별 표본 비교</strong>
            <div style={{ display: 'grid', gap: 5, marginTop: 8 }}>
              {strategySummary.map((row) => (
                <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span>{row.label}</span>
                  <span className="num" style={{ color: row.perHour !== null && row.perHour < 0 ? 'var(--crimson)' : undefined }}>
                    표본 {row.samples}회 · {row.perHour !== null ? `시간당 ${row.perHour} 엑잘` : '시간 기록 후 집계'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function StrategyTagsInput({
  runId,
  tags,
  onCommit,
}: {
  runId: string;
  tags: string[];
  onCommit: (next: string[]) => void;
}) {
  const joined = tags.join(', ');
  const [draft, setDraft] = useState(joined);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(joined);
  }, [runId, joined, focused]);

  const commit = (raw: string) => {
    onCommit(raw.split(',').map((v) => v.trim()).filter(Boolean));
  };

  return (
    <input
      className="input"
      value={draft}
      placeholder="전략 태그 (쉼표 구분, 예: 균열, 의식)"
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isImeComposing(e)) {
          e.preventDefault();
          commit(draft);
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
    />
  );
}
