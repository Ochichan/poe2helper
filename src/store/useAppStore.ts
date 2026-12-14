import { activeGearSet, gearInWeaponSet, emptyThirdWeaponSet, equipActiveSlot, hasThirdWeaponSet, type ActiveGearSet } from '../engine/activeGear';
import type { ExchangeHour } from '../services/gggExchange';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  INITIAL_ALLOCATED_NODES,
  INITIAL_BUILD_CALC,
  INITIAL_OFFICIAL_BUILD_GUIDE,
  type BuildCalculatorState,
  type OfficialBuildGuide,
} from '../data/buildData';
import { INITIAL_CAMPAIGN_STEPS, INITIAL_MAP_RUNS, mergeCampaignProgress } from '../data/campaignData';
import { CHEAT_SHEETS } from '../data/cheatsheetData';
import { DISPATCH_PRESETS, INITIAL_COMMANDERS, INITIAL_LEDGER, TROOP_COUNTER_MATRIX } from '../data/conquestData';
import { BUILD_PRESETS } from '../data/buildPresets';
import { createAppStartupPob2State } from '../data/pob2Defaults';
import { tryToggleAtlasNodeWithDeps } from '../data/poe2AtlasTree';
import {
  createDefaultCharms,
  createDefaultFlasks,
  createGearSlotFromPastedItem,
  createWeaponSet2FromGear,
  restoreGearSetSnapshot,
} from '../data/poe2ItemCatalog';
import { BUILD_REFORGE_PRESETS, SAMPLE_CLIPBOARD_ITEMS } from '../data/reforgeData';
import { REGEX_OPTIONS, STARTER_REGEX_PRESETS } from '../data/regexData';
import { INITIAL_DEATH_LOGS, INITIAL_LAUNCH_CHECKLIST, type DeathLogEntry, type LaunchChecklistItem } from '../data/squadData';
import { INITIAL_TRADE_PRESETS, INITIAL_TRADE_WATCHLIST } from '../data/tradeData';
import { gearSlotFromPobItemText, socketableNames } from '../engine/pobItemText';
import { calculateBuildStats, serializeOfficialBuildJson } from '../engine/buildCalcEngine';
import {
  BUILD_NOTES_LIMIT,
  EMPTY_BUILD_HISTORY,
  recordBuildChange,
  redoBuildChange,
  restoreBuildHistory,
  undoBuildChange,
  type BuildHistory,
} from '../engine/buildCompareEngine';
import { mergeBuildConfig, sameBuildConfig, type Pob2BuildConfigPatch } from '../engine/buildConfigEngine';
import { createBlankWorkstationBuild, resolveBuildPreset } from '../engine/buildPresetEngine';
import { isCompleteBuildState } from '../engine/buildStateGuard';
import {
  normalizeWeaponSetNodes,
  planPassiveAllocation,
  planPassiveUnallocation,
} from '../engine/buildTreeExtras';
import { normalizePassiveVariantChoices, selectPassiveClassAscendancy, setPassiveVariantChoice } from '../engine/passiveVariantChoices';
import { guessDeathContent, matchCheatSheetForZone, topDangers } from '../engine/cheatsheetEngine';
import { appendCampaignSessionEvent, correctCampaignSplit, isCampaignSessionEventDuplicate, parseClientLogLine } from '../engine/clientLogParser';
import { createTradeLedgerEntry, toggleTradeLedgerEntryStatus } from '../engine/tradeLedgerEngine';
import { analyzeDeaths, migrateDeathLogs, type DeathDefenceNow } from '../engine/deathAnalysisEngine';
import { parsePoe2ItemText } from '../engine/itemParser';
import { buildPoe2Regex } from '../engine/regexEngine';
import { commanderEndsAtMs, createCompletedMapRun, normalizeCommanders, settleCommanders } from '../engine/telemetryEngine';
import {
  buildInitialAllocatedNodesForClass,
  calculatePob2Build,
  decodePob2BuildCode,
  encodePob2BuildCode,
  isSocketableCompatibleWithSlot,
  isSocketableLimitCompatible,
} from '../engine/pob2Engine';
import { calculatePob2BuildForRuntime, runtimeBundleForState, type Pob2RuntimeBundles } from '../engine/pob2RuntimeBundle';
import { importUniversalBuildCode } from '../engine/pob2XmlCodec';
import { evaluateReforge } from '../engine/reforgeEngine';
import { runAiTurn } from '../ai/orchestrator';
import {
  proposalRefreshCanCommit,
  registerProposalUnlessDeleted,
  removeDeletedProposalReferencesFromMessagePatch,
  removeProposalReferencesFromThreads,
} from '../ai/proposalReferences';
import {
  applyBuildProposal,
  fingerprintBuildState,
  previewProposalOnState,
  rebaseBuildProposal,
} from '../ai/proposalEngine';
import { hasPob2Engine } from '../services/pob2Bridge';
import { AI_TOOL_DEFS, executeAiToolAsync, preciselyVerifyWeaponSetProposal } from '../ai/toolRegistry';
import { applyA2uiEnvelopes } from '../ai/a2ui/processor';
import type { A2uiActionDispatch, A2uiSurfaceState } from '../ai/a2ui/types';
import {
  disconnectAiProvider,
  fetchAiAuthStatus,
  fetchProviderModels,
  loginOpenAiSiwc,
  mergeClaudeCliReadiness,
  openAllowedExternalUrl,
  probeClaudeCli,
  saveAiApiKey,
} from '../services/aiBridge';
import { calculationVersionForPatchMode, loadFullPob2Bundle } from '../services/pob2DataLoader';
import {
  detectBuildPlannerDir,
  detectClientLogPath,
  isMacPlatform,
  isTauriRuntime,
  listBuildFiles,
  readBuildFile,
  setCompactHudWindow,
  startLogWatcher,
  stopLogWatcher,
  subscribeLogEvents,
  writeBuildFile,
  writeClipboard,
} from '../services/nativeBridge';
import {
  AI_MODELS,
  DEFAULT_AI_AUTH_STATUS,
  DEFAULT_AI_SETTINGS,
  isValidModelId,
  supportsReasoningModel,
  type AiAuthStatus,
  type AiChatMessage,
  type AiChatThread,
  type AiModelDef,
  type AiProviderId,
  type AiSettings,
  type BuildProposal,
} from '../types/ai';
import { playHideoutChime } from '../services/soundAlert';
import {
  DEFAULT_LEAGUE_OPTIONS,
  fetchStandaloneDesktopLeagues,
  fetchStandaloneDesktopMarketRates,
  mergeDiscoveredLeagues,
} from '../services/marketRates';
import { getDefaultServerUrl, setSavedServerUrl, squadApi } from '../services/squadApi';
import { verifyPath } from '../ai/verifiedPath';
import { usePobPrecise } from './usePobPrecise';
import { useListingCollection } from './useListingCollection';
import type {
  DisplayPreferences,
  EquippedGearSlot,
  GearSlotId,
  Pob2BuildState,
  Pob2CalcReport,
  Pob2CharmSlot,
  Pob2FlaskSlot,
  Pob2GearSet,
  Pob2StashedItem,
  Pob2TreeSpec,
  SavedBuildEntry,
  SkillLinkSetup,
} from '../types/pob2';
import type {
  BloodvialId,
  CampaignSessionRecord,
  CampaignRewardStep,
  ClientLogEvent,
  CommanderSlot,
  DispatchLedgerEntry,
  MapRunRecord,
  MapRunPlan,
  MarketPriceAlert,
  MarketRatesPayload,
  PublicShareRecord,
  SavedRegexSlot,
  SquadDatasetRecord,
  SquadRoomInfo,
  SquadSharedItem,
  SquadUser,
  TradePreset,
  TradeLedgerEntry,
  TradeWatchItem,
  TradeWhisperCurrency,
  ViewId,
} from '../types/poe2';

import { CHEAT_NOTE_MAX, type BuildTag, type DeathDamageType, type DeathDefenceSnapshot } from '../types/cheatsheet';

const STORAGE_KEY = 'wraeclast_ledger_state_v2';
const STORAGE_KEY_AI_THREADS = 'wraeclast_ai_threads_v1';
const STORAGE_KEY_AI_SETTINGS = 'wraeclast_ai_settings_v1';
const STORAGE_KEY_AI_PROPOSALS = 'wraeclast_ai_proposals_v1';
const STORAGE_KEY_AI_MODELS = 'wraeclast_ai_models_v2';

const DEATH_MOD_LABELS: Record<string, string> = Object.fromEntries(
  REGEX_OPTIONS.filter((opt) => opt.mode === 'waystone' && opt.kind === 'exclude').map((opt) => [opt.id, opt.labelKo]),
);
const CHAOS_RES_CAP_PCT = 75;
const SHARED_CHEAT_NOTE_MAX = 1000;
const TOKEN_KEY = 'wraeclast_squad_token';

const FALLBACK_MARKET: MarketRatesPayload = {
  league: 'Conquerors of Wraeclast',
  source: '오프라인 예시 시세 (실거래 미확인)',
  updatedAt: '2026-12-07T15:50:00.000Z',
  isLive: false,
  items: [
    { id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 112, change24h: 4.2, volumeLevel: '높음', trend: [101, 98, 105, 103, 109, 107, 112], category: 'currency' },
    { id: 'annul', nameKo: '소멸의 오브', nameEn: 'Orb of Annulment', priceEx: 38, change24h: 6.5, volumeLevel: '높음', trend: [33, 35, 32, 34, 37, 36, 38], category: 'currency' },
    { id: 'chaos', nameKo: '카오스 오브', nameEn: 'Chaos Orb', priceEx: 14.5, change24h: -1.8, volumeLevel: '높음', trend: [15.4, 15.8, 15.1, 14.7, 15.0, 14.8, 14.5], category: 'currency' },
    { id: 'chance', nameKo: '기회의 오브', nameEn: 'Orb of Chance', priceEx: 7.2, change24h: 2.1, volumeLevel: '높음', trend: [7.0, 6.7, 6.9, 7.3, 7.0, 7.1, 7.2], category: 'currency' },
    { id: 'vaal', nameKo: '바알 오브', nameEn: 'Vaal Orb', priceEx: 2.4, change24h: -4.0, volumeLevel: '높음', trend: [2.7, 2.9, 2.6, 2.5, 2.6, 2.5, 2.4], category: 'currency' },
    { id: 'crimson-iron', nameKo: '진홍철 (무기 각인)', nameEn: 'Crimson Iron', priceEx: 34, change24h: 18.5, volumeLevel: '높음', trend: [23, 25, 24, 29, 28, 33, 34], category: 'conquest' },
    { id: 'scarlet-hide', nameKo: '다홍색 가죽 (방어구 각인)', nameEn: 'Scarlet Hide', priceEx: 21, change24h: 9.4, volumeLevel: '높음', trend: [18, 17, 19, 18.5, 20.5, 19.5, 21], category: 'conquest' },
    { id: 'vermilion-gold', nameKo: '주홍빛 골드 (장신구 각인)', nameEn: 'Vermilion Gold', priceEx: 28, change24h: 12.0, volumeLevel: '보통', trend: [22, 24, 23, 25, 27, 26, 28], category: 'conquest' },
    { id: 'vial-komaki', nameKo: '코마키의 피 약병', nameEn: 'Bloodvial of Komaki', priceEx: 58, change24h: 15.2, volumeLevel: '보통', trend: [46, 44, 50, 48, 55, 53, 58], category: 'conquest' },
    { id: 'vial-eldra', nameKo: '엘드라의 피 약병', nameEn: 'Bloodvial of Eldra', priceEx: 46, change24h: 6.8, volumeLevel: '보통', trend: [41, 43, 40, 42, 45, 44, 46], category: 'conquest' },
    { id: 'vial-rithva', nameKo: '리트바의 피 약병', nameEn: 'Bloodvial of Rithva', priceEx: 39, change24h: -3.1, volumeLevel: '보통', trend: [41, 43, 40, 42, 40, 39.8, 39], category: 'conquest' },
    { id: 'sc-azcapa', nameKo: '아즈카파 영혼 핵 (희귀도·정신력)', nameEn: 'Soul Core of Azcapa', priceEx: 168, change24h: 8.4, volumeLevel: '보통', trend: [148, 144, 155, 151, 162, 160, 168], category: 'essence_rune' },
    { id: 'sc-cita', nameKo: '시타쿠알로틀 영혼 핵 (모든 저항)', nameEn: 'Soul Core of Citaqualotl', priceEx: 44, change24h: 3.2, volumeLevel: '높음', trend: [40, 42, 39, 41, 43, 42, 44], category: 'essence_rune' },
    { id: 'ess-haste', nameKo: '상급 가속의 에센스', nameEn: 'Greater Essence of Haste', priceEx: 85, change24h: 11.2, volumeLevel: '보통', trend: [71, 74, 72, 79, 77, 83, 85], category: 'essence_rune' },
    { id: 'ess-ruin', nameKo: '상급 파멸의 에센스', nameEn: 'Greater Essence of Ruin', priceEx: 52, change24h: -2.4, volumeLevel: '보통', trend: [54, 56, 53, 55, 52.5, 53, 52], category: 'essence_rune' },
    { id: 'omen-whittling', nameKo: '깎아내기의 징조 (크래프팅)', nameEn: 'Omen of Whittling', priceEx: 420, change24h: 9.1, volumeLevel: '낮음', trend: [375, 362, 390, 384, 412, 405, 420], category: 'omen_frag' },
    { id: 'omen-sinistral', nameKo: '좌측 소멸의 징조', nameEn: 'Omen of Sinistral Annulment', priceEx: 295, change24h: 5.4, volumeLevel: '낮음', trend: [272, 280, 268, 285, 282, 291, 295], category: 'omen_frag' },
    { id: 'breachstone', nameKo: '균열석 (제슈트 입장)', nameEn: 'Breachstone', priceEx: 64, change24h: -3.5, volumeLevel: '높음', trend: [68, 71, 66, 69, 65, 66, 64], category: 'omen_frag' },
    { id: 'audience-king', nameKo: '왕과의 알현 (의식 초대장)', nameEn: 'An Audience with the King', priceEx: 310, change24h: 7.2, volumeLevel: '보통', trend: [282, 276, 294, 288, 304, 299, 310], category: 'omen_frag' },
    { id: 'uniq-astramentis', nameKo: '아스트라멘티스 (스텔라 목걸이)', nameEn: 'Astramentis', priceEx: 2450, change24h: 2.8, volumeLevel: '낮음', trend: [2360, 2410, 2340, 2390, 2440, 2415, 2450], category: 'unique' },
    { id: 'uniq-headhunter', nameKo: '헤드헌터 (중량 허리띠)', nameEn: 'Headhunter', priceEx: 1680, change24h: -1.4, volumeLevel: '보통', trend: [1710, 1745, 1690, 1720, 1675, 1700, 1680], category: 'unique' },
    { id: 'uniq-prism', nameKo: '프리즘 오브 빌리프 (주얼)', nameEn: 'Prism of Belief', priceEx: 520, change24h: 14.0, volumeLevel: '보통', trend: [440, 465, 448, 492, 480, 510, 520], category: 'unique' },
    { id: 'uniq-dreamfrag', nameKo: '꿈의 조각 (사파이어 반지)', nameEn: 'Dream Fragments', priceEx: 890, change24h: -4.2, volumeLevel: '보통', trend: [930, 955, 910, 925, 895, 912, 890], category: 'unique' },
  ],
};

const INITIAL_PRICE_ALERTS: MarketPriceAlert[] = [
  { id: 'al-1', itemId: 'divine', itemNameKo: '신성한 오브', direction: 'below', targetEx: 115 },
  { id: 'al-2', itemId: 'crimson-iron', itemNameKo: '진홍철 (무기 각인)', direction: 'below', targetEx: 30 },
  { id: 'al-3', itemId: 'vial-komaki', itemNameKo: '코마키의 피 약병', direction: 'above', targetEx: 55 },
];

const INITIAL_SAVED_REGEX_SLOTS: SavedRegexSlot[] = [
  {
    id: 'slot-1',
    nameKo: 'T15 안전 파밍 (관통·불장판 제외)',
    mode: 'waystone',
    clientLang: 'ko',
    regex: '"!관통|최대.*저항|회복 속도 감|불타는 지대" "희귀 몬스터"',
  },
  {
    id: 'slot-2',
    nameKo: '1~4막 상인 고속 체크 (이속·홈·스킬)',
    mode: 'vendor',
    clientLang: 'ko',
    regex: '"이동 속도|홈:|고급|스킬 레벨"',
  },
  {
    id: 'slot-3',
    nameKo: '정복자 골드·희귀 석판 선별',
    mode: 'tablet',
    clientLang: 'ko',
    regex: '"수량|희귀 몬스터|무리 규모|골드"',
  },
];

const DEMO_SQUAD_MEMBERS: SquadUser[] = [
  {
    id: 'demo-1',
    username: 'ochi',
    displayName: '오치',
    starterBuild: '바라쉬타의 제자 (진 소환)',
    currentAct: 5,
    currentLevel: 84,
    createdAt: '2026-12-07T04:00:00Z',
    lastSeenAt: '2026-12-07T06:50:00Z',
  },
  {
    id: 'demo-2',
    username: 'kane',
    displayName: '케인',
    starterBuild: '오라클 (식물 · 주문 토템)',
    currentAct: 5,
    currentLevel: 79,
    createdAt: '2026-12-07T04:05:00Z',
    lastSeenAt: '2026-12-07T06:48:00Z',
  },
  {
    id: 'demo-3',
    username: 'sora',
    displayName: '소라',
    starterBuild: '침투자 (단검 · 덫 · 룬 수호)',
    currentAct: 4,
    currentLevel: 68,
    createdAt: '2026-12-07T04:10:00Z',
    lastSeenAt: '2026-12-07T06:44:00Z',
  },
  {
    id: 'demo-4',
    username: 'minji',
    displayName: '민지',
    starterBuild: '워브링어 (방패 · 토템 방어)',
    currentAct: 4,
    currentLevel: 62,
    createdAt: '2026-12-07T04:15:00Z',
    lastSeenAt: '2026-12-07T06:35:00Z',
  },
];

const DEMO_SHARED_ITEMS: SquadSharedItem[] = [
  {
    id: 'sh-demo-1',
    authorId: 'demo-2',
    authorName: '케인',
    kind: 'poi',
    title: '5막 폐허가 된 대성당 경내 — 영구 정신력 +40 보스 위치',
    subtitle: '오리아스 중앙 분수대 기준 1시 방향 파괴된 성당 지하 제단',
    payload: { act: 5, zoneKo: '폐허가 된 대성당 경내', note: '중앙 분수 1시 성당 지하 보스 처치 시 +40 정신력' },
    createdAt: '2026-12-07T06:30:00Z',
  },
  {
    id: 'sh-demo-2',
    authorId: 'demo-1',
    authorName: '오치',
    kind: 'regex',
    title: '카카오 한글 클라 50자 이내 초압축 상인 검색',
    subtitle: '상인 레벨링 · 34자 · 이동속도/소켓/스킬레벨 동시 탐색',
    payload: { nameKo: '파티 공유 상인 34자 압축', mode: 'vendor', clientLang: 'ko', regex: '"이동 속도|홈:|스킬 레벨|정신력"' },
    createdAt: '2026-12-07T06:15:00Z',
  },
  {
    id: 'sh-demo-3',
    authorId: 'demo-3',
    authorName: '소라',
    kind: 'snapshot',
    title: '쉐도우 침투자 룬 수호 84레벨 빌드 스냅샷',
    subtitle: '이자로 프로토타입 반복 기폭 · EHP 52,000 · 룬 수호 1,220',
    payload: { allocatedNodes: INITIAL_ALLOCATED_NODES },
    createdAt: '2026-12-07T05:55:00Z',
  },
  {
    id: 'sh-demo-4',
    authorId: 'demo-4',
    authorName: '민지',
    kind: 'build',
    title: '1.0 바라쉬타 진 스타터 1~90레벨 공식 .build 한글 가이드',
    subtitle: '인게임 BuildPlanner 자동 표시 · 3구간 스왑·저항 경고 포함',
    payload: { guide: INITIAL_OFFICIAL_BUILD_GUIDE },
    createdAt: '2026-12-07T05:30:00Z',
  },
];

export interface DatasetPayload {
  commanders: CommanderSlot[];
  ledger: DispatchLedgerEntry[];
  fortressGoldReserve: number;
  campaignSteps: CampaignRewardStep[];
  campaignSessions: CampaignSessionRecord[];
  mapRuns: MapRunRecord[];
  mapRunPlan: MapRunPlan;
  mapRunPlanPresets: MapRunPlan[];
  deathLogs: DeathLogEntry[];
  tradePresets: TradePreset[];
  selectedBuildId: string;
  selectedBloodvial: BloodvialId;
  activeItemText: string;
  markedModId: string | null;
  allocatedNodes: string[];
  buildCalc: BuildCalculatorState;
  officialBuildGuide: OfficialBuildGuide;
  savedRegexSlots: SavedRegexSlot[];
  launchChecklist: LaunchChecklistItem[];
  priceAlerts: MarketPriceAlert[];
  pob2State?: Pob2BuildState;
  savedBuilds?: SavedBuildEntry[];
  activeSavedBuildId?: string;
  displayPrefs?: DisplayPreferences;
  cheatNotes?: Record<string, string>;
  cheatPins?: string[];
  buildProfile?: BuildTag[];
}

const DEFAULT_DISPLAY_PREFS: DisplayPreferences = {
  fontScale: 'normal',
  density: 'comfortable',
  showStickyBuildSummary: false,
  showEnglishNames: false,
};

function createCleanCommanders(): CommanderSlot[] {
  return INITIAL_COMMANDERS.map((c) => ({
    ...c,
    status: 'idle',
    remainingSec: c.durationSec,
    startedAt: undefined,
  }));
}

function createCleanCampaignSteps(): CampaignRewardStep[] {
  return mergeCampaignProgress(undefined);
}

function readInitialView(): ViewId {
  if (typeof window === 'undefined') return 'build';
  const param = new URLSearchParams(window.location.search).get('view');
  if (param === 'trade') return 'command';
  const valid: ViewId[] = ['shop', 'command', 'reforge', 'campaign', 'cheatsheet', 'build', 'ai', 'regex', 'squad', 'hud'];
  return valid.includes(param as ViewId) ? (param as ViewId) : 'build';
}

function createEmptyAiThread(buildNameTag: string, titleKo = '새 PoE 2 빌드 상담'): AiChatThread {
  const now = Date.now();
  return {
    id: `aith-${now}-${Math.floor(Math.random() * 10000)}`,
    titleKo,
    buildNameTag,
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

function healPersistedSurface(surface: A2uiSurfaceState): A2uiSurfaceState {
  if (!surface || typeof surface !== 'object') return surface;
  const comps = surface.components && typeof surface.components === 'object' ? surface.components : {};
  const keys = Object.keys(comps);
  if (keys.length === 0) return surface;
  const rootId = surface.rootId && comps[surface.rootId] ? surface.rootId : comps.root ? 'root' : keys[0];
  if (surface.ready && surface.rootId === rootId) return surface;
  return { ...surface, rootId, ready: true };
}

function loadPersistedAiThreads(fallbackBuildName: string): AiChatThread[] {
  if (typeof window === 'undefined') return [createEmptyAiThread(fallbackBuildName)];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_AI_THREADS);
    if (!raw) return [createEmptyAiThread(fallbackBuildName)];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return (parsed as AiChatThread[]).slice(0, 30).map((t) => ({
        ...t,
        messages: Array.isArray(t.messages)
          ? t.messages.map((m) => ({
              ...m,
              surfaces: Array.isArray(m.surfaces) ? m.surfaces.map(healPersistedSurface) : [],
            }))
          : [],
      }));
    }
  } catch {
  }
  return [createEmptyAiThread(fallbackBuildName)];
}

function loadPersistedAiSettings(): AiSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_AI_SETTINGS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_AI_SETTINGS);
    if (!raw) return { ...DEFAULT_AI_SETTINGS };
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        ...DEFAULT_AI_SETTINGS,
        ...parsed,
        contextSlices: {
          ...DEFAULT_AI_SETTINGS.contextSlices,
          ...(parsed.contextSlices && typeof parsed.contextSlices === 'object' ? parsed.contextSlices : {}),
        },
      };
    }
  } catch {
  }
  return { ...DEFAULT_AI_SETTINGS };
}

function loadPersistedAiProposals(): BuildProposal[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_AI_PROPOSALS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.slice(0, 25);
    }
  } catch {
  }
  return [];
}

function mergeProviderModelCatalog(
  base: readonly AiModelDef[],
  provider: AiProviderId,
  incoming: readonly AiModelDef[],
): AiModelDef[] {
  if (incoming.length === 0) return [...base];
  const providerOrder: AiProviderId[] = [
    'openai_siwc',
    'openai_api',
    'anthropic_api',
    'claude_cli',
    'local_coach',
  ];
  const byProvider = new Map<AiProviderId, AiModelDef[]>();
  for (const p of providerOrder) byProvider.set(p, []);
  for (const m of base) {
    if (m.provider !== provider) {
      byProvider.get(m.provider)?.push(m);
    }
  }
  const incomingIds = new Set(incoming.map((m) => m.id));
  const preservedCustom = base.filter(
    (m) => m.provider === provider && m.isCustom && !incomingIds.has(m.id),
  );
  byProvider.set(provider, [...incoming, ...preservedCustom]);
  return providerOrder.flatMap((p) => byProvider.get(p) ?? []);
}

function loadPersistedAiModels(): AiModelDef[] {
  if (typeof window === 'undefined') return [...AI_MODELS];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_AI_MODELS);
    if (!raw) return [...AI_MODELS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const valid = parsed.filter(
        (m): m is AiModelDef =>
          Boolean(m) &&
          typeof m === 'object' &&
          typeof m.id === 'string' &&
          typeof m.provider === 'string' &&
          typeof m.labelKo === 'string',
      );
      if (valid.length > 0) {
        let merged = [...AI_MODELS];
        const providers: AiProviderId[] = ['openai_siwc', 'openai_api', 'anthropic_api', 'claude_cli'];
        for (const p of providers) {
          const cachedForP = valid.filter((m) => m.provider === p);
          if (cachedForP.length > 0) {
            merged = mergeProviderModelCatalog(merged, p, cachedForP);
          }
        }
        return merged;
      }
    }
  } catch {
  }
  return [...AI_MODELS];
}

function readSheetParam(): string | null {
  if (typeof window === 'undefined') return null;
  const param = new URLSearchParams(window.location.search).get('sheet');
  return CHEAT_SHEETS.some((sheet) => sheet.id === param) ? param : null;
}

function readSubTabParam(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('tab');
}

function loadPersisted(): Partial<
  DatasetPayload & { clientLogPath: string; buildPlannerDir: string; hideoutSoundEnabled: boolean }
> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function useAppStore() {
  const saved = useMemo(() => loadPersisted(), []);
  const initialTab = useMemo(() => readSubTabParam(), []);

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

  const [serverUrl, setServerUrlState] = useState<string>(() => getDefaultServerUrl());
  const [squadToken, setSquadToken] = useState<string>(() =>
    typeof window !== 'undefined' ? window.localStorage.getItem(TOKEN_KEY) ?? '' : '',
  );
  const [squadUser, setSquadUser] = useState<SquadUser | null>(null);
  const [datasets, setDatasets] = useState<SquadDatasetRecord[]>([]);
  const [activeDatasetId, setActiveDatasetId] = useState<string>('');
  const [syncStatus, setSyncStatus] = useState<'offline' | 'syncing' | 'saved' | 'error'>('offline');
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [squadRoom, setSquadRoom] = useState<SquadRoomInfo | null>(null);
  const [squadMembers, setSquadMembers] = useState<SquadUser[]>([]);
  const [sharedItems, setSharedItems] = useState<SquadSharedItem[]>([]);
  const [activePublicShare, setActivePublicShare] = useState<PublicShareRecord | null>(null);
  const publicShareLoadedRef = useRef<boolean>(false);
  const [isDemoDataActive, setIsDemoDataActive] = useState<boolean>(false);
  const isDemoDataActiveRef = useRef<boolean>(false);
  const demoBackupRef = useRef<{
    commanders: CommanderSlot[];
    ledger: DispatchLedgerEntry[];
    fortressGoldReserve: number;
    activeItemText: string;
    markedModId: string | null;
    campaignSteps: CampaignRewardStep[];
    campaignSessions: CampaignSessionRecord[];
    mapRunPlan: MapRunPlan;
    mapRunPlanPresets: MapRunPlan[];
    mapRuns: MapRunRecord[];
    deathLogs: DeathLogEntry[];
    watchlist: TradeWatchItem[];
    squadMembers: SquadUser[];
    sharedItems: SquadSharedItem[];
    priceAlerts: MarketPriceAlert[];
    currentZone: string;
    zoneEnteredAt: number;
    sessionDeaths: number;
  } | null>(null);
  const marketRequestSeqRef = useRef<number>(0);
  const expandedMarketLeague = useRef<string | null>(null);

  const isDesktop = isTauriRuntime();
  // Leave macOS paths empty so startup detection fills them.
  const [clientLogPath, setClientLogPath] = useState<string>(
    saved.clientLogPath ??
      (isMacPlatform() ? '' : 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt'),
  );
  const [buildPlannerDir, setRawBuildPlannerDir] = useState<string>(
    saved.buildPlannerDir ??
      (isMacPlatform() ? '' : 'C:\\Users\\사용자\\Documents\\My Games\\Path of Exile 2\\BuildPlanner'),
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
  const setBuildPlannerDir = useCallback(async (dir: string) => {
    if (dir !== buildPlannerDirRef.current) {
      buildPlannerDirRef.current = dir;
      setRawBuildPlannerDir(dir);
      setLocalBuildFiles([]);
    }
    await refreshLocalBuildFiles();
  }, [refreshLocalBuildFiles]);
  const [logWatchActive, setLogWatchActive] = useState<boolean>(false);
  const [hideoutSoundEnabled, setHideoutSoundEnabled] = useState<boolean>(saved.hideoutSoundEnabled ?? true);

  const [currentZone, setCurrentZone] = useState<string>('로그 감시 대기 중');
  const [isInHideout, setIsInHideout] = useState<boolean>(false);
  const [characterLevel, setCharacterLevel] = useState<number>(1);
  const [sessionDeaths, setSessionDeaths] = useState<number>(0);
  const [zoneEnteredAt, setZoneEnteredAt] = useState<number>(() => Date.now());
  const [recentEvents, setRecentEvents] = useState<ClientLogEvent[]>([]);

  const [toastMessage, setToastMessage] = useState<{
    id: string;
    tone: 'gold' | 'jade' | 'crimson';
    title: string;
    detail: string;
  } | null>(null);

  const [commanders, setCommanders] = useState<CommanderSlot[]>(() =>
    normalizeCommanders(saved.commanders ?? createCleanCommanders(), Date.now()),
  );
  const [ledger, setLedger] = useState<DispatchLedgerEntry[]>(saved.ledger ?? []);
  const [fortressGoldReserve, setFortressGoldReserve] = useState<number>(saved.fortressGoldReserve ?? 0);
  const [troopCounters] = useState(TROOP_COUNTER_MATRIX);

  const [selectedBuildId, setSelectedBuildId] = useState<string>(saved.selectedBuildId ?? BUILD_REFORGE_PRESETS[0].id);
  const [selectedBloodvial, setSelectedBloodvial] = useState<BloodvialId>(saved.selectedBloodvial ?? 'none');
  const [activeItemText, setActiveItemText] = useState<string>(saved.activeItemText ?? '');
  const [markedModId, setMarkedModId] = useState<string | null>(saved.markedModId ?? null);

  const [campaignSteps, setCampaignSteps] = useState<CampaignRewardStep[]>(
    mergeCampaignProgress(saved.campaignSteps),
  );
  const [campaignSessions, setCampaignSessions] = useState<CampaignSessionRecord[]>(saved.campaignSessions ?? []);
  const [mapRuns, setMapRuns] = useState<MapRunRecord[]>(saved.mapRuns ?? []);
  const [mapRunPlan, setMapRunPlan] = useState<MapRunPlan>(saved.mapRunPlan ?? {
    id: 'next-run', name: '다음 회차', costs: [], strategyTags: [], note: '', updatedAt: '',
  });
  const [mapRunPlanPresets, setMapRunPlanPresets] = useState<MapRunPlan[]>(saved.mapRunPlanPresets ?? []);
  // Track post-load runs whose deaths are already counted in sessionDeaths.
  const [sessionRunIds, setSessionRunIds] = useState<string[]>([]);
  const [deathLogs, setDeathLogs] = useState<DeathLogEntry[]>(() => migrateDeathLogs(saved.deathLogs ?? []));
  const [cheatSheetId, setCheatSheetIdState] = useState<string>(() => readSheetParam() ?? CHEAT_SHEETS[0].id);
  // Monotonic trigger so views notice repeated opens of the same sheet.
  const [cheatOpenSeq, setCheatOpenSeq] = useState(0);
  const [cheatNotes, setCheatNotes] = useState<Record<string, string>>(saved.cheatNotes ?? {});
  const [cheatPins, setCheatPins] = useState<string[]>(saved.cheatPins ?? []);
  const [buildProfile, setBuildProfile] = useState<BuildTag[]>(saved.buildProfile ?? []);
  const [pendingHideoutSec, setPendingHideoutSec] = useState<number>(0);

  const [tradePresets, setTradePresets] = useState<TradePreset[]>(saved.tradePresets ?? INITIAL_TRADE_PRESETS);
  const [selectedTradePresetId, setSelectedTradePresetId] = useState<string>('all');
  const [watchlist, setWatchlist] = useState<TradeWatchItem[]>([]);
  const [tradeLedger, setTradeLedger] = useState<TradeLedgerEntry[]>([]);
  const [tradeSessionStartedAt, setTradeSessionStartedAt] = useState<number>(() => Date.now());
  const [allocatedNodes, setAllocatedNodes] = useState<string[]>(saved.allocatedNodes ?? INITIAL_ALLOCATED_NODES);
  const [buildCalc, setBuildCalc] = useState<BuildCalculatorState>(saved.buildCalc ?? INITIAL_BUILD_CALC);
  const [officialBuildGuide, setOfficialBuildGuide] = useState<OfficialBuildGuide>(
    saved.officialBuildGuide ?? INITIAL_OFFICIAL_BUILD_GUIDE,
  );
  const [loadedPob2Bundles, setPob2Bundles] = useState<Pob2RuntimeBundles>({});
  const initialPob2State = useMemo(() => saved.pob2State ?? createAppStartupPob2State(), [saved]);
  const [pob2State, setRawPob2State] = useState<Pob2BuildState>(initialPob2State);
  const setPob2State = useCallback((update: React.SetStateAction<Pob2BuildState>) => {
    setRawPob2State(previous => {
      const next = typeof update === 'function' ? update(previous) : update;
      return next.activeWeaponSet === 3 && !hasThirdWeaponSet(next) ? { ...next, activeWeaponSet: 1 } : next;
    });
  }, []);

  const [savedBuilds, setRawSavedBuilds] = useState<SavedBuildEntry[]>(() =>
    Array.isArray(saved.savedBuilds) ? saved.savedBuilds : [],
  );
  const savedBuildsRef = useRef(savedBuilds);
  const setSavedBuilds = useCallback((update: React.SetStateAction<SavedBuildEntry[]>) => {
    const next = typeof update === 'function' ? update(savedBuildsRef.current) : update;
    savedBuildsRef.current = next;
    setRawSavedBuilds(next);
  }, []);
  const [activeSavedBuildId, setActiveSavedBuildId] = useState<string>(() =>
    typeof saved.activeSavedBuildId === 'string' ? saved.activeSavedBuildId : '',
  );
  const [displayPrefs, setDisplayPrefs] = useState<DisplayPreferences>(() => ({
    ...DEFAULT_DISPLAY_PREFS,
    ...(saved.displayPrefs ?? {}),
  }));
  const pob2StateRef = useRef(pob2State);
  pob2StateRef.current = pob2State;

  const [regexPresets] = useState(STARTER_REGEX_PRESETS);
  const [savedRegexSlots, setSavedRegexSlots] = useState<SavedRegexSlot[]>(
    saved.savedRegexSlots ?? INITIAL_SAVED_REGEX_SLOTS,
  );
  const [craftExchange, setCraftExchange] = useState<ExchangeHour | null>(null);
  const [marketRates, setMarketRates] = useState<MarketRatesPayload>(FALLBACK_MARKET);
  const [selectedLeague, setSelectedLeague] = useState<string>('Conquerors of Wraeclast');
  const { listingCandidates, addListingCandidate, addListingCandidates, removeListingCandidate } =
    useListingCollection(selectedLeague);
  const [availableLeagues, setAvailableLeagues] = useState(() => [...DEFAULT_LEAGUE_OPTIONS]);
  const [priceAlerts, setPriceAlerts] = useState<MarketPriceAlert[]>(saved.priceAlerts ?? []);
  const [launchChecklist, setLaunchChecklist] = useState<LaunchChecklistItem[]>(
    saved.launchChecklist ?? INITIAL_LAUNCH_CHECKLIST,
  );

  const commandersRef = useRef(commanders);
  commandersRef.current = commanders;
  const currentZoneRef = useRef(currentZone);
  currentZoneRef.current = currentZone;
  const isInHideoutRef = useRef(isInHideout);
  isInHideoutRef.current = isInHideout;
  const observedZoneEntry = useRef<{ at: number; timestamp: string } | null>(null);
  const hideoutSoundRef = useRef(hideoutSoundEnabled);
  hideoutSoundRef.current = hideoutSoundEnabled;
  const pendingHideoutSecRef = useRef(pendingHideoutSec);
  pendingHideoutSecRef.current = pendingHideoutSec;
  const characterLevelRef = useRef(characterLevel);
  characterLevelRef.current = characterLevel;
  const logCharacterRef = useRef(pob2State.buildName || '캐릭터 미지정');
  const buildProfileRef = useRef(buildProfile);
  buildProfileRef.current = buildProfile;
  const marketRatesRef = useRef(marketRates);
  marketRatesRef.current = marketRates;
  const selectedLeagueRef = useRef(selectedLeague);
  selectedLeagueRef.current = selectedLeague;
  const campaignSessionsRef = useRef(campaignSessions);
  campaignSessionsRef.current = campaignSessions;
  const mapRunPlanRef = useRef(mapRunPlan);
  mapRunPlanRef.current = mapRunPlan;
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
  const hydratingRef = useRef(false);
  // Session-only undo/redo history (not persisted).
  const [pob2HistoryState, setPob2HistoryState] = useState<BuildHistory>(EMPTY_BUILD_HISTORY);
  const pob2HistoryRef = useRef(pob2HistoryState);
  pob2HistoryRef.current = pob2HistoryState;
  const historyBaselineRef = useRef<Pob2BuildState | null>(null);
  /** Set when the next pob2State change is a new starting point and not an edit. */
  const baselineNextRef = useRef(false);
  /** The state object that undo, redo or restore produced. It is not an edit. */
  const restoredStateRef = useRef<Pob2BuildState | null>(null);
  const [pob2CompareRef, setPob2CompareRefState] = useState<{
    labelKo: string;
    state: Pob2BuildState;
    proposalId?: string;
  } | null>(null);
  const pob2Bundle = runtimeBundleForState(loadedPob2Bundles, pob2State);
  const pob2BundleForState = useCallback(
    (state: Pick<Pob2BuildState, 'patchMode' | 'treeVersion'>) => runtimeBundleForState(loadedPob2Bundles, state),
    [loadedPob2Bundles],
  );

  const pushToast = useCallback((tone: 'gold' | 'jade' | 'crimson', title: string, detail: string) => {
    const id = `toast-${Date.now()}`;
    setToastMessage({ id, tone, title, detail });
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => {
      setToastMessage((prev) => (prev?.id === toastMessage.id ? null : prev));
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const snapshotPayload = useCallback(
    (): DatasetPayload => ({
      commanders,
      ledger,
      fortressGoldReserve,
      campaignSteps,
      campaignSessions,
      mapRuns,
      mapRunPlan,
      mapRunPlanPresets,
      deathLogs,
      tradePresets,
      selectedBuildId,
      selectedBloodvial,
      activeItemText,
      markedModId,
      allocatedNodes,
      buildCalc,
      officialBuildGuide,
      savedRegexSlots,
      launchChecklist,
      priceAlerts,
      pob2State,
      savedBuilds,
      activeSavedBuildId,
      displayPrefs,
      cheatNotes,
      cheatPins,
      buildProfile,
    }),
    [
      commanders,
      ledger,
      fortressGoldReserve,
      campaignSteps,
      campaignSessions,
      mapRuns,
      mapRunPlan,
      mapRunPlanPresets,
      deathLogs,
      tradePresets,
      selectedBuildId,
      selectedBloodvial,
      activeItemText,
      markedModId,
      allocatedNodes,
      buildCalc,
      officialBuildGuide,
      savedRegexSlots,
      launchChecklist,
      priceAlerts,
      pob2State,
      savedBuilds,
      activeSavedBuildId,
      displayPrefs,
      cheatNotes,
      cheatPins,
      buildProfile,
    ],
  );

  const applyDatasetPayload = useCallback((p: Partial<DatasetPayload>) => {
    hydratingRef.current = true;
    isDemoDataActiveRef.current = false;
    setIsDemoDataActive(false);
    demoBackupRef.current = null;
    if (Array.isArray(p.commanders)) setCommanders(normalizeCommanders(p.commanders, Date.now()));
    if (Array.isArray(p.ledger)) setLedger(p.ledger);
    if (typeof p.fortressGoldReserve === 'number') setFortressGoldReserve(p.fortressGoldReserve);
    if (Array.isArray(p.campaignSteps)) setCampaignSteps(p.campaignSteps);
    if (Array.isArray(p.campaignSessions)) setCampaignSessions(p.campaignSessions);
    if (Array.isArray(p.mapRuns)) setMapRuns(p.mapRuns);
    if (p.mapRunPlan && typeof p.mapRunPlan === 'object') setMapRunPlan(p.mapRunPlan);
    if (Array.isArray(p.mapRunPlanPresets)) setMapRunPlanPresets(p.mapRunPlanPresets);
    if (Array.isArray(p.deathLogs)) setDeathLogs(migrateDeathLogs(p.deathLogs));
    if (Array.isArray(p.tradePresets)) setTradePresets(p.tradePresets);
    if (typeof p.selectedBuildId === 'string') setSelectedBuildId(p.selectedBuildId);
    if (typeof p.selectedBloodvial === 'string') setSelectedBloodvial(p.selectedBloodvial as BloodvialId);
    if (typeof p.activeItemText === 'string') setActiveItemText(p.activeItemText);
    if (p.markedModId !== undefined) setMarkedModId(p.markedModId);
    if (Array.isArray(p.allocatedNodes)) setAllocatedNodes(p.allocatedNodes);
    if (p.buildCalc) setBuildCalc(p.buildCalc);
    if (p.officialBuildGuide) setOfficialBuildGuide(p.officialBuildGuide);
    if (Array.isArray(p.savedRegexSlots)) setSavedRegexSlots(p.savedRegexSlots);
    if (Array.isArray(p.launchChecklist)) setLaunchChecklist(p.launchChecklist);
    if (Array.isArray(p.priceAlerts)) setPriceAlerts(p.priceAlerts);
    if (p.pob2State) {
      // React skips the update when the payload is the object already in state, and the flag would then swallow the next edit.
      if (p.pob2State !== pob2StateRef.current) baselineNextRef.current = true;
      setPob2State(p.pob2State);
    }
    if (Array.isArray(p.savedBuilds)) setSavedBuilds(p.savedBuilds);
    if (typeof p.activeSavedBuildId === 'string') setActiveSavedBuildId(p.activeSavedBuildId);
    if (p.displayPrefs && typeof p.displayPrefs === 'object') {
      setDisplayPrefs({ ...DEFAULT_DISPLAY_PREFS, ...p.displayPrefs });
    }
    if (p.cheatNotes && typeof p.cheatNotes === 'object') setCheatNotes(p.cheatNotes);
    if (Array.isArray(p.cheatPins)) setCheatPins(p.cheatPins);
    if (Array.isArray(p.buildProfile)) setBuildProfile(p.buildProfile);
    window.setTimeout(() => {
      hydratingRef.current = false;
    }, 300);
  }, []);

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

  useEffect(() => {
    if (
      !squadToken ||
      !activeDatasetId ||
      !squadUser ||
      hydratingRef.current ||
      isDemoDataActive ||
      isDemoDataActiveRef.current
    ) {
      return;
    }
    setSyncStatus('syncing');
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const payload = snapshotPayload();
          await squadApi.saveDataset(serverUrl, squadToken, activeDatasetId, {
            starterBuild: pob2State.buildName,
            payload: payload as unknown as Record<string, unknown>,
          });
          setSyncStatus('saved');
        } catch {
          setSyncStatus('error');
        }
      })();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [squadToken, activeDatasetId, squadUser, serverUrl, snapshotPayload, pob2State.buildName]);

  const refreshSquadData = useCallback(
    async (url: string, token: string, options?: { reloadDataset?: boolean }) => {
      const reloadDataset = options?.reloadDataset ?? true;
      const [meRes, dsRes, memRes, shRes] = await Promise.all([
        squadApi.me(url, token),
        squadApi.listDatasets(url, token),
        squadApi.listMembers(url, token),
        squadApi.listShared(url, token),
      ]);
      setSquadUser(meRes.user);
      setSquadRoom(memRes.squad ?? meRes.squad ?? null);
      setDatasets(dsRes.datasets);
      setSquadMembers(memRes.members);
      setSharedItems(shRes.items);
      if (reloadDataset && dsRes.datasets.length > 0) {
        const first = dsRes.datasets[0];
        setActiveDatasetId(first.id);
        if (first.payload && Object.keys(first.payload).length > 0) {
          applyDatasetPayload(first.payload as Partial<DatasetPayload>);
        }
      }
      setSyncStatus('saved');
    },
    [applyDatasetPayload],
  );

  useEffect(() => {
    if (!squadToken) return;
    void refreshSquadData(serverUrl, squadToken).catch(() => {
      setSyncStatus('offline');
    });
  }, [squadToken, serverUrl, refreshSquadData]);

  const setServerUrl = useCallback((url: string) => {
    const clean = setSavedServerUrl(url);
    setServerUrlState(clean);
  }, []);

  const loginSquad = useCallback(
    async (username: string, password: string, urlOverride?: string) => {
      const targetUrl = urlOverride ? setSavedServerUrl(urlOverride) : serverUrl;
      if (urlOverride) setServerUrlState(targetUrl);
      const res = await squadApi.login(targetUrl, { username, password });
      window.localStorage.setItem(TOKEN_KEY, res.token);
      setSquadToken(res.token);
      await refreshSquadData(targetUrl, res.token);
      setAuthModalOpen(false);
      pushToast('jade', `로그인 완료 · ${res.user.displayName}`, '개인 데이터셋을 서버에서 불러왔습니다.');
    },
    [serverUrl, refreshSquadData, pushToast],
  );

  const registerSquad = useCallback(
    async (payload: {
      username: string;
      displayName: string;
      password: string;
      inviteCode: string;
      starterBuild: string;
      serverUrlOverride?: string;
    }) => {
      const targetUrl = payload.serverUrlOverride ? setSavedServerUrl(payload.serverUrlOverride) : serverUrl;
      if (payload.serverUrlOverride) setServerUrlState(targetUrl);
      const res = await squadApi.register(targetUrl, payload);
      window.localStorage.setItem(TOKEN_KEY, res.token);
      setSquadToken(res.token);
      await squadApi.saveDataset(targetUrl, res.token, res.defaultDatasetId, {
        name: '1호기 스타터',
        starterBuild: payload.starterBuild,
        payload: snapshotPayload() as unknown as Record<string, unknown>,
      });
      await refreshSquadData(targetUrl, res.token);
      setAuthModalOpen(false);
      pushToast('jade', `계정 생성 완료 · ${res.user.displayName}`, '파티 서버에 개인 데이터셋이 생성되었습니다.');
    },
    [serverUrl, snapshotPayload, refreshSquadData, pushToast],
  );

  const logoutSquad = useCallback(async () => {
    if (squadToken) {
      await squadApi.logout(serverUrl, squadToken).catch(() => {});
    }
    window.localStorage.removeItem(TOKEN_KEY);
    setSquadToken('');
    setSquadUser(null);
    setSquadRoom(null);
    setDatasets([]);
    setActiveDatasetId('');
    setSyncStatus('offline');
    pushToast('gold', '로그아웃 완료', '로컬 오프라인 모드로 전환되었습니다.');
  }, [serverUrl, squadToken, pushToast]);

  const createSquadRoom = useCallback(
    async (name: string, maxMembers?: number, customInviteCode?: string) => {
      if (!squadToken) {
        setAuthModalOpen(true);
        pushToast('gold', '로그인 필요', '새 파티 방을 만들려면 먼저 동기화 서버에 로그인해 주세요.');
        return null;
      }
      const res = await squadApi.createSquadRoom(serverUrl, squadToken, {
        name,
        maxMembers,
        inviteCode: customInviteCode,
      });
      await refreshSquadData(serverUrl, squadToken, { reloadDataset: false });
      await writeClipboard(res.squad.inviteCode).catch(() => false);
      pushToast(
        'jade',
        `파티 방 생성 완료 · ${res.squad.name}`,
        `새 초대코드(${res.squad.inviteCode})가 클립보드에 복사되었습니다.`,
      );
      return res.squad;
    },
    [squadToken, serverUrl, refreshSquadData, pushToast],
  );

  const syncSquadProgressFromClient = useCallback(async () => {
    if (!squadToken || !squadUser) {
      setAuthModalOpen(true);
      pushToast('gold', '로그인 필요', '파티원에게 진행 상황을 동기화하려면 먼저 서버에 로그인하세요.');
      return null;
    }
    const zoneLower = currentZone.trim().toLowerCase();
    const matchedStep = INITIAL_CAMPAIGN_STEPS.find(
      (s) =>
        zoneLower &&
        (s.zoneKo.toLowerCase() === zoneLower ||
          s.zoneEn.toLowerCase() === zoneLower ||
          zoneLower.includes(s.zoneKo.toLowerCase()) ||
          zoneLower.includes(s.zoneEn.toLowerCase())),
    );
    const actMatch = currentZone.match(/(?:Act\s*|(\d)\s*막)(\d)?/i);
    const inferredAct =
      matchedStep?.act ??
      (actMatch ? Math.max(1, Math.min(6, Number(actMatch[1] || actMatch[2] || squadUser.currentAct))) : squadUser.currentAct);
    const nextLevel = Math.max(1, Math.min(100, Math.round(characterLevel || pob2State.level || squadUser.currentLevel)));
    const nextBuild = (pob2State.buildName || squadUser.starterBuild).slice(0, 60);
    const res = await squadApi.updateProfile(serverUrl, squadToken, {
      starterBuild: nextBuild,
      currentAct: inferredAct,
      currentLevel: nextLevel,
    });
    setSquadUser(res.user);
    setSquadMembers((prev) => prev.map((m) => (m.id === res.user.id ? res.user : m)));
    pushToast(
      'jade',
      '진행 현황 동기화 완료',
      `${res.user.currentAct}막 · ${res.user.currentLevel}Lv · ${currentZone}`,
    );
    return res.user;
  }, [squadToken, squadUser, currentZone, characterLevel, pob2State.level, pob2State.buildName, serverUrl, pushToast]);

  const joinSquadRoom = useCallback(
    async (inviteCodeInput: string) => {
      if (!squadToken) {
        setAuthModalOpen(true);
        pushToast('gold', '로그인 필요', '다른 파티 방에 합류하려면 먼저 동기화 서버에 로그인해 주세요.');
        return null;
      }
      const res = await squadApi.joinSquadRoom(serverUrl, squadToken, inviteCodeInput.trim());
      await refreshSquadData(serverUrl, squadToken, { reloadDataset: false });
      pushToast('jade', `파티 합류 완료 · ${res.squad.name}`, `현재 파티원 ${res.squad.memberCount}명과 연결되었습니다.`);
      return res.squad;
    },
    [squadToken, serverUrl, refreshSquadData, pushToast],
  );

  const createPublicShortLink = useCallback(
    async (
      kind: PublicShareRecord['kind'],
      title: string,
      subtitle: string,
      payload: Record<string, unknown>,
    ): Promise<string | null> => {
      const targetBase = serverUrl.replace(/\/+$/, '');
      try {
        const res = await squadApi.createPublicShare(
          targetBase,
          {
            kind,
            title,
            subtitle,
            authorName: squadUser?.displayName,
            payload,
          },
          squadToken || undefined,
        );
        const fullUrl = `${targetBase}${res.path}`;
        await writeClipboard(fullUrl);
        pushToast('jade', '단축 공유 링크 복사 완료', `${fullUrl} (비로그인으로도 바로 열람 가능)`);
        return fullUrl;
      } catch (err) {
        pushToast(
          'crimson',
          '단축 공유 링크 생성 실패',
          `${err instanceof Error ? err.message : '공유 서버에 연결할 수 없습니다.'} (연동된 서버: ${targetBase})`,
        );
        return null;
      }
    },
    [serverUrl, squadUser?.displayName, squadToken, pushToast],
  );

  const dismissPublicShare = useCallback(() => {
    setActivePublicShare(null);
  }, []);

  const switchDataset = useCallback(
    (dsId: string) => {
      const found = datasets.find((d) => d.id === dsId);
      if (!found) return;
      setActiveDatasetId(found.id);
      if (found.payload && Object.keys(found.payload).length > 0) {
        applyDatasetPayload(found.payload as Partial<DatasetPayload>);
      }
      pushToast('gold', `데이터셋 전환 · ${found.name}`, '저장된 개인 설정을 불러왔습니다.');
    },
    [datasets, applyDatasetPayload, pushToast],
  );

  const createNewDataset = useCallback(
    async (name: string) => {
      if (!squadToken) {
        pushToast('gold', '로그인 필요', '개인 데이터셋을 여러 개 저장하려면 먼저 파티 서버에 로그인하세요.');
        setAuthModalOpen(true);
        return;
      }
      const res = await squadApi.createDataset(serverUrl, squadToken, {
        name,
        starterBuild: pob2State.buildName,
        payload: snapshotPayload() as unknown as Record<string, unknown>,
      });
      setDatasets((prev) => [res.dataset, ...prev]);
      setActiveDatasetId(res.dataset.id);
      pushToast('jade', `새 데이터셋 생성 · ${res.dataset.name}`, '현재 상태가 새 데이터셋으로 저장되었습니다.');
    },
    [squadToken, serverUrl, pob2State.buildName, snapshotPayload, pushToast],
  );

  const publishSharedItem = useCallback(
    async (kind: SquadSharedItem['kind'], title: string, subtitle: string, payload: Record<string, unknown>) => {
      if (!squadToken || !squadUser) {
        const localItem: SquadSharedItem = {
          id: `sh-local-${Date.now()}`,
          authorId: 'local',
          authorName: '나 (로컬)',
          kind,
          title,
          subtitle,
          payload,
          createdAt: new Date().toISOString(),
        };
        setSharedItems((prev) => [localItem, ...prev]);
        pushToast('gold', '로컬 공유 보드에 등록됨', '파티 서버에 로그인하면 같은 파티 방 멤버 전체와 동기화됩니다.');
        return;
      }
      const res = await squadApi.publishShared(serverUrl, squadToken, { kind, title, subtitle, payload });
      setSharedItems((prev) => [res.item, ...prev]);
      pushToast('jade', '파티 공유 보드 등록 완료', `${title} 항목을 파티원들과 공유했습니다.`);
    },
    [squadToken, squadUser, serverUrl, pushToast],
  );

  /** Returns false when the item was refused and nothing was applied. */
  const importSharedItem = useCallback(
    (item: SquadSharedItem): false | void => {
      if (item.kind === 'poi') {
        const act = (Number(item.payload.act) === 6 ? 6 : 5) as 5 | 6;
        const zoneKo = String(item.payload.zoneKo ?? item.title);
        const note = String(item.payload.note ?? item.subtitle);
        setCampaignSteps((prev) => [
          ...prev,
          {
            id: `poi-sh-${Date.now()}`,
            act,
            zoneEn: zoneKo,
            zoneKo,
            rewardType: 'conquest',
            rewardBadge: '파티 공유',
            titleKo: item.title,
            titleEn: item.title,
            detailKo: item.subtitle,
            detailEn: item.subtitle,
            completed: false,
            userNote: `${item.authorName} 공유: ${note}`,
          },
        ]);
        pushToast('jade', '파티 공략 메모 가져오기 완료', `${act}막 체크리스트에 추가했습니다.`);
      } else if (item.kind === 'regex') {
        const slot: SavedRegexSlot = {
          id: `slot-${Date.now()}`,
          nameKo: String(item.payload.nameKo ?? item.title),
          mode: (item.payload.mode as SavedRegexSlot['mode']) ?? 'waystone',
          clientLang: (item.payload.clientLang as 'ko' | 'en') ?? 'ko',
          regex: String(item.payload.regex ?? ''),
        };
        if (slot.regex) {
          setSavedRegexSlots((prev) => [slot, ...prev]);
          pushToast('jade', '파티 정규식 퀵슬롯 저장', slot.nameKo);
        }
      } else if (item.kind === 'snapshot') {
        const sharedPob = item.payload.pob2State;
        if (isCompleteBuildState(sharedPob)) {
          if (!storeSelfRef.current?.createBlankBuildInVault(sharedPob.buildName, sharedPob)) return false;
        } else if (Array.isArray(item.payload.allocatedNodes)) {
          setAllocatedNodes(item.payload.allocatedNodes as string[]);
          if (item.payload.buildCalc) {
            setBuildCalc(item.payload.buildCalc as BuildCalculatorState);
          }
        } else {
          pushToast('gold', '불러올 수 없는 스냅샷', '완전한 빌드 데이터가 필요합니다.');
          return false;
        }
        pushToast('jade', '파티원 빌드 스냅샷 불러오기 완료', item.title);
      } else if (item.kind === 'build' && item.payload.guide) {
        setOfficialBuildGuide(item.payload.guide as OfficialBuildGuide);
        pushToast('jade', '공식 .build 한글 가이드 적용 완료', item.title);
      } else if (item.kind === 'cheat') {
        const sheet = CHEAT_SHEETS.find((entry) => entry.id === item.payload.sheetId);
        const note = String(item.payload.note ?? '').trim();
        if (!sheet || !note) {
          pushToast('crimson', '치트시트 메모를 가져오지 못했습니다', '이 버전에 없는 콘텐츠이거나 메모가 비어 있습니다.');
          return false;
        }
        const line = `${item.authorName} 공유: ${note.slice(0, SHARED_CHEAT_NOTE_MAX)}`;
        const existing = cheatNotes[sheet.id] ?? '';
        if (`\n${existing}\n`.includes(`\n${line}\n`)) {
          pushToast('gold', '이미 가져온 메모입니다', `${sheet.nameKo} 메모에 같은 내용이 있습니다.`);
          return;
        }
        if (existing.length + line.length + 1 > CHEAT_NOTE_MAX) {
          pushToast('crimson', '치트시트 메모가 가득 찼습니다', `${sheet.nameKo} 메모를 정리한 뒤 다시 가져오세요.`);
          return false;
        }
        setCheatNotes((prev) => ({ ...prev, [sheet.id]: prev[sheet.id] ? `${prev[sheet.id]}\n${line}` : line }));
        pushToast('jade', '파티 치트시트 메모 가져오기 완료', `${sheet.nameKo} 메모에 추가했습니다.`);
      }
    },
    [pushToast, cheatNotes],
  );

  const refreshMarketRates = useCallback(
    async (leagueOverride?: string, { silent = false, expanded = false } = {}) => {
      const targetLeague = leagueOverride ?? selectedLeague;
      if (targetLeague !== selectedLeague) {
        setSelectedLeague(targetLeague);
        setMarketRates({ ...FALLBACK_MARKET, league: targetLeague });
      }
      const requestSeq = ++marketRequestSeqRef.current;
      if (expanded) expandedMarketLeague.current = targetLeague;
      else if (targetLeague !== selectedLeague) expandedMarketLeague.current = null;
      const includeExtras = expandedMarketLeague.current === targetLeague;

      const direct = isTauriRuntime()
        ? await fetchStandaloneDesktopMarketRates(targetLeague, FALLBACK_MARKET, { force: !expanded, expanded: includeExtras })
        : null;
      if (requestSeq !== marketRequestSeqRef.current) return;
      if (direct?.isLive) {
        setMarketRates(direct);
        if (!silent) pushToast('jade', `실시간 시세 갱신 완료 (${direct.league})`, direct.source);
        return;
      }

      let data: MarketRatesPayload;
      try {
        const serverRates = await squadApi.marketRates(serverUrl, targetLeague, includeExtras);
        data = !serverRates.isLive && direct?.awaitingQuotes ? direct : serverRates;
      } catch {
        if (requestSeq !== marketRequestSeqRef.current) return;
        if (!direct?.awaitingQuotes) {
          setMarketRates((prev) => ({
            ...(prev.league === targetLeague && !prev.awaitingQuotes ? prev : FALLBACK_MARKET),
            league: targetLeague,
            isLive: false,
            source: `오프라인 참고 스냅샷 (${targetLeague} · 외부 시세 API 미응답)`,
          }));
          if (!silent) pushToast('gold', '오프라인 참고 스냅샷 유지', `${targetLeague} · 외부 시세 API 미응답`);
          return;
        }
        data = direct;
      }
      if (requestSeq !== marketRequestSeqRef.current) return;
      setMarketRates(data);
      const status = data.isLive ? '이코노미 시세 갱신 완료' : data.awaitingQuotes ? '공개 시세 집계 대기' : '참고 스냅샷 표시 중';
      if (!silent) pushToast(data.isLive ? 'jade' : 'gold', `${status} (${data.league})`, data.source);
    },
    [serverUrl, selectedLeague, pushToast],
  );

  // Silently discover active PoE 2 leagues on startup (desktop direct or self-hosted server).
  useEffect(() => {
    let cancelled = false;
    const loadLeagues = async () => {
      if (isDesktop) {
        const leagues = await fetchStandaloneDesktopLeagues();
        if (!cancelled && leagues.length > 0) {
          setAvailableLeagues(leagues);
        }
        return;
      }
      try {
        const res = await squadApi.marketLeagues(serverUrl);
        if (!cancelled && Array.isArray(res.leagues) && res.leagues.length > 0) {
          setAvailableLeagues(mergeDiscoveredLeagues(res.leagues, DEFAULT_LEAGUE_OPTIONS));
        }
      } catch {
        // Keep built-in defaults when server is offline.
      }
    };
    void loadLeagues();
    return () => {
      cancelled = true;
    };
  }, [isDesktop, serverUrl]);

  // A later manual refresh or league switch owns the visible result.
  useEffect(() => {
    let cancelled = false;
    const requestSeq = marketRequestSeqRef.current;
    if (requestSeq !== 0) return;
    const initialRates = isDesktop
      ? fetchStandaloneDesktopMarketRates(selectedLeague, FALLBACK_MARKET)
      : squadApi.marketRates(serverUrl, selectedLeague);
    void initialRates.then((data) => {
      if (!cancelled && requestSeq === marketRequestSeqRef.current && (data?.isLive || data?.awaitingQuotes)) {
        setMarketRates(data);
      }
    }).catch(() => { /* The offline snapshot is already visible. */ });
    return () => {
      cancelled = true;
    };
  }, [isDesktop, selectedLeague, serverUrl]);

  const addPriceAlert = useCallback(
    (itemId: string, itemNameKo: string, direction: 'below' | 'above', targetEx: number) => {
      if (targetEx <= 0) return;
      setPriceAlerts((prev) => [
        { id: `al-${Date.now()}`, itemId, itemNameKo, direction, targetEx },
        ...prev,
      ]);
      pushToast(
        'jade',
        `목표가 알림 등록 · ${itemNameKo}`,
        `${targetEx} 엑잘 ${direction === 'below' ? '이하 하락 시' : '이상 상승 시'} 강조 표시됩니다.`,
      );
    },
    [pushToast],
  );

  const deletePriceAlert = useCallback((id: string) => {
    setPriceAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  // Routing
  const setActiveView = useCallback((view: ViewId) => {
    setActiveViewState(view);
    setIsCompactHud(view === 'hud');
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('view', view);
      url.searchParams.delete('tab');
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  const toggleCompactHud = useCallback(async () => {
    const next = !isCompactHud;
    setIsCompactHud(next);
    setActiveViewState(next ? 'hud' : 'build');
    await setCompactHudWindow(next);
  }, [isCompactHud]);

  const loadDemoData = useCallback(() => {
    if (!isDemoDataActiveRef.current) {
      demoBackupRef.current = {
        commanders,
        ledger,
        fortressGoldReserve,
        activeItemText,
        markedModId,
        campaignSteps, campaignSessions, mapRunPlan, mapRunPlanPresets,
        mapRuns,
        deathLogs,
        watchlist,
        squadMembers,
        sharedItems,
        priceAlerts,
        currentZone,
        zoneEnteredAt,
        sessionDeaths,
      };
    }
    isDemoDataActiveRef.current = true;
    setIsDemoDataActive(true);
    setCommanders(normalizeCommanders(INITIAL_COMMANDERS, Date.now()));
    setLedger(INITIAL_LEDGER);
    setFortressGoldReserve(68400);
    setActiveItemText(SAMPLE_CLIPBOARD_ITEMS[0].text);
    setMarkedModId('mod-5');
    setCampaignSteps(INITIAL_CAMPAIGN_STEPS);
    setCampaignSessions([]);
    setMapRunPlanPresets([]);
    setMapRunPlan({id:'next-run',name:'다음 회차',costs:[],strategyTags:[],note:'',updatedAt:''});
    setMapRuns(INITIAL_MAP_RUNS);
    setDeathLogs(migrateDeathLogs(INITIAL_DEATH_LOGS));
    setWatchlist(INITIAL_TRADE_WATCHLIST);
    if (!squadUser) {
      setSquadMembers(DEMO_SQUAD_MEMBERS);
      setSharedItems(DEMO_SHARED_ITEMS);
    }
    setPriceAlerts(INITIAL_PRICE_ALERTS);
    setCurrentZone('오리아스 사원 구역');
    setZoneEnteredAt(Date.now() - 142_000);
    pushToast(
      'gold',
      '예시 데이터 불러옴 (저장 일시 중지)',
      '기존 진행도는 보관되며 예시 데이터는 저장되지 않습니다. [체험]에서 언제든 원래 상태로 복원할 수 있습니다.',
    );
  }, [
    commanders,
    ledger,
    fortressGoldReserve,
    activeItemText,
    markedModId,
    campaignSteps, campaignSessions, mapRunPlan, mapRunPlanPresets,
    mapRuns,
    deathLogs,
    watchlist,
    squadMembers,
    sharedItems,
    priceAlerts,
    currentZone,
    zoneEnteredAt,
    sessionDeaths,
    squadUser,
    pushToast,
  ]);

  const clearDemoData = useCallback(() => {
    const backup = demoBackupRef.current;
    demoBackupRef.current = null;
    isDemoDataActiveRef.current = false;
    setIsDemoDataActive(false);

    if (backup) {
      setCommanders(normalizeCommanders(backup.commanders, Date.now()));
      setLedger(backup.ledger);
      setFortressGoldReserve(backup.fortressGoldReserve);
      setActiveItemText(backup.activeItemText);
      setMarkedModId(backup.markedModId);
      setCampaignSteps(backup.campaignSteps);
      setCampaignSessions(backup.campaignSessions);
      setMapRunPlan(backup.mapRunPlan);
      setMapRunPlanPresets(backup.mapRunPlanPresets);
      setMapRuns(backup.mapRuns);
      setDeathLogs(backup.deathLogs);
      setWatchlist(backup.watchlist);
      if (!squadUser) {
        setSquadMembers(backup.squadMembers);
        setSharedItems(backup.sharedItems);
      }
      setPriceAlerts(backup.priceAlerts);
      if (!logWatchActive) {
        setCurrentZone(backup.currentZone);
        setZoneEnteredAt(backup.zoneEnteredAt);
      }
      setSessionDeaths(backup.sessionDeaths);
      pushToast('jade', '예시 데이터 종료 · 기존 진행도 복원', '체험 전 저장되어 있던 상태로 복원했습니다.');
      return;
    }

    setCommanders(createCleanCommanders());
    setLedger([]);
    setFortressGoldReserve(0);
    setActiveItemText('');
    setMarkedModId(null);
    setCampaignSteps(createCleanCampaignSteps());
    setMapRuns([]);
    setDeathLogs([]);
    setWatchlist([]);
    if (!squadUser) {
      setSquadMembers([]);
      setSharedItems([]);
    }
    setPriceAlerts([]);
    if (!logWatchActive) {
      setCurrentZone('로그 감시 대기 중');
      setZoneEnteredAt(Date.now());
    }
    setSessionDeaths(0);
    pushToast('jade', '예시 데이터 초기화 완료', '모든 체험용 가상 기록을 비웠습니다.');
  }, [squadUser, logWatchActive, pushToast]);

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

  const ingestLogLine = useCallback(
    (rawLine: string) => {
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
          marketRatesRef.current,
        );
        setTradeLedger((prev) => [entry, ...prev].slice(0, 200));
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
            level: characterLevelRef.current,
            defence: defenceRef.current ?? undefined,
          },
          ...prev,
        ]);
        pushToast('crimson', '사망 로그 감지', `${deathZone} · 사망 분석 탭에서 피해 속성을 분류하세요.`);
        return;
      }

      if (evt.type === 'zone_enter' && evt.zone && !evt.generatedArea) {
        const owner = { character: logCharacterRef.current, league: selectedLeagueRef.current };
        if (isCampaignSessionEventDuplicate(campaignSessionsRef.current, evt, owner)) return;
        if (evt.loggedAt != null && observedZoneEntry.current && evt.loggedAt < observedZoneEntry.current.at) return;
        const nextSessions = appendCampaignSessionEvent(campaignSessionsRef.current, evt, owner);
        campaignSessionsRef.current = nextSessions;
        setCampaignSessions(nextSessions);
        const arrival = evt.loggedAt ?? Date.now();
        const previousEntry = observedZoneEntry.current;
        observedZoneEntry.current = { at: arrival, timestamp: evt.timestamp.slice(0, 5) };
        const elapsed = previousEntry && arrival >= previousEntry.at ? Math.floor((arrival - previousEntry.at) / 1000) : null;
        const prevZone = currentZoneRef.current;
        const wasHideout = isInHideoutRef.current;
        if (evt.isMap && pendingMapPlanRef.current === null) {
          pendingMapPlanRef.current = structuredClone(mapRunPlanRef.current);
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
            const enteredPlan = pendingMapPlanRef.current ?? mapRunPlanRef.current;
            for (const deathId of zoneDeathIds) deathRunIdsRef.current.set(deathId, runId);
            if (zoneDeathIds.length > 0) {
              const stamped = new Set(zoneDeathIds);
              setDeathLogs((prev) => prev.map((log) => (stamped.has(log.id) && !log.runId ? { ...log, runId } : log)));
            }
            setSessionRunIds((prev) => [...prev, runId]);
            const activeSession = campaignSessionsRef.current.at(-1);
            setMapRuns((prev) => [{
              ...run,
              sessionId: activeSession?.id,
              character: logCharacterRef.current,
              league: selectedLeagueRef.current,
              endedAt: new Date(arrival).toISOString(),
              costs: structuredClone(enteredPlan.costs),
              loot: [],
              strategyTags: [...enteredPlan.strategyTags],
              note: enteredPlan.note,
            }, ...prev]);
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
          setCheatSheetIdState(zoneSheet.id);
          setCheatOpenSeq((seq) => seq + 1);
          const dangers = topDangers(zoneSheet, 2, buildProfileRef.current);
          pushToast(
            'gold',
            `${zoneSheet.nameKo} 치트시트 준비됨`,
            dangers.length > 0 ? `먼저 볼 위험: ${dangers.map((d) => d.nameKo).join(', ')}` : zoneSheet.summaryKo,
          );
        }

        if (evt.isHideout) {
          const readyList = commandersRef.current.filter((c) => c.status === 'ready_to_claim');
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
    [pushToast],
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
    void detectBuildPlannerDir(saved.buildPlannerDir).then(dir => {
      if (active && buildPlannerDirRef.current === initialDir) void setBuildPlannerDir(dir ?? '');
    });
    return () => { active = false; };
  }, [isDesktop, saved.buildPlannerDir, setBuildPlannerDir]);

  // Desktop startup: auto-detect Client.txt and subscribe to its read-only events.
  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    let unsub: (() => void) | null = null;
    void (async () => {
      // Prefer user-saved log path while the file exists.
      let watching = saved.clientLogPath ? (await startLogWatcher(saved.clientLogPath)).ok : false;
      if (cancelled) return;
      if (!watching) {
        const detectedLog = await detectClientLogPath();
        if (cancelled) return;
        if (detectedLog) {
          setClientLogPath(detectedLog);
          watching = (await startLogWatcher(detectedLog)).ok;
          if (cancelled) return;
        }
      }
      if (watching) setLogWatchActive(true);
      const off = await subscribeLogEvents(ingestLogLine);
      if (cancelled) off();
      else unsub = off;
    })();
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [isDesktop, ingestLogLine, saved.clientLogPath]);

  const selectedBuild = useMemo(
    () => BUILD_REFORGE_PRESETS.find((b) => b.id === selectedBuildId) ?? BUILD_REFORGE_PRESETS[0],
    [selectedBuildId],
  );
  const parsedItem = useMemo(() => parsePoe2ItemText(activeItemText, selectedBuild), [activeItemText, selectedBuild]);
  const reforgeEval = useMemo(
    () => (parsedItem ? evaluateReforge(parsedItem, markedModId, selectedBuild, selectedBloodvial) : null),
    [parsedItem, markedModId, selectedBuild, selectedBloodvial],
  );
  const buildCalcResult = useMemo(
    () => calculateBuildStats(buildCalc, allocatedNodes),
    [buildCalc, allocatedNodes],
  );

  useEffect(() => {
    let mounted = true;
    const calculationVersion = calculationVersionForPatchMode(pob2State.patchMode, pob2State.treeVersion);
    void loadFullPob2Bundle(calculationVersion)
      .then((bundle) => {
        if (!mounted) return;
        setPob2Bundles((prev) => (prev[calculationVersion] === bundle ? prev : { ...prev, [calculationVersion]: bundle }));
        setPob2State((prev) => {
          if (prev.allocatedNodeIds.length > 0 || calculationVersionForPatchMode(prev.patchMode, prev.treeVersion) !== calculationVersion) return prev;
          // Only the first-launch example owns the sample path and its jewel.
          if (saved.pob2State || prev !== initialPob2State || calculationVersion !== '0_5') {
            if (!prev.patchModeProfiles) return prev;
            const cls = bundle.tree.classes.find(entry => entry.id === prev.classId);
            if (!cls) return prev;
            const ascendancy = cls.ascendancies.find(entry => entry.id === prev.ascendancyId);
            const roots = [cls.startNodeId, ascendancy?.startNodeId].filter((id): id is string => !!id && !!bundle.tree.nodes[id]);
            return roots.length ? { ...prev, allocatedNodeIds: [...new Set(roots)] } : prev;
          }
          const init = buildInitialAllocatedNodesForClass(bundle.tree, prev.classId, prev.ascendancyId);
          const nextJewels = { ...prev.socketedJewels };
          if (init.defaultJewelSocketId && !nextJewels[init.defaultJewelSocketId]) {
            nextJewels[init.defaultJewelSocketId] = 'jewel-timelost-small';
          }
          // The first tree fill is the starting point, so undo must not return to an empty tree.
          baselineNextRef.current = true;
          return {
            ...prev,
            allocatedNodeIds: init.allocatedNodeIds,
            socketedJewels: nextJewels,
          };
        });
      })
      .catch(() => {
        // Silent fallback in non-browser unit tests
      });
    return () => {
      mounted = false;
    };
  }, [pob2State.patchMode, pob2State.treeVersion, initialPob2State, saved]);

  useEffect(() => {
    let mounted = true;
    const versions = new Set([
      ...savedBuilds.map((entry) => calculationVersionForPatchMode(entry.state.patchMode, entry.state.treeVersion)),
      ...(pob2CompareRef
        ? [calculationVersionForPatchMode(pob2CompareRef.state.patchMode, pob2CompareRef.state.treeVersion)]
        : []),
    ]);
    for (const version of versions) {
      if (loadedPob2Bundles[version]) continue;
      void loadFullPob2Bundle(version)
        .then((bundle) => {
          if (mounted) setPob2Bundles((prev) => (prev[version] === bundle ? prev : { ...prev, [version]: bundle }));
        })
        .catch(() => undefined);
    }
    return () => {
      mounted = false;
    };
  }, [loadedPob2Bundles, pob2CompareRef, savedBuilds]);

  // Auto-open a public short share link (`/b/<id>`) when accessed directly in a web browser.
  useEffect(() => {
    if (publicShareLoadedRef.current || typeof window === 'undefined' || !pob2Bundle) return;
    const match = /^\/b\/([A-Za-z0-9_-]{4,32})\/?$/.exec(window.location.pathname);
    if (!match) return;
    publicShareLoadedRef.current = true;
    const shareId = match[1];
    const origin = window.location.origin;
    let cancelled = false;
    void (async () => {
      try {
        const res = await squadApi.getPublicShare(origin, shareId);
        if (cancelled || !res.share) return;
        const share = res.share;
        setActivePublicShare(share);
        if (share.kind === 'build' && typeof share.payload?.code === 'string') {
          const code = share.payload.code.trim();
          const imported = await importUniversalBuildCode(code, pob2Bundle).catch(() => null);
          if (cancelled) return;
          if (imported) {
            baselineNextRef.current = true;
            setPob2State(imported.state);
            setActiveView('build');
            setBuildSubTab('tree');
            pushToast('jade', `공유 빌드 불러오기 · ${share.title}`, `${share.authorName}님의 빌드를 열었습니다.`);
          }
        } else if (share.kind === 'regex' && typeof share.payload?.regex === 'string') {
          const regexStr = share.payload.regex;
          const modeVal = share.payload.mode === 'vendor' || share.payload.mode === 'tablet' || share.payload.mode === 'relic'
            ? share.payload.mode
            : 'waystone';
          const langVal = share.payload.clientLang === 'en' ? 'en' : 'ko';
          setSavedRegexSlots((prev) => {
            if (prev.some((s) => s.regex === regexStr)) return prev;
            return [{ id: `rx-pub-${share.id}`, nameKo: share.title, mode: modeVal, clientLang: langVal, regex: regexStr }, ...prev];
          });
          setActiveView('regex');
          pushToast('jade', `공유 정규식 불러오기 · ${share.title}`, '개인 퀵슬롯 맨 위에 추가했습니다.');
        }
      } catch {
        if (!cancelled) {
          pushToast('crimson', '공유 링크 열기 실패', '존재하지 않거나 만료된 단축 링크입니다.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pob2Bundle, pushToast]);

  const pob2Report = useMemo(
    () =>
      pob2Bundle
        ? calculatePob2Build(pob2Bundle.tree, pob2Bundle.gems, pob2Bundle.socketables, pob2State)
        : null,
    [pob2Bundle, pob2State],
  );

  // Skip initial run, hydration, and initial tree fill when recording edits.
  useEffect(() => {
    const prev = historyBaselineRef.current;
    historyBaselineRef.current = pob2State;
    if (prev === null || prev === pob2State) return;
    if (baselineNextRef.current) {
      baselineNextRef.current = false;
      restoredStateRef.current = null;
      pob2HistoryRef.current = EMPTY_BUILD_HISTORY;
      setPob2HistoryState(EMPTY_BUILD_HISTORY);
      return;
    }
    if (restoredStateRef.current === pob2State) {
      restoredStateRef.current = null;
      return;
    }
    const now = Date.now();
    const recorded = recordBuildChange(pob2HistoryRef.current, prev, pob2State, now);
    pob2HistoryRef.current = recorded;
    setPob2HistoryState(recorded);
  }, [pob2State]);

  const applyHistoryResult = useCallback((result: { history: BuildHistory; state: Pob2BuildState } | null) => {
    if (!result) return false;
    restoredStateRef.current = result.state;
    pob2HistoryRef.current = result.history;
    setPob2HistoryState(result.history);
    setPob2State(result.state);
    return true;
  }, []);

  const undoPob2Build = useCallback(
    () => applyHistoryResult(undoBuildChange(pob2HistoryRef.current, pob2StateRef.current, Date.now())),
    [applyHistoryResult],
  );
  const redoPob2Build = useCallback(
    () => applyHistoryResult(redoBuildChange(pob2HistoryRef.current, pob2StateRef.current, Date.now())),
    [applyHistoryResult],
  );
  const restorePob2History = useCallback(
    (id: string) => applyHistoryResult(restoreBuildHistory(pob2HistoryRef.current, pob2StateRef.current, id, Date.now())),
    [applyHistoryResult],
  );

  const pob2CompareReport = useMemo<Pob2CalcReport | null>(
    () => (pob2CompareRef ? calculatePob2BuildForRuntime(loadedPob2Bundles, pob2CompareRef.state) : null),
    [loadedPob2Bundles, pob2CompareRef],
  );

  const defenceNow = useMemo<DeathDefenceNow | null>(
    () =>
      pob2Report?.calculation.completeDpsAvailable
        ? {
            eleResPct: pob2Report.eleResPct,
            eleResCapPct: pob2Report.maxEleResPct,
            chaosResPct: pob2Report.chaosResPct,
            chaosResCapPct: CHAOS_RES_CAP_PCT,
            physMitigationPct: Math.round(pob2Report.physMitigationPct),
            physMaxHit: pob2Report.physMaxHit,
            eleMaxHit: pob2Report.eleMaxHit,
            life: pob2Report.totalLife,
            es: pob2Report.totalEs,
          }
        : null,
    [pob2Report],
  );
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
    () => analyzeDeaths({ logs: deathLogs, defence: defenceNow, mapRuns, modLabels: DEATH_MOD_LABELS, sheets: CHEAT_SHEETS }),
    [deathLogs, defenceNow, mapRuns],
  );

  const sessionDeathsOnRuns = useMemo(
    () => mapRuns.reduce((sum, run) => (sessionRunIds.includes(run.id) ? sum + run.deaths : sum), 0),
    [mapRuns, sessionRunIds],
  );

  const zoneCheatSheet = useMemo(() => matchCheatSheetForZone(CHEAT_SHEETS, currentZone), [currentZone]);

  const setPob2ClassAndAscendancy = useCallback(
    (classId: string, ascendancyId?: string) => {
      if (!pob2Bundle) {
        setPob2State((prev) => ({ ...prev, classId, ascendancyId: ascendancyId ?? prev.ascendancyId }));
        return;
      }
      const cls = pob2Bundle.tree.classes.find((c) => c.id === classId) ?? pob2Bundle.tree.classes[0];
      const nextAscId =
        ascendancyId && cls.ascendancies.some((a) => a.id === ascendancyId)
          ? ascendancyId
          : cls.ascendancies[0]?.id ?? '';
      if (pob2Bundle.tree.version === '1_0') {
        setPob2State((prev) => selectPassiveClassAscendancy(pob2Bundle.tree, prev, cls.id, nextAscId));
        pushToast('gold', `스타팅 전환 · ${cls.nameKo}`, '공식 시작점만 선택했습니다. 전직 패시브와 스타일은 직접 배정해 주세요.');
        return;
      }
      const init = buildInitialAllocatedNodesForClass(pob2Bundle.tree, cls.id, nextAscId);
      const jewels: Record<string, string> = {};
      if (init.defaultJewelSocketId) {
        jewels[init.defaultJewelSocketId] =
          cls.id === 'Ranger' || cls.id === 'Huntress' || cls.id === 'Shadow' || cls.id === 'Monk'
            ? 'jewel-timelost-large'
            : 'jewel-timelost-small';
      }
      setPob2State((prev) => ({
        ...prev,
        classId: cls.id,
        ascendancyId: nextAscId,
        allocatedNodeIds: init.allocatedNodeIds,
        socketedJewels: jewels,
        weaponSetNodes: { ...normalizeWeaponSetNodes(prev.weaponSetNodes), set1: [], set2: [], set3: [] },
        attributeNodeChoices: {},
        variantOverrides: {},
      }));
      pushToast('gold', `스타팅 전환 · ${cls.nameKo}`, '실제 패시브 트리 시작점과 추천 초기 경로를 적용했습니다.');
    },
    [pob2Bundle, pushToast],
  );

  const allocatePob2PassivePath = useCallback((nodeIds: string[]) => {
    if (!pob2Bundle || nodeIds.length === 0) return;
    const targetNodeId = nodeIds[nodeIds.length - 1];
    setPob2State((prev) => {
      const plan = planPassiveAllocation(pob2Bundle.tree, prev, { scope: 'shared', targetNodeId });
      if (!plan.ok) {
        pushToast('crimson', '패시브 배정 불가', plan.errorKo ?? '합법적인 경로를 찾을 수 없습니다.');
        return prev;
      }
      return plan.nextState;
    });
  }, [pob2Bundle, pushToast]);

  const unallocatePob2PassiveNode = useCallback(
    (nodeId: string) => {
      if (!pob2Bundle) return;
      setPob2State((prev) => {
        const plan = planPassiveUnallocation(pob2Bundle.tree, prev, { scope: 'shared', targetNodeId: nodeId });
        if (!plan.ok) {
          pushToast('crimson', '패시브 해제 불가', plan.errorKo ?? '노드를 해제할 수 없습니다.');
          return prev;
        }
        return plan.nextState;
      });
    },
    [pob2Bundle, pushToast],
  );

  const resetPob2PassiveTree = useCallback(() => {
    if (!pob2Bundle) return;
    setPob2State((prev) => {
      const cls = pob2Bundle.tree.classes.find((c) => c.id === prev.classId);
      const asc = cls?.ascendancies.find((a) => a.id === prev.ascendancyId);
      const startIds = [cls?.startNodeId, asc?.startNodeId].filter((x): x is string => Boolean(x));
      return {
        ...prev,
        allocatedNodeIds: startIds,
        socketedJewels: {},
        weaponSetNodes: { ...normalizeWeaponSetNodes(prev.weaponSetNodes), set1: [], set2: [], set3: [] },
        attributeNodeChoices: {},
        variantOverrides: {},
      };
    });
    pushToast('gold', '패시브 트리 초기화', '시작점 노드만 남기고 모든 패시브 포인트를 반환했습니다.');
  }, [pob2Bundle, pushToast]);

  const socketPob2Jewel = useCallback(
    (socketNodeId: string, jewelId: string | null) => {
      setPob2State((prev) => {
        const nextJewels = { ...prev.socketedJewels };
        if (!jewelId) delete nextJewels[socketNodeId];
        else nextJewels[socketNodeId] = jewelId;
        return { ...prev, socketedJewels: nextJewels };
      });
      pushToast('jade', jewelId ? '주얼 장착 완료' : '주얼 해제 완료', '트리 반경 효과와 DPS/EHP에 즉시 반영되었습니다.');
    },
    [pushToast],
  );

  const updatePob2SkillSetup = useCallback((setupId: string, patch: Partial<SkillLinkSetup>) => {
    setPob2State((prev) => ({
      ...prev,
      skills: prev.skills.map((s) => (s.id === setupId ? { ...s, ...patch } : s)),
    }));
  }, []);

  const addPob2SkillSetup = useCallback(
    (activeSkillId: string, extra?: Partial<SkillLinkSetup>) => {
      const sk = pob2Bundle?.gems.activeSkills.find((g) => g.id === activeSkillId);
      const newId = `sk-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const newSetup: SkillLinkSetup = {
        id: newId,
        nameKo: sk ? `${sk.nameKo} 세팅` : '새 스킬 세팅',
        activeSkillId,
        gemLevel: 20,
        quality: 0,
        linkSockets: sk?.spiritCost ? 3 : 5,
        supportIds: sk?.spiritCost ? [] : ['SupportElementalFocusPlayer', 'SupportControlledDestructionPlayer'],
        enabled: true,
        ...extra,
      };
      setPob2State((prev) => {
        const setup = extra?.grantedBySlot === 'weapon' || extra?.grantedBySlot === 'offhand'
          ? { ...newSetup, grantedWeaponSet: extra.grantedWeaponSet ?? prev.activeWeaponSet ?? 1 }
          : newSetup;
        return {
          ...prev,
          skills: [...prev.skills, setup],
          activeSkillSetupId: sk?.spiritCost && !extra?.grantedBySlot ? prev.activeSkillSetupId : newId,
        };
      });
      pushToast('jade', `스킬 추가 · ${newSetup.nameKo}`, '링크 확장과 보조 젬을 자유롭게 구성하세요.');
    },
    [pob2Bundle, pushToast],
  );

  const duplicatePob2SkillSetup = useCallback(
    (setupId: string) => {
      setPob2State((prev) => {
        const src = prev.skills.find((s) => s.id === setupId);
        if (!src) return prev;
        const copyId = `sk-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const copy: SkillLinkSetup = {
          ...structuredClone(src),
          id: copyId,
          nameKo: `${src.nameKo} (복사)`,
        };
        const idx = prev.skills.findIndex((s) => s.id === setupId);
        const nextSkills = [...prev.skills];
        nextSkills.splice(idx + 1, 0, copy);
        return { ...prev, skills: nextSkills, activeSkillSetupId: copyId };
      });
      pushToast('gold', '스킬 그룹 복제 완료', '복제된 스킬 그룹이 선택되었습니다.');
    },
    [pushToast],
  );

  const reorderPob2SkillSetup = useCallback((setupId: string, direction: 'up' | 'down') => {
    setPob2State((prev) => {
      const idx = prev.skills.findIndex((s) => s.id === setupId);
      if (idx < 0) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prev.skills.length) return prev;
      const next = [...prev.skills];
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);
      return { ...prev, skills: next };
    });
  }, []);

  const deletePob2SkillSetup = useCallback((setupId: string) => {
    setPob2State((prev) => {
      if (prev.skills.length <= 1) return prev;
      const next = prev.skills.filter((s) => s.id !== setupId);
      return {
        ...prev,
        skills: next,
        activeSkillSetupId: prev.activeSkillSetupId === setupId ? next[0].id : prev.activeSkillSetupId,
      };
    });
  }, []);

  const setPob2ActiveWeaponSet = useCallback((setNum: ActiveGearSet) => {
    setPob2State((prev) => {
      if (setNum === 3) return hasThirdWeaponSet(prev) ? { ...prev, activeWeaponSet: 3, weaponSet3: prev.weaponSet3 ?? emptyThirdWeaponSet() } : prev;
      if (setNum === 2) {
        return {
          ...prev,
          activeWeaponSet: 2,
          weaponSet3: prev.weaponSet3 ? structuredClone(prev.weaponSet3) : undefined,
          weaponSet2: prev.weaponSet2 ?? createWeaponSet2FromGear(prev.gear),
        };
      }
      return { ...prev, activeWeaponSet: 1 };
    });
  }, []);

  const updatePob2GearSlot = useCallback((slotId: GearSlotId, patch: Partial<EquippedGearSlot>) => {
    setPob2State((prev) => {
      const slot = gearInWeaponSet(prev, activeGearSet(prev))[slotId];
      return equipActiveSlot(prev, slotId, { ...slot, ...patch });
    });
  }, []);

  const socketPob2GearRune = useCallback(
    (slotId: GearSlotId, socketIdx: number, runeId: string) => {
      const curState = pob2StateRef.current;
      const curSlot = gearInWeaponSet(curState, activeGearSet(curState))[slotId];
      const rune = runeId && pob2Bundle
        ? pob2Bundle.socketables.socketables.find((entry) => entry.id === runeId)
        : undefined;
      if (runeId && pob2Bundle) {
        if (!rune || !isSocketableCompatibleWithSlot(rune, curSlot)) {
          pushToast('crimson', '소켓 호환 불가', `${curSlot.slotKo} 부위에 장착할 수 없는 룬/영혼 핵입니다.`);
          return;
        }
        const activeGear = gearInWeaponSet(curState, activeGearSet(curState));
        const equippedIds = Object.values(activeGear).flatMap((entry) => entry.socketedIds);
        if (!isSocketableLimitCompatible(
          rune,
          equippedIds,
          pob2Bundle.socketables.socketables,
          curSlot.socketedIds[socketIdx],
        )) {
          pushToast('crimson', '소켓 장착 한도 초과', rune.limit ?? '동일 제한 그룹의 장착 한도를 초과했습니다.');
          return;
        }
      }
      setPob2State((prev) => {
        const slot = gearInWeaponSet(prev, activeGearSet(prev))[slotId];
        if (socketIdx < 0 || socketIdx >= slot.maxSockets) return prev;
        const nextSockets = [...slot.socketedIds];
        while (nextSockets.length < slot.maxSockets) nextSockets.push('');
        nextSockets[socketIdx] = runeId;
        return equipActiveSlot(prev, slotId, { ...slot, socketedIds: nextSockets });
      });
      pushToast(
        runeId ? 'jade' : 'gold',
        runeId ? '룬 · 영혼 핵 장착 완료' : '소켓 비우기 완료',
        rune?.calculationAvailable === false
          ? '1.0 원본 장착물과 호환 부위는 확인되었지만 수치 효과는 계산에 적용되지 않습니다.'
          : '장비 스탯과 화력·생존 수치에 즉시 반영되었습니다.',
      );
    },
    [pob2Bundle, pushToast],
  );

  const equipPastedItemToGearSlot = useCallback(
    (slotId: GearSlotId, rawText: string) => {
      const parsed = parsePoe2ItemText(rawText, selectedBuild);
      if (!parsed) {
        pushToast('crimson', '아이템 파싱 실패', '인게임에서 Ctrl+C로 복사한 PoE 2 아이템 원문을 붙여넣어 주세요.');
        return;
      }
      const nextSlot = createGearSlotFromPastedItem(
        slotId,
        rawText,
        parsed,
        pob2Bundle?.gems.version === '1_0' ? pob2Bundle.gems.releaseWeaponClasses : undefined,
      );
      setPob2State((prev) => {
        return equipActiveSlot(prev, slotId, nextSlot);
      });
      pushToast('jade', `${parsed.name} 장착 완료`, `장비에서 읽은 문구 ${nextSlot.modLines.length}줄을 저장했습니다.`);
    },
    [selectedBuild, pob2Bundle, pushToast],
  );

  const updatePob2Flask = useCallback((flaskId: string, patch: Partial<Pob2FlaskSlot>) => {
    setPob2State((prev) => {
      const base = prev.flasks ?? createDefaultFlasks();
      return {
        ...prev,
        flasks: base.map((fl) => (fl.id === flaskId ? { ...fl, ...patch } : fl)),
      };
    });
  }, []);

  const updatePob2Charm = useCallback((charmId: string, patch: Partial<Pob2CharmSlot>) => {
    setPob2State((prev) => {
      const base = prev.charms ?? createDefaultCharms(prev.patchMode === '1.0' ? 6 : 3);
      return {
        ...prev,
        charms: base.map((ch) => (ch.id === charmId ? { ...ch, ...patch } : ch)),
      };
    });
  }, []);

  const addPob2StashItem = useCallback(
    (slotId: GearSlotId, item: EquippedGearSlot, sourceKo?: string) => {
      const entry: Pob2StashedItem = {
        id: `st-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        slotId,
        item: structuredClone(item),
        sourceKo,
        savedAt: Date.now(),
      };
      setPob2State((prev) => ({
        ...prev,
        itemStash: [entry, ...(prev.itemStash ?? [])].slice(0, 100),
      }));
      pushToast('jade', `보관함 저장 · ${item.nameKo}`, `${item.slotKo} 보관함에 추가했습니다.`);
    },
    [pushToast],
  );

  const equipPob2StashItem = useCallback(
    (stashId: string) => {
      setPob2State((prev) => {
        const entry = (prev.itemStash ?? []).find((e) => e.id === stashId);
        if (!entry) return prev;
        return equipActiveSlot(prev, entry.slotId, structuredClone(entry.item));
      });
      pushToast('jade', '보관함 장비 장착 완료', 'DPS와 방어 수치가 즉시 재계산되었습니다.');
    },
    [pushToast],
  );

  const deletePob2StashItem = useCallback((stashId: string) => {
    setPob2State((prev) => ({
      ...prev,
      itemStash: (prev.itemStash ?? []).filter((e) => e.id !== stashId),
    }));
  }, []);

  const savePob2GearSet = useCallback(
    (nameKo: string) => {
      const id = `gset-${Date.now()}`;
      setPob2State((prev) => {
        const newSet: Pob2GearSet = {
          id,
          nameKo: nameKo.trim() || `장비 세트 ${(prev.gearSets?.length ?? 0) + 1}`,
          gear: structuredClone(prev.gear),
          weaponSet3: prev.weaponSet3 ? structuredClone(prev.weaponSet3) : undefined,
          weaponSet2: prev.weaponSet2 ? structuredClone(prev.weaponSet2) : undefined,
          weaponSet2Shared: prev.weaponSet2Shared ? { ...prev.weaponSet2Shared } : undefined,
          flasks: prev.flasks ? structuredClone(prev.flasks) : undefined,
          charms: prev.charms ? structuredClone(prev.charms) : undefined,
        };
        return {
          ...prev,
          gearSets: [...(prev.gearSets ?? []), newSet].slice(-20),
          activeGearSetId: id,
        };
      });
      pushToast('jade', `장비 세트 저장 · ${nameKo}`, '언제든 상단 선택 메뉴에서 이 장비 세트로 전환할 수 있습니다.');
    },
    [pushToast],
  );

  const switchPob2GearSet = useCallback(
    (setId: string) => {
      setPob2State((prev) => restoreGearSetSnapshot(prev, setId));
      pushToast('gold', '장비 세트 전환 완료', '선택한 장비 세트를 적용했습니다.');
    },
    [pushToast],
  );

  const deletePob2GearSet = useCallback((setId: string) => {
    setPob2State((prev) => ({
      ...prev,
      gearSets: (prev.gearSets ?? []).filter((gs) => gs.id !== setId),
      activeGearSetId: prev.activeGearSetId === setId ? undefined : prev.activeGearSetId,
    }));
  }, []);

  const allocatePob2WeaponSetNode = useCallback(
    (setNum: 1 | 2 | 3, nodeId: string) => {
      if (!pob2Bundle) return;
      const scope = setNum === 1 ? 'set1' : setNum === 2 ? 'set2' : 'set3';
      const plan = planPassiveAllocation(pob2Bundle.tree, pob2StateRef.current, {
        scope,
        targetNodeId: nodeId,
        allowSharedPromotion: true,
      });
      if (!plan.ok) {
        pushToast('crimson', '무기 세트 패시브 배정 불가', plan.errorKo ?? '합법적인 경로를 찾을 수 없습니다.');
        return;
      }
      if (plan.added.length === 0 && plan.promotions.length === 0) return;
      setPob2State((prev) => planPassiveAllocation(pob2Bundle.tree, prev, {
        scope,
        targetNodeId: nodeId,
        allowSharedPromotion: true,
      }).nextState);
    },
    [pob2Bundle, pushToast],
  );

  const unallocatePob2WeaponSetNode = useCallback(
    (setNum: 1 | 2 | 3, nodeId: string) => {
      if (!pob2Bundle) return;
      const scope = setNum === 1 ? 'set1' : setNum === 2 ? 'set2' : 'set3';
      setPob2State((prev) => {
        const plan = planPassiveUnallocation(pob2Bundle.tree, prev, {
          scope,
          targetNodeId: nodeId,
        });
        return plan.ok ? plan.nextState : prev;
      });
    },
    [pob2Bundle],
  );

  const clearPob2WeaponSetNodes = useCallback((setNum?: 1 | 2 | 3) => {
    setPob2State((prev) => {
      const cur = normalizeWeaponSetNodes(prev.weaponSetNodes);
      if (setNum === 1) return { ...prev, weaponSetNodes: { ...cur, set1: [] } };
      if (setNum === 2) return { ...prev, weaponSetNodes: { ...cur, set2: [] } };
      if (setNum === 3) return { ...prev, weaponSetNodes: { ...cur, set3: [] } };
      return { ...prev, weaponSetNodes: { ...cur, set1: [], set2: [], set3: [] } };
    });
  }, []);

  const setPob2AnointedNode = useCallback(
    (nodeId: string | null) => {
      setPob2State((prev) => ({ ...prev, anointedNodeId: nodeId }));
      pushToast('jade', nodeId ? '목걸이 성유 부여 완료' : '목걸이 성유 해제', '주요 노드 효과가 즉시 계산에 반영되었습니다.');
    },
    [pushToast],
  );

  const setPobConfigValues = useCallback((values: Record<string, number | boolean | string | null>) => {
    setPob2State((prev) => {
      const next = { ...(prev.pobConfig ?? {}) };
      for (const [key, value] of Object.entries(values)) {
        if (key === '__proto__' || key === 'prototype' || Object.prototype.hasOwnProperty.call(Object.prototype, key)) {
          continue;
        }
        if (value === null || value === '') delete next[key];
        else if (Object.prototype.hasOwnProperty.call(next, key) || Object.keys(next).length < 256) {
          next[key] = value;
        }
      }
      return { ...prev, pobConfig: next };
    });
  }, []);

  const setPob2AttributeNodeChoice = useCallback((nodeIds: string | string[], attr: 'str' | 'dex' | 'int' | null) => {
    const ids = Array.isArray(nodeIds) ? nodeIds : [nodeIds];
    if (ids.length === 0) return;
    setPob2State((prev) => {
      const next = { ...(prev.attributeNodeChoices ?? {}) };
      for (const nodeId of ids) {
        if (attr === null) delete next[nodeId];
        else next[nodeId] = attr;
      }
      return { ...prev, attributeNodeChoices: next };
    });
  }, []);

  const setPob2PassiveVariantChoice = useCallback((parentNodeId: string, effectId: string | null) => {
    if (!pob2Bundle) return;
    const preview = setPassiveVariantChoice(pob2Bundle.tree, pob2StateRef.current, parentNodeId, effectId);
    if (preview.errorKo) {
      pushToast('crimson', '전직 선택 효과 변경 불가', preview.errorKo);
      return;
    }
    if (!preview.changed) return;
    setPob2State((prev) => setPassiveVariantChoice(pob2Bundle.tree, prev, parentNodeId, effectId).nextState);
  }, [pob2Bundle, pushToast]);

  const equipPobItemText = useCallback(
    (slotId: GearSlotId, rawText: string) => {
      const names = pob2Bundle ? socketableNames(pob2Bundle.socketables) : undefined;
      const item = gearSlotFromPobItemText(slotId, rawText, names);
      setPob2State((prev) => {
        const slot = gearInWeaponSet(prev, activeGearSet(prev))[slotId];
        return equipActiveSlot(prev, slotId, { ...item, slotKo: slot.slotKo });
      });
      pushToast('jade', '아이템 장착', `${item.nameKo || item.baseType} 장착 완료. PoB2 정밀 계산에 반영됩니다.`);
    },
    [pob2Bundle, pushToast],
  );

  // Boot the engine only for views that use native build calculations.
  const [aiDrawerOpen, setAiDrawerOpen] = useState<boolean>(false);
  const pobPrecise = usePobPrecise(pob2State, pob2Bundle, aiDrawerOpen || ['build', 'ai', 'shop', 'reforge', 'squad'].includes(activeView));

  const savePob2TreeSpec = useCallback(
    (nameKo: string) => {
      const id = `tspec-${Date.now()}`;
      setPob2State((prev) => {
        const spec: Pob2TreeSpec = {
          id,
          treeVersion: prev.treeVersion ?? pob2Bundle?.tree.version,
          classId: prev.classId, ascendancyId: prev.ascendancyId,
          nameKo: nameKo.trim() || `트리 스펙 ${(prev.treeSpecs?.length ?? 0) + 1}`,
          allocatedNodeIds: [...prev.allocatedNodeIds],
          socketedJewels: { ...prev.socketedJewels },
          weaponSetNodes: prev.weaponSetNodes ? structuredClone(prev.weaponSetNodes) : undefined,
          anointedNodeId: prev.anointedNodeId ?? null,
          ...(prev.attributeNodeChoices ? { attributeNodeChoices: { ...prev.attributeNodeChoices } } : {}),
          ...(prev.variantOverrides ? { variantOverrides: { ...prev.variantOverrides } } : {}),
          ...(prev.jewelItems ? { jewelItems: { ...prev.jewelItems } } : {}),
        };
        return {
          ...prev,
          treeSpecs: [...(prev.treeSpecs ?? []), spec].slice(-20),
          activeTreeSpecId: id,
        };
      });
      pushToast('jade', `트리 스펙 저장 · ${nameKo}`, '트리 전환 메뉴에서 언제든 불러올 수 있습니다.');
    },
    [pushToast, pob2Bundle],
  );

  const switchPob2TreeSpec = useCallback(
    (specId: string) => {
      setPob2State((prev) => {
        const spec = (prev.treeSpecs ?? []).find((s) => s.id === specId);
        if (!spec) return prev;
        const restored: Pob2BuildState = {
          ...prev,
          treeVersion: spec.treeVersion ?? prev.treeVersion,
          patchMode: spec.treeVersion ? (spec.treeVersion === '1_0' ? '1.0' : '0.5') : prev.patchMode,
          classId: spec.classId ?? prev.classId,
          ascendancyId: spec.ascendancyId ?? prev.ascendancyId,
          allocatedNodeIds: [...spec.allocatedNodeIds],
          socketedJewels: { ...spec.socketedJewels },
          weaponSetNodes: spec.weaponSetNodes ? structuredClone(spec.weaponSetNodes) : undefined,
          anointedNodeId: spec.anointedNodeId ?? null,
          // A spec saved before these fields existed leaves the current choices in place.
          attributeNodeChoices: spec.attributeNodeChoices ? { ...spec.attributeNodeChoices } : undefined,
          variantOverrides: spec.variantOverrides ? { ...spec.variantOverrides } : undefined,
          jewelItems: spec.jewelItems ? { ...spec.jewelItems } : undefined,
          activeTreeSpecId: spec.id,
        };
        const restoredBundle = pob2BundleForState(restored);
        return restoredBundle ? normalizePassiveVariantChoices(restoredBundle.tree, restored) : restored;
      });
      pushToast('gold', '트리 스펙 전환 완료', '저장된 패시브 트리와 주얼·성유 구성을 적용했습니다.');
    },
    [pob2BundleForState, pushToast],
  );

  const deletePob2TreeSpec = useCallback((specId: string) => {
    setPob2State((prev) => ({
      ...prev,
      treeSpecs: (prev.treeSpecs ?? []).filter((s) => s.id !== specId),
      activeTreeSpecId: prev.activeTreeSpecId === specId ? undefined : prev.activeTreeSpecId,
    }));
  }, []);

  const togglePob2AtlasNode = useCallback(
    (nodeId: string) => {
      const check = tryToggleAtlasNodeWithDeps(pob2StateRef.current.atlasNodeIds ?? [], nodeId);
      if (!check.changed) {
        if (check.errorKo) {
          pushToast('crimson', '아틀라스 포인트 한도 초과', check.errorKo);
        }
        return;
      }
      setPob2State((prev) => {
        const res = tryToggleAtlasNodeWithDeps(prev.atlasNodeIds ?? [], nodeId);
        if (!res.changed) return prev;
        return { ...prev, atlasNodeIds: res.next };
      });
    },
    [pushToast],
  );

  const resetPob2AtlasTree = useCallback(() => {
    setPob2State((prev) => ({ ...prev, atlasNodeIds: [] }));
    pushToast('gold', '아틀라스 트리 초기화', '모든 아틀라스 포인트를 반환했습니다.');
  }, [pushToast]);

  const exportPob2ShareCode = useCallback(() => encodePob2BuildCode(pob2State), [pob2State]);

  const importPob2ShareCode = useCallback(
    (code: string) => {
      const decoded = decodePob2BuildCode(code);
      if (!isCompleteBuildState(decoded)) {
        pushToast('crimson', '빌드 코드 오류', 'WLP2: 로 시작하는 완전한 빌드 공유 코드를 입력해 주세요.');
        return false;
      }
      const importedBundle = pob2BundleForState(decoded);
      setPob2State(importedBundle ? normalizePassiveVariantChoices(importedBundle.tree, decoded) : decoded);
      pushToast('jade', `빌드 불러오기 완료 · ${decoded.buildName}`, '패시브 트리, 주얼, 장비, 스킬 링크가 모두 복원되었습니다.');
      return true;
    },
    [pob2BundleForState, pushToast],
  );

  const vaultHasRoom = useCallback((needed: number) => {
    if (savedBuildsRef.current.length + needed <= 50) return true;
    pushToast('crimson', '보관함 공간이 부족합니다', '빈 슬롯을 확보하거나 기존 빌드를 선택해 덮어쓸 수 있습니다.');
    return false;
  }, [pushToast]);

  const saveCurrentBuildToVault = useCallback(
    (nameKo: string, tags: string[] = []) => {
      if (!vaultHasRoom(1)) return null;
      const id = crypto.randomUUID();
      const entry: SavedBuildEntry = {
        id,
        nameKo: nameKo.trim() || pob2StateRef.current.buildName,
        tags,
        updatedAt: Date.now(),
        state: structuredClone({ ...pob2StateRef.current, buildName: nameKo.trim() || pob2StateRef.current.buildName }),
      };
      setSavedBuilds((prev) => [entry, ...prev]);
      setActiveSavedBuildId(id);
      pushToast('jade', `빌드 보관함 저장 · ${entry.nameKo}`, '보관함에서 언제든 불러오거나 다른 빌드와 비교할 수 있습니다.');
      return id;
    },
    [pushToast, setSavedBuilds, vaultHasRoom],
  );

  const overwriteSavedBuild = useCallback(
    (buildId: string) => {
      setSavedBuilds((prev) =>
        prev.map((entry) =>
          entry.id === buildId
            ? { ...entry, updatedAt: Date.now(), state: structuredClone(pob2StateRef.current) }
            : entry,
        ),
      );
      pushToast('jade', '보관함 빌드 덮어쓰기 완료', '현재 편집 상태를 저장했습니다.');
    },
    [pushToast],
  );

  const createBlankBuildInVault = useCallback(
    (nameKo?: string, imported?: Pob2BuildState) => {
      // Keep unsaved workstation edits when a guide opens in a separate slot.
      const current = pob2StateRef.current;
      const backup = imported && !savedBuildsRef.current.some((build) =>
        JSON.stringify(build.state) === JSON.stringify(current),
      ) ? {
        id: crypto.randomUUID(), nameKo: current.buildName, tags: ['가져오기 전'],
        updatedAt: Date.now(), state: structuredClone(current),
      } : null;
      if (!vaultHasRoom(backup ? 2 : 1)) return null;
      if (!imported && !pob2Bundle) {
        pushToast('gold', '빌드 데이터 준비 중', '트리를 불러온 뒤 새 빌드를 만들 수 있습니다.');
        return null;
      }
      const fresh = imported ? structuredClone(imported) : createBlankWorkstationBuild(pob2Bundle!.tree, current.classId);
      fresh.buildName = nameKo?.trim() || `새 PoE 2 빌드 ${savedBuildsRef.current.length + 1}`;
      const id = crypto.randomUUID();
      const entry: SavedBuildEntry = {
        id,
        nameKo: fresh.buildName,
        tags: ['신규'],
        updatedAt: Date.now(),
        state: structuredClone(fresh),
      };
      setSavedBuilds((prev) => [entry, ...(backup ? [backup] : []), ...prev]);
      setActiveSavedBuildId(id);
      baselineNextRef.current = true;
      setPob2State(fresh);
      pushToast('gold', `새 빌드 생성 · ${fresh.buildName}`, '보관함에 새 슬롯을 만들고 전환했습니다.');
      return id;
    },
    [pob2Bundle, pushToast, setSavedBuilds, vaultHasRoom],
  );

  const loadSavedBuildFromVault = useCallback(
    (buildId: string) => {
      const found = savedBuildsRef.current.find((b) => b.id === buildId);
      if (!found) return false;
      setActiveSavedBuildId(found.id);
      baselineNextRef.current = true;
      setPob2State(structuredClone(found.state));
      pushToast('gold', `빌드 전환 · ${found.nameKo}`, '보관함에 저장된 빌드를 불러왔습니다.');
      return true;
    },
    [pushToast],
  );

  const duplicateSavedBuildInVault = useCallback(
    (buildId: string) => {
      const found = savedBuildsRef.current.find((b) => b.id === buildId);
      if (!found || !vaultHasRoom(1)) return null;
      const id = crypto.randomUUID();
      const copy: SavedBuildEntry = {
        ...structuredClone(found),
        id,
        nameKo: `${found.nameKo} (복사)`,
        updatedAt: Date.now(),
      };
      setSavedBuilds((prev) => [copy, ...prev]);
      pushToast('jade', `빌드 복제 완료 · ${copy.nameKo}`, '원본은 유지하고 새 사본을 만들었습니다.');
      return id;
    },
    [pushToast, setSavedBuilds, vaultHasRoom],
  );

  const deleteSavedBuildFromVault = useCallback((buildId: string) => {
    setSavedBuilds((prev) => prev.filter((b) => b.id !== buildId));
    setActiveSavedBuildId((prev) => (prev === buildId ? '' : prev));
  }, []);

  const setPob2CompareFromVault = useCallback(
    (buildId: string) => {
      const found = savedBuildsRef.current.find((b) => b.id === buildId);
      if (!found) return false;
      setPob2CompareRefState({ labelKo: `보관함 · ${found.nameKo}`, state: structuredClone(found.state) });
      return true;
    },
    [],
  );

  const updateDisplayPrefs = useCallback((patch: Partial<DisplayPreferences>) => {
    setDisplayPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  const applyBuildPreset = useCallback(
    (presetId: string) => {
      const preset = BUILD_PRESETS.find((p) => p.id === presetId);
      if (!preset) return false;
      if (!pob2Bundle) {
        pushToast('crimson', '프리셋 적용 실패', '트리 데이터를 불러온 뒤 다시 시도해 주세요.');
        return false;
      }
      const resolved = resolveBuildPreset(pob2Bundle.tree, preset);
      if (!resolved.classFound) {
        pushToast('crimson', '프리셋 적용 실패', `트리 데이터에 ${preset.classId} 클래스가 없습니다.`);
        return false;
      }
      const missingCount = resolved.missingPassives.length + resolved.missingAscendancy.length;
      setPob2State(resolved.state);
      setOfficialBuildGuide(structuredClone(preset.guide));
      pushToast(
        'jade',
        `빌드 프리셋 적용 · ${preset.nameKo}`,
        missingCount > 0
          ? `패시브 ${resolved.mainPointCount}점과 전직 ${resolved.ascendancyPointCount}점을 찍었습니다. 1.0 신규 노드 ${missingCount}개는 트리 데이터가 갱신된 뒤 프리셋을 다시 적용하면 찍힙니다.`
          : `패시브 ${resolved.mainPointCount}점, 전직 ${resolved.ascendancyPointCount}점, 장비 10부위, 스킬 ${preset.skills.length}개, 레벨링 가이드를 적용했습니다.`,
      );
      return true;
    },
    [pob2Bundle, pushToast],
  );

  const setPob2CompareFromCode = useCallback(
    (code: string) => {
      const decoded = decodePob2BuildCode(code);
      if (!isCompleteBuildState(decoded)) {
        pushToast('crimson', '비교 대상 지정 실패', '완전한 빌드가 담긴 공유 코드가 아닙니다. 구버전이거나 손상된 코드는 비교할 수 없습니다.');
        return false;
      }
      setPob2CompareRefState({ labelKo: `공유 코드 · ${decoded.buildName}`, state: decoded });
      return true;
    },
    [pushToast],
  );

  const setPob2CompareFromPreset = useCallback(
    (presetId: string) => {
      const preset = BUILD_PRESETS.find((p) => p.id === presetId);
      if (!preset) {
        pushToast('crimson', '비교 대상 지정 실패', '알 수 없는 프리셋입니다.');
        return false;
      }
      if (!pob2Bundle) {
        pushToast('crimson', '비교 대상 지정 실패', '트리 데이터를 불러온 뒤 다시 시도해 주세요.');
        return false;
      }
      const resolved = resolveBuildPreset(pob2Bundle.tree, preset);
      if (!resolved.classFound) {
        pushToast('crimson', '비교 대상 지정 실패', `트리 데이터에 ${preset.classId} 클래스가 없습니다.`);
        return false;
      }
      setPob2CompareRefState({ labelKo: `프리셋 · ${preset.nameKo}`, state: resolved.state });
      return true;
    },
    [pob2Bundle, pushToast],
  );

  const pinPob2CompareFromCurrent = useCallback(() => {
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setPob2CompareRefState({ labelKo: `고정한 현재 빌드 · ${hhmm}`, state: structuredClone(pob2StateRef.current) });
  }, []);

  const setPob2CompareFromProposal = useCallback(
    (proposalId: string) => {
      const proposal = aiProposalsRef.current.find((p) => p.id === proposalId);
      if (!proposal) {
        pushToast('crimson', '비교 대상 지정 실패', '해당 AI 제안을 찾을 수 없습니다.');
        return false;
      }
      if (!pob2Bundle) {
        pushToast('crimson', '비교 대상 지정 실패', '트리 데이터를 불러온 뒤 다시 시도해 주세요.');
        return false;
      }
      const preview = previewProposalOnState(pob2Bundle, pob2StateRef.current, proposal);
      setPob2CompareRefState({
        labelKo: `AI 제안 · ${proposal.titleKo}`,
        state: structuredClone(preview.simulatedState),
        proposalId: proposal.id,
      });
      return true;
    },
    [pob2Bundle, pushToast],
  );

  const clearPob2Compare = useCallback(() => setPob2CompareRefState(null), []);

  const setPob2Notes = useCallback((text: string) => {
    const capped = text.slice(0, BUILD_NOTES_LIMIT);
    setPob2State((prev) => (prev.notes === capped ? prev : { ...prev, notes: capped }));
  }, []);

  const updatePob2Config = useCallback((patch: Pob2BuildConfigPatch) => {
    setPob2State((prev) => {
      const next = mergeBuildConfig(prev.config, patch);
      return sameBuildConfig(prev.config, next) ? prev : { ...prev, config: next };
    });
  }, []);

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
      if (!target) return;
      setLedger((prev) =>
        [
          {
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
    setCampaignSessions((previous) => previous.map(session =>
      session.id === sessionId ? correctCampaignSplit(session, splitId, elapsedSec) : session));
  }, []);

  const updateMapRun = useCallback((runId: string, patch: Partial<MapRunRecord>) => {
    setMapRuns((previous) => previous.map(run => run.id === runId ? { ...run, ...patch, id: run.id } : run));
  }, []);

  const addManualMapRun = useCallback((zone: string) => {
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
    setMapRuns(previous => [run, ...previous]);
    return run.id;
  }, []);

  const deleteMapRun = useCallback((runId: string) => {
    setMapRuns(previous => previous.filter(run => run.id !== runId));
  }, []);

  const addDeathLog = useCallback(
    (damageType: DeathDamageType, mapModNote: string, extra?: { contentId?: string; modIds?: string[] }) => {
      const zone = currentZoneRef.current;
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
          level: characterLevelRef.current,
          defence: defenceRef.current ?? undefined,
        },
        ...prev,
      ]);
      pushToast('crimson', `사망 기록 저장 · ${damageType}`, `${zone} 기록이 취약점 진단에 반영되었습니다.`);
    },
    [pushToast],
  );

  const updateDeathLog = useCallback(
    (id: string, patch: Partial<Pick<DeathLogEntry, 'damageType' | 'contentId' | 'modIds' | 'mapModNote'>>) => {
      setDeathLogs((prev) => prev.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
    },
    [],
  );

  const deleteDeathLog = useCallback((id: string) => {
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
      setMapRuns((prev) => prev.map((run) => (run.id === runId && run.deaths > 0 ? { ...run, deaths: run.deaths - 1 } : run)));
    }
  }, []);

  const saveDeathRegexSlot = useCallback(
    (modIds: string[]) => {
      const selectedIds = modIds.filter((id) => Object.hasOwn(DEATH_MOD_LABELS, id));
      if (selectedIds.length === 0) {
        pushToast('crimson', '제외 정규식을 만들지 못했습니다', '선택한 지도 속성이 정규식 목록에 없습니다.');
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
      if (savedRegexSlots.some((slot) => slot.mode === 'waystone' && slot.regex === built.regex)) {
        pushToast('gold', '이미 저장한 제외 정규식입니다', '정규식 탭 퀵슬롯에 같은 문자열이 있습니다.');
        return built.regex;
      }
      setSavedRegexSlots((prev) => [{ id: `slot-${Date.now()}`, nameKo, mode: 'waystone', clientLang: 'ko', regex: built.regex }, ...prev]);
      pushToast('jade', '제외 정규식 퀵슬롯 저장', `${built.charCount}자 · 정규식 탭 퀵슬롯에서 복사해 창고 검색창에 붙여 넣으세요.`);
      return built.regex;
    },
    [pushToast, savedRegexSlots],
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

  const togglePassiveNode = useCallback((nodeId: string) => {
    if (nodeId === 'n-start') return;
    setAllocatedNodes((prev) => (prev.includes(nodeId) ? prev.filter((id) => id !== nodeId) : [...prev, nodeId]));
  }, []);

  const saveOfficialBuildToDisk = useCallback(
    async (fileName: string, guide: OfficialBuildGuide = officialBuildGuide) => {
      const json = serializeOfficialBuildJson(guide);
      const safeName = fileName.endsWith('.build') ? fileName : `${fileName}.build`;
      if (isDesktop) {
        if (!buildPlannerDir.trim()) {
          pushToast('crimson', 'BuildPlanner 폴더가 비어 있습니다', '우상단 [연동]에서 PoE 2 BuildPlanner 폴더를 지정하세요.');
          return;
        }
        const sep = buildPlannerDir.includes('\\') ? '\\' : '/';
        const fullPath = `${buildPlannerDir.replace(/[\\/]+$/, '')}${sep}${safeName}`;
        const res = await writeBuildFile(fullPath, json);
        if (res.ok) {
          pushToast('jade', '.build 인게임 가이드 저장 완료', `${safeName} · 게임 내 빌드 플래너에 즉시 반영됩니다.`);
          await refreshLocalBuildFiles();
          return;
        }
        pushToast('crimson', '저장 실패', res.error ?? '경로를 확인해 주세요.');
        return;
      }
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName;
      a.click();
      URL.revokeObjectURL(url);
      pushToast('jade', `${safeName} 다운로드 완료`, 'BuildPlanner 폴더에 넣으면 인게임에 자동 표시됩니다.');
    },
    [officialBuildGuide, isDesktop, buildPlannerDir, pushToast, refreshLocalBuildFiles],
  );

  const loadLocalBuildFile = useCallback(
    async (fullPath: string) => {
      const raw = await readBuildFile(fullPath);
      if (!raw) return null;
      return raw;
    },
    [],
  );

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

  const toggleLogWatcher = useCallback(async () => {
    if (logWatchActive) {
      await stopLogWatcher();
      setLogWatchActive(false);
      return;
    }
    const res = await startLogWatcher(clientLogPath);
    if (res.ok) {
      setLogWatchActive(true);
      pushToast('jade', '게임 로그 실시간 감시 시작', clientLogPath);
    } else {
      pushToast('gold', '로그 감시 안내', res.error ?? '경로를 확인해 주세요.');
    }
  }, [clientLogPath, logWatchActive, pushToast]);

  const [aiThreads, setAiThreads] = useState<AiChatThread[]>(() =>
    loadPersistedAiThreads(pob2StateRef.current?.buildName ?? 'PoE 2 빌드'),
  );
  const [activeAiThreadId, setActiveAiThreadId] = useState<string>(() => aiThreads[0]?.id ?? '');

  const [aiConnectionModalOpen, setAiConnectionModalOpen] = useState<boolean>(false);
  const [aiSettings, setAiSettings] = useState<AiSettings>(() => loadPersistedAiSettings());
  const [aiAuthStatus, setAiAuthStatus] = useState<AiAuthStatus>(() => ({
    ...DEFAULT_AI_AUTH_STATUS,
    desktopRuntime: isTauriRuntime(),
  }));
  const [aiProposals, setAiProposals] = useState<BuildProposal[]>(() => loadPersistedAiProposals());
  const [aiModels, setAiModels] = useState<AiModelDef[]>(() => loadPersistedAiModels());
  const [aiModelsLoading, setAiModelsLoading] = useState<boolean>(false);
  const [aiModelsUpdatedAt, setAiModelsUpdatedAt] = useState<number | null>(null);
  const [lastAppliedProposalUndo, setLastAppliedProposalUndo] = useState<{
    proposalId: string;
    beforeFingerprint: string;
    afterFingerprint: string;
  } | null>(null);
  const [aiStreaming, setAiStreaming] = useState<boolean>(false);
  const [aiTreeJumpRequest, setAiTreeJumpRequest] = useState<{ nodeId: string; nonce: number } | null>(null);
  const [previewAiProposalId, setPreviewAiProposalId] = useState<string | null>(null);

  const aiThreadsRef = useRef(aiThreads);
  aiThreadsRef.current = aiThreads;
  const activeAiThreadIdRef = useRef(activeAiThreadId);
  activeAiThreadIdRef.current = activeAiThreadId;
  const aiSettingsRef = useRef(aiSettings);
  aiSettingsRef.current = aiSettings;
  const aiProposalsRef = useRef(aiProposals);
  aiProposalsRef.current = aiProposals;
  const aiModelsRef = useRef(aiModels);
  aiModelsRef.current = aiModels;
  const aiAuthStatusRef = useRef(aiAuthStatus);
  aiAuthStatusRef.current = aiAuthStatus;
  const lastAppliedProposalUndoRef = useRef(lastAppliedProposalUndo);
  lastAppliedProposalUndoRef.current = lastAppliedProposalUndo;
  const deletedAiProposalIdsRef = useRef<Set<string>>(new Set());
  const aiAbortRef = useRef<AbortController | null>(null);
  const storeSelfRef = useRef<AppStore | null>(null);
  const getLiveAiStore = useCallback((): AppStore => {
    if (!storeSelfRef.current) throw new Error('스토어 초기화 중');
    return storeSelfRef.current;
  }, []);

  const registerAiProposal = useCallback((proposal: BuildProposal) => {
    if (deletedAiProposalIdsRef.current.has(proposal.id)) return;
    setAiProposals((prev) => {
      const next = registerProposalUnlessDeleted(prev, proposal, deletedAiProposalIdsRef.current);
      aiProposalsRef.current = next;
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const compact = aiThreads.slice(0, 30).map((t) => ({
        ...t,
        messages: t.messages.slice(-60).map((m) => ({
          ...m,
          status: m.status === 'streaming' ? 'cancelled' : m.status,
        })),
      }));
      window.localStorage.setItem(STORAGE_KEY_AI_THREADS, JSON.stringify(compact));
    } catch {
    }
  }, [aiThreads]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY_AI_SETTINGS, JSON.stringify(aiSettings));
    } catch {
    }
  }, [aiSettings]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const compact = aiProposals.slice(0, 25).map(({ simulatedState: _sim, ...rest }) => rest);
      window.localStorage.setItem(STORAGE_KEY_AI_PROPOSALS, JSON.stringify(compact));
    } catch {
    }
  }, [aiProposals]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY_AI_MODELS, JSON.stringify(aiModels));
    } catch {
    }
  }, [aiModels]);

  const currentBuildFingerprint = useMemo(() => fingerprintBuildState(pob2State), [pob2State]);

  const canUndoProposalId = useMemo(() => {
    if (!lastAppliedProposalUndo) return null;
    const latestEntry = pob2HistoryState.past[pob2HistoryState.past.length - 1];
    if (!latestEntry) return null;
    const matchesCurrent = currentBuildFingerprint === lastAppliedProposalUndo.afterFingerprint;
    const matchesBefore = fingerprintBuildState(latestEntry.state) === lastAppliedProposalUndo.beforeFingerprint;
    return matchesCurrent && matchesBefore ? lastAppliedProposalUndo.proposalId : null;
  }, [lastAppliedProposalUndo, pob2HistoryState.past, currentBuildFingerprint]);

  const updateAiSettings = useCallback((patch: Partial<AiSettings>) => {
    const prevSettings = aiSettingsRef.current;
    const nextProvider = patch.provider ?? prevSettings.provider;
    let nextModel = prevSettings.model;
    if (patch.model !== undefined) {
      const cleaned = patch.model.trim();
      if (isValidModelId(cleaned)) {
        nextModel = cleaned;
      } else {
        pushToast(
          'gold',
          '모델 ID 형식 확인',
          '모델 ID는 영문·숫자·(-_.:)만 사용한 1~80자여야 합니다.',
        );
      }
    } else if (patch.provider) {
      const firstForProvider = aiModelsRef.current.find((m) => m.provider === nextProvider);
      if (firstForProvider) nextModel = firstForProvider.id;
    }

    // Register user-specified custom model IDs so they stay visible in the dropdown and survive syncs.
    if (
      patch.model !== undefined &&
      nextProvider !== 'local_coach' &&
      isValidModelId(patch.model) &&
      !aiModelsRef.current.some((m) => m.provider === nextProvider && m.id === nextModel)
    ) {
      const providerTag =
        nextProvider === 'openai_siwc'
          ? 'ChatGPT 구독'
          : nextProvider === 'openai_api'
            ? 'OpenAI API'
            : nextProvider === 'anthropic_api'
              ? 'Anthropic API'
              : '로컬 CLI';
      const customEntry: AiModelDef = {
        id: nextModel,
        provider: nextProvider,
        labelKo: `${nextModel} (${providerTag} · 직접 지정)`,
        summaryKo: '사용자가 직접 지정한 최신/커스텀 모델 ID',
        supportsWebSearch: nextProvider !== 'anthropic_api',
        supportsReasoningEffort: supportsReasoningModel(nextProvider, nextModel),
        isCustom: true,
      };
      const existingForProvider = aiModelsRef.current.filter((m) => m.provider === nextProvider);
      const nextCatalog = mergeProviderModelCatalog(aiModelsRef.current, nextProvider, [
        ...existingForProvider.filter((m) => !m.isCustom),
        ...existingForProvider.filter((m) => m.isCustom),
        customEntry,
      ]);
      aiModelsRef.current = nextCatalog;
      setAiModels(nextCatalog);
    }

    const mergedNext: AiSettings = {
      ...prevSettings,
      ...patch,
      provider: nextProvider,
      model: nextModel,
      contextSlices: patch.contextSlices
        ? { ...prevSettings.contextSlices, ...patch.contextSlices }
        : prevSettings.contextSlices,
    };
    aiSettingsRef.current = mergedNext;
    setAiSettings(mergedNext);
  }, [pushToast]);

  const refreshAiModels = useCallback(
    async (
      targetProvider?: AiProviderId,
      authOverride?: AiAuthStatus,
    ): Promise<{ updatedProviders: AiProviderId[]; models: AiModelDef[] }> => {
      const auth = authOverride ?? aiAuthStatusRef.current;
      const providersToFetch: AiProviderId[] = targetProvider
        ? [targetProvider]
        : ([
            auth.openaiSiwcConnected && auth.openaiSiwcPlanUsageGranted ? 'openai_siwc' : null,
            auth.openaiApiKeySet ? 'openai_api' : null,
            auth.anthropicApiKeySet ? 'anthropic_api' : null,
            'claude_cli',
          ].filter(Boolean) as AiProviderId[]);

      if (providersToFetch.length === 0) {
        return { updatedProviders: [], models: aiModelsRef.current };
      }

      setAiModelsLoading(true);
      try {
        const fetchedEntries: Array<[AiProviderId, AiModelDef[]]> = [];
        for (const p of providersToFetch) {
          const fetched = await fetchProviderModels(p);
          if (fetched.length > 0) {
            fetchedEntries.push([p, fetched]);
          }
        }
        const updatedProviders = fetchedEntries.map(([p]) => p);
        // Merge onto the live catalog AFTER awaits so custom models added mid-flight are preserved.
        let nextCatalog = aiModelsRef.current;
        for (const [p, fetched] of fetchedEntries) {
          nextCatalog = mergeProviderModelCatalog(nextCatalog, p, fetched);
        }
        if (updatedProviders.length > 0) {
          aiModelsRef.current = nextCatalog;
          setAiModels(nextCatalog);
          setAiModelsUpdatedAt(Date.now());
          // If the currently active provider was refreshed and the selected model disappeared, switch to the top live model.
          const curSettings = aiSettingsRef.current;
          if (updatedProviders.includes(curSettings.provider)) {
            const forActive = nextCatalog.filter((m) => m.provider === curSettings.provider);
            if (forActive.length > 0 && !forActive.some((m) => m.id === curSettings.model)) {
              updateAiSettings({ model: forActive[0].id });
            }
          }
        }
        return { updatedProviders, models: nextCatalog };
      } finally {
        setAiModelsLoading(false);
      }
    },
    [updateAiSettings],
  );

  const refreshAiAuthStatus = useCallback(async () => {
    // The credential vault and the official Claude CLI are independent readiness sources.
    // Probe Claude directly so an OS keychain prompt/timeout cannot leave a working CLI marked offline.
    const fullStatusPromise = fetchAiAuthStatus();
    const claudeCli = await probeClaudeCli();
    const immediate = mergeClaudeCliReadiness(aiAuthStatusRef.current, claudeCli);
    aiAuthStatusRef.current = immediate;
    setAiAuthStatus(immediate);
    void refreshAiModels('claude_cli', immediate);
    const merged = mergeClaudeCliReadiness(await fullStatusPromise, claudeCli);
    aiAuthStatusRef.current = merged;
    setAiAuthStatus(merged);
    void refreshAiModels(undefined, merged);
    return merged;
  }, [refreshAiModels]);

  useEffect(() => {
    void refreshAiAuthStatus();
  }, [refreshAiAuthStatus]);

  const loginAiOpenAiSiwc = useCallback(async () => {
    const status = await loginOpenAiSiwc();
    aiAuthStatusRef.current = status;
    setAiAuthStatus(status);
    if (status.openaiSiwcConnected && status.openaiSiwcPlanUsageGranted) {
      const refreshed = await refreshAiModels('openai_siwc', status);
      const topModel =
        refreshed.models.find((m) => m.provider === 'openai_siwc')?.id ?? 'gpt-6.2-astra';
      updateAiSettings({ provider: 'openai_siwc', model: topModel });
      pushToast(
        'jade',
        'ChatGPT 구독 연결 완료',
        `${status.openaiSiwcAccount ?? 'OpenAI 계정'} 연결 및 최신 모델(${topModel}) 동기화가 완료되었습니다.`,
      );
    } else if (status.openaiSiwcConnected) {
      pushToast(
        'gold',
        '구독 공유 권한 미부여',
        '로그인되었으나 chatgpt.tokens.use.direct 권한이 없습니다. Plus/Pro 구독 확인 또는 API 키 탭을 이용해 주세요.',
      );
    }
    return status;
  }, [refreshAiModels, updateAiSettings, pushToast]);

  const saveAiProviderApiKey = useCallback(
    async (provider: 'openai_api' | 'anthropic_api', apiKey: string) => {
      const status = await saveAiApiKey(provider, apiKey);
      aiAuthStatusRef.current = status;
      setAiAuthStatus(status);
      const refreshed = await refreshAiModels(provider, status);
      const fallback = provider === 'openai_api' ? 'gpt-6.2-astra' : 'claude-sonnet-4-6';
      const topModel = refreshed.models.find((m) => m.provider === provider)?.id ?? fallback;
      updateAiSettings({
        provider,
        model: topModel,
      });
      pushToast(
        'jade',
        `${provider === 'openai_api' ? 'OpenAI' : 'Anthropic'} API 키 OS 키체인 저장 완료`,
        `최신 모델(${topModel}) 동기화 완료 · 키는 Rust 백엔드 키체인에만 보관됩니다.`,
      );
      return status;
    },
    [refreshAiModels, updateAiSettings, pushToast],
  );

  const disconnectAiProviderAccount = useCallback(
    async (provider: 'openai_siwc' | 'openai_api' | 'anthropic_api') => {
      const status = await disconnectAiProvider(provider);
      setAiAuthStatus(status);
      if (aiSettingsRef.current.provider === provider) {
        updateAiSettings({ provider: 'local_coach', model: 'poe2-local-coach' });
      }
      pushToast('gold', 'AI 프로바이더 연결 해제', 'OS 키체인에 저장된 인증 정보를 삭제했습니다.');
      return status;
    },
    [updateAiSettings, pushToast],
  );

  const createAiThread = useCallback((titleKo?: string) => {
    const thread = createEmptyAiThread(pob2StateRef.current.buildName, titleKo?.trim() || '새 PoE 2 빌드 상담');
    setAiThreads((prev) => [thread, ...prev].slice(0, 30));
    setActiveAiThreadId(thread.id);
    return thread.id;
  }, []);

  const selectAiThread = useCallback((threadId: string) => {
    if (aiThreadsRef.current.some((t) => t.id === threadId)) {
      setActiveAiThreadId(threadId);
    }
  }, []);

  const deleteAiThread = useCallback((threadId: string) => {
    setAiThreads((prev) => {
      const remaining = prev.filter((t) => t.id !== threadId);
      if (remaining.length === 0) {
        const fresh = createEmptyAiThread(pob2StateRef.current.buildName);
        setActiveAiThreadId(fresh.id);
        return [fresh];
      }
      if (activeAiThreadIdRef.current === threadId) {
        setActiveAiThreadId(remaining[0].id);
      }
      return remaining;
    });
  }, []);

  const cancelAiMessage = useCallback(() => {
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
    }
    setAiStreaming(false);
  }, []);

  const applyAiProposal = useCallback(
    (proposalId: string): { ok: boolean; errorKo?: string } => {
      const proposal = aiProposalsRef.current.find((p) => p.id === proposalId);
      if (!proposal) {
        return { ok: false, errorKo: `제안(${proposalId})을 찾을 수 없습니다.` };
      }
      if (proposal.status === 'applied') {
        return { ok: false, errorKo: '이미 적용된 제안입니다.' };
      }
      if (proposal.status === 'rejected') {
        return { ok: false, errorKo: '이미 기각된 제안은 적용할 수 없습니다.' };
      }
      if (!pob2Bundle) {
        return { ok: false, errorKo: 'PoB2 트리 데이터가 아직 로딩 중입니다.' };
      }
      const beforeFingerprint = fingerprintBuildState(pob2StateRef.current);
      const applied = applyBuildProposal(pob2Bundle, pob2StateRef.current, proposal);
      if (!applied.ok || !applied.nextState) {
        if (applied.stale) {
          pushToast('crimson', '구(stale) AI 제안 거부됨', applied.errorKo ?? '빌드가 변경되어 제안을 적용할 수 없습니다.');
        }
        return { ok: false, errorKo: applied.errorKo ?? '제안을 적용할 수 없습니다.' };
      }
      const targetState = applied.nextState;

      const appliedRecord = {
        proposalId,
        beforeFingerprint,
        afterFingerprint: fingerprintBuildState(targetState),
      };
      lastAppliedProposalUndoRef.current = appliedRecord;
      setLastAppliedProposalUndo(appliedRecord);
      setPob2State(targetState);
      setAiProposals((prev) =>
        prev.map((p) => (p.id === proposalId ? { ...p, status: 'applied' } : p)),
      );
      pushToast(
        'jade',
        `AI 제안 적용 완료 · ${proposal.titleKo}`,
        '실시간 계산에 반영되었습니다. 원하면 실행 취소(Undo)로 바로 되돌릴 수 있습니다.',
      );
      return { ok: true };
    },
    [pob2Bundle, setPob2State, pushToast],
  );

  const executeAiToolCommand = useCallback(
    async (name: string, args: Record<string, unknown>) => {
      const liveStore = storeSelfRef.current;
      if (!liveStore) {
        return {
          ok: false,
          labelKo: name,
          summaryKo: '스토어 초기화 중',
          data: { error: 'store not ready' },
          proposalId: null as string | null,
          a2uiSurfaceCount: 0,
        };
      }
      if (!AI_TOOL_DEFS.some((t) => t.name === name)) {
        return {
          ok: false,
          labelKo: name,
          summaryKo: `허용되지 않은 AI/MCP 도구: ${name}`,
          data: { error: `tool not allowed: ${name}` },
          proposalId: null as string | null,
          a2uiSurfaceCount: 0,
        };
      }
      const res = await executeAiToolAsync(name, args, liveStore, { getStore: getLiveAiStore });
      if (res.createdProposal) {
        registerAiProposal(res.createdProposal);
      }
      const a2uiEnvelopes = res.a2uiEnvelopes ?? [];
      let dispatchedSurfaces: A2uiSurfaceState[] = [];
      if (a2uiEnvelopes.length > 0) {
        let threadId = activeAiThreadIdRef.current;
        const thread = aiThreadsRef.current.find((t) => t.id === threadId);
        const lastMsg = thread?.messages[thread.messages.length - 1];
        const isExistingMcpMsg = Boolean(lastMsg && lastMsg.id.startsWith('msg-mcp-'));
        const baseSurfaces = isExistingMcpMsg && lastMsg ? lastMsg.surfaces : [];
        dispatchedSurfaces = applyA2uiEnvelopes(baseSurfaces, a2uiEnvelopes);
        const now = Date.now();
        if (isExistingMcpMsg && lastMsg) {
          setAiThreads((prev) =>
            prev.map((t) =>
              t.id === threadId
                ? {
                    ...t,
                    updatedAt: now,
                    messages: t.messages.map((m) =>
                      m.id === lastMsg.id ? { ...m, surfaces: dispatchedSurfaces } : m,
                    ),
                  }
                : t,
            ),
          );
        } else if (dispatchedSurfaces.length > 0) {
          if (!thread) {
            threadId = createAiThread('외부 MCP 위젯');
          }
          const widgetMsg: AiChatMessage = {
            id: `msg-mcp-${now}-${Math.floor(Math.random() * 1000)}`,
            role: 'assistant',
            content: '',
            createdAt: now,
            status: 'done',
            toolTraces: [],
            surfaces: dispatchedSurfaces,
            proposalIds: [],
          };
          setAiThreads((prev) =>
            prev.map((t) =>
              t.id === threadId
                ? {
                    ...t,
                    updatedAt: now,
                    messages: [...t.messages, widgetMsg],
                  }
                : t,
            ),
          );
        }
      }
      return {
        ok: res.ok,
        labelKo: res.labelKo,
        summaryKo: res.summaryKo,
        data: res.data,
        proposalId: res.createdProposal?.id ?? null,
        a2uiSurfaceCount: dispatchedSurfaces.length,
        ...(a2uiEnvelopes.length > 0
          ? {
              a2uiEnvelopes,
              a2uiSurfaceIds: dispatchedSurfaces.map((s) => s.surfaceId),
            }
          : {}),
      };
    },
    [createAiThread, registerAiProposal],
  );

  const rejectAiProposal = useCallback(
    (proposalId: string) => {
      setAiProposals((prev) =>
        prev.map((p) => (p.id === proposalId && p.status === 'pending' ? { ...p, status: 'rejected' } : p)),
      );
      setPreviewAiProposalId((prev) => (prev === proposalId ? null : prev));
      pushToast('gold', 'AI 제안 기각', '해당 빌드 변경 제안을 적용하지 않고 닫았습니다.');
    },
    [pushToast],
  );

  const deleteAiProposal = useCallback(
    (proposalId: string): { ok: boolean; errorKo?: string } => {
      const proposal = aiProposalsRef.current.find(candidate => candidate.id === proposalId);
      if (!proposal) return { ok: false, errorKo: `제안(${proposalId})을 찾을 수 없습니다.` };

      deletedAiProposalIdsRef.current.add(proposalId);
      const remaining = aiProposalsRef.current.filter(candidate => candidate.id !== proposalId);
      aiProposalsRef.current = remaining;
      setAiProposals(remaining);
      setAiThreads((prev) => {
        const next = removeProposalReferencesFromThreads(prev, proposalId);
        aiThreadsRef.current = next;
        return next;
      });
      setPreviewAiProposalId((prev) => (prev === proposalId ? null : prev));
      setPob2CompareRefState((prev) => (prev?.proposalId === proposalId ? null : prev));
      if (lastAppliedProposalUndoRef.current?.proposalId === proposalId) {
        lastAppliedProposalUndoRef.current = null;
        setLastAppliedProposalUndo(null);
      }

      const title = proposal.status === 'applied'
        ? '적용된 AI 제안 기록 삭제'
        : proposal.status === 'rejected'
          ? '기각된 AI 제안 삭제'
          : '대기 AI 제안 삭제';
      const detail = proposal.status === 'applied'
        ? '제안 기록만 삭제했습니다. 이미 적용된 빌드 변경과 빌드 기록은 그대로 유지됩니다.'
        : '제안 기록과 연결된 미리보기·비교 카드를 삭제했습니다.';
      pushToast('gold', title, detail);
      return { ok: true };
    },
    [pushToast],
  );

  const rebaseAiProposal = useCallback(
    async (proposalId: string): Promise<{ ok: boolean; errorKo?: string }> => {
      const proposal = aiProposalsRef.current.find((p) => p.id === proposalId);
      if (!proposal) {
        return { ok: false, errorKo: `제안(${proposalId})을 찾을 수 없습니다.` };
      }
      if (proposal.status === 'applied') {
        const errMsg = '이미 적용된 제안은 재계산할 수 없습니다.';
        pushToast('gold', '제안 재계산 불가', errMsg);
        return { ok: false, errorKo: errMsg };
      }
      if (proposal.status === 'rejected') {
        const errMsg = '이미 기각된 제안은 재계산할 수 없습니다.';
        pushToast('gold', '제안 재계산 불가', errMsg);
        return { ok: false, errorKo: errMsg };
      }
      if (!pob2Bundle) {
        return { ok: false, errorKo: 'PoB2 트리 데이터가 아직 로딩 중입니다.' };
      }
      const base = pob2StateRef.current;
      const refresh = async () => {
        if (!proposal.verification) return rebaseBuildProposal(pob2Bundle, base, proposal);
        const op = proposal.operations[0];
        if (proposal.operations.length !== 1 || op?.kind !== 'allocate_node_path') {
          return { ok: false, errorKo: '가격과 장착 조건을 갱신하려면 저장한 매물 조합을 다시 비교하세요.' };
        }
        try {
          const result = await verifyPath(pob2Bundle, base, op.nodeId, pobPrecise.view.pobCommit);
          return { ok: true, proposal: { ...result.proposal, id: proposal.id } };
        } catch (error) {
          return { ok: false, errorKo: error instanceof Error ? error.message : '재검산 실패' };
        }
      };
      const res = await refresh();
      if (!res.ok || !res.proposal) {
        const errMsg = res.errorKo ?? '현재 빌드 기준으로 제안을 재계산할 수 없습니다.';
        pushToast('gold', '제안 재계산 불가', errMsg);
        return { ok: false, errorKo: errMsg };
      }
      let updated = res.proposal;
      if (proposal.weaponSetComparison && (hasPob2Engine() || proposal.weaponSetComparison.engineVerified === 'pob2')) {
        try {
          updated = await preciselyVerifyWeaponSetProposal(pob2Bundle, base, updated, proposal.weaponSetPlanOptions ?? {});
        } catch (error) {
          const errorKo = error instanceof Error ? error.message : '무기 세트를 다시 검증할 수 없습니다.';
          pushToast('gold', '제안 재계산 불가', errorKo);
          return { ok: false, errorKo };
        }
      }
      if (fingerprintBuildState(pob2StateRef.current) !== updated.baseFingerprint ||
          !proposalRefreshCanCommit(aiProposalsRef.current, proposal)) {
        const errorKo = '검산 중 빌드 또는 제안이 변경되었습니다.';
        pushToast('gold', '제안 재계산 불가', errorKo);
        return { ok: false, errorKo };
      }
      setAiProposals((prev) => prev.map((p) => (p === proposal ? updated : p)));
      pushToast(
        'jade',
        `현재 빌드 기준 재계산 완료 · ${proposal.titleKo}`,
        '최신 수치가 반영되었습니다. 비교 후 바로 적용할 수 있습니다.',
      );
      return { ok: true };
    },
    [pob2Bundle, pobPrecise.view.pobCommit, pushToast],
  );

  const updateA2uiSurfaceDataModel = useCallback(
    (messageId: string, surfaceId: string, nextDataModel: Record<string, unknown>) => {
      const cloned = structuredClone(nextDataModel);
      setAiThreads((prev) =>
        prev.map((t) => ({
          ...t,
          messages: t.messages.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  surfaces: m.surfaces.map((s) =>
                    s.surfaceId === surfaceId ? { ...s, dataModel: cloned } : s,
                  ),
                }
              : m,
          ),
        })),
      );
    },
    [],
  );

  const sendAiMessage = useCallback(
    async (
      rawPrompt: string,
      opts?: { openDrawer?: boolean; jumpToAiView?: boolean },
    ): Promise<AiChatMessage | null> => {
      const prompt = rawPrompt.trim();
      if (!prompt) return null;
      const liveStore = storeSelfRef.current;
      if (!liveStore) return null;

      if (opts?.jumpToAiView) {
        setActiveView('ai');
      } else if (opts?.openDrawer) {
        setAiDrawerOpen(true);
      }

      if (aiAbortRef.current) {
        aiAbortRef.current.abort();
      }
      const controller = new AbortController();
      aiAbortRef.current = controller;

      let threadId = activeAiThreadIdRef.current;
      let thread = aiThreadsRef.current.find((t) => t.id === threadId);
      if (!thread) {
        threadId = createAiThread(prompt.slice(0, 28));
        thread = aiThreadsRef.current.find((t) => t.id === threadId);
      }

      const now = Date.now();
      const userMsg: AiChatMessage = {
        id: `msg-u-${now}-${Math.floor(Math.random() * 1000)}`,
        role: 'user',
        content: prompt,
        createdAt: now,
        status: 'done',
        toolTraces: [],
        surfaces: [],
        proposalIds: [],
      };
      const assistantId = `msg-a-${now + 1}-${Math.floor(Math.random() * 1000)}`;
      const settingsSnap = aiSettingsRef.current;
      const assistantSeed: AiChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        createdAt: now + 1,
        status: 'streaming',
        toolTraces: [],
        surfaces: [],
        proposalIds: [],
        provider: settingsSnap.provider,
        model: settingsSnap.model,
        statusNote: '실시간 빌드 컨텍스트 수집 중…',
      };

      const priorMessages = thread?.messages ?? [];
      setAiThreads((prev) =>
        prev.map((t) =>
          t.id === threadId
            ? {
                ...t,
                titleKo: t.messages.length === 0 ? prompt.slice(0, 32) : t.titleKo,
                buildNameTag: pob2StateRef.current.buildName,
                updatedAt: now,
                messages: [...t.messages, userMsg, assistantSeed],
              }
            : t,
        ),
      );
      setAiStreaming(true);

      const patchAssistant = (patch: Partial<AiChatMessage>) => {
        const cleanedPatch = removeDeletedProposalReferencesFromMessagePatch(
          patch,
          deletedAiProposalIdsRef.current,
        );
        setAiThreads((prev) => {
          const next = prev.map((t) =>
            t.id === threadId
              ? {
                  ...t,
                  updatedAt: Date.now(),
                  messages: t.messages.map((m) => (m.id === assistantId ? { ...m, ...cleanedPatch } : m)),
                }
              : t,
          );
          aiThreadsRef.current = next;
          return next;
        });
      };

      try {
        const res = await runAiTurn({
          store: liveStore, getStore: getLiveAiStore,
          settings: settingsSnap,
          history: priorMessages,
          userText: prompt,
          signal: controller.signal,
          onUpdate: patchAssistant,
          onRegisterProposal: registerAiProposal,
        });
        const cleanedResult = removeDeletedProposalReferencesFromMessagePatch(
          res,
          deletedAiProposalIdsRef.current,
        );
        return {
          ...assistantSeed,
          ...cleanedResult,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const errMessage: AiChatMessage = {
          ...assistantSeed,
          status: 'error',
          statusNote: undefined,
          content: `오류가 발생했습니다: ${msg}`,
        };
        patchAssistant({
          status: 'error',
          statusNote: undefined,
          content: errMessage.content,
        });
        pushToast('crimson', 'AI 응답 실패', msg);
        return errMessage;
      } finally {
        if (aiAbortRef.current === controller) {
          aiAbortRef.current = null;
          setAiStreaming(false);
        }
      }
    },
    [createAiThread, pushToast, registerAiProposal, setActiveView],
  );

  const dispatchA2uiAction = useCallback(
    async (
      dispatch: A2uiActionDispatch,
      helpers?: { onJumpToTreeNode?: (nodeId: string) => void },
    ): Promise<{ ok: boolean; messageKo?: string }> => {
      const { call, resolvedArgs } = dispatch;
      switch (call.function) {
        case 'applyProposal': {
          const id = String(resolvedArgs.proposalId ?? '');
          const res = applyAiProposal(id);
          if (res.ok) {
            setPreviewAiProposalId((prev) => (prev === id ? null : prev));
          }
          return { ok: res.ok, messageKo: res.errorKo ?? '빌드 제안을 적용했습니다.' };
        }
        case 'rejectProposal': {
          const id = String(resolvedArgs.proposalId ?? '');
          rejectAiProposal(id);
          return { ok: true, messageKo: '제안을 기각했습니다.' };
        }
        case 'deleteProposal': {
          const id = String(resolvedArgs.proposalId ?? '');
          const res = deleteAiProposal(id);
          return { ok: res.ok, messageKo: res.errorKo ?? '제안 기록을 삭제했습니다.' };
        }
        case 'rebaseProposal': {
          const id = String(resolvedArgs.proposalId ?? '');
          const res = await rebaseAiProposal(id);
          return { ok: res.ok, messageKo: res.errorKo ?? '현재 빌드 기준으로 제안을 재계산했습니다.' };
        }
        case 'compareProposal': {
          const id = String(resolvedArgs.proposalId ?? '');
          const ok = setPob2CompareFromProposal(id);
          if (ok) {
            setBuildSubTab('compare');
            setActiveView('build');
          }
          return {
            ok,
            messageKo: ok ? '비교 탭에서 AI 제안을 열었습니다.' : '해당 제안을 비교할 수 없습니다.',
          };
        }
        case 'previewProposalOnTree': {
          const id = String(resolvedArgs.proposalId ?? '');
          const prop = aiProposalsRef.current.find((p) => p.id === id);
          if (!prop) return { ok: false, messageKo: '해당 제안을 찾을 수 없습니다.' };
          setPreviewAiProposalId(id);
          setBuildSubTab('tree');
          setActiveView('build');
          if (pob2Bundle) {
            const preview = previewProposalOnState(pob2Bundle, pob2StateRef.current, prop);
            if (preview.focusNodeId) {
              setAiTreeJumpRequest((prev) => ({
                nodeId: preview.focusNodeId!,
                nonce: (prev?.nonce ?? 0) + 1,
              }));
              helpers?.onJumpToTreeNode?.(preview.focusNodeId);
            }
          }
          return { ok: true, messageKo: `패시브 트리에서 "${prop.titleKo}" 미리보기를 열었습니다.` };
        }
        case 'undoLastBuildChange': {
          const propId = typeof resolvedArgs.proposalId === 'string' ? resolvedArgs.proposalId : '';
          if (propId) {
            const tracked = lastAppliedProposalUndoRef.current;
            const latestEntry = pob2HistoryRef.current.past[pob2HistoryRef.current.past.length - 1];
            const matchesLatest =
              tracked !== null &&
              latestEntry !== undefined &&
              tracked.proposalId === propId &&
              fingerprintBuildState(pob2StateRef.current) === tracked.afterFingerprint &&
              fingerprintBuildState(latestEntry.state) === tracked.beforeFingerprint;
            if (!matchesLatest) {
              const msg =
                '이후 다른 빌드 변경이 있어 이 제안만 단독으로 되돌릴 수 없습니다. 상단 빌드 기록 탭을 이용해 주세요.';
              pushToast('gold', '제안 실행 취소 불가', msg);
              return { ok: false, messageKo: msg };
            }
            const undone = undoPob2Build();
            if (undone) {
              lastAppliedProposalUndoRef.current = null;
              setLastAppliedProposalUndo(null);
              setAiProposals((prev) =>
                prev.map((p) => (p.id === propId && p.status === 'applied' ? { ...p, status: 'pending' } : p)),
              );
            }
            return {
              ok: undone,
              messageKo: undone ? '적용한 AI 빌드 제안을 실행 취소했습니다.' : '되돌릴 기록이 없습니다.',
            };
          }
          const undone = undoPob2Build();
          if (undone && lastAppliedProposalUndoRef.current) {
            const revertedPropId = lastAppliedProposalUndoRef.current.proposalId;
            lastAppliedProposalUndoRef.current = null;
            setLastAppliedProposalUndo(null);
            setAiProposals((prev) =>
              prev.map((p) =>
                p.id === revertedPropId && p.status === 'applied' ? { ...p, status: 'pending' } : p,
              ),
            );
          }
          return { ok: undone, messageKo: undone ? '직전 빌드 변경을 실행 취소했습니다.' : '되돌릴 기록이 없습니다.' };
        }
        case 'jumpToTreeNode': {
          const nodeId = String(resolvedArgs.nodeId ?? '');
          if (!nodeId) return { ok: false, messageKo: '노드 ID가 없습니다.' };
          setBuildSubTab('tree');
          setActiveView('build');
          setAiTreeJumpRequest((prev) => ({ nodeId, nonce: (prev?.nonce ?? 0) + 1 }));
          helpers?.onJumpToTreeNode?.(nodeId);
          return { ok: true, messageKo: `패시브 노드(${nodeId})로 이동했습니다.` };
        }
        case 'navigateView': {
          const view = String(resolvedArgs.view ?? '') as ViewId;
          if (view) setActiveView(view);
          if (view === 'build' && typeof resolvedArgs.tab === 'string') {
            setBuildSubTab(
              resolvedArgs.tab as
                | 'vault'
                | 'tree'
                | 'skills'
                | 'gear'
                | 'config'
                | 'calcs'
                | 'trade'
                | 'guide'
                | 'compare'
                | 'history',
            );
          }
          if (view === 'cheatsheet' && typeof resolvedArgs.sheetId === 'string') {
            setCheatSheetId(resolvedArgs.sheetId);
          }
          return { ok: true, messageKo: `${view} 화면으로 이동했습니다.` };
        }
        case 'copyText': {
          const text = String(resolvedArgs.text ?? '');
          const label = String(resolvedArgs.label ?? '텍스트');
          const ok = await writeClipboard(text);
          pushToast(ok ? 'jade' : 'crimson', ok ? `${label} 복사 완료` : '복사 실패', text.slice(0, 80));
          return { ok, messageKo: ok ? `${label} 복사 완료` : '클립보드 복사 실패' };
        }
        case 'saveRegexQuickslot': {
          const regex = String(resolvedArgs.regex ?? '');
          const nameKo = String(resolvedArgs.nameKo ?? 'AI 추천 정규식');
          const mode = (['waystone', 'vendor', 'tablet', 'relic', 'stash'].includes(String(resolvedArgs.mode))
            ? String(resolvedArgs.mode)
            : 'vendor') as SavedRegexSlot['mode'];
          const clientLang = resolvedArgs.clientLang === 'en' ? 'en' : 'ko';
          saveRegexQuickslot({ nameKo, mode, clientLang, regex });
          return { ok: true, messageKo: `정규식 퀵슬롯 "${nameKo}" 저장 완료` };
        }
        case 'openOfficialTradeUrl': {
          const url = String(resolvedArgs.url ?? '');
          const res = await openAllowedExternalUrl(url);
          if (!res.ok) {
            pushToast('crimson', '거래소 링크 차단', res.error ?? '허용되지 않은 URL입니다.');
          }
          return { ok: res.ok, messageKo: res.ok ? '공식 거래소 페이지를 열었습니다.' : res.error };
        }
        case 'submitFormReply': {
          const entries = Object.entries(resolvedArgs)
            .filter(([, v]) => {
              if (v === undefined || v === null) return false;
              if (Array.isArray(v)) return v.length > 0;
              return String(v).trim() !== '';
            })
            .map(([k, v]) => {
              const formatted = Array.isArray(v)
                ? v.map((item) => String(item)).join(', ')
                : typeof v === 'object'
                  ? JSON.stringify(v)
                  : String(v);
              return `${k}: ${formatted}`;
            });
          const summaryPrompt =
            entries.length > 0
              ? `[빌드 상담 선택 조건] ${entries.join(' · ')} — 이 조건에 맞춰 현재 빌드 최적화 제안을 시뮬레이션해 줘.`
              : '현재 빌드 최적화 제안을 시뮬레이션해 줘.';
          await sendAiMessage(summaryPrompt);
          return { ok: true, messageKo: '선택 조건을 AI에게 전달했습니다.' };
        }
        case 'askFollowUp': {
          const prompt = String(resolvedArgs.prompt ?? '');
          if (prompt.trim()) await sendAiMessage(prompt);
          return { ok: true, messageKo: '후속 질문을 전송했습니다.' };
        }
        default:
          return { ok: false, messageKo: '지원하지 않는 A2UI 액션입니다.' };
      }
    },
    [
      applyAiProposal,
      rejectAiProposal,
      deleteAiProposal,
      rebaseAiProposal,
      setPob2CompareFromProposal,
      pob2Bundle,
      undoPob2Build,
      setBuildSubTab,
      setActiveView,
      setCheatSheetId,
      pushToast,
      saveRegexQuickslot,
      sendAiMessage,
    ],
  );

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
    [],
  );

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
    setServerUrl,
    squadUser,
    squadToken,
    // True while a session token is held, including before the server has confirmed the user.
    hasSquadSession: squadToken !== '',
    syncSquadProgressFromClient,
    datasets,
    activeDatasetId,
    syncStatus,
    authModalOpen,
    setAuthModalOpen,
    loginSquad,
    registerSquad,
    logoutSquad,
    squadRoom,
    createSquadRoom,
    joinSquadRoom,
    activePublicShare,
    dismissPublicShare,
    createPublicShortLink,
    switchDataset,
    createNewDataset,
    squadMembers,
    sharedItems,
    isDemoDataActive,
    loadDemoData,
    clearDemoData,
    publishSharedItem,
    importSharedItem,
    isDesktop,
    clientLogPath,
    setClientLogPath,
    buildPlannerDir,
    setBuildPlannerDir,
    refreshLocalBuildFiles,
    localBuildFiles,
    logWatchActive,
    toggleLogWatcher,
    hideoutSoundEnabled,
    setHideoutSoundEnabled,
    currentZone,
    isInHideout,
    characterLevel,
    sessionDeaths,
    sessionDeathsOnRuns,
    zoneEnteredAt,
    recentEvents,
    toastMessage,
    dismissToast: () => setToastMessage(null),
    pushToast,
    ingestLogLine,
    ingestClipboardItem,
    commanders,
    ledger,
    fortressGoldReserve,
    setFortressGoldReserve,
    troopCounters,
    goldStats,
    dispatchCommander,
    claimCommander,
    completeCommanderNow,
    tradePresets,
    selectedTradePresetId,
    setSelectedTradePresetId,
    updateTradePreset,
    watchlist,
    tradeLedger,
    tradeSessionStartedAt,
    toggleTradeLedgerEntry,
    removeTradeLedgerEntry,
    clearTradeLedger,
    addManualTradeLedgerEntry,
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
    marketRates,
    craftExchange: craftExchange?.league === selectedLeague ? craftExchange : null,
    setCraftExchange,
    selectedLeague,
    listingCandidates,
    addListingCandidate,
    addListingCandidates,
    removeListingCandidate,
    availableLeagues,
    refreshMarketRates,
    priceAlerts,
    addPriceAlert,
    deletePriceAlert,
    campaignSteps,
    campaignSessions,
    toggleCampaignStep,
    updateCampaignNote,
    addCustomPoiStep,
    correctCampaignSessionSplit,
    mapRuns,
    mapRunPlan,
    setMapRunPlan,
    mapRunPlanPresets,
    setMapRunPlanPresets,
    updateMapRun,
    addManualMapRun,
    deleteMapRun,
    deathLogs,
    addDeathLog,
    updateDeathLog,
    deleteDeathLog,
    saveDeathRegexSlot,
    deathAnalysis,
    deathModLabels: DEATH_MOD_LABELS,
    cheatSheets: CHEAT_SHEETS,
    cheatSheetId,
    cheatOpenSeq,
    setCheatSheetId,
    zoneCheatSheet,
    cheatNotes,
    setCheatNote,
    cheatPins,
    toggleCheatPin,
    buildProfile,
    toggleBuildTag,
    allocatedNodes,
    togglePassiveNode,
    buildCalc,
    setBuildCalc,
    buildCalcResult,
    pob2Bundle,
    pob2BundleForState,
    pob2State,
    getCurrentPob2State: () => pob2StateRef.current,
    setPob2State,
    pob2Report,
    setPob2ClassAndAscendancy,
    allocatePob2PassivePath,
    unallocatePob2PassiveNode,
    resetPob2PassiveTree,
    socketPob2Jewel,
    updatePob2SkillSetup,
    addPob2SkillSetup,
    duplicatePob2SkillSetup,
    reorderPob2SkillSetup,
    deletePob2SkillSetup,
    setPob2ActiveWeaponSet,
    updatePob2GearSlot,
    socketPob2GearRune,
    equipPastedItemToGearSlot,
    updatePob2Flask,
    updatePob2Charm,
    addPob2StashItem,
    equipPob2StashItem,
    deletePob2StashItem,
    savePob2GearSet,
    switchPob2GearSet,
    deletePob2GearSet,
    allocatePob2WeaponSetNode,
    unallocatePob2WeaponSetNode,
    clearPob2WeaponSetNodes,
    setPob2AnointedNode,
    setPobConfigValues,
    setPob2AttributeNodeChoice,
    setPob2PassiveVariantChoice,
    equipPobItemText,
    pobPrecise,
    savePob2TreeSpec,
    switchPob2TreeSpec,
    deletePob2TreeSpec,
    togglePob2AtlasNode,
    resetPob2AtlasTree,
    exportPob2ShareCode,
    importPob2ShareCode,
    applyBuildPreset,
    savedBuilds,
    activeSavedBuildId,
    saveCurrentBuildToVault,
    overwriteSavedBuild,
    createBlankBuildInVault,
    loadSavedBuildFromVault,
    duplicateSavedBuildInVault,
    deleteSavedBuildFromVault,
    setPob2CompareFromVault,
    displayPrefs,
    updateDisplayPrefs,
    pob2History: pob2HistoryState.past,
    pob2RedoCount: pob2HistoryState.future.length,
    undoPob2Build,
    redoPob2Build,
    restorePob2History,
    pob2CompareRef,
    pob2CompareReport,
    setPob2CompareFromCode,
    setPob2CompareFromPreset,
    setPob2CompareFromProposal,
    pinPob2CompareFromCurrent,
    clearPob2Compare,
    setPob2Notes,
    updatePob2Config,
    officialBuildGuide,
    setOfficialBuildGuide,
    saveOfficialBuildToDisk,
    loadLocalBuildFile,
    regexPresets,
    savedRegexSlots,
    saveRegexQuickslot,
    deleteRegexQuickslot,
    launchChecklist,
    toggleLaunchCheck,
    aiThreads,
    activeAiThreadId,
    saveFailed,
    aiDrawerOpen,
    setAiDrawerOpen,
    aiConnectionModalOpen,
    setAiConnectionModalOpen,
    aiSettings,
    updateAiSettings,
    aiAuthStatus,
    refreshAiAuthStatus,
    aiModels,
    aiModelsLoading,
    aiModelsUpdatedAt,
    refreshAiModels,
    canUndoProposalId,
    currentBuildFingerprint,
    loginAiOpenAiSiwc,
    saveAiProviderApiKey,
    disconnectAiProviderAccount,
    aiProposals,
    previewAiProposalId,
    setPreviewAiProposalId,
    aiStreaming,
    aiTreeJumpRequest,
    createAiThread,
    selectAiThread,
    deleteAiThread,
    sendAiMessage,
    cancelAiMessage,
    applyAiProposal,
    rejectAiProposal,
    deleteAiProposal,
    rebaseAiProposal,
    updateA2uiSurfaceDataModel,
    executeAiToolCommand,
    dispatchA2uiAction,
  };
  storeSelfRef.current = storeApi;
  return storeApi;
}

export type AppStore = ReturnType<typeof useAppStore>;
