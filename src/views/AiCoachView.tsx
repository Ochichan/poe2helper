import { spellIntrinsicForReport } from '../engine/spellIntrinsics';
import { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  GitCompareArrows,
  KeyRound,
  PanelLeft,
  PanelRight,
  ArrowUpRight,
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
import { isImeComposing } from '../utils/ime';
import { completeDpsText, scopedDpsLabel } from './build/CalculationCoverageNotice';
import { fmtCompact, fmtInt, fmtPct, headlineDps, pobNum } from './build/pobFormat';

// Keep room for the conversation before adding a second or third column.
function coachLayout() {
  if (typeof window === 'undefined' || window.innerWidth >= 1320) return 'wide';
  return window.innerWidth >= 1110 ? 'split' : 'single';
}

interface AiCoachViewProps {
  store: AppStore;
  onJumpToTreeNode?: (nodeId: string) => void;
}

export function AiCoachView({ store, onJumpToTreeNode }: AiCoachViewProps) {
  const [threadSearch, setThreadSearch] = useState('');
  const [confirmDeleteThreadId, setConfirmDeleteThreadId] = useState<string | null>(null);
  const [layout, setLayout] = useState(coachLayout);
  const [threadsOpen, setThreadsOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [side, setSide] = useState<'threads' | 'inspector' | null>(null);
  useEffect(() => {
    const resize = () => setLayout(coachLayout());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useEffect(() => setSide(null), [layout]);

  const showThreads = layout === 'wide' ? threadsOpen : side === 'threads';
  const showInspector = layout === 'single' ? side === 'inspector' : inspectorOpen && (layout === 'wide' || !showThreads);
  const chatVisible = layout !== 'single' || !side;
  const toggleInspector = () => {
    if (layout === 'single') setSide(showInspector ? null : 'inspector');
    else {
      setSide(null);
      setInspectorOpen(!showInspector);
    }
  };
  const [showCompareMatrix, setShowCompareMatrix] = useState(false);
  useEffect(() => {
    if (!store.aiProposals.length) setShowCompareMatrix(false);
  }, [store.aiProposals.length]);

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
  const build = store.pob2State;
  const activeSetup = build.skills.find(setup => setup.id === build.activeSkillSetupId);
  const skill = store.pob2Bundle?.gems.activeSkills.find(gem => gem.id === activeSetup?.activeSkillId);
  const supportNames = activeSetup?.supportIds.flatMap((id, index) => {
    if (!id || activeSetup.disabledSupportIndices?.includes(index)) return [];
    const gem = store.pob2Bundle?.gems.supportGems.find(candidate => candidate.id === id);
    return gem ? [gem.nameKo || gem.name] : [];
  }) ?? [];
  const comparing = showCompareMatrix && store.aiProposals.length > 0;
  const spell = spellIntrinsicForReport(rep);
  const preciseOutputs = store.pobPrecise?.view.available ? store.pobPrecise.view.outputs : null;
  const precisePlayer = preciseOutputs?.player ?? null;
  const preciseMinion = preciseOutputs?.minion ?? null;
  const scopedDps = !precisePlayer && rep?.calculation.completeDpsAvailable === false ? rep.calculation.scopedDps : null;
  const pendingCount = store.aiProposals.filter((p) => p.status === 'pending').length;

  return (
    <div className="view-container ai-view-wrap" onKeyDown={event => {
      if (event.key === 'Escape' && !isImeComposing(event)) {
        if (confirmDeleteThreadId) setConfirmDeleteThreadId(null);
        else if (threadSearch) setThreadSearch('');
        else if (comparing) setShowCompareMatrix(false);
        else setSide(null);
      }
    }}>
      <div className="page-header">
        <div className="ai-page-heading">
          <h1 className="page-title"><Sparkles size={21} />AI 빌드 코치</h1>
          <span className="ai-current-thread" title={activeThread?.titleKo}>{activeThread?.titleKo}</span>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={showThreads}
            aria-label={showThreads ? '대화 목록 숨기기' : '대화 목록 열기'}
            title="대화 목록"
            onClick={() => {
              if (layout === 'wide') setThreadsOpen(!threadsOpen);
              else setSide(showThreads ? null : 'threads');
            }}
          >
            <PanelLeft size={15} /><span>대화 목록</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="대화 내보내기"
            title="대화 내보내기"
            onClick={() => void handleExportThreadMd()}
            disabled={!activeThread || activeThread.messages.length === 0}
          >
            <Copy size={14} /><span>대화 내보내기</span>
          </button>
          {store.aiProposals.length > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${showCompareMatrix ? 'btn-primary' : ''}`}
              aria-label={`제안 한눈에 비교 (${store.aiProposals.length})`}
              title="제안 한눈에 비교"
              aria-expanded={showCompareMatrix}
              onClick={() => setShowCompareMatrix((v) => !v)}
            >
              <GitCompareArrows size={14} /><span>제안 비교 ({store.aiProposals.length})</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={showInspector}
            aria-label={showInspector ? '빌드 정보 숨기기' : '빌드 정보 보기'}
            title="빌드 정보 보기 또는 숨기기"
            onClick={toggleInspector}
          >
            <PanelRight size={15} /><span>빌드 정보</span>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            aria-label="구독 · API 연결"
            title="구독 · API 연결"
            onClick={() => store.setAiConnectionModalOpen(true)}
          >
            <KeyRound size={14} /><span>구독 · API 연결</span>
          </button>
        </div>
      </div>

      {comparing && (
        <section
          className="panel panel-body build-proposal-tray"
          aria-label="AI 제안 나란히 비교"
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

      <div className="ai-workspace" data-layout={layout}>
        {showThreads && <aside className="panel ai-threads-panel" aria-label="AI 대화 스레드 목록">
          <div className="panel-header" style={{ padding: '10px 12px', gap: 6 }}>
            <span className="panel-title">대화 목록 ({store.aiThreads.length})</span>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              aria-label="새 대화 시작"
              onClick={() => { setConfirmDeleteThreadId(null); store.createAiThread(); setSide(null); }}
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
                aria-label="대화·빌드 검색"
                placeholder="대화·빌드 검색…"
                value={threadSearch}
                onChange={(e) => setThreadSearch(e.target.value)}
              />
            </div>
          </div>
          <div className="ai-thread-list">
            {!filteredThreads.length && <p className="ai-no-threads">
              {threadSearch.trim() ? '검색 결과가 없습니다.' : '새 대화를 시작해 보세요.'}
            </p>}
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
                    aria-current={active ? 'true' : undefined}
                    onClick={() => { setConfirmDeleteThreadId(null); store.selectAiThread(th.id); setSide(null); }}
                  >
                    <div className="ai-thread-title">{th.titleKo}</div>
                    <div className="ai-thread-sub">
                      <span>{th.buildNameTag}</span>
                      <span className="num">{th.messages.length}건</span>
                    </div>
                  </button>
                  {confirmDeleteThreadId === th.id ? (
                    <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        aria-label={`${th.titleKo} 대화 삭제 확인`}
                        onClick={() => {
                          store.deleteAiThread(th.id);
                          setConfirmDeleteThreadId(null);
                        }}
                      >
                        삭제
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setConfirmDeleteThreadId(null)}
                      >
                        취소
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost ai-thread-del"
                      aria-label={`${th.titleKo} 대화 삭제`}
                      onClick={() => setConfirmDeleteThreadId(th.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </aside>}

        <section hidden={!chatVisible} className="panel ai-main-panel" aria-label="AI 채팅 및 A2UI 캔버스">
          <AiChatPane store={store} onJumpToTreeNode={onJumpToTreeNode} />
        </section>

        {showInspector && (
          <aside className="panel ai-inspector-panel" aria-label="실시간 빌드 및 AI 제안 인스펙터">
            <div className="panel-header" style={{ padding: '10px 12px' }}>
              <span className="panel-title">실시간 빌드 · 제안 ({pendingCount})</span>
              <span className="tag tag-quiet">
                {store.pob2State.patchMode === '1.0' || (store.pob2State.patchMode === undefined && store.pob2State.treeVersion === '1_0') ? '1.0 정복자' : '0.5 기준'}
              </span>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 12 }}>
              <div className="ai-build-summary">
                <div className="ai-build-name"><span className="num">Lv. {build.level}</span>{build.buildName}</div>
                <div>{skill?.nameKo || skill?.name || activeSetup?.nameKo || '선택한 스킬 없음'}
                  {activeSetup && ` · 젬 Lv. ${activeSetup.gemLevel}`}
                </div>
                {supportNames.length > 0 && (
                  <div className="ai-linked-gems" aria-label="연결된 보조 젬">{supportNames.join(' · ')}</div>
                )}
                <button type="button" className="ai-build-link" onClick={() => {
                  store.setBuildSubTab('skills');
                  store.setActiveView('build');
                }}>스킬과 링크 보기 <ArrowUpRight size={13} /></button>
              </div>
              <div className="ai-live-kpi-grid">
                {precisePlayer ? (
                  <>
                    {(() => {
                      const dps = headlineDps(
                        precisePlayer,
                        preciseOutputs?.mainSkill?.isMinion ? preciseMinion : null,
                      );
                      const minEle = Math.min(
                        pobNum(precisePlayer, 'FireResist') ?? 0,
                        pobNum(precisePlayer, 'ColdResist') ?? 0,
                        pobNum(precisePlayer, 'LightningResist') ?? 0,
                      );
                      return (
                        <>
                          <div className="ai-live-kpi">
                            <span className="kpi-label">PoB2 {dps.labelKo}</span>
                            <span className="kpi-value gold num">{fmtCompact(dps.value)}</span>
                          </div>
                          <div className="ai-live-kpi" title="실질 생존 체력 — 저항·방어도·회피를 합산해 버틸 수 있는 총 피해">
                            <span className="kpi-label">유효 체력 (EHP)</span>
                            <span className="kpi-value jade num">{fmtCompact(pobNum(precisePlayer, 'TotalEHP'))}</span>
                          </div>
                          <div className="ai-live-kpi">
                            <span className="kpi-label">원소/카오스 저항</span>
                            <span className="kpi-value num">
                              {fmtPct(minEle)} / {fmtPct(pobNum(precisePlayer, 'ChaosResist'))}
                            </span>
                          </div>
                          <div className="ai-live-kpi">
                            <span className="kpi-label">잔여 정신력</span>
                            <span className="kpi-value num">{fmtInt(pobNum(precisePlayer, 'SpiritUnreserved'))}</span>
                          </div>
                        </>
                      );
                    })()}
                  </>
                ) : (
                  <>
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
                  </>
                )}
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
                    상담 중 제안된 패시브·스킬·장비 변경안을 여기에서 비교할 수 있습니다.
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
