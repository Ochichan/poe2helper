import { useCallback, useContext, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import {
  ArrowUpCircle,
  Cloud,
  Compass,
  Filter,
  Flame,
  GitBranch,
  Hammer,
  HelpCircle,
  Layers,
  Link2,
  Lock,
  MapPin,
  Minimize2,
  NotebookText,
  PictureInPicture2,
  Plus,
  Search,
  Shield,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import type { AgentControl } from '../agent/useAgentControl';
import { useCraftOverlay } from '../store/craftOverlayContext';
import type { AppStore } from '../store/useAppStore';
import type { ViewId } from '../types/poe2';
import { useAppUpdater } from '../services/appUpdater';
import { isImeComposing } from '../utils/ime';
import { AgentStatusRow } from './AgentStatus';
import { AiCoachDrawer } from './AiCoachDrawer';
import { AiConnectionModal } from './AiConnectionModal';
import { AuthModal } from './AuthModal';
import { CommandPalette } from './CommandPalette';
import { CommanderCountdown, ZoneElapsed } from './LiveClock';
import { LinkCopyFallback } from './ManualCopy';
import { DraftContext } from '../store/aiDrafts';
import { OPEN_ONBOARDING_EVENT, ONBOARDING_COMPLETED_EVENT, completeOnboardingTask } from './onboardingGuides';
import { OnboardingModal, type OnboardingOutcome, shouldAutoOpenOnboarding } from './OnboardingModal';
import { QuickCheatsheetModal } from './QuickCheatsheetModal';
import { SettingsModal } from './SettingsModal';
import { GlobalFileDropZone, OPEN_UNIVERSAL_IMPORT_EVENT, UniversalImportModal } from './UniversalImportModal';
import { UpdateModal } from './UpdateModal';
import { useDismiss } from './useDismiss';

interface AppShellProps {
  store: AppStore;
  agent: AgentControl;
  onJumpToTreeNode?: (nodeId: string) => void;
  children: ReactNode;
}

const NAV_ITEMS: Array<{ id: ViewId; label: string; shortLabel: string; icon: typeof Swords }> = [
  { id: 'build', label: '내 빌드', shortLabel: '빌드', icon: GitBranch },
  { id: 'ai', label: 'AI 빌드 코치', shortLabel: 'AI', icon: Sparkles },
  { id: 'shop', label: '장비 쇼핑', shortLabel: '쇼핑', icon: ShoppingBag },
  { id: 'reforge', label: '감정 · 제작 · 시세', shortLabel: '감정', icon: Hammer },
  { id: 'regex', label: '필터 · 상점 검색어', shortLabel: '필터', icon: Filter },
  { id: 'cheatsheet', label: '공략 치트시트', shortLabel: '공략', icon: NotebookText },
  { id: 'campaign', label: '캠페인 · 맵핑 · 사망', shortLabel: '진행', icon: Compass },
  { id: 'command', label: '지휘관 · 거래 장부', shortLabel: '거래', icon: Swords },
  { id: 'squad', label: '커뮤니티 · 파티', shortLabel: '파티', icon: Users },
];

function navigateTabs(event: ReactKeyboardEvent<HTMLDivElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isImeComposing(event)) return;
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const tab = event.target;
  if (!(tab instanceof HTMLButtonElement) || tab.getAttribute('role') !== 'tab') return;
  const list = tab.closest('[role="tablist"]');
  if (!list || list.getAttribute('aria-orientation') === 'vertical') return;
  const tabs = Array.from(list.querySelectorAll<HTMLButtonElement>('button[role="tab"]:enabled'))
    .filter(item => item.closest('[role="tablist"]') === list && item.getAttribute('aria-disabled') !== 'true' && item.getClientRects().length);
  const index = tabs.indexOf(tab);
  if (index < 0) return;
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
    : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  event.preventDefault();
  tabs[next].focus();
  if (tabs[next] !== tab) tabs[next].click();
}

export function AppShell({ store, agent, onJumpToTreeNode, children }: AppShellProps) {
  const [openPopover, setOpenPopover] = useState<'dataset' | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickCheatOpen, setQuickCheatOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importInitialText, setImportInitialText] = useState('');
  const [importInitialError, setImportInitialError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(() => shouldAutoOpenOnboarding());
  const [quickStartDismissed, setQuickStartDismissed] = useState<boolean>(() => {
    try {
      return Boolean(localStorage.getItem('wl.started.v1')) || Boolean(localStorage.getItem('wl.onboarded.v1'));
    } catch {
      return false;
    }
  });
  const [datasetNameDraft, setDatasetNameDraft] = useState('');
  const [creatingDataset, setCreatingDataset] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);
  const drafts = useContext(DraftContext);
  const craftOverlay = useCraftOverlay();
  const updater = useAppUpdater();
  const { setAuthModalOpen, setAiConnectionModalOpen } = store;
  const { closeModal: closeUpdateModal } = updater;
  const togglePopover = useCallback((id: 'dataset') => setOpenPopover((prev) => (prev === id ? null : id)), []);
  const closePopover = useCallback(() => setOpenPopover(null), []);
  const closeShellModals = useCallback(() => {
    setOpenPopover(null);
    setPaletteOpen(false);
    setQuickCheatOpen(false);
    setSettingsOpen(false);
    setOnboardingOpen(false);
    setImportModalOpen(false);
    setAuthModalOpen(false);
    setAiConnectionModalOpen(false);
    closeUpdateModal();
  }, [setAuthModalOpen, setAiConnectionModalOpen, closeUpdateModal]);
  const openImportModal = useCallback(
    (text = '', error: string | null = null) => {
      closeShellModals();
      setImportInitialText(text);
      setImportInitialError(error);
      setImportModalOpen(true);
    },
    [closeShellModals],
  );
  const closeImportModal = useCallback(() => {
    setImportModalOpen(false);
    setImportInitialText('');
    setImportInitialError(null);
  }, []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const closeQuickCheat = useCallback(() => setQuickCheatOpen(false), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const openSettings = useCallback(() => {
    closeShellModals();
    setSettingsOpen(true);
  }, [closeShellModals]);
  const openOnboarding = useCallback(() => {
    closeShellModals();
    setOnboardingOpen(true);
  }, [closeShellModals]);
  useDismiss(openPopover !== null, closePopover, '.popover-card, [data-popover-trigger]', { respectModal: true });

  const dismissQuickStart = useCallback(() => {
    try {
      localStorage.setItem('wl.started.v1', '1');
    } catch {
      /* Dismiss for this session. */
    }
    setQuickStartDismissed(true);
  }, []);

  useEffect(() => {
    window.addEventListener(OPEN_ONBOARDING_EVENT, openOnboarding);
    window.addEventListener(ONBOARDING_COMPLETED_EVENT, dismissQuickStart);
    window.addEventListener('wl:close-shell-modals', closeShellModals);
    return () => {
      window.removeEventListener(OPEN_ONBOARDING_EVENT, openOnboarding);
      window.removeEventListener(ONBOARDING_COMPLETED_EVENT, dismissQuickStart);
      window.removeEventListener('wl:close-shell-modals', closeShellModals);
    };
  }, [openOnboarding, dismissQuickStart, closeShellModals]);

  const closeOnboarding = useCallback((outcome: OnboardingOutcome) => {
    setOnboardingOpen(false);
    if (outcome === 'completed') dismissQuickStart();
  }, [dismissQuickStart]);

  useEffect(() => {
    const onOpenImport = (ev: Event) => {
      const detail = (ev as CustomEvent<{ text?: string; error?: string | null }>).detail;
      openImportModal(detail?.text ?? '', detail?.error ?? null);
    };
    window.addEventListener(OPEN_UNIVERSAL_IMPORT_EVENT, onOpenImport);
    return () => window.removeEventListener(OPEN_UNIVERSAL_IMPORT_EVENT, onOpenImport);
  }, [openImportModal]);

  useEffect(() => {
    if (!store.isDemoDataActive && store.savedBuilds.length > 0 && !quickStartDismissed) {
      dismissQuickStart();
    }
  }, [store.savedBuilds.length, quickStartDismissed, store.isDemoDataActive]);

  const uiMode = store.displayPrefs?.uiMode ?? 'simple';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeComposing(e) || e.repeat) return;

      const isCtrlK = !e.shiftKey && (e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyK' || e.key.toLowerCase() === 'k');
      const isQuestion =
        !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '?' || (e.shiftKey && e.code === 'Slash'));
      const isAiDrawerShortcut =
        !e.shiftKey &&
        (store.isDesktop
          ? (e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyL' || e.key.toLowerCase() === 'l')
          : e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyL' || e.key.toLowerCase() === 'l'));
      if (isCtrlK && paletteOpen) {
        e.preventDefault();
        setPaletteOpen(false);
        return;
      }
      if (isQuestion && quickCheatOpen) {
        e.preventDefault();
        setQuickCheatOpen(false);
        return;
      }

      if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) {
        return;
      }
      if (isAiDrawerShortcut && store.aiDrawerOpen && store.activeView !== 'ai') {
        e.preventDefault();
        store.setAiDrawerOpen(false);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      const isEditable =
        tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target as HTMLElement | null)?.isContentEditable;
      if (isQuestion) {
        if (!isEditable) {
          e.preventDefault();
          closeShellModals();
          setQuickCheatOpen((v) => !v);
        }
        return;
      }
      if (e.shiftKey) return;
      if (isCtrlK) {
        e.preventDefault();
        closeShellModals();
        setPaletteOpen((v) => !v);
      } else if (!isEditable && isAiDrawerShortcut) {
        e.preventDefault();
        setOpenPopover(null);
        setPaletteOpen(false);
        if (store.activeView !== 'ai') {
          store.setAiDrawerOpen(!store.aiDrawerOpen);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [store, paletteOpen, quickCheatOpen, closeShellModals]);

  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
  }, [store.activeView]);

  const submitNewDataset = async () => {
    const name = datasetNameDraft.trim();
    if (!name || creatingDataset) return;
    setCreatingDataset(true);
    try {
      const ok = await store.createNewDataset(name);
      if (ok) {
        setDatasetNameDraft('');
        closePopover();
      }
    } finally {
      setCreatingDataset(false);
    }
  };

  const saveStatus = store.saveFailed ? '저장 실패' : store.syncStatus === 'error' ? '동기화 실패'
    : store.syncStatus === 'saved' ? '동기화됨' : store.syncStatus === 'syncing' ? '저장 중'
    : store.squadToken && !store.squadUser ? '오프라인' : '내 PC';
  const activeCommander = store.commanders.find((c) => c.status === 'active');
  const divineItem = store.marketRates.items.find((i) => i.id === 'divine');

  return (
    <div
      className="app-shell"
      onKeyDown={navigateTabs}
      data-view={store.activeView}
      data-font-scale={store.displayPrefs.fontScale}
      data-density={store.displayPrefs.density}
      data-ui-mode={uiMode}
    >
      <aside className="app-rail">
        <div className="brand-header">
          <div className="brand-emblem" aria-hidden="true">
            <Shield size={16} strokeWidth={1.85} />
          </div>
          <div className="brand-text">
            <span className="brand-title">레이클라스트 수첩</span>
            <span className="brand-sub">PoE 2 정복자 1.0</span>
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
                  <span className="nav-label-short" aria-hidden="true">{item.shortLabel}</span>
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
              {store.goldStats.readyCount > 0 ? (
                <span style={{ color: 'var(--jade)' }}>보상 수령 대기 중</span>
              ) : activeCommander ? (
                <>
                  {activeCommander.name} · <CommanderCountdown commander={activeCommander} />
                </>
              ) : store.fortressGoldReserve > 0 ? (
                `요새 ${store.fortressGoldReserve.toLocaleString()} 골드`
              ) : (
                '파견 타이머 대기 중'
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
              <span>디바인 시세</span>
              {store.marketRates.isLive && divineItem?.change24h != null ? (
                <span className="num" style={{ color: (divineItem?.change24h ?? 0) >= 0 ? 'var(--jade)' : '#f39595' }}>
                  {(divineItem?.change24h ?? 0) >= 0 ? '+' : ''}
                  {(divineItem?.change24h ?? 0).toFixed(1)}%
                </span>
              ) : (
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {store.marketRates.awaitingQuotes ? '집계 대기' : store.marketRates.isLive ? '시세 연동' : '참고값'}
                </span>
              )}
            </div>
            <div className="rail-summary-val num">
              {store.marketRates.awaitingQuotes
                ? '환율 미집계'
                : store.marketRates.isLive
                  ? `1 디바인 = ${divineItem?.priceEx ?? '-'} 엑잘`
                  : `참고 · ${divineItem?.priceEx ?? '—'} 엑잘`}
            </div>
          </button>
        </div>

        <div className="rail-footer">
          <button
            type="button"
            className="status-row status-row-btn"
            title={
              store.isDesktop
                ? store.logWatchActive
                  ? '게임 자동 연동 켜짐 · 클릭해 설정 열기'
                  : '게임 자동 연동 대기 · 클릭해 연동 설정'
                : '화면·단축키 설정 열기 (게임 자동 연동은 데스크톱 앱 지원)'
            }
            onClick={() => openSettings()}
          >
            <span className="status-row-left">
              <span className={`status-dot ${store.logWatchActive ? 'online' : 'standby'}`} />
              <Link2 size={13} className="status-icon-compact" aria-hidden="true" />
              <span className="status-label">{store.isDesktop ? '게임 연동' : '웹 모드'}</span>
            </span>
            <span className="num status-label">{store.isDesktop ? (store.logWatchActive ? '연결됨' : '대기') : '설정'}</span>
            <span className="sr-only">{store.isDesktop ? '게임 연동 설정 열기' : '화면 설정 열기'}</span>
          </button>
          <button
            type="button"
            className="status-row status-row-btn"
            title={store.saveFailed ? '기기에 저장하지 못했습니다. 보관함에서 파일로 백업하세요.' : `저장 상태 ${saveStatus} · 계정 관리 열기`}
            onClick={() => {
              closeShellModals();
              if (store.saveFailed) {
                store.setBuildSubTab('vault');
                store.setActiveView('build');
                mainRef.current?.scrollTo(0, 0);
                return;
              }
              store.setAuthModalOpen(true);
            }}
          >
            <span className="status-row-left">
              <span
                className={`status-dot ${
                  store.saveFailed || store.syncStatus === 'error'
                    ? 'crimson'
                    : store.squadUser
                      ? 'online'
                      : store.squadToken
                        ? 'gold'
                        : 'standby'
                }`}
              />
              <Cloud size={13} className="status-icon-compact" aria-hidden="true" />
              <span className="status-label">저장 상태</span>
            </span>
            <span className="num status-label" style={store.saveFailed || store.syncStatus === 'error' ? { color: 'var(--crimson)' } : undefined}>
              {saveStatus}
            </span>
            <span className="sr-only">{store.saveFailed ? '보관함 백업 열기' : '계정 관리 열기'}</span>
          </button>
          {agent.supported && agent.enabled && <AgentStatusRow agent={agent} />}
          <button
            type="button"
            className={`version-pill-row ${updater.hasVisibleUpdate ? 'has-update' : ''}`}
            title={store.isDesktop ? '클릭해 앱 업데이트 확인' : '현재 버전 · 데스크톱 앱 다운로드 안내'}
            onClick={() => {
              closeShellModals();
              updater.openModal(store.isDesktop);
            }}
          >
            <span className="version-pill-left">
              <span className={`status-dot ${updater.hasVisibleUpdate ? 'gold' : 'online'}`} />
              <span className="num">v{updater.currentVersion}</span>
            </span>
            <span className="version-pill-tag">
              {updater.hasVisibleUpdate && updater.checkResult
                ? `v${updater.checkResult.latestVersion} 업데이트`
                : store.isDesktop
                  ? '업데이트'
                  : '앱 안내'}
            </span>
          </button>
          <div className="tos-note">안전한 읽기 전용 도우미 · GGG 비제휴</div>
        </div>
      </aside>

      <header className="app-topbar">
        <div className="topbar-telemetry">
          <button
            type="button"
            className="telemetry-pill telemetry-pill-btn"
            title={
              store.isDesktop
                ? store.logWatchActive
                  ? '게임 자동 연동 켜짐 · 클릭해 연동 설정 열기'
                  : '클릭해 게임 자동 연동(Client.txt) 설정 열기'
                : '클릭해 화면 · 단축키 · 데스크톱 연동 설정 열기'
            }
            onClick={() => openSettings()}
          >
            <MapPin size={14} strokeWidth={1.8} style={{ color: 'var(--gold)' }} />
            <strong>
              {store.currentZone === '로그 감시 대기 중'
                ? store.isDesktop
                  ? '게임 미연동'
                  : '웹 모드'
                : store.currentZone}
            </strong>
            {store.isInHideout && <span className="tag tag-jade">은신처</span>}
          </button>
          {store.isDemoDataActive && (
            <button
              type="button"
              className="tag tag-gold topbar-demo-badge"
              style={{ cursor: 'pointer', border: '1px solid var(--gold-border)' }}
              title="클릭해 예시 데이터 체험 종료 및 원래 상태 복원"
              onClick={() => store.clearDemoData()}
            >
              예시 데이터 · 종료
            </button>
          )}
          {(store.logWatchActive || store.isDemoDataActive || store.currentZone !== '로그 감시 대기 중') && (
            <>
              <span className="telemetry-divider" />
              <span className="telemetry-pill num">
                <ZoneElapsed enteredAt={store.zoneEnteredAt} />
              </span>
            </>
          )}

          {store.squadUser && store.datasets.length > 0 && (
            <>
              <span className="telemetry-divider" />
              <div className="topbar-dataset-wrap">
                <select
                  className="select"
                  style={{ height: 30, fontSize: 12.5 }}
                  aria-label="내 프로필 전환"
                  value={store.activeDatasetId}
                  onChange={(e) => store.switchDataset(e.target.value)}
                >
                  {store.datasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      프로필: {ds.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  data-popover-trigger
                  aria-label="새 프로필 만들기"
                  aria-expanded={openPopover === 'dataset'}
                  onClick={() => togglePopover('dataset')}
                  title="새 프로필 만들기"
                >
                  <Plus size={13} />
                </button>
                {openPopover === 'dataset' && (
                  <div className="popover-card popover-card-left" role="dialog" aria-label="새 프로필 만들기">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13.5 }}>새 프로필 만들기</strong>
                      <button type="button" className="btn btn-sm btn-ghost" aria-label="닫기" onClick={closePopover}>
                        <X size={14} />
                      </button>
                    </div>
                    <input
                      className="input"
                      placeholder="예: 2호기 쉐도우 침투자"
                      value={datasetNameDraft}
                      disabled={creatingDataset}
                      autoFocus
                      aria-label="새 프로필 이름"
                      onChange={(e) => setDatasetNameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isImeComposing(e)) void submitNewDataset();
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={creatingDataset || !datasetNameDraft.trim()}
                      onClick={() => void submitNewDataset()}
                    >
                      {creatingDataset ? '생성 중…' : '생성 및 저장'}
                    </button>
                  </div>
                )}
              </div>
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
              onClick={() => {
                closeShellModals();
                updater.openModal(false);
              }}
            >
              <span className="status-dot gold" style={{ marginRight: 0 }} />
              <ArrowUpCircle size={13} style={{ color: 'var(--gold)' }} />
              <span className="num update-pill-version">v{updater.checkResult.latestVersion}</span>
            </button>
          )}

          <button
            type="button"
            className="topbar-btn topbar-import-btn"
            aria-label="빌드 가져오기 · 파일 또는 코드"
            title={
              store.isDesktop
                ? 'Mobalytics · Maxroll · poe.ninja · pobb.in 링크 또는 .build · PoB2 파일 끌어넣기'
                : '.build · .filter 파일, PoB2 코드, 가이드 본문(Ctrl+A) 가져오기 (외부 URL은 파티 로그인 또는 데스크톱 앱)'
            }
            onClick={() => openImportModal()}
          >
            <Upload size={13} />
            <span>빌드 가져오기</span>
          </button>

          <button
            type="button"
            className={`topbar-btn-quiet keep-label topbar-mode-btn ${uiMode === 'expert' ? 'active' : ''}`}
            aria-label={uiMode === 'simple' ? '간편 모드 사용 중 · 전문가 모드로 전환' : '전문가 모드 사용 중 · 간편 모드로 전환'}
            title="간편 모드(핵심만 보기)와 전문가 모드(PoB2 전체 도구)를 전환합니다"
            onClick={() => {
              const nextMode = uiMode === 'simple' ? 'expert' : 'simple';
              store.updateDisplayPrefs({ uiMode: nextMode });
              store.pushToast(
                nextMode === 'expert' ? 'gold' : 'jade',
                nextMode === 'expert' ? '전문가 모드로 전환' : '간편 모드로 전환',
                nextMode === 'expert'
                  ? '상세 수식표, 고급 제작 시뮬레이터, 필터 코드 편집이 표시됩니다.'
                  : '복잡한 수식·고급 옵션을 숨기고 핵심 기능만 깔끔하게 보여줍니다.',
              );
            }}
          >
            <Layers size={13} />
            <span>{uiMode === 'simple' ? '간편' : '전문가'}</span>
          </button>

          <button
            type="button"
            className="topbar-btn-quiet"
            aria-label="퀵 치트시트 열기 (?)"
            title="보스 최대 생존 · 단축키 · 제작 퀵 치트시트 (?)"
            onClick={() => {
              closeShellModals();
              setQuickCheatOpen(true);
            }}
          >
            <HelpCircle size={13} />
            <span>퀵 치트시트</span>
          </button>

          <button
            type="button"
            className="topbar-btn-quiet"
            aria-label="빠른 검색 열기 (Ctrl+K)"
            title="빠른 검색 (Ctrl / ⌘ + K)"
            onClick={() => {
              closeShellModals();
              setPaletteOpen(true);
            }}
          >
            <Search size={13} />
            <span>검색</span>
          </button>

          {store.activeView !== 'ai' && (
            <button
              type="button"
              className={`topbar-btn-quiet ${store.aiDrawerOpen ? 'active' : ''}`}
              data-ai-drawer-trigger
              aria-label={`AI 코치 옆창 ${store.aiDrawerOpen ? '닫기' : '열기'} (${store.isDesktop ? 'Ctrl' : 'Alt'}+L)`}
              aria-expanded={store.aiDrawerOpen}
              title={store.isDesktop ? 'AI 빌드 코치 옆창 (Ctrl / ⌘ + L)' : 'AI 빌드 코치 옆창 (Alt + L)'}
              onClick={() => {
                setOpenPopover(null);
                store.setAiDrawerOpen(!store.aiDrawerOpen);
              }}
            >
              <Sparkles size={13} style={{ color: 'var(--gold)' }} />
              <span>AI 코치</span>
            </button>
          )}

          <span className="telemetry-divider" />

          {store.squadUser ? (
            <button
              type="button"
              className="topbar-btn-quiet"
              aria-label={`${store.squadUser.displayName} 계정 관리`}
              onClick={() => {
                closeShellModals();
                setImportModalOpen(false);
                store.setAuthModalOpen(true);
              }}
              title="클릭해 계정 · 동기화 상태 확인 및 로그아웃"
            >
              <span className="status-dot online" style={{ marginRight: 0 }} />
              <User size={13} />
              <span>{store.squadUser.displayName}</span>
            </button>
          ) : (
            <button
              type="button"
              className="topbar-btn-quiet"
              aria-label={store.squadToken ? '동기화 오프라인 · 계정 다시 연결' : '파티 · 동기화 계정 열기'}
              title={
                store.squadToken
                  ? '저장된 로그인 세션이 오프라인 상태입니다 · 클릭해 재연결 또는 초기화'
                  : '파티 공유 및 기기 간 동기화 (선택)'
              }
              onClick={() => {
                closeShellModals();
                setImportModalOpen(false);
                store.setAuthModalOpen(true);
              }}
            >
              {store.squadToken && <span className="status-dot gold" style={{ marginRight: 0 }} />}
              <User size={13} />
              <span>{store.squadToken ? '동기화 오프라인' : '파티 · 동기화'}</span>
            </button>
          )}

          <button
            type="button"
            className="topbar-btn-quiet"
            aria-label="설정 및 게임 연동"
            title="화면 모드 · 글꼴 · 게임 자동 연동 · 단축키 설정"
            onClick={() => openSettings()}
          >
            <SlidersHorizontal size={13} />
            <span>설정</span>
          </button>

          {store.isDesktop && (
            <>
              <button
                type="button"
                className={`topbar-btn-quiet ${craftOverlay.status.visible ? 'active' : ''}`}
                disabled={craftOverlay.busy}
                aria-label={craftOverlay.status.visible ? '제작 오버레이 숨기기' : '제작 오버레이 열기'}
                aria-pressed={craftOverlay.status.visible}
                title={
                  craftOverlay.status.globalShortcutsEnabled && !craftOverlay.status.shortcutError
                    ? `투명 제작 가이드 오버레이 (${craftOverlay.status.toggleShortcut})`
                    : '게임 위에 띄우는 투명 제작 가이드 오버레이 (Windows·macOS)'
                }
                onClick={() => void craftOverlay.toggle()}
              >
                {craftOverlay.status.visible && <span className="status-dot online" style={{ marginRight: 0 }} />}
                <PictureInPicture2 size={13} />
                <span>제작 오버레이</span>
              </button>
              {craftOverlay.status.visible && craftOverlay.status.clickThrough && (
                <button
                  type="button"
                  className="topbar-btn update-pill-btn topbar-unlock-btn"
                  disabled={craftOverlay.busy}
                  aria-label="제작 오버레이 클릭 통과 해제"
                  title="클릭 통과를 해제해 오버레이 버튼과 붙여넣기를 다시 조작할 수 있게 합니다"
                  onClick={() => void craftOverlay.updateConfig({ clickThrough: false })}
                >
                  <Lock size={13} style={{ color: 'var(--gold)' }} />
                  <span>클릭 통과 해제</span>
                </button>
              )}
              <button
                type="button"
                className="topbar-btn-quiet"
                aria-label="미니 창 (HUD) 전환"
                title="항상 위에 표시되는 미니 창(HUD)으로 전환"
                onClick={() => void store.toggleCompactHud()}
              >
                <Minimize2 size={13} />
                <span>미니 창</span>
              </button>
            </>
          )}
        </div>
      </header>

      <main className="app-main" ref={mainRef}>
        {store.isDemoDataActive && (
          <div
            className="panel panel-body"
            role="status"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
              marginBottom: 12,
              borderColor: 'var(--gold-border)',
              background: 'rgba(212, 168, 83, 0.08)',
              padding: '10px 14px',
            }}
          >
            <span style={{ fontSize: 12.5, color: 'var(--gold-bright)' }}>
              <strong>예시 캐릭터 체험 중</strong> · 연습한 빌드만 따로 저장할 수 있습니다. 체험을 종료하면 이전 작업을 복원합니다.
            </span>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => {
              if (!store.canCreateBuildInVault()) {
                store.pushToast('gold', '보관함 공간이 부족합니다', '보관함에서 연습 빌드를 .wlp2 파일로 저장한 뒤 체험을 종료하세요.');
                return;
              }
              const sample = store.pob2State;
              store.clearDemoData();
              if (store.createBlankBuildInVault(sample.buildName, sample)) {
                completeOnboardingTask('sample');
                store.setActiveView('build');
                store.setBuildSubTab('vault');
              }
            }}>연습 빌드만 내 보관함에 저장</button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => store.clearDemoData()}
            >
              체험 종료하고 원래 상태 복원
            </button>
          </div>
        )}
        {store.saveFailed && (
          <div
            className="panel panel-body"
            role="alert"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
              marginBottom: 12,
              borderColor: 'var(--crimson-border)',
              background: 'var(--crimson-dim)',
              color: '#ffd3d3',
              padding: '10px 14px',
            }}
          >
            <span style={{ fontSize: 12.5 }}>
              <strong>저장 공간 경고</strong> — 기기에 최근 변경 사항을 저장하지 못했습니다. 창을 닫기 전에 빌드 보관함에서 내보내기하고 브라우저 저장 공간을 확인하세요.
            </span>
            <button
              type="button"
              className="btn btn-sm btn-crimson-outline"
              onClick={() => {
                store.setBuildSubTab('vault');
                store.setActiveView('build');
              }}
            >
              빌드 보관함 백업 열기
            </button>
          </div>
        )}
        {!quickStartDismissed && !onboardingOpen && !store.activePublicShare && !store.isDemoDataActive && store.activeView === 'build' && (
          <QuickStart
            store={store}
            onOpenImport={openImportModal}
            onResume={openOnboarding}
            onDismiss={dismissQuickStart}
          />
        )}
        {children}
      </main>

      <LinkCopyFallback />
      <GlobalFileDropZone store={store} />

      <UniversalImportModal
        store={store}
        open={importModalOpen}
        initialText={importInitialText}
        initialError={importInitialError}
        onClose={closeImportModal}
      />

      <OnboardingModal
        store={store}
        open={onboardingOpen}
        onClose={closeOnboarding}
        onOpenImport={openImportModal}
      />

      <SettingsModal
        store={store}
        agent={agent}
        updater={updater}
        open={settingsOpen}
        onClose={closeSettings}
        onOpenOnboarding={openOnboarding}
      />

      <AuthModal store={store} />

      <AiConnectionModal store={store} />

      <UpdateModal updater={updater} hasUnsentDrafts={drafts?.hasText() ?? false} />

      <AiCoachDrawer store={store} onJumpToTreeNode={onJumpToTreeNode} />

      <CommandPalette
        store={store}
        open={paletteOpen}
        onClose={closePalette}
        onJumpToTreeNode={onJumpToTreeNode}
        onOpenImport={openImportModal}
        onOpenSettings={openSettings}
      />

      <QuickCheatsheetModal
        store={store}
        open={quickCheatOpen}
        onClose={closeQuickCheat}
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

function QuickStart({
  store,
  onOpenImport,
  onResume,
  onDismiss,
}: {
  store: AppStore;
  onOpenImport: () => void;
  onResume: () => void;
  onDismiss: () => void;
}) {
  return (
    <nav className="road-actions road-start" aria-label="처음 시작하기">
      <button type="button" className="btn btn-sm" onClick={onResume}>처음 할 일 찾기</button>
      <button
        type="button"
        className="btn btn-sm btn-primary"
        onClick={() => {
          onOpenImport();
        }}
      >
        <Upload size={12} />
        빌드 가져오기
      </button>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          store.setActiveView('ai');
        }}
      >
        AI에게 빌드 물어보기
      </button>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          store.setBuildSubTab('guide');
          store.setActiveView('build');
        }}
      >
        가이드 따라가기
      </button>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          store.setActiveView('shop');
        }}
      >
        내 장비 개선
      </button>

      <button type="button" className="btn btn-sm btn-ghost" onClick={onDismiss}>
        시작 메뉴 숨기기
      </button>
    </nav>
  );
}
