import { DISPATCH_PRESETS } from '../data/conquestData';
import { BLOODVIALS, BUILD_REFORGE_PRESETS } from '../data/reforgeData';
import {
  commanderEndsAtMs,
  commanderRemainingSec,
  computeCampaignSummary,
  computeMappingTelemetry,
} from '../engine/telemetryEngine';
import { resolveBuildConfig } from '../engine/buildConfigEngine';
import { createDefaultCharms, createDefaultFlasks } from '../data/poe2ItemCatalog';
import { normalizeWeaponSetNodes } from '../engine/buildTreeExtras';
import { resolveEffectiveGear } from '../engine/pob2Engine';
import type { AppStore } from '../store/useAppStore';
import type { CommanderSlot, CommanderStatus } from '../types/poe2';

/** Derive ready status from wall clock because hidden-window timers lag. */
export function effectiveCommanderStatus(cmd: CommanderSlot, nowMs: number): CommanderStatus {
  const endsAt = commanderEndsAtMs(cmd);
  return endsAt !== null && endsAt <= nowMs ? 'ready_to_claim' : cmd.status;
}

export function describeCommander(cmd: CommanderSlot, nowMs: number) {
  const status = effectiveCommanderStatus(cmd, nowMs);
  const endsAt = commanderEndsAtMs(cmd);
  return {
    id: cmd.id,
    name: cmd.name,
    title: cmd.titleKo,
    faction: cmd.faction,
    status,
    remainingSec: status === 'active' ? commanderRemainingSec(cmd, nowMs) : 0,
    endsAt: status === 'active' && endsAt !== null ? new Date(endsAt).toISOString() : null,
    waystoneTier: cmd.waystoneTier,
    tabletType: cmd.tabletType,
    troopComposition: cmd.troopComposition,
    enemyType: cmd.enemyType,
    durationSec: cmd.durationSec,
    goldCost: cmd.goldCost,
    estimatedReturnEx: cmd.estimatedReturnEx,
  };
}

function telemetry(store: AppStore, nowMs: number) {
  return {
    zone: store.currentZone,
    inHideout: store.isInHideout,
    characterLevel: store.characterLevel || store.pob2State?.level || 1,
    sessionDeaths: store.sessionDeaths,
    zoneEnteredAt: new Date(store.zoneEnteredAt).toISOString(),
    zoneElapsedSec: Math.max(0, Math.floor((nowMs - store.zoneEnteredAt) / 1000)),
    logWatchActive: store.logWatchActive,
    recentLogEvents: store.recentEvents.map(({ raw: _raw, ...event }) => event),
  };
}

function commanders(store: AppStore, nowMs: number) {
  return {
    goldReserve: store.fortressGoldReserve,
    stats: store.goldStats,
    commanders: store.commanders.map((cmd) => describeCommander(cmd, nowMs)),
    presets: DISPATCH_PRESETS.map(({ labelEn: _labelEn, labelKo, ...preset }) => ({ ...preset, label: labelKo })),
  };
}

function trade(store: AppStore) {
  return {
    selectedPresetId: store.selectedTradePresetId,
    savedListings: store.listingCandidates?.filter(item => item.league === store.selectedLeague).length ?? 0,
    presets: store.tradePresets,
    watchlist: store.watchlist,
  };
}

function reforge(store: AppStore) {
  const item = store.parsedItem;
  const evaluation = store.reforgeEval;
  return {
    selectedBuildId: store.selectedBuildId,
    buildPresets: BUILD_REFORGE_PRESETS.map((preset) => ({ id: preset.id, name: preset.nameKo, classTag: preset.classTag })),
    bloodvial: store.selectedBloodvial,
    bloodvials: BLOODVIALS.map((vial) => ({ id: vial.id, name: vial.nameKo, focus: vial.focusKo })),
    markedModId: store.markedModId,
    item: item ? (({ rawText: _rawText, ...rest }) => ({
      ...rest, itemLevel: rest.itemLevelKnown === false ? null : rest.itemLevel,
    }))(item) : null,
    evaluation: evaluation
      ? {
          ...evaluation,
          candidates: evaluation.candidates.slice(0, 15).map((candidate) => ({
            id: candidate.mod.id,
            label: candidate.mod.labelKo,
            slot: candidate.mod.slot,
            probability: candidate.probability,
            isDesired: candidate.isDesired,
            isHighValue: candidate.isHighValue,
          })),
        }
      : null,
  };
}

function market(store: AppStore) {
  return {
    league: store.marketRates.league,
    isLive: Boolean(store.marketRates.isLive),
    awaitingQuotes: Boolean(store.marketRates.awaitingQuotes),
    source: store.marketRates.source,
    updatedAt: store.marketRates.updatedAt,
    itemCount: store.marketRates.items.length,
    alerts: store.priceAlerts,
  };
}

function deaths(store: AppStore) {
  return {
    analysis: store.deathAnalysis,
    modifiers: store.deathModLabels,
    logs: store.deathLogs,
  };
}

function cheatsheets(store: AppStore) {
  return {
    open: store.cheatSheetId,
    currentZoneSheet: store.zoneCheatSheet?.id ?? null,
    buildProfile: store.buildProfile,
    pins: store.cheatPins,
    sheets: store.cheatSheets.map((sheet) => ({
      id: sheet.id,
      name: sheet.nameKo,
      nameEn: sheet.nameEn,
      category: sheet.category,
      patch: sheet.patch,
      verification: sheet.verification,
      summary: sheet.summaryKo,
      hasNote: Boolean(store.cheatNotes[sheet.id]),
    })),
  };
}

function campaign(store: AppStore) {
  return {
    summary: computeCampaignSummary(store.campaignSteps),
    steps: store.campaignSteps.map((step) => ({
      id: step.id,
      act: step.act,
      zone: step.zoneKo,
      title: step.titleKo,
      reward: step.rewardBadge,
      rewardType: step.rewardType,
      detail: step.detailKo,
      completed: step.completed,
      note: step.userNote ?? '',
    })),
  };
}

function maps(store: AppStore) {
  return { telemetry: computeMappingTelemetry(store.mapRuns), runs: store.mapRuns };
}

function build(store: AppStore) {
  const pob = store.pob2State;
  const report = store.pob2Report;
  const effectiveGear = resolveEffectiveGear(pob);
  return {
    dataLoaded: store.pob2Bundle !== null,
    name: pob.buildName,
    classId: pob.classId,
    ascendancyId: pob.ascendancyId,
    level: pob.level,
    patchMode: pob.patchMode ?? '0.5',
    activeWeaponSet: pob.activeWeaponSet ?? 1,
    enemyLevel: pob.enemyLevel,
    enemyResPct: pob.enemyResPct,
    rule10ZeroTreeCrit: pob.rule10ZeroTreeCrit,
    rule10AllowDupSupports: pob.rule10AllowDupSupports,
    notes: pob.notes ?? '',
    config: resolveBuildConfig(pob.config),
    allocatedNodeIds: pob.allocatedNodeIds,
    weaponSetNodes: normalizeWeaponSetNodes(pob.weaponSetNodes),
    anointedNodeId: pob.anointedNodeId ?? null,
    atlasNodeIds: pob.atlasNodeIds ?? [],
    socketedJewels: pob.socketedJewels,
    activeSkillSetupId: pob.activeSkillSetupId,
    skills: pob.skills,
    gear: Object.values(effectiveGear).map(({ runeSlotKeys: _runeSlotKeys, ...slot }) => slot),
    flasks: pob.flasks ?? createDefaultFlasks(),
    charms: pob.charms ?? createDefaultCharms(pob.patchMode === '1.0' ? 6 : 3),
    stashCount: pob.itemStash?.length ?? 0,
    gearSets: (pob.gearSets ?? []).map((gs) => ({ id: gs.id, nameKo: gs.nameKo })),
    activeGearSetId: pob.activeGearSetId ?? null,
    treeSpecs: (pob.treeSpecs ?? []).map((sp) => ({ id: sp.id, nameKo: sp.nameKo, nodes: sp.allocatedNodeIds.length })),
    activeTreeSpecId: pob.activeTreeSpecId ?? null,
    vaultCount: store.savedBuilds.length,
    activeSavedBuildId: store.activeSavedBuildId || null,
    report: report
      ? (({ activeSkill, activeSetup: _activeSetup, topNextSupports, ...numbers }) => ({
          activeSkill: activeSkill ? { id: activeSkill.id, name: activeSkill.nameKo } : null,
          ...numbers,
          topNextSupports: topNextSupports.map((rec) => ({
            id: rec.gem.id,
            name: rec.gem.nameKo,
            projectedDps: rec.projectedDps,
            gainPct: rec.gainPct,
          })),
        }))(report)
      : null,
    guide: {
      name: store.officialBuildGuide.name,
      intervals: store.officialBuildGuide.level_intervals.length,
      plannerDir: store.buildPlannerDir,
      localFiles: store.localBuildFiles,
    },
  };
}

function regex(store: AppStore) {
  return { savedSlots: store.savedRegexSlots, starterPresets: store.regexPresets };
}

function squad(store: AppStore) {
  return {
    serverUrl: store.serverUrl,
    user: store.squadUser,
    sessionHeld: store.hasSquadSession,
    syncStatus: store.syncStatus,
    activeDatasetId: store.activeDatasetId,
    datasets: store.datasets.map(({ payload: _payload, ...dataset }) => dataset),
    members: store.squadMembers,
    shared: store.sharedItems.map(({ payload: _payload, ...item }) => item),
  };
}

function settings(store: AppStore) {
  return {
    view: store.activeView,
    tabs: {
      command: store.commandSubTab,
      campaign: store.campaignSubTab,
      build: store.buildSubTab,
      reforge: store.reforgeSubTab,
    },
    compactHud: store.isCompactHud,
    desktop: store.isDesktop,
    clientLogPath: store.clientLogPath,
    logWatchActive: store.logWatchActive,
    buildPlannerDir: store.buildPlannerDir,
    hideoutSound: store.hideoutSoundEnabled,
    displayPrefs: store.displayPrefs,
  };
}

function summary(store: AppStore, nowMs: number) {
  const report = store.pob2Report;
  const campaignSummary = computeCampaignSummary(store.campaignSteps);
  const mapping = computeMappingTelemetry(store.mapRuns);
  const described = store.commanders.map((cmd) => describeCommander(cmd, nowMs));
  return {
    character: {
      level: store.characterLevel || store.pob2State?.level || 1,
      zone: store.currentZone,
      inHideout: store.isInHideout,
      zoneElapsedSec: Math.max(0, Math.floor((nowMs - store.zoneEnteredAt) / 1000)),
      sessionDeaths: store.sessionDeaths,
    },
    app: {
      view: store.activeView,
      compactHud: store.isCompactHud,
      desktop: store.isDesktop,
      logWatchActive: store.logWatchActive,
    },
    commanders: described.map(({ id, name, status, remainingSec }) => ({ id, name, status, remainingSec })),
    gold: {
      reserve: store.fortressGoldReserve,
      net: store.goldStats.netGold,
      readyToClaim: described.filter((cmd) => cmd.status === 'ready_to_claim').length,
    },
    build: {
      name: store.pob2State.buildName,
      classId: store.pob2State.classId,
      ascendancyId: store.pob2State.ascendancyId,
      level: store.pob2State.level,
      dps: report?.calculation.completeDpsAvailable ? report.effectiveDps : null,
      ehp: report?.calculation.completeDpsAvailable ? report.overallEhp : null,
      survival: report?.calculation.completeDpsAvailable ? report.survivalGrade : null,
    },
    campaign: { completed: campaignSummary.completed, total: campaignSummary.total, percent: campaignSummary.percent },
    mapping: { totalMaps: mapping.totalMaps, mapsPerHour: mapping.mapsPerHour },
    market: {
      league: store.marketRates.league,
      divineEx: store.marketRates.items.find((item) => item.id === 'divine')?.priceEx ?? null,
    },
    squad: { user: store.squadUser?.displayName ?? null, syncStatus: store.syncStatus },
    ai: {
      provider: store.aiSettings.provider,
      model: store.aiSettings.model,
      webSearchMode: store.aiSettings.webSearchMode,
      drawerOpen: store.aiDrawerOpen,
      streaming: store.aiStreaming,
      threadCount: store.aiThreads.length,
      pendingProposals: store.aiProposals.filter((p) => p.status === 'pending').length,
    },
  };
}

function ai(store: AppStore) {
  const activeThread = store.aiThreads.find((t) => t.id === store.activeAiThreadId) ?? store.aiThreads[0] ?? null;
  return {
    settings: store.aiSettings,
    auth: store.aiAuthStatus,
    modelCount: store.aiModels.length,
    modelsUpdatedAt: store.aiModelsUpdatedAt,
    drawerOpen: store.aiDrawerOpen,
    connectionModalOpen: store.aiConnectionModalOpen,
    streaming: store.aiStreaming,
    activeThreadId: store.activeAiThreadId,
    threads: store.aiThreads.map((t) => ({
      id: t.id,
      titleKo: t.titleKo,
      buildNameTag: t.buildNameTag,
      messageCount: t.messages.length,
      updatedAt: t.updatedAt,
    })),
    activeMessages: (activeThread?.messages ?? []).slice(-12).map((m) => ({
      id: m.id,
      role: m.role,
      status: m.status,
      contentPreview: m.content.slice(0, 240),
      toolCount: m.toolTraces.length,
      surfaceCount: m.surfaces.length,
      proposalIds: m.proposalIds,
    })),
    proposals: store.aiProposals.map(({ simulatedState: _sim, ...rest }) => rest),
  };
}

const SECTION_BUILDERS = {
  summary,
  telemetry,
  commanders,
  ledger: (store: AppStore) => store.ledger,
  counters: (store: AppStore) => store.troopCounters,
  trade,
  reforge,
  market,
  campaign,
  maps,
  deaths,
  cheatsheets,
  build,
  ai,
  regex,
  squad,
  checklist: (store: AppStore) => store.launchChecklist,
  settings,
} satisfies Record<string, (store: AppStore, nowMs: number) => unknown>;

export type StateSection = keyof typeof SECTION_BUILDERS;

export const STATE_SECTIONS = Object.keys(SECTION_BUILDERS) as StateSection[];

export function readSection(store: AppStore, section: StateSection, nowMs: number): unknown {
  return SECTION_BUILDERS[section](store, nowMs);
}

export function readAllSections(store: AppStore, nowMs: number): Record<string, unknown> {
  return Object.fromEntries(STATE_SECTIONS.map((section) => [section, readSection(store, section, nowMs)]));
}
