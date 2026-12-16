import { useEffect, useMemo, useState } from 'react';
import { Compass, RotateCcw, Save, Timer } from 'lucide-react';
import type { AppStore } from '../store/useAppStore';
import { CAMPAIGN_LAYOUT_HINTS } from '../data/campaignLayoutHints';
import {
  campaignPbStorageKey,
  computeCampaignSplitPace,
  deriveBestPbFromSessions,
  formatSignedSplitDelta,
  loadCampaignPbSplits,
  resetCampaignPbSplits,
  saveCampaignPbSplits,
  type CampaignPbByAct,
} from '../engine/campaignSplitPace';
import { formatDuration } from '../engine/telemetryEngine';

interface CampaignPaceAndLayoutPanelProps {
  store: AppStore;
  act?: 1 | 2 | 3 | 4 | 5 | 6;
}

const NODE_COLORS = {
  start: '#38bdf8',
  landmark: '#eab308',
  boss: '#ef4444',
  exit: '#22c55e',
} as const;

function loadPbResetAt(league?: string): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(`${campaignPbStorageKey(league)}.resetAt`);
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function savePbResetAt(ts: number, league?: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${campaignPbStorageKey(league)}.resetAt`, String(ts));
  } catch {
    // Non-fatal.
  }
}

export function CampaignPaceAndLayoutPanel({ store, act }: CampaignPaceAndLayoutPanelProps) {
  const [selectedAct, setSelectedAct] = useState<1 | 2 | 3 | 4 | 5 | 6>(act ?? 1);
  useEffect(() => {
    if (act !== undefined) setSelectedAct(act);
  }, [act]);
  const [savedPb, setSavedPb] = useState<CampaignPbByAct>(() => loadCampaignPbSplits(store.selectedLeague));
  const [pbResetAt, setPbResetAt] = useState<number>(() => loadPbResetAt(store.selectedLeague));
  const [pbNotice, setPbNotice] = useState<{ text: string; tone: 'jade' | 'gold' } | null>(null);

  useEffect(() => {
    setSavedPb(loadCampaignPbSplits(store.selectedLeague));
    setPbResetAt(loadPbResetAt(store.selectedLeague));
    setPbNotice(null);
  }, [store.selectedLeague]);

  const hints = useMemo(
    () => CAMPAIGN_LAYOUT_HINTS.filter((h) => h.act === selectedAct),
    [selectedAct],
  );

  const leagueSessions = useMemo(
    () =>
      store.campaignSessions.filter(
        (s) => !store.selectedLeague || !s.league || s.league === store.selectedLeague,
      ),
    [store.campaignSessions, store.selectedLeague],
  );

  const pbEligiblePriorSessions = useMemo(
    () =>
      leagueSessions.slice(0, -1).filter((s) => {
        if (pbResetAt <= 0) return true;
        const startedMs = typeof s.startedAt === 'number' ? s.startedAt : Date.parse(String(s.startedAt));
        return Number.isFinite(startedMs) && startedMs >= pbResetAt;
      }),
    [leagueSessions, pbResetAt],
  );

  const effectivePb = useMemo(
    () => deriveBestPbFromSessions(pbEligiblePriorSessions, savedPb),
    [pbEligiblePriorSessions, savedPb],
  );

  const hasAnyPb = Object.values(effectivePb).some((v) => typeof v === 'number' && v > 0);

  const pace = useMemo(() => {
    const activeSplits = leagueSessions.at(-1)?.splits ?? [];
    return computeCampaignSplitPace({ splits: activeSplits, pbByAct: effectivePb });
  }, [leagueSessions, effectivePb]);

  const handleSaveCurrentAsPb = () => {
    const next: CampaignPbByAct = { ...effectivePb };
    let completedCount = 0;
    let updated = 0;
    for (const row of pace.rows) {
      if (row.currentSec !== null && row.currentSec > 0) {
        completedCount += 1;
        if (next[row.act] === undefined || row.currentSec < next[row.act]!) {
          next[row.act] = row.currentSec;
          updated += 1;
        }
      }
    }
    if (updated > 0) {
      saveCampaignPbSplits(next, store.selectedLeague);
      setSavedPb(next);
      setPbNotice({ text: `${store.selectedLeague || '현재 리그'} 막별 최고 기록(PB) ${updated}개 구간을 갱신·저장했습니다.`, tone: 'jade' });
    } else if (completedCount > 0) {
      setPbNotice({ text: '현재 완료된 모든 구간이 이미 저장된 개인 최고 기록(PB)보다 느리거나 같아 갱신할 항목이 없습니다.', tone: 'gold' });
    } else {
      setPbNotice({ text: '갱신할 완료 구간이 아직 없습니다. 위 캠페인 세션에 막 완료 시간을 먼저 기록해 주세요.', tone: 'gold' });
    }
  };

  const handleResetPb = () => {
    const now = Date.now();
    resetCampaignPbSplits(store.selectedLeague);
    savePbResetAt(now, store.selectedLeague);
    setSavedPb({});
    setPbResetAt(now);
    setPbNotice({
      text: `${store.selectedLeague || '현재 리그'} 개인 최고 기록(PB)을 초기화했습니다.`,
      tone: 'gold',
    });
  };

  return (
    <section className="panel" aria-label="1~6막 추상 SVG 구역 동선 힌트 및 스피드런 페이스">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 className="panel-title">
            <Compass size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            1~6막 구역 길찾기 도식 &amp; 캠페인 진행 페이스
          </h3>
          <p className="panel-hint" style={{ margin: '3px 0 0' }}>
            주요 미로 구역의 입구→거점→보스→출구 방향 힌트와 막별 참고 진행 시간(스피드런 5시간 30분 기준)을 보여줍니다.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {([1, 2, 3, 4, 5, 6] as const).map((act) => (
            <button
              key={act}
              type="button"
              className={`btn btn-sm ${selectedAct === act ? 'btn-primary' : ''}`}
              onClick={() => setSelectedAct(act)}
            >
              {act}막
            </button>
          ))}
        </div>
      </div>

      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, color: 'var(--text-secondary)' }} aria-label="도식 기호 범례">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: NODE_COLORS.start }} /> 입구
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: NODE_COLORS.landmark }} /> 주요 거점
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: NODE_COLORS.boss }} /> 보스
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: NODE_COLORS.exit }} /> 출구
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
          {hints.map((hint) => (
            <div key={hint.id} className="sub-card" style={{ padding: 10, display: 'grid', gap: 6 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                {hint.zoneKo} <span className="panel-hint">({hint.zoneEn})</span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--gold)' }}>{hint.ruleHeadlineKo}</div>
              <svg viewBox="0 0 200 110" style={{ width: '100%', height: 110, background: 'rgba(10,12,18,0.55)', borderRadius: 6 }} role="img" aria-label={`${hint.zoneKo} 동선 도식`}>
                {hint.edges.map(([a, b], idx) => {
                  const na = hint.nodes[a];
                  const nb = hint.nodes[b];
                  return (
                    <line
                      key={idx}
                      x1={na.x}
                      y1={na.y}
                      x2={nb.x}
                      y2={nb.y}
                      stroke="rgba(226,232,240,0.45)"
                      strokeWidth="2"
                      strokeDasharray="4 2"
                    />
                  );
                })}
                {hint.nodes.map((node, idx) => {
                  const anchor = node.x < 34 ? 'start' : node.x > 166 ? 'end' : 'middle';
                  const textX = anchor === 'start' ? Math.max(8, node.x - 4) : anchor === 'end' ? Math.min(192, node.x + 4) : node.x;
                  const textY = node.y > 75 ? node.y - 10 : node.y + 16;
                  return (
                    <g key={idx}>
                      <circle cx={node.x} cy={node.y} r="6" fill={NODE_COLORS[node.kind]} />
                      <text x={textX} y={textY} fill="#e2e8f0" fontSize="8.5" textAnchor={anchor}>
                        {node.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
              {hint.tipsKo.map((tip, i) => (
                <div key={i} className="panel-hint" style={{ fontSize: 11.5 }}>
                  • {tip}
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="sub-card" style={{ padding: 10, overflowX: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
            <strong style={{ fontSize: 12.5 }}>
              <Timer size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              스피드런 1~6막 분할 페이스 (현재 누적 {formatDuration(pace.currentElapsedSec)})
            </strong>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="panel-hint mono">
                목표 완주 {formatDuration(pace.targetTotalSec)}
                {pace.projectedTotalSec !== null ? ` · 현재 페이스 예상 ${formatDuration(pace.projectedTotalSec)}` : ''}
              </span>
              <button type="button" className="btn btn-sm" onClick={handleSaveCurrentAsPb}>
                <Save size={12} /> 최고 기록(PB) 저장
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={!hasAnyPb}
                title={!hasAnyPb ? '초기화할 저장 기록이 없습니다.' : `${store.selectedLeague || '현재 리그'} PB 기록 초기화`}
                onClick={handleResetPb}
              >
                <RotateCcw size={12} /> PB 초기화
              </button>
            </div>
          </div>
          {pbNotice && (
            <div
              role="status"
              className="panel-hint"
              style={{ marginBottom: 6, color: pbNotice.tone === 'jade' ? 'var(--jade)' : 'var(--gold)' }}
            >
              {pbNotice.text}
            </div>
          )}
          <table className="data-table compact" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>구간</th>
                <th className="right">목표 누적</th>
                <th className="right">개인 최고 기록(PB)</th>
                <th className="right">현재 누적</th>
                <th className="right">목표 대비</th>
                <th>상태</th>
              </tr>
            </thead>
            <tbody>
              {pace.rows.map((r) => (
                <tr key={r.act}>
                  <td style={{ fontWeight: 600 }}>{r.labelKo}</td>
                  <td className="right mono">{formatDuration(r.targetSec)}</td>
                  <td className="right mono">{r.pbSec !== null ? formatDuration(r.pbSec) : '—'}</td>
                  <td className="right mono">{r.currentSec !== null ? formatDuration(r.currentSec) : '—'}</td>
                  <td
                    className="right mono"
                    style={{
                      color:
                        r.status === 'gold_pb'
                          ? 'var(--gold)'
                          : r.status === 'ahead'
                            ? 'var(--jade)'
                            : r.status === 'behind'
                              ? 'var(--text-secondary)'
                              : undefined,
                    }}
                  >
                    {formatSignedSplitDelta(r.deltaVsTargetSec)}
                  </td>
                  <td>
                    <span className={`tag ${r.status === 'gold_pb' ? 'tag-gold' : r.status === 'ahead' ? 'tag-jade' : 'tag-quiet'}`}>
                      {r.status === 'gold_pb' ? '최고 기록' : r.status === 'ahead' ? '빠름' : r.status === 'behind' ? '여유 진행' : '대기'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
