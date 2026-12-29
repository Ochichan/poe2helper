import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  FlaskConical,
  Gem,
  RotateCcw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  ShoppingBag,
  Undo2,
} from 'lucide-react';
import { GEAR_SLOT_LABELS_KO } from '../../data/poe2ItemCatalog';
import {
  EMPTY_WHAT_IF_STATS,
  probeSupportGemsWithPob2,
  rankAllAnoints,
  resolveSupportApplyTarget,
  simulateCustomItemOrStats,
  simulateSupportGemPlan,
  simulateUniqueParetoUpgrades,
  verifyStateWithPob2,
  type Pob2VerificationComparison,
  type SimCalibration,
  type SimObjective,
  type SupportGemCandidate,
  type WhatIfStatAdjustments,
} from '../../engine/equipmentSimulator';
import type { UniqueMarketSnapshot } from '../../services/marketRates';
import type { LoadedPob2Bundle } from '../../services/pob2DataLoader';
import type { PobPreciseApi } from '../../store/usePobPrecise';
import type { GearSlotId, Pob2BuildState } from '../../types/pob2';

interface EquipmentMathSimulatorPanelProps {
  bundle: LoadedPob2Bundle;
  base: Pob2BuildState;
  precise: PobPreciseApi;
  uniqueMarketSnapshot?: UniqueMarketSnapshot | null;
  divineRateEx?: number;
  onShowTree: (nodeId: string) => void;
  onApplyBuildState?: (nextState: Pob2BuildState, labelKo: string) => void;
  onUndo?: () => boolean;
  canUndo?: boolean;
}

type EquipSubTab = 'anoint' | 'supports' | 'gear';

const ALL_GEAR_SLOTS: readonly GearSlotId[] = [
  'weapon', 'offhand', 'helmet', 'body_armour', 'gloves', 'boots', 'amulet', 'ring_1', 'ring_2', 'belt',
];

const PROFILE_TAG_KO: Record<'dps' | 'defense' | 'budget' | 'balanced', string> = {
  dps: '딜 특화',
  defense: '생존 특화',
  budget: '가성비',
  balanced: '밸런스',
};

function fmtSignedPct(v: number): string {
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
}

function fmtSignedInt(v: number): string {
  return `${v > 0 ? '+' : ''}${Math.round(v).toLocaleString('ko-KR')}`;
}

function toneClass(v: number): string {
  return v > 0.05 ? 'is-pos' : v < -0.05 ? 'is-neg' : 'is-flat';
}

export function EquipmentMathSimulatorPanel({
  bundle,
  base,
  precise,
  uniqueMarketSnapshot,
  divineRateEx = 150,
  onShowTree,
  onApplyBuildState,
  onUndo,
  canUndo,
}: EquipmentMathSimulatorPanelProps) {
  const [subTab, setSubTab] = useState<EquipSubTab>('anoint');
  const [anointObj, setAnointObj] = useState<SimObjective>('balanced');
  const [anointQuery, setAnointQuery] = useState<string>('');

  // Support gem PoB2 probe state
  const [probingSups, setProbingSups] = useState<boolean>(false);
  const [probedSups, setProbedSups] = useState<SupportGemCandidate[] | null>(null);
  const [probeSupErr, setProbeSupErr] = useState<string | null>(null);
  const supAbortRef = useRef<AbortController | null>(null);

  // Unique Pareto budget state
  const [budgetDiv, setBudgetDiv] = useState<number>(3);
  const [budgetExExtra, setBudgetExExtra] = useState<number>(0);
  const [slotFilter, setSlotFilter] = useState<GearSlotId | 'all'>('all');

  // Custom item paste & What-If sandbox state
  const [customMode, setCustomMode] = useState<'item_paste' | 'stat_sandbox'>('item_paste');
  const [pastedItemText, setPastedItemText] = useState<string>('');
  const [pasteSlotOverride, setPasteSlotOverride] = useState<GearSlotId | ''>('');
  const [whatIfStats, setWhatIfStats] = useState<WhatIfStatAdjustments>(EMPTY_WHAT_IF_STATS);
  const [verifyingCustom, setVerifyingCustom] = useState<boolean>(false);
  const [customPob2, setCustomPob2] = useState<Pob2VerificationComparison | null>(null);
  const [customPob2Err, setCustomPob2Err] = useState<string | null>(null);
  const verifyAbortRef = useRef<AbortController | null>(null);

  // Clear stale PoB2 probe/verification snapshots whenever the underlying build or data bundle changes.
  useEffect(() => {
    supAbortRef.current?.abort();
    verifyAbortRef.current?.abort();
    setProbingSups(false);
    setProbedSups(null);
    setProbeSupErr(null);
    setVerifyingCustom(false);
    setCustomPob2(null);
    setCustomPob2Err(null);
  }, [base, bundle]);

  useEffect(() => {
    return () => {
      supAbortRef.current?.abort();
      verifyAbortRef.current?.abort();
    };
  }, []);

  const calibration: SimCalibration = useMemo(() => {
    const out = precise.view.outputs;
    if (!out) return {};
    const src = out.mainSkill.isMinion ? out.minion : out.player;
    const dps = typeof src?.CombinedDPS === 'number' && Number.isFinite(src.CombinedDPS) && src.CombinedDPS > 0 ? src.CombinedDPS : null;
    const critCh = typeof src?.CritChance === 'number' && Number.isFinite(src.CritChance) && src.CritChance > 0 ? src.CritChance : null;
    const critMu = typeof src?.CritMultiplier === 'number' && Number.isFinite(src.CritMultiplier) && src.CritMultiplier > 1
      ? (src.CritMultiplier < 20 ? src.CritMultiplier * 100 : src.CritMultiplier)
      : null;
    return { calibratedBaseDps: dps, calibratedCritChancePct: critCh, calibratedCritMultiPct: critMu };
  }, [precise.view.outputs]);

  // 1. Anoint full mathematical sweep (memoized, ~2ms)
  const anointSweep = useMemo(
    () => (subTab === 'anoint' ? rankAllAnoints(bundle, base, anointObj, { limit: 40, calibration }) : null),
    [subTab, bundle, base, anointObj, calibration],
  );
  const filteredAnoints = useMemo(() => {
    if (!anointSweep) return [];
    const q = anointQuery.trim().toLowerCase();
    if (!q) return anointSweep.rankings;
    return anointSweep.rankings.filter(
      (a) =>
        a.nameKo.toLowerCase().includes(q) ||
        a.nameEn.toLowerCase().includes(q) ||
        a.recipeKo.toLowerCase().includes(q) ||
        a.statsKo.some((s) => s.toLowerCase().includes(q)),
    );
  }, [anointSweep, anointQuery]);

  // 2. Support Gem Plan
  const supportPlan = useMemo(
    () => (subTab === 'supports' ? simulateSupportGemPlan(bundle, base) : null),
    [subTab, bundle, base],
  );
  const displayedSupports = probedSups ?? supportPlan?.recommendedSupports ?? [];

  const handleProbeSupports = async () => {
    if (!supportPlan) return;
    supAbortRef.current?.abort();
    const ctrl = new AbortController();
    supAbortRef.current = ctrl;
    setProbingSups(true);
    setProbeSupErr(null);
    try {
      const measured = await probeSupportGemsWithPob2(bundle, base, supportPlan.recommendedSupports, {
        maxProbes: 14,
        signal: ctrl.signal,
      });
      if (!ctrl.signal.aborted) setProbedSups(measured);
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setProbeSupErr(err instanceof Error ? err.message : 'PoB2 보조 젬 계산에 실패했습니다.');
      }
    } finally {
      if (!ctrl.signal.aborted) setProbingSups(false);
    }
  };

  // 3. Unique Gear Pareto Optimizer
  const totalBudgetEx = Math.max(0, Math.round(budgetDiv * divineRateEx + budgetExExtra));
  const uniquePareto = useMemo(
    () =>
      subTab === 'gear'
        ? simulateUniqueParetoUpgrades(bundle, base, {
            budgetEx: totalBudgetEx,
            divineRateEx,
            uniqueMarketSnapshot,
            calibration,
            slotFilter,
          })
        : null,
    [subTab, bundle, base, totalBudgetEx, divineRateEx, uniqueMarketSnapshot, calibration, slotFilter],
  );

  // 4. Custom Item Paste or What-If Stat Sandbox
  const hasWhatIfInput = customMode === 'item_paste'
    ? pastedItemText.trim().length > 8
    : Object.values(whatIfStats).some((v) => v !== 0);

  const customSim = useMemo(() => {
    if (subTab !== 'gear' || !hasWhatIfInput) return null;
    if (customMode === 'item_paste') {
      return simulateCustomItemOrStats(bundle, base, {
        mode: 'item_paste',
        rawItemText: pastedItemText,
        slotOverride: pasteSlotOverride || null,
        calibration,
      });
    }
    return simulateCustomItemOrStats(bundle, base, {
      mode: 'stat_sandbox',
      adjustments: whatIfStats,
      calibration,
    });
  }, [subTab, hasWhatIfInput, customMode, bundle, base, pastedItemText, pasteSlotOverride, whatIfStats, calibration]);

  const handleVerifyCustomWithPob2 = async () => {
    if (!customSim) return;
    verifyAbortRef.current?.abort();
    const ctrl = new AbortController();
    verifyAbortRef.current = ctrl;
    setVerifyingCustom(true);
    setCustomPob2Err(null);
    try {
      const cmp = await verifyStateWithPob2(bundle, base, customSim.nextState, ctrl.signal);
      if (!ctrl.signal.aborted) setCustomPob2(cmp);
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setCustomPob2Err(err instanceof Error ? err.message : 'PoB2 검산에 실패했습니다.');
      }
    } finally {
      if (!ctrl.signal.aborted) setVerifyingCustom(false);
    }
  };

  const activeSkillSetup = useMemo(
    () => (supportPlan?.setupId ? base.skills.find((s) => s.id === supportPlan.setupId) ?? null : null),
    [base.skills, supportPlan],
  );
  const supportSlotTarget = useMemo(
    () =>
      activeSkillSetup
        ? resolveSupportApplyTarget(activeSkillSetup.linkSockets, activeSkillSetup.supportIds.length)
        : { maxSlots: 0, canApply: false, replaceZeroIdx: -1, isReplacing: false },
    [activeSkillSetup],
  );

  const applySupportGem = (gemId: string, gemNameKo: string) => {
    if (!onApplyBuildState || !activeSkillSetup || !supportSlotTarget.canApply) return;
    const nextIds = activeSkillSetup.supportIds.slice(0, supportSlotTarget.maxSlots);
    if (nextIds.includes(gemId)) return;
    if (supportSlotTarget.isReplacing) {
      nextIds[supportSlotTarget.replaceZeroIdx] = gemId;
    } else {
      nextIds.push(gemId);
    }
    const nextState: Pob2BuildState = {
      ...base,
      skills: base.skills.map((s) => (s.id === activeSkillSetup.id ? { ...s, supportIds: nextIds } : s)),
    };
    onApplyBuildState(nextState, `보조 젬 장착 · ${gemNameKo}`);
  };

  return (
    <div className="equip-sim-root">
      {/* Sub-mode switcher */}
      <div className="equip-subnav">
        <div className="segmented" role="tablist" aria-label="장비 및 스킬 시뮬레이터 종류">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'anoint'}
            className={`segmented-btn ${subTab === 'anoint' ? 'active' : ''}`}
            onClick={() => setSubTab('anoint')}
          >
            <Sparkles size={13} /> 목걸이 성유 전수 랭킹
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'supports'}
            className={`segmented-btn ${subTab === 'supports' ? 'active' : ''}`}
            onClick={() => setSubTab('supports')}
          >
            <Gem size={13} /> 보조 젬 최적 조합
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'gear'}
            className={`segmented-btn ${subTab === 'gear' ? 'active' : ''}`}
            onClick={() => setSubTab('gear')}
          >
            <Shield size={13} /> 유니크 예산 조합 · 가상 아이템 실험실
          </button>
        </div>
        {onUndo && canUndo && (
          <button type="button" className="btn btn-sm" onClick={() => onUndo()}>
            <Undo2 size={13} /> 직전 변경 되돌리기
          </button>
        )}
      </div>

      {/* SUBTAB 1: Full Anoint Sweep */}
      {subTab === 'anoint' && anointSweep && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">목걸이 성유 전수 수학 랭킹</h2>
              <span className="panel-hint">
                성유 가능한 주요 패시브 {anointSweep.evaluatedCount}개 전수 계산 ({anointSweep.elapsedMs}ms) · 현재 성유:{' '}
                <strong className="gold">{anointSweep.currentAnointNameKo ?? '없음'}</strong>
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <div className="segmented" role="group" aria-label="성유 정렬 기준">
                {([['balanced', '밸런스'], ['dps', '딜 우선'], ['ehp', '생존 우선']] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`segmented-btn ${anointObj === id ? 'active' : ''}`}
                    onClick={() => setAnointObj(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="sim-inline-search">
                <Search size={13} />
                <input
                  type="search"
                  className="input"
                  placeholder="성유 이름 · 증류 감정 검색"
                  aria-label="성유 검색"
                  value={anointQuery}
                  onChange={(e) => setAnointQuery(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>순위</th>
                  <th>주요 노드 (성유)</th>
                  <th>증류된 감정 조합</th>
                  <th className="right">화력 변화</th>
                  <th className="right">생존 (EHP)</th>
                  <th className="right">생명 / ES</th>
                  <th className="right">동작</th>
                </tr>
              </thead>
              <tbody>
                {filteredAnoints.slice(0, 25).map((item, idx) => (
                  <tr key={item.nodeId} className={item.isCurrent ? 'is-current-row' : undefined}>
                    <td className="num muted">#{idx + 1}</td>
                    <td>
                      <button
                        type="button"
                        className="btn-link-inline"
                        onClick={() => onShowTree(item.nodeId)}
                        title="트리에서 위치 보기"
                      >
                        <strong>{item.nameKo}</strong>
                        {item.isCurrent && <span className="tag tag-gold" style={{ marginLeft: 6 }}>장착 중</span>}
                      </button>
                      <div className="sim-cell-sub">{item.statsKo.slice(0, 2).join(' · ')}</div>
                    </td>
                    <td><span className="sim-recipe-pill">{item.recipeKo}</span></td>
                    <td className={`right num ${toneClass(item.dpsGainPct)}`}>{fmtSignedPct(item.dpsGainPct)}</td>
                    <td className={`right num ${toneClass(item.ehpGainPct)}`}>{fmtSignedPct(item.ehpGainPct)}</td>
                    <td className="right num muted">
                      {fmtSignedInt(item.lifeDelta)} / {fmtSignedInt(item.esDelta)}
                    </td>
                    <td className="right nowrap">
                      {onApplyBuildState && (
                        <button
                          type="button"
                          className={`btn btn-sm ${item.isCurrent ? '' : 'btn-primary'}`}
                          disabled={item.isCurrent}
                          onClick={() => onApplyBuildState(item.nextState, `목걸이 성유 변경 · ${item.nameKo}`)}
                        >
                          {item.isCurrent ? '적용 중' : '성유 적용'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {filteredAnoints.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                      조건에 맞는 성유 후보가 없습니다.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SUBTAB 2: Support Gem Optimal Planner */}
      {subTab === 'supports' && supportPlan && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">주력 스킬 보조 젬 시뮬레이터 · {supportPlan.activeSkillNameKo}</h2>
              <span className="panel-hint">
                현재 {supportPlan.linkSockets}링크 ({supportPlan.currentSupportsKo.join(', ') || '보조 젬 없음'}) · 호환 후보{' '}
                {supportPlan.compatibleCount}개
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {supportPlan.bestApplyState && onApplyBuildState && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() =>
                    onApplyBuildState(supportPlan.bestApplyState!, `최적 ${supportPlan.linkSockets}링크 보조 젬 적용`)
                  }
                >
                  <Check size={13} /> 최적 {supportPlan.linkSockets}링크 바로 적용
                </button>
              )}
              {precise.view.available && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={probingSups || !supportSlotTarget.canApply}
                  title={!supportSlotTarget.canApply ? '2링크 이상에서 보조 젬을 비교할 수 있습니다.' : undefined}
                  onClick={() => void handleProbeSupports()}
                >
                  <FlaskConical size={13} />
                  {probingSups
                    ? 'PoB2 실측 계산 중...'
                    : supportSlotTarget.isReplacing
                      ? 'PoB2 엔진으로 마지막 슬롯 교체 실측'
                      : 'PoB2 엔진으로 빈 홈 장착 실측'}
                </button>
              )}
            </div>
          </div>

          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {probeSupErr && <p className="pobx-error" role="alert">{probeSupErr}</p>}

            {supportPlan.steps.length > 0 && (
              <div>
                <h3 className="sim-section-h3">링크 단계별 수학적 최적 조합 (분기한정법 전수 탐색)</h3>
                <div style={{ overflowX: 'auto' }}>
                  <table className="data-table compact">
                    <thead>
                      <tr>
                        <th>링크</th>
                        <th>최적 보조 젬 조합</th>
                        <th className="right">예상 DPS</th>
                        <th className="right">기본 대비</th>
                        <th className="right">마나 소모</th>
                      </tr>
                    </thead>
                    <tbody>
                      {supportPlan.steps.map((st) => (
                        <tr key={st.links}>
                          <td className="num"><strong>{st.links}링크</strong></td>
                          <td>{st.supports.map((g) => g.nameKo).join(' + ') || '—'}</td>
                          <td className="right num">{Math.round(st.dps).toLocaleString('ko-KR')}</td>
                          <td className="right num is-pos">+{st.gainFromBasePct}%</td>
                          <td className="right num muted">{st.manaCostPerCast}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div>
              <h3 className="sim-section-h3">
                추천 호환 보조 젬 순위
                {!supportPlan.hasNumericSupportData && !probedSups && (
                  <span className="panel-hint" style={{ marginLeft: 8, fontWeight: 400 }}>
                    (1.0 스킬 태그·효과 분석 기준 · 상단 [PoB2 엔진 실측 계산]으로 정확한 DPS% 확인 가능)
                  </span>
                )}
              </h3>
              <div style={{ overflowX: 'auto' }}>
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>순위</th>
                      <th>보조 젬</th>
                      <th>추천 근거</th>
                      <th className="right">마나 배율</th>
                      <th className="right">{probedSups ? 'PoB2 실측 DPS 변화' : '시너지 점수'}</th>
                      <th className="right">적용</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedSupports.slice(0, 18).map((c, idx) => (
                      <tr key={c.gem.id} className={c.isEquipped ? 'is-current-row' : undefined}>
                        <td className="num muted">#{idx + 1}</td>
                        <td>
                          <strong>{c.gem.nameKo}</strong> <small className="muted">{c.gem.name}</small>
                          {c.isEquipped && <span className="tag tag-gold" style={{ marginLeft: 6 }}>장착 중</span>}
                        </td>
                        <td className="muted">{c.reasonKo}</td>
                        <td className="right num">{c.gem.manaMult}%</td>
                        <td className={`right num ${c.pob2DpsDeltaPct !== undefined && c.pob2DpsDeltaPct !== null ? toneClass(c.pob2DpsDeltaPct) : ''}`}>
                          {c.pob2DpsDeltaPct !== undefined && c.pob2DpsDeltaPct !== null
                            ? fmtSignedPct(c.pob2DpsDeltaPct)
                            : `${c.compatibilityScore}점`}
                        </td>
                        <td className="right nowrap">
                          {onApplyBuildState && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={c.isEquipped || !supportSlotTarget.canApply}
                              title={!supportSlotTarget.canApply ? '2링크 이상에서 보조 젬을 장착할 수 있습니다.' : undefined}
                              onClick={() => applySupportGem(c.gem.id, c.gem.nameKo)}
                            >
                              {c.isEquipped ? '장착됨' : supportSlotTarget.isReplacing ? '마지막 슬롯 교체' : '장착'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* SUBTAB 3: Unique Gear Pareto + Custom Item Paste & What-If Sandbox */}
      {subTab === 'gear' && uniquePareto && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Part A: Multi-Slot Unique Pareto Budget Bundler */}
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2 className="panel-title">예산별 유니크 장비 파레토 조합 시뮬레이터</h2>
                <span className="panel-hint">
                  유니크 {uniquePareto.evaluatedCount}종 전수 평가 ({uniquePareto.elapsedMs}ms) · 1디바인 ≈ {uniquePareto.divineRateEx}엑잘
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <label className="sim-inline-field">
                  예산(디바인)
                  <input
                    type="number"
                    min={0}
                    max={500}
                    className="input num"
                    style={{ width: 68 }}
                    value={budgetDiv}
                    onChange={(e) => setBudgetDiv(Math.max(0, Number(e.target.value) || 0))}
                  />
                </label>
                <label className="sim-inline-field">
                  + 엑잘
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    className="input num"
                    style={{ width: 76 }}
                    value={budgetExExtra}
                    onChange={(e) => setBudgetExExtra(Math.max(0, Number(e.target.value) || 0))}
                  />
                </label>
                <select
                  className="select"
                  aria-label="부위 필터"
                  value={slotFilter}
                  onChange={(e) => setSlotFilter(e.target.value as GearSlotId | 'all')}
                >
                  <option value="all">전체 10부위</option>
                  {ALL_GEAR_SLOTS.map((s) => (
                    <option key={s} value={s}>{GEAR_SLOT_LABELS_KO[s]}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* Optimal Multi-Slot Bundle Banner */}
              {uniquePareto.bundleItems.length > 0 && (
                <div className="sim-bundle-card">
                  <div className="sim-bundle-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <ShoppingBag size={15} style={{ color: 'var(--gold-bright)' }} />
                      <strong>예산 내 추천 다중 부위 조합 ({uniquePareto.bundleItems.length}부위)</strong>
                      <span className="tag tag-gold num">
                        총 {uniquePareto.bundle.totalCostEx.toLocaleString()}엑잘 (잔여 {uniquePareto.bundle.remainingBudgetEx.toLocaleString()}엑잘)
                      </span>
                    </div>
                    {uniquePareto.bundleNextState && onApplyBuildState && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() =>
                          onApplyBuildState(
                            uniquePareto.bundleNextState!,
                            `유니크 최적 조합 ${uniquePareto.bundleItems.length}부위 장착`,
                          )
                        }
                      >
                        <Check size={13} /> 조합 한 번에 가상 장착
                      </button>
                    )}
                  </div>
                  <div className="sim-bundle-metrics num">
                    <span className={toneClass(uniquePareto.bundleActualDpsGainPct)}>
                      합산 화력 {fmtSignedPct(uniquePareto.bundleActualDpsGainPct)}
                    </span>
                    <span className={toneClass(uniquePareto.bundleActualEhpGainPct)}>
                      합산 생존 {fmtSignedPct(uniquePareto.bundleActualEhpGainPct)}
                    </span>
                    <span className={toneClass(uniquePareto.bundleActualMaxHitGainPct)}>
                      최대 피격 {fmtSignedPct(uniquePareto.bundleActualMaxHitGainPct)}
                    </span>
                  </div>
                  <div className="sim-bundle-chips">
                    {uniquePareto.bundleItems.map((it) => (
                      <span key={it.id} className="sim-bundle-chip">
                        <strong>[{it.slotKo}]</strong> {it.nameKo} <small className="num">({it.costEx}ex)</small>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Pareto Shortlist Table */}
              <div style={{ overflowX: 'auto' }}>
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>부위</th>
                      <th>유니크 장비</th>
                      <th>성향</th>
                      <th className="right">가격</th>
                      <th className="right">화력</th>
                      <th className="right">생존 (EHP)</th>
                      <th className="right">동작</th>
                    </tr>
                  </thead>
                  <tbody>
                    {uniquePareto.shortlist.slice(0, 14).map((it) => (
                      <tr key={it.id}>
                        <td className="nowrap muted">{it.slotKo}</td>
                        <td>
                          <strong>{it.nameKo}</strong> <small className="muted">{it.nameEn}</small>
                          <div className="sim-cell-sub">{it.summaryKo}</div>
                        </td>
                        <td className="nowrap">
                          <span className={`tag ${it.paretoRank === 1 ? 'tag-gold' : 'tag-quiet'}`}>
                            {PROFILE_TAG_KO[it.profileTag]}
                          </span>
                        </td>
                        <td className="right num nowrap">
                          {it.costEx.toLocaleString()}ex
                          {it.priceSource === 'estimate' && <small className="muted"> (추정)</small>}
                        </td>
                        <td className={`right num ${toneClass(it.dpsGainPct)}`}>{fmtSignedPct(it.dpsGainPct)}</td>
                        <td className={`right num ${toneClass(it.ehpGainPct)}`}>{fmtSignedPct(it.ehpGainPct)}</td>
                        <td className="right nowrap">
                          {onApplyBuildState && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => onApplyBuildState(it.nextState, `장비 교체 · ${it.slotKo} (${it.nameKo})`)}
                            >
                              가상 장착
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {uniquePareto.shortlist.length === 0 && (
                      <tr>
                        <td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 20 }}>
                          현재 예산·부위 조건에서 기존 장비보다 확실히 이득인 유니크가 없습니다. 예산을 늘리거나 전체 부위를 확인해 보세요.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* Part B: Pasted Item Swap & Interactive What-If Stat Sandbox */}
          <section className="panel">
            <div className="panel-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Sliders size={15} style={{ color: 'var(--gold-bright)' }} />
                <h2 className="panel-title">가상 아이템 복붙 비교 &amp; 스탯 가정 실험실</h2>
              </div>
              <div className="segmented" role="group" aria-label="실험실 모드">
                <button
                  type="button"
                  className={`segmented-btn ${customMode === 'item_paste' ? 'active' : ''}`}
                  onClick={() => { setCustomMode('item_paste'); setCustomPob2(null); }}
                >
                  <ClipboardPaste size={12} /> 아이템 복붙 비교
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${customMode === 'stat_sandbox' ? 'active' : ''}`}
                  onClick={() => { setCustomMode('stat_sandbox'); setCustomPob2(null); }}
                >
                  <Sliders size={12} /> 스탯 가정 (“만약 +N 붙으면?”)
                </button>
              </div>
            </div>

            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {customMode === 'item_paste' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <span className="panel-hint">
                      게임이나 거래소에서 아이템을 복사(Ctrl+C)해 붙여넣으면 내 빌드에 장착했을 때 변화를 즉시 계산합니다.
                    </span>
                    <select
                      className="select"
                      aria-label="교체 슬롯 수동 지정"
                      value={pasteSlotOverride}
                      onChange={(e) => setPasteSlotOverride(e.target.value as GearSlotId | '')}
                    >
                      <option value="">부위 자동 감지</option>
                      {ALL_GEAR_SLOTS.map((s) => (
                        <option key={s} value={s}>{GEAR_SLOT_LABELS_KO[s]}</option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    className="textarea mono"
                    rows={5}
                    aria-label="비교할 아이템 원문 붙여넣기"
                    placeholder={'Rarity: Rare\nStorm Wand\nAttuned Wand\n--------\n+4 to Level of all Spell Skills\n95% increased Spell Damage\n25% increased Cast Speed...'}
                    value={pastedItemText}
                    onChange={(e) => { setPastedItemText(e.target.value); setCustomPob2(null); }}
                  />
                </div>
              ) : (
                <div className="whatif-sandbox-grid">
                  {([
                    ['incDmgPct', '피해 증가 (%)', -50, 200, 10],
                    ['moreDmgPct', '피해 증폭 More (%)', -30, 60, 5],
                    ['incSpeedPct', '공격/시전 속도 (%)', -20, 80, 5],
                    ['critChanceIncPct', '치명타 확률 증가 (%)', 0, 200, 10],
                    ['critMultiPct', '치명타 피해 보너스 (%)', 0, 150, 10],
                    ['skillLevelBonus', '주력 스킬 레벨 (+N)', 0, 6, 1],
                    ['flatLife', '최대 생명력 (+N)', -200, 600, 25],
                    ['flatEs', '최대 에너지 보호막 (+N)', -200, 600, 25],
                    ['allEleResPct', '모든 원소 저항 (%)', -30, 60, 5],
                    ['chaosResPct', '카오스 저항 (%)', -30, 60, 5],
                  ] as const).map(([key, label, min, max, step]) => (
                    <label key={key} className="whatif-slider-item">
                      <div className="whatif-slider-head">
                        <span>{label}</span>
                        <strong className="num gold">
                          {whatIfStats[key] > 0 ? '+' : ''}{whatIfStats[key]}
                        </strong>
                      </div>
                      <input
                        type="range"
                        min={min}
                        max={max}
                        step={step}
                        value={whatIfStats[key]}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setWhatIfStats((prev) => ({ ...prev, [key]: v }));
                          setCustomPob2(null);
                        }}
                      />
                    </label>
                  ))}
                  <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => { setWhatIfStats(EMPTY_WHAT_IF_STATS); setCustomPob2(null); }}
                    >
                      <RotateCcw size={12} /> 스탯 초기화
                    </button>
                  </div>
                </div>
              )}

              {customSim && (
                <div className="whatif-result-box">
                  <div className="whatif-result-head">
                    <div>
                      <strong>
                        {customSim.mode === 'item_paste'
                          ? `${customSim.detectedSlotKo} 교체 결과 · ${customSim.parsedItemName}`
                          : `가상 스탯 ${customSim.modLinesApplied.length}줄 적용 결과`}
                      </strong>
                      <div className="sim-bundle-metrics num" style={{ marginTop: 4 }}>
                        <span className={toneClass(customSim.dpsGainPct)}>화력 {fmtSignedPct(customSim.dpsGainPct)}</span>
                        <span className={toneClass(customSim.ehpGainPct)}>생존 {fmtSignedPct(customSim.ehpGainPct)}</span>
                        <span className={toneClass(customSim.minMaxHitGainPct)}>최대 피격 {fmtSignedPct(customSim.minMaxHitGainPct)}</span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {customSim.mode === 'item_paste' && onApplyBuildState && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() =>
                            onApplyBuildState(
                              customSim.nextState,
                              `아이템 장착 · ${customSim.detectedSlotKo} (${customSim.parsedItemName})`,
                            )
                          }
                        >
                          <Check size={13} /> 이 아이템 내 빌드에 장착
                        </button>
                      )}
                      {precise.view.available && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={verifyingCustom}
                          onClick={() => void handleVerifyCustomWithPob2()}
                        >
                          <FlaskConical size={13} />
                          {verifyingCustom ? 'PoB2 검산 중...' : 'PoB2 정밀 검산'}
                        </button>
                      )}
                    </div>
                  </div>

                  {customPob2Err && <p className="pobx-error" role="alert">{customPob2Err}</p>}
                  {customPob2 && (
                    <div className="math-pob2-verify-card" style={{ marginBottom: 10 }}>
                      <div className="math-pob2-verify-head">
                        <strong>PoB2 실측 결과</strong>
                        <span className="num panel-hint">{(customPob2.elapsedMs / 1000).toFixed(2)}초</span>
                      </div>
                      <div className="math-pob2-verify-grid num">
                        <div>
                          <span>실측 DPS</span>
                          <strong>
                            {customPob2.beforeDps !== null ? Math.round(customPob2.beforeDps).toLocaleString() : '—'} →{' '}
                            {customPob2.afterDps !== null ? Math.round(customPob2.afterDps).toLocaleString() : '—'}
                            {customPob2.dpsDeltaPct !== null && (
                              <em className={toneClass(customPob2.dpsDeltaPct)}> ({fmtSignedPct(customPob2.dpsDeltaPct)})</em>
                            )}
                          </strong>
                        </div>
                        <div>
                          <span>실측 EHP</span>
                          <strong>
                            {customPob2.beforeEhp !== null ? Math.round(customPob2.beforeEhp).toLocaleString() : '—'} →{' '}
                            {customPob2.afterEhp !== null ? Math.round(customPob2.afterEhp).toLocaleString() : '—'}
                            {customPob2.ehpDeltaPct !== null && (
                              <em className={toneClass(customPob2.ehpDeltaPct)}> ({fmtSignedPct(customPob2.ehpDeltaPct)})</em>
                            )}
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}

                  <div style={{ overflowX: 'auto' }}>
                    <table className="data-table compact num">
                      <thead>
                        <tr>
                          <th style={{ textAlign: 'left' }}>지표</th>
                          <th className="right">현재</th>
                          <th className="right">증감</th>
                          <th className="right">변경 후</th>
                        </tr>
                      </thead>
                      <tbody>
                        {customSim.rows.map((r) => (
                          <tr key={r.id}>
                            <th scope="row" style={{ textAlign: 'left', fontWeight: 500 }}>{r.labelKo}</th>
                            <td className="right">{r.before.toLocaleString('ko-KR')}{r.unit}</td>
                            <td className={`right ${toneClass(r.delta)}`}>
                              {fmtSignedInt(r.delta)}{r.unit}
                              {r.deltaPct !== null && r.delta !== 0 && ` (${fmtSignedPct(r.deltaPct)})`}
                            </td>
                            <td className="right"><strong>{r.after.toLocaleString('ko-KR')}{r.unit}</strong></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
