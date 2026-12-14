import { useMemo, useState } from 'react';
import { ArrowRightLeft, Layers, TrendingUp } from 'lucide-react';
import type { AppStore } from '../store/useAppStore';
import {
  decomposeStashDiff,
  findBestExchangePaths,
  type ExchangeEdge,
  type StashSnapshot,
} from '../engine/stashDiffEngine';
import { parseDumpLootText } from '../engine/dumpLootParser';

interface StashDiffPanelProps {
  store: AppStore;
}

export function StashDiffPanel({ store }: StashDiffPanelProps) {
  const [beforeText, setBeforeText] = useState('Divine Orb x3\nExalted Orb x120\nChaos Orb x15');
  const [afterText, setAfterText] = useState('Divine Orb x5\nExalted Orb x185\nChaos Orb x22');
  const [divineDeltaPct, setDivineDeltaPct] = useState('10');
  const [fromCur, setFromCur] = useState('Exalted Orb');
  const [toCur, setToCur] = useState('Divine Orb');
  const [inputAmt, setInputAmt] = useState('200');

  const diffReport = useMemo(() => {
    const beforeParsed = parseDumpLootText(beforeText, store.marketRates);
    const afterParsed = parseDumpLootText(afterText, store.marketRates);
    const bump = 1 + (Number(divineDeltaPct) || 0) / 100;

    const beforeSnap: StashSnapshot = {
      id: 'snap-before',
      labelKo: '이전 스냅샷',
      league: store.selectedLeague,
      takenAt: '2026-12-13T00:00:00Z',
      items: beforeParsed.items.map((i) => ({
        id: i.nameEn ?? i.name,
        name: i.name,
        quantity: i.quantity,
        unitPriceEx: i.unitPriceEx ?? 0,
      })),
    };
    const afterSnap: StashSnapshot = {
      id: 'snap-after',
      labelKo: '현재 스냅샷',
      league: store.selectedLeague,
      takenAt: '2026-12-14T00:00:00Z',
      items: afterParsed.items.map((i) => ({
        id: i.nameEn ?? i.name,
        name: i.name,
        quantity: i.quantity,
        unitPriceEx: Number(((i.unitPriceEx ?? 0) * (/divine/i.test(i.nameEn ?? i.name) ? bump : 1)).toFixed(2)),
      })),
    };
    return decomposeStashDiff(beforeSnap, afterSnap);
  }, [beforeText, afterText, divineDeltaPct, store.marketRates, store.selectedLeague]);

  const exchangePaths = useMemo(() => {
    const divEx = store.marketRates.items.find((i) => /divine orb/i.test(i.nameEn ?? ''))?.priceEx || 80;
    const chaosEx = store.marketRates.items.find((i) => /chaos orb/i.test(i.nameEn ?? ''))?.priceEx || 12;
    const annulEx = store.marketRates.items.find((i) => /annulment/i.test(i.nameEn ?? ''))?.priceEx || 18;
    const edges: ExchangeEdge[] = [
      { from: 'Exalted Orb', to: 'Divine Orb', rate: (1 / divEx) * 0.985, goldFeePerUnit: 800 },
      { from: 'Divine Orb', to: 'Exalted Orb', rate: divEx * 0.985, goldFeePerUnit: 25 },
      { from: 'Exalted Orb', to: 'Chaos Orb', rate: (1 / chaosEx) * 0.99, goldFeePerUnit: 120 },
      { from: 'Chaos Orb', to: 'Divine Orb', rate: (chaosEx / divEx) * 0.995, goldFeePerUnit: 750 },
      { from: 'Exalted Orb', to: 'Orb of Annulment', rate: (1 / annulEx) * 0.99, goldFeePerUnit: 150 },
      { from: 'Orb of Annulment', to: 'Divine Orb', rate: (annulEx / divEx) * 0.992, goldFeePerUnit: 750 },
      { from: 'Divine Orb', to: 'Chaos Orb', rate: (divEx / chaosEx) * 0.99, goldFeePerUnit: 150 },
      { from: 'Chaos Orb', to: 'Exalted Orb', rate: chaosEx * 0.99, goldFeePerUnit: 25 },
    ];
    return findBestExchangePaths(edges, fromCur, toCur, Number(inputAmt) || 0, 3);
  }, [store.marketRates, fromCur, toCur, inputAmt]);

  return (
    <section className="panel" aria-label="스태시 순자산 변화 분해 및 다중 환전 경로">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 className="panel-title">
            <Layers size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            스태시 순자산 변화 분해 (ΔTotal = 가격효과 + 수량효과 + 교차효과) & 다중 환전 경로
          </h3>
          <p className="panel-hint" style={{ margin: '3px 0 0' }}>
            단순 시세 등락과 실제 파밍 획득량을 수학적으로 정확히 분리합니다.
          </p>
        </div>
        <span className="tag tag-gold mono">
          Δ총액 {diffReport.deltaTotalEx >= 0 ? '+' : ''}{diffReport.deltaTotalEx} Ex
        </span>
      </div>

      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
          <div className="sub-card" style={{ padding: 8 }}>
            <div className="panel-hint">수량 효과 (실제 파밍)</div>
            <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: 'var(--jade)' }}>
              {diffReport.quantityEffectEx >= 0 ? '+' : ''}{diffReport.quantityEffectEx} Ex
            </div>
          </div>
          <div className="sub-card" style={{ padding: 8 }}>
            <div className="panel-hint">가격 효과 (시세 변동)</div>
            <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: 'var(--gold)' }}>
              {diffReport.priceEffectEx >= 0 ? '+' : ''}{diffReport.priceEffectEx} Ex
            </div>
          </div>
          <div className="sub-card" style={{ padding: 8 }}>
            <div className="panel-hint">교차 효과 (ΔP × ΔQ)</div>
            <div className="mono" style={{ fontSize: 16, fontWeight: 700 }}>
              {diffReport.crossEffectEx >= 0 ? '+' : ''}{diffReport.crossEffectEx} Ex
            </div>
          </div>
          <div className="sub-card" style={{ padding: 8 }}>
            <div className="panel-hint">이전 → 현재 순자산</div>
            <div className="mono" style={{ fontSize: 15, fontWeight: 700 }}>
              {diffReport.totalBeforeEx} → {diffReport.totalAfterEx} Ex
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
            이전 스냅샷 화폐/아이템
            <textarea className="input mono" style={{ minHeight: 68, fontSize: 11.5 }} value={beforeText} onChange={(e) => setBeforeText(e.target.value)} />
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
            현재 스냅샷 화폐/아이템 (디바인 시세 변동 %{divineDeltaPct})
            <textarea className="input mono" style={{ minHeight: 68, fontSize: 11.5 }} value={afterText} onChange={(e) => setAfterText(e.target.value)} />
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 12, alignContent: 'start' }}>
            시세 변동 시뮬레이션 (디바인 %)
            <input className="input" type="number" value={divineDeltaPct} onChange={(e) => setDivineDeltaPct(e.target.value)} />
            <span className="panel-hint">
              <TrendingUp size={12} style={{ verticalAlign: 'middle' }} /> 항등식 오차: {diffReport.identityResidualEx.toExponential(1)} Ex
            </span>
          </label>
        </div>

        <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 8 }}>
          <div style={{ fontSize: 12.5, fontWeight: 600 }}>
            <ArrowRightLeft size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            파우스투스 1~3홉 다중 환전 최적 경로 탐색 (스프레드·골드 수수료 반영)
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
            <select className="select" value={fromCur} onChange={(e) => setFromCur(e.target.value)}>
              <option value="Exalted Orb">Exalted Orb</option>
              <option value="Divine Orb">Divine Orb</option>
              <option value="Chaos Orb">Chaos Orb</option>
            </select>
            <span>→</span>
            <select className="select" value={toCur} onChange={(e) => setToCur(e.target.value)}>
              <option value="Divine Orb">Divine Orb</option>
              <option value="Exalted Orb">Exalted Orb</option>
              <option value="Chaos Orb">Chaos Orb</option>
            </select>
            <input className="input" style={{ width: 84 }} value={inputAmt} onChange={(e) => setInputAmt(e.target.value)} />
          </div>
          <div style={{ display: 'grid', gap: 4, fontSize: 12 }}>
            {exchangePaths.slice(0, 3).map((p, idx) => (
              <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span>
                  <strong>#{idx + 1}</strong> {p.hops.join(' → ')}
                </span>
                <span className="mono">
                  수령 <strong>{p.outputAmount}</strong> {toCur} · 골드 수수료 ~{p.totalGoldFee.toLocaleString()}G
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
