import { spellIntrinsicForReport } from '../engine/spellIntrinsics';
import { useMemo, useState } from 'react';
import {
  Copy,
  GitCompareArrows,
  KeyRound,
  MessageSquarePlus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { AiChatPane } from '../components/AiChatPane';
import { AiProposalCard, AiProposalCompareMatrix } from '../components/AiProposalDeck';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { completeDpsText, scopedDpsLabel } from './build/CalculationCoverageNotice';

interface AiCoachViewProps {
  store: AppStore;
  onJumpToTreeNode?: (nodeId: string) => void;
}

export function AiCoachView({ store, onJumpToTreeNode }: AiCoachViewProps) {
  const [threadSearch, setThreadSearch] = useState('');
  const [showInspector, setShowInspector] = useState(true);
  const [showCompareMatrix, setShowCompareMatrix] = useState(false);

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
  const spell = spellIntrinsicForReport(rep);
  const scopedDps = rep?.calculation.completeDpsAvailable === false ? rep.calculation.scopedDps : null;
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
            <span>1.0 빌드 가이드를 상담하고 장비·스킬 변경을 비교합니다. 0.5는 정밀 계산, 1.0은 검증된 범위 제한 수치만 사용합니다.</span>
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
          {store.aiProposals.length > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${showCompareMatrix ? 'btn-primary' : ''}`}
              aria-expanded={showCompareMatrix}
              onClick={() => setShowCompareMatrix((v) => !v)}
            >
              <GitCompareArrows size={12} />
              제안 한눈에 비교 ({store.aiProposals.length})
            </button>
          )}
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

      {showCompareMatrix && store.aiProposals.length > 0 && (
        <section
          className="panel panel-body build-proposal-tray"
          aria-label="AI 제안 나란히 비교"
          style={{ marginBottom: 10 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <GitCompareArrows size={14} style={{ color: 'var(--gold)' }} />
              <strong style={{ fontSize: 13.5 }}>AI 빌드 제안 한눈에 비교</strong>
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  store.setBuildSubTab('compare');
                  store.setActiveView('build');
                }}
              >
                빌드 비교 탭에서 보기
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-label="제안 비교표 닫기"
                onClick={() => setShowCompareMatrix(false)}
              >
                <X size={13} />
              </button>
            </div>
          </div>
          <AiProposalCompareMatrix store={store} onJumpToTreeNode={onJumpToTreeNode} />
        </section>
      )}

      <div className={`ai-workspace ${showInspector ? 'with-inspector' : ''}`}>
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

        <section className="panel ai-main-panel" aria-label="AI 채팅 및 A2UI 캔버스">
          <AiChatPane store={store} onJumpToTreeNode={onJumpToTreeNode} />
        </section>

        {showInspector && (
          <aside className="panel ai-inspector-panel" aria-label="실시간 빌드 및 AI 제안 인스펙터">
            <div className="panel-header" style={{ padding: '10px 12px' }}>
              <span className="panel-title">실시간 빌드 · 제안 ({pendingCount})</span>
              <span className="tag tag-quiet">{store.pob2State.patchMode ?? '0.5'}</span>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 12 }}>
              <div className="ai-live-kpi-grid">
                <div className="ai-live-kpi">
                  <span className="kpi-label">{spell ? `주문 기본 적중 · 젬 Lv.${spell.level}` : scopedDps ? scopedDpsLabel(scopedDps.scope, rep?.calculation.weaponPhysicalRateModel) : '유효 DPS'}</span>
                  <span className="kpi-value gold num">
                    {spell ? `${spell.minHit}–${spell.maxHit}` : scopedDps ? (scopedDps.value !== null ? `${scopedDps.value.toLocaleString()} DPS` : '범위 제한 값 없음') : completeDpsText(rep)}
                  </span>
                </div>
                <div className="ai-live-kpi">
                  <span className="kpi-label">{scopedDps ? 'DPS 계산 범위' : '유효 체력'}</span>
                  <span className="kpi-value jade num">
                    {scopedDps
                      ? `전체 캐릭터 제외${scopedDps.includesSupports ? ' · 검증 보조 포함' : ' · 보조 제외'}`
                      : rep ? rep.overallEhp.toLocaleString() : '-'}
                  </span>
                </div>
                <div className="ai-live-kpi">
                  <span className="kpi-label">원소/카오스 저항</span>
                  <span className="kpi-value num">
                    {rep?.calculation.completeDpsAvailable === false ? '검증 범위 외' : rep ? `${rep.eleResPct}% / ${rep.chaosResPct}%` : '-'}
                  </span>
                </div>
                <div className="ai-live-kpi">
                  <span className="kpi-label">잔여 정신력</span>
                  <span className="kpi-value num">{rep?.calculation.completeDpsAvailable === false ? '검증 범위 외' : rep ? rep.freeSpirit : '-'}</span>
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 6 }}>
                  <div className="ai-section-label">빌드 변경 제안 기록 ({store.aiProposals.length})</div>
                  {store.aiProposals.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        store.setBuildSubTab('compare');
                        store.setActiveView('build');
                      }}
                    >
                      <GitCompareArrows size={11} />
                      비교 탭
                    </button>
                  )}
                </div>
                {store.aiProposals.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '6px 0 0' }}>
                    AI가 패시브·스킬·장비 변경안을 시뮬레이션하면 이곳과 채팅 A2UI 카드에 표시됩니다.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {store.aiProposals.slice(0, 10).map((prop) => (
                      <AiProposalCard
                        key={prop.id}
                        proposal={prop}
                        store={store}
                        compact
                        onJumpToTreeNode={onJumpToTreeNode}
                      />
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
