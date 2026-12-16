import { Copy, ExternalLink, Scale, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { tradeCategories } from '../engine/craftCatalog';
import {
  convertTrade2EntriesToPobListings,
  summarizeTrade2PriceBand,
  type Trade2FetchedListing,
  type Trade2PriceBandSummary,
} from '../engine/trade2ItemToPob';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { writeClipboard } from '../services/nativeBridge';
import {
  buildTrade2BrowserUrl,
  searchAndFetchTrade2Listings,
  type Trade2Realm,
  type Trade2SearchQuery,
} from '../services/trade2Client';
import type { AppStore } from '../store/useAppStore';
import type { CraftBase, CraftMod } from '../types/craftDb';

export type CraftVsBuyVerdictId = 'craft_cheaper' | 'buy_cheaper' | 'close_call';

export interface CraftVsBuyVerdict {
  verdict: CraftVsBuyVerdictId;
  badgeLabelKo: string;
  tagClass: 'tag-jade' | 'tag-gold' | 'tag-quiet';
  summaryKo: string;
}

export interface CraftVsBuyCardProps {
  store: AppStore;
  base: CraftBase;
  ilvl: number;
  targetMods: readonly CraftMod[];
  bestStrategyNameKo?: string;
  expectedCostEx: number | null;
  p90CostEx: number | null;
}

const fmtEx = (n: number | null) =>
  n === null || !Number.isFinite(n) ? '—' : `${n.toLocaleString('ko-KR', { maximumFractionDigits: 1 })} Ex`;

function extractMinNumericRoll(line: string | undefined): number | undefined {
  if (!line) return undefined;
  const ranges = [...line.matchAll(/\((-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\)/g)];
  if (ranges.length >= 2) {
    const a1 = Number(ranges[0][1]);
    const b1 = Number(ranges[0][2]);
    const a2 = Number(ranges[1][1]);
    const b2 = Number(ranges[1][2]);
    if ([a1, b1, a2, b2].every(Number.isFinite)) {
      const lowMin = Math.min(a1, b1);
      const highMin = Math.min(a2, b2);
      return Number(((lowMin + highMin) / 2).toFixed(2));
    }
  }
  if (ranges.length === 1) {
    const a = Number(ranges[0][1]);
    const b = Number(ranges[0][2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return Math.min(a, b);
    }
  }
  const single = line.match(/([+-]?\d+(?:\.\d+)?)/);
  if (single) {
    const val = Number(single[1]);
    return Number.isFinite(val) && val > 0 ? val : undefined;
  }
  return undefined;
}

export function resolveTrade2CategoryForBase(base: CraftBase): string | undefined {
  if (base.tags.includes('buckler')) return 'armour.buckler';
  if (base.subType === 'Warstaff' || base.itemClass === 'Warstaff') return 'weapon.warstaff';
  return tradeCategories[base.slot];
}

export function buildCraftVsBuyQuery(
  base: CraftBase,
  ilvl: number,
  targets: readonly CraftMod[],
  options: { securableOnly?: boolean; realm?: Trade2Realm } = {},
): Trade2SearchQuery {
  const securableOnly = options.securableOnly ?? true;
  const realm = options.realm ?? 'kakao';
  const category = resolveTrade2CategoryForBase(base);

  const statFilters: Array<{ id: string; value: { min?: number }; disabled: boolean }> = [];
  const seenStats = new Set<string>();
  for (const mod of targets) {
    if (statFilters.length >= 4) break;
    const stat = mod.stats.find((s) => Boolean(s.tradeHash));
    if (!stat) continue;
    const id = `explicit.stat_${stat.tradeHash}`;
    if (seenStats.has(id)) continue;
    seenStats.add(id);
    const minVal = extractMinNumericRoll(stat.lines[0] ?? mod.lines[0]);
    statFilters.push({
      id,
      value: minVal !== undefined ? { min: minVal } : {},
      disabled: false,
    });
  }

  const query: Record<string, unknown> = {
    status: { option: securableOnly ? 'securable' : 'online' },
    stats: [{ type: 'and', filters: statFilters }],
  };

  if (realm === 'global') {
    query.type = base.nameEn;
  } else if (base.nameKo) {
    query.type = base.nameKo;
  }

  const filters: Record<string, unknown> = {};
  if (category) {
    filters.type_filters = { filters: { category: { option: category } } };
  }
  if (ilvl > 0) {
    filters.misc_filters = { filters: { ilvl: { min: ilvl } } };
  }
  if (Object.keys(filters).length > 0) {
    query.filters = filters;
  }

  return {
    query,
    sort: { price: 'asc' },
  };
}

export function evaluateCraftVsBuyVerdict(input: {
  expectedCostEx: number | null;
  p90CostEx: number | null;
  priceBand: Trade2PriceBandSummary;
}): CraftVsBuyVerdict {
  const { expectedCostEx, p90CostEx, priceBand } = input;
  const marketRef = priceBand.medianEx ?? priceBand.p25Ex ?? priceBand.minEx;
  const marketMin = priceBand.minEx ?? marketRef;

  if (expectedCostEx === null || !Number.isFinite(expectedCostEx) || marketRef === null || marketRef <= 0) {
    return {
      verdict: 'close_call',
      badgeLabelKo: '유사 · 분산(P90) 주의',
      tagClass: 'tag-quiet',
      summaryKo: '예상 제작 비용 또는 거래소 실매물 가격이 부족해 보수적 비교가 필요합니다.',
    };
  }

  if (marketRef < expectedCostEx * 0.85 || (marketMin !== null && marketMin < expectedCostEx * 0.85 && marketRef <= expectedCostEx)) {
    return {
      verdict: 'buy_cheaper',
      badgeLabelKo: '거래소 구매 유리',
      tagClass: 'tag-gold',
      summaryKo: `거래소 매물 시세(최저 ${fmtEx(marketMin)} / 중앙 ${fmtEx(marketRef)})가 기대 제작비(${fmtEx(expectedCostEx)})보다 저렴합니다.`,
    };
  }

  const highP90Variance = p90CostEx !== null && Number.isFinite(p90CostEx) && p90CostEx > marketRef * 2.2;
  if (expectedCostEx < marketRef * 0.85 && !highP90Variance) {
    return {
      verdict: 'craft_cheaper',
      badgeLabelKo: '직접 제작 유리',
      tagClass: 'tag-jade',
      summaryKo: `기대 제작비(${fmtEx(expectedCostEx)})가 거래소 중앙가(${fmtEx(marketRef)})의 85% 미만으로 직접 제작이 유리합니다.`,
    };
  }

  return {
    verdict: 'close_call',
    badgeLabelKo: '유사 · 분산(P90) 주의',
    tagClass: 'tag-quiet',
    summaryKo: highP90Variance
      ? `기대 비용(${fmtEx(expectedCostEx)})은 낮지만 P90 최악 비용(${fmtEx(p90CostEx)}) 분산이 커서 직구 매물과 비교가 권장됩니다.`
      : `기대 제작비(${fmtEx(expectedCostEx)})와 거래소 시세(${fmtEx(marketRef)})가 ±15% 범위로 비슷합니다.`,
  };
}

export function CraftVsBuyCard({
  store,
  base,
  ilvl,
  targetMods,
  bestStrategyNameKo,
  expectedCostEx,
  p90CostEx,
}: CraftVsBuyCardProps) {
  const [realm, setRealm] = useState<Trade2Realm>('kakao');
  const [securableOnly, setSecurableOnly] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [desktopNotice, setDesktopNotice] = useState<string | null>(null);
  const [listings, setListings] = useState<Trade2FetchedListing[]>([]);
  const [totalFound, setTotalFound] = useState<number | null>(null);
  const [priceBand, setPriceBand] = useState<Trade2PriceBandSummary | null>(null);
  const [liveBrowserUrl, setLiveBrowserUrl] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const query = useMemo(
    () => buildCraftVsBuyQuery(base, ilvl, targetMods, { securableOnly, realm }),
    [base, ilvl, targetMods, securableOnly, realm],
  );
  const queryKey = useMemo(
    () => JSON.stringify([store.selectedLeague, realm, query]),
    [store.selectedLeague, realm, query],
  );
  const unmappedTargets = useMemo(
    () => targetMods.filter((mod) => !mod.stats.some((s) => Boolean(s.tradeHash))),
    [targetMods],
  );
  const omittedMappedTargets = useMemo(() => {
    const seen = new Set<string>();
    const mapped: CraftMod[] = [];
    for (const mod of targetMods) {
      const stat = mod.stats.find((s) => Boolean(s.tradeHash));
      if (!stat?.tradeHash) continue;
      if (seen.has(stat.tradeHash)) continue;
      seen.add(stat.tradeHash);
      mapped.push(mod);
    }
    return mapped.slice(4);
  }, [targetMods]);
  const mappedStatFilterCount = useMemo(() => {
    const stats = query.query.stats as Array<{ filters?: unknown[] }> | undefined;
    return stats?.[0]?.filters?.length ?? 0;
  }, [query]);
  const allTargetsUnmapped = targetMods.length > 0 && mappedStatFilterCount === 0;

  const reqIdRef = useRef(0);

  useEffect(() => {
    reqIdRef.current += 1;
    setLiveBrowserUrl(null);
    setListings([]);
    setTotalFound(null);
    setPriceBand(null);
    setError(null);
    setDesktopNotice(null);
    setCopiedId(null);
    setLoading(false);
  }, [queryKey]);

  const fallbackBrowserUrl = useMemo(
    () => buildTrade2BrowserUrl(store.selectedLeague, query, realm),
    [store.selectedLeague, query, realm],
  );
  const browserUrl = liveBrowserUrl ?? fallbackBrowserUrl;

  const divineRate = useMemo(
    () => store.marketRates.items.find((i) => i.id === 'divine')?.priceEx ?? null,
    [store.marketRates.items],
  );

  const verdict = useMemo(
    () =>
      priceBand
        ? evaluateCraftVsBuyVerdict({ expectedCostEx, p90CostEx, priceBand })
        : null,
    [expectedCostEx, p90CostEx, priceBand],
  );

  async function handleCompareLive() {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setError(null);
    setDesktopNotice(null);
    try {
      const res = await searchAndFetchTrade2Listings(store.selectedLeague, query, {
        realm,
        maxResults: 10,
      });
      if (reqId !== reqIdRef.current) return;
      setLiveBrowserUrl(res.browserUrl);
      if (!res.ok) {
        if (res.desktopRequired) {
          setDesktopNotice(res.error);
        } else {
          setError(res.error);
        }
        setListings([]);
        setPriceBand(null);
        setTotalFound(null);
        return;
      }

      const converted = convertTrade2EntriesToPobListings(res.data.entries, {
        divineExRate: divineRate,
        marketRates: store.marketRates,
      });
      setListings(converted);
      setTotalFound(res.data.total);
      setPriceBand(converted.length > 0 ? summarizeTrade2PriceBand(converted) : null);
    } catch (err) {
      if (reqId !== reqIdRef.current) return;
      setError(err instanceof Error ? err.message : '거래소 매물 조회 중 오류가 발생했습니다.');
      setListings([]);
      setPriceBand(null);
      setTotalFound(null);
    } finally {
      if (reqId === reqIdRef.current) setLoading(false);
    }
  }

  return (
    <section className="panel panel-body craft-section" aria-label="제작 vs 구매 실시간 비교">
      <div className="craft-actions" style={{ justifyContent: 'space-between' }}>
        <div>
          <h3 className="panel-title">
            <Scale size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
            제작 vs 거래소 구매 비교 (Craft vs Buy)
          </h3>
          <small>
            {bestStrategyNameKo ? `기준 전략: ${bestStrategyNameKo} · ` : ''}
            기대 비용 {fmtEx(expectedCostEx)} · P90 최악 {fmtEx(p90CostEx)}
          </small>
        </div>
        <div className="craft-actions">
          <label>
            서버{' '}
            <select
              className="select"
              aria-label="거래소 서버"
              value={realm}
              onChange={(e) => setRealm(e.target.value as Trade2Realm)}
            >
              <option value="kakao">카카오 (한국)</option>
              <option value="global">글로벌 (영문)</option>
            </select>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="checkbox"
              checked={securableOnly}
              onChange={(e) => setSecurableOnly(e.target.checked)}
            />
            즉시 구매(Securable)만
          </label>
        </div>
      </div>

      <div className="craft-actions">
        {store.isDesktop === false ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void openAllowedExternalUrl(browserUrl)}
            >
              <ExternalLink size={14} />
              공홈 거래소에서 매물 보기
            </button>
            <button
              type="button"
              className="btn"
              disabled
              title="실시간 API 자동 비교는 데스크톱 앱 전용입니다. 왼쪽 [공홈 거래소에서 매물 보기]로 바로 확인하세요."
            >
              <Search size={14} />
              실시간 거래소 구매가 비교
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={loading || targetMods.length === 0 || allTargetsUnmapped}
              title={
                targetMods.length === 0
                  ? '먼저 제작 옵션 도감에서 목표 옵션을 1개 이상 선택해 주세요.'
                  : allTargetsUnmapped
                    ? '선택한 목표 옵션에 매핑된 거래소 스탯 ID가 없습니다.'
                    : undefined
              }
              onClick={() => void handleCompareLive()}
            >
              <Search size={14} />
              {loading ? '거래소 매물 조회 중…' : '실시간 거래소 구매가 비교'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void openAllowedExternalUrl(browserUrl)}
            >
              <ExternalLink size={14} />
              공홈 거래소에서 매물 보기
            </button>
          </>
        )}
      </div>
      {store.isDesktop === false && (
        <div className="panel-hint" role="status">
          웹 버전에서는 위 [공홈 거래소에서 매물 보기]로 조건이 채워진 공식 거래소를 바로 열 수 있습니다. 자동 가격 분포 비교는 데스크톱 앱에서 지원됩니다.
        </div>
      )}

      {allTargetsUnmapped && (
        <div className="panel-hint" role="status">
          선택한 목표 옵션의 공식 거래소 스탯 ID가 매핑되지 않아 정확한 매물 비교를 실행할 수 없습니다. 다른 목표 옵션을 선택하거나 공홈 거래소에서 직접 확인하세요.
        </div>
      )}
      {!allTargetsUnmapped && unmappedTargets.length > 0 && (
        <div className="panel-hint" role="status">
          목표 옵션 {unmappedTargets.length}개는 거래소 스탯 ID 미매핑으로 필터에서 제외되었습니다({unmappedTargets.map((m) => m.stats.find((s) => s.textKo)?.textKo ?? m.lines[0]).join(', ')}). 실제 완성품 시세는 표시가보다 높을 수 있습니다.
        </div>
      )}
      {!allTargetsUnmapped && omittedMappedTargets.length > 0 && (
        <div className="panel-hint" role="status" style={{ color: 'var(--gold)' }}>
          거래소 자동 조회는 최대 4개 스탯까지 반영되므로 나머지 {omittedMappedTargets.length}개 목표 옵션(
          {omittedMappedTargets.map((m) => m.stats.find((s) => s.textKo)?.textKo ?? m.lines[0]).join(', ')})은
          제외되었습니다. 실제 완성품 시세는 표시가보다 높을 수 있습니다.
        </div>
      )}

      {desktopNotice && (
        <div className="panel-hint" role="status">
          {desktopNotice}
        </div>
      )}
      {error && <p role="alert">{error}</p>}

      {totalFound === 0 && !loading && !error && (
        <div className="panel-hint" role="status">
          일치하는 거래소 매물이 없습니다 (0건). 즉시 구매 필터를 해제하거나 목표 옵션을 완화해 다시 조회해 보세요.
        </div>
      )}
      {totalFound !== null && totalFound > 0 && listings.length === 0 && !loading && !error && (
        <div className="panel-hint" role="status">
          검색 결과 {totalFound.toLocaleString()}건이 확인되었지만 상세 가격 정보를 불러오지 못했습니다. [공홈 거래소에서 매물 보기]로 직접 확인해 주세요.
        </div>
      )}

      {verdict && priceBand && (
        <div className="craft-section">
          <div
            className={`verdict-banner ${
              verdict.verdict === 'craft_cheaper'
                ? 'GO'
                : verdict.verdict === 'buy_cheaper'
                  ? 'RISKY'
                  : 'SKIP'
            }`}
          >
            <div>
              <span className={`tag ${verdict.tagClass}`}>{verdict.badgeLabelKo}</span>
              <p style={{ marginTop: 6 }}>{verdict.summaryKo}</p>
            </div>
            <div style={{ textAlign: 'right' }}>
              <small>조회 매물 {totalFound ?? priceBand.count}건</small>
              <div className="num">즉시 구매 {priceBand.securableCount}건</div>
            </div>
          </div>

          <div className="craft-metrics">
            <div>
              <small>최저가 (Min)</small>
              <strong className="num">{fmtEx(priceBand.minEx)}</strong>
            </div>
            <div>
              <small>하위 25% (P25)</small>
              <strong className="num">{fmtEx(priceBand.p25Ex)}</strong>
            </div>
            <div>
              <small>중앙가 (Median)</small>
              <strong className="num">{fmtEx(priceBand.medianEx)}</strong>
            </div>
            <div>
              <small>제작 기대 / P90</small>
              <strong className="num">
                {fmtEx(expectedCostEx)} / {fmtEx(p90CostEx)}
              </strong>
            </div>
          </div>

          {listings.length > 0 && (
            <div className="table-x-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>매물</th>
                    <th className="right">iLv</th>
                    <th className="right">가격</th>
                    <th>방식</th>
                    <th className="right">귓속말</th>
                  </tr>
                </thead>
                <tbody>
                  {listings.slice(0, 6).map((l) => (
                    <tr key={l.id}>
                      <td>
                        <strong>{l.name}</strong>
                        <small style={{ display: 'block' }}>{l.baseType}</small>
                      </td>
                      <td className="right num">{l.ilvl}</td>
                      <td className="right num">
                        {l.priceEx !== null ? fmtEx(l.priceEx) : `${l.priceAmount} ${l.priceCurrency}`}
                      </td>
                      <td>
                        <span className={`tag ${l.securable ? 'tag-jade' : 'tag-quiet'}`}>
                          {l.securable ? '즉시 구매' : '귓속말'}
                        </span>
                      </td>
                      <td className="right">
                        {l.whisper ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={async () => {
                              const ok = await writeClipboard(l.whisper!);
                              if (ok) {
                                setCopiedId(l.id);
                              } else {
                                store.pushToast('crimson', '귓속말 복사 실패', '브라우저 클립보드 권한을 확인해 주세요.');
                              }
                            }}
                          >
                            <Copy size={12} />
                            {copiedId === l.id ? '복사됨' : '복사'}
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
