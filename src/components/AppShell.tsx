import { useState, type ReactNode } from 'react';
import {
  Compass,
  Filter,
  Flame,
  Hammer,
  MapPin,
  Minimize2,
  Play,
  Shield,
  SlidersHorizontal,
  Store,
  Swords,
  X,
} from 'lucide-react';
import { SAMPLE_CLIPBOARD_ITEMS } from '../data/reforgeData';
import { formatDuration } from '../engine/telemetryEngine';
import type { AppStore } from '../store/useAppStore';
import type { ViewId } from '../types/poe2';

interface AppShellProps {
  store: AppStore;
  children: ReactNode;
}

const NAV_ITEMS: Array<{ id: ViewId; label: string; icon: typeof Swords }> = [
  { id: 'command', label: '지휘관 파견', icon: Swords },
  { id: 'reforge', label: '재련 · 분열 감정', icon: Hammer },
  { id: 'campaign', label: '캠페인 · 맵핑', icon: Compass },
  { id: 'trade', label: '비동기 거래', icon: Store },
  { id: 'regex', label: '정규식 빌더', icon: Filter },
];

export function AppShell({ store, children }: AppShellProps) {
  const [simOpen, setSimOpen] = useState(false);
  const [logSetupOpen, setLogSetupOpen] = useState(false);

  return (
    <div className="app-shell">
      {/* Left Navigation Rail */}
      <aside className="app-rail">
        <div className="brand-header">
          <div className="brand-emblem" aria-hidden="true">
            <Shield size={16} strokeWidth={1.85} />
          </div>
          <div className="brand-text">
            <span className="brand-title">레이클라스트 수첩</span>
            <span className="brand-sub">정복자 리그 1.0</span>
          </div>
        </div>

        <nav aria-label="주요 기능 메뉴">
          <div className="nav-list">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = store.activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${isActive ? 'active' : ''}`}
                  onClick={() => store.setActiveView(item.id)}
                >
                  <span className="nav-item-left">
                    <Icon size={16} strokeWidth={1.75} className="nav-icon" />
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'command' && store.goldStats.readyCount > 0 && (
                    <span className="nav-badge jade">{store.goldStats.readyCount}</span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        <div className="rail-footer">
          <div className="status-row">
            <span>
              <span className={`status-dot ${store.logWatchActive ? 'online' : 'standby'}`} />
              게임 로그
            </span>
            <span className="mono">{store.logWatchActive ? '연결됨' : '대기'}</span>
          </div>
          <div className="status-row">
            <span>
              <span className={`status-dot ${store.clipboardWatchActive ? 'online' : 'standby'}`} />
              자동 감정
            </span>
            <span className="mono">{store.clipboardWatchActive ? '감시 중' : '수동'}</span>
          </div>
          <div className="tos-note">이용약관 안전 준수</div>
        </div>
      </aside>

      {/* Calm Top Telemetry Strip */}
      <header className="app-topbar">
        <div className="topbar-telemetry">
          <span className="telemetry-pill">
            <MapPin size={14} strokeWidth={1.8} style={{ color: 'var(--gold)' }} />
            <strong>{store.currentZone}</strong>
            {store.isInHideout && <span className="tag tag-jade">은신처</span>}
          </span>
          <span className="telemetry-divider" />
          <span className="telemetry-pill mono">{formatDuration(store.zoneElapsedSec)}</span>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              setLogSetupOpen((v) => !v);
              setSimOpen(false);
            }}
          >
            <SlidersHorizontal size={14} />
            <span>연동 설정</span>
          </button>

          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              setSimOpen((v) => !v);
              setLogSetupOpen(false);
            }}
          >
            <Play size={13} />
            <span>시뮬레이터</span>
          </button>

          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => void store.toggleCompactHud()}
          >
            <Minimize2 size={13} />
            <span>미니 오버레이</span>
          </button>

          {/* Native Log & Alert Setup Popover */}
          {logSetupOpen && (
            <div className="popover-card" role="dialog" aria-label="클라이언트 연동 설정">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 14 }}>클라이언트 연동 설정</strong>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLogSetupOpen(false)}>
                  <X size={14} />
                </button>
              </div>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                게임 로그 파일 경로
                <input
                  className="input mono"
                  style={{ fontSize: 12 }}
                  value={store.clientLogPath}
                  onChange={(e) => store.setClientLogPath(e.target.value)}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
                <span>은신처 복귀 시 완료 알림음</span>
                <input
                  type="checkbox"
                  checked={store.hideoutSoundEnabled}
                  onChange={(e) => store.setHideoutSoundEnabled(e.target.checked)}
                />
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${store.logWatchActive ? 'btn-jade' : 'btn-primary'}`}
                  style={{ flex: 1 }}
                  onClick={() => void store.toggleLogWatcher()}
                >
                  {store.logWatchActive ? '로그 감시 중지' : '로그 감시 시작'}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${store.clipboardWatchActive ? 'btn-jade' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => void store.toggleClipboardWatcher()}
                >
                  {store.clipboardWatchActive ? '자동 감정 끄기' : '자동 감정 켜기'}
                </button>
              </div>
            </div>
          )}

          {/* Demo Simulator Popover */}
          {simOpen && (
            <div className="popover-card" role="dialog" aria-label="체험 시뮬레이터">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 14 }}>체험 시뮬레이터</strong>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSimOpen(false)}>
                  <X size={14} />
                </button>
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                게임 실행 전에도 로그 이동과 아이템 감정을 바로 테스트할 수 있습니다.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-jade"
                  onClick={() => {
                    store.ingestLogLine('2026/12/12 15:01:10 12345 [INFO Client 1] : 해안 은신처에 입장했습니다.');
                    setSimOpen(false);
                  }}
                >
                  은신처 복귀
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    store.ingestLogLine('2026/12/12 15:02:10 12345 [INFO Client 1] : 오리아스 사원 구역에 입장했습니다.');
                    setSimOpen(false);
                  }}
                >
                  5막 오리아스
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    store.ingestLogLine('2026/12/12 15:03:05 12345 [INFO Client 1] : 사바나 (15티어)에 입장했습니다.');
                    setSimOpen(false);
                  }}
                >
                  15티어 맵 입장
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    store.ingestClipboardItem(SAMPLE_CLIPBOARD_ITEMS[1].text);
                    store.setActiveView('reforge');
                    setSimOpen(false);
                  }}
                >
                  희귀 창 감정
                </button>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="app-main">{children}</main>

      {/* Smart Toast Notification */}
      {store.toastMessage && (
        <div className={`toast-banner ${store.toastMessage.tone}`} role="status">
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <Flame size={16} style={{ marginTop: 2, color: 'var(--gold)', flexShrink: 0 }} />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>{store.toastMessage.title}</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                {store.toastMessage.detail}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={store.dismissToast}
            aria-label="알림 닫기"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
