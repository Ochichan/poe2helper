import { useMemo, useState } from 'react';
import { Activity, Check, Compass, Download, MapPin, Plus } from 'lucide-react';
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

  const exportCampaignDb = () => {
    const blob = new Blob([JSON.stringify(store.campaignSteps, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'poe2-campaign-1.0-notes.json';
    a.click();
    URL.revokeObjectURL(url);
    store.pushToast('jade', '공략 메모 내보내기 완료', '2회차 캐릭터 육성용 JSON 파일을 저장했습니다.');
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
      <div className="page-header">
        <div>
          <h1 className="page-title">6막 캠페인 네비게이터 및 맵핑 효율</h1>
          <p className="page-subtitle">
            Client.txt 구역 이동 로그를 감지해 현재 구역 필수 보상을 자동 안내하고, 아틀라스 진입 시 시간당 맵핑 효율로 전환합니다.
          </p>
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
              아틀라스 맵핑 효율
            </button>
          </div>

          <button type="button" className="btn" onClick={exportCampaignDb}>
            <Download size={14} />
            공략 DB 백업
          </button>
        </div>
      </div>

      {/* Live Zone Spotlight */}
      <section className="zone-spotlight" aria-label="현재 구역 자동 안내">
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <MapPin size={18} style={{ color: 'var(--gold)', marginTop: 2, flexShrink: 0 }} />
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>현재 위치 자동 감지</span>
              <strong style={{ fontSize: 15 }}>{store.currentZone}</strong>
              {currentZoneMatch && <span className="tag tag-gold">{currentZoneMatch.rewardBadge}</span>}
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 4 }}>
              {currentZoneMatch
                ? `${currentZoneMatch.titleKo} — ${currentZoneMatch.detailKo}`
                : store.isInHideout
                  ? '은신처 체류 중입니다. 정비를 마치고 바로 다음 경로석에 진입하세요.'
                  : '아틀라스 맵 또는 일반 구역 탐험 중입니다. 구역 이동 로그를 실시간 기록하고 있습니다.'}
            </div>
          </div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div className="mono" style={{ fontSize: 18, fontWeight: 600 }}>
            {formatDuration(store.zoneElapsedSec)}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>현재 구역 체류</div>
        </div>
      </section>

      {store.campaignSubTab === 'campaign' ? (
        <>
          <section className="kpi-strip" aria-label="캠페인 영구 보상 요약">
            <div className="kpi-cell">
              <span className="kpi-label">전체 핵심 목표</span>
              <span className="kpi-value gold">
                {summary.completed} / {summary.total}
              </span>
              <span className="kpi-meta">진행률 {summary.percent}%</span>
            </div>
            <div className="kpi-cell">
              <span className="kpi-label">확보한 무기 세트 패시브</span>
              <span className="kpi-value jade">+{summary.passivesEarned} pt</span>
              <span className="kpi-meta">캠페인 영구 패시브 보스 기준</span>
            </div>
            <div className="kpi-cell">
              <span className="kpi-label">확보한 영구 정신력</span>
              <span className="kpi-value">+{summary.spiritEarned}</span>
              <span className="kpi-meta">1막 · 3막 · 5막 오리아스 합산</span>
            </div>
            <div className="kpi-cell">
              <span className="kpi-label">5~6막 오리아스 기록</span>
              <span className="kpi-value">
                {store.campaignSteps.filter((s) => s.act >= 5 && s.userNote).length}건
              </span>
              <span className="kpi-meta">2회차 캐릭터용 개인 공략 메모</span>
            </div>
          </section>

          {/* Act Selector Pills + Add POI Button */}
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
                  <span>
                    {item.act}막{item.act >= 5 ? ' 오리아스' : ''}
                  </span>
                  <span className="mono" style={{ fontSize: 11.5, color: item.done === item.total ? 'var(--jade)' : 'var(--text-muted)' }}>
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
              오리아스 신규 거점 메모 추가
            </button>
          </div>

          {newPoiOpen && (
            <div className="panel panel-body" style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr 1.5fr auto', gap: 8 }}>
              <input
                className="input"
                placeholder="구역명 (예: 오리아스 광장)"
                value={newPoiZone}
                onChange={(e) => setNewPoiZone(e.target.value)}
              />
              <input
                className="input"
                placeholder="핵심 보상 또는 보스명"
                value={newPoiTitle}
                onChange={(e) => setNewPoiTitle(e.target.value)}
              />
              <input
                className="input"
                placeholder="2회차용 동선/공략 팁 메모"
                value={newPoiNote}
                onChange={(e) => setNewPoiNote(e.target.value)}
              />
              <button type="button" className="btn btn-primary" onClick={handleAddPoi}>
                저장
              </button>
            </div>
          )}

          {/* Checklist Panel */}
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Compass size={15} style={{ color: 'var(--gold)' }} />
                {selectedAct}막 필수 퀘스트 · 영구 보상 체크리스트
              </h2>
              <span className="tag">
                {selectedAct >= 5 ? '1.0 신규 오리아스 구역 · 직접 메모 축적 가능' : '영구 패시브 · 저항 · 작업대'}
              </span>
            </div>

            <div>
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
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="step-title">{step.titleKo}</span>
                      <span className="tag">{step.zoneKo}</span>
                    </div>
                    <div className="step-detail">{step.detailKo}</div>
                    {step.userNote && editingNoteId !== step.id && (
                      <div className="step-note">개인 메모: {step.userNote}</div>
                    )}
                    {editingNoteId === step.id && (
                      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                        <input
                          className="input"
                          style={{ flex: 1 }}
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          placeholder="동선·보스 위치·정복자 병력 해금 메모 입력"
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
                            ? 'tag-steel'
                            : 'tag-jade'
                      }`}
                    >
                      {step.rewardBadge}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        setEditingNoteId(editingNoteId === step.id ? null : step.id);
                        setNoteDraft(step.userNote ?? '');
                      }}
                    >
                      메모
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : (
        /* Atlas Mapping Efficiency Telemetry Mode */
        <>
          <section className="kpi-strip" aria-label="아틀라스 맵핑 효율 지표">
            <div className="kpi-cell">
              <span className="kpi-label">시간당 맵 클리어</span>
              <span className="kpi-value jade">{atlas.mapsPerHour} 맵/시간</span>
              <span className="kpi-meta">최근 {atlas.totalMaps}회 완주 기준</span>
            </div>
            <div className="kpi-cell">
              <span className="kpi-label">평균 맵 소요 시간</span>
              <span className="kpi-value mono">{formatDuration(atlas.avgMapSec)}</span>
              <span className="kpi-meta">평균 정비 시간 {formatDuration(atlas.avgHideoutSec)}</span>
            </div>
            <div className="kpi-cell">
              <span className="kpi-label">은신처 체류 비율 (용암 지표)</span>
              <span className={`kpi-value ${atlas.hideoutLavaPct <= 18 ? 'jade' : 'gold'}`}>
                {atlas.hideoutLavaPct}%
              </span>
              <span className="kpi-meta">권장 목표 20% 이하 유지</span>
            </div>
            <div className="kpi-cell">
              <span className="kpi-label">세션 사망 횟수</span>
              <span className={`kpi-value ${atlas.totalDeaths > 0 ? 'crimson' : 'jade'}`}>
                {atlas.totalDeaths + store.sessionDeaths - 1}회
              </span>
              <span className="kpi-meta">경험치 손실 방지 추적</span>
            </div>
          </section>

          <div className="two-col-split">
            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">
                  <Activity size={15} style={{ color: 'var(--steel)' }} />
                  최근 맵 클리어 vs 은신처 정비 시간
                </h2>
                <div style={{ display: 'flex', gap: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 9, height: 9, borderRadius: 2, background: 'var(--steel)' }} />
                    맵 사냥
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 9, height: 9, borderRadius: 2, background: 'var(--gold)' }} />
                    은신처 체류
                  </span>
                </div>
              </div>
              <div className="chart-panel">
                <div className="bar-chart">
                  {store.mapRuns
                    .slice(0, 8)
                    .reverse()
                    .map((run) => {
                      const mapH = Math.max(12, Math.round((run.durationSec / maxRunTotalSec) * 126));
                      const hoH = Math.max(6, Math.round((run.hideoutBeforeSec / maxRunTotalSec) * 126));
                      return (
                        <div key={run.id} className="bar-col">
                          <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                            {formatDuration(run.durationSec)}
                          </span>
                          <div className="bar-stack">
                            <div className="bar-map" style={{ height: mapH }} />
                            <div className="bar-hideout" style={{ height: hoH }} />
                          </div>
                          <span className="bar-label">{run.zone.split('(')[0].trim()}</span>
                        </div>
                      );
                    })}
                </div>
              </div>
            </section>

            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">최근 아틀라스 런 기록</h2>
                <span className="tag tag-steel">자동 로그 집계</span>
              </div>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>시각</th>
                    <th>지도 구역</th>
                    <th className="right">맵 시간</th>
                    <th className="right">은신처</th>
                    <th className="right">사망</th>
                  </tr>
                </thead>
                <tbody>
                  {store.mapRuns.slice(0, 6).map((run) => (
                    <tr key={run.id}>
                      <td className="mono">{run.startedAt}</td>
                      <td className="cell-strong">{run.zone}</td>
                      <td className="right mono">{formatDuration(run.durationSec)}</td>
                      <td className="right mono" style={{ color: 'var(--gold-bright)' }}>
                        {formatDuration(run.hideoutBeforeSec)}
                      </td>
                      <td className="right mono" style={{ color: run.deaths > 0 ? '#eb7a7a' : 'var(--text-muted)' }}>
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
