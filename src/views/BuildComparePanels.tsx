import { useEffect, useMemo, useState } from 'react';
import { Check, Cpu, GitBranch, Pin, Redo2, RefreshCw, RotateCcw, Sparkles, Undo2, X } from 'lucide-react';
import { AiProposalCompareMatrix } from '../components/AiProposalDeck';
import { BUILD_PRESETS } from '../data/buildPresets';
import { activeGearSet, hasThirdWeaponSet } from '../engine/activeGear';
import {
  BUILD_HISTORY_LIMIT,
  BUILD_NOTES_LIMIT,
  compareBuildReports,
  compareBuildStructure,
  comparePobPreciseOutputs,
  type BuildStatRow,
} from '../engine/buildCompareEngine';
import type { AppStore } from '../store/useAppStore';
import { PinnedCalculations } from './build/PinnedCalculations';
import { loadFullPob2Bundle, calculationVersionForPatchMode } from '../services/pob2DataLoader';
import { withPobBuildState } from '../store/usePobPrecise';
import type { PobOutputs } from '../types/pobPrecise';
import { decodePob2BuildCode, encodePob2BuildCode } from '../engine/pob2Engine';
import { activePob2XmlCalculationVersion, detectPoe1PobInput, importUniversalBuildCode } from '../engine/pob2XmlCodec';
import {
  buildStateFromOfficialBuild,
  classifyDroppedOrPastedInput,
  extractFirstUrlFromText,
  needsRelease10BundleForOfficialBuild,
  parseMaxrollPlannerJson,
  parseOfficialBuildJsonTolerant,
} from '../engine/universalImport';
import { resolveBuildImportInput } from '../services/buildUrlImport';
import { fetchGuidePage, hasConfiguredSquadServer, isGuideAuthRequiredError } from '../services/guidePage';
import { isImeComposing } from '../utils/ime';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import { CalculationCoverageNotice } from './build/CalculationCoverageNotice';
import { fmtCompact, fmtInt, fmtPct, offenceOutput, pobNum } from './build/pobFormat';

interface PanelProps {
  store: AppStore;
}

const STAT_GROUPS: BuildStatRow['group'][] = ['공격', '방어', '자원'];

function formatStat(value: number, unit: BuildStatRow['unit']): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const digits = unit === '/s' ? 2 : unit === '%' ? 1 : abs >= 100 || Number.isInteger(value) ? 0 : 2;
  return `${value.toLocaleString('ko-KR', { maximumFractionDigits: digits })}${unit}`;
}

function formatDelta(row: BuildStatRow): string {
  if (!Number.isFinite(row.delta)) return '—';
  if (row.delta === 0) return '같음';
  const sign = row.delta > 0 ? '+' : '';
  const pct =
    row.deltaPct === null || !Number.isFinite(row.deltaPct) || row.unit === '%'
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
  const [compareEngineMode, setCompareEngineMode] = useState<'pob2' | 'estimate'>('pob2');
  const [pobCompareResult, setPobCompareResult] = useState<{
    key: string;
    current: PobOutputs | null;
    reference: PobOutputs | null;
    loading: boolean;
    error: string | null;
  }>({ key: '', current: null, reference: null, loading: false, error: null });
  const [weaponSetCompare, setWeaponSetCompare] = useState<{
    key: string;
    bySet: Partial<Record<1 | 2 | 3, PobOutputs>>;
    loading: boolean;
    error: string | null;
  }>({ key: '', bySet: {}, loading: false, error: null });

  const bundle = store.pob2Bundle;
  const report = store.pob2Report;
  const reference = store.pob2CompareRef;
  const referenceReport = store.pob2CompareReport;
  const pobAvailable = Boolean(store.pobPrecise?.view.available);
  const numericComparisonAvailable = Boolean(
    report?.calculation.completeDpsAvailable && referenceReport?.calculation.completeDpsAvailable,
  );
  const usePobCompare = pobAvailable && (compareEngineMode === 'pob2' || !numericComparisonAvailable);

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

  const pobCompareKey = useMemo(
    () => (usePobCompare && bundle && reference ? `${store.currentBuildFingerprint}::${JSON.stringify(reference.state)}` : ''),
    [usePobCompare, bundle, reference, store.currentBuildFingerprint],
  );

  useEffect(() => {
    if (!pobCompareKey || !bundle || !reference || !pobAvailable) return;
    let cancelled = false;
    setPobCompareResult((prev) =>
      prev.key === pobCompareKey && (prev.loading || (prev.current && prev.reference))
        ? prev
        : { key: pobCompareKey, current: null, reference: null, loading: true, error: null },
    );
    void (async () => {
      try {
        const curOut =
          store.pobPrecise.view.outputs && !store.pobPrecise.view.stale
            ? store.pobPrecise.view.outputs
            : await store.pobPrecise.withBuild((call) => call<PobOutputs>('outputs'));
        const refVersion = calculationVersionForPatchMode(reference.state.patchMode, reference.state.treeVersion);
        const refBundle = bundle.tree.version === refVersion ? bundle : await loadFullPob2Bundle(refVersion);
        const refOut = await withPobBuildState(reference.state, refBundle, (call) => call<PobOutputs>('outputs'));
        if (cancelled) return;
        setPobCompareResult({ key: pobCompareKey, current: curOut, reference: refOut, loading: false, error: null });
      } catch (err) {
        if (cancelled) return;
        setPobCompareResult({
          key: pobCompareKey,
          current: null,
          reference: null,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pobCompareKey, bundle, reference, pobAvailable, store.pobPrecise]);

  const weaponSetsToCompare = useMemo<Array<1 | 2 | 3>>(() => {
    const s = store.pob2State;
    const hasWs2 =
      Boolean(s.weaponSet2 && (!s.weaponSet2Shared?.weapon || !s.weaponSet2Shared?.offhand)) ||
      Boolean(s.weaponSetNodes?.set2?.length) ||
      s.skills.some((sk) => sk.weaponSet === 2);
    const hasWs3 = hasThirdWeaponSet(s);
    if (hasWs3) return [1, 2, 3];
    if (hasWs2) return [1, 2];
    return [];
  }, [store.pob2State]);

  const weaponSetKey = useMemo(
    () => (pobAvailable && bundle && weaponSetsToCompare.length > 1 ? `${store.currentBuildFingerprint}::ws:${weaponSetsToCompare.join(',')}` : ''),
    [pobAvailable, bundle, weaponSetsToCompare, store.currentBuildFingerprint],
  );

  useEffect(() => {
    if (!weaponSetKey || !bundle || !pobAvailable || weaponSetsToCompare.length <= 1) return;
    let cancelled = false;
    setWeaponSetCompare((prev) =>
      prev.key === weaponSetKey && Object.keys(prev.bySet).length === weaponSetsToCompare.length
        ? prev
        : { key: weaponSetKey, bySet: {}, loading: true, error: null },
    );
    void (async () => {
      try {
        const activeSet = activeGearSet(store.pob2State);
        const bySet: Partial<Record<1 | 2 | 3, PobOutputs>> = {};
        for (const ws of weaponSetsToCompare) {
          if (ws === activeSet && store.pobPrecise.view.outputs && !store.pobPrecise.view.stale) {
            bySet[ws] = store.pobPrecise.view.outputs;
          } else {
            bySet[ws] = await withPobBuildState({ ...store.pob2State, activeWeaponSet: ws }, bundle, (call) =>
              call<PobOutputs>('outputs'),
            );
          }
          if (cancelled) return;
        }
        setWeaponSetCompare({ key: weaponSetKey, bySet, loading: false, error: null });
      } catch (err) {
        if (cancelled) return;
        setWeaponSetCompare({
          key: weaponSetKey,
          bySet: {},
          loading: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [weaponSetKey, bundle, pobAvailable, weaponSetsToCompare, store.pob2State, store.pobPrecise?.view.outputs, store.pobPrecise?.view.stale]);

  const activePobCompare =
    usePobCompare && pobCompareResult.key === pobCompareKey && pobCompareResult.current && pobCompareResult.reference
      ? pobCompareResult
      : null;

  // When inspecting an AI proposal, show `proposal - current` so positive deltas always mean proposal gains.
  const rows = useMemo(() => {
    if (activePobCompare?.current && activePobCompare.reference) {
      return isProposalCompare
        ? comparePobPreciseOutputs(activePobCompare.reference, activePobCompare.current)
        : comparePobPreciseOutputs(activePobCompare.current, activePobCompare.reference);
    }
    if (!report || !referenceReport || !numericComparisonAvailable) return [];
    return isProposalCompare
      ? compareBuildReports(referenceReport, report)
      : compareBuildReports(report, referenceReport);
  }, [activePobCompare, report, referenceReport, isProposalCompare, numericComparisonAvailable]);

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
  const comparableRows = activePobCompare || numericComparisonAvailable ? rows : [];
  const shownRows = changedOnly ? comparableRows.filter((row) => row.delta !== 0) : comparableRows;
  const effectiveProposalDraftId = store.aiProposals.some((p) => p.id === proposalDraftId)
    ? proposalDraftId
    : (store.aiProposals[0]?.id ?? '');
  const effectiveVaultDraftId = store.savedBuilds.some((b) => b.id === vaultDraftId)
    ? vaultDraftId
    : (store.savedBuilds[0]?.id ?? '');

  const isExpert = store.displayPrefs?.uiMode !== 'simple';
  const hasRemoteServer = hasConfiguredSquadServer(store.serverUrl);
  const [comparingCode, setComparingCode] = useState(false);
  const [compareAuthHint, setCompareAuthHint] = useState<string | null>(null);

  const handleSetCompareCode = async () => {
    const raw = codeDraft.trim();
    if (!raw || comparingCode) return;
    setCompareAuthHint(null);

    const decodeUniversalWithTargetBundle = async (codeText: string) => {
      const trimmed = codeText.trim();
      let targetBundle = bundle;
      if (/^wlp2:/i.test(trimmed)) {
        const decoded = decodePob2BuildCode(`WLP2:${trimmed.slice(5)}`);
        if (decoded) {
          const targetVersion = calculationVersionForPatchMode(decoded.patchMode, decoded.treeVersion);
          if (targetBundle?.tree.version !== targetVersion) {
            targetBundle = await loadFullPob2Bundle(targetVersion);
          }
        }
      } else if (trimmed.startsWith('<')) {
        const xmlVersion = activePob2XmlCalculationVersion(trimmed);
        if (xmlVersion && targetBundle?.tree.version !== xmlVersion) {
          targetBundle = await loadFullPob2Bundle(xmlVersion);
        }
      }
      return importUniversalBuildCode(trimmed, targetBundle, loadFullPob2Bundle);
    };

    const wlp2Match = raw.match(/wlp2:[A-Za-z0-9+/_=-]+/i);
    if (wlp2Match) {
      const normalizedWlp2 = `WLP2:${wlp2Match[0].slice(5)}`;
      setComparingCode(true);
      try {
        const imported = await decodeUniversalWithTargetBundle(normalizedWlp2);
        const codeToCompare = imported ? encodePob2BuildCode(imported.state) : normalizedWlp2;
        if (store.setPob2CompareFromCode(codeToCompare)) setCodeDraft('');
      } catch {
        if (store.setPob2CompareFromCode(normalizedWlp2)) setCodeDraft('');
      } finally {
        setComparingCode(false);
      }
      return;
    }

    const classified = classifyDroppedOrPastedInput({ text: raw });
    if (classified.kind === 'external_guide_url') {
      store.pushToast(
        'gold',
        '외부 가이드는 먼저 보관함으로 가져와 주세요',
        '비교 입력란에는 PoB2 코드 · pobb.in · Maxroll 플래너 · .build를 넣거나, 먼저 가이드를 보관함으로 가져온 뒤 [보관함 빌드와 비교]를 선택해 주세요.',
      );
      return;
    }
    setComparingCode(true);
    try {
      const resolveBundleForGuide = async (guideNeeds10: boolean) => {
        if (guideNeeds10) {
          if (bundle?.tree.version === '1_0') return bundle;
          return loadFullPob2Bundle('1_0');
        }
        return bundle ?? loadFullPob2Bundle(calculationVersionForPatchMode(store.pob2State.patchMode, store.pob2State.treeVersion));
      };

      if (classified.kind === 'official_build') {
        const parsed = parseOfficialBuildJsonTolerant(raw);
        if (!parsed) {
          store.pushToast('crimson', '비교 대상 .build 오류', '.build JSON 형식을 확인해 주세요.');
          return;
        }
        const targetBundle = await resolveBundleForGuide(needsRelease10BundleForOfficialBuild(parsed.guide));
        const converted = buildStateFromOfficialBuild(parsed.guide, targetBundle);
        if (store.setPob2CompareFromCode(encodePob2BuildCode(converted.state))) {
          setCodeDraft('');
          store.pushToast('jade', '비교 기준 설정 완료', `${parsed.guide.name} (.build)`);
        }
        return;
      }

      if (classified.kind === 'maxroll_planner_url' && classified.hints?.plannerApiUrl) {
        let rawJson: string;
        try {
          rawJson = await fetchGuidePage(classified.hints.plannerApiUrl, store.serverUrl, store.squadToken);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Maxroll 플래너를 불러오지 못했습니다.';
          if (isGuideAuthRequiredError(err)) {
            setCompareAuthHint(msg);
            store.pushToast('gold', hasRemoteServer ? '파티 로그인 필요' : '웹 미리보기 제한', msg);
          } else {
            store.pushToast('crimson', 'Maxroll 비교 불러오기 실패', msg);
          }
          return;
        }
        const parsedPlanner = parseMaxrollPlannerJson(rawJson, classified.hints.slugTitle, classified.hints.variantId);
        if (!parsedPlanner) {
          store.pushToast('crimson', 'Maxroll 플래너 파싱 실패', 'Maxroll에서 .build 파일로 내보낸 뒤 붙여넣어 주세요.');
          return;
        }
        const targetBundle = await resolveBundleForGuide(needsRelease10BundleForOfficialBuild(parsedPlanner.guide));
        const converted = buildStateFromOfficialBuild(parsedPlanner.guide, targetBundle);
        if (store.setPob2CompareFromCode(encodePob2BuildCode(converted.state))) {
          setCodeDraft('');
          store.pushToast('jade', '비교 기준 설정 완료', `Maxroll 플래너 · ${parsedPlanner.guide.name}`);
        }
        return;
      }

      const extractedUrl = classified.extractedUrl ?? extractFirstUrlFromText(raw);
      const targetInput = extractedUrl ?? raw;
      const resolved = await resolveBuildImportInput(targetInput, store.serverUrl, store.squadToken);
      if (!resolved.ok) {
        if (resolved.requiresAuth) {
          setCompareAuthHint(resolved.error);
          store.pushToast('gold', hasRemoteServer ? '파티 로그인 필요' : '웹 미리보기 제한', resolved.error);
        } else {
          store.pushToast('crimson', '비교 대상 불러오기 실패', resolved.error);
        }
        return;
      }
      if (/^wlp2:/i.test(resolved.codeText.trim())) {
        const normalized = `WLP2:${resolved.codeText.trim().slice(5)}`;
        const imported = await decodeUniversalWithTargetBundle(normalized);
        const codeToCompare = imported ? encodePob2BuildCode(imported.state) : normalized;
        if (store.setPob2CompareFromCode(codeToCompare)) setCodeDraft('');
        return;
      }
      const parsedOfficial = parseOfficialBuildJsonTolerant(resolved.codeText);
      if (parsedOfficial) {
        const targetBundle = await resolveBundleForGuide(needsRelease10BundleForOfficialBuild(parsedOfficial.guide));
        const converted = buildStateFromOfficialBuild(parsedOfficial.guide, targetBundle);
        if (store.setPob2CompareFromCode(encodePob2BuildCode(converted.state))) {
          setCodeDraft('');
          store.pushToast('jade', '비교 기준 설정 완료', `${resolved.sourceLabel} · ${parsedOfficial.guide.name}`);
        }
        return;
      }
      const imported = await decodeUniversalWithTargetBundle(resolved.codeText);
      if (!imported) {
        if (await detectPoe1PobInput(resolved.codeText)) {
          store.pushToast('crimson', 'PoE 1(PoB1) 빌드 코드', 'Path of Exile 1 코드입니다. Path of Exile 2(PoB2) 코드나 링크를 넣어 주세요.');
          return;
        }
        store.pushToast('crimson', '비교 대상 코드 오류', 'pobb.in · poe.ninja · Maxroll 링크, WLP2, PoB2 코드 또는 .build JSON을 확인해 주세요.');
        return;
      }
      const savedOk = store.setPob2CompareFromCode(encodePob2BuildCode(imported.state));
      if (savedOk) {
        setCodeDraft('');
        store.pushToast('jade', '비교 기준 설정 완료', `${resolved.sourceLabel} · ${imported.state.buildName}`);
      }
    } catch {
      store.pushToast('crimson', '비교 대상 불러오기 실패', '코드 또는 링크를 다시 확인해 주세요.');
    } finally {
      setComparingCode(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {isExpert && report && <CalculationCoverageNotice report={report} precise={store.pobPrecise?.view ?? null} />}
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
                  (report?.calculation.completeDpsAvailable || Boolean(comparedProposal.verification)) ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        const res = store.applyAiProposal(comparedProposal.id);
                        if (!res.ok) {
                          store.pushToast('crimson', 'AI 제안 적용 실패', res.errorKo ?? '제안을 적용할 수 없습니다.');
                        }
                      }}
                    >
                      <Check size={12} />
                      이 제안 적용
                    </button>
                  ) : (
                    <span className="tag tag-gold" title="PoB2 1.0 정밀 검산이 완료된 제안만 바로 적용할 수 있습니다.">
                      1.0 정밀 검산 전 적용 불가
                    </span>
                  )
                )}
                {comparedProposal.status === 'pending' && isComparedProposalStale && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={async () => {
                      const res = await store.rebaseAiProposal(comparedProposal.id);
                      if (res.ok) {
                        store.setPob2CompareFromProposal(comparedProposal.id);
                      } else {
                        store.pushToast('crimson', 'AI 제안 재계산 실패', res.errorKo ?? '제안을 재계산할 수 없습니다.');
                      }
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

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 12 }}>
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
                placeholder="pobb.in / poe.ninja / Maxroll 링크, PoB2·WLP2 코드, .build JSON"
                value={codeDraft}
                onChange={(e) => {
                  setCodeDraft(e.target.value);
                  if (compareAuthHint) setCompareAuthHint(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isImeComposing(e)) void handleSetCompareCode();
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={comparingCode || !codeDraft.trim()}
                onClick={() => void handleSetCompareCode()}
              >
                {comparingCode ? '확인 중…' : '설정'}
              </button>
            </div>
            {compareAuthHint && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11.5, color: 'var(--gold-bright)', lineHeight: 1.45 }}>
                <span>
                  {compareAuthHint}{' '}
                  {hasRemoteServer
                    ? '(파티 로그인 후 다시 시도하거나 PoB2/.build 원문을 직접 붙여넣으세요.)'
                    : '(데스크톱 앱을 사용하거나 PoB2/.build 원문을 직접 붙여넣으세요.)'}
                </span>
                {hasRemoteServer && (
                  <div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => store.setAuthModalOpen(true)}
                    >
                      {store.squadToken ? '다시 로그인' : '파티 로그인 열기'}
                    </button>
                  </div>
                )}
              </div>
            )}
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
                  value={effectiveVaultDraftId}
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
                  disabled={!effectiveVaultDraftId}
                  onClick={() => store.setPob2CompareFromVault(effectiveVaultDraftId)}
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

      {pobAvailable && <PinnedCalculations key={pobCompareKey} store={store} />}
      {weaponSetsToCompare.length > 1 && pobAvailable && (
        <section className="panel" aria-label="무기 세트별 PoB2 정밀 비교">
          <div className="panel-header" style={{ padding: '10px 16px' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Cpu size={14} style={{ color: 'var(--gold)' }} />
              <h2 className="panel-title">무기 세트 I / II{weaponSetsToCompare.includes(3) ? ' / III' : ''} PoB2 정밀 비교</h2>
            </div>
            {weaponSetCompare.loading && <span className="panel-hint">계산 중…</span>}
            {weaponSetCompare.error && <span className="panel-hint" style={{ color: 'var(--crimson)' }}>{weaponSetCompare.error}</span>}
          </div>
          <div className="table-x-scroll">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th scope="col">무기 세트</th>
                  <th scope="col" className="right">주력 DPS</th>
                  <th scope="col" className="right">Full DPS</th>
                  <th scope="col" className="right">유효 생명력</th>
                  <th scope="col" className="right">생명력 / ES</th>
                  <th scope="col" className="right">물리 최대 피격</th>
                  <th scope="col" className="right">저항 (화/냉/번/카)</th>
                  <th scope="col" className="right">초당 사용</th>
                </tr>
              </thead>
              <tbody>
                {weaponSetsToCompare.map((ws) => {
                  const out = weaponSetCompare.key === weaponSetKey ? weaponSetCompare.bySet[ws] : undefined;
                  const p = out?.player;
                  const off = offenceOutput(out);
                  const isActiveWs = activeGearSet(store.pob2State) === ws;
                  const dps = off ? (pobNum(off, 'CombinedDPS') ?? pobNum(off, 'TotalDPS')) : null;
                  const full = p ? pobNum(p, 'FullDPS') : null;
                  const speed = off ? pobNum(off, 'Speed') : null;
                  return (
                    <tr key={ws}>
                      <th scope="row" style={{ fontWeight: 600 }}>
                        무기 세트 {'I'.repeat(ws)}
                        {isActiveWs && <span className="tag tag-gold" style={{ marginLeft: 6, fontSize: 10.5 }}>현재</span>}
                      </th>
                      <td className="right num gold">{off ? fmtCompact(dps) : '—'}</td>
                      <td className="right num">{p && full != null ? fmtCompact(full) : '—'}</td>
                      <td className="right num jade">{p ? fmtCompact(pobNum(p, 'TotalEHP')) : '—'}</td>
                      <td className="right num">
                        {p ? `${fmtInt(pobNum(p, 'Life'))} / ${fmtInt(pobNum(p, 'EnergyShield'))}` : '—'}
                      </td>
                      <td className="right num">{p ? fmtCompact(pobNum(p, 'PhysicalMaximumHitTaken')) : '—'}</td>
                      <td className="right num">
                        {p
                          ? `${fmtPct(pobNum(p, 'FireResist'))} / ${fmtPct(pobNum(p, 'ColdResist'))} / ${fmtPct(pobNum(p, 'LightningResist'))} / ${fmtPct(pobNum(p, 'ChaosResist'))}`
                          : '—'}
                      </td>
                      <td className="right num">{speed !== null ? speed.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {reference && !referenceReport && (
        <section className="panel panel-body" style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
          트리 데이터를 불러오면 비교 결과가 나옵니다.
        </section>
      )}

      {reference && referenceReport && report && (
        <>
          <section className="panel" aria-label="수치 비교">
            <div className="panel-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h2 className="panel-title">
                  {activePobCompare
                    ? 'PoB2 정밀 비교 (20개 핵심 지표)'
                    : numericComparisonAvailable
                      ? '수치 비교'
                      : usePobCompare && pobCompareResult.loading
                        ? 'PoB2 정밀 비교 계산 중…'
                        : '전체 수치 비교 · 검증 범위 외'}
                </h2>
                {pobAvailable && numericComparisonAvailable && (
                  <div className="segmented" role="group" aria-label="비교 엔진 선택">
                    <button
                      type="button"
                      className={`segmented-btn ${usePobCompare ? 'active' : ''}`}
                      style={{ padding: '2px 8px', fontSize: 11.5 }}
                      onClick={() => setCompareEngineMode('pob2')}
                    >
                      PoB2 정밀
                    </button>
                    <button
                      type="button"
                      className={`segmented-btn ${!usePobCompare ? 'active' : ''}`}
                      style={{ padding: '2px 8px', fontSize: 11.5 }}
                      onClick={() => setCompareEngineMode('estimate')}
                    >
                      간이 추정
                    </button>
                  </div>
                )}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} />
                다른 항목만
              </label>
            </div>
            {usePobCompare && pobCompareResult.key === pobCompareKey && pobCompareResult.error && (
              <p style={{ margin: 0, padding: '10px 18px', fontSize: 12.5, color: 'var(--crimson)' }}>
                PoB2 비교 계산 실패: {pobCompareResult.error}
              </p>
            )}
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
                {activePobCompare || numericComparisonAvailable
                  ? '두 빌드의 수치가 모두 같습니다.'
                  : usePobCompare && pobCompareResult.loading
                    ? 'PoB2 엔진으로 현재 빌드와 기준 빌드를 계산하는 중입니다…'
                    : '구성 차이만 표시합니다. 1.0 전체 캐릭터 수치는 PoB2 엔진 없이 검증 범위 밖입니다.'}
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
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 14 }}>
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
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 14, alignItems: 'start' }}>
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
