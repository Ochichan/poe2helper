import { INITIAL_COMMANDERS } from '../../data/conquestData';
import { mergeCampaignProgress } from '../../data/campaignData';
import { CHEAT_SHEETS } from '../../data/cheatsheetData';
import { INITIAL_ALLOCATED_NODES, INITIAL_OFFICIAL_BUILD_GUIDE, type BuildCalculatorState, type OfficialBuildGuide } from '../../data/buildData';
import { REGEX_OPTIONS } from '../../data/regexData';
import type { DeathLogEntry, LaunchChecklistItem } from '../../data/squadData';
import type { A2uiSurfaceState } from '../../ai/a2ui/types';
import {
  AI_MODELS,
  DEFAULT_AI_SETTINGS,
  type AiChatThread,
  type AiModelDef,
  type AiProviderId,
  type AiSettings,
  type BuildProposal,
} from '../../types/ai';
import type { DisplayPreferences, Pob2BuildState, SavedBuildEntry } from '../../types/pob2';
import type {
  BloodvialId,
  CampaignRewardStep,
  CampaignSessionRecord,
  CommanderSlot,
  DispatchLedgerEntry,
  MapRunPlan,
  MapRunRecord,
  MarketPriceAlert,
  MarketRatesPayload,
  SavedRegexSlot,
  SquadSharedItem,
  SquadUser,
  TradePreset,
  ViewId,
} from '../../types/poe2';
import type { BuildTag } from '../../types/cheatsheet';

export type ToastTone = 'gold' | 'jade' | 'crimson';
export type PushToastFn = (tone: ToastTone, title: string, detail: string) => void;

export const STORAGE_KEY = 'wraeclast_ledger_state_v2';
export const STORAGE_KEY_AI_THREADS = 'wraeclast_ai_threads_v1';
export const STORAGE_KEY_AI_SETTINGS = 'wraeclast_ai_settings_v1';
export const STORAGE_KEY_AI_PROPOSALS = 'wraeclast_ai_proposals_v1';
export const STORAGE_KEY_AI_MODELS = 'wraeclast_ai_models_v2';
export const TOKEN_KEY = 'wraeclast_squad_token';

export const DEATH_MOD_LABELS: Record<string, string> = Object.fromEntries(
  REGEX_OPTIONS.filter((opt) => opt.mode === 'waystone' && opt.kind === 'exclude').map((opt) => [opt.id, opt.labelKo]),
);
export const CHAOS_RES_CAP_PCT = 75;
export const SHARED_CHEAT_NOTE_MAX = 1000;

export const FALLBACK_MARKET: MarketRatesPayload = {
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

export const INITIAL_PRICE_ALERTS: MarketPriceAlert[] = [
  { id: 'al-1', itemId: 'divine', itemNameKo: '신성한 오브', direction: 'below', targetEx: 115 },
  { id: 'al-2', itemId: 'crimson-iron', itemNameKo: '진홍철 (무기 각인)', direction: 'below', targetEx: 30 },
  { id: 'al-3', itemId: 'vial-komaki', itemNameKo: '코마키의 피 약병', direction: 'above', targetEx: 55 },
];

export const INITIAL_SAVED_REGEX_SLOTS: SavedRegexSlot[] = [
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

export const DEMO_SQUAD_MEMBERS: SquadUser[] = [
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

export const DEMO_SHARED_ITEMS: SquadSharedItem[] = [
  {
    id: 'sh-demo-1',
    authorId: 'demo-2',
    authorName: '케인',
    kind: 'poi',
    title: '5막 후원자의 광장 · 대투기장 — 오리아스 거점 진행 메모',
    subtitle: '오리아스 중앙 광장 외곽 시계 방향 돌파 · 대투기장 보스전 전 화염/번개 저항 확인',
    payload: { act: 5, zoneKo: '후원자의 광장 · 대투기장', note: '오리아스 광장 외곽 시계 방향 탐색 후 대투기장 진입' },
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

export const DEFAULT_DISPLAY_PREFS: DisplayPreferences = {
  fontScale: 'normal',
  density: 'comfortable',
  showStickyBuildSummary: false,
  showEnglishNames: false,
  uiMode: 'simple',
};

export function createCleanCommanders(): CommanderSlot[] {
  return INITIAL_COMMANDERS.map((c) => ({
    ...c,
    status: 'idle',
    remainingSec: c.durationSec,
    startedAt: undefined,
  }));
}

export function createCleanCampaignSteps(): CampaignRewardStep[] {
  return mergeCampaignProgress(undefined);
}

export function readInitialView(): ViewId {
  if (typeof window === 'undefined') return 'build';
  const param = new URLSearchParams(window.location.search).get('view');
  if (param === 'trade') return 'command';
  const valid: ViewId[] = ['shop', 'command', 'reforge', 'campaign', 'cheatsheet', 'build', 'ai', 'regex', 'squad', 'hud'];
  return valid.includes(param as ViewId) ? (param as ViewId) : 'build';
}

export function createEmptyAiThread(buildNameTag: string, titleKo = '새 PoE 2 빌드 상담'): AiChatThread {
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

export function healPersistedSurface(surface: A2uiSurfaceState): A2uiSurfaceState {
  if (!surface || typeof surface !== 'object') return surface;
  const comps = surface.components && typeof surface.components === 'object' ? surface.components : {};
  const keys = Object.keys(comps);
  if (keys.length === 0) return surface;
  const rootId = surface.rootId && comps[surface.rootId] ? surface.rootId : comps.root ? 'root' : keys[0];
  if (surface.ready && surface.rootId === rootId) return surface;
  return { ...surface, rootId, ready: true };
}

export function loadPersistedAiThreads(fallbackBuildName: string): AiChatThread[] {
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

export function loadPersistedAiSettings(): AiSettings {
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

export function loadPersistedAiProposals(): BuildProposal[] {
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

export function mergeProviderModelCatalog(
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

export function loadPersistedAiModels(): AiModelDef[] {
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

export function readSheetParam(): string | null {
  if (typeof window === 'undefined') return null;
  const param = new URLSearchParams(window.location.search).get('sheet');
  return CHEAT_SHEETS.some((sheet) => sheet.id === param) ? param : null;
}

export function readSubTabParam(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('tab');
}

export function loadPersisted(): Partial<
  DatasetPayload & { clientLogPath: string; buildPlannerDir: string; hideoutSoundEnabled: boolean }
> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Partial<DatasetPayload & { clientLogPath: string; buildPlannerDir: string; hideoutSoundEnabled: boolean }>)
      : {};
  } catch {
    return {};
  }
}
