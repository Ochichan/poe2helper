import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useAgentControl } from './agent/useAgentControl';
import { CraftOverlayProvider } from './store/craftOverlayContext';
import { CraftWorkbenchProvider, useCraftWorkbench } from './store/craftWorkbench';
import { AppShell } from './components/AppShell';
import { createDrafts, DraftContext } from './store/aiDrafts';
import { useAppStore } from './store/useAppStore';
import {
  APP_SHORTCUTS_CHANGED_EVENT,
  loadAppShortcutConfig,
  matchFocusShortcutAction,
  type AppShortcutConfig,
} from './services/appShortcutManager';
import {
  loadCraftOverlayHandoff,
  saveCraftOverlayMarketSnapshot,
  setPendingMainGuideHandoff,
} from './services/craftOverlaySync';
import {
  isCraftOverlayWindow,
  subscribeCraftOverlayMainAction,
} from './services/nativeBridge';
import { isImeComposing } from './utils/ime';

const AiCoachView = lazy(() => import('./views/AiCoachView').then((m) => ({ default: m.AiCoachView })));
const BuildView = lazy(() => import('./views/BuildView').then((m) => ({ default: m.BuildView })));
const CampaignView = lazy(() => import('./views/CampaignView').then((m) => ({ default: m.CampaignView })));
const CheatsheetView = lazy(() => import('./views/CheatsheetView').then((m) => ({ default: m.CheatsheetView })));
const CommandView = lazy(() => import('./views/CommandView').then((m) => ({ default: m.CommandView })));
const CompactHudView = lazy(() => import('./views/CompactHudView').then((m) => ({ default: m.CompactHudView })));
const CraftOverlayView = lazy(() => import('./views/CraftOverlayView').then((m) => ({ default: m.CraftOverlayView })));
const ReforgeView = lazy(() => import('./views/ReforgeView').then((m) => ({ default: m.ReforgeView })));
const RegexView = lazy(() => import('./views/RegexView').then((m) => ({ default: m.RegexView })));
const ShopView = lazy(() => import('./views/ShopView').then((m) => ({ default: m.ShopView })));
const SquadView = lazy(() => import('./views/SquadView').then((m) => ({ default: m.SquadView })));

function ViewLoadingFallback() {
  return (
    <div
      className="panel panel-body"
      role="status"
      aria-live="polite"
      style={{ margin: '16px auto', maxWidth: 420, textAlign: 'center', color: 'var(--text-muted)' }}
    >
      화면을 불러오는 중입니다…
    </div>
  );
}

export function App() {
  if (isCraftOverlayWindow()) {
    return (
      <Suspense fallback={null}>
        <CraftOverlayView />
      </Suspense>
    );
  }
  return (
    <CraftOverlayProvider>
      <CraftWorkbenchProvider>
        <Workspace />
      </CraftWorkbenchProvider>
    </CraftOverlayProvider>
  );
}

function Workspace() {
  const store = useAppStore();
  const { select: selectCraftWorkbench } = useCraftWorkbench();
  const account = store.squadUser ? JSON.stringify([store.serverUrl, store.squadUser.id]) : '';
  const drafts = useMemo(createDrafts, [account]);
  useEffect(() => {
    drafts.retain(store.aiThreads.map((thread) => thread.id));
  }, [drafts, store.aiThreads]);
  // Lives here and not in the shell, so the CLI keeps working while the mini overlay is shown.
  const agent = useAgentControl(store);
  const [jumpNode, setJumpNode] = useState<{ id: string; nonce: number } | null>(null);

  useEffect(() => {
    if (store.aiTreeJumpRequest) {
      setJumpNode({ id: store.aiTreeJumpRequest.nodeId, nonce: store.aiTreeJumpRequest.nonce });
    }
  }, [store.aiTreeJumpRequest]);

  // Mirror display preferences to <html> so modals, portals, and CompactHudView inherit font scale and density.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.fontScale = store.displayPrefs.fontScale;
    document.documentElement.dataset.density = store.displayPrefs.density;
  }, [store.displayPrefs.fontScale, store.displayPrefs.density]);

  const storeRef = useRef(store);
  storeRef.current = store;
  const selectCraftRef = useRef(selectCraftWorkbench);
  selectCraftRef.current = selectCraftWorkbench;

  // Share live market rates, GGG exchange quotes, unique snapshot, and selected league with the craft overlay window without mutating STORAGE_KEY from overlay.
  useEffect(() => {
    saveCraftOverlayMarketSnapshot(
      store.selectedLeague,
      store.marketRates,
      store.craftExchange,
      store.uniqueMarketSnapshot,
    );
  }, [store.selectedLeague, store.marketRates, store.craftExchange, store.uniqueMarketSnapshot]);

  // Handle handoff actions requested from the secondary Craft Overlay window (simulator / guide / AI coach).
  useEffect(() => {
    if (!store.isDesktop) return;
    let active = true;
    let unsub: (() => void) | null = null;
    void subscribeCraftOverlayMainAction((payload) => {
      if (!active) return;
      const currentStore = storeRef.current;
      const handoff = loadCraftOverlayHandoff();
      if (handoff) {
        selectCraftRef.current(handoff.selection, { syncOverlay: false, preserveRawText: true });
      }
      window.dispatchEvent(new CustomEvent('wl:close-shell-modals'));
      if (payload.action === 'open-simulator') {
        if (currentStore.isCompactHud) void currentStore.toggleCompactHud('reforge');
        currentStore.setActiveView('reforge');
        currentStore.setReforgeSubTab('craft');
      } else if (payload.action === 'open-guide') {
        if (handoff) setPendingMainGuideHandoff(handoff.rawText);
        if (currentStore.isCompactHud) void currentStore.toggleCompactHud('reforge');
        currentStore.setActiveView('reforge');
        currentStore.setReforgeSubTab('guide');
      } else if (payload.action === 'ask-ai-coach' && payload.prompt?.trim()) {
        if (currentStore.isCompactHud) void currentStore.toggleCompactHud();
        void currentStore.sendAiMessage(payload.prompt, { openDrawer: true });
      }
    }).then((off) => {
      if (!active) off();
      else unsub = off;
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [store.isDesktop]);

  // Opt-in focus-only shortcuts (default OFF, zero clipboard read, zero game input — GGG ToS 3.30.0).
  useEffect(() => {
    let cachedCfg: AppShortcutConfig = loadAppShortcutConfig();
    const onShortcutsChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<AppShortcutConfig | undefined>).detail;
      cachedCfg = detail && typeof detail === 'object' ? detail : loadAppShortcutConfig();
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === null || ev.key === 'wl.shortcuts.focusOnly.v1') {
        cachedCfg = loadAppShortcutConfig();
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || isImeComposing(ev) || ev.repeat) return;
      if (!cachedCfg.enabled) return;
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;
      const action = matchFocusShortcutAction(cachedCfg, ev);
      if (!action) return;
      const currentStore = storeRef.current;
      if (action === 'toggle_compact_hud' && !currentStore.isDesktop) return;
      ev.preventDefault();
      if (action === 'focus_appraisal') {
        if (currentStore.isCompactHud) void currentStore.toggleCompactHud('reforge');
        currentStore.setActiveView('reforge');
        currentStore.setReforgeSubTab('appraise');
      } else if (action === 'focus_craft_guide') {
        if (currentStore.isCompactHud) void currentStore.toggleCompactHud('reforge');
        currentStore.setActiveView('reforge');
        currentStore.setReforgeSubTab('guide');
      } else if (action === 'toggle_compact_hud') {
        void currentStore.toggleCompactHud();
      } else if (action === 'open_cheatsheet') {
        if (currentStore.isCompactHud) void currentStore.toggleCompactHud('cheatsheet');
        currentStore.setActiveView('cheatsheet');
      } else if (action === 'focus_map_ledger') {
        if (currentStore.isCompactHud) void currentStore.toggleCompactHud('campaign');
        currentStore.setActiveView('campaign');
        currentStore.setCampaignSubTab('atlas');
      }
    };
    window.addEventListener(APP_SHORTCUTS_CHANGED_EVENT, onShortcutsChanged);
    window.addEventListener('storage', onStorage);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(APP_SHORTCUTS_CHANGED_EVENT, onShortcutsChanged);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handleJumpToTreeNode = (id: string) =>
    setJumpNode((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }));

  if (store.isCompactHud || store.activeView === 'hud') {
    return (
      <Suspense fallback={<ViewLoadingFallback />}>
        <CompactHudView store={store} />
      </Suspense>
    );
  }

  return (
    <DraftContext.Provider value={drafts}>
      <AppShell
        store={store}
        agent={agent}
        onJumpToTreeNode={handleJumpToTreeNode}
      >
        <Suspense fallback={<ViewLoadingFallback />}>
          {store.activeView === 'shop' && <ShopView key={store.selectedLeague} store={store} />}
          {store.activeView === 'command' && <CommandView store={store} />}
          {store.activeView === 'build' && <BuildView store={store} jumpNode={jumpNode} />}
          {store.activeView === 'ai' && <AiCoachView store={store} onJumpToTreeNode={handleJumpToTreeNode} />}
          {store.activeView === 'reforge' && <ReforgeView store={store} />}
          {store.activeView === 'campaign' && <CampaignView store={store} />}
          {store.activeView === 'cheatsheet' && <CheatsheetView store={store} />}
          {store.activeView === 'regex' && <RegexView store={store} />}
          {store.activeView === 'squad' && <SquadView store={store} initialSubTab="hub" />}
        </Suspense>
      </AppShell>
    </DraftContext.Provider>
  );
}

export default App;
