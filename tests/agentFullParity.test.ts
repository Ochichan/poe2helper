import * as authoringBridge from '../src/services/nativeBridge';
import { gearSlotFromPobItemText, socketableNames } from '../src/engine/pobItemText';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AGENT_COMMANDS, STORE_ACTION_COMMANDS } from '../src/agent/commands';
import { createAgentRuntime } from '../src/agent/runtime';
import { STATE_SECTIONS } from '../src/agent/snapshot';
import { INITIAL_OFFICIAL_BUILD_GUIDE } from '../src/data/buildData';
import { runAiTurn } from '../src/ai/orchestrator';
import { applyBuildProposal, previewProposalOnState, rebaseBuildProposal } from '../src/ai/proposalEngine';
import { AI_TOOL_DEFS, executeAiTool } from '../src/ai/toolRegistry';
import type { A2uiActionDispatch } from '../src/ai/a2ui/types';
import {
  AI_MODELS,
  DEFAULT_AI_AUTH_STATUS,
  DEFAULT_AI_SETTINGS,
  type AiChatThread,
  type AiModelDef,
  type AiProviderId,
  type AiSettings,
  type BuildProposal,
} from '../src/types/ai';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import { INITIAL_CAMPAIGN_STEPS, INITIAL_MAP_RUNS } from '../src/data/campaignData';
import { CHEAT_SHEETS } from '../src/data/cheatsheetData';
import { DISPATCH_PRESETS, INITIAL_COMMANDERS, INITIAL_LEDGER, TROOP_COUNTER_MATRIX } from '../src/data/conquestData';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { POE2_ATLAS_NODES, toggleAtlasNodeWithDeps } from '../src/data/poe2AtlasTree';
import {
  POE2_ITEM_BASES,
  POE2_UNIQUE_ITEMS,
  createDefaultCharms,
  createDefaultFlasks,
  createWeaponSet2FromGear,
} from '../src/data/poe2ItemCatalog';
import { BUILD_REFORGE_PRESETS, SAMPLE_CLIPBOARD_ITEMS } from '../src/data/reforgeData';
import { REGEX_OPTIONS, STARTER_REGEX_PRESETS } from '../src/data/regexData';
import { INITIAL_DEATH_LOGS, INITIAL_LAUNCH_CHECKLIST } from '../src/data/squadData';
import { INITIAL_TRADE_PRESETS, INITIAL_TRADE_WATCHLIST } from '../src/data/tradeData';
import { serializeOfficialBuildJson } from '../src/engine/buildCalcEngine';
import { EMPTY_BUILD_HISTORY, recordBuildChange, redoBuildChange, restoreBuildHistory, undoBuildChange } from '../src/engine/buildCompareEngine';
import { mergeBuildConfig, type Pob2BuildConfigPatch } from '../src/engine/buildConfigEngine';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import { allocateWeaponSetPassive, normalizeWeaponSetNodes, unallocateWeaponSetPassive } from '../src/engine/buildTreeExtras';
import { parsePoe2ItemText } from '../src/engine/itemParser';
import {
  buildInitialAllocatedNodesForClass,
  calculatePob2Build,
  decodePob2BuildCode,
  encodePob2BuildCode,
  removeNodeAndPruneOrphans,
} from '../src/engine/pob2Engine';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import type {
  DisplayPreferences,
  EquippedGearSlot,
  GearSlotId,
  Pob2BuildState,
  Pob2CharmSlot,
  Pob2FlaskSlot,
  SavedBuildEntry,
  SkillLinkSetup,
} from '../src/types/pob2';
import type { SquadSharedItem } from '../src/types/poe2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

const DEATH_MOD_LABELS: Record<string, string> = Object.fromEntries(
  REGEX_OPTIONS.filter((opt) => opt.mode === 'waystone' && opt.kind === 'exclude').map((opt) => [opt.id, opt.labelKo]),
);

function createStatefulMockStore() {
  const initialPob = createInitialPob2State();
  const initTree = buildInitialAllocatedNodesForClass(bundle.tree, initialPob.classId, initialPob.ascendancyId);
  initialPob.allocatedNodeIds = initTree.allocatedNodeIds;
  if (initTree.defaultJewelSocketId) {
    initialPob.socketedJewels[initTree.defaultJewelSocketId] = 'jewel-timelost-small';
  }

  let history = EMPTY_BUILD_HISTORY;
  const savedFiles = new Map<string, string>();
  const recompute = () => {
    store.pob2Report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, store.pob2State);
    if (store.pob2CompareRef) {
      store.pob2CompareReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, store.pob2CompareRef.state);
    } else {
      store.pob2CompareReport = null;
    }
    store.pob2History = history.past;
    store.pob2RedoCount = history.future.length;
  };
  const setPob = (updater: Pob2BuildState | ((prev: Pob2BuildState) => Pob2BuildState)) => {
    const prev = store.pob2State;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    if (next === prev) return;
    history = recordBuildChange(history, prev, next, Date.now());
    store.pob2State = next;
    recompute();
  };

  const store: any = {
    activeView: 'command',
    commandSubTab: 'dispatch',
    campaignSubTab: 'campaign',
    buildSubTab: 'tree',
    reforgeSubTab: 'appraise',
    isCompactHud: false,
    isDesktop: false,
    serverUrl: 'http://127.0.0.1:4100',
    squadUser: null,
    hasSquadSession: false,
    datasets: [{ id: 'ds-1', name: '1호기', starterBuild: 'starter', updatedAt: new Date().toISOString(), payload: {} }],
    activeDatasetId: 'ds-1',
    syncStatus: 'offline',
    authModalOpen: false,
    squadMembers: [],
    sharedItems: [
      {
        id: 'sh-1',
        authorId: 'u1',
        authorName: '테스터',
        kind: 'regex',
        title: '공유 정규식',
        subtitle: '',
        payload: { nameKo: '공유', mode: 'waystone', clientLang: 'ko', regex: '"!관통"' },
        createdAt: new Date().toISOString(),
      },
    ] as SquadSharedItem[],
    clientLogPath: '/tmp/Client.txt',
    buildPlannerDir: '/tmp/BuildPlanner',
    localBuildFiles: [] as string[],
    logWatchActive: false,
    hideoutSoundEnabled: true,
    currentZone: '오리아스 사원 구역',
    isInHideout: false,
    characterLevel: 84,
    sessionDeaths: 1,
    zoneEnteredAt: Date.now() - 30_000,
    recentEvents: [],
    toastMessage: null,
    commanders: structuredClone(INITIAL_COMMANDERS),
    ledger: structuredClone(INITIAL_LEDGER),
    fortressGoldReserve: 68400,
    troopCounters: TROOP_COUNTER_MATRIX,
    goldStats: { totalSpent: 10000, totalReturned: 20000, netGold: 10000, totalEx: 20, activeHourlyUpkeep: 14500, readyCount: 1 },
    tradePresets: structuredClone(INITIAL_TRADE_PRESETS),
    selectedTradePresetId: 'all',
    watchlist: INITIAL_TRADE_WATCHLIST,
    rateLimit: { ruleLabel: '12회/6초', remaining: 12, limit: 12, windowSec: 6, retryAfterSec: 0, lastCheckedAt: '12:00:00' },
    selectedBuildId: BUILD_REFORGE_PRESETS[0].id,
    selectedBuild: BUILD_REFORGE_PRESETS[0],
    selectedBloodvial: 'none',
    activeItemText: SAMPLE_CLIPBOARD_ITEMS[0].text,
    markedModId: 'mod-0',
    parsedItem: parsePoe2ItemText(SAMPLE_CLIPBOARD_ITEMS[0].text, BUILD_REFORGE_PRESETS[0]),
    reforgeEval: null,
    marketRates: {
      league: 'Conquerors of Wraeclast',
      source: 'test',
      updatedAt: new Date().toISOString(),
      items: [{ id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 112, change24h: 2, volumeLevel: '높음', trend: [110, 112], category: 'currency' }],
    },
    selectedLeague: 'Conquerors of Wraeclast',
    priceAlerts: [],
    campaignSteps: structuredClone(INITIAL_CAMPAIGN_STEPS),
    mapRuns: structuredClone(INITIAL_MAP_RUNS),
    deathLogs: structuredClone(INITIAL_DEATH_LOGS),
    deathAnalysis: { total: 0, classified: 0, byDamage: [], topModRisks: [], tips: [] },
    deathModLabels: DEATH_MOD_LABELS,
    cheatSheets: CHEAT_SHEETS,
    cheatSheetId: CHEAT_SHEETS[0].id,
    zoneCheatSheet: null,
    cheatNotes: {} as Record<string, string>,
    cheatPins: [] as string[],
    buildProfile: [] as string[],
    pob2Bundle: bundle,
    pob2State: initialPob,
    pob2Report: null,
    pob2History: [],
    pob2RedoCount: 0,
    pob2CompareRef: null,
    pob2CompareReport: null,
    savedBuilds: [] as SavedBuildEntry[],
    activeSavedBuildId: '',
    displayPrefs: { fontScale: 'normal', density: 'comfortable', showStickyBuildSummary: false, showEnglishNames: false } as DisplayPreferences,
    officialBuildGuide: structuredClone(INITIAL_OFFICIAL_BUILD_GUIDE),
    regexPresets: STARTER_REGEX_PRESETS,
    savedRegexSlots: [{ id: 'slot-1', nameKo: '초기', mode: 'waystone', clientLang: 'ko', regex: '"!관통"' }],
    launchChecklist: structuredClone(INITIAL_LAUNCH_CHECKLIST),

    setActiveView: (v: string) => { store.activeView = v; },
    setCommandSubTab: (t: string) => { store.commandSubTab = t; },
    setCampaignSubTab: (t: string) => { store.campaignSubTab = t; },
    setBuildSubTab: (t: string) => { store.buildSubTab = t; },
    setReforgeSubTab: (t: string) => { store.reforgeSubTab = t; },
    toggleCompactHud: async () => { store.isCompactHud = !store.isCompactHud; },
    setServerUrl: (u: string) => { store.serverUrl = u.trim().replace(/\/+$/, ''); },
    setAuthModalOpen: (o: boolean) => { store.authModalOpen = o; },
    loginSquad: async (username: string) => {
      store.squadUser = { id: 'u-login', username, displayName: username, starterBuild: 'test', currentAct: 5, currentLevel: 84, createdAt: '', lastSeenAt: '' };
      store.hasSquadSession = true;
    },
    registerSquad: async (p: { username: string; displayName: string }) => {
      store.squadUser = { id: 'u-reg', username: p.username, displayName: p.displayName, starterBuild: 'test', currentAct: 1, currentLevel: 1, createdAt: '', lastSeenAt: '' };
      store.hasSquadSession = true;
    },
    logoutSquad: async () => { store.squadUser = null; store.hasSquadSession = false; },
    switchDataset: (id: string) => { store.activeDatasetId = id; },
    createNewDataset: async (name: string) => {
      const id = `ds-${store.datasets.length + 1}`;
      store.datasets = [{ id, name, starterBuild: store.pob2State.buildName, updatedAt: new Date().toISOString(), payload: {} }, ...store.datasets];
      store.activeDatasetId = id;
    },
    publishSharedItem: async (kind: SquadSharedItem['kind'], title: string, subtitle: string, payload: Record<string, unknown>) => {
      store.sharedItems = [{ id: `sh-${Date.now()}`, authorId: 'me', authorName: '나', kind, title, subtitle, payload, createdAt: new Date().toISOString() }, ...store.sharedItems];
    },
    importSharedItem: () => true,
    setClientLogPath: (p: string) => { store.clientLogPath = p; },
    setBuildPlannerDir: (p: string) => { store.buildPlannerDir = p; },
    refreshLocalBuildFiles: async () => {},
    toggleLogWatcher: async () => { store.logWatchActive = !store.logWatchActive; },
    setHideoutSoundEnabled: (e: boolean) => { store.hideoutSoundEnabled = e; },
    dismissToast: () => { store.toastMessage = null; },
    pushToast: (tone: string, title: string, detail: string) => { store.toastMessage = { id: `t-${Date.now()}`, tone, title, detail }; },
    ingestLogLine: () => {},
    ingestClipboardItem: (text: string) => {
      store.activeItemText = text;
      store.parsedItem = parsePoe2ItemText(text, store.selectedBuild);
    },
    setFortressGoldReserve: (n: number) => { store.fortressGoldReserve = n; },
    dispatchCommander: (id: string, presetId: string) => {
      const preset = DISPATCH_PRESETS.find((p) => p.id === presetId)!;
      store.commanders = store.commanders.map((c: any) => (c.id === id ? { ...c, status: 'active', durationSec: preset.durationSec, startedAt: Date.now() } : c));
      store.fortressGoldReserve -= preset.goldCost;
    },
    claimCommander: (id: string, gold: number, exalt: number, note: string) => {
      store.ledger = [{ id: `led-${Date.now()}`, timestamp: '12:00', commanderName: id, waystoneTier: 15, troopSetup: '보병', enemyType: '해적', goldSpent: 1000, goldReturned: gold, exaltEquivalent: exalt, notableDrop: note }, ...store.ledger];
      store.commanders = store.commanders.map((c: any) => (c.id === id ? { ...c, status: 'idle', startedAt: undefined } : c));
    },
    completeCommanderNow: (id: string) => {
      store.commanders = store.commanders.map((c: any) => (c.id === id ? { ...c, status: 'ready_to_claim', remainingSec: 0, startedAt: undefined } : c));
    },
    setSelectedTradePresetId: (id: string) => { store.selectedTradePresetId = id; },
    updateTradePreset: (u: any) => { store.tradePresets = store.tradePresets.map((p: any) => (p.id === u.id ? u : p)); },
    setSelectedBuildId: (id: string) => { store.selectedBuildId = id; },
    setSelectedBloodvial: (v: string) => { store.selectedBloodvial = v; },
    setMarkedModId: (id: string | null) => { store.markedModId = id; },
    setCraftExchange: (value: any) => { store.craftExchange = value; },
    refreshMarketRates: async (league?: string) => {
      store.marketRates = { ...store.marketRates, league: league ?? store.marketRates.league, items: [...store.marketRates.items] };
    },
    addPriceAlert: (itemId: string, itemNameKo: string, direction: 'below' | 'above', targetEx: number) => {
      store.priceAlerts = [{ id: `al-${Date.now()}`, itemId, itemNameKo, direction, targetEx }, ...store.priceAlerts];
    },
    deletePriceAlert: (id: string) => { store.priceAlerts = store.priceAlerts.filter((a: any) => a.id !== id); },
    toggleCampaignStep: (id: string) => { store.campaignSteps = store.campaignSteps.map((s: any) => (s.id === id ? { ...s, completed: !s.completed } : s)); },
    updateCampaignNote: (id: string, note: string) => { store.campaignSteps = store.campaignSteps.map((s: any) => (s.id === id ? { ...s, userNote: note } : s)); },
    addCustomPoiStep: (act: number, zoneKo: string, titleKo: string, note: string) => {
      store.campaignSteps = [...store.campaignSteps, { id: `poi-${Date.now()}`, act, zoneEn: zoneKo, zoneKo, rewardType: 'conquest', rewardBadge: '메모', titleKo, titleEn: titleKo, detailKo: note, detailEn: note, completed: false, userNote: note }];
    },
    addDeathLog: (damageType: string, mapModNote: string, extra?: any) => {
      store.deathLogs = [{ id: `death-${Date.now()}`, timestamp: '12:00', zone: store.currentZone, damageType, mapModNote, at: Date.now(), contentId: extra?.contentId, modIds: extra?.modIds }, ...store.deathLogs];
    },
    updateDeathLog: (id: string, patch: any) => { store.deathLogs = store.deathLogs.map((d: any) => (d.id === id ? { ...d, ...patch } : d)); },
    deleteDeathLog: (id: string) => { store.deathLogs = store.deathLogs.filter((d: any) => d.id !== id); },
    saveDeathRegexSlot: (ids: string[]) => {
      const regex = `"!${ids.join('|')}"`;
      store.savedRegexSlots = [{ id: `slot-d-${Date.now()}`, nameKo: '사망 제외', mode: 'waystone', clientLang: 'ko', regex }, ...store.savedRegexSlots];
      return regex;
    },
    setCheatSheetId: (id: string) => { store.cheatSheetId = id; },
    setCheatNote: (sheetId: string, note: string) => { store.cheatNotes = { ...store.cheatNotes, [sheetId]: note }; },
    toggleCheatPin: (key: string) => {
      store.cheatPins = store.cheatPins.includes(key) ? store.cheatPins.filter((k: string) => k !== key) : [...store.cheatPins, key];
    },
    toggleBuildTag: (tag: string) => {
      store.buildProfile = store.buildProfile.includes(tag) ? store.buildProfile.filter((t: string) => t !== tag) : [...store.buildProfile, tag];
    },
    setPob2State: setPob,
    setPob2ClassAndAscendancy: (classId: string, ascendancyId?: string) => {
      const cls = bundle.tree.classes.find((c) => c.id === classId)!;
      const ascId = ascendancyId ?? cls.ascendancies[0]?.id ?? '';
      const init = buildInitialAllocatedNodesForClass(bundle.tree, cls.id, ascId);
      setPob((prev) => ({ ...prev, classId: cls.id, ascendancyId: ascId, allocatedNodeIds: init.allocatedNodeIds, socketedJewels: {} }));
    },
    allocatePob2PassivePath: (ids: string[]) => setPob((prev) => ({ ...prev, allocatedNodeIds: [...new Set([...prev.allocatedNodeIds, ...ids])] })),
    unallocatePob2PassiveNode: (nodeId: string) => {
      const cls = bundle.tree.classes.find((c) => c.id === store.pob2State.classId)!;
      const asc = cls.ascendancies.find((a) => a.id === store.pob2State.ascendancyId);
      setPob((prev) => ({ ...prev, allocatedNodeIds: removeNodeAndPruneOrphans(bundle.tree, prev.allocatedNodeIds, nodeId, cls.startNodeId, asc?.startNodeId ?? null) }));
    },
    resetPob2PassiveTree: () => {
      const cls = bundle.tree.classes.find((c) => c.id === store.pob2State.classId)!;
      const asc = cls.ascendancies.find((a) => a.id === store.pob2State.ascendancyId);
      setPob((prev) => ({ ...prev, allocatedNodeIds: [cls.startNodeId, asc?.startNodeId].filter(Boolean) as string[], socketedJewels: {} }));
    },
    socketPob2Jewel: (sockId: string, jewelId: string | null) => {
      setPob((prev) => {
        const next = { ...prev.socketedJewels };
        if (!jewelId) delete next[sockId];
        else next[sockId] = jewelId;
        return { ...prev, socketedJewels: next };
      });
    },
    updatePob2SkillSetup: (id: string, patch: Partial<SkillLinkSetup>) => setPob((prev) => ({ ...prev, skills: prev.skills.map((s) => (s.id === id ? { ...s, ...patch } : s)) })),
    addPob2SkillSetup: (skillId: string, extra?: Partial<SkillLinkSetup>) => {
      const id = `sk-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      setPob((prev) => ({
        ...prev,
        skills: [...prev.skills, { id, nameKo: skillId, activeSkillId: skillId, gemLevel: 20, quality: 0, linkSockets: 5, supportIds: [], enabled: true, ...extra }],
      }));
    },
    duplicatePob2SkillSetup: (id: string) => {
      setPob((prev) => {
        const src = prev.skills.find((s) => s.id === id)!;
        const copyId = `sk-dup-${Date.now()}`;
        return { ...prev, skills: [...prev.skills, { ...structuredClone(src), id: copyId }], activeSkillSetupId: copyId };
      });
    },
    reorderPob2SkillSetup: (id: string, dir: 'up' | 'down') => {
      setPob((prev) => {
        const idx = prev.skills.findIndex((s) => s.id === id);
        const t = dir === 'up' ? idx - 1 : idx + 1;
        if (t < 0 || t >= prev.skills.length) return prev;
        const arr = [...prev.skills];
        const [m] = arr.splice(idx, 1);
        arr.splice(t, 0, m);
        return { ...prev, skills: arr };
      });
    },
    deletePob2SkillSetup: (id: string) => setPob((prev) => ({ ...prev, skills: prev.skills.filter((s) => s.id !== id) })),
    setPob2ActiveWeaponSet: (setNum: 1 | 2) => setPob((prev) => ({ ...prev, activeWeaponSet: setNum, weaponSet2: setNum === 2 ? prev.weaponSet2 ?? createWeaponSet2FromGear(prev.gear) : prev.weaponSet2 })),
    updatePob2GearSlot: (slotId: GearSlotId, patch: Partial<EquippedGearSlot>) => {
      setPob((prev) => {
        if (prev.activeWeaponSet === 2 && (slotId === 'weapon' || slotId === 'offhand')) {
          const ws2 = prev.weaponSet2 ?? createWeaponSet2FromGear(prev.gear);
          return { ...prev, weaponSet2: { ...ws2, [slotId]: { ...ws2[slotId], ...patch } } };
        }
        return { ...prev, gear: { ...prev.gear, [slotId]: { ...prev.gear[slotId], ...patch } } };
      });
    },
    socketPob2GearRune: (slotId: GearSlotId, idx: number, runeId: string) => {
      setPob((prev) => {
        const slot = prev.gear[slotId];
        const arr = [...slot.socketedIds];
        while (arr.length < slot.maxSockets) arr.push('');
        arr[idx] = runeId;
        return { ...prev, gear: { ...prev.gear, [slotId]: { ...slot, socketedIds: arr } } };
      });
    },
    equipPastedItemToGearSlot: (slotId: GearSlotId, text: string) => {
      const parsed = parsePoe2ItemText(text)!;
      setPob((prev) => ({ ...prev, gear: { ...prev.gear, [slotId]: { ...prev.gear[slotId], nameKo: parsed.name, modLines: parsed.mods.map((m) => m.text) } } }));
    },
    updatePob2Flask: (flaskId: string, patch: Partial<Pob2FlaskSlot>) => setPob((prev) => ({ ...prev, flasks: (prev.flasks ?? createDefaultFlasks()).map((f) => (f.id === flaskId ? { ...f, ...patch } : f)) })),
    updatePob2Charm: (charmId: string, patch: Partial<Pob2CharmSlot>) => setPob((prev) => ({ ...prev, charms: (prev.charms ?? createDefaultCharms(3)).map((c) => (c.id === charmId ? { ...c, ...patch } : c)) })),
    addPob2StashItem: (slotId: GearSlotId, item: EquippedGearSlot, sourceKo?: string) => setPob((prev) => ({ ...prev, itemStash: [{ id: `st-${Date.now()}-${Math.floor(Math.random() * 100)}`, slotId, item: structuredClone(item), sourceKo, savedAt: Date.now() }, ...(prev.itemStash ?? [])] })),
    equipPob2StashItem: (id: string) => {
      const entry = (store.pob2State.itemStash ?? []).find((e: any) => e.id === id);
      if (entry) store.updatePob2GearSlot(entry.slotId, entry.item);
    },
    deletePob2StashItem: (id: string) => setPob((prev) => ({ ...prev, itemStash: (prev.itemStash ?? []).filter((e) => e.id !== id) })),
    savePob2GearSet: (nameKo: string) => {
      const id = `gset-${Date.now()}`;
      setPob((prev) => ({ ...prev, gearSets: [...(prev.gearSets ?? []), { id, nameKo, gear: structuredClone(prev.gear) }], activeGearSetId: id }));
    },
    switchPob2GearSet: (id: string) => {
      const found = (store.pob2State.gearSets ?? []).find((g: any) => g.id === id);
      if (found) setPob((prev) => ({ ...prev, gear: structuredClone(found.gear), activeGearSetId: id }));
    },
    deletePob2GearSet: (id: string) => setPob((prev) => ({ ...prev, gearSets: (prev.gearSets ?? []).filter((g) => g.id !== id) })),
    allocatePob2WeaponSetNode: (setNum: 1 | 2, nodeId: string) => {
      const res = allocateWeaponSetPassive(bundle.tree, store.pob2State, setNum, nodeId);
      if (!res.errorKo) setPob((prev) => ({ ...prev, weaponSetNodes: res.next }));
    },
    unallocatePob2WeaponSetNode: (setNum: 1 | 2, nodeId: string) => {
      const res = unallocateWeaponSetPassive(bundle.tree, store.pob2State, setNum, nodeId);
      setPob((prev) => ({ ...prev, weaponSetNodes: res.next }));
    },
    clearPob2WeaponSetNodes: (setNum?: 1 | 2) => {
      const cur = normalizeWeaponSetNodes(store.pob2State.weaponSetNodes);
      setPob((prev) => ({ ...prev, weaponSetNodes: setNum === 1 ? { ...cur, set1: [] } : setNum === 2 ? { ...cur, set2: [] } : { set1: [], set2: [] } }));
    },
    setPob2AnointedNode: (nodeId: string | null) => setPob((prev) => ({ ...prev, anointedNodeId: nodeId })),
    savePob2TreeSpec: (nameKo: string) => {
      const id = `tspec-${Date.now()}`;
      setPob((prev) => ({ ...prev, treeSpecs: [...(prev.treeSpecs ?? []), { id, nameKo, allocatedNodeIds: [...prev.allocatedNodeIds], socketedJewels: { ...prev.socketedJewels } }], activeTreeSpecId: id }));
    },
    switchPob2TreeSpec: (id: string) => {
      const found = (store.pob2State.treeSpecs ?? []).find((s: any) => s.id === id);
      if (found) setPob((prev) => ({ ...prev, allocatedNodeIds: [...found.allocatedNodeIds], activeTreeSpecId: id }));
    },
    deletePob2TreeSpec: (id: string) => setPob((prev) => ({ ...prev, treeSpecs: (prev.treeSpecs ?? []).filter((s) => s.id !== id) })),
    togglePob2AtlasNode: (nodeId: string) => setPob((prev) => ({ ...prev, atlasNodeIds: toggleAtlasNodeWithDeps(prev.atlasNodeIds ?? [], nodeId) })),
    resetPob2AtlasTree: () => setPob((prev) => ({ ...prev, atlasNodeIds: [] })),
    exportPob2ShareCode: () => encodePob2BuildCode(store.pob2State),
    importPob2ShareCode: (code: string) => {
      const dec = decodePob2BuildCode(code);
      if (!isCompleteBuildState(dec)) return false;
      setPob(dec);
      return true;
    },
    applyBuildPreset: (id: string) => {
      const preset = BUILD_PRESETS.find((p) => p.id === id)!;
      const res = resolveBuildPreset(bundle.tree, preset);
      setPob(res.state);
      return true;
    },
    undoPob2Build: () => {
      const res = undoBuildChange(history, store.pob2State, Date.now());
      if (!res) return false;
      history = res.history;
      store.pob2State = res.state;
      recompute();
      return true;
    },
    redoPob2Build: () => {
      const res = redoBuildChange(history, store.pob2State, Date.now());
      if (!res) return false;
      history = res.history;
      store.pob2State = res.state;
      recompute();
      return true;
    },
    restorePob2History: (id: string) => {
      const res = restoreBuildHistory(history, store.pob2State, id, Date.now());
      if (!res) return false;
      history = res.history;
      store.pob2State = res.state;
      recompute();
      return true;
    },
    setPob2CompareFromCode: (code: string) => {
      const dec = decodePob2BuildCode(code);
      if (!isCompleteBuildState(dec)) return false;
      store.pob2CompareRef = { labelKo: '코드', state: dec };
      recompute();
      return true;
    },
    setPob2CompareFromPreset: (id: string) => {
      const p = BUILD_PRESETS.find((x) => x.id === id)!;
      store.pob2CompareRef = { labelKo: p.nameKo, state: resolveBuildPreset(bundle.tree, p).state };
      recompute();
      return true;
    },
    setPob2CompareFromVault: (id: string) => {
      const found = store.savedBuilds.find((b: SavedBuildEntry) => b.id === id);
      if (!found) return false;
      store.pob2CompareRef = { labelKo: found.nameKo, state: structuredClone(found.state) };
      recompute();
      return true;
    },
    pinPob2CompareFromCurrent: () => {
      store.pob2CompareRef = { labelKo: '고정', state: structuredClone(store.pob2State) };
      recompute();
    },
    clearPob2Compare: () => { store.pob2CompareRef = null; recompute(); },
    setPob2Notes: (t: string) => { store.pob2State = { ...store.pob2State, notes: t }; },
    updatePob2Config: (patch: Pob2BuildConfigPatch) => setPob((prev) => ({ ...prev, config: mergeBuildConfig(prev.config, patch) })),
    setPobConfigValues: (values: Record<string, number | boolean | string | null>) =>
      setPob((prev) => {
        const next = { ...(prev.pobConfig ?? {}) };
        for (const [key, value] of Object.entries(values)) {
          if (value === null || value === '') delete next[key];
          else next[key] = value;
        }
        return { ...prev, pobConfig: next };
      }),
    setPob2AttributeNodeChoice: (nodeIds: string | string[], attr: 'str' | 'dex' | 'int' | null) =>
      setPob((prev) => {
        const next = { ...(prev.attributeNodeChoices ?? {}) };
        for (const id of Array.isArray(nodeIds) ? nodeIds : [nodeIds]) {
          if (attr === null) delete next[id];
          else next[id] = attr;
        }
        return { ...prev, attributeNodeChoices: next };
      }),
    equipPobItemText: (slotId: GearSlotId, rawText: string) => {
      const names = socketableNames(bundle.socketables);
      const item = gearSlotFromPobItemText(slotId, rawText, names);
      setPob((prev) => {
        if (prev.activeWeaponSet === 2 && (slotId === 'weapon' || slotId === 'offhand')) {
          const ws2 = prev.weaponSet2 ?? createWeaponSet2FromGear(prev.gear);
          return { ...prev, weaponSet2: { ...ws2, [slotId]: { ...item, slotKo: ws2[slotId].slotKo } } };
        }
        return { ...prev, gear: { ...prev.gear, [slotId]: { ...item, slotKo: prev.gear[slotId].slotKo } } };
      });
    },
    // The test process has no PoB2 engine, which is also what the web build reports.
    pobPrecise: {
      view: {
        engine: 'pob2',
        state: 'unavailable',
        available: false,
        stale: false,
        outputs: null,
        summary: null,
        loadWarnings: [],
        error: null,
        calcMs: null,
        pobCommit: null,
        epoch: 0,
      },
      refresh: () => {},
    },
    saveCurrentBuildToVault: (nameKo: string, tags: string[] = []) => {
      const id = `bld-${Date.now()}-${store.savedBuilds.length}`;
      store.savedBuilds = [{ id, nameKo, tags, updatedAt: Date.now(), state: structuredClone(store.pob2State) }, ...store.savedBuilds];
      store.activeSavedBuildId = id;
      return id;
    },
    overwriteSavedBuild: (id: string) => {
      store.savedBuilds = store.savedBuilds.map((b: SavedBuildEntry) => (b.id === id ? { ...b, updatedAt: Date.now(), state: structuredClone(store.pob2State) } : b));
    },
    createBlankBuildInVault: (name?: string) => {
      const id = `bld-new-${Date.now()}`;
      const fresh = createInitialPob2State();
      fresh.buildName = name || '새 빌드';
      fresh.allocatedNodeIds = buildInitialAllocatedNodesForClass(bundle.tree, fresh.classId, fresh.ascendancyId).allocatedNodeIds;
      store.savedBuilds = [{ id, nameKo: fresh.buildName, tags: [], updatedAt: Date.now(), state: fresh }, ...store.savedBuilds];
      store.activeSavedBuildId = id;
      setPob(fresh);
      return id;
    },
    loadSavedBuildFromVault: (id: string) => {
      const found = store.savedBuilds.find((b: SavedBuildEntry) => b.id === id);
      if (!found) return false;
      store.activeSavedBuildId = id;
      setPob(structuredClone(found.state));
      return true;
    },
    duplicateSavedBuildInVault: (id: string) => {
      const found = store.savedBuilds.find((b: SavedBuildEntry) => b.id === id)!;
      const copyId = `bld-dup-${Date.now()}`;
      store.savedBuilds = [{ ...structuredClone(found), id: copyId, nameKo: `${found.nameKo} 복사` }, ...store.savedBuilds];
      return copyId;
    },
    deleteSavedBuildFromVault: (id: string) => { store.savedBuilds = store.savedBuilds.filter((b: SavedBuildEntry) => b.id !== id); },
    updateDisplayPrefs: (patch: Partial<DisplayPreferences>) => { store.displayPrefs = { ...store.displayPrefs, ...patch }; },
    setOfficialBuildGuide: (g: any) => { store.officialBuildGuide = g; },
    saveOfficialBuildToDisk: async (file: string) => {
      const fullPath = `${store.buildPlannerDir}/${file}`;
      savedFiles.set(fullPath, serializeOfficialBuildJson(store.officialBuildGuide));
      if (!store.localBuildFiles.includes(fullPath)) store.localBuildFiles = [...store.localBuildFiles, fullPath];
    },
    loadLocalBuildFile: async (fullPath: string) => savedFiles.get(fullPath) ?? null,
    saveRegexQuickslot: (slot: any) => { store.savedRegexSlots = [{ ...slot, id: `slot-${Date.now()}` }, ...store.savedRegexSlots]; },
    deleteRegexQuickslot: (id: string) => { store.savedRegexSlots = store.savedRegexSlots.filter((s: any) => s.id !== id); },
    toggleLaunchCheck: (id: string) => { store.launchChecklist = store.launchChecklist.map((c: any) => (c.id === id ? { ...c, completed: !c.completed } : c)); },
    aiThreads: [{ id: 'aith-1', titleKo: '기본 상담', buildNameTag: '테스트 빌드', createdAt: Date.now(), updatedAt: Date.now(), messages: [] }] as AiChatThread[],
    activeAiThreadId: 'aith-1',
    aiDrawerOpen: false,
    setAiDrawerOpen: (open: boolean) => { store.aiDrawerOpen = open; },
    aiConnectionModalOpen: false,
    setAiConnectionModalOpen: (open: boolean) => { store.aiConnectionModalOpen = open; },
    aiSettings: { ...DEFAULT_AI_SETTINGS } as AiSettings,
    updateAiSettings: (patch: Partial<AiSettings>) => {
      store.aiSettings = {
        ...store.aiSettings,
        ...patch,
        contextSlices: patch.contextSlices ? { ...store.aiSettings.contextSlices, ...patch.contextSlices } : store.aiSettings.contextSlices,
      };
    },
    aiAuthStatus: { ...DEFAULT_AI_AUTH_STATUS },
    refreshAiAuthStatus: async () => store.aiAuthStatus,
    aiModels: [...AI_MODELS] as AiModelDef[],
    aiModelsLoading: false,
    aiModelsUpdatedAt: null as number | null,
    refreshAiModels: async (provider?: AiProviderId) => {
      store.aiModelsUpdatedAt = Date.now();
      return {
        updatedProviders: provider ? [provider] : (['claude_cli'] as AiProviderId[]),
        models: store.aiModels,
      };
    },
    canUndoProposalId: null as string | null,
    loginAiOpenAiSiwc: async () => store.aiAuthStatus,
    saveAiProviderApiKey: async () => store.aiAuthStatus,
    disconnectAiProviderAccount: async () => store.aiAuthStatus,
    aiProposals: [] as BuildProposal[],
    previewAiProposalId: null as string | null,
    aiStreaming: false,
    aiTreeJumpRequest: null as { nodeId: string; nonce: number } | null,
    createAiThread: (titleKo?: string) => {
      const id = `aith-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      store.aiThreads = [{ id, titleKo: titleKo || '새 상담', buildNameTag: store.pob2State.buildName, createdAt: Date.now(), updatedAt: Date.now(), messages: [] }, ...store.aiThreads];
      store.activeAiThreadId = id;
      return id;
    },
    selectAiThread: (id: string) => { store.activeAiThreadId = id; },
    deleteAiThread: (id: string) => {
      store.aiThreads = store.aiThreads.filter((t: AiChatThread) => t.id !== id);
      if (store.aiThreads.length === 0) store.createAiThread('기본 상담');
      else if (store.activeAiThreadId === id) store.activeAiThreadId = store.aiThreads[0].id;
    },
    sendAiMessage: async (prompt: string, opts?: { openDrawer?: boolean }) => {
      if (opts?.openDrawer) store.aiDrawerOpen = true;
      const th = store.aiThreads.find((t: AiChatThread) => t.id === store.activeAiThreadId) ?? store.aiThreads[0];
      const msg: any = { id: `m-${Date.now()}`, role: 'assistant', content: '', createdAt: Date.now(), status: 'streaming', toolTraces: [], surfaces: [], proposalIds: [] };
      const res = await runAiTurn({
        store: store as unknown as AppStore,
        settings: store.aiSettings,
        history: th.messages,
        userText: prompt,
        onUpdate: (patch) => Object.assign(msg, patch),
        onRegisterProposal: (p) => { store.aiProposals = [p, ...store.aiProposals]; },
      });
      Object.assign(msg, res);
      th.messages = [...th.messages, { id: `u-${Date.now()}`, role: 'user', content: prompt, createdAt: Date.now(), status: 'done', toolTraces: [], surfaces: [], proposalIds: [] }, msg];
      return msg;
    },
    cancelAiMessage: () => { store.aiStreaming = false; },
    applyAiProposal: (id: string) => {
      const prop = store.aiProposals.find((p: BuildProposal) => p.id === id);
      if (!prop) return { ok: false, errorKo: 'not found' };
      const res = applyBuildProposal(bundle, store.pob2State, prop);
      if (!res.ok || !res.nextState) return { ok: false, errorKo: res.errorKo };
      setPob(res.nextState);
      store.canUndoProposalId = id;
      store.aiProposals = store.aiProposals.map((p: BuildProposal) => (p.id === id ? { ...p, status: 'applied' } : p));
      return { ok: true };
    },
    rejectAiProposal: (id: string) => {
      store.aiProposals = store.aiProposals.map((p: BuildProposal) => (p.id === id ? { ...p, status: 'rejected' } : p));
    },
    deleteAiProposal: (id: string) => {
      const proposal = store.aiProposals.find((p: BuildProposal) => p.id === id);
      if (!proposal) return { ok: false, errorKo: 'not found' };
      store.aiProposals = store.aiProposals.filter((p: BuildProposal) => p.id !== id);
      store.aiThreads = store.aiThreads.map((thread: AiChatThread) => ({
        ...thread,
        messages: thread.messages.map(message => ({
          ...message,
          proposalIds: message.proposalIds.filter(proposalId => proposalId !== id),
          surfaces: message.surfaces.filter(surface =>
            !Object.values(surface.components).some(component => component.properties?.proposalId === id)),
        })),
      }));
      if (store.previewAiProposalId === id) store.previewAiProposalId = null;
      if (store.pob2CompareRef?.proposalId === id) store.pob2CompareRef = null;
      if (store.canUndoProposalId === id) store.canUndoProposalId = null;
      return { ok: true };
    },
    rebaseAiProposal: (id: string) => {
      const prop = store.aiProposals.find((p: BuildProposal) => p.id === id);
      if (!prop) return { ok: false, errorKo: 'not found' };
      const res = rebaseBuildProposal(bundle, store.pob2State, prop);
      if (!res.ok || !res.proposal) return { ok: false, errorKo: res.errorKo };
      store.aiProposals = store.aiProposals.map((p: BuildProposal) => (p.id === id ? res.proposal! : p));
      return { ok: true };
    },
    setPreviewAiProposalId: (id: string | null) => {
      store.previewAiProposalId = id;
    },
    setPob2CompareFromProposal: (id: string) => {
      const prop = store.aiProposals.find((p: BuildProposal) => p.id === id);
      if (!prop) return false;
      const preview = previewProposalOnState(bundle, store.pob2State, prop);
      store.pob2CompareRef = { labelKo: `AI 제안 · ${prop.titleKo}`, state: preview.simulatedState, proposalId: prop.id };
      store.pob2CompareReport = preview.afterReport;
      return true;
    },
    executeAiToolCommand: (name: string, args: Record<string, unknown>) => {
      if (!AI_TOOL_DEFS.some((t) => t.name === name)) {
        return { ok: false, labelKo: name, summaryKo: 'blocked', data: { error: 'not allowed' } };
      }
      const res = executeAiTool(name, args, store as unknown as AppStore);
      if (res.createdProposal) {
        store.aiProposals = [res.createdProposal, ...store.aiProposals];
      }
      const a2uiEnvelopes = res.a2uiEnvelopes ?? [];
      return {
        ok: res.ok,
        labelKo: res.labelKo,
        summaryKo: res.summaryKo,
        data: res.data,
        proposalId: res.createdProposal?.id ?? null,
        a2uiSurfaceCount: a2uiEnvelopes.length,
        ...(a2uiEnvelopes.length > 0 ? { a2uiEnvelopes } : {}),
      };
    },
    dispatchA2uiAction: async (dispatch: A2uiActionDispatch) => {
      if (dispatch.call.function === 'applyProposal') return store.applyAiProposal(String(dispatch.resolvedArgs.proposalId));
      if (dispatch.call.function === 'rejectProposal') { store.rejectAiProposal(String(dispatch.resolvedArgs.proposalId)); return { ok: true }; }
      if (dispatch.call.function === 'deleteProposal') return store.deleteAiProposal(String(dispatch.resolvedArgs.proposalId));
      if (dispatch.call.function === 'jumpToTreeNode') { store.activeView = 'build'; store.buildSubTab = 'tree'; return { ok: true }; }
      return { ok: true };
    },
  };
  recompute();
  return store;
}

describe('wl CLI command registry coverage', () => {
  it('executes every registered CLI command against the mock store', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => {}) } });
    const store = createStatefulMockStore();
    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    const exercised = new Set<string>();

    const call = async (command: string, args: Record<string, unknown> = {}) => {
      exercised.add(command);
      const reply = await runtime.handle({ command, args });
      expect(reply.ok, `${command} failed: ${!reply.ok ? JSON.stringify(reply.error) : ''}`).toBe(true);
      return reply.ok ? (reply.result as any) : null;
    };

    // 1. General
    const cmds = await call('commands', {});
    expect(cmds.length).toBe(AGENT_COMMANDS.length);
    for (const section of [...STATE_SECTIONS, 'all']) {
      await call('state', { section });
    }
    await call('events', { limit: 10 });
    await call('say', { text: '테스트 알림', tone: 'jade' });
    await call('toast.dismiss');
    await call('clipboard.copy', { text: 'hello' });

    // 2. View & UI Prefs
    await call('view.set', { view: 'build', tab: 'vault' });
    await call('view.set', { view: 'build', tab: 'trade' });
    await call('view.set', { view: 'build', tab: 'tree' });
    await call('hud.set', { enabled: true });
    await call('hud.set', { enabled: false });
    await call('ui.prefs.get');
    const prefs = await call('ui.prefs.set', { patch: { fontScale: 'compact', density: 'compact', showStickyBuildSummary: true } });
    expect(prefs.showStickyBuildSummary).toBe(true);

    // 3. Log & Sound
    await call('log.path.set', { path: '/tmp/poe2-client.txt' });
    await call('log.watch', { enabled: true });
    await call('log.watch', { enabled: false });
    await call('log.ingest', { line: '2026/12/12 15:01:10 12345 [INFO Client 1] : 해안 은신처에 입장했습니다.' });
    await call('sound.set', { enabled: false });

    // 4. Commanders & Gold
    const idleCmd = store.commanders.find((c: any) => c.status === 'idle')!;
    await call('commander.dispatch', { commander: idleCmd.id, preset: DISPATCH_PRESETS[0].id });
    await call('commander.complete', { commander: idleCmd.id });
    await call('commander.claim', { commander: idleCmd.id, gold: 25000, exalt: 15, note: '테스트 드롭' });
    await call('gold.set', { amount: 80000 });
    await call('gold.impact', { fee: 5000 });

    // 5. Trade Presets (Command View)
    await call('trade.select', { preset: INITIAL_TRADE_PRESETS[0].id });
    await call('trade.preset.update', { preset: INITIAL_TRADE_PRESETS[0].id, patch: { maxExaltPrice: 55 } });
    const tUrl = await call('trade.url', { preset: INITIAL_TRADE_PRESETS[0].id, site: 'kr' });
    expect(tUrl.url).toContain('poe2.kakaogames.com/trade/search/poe2/');

    // 6. Reforge & Market
    await call('item.appraise', { text: SAMPLE_CLIPBOARD_ITEMS[0].text });
    await call('reforge.build.set', { build: BUILD_REFORGE_PRESETS[0].id });
    await call('reforge.bloodvial.set', { bloodvial: 'komaki' });
    await call('reforge.mod.mark', { mod: 'none' });
    await call('market.refresh', { league: 'Conquerors of Wraeclast' });
    await call('market.rates', { query: '신성', limit: 5 });
    expect(await call('market.craft-prices', { source: 'current' })).toMatchObject({ source: 'current', hour: null });
    const al = await call('market.alert.add', { item: 'divine', direction: 'below', target: 100 });
    await call('market.alert.delete', { alert: al.alerts[0].id });

    // 7. Campaign & Deaths
    await call('campaign.step.set', { step: INITIAL_CAMPAIGN_STEPS[0].id, completed: true });
    await call('campaign.note.set', { step: INITIAL_CAMPAIGN_STEPS[0].id, note: '완료 메모' });
    await call('campaign.poi.add', { act: 5, zone: '오리아스', title: '테스트 거점', note: '메모' });
    const addedDeath = await call('death.add', { type: '카오스', note: '독 바닥' });
    await call('death.update', { death: addedDeath.id, note: '수정된 메모' });
    await call('death.regex.save', { mods: [Object.keys(DEATH_MOD_LABELS)[0]] });
    await call('death.delete', { death: addedDeath.id });

    // 8. Cheatsheets
    await call('cheat.get', { sheet: CHEAT_SHEETS[0].id });
    await call('cheat.open', { sheet: CHEAT_SHEETS[0].id });
    await call('cheat.note.set', { sheet: CHEAT_SHEETS[0].id, note: '보스 패턴 주의' });
    const firstEntry = CHEAT_SHEETS[0].sections.flatMap((s) => s.entries ?? [])[0];
    await call('cheat.pin', { sheet: CHEAT_SHEETS[0].id, entry: firstEntry.id, pinned: true });
    await call('build.profile.set', { tag: 'es', enabled: true });

    // 9. Build Core, Tree, Weapon Set Passives, Anoint, Specs, Atlas
    await call('build.class.list');
    await call('build.class.set', { class: 'Sorceress', ascendancy: 'Disciple of Varashta' });
    const legacyNodeIds = [...store.pob2State.allocatedNodeIds];
    await call('build.set', { patch: { level: 92, patchMode: '1.0', activeWeaponSet: 1 } });
    expect(store.pob2State.patchMode).toBe('1.0');
    expect(store.pob2State.config?.resistPenaltyActs).toBe(6);
    expect(store.pob2State.config?.quest.life).toBe(40);
    expect(store.pob2State.charms?.length).toBe(6);
    expect(store.pob2State.allocatedNodeIds).toEqual([]);
    await call('build.set', { patch: { patchMode: '0.5' } });
    expect(store.pob2State.config).toBeUndefined();
    expect(store.pob2State.charms?.length).toBe(3);
    expect(store.pob2State.allocatedNodeIds).toEqual(legacyNodeIds);
    await call('build.set', { patch: { patchMode: '1.0' } });
    expect(store.pob2State.charms?.length).toBe(6);
    expect(store.pob2State.allocatedNodeIds).toEqual([]);
    await call('build.set', { patch: { patchMode: '0.5' } });
    expect(store.pob2State.allocatedNodeIds).toEqual(legacyNodeIds);
    const nodes = await call('build.node.search', { query: 'Spell', limit: 5 });
    expect(nodes.length).toBeGreaterThan(0);

    const mainSet = new Set(store.pob2State.allocatedNodeIds);
    const neighbors = store.pob2State.allocatedNodeIds
      .flatMap((id: string) => bundle.tree.nodes[id]?.adj ?? [])
      .filter((id: string) => {
        const n = bundle.tree.nodes[id];
        return n && !n.asc && n.kind !== 'jewel' && n.kind !== 'start' && !mainSet.has(id);
      });
    await call('build.node.allocate', { node: neighbors[0] });
    await call('build.node.unallocate', { node: neighbors[0] });

    await call('build.tree.weaponset.allocate', { set: 1, node: neighbors[0] });
    await call('build.tree.weaponset.unallocate', { set: 1, node: neighbors[0] });
    await call('build.tree.weaponset.allocate', { set: 2, node: neighbors[0] });
    await call('build.tree.weaponset.clear', { set: 2 });

    const notable = Object.values(bundle.tree.nodes).find((n) => n.kind === 'notable' && !n.asc && !mainSet.has(n.id))!;
    await call('build.tree.anoint.set', { node: notable.id });
    await call('build.tree.anoint.set', { node: 'none' });

    const spec = await call('build.tree.spec.save', { name: '엔드게임 트리' });
    await call('build.tree.spec.list');
    await call('build.tree.spec.switch', { id: spec.spec.id });
    await call('build.tree.spec.delete', { id: spec.spec.id });

    await call('build.atlas.list');
    await call('build.atlas.toggle', { node: POE2_ATLAS_NODES[0].id });
    await call('build.atlas.toggle', { node: POE2_ATLAS_NODES[1].id });
    const unsupportedAtlas = await runtime.handle({ command: 'build.atlas.toggle', args: { node: 'at-boss-arbiter' } });
    expect(unsupportedAtlas.ok).toBe(false);
    if (!unsupportedAtlas.ok) expect(unsupportedAtlas.error.code).toBe('not_found');
    await call('build.atlas.reset');

    await call('build.node.power', { limit: 4, metric: 'ehp' });
    const jewels = await call('build.jewel.list');
    if (jewels.sockets.length > 0) {
      await call('build.jewel.socket', { socket: jewels.sockets[0].socket, jewel: jewels.jewels[0].id });
    } else {
      exercised.add('build.jewel.socket');
    }

    // 10. Build Skills
    await call('build.skill.search', { query: 'Arc', kind: 'active', limit: 5 });
    const addedSkill = await call('build.skill.add', { skill: 'ArcPlayer', group: '보스', grantedBySlot: 'weapon' });
    await call('build.skill.update', {
      setup: addedSkill.setup.id,
      patch: { includeInFullDps: true, count: 2, weaponSet: 1, disabledSupportIndices: [0] },
    });
    const linked = { linkSockets: 3, supportIds: ['SupportPiercePlayer', 'SupportBrutalityPlayer'], supportLevels: [9, 13], supportQualities: [0, 7], disabledSupportIndices: [0] };
    await call('build.skill.update', { setup: addedSkill.setup.id, patch: linked });
    await call('build.skill.update', { setup: addedSkill.setup.id, patch: { supportIds: [...linked.supportIds].reverse() } });
    expect(store.pob2State.skills.find((s: SkillLinkSetup) => s.id === addedSkill.setup.id)).toMatchObject({ supportLevels: [13, 9], supportQualities: [7, 0], disabledSupportIndices: [1] });
    const dup = await call('build.skill.duplicate', { setup: addedSkill.setup.id });
    await call('build.skill.reorder', { setup: dup.activeSkillSetupId, direction: 'up' });
    const skillSum = await call('build.skill.summary');
    expect(skillSum.rows.length).toBeGreaterThanOrEqual(2);
    await call('build.skill.delete', { setup: dup.activeSkillSetupId });

    // 11. Build Gear, Flasks, Charms, Stash, Gear Sets, Uniques, Crafter
    await call('build.gear.weaponset.set', { set: 2 });
    await call('build.gear.update', { slot: 'weapon', patch: { nameKo: '세트2 완드', modLines: ['+4 to Level of all Spell Skills'] } });
    await call('build.gear.weaponset.set', { set: 1 });
    await call('build.gear.equip', { slot: 'weapon', text: SAMPLE_CLIPBOARD_ITEMS[0].text });
    const runes = await call('build.rune.search', { slot: 'body_armour', limit: 5 });
    await call('build.gear.rune', { slot: 'body_armour', socket: 1, rune: runes[0].id });
    await call('build.gear.bases', { slot: 'weapon' });
    await call('build.gear.craft', { slot: 'helmet', base: POE2_ITEM_BASES.find((b) => b.slotId === 'helmet')!.id, name: '제작 투구', mods: ['+100 to maximum Life'] });
    await call('build.gear.uniques', { query: '아스트라' });
    await call('build.gear.unique.equip', { unique: POE2_UNIQUE_ITEMS[0].id });
    const stashed = await call('build.gear.stash.add', { slot: 'weapon', source: '테스트' });
    await call('build.gear.stash.list');
    await call('build.gear.stash.equip', { id: stashed.entry.id });
    await call('build.gear.stash.delete', { id: stashed.entry.id });
    const gset = await call('build.gear.set.save', { name: '보스용' });
    await call('build.gear.set.list');
    await call('build.gear.set.switch', { id: gset.set.id });
    await call('build.gear.set.delete', { id: gset.set.id });
    const flasks = await call('build.flask.list');
    await call('build.flask.update', { flask: flasks[0].id, patch: { enabled: true } });
    const charms = await call('build.charm.list');
    await call('build.charm.update', { charm: charms[0].id, patch: { enabled: true } });

    // 12. Build Trade
    const weights = await call('build.trade.weights', { slot: 'amulet', objective: 'balanced', maxExalt: 60 });
    expect(weights.tradeUrlKr).toContain('poe2.kakaogames.com/trade/search/poe2/');
    const cmpItem = await call('build.trade.compare', { text: SAMPLE_CLIPBOARD_ITEMS[0].text, slot: 'weapon' });
    expect(cmpItem.rows.length).toBeGreaterThan(5);
    const bRegex = await call('build.trade.regex', { lang: 'ko', save: true });
    expect(bRegex.charCount).toBeLessThanOrEqual(250);

    // 13. Build Vault, Code, XML, Preset, History, Notes, Config, Calcs, Compare, Guide
    const exportedCode = await call('build.code.export');
    await call('build.code.import', { code: exportedCode.code });
    // This mock intentionally exposes only the pinned 0.5 bundle. Keep the compressed XML
    // round-trip on the same calculation version instead of asking the importer to fetch 1.0.
    await call('build.set', { patch: { patchMode: '0.5' } });
    await call('build.class.set', { class: 'Sorceress', ascendancy: 'Stormweaver' });
    const xmlExport = await call('build.xml.export', { raw: false });
    await call('build.xml.import', { code: xmlExport.code });
    const savedV = await call('build.vault.save', { name: '1호기 저장', tags: ['테스트'] });
    await call('build.vault.list');
    await call('build.vault.overwrite', { id: savedV.id });
    const dupV = await call('build.vault.duplicate', { id: savedV.id });
    await call('build.vault.new', { name: '2호기 신규' });
    await call('build.vault.load', { id: savedV.id });
    await call('build.compare.set', { vault: dupV.id });
    await call('build.compare.get');
    await call('build.compare.clear');
    await call('build.vault.delete', { id: dupV.id });
    await call('build.preset.list');
    await call('build.preset.apply', { id: BUILD_PRESETS[0].id });
    const hist = await call('build.history');
    expect(hist.entries.length).toBeGreaterThan(0);
    await call('build.undo');
    await call('build.redo');
    await call('build.history.restore', { id: hist.entries[0].id });
    await call('build.notes.set', { text: 'CLI 메모 테스트' });
    await call('build.config.get');
    await call('build.config.set', { patch: { resistPenaltyActs: 6, quest: { life: 40 } } });
    const pobCfg = await call('build.pob.config.set', { values: { enemyLevel: 82, conditionEnemyShocked: true, enemyIsBoss: 'Pinnacle' } });
    expect(pobCfg.pobConfig).toEqual({ enemyLevel: 82, conditionEnemyShocked: true, enemyIsBoss: 'Pinnacle' });
    expect((await call('build.pob.config.set', { values: { enemyLevel: null } })).pobConfig).toEqual({
      conditionEnemyShocked: true,
      enemyIsBoss: 'Pinnacle',
    });
    const attrNodeId = Object.values(bundle.tree.nodes).find((n) => n.stats.includes('+5 to any Attribute'))!.id;
    const attr = await call('build.node.attribute', { nodes: attrNodeId, attr: 'int' });
    expect(attr.changed).toBe(1);
    expect(attr.count.int).toBe(1);
    expect(store.pob2State.attributeNodeChoices[attrNodeId]).toBe('int');
    expect((await call('build.node.attribute', { nodes: attrNodeId, attr: 'none' })).count.int).toBe(0);
    const badAttr = await runtime.handle({ command: 'build.node.attribute', args: { nodes: 'not-a-node', attr: 'str' } });
    expect(badAttr.ok).toBe(false);
    const protoAttr = await runtime.handle({ command: 'build.node.attribute', args: { nodes: 'constructor', attr: 'str' } });
    expect(protoAttr.ok).toBe(false);
    if (!protoAttr.ok) expect(protoAttr.error.code).toBe('bad_argument');
    const protoCfg = await runtime.handle({ command: 'build.pob.config.set', args: { values: { constructor: 1 } } });
    expect(protoCfg.ok).toBe(false);
    if (!protoCfg.ok) expect(protoCfg.error.code).toBe('bad_argument');
    const pobItem = await call('build.gear.equip-text', {
      slot: 'helmet',
      text: 'Rarity: RARE\nDoom Crown\nAncestral Tiara\nQuality: 20\nImplicits: 0\n+80 to maximum Life\n+30% to Fire Resistance',
    });
    expect(pobItem.slot.rawText).toContain('Ancestral Tiara');
    const badItem = await runtime.handle({ command: 'build.gear.equip-text', args: { slot: 'helmet', text: 'not an item' } });
    expect(badItem.ok).toBe(false);
    const preciseView = await call('build.precise.get');
    expect(preciseView).toMatchObject({ available: false, engine: 'pob2' });
    await call('build.calcs', { section: 'all' });
    await call('build.tree.reset');
    const guide = await call('build.guide.get');
    await call('build.guide.set', { guide });
    expect((await call('build.workspace.get')).classId).toBe(store.pob2State.classId);
    const downloads = vi.spyOn(authoringBridge, 'downloadBuildFiles').mockResolvedValue({ destination: 'downloads', files: ['guide.build'] });
    expect((await call('build.guide.export', { file: 'guide' })).files).toEqual(['guide.build']);
    expect(JSON.parse(downloads.mock.calls[0][0][0].content).name).toBe(guide.name);
    downloads.mockRestore();
    await call('build.guide.dir.set', { path: '/tmp/BuildPlanner' });
    const savedGuide = await call('build.guide.save', { file: 'parity-test.build' });
    expect((await call('build.file.list')).files).toContain(savedGuide.file);
    await call('build.file.read', { path: savedGuide.file });

    // 14. Regex & Squad & Checklist
    await call('regex.options', { mode: 'waystone' });
    await call('regex.build', { mode: 'waystone', ids: ['ws-pen'] });
    const regSaved = await call('regex.save', { name: 'CLI 테스트', regex: '"!관통"' });
    await call('regex.delete', { slot: regSaved.id });
    await call('squad.server.set', { url: 'http://127.0.0.1:4100' });
    await call('squad.auth.open', { open: true });
    await call('squad.register', { username: 'tester', displayName: '테스터', password: 'pw', inviteCode: 'inv' });
    await call('squad.logout');
    await call('squad.login', { username: 'tester', password: 'pw' });
    const dsNew = await call('squad.dataset.create', { name: '2호기' });
    await call('squad.dataset.switch', { dataset: dsNew.activeDatasetId });
    const pub = await call('squad.publish', { kind: 'snapshot', title: '공유 스냅샷' });
    await call('squad.import', { item: pub.id });
    await call('checklist.set', { item: INITIAL_LAUNCH_CHECKLIST[0].id, completed: true });

    // 15. AI Build Coach, A2UI, and MCP Tool Bridge
    await call('ai.status');
    await call('ai.provider.list');
    const toolList = await call('ai.tool.list');
    expect(toolList.count).toBe(AI_TOOL_DEFS.length);
    const toolExec = await call('ai.tool.exec', { name: 'get_calcs_breakdown', args: { section: 'defense' } });
    expect(toolExec.ok).toBe(true);
    const modRefresh = await call('ai.models.refresh', { provider: 'claude_cli' });
    expect(modRefresh.count).toBeGreaterThan(0);
    await call('ai.provider.select', {
      provider: 'local_coach',
      model: 'poe2-local-coach',
      webSearchMode: 'auto',
      contextSlices: { buildSummary: true, gearAndGaps: true, recentDeaths: true, appraisedItem: false },
    });
    await call('ai.auth.probe');
    await call('ai.auth.disconnect', { provider: 'openai_api' });
    await call('ai.drawer.toggle', { open: true });
    await call('ai.drawer.toggle', { open: false });
    await call('ai.connection.open', { open: true });
    await call('ai.connection.open', { open: false });
    const newTh = await call('ai.thread.new', { title: 'CLI 빌드 상담' });
    await call('ai.thread.list');
    await call('ai.thread.select', { id: newTh.id });
    const askRes = await call('ai.ask', { prompt: '다음 패시브 포인트 DPS 효율 추천해 줘' });
    expect(askRes.message.surfaces.length).toBeGreaterThan(0);
    await call('ai.thread.export', { id: newTh.id, format: 'markdown' });
    await call('ai.cancel');
    const propList = await call('ai.proposal.list', { status: 'pending' });
    expect(propList.count).toBeGreaterThan(0);
    await call('ai.proposal.preview', { id: propList.proposals[0].id });
    await call('build.compare.set', { proposal: propList.proposals[0].id });
    await call('ai.proposal.rebase', { id: propList.proposals[0].id });
    await call('ai.proposal.preview', {});
    const appliedProposalId = propList.proposals[0].id;
    await call('ai.proposal.apply', { id: appliedProposalId });
    const appliedBuildState = structuredClone(store.pob2State);
    const deletedProposal = await call('ai.proposal.delete', { id: appliedProposalId });
    expect(deletedProposal).toMatchObject({ deleted: appliedProposalId, status: 'applied', buildChangesPreserved: true });
    expect(store.pob2State).toEqual(appliedBuildState);
    expect(store.aiProposals.some((proposal: BuildProposal) => proposal.id === appliedProposalId)).toBe(false);
    expect(store.pob2CompareRef).toBeNull();
    const ask2 = await call('ai.ask', { prompt: '생존 EHP 효율 패시브 제안해 줘' });
    if (ask2.proposals.length > 0) {
      const rejectedId = ask2.proposals[0].id;
      await call('ai.proposal.reject', { id: rejectedId });
      const rejectedApply = await runtime.handle({ command: 'ai.proposal.apply', args: { id: rejectedId } });
      expect(rejectedApply.ok).toBe(false);
    } else {
      exercised.add('ai.proposal.reject');
    }
    await call('ai.a2ui.dispatch', { surfaceId: 'cli-test', fn: 'jumpToTreeNode', args: { nodeId: '1' } });
    await call('ai.thread.delete', { id: newTh.id });

    const allNames = AGENT_COMMANDS.map((c) => c.name);
    const missing = allNames.filter((name) => !exercised.has(name));
    expect(missing).toEqual([]);
    expect(Object.keys(STORE_ACTION_COMMANDS).length).toBeGreaterThan(75);
  });
});
