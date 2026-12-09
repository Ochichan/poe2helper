import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  MessageSquarePlus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { AiChatPane } from '../components/AiChatPane';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';

interface AiCoachViewProps {
  store: AppStore;
  onJumpToTreeNode?: (nodeId: string) => void;
}

export function AiCoachView({ store, onJumpToTreeNode }: AiCoachViewProps) {
  const [threadSearch, setThreadSearch] = useState('');
  const [showInspector, setShowInspector] = useState(true);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return store.aiThreads;
    return store.aiThreads.filter(
      (t) =>
        t.titleKo.toLowerCase().includes(q) ||
        t.buildNameTag.toLowerCase().includes(q),
    );
  }, [store.aiThreads, threadSearch]);

  const activeThread = useMemo(
    () => store.aiThreads.find((t) => t.id === store.activeAiThreadId) ?? store.aiThreads[0],
    [store.aiThreads, store.activeAiThreadId],
  );

  const handleExportThreadMd = async () => {
    if (!activeThread) return;
    const lines = [
      `# ${activeThread.titleKo}`,
      `> 빌드: ${activeThread.buildNameTag} · 메시지 ${activeThread.messages.length}건`,
      '',
      ...activeThread.messages.flatMap((m) => [
        `## ${m.role === 'user' ? '유저' : 'AI 빌드 코치'}`,
        m.content,
        '',
      ]),
    ];
    const ok = await writeClipboard(lines.join('\n'));
    store.pushToast(ok ? 'jade' : 'crimson', ok ? '대화 마크다운 복사 완료' : '복사 실패', activeThread.titleKo);
  };

  const rep = store.pob2Report;
  const pendingCount = store.aiProposals.filter((p) => p.status === 'pending').length;

  return (
    <div className="view-container ai-view-wrap">
      <div className="page-header" style={{ marginBottom: 10 }}>
        <div className="page-title-block">
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={18} style={{ color: 'var(--gold)' }} />
            AI 빌드 코치 · A2UI 워크스테이션
          </h1>
          <div className="inline-summary">
            <span>OpenAI ChatGPT 구독 OAuth · Claude 로컬 CLI 구독(MCP 샌드박스) · API 키 · 내장 로컬 엔진으로 PoE 2 1.0 빌드를 실시간 계산기 검증과 함께 설계합니다.</span>
          </div>
        </div>
        <div className="page-actions" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void handleExportThreadMd()}
            disabled={!activeThread || activeThread.messages.length === 0}
          >
            <Copy size={12} />
            대화 내보내기
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowInspector((v) => !v)}
          >
            {showInspector ? '인스펙터 숨김' : '빌드 인스펙터'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => store.setAiConnectionModalOpen(true)}
          >
            <KeyRound size={12} />
            구독 · API 연결
          </button>
        </div>
      </div>

      <div className={`ai-workspace ${showInspector ? 'with-inspector' : ''}`}>
        {/* Left: Threads */}
        <aside className="panel ai-threads-panel" aria-label="AI 대화 스레드 목록">
          <div className="panel-header" style={{ padding: '10px 12px', gap: 6 }}>
            <span className="panel-title">대화 목록 ({store.aiThreads.length})</span>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              aria-label="새 AI 대화 시작"
              onClick={() => store.createAiThread()}
            >
              <MessageSquarePlus size={12} />
              새 대화
            </button>
          </div>
          <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--border-subtle)' }}>
            <div style={{ position: 'relative' }}>
              <Search
                size={12}
                style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
              />
              <input
                className="input"
                style={{ width: '100%', paddingLeft: 26, fontSize: 12 }}
                placeholder="대화·빌드 검색…"
                value={threadSearch}
                onChange={(e) => setThreadSearch(e.target.value)}
              />
            </div>
          </div>
          <div className="ai-thread-list">
            {filteredThreads.map((th) => {
              const active = th.id === store.activeAiThreadId;
              return (
                <div
                  key={th.id}
                  className={`ai-thread-item ${active ? 'active' : ''}`}
                >
                  <button
                    type="button"
                    className="ai-thread-select"
                    onClick={() => store.selectAiThread(th.id)}
                  >
                    <div className="ai-thread-title">{th.titleKo}</div>
                    <div className="ai-thread-sub">
                      <span>{th.buildNameTag}</span>
                      <span className="num">{th.messages.length}건</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost ai-thread-del"
                    aria-label={`${th.titleKo} 대화 삭제`}
                    onClick={() => store.deleteAiThread(th.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Center: Main Chat & A2UI Canvas */}
        <section className="panel ai-main-panel" aria-label="AI 채팅 및 A2UI 캔버스">
          <AiChatPane store={store} onJumpToTreeNode={onJumpToTreeNode} />
        </section>

        {/* Right: Live Build KPI + Proposal Queue Inspector */}
        {showInspector && (
          <aside className="panel ai-inspector-panel" aria-label="실시간 빌드 및 AI 제안 인스펙터">
            <div className="panel-header" style={{ padding: '10px 12px' }}>
              <span className="panel-title">실시간 빌드 · 제안 ({pendingCount})</span>
              <span className="tag tag-quiet">{store.pob2State.patchMode ?? '0.5'}</span>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 12 }}>
              <div className="ai-live-kpi-grid">
                <div className="ai-live-kpi">
                  <span className="kpi-label">유효 DPS</span>
                  <span className="kpi-value gold num">{rep ? rep.effectiveDps.toLocaleString() : '-'}</span>
                </div>
                <div className="ai-live-kpi">
                  <span className="kpi-label">유효 체력</span>
                  <span className="kpi-value jade num">{rep ? rep.overallEhp.toLocaleString() : '-'}</span>
                </div>
                <div className="ai-live-kpi">
                  <span className="kpi-label">원소/카오스 저항</span>
                  <span className="kpi-value num">
                    {rep ? `${rep.eleResPct}% / ${rep.chaosResPct}%` : '-'}
                  </span>
                </div>
                <div className="ai-live-kpi">
                  <span className="kpi-label">잔여 정신력</span>
                  <span className="kpi-value num">{rep ? rep.freeSpirit : '-'}</span>
                </div>
              </div>

              <div>
                <div className="ai-section-label">빌드 변경 제안 기록 ({store.aiProposals.length})</div>
                {store.aiProposals.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '6px 0 0' }}>
                    AI가 패시브·스킬·장비 변경안을 시뮬레이션하면 이곳과 채팅 A2UI 카드에 표시됩니다.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
                    {store.aiProposals.slice(0, 8).map((prop) => (
                      <div key={prop.id} className="ai-prop-mini">
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'center' }}>
                          <strong style={{ fontSize: 12.5 }}>{prop.titleKo}</strong>
                          <span
                            className={`tag ${
                              prop.status === 'applied'
                                ? 'tag-jade'
                                : prop.status === 'rejected'
                                  ? 'tag-crimson'
                                  : 'tag-gold'
                            }`}
                          >
                            {prop.status === 'applied' ? '적용됨' : prop.status === 'rejected' ? '기각됨' : '대기'}
                          </span>
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                          {prop.changesKo.slice(0, 2).join(' · ')}
                        </div>
                        <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                          {prop.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => store.applyAiProposal(prop.id)}
                              >
                                <Check size={11} />
                                적용
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={() => store.rejectAiProposal(prop.id)}
                              >
                                <X size={11} />
                                기각
                              </button>
                            </>
                          )}
                          {prop.status === 'applied' && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={store.canUndoProposalId !== prop.id}
                              title={
                                store.canUndoProposalId !== prop.id
                                  ? '이후 다른 빌드 변경이 있어 이 제안만 단독 실행 취소할 수 없습니다.'
                                  : '이 제안의 빌드 변경 사항을 즉시 되돌립니다.'
                              }
                              onClick={() =>
                                void store.dispatchA2uiAction({
                                  surfaceId: 'inspector',
                                  call: { function: 'undoLastBuildChange', arguments: { proposalId: prop.id } },
                                  resolvedArgs: { proposalId: prop.id },
                                })
                              }
                            >
                              <RotateCcw size={11} />
                              실행 취소
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
