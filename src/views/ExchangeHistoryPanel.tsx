import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { fetchExchangeHour, type ExchangeHour } from '../services/gggExchange';
import { isTauriRuntime } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';

interface ExchangeHistoryPanelProps {
  store: AppStore;
  leagueLabel: string;
}

const previousUtcHour = () => Math.floor(Date.now() / 3_600_000 - 1) * 3_600;
const number = (value: number, digits = 3) => value.toLocaleString('ko-KR', { maximumFractionDigits: digits });

function formatUtcHour(hour: number) {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(hour * 1_000));
}

function utcInputValue(hour: number) {
  return new Date(hour * 1_000).toISOString().slice(0, 16);
}

function browserUtcOffset() {
  const minutes = -new Date().getTimezoneOffset();
  const sign = minutes >= 0 ? '+' : '-';
  const absolute = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
}

export function ExchangeHistoryPanel({ store, leagueLabel }: ExchangeHistoryPanelProps) {
  const [hour, setHour] = useState(previousUtcHour);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState<ExchangeHour | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const requestEpoch = useRef(0);
  const league = store.selectedLeague;
  const desktop = isTauriRuntime();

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

  return (
    <section className="panel" aria-label="GGG 화폐 거래 시간별 이력">
      <div className="panel-header" style={{ padding: '10px 16px', alignItems: 'flex-start' }}>
        <div>
          <h2 className="panel-title">GGG 화폐 거래 시간별 이력</h2>
          <div className="panel-hint" style={{ marginTop: 3 }}>
            완료된 UTC 시간대만 조회 · 현재 브라우저 {browserUtcOffset()} · 리그 {leagueLabel}
          </div>
        </div>
        <span className={`tag ${applied?.league === league ? 'tag-jade' : 'tag-quiet'}`}>
          {applied?.league === league ? `${formatUtcHour(applied.hour)} UTC 제작 원가 적용 중` : '기존 시세 제공자 사용 중'}
        </span>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="quiet-toolbar" style={{ padding: 0 }}>
          <label className="calc-field" style={{ minWidth: 270 }}>
            완료된 거래 시간 (UTC)
            <input
              className="input num"
              type="datetime-local"
              step={3_600}
              max={utcInputValue(previousUtcHour())}
              aria-label="GGG 거래 이력 시간"
              value={utcInputValue(hour)}
              onChange={(event) => {
                const candidate = Date.parse(`${event.target.value}:00Z`) / 1_000;
                if (Number.isSafeInteger(candidate) && candidate > 0 && candidate % 3_600 === 0 && candidate <= previousUtcHour()) {
                  setHour(candidate);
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
            <button type="button" className="btn" disabled={!applied} onClick={() => store.setCraftExchange(null)}>
              기존 시세 제공자로 복원
            </button>
          </div>
        </div>

        {!desktop && (
          <div role="status" className="panel-hint">
            GGG 거래 이력은 데스크톱 앱에서 조회할 수 있습니다. 웹에서는 기존 시세 제공자를 계속 사용합니다.
          </div>
        )}
        {desktop && loading && <div role="status" className="panel-hint">{leagueLabel} · {formatUtcHour(hour)} UTC 거래 이력을 불러오고 있습니다…</div>}
        {error && (
          <div role="alert" style={{ color: '#f39595', fontSize: 12.5 }}>
            거래 이력을 불러오지 못했습니다. {applied?.league === league
              ? `적용 중인 ${formatUtcHour(applied.hour)} UTC 제작 원가를 유지합니다.`
              : '기존 시세 제공자를 유지합니다.'} · {error}
          </div>
        )}

        {loaded && !loading && (
          <>
            <div className="inline-summary">
              <span>리그 <strong className="gold">{leagueLabel}</strong></span>
              <span className="inline-dot" />
              <span><strong className="num">{formatUtcHour(loaded.hour)} UTC</strong></span>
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
      </div>
    </section>
  );
}
