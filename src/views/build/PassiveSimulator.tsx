import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Cpu, GitBranch, Play, Search, Shield, Undo2 } from 'lucide-react';
import { passiveNodeOwner } from '../../engine/buildTreeExtras';
import { searchPassiveTree } from '../../engine/passiveSearch';
import { planSimulation, simulatePassive, type SimulationPlan, type TravelAttribute } from '../../engine/passiveSimulation';
import { isPassiveNodeAvailableForVariants } from '../../engine/passiveVariantBranches';
import type { UniqueMarketSnapshot } from '../../services/marketRates';
import type { LoadedPob2Bundle } from '../../services/pob2DataLoader';
import type { PobPreciseApi } from '../../store/usePobPrecise';
import type { Pob2BuildState, Pob2TreeNode } from '../../types/pob2';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../../utils/pob2Ko';
import { EquipmentMathSimulatorPanel } from './EquipmentMathSimulatorPanel';
import { PassiveTreeOptimizerPanel, type PassiveTreePreviewPayload } from './PassiveTreeOptimizerPanel';
import { fmtSigned } from './pobFormat';
import './passiveSimulator.css';

export type SimulatorWorkspaceMode = 'tree_opt' | 'equip_sim' | 'single_node';
export type { PassiveTreePreviewPayload };

interface Props {
  bundle: LoadedPob2Bundle;
  base: Pob2BuildState;
  precise: PobPreciseApi;
  initialId: string | null;
  onShowTree: (id: string) => void;
  defaultMode?: SimulatorWorkspaceMode;
  modeNonce?: number;
  onApplyBuildState?: (nextState: Pob2BuildState, labelKo: string) => void;
  onUndo?: () => boolean;
  canUndo?: boolean;
  onPreviewTreeDiff?: (payload: PassiveTreePreviewPayload) => void;
  uniqueMarketSnapshot?: UniqueMarketSnapshot | null;
  divineRateEx?: number;
}

type Result = Awaited<ReturnType<typeof simulatePassive>>;
type Run = { plan: SimulationPlan; result?: Result; error?: string };
const numeric = (v: number | null) =>
  v === null || !Number.isFinite(v) ? '—' : v.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
const eligible = (n: Pob2TreeNode) => !n.isOnlyImage && n.kind !== 'start' && n.kind !== 'ascStart';
const ownerLabel = { shared: '공용', set1: '세트 I', set2: '세트 II', set3: '세트 III', conflict: '중복', unallocated: '미배정' };

function Change({ value }: { value: number | null }) {
  if (value === null || !Number.isFinite(value)) return <>—</>;
  const text = value !== 0 && Math.abs(value) < 0.01 ? (value > 0 ? '+0.01 미만' : '−0.01 미만') : fmtSigned(value, 2);
  return <span style={{ color: value > 0 ? 'var(--jade)' : value < 0 ? 'var(--crimson)' : 'var(--text-muted)' }}>{text}</span>;
}

export function PassiveResults({ result }: { result: Result }) {
  const dps = result.rows.find(r => r.key === 'CombinedDPS');
  return (
    <section aria-label="패시브 변경 전후" className="passive-results">
      <div className="panel-header">
        <h3 className="panel-title">계산 결과</h3>
        <span className="panel-hint">{result.skill ?? '주력 스킬 없음'} · 무기 세트 {result.weaponSet ?? '—'}</span>
      </div>
      {dps?.single === 0 && dps.delta !== null && dps.delta !== 0 && (
        <p className="sim-insight">목표 노드만 바꾸면 주력 DPS는 그대로입니다. 경로 전체를 바꾸면 <Change value={dps.delta} />만큼 달라집니다.</p>
      )}
      <div style={{ overflowX: 'auto' }}>
        <table className="data-table compact num">
          <thead><tr><th>지표</th><th>현재</th><th>노드 단독 증감</th><th>경로 전체 증감</th><th>변경 후</th></tr></thead>
          <tbody>{result.rows.map(r => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th><td>{numeric(r.current)}</td>
              <td><Change value={r.single} /></td><td><Change value={r.delta} /></td><td>{numeric(r.result)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="panel-hint">변경 후 수치는 경로 전체를 다시 계산한 값입니다. 두 증감 열은 더하지 않습니다. ‘—’는 비교할 수 없는 값입니다.</p>
      {result.warnings.length > 0 && <details><summary>계산 주의사항 {result.warnings.length}건</summary>
        <ul>{result.warnings.map(w => <li key={w}>{w}</li>)}</ul></details>}
    </section>
  );
}

function SingleNodeSimulatorPanel({
  bundle,
  base,
  precise,
  initialId,
  onShowTree,
  onApplyBuildState,
  onUndo,
  canUndo,
}: Pick<Props, 'bundle' | 'base' | 'precise' | 'initialId' | 'onShowTree' | 'onApplyBuildState' | 'onUndo' | 'canUndo'>) {
  const { tree } = bundle;
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState(initialId);
  useEffect(() => {
    if (initialId) setTarget(initialId);
  }, [initialId]);
  const [attribute, setAttribute] = useState<TravelAttribute>('int');
  const [run, setRun] = useState<Run | null>(null);
  const controller = useRef<AbortController | null>(null);
  const asc = tree.classes.find(c => c.id === base.classId)?.ascendancies.find(a => a.id === base.ascendancyId);
  const found = useMemo(() => {
    if (query.trim()) return searchPassiveTree(tree, query, 'both', asc?.name, base.variantOverrides);
    const notable = Object.values(tree.nodes).filter(n => !n.asc && n.kind === 'keystone');
    const allocated = base.allocatedNodeIds.map(id => tree.nodes[id]).filter(n => n && (n.kind === 'notable' || n.kind === 'ascNotable'));
    const first = [initialId, '56349'].flatMap(id => id && tree.nodes[id] ? [tree.nodes[id]] : []);
    return { matches: [...new Set([...first, ...allocated, ...notable])].filter(n =>
      (!n.asc || n.asc === asc?.name) && isPassiveNodeAvailableForVariants(tree, base, n.id)) };
  }, [query, tree, asc, base, initialId]);
  const matches = found.matches.filter(eligible);
  const node = matches.find(n => n.id === target) ?? matches[0];
  const plan = useMemo(() => node && planSimulation(tree, base, node.id, attribute), [tree, base, node, attribute]);
  useEffect(() => () => controller.current?.abort(), [plan]);
  const active = run?.plan === plan ? run : null;
  const busy = active && !active.result && !active.error;
  const execute = async () => {
    if (!plan || plan.error) return;
    controller.current?.abort();
    const task = new AbortController();
    controller.current = task;
    setRun({ plan });
    try {
      const result = await simulatePassive(bundle, plan, task.signal);
      if (!task.signal.aborted) setRun({ plan, result });
    } catch (e) {
      if (!task.signal.aborted) setRun({ plan, error: e instanceof Error ? e.message : '계산에 실패했습니다.' });
    }
  };
  return (
    <section className="passive-sim" aria-label="단일 패시브 정밀 시뮬레이터">
      <div className="panel">
        <div className="panel-header"><h2 className="panel-title">패시브 선택</h2><span className="panel-hint">트리 {tree.version.replace('_', '.')}</span></div>
        <div className="sim-search"><Search size={15} />
          <input type="search" className="input" aria-label="시뮬레이션할 패시브 검색" placeholder="이름 · 효과 · CI · #번호" value={query}
            onChange={e => { setQuery(e.target.value); setTarget(null); }} />
        </div>
        <div className="sim-list" role="group" aria-label="패시브 후보">
          <span className="panel-hint">{query.trim() ? `검색 결과 ${matches.length}개` : '선택한 노드 · 배정한 주요 노드 · 키스톤'}</span>
          {matches.slice(0, 50).map(n =>
            <button key={n.id} type="button" aria-pressed={node.id === n.id} onClick={() => setTarget(n.id)}>
              <span>{localizePoe2NodeNameKo(n)} <small>#{n.id}</small></span>
              <small>{ownerLabel[passiveNodeOwner(base, n.id)]}</small>
            </button>)}
          {matches.length > 50 && <p>앞 50개를 표시합니다. 이름이나 번호로 범위를 좁혀 보세요.</p>}
          {!node && <p role="status">{found.hint ?? '변경 가능한 노드가 없습니다.'}</p>}
          {found.jump && <button type="button" onClick={() => onShowTree(found.jump!.id)}>트리에서 확인 <ArrowRight size={14} /></button>}
        </div>
      </div>
      <div className="panel">
        {node && plan ? <>
          <div className="panel-header">
            <h2 className="panel-title">{localizePoe2NodeNameKo(node)} <small>{node.name} · #{node.id}</small></h2>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => onShowTree(node.id)}>트리에서 보기 <ArrowRight size={13} /></button>
          </div>
          <div className="sim-plan">
            <div>{node.stats.map((s, i) => <div key={i}>{localizePoe2StatKo(s)}</div>)}</div>
            {plan.error ? <p role="alert" className="pobx-error">{plan.error}</p> : <>
              <details>
                <summary><GitBranch size={14} /> {plan.removing ? '연결 해제' : '공용 배정'} · {plan.ids.length}개 노드 · 일반 {fmtSigned(plan.ordinary)}P · 전직 {fmtSigned(plan.ascendancy)}P</summary>
                <ol>{plan.ids.map(id => <li key={id}>{localizePoe2NodeNameKo(tree.nodes[id])} <small>#{id}</small></li>)}</ol>
              </details>
              {plan.removing && plan.ids.length > 1 && <span className="gold">연결이 끊기는 노드 {plan.ids.length - 1}개도 함께 해제합니다.</span>}
              {plan.promotions.length > 0 && <span className="gold">세트 전용 노드 {plan.promotions.length}개가 공용으로 바뀝니다.</span>}
              {plan.attributes.length > 0 && <label>경로 능력치 {plan.attributes.length}곳에 각각
                <select className="select" value={attribute} onChange={e => setAttribute(e.target.value as TravelAttribute)}>
                  <option value="str">힘 +5</option><option value="dex">민첩 +5</option><option value="int">지능 +5</option>
                </select>
              </label>}
              <div className="sim-actions">
                {busy ? <button className="btn" type="button" onClick={() => { controller.current?.abort(); setRun(null); }}>계산 취소</button>
                  : <button className="btn btn-primary" type="button" disabled={!precise.view.available} onClick={execute}>
                    <Play size={14} />{plan.removing ? '해제' : '배정'} 시뮬레이션
                  </button>}
                {onApplyBuildState && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      onApplyBuildState(
                        plan.next,
                        `단일 패시브 ${plan.removing ? '해제' : '배정'} · ${localizePoe2NodeNameKo(node)}`,
                      )
                    }
                  >
                    <Check size={14} />이 변경 빌드에 바로 적용
                  </button>
                )}
                {onUndo && canUndo && (
                  <button type="button" className="btn btn-ghost" onClick={() => onUndo()}>
                    <Undo2 size={14} />되돌리기
                  </button>
                )}
                <span className="panel-hint">{busy ? 'PoB2로 변경 전후를 계산하고 있습니다…' : '복사본에서만 계산합니다. 원본은 그대로 유지됩니다.'}</span>
              </div>
              {!precise.view.available && <p role="alert">{precise.view.error ?? '내장 PoB2 엔진을 사용할 수 없습니다. 엔진 설정을 확인하세요.'}</p>}
            </>}
          </div>
          <div aria-live="polite">
            {active?.error && <p className="pobx-error" role="alert">{active.error}</p>}
            {active?.result && <PassiveResults result={active.result} />}
          </div>
        </> : <div className="panel-body">비교할 패시브를 검색하세요. 주력 DPS, 합산 DPS, 생명력과 방어 수치를 함께 확인할 수 있습니다.</div>}
      </div>
    </section>
  );
}

export function PassiveSimulator({
  bundle,
  base,
  precise,
  initialId,
  onShowTree,
  defaultMode = 'tree_opt',
  modeNonce = 0,
  onApplyBuildState,
  onUndo,
  canUndo,
  onPreviewTreeDiff,
  uniqueMarketSnapshot,
  divineRateEx,
}: Props) {
  const [mode, setMode] = useState<SimulatorWorkspaceMode>(defaultMode);

  useEffect(() => {
    if (modeNonce > 0) setMode(defaultMode);
  }, [defaultMode, modeNonce]);

  return (
    <div className="sim-workspace" aria-label="빌드 수학 시뮬레이터">
      <div className="sim-mode-bar" role="tablist" aria-label="시뮬레이터 도구 선택">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'tree_opt'}
          className={`sim-mode-btn ${mode === 'tree_opt' ? 'active' : ''}`}
          onClick={() => setMode('tree_opt')}
        >
          <Cpu size={15} />
          <div>
            <strong>최적 패시브 트리 찾기</strong>
            <small>수만 개 경로 수학 계산 · 1클릭 적용</small>
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'equip_sim'}
          className={`sim-mode-btn ${mode === 'equip_sim' ? 'active' : ''}`}
          onClick={() => setMode('equip_sim')}
        >
          <Shield size={15} />
          <div>
            <strong>장비 · 성유 · 보조 젬</strong>
            <small>성유 전수 랭킹 · 예산 조합 · 복붙 실험</small>
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'single_node'}
          className={`sim-mode-btn ${mode === 'single_node' ? 'active' : ''}`}
          onClick={() => setMode('single_node')}
        >
          <GitBranch size={15} />
          <div>
            <strong>단일 패시브 정밀 비교</strong>
            <small>노드 1개 PoB2 경로·단독 증감</small>
          </div>
        </button>
      </div>

      {mode === 'tree_opt' && (
        <PassiveTreeOptimizerPanel
          bundle={bundle}
          base={base}
          precise={precise}
          onShowTree={onShowTree}
          onApplyBuildState={onApplyBuildState}
          onUndo={onUndo}
          canUndo={canUndo}
          onPreviewTreeDiff={onPreviewTreeDiff}
        />
      )}

      {mode === 'equip_sim' && (
        <EquipmentMathSimulatorPanel
          bundle={bundle}
          base={base}
          precise={precise}
          uniqueMarketSnapshot={uniqueMarketSnapshot}
          divineRateEx={divineRateEx}
          onShowTree={onShowTree}
          onApplyBuildState={onApplyBuildState}
          onUndo={onUndo}
          canUndo={canUndo}
        />
      )}

      {mode === 'single_node' && (
        <SingleNodeSimulatorPanel
          bundle={bundle}
          base={base}
          precise={precise}
          initialId={initialId}
          onShowTree={onShowTree}
          onApplyBuildState={onApplyBuildState}
          onUndo={onUndo}
          canUndo={canUndo}
        />
      )}
    </div>
  );
}
