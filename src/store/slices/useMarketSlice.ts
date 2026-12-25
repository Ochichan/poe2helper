import { useCallback, useEffect, useRef, useState } from 'react';
import type { ExchangeHour } from '../../services/gggExchange';
import {
  DEFAULT_LEAGUE_OPTIONS,
  fetchStandaloneDesktopLeagues,
  fetchStandaloneDesktopMarketRates,
  fetchUniqueMarketSnapshot,
  mergeDiscoveredLeagues,
  type UniqueMarketSnapshot,
} from '../../services/marketRates';
import { isTauriRuntime } from '../../services/nativeBridge';
import { isUnconfiguredDefaultLocalServer } from '../../services/serverReachability';
import { squadApi } from '../../services/squadApi';
import type { MarketPriceAlert, MarketRatesPayload } from '../../types/poe2';
import { useListingCollection } from '../useListingCollection';
import { FALLBACK_MARKET, type PushToastFn } from './storePersistence';

const SERVER_OFFLINE_COOLDOWN_MS = 5 * 60 * 1000;

export interface UseMarketSliceParams {
  savedPriceAlerts: MarketPriceAlert[] | undefined;
  isDesktop: boolean;
  serverUrl: string;
  pushToast: PushToastFn;
}

export function useMarketSlice({
  savedPriceAlerts,
  isDesktop,
  serverUrl,
  pushToast,
}: UseMarketSliceParams) {
  const [craftExchange, setCraftExchange] = useState<ExchangeHour | null>(null);
  const [marketRates, setMarketRates] = useState<MarketRatesPayload>(FALLBACK_MARKET);
  const [uniqueMarketSnapshot, setUniqueMarketSnapshot] = useState<UniqueMarketSnapshot | null>(null);
  const [selectedLeague, setSelectedLeague] = useState<string>('Conquerors of Wraeclast');
  const { listingCandidates, addListingCandidate, addListingCandidates, removeListingCandidate } =
    useListingCollection(selectedLeague);
  const [availableLeagues, setAvailableLeagues] = useState(() => [...DEFAULT_LEAGUE_OPTIONS]);
  const [priceAlerts, setPriceAlerts] = useState<MarketPriceAlert[]>(savedPriceAlerts ?? []);

  const marketRequestSeqRef = useRef<number>(0);
  const lastAutoFetchedKeyRef = useRef<string>('');
  const expandedMarketLeague = useRef<string | null>(null);
  const serverFailureCooldownRef = useRef<Map<string, number>>(new Map());
  const marketRatesRef = useRef(marketRates);
  marketRatesRef.current = marketRates;
  const selectedLeagueRef = useRef(selectedLeague);
  selectedLeagueRef.current = selectedLeague;

  const isAutoServerFetchBlocked = useCallback(
    (url: string): boolean => {
      if (isDesktop) return false;
      const clean = url.trim().replace(/\/+$/, '');
      if (!clean || (typeof window !== 'undefined' && isUnconfiguredDefaultLocalServer(clean, false))) return true;
      const blockedUntil = serverFailureCooldownRef.current.get(clean) ?? 0;
      return blockedUntil > Date.now();
    },
    [isDesktop],
  );

  const noteServerFailure = useCallback((url: string) => {
    const clean = url.trim().replace(/\/+$/, '');
    if (clean) serverFailureCooldownRef.current.set(clean, Date.now() + SERVER_OFFLINE_COOLDOWN_MS);
  }, []);

  const refreshMarketRates = useCallback(
    async (leagueOverride?: string, { silent = false, expanded = false } = {}) => {
      const targetLeague = leagueOverride ?? selectedLeague;
      if (targetLeague !== selectedLeague) {
        setSelectedLeague(targetLeague);
        setMarketRates({ ...FALLBACK_MARKET, league: targetLeague });
      }
      const requestSeq = ++marketRequestSeqRef.current;
      const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
      const autoKey = `${isDesktop ? 'desktop' : cleanUrl}|${targetLeague}`;
      // Claim auto-fetch key before awaiting so changing league doesn't immediately trigger a duplicate auto-fetch race.
      lastAutoFetchedKeyRef.current = autoKey;
      if (expanded) expandedMarketLeague.current = targetLeague;
      else if (targetLeague !== selectedLeague) expandedMarketLeague.current = null;
      const includeExtras = expandedMarketLeague.current === targetLeague;

      const direct = isTauriRuntime()
        ? await fetchStandaloneDesktopMarketRates(targetLeague, FALLBACK_MARKET, { force: !expanded, expanded: includeExtras })
        : null;
      if (requestSeq !== marketRequestSeqRef.current) return;
      if (direct?.isLive) {
        lastAutoFetchedKeyRef.current = `desktop|${targetLeague}`;
        setMarketRates(direct);
        if (!silent) pushToast('jade', `실시간 시세 갱신 완료 (${direct.league})`, direct.source);
        return;
      }

      let data: MarketRatesPayload;
      const unconfiguredWebServer =
        !isDesktop && (!cleanUrl || (typeof window !== 'undefined' && isUnconfiguredDefaultLocalServer(cleanUrl, false)));
      if (unconfiguredWebServer || (silent && isAutoServerFetchBlocked(serverUrl))) {
        if (requestSeq !== marketRequestSeqRef.current) return;
        const offlineSource = `오프라인 참고 스냅샷 (${targetLeague} · 동기화 서버 미설정)`;
        if (direct?.awaitingQuotes) {
          setMarketRates(direct);
        } else {
          setMarketRates((prev) => ({
            ...(prev.league === targetLeague && !prev.awaitingQuotes ? prev : FALLBACK_MARKET),
            league: targetLeague,
            isLive: false,
            source: offlineSource,
          }));
        }
        if (!silent) {
          pushToast(
            'gold',
            '오프라인 참고 스냅샷 유지',
            `${targetLeague} · 실시간 시세는 데스크톱 앱 또는 파티 서버 연결 시 자동 갱신됩니다.`,
          );
        }
        return;
      }
      if (!silent) {
        serverFailureCooldownRef.current.delete(cleanUrl);
      }
      try {
        const serverRates = await squadApi.marketRates(serverUrl, targetLeague, includeExtras);
        serverFailureCooldownRef.current.delete(cleanUrl);
        lastAutoFetchedKeyRef.current = `${isDesktop ? 'desktop' : cleanUrl}|${targetLeague}`;
        data = !serverRates.isLive && direct?.awaitingQuotes ? direct : serverRates;
      } catch {
        noteServerFailure(cleanUrl);
        if (requestSeq !== marketRequestSeqRef.current) return;
        if (!direct?.awaitingQuotes) {
          setMarketRates((prev) => ({
            ...(prev.league === targetLeague && !prev.awaitingQuotes ? prev : FALLBACK_MARKET),
            league: targetLeague,
            isLive: false,
            source: `오프라인 참고 스냅샷 (${targetLeague} · 외부 시세 API 미응답)`,
          }));
          if (!silent) pushToast('gold', '오프라인 참고 스냅샷 유지', `${targetLeague} · 외부 시세 API 미응답`);
          return;
        }
        data = direct;
      }
      if (requestSeq !== marketRequestSeqRef.current) return;
      setMarketRates(data);
      const status = data.isLive ? '이코노미 시세 갱신 완료' : data.awaitingQuotes ? '공개 시세 집계 대기' : '참고 스냅샷 표시 중';
      if (!silent) pushToast(data.isLive ? 'jade' : 'gold', `${status} (${data.league})`, data.source);
    },
    [isDesktop, serverUrl, selectedLeague, pushToast, isAutoServerFetchBlocked, noteServerFailure],
  );

  // Load cached/live unique price snapshot for the active league (used by filter tiering, dump loot & stash diff).
  useEffect(() => {
    if (!isDesktop && isAutoServerFetchBlocked(serverUrl)) return;
    let cancelled = false;
    void fetchUniqueMarketSnapshot(selectedLeague, { serverBaseUrl: serverUrl })
      .then((snap) => {
        if (!cancelled && snap.league.toLowerCase() === selectedLeague.toLowerCase()) {
          setUniqueMarketSnapshot(snap);
        }
      })
      .catch(() => {
        if (!isDesktop) noteServerFailure(serverUrl);
      });
    return () => {
      cancelled = true;
    };
  }, [isDesktop, selectedLeague, serverUrl, isAutoServerFetchBlocked, noteServerFailure]);

  // Silently discover active PoE 2 leagues on startup (desktop direct or self-hosted server).
  useEffect(() => {
    if (!isDesktop && isAutoServerFetchBlocked(serverUrl)) return;
    let cancelled = false;
    const loadLeagues = async () => {
      if (isDesktop) {
        const leagues = await fetchStandaloneDesktopLeagues();
        if (!cancelled && leagues.length > 0) {
          setAvailableLeagues(leagues);
        }
        return;
      }
      try {
        const res = await squadApi.marketLeagues(serverUrl);
        if (!cancelled && Array.isArray(res.leagues) && res.leagues.length > 0) {
          setAvailableLeagues(mergeDiscoveredLeagues(res.leagues, DEFAULT_LEAGUE_OPTIONS));
        }
      } catch {
        // Keep built-in defaults and avoid repeated connection-refused spam.
        noteServerFailure(serverUrl);
      }
    };
    void loadLeagues();
    return () => {
      cancelled = true;
    };
  }, [isDesktop, serverUrl, isAutoServerFetchBlocked, noteServerFailure]);

  // Auto-fetch live rates once per (serverUrl, selectedLeague) pair while letting newer manual refreshes win races.
  useEffect(() => {
    if (!isDesktop && isAutoServerFetchBlocked(serverUrl)) return;
    const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
    const autoKey = `${isDesktop ? 'desktop' : cleanUrl}|${selectedLeague}`;
    if (lastAutoFetchedKeyRef.current === autoKey) return;
    lastAutoFetchedKeyRef.current = autoKey;
    let cancelled = false;
    const requestSeq = ++marketRequestSeqRef.current;
    const initialRates = isDesktop
      ? fetchStandaloneDesktopMarketRates(selectedLeague, FALLBACK_MARKET)
      : squadApi.marketRates(serverUrl, selectedLeague);
    void initialRates
      .then((data) => {
        if (!cancelled && requestSeq === marketRequestSeqRef.current && (data?.isLive || data?.awaitingQuotes)) {
          setMarketRates(data);
        }
      })
      .catch(() => {
        /* The offline snapshot is already visible. */
        if (lastAutoFetchedKeyRef.current === autoKey) {
          lastAutoFetchedKeyRef.current = '';
        }
        if (!isDesktop) noteServerFailure(serverUrl);
      });
    return () => {
      cancelled = true;
    };
  }, [isDesktop, selectedLeague, serverUrl, isAutoServerFetchBlocked, noteServerFailure]);

  const addPriceAlert = useCallback(
    (itemId: string, itemNameKo: string, direction: 'below' | 'above', targetEx: number) => {
      if (!Number.isFinite(targetEx) || targetEx <= 0) return;
      setPriceAlerts((prev) => [
        { id: `al-${crypto.randomUUID()}`, itemId, itemNameKo, direction, targetEx },
        ...prev,
      ]);
      pushToast(
        'jade',
        `목표가 알림 등록 · ${itemNameKo}`,
        `${targetEx} 엑잘 ${direction === 'below' ? '이하 하락 시' : '이상 상승 시'} 강조 표시됩니다.`,
      );
    },
    [pushToast],
  );

  const deletePriceAlert = useCallback((id: string) => {
    setPriceAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  return {
    craftExchange,
    setCraftExchange,
    marketRates,
    marketRatesRef,
    uniqueMarketSnapshot,
    selectedLeague,
    selectedLeagueRef,
    listingCandidates,
    addListingCandidate,
    addListingCandidates,
    removeListingCandidate,
    availableLeagues,
    refreshMarketRates,
    priceAlerts,
    setPriceAlerts,
    addPriceAlert,
    deletePriceAlert,
  };
}
