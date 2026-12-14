import { useMemo, useState } from 'react';
import { Copy, GitBranch, Play, Scale, Sliders, Upload } from 'lucide-react';
import type { CraftDb } from '../types/craftDb';
import {
  runCraftProgramSimulation,
  type CraftProgramNode,
  type CraftProgramResult,
} from '../engine/craftProgramEngine';
import { createCraftItem } from '../engine/craftSimEngine';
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
}

type PresetProgramId = 'chaos_loop' | 'omen_whittling_loop' | 'fracture_exalt_branch';

const PROGRAM_PRESETS: Record<PresetProgramId, { labelKo: string; descKo: string; nodes: CraftProgramNode[] }> = {
  chaos_loop: {
    labelKo: '카오스 반복 (repeat_until 목표 달성)',
    descKo: '목표 접사가 모두 나올 때까지 카오스 오브를 최대 40회 반복합니다.',
    nodes: [
      {
        kind: 'repeat_until',
        condition: { type: 'has_all_targets' },
        maxIterations: 40,
        body: [{ kind: 'step', step: { action: 'chaos' } }],
      },
    ],
  },
  omen_whittling_loop: {
    labelKo: '징조(Whittling) 조건 분기 제작',
    descKo: '빈 접사가 남으면 엑잘, 가득 차면 카오스(깎아내기 징조 흐름)로 분기합니다.',
    nodes: [
      {
        kind: 'repeat_until',
        condition: { type: 'has_all_targets' },
        maxIterations: 25,
        body: [
          {
            kind: 'if_else',
            condition: { type: 'mod_count_lt', count: 6 },
            thenBody: [{ kind: 'step', step: { action: 'exalt' } }],
            elseBody: [{ kind: 'step', step: { action: 'chaos' } }],
          },
        ],
      },
    ],
  },
  fracture_exalt_branch: {
    labelKo: '분열 고정 → 조건부 엑잘/카오스',
    descKo: '목표 중 1줄 이상 존재 시 분열 시도 후, 목표 미달성 시 엑잘·카오스 분기를 수행합니다.',
    nodes: [
      {
        kind: 'if_else',
        condition: { type: 'has_any_target', minCount: 1 },
        thenBody: [{ kind: 'step', step: { action: 'fracture' } }],
        elseBody: [{ kind: 'step', step: { action: 'chaos' } }],
      },
      {
        kind: 'repeat_until',
        condition: { type: 'has_all_targets' },
        maxIterations: 20,
        body: [{ kind: 'step', step: { action: 'exalt' } }],
      },
    ],
  },
};

export function CraftProgramBuilder({ db, baseId, ilvl, targetModIds, prices }: CraftProgramBuilderProps) {
  const [presetId, setPresetId] = useState<PresetProgramId>('omen_whittling_loop');
  const [nodes, setNodes] = useState<CraftProgramNode[]>(PROGRAM_PRESETS.omen_whittling_loop.nodes);
  const [trials, setTrials] = useState(400);
  const [buyMarketEx, setBuyMarketEx] = useState('120');
  const [dpsGainPct, setDpsGainPct] = useState('12');
  const [simResult, setSimResult] = useState<CraftProgramResult | null>(null);
  const [shareInput, setShareInput] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Bayesian weight calibration inputs
  const [calPriorWeight, setCalPriorWeight] = useState('1000');
  const [calPoolWeight, setCalPoolWeight] = useState('25000');
  const [calObsHits, setCalObsHits] = useState('4');
  const [calObsTrials, setCalObsTrials] = useState('60');

  const calibration = useMemo(
    () =>
      calibrateAffixWeightFromTrials({
        modId: targetModIds[0] ?? 'target-mod',
        priorWeight: Number(calPriorWeight) || 1000,
        totalPoolWeight: Number(calPoolWeight) || 25000,
        observedHits: Number(calObsHits) || 0,
        observedTrials: Number(calObsTrials) || 0,
      }),
    [targetModIds, calPriorWeight, calPoolWeight, calObsHits, calObsTrials],
  );

  const craftVsBuy = useMemo(
    () =>
      evaluateCraftVsBuyDecision({
        craftExpectedEx: simResult?.expectedCostEx ?? null,
        craftP50Ex: simResult?.p50CostEx ?? null,
        craftP90Ex: simResult?.p90CostEx ?? null,
        buyMarketEx: Number(buyMarketEx) || null,
        pobDpsGainPct: Number(dpsGainPct) || null,
      }),
    [simResult, buyMarketEx, dpsGainPct],
  );

  const runSimulation = () => {
    const baseItem = createCraftItem(baseId, ilvl);
    const item = { ...baseItem, rarity: 'Rare' as const };
    const res = runCraftProgramSimulation(db, {
      item,
      program: nodes,
      targetModIds,
      trials: Math.max(50, Math.min(2000, trials)),
      seed: 20261214,
      prices,
      customWeights: targetModIds[0] ? { [targetModIds[0]]: calibration.calibratedWeight } : undefined,
    });
    setSimResult(res);
    setStatusMsg(`${res.trials}회 조건부 제작 시뮬레이션 완료 (성공 ${res.hits}회, ${(res.hitProbability * 100).toFixed(2)}%)`);
  };

  const handleCopyShareCode = () => {
    const code = encodeCraftProgramCode({
      v: 1,
      titleKo: PROGRAM_PRESETS[presetId].labelKo,
      baseId,
      ilvl,
      targetModIds,
      program: nodes,
    });
    setShareInput(code);
    setStatusMsg('공유 가능한 WLCRAFT1 레시피 코드를 생성했습니다.');
  };

  const handleImportShareCode = () => {
    const decoded = decodeCraftProgramCode(shareInput);
    if (!decoded) {
      setStatusMsg('유효한 WLCRAFT1: 레시피 코드가 아닙니다.');
      return;
    }
    setNodes(decoded.program);
    setStatusMsg(`레시피 "${decoded.titleKo}" (${decoded.program.length}개 최상위 노드)를 불러왔습니다.`);
  };

  return (
    <section className="panel" aria-label="조건부 제작 프로그램 빌더 및 베이지안 가중치 보정">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 className="panel-title">
            <GitBranch size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            조건부 제작 프로그램 빌더 (`if_else` · `repeat_until`) & 베이지안 가중치 보정
          </h3>
          <p className="panel-hint" style={{ margin: '3px 0 0' }}>
            단순 연타 대신 분기·반복 제작 프로그램을 구성해 기대/P50/P90 비용과 거래소 매물가를 비교합니다.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(Object.keys(PROGRAM_PRESETS) as PresetProgramId[]).map((pid) => (
            <button
              key={pid}
              type="button"
              className={`btn btn-sm ${presetId === pid ? 'btn-primary' : ''}`}
              onClick={() => {
                setPresetId(pid);
                setNodes(PROGRAM_PRESETS[pid].nodes);
              }}
            >
              {PROGRAM_PRESETS[pid].labelKo}
            </button>
          ))}
        </div>
      </div>

      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 8 }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{PROGRAM_PRESETS[presetId].descKo}</div>
          <pre className="mono" style={{ margin: 0, fontSize: 11, overflowX: 'auto', opacity: 0.9 }}>
            {JSON.stringify(nodes, null, 2)}
          </pre>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ fontSize: 12 }}>
              시행 횟수{' '}
              <input className="input" style={{ width: 72 }} type="number" value={trials} onChange={(e) => setTrials(Number(e.target.value) || 400)} />
            </label>
            <button type="button" className="btn btn-sm btn-primary" disabled={targetModIds.length === 0} onClick={runSimulation}>
              <Play size={13} /> 조건부 시뮬레이션 실행
            </button>
            <button type="button" className="btn btn-sm" onClick={handleCopyShareCode}>
              <Copy size={13} /> 공유 코드 생성
            </button>
            <input
              className="input mono"
              style={{ flex: '1 1 200px', fontSize: 11 }}
              value={shareInput}
              onChange={(e) => setShareInput(e.target.value)}
              placeholder="WLCRAFT1:... 레시피 코드 붙여넣기"
            />
            <button type="button" className="btn btn-sm" onClick={handleImportShareCode}>
              <Upload size={13} /> 불러오기
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 10 }}>
          <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 6 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>
              <Sliders size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              베이지안(Beta-Binomial) 유저 시행 로그 가중치 보정
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, fontSize: 11.5 }}>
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
          </div>

          <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 6 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>
              <Scale size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              제작(기대/P50/P90) vs 거래소 구매 손익 판정
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 11.5 }}>
              <label>
                거래소 매물가(Ex){' '}
                <input className="input" style={{ width: 76 }} value={buyMarketEx} onChange={(e) => setBuyMarketEx(e.target.value)} />
              </label>
              <label>
                PoB2 DPS 상승(%){' '}
                <input className="input" style={{ width: 64 }} value={dpsGainPct} onChange={(e) => setDpsGainPct(e.target.value)} />
              </label>
            </div>
            <div style={{ fontSize: 12, fontWeight: 600, color: craftVsBuy.verdict === 'craft_clear' ? 'var(--jade)' : craftVsBuy.verdict === 'buy_clear' ? 'var(--crimson)' : 'var(--gold)' }}>
              {craftVsBuy.headlineKo}
            </div>
            {simResult && (
              <div className="panel-hint mono" style={{ fontSize: 11.5 }}>
                기대 {simResult.expectedCostEx ?? '—'} Ex · P50 {simResult.p50CostEx ?? '—'} Ex · P90 {simResult.p90CostEx ?? '—'} Ex · 95% CI [{(simResult.confidence95.low * 100).toFixed(1)}%, {(simResult.confidence95.high * 100).toFixed(1)}%]
              </div>
            )}
          </div>
        </div>

        {statusMsg && <div role="status" className="panel-hint">{statusMsg}</div>}
      </div>
    </section>
  );
}
