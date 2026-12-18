import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Globe,
  KeyRound,
  Loader2,
  RefreshCw,
  Send,
  ArrowDown,
  ArrowUpRight,
  ShieldCheck,
  Waypoints,
  Gem,
  Activity,
  Scale,
  ClipboardList,
  type LucideIcon,
  Square,
  Wrench,
} from 'lucide-react';
import { isSurfaceRenderable } from '../ai/a2ui/processor';
import { A2uiSurfaceRenderer } from '../ai/a2ui/SurfaceRenderer';
import { AiProposalCard } from './AiProposalDeck';
import { readClipboard } from '../services/nativeBridge';
import { useQuestionDraft } from '../store/aiDrafts';
import type { AppStore } from '../store/useAppStore';
import { isImeComposing } from '../utils/ime';
import {
  isValidModelId,
  supportsReasoningModel,
  type AiProviderId,
  type AiReasoningEffort,
  type AiWebSearchMode,
} from '../types/ai';
import { CoachSimulationStart, CurrentBuildSimulation, StarterResults } from './CoachSimulation';
import { simulationModel, starterPrompt } from '../ai/coachSimulation';
import { AiMarkdown } from './AiMarkdown';
import { buildDpsSummary, completeDpsText } from '../views/build/CalculationCoverageNotice';

interface AiChatPaneProps {
  store: AppStore;
  compact?: boolean;
  onJumpToTreeNode?: (nodeId: string) => void;
}

const QUICK_PROMPTS: Array<{ id: string; icon: LucideIcon; titleKo: string; descKo: string; prompt: string }> = [
  {
    id: 'qp-survive',
    icon: ShieldCheck,
    titleKo: '생존력 진단',
    descKo: '저항과 유효 체력에서 취약한 부분 찾기',
    prompt: '현재 빌드의 생존 취약점과 EHP를 올릴 최적 패시브 경로를 분석하고 제안해 줘.',
  },
  {
    id: 'qp-dps',
    icon: Waypoints,
    titleKo: '다음 패시브 선택',
    descKo: '포인트당 피해 증가량과 투자 경로 비교',
    prompt: '현재 빌드에서 DPS 효율이 가장 높은 다음 패시브 노드를 찾아 경로를 제안해 줘.',
  },
  {
    id: 'qp-skills',
    icon: Gem,
    titleKo: '스킬 링크 최적화',
    descKo: '주력 스킬에 맞는 보조 젬 조합 찾기',
    prompt: '현재 주력 스킬의 서포트 젬 링크를 평가하고 최적화 제안을 만들어 줘.',
  },
  {
    id: 'qp-deaths',
    icon: Activity,
    titleKo: '사망 기록 분석',
    descKo: '반복되는 위험 요소와 보완 방법 확인',
    prompt: '최근 사망 로그 원인을 분석하고 위험한 경로석 모드 제외 정규식을 만들어 줘.',
  },
  {
    id: 'qp-trade',
    icon: Scale,
    titleKo: '장비 업그레이드',
    descKo: '장비 옵션의 기여도와 거래 검색 조건 비교',
    prompt: '현재 빌드에서 무기 업그레이드 거래 가중치와 공식 거래소 검색 링크를 계산해 줘.',
  },
  {
    id: 'qp-consult',
    icon: ClipboardList,
    titleKo: '1.0 맞춤 빌드 상담',
    descKo: '목표와 예산에 맞춰 새 빌드 설계',
    prompt: '새 빌드 상담 폼을 열어서 내 조건에 맞는 1.0 빌드를 추천해 줘.',
  },
];

const PROVIDER_BADGE_KO: Record<AiProviderId, string> = {
  openai_siwc: 'ChatGPT 구독',
  openai_api: 'OpenAI API',
  anthropic_api: 'Anthropic API',
  claude_cli: 'Claude CLI',
  local_coach: '무료 내장 코치',
};

export function AiChatPane({ store, compact = false, onJumpToTreeNode }: AiChatPaneProps) {
  const [paste, setPaste] = useState<{ threadId: string; text: string } | null>(null);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [customModelOpen, setCustomModelOpen] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const activeThread = useMemo(
    () => store.aiThreads.find((t) => t.id === store.activeAiThreadId) ?? store.aiThreads[0],
    [store.aiThreads, store.activeAiThreadId],
  );
  const threadId = activeThread?.id ?? store.activeAiThreadId;
  const { draft, setDraft, drafts } = useQuestionDraft(threadId);
  const pasteSeq = useRef(0);
  useLayoutEffect(() => {
    setPaste(null);
    return () => { pasteSeq.current++; };
  }, [threadId, drafts]);
  const messages = activeThread?.messages ?? [];

  const [readingHistory, setReadingHistory] = useState(false);
  // null means the reader has left the live edge.
  const followedTop = useRef<number | null>(0);
  const lastMessageId = messages.at(-1)?.id;

  function scrollToLatest() {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = messages.length ? el.scrollHeight : 0;
    followedTop.current = el.scrollTop;
    setReadingHistory(false);
  }

  function shouldFollow(el: HTMLDivElement) {
    if (!el.clientHeight) return false;
    const atBottom = el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
    // A scroll can precede its event in the same frame. Compare with our last
    // write so that growth below the reader isn't mistaken for an upward scroll.
    if (!atBottom && (followedTop.current === null || el.scrollTop < followedTop.current - 1)) {
      followedTop.current = null;
      const comparison = el.querySelector('.ai-msg-assistant:last-child .ai-simulation-start');
      setReadingHistory(!comparison || comparison.getBoundingClientRect().top > el.getBoundingClientRect().bottom);
      return false;
    }
    if (atBottom) {
      followedTop.current = el.scrollTop;
      setReadingHistory(false);
    }
    return true;
  }

  useLayoutEffect(() => {
    scrollToLatest();
  }, [activeThread?.id, lastMessageId]);

  // Follow streaming text, tool cards and panel resizes until the reader scrolls up.
  useEffect(() => {
    const el = scrollRef.current;
    if (!lastMessageId || !el?.firstElementChild) return;
    const observer = new ResizeObserver(() => {
      if (shouldFollow(el)) scrollToLatest();
    });
    observer.observe(el);
    observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [lastMessageId]);

  // Long comparisons should open at the first recommendation, even on a small screen.
  const last = messages.at(-1);
  const comparisonReady = last?.status === 'done' && last.model === simulationModel && (last.starterSimulation || last.proposalIds.length > 0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!comparisonReady || !el || followedTop.current === null) return;
    const reply = el.querySelector('.ai-msg-assistant:last-child');
    if (!reply) return;
    el.scrollTop += reply.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
    if (el.scrollHeight - el.clientHeight - el.scrollTop > 1) {
      followedTop.current = null;
      setReadingHistory(false);
    }
  }, [comparisonReady, lastMessageId]);

  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if (!trimmed || store.aiStreaming) return;
    pasteSeq.current++;
    setPaste(null);
    await store.sendAiMessage(trimmed, { onAccepted: drafts.onAccepted(threadId) });
  };

  const handlePasteItemQuestion = async () => {
    const seq = ++pasteSeq.current;
    const text = await readClipboard();
    if (pasteSeq.current !== seq) return;
    if (!text || text.trim().length < 10) {
      store.pushToast('gold', '아이템 붙여넣기 안내', '인게임에서 Ctrl+C로 아이템을 복사한 뒤 다시 클릭하거나 직접 붙여넣으세요.');
      return;
    }
    const question = `방금 복사한 아래 PoE 2 아이템을 내 현재 빌드와 비교해서 업그레이드인지 분석해 줘:\n\n${text.trim()}`;
    if (drafts.read(threadId)) setPaste({ threadId, text: question });
    else setDraft(question);
  };

  const providerReady = (p: AiProviderId): boolean => {
    if (p === 'local_coach') return true;
    if (p === 'openai_siwc') {
      return store.aiAuthStatus.openaiSiwcConnected && store.aiAuthStatus.openaiSiwcPlanUsageGranted;
    }
    if (p === 'openai_api') return store.aiAuthStatus.openaiApiKeySet;
    if (p === 'anthropic_api') return store.aiAuthStatus.anthropicApiKeySet;
    if (p === 'claude_cli') {
      return store.aiAuthStatus.claudeCli.installed && store.aiAuthStatus.claudeCli.loggedIn;
    }
    return false;
  };

  const cycleWebSearch = () => {
    const order: AiWebSearchMode[] = ['auto', 'on', 'off'];
    const idx = order.indexOf(store.aiSettings.webSearchMode);
    store.updateAiSettings({ webSearchMode: order[(idx + 1) % order.length] });
  };

  const cycleReasoningEffort = () => {
    const order: AiReasoningEffort[] = ['low', 'medium', 'high'];
    const idx = order.indexOf(store.aiSettings.reasoningEffort);
    store.updateAiSettings({ reasoningEffort: order[(idx + 1) % order.length] });
  };

  const activeModelDef = useMemo(
    () =>
      store.aiModels.find(
        (m) => m.provider === store.aiSettings.provider && m.id === store.aiSettings.model,
      ),
    [store.aiModels, store.aiSettings.provider, store.aiSettings.model],
  );
  const activeSupportsReasoning =
    activeModelDef?.supportsReasoningEffort ??
    supportsReasoningModel(store.aiSettings.provider, store.aiSettings.model);

  const reasoningLabel =
    store.aiSettings.reasoningEffort === 'low'
      ? '추론: 낮음'
      : store.aiSettings.reasoningEffort === 'high'
        ? '추론: 높음'
        : '추론: 보통';

  const applyCustomModel = () => {
    const cleaned = customModelDraft.trim();
    if (!isValidModelId(cleaned)) {
      store.pushToast(
        'gold',
        '모델 ID 형식 확인',
        '영문·숫자·(-_.:)만 사용한 1~80자 모델 ID(선행 하이픈·:: 제외, 예: gpt-6.2-astra)를 입력하세요.',
      );
      return;
    }
    store.updateAiSettings({ provider: store.aiSettings.provider, model: cleaned });
    setCustomModelOpen(false);
    setCustomModelDraft('');
  };

  const webSearchLabel =
    store.aiSettings.webSearchMode === 'auto'
      ? '웹검색: 자동'
      : store.aiSettings.webSearchMode === 'on'
        ? '웹검색: 항상'
        : '웹검색: 끄기';

  const selectedModelValue = `${store.aiSettings.provider}::${store.aiSettings.model}`;
  const hasSelectedInCatalog = store.aiModels.some(
    (m) => `${m.provider}::${m.id}` === selectedModelValue,
  );

  return (
    <div className={`ai-chat-pane ${compact ? 'compact' : ''}`}>
      <div className="ai-toolbar">
        <div className="ai-toolbar-left">
          <select
            className="select ai-model-select"
            aria-label="AI 모델 선택"
            value={selectedModelValue}
            onChange={(e) => {
              if (e.target.value === '__connect__') {
                store.setAiConnectionModalOpen(true);
                return;
              }
              if (e.target.value === '__custom__') {
                setCustomModelDraft(
                  store.aiSettings.provider === 'local_coach' ? '' : store.aiSettings.model,
                );
                setCustomModelOpen(true);
                return;
              }
              const [provider, model] = e.target.value.split('::') as [AiProviderId, string];
              setCustomModelOpen(false);
              if (!providerReady(provider)) {
                store.setAiConnectionModalOpen(true);
                return;
              }
              store.updateAiSettings({ provider, model });
            }}
          >
            {!hasSelectedInCatalog && (
              <option value={selectedModelValue}>
                {store.aiSettings.model} (직접 지정)
              </option>
            )}
            {store.aiModels
              .filter((m) => store.displayPrefs?.uiMode === 'expert' || providerReady(m.provider) || `${m.provider}::${m.id}` === selectedModelValue)
              .map((m) => (
                <option key={`${m.provider}::${m.id}`} value={`${m.provider}::${m.id}`}>
                  {m.labelKo} {providerReady(m.provider) ? '✓' : '(연결 필요)'}
                </option>
              ))}
            <option value="__connect__">+ ChatGPT · Claude 계정 연결하기…</option>
            {store.displayPrefs?.uiMode === 'expert' && store.aiSettings.provider !== 'local_coach' && (
              <option value="__custom__">+ 직접 모델 ID 입력…</option>
            )}
          </select>

          {store.aiSettings.provider !== 'local_coach' && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              aria-label="최신 AI 모델 목록 동기화"
              title="연결된 프로바이더의 최신 모델 목록을 자동으로 가져옵니다"
              disabled={store.aiModelsLoading}
              onClick={() => void store.refreshAiModels()}
            >
              <RefreshCw size={12} className={store.aiModelsLoading ? 'spin' : ''} />
            </button>
          )}

          {compact && <button
            type="button"
            className="btn btn-sm"
            aria-label="AI 구독 및 API 연결 설정"
            onClick={() => store.setAiConnectionModalOpen(true)}
          >
            <KeyRound size={12} />
            연결 설정
          </button>}
        </div>

        {store.aiSettings.provider !== 'local_coach' && (
          <div className="ai-toolbar-right">
            {activeSupportsReasoning && (
              <button
                type="button"
                className="filter-chip active"
                aria-label="AI 추론 강도 전환"
                title="GPT-5/6, o-시리즈, Claude CLI 추론 강도(낮음/보통/높음)를 전환합니다"
                onClick={cycleReasoningEffort}
              >
                <Brain size={11} />
                {reasoningLabel}
              </button>
            )}
            <button
              type="button"
              className={`filter-chip ${store.aiSettings.webSearchMode !== 'off' ? 'active' : ''}`}
              aria-label="PoE 2 1.0 웹 검색 모드 전환"
              onClick={cycleWebSearch}
            >
              <Globe size={11} />
              {webSearchLabel}
            </button>
          </div>
        )}
      </div>

      {customModelOpen && store.aiSettings.provider !== 'local_coach' && (
        <div className="ai-custom-model-bar" role="region" aria-label="사용자 지정 모델 ID 입력">
          <input
            type="text"
            className="input ai-custom-model-input mono"
            aria-label="직접 지정할 모델 ID"
            placeholder="모델 ID 입력 (예: gpt-6.2-astra, gpt-6.2-sol, o5-mini)"
            value={customModelDraft}
            onChange={(e) => setCustomModelDraft(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                applyCustomModel();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setCustomModelOpen(false);
              }
            }}
          />
          <button type="button" className="btn btn-sm btn-primary" onClick={applyCustomModel}>
            적용
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setCustomModelOpen(false)}
          >
            취소
          </button>
        </div>
      )}

      {store.aiSettings.provider !== 'local_coach' && (
        <div className="ai-context-bar" aria-label="AI 자동 컨텍스트 포함 항목">
          <span className="ai-context-label">상담에 포함</span>
          {(
            [
              { key: 'buildSummary', label: '현재 빌드' },
              { key: 'gearAndGaps', label: '장비 · 부족 스탯' },
              { key: 'recentDeaths', label: '사망 기록' },
              { key: 'appraisedItem', label: '감정한 아이템' },
            ] as const
          ).map((item) => {
            const on = store.aiSettings.contextSlices[item.key];
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={on}
                className={`ai-ctx-chip ${on ? 'active' : ''}`}
                onClick={() =>
                  store.updateAiSettings({
                    contextSlices: { ...store.aiSettings.contextSlices, [item.key]: !on },
                  })
                }
              >
                {on && <Check size={10} strokeWidth={3} />}
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      <div className="ai-messages-scroll" ref={scrollRef} aria-label="AI 대화 내용"
        onScroll={event => shouldFollow(event.currentTarget)}
      >
        {messages.length === 0 ? (
          <div className="ai-welcome">
            <div className="ai-welcome-head">
              <h2 className="ai-welcome-title">무엇을 개선해 볼까요?</h2>
              <p className="ai-welcome-sub">
                <strong>{store.pob2State.buildName}</strong>
                {(() => {
                  const pOut = store.pobPrecise?.view.available ? store.pobPrecise.view.outputs : undefined;
                  const pActor = pOut?.mainSkill?.isMinion ? pOut.minion : pOut?.player;
                  const pDps = pOut
                    ? [
                        pOut.fullDps?.combinedDPS,
                        pOut.player?.FullDPS,
                        pActor?.CombinedDPS,
                        pActor?.TotalDPS,
                        pOut.player?.CombinedDPS,
                        pOut.player?.TotalDPS,
                      ]
                        .map((v) => Number(v ?? 0))
                        .find((n) => Number.isFinite(n) && n > 0) ?? 0
                    : 0;
                  const pEhp = pOut?.player ? Number(pOut.player.TotalEHP ?? 0) : 0;
                  if (pOut && (pDps > 0 || pEhp > 0)) {
                    return (
                      <span>
                        {`${pOut.mainSkill?.isMinion ? '소환수 초당 피해(DPS)' : '초당 피해(DPS)'} ${Math.round(pDps).toLocaleString()} · 생존력 ${Math.round(pEhp).toLocaleString()}`}
                      </span>
                    );
                  }
                  if (!store.pob2Report) return null;
                  return (
                    <span>
                      {store.pob2Report.calculation.completeDpsAvailable
                        ? `초당 피해 ${completeDpsText(store.pob2Report)} · 생존력 ${store.pob2Report.overallEhp.toLocaleString()}`
                        : buildDpsSummary(store.pob2Report)}
                    </span>
                  );
                })()}
              </p>
              {store.aiSettings.provider === 'local_coach' && (
                <div className="sub-card" style={{ marginTop: 8, padding: '8px 12px', fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <span>
                    현재 <strong>무료 내장 코치</strong>(초보 Q&amp;A · 빠른 질문 · 스타터 비교)를 사용 중입니다. 자유로운 한국어 심층 대화는 ChatGPT 또는 Claude 연결 시 지원됩니다.
                  </span>
                  <button type="button" className="btn btn-sm" onClick={() => store.setAiConnectionModalOpen(true)}>
                    ChatGPT · Claude 연결
                  </button>
                </div>
              )}
            </div>
            <CoachSimulationStart store={store} />
            <div className={`ai-quick-grid ${compact ? 'compact' : ''}`}>
              {QUICK_PROMPTS.map((qp) => (
                <button
                  key={qp.id}
                  type="button"
                  className="ai-quick-card"
                  disabled={store.aiStreaming}
                  onClick={() => void store.sendAiMessage(qp.prompt)}
                >
                  <qp.icon size={19} aria-hidden="true" />
                  <span>
                    <span className="ai-quick-title">{qp.titleKo}</span>
                    <span className="ai-quick-desc">{qp.descKo}</span>
                  </span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="ai-message-list">
            {messages.map((msg, index) => {
              const isUser = msg.role === 'user';
              const tracesOpen = expandedTraces[msg.id] ?? false;
              return (
                <article
                  key={msg.id}
                  className={`ai-msg ${isUser ? 'ai-msg-user' : 'ai-msg-assistant'}`}
                  data-role={msg.role}
                >
                  <div className={msg.model === simulationModel ? 'ai-msg-meta ai-simulation-start' : 'ai-msg-meta'}>
                    <span className="ai-msg-author">
                      {isUser ? '나' : `AI 코치 · ${PROVIDER_BADGE_KO[msg.provider ?? store.aiSettings.provider]}`}
                    </span>
                    {!isUser && msg.model && msg.model !== 'poe2-local-coach' && (
                      <span className="tag tag-quiet mono">{msg.model}</span>
                    )}
                    {msg.status === 'streaming' && (
                      <span className="ai-status-pill" role="status">
                        <Loader2 size={11} className="spin" />
                        {msg.statusNote ?? '생성 중…'}
                      </span>
                    )}
                    {msg.status === 'error' && <span className="tag tag-crimson">오류</span>}
                    {msg.status === 'cancelled' && <span className="tag tag-quiet">중단됨</span>}
                  </div>

                  {!isUser && msg.toolTraces.length > 0 && (
                    <div className="ai-trace-box">
                      <button
                        type="button"
                        className="ai-trace-toggle"
                        aria-expanded={tracesOpen}
                        onClick={() =>
                          setExpandedTraces((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                        }
                      >
                        {tracesOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <Wrench size={11} />
                        <span>계산기·도구 {msg.toolTraces.length}회 실행</span>
                      </button>
                      {tracesOpen && (
                        <div className="ai-trace-list">
                          {msg.toolTraces.map((tr) => (
                            <div key={tr.id} className="ai-trace-row">
                              <span className={`tag ${tr.status === 'ok' ? 'tag-jade' : tr.status === 'error' ? 'tag-crimson' : 'tag-gold'}`}>
                                {tr.labelKo}
                              </span>
                              <span className="ai-trace-summary">{tr.summaryKo ?? tr.name}</span>
                              {tr.durationMs !== undefined && (
                                <span className="mono ai-trace-ms">{tr.durationMs}ms</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {msg.content && (
                    <div className="ai-msg-body">
                      {isUser ? <div className="ai-user-text">{msg.content}</div> : <AiMarkdown content={msg.content} />}
                    </div>
                  )}

                  {!isUser && (msg.status === 'error' || msg.status === 'cancelled') && messages[index - 1]?.role === 'user' && (
                    <button type="button" className="btn btn-sm" disabled={store.aiStreaming}
                      onClick={() => void store.sendAiMessage(messages[index - 1].content)}>
                      <RefreshCw size={13}/> 이전 질문 다시 보내기
                    </button>
                  )}

                  {!isUser && msg.starterSimulation && <StarterResults result={msg.starterSimulation} store={store} />}

                  {!isUser && (() => {
                    const renderableSurfaces = msg.surfaces.filter(isSurfaceRenderable);
                    const coveredProposalIds = new Set<string>();
                    for (const surf of renderableSurfaces) {
                      for (const comp of Object.values(surf.components)) {
                        if (comp.componentType === 'BuildDiffCard') {
                          const pid = comp.properties?.proposalId;
                          if (typeof pid === 'string' && pid.trim()) coveredProposalIds.add(pid.trim());
                        }
                      }
                    }
                    const orphanProposals = msg.proposalIds
                      .filter((id) => !coveredProposalIds.has(id))
                      .map((id) => store.aiProposals.find((p) => p.id === id))
                      .filter((p): p is NonNullable<typeof p> => Boolean(p));

                    if (renderableSurfaces.length === 0 && orphanProposals.length === 0) return null;
                    return (
                      <div className="ai-surfaces-stack">
                        {renderableSurfaces.map((surface) => (
                          <A2uiSurfaceRenderer
                            key={surface.surfaceId}
                            surface={surface}
                            proposals={store.aiProposals}
                            completeDpsAvailable={
                              store.pob2Report?.calculation.completeDpsAvailable ?? false
                            }
                            currentBuildFingerprint={store.currentBuildFingerprint}
                            canUndoProposalId={store.canUndoProposalId}
                            onDispatchAction={(dispatch) => {
                              void store.dispatchA2uiAction(dispatch, { onJumpToTreeNode });
                            }}
                            onUpdateDataModel={(surfaceId, nextDataModel) => {
                              store.updateA2uiSurfaceDataModel(msg.id, surfaceId, nextDataModel);
                            }}
                          />
                        ))}
                        {orphanProposals.map((prop) => (
                          <AiProposalCard
                            key={prop.id}
                            proposal={prop}
                            store={store}
                            compact={compact}
                            onJumpToTreeNode={onJumpToTreeNode}
                          />
                        ))}
                      </div>
                    );
                  })()}
                </article>
              );
            })}
          </div>
        )}
      </div>

      <div className="ai-composer">
        {messages.length > 0 && readingHistory && (
          <button type="button" className="btn btn-sm ai-latest" onClick={scrollToLatest}>
            <ArrowDown size={13} />최신 대화
          </button>
        )}
        {paste && paste.threadId === threadId && (
          <div role="group" aria-label="작성 중인 질문에 아이템 넣기" className="road-actions">
            <strong>작성 중인 질문이 있어요.</strong>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => {
              setDraft(draft + '\n\n' + paste.text);
              setPaste(null);
            }}>현재 글에 추가</button>
            <button type="button" className="btn btn-sm" onClick={() => { setDraft(paste.text); setPaste(null); }}>바꾸기</button>
            <button type="button" className="btn btn-sm" onClick={() => setPaste(null)}>취소</button>
          </div>
        )}
        <textarea
          className="ai-composer-input"
          rows={2}
          aria-label="AI 빌드 코치에게 질문 입력"
          placeholder={
            store.aiSettings.provider === 'local_coach'
              ? '예: "생존력 진단해 줘", "다음 패시브 추천", "무기 업그레이드 검색"…'
              : '빌드, 장비, 스킬에 대해 자유롭게 물어보세요…'
          }
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !isImeComposing(e)) {
              e.preventDefault();
              void handleSubmit();
            }
          }}
        />
        <div className="ai-composer-actions">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-label="복사 아이템 질문"
            title="인게임 Ctrl+C 아이템을 붙여넣어 비교 질문 작성"
            onClick={() => void handlePasteItemQuestion()}
          >
            <ClipboardPaste size={12} />
            <span className="ai-paste-label">복사 아이템 질문</span>
          </button>

          {messages.length > 0 && <button type="button" className="btn btn-sm btn-ghost" aria-label="스타터 자동 비교"
            disabled={store.aiStreaming} onClick={() => void store.sendAiMessage(starterPrompt('easy'))}>
            <span className="ai-long-label">스타터 자동 비교</span><span className="ai-short-label">스타터</span>
          </button>}
          <CurrentBuildSimulation store={store} />
          <div className="ai-send-actions">
            <span className="ai-key-hint">Enter 전송 · Shift + Enter 줄바꿈</span>
            {store.aiStreaming ? (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => store.cancelAiMessage()}
              >
                <Square size={11} />
                생성 중단
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!draft.trim()}
                title={!draft.trim() ? '질문을 입력해 주세요' : '질문 전송 (Enter)'}
                onClick={() => void handleSubmit()}
              >
                <Send size={12} />
                전송
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
