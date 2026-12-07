import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_CAMPAIGN_STEPS, INITIAL_MAP_RUNS } from '../data/campaignData';
import { DISPATCH_PRESETS, INITIAL_COMMANDERS, INITIAL_LEDGER, TROOP_COUNTER_MATRIX } from '../data/conquestData';
import { BUILD_REFORGE_PRESETS, SAMPLE_CLIPBOARD_ITEMS } from '../data/reforgeData';
import { STARTER_REGEX_PRESETS } from '../data/regexData';
import { INITIAL_TRADE_PRESETS, INITIAL_TRADE_WATCHLIST } from '../data/tradeData';
import { parseClientLogLine } from '../engine/clientLogParser';
import { parsePoe2ItemText } from '../engine/itemParser';
import { evaluateReforge } from '../engine/reforgeEngine';
import { buildOfficialTradePayload, parseRateLimitHeaders } from '../engine/tradeEngine';
import {
  detectClientLogPath,
  fetchOfficialTradeApi,
  isTauriRuntime,
  setClipboardWatcher,
  setCompactHudWindow,
  startLogWatcher,
  stopLogWatcher,
  subscribeNativeEvents,
} from '../services/nativeBridge';
import { playHideoutChime } from '../services/soundAlert';
import type {
  BloodvialId,
  CampaignRewardStep,
  ClientLogEvent,
  CommanderSlot,
  DispatchLedgerEntry,
  MapRunRecord,
  RateLimitBudget,
  TradePreset,
  TradeWatchItem,
  ViewId,
} from '../types/poe2';

const STORAGE_KEY = 'wraeclast_ledger_state_v1';

interface PersistedState {
  commanders: CommanderSlot[];
  ledger: DispatchLedgerEntry[];
  fortressGoldReserve: number;
  campaignSteps: CampaignRewardStep[];
  mapRuns: MapRunRecord[];
  tradePresets: TradePreset[];
  watchlist: TradeWatchItem[];
  clientLogPath: string;
  hideoutSoundEnabled: boolean;
  selectedBuildId: string;
  selectedBloodvial: BloodvialId;
  activeItemText: string;
  markedModId: string | null;
}

function readInitialView(): ViewId {
  if (typeof window === 'undefined') return 'command';
  const param = new URLSearchParams(window.location.search).get('view');
  const valid: ViewId[] = ['command', 'reforge', 'campaign', 'trade', 'regex', 'hud'];
  return valid.includes(param as ViewId) ? (param as ViewId) : 'command';
}

function readCampaignSubTab(): 'campaign' | 'atlas' {
  if (typeof window === 'undefined') return 'campaign';
  return new URLSearchParams(window.location.search).get('tab') === 'atlas' ? 'atlas' : 'campaign';
}

function loadPersisted(): Partial<PersistedState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Partial<PersistedState>) : {};
  } catch {
    return {};
  }
}

export function useAppStore() {
  const saved = useMemo(() => loadPersisted(), []);

  const [activeView, setActiveViewState] = useState<ViewId>(() => readInitialView());
  const [campaignSubTab, setCampaignSubTab] = useState<'campaign' | 'atlas'>(() => readCampaignSubTab());
  const [isCompactHud, setIsCompactHud] = useState<boolean>(() => readInitialView() === 'hud');

  // Native integration state
  const isDesktop = isTauriRuntime();
  const [clientLogPath, setClientLogPath] = useState<string>(
    saved.clientLogPath ?? 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
  );
  const [logWatchActive, setLogWatchActive] = useState<boolean>(false);
  const [clipboardWatchActive, setClipboardWatchActive] = useState<boolean>(false);
  const [hideoutSoundEnabled, setHideoutSoundEnabled] = useState<boolean>(saved.hideoutSoundEnabled ?? true);

  // Live location / session telemetry
  const [currentZone, setCurrentZone] = useState<string>('오리아스 사원 구역');
  const [isInHideout, setIsInHideout] = useState<boolean>(false);
  const [characterLevel, setCharacterLevel] = useState<number>(84);
  const [sessionDeaths, setSessionDeaths] = useState<number>(1);
  const [zoneEnteredAt, setZoneEnteredAt] = useState<number>(() => Date.now() - 142_000);
  const [zoneElapsedSec, setZoneElapsedSec] = useState<number>(142);
  const [recentEvents, setRecentEvents] = useState<ClientLogEvent[]>([
    {
      id: 'init-1',
      timestamp: '14:52:18',
      type: 'zone_enter',
      zone: '오리아스 사원 구역',
      isHideout: false,
      isTown: false,
      isMap: false,
      raw: '2026/12/12 14:52:18 [INFO Client] : 오리아스 사원 구역에 입장했습니다.',
    },
    {
      id: 'init-2',
      timestamp: '14:49:04',
      type: 'zone_enter',
      zone: '해안 은신처',
      isHideout: true,
      isTown: false,
      isMap: false,
      raw: '2026/12/12 14:49:04 [INFO Client] : 해안 은신처에 입장했습니다.',
    },
  ]);

  // Toast notifications (including Hideout-return smart banner)
  const [toastMessage, setToastMessage] = useState<{
    id: string;
    tone: 'gold' | 'jade' | 'crimson';
    title: string;
    detail: string;
  } | null>(null);

  // Module 1: Conquest Commanders & Gold Ledger
  const [commanders, setCommanders] = useState<CommanderSlot[]>(saved.commanders ?? INITIAL_COMMANDERS);
  const [ledger, setLedger] = useState<DispatchLedgerEntry[]>(saved.ledger ?? INITIAL_LEDGER);
  const [fortressGoldReserve, setFortressGoldReserve] = useState<number>(saved.fortressGoldReserve ?? 68400);
  const [troopCounters] = useState(TROOP_COUNTER_MATRIX);

  // Module 2: Reforge & Fracture Calculator
  const [selectedBuildId, setSelectedBuildId] = useState<string>(
    saved.selectedBuildId ?? BUILD_REFORGE_PRESETS[0].id,
  );
  const [selectedBloodvial, setSelectedBloodvial] = useState<BloodvialId>(saved.selectedBloodvial ?? 'none');
  const [activeItemText, setActiveItemText] = useState<string>(
    saved.activeItemText ?? SAMPLE_CLIPBOARD_ITEMS[0].text,
  );
  const [markedModId, setMarkedModId] = useState<string | null>(saved.markedModId ?? 'mod-5');

  // Module 3: Campaign & Atlas Mapping
  const [campaignSteps, setCampaignSteps] = useState<CampaignRewardStep[]>(
    saved.campaignSteps ?? INITIAL_CAMPAIGN_STEPS,
  );
  const [mapRuns, setMapRuns] = useState<MapRunRecord[]>(saved.mapRuns ?? INITIAL_MAP_RUNS);
  const [pendingHideoutSec, setPendingHideoutSec] = useState<number>(36);

  // Module 4: Async Trade & Gold Scanner
  const [tradePresets, setTradePresets] = useState<TradePreset[]>(saved.tradePresets ?? INITIAL_TRADE_PRESETS);
  const [selectedTradePresetId, setSelectedTradePresetId] = useState<string>(
    (saved.tradePresets ?? INITIAL_TRADE_PRESETS)[0].id,
  );
  const [watchlist] = useState<TradeWatchItem[]>(saved.watchlist ?? INITIAL_TRADE_WATCHLIST);
  const [rateLimit, setRateLimit] = useState<RateLimitBudget>({
    ruleLabel: '12회 / 6초',
    remaining: 12,
    limit: 12,
    windowSec: 6,
    retryAfterSec: 0,
    lastCheckedAt: '14:54:02',
  });

  // Module 5: Regex Presets
  const [regexPresets] = useState(STARTER_REGEX_PRESETS);

  const commandersRef = useRef(commanders);
  commandersRef.current = commanders;
  const currentZoneRef = useRef(currentZone);
  currentZoneRef.current = currentZone;
  const isInHideoutRef = useRef(isInHideout);
  isInHideoutRef.current = isInHideout;
  const zoneEnteredAtRef = useRef(zoneEnteredAt);
  zoneEnteredAtRef.current = zoneEnteredAt;
  const hideoutSoundRef = useRef(hideoutSoundEnabled);
  hideoutSoundRef.current = hideoutSoundEnabled;

  const pushToast = useCallback(
    (tone: 'gold' | 'jade' | 'crimson', title: string, detail: string) => {
      const id = `toast-${Date.now()}`;
      setToastMessage({ id, tone, title, detail });
    },
    [],
  );

  // Auto-dismiss toast after 6s
  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => {
      setToastMessage((prev) => (prev?.id === toastMessage.id ? null : prev));
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  // Persist user state
  useEffect(() => {
    try {
      const payload: PersistedState = {
        commanders,
        ledger,
        fortressGoldReserve,
        campaignSteps,
        mapRuns,
        tradePresets,
        watchlist,
        clientLogPath,
        hideoutSoundEnabled,
        selectedBuildId,
        selectedBloodvial,
        activeItemText,
        markedModId,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota issues
    }
  }, [
    commanders,
    ledger,
    fortressGoldReserve,
    campaignSteps,
    mapRuns,
    tradePresets,
    watchlist,
    clientLogPath,
    hideoutSoundEnabled,
    selectedBuildId,
    selectedBloodvial,
    activeItemText,
    markedModId,
  ]);

  // View routing synced with query param (?view=...)
  const setActiveView = useCallback((view: ViewId) => {
    setActiveViewState(view);
    if (view === 'hud') {
      setIsCompactHud(true);
    } else {
      setIsCompactHud(false);
    }
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('view', view);
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  const toggleCompactHud = useCallback(async () => {
    const next = !isCompactHud;
    setIsCompactHud(next);
    setActiveViewState(next ? 'hud' : 'command');
    await setCompactHudWindow(next);
  }, [isCompactHud]);

  // 1-second timer tick for active commander countdowns & current zone clock
  useEffect(() => {
    const interval = window.setInterval(() => {
      setZoneElapsedSec(Math.max(0, Math.floor((Date.now() - zoneEnteredAtRef.current) / 1000)));
      setCommanders((prev) =>
        prev.map((cmd) => {
          if (cmd.status !== 'active') return cmd;
          const nextRemaining = Math.max(0, cmd.remainingSec - 1);
          if (nextRemaining === 0) {
            return { ...cmd, remainingSec: 0, status: 'ready_to_claim' };
          }
          return { ...cmd, remainingSec: nextRemaining };
        }),
      );
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  // Process a parsed Client.txt log line (live OR demo simulator)
  const ingestLogLine = useCallback(
    (rawLine: string) => {
      const evt = parseClientLogLine(rawLine);
      if (!evt) return;

      setRecentEvents((prev) => [evt, ...prev].slice(0, 20));

      if (evt.type === 'level_up' && evt.level) {
        setCharacterLevel(evt.level);
        pushToast('gold', `레벨 업 · Lv.${evt.level}`, `${evt.character ?? '캐릭터'} 성장 기록이 반영되었습니다.`);
        return;
      }

      if (evt.type === 'death') {
        setSessionDeaths((d) => d + 1);
        pushToast('crimson', '사망 기록 감지', `${currentZoneRef.current} 구역 사망 횟수가 세션 통계에 반영되었습니다.`);
        return;
      }

      if (evt.type === 'zone_enter' && evt.zone) {
        const elapsed = Math.max(5, Math.floor((Date.now() - zoneEnteredAtRef.current) / 1000));
        const prevZone = currentZoneRef.current;
        const wasHideout = isInHideoutRef.current;

        if (wasHideout) {
          setPendingHideoutSec(elapsed);
        } else if (evt.isHideout) {
          // Returning from a map/zone to hideout: log map run if it wasn't town
          const newRun: MapRunRecord = {
            id: `run-${Date.now()}`,
            zone: prevZone,
            tier: 15,
            startedAt: evt.timestamp.slice(0, 5),
            durationSec: elapsed,
            hideoutBeforeSec: pendingHideoutSec,
            deaths: 0,
            completed: true,
          };
          setMapRuns((prev) => [newRun, ...prev].slice(0, 30));
        }

        setCurrentZone(evt.zone);
        setIsInHideout(Boolean(evt.isHideout));
        setZoneEnteredAt(Date.now());
        setZoneElapsedSec(0);

        if (evt.isMap) {
          setCampaignSubTab('atlas');
        }

        // Smart Hideout Return Alert for Completed Commander Dispatches!
        if (evt.isHideout) {
          const readyList = commandersRef.current.filter((c) => c.status === 'ready_to_claim');
          if (readyList.length > 0) {
            if (hideoutSoundRef.current) {
              playHideoutChime();
            }
            pushToast(
              'jade',
              `은신처 복귀 · 완료된 지휘관 파견 ${readyList.length}건`,
              `${readyList.map((c) => c.name).join(', ')} 보상을 지금 수령하세요.`,
            );
          }
        }
      }
    },
    [pendingHideoutSec, pushToast],
  );

  // Process incoming PoE 2 Ctrl+C item text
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
      pushToast('gold', `아이템 감정 완료 · ${parsed.name}`, `${parsed.baseType} (아이템 레벨 ${parsed.itemLevel})`);
    },
    [pushToast, selectedBuildId],
  );

  // Wire Tauri v2 native listeners & auto-detect Client.txt on startup
  useEffect(() => {
    if (!isDesktop) return;
    let unsub = () => {};

    void (async () => {
      const detected = await detectClientLogPath();
      if (detected) {
        setClientLogPath(detected);
        const res = await startLogWatcher(detected);
        if (res.ok) setLogWatchActive(true);
      }
      const clipOk = await setClipboardWatcher(true);
      setClipboardWatchActive(clipOk);
      unsub = await subscribeNativeEvents({
        onLogLine: ingestLogLine,
        onClipboardItem: ingestClipboardItem,
      });
    })();

    return () => {
      unsub();
    };
  }, [isDesktop, ingestLogLine, ingestClipboardItem]);

  // Derived Reforge analysis
  const selectedBuild = useMemo(
    () => BUILD_REFORGE_PRESETS.find((b) => b.id === selectedBuildId) ?? BUILD_REFORGE_PRESETS[0],
    [selectedBuildId],
  );

  const parsedItem = useMemo(
    () => parsePoe2ItemText(activeItemText, selectedBuild),
    [activeItemText, selectedBuild],
  );

  const reforgeEval = useMemo(() => {
    if (!parsedItem) return null;
    return evaluateReforge(parsedItem, markedModId, selectedBuild, selectedBloodvial);
  }, [parsedItem, markedModId, selectedBuild, selectedBloodvial]);

  // Derived Gold economy summary
  const goldStats = useMemo(() => {
    const totalSpent = ledger.reduce((s, r) => s + r.goldSpent, 0);
    const totalReturned = ledger.reduce((s, r) => s + r.goldReturned, 0);
    const netGold = totalReturned - totalSpent;
    const totalEx = ledger.reduce((s, r) => s + r.exaltEquivalent, 0);
    const activeHourlyUpkeep = commanders
      .filter((c) => c.status === 'active')
      .reduce((s, c) => s + Math.round((c.goldCost / Math.max(c.durationSec, 60)) * 3600), 0);
    const readyCount = commanders.filter((c) => c.status === 'ready_to_claim').length;
    return {
      totalSpent,
      totalReturned,
      netGold,
      totalEx,
      activeHourlyUpkeep: Math.max(activeHourlyUpkeep, 14500),
      readyCount,
    };
  }, [ledger, commanders]);

  // Commander actions
  const dispatchCommander = useCallback(
    (commanderId: string, presetId: string) => {
      const preset = DISPATCH_PRESETS.find((p) => p.id === presetId) ?? DISPATCH_PRESETS[0];
      setCommanders((prev) =>
        prev.map((c) =>
          c.id === commanderId
            ? {
                ...c,
                status: 'active',
                waystoneTier: preset.waystoneTier,
                tabletType: preset.tabletType,
                troopComposition: preset.troopComposition,
                enemyType: preset.enemyType,
                durationSec: preset.durationSec,
                remainingSec: preset.durationSec,
                goldCost: preset.goldCost,
                estimatedReturnEx: preset.estimatedReturnEx,
                startedAt: Date.now(),
              }
            : c,
        ),
      );
      setFortressGoldReserve((g) => Math.max(0, g - preset.goldCost));
      pushToast('gold', '지휘관 파견 개시', `${preset.labelKo} · 유지비 ${preset.goldCost.toLocaleString()} 골드 차감`);
    },
    [pushToast],
  );

  const claimCommander = useCallback(
    (commanderId: string, goldReturned: number, exaltEquivalent: number, notableDrop: string) => {
      const target = commandersRef.current.find((c) => c.id === commanderId);
      if (!target) return;

      const entry: DispatchLedgerEntry = {
        id: `led-${Date.now()}`,
        timestamp: new Date().toTimeString().slice(0, 5),
        commanderName: target.name,
        waystoneTier: target.waystoneTier,
        troopSetup: target.troopComposition.split('·')[0]?.trim() || target.troopComposition,
        enemyType: target.enemyType,
        goldSpent: target.goldCost,
        goldReturned,
        exaltEquivalent,
        notableDrop: notableDrop || '화폐 및 보급품',
      };

      setLedger((prev) => [entry, ...prev].slice(0, 40));
      setFortressGoldReserve((g) => g + goldReturned);
      setCommanders((prev) =>
        prev.map((c) =>
          c.id === commanderId ? { ...c, status: 'idle', remainingSec: c.durationSec } : c,
        ),
      );
      pushToast(
        'jade',
        `${target.name} 보상 수령 완료`,
        `+${goldReturned.toLocaleString()} 골드 · 약 ${exaltEquivalent} 엑잘 환산 수익 기록`,
      );
    },
    [pushToast],
  );

  const completeCommanderNow = useCallback((commanderId: string) => {
    setCommanders((prev) =>
      prev.map((c) =>
        c.id === commanderId ? { ...c, status: 'ready_to_claim', remainingSec: 0 } : c,
      ),
    );
  }, []);

  // Campaign actions
  const toggleCampaignStep = useCallback((stepId: string) => {
    setCampaignSteps((prev) =>
      prev.map((step) => (step.id === stepId ? { ...step, completed: !step.completed } : step)),
    );
  }, []);

  const updateCampaignNote = useCallback((stepId: string, note: string) => {
    setCampaignSteps((prev) =>
      prev.map((step) => (step.id === stepId ? { ...step, userNote: note } : step)),
    );
  }, []);

  const addCustomPoiStep = useCallback(
    (act: 5 | 6, zoneKo: string, titleKo: string, note: string) => {
      const newStep: CampaignRewardStep = {
        id: `poi-${Date.now()}`,
        act,
        zoneEn: zoneKo,
        zoneKo,
        rewardType: 'conquest',
        rewardBadge: '사용자 메모',
        titleKo,
        titleEn: titleKo,
        detailKo: note || '출시 첫날 직접 기록한 오리아스 거점 정보',
        detailEn: note,
        completed: false,
        userNote: note,
      };
      setCampaignSteps((prev) => [...prev, newStep]);
      pushToast('gold', `${act}막 신규 메모 저장`, `${zoneKo} · ${titleKo}`);
    },
    [pushToast],
  );

  // Trade actions
  const updateTradePreset = useCallback((updated: TradePreset) => {
    setTradePresets((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }, []);

  const syncTradePresetNow = useCallback(
    async (preset: TradePreset) => {
      if (!isDesktop) {
        setRateLimit((prev) => ({
          ...prev,
          remaining: Math.max(1, prev.remaining - 1),
          lastCheckedAt: new Date().toTimeString().slice(0, 8),
        }));
        pushToast(
          'gold',
          '비동기 거래 시세 점검 완료 (데모)',
          `${preset.nameKo} 기준 레이트 리밋 안전 구간 내에서 스캔했습니다.`,
        );
        return;
      }

      const url = `https://www.pathofexile.com/api/trade2/search/poe2/${encodeURIComponent(preset.league)}`;
      try {
        const resp = await fetchOfficialTradeApi(url, 'POST', JSON.stringify(buildOfficialTradePayload(preset)));
        setRateLimit((prev) => parseRateLimitHeaders(resp.headers, prev));
        if (resp.status === 200) {
          pushToast('jade', '공식 거래소 동기화 완료', '레이트 리밋 헤더를 정상 확인했습니다.');
        } else {
          pushToast('crimson', `거래소 응답 코드 ${resp.status}`, '리그명 또는 검색 조건을 확인해 주세요.');
        }
      } catch (err) {
        pushToast('crimson', '거래소 연결 오류', String(err));
      }
    },
    [isDesktop, pushToast],
  );

  // Native watcher toggles
  const toggleLogWatcher = useCallback(async () => {
    if (logWatchActive) {
      await stopLogWatcher();
      setLogWatchActive(false);
      return;
    }
    const res = await startLogWatcher(clientLogPath);
    if (res.ok) {
      setLogWatchActive(true);
      pushToast('jade', 'Client.txt 실시간 감시 시작', clientLogPath);
    } else {
      pushToast('gold', '로그 감시 안내', res.error ?? '경로를 확인해 주세요.');
    }
  }, [clientLogPath, logWatchActive, pushToast]);

  const toggleClipboardWatcher = useCallback(async () => {
    const next = !clipboardWatchActive;
    if (!isDesktop) {
      setClipboardWatchActive(next);
      pushToast(
        'gold',
        next ? '클립보드 감지 모드 켜짐' : '클립보드 감지 모드 꺼짐',
        '웹 미리보기에서는 [클립보드 붙여넣기] 버튼이나 Ctrl+V로 감정할 수 있습니다.',
      );
      return;
    }
    const ok = await setClipboardWatcher(next);
    setClipboardWatchActive(ok);
  }, [clipboardWatchActive, isDesktop, pushToast]);

  return {
    activeView,
    setActiveView,
    campaignSubTab,
    setCampaignSubTab,
    isCompactHud,
    toggleCompactHud,
    isDesktop,
    clientLogPath,
    setClientLogPath,
    logWatchActive,
    toggleLogWatcher,
    clipboardWatchActive,
    toggleClipboardWatcher,
    hideoutSoundEnabled,
    setHideoutSoundEnabled,
    currentZone,
    isInHideout,
    characterLevel,
    sessionDeaths,
    zoneElapsedSec,
    recentEvents,
    toastMessage,
    dismissToast: () => setToastMessage(null),
    pushToast,
    ingestLogLine,
    ingestClipboardItem,
    // Module 1
    commanders,
    ledger,
    fortressGoldReserve,
    setFortressGoldReserve,
    troopCounters,
    goldStats,
    dispatchCommander,
    claimCommander,
    completeCommanderNow,
    // Module 2
    selectedBuildId,
    setSelectedBuildId,
    selectedBuild,
    selectedBloodvial,
    setSelectedBloodvial,
    activeItemText,
    setActiveItemText,
    markedModId,
    setMarkedModId,
    parsedItem,
    reforgeEval,
    // Module 3
    campaignSteps,
    toggleCampaignStep,
    updateCampaignNote,
    addCustomPoiStep,
    mapRuns,
    // Module 4
    tradePresets,
    selectedTradePresetId,
    setSelectedTradePresetId,
    updateTradePreset,
    watchlist,
    rateLimit,
    syncTradePresetNow,
    // Module 5
    regexPresets,
  };
}

export type AppStore = ReturnType<typeof useAppStore>;
