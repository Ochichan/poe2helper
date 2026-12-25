import { useMemo, useState } from 'react';
import { ArrowRight, Skull, Trash2 } from 'lucide-react';
import { deathContentLabel, guessDeathContent } from '../engine/cheatsheetEngine';
import { currentResults } from '../engine/calculationEvidence';
import { pobNum } from './build/pobFormat';
import type { AppStore } from '../store/useAppStore';
import {
  DAMAGE_KINDS,
  GENERIC_DEATH_CONTENTS,
  type DamageKind,
  type DeathFinding,
  type DeathLogEntry,
} from '../types/cheatsheet';

interface DeathAnalysisPanelProps {
  store: AppStore;
}

const FINDING_ACTION_LABEL: Record<NonNullable<DeathFinding['action']>['kind'], string> = {
  regex: '제외 정규식 저장',
  cheatsheet: '치트시트 열기',
  build: '빌드에서 확인',
  classify: '',
};

const LOG_PAGE_SIZE = 10;

export function DeathAnalysisPanel({ store }: DeathAnalysisPanelProps) {
  const [note, setNote] = useState('');
  const [zoneDraft, setZoneDraft] = useState('');
  const [modIds, setModIds] = useState<string[]>([]);
  const [contentId, setContentId] = useState<string>('auto');
  const [showAll, setShowAll] = useState(false);
  const [selectedPendingId, setSelectedPendingId] = useState<string | null>(null);

  const analysis = store.deathAnalysis;
  const pending = useMemo(() => store.deathLogs.filter((d) => d.damageType === '미분류'), [store.deathLogs]);
  const activePending = useMemo(
    () => (selectedPendingId ? pending.find((d) => d.id === selectedPendingId) : undefined) ?? pending[0] ?? null,
    [pending, selectedPendingId],
  );
  const maxCount = Math.max(1, ...analysis.byDamage.map((row) => row.count));
  const topDamage = analysis.byDamage.reduce((best, row) => (row.count > best.count ? row : best), analysis.byDamage[0]);

  const contentOptions = useMemo(
    () => [
      ...store.cheatSheets.filter((s) => s.category !== 'basics').map((s) => ({ id: s.id, label: s.nameKo })),
      ...Object.entries(GENERIC_DEATH_CONTENTS).map(([id, label]) => ({ id, label })),
    ],
    [store.cheatSheets],
  );
  const autoContentId = guessDeathContent(store.cheatSheets, store.currentZone);
  // A pending death with no saved content still shows a guess. Classifying with 자동 must store that same id.
  const pendingAutoContentId = activePending
    ? (activePending.contentId ?? guessDeathContent(store.cheatSheets, activePending.zone))
    : autoContentId;

  const toggleMod = (id: string) => setModIds((prev) => (prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id]));

  const resetForm = () => {
    setNote('');
    setZoneDraft('');
    setModIds([]);
    setContentId('auto');
  };

  const recordManual = (type: DamageKind) => {
    store.addDeathLog(type, note.trim(), {
      contentId: contentId === 'auto' ? undefined : contentId,
      modIds,
      zone: zoneDraft.trim() || undefined,
    });
    resetForm();
  };

  const classify = (entry: DeathLogEntry, type: DamageKind) => {
    store.updateDeathLog(entry.id, {
      damageType: type,
      mapModNote: note.trim() || entry.mapModNote,
      modIds: modIds.length > 0 ? modIds : entry.modIds,
      contentId: contentId === 'auto' ? (entry.contentId ?? guessDeathContent(store.cheatSheets, entry.zone)) : contentId,
    });
    resetForm();
  };

  const runAction = (finding: DeathFinding) => {
    const action = finding.action;
    if (!action) return;
    if (action.kind === 'regex') {
      if (store.saveDeathRegexSlot(action.modIds) !== null) store.setActiveView('regex');
    } else if (action.kind === 'cheatsheet') {
      store.setCheatSheetId(action.sheetId);
      store.setActiveView('cheatsheet');
    } else if (action.kind === 'build') {
      store.setBuildSubTab('gear');
      store.setActiveView('build');
    }
  };

  const visibleLogs = showAll ? store.deathLogs : store.deathLogs.slice(0, LOG_PAGE_SIZE);

  return (
    <>
      <div className="two-col-split">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              <Skull size={15} style={{ color: 'var(--crimson)' }} />
              사망 기록
            </h2>
            <span className="panel-hint">게임의 사망 요약에서 가장 많이 받은 피해 속성을 고르세요</span>
          </div>
          <div className="panel-body death-form">
            {pending.length > 0 && (
              <div className="death-pending" aria-label="분류를 기다리는 사망">
                <div className="death-pending-head">
                  <strong>분류 대기 {pending.length}회</strong>
                  <span>분류할 기록을 클릭해 선택한 뒤 아래 피해 속성을 누르세요.</span>
                </div>
                {pending.slice(0, 10).map((entry) => {
                  const isTarget = activePending?.id === entry.id;
                  return (
                    <div
                      key={entry.id}
                      className="death-pending-row"
                      style={{
                        background: isTarget ? 'var(--gold-dim)' : undefined,
                        borderRadius: 5,
                        padding: '4px 6px',
                      }}
                    >
                      <button
                        type="button"
                        aria-pressed={isTarget}
                        onClick={() => setSelectedPendingId(entry.id)}
                        style={{
                          gridColumn: '1 / 4',
                          display: 'grid',
                          gridTemplateColumns: '44px minmax(0, 1fr) auto',
                          alignItems: 'center',
                          gap: 10,
                          width: '100%',
                          background: 'none',
                          border: 'none',
                          borderRadius: 4,
                          padding: '2px 0',
                          color: 'inherit',
                          font: 'inherit',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <span className="mono">{entry.timestamp}</span>
                        <span className="cell-strong" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          {entry.zone}
                          {isTarget && <span className="tag tag-gold">분류 대상</span>}
                        </span>
                        <span className="meta-chip">{deathContentLabel(store.cheatSheets, entry.contentId)}</span>
                      </button>
                      <button
                        type="button"
                        className="pin-btn"
                        aria-label={`${entry.timestamp} ${entry.zone} 사망 기록 삭제`}
                        title="기록 삭제"
                        onClick={() => store.deleteDeathLog(entry.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="death-form-row">
              <label className="calc-field" style={{ flex: '0 0 190px' }}>
                콘텐츠
                <select className="select" value={contentId} onChange={(e) => setContentId(e.target.value)}>
                  <option value="auto">
                    자동 ({deathContentLabel(store.cheatSheets, pendingAutoContentId)})
                  </option>
                  {contentOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              {!activePending && (
                <label className="calc-field" style={{ flex: '0 0 160px' }}>
                  구역 (선택)
                  <input
                    className="input"
                    placeholder={store.currentZone === '로그 감시 대기 중' ? '예: T15 균열 보스' : store.currentZone}
                    value={zoneDraft}
                    onChange={(e) => setZoneDraft(e.target.value)}
                  />
                </label>
              )}
              <label className="calc-field" style={{ flex: 1 }}>
                메모
                <input
                  className="input"
                  placeholder="무엇에 죽었는지 (예: 보스 내려찍기, 폭발 시체)"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </div>

            <div>
              <div className="death-form-label">당시 지도 속성</div>
              <div className="death-mod-chips">
                {Object.entries(store.deathModLabels).map(([id, label]) => {
                  const active = modIds.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`filter-chip ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      onClick={() => toggleMod(id)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="death-form-label">
                {activePending ? `주 피해 속성 (${activePending.timestamp} ${activePending.zone} 분류)` : '주 피해 속성 (새 기록 추가)'}
              </div>
              <div className="death-type-grid">
                {DAMAGE_KINDS.map((dmg) => (
                  <button
                    key={dmg}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => (activePending ? classify(activePending, dmg) : recordManual(dmg))}
                  >
                    {dmg}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">취약점 진단</h2>
            <span className="panel-hint">
              {(() => {
                const precisePlayer = currentResults(store.pobPrecise?.view)?.player;
                if (precisePlayer) {
                  const eles = [
                    pobNum(precisePlayer, 'FireResist'),
                    pobNum(precisePlayer, 'ColdResist'),
                    pobNum(precisePlayer, 'LightningResist'),
                  ].filter((v): v is number => v !== null);
                  const minEle = eles.length > 0 ? `${Math.round(Math.min(...eles))}%` : '—';
                  const chaosVal = pobNum(precisePlayer, 'ChaosResist');
                  const chaos = chaosVal !== null ? `${Math.round(chaosVal)}%` : '—';
                  return `PoB2 정밀 · 원소 저항 ${minEle} · 카오스 저항 ${chaos}`;
                }
                if (store.pob2Report?.calculation.completeDpsAvailable) {
                  return `현재 빌드 원소 저항 ${store.pob2Report.eleResPct}% · 카오스 저항 ${store.pob2Report.chaosResPct}%`;
                }
                return store.pob2Report ? '1.0 정밀 계산 대기 (PoB2 엔진 연결 시 표시)' : '빌드 데이터를 불러오는 중';
              })()}
            </span>
          </div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <ul className="finding-list">
              {analysis.findings.map((finding) => (
                <li key={finding.id} className={`finding finding-${finding.severity}`}>
                  <div className="finding-text">
                    <div className="finding-title">{finding.titleKo}</div>
                    <div className="finding-detail">{finding.detailKo}</div>
                  </div>
                  {finding.action && finding.action.kind !== 'classify' && (
                    <button type="button" className="btn btn-sm" onClick={() => runAction(finding)}>
                      {FINDING_ACTION_LABEL[finding.action.kind]}
                      <ArrowRight size={12} />
                    </button>
                  )}
                </li>
              ))}
            </ul>

            <div className="death-bars" aria-label="피해 속성별 사망 횟수">
              {analysis.byDamage.map((row) => (
                <div key={row.type} className="death-bar-row">
                  <span className="death-bar-label">{row.type}</span>
                  <div className="progress-track">
                    <div
                      className={`progress-fill ${row.count > 0 && row.type === topDamage.type ? 'crimson' : 'neutral'}`}
                      style={{ width: `${Math.round((row.count / maxCount) * 100)}%` }}
                    />
                  </div>
                  <span className="num death-bar-count">
                    {row.count}회 <span className="death-bar-share">{row.sharePct}%</span>
                  </span>
                </div>
              ))}
            </div>

            {analysis.byContent.length > 0 && (
              <div className="death-content-row" aria-label="콘텐츠별 사망 횟수">
                {analysis.byContent.map((row) => (
                  <span key={row.contentId} className="meta-chip num">
                    {row.labelKo} {row.count}회
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h2 className="panel-title">사망 로그</h2>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {store.isDesktop ? (
              <>
                <span className="panel-hint">
                  {store.logWatchActive ? '게임 자동 연동 중 — 사망 시 자동 기록됩니다' : '게임 자동 연동을 켜면 사망 시 자동 기록됩니다'}
                </span>
                {!store.logWatchActive && (
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => void store.toggleLogWatcher()}>
                    게임 자동 연동 켜기
                  </button>
                )}
              </>
            ) : (
              <span className="panel-hint">위 양식에서 사망 원인을 직접 기록하면 위험 제외 검색어를 자동 생성합니다.</span>
            )}
          </div>
        </div>
        <div className="table-x-scroll">
          <table className="data-table compact">
            <thead>
              <tr>
                <th>시각</th>
                <th>구역</th>
                <th>콘텐츠</th>
                <th>주 피해 속성</th>
                <th>지도 속성 · 메모</th>
                <th className="right">당시 저항 (원소 / 카오스)</th>
                <th aria-label="삭제" />
              </tr>
            </thead>
            <tbody>
              {visibleLogs.map((d) => (
                <tr key={d.id}>
                  <td className="mono nowrap">{d.timestamp}</td>
                  <td className="cell-strong nowrap">{d.zone}</td>
                  <td className="nowrap">{deathContentLabel(store.cheatSheets, d.contentId)}</td>
                  <td className="nowrap">
                    <span className={`tag ${d.damageType === '미분류' ? 'tag-gold' : 'tag-crimson'}`}>{d.damageType}</span>
                  </td>
                  <td>
                    {[...(d.modIds ?? []).map((id) => store.deathModLabels[id] ?? id), d.mapModNote].filter(Boolean).join(' · ') || (
                      <span style={{ color: 'var(--text-muted)' }}>없음</span>
                    )}
                  </td>
                  <td className="right num nowrap">
                    {d.defence ? `${d.defence.eleResPct}% / ${d.defence.chaosResPct}%` : <span style={{ color: 'var(--text-muted)' }}>기록 없음</span>}
                  </td>
                  <td className="right">
                    <button
                      type="button"
                      className="pin-btn"
                      aria-label={`${d.timestamp} ${d.zone} 사망 기록 삭제`}
                      title="기록 삭제"
                      onClick={() => store.deleteDeathLog(d.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
              {store.deathLogs.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '18px 0' }}>
                    기록된 사망이 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {store.deathLogs.length > LOG_PAGE_SIZE && (
          <div className="panel-footer">
            <span className="num">
              {visibleLogs.length} / {store.deathLogs.length}회 표시
            </span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowAll((v) => !v)}>
              {showAll ? '최근 기록만 보기' : '전체 보기'}
            </button>
          </div>
        )}
      </section>
    </>
  );
}
