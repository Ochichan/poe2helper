import { useMemo, useState } from 'react';
import {
  addStashSnapshot,
  compareManualExchangeRoutes,
  createStashSnapshot,
  parseStashSnapshotText,
  parseManualExchangeRates,
  settleManualTradeRequest,
  summarizeManualTrades,
  upsertManualTradeRequest,
  valueStashSnapshot,
  type ManualTradeRequest,
  type StashSnapshot,
} from '../engine/tradeLedgerEngine';
import type { AppStore } from '../store/useAppStore';

const STORAGE_KEY = 'wraeclast-ledger.stash-ledger.v1';

interface SavedLedger {
  snapshots: StashSnapshot[];
  requests: ManualTradeRequest[];
}

function readLedger(): SavedLedger {
  try {
    if (typeof window === 'undefined') return { snapshots: [], requests: [] };
    const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<SavedLedger>;
    return {
      snapshots: Array.isArray(value.snapshots) ? value.snapshots : [],
      requests: Array.isArray(value.requests) ? value.requests : [],
    };
  } catch {
    return { snapshots: [], requests: [] };
  }
}

function saveLedger(value: SavedLedger) {
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // The panel remains usable for the current session when browser storage is unavailable/full.
  }
}

const key = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-');
const ex = (value: number) => value.toLocaleString('ko-KR', { maximumFractionDigits: 3 });

export function EconomySnapshotPanel({ store }: { store: AppStore }) {
  const [ledger, setLedger] = useState<SavedLedger>(readLedger);
  const [tabName, setTabName] = useState('판매 보관함');
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const [requestKey, setRequestKey] = useState('');
  const [requestItem, setRequestItem] = useState('');
  const [requestTotal, setRequestTotal] = useState('');
  const [requestDirection, setRequestDirection] = useState<'sale' | 'purchase'>('sale');
  const [exchangeAmount, setExchangeAmount] = useState('1');
  const [exchangeFrom, setExchangeFrom] = useState('divine');
  const [exchangeTo, setExchangeTo] = useState('chaos');
  const [exchangeMaxHops, setExchangeMaxHops] = useState(3);
  const [exchangeRatesText, setExchangeRatesText] = useState('divine > exalted = 120\nchaos > exalted = 0.1');

  const update = (next: SavedLedger) => {
    setLedger(next);
    saveLedger(next);
  };
  const currentPrices = useMemo(() => {
    const prices: Record<string, number> = {};
    if (store.marketRates.league !== store.selectedLeague || !store.marketRates.isLive) return prices;
    for (const item of store.marketRates.items) {
      prices[key(item.id)] = item.priceEx;
      prices[key(item.nameKo)] = item.priceEx;
      if (item.nameEn) prices[key(item.nameEn)] = item.priceEx;
    }
    return prices;
  }, [store.marketRates, store.selectedLeague]);
  const snapshots = ledger.snapshots.filter((snapshot) => snapshot.league === store.selectedLeague);
  const latest = snapshots.at(-1) ?? null;
  const valuation = latest ? valueStashSnapshot(latest, currentPrices) : null;
  const realized = summarizeManualTrades(ledger.requests);
  const parsedExchangeRates = useMemo(() => parseManualExchangeRates(exchangeRatesText), [exchangeRatesText]);
  const exchangeRoutes = useMemo(
    () =>
      compareManualExchangeRoutes({
        amount: Number(exchangeAmount),
        from: exchangeFrom,
        to: exchangeTo,
        rates: parsedExchangeRates.rates,
        maxHops: exchangeMaxHops,
      }),
    [exchangeAmount, exchangeFrom, exchangeMaxHops, exchangeTo, parsedExchangeRates.rates],
  );

  const addSnapshot = () => {
    try {
      const snapshot = createStashSnapshot({
        tabName,
        league: store.selectedLeague,
        lines: parseStashSnapshotText(text),
      });
      const result = addStashSnapshot(ledger.snapshots, snapshot);
      if (!result.added) {
        setMessage('같은 리그·탭·품목·수량·단가의 스냅샷이 이미 있어 중복 저장하지 않았습니다.');
        return;
      }
      update({ ...ledger, snapshots: result.snapshots });
      setText('');
      setMessage(`${snapshot.lines.length}개 품목 스냅샷을 이 기기에 저장했습니다.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const addRequest = () => {
    const total = requestTotal.trim() === '' ? null : Number(requestTotal);
    if (!requestKey.trim() || !requestItem.trim() || (total !== null && (!Number.isFinite(total) || total < 0))) {
      setMessage('요청 식별자와 품목을 입력하고, 총액은 비우거나 0 이상의 Ex로 입력하세요.');
      return;
    }
    const normalizedRequestKey = `${store.selectedLeague}\u0000${requestKey.trim()}`;
    const request: ManualTradeRequest = {
      id: `request-${Date.now().toString(36)}`,
      requestKey: normalizedRequestKey,
      direction: requestDirection,
      itemName: requestItem.trim(),
      quantity: null,
      totalEx: total,
      status: 'requested',
      requestedAt: new Date().toISOString(),
      snapshotId: latest?.id,
    };
    const result = upsertManualTradeRequest(ledger.requests, request);
    if (!result.added) {
      setMessage('같은 거래 요청 식별자가 이미 있어 중복 등록하지 않았습니다.');
      return;
    }
    update({ ...ledger, requests: result.requests });
    setRequestKey('');
    setRequestItem('');
    setRequestTotal('');
    setMessage('거래 요청으로 기록했습니다. 완료를 직접 확정하기 전에는 실현 손익에 포함되지 않습니다.');
  };

  return (
    <section className="panel" aria-label="수동 보관함 가치와 거래 확정 장부">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 className="panel-title">수동 보관함 스냅샷 · 거래 완료 대조</h2>
          <span className="panel-hint">
            붙여넣기와 완료 확정은 사용자 동작으로만 수행 · 판매자 원문은 저장하지 않음 · 이 기기에 자동 저장
          </span>
        </div>
        <span className="tag tag-quiet">{store.selectedLeague}</span>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="equal-split">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <label className="calc-field">
              보관함 탭 이름
              <input className="input" value={tabName} onChange={(event) => setTabName(event.target.value)} />
            </label>
            <label className="calc-field">
              품목 목록
              <textarea
                className="textarea mono"
                rows={5}
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={'한 줄 형식: 품목명 | 수량 | 개당 Ex\n신성한 오브 | 2 | 120\n미확인 고유 장비 | 1 |'}
              />
            </label>
            <button type="button" className="btn btn-primary" onClick={addSnapshot}>
              현재 탭 스냅샷 저장
            </button>
          </div>
          <div>
            <div className="metric-strip" style={{ gridTemplateColumns: '1fr 1fr', borderRadius: 6 }}>
              <div className="metric-cell">
                <span className="kpi-label">최근 보유 평가액</span>
                <strong className="kpi-value num">{valuation ? `${ex(valuation.valuedEx)} Ex` : '—'}</strong>
                <span className="kpi-meta">
                  {latest ? `${latest.tabName} · ${latest.lines.length}개 품목` : '저장된 탭 없음'}
                </span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">평가 불가</span>
                <strong className="kpi-value num">{valuation?.unknownLineCount ?? 0}개</strong>
                <span className="kpi-meta">수량·당시 직접 단가·현재 실시간 시세 중 하나가 없음</span>
              </div>
            </div>
            {valuation?.unknownItems.length ? (
              <p className="panel-hint">평가 불가: {valuation.unknownItems.join(', ')}</p>
            ) : null}
            <p className="panel-hint">
              직접 적은 단가는 스냅샷 당시 평가에 고정됩니다. 비워 둔 단가는 같은 리그의 현재 실시간 시세로 별도
              재평가하며, 실제 판매액으로 간주하지 않습니다.
            </p>
          </div>
        </div>

        <details>
          <summary>수동 환율 · 여러 교환 경로 비교</summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 9 }}>
            <div className="quiet-toolbar" style={{ padding: 0 }}>
              <label className="calc-field">
                보유 수량
                <input
                  className="input num"
                  type="number"
                  min={0.000001}
                  value={exchangeAmount}
                  onChange={(event) => setExchangeAmount(event.target.value)}
                />
              </label>
              <label className="calc-field">
                보유 화폐
                <input
                  className="input mono"
                  value={exchangeFrom}
                  onChange={(event) => setExchangeFrom(event.target.value)}
                />
              </label>
              <label className="calc-field">
                받을 화폐
                <input
                  className="input mono"
                  value={exchangeTo}
                  onChange={(event) => setExchangeTo(event.target.value)}
                />
              </label>
              <label className="calc-field">
                최대 교환 단계
                <input
                  className="input num"
                  type="number"
                  min={1}
                  max={4}
                  value={exchangeMaxHops}
                  onChange={(event) =>
                    setExchangeMaxHops(Math.max(1, Math.min(4, Math.trunc(event.target.valueAsNumber || 1))))
                  }
                />
              </label>
            </div>
            <label className="calc-field">
              직접 입력 환율
              <textarea
                className="textarea mono"
                rows={5}
                aria-label="직접 입력 환율"
                value={exchangeRatesText}
                onChange={(event) => setExchangeRatesText(event.target.value)}
                placeholder={
                  '한 줄 형식: 보유 화폐 > 받을 화폐 = 1개당 받을 수량\ndivine > exalted = 120\nchaos > exalted = 0.1'
                }
              />
            </label>
            <div className="craft-actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={!store.marketRates.isLive}
                onClick={() => {
                  const rows = store.marketRates.items
                    .filter((item) => item.priceEx > 0 && key(item.id) !== 'exalted')
                    .slice(0, 30)
                    .map((item) => `${key(item.id)} > exalted = ${item.priceEx}`);
                  setExchangeRatesText(rows.join('\n'));
                }}
              >
                현재 {store.selectedLeague} 시세를 입력란에 복사
              </button>
              <span className="panel-hint">
                역방향 환율은 자동으로 역수 계산합니다. 화폐를 재방문하는 순환은 제외합니다.
              </span>
            </div>
            {parsedExchangeRates.errors.length > 0 && (
              <ul className="panel-hint" role="alert">
                {parsedExchangeRates.errors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            )}
            {exchangeRoutes.length ? (
              <div className="table-x-scroll">
                <table className="data-table compact" aria-label="수동 환율 교환 경로 비교">
                  <thead>
                    <tr>
                      <th>순위</th>
                      <th>경로</th>
                      <th className="right">받을 수량</th>
                      <th className="right">유효 비율</th>
                    </tr>
                  </thead>
                  <tbody>
                    {exchangeRoutes.map((route, index) => (
                      <tr key={route.labels.join('|')}>
                        <td>
                          {index + 1}
                          {index === 0 && <span className="tag tag-jade">최대</span>}
                        </td>
                        <td>
                          {route.currencies.join(' → ')}
                          <small style={{ display: 'block' }}>{route.labels.join(' · ')}</small>
                        </td>
                        <td className="right num">
                          {ex(route.outputAmount)} {exchangeTo.trim()}
                        </td>
                        <td className="right num">× {ex(route.effectiveRate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="panel-hint" role="status">
                입력한 환율 안에서 도달 가능한 교환 경로가 없습니다. 미상 환율은 0으로 대체하지 않습니다.
              </p>
            )}
          </div>
        </details>

        <div className="quiet-toolbar" style={{ padding: 0 }}>
          <select
            className="select"
            aria-label="거래 요청 구분"
            value={requestDirection}
            onChange={(event) => setRequestDirection(event.target.value as 'sale' | 'purchase')}
          >
            <option value="sale">판매 요청</option>
            <option value="purchase">구매 요청</option>
          </select>
          <input
            className="input"
            aria-label="거래 요청 식별자"
            placeholder="요청 ID (중복 방지용)"
            value={requestKey}
            onChange={(event) => setRequestKey(event.target.value)}
          />
          <input
            className="input"
            aria-label="거래 요청 품목"
            placeholder="품목"
            value={requestItem}
            onChange={(event) => setRequestItem(event.target.value)}
          />
          <input
            className="input num"
            type="number"
            min={0}
            aria-label="거래 요청 총 Ex"
            placeholder="총 Ex (미상 가능)"
            value={requestTotal}
            onChange={(event) => setRequestTotal(event.target.value)}
          />
          <button type="button" className="btn" onClick={addRequest}>
            요청 기록
          </button>
        </div>
        <div className="inline-summary">
          <span>
            실현 판매 <strong className="jade num">+{ex(realized.completedSalesEx)} Ex</strong>
          </span>
          <span className="inline-dot" />
          <span>
            실현 구매 <strong className="crimson num">-{ex(realized.completedPurchasesEx)} Ex</strong>
          </span>
          <span className="inline-dot" />
          <span>
            실현 순손익{' '}
            <strong className="num">
              {realized.realizedProfitEx >= 0 ? '+' : ''}
              {ex(realized.realizedProfitEx)} Ex
            </strong>
          </span>
          <span className="inline-dot" />
          <span>
            미확정 {realized.pendingCount}건 · 취소 {realized.cancelledCount}건
          </span>
        </div>
        {ledger.requests.length > 0 && (
          <div className="table-x-scroll">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>요청 시각</th>
                  <th>구분</th>
                  <th>품목</th>
                  <th className="right">총액</th>
                  <th>상태 / 직접 확정</th>
                </tr>
              </thead>
              <tbody>
                {[...ledger.requests].reverse().map((request) => (
                  <tr key={request.id}>
                    <td className="num nowrap">{new Date(request.requestedAt).toLocaleString('ko-KR')}</td>
                    <td>{request.direction === 'sale' ? '판매' : '구매'}</td>
                    <td>{request.itemName}</td>
                    <td className="right num">
                      {request.totalEx === null ? '미상' : `${ex(request.totalEx)} Ex`}
                    </td>
                    <td>
                      {request.status === 'requested' ? (
                        <span style={{ display: 'inline-flex', gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-jade-outline"
                            onClick={() =>
                              update({
                                ...ledger,
                                requests: settleManualTradeRequest(ledger.requests, request.id, 'completed'),
                              })
                            }
                          >
                            거래 완료
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              update({
                                ...ledger,
                                requests: settleManualTradeRequest(ledger.requests, request.id, 'cancelled'),
                              })
                            }
                          >
                            취소
                          </button>
                        </span>
                      ) : (
                        <span className={`tag ${request.status === 'completed' ? 'tag-jade' : 'tag-quiet'}`}>
                          {request.status === 'completed' ? '완료 확정' : '취소됨'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {message && (
          <div role="status" className="panel-hint">
            {message}
          </div>
        )}
      </div>
    </section>
  );
}
