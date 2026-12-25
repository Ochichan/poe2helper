import {
  analyzeIlvlCutoffs,
  buildGuidedCraftPlan,
  computeCraftSpecCeiling,
  getSlotCraftPresets,
  inspectCraftGuideItem,
} from '../engine/craftGuideEngine';
import { craftCatalog, searchCraftCatalog, CRAFT_KINDS, type CraftKind } from '../engine/craftCatalog';
import {
  CRAFT_PROVENANCE_BADGE_KO,
  affixesPerSide,
  craftItemText, createCraftItem, createCraftTargetPreview, eligibleCraftMods, isCraftBase, specialCraftBase, type CraftStep,
} from '../engine/craftSimEngine';
import { runCraftSimulationInWorker } from '../engine/craftSimWorker';
import { calculationVersionForPatchMode, loadCraftDb } from '../services/pob2DataLoader';
import { getCraftPrices } from '../services/craftPrices';
import type { AppStore } from '../store/useAppStore';
import { actions, tiers, omens, vials } from './craftToolDefs';
import type { AiToolExecutionResult } from './toolRegistry';

function bounded(value: unknown, fallback: number, min: number, max: number): number {
  const n = value ?? fallback;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw new Error(`${min}–${max} 범위의 정수를 입력하세요.`);
  return n;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) throw new Error('지원하는 값: ' + allowed.join(', '));
  return value as T;
}

function readStep(value: unknown): CraftStep {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('공정 형식을 확인하세요.');
  const row = value as Record<string, unknown>;
  return {
    action: oneOf(row.action, actions),
    tier: row.tier == null ? undefined : oneOf(row.tier, tiers),
    omen: row.omen == null ? undefined : oneOf(row.omen, omens),
    vial: row.vial == null ? undefined : oneOf(row.vial, vials),
    essenceId: typeof row.essenceId === 'string' ? row.essenceId : undefined,
    markedModId: typeof row.markedModId === 'string' ? row.markedModId : undefined,
  };
}

export async function runCraftTool(name: string, args: Record<string, unknown>, store: AppStore, signal?: AbortSignal): Promise<AiToolExecutionResult> {
  const labelKo =
    name === 'query_craft_db'
      ? '제작 DB 검색'
      : name === 'analyze_craft_guide'
        ? '친절한 제작 가이드 분석'
        : '제작 계획 시뮬레이션';
  try {
    const version = calculationVersionForPatchMode(store.pob2State.patchMode, store.pob2State.treeVersion);
    const db = await loadCraftDb(version);
    const ilvl = bounded(args.ilvl, 82, 1, 100);
    if (name === 'analyze_craft_guide') {
      const rawText = typeof args.rawText === 'string' ? args.rawText.slice(0, 8000) : '';
      const baseId = typeof args.baseId === 'string' ? args.baseId : undefined;
      if (!rawText.trim() && !baseId) {
        throw new Error('baseId 또는 rawText 중 하나를 입력해야 제작 가이드를 분석할 수 있습니다.');
      }
      const inspected = inspectCraftGuideItem(db, { rawText, baseId, ilvl, strictBase: true });
      const requestedTargets = Array.isArray(args.targetModIds)
        ? args.targetModIds.filter((id): id is string => typeof id === 'string').slice(0, 6)
        : [];
      if (requestedTargets.length > 0) {
        const eligibleMap = new Map(eligibleCraftMods(db, inspected.base.id, inspected.ilvl).map((m) => [m.id, m]));
        const groups = new Set<string>();
        const sides = { Prefix: 0, Suffix: 0 };
        const sideLimit = affixesPerSide(inspected.base);
        for (const id of requestedTargets) {
          const mod = eligibleMap.get(id);
          if (!mod) {
            throw new Error(`이 베이스(${inspected.base.nameEn})·iLv ${inspected.ilvl}에서 생성할 수 없는 목표 옵션입니다: ${id}`);
          }
          if (groups.has(mod.group) || ++sides[mod.type] > sideLimit) {
            throw new Error(`함께 장착할 수 없는 목표 옵션 조합입니다: ${id}`);
          }
          groups.add(mod.group);
        }
      }
      const presets = getSlotCraftPresets(db, inspected.base, inspected.ilvl);
      const effectiveTargets = requestedTargets.length > 0 ? requestedTargets : (presets[0]?.targetModIds ?? []);
      const exchange = store.craftExchange?.league === store.selectedLeague ? store.craftExchange : null;
      const prices = getCraftPrices(store.marketRates, store.selectedLeague, exchange);
      const ilvlCutoffs = analyzeIlvlCutoffs(db, inspected.base, inspected.ilvl, effectiveTargets);
      const specCeiling = computeCraftSpecCeiling(db, inspected, effectiveTargets);
      const plan = buildGuidedCraftPlan(db, inspected, effectiveTargets, prices);
      return {
        ok: true,
        labelKo,
        summaryKo: `${inspected.base.nameKo ?? inspected.base.nameEn} iLv ${inspected.ilvl} · ${specCeiling.headlineKo}`,
        data: {
          base: {
            id: inspected.base.id,
            nameKo: inspected.base.nameKo,
            nameEn: inspected.base.nameEn,
            slot: inspected.base.slot,
          },
          ilvl: inspected.ilvl,
          rarity: inspected.rarity,
          openPrefixes: inspected.openPrefixes,
          openSuffixes: inspected.openSuffixes,
          existingMods: inspected.mods.map((m) => ({
            id: m.mod.id,
            side: m.side,
            labelKo: m.labelKo,
            tier: m.tier,
            rollPercent: m.rollPercent,
            fractured: m.isFractured,
          })),
          ilvlStatus: ilvlCutoffs.status,
          ilvlHeadlineKo: ilvlCutoffs.headlineKo,
          lockedT1Count: ilvlCutoffs.lockedT1Mods.length,
          nextBreakpoints: ilvlCutoffs.breakpoints.slice(0, 4).map((b) => ({
            ilvl: b.ilvl,
            unlockCount: b.unlockCount,
            samples: b.sampleLabelsKo,
          })),
          specCeiling: {
            kind: specCeiling.kind,
            headlineKo: specCeiling.headlineKo,
            sublineKo: specCeiling.sublineKo,
            weapon: specCeiling.weapon,
            armour: specCeiling.armour,
            summary: specCeiling.summary.targetMax,
          },
          presets: presets.map((p) => ({ id: p.id, nameKo: p.nameKo, targetModIds: p.targetModIds })),
          steps: plan.steps.map((s) => ({
            stepNumber: s.stepNumber,
            phaseKo: s.phaseKo,
            titleKo: s.titleKo,
            actionSummaryKo: s.actionSummaryKo,
            riskLevel: s.riskLevel,
          })),
          bestStrategy: plan.bestStrategy
            ? {
                nameKo: plan.bestStrategy.nameKo,
                expectedCostEx: plan.bestStrategy.expectedCostEx,
                p90CostEx: plan.bestStrategy.p90CostEx,
              }
            : null,
          matchingEssences: plan.matchingEssences.slice(0, 5),
          forgemarkNoteKo: plan.forgemarkNoteKo,
          provenanceKo: CRAFT_PROVENANCE_BADGE_KO,
        },
      };
    }
    const base = db.bases.find(b => b.id === args.baseId);
    if (args.baseId !== undefined && (!base || !isCraftBase(base))) throw new Error('제작할 수 있는 베이스 ID를 선택하세요.');
    if (name === 'query_craft_db') {
      const offset = bounded(args.offset, 0, 0, 100000);
      const kind = args.kind === undefined ? undefined : oneOf(args.kind, Object.keys(CRAFT_KINDS) as CraftKind[]);
      const eligible = base ? new Set(eligibleCraftMods(db, base.id, ilvl).map(m => m.id)) : null;
      const rows = searchCraftCatalog(craftCatalog(db, store.pob2Bundle), String(args.query ?? '').slice(0, 200), base ? (specialCraftBase(base) ? 'special' : 'mod') : kind)
        .filter(hit => !eligible || eligible.has(hit.id));
      return { ok: true, labelKo, summaryKo: `${rows.length}건`, data: { total: rows.length, offset,
        entries: rows.slice(offset, offset + 25).map(({ id, kind, nameEn, nameKo, detail }) =>
          ({ id, kind, nameEn, nameKo, detail: detail.slice(0, 300) })) } };
    }
    if (!base || !Array.isArray(args.steps) || !args.steps.length || args.steps.length > 32) throw new Error('베이스와 공정 1–32개가 필요합니다.');
    const steps = args.steps.map(readStep);
    const ids = args.targetModIds;
    const typedEssenceOnly = (db.essenceOnlyMods ?? []).filter(m => m.type === 'Prefix' || m.type === 'Suffix');
    const knownIds = new Set([...db.mods, ...(db.specialMods ?? []), ...typedEssenceOnly].map(m => m.id));
    if (!Array.isArray(ids) || !ids.length || ids.length > 6 || !ids.every(id => typeof id === 'string' && knownIds.has(id))) {
      throw new Error('목표 옵션 ID 1–6개를 입력하세요.');
    }
    if (base.probabilityModel === 'unavailable') {
      const item = createCraftTargetPreview(db, base.id, ilvl, ids);
      const gameVersion = base.dataVersion ?? db.releaseSource?.gameVersion ?? db.gameVersion ?? '1.0';
      return { ok: true, labelKo: '제작 목표 검증', summaryKo: `${gameVersion} 목표 ${ids.length}개만 검증 · 확률 미공개`, data: {
        mode: 'deterministic-plan', gameVersion, baseId: base.id, ilvl,
        targetModIds: ids, itemText: craftItemText(db, item), probabilityAvailable: false,
        stepsValidated: steps.length, stepsExecuted: false,
      } };
    }
    const seed = bounded(args.seed, 1, 0, 0xffffffff);
    const exchange = store.craftExchange?.league === store.selectedLeague ? store.craftExchange : null;
    const data = await runCraftSimulationInWorker(db, {
      item: createCraftItem(base.id, ilvl), steps, targetModIds: ids,
      trials: bounded(args.trials, 1000, 1000, 5000), seed, prices: getCraftPrices(store.marketRates, store.selectedLeague, exchange),
    }, signal);
    return { ok: true, labelKo, summaryKo: `추정 적중 ${data.hits}/${data.trials}회`,
      data: { ...data, seed, league: store.selectedLeague, priceSource: exchange ? 'GGG Currency Exchange' : store.marketRates.source,
        priceAsOf: exchange ? new Date(exchange.hour * 1000).toISOString() : store.marketRates.updatedAt, estimated: true,
        probabilityModel: base.probabilityModel ?? 'legacy-estimate',
        ...(base.probabilityModel === 'pob2-level-model' ? { provenanceKo: CRAFT_PROVENANCE_BADGE_KO } : {}) } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, labelKo, summaryKo: message, data: { error: message } };
  }
}
