import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Cpu,
  FlaskConical,
  Map as MapIcon,
  Play,
  Shield,
  Sparkles,
  Square,
  Sprout,
  Swords,
  Undo2,
  AlertTriangle,
} from 'lucide-react';
import { calculatePassivePointUsage } from '../../engine/buildTreeExtras';
import {
  verifyStateWithPob2,
  type Pob2VerificationComparison,
} from '../../engine/equipmentSimulator';
import type {
  PassiveOptCandidate,
  PassiveOptDepth,
  PassiveOptObjective,
  PassiveOptProgress,
  PassiveOptResult,
} from '../../engine/passiveTreeOptimizer';
import { runPassiveOptimizationAsync } from '../../services/passiveOptimizerClient';
import type { LoadedPob2Bundle } from '../../services/pob2DataLoader';
import type { PobPreciseApi } from '../../store/usePobPrecise';
import type { Pob2BuildState, Pob2CalcReport } from '../../types/pob2';
import { PassiveTreeDiffMiniMap } from './PassiveTreeDiffMiniMap';

export interface PassiveTreePreviewPayload {
  labelKo: string;
  sourceBase: Pob2BuildState;
  nextState: Pob2BuildState;
  afterReport: Pob2CalcReport;
  dpsGainPct: number;
  ehpGainPct: number;
}

interface PassiveTreeOptimizerPanelProps {
  bundle: LoadedPob2Bundle;
  base: Pob2BuildState;
  precise: PobPreciseApi;
  onShowTree: (id: string) => void;
  onApplyBuildState?: (nextState: Pob2BuildState, labelKo: string) => void;
  onUndo?: () => boolean;
  canUndo?: boolean;
  onPreviewTreeDiff?: (payload: PassiveTreePreviewPayload) => void;
}

const GOAL_CARDS: ReadonlyArray<{
  id: PassiveOptObjective;
  titleKo: string;
  descKo: string;
  badgeKo: string;
  icon: typeof Swords;
}> = [
  {
    id: 'balanced',
    titleKo: '밸런스 추천',
    descKo: '화력과 생존력(EHP·최대 피격)을 균형 있게 동시에 끌어올립니다.',
    badgeKo: '가장 무난',
    icon: Sparkles,
  },
  {
    id: 'dps',
    titleKo: '딜 최대로',
    descKo: '주력 스킬 화력(피해·공속·치명타·관통)을 최우선으로 극대화합니다.',
    badgeKo: '극딜',
    icon: Swords,
  },
  {
    id: 'ehp',
    titleKo: '생존 · 안 죽게',
    descKo: '생명력·에너지 보호막·저항·최대 피격 생존력을 최우선으로 보강합니다.',
    badgeKo: '생존 특화',
    icon: Shield,
  },
  {
    id: 'grow_only',
    titleKo: '남은 포인트만 배정',
    descKo: '기존 노드는 하나도 빼지 않고 추가 포인트만 가장 효율적으로 찍습니다.',
    badgeKo: '리스펙 0원',
    icon: Sprout,
  },
];

const DEPTH_OPTIONS: ReadonlyArray<{ id: PassiveOptDepth; labelKo: string; hintKo: string }> = [
  { id: 'fast', labelKo: '빠르게', hintKo: '약 6천 개' },
  { id: 'deep', labelKo: '정밀 탐색', hintKo: '약 2만 개' },
  { id: 'extreme', labelKo: '극한 탐색', hintKo: '약 5만 개' },
];

const EXTRA_POINT_PRESETS = [0, 5, 10, 15, 20] as const;
const RESPEC_PRESETS = [
  { value: 0, label: '0P (유지)' },
  { value: 10, label: '10P (가볍게)' },
  { value: 20, label: '20P (적당히)' },
  { value: 40, label: '40P (대규모)' },
  { value: 120, label: '제한 없음' },
] as const;

function fmtPctSigned(v: number): string {
  const s = v > 0 ? '+' : '';
  return `${s}${v.toFixed(1)}%`;
}

function fmtNum(v: number): string {
  return Math.round(v).toLocaleString('ko-KR');
}

function deltaTone(v: number): string {
  if (v > 0.05) return 'is-pos';
  if (v < -0.05) return 'is-neg';
  return 'is-flat';
}

function ConvergenceSparkline({ result }: { result: PassiveOptResult }) {
  const pts = result.convergence;
  if (pts.length < 2) return null;
  const maxX = Math.max(1, pts[pts.length - 1].evalCount);
  const scores = pts.map((p) => p.bestScore);
  const minY = Math.min(...scores);
  const maxY = Math.max(...scores);
  const spanY = Math.max(0.001, maxY - minY);

  const w = 360;
  const h = 76;
  const pad = 8;
  const poly = pts
    .map((p) => {
      const x = pad + (p.evalCount / maxX) * (w - pad * 2);
      const y = h - pad - ((p.bestScore - minY) / spanY) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="sim-sparkline-box">
      <div className="sim-sparkline-head">
        <span>탐색 수렴 그래프 (평가 트리 수 vs 최고 목적 점수)</span>
        <span className="num">
          {result.evaluatedTrees.toLocaleString()}개 · {(result.elapsedMs / 1000).toFixed(2)}초 (초당{' '}
          {Math.round(result.evaluatedTrees / Math.max(0.05, result.elapsedMs / 1000)).toLocaleString()}개)
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="sim-sparkline-svg" role="img" aria-label="최적화 수렴 그래프">
        <polyline fill="none" stroke="var(--gold-bright)" strokeWidth="2" strokeLinejoin="round" points={poly} />
      </svg>
    </div>
  );
}

export function PassiveTreeOptimizerPanel({
  bundle,
  base,
  precise,
  onShowTree,
  onApplyBuildState,
  onUndo,
  canUndo,
  onPreviewTreeDiff,
}: PassiveTreeOptimizerPanelProps) {
  const pointUsage = useMemo(() => calculatePassivePointUsage(bundle.tree, base), [bundle.tree, base]);
  const remainingBudget = pointUsage.ordinaryBudget !== null
    ? Math.max(0, pointUsage.ordinaryBudget - pointUsage.ordinarySpent)
    : 0;

  const [objective, setObjective] = useState<PassiveOptObjective>('balanced');
  const [depth, setDepth] = useState<PassiveOptDepth>('deep');
  const [extraPoints, setExtraPoints] = useState<number>(() => Math.min(20, Math.max(0, remainingBudget || 10)));
  const [maxRespecPoints, setMaxRespecPoints] = useState<number>(20);
  const [protectJewelSockets, setProtectJewelSockets] = useState<boolean>(true);
  const [preserveAttrReqs, setPreserveAttrReqs] = useState<boolean>(true);
  const [preserveEleRes, setPreserveEleRes] = useState<boolean>(true);
  const [allowNewKeystones, setAllowNewKeystones] = useState<boolean>(false);

  const [running, setRunning] = useState<boolean>(false);
  const [progress, setProgress] = useState<PassiveOptProgress | null>(null);
  const [resultEntry, setResultEntry] = useState<{ sourceBase: Pob2BuildState; data: PassiveOptResult } | null>(null);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [justApplied, setJustApplied] = useState<boolean>(false);

  // Optional 1-click PoB2 LuaJIT/WASM cross-verification state
  const [verifyingPob2, setVerifyingPob2] = useState<boolean>(false);
  const [pob2Verify, setPob2Verify] = useState<{ candidateId: string; data: Pob2VerificationComparison } | null>(null);
  const [pob2VerifyError, setPob2VerifyError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const verifyAbortRef = useRef<AbortController | null>(null);
  const lastAppliedStateRef = useRef<Pob2BuildState | null>(null);

  // Invalidate stale optimization results & cancel in-flight jobs whenever the active build changes
  // (preserving only the just-applied banner for the exact state we just applied so Undo stays handy).
  useEffect(() => {
    if (lastAppliedStateRef.current !== null && base === lastAppliedStateRef.current) {
      return;
    }
    lastAppliedStateRef.current = null;
    abortRef.current?.abort();
    verifyAbortRef.current?.abort();
    setRunning(false);
    setProgress(null);
    setResultEntry(null);
    setSelectedCandidateId(null);
    setErrorMsg(null);
    setJustApplied(false);
    setVerifyingPob2(false);
    setPob2Verify(null);
    setPob2VerifyError(null);
  }, [base, bundle]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      verifyAbortRef.current?.abort();
    };
  }, []);

  const result = resultEntry?.data ?? null;
  const canApplyResult = Boolean(resultEntry && resultEntry.sourceBase === base);

  // Read live PoB2 calibration when available so 1.0 builds display exact anchored DPS!
  const calibration = useMemo(() => {
    const out = precise.view.outputs;
    if (!out) return { dps: null, critCh: null, critMu: null };
    const src = out.mainSkill.isMinion ? out.minion : out.player;
    const dps = typeof src?.CombinedDPS === 'number' && Number.isFinite(src.CombinedDPS) && src.CombinedDPS > 0
      ? src.CombinedDPS
      : null;
    const critCh = typeof src?.CritChance === 'number' && Number.isFinite(src.CritChance) && src.CritChance > 0
      ? src.CritChance
      : null;
    const critMu = typeof src?.CritMultiplier === 'number' && Number.isFinite(src.CritMultiplier) && src.CritMultiplier > 1
      ? (src.CritMultiplier < 20 ? src.CritMultiplier * 100 : src.CritMultiplier)
      : null;
    return { dps, critCh, critMu };
  }, [precise.view.outputs]);

  const activeCandidate: PassiveOptCandidate | null = useMemo(() => {
    if (!result || result.candidates.length === 0) return null;
    return result.candidates.find((c) => c.id === selectedCandidateId) ?? result.candidates[0];
  }, [result, selectedCandidateId]);

  const classStartId = useMemo(() => {
    const cls = bundle.tree.classes.find((c) => c.id === base.classId) ?? bundle.tree.classes[0];
    return cls?.startNodeId;
  }, [bundle.tree, base.classId]);

  const runOptimize = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setErrorMsg(null);
    setJustApplied(false);
    setPob2Verify(null);
    setPob2VerifyError(null);
    setProgress({
      phase: 'profiling',
      phaseKo: '전체 패시브 노드 수학적 효율 분석 준비 중...',
      evaluatedCount: 0,
      totalBudget: depth === 'extreme' ? 50_000 : depth === 'deep' ? 20_000 : 6_000,
      bestDpsGainPct: 0,
      bestEhpGainPct: 0,
      elapsedMs: 0,
    });

    const runSourceBase = base;
    lastAppliedStateRef.current = null;
    try {
      const res = await runPassiveOptimizationAsync(
        bundle,
        runSourceBase,
        {
          objective,
          depth,
          extraPoints,
          maxRespecPoints: objective === 'grow_only' ? 0 : maxRespecPoints,
          protectJewelSockets,
          preserveAttrReqs,
          preserveEleRes,
          allowNewKeystones,
          calibratedBaseDps: calibration.dps,
          calibratedCritChancePct: calibration.critCh,
          calibratedCritMultiPct: calibration.critMu,
        },
        {
          signal: ctrl.signal,
          onProgress: (p) => setProgress(p),
        },
      );
      if (!ctrl.signal.aborted) {
        setResultEntry({ sourceBase: runSourceBase, data: res });
        setSelectedCandidateId(res.recommendedId);
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        const message = err instanceof Error ? err.message : '최적화 계산 중 오류가 발생했습니다.';
        setErrorMsg(message);
      }
    } finally {
      if (!ctrl.signal.aborted) {
        setRunning(false);
      }
    }
  };

  const stopOptimize = () => {
    abortRef.current?.abort();
    setRunning(false);
    setProgress(null);
  };

  const runPob2CrossVerify = async (cand: PassiveOptCandidate) => {
    verifyAbortRef.current?.abort();
    const ctrl = new AbortController();
    verifyAbortRef.current = ctrl;
    setVerifyingPob2(true);
    setPob2VerifyError(null);
    try {
      const cmp = await verifyStateWithPob2(bundle, base, cand.nextState, ctrl.signal);
      if (!ctrl.signal.aborted) {
        setPob2Verify({ candidateId: cand.id, data: cmp });
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setPob2VerifyError(err instanceof Error ? err.message : 'PoB2 정밀 검산에 실패했습니다.');
      }
    } finally {
      if (!ctrl.signal.aborted) setVerifyingPob2(false);
    }
  };

  const progressPct = progress && progress.totalBudget > 0
    ? Math.min(100, Math.round((progress.evaluatedCount / progress.totalBudget) * 100))
    : 0;

  return (
    <div className="math-opt-root">
      {/* Intro status bar */}
      <section className="panel math-opt-setup">
        <div className="panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Cpu size={16} style={{ color: 'var(--gold-bright)' }} />
            <h2 className="panel-title">자동 패시브 트리 수학 최적화</h2>
            <span className="tag tag-gold">AI 없이 즉시 계산</span>
            {calibration.dps && (
              <span className="tag tag-jade" title="현재 내장 PoB2 실측 DPS를 기준점으로 보정했습니다.">
                PoB2 실측 기준 보정 중 ({fmtNum(calibration.dps)} DPS)
              </span>
            )}
          </div>
          <span className="panel-hint num">
            현재 일반 {pointUsage.ordinarySpent}P
            {pointUsage.ordinaryBudget !== null ? ` / 예산 ${pointUsage.ordinaryBudget}P (잔여 ${remainingBudget}P)` : ''}
          </span>
        </div>

        <div className="math-opt-body">
          {/* Step 1: 4 Gamer-Friendly Goal Cards */}
          <div className="math-step-label">1. 원하는 방향을 고르세요</div>
          <div className="math-goal-grid" role="radiogroup" aria-label="최적화 목표 선택">
            {GOAL_CARDS.map((card) => {
              const Icon = card.icon;
              const active = objective === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`math-goal-card ${active ? 'active' : ''}`}
                  onClick={() => setObjective(card.id)}
                >
                  <div className="math-goal-top">
                    <span className="math-goal-icon"><Icon size={16} /></span>
                    <strong>{card.titleKo}</strong>
                    <span className="math-goal-badge">{card.badgeKo}</span>
                  </div>
                  <p>{card.descKo}</p>
                </button>
              );
            })}
          </div>

          {/* Step 2: Plain-Korean Controls */}
          <div className="math-controls-grid">
            <div className="math-control-box">
              <div className="math-control-title">
                <span>2. 추가로 찍을 포인트</span>
                <strong className="num gold">+{extraPoints}P</strong>
              </div>
              <div className="math-pill-row">
                {EXTRA_POINT_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`filter-chip ${extraPoints === n ? 'active' : ''}`}
                    onClick={() => setExtraPoints(n)}
                  >
                    +{n}P
                  </button>
                ))}
                {remainingBudget > 0 && !EXTRA_POINT_PRESETS.includes(remainingBudget as 0 | 5 | 10 | 15 | 20) && (
                  <button
                    type="button"
                    className={`filter-chip ${extraPoints === remainingBudget ? 'active' : ''}`}
                    onClick={() => setExtraPoints(Math.min(60, remainingBudget))}
                  >
                    남은 {remainingBudget}P 전부
                  </button>
                )}
              </div>
              <div className="math-stepper-row">
                <input
                  type="range"
                  min={0}
                  max={40}
                  step={1}
                  aria-label="추가 패시브 포인트 슬라이더"
                  value={Math.min(40, extraPoints)}
                  onChange={(e) => setExtraPoints(Number(e.target.value))}
                />
                <span className="panel-hint">레벨업 미리보기나 남은 포인트 배정에 사용하세요.</span>
              </div>
            </div>

            <div className="math-control-box">
              <div className="math-control-title">
                <span>3. 기존 노드 교체 (리스펙 허용)</span>
                <strong className="num gold">
                  {objective === 'grow_only' ? '0P 고정' : maxRespecPoints >= 120 ? '제한 없음' : `최대 ${maxRespecPoints}P`}
                </strong>
              </div>
              {objective === 'grow_only' ? (
                <p className="panel-hint" style={{ margin: '4px 0 0' }}>
                  ‘남은 포인트만 배정’ 모드에서는 기존 배정 노드를 전혀 해제하지 않습니다.
                </p>
              ) : (
                <div className="math-pill-row">
                  {RESPEC_PRESETS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      className={`filter-chip ${maxRespecPoints === p.value ? 'active' : ''}`}
                      onClick={() => setMaxRespecPoints(p.value)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              )}
              <div className="math-control-title" style={{ marginTop: 10 }}>
                <span>탐색 깊이 (계산 트리 수)</span>
                <div className="segmented" role="group" aria-label="탐색 깊이">
                  {DEPTH_OPTIONS.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className={`segmented-btn ${depth === d.id ? 'active' : ''}`}
                      onClick={() => setDepth(d.id)}
                    >
                      {d.labelKo} <small>({d.hintKo})</small>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Step 3: Guardrail toggles */}
          <div className="math-guardrail-bar">
            <span className="math-guardrail-label">안전장치</span>
            <button
              type="button"
              className={`bool-toggle ${protectJewelSockets ? 'checked' : ''}`}
              aria-pressed={protectJewelSockets}
              title="빈 주얼 소켓까지 모두 유지합니다. 주얼이 장착된 소켓은 항상 보호됩니다."
              onClick={() => setProtectJewelSockets((v) => !v)}
            >
              <span className="bool-toggle-box">{protectJewelSockets && <Check size={10} strokeWidth={3} />}</span>
              주얼 소켓 보호
            </button>
            <button
              type="button"
              className={`bool-toggle ${preserveAttrReqs ? 'checked' : ''}`}
              aria-pressed={preserveAttrReqs}
              onClick={() => setPreserveAttrReqs((v) => !v)}
            >
              <span className="bool-toggle-box">{preserveAttrReqs && <Check size={10} strokeWidth={3} />}</span>
              힘·민첩·지능 요구치 유지
            </button>
            <button
              type="button"
              className={`bool-toggle ${preserveEleRes ? 'checked' : ''}`}
              aria-pressed={preserveEleRes}
              onClick={() => setPreserveEleRes((v) => !v)}
            >
              <span className="bool-toggle-box">{preserveEleRes && <Check size={10} strokeWidth={3} />}</span>
              원소 저항 유지
            </button>
            <button
              type="button"
              className={`bool-toggle ${allowNewKeystones ? 'checked' : ''}`}
              aria-pressed={allowNewKeystones}
              title="켜면 카오스 면역(CI)·혈마법 등 빌드 구조를 바꾸는 새 키스톤도 탐색에 포함합니다."
              onClick={() => setAllowNewKeystones((v) => !v)}
            >
              <span className="bool-toggle-box">{allowNewKeystones && <Check size={10} strokeWidth={3} />}</span>
              새 키스톤 허용
            </button>
          </div>

          {/* Big Primary Action CTA */}
          <div className="math-run-bar">
            {running ? (
              <button type="button" className="btn btn-danger" onClick={stopOptimize}>
                <Square size={14} />
                계산 중지
              </button>
            ) : (
              <button type="button" className="btn btn-primary math-run-btn" onClick={() => void runOptimize()}>
                <Play size={15} />
                최적 패시브 트리 찾기 ({DEPTH_OPTIONS.find((d) => d.id === depth)?.hintKo} 트리 수학 탐색)
              </button>
            )}
            <span className="panel-hint">
              백그라운드 워커에서 복사본으로만 계산합니다. [적용] 버튼을 누르기 전까지 내 빌드는 바뀌지 않습니다.
            </span>
          </div>

          {/* Live Worker Progress */}
          {running && progress && (
            <div className="math-progress-box" role="status" aria-live="polite">
              <div className="math-progress-head">
                <strong>{progress.phaseKo}</strong>
                <span className="num">
                  {progress.evaluatedCount.toLocaleString()} / {progress.totalBudget.toLocaleString()} 트리 · 최고 화력{' '}
                  <em className="jade">{fmtPctSigned(progress.bestDpsGainPct)}</em> · 생존{' '}
                  <em className="gold">{fmtPctSigned(progress.bestEhpGainPct)}</em> · {(progress.elapsedMs / 1000).toFixed(1)}초
                </span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.max(4, progressPct)}%` }} />
              </div>
            </div>
          )}

          {errorMsg && <p className="pobx-error" role="alert">{errorMsg}</p>}
        </div>
      </section>

      {/* Results Workspace */}
      {result && activeCandidate && (
        <section className="panel math-opt-results" aria-label="패시브 트리 최적화 결과">
          <div className="panel-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <CheckCircle2 size={16} style={{ color: 'var(--jade)' }} />
              <h3 className="panel-title">최적화 결과 · {result.evaluatedTrees.toLocaleString()}개 트리 계산 완료</h3>
              <span className="tag tag-quiet num">{(result.elapsedMs / 1000).toFixed(2)}초</span>
              <span className="tag tag-quiet">{result.skillNameKo} 기준</span>
            </div>
            <div className="math-cand-tabs" role="tablist" aria-label="최적화 후보 선택">
              {result.candidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  role="tab"
                  aria-selected={cand.id === activeCandidate.id}
                  className={`math-cand-tab ${cand.id === activeCandidate.id ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedCandidateId(cand.id);
                    setJustApplied(false);
                  }}
                >
                  <strong>{cand.roleLabelKo}</strong>
                  <small className="num">{cand.summaryTagKo}</small>
                </button>
              ))}
            </div>
          </div>

          {result.warningsKo.length > 0 && (
            <div className="math-warn-strip">
              <AlertTriangle size={14} />
              <div>{result.warningsKo.join(' · ')}</div>
            </div>
          )}

          <div className="math-result-body">
            {/* 6-KPI Before -> After Grid */}
            <div className="math-kpi-grid">
              <div className="math-kpi-card">
                <span className="math-kpi-label">{result.calibratedToPob2 ? '주력 화력 (PoB2 보정 DPS)' : '주력 화력 지수'}</span>
                <strong className={`math-kpi-delta num ${deltaTone(activeCandidate.dpsGainPct)}`}>
                  {fmtPctSigned(activeCandidate.dpsGainPct)}
                </strong>
                <span className="math-kpi-sub num">
                  {fmtNum(result.baseMetrics.effectiveDps)} → {fmtNum(activeCandidate.metrics.effectiveDps)}
                </span>
              </div>

              <div className="math-kpi-card">
                <span className="math-kpi-label">유효 생존력 (EHP)</span>
                <strong className={`math-kpi-delta num ${deltaTone(activeCandidate.ehpGainPct)}`}>
                  {fmtPctSigned(activeCandidate.ehpGainPct)}
                </strong>
                <span className="math-kpi-sub num">
                  {fmtNum(result.baseMetrics.overallEhp)} → {fmtNum(activeCandidate.metrics.overallEhp)}
                </span>
              </div>

              <div className="math-kpi-card">
                <span className="math-kpi-label">생명력 / 에너지 보호막</span>
                <strong className={`math-kpi-delta num ${deltaTone(activeCandidate.lifeDelta + activeCandidate.esDelta)}`}>
                  {activeCandidate.lifeDelta >= 0 ? '+' : ''}{fmtNum(activeCandidate.lifeDelta)} /{' '}
                  {activeCandidate.esDelta >= 0 ? '+' : ''}{fmtNum(activeCandidate.esDelta)}
                </strong>
                <span className="math-kpi-sub num">
                  생명 {fmtNum(activeCandidate.metrics.totalLife)} · ES {fmtNum(activeCandidate.metrics.totalEs)}
                </span>
              </div>

              <div className="math-kpi-card">
                <span className="math-kpi-label">최저 최대 피격 (원샷 방어)</span>
                <strong className={`math-kpi-delta num ${deltaTone(activeCandidate.minMaxHitGainPct)}`}>
                  {fmtPctSigned(activeCandidate.minMaxHitGainPct)}
                </strong>
                <span className="math-kpi-sub num">
                  물리 {fmtNum(activeCandidate.metrics.physMaxHit)} · 원소 {fmtNum(activeCandidate.metrics.eleMaxHit)}
                </span>
              </div>

              <div className="math-kpi-card">
                <span className="math-kpi-label">저항 (화 / 냉 / 번 / 카)</span>
                <strong className="math-kpi-delta num">
                  {activeCandidate.metrics.fireResPct} / {activeCandidate.metrics.coldResPct} / {activeCandidate.metrics.lightningResPct}%
                </strong>
                <span className="math-kpi-sub num">카오스 저항 {activeCandidate.metrics.chaosResPct}%</span>
              </div>

              <div className="math-kpi-card">
                <span className="math-kpi-label">변경 포인트</span>
                <strong className="math-kpi-delta num">
                  <span className="jade">+{activeCandidate.addedCount}</span> / <span className="crimson">-{activeCandidate.removedCount}</span>
                </strong>
                <span className="math-kpi-sub">
                  {activeCandidate.respecCount === 0 ? '리스펙 비용 없음' : `기존 노드 ${activeCandidate.respecCount}개 교체`}
                </span>
              </div>
            </div>

            {/* Plain-Korean highlights */}
            <div className="math-highlights-box">
              <ul>
                {activeCandidate.highlightsKo.map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
              {!activeCandidate.guardrailsPassed && activeCandidate.guardrailNotesKo.length > 0 && (
                <div className="math-guardrail-warn">
                  <AlertTriangle size={13} />
                  <span>주의: {activeCandidate.guardrailNotesKo.join(' · ')}</span>
                </div>
              )}
            </div>

            {/* Action Bar */}
            <div className="math-action-bar">
              {onApplyBuildState && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!canApplyResult}
                  onClick={() => {
                    if (!resultEntry || resultEntry.sourceBase !== base) return;
                    lastAppliedStateRef.current = activeCandidate.nextState;
                    onApplyBuildState(
                      activeCandidate.nextState,
                      `수학 시뮬레이터 · ${activeCandidate.roleLabelKo} (화력 ${fmtPctSigned(activeCandidate.dpsGainPct)}, 생존 ${fmtPctSigned(activeCandidate.ehpGainPct)})`,
                    );
                    setJustApplied(true);
                  }}
                >
                  <Check size={14} />
                  {justApplied ? '빌드에 적용됨' : '내 빌드에 바로 적용'}
                </button>
              )}
              {onUndo && (justApplied || canUndo) && (
                <button type="button" className="btn" onClick={() => { lastAppliedStateRef.current = null; if (onUndo()) setJustApplied(false); }}>
                  <Undo2 size={14} />
                  되돌리기
                </button>
              )}
              {onPreviewTreeDiff && canApplyResult && resultEntry && (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    onPreviewTreeDiff({
                      labelKo: `수학 시뮬레이터 · ${activeCandidate.roleLabelKo}`,
                      sourceBase: resultEntry.sourceBase,
                      nextState: activeCandidate.nextState,
                      afterReport: activeCandidate.afterReport,
                      dpsGainPct: activeCandidate.dpsGainPct,
                      ehpGainPct: activeCandidate.ehpGainPct,
                    })
                  }
                >
                  <MapIcon size={14} />
                  메인 패시브 트리에서 미리보기
                </button>
              )}
              {precise.view.available && canApplyResult && (
                <button
                  type="button"
                  className="btn"
                  disabled={verifyingPob2}
                  onClick={() => void runPob2CrossVerify(activeCandidate)}
                >
                  <FlaskConical size={14} />
                  {verifyingPob2 ? 'PoB2 엔진 검산 중...' : 'PoB2 정밀 엔진으로 실측 검산'}
                </button>
              )}
            </div>

            {/* Optional PoB2 Cross-Verification Result Card */}
            {pob2VerifyError && <p className="pobx-error" role="alert">{pob2VerifyError}</p>}
            {pob2Verify && pob2Verify.candidateId === activeCandidate.id && (
              <div className="math-pob2-verify-card">
                <div className="math-pob2-verify-head">
                  <strong>PoB2 공식 엔진 실측 검산 완료</strong>
                  <span className="panel-hint num">
                    {pob2Verify.data.skillName ?? '주력 스킬'} · {(pob2Verify.data.elapsedMs / 1000).toFixed(2)}초
                  </span>
                </div>
                <div className="math-pob2-verify-grid num">
                  <div>
                    <span>실측 주력 DPS</span>
                    <strong>
                      {pob2Verify.data.beforeDps !== null ? fmtNum(pob2Verify.data.beforeDps) : '—'} →{' '}
                      {pob2Verify.data.afterDps !== null ? fmtNum(pob2Verify.data.afterDps) : '—'}
                      {pob2Verify.data.dpsDeltaPct !== null && (
                        <em className={deltaTone(pob2Verify.data.dpsDeltaPct)}> ({fmtPctSigned(pob2Verify.data.dpsDeltaPct)})</em>
                      )}
                    </strong>
                  </div>
                  <div>
                    <span>실측 유효 생존력 (EHP)</span>
                    <strong>
                      {pob2Verify.data.beforeEhp !== null ? fmtNum(pob2Verify.data.beforeEhp) : '—'} →{' '}
                      {pob2Verify.data.afterEhp !== null ? fmtNum(pob2Verify.data.afterEhp) : '—'}
                      {pob2Verify.data.ehpDeltaPct !== null && (
                        <em className={deltaTone(pob2Verify.data.ehpDeltaPct)}> ({fmtPctSigned(pob2Verify.data.ehpDeltaPct)})</em>
                      )}
                    </strong>
                  </div>
                  <div>
                    <span>실측 생명력 / ES</span>
                    <strong>
                      {pob2Verify.data.afterLife !== null ? fmtNum(pob2Verify.data.afterLife) : '—'} /{' '}
                      {pob2Verify.data.afterEs !== null ? fmtNum(pob2Verify.data.afterEs) : '—'}
                    </strong>
                  </div>
                  <div>
                    <span>실측 화/냉/번/카 저항</span>
                    <strong>
                      {pob2Verify.data.afterFireRes ?? '—'} / {pob2Verify.data.afterColdRes ?? '—'} /{' '}
                      {pob2Verify.data.afterLightRes ?? '—'} / {pob2Verify.data.afterChaosRes ?? '—'}%
                    </strong>
                  </div>
                </div>
              </div>
            )}

            {/* Visual Diff Split: MiniMap + Notable Chips */}
            <div className="math-diff-split">
              <PassiveTreeDiffMiniMap
                tree={bundle.tree}
                classStartId={classStartId}
                baseAllocatedIds={base.allocatedNodeIds}
                addedNodeIds={activeCandidate.addedNodeIds}
                removedNodeIds={activeCandidate.removedNodeIds}
                onClickNode={onShowTree}
              />

              <div className="math-notables-col">
                <div className="math-notables-block">
                  <h4>신규 확보 주요 노드 ({activeCandidate.addedNotables.length}개)</h4>
                  {activeCandidate.addedNotables.length > 0 ? (
                    <div className="math-notable-list">
                      {activeCandidate.addedNotables.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          className="math-notable-chip is-added"
                          title={n.statsKo.join('\n')}
                          onClick={() => onShowTree(n.id)}
                        >
                          <strong>+ {n.nameKo}</strong>
                          <span>{n.statsKo[0] ?? n.nameEn}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="panel-hint">새로 추가되는 주요 노드가 없습니다 (소형/능력치 경로 최적화).</p>
                  )}
                </div>

                {activeCandidate.removedNotables.length > 0 && (
                  <div className="math-notables-block">
                    <h4>해제되는 주요 노드 ({activeCandidate.removedNotables.length}개)</h4>
                    <div className="math-notable-list">
                      {activeCandidate.removedNotables.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          className="math-notable-chip is-removed"
                          title={n.statsKo.join('\n')}
                          onClick={() => onShowTree(n.id)}
                        >
                          <strong>− {n.nameKo}</strong>
                          <span>{n.statsKo[0] ?? n.nameEn}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="math-attr-strip num">
                  <span>능력치 변화:</span>
                  <span>힘 {activeCandidate.attrDelta.str >= 0 ? '+' : ''}{activeCandidate.attrDelta.str} ({activeCandidate.metrics.str})</span>
                  <span>민첩 {activeCandidate.attrDelta.dex >= 0 ? '+' : ''}{activeCandidate.attrDelta.dex} ({activeCandidate.metrics.dex})</span>
                  <span>지능 {activeCandidate.attrDelta.int >= 0 ? '+' : ''}{activeCandidate.attrDelta.int} ({activeCandidate.metrics.int})</span>
                </div>
              </div>
            </div>

            {/* Collapsible Math Diagnostics for Nerds / Deep Theorycrafters */}
            <details className="math-details-drawer">
              <summary>
                <Activity size={14} /> 수학적 계산 상세 보기 (내 빌드 스탯 효율 분석 · 탐색 수렴 그래프)
              </summary>
              <div className="math-details-content">
                <div className="math-sens-box">
                  <h4>지금 내 빌드에서 효율이 높은 스탯 순위 (편미분 감도 분석)</h4>
                  <div className="math-sens-grid">
                    {result.sensitivities.map((s) => {
                      const mainVal = Math.max(Math.abs(s.dpsGainPct), Math.abs(s.ehpGainPct));
                      const barW = Math.min(100, Math.round(mainVal * 8));
                      return (
                        <div key={s.id} className="math-sens-row">
                          <div className="math-sens-label">
                            <strong>{s.labelKo}</strong>
                            <small>{s.unitLabelKo}</small>
                          </div>
                          <div className="math-sens-bar-wrap">
                            <div
                              className={`math-sens-bar ${s.dpsGainPct >= s.ehpGainPct ? 'is-dps' : 'is-ehp'}`}
                              style={{ width: `${Math.max(2, barW)}%` }}
                            />
                          </div>
                          <div className="math-sens-nums num">
                            {s.dpsGainPct !== 0 && <span className="jade">딜 {fmtPctSigned(s.dpsGainPct)}</span>}
                            {s.ehpGainPct !== 0 && <span className="gold">생존 {fmtPctSigned(s.ehpGainPct)}</span>}
                            {s.dpsGainPct === 0 && s.ehpGainPct === 0 && <span className="muted">0.0%</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <ConvergenceSparkline result={result} />
              </div>
            </details>
          </div>
        </section>
      )}
    </div>
  );
}
