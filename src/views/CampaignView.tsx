import { useMemo, useState } from 'react';
import { Check, Download, MapPin, Pencil, Plus } from 'lucide-react';
import { computeCampaignSummary, computeMappingTelemetry, formatDuration } from '../engine/telemetryEngine';
import type { AppStore } from '../store/useAppStore';

interface CampaignViewProps {
  store: AppStore;
}

export function CampaignView({ store }: CampaignViewProps) {
  const [selectedAct, setSelectedAct] = useState<1 | 2 | 3 | 4 | 5 | 6>(5);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<string>('');
  const [newPoiZone, setNewPoiZone] = useState<string>('');
  const [newPoiTitle, setNewPoiTitle] = useState<string>('');
  const [newPoiNote, setNewPoiNote] = useState<string>('');
  const [newPoiOpen, setNewPoiOpen] = useState<boolean>(false);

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

  const exportActiveData = () => {
    const isAtlas = store.campaignSubTab === 'atlas';
    const data = isAtlas ? store.mapRuns : store.campaignSteps;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isAtlas ? 'poe2-atlas-session.json' : 'poe2-campaign-1.0-notes.json';
    a.click();
    URL.revokeObjectURL(url);
    store.pushToast(
      'jade',
      isAtlas ? '맵핑 기록 내보내기 완료' : '공략 메모 백업 완료',
      isAtlas ? '현재 아틀라스 런 통계를 파일로 저장했습니다.' : '2회차 캐릭터 육성용 파일로 저장했습니다.',
    );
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

  const maxRunTotalSec = Math.max(
    1,
    ...store.mapRuns.slice(0, 8).map((r) => r.durationSec + r.hideoutBeforeSec),
  );

  return (
    <div className="view-container">
      {/* Focused Header */}
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {store.campaignSubTab === 'campaign' ? '6막 캠페인 네비게이터' : '아틀라스 맵핑 효율'}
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
            ) : (
              <>
                <span>
                  최근 완주 <strong className="mono">{atlas.totalMaps}맵</strong>
                </span>
                <span className="inline-dot" />
                <span>
                  세션 사망 <strong className="mono crimson">{atlas.totalDeaths + store.sessionDeaths - 1}회</strong>
                </span>
              </>
            )}
          </div>
        </div>

        <div className="page-actions">
          <div className="segmented" role="tablist" aria-label="캠페인 및 맵핑 모드 전환">
            <button
              type="button"
              role="tab"
              aria-selected={store.campaignSubTab === 'campaign'}
              className={`segmented-btn ${store.campaignSubTab === 'campaign' ? 'active' : ''}`}
              onClick={() => store.setCampaignSubTab('campaign')}
            >
              캠페인 1~6막
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={store.campaignSubTab === 'atlas'}
              className={`segmented-btn ${store.campaignSubTab === 'atlas' ? 'active' : ''}`}
              onClick={() => store.setCampaignSubTab('atlas')}
            >
              맵핑 효율
            </button>
          </div>

          <button type="button" className="btn" onClick={exportActiveData}>
            <Download size={14} />
            {store.campaignSubTab === 'atlas' ? '기록 내보내기' : '메모 백업'}
          </button>
        </div>
      </div>

      {store.campaignSubTab === 'campaign' ? (
        <>
          {/* Current Zone Spotlight */}
          <section className="zone-spotlight" aria-label="현재 구역 자동 안내">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <MapPin size={18} style={{ color: 'var(--gold)', flexShrink: 0 }} />
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 15 }}>{store.currentZone}</strong>
                  {currentZoneMatch && <span className="tag tag-gold">{currentZoneMatch.rewardBadge}</span>}
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 3 }}>
                  {currentZoneMatch
                    ? `${currentZoneMatch.titleKo} — ${currentZoneMatch.detailKo}`
                    : '구역 이동 로그에 맞춰 현재 구역의 필수 보상을 자동으로 표시합니다.'}
                </div>
              </div>
            </div>
            <span className="mono" style={{ fontSize: 16, fontWeight: 600, flexShrink: 0 }}>
              {formatDuration(store.zoneElapsedSec)}
            </span>
          </section>

          {/* Act Selector Pills */}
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
                  <span
                    className="mono"
                    style={{
                      fontSize: 12,
                      color: item.done === item.total ? 'var(--jade)' : 'var(--text-muted)',
                    }}
                  >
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

          {/* Clean Spacious Checklist */}
          <section className="panel panel-flex" style={{ flex: 1 }}>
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

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    className={`tag ${
                      step.rewardType === 'spirit' || step.rewardType === 'conquest'
                        ? 'tag-gold'
                        : step.rewardType === 'passive'
                          ? 'tag-jade'
                          : 'tag-quiet'
                    }`}
                  >
                    {step.rewardBadge}
                  </span>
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
                </div>
              </div>
            ))}
          </section>
        </>
      ) : (
        /* Focused Atlas Mapping Telemetry */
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
              <span className="kpi-value mono">{formatDuration(store.zoneElapsedSec)}</span>
              <span className="kpi-meta">{store.currentZone}</span>
            </div>
          </section>

          <div className="two-col-split" style={{ flex: 1 }}>
            <section className="panel panel-flex">
              <div className="panel-header">
                <h2 className="panel-title">맵 사냥 vs 은신처 정비 시간</h2>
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
              <div className="bar-chart">
                {store.mapRuns
                  .slice(0, 8)
                  .reverse()
                  .map((run) => {
                    const mapH = Math.max(22, Math.round((run.durationSec / maxRunTotalSec) * 184));
                    const hoH = Math.max(8, Math.round((run.hideoutBeforeSec / maxRunTotalSec) * 184));
                    return (
                      <div key={run.id} className="bar-col">
                        <div className="bar-plot">
                          <span className="num" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                            {formatDuration(run.durationSec)}
                          </span>
                          <div className="bar-stack">
                            <div className="bar-map" style={{ height: mapH }} />
                            <div className="bar-hideout" style={{ height: hoH }} />
                          </div>
                        </div>
                        <span className="bar-label">{run.zone.split('(')[0].trim()}</span>
                      </div>
                    );
                  })}
              </div>
              <div className="panel-footer">
                <span>최근 {atlas.totalMaps}회 누적</span>
                <span className="num">
                  총 활성 시간 {formatDuration(atlas.totalActiveSec)} · 평균 맵 {formatDuration(atlas.avgMapSec)}
                </span>
              </div>
            </section>

            <section className="panel panel-flex">
              <div className="panel-header">
                <h2 className="panel-title">최근 아틀라스 기록</h2>
                <span className="panel-hint">최근 {store.mapRuns.slice(0, 8).length}회 전체</span>
              </div>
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
                      <td className="right num nowrap" style={{ color: 'var(--gold-bright)' }}>
                        {formatDuration(run.hideoutBeforeSec)}
                      </td>
                      <td className="right num nowrap" style={{ color: run.deaths > 0 ? '#eb7a7a' : 'var(--text-muted)' }}>
                        {run.deaths}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
