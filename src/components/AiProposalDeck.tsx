import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  GitBranch,
  GitCompareArrows,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { previewProposalOnState, type ProposalPreviewResult } from '../ai/proposalEngine';
import type { AppStore } from '../store/useAppStore';
import type { BuildProposal, BuildProposalDelta } from '../types/ai';
import type { Pob2CalcReport } from '../types/pob2';
import { CalculationCoverageNotice } from '../views/build/CalculationCoverageNotice';

function formatDeltaShort(d: BuildProposalDelta): string {
  if (d.delta === 0) return `${d.after.toLocaleString()}${d.unit}`;
  const sign = d.delta > 0 ? '+' : '';
  const pct =
    d.deltaPct !== null && d.unit !== '%'
      ? ` (${d.deltaPct > 0 ? '+' : ''}${d.deltaPct.toFixed(1)}%)`
      : '';
  return `${sign}${d.delta.toLocaleString()}${d.unit}${pct}`;
}

function deltaToneClass(delta: number): string {
  if (delta > 0) return 'jade';
  if (delta < 0) return 'crimson';
  return '';
}

function hasPassiveTreeChange(proposal: BuildProposal): boolean {
  return proposal.operations.some(
    (op) =>
      op.kind === 'allocate_node_path' ||
      op.kind === 'unallocate_node' ||
      op.kind === 'respec_tree' ||
      op.kind === 'set_anoint' ||
      op.kind === 'socket_jewel',
  );
}

interface AiProposalCardProps {
  proposal: BuildProposal;
  store: AppStore;
  compact?: boolean;
  defaultExpanded?: boolean;
  onJumpToTreeNode?: (nodeId: string) => void;
  onAfterNavigate?: () => void;
}

export function AiProposalCard({
  proposal,
  store,
  compact = false,
  defaultExpanded = false,
  onJumpToTreeNode,
  onAfterNavigate,
}: AiProposalCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const isStale =
    proposal.status === 'pending' &&
    Boolean(store.currentBuildFingerprint) &&
    proposal.baseFingerprint !== store.currentBuildFingerprint;

  const isPreviewing = store.previewAiProposalId === proposal.id;
  const isComparing = store.pob2CompareRef?.proposalId === proposal.id;
  const tsFullCalcAvailable = store.pob2Report?.calculation.completeDpsAvailable ?? true;
  const fullCalculationAvailable = tsFullCalcAvailable || Boolean(proposal.verification);

  const livePreview = useMemo<ProposalPreviewResult | null>(() => {
    if (!store.pob2Bundle || !tsFullCalcAvailable) return null;
    if (!isStale && proposal.deltas.length > 0 && !expanded) return null;
    return previewProposalOnState(store.pob2Bundle, store.pob2State, proposal);
  }, [store.pob2Bundle, store.pob2State, proposal, isStale, expanded, tsFullCalcAvailable]);

  const effectiveDeltas = isStale && livePreview ? livePreview.deltas : proposal.deltas;
  const effectiveChanges = isStale && livePreview ? livePreview.changesKo : proposal.changesKo;
  const keyDeltas = fullCalculationAvailable ? effectiveDeltas.slice(0, compact ? 4 : 4) : [];
  const treeRelated = hasPassiveTreeChange(proposal);
  const canToggleDetails = effectiveChanges.length > 2 || effectiveDeltas.length > 0;

  const handlePreviewOnTree = () => {
    if (isPreviewing && store.activeView === 'build' && store.buildSubTab === 'tree') {
      store.setPreviewAiProposalId(null);
      return;
    }
    void store.dispatchA2uiAction(
      {
        surfaceId: 'proposal-card',
        call: { function: 'previewProposalOnTree', arguments: { proposalId: proposal.id } },
        resolvedArgs: { proposalId: proposal.id },
      },
      { onJumpToTreeNode },
    );
    onAfterNavigate?.();
  };

  const handleOpenCompare = () => {
    void store.dispatchA2uiAction({
      surfaceId: 'proposal-card',
      call: { function: 'compareProposal', arguments: { proposalId: proposal.id } },
      resolvedArgs: { proposalId: proposal.id },
    });
    onAfterNavigate?.();
  };

  return (
    <article
      className={`ai-prop-card ${isPreviewing ? 'is-previewing' : ''} ${proposal.status === 'rejected' ? 'is-rejected' : ''}`}
      data-proposal-id={proposal.id}
    >
      <header className="ai-prop-head">
        <div className="ai-prop-title-wrap">
          <div className="ai-prop-title">
            <Sparkles size={13} style={{ color: 'var(--gold)', flexShrink: 0 }} />
            <span>{proposal.titleKo}</span>
          </div>
          {proposal.summaryKo && <p className="ai-prop-summary">{proposal.summaryKo}</p>}
        </div>
        <div className="ai-prop-badges">
          {isPreviewing && <span className="tag tag-sky">트리 미리보기</span>}
          {isComparing && <span className="tag tag-gold">비교 중</span>}
          {isStale && <span className="tag tag-quiet">기준 변경됨</span>}
          <span
            className={`tag ${
              proposal.status === 'applied'
                ? 'tag-jade'
                : proposal.status === 'rejected'
                  ? 'tag-crimson'
                  : 'tag-gold'
            }`}
          >
            {proposal.status === 'applied' ? '적용됨' : proposal.status === 'rejected' ? '기각됨' : '대기'}
          </span>
        </div>
      </header>

      {!fullCalculationAvailable && (
        <div className="a2ui-stale-note">
          1.0 전체 계산이 검증되지 않아 이 제안의 수치, 재계산, 최적화 적용을 사용할 수 없습니다. 제안 기록은 그대로 보존됩니다.
        </div>
      )}

      {keyDeltas.length > 0 && (
        <div className={`ai-prop-kpi-grid ${compact ? 'compact' : ''}`}>
          {keyDeltas.map((d) => (
            <div key={d.key} className="ai-prop-kpi">
              <span className="ai-prop-kpi-label">{d.labelKo}</span>
              <span className="ai-prop-kpi-after num">
                {d.after.toLocaleString()}
                {d.unit}
              </span>
              <span className={`ai-prop-kpi-delta num ${deltaToneClass(d.delta)}`}>
                {d.delta === 0 ? '변동 없음' : formatDeltaShort(d)}
              </span>
            </div>
          ))}
        </div>
      )}

      {fullCalculationAvailable && !isStale && proposal.weaponSetComparison && (
        <div className="table-x-scroll" aria-label="무기 세트별 제안 비교">
          <div className="ai-prop-summary">
            일반 추가 지출 {proposal.weaponSetComparison.paidDelta}P · 환불 {proposal.weaponSetComparison.refundNodeCount}P ·{' '}
            {proposal.weaponSetComparison.engineVerified === 'pob2' ? 'PoB2 정밀 검산' : 'TS 고속 추정'}
          </div>
          {proposal.weaponSetComparison.budgetNoteKo && (
            <div className="a2ui-stale-note">예산 출처: {proposal.weaponSetComparison.budgetNoteKo}</div>
          )}
          <table className="data-table a2ui-table">
            <thead>
              <tr>
                <th>역할</th>
                <th>선택 스킬</th>
                <th className="right">DPS 전 → 후</th>
                <th className="right">EHP 전 → 후</th>
              </tr>
            </thead>
            <tbody>
              {(['set1', 'set2'] as const).map((setKey, index) => {
                const comparison = proposal.weaponSetComparison![setKey];
                const warnings = [...new Set([...comparison.before.warnings, ...comparison.after.warnings])];
                const preset = index === 0
                  ? proposal.weaponSetPlanOptions?.set1BossPreset
                  : proposal.weaponSetPlanOptions?.set2BossPreset;
                const scenarioKo = preset === 'pinnacle' ? '피너클 보스' : preset === 'map_boss' ? '맵 보스' : preset === 'campaign_boss' ? '캠페인 보스' : '현재 설정';
                return (
                  <tr key={setKey}>
                    <td>무기 {index === 0 ? 'I' : 'II'}</td>
                    <td>
                      {comparison.after.skill} <span className="muted">· {scenarioKo}</span>
                      {warnings.length > 0 && <div className="muted">경고: {warnings.join(' · ')}</div>}
                    </td>
                    <td className="right num">
                      {comparison.before.dps.toLocaleString()} → {comparison.after.dps.toLocaleString()}
                    </td>
                    <td className="right num">
                      {comparison.before.ehp.toLocaleString()} → {comparison.after.ehp.toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {effectiveChanges.length > 0 && (
        <ul className="ai-prop-changes">
          {(expanded ? effectiveChanges : effectiveChanges.slice(0, 3)).map((line, idx) => (
            <li key={idx}>{line}</li>
          ))}
          {!expanded && effectiveChanges.length > 3 && (
            <li className="ai-prop-more-hint">외 {effectiveChanges.length - 3}건 더 있음</li>
          )}
        </ul>
      )}

      {fullCalculationAvailable && expanded && effectiveDeltas.length > 0 && (
        <div className="table-x-scroll">
          <table className="data-table a2ui-table">
            <thead>
              <tr>
                <th>지표</th>
                <th className="right">변경 전</th>
                <th className="right">변경 후</th>
                <th className="right">변화</th>
              </tr>
            </thead>
            <tbody>
              {effectiveDeltas.map((d) => (
                <tr key={d.key}>
                  <td>{d.labelKo}</td>
                  <td className="right num">
                    {d.before.toLocaleString()}
                    {d.unit}
                  </td>
                  <td className="right num">
                    {d.after.toLocaleString()}
                    {d.unit}
                  </td>
                  <td className={`right num ${deltaToneClass(d.delta)}`}>{formatDeltaShort(d)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {isStale && (
        <div className="a2ui-stale-note">
          이후 빌드가 변경되어 바로 적용할 수 없습니다. <strong>재계산</strong>을 누르면 현재 빌드 기준 수치로 갱신됩니다.
        </div>
      )}

      <div className="ai-prop-actions">
        {fullCalculationAvailable && proposal.status === 'pending' && !isStale && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => {
              const res = store.applyAiProposal(proposal.id);
              if (!res.ok) {
                store.pushToast('crimson', 'AI 제안 적용 실패', res.errorKo ?? '제안을 적용할 수 없습니다.');
              }
            }}
          >
            <Check size={11} />
            적용
          </button>
        )}
        {fullCalculationAvailable && proposal.status === 'pending' && isStale && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={async () => {
              const res = await store.rebaseAiProposal(proposal.id);
              if (!res.ok) {
                store.pushToast('crimson', 'AI 제안 재계산 실패', res.errorKo ?? '제안을 재계산할 수 없습니다.');
              }
            }}
          >
            <RefreshCw size={11} />
            현재 빌드로 재계산
          </button>
        )}
        {proposal.status === 'applied' && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={store.canUndoProposalId !== proposal.id}
            title={
              store.canUndoProposalId !== proposal.id
                ? '이후 다른 빌드 변경이 있어 이 제안만 단독 실행 취소할 수 없습니다.'
                : '이 제안의 빌드 변경 사항을 즉시 되돌립니다.'
            }
            onClick={() =>
              void store.dispatchA2uiAction({
                surfaceId: 'proposal-card',
                call: { function: 'undoLastBuildChange', arguments: { proposalId: proposal.id } },
                resolvedArgs: { proposalId: proposal.id },
              })
            }
          >
            <RotateCcw size={11} />
            실행 취소
          </button>
        )}
        {treeRelated && (
          <button
            type="button"
            className={`btn btn-sm ${isPreviewing ? 'btn-sky' : ''}`}
            onClick={handlePreviewOnTree}
          >
            {isPreviewing ? <Eye size={11} /> : <GitBranch size={11} />}
            {isPreviewing ? '미리보기 중' : '트리 미리보기'}
          </button>
        )}
        <button type="button" className="btn btn-sm" onClick={handleOpenCompare}>
          <GitCompareArrows size={11} />
          상세 비교
        </button>
        {canToggleDetails && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            {expanded ? '접기' : '상세'}
          </button>
        )}
        {proposal.status === 'pending' && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => store.rejectAiProposal(proposal.id)}
          >
            <X size={11} />
            기각
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          aria-label={`제안 삭제: ${proposal.titleKo}`}
          title={
            proposal.status === 'applied'
              ? '제안 기록만 삭제합니다. 이미 적용된 빌드 변경은 유지됩니다.'
              : '이 제안 기록을 삭제합니다.'
          }
          onClick={() => store.deleteAiProposal(proposal.id)}
        >
          <Trash2 size={11} />
          삭제
        </button>
      </div>
    </article>
  );
}

interface MatrixMetricSpec {
  key: keyof Pob2CalcReport;
  labelKo: string;
  unit: '' | '%';
}

const MATRIX_METRICS: MatrixMetricSpec[] = [
  { key: 'effectiveDps', labelKo: '유효 DPS', unit: '' },
  { key: 'overallEhp', labelKo: '유효 체력 (EHP)', unit: '' },
  { key: 'totalLife', labelKo: '최대 생명력', unit: '' },
  { key: 'totalEs', labelKo: '에너지 보호막', unit: '' },
  { key: 'eleResPct', labelKo: '최저 원소 저항', unit: '%' },
  { key: 'chaosResPct', labelKo: '카오스 저항', unit: '%' },
  { key: 'physMaxHit', labelKo: '물리 최대 피격', unit: '' },
  { key: 'freeSpirit', labelKo: '잔여 정신력', unit: '' },
];

interface AiProposalCompareMatrixProps {
  store: AppStore;
  onJumpToTreeNode?: (nodeId: string) => void;
  onSelectProposalForDetail?: (proposalId: string) => void;
  maxProposals?: number;
}

export function AiProposalCompareMatrix({
  store,
  onJumpToTreeNode,
  onSelectProposalForDetail,
  maxProposals = 6,
}: AiProposalCompareMatrixProps) {
  const [includeRejected, setIncludeRejected] = useState(false);

  const visibleProposals = useMemo(() => {
    const filtered = includeRejected
      ? store.aiProposals
      : store.aiProposals.filter((p) => p.status !== 'rejected');
    return filtered.slice(0, maxProposals);
  }, [store.aiProposals, includeRejected, maxProposals]);

  const rejectedCount = useMemo(
    () => store.aiProposals.filter((p) => p.status === 'rejected').length,
    [store.aiProposals],
  );

  const previews = useMemo(() => {
    if (!store.pob2Bundle || store.pob2Report?.calculation.completeDpsAvailable === false) return [];
    return visibleProposals.map((proposal) => ({
      proposal,
      preview: previewProposalOnState(store.pob2Bundle!, store.pob2State, proposal),
    }));
  }, [store.pob2Bundle, store.pob2Report?.calculation.completeDpsAvailable, store.pob2State, visibleProposals]);

  const baseReport = store.pob2Report;

  if (!store.pob2Bundle || !baseReport) {
    return null;
  }

  if (!baseReport.calculation.completeDpsAvailable) {
    const verifiedProposals = visibleProposals.filter((p) => Boolean(p.verification));
    if (verifiedProposals.length > 0) {
      return (
        <div className="ai-matrix-wrap" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="ai-matrix-toolbar">
            <span className="ai-matrix-caption">
              PoB2 정밀 엔진으로 검증된 1.0 AI 제안 <strong>{verifiedProposals.length}건</strong>을 바로 비교·적용할 수 있습니다.
            </span>
          </div>
          {verifiedProposals.map((proposal) => (
            <AiProposalCard
              key={proposal.id}
              proposal={proposal}
              store={store}
              defaultExpanded
              onJumpToTreeNode={onJumpToTreeNode}
            />
          ))}
        </div>
      );
    }
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <CalculationCoverageNotice report={baseReport} compact />
        <div className="ai-prop-empty">
          1.0 전체 계산 의미론이 검증되기 전에는 수치 기반 AI 제안 비교·재계산·최적화 적용을 제공하지 않습니다.
        </div>
      </div>
    );
  }

  if (store.aiProposals.length === 0) {
    return (
      <div className="ai-prop-empty">
        아직 AI 빌드 코치가 생성한 변경 제안이 없습니다. AI 코치에게 빌드 개선이나 비교안을 요청하면 이곳에서 나란히 비교할 수 있습니다.
      </div>
    );
  }

  return (
    <div className="ai-matrix-wrap">
      <div className="ai-matrix-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="ai-matrix-caption">
            현재 빌드(<strong>{store.pob2State.buildName}</strong>) 기준으로 AI 제안 {previews.length}건을 나란히 비교합니다.
          </span>
        </div>
        {rejectedCount > 0 && (
          <label className="ai-matrix-toggle">
            <input
              type="checkbox"
              checked={includeRejected}
              onChange={(e) => setIncludeRejected(e.target.checked)}
            />
            기각된 제안 포함 ({rejectedCount})
          </label>
        )}
      </div>

      {previews.length === 0 ? (
        <div className="ai-prop-empty">표시할 대기/적용 제안이 없습니다. 위에서 &ldquo;기각된 제안 포함&rdquo;을 켜서 확인할 수 있습니다.</div>
      ) : (
        <div className="table-x-scroll">
          <table className="data-table compact ai-matrix-table">
            <thead>
              <tr>
                <th scope="col" className="ai-matrix-metric-col">
                  비교 항목
                </th>
                <th scope="col" className="right ai-matrix-base-col">
                  <div className="ai-matrix-col-head">
                    <span className="ai-matrix-col-title">현재 빌드</span>
                    <span className="tag tag-quiet">기준</span>
                  </div>
                </th>
                {previews.map(({ proposal, preview }) => {
                  const isPreviewing = store.previewAiProposalId === proposal.id;
                  const isComparing = store.pob2CompareRef?.proposalId === proposal.id;
                  return (
                    <th key={proposal.id} scope="col" className="right ai-matrix-prop-col">
                      <div className="ai-matrix-col-head">
                        <span className="ai-matrix-col-title" title={proposal.summaryKo || proposal.titleKo}>
                          {proposal.titleKo}
                        </span>
                        <div className="ai-matrix-col-badges">
                          {isPreviewing && <span className="tag tag-sky">미리보기</span>}
                          {isComparing && <span className="tag tag-gold">상세 비교</span>}
                          {preview.isStale && proposal.status === 'pending' && (
                            <span className="tag tag-quiet">기준 변경됨</span>
                          )}
                          <span
                            className={`tag ${
                              proposal.status === 'applied'
                                ? 'tag-jade'
                                : proposal.status === 'rejected'
                                  ? 'tag-crimson'
                                  : 'tag-gold'
                            }`}
                          >
                            {proposal.status === 'applied' ? '적용됨' : proposal.status === 'rejected' ? '기각됨' : '대기'}
                          </span>
                        </div>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {MATRIX_METRICS.map((spec) => {
                const baseVal = Number(baseReport[spec.key]);
                const afterVals = previews.map(({ preview }) => Number(preview.afterReport[spec.key]));
                const maxVal = afterVals.length > 0 ? Math.max(...afterVals) : baseVal;
                const hasBest = previews.length > 1 && maxVal > baseVal;
                return (
                  <tr key={spec.key}>
                    <th scope="row" className="ai-matrix-metric-cell">
                      {spec.labelKo}
                    </th>
                    <td className="right num ai-matrix-base-cell">
                      {baseVal.toLocaleString()}
                      {spec.unit}
                    </td>
                    {previews.map(({ proposal }, idx) => {
                      const val = afterVals[idx];
                      const delta = val - baseVal;
                      const pct =
                        baseVal !== 0 && delta !== 0 && spec.unit !== '%'
                          ? ((delta / Math.abs(baseVal)) * 100).toFixed(1)
                          : null;
                      const isBest = hasBest && val === maxVal;
                      return (
                        <td
                          key={proposal.id}
                          className={`right num ai-matrix-val-cell ${isBest ? 'is-best' : ''}`}
                        >
                          <div className="ai-matrix-main-val">
                            {val.toLocaleString()}
                            {spec.unit}
                          </div>
                          <div className={`ai-matrix-sub-delta ${deltaToneClass(delta)}`}>
                            {delta === 0
                              ? '—'
                              : `${delta > 0 ? '+' : ''}${delta.toLocaleString()}${spec.unit}${
                                  pct !== null ? ` (${Number(pct) > 0 ? '+' : ''}${pct}%)` : ''
                                }`}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}

              <tr>
                <th scope="row" className="ai-matrix-metric-cell">
                  패시브 변화
                </th>
                <td className="right num ai-matrix-base-cell">
                  {baseReport.allocatedPassiveCount}P
                </td>
                {previews.map(({ proposal, preview }) => (
                  <td key={proposal.id} className="right num ai-matrix-val-cell">
                    {preview.addedNodeIds.length === 0 && preview.removedNodeIds.length === 0 ? (
                      <span style={{ color: 'var(--text-muted)' }}>변동 없음</span>
                    ) : (
                      <span>
                        {preview.addedNodeIds.length > 0 && (
                          <span className="jade">+{preview.addedNodeIds.length}P</span>
                        )}
                        {preview.addedNodeIds.length > 0 && preview.removedNodeIds.length > 0 && ' / '}
                        {preview.removedNodeIds.length > 0 && (
                          <span className="crimson">-{preview.removedNodeIds.length}P</span>
                        )}
                      </span>
                    )}
                  </td>
                ))}
              </tr>

              <tr>
                <th scope="row" className="ai-matrix-metric-cell">
                  핵심 변경 내역
                </th>
                <td className="ai-matrix-base-cell" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  현재 상태
                </td>
                {previews.map(({ proposal, preview }) => (
                  <td key={proposal.id} className="ai-matrix-changes-cell">
                    {proposal.summaryKo && <div className="ai-matrix-summary">{proposal.summaryKo}</div>}
                    <ul className="ai-matrix-change-list">
                      {preview.changesKo.slice(0, 4).map((ch, idx) => (
                        <li key={idx}>{ch}</li>
                      ))}
                      {preview.changesKo.length > 4 && (
                        <li style={{ color: 'var(--text-muted)' }}>외 {preview.changesKo.length - 4}건</li>
                      )}
                    </ul>
                  </td>
                ))}
              </tr>

              <tr>
                <th scope="row" className="ai-matrix-metric-cell">
                  빠른 작업
                </th>
                <td className="ai-matrix-base-cell" />
                {previews.map(({ proposal, preview }) => {
                  const isPreviewing = store.previewAiProposalId === proposal.id;
                  return (
                    <td key={proposal.id} className="ai-matrix-actions-cell">
                      <div className="ai-matrix-action-stack">
                        {proposal.status === 'pending' && !preview.isStale && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              const res = store.applyAiProposal(proposal.id);
                              if (!res.ok) {
                                store.pushToast('crimson', 'AI 제안 적용 실패', res.errorKo ?? '제안을 적용할 수 없습니다.');
                              }
                            }}
                          >
                            <Check size={11} />
                            적용
                          </button>
                        )}
                        {proposal.status === 'pending' && preview.isStale && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={async () => {
                              const res = await store.rebaseAiProposal(proposal.id);
                              if (!res.ok) {
                                store.pushToast('crimson', 'AI 제안 재계산 실패', res.errorKo ?? '제안을 재계산할 수 없습니다.');
                              }
                            }}
                          >
                            <RefreshCw size={11} />
                            재계산
                          </button>
                        )}
                        {hasPassiveTreeChange(proposal) && (
                          <button
                            type="button"
                            className={`btn btn-sm ${isPreviewing ? 'btn-sky' : ''}`}
                            onClick={() =>
                              void store.dispatchA2uiAction(
                                {
                                  surfaceId: 'proposal-matrix',
                                  call: {
                                    function: 'previewProposalOnTree',
                                    arguments: { proposalId: proposal.id },
                                  },
                                  resolvedArgs: { proposalId: proposal.id },
                                },
                                { onJumpToTreeNode },
                              )
                            }
                          >
                            <GitBranch size={11} />
                            {isPreviewing ? '미리보기 중' : '트리 미리보기'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            if (onSelectProposalForDetail) {
                              onSelectProposalForDetail(proposal.id);
                            } else {
                              void store.dispatchA2uiAction({
                                surfaceId: 'proposal-matrix',
                                call: {
                                  function: 'compareProposal',
                                  arguments: { proposalId: proposal.id },
                                },
                                resolvedArgs: { proposalId: proposal.id },
                              });
                            }
                          }}
                        >
                          <GitCompareArrows size={11} />
                          세부 비교
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          aria-label={`제안 삭제: ${proposal.titleKo}`}
                          title={
                            proposal.status === 'applied'
                              ? '제안 기록만 삭제합니다. 이미 적용된 빌드 변경은 유지됩니다.'
                              : '이 제안 기록을 삭제합니다.'
                          }
                          onClick={() => store.deleteAiProposal(proposal.id)}
                        >
                          <Trash2 size={11} />
                          삭제
                        </button>
                      </div>
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
