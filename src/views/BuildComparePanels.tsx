import { useMemo, useState } from 'react';
import { Check, GitBranch, Pin, Redo2, RefreshCw, RotateCcw, Sparkles, Undo2, X } from 'lucide-react';
import { AiProposalCompareMatrix } from '../components/AiProposalDeck';
import { BUILD_PRESETS } from '../data/buildPresets';
import {
  BUILD_HISTORY_LIMIT,
  BUILD_NOTES_LIMIT,
  compareBuildReports,
  compareBuildStructure,
  type BuildStatRow,
} from '../engine/buildCompareEngine';
import type { AppStore } from '../store/useAppStore';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import { CalculationCoverageNotice } from './build/CalculationCoverageNotice';

interface PanelProps {
  store: AppStore;
}

const STAT_GROUPS: BuildStatRow['group'][] = ['공격', '방어', '자원'];

function formatStat(value: number, unit: BuildStatRow['unit']): string {
  const abs = Math.abs(value);
  const digits = unit === '/s' ? 2 : unit === '%' ? 1 : abs >= 100 || Number.isInteger(value) ? 0 : 2;
  return `${value.toLocaleString('ko-KR', { maximumFractionDigits: digits })}${unit}`;
}

function formatDelta(row: BuildStatRow): string {
  if (row.delta === 0) return '같음';
  const sign = row.delta > 0 ? '+' : '';
  const pct =
    row.deltaPct === null || row.unit === '%'
      ? ''
      : ` (${row.deltaPct > 0 ? '+' : ''}${row.deltaPct.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%)`;
  return `${sign}${formatStat(row.delta, row.unit === '%' ? '' : row.unit)}${row.unit === '%' ? '%p' : ''}${pct}`;
}

function deltaColor(row: BuildStatRow): string {
  if (row.delta === 0) return 'var(--text-muted)';
  return row.delta > 0 === row.higherIsBetter ? 'var(--jade)' : 'var(--crimson)';
}

function NameList({ titleKo, names, total }: { titleKo: string; names: string[]; total: number }) {
  return (
    <div>
      <strong style={{ fontSize: 12.5 }}>
        {titleKo} <span className="num" style={{ color: 'var(--text-muted)', fontWeight: 400 }}>노드 {total}개</span>
      </strong>
      {names.length === 0 ? (
        <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--text-muted)' }}>
          {total === 0 ? '없음' : '핵심 노드와 키스톤 차이는 없고 일반 노드만 다릅니다.'}
        </p>
      ) : (
        <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
          {names.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BuildComparePanel({ store }: PanelProps) {
  const [codeDraft, setCodeDraft] = useState('');
  const [presetDraftId, setPresetDraftId] = useState(BUILD_PRESETS[0]?.id ?? '');
  const [vaultDraftId, setVaultDraftId] = useState('');
  const [proposalDraftId, setProposalDraftId] = useState('');
  const [changedOnly, setChangedOnly] = useState(false);

  const bundle = store.pob2Bundle;
  const report = store.pob2Report;
  const reference = store.pob2CompareRef;
  const referenceReport = store.pob2CompareReport;
  const numericComparisonAvailable = Boolean(
    report?.calculation.completeDpsAvailable && referenceReport?.calculation.completeDpsAvailable,
  );

  const comparedProposal = useMemo(
    () => (reference?.proposalId ? store.aiProposals.find((p) => p.id === reference.proposalId) ?? null : null),
    [reference?.proposalId, store.aiProposals],
  );
  const isProposalCompare = Boolean(comparedProposal);
  const isComparedProposalStale = Boolean(
    comparedProposal &&
      comparedProposal.status === 'pending' &&
      comparedProposal.baseFingerprint !== store.currentBuildFingerprint,
  );

  // When inspecting an AI proposal, show `proposal - current` so positive deltas always mean proposal gains.
  const rows = useMemo(() => {
    if (!report || !referenceReport || !numericComparisonAvailable) return [];
    return isProposalCompare
      ? compareBuildReports(referenceReport, report)
      : compareBuildReports(report, referenceReport);
  }, [report, referenceReport, isProposalCompare, numericComparisonAvailable]);

  const structure = useMemo(() => {
    if (!bundle || !reference) return null;
    return compareBuildStructure(bundle.tree, store.pob2State, reference.state, {
      // The Korean node name is built from the node's stats, so the English name stays next to it as the exact id.
      node: (node) => {
        const ko = localizePoe2NodeNameKo(node);
        return ko === node.name ? ko : `${ko} (${node.name})`;
      },
      skill: (id) => bundle.gems.activeSkills.find((gem) => gem.id === id)?.nameKo ?? id,
    });
  }, [bundle, reference, store.pob2State]);
  const comparableRows = numericComparisonAvailable ? rows : [];
  const shownRows = changedOnly ? comparableRows.filter((row) => row.delta !== 0) : comparableRows;
  const effectiveProposalDraftId = proposalDraftId || store.aiProposals[0]?.id || '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {report && <CalculationCoverageNotice report={report} />}
      {store.aiProposals.length > 0 && (
        <section className="panel panel-body" aria-label="AI 빌드 코치 제안 비교" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Sparkles size={15} style={{ color: 'var(--gold)' }} />
              <strong style={{ fontSize: 14 }}>AI 빌드 코치 제안 한눈에 비교 ({store.aiProposals.length})</strong>
            </div>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              세부 비교를 누르면 아래 25개 수치·패시브·스킬·장비 차이표가 즉시 열립니다.
            </span>
          </div>
          <AiProposalCompareMatrix
            store={store}
            onSelectProposalForDetail={(proposalId) => {
              setProposalDraftId(proposalId);
              store.setPob2CompareFromProposal(proposalId);
              setChangedOnly(true);
            }}
          />
        </section>
      )}

      <section className="panel panel-body" aria-label="비교 기준 빌드" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <strong style={{ fontSize: 13.5 }}>비교 기준 빌드</strong>
            <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              {reference
                ? reference.labelKo
                : '기준 빌드는 고정된 참고용입니다. 편집은 지금 빌드에만 적용됩니다.'}
            </p>
            {comparedProposal?.summaryKo && (
              <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
                {comparedProposal.summaryKo}
              </p>
            )}
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {comparedProposal && (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void store.dispatchA2uiAction({
                      surfaceId: 'compare-panel',
                      call: { function: 'previewProposalOnTree', arguments: { proposalId: comparedProposal.id } },
                      resolvedArgs: { proposalId: comparedProposal.id },
                    })
                  }
                >
                  <GitBranch size={12} />
                  트리 미리보기
                </button>
                {comparedProposal.status === 'pending' && !isComparedProposalStale && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => store.applyAiProposal(comparedProposal.id)}
                  >
                    <Check size={12} />
                    이 제안 적용
                  </button>
                )}
                {comparedProposal.status === 'pending' && isComparedProposalStale && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={async () => {
                      const res = await store.rebaseAiProposal(comparedProposal.id);
                      if (res.ok) store.setPob2CompareFromProposal(comparedProposal.id);
                    }}
                  >
                    <RefreshCw size={12} />
                    현재 빌드로 재계산
                  </button>
                )}
              </>
            )}
            {reference && (
              <button type="button" className="btn btn-sm" onClick={() => store.clearPob2Compare()}>
                <X size={13} />
                기준 해제
              </button>
            )}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
          {store.aiProposals.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor="compare-proposal" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                AI 제안과 비교
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <select
                  id="compare-proposal"
                  className="select"
                  style={{ minWidth: 0, flex: 1 }}
                  value={effectiveProposalDraftId}
                  onChange={(e) => setProposalDraftId(e.target.value)}
                >
                  {store.aiProposals.map((prop) => (
                    <option key={prop.id} value={prop.id}>
                      {prop.titleKo} ({prop.status === 'applied' ? '적용됨' : prop.status === 'rejected' ? '기각됨' : '대기'})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => store.setPob2CompareFromProposal(effectiveProposalDraftId)}
                >
                  설정
                </button>
              </div>
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor="compare-code" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              공유 코드와 비교
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                id="compare-code"
                className="input mono"
                placeholder="WLP2:... 코드를 붙여넣으세요"
                value={codeDraft}
                onChange={(e) => setCodeDraft(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  if (store.setPob2CompareFromCode(codeDraft)) setCodeDraft('');
                }}
              >
                설정
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor="compare-preset" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              추천 빌드와 비교
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <select
                id="compare-preset"
                className="select"
                style={{ minWidth: 0, flex: 1 }}
                value={presetDraftId}
                onChange={(e) => setPresetDraftId(e.target.value)}
              >
                {BUILD_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.nameKo}
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn-sm" onClick={() => store.setPob2CompareFromPreset(presetDraftId)}>
                설정
              </button>
            </div>
          </div>

          {store.savedBuilds.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor="compare-vault" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                보관함 빌드와 비교
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <select
                  id="compare-vault"
                  className="select"
                  style={{ minWidth: 0, flex: 1 }}
                  value={vaultDraftId || store.savedBuilds[0]?.id || ''}
                  onChange={(e) => setVaultDraftId(e.target.value)}
                >
                  {store.savedBuilds.map((saved) => (
                    <option key={saved.id} value={saved.id}>
                      {saved.nameKo}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => store.setPob2CompareFromVault(vaultDraftId || store.savedBuilds[0]?.id || '')}
                >
                  설정
                </button>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>바꾸기 전과 비교</span>
            <button
              type="button"
              className="btn btn-sm"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => store.pinPob2CompareFromCurrent()}
            >
              <Pin size={13} />
              지금 빌드를 기준으로 고정
            </button>
          </div>
        </div>
      </section>

      {reference && !referenceReport && (
        <section className="panel panel-body" style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
          트리 데이터를 불러오면 비교 결과가 나옵니다.
        </section>
      )}

      {reference && referenceReport && report && (
        <>
          <section className="panel" aria-label="수치 비교">
            <div className="panel-header" style={{ padding: '10px 16px' }}>
              <h2 className="panel-title">{numericComparisonAvailable ? '수치 비교' : '전체 수치 비교 · 검증 범위 외'}</h2>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} />
                다른 항목만
              </label>
            </div>
            <div className="table-x-scroll">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th scope="col">항목</th>
                    <th scope="col" className="right">
                      {isProposalCompare ? '현재 빌드' : '지금 빌드'}
                    </th>
                    <th scope="col" className="right">
                      {isProposalCompare ? 'AI 제안 적용 후' : '기준 빌드'}
                    </th>
                    <th scope="col" className="right">
                      {isProposalCompare ? '제안 변화' : '차이'}
                    </th>
                  </tr>
                </thead>
                {STAT_GROUPS.map((group) => {
                  const groupRows = shownRows.filter((row) => row.group === group);
                  if (groupRows.length === 0) return null;
                  return (
                    <tbody key={group}>
                      <tr>
                        <th scope="rowgroup" colSpan={4} style={{ color: 'var(--gold-bright)' }}>
                          {group}
                        </th>
                      </tr>
                      {groupRows.map((row) => (
                        <tr key={row.key}>
                          <th scope="row" style={{ fontWeight: 400, color: 'var(--text-secondary)', fontSize: 13.5, padding: '8px 18px' }}>
                            {row.labelKo}
                          </th>
                          <td className="right num" style={{ color: isProposalCompare ? 'var(--text-secondary)' : 'var(--text-primary)' }}>
                            {formatStat(isProposalCompare ? row.reference : row.current, row.unit)}
                          </td>
                          <td className="right num" style={{ color: isProposalCompare ? 'var(--text-primary)' : undefined }}>
                            {formatStat(isProposalCompare ? row.current : row.reference, row.unit)}
                          </td>
                          <td className="right num" style={{ color: deltaColor(row) }}>
                            {formatDelta(row)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  );
                })}
              </table>
            </div>
            {shownRows.length === 0 && (
              <p style={{ margin: 0, padding: '14px 18px', fontSize: 13, color: 'var(--text-secondary)' }}>
                {numericComparisonAvailable ? '두 빌드의 수치가 모두 같습니다.' : '구성 차이만 표시합니다. 1.0 전체 캐릭터 수치는 검증 범위 밖입니다.'}
              </p>
            )}
          </section>

          {structure && (
            <section className="panel panel-body" aria-label="구성 비교" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <strong style={{ fontSize: 13.5 }}>구성 비교</strong>
              {structure.classChanged && (
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  두 빌드는 클래스나 전직이 다릅니다. 패시브 차이의 대부분은 시작 위치에서 나옵니다.
                </p>
              )}
              {structure.configDiffers && (
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  두 빌드는 설정 탭의 계산 설정이 다릅니다. 위 수치 차이에는 저항 페널티, 전투 조건, 적 능력치 차이가 섞여 있습니다.
                </p>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
                <NameList
                  titleKo={isProposalCompare ? '제안에서 추가되는 패시브' : '지금 빌드에만 있는 패시브'}
                  names={isProposalCompare ? structure.passivesOnlyReference : structure.passivesOnlyCurrent}
                  total={isProposalCompare ? structure.passiveCountOnlyReference : structure.passiveCountOnlyCurrent}
                />
                <NameList
                  titleKo={isProposalCompare ? '제안에서 빠지는 패시브' : '기준 빌드에만 있는 패시브'}
                  names={isProposalCompare ? structure.passivesOnlyCurrent : structure.passivesOnlyReference}
                  total={isProposalCompare ? structure.passiveCountOnlyCurrent : structure.passiveCountOnlyReference}
                />
                <div>
                  <strong style={{ fontSize: 12.5 }}>스킬 구성</strong>
                  {structure.skillsOnlyCurrent.length + structure.skillsOnlyReference.length === 0 ? (
                    <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--text-muted)' }}>같은 스킬 구성입니다.</p>
                  ) : (
                    <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
                      {(isProposalCompare ? structure.skillsOnlyReference : structure.skillsOnlyCurrent).map((name) => (
                        <li key={`a-${name}`}>{isProposalCompare ? '제안에서 추가' : '지금 빌드에만'}: {name}</li>
                      ))}
                      {(isProposalCompare ? structure.skillsOnlyCurrent : structure.skillsOnlyReference).map((name) => (
                        <li key={`b-${name}`}>{isProposalCompare ? '제안에서 제거' : '기준 빌드에만'}: {name}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {structure.gear.length > 0 ? (
                <div className="table-x-scroll">
                  <table className="data-table compact">
                    <thead>
                      <tr>
                        <th scope="col">부위</th>
                        <th scope="col">{isProposalCompare ? '현재 빌드' : '지금 빌드'}</th>
                        <th scope="col">{isProposalCompare ? 'AI 제안 적용 후' : '기준 빌드'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {structure.gear.map((slot) => (
                        <tr key={slot.slotId}>
                          <th scope="row" style={{ fontWeight: 400, color: 'var(--text-secondary)', fontSize: 13.5, padding: '8px 18px' }}>
                            {slot.slotKo}
                          </th>
                          <td style={{ color: 'var(--text-primary)' }}>{slot.current}</td>
                          <td>
                            {slot.reference}
                            {slot.noteKo && <span style={{ color: 'var(--text-muted)' }}> · {slot.noteKo}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>장비 10부위가 모두 같습니다.</p>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function formatClock(at: number): string {
  return new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function BuildHistoryPanel({ store }: PanelProps) {
  const history = store.pob2History;
  const notes = store.pob2State.notes ?? '';
  const newestFirst = useMemo(() => [...history].reverse(), [history]);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14, alignItems: 'start' }}>
      <section className="panel" aria-label="변경 기록">
        <div className="panel-header" style={{ padding: '10px 16px' }}>
          <h2 className="panel-title">변경 기록</h2>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={history.length === 0}
              style={history.length === 0 ? { opacity: 0.45, cursor: 'default' } : undefined}
              onClick={() => store.undoPob2Build()}
            >
              <Undo2 size={13} />
              실행 취소
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={store.pob2RedoCount === 0}
              style={store.pob2RedoCount === 0 ? { opacity: 0.45, cursor: 'default' } : undefined}
              onClick={() => store.redoPob2Build()}
            >
              <Redo2 size={13} />
              다시 실행{store.pob2RedoCount > 0 ? ` ${store.pob2RedoCount}` : ''}
            </button>
          </div>
        </div>
        {newestFirst.length === 0 ? (
          <p style={{ margin: 0, padding: '14px 18px', fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
            빌드를 바꾸면 여기에 쌓입니다. 최근 {BUILD_HISTORY_LIMIT}개까지 보관하고 앱을 닫으면 지웁니다.
          </p>
        ) : (
          <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {newestFirst.map((entry) => (
              <li
                key={entry.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '8px 16px',
                  borderBottom: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, color: 'var(--text-primary)' }}>{entry.labelKo}</div>
                  <div className="num" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {formatClock(entry.at)}
                  </div>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => store.restorePob2History(entry.id)}>
                  <RotateCcw size={13} />
                  이 변경 전으로
                </button>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="panel panel-body" aria-label="빌드 메모" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
          <label htmlFor="build-notes" style={{ fontSize: 13.5, fontWeight: 600 }}>
            빌드 메모
          </label>
          <span className="num" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {notes.length.toLocaleString('ko-KR')} / {BUILD_NOTES_LIMIT.toLocaleString('ko-KR')}자
          </span>
        </div>
        <textarea
          id="build-notes"
          className="textarea"
          rows={14}
          placeholder="장비 교체 순서, 사야 할 아이템, 보스별 주의점처럼 빌드와 함께 남길 내용을 적습니다."
          value={notes}
          onChange={(e) => store.setPob2Notes(e.target.value)}
        />
        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.55 }}>
          메모는 빌드와 함께 저장되고 공유 코드에도 담깁니다. 실행 취소는 메모를 되돌리지 않습니다.
        </p>
      </section>
    </div>
  );
}
