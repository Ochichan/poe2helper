import {
  calculateTimelessTribute,
  listTimelessSocketsSorted,
  type SortedTimelessSocketChoice,
} from '../engine/timelessCatalog';
import { rankPoolNotablesForBuild, rankTimelessSeeds } from '../engine/timelessRanker';
import { LocalLedgerProvider } from '../engine/timelessSeedProvider';
import { hasPob2Engine } from '../services/pob2Bridge';
import { loadTimelessCatalog } from '../services/pob2DataLoader';
import type { AppStore } from '../store/useAppStore';
import { isPobEngineCompatible, probeTimelessWithBuild } from '../store/usePobPrecise';
import type {
  TimelessCatalog,
  TimelessFamily,
  TimelessPoolNotableRank,
  TimelessProbeResult,
} from '../types/timeless';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import type { AiToolExecutionResult } from './toolRegistry';

export interface AnalyzeTimelessSocketOptions {
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  /** Optional injected catalog (primarily for deterministic unit tests). */
  catalog?: TimelessCatalog | null;
  /** Optional injected probe function (primarily for unit tests). */
  probeFn?: typeof probeTimelessWithBuild;
  /** Optional injected local ledger (primarily for unit tests). */
  localLedger?: LocalLedgerProvider;
}

type TimelessObjective = 'dps' | 'ehp' | 'balanced';

function scoreRankEntry(entry: TimelessPoolNotableRank, objective: TimelessObjective): number {
  if (objective === 'ehp') return entry.ehpPct ?? entry.ehpDelta;
  if (objective === 'balanced') {
    const d = entry.dpsPct ?? (entry.dpsDelta !== 0 ? Math.sign(entry.dpsDelta) * Math.log10(1 + Math.abs(entry.dpsDelta)) : 0);
    const e = entry.ehpPct ?? (entry.ehpDelta !== 0 ? Math.sign(entry.ehpDelta) * Math.log10(1 + Math.abs(entry.ehpDelta)) : 0);
    return d + e;
  }
  return entry.dpsPct ?? entry.dpsDelta;
}

function sortByObjective<T extends TimelessPoolNotableRank>(items: readonly T[], objective: TimelessObjective): T[] {
  return [...items].sort(
    (a, b) =>
      scoreRankEntry(b, objective) - scoreRankEntry(a, objective) ||
      b.dpsDelta - a.dpsDelta ||
      b.ehpDelta - a.ehpDelta ||
      a.nameEn.localeCompare(b.nameEn),
  );
}

function summarizeCandidateSocket(
  choice: SortedTimelessSocketChoice,
  allocatedSet: ReadonlySet<string>,
  treeNodes: NonNullable<AppStore['pob2Bundle']>['tree']['nodes'],
) {
  const tribute = calculateTimelessTribute(choice.socket, allocatedSet);
  const allocatedKeystones = choice.socket.keystoneIds
    .filter((id) => allocatedSet.has(id))
    .map((id) => ({
      nodeId: id,
      nameKo: treeNodes[id] ? localizePoe2NodeNameKo(treeNodes[id]) : id,
      nameEn: treeNodes[id]?.name ?? id,
    }));
  return {
    socketId: choice.socket.socketId,
    nearNameKo: choice.nearNameKo,
    nearNameEn: choice.nearNameEn,
    allocated: choice.allocated,
    equipped: choice.equipped,
    allocatedNotables: choice.allocatedNotables,
    totalNotables: choice.totalNotables,
    allocatedKeystones,
    autoTribute: tribute.total,
    tributeSmallCount: tribute.smallCount,
    tributeAttributeCount: tribute.attributeCount,
  };
}

/**
 * Read-only AI Coach tool `analyze_timeless_socket`.
 * Evaluates Heroic Tragedy and/or Undying Hate at a chosen (or top allocated) passive jewel socket
 * using the embedded PoB2 `timelessProbe` RPC (with graceful catalog-only fallback offline),
 * returning ranked notables, conqueror keystones, Desecrated overrides, Tribute breakdown,
 * original node removal losses, and any locally recorded top seeds.
 */
export async function runAnalyzeTimelessSocketTool(
  args: Record<string, unknown>,
  store: AppStore,
  opts: AnalyzeTimelessSocketOptions = {},
): Promise<AiToolExecutionResult> {
  const labelKo = '군단주얼 소켓·스탯 정밀 분석';
  const bundle = store.pob2Bundle;
  if (!bundle) {
    return {
      ok: false,
      labelKo,
      summaryKo: 'PoB2 패시브 트리 데이터가 아직 로드되지 않았습니다.',
      data: { error: 'missing pob2Bundle' },
    };
  }

  const pob = store.getCurrentPob2State?.() ?? store.pob2State;
  const treeVersion: '1_0' | '0_5' = bundle.tree.version === '1_0' ? '1_0' : '0_5';
  const allocatedSet = new Set(pob.allocatedNodeIds);
  const equippedSocketIds = new Set(Object.keys(pob.timelessOverrides ?? {}));

  const catalog = opts.catalog ?? (await loadTimelessCatalog());
  if (opts.signal?.aborted) {
    return { ok: false, labelKo, summaryKo: '사용자가 도구 실행을 취소했습니다.', data: { error: 'aborted' } };
  }

  const sortedSockets = listTimelessSocketsSorted(catalog, bundle.tree, pob.allocatedNodeIds, equippedSocketIds);
  if (sortedSockets.length === 0) {
    return {
      ok: false,
      labelKo,
      summaryKo: `${treeVersion} 트리에 분석 가능한 주얼 소켓이 없습니다.`,
      data: { error: 'no sockets' },
    };
  }

  const requestedSocketId = typeof args.socketId === 'string' && args.socketId.trim() ? args.socketId.trim() : null;
  const targetChoice = requestedSocketId
    ? sortedSockets.find((s) => s.socket.socketId === requestedSocketId) ?? null
    : sortedSockets[0];

  if (!targetChoice) {
    return {
      ok: false,
      labelKo,
      summaryKo: `소켓 #${requestedSocketId}을(를) ${treeVersion} 트리에서 찾을 수 없습니다.`,
      data: {
        error: 'unknown socketId',
        availableSockets: sortedSockets.slice(0, 8).map((c) => summarizeCandidateSocket(c, allocatedSet, bundle.tree.nodes)),
      },
    };
  }

  const familyArg = args.family === 'heroic' || args.family === 'hate' || args.family === 'both' ? args.family : 'both';
  const families: TimelessFamily[] = familyArg === 'both' ? ['heroic', 'hate'] : [familyArg];
  const objective: TimelessObjective =
    args.objective === 'ehp' || args.objective === 'balanced' || args.objective === 'dps' ? args.objective : 'dps';
  const topNotablesLimit =
    typeof args.topNotables === 'number' && Number.isFinite(args.topNotables)
      ? Math.max(1, Math.min(12, Math.floor(args.topNotables)))
      : 5;
  const manualTribute =
    typeof args.manualTribute === 'number' && Number.isFinite(args.manualTribute)
      ? Math.max(0, Math.min(500, Math.round(args.manualTribute)))
      : null;

  const targetSocket = targetChoice.socket;
  const tributeBreakdown = calculateTimelessTribute(targetSocket, allocatedSet);
  const effectiveHateTribute = manualTribute ?? tributeBreakdown.total;
  const allocatedNotablesInRadius = targetSocket.notableIds.filter((id) => allocatedSet.has(id));
  const allocatedKeystonesInRadius = targetSocket.keystoneIds.filter((id) => allocatedSet.has(id));
  const selectedForRanking =
    allocatedNotablesInRadius.length > 0 ? allocatedNotablesInRadius : targetSocket.notableIds.slice(0, 6);

  const canUsePob2 =
    Boolean(opts.probeFn) ||
    (isPobEngineCompatible(store.pobPrecise?.view.calculationTreeVersion, bundle.tree.version, pob.patchMode) &&
      hasPob2Engine() &&
      Boolean(store.pobPrecise?.view.available));

  const probeRunner = opts.probeFn ?? probeTimelessWithBuild;

  const familyReports: Record<string, unknown> = {};
  let probedCount = 0;

  for (const fam of families) {
    if (opts.signal?.aborted) {
      return { ok: false, labelKo, summaryKo: '사용자가 도구 실행을 취소했습니다.', data: { error: 'aborted' } };
    }

    const lossNodeIds = [
      ...allocatedNotablesInRadius,
      ...allocatedKeystonesInRadius,
      ...(fam === 'hate' ? tributeBreakdown.replacedSmallIds : []),
    ]
      .map((id) => Number(id))
      .filter((n) => Number.isInteger(n));

    let probe: TimelessProbeResult | null = null;
    let probeWarning: string | null = null;

    if (canUsePob2) {
      opts.onProgress?.(
        `PoB2 정밀 엔진으로 ${fam === 'heroic' ? '영웅적인 비극' : '죽지 않는 증오'} (${targetChoice.nearNameKo} 근처) 프로빙 중…`,
      );
      try {
        probe = await probeRunner(
          pob,
          bundle,
          {
            family: fam,
            extraTribute: fam === 'hate' ? effectiveHateTribute : undefined,
            includeAllDesecrated: fam === 'hate',
            includeKeystones: true,
            lossNodeIds,
          },
          opts.signal,
        );
        probedCount += 1;
      } catch (err) {
        if (opts.signal?.aborted) {
          return { ok: false, labelKo, summaryKo: '사용자가 도구 실행을 취소했습니다.', data: { error: 'aborted' } };
        }
        probeWarning = err instanceof Error ? err.message : 'PoB2 정밀 프로빙을 실행할 수 없어 카탈로그 정보만 제공합니다.';
      }
    } else {
      probeWarning = '현재 환경에서 PoB2 정밀 엔진을 사용할 수 없어 반경/공물/카탈로그 정보만 제공합니다.';
    }

    const rawRanks = rankPoolNotablesForBuild(catalog, fam, probe, objective === 'ehp' ? 'ehp' : 'dps');
    const topNotables = sortByObjective(rawRanks.notables, objective)
      .slice(0, topNotablesLimit)
      .map((n) => ({
        id: n.id,
        nameKo: n.nameKo,
        nameEn: n.nameEn,
        dpsPct: n.dpsPct,
        ehpPct: n.ehpPct,
        dpsDelta: Math.round(n.dpsDelta * 10) / 10,
        ehpDelta: Math.round(n.ehpDelta * 10) / 10,
        parsed: n.parsed,
        hasRepeatNonlinear: n.hasRepeatNonlinear,
        statsKo: n.statsKo,
      }));

    const keystones = sortByObjective(rawRanks.keystones, objective).map((k) => ({
      leader: k.leader,
      id: k.id,
      nameKo: k.nameKo,
      nameEn: k.nameEn,
      dpsPct: k.dpsPct,
      ehpPct: k.ehpPct,
      dpsDelta: Math.round(k.dpsDelta * 10) / 10,
      ehpDelta: Math.round(k.ehpDelta * 10) / 10,
      statsKo: k.statsKo,
    }));

    const topDesecrated =
      fam === 'hate'
        ? sortByObjective(rawRanks.desecrated, objective)
            .slice(0, 5)
            .map((d) => ({
              id: d.id,
              nameKo: d.nameKo,
              nameEn: d.nameEn,
              dpsPct: d.dpsPct,
              ehpPct: d.ehpPct,
              dpsDelta: Math.round(d.dpsDelta * 10) / 10,
              ehpDelta: Math.round(d.ehpDelta * 10) / 10,
              tributeThresholdMet: effectiveHateTribute >= 100,
              statsKo: d.statsKo,
            }))
        : [];

    // Summarize removal losses for currently allocated nodes in radius
    const originalLosses = probe
      ? {
          notableLostDps:
            Math.round(
              allocatedNotablesInRadius.reduce((acc, nid) => acc + (probe!.lostDps100[nid] ?? 0), 0),
            ) / 100,
          notableLostEhp:
            Math.round(
              allocatedNotablesInRadius.reduce((acc, nid) => acc + (probe!.lostEhp100[nid] ?? 0), 0),
            ) / 100,
          keystoneLostDps:
            Math.round(
              allocatedKeystonesInRadius.reduce((acc, nid) => acc + (probe!.lostDps100[nid] ?? 0), 0),
            ) / 100,
          keystoneLostEhp:
            Math.round(
              allocatedKeystonesInRadius.reduce((acc, nid) => acc + (probe!.lostEhp100[nid] ?? 0), 0),
            ) / 100,
          replacedSmallLostDps:
            fam === 'hate'
              ? Math.round(
                  tributeBreakdown.replacedSmallIds.reduce((acc, sid) => acc + (probe!.lostDps100[sid] ?? 0), 0),
                ) / 100
              : 0,
          replacedSmallLostEhp:
            fam === 'hate'
              ? Math.round(
                  tributeBreakdown.replacedSmallIds.reduce((acc, sid) => acc + (probe!.lostEhp100[sid] ?? 0), 0),
                ) / 100
              : 0,
        }
      : null;

    // Optional local seed ledger lookup (read-only, never calls network)
    let knownLocalSeeds = 0;
    let topKnownSeeds: Array<{
      seed: number;
      dpsPct: number | null;
      ehpPct: number | null;
      dpsDelta: number;
      ehpDelta: number;
      equivalentCount: number;
      notableCounts: Record<string, number>;
    }> = [];

    try {
      const ledger = opts.localLedger ?? (typeof indexedDB !== 'undefined' ? new LocalLedgerProvider(catalog) : null);
      if (ledger) {
        const tbl = await ledger.getSocketTable(treeVersion, targetSocket.socketId, fam);
        if (tbl && tbl.seeds.length > 0) {
          knownLocalSeeds = tbl.seeds.length;
          const smallLossDps100 =
            fam === 'hate' && probe
              ? tributeBreakdown.replacedSmallIds.reduce((acc, sid) => acc + (probe!.lostDps100[sid] ?? 0), 0)
              : 0;
          const smallLossEhp100 =
            fam === 'hate' && probe
              ? tributeBreakdown.replacedSmallIds.reduce((acc, sid) => acc + (probe!.lostEhp100[sid] ?? 0), 0)
              : 0;
          const ranked = rankTimelessSeeds(tbl, {
            mode:
              objective === 'ehp'
                ? 'best_ehp'
                : objective === 'balanced'
                  ? 'best_balanced'
                  : 'best_dps',
            family: fam,
            socketId: targetSocket.socketId,
            selectedNodeIds: selectedForRanking,
            probe,
            leader: keystones[0]?.leader ?? null,
            countedKeystoneNodeIds: allocatedKeystonesInRadius,
            tribute: fam === 'hate' ? effectiveHateTribute : undefined,
            replacedSmallLossDps100: smallLossDps100,
            replacedSmallLossEhp100: smallLossEhp100,
            page: 0,
            pageSize: 3,
          });
          topKnownSeeds = ranked.groups.map((g) => ({
            seed: g.row.seed,
            dpsPct: g.row.dpsPct,
            ehpPct: g.row.ehpPct,
            dpsDelta: Math.round(g.row.dpsDelta * 10) / 10,
            ehpDelta: Math.round(g.row.ehpDelta * 10) / 10,
            equivalentCount: g.count,
            notableCounts: g.row.notableCounts,
          }));
        }
      }
    } catch {
      // IndexedDB unavailable in headless Node environments — ignore gracefully.
    }

    familyReports[fam] = {
      family: fam,
      nameKo: catalog.families[fam].nameKo,
      nameEn: catalog.families[fam].nameEn,
      engineVerified: probe ? 'pob2' : 'catalog_only',
      ...(probeWarning ? { probeWarning } : {}),
      ...(probe
        ? {
            dpsMetric: probe.dpsMetric,
            baseDps: probe.baseDps,
            baseEhp: probe.baseEhp,
            probedTribute: probe.probedTribute,
            unparsedNotables: probe.unparsedNotables,
            probeMs: Math.round(probe.ms),
          }
        : {}),
      ...(fam === 'hate'
        ? {
            effectiveTribute: effectiveHateTribute,
            tributeBreakdown: {
              autoTotal: tributeBreakdown.total,
              smallCount: tributeBreakdown.smallCount,
              attributeCount: tributeBreakdown.attributeCount,
              desecratedThreshold100Met: effectiveHateTribute >= 100,
              desecratedThreshold200Met: effectiveHateTribute >= 200,
            },
          }
        : {}),
      topNotables,
      keystones,
      ...(fam === 'hate' ? { topDesecrated } : {}),
      originalLosses,
      knownLocalSeeds,
      topKnownSeeds,
    };
  }

  const equipped = pob.timelessOverrides?.[targetSocket.socketId] ?? null;
  const candidateSockets = sortedSockets
    .slice(0, 5)
    .map((c) => summarizeCandidateSocket(c, allocatedSet, bundle.tree.nodes));

  const overallEngineVerified: 'pob2' | 'partial_pob2' | 'catalog_only' =
    probedCount === families.length ? 'pob2' : probedCount > 0 ? 'partial_pob2' : 'catalog_only';
  const engineTag =
    overallEngineVerified === 'pob2'
      ? 'PoB2 실측'
      : overallEngineVerified === 'partial_pob2'
        ? 'PoB2 부분 실측'
        : '카탈로그 분석';
  const summaryParts = [
    `${targetChoice.nearNameKo} 근처 소켓 #${targetSocket.socketId}`,
    `할당 주요 ${targetChoice.allocatedNotables}/${targetChoice.totalNotables}`,
  ];
  if (families.includes('hate')) {
    summaryParts.push(`공물 ${effectiveHateTribute}`);
  }
  summaryParts.push(engineTag);

  return {
    ok: true,
    labelKo,
    summaryKo: summaryParts.join(' · '),
    data: {
      treeVersion,
      objective,
      engineVerified: overallEngineVerified,
      targetSocket: summarizeCandidateSocket(targetChoice, allocatedSet, bundle.tree.nodes),
      equippedOverride: equipped,
      candidateSockets,
      families: familyReports,
      limitationsKo:
        'PoE 2 전수 시드 LUT는 커뮤니티 미공개이므로 미등록 시드의 인게임 변환 결과는 군단주얼 워크벤치(시드 확인·기록) 또는 오픈 LUT/스쿼드 장부를 통해 조회하세요. 거래소 매물 가격은 앱 UI에서 사용자가 직접 조회해야 합니다.',
    },
  };
}
