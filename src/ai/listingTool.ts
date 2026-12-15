import { GEAR_SLOT_LABELS_KO } from '../data/poe2ItemCatalog';
import { liveDivineRate, priceListings } from '../engine/shopPlan';
import { findPartialBudgetCombinations } from '../engine/shopCart';
import { prepareListingQuotes, searchListings, type ListingMetrics, type ListingSearchOptions } from '../engine/listingSearch';
import { verifyListingShortlist } from '../engine/listingVerification';
import { parsePoe2ItemText } from '../engine/itemParser';
import { exportPob2XmlDetailed } from '../engine/pob2XmlCodec';
import { isNonFatalPobExportWarning, withPobBuildState } from '../store/usePobPrecise';
import type { AppStore } from '../store/useAppStore';
import type { BuildProposalDelta } from '../types/ai';
import { listingOperations } from './listingOperations';
import { createVerifiedProposal, simulateBuildProposal } from './proposalEngine';
import type { AiToolExecutionResult, ExecuteAiToolAsyncOptions } from './toolRegistry';

function listingDeltas(before: ListingMetrics, after: ListingMetrics, engine: string): BuildProposalDelta[] {
  const columns = [
    ['dps', 'effectiveDps', 'DPS', ''],
    ['ehp', 'overallEhp', '유효 체력', ''],
    ['eleResPct', 'eleResPct', '최저 원소 저항', '%'],
  ] as const;
  return columns.map(([metric, key, labelKo, unit]) => {
    const delta = after[metric] - before[metric];
    return { key, labelKo: `${engine} ${labelKo}`, unit, before: before[metric], after: after[metric], delta,
      deltaPct: before[metric] === 0 ? null : Math.round(delta / Math.abs(before[metric]) * 1000) / 10 };
  });
}

export async function runListingTool(
  args: Record<string, unknown>, store: AppStore, usePrecise: boolean, opts: ExecuteAiToolAsyncOptions,
): Promise<AiToolExecutionResult> {
  const labelKo = '저장한 매물 조합 비교';
  try {
    const bundle = store.pob2Bundle;
    if (!bundle) throw new Error('빌드 데이터를 불러온 후 다시 비교해 주세요.');
    const league = store.selectedLeague;
    const observed = (store.listingCandidates ?? []).filter(item => item.league === league);
    const { divineRate } = args;
    if (divineRate !== undefined && (typeof divineRate !== 'number' || !Number.isFinite(divineRate) || divineRate <= 0)) {
      throw new Error('1 Divine당 Ex 환율은 0보다 큰 숫자로 입력하세요.');
    }
    const rate = divineRate ?? liveDivineRate(store.marketRates, league);
    const saved = priceListings(observed, rate);
    if (observed.length && !saved.length) throw new Error('Div 매물의 환율을 AI 상점에 입력한 뒤 다시 비교하세요.');
    if (!saved.length) throw new Error(`${league} 리그의 매물 후보가 없습니다. 빌드 → 거래·매물에서 아이템 원문과 호가를 저장해 주세요.`);
    const { budgetEx, minEleResPct, minChaosResPct, objective = 'balanced' } = args;
    if (typeof budgetEx !== 'number' || !Number.isFinite(budgetEx) || budgetEx < 0) {
      throw new Error('총예산을 0 이상의 엑잘 수치로 지정해 주세요.');
    }
    if (objective !== 'dps' && objective !== 'ehp' && objective !== 'balanced') throw new Error('평가 목표를 확인해 주세요.');
    if (minEleResPct !== undefined && (typeof minEleResPct !== 'number' || !Number.isFinite(minEleResPct))) {
      throw new Error('최소 원소 저항을 숫자로 입력해 주세요.');
    }
    if (minChaosResPct !== undefined && (typeof minChaosResPct !== 'number' || !Number.isFinite(minChaosResPct))) {
      throw new Error('최소 카오스 저항을 숫자로 입력해 주세요.');
    }
    const options: ListingSearchOptions = {
      budgetEx, objective, minEleResPct, minChaosResPct, requireSpiritNonNegative: true,
    };
    const base = store.pob2State;
    const originalById = new Map(saved.map(item => [item.id, item]));
    const { listings, excluded } = await prepareListingQuotes(saved, bundle);
    const exclusionNotes = excluded.map(({ id, reason }) => {
      const original = originalById.get(id);
      return `${original ? parsePoe2ItemText(original.rawText)?.name ?? id : id}: ${reason}`;
    });
    if (!listings.length) throw new Error(`계산할 수 있는 매물이 없습니다. ${exclusionNotes.join(' · ')}`);
    opts.signal?.throwIfAborted();
    opts.onProgress?.(`저장한 매물 ${listings.length}개로 예산 내 조합을 비교하는 중…`);
    const fast = await searchListings(bundle, base, listings, options, opts.signal);
    opts.signal?.throwIfAborted();
    let ranked = fast.top;
    let baseline = fast.baseline;
    let attempted = 0;
    let verified = 0;
    let rejected: Array<{ index: number; reason: string }> = [];
    const exportWarnings = usePrecise
      ? exportPob2XmlDetailed(base, bundle).warnings.filter((w) => !isNonFatalPobExportWarning(w))
      : [];
    const verify = usePrecise && !exportWarnings.length;
    if (verify) {
      opts.onProgress?.('상위 조합을 PoB2로 다시 계산하는 중…');
      let shortlist = fast.precisionShortlist;
      if (store.pob2Report?.calculation.completeDpsAvailable === false) {
        const seenKeys = new Set<string>();
        const seeded: typeof shortlist = [];
        const pushCandidate = (picks: typeof shortlist[number]['picks'], costEx: number) => {
          const key = picks.map((p) => `${p.slotId}:${p.listingId}`).sort().join('|');
          if (seenKeys.has(key)) return;
          seenKeys.add(key);
          seeded.push({ picks, costEx, metrics: fast.baseline });
        };
        pushCandidate([], 0);
        for (const combo of findPartialBudgetCombinations(base, saved, { budgetEx, objective })) {
          if (seeded.length >= 8) break;
          pushCandidate(combo.picks, combo.costEx);
        }
        for (const item of listings) {
          if (seeded.length >= 10) break;
          if (item.priceEx <= budgetEx) {
            pushCandidate([{ slotId: item.slotId, listingId: item.id }], item.priceEx);
          }
        }
        for (const entry of shortlist) {
          if (seeded.length >= 12) break;
          pushCandidate(entry.picks, entry.costEx);
        }
        shortlist = seeded;
      }
      const precise = await verifyListingShortlist(
        (state, job) => withPobBuildState(state, bundle, job), base, bundle, listings, shortlist, options, opts.signal,
      );
      ranked = precise.top;
      baseline = precise.baseline;
      attempted = precise.attempted;
      verified = precise.verified;
      rejected = precise.rejected;
    }
    opts.signal?.throwIfAborted();

    const engine = verify ? 'PoB2 정밀' : '간이 추정';
    const rateNote = observed.length > saved.length ? ` · 환율 미확인 ${observed.length - saved.length}개 제외`
      : saved.some(item => item.priceDivine) ? ` · 1 Div = ${rate} Ex` : '';
    const evidence = `${league}${rateNote} · 후보 매물 ${listings.length}개 · ${fast.complete ? '전체 탐색' : '부분 탐색'} ${fast.evaluated.toLocaleString()}조합 · PoB2 검증 ${verified}/${attempted}조합`;
    const alternatives = ranked.map(row => ({
      costEx: row.costEx, metrics: row.metrics,
      items: row.picks.map(({ listingId, slotId }) => {
        const item = originalById.get(listingId)!;
        return { listingId, slotId, name: parsePoe2ItemText(item.rawText)!.name, priceEx: item.priceEx, observedAt: item.observedAt };
      }),
    }));
    const best = alternatives[0];
    let decision: string;
    let createdProposal;
    if (!best) {
      decision = '평가한 조합 중 조건을 충족한 결과가 없습니다.';
    } else if (!best.items.length) {
      decision = rejected.length ? '검증을 통과한 조합 중 현재 장비 유지가 가장 유리합니다 (0 Ex).' : '평가한 조합에서는 현재 장비 유지가 가장 유리합니다 (0 Ex).';
    } else {
      const operations = listingOperations(bundle, base, listings, ranked[0].picks, originalById);
      const summary = `생성 시 ${engine} · 총 호가 ${best.costEx} Ex / 예산 ${budgetEx} Ex · ${evidence}`;
      const deltas = listingDeltas(baseline, best.metrics, engine);
      if (verify) {
        createdProposal = createVerifiedProposal(
          bundle,
          base,
          '저장한 매물로 장비 교체',
          summary,
          operations,
          deltas,
          store.pobPrecise?.view.pobCommit,
        );
      } else {
        const simulated = simulateBuildProposal(bundle, base, '저장한 매물로 장비 교체', summary, operations);
        if (!simulated.proposal || simulated.warningsKo.length) {
          throw new Error(simulated.warningsKo.join(' · ') || '추천 장비 조합을 적용 가능한 제안으로 만들 수 없습니다.');
        }
        createdProposal = { ...simulated.proposal, deltas };
      }
      decision = `추천 조합 · 총 호가 ${best.costEx} Ex / 예산 ${budgetEx} Ex\n${best.items.map(item =>
        `- ${GEAR_SLOT_LABELS_KO[item.slotId]} · ${item.name} · ${item.priceEx} Ex · 기록 ${item.observedAt}`,
      ).join('\n')}`;
    }
    const limitation = exportWarnings.length ? `간이 추정만 제공 · PoB2로 내보낼 수 없는 빌드 데이터: ${exportWarnings.join(' · ')}` : '';
    const skipped = exclusionNotes.length ? `입력 제외 ${exclusionNotes.length}개 · ${exclusionNotes.join(' · ')}` : '';
    const failed = rejected.length ? `정밀 검증 제외 ${rejected.length}조합 · ${rejected.map(row => row.reason).join(' · ')}` : '';
    const summaryKo = [decision, evidence, limitation, skipped, failed, best && `${engine} · DPS ${baseline.dps.toLocaleString()} → ${best.metrics.dps.toLocaleString()} · EHP ${baseline.ehp.toLocaleString()} → ${best.metrics.ehp.toLocaleString()} · 최저 원소 저항 ${baseline.eleResPct}% → ${best.metrics.eleResPct}%`].filter(Boolean).join('\n\n');
    return { ok: true, labelKo, summaryKo, createdProposal,
      data: { league, budgetEx, objective, minEleResPct, minChaosResPct, requireSpiritNonNegative: true,
        engine, evaluated: fast.evaluated, complete: fast.complete,
        listingCount: listings.length, excluded, attempted, verified, rejected, exportWarnings, baseline, alternatives, summaryKo, proposalId: createdProposal?.id } };
  } catch (error) {
    const summaryKo = opts.signal?.aborted ? '매물 조합 비교를 취소했습니다.' : error instanceof Error ? error.message : String(error);
    return { ok: false, labelKo, summaryKo, data: { error: summaryKo } };
  }
}
