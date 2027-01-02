import {
  Columns2,
  Columns3,
  Lock,
  Maximize2,
  MousePointerClick,
  Pin,
  PinOff,
  RectangleVertical,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ItemAppraisalOverlay,
  type OverlayLayoutMode,
  type OverlayRightTab,
} from '../components/ItemAppraisalOverlay';
import { createInitialPob2State } from '../data/pob2Defaults';
import {
  clampOverlayOpacity,
  isOverlayStorageSyncKey,
  loadCraftOverlayHandoff,
  loadCraftOverlayUiPrefs,
  loadWebPreviewOverlayStatus,
  readPersistedOverlayContext,
  saveCraftOverlayHandoff,
  saveCraftOverlayMarketSnapshot,
  saveCraftOverlayUiPrefs,
  saveWebPreviewOverlayStatus,
} from '../services/craftOverlaySync';
import {
  fetchStandaloneDesktopMarketRates,
  fetchUniqueMarketSnapshot,
} from '../services/marketRates';
import {
  DEFAULT_CRAFT_OVERLAY_STATUS,
  focusMainFromOverlay,
  getCraftOverlayStatus,
  isTauriRuntime,
  resetCraftOverlayBounds,
  setCraftOverlayOpen,
  subscribeCraftOverlayState,
  updateCraftOverlayConfig,
  type CraftOverlayStatus,
  type CraftOverlayUpdate,
} from '../services/nativeBridge';
import {
  calculationVersionForPatchMode,
  loadCraftDb,
  loadFullPob2Bundle,
  type LoadedPob2Bundle,
} from '../services/pob2DataLoader';
import type { AppStore } from '../store/useAppStore';
import { usePobPrecise } from '../store/usePobPrecise';
import type { CraftDb } from '../types/craftDb';
import type { CraftSelection } from '../types/craftSelection';
import './craftOverlay.css';

export interface CraftOverlayViewProps {
  initialDb?: CraftDb;
  initialStatus?: CraftOverlayStatus;
  initialTab?: OverlayRightTab;
  initialRawText?: string;
}

const DEFAULT_SELECTION: CraftSelection = {
  baseId: 'Metadata/Items/Weapons/OneHandWeapons/Wands/FourWand3',
  ilvl: 82,
  targetModIds: [],
};

const PLATFORM_LABEL_KO: Record<CraftOverlayStatus['platform'], string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
  web: '웹 미리보기',
};

const LAYOUT_DIMENSIONS: Record<OverlayLayoutMode, { width: number; height: number }> = {
  compact: { width: 480, height: 820 },
  split: { width: 880, height: 680 },
  compare: { width: 1080, height: 700 },
};

function inferInitialLayoutMode(statusWidth?: number): OverlayLayoutMode {
  if (typeof window !== 'undefined' && window.innerWidth > 0) {
    if (window.innerWidth < 640) return 'compact';
    if (window.innerWidth < 940) return 'split';
    return 'compare';
  }
  if (statusWidth && statusWidth < 640) return 'compact';
  return 'compare';
}

export function CraftOverlayView({
  initialDb,
  initialStatus,
  initialTab,
  initialRawText,
}: CraftOverlayViewProps = {}) {
  const isDesktop = isTauriRuntime();
  const [status, setStatus] = useState<CraftOverlayStatus>(() => {
    if (initialStatus) return initialStatus;
    return isDesktop
      ? { ...DEFAULT_CRAFT_OVERLAY_STATUS, open: true, visible: true }
      : loadWebPreviewOverlayStatus();
  });
  const [ctx, setCtx] = useState(() => readPersistedOverlayContext());
  const latestCtxRef = useRef(ctx);
  latestCtxRef.current = ctx;
  const [db, setDb] = useState<CraftDb | null>(initialDb ?? null);
  const [dbError, setDbError] = useState<string>('');
  const [pob2Bundle, setPob2Bundle] = useState<LoadedPob2Bundle | null>(null);
  const [notice, setNotice] = useState<{ tone: 'jade' | 'gold' | 'crimson'; text: string } | null>(null);
  const [settingsPopOpen, setSettingsPopOpen] = useState(false);
  const [refreshingMarket, setRefreshingMarket] = useState(false);

  const initialHandoff = useMemo(() => loadCraftOverlayHandoff(), []);
  const initialUiPrefs = useMemo(() => loadCraftOverlayUiPrefs(), []);
  const [selection, setSelection] = useState<CraftSelection>(
    () => initialHandoff?.selection ?? DEFAULT_SELECTION,
  );
  const [rawText, setRawText] = useState<string>(() => initialRawText ?? initialHandoff?.rawText ?? '');
  const [activeTab, setActiveTabState] = useState<OverlayRightTab>(() => {
    if (initialTab) return initialTab;
    if (typeof window !== 'undefined') {
      const qTab = new URLSearchParams(window.location.search).get('tab');
      if (qTab === 'craft' || qTab === 'build' || qTab === 'market') return qTab;
    }
    return initialUiPrefs.activeTab ?? 'market';
  });
  const setActiveTab = useCallback((next: OverlayRightTab) => {
    setActiveTabState(next);
    saveCraftOverlayUiPrefs({ activeTab: next });
  }, []);
  const [layoutMode, setLayoutMode] = useState<OverlayLayoutMode>(() => {
    const inferred = inferInitialLayoutMode(initialStatus?.width);
    if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 640) return 'compact';
    return initialUiPrefs.layoutMode ?? inferred;
  });
  const preferredLayoutRef = useRef<OverlayLayoutMode>(
    initialUiPrefs.layoutMode ??
      (inferInitialLayoutMode(initialStatus?.width) === 'compact'
        ? 'compare'
        : inferInitialLayoutMode(initialStatus?.width)),
  );
  const latestSelectionRef = useRef<CraftSelection>(initialHandoff?.selection ?? DEFAULT_SELECTION);
  const latestRawTextRef = useRef<string>(initialRawText ?? initialHandoff?.rawText ?? '');
  const lastHandoffTsRef = useRef<number>(initialHandoff?.updatedAt ?? 0);

  // Sync layout cleanly when window is resized narrow or widened back by the user
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      if (window.innerWidth < 640) {
        setLayoutMode((prev) => (prev === 'compact' ? prev : 'compact'));
      } else if (window.innerWidth < 940) {
        const target = preferredLayoutRef.current === 'compact' ? 'compact' : 'split';
        setLayoutMode((prev) => (prev === target ? prev : target));
      } else {
        const target = preferredLayoutRef.current;
        setLayoutMode((prev) => (prev === target ? prev : target));
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Enable transparent root styling and mirror font/density preferences onto <html>.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.craftOverlay = 'true';
    document.documentElement.dataset.fontScale = ctx.displayPrefs.fontScale;
    document.documentElement.dataset.density = ctx.displayPrefs.density;
    return () => {
      delete document.documentElement.dataset.craftOverlay;
    };
  }, [ctx.displayPrefs.density, ctx.displayPrefs.fontScale]);

  // Subscribe to native overlay state updates on desktop.
  useEffect(() => {
    if (!isDesktop || initialStatus) return;
    let active = true;
    let unsub: (() => void) | null = null;
    void getCraftOverlayStatus().then((next) => {
      if (active) setStatus(next);
    });
    void subscribeCraftOverlayState((next) => {
      if (active) setStatus(next);
    }).then((off) => {
      if (!active) off();
      else unsub = off;
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [isDesktop, initialStatus]);

  // Load 1.0 CraftDb unless pre-injected in tests.
  useEffect(() => {
    if (db) return;
    let active = true;
    void loadCraftDb('1_0')
      .then((loaded) => {
        if (active) setDb(loaded);
      })
      .catch((err) => {
        if (active) setDbError(String(err));
      });
    return () => {
      active = false;
    };
  }, [db]);

  const effectivePob2State = useMemo(() => ctx.pob2State ?? createInitialPob2State(), [ctx.pob2State]);
  const calcVersion = calculationVersionForPatchMode(
    effectivePob2State.patchMode,
    effectivePob2State.treeVersion,
  );

  // Lazily load PoB2 static data for local build-swap estimation inside the overlay.
  useEffect(() => {
    if (initialDb) return;
    let active = true;
    void loadFullPob2Bundle(calcVersion)
      .then((bundle) => {
        if (active) setPob2Bundle(bundle);
      })
      .catch(() => {
        // Non-fatal: spec ceiling & Trade2 comparison work without PoB2 bundle.
      });
    return () => {
      active = false;
    };
  }, [calcVersion, initialDb]);

  // Listen to cross-window localStorage updates from the main window (never writes STORAGE_KEY).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (ev: StorageEvent) => {
      if (!isOverlayStorageSyncKey(ev.key)) return;
      setCtx(readPersistedOverlayContext());
      const handoff = loadCraftOverlayHandoff();
      if (handoff && handoff.updatedAt > lastHandoffTsRef.current) {
        lastHandoffTsRef.current = handoff.updatedAt;
        latestSelectionRef.current = handoff.selection;
        latestRawTextRef.current = handoff.rawText;
        setSelection(handoff.selection);
        setRawText(handoff.rawText);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const applyUpdate = useCallback(
    async (patch: CraftOverlayUpdate) => {
      if (isDesktop) {
        try {
          const next = await updateCraftOverlayConfig(patch);
          setStatus(next);
        } catch (err) {
          setNotice({ tone: 'crimson', text: err instanceof Error ? err.message : String(err) });
        }
        return;
      }
      setStatus((prev) => {
        const next: CraftOverlayStatus = {
          ...prev,
          ...patch,
          opacity: clampOverlayOpacity(patch.opacity ?? prev.opacity),
          platform: 'web',
        };
        saveWebPreviewOverlayStatus(next);
        return next;
      });
    },
    [isDesktop],
  );

  const handleSelectLayout = useCallback(
    (nextMode: OverlayLayoutMode) => {
      preferredLayoutRef.current = nextMode;
      setLayoutMode(nextMode);
      saveCraftOverlayUiPrefs({ layoutMode: nextMode });
      const dims = LAYOUT_DIMENSIONS[nextMode];
      if (isDesktop) {
        void applyUpdate({ width: dims.width, height: dims.height });
      }
    },
    [applyUpdate, isDesktop],
  );

  const handleSelectionChange = useCallback((next: CraftSelection) => {
    latestSelectionRef.current = next;
    setSelection(next);
    lastHandoffTsRef.current = Date.now();
    saveCraftOverlayHandoff({ selection: next, rawText: latestRawTextRef.current });
  }, []);

  const handleRawTextChange = useCallback((nextRaw: string) => {
    latestRawTextRef.current = nextRaw;
    setRawText(nextRaw);
    lastHandoffTsRef.current = Date.now();
    saveCraftOverlayHandoff({ selection: latestSelectionRef.current, rawText: nextRaw });
  }, []);

  const handleFocusMain = useCallback(
    async (action: 'open-guide' | 'open-simulator' | 'ask-ai-coach', prompt?: string) => {
      saveCraftOverlayHandoff({
        selection: latestSelectionRef.current,
        rawText: latestRawTextRef.current,
      });
      if (isDesktop) {
        try {
          await focusMainFromOverlay(action, prompt);
        } catch (err) {
          setNotice({
            tone: 'crimson',
            text: `메인 창 전환에 실패했습니다: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
        return;
      }
      setNotice({
        tone: 'jade',
        text:
          action === 'ask-ai-coach'
            ? '데스크톱 앱에서는 메인 창 AI 빌드 코치로 질문이 즉시 전달됩니다.'
            : action === 'open-simulator'
              ? '데스크톱 앱에서는 메인 창 제작 시뮬레이터로 현재 베이스·목표 옵션이 전달됩니다.'
              : '데스크톱 앱에서는 메인 창 제작 가이드로 전환됩니다.',
      });
    },
    [isDesktop],
  );

  const handleHide = useCallback(async () => {
    if (isDesktop) {
      try {
        await setCraftOverlayOpen(false);
      } catch (err) {
        setNotice({
          tone: 'crimson',
          text: `오버레이를 숨기지 못했습니다: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    } else {
      setNotice({
        tone: 'gold',
        text: '웹 미리보기 모드입니다. 데스크톱 앱에서 창을 숨기거나 단축키로 다시 열 수 있습니다.',
      });
    }
  }, [isDesktop]);

  const handleResetBounds = useCallback(async () => {
    if (isDesktop) {
      try {
        const next = await resetCraftOverlayBounds();
        setStatus(next);
        preferredLayoutRef.current = 'compare';
        setLayoutMode('compare');
      } catch (err) {
        setNotice({
          tone: 'crimson',
          text: `오버레이 위치 초기화에 실패했습니다: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    } else {
      preferredLayoutRef.current = 'compare';
      setLayoutMode('compare');
      setNotice({ tone: 'jade', text: '오버레이 기본 크기(1040×680)로 초기화되었습니다.' });
    }
  }, [isDesktop]);

  const handleRefreshOverlayMarket = useCallback(async () => {
    if (!isDesktop || refreshingMarket) return;
    const requestCtx = latestCtxRef.current;
    const requestLeague = requestCtx.selectedLeague;
    const requestCraftExchange = requestCtx.craftExchange;
    setRefreshingMarket(true);
    try {
      const [liveRates, liveUniques] = await Promise.all([
        fetchStandaloneDesktopMarketRates(requestLeague, requestCtx.marketRates, { force: true }),
        fetchUniqueMarketSnapshot(requestLeague, { force: true }).catch(() => null),
      ]);
      const current = latestCtxRef.current;
      // Ignore stale response if the user switched leagues while refresh was in flight.
      if (current.selectedLeague !== requestLeague) return;
      const nextRates = liveRates?.isLive ? liveRates : current.marketRates;
      const nextUniques = liveUniques?.isLive ? liveUniques : current.uniqueMarketSnapshot;
      // Preserve a newer craftExchange synced while in flight; otherwise clear the old override
      // so the freshly fetched live rates immediately take effect.
      const exchangeUpdatedMidFlight = current.craftExchange !== requestCraftExchange;
      const nextCraftExchange = exchangeUpdatedMidFlight
        ? current.craftExchange
        : liveRates?.isLive
          ? null
          : current.craftExchange;
      saveCraftOverlayMarketSnapshot(requestLeague, nextRates, nextCraftExchange, nextUniques);
      setCtx((prev) => {
        if (prev.selectedLeague !== requestLeague) return prev;
        return {
          ...prev,
          marketRates: nextRates,
          craftExchange: prev.craftExchange !== requestCraftExchange ? prev.craftExchange : nextCraftExchange,
          uniqueMarketSnapshot: nextUniques,
        };
      });
      setNotice({
        tone: liveRates?.isLive ? 'jade' : 'gold',
        text: liveRates?.isLive
          ? `화폐·징조·고유 실시간 시세를 갱신했습니다 (${requestLeague})`
          : '외부 시세 API 응답이 없어 현재 스냅샷을 유지합니다.',
      });
    } catch (err) {
      setNotice({
        tone: 'crimson',
        text: `시세 갱신에 실패했습니다: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setRefreshingMarket(false);
    }
  }, [isDesktop, refreshingMarket]);

  // Connect live PoB2 precise engine inside the overlay whenever an item is appraised or build/craft tabs are active.
  const pobPreciseEnabled = !initialDb && Boolean(rawText.trim() || activeTab === 'build' || activeTab === 'craft');
  const overlayPobPrecise = usePobPrecise(effectivePob2State, pob2Bundle, pobPreciseEnabled);

  // Read-only AppStore projection for ItemAppraisalOverlay & CraftGuidePanel inside the overlay window.
  const overlayStore = useMemo<AppStore>(
    () =>
      ({
        isDesktop,
        selectedLeague: ctx.selectedLeague,
        marketRates: ctx.marketRates,
        craftExchange: ctx.craftExchange,
        uniqueMarketSnapshot: ctx.uniqueMarketSnapshot,
        pob2State: effectivePob2State,
        pob2Bundle,
        pobPrecise: pobPreciseEnabled && overlayPobPrecise.view.available ? overlayPobPrecise : undefined,
        displayPrefs: ctx.displayPrefs,
        sendAiMessage: async (prompt: string) => {
          await handleFocusMain('ask-ai-coach', prompt);
        },
        pushToast: (tone: 'gold' | 'jade' | 'crimson', title: string, detail: string) => {
          setNotice({ tone, text: `${title} · ${detail}` });
        },
      }) as unknown as AppStore,
    [
      ctx.craftExchange,
      ctx.displayPrefs,
      ctx.marketRates,
      ctx.selectedLeague,
      ctx.uniqueMarketSnapshot,
      effectivePob2State,
      handleFocusMain,
      isDesktop,
      overlayPobPrecise,
      pob2Bundle,
      pobPreciseEnabled,
    ],
  );

  const opacityPct = Math.round(clampOverlayOpacity(status.opacity) * 100);
  const shortcutsActive = status.globalShortcutsEnabled && !status.shortcutError;
  const shellStyle = {
    '--overlay-alpha': clampOverlayOpacity(status.opacity).toFixed(2),
    '--overlay-ct-alpha': Math.min(clampOverlayOpacity(status.opacity), 0.78).toFixed(2),
  } as CSSProperties;

  return (
    <div
      className={`craft-overlay-shell ${status.clickThrough ? 'is-click-through' : ''}`}
      style={shellStyle}
      data-overlay-platform={status.platform}
      data-overlay-layout={layoutMode}
      data-click-through={String(status.clickThrough)}
    >
      <header className="craft-overlay-header">
        <div
          className="craft-overlay-drag-zone"
          data-tauri-drag-region
          title="여기를 끌어 오버레이 창 위치를 옮기세요"
        >
          <Search size={14} style={{ color: '#8ea2f5', flexShrink: 0 }} aria-hidden="true" />
          <span className="craft-overlay-title" data-tauri-drag-region>
            아이템 평가 · 제작 가이드 오버레이
          </span>
          <span className="craft-overlay-league-pill" data-tauri-drag-region>
            시즌 <strong>{ctx.selectedLeague}</strong>
          </span>
          <span className="craft-overlay-platform-chip">{PLATFORM_LABEL_KO[status.platform]}</span>
        </div>

        <div className="craft-overlay-controls">
          {/* 3 Layout Switcher Icons (Compact / Split / Side-by-Side Compare) */}
          <button
            type="button"
            className={`craft-overlay-icon-btn ${layoutMode === 'compact' ? 'active' : ''}`}
            aria-label="컴팩트 1단 레이아웃"
            aria-pressed={layoutMode === 'compact'}
            title="컴팩트 1단 보기 (480×820)"
            onClick={() => handleSelectLayout('compact')}
          >
            <RectangleVertical size={13} />
          </button>
          <button
            type="button"
            className={`craft-overlay-icon-btn ${layoutMode === 'split' ? 'active' : ''}`}
            aria-label="2단 분할 레이아웃"
            aria-pressed={layoutMode === 'split'}
            title="2단 분할 보기 (880×680)"
            onClick={() => handleSelectLayout('split')}
          >
            <Columns2 size={13} />
          </button>
          <button
            type="button"
            className={`craft-overlay-icon-btn ${layoutMode === 'compare' ? 'active' : ''}`}
            aria-label="1:1 매물 비교 레이아웃"
            aria-pressed={layoutMode === 'compare'}
            title="1:1 매물 비교 보기 (1080×700)"
            onClick={() => handleSelectLayout('compare')}
          >
            <Columns3 size={13} />
          </button>

          <span className="craft-overlay-divider" aria-hidden="true" />

          <label className="craft-overlay-opacity" title="오버레이 배경 불투명도">
            <span className="num">{opacityPct}%</span>
            <input
              type="range"
              min={35}
              max={100}
              step={5}
              aria-label="오버레이 불투명도"
              value={opacityPct}
              onChange={(e) => void applyUpdate({ opacity: Number(e.target.value) / 100 })}
            />
          </label>

          <button
            type="button"
            className={`craft-overlay-icon-btn ${status.clickThrough ? 'active' : ''}`}
            aria-pressed={status.clickThrough}
            aria-label={status.clickThrough ? '클릭 통과 해제' : '클릭 통과 켜기 (게임 조작 유지)'}
            title={
              status.clickThrough
                ? '클릭 통과 해제'
                : `클릭 통과 켜기 (해제: ${shortcutsActive ? `${status.clickThroughShortcut} 또는 메인 창 [클릭 통과 해제]` : '메인 창 우상단 [클릭 통과 해제]'})`
            }
            onClick={() => void applyUpdate({ clickThrough: !status.clickThrough })}
          >
            {status.clickThrough ? <Lock size={13} /> : <MousePointerClick size={13} />}
          </button>

          <div className="craft-overlay-popover-wrap">
            <button
              type="button"
              className={`craft-overlay-icon-btn ${settingsPopOpen ? 'active' : ''}`}
              aria-label="오버레이 창 설정"
              aria-expanded={settingsPopOpen}
              title="고정 · 위치 초기화 · 메인 창 전환"
              onClick={() => setSettingsPopOpen((o) => !o)}
            >
              <Settings size={13} />
            </button>
            {settingsPopOpen && (
              <div className="craft-overlay-settings-pop" role="dialog" aria-label="오버레이 빠른 설정">
                <button
                  type="button"
                  className="iao-mini-btn"
                  style={{ justifyContent: 'flex-start' }}
                  aria-pressed={status.pinnedAllSpaces}
                  onClick={() => void applyUpdate({ pinnedAllSpaces: !status.pinnedAllSpaces })}
                >
                  {status.pinnedAllSpaces ? <Pin size={12} /> : <PinOff size={12} />}
                  {status.pinnedAllSpaces ? '모든 스페이스 위 고정 켜짐' : '모든 스페이스 위 고정 꺼짐'}
                </button>
                {isDesktop && (
                  <button
                    type="button"
                    className="iao-mini-btn"
                    style={{ justifyContent: 'flex-start' }}
                    disabled={refreshingMarket}
                    onClick={() => {
                      setSettingsPopOpen(false);
                      void handleRefreshOverlayMarket();
                    }}
                  >
                    <RefreshCw size={12} className={refreshingMarket ? 'iao-spin' : undefined} />
                    {refreshingMarket ? '실시간 시세 갱신 중…' : '화폐·징조 실시간 시세 갱신'}
                  </button>
                )}
                <button
                  type="button"
                  className="iao-mini-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setSettingsPopOpen(false);
                    void handleResetBounds();
                  }}
                >
                  <RotateCcw size={12} />
                  오버레이 위치·크기 초기화
                </button>
                <button
                  type="button"
                  className="iao-mini-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setSettingsPopOpen(false);
                    void handleFocusMain('open-guide');
                  }}
                >
                  <Maximize2 size={12} />
                  메인 창에서 이어서 보기
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            className="craft-overlay-icon-btn"
            aria-label="오버레이 숨기기"
            title="오버레이 숨기기"
            onClick={() => void handleHide()}
          >
            <X size={13} />
          </button>
        </div>
      </header>

      {status.clickThrough && (
        <div className="craft-overlay-clickthrough-banner" role="status" aria-live="polite">
          <span>
            <strong>클릭 통과 활성</strong> · 게임 클릭이 그대로 통과됩니다. 해제:{' '}
            <strong>
              {shortcutsActive
                ? `${status.clickThroughShortcut} 또는 메인 창 우상단 [클릭 통과 해제]`
                : '메인 창 우상단 [클릭 통과 해제] 버튼'}
            </strong>
          </span>
          {!isDesktop && (
            <button
              type="button"
              className="iao-mini-btn"
              onClick={() => void applyUpdate({ clickThrough: false })}
            >
              미리보기 해제
            </button>
          )}
        </div>
      )}

      {status.shortcutError && (
        <div className="craft-overlay-notice is-error" role="alert">
          <span>글로벌 단축키 등록 오류: {status.shortcutError} (메인 창 설정에서 변경하세요)</span>
        </div>
      )}

      {notice && (
        <div
          className={`craft-overlay-notice ${notice.tone === 'crimson' ? 'is-error' : notice.tone === 'gold' ? 'is-gold' : ''}`}
          role={notice.tone === 'crimson' ? 'alert' : 'status'}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            className="craft-overlay-icon-btn"
            aria-label="안내 닫기"
            onClick={() => setNotice(null)}
          >
            <X size={12} />
          </button>
        </div>
      )}

      <main className="craft-overlay-body">
        {dbError ? (
          <div className="panel panel-body" role="alert" style={{ margin: 12 }}>
            제작 DB를 불러오지 못했습니다: {dbError}
          </div>
        ) : (
          <ItemAppraisalOverlay
            store={overlayStore}
            mode="overlay"
            rawText={rawText}
            onRawTextChange={handleRawTextChange}
            db={db}
            craftSelection={selection}
            onCraftSelectionChange={handleSelectionChange}
            layoutMode={layoutMode}
            activeTab={activeTab}
            onActiveTabChange={setActiveTab}
            onRequestClose={() => void handleHide()}
            onOpenSimulator={() => void handleFocusMain('open-simulator')}
            onBookmarkItem={({ name, rawText: savedRaw }) => {
              latestRawTextRef.current = savedRaw;
              lastHandoffTsRef.current = Date.now();
              saveCraftOverlayHandoff({ selection: latestSelectionRef.current, rawText: savedRaw });
              setNotice({
                tone: 'jade',
                text: `"${name}"을(를) 저장했습니다 · 메인 창에서 이어서 확인할 수 있습니다.`,
              });
            }}
          />
        )}
      </main>

      <footer className="craft-overlay-footer">
        <span>
          {status.platform === 'windows'
            ? 'Windows 전체 창 모드(Borderless) 권장 · 수동 붙여넣기 전용 (GGG 3.30.0)'
            : status.platform === 'macos'
              ? 'macOS 모든 스페이스/전체 화면 위 지원 · 수동 붙여넣기 전용 (GGG 3.30.0)'
              : '오버레이 미리보기 · 투명/클릭통과/글로벌 단축키는 Windows·macOS 앱에서 작동'}
        </span>
        <span className="craft-overlay-shortcuts mono">
          {shortcutsActive && `표시 ${status.toggleShortcut} · 통과 ${status.clickThroughShortcut} · `}
          {status.platform === 'macos' ? '⌘V' : 'Ctrl+V'} 붙여넣기 · Esc 숨김 · ↑↓ 비교 · Enter 검색 · R 새로고침 · C 급처가 · 1/2/3 탭
        </span>
      </footer>
    </div>
  );
}
