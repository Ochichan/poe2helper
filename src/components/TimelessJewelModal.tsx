import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Copy,
  Database,
  Download,
  ExternalLink,
  RefreshCw,
  Save,
  Sparkles,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  TIMELESS_DESECRATED_MAX,
  TIMELESS_SEED_BOUNDS,
  calculateTimelessTribute,
  findTimelessNotableById,
  isValidTimelessSeed,
  listTimelessSocketsSorted,
  normalizeTimelessSocketOverride,
} from '../engine/timelessCatalog';
import { formatTimelessItemText, parseTimelessJewelText } from '../engine/timelessItemParser';
import { computeTimelessNetImpact, rankPoolNotablesForBuild } from '../engine/timelessRanker';
import {
  CompositeTimelessSeedProvider,
  LocalLedgerProvider,
  OpenLutBinaryProvider,
  SquadServerSeedProvider,
  resolveSeedFromTable,
} from '../engine/timelessSeedProvider';
import { buildTimelessReferenceUrls } from '../engine/timelessTrade';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { writeClipboard } from '../services/nativeBridge';
import { loadTimelessCatalog, type LoadedPob2Bundle } from '../services/pob2DataLoader';
import { searchTimelessSeedsAsync } from '../services/timelessSearchClient';
import type { AppStore } from '../store/useAppStore';
import { probeTimelessWithBuild } from '../store/usePobPrecise';
import type {
  Pob2TimelessSocketOverride,
  TimelessCatalog,
  TimelessFamily,
  TimelessLeader,
  TimelessPickStatConstraint,
  TimelessPoolNotableRank,
  TimelessProbeResult,
  TimelessSearchMode,
  TimelessSearchResponse,
  TimelessSeedTable,
} from '../types/timeless';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import { TimelessJewelEmblem } from './TimelessJewelEmblem';
import { TimelessRadiusPreview } from './TimelessRadiusPreview';
import { TimelessScatterMap } from './TimelessScatterMap';
import { TimelessTradeDock } from './TimelessTradeDock';
import { useDismiss } from './useDismiss';
import { useModalFocus } from './useModalFocus';
import './timelessJewelModal.css';

export interface TimelessJewelModalProps {
  open: boolean;
  onClose: () => void;
  store: AppStore;
  bundle: LoadedPob2Bundle;
  initialSocketId?: string | null;
  /** Optional pre-loaded catalog (primarily for synchronous unit tests). */
  initialCatalog?: TimelessCatalog | null;
  /** Optional injected seed provider (primarily for unit tests). */
  initialProvider?: {
    local: LocalLedgerProvider;
    lut: OpenLutBinaryProvider;
    squad?: SquadServerSeedProvider;
  } | null;
  /** Optional injected probe result (primarily for unit tests). */
  initialProbe?: TimelessProbeResult | null;
}

function fmtSigned(v: number): string {
  if (Math.abs(v) < 0.5) return '0';
  const sign = v > 0 ? '+' : '';
  if (Math.abs(v) >= 1000) return `${sign}${(v / 1000).toFixed(1)}k`;
  return `${sign}${Math.round(v)}`;
}

function fmtSignedPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  if (Math.abs(v) < 0.05) return '0.0%';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(1)}%`;
}

function deltaToneClass(v: number, pct?: number | null): 'pos' | 'neg' | 'zero' {
  if (pct !== undefined && (pct === null || !Number.isFinite(pct) || Math.abs(pct) < 0.05)) {
    return 'zero';
  }
  if (v > 0.001) return 'pos';
  if (v < -0.001) return 'neg';
  return 'zero';
}

function combinedImpactTone(netDps: number, netEhp: number): 'pos' | 'neg' | 'zero' {
  const dpsPos = netDps >= 0.5;
  const dpsNeg = netDps <= -0.5;
  const ehpPos = netEhp >= 0.5;
  const ehpNeg = netEhp <= -0.5;
  if ((dpsNeg && !ehpPos) || (ehpNeg && !dpsPos)) return 'neg';
  if ((dpsPos && !ehpNeg) || (ehpPos && !dpsNeg)) return 'pos';
  return 'zero';
}

function PoolDeltaBadges({ item }: { item: TimelessPoolNotableRank }) {
  const hasDps = item.dpsPct !== null && Number.isFinite(item.dpsPct) && Math.abs(item.dpsPct) >= 0.05;
  const hasEhp = item.ehpPct !== null && Number.isFinite(item.ehpPct) && Math.abs(item.ehpPct) >= 0.05;
  if (!hasDps && !hasEhp) {
    if (!item.parsed) {
      return <span className="tl-delta-pill warn">미파싱</span>;
    }
    const measured =
      (item.dpsPct !== null && Number.isFinite(item.dpsPct)) ||
      (item.ehpPct !== null && Number.isFinite(item.ehpPct));
    return <span className="tl-delta-pill zero">{measured ? '0.0%' : '—'}</span>;
  }
  return (
    <span className="tl-pool-deltas" title={!item.parsed ? '일부 보조 스탯은 PoB2 미파싱 (실측 가능 옵션 반영)' : undefined}>
      {hasDps && (
        <span className={`tl-delta-pill ${(item.dpsPct ?? 0) > 0 ? 'pos' : 'neg'}`}>
          DPS {fmtSignedPct(item.dpsPct)}
        </span>
      )}
      {hasEhp && (
        <span className={`tl-delta-pill ${(item.ehpPct ?? 0) > 0 ? 'ehp-pos' : 'neg'}`}>
          EHP {fmtSignedPct(item.ehpPct)}
        </span>
      )}
      {!item.parsed && <span className="tl-delta-pill warn">부분</span>}
    </span>
  );
}

function isExactTimelessOverrideMatch(
  equipped: Pob2TimelessSocketOverride | null,
  current: {
    family: TimelessFamily;
    seed: number | null;
    leader: TimelessLeader | null;
    desecratedIds: readonly string[];
    manualTribute: number | null;
    conqueredNotables: Record<string, string>;
  },
): boolean {
  if (!equipped || current.seed === null || current.leader === null) return false;
  if (equipped.family !== current.family) return false;
  if (equipped.seed !== current.seed) return false;
  if (equipped.leader !== current.leader) return false;
  const eqDesecrated = equipped.family === 'hate' ? (equipped.desecrated ?? []) : [];
  const curDesecrated = current.family === 'hate' ? current.desecratedIds : [];
  if (eqDesecrated.length !== curDesecrated.length) return false;
  for (let i = 0; i < eqDesecrated.length; i += 1) {
    if (eqDesecrated[i] !== curDesecrated[i]) return false;
  }
  const eqTribute = equipped.family === 'hate' ? (equipped.tributeOverride ?? null) : null;
  const curTribute = current.family === 'hate' ? current.manualTribute : null;
  if (eqTribute !== curTribute) return false;
  const eqEntries = Object.entries(equipped.conqueredNotables);
  const curKeys = Object.keys(current.conqueredNotables);
  if (eqEntries.length !== curKeys.length) return false;
  for (const [k, v] of eqEntries) {
    if (current.conqueredNotables[k] !== v) return false;
  }
  return true;
}

export function TimelessJewelModal({
  open,
  onClose,
  store,
  bundle,
  initialSocketId = null,
  initialCatalog = null,
  initialProvider = null,
  initialProbe = null,
}: TimelessJewelModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const lutFileInputRef = useRef<HTMLInputElement | null>(null);
  const ledgerFileInputRef = useRef<HTMLInputElement | null>(null);
  const mapRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const inspectLookupGenRef = useRef(0);

  useDismiss(open, onClose, null);
  useModalFocus(open, dialogRef);

  const [catalog, setCatalog] = useState<TimelessCatalog | null>(initialCatalog);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const squadConnRef = useRef({ serverUrl: store.serverUrl, token: store.squadToken ?? null });
  squadConnRef.current = { serverUrl: store.serverUrl, token: store.squadToken ?? null };
  const isSquadLoggedIn = Boolean(store.squadToken);
  const [squadSyncing, setSquadSyncing] = useState(false);

  const providerRef = useRef<{
    local: LocalLedgerProvider;
    lut: OpenLutBinaryProvider;
    squad: SquadServerSeedProvider;
    composite: CompositeTimelessSeedProvider;
  } | null>(null);

  if (catalog && !providerRef.current) {
    const local = initialProvider?.local ?? new LocalLedgerProvider(catalog);
    const lut = initialProvider?.lut ?? new OpenLutBinaryProvider();
    const squad = initialProvider?.squad ?? new SquadServerSeedProvider(catalog, () => squadConnRef.current);
    providerRef.current = { local, lut, squad, composite: new CompositeTimelessSeedProvider(local, lut, squad) };
  }

  // Clear cached squad seeds whenever server URL or auth token changes
  useEffect(() => {
    providerRef.current?.squad.clearCache();
    setProviderTick((t) => t + 1);
  }, [store.serverUrl, store.squadToken]);

  useEffect(() => {
    if (!open || catalog) return;
    let alive = true;
    void loadTimelessCatalog()
      .then((loaded) => {
        if (!alive) return;
        setCatalog(loaded);
        setCatalogError(null);
      })
      .catch((err) => {
        if (!alive) return;
        setCatalogError(err instanceof Error ? err.message : '군단주얼 카탈로그를 불러오지 못했습니다.');
      });
    return () => {
      alive = false;
    };
  }, [open, catalog]);

  const pob = store.pob2State;
  const treeVersion: '1_0' | '0_5' = bundle.tree.version === '1_0' ? '1_0' : '0_5';
  const allocatedSet = useMemo(() => new Set(pob.allocatedNodeIds), [pob.allocatedNodeIds]);
  const equippedSocketIds = useMemo(
    () => new Set(Object.keys(pob.timelessOverrides ?? {})),
    [pob.timelessOverrides],
  );

  const sortedSockets = useMemo(
    () => (catalog ? listTimelessSocketsSorted(catalog, bundle.tree, pob.allocatedNodeIds, equippedSocketIds) : []),
    [catalog, bundle.tree, pob.allocatedNodeIds, equippedSocketIds],
  );

  const [socketId, setSocketId] = useState<string>(initialSocketId ?? '');
  const [family, setFamily] = useState<TimelessFamily>('heroic');
  const [mode, setMode] = useState<TimelessSearchMode>('best_dps');
  const [resultView, setResultView] = useState<'map' | 'list' | 'pool'>('map');
  const [leader, setLeader] = useState<TimelessLeader | null>(null);
  const [desecratedIds, setDesecratedIds] = useState<string[]>([]);
  const [desecratedDrawerOpen, setDesecratedDrawerOpen] = useState(false);
  const [desecratedSearch, setDesecratedSearch] = useState('');
  const [manualTribute, setManualTribute] = useState<number | null>(null);

  // Counted nodes for what-if radius analysis
  const [countedNotableIds, setCountedNotableIds] = useState<Set<string>>(() => new Set());
  const [countedSmallIds, setCountedSmallIds] = useState<Set<string>>(() => new Set());

  // Pick stats state
  const [pickConstraints, setPickConstraints] = useState<Record<string, number>>({});
  const [pickMinTotal, setPickMinTotal] = useState(1);
  const [pickFilterText, setPickFilterText] = useState('');

  // Seed table & search results
  const [providerTick, setProviderTick] = useState(0);
  const [seedTable, setSeedTable] = useState<TimelessSeedTable | null>(null);
  const [searchPage, setSearchPage] = useState(0);
  const [searchRes, setSearchRes] = useState<TimelessSearchResponse | null>(null);
  const [selectedSeed, setSelectedSeed] = useState<number | null>(null);
  const [pickedSeeds, setPickedSeeds] = useState<Set<number>>(() => new Set());
  const [expandedGroupSig, setExpandedGroupSig] = useState<string | null>(null);

  // Manual inspect / record state
  const [pasteText, setPasteText] = useState('');
  const [inspectSeedInput, setInspectSeedInput] = useState('');
  const [inspectNotables, setInspectNotables] = useState<Record<string, string>>({});
  const [focusedNotableId, setFocusedNotableId] = useState<string | null>(null);

  // Live PoB2 probe state
  const [probe, setProbe] = useState<TimelessProbeResult | null>(initialProbe);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probeNonce, setProbeNonce] = useState(0);

  // Initialize selected socket when opening the modal
  useEffect(() => {
    if (!open || sortedSockets.length === 0) return;
    const requested =
      initialSocketId && sortedSockets.some((s) => s.socket.socketId === initialSocketId)
        ? initialSocketId
        : sortedSockets[0].socket.socketId;
    setSocketId(requested);
  }, [open, initialSocketId, sortedSockets.length]);

  const activeSocketChoice = useMemo(
    () => sortedSockets.find((s) => s.socket.socketId === socketId) ?? sortedSockets[0] ?? null,
    [sortedSockets, socketId],
  );
  const activeSocket = activeSocketChoice?.socket ?? null;
  const activeSocketContextRef = useRef({ socketId: activeSocket?.socketId ?? '', family });
  activeSocketContextRef.current = { socketId: activeSocket?.socketId ?? '', family };
  const equippedInSocket: Pob2TimelessSocketOverride | null =
    activeSocket ? pob.timelessOverrides?.[activeSocket.socketId] ?? null : null;
  const equippedInSocketRef = useRef<Pob2TimelessSocketOverride | null>(equippedInSocket);
  equippedInSocketRef.current = equippedInSocket;

  // Synchronize counted nodes and socket-specific jewel settings whenever modal opens or socket changes
  useEffect(() => {
    if (!open || !activeSocket) return;
    if (socketId && activeSocket.socketId !== socketId) return;
    inspectLookupGenRef.current += 1;
    const allocNotables = activeSocket.notableIds.filter((id) => allocatedSet.has(id));
    setCountedNotableIds(new Set(allocNotables.length > 0 ? allocNotables : activeSocket.notableIds.slice(0, 6)));
    const allocSmalls = [...activeSocket.smallIds, ...activeSocket.attributeSmallIds].filter((id) =>
      allocatedSet.has(id),
    );
    setCountedSmallIds(new Set(allocSmalls));
    setSearchPage(0);
    setPickedSeeds(new Set());
    setPickConstraints({});
    setExpandedGroupSig(null);
    setFocusedNotableId(null);
    setPasteText('');

    const existing = pob.timelessOverrides?.[activeSocket.socketId];
    if (existing) {
      setFamily(existing.family);
      setLeader(existing.leader);
      setDesecratedIds(existing.desecrated ? [...existing.desecrated] : []);
      setManualTribute(existing.tributeOverride ?? null);
      setInspectSeedInput(String(existing.seed));
      setInspectNotables({ ...existing.conqueredNotables });
      setSelectedSeed(existing.seed);
    } else {
      setLeader(null);
      setDesecratedIds([]);
      setManualTribute(null);
      setInspectNotables({});
      setSelectedSeed(null);
      setInspectSeedInput('');
    }
  }, [open, activeSocket?.socketId, socketId]);

  // Reset leader / desecrated / manual tribute when switching family
  const handleChangeFamily = (nextFamily: TimelessFamily) => {
    if (nextFamily === family) return;
    inspectLookupGenRef.current += 1;
    setFamily(nextFamily);
    setLeader(null);
    setDesecratedIds([]);
    setDesecratedDrawerOpen(false);
    setManualTribute(null);
    setPickConstraints({});
    setSearchPage(0);
    setPickedSeeds(new Set());
    setSelectedSeed(null);
    setExpandedGroupSig(null);
    setInspectNotables({});
    setInspectSeedInput('');
  };

  // Compute Undying Hate Tribute breakdown
  const tributeBreakdown = useMemo(() => {
    if (!activeSocket) return { total: 0, smallCount: 0, attributeCount: 0, replacedSmallIds: [] };
    return calculateTimelessTribute(activeSocket, countedSmallIds);
  }, [activeSocket, countedSmallIds]);
  const effectiveTribute = family === 'hate' ? (manualTribute ?? tributeBreakdown.total) : 0;

  // Refresh active socket's shared squad seeds when logged into a squad server
  useEffect(() => {
    if (!open || !catalog || !activeSocket || !providerRef.current || !store.squadToken) return;
    const controller = new AbortController();
    void providerRef.current.squad
      .refreshSocket(treeVersion, activeSocket.socketId, family, controller.signal)
      .then(() => {
        if (!controller.signal.aborted) setProviderTick((t) => t + 1);
      })
      .catch(() => {
        // Offline or unreachable self-hosted squad server — continue silently with local + LUT.
      });
    return () => controller.abort();
  }, [open, catalog, treeVersion, activeSocket?.socketId, family, store.serverUrl, store.squadToken]);

  // Load socket seed table from CompositeTimelessSeedProvider (clearing stale table immediately on switch)
  useEffect(() => {
    if (!open || !catalog || !activeSocket || !providerRef.current) {
      setSeedTable(null);
      return;
    }
    let alive = true;
    setSeedTable(null);
    setSearchRes(null);
    void providerRef.current.composite
      .getSocketTable(treeVersion, activeSocket.socketId, family)
      .then((tbl) => {
        if (!alive) return;
        setSeedTable(tbl);
      })
      .catch(() => {
        if (!alive) return;
        setSeedTable(null);
      });
    return () => {
      alive = false;
    };
  }, [open, catalog, treeVersion, activeSocket?.socketId, family, providerTick]);

  // Run live PoB2 timelessProbe whenever modal opens or socket/family/tribute changes (clearing stale probe)
  useEffect(() => {
    if (!open || !activeSocket || initialProbe) return;
    const controller = new AbortController();
    const lossNodeIds = [
      ...activeSocket.notableIds.filter((id) => allocatedSet.has(id)),
      ...activeSocket.keystoneIds.filter((id) => allocatedSet.has(id)),
      ...(family === 'hate' ? activeSocket.smallIds.filter((id) => allocatedSet.has(id)) : []),
    ]
      .map((id) => Number(id))
      .filter((n) => Number.isInteger(n));

    setProbe(null);
    setProbing(true);
    setProbeError(null);
    void probeTimelessWithBuild(
      pob,
      bundle,
      {
        family,
        extraTribute: family === 'hate' ? effectiveTribute : undefined,
        includeAllDesecrated: family === 'hate',
        includeKeystones: true,
        lossNodeIds,
      },
      controller.signal,
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setProbe(res);
        setProbing(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setProbe(null);
        setProbing(false);
        setProbeError(err instanceof Error ? err.message : 'PoB2 정밀 프로빙을 실행할 수 없습니다.');
      });

    return () => controller.abort();
  }, [open, activeSocket?.socketId, family, effectiveTribute, probeNonce, initialProbe]);

  const activeProbe = probe && probe.family === family ? probe : null;

  // Replaced small loss for Undying Hate
  const smallLosses = useMemo(() => {
    if (family !== 'hate' || !activeProbe) return { dps100: 0, ehp100: 0 };
    let dps100 = 0;
    let ehp100 = 0;
    for (const sid of tributeBreakdown.replacedSmallIds) {
      dps100 += activeProbe.lostDps100[sid] ?? 0;
      ehp100 += activeProbe.lostEhp100[sid] ?? 0;
    }
    return { dps100, ehp100 };
  }, [family, activeProbe, tributeBreakdown.replacedSmallIds]);

  const countedKeystoneNodeIds = useMemo(
    () => (activeSocket ? activeSocket.keystoneIds.filter((id) => allocatedSet.has(id)) : []),
    [activeSocket, allocatedSet],
  );
  const countedKeystoneCount = countedKeystoneNodeIds.length;

  // Reset pagination to page 0 whenever ranking filters/inputs change
  useEffect(() => {
    setSearchPage(0);
  }, [
    activeSocket?.socketId,
    family,
    mode,
    countedNotableIds,
    leader,
    desecratedIds,
    pickConstraints,
    pickMinTotal,
    effectiveTribute,
    activeProbe,
    seedTable,
  ]);

  // Rank seeds via Web Worker whenever inputs change
  useEffect(() => {
    if (
      !open ||
      !seedTable ||
      !activeSocket ||
      mode === 'inspect' ||
      seedTable.treeVersion !== treeVersion ||
      seedTable.socketId !== activeSocket.socketId ||
      seedTable.family !== family
    ) {
      setSearchRes(null);
      return;
    }
    let alive = true;
    const pickStats: TimelessPickStatConstraint[] = Object.entries(pickConstraints)
      .filter(([, cnt]) => cnt > 0)
      .slice(0, 6)
      .map(([legionId, minCount]) => ({ legionId, minCount }));

    void searchTimelessSeedsAsync(seedTable, {
      mode,
      family,
      socketId: activeSocket.socketId,
      selectedNodeIds: [...countedNotableIds],
      probe: activeProbe,
      leader,
      countedKeystoneCount,
      countedKeystoneNodeIds,
      desecratedIds: family === 'hate' ? desecratedIds : undefined,
      tribute: family === 'hate' ? effectiveTribute : undefined,
      replacedSmallLossDps100: smallLosses.dps100,
      replacedSmallLossEhp100: smallLosses.ehp100,
      pickStats,
      minTotalPickMatches: pickMinTotal,
      page: searchPage,
      pageSize: 30,
    }).then((res) => {
      if (!alive) return;
      setSearchRes(res);
      if (res.page !== searchPage) {
        setSearchPage(res.page);
      }
      setSelectedSeed((cur) => {
        if (res.groups.length === 0) {
          const eq = equippedInSocketRef.current;
          return seedTable.seeds.length === 0 && eq && eq.family === family && cur === eq.seed
            ? cur
            : null;
        }
        if (
          cur !== null &&
          (res.groups.some((g) => g.row.seed === cur) || res.scatterPoints.some((p) => p.seed === cur))
        ) {
          return cur;
        }
        return res.groups[0].row.seed;
      });
    });

    return () => {
      alive = false;
    };
  }, [
    open,
    seedTable,
    treeVersion,
    activeSocket?.socketId,
    mode,
    family,
    countedNotableIds,
    activeProbe,
    leader,
    countedKeystoneCount,
    countedKeystoneNodeIds,
    desecratedIds,
    effectiveTribute,
    smallLosses,
    pickConstraints,
    pickMinTotal,
    searchPage,
  ]);

  // Pool notable + Desecrated + Keystone rankings (always available via PoB2 probe)
  const poolRankings = useMemo(
    () =>
      catalog
        ? rankPoolNotablesForBuild(catalog, family, activeProbe, mode === 'best_ehp' ? 'ehp' : 'dps')
        : { notables: [], desecrated: [], keystones: [] },
    [catalog, family, activeProbe, mode],
  );

  // Max gain magnitude for subtle proportional impact bar on pool cards
  const maxPoolMagnitude = useMemo(() => {
    let max = 1;
    for (const n of poolRankings.notables) {
      const m = mode === 'best_ehp' ? Math.max(0, n.ehpPct ?? 0) : Math.max(0, n.dpsPct ?? 0);
      if (m > max) max = m;
    }
    return max;
  }, [poolRankings.notables, mode]);

  // Active group or manual inspect data for the right-side readout & radius preview
  const activeGroup = useMemo(() => {
    if (!searchRes || selectedSeed === null) return null;
    return searchRes.groups.find((g) => g.row.seed === selectedSeed) ?? null;
  }, [searchRes, selectedSeed]);

  const activeScatterPoint = useMemo(() => {
    if (!searchRes || selectedSeed === null) return null;
    return searchRes.scatterPoints.find((p) => p.seed === selectedSeed) ?? null;
  }, [searchRes, selectedSeed]);

  const activeSeedNumber = useMemo(() => {
    if (mode === 'inspect') {
      const n = Number(inspectSeedInput);
      return isValidTimelessSeed(family, n) ? n : null;
    }
    return activeGroup?.row.seed ?? selectedSeed;
  }, [mode, inspectSeedInput, family, activeGroup, selectedSeed]);

  const resolvedSelectedMap = useMemo(() => {
    if (
      mode === 'inspect' ||
      activeGroup ||
      selectedSeed === null ||
      !seedTable ||
      !activeSocket ||
      seedTable.socketId !== activeSocket.socketId ||
      seedTable.family !== family
    ) {
      return null;
    }
    return resolveSeedFromTable(seedTable, selectedSeed, {
      desecratedIds: family === 'hate' ? desecratedIds : undefined,
      selectedNodeIds: countedNotableIds,
    });
  }, [mode, activeGroup, selectedSeed, seedTable, activeSocket, family, desecratedIds, countedNotableIds]);

  const activeConqueredMap = useMemo(() => {
    if (mode === 'inspect') return inspectNotables;
    if (activeGroup) return activeGroup.row.conqueredNotables;
    if (resolvedSelectedMap) return resolvedSelectedMap;
    if (
      equippedInSocket &&
      equippedInSocket.family === family &&
      (selectedSeed === null || equippedInSocket.seed === selectedSeed)
    ) {
      return equippedInSocket.conqueredNotables;
    }
    return {};
  }, [mode, inspectNotables, activeGroup, resolvedSelectedMap, equippedInSocket, family, selectedSeed]);

  const activeImpact = useMemo(() => {
    if (mode !== 'inspect' && activeGroup) {
      return {
        dpsDelta: activeGroup.row.dpsDelta,
        dpsPct: activeGroup.row.dpsPct,
        ehpDelta: activeGroup.row.ehpDelta,
        ehpPct: activeGroup.row.ehpPct,
        nodeImpacts: activeGroup.row.nodeImpacts,
      };
    }
    return computeTimelessNetImpact({
      conqueredNotables: activeConqueredMap,
      selectedNodeIds: [...countedNotableIds],
      probe: activeProbe,
      leader,
      countedKeystoneCount,
      countedKeystoneNodeIds,
      replacedSmallLossDps100: smallLosses.dps100,
      replacedSmallLossEhp100: smallLosses.ehp100,
      tribute: family === 'hate' ? effectiveTribute : undefined,
    });
  }, [
    mode,
    activeGroup,
    activeConqueredMap,
    countedNotableIds,
    activeProbe,
    leader,
    countedKeystoneCount,
    countedKeystoneNodeIds,
    smallLosses,
    family,
    effectiveTribute,
  ]);

  const handleToggleNotable = useCallback((nid: string) => {
    setCountedNotableIds((prev) => {
      const next = new Set(prev);
      if (next.has(nid)) next.delete(nid);
      else next.add(nid);
      return next;
    });
  }, []);

  const handleToggleSmall = useCallback((nid: string) => {
    setManualTribute(null);
    setCountedSmallIds((prev) => {
      const next = new Set(prev);
      if (next.has(nid)) next.delete(nid);
      else next.add(nid);
      return next;
    });
  }, []);

  const handleApplyPreset = useCallback(
    (preset: 'allocated' | 'all' | 'clear') => {
      if (!activeSocket) return;
      if (preset === 'allocated') {
        setCountedNotableIds(new Set(activeSocket.notableIds.filter((id) => allocatedSet.has(id))));
        setCountedSmallIds(
          new Set([...activeSocket.smallIds, ...activeSocket.attributeSmallIds].filter((id) => allocatedSet.has(id))),
        );
      } else if (preset === 'all') {
        setCountedNotableIds(new Set(activeSocket.notableIds));
        setCountedSmallIds(new Set([...activeSocket.smallIds, ...activeSocket.attributeSmallIds]));
      } else {
        setCountedNotableIds(new Set());
        setCountedSmallIds(new Set());
      }
      setManualTribute(null);
    },
    [activeSocket, allocatedSet],
  );

  const handleFocusNotableRow = useCallback((nid: string) => {
    setFocusedNotableId(nid);
    mapRowRefs.current[nid]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, []);

  const handleParsePastedJewel = async () => {
    const parsed = parseTimelessJewelText(pasteText, catalog);
    if (!parsed) {
      store.pushToast('crimson', '군단주얼 파싱 실패', '한글/영문 영웅적인 비극 또는 죽지 않는 증오 아이템 원문을 붙여넣어 주세요.');
      return;
    }
    const gen = ++inspectLookupGenRef.current;
    setFamily(parsed.family);
    setLeader(parsed.leader);
    setDesecratedIds(parsed.desecratedIds);
    setInspectSeedInput(String(parsed.seed));
    setSelectedSeed(parsed.seed);
    setInspectNotables({});
    setMode('inspect');
    if (activeSocket && providerRef.current) {
      const resolved = await providerRef.current.composite.resolveSeed({
        treeVersion,
        socketId: activeSocket.socketId,
        family: parsed.family,
        seed: parsed.seed,
      });
      if (inspectLookupGenRef.current !== gen) return;
      setInspectNotables(resolved ?? {});
    }
    store.pushToast(
      'jade',
      `${parsed.family === 'heroic' ? '영웅적인 비극' : '죽지 않는 증오'} #${parsed.seed} 인식`,
      `정복자 ${parsed.leader}${parsed.desecratedIds.length > 0 ? ` · 훼손 ${parsed.desecratedIds.length}줄` : ''} 반영 완료.`,
    );
  };

  const handleLookupInspectSeed = async () => {
    if (!activeSocket || !providerRef.current) return;
    const seedNum = Number(inspectSeedInput);
    if (!isValidTimelessSeed(family, seedNum)) {
      const b = TIMELESS_SEED_BOUNDS[family];
      store.pushToast('crimson', '시드 범위 오류', `${b.min} ~ ${b.max} 사이의 정수를 입력해 주세요.`);
      return;
    }
    const gen = ++inspectLookupGenRef.current;
    setSelectedSeed(seedNum);
    setInspectNotables({});
    const found = await providerRef.current.composite.resolveSeed({
      treeVersion,
      socketId: activeSocket.socketId,
      family,
      seed: seedNum,
    });
    if (inspectLookupGenRef.current !== gen) return;
    if (found) {
      setInspectNotables(found);
      store.pushToast('jade', `시드 #${seedNum} 불러옴`, `정복 주요 노드 ${Object.keys(found).length}개를 불러왔습니다.`);
    } else {
      setInspectNotables({});
      store.pushToast('gold', `미등록 시드 #${seedNum}`, '아래 목록에서 인게임 확인 결과를 선택해 로컬 장부에 저장할 수 있습니다.');
    }
  };

  const handleSaveInspectSeed = async () => {
    if (!activeSocket || !providerRef.current) return;
    const seedNum = Number(inspectSeedInput);
    if (!isValidTimelessSeed(family, seedNum)) {
      const b = TIMELESS_SEED_BOUNDS[family];
      store.pushToast('crimson', '시드 범위 오류', `${b.min} ~ ${b.max} 사이의 정수를 입력해 주세요.`);
      return;
    }
    const nonEmpty: Record<string, string> = {};
    for (const [nid, lid] of Object.entries(inspectNotables)) {
      if (lid && !lid.startsWith('abyss_notable_override_')) nonEmpty[nid] = lid;
    }
    if (Object.keys(nonEmpty).length === 0) {
      store.pushToast('crimson', '저장할 노드 없음', '최소 1개 이상의 정복 주요 패시브를 지정해 주세요.');
      return;
    }
    await providerRef.current.local.saveSeed({
      treeVersion,
      socketId: activeSocket.socketId,
      family,
      seed: seedNum,
      notables: nonEmpty,
      ...(leader ? { leader } : {}),
      source: 'manual',
    });
    setProviderTick((t) => t + 1);
    setSelectedSeed(seedNum);
    store.pushToast('jade', `로컬 장부 저장 · #${seedNum}`, `소켓 #${activeSocket.socketId} 주요 노드 ${Object.keys(nonEmpty).length}개를 저장했습니다.`);
  };

  const handleShareInspectSeedToSquad = async () => {
    if (!activeSocket || !providerRef.current) return;
    if (!store.squadToken) {
      store.pushToast('crimson', '스쿼드 로그인 필요', '파티·길드 탭에서 스쿼드 서버에 로그인한 뒤 시드를 공유할 수 있습니다.');
      return;
    }
    const seedNum = Number(inspectSeedInput);
    if (!isValidTimelessSeed(family, seedNum)) {
      const b = TIMELESS_SEED_BOUNDS[family];
      store.pushToast('crimson', '시드 범위 오류', `${b.min} ~ ${b.max} 사이의 정수를 입력해 주세요.`);
      return;
    }
    const nonEmpty: Record<string, string> = {};
    for (const [nid, lid] of Object.entries(inspectNotables)) {
      if (lid && !lid.startsWith('abyss_notable_override_')) nonEmpty[nid] = lid;
    }
    if (Object.keys(nonEmpty).length === 0) {
      store.pushToast('crimson', '공유할 노드 없음', '최소 1개 이상의 정복 주요 패시브를 지정해 주세요.');
      return;
    }
    const targetSocketId = activeSocket.socketId;
    const targetFamily = family;
    setSquadSyncing(true);
    try {
      await providerRef.current.local.saveSeed({
        treeVersion,
        socketId: targetSocketId,
        family: targetFamily,
        seed: seedNum,
        notables: nonEmpty,
        ...(leader ? { leader } : {}),
        source: 'manual',
      });
      const shared = await providerRef.current.squad.publishSeed({
        treeVersion,
        socketId: targetSocketId,
        family: targetFamily,
        seed: seedNum,
        notables: nonEmpty,
        ...(leader ? { leader } : {}),
      });
      setProviderTick((t) => t + 1);
      if (
        activeSocketContextRef.current.socketId === targetSocketId &&
        activeSocketContextRef.current.family === targetFamily
      ) {
        setSelectedSeed(seedNum);
      }
      store.pushToast(
        'jade',
        `스쿼드 시드 공유 완료 · #${seedNum}`,
        `소켓 #${targetSocketId} · 검증 ${shared.confirmations}명 · 파티원 전체 장부에 반영됨.`,
      );
    } catch (err) {
      store.pushToast('crimson', '스쿼드 공유 실패', err instanceof Error ? err.message : '스쿼드 서버 연결을 확인해 주세요.');
    } finally {
      setSquadSyncing(false);
    }
  };

  const handleSyncSquadSeeds = async () => {
    if (!activeSocket || !providerRef.current) return;
    if (!store.squadToken) {
      store.pushToast('gold', '스쿼드 미연결', '파티·길드 탭에서 스쿼드 서버에 로그인하면 팀원과 시드 장부를 동기화할 수 있습니다.');
      return;
    }
    setSquadSyncing(true);
    try {
      const localAll = await providerRef.current.local.listAll();
      const socketLocals = localAll.filter(
        (r) => r.treeVersion === treeVersion && r.socketId === activeSocket.socketId && r.family === family,
      );
      const pushed = socketLocals.length > 0 ? await providerRef.current.squad.pushBatch(socketLocals) : { saved: 0, skipped: 0 };
      const pulled = await providerRef.current.squad.refreshSocket(treeVersion, activeSocket.socketId, family);
      setProviderTick((t) => t + 1);
      store.pushToast(
        'jade',
        '스쿼드 시드 동기화 완료',
        `업로드 ${pushed.saved}건 · 스쿼드 공유 시드 총 ${pulled.count.toLocaleString()}건 반영`,
      );
    } catch (err) {
      store.pushToast('crimson', '스쿼드 동기화 실패', err instanceof Error ? err.message : '스쿼드 서버 응답을 확인해 주세요.');
    } finally {
      setSquadSyncing(false);
    }
  };

  const handleEquipActiveSeed = () => {
    if (!activeSocket || !catalog) return;
    if (activeSeedNumber === null || !isValidTimelessSeed(family, activeSeedNumber)) {
      store.pushToast('crimson', '시드 미선택', '장착할 유효한 시드를 먼저 선택하거나 입력해 주세요.');
      return;
    }
    if (!leader) {
      store.pushToast('crimson', '정복자(키스톤) 미선택', '우측 상단 정복자 버튼에서 장착할 정복자를 먼저 선택해 주세요.');
      return;
    }
    const normalized = normalizeTimelessSocketOverride({
      family,
      seed: activeSeedNumber,
      leader,
      ...(family === 'hate' && desecratedIds.length > 0 ? { desecrated: desecratedIds } : {}),
      ...(family === 'hate' && manualTribute !== null ? { tributeOverride: manualTribute } : {}),
      conqueredNotables: activeConqueredMap,
    });
    if (!normalized) {
      store.pushToast('crimson', '장착 불가', '시드 번호와 정복자 설정을 확인해 주세요.');
      return;
    }
    store.setPob2TimelessOverride(activeSocket.socketId, normalized);
  };

  const handleCopyItemText = async () => {
    if (!catalog) return;
    if (activeSeedNumber === null || !isValidTimelessSeed(family, activeSeedNumber)) {
      store.pushToast('crimson', '시드 미선택', '복사할 유효한 시드를 먼저 선택하거나 입력해 주세요.');
      return;
    }
    if (!leader) {
      store.pushToast('crimson', '정복자(키스톤) 미선택', '아이템 텍스트를 생성할 정복자를 먼저 선택해 주세요.');
      return;
    }
    const text = formatTimelessItemText({
      family,
      seed: activeSeedNumber,
      leader,
      desecratedIds: family === 'hate' ? desecratedIds : undefined,
      catalog,
    });
    await writeClipboard(text);
    store.pushToast('jade', 'PoB2 아이템 텍스트 복사 완료', `${family === 'heroic' ? 'Heroic Tragedy' : 'Undying Hate'} #${activeSeedNumber} (${leader})`);
  };

  const handleCopySeedNumber = async () => {
    if (activeSeedNumber === null) return;
    const ok = await writeClipboard(String(activeSeedNumber));
    store.pushToast(ok ? 'jade' : 'crimson', ok ? `시드 #${activeSeedNumber} 복사됨` : '복사 실패', ok ? '클립보드에 시드 번호를 복사했습니다.' : '클립보드 권한을 확인해 주세요.');
  };

  const handleExportLedger = async () => {
    if (!providerRef.current) return;
    const json = await providerRef.current.local.exportLedgerJson();
    if (typeof window !== 'undefined' && typeof Blob !== 'undefined') {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wraeclast-timeless-ledger-${treeVersion}.json`;
      a.click();
      URL.revokeObjectURL(url);
    }
    store.pushToast('jade', '시드 장부 내보내기 완료', 'JSON 파일로 백업했습니다.');
  };

  const handleImportLedgerFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !providerRef.current) return;
    const text = await file.text();
    const res = await providerRef.current.local.importLedgerJson(text);
    setProviderTick((t) => t + 1);
    store.pushToast(
      res.imported > 0 ? 'jade' : 'crimson',
      `시드 장부 가져오기 (${res.imported}건)`,
      res.errors[0] ?? `가져옴 ${res.imported}건 · 건너뜀 ${res.skipped}건`,
    );
  };

  const handleLoadLutFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !providerRef.current || !catalog) return;
    try {
      if (file.name.toLowerCase().endsWith('.bin')) {
        const buf = await file.arrayBuffer();
        const tbl = await providerRef.current.lut.loadBinary(buf, catalog);
        setProviderTick((t) => t + 1);
        store.pushToast('jade', '오픈 LUT (.bin) 로드 완료', `소켓 #${tbl.socketId} · ${tbl.seeds.length.toLocaleString()}개 시드 활성화`);
      } else {
        const text = await file.text();
        const tables = providerRef.current.lut.loadJsonLut(text, catalog);
        setProviderTick((t) => t + 1);
        store.pushToast('jade', '오픈 LUT (.json) 로드 완료', `소켓 ${tables.length}개 테이블 로드됨`);
      }
    } catch (err) {
      store.pushToast('crimson', 'LUT 로드 실패', err instanceof Error ? err.message : '파일 포맷을 확인해 주세요.');
    }
  };

  const togglePickSeed = (seed: number) => {
    setPickedSeeds((prev) => {
      const next = new Set(prev);
      if (next.has(seed)) next.delete(seed);
      else next.add(seed);
      return next;
    });
  };

  const handleSelectSearchSeed = useCallback(
    (seed: number) => {
      setSelectedSeed(seed);
      if (searchRes && !searchRes.groups.some((g) => g.row.seed === seed)) {
        const scatterIdx = searchRes.scatterPoints.findIndex((p) => p.seed === seed);
        if (scatterIdx >= 0) {
          const targetPage = Math.floor(scatterIdx / searchRes.pageSize);
          if (targetPage !== searchPage) {
            setSearchPage(targetPage);
          }
        }
      }
    },
    [searchRes, searchPage],
  );

  const handleBoxPickSeeds = (seeds: number[], additive: boolean) => {
    setPickedSeeds((prev) => {
      const next = additive ? new Set(prev) : new Set<number>();
      for (const s of seeds) next.add(s);
      return next;
    });
    if (seeds.length > 0) handleSelectSearchSeed(seeds[0]);
  };

  const pageSeeds = useMemo(() => (searchRes ? searchRes.groups.map((g) => g.row.seed) : []), [searchRes]);
  const activePageIdx = activeSeedNumber !== null ? pageSeeds.indexOf(activeSeedNumber) : -1;

  if (!open) return null;

  const isEquippedExact = isExactTimelessOverrideMatch(equippedInSocket, {
    family,
    seed: activeSeedNumber,
    leader,
    desecratedIds,
    manualTribute,
    conqueredNotables: activeConqueredMap,
  });

  const refUrls = buildTimelessReferenceUrls(family);
  const coverage = seedTable?.coverage;
  const knownSeeds = coverage?.knownSeeds ?? 0;
  const activePickEntries = Object.entries(pickConstraints).filter(([, cnt]) => cnt > 0);
  const mappedInspectCount = Object.values(inspectNotables).filter(Boolean).length;

  return (
    <div
      className="tl-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="tl-modal"
        data-family={family}
        role="dialog"
        aria-modal="true"
        aria-label="PoE 2 군단주얼 분석·검색 워크벤치"
        tabIndex={-1}
      >
        {/* ROW 1: Unified Workstation Header */}
        <header className="tl-header">
          <div className="tl-header-left">
            <h2 className="tl-title">
              <TimelessJewelEmblem family={family} size={22} />
              군단주얼 워크벤치
            </h2>

            <span className="tl-header-sep" aria-hidden="true" />

            {sortedSockets.length > 0 && (
              <select
                className="select tl-socket-select"
                aria-label="주얼 소켓 선택"
                value={activeSocket?.socketId ?? ''}
                onChange={(e) => {
                  setSocketId(e.target.value);
                  setSearchPage(0);
                  setPickedSeeds(new Set());
                }}
              >
                {sortedSockets.map((ch) => (
                  <option key={ch.socket.socketId} value={ch.socket.socketId}>
                    {ch.equipped ? '★ ' : ch.allocated ? '● ' : '○ '}
                    {ch.nearNameKo} 근처 ({ch.allocatedNotables}/{ch.totalNotables})
                  </option>
                ))}
              </select>
            )}

            <div className="tl-family-switch" role="group" aria-label="군단주얼 종류">
              <button
                type="button"
                data-fam="heroic"
                className={`tl-family-btn ${family === 'heroic' ? 'active' : ''}`}
                onClick={() => handleChangeFamily('heroic')}
              >
                <TimelessJewelEmblem family="heroic" size={14} />
                영웅적인 비극
                {equippedInSocket?.family === 'heroic' && <span className="tl-equipped-dot" title="현재 소켓에 장착됨" />}
              </button>
              <button
                type="button"
                data-fam="hate"
                className={`tl-family-btn ${family === 'hate' ? 'active' : ''}`}
                onClick={() => handleChangeFamily('hate')}
              >
                <TimelessJewelEmblem family="hate" size={14} />
                죽지 않는 증오
                {equippedInSocket?.family === 'hate' && <span className="tl-equipped-dot" title="현재 소켓에 장착됨" />}
              </button>
            </div>
          </div>

          <div className="tl-header-right">
            <span
              className={`tl-probe-pill num ${probing ? 'loading' : probeError ? 'error' : activeProbe ? 'ready' : ''}`}
              title={probeError ?? undefined}
            >
              <span className="tl-probe-dot" />
              <Sparkles size={11} />
              {probing
                ? 'PoB2 실측 프로빙 중…'
                : probeError
                  ? 'PoB2 실측 실패'
                  : activeProbe
                    ? `PoB2 실측 완료 (${activeProbe.dpsMetric} · ${Math.round(activeProbe.ms)}ms)`
                    : 'PoB2 실측 대기'}
            </span>
            <button
              type="button"
              className="tl-icon-btn"
              aria-label="다시 실측"
              title="PoB2 정밀 프로빙 다시 실행"
              disabled={probing}
              onClick={() => setProbeNonce((n) => n + 1)}
            >
              <RefreshCw size={13} />
            </button>
            <button type="button" className="tl-icon-btn" aria-label="닫기" onClick={onClose}>
              <X size={15} />
            </button>
          </div>
        </header>

        {/* ROW 2: PoE2Way Underline Mode Tabs + Contextual Undying Hate Controls */}
        <div className="tl-modebar">
          <div className="tl-mode-tabs" role="tablist" aria-label="군단주얼 모드">
            {(
              [
                ['best_dps', '최고 DPS'],
                ['best_ehp', '최고 EHP'],
                ['pick_stats', '스탯 선택'],
                ['inspect', '시드 확인·기록'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                className={`tl-mode-tab ${mode === m ? 'active' : ''}`}
                onClick={() => {
                  setMode(m);
                  setSearchPage(0);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {family === 'hate' && (
            <div className="tl-hate-controls">
              <div
                className="tl-tribute-box"
                title={`일반 소형 ${tributeBreakdown.smallCount}개 × 5 + 능력치 ${tributeBreakdown.attributeCount}개 × 3 = ${tributeBreakdown.total}`}
              >
                <span className="tl-tribute-label">공물</span>
                <button
                  type="button"
                  className="tl-tribute-step"
                  aria-label="공물 5 감소"
                  onClick={() => setManualTribute(Math.max(0, effectiveTribute - 5))}
                >
                  −
                </button>
                <input
                  type="number"
                  className="tl-tribute-input num"
                  aria-label="공물 점수"
                  min={0}
                  max={500}
                  step={5}
                  value={effectiveTribute}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    setManualTribute(Number.isFinite(n) ? Math.max(0, Math.min(500, Math.round(n))) : 0);
                  }}
                />
                <button
                  type="button"
                  className="tl-tribute-step"
                  aria-label="공물 5 증가"
                  onClick={() => setManualTribute(Math.min(500, effectiveTribute + 5))}
                >
                  +
                </button>
                {manualTribute !== null && (
                  <button
                    type="button"
                    className="tl-quiet-btn"
                    onClick={() => setManualTribute(null)}
                    title="반경 내 선택된 소형 노드로 자동 계산"
                  >
                    자동 ({tributeBreakdown.total})
                  </button>
                )}
              </div>

              <button
                type="button"
                className={`tl-desecrated-btn ${desecratedDrawerOpen || desecratedIds.length > 0 ? 'active' : ''}`}
                onClick={() => setDesecratedDrawerOpen((v) => !v)}
              >
                훼손 오버라이드 ({desecratedIds.length}/{TIMELESS_DESECRATED_MAX})
              </button>
            </div>
          )}
        </div>

        {/* MAIN 2-COLUMN BODY */}
        {catalogError ? (
          <div style={{ padding: 24, color: 'var(--crimson)' }}>{catalogError}</div>
        ) : !catalog || !activeSocket ? (
          <div style={{ padding: 24, color: 'var(--text-muted)' }}>군단주얼 카탈로그를 불러오는 중…</div>
        ) : (
          <div className="tl-body">
            {/* LEFT WORKSPACE */}
            <div className="tl-left">
              {/* Desecrated 2-slot editor drawer (Undying Hate) */}
              {family === 'hate' && desecratedDrawerOpen && (
                <div className="tl-desecrated-drawer">
                  <div className="tl-desecrated-head">
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      <strong style={{ fontSize: 12.5, color: '#e9d5ff' }}>
                        훼손(Desecrated) 주요 패시브 (최대 2개 · 공물 100/200 조건)
                      </strong>
                      {effectiveTribute < 100 && (
                        <span className="tl-delta-pill warn num">
                          현재 공물 {effectiveTribute} (100 미만 비활성)
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 5 }}>
                      {desecratedIds.length === 2 && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setDesecratedIds(([a, b]) => [b, a])}
                        >
                          <ArrowLeftRight size={12} /> 순서 스왑
                        </button>
                      )}
                      {desecratedIds.length > 0 && (
                        <button type="button" className="btn btn-sm" onClick={() => setDesecratedIds([])}>
                          비우기
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="search"
                    className="input"
                    placeholder="훼손 노드 검색 (예: 못 박인 골수, Kingslayer, Spirit)…"
                    value={desecratedSearch}
                    onChange={(e) => setDesecratedSearch(e.target.value)}
                  />
                  <div className="tl-pool-grid">
                    {poolRankings.desecrated
                      .filter((d) => {
                        const q = desecratedSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          d.nameKo.toLowerCase().includes(q) ||
                          d.nameEn.toLowerCase().includes(q) ||
                          d.statsKo.some((s) => s.toLowerCase().includes(q))
                        );
                      })
                      .slice(0, 12)
                      .map((d) => {
                        const slotIdx = desecratedIds.indexOf(d.id);
                        const selected = slotIdx >= 0;
                        return (
                          <button
                            key={d.id}
                            type="button"
                            className={`tl-pool-card ${selected ? 'picked' : ''}`}
                            style={{ textAlign: 'left', cursor: 'pointer' }}
                            onClick={() => {
                              setDesecratedIds((prev) => {
                                if (prev.includes(d.id)) return prev.filter((x) => x !== d.id);
                                if (prev.length >= TIMELESS_DESECRATED_MAX) return [prev[0], d.id];
                                return [...prev, d.id];
                              });
                            }}
                          >
                            <div className="tl-pool-card-head">
                              <span className="tl-pool-card-title">
                                {selected && <span className="tl-micro-pill desecrated">#{slotIdx + 1}</span>}
                                <strong>{d.nameKo}</strong>
                              </span>
                              <PoolDeltaBadges item={d} />
                            </div>
                            <span className="tl-pool-card-stat">{d.statsKo[0]}</span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* Compact Single-Row Data Coverage & Utility Bar */}
              <div className="tl-coverage-banner">
                <div className="tl-coverage-meta">
                  <Database size={13} style={{ color: 'var(--tl-accent)' }} />
                  <span>
                    <strong style={{ color: 'var(--text-primary)' }}>{coverage?.labelKo ?? '로컬 시드 장부'}</strong>{' '}
                    <span className="num">
                      {knownSeeds.toLocaleString()} / {(coverage?.totalSeeds ?? 0).toLocaleString()}
                    </span>{' '}
                    시드
                  </span>
                  {coverage?.kind === 'full_lut' && <span className="tl-micro-pill alloc">전체 LUT</span>}
                </div>
                <div className="tl-coverage-actions">
                  <input
                    ref={lutFileInputRef}
                    type="file"
                    accept=".bin,.json"
                    style={{ display: 'none' }}
                    onChange={(e) => void handleLoadLutFile(e)}
                  />
                  <input
                    ref={ledgerFileInputRef}
                    type="file"
                    accept=".json"
                    style={{ display: 'none' }}
                    onChange={(e) => void handleImportLedgerFile(e)}
                  />
                  <button
                    type="button"
                    className="tl-quiet-btn"
                    disabled={!isSquadLoggedIn || squadSyncing}
                    title={
                      isSquadLoggedIn
                        ? '현재 소켓의 로컬 시드를 스쿼드 서버와 양방향 동기화'
                        : '파티·길드 탭에서 스쿼드 서버 로그인 후 사용 가능'
                    }
                    onClick={() => void handleSyncSquadSeeds()}
                  >
                    <Users size={12} /> {squadSyncing ? '동기화 중…' : '스쿼드 동기화'}
                  </button>
                  <button
                    type="button"
                    className="tl-quiet-btn"
                    onClick={() => lutFileInputRef.current?.click()}
                    title="오픈 LUT(.bin 또는 .json)를 불러와 전수 시드 검색 활성화"
                  >
                    <Upload size={12} /> LUT 불러오기
                  </button>
                  <button type="button" className="tl-quiet-btn" onClick={() => ledgerFileInputRef.current?.click()}>
                    <Upload size={12} /> 장부 가져오기
                  </button>
                  <button type="button" className="tl-quiet-btn" onClick={() => void handleExportLedger()}>
                    <Download size={12} /> 내보내기
                  </button>
                  <button
                    type="button"
                    className="tl-quiet-btn"
                    onClick={() => void openAllowedExternalUrl(refUrls.poe2dbKoUrl)}
                  >
                    <ExternalLink size={12} /> poe2db
                  </button>
                </div>
              </div>

              {/* MODE: INSPECT / RECORD */}
              {mode === 'inspect' && (
                <div className="tl-inspect-box">
                  <div className="tl-inspect-panel">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
                        인게임 Ctrl+C 주얼 텍스트 붙여넣기 (한글/영문 자동 인식)
                      </label>
                      <button type="button" className="btn btn-sm" onClick={() => void handleParsePastedJewel()}>
                        텍스트 파싱 적용
                      </button>
                    </div>
                    <textarea
                      className="tl-paste-area"
                      placeholder="예: 보라나의 핏줄이 행한 노래로 남을 공적 5112개 추모 … 또는 Remembrancing 5112 songworthy deeds by the line of Vorana"
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                    />
                    <div className="tl-inspect-toolbar">
                      <span style={{ color: 'var(--text-muted)', fontSize: 11.5, fontWeight: 600 }}>시드 번호</span>
                      <input
                        type="number"
                        className="tl-tribute-input num"
                        aria-label="시드 번호 입력"
                        placeholder={family === 'heroic' ? '100~8000' : '79~30977'}
                        style={{ width: 92, height: 27 }}
                        value={inspectSeedInput}
                        onChange={(e) => setInspectSeedInput(e.target.value)}
                      />
                      <button type="button" className="btn btn-sm" onClick={() => void handleLookupInspectSeed()}>
                        장부 조회
                      </button>
                      <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                        <button type="button" className="tl-cta-primary" onClick={() => void handleSaveInspectSeed()}>
                          <Save size={12} /> 로컬 장부에 저장
                        </button>
                        {isSquadLoggedIn && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={squadSyncing}
                            onClick={() => void handleShareInspectSeedToSquad()}
                          >
                            <Users size={12} /> 스쿼드 공유
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="tl-map-table">
                    <div className="tl-section-head">
                      <span className="tl-section-title">
                        반경 내 주요 패시브 변환 지정 ({activeSocket.notableIds.length}개) — 우측 반경 맵 클릭으로 이동
                      </span>
                      <span className={`tl-micro-pill num ${mappedInspectCount > 0 ? 'alloc' : ''}`}>
                        지정됨 {mappedInspectCount}/{activeSocket.notableIds.length}
                      </span>
                    </div>
                    {activeSocket.notableIds.map((nid) => {
                      const treeNode = bundle.tree.nodes[nid];
                      if (!treeNode) return null;
                      const chosen = inspectNotables[nid] ?? '';
                      const isDesec = chosen.startsWith('abyss_notable_override_');
                      const imp = activeImpact.nodeImpacts.find((i) => i.nodeId === nid);
                      const impTone = imp ? combinedImpactTone(imp.netDps, imp.netEhp) : 'zero';
                      const rowTone = chosen
                        ? isDesec
                          ? 'mapped desecrated'
                          : impTone === 'neg'
                            ? 'mapped neg'
                            : 'mapped'
                        : '';
                      return (
                        <div
                          key={nid}
                          ref={(el) => {
                            mapRowRefs.current[nid] = el;
                          }}
                          className={`tl-map-row ${rowTone} ${focusedNotableId === nid ? 'focused' : ''}`}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                            <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {localizePoe2NodeNameKo(treeNode)}
                            </strong>
                            {allocatedSet.has(nid) && <span className="tl-micro-pill alloc">할당</span>}
                          </div>
                          <select
                            className="select"
                            aria-label={`${localizePoe2NodeNameKo(treeNode)} 변환 노드`}
                            style={{ height: 28, fontSize: 12 }}
                            value={chosen}
                            onChange={(e) => {
                              inspectLookupGenRef.current += 1;
                              const val = e.target.value;
                              setInspectNotables((prev) => {
                                const next = { ...prev };
                                if (!val) delete next[nid];
                                else next[nid] = val;
                                return next;
                              });
                            }}
                          >
                            <option value="">(미지정)</option>
                            <optgroup label={family === 'heroic' ? '영웅적인 비극 주요 풀 (37)' : '죽지 않는 증오 주요 풀 (29)'}>
                              {poolRankings.notables.map((n) => (
                                <option key={n.id} value={n.id}>
                                  {n.nameKo} ({n.nameEn})
                                  {n.dpsPct !== null && Math.abs(n.dpsPct) >= 0.05 ? ` · DPS ${fmtSignedPct(n.dpsPct)}` : ''}
                                </option>
                              ))}
                            </optgroup>
                            {family === 'hate' && (
                              <optgroup label="훼손(Desecrated) 오버라이드 (25)">
                                {poolRankings.desecrated.map((d) => (
                                  <option key={d.id} value={d.id}>
                                    [훼손] {d.nameKo} ({d.nameEn})
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </select>
                          <span
                            className={`tl-delta-pill num ${impTone}`}
                            title="DPS / EHP 순변화"
                          >
                            {imp ? `${fmtSigned(imp.netDps)} / ${fmtSigned(imp.netEhp)}` : '—'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* MODE: PICK STATS */}
              {mode === 'pick_stats' && (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <input
                      type="search"
                      className="input"
                      style={{ flex: 1, minWidth: 180, height: 30, fontSize: 12.5 }}
                      placeholder="목표 주요 패시브 검색 (한글/영문/스탯)…"
                      value={pickFilterText}
                      onChange={(e) => setPickFilterText(e.target.value)}
                    />
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12,
                        color: 'var(--text-secondary)',
                      }}
                    >
                      최소 총합
                      <input
                        type="number"
                        className="tl-tribute-input num"
                        style={{ height: 28 }}
                        min={0}
                        max={12}
                        value={pickMinTotal}
                        onChange={(e) => setPickMinTotal(Math.max(0, Math.min(12, Number(e.target.value) || 0)))}
                      />
                    </label>
                    {activePickEntries.length > 0 && (
                      <button type="button" className="btn btn-sm" onClick={() => setPickConstraints({})}>
                        선택 초기화
                      </button>
                    )}
                  </div>

                  {activePickEntries.length > 0 && (
                    <div className="tl-pick-active-chips">
                      <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>
                        선택됨 ({activePickEntries.length}/6):
                      </span>
                      {activePickEntries.map(([lid, cnt]) => {
                        const info = findTimelessNotableById(catalog, lid);
                        return (
                          <button
                            key={lid}
                            type="button"
                            className="tl-pick-chip"
                            onClick={() =>
                              setPickConstraints((prev) => {
                                const next = { ...prev };
                                delete next[lid];
                                return next;
                              })
                            }
                          >
                            <span>
                              {info?.nameKo ?? lid} {cnt}+
                            </span>
                            <X size={11} />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="tl-pool-grid">
                    {poolRankings.notables
                      .filter((n) => {
                        const q = pickFilterText.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          n.nameKo.toLowerCase().includes(q) ||
                          n.nameEn.toLowerCase().includes(q) ||
                          n.statsKo.some((s) => s.toLowerCase().includes(q))
                        );
                      })
                      .map((n) => {
                        const cnt = pickConstraints[n.id] ?? 0;
                        const activeCount = activePickEntries.length;
                        return (
                          <div key={n.id} className={`tl-pool-card ${cnt > 0 ? 'picked' : ''}`}>
                            <div className="tl-pool-card-head">
                              <span className="tl-pool-card-title">
                                <strong>{n.nameKo}</strong>
                              </span>
                              <PoolDeltaBadges item={n} />
                            </div>
                            <div className="tl-pool-card-stat">{n.statsKo[0]}</div>
                            <div className="tl-pool-stepper">
                              <span className="tl-pool-en" title={n.nameEn}>
                                {n.nameEn}
                              </span>
                              <div className="tl-stepper-pill">
                                <button
                                  type="button"
                                  className="tl-stepper-btn"
                                  aria-label={`${n.nameKo} 개수 감소`}
                                  disabled={cnt <= 0}
                                  onClick={() =>
                                    setPickConstraints((prev) => {
                                      const next = { ...prev };
                                      if (cnt <= 1) delete next[n.id];
                                      else next[n.id] = cnt - 1;
                                      return next;
                                    })
                                  }
                                >
                                  −
                                </button>
                                <span className={`tl-stepper-val num ${cnt > 0 ? 'active' : ''}`}>
                                  {cnt > 0 ? `${cnt}+` : 'Any'}
                                </span>
                                <button
                                  type="button"
                                  className="tl-stepper-btn"
                                  aria-label={`${n.nameKo} 개수 증가`}
                                  disabled={cnt === 0 && activeCount >= 6}
                                  onClick={() => setPickConstraints((prev) => ({ ...prev, [n.id]: cnt + 1 }))}
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </>
              )}

              {/* RESULTS: MAP / LIST / POOL RANKING */}
              {mode !== 'inspect' && (
                <>
                  <div className="tl-result-bar">
                    <div className="tl-subtabs" role="group" aria-label="결과 보기 전환">
                      <button
                        type="button"
                        className={`tl-subtab ${resultView === 'map' ? 'active' : ''}`}
                        onClick={() => setResultView('map')}
                      >
                        2D 산점도 맵
                      </button>
                      <button
                        type="button"
                        className={`tl-subtab ${resultView === 'list' ? 'active' : ''}`}
                        onClick={() => setResultView('list')}
                      >
                        시드 목록 ({searchRes?.totalGroups ?? 0})
                      </button>
                      <button
                        type="button"
                        className={`tl-subtab ${resultView === 'pool' ? 'active' : ''}`}
                        onClick={() => setResultView('pool')}
                      >
                        빌드 스탯 랭킹 ({poolRankings.notables.length})
                      </button>
                    </div>
                    {searchRes && (
                      <span className="num" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        매칭 {searchRes.totalMatchedSeeds.toLocaleString()}시드 · {searchRes.totalGroups.toLocaleString()}그룹 ({searchRes.ms.toFixed(1)}ms)
                      </span>
                    )}
                  </div>

                  {resultView === 'map' && searchRes && searchRes.scatterPoints.length > 0 && (
                    <TimelessScatterMap
                      points={searchRes.scatterPoints}
                      catalog={catalog}
                      selectedSeed={activeSeedNumber}
                      pickedSeeds={pickedSeeds}
                      onSelectSeed={handleSelectSearchSeed}
                      onBoxPickSeeds={handleBoxPickSeeds}
                    />
                  )}

                  {resultView !== 'pool' && (!searchRes || searchRes.groups.length === 0) && (
                    <div className="tl-empty-callout">
                      <div className="tl-empty-callout-copy">
                        <strong>
                          {knownSeeds === 0
                            ? '기록된 시드 없음 · 내 빌드 PoB2 주요 스탯 랭킹으로 먼저 목표를 확인하세요'
                            : '현재 조건에 맞는 시드가 없습니다'}
                        </strong>
                        <span>
                          {knownSeeds === 0
                            ? '시드 확인·기록에서 인게임 주얼을 붙여넣거나 오픈 LUT(.bin/.json)를 불러오면 2D DPS/EHP 산점도 랭킹이 활성화됩니다.'
                            : '선택된 주요 패시브 조건이나 최소 총합을 완화하면 더 많은 시드가 표시됩니다.'}
                        </span>
                      </div>
                      <div className="tl-empty-callout-actions">
                        <button type="button" className="tl-cta-primary" onClick={() => setMode('inspect')}>
                          시드 확인·기록
                        </button>
                        <button type="button" className="btn btn-sm" onClick={() => setResultView('pool')}>
                          전체 스탯 보기
                        </button>
                      </div>
                    </div>
                  )}

                  {resultView === 'list' && searchRes && searchRes.groups.length > 0 && (
                    <div className="tl-seed-list">
                      {searchRes.groups.map((g) => {
                        const isActive = g.row.seed === activeSeedNumber;
                        const isPicked = pickedSeeds.has(g.row.seed);
                        const expanded = expandedGroupSig === g.signature;
                        return (
                          <div
                            key={g.signature}
                            className={`tl-seed-card ${isActive ? 'active' : ''}`}
                            onClick={() => setSelectedSeed(g.row.seed)}
                          >
                            <div className="tl-seed-card-head">
                              <div className="tl-seed-id-group">
                                <input
                                  type="checkbox"
                                  aria-label={`시드 ${g.row.seed} 거래소 선택`}
                                  checked={isPicked}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={() => togglePickSeed(g.row.seed)}
                                />
                                <TimelessJewelEmblem family={family} size={15} />
                                <span className="tl-seed-num">#{g.row.seed}</span>
                                {g.count > 1 && (
                                  <button
                                    type="button"
                                    className="tl-quiet-btn num"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExpandedGroupSig(expanded ? null : g.signature);
                                    }}
                                  >
                                    동등 +{g.count - 1}
                                  </button>
                                )}
                              </div>
                              <div className="tl-pool-deltas">
                                <span className={`tl-delta-pill ${deltaToneClass(g.row.dpsDelta, g.row.dpsPct)}`}>
                                  DPS {fmtSignedPct(g.row.dpsPct)}
                                </span>
                                <span
                                  className={`tl-delta-pill ${
                                    deltaToneClass(g.row.ehpDelta, g.row.ehpPct) === 'pos'
                                      ? 'ehp-pos'
                                      : deltaToneClass(g.row.ehpDelta, g.row.ehpPct)
                                  }`}
                                >
                                  EHP {fmtSignedPct(g.row.ehpPct)}
                                </span>
                              </div>
                            </div>
                            <div className="tl-seed-tags">
                              {Object.entries(g.row.notableCounts).map(([lid, cnt]) => {
                                const info = findTimelessNotableById(catalog, lid);
                                const isDesec = lid.startsWith('abyss_notable_override_');
                                return (
                                  <span key={lid} className={`tl-micro-chip ${isDesec ? 'desecrated' : ''}`}>
                                    {info?.nameKo ?? lid}
                                    {cnt > 1 ? ` ×${cnt}` : ''}
                                  </span>
                                );
                              })}
                            </div>
                            {expanded && g.alternatives.length > 0 && (
                              <div className="num" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                동등 시드: {g.alternatives.slice(0, 20).map((s) => `#${s}`).join(', ')}
                                {g.alternatives.length > 20 ? ` 외 ${g.alternatives.length - 20}개` : ''}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {searchRes.totalGroups > searchRes.pageSize && (
                        <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginTop: 4 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={searchPage <= 0}
                            onClick={() => setSearchPage((p) => Math.max(0, p - 1))}
                          >
                            이전 페이지
                          </button>
                          <span className="num" style={{ fontSize: 12, alignSelf: 'center', color: 'var(--text-secondary)' }}>
                            {searchPage + 1} / {Math.ceil(searchRes.totalGroups / searchRes.pageSize)}
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={(searchPage + 1) * searchRes.pageSize >= searchRes.totalGroups}
                            onClick={() => setSearchPage((p) => p + 1)}
                          >
                            다음 페이지
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {(resultView === 'pool' || knownSeeds === 0) && (
                    <>
                      <div className="tl-section-head">
                        <span className="tl-section-title">
                          내 빌드 PoB2 실측 주요 패시브 랭킹 · {mode === 'best_ehp' ? 'EHP 순' : 'DPS 순'} (
                          {resultView === 'pool' ? `${poolRankings.notables.length}종` : `상위 12 / ${poolRankings.notables.length}종`})
                        </span>
                        {resultView !== 'pool' && poolRankings.notables.length > 12 && (
                          <button type="button" className="tl-quiet-btn" onClick={() => setResultView('pool')}>
                            전체 {poolRankings.notables.length}종 펼치기 →
                          </button>
                        )}
                      </div>
                      <div className="tl-pool-grid" aria-label="내 빌드 기준 군단주얼 주요 노드 랭킹">
                        {poolRankings.notables.slice(0, resultView === 'pool' ? 40 : 12).map((n, idx) => {
                          const primaryGain = mode === 'best_ehp' ? Math.max(0, n.ehpPct ?? 0) : Math.max(0, n.dpsPct ?? 0);
                          const barWidth = primaryGain > 0 ? Math.max(8, Math.min(100, (primaryGain / maxPoolMagnitude) * 100)) : 0;
                          const rankCls = idx === 0 ? 'r1' : idx === 1 ? 'r2' : idx === 2 ? 'r3' : '';
                          return (
                            <div key={n.id} className="tl-pool-card">
                              {barWidth > 0 && <div className="tl-pool-card-bar" style={{ width: `${barWidth}%` }} />}
                              <div className="tl-pool-card-head">
                                <span className="tl-pool-card-title">
                                  <span className={`tl-rank-badge ${rankCls}`}>{idx + 1}</span>
                                  <strong title={`${n.nameKo} (${n.nameEn})`}>{n.nameKo}</strong>
                                </span>
                                <PoolDeltaBadges item={n} />
                              </div>
                              <div className="tl-pool-card-stat">{n.statsKo.join(' / ')}</div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>

            {/* RIGHT PANEL: SOLVED EXILE READOUT HERO + ALWAYS-VISIBLE RADIUS PREVIEW */}
            <aside className="tl-right">
              <div className="tl-readout-card">
                <div className="tl-readout-hero">
                  <div className="tl-seed-nav">
                    <button
                      type="button"
                      className="tl-icon-btn"
                      aria-label="이전 시드"
                      disabled={activePageIdx <= 0}
                      onClick={() => setSelectedSeed(pageSeeds[activePageIdx - 1])}
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <button
                      type="button"
                      className="tl-seed-badge-btn num"
                      disabled={activeSeedNumber === null}
                      title={activeSeedNumber !== null ? '클릭하여 시드 번호 복사' : undefined}
                      onClick={() => void handleCopySeedNumber()}
                    >
                      <TimelessJewelEmblem family={family} size={15} />
                      <span>{activeSeedNumber !== null ? `시드 #${activeSeedNumber}` : '시드 미선택'}</span>
                      {activeSeedNumber !== null && <Copy size={11} style={{ color: 'var(--text-muted)' }} />}
                    </button>
                    <button
                      type="button"
                      className="tl-icon-btn"
                      aria-label="다음 시드"
                      disabled={activePageIdx < 0 || activePageIdx >= pageSeeds.length - 1}
                      onClick={() => setSelectedSeed(pageSeeds[activePageIdx + 1])}
                    >
                      <ChevronRight size={13} />
                    </button>
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    {isEquippedExact && <span className="tl-micro-pill alloc">PoB2 실측 장착 중</span>}
                    {family === 'hate' && <span className="tl-micro-pill desecrated num">공물 {effectiveTribute}</span>}
                  </div>
                </div>

                <div className="tl-readout-metrics">
                  <div className="tl-metric-pill">
                    <span className="tl-metric-label">예상 DPS 변화</span>
                    <strong className={`tl-metric-val num ${deltaToneClass(activeImpact.dpsDelta, activeImpact.dpsPct)}`}>
                      <span>{fmtSignedPct(activeImpact.dpsPct)}</span>
                      {(activeImpact.dpsPct !== null || Math.abs(activeImpact.dpsDelta) >= 0.5) && (
                        <span className="tl-metric-raw">({fmtSigned(activeImpact.dpsDelta)})</span>
                      )}
                    </strong>
                  </div>
                  <div className="tl-metric-pill">
                    <span className="tl-metric-label">예상 EHP 변화</span>
                    <strong className={`tl-metric-val num ${deltaToneClass(activeImpact.ehpDelta, activeImpact.ehpPct)}`}>
                      <span>{fmtSignedPct(activeImpact.ehpPct)}</span>
                      {(activeImpact.ehpPct !== null || Math.abs(activeImpact.ehpDelta) >= 0.5) && (
                        <span className="tl-metric-raw">({fmtSigned(activeImpact.ehpDelta)})</span>
                      )}
                    </strong>
                  </div>
                </div>

                {/* Conqueror Keystone quick selector */}
                <div className="tl-conqueror-strip">
                  {catalog.families[family].leaders.map((ld) => {
                    const ksRank = poolRankings.keystones.find((k) => k.leader === ld.nameEn);
                    const active = leader === ld.nameEn;
                    const hasKsDps = ksRank && ksRank.dpsPct !== null && Math.abs(ksRank.dpsPct) >= 0.05;
                    return (
                      <button
                        key={ld.nameEn}
                        type="button"
                        className={`tl-conqueror-chip ${active ? 'active' : ''}`}
                        title={`${ld.keystone.nameKo} (${ld.keystone.nameEn}): ${ld.keystone.statsKo.join(' / ')}`}
                        onClick={() => setLeader(active ? null : ld.nameEn)}
                      >
                        <span>{ld.nameKo}</span>
                        <span className="tl-conqueror-ks">· {ld.keystone.nameKo}</span>
                        {hasKsDps && (
                          <span
                            className="num"
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              color: (ksRank.dpsPct ?? 0) > 0 ? '#58db96' : '#f06e72',
                            }}
                          >
                            {fmtSignedPct(ksRank.dpsPct)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Action buttons */}
                <div className="tl-readout-actions">
                  <button
                    type="button"
                    className="tl-cta-primary"
                    disabled={activeSeedNumber === null || !leader}
                    title={
                      activeSeedNumber === null
                        ? '장착할 유효한 시드를 먼저 선택하세요'
                        : !leader
                          ? '정복자(키스톤)를 먼저 선택하세요'
                          : undefined
                    }
                    onClick={handleEquipActiveSeed}
                  >
                    + 빌드에 장착
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={activeSeedNumber === null || !leader}
                    title={
                      activeSeedNumber === null
                        ? '복사할 유효한 시드를 먼저 선택하세요'
                        : !leader
                          ? '정복자(키스톤)를 먼저 선택하세요'
                          : undefined
                    }
                    onClick={() => void handleCopyItemText()}
                  >
                    <ClipboardCopy size={12} /> 아이템 텍스트 복사
                  </button>
                  {activeSeedNumber !== null && (
                    <button
                      type="button"
                      className={`btn btn-sm ${pickedSeeds.has(activeSeedNumber) ? 'tl-pick-active-btn' : ''}`}
                      onClick={() => togglePickSeed(activeSeedNumber)}
                    >
                      {pickedSeeds.has(activeSeedNumber) ? '선택 해제' : '선택 (Pick)'}
                    </button>
                  )}
                  {equippedInSocket && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => store.setPob2TimelessOverride(activeSocket.socketId, null)}
                    >
                      장착 해제
                    </button>
                  )}
                </div>
              </div>

              <TimelessRadiusPreview
                tree={bundle.tree}
                catalog={catalog}
                socket={activeSocket}
                family={family}
                leader={leader}
                allocatedNodeIds={allocatedSet}
                countedNotableIds={countedNotableIds}
                countedSmallIds={countedSmallIds}
                conqueredNotables={activeConqueredMap}
                nodeImpacts={activeImpact.nodeImpacts}
                onToggleNotable={handleToggleNotable}
                onToggleSmall={handleToggleSmall}
                onApplyPreset={handleApplyPreset}
                onFocusNotableEditor={mode === 'inspect' ? handleFocusNotableRow : undefined}
              />
            </aside>
          </div>
        )}

        {/* BOTTOM TRADE DOCK */}
        {catalog && (
          <TimelessTradeDock
            catalog={catalog}
            family={family}
            league={store.selectedLeague}
            leader={leader}
            onChangeLeader={setLeader}
            keystoneRanks={poolRankings.keystones}
            desecratedIds={desecratedIds}
            pageSeeds={pageSeeds}
            pickedSeeds={[...pickedSeeds]}
            activeSeed={activeSeedNumber}
            activeAlternativeSeeds={activeGroup?.alternatives ?? activeScatterPoint?.alternatives ?? []}
            onNotify={store.pushToast}
          />
        )}
      </div>
    </div>
  );
}
