import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  INITIAL_ALLOCATED_NODES,
  INITIAL_BUILD_CALC,
  INITIAL_OFFICIAL_BUILD_GUIDE,
  type BuildCalculatorState,
  type OfficialBuildGuide,
} from '../data/buildData';
import { INITIAL_CAMPAIGN_STEPS, INITIAL_MAP_RUNS } from '../data/campaignData';
import { CHEAT_SHEETS } from '../data/cheatsheetData';
import { INITIAL_COMMANDERS, INITIAL_LEDGER } from '../data/conquestData';
import { BUILD_REFORGE_PRESETS, SAMPLE_CLIPBOARD_ITEMS } from '../data/reforgeData';
import { INITIAL_DEATH_LOGS, type DeathLogEntry } from '../data/squadData';
import { INITIAL_TRADE_WATCHLIST } from '../data/tradeData';
import { calculateBuildStats, serializeOfficialBuildJson } from '../engine/buildCalcEngine';
import { guessDeathContent, matchCheatSheetForZone, topDangers } from '../engine/cheatsheetEngine';
import { appendCampaignSessionEvent, isCampaignSessionEventDuplicate, parseClientLogLine } from '../engine/clientLogParser';
import { analyzeDeaths, migrateDeathLogs } from '../engine/deathAnalysisEngine';
import { parsePoe2ItemText } from '../engine/itemParser';
import { evaluateReforge } from '../engine/reforgeEngine';
import { buildPoe2Regex } from '../engine/regexEngine';
import { createCompletedMapRun, normalizeCommanders } from '../engine/telemetryEngine';
import { createTradeLedgerEntry } from '../engine/tradeLedgerEngine';
import {
  detectBuildPlannerDir,
  detectClientLogPath,
  isTauriRuntime,
  listBuildFiles,
  readBuildFile,
  setCompactHudWindow,
  startLogWatcher,
  stopLogWatcher,
  subscribeLogEvents,
  writeBuildFile,
} from '../services/nativeBridge';
import { playHideoutChime } from '../services/soundAlert';
import { getDefaultServerUrl } from '../services/squadApi';
import type { BuildProposal } from '../types/ai';
import type { DeathDamageType, DeathDefenceSnapshot } from '../types/cheatsheet';
import type {
  BloodvialId,
  ClientLogEvent,
  MapRunPlan,
  SquadSharedItem,
  SquadUser,
  TradeWatchItem,
  ViewId,
} from '../types/poe2';
import {
  createCleanCampaignSteps,
  createCleanCommanders,
  DEATH_MOD_LABELS,
  DEFAULT_DISPLAY_PREFS,
  DEMO_SHARED_ITEMS,
  DEMO_SQUAD_MEMBERS,
  INITIAL_PRICE_ALERTS,
  loadPersisted,
  readInitialView,
  readSubTabParam,
  STORAGE_KEY,
  type DatasetPayload,
  type ToastTone,
} from './slices/storePersistence';
import { useAiCoachSlice } from './slices/useAiCoachSlice';
import { useMarketSlice } from './slices/useMarketSlice';
import { usePlayLedgerSlice } from './slices/usePlayLedgerSlice';
import { usePob2BuildSlice } from './slices/usePob2BuildSlice';
import { createEmptyDatasetPayload, useSquadSlice } from './slices/useSquadSlice';

export type { DatasetPayload } from './slices/storePersistence';

export function useAppStore() {
  const saved = useMemo(() => loadPersisted(), []);
  const initialTab = useMemo(() => readSubTabParam(), []);

  // Navigation & shell UI state
  const [activeView, setActiveViewState] = useState<ViewId>(() => readInitialView());
  const [commandSubTab, setCommandSubTab] = useState<'dispatch' | 'trade'>(() =>
    new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '').get('view') === 'trade' ||
    initialTab === 'trade'
      ? 'trade'
      : 'dispatch',
  );
  const [campaignSubTab, setCampaignSubTab] = useState<'campaign' | 'atlas' | 'deaths'>(() =>
    initialTab === 'atlas' ? 'atlas' : initialTab === 'deaths' ? 'deaths' : 'campaign',
  );
  const [buildSubTab, setBuildSubTab] = useState<
    'vault' | 'tree' | 'skills' | 'gear' | 'config' | 'calcs' | 'trade' | 'guide' | 'compare' | 'history'
  >(() =>
    initialTab === 'calc' || initialTab === 'skills'
      ? 'skills'
      : initialTab === 'vault' || initialTab === 'home'
        ? 'vault'
        : initialTab === 'gear'
          ? 'gear'
          : initialTab === 'config'
            ? 'config'
            : initialTab === 'calcs'
              ? 'calcs'
              : initialTab === 'trade'
                ? 'trade'
                : initialTab === 'compare'
                  ? 'compare'
                  : initialTab === 'history'
                    ? 'history'
                    : initialTab === 'guide'
                      ? 'guide'
                      : 'tree',
  );
  const [reforgeSubTab, setReforgeSubTab] = useState<'appraise' | 'market' | 'bridge' | 'db' | 'craft'>(() =>
    initialTab === 'db' || initialTab === 'craft' || initialTab === 'market' || initialTab === 'bridge' ? initialTab : 'appraise',
  );
  const [isCompactHud, setIsCompactHud] = useState<boolean>(() => readInitialView() === 'hud');
  const [aiDrawerOpen, setAiDrawerOpen] = useState<boolean>(false);
  const [serverUrl, setServerUrlState] = useState<string>(() => getDefaultServerUrl());

  // Toast notifications
  const [toastMessage, setToastMessage] = useState<{
    id: string;
    tone: ToastTone;
    title: string;
    detail: string;
    createdAt: number;
  } | null>(null);

  const pushToast = useCallback((tone: ToastTone, title: string, detail: string) => {
    const now = Date.now();
    const id = `toast-${now}`;
    setToastMessage({ id, tone, title, detail, createdAt: now });
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const durationMs = toastMessage.tone === 'jade' ? 3200 : 5000;
    const timer = window.setTimeout(() => {
      setToastMessage((prev) => (prev?.id === toastMessage.id ? null : prev));
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  // Desktop environment & Client.txt telemetry state
  const isDesktop = isTauriRuntime();
  const [clientLogPath, setClientLogPath] = useState(saved.clientLogPath ?? '');
  const [receivedLogZone, setReceivedLogZone] = useState('');
  const watcherRequest = useRef(0);
  const [buildPlannerDir, setRawBuildPlannerDir] = useState<string>(
    saved.buildPlannerDir ?? '',
  );
  const [localBuildFiles, setLocalBuildFiles] = useState<string[]>([]);
  const buildPlannerDirRef = useRef(buildPlannerDir);
  const buildPlannerScan = useRef(0);
  const refreshLocalBuildFiles = useCallback(async () => {
    const request = ++buildPlannerScan.current;
    const dir = buildPlannerDirRef.current;
    const files = isDesktop && dir.trim() ? await listBuildFiles(dir) : [];
    if (request === buildPlannerScan.current) setLocalBuildFiles(files);
  }, [isDesktop]);
  const setBuildPlannerDir = useCallback(
    async (dir: string) => {
      if (dir !== buildPlannerDirRef.current) {
        buildPlannerDirRef.current = dir;
        setRawBuildPlannerDir(dir);
        setLocalBuildFiles([]);
      }
      await refreshLocalBuildFiles();
    },
    [refreshLocalBuildFiles],
  );
  const [logWatchActive, setLogWatchActive] = useState<boolean>(false);
  const logWatchActiveRef = useRef(logWatchActive);
  logWatchActiveRef.current = logWatchActive;
  const [hideoutSoundEnabled, setHideoutSoundEnabled] = useState<boolean>(saved.hideoutSoundEnabled ?? true);

  const [currentZone, setCurrentZone] = useState<string>('로그 감시 대기 중');
  const [isInHideout, setIsInHideout] = useState<boolean>(false);
  const [characterLevel, setCharacterLevel] = useState<number>(0);
  const [sessionDeaths, setSessionDeaths] = useState<number>(0);
  const [zoneEnteredAt, setZoneEnteredAt] = useState<number>(() => Date.now());
  const [recentEvents, setRecentEvents] = useState<ClientLogEvent[]>([]);
  const [pendingHideoutSec, setPendingHideoutSec] = useState<number>(0);

  // Reforge appraisal & legacy build guide state
  const [selectedBuildId, setSelectedBuildId] = useState<string>(saved.selectedBuildId ?? BUILD_REFORGE_PRESETS[0].id);
  const [selectedBloodvial, setSelectedBloodvial] = useState<BloodvialId>(saved.selectedBloodvial ?? 'none');
  const [activeItemText, setActiveItemText] = useState<string>(saved.activeItemText ?? '');
  const [markedModId, setMarkedModId] = useState<string | null>(saved.markedModId ?? null);
  const [deathLogs, setDeathLogs] = useState<DeathLogEntry[]>(() => migrateDeathLogs(saved.deathLogs ?? []));
  const [allocatedNodes, setAllocatedNodes] = useState<string[]>(saved.allocatedNodes ?? INITIAL_ALLOCATED_NODES);
  const [buildCalc, setBuildCalc] = useState<BuildCalculatorState>(saved.buildCalc ?? INITIAL_BUILD_CALC);
  const [officialBuildGuide, setOfficialBuildGuide] = useState<OfficialBuildGuide>(
    saved.officialBuildGuide ?? INITIAL_OFFICIAL_BUILD_GUIDE,
  );

  // Cross-slice refs & demo-mode state
  const [isDemoDataActive, setIsDemoDataActive] = useState<boolean>(false);
  const isDemoDataActiveRef = useRef<boolean>(false);
  const hydratingRef = useRef(false);
  const hydratingGenRef = useRef(0);
  const aiProposalsRef = useRef<BuildProposal[]>([]);
  const storeSelfRef = useRef<AppStore | null>(null);
  const demoBackupRef = useRef<{
    payload: DatasetPayload;
    watchlist: TradeWatchItem[];
    squadMembers: SquadUser[];
    sharedItems: SquadSharedItem[];
    currentZone: string;
    isInHideout: boolean;
    zoneEnteredAt: number;
    sessionDeaths: number;
  } | null>(null);

  const currentZoneRef = useRef(currentZone);
  currentZoneRef.current = currentZone;
  const isInHideoutRef = useRef(isInHideout);
  isInHideoutRef.current = isInHideout;
  const syncZoneTelemetry = useCallback((zone: string, hideout: boolean, enteredAt: number) => {
    currentZoneRef.current = zone;
    isInHideoutRef.current = hideout;
    setCurrentZone(zone);
    setIsInHideout(hideout);
    setZoneEnteredAt(enteredAt);
  }, []);
  const observedZoneEntry = useRef<{ at: number; timestamp: string } | null>(null);
  const hideoutSoundRef = useRef(hideoutSoundEnabled);
  hideoutSoundRef.current = hideoutSoundEnabled;
  const pendingHideoutSecRef = useRef(pendingHideoutSec);
  pendingHideoutSecRef.current = pendingHideoutSec;
  const characterLevelRef = useRef(characterLevel);
  characterLevelRef.current = characterLevel;
  const logCharacterRef = useRef(saved.pob2State?.buildName || '캐릭터 미지정');
  const pendingMapPlanRef = useRef<MapRunPlan | null>(null);
  const defenceRef = useRef<DeathDefenceSnapshot | null>(null);
  // Cleared on zone exit; hideout entry stamps onto run.
  const zoneDeathIdsRef = useRef<string[]>([]);
  // Deaths ingested this session (excludes manual/saved logs).
  const countedDeathIdsRef = useRef<Set<string>>(new Set());
  // Session-only death id -> map run id mapping.
  const deathRunIdsRef = useRef<Map<string, string>>(new Map());
  const deathSeqRef = useRef(0);
  const deathLogsRef = useRef(deathLogs);
  deathLogsRef.current = deathLogs;

  const selectedBuild = useMemo(
    () => BUILD_REFORGE_PRESETS.find((b) => b.id === selectedBuildId) ?? BUILD_REFORGE_PRESETS[0],
    [selectedBuildId],
  );
  const parsedItem = useMemo(() => parsePoe2ItemText(activeItemText, selectedBuild), [activeItemText, selectedBuild]);
  const effectiveMarkedModId = useMemo(
    () => (markedModId && parsedItem?.mods.some((m) => m.id === markedModId) ? markedModId : null),
    [markedModId, parsedItem],
  );
  useEffect(() => {
    if (markedModId !== null && effectiveMarkedModId === null) setMarkedModId(null);
  }, [markedModId, effectiveMarkedModId]);
  const reforgeEval = useMemo(
    () => (parsedItem ? evaluateReforge(parsedItem, effectiveMarkedModId, selectedBuild, selectedBloodvial) : null),
    [parsedItem, effectiveMarkedModId, selectedBuild, selectedBloodvial],
  );
  const buildCalcResult = useMemo(
    () => calculateBuildStats(buildCalc, allocatedNodes),
    [buildCalc, allocatedNodes],
  );

  // Routing
  const prevViewBeforeHudRef = useRef<ViewId>('build');
  const setActiveView = useCallback((view: ViewId) => {
    if (view !== 'hud') prevViewBeforeHudRef.current = view;
    if (view === 'ai') setAiDrawerOpen(false);
    setActiveViewState(view);
    setIsCompactHud(view === 'hud');
    setToastMessage((prev) => {
      if (!prev) return null;
      if (prev.tone === 'crimson') return prev;
      // Preserve fresh toasts triggered alongside navigation (e.g. import, onboarding, quick actions).
      if (Date.now() - prev.createdAt < 2500) return prev;
      return null;
    });
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('view', view);
        url.searchParams.delete('tab');
        window.history.replaceState({}, '', url.toString());
      } catch {
        // Restricted history environments (e.g. sandboxed iframe/custom protocol)
      }
    }
  }, []);

  const toggleCompactHud = useCallback(async (returnToView?: ViewId) => {
    const next = !isCompactHud;
    setIsCompactHud(next);
    if (next && activeView !== 'hud') {
      prevViewBeforeHudRef.current = activeView;
    }
    const targetView: ViewId = next ? 'hud' : (returnToView ?? prevViewBeforeHudRef.current ?? 'build');
    setActiveViewState(targetView);
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('view', targetView);
        url.searchParams.delete('tab');
        window.history.replaceState({}, '', url.toString());
      } catch {
        // Restricted history environments
      }
    }
    await setCompactHudWindow(next);
  }, [activeView, isCompactHud]);

  // Domain Slice 1: Market, League & Listing Collection
  const market = useMarketSlice({
    savedPriceAlerts: saved.priceAlerts,
    isDesktop,
    serverUrl,
    pushToast,
  });

  // Domain Slice 2: Play Ledger (Commanders, Campaign, Map Runs, Cheatsheets, Trade Ledger, Regex, Checklist)
  const playLedger = usePlayLedgerSlice({
    saved,
    currentZone,
    isDemoDataActive,
    isDemoDataActiveRef,
    logCharacterRef,
    selectedLeagueRef: market.selectedLeagueRef,
    marketRatesRef: market.marketRatesRef,
    pushToast,
  });

  // Domain Slice 3: PoB2 Build Planner, Vault, History, Compare & Precise Engine
  const pob2 = usePob2BuildSlice({
    saved,
    activeView,
    aiDrawerOpen,
    logWatchActive,
    isCompactHud,
    selectedBuild,
    aiProposalsRef,
    setOfficialBuildGuide,
    pushToast,
  });

  // Domain Slice 4: AI Coach, Model Sync, Proposals & A2UI Actions
  const ai = useAiCoachSlice({
    pob2State: pob2.pob2State,
    pob2StateRef: pob2.pob2StateRef,
    setPob2State: pob2.setPob2State,
    pob2Bundle: pob2.pob2Bundle,
    pobPreciseCommit: pob2.pobPrecise.view.pobCommit,
    pob2HistoryState: pob2.pob2HistoryState,
    pob2HistoryRef: pob2.pob2HistoryRef,
    undoPob2Build: pob2.undoPob2Build,
    setPob2CompareRefState: pob2.setPob2CompareRefState,
    setPob2CompareFromProposal: pob2.setPob2CompareFromProposal,
    aiProposalsRef,
    storeSelfRef,
    setAiDrawerOpen,
    setActiveView,
    setBuildSubTab,
    setCheatSheetId: playLedger.setCheatSheetId,
    saveRegexQuickslot: playLedger.saveRegexQuickslot,
    pushToast,
  });

  // Unified Dataset Snapshot / Hydration for local persistence & squad cloud sync
  const snapshotPayload = useCallback(
    (): DatasetPayload => ({
      commanders: playLedger.commanders,
      ledger: playLedger.ledger,
      fortressGoldReserve: playLedger.fortressGoldReserve,
      campaignSteps: playLedger.campaignSteps,
      campaignSessions: playLedger.campaignSessions,
      mapRuns: playLedger.mapRuns,
      mapRunPlan: playLedger.mapRunPlan,
      mapRunPlanPresets: playLedger.mapRunPlanPresets,
      deathLogs,
      tradePresets: playLedger.tradePresets,
      selectedBuildId,
      selectedBloodvial,
      activeItemText,
      markedModId,
      allocatedNodes,
      buildCalc,
      officialBuildGuide,
      savedRegexSlots: playLedger.savedRegexSlots,
      launchChecklist: playLedger.launchChecklist,
      priceAlerts: market.priceAlerts,
      pob2State: pob2.pob2State,
      savedBuilds: pob2.savedBuilds,
      activeSavedBuildId: pob2.activeSavedBuildId,
      displayPrefs: pob2.displayPrefs,
      cheatNotes: playLedger.cheatNotes,
      cheatPins: playLedger.cheatPins,
      buildProfile: playLedger.buildProfile,
    }),
    [
      playLedger.commanders,
      playLedger.ledger,
      playLedger.fortressGoldReserve,
      playLedger.campaignSteps,
      playLedger.campaignSessions,
      playLedger.mapRuns,
      playLedger.mapRunPlan,
      playLedger.mapRunPlanPresets,
      deathLogs,
      playLedger.tradePresets,
      selectedBuildId,
      selectedBloodvial,
      activeItemText,
      markedModId,
      allocatedNodes,
      buildCalc,
      officialBuildGuide,
      playLedger.savedRegexSlots,
      playLedger.launchChecklist,
      market.priceAlerts,
      pob2.pob2State,
      pob2.savedBuilds,
      pob2.activeSavedBuildId,
      pob2.displayPrefs,
      playLedger.cheatNotes,
      playLedger.cheatPins,
      playLedger.buildProfile,
    ],
  );

  const slicesRef = useRef({ market, playLedger, pob2 });
  slicesRef.current = { market, playLedger, pob2 };

  const applyDatasetPayload = useCallback(
    (
      rawPayload: Partial<DatasetPayload>,
      options?: { resetEmpty?: boolean; skipHydrationSuppress?: boolean; isLocalRestore?: boolean },
    ) => {
      const { market: m, playLedger: pl, pob2: p2 } = slicesRef.current;
      const gen = ++hydratingGenRef.current;
      hydratingRef.current = !options?.skipHydrationSuppress;
      const prevDemoBackup = demoBackupRef.current;
      isDemoDataActiveRef.current = false;
      setIsDemoDataActive(false);
      demoBackupRef.current = null;
      if (prevDemoBackup) {
        pl.setWatchlist(prevDemoBackup.watchlist);
        if (!logWatchActiveRef.current) {
          syncZoneTelemetry(prevDemoBackup.currentZone, prevDemoBackup.isInHideout, prevDemoBackup.zoneEnteredAt);
        }
        setSessionDeaths(prevDemoBackup.sessionDeaths);
      }
      p2.presetApplyGenRef.current += 1;
      const p: Partial<DatasetPayload> =
        options?.resetEmpty && Object.keys(rawPayload).length === 0 ? createEmptyDatasetPayload() : rawPayload;
      if (Array.isArray(p.commanders)) {
        const nextCmds = normalizeCommanders(p.commanders, Date.now());
        pl.commandersRef.current = nextCmds;
        pl.setCommanders(nextCmds);
      }
      if (Array.isArray(p.ledger)) pl.setLedger(p.ledger);
      if (typeof p.fortressGoldReserve === 'number') pl.setFortressGoldReserve(p.fortressGoldReserve);
      if (Array.isArray(p.campaignSteps)) pl.setCampaignSteps(p.campaignSteps);
      if (Array.isArray(p.campaignSessions)) {
        pl.campaignSessionsRef.current = p.campaignSessions;
        pl.setCampaignSessions(p.campaignSessions);
      }
      if (Array.isArray(p.mapRuns)) pl.replaceMapRunsFromCloud(p.mapRuns, { isLocalRestore: options?.isLocalRestore });
      if (p.mapRunPlan && typeof p.mapRunPlan === 'object') pl.setMapRunPlan(p.mapRunPlan);
      if (Array.isArray(p.mapRunPlanPresets)) pl.setMapRunPlanPresets(p.mapRunPlanPresets);
      if (Array.isArray(p.deathLogs)) setDeathLogs(migrateDeathLogs(p.deathLogs));
      if (Array.isArray(p.tradePresets)) pl.setTradePresets(p.tradePresets);
      if (typeof p.selectedBuildId === 'string') setSelectedBuildId(p.selectedBuildId);
      if (typeof p.selectedBloodvial === 'string') setSelectedBloodvial(p.selectedBloodvial as BloodvialId);
      if (typeof p.activeItemText === 'string') setActiveItemText(p.activeItemText);
      if (p.markedModId !== undefined) setMarkedModId(p.markedModId);
      if (Array.isArray(p.allocatedNodes)) setAllocatedNodes(p.allocatedNodes);
      if (p.buildCalc) setBuildCalc(p.buildCalc);
      if (p.officialBuildGuide) setOfficialBuildGuide(p.officialBuildGuide);
      if (Array.isArray(p.savedRegexSlots)) pl.setSavedRegexSlots(p.savedRegexSlots);
      if (Array.isArray(p.launchChecklist)) pl.setLaunchChecklist(p.launchChecklist);
      if (Array.isArray(p.priceAlerts)) m.setPriceAlerts(p.priceAlerts);
      if (p.pob2State) {
        // React skips the update when the payload is the object already in state, and the flag would then swallow the next edit.
        if (p.pob2State !== p2.pob2StateRef.current) p2.baselineNextRef.current = true;
        p2.pob2StateRef.current = p.pob2State;
        p2.setPob2State(p.pob2State);
      }
      if (Array.isArray(p.savedBuilds)) {
        p2.setSavedBuilds(p.savedBuilds);
        const nextActiveId =
          typeof p.activeSavedBuildId === 'string' && p.savedBuilds.some((b) => b.id === p.activeSavedBuildId)
            ? p.activeSavedBuildId
            : '';
        p2.setActiveSavedBuildId(nextActiveId);
      } else if (typeof p.activeSavedBuildId === 'string') {
        p2.setActiveSavedBuildId(p.activeSavedBuildId);
      }
      if (p.displayPrefs && typeof p.displayPrefs === 'object') {
        p2.setDisplayPrefs({ ...DEFAULT_DISPLAY_PREFS, ...p.displayPrefs });
      }
      if (p.cheatNotes && typeof p.cheatNotes === 'object') pl.setCheatNotes(p.cheatNotes);
      if (Array.isArray(p.cheatPins)) pl.setCheatPins(p.cheatPins);
      if (Array.isArray(p.buildProfile)) pl.setBuildProfile(p.buildProfile);
      if (!options?.skipHydrationSuppress) {
        window.setTimeout(() => {
          if (hydratingGenRef.current === gen) hydratingRef.current = false;
        }, 300);
      }
    },
    [syncZoneTelemetry],
  );

  const [saveFailed, setSaveFailed] = useState(false);
  // Local persistence (paused while previewing demo data so saved progress is never overwritten)
  useEffect(() => {
    if (isDemoDataActive || isDemoDataActiveRef.current) return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...snapshotPayload(), clientLogPath, buildPlannerDir, hideoutSoundEnabled }),
      );
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }, [snapshotPayload, clientLogPath, buildPlannerDir, hideoutSoundEnabled, isDemoDataActive]);

  const getRealSnapshotPayload = useCallback(
    () => demoBackupRef.current?.payload ?? snapshotPayload(),
    [snapshotPayload],
  );

  // Domain Slice 5: Squad Auth, Cloud Datasets, Shared Board & Public Short Links
  const squad = useSquadSlice({
    serverUrl,
    setServerUrlState,
    snapshotPayload,
    getRealSnapshotPayload,
    applyDatasetPayload,
    hydratingRef,
    isDemoDataActive,
    isDemoDataActiveRef,
    currentZone,
    characterLevel,
    pob2State: pob2.pob2State,
    pob2Bundle: pob2.pob2Bundle,
    startupDefaultJsonRef: pob2.startupDefaultJsonRef,
    createBlankBuildInVault: pob2.createBlankBuildInVault,
    loadExternalBuildIntoWorkspace: pob2.loadExternalBuildIntoWorkspace,
    exitDemoMode: () => storeSelfRef.current?.clearDemoData(),
    cheatNotes: playLedger.cheatNotes,
    setCampaignSteps: playLedger.setCampaignSteps,
    setSavedRegexSlots: playLedger.setSavedRegexSlots,
    setAllocatedNodes,
    setBuildCalc,
    setOfficialBuildGuide,
    setCheatNotes: playLedger.setCheatNotes,
    setActiveView,
    setBuildSubTab,
    pushToast,
  });

  // Demo mode preview / restore
  const loadDemoData = useCallback(() => {
    if (!isDemoDataActiveRef.current) {
      demoBackupRef.current = {
        payload: snapshotPayload(),
        watchlist: playLedger.watchlist,
        squadMembers: squad.squadMembers,
        sharedItems: squad.sharedItems,
        currentZone,
        isInHideout,
        zoneEnteredAt,
        sessionDeaths,
      };
    }
    isDemoDataActiveRef.current = true;
    setIsDemoDataActive(true);
    const demoCommanders = normalizeCommanders(INITIAL_COMMANDERS, Date.now());
    playLedger.commandersRef.current = demoCommanders;
    playLedger.setCommanders(demoCommanders);
    playLedger.setLedger(INITIAL_LEDGER);
    playLedger.setFortressGoldReserve(68400);
    setActiveItemText(SAMPLE_CLIPBOARD_ITEMS[0].text);
    setMarkedModId('mod-5');
    playLedger.setCampaignSteps(INITIAL_CAMPAIGN_STEPS);
    playLedger.campaignSessionsRef.current = [];
    playLedger.setCampaignSessions([]);
    observedZoneEntry.current = null;
    playLedger.setMapRunPlanPresets([]);
    playLedger.setMapRunPlan({ id: 'next-run', name: '다음 회차', costs: [], strategyTags: [], note: '', updatedAt: '' });
    playLedger.setMapRuns(INITIAL_MAP_RUNS);
    setDeathLogs(migrateDeathLogs(INITIAL_DEATH_LOGS));
    playLedger.setWatchlist(INITIAL_TRADE_WATCHLIST);
    if (!squad.squadUser) {
      squad.setSquadMembers(DEMO_SQUAD_MEMBERS);
      squad.setSharedItems(DEMO_SHARED_ITEMS);
    }
    market.setPriceAlerts(INITIAL_PRICE_ALERTS);
    syncZoneTelemetry('오리아스 사원 구역', false, Date.now() - 142_000);
    pushToast(
      'gold',
      '예시 데이터 불러옴 (저장 일시 중지)',
      '기존 진행도는 보관되며 예시 데이터는 저장되지 않습니다. 상단 [예시 데이터 · 종료] 또는 [설정]에서 언제든 원래 상태로 복원할 수 있습니다.',
    );
  }, [snapshotPayload, playLedger, squad, market, currentZone, isInHideout, zoneEnteredAt, sessionDeaths, syncZoneTelemetry, pushToast]);

  const clearDemoData = useCallback(() => {
    const backup = demoBackupRef.current;
    setRecentEvents([]);
    observedZoneEntry.current = null;
    pendingHideoutSecRef.current = 0;
    setPendingHideoutSec(0);

    if (backup) {
      applyDatasetPayload(backup.payload, { skipHydrationSuppress: true, isLocalRestore: true });
      if (!squad.squadUser) {
        squad.setSquadMembers(backup.squadMembers);
        squad.setSharedItems(backup.sharedItems);
      }
      pushToast('jade', '예시 데이터 종료 · 기존 진행도 복원', '체험 전 저장되어 있던 상태로 복원했습니다.');
      return;
    }

    isDemoDataActiveRef.current = false;
    setIsDemoDataActive(false);
    const cleanCmds = createCleanCommanders();
    playLedger.commandersRef.current = cleanCmds;
    playLedger.setCommanders(cleanCmds);
    playLedger.setLedger([]);
    playLedger.setFortressGoldReserve(0);
    setActiveItemText('');
    setMarkedModId(null);
    playLedger.setCampaignSteps(createCleanCampaignSteps());
    playLedger.setMapRuns([]);
    setDeathLogs([]);
    playLedger.setWatchlist([]);
    if (!squad.squadUser) {
      squad.setSquadMembers([]);
      squad.setSharedItems([]);
    }
    market.setPriceAlerts([]);
    if (!logWatchActive) syncZoneTelemetry('로그 감시 대기 중', false, Date.now());
    setSessionDeaths(0);
    pushToast('jade', '예시 데이터 초기화 완료', '모든 체험용 가상 기록을 비웠습니다.');
  }, [applyDatasetPayload, playLedger, squad, market, logWatchActive, syncZoneTelemetry, pushToast]);

  const canCreateBuildInVault = useCallback(
    (): boolean => pob2.canCreateBuildInVaultForPayload(isDemoDataActiveRef.current ? (demoBackupRef.current?.payload ?? {}) : null),
    [pob2],
  );

  // Defence snapshot & death analytics (computed in usePob2BuildSlice with 1.0 PoB2 priority)
  const defenceNow = pob2.defenceNow;
  defenceRef.current = defenceNow
    ? {
        eleResPct: defenceNow.eleResPct,
        chaosResPct: defenceNow.chaosResPct,
        life: defenceNow.life,
        es: defenceNow.es,
        physMaxHit: defenceNow.physMaxHit,
        eleMaxHit: defenceNow.eleMaxHit,
      }
    : null;

  const deathAnalysis = useMemo(
    () =>
      analyzeDeaths({
        logs: deathLogs,
        defence: defenceNow,
        mapRuns: playLedger.mapRuns,
        modLabels: DEATH_MOD_LABELS,
        sheets: CHEAT_SHEETS,
      }),
    [deathLogs, defenceNow, playLedger.mapRuns],
  );

  // Read-only Client.txt line ingestion (ToS 3.30.0)
  const ingestLogLine = useCallback(
    (rawLine: string, fromWatcher = false) => {
      const evt = parseClientLogLine(rawLine);
      if (!evt) return;
      setRecentEvents((prev) => [evt, ...prev].slice(0, 20));

      if (evt.type === 'whisper' && evt.whisper) {
        const entry = createTradeLedgerEntry(
          {
            id: evt.id,
            timestamp: evt.timestamp,
            loggedAt: evt.loggedAt,
            whisper: evt.whisper,
            rawLine,
          },
          market.marketRatesRef.current,
        );
        playLedger.setTradeLedger((prev) => [entry, ...prev].slice(0, 200));
        return;
      }

      if (evt.type === 'level_up' && evt.level) {
        if (evt.character) logCharacterRef.current = evt.character;
        setCharacterLevel(evt.level);
        pushToast('gold', `레벨 업 · ${evt.level}레벨`, `${evt.character ?? '캐릭터'} 성장이 반영되었습니다.`);
        return;
      }

      if (evt.type === 'death') {
        if (evt.character) logCharacterRef.current = evt.character;
        const deathZone = currentZoneRef.current;
        const now = Date.now();
        const id = `death-${now}-${deathSeqRef.current++}`;
        countedDeathIdsRef.current.add(id);
        zoneDeathIdsRef.current.push(id);
        setSessionDeaths((d) => d + 1);
        setDeathLogs((prev) => [
          {
            id,
            timestamp: evt.timestamp.slice(0, 5),
            zone: deathZone,
            damageType: '미분류',
            mapModNote: '',
            at: now,
            contentId: guessDeathContent(CHEAT_SHEETS, deathZone),
            level: characterLevelRef.current || pob2.pob2StateRef.current.level || 1,
            defence: defenceRef.current ?? undefined,
          },
          ...prev,
        ]);
        pushToast('crimson', '사망 로그 감지', `${deathZone} · 사망 분석 탭에서 피해 속성을 분류하세요.`);
        return;
      }

      if (evt.type === 'zone_enter' && evt.zone && !evt.generatedArea) {
        if (fromWatcher) setReceivedLogZone(evt.zone);
        const owner = { character: logCharacterRef.current, league: market.selectedLeagueRef.current };
        if (isCampaignSessionEventDuplicate(playLedger.campaignSessionsRef.current, evt, owner)) return;
        if (evt.loggedAt != null && observedZoneEntry.current && evt.loggedAt < observedZoneEntry.current.at) return;
        const nextSessions = appendCampaignSessionEvent(playLedger.campaignSessionsRef.current, evt, owner);
        playLedger.campaignSessionsRef.current = nextSessions;
        playLedger.setCampaignSessions(nextSessions);
        const arrival = evt.loggedAt ?? Date.now();
        const previousEntry = observedZoneEntry.current;
        observedZoneEntry.current = { at: arrival, timestamp: evt.timestamp.slice(0, 5) };
        const elapsed = previousEntry && arrival >= previousEntry.at ? Math.floor((arrival - previousEntry.at) / 1000) : null;
        const prevZone = currentZoneRef.current;
        const wasHideout = isInHideoutRef.current;
        if (evt.isMap && pendingMapPlanRef.current === null) {
          pendingMapPlanRef.current = structuredClone(playLedger.mapRunPlanRef.current);
        }

        if (wasHideout) {
          pendingHideoutSecRef.current = elapsed ?? 0;
          setPendingHideoutSec(pendingHideoutSecRef.current);
        } else if (evt.isHideout && previousEntry && elapsed !== null) {
          const hideoutBeforeSec = pendingHideoutSecRef.current;
          const runId = crypto.randomUUID();
          const zoneDeathIds = [...zoneDeathIdsRef.current];
          const run = createCompletedMapRun({
            id: runId,
            zone: prevZone,
            timestamp: previousEntry.timestamp,
            durationSec: elapsed,
            hideoutBeforeSec,
            deaths: zoneDeathIds.length,
            isTrial: matchCheatSheetForZone(CHEAT_SHEETS, prevZone)?.category === 'trial',
          });
          if (run) {
            const enteredPlan = pendingMapPlanRef.current ?? playLedger.mapRunPlanRef.current;
            for (const deathId of zoneDeathIds) deathRunIdsRef.current.set(deathId, runId);
            if (zoneDeathIds.length > 0) {
              const stamped = new Set(zoneDeathIds);
              setDeathLogs((prev) => prev.map((log) => (stamped.has(log.id) && !log.runId ? { ...log, runId } : log)));
            }
            playLedger.setSessionRunIds((prev) => [...prev, runId]);
            const activeSession = playLedger.campaignSessionsRef.current.at(-1);
            playLedger.setMapRuns((prev) => [
              {
                ...run,
                sessionId: activeSession?.id,
                character: logCharacterRef.current,
                league: market.selectedLeagueRef.current,
                endedAt: new Date(arrival).toISOString(),
                costs: structuredClone(enteredPlan.costs),
                loot: [],
                strategyTags: [...enteredPlan.strategyTags],
                note: enteredPlan.note,
              },
              ...prev,
            ]);
            pendingMapPlanRef.current = null;
          }
        }

        setCurrentZone(evt.zone);
        setIsInHideout(Boolean(evt.isHideout));
        // The watcher delivers a batch of lines before React renders, so the next line reads these refs.
        currentZoneRef.current = evt.zone;
        isInHideoutRef.current = Boolean(evt.isHideout);
        setZoneEnteredAt(Date.now());
        zoneDeathIdsRef.current = [];

        if (evt.isMap) setCampaignSubTab('atlas');

        // Auto-select content cheat sheet once when entering a new content area.
        const zoneSheet = matchCheatSheetForZone(CHEAT_SHEETS, evt.zone);
        const prevZoneSheet = matchCheatSheetForZone(CHEAT_SHEETS, prevZone);
        if (zoneSheet && zoneSheet.id !== prevZoneSheet?.id) {
          playLedger.setCheatSheetIdState(zoneSheet.id);
          playLedger.setCheatOpenSeq((seq) => seq + 1);
          const dangers = topDangers(zoneSheet, 2, playLedger.buildProfileRef.current);
          pushToast(
            'gold',
            `${zoneSheet.nameKo} 치트시트 준비됨`,
            dangers.length > 0 ? `먼저 볼 위험: ${dangers.map((d) => d.nameKo).join(', ')}` : zoneSheet.summaryKo,
          );
        }

        if (evt.isHideout) {
          const readyList = playLedger.commandersRef.current.filter((c) => c.status === 'ready_to_claim');
          if (readyList.length > 0) {
            if (hideoutSoundRef.current) playHideoutChime();
            pushToast(
              'jade',
              `은신처 복귀 · 완료된 지휘관 파견 ${readyList.length}건`,
              `${readyList.map((c) => c.name).join(', ')} 보상을 지금 수령하세요.`,
            );
          }
        }
      }
    },
    [market.marketRatesRef, market.selectedLeagueRef, playLedger, pushToast],
  );

  // Manual single-shot item appraisal (ToS 3.30.0)
  const ingestClipboardItem = useCallback(
    (text: string) => {
      const preset = BUILD_REFORGE_PRESETS.find((b) => b.id === selectedBuildId) ?? BUILD_REFORGE_PRESETS[0];
      const parsed = parsePoe2ItemText(text, preset);
      if (!parsed) return;
      setActiveItemText(text);
      const worstExplicit =
        parsed.mods.find((m) => m.kind === 'explicit' && !m.isCoreForBuild) ??
        parsed.mods.filter((m) => m.kind === 'explicit').slice(-1)[0] ??
        null;
      setMarkedModId(worstExplicit?.id ?? null);
      const level = parsed.itemLevelKnown === false ? '아이템 레벨 미확인' : `${parsed.itemLevel}레벨`;
      pushToast('gold', `아이템 감정 완료 · ${parsed.name}`, `${parsed.baseType} (${level})`);
    },
    [pushToast, selectedBuildId],
  );

  // Keep a folder the user selects while desktop startup detection is still pending.
  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    const initialDir = buildPlannerDirRef.current;
    void detectBuildPlannerDir(saved.buildPlannerDir).then((dir) => {
      if (active && buildPlannerDirRef.current === initialDir) void setBuildPlannerDir(dir ?? '');
    });
    return () => {
      active = false;
    };
  }, [isDesktop, saved.buildPlannerDir, setBuildPlannerDir]);

  const ingestLogLineRef = useRef(ingestLogLine);
  ingestLogLineRef.current = ingestLogLine;

  // Subscribe before starting the watcher: startup emits the existing tail synchronously.
  // Remember only a path the player explicitly started. A detected location is not consent.
  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    const request = watcherRequest.current;
    let unsub: (() => void) | null = null;
    void (async () => {
      const off = await subscribeLogEvents((line) => ingestLogLineRef.current(line, true));
      if (cancelled) { off(); return; }
      unsub = off;
      let enabledPath = '';
      try { enabledPath = localStorage.getItem('wl.logWatchPath.v1') ?? ''; } catch { /* session only */ }
      if (watcherRequest.current !== request) return;
      if (enabledPath && enabledPath === saved.clientLogPath) {
        const result = await startLogWatcher(enabledPath);
        if (cancelled || watcherRequest.current !== request) return;
        if (result.ok) setLogWatchActive(true);
        else pushToast('gold', '게임 기록 읽기 대기', '설정에서 Client.txt 위치를 확인하고 다시 시작하세요.');
      } else if (!saved.clientLogPath) {
        const detected = await detectClientLogPath();
        if (detected && !cancelled && watcherRequest.current === request) {
          setClientLogPath(current => current || detected);
        }
      }
    })().catch(() => {
      if (!cancelled) pushToast('gold', '게임 기록을 연결하지 못했습니다', '앱을 다시 열고 설정에서 확인하세요.');
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [isDesktop, saved.clientLogPath, pushToast]);

  // Death log CRUD & regex export
  const addDeathLog = useCallback(
    (damageType: DeathDamageType, mapModNote: string, extra?: { contentId?: string; modIds?: string[]; zone?: string }) => {
      const zone = extra?.zone?.trim() || (currentZoneRef.current === '로그 감시 대기 중' ? '직접 기록' : currentZoneRef.current);
      const now = Date.now();
      setDeathLogs((prev) => [
        {
          id: `death-${now}-${prev.length}`,
          timestamp: new Date(now).toTimeString().slice(0, 5),
          zone,
          damageType,
          mapModNote,
          at: now,
          contentId: extra?.contentId ?? guessDeathContent(CHEAT_SHEETS, zone),
          modIds: extra?.modIds?.length ? extra.modIds : undefined,
          level: characterLevelRef.current || pob2.pob2StateRef.current.level || 1,
          defence: defenceRef.current ?? undefined,
        },
        ...prev,
      ]);
      pushToast('crimson', `사망 기록 저장 · ${damageType}`, `${zone} 기록이 취약점 진단에 반영되었습니다.`);
    },
    [pob2.pob2StateRef, pushToast],
  );

  const updateDeathLog = useCallback(
    (id: string, patch: Partial<Pick<DeathLogEntry, 'damageType' | 'contentId' | 'modIds' | 'mapModNote'>>) => {
      setDeathLogs((prev) => prev.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
    },
    [syncZoneTelemetry],
  );

  const deleteDeathLog = useCallback(
    (id: string) => {
      const entry = deathLogsRef.current.find((log) => log.id === id);
      if (!entry) return;
      deathLogsRef.current = deathLogsRef.current.filter((log) => log.id !== id);
      setDeathLogs((prev) => prev.filter((log) => log.id !== id));

      const runId = deathRunIdsRef.current.get(id) ?? entry.runId;
      if (countedDeathIdsRef.current.delete(id)) setSessionDeaths((d) => Math.max(0, d - 1));
      const zoneIndex = zoneDeathIdsRef.current.indexOf(id);
      if (zoneIndex >= 0) zoneDeathIdsRef.current.splice(zoneIndex, 1);
      if (runId) {
        deathRunIdsRef.current.delete(id);
        playLedger.setMapRuns((prev) =>
          prev.map((run) => (run.id === runId && run.deaths > 0 ? { ...run, deaths: run.deaths - 1 } : run)),
        );
      }
    },
    [playLedger],
  );

  const saveDeathRegexSlot = useCallback(
    (modIds: string[]) => {
      const selectedIds = modIds.filter((id) => Object.hasOwn(DEATH_MOD_LABELS, id));
      if (selectedIds.length === 0) {
        pushToast('crimson', '제외 검색어를 만들지 못했습니다', '선택한 지도 속성이 상점·창고 검색어 목록에 없습니다.');
        return null;
      }
      const built = buildPoe2Regex({
        mode: 'waystone',
        clientLang: 'ko',
        selectedIds,
        minPackSize: 0,
        minRarity: 0,
        minWaystoneDrop: 0,
        customInclude: '',
        customExclude: '',
      });
      const nameKo = `사망 기록 기반 제외 (${selectedIds.map((id) => DEATH_MOD_LABELS[id]).join(', ')})`;
      if (playLedger.savedRegexSlots.some((slot) => slot.mode === 'waystone' && slot.regex === built.regex)) {
        pushToast('gold', '이미 저장한 제외 검색어입니다', '필터 · 상점 검색어 탭에 같은 검색어가 이미 저장돼 있습니다.');
        return built.regex;
      }
      playLedger.setSavedRegexSlots((prev) => [
        { id: `slot-${Date.now()}`, nameKo, mode: 'waystone', clientLang: 'ko', regex: built.regex },
        ...prev,
      ]);
      pushToast('jade', '제외 검색어 저장 완료', `${built.charCount}자 · 필터 · 상점 검색어 탭에서 복사해 창고 검색창에 붙여 넣으세요.`);
      return built.regex;
    },
    [playLedger, pushToast],
  );

  const togglePassiveNode = useCallback((nodeId: string) => {
    if (nodeId === 'n-start') return;
    setAllocatedNodes((prev) => (prev.includes(nodeId) ? prev.filter((id) => id !== nodeId) : [...prev, nodeId]));
  }, []);

  const saveOfficialBuildToDisk = useCallback(
    async (fileName: string, guide: OfficialBuildGuide = officialBuildGuide, replace = false) => {
      if (!fileName.trim() || /[\\/]/.test(fileName)) {
        pushToast('crimson', '파일 이름을 확인하세요', '폴더 경로를 제외한 파일 이름만 입력하세요.');
        return null;
      }
      const json = serializeOfficialBuildJson(guide);
      const safeName = fileName.endsWith('.build') ? fileName : `${fileName}.build`;
      if (isDesktop) {
        if (!buildPlannerDir.trim()) {
          pushToast('crimson', 'BuildPlanner 폴더가 비어 있습니다', '상단 [설정]에서 PoE 2 BuildPlanner 폴더를 지정하세요.');
          return null;
        }
        const sep = buildPlannerDir.includes('\\') ? '\\' : '/';
        const fullPath = `${buildPlannerDir.replace(/[\\/]+$/, '')}${sep}${safeName}`;
        const res = await writeBuildFile(fullPath, json, replace);
        if (res.ok) {
          pushToast('jade', '게임용 가이드를 저장했습니다', `${res.path ?? fullPath} · 게임의 빌드 플래너에서 선택하세요.`);
          await refreshLocalBuildFiles();
          return res.path ?? fullPath;
        }
        pushToast('crimson', '저장 실패', res.error ?? '경로를 확인해 주세요.');
        return null;
      }
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      pushToast('jade', `${safeName} 다운로드 요청`, '내려받은 파일을 BuildPlanner 폴더에 넣고 게임에서 선택하세요.');
      return safeName;
    },
    [officialBuildGuide, isDesktop, buildPlannerDir, pushToast, refreshLocalBuildFiles],
  );

  const loadLocalBuildFile = useCallback(async (fullPath: string) => {
    const raw = await readBuildFile(fullPath);
    if (!raw) return null;
    return raw;
  }, []);

  const toggleLogWatcher = useCallback(async (pathOverride?: string): Promise<boolean> => {
    const cleanOverride = pathOverride?.trim();
    watcherRequest.current++;
    setReceivedLogZone('');
    try { localStorage.removeItem('wl.logWatchPath.v1'); } catch { /* session only */ }
    if (logWatchActive && !cleanOverride) {
      await stopLogWatcher();
      setLogWatchActive(false);
      return true;
    }
    if (logWatchActive && cleanOverride) {
      await stopLogWatcher();
      setLogWatchActive(false);
    }
    let targetPath = cleanOverride || clientLogPath.trim();
    if (cleanOverride && cleanOverride !== clientLogPath) {
      setClientLogPath(cleanOverride);
    }
    let res = targetPath ? await startLogWatcher(targetPath) : { ok: false, error: '' };
    if (!targetPath && isDesktop) {
      const detected = await detectClientLogPath();
      if (detected) {
        targetPath = detected;
        setClientLogPath(detected);
        res = await startLogWatcher(detected);
      }
    }
    if (res.ok) {
      setLogWatchActive(true);
      try { localStorage.setItem('wl.logWatchPath.v1', targetPath); } catch { /* session only */ }
      pushToast('jade', '게임 기록 읽기 시작', targetPath);
      return true;
    }
    pushToast('gold', '게임 자동 연동 안내', res.error || '상단 [설정]에서 게임 설치 경로를 확인해 주세요.');
    return false;
  }, [clientLogPath, isDesktop, logWatchActive, pushToast]);

  const storeApi = {
    activeView,
    setActiveView,
    commandSubTab,
    setCommandSubTab,
    campaignSubTab,
    setCampaignSubTab,
    buildSubTab,
    setBuildSubTab,
    reforgeSubTab,
    setReforgeSubTab,
    isCompactHud,
    toggleCompactHud,
    serverUrl,
    setServerUrl: squad.setServerUrl,
    squadUser: squad.squadUser,
    squadToken: squad.squadToken,
    // True while a session token is held, including before the server has confirmed the user.
    hasSquadSession: squad.hasSquadSession,
    syncSquadProgressFromClient: squad.syncSquadProgressFromClient,
    datasets: squad.datasets,
    activeDatasetId: squad.activeDatasetId,
    syncStatus: squad.syncStatus,
    authModalOpen: squad.authModalOpen,
    setAuthModalOpen: squad.setAuthModalOpen,
    loginSquad: squad.loginSquad,
    registerSquad: squad.registerSquad,
    logoutSquad: squad.logoutSquad,
    squadSession: squad.squadSession,
    squadRoom: squad.squadRoom,
    createSquadRoom: squad.createSquadRoom,
    joinSquadRoom: squad.joinSquadRoom,
    activePublicShare: squad.activePublicShare,
    dismissPublicShare: squad.dismissPublicShare,
    createPublicShortLink: squad.createPublicShortLink,
    switchDataset: squad.switchDataset,
    createNewDataset: squad.createNewDataset,
    deleteDataset: squad.deleteDataset,
    squadMembers: squad.squadMembers,
    sharedItems: squad.sharedItems,
    isDemoDataActive,
    loadDemoData,
    clearDemoData,
    publishSharedItem: squad.publishSharedItem,
    importSharedItem: squad.importSharedItem,
    isDesktop,
    clientLogPath,
    setClientLogPath,
    buildPlannerDir,
    setBuildPlannerDir,
    refreshLocalBuildFiles,
    localBuildFiles,
    logWatchActive,
    receivedLogZone,
    toggleLogWatcher,
    hideoutSoundEnabled,
    setHideoutSoundEnabled,
    currentZone,
    isInHideout,
    characterLevel,
    sessionDeaths,
    sessionDeathsOnRuns: playLedger.sessionDeathsOnRuns,
    zoneEnteredAt,
    recentEvents,
    toastMessage,
    dismissToast: () => setToastMessage(null),
    pushToast,
    ingestLogLine,
    ingestClipboardItem,
    commanders: playLedger.commanders,
    ledger: playLedger.ledger,
    fortressGoldReserve: playLedger.fortressGoldReserve,
    setFortressGoldReserve: playLedger.setFortressGoldReserve,
    troopCounters: playLedger.troopCounters,
    goldStats: playLedger.goldStats,
    dispatchCommander: playLedger.dispatchCommander,
    claimCommander: playLedger.claimCommander,
    completeCommanderNow: playLedger.completeCommanderNow,
    tradePresets: playLedger.tradePresets,
    selectedTradePresetId: playLedger.selectedTradePresetId,
    setSelectedTradePresetId: playLedger.setSelectedTradePresetId,
    updateTradePreset: playLedger.updateTradePreset,
    watchlist: playLedger.watchlist,
    tradeLedger: playLedger.tradeLedger,
    tradeSessionStartedAt: playLedger.tradeSessionStartedAt,
    toggleTradeLedgerEntry: playLedger.toggleTradeLedgerEntry,
    removeTradeLedgerEntry: playLedger.removeTradeLedgerEntry,
    clearTradeLedger: playLedger.clearTradeLedger,
    addManualTradeLedgerEntry: playLedger.addManualTradeLedgerEntry,
    selectedBuildId,
    setSelectedBuildId,
    selectedBuild,
    selectedBloodvial,
    setSelectedBloodvial,
    activeItemText,
    setActiveItemText,
    markedModId: effectiveMarkedModId,
    setMarkedModId,
    parsedItem,
    reforgeEval,
    marketRates: market.marketRates,
    uniqueMarketSnapshot: market.uniqueMarketSnapshot,
    craftExchange: market.craftExchange?.league === market.selectedLeague ? market.craftExchange : null,
    setCraftExchange: market.setCraftExchange,
    selectedLeague: market.selectedLeague,
    listingCandidates: market.listingCandidates,
    addListingCandidate: market.addListingCandidate,
    addListingCandidates: market.addListingCandidates,
    removeListingCandidate: market.removeListingCandidate,
    availableLeagues: market.availableLeagues,
    refreshMarketRates: market.refreshMarketRates,
    priceAlerts: market.priceAlerts,
    addPriceAlert: market.addPriceAlert,
    deletePriceAlert: market.deletePriceAlert,
    campaignSteps: playLedger.campaignSteps,
    campaignSessions: playLedger.campaignSessions,
    toggleCampaignStep: playLedger.toggleCampaignStep,
    updateCampaignNote: playLedger.updateCampaignNote,
    addCustomPoiStep: playLedger.addCustomPoiStep,
    correctCampaignSessionSplit: playLedger.correctCampaignSessionSplit,
    mapRuns: playLedger.mapRuns,
    mapRunPlan: playLedger.mapRunPlan,
    setMapRunPlan: playLedger.setMapRunPlan,
    mapRunPlanPresets: playLedger.mapRunPlanPresets,
    setMapRunPlanPresets: playLedger.setMapRunPlanPresets,
    updateMapRun: playLedger.updateMapRun,
    addManualMapRun: playLedger.addManualMapRun,
    deleteMapRun: playLedger.deleteMapRun,
    deathLogs,
    addDeathLog,
    updateDeathLog,
    deleteDeathLog,
    saveDeathRegexSlot,
    deathAnalysis,
    deathModLabels: DEATH_MOD_LABELS,
    cheatSheets: playLedger.cheatSheets,
    cheatSheetId: playLedger.cheatSheetId,
    cheatOpenSeq: playLedger.cheatOpenSeq,
    setCheatSheetId: playLedger.setCheatSheetId,
    zoneCheatSheet: playLedger.zoneCheatSheet,
    cheatNotes: playLedger.cheatNotes,
    setCheatNote: playLedger.setCheatNote,
    cheatPins: playLedger.cheatPins,
    toggleCheatPin: playLedger.toggleCheatPin,
    buildProfile: playLedger.buildProfile,
    toggleBuildTag: playLedger.toggleBuildTag,
    allocatedNodes,
    togglePassiveNode,
    buildCalc,
    setBuildCalc,
    buildCalcResult,
    pob2Bundle: pob2.pob2Bundle,
    pob2BundleForState: pob2.pob2BundleForState,
    pob2State: pob2.pob2State,
    getCurrentPob2State: () => pob2.pob2StateRef.current,
    setPob2State: pob2.setPob2State,
    pob2Report: pob2.pob2Report,
    setPob2ClassAndAscendancy: pob2.setPob2ClassAndAscendancy,
    allocatePob2PassivePath: pob2.allocatePob2PassivePath,
    unallocatePob2PassiveNode: pob2.unallocatePob2PassiveNode,
    resetPob2PassiveTree: pob2.resetPob2PassiveTree,
    socketPob2Jewel: pob2.socketPob2Jewel,
    updatePob2SkillSetup: pob2.updatePob2SkillSetup,
    addPob2SkillSetup: pob2.addPob2SkillSetup,
    duplicatePob2SkillSetup: pob2.duplicatePob2SkillSetup,
    reorderPob2SkillSetup: pob2.reorderPob2SkillSetup,
    deletePob2SkillSetup: pob2.deletePob2SkillSetup,
    setPob2ActiveWeaponSet: pob2.setPob2ActiveWeaponSet,
    updatePob2GearSlot: pob2.updatePob2GearSlot,
    socketPob2GearRune: pob2.socketPob2GearRune,
    equipPastedItemToGearSlot: pob2.equipPastedItemToGearSlot,
    updatePob2Flask: pob2.updatePob2Flask,
    updatePob2Charm: pob2.updatePob2Charm,
    addPob2StashItem: pob2.addPob2StashItem,
    equipPob2StashItem: pob2.equipPob2StashItem,
    deletePob2StashItem: pob2.deletePob2StashItem,
    savePob2GearSet: pob2.savePob2GearSet,
    switchPob2GearSet: pob2.switchPob2GearSet,
    deletePob2GearSet: pob2.deletePob2GearSet,
    allocatePob2WeaponSetNode: pob2.allocatePob2WeaponSetNode,
    unallocatePob2WeaponSetNode: pob2.unallocatePob2WeaponSetNode,
    clearPob2WeaponSetNodes: pob2.clearPob2WeaponSetNodes,
    setPob2AnointedNode: pob2.setPob2AnointedNode,
    setPobConfigValues: pob2.setPobConfigValues,
    setPob2AttributeNodeChoice: pob2.setPob2AttributeNodeChoice,
    setPob2PassiveVariantChoice: pob2.setPob2PassiveVariantChoice,
    equipPobItemText: pob2.equipPobItemText,
    pobPrecise: pob2.pobPrecise,
    savePob2TreeSpec: pob2.savePob2TreeSpec,
    switchPob2TreeSpec: pob2.switchPob2TreeSpec,
    deletePob2TreeSpec: pob2.deletePob2TreeSpec,
    togglePob2AtlasNode: pob2.togglePob2AtlasNode,
    resetPob2AtlasTree: pob2.resetPob2AtlasTree,
    exportPob2ShareCode: pob2.exportPob2ShareCode,
    importPob2ShareCode: pob2.importPob2ShareCode,
    applyBuildPreset: pob2.applyBuildPreset,
    savedBuilds: pob2.savedBuilds,
    activeSavedBuildId: pob2.activeSavedBuildId,
    saveCurrentBuildToVault: pob2.saveCurrentBuildToVault,
    overwriteSavedBuild: pob2.overwriteSavedBuild,
    canCreateBuildInVault,
    createBlankBuildInVault: pob2.createBlankBuildInVault,
    loadSavedBuildFromVault: pob2.loadSavedBuildFromVault,
    duplicateSavedBuildInVault: pob2.duplicateSavedBuildInVault,
    deleteSavedBuildFromVault: pob2.deleteSavedBuildFromVault,
    setPob2CompareFromVault: pob2.setPob2CompareFromVault,
    displayPrefs: pob2.displayPrefs,
    updateDisplayPrefs: pob2.updateDisplayPrefs,
    pob2History: pob2.pob2HistoryState.past,
    pob2RedoCount: pob2.pob2HistoryState.future.length,
    undoPob2Build: pob2.undoPob2Build,
    redoPob2Build: pob2.redoPob2Build,
    restorePob2History: pob2.restorePob2History,
    pob2CompareRef: pob2.pob2CompareRef,
    pob2CompareReport: pob2.pob2CompareReport,
    setPob2CompareFromCode: pob2.setPob2CompareFromCode,
    setPob2CompareFromPreset: pob2.setPob2CompareFromPreset,
    setPob2CompareFromProposal: pob2.setPob2CompareFromProposal,
    pinPob2CompareFromCurrent: pob2.pinPob2CompareFromCurrent,
    clearPob2Compare: pob2.clearPob2Compare,
    setPob2Notes: pob2.setPob2Notes,
    updatePob2Config: pob2.updatePob2Config,
    officialBuildGuide,
    setOfficialBuildGuide,
    saveOfficialBuildToDisk,
    loadLocalBuildFile,
    regexPresets: playLedger.regexPresets,
    savedRegexSlots: playLedger.savedRegexSlots,
    saveRegexQuickslot: playLedger.saveRegexQuickslot,
    deleteRegexQuickslot: playLedger.deleteRegexQuickslot,
    launchChecklist: playLedger.launchChecklist,
    toggleLaunchCheck: playLedger.toggleLaunchCheck,
    aiThreads: ai.aiThreads,
    activeAiThreadId: ai.activeAiThreadId,
    saveFailed,
    aiDrawerOpen,
    setAiDrawerOpen,
    aiConnectionModalOpen: ai.aiConnectionModalOpen,
    setAiConnectionModalOpen: ai.setAiConnectionModalOpen,
    aiSettings: ai.aiSettings,
    updateAiSettings: ai.updateAiSettings,
    aiAuthStatus: ai.aiAuthStatus,
    refreshAiAuthStatus: ai.refreshAiAuthStatus,
    aiModels: ai.aiModels,
    aiModelsLoading: ai.aiModelsLoading,
    aiModelsUpdatedAt: ai.aiModelsUpdatedAt,
    refreshAiModels: ai.refreshAiModels,
    canUndoProposalId: ai.canUndoProposalId,
    currentBuildFingerprint: ai.currentBuildFingerprint,
    loginAiOpenAiSiwc: ai.loginAiOpenAiSiwc,
    saveAiProviderApiKey: ai.saveAiProviderApiKey,
    disconnectAiProviderAccount: ai.disconnectAiProviderAccount,
    aiProposals: ai.aiProposals,
    previewAiProposalId: ai.previewAiProposalId,
    setPreviewAiProposalId: ai.setPreviewAiProposalId,
    aiStreaming: ai.aiStreaming,
    aiTreeJumpRequest: ai.aiTreeJumpRequest,
    createAiThread: ai.createAiThread,
    selectAiThread: ai.selectAiThread,
    deleteAiThread: ai.deleteAiThread,
    sendAiMessage: ai.sendAiMessage,
    cancelAiMessage: ai.cancelAiMessage,
    applyAiProposal: ai.applyAiProposal,
    rejectAiProposal: ai.rejectAiProposal,
    deleteAiProposal: ai.deleteAiProposal,
    rebaseAiProposal: ai.rebaseAiProposal,
    updateA2uiSurfaceDataModel: ai.updateA2uiSurfaceDataModel,
    executeAiToolCommand: ai.executeAiToolCommand,
    dispatchA2uiAction: ai.dispatchA2uiAction,
  };
  storeSelfRef.current = storeApi;
  return storeApi;
}

export type AppStore = ReturnType<typeof useAppStore>;
