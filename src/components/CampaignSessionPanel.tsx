import { useMemo } from 'react';
import { campaignActEntries } from '../engine/clientLogParser';
import type { AppStore } from '../store/useAppStore';
import { formatDuration } from '../engine/telemetryEngine';

export function CampaignSessionPanel({ store }: { store: AppStore }) {
  const history = useMemo(() => store.campaignSessions.filter(s => s.league === store.selectedLeague),
    [store.campaignSessions, store.selectedLeague]);
  const sessions = history.slice(-5).reverse();
  const character = sessions[0]?.character;
  const personalBests = useMemo(() => {
    const best = new Map<string, number>();
    for (const session of history.filter(s => s.character === character))
      for (const split of session.splits) {
        if (split.kind !== 'campaign') continue;
        const elapsed = split.correctedElapsedSec ?? split.elapsedSec;
        if (elapsed <= 0) continue;
        best.set(split.zone, Math.min(best.get(split.zone) ?? Number.POSITIVE_INFINITY, elapsed));
      }
    return [...best.entries()].sort((a, b) => a[1] - b[1]).slice(0, 5);
  }, [history, character]);
  return (
    <section className="panel" aria-label="캐릭터별 캠페인 구간 기록">
      <div className="panel-header">
        <h2 className="panel-title">저장된 캠페인 세션·구간</h2>
        <span className="panel-hint">{store.selectedLeague} · 최근 5개 표시 · 전체 {history.length}개</span>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 8 }}>
        {personalBests.length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} aria-label="구역 개인 최고 기록">
            {personalBests.map(([zone, seconds]) => (
              <span key={zone} className="tag tag-gold">
                {character} 최고 · {zone} {formatDuration(seconds)}
              </span>
            ))}
          </div>
        )}
        {sessions.length === 0 && (
          <p className="panel-hint">Client.txt에서 첫 유효 캠페인 구역 진입을 기다리는 중입니다.</p>
        )}
        {sessions.map((session) => (
          <details key={session.id} className="sub-card">
            <summary style={{ cursor: 'pointer', padding: 10 }}>
              <strong>{session.character}</strong> · {session.league} · {session.splits.length}개 구간
            </summary>
            <div style={{ display: 'grid', gap: 5, padding: '0 10px 10px' }}>
              <div className="road-actions" aria-label="막별 첫 진입 시각">
                {campaignActEntries(session).map(entry => (
                  <span key={entry.act} className="meta-chip" title={entry.zone}>
                    {entry.act}막 진입 · 시작 후 {formatDuration(entry.elapsedSec)}
                  </span>
                ))}
              </div>
              {session.splits.map((split) => (
                <label
                  key={split.id}
                  style={{ display: 'grid', gridTemplateColumns: '1fr 100px 110px', gap: 8, alignItems: 'center' }}
                >
                  <span>
                    {split.zone} <small className="panel-hint">{split.kind}</small>
                  </span>
                  <span className="num">{formatDuration(split.correctedElapsedSec ?? split.elapsedSec)}</span>
                  <input
                    className="input num"
                    type="number"
                    min={0}
                    value={split.correctedElapsedSec ?? split.elapsedSec}
                    aria-label={`${split.zone} 수동 보정 초`}
                    onChange={(event) =>
                      store.correctCampaignSessionSplit(session.id, split.id, Number(event.target.value))
                    }
                  />
                </label>
              ))}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
