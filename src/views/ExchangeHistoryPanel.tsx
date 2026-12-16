import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { fetchExchangeHour, type ExchangeHour } from '../services/gggExchange';
import {
  exchangeHourHistoryPoints,
  fetchServerArchivedItems,
  fetchServerMarketHistory,
  marketPayloadHistoryPoints,
  mergeMarketHistory,
  persistMarketHistory,
  persistMarketHistoryAsync,
  readMarketHistory,
  readMarketHistoryAsync,
  selectMarketHistory,
  type MarketHistoryPoint,
  type MarketHistoryWindow,
  type ServerArchivedItemEntry,
} from '../services/marketHistory';
import { isTauriRuntime } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { MarketHistoryChart } from '../components/MarketHistoryChart';

interface ExchangeHistoryPanelProps {
  store: AppStore;
  leagueLabel: string;
}

const previousUtcHour = () => Math.floor(Date.now() / 3_600_000 - 1) * 3_600;
const number = (value: number, digits = 3) => value.toLocaleString('ko-KR', { maximumFractionDigits: digits });

function formatLocalHour(hour: number) {
  return new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(hour * 1_000));
}

function localInputValue(hour: number) {
  const d = new Date(hour * 1_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
}

function browserUtcOffset() {
  const minutes = -new Date().getTimezoneOffset();
  const sign = minutes >= 0 ? '+' : '-';
  const absolute = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
}

const DEFAULT_LOCAL_SERVER_RE = /^https?:\/\/(127\.0\.0\.1|localhost):8787\/?$/i;

function isUnconfiguredDefaultLocalServer(serverUrl: string | undefined): boolean {
  if (!serverUrl) return true;
  if (typeof window === 'undefined') return false;
  const clean = serverUrl.trim().replace(/\/+$/, '');
  if (!clean) return true;
  if (!DEFAULT_LOCAL_SERVER_RE.test(clean)) return false;
  const origin = window.location.origin.replace(/\/+$/, '');
  if (origin === clean) return false;
  try {
    if (window.localStorage.getItem('wraeclast_server_url')) return false;
  } catch {
    // Restricted storage -> treat as unconfigured default
  }
  return true;
}

export function ExchangeHistoryPanel({ store, leagueLabel }: ExchangeHistoryPanelProps) {
  const [hour, setHour] = useState(previousUtcHour);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState<ExchangeHour | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<MarketHistoryPoint[]>(() => readMarketHistory());
  const [historyItemId, setHistoryItemId] = useState('');
  const [historyWindow, setHistoryWindow] = useState<MarketHistoryWindow>('7d');
  const [serverArchivedItems, setServerArchivedItems] = useState<ServerArchivedItemEntry[]>([]);
  const [serverArchiveCount, setServerArchiveCount] = useState(0);
  const [serverSyncSeq, setServerSyncSeq] = useState(0);
  const requestEpoch = useRef(0);
  const league = store.selectedLeague;
  const desktop = isTauriRuntime();
  const archiveServerUrl = store.serverUrl;
  const canAutoArchiveFetch = Boolean(
    archiveServerUrl && (desktop || store.squadToken || !isUnconfiguredDefaultLocalServer(archiveServerUrl)),
  );

  useEffect(() => {
    let active = true;
    void readMarketHistoryAsync().then((rows) => {
      if (active && rows.length > 0) {
        setHistory((prev) => mergeMarketHistory(prev, rows));
      }
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  // Load server-archived item index from GET /api/market/history when a squad/self-host server is available.
  useEffect(() => {
    setServerArchivedItems([]);
    setServerArchiveCount(0);
    setServerSyncError('');
    if (!archiveServerUrl || (!canAutoArchiveFetch && serverSyncSeq === 0)) return;
    let active = true;
    void fetchServerArchivedItems(archiveServerUrl, league)
      .then((items) => {
        if (active) setServerArchivedItems(items);
      })
      .catch(() => {
        if (active) setServerArchivedItems([]);
      });
    return () => { active = false; };
  }, [archiveServerUrl, league, serverSyncSeq, canAutoArchiveFetch]);

  const [serverSyncing, setServerSyncing] = useState(false);
  const [serverSyncError, setServerSyncError] = useState('');
  const [hourNotice, setHourNotice] = useState('');

  useEffect(() => {
    if (store.marketRates.league !== league) return;
    let active = true;
    const additions = marketPayloadHistoryPoints(store.marketRates);
    const next = persistMarketHistory(additions);
    setHistory((prev) => mergeMarketHistory(prev, next));
    void persistMarketHistoryAsync(additions)
      .then((rows) => {
        if (active) setHistory((prev) => mergeMarketHistory(prev, rows));
      })
      .catch(() => {});
    return () => { active = false; };
  }, [league, store.marketRates]);

  useEffect(() => {
    if (!desktop) {
      setLoading(false);
      setError('');
      setLoaded(null);
      return;
    }
    const epoch = ++requestEpoch.current;
    setLoading(true);
    setError('');
    setLoaded(null);
    void fetchExchangeHour(league, hour)
      .then((snapshot) => {
        if (requestEpoch.current !== epoch) return;
        if (snapshot.league !== league || snapshot.hour !== hour) {
          throw new Error('요청한 리그·시간과 다른 거래 이력이 반환되었습니다.');
        }
        setLoaded(snapshot);
        const additions = exchangeHourHistoryPoints(snapshot);
        const mergedLocal = persistMarketHistory(additions);
        setHistory((prev) => mergeMarketHistory(prev, mergedLocal));
        void persistMarketHistoryAsync(additions)
          .then((rows) => {
            if (requestEpoch.current === epoch) {
              setHistory((prev) => mergeMarketHistory(prev, rows));
            }
          })
          .catch(() => {});
      })
      .catch((reason: unknown) => {
        if (requestEpoch.current !== epoch) return;
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (requestEpoch.current === epoch) setLoading(false);
      });
    return () => {
      if (requestEpoch.current === epoch) requestEpoch.current += 1;
    };
  }, [desktop, league, hour, retry]);

  const quotes = useMemo(() => {
    if (!loaded) return [];
    const terms = query.trim().toLowerCase().split(/\s+/);
    return Object.entries(loaded.markets)
      .filter(([, quote]) => {
        const label = `${quote.nameKo ?? ''} ${quote.nameEn}`.toLowerCase();
        return terms.every(term => label.includes(term));
      })
      .sort(([, left], [, right]) => right.exVolume - left.exVolume || right.volume - left.volume);
  }, [loaded, query]);

  const applied = store.craftExchange;
  const loadedIsApplied = Boolean(loaded && applied && loaded.league === applied.league && loaded.hour === applied.hour);
  const craftCount = loaded ? Object.keys(loaded.quotes).length : 0;
  const canApply = Boolean(loaded && loaded.league === league && loaded.hour === hour && craftCount > 0 && !loading);
  const historyItems = useMemo(() => {
    const byId = new Map<string, MarketHistoryPoint>();
    for (const point of history) if (point.league === league) byId.set(point.itemId, point);
    for (const entry of serverArchivedItems) {
      if (!byId.has(entry.itemId)) {
        byId.set(entry.itemId, {
          itemId: entry.itemId,
          nameEn: entry.itemName,
          nameKo: /[가-힣]/.test(entry.itemName) ? entry.itemName : undefined,
          league,
          quoteCurrency: 'exalted',
          provider: '서버 SQLite 아카이브',
          observedAt: new Date(0).toISOString(),
          priceEx: 1,
          volume: null,
          kind: 'provider-current',
          usableForCraftCost: true,
        });
      }
    }
    return [...byId.values()].sort((a, b) => (a.nameKo ?? a.nameEn).localeCompare(b.nameKo ?? b.nameEn, 'ko'));
  }, [history, league, serverArchivedItems]);
  const activeHistoryItemId = historyItems.some((item) => item.itemId === historyItemId)
    ? historyItemId
    : (historyItems[0]?.itemId ?? '');

  // Merge long-term hourly history from GET /api/market/history for the selected item & window.
  useEffect(() => {
    if (!archiveServerUrl || !activeHistoryItemId || (!canAutoArchiveFetch && serverSyncSeq === 0)) return;
    let active = true;
    setServerSyncing(true);
    setServerSyncError('');
    const days = historyWindow === '24h' ? 2 : historyWindow === '7d' ? 7 : historyWindow === '30d' ? 30 : 180;
    void fetchServerMarketHistory(archiveServerUrl, league, activeHistoryItemId, days)
      .then((points) => {
        if (!active) return;
        setServerArchiveCount(points.length);
        if (points.length > 0) {
          setHistory((prev) => mergeMarketHistory(prev, points));
        }
      })
      .catch(() => {
        if (active) {
          setServerArchiveCount(0);
          setServerSyncError('서버 시세 이력을 불러오지 못했습니다. 서버 연결을 확인해 주세요.');
        }
      })
      .finally(() => {
        if (active) setServerSyncing(false);
      });
    return () => { active = false; };
  }, [archiveServerUrl, league, activeHistoryItemId, historyWindow, serverSyncSeq]);
  const historySeries = useMemo(() => selectMarketHistory(history, {
    league,
    itemId: activeHistoryItemId,
    window: historyWindow,
  }), [activeHistoryItemId, history, historyWindow, league]);
  const historyFirst = historySeries[0];
  const historyLast = historySeries.at(-1);
  const historyChange = historyFirst && historyLast && historyFirst.priceEx > 0
    ? ((historyLast.priceEx - historyFirst.priceEx) / historyFirst.priceEx) * 100
    : null;

  return (
    <section className="panel" aria-label="GGG 화폐 거래 시간별 이력">
      <div className="panel-header" style={{ padding: '10px 16px', alignItems: 'flex-start' }}>
        <div>
          <h2 className="panel-title">화폐 시세 시간별 이력</h2>
          <div className="panel-hint" style={{ marginTop: 3 }}>
            내 컴퓨터 시간 기준 ({browserUtcOffset()}) · 리그 {leagueLabel}
          </div>
        </div>
        <span className={`tag ${applied?.league === league ? 'tag-jade' : 'tag-quiet'}`}>
          {applied?.league === league ? `${formatLocalHour(applied.hour)} 제작 원가 적용 중` : '기본 실시간 시세 사용 중'}
        </span>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="quiet-toolbar" style={{ padding: 0 }}>
          <label className="calc-field" style={{ minWidth: 270 }}>
            조회 시간 (정시 단위)
            <input
              className="input num"
              type="datetime-local"
              step={3_600}
              disabled={!desktop}
              title={!desktop ? 'GGG 시간별 거래 이력은 데스크톱 앱에서 조회할 수 있습니다.' : undefined}
              max={localInputValue(previousUtcHour())}
              aria-label="거래 이력 시간"
              value={localInputValue(hour)}
              onChange={(event) => {
                const parsedMs = Date.parse(event.target.value);
                if (!Number.isFinite(parsedMs)) return;
                const snapped = Math.floor(parsedMs / 3_600_000) * 3_600;
                const latestHour = previousUtcHour();
                if (snapped > latestHour) {
                  setHourNotice(`아직 마감되지 않은 시간대입니다. 최근 완료된 정시(${formatLocalHour(latestHour)}) 이전만 조회할 수 있습니다.`);
                  return;
                }
                if (snapped > 0) {
                  setHourNotice('');
                  setHour(snapped);
                }
              }}
            />
          </label>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn" disabled={!desktop || loading} onClick={() => setRetry((value) => value + 1)}>
              <RefreshCw size={13} className={loading ? 'spin' : undefined} />
              {loading ? '불러오는 중' : '다시 불러오기'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!desktop || !canApply || loadedIsApplied}
              onClick={() => {
                if (loaded && canApply) store.setCraftExchange(loaded);
              }}
            >
              {loadedIsApplied ? '제작 원가에 적용됨' : '이 시간대를 제작 원가에 적용'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={!applied || applied.league !== league}
              title={
                applied && applied.league !== league
                  ? `현재 적용된 시간별 시세는 다른 리그(${applied.league}) 기준입니다.`
                  : !applied
                    ? '현재 기본 실시간 시세를 사용 중입니다.'
                    : undefined
              }
              onClick={() => store.setCraftExchange(null)}
            >
              기존 시세 제공자로 복원
            </button>
          </div>
        </div>

        {hourNotice && (
          <div role="status" className="panel-hint" style={{ color: 'var(--gold)' }}>
            {hourNotice}
          </div>
        )}
        {!desktop && (
          <div role="status" className="panel-hint">
            GGG 거래 이력은 데스크톱 앱에서 조회할 수 있습니다. 웹에서는 기존 시세 제공자를 계속 사용합니다.
          </div>
        )}
        {desktop && loading && <div role="status" className="panel-hint">{leagueLabel} · {formatLocalHour(hour)} 거래 이력을 불러오고 있습니다…</div>}
        {error && (
          <div role="alert" style={{ color: '#f39595', fontSize: 12.5 }}>
            거래 이력을 불러오지 못했습니다. {applied?.league === league
              ? `적용 중인 ${formatLocalHour(applied.hour)} 제작 원가를 유지합니다.`
              : '기본 시세를 유지합니다.'} · {error}
          </div>
        )}

        {loaded && !loading && (
          <>
            <div className="inline-summary">
              <span>리그 <strong className="gold">{leagueLabel}</strong></span>
              <span className="inline-dot" />
              <span><strong className="num">{formatLocalHour(loaded.hour)}</strong></span>
              <span className="inline-dot" />
              <span>직접 거래 <strong className="num">{Object.keys(loaded.markets).length}종</strong> · 제작 원가 대상 {craftCount}종</span>
            </div>
            <input type="search" className="input" aria-label="거래 이력 품목 검색"
              placeholder="품목명 검색 · 한글 또는 영문" value={query} onChange={event => setQuery(event.target.value)} />
            {quotes.length > 0 ? (
              <div style={{ overflow: 'auto', maxHeight: '28rem' }}>
                <table className="data-table compact" aria-label="GGG 시간별 화폐 직접 환산">
                  <thead>
                    <tr>
                      <th>품목</th>
                      <th className="right">가중 평균</th>
                      <th className="right">최저–최고</th>
                      <th className="right">거래량</th>
                      <th className="right">엑잘 거래량</th>
                    </tr>
                  </thead>
                  <tbody>
                    {quotes.map(([id, quote]) => (
                      <tr key={id}>
                        <td className="cell-strong">
                          {quote.nameKo && <div>{quote.nameKo}</div>}
                          <span lang="en">{quote.nameEn}</span>{' '}
                          {Object.hasOwn(loaded.quotes, quote.nameEn) && <span className="tag">제작 원가</span>}
                        </td>
                        <td className="right num nowrap">{number(quote.priceEx)} 엑잘 / 1개</td>
                        <td className="right num nowrap">
                          {quote.minEx === null || quote.maxEx === null ? '범위 미확인' : `${number(quote.minEx)}–${number(quote.maxEx)} 엑잘`}
                        </td>
                        <td className="right num">{number(quote.volume, 0)}</td>
                        <td className="right num">{number(quote.exVolume)} 엑잘</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="panel-hint" role="status">{query.trim() ? '검색과 일치하는 거래 품목이 없습니다.' : '이 시간대에 확인된 엑잘티드 오브 직접 거래가 없습니다.'}</div>
            )}
          </>
        )}

        <section aria-label="로컬 가격 이력" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="panel-header" style={{ padding: 0 }}>
            <div>
              <h3 className="panel-title">가격 추이 기록 (내 PC · 서버 이력)</h3>
              <span className="panel-hint">
                기기에 누적된 시세 기록과 연결된 서버의 장기 시세 이력을 자동 병합합니다 (관측값 기준)
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              {serverArchiveCount > 0 && (
                <span className="tag tag-jade">서버 이력 {serverArchiveCount}건 병합</span>
              )}
              <button
                type="button"
                className="btn btn-sm"
                disabled={!archiveServerUrl || serverSyncing}
                title={!archiveServerUrl ? '서버 주소가 연결되지 않았습니다.' : '서버 장기 시세 이력 새로고침'}
                onClick={() => setServerSyncSeq((v) => v + 1)}
              >
                <RefreshCw size={12} className={serverSyncing ? 'spin' : undefined} /> {serverSyncing ? '동기화 중…' : '서버 이력 동기화'}
              </button>
              <span className="tag tag-quiet">{history.filter((point) => point.league === league).length.toLocaleString()}개 관측</span>
            </div>
          </div>
          {serverSyncError && <div role="alert" className="panel-hint" style={{ color: '#f08080' }}>{serverSyncError}</div>}
          <div className="quiet-toolbar" style={{ padding: 0 }}>
            <select className="select" aria-label="가격 이력 품목" value={activeHistoryItemId}
              onChange={(event) => setHistoryItemId(event.target.value)}>
              {historyItems.length === 0 && <option value="">아직 저장된 관측 없음</option>}
              {historyItems.map((item) => <option key={item.itemId} value={item.itemId}>
                {item.nameKo && item.nameKo !== item.nameEn ? `${item.nameKo} (${item.nameEn})` : (item.nameKo ?? item.nameEn)}
              </option>)}
            </select>
            <div className="underline-tabs" role="tablist" aria-label="가격 이력 기간">
              {(['24h', '7d', '30d', 'all'] as const).map((window) => <button key={window} type="button"
                role="tab" aria-selected={historyWindow === window}
                className={`underline-tab ${historyWindow === window ? 'active' : ''}`}
                onClick={() => setHistoryWindow(window)}>{window === 'all' ? '전체' : window}</button>)}
            </div>
          </div>
          {historySeries.length === 0 ? <div role="status" className="panel-hint">
            선택한 기간에 저장된 관측이 없습니다. 시세 갱신 또는 완료된 GGG 시간대 조회 후 이 기기에서부터 누적합니다.
          </div> : <>
            <div className="metric-strip" style={{ borderRadius: 6 }}>
              <div className="metric-cell"><span className="kpi-label">첫 관측</span>
                <strong className="kpi-value num">{number(historyFirst!.priceEx)} 엑잘</strong>
                <span className="kpi-meta">{new Date(historyFirst!.observedAt).toLocaleString('ko-KR')}</span></div>
              <div className="metric-cell"><span className="kpi-label">최근 관측</span>
                <strong className="kpi-value num">{number(historyLast!.priceEx)} 엑잘</strong>
                <span className="kpi-meta">{historyLast!.provider}</span></div>
              <div className="metric-cell"><span className="kpi-label">기간 변화</span>
                {historySeries.length < 2 ? (
                  <strong className="kpi-value" style={{ fontSize: 14, color: 'var(--text-secondary)' }}>
                    관측 1건 (변화 비교 대기)
                  </strong>
                ) : (
                  <strong className={`kpi-value num ${(historyChange ?? 0) >= 0 ? 'jade' : 'crimson'}`}>
                    {historyChange === null ? '—' : `${historyChange >= 0 ? '+' : ''}${number(historyChange, 1)}%`}
                  </strong>
                )}
                <span className="kpi-meta">{historySeries.length}개 관측 · 실제 체결가 아님</span></div>
            </div>
            <MarketHistoryChart series={historySeries} />
            <div style={{ overflow: 'auto', maxHeight: 220 }}><table className="data-table compact">
              <thead><tr><th>관측 시각 (내 시간)</th><th>제공자</th><th className="right">엑잘 / 1개</th><th className="right">거래량</th><th>원가 사용</th></tr></thead>
              <tbody>{[...historySeries].reverse().map((point) => <tr key={`${point.provider}-${point.observedAt}`}>
                <td className="num nowrap" title={`UTC: ${point.observedAt}`}>{new Date(point.observedAt).toLocaleString('ko-KR')}</td><td>{point.provider}</td>
                <td className="right num">{number(point.priceEx)}</td><td className="right num">{point.volume === null ? '미상' : number(point.volume, 0)}</td>
                <td><span className={`tag ${point.usableForCraftCost ? 'tag-jade' : 'tag-quiet'}`}>{point.usableForCraftCost ? '가능' : '참고만'}</span></td>
              </tr>)}</tbody>
            </table></div>
          </>}
        </section>
      </div>
    </section>
  );
}
