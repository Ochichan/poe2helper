import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyA2uiEnvelopes } from '../../ai/a2ui/processor';
import type { A2uiActionDispatch, A2uiSurfaceState } from '../../ai/a2ui/types';
import { runAiTurn } from '../../ai/orchestrator';
import {
  applyBuildProposal,
  fingerprintBuildState,
  previewProposalOnState,
  rebaseBuildProposal,
} from '../../ai/proposalEngine';
import {
  proposalRefreshCanCommit,
  registerProposalUnlessDeleted,
  removeDeletedProposalReferencesFromMessagePatch,
  removeProposalReferencesFromThreads,
} from '../../ai/proposalReferences';
import { AI_TOOL_DEFS, executeAiToolAsync, preciselyVerifyWeaponSetProposal } from '../../ai/toolRegistry';
import { verifyPath } from '../../ai/verifiedPath';
import type { BuildHistory } from '../../engine/buildCompareEngine';
import {
  disconnectAiProvider,
  fetchAiAuthStatus,
  fetchProviderModels,
  loginOpenAiSiwc,
  mergeClaudeCliReadiness,
  openAllowedExternalUrl,
  probeClaudeCli,
  saveAiApiKey,
} from '../../services/aiBridge';
import { isTauriRuntime, writeClipboard } from '../../services/nativeBridge';
import { hasPob2Engine } from '../../services/pob2Bridge';
import type { LoadedPob2Bundle } from '../../services/pob2DataLoader';
import type { A2uiEnvelope } from '../../ai/a2ui/types';
import {
  DEFAULT_AI_AUTH_STATUS,
  isValidModelId,
  supportsReasoningModel,
  type AiAuthStatus,
  type AiChatMessage,
  type AiChatThread,
  type AiModelDef,
  type AiProviderId,
  type AiSettings,
  type BuildProposal,
} from '../../types/ai';
import type { Pob2BuildState } from '../../types/pob2';
import type { SavedRegexSlot, ViewId } from '../../types/poe2';
import type { AppStore } from '../useAppStore';
import {
  createEmptyAiThread,
  loadPersistedAiModels,
  loadPersistedAiProposals,
  loadPersistedAiSettings,
  loadPersistedAiThreads,
  mergeProviderModelCatalog,
  STORAGE_KEY_AI_MODELS,
  STORAGE_KEY_AI_PROPOSALS,
  STORAGE_KEY_AI_SETTINGS,
  STORAGE_KEY_AI_THREADS,
  type PushToastFn,
} from './storePersistence';

export interface UseAiCoachSliceParams {
  pob2State: Pob2BuildState;
  pob2StateRef: React.MutableRefObject<Pob2BuildState>;
  setPob2State: (update: React.SetStateAction<Pob2BuildState>) => void;
  pob2Bundle: LoadedPob2Bundle | null;
  pobPreciseCommit: string | null | undefined;
  pob2HistoryState: BuildHistory;
  pob2HistoryRef: React.MutableRefObject<BuildHistory>;
  undoPob2Build: () => boolean;
  setPob2CompareRefState: React.Dispatch<
    React.SetStateAction<{
      labelKo: string;
      state: Pob2BuildState;
      proposalId?: string;
    } | null>
  >;
  setPob2CompareFromProposal: (proposalId: string) => boolean;
  aiProposalsRef: React.MutableRefObject<BuildProposal[]>;
  storeSelfRef: React.MutableRefObject<AppStore | null>;
  setAiDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveView: (view: ViewId) => void;
  setBuildSubTab: React.Dispatch<
    React.SetStateAction<
      'vault' | 'tree' | 'simulator' | 'skills' | 'gear' | 'config' | 'calcs' | 'trade' | 'guide' | 'compare' | 'history'
    >
  >;
  setCheatSheetId: (id: string) => void;
  saveRegexQuickslot: (slot: Omit<SavedRegexSlot, 'id'>) => void;
  pushToast: PushToastFn;
}

export interface AiCoachSlice {
  aiThreads: AiChatThread[];
  activeAiThreadId: string;
  aiConnectionModalOpen: boolean;
  setAiConnectionModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  aiSettings: AiSettings;
  updateAiSettings: (patch: Partial<AiSettings>) => void;
  aiAuthStatus: AiAuthStatus;
  refreshAiAuthStatus: () => Promise<AiAuthStatus>;
  aiModels: AiModelDef[];
  aiModelsLoading: boolean;
  aiModelsUpdatedAt: number | null;
  refreshAiModels: (
    targetProvider?: AiProviderId,
    authOverride?: AiAuthStatus,
  ) => Promise<{ updatedProviders: AiProviderId[]; models: AiModelDef[] }>;
  canUndoProposalId: string | null;
  currentBuildFingerprint: string;
  loginAiOpenAiSiwc: () => Promise<AiAuthStatus>;
  saveAiProviderApiKey: (provider: 'openai_api' | 'anthropic_api', apiKey: string) => Promise<AiAuthStatus>;
  disconnectAiProviderAccount: (provider: 'openai_siwc' | 'openai_api' | 'anthropic_api') => Promise<AiAuthStatus>;
  aiProposals: BuildProposal[];
  previewAiProposalId: string | null;
  setPreviewAiProposalId: React.Dispatch<React.SetStateAction<string | null>>;
  aiStreaming: boolean;
  aiTreeJumpRequest: { nodeId: string; nonce: number } | null;
  createAiThread: (titleKo?: string) => string;
  selectAiThread: (threadId: string) => void;
  deleteAiThread: (threadId: string) => void;
  sendAiMessage: (
    rawPrompt: string,
    opts?: { openDrawer?: boolean; jumpToAiView?: boolean; onAccepted?: () => void },
  ) => Promise<AiChatMessage | null>;
  cancelAiMessage: () => void;
  applyAiProposal: (proposalId: string) => { ok: boolean; errorKo?: string };
  rejectAiProposal: (proposalId: string) => void;
  deleteAiProposal: (proposalId: string) => { ok: boolean; errorKo?: string };
  rebaseAiProposal: (proposalId: string) => Promise<{ ok: boolean; errorKo?: string }>;
  updateA2uiSurfaceDataModel: (
    messageId: string,
    surfaceId: string,
    nextDataModel: Record<string, unknown>,
  ) => void;
  executeAiToolCommand: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{
    ok: boolean;
    labelKo: string;
    summaryKo: string;
    data: unknown;
    proposalId: string | null;
    a2uiSurfaceCount: number;
    a2uiEnvelopes?: A2uiEnvelope[];
    a2uiSurfaceIds?: string[];
  }>;
  dispatchA2uiAction: (
    dispatch: A2uiActionDispatch,
    helpers?: { onJumpToTreeNode?: (nodeId: string) => void },
  ) => Promise<{ ok: boolean; messageKo?: string }>;
}

export function useAiCoachSlice({
  pob2State,
  pob2StateRef,
  setPob2State,
  pob2Bundle,
  pobPreciseCommit,
  pob2HistoryState,
  pob2HistoryRef,
  undoPob2Build,
  setPob2CompareRefState,
  setPob2CompareFromProposal,
  aiProposalsRef,
  storeSelfRef,
  setAiDrawerOpen,
  setActiveView,
  setBuildSubTab,
  setCheatSheetId,
  saveRegexQuickslot,
  pushToast,
}: UseAiCoachSliceParams): AiCoachSlice {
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
  aiProposalsRef.current = aiProposals;
  const aiModelsRef = useRef(aiModels);
  aiModelsRef.current = aiModels;
  const aiAuthStatusRef = useRef(aiAuthStatus);
  aiAuthStatusRef.current = aiAuthStatus;
  const lastAppliedProposalUndoRef = useRef(lastAppliedProposalUndo);
  lastAppliedProposalUndoRef.current = lastAppliedProposalUndo;
  const deletedAiProposalIdsRef = useRef<Set<string>>(new Set());
  const aiAbortRef = useRef<AbortController | null>(null);

  const getLiveAiStore = useCallback((): AppStore => {
    if (!storeSelfRef.current) throw new Error('스토어 초기화 중');
    return storeSelfRef.current;
  }, [storeSelfRef]);

  const registerAiProposal = useCallback(
    (proposal: BuildProposal) => {
      if (deletedAiProposalIdsRef.current.has(proposal.id)) return;
      setAiProposals((prev) => {
        const next = registerProposalUnlessDeleted(prev, proposal, deletedAiProposalIdsRef.current);
        aiProposalsRef.current = next;
        return next;
      });
    },
    [aiProposalsRef],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const serialize = (maxThreads: number, maxMsgs: number, stripRich: boolean) =>
      aiThreads.slice(0, maxThreads).map((t) => ({
        ...t,
        messages: t.messages.slice(-maxMsgs).map((m) => ({
          ...m,
          status: m.status === 'streaming' ? 'cancelled' : m.status,
          ...(stripRich ? { surfaces: [], toolTraces: [] } : {}),
        })),
      }));
    const tiers: Array<[number, number, boolean]> = [
      [30, 60, false],
      [15, 25, true],
      [6, 12, true],
    ];
    for (const [maxT, maxM, stripRich] of tiers) {
      try {
        window.localStorage.setItem(STORAGE_KEY_AI_THREADS, JSON.stringify(serialize(maxT, maxM, stripRich)));
        break;
      } catch {
        // QuotaExceededError or storage limit: progressively trim older messages/surfaces and retry.
      }
    }
  }, [aiThreads]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY_AI_SETTINGS, JSON.stringify(aiSettings));
    } catch {
      // Ignore restricted/full storage
    }
  }, [aiSettings]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    for (const cap of [25, 10, 5]) {
      try {
        const compact = aiProposals.slice(0, cap).map(({ simulatedState: _sim, ...rest }) => rest);
        window.localStorage.setItem(STORAGE_KEY_AI_PROPOSALS, JSON.stringify(compact));
        break;
      } catch {
        // Retry with smaller proposal slice on QuotaExceededError
      }
    }
  }, [aiProposals]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY_AI_MODELS, JSON.stringify(aiModels));
    } catch {
      // Ignore restricted/full storage
    }
  }, [aiModels]);

  const currentBuildFingerprint = useMemo(() => fingerprintBuildState(pob2State), [pob2State]);

  // Reconcile lastAppliedProposalUndo when Ctrl+Z / History restores the build back to beforeFingerprint.
  useEffect(() => {
    const tracked = lastAppliedProposalUndoRef.current;
    if (!tracked || currentBuildFingerprint !== tracked.beforeFingerprint) return;
    lastAppliedProposalUndoRef.current = null;
    setLastAppliedProposalUndo(null);
    setAiProposals((prev) =>
      prev.map((p) => (p.id === tracked.proposalId && p.status === 'applied' ? { ...p, status: 'pending' } : p)),
    );
  }, [currentBuildFingerprint]);

  const canUndoProposalId = useMemo(() => {
    if (!lastAppliedProposalUndo) return null;
    const latestEntry = pob2HistoryState.past[pob2HistoryState.past.length - 1];
    if (!latestEntry) return null;
    const matchesCurrent = currentBuildFingerprint === lastAppliedProposalUndo.afterFingerprint;
    const matchesBefore = fingerprintBuildState(latestEntry.state) === lastAppliedProposalUndo.beforeFingerprint;
    return matchesCurrent && matchesBefore ? lastAppliedProposalUndo.proposalId : null;
  }, [lastAppliedProposalUndo, pob2HistoryState.past, currentBuildFingerprint]);

  const updateAiSettings = useCallback(
    (patch: Partial<AiSettings>) => {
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
    },
    [pushToast],
  );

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
        '로그인되었으나 구독 연동 권한이 없습니다. Plus/Pro 구독 확인 또는 API 키 탭을 이용해 주세요.',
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
        `${provider === 'openai_api' ? 'OpenAI' : 'Anthropic'} API 키 보안 저장 완료`,
        `최신 모델(${topModel}) 동기화 완료 · 키는 이 PC 보안 저장소에만 보관됩니다.`,
      );
      return status;
    },
    [refreshAiModels, updateAiSettings, pushToast],
  );

  const disconnectAiProviderAccount = useCallback(
    async (provider: 'openai_siwc' | 'openai_api' | 'anthropic_api') => {
      const status = await disconnectAiProvider(provider);
      aiAuthStatusRef.current = status;
      setAiAuthStatus(status);
      if (aiSettingsRef.current.provider === provider) {
        updateAiSettings({ provider: 'local_coach', model: 'poe2-local-coach' });
      }
      pushToast('gold', 'AI 계정 연결 해제', '이 PC 보안 저장소에 있던 인증 정보를 삭제했습니다.');
      return status;
    },
    [updateAiSettings, pushToast],
  );

  const createAiThread = useCallback(
    (titleKo?: string) => {
      const thread = createEmptyAiThread(pob2StateRef.current.buildName, titleKo?.trim() || '새 PoE 2 빌드 상담');
      setAiThreads((prev) => [thread, ...prev].slice(0, 30));
      setActiveAiThreadId(thread.id);
      return thread.id;
    },
    [pob2StateRef],
  );

  const selectAiThread = useCallback((threadId: string) => {
    if (aiThreadsRef.current.some((t) => t.id === threadId)) {
      setActiveAiThreadId(threadId);
    }
  }, []);

  const deleteAiThread = useCallback(
    (threadId: string) => {
      const target = aiThreadsRef.current.find((t) => t.id === threadId);
      const isStreamingDeleted =
        Boolean(aiAbortRef.current) &&
        (activeAiThreadIdRef.current === threadId || Boolean(target?.messages.some((m) => m.status === 'streaming')));
      if (isStreamingDeleted && aiAbortRef.current) {
        aiAbortRef.current.abort();
        aiAbortRef.current = null;
        setAiStreaming(false);
      }
      const remaining = aiThreadsRef.current.filter((t) => t.id !== threadId);
      if (remaining.length === 0) {
        const fresh = createEmptyAiThread(pob2StateRef.current.buildName);
        aiThreadsRef.current = [fresh];
        activeAiThreadIdRef.current = fresh.id;
        setAiThreads([fresh]);
        setActiveAiThreadId(fresh.id);
        return;
      }
      aiThreadsRef.current = remaining;
      setAiThreads(remaining);
      if (activeAiThreadIdRef.current === threadId) {
        activeAiThreadIdRef.current = remaining[0].id;
        setActiveAiThreadId(remaining[0].id);
      }
    },
    [pob2StateRef],
  );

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
          pushToast('crimson', '이전 빌드 기준 AI 제안 거부됨', applied.errorKo ?? '빌드가 변경되어 제안을 적용할 수 없습니다.');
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
    [aiProposalsRef, pob2Bundle, pob2StateRef, setPob2State, pushToast],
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
            threadId = createAiThread('추천 카드');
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
    [createAiThread, getLiveAiStore, registerAiProposal, storeSelfRef],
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
      const proposal = aiProposalsRef.current.find((candidate) => candidate.id === proposalId);
      if (!proposal) return { ok: false, errorKo: `제안(${proposalId})을 찾을 수 없습니다.` };

      deletedAiProposalIdsRef.current.add(proposalId);
      const remaining = aiProposalsRef.current.filter((candidate) => candidate.id !== proposalId);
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

      const title =
        proposal.status === 'applied'
          ? '적용된 AI 제안 기록 삭제'
          : proposal.status === 'rejected'
            ? '기각된 AI 제안 삭제'
            : '대기 AI 제안 삭제';
      const detail =
        proposal.status === 'applied'
          ? '제안 기록만 삭제했습니다. 이미 적용된 빌드 변경과 빌드 기록은 그대로 유지됩니다.'
          : '제안 기록과 연결된 미리보기·비교 카드를 삭제했습니다.';
      pushToast('gold', title, detail);
      return { ok: true };
    },
    [aiProposalsRef, pushToast, setPob2CompareRefState],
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
          const result = await verifyPath(pob2Bundle, base, op.nodeId, pobPreciseCommit ?? null);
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
      if (
        fingerprintBuildState(pob2StateRef.current) !== updated.baseFingerprint ||
        !proposalRefreshCanCommit(aiProposalsRef.current, proposal)
      ) {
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
    [aiProposalsRef, pob2Bundle, pob2StateRef, pobPreciseCommit, pushToast],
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
      opts?: { openDrawer?: boolean; jumpToAiView?: boolean; onAccepted?: () => void },
    ): Promise<AiChatMessage | null> => {
      const prompt = rawPrompt.trim();
      if (!prompt) return null;
      const liveStore = storeSelfRef.current;
      if (!liveStore) return null;

      if (opts?.jumpToAiView) {
        setActiveView('ai');
      } else if (opts?.openDrawer && liveStore.activeView !== 'ai') {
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
      opts?.onAccepted?.();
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
          store: liveStore,
          getStore: getLiveAiStore,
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
        patchAssistant({
          ...cleanedResult,
          status: cleanedResult.status ?? 'done',
          statusNote: undefined,
        });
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
    [createAiThread, getLiveAiStore, pob2StateRef, pushToast, registerAiProposal, setActiveView, setAiDrawerOpen, storeSelfRef],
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
                | 'simulator'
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
          return { ok: false, messageKo: '지원하지 않는 추천 카드 동작입니다.' };
      }
    },
    [
      aiProposalsRef,
      applyAiProposal,
      rejectAiProposal,
      deleteAiProposal,
      rebaseAiProposal,
      setPob2CompareFromProposal,
      pob2Bundle,
      pob2HistoryRef,
      pob2StateRef,
      undoPob2Build,
      setBuildSubTab,
      setActiveView,
      setCheatSheetId,
      pushToast,
      saveRegexQuickslot,
      sendAiMessage,
    ],
  );

  return {
    aiThreads,
    activeAiThreadId,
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
}
