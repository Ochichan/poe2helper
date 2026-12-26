import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Check,
  Cloud,
  CloudOff,
  Compass,
  FolderOpen,
  FolderSearch,
  Keyboard,
  Lock,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { AgentControl } from '../agent/useAgentControl';
import { SAMPLE_CLIPBOARD_ITEMS } from '../data/reforgeData';
import {
  APP_SHORTCUTS_CHANGED_EVENT,
  DEFAULT_APP_SHORTCUT_CONFIG,
  loadAppShortcutConfig,
  saveAppShortcutConfig,
  SHORTCUT_ACTION_LABELS_KO,
  type AppShortcutAction,
  type AppShortcutConfig,
} from '../services/appShortcutManager';
import {
  OVERLAY_SHORTCUT_PRESETS,
  overlayShortcutUsesAlt,
  validateOverlayShortcutInput,
} from '../services/craftOverlaySync';
import { useCraftOverlay } from '../store/craftOverlayContext';
import type { AppUpdaterController } from '../services/appUpdater';
import {
  buildPlannerDirExists,
  chooseBuildPlannerDir,
  detectBuildPlannerDir,
  detectClientLogPath,
  isMacPlatform,
  isTauriRuntime,
  openBuildPlannerDir,
} from '../services/nativeBridge';
import { getOnboardingStatus } from './onboardingGuides';
import type { AppStore } from '../store/useAppStore';
import type { DisplayPreferences } from '../types/pob2';
import { useDismiss } from './useDismiss';
import { useModalFocus } from './useModalFocus';

interface SettingsModalProps {
  store: AppStore;
  agent: AgentControl;
  updater: AppUpdaterController;
  open: boolean;
  onClose: () => void;
  onOpenOnboarding: () => void;
}

const WINDOWS_LOG_PRESETS = [
  {
    label: 'Steam 기본',
    path: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
  },
  {
    label: '카카오게임즈',
    path: 'C:\\Daum Games\\Path of Exile 2\\logs\\Client.txt',
  },
  {
    label: 'GGG 공식',
    path: 'C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt',
  },
];

const CTRL_ALT_SHORTCUT_BINDINGS: Record<AppShortcutAction, string> = {
  focus_appraisal: 'Ctrl+Alt+A',
  focus_craft_guide: 'Ctrl+Alt+R',
  toggle_compact_hud: 'Ctrl+Alt+H',
  open_cheatsheet: 'Ctrl+Alt+C',
  focus_map_ledger: 'Ctrl+Alt+M',
};

function bindingsMatch(
  a: Record<AppShortcutAction, string>,
  b: Record<AppShortcutAction, string>,
): boolean {
  return (Object.keys(b) as AppShortcutAction[]).every(
    (k) => (a[k] ?? '').toLowerCase() === b[k].toLowerCase(),
  );
}

let lastDemoLogMs = 0;

function nextMonotonicLogTimestamp(floorMs = 0): string {
  const ms = Math.max(Date.now(), floorMs + 1000, lastDemoLogMs + 1000);
  lastDemoLogMs = ms;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function SettingsModal({
  store,
  agent,
  updater,
  open,
  onClose,
  onOpenOnboarding,
}: SettingsModalProps) {
  const [detecting, setDetecting] = useState(false);
  const [plannerCheck, setPlannerCheck] = useState<{
    path: string;
    status: 'unchecked' | 'checking' | 'confirmed' | 'missing';
  }>({ path: '', status: 'unchecked' });
  const [shortcutCfg, setShortcutCfg] = useState<AppShortcutConfig>(() => loadAppShortcutConfig());
  const craftOverlay = useCraftOverlay();
  const [overlayToggleDraft, setOverlayToggleDraft] = useState(craftOverlay.status.toggleShortcut);
  const [overlayClickDraft, setOverlayClickDraft] = useState(craftOverlay.status.clickThroughShortcut);
  const [overlayOpacityDraft, setOverlayOpacityDraft] = useState(Math.round(craftOverlay.status.opacity * 100));
  const [overlayShortcutLocalError, setOverlayShortcutLocalError] = useState<string | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const prevOpenRef = useRef(open);
  const isDesktop = isTauriRuntime();
  const isMac = isMacPlatform();
  const prefs = store.displayPrefs;
  const uiMode = prefs.uiMode ?? 'simple';
  const onboardingStatus = getOnboardingStatus();
  const cleanPlannerDir = store.buildPlannerDir.trim();
  const plannerStatus = plannerCheck.path === cleanPlannerDir ? plannerCheck.status : 'unchecked';
  const receivedLiveZone =
    store.logWatchActive &&
    !store.isDemoDataActive &&
    Boolean(store.receivedLogZone);

  useDismiss(open, onClose, null);
  useModalFocus(open, modalRef);

  useEffect(() => {
    const justOpened = !prevOpenRef.current && open;
    prevOpenRef.current = open;
    if (justOpened) {
      setShortcutCfg(loadAppShortcutConfig());
      setOverlayToggleDraft(craftOverlay.status.toggleShortcut);
      setOverlayClickDraft(craftOverlay.status.clickThroughShortcut);
      setOverlayOpacityDraft(Math.round(craftOverlay.status.opacity * 100));
      setOverlayShortcutLocalError(null);
      craftOverlay.clearError();
      const plannerPath = store.buildPlannerDir.trim();
      if (isDesktop && plannerPath) {
        setPlannerCheck({ path: plannerPath, status: 'checking' });
        void buildPlannerDirExists(plannerPath).then((exists) => {
          setPlannerCheck({ path: plannerPath, status: exists ? 'confirmed' : 'missing' });
        });
      }
    }
  }, [
    open,
    store.buildPlannerDir,
    isDesktop,
    craftOverlay.status.toggleShortcut,
    craftOverlay.status.clickThroughShortcut,
    craftOverlay.status.opacity,
    craftOverlay.clearError,
  ]);

  useEffect(() => {
    setOverlayToggleDraft(craftOverlay.status.toggleShortcut);
    setOverlayClickDraft(craftOverlay.status.clickThroughShortcut);
  }, [craftOverlay.status.toggleShortcut, craftOverlay.status.clickThroughShortcut]);

  useEffect(() => {
    setOverlayOpacityDraft(Math.round(craftOverlay.status.opacity * 100));
  }, [craftOverlay.status.opacity]);

  useEffect(() => {
    const sync = () => setShortcutCfg(loadAppShortcutConfig());
    window.addEventListener(APP_SHORTCUTS_CHANGED_EVENT, sync);
    return () => window.removeEventListener(APP_SHORTCUTS_CHANGED_EVENT, sync);
  }, []);

  if (!open) return null;

  const backupMeta = store.squadSession?.preLoginBackupMeta ?? null;
  const backupSavedLabel = (() => {
    if (!backupMeta?.savedAt) return '';
    const ts = Date.parse(backupMeta.savedAt);
    return Number.isFinite(ts) ? new Date(ts).toLocaleString('ko-KR') : '';
  })();

  const updateShortcuts = (next: AppShortcutConfig) => {
    setShortcutCfg(next);
    saveAppShortcutConfig(next);
  };

  const handleAutoDetectPaths = async () => {
    setDetecting(true);
    try {
      const [logPath, plannerDir] = await Promise.all([
        detectClientLogPath(),
        detectBuildPlannerDir(store.buildPlannerDir),
      ]);
      if (logPath) store.setClientLogPath(logPath);
      const plannerExists = plannerDir ? await buildPlannerDirExists(plannerDir) : false;
      if (plannerDir) {
        await store.setBuildPlannerDir(plannerDir);
        setPlannerCheck({ path: plannerDir, status: plannerExists ? 'confirmed' : 'missing' });
      }
      if (logPath || plannerDir) {
        store.pushToast(
          logPath || plannerExists ? 'jade' : 'gold',
          logPath || plannerExists ? '게임 위치 자동 탐색 완료' : '예상 위치만 찾았습니다',
          [
            logPath ? 'Client.txt 발견' : 'Client.txt 미발견',
            plannerDir ? (plannerExists ? 'BuildPlanner 폴더 확인' : 'BuildPlanner 예상 위치만 찾음') : '',
          ]
            .filter(Boolean)
            .join(' · '),
        );
      } else {
        store.pushToast(
          'gold',
          '자동 탐색 결과 없음',
          '게임을 한 번 실행했는지 확인하거나 아래 플랫폼 프리셋을 선택해 주세요.',
        );
      }
    } finally {
      setDetecting(false);
    }
  };

  const verifyPlannerDir = async (path = store.buildPlannerDir) => {
    const cleanPath = path.trim();
    if (!cleanPath) {
      setPlannerCheck({ path: '', status: 'unchecked' });
      return false;
    }
    setPlannerCheck({ path: cleanPath, status: 'checking' });
    const exists = await buildPlannerDirExists(cleanPath);
    setPlannerCheck({ path: cleanPath, status: exists ? 'confirmed' : 'missing' });
    return exists;
  };

  const handleChoosePlannerDir = async () => {
    try {
      const path = await chooseBuildPlannerDir();
      if (!path) return;
      await store.setBuildPlannerDir(path);
      const exists = await verifyPlannerDir(path);
      store.pushToast(
        exists ? 'jade' : 'gold',
        exists ? 'BuildPlanner 폴더 확인' : '선택한 폴더를 확인할 수 없습니다',
        exists ? '게임용 .build 파일을 저장할 위치로 사용합니다.' : '폴더가 이동되거나 권한이 없는지 확인해 주세요.',
      );
    } catch (error) {
      store.pushToast('crimson', '폴더 선택 실패', String(error));
    }
  };

  const handleOpenPlannerDir = async () => {
    const path = store.buildPlannerDir.trim();
    if (!(await verifyPlannerDir(path))) {
      store.pushToast('gold', 'BuildPlanner 폴더를 열 수 없습니다', '폴더 선택을 눌러 실제 위치를 다시 지정해 주세요.');
      return;
    }
    try {
      await openBuildPlannerDir(path);
    } catch (error) {
      store.pushToast('crimson', 'BuildPlanner 폴더 열기 실패', String(error));
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="설정 및 게임 연동"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card settings-modal" ref={modalRef} tabIndex={-1}>
        <div className="panel-header">
          <h2 className="panel-title">
            <SlidersHorizontal size={15} style={{ color: 'var(--gold)' }} />
            설정 · 게임 연동
          </h2>
          <button type="button" className="btn btn-sm btn-ghost" aria-label="설정 닫기" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* 1. Display & UI Mode */}
          <section className="sub-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={14} style={{ color: 'var(--gold)' }} />
                화면 보기 설정
              </strong>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  onClose();
                  onOpenOnboarding();
                }}
              >
                <Compass size={13} />
                {onboardingStatus === 'completed' ? '처음 시작 안내 다시 보기' : '처음 시작 안내 이어 하기'}
              </button>
            </div>

            <div className="segmented settings-mode-segmented" role="group" aria-label="화면 난이도 모드" style={{ width: '100%' }}>
              <button
                type="button"
                aria-pressed={uiMode === 'simple'}
                className={`segmented-btn ${uiMode === 'simple' ? 'active' : ''}`}
                onClick={() => store.updateDisplayPrefs({ uiMode: 'simple' })}
              >
                간편 모드 (추천 · 핵심 기능)
              </button>
              <button
                type="button"
                aria-pressed={uiMode === 'expert'}
                className={`segmented-btn ${uiMode === 'expert' ? 'active' : ''}`}
                onClick={() => store.updateDisplayPrefs({ uiMode: 'expert' })}
              >
                전문가 모드 (PoB2 상세 도구)
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
              <label className="calc-field">
                글꼴 크기
                <select
                  className="select"
                  aria-label="글꼴 크기 설정"
                  value={prefs.fontScale}
                  onChange={(e) =>
                    store.updateDisplayPrefs({ fontScale: e.target.value as DisplayPreferences['fontScale'] })
                  }
                >
                  <option value="compact">작게 (92%)</option>
                  <option value="normal">기본 (100%)</option>
                  <option value="large">크게 (110%)</option>
                </select>
              </label>
              <label className="calc-field">
                화면 여백
                <select
                  className="select"
                  aria-label="화면 표시 밀도 설정"
                  value={prefs.density}
                  onChange={(e) =>
                    store.updateDisplayPrefs({ density: e.target.value as DisplayPreferences['density'] })
                  }
                >
                  <option value="comfortable">여유롭게 (추천)</option>
                  <option value="compact">촘촘하게 (많은 정보)</option>
                </select>
              </label>
            </div>

            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`plain-check ${prefs.showEnglishNames ? 'checked' : ''}`}
                aria-pressed={prefs.showEnglishNames}
                onClick={() => store.updateDisplayPrefs({ showEnglishNames: !prefs.showEnglishNames })}
              >
                <span className="plain-check-box" aria-hidden="true">
                  {prefs.showEnglishNames && <Check size={10} strokeWidth={3} />}
                </span>
                영문 원명 함께 보기
              </button>
              <button
                type="button"
                className={`plain-check ${prefs.showStickyBuildSummary ? 'checked' : ''}`}
                aria-pressed={prefs.showStickyBuildSummary}
                onClick={() => store.updateDisplayPrefs({ showStickyBuildSummary: !prefs.showStickyBuildSummary })}
              >
                <span className="plain-check-box" aria-hidden="true">
                  {prefs.showStickyBuildSummary && <Check size={10} strokeWidth={3} />}
                </span>
                스크롤 시 빌드 요약 바 고정
              </button>
            </div>
          </section>

          {/* 2. Game connections are independent and must not share one success state. */}
          <section className="sub-card game-connection-settings">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div>
                <strong style={{ fontSize: 13.5 }}>게임 연결 상태</strong>
                <p className="panel-hint" style={{ margin: '4px 0 0' }}>게임 기록 · 가이드 파일 · 아이템 필터는 서로 다른 연결입니다.</p>
              </div>
              {isDesktop ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={detecting}
                  onClick={() => void handleAutoDetectPaths()}
                >
                  <FolderSearch size={13} />
                  {detecting ? '탐색 중…' : '위치 자동 찾기'}
                </button>
              ) : (
                <span className="tag tag-quiet">데스크톱 앱 전용</span>
              )}
            </div>

            {isDesktop ? (
              <>
                <div className="connection-status-list" aria-label="게임 기록 읽기 상태">
                  <div>
                    <span className={`connection-dot ${store.clientLogPath.trim() ? 'is-ready' : ''}`} aria-hidden="true" />
                    <span><strong>Client.txt 위치</strong><small>{store.clientLogPath.trim() ? '경로 입력됨 · 아직 읽기 성공과는 다릅니다' : '찾지 못함'}</small></span>
                  </div>
                  <div>
                    <span className={`connection-dot ${store.logWatchActive ? 'is-ready' : ''}`} aria-hidden="true" />
                    <span><strong>읽기 시작</strong><small>{store.logWatchActive ? '읽기 전용 감시가 실행 중입니다' : '사용자가 켜지 않음'}</small></span>
                  </div>
                  <div>
                    <span className={`connection-dot ${receivedLiveZone ? 'is-ready' : ''}`} aria-hidden="true" />
                    <span><strong>첫 구역 기록</strong><small>{receivedLiveZone ? `${store.receivedLogZone} 기록 수신` : store.isDemoDataActive ? '예제 기록은 실제 연결로 세지 않습니다' : '아직 실제 게임 기록 없음'}</small></span>
                  </div>
                </div>

                <div className="connection-settings-block">
                  <div className="connection-settings-heading">
                    <strong>게임 기록 읽기 (선택)</strong>
                    <span className="tag tag-quiet">Client.txt만 읽기</span>
                  </div>
                  <small>직접 시작한 경로는 다음 실행에도 연결합니다. 읽기 중지를 누르면 자동 연결도 꺼집니다.</small>
                  <label className="calc-field">
                    게임 로그 파일
                    <input
                      className="input mono"
                      style={{ fontSize: 12 }}
                      value={store.clientLogPath}
                      placeholder="자동 찾기를 누르거나 Client.txt 경로 입력"
                      onChange={(e) => store.setClientLogPath(e.target.value)}
                    />
                  </label>
                  {store.watchedLogPath && store.clientLogPath.trim() !== store.watchedLogPath && (
                    <small style={{ overflowWrap: 'anywhere' }}>현재 읽는 파일 · {store.watchedLogPath}</small>
                  )}
                  {!isMac && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {WINDOWS_LOG_PRESETS.map((preset) => (
                        <button key={preset.label} type="button" className="btn btn-sm btn-ghost" onClick={() => store.setClientLogPath(preset.path)}>
                          {preset.label} 예상 경로 채우기
                        </button>
                      ))}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {store.logWatchActive && store.clientLogPath.trim() && store.clientLogPath.trim() !== store.watchedLogPath && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void store.toggleLogWatcher(store.clientLogPath.trim())}
                      >
                        <RefreshCw size={13} /> 새 경로로 재연결
                      </button>
                    )}
                    <button
                      type="button"
                      className={`btn btn-sm ${store.logWatchActive ? 'btn-jade-outline' : 'btn-primary'}`}
                      onClick={() => void store.toggleLogWatcher()}
                    >
                      {store.logWatchActive ? '게임 기록 읽기 중지' : '게임 기록 읽기 시작'}
                    </button>
                    <button
                      type="button"
                      className={`plain-check ${store.hideoutSoundEnabled ? 'checked' : ''}`}
                      aria-pressed={store.hideoutSoundEnabled}
                      onClick={() => store.setHideoutSoundEnabled(!store.hideoutSoundEnabled)}
                    >
                      <span className="plain-check-box" aria-hidden="true">{store.hideoutSoundEnabled && <Check size={10} strokeWidth={3} />}</span>
                      은신처 복귀 알림음
                    </button>
                  </div>
                </div>

                <div className="connection-settings-block">
                  <div className="connection-settings-heading">
                    <strong>게임용 가이드 파일</strong>
                    <span className={`tag ${plannerStatus === 'confirmed' ? 'tag-jade' : plannerStatus === 'missing' ? 'tag-crimson' : 'tag-quiet'}`} role="status">
                      {plannerStatus === 'checking'
                        ? '확인 중…'
                        : plannerStatus === 'confirmed'
                          ? '실제 폴더 확인'
                          : plannerStatus === 'missing'
                            ? '폴더 없음 · 예상 위치'
                            : '확인 필요'}
                    </span>
                  </div>
                  <label className="calc-field">
                    인게임 빌드 플래너 폴더 (BuildPlanner)
                    <input
                      className="input mono"
                      style={{ fontSize: 12 }}
                      value={store.buildPlannerDir}
                      placeholder="Documents/My Games/Path of Exile 2/BuildPlanner"
                      onChange={(e) => {
                        setPlannerCheck({ path: '', status: 'unchecked' });
                        void store.setBuildPlannerDir(e.target.value);
                      }}
                    />
                  </label>
                  <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleChoosePlannerDir()}>
                      <FolderSearch size={13} /> 폴더 선택
                    </button>
                    <button type="button" className="btn btn-sm" disabled={!cleanPlannerDir || plannerStatus === 'checking'} onClick={() => void verifyPlannerDir()}>
                      <RefreshCw size={13} /> 위치 확인
                    </button>
                    <button type="button" className="btn btn-sm" disabled={plannerStatus !== 'confirmed'} onClick={() => void handleOpenPlannerDir()}>
                      <FolderOpen size={13} /> 폴더 열기
                    </button>
                  </div>
                  <div className="connection-file-status">
                    <span><strong>파일 저장</strong>{store.localBuildFiles.length > 0 ? `.build 파일 ${store.localBuildFiles.length}개 발견` : '아직 .build 파일을 확인하지 못함'}</span>
                    <span><strong>게임에서 선택</strong>수첩에서는 확인할 수 없음 · 게임 빌드 플래너에서 직접 확인</span>
                  </div>
                </div>

                <div className="connection-settings-block is-compact">
                  <strong>아이템 필터 (.filter)</strong>
                  <p className="panel-hint">BuildPlanner가 아니라 그 상위 <code>Path of Exile 2</code> 문서 폴더에 설치합니다. 필터 화면에서 설치한 뒤 게임 설정에서 직접 선택해야 완료됩니다.</p>
                </div>
              </>
            ) : (
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                게임 로그(<code>Client.txt</code>) 자동 추적, 게임 폴더 직접 저장, 로그인 없는 해외 사이트 URL 직접 가져오기는 <strong>데스크톱 앱(Windows/macOS)</strong>에서 지원됩니다. 웹 브라우저에서도 <code>.build</code>/<code>.filter</code> 파일 드래그 앤 드롭, PoB2 코드·가이드 본문(<code>Ctrl+A</code>) 붙여넣기, 아이템 감정, 시세 조회를 바로 사용할 수 있습니다.
              </p>
            )}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  onClose();
                  store.setAuthModalOpen(true);
                }}
              >
                {store.squadUser ? <Cloud size={13} /> : <CloudOff size={13} />}
                클라우드 · 파티 계정
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  onClose();
                  updater.openModal(false);
                  if (isDesktop) void updater.runManualCheck();
                }}
              >
                <ArrowUpCircle size={13} style={{ color: updater.hasVisibleUpdate ? 'var(--gold)' : undefined }} />
                업데이트 확인 (v{updater.currentVersion})
              </button>
            </div>
          </section>

          {backupMeta && (
            <section
              className="sub-card"
              role="status"
              style={{ display: 'flex', flexDirection: 'column', gap: 8, borderColor: 'var(--gold-border)' }}
            >
              <strong style={{ fontSize: 13.5, color: 'var(--gold-bright)' }}>로그인 전 로컬 백업 복원</strong>
              <p style={{ margin: 0, fontSize: 'calc(12.5px * var(--font-scale, 1))', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                {backupMeta.buildName} · 보관함 {backupMeta.savedBuildCount}개
                {backupMeta.mapRunCount > 0 ? ` · 지도 파밍 기록 ${backupMeta.mapRunCount}건` : ''}
                {backupSavedLabel ? ` (${backupSavedLabel})` : ''}
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-gold-outline"
                  onClick={() => {
                    if (store.squadSession?.restorePreLoginBackup()) {
                      onClose();
                    }
                  }}
                >
                  <RotateCcw size={13} />
                  로그인 전 로컬 백업 복원
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => store.squadSession?.clearPreLoginBackup()}
                >
                  <Trash2 size={13} />
                  백업 삭제
                </button>
              </div>
            </section>
          )}

          {/* 2.5 Beginner 3-Step Survival Guide */}
          <details className="sub-card">
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
              초보용 3대 사용법 (Client.txt 찾기 · Ctrl+C 복사 · .build 폴더)
            </summary>
            <div style={{ display: 'grid', gap: 8, marginTop: 10, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              <div>
                <strong>1. 인게임 아이템 복사 (Ctrl+C):</strong> 게임에서 아이템 위에 마우스를 올린 채 <code>Ctrl+C</code>를 누르면 텍스트가 복사됩니다. 이 앱의 <strong>감정 · 제작 · 시세</strong>(아이템 감정·<strong>제작 가이드</strong>·<strong>제작 오버레이</strong>) 또는 <strong>장비</strong> 탭에 그대로 <code>Ctrl+V</code>하세요.
              </div>
              <div>
                <strong>2. .build / .filter 파일 폴더:</strong> Windows 기준 <code>내 문서\My Games\Path of Exile 2\</code> 폴더에 <code>.filter</code> 파일을, 그 안의 <code>BuildPlanner\</code> 폴더에 <code>.build</code> 파일을 넣으면 게임에서 바로 열립니다.
              </div>
              <div>
                <strong>3. 게임 로그(Client.txt) 위치:</strong> Steam 설치 기준 <code>Steam\steamapps\common\Path of Exile 2\logs\Client.txt</code>, 카카오 설치 기준 <code>C:\Daum Games\Path of Exile 2\logs\Client.txt</code>입니다.
              </div>
            </div>
          </details>

          {/* 3. App Focus Shortcuts (previously hidden inside Appraisal!) */}
          <section className="sub-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13.5, fontWeight: 600 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Keyboard size={14} style={{ color: 'var(--gold)' }} />
                앱 내 빠른 화면 전환 단축키
              </span>
              <input
                type="checkbox"
                checked={shortcutCfg.enabled}
                onChange={(e) => updateShortcuts({ ...shortcutCfg, enabled: e.target.checked })}
              />
            </label>
            <p style={{ margin: 0, fontSize: 'calc(12px * var(--font-scale, 1))', color: 'var(--text-muted)' }}>
              앱 창을 보고 있을 때만 동작하며 게임에는 어떠한 입력도 보내지 않습니다. (빠른 검색: Ctrl/⌘+K · AI 코치: {isDesktop ? 'Ctrl/⌘+L' : 'Alt+L'} · 퀵 치트시트: ?)
            </p>
            {shortcutCfg.enabled && (
              <>
                {!isMac && (
                  <p style={{ margin: 0, fontSize: 'calc(11.5px * var(--font-scale, 1))', color: 'var(--gold-bright)', lineHeight: 1.45 }}>
                    Windows 한글 입력기(IME) 사용 시 <code>Alt+Shift</code>가 입력 언어 전환과 겹칠 수 있습니다. 불편하면 아래 <code>Ctrl+Alt</code> 프리셋으로 전환하세요.
                  </p>
                )}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${bindingsMatch(shortcutCfg.bindings, CTRL_ALT_SHORTCUT_BINDINGS) ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => updateShortcuts({ ...shortcutCfg, bindings: { ...CTRL_ALT_SHORTCUT_BINDINGS } })}
                  >
                    Windows 한글 IME 안전 프리셋 (Ctrl+Alt)
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${bindingsMatch(shortcutCfg.bindings, DEFAULT_APP_SHORTCUT_CONFIG.bindings) ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() =>
                      updateShortcuts({ ...shortcutCfg, bindings: { ...DEFAULT_APP_SHORTCUT_CONFIG.bindings } })
                    }
                  >
                    기본값 복원 (Alt+Shift)
                  </button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 6, marginTop: 4 }}>
                  {(Object.keys(SHORTCUT_ACTION_LABELS_KO) as AppShortcutAction[])
                    .filter((action) => isDesktop || action !== 'toggle_compact_hud')
                    .map((action) => (
                      <div
                        key={action}
                        title={SHORTCUT_ACTION_LABELS_KO[action].descKo}
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, fontSize: 'calc(12px * var(--font-scale, 1))' }}
                      >
                        <span>{SHORTCUT_ACTION_LABELS_KO[action].labelKo}</span>
                        <kbd className="tag tag-quiet mono">{shortcutCfg.bindings[action]}</kbd>
                      </div>
                    ))}
                </div>
              </>
            )}
          </section>

          {/* 3.5 Craft Guide Transparent Overlay & Opt-in Global Shortcuts (Windows / macOS) */}
          <section className="sub-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <PictureInPicture2 size={14} style={{ color: 'var(--gold)' }} />
                제작 가이드 투명 오버레이 (Windows · macOS)
              </strong>
              <span className={`tag ${craftOverlay.status.visible ? 'tag-jade' : 'tag-quiet'}`}>
                {!isDesktop
                  ? '데스크톱 앱 전용'
                  : craftOverlay.status.visible
                    ? craftOverlay.status.clickThrough
                      ? '표시 중 · 클릭 통과'
                      : '표시 중 · 조작 가능'
                    : '숨김'}
              </span>
            </div>

            <p style={{ margin: 0, fontSize: 'calc(12px * var(--font-scale, 1))', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              게임 화면 위에 <strong>테두리 없는 반투명 제작 가이드 창</strong>을 띄우고 클릭 통과(게임 조작 유지)를 전환합니다.{' '}
              {isMac
                ? 'macOS에서는 모든 스페이스와 전체 화면 위 표시를 지원하며, 글로벌 단축키는 손쉬운 사용 권한 없이 동작합니다.'
                : 'Windows에서는 PoE 2 그래픽 설정을 "전체 창 모드(Windowed Fullscreen)" 또는 "창 모드"로 두면 게임 위에 자연스럽게 표시됩니다.'}
            </p>

            {isDesktop ? (
              <>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${craftOverlay.status.visible ? 'btn-jade-outline' : 'btn-primary'}`}
                    disabled={craftOverlay.busy}
                    onClick={() => void craftOverlay.toggle()}
                  >
                    <PictureInPicture2 size={13} />
                    {craftOverlay.status.visible ? '오버레이 숨기기' : '제작 오버레이 열기'}
                  </button>
                  {craftOverlay.status.clickThrough && (
                    <button
                      type="button"
                      className="btn btn-sm btn-gold-outline"
                      disabled={craftOverlay.busy}
                      onClick={() => void craftOverlay.updateConfig({ clickThrough: false })}
                    >
                      <Lock size={13} />
                      클릭 통과 해제
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={craftOverlay.busy}
                    onClick={() => void craftOverlay.resetBounds()}
                  >
                    <RotateCcw size={13} />
                    위치·크기 초기화
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
                  <label className="calc-field">
                    배경 불투명도 ({overlayOpacityDraft}%)
                    <input
                      type="range"
                      min={35}
                      max={100}
                      step={5}
                      aria-label="제작 오버레이 배경 불투명도"
                      value={overlayOpacityDraft}
                      onChange={(e) => setOverlayOpacityDraft(Number(e.target.value))}
                      onPointerUp={(e) =>
                        void craftOverlay.updateConfig({ opacity: Number(e.currentTarget.value) / 100 })
                      }
                      onKeyUp={(e) =>
                        void craftOverlay.updateConfig({ opacity: Number(e.currentTarget.value) / 100 })
                      }
                      onBlur={(e) => {
                        const pct = Number(e.currentTarget.value);
                        if (pct !== Math.round(craftOverlay.status.opacity * 100)) {
                          void craftOverlay.updateConfig({ opacity: pct / 100 });
                        }
                      }}
                    />
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center' }}>
                    <button
                      type="button"
                      className={`plain-check ${craftOverlay.status.pinnedAllSpaces ? 'checked' : ''}`}
                      aria-pressed={craftOverlay.status.pinnedAllSpaces}
                      onClick={() =>
                        void craftOverlay.updateConfig({ pinnedAllSpaces: !craftOverlay.status.pinnedAllSpaces })
                      }
                    >
                      <span className="plain-check-box" aria-hidden="true">
                        {craftOverlay.status.pinnedAllSpaces && <Check size={10} strokeWidth={3} />}
                      </span>
                      {isMac ? '모든 스페이스 · 전체 화면 위 표시' : '항상 최상위 창 유지'}
                    </button>
                  </div>
                </div>

                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13, fontWeight: 600 }}>
                    <span>게임 중 글로벌 단축키 사용 (선택 · 기본 꺼짐)</span>
                    <input
                      type="checkbox"
                      aria-label="제작 오버레이 글로벌 단축키 사용"
                      checked={craftOverlay.status.globalShortcutsEnabled}
                      disabled={craftOverlay.busy}
                      onChange={(e) => {
                        setOverlayShortcutLocalError(null);
                        void craftOverlay.updateConfig({ globalShortcutsEnabled: e.target.checked });
                      }}
                    />
                  </label>
                  <p style={{ margin: 0, fontSize: 'calc(11.5px * var(--font-scale, 1))', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                    GGG ToS 3.30.0 준수: 글로벌 단축키는 <strong>오버레이 표시/숨김 및 클릭 통과 전환에만</strong> 사용됩니다. 클립보드 읽기·거래소 조회·화면 캡처·게임 입력 전송은 절대 실행하지 않습니다.
                  </p>

                  {craftOverlay.status.globalShortcutsEnabled && (
                    <>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {Object.values(OVERLAY_SHORTCUT_PRESETS).map((preset) => {
                          const isActive =
                            craftOverlay.status.toggleShortcut.toLowerCase() === preset.toggleShortcut.toLowerCase() &&
                            craftOverlay.status.clickThroughShortcut.toLowerCase() ===
                              preset.clickThroughShortcut.toLowerCase();
                          return (
                            <button
                              key={preset.toggleShortcut}
                              type="button"
                              className={`btn btn-sm ${isActive ? 'btn-primary' : 'btn-ghost'}`}
                              onClick={() => {
                                setOverlayShortcutLocalError(null);
                                void craftOverlay.updateConfig({
                                  toggleShortcut: preset.toggleShortcut,
                                  clickThroughShortcut: preset.clickThroughShortcut,
                                });
                              }}
                            >
                              {preset.labelKo}
                            </button>
                          );
                        })}
                      </div>

                      {(() => {
                        const applyOverlayShortcuts = () => {
                          const v1 = validateOverlayShortcutInput(overlayToggleDraft, craftOverlay.status.platform);
                          if (!v1.ok) {
                            setOverlayShortcutLocalError(v1.errorKo);
                            return;
                          }
                          const v2 = validateOverlayShortcutInput(overlayClickDraft, craftOverlay.status.platform);
                          if (!v2.ok) {
                            setOverlayShortcutLocalError(v2.errorKo);
                            return;
                          }
                          if (v1.normalized.toLowerCase() === v2.normalized.toLowerCase()) {
                            setOverlayShortcutLocalError('표시 단축키와 클릭 통과 단축키는 서로 달라야 합니다.');
                            return;
                          }
                          if (shortcutCfg.enabled) {
                            const activeFocusCombos = Object.values(shortcutCfg.bindings).map((b) => b.toLowerCase());
                            if (
                              activeFocusCombos.includes(v1.normalized.toLowerCase()) ||
                              activeFocusCombos.includes(v2.normalized.toLowerCase())
                            ) {
                              setOverlayShortcutLocalError(
                                '위 "앱 내 빠른 화면 전환 단축키"와 동일한 조합입니다. 겹치지 않는 키를 지정하세요.',
                              );
                              return;
                            }
                          }
                          setOverlayShortcutLocalError(null);
                          void craftOverlay.updateConfig({
                            toggleShortcut: v1.normalized,
                            clickThroughShortcut: v2.normalized,
                          });
                        };
                        return (
                          <>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 8 }}>
                              <label className="calc-field">
                                오버레이 표시 / 숨김
                                <input
                                  className="input mono"
                                  style={{ fontSize: 12 }}
                                  aria-label="오버레이 표시 단축키"
                                  value={overlayToggleDraft}
                                  onChange={(e) => {
                                    setOverlayToggleDraft(e.target.value);
                                    setOverlayShortcutLocalError(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      applyOverlayShortcuts();
                                    }
                                  }}
                                />
                              </label>
                              <label className="calc-field">
                                클릭 통과 켜기 / 해제
                                <input
                                  className="input mono"
                                  style={{ fontSize: 12 }}
                                  aria-label="오버레이 클릭 통과 단축키"
                                  value={overlayClickDraft}
                                  onChange={(e) => {
                                    setOverlayClickDraft(e.target.value);
                                    setOverlayShortcutLocalError(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      applyOverlayShortcuts();
                                    }
                                  }}
                                />
                              </label>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={craftOverlay.busy}
                                onClick={applyOverlayShortcuts}
                              >
                                글로벌 단축키 적용
                              </button>
                              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                보조키 2개 이상 필수 · 키를 뗄 때 실행 (예: <code>Ctrl+Shift+G</code>, <code>Ctrl+Shift+F8</code>)
                              </span>
                            </div>

                            {(overlayShortcutUsesAlt(overlayToggleDraft) ||
                              overlayShortcutUsesAlt(overlayClickDraft) ||
                              overlayShortcutUsesAlt(craftOverlay.status.toggleShortcut) ||
                              overlayShortcutUsesAlt(craftOverlay.status.clickThroughShortcut)) && (
                              <p
                                role="note"
                                style={{
                                  margin: 0,
                                  fontSize: 11.5,
                                  color: 'var(--accent-gold, #e6c478)',
                                  lineHeight: 1.45,
                                }}
                              >
                                참고: <code>Alt</code>/<code>Option</code>이 포함된 글로벌 단축키는 PoE 2(특히 macOS CrossOver·전체 화면)에서 키 떼기 신호가 누락되어 채팅 <code>Enter</code>가 <code>Alt+Enter</code>(전체화면 전환)로 오인될 수 있습니다. <code>Alt</code> 미사용 프리셋(<code>Ctrl+Shift+G / X</code>)을 권장합니다.
                              </p>
                            )}
                          </>
                        );
                      })()}
                    </>
                  )}

                  {(overlayShortcutLocalError || craftOverlay.lastError || craftOverlay.status.shortcutError) && (
                    <p role="alert" style={{ margin: 0, fontSize: 12, color: '#f39595', lineHeight: 1.45 }}>
                      {overlayShortcutLocalError ?? craftOverlay.lastError ?? craftOverlay.status.shortcutError}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                투명 프레임리스 창·클릭 통과·글로벌 단축키는 Windows / macOS 데스크톱 앱에서 작동합니다. 브라우저에서는 주소 뒤에 <code>?window=craft-overlay</code>를 붙여 오버레이 전용 레이아웃을 미리볼 수 있습니다.
              </p>
            )}
          </section>

          {/* 4. Demo Simulator & Developer Tools (collapsed by default!) */}
          <details className="sub-card">
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Wrench size={13} style={{ color: 'var(--text-muted)' }} />
              체험 데이터 · 개발자 고급 설정
            </summary>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {store.isDemoDataActive ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-gold-outline"
                    onClick={() => {
                      store.clearDemoData();
                      onClose();
                    }}
                  >
                    체험 종료하고 원래 상태 복원
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      store.loadDemoData();
                      onClose();
                    }}
                  >
                    <Play size={12} />
                    예시 데이터로 화면 채워보기
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    if (!store.isDemoDataActive) store.loadDemoData();
                    const ts = nextMonotonicLogTimestamp(store.zoneEnteredAt);
                    store.ingestLogLine(`${ts} 12345 [INFO Client 1] : 해안 은신처에 입장했습니다.`);
                    onClose();
                  }}
                >
                  은신처 복귀 체험
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    if (!store.isDemoDataActive) store.loadDemoData();
                    const ts = nextMonotonicLogTimestamp(store.zoneEnteredAt);
                    store.ingestLogLine(`${ts} 12345 [INFO Client 1] : 세케마의 시련에 입장했습니다.`);
                    store.setActiveView('cheatsheet');
                    onClose();
                  }}
                >
                  세케마 시련 체험
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    if (!store.isDemoDataActive) store.loadDemoData();
                    store.ingestClipboardItem(SAMPLE_CLIPBOARD_ITEMS[1].text);
                    store.setReforgeSubTab('appraise');
                    store.setActiveView('reforge');
                    onClose();
                  }}
                >
                  아이템 감정 체험
                </button>
              </div>

              {agent.supported && (
                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
                  <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5 }}>
                    <span>외부 AI 에이전트 CLI 제어 (wl · 개발자용)</span>
                    <input
                      type="checkbox"
                      checked={agent.enabled}
                      onChange={(e) => agent.setEnabled(e.target.checked)}
                    />
                  </label>
                  <p style={{ margin: '4px 0 0', fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                    {!agent.enabled
                      ? '기본값 꺼짐 — Claude Code·Cursor 등 외부 개발자 도구를 연결할 때만 켜세요.'
                      : agent.error
                        ? `시작하지 못했습니다: ${agent.error}`
                        : agent.port === null
                          ? '시작하는 중입니다.'
                          : `이 PC 안에서만 접속됩니다 (127.0.0.1:${agent.port}).`}
                  </p>
                </div>
              )}

              <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                GGG 정책 준수: 클립보드 상시 감시·화면 캡처·게임 입력 전송 없음. This product isn&apos;t affiliated with or endorsed by Grinding Gear Games.
              </p>
            </div>
          </details>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
              닫기
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
