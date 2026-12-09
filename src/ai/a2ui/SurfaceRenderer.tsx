import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookmarkPlus,
  Check,
  Copy,
  ExternalLink,
  GitBranch,
  GitCompareArrows,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type { BuildProposal } from '../../types/ai';
import {
  ALLOWED_A2UI_COMPONENTS,
  MAX_A2UI_RENDER_DEPTH,
  extractBindPointer,
  extractCallSpec,
  getByJsonPointer,
  resolveA2uiValue,
  setByJsonPointer,
} from './processor';
import type { A2uiActionDispatch, A2uiComponentNode, A2uiSurfaceState } from './types';

interface SurfaceRendererProps {
  surface: A2uiSurfaceState;
  proposals: readonly BuildProposal[];
  currentBuildFingerprint?: string;
  canUndoProposalId?: string | null;
  onDispatchAction: (dispatch: A2uiActionDispatch) => void;
  onUpdateDataModel?: (surfaceId: string, nextDataModel: Record<string, unknown>) => void;
}

function asString(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return fallback;
}

function asNumber(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function asBool(v: unknown, fallback = false): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toneClass(tone: string): string {
  if (tone === 'jade' || tone === 'success') return 'tag-jade';
  if (tone === 'gold' || tone === 'warning') return 'tag-gold';
  if (tone === 'crimson' || tone === 'danger' || tone === 'error') return 'tag-crimson';
  return 'tag-quiet';
}

export function A2uiSurfaceRenderer({
  surface,
  proposals,
  currentBuildFingerprint,
  canUndoProposalId,
  onDispatchAction,
  onUpdateDataModel,
}: SurfaceRendererProps) {
  const [localModel, setLocalModel] = useState<Record<string, unknown>>(surface.dataModel);
  useEffect(() => {
    setLocalModel(surface.dataModel);
  }, [surface.surfaceId, surface.dataModel]);
  const dataModel = localModel;

  const proposalMap = useMemo(() => new Map(proposals.map((p) => [p.id, p])), [proposals]);

  if (!surface.ready || !surface.components[surface.rootId]) {
    return null;
  }

  const updatePointer = (pointer: string, nextVal: unknown) => {
    const updated = setByJsonPointer(dataModel, pointer, nextVal);
    setLocalModel(updated);
    onUpdateDataModel?.(surface.surfaceId, updated);
  };

  const triggerCall = (props?: Record<string, unknown>) => {
    const call = extractCallSpec(props);
    if (!call) return;
    let resolvedArgs = (resolveA2uiValue(call.arguments ?? {}, dataModel) ?? {}) as Record<string, unknown>;
    if (
      call.function === 'submitFormReply' &&
      Object.keys(resolvedArgs).length === 0 &&
      Object.keys(dataModel).length > 0
    ) {
      resolvedArgs = structuredClone(dataModel);
    }
    onDispatchAction({
      surfaceId: surface.surfaceId,
      call,
      resolvedArgs,
    });
  };

  const renderNode = (nodeId: string, depth: number, visited: Set<string>): ReactNode => {
    if (depth > MAX_A2UI_RENDER_DEPTH || visited.has(nodeId)) return null;
    const node: A2uiComponentNode | undefined = surface.components[nodeId];
    if (!node) return null;

    if (!ALLOWED_A2UI_COMPONENTS.has(node.componentType as never)) {
      return (
        <div key={node.id} className="a2ui-unsupported">
          지원하지 않는 A2UI 컴포넌트: {node.componentType}
        </div>
      );
    }

    const nextVisited = new Set(visited);
    nextVisited.add(nodeId);
    const rawProps = node.properties ?? {};
    const props = (resolveA2uiValue(rawProps, dataModel) ?? {}) as Record<string, unknown>;
    const childNodes = (node.children ?? []).map((cid) => renderNode(cid, depth + 1, nextVisited));

    switch (node.componentType) {
      case 'Column':
        return (
          <div
            key={node.id}
            className="a2ui-col"
            style={{ gap: asNumber(props.gap, 10) }}
          >
            {childNodes}
          </div>
        );

      case 'Row':
        return (
          <div
            key={node.id}
            className="a2ui-row"
            style={{
              gap: asNumber(props.gap, 8),
              justifyContent: asString(props.justify, 'flex-start'),
              alignItems: asString(props.align, 'center'),
            }}
          >
            {childNodes}
          </div>
        );

      case 'Card': {
        const hasHeader = Boolean(props.title || props.subtitle || props.badge);
        return (
          <div key={node.id} className="a2ui-card">
            {hasHeader && (
              <div className="a2ui-card-head">
                <div style={{ minWidth: 0 }}>
                  {props.title ? <div className="a2ui-card-title">{asString(props.title)}</div> : null}
                  {props.subtitle ? <div className="a2ui-card-sub">{asString(props.subtitle)}</div> : null}
                </div>
                {props.badge ? (
                  <span className={`tag ${toneClass(asString(props.tone, 'gold'))}`}>{asString(props.badge)}</span>
                ) : null}
              </div>
            )}
            <div className="a2ui-card-body">{childNodes}</div>
          </div>
        );
      }

      case 'Text': {
        const variant = asString(props.variant ?? props.usageHint, 'body');
        const value = asString(props.value ?? props.text ?? props.content ?? props.label);
        return (
          <div key={node.id} className={`a2ui-text a2ui-text-${variant}`}>
            {value}
          </div>
        );
      }

      case 'Badge':
        return (
          <span key={node.id} className={`tag ${toneClass(asString(props.tone, 'quiet'))}`}>
            {asString(props.label ?? props.value ?? props.text)}
          </span>
        );

      case 'Divider':
        return <hr key={node.id} className="a2ui-divider" />;

      case 'MetricGrid': {
        const items = Array.isArray(props.items) ? props.items : [];
        return (
          <div key={node.id} className="a2ui-metric-grid">
            {items.map((rawItem, idx) => {
              if (!isRecord(rawItem)) return null;
              const tone = asString(rawItem.tone);
              return (
                <div key={idx} className="a2ui-metric-cell">
                  <span className="a2ui-metric-label">{asString(rawItem.label)}</span>
                  <span className={`a2ui-metric-val num ${tone === 'jade' ? 'jade' : tone === 'crimson' ? 'crimson' : tone === 'gold' ? 'gold' : ''}`}>
                    {asString(rawItem.value)}
                  </span>
                  {rawItem.meta ? <span className="a2ui-metric-meta">{asString(rawItem.meta)}</span> : null}
                </div>
              );
            })}
          </div>
        );
      }

      case 'Table': {
        const columns = Array.isArray(props.columns) ? props.columns.map((c) => asString(c)) : [];
        const rows = Array.isArray(props.rows) ? props.rows : [];
        return (
          <div key={node.id} className="table-x-scroll">
            <table className="data-table a2ui-table">
              {columns.length > 0 && (
                <thead>
                  <tr>
                    {columns.map((col, idx) => (
                      <th key={idx}>{col}</th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody>
                {rows.map((row, rIdx) => {
                  const cells = Array.isArray(row) ? row : [];
                  return (
                    <tr key={rIdx}>
                      {cells.map((cell, cIdx) => (
                        <td key={cIdx} className={cIdx > 0 ? 'num' : undefined}>
                          {asString(cell)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      }

      case 'Alert': {
        const tone = asString(props.tone, 'gold');
        return (
          <div key={node.id} className={`a2ui-alert a2ui-alert-${tone}`} role="note">
            <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ minWidth: 0 }}>
              {props.title ? <div style={{ fontWeight: 600, marginBottom: 2 }}>{asString(props.title)}</div> : null}
              <div>{asString(props.message ?? props.text ?? props.value)}</div>
            </div>
          </div>
        );
      }

      case 'Button': {
        const variant = asString(props.variant ?? (props.primary ? 'primary' : 'default'), 'default');
        const btnClass =
          variant === 'primary'
            ? 'btn btn-sm btn-primary'
            : variant === 'jade'
              ? 'btn btn-sm btn-jade'
              : variant === 'danger'
                ? 'btn btn-sm btn-danger'
                : 'btn btn-sm';
        const explicitLabel = asString(props.label ?? props.text);
        const hasChildContent = childNodes.some((c) => c !== null && c !== undefined);
        return (
          <button
            key={node.id}
            type="button"
            className={btnClass}
            disabled={asBool(props.disabled, false)}
            onClick={() => triggerCall(rawProps)}
          >
            {explicitLabel || (hasChildContent ? childNodes : '실행')}
          </button>
        );
      }

      case 'TextField': {
        const bindPath = extractBindPointer(rawProps, `/field_${node.id}`);
        const curVal = asString(getByJsonPointer(dataModel, bindPath) ?? props.value ?? props.text ?? '');
        return (
          <label key={node.id} className="calc-field">
            {asString(props.label)}
            <input
              className="input"
              value={curVal}
              placeholder={asString(props.placeholder)}
              onChange={(e) => updatePointer(bindPath, e.target.value)}
            />
          </label>
        );
      }

      case 'Select': {
        const bindPath = extractBindPointer(rawProps, `/select_${node.id}`);
        const options = Array.isArray(props.options) ? props.options : [];
        const normalizedOpts = options.map((opt) => {
          const val = isRecord(opt) ? asString(opt.value ?? opt.id) : asString(opt);
          const lbl = isRecord(opt) ? asString(opt.label ?? opt.text ?? opt.name, val) : val;
          return { val, lbl };
        });
        const curVal = asString(
          getByJsonPointer(dataModel, bindPath) ?? props.value ?? normalizedOpts[0]?.val ?? '',
        );
        return (
          <label key={node.id} className="calc-field">
            {asString(props.label)}
            <select
              className="select"
              value={curVal}
              onChange={(e) => updatePointer(bindPath, e.target.value)}
            >
              {normalizedOpts.map((opt, idx) => (
                <option key={idx} value={opt.val}>
                  {opt.lbl}
                </option>
              ))}
            </select>
          </label>
        );
      }

      case 'ChoiceChips': {
        const bindPath = extractBindPointer(rawProps, `/choice_${node.id}`);
        const rawBound = getByJsonPointer(dataModel, bindPath) ?? props.value ?? props.selections;
        const maxSel = typeof props.maxAllowedSelections === 'number' ? props.maxAllowedSelections : 1;
        const isMulti =
          asBool(props.multiple, false) ||
          asBool(props.multi, false) ||
          maxSel > 1 ||
          Array.isArray(rawBound);
        const selectedArr = isMulti
          ? (Array.isArray(rawBound)
              ? rawBound.map((v) => asString(v)).filter(Boolean)
              : asString(rawBound)
                ? [asString(rawBound)]
                : [])
          : [];
        const curVal = isMulti ? '' : asString(rawBound ?? '');
        const options = Array.isArray(props.options) ? props.options : [];
        return (
          <div key={node.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {props.label ? <span className="a2ui-field-label">{asString(props.label)}</span> : null}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {options.map((opt, idx) => {
                const val = isRecord(opt) ? asString(opt.value ?? opt.id) : asString(opt);
                const lbl = isRecord(opt) ? asString(opt.label ?? opt.text ?? opt.name, val) : val;
                const active = isMulti ? selectedArr.includes(val) : curVal === val;
                return (
                  <button
                    key={idx}
                    type="button"
                    aria-pressed={active}
                    className={`filter-chip ${active ? 'active' : ''}`}
                    onClick={() => {
                      if (!isMulti) {
                        updatePointer(bindPath, val);
                        return;
                      }
                      const nextArr = active
                        ? selectedArr.filter((v) => v !== val)
                        : [...selectedArr, val];
                      updatePointer(bindPath, nextArr);
                    }}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
          </div>
        );
      }

      case 'Toggle': {
        const bindPath = extractBindPointer(rawProps, `/toggle_${node.id}`);
        const checked = asBool(
          getByJsonPointer(dataModel, bindPath) ?? props.value ?? props.checked,
          false,
        );
        return (
          <button
            key={node.id}
            type="button"
            className={`plain-check ${checked ? 'checked' : ''}`}
            aria-pressed={checked}
            onClick={() => updatePointer(bindPath, !checked)}
          >
            <span className="plain-check-box" aria-hidden="true">
              {checked && <Check size={10} strokeWidth={3} />}
            </span>
            <span>{asString(props.label ?? props.text)}</span>
          </button>
        );
      }

      case 'Slider': {
        const bindPath = extractBindPointer(rawProps, `/slider_${node.id}`);
        const min = asNumber(props.min ?? props.minValue, 0);
        const max = asNumber(props.max ?? props.maxValue, 100);
        const step = asNumber(props.step, 1);
        const unit = asString(props.unit);
        const curVal = asNumber(getByJsonPointer(dataModel, bindPath) ?? props.value, min);
        return (
          <label key={node.id} className="calc-field">
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span>{asString(props.label)}</span>
              <span className="num" style={{ color: 'var(--gold-bright)' }}>
                {curVal}
                {unit}
              </span>
            </span>
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              value={curVal}
              onChange={(e) => updatePointer(bindPath, Number(e.target.value))}
            />
          </label>
        );
      }

      case 'BuildDiffCard': {
        const proposalId = asString(props.proposalId);
        const proposal = proposalId ? proposalMap.get(proposalId) : undefined;
        const title = asString(props.title, proposal?.titleKo ?? '빌드 변경 제안');
        const summary = asString(props.summary, proposal?.summaryKo ?? '');
        const changes = proposal?.changesKo ?? (Array.isArray(props.changes) ? props.changes.map((c) => asString(c)) : []);
        const deltas = proposal?.deltas ?? [];
        const status = proposal?.status ?? 'pending';
        const isStale = Boolean(
          proposal &&
            status === 'pending' &&
            currentBuildFingerprint &&
            proposal.baseFingerprint !== currentBuildFingerprint,
        );
        const hasTreeOps = Boolean(
          proposal?.operations.some(
            (op) =>
              op.kind === 'allocate_node_path' ||
              op.kind === 'unallocate_node' ||
              op.kind === 'set_anoint' ||
              op.kind === 'socket_jewel',
          ),
        );
        const highlightDeltas = deltas.slice(0, 4);

        return (
          <div key={node.id} className="a2ui-card a2ui-diff-card" data-proposal-id={proposalId}>
            <div className="a2ui-card-head">
              <div style={{ minWidth: 0 }}>
                <div className="a2ui-card-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={13} style={{ color: 'var(--gold)', flexShrink: 0 }} />
                  <span>{title}</span>
                </div>
                {summary && <div className="a2ui-card-sub">{summary}</div>}
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                {isStale && <span className="tag tag-quiet">기준 변경됨</span>}
                <span
                  className={`tag ${
                    status === 'applied' ? 'tag-jade' : status === 'rejected' ? 'tag-crimson' : 'tag-gold'
                  }`}
                >
                  {status === 'applied' ? '적용됨' : status === 'rejected' ? '기각됨' : '승인 대기'}
                </span>
              </div>
            </div>

            <div className="a2ui-card-body">
              {highlightDeltas.length > 0 && (
                <div className="a2ui-delta-strip">
                  {highlightDeltas.map((d) => {
                    const sign = d.delta > 0 ? '+' : '';
                    const tone = d.delta > 0 ? 'jade' : d.delta < 0 ? 'crimson' : '';
                    return (
                      <div key={d.key} className="a2ui-delta-pill">
                        <span className="a2ui-delta-label">{d.labelKo}</span>
                        <span className={`a2ui-delta-val num ${tone}`}>
                          {d.delta === 0
                            ? `${d.after.toLocaleString()}${d.unit}`
                            : `${sign}${d.delta.toLocaleString()}${d.unit}${
                                d.deltaPct !== null ? ` (${d.deltaPct > 0 ? '+' : ''}${d.deltaPct.toFixed(1)}%)` : ''
                              }`}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {changes.length > 0 && (
                <ul className="a2ui-change-list">
                  {changes.map((ch, idx) => (
                    <li key={idx}>{ch}</li>
                  ))}
                </ul>
              )}

              {deltas.length > 0 && (
                <div className="table-x-scroll">
                  <table className="data-table a2ui-table">
                    <thead>
                      <tr>
                        <th>지표</th>
                        <th>변경 전</th>
                        <th>변경 후</th>
                        <th>변화</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deltas.map((d) => {
                        const sign = d.delta > 0 ? '+' : '';
                        const cls = d.delta > 0 ? 'jade' : d.delta < 0 ? 'crimson' : '';
                        return (
                          <tr key={d.key}>
                            <td>{d.labelKo}</td>
                            <td className="num">
                              {d.before.toLocaleString()}
                              {d.unit}
                            </td>
                            <td className="num">
                              {d.after.toLocaleString()}
                              {d.unit}
                            </td>
                            <td className={`num ${cls}`}>
                              {sign}
                              {d.delta.toLocaleString()}
                              {d.unit}
                              {d.deltaPct !== null && d.delta !== 0
                                ? ` (${d.deltaPct > 0 ? '+' : ''}${d.deltaPct.toFixed(1)}%)`
                                : ''}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {isStale && (
                <div className="a2ui-stale-note">
                  다른 변경 이후 기준 빌드가 바뀌었습니다. 현재 빌드로 재계산하거나 비교 탭에서 바로 대조할 수 있습니다.
                </div>
              )}

              {proposalId && (
                <div className="a2ui-action-bar">
                  {status === 'pending' && !isStale && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() =>
                        onDispatchAction({
                          surfaceId: surface.surfaceId,
                          call: { function: 'applyProposal', arguments: { proposalId } },
                          resolvedArgs: { proposalId },
                        })
                      }
                    >
                      <Check size={12} />
                      변경 사항 적용
                    </button>
                  )}
                  {status === 'pending' && isStale && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() =>
                        onDispatchAction({
                          surfaceId: surface.surfaceId,
                          call: { function: 'rebaseProposal', arguments: { proposalId } },
                          resolvedArgs: { proposalId },
                        })
                      }
                    >
                      <RefreshCw size={12} />
                      현재 빌드로 재계산
                    </button>
                  )}
                  {proposal && hasTreeOps && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        onDispatchAction({
                          surfaceId: surface.surfaceId,
                          call: { function: 'previewProposalOnTree', arguments: { proposalId } },
                          resolvedArgs: { proposalId },
                        })
                      }
                    >
                      <GitBranch size={12} />
                      트리 미리보기
                    </button>
                  )}
                  {proposal && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        onDispatchAction({
                          surfaceId: surface.surfaceId,
                          call: { function: 'compareProposal', arguments: { proposalId } },
                          resolvedArgs: { proposalId },
                        })
                      }
                    >
                      <GitCompareArrows size={12} />
                      상세 비교
                    </button>
                  )}
                  {status === 'pending' && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() =>
                        onDispatchAction({
                          surfaceId: surface.surfaceId,
                          call: { function: 'rejectProposal', arguments: { proposalId } },
                          resolvedArgs: { proposalId },
                        })
                      }
                    >
                      <X size={12} />
                      기각
                    </button>
                  )}
                  {status === 'applied' && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={canUndoProposalId !== undefined && canUndoProposalId !== proposalId}
                      title={
                        canUndoProposalId !== undefined && canUndoProposalId !== proposalId
                          ? '이후 다른 빌드 변경이 있어 이 제안만 단독 실행 취소할 수 없습니다. 빌드 기록 탭을 이용해 주세요.'
                          : '이 제안의 빌드 변경 사항을 즉시 되돌립니다.'
                      }
                      onClick={() =>
                        onDispatchAction({
                          surfaceId: surface.surfaceId,
                          call: { function: 'undoLastBuildChange', arguments: { proposalId } },
                          resolvedArgs: { proposalId },
                        })
                      }
                    >
                      <RotateCcw size={12} />
                      실행 취소
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      }

      case 'PassiveNodeCard': {
        const targetNodeId = asString(props.nodeId);
        const nameKo = asString(props.nameKo, asString(props.name));
        const nameEn = asString(props.nameEn);
        const stats = Array.isArray(props.stats) ? props.stats.map((s) => asString(s)) : [];
        const dpsGainPct = typeof props.dpsGainPct === 'number' ? props.dpsGainPct : null;
        const ehpGainPct = typeof props.ehpGainPct === 'number' ? props.ehpGainPct : null;
        const pathCost = typeof props.pathCost === 'number' ? props.pathCost : null;
        return (
          <div key={node.id} className="a2ui-card">
            <div className="a2ui-card-head">
              <div style={{ minWidth: 0 }}>
                <div className="a2ui-card-title">{nameKo}</div>
                {nameEn && <div className="a2ui-card-sub">{nameEn}</div>}
              </div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {dpsGainPct !== null && (
                  <span className={`tag num ${dpsGainPct >= 0 ? 'tag-jade' : 'tag-crimson'}`}>
                    DPS {dpsGainPct >= 0 ? '+' : ''}
                    {dpsGainPct.toFixed(1)}%
                  </span>
                )}
                {ehpGainPct !== null && (
                  <span className={`tag num ${ehpGainPct >= 0 ? 'tag-gold' : 'tag-crimson'}`}>
                    EHP {ehpGainPct >= 0 ? '+' : ''}
                    {ehpGainPct.toFixed(1)}%
                  </span>
                )}
                {pathCost !== null && <span className="tag tag-quiet num">{pathCost}P</span>}
              </div>
            </div>
            <div className="a2ui-card-body">
              {stats.length > 0 && (
                <ul className="a2ui-change-list">
                  {stats.slice(0, 4).map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ul>
              )}
              {targetNodeId && (
                <div className="a2ui-action-bar">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      onDispatchAction({
                        surfaceId: surface.surfaceId,
                        call: { function: 'jumpToTreeNode', arguments: { nodeId: targetNodeId } },
                        resolvedArgs: { nodeId: targetNodeId },
                      })
                    }
                  >
                    <GitBranch size={12} />
                    트리에서 보기
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      }

      case 'SkillLinkCard': {
        const skillName = asString(props.skillNameKo, asString(props.skillName));
        const supports = Array.isArray(props.supports) ? props.supports.map((s) => asString(s)) : [];
        const dpsText = asString(props.dpsText);
        return (
          <div key={node.id} className="a2ui-card">
            <div className="a2ui-card-head">
              <div className="a2ui-card-title">{skillName}</div>
              {dpsText && <span className="tag tag-jade num">{dpsText}</span>}
            </div>
            <div className="a2ui-card-body">
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {supports.map((s, idx) => (
                  <span key={idx} className="tag tag-gold">
                    {s}
                  </span>
                ))}
              </div>
              <div className="a2ui-action-bar">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    onDispatchAction({
                      surfaceId: surface.surfaceId,
                      call: { function: 'navigateView', arguments: { view: 'build', tab: 'skills' } },
                      resolvedArgs: { view: 'build', tab: 'skills' },
                    })
                  }
                >
                  <ArrowRight size={12} />
                  스킬 탭 열기
                </button>
              </div>
            </div>
          </div>
        );
      }

      case 'TradeSearchCard': {
        const slotKo = asString(props.slotKo, '장비 업그레이드');
        const tradeUrlKr = asString(props.tradeUrlKr);
        const tradeUrlGlobal = asString(props.tradeUrlGlobal);
        const weights = Array.isArray(props.weights) ? props.weights : [];
        return (
          <div key={node.id} className="a2ui-card">
            <div className="a2ui-card-head">
              <div className="a2ui-card-title">{slotKo} · 가중합 거래 검색</div>
              <span className="tag tag-gold">GGG ToS 안전 클릭</span>
            </div>
            <div className="a2ui-card-body">
              {weights.length > 0 && (
                <div className="table-x-scroll">
                  <table className="data-table a2ui-table">
                    <thead>
                      <tr>
                        <th>옵션</th>
                        <th>가중치</th>
                        <th>기여도</th>
                      </tr>
                    </thead>
                    <tbody>
                      {weights.slice(0, 6).map((w, idx) => {
                        if (!isRecord(w)) return null;
                        return (
                          <tr key={idx}>
                            <td>{asString(w.labelKo)}</td>
                            <td className="num">{asString(w.tradeWeight)}</td>
                            <td className="num jade">
                              DPS +{asNumber(w.dpsGainPct, 0).toFixed(1)}% · EHP +{asNumber(w.ehpGainPct, 0).toFixed(1)}%
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="a2ui-action-bar">
                {tradeUrlKr && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() =>
                      onDispatchAction({
                        surfaceId: surface.surfaceId,
                        call: { function: 'openOfficialTradeUrl', arguments: { url: tradeUrlKr } },
                        resolvedArgs: { url: tradeUrlKr },
                      })
                    }
                  >
                    <ExternalLink size={12} />
                    한국 공식 거래소 열기
                  </button>
                )}
                {tradeUrlGlobal && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      onDispatchAction({
                        surfaceId: surface.surfaceId,
                        call: { function: 'openOfficialTradeUrl', arguments: { url: tradeUrlGlobal } },
                        resolvedArgs: { url: tradeUrlGlobal },
                      })
                    }
                  >
                    <ExternalLink size={12} />
                    글로벌 거래소 열기
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      }

      case 'RegexCopyCard': {
        const title = asString(props.title, '빌드 맞춤 정규식');
        const regex = asString(props.regex);
        const mode = asString(props.mode, 'vendor');
        const clientLang = asString(props.clientLang, 'ko');
        return (
          <div key={node.id} className="a2ui-card">
            <div className="a2ui-card-head">
              <div className="a2ui-card-title">{title}</div>
              <span className={`tag num ${regex.length <= 250 ? 'tag-jade' : 'tag-crimson'}`}>
                {regex.length}/250자
              </span>
            </div>
            <div className="a2ui-card-body">
              <code className="a2ui-regex-box mono">{regex}</code>
              <div className="a2ui-action-bar">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() =>
                    onDispatchAction({
                      surfaceId: surface.surfaceId,
                      call: { function: 'copyText', arguments: { text: regex, label: '정규식' } },
                      resolvedArgs: { text: regex, label: '정규식' },
                    })
                  }
                >
                  <Copy size={12} />
                  정규식 복사
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    onDispatchAction({
                      surfaceId: surface.surfaceId,
                      call: {
                        function: 'saveRegexQuickslot',
                        arguments: { nameKo: title, mode, regex, clientLang },
                      },
                      resolvedArgs: { nameKo: title, mode, regex, clientLang },
                    })
                  }
                >
                  <BookmarkPlus size={12} />
                  퀵슬롯 저장
                </button>
              </div>
            </div>
          </div>
        );
      }

      case 'CheatsheetAlertCard': {
        const title = asString(props.title, 'PoE 2 1.0 핵심 대처');
        const sheetId = asString(props.sheetId);
        const tips = Array.isArray(props.tips) ? props.tips.map((t) => asString(t)) : [];
        return (
          <div key={node.id} className="a2ui-card">
            <div className="a2ui-card-head">
              <div className="a2ui-card-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <ShieldAlert size={13} style={{ color: 'var(--gold)' }} />
                {title}
              </div>
              <span className="tag tag-gold">1.0 가이드</span>
            </div>
            <div className="a2ui-card-body">
              {tips.length > 0 && (
                <ul className="a2ui-change-list">
                  {tips.map((tip, idx) => (
                    <li key={idx}>{tip}</li>
                  ))}
                </ul>
              )}
              <div className="a2ui-action-bar">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    onDispatchAction({
                      surfaceId: surface.surfaceId,
                      call: { function: 'navigateView', arguments: { view: 'cheatsheet', sheetId } },
                      resolvedArgs: { view: 'cheatsheet', sheetId },
                    })
                  }
                >
                  <ArrowRight size={12} />
                  치트시트 보기
                </button>
              </div>
            </div>
          </div>
        );
      }

      default:
        return null;
    }
  };

  return (
    <div className="a2ui-surface" data-surface-id={surface.surfaceId}>
      {renderNode(surface.rootId, 0, new Set())}
    </div>
  );
}
