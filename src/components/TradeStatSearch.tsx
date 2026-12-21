import { useEffect, useMemo, useState } from 'react';
import {
  loadTradeStatDictionary,
  searchTradeStats,
  type TradeStatDictionary,
  type TradeStatDictionaryEntry,
} from '../services/tradeStatDictionary';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { officialTradeSearchUrl } from '../engine/tradeEngine';

const GROUP_KO: Readonly<Record<string, string>> = {
  pseudo: '유사',
  explicit: '비고정',
  implicit: '고정',
  crafted: '제작된',
  fractured: '분열된',
  enchant: '인챈트',
  rune: '증강물',
  desecrated: '훼손된',
  sanctum: '성역',
  skill: '스킬',
};

function statTradeUrl(league: string, id: string, korean: boolean): string {
  return officialTradeSearchUrl(league, {
    query: {
      status: { option: 'online' },
      stats: [{ type: 'and', filters: [{ id, value: {}, disabled: false }] }],
    },
    sort: { price: 'asc' },
  }, korean);
}

export function tradeStatCoverageLabel(dictionary: TradeStatDictionary): string {
  const current = `글로벌 · 카카오 최신 ${dictionary.currentCount.toLocaleString()}개`;
  if (!dictionary.historicalAvailable) return `${current} · 레거시 사전 미사용`;
  return dictionary.legacyOnlyCount > 0
    ? `${current} · 레거시 ${dictionary.legacyOnlyCount.toLocaleString()}개`
    : current;
}

export function TradeStatSearchResults({
  entries,
  league,
}: {
  entries: readonly TradeStatDictionaryEntry[];
  league: string;
}) {
  const [openError, setOpenError] = useState<string | null>(null);

  const handleOpenTrade = async (url: string) => {
    setOpenError(null);
    const res = await openAllowedExternalUrl(url);
    if (!res.ok) {
      setOpenError(res.error ?? '거래소 페이지를 열지 못했습니다. 허용된 공식 거래소 주소인지 확인해 주세요.');
    }
  };

  return (
    <div className="flat-list" role="group" aria-label="거래 옵션 검색 결과">
      {openError && (
        <p className="a2ui-alert a2ui-alert-crimson" role="alert" style={{ margin: '0 0 8px', fontSize: 12.5 }}>
          {openError}
        </p>
      )}
      {entries.map((entry) => (
        <div className="flat-list-row" key={entry.id}>
          <div style={{ minWidth: 0 }}>
            <div className="cell-strong">{entry.textKo}</div>
            <div lang="en" style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{entry.textEn}</div>
            <span className="meta-chip">{GROUP_KO[entry.group] ?? entry.group}</span>{' '}
            <span className="meta-chip num">{entry.id}</span>
            {entry.legacyOnly ? <> <span className="meta-chip">레거시</span></> : null}
          </div>
          {entry.legacyOnly
            ? <span className="panel-hint" style={{ flexShrink: 0 }}>현재 검색 미지원</span>
            : (
              <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                <a
                  className="btn btn-sm"
                  href={statTradeUrl(league, entry.id, true)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.preventDefault();
                    void handleOpenTrade(statTradeUrl(league, entry.id, true));
                  }}
                >
                  카카오 검색
                </a>
                <a
                  className="btn btn-sm"
                  href={statTradeUrl(league, entry.id, false)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.preventDefault();
                    void handleOpenTrade(statTradeUrl(league, entry.id, false));
                  }}
                >
                  글로벌 검색
                </a>
              </div>
            )}
        </div>
      ))}
    </div>
  );
}

export function TradeStatSearch({ league }: { league: string }) {
  const [dictionary, setDictionary] = useState<TradeStatDictionary | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void loadTradeStatDictionary().then((entries) => {
      if (active) setDictionary(entries);
    }).catch(() => {
      if (active) setError(true);
    });
    return () => { active = false; };
  }, []);
  const results = useMemo(() => dictionary ? searchTradeStats(dictionary.entries, query) : [], [dictionary, query]);
  return (
    <section className="panel" aria-label="공식 거래소 옵션 사전 검색">
      <div className="panel-header">
        <h2 className="panel-title">공식 거래 옵션 검색</h2>
        <span className="panel-hint">{dictionary ? tradeStatCoverageLabel(dictionary) : error ? '' : '사전 불러오는 중'}</span>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <input
          className="input"
          aria-label="거래 옵션 검색"
          placeholder="한글·영문 옵션, 수치 범위 또는 stat ID"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {error ? <p role="alert">거래 옵션 사전을 불러오지 못했습니다.</p>
          : dictionary && query.trim() && results.length === 0 ? <p role="status">일치하는 공식 거래 옵션이 없습니다.</p>
            : <TradeStatSearchResults entries={results} league={league} />}
      </div>
    </section>
  );
}
