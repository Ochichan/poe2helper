import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUpCircle,
  Cloud,
  CloudOff,
  Compass,
  Filter,
  Flame,
  GitBranch,
  Hammer,
  LogOut,
  MapPin,
  Minimize2,
  NotebookText,
  Play,
  Plus,
  Search,
  Shield,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Swords,
  User,
  Users,
  X,
} from 'lucide-react';
import type { AgentControl } from '../agent/useAgentControl';
import { SAMPLE_CLIPBOARD_ITEMS } from '../data/reforgeData';
import type { AppStore } from '../store/useAppStore';
import type { ViewId } from '../types/poe2';
import { useAppUpdater } from '../services/appUpdater';
import { AgentStatusRow } from './AgentStatus';
import { AiCoachDrawer } from './AiCoachDrawer';
import { AiConnectionModal } from './AiConnectionModal';
import { AuthModal } from './AuthModal';
import { CommandPalette } from './CommandPalette';
import { CommanderCountdown, ZoneElapsed } from './LiveClock';
import { QuickCheatsheetModal } from './QuickCheatsheetModal';
import { UpdateModal } from './UpdateModal';
import { useDismiss } from './useDismiss';

interface AppShellProps {
  store: AppStore;
  agent: AgentControl;
  onJumpToTreeNode?: (nodeId: string) => void;
  children: ReactNode;
}

const NAV_ITEMS: Array<{ id: ViewId; label: string; icon: typeof Swords }> = [
  { id: 'build', label: '빌드 · 트리 · 계산', icon: GitBranch },
  { id: 'ai', label: 'AI 빌드 코치', icon: Sparkles },
  { id: 'shop', label: 'AI 상점', icon: ShoppingBag },
  { id: 'regex', label: '정규식 퀵슬롯', icon: Filter },
  { id: 'cheatsheet', label: '리그 콘텐츠 치트시트', icon: NotebookText },
  { id: 'reforge', label: '제작 · DB · 시세', icon: Hammer },
  { id: 'campaign', label: '캠페인 · 맵핑 · 사망', icon: Compass },
  { id: 'command', label: '지휘관 · 거래', icon: Swords },
  { id: 'squad', label: '오픈런 · 파티', icon: Users },
];

export function AppShell({ store, agent, onJumpToTreeNode, children }: AppShellProps) {
  const [openPopover, setOpenPopover] = useState<'dataset' | 'setup' | 'sim' | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickCheatOpen, setQuickCheatOpen] = useState(false);
  const [datasetNameDraft, setDatasetNameDraft] = useState('');
  const mainRef = useRef<HTMLElement | null>(null);
  const updater = useAppUpdater();
  const togglePopover = (id: 'dataset' | 'setup' | 'sim') => setOpenPopover((prev) => (prev === id ? null : id));
  const closePopover = () => setOpenPopover(null);
  useDismiss(openPopover !== null, closePopover, '.popover-card, [data-popover-trigger]');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || document.querySelector('dialog[open]')) return;
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '?') {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
        const isEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target as HTMLElement | null)?.isContentEditable;
        if (!isEditable) {
          e.preventDefault();
          setOpenPopover(null);
          setPaletteOpen(false);
          setQuickCheatOpen((v) => !v);
        }
        return;
      }
      if (e.shiftKey) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpenPopover(null);
        setPaletteOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        setOpenPopover(null);
        setPaletteOpen(false);
        store.setAiDrawerOpen(!store.aiDrawerOpen);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [store]);

  // Each view starts at the top instead of inheriting the previous view's scroll offset.
  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
  }, [store.activeView]);

  const submitNewDataset = () => {
    const name = datasetNameDraft.trim();
    if (!name) return;
    void store.createNewDataset(name);
    setDatasetNameDraft('');
    closePopover();
  };

  const activeCommander = store.commanders.find((c) => c.status === 'active');
  const divineItem = store.marketRates.items.find((i) => i.id === 'divine');

  return (
    <div
      className="app-shell"
      data-view={store.activeView}
      data-font-scale={store.displayPrefs.fontScale}
      data-density={store.displayPrefs.density}
    >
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

        <nav className="rail-nav-wrap" aria-label="주요 기능 메뉴">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = store.activeView === item.id;
            const readyCount = item.id === 'command' ? store.goldStats.readyCount : 0;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${isActive ? 'active' : ''}`}
                aria-label={readyCount > 0 ? `${item.label}, 수령 대기 ${readyCount}건` : item.label}
                aria-current={isActive ? 'page' : undefined}
                title={item.label}
                onClick={() => store.setActiveView(item.id)}
              >
                <span className="nav-item-left">
                  <Icon size={16} strokeWidth={1.75} className="nav-icon" />
                  <span className="nav-label">{item.label}</span>
                </span>
                {readyCount > 0 && <span className="nav-badge jade">{readyCount}</span>}
              </button>
            );
          })}
        </nav>

        <div className="rail-summary" aria-label="실시간 세션 요약">
          <button
            type="button"
            className="rail-summary-row"
            onClick={() => store.setActiveView('command')}
          >
            <div className="rail-summary-head">
              <span>지휘관 파견</span>
              <span className="num" style={{ color: store.goldStats.readyCount > 0 ? 'var(--jade)' : 'var(--text-muted)' }}>
                {store.goldStats.readyCount > 0
                  ? `완료 ${store.goldStats.readyCount}`
                  : activeCommander
                    ? '진행 중'
                    : '대기'}
              </span>
            </div>
            <div className="rail-summary-val num">
              {activeCommander ? (
                <>
                  {activeCommander.name} · <CommanderCountdown commander={activeCommander} />
                </>
              ) : store.fortressGoldReserve > 0 ? (
                `요새 ${store.fortressGoldReserve.toLocaleString()} 골드`
              ) : (
                '수동 타이머 대기 중'
              )}
            </div>
          </button>

          <button
            type="button"
            className="rail-summary-row"
            onClick={() => {
              store.setReforgeSubTab('market');
              store.setActiveView('reforge');
            }}
          >
            <div className="rail-summary-head">
              <span>신성한 오브 시세</span>
              {store.marketRates.isLive && divineItem?.change24h != null ? (
                <span className="num" style={{ color: (divineItem?.change24h ?? 0) >= 0 ? 'var(--jade)' : '#f39595' }}>
                  {(divineItem?.change24h ?? 0) >= 0 ? '+' : ''}
                  {(divineItem?.change24h ?? 0).toFixed(1)}%
                </span>
              ) : (
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{store.marketRates.awaitingQuotes ? '집계 대기' : store.marketRates.isLive ? '등락 미확인' : '참고값'}</span>
              )}
            </div>
            <div className="rail-summary-val num">
              {store.marketRates.awaitingQuotes ? '환율 미집계' : store.marketRates.isLive
                ? `1 디바인 = ${divineItem?.priceEx ?? '-'} 엑잘`
                : `스냅샷 · ${divineItem?.priceEx ?? '—'} 엑잘`}
            </div>
          </button>
        </div>

        <div className="rail-footer">
          <div className="status-row" title={`게임 로그 ${store.logWatchActive ? '실시간 감시 중' : '대기'}`}>
            <span>
              <span className={`status-dot ${store.logWatchActive ? 'online' : 'standby'}`} />
              <span className="status-label">게임 로그</span>
            </span>
            <span className="num status-label">{store.logWatchActive ? '실시간' : '대기'}</span>
          </div>
          <div className="status-row" title={`서버 저장 ${store.squadUser ? '연결됨' : '로컬'}`}>
            <span>
              <span className={`status-dot ${store.squadUser ? 'online' : 'standby'}`} />
              <span className="status-label">서버 저장</span>
            </span>
            <span className="num status-label">
              {store.syncStatus === 'saved'
                ? '동기화됨'
                : store.syncStatus === 'syncing'
                  ? '저장 중'
                  : '로컬'}
            </span>
          </div>
          {agent.supported && agent.enabled && <AgentStatusRow agent={agent} />}
          <button
            type="button"
            className={`version-pill-row ${updater.hasVisibleUpdate ? 'has-update' : ''}`}
            aria-label={
              updater.hasVisibleUpdate && updater.checkResult
                ? `새 버전 v${updater.checkResult.latestVersion} 업데이트`
                : `현재 버전 v${updater.currentVersion} · 업데이트 확인`
            }
            title="클릭해 앱 업데이트 확인"
            onClick={() => updater.openModal(true)}
          >
            <span className="version-pill-left">
              <span className={`status-dot ${updater.hasVisibleUpdate ? 'gold' : 'online'}`} />
              <span className="num">v{updater.currentVersion}</span>
            </span>
            <span className="version-pill-tag">
              {updater.hasVisibleUpdate && updater.checkResult
                ? `v${updater.checkResult.latestVersion} 업데이트`
                : '업데이트 확인'}
            </span>
          </button>
          <div className="tos-note">약관 3.30.0 준수 · GGG 비제휴</div>
        </div>
      </aside>

      <header className="app-topbar">
        <div className="topbar-telemetry">
          <span className="telemetry-pill">
            <MapPin size={14} strokeWidth={1.8} style={{ color: 'var(--gold)' }} />
            <strong>{store.currentZone}</strong>
            {store.isInHideout && <span className="tag tag-jade">은신처</span>}
            {store.isDemoDataActive && <span className="tag tag-gold">예시 데이터</span>}
          </span>
          <span className="telemetry-divider" />
          <span className="telemetry-pill num">
            {store.logWatchActive || store.isDemoDataActive || store.currentZone !== '로그 감시 대기 중' ? (
              <ZoneElapsed enteredAt={store.zoneEnteredAt} />
            ) : (
              <span style={{ color: 'var(--text-muted)' }}>미연동</span>
            )}
          </span>

          {store.squadUser && store.datasets.length > 0 && (
            <>
              <span className="telemetry-divider" />
              <select
                className="select"
                style={{ height: 30, fontSize: 12.5 }}
                aria-label="내 데이터셋 전환"
                value={store.activeDatasetId}
                onChange={(e) => store.switchDataset(e.target.value)}
              >
                {store.datasets.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    데이터셋: {ds.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                data-popover-trigger
                aria-label="새 개인 데이터셋 만들기"
                aria-expanded={openPopover === 'dataset'}
                onClick={() => togglePopover('dataset')}
                title="새 개인 데이터셋 만들기"
              >
                <Plus size={13} />
              </button>
            </>
          )}
        </div>

        <div className="topbar-actions">
          {updater.hasVisibleUpdate && updater.checkResult && (
            <button
              type="button"
              className="topbar-btn update-pill-btn"
              aria-label={`새 버전 v${updater.checkResult.latestVersion} 업데이트 열기`}
              title="새 버전 업데이트 확인 및 설치"
              onClick={() => updater.openModal(false)}
            >
              <span className="status-dot gold" style={{ marginRight: 0 }} />
              <ArrowUpCircle size={13} style={{ color: 'var(--gold)' }} />
              <span className="num">v{updater.checkResult.latestVersion} 업데이트</span>
            </button>
          )}
          <button
            type="button"
            className={`topbar-btn-quiet ${store.aiDrawerOpen ? 'active' : ''}`}
            data-ai-drawer-trigger
            aria-label="AI 빌드 코치 드로어 열기 (Ctrl+L)"
            aria-expanded={store.aiDrawerOpen}
            title="AI 빌드 코치 드로어 (Ctrl+L)"
            onClick={() => {
              setOpenPopover(null);
              store.setAiDrawerOpen(!store.aiDrawerOpen);
            }}
          >
            <Sparkles size={13} style={{ color: 'var(--gold)' }} />
            <span>AI 코치</span>
          </button>

          <button
            type="button"
            className="topbar-btn-quiet"
            aria-label="빠른 검색 열기 (Ctrl+K)"
            title="빠른 검색 · 커맨드 팔레트 (Ctrl+K)"
            onClick={() => {
              setOpenPopover(null);
              setPaletteOpen(true);
            }}
          >
            <Search size={13} />
            <span>검색</span>
          </button>

          <span className="telemetry-divider" />

          {store.squadUser ? (
            <button
              type="button"
              className="topbar-btn-quiet"
              aria-label={`${store.squadUser.displayName} 로그아웃`}
              onClick={() => void store.logoutSquad()}
              title="클릭 시 로그아웃"
            >
              <span className="status-dot online" style={{ marginRight: 0 }} />
              <span>{store.squadUser.displayName}</span>
              <LogOut size={12} style={{ color: 'var(--text-muted)' }} />
            </button>
          ) : (
            <button
              type="button"
              className="topbar-btn-quiet"
              aria-label="로그인 · 저장"
              title="파티 서버 로그인 · 개인 데이터셋 저장"
              onClick={() => store.setAuthModalOpen(true)}
            >
              <User size={13} />
              <span>로그인 · 저장</span>
            </button>
          )}

          <span className="telemetry-divider" />

          <button
            type="button"
            className="topbar-btn-quiet"
            data-popover-trigger
            aria-label="연동"
            aria-expanded={openPopover === 'setup'}
            title="게임 로그 · 빌드 플래너 · 서버 연동 설정"
            onClick={() => togglePopover('setup')}
          >
            <SlidersHorizontal size={13} />
            <span>연동</span>
          </button>

          <button
            type="button"
            className="topbar-btn-quiet"
            data-popover-trigger
            aria-label="체험"
            aria-expanded={openPopover === 'sim'}
            title="로그 이벤트 체험 시뮬레이터"
            onClick={() => togglePopover('sim')}
          >
            <Play size={13} />
            <span>체험</span>
          </button>

          <button
            type="button"
            className="topbar-btn-quiet"
            aria-label="미니 오버레이"
            title="항상 위에 표시되는 미니 오버레이로 전환"
            onClick={() => void store.toggleCompactHud()}
          >
            <Minimize2 size={13} />
            <span>미니 오버레이</span>
          </button>

          {openPopover === 'dataset' && (
            <div className="popover-card" role="dialog" aria-label="새 데이터셋 만들기">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 13.5 }}>새 개인 데이터셋 만들기</strong>
                <button type="button" className="btn btn-sm btn-ghost" aria-label="닫기" onClick={closePopover}>
                  <X size={14} />
                </button>
              </div>
              <input
                className="input"
                placeholder="예: 2호기 쉐도우 침투자"
                value={datasetNameDraft}
                autoFocus
                aria-label="새 데이터셋 이름"
                onChange={(e) => setDatasetNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) submitNewDataset();
                }}
              />
              <button type="button" className="btn btn-primary btn-sm" onClick={submitNewDataset}>
                생성 및 저장
              </button>
            </div>
          )}

          {openPopover === 'setup' && (
            <div className="popover-card" role="dialog" aria-label="클라이언트 및 서버 연동 설정">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 14 }}>연동 설정 (약관 3.30.0 준수)</strong>
                <button type="button" className="btn btn-sm btn-ghost" aria-label="닫기" onClick={closePopover}>
                  <X size={14} />
                </button>
              </div>
              <label className="calc-field">
                게임 로그 파일 경로 (Client.txt)
                <input
                  className="input mono"
                  style={{ fontSize: 12 }}
                  value={store.clientLogPath}
                  placeholder="Client.txt 파일의 전체 경로"
                  onChange={(e) => store.setClientLogPath(e.target.value)}
                />
              </label>
              <label className="calc-field">
                공식 빌드 플래너 폴더 (BuildPlanner)
                <input
                  className="input mono"
                  style={{ fontSize: 12 }}
                  value={store.buildPlannerDir}
                  onChange={(e) => store.setBuildPlannerDir(e.target.value)}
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
              {agent.supported && (
                <div>
                  <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
                    <span>AI 에이전트 CLI 제어 (wl · 개발자용)</span>
                    <input
                      type="checkbox"
                      checked={agent.enabled}
                      onChange={(e) => agent.setEnabled(e.target.checked)}
                    />
                  </label>
                  <p style={{ margin: '4px 0 0', fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                    {!agent.enabled
                      ? '기본값 꺼짐 — 로컬 제어 포트를 열지 않습니다. Claude Code·Cursor 등 외부 에이전트를 연결할 때만 켜세요.'
                      : agent.error
                        ? `시작하지 못했습니다: ${agent.error}`
                        : agent.port === null
                          ? '시작하는 중입니다.'
                          : `이 PC 안에서만 접속됩니다 (127.0.0.1:${agent.port}). 에이전트는 이 앱만 조작하고 게임에는 입력을 보내지 않습니다.`}
                  </p>
                </div>
              )}
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${store.logWatchActive ? 'btn-jade-outline' : 'btn-primary'}`}
                  style={{ flex: 1 }}
                  onClick={() => void store.toggleLogWatcher()}
                >
                  {store.logWatchActive ? '로그 감시 중지' : '로그 감시 시작'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    closePopover();
                    store.setAuthModalOpen(true);
                  }}
                >
                  {store.squadUser ? <Cloud size={13} /> : <CloudOff size={13} />}
                  서버 설정
                </button>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                style={{ width: '100%' }}
                onClick={() => {
                  closePopover();
                  updater.openModal(false);
                  void updater.runManualCheck();
                }}
              >
                <ArrowUpCircle size={13} style={{ color: updater.hasVisibleUpdate ? 'var(--gold)' : undefined }} />
                {updater.hasVisibleUpdate && updater.checkResult
                  ? `업데이트 확인 · v${updater.checkResult.latestVersion} 사용 가능`
                  : `업데이트 확인 (현재 v${updater.currentVersion})`}
              </button>
              <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                클립보드 상시 감시는 GGG 3.30.0 정책에 따라 비활성화되어 있으며, 수동 버튼 클릭 1회당 1회만 읽습니다.
                This product isn&apos;t affiliated with or endorsed by Grinding Gear Games in any way.
              </p>
            </div>
          )}

          {openPopover === 'sim' && (
            <div className="popover-card" role="dialog" aria-label="체험 시뮬레이터">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 14 }}>기능 체험 · 예시 데이터</strong>
                <button type="button" className="btn btn-sm btn-ghost" aria-label="닫기" onClick={closePopover}>
                  <X size={14} />
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {store.isDemoDataActive ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-crimson-outline"
                    style={{ flex: 1 }}
                    onClick={() => {
                      store.clearDemoData();
                      closePopover();
                    }}
                  >
                    예시 데이터 비우기 (초기화)
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    style={{ flex: 1 }}
                    onClick={() => {
                      store.loadDemoData();
                      closePopover();
                    }}
                  >
                    예시 데이터로 화면 채워보기
                  </button>
                )}
              </div>
              <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                아래 버튼은 게임 로그(Client.txt) 감시 동작을 미리 체험하는 가상 이벤트입니다.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-jade-outline"
                  onClick={() => {
                    store.ingestLogLine('2026/12/12 15:01:10 12345 [INFO Client 1] : 해안 은신처에 입장했습니다.');
                    closePopover();
                  }}
                >
                  은신처 복귀 알림
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    store.ingestLogLine('2026/12/12 15:02:10 12345 [INFO Client 1] : 오리아스 사원 구역에 입장했습니다.');
                    closePopover();
                  }}
                >
                  5막 오리아스
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    store.ingestLogLine('2026/12/12 15:03:05 12345 [INFO Client 1] : 사바나 (15티어)에 입장했습니다.');
                    closePopover();
                  }}
                >
                  15티어 맵 입장
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    store.ingestLogLine('2026/12/12 15:04:00 12345 [INFO Client 1] : 오치님이 사망했습니다.');
                    store.setCampaignSubTab('deaths');
                    store.setActiveView('campaign');
                    closePopover();
                  }}
                >
                  사망 로그 감지
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    store.ingestLogLine('2026/12/12 15:05:00 12345 [INFO Client 1] : 세케마의 시련에 입장했습니다.');
                    store.setActiveView('cheatsheet');
                    closePopover();
                  }}
                >
                  세케마의 시련 입장
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    store.ingestClipboardItem(SAMPLE_CLIPBOARD_ITEMS[1].text);
                    store.setActiveView('reforge');
                    closePopover();
                  }}
                >
                  희귀 창 수동 감정 테스트
                </button>
              </div>
            </div>
          )}
        </div>
      </header>

      <main className="app-main" ref={mainRef}>
        {store.saveFailed && <p className="panel panel-body" role="alert">
          기기에 최근 변경 사항을 저장하지 못했습니다. 창을 닫기 전에 보관함에서 빌드 파일과 지도 장부를 내보내고 저장 공간을 확인하세요.
        </p>}
        <QuickStart store={store}/>
        {children}
      </main>

      <AuthModal store={store} />

      <AiConnectionModal store={store} />

      <UpdateModal updater={updater} />

      <AiCoachDrawer store={store} onJumpToTreeNode={onJumpToTreeNode} />

      <CommandPalette
        store={store}
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onJumpToTreeNode={onJumpToTreeNode}
      />

      <QuickCheatsheetModal
        store={store}
        open={quickCheatOpen}
        onClose={() => setQuickCheatOpen(false)}
      />

      {store.toastMessage && (
        <div className={`toast-banner ${store.toastMessage.tone}`} role="status" aria-live="polite">
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <Flame size={16} style={{ marginTop: 2, color: 'var(--gold)', flexShrink: 0 }} />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>{store.toastMessage.title}</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                {store.toastMessage.detail}
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={store.dismissToast} aria-label="알림 닫기">
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

function QuickStart({store}:{store:AppStore}) {
  const [open,setOpen]=useState(()=>{
    try { return !localStorage.getItem('wl.started.v1'); } catch { return true; }
  });
  const close=()=>{
    try { localStorage.setItem('wl.started.v1','1'); } catch { /* Dismiss for this session. */ }
    setOpen(false);
  };
  if(!open) return null;
  return <nav className="road-actions road-start" aria-label="처음 시작하기">
    <strong>무엇부터 할까요?</strong>
    <button className="btn btn-sm" onClick={()=>{store.setActiveView('ai');close()}}>새 캐릭터 · 스타터 비교</button>
    <button className="btn btn-sm" onClick={()=>{store.setBuildSubTab('guide');store.setActiveView('build');close()}}>가이드 따라가기</button>
    <button className="btn btn-sm" onClick={()=>{store.setActiveView('shop');close()}}>내 장비 개선</button>
    <span className="panel-hint">Ctrl / ⌘ + K 빠른 검색</span>
    <button className="btn btn-sm" onClick={close}>건너뛰기</button>
  </nav>;
}
