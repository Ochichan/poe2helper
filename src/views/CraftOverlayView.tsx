import {
  GripHorizontal,
  Lock,
  Maximize2,
  MousePointerClick,
  Pin,
  PinOff,
  RotateCcw,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createInitialPob2State } from '../data/pob2Defaults';
import {
  clampOverlayOpacity,
  isOverlayStorageSyncKey,
  loadCraftOverlayHandoff,
  loadWebPreviewOverlayStatus,
  readPersistedOverlayContext,
  saveCraftOverlayHandoff,
  saveWebPreviewOverlayStatus,
} from '../services/craftOverlaySync';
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
import type { CraftDb } from '../types/craftDb';
import type { CraftSelection } from '../types/craftSelection';
import { CraftGuidePanel } from './CraftGuidePanel';
import './craftOverlay.css';

export interface CraftOverlayViewProps {
  initialDb?: CraftDb;
  initialStatus?: CraftOverlayStatus;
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

export function CraftOverlayView({ initialDb, initialStatus }: CraftOverlayViewProps = {}) {
  const isDesktop = isTauriRuntime();
  const [status, setStatus] = useState<CraftOverlayStatus>(() => {
    if (initialStatus) return initialStatus;
    return isDesktop
      ? { ...DEFAULT_CRAFT_OVERLAY_STATUS, open: true, visible: true }
      : loadWebPreviewOverlayStatus();
  });
  const [ctx, setCtx] = useState(() => readPersistedOverlayContext());
  const [db, setDb] = useState<CraftDb | null>(initialDb ?? null);
  const [dbError, setDbError] = useState<string>('');
  const [pob2Bundle, setPob2Bundle] = useState<LoadedPob2Bundle | null>(null);
  const [notice, setNotice] = useState<{ tone: 'jade' | 'gold' | 'crimson'; text: string } | null>(null);

  const initialHandoff = useMemo(() => loadCraftOverlayHandoff(), []);
  const [selection, setSelection] = useState<CraftSelection>(
    () => initialHandoff?.selection ?? DEFAULT_SELECTION,
  );
  const [handoffSignal, setHandoffSignal] = useState<{ rawText: string; version: number } | null>(() =>
    initialHandoff?.rawText ? { rawText: initialHandoff.rawText, version: 1 } : null,
  );
  const handoffVersionRef = useRef(1);
  const latestRawTextRef = useRef<string>(initialHandoff?.rawText ?? '');
  const lastHandoffTsRef = useRef<number>(initialHandoff?.updatedAt ?? 0);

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
        // Non-fatal: spec ceiling & Trade2 value ladder work without PoB2 bundle.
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
        setSelection(handoff.selection);
        latestRawTextRef.current = handoff.rawText;
        handoffVersionRef.current += 1;
        setHandoffSignal({ rawText: handoff.rawText, version: handoffVersionRef.current });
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

  const handleSelectionChange = useCallback((next: CraftSelection) => {
    setSelection(next);
    const now = Date.now();
    lastHandoffTsRef.current = now;
    saveCraftOverlayHandoff({ selection: next, rawText: latestRawTextRef.current });
  }, []);

  const handleRawTextChange = useCallback(
    (nextRaw: string) => {
      latestRawTextRef.current = nextRaw;
      const now = Date.now();
      lastHandoffTsRef.current = now;
      saveCraftOverlayHandoff({ selection, rawText: nextRaw });
    },
    [selection],
  );

  const handleFocusMain = useCallback(
    async (action: 'open-guide' | 'open-simulator' | 'ask-ai-coach', prompt?: string) => {
      saveCraftOverlayHandoff({ selection, rawText: latestRawTextRef.current });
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
    [isDesktop, selection],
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
      } catch (err) {
        setNotice({
          tone: 'crimson',
          text: `오버레이 위치 초기화에 실패했습니다: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    } else {
      setNotice({ tone: 'jade', text: '오버레이 기본 크기(480×820)로 초기화되었습니다.' });
    }
  }, [isDesktop]);

  // Read-only AppStore projection for CraftGuidePanel inside the overlay window.
  const overlayStore = useMemo<AppStore>(
    () =>
      ({
        isDesktop,
        selectedLeague: ctx.selectedLeague,
        marketRates: ctx.marketRates,
        craftExchange: ctx.craftExchange,
        pob2State: effectivePob2State,
        pob2Bundle,
        pobPrecise: undefined,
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
      effectivePob2State,
      handleFocusMain,
      isDesktop,
      pob2Bundle,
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
      data-click-through={String(status.clickThrough)}
    >
      <header className="craft-overlay-header">
        <div
          className="craft-overlay-drag-zone"
          data-tauri-drag-region
          title="여기를 끌어 오버레이 창 위치를 옮기세요"
        >
          <GripHorizontal size={14} style={{ color: 'var(--gold)', flexShrink: 0 }} aria-hidden="true" />
          <span className="craft-overlay-title" data-tauri-drag-region>
            제작 가이드 오버레이
          </span>
          <span className="tag tag-quiet" style={{ fontSize: 10, padding: '1px 5px' }}>
            {PLATFORM_LABEL_KO[status.platform]}
          </span>
        </div>

        <div className="craft-overlay-controls">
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

          <button
            type="button"
            className={`craft-overlay-icon-btn ${status.pinnedAllSpaces ? 'active' : ''}`}
            aria-pressed={status.pinnedAllSpaces}
            aria-label={status.pinnedAllSpaces ? '모든 스페이스 고정 끄기' : '모든 스페이스/전체 화면 위 고정'}
            title={
              status.platform === 'macos'
                ? 'macOS 모든 스페이스 및 전체 화면 위 표시'
                : '항상 게임 창 위에 표시 (전체 창 모드 권장)'
            }
            onClick={() => void applyUpdate({ pinnedAllSpaces: !status.pinnedAllSpaces })}
          >
            {status.pinnedAllSpaces ? <Pin size={13} /> : <PinOff size={13} />}
          </button>

          <button
            type="button"
            className="craft-overlay-icon-btn"
            aria-label="오버레이 위치·크기 초기화"
            title="오버레이 기본 위치 및 크기(480×820)로 복원"
            onClick={() => void handleResetBounds()}
          >
            <RotateCcw size={13} />
          </button>

          <button
            type="button"
            className="craft-overlay-icon-btn"
            aria-label="메인 창 제작 가이드로 열기"
            title="전체 창(메인 앱)에서 이어서 보기"
            onClick={() => void handleFocusMain('open-guide')}
          >
            <Maximize2 size={13} />
          </button>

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
              className="btn btn-sm"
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
            className="btn btn-sm btn-ghost"
            aria-label="안내 닫기"
            onClick={() => setNotice(null)}
          >
            <X size={12} />
          </button>
        </div>
      )}

      <main className="craft-overlay-body">
        {db ? (
          <CraftGuidePanel
            store={overlayStore}
            db={db}
            selection={selection}
            onChange={handleSelectionChange}
            onOpenSimulator={() => void handleFocusMain('open-simulator')}
            initialRawText={handoffSignal?.rawText ?? ''}
            initialRawTextVersion={handoffSignal?.version}
            onConsumeInitialRawText={() => setHandoffSignal(null)}
            onRawTextChange={handleRawTextChange}
            compact
          />
        ) : dbError ? (
          <div className="panel panel-body" role="alert">
            제작 DB를 불러오지 못했습니다: {dbError}
          </div>
        ) : (
          <div className="panel panel-body" role="status">
            제작 가이드 오버레이를 준비하는 중입니다…
          </div>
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
        {shortcutsActive && (
          <span className="craft-overlay-shortcuts mono">
            표시 {status.toggleShortcut} · 통과 {status.clickThroughShortcut}
          </span>
        )}
      </footer>
    </div>
  );
}
