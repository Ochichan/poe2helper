import { useState, type ReactNode } from 'react';
import {
  Bell,
  BellOff,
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
  { id: 'command', label: '지휘관 파견 · 골드', icon: Swords },
  { id: 'reforge', label: '재련 · 분열 감정', icon: Hammer },
  { id: 'campaign', label: '캠페인 · 맵핑 효율', icon: Compass },
  { id: 'trade', label: '비동기 거래 필터', icon: Store },
  { id: 'regex', label: '정규식 · 도감', icon: Filter },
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
            <Shield size={17} strokeWidth={1.85} />
          </div>
          <div className="brand-text">
            <span className="brand-title">레이클라스트 수첩</span>
            <span className="brand-sub">정복자 리그 1.0</span>
          </div>
        </div>

        <nav aria-label="주요 기능 메뉴">
          <div className="nav-section-label">실전 워크벤치</div>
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
              로그 연동
            </span>
            <span className="mono">{store.logWatchActive ? '실시간' : '대기'}</span>
          </div>
          <div className="status-row">
            <span>
              <span className={`status-dot ${store.clipboardWatchActive ? 'online' : 'standby'}`} />
              클립보드 감정
            </span>
            <span className="mono">{store.clipboardWatchActive ? '감시 중' : '수동'}</span>
          </div>
          <div className="tos-note">
            GGG 이용약관 준수: 로그 읽기·클립보드 파싱·공식 거래 API만 사용합니다.
          </div>
        </div>
      </aside>

      {/* Top Live Telemetry Strip */}
      <header className="app-topbar">
        <div className="topbar-telemetry">
          <span className="telemetry-pill">
            <MapPin size={14} strokeWidth={1.8} style={{ color: 'var(--gold)' }} />
            <span>현재 구역</span>
            <strong>{store.currentZone}</strong>
            {store.isInHideout && <span className="tag tag-jade">은신처</span>}
          </span>

          <span className="telemetry-divider" />

          <span className="telemetry-pill">
            <span>체류</span>
            <strong className="mono">{formatDuration(store.zoneElapsedSec)}</strong>
          </span>

          <span className="telemetry-divider" />

          <span className="telemetry-pill">
            <span>레벨</span>
            <strong className="mono">{store.characterLevel}</strong>
          </span>

          <span className="telemetry-divider" />

          <span className="telemetry-pill">
            <span>요새 골드</span>
            <strong className="mono" style={{ color: 'var(--gold-bright)' }}>
              {store.fortressGoldReserve.toLocaleString()}
            </strong>
          </span>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => store.setHideoutSoundEnabled(!store.hideoutSoundEnabled)}
            title="은신처 복귀 시 완료 알림음 켜기/끄기"
          >
            {store.hideoutSoundEnabled ? <Bell size={14} /> : <BellOff size={14} />}
            <span>은신처 알림</span>
          </button>

          <button
            type="button"
            className="btn btn-sm"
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
            className="btn btn-sm"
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
            title="게임 화면 위에 띄우는 초슬림 미니 HUD 모드로 전환"
          >
            <Minimize2 size={13} />
            <span>미니 HUD</span>
          </button>

          {/* Native Log & Clipboard Setup Popover */}
          {logSetupOpen && (
            <div className="popover-card" role="dialog" aria-label="로그 및 클립보드 연동 설정">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 13.5 }}>클라이언트 연동 설정</strong>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLogSetupOpen(false)}>
                  <X size={14} />
                </button>
              </div>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, color: 'var(--text-secondary)' }}>
                Client.txt 경로
                <input
                  className="input mono"
                  style={{ fontSize: 11.5 }}
                  value={store.clientLogPath}
                  onChange={(e) => store.setClientLogPath(e.target.value)}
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
                  {store.clipboardWatchActive ? '클립보드 감시 중' : '클립보드 감시 켜기'}
                </button>
              </div>
              <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-muted)' }}>
                Windows 데스크톱 앱(.exe)에서는 Steam/독립 클라이언트 경로를 자동으로 탐색합니다.
              </p>
            </div>
          )}

          {/* Demo / Sandbox Simulator Popover */}
          {simOpen && (
            <div className="popover-card" role="dialog" aria-label="데모 이벤트 시뮬레이터">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 13.5 }}>출시 전 체험 시뮬레이터</strong>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSimOpen(false)}>
                  <X size={14} />
                </button>
              </div>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
                게임을 켜지 않아도 로그 이벤트와 아이템 복사를 즉시 테스트할 수 있습니다.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-jade"
                  onClick={() => {
                    store.ingestLogLine('2026/12/12 15:01:10 12345 [INFO Client 1] : 해안 은신처에 입장했습니다.');
                    setSimOpen(false);
                  }}
                >
                  은신처 복귀 (알림)
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    store.ingestLogLine('2026/12/12 15:02:10 12345 [INFO Client 1] : 오리아스 사원 구역에 입장했습니다.');
                    setSimOpen(false);
                  }}
                >
                  5막 오리아스 입장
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
                  희귀 창 Ctrl+C 모사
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
              <div style={{ fontWeight: 600, fontSize: 13 }}>{store.toastMessage.title}</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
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
