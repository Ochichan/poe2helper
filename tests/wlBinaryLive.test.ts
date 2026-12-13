import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AGENT_COMMANDS } from '../src/agent/commands';
import { createAgentRuntime } from '../src/agent/runtime';
import { INITIAL_OFFICIAL_BUILD_GUIDE } from '../src/data/buildData';
import { runAiTurn } from '../src/ai/orchestrator';
import { applyBuildProposal } from '../src/ai/proposalEngine';
import { AI_TOOL_DEFS, executeAiTool } from '../src/ai/toolRegistry';
import type { A2uiActionDispatch } from '../src/ai/a2ui/types';
import {
  AI_MODELS,
  DEFAULT_AI_AUTH_STATUS,
  DEFAULT_AI_SETTINGS,
  type AiChatThread,
  type AiModelDef,
  type AiProviderId,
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
import { EMPTY_BUILD_HISTORY, recordBuildChange, redoBuildChange, restoreBuildHistory, undoBuildChange } from '../src/engine/buildCompareEngine';
import { mergeBuildConfig } from '../src/engine/buildConfigEngine';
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
import type { DisplayPreferences, GearSlotId, Pob2BuildState, SavedBuildEntry } from '../src/types/pob2';

const WL_BIN = process.env.WL_TEST_BINARY ?? path.resolve(
  process.cwd(),
  'src-tauri',
  'target',
  'debug',
  process.platform === 'win32' ? 'wl.exe' : 'wl',
);
const HAS_WL_BIN = fs.existsSync(WL_BIN);

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

describe.runIf(HAS_WL_BIN)('Real compiled Rust wl CLI binary E2E over authenticated HTTP bridge', () => {
  let server: http.Server;
  let controlFile: string;
  let tempDir: string;
  let store: any;

  const runWl = (args: string[], extraEnv: Record<string, string> = {}) =>
    new Promise<{ status: number; stdout: string; stderr: string }>((resolve) => {
      execFile(
        WL_BIN,
        args,
        {
          encoding: 'utf8',
          env: { ...process.env, WL_CONTROL_FILE: controlFile, ...extraEnv },
          timeout: 15_000,
        },
        (err, stdout, stderr) => {
          const code = err && typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : err ? 1 : 0;
          resolve({ status: code, stdout: stdout.trim(), stderr: stderr.trim() });
        },
      );
    });

  beforeAll(async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => {}) } });
    const initPob = createInitialPob2State();
    const initTree = buildInitialAllocatedNodesForClass(bundle.tree, initPob.classId, initPob.ascendancyId);
    initPob.allocatedNodeIds = initTree.allocatedNodeIds;

    let history = EMPTY_BUILD_HISTORY;
    const recompute = () => {
      store.pob2Report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, store.pob2State);
      store.pob2CompareReport = store.pob2CompareRef
        ? calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, store.pob2CompareRef.state)
        : null;
      store.pob2History = history.past;
      store.pob2RedoCount = history.future.length;
    };
    const setPob = (u: Pob2BuildState | ((p: Pob2BuildState) => Pob2BuildState)) => {
      const prev = store.pob2State;
      const next = typeof u === 'function' ? u(prev) : u;
      if (next === prev) return;
      history = recordBuildChange(history, prev, next, Date.now());
      store.pob2State = next;
      recompute();
    };

    store = {
      activeView: 'build',
      commandSubTab: 'dispatch',
      campaignSubTab: 'campaign',
      buildSubTab: 'tree',
      reforgeSubTab: 'appraise',
      isCompactHud: false,
      isDesktop: true,
      serverUrl: 'http://127.0.0.1:4100',
      squadUser: null,
      hasSquadSession: false,
      datasets: [],
      activeDatasetId: '',
      syncStatus: 'offline',
      authModalOpen: false,
      squadMembers: [],
      sharedItems: [],
      clientLogPath: '/tmp/Client.txt',
      buildPlannerDir: '/tmp/BuildPlanner',
      localBuildFiles: [],
      logWatchActive: false,
      hideoutSoundEnabled: true,
      currentZone: '오리아스 사원 구역',
      isInHideout: false,
      characterLevel: 84,
      sessionDeaths: 1,
      zoneEnteredAt: Date.now() - 10_000,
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
      rateLimit: { ruleLabel: '12/6', remaining: 12, limit: 12, windowSec: 6, retryAfterSec: 0, lastCheckedAt: '12:00:00' },
      selectedBuildId: BUILD_REFORGE_PRESETS[0].id,
      selectedBuild: BUILD_REFORGE_PRESETS[0],
      selectedBloodvial: 'none',
      activeItemText: SAMPLE_CLIPBOARD_ITEMS[0].text,
      markedModId: null,
      parsedItem: parsePoe2ItemText(SAMPLE_CLIPBOARD_ITEMS[0].text, BUILD_REFORGE_PRESETS[0]),
      reforgeEval: null,
      marketRates: { league: 'Conquerors of Wraeclast', source: 'live', updatedAt: new Date().toISOString(), items: [] },
      selectedLeague: 'Conquerors of Wraeclast',
      priceAlerts: [],
      campaignSteps: structuredClone(INITIAL_CAMPAIGN_STEPS),
      mapRuns: structuredClone(INITIAL_MAP_RUNS),
      deathLogs: structuredClone(INITIAL_DEATH_LOGS),
      deathAnalysis: { total: 0, classified: 0, byDamage: [], topModRisks: [], tips: [] },
      deathModLabels: Object.fromEntries(REGEX_OPTIONS.filter((o) => o.mode === 'waystone' && o.kind === 'exclude').map((o) => [o.id, o.labelKo])),
      cheatSheets: CHEAT_SHEETS,
      cheatSheetId: CHEAT_SHEETS[0].id,
      zoneCheatSheet: null,
      cheatNotes: {},
      cheatPins: [],
      buildProfile: [],
      pob2Bundle: bundle,
      pob2State: initPob,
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
      savedRegexSlots: [],
      launchChecklist: structuredClone(INITIAL_LAUNCH_CHECKLIST),
      setActiveView: (v: string) => { store.activeView = v; },
      setCommandSubTab: (t: string) => { store.commandSubTab = t; },
      setCampaignSubTab: (t: string) => { store.campaignSubTab = t; },
      setBuildSubTab: (t: string) => { store.buildSubTab = t; },
      setReforgeSubTab: (t: string) => { store.reforgeSubTab = t; },
      toggleCompactHud: async () => { store.isCompactHud = !store.isCompactHud; },
      pushToast: (tone: string, title: string, detail: string) => { store.toastMessage = { id: `t-${Date.now()}`, tone, title, detail }; },
      dismissToast: () => { store.toastMessage = null; },
      setPob2State: setPob,
      setPob2ActiveWeaponSet: (setNum: 1 | 2) => setPob((p) => ({ ...p, activeWeaponSet: setNum, weaponSet2: setNum === 2 ? p.weaponSet2 ?? createWeaponSet2FromGear(p.gear) : p.weaponSet2 })),
      updatePob2GearSlot: (slotId: GearSlotId, patch: any) => setPob((p) => ({ ...p, gear: { ...p.gear, [slotId]: { ...p.gear[slotId], ...patch } } })),
      addPob2StashItem: (slotId: GearSlotId, item: any, sourceKo?: string) => setPob((p) => ({ ...p, itemStash: [{ id: `st-${Date.now()}`, slotId, item, sourceKo, savedAt: Date.now() }, ...(p.itemStash ?? [])] })),
      equipPob2StashItem: (id: string) => {
        const e = (store.pob2State.itemStash ?? []).find((x: any) => x.id === id);
        if (e) store.updatePob2GearSlot(e.slotId, e.item);
      },
      deletePob2StashItem: (id: string) => setPob((p) => ({ ...p, itemStash: (p.itemStash ?? []).filter((x: any) => x.id !== id) })),
      savePob2GearSet: (nameKo: string) => {
        const id = `gset-${Date.now()}`;
        setPob((p) => ({ ...p, gearSets: [...(p.gearSets ?? []), { id, nameKo, gear: structuredClone(p.gear) }], activeGearSetId: id }));
      },
      switchPob2GearSet: (id: string) => {
        const g = (store.pob2State.gearSets ?? []).find((x: any) => x.id === id);
        if (g) setPob((p) => ({ ...p, gear: structuredClone(g.gear), activeGearSetId: id }));
      },
      deletePob2GearSet: (id: string) => setPob((p) => ({ ...p, gearSets: (p.gearSets ?? []).filter((x: any) => x.id !== id) })),
      updatePob2Flask: (id: string, patch: any) => setPob((p) => ({ ...p, flasks: (p.flasks ?? createDefaultFlasks()).map((f) => (f.id === id ? { ...f, ...patch } : f)) })),
      updatePob2Charm: (id: string, patch: any) => setPob((p) => ({ ...p, charms: (p.charms ?? createDefaultCharms(3)).map((c) => (c.id === id ? { ...c, ...patch } : c)) })),
      allocatePob2WeaponSetNode: (setNum: 1 | 2, nodeId: string) => {
        const r = allocateWeaponSetPassive(bundle.tree, store.pob2State, setNum, nodeId);
        if (!r.errorKo) setPob((p) => ({ ...p, weaponSetNodes: r.next }));
      },
      unallocatePob2WeaponSetNode: (setNum: 1 | 2, nodeId: string) => {
        const r = unallocateWeaponSetPassive(bundle.tree, store.pob2State, setNum, nodeId);
        setPob((p) => ({ ...p, weaponSetNodes: r.next }));
      },
      clearPob2WeaponSetNodes: (setNum?: 1 | 2) => {
        const c = normalizeWeaponSetNodes(store.pob2State.weaponSetNodes);
        setPob((p) => ({ ...p, weaponSetNodes: setNum === 1 ? { ...c, set1: [] } : setNum === 2 ? { ...c, set2: [] } : { set1: [], set2: [] } }));
      },
      setPob2AnointedNode: (id: string | null) => setPob((p) => ({ ...p, anointedNodeId: id })),
      savePob2TreeSpec: (nameKo: string) => {
        const id = `tspec-${Date.now()}`;
        setPob((p) => ({ ...p, treeSpecs: [...(p.treeSpecs ?? []), { id, nameKo, allocatedNodeIds: [...p.allocatedNodeIds], socketedJewels: { ...p.socketedJewels } }], activeTreeSpecId: id }));
      },
      switchPob2TreeSpec: (id: string) => {
        const s = (store.pob2State.treeSpecs ?? []).find((x: any) => x.id === id);
        if (s) setPob((p) => ({ ...p, allocatedNodeIds: [...s.allocatedNodeIds], activeTreeSpecId: id }));
      },
      deletePob2TreeSpec: (id: string) => setPob((p) => ({ ...p, treeSpecs: (p.treeSpecs ?? []).filter((x: any) => x.id !== id) })),
      togglePob2AtlasNode: (nodeId: string) => setPob((p) => ({ ...p, atlasNodeIds: toggleAtlasNodeWithDeps(p.atlasNodeIds ?? [], nodeId) })),
      resetPob2AtlasTree: () => setPob((p) => ({ ...p, atlasNodeIds: [] })),
      addPob2SkillSetup: (skillId: string, extra?: any) => setPob((p) => ({ ...p, skills: [...p.skills, { id: `sk-${Date.now()}`, nameKo: skillId, activeSkillId: skillId, gemLevel: 20, quality: 0, linkSockets: 5, supportIds: [], enabled: true, ...extra }] })),
      updatePob2SkillSetup: (id: string, patch: any) => setPob((p) => ({ ...p, skills: p.skills.map((s) => (s.id === id ? { ...s, ...patch } : s)) })),
      duplicatePob2SkillSetup: (id: string) => setPob((p) => {
        const src = p.skills.find((s) => s.id === id)!;
        const nid = `sk-dup-${Date.now()}`;
        return { ...p, skills: [...p.skills, { ...structuredClone(src), id: nid }], activeSkillSetupId: nid };
      }),
      reorderPob2SkillSetup: (id: string, dir: 'up' | 'down') => setPob((p) => {
        const i = p.skills.findIndex((s) => s.id === id);
        const t = dir === 'up' ? i - 1 : i + 1;
        if (t < 0 || t >= p.skills.length) return p;
        const arr = [...p.skills];
        const [m] = arr.splice(i, 1);
        arr.splice(t, 0, m);
        return { ...p, skills: arr };
      }),
      deletePob2SkillSetup: (id: string) => setPob((p) => ({ ...p, skills: p.skills.filter((s) => s.id !== id) })),
      unallocatePob2PassiveNode: (id: string) => {
        const cls = bundle.tree.classes.find((c) => c.id === store.pob2State.classId)!;
        const asc = cls.ascendancies.find((a) => a.id === store.pob2State.ascendancyId);
        setPob((p) => ({ ...p, allocatedNodeIds: removeNodeAndPruneOrphans(bundle.tree, p.allocatedNodeIds, id, cls.startNodeId, asc?.startNodeId ?? null) }));
      },
      exportPob2ShareCode: () => encodePob2BuildCode(store.pob2State),
      importPob2ShareCode: (code: string) => {
        const dec = decodePob2BuildCode(code);
        if (!isCompleteBuildState(dec)) return false;
        setPob(dec);
        return true;
      },
      applyBuildPreset: (id: string) => {
        const p = BUILD_PRESETS.find((x) => x.id === id)!;
        setPob(resolveBuildPreset(bundle.tree, p).state);
        return true;
      },
      undoPob2Build: () => {
        const r = undoBuildChange(history, store.pob2State, Date.now());
        if (!r) return false;
        history = r.history;
        store.pob2State = r.state;
        recompute();
        return true;
      },
      redoPob2Build: () => {
        const r = redoBuildChange(history, store.pob2State, Date.now());
        if (!r) return false;
        history = r.history;
        store.pob2State = r.state;
        recompute();
        return true;
      },
      restorePob2History: (id: string) => {
        const r = restoreBuildHistory(history, store.pob2State, id, Date.now());
        if (!r) return false;
        history = r.history;
        store.pob2State = r.state;
        recompute();
        return true;
      },
      updatePob2Config: (patch: any) => setPob((p) => ({ ...p, config: mergeBuildConfig(p.config, patch) })),
      saveCurrentBuildToVault: (nameKo: string, tags: string[] = []) => {
        const id = `bld-${Date.now()}`;
        store.savedBuilds = [{ id, nameKo, tags, updatedAt: Date.now(), state: structuredClone(store.pob2State) }, ...store.savedBuilds];
        store.activeSavedBuildId = id;
        return id;
      },
      loadSavedBuildFromVault: (id: string) => {
        const found = store.savedBuilds.find((b: SavedBuildEntry) => b.id === id);
        if (!found) return false;
        store.activeSavedBuildId = id;
        setPob(structuredClone(found.state));
        return true;
      },
      setPob2CompareFromVault: (id: string) => {
        const found = store.savedBuilds.find((b: SavedBuildEntry) => b.id === id);
        if (!found) return false;
        store.pob2CompareRef = { labelKo: found.nameKo, state: structuredClone(found.state) };
        recompute();
        return true;
      },
      updateDisplayPrefs: (patch: Partial<DisplayPreferences>) => { store.displayPrefs = { ...store.displayPrefs, ...patch }; },
      saveRegexQuickslot: (slot: any) => { store.savedRegexSlots = [{ ...slot, id: `slot-${Date.now()}` }, ...store.savedRegexSlots]; },
      dispatchCommander: (id: string, presetId: string) => {
        const pr = DISPATCH_PRESETS.find((p) => p.id === presetId)!;
        store.commanders = store.commanders.map((c: any) => (c.id === id ? { ...c, status: 'active', durationSec: pr.durationSec, startedAt: Date.now() } : c));
        store.fortressGoldReserve -= pr.goldCost;
      },
      aiThreads: [{ id: 'aith-live-1', titleKo: '실전 상담', buildNameTag: '실전 테스트 빌드', createdAt: Date.now(), updatedAt: Date.now(), messages: [] }] as AiChatThread[],
      activeAiThreadId: 'aith-live-1',
      aiDrawerOpen: false,
      setAiDrawerOpen: (open: boolean) => { store.aiDrawerOpen = open; },
      aiConnectionModalOpen: false,
      setAiConnectionModalOpen: (open: boolean) => { store.aiConnectionModalOpen = open; },
      aiSettings: { ...DEFAULT_AI_SETTINGS },
      updateAiSettings: (patch: any) => { store.aiSettings = { ...store.aiSettings, ...patch }; },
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
      disconnectAiProviderAccount: async () => store.aiAuthStatus,
      aiProposals: [] as BuildProposal[],
      aiStreaming: false,
      createAiThread: (titleKo?: string) => {
        const id = `aith-${Date.now()}`;
        store.aiThreads = [{ id, titleKo: titleKo || '새 상담', buildNameTag: store.pob2State.buildName, createdAt: Date.now(), updatedAt: Date.now(), messages: [] }, ...store.aiThreads];
        store.activeAiThreadId = id;
        return id;
      },
      selectAiThread: (id: string) => { store.activeAiThreadId = id; },
      deleteAiThread: (id: string) => { store.aiThreads = store.aiThreads.filter((t: AiChatThread) => t.id !== id); },
      sendAiMessage: async (prompt: string) => {
        const th = store.aiThreads[0];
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
        th.messages = [...th.messages, msg];
        return msg;
      },
      cancelAiMessage: () => { store.aiStreaming = false; },
      applyAiProposal: (id: string) => {
        const prop = store.aiProposals.find((p: BuildProposal) => p.id === id);
        if (!prop) return { ok: false, errorKo: 'not found' };
        const res = applyBuildProposal(bundle, store.pob2State, prop);
        if (!res.ok || !res.nextState) return { ok: false, errorKo: res.errorKo };
        setPob(res.nextState);
        store.aiProposals = store.aiProposals.map((p: BuildProposal) => (p.id === id ? { ...p, status: 'applied' } : p));
        return { ok: true };
      },
      rejectAiProposal: (id: string) => { store.aiProposals = store.aiProposals.map((p: BuildProposal) => (p.id === id ? { ...p, status: 'rejected' } : p)); },
      deleteAiProposal: (id: string) => {
        const found = store.aiProposals.some((p: BuildProposal) => p.id === id);
        if (!found) return { ok: false, errorKo: 'not found' };
        store.aiProposals = store.aiProposals.filter((p: BuildProposal) => p.id !== id);
        if (store.previewAiProposalId === id) store.previewAiProposalId = null;
        if (store.pob2CompareRef?.proposalId === id) store.pob2CompareRef = null;
        return { ok: true };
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
      dispatchA2uiAction: async (d: A2uiActionDispatch) => ({ ok: Boolean(d.call.function) }),
    };
    recompute();

    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    const token = crypto.randomBytes(16).toString('hex');

    server = http.createServer((req, res) => {
      if (req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: { code: 'unauthorized' } }));
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { app: 'wraeclast-ledger', version: '0.2.0' } }));
        return;
      }
      if (req.method === 'POST' && req.url === '/v1/call') {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          const parsed = JSON.parse(body);
          const reply = await runtime.handle(parsed);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(reply));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-e2e-'));
    controlFile = path.join(tempDir, 'agent-control.json');
    fs.writeFileSync(controlFile, JSON.stringify({ port, token }), { mode: 0o600 });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('runs real wl CLI binary commands end-to-end with exit codes 0, 1, 2, 3, @file, --compact, --ascii and --json', async () => {
    // Exit 0: help, version, info
    expect((await runWl(['version'])).stdout).toMatch(/^wl \d+\.\d+\.\d+/);
    const info = await runWl(['info', '--compact']);
    expect(info.status).toBe(0);
    expect(JSON.parse(info.stdout).reachable).toBe(true);

    // Exit 0: commands list matches AGENT_COMMANDS count
    const cmdsJson = await runWl(['commands', '--json', '--compact']);
    expect(cmdsJson.status).toBe(0);
    expect(JSON.parse(cmdsJson.stdout)).toHaveLength(AGENT_COMMANDS.length);

    // Exit 0: --ascii escapes Korean characters cleanly
    const stateAscii = await runWl(['state', 'summary', '--ascii']);
    expect(stateAscii.status).toBe(0);
    expect(/^[\x00-\x7f]+$/.test(stateAscii.stdout)).toBe(true);

    const wsRes = await runWl(['build.gear.weaponset.set', '--set', '2', '--compact']);
    expect(wsRes.status).toBe(0);
    expect(JSON.parse(wsRes.stdout).activeWeaponSet).toBe(2);
    expect((await runWl(['build.gear.weaponset.set', '--set', '1'])).status).toBe(0);

    const flaskRes = await runWl(['build.flask.update', '--flask', 'flask-life', '--patch', '{"enabled":true}', '--compact']);
    expect(flaskRes.status).toBe(0);
    expect(JSON.parse(flaskRes.stdout).flask.enabled).toBe(true);

    const charmRes = await runWl(['build.charm.update', '--charm', 'charm-1', '--patch', '{"enabled":true}', '--compact']);
    expect(charmRes.status).toBe(0);
    expect(JSON.parse(charmRes.stdout).charm.enabled).toBe(true);

    const uniqRes = await runWl(['build.gear.unique.equip', '--unique', POE2_UNIQUE_ITEMS[0].id, '--compact']);
    expect(uniqRes.status).toBe(0);
    expect(JSON.parse(uniqRes.stdout).slot.nameKo).toContain('아스트라멘티스');

    const craftRes = await runWl([
      'build.gear.craft',
      '--slot', 'helmet',
      '--base', POE2_ITEM_BASES.find((b) => b.slotId === 'helmet')!.id,
      '--name', 'CLI 제작 투구',
      '--mods', '["+110 to maximum Life"]',
      '--compact',
    ]);
    expect(craftRes.status).toBe(0);
    expect(JSON.parse(craftRes.stdout).slot.nameKo).toBe('CLI 제작 투구');

    const atlasRes = await runWl(['build.atlas.toggle', '--node', POE2_ATLAS_NODES[0].id, '--compact']);
    expect(atlasRes.status).toBe(0);
    expect(JSON.parse(atlasRes.stdout).atlasNodeIds).toContain(POE2_ATLAS_NODES[0].id);

    const skillSum = await runWl(['build.skill.summary', '--compact']);
    expect(skillSum.status).toBe(0);
    expect(JSON.parse(skillSum.stdout).rows.length).toBeGreaterThan(0);

    const tradeW = await runWl(['build.trade.weights', '--slot', 'weapon', '--objective', 'dps', '--compact']);
    expect(tradeW.status).toBe(0);
    expect(JSON.parse(tradeW.stdout).tradeUrlKr).toContain('poe2.kakaogames.com/trade/search/poe2/');

    const itemFile = path.join(tempDir, 'listing.txt');
    fs.writeFileSync(itemFile, SAMPLE_CLIPBOARD_ITEMS[0].text, 'utf8');
    const cmpRes = await runWl(['build.trade.compare', '--slot', 'weapon', '--text', `@${itemFile}`, '--compact']);
    expect(cmpRes.status).toBe(0);
    expect(JSON.parse(cmpRes.stdout).rows.length).toBeGreaterThan(5);

    const xmlExp = await runWl(['build.xml.export', '--compact']);
    expect(xmlExp.status).toBe(0);
    const pobCode = JSON.parse(xmlExp.stdout).code;
    const xmlImp = await runWl(['build.xml.import', '--code', pobCode, '--compact']);
    expect(xmlImp.status).toBe(0);
    expect(JSON.parse(xmlImp.stdout).format).toBe('pob2_code');

    const vSave = await runWl(['build.vault.save', '--name', '실전 CLI 빌드', '--tags', '["1.0","테스트"]', '--compact']);
    expect(vSave.status).toBe(0);
    const vId = JSON.parse(vSave.stdout).id;
    expect((await runWl(['build.compare.set', '--vault', vId])).status).toBe(0);
    expect((await runWl(['ui.prefs.set', '--patch', '{"fontScale":"large","showStickyBuildSummary":true}'])).status).toBe(0);
    expect((await runWl(['build.calcs', '--section', 'maxhit', '--compact'])).status).toBe(0);
    expect((await runWl(['build.undo'])).status).toBe(0);

    const aiStat = await runWl(['ai.status', '--compact']);
    expect(aiStat.status).toBe(0);
    expect(JSON.parse(aiStat.stdout).settings.provider).toBe('local_coach');

    const aiModels = await runWl(['ai.models.refresh', '--provider', 'claude_cli', '--compact']);
    expect(aiModels.status).toBe(0);
    expect(JSON.parse(aiModels.stdout).count).toBeGreaterThan(0);

    const aiAsk = await runWl(['ai.ask', '--prompt', '다음 패시브 포인트 DPS 효율 추천해 줘', '--compact']);
    expect(aiAsk.status).toBe(0);
    const aiAskJson = JSON.parse(aiAsk.stdout);
    expect(aiAskJson.message.surfaces.length).toBeGreaterThan(0);
    expect(aiAskJson.proposals.length).toBeGreaterThan(0);

    const propApply = await runWl(['ai.proposal.apply', '--id', aiAskJson.proposals[0].id, '--compact']);
    expect(propApply.status).toBe(0);
    expect(JSON.parse(propApply.stdout).applied).toBe(aiAskJson.proposals[0].id);
    const buildAfterProposal = structuredClone(store.pob2State);
    const propDelete = await runWl(['ai.proposal.delete', '--id', aiAskJson.proposals[0].id, '--compact']);
    expect(propDelete.status).toBe(0);
    expect(JSON.parse(propDelete.stdout)).toMatchObject({
      deleted: aiAskJson.proposals[0].id,
      status: 'applied',
      buildChangesPreserved: true,
    });
    expect(store.pob2State).toEqual(buildAfterProposal);

    const a2uiDisp = await runWl(['ai.a2ui.dispatch', '--surfaceId', 'live-s', '--fn', 'jumpToTreeNode', '--args', '{"nodeId":"1"}', '--compact']);
    expect(a2uiDisp.status).toBe(0);

    const wlTools = await runWl(['ai.tool.list', '--compact']);
    expect(wlTools.status).toBe(0);
    expect(JSON.parse(wlTools.stdout).count).toBe(AI_TOOL_DEFS.length);

    const wlExec = await runWl(['ai.tool.exec', '--name', 'rank_passive_nodes', '--args', '{"metric":"dps","limit":2}', '--compact']);
    expect(wlExec.status).toBe(0);
    expect(JSON.parse(wlExec.stdout).ok).toBe(true);

    const a2uiEnvelope = {
      protocolVersion: '1.0',
      agent_to_renderer: {
        type: 'createSurface',
        surfaceId: 'mcp-live-card',
        rootId: 'root',
        components: [{ id: 'root', type: 'Text', props: { text: 'MCP A2UI live check' } }],
      },
    };
    const mcpLines = [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'Bash', arguments: {} } }),
      JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_calcs_breakdown', arguments: { section: 'defense' } } }),
      JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'render_a2ui_surface', arguments: { envelopes: [a2uiEnvelope] } } }),
    ].join('\n') + '\n';

    const callBridge = (flags: string[], input: string) => new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(WL_BIN, ['mcp-bridge', ...flags], {
        env: { ...process.env, WL_CONTROL_FILE: controlFile },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c) => { stdout += c.toString('utf8'); });
      child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
      child.on('error', reject);
      child.on('close', (status) => resolve({ status, stdout, stderr }));
      child.stdin.write(input);
      child.stdin.end();
    });
    const mcpBridgeRes = await callBridge([], mcpLines);
    expect(mcpBridgeRes.status).toBe(0);
    const mcpReplies = mcpBridgeRes.stdout
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(mcpReplies).toHaveLength(5); // notification produces no reply
    expect(mcpReplies[0].result.serverInfo.name).toBe('wraeclast-poe2');
    const editTools = ['list_build_actions', 'run_build_action', 'export_build_guides'];
    const names = (tools: Array<{ name: string }>) => tools.map(tool => tool.name).sort();
    expect(names(mcpReplies[1].result.tools)).toEqual(names(AI_TOOL_DEFS.filter(t => !editTools.includes(t.name))));
    const author = await callBridge(['--edit-build'], JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/list' }) + '\n');
    expect(author.status).toBe(0);
    expect(names(JSON.parse(author.stdout).result.tools)).toEqual(names(AI_TOOL_DEFS));
    expect(mcpReplies[2].error.code).toBe(-32601); // Disallowed tool returns -32601
    expect(mcpReplies[3].result.isError).toBe(false);
    expect(JSON.parse(mcpReplies[3].result.content[0].text).ok).toBe(true);
    expect(mcpReplies[4].result.isError).toBe(false);
    const renderedPayload = JSON.parse(mcpReplies[4].result.content[0].text);
    expect(renderedPayload.ok).toBe(true);
    expect(renderedPayload.a2uiSurfaceCount).toBe(1);
    expect(renderedPayload.a2uiEnvelopes).toEqual([a2uiEnvelope]);
    expect(JSON.parse(a2uiDisp.stdout).ok).toBe(true);

    // Exit 1: rejected command (bad argument / unknown command)
    expect((await runWl(['build.gear.weaponset.set', '--set', '9'])).status).toBe(1);
    expect((await runWl(['no.such.command'])).status).toBe(1);

    // Exit 2: CLI bad usage
    expect((await runWl(['--bogus'])).status).toBe(2);
    expect((await runWl(['events', '--wait', 'notanumber'])).status).toBe(2);

    // Exit 3: unreachable control file
    expect((await runWl(['state'], { WL_CONTROL_FILE: path.join(tempDir, 'missing.json') })).status).toBe(3);
  });
});
