import { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Database, Layers, Save, TrendingUp } from 'lucide-react';
import type { AppStore } from '../store/useAppStore';
import {
  decomposeStashDiff,
  findBestExchangePaths,
  loadStashSnapshotsFromVault,
  saveStashSnapshotToVault,
  type ExchangeEdge,
  type StashSnapshot,
} from '../engine/stashDiffEngine';
import { parseDumpLootText } from '../engine/dumpLootParser';

interface StashDiffPanelProps {
  store: AppStore;
}

function parseCustomExchangeEdges(raw: string): ExchangeEdge[] {
  const out: ExchangeEdge[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^(.+?)\s*(?:->|>)\s*(.+?)\s*=\s*([0-9]+(?:\.[0-9]+)?)(?:\s*\|\s*([0-9]+(?:\.[0-9]+)?)\s*g?)?$/i);
    if (!match) continue;
    const from = match[1].trim();
    const to = match[2].trim();
    const rate = Number(match[3]);
    const goldFeePerUnit = match[4] ? Number(match[4]) : 0;
    if (from && to && Number.isFinite(rate) && rate > 0) {
      out.push({ from, to, rate, goldFeePerUnit: Number.isFinite(goldFeePerUnit) ? goldFeePerUnit : 0 });
    }
  }
  return out;
}

function formatSnapLabel(snap: StashSnapshot): string {
  const dt = snap.takenAt ? new Date(snap.takenAt).toLocaleString('ko-KR') : '';
  return `${snap.labelKo} (${snap.items.length}종${dt ? ` · ${dt}` : ''})`;
}

export function StashDiffPanel({ store }: StashDiffPanelProps) {
  const [vaultSnapshots, setVaultSnapshots] = useState<StashSnapshot[]>([]);
  const [beforeSnapId, setBeforeSnapId] = useState('');
  const [afterSnapId, setAfterSnapId] = useState('');
  const [draftLabel, setDraftLabel] = useState('');
  const [draftText, setDraftText] = useState('');
  const [manualBeforeText, setManualBeforeText] = useState('');
  const [manualAfterText, setManualAfterText] = useState('');
  const [vaultStatus, setVaultStatus] = useState<string | null>(null);

  const [fromCur, setFromCur] = useState('Exalted Orb');
  const [toCur, setToCur] = useState('Divine Orb');
  const [inputAmt, setInputAmt] = useState('200');
  const [spreadPct, setSpreadPct] = useState('0');
  const [customEdgeText, setCustomEdgeText] = useState('');

  useEffect(() => {
    let active = true;
    void loadStashSnapshotsFromVault()
      .then((rows) => {
        if (!active) return;
        setVaultSnapshots(rows);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const leagueSnapshots = useMemo(
    () => vaultSnapshots.filter((s) => !s.league || s.league.toLowerCase() === store.selectedLeague.toLowerCase()),
    [vaultSnapshots, store.selectedLeague],
  );

  const resolvedAfterId = leagueSnapshots.some((s) => s.id === afterSnapId)
    ? afterSnapId
    : (leagueSnapshots[0]?.id ?? '');
  const resolvedBeforeId = leagueSnapshots.some((s) => s.id === beforeSnapId)
    ? beforeSnapId
    : (leagueSnapshots[1]?.id ?? leagueSnapshots[0]?.id ?? '');

  const draftParsed = useMemo(
    () => (draftText.trim() ? parseDumpLootText(draftText, store.marketRates, store.uniqueMarketSnapshot ?? undefined) : null),
    [draftText, store.marketRates, store.uniqueMarketSnapshot],
  );

  const handleSaveSnapshot = async () => {
    if (!draftParsed || draftParsed.items.length === 0) {
      setVaultStatus('저장할 화폐·아이템 텍스트를 먼저 입력해 주세요.');
      return;
    }
    const takenAt = new Date().toISOString();
    const snap: StashSnapshot = {
      id: `stash-${Date.now()}`,
      labelKo: draftLabel.trim() || `스냅샷 ${leagueSnapshots.length + 1}`,
      league: store.selectedLeague,
      takenAt,
      items: draftParsed.items.map((i) => ({
        id: i.nameEn ?? i.name,
        name: i.name,
        quantity: i.quantity,
        unitPriceEx: i.unitPriceEx ?? 0,
      })),
    };
    try {
      await saveStashSnapshotToVault(snap);
      const next = [snap, ...vaultSnapshots.filter((s) => s.id !== snap.id)].sort((a, b) =>
        b.takenAt.localeCompare(a.takenAt),
      );
      setVaultSnapshots(next);
      setBeforeSnapId(resolvedAfterId || snap.id);
      setAfterSnapId(snap.id);
      setDraftLabel('');
      setDraftText('');
      setVaultStatus(`IndexedDB Vault에 "${snap.labelKo}" (${snap.items.length}종 · ${draftParsed.totalEx} Ex) 저장 완료.`);
    } catch (err) {
      setVaultStatus(`Vault 저장 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const diffReport = useMemo(() => {
    const savedBefore = leagueSnapshots.find((s) => s.id === resolvedBeforeId);
    const savedAfter = leagueSnapshots.find((s) => s.id === resolvedAfterId);

    if (savedBefore && savedAfter && savedBefore.id !== savedAfter.id && !manualBeforeText.trim() && !manualAfterText.trim()) {
      return { report: decomposeStashDiff(savedBefore, savedAfter), mode: 'vault' as const, beforeSnap: savedBefore, afterSnap: savedAfter };
    }

    if (manualBeforeText.trim() || manualAfterText.trim()) {
      const beforeParsed = parseDumpLootText(manualBeforeText, store.marketRates, store.uniqueMarketSnapshot ?? undefined);
      const afterParsed = parseDumpLootText(manualAfterText, store.marketRates, store.uniqueMarketSnapshot ?? undefined);
      const nowIso = new Date().toISOString();
      const beforeSnap: StashSnapshot = {
        id: 'manual-before',
        labelKo: '직접 입력(이전)',
        league: store.selectedLeague,
        takenAt: nowIso,
        items: beforeParsed.items.map((i) => ({
          id: i.nameEn ?? i.name,
          name: i.name,
          quantity: i.quantity,
          unitPriceEx: i.unitPriceEx ?? 0,
        })),
      };
      const afterSnap: StashSnapshot = {
        id: 'manual-after',
        labelKo: '직접 입력(현재)',
        league: store.selectedLeague,
        takenAt: nowIso,
        items: afterParsed.items.map((i) => ({
          id: i.nameEn ?? i.name,
          name: i.name,
          quantity: i.quantity,
          unitPriceEx: i.unitPriceEx ?? 0,
        })),
      };
      return { report: decomposeStashDiff(beforeSnap, afterSnap), mode: 'manual' as const, beforeSnap, afterSnap };
    }

    return null;
  }, [
    leagueSnapshots,
    resolvedBeforeId,
    resolvedAfterId,
    manualBeforeText,
    manualAfterText,
    store.marketRates,
    store.uniqueMarketSnapshot,
    store.selectedLeague,
  ]);

  const exchangeResult = useMemo(() => {
    const customEdges = parseCustomExchangeEdges(customEdgeText);
    if (customEdges.length > 0) {
      return {
        sourceLabel: `사용자 입력 파우스투스 실호가 (${customEdges.length}개 쌍)`,
        paths: findBestExchangePaths(customEdges, fromCur, toCur, Number(inputAmt) || 0, 3),
      };
    }

    const priceByName = new Map<string, number>([['Exalted Orb', 1]]);
    for (const item of store.marketRates.items) {
      const en = item.nameEn?.trim();
      if (en && Number.isFinite(item.priceEx) && item.priceEx > 0) {
        if (/^(Divine Orb|Chaos Orb|Orb of Annulment|Orb of Chance|Vaal Orb|Regal Orb|Exalted Orb)$/i.test(en)) {
          priceByName.set(en, item.priceEx);
        }
      }
    }
    const currencies = [...priceByName.keys()];
    const feeFactor = Math.max(0.5, 1 - Math.max(0, Math.min(25, Number(spreadPct) || 0)) / 100);
    const edges: ExchangeEdge[] = [];
    for (const a of currencies) {
      for (const b of currencies) {
        if (a === b) continue;
        const pa = priceByName.get(a)!;
        const pb = priceByName.get(b)!;
        edges.push({
          from: a,
          to: b,
          rate: (pa / pb) * feeFactor,
          goldFeePerUnit: 0,
        });
      }
    }
    return {
      sourceLabel: `${store.marketRates.source} 중값 기준 (호가스프레드 ${Math.max(0, Number(spreadPct) || 0)}% 적용 · 골드 수수료 미관측)`,
      paths: findBestExchangePaths(edges, fromCur, toCur, Number(inputAmt) || 0, 3),
      currencies,
    };
  }, [store.marketRates, fromCur, toCur, inputAmt, spreadPct, customEdgeText]);

  const currencyChoices = ['Exalted Orb', 'Divine Orb', 'Chaos Orb', 'Orb of Annulment', 'Vaal Orb', 'Regal Orb'];

  return (
    <section className="panel" aria-label="스태시 순자산 변화 분해 및 다중 환전 경로">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 className="panel-title">
            <Layers size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            스태시 순자산 변화 분해 (ΔTotal = 가격효과 + 수량효과 + 교차효과) &amp; 다중 환전 경로
          </h3>
          <p className="panel-hint" style={{ margin: '3px 0 0' }}>
            스냅샷을 IndexedDB Vault에 저장해 시세 등락과 실제 파밍 획득량을 수학적으로 분리합니다. (GGG 창고 자동 연동 없음 · 수동 붙여넣기 기준)
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="tag tag-quiet">
            <Database size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
            Vault {leagueSnapshots.length}건
          </span>
          {diffReport && (
            <span className="tag tag-gold mono">
              Δ총액 {diffReport.report.deltaTotalEx >= 0 ? '+' : ''}{diffReport.report.deltaTotalEx} Ex
            </span>
          )}
        </div>
      </div>

      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 8 }}>
          <div style={{ fontSize: 12.5, fontWeight: 600 }}>
            <Save size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            1. 현재 창고 스냅샷 기록 → IndexedDB Vault 저장 ({store.selectedLeague})
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              className="input"
              style={{ flex: '1 1 180px' }}
              placeholder="스냅샷 이름 (예: 파밍 시작 전, 10런 종료)"
              value={draftLabel}
              onChange={(e) => setDraftLabel(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!draftParsed || draftParsed.items.length === 0}
              onClick={() => void handleSaveSnapshot()}
            >
              <Save size={13} /> 스냅샷 Vault 저장
            </button>
            {draftParsed && (
              <span className="panel-hint mono">
                인식 {draftParsed.items.length}종 · 합계 {draftParsed.totalEx} Ex
              </span>
            )}
          </div>
          <textarea
            className="input mono"
            style={{ minHeight: 64, fontSize: 11.5 }}
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            placeholder={'현재 창고 화폐·고유 아이템 목록을 붙여넣으세요.\n예: Divine Orb x3 / Exalted Orb x120 / 인게임 Ctrl+C 블록'}
          />
          {vaultStatus && <div role="status" className="panel-hint" style={{ color: 'var(--jade)' }}>{vaultStatus}</div>}
        </div>

        {leagueSnapshots.length >= 2 && (
          <div className="sub-card" style={{ padding: 10, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
            <label style={{ display: 'grid', gap: 4, flex: '1 1 200px' }}>
              이전 스냅샷 (Vault)
              <select className="select" aria-label="이전 Vault 스냅샷" value={resolvedBeforeId} onChange={(e) => setBeforeSnapId(e.target.value)}>
                {leagueSnapshots.map((s) => (
                  <option key={s.id} value={s.id}>{formatSnapLabel(s)}</option>
                ))}
              </select>
            </label>
            <label style={{ display: 'grid', gap: 4, flex: '1 1 200px' }}>
              비교 스냅샷 (Vault)
              <select className="select" aria-label="비교 Vault 스냅샷" value={resolvedAfterId} onChange={(e) => setAfterSnapId(e.target.value)}>
                {leagueSnapshots.map((s) => (
                  <option key={s.id} value={s.id}>{formatSnapLabel(s)}</option>
                ))}
              </select>
            </label>
          </div>
        )}

        {diffReport ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
              <div className="sub-card" style={{ padding: 8 }}>
                <div className="panel-hint">수량 효과 (실제 파밍)</div>
                <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: 'var(--jade)' }}>
                  {diffReport.report.quantityEffectEx >= 0 ? '+' : ''}{diffReport.report.quantityEffectEx} Ex
                </div>
              </div>
              <div className="sub-card" style={{ padding: 8 }}>
                <div className="panel-hint">가격 효과 (시세 변동)</div>
                <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: 'var(--gold)' }}>
                  {diffReport.report.priceEffectEx >= 0 ? '+' : ''}{diffReport.report.priceEffectEx} Ex
                </div>
              </div>
              <div className="sub-card" style={{ padding: 8 }}>
                <div className="panel-hint">교차 효과 (ΔP × ΔQ)</div>
                <div className="mono" style={{ fontSize: 16, fontWeight: 700 }}>
                  {diffReport.report.crossEffectEx >= 0 ? '+' : ''}{diffReport.report.crossEffectEx} Ex
                </div>
              </div>
              <div className="sub-card" style={{ padding: 8 }}>
                <div className="panel-hint">이전 → 현재 순자산</div>
                <div className="mono" style={{ fontSize: 15, fontWeight: 700 }}>
                  {diffReport.report.totalBeforeEx} → {diffReport.report.totalAfterEx} Ex
                </div>
              </div>
            </div>
            <div className="panel-hint">
              <TrendingUp size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              비교 대상: {diffReport.beforeSnap.labelKo} → {diffReport.afterSnap.labelKo} · 항등식 오차: {diffReport.report.identityResidualEx.toExponential(1)} Ex
            </div>
          </div>
        ) : (
          <div role="status" className="panel-hint">
            Vault에 스냅샷을 2개 이상 저장하거나 아래 직접 비교란에 두 시점의 목록을 입력하면 순자산 분해가 표시됩니다.
          </div>
        )}

        <details>
          <summary style={{ fontSize: 12, cursor: 'pointer', color: 'var(--text-secondary)' }}>
            저장 없이 두 텍스트 즉시 비교하기
          </summary>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginTop: 8 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
              이전 스냅샷 직접 입력
              <textarea
                className="input mono"
                style={{ minHeight: 64, fontSize: 11.5 }}
                value={manualBeforeText}
                onChange={(e) => setManualBeforeText(e.target.value)}
                placeholder={'Divine Orb x3\nExalted Orb x120'}
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
              현재 스냅샷 직접 입력
              <textarea
                className="input mono"
                style={{ minHeight: 64, fontSize: 11.5 }}
                value={manualAfterText}
                onChange={(e) => setManualAfterText(e.target.value)}
                placeholder={'Divine Orb x5\nExalted Orb x185'}
              />
            </label>
          </div>
        </details>

        <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 8 }}>
          <div style={{ fontSize: 12.5, fontWeight: 600 }}>
            <ArrowRightLeft size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            파우스투스 1~3홉 다중 환전 경로 탐색
          </div>
          <div className="panel-hint">{exchangeResult.sourceLabel}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
            <select className="select" value={fromCur} onChange={(e) => setFromCur(e.target.value)}>
              {currencyChoices.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <span>→</span>
            <select className="select" value={toCur} onChange={(e) => setToCur(e.target.value)}>
              {currencyChoices.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <input className="input" style={{ width: 84 }} aria-label="환전 수량" value={inputAmt} onChange={(e) => setInputAmt(e.target.value)} />
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              홉당 스프레드(%)
              <input className="input" type="number" min="0" max="25" step="0.5" style={{ width: 64 }} value={spreadPct} onChange={(e) => setSpreadPct(e.target.value)} />
            </label>
          </div>
          <textarea
            className="input mono"
            style={{ minHeight: 54, fontSize: 11 }}
            value={customEdgeText}
            onChange={(e) => setCustomEdgeText(e.target.value)}
            placeholder={'실제 파우스투스 호가를 직접 입력하면 중값 대신 실호가로 탐색합니다 (비우면 시세 중값 사용)\n예: Exalted Orb > Chaos Orb = 0.085 | 120G\nChaos Orb > Divine Orb = 0.145 | 750G'}
          />
          <div style={{ display: 'grid', gap: 4, fontSize: 12 }}>
            {exchangeResult.paths.length === 0 ? (
              <div className="panel-hint">선택한 화폐 쌍에 대한 환전 경로가 없습니다.</div>
            ) : (
              exchangeResult.paths.slice(0, 3).map((p, idx) => (
                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span>
                    <strong>#{idx + 1}</strong> {p.hops.join(' → ')}
                  </span>
                  <span className="mono">
                    수령 <strong>{p.outputAmount}</strong> {toCur}
                    {p.totalGoldFee > 0 ? ` · 골드 ${p.totalGoldFee.toLocaleString()}G` : ''}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
