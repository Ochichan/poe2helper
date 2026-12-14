import type {
  GearSlotId,
  Pob2BuildState,
  Pob2PatchMode,
} from './pob2';
import type { Pob2BuildConfigPatch } from '../engine/buildConfigEngine';
import type { A2uiSurfaceState } from '../ai/a2ui/types';
import type { WeaponSetPlanOptions } from '../engine/weaponSetPlanner';

export type AiProviderId =
  | 'openai_siwc'
  | 'openai_api'
  | 'anthropic_api'
  | 'claude_cli'
  | 'local_coach';

export type AiWebSearchMode = 'auto' | 'on' | 'off';
export type AiReasoningEffort = 'low' | 'medium' | 'high';

export interface AiModelDef {
  id: string;
  provider: AiProviderId;
  labelKo: string;
  summaryKo: string;
  supportsWebSearch: boolean;
  supportsReasoningEffort: boolean;
  isCustom?: boolean;
}

/** Matches Rust `sanitize_claude_model`. */
export function isValidModelId(raw: string): boolean {
  const cleaned = raw.trim();
  return (
    cleaned.length > 0 &&
    cleaned.length <= 80 &&
    !cleaned.startsWith('-') &&
    !cleaned.includes('::') &&
    /^[A-Za-z0-9._:-]+$/.test(cleaned)
  );
}

export function supportsReasoningModel(provider: AiProviderId, modelId: string): boolean {
  const lower = modelId.trim().toLowerCase();
  if (!lower) return false;
  if (provider === 'openai_siwc' || provider === 'openai_api') {
    const gptMatch = lower.match(/^gpt-(\d+)/);
    if (gptMatch && Number(gptMatch[1]) >= 5) return true;
    if (/^o[1-9]\d*(?:$|[-.])/.test(lower)) return true;
    return lower.includes('codex') || lower.startsWith('gpt-oss');
  }
  if (provider === 'claude_cli') {
    return lower.includes('sonnet') || lower.includes('opus');
  }
  return false;
}

export const AI_MODELS: AiModelDef[] = [
  {
    id: 'gpt-6.2-astra',
    provider: 'openai_siwc',
    labelKo: 'GPT-6.2 Astra (ChatGPT 구독)',
    summaryKo: '최신 플래그십 · PoE 2 1.0 심층 빌드 설계·복합 시너지 추론 권장',
    supportsWebSearch: true,
    supportsReasoningEffort: true,
  },
  {
    id: 'gpt-6.2-sol',
    provider: 'openai_siwc',
    labelKo: 'GPT-6.2 Sol (ChatGPT 구독)',
    summaryKo: '균형형 최신 모델 · 일상 빌드 코칭·계산기 멀티턴 도구 활용',
    supportsWebSearch: true,
    supportsReasoningEffort: true,
  },
  {
    id: 'gpt-6-luna',
    provider: 'openai_siwc',
    labelKo: 'GPT-6 Luna (ChatGPT 구독)',
    summaryKo: '고속 경량 최신 모델 · 빠른 질답·할당량 절약',
    supportsWebSearch: true,
    supportsReasoningEffort: true,
  },
  {
    id: 'gpt-5.4',
    provider: 'openai_siwc',
    labelKo: 'GPT-5.4 (ChatGPT 구독)',
    summaryKo: 'GPT-5 세대 호환 모델 · 로그인 시 계정의 실제 최신 목록으로 자동 동기화',
    supportsWebSearch: true,
    supportsReasoningEffort: true,
  },
  {
    id: 'gpt-6.2-astra',
    provider: 'openai_api',
    labelKo: 'GPT-6.2 Astra (OpenAI API)',
    summaryKo: 'BYOK OpenAI API 키 · 최신 플래그십 Responses API',
    supportsWebSearch: true,
    supportsReasoningEffort: true,
  },
  {
    id: 'gpt-6.2-sol',
    provider: 'openai_api',
    labelKo: 'GPT-6.2 Sol (OpenAI API)',
    summaryKo: 'BYOK 균형형 최신 모델 · Responses API',
    supportsWebSearch: true,
    supportsReasoningEffort: true,
  },
  {
    id: 'gpt-6-luna',
    provider: 'openai_api',
    labelKo: 'GPT-6 Luna (OpenAI API)',
    summaryKo: 'BYOK 고속 경량 모델',
    supportsWebSearch: true,
    supportsReasoningEffort: true,
  },
  {
    id: 'gpt-5.4',
    provider: 'openai_api',
    labelKo: 'GPT-5.4 (OpenAI API)',
    summaryKo: 'BYOK GPT-5 세대 호환 모델 · 키 등록 시 /v1/models 자동 동기화',
    supportsWebSearch: true,
    supportsReasoningEffort: true,
  },
  {
    id: 'claude-sonnet-4-6',
    provider: 'anthropic_api',
    labelKo: 'Claude Sonnet 4.6 (Anthropic API)',
    summaryKo: 'Prompt Caching 지원 · Max/Ultra 월 Console 크레딧 사용 가능',
    supportsWebSearch: false,
    supportsReasoningEffort: false,
  },
  {
    id: 'claude-opus-4-6',
    provider: 'anthropic_api',
    labelKo: 'Claude Opus 4.6 (Anthropic API)',
    summaryKo: '최고 수준 복잡한 빌드 이론·시너지 분석',
    supportsWebSearch: false,
    supportsReasoningEffort: false,
  },
  {
    id: 'sonnet',
    provider: 'claude_cli',
    labelKo: 'Claude Sonnet (구독 최신 자동 · 로컬 CLI)',
    summaryKo: '로컬 공식 claude CLI 샌드박스 브릿지 · 최신 Sonnet 자동 추적',
    supportsWebSearch: true,
    supportsReasoningEffort: true,
  },
  {
    id: 'opus',
    provider: 'claude_cli',
    labelKo: 'Claude Opus (구독 최신 자동 · 로컬 CLI)',
    summaryKo: '로컬 공식 claude CLI 샌드박스 브릿지 · 최신 Opus 자동 추적',
    supportsWebSearch: true,
    supportsReasoningEffort: true,
  },
  {
    id: 'haiku',
    provider: 'claude_cli',
    labelKo: 'Claude Haiku (구독 최신 자동 · 로컬 CLI)',
    summaryKo: '로컬 공식 claude CLI 샌드박스 브릿지 · 빠른 질답용 최신 Haiku',
    supportsWebSearch: true,
    supportsReasoningEffort: false,
  },
  {
    id: 'poe2-local-coach',
    provider: 'local_coach',
    labelKo: '내장 로컬 빌드 코치 (오프라인)',
    summaryKo: '외부 로그인 없이 실측 PoB2 엔진 + A2UI 위젯 즉시 체험',
    supportsWebSearch: false,
    supportsReasoningEffort: false,
  },
];

export interface ClaudeCliProbeResult {
  installed: boolean;
  loggedIn: boolean;
  binaryPath: string | null;
  version: string | null;
  accountEmail: string | null;
  subscriptionType: string | null;
  planTier: string | null;
  authMethod: string | null;
  stage2Note: string;
}

export interface AiMcpToolRequestEvent {
  callId: string;
  requestId: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AiAuthStatus {
  openaiSiwcConnected: boolean;
  openaiSiwcPlanUsageGranted: boolean;
  openaiSiwcAccount: string | null;
  openaiSiwcExpiresAtMs: number | null;
  openaiApiKeySet: boolean;
  openaiApiKeyHint: string | null;
  anthropicApiKeySet: boolean;
  anthropicApiKeyHint: string | null;
  claudeCli: ClaudeCliProbeResult;
  desktopRuntime: boolean;
}

export interface AiContextSlices {
  buildSummary: boolean;
  gearAndGaps: boolean;
  recentDeaths: boolean;
  appraisedItem: boolean;
}

export interface AiSettings {
  provider: AiProviderId;
  model: string;
  reasoningEffort: AiReasoningEffort;
  webSearchMode: AiWebSearchMode;
  contextSlices: AiContextSlices;
}

export interface AiToolTrace {
  id: string;
  name: string;
  labelKo: string;
  status: 'running' | 'ok' | 'error';
  durationMs?: number;
  summaryKo?: string;
}

export type PassiveTreeScope = 'shared' | 'set1' | 'set2';
export type WeaponSetRole = 'both' | 1 | 2;

export type ProposalOp =
  | { kind: 'allocate_node_path'; nodeId: string; scope?: PassiveTreeScope }
  | { kind: 'unallocate_node'; nodeId: string; scope?: PassiveTreeScope }
  | { kind: 'respec_tree'; removeNodeIds: string[]; addNodeIds: string[]; scope?: PassiveTreeScope; temporalTag?: 'rent_temp' | 'endgame' }
  | { kind: 'set_anoint'; nodeId: string | null }
  | { kind: 'socket_jewel'; socketNodeId: string; jewelId: string | null }
  | { kind: 'equip_unique'; slotId: GearSlotId; uniqueId: string; weaponSet?: 1 | 2 }
  | { kind: 'equip_pob_item'; slotId: GearSlotId; rawText: string; labelKo?: string; priceEx?: number; weaponSet?: 1 | 2 }
  | { kind: 'craft_base'; slotId: GearSlotId; baseId: string; customNameKo?: string; extraModLines?: string[]; weaponSet?: 1 | 2 }
  | { kind: 'update_gear_mods'; slotId: GearSlotId; modLines: string[]; nameKo?: string; weaponSet?: 1 | 2 }
  | { kind: 'update_skill_supports'; setupId?: string; supportGemIds: string[]; disabledSupportIndices?: number[] }
  | { kind: 'toggle_skill'; setupId: string; enabled: boolean }
  | { kind: 'update_skill_weapon_set'; setupId: string; weaponSet: WeaponSetRole }
  | { kind: 'add_skill_setup'; activeSkillId: string; nameKo?: string; supportGemIds?: string[]; includeInFullDps?: boolean }
  | { kind: 'update_config'; patch: Pob2BuildConfigPatch }
  | { kind: 'toggle_flask'; flaskId: string; enabled: boolean }
  | { kind: 'toggle_charm'; charmId: string; enabled: boolean }
  | { kind: 'toggle_atlas_node'; nodeId: string }
  | { kind: 'switch_patch_mode'; mode: Pob2PatchMode }
  | { kind: 'set_notes'; notes: string };

export type HardFloorId =
  | 'physMaxHit'
  | 'eleMaxHit'
  | 'chaosMaxHit'
  | 'eleResCap'
  | 'resourceSustain'
  | 'spiritAndAttr'
  | 'moveSpeed'
  | 'actionSpeed';

export type BudgetTierId = 'ssf_0ex' | 'budget_20ex' | 'mid_1div' | 'end_5div' | 'custom';

export interface VerificationCertificate {
  configLock: {
    bossPreset: 'Pinnacle' | 'Boss';
    bossPresetLabelKo: string;
    resistPenaltyPct: number;
    chargesForcedOff: true;
    flasksForcedOff: true;
    unprovenDebuffsForbidden: true;
    selfAppliedDebuffsKo: Array<{ debuffKo: string; sourceKo: string }>;
    customModsUntouched: true;
    disabledUserBuffsKo: string[];
  };
  feasible: boolean;
  budgetTier?: BudgetTierId;
  antiMetaBlockedKo?: string[];
  floors: Array<{
    id: HardFloorId;
    labelKo: string;
    requiredText: string;
    actualText: string;
    passed: boolean;
  }>;
}

export interface BuildProposalAudit {
  niche: 'alien' | 'anti_meta_alien' | 'playable' | 'temporal_rent' | 'minimal';
  engineVerified: 'pob2' | 'ts_fast';
  /** PoB2 certificates from the legacy optimizer cover one active scenario unless explicitly upgraded. */
  verificationScope?: 'active_set' | 'both_weapon_sets';
  estimatedCostEx: number | null;
  respecPointsUsed: number;
  certificate: VerificationCertificate;
  synergyInteractions: Array<{
    elementsKo: string[];
    metric: 'dps' | 'ehp' | 'maxHit';
    soloDeltasPct: number[];
    combinedDeltaPct: number;
    synergyBonusPct: number;
    topBreakdownDiffs: string[];
  }>;
  playability: {
    grade: '실전 권장' | '조작감 주의';
    netManaPerSec: number;
    unbuffedRatioPct: number | null;
    physMaxHitRatio: number;
    actionsPerSec: number;
    flags: Array<{
      severity: 'warn' | 'info';
      code: 'oneshot_skew' | 'conditional_gap' | 'clunky_speed' | 'low_life_recovery' | 'price_unknown';
      detailKo: string;
    }>;
  };
  temporalPlan?: {
    currentLevel: number;
    targetLevel: number;
    rentNodeIds: string[];
    endgamePivotNodeIds: string[];
  };
}

export interface BuildProposalDelta {
  key: string;
  labelKo: string;
  before: number;
  after: number;
  delta: number;
  deltaPct: number | null;
  unit: '' | '%';
}

export interface WeaponSetProposalMetrics {
  dps: number;
  ehp: number;
  skill: string;
  warnings: string[];
  str?: number;
  dex?: number;
  int?: number;
  eleResPct?: number;
}

export interface WeaponSetProposalComparison {
  scope: 'set1' | 'set2' | 'both';
  engineVerified: 'pob2' | 'ts_fast';
  paidDelta: number;
  refundNodeCount: number;
  ordinaryBudget?: number | null;
  set1Cap?: number;
  set2Cap?: number;
  budgetSource?: 'character' | 'manual' | 'assumed_endgame' | 'unknown';
  budgetNoteKo?: string;
  set1: { before: WeaponSetProposalMetrics; after: WeaponSetProposalMetrics };
  set2: { before: WeaponSetProposalMetrics; after: WeaponSetProposalMetrics };
}

export interface PassiveOwnershipChange {
  nodeId: string;
  beforeOwner: PassiveTreeScope | null;
  afterOwner: PassiveTreeScope | null;
  action: 'add' | 'remove' | 'move';
}

export interface BuildProposal {
  id: string;
  titleKo: string;
  summaryKo: string;
  status: 'pending' | 'applied' | 'rejected';
  createdAt: number;
  baseFingerprint: string;
  operations: ProposalOp[];
  changesKo: string[];
  deltas: BuildProposalDelta[];
  /** Ownership-aware passive diff; includes moves where the union of node IDs is unchanged. */
  passiveChanges?: PassiveOwnershipChange[];
  /** Set I and II are never summed; each role is shown as an independent before/after scenario. */
  weaponSetComparison?: WeaponSetProposalComparison;
  /** Exact role/setup/boss/budget contract used to create and rebase a scoped planner proposal. */
  weaponSetPlanOptions?: WeaponSetPlanOptions;
  verification?: { engine: 'pob2'; commit: string | null; checkedAt: number };
  simulatedState?: Pob2BuildState;
  audit?: BuildProposalAudit;
}

export interface AiChatMessage {
  starterSimulation?: import('../ai/starterSimulation').StarterSimulation;
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  status: 'streaming' | 'done' | 'error' | 'cancelled';
  toolTraces: AiToolTrace[];
  surfaces: A2uiSurfaceState[];
  proposalIds: string[];
  provider?: AiProviderId;
  model?: string;
  statusNote?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

export interface AiChatThread {
  id: string;
  titleKo: string;
  buildNameTag: string;
  createdAt: number;
  updatedAt: number;
  messages: AiChatMessage[];
}

export interface AiToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AiToolCallPayload {
  callId: string;
  name: string;
  argumentsJson: string;
}

export interface AiWireMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: AiToolCallPayload[];
  toolCallId?: string;
}

export interface AiStreamEvent {
  requestId: string;
  kind: 'text_delta' | 'tool_call' | 'status' | 'done' | 'error' | 'cancelled';
  text?: string | null;
  toolCall?: AiToolCallPayload | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: 'local_coach',
  model: 'poe2-local-coach',
  reasoningEffort: 'medium',
  webSearchMode: 'auto',
  contextSlices: {
    buildSummary: true,
    gearAndGaps: true,
    recentDeaths: true,
    appraisedItem: false,
  },
};

export const DEFAULT_AI_AUTH_STATUS: AiAuthStatus = {
  openaiSiwcConnected: false,
  openaiSiwcPlanUsageGranted: false,
  openaiSiwcAccount: null,
  openaiSiwcExpiresAtMs: null,
  openaiApiKeySet: false,
  openaiApiKeyHint: null,
  anthropicApiKeySet: false,
  anthropicApiKeyHint: null,
  claudeCli: {
    installed: false,
    loggedIn: false,
    binaryPath: null,
    version: null,
    accountEmail: null,
    subscriptionType: null,
    planTier: null,
    authMethod: null,
    stage2Note: '데스크톱 앱에서 로컬 공식 Claude CLI 설치·로그인 상태를 자동 탐지합니다.',
  },
  desktopRuntime: false,
};
