import { Flame, Maximize2, MapPin, NotebookText, Shield, Sparkles, Swords } from 'lucide-react';
import { CommanderCountdown, ZoneElapsed } from '../components/LiveClock';
import { topDangers } from '../engine/cheatsheetEngine';
import type { AppStore } from '../store/useAppStore';

interface CompactHudViewProps {
  store: AppStore;
}

export function CompactHudView({ store }: CompactHudViewProps) {
  const verdict = store.reforgeEval?.verdict ?? 'GO';
  const hitPct = store.reforgeEval?.hitProbability ?? 0;
  const notice = store.toastMessage;
  const noticeColor = notice?.tone === 'jade' ? 'var(--jade)' : notice?.tone === 'crimson' ? '#eb7a7a' : 'var(--gold)';

  // Inside a league content area the last slot names what to watch for: pinned rows first, then the worst dangers.
  const zoneSheet = store.zoneCheatSheet;
  const zonePinned = zoneSheet
    ? zoneSheet.sections
        .flatMap((section) => section.entries ?? [])
        .filter((entry) => store.cheatPins.includes(`${zoneSheet.id}:${entry.id}`))
    : [];
  // A pinned row can be something to pick up, so pinned rows are not labelled as warnings.
  const zoneWarningsPinned = zonePinned.length > 0;
  const zoneWarnings = zoneSheet ? (zoneWarningsPinned ? zonePinned : topDangers(zoneSheet, 3, store.buildProfile)).slice(0, 3) : [];

  return (
    <div className="hud-shell" data-tauri-drag-region>
      <div className="hud-strip">
        <div className="hud-group">
          <div className="brand-emblem" style={{ width: 28, height: 28 }}>
            <Shield size={15} />
          </div>
          <div>
            <div className="hud-label">현재 구역 · 체류</div>
            <div className="hud-val" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <MapPin size={13} style={{ color: 'var(--gold)' }} />
              <span>{store.currentZone}</span>
              <span className="mono" style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
                <ZoneElapsed enteredAt={store.zoneEnteredAt} />
              </span>
            </div>
          </div>
        </div>

        <div className="hud-divider" />

        <div className="hud-group">
          <Swords size={15} style={{ color: 'var(--gold)' }} />
          {store.commanders.map((cmd, idx) => (
            <div key={cmd.id} style={{ display: 'flex', flexDirection: 'column', minWidth: 68 }}>
              <span className="hud-label">지휘관 {idx + 1}</span>
              <span
                className="hud-val mono"
                style={{
                  color:
                    cmd.status === 'ready_to_claim'
                      ? 'var(--jade)'
                      : cmd.status === 'active'
                        ? 'var(--gold-bright)'
                        : 'var(--text-muted)',
                }}
              >
                {cmd.status === 'ready_to_claim' ? (
                  '수령 대기'
                ) : cmd.status === 'active' ? (
                  <CommanderCountdown commander={cmd} />
                ) : (
                  '대기'
                )}
              </span>
            </div>
          ))}
        </div>

        <div className="hud-divider" />

        {/* A notice (game event, or a message from an AI agent) takes this slot while it is shown. */}
        {notice ? (
          <div className="hud-group hud-notice" role="status" aria-live="polite" title={`${notice.title} · ${notice.detail}`}>
            <Flame size={15} style={{ color: noticeColor }} />
            <div className="hud-notice-text">
              <div className="hud-label">{notice.title}</div>
              <div className="hud-val">{notice.detail}</div>
            </div>
          </div>
        ) : zoneSheet && zoneWarnings.length > 0 ? (
          <div className="hud-group hud-notice" title={zoneWarnings.map((entry) => `${entry.nameKo}: ${entry.text}`).join('\n')}>
            <NotebookText size={15} style={{ color: 'var(--gold)' }} />
            <div className="hud-notice-text">
              <div className="hud-label">{zoneSheet.nameKo} {zoneWarningsPinned ? '고정 항목' : '주의'}</div>
              <div className="hud-val">{zoneWarnings.map((entry) => entry.nameKo).join(' · ')}</div>
            </div>
          </div>
        ) : (
          <div className="hud-group">
            <Sparkles size={15} style={{ color: verdict === 'GO' ? 'var(--jade)' : 'var(--gold)' }} />
            <div>
              <div className="hud-label">최근 클립보드 재련 판정</div>
              <div className="hud-val">
                {store.parsedItem?.name ?? '없음'}{' '}
                <span
                  className="mono"
                  style={{
                    color: verdict === 'GO' ? 'var(--jade)' : verdict === 'RISKY' ? 'var(--amber)' : '#eb7a7a',
                    marginLeft: 4,
                  }}
                >
                  {verdict === 'GO' ? '추천' : verdict === 'RISKY' ? '주의' : '패스'} {hitPct.toFixed(1)}%
                </span>
              </div>
            </div>
          </div>
        )}

        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => void store.toggleCompactHud()}
        >
          <Maximize2 size={13} />
          전체 창으로 복귀
        </button>
      </div>
    </div>
  );
}
