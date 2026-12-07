import { useMemo, useState } from 'react';
import { Check, Download, MapPin, Pencil, Plus, Share2, Skull } from 'lucide-react';
import type { DeathLogEntry } from '../data/squadData';
import { computeCampaignSummary, computeMappingTelemetry, formatDuration } from '../engine/telemetryEngine';
import type { AppStore } from '../store/useAppStore';

interface CampaignViewProps {
  store: AppStore;
}

const DAMAGE_TYPES: DeathLogEntry['damageType'][] = ['물리', '화염', '냉기', '번개', '카오스', '지속피해(DoT)'];

function rewardTagClass(type: string) {
  if (type === 'passive') return 'tag-jade';
  if (type === 'spirit' || type === 'conquest') return 'tag-gold';
  if (type === 'choice') return 'tag-crimson';
  return 'tag-quiet';
}

export function CampaignView({ store }: CampaignViewProps) {
  const [selectedAct, setSelectedAct] = useState<1 | 2 | 3 | 4 | 5 | 6>(5);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<string>('');
  const [newPoiZone, setNewPoiZone] = useState<string>('');
  const [newPoiTitle, setNewPoiTitle] = useState<string>('');
  const [newPoiNote, setNewPoiNote] = useState<string>('');
  const [newPoiOpen, setNewPoiOpen] = useState<boolean>(false);
  const [deathModNote, setDeathModNote] = useState<string>('');

  const summary = useMemo(() => computeCampaignSummary(store.campaignSteps), [store.campaignSteps]);
  const atlas = useMemo(() => computeMappingTelemetry(store.mapRuns), [store.mapRuns]);

  const currentZoneMatch = useMemo(() => {
    const z = store.currentZone.toLowerCase();
    return store.campaignSteps.find(
      (s) => z.includes(s.zoneKo.toLowerCase()) || z.includes(s.zoneEn.toLowerCase()),
    );
  }, [store.campaignSteps, store.currentZone]);

  const visibleSteps = useMemo(
    () => store.campaignSteps.filter((s) => s.act === selectedAct),
    [store.campaignSteps, selectedAct],
  );

  const deathBreakdown = useMemo(() => {
    const counts = DAMAGE_TYPES.map((type) => ({
      type,
      count: store.deathLogs.filter((d) => d.damageType === type).length,
    }));
    const maxCount = Math.max(1, ...counts.map((c) => c.count));
    return { counts, maxCount };
  }, [store.deathLogs]);

  const exportActiveData = () => {
    const isAtlas = store.campaignSubTab === 'atlas';
    const isDeaths = store.campaignSubTab === 'deaths';
    const data = isDeaths ? store.deathLogs : isAtlas ? store.mapRuns : store.campaignSteps;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isDeaths ? 'poe2-death-recap.json' : isAtlas ? 'poe2-atlas-session.json' : 'poe2-campaign-notes.json';
    a.click();
    URL.revokeObjectURL(url);
    store.pushToast('jade', '기록 내보내기 완료', '현재 탭 데이터를 JSON 파일로 저장했습니다.');
  };

  const handleAddPoi = () => {
    if (!newPoiZone.trim() || !newPoiTitle.trim()) return;
    const actTarget: 5 | 6 = selectedAct === 6 ? 6 : 5;
    store.addCustomPoiStep(actTarget, newPoiZone.trim(), newPoiTitle.trim(), newPoiNote.trim());
    setNewPoiZone('');
    setNewPoiTitle('');
    setNewPoiNote('');
    setNewPoiOpen(false);
  };

  // Atlas SVG Chart Scaling: Round 2-minute Y-axis intervals tightly fitting data (00:00, 02:00, 04:00, 06:00)
  const chartRuns = useMemo(() => store.mapRuns.slice(0, 8).reverse(), [store.mapRuns]);
  const maxCycleSec = Math.max(240, ...chartRuns.map((r) => r.durationSec + r.hideoutBeforeSec));
  const yMaxSec = Math.max(360, Math.ceil(maxCycleSec / 120) * 120);
  const yTicks = Array.from({ length: Math.floor(yMaxSec / 120) + 1 }, (_, i) => i * 120);

  return (
    <div className="view-container">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {store.campaignSubTab === 'campaign'
              ? '6막 캠페인 네비게이터'
              : store.campaignSubTab === 'atlas'
                ? '아틀라스 맵핑 효율'
                : '1.0 사망 요약 누적 분석기'}
          </h1>
          <div className="inline-summary">
            {store.campaignSubTab === 'campaign' ? (
              <>
                <span>
                  진행률 <strong className="num gold">{summary.completed}/{summary.total} ({summary.percent}%)</strong>
                </span>
                <span className="inline-dot" />
                <span>
                  패시브 <strong className="num jade">+{summary.passivesEarned} 포인트</strong>
                </span>
                <span className="inline-dot" />
                <span>
                  정신력 <strong className="num">+{summary.spiritEarned}</strong>
                </span>
              </>
            ) : store.campaignSubTab === 'atlas' ? (
              <>
                <span>
                  최근 완주 <strong className="num">{atlas.totalMaps}맵</strong>
                </span>
                <span className="inline-dot" />
                <span>
                  세션 사망 <strong className="num crimson">{atlas.totalDeaths + store.sessionDeaths - 1}회</strong>
                </span>
              </>
            ) : (
              <>
                <span>
                  누적 기록 <strong className="num crimson">{store.deathLogs.length}회</strong>
                </span>
                <span className="inline-dot" />
                <span>기본 사망 요약(Death Recap)에 빠진 지속피해·속성 통계 보완</span>
              </>
            )}
          </div>
        </div>

        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={exportActiveData}>
            <Download size={14} />
            {store.campaignSubTab === 'campaign' ? '메모 백업' : '기록 내보내기'}
          </button>
        </div>
      </div>

      {/* Left-Aligned Sub-Navigation Bar */}
      <nav className="page-tabbar" aria-label="캠페인 맵핑 사망 전환">
        <div className="underline-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={store.campaignSubTab === 'campaign'}
            className={`underline-tab ${store.campaignSubTab === 'campaign' ? 'active' : ''}`}
            onClick={() => store.setCampaignSubTab('campaign')}
          >
            캠페인 1~6막
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={store.campaignSubTab === 'atlas'}
            className={`underline-tab ${store.campaignSubTab === 'atlas' ? 'active' : ''}`}
            onClick={() => store.setCampaignSubTab('atlas')}
          >
            맵핑 효율
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={store.campaignSubTab === 'deaths'}
            className={`underline-tab ${store.campaignSubTab === 'deaths' ? 'active' : ''}`}
            onClick={() => store.setCampaignSubTab('deaths')}
          >
            사망 분석
          </button>
        </div>
      </nav>

      {/* Sub-tab 1: Act 1–6 Campaign Tracker */}
      {store.campaignSubTab === 'campaign' && (
        <>
          <section className="zone-spotlight" aria-label="현재 구역 자동 안내">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <MapPin size={18} style={{ color: 'var(--gold)', flexShrink: 0 }} />
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 15 }}>{store.currentZone}</strong>
                  {currentZoneMatch && (
                    <span className={`tag ${rewardTagClass(currentZoneMatch.rewardType)}`}>
                      {currentZoneMatch.rewardBadge}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 3 }}>
                  {currentZoneMatch
                    ? `${currentZoneMatch.titleKo} — ${currentZoneMatch.detailKo}`
                    : '구역 이동 로그에 맞춰 현재 구역의 필수 보상을 자동으로 표시합니다.'}
                </div>
              </div>
            </div>
            <span className="num" style={{ fontSize: 16, fontWeight: 600, flexShrink: 0 }}>
              {formatDuration(store.zoneElapsedSec)}
            </span>
          </section>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div className="act-pills" role="tablist" aria-label="액트 선택">
              {summary.byAct.map((item) => (
                <button
                  key={item.act}
                  type="button"
                  role="tab"
                  aria-selected={selectedAct === item.act}
                  className={`act-pill ${selectedAct === item.act ? 'active' : ''}`}
                  onClick={() => setSelectedAct(item.act)}
                >
                  <span>{item.act}막</span>
                  <span className="num" style={{ fontSize: 12, color: item.done === item.total ? 'var(--jade)' : undefined }}>
                    {item.done}/{item.total}
                  </span>
                </button>
              ))}
            </div>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setNewPoiOpen((v) => !v)}
            >
              <Plus size={14} />
              오리아스 메모 추가
            </button>
          </div>

          {newPoiOpen && (
            <div className="panel panel-body" style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr 1.5fr auto', gap: 10 }}>
              <input
                className="input"
                placeholder="구역명 (예: 오리아스 광장)"
                value={newPoiZone}
                onChange={(e) => setNewPoiZone(e.target.value)}
              />
              <input
                className="input"
                placeholder="보상 또는 보스명"
                value={newPoiTitle}
                onChange={(e) => setNewPoiTitle(e.target.value)}
              />
              <input
                className="input"
                placeholder="2회차용 동선 팁 메모"
                value={newPoiNote}
                onChange={(e) => setNewPoiNote(e.target.value)}
              />
              <button type="button" className="btn btn-primary" onClick={handleAddPoi}>
                저장
              </button>
            </div>
          )}

          <section className="panel">
            {visibleSteps.map((step) => (
              <div key={step.id} className={`step-row ${step.completed ? 'done' : ''}`}>
                <button
                  type="button"
                  className={`step-checkbox ${step.completed ? 'checked' : ''}`}
                  aria-label={`${step.titleKo} 완료 토글`}
                  onClick={() => store.toggleCampaignStep(step.id)}
                >
                  {step.completed && <Check size={13} strokeWidth={2.5} />}
                </button>

                <div>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                    <span className="step-title">{step.titleKo}</span>
                    <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{step.zoneKo}</span>
                  </div>
                  <div className="step-detail">{step.detailKo}</div>
                  {step.userNote && editingNoteId !== step.id && (
                    <div className="step-note">메모 · {step.userNote}</div>
                  )}
                  {editingNoteId === step.id && (
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <input
                        className="input"
                        style={{ flex: 1 }}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder="동선·보스 위치 메모 입력"
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          store.updateCampaignNote(step.id, noteDraft);
                          setEditingNoteId(null);
                        }}
                      >
                        저장
                      </button>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className={`tag ${rewardTagClass(step.rewardType)}`}>{step.rewardBadge}</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setEditingNoteId(editingNoteId === step.id ? null : step.id);
                      setNoteDraft(step.userNote ?? '');
                    }}
                  >
                    <Pencil size={12} />
                    메모
                  </button>
                  {step.act >= 5 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      title="이 오리아스 메모를 파티 공용 보드에 공유"
                      onClick={() =>
                        void store.publishSharedItem('poi', `${step.act}막 ${step.zoneKo} — ${step.titleKo}`, step.userNote || step.detailKo, {
                          act: step.act,
                          zoneKo: step.zoneKo,
                          note: step.userNote || step.detailKo,
                        })
                      }
                    >
                      <Share2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </section>
        </>
      )}

      {/* Sub-tab 2: Atlas Mapping Efficiency with Scaled SVG Chart + 8/8 Table */}
      {store.campaignSubTab === 'atlas' && (
        <>
          <section className="metric-strip" aria-label="아틀라스 핵심 지표">
            <div className="metric-cell">
              <span className="kpi-label">시간당 맵 클리어</span>
              <span className="kpi-value jade">{atlas.mapsPerHour} 맵/시간</span>
              <span className="kpi-meta">평균 맵 소요 {formatDuration(atlas.avgMapSec)}</span>
            </div>
            <div className="metric-cell">
              <span className="kpi-label">은신처 체류율 (용암 지표)</span>
              <span className={`kpi-value ${atlas.hideoutLavaPct <= 20 ? 'jade' : 'gold'}`}>
                {atlas.hideoutLavaPct}%
              </span>
              <span className="kpi-meta">평균 정비 {formatDuration(atlas.avgHideoutSec)} · 목표 20% 이하</span>
            </div>
            <div className="metric-cell">
              <span className="kpi-label">현재 구역 · 체류 시간</span>
              <span className="kpi-value num">{formatDuration(store.zoneElapsedSec)}</span>
              <span className="kpi-meta">{store.currentZone}</span>
            </div>
          </section>

          <div className="equal-split">
            {/* Scaled SVG Stacked Bar Chart — Round 2:00 Y-ticks, warm stone+gold palette, uniform 1-line X labels */}
            <section className="panel stretch-panel">
              <div className="panel-header">
                <h2 className="panel-title">맵 사냥 + 은신처 총 사이클 시간</h2>
                <div style={{ display: 'flex', gap: 12, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 9, height: 9, borderRadius: 2, background: 'var(--steel-chart)' }} />
                    맵 사냥
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 9, height: 9, borderRadius: 2, background: 'var(--gold)' }} />
                    은신처
                  </span>
                </div>
              </div>

              <div className="atlas-chart-wrap panel-grow">
                <svg viewBox="0 0 560 328" width="100%" style={{ display: 'block', height: 320 }} role="img" aria-label="맵 사냥과 은신처 정비 시간 누적 막대 그래프">
                  {/* Horizontal Y-axis gridlines with round 2:00 intervals and 00:00 baseline */}
                  {yTicks.map((tickSec) => {
                    const y = Math.round(268 - (tickSec / yMaxSec) * 234);
                    return (
                      <g key={tickSec}>
                        <line
                          x1={48}
                          y1={y}
                          x2={550}
                          y2={y}
                          stroke={tickSec === 0 ? '#465269' : '#313b4f'}
                          strokeDasharray={tickSec === 0 ? undefined : '3 4'}
                          strokeWidth={1}
                        />
                        <text x={42} y={y + 4} textAnchor="end" fill="#cfd8ea" fontSize="11.5">
                          {formatDuration(tickSec)}
                        </text>
                      </g>
                    );
                  })}

                  {/* 8 Stacked Cycle Bars with FULL non-truncated Korean map names matching table */}
                  {chartRuns.map((run, idx) => {
                    const totalSec = run.durationSec + run.hideoutBeforeSec;
                    const colWidth = 62;
                    const cx = 56 + idx * colWidth + 24;
                    const barW = 34;
                    const mapH = Math.max(8, Math.round((run.durationSec / yMaxSec) * 234));
                    const hoH = Math.max(5, Math.round((run.hideoutBeforeSec / yMaxSec) * 234));
                    const mapY = 268 - mapH;
                    const hoY = mapY - hoH;
                    const fullZone = run.zone.split('(')[0].trim();
                    const words = fullZone.split(' ');

                    return (
                      <g key={run.id}>
                        <title>{`${run.zone} · 맵 ${formatDuration(run.durationSec)} + 은신처 ${formatDuration(run.hideoutBeforeSec)}`}</title>
                        <rect x={cx - barW / 2} y={mapY} width={barW} height={mapH} fill="#5b6577" rx={2} />
                        <rect x={cx - barW / 2} y={hoY} width={barW} height={hoH} fill="#d4a853" rx={2} />
                        <text x={cx} y={hoY - 7} textAnchor="middle" fill="#f5f2ec" fontSize="11.5" fontWeight="600">
                          {formatDuration(totalSec)}
                        </text>
                        {words.length > 1 ? (
                          <text x={cx} y={288} textAnchor="middle" fill="#dfe6f2" fontSize="11.5" fontWeight="500">
                            <tspan x={cx} dy="0">{words[0]}</tspan>
                            <tspan x={cx} dy="15">{words.slice(1).join(' ')}</tspan>
                          </text>
                        ) : (
                          <text x={cx} y={288} textAnchor="middle" fill="#dfe6f2" fontSize="11.5" fontWeight="500">
                            {fullZone}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>

              <div className="panel-footer">
                <span>최근 {atlas.totalMaps}회 누적 (상단 수치는 맵+은신처 합계)</span>
                <span className="num">총 활성 {formatDuration(atlas.totalActiveSec)}</span>
              </div>
            </section>

            {/* Right Table: ALL 8/8 Completed Maps */}
            <section className="panel stretch-panel">
              <div className="panel-header">
                <h2 className="panel-title">최근 아틀라스 기록</h2>
                <span className="panel-hint">최근 {store.mapRuns.slice(0, 8).length}회 전체</span>
              </div>
              <div className="panel-grow">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>지도</th>
                      <th className="right">맵 시간</th>
                      <th className="right">은신처</th>
                      <th className="right">사망</th>
                    </tr>
                  </thead>
                  <tbody>
                    {store.mapRuns.slice(0, 8).map((run) => (
                      <tr key={run.id}>
                        <td className="cell-strong nowrap">{run.zone}</td>
                        <td className="right num nowrap">{formatDuration(run.durationSec)}</td>
                        <td className="right num nowrap" style={{ color: '#e6dcc8', fontWeight: 600 }}>
                          {formatDuration(run.hideoutBeforeSec)}
                        </td>
                        <td className="right num nowrap" style={{ color: run.deaths > 0 ? '#f39595' : 'var(--text-muted)' }}>
                          {run.deaths}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="panel-footer">
                <span>Client.txt 구역 입장 로그 자동 집계</span>
                <span className="num">무사망 클리어 {store.mapRuns.filter((r) => r.deaths === 0).length}/{store.mapRuns.length}</span>
              </div>
            </section>
          </div>

          {/* Bottom 1.0 Atlas 70-node & Map Device Tablet Reference */}
          <section className="panel" aria-label="1.0 아틀라스 석판 단계별 가이드">
            <div className="panel-header">
              <h2 className="panel-title">1.0 아틀라스 · 지도 장치 석판 단계별 가이드</h2>
              <span className="panel-hint">탑 범위 석판 폐지 → 지도 장치에 바로 장착</span>
            </div>
            <div className="metric-strip" style={{ border: 'none', borderRadius: 0 }}>
              <div className="metric-cell">
                <span className="kpi-label">석판 1슬롯 (0~2모드 경로석)</span>
                <span className="kpi-value" style={{ fontSize: 16.5 }}>초반 T1–T10 고속 돌파</span>
                <span className="kpi-meta">경험치·경로석 드랍 확률 위주 1장 투입</span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">석판 2슬롯 (3~5모드 경로석)</span>
                <span className="kpi-value" style={{ fontSize: 16.5 }}>중반 T11–T14 정복자 파밍</span>
                <span className="kpi-meta">정복자 보급품 + 희귀 몬스터 증가 조합</span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">석판 3슬롯 (6모드 경로석)</span>
                <span className="kpi-value gold" style={{ fontSize: 16.5 }}>T15+ 풀주스 · 약병 파밍</span>
                <span className="kpi-meta">정규식 퀵슬롯으로 치명 모드 사전 필터링</span>
              </div>
            </div>
          </section>
        </>
      )}

      {/* Sub-tab 3: 1.0 Death Recap Companion & Vulnerability Analyzer */}
      {store.campaignSubTab === 'deaths' && (
        <div className="two-col-split">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Skull size={15} style={{ color: 'var(--crimson)' }} />
                사망 원인 1초 기록 (피해 속성별 취약점)
              </h2>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <input
                className="input"
                placeholder="사망 당시 맵 모드 · 보스 패턴 메모 (예: 불타는 지대 + 원소 관통)"
                value={deathModNote}
                onChange={(e) => setDeathModNote(e.target.value)}
              />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                {DAMAGE_TYPES.map((dmg) => (
                  <button
                    key={dmg}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      store.addDeathLog(dmg, deathModNote);
                      setDeathModNote('');
                    }}
                  >
                    + {dmg} 사망 기록
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 6 }}>
                {deathBreakdown.counts.map((item) => (
                  <div key={item.type} style={{ display: 'grid', gridTemplateColumns: '104px 1fr 42px', gap: 10, alignItems: 'center' }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>{item.type}</span>
                    <div className="progress-track">
                      <div
                        className={`progress-fill ${item.count === deathBreakdown.maxCount && item.count > 0 ? 'crimson' : ''}`}
                        style={{ width: `${Math.round((item.count / deathBreakdown.maxCount) * 100)}%` }}
                      />
                    </div>
                    <span className="num" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                      {item.count}회
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">최근 사망 누적 로그</h2>
              <span className="panel-hint">Client.txt 사망 자동 감지 연동</span>
            </div>
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>시각</th>
                  <th>구역</th>
                  <th>주 피해 속성</th>
                  <th>메모</th>
                </tr>
              </thead>
              <tbody>
                {store.deathLogs.slice(0, 8).map((d) => (
                  <tr key={d.id}>
                    <td className="mono nowrap">{d.timestamp}</td>
                    <td className="cell-strong nowrap">{d.zone}</td>
                    <td className="nowrap">
                      <span className="tag tag-crimson">{d.damageType}</span>
                    </td>
                    <td>{d.mapModNote}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}
