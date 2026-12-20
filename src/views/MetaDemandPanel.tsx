import { MetaSamplePanel } from './MetaSamplePanel';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import {
  CURATED_COMMUNITY_ENTRIES,
  computeCommunityMetaFromEntries,
  formatAscendancyKo,
  formatClassKo,
} from '../data/curatedCommunityCatalog';
import {
  fetchStandaloneDesktopMarketRates,
  fetchUniqueMarketSnapshot,
  type UniqueMarketSnapshot,
} from '../services/marketRates';
import { currentResults } from '../engine/calculationEvidence';
import { headlineDps, pobNum } from './build/pobFormat';
import { isTauriRuntime } from '../services/nativeBridge';
import {
  META_DEMAND_CATEGORY_LABELS,
  analyzeEconomyMetaDemand,
  type MetaDemandCategory,
} from '../services/metaDemand';
import { squadApi } from '../services/squadApi';
import type { AppStore } from '../store/useAppStore';
import type { CommunityMetaSummary, MarketRatesPayload } from '../types/poe2';

interface MetaDemandPanelProps {
  store: AppStore;
}

function fmtNum(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return Math.round(val).toLocaleString('ko-KR');
}

function formatDelta(mine: number | null | undefined, median: number | null | undefined, unit = ''): {
  label: string;
  tone: 'jade' | 'crimson' | 'quiet';
} {
  if (mine === null || mine === undefined || median === null || median === undefined || !Number.isFinite(mine) || !Number.isFinite(median)) {
    return { label: '비교 데이터 없음', tone: 'quiet' };
  }
  const diff = mine - median;
  if (Math.abs(diff) < 0.5) return { label: `중앙값과 동일`, tone: 'jade' };
  if (median > 0 && Math.abs(unit.length) === 0) {
    const pct = Math.round((diff / median) * 100);
    return {
      label: `${pct >= 0 ? '+' : ''}${pct}% (${diff >= 0 ? '+' : ''}${fmtNum(diff)})`,
      tone: diff >= 0 ? 'jade' : 'crimson',
    };
  }
  return {
    label: `${diff >= 0 ? '+' : ''}${Math.round(diff * 10) / 10}${unit}`,
    tone: diff >= 0 ? 'jade' : 'crimson',
  };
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

export function MetaDemandPanel({ store }: MetaDemandPanelProps) {
  const [leagueFilter, setLeagueFilter] = useState<string>(() => store.selectedLeague ?? 'Conquerors of Wraeclast');
  const [serverMeta, setServerMeta] = useState<CommunityMetaSummary | null>(null);
  const [uniqueSnapshot, setUniqueSnapshot] = useState<UniqueMarketSnapshot | null>(null);
  const [localLeagueMarket, setLocalLeagueMarket] = useState<MarketRatesPayload | null>(null);
  const [demandCategory, setDemandCategory] = useState<MetaDemandCategory | 'all'>('all');
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const curatedMeta = useMemo(
    () => computeCommunityMetaFromEntries(CURATED_COMMUNITY_ENTRIES, 'all'),
    [],
  );

  const [observed, setObserved] = useState('');
  const canAutoCallServer = Boolean(
    store.serverUrl && (store.squadToken || isTauriRuntime() || !isUnconfiguredDefaultLocalServer(store.serverUrl)),
  );
  useEffect(() => {
    setServerMeta(null);
    setObserved('');
    let cancelled = false;
    if (!canAutoCallServer) return;
    void squadApi
      .getCommunityMeta(store.serverUrl, leagueFilter)
      .then((res) => {
        if (!cancelled && res.league === leagueFilter) {
          setServerMeta(res);
          setObserved(new Date().toLocaleString('ko-KR'));
        }
      })
      .catch(() => {
        if (!cancelled) setServerMeta(null);
      });
    return () => {
      cancelled = true;
    };
  }, [store.serverUrl, leagueFilter, canAutoCallServer]);

  const marketSequence = useRef(0);
  const marketRatesRef = useRef(store.marketRates);
  marketRatesRef.current = store.marketRates;
  const { serverUrl, refreshMarketRates, selectedLeague } = store;
  const loadMarketData = useCallback(async (force = false) => {
    const request = ++marketSequence.current;
    setRefreshing(true);
    try {
      const sameLeague = leagueFilter === selectedLeague;
      const allowServerCall = Boolean(
        serverUrl && (force || canAutoCallServer),
      );
      const fetchLeagueRates = async (): Promise<MarketRatesPayload | null> => {
        if (sameLeague) {
          if (force && refreshMarketRates) {
            await refreshMarketRates(leagueFilter, { silent: true });
          }
          return null;
        }
        const fallbackBase: MarketRatesPayload = {
          league: leagueFilter,
          source: '오프라인 참고 시세',
          updatedAt: '',
          isLive: false,
          items: marketRatesRef.current?.items ?? [],
        };
        if (isTauriRuntime()) {
          const direct = await fetchStandaloneDesktopMarketRates(leagueFilter, fallbackBase, { force }).catch(() => null);
          if (direct?.isLive) return direct;
        }
        if (allowServerCall) {
          const serverRates = await squadApi.marketRates(serverUrl, leagueFilter, false).catch(() => null);
          if (serverRates) return serverRates;
        }
        return null;
      };
      const [snap, leagueRates] = await Promise.all([
        (isTauriRuntime() || allowServerCall)
          ? fetchUniqueMarketSnapshot(leagueFilter, {
              force,
              serverBaseUrl: allowServerCall ? serverUrl : undefined,
            }).catch(() => null)
          : Promise.resolve(null),
        fetchLeagueRates(),
      ]);
      if (request === marketSequence.current) {
        setUniqueSnapshot(snap?.isLive && snap.league === leagueFilter ? snap : null);
        setLocalLeagueMarket(sameLeague ? null : leagueRates);
      }
    } finally {
      if (request === marketSequence.current) setRefreshing(false);
    }
  }, [leagueFilter, selectedLeague, serverUrl, refreshMarketRates, canAutoCallServer]);

  useEffect(() => {
    void loadMarketData(false);
    return () => { marketSequence.current++; };
  }, [loadMarketData]);

  const activeMeta: CommunityMetaSummary =
    serverMeta && serverMeta.league === leagueFilter && serverMeta.totalBuilds >= 3 ? serverMeta : curatedMeta;
  const usingServerMeta = Boolean(serverMeta && serverMeta.league === leagueFilter && serverMeta.totalBuilds >= 3);

  const myPob = store.pob2State;
  const myReport = store.pob2Report;

  const benchmarkRow = useMemo(() => {
    if (!myPob) return null;
    const exactAsc = activeMeta.ascendancyShares.find(
      (a) => a.ascendancyId.toLowerCase() === myPob.ascendancyId.toLowerCase(),
    );
    if (exactAsc) {
      return {
        scopeLabel: `동일 전직 (${formatAscendancyKo(exactAsc.ascendancyId)} · ${exactAsc.count}건)`,
        median: exactAsc.medianMetrics,
      };
    }
    return {
      scopeLabel: `전체 커뮤니티 중앙값 (${activeMeta.totalBuilds}건)`,
      median: activeMeta.overallMedianMetrics,
    };
  }, [myPob, activeMeta]);

  const leagueMatchesMarket =
    store.marketRates?.league === leagueFilter || localLeagueMarket?.league === leagueFilter;
  const fallbackMarket = useMemo(
    () =>
      localLeagueMarket && localLeagueMarket.league === leagueFilter
        ? localLeagueMarket
        : store.marketRates?.league === leagueFilter
          ? store.marketRates
          : store.marketRates?.items?.length
            ? { ...store.marketRates, isLive: false }
            : {
                league: leagueFilter,
                source: '오프라인 참고 시세',
                updatedAt: '',
                isLive: false,
                items: [],
              },
    [localLeagueMarket, store.marketRates, leagueFilter],
  );
  const preciseOutputs = currentResults(store.pobPrecise?.view);
  const precisePlayer = preciseOutputs?.player ?? null;
  const hasVerifiedMetrics = Boolean(precisePlayer || myReport?.calculation.completeDpsAvailable);
  const isExpert = store.displayPrefs?.uiMode === 'expert';
  const leagueLabelKo =
    store.availableLeagues.find((l) => l.slug === leagueFilter)?.labelKo ?? leagueFilter;

  const demandSummary = useMemo(
    () =>
      analyzeEconomyMetaDemand(fallbackMarket, uniqueSnapshot?.league === leagueFilter ? uniqueSnapshot : null, {
        limit: 20,
        categoryFilter: demandCategory,
      }),
    [fallbackMarket, uniqueSnapshot, leagueFilter, demandCategory],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {isExpert ? (
        <MetaSamplePanel key={leagueFilter + store.serverUrl} store={store} league={leagueFilter} />
      ) : (
        <details className="sub-card">
          <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>
            고급 표본 파일(.json) 비교 · 서버 표본 직접 분석 펼치기
          </summary>
          <div style={{ marginTop: 10 }}>
            <MetaSamplePanel key={leagueFilter + store.serverUrl} store={store} league={leagueFilter} />
          </div>
        </details>
      )}
      <div className="equal-split">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">커뮤니티 전직 · 주력 스킬 메타 분포</h2>
              <span className="panel-hint">
                {usingServerMeta
                  ? `서버 등록 표본 · ${leagueFilter} · ${activeMeta.totalBuilds}개 · 조회 ${observed}`
                  : `1.0 큐레이션 기준 (${activeMeta.totalBuilds}개 예시 · 래더 통계 제외 · 서버 표본 3건 미만 또는 미연결)`}
              </span>
            </div>
            <select
              className="input"
              aria-label="메타 분석 리그 선택"
              style={{ width: 'auto', fontSize: 12.5 }}
              value={leagueFilter}
              onChange={(e) => setLeagueFilter(e.target.value)}
            >
              {(store.availableLeagues ?? [{ slug: 'Conquerors of Wraeclast', labelKo: '정복자 리그 1.0' }]).map((lg) => (
                <option key={lg.slug} value={lg.slug}>
                  {lg.labelKo}
                </option>
              ))}
            </select>
          </div>

          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 8 }}>
                전직 점유율 TOP {Math.min(8, activeMeta.ascendancyShares.length)}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {activeMeta.ascendancyShares.slice(0, 8).map((asc) => (
                  <div key={asc.ascendancyId} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                      <span>
                        <strong>{formatAscendancyKo(asc.ascendancyId)}</strong>{' '}
                        <span style={{ color: 'var(--text-muted)' }}>({formatClassKo(asc.classId)})</span>
                      </span>
                      <span className="num">
                        {asc.sharePct}% ({asc.count}건)
                      </span>
                    </div>
                    <div
                      style={{
                        height: 6,
                        borderRadius: 999,
                        background: 'var(--bg-input)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${Math.min(100, Math.max(4, asc.sharePct))}%`,
                          background: 'var(--gold)',
                          borderRadius: 999,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {activeMeta.skillShares.length > 0 && (
              <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  주요 스킬 분포
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {activeMeta.skillShares.slice(0, 8).map((sk) => (
                    <span key={sk.mainSkill} className="meta-chip">
                      {sk.mainSkill} · <strong className="num">{sk.sharePct}%</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {activeMeta.tagDistribution.length > 0 && (
              <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  인기 태그 분포
                </div>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  {activeMeta.tagDistribution.slice(0, 12).map((t) => (
                    <span key={t.tag} className="tag tag-quiet">
                      #{t.tag} ({t.count})
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">내 빌드 vs 커뮤니티 메타 중앙값 비교</h2>
              <span className="panel-hint">
                {benchmarkRow ? benchmarkRow.scopeLabel : '빌드 워크스테이션 기준'}
              </span>
            </div>
            {myPob && (
              <span className="meta-chip meta-chip-gold">
                {formatAscendancyKo(myPob.ascendancyId)} · Lv.{myPob.level}
              </span>
            )}
          </div>

          {myPob && myReport && benchmarkRow ? (
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                현재 빌드: <strong style={{ color: 'var(--text-primary)' }}>{myPob.buildName}</strong>
                {precisePlayer ? (
                  <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--jade)' }}>(PoB2 정밀 수치 기준)</span>
                ) : !myReport.calculation.completeDpsAvailable ? (
                  <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--gold)' }}>
                    (1.0 정밀 계산 대기 · 전체 수치 미검증)
                  </span>
                ) : null}
              </div>

              <div className="table-x-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>지표</th>
                    <th className="right">내 빌드</th>
                    <th className="right">메타 중앙값</th>
                    <th className="right">격차</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const preciseDps = precisePlayer
                      ? headlineDps(precisePlayer, preciseOutputs?.mainSkill.isMinion ? preciseOutputs.minion : null).value
                      : null;
                    const preciseEleRes = precisePlayer
                      ? Math.min(
                          pobNum(precisePlayer, 'FireResist') ?? 0,
                          pobNum(precisePlayer, 'ColdResist') ?? 0,
                          pobNum(precisePlayer, 'LightningResist') ?? 0,
                        )
                      : null;
                    return [
                      {
                        label: hasVerifiedMetrics ? '표시 공격력(DPS)' : '표시 공격력 (정밀 계산 대기)',
                        mine: precisePlayer ? preciseDps : myReport.effectiveDps,
                        median: benchmarkRow.median.dps,
                        unit: '',
                      },
                      {
                        label: '생존력(실질 체력)',
                        mine: precisePlayer ? pobNum(precisePlayer, 'TotalEHP') : myReport.overallEhp,
                        median: benchmarkRow.median.ehp,
                        unit: '',
                      },
                      {
                        label: '최대 생명력',
                        mine: precisePlayer ? pobNum(precisePlayer, 'Life') : myReport.totalLife,
                        median: benchmarkRow.median.life,
                        unit: '',
                      },
                      {
                        label: '에너지 보호막',
                        mine: precisePlayer ? pobNum(precisePlayer, 'EnergyShield') : myReport.totalEs,
                        median: benchmarkRow.median.es,
                        unit: '',
                      },
                      {
                        label: '원소 저항',
                        mine: precisePlayer ? preciseEleRes : myReport.eleResPct,
                        median: benchmarkRow.median.eleResPct,
                        unit: '%',
                      },
                    ];
                  })().map((row) => {
                    const mine = hasVerifiedMetrics ? row.mine : null;
                    const delta = formatDelta(mine, row.median, row.unit);
                    return (
                      <tr key={row.label}>
                        <td className="cell-strong">{row.label}</td>
                        <td className="right num">
                          {mine === null ? '—' : `${fmtNum(mine)}${row.unit}`}
                        </td>
                        <td className="right num">
                          {row.median === null ? '—' : `${fmtNum(row.median)}${row.unit}`}
                        </td>
                        <td className="right num">
                          <span className={`tag tag-${delta.tone}`}>{delta.label}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>

              <div className="panel-footer" style={{ padding: '8px 0 0', borderTop: '1px solid var(--border-subtle)' }}>
                <span>
                  1.0 엔드게임 기준 원소 저항 75% 캡 및 주력 방어(생명력/ES/회피) 우선 보완을 권장합니다.
                </span>
              </div>
            </div>
          ) : (
            <div className="panel-body" style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              현재 빌드를 불러오면 동일 직업 중앙값과 자동으로 비교합니다.
            </div>
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="panel-title">시세에서 추정한 수요 TOP 20</h2>
            <span className="panel-hint">
              {leagueLabelKo} · {demandSummary.isLive ? '관측 시세' : leagueMatchesMarket ? '참고값' : '다른 리그 참고값'} · {demandSummary.source}
              {demandSummary.updatedAt ? ` · ${new Date(demandSummary.updatedAt).toLocaleString('ko-KR')}` : ''}
              {demandSummary.divineExRate ? ` · 1 디바인 ≈ ${Math.round(demandSummary.divineExRate)} 엑잘` : ''}
            </span>
          </div>

          <button
            type="button"
            className="btn btn-sm"
            disabled={refreshing}
            onClick={() => void loadMarketData(true)}
          >
            <RefreshCw size={13} />
            {refreshing ? '시세 갱신 중...' : '실시간 시세 새로고침'}
          </button>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="tablist" aria-label="수요 카테고리 필터">
            <button
              type="button"
              role="tab"
              aria-selected={demandCategory === 'all'}
              className={`filter-chip ${demandCategory === 'all' ? 'active' : ''}`}
              onClick={() => setDemandCategory('all')}
            >
              전체
            </button>
            {(Object.keys(META_DEMAND_CATEGORY_LABELS) as MetaDemandCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={demandCategory === cat}
                className={`filter-chip ${demandCategory === cat ? 'active' : ''}`}
                onClick={() => setDemandCategory(cat)}
              >
                {META_DEMAND_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          <div className="table-x-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>품목명</th>
                <th>분류</th>
                <th className="right">시세 (엑잘)</th>
                <th className="right">24시간 변동</th>
                <th>수요 시그널</th>
                <th>연관 아키타입 · 빌드 태그</th>
              </tr>
            </thead>
            <tbody>
              {demandSummary.items.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>
                    선택한 카테고리의 시세 품목이 없습니다.
                  </td>
                </tr>
              ) : (
                demandSummary.items.map((item, idx) => (
                  <tr key={item.id}>
                    <td className="num">{idx + 1}</td>
                    <td>
                      <div className="cell-strong">{item.nameKo}</div>
                      {item.nameEn !== item.nameKo && (
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{item.nameEn}</div>
                      )}
                    </td>
                    <td className="nowrap">
                      <span className="meta-chip">{item.categoryLabelKo}</span>
                    </td>
                    <td className="right num nowrap">
                      <strong>{item.priceEx.toLocaleString('ko-KR')} 엑잘</strong>
                    </td>
                    <td className="right num nowrap">
                      {item.change24h !== null ? (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 3,
                            color: item.change24h >= 0 ? 'var(--jade)' : '#f39595',
                            fontWeight: 600,
                          }}
                        >
                          {item.change24h >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                          {item.change24h >= 0 ? '+' : ''}
                          {item.change24h}%
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>—</span>
                      )}
                    </td>
                    <td className="nowrap">
                      <span
                        className={`tag ${
                          item.demandSignal === '급등'
                            ? 'tag-crimson'
                            : item.demandSignal === '강세'
                              ? 'tag-gold'
                              : item.demandSignal === '핵심'
                                ? 'tag-jade'
                                : 'tag-quiet'
                        }`}
                      >
                        {item.demandSignal}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {item.archetypeTags.map((tag) => (
                          <span key={tag} className="meta-chip" style={{ fontSize: 11 }}>
                            {tag}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          </div>
        </div>
      </section>
    </div>
  );
}
