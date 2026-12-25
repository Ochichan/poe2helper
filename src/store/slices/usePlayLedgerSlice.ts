import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mergeCampaignProgress } from '../../data/campaignData';
import { CHEAT_SHEETS } from '../../data/cheatsheetData';
import { DISPATCH_PRESETS, TROOP_COUNTER_MATRIX } from '../../data/conquestData';
import { STARTER_REGEX_PRESETS } from '../../data/regexData';
import { INITIAL_LAUNCH_CHECKLIST, type LaunchChecklistItem } from '../../data/squadData';
import { INITIAL_TRADE_PRESETS } from '../../data/tradeData';
import { matchCheatSheetForZone } from '../../engine/cheatsheetEngine';
import { correctCampaignSplit } from '../../engine/clientLogParser';
import { deleteMapRunFromVault, loadMapRunsFromVault, saveMapRunsToVault } from '../../engine/mapRunAnalytics';
import { getLocalVault } from '../../services/localVaultDb';
import { commanderEndsAtMs, normalizeCommanders, settleCommanders } from '../../engine/telemetryEngine';
import { createTradeLedgerEntry, toggleTradeLedgerEntryStatus } from '../../engine/tradeLedgerEngine';
import { CHEAT_NOTE_MAX, type BuildTag } from '../../types/cheatsheet';
import type {
  CampaignRewardStep,
  CampaignSessionRecord,
  CommanderSlot,
  DispatchLedgerEntry,
  MapRunPlan,
  MapRunRecord,
  MarketRatesPayload,
  SavedRegexSlot,
  TradeLedgerEntry,
  TradePreset,
  TradeWatchItem,
  TradeWhisperCurrency,
} from '../../types/poe2';
import {
  createCleanCommanders,
  INITIAL_SAVED_REGEX_SLOTS,
  readSheetParam,
  type DatasetPayload,
  type PushToastFn,
} from './storePersistence';

export interface UsePlayLedgerSliceParams {
  saved: Partial<DatasetPayload>;
  currentZone: string;
  isDemoDataActive: boolean;
  isDemoDataActiveRef: React.MutableRefObject<boolean>;
  logCharacterRef: React.MutableRefObject<string>;
  selectedLeagueRef: React.MutableRefObject<string>;
  marketRatesRef: React.MutableRefObject<MarketRatesPayload>;
  pushToast: PushToastFn;
}

export function usePlayLedgerSlice({
  saved,
  currentZone,
  isDemoDataActive,
  isDemoDataActiveRef,
  logCharacterRef,
  selectedLeagueRef,
  marketRatesRef,
  pushToast,
}: UsePlayLedgerSliceParams) {
  const [commanders, setCommanders] = useState<CommanderSlot[]>(() =>
    normalizeCommanders(Array.isArray(saved.commanders) ? saved.commanders : createCleanCommanders(), Date.now()),
  );
  const [ledger, setLedger] = useState<DispatchLedgerEntry[]>(Array.isArray(saved.ledger) ? saved.ledger : []);
  const [fortressGoldReserve, setFortressGoldReserve] = useState<number>(
    typeof saved.fortressGoldReserve === 'number' && Number.isFinite(saved.fortressGoldReserve)
      ? Math.max(0, saved.fortressGoldReserve)
      : 0,
  );
  const [troopCounters] = useState(TROOP_COUNTER_MATRIX);

  const [campaignSteps, setCampaignSteps] = useState<CampaignRewardStep[]>(
    mergeCampaignProgress(Array.isArray(saved.campaignSteps) ? saved.campaignSteps : undefined),
  );
  const [campaignSessions, setCampaignSessions] = useState<CampaignSessionRecord[]>(
    Array.isArray(saved.campaignSessions) ? saved.campaignSessions : [],
  );
  const [mapRuns, setMapRuns] = useState<MapRunRecord[]>(Array.isArray(saved.mapRuns) ? saved.mapRuns : []);
  const [mapRunPlan, setMapRunPlan] = useState<MapRunPlan>(
    saved.mapRunPlan && typeof saved.mapRunPlan === 'object'
      ? saved.mapRunPlan
      : {
          id: 'next-run',
          name: '다음 회차',
          costs: [],
          strategyTags: [],
          note: '',
          updatedAt: '',
        },
  );
  const [mapRunPlanPresets, setMapRunPlanPresets] = useState<MapRunPlan[]>(
    Array.isArray(saved.mapRunPlanPresets) ? saved.mapRunPlanPresets : [],
  );
  // Track post-load runs whose deaths are already counted in sessionDeaths.
  const [sessionRunIds, setSessionRunIds] = useState<string[]>([]);

  const [cheatSheetId, setCheatSheetIdState] = useState<string>(() => readSheetParam() ?? CHEAT_SHEETS[0].id);
  // Monotonic trigger so views notice repeated opens of the same sheet.
  const [cheatOpenSeq, setCheatOpenSeq] = useState(0);
  const [cheatNotes, setCheatNotes] = useState<Record<string, string>>(
    saved.cheatNotes && typeof saved.cheatNotes === 'object' && !Array.isArray(saved.cheatNotes)
      ? saved.cheatNotes
      : {},
  );
  const [cheatPins, setCheatPins] = useState<string[]>(Array.isArray(saved.cheatPins) ? saved.cheatPins : []);
  const [buildProfile, setBuildProfile] = useState<BuildTag[]>(
    Array.isArray(saved.buildProfile) ? saved.buildProfile : [],
  );

  const [tradePresets, setTradePresets] = useState<TradePreset[]>(
    Array.isArray(saved.tradePresets) && saved.tradePresets.length > 0
      ? saved.tradePresets
      : INITIAL_TRADE_PRESETS,
  );
  const [selectedTradePresetId, setSelectedTradePresetId] = useState<string>('all');
  const [watchlist, setWatchlist] = useState<TradeWatchItem[]>([]);
  const [tradeLedger, setTradeLedger] = useState<TradeLedgerEntry[]>([]);
  const [tradeSessionStartedAt, setTradeSessionStartedAt] = useState<number>(() => Date.now());

  const [regexPresets] = useState(STARTER_REGEX_PRESETS);
  const [savedRegexSlots, setSavedRegexSlots] = useState<SavedRegexSlot[]>(
    Array.isArray(saved.savedRegexSlots) ? saved.savedRegexSlots : INITIAL_SAVED_REGEX_SLOTS,
  );
  const [launchChecklist, setLaunchChecklist] = useState<LaunchChecklistItem[]>(
    Array.isArray(saved.launchChecklist) ? saved.launchChecklist : INITIAL_LAUNCH_CHECKLIST,
  );

  const commandersRef = useRef(commanders);
  commandersRef.current = commanders;
  const campaignSessionsRef = useRef(campaignSessions);
  campaignSessionsRef.current = campaignSessions;
  const mapRunPlanRef = useRef(mapRunPlan);
  mapRunPlanRef.current = mapRunPlan;
  const buildProfileRef = useRef(buildProfile);
  buildProfileRef.current = buildProfile;
  const vaultBootDoneRef = useRef(false);
  const cloudReplacedMapRunsRef = useRef(false);
  const mapRunsMutatedRef = useRef(false);
  const deletedMapRunIdsRef = useRef<Set<string>>(new Set());
  const vaultWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const persistSeqRef = useRef(0);

  const enqueueVaultOp = useCallback((op: () => Promise<void>) => {
    const next = vaultWriteQueueRef.current.then(op, op).catch(() => undefined);
    vaultWriteQueueRef.current = next;
    return next;
  }, []);

  const replaceMapRunsFromCloud = useCallback((runs: MapRunRecord[], options?: { isLocalRestore?: boolean }) => {
    if (!options?.isLocalRestore) {
      cloudReplacedMapRunsRef.current = true;
      mapRunsMutatedRef.current = true;
      deletedMapRunIdsRef.current.clear();
    } else {
      for (const run of runs) {
        deletedMapRunIdsRef.current.delete(run.id);
      }
    }
    setMapRuns(runs);
  }, []);

  // Hydrate map runs saved in IndexedDB vault on boot (or after demo mode exits before initial hydration completed).
  useEffect(() => {
    if (vaultBootDoneRef.current || cloudReplacedMapRunsRef.current || isDemoDataActive || isDemoDataActiveRef.current) {
      return;
    }
    let cancelled = false;
    void enqueueVaultOp(async () => {
      if (cancelled || vaultBootDoneRef.current || cloudReplacedMapRunsRef.current || isDemoDataActiveRef.current) {
        return;
      }
      try {
        const wasIdbBefore = getLocalVault().kind === 'indexeddb';
        const vaultRuns = await loadMapRunsFromVault();
        if (cancelled || cloudReplacedMapRunsRef.current || isDemoDataActiveRef.current) {
          return;
        }
        // Only latch vaultBootDoneRef when the boot read actually ran against real IndexedDB.
        if (!wasIdbBefore || getLocalVault().kind !== 'indexeddb') {
          return;
        }
        vaultBootDoneRef.current = true;
        if (vaultRuns.length === 0) return;
        // Invalidate any stale pre-hydration persist op queued behind boot hydration before React commits.
        persistSeqRef.current += 1;
        setMapRuns((prev) => {
          const byId = new Map<string, MapRunRecord>();
          for (const run of vaultRuns) {
            if (!deletedMapRunIdsRef.current.has(run.id)) byId.set(run.id, run);
          }
          for (const run of prev) byId.set(run.id, run);
          return [...byId.values()].sort(
            (a, b) => (Date.parse(b.endedAt || b.startedAt || '') || 0) - (Date.parse(a.endedAt || a.startedAt || '') || 0),
          );
        });
      } catch {
        // IndexedDB unavailable or errored: leave vaultBootDoneRef false so a later recovery never prunes real runs.
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isDemoDataActive, isDemoDataActiveRef, enqueueVaultOp]);

  // Persist non-demo mapRuns directly to IndexedDB and reconcile deleted / profile-switched entries sequentially.
  useEffect(() => {
    if (isDemoDataActive || isDemoDataActiveRef.current) return;
    if (!vaultBootDoneRef.current && !cloudReplacedMapRunsRef.current && !mapRunsMutatedRef.current && mapRuns.length === 0) {
      return;
    }
    const seq = ++persistSeqRef.current;
    // Capture pruning permission at schedule time so a pre-hydration op never prunes newly hydrated IDB runs.
    const canPruneAtSchedule = vaultBootDoneRef.current || cloudReplacedMapRunsRef.current;
    let cancelled = false;
    const snapshotRuns = mapRuns;
    void enqueueVaultOp(async () => {
      if (cancelled || seq !== persistSeqRef.current || isDemoDataActiveRef.current) return;
      try {
        const vault = getLocalVault();
        const isRealIdb = vault.kind === 'indexeddb';
        const liveRuns = snapshotRuns.filter((run) => !deletedMapRunIdsRef.current.has(run.id));
        if (liveRuns.length === 0) {
          if (canPruneAtSchedule && isRealIdb) {
            await vault.clear('map_runs');
          } else if (isRealIdb && deletedMapRunIdsRef.current.size > 0) {
            for (const deletedId of deletedMapRunIdsRef.current) {
              await vault.delete('map_runs', deletedId);
            }
          }
          return;
        }
        if (isRealIdb) {
          const existing = await vault.getAll<MapRunRecord>('map_runs');
          if (cancelled || seq !== persistSeqRef.current || isDemoDataActiveRef.current) return;
          if (getLocalVault().kind === 'indexeddb') {
            const currentIds = new Set(liveRuns.map((run) => run.id));
            for (const entry of existing) {
              if (!currentIds.has(entry.key) && (canPruneAtSchedule || deletedMapRunIdsRef.current.has(entry.key))) {
                await vault.delete('map_runs', entry.key);
              }
            }
          }
        }
        if (cancelled || seq !== persistSeqRef.current || isDemoDataActiveRef.current) return;
        await saveMapRunsToVault(liveRuns);
      } catch {
        // IndexedDB unavailable: localStorage still persists mapRuns.
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mapRuns, isDemoDataActive, isDemoDataActiveRef, enqueueVaultOp]);

  // Renderers read clock via services/clock; state updates only on completion.
  useEffect(() => {
    let timer: number | null = null;
    const settle = () => setCommanders((prev) => settleCommanders(prev, Date.now()));
    const schedule = () => {
      const ends = commandersRef.current
        .map(commanderEndsAtMs)
        .filter((endsAt): endsAt is number => endsAt !== null);
      if (ends.length === 0) return;
      // Re-check at least every 30 s: a timer does not count time the machine spent asleep.
      const delay = Math.min(Math.max(Math.min(...ends) - Date.now(), 250), 30_000);
      timer = window.setTimeout(() => {
        settle();
        schedule();
      }, delay);
    };
    // Background windows throttle timers, so settle again as soon as the window is shown.
    const handleVisibility = () => {
      if (!document.hidden) settle();
    };
    schedule();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [commanders]);

  const sessionDeathsOnRuns = useMemo(
    () => mapRuns.reduce((sum, run) => (sessionRunIds.includes(run.id) ? sum + run.deaths : sum), 0),
    [mapRuns, sessionRunIds],
  );

  const zoneCheatSheet = useMemo(() => matchCheatSheetForZone(CHEAT_SHEETS, currentZone), [currentZone]);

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
      activeHourlyUpkeep,
      readyCount,
    };
  }, [ledger, commanders]);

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
      if (!target || target.status !== 'ready_to_claim') return;
      setLedger((prev) =>
        [
          {
            id: `led-${Date.now()}-${commanderId}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: new Date().toTimeString().slice(0, 5),
            commanderName: target.name,
            waystoneTier: target.waystoneTier,
            troopSetup: target.troopComposition.split('·')[0]?.trim() || target.troopComposition,
            enemyType: target.enemyType,
            goldSpent: target.goldCost,
            goldReturned,
            exaltEquivalent,
            notableDrop: notableDrop || '화폐 및 보급품',
          },
          ...prev,
        ].slice(0, 40),
      );
      setFortressGoldReserve((g) => g + goldReturned);
      setCommanders((prev) =>
        prev.map((c) => (c.id === commanderId ? { ...c, status: 'idle', remainingSec: c.durationSec } : c)),
      );
      pushToast('jade', `${target.name} 보상 수령 완료`, `+${goldReturned.toLocaleString()} 골드 · ${exaltEquivalent} 엑잘`);
    },
    [pushToast],
  );

  const completeCommanderNow = useCallback((commanderId: string) => {
    setCommanders((prev) =>
      prev.map((c) => (c.id === commanderId ? { ...c, status: 'ready_to_claim', remainingSec: 0 } : c)),
    );
  }, []);

  const toggleCampaignStep = useCallback((stepId: string) => {
    setCampaignSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, completed: !s.completed } : s)));
  }, []);

  const updateCampaignNote = useCallback((stepId: string, note: string) => {
    setCampaignSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, userNote: note } : s)));
  }, []);

  const addCustomPoiStep = useCallback(
    (act: 5 | 6, zoneKo: string, titleKo: string, note: string) => {
      setCampaignSteps((prev) => [
        ...prev,
        {
          id: `poi-${Date.now()}`,
          act,
          zoneEn: zoneKo,
          zoneKo,
          rewardType: 'conquest',
          rewardBadge: '사용자 메모',
          titleKo,
          titleEn: titleKo,
          detailKo: note || '직접 기록한 오리아스 거점 정보',
          detailEn: note,
          completed: false,
          userNote: note,
        },
      ]);
      pushToast('gold', `${act}막 신규 메모 저장`, `${zoneKo} · ${titleKo}`);
    },
    [pushToast],
  );

  const correctCampaignSessionSplit = useCallback((sessionId: string, splitId: string, elapsedSec: number) => {
    setCampaignSessions((previous) =>
      previous.map((session) =>
        session.id === sessionId ? correctCampaignSplit(session, splitId, elapsedSec) : session,
      ),
    );
  }, []);

  const updateMapRun = useCallback((runId: string, patch: Partial<MapRunRecord>) => {
    const safePatch: Partial<MapRunRecord> = { ...patch };
    if (typeof safePatch.tier === 'number') {
      safePatch.tier = Number.isFinite(safePatch.tier) ? Math.max(1, Math.min(20, Math.round(safePatch.tier))) : 1;
    }
    if (typeof safePatch.durationSec === 'number') {
      safePatch.durationSec = Number.isFinite(safePatch.durationSec) ? Math.max(0, Math.round(safePatch.durationSec)) : 0;
    }
    if (typeof safePatch.hideoutBeforeSec === 'number') {
      safePatch.hideoutBeforeSec = Number.isFinite(safePatch.hideoutBeforeSec)
        ? Math.max(0, Math.round(safePatch.hideoutBeforeSec))
        : 0;
    }
    if (typeof safePatch.deaths === 'number') {
      safePatch.deaths = Number.isFinite(safePatch.deaths) ? Math.max(0, Math.round(safePatch.deaths)) : 0;
    }
    if (!isDemoDataActiveRef.current) mapRunsMutatedRef.current = true;
    setMapRuns((previous) => previous.map((run) => (run.id === runId ? { ...run, ...safePatch, id: run.id } : run)));
  }, [isDemoDataActiveRef]);

  const addManualMapRun = useCallback(
    (zone: string) => {
      const now = new Date();
      const run: MapRunRecord = {
        id: crypto.randomUUID(),
        zone: zone.trim() || '수동 지도 회차',
        tier: 1,
        startedAt: now.toISOString(),
        endedAt: now.toISOString(),
        durationSec: 0,
        hideoutBeforeSec: 0,
        deaths: 0,
        completed: false,
        sessionId: campaignSessionsRef.current.at(-1)?.id,
        character: logCharacterRef.current,
        league: selectedLeagueRef.current,
        costs: structuredClone(mapRunPlanRef.current.costs),
        loot: [],
        strategyTags: [...mapRunPlanRef.current.strategyTags],
        note: mapRunPlanRef.current.note,
      };
      if (!isDemoDataActiveRef.current) mapRunsMutatedRef.current = true;
      setMapRuns((previous) => [run, ...previous]);
      return run.id;
    },
    [isDemoDataActiveRef, logCharacterRef, selectedLeagueRef],
  );

  const deleteMapRun = useCallback(
    (runId: string) => {
      setMapRuns((previous) => previous.filter((run) => run.id !== runId));
      if (isDemoDataActiveRef.current) return;
      deletedMapRunIdsRef.current.add(runId);
      mapRunsMutatedRef.current = true;
      void enqueueVaultOp(async () => {
        try {
          await deleteMapRunFromVault(runId);
        } catch {
          // Ignore IndexedDB errors
        }
      });
    },
    [enqueueVaultOp, isDemoDataActiveRef],
  );

  const setCheatSheetId = useCallback((id: string) => {
    if (!CHEAT_SHEETS.some((sheet) => sheet.id === id)) return;
    setCheatSheetIdState(id);
    setCheatOpenSeq((seq) => seq + 1);
  }, []);

  const setCheatNote = useCallback((sheetId: string, note: string) => {
    setCheatNotes((prev) => {
      const next = { ...prev };
      if (note.trim()) next[sheetId] = note.slice(0, CHEAT_NOTE_MAX);
      else delete next[sheetId];
      return next;
    });
  }, []);

  /** A pin key is `<sheetId>:<entryId>`. */
  const toggleCheatPin = useCallback((key: string) => {
    setCheatPins((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }, []);

  const toggleBuildTag = useCallback((tag: BuildTag) => {
    setBuildProfile((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  }, []);

  const saveRegexQuickslot = useCallback(
    (slot: Omit<SavedRegexSlot, 'id'>) => {
      setSavedRegexSlots((prev) => [{ ...slot, id: `slot-${Date.now()}` }, ...prev]);
      pushToast('jade', '정규식 퀵슬롯 저장 완료', slot.nameKo);
    },
    [pushToast],
  );

  const deleteRegexQuickslot = useCallback((id: string) => {
    setSavedRegexSlots((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const toggleLaunchCheck = useCallback((id: string) => {
    setLaunchChecklist((prev) => prev.map((c) => (c.id === id ? { ...c, completed: !c.completed } : c)));
  }, []);

  const updateTradePreset = useCallback((updated: TradePreset) => {
    setTradePresets((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }, []);

  const toggleTradeLedgerEntry = useCallback((id: string) => {
    setTradeLedger((prev) => toggleTradeLedgerEntryStatus(prev, id));
  }, []);

  const removeTradeLedgerEntry = useCallback((id: string) => {
    setTradeLedger((prev) => prev.filter((e) => e.id !== id));
  }, []);

  const clearTradeLedger = useCallback(() => {
    setTradeLedger([]);
    setTradeSessionStartedAt(Date.now());
  }, []);

  const addManualTradeLedgerEntry = useCallback(
    (input: {
      direction: 'incoming' | 'outgoing';
      counterparty: string;
      itemName: string;
      priceAmount: number;
      priceCurrency: TradeWhisperCurrency;
    }) => {
      const entry = createTradeLedgerEntry(
        {
          timestamp: new Date().toTimeString().slice(0, 8),
          loggedAt: Date.now(),
          whisper: {
            direction: input.direction,
            counterparty: input.counterparty.trim() || '직접 입력',
            itemName: input.itemName.trim() || '거래 아이템',
            priceAmount: input.priceAmount,
            priceCurrency: input.priceCurrency,
            body: '수동 기록',
          },
        },
        marketRatesRef.current,
      );
      setTradeLedger((prev) => [entry, ...prev].slice(0, 200));
    },
    [marketRatesRef],
  );

  return {
    commanders,
    setCommanders,
    commandersRef,
    ledger,
    setLedger,
    fortressGoldReserve,
    setFortressGoldReserve,
    troopCounters,
    goldStats,
    dispatchCommander,
    claimCommander,
    completeCommanderNow,
    campaignSteps,
    setCampaignSteps,
    campaignSessions,
    setCampaignSessions,
    campaignSessionsRef,
    toggleCampaignStep,
    updateCampaignNote,
    addCustomPoiStep,
    correctCampaignSessionSplit,
    mapRuns,
    setMapRuns,
    replaceMapRunsFromCloud,
    mapRunPlan,
    setMapRunPlan,
    mapRunPlanRef,
    mapRunPlanPresets,
    setMapRunPlanPresets,
    sessionRunIds,
    setSessionRunIds,
    sessionDeathsOnRuns,
    updateMapRun,
    addManualMapRun,
    deleteMapRun,
    cheatSheets: CHEAT_SHEETS,
    cheatSheetId,
    setCheatSheetId,
    setCheatSheetIdState,
    cheatOpenSeq,
    setCheatOpenSeq,
    zoneCheatSheet,
    cheatNotes,
    setCheatNotes,
    setCheatNote,
    cheatPins,
    setCheatPins,
    toggleCheatPin,
    buildProfile,
    setBuildProfile,
    buildProfileRef,
    toggleBuildTag,
    tradePresets,
    setTradePresets,
    selectedTradePresetId,
    setSelectedTradePresetId,
    updateTradePreset,
    watchlist,
    setWatchlist,
    tradeLedger,
    setTradeLedger,
    tradeSessionStartedAt,
    toggleTradeLedgerEntry,
    removeTradeLedgerEntry,
    clearTradeLedger,
    addManualTradeLedgerEntry,
    regexPresets,
    savedRegexSlots,
    setSavedRegexSlots,
    saveRegexQuickslot,
    deleteRegexQuickslot,
    launchChecklist,
    setLaunchChecklist,
    toggleLaunchCheck,
  };
}
