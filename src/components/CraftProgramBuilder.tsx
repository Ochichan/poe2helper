import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, GitBranch, Play, Scale, Sliders, Upload } from 'lucide-react';
import { writeClipboard } from '../services/nativeBridge';
import type { CraftDb } from '../types/craftDb';
import {
  type CraftProgramNode,
  type CraftProgramResult,
} from '../engine/craftProgramEngine';
import { runCraftProgramInWorker } from '../engine/craftSimWorker';
import {
  createCraftItem,
  eligibleCraftMods,
  resolveCraftModWeight,
} from '../engine/craftSimEngine';
import {
  calibrateAffixWeightFromTrials,
  decodeCraftProgramCode,
  encodeCraftProgramCode,
  evaluateCraftVsBuyDecision,
} from '../engine/craftWeightCalibration';

interface CraftProgramBuilderProps {
  db: CraftDb;
  baseId: string;
  ilvl: number;
  targetModIds: string[];
  prices: Record<string, number>;
  onApplySelection?: (next: { baseId: string; ilvl: number; targetModIds: string[] }) => void;
}

type PresetProgramId = 'chaos_loop' | 'omen_whittling_loop' | 'fracture_exalt_branch';

const RARE_START_STEPS: CraftProgramNode[] = [
  { kind: 'step', step: { action: 'transmute' } },
  { kind: 'step', step: { action: 'augment' } },
  { kind: 'step', step: { action: 'regal' } },
  { kind: 'step', step: { action: 'exalt' } },
];

function buildPresetNodes(presetId: PresetProgramId, maxIterations: number): CraftProgramNode[] {
  const iters = Math.max(5, Math.min(120, Math.round(maxIterations) || 30));
  if (presetId === 'chaos_loop') {
    return [
      ...RARE_START_STEPS,
      {
        kind: 'repeat_until',
        condition: { type: 'has_all_targets' },
        maxIterations: iters,
        body: [{ kind: 'step', step: { action: 'chaos' } }],
      },
    ];
  }
  if (presetId === 'omen_whittling_loop') {
    return [
      ...RARE_START_STEPS,
      {
        kind: 'repeat_until',
        condition: { type: 'has_all_targets' },
        maxIterations: iters,
        body: [
          {
            kind: 'if_else',
            condition: { type: 'mod_count_lt', count: 6 },
            thenBody: [{ kind: 'step', step: { action: 'exalt' } }],
            elseBody: [{ kind: 'step', step: { action: 'chaos', omen: 'whittling' } }],
          },
        ],
      },
    ];
  }
  return [
    ...RARE_START_STEPS,
    {
      kind: 'if_else',
      condition: { type: 'has_any_target', minCount: 1 },
      thenBody: [{ kind: 'step', step: { action: 'fracture' } }],
      elseBody: [{ kind: 'step', step: { action: 'chaos' } }],
    },
    {
      kind: 'repeat_until',
      condition: { type: 'has_all_targets' },
      maxIterations: iters,
      body: [
        {
          kind: 'if_else',
          condition: { type: 'mod_count_lt', count: 6 },
          thenBody: [{ kind: 'step', step: { action: 'exalt' } }],
          elseBody: [{ kind: 'step', step: { action: 'chaos' } }],
        },
      ],
    },
  ];
}

const PROGRAM_META: Record<PresetProgramId, { labelKo: string; descKo: string; defaultMaxIter: number }> = {
  chaos_loop: {
    labelKo: '카오스 반복 (목표 옵션 나올 때까지)',
    descKo: '매 시행마다 새 4모드 희귀 베이스에서 시작해 목표 옵션이 나올 때까지 카오스 오브를 반복합니다.',
    defaultMaxIter: 40,
  },
  omen_whittling_loop: {
    labelKo: '징조(깎아내기) 조건 분기 제작',
    descKo: '빈 옵션이 남으면 엑잘, 6옵션이 차면 깎아내기 징조 + 카오스로 최저 레벨 옵션을 교체합니다.',
    defaultMaxIter: 25,
  },
  fracture_exalt_branch: {
    labelKo: '분열 고정 → 조건부 엑잘/카오스',
    descKo: '4모드 희귀에서 목표 중 1줄 이상 존재 시 분열 시도 후, 빈 칸은 엑잘·만석은 카오스로 마무리합니다.',
    defaultMaxIter: 20,
  },
};

function updateRepeatMaxIterations(
  nodes: readonly CraftProgramNode[],
  maxIterations: number,
): CraftProgramNode[] {
  return nodes.map((node) => {
    if (node.kind === 'repeat_until') {
      return {
        ...node,
        maxIterations,
        body: updateRepeatMaxIterations(node.body, maxIterations),
      };
    }
    if (node.kind === 'if_else') {
      return {
        ...node,
        thenBody: updateRepeatMaxIterations(node.thenBody, maxIterations),
        ...(node.elseBody ? { elseBody: updateRepeatMaxIterations(node.elseBody, maxIterations) } : {}),
      };
    }
    return node;
  });
}

function firstRepeatMaxIterations(nodes: readonly CraftProgramNode[]): number | null {
  for (const node of nodes) {
    if (node.kind === 'repeat_until') return node.maxIterations;
    if (node.kind === 'if_else') {
      const inner = firstRepeatMaxIterations(node.thenBody) ?? (node.elseBody ? firstRepeatMaxIterations(node.elseBody) : null);
      if (inner !== null) return inner;
    }
  }
  return null;
}

const fmtSignedFixed = (v: number, digits = 3) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`;

function parseNumericDraft(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function CraftProgramBuilder({ db, baseId, ilvl, targetModIds, prices, onApplySelection }: CraftProgramBuilderProps) {
  const [presetId, setPresetId] = useState<PresetProgramId>('omen_whittling_loop');
  const [importedRecipeTitle, setImportedRecipeTitle] = useState<string | null>(null);
  const [maxIterDraft, setMaxIterDraft] = useState<string>(() => String(PROGRAM_META.omen_whittling_loop.defaultMaxIter));
  const maxIter = (() => {
    const n = Math.trunc(Number(maxIterDraft));
    return Number.isFinite(n) && n >= 5 ? Math.min(120, n) : PROGRAM_META[presetId].defaultMaxIter;
  })();
  const [nodes, setNodes] = useState<CraftProgramNode[]>(() =>
    buildPresetNodes('omen_whittling_loop', PROGRAM_META.omen_whittling_loop.defaultMaxIter),
  );
  const [trialsDraft, setTrialsDraft] = useState('400');
  const trials = (() => {
    const n = Math.trunc(Number(trialsDraft));
    return Number.isFinite(n) && n >= 100 ? Math.min(5000, n) : 400;
  })();
  const currentBase = useMemo(() => db.bases.find((b) => b.id === baseId), [db.bases, baseId]);
  const isSpecialBase = Boolean(
    currentBase && ['Flask', 'Charm', 'Jewel', 'Waystone'].includes(currentBase.slot),
  );
  const [buyMarketEx, setBuyMarketEx] = useState('120');
  const [dpsGainPct, setDpsGainPct] = useState('12');
  const [simResult, setSimResult] = useState<CraftProgramResult | null>(null);
  const [simRunning, setSimRunning] = useState(false);
  const simAbortRef = useRef<AbortController | null>(null);
  const [shareInput, setShareInput] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => () => {
    simAbortRef.current?.abort();
  }, []);

  const targetKey = targetModIds.join(',');
  const nodesKey = useMemo(() => JSON.stringify(nodes), [nodes]);
  const pricesKey = useMemo(() => JSON.stringify(prices), [prices]);

  // Derive real pool weights from CraftDb so Bayesian calibration stays on the exact [0.09, 1.0] decay scale.
  const derivedPool = useMemo(() => {
    const pool = eligibleCraftMods(db, baseId, ilvl);
    const totalWeight = pool.reduce((sum, mod) => sum + resolveCraftModWeight(mod), 0);
    const targetMod = targetModIds[0] ? pool.find((m) => m.id === targetModIds[0]) : pool[0];
    const targetWeight = targetMod ? resolveCraftModWeight(targetMod) : 0.25;
    return {
      priorWeight: Number(targetWeight.toFixed(4)),
      poolWeight: Number(Math.max(targetWeight + 0.1, totalWeight).toFixed(4)),
      poolSize: pool.length,
    };
  }, [db, baseId, ilvl, targetModIds]);

  const [calPriorWeight, setCalPriorWeight] = useState(() => String(derivedPool.priorWeight));
  const [calPoolWeight, setCalPoolWeight] = useState(() => String(derivedPool.poolWeight));
  const [calObsHits, setCalObsHits] = useState('0');
  const [calObsTrials, setCalObsTrials] = useState('0');
  const [applyCalibration, setApplyCalibration] = useState(false);

  useEffect(() => {
    setCalPriorWeight(String(derivedPool.priorWeight));
    setCalPoolWeight(String(derivedPool.poolWeight));
  }, [derivedPool.priorWeight, derivedPool.poolWeight]);

  const calibrationCheck = useMemo(() => {
    const rawPrior = Number(calPriorWeight.replace(/,/g, '').trim());
    const rawPool = Number(calPoolWeight.replace(/,/g, '').trim());
    const rawHits = Number(calObsHits.replace(/,/g, '').trim());
    const rawTrials = Number(calObsTrials.replace(/,/g, '').trim());
    const warnings: string[] = [];
    const priorWeight = Number.isFinite(rawPrior) && rawPrior > 0 ? rawPrior : derivedPool.priorWeight;
    if (calPriorWeight.trim() !== '' && (!Number.isFinite(rawPrior) || rawPrior <= 0)) {
      warnings.push('사전 가중치는 0보다 큰 숫자여야 합니다.');
    }
    const totalPoolWeight = Number.isFinite(rawPool) && rawPool >= priorWeight ? rawPool : Math.max(priorWeight + 0.1, derivedPool.poolWeight);
    if (calPoolWeight.trim() !== '' && (!Number.isFinite(rawPool) || rawPool < priorWeight)) {
      warnings.push('전체 풀 합은 사전 가중치 이상이어야 합니다.');
    }
    const observedTrials = Number.isFinite(rawTrials) && rawTrials >= 0 ? Math.trunc(rawTrials) : 0;
    if (calObsTrials.trim() !== '' && (!Number.isFinite(rawTrials) || rawTrials < 0)) {
      warnings.push('총 시행 횟수는 0 이상의 정수여야 합니다.');
    }
    let observedHits = Number.isFinite(rawHits) && rawHits >= 0 ? Math.trunc(rawHits) : 0;
    if (calObsHits.trim() !== '' && (!Number.isFinite(rawHits) || rawHits < 0)) {
      warnings.push('관측 적중 수는 0 이상의 정수여야 합니다.');
    }
    if (observedHits > observedTrials) {
      warnings.push('관측 적중 수는 총 시행 횟수를 넘을 수 없어 총 시행 횟수로 제한했습니다.');
      observedHits = observedTrials;
    }
    return { priorWeight, totalPoolWeight, observedHits, observedTrials, warnings };
  }, [calPriorWeight, calPoolWeight, calObsHits, calObsTrials, derivedPool]);

  const calibration = useMemo(
    () =>
      calibrateAffixWeightFromTrials({
        modId: targetModIds[0] ?? 'target-mod',
        priorWeight: calibrationCheck.priorWeight,
        totalPoolWeight: calibrationCheck.totalPoolWeight,
        observedHits: calibrationCheck.observedHits,
        observedTrials: calibrationCheck.observedTrials,
      }),
    [targetModIds, calibrationCheck],
  );

  // Abort any in-flight simulation and clear stale results whenever program, trials, prices, or calibration inputs change.
  useEffect(() => {
    simAbortRef.current?.abort();
    simAbortRef.current = null;
    setSimRunning(false);
    setSimResult(null);
    return () => {
      simAbortRef.current?.abort();
    };
  }, [baseId, ilvl, targetKey, presetId, nodesKey, trials, pricesKey, applyCalibration, calibration.calibratedWeight]);

  const craftVsBuy = useMemo(
    () =>
      evaluateCraftVsBuyDecision({
        craftExpectedEx: simResult?.expectedCostEx ?? null,
        craftP50Ex: simResult?.p50CostEx ?? null,
        craftP90Ex: simResult?.p90CostEx ?? null,
        buyMarketEx: parseNumericDraft(buyMarketEx),
        pobDpsGainPct: parseNumericDraft(dpsGainPct),
      }),
    [simResult, buyMarketEx, dpsGainPct],
  );

  const selectPreset = (pid: PresetProgramId) => {
    const nextIter = PROGRAM_META[pid].defaultMaxIter;
    setImportedRecipeTitle(null);
    setPresetId(pid);
    setMaxIterDraft(String(nextIter));
    setNodes(buildPresetNodes(pid, nextIter));
  };

  const runSimulation = async () => {
    simAbortRef.current?.abort();
    const controller = new AbortController();
    simAbortRef.current = controller;
    setSimRunning(true);
    setStatusMsg('조건부 제작 시뮬레이션을 계산하는 중입니다…');
    try {
      const item = createCraftItem(baseId, ilvl);
      const clampedTrials = Math.max(100, Math.min(5000, Math.round(trials) || 400));
      const useCalibrated = applyCalibration && calibrationCheck.observedTrials > 0 && Boolean(targetModIds[0]);
      const res = await runCraftProgramInWorker(
        db,
        {
          item,
          program: nodes,
          targetModIds,
          trials: clampedTrials,
          seed: 20261214,
          prices,
          customWeights: useCalibrated && targetModIds[0]
            ? { [targetModIds[0]]: calibration.calibratedWeight }
            : undefined,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setSimResult(res);
      setStatusMsg(
        `${res.trials}회 조건부 제작 시뮬레이션 완료 (독립 4모드 희귀 시작 · 성공 ${res.hits}회, ${(res.hitProbability * 100).toFixed(2)}%${res.invalidTrials > 0 ? `, 무효 ${res.invalidTrials}회` : ''})`,
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        setStatusMsg(err instanceof Error ? err.message : '시뮬레이션 실행에 실패했습니다.');
      }
    } finally {
      if (simAbortRef.current === controller) {
        simAbortRef.current = null;
        setSimRunning(false);
      }
    }
  };

  const handleCopyShareCode = async () => {
    const code = encodeCraftProgramCode({
      v: 1,
      titleKo: importedRecipeTitle ?? PROGRAM_META[presetId].labelKo,
      baseId,
      ilvl,
      targetModIds,
      program: nodes,
    });
    setShareInput(code);
    const copied = await writeClipboard(code);
    setStatusMsg(
      copied
        ? '공유 코드를 클립보드에 복사했습니다. 친구에게 바로 붙여넣어 공유하세요.'
        : '공유 코드를 생성했습니다. 아래 입력란에서 복사해 공유하세요.',
    );
  };

  const handleImportShareCode = () => {
    const decoded = decodeCraftProgramCode(shareInput);
    if (!decoded) {
      setStatusMsg('유효한 WLCRAFT1: 레시피 코드가 아닙니다.');
      return;
    }
    setImportedRecipeTitle(decoded.titleKo || '가져온 레시피');
    setNodes(decoded.program);
    const importedIter = firstRepeatMaxIterations(decoded.program);
    if (importedIter !== null) {
      setMaxIterDraft(String(Math.max(5, Math.min(120, importedIter))));
    }
    const hasBase = db.bases.some((b) => b.id === decoded.baseId);
    if (onApplySelection && hasBase) {
      onApplySelection({
        baseId: decoded.baseId,
        ilvl: decoded.ilvl,
        targetModIds: decoded.targetModIds,
      });
      setStatusMsg(`레시피 "${decoded.titleKo}"와 베이스·목표 옵션 ${decoded.targetModIds.length}개를 함께 불러왔습니다.`);
    } else if (!hasBase) {
      setStatusMsg(`레시피 규칙(${decoded.program.length}단계)을 불러왔습니다. 단, 원본 베이스(${decoded.baseId})는 현재 데이터 버전에 없어 현재 베이스를 유지했습니다.`);
    } else {
      setStatusMsg(`레시피 "${decoded.titleKo}" (${decoded.program.length}개 최상위 노드)를 불러왔습니다.`);
    }
  };

  return (
    <section className="panel" aria-label="자동 반복 제작 시뮬레이터">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 className="panel-title">
            <GitBranch size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            자동 반복 제작 시뮬레이터 (제작 vs 구매 손익 계산)
          </h3>
          <p className="panel-hint" style={{ margin: '3px 0 0' }}>
            희귀 베이스에 조건부로 화폐를 반복 적용했을 때 예상 비용(평균 · 절반 · 상위 10%)과 거래소 구매가를 비교합니다.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(Object.keys(PROGRAM_META) as PresetProgramId[]).map((pid) => (
            <button
              key={pid}
              type="button"
              className={`btn btn-sm ${!importedRecipeTitle && presetId === pid ? 'btn-primary' : ''}`}
              onClick={() => selectPreset(pid)}
            >
              {PROGRAM_META[pid].labelKo}
            </button>
          ))}
        </div>
      </div>

      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 8 }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {importedRecipeTitle
              ? `불러온 공유 레시피 적용 중: ${importedRecipeTitle} (상단 프리셋을 클릭하면 기본 규칙으로 돌아갑니다.)`
              : PROGRAM_META[presetId].descKo}
          </div>
          <details>
            <summary style={{ cursor: 'pointer', fontSize: 11.5, color: 'var(--text-muted)' }}>
              제작 규칙 상세 보기 (고급)
            </summary>
            <pre className="mono" style={{ margin: '6px 0 0', fontSize: 11, overflowX: 'auto', opacity: 0.9 }}>
              {JSON.stringify(nodes, null, 2)}
            </pre>
          </details>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ fontSize: 12 }}>
              최대 반복{' '}
              <input
                className="input num"
                style={{ width: 64 }}
                type="number"
                min={5}
                max={120}
                value={maxIterDraft}
                onChange={(e) => {
                  setMaxIterDraft(e.target.value);
                  const n = Math.trunc(Number(e.target.value));
                  if (Number.isFinite(n) && n >= 5 && n <= 120) {
                    setNodes((prev) =>
                      importedRecipeTitle ? updateRepeatMaxIterations(prev, n) : buildPresetNodes(presetId, n),
                    );
                  }
                }}
                onBlur={() => {
                  setMaxIterDraft(String(maxIter));
                  setNodes((prev) =>
                    importedRecipeTitle ? updateRepeatMaxIterations(prev, maxIter) : buildPresetNodes(presetId, maxIter),
                  );
                }}
              />
            </label>
            <label style={{ fontSize: 12 }}>
              시행 횟수 (100~5000){' '}
              <input
                className="input num"
                style={{ width: 76 }}
                type="number"
                min={100}
                max={5000}
                value={trialsDraft}
                onChange={(e) => setTrialsDraft(e.target.value)}
                onBlur={() => setTrialsDraft(String(trials))}
              />
            </label>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={simRunning || targetModIds.length === 0 || isSpecialBase}
              title={isSpecialBase ? '플라스크·호신부·주얼·경로석 베이스는 조건부 희귀 루프를 지원하지 않습니다.' : undefined}
              onClick={() => void runSimulation()}
            >
              <Play size={13} /> {simRunning ? '계산 중…' : '조건부 시뮬레이션 실행'}
            </button>
            {simRunning && (
              <button type="button" className="btn btn-sm" onClick={() => simAbortRef.current?.abort()}>
                취소
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={() => void handleCopyShareCode()}>
              <Copy size={13} /> 공유 코드 복사
            </button>
            <input
              className="input mono"
              style={{ flex: '1 1 200px', fontSize: 11 }}
              value={shareInput}
              onChange={(e) => setShareInput(e.target.value)}
              placeholder="WLCRAFT1:... 레시피 코드 붙여넣기"
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={!shareInput.trim()}
              title={!shareInput.trim() ? '먼저 WLCRAFT1: 공유 코드를 붙여넣어 주세요.' : undefined}
              onClick={handleImportShareCode}
            >
              <Upload size={13} /> 불러오기
            </button>
          </div>
          {isSpecialBase ? (
            <div className="panel-hint" style={{ fontSize: 11.5 }}>
              플라스크·호신부·주얼·경로석은 희귀 제작 루프 대상이 아닙니다. 일반 무기·방어구·장신구 베이스에서 사용해 주세요.
            </div>
          ) : targetModIds.length === 0 ? (
            <div className="panel-hint" style={{ fontSize: 11.5 }}>
              제작 옵션 도감에서 목표 옵션을 1개 이상 선택하면 조건부 시뮬레이션 실행 버튼이 활성화됩니다.
            </div>
          ) : null}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 10 }}>
          <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 6, minWidth: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                <Sliders size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                직접 제작한 시행 기록으로 확률 보정 (고급)
              </span>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5 }}>
                <input
                  type="checkbox"
                  checked={applyCalibration}
                  onChange={(e) => setApplyCalibration(e.target.checked)}
                />
                시뮬레이션에 반영
              </label>
            </div>
            <div className="panel-hint" style={{ fontSize: 11 }}>
              현재 베이스 풀({derivedPool.poolSize}개 모드) 실척도 자동 동기화 (사전 {derivedPool.priorWeight} / 전체 {derivedPool.poolWeight})
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 6, fontSize: 11.5 }}>
              <label>
                사전 가중치
                <input className="input" value={calPriorWeight} onChange={(e) => setCalPriorWeight(e.target.value)} />
              </label>
              <label>
                전체 풀 합
                <input className="input" value={calPoolWeight} onChange={(e) => setCalPoolWeight(e.target.value)} />
              </label>
              <label>
                관측 적중
                <input className="input" value={calObsHits} onChange={(e) => setCalObsHits(e.target.value)} />
              </label>
              <label>
                총 시행
                <input className="input" value={calObsTrials} onChange={(e) => setCalObsTrials(e.target.value)} />
              </label>
            </div>
            <div style={{ fontSize: 12 }}>
              보정 가중치: <strong className="mono">{calibration.calibratedWeight}</strong>{' '}
              <span className="panel-hint">
                (사전 대비 {calibration.deltaPct >= 0 ? '+' : ''}{calibration.deltaPct}% · 사후 확률 {(calibration.posteriorProb * 100).toFixed(2)}%)
              </span>
            </div>
            {calibrationCheck.warnings.length > 0 && (
              <div className="panel-hint" role="alert" style={{ fontSize: 11, color: 'var(--gold)' }}>
                {calibrationCheck.warnings.join(' ')}
              </div>
            )}
          </div>

          <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 6, minWidth: 0 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>
              <Scale size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              제작(기대/P50/P90) vs 거래소 구매 손익 판정
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 11.5 }}>
              <label>
                거래소 매물가(엑잘){' '}
                <input
                  className="input num"
                  inputMode="decimal"
                  style={{ width: 76 }}
                  value={buyMarketEx}
                  onChange={(e) => setBuyMarketEx(e.target.value)}
                />
              </label>
              <label>
                PoB2 DPS 상승(%){' '}
                <input
                  className="input num"
                  inputMode="decimal"
                  style={{ width: 64 }}
                  value={dpsGainPct}
                  onChange={(e) => setDpsGainPct(e.target.value)}
                />
              </label>
            </div>
            <div style={{ fontSize: 12, fontWeight: 600, color: craftVsBuy.verdict === 'craft_clear' ? 'var(--jade)' : craftVsBuy.verdict === 'buy_clear' ? '#f08080' : 'var(--gold)' }}>
              {craftVsBuy.headlineKo}
            </div>
            {(craftVsBuy.dpsGainPerExCraft !== null || craftVsBuy.dpsGainPerExBuy !== null) && (
              <div className="panel-hint mono" style={{ fontSize: 11.5 }}>
                엑잘당 공격력 효율: 제작 {craftVsBuy.dpsGainPerExCraft !== null ? `${fmtSignedFixed(craftVsBuy.dpsGainPerExCraft)}%/엑잘` : '—'} · 구매 {craftVsBuy.dpsGainPerExBuy !== null ? `${fmtSignedFixed(craftVsBuy.dpsGainPerExBuy)}%/엑잘` : '—'}
              </div>
            )}
            {simResult && (
              <div className="panel-hint mono" style={{ fontSize: 11.5 }}>
                기대 {simResult.expectedCostEx ?? '—'} 엑잘 · 절반(50%) {simResult.p50CostEx ?? '—'} 엑잘 · 운이 나쁠 때(90%) {simResult.p90CostEx ?? '—'} 엑잘 · 95% 신뢰 구간 [{(simResult.confidence95.low * 100).toFixed(1)}%, {(simResult.confidence95.high * 100).toFixed(1)}%]
              </div>
            )}
          </div>
        </div>

        {statusMsg && <div role="status" className="panel-hint">{statusMsg}</div>}
      </div>
    </section>
  );
}
