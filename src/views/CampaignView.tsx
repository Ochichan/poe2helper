import { campaignFactsForZone, localizedExit } from '../data/campaignFacts';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { useEffect, useMemo, useState } from 'react';
import { Check, Download, MapPin, Pencil, Plus, Share2, Sparkles } from 'lucide-react';
import { ZoneElapsed } from '../components/LiveClock';
import { computeCampaignSummary, computeMappingTelemetry, formatDuration } from '../engine/telemetryEngine';
import type { AppStore } from '../store/useAppStore';
import {
  CAMPAIGN_PREVIEW_NOTES, CAMPAIGN_ZONE_GUIDES, campaignZonesForAct, findCampaignZone, type CampaignZoneGuide,
} from '../data/campaignZoneGuide';
import type { CampaignRewardStep } from '../types/poe2';
import './campaignGuide.css';
import { DeathAnalysisPanel } from './DeathAnalysisPanel';
import { CampaignSessionPanel } from '../components/CampaignSessionPanel';
import { MapRunLedgerPanel } from '../components/MapRunLedgerPanel';
import { MapProfitDashboard } from './MapProfitDashboard';
import { CampaignPaceAndLayoutPanel } from '../components/CampaignPaceAndLayoutPanel';
import { isImeComposing } from '../utils/ime';

interface CampaignViewProps {
  store: AppStore;
}

function rewardTagClass(type: string) {
  if (type === 'passive') return 'tag-jade';
  if (type === 'spirit' || type === 'conquest') return 'tag-gold';
  if (type === 'choice') return 'tag-crimson';
  return 'tag-quiet';
}

const rewardZones = new Map(CAMPAIGN_ZONE_GUIDES.flatMap((zone) => zone.rewardIds.map((id) => [id, zone] as const)));

const FOLLOW_KEY = 'wraeclast.campaign.autoFollow';

function initialFollowPreference() {
  try {
    return localStorage.getItem(FOLLOW_KEY) !== 'false';
  } catch {
    return true;
  }
}

function ZoneGuideDetails({ guide, store }: { guide: CampaignZoneGuide; store: AppStore }) {
  const rewards = store.campaignSteps.filter((step) => guide.rewardIds.includes(step.id));
  const facts = campaignFactsForZone(guide);
  const fields = [
    ['퀘스트', guide.quest], ['거점', guide.waypoint], ['보스', guide.boss], ['권장 저항', guide.resistance],
  ].filter(([, value]) => value);
  return (
    <div className="campaign-guide-details">
      {guide.kind === 'custom' && <span className="panel-hint">내 메모</span>}
      <p className="campaign-guide-route">{guide.route}</p>
      {fields.length > 0 && <dl>{fields.map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>,
      )}</dl>}
      {facts && (() => {
        const cleanExits = facts.exits.filter((name) => !/\[DNT-UNUSED\]/i.test(name));
        const uniqueBosses = [...new Set(facts.bosses)];
        const isExpert = store.displayPrefs?.uiMode === 'expert';
        return (
          <details className="campaign-area-facts">
            <summary>구역 데이터 · 레벨 {facts.level} · {facts.waypoint ? '거점 있음' : '거점 없음'}</summary>
            {cleanExits.length > 0 && <p>연결 구역 · {cleanExits.map(name => localizedExit(name, facts.act)).join(' · ')}</p>}
            {facts.rewards.map(reward => <p key={reward.name}>{reward.name} · {reward.choices.join(' 또는 ')}</p>)}
            {isExpert && uniqueBosses.length > 0 && <details><summary>보스 데이터 ID ({uniqueBosses.length})</summary>
              <ul>{uniqueBosses.map(id => <li key={id}>{id}</li>)}</ul>
            </details>}
            <small>{facts.act >= 5 ? 'ExileData 1.0.0.1 · GGG 클라이언트 구역 자료' : 'RePoE 0.5.5.10 · PoB2 보상 자료'}</small>
          </details>
        );
      })()}
      {guide.skippable !== null && <span className="panel-hint">{guide.skippable ? '선택 동선' : '캠페인 진행 동선'}</span>}
      {rewards.length > 0 && <div className="campaign-zone-rewards">{rewards.map((step) =>
        <button key={step.id} type="button" className="btn btn-sm"
          aria-label={`${step.titleKo} 보상 체크`} aria-pressed={step.completed}
          onClick={() => store.toggleCampaignStep(step.id)}>
          {step.completed && <Check size={13} />} {step.rewardBadge} · {step.titleKo}
        </button>,
      )}</div>}
      {guide.sourceUrl && (
        <button
          type="button"
          className="link-btn campaign-guide-source"
          onClick={() => void openAllowedExternalUrl(guide.sourceUrl!)}
        >
          구역 자료 ↗
        </button>
      )}
    </div>
  );
}

export function CampaignView({ store }: CampaignViewProps) {
  const [manualAct, setManualAct] = useState<CampaignRewardStep['act']>(1);
  const [manualId, setManualId] = useState('');
  const [autoFollow, setAutoFollow] = useState(initialFollowPreference);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<string>('');
  const [newPoiZone, setNewPoiZone] = useState<string>('');
  const [newPoiTitle, setNewPoiTitle] = useState<string>('');
  const [newPoiNote, setNewPoiNote] = useState<string>('');
  const [draftAct, setDraftAct] = useState<5 | 6 | null>(null);

  // Older saves keep three Act 3 rewards under Act 4. Resolve their display act
  // by stable reward ID while leaving notes, completion and saved data intact.
  const checklist = useMemo(() => store.campaignSteps.map((step) => {
    const zone = rewardZones.get(step.id);
    return zone && zone.act !== step.act ? { ...step, act: zone.act } : step;
  }), [store.campaignSteps]);
  const summary = useMemo(() => computeCampaignSummary(checklist), [checklist]);
  const recentRuns = useMemo(() => store.mapRuns.slice(0, 30), [store.mapRuns]);
  const atlas = useMemo(() => computeMappingTelemetry(recentRuns), [recentRuns]);
  const allRunsDeaths = useMemo(
    () => store.mapRuns.reduce((sum, run) => sum + Math.max(0, run.deaths ?? 0), 0),
    [store.mapRuns],
  );

  const currentGuide = useMemo(() => findCampaignZone(store.currentZone, store.campaignSteps),
    [store.campaignSteps, store.currentZone]);
  // Keep the last matched act selected while crossing an unlisted zone.
  useEffect(() => {
    if (!autoFollow || !currentGuide) return;
    setManualAct(currentGuide.act);
    setManualId(currentGuide.id);
  }, [autoFollow, currentGuide]);
  const selectedAct = manualId || (currentGuide && manualAct !== currentGuide.act) ? manualAct : autoFollow && currentGuide ? currentGuide.act : manualAct;
  const isPreviewingOtherAct = Boolean(autoFollow && currentGuide && (selectedAct !== currentGuide.act || (manualId && manualId !== currentGuide.id)));
  const zones = useMemo(() => campaignZonesForAct(selectedAct, store.campaignSteps), [selectedAct, store.campaignSteps]);
  const browseGuide =
    zones.find((zone) => zone.id === manualId) ??
    (autoFollow && currentGuide && currentGuide.act === selectedAct ? currentGuide : zones[0]);
  const isSameAsCurrentZone = Boolean(browseGuide && currentGuide && browseGuide.id === currentGuide.id);
  const showZoneTimer = store.currentZone !== '로그 감시 대기 중';
  const preview = selectedAct === 5 || selectedAct === 6 ? CAMPAIGN_PREVIEW_NOTES[selectedAct] : null;

  function setFollow(next: boolean) {
    setAutoFollow(next);
    try {
      localStorage.setItem(FOLLOW_KEY, String(next));
    } catch {
      store.pushToast('gold', '자동 따라가기 설정', '현재 창에만 적용했습니다. 기기 저장 공간을 확인하세요.');
    }
  }

  function browseAct(act: CampaignRewardStep['act']) {
    setManualAct(act);
    setManualId('');
    setDraftAct(null);
  }

  const visibleSteps = useMemo(
    () => checklist.filter((s) => s.act === selectedAct),
    [checklist, selectedAct],
  );

  const activeExportCount =
    store.campaignSubTab === 'deaths'
      ? store.deathLogs.length
      : store.campaignSubTab === 'atlas'
        ? store.mapRuns.length
        : store.campaignSteps.length;

  const exportActiveData = () => {
    const isAtlas = store.campaignSubTab === 'atlas';
    const isDeaths = store.campaignSubTab === 'deaths';
    const data = isDeaths ? store.deathLogs : isAtlas ? store.mapRuns : store.campaignSteps;
    if (data.length === 0) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isDeaths ? 'poe2-death-recap.json' : isAtlas ? 'poe2-atlas-session.json' : 'poe2-campaign-notes.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    store.pushToast('jade', '기록 내보내기 완료', '현재 탭 데이터를 JSON 파일로 저장했습니다.');
  };

  const handleAddPoi = () => {
    if (!draftAct || !newPoiZone.trim() || !newPoiTitle.trim()) return;
    store.addCustomPoiStep(draftAct, newPoiZone.trim(), newPoiTitle.trim(), newPoiNote.trim());
    setNewPoiZone('');
    setNewPoiTitle('');
    setNewPoiNote('');
    setDraftAct(null);
  };

  const chartRuns = useMemo(() => store.mapRuns.slice(0, 8).reverse(), [store.mapRuns]);
  const maxCycleSec = Math.max(240, ...chartRuns.map((r) => r.durationSec + r.hideoutBeforeSec));
  const yStep = maxCycleSec > 2400 ? 600 : maxCycleSec > 1080 ? 300 : maxCycleSec > 540 ? 180 : 120;
  const yMaxSec = Math.max(yStep * 3, Math.ceil(maxCycleSec / yStep) * yStep);
  const yTicks = Array.from({ length: Math.floor(yMaxSec / yStep) + 1 }, (_, i) => i * yStep);

  return (
    <div className="view-container">
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {store.campaignSubTab === 'campaign'
              ? '6막 캠페인 네비게이터'
              : store.campaignSubTab === 'atlas'
                ? '아틀라스 맵핑 효율'
                : '사망 분석 · 취약점 진단'}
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
                  세션 사망{' '}
                  <strong className="num crimson">
                    {Math.max(0, allRunsDeaths + store.sessionDeaths - store.sessionDeathsOnRuns)}회
                  </strong>
                </span>
              </>
            ) : (
              <>
                <span>
                  누적 기록 <strong className="num crimson">{store.deathAnalysis.total}회</strong>
                </span>
                <span className="inline-dot" />
                <span>
                  미분류 <strong className="num gold">{store.deathAnalysis.unclassified}회</strong>
                </span>
                <span className="inline-dot" />
                <span>
                  지도 시간당 사망{' '}
                  <strong className="num">
                    {store.deathAnalysis.deathsPerHour === null ? '집계 전' : `${store.deathAnalysis.deathsPerHour}회`}
                  </strong>
                </span>
              </>
            )}
          </div>
        </div>

        <div className="page-actions">
          {store.campaignSubTab === 'deaths' && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                void store.sendAiMessage(
                  '최근 사망 로그를 분석해서 가장 치명적인 취약점과 보강 정규식을 만들어 줘.',
                  { openDrawer: true },
                )
              }
            >
              <Sparkles size={13} style={{ color: 'var(--gold)' }} />
              AI 사망 원인 분석
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={activeExportCount === 0}
            title={activeExportCount === 0 ? '내보낼 기록이 아직 없습니다.' : undefined}
            onClick={exportActiveData}
          >
            <Download size={14} />
            {store.campaignSubTab === 'campaign' ? '메모 백업' : '기록 내보내기'}
          </button>
        </div>
      </div>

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

      {store.campaignSubTab === 'campaign' && (
        <>
          <section className="panel campaign-now" aria-label="현재 구역 자동 안내">
            <header className="panel-header">
              <div className="campaign-guide-location">
                <MapPin size={17} aria-hidden="true" />
                <div><span className="panel-hint">현재 구역</span>
                  <h2 className="panel-title">
                    {currentGuide?.zoneKo ?? (store.currentZone === '로그 감시 대기 중' ? '게임 미연동' : store.currentZone)}
                  </h2>
                  {currentGuide && currentGuide.zoneEn !== currentGuide.zoneKo && <small lang="en">{currentGuide.zoneEn}</small>}
                </div>
              </div>
              <div className="campaign-guide-controls">
                {showZoneTimer ? (
                  <span className="num"><ZoneElapsed enteredAt={store.zoneEnteredAt} /></span>
                ) : (
                  <span className="panel-hint">{store.isDesktop ? '대기 중' : '웹 모드'}</span>
                )}
                {store.isDesktop && (
                  <button type="button" className="btn btn-sm" aria-label="현재 구역 자동 따라가기" aria-pressed={autoFollow}
                    onClick={() => {
                      setManualAct(selectedAct);
                      setManualId(browseGuide?.id ?? '');
                      setFollow(!autoFollow);
                    }}>자동 따라가기 {autoFollow ? '켜짐' : '꺼짐'}</button>
                )}
              </div>
            </header>
            <div className="panel-body">
              {currentGuide ? <ZoneGuideDetails guide={currentGuide} store={store} /> : (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <span className="panel-hint">
                    {!store.logWatchActive
                      ? store.isDesktop
                        ? '게임 자동 연동이 꺼져 있습니다. 아래에서 막과 구역을 직접 골라 보거나 연동을 켜면 현재 구역이 자동 표시됩니다.'
                        : '웹 모드에서는 아래에서 1~6막과 구역을 직접 골라 동선을 확인할 수 있습니다. 데스크톱 앱에서는 게임 구역이 자동 연동됩니다.'
                      : store.currentZone === '로그 감시 대기 중'
                        ? 'PoE 2에서 구역을 이동하면 이곳에 자동으로 동선과 보상이 표시됩니다.'
                        : '이 구역에 등록된 별도 동선 가이드가 없습니다.'}
                  </span>
                  {store.isDesktop && !store.logWatchActive && (
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => void store.toggleLogWatcher()}>
                      게임 자동 연동 켜기
                    </button>
                  )}
                </div>
              )}
            </div>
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
                  onClick={() => browseAct(item.act)}
                >
                  <span>{item.act}막</span>
                  <span className="num" style={{ fontSize: 12, color: item.done === item.total ? 'var(--jade)' : undefined }}>
                    {item.done}/{item.total}
                  </span>
                </button>
              ))}
            </div>

            {(selectedAct === 5 || selectedAct === 6) && !draftAct && <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setDraftAct(selectedAct)}
            >
              <Plus size={14} />
              오리아스 메모 추가
            </button>}
          </div>

          {preview && <aside className="panel panel-body campaign-preview" aria-label={`${selectedAct}막 미리보기`}>
            <h2 className="panel-title">{selectedAct}막 동선 공개 현황</h2>
            <p>{preview.text}</p>
            <button
              type="button"
              className="link-btn campaign-guide-source"
              onClick={() => void openAllowedExternalUrl(preview.sourceUrl)}
            >
              발표 자료 ↗
            </button>
          </aside>}
          {zones.length > 0 && <section className="panel panel-body campaign-browser" aria-label="선택한 구역 안내">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <label>{selectedAct}막 구역
                <select className="select" aria-label="살펴볼 구역" value={browseGuide?.id ?? ''}
                  onChange={(e) => {
                    setManualAct(selectedAct);
                    setManualId(e.target.value);
                  }}>
                  {zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.zoneKo}{zone.kind === 'custom' ? ' · 내 메모' : ''}</option>)}
                </select>
              </label>
              {isPreviewingOtherAct && currentGuide && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setManualAct(currentGuide.act);
                    setManualId('');
                  }}
                >
                  내 현재 구역({currentGuide.zoneKo})으로 돌아가기
                </button>
              )}
            </div>
            {browseGuide && (isSameAsCurrentZone ? (
              <p className="panel-hint" style={{ margin: '8px 0 0' }}>
                위 <strong>현재 구역 자동 안내</strong>에 표시 중인 구역입니다. 다른 막이나 구역을 선택하면 여기서 바로 미리 볼 수 있습니다.
              </p>
            ) : (
              <ZoneGuideDetails guide={browseGuide} store={store} />
            ))}
          </section>}

          {draftAct && (
            <div className="panel panel-body campaign-draft">
              <div className="campaign-draft-heading">
                <strong>{draftAct}막 메모</strong>
                <button type="button" className="btn btn-sm" onClick={() => setDraftAct(null)}>닫기</button>
              </div>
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
              <button
                type="button"
                className="btn btn-primary"
                disabled={!newPoiZone.trim() || !newPoiTitle.trim()}
                title={!newPoiZone.trim() || !newPoiTitle.trim() ? '구역명과 보상/보스명을 모두 입력해 주세요.' : undefined}
                onClick={handleAddPoi}
              >
                저장
              </button>
            </div>
          )}

          <CampaignSessionPanel store={store} />

          <section className="panel" aria-label="막별 보상 체크리스트">
            <div className="panel-header"><h2 className="panel-title">
              {selectedAct}막 {preview ? '미리보기 체크리스트 · 개인 메모' : '보상 체크리스트'}
            </h2></div>
            {visibleSteps.map((step) => (
              <div key={step.id} className={`step-row ${step.completed ? 'done' : ''}`}>
                <button
                  type="button"
                  className={`step-checkbox ${step.completed ? 'checked' : ''}`}
                  aria-label={`${step.titleKo} 완료 토글`}
                  aria-pressed={step.completed}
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
                    <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                      <input
                        className="input"
                        style={{ flex: '1 1 180px', minWidth: 0 }}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (isImeComposing(e)) return;
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            store.updateCampaignNote(step.id, noteDraft);
                            setEditingNoteId(null);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setEditingNoteId(null);
                          }
                        }}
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
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setEditingNoteId(null)}
                      >
                        취소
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

          <CampaignPaceAndLayoutPanel store={store} act={selectedAct} />
        </>
      )}

      {store.campaignSubTab === 'atlas' && (
        <>
          <section className="metric-strip" aria-label="아틀라스 핵심 지표">
            <div className="metric-cell">
              <span className="kpi-label">시간당 맵 클리어</span>
              <span className="kpi-value jade">{atlas.mapsPerHour} 맵/시간</span>
              <span className="kpi-meta">평균 맵 소요 {formatDuration(atlas.avgMapSec)}</span>
            </div>
            <div className="metric-cell">
              <span className="kpi-label">마을 대기 비율</span>
              <span className={`kpi-value ${atlas.hideoutLavaPct <= 20 ? 'jade' : 'gold'}`}>
                {atlas.hideoutLavaPct}%
              </span>
              <span className="kpi-meta">평균 정비 {formatDuration(atlas.avgHideoutSec)} · 권장 20% 이하</span>
            </div>
            <div className="metric-cell">
              <span className="kpi-label">현재 구역 · 체류 시간</span>
              <span className="kpi-value num">
                {showZoneTimer ? <ZoneElapsed enteredAt={store.zoneEnteredAt} /> : '—'}
              </span>
              <span className="kpi-meta">
                {store.currentZone === '로그 감시 대기 중' ? '게임 미연동' : store.currentZone}
              </span>
            </div>
          </section>

          <details className="sub-card" open={store.displayPrefs?.uiMode === 'expert'}>
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
              맵 회차 비용 · 덤프 수익 입력 장부 (선택)
            </summary>
            <div style={{ marginTop: 12 }}>
              <MapRunLedgerPanel store={store} />
            </div>
          </details>

          <div className="equal-split">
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

              <div className="atlas-chart-wrap panel-grow" style={{ padding: '10px 16px 8px' }}>
                {chartRuns.length === 0 ? (
                  <div className="empty-state-box" style={{ minHeight: 240 }}>
                    <strong>아직 표시할 맵 사이클 기록이 없습니다.</strong>
                    <span>
                      {store.isDesktop
                        ? '게임 자동 연동을 켜고 맵을 돌거나 위 장부에 회차를 추가하면 맵 사냥·은신처 막대 그래프가 자동으로 그려집니다.'
                        : '위 [맵 회차 비용 · 덤프 수익 입력 장부]에 회차를 추가하거나 설정에서 체험 데이터를 켜면 그래프를 바로 확인할 수 있습니다.'}
                    </span>
                  </div>
                ) : (
                <svg viewBox="0 0 560 312" width="100%" style={{ display: 'block', height: 288 }} role="img" aria-label="맵 사냥과 은신처 정비 시간 누적 막대 그래프">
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

                  {chartRuns.map((run, idx) => {
                    const totalSec = run.durationSec + run.hideoutBeforeSec;
                    const colWidth = 62;
                    const cx = 56 + idx * colWidth + 24;
                    const barW = 34;
                    const mapH = run.durationSec > 0 ? Math.max(4, Math.round((run.durationSec / yMaxSec) * 234)) : 0;
                    const hoH = run.hideoutBeforeSec > 0 ? Math.max(4, Math.round((run.hideoutBeforeSec / yMaxSec) * 234)) : 0;
                    const mapY = 268 - mapH;
                    const hoY = mapY - hoH;
                    const fullZone = run.zone.split('(')[0].trim();
                    const isAscii = /^[\x20-\x7e]+$/.test(fullZone);
                    const maxLabelLen = isAscii ? 9 : 6;
                    const shortLabel =
                      fullZone.length > maxLabelLen ? `${fullZone.slice(0, maxLabelLen - 1)}…` : fullZone;

                    return (
                      <g key={run.id}>
                        <title>{`${run.zone} · 맵 ${formatDuration(run.durationSec)} + 은신처 ${formatDuration(run.hideoutBeforeSec)}`}</title>
                        {mapH > 0 && <rect x={cx - barW / 2} y={mapY} width={barW} height={mapH} fill="#57524a" rx={2} />}
                        {hoH > 0 && <rect x={cx - barW / 2} y={hoY} width={barW} height={hoH} fill="#d4a853" rx={2} />}
                        <text x={cx} y={hoY - 7} textAnchor="middle" fill="#f5f2ec" fontSize="11.5" fontWeight="600">
                          {formatDuration(totalSec)}
                        </text>
                        <text
                          x={cx}
                          y={292}
                          textAnchor="middle"
                          fill="#dfe6f2"
                          fontSize={shortLabel.length > 6 ? '10.5' : '11.5'}
                          fontWeight="500"
                        >
                          <title>{fullZone}</title>
                          {shortLabel}
                        </text>
                      </g>
                    );
                  })}
                </svg>
                )}
              </div>

              <div className="panel-footer">
                <span>최근 {atlas.totalMaps}회 누적 (상단 수치는 맵+은신처 합계)</span>
                <span className="num">총 활성 {formatDuration(atlas.totalActiveSec)}</span>
              </div>
            </section>

            <section className="panel stretch-panel">
              <div className="panel-header">
                <h2 className="panel-title">최근 아틀라스 기록</h2>
                <span className="panel-hint">최근 {store.mapRuns.slice(0, 8).length}회 전체</span>
              </div>
              <div className="panel-grow table-x-scroll">
                {store.mapRuns.length === 0 ? (
                  <div className="empty-state-box">
                    <strong>기록된 맵 사냥 회차가 없습니다.</strong>
                    <span>
                      {store.isDesktop
                        ? '게임 자동 연동을 켜고 맵을 돌면 소요 시간과 사망이 자동으로 기록됩니다.'
                        : '데스크톱 앱에서 게임 자동 연동을 켜고 맵을 돌면 소요 시간과 사망이 자동으로 기록됩니다.'}
                    </span>
                    {store.isDesktop && !store.logWatchActive && (
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => void store.toggleLogWatcher()}>
                        게임 자동 연동 켜기
                      </button>
                    )}
                  </div>
                ) : (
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
                )}
              </div>
              <div className="panel-footer">
                <span>{store.logWatchActive ? '게임 자동 연동으로 기록 중' : '게임 자동 연동 대기 중'}</span>
                <span className="num">사망 없이 귀환 {store.mapRuns.filter((r) => r.deaths === 0).length}/{store.mapRuns.length}</span>
              </div>
            </section>
          </div>

          <details className="sub-card" open={store.displayPrefs?.uiMode === 'expert'}>
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
              상세 파밍 수익 대시보드 · 전략 A/B 비교 & 드롭 정산
            </summary>
            <div style={{ marginTop: 12 }}>
              <MapProfitDashboard store={store} />
            </div>
          </details>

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
                <span className="kpi-meta">상점·창고 검색어로 치명 모드 사전 필터링</span>
              </div>
            </div>
          </section>
        </>
      )}

      {store.campaignSubTab === 'deaths' && <DeathAnalysisPanel store={store} />}
    </div>
  );
}
