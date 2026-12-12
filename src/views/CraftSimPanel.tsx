import { activeGearSet } from '../engine/activeGear';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BLOODVIALS } from '../data/reforgeData';
import {
  applyCraftStep, availableEssences, eligibleCraftMods, specialCraftBase, supportedCraftAction, craftGearSlot, craftItemText, createCraftItem,
  createCraftTargetPreview, type CraftStep,
} from '../engine/craftSimEngine';
import { runCraftSimulationInWorker } from '../engine/craftSimWorker';
import { gearSlotFromPobItemText, socketableNames } from '../engine/pobItemText';
import { getCraftPrices } from '../services/craftPrices';
import { writeClipboard } from '../services/nativeBridge';
import { useCraftWorkbench } from '../store/craftWorkbench';
import type { AppStore } from '../store/useAppStore';
import type { CraftBase, CraftDb } from '../types/craftDb';
import type { CraftSelection } from '../types/craftSelection';
import type { GearSlotId, Pob2BuildState } from '../types/pob2';
import type { PobItemSwapPower } from '../types/pobPrecise';
import { POB_SLOT_OF_GEAR, pobSlotKo } from './build/pobSlots';
import './craftSim.css';

type Props = { store: AppStore; db: CraftDb; selection: CraftSelection };
const actions: Record<CraftStep['action'], string> = {
  transmute: '진화', augment: '확장', regal: '제왕', exalt: '엑잘티드', chaos: '카오스',
  annul: '소멸', divine: '신성', vaal: '바알', essence: '에센스', forgemark: '각인 재련',
};
const tiers = { normal: '일반', greater: '상급', perfect: '완벽한' } as const;
const rarity = { Normal: '일반', Magic: '마법', Rare: '희귀' };
const num = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 3 });
const seedValue = () => crypto.getRandomValues(new Uint32Array(1))[0];
const exchangeHourLabel = (hour: number) => `${new Date(hour * 1_000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

function stepLabel(step: CraftStep, db: CraftDb) {
  const essence = db.essences.find(e => e.id === step.essenceId);
  return [
    step.tier && step.tier !== 'normal' ? tiers[step.tier] : '',
    actions[step.action], step.omen === 'prefix' ? '접두 징조' : step.omen === 'suffix' ? '접미 징조' : '',
    essence?.nameKo || essence?.nameEn, step.vial && step.vial !== 'none' ? BLOODVIALS.find(v => v.id === step.vial)?.nameKo : '',
    step.markedModId,
  ].filter(Boolean).join(' · ');
}

function CurrencySpent({ spent, prices }: { spent: Record<string, number>; prices: Record<string, number> }) {
  const entries = Object.entries(spent).filter(([, amount]) => amount > 0);
  let total = 0;
  const missing = [];
  for (const [name, amount] of entries) {
    const ex = prices[name.toLowerCase()];
    if (Number.isFinite(ex) && ex > 0) total += amount * ex;
    else missing.push(name);
  }
  return <>
    <p>{entries.length ? entries.map(([name, count]) => `${name} × ${num(count)}`).join(' · ') : '소모 없음'}</p>
    {entries.length > 0 && <small>{missing.length ? '가격 확인분 ' : '합계 '}{num(total)} 엑잘
      {missing.length > 0 && ` · 시세 미확인: ${missing.join(', ')}`}</small>}
  </>;
}

function comparisonSlot(slot: GearSlotId, state: Pob2BuildState) {
  const key = POB_SLOT_OF_GEAR[slot];
  if (slot !== 'weapon' && slot !== 'offhand') return key;
  return key + ['', ' Swap', ' Set 3'][activeGearSet(state) - 1];
}

function CraftComparison({ store, base, raw }: { store: AppStore; base: CraftBase; raw: string }) {
  const initialSlot = craftGearSlot(base);
  const [secondRing, setSecondRing] = useState(false);
  const slot = initialSlot === 'ring_1' && secondRing ? 'ring_2' : initialSlot;
  const build = store.pob2State;
  const pobSlot = comparisonSlot(slot, build);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [swap, setSwap] = useState<{ result: PobItemSwapPower; raw: string; slot: string; build: Pob2BuildState } | null>(null);
  const epoch = useRef(0);
  useEffect(() => {
    setBusy(false);
    setError('');
    setSwap(null);
    return () => { epoch.current += 1; };
  }, [raw, build, pobSlot]);
  const valid = swap?.build === build && swap.raw === raw && swap.slot === pobSlot ? swap.result : null;

  async function compare() {
    const generation = ++epoch.current;
    setBusy(true);
    setError('');
    setSwap(null);
    try {
      const result = await store.pobPrecise.withBuild(call =>
        call<PobItemSwapPower>('itemSwapPower', { slot: pobSlot, raw, preserveQuality: true }));
      if (epoch.current === generation) setSwap({ result, build, raw, slot: pobSlot });
    } catch (e) {
      if (epoch.current === generation) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (epoch.current === generation) setBusy(false);
    }
  }

  const dps = valid && (valid.base.FullDPS > 0 || valid.with.FullDPS > 0) ? 'FullDPS' : 'CombinedDPS';
  return <section className="panel panel-body craft-section" aria-label="제작 장비 비교">
    <h3 className="panel-title">내 빌드와 비교</h3>
    <div className="craft-actions">
      <span>{build.buildName} · {pobSlotKo(pobSlot)}</span>
      {initialSlot === 'ring_1' && <label>반지 슬롯 <select className="select" value={String(secondRing)}
        onChange={(e) => setSecondRing(e.target.value === 'true')}><option value="false">반지 1</option><option value="true">반지 2</option></select></label>}
      <button type="button" className="btn btn-primary" disabled={busy || !store.pobPrecise.view.available || !store.pob2Bundle}
        onClick={() => void compare()}>PoB2 장착 비교</button>
    </div>
    {!store.pobPrecise.view.available && <p className="panel-hint">데스크톱 앱에서 PoB2 장착 비교를 사용할 수 있습니다.</p>}
    {busy && <span role="status">PoB2 계산 중…</span>}
    {error && <p role="alert">{error}</p>}
    {valid && <>
      <div className="craft-metrics">{[dps, 'TotalEHP'].map(stat => {
        const before = valid.base[stat], after = valid.with[stat];
        return <div key={stat}><small>{stat === 'TotalEHP' ? '유효 체력 (EHP)' : stat}</small>
          <strong>{before == null || after == null ? '계산값 없음' : `${num(before)} → ${num(after)}`}</strong>
          {before > 0 && after != null && <span>{num((after - before) / before * 100)}%</span>}
        </div>;
      })}</div>
      {valid.unsupportedLines.length > 0 && <p>PoB2 계산에서 제외된 옵션 · {valid.unsupportedLines.join(' / ')}</p>}
      <div className="craft-actions">
        <button type="button" className="btn btn-primary" onClick={() => store.equipPobItemText(slot, raw)}>현재 빌드에 장착</button>
        <button type="button" className="btn" onClick={() => store.addPob2StashItem(slot,
          gearSlotFromPobItemText(slot, raw, socketableNames(store.pob2Bundle?.socketables)), '제작 시뮬레이터')}>빌드 장비 보관함에 저장</button>
      </div>
    </>}
  </section>;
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
  const mods = useMemo(() => new Map(eligibleCraftMods(db, base.id, selection.ilvl).map(mod => [mod.id, mod])),
    [base.id, db, selection.ilvl]);
  return <div className="craft-session">
    <section className="panel panel-body craft-section" aria-label="1.0 목표 옵션 계획">
      <h2 className="panel-title">{base.nameKo ?? base.nameEn} <small>아이템 레벨 {selection.ilvl}</small></h2>
      <p className="panel-hint">{sourceVersion} mods_by_base가 확인한 후보·접두/접미·티어·요구 레벨만 사용합니다. 결과 가중치가 없어 화폐 시도, 시드, 반복 확률과 예상 비용은 비활성화됩니다.</p>
      {selection.targetModIds.length === 0
        ? <p role="status">통합 DB에서 목표 옵션을 선택하세요.</p>
        : <ol className="craft-plan">{selection.targetModIds.map(id => {
          const mod = mods.get(id);
          return <li key={id}><strong>{mod?.type === 'Prefix' ? '접두' : '접미'} · {mod?.tier ? `T${mod.tier}` : '동일 레벨 변형'}</strong>
            <span>{mod?.lines.join(' / ') ?? id} · 요구 iLv {mod?.level ?? '?'}</span></li>;
        })}</ol>}
      {preview.error && <p role="alert">{preview.error}</p>}
      {preview.raw && <>
        <textarea className="textarea mono" aria-label="1.0 목표 아이템 원문" readOnly rows={10} value={preview.raw} />
        <div className="craft-actions"><button type="button" className="btn btn-primary" onClick={async () => {
          await writeClipboard(preview.raw); setCopied(true);
        }}>{copied ? '클립보드에 복사됨' : '아이템 원문 복사'}</button></div>
      </>}
    </section>
    {preview.raw && base.calculatorSupported
      ? <CraftComparison store={store} base={base} raw={preview.raw} />
      : <section className="panel panel-body craft-section" aria-label="계산 지원 상태">
        <h3 className="panel-title">PoB2 계산 지원</h3>
        <p className="panel-hint">1.0 장비의 기본 수치와 옵션은 내장 엔진의 0.5 데이터와 다를 수 있습니다. 목표 계획과 아이템 원문 복사를 지원합니다.</p>
      </section>}
  </div>;
}

function CraftSession({ store, db, selection, base }: Props & { base: CraftBase }) {
  const initial = useMemo(() => createCraftItem(base.id, selection.ilvl), [base.id, selection.ilvl]);
  const { session, update } = useCraftWorkbench();
  const { history, steps, start, trials, seed } = session;
  const item = history.at(-1)?.item ?? initial;
  const [action, setAction] = useState<CraftStep['action']>('transmute');
  const [tier, setTier] = useState<NonNullable<CraftStep['tier']>>('normal');
  const [omen, setOmen] = useState<'' | NonNullable<CraftStep['omen']>>('');
  const [essenceId, setEssenceId] = useState('');
  const [marked, setMarked] = useState('');
  const [error, setError] = useState('');
  const [simError, setSimError] = useState('');
  const [running, setRunning] = useState(false);
  const pending = useRef<AbortController | null>(null);

  const essences = useMemo(() => availableEssences(db, base), [db, base]);
  const modLabels = useMemo(() => new Map([...db.mods, ...(db.specialMods ?? []), ...db.essenceOnlyMods].map(m => [
    m.id, m.stats.find(s => s.textKo)?.textKo ?? m.lines.join(' / '),
  ])), [db]);
  const raw = useMemo(() => craftItemText(db, item), [db, item]);
  const tiered = !specialCraftBase(base) && ['transmute', 'augment', 'regal', 'exalt', 'chaos'].includes(action);
  const omenable = !specialCraftBase(base) && ['exalt', 'chaos', 'annul'].includes(action);
  const markable = item.mods.filter(m => !m.fractured);
  const step: CraftStep = { action,
    ...(tiered ? { tier } : {}), ...(omenable && omen ? { omen } : {}),
    ...(action === 'essence' ? { essenceId: essenceId || essences[0]?.id } : {}),
    ...(action === 'forgemark' ? { markedModId: markable.find(m => m.modId === marked)?.modId ?? markable[0]?.modId } : {}),
  };
  const prices = useMemo(
    () => getCraftPrices(store.marketRates, store.selectedLeague, store.craftExchange),
    [store.marketRates, store.selectedLeague, store.craftExchange],
  );
  const exchangePrices = store.craftExchange?.league === store.selectedLeague ? store.craftExchange : null;
  const priceSourceLabel = exchangePrices
    ? `GGG 시간별 거래 이력 · ${exchangeHourLabel(exchangePrices.hour)}`
    : store.marketRates.league !== store.selectedLeague || store.marketRates.awaitingQuotes
      ? '선택한 리그의 시세 대기 중'
      : store.marketRates.isLive ? '실시간 시세' : '참고 스냅샷';
  const startItem = start === 'current' ? item : initial;
  const inputKey = useMemo(() => JSON.stringify([startItem, steps, selection.targetModIds, prices, trials, seed]),
    [startItem, steps, selection.targetModIds, prices, trials, seed]);
  const result = session.estimate?.inputKey === inputKey ? session.estimate.result : null;
  useEffect(() => {
    setRunning(false);
    setSimError('');
    return () => { pending.current?.abort(); pending.current = null; };
  }, [inputKey]);

  function craftOnce() {
    setError('');
    const next = applyCraftStep(db, item, step, seedValue());
    if (!next.ok) { setError(next.error); return; }
    update({ history: [...history, { step, item: next.item }] });
  }

  async function simulate() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    update({ estimate: null });
    setRunning(true);
    setSimError('');
    try {
      const estimate = await runCraftSimulationInWorker(db, {
        item: startItem, steps, targetModIds: selection.targetModIds, trials, seed, prices,
      }, controller.signal);
      if (!controller.signal.aborted) update({ estimate: { inputKey, result: estimate } });
    } catch (e) {
      if (!controller.signal.aborted) setSimError(e instanceof Error ? e.message : String(e));
    } finally {
      if (pending.current === controller) { pending.current = null; setRunning(false); }
    }
  }

  return <div className="craft-session">
    <section className="panel panel-body craft-section" aria-label="제작 결과">
      <h2 className="panel-title">{base.nameKo ?? base.nameEn} <small>아이템 레벨 {selection.ilvl}</small></h2>
      <div className="craft-item-summary"><strong>{rarity[item.rarity]}</strong><span>옵션 {item.mods.length}개</span>
        {item.corrupted && <span>타락 · {item.corruption}</span>}</div>
      {item.mods.map(m => <p className="craft-mod" key={m.modId}>{m.fractured && '분열 · '}{m.lines.join(' / ')}</p>)}
      <details><summary>PoB2 아이템 원문</summary><textarea className="textarea mono" aria-label="PoB2 아이템 원문"
        readOnly rows={8} value={raw} /></details>
      <h3 className="panel-title">누적 소모</h3><CurrencySpent spent={item.spent} prices={prices} />
      <small>
        {store.selectedLeague} · {priceSourceLabel}
      </small>
    </section>

    <section className="panel panel-body craft-section" aria-label="수동 제작">
      <h3 className="panel-title">제작 공정</h3>
      <div className="craft-inputs">
        <label>공정 <select className="select" aria-label="제작 공정" value={action} onChange={e => { setAction(e.target.value as CraftStep['action']); setError(''); }}>
          {Object.entries(actions).filter(([key]) => supportedCraftAction(base, key as CraftStep['action'])).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {tiered && <label>화폐 등급 <select className="select" value={tier} onChange={e => setTier(e.target.value as typeof tier)}>
          {Object.entries(tiers).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>}
        {omenable && <label>징조 <select className="select" value={omen} onChange={e => setOmen(e.target.value as typeof omen)}>
          <option value="">미사용</option><option value="prefix">접두 대상</option><option value="suffix">접미 대상</option>
        </select></label>}
        {action === 'essence' && <label>에센스 <select className="select" value={step.essenceId ?? ''} onChange={e => setEssenceId(e.target.value)}>
          {!essences.length && <option value="">사용 가능한 에센스 없음</option>}
          {essences.map(e => <option key={e.id} value={e.id}>{e.nameKo ?? e.nameEn}</option>)}
        </select></label>}
        {action === 'forgemark' && <>
          <label>각인 옵션 <select className="select" value={step.markedModId ?? ''} onChange={e => setMarked(e.target.value)}>
            {!markable.length && <option value="">각인할 옵션 없음</option>}
            {markable.map(m => <option key={m.modId} value={m.modId}>{m.lines.join(' / ')}</option>)}
          </select></label>
        </>}
      </div>
      {action === 'forgemark' && <p className="panel-hint">기본 각인만 후보 미리보기를 지원합니다. 피 약병 4종의 세력 태그 후보는 확인했지만 실제 결과 확률이 없어 시뮬레이션하지 않습니다.</p>}
      <div className="craft-actions">
        <button className="btn btn-primary" type="button" onClick={craftOnce}>1회 제작</button>
        <button className="btn" type="button" disabled={steps.length >= 32} onClick={() => update({ steps: [...steps, step] })}>계획에 추가</button>
        <button className="btn" type="button" disabled={!history.length} onClick={() => { update({ history: history.slice(0, -1) }); setError(''); }}>실행 취소</button>
        <button className="btn" type="button" disabled={!history.length} onClick={() => { update({ history: [] }); setError(''); }}>제작 초기화</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {history.length > 0 && <details><summary>제작 이력 ({history.length})</summary>
        <ol>{history.map((h, i) => <li key={i}>{stepLabel(h.step, db)}</li>)}</ol></details>}
    </section>

    <section className="panel panel-body craft-section" aria-label="반복 제작 계획">
      <h3 className="panel-title">반복 제작 계획</h3>
      <p>목표 옵션 · {selection.targetModIds.length ? selection.targetModIds.map(id => modLabels.get(id) || id).join(' / ') : '통합 DB에서 목표 옵션을 선택하세요.'}</p>
      <div className="craft-inputs">
        <label>시작 아이템 <select className="select" value={start} onChange={e => update({ start: e.target.value as typeof start })}>
          <option value="current">현재 제작 결과</option><option value="base">빈 베이스</option>
        </select></label>
        <label>실험 횟수 <select className="select" value={trials} onChange={e => update({ trials: Number(e.target.value) })}>
          {[1000, 2500, 5000].map(n => <option key={n} value={n}>{n.toLocaleString()}회</option>)}
        </select></label>
        <label>난수 시드 <input className="input" type="number" min={0} max={4294967295} value={seed}
          onChange={e => update({ seed: Math.max(0, Math.min(4294967295, Math.trunc(Number(e.target.value) || 0))) })} /></label>
      </div>
      <div className="craft-actions"><button type="button" className="btn btn-sm" disabled={!history.length || history.length > 32}
        onClick={() => update({ steps: history.map(h => h.step), start: 'base' })}>이력으로 계획 만들기</button>
        <button type="button" className="btn btn-sm" disabled={!steps.length} onClick={() => update({ steps: [] })}>계획 비우기</button></div>
      {steps.length > 0 && <ol className="craft-plan">{steps.map((s, i) => <li key={i}>
        <span>{stepLabel(s, db)}</span> <button type="button" className="btn btn-sm" aria-label={`${i + 1}단계 삭제`}
          onClick={() => update({ steps: steps.filter((_, index) => index !== i) })}>삭제</button>
      </li>)}</ol>}
      <div className="craft-actions">
        <button className="btn btn-primary" type="button" disabled={running || !selection.targetModIds.length || !steps.length}
          onClick={() => void simulate()}>계획 실험 실행</button>
        {running && <button type="button" className="btn" onClick={() => pending.current?.abort()}>실험 취소</button>}
      </div>
      <small>실제 결과 빈도가 공개되지 않아 이 반복 결과는 관측 확률이 아닌 모델 비교치입니다. 매회 같은 시작 아이템과 목표 옵션을 사용합니다.</small>
      {running && <p role="status">제작 계획을 반복 실험하고 있습니다…</p>}
      {simError && <p role="alert">{simError}</p>}
      {result && <section className="craft-section" aria-label="실험 결과" role="region">
        <div className="craft-metrics"><div><small>목표 달성</small><strong>{num(result.hitProbability * 100)}%</strong>
          <span>{num(result.hits)} / {num(result.trials)}회</span></div>
          <div><small>성공까지 예상 시도</small><strong>{result.expectedAttempts === null ? '성공 관측 없음' : num(result.expectedAttempts) + '회'}</strong></div>
          <div><small>성공까지 예상 비용</small><strong>{result.expectedCostEx === null ? '산정 불가' : num(result.expectedCostEx) + ' 엑잘'}</strong>
            {result.expectedCostEx !== null && prices['divine orb'] > 0 && <span>{num(result.expectedCostEx / prices['divine orb'])} 디바인</span>}
            <span>{priceSourceLabel}</span></div>
        </div>
        {result.invalidTrials > 0 && <p>진행 조건 미충족 · {num(result.invalidTrials)}회</p>}
        {result.missingPrices.length > 0 && <p>시세 미확인 · {result.missingPrices.join(', ')}</p>}
        <p>시도당 평균 소모</p><CurrencySpent spent={result.averageSpent} prices={prices} />
      </section>}
    </section>
    {!specialCraftBase(base) && <CraftComparison store={store} base={base} raw={raw} />}
  </div>;
}

export function CraftSimPanel(props: Props) {
  const base = props.db.bases.find(b => b.id === props.selection.baseId);
  return base
    ? base.probabilityModel === 'unavailable'
      ? <ReleaseCraftPlan key={base.id + '-' + props.selection.ilvl} {...props} base={base} />
      : <CraftSession key={base.id + '-' + props.selection.ilvl} {...props} base={base} />
    : <p>통합 DB에서 제작할 베이스를 선택하세요.</p>;
}
