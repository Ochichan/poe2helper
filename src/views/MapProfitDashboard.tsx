import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, Check, Coins, FileText, ShieldCheck, Sparkles, TrendingUp } from 'lucide-react';
import type { AppStore } from '../store/useAppStore';
import { currentResults } from '../engine/calculationEvidence';
import { parseDumpLootText } from '../engine/dumpLootParser';
import { buildAmortizedMapCost, parseWaystoneOrTablet } from '../engine/waystoneTabletParser';
import { computeMapRunAnalytics, saveMapRunsToVault } from '../engine/mapRunAnalytics';
import { formatDuration } from '../engine/telemetryEngine';

interface MapProfitDashboardProps {
  store: AppStore;
}

const DEFAULT_DIVINE_RATE_EX = 80;

export function MapProfitDashboard({ store }: MapProfitDashboardProps) {
  const [dumpText, setDumpText] = useState('');
  const [waystoneText, setWaystoneText] = useState('');
  const [tabletCostEx, setTabletCostEx] = useState('30');
  const [targetRunId, setTargetRunId] = useState<string>('');
  const [statusMsg, setStatusMsg] = useState<{ tone: 'jade' | 'crimson'; text: string } | null>(null);

  const divineExRate = useMemo(() => {
    const div = store.marketRates?.items.find((i) => i.id === 'divine' || /divine orb/i.test(i.nameEn ?? ''));
    return div && div.priceEx > 0 ? div.priceEx : DEFAULT_DIVINE_RATE_EX;
  }, [store.marketRates]);

  const analytics = useMemo(
    () => computeMapRunAnalytics(store.mapRuns, { divineExRate }),
    [store.mapRuns, divineExRate],
  );

  // Sync map runs into IndexedDB vault asynchronously whenever real (non-demo) mapRuns changes
  useEffect(() => {
    if (!store.isDemoDataActive && store.mapRuns.length > 0) {
      void saveMapRunsToVault(store.mapRuns).catch(() => undefined);
    }
  }, [store.mapRuns, store.isDemoDataActive]);

  const dumpPreview = useMemo(
    () => (dumpText.trim() ? parseDumpLootText(dumpText, store.marketRates, store.uniqueMarketSnapshot ?? undefined) : null),
    [dumpText, store.marketRates, store.uniqueMarketSnapshot],
  );

  const preciseOutputs = currentResults(store.pobPrecise?.view);
  const waystonePreview = useMemo(
    () =>
      waystoneText.trim()
        ? parseWaystoneOrTablet(waystoneText, {
            state: store.pob2State,
            report: store.pob2Report,
            preciseOutputs,
          })
        : null,
    [waystoneText, store.pob2State, store.pob2Report, preciseOutputs],
  );

  const targetRun = store.mapRuns.find((r) => r.id === targetRunId) ?? store.mapRuns[0] ?? null;

  const handleAttachDumpLoot = () => {
    if (!dumpPreview || dumpPreview.lootRecords.length === 0) return;
    if (!targetRun) {
      setStatusMsg({ tone: 'crimson', text: '먼저 맵 런 1건을 기록한 뒤 획득 전리품을 연결해 주세요.' });
      return;
    }
    const mergedLoot = [...(targetRun.loot ?? []), ...dumpPreview.lootRecords];
    store.updateMapRun?.(targetRun.id, { loot: mergedLoot });
    setStatusMsg({
      tone: 'jade',
      text: `${targetRun.zone} 런에 ${dumpPreview.lootRecords.length}종 (${dumpPreview.totalEx.toFixed(1)} 엑잘) 전리품을 추가했습니다.`,
    });
    setDumpText('');
  };

  const handleAttachWaystoneCost = () => {
    if (!waystonePreview) return;
    if (!targetRun) {
      setStatusMsg({ tone: 'crimson', text: '먼저 맵 런 1건을 기록한 뒤 경로석/석판 비용을 연결해 주세요.' });
      return;
    }
    const parsedCost = Number(tabletCostEx.replace(/,/g, '').trim());
    if (tabletCostEx.trim() !== '' && (!Number.isFinite(parsedCost) || parsedCost < 0)) {
      setStatusMsg({ tone: 'crimson', text: '구매가(엑잘)는 0 이상의 숫자로 입력해 주세요.' });
      return;
    }
    const safeCost = Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : 0;
    const cost = buildAmortizedMapCost(waystonePreview, safeCost);
    const mergedCosts = [...(targetRun.costs ?? []), cost];
    const mergedTags = [...new Set([...(targetRun.strategyTags ?? []), ...waystonePreview.strategyTags])];
    store.updateMapRun?.(targetRun.id, { costs: mergedCosts, strategyTags: mergedTags });
    setStatusMsg({
      tone: 'jade',
      text: `${targetRun.zone} 런에 ${cost.name} (${cost.unitPriceEx} 엑잘/맵) 비용을 반영했습니다.`,
    });
    setWaystoneText('');
  };

  const timelineSvg = useMemo(() => {
    const pts = analytics.timeline;
    if (pts.length < 2) return null;
    const w = 440;
    const h = 110;
    const pad = 12;
    const allVals = pts.flatMap((p) => [p.cumulativeRawNetEx, p.cumulativeTrimmedNetEx, 0]);
    const minV = Math.min(...allVals);
    const maxV = Math.max(...allVals, 10);
    const span = Math.max(1, maxV - minV);
    const xOf = (idx: number) => pad + (idx / (pts.length - 1)) * (w - pad * 2);
    const yOf = (val: number) => h - pad - ((val - minV) / span) * (h - pad * 2);
    const rawPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.cumulativeRawNetEx).toFixed(1)}`).join(' ');
    const trimPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.cumulativeTrimmedNetEx).toFixed(1)}`).join(' ');
    return { w, h, rawPath, trimPath, zeroY: yOf(0) };
  }, [analytics.timeline]);

  return (
    <section className="panel" aria-label="맵 파밍 수익 대시보드 및 덤프 정산">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 className="panel-title">
            <BarChart3 size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            맵 파밍 수익 대시보드 (잭팟 분리 · 원-페이스트 정산)
          </h2>
          <p className="panel-hint" style={{ margin: '4px 0 0' }}>
            1 디바인({divineExRate} 엑잘) 이상 잭팟 드롭을 분리해 실제 안정 시간당 수익과 전략 A/B 효율을 비교합니다.
          </p>
        </div>
        <span className="tag tag-gold">
          누적 {analytics.runCount}런 · {formatDuration(analytics.totalDurationSec)}
        </span>
      </div>

      <div className="panel-body" style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 10 }}>
          <div className="sub-card" style={{ padding: 10 }}>
            <div className="panel-hint">안정 수익 (잭팟 제외)</div>
            <div className="mono" style={{ fontSize: 18, fontWeight: 700, color: analytics.trimmedExPerHour < 0 ? 'var(--crimson)' : 'var(--jade)' }}>
              {analytics.trimmedExPerHour.toFixed(1)} 엑잘/시간
            </div>
            <div className="panel-hint">{analytics.trimmedDivPerHour.toFixed(2)} 디바인/시간 · 순이익 {analytics.trimmedNetEx} 엑잘</div>
          </div>
          <div className="sub-card" style={{ padding: 10 }}>
            <div className="panel-hint">전체 수익 (잭팟 포함)</div>
            <div className="mono" style={{ fontSize: 18, fontWeight: 700, color: analytics.rawExPerHour < 0 ? 'var(--crimson)' : 'var(--gold)' }}>
              {analytics.rawExPerHour.toFixed(1)} 엑잘/시간
            </div>
            <div className="panel-hint">{analytics.rawDivPerHour.toFixed(2)} 디바인/시간 · 순이익 {analytics.rawNetEx} 엑잘</div>
          </div>
          <div className="sub-card" style={{ padding: 10 }}>
            <div className="panel-hint">분리된 잭팟 (≥1 디바인)</div>
            <div className="mono" style={{ fontSize: 18, fontWeight: 700 }}>
              {analytics.jackpotTotalEx} 엑잘
            </div>
            <div className="panel-hint">{analytics.jackpotDropCount}건 고가 드롭 분리</div>
          </div>
          <div className="sub-card" style={{ padding: 10 }}>
            <div className="panel-hint">총 투자 비용 / 사망</div>
            <div className="mono" style={{ fontSize: 18, fontWeight: 700 }}>
              {analytics.totalCostEx} 엑잘
            </div>
            <div className="panel-hint">사망 {analytics.totalDeaths}회</div>
          </div>
        </div>

        {timelineSvg && (
          <div className="sub-card" style={{ padding: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                <TrendingUp size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                세션 누적 순이익 추이 (금색: 전체 / 녹색: 잭팟 제외 안정)
              </span>
              <span className="panel-hint">{analytics.timeline.length}런 기준</span>
            </div>
            <svg viewBox={`0 0 ${timelineSvg.w} ${timelineSvg.h}`} style={{ width: '100%', height: 110, display: 'block' }}>
              <line x1="12" x2={timelineSvg.w - 12} y1={timelineSvg.zeroY} y2={timelineSvg.zeroY} stroke="rgba(255,255,255,0.14)" strokeDasharray="3 3" />
              <path d={timelineSvg.rawPath} fill="none" stroke="#eab308" strokeWidth="2" />
              <path d={timelineSvg.trimPath} fill="none" stroke="#22c55e" strokeWidth="2" />
            </svg>
          </div>
        )}

        {analytics.strategies.length > 0 && (
          <div className="sub-card" style={{ padding: 10, overflowX: 'auto' }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6 }}>전략 A/B 수익 비교표</div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-subtle)' }}>
                  <th style={{ padding: '4px 6px' }}>전략 태그</th>
                  <th style={{ padding: '4px 6px' }}>런</th>
                  <th style={{ padding: '4px 6px' }}>안정 엑잘/시간</th>
                  <th style={{ padding: '4px 6px' }}>전체 엑잘/시간</th>
                  <th style={{ padding: '4px 6px' }}>안정 디바인/시간</th>
                  <th style={{ padding: '4px 6px' }}>수익률</th>
                  <th style={{ padding: '4px 6px' }}>사망/10런</th>
                </tr>
              </thead>
              <tbody>
                {analytics.strategies.map((s) => (
                  <tr key={s.strategyKey} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                    <td style={{ padding: '5px 6px', fontWeight: 600 }}>{s.strategyKey}</td>
                    <td style={{ padding: '5px 6px' }} className="mono">{s.runs}</td>
                    <td style={{ padding: '5px 6px', color: s.trimmedExPerHour < 0 ? 'var(--crimson)' : 'var(--jade)' }} className="mono">{s.trimmedExPerHour}</td>
                    <td style={{ padding: '5px 6px', color: s.rawExPerHour < 0 ? 'var(--crimson)' : 'var(--gold)' }} className="mono">{s.rawExPerHour}</td>
                    <td style={{ padding: '5px 6px', color: s.trimmedDivPerHour < 0 ? 'var(--crimson)' : undefined }} className="mono">{s.trimmedDivPerHour}</td>
                    <td style={{ padding: '5px 6px', color: s.roiPct < 0 ? 'var(--crimson)' : undefined }} className="mono">{s.roiPct}%</td>
                    <td style={{ padding: '5px 6px' }} className="mono">{s.deathsPer10Runs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {store.mapRuns.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)' }}>
              비용·전리품을 반영할 런 선택
              <select
                className="select"
                aria-label="비용 및 전리품 반영 대상 맵 런"
                value={targetRun?.id ?? ''}
                onChange={(e) => setTargetRunId(e.target.value)}
              >
                {store.mapRuns.slice(0, 20).map((run, idx) => (
                  <option key={run.id} value={run.id}>
                    {idx === 0 ? '[최근] ' : ''}
                    {run.zone}{run.tier > 0 ? ` (T${run.tier})` : ''} · {run.startedAt.slice(5, 16).replace('T', ' ')}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 12 }}>
          <div className="sub-card" style={{ padding: 12, display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              <FileText size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              경로석 · 석판 붙여넣기 정산 (위험 감지 & 분할 상각)
            </div>
            <textarea
              className="input mono"
              style={{ minHeight: 84, fontSize: 11.5 }}
              value={waystoneText}
              onChange={(e) => setWaystoneText(e.target.value)}
              placeholder={'인게임에서 경로석 또는 선구자 석판을 Ctrl+C 후 붙여넣으세요.\n(빌드 위험 옵션 자동 점검 + 다회 석판 비용 분할)'}
            />
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                구매가(엑잘)
                <input
                  type="number"
                  min={0}
                  step="any"
                  className="input num"
                  style={{ width: 76 }}
                  value={tabletCostEx}
                  onChange={(e) => setTabletCostEx(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!waystonePreview}
                title={
                  !waystoneText.trim()
                    ? '먼저 경로석 또는 선구자 석판 텍스트를 붙여넣어 주세요.'
                    : !waystonePreview
                      ? '유효한 경로석·석판 원문으로 인식되지 않았습니다.'
                      : undefined
                }
                onClick={handleAttachWaystoneCost}
              >
                <Sparkles size={13} /> 선택한 런 비용·태그 반영
              </button>
            </div>
            {waystoneText.trim() !== '' && !waystonePreview && (
              <div className="panel-hint" role="status" style={{ color: 'var(--gold)', fontSize: 11.5 }}>
                경로석 또는 선구자 석판 원문으로 인식하지 못했습니다. 게임에서 경로석/석판에 마우스를 올리고 Ctrl+C로 복사한 전체 텍스트를 붙여넣어 주세요.
              </div>
            )}
            {waystonePreview && (
              <div style={{ fontSize: 12, display: 'grid', gap: 4 }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className={`tag ${waystonePreview.safeForBuild ? 'tag-jade' : 'tag-crimson'}`}>
                    {waystonePreview.safeForBuild ? <ShieldCheck size={12} /> : <AlertTriangle size={12} />}
                    {waystonePreview.safeForBuild ? '안전 실행 가능' : `위험 옵션 ${waystonePreview.hazards.length}건`}
                  </span>
                  {waystonePreview.tier && <span className="tag">T{waystonePreview.tier}</span>}
                  {waystonePreview.remainingUses && <span className="tag">{waystonePreview.remainingUses}회 분할</span>}
                  {waystonePreview.packSizePct > 0 && <span className="tag">무리 +{waystonePreview.packSizePct}%</span>}
                  {waystonePreview.itemRarityPct > 0 && <span className="tag">희귀 +{waystonePreview.itemRarityPct}%</span>}
                </div>
                {waystonePreview.hazards.map((h) => (
                  <div key={h.optionId} style={{ color: 'var(--crimson)' }}>
                    • {h.labelKo}: {h.reasonKo}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="sub-card" style={{ padding: 12, display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              <Coins size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              덤프 루트 일괄 붙여넣기 정산 (Ctrl+C 다중 블록 / 텍스트)
            </div>
            <textarea
              className="input mono"
              style={{ minHeight: 84, fontSize: 11.5 }}
              value={dumpText}
              onChange={(e) => setDumpText(e.target.value)}
              placeholder={'Divine Orb x2\n엑잘티드 오브 15\n또는 여러 아이템 Ctrl+C 블록을 한 번에 붙여넣으세요.'}
            />
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!dumpPreview || dumpPreview.items.length === 0}
                title={!dumpPreview || dumpPreview.items.length === 0 ? '먼저 전리품 텍스트를 입력해 주세요.' : undefined}
                onClick={handleAttachDumpLoot}
              >
                <Check size={13} /> 선택한 런 전리품으로 저장
              </button>
              {dumpPreview && (
                <span className="panel-hint">
                  합계 <strong className="mono">{dumpPreview.totalEx} 엑잘 ({dumpPreview.totalDiv} 디바인)</strong> · 시세 일치 {dumpPreview.matchedCount}종
                  {dumpPreview.duplicateBlockCount > 0 ? ` · 중복 제외 ${dumpPreview.duplicateBlockCount}건` : ''}
                </span>
              )}
            </div>
          </div>
        </div>

        {statusMsg && (
          <div
            role="status"
            className="panel-hint"
            style={{ color: statusMsg.tone === 'crimson' ? '#f08080' : 'var(--jade)' }}
          >
            {statusMsg.text}
          </div>
        )}
      </div>
    </section>
  );
}
