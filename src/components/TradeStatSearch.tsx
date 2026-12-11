import { useEffect, useMemo, useState } from 'react';
import {
  loadTradeStatDictionary,
  searchTradeStats,
  type TradeStatDictionaryEntry,
} from '../services/tradeStatDictionary';
import { officialTradeSearchUrl } from '../engine/tradeEngine';

const GROUP_KO: Readonly<Record<string, string>> = {
  explicit: '비고정',
  implicit: '고정',
  crafted: '제작',
  fractured: '분열',
  enchant: '인챈트',
  rune: '룬',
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

export function TradeStatSearchResults({
  entries,
  league,
}: {
  entries: readonly TradeStatDictionaryEntry[];
  league: string;
}) {
  return (
    <div className="flat-list" aria-label="거래 옵션 검색 결과">
      {entries.map((entry) => (
        <div className="flat-list-row" key={entry.id}>
          <div style={{ minWidth: 0 }}>
            <div className="cell-strong">{entry.textKo}</div>
            <div lang="en" style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{entry.textEn}</div>
            <span className="meta-chip">{GROUP_KO[entry.group] ?? entry.group}</span>{' '}
            <span className="meta-chip num">{entry.id}</span>
          </div>
          <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
            <a className="btn btn-sm" href={statTradeUrl(league, entry.id, true)} target="_blank" rel="noreferrer">카카오 검색</a>
            <a className="btn btn-sm" href={statTradeUrl(league, entry.id, false)} target="_blank" rel="noreferrer">Global</a>
          </div>
        </div>
      ))}
    </div>
  );
}

export function TradeStatSearch({ league }: { league: string }) {
  const [dictionary, setDictionary] = useState<readonly TradeStatDictionaryEntry[]>([]);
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
  const results = useMemo(() => searchTradeStats(dictionary, query), [dictionary, query]);
  return (
    <section className="panel" aria-label="공식 Trade2 옵션 사전 검색">
      <div className="panel-header">
        <h2 className="panel-title">공식 거래 옵션 검색</h2>
        <span className="panel-hint">글로벌 · 카카오 Trade2 ID 대응 {dictionary.length.toLocaleString()}개</span>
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
          : query.trim() && results.length === 0 ? <p role="status">일치하는 공식 거래 옵션이 없습니다.</p>
            : <TradeStatSearchResults entries={results} league={league} />}
      </div>
    </section>
  );
}
