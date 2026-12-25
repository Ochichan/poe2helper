import { useEffect, useMemo, useRef, useState } from 'react';
import { CraftEmulatorPanel } from '../components/CraftEmulatorPanel';
import { CraftVsBuyCard } from '../components/CraftVsBuyCard';
import { CraftRoutePlanner } from '../components/CraftRoutePlanner';
import { BLOODVIALS } from '../data/reforgeData';
import {
  calculateDeterministicCraftOdds,
  findOptimalCraftIlvl,
  isSupportedDeterministicCraftMethod,
  type CraftCurrencyTier,
  type DeterministicCraftMethod,
} from '../engine/craftProbability';
import {
  type CraftCondition,
  type CraftProgramNode,
  type CraftProgramResult,
  type CraftStrategyComparisonRow,
} from '../engine/craftProgramEngine';
import {
  CRAFT_PROVENANCE_BADGE_KO,
  affixesPerSide,
  availableEssences,
  craftItemText,
  createCraftItem,
  createCraftTargetPreview,
  eligibleCraftMods,
  specialCraftBase,
  supportedCraftAction,
  type CraftStep,
} from '../engine/craftSimEngine';
import {
  compareCraftStrategiesInWorker,
  runCraftProgramInWorker,
  runCraftSimulationInWorker,
} from '../engine/craftSimWorker';
import { getCraftPrices, localizeCraftCurrencyKo } from '../services/craftPrices';
import { writeClipboard } from '../services/nativeBridge';
import { deleteCraftPlan, readCraftPlans, saveCraftPlan, type SavedCraftPlan } from '../engine/craftPlanPersistence';
import { useCraftWorkbench } from '../store/craftWorkbench';
import type { AppStore } from '../store/useAppStore';
import type { CraftBase, CraftDb, CraftMod } from '../types/craftDb';
import type { CraftSelection } from '../types/craftSelection';
import './craftSim.css';

export type CraftSimSubTab = 'odds' | 'emulator' | 'strategy' | 'vs_buy';

type Props = {
  store: AppStore;
  db: CraftDb;
  selection: CraftSelection;
  onChangeSelection?: (next: CraftSelection) => void;
  initialSubTab?: CraftSimSubTab;
};

const ACTIONS: Record<CraftStep['action'], string> = {
  transmute: '진화',
  augment: '확장',
  regal: '제왕',
  exalt: '엑잘티드',
  chaos: '카오스',
  annul: '소멸',
  divine: '신성',
  fracture: '분열',
  vaal: '바알',
  essence: '에센스',
  forgemark: '각인 재련',
};

const TIERS = { normal: '일반', greater: '상급', perfect: '완벽한' } as const;

const METHOD_LABELS: Record<DeterministicCraftMethod, string> = {
  chaos: '카오스 오브',
  exalt: '엑잘티드 추가',
  transmute_augment: '진화 + 확장 (마법 2유효)',
  regal: '제왕의 오브',
  essence: '에센스 확정 + 엑잘',
  omen_prefix: '접두 징조 엑잘',
  omen_suffix: '접미 징조 엑잘',
};

const SUB_TABS: ReadonlyArray<{ id: CraftSimSubTab; labelKo: string }> = [
  { id: 'odds', labelKo: '확률 · 최적 iLvl' },
  { id: 'emulator', labelKo: '인터랙티브 에뮬레이터' },
  { id: 'strategy', labelKo: '조건부 루프 · 4전략 비교' },
  { id: 'vs_buy', labelKo: '제작 vs 구매' },
];

const num = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 3 });
const pct = (p: number) => `${(p * 100).toLocaleString('ko-KR', { maximumFractionDigits: 3 })}%`;
const exchangeHourLabel = (hour: number) =>
  `${new Date(hour * 1_000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

const RARITY_KO: Record<string, string> = {
  Normal: '일반',
  Magic: '마법',
  Rare: '희귀',
  Unique: '고유',
};

function stepLabel(step: CraftStep, db: CraftDb, modLabels?: ReadonlyMap<string, string>) {
  const essence = db.essences.find((e) => e.id === step.essenceId);
  const omenLabel =
    step.omen === 'prefix'
      ? '접두 징조'
      : step.omen === 'suffix'
        ? '접미 징조'
        : step.omen === 'whittling'
          ? '깎아내기 징조'
          : '';
  return [
    step.tier && step.tier !== 'normal' ? TIERS[step.tier] : '',
    ACTIONS[step.action],
    omenLabel,
    essence?.nameKo || essence?.nameEn,
    step.vial && step.vial !== 'none'
      ? BLOODVIALS.find((v) => v.id === step.vial)?.nameKo
      : '',
    step.markedModId ? (modLabels?.get(step.markedModId) ?? step.markedModId) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function conditionLabel(cond: CraftCondition, modLabels?: ReadonlyMap<string, string>): string {
  switch (cond.type) {
    case 'has_all_targets':
      return '모든 목표 옵션 달성';
    case 'has_any_target':
      return `목표 중 ${cond.minCount}개 이상 보유`;
    case 'has_mod':
      return `옵션 보유 (${modLabels?.get(cond.modId) ?? cond.modId})`;
    case 'has_fractured_target':
      return '분열된 목표 옵션 보유';
    case 'rarity_is':
      return `희귀도 == ${RARITY_KO[cond.rarity] ?? cond.rarity}`;
    case 'prefix_count_lt':
      return `접두 개수 < ${cond.count}`;
    case 'suffix_count_lt':
      return `접미 개수 < ${cond.count}`;
    case 'mod_count_lt':
      return `총 옵션 개수 < ${cond.count}`;
  }
}

function programPreviewLines(
  nodes: readonly CraftProgramNode[],
  db: CraftDb,
  modLabels?: ReadonlyMap<string, string>,
  depth = 0,
): string[] {
  const indent = '  '.repeat(depth);
  const lines: string[] = [];
  for (const node of nodes) {
    if (node.kind === 'step') {
      lines.push(`${indent}• ${stepLabel(node.step, db, modLabels)}`);
    } else if (node.kind === 'repeat_until') {
      lines.push(`${indent}↻ 반복 (최대 ${node.maxIterations}회, 종료: ${conditionLabel(node.condition, modLabels)}):`);
      lines.push(...programPreviewLines(node.body, db, modLabels, depth + 1));
    } else {
      lines.push(`${indent}? 조건 (${conditionLabel(node.condition, modLabels)}):`);
      lines.push(...programPreviewLines(node.thenBody, db, modLabels, depth + 1));
      if (node.elseBody?.length) {
        lines.push(`${indent}: 아니면:`);
        lines.push(...programPreviewLines(node.elseBody, db, modLabels, depth + 1));
      }
    }
  }
  return lines;
}

function ReleaseCraftPlan({ store, db, selection, base }: Props & { base: CraftBase }) {
  const sourceVersion = base.dataVersion ?? db.releaseSource?.gameVersion ?? db.gameVersion ?? '1.0';
  const [copied, setCopied] = useState(false);
  const preview = useMemo(() => {
    try {
      const item = createCraftTargetPreview(db, base.id, selection.ilvl, selection.targetModIds);
      return { item, raw: craftItemText(db, item), error: null };
    } catch (error) {
      return { item: null, raw: '', error: error instanceof Error ? error.message : String(error) };
    }
  }, [base.id, db, selection.ilvl, selection.targetModIds]);
  useEffect(() => {
    setCopied(false);
  }, [preview.raw]);
  const mods = useMemo(
    () => new Map(eligibleCraftMods(db, base.id, selection.ilvl).map((mod) => [mod.id, mod])),
    [base.id, db, selection.ilvl],
  );
  return (
    <div className="craft-session">
      <section className="panel panel-body craft-section" aria-label="1.0 목표 옵션 계획">
        <h2 className="panel-title">
          {base.nameKo ?? base.nameEn} <small>아이템 레벨 {selection.ilvl}</small>
        </h2>
        <p className="panel-hint">
          {sourceVersion} 공식 베이스별 옵션 데이터가 확인한 후보·접두/접미·티어·요구 레벨만 사용합니다. 결과 가중치가 없어 화폐 시도,
          시드, 반복 확률과 예상 비용은 비활성화됩니다.
        </p>
        {selection.targetModIds.length === 0 ? (
          <p role="status">제작 옵션 도감에서 목표 옵션을 선택하세요.</p>
        ) : (
          <ol className="craft-plan">
            {selection.targetModIds.map((id) => {
              const mod = mods.get(id);
              return (
                <li key={id}>
                  <strong>
                    {mod?.type === 'Prefix' ? '접두' : '접미'} ·{' '}
                    {mod?.tier ? `T${mod.tier}` : '동일 레벨 변형'}
                  </strong>{' '}
                  <span>
                    {mod?.stats.find((s) => s.textKo)?.textKo ?? mod?.lines.join(' / ') ?? id} · 요구 아이템 레벨 {mod?.level ?? '?'}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        {preview.error && <p role="alert">{preview.error}</p>}
        {preview.raw && (
          <>
            <textarea
              className="textarea mono"
              aria-label="1.0 목표 아이템 원문"
              readOnly
              rows={10}
              value={preview.raw}
            />
            <div className="craft-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const ok = await writeClipboard(preview.raw);
                  if (ok) {
                    setCopied(true);
                  } else {
                    store.pushToast('crimson', '클립보드 복사 실패', '아래 텍스트 영역에서 직접 선택해 복사하세요.');
                  }
                }}
              >
                {copied ? '클립보드에 복사됨' : '아이템 원문 복사'}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function buildDslPreset(
  preset: 'chaos_loop' | 'essence_slam' | 'omen_loop' | 'magic_loop',
  essence: CraftDb['essences'][number] | undefined,
  limit: number,
  targetMods: readonly CraftMod[],
): CraftProgramNode[] {
  if (preset === 'magic_loop') {
    // Flask/Charm bases only support Magic (1 Prefix + 1 Suffix) via transmute + augment.
    return [
      { kind: 'step', step: { action: 'transmute' } },
      {
        kind: 'if_else',
        condition: { type: 'has_all_targets' },
        thenBody: [],
        elseBody: [{ kind: 'step', step: { action: 'augment' } }],
      },
    ];
  }
  if (preset === 'chaos_loop') {
    return [
      { kind: 'step', step: { action: 'transmute' } },
      { kind: 'step', step: { action: 'augment' } },
      { kind: 'step', step: { action: 'regal' } },
      { kind: 'step', step: { action: 'exalt' } },
      {
        kind: 'repeat_until',
        condition: { type: 'has_all_targets' },
        maxIterations: 50,
        body: [{ kind: 'step', step: { action: 'chaos' } }],
      },
    ];
  }
  if (preset === 'essence_slam') {
    const exaltIfNeeded: CraftProgramNode = {
      kind: 'if_else',
      condition: { type: 'has_all_targets' },
      thenBody: [],
      elseBody: [
        {
          kind: 'if_else',
          condition: { type: 'mod_count_lt', count: limit * 2 },
          thenBody: [{ kind: 'step', step: { action: 'exalt' } }],
        },
      ],
    };
    const isRareEssence = Boolean(
      essence &&
        (essence.nameEn.startsWith('Perfect ') || essence.id.includes('CorruptedEssence')),
    );
    if (!essence) {
      return [
        { kind: 'step', step: { action: 'transmute' } },
        { kind: 'step', step: { action: 'augment' } },
        { kind: 'step', step: { action: 'regal' } },
        exaltIfNeeded,
        exaltIfNeeded,
        exaltIfNeeded,
      ];
    }
    if (isRareEssence) {
      return [
        { kind: 'step', step: { action: 'transmute' } },
        { kind: 'step', step: { action: 'augment' } },
        { kind: 'step', step: { action: 'regal' } },
        { kind: 'step', step: { action: 'essence', essenceId: essence.id } },
        exaltIfNeeded,
        exaltIfNeeded,
        exaltIfNeeded,
      ];
    }
    return [
      { kind: 'step', step: { action: 'transmute' } },
      { kind: 'step', step: { action: 'essence', essenceId: essence.id } },
      exaltIfNeeded,
      exaltIfNeeded,
      exaltIfNeeded,
    ];
  }
  const suffixOnly =
    targetMods.length > 0 && targetMods.every((m) => m.type === 'Suffix');
  return [
    { kind: 'step', step: { action: 'transmute' } },
    { kind: 'step', step: { action: 'augment' } },
    { kind: 'step', step: { action: 'regal' } },
    {
      kind: 'repeat_until',
      condition: { type: 'has_all_targets' },
      maxIterations: 40,
      body: [
        {
          kind: 'if_else',
          condition: suffixOnly
            ? { type: 'suffix_count_lt', count: limit }
            : { type: 'prefix_count_lt', count: limit },
          thenBody: [
            { kind: 'step', step: { action: 'exalt', omen: suffixOnly ? 'suffix' : 'prefix' } },
          ],
          elseBody: [{ kind: 'step', step: { action: 'chaos', omen: 'whittling' } }],
        },
      ],
    },
  ];
}

function CraftSession({
  store,
  db,
  selection,
  base,
  onChangeSelection,
  initialSubTab = 'odds',
  customWeightsText,
  onCustomWeightsTextChange,
  planMessage,
  onPlanMessageChange,
}: Props & {
  base: CraftBase;
  customWeightsText: string;
  onCustomWeightsTextChange: (next: string) => void;
  planMessage: string;
  onPlanMessageChange: (next: string) => void;
}) {
  const initial = useMemo(() => createCraftItem(base.id, selection.ilvl), [base.id, selection.ilvl]);
  const { session, update } = useCraftWorkbench();
  const { history, imprints, steps, start, trials, seed } = session;
  const item = history.at(-1)?.item ?? initial;

  const [subTab, setSubTab] = useState<CraftSimSubTab>(initialSubTab);

  const isMagicOnlyBase = affixesPerSide(base) === 1;
  const special = specialCraftBase(base);
  const supportedMethods = useMemo(
    () =>
      (Object.keys(METHOD_LABELS) as DeterministicCraftMethod[]).filter((m) =>
        isSupportedDeterministicCraftMethod(base, m),
      ),
    [base],
  );

  // Deterministic odds + Optimal iLvl state
  const [method, setMethod] = useState<DeterministicCraftMethod>(() =>
    isMagicOnlyBase ? 'transmute_augment' : 'chaos',
  );
  const [oddsTier, setOddsTier] = useState<CraftCurrencyTier>('normal');
  const [oddsEssenceId, setOddsEssenceId] = useState('');
  const [matchTierOrBetter, setMatchTierOrBetter] = useState(true);
  const [savedPlans, setSavedPlans] = useState<SavedCraftPlan[]>(readCraftPlans);
  const [savedPlanId, setSavedPlanId] = useState('');

  const effectiveMethod: DeterministicCraftMethod = supportedMethods.includes(method)
    ? method
    : (isMagicOnlyBase ? 'transmute_augment' : (supportedMethods[0] ?? 'chaos'));
  const effectiveOddsTier: CraftCurrencyTier = special ? 'normal' : oddsTier;

  useEffect(() => {
    if (!supportedMethods.includes(method)) {
      setMethod(isMagicOnlyBase ? 'transmute_augment' : (supportedMethods[0] ?? 'chaos'));
    }
    if (special && oddsTier !== 'normal') {
      setOddsTier('normal');
    }
  }, [base.id, isMagicOnlyBase, special, supportedMethods, method, oddsTier]);

  // Sequential plan state
  const [action, setAction] = useState<CraftStep['action']>('transmute');
  const [tier, setTier] = useState<NonNullable<CraftStep['tier']>>('normal');
  const [omen, setOmen] = useState<'' | NonNullable<CraftStep['omen']>>('');
  const [essenceId, setEssenceId] = useState('');
  const [simError, setSimError] = useState('');
  const [running, setRunning] = useState(false);
  const pending = useRef<AbortController | null>(null);

  // 4-strategy & DSL loop state
  const [strategyRows, setStrategyRows] = useState<CraftStrategyComparisonRow[] | null>(null);
  const [comparingStrategies, setComparingStrategies] = useState(false);
  const [compareError, setCompareError] = useState('');
  const [dslPreset, setDslPreset] = useState<'chaos_loop' | 'essence_slam' | 'omen_loop'>('chaos_loop');
  const [dslMaxIterDraft, setDslMaxIterDraft] = useState('50');
  const dslMaxIterations = (() => {
    const n = Math.trunc(Number(dslMaxIterDraft));
    return Number.isFinite(n) && n >= 1 ? Math.min(250, n) : 50;
  })();
  const [dslResult, setDslResult] = useState<CraftProgramResult | null>(null);
  const [dslRunning, setDslRunning] = useState(false);
  const [dslError, setDslError] = useState('');
  const strategyAbort = useRef<AbortController | null>(null);
  const dslAbort = useRef<AbortController | null>(null);

  const essences = useMemo(() => availableEssences(db, base), [db, base]);
  const activeOddsEssenceId = essences.some((e) => e.id === oddsEssenceId)
    ? oddsEssenceId
    : (essences[0]?.id ?? '');

  const prices = useMemo(
    () => getCraftPrices(store.marketRates, store.selectedLeague, store.craftExchange),
    [store.marketRates, store.selectedLeague, store.craftExchange],
  );
  const exchangePrices =
    store.craftExchange?.league === store.selectedLeague ? store.craftExchange : null;
  const priceSourceLabel = exchangePrices
    ? `GGG 시간별 거래 이력 · ${exchangeHourLabel(exchangePrices.hour)}`
    : store.marketRates.league !== store.selectedLeague || store.marketRates.awaitingQuotes
      ? '선택한 리그의 시세 대기 중'
      : store.marketRates.isLive
        ? '실시간 시세'
        : '참고 스냅샷';

  const customWeights = useMemo(() => {
    const out: Record<string, number> = {};
    for (const line of customWeightsText.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const [key, valRaw] = trimmed.split(/[:=]/).map((s) => s.trim());
      const val = Number(valRaw);
      if (key && Number.isFinite(val) && val >= 0) out[key] = val;
    }
    return Object.keys(out).length ? out : undefined;
  }, [customWeightsText]);

  const modMap = useMemo(
    () =>
      new Map<string, CraftMod>(
        [...db.mods, ...(db.specialMods ?? [])].map((m) => [m.id, m]),
      ),
    [db],
  );
  const targetMods = useMemo(
    () => selection.targetModIds.map((id) => modMap.get(id)).filter((m): m is CraftMod => Boolean(m)),
    [selection.targetModIds, modMap],
  );
  const modLabels = useMemo(
    () =>
      new Map(
        [...db.mods, ...(db.specialMods ?? []), ...db.essenceOnlyMods].map((m) => [
          m.id,
          m.stats.find((s) => s.textKo)?.textKo ?? m.lines.join(' / '),
        ]),
      ),
    [db],
  );

  const deterministicOdds = useMemo(() => {
    if (!selection.targetModIds.length) return { result: null, error: null };
    try {
      return {
        result: calculateDeterministicCraftOdds(db, {
          baseId: base.id,
          ilvl: selection.ilvl,
          targetModIds: selection.targetModIds,
          method: effectiveMethod,
          tier: effectiveOddsTier,
          essenceId: effectiveMethod === 'essence' ? activeOddsEssenceId : undefined,
          matchTierOrBetter,
          customWeights,
          prices,
        }),
        error: null,
      };
    } catch (err) {
      return { result: null, error: err instanceof Error ? err.message : String(err) };
    }
  }, [
    activeOddsEssenceId,
    base.id,
    customWeights,
    db,
    matchTierOrBetter,
    effectiveMethod,
    effectiveOddsTier,
    prices,
    selection.ilvl,
    selection.targetModIds,
  ]);

  const optimalIlvlAdvice = useMemo(() => {
    if (!selection.targetModIds.length) return null;
    try {
      return findOptimalCraftIlvl(db, base.id, selection.targetModIds, {
        currentIlvl: selection.ilvl,
        method: effectiveMethod,
        tier: effectiveOddsTier,
        essenceId: effectiveMethod === 'essence' ? activeOddsEssenceId : undefined,
        matchTierOrBetter,
        customWeights,
      });
    } catch {
      return null;
    }
  }, [
    activeOddsEssenceId,
    base.id,
    customWeights,
    db,
    matchTierOrBetter,
    effectiveMethod,
    effectiveOddsTier,
    selection.ilvl,
    selection.targetModIds,
  ]);

  const activeOddsEssence = useMemo(
    () => essences.find((e) => e.id === activeOddsEssenceId),
    [essences, activeOddsEssenceId],
  );
  const effectiveDslPreset: 'chaos_loop' | 'essence_slam' | 'omen_loop' | 'magic_loop' = isMagicOnlyBase
    ? 'magic_loop'
    : special
      ? 'chaos_loop'
      : dslPreset;
  const dslProgram = useMemo(() => {
    const limit = affixesPerSide(base);
    const nodes = buildDslPreset(effectiveDslPreset, activeOddsEssence, limit, targetMods);
    return nodes.map((n) =>
      n.kind === 'repeat_until' ? { ...n, maxIterations: dslMaxIterations } : n,
    );
  }, [activeOddsEssence, base, dslMaxIterations, effectiveDslPreset, targetMods]);
  const dslProgramKey = useMemo(() => JSON.stringify(dslProgram), [dslProgram]);

  const startItem = start === 'current' ? item : initial;
  const inputKey = useMemo(
    () =>
      JSON.stringify([
        startItem,
        steps,
        selection.targetModIds,
        prices,
        trials,
        seed,
        customWeights,
      ]),
    [startItem, steps, selection.targetModIds, prices, trials, seed, customWeights],
  );
  const result = session.estimate?.inputKey === inputKey ? session.estimate.result : null;

  useEffect(() => {
    setRunning(false);
    setSimError('');
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [inputKey]);

  const priceWeightKey = useMemo(
    () => `${JSON.stringify(prices)}|${customWeightsText}`,
    [prices, customWeightsText],
  );

  useEffect(() => {
    strategyAbort.current?.abort();
    strategyAbort.current = null;
    setComparingStrategies(false);
    setStrategyRows(null);
    setCompareError('');
    return () => {
      strategyAbort.current?.abort();
    };
  }, [base.id, selection.ilvl, selection.targetModIds, priceWeightKey, trials, seed]);

  useEffect(() => {
    dslAbort.current?.abort();
    dslAbort.current = null;
    setDslRunning(false);
    setDslResult(null);
    setDslError('');
    return () => {
      dslAbort.current?.abort();
    };
  }, [base.id, selection.ilvl, selection.targetModIds, priceWeightKey, dslProgramKey, trials, seed]);

  const tiered = !special && ['transmute', 'augment', 'regal', 'exalt', 'chaos'].includes(action);
  const omenable = !special && ['exalt', 'chaos', 'annul'].includes(action);
  const step: CraftStep = {
    action,
    ...(tiered ? { tier } : {}),
    ...(omenable && (action === 'chaos' || omen !== 'whittling') && omen ? { omen } : {}),
    ...(action === 'essence' ? { essenceId: essenceId || essences[0]?.id } : {}),
  };

  async function simulatePlan() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    update({ estimate: null });
    setRunning(true);
    setSimError('');
    try {
      const estimate = await runCraftSimulationInWorker(
        db,
        {
          item: startItem,
          steps,
          targetModIds: selection.targetModIds,
          trials,
          seed,
          prices,
          customWeights,
        },
        controller.signal,
      );
      if (!controller.signal.aborted) update({ estimate: { inputKey, result: estimate } });
    } catch (e) {
      if (!controller.signal.aborted) setSimError(e instanceof Error ? e.message : String(e));
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setRunning(false);
      }
    }
  }

  async function runFourStrategyCompare() {
    if (strategyAbort.current) strategyAbort.current.abort();
    const controller = new AbortController();
    strategyAbort.current = controller;
    setComparingStrategies(true);
    setCompareError('');
    try {
      const rows = await compareCraftStrategiesInWorker(
        db,
        {
          baseId: base.id,
          ilvl: selection.ilvl,
          targetModIds: selection.targetModIds,
          prices,
          trials,
          seed,
          customWeights,
        },
        controller.signal,
      );
      if (!controller.signal.aborted) setStrategyRows(rows);
    } catch (err) {
      if (!controller.signal.aborted) {
        setCompareError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (strategyAbort.current === controller) {
        strategyAbort.current = null;
        setComparingStrategies(false);
      }
    }
  }

  async function runDslLoopSimulation() {
    if (dslAbort.current) dslAbort.current.abort();
    const controller = new AbortController();
    dslAbort.current = controller;
    setDslRunning(true);
    setDslError('');
    try {
      // DSL presets always begin from a clean Normal base (transmute -> ...); never feed a Magic/Rare emulator item.
      const res = await runCraftProgramInWorker(
        db,
        {
          item: initial,
          program: dslProgram,
          targetModIds: selection.targetModIds,
          trials,
          seed,
          prices,
          customWeights,
        },
        controller.signal,
      );
      if (!controller.signal.aborted) setDslResult(res);
    } catch (err) {
      if (!controller.signal.aborted) {
        setDslError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (dslAbort.current === controller) {
        dslAbort.current = null;
        setDslRunning(false);
      }
    }
  }

  const bestStrategy = strategyRows?.find((r) => r.isRecommended) ?? null;
  const vsBuyExpectedEx =
    bestStrategy?.expectedCostEx ??
    dslResult?.expectedCostEx ??
    deterministicOdds.result?.expectedCostEx ??
    null;
  const vsBuyP90Ex =
    bestStrategy?.p90CostEx ??
    dslResult?.p90CostEx ??
    deterministicOdds.result?.confidence90CostEx ??
    null;
  const divRate = prices['divine orb'] ?? prices['divine'];

  function persistCurrentPlan() {
    try {
      const saved = saveCraftPlan({
        label: `${base.nameKo ?? base.nameEn} · iLv ${selection.ilvl} · 시드 ${seed}`,
        dataVersion: db.releaseSource?.gameVersion ?? db.gameVersion ?? '0.5',
        baseId: base.id,
        ilvl: selection.ilvl,
        targetModIds: [...selection.targetModIds],
        steps: steps.map((entry) => ({ ...entry })),
        trials,
        seed,
        customWeightsText,
      });
      setSavedPlans(readCraftPlans());
      setSavedPlanId(saved.id);
      onPlanMessageChange('제작 계획·목표·시드·시행 횟수를 이 기기에 저장했습니다.');
    } catch (error) {
      onPlanMessageChange(error instanceof Error ? error.message : String(error));
    }
  }

  function restorePlan() {
    const saved = savedPlans.find((plan) => plan.id === savedPlanId);
    if (!saved) return;
    const expectedVersion = db.releaseSource?.gameVersion ?? db.gameVersion ?? '0.5';
    if (saved.dataVersion !== expectedVersion) {
      onPlanMessageChange(`저장본 데이터 ${saved.dataVersion}와 현재 ${expectedVersion}가 달라 불러오지 않았습니다.`);
      return;
    }
    onCustomWeightsTextChange(saved.customWeightsText);
    onPlanMessageChange(`시드 ${saved.seed} 계획을 불러왔습니다. 같은 데이터·시세 입력으로 다시 실행하면 같은 결과를 재현합니다.`);
    onChangeSelection?.({ baseId: saved.baseId, ilvl: saved.ilvl, targetModIds: [...saved.targetModIds] });
    update({ steps: saved.steps.map((entry) => ({ ...entry })), trials: saved.trials, seed: saved.seed, estimate: null });
  }

  const isExpert = store.displayPrefs?.uiMode === 'expert';
  return (
    <div className="craft-session">
      <section className="panel panel-body craft-section" aria-label="제작 시뮬레이터 요약">
        <div className="craft-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <h2 className="panel-title">
            {base.nameKo ?? base.nameEn} <small>아이템 레벨 {selection.ilvl}</small>
          </h2>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => store.setReforgeSubTab('db')}
            >
              베이스 · 목표 옵션 고르기
            </button>
            <span className="tag tag-gold" style={{ whiteSpace: 'normal', maxWidth: '100%', lineHeight: 1.35 }}>
              {base.probabilityModel === 'pob2-level-model'
                ? CRAFT_PROVENANCE_BADGE_KO
                : '0.5 레거시 감쇠 가중치 모델'}
            </span>
          </div>
        </div>
        <p className="panel-hint">
          목표 옵션 ({selection.targetModIds.length}개):{' '}
          {selection.targetModIds.length
            ? selection.targetModIds.map((id) => modLabels.get(id) || id).join(' / ')
            : '위 [베이스 · 목표 옵션 고르기]에서 목표 옵션을 1~6개 선택하면 확률·최적 iLvl·4전략 비교가 활성화됩니다.'}
        </p>
        <div className="quiet-toolbar" style={{ padding: 0 }}>
          <button type="button" className="btn btn-sm" onClick={persistCurrentPlan}>현재 계획 로컬 저장</button>
          <select className="select" aria-label="저장된 제작 계획" value={savedPlanId} onChange={(event) => setSavedPlanId(event.target.value)}>
            <option value="">저장된 계획 선택</option>
            {savedPlans.map((plan) => <option key={plan.id} value={plan.id}>{plan.label} · {new Date(plan.savedAt).toLocaleDateString('ko-KR')}</option>)}
          </select>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!savedPlanId}
            title={!savedPlanId ? '먼저 불러올 저장 계획을 선택하세요' : '선택한 제작 계획 불러오기'}
            onClick={restorePlan}
          >
            계획 불러오기
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={!savedPlanId}
            title={!savedPlanId ? '먼저 삭제할 저장 계획을 선택하세요' : '선택한 제작 계획 삭제'}
            onClick={() => {
              if (!savedPlanId) return;
              const next = deleteCraftPlan(savedPlanId);
              setSavedPlans(next);
              setSavedPlanId('');
              onPlanMessageChange('선택한 저장 계획을 삭제했습니다.');
            }}
          >
            삭제
          </button>
        </div>
        {planMessage && <p className="panel-hint" role="status">{planMessage}</p>}

        <div className="underline-tabs" role="tablist" aria-label="제작 시뮬레이터 기능 전환" style={{ flexWrap: 'wrap', maxWidth: '100%' }}>
          {SUB_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={subTab === t.id}
              className={`underline-tab ${subTab === t.id ? 'active' : ''}`}
              onClick={() => setSubTab(t.id)}
            >
              {t.labelKo}
            </button>
          ))}
        </div>
      </section>

      {subTab === 'odds' && (
        <div className="craft-session">
          <section className="panel panel-body craft-section" aria-label="결정적 확률 계산기">
            <h3 className="panel-title">즉시 확률 계산기</h3>
            <div className="craft-inputs">
              <label>
                제작 방식
                <select
                  className="select"
                  aria-label="확률 계산 방식"
                  value={effectiveMethod}
                  onChange={(e) => setMethod(e.target.value as DeterministicCraftMethod)}
                >
                  {supportedMethods.map((k) => (
                    <option key={k} value={k}>
                      {METHOD_LABELS[k]}
                    </option>
                  ))}
                </select>
              </label>
              {!special && effectiveMethod !== 'essence' && (
                <label>
                  화폐 등급
                  <select
                    className="select"
                    aria-label="화폐 등급 선택"
                    value={effectiveOddsTier}
                    onChange={(e) => setOddsTier(e.target.value as CraftCurrencyTier)}
                  >
                    {Object.entries(TIERS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {effectiveMethod === 'essence' && (
                <label>
                  에센스
                  <select
                    className="select"
                    aria-label="에센스 선택"
                    value={activeOddsEssenceId}
                    onChange={(e) => setOddsEssenceId(e.target.value)}
                  >
                    {essences.length === 0 && <option value="">사용 가능한 에센스 없음</option>}
                    {essences.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.nameKo ?? e.nameEn}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={matchTierOrBetter}
                  onChange={(e) => setMatchTierOrBetter(e.target.checked)}
                />
                동일 시리즈 상위 티어 포함 (목표 티어 이상)
              </label>
            </div>

            {isExpert && (
              <details>
                <summary>사용자 가중치 오버라이드 (선택 · 한 줄에 modId=가중치 또는 group=가중치)</summary>
                <textarea
                  className="textarea mono"
                  rows={3}
                  aria-label="사용자 가중치 오버라이드"
                  placeholder="예: IncreasedLife=500"
                  value={customWeightsText}
                  onChange={(e) => onCustomWeightsTextChange(e.target.value)}
                />
              </details>
            )}

            {!selection.targetModIds.length && (
              <p role="status">제작 옵션 도감 탭에서 목표 옵션을 1~6개 선택하면 즉시 적중 확률과 최적 iLvl을 계산합니다.</p>
            )}
            {deterministicOdds.error && <p role="alert">{deterministicOdds.error}</p>}

            {deterministicOdds.result && (
              <>
                <div className="craft-metrics">
                  <div>
                    <small>1회 시도 적중률</small>
                    <strong>{pct(deterministicOdds.result.singleAttemptProbability)}</strong>
                    <span>
                      활성 풀 {deterministicOdds.result.poolSize}종 · 가중치{' '}
                      {num(deterministicOdds.result.totalPoolWeight)}
                    </span>
                  </div>
                  <div>
                    <small>기대 시도 횟수</small>
                    <strong>
                      {deterministicOdds.result.expectedAttempts === null
                        ? '불가'
                        : `${num(deterministicOdds.result.expectedAttempts)}회`}
                    </strong>
                    <span>
                      63% 신뢰:{' '}
                      {deterministicOdds.result.confidence63Attempts ?? '—'}회 · 90% 신뢰:{' '}
                      {deterministicOdds.result.confidence90Attempts ?? '—'}회
                    </span>
                  </div>
                  <div>
                    <small>기대 비용 / 90% 최악 비용</small>
                    <strong>
                      {deterministicOdds.result.expectedCostEx === null
                        ? '시세 미확인'
                        : `${num(deterministicOdds.result.expectedCostEx)} Ex`}
                    </strong>
                    <span>
                      90% 신뢰:{' '}
                      {deterministicOdds.result.confidence90CostEx === null
                        ? '—'
                        : `${num(deterministicOdds.result.confidence90CostEx)} Ex`}
                      {deterministicOdds.result.expectedCostEx !== null &&
                        divRate > 0 &&
                        ` · ${num(deterministicOdds.result.expectedCostEx / divRate)} Div`}
                    </span>
                  </div>
                </div>

                {deterministicOdds.result.missingPrices.length > 0 && (
                  <small>
                    시세 미확인 화폐:{' '}
                    {deterministicOdds.result.missingPrices.map(localizeCraftCurrencyKo).join(', ')}
                  </small>
                )}

                <div className="table-x-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>목표 옵션</th>
                        <th className="right">요구 iLv</th>
                        <th className="right">단일 롤 적중률</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deterministicOdds.result.perTarget.map((row) => (
                        <tr key={row.modId}>
                          <td>{row.labelKo}</td>
                          <td className="right num">iLv {row.eligibleFromIlvl}</td>
                          <td className="right num">{pct(row.singleRollProb)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {optimalIlvlAdvice && (
            <section className="panel panel-body craft-section" aria-label="최적 아이템 레벨 추천">
              <div className="craft-actions" style={{ justifyContent: 'space-between' }}>
                <h3 className="panel-title">최적 아이템 레벨 (iLv Sweet-Spot) 분석</h3>
                {onChangeSelection && optimalIlvlAdvice.optimalIlvl !== selection.ilvl && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      onChangeSelection({ ...selection, ilvl: optimalIlvlAdvice.optimalIlvl })
                    }
                  >
                    최적 iLv {optimalIlvlAdvice.optimalIlvl} 적용
                  </button>
                )}
              </div>

              <div className="craft-metrics">
                <div>
                  <small>최소 요구 iLv</small>
                  <strong>iLv {optimalIlvlAdvice.minRequiredIlvl}</strong>
                </div>
                <div>
                  <small>추천 최적 iLv</small>
                  <strong>iLv {optimalIlvlAdvice.optimalIlvl}</strong>
                  <span>적중률 {pct(optimalIlvlAdvice.optimalProbability)}</span>
                </div>
                <div>
                  <small>현재 (iLv {optimalIlvlAdvice.currentIlvl}) 대비 개선</small>
                  <strong>
                    {optimalIlvlAdvice.improvementPct > 0
                      ? `+${num(optimalIlvlAdvice.improvementPct)}%`
                      : '현재가 최적'}
                  </strong>
                  <span>제외되는 상위 희석 옵션 {optimalIlvlAdvice.excludedDilutingModsCount}개</span>
                </div>
              </div>

              {optimalIlvlAdvice.excludedModSamples.length > 0 && (
                <small>
                  제외되는 고레벨 희석 옵션 예시: {optimalIlvlAdvice.excludedModSamples.join(' · ')}
                </small>
              )}

              {optimalIlvlAdvice.curve.length > 1 && (
                <div className="craft-curve-box">
                  <small>iLv별 적중 확률 곡선 ({optimalIlvlAdvice.minRequiredIlvl} ~ 100)</small>
                  <svg
                    width="100%"
                    height="72"
                    viewBox="0 0 320 72"
                    preserveAspectRatio="none"
                    aria-label="iLv 확률 곡선"
                  >
                    {(() => {
                      const pts = optimalIlvlAdvice.curve;
                      const maxP = Math.max(...pts.map((p) => p.probability), 1e-9);
                      const minLv = pts[0].ilvl;
                      const spanLv = Math.max(1, pts[pts.length - 1].ilvl - minLv);
                      const poly = pts
                        .map((pt) => {
                          const x = 6 + ((pt.ilvl - minLv) / spanLv) * 308;
                          const y = 64 - (pt.probability / maxP) * 54;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ');
                      return (
                        <polyline
                          fill="none"
                          stroke="var(--gold)"
                          strokeWidth="2"
                          points={poly}
                        />
                      );
                    })()}
                  </svg>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {subTab === 'emulator' && (
        <CraftEmulatorPanel
          store={store}
          db={db}
          base={base}
          ilvl={selection.ilvl}
          history={history}
          imprints={imprints}
          prices={prices}
          customWeights={customWeights}
          onUpdateHistory={(next) => update({ history: next })}
          onUpdateImprints={(next) => update({ imprints: next })}
          onCopyHistoryToPlan={(copiedSteps) => {
            update({ steps: copiedSteps, start: 'base' });
            setSubTab('strategy');
          }}
        />
      )}

      {subTab === 'strategy' && (
        <div className="craft-session">
          <section className="panel panel-body craft-section" aria-label="4가지 제작 전략 자동 비교">
            <div className="craft-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 className="panel-title">4가지 제작 전략 자동 비교</h3>
                <small>{store.selectedLeague} · {priceSourceLabel} · 시행 {trials.toLocaleString()}회</small>
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={comparingStrategies || !selection.targetModIds.length}
                  title={!selection.targetModIds.length ? '제작 옵션 도감에서 목표 옵션을 1개 이상 선택해 주세요.' : undefined}
                  onClick={() => void runFourStrategyCompare()}
                >
                  {comparingStrategies
                    ? `4전략 비교 중 (${trials.toLocaleString()}회)…`
                    : `4전략 자동 비교 실행 (${trials.toLocaleString()}회)`}
                </button>
                {comparingStrategies && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => strategyAbort.current?.abort()}
                  >
                    취소
                  </button>
                )}
              </div>
            </div>

            {!selection.targetModIds.length && (
              <p role="status">제작 옵션 도감에서 목표 옵션을 선택하면 4가지 제작 전략을 자동으로 비교합니다.</p>
            )}
            {compareError && <p role="alert">{compareError}</p>}

            {strategyRows && (
              <div className="table-x-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>전략</th>
                      <th className="right">적중률</th>
                      <th className="right">기대 시도</th>
                      <th className="right">기대 비용</th>
                      <th className="right">P50 (중앙)</th>
                      <th className="right">P90 (최악)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {strategyRows.map((row) => (
                      <tr key={row.strategyId}>
                        <td>
                          <strong>{row.nameKo}</strong>{' '}
                          {row.isRecommended && <span className="tag tag-jade">추천</span>}
                          {!row.applicable && <span className="tag tag-quiet">미적용</span>}
                          <small style={{ display: 'block' }}>
                            {row.applicable ? row.summaryKo : row.skipReason}
                          </small>
                        </td>
                        <td className="right num">
                          {row.applicable ? pct(row.hitProbability) : '—'}
                        </td>
                        <td className="right num">
                          {row.expectedAttempts === null ? '—' : `${num(row.expectedAttempts)}회`}
                        </td>
                        <td className="right num">
                          {row.expectedCostEx === null
                            ? row.missingPrices.length
                              ? `시세 누락(${row.missingPrices.length})`
                              : '—'
                            : `${num(row.expectedCostEx)} Ex`}
                        </td>
                        <td className="right num">
                          {row.p50CostEx === null ? '—' : `${num(row.p50CostEx)} Ex`}
                        </td>
                        <td className="right num">
                          {row.p90CostEx === null ? '—' : `${num(row.p90CostEx)} Ex`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {strategyRows && (
            isExpert ? (
              <CraftRoutePlanner rows={strategyRows} />
            ) : (
              <details className="sub-card">
                <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>
                  상세 제작 경로 · 회수 가치 · 예산 비교 펼치기 (전문가용)
                </summary>
                <div style={{ marginTop: 10 }}>
                  <CraftRoutePlanner rows={strategyRows} />
                </div>
              </details>
            )
          )}

          <section className="panel panel-body craft-section" aria-label="조건부 루프 DSL 시뮬레이터">
            <h3 className="panel-title">조건부 루프 (DSL) 시뮬레이터</h3>
            <p className="panel-hint" style={{ margin: 0 }}>
              {isMagicOnlyBase
                ? '플라스크·부적은 마법 등급(접두 1 · 접미 1)까지만 제작되므로 [진화 + 확장] 단일 시도 모델이 자동 적용됩니다.'
                : '매 시행마다 에뮬레이터 상태와 무관하게 깨끗한 일반(Normal) 베이스에서 시작해 반복 확률과 비용을 계산합니다.'}
            </p>
            <div className="craft-inputs">
              <label>
                루프 프리셋
                <select
                  className="select"
                  aria-label="조건부 루프 프리셋"
                  value={effectiveDslPreset}
                  disabled={isMagicOnlyBase}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (next === 'chaos_loop' || next === 'essence_slam' || next === 'omen_loop') {
                      setDslPreset(next);
                    }
                  }}
                >
                  {isMagicOnlyBase ? (
                    <option value="magic_loop">진화 + 확장 (플라스크·부적 마법 2유효)</option>
                  ) : (
                    <>
                      <option value="chaos_loop">카오스 반복 루프 (목표 달성까지 반복)</option>
                      {!special && (
                        <option value="essence_slam">에센스 + 조건부 엑잘 추가</option>
                      )}
                      {!special && (
                        <option value="omen_loop">징조 가이드 (접두/접미 + 깎아내기 카오스)</option>
                      )}
                    </>
                  )}
                </select>
              </label>
              {!isMagicOnlyBase && (
                <label>
                  최대 반복 횟수
                  <input
                    className="input num"
                    type="number"
                    min={1}
                    max={250}
                    value={dslMaxIterDraft}
                    onChange={(e) => setDslMaxIterDraft(e.target.value)}
                    onBlur={() => setDslMaxIterDraft(String(dslMaxIterations))}
                  />
                </label>
              )}
              <label>
                실험 횟수
                <select
                  className="select"
                  value={trials}
                  onChange={(e) => update({ trials: Number(e.target.value) })}
                >
                  {[1000, 2500, 5000, 100000].map((n) => (
                    <option key={n} value={n}>
                      {n.toLocaleString()}회{n === 100000 ? ' (검증용)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <pre className="mono" style={{ fontSize: 12, whiteSpace: 'pre-wrap', margin: 0 }}>
              {programPreviewLines(dslProgram, db, modLabels).join('\n')}
            </pre>

            <div className="craft-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={dslRunning || !selection.targetModIds.length}
                title={!selection.targetModIds.length ? '제작 옵션 도감에서 목표 옵션을 1개 이상 선택해 주세요.' : undefined}
                onClick={() => void runDslLoopSimulation()}
              >
                {dslRunning ? '루프 시뮬레이션 실행 중…' : '조건부 루프 시뮬레이션 실행'}
              </button>
              {dslRunning && (
                <button type="button" className="btn" onClick={() => dslAbort.current?.abort()}>
                  취소
                </button>
              )}
            </div>
            {dslError && <p role="alert">{dslError}</p>}
            {dslResult && (
              <>
                {dslResult.invalidTrials > 0 && (
                  <p role="alert" style={{ color: 'var(--crimson)', margin: 0, fontSize: 12.5 }}>
                    무효 시행 {num(dslResult.invalidTrials)}회가 발생했습니다. 현재 베이스({base.nameKo ?? base.nameEn})에서 지원하지 않는 화폐 단계가 포함되어 있는지 확인해 주세요.
                  </p>
                )}
                <div className="craft-metrics">
                  <div>
                    <small>달성률</small>
                    <strong>{pct(dslResult.hitProbability)}</strong>
                    <span>
                      {num(dslResult.hits)} / {num(dslResult.trials)}회 (평균 {num(dslResult.avgOperationsPerTrial)}단계)
                      {' '}· 95% 구간 {pct(dslResult.confidence95.low)}–{pct(dslResult.confidence95.high)}
                      {dslResult.operationCappedTrials > 0 ? ` · 연산 상한 중단 ${num(dslResult.operationCappedTrials)}회` : ''}
                      {dslResult.invalidTrials > 0 ? ` · 무효 ${num(dslResult.invalidTrials)}회` : ''}
                    </span>
                  </div>
                  <div>
                    <small>기대 비용</small>
                    <strong>
                      {dslResult.expectedCostEx === null ? '산정 불가' : `${num(dslResult.expectedCostEx)} Ex`}
                    </strong>
                  </div>
                  <div>
                    <small>P50 / P90 비용 분포</small>
                    <strong>
                      {dslResult.p50CostEx === null ? '—' : `${num(dslResult.p50CostEx)} Ex`} /{' '}
                      {dslResult.p90CostEx === null ? '—' : `${num(dslResult.p90CostEx)} Ex`}
                    </strong>
                  </div>
                </div>
              </>
            )}
          </section>

          <details className="panel panel-body craft-section">
            <summary>단순 순차 계획 시뮬레이터 ({steps.length}단계)</summary>
            <div className="craft-inputs">
              <label>
                공정
                <select
                  className="select"
                  aria-label="제작 공정"
                  value={action}
                  onChange={(e) => setAction(e.target.value as CraftStep['action'])}
                >
                  {Object.entries(ACTIONS)
                    .filter(([key]) => {
                      if (key === 'forgemark') return false;
                      if (key === 'essence' && essences.length === 0) return false;
                      return supportedCraftAction(base, key as CraftStep['action']);
                    })
                    .map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                </select>
              </label>
              {tiered && (
                <label>
                  화폐 등급
                  <select
                    className="select"
                    value={tier}
                    onChange={(e) => setTier(e.target.value as typeof tier)}
                  >
                    {Object.entries(TIERS).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {omenable && (
                <label>
                  징조
                  <select
                    className="select"
                    value={omen}
                    onChange={(e) => setOmen(e.target.value as typeof omen)}
                  >
                    <option value="">미사용</option>
                    <option value="prefix">접두 대상</option>
                    <option value="suffix">접미 대상</option>
                    {action === 'chaos' && <option value="whittling">깎아내기 (Whittling)</option>}
                  </select>
                </label>
              )}
              {action === 'essence' && (
                <label>
                  에센스
                  <select
                    className="select"
                    value={step.essenceId ?? ''}
                    onChange={(e) => setEssenceId(e.target.value)}
                  >
                    {essences.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.nameKo ?? e.nameEn}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                시작 아이템
                <select
                  className="select"
                  value={start}
                  onChange={(e) => update({ start: e.target.value as typeof start })}
                >
                  <option value="current">현재 제작 결과</option>
                  <option value="base">빈 베이스</option>
                </select>
              </label>
              <label>
                난수 시드
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={4294967295}
                  value={seed}
                  onChange={(e) =>
                    update({
                      seed: Math.max(0, Math.min(4294967295, Math.trunc(Number(e.target.value) || 0))),
                    })
                  }
                />
              </label>
            </div>
            <div className="craft-actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={steps.length >= 32 || (action === 'essence' && !step.essenceId)}
                title={
                  steps.length >= 32
                    ? '순차 계획은 최대 32단계까지 추가할 수 있습니다.'
                    : action === 'essence' && !step.essenceId
                      ? '이 베이스에 적용 가능한 에센스가 없습니다.'
                      : undefined
                }
                onClick={() => update({ steps: [...steps, step] })}
              >
                계획에 추가
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!steps.length}
                title={!steps.length ? '비울 단계가 없습니다.' : undefined}
                onClick={() => update({ steps: [] })}
              >
                계획 비우기
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={running || !selection.targetModIds.length || !steps.length}
                title={
                  !selection.targetModIds.length
                    ? '제작 옵션 도감에서 목표 옵션을 1개 이상 선택해 주세요.'
                    : !steps.length
                      ? '먼저 1개 이상의 제작 단계를 계획에 추가해 주세요.'
                      : undefined
                }
                onClick={() => void simulatePlan()}
              >
                순차 계획 실행
              </button>
              {running && (
                <button type="button" className="btn btn-sm" onClick={() => pending.current?.abort()}>
                  취소
                </button>
              )}
            </div>
            {steps.length > 0 && (
              <ol className="craft-plan">
                {steps.map((s, i) => (
                  <li key={i}>
                    <span>{stepLabel(s, db, modLabels)}</span>{' '}
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => update({ steps: steps.filter((_, idx) => idx !== i) })}
                    >
                      삭제
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {simError && <p role="alert">{simError}</p>}
            {result && (
              <div className="craft-metrics">
                <div>
                  <small>목표 달성</small>
                  <strong>{pct(result.hitProbability)}</strong>
                  <span>
                    {num(result.hits)} / {num(result.trials)}회
                    {' '}· 95% 구간 {pct(result.confidence95.low)}–{pct(result.confidence95.high)}
                  </span>
                </div>
                <div>
                  <small>예상 시도 / 비용</small>
                  <strong>
                    {result.expectedAttempts === null ? '성공 없음' : `${num(result.expectedAttempts)}회`}
                  </strong>
                  <span>
                    {result.expectedCostEx === null ? '산정 불가' : `${num(result.expectedCostEx)} Ex`}
                  </span>
                </div>
              </div>
            )}
          </details>
        </div>
      )}

      {subTab === 'vs_buy' && (
        <CraftVsBuyCard
          store={store}
          base={base}
          ilvl={selection.ilvl}
          targetMods={targetMods}
          bestStrategyNameKo={
            bestStrategy?.nameKo ??
            (dslResult?.expectedCostEx != null ? '조건부 루프 (DSL)' : METHOD_LABELS[effectiveMethod])
          }
          expectedCostEx={vsBuyExpectedEx}
          p90CostEx={vsBuyP90Ex}
        />
      )}
    </div>
  );
}

export function CraftSimPanel(props: Props) {
  const [customWeightsText, setCustomWeightsText] = useState('');
  const [planMessage, setPlanMessage] = useState('');
  const base = props.db.bases.find((b) => b.id === props.selection.baseId);
  return base ? (
    base.probabilityModel === 'unavailable' ? (
      <ReleaseCraftPlan key={base.id} {...props} base={base} />
    ) : (
      <CraftSession
        key={base.id}
        {...props}
        base={base}
        customWeightsText={customWeightsText}
        onCustomWeightsTextChange={setCustomWeightsText}
        planMessage={planMessage}
        onPlanMessageChange={setPlanMessage}
      />
    )
  ) : (
    <div className="panel panel-body empty-state-box">
      <strong>제작할 장비 베이스를 먼저 골라 주세요</strong>
      <span>제작 옵션 도감에서 만들고 싶은 무기·방어구·장신구 베이스와 목표 옵션을 고르면 확률과 비용을 바로 계산합니다.</span>
      <button
        type="button"
        className="btn btn-primary btn-sm"
        onClick={() => props.store.setReforgeSubTab('db')}
      >
        베이스 · 목표 옵션 고르기
      </button>
    </div>
  );
}
