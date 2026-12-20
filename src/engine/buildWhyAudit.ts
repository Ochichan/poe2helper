import { POE2_UNIQUE_ITEMS, equipUniqueToSlot } from '../data/poe2ItemCatalog';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type {
  BuildProposal,
  BuildProposalAudit,
  ProposalOp,
} from '../types/ai';
import type { GearSlotId, Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import type {
  PobAblateGroupInput,
  PobAblateResult,
  PobOutputMap,
  PobStatBreakdownDiff,
} from '../types/pobPrecise';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import {
  buildBossBaselineState,
  buildVerificationCertificate,
  defaultBossPresetForLevel,
  evaluateHardFloors,
  floorInputFromPobOutputs,
  floorInputFromTsReport,
  type BossBaselinePresetId,
  type HardFloorSpec,
} from './buildFloors';
import { calculatePob2Build } from './pob2Engine';
import { gearSlotFromPobItemText } from './pobItemText';
import { GEAR_SLOT_TO_POB_SLOT, type Pob2CallFn } from './pob2SynergyBridge';

export interface AuditChangeGroup {
  id: string;
  labelKo: string;
  kind: 'unique' | 'keystone' | 'passive_cluster' | 'anoint' | 'supports' | 'other';
  addNodeIds: string[];
  removeNodeIds: string[];
  anointNodeId: string | null;
  uniqueItemId?: string;
  uniqueNameEn?: string;
  slotId?: GearSlotId;
  rawText?: string;
  priceEx?: number | null;
  supportOp?: Extract<ProposalOp, { kind: 'update_skill_supports' }>;
  ops: ProposalOp[];
}

export interface GroupAblationRow {
  id: string;
  labelKo: string;
  kind: AuditChangeGroup['kind'];
  soloDpsPct: number;
  soloEhpPct: number;
  soloPhysMaxHitPct: number;
  marginalDpsPct: number;
  marginalEhpPct: number;
  marginalPhysMaxHitPct: number;
  synergyDpsPct: number;
  synergyEhpPct: number;
  synergyPhysMaxHitPct: number;
  synergyBonusPct: number;
}

export interface WhyAuditResult {
  audit: BuildProposalAudit;
  groups: AuditChangeGroup[];
  groupAblations: GroupAblationRow[];
  breakdownDiffs: PobStatBreakdownDiff[];
  explanationFactsKo: string[];
  baseReport: Pob2CalcReport;
  candidateReport: Pob2CalcReport;
}

export interface AuditBuildProposalOptions {
  bossPreset?: BossBaselinePresetId;
  floorOverrides?: Partial<HardFloorSpec>;
  allowSelfAppliedDebuffs?: boolean;
  existingAudit?: BuildProposalAudit;
  unbuffedRatioPct?: number | null;
  budgetMs?: number;
}

function round2(v: number): number {
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function pctDelta(baseVal: number, nextVal: number): number {
  if (!Number.isFinite(baseVal) || baseVal <= 0) {
    return nextVal > 0 ? 100 : 0;
  }
  return ((nextVal - baseVal) / Math.abs(baseVal)) * 100;
}

function compositeScore(dpsPct: number, ehpPct: number, physPct: number): number {
  return dpsPct * 0.45 + ehpPct * 0.3 + physPct * 0.25;
}

function uniqueById(id: string) {
  return POE2_UNIQUE_ITEMS.find((u) => u.id === id) ?? null;
}

/**
 * Decomposes a BuildProposal's operations + state diff into clean causal change groups
 * suitable for Leave-One-Out and 2-way synergy ablation.
 */
export function decomposeProposalIntoGroups(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  proposal: Pick<BuildProposal, 'operations' | 'simulatedState'>,
): AuditChangeGroup[] {
  const groups: AuditChangeGroup[] = [];
  const baseAlloc = new Set(baseState.allocatedNodeIds);
  const simAlloc = new Set(proposal.simulatedState?.allocatedNodeIds ?? baseState.allocatedNodeIds);

  const addedNodes = [...simAlloc].filter((id) => !baseAlloc.has(id));
  const removedNodes = [...baseAlloc].filter((id) => !simAlloc.has(id));

  // 1. Unique / item swaps as individual groups
  let idx = 1;
  for (const op of proposal.operations) {
    if (op.kind === 'equip_unique') {
      const u = uniqueById(op.uniqueId);
      groups.push({
        id: `grp-uniq-${idx++}`,
        labelKo: `고유: ${u ? u.nameKo : op.uniqueId}`,
        kind: 'unique',
        addNodeIds: [],
        removeNodeIds: [],
        anointNodeId: null,
        uniqueItemId: op.uniqueId,
        uniqueNameEn: u?.nameEn,
        slotId: op.slotId,
        ops: [op],
      });
    } else if (op.kind === 'equip_pob_item') {
      groups.push({
        id: `grp-item-${idx++}`,
        labelKo: `아이템: ${op.labelKo || op.slotId}`,
        kind: 'unique',
        addNodeIds: [],
        removeNodeIds: [],
        anointNodeId: null,
        slotId: op.slotId,
        rawText: op.rawText,
        priceEx: op.priceEx ?? null,
        ops: [op],
      });
    } else if (op.kind === 'set_anoint' && op.nodeId && op.nodeId !== baseState.anointedNodeId) {
      const node = bundle.tree.nodes[op.nodeId];
      groups.push({
        id: `grp-anoint-${idx++}`,
        labelKo: `성유: ${node ? localizePoe2NodeNameKo(node) : op.nodeId}`,
        kind: 'anoint',
        addNodeIds: [],
        removeNodeIds: [],
        anointNodeId: op.nodeId,
        ops: [op],
      });
    } else if (op.kind === 'update_skill_supports') {
      groups.push({
        id: `grp-sup-${idx++}`,
        labelKo: `보조 젬 조합 (${op.supportGemIds.length}서포트)`,
        kind: 'supports',
        addNodeIds: [],
        removeNodeIds: [],
        anointNodeId: null,
        supportOp: op,
        ops: [op],
      });
    }
  }

  // 2. Added Keystones as individual groups (critical for unique × keystone synergy)
  const keystoneIds = new Set<string>();
  for (const id of addedNodes) {
    const node = bundle.tree.nodes[id];
    if (node && node.kind === 'keystone') {
      keystoneIds.add(id);
      groups.push({
        id: `grp-ks-${idx++}`,
        labelKo: `키스톤: ${localizePoe2NodeNameKo(node)}`,
        kind: 'keystone',
        addNodeIds: [id],
        removeNodeIds: [],
        anointNodeId: null,
        ops: [],
      });
    }
  }

  // 3. Remaining added passive nodes (split by key notable if sparse, else unified path group)
  const nonKsAdded = addedNodes.filter((id) => !keystoneIds.has(id));
  if (nonKsAdded.length > 0) {
    const addedNotables = nonKsAdded
      .map((id) => bundle.tree.nodes[id])
      .filter((n): n is NonNullable<typeof n> => Boolean(n && (n.kind === 'notable' || n.kind === 'jewel')));
    const notablePreview = addedNotables
      .slice(0, 2)
      .map((n) => localizePoe2NodeNameKo(n))
      .join('·');
    const labelKo = notablePreview
      ? `패시브 확장: ${notablePreview} (+${nonKsAdded.length}P)`
      : `패시브 경로 확장 (+${nonKsAdded.length}P)`;
    groups.push({
      id: `grp-pass-add-${idx++}`,
      labelKo,
      kind: 'passive_cluster',
      addNodeIds: nonKsAdded,
      removeNodeIds: [],
      anointNodeId: null,
      ops: [],
    });
  }

  // 4. Removed passive nodes (respec/prune)
  if (removedNodes.length > 0) {
    const removedNotables = removedNodes
      .map((id) => bundle.tree.nodes[id])
      .filter((n): n is NonNullable<typeof n> => Boolean(n && (n.kind === 'notable' || n.kind === 'keystone')));
    const preview = removedNotables
      .slice(0, 2)
      .map((n) => localizePoe2NodeNameKo(n))
      .join('·');
    groups.push({
      id: `grp-pass-rem-${idx++}`,
      labelKo: preview
        ? `패시브 철거: ${preview} (-${removedNodes.length}P)`
        : `패시브 노드 철거 (-${removedNodes.length}P)`,
      kind: 'passive_cluster',
      addNodeIds: [],
      removeNodeIds: removedNodes,
      anointNodeId: null,
      ops: [],
    });
  }

  return groups.slice(0, 10);
}

function applyGroupsToState(
  baseState: Pob2BuildState,
  groups: readonly AuditChangeGroup[],
): Pob2BuildState {
  if (groups.length === 0) return baseState;
  const alloc = new Set(baseState.allocatedNodeIds);
  let anointedNodeId = baseState.anointedNodeId ?? null;
  let gear = baseState.gear;
  let skills = baseState.skills;

  for (const g of groups) {
    for (const id of g.removeNodeIds) alloc.delete(id);
    for (const id of g.addNodeIds) alloc.add(id);
    if (g.anointNodeId !== null) anointedNodeId = g.anointNodeId;

    if (g.uniqueItemId && g.slotId) {
      const u = uniqueById(g.uniqueItemId);
      if (u) {
        gear = {
          ...gear,
          [g.slotId]: equipUniqueToSlot(u, g.slotId),
        };
      }
    } else if (g.rawText && g.slotId) {
      const parsed = gearSlotFromPobItemText(g.slotId, g.rawText);
      if (parsed) {
        gear = {
          ...gear,
          [g.slotId]: parsed,
        };
      }
    }

    if (g.supportOp) {
      const targetId = g.supportOp.setupId || baseState.activeSkillSetupId;
      skills = skills.map((s) =>
        s.id === targetId
          ? {
              ...s,
              supportIds: [...g.supportOp!.supportGemIds],
              disabledSupportIndices: g.supportOp!.disabledSupportIndices
                ? [...g.supportOp!.disabledSupportIndices]
                : [],
            }
          : s,
      );
    }
  }

  return {
    ...baseState,
    allocatedNodeIds: [...alloc],
    anointedNodeId,
    gear,
    skills,
  };
}

function formatModDiffLines(diffs: PobStatBreakdownDiff[]): string[] {
  const STAT_LABELS_KO: Record<string, string> = {
    TotalEHP: '총 EHP',
    PhysicalMaximumHitTaken: '물리 최대 피격',
    CombinedDPS: '종합 DPS',
    EnergyShield: '에너지 보호막',
    Armour: '방어도',
  };
  const lines: string[] = [];
  for (const statDiff of diffs) {
    const statKo = STAT_LABELS_KO[statDiff.stat] ?? statDiff.label ?? statDiff.stat;
    for (const m of statDiff.modDiffs.slice(0, 3)) {
      const tag = m.change === 'added' ? '추가' : m.change === 'removed' ? '제거' : '변경';
      const valText =
        m.change === 'changed' && m.beforeValue
          ? `${m.beforeValue} → ${m.displayValue}`
          : m.displayValue;
      const src = m.sourceName || m.source || m.name;
      lines.push(`[${statKo}] ${tag}: ${valText} ${m.name} (${src})`.trim());
      if (lines.length >= 6) return lines;
    }
  }
  return lines;
}

export function evaluatePlayability(
  report: Pob2CalcReport,
  opts: {
    unbuffedRatioPct?: number | null;
    lifeRegenPerSec?: number | null;
    hasUnknownPriceUnique?: boolean;
  } = {},
): BuildProposalAudit['playability'] {
  const physRatio =
    report.overallEhp > 0 ? Math.round((report.physMaxHit / report.overallEhp) * 1000) / 1000 : 0;
  const unbuffedRatioPct = opts.unbuffedRatioPct ?? null;
  const flags: BuildProposalAudit['playability']['flags'] = [];

  if (physRatio > 0 && physRatio < 0.15) {
    flags.push({
      severity: 'warn',
      code: 'oneshot_skew',
      detailKo: `EHP 대비 물리 최대 피격 비율이 ${Math.round(physRatio * 100)}%로 낮아 보스 강타 원샷 위험이 있습니다.`,
    });
  }
  if (unbuffedRatioPct !== null && unbuffedRatioPct < 55) {
    flags.push({
      severity: 'warn',
      code: 'conditional_gap',
      detailKo: `비버프(UNBUFFED) 비율이 ${unbuffedRatioPct}%로 조건부 버프가 꺼진 구간에서 화력/생존 저하가 큽니다.`,
    });
  }
  if (report.baseSkillSpeed > 0 && report.actionsPerSec > 0 && report.actionsPerSec < report.baseSkillSpeed * 0.9) {
    flags.push({
      severity: 'warn',
      code: 'clunky_speed',
      detailKo: `행동 속도(${report.actionsPerSec.toFixed(2)}/s)가 기본 속도(${report.baseSkillSpeed.toFixed(2)}/s)의 90% 미만이라 조작감이 무거울 수 있습니다.`,
    });
  }
  if (
    typeof opts.lifeRegenPerSec === 'number' &&
    Number.isFinite(opts.lifeRegenPerSec) &&
    report.totalLife > 1 &&
    report.totalEs < report.totalLife &&
    opts.lifeRegenPerSec < report.totalLife * 0.015
  ) {
    flags.push({
      severity: 'info',
      code: 'low_life_recovery',
      detailKo: `초당 생명력 재생(${Math.round(opts.lifeRegenPerSec)}/s)이 최대 생명력의 1.5% 미만입니다. 흡수·처치 시 회복 기제를 확인하세요.`,
    });
  }
  if (opts.hasUnknownPriceUnique) {
    flags.push({
      severity: 'info',
      code: 'price_unknown',
      detailKo: '일부 고유 아이템은 실시간 시세가 미확인 상태이므로 거래소 시세를 직접 확인하세요.',
    });
  }

  return {
    grade: flags.some((f) => f.severity === 'warn') ? '조작감 주의' : '실전 권장',
    netManaPerSec: round2(report.netManaPerSec),
    unbuffedRatioPct,
    physMaxHitRatio: physRatio,
    actionsPerSec: round2(report.actionsPerSec),
    flags,
  };
}

function buildExplanationFactsKo(
  audit: BuildProposalAudit,
  ablations: GroupAblationRow[],
): string[] {
  const facts: string[] = [];
  const lock = audit.certificate.configLock;
  facts.push(
    `[검증 전제] ${lock.bossPresetLabelKo} 고정 · 저항 페널티 ${lock.resistPenaltyPct}% · 충전/플라스크/미증명 디버프 OFF · 8대 Floor ${audit.certificate.floors.filter((f) => f.passed).length}/${audit.certificate.floors.length} 통과 (${audit.engineVerified === 'pob2' ? 'PoB2 정밀 검증' : '고속 TS 엔진'})`,
  );

  for (const syn of audit.synergyInteractions.slice(0, 3)) {
    const metricKo = syn.metric === 'dps' ? 'DPS' : syn.metric === 'ehp' ? 'EHP' : '물리 최대 피격';
    facts.push(
      `[시너지 인과] ${syn.elementsKo.join(' + ')} → ${metricKo} 단독(${syn.soloDeltasPct.map((v) => `${v >= 0 ? '+' : ''}${v}%`).join(', ')}) 대비 동시 적용 시 ${syn.combinedDeltaPct >= 0 ? '+' : ''}${syn.combinedDeltaPct}% (시너지 보너스 ${syn.synergyBonusPct >= 0 ? '+' : ''}${syn.synergyBonusPct}%)`,
    );
  }

  if (audit.synergyInteractions.length === 0 && ablations.length > 0) {
    const top = [...ablations].sort(
      (a, b) =>
        Math.abs(b.marginalDpsPct) + Math.abs(b.marginalEhpPct) -
        (Math.abs(a.marginalDpsPct) + Math.abs(a.marginalEhpPct)),
    )[0];
    if (top) {
      facts.push(
        `[핵심 기여] ${top.labelKo}: DPS ${top.marginalDpsPct >= 0 ? '+' : ''}${top.marginalDpsPct}%, EHP ${top.marginalEhpPct >= 0 ? '+' : ''}${top.marginalEhpPct}%, 물리 피격 ${top.marginalPhysMaxHitPct >= 0 ? '+' : ''}${top.marginalPhysMaxHitPct}%`,
      );
    }
  }

  if (audit.temporalPlan) {
    facts.push(
      `[시간축 임대→철거] Lv.${audit.temporalPlan.currentLevel} 임시 임대 ${audit.temporalPlan.rentNodeIds.length}P → Lv.${audit.temporalPlan.targetLevel} 엔드게임 전환 ${audit.temporalPlan.endgamePivotNodeIds.length}P`,
    );
  }

  facts.push(
    `[실전 조작감] ${audit.playability.grade} · 순수 마나 ${audit.playability.netManaPerSec >= 0 ? '+' : ''}${audit.playability.netManaPerSec}/s · 행동 속도 ${audit.playability.actionsPerSec}/s${audit.playability.flags.length > 0 ? ` · 주의 ${audit.playability.flags.length}건` : ''}`,
  );
  return facts;
}

/**
 * Synchronous TypeScript causal "Why?" ablation & playability audit for a BuildProposal.
 * Runs under locked Boss Baseline and computes Leave-One-Out + 2-way synergy interactions.
 */
export function auditBuildProposal(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  proposal: Pick<BuildProposal, 'operations' | 'simulatedState' | 'audit'>,
  opts: AuditBuildProposalOptions = {},
): WhyAuditResult {
  const existing = opts.existingAudit ?? proposal.audit;
  const preset = opts.bossPreset ?? defaultBossPresetForLevel(baseState.level);
  const { evalState: evalBaseState, configLock, floorSpec } = buildBossBaselineState(baseState, {
    preset,
    gemsData: bundle.gems,
    floorOverrides: opts.floorOverrides,
    allowSelfAppliedDebuffs: opts.allowSelfAppliedDebuffs,
  });

  const groups = decomposeProposalIntoGroups(bundle, baseState, proposal);

  // Evaluate candidate under the EXACT same locked Boss Baseline config/flasks.
  const rawCandidateState = proposal.simulatedState ?? applyGroupsToState(baseState, groups);
  const { evalState: evalCandidateState } = buildBossBaselineState(rawCandidateState, {
    preset,
    gemsData: bundle.gems,
    floorOverrides: opts.floorOverrides,
    allowSelfAppliedDebuffs: opts.allowSelfAppliedDebuffs,
  });

  const baseReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, evalBaseState);
  const candidateReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, evalCandidateState);

  // Compute Leave-One-Out reference from applying `groups` only so ungrouped or capped
  // operations are never folded into every group's marginal contribution.
  const groupsFullState = applyGroupsToState(evalBaseState, groups);
  const groupsFullReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, groupsFullState);
  const fullDpsPct = pctDelta(baseReport.effectiveDps, groupsFullReport.effectiveDps);
  const fullEhpPct = pctDelta(baseReport.overallEhp, groupsFullReport.overallEhp);
  const fullPhysPct = pctDelta(baseReport.physMaxHit, groupsFullReport.physMaxHit);
  const fullScore = compositeScore(fullDpsPct, fullEhpPct, fullPhysPct);

  const soloByIdx: Array<{ dpsPct: number; ehpPct: number; physPct: number; score: number }> = [];
  const groupAblations: GroupAblationRow[] = [];

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const soloState = applyGroupsToState(evalBaseState, [g]);
    const soloRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, soloState);
    const sDps = pctDelta(baseReport.effectiveDps, soloRep.effectiveDps);
    const sEhp = pctDelta(baseReport.overallEhp, soloRep.overallEhp);
    const sPhys = pctDelta(baseReport.physMaxHit, soloRep.physMaxHit);
    const sScore = compositeScore(sDps, sEhp, sPhys);
    soloByIdx.push({ dpsPct: sDps, ehpPct: sEhp, physPct: sPhys, score: sScore });

    let mDps = sDps;
    let mEhp = sEhp;
    let mPhys = sPhys;
    let mScore = sScore;
    if (groups.length >= 2) {
      const withoutGroups = groups.filter((_, j) => j !== i);
      const wState = applyGroupsToState(evalBaseState, withoutGroups);
      const wRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, wState);
      const wDps = pctDelta(baseReport.effectiveDps, wRep.effectiveDps);
      const wEhp = pctDelta(baseReport.overallEhp, wRep.overallEhp);
      const wPhys = pctDelta(baseReport.physMaxHit, wRep.physMaxHit);
      const wScore = compositeScore(wDps, wEhp, wPhys);
      mDps = fullDpsPct - wDps;
      mEhp = fullEhpPct - wEhp;
      mPhys = fullPhysPct - wPhys;
      mScore = fullScore - wScore;
    }

    groupAblations.push({
      id: g.id,
      labelKo: g.labelKo,
      kind: g.kind,
      soloDpsPct: round2(sDps),
      soloEhpPct: round2(sEhp),
      soloPhysMaxHitPct: round2(sPhys),
      marginalDpsPct: round2(mDps),
      marginalEhpPct: round2(mEhp),
      marginalPhysMaxHitPct: round2(mPhys),
      synergyDpsPct: round2(mDps - sDps),
      synergyEhpPct: round2(mEhp - sEhp),
      synergyPhysMaxHitPct: round2(mPhys - sPhys),
      synergyBonusPct: round2(mScore - sScore),
    });
  }

  // Pairwise 2-way synergy interactions: Δ(A+B) - Δ(A) - Δ(B)
  const synergyInteractions: BuildProposalAudit['synergyInteractions'] = [];
  if (groups.length >= 2 && groups.length <= 6) {
    for (let i = 0; i < groups.length - 1; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const pairState = applyGroupsToState(evalBaseState, [groups[i], groups[j]]);
        const pairRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pairState);
        const pDps = pctDelta(baseReport.effectiveDps, pairRep.effectiveDps);
        const pEhp = pctDelta(baseReport.overallEhp, pairRep.overallEhp);
        const pPhys = pctDelta(baseReport.physMaxHit, pairRep.physMaxHit);

        const synDps = pDps - soloByIdx[i].dpsPct - soloByIdx[j].dpsPct;
        const synEhp = pEhp - soloByIdx[i].ehpPct - soloByIdx[j].ehpPct;
        const synPhys = pPhys - soloByIdx[i].physPct - soloByIdx[j].physPct;

        const bestMetric: {
          metric: 'dps' | 'ehp' | 'maxHit';
          syn: number;
          comb: number;
          solos: [number, number];
        } =
          Math.abs(synPhys) >= Math.abs(synDps) && Math.abs(synPhys) >= Math.abs(synEhp)
            ? { metric: 'maxHit', syn: synPhys, comb: pPhys, solos: [soloByIdx[i].physPct, soloByIdx[j].physPct] }
            : Math.abs(synEhp) >= Math.abs(synDps)
              ? { metric: 'ehp', syn: synEhp, comb: pEhp, solos: [soloByIdx[i].ehpPct, soloByIdx[j].ehpPct] }
              : { metric: 'dps', syn: synDps, comb: pDps, solos: [soloByIdx[i].dpsPct, soloByIdx[j].dpsPct] };

        if (Math.abs(bestMetric.syn) >= 0.8) {
          synergyInteractions.push({
            elementsKo: [groups[i].labelKo, groups[j].labelKo],
            metric: bestMetric.metric,
            soloDeltasPct: [round2(bestMetric.solos[0]), round2(bestMetric.solos[1])],
            combinedDeltaPct: round2(bestMetric.comb),
            synergyBonusPct: round2(bestMetric.syn),
            topBreakdownDiffs: [],
          });
        }
      }
    }
    synergyInteractions.sort((a, b) => Math.abs(b.synergyBonusPct) - Math.abs(a.synergyBonusPct));
  }

  // Always include top causal driver if no strong non-linear pair exceeded threshold
  if (synergyInteractions.length === 0 && groupAblations.length > 0) {
    const top = [...groupAblations].sort(
      (a, b) =>
        Math.abs(b.marginalDpsPct) + Math.abs(b.marginalEhpPct) + Math.abs(b.marginalPhysMaxHitPct) -
        (Math.abs(a.marginalDpsPct) + Math.abs(a.marginalEhpPct) + Math.abs(a.marginalPhysMaxHitPct)),
    )[0];
    if (top) {
      const metric: 'dps' | 'ehp' | 'maxHit' =
        Math.abs(top.marginalPhysMaxHitPct) >= Math.abs(top.marginalDpsPct) &&
        Math.abs(top.marginalPhysMaxHitPct) >= Math.abs(top.marginalEhpPct)
          ? 'maxHit'
          : Math.abs(top.marginalEhpPct) >= Math.abs(top.marginalDpsPct)
            ? 'ehp'
            : 'dps';
      const soloVal =
        metric === 'dps' ? top.soloDpsPct : metric === 'ehp' ? top.soloEhpPct : top.soloPhysMaxHitPct;
      const combVal =
        metric === 'dps'
          ? round2(fullDpsPct)
          : metric === 'ehp'
            ? round2(fullEhpPct)
            : round2(fullPhysPct);
      const synVal =
        metric === 'dps' ? top.synergyDpsPct : metric === 'ehp' ? top.synergyEhpPct : top.synergyPhysMaxHitPct;
      synergyInteractions.push({
        elementsKo: [top.labelKo],
        metric,
        soloDeltasPct: [soloVal],
        combinedDeltaPct: combVal,
        synergyBonusPct: synVal,
        topBreakdownDiffs: [],
      });
    }
  }

  const floorInput = floorInputFromTsReport(candidateReport, evalCandidateState);
  const floorEval = evaluateHardFloors(floorInput, floorSpec);
  const certificate =
    existing?.engineVerified === 'pob2'
      ? existing.certificate
      : buildVerificationCertificate(configLock, floorEval, {
          budgetTier: existing?.certificate.budgetTier,
          antiMetaBlockedKo: existing?.certificate.antiMetaBlockedKo,
        });

  const baseAllocSet = new Set(baseState.allocatedNodeIds);
  const simAllocSet = new Set(rawCandidateState.allocatedNodeIds);
  const respecPointsUsed =
    existing?.respecPointsUsed ??
    [...baseAllocSet].filter((id) => !simAllocSet.has(id)).length;

  const hasUnknownPriceUnique = groups.some((g) => g.kind === 'unique' && g.priceEx === null);
  const playability = evaluatePlayability(candidateReport, {
    unbuffedRatioPct: opts.unbuffedRatioPct ?? existing?.playability.unbuffedRatioPct ?? null,
    hasUnknownPriceUnique,
  });

  const audit: BuildProposalAudit = {
    niche: existing?.niche ?? (respecPointsUsed > 0 ? 'alien' : 'playable'),
    engineVerified: existing?.engineVerified ?? 'ts_fast',
    estimatedCostEx: existing?.estimatedCostEx ?? null,
    respecPointsUsed,
    certificate,
    synergyInteractions: synergyInteractions.slice(0, 5),
    playability,
    ...(existing?.temporalPlan ? { temporalPlan: existing.temporalPlan } : {}),
  };

  return {
    audit,
    groups,
    groupAblations,
    breakdownDiffs: [],
    explanationFactsKo: buildExplanationFactsKo(audit, groupAblations),
    baseReport,
    candidateReport,
  };
}

/**
 * Asynchronous desktop-upgradeable "Why?" Audit:
 * Runs TS ablation first, then when the embedded PoB2 LuaJIT VM is available calls
 * `ablateCandidate` to retrieve exact PoB2 Leave-One-Out deltas, pairwise synergies,
 * and before/after `statBreakdown` mod diffs.
 */
export async function auditBuildProposalAsync(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  proposal: Pick<BuildProposal, 'operations' | 'simulatedState' | 'audit'>,
  opts: AuditBuildProposalOptions & {
    withBuild?: <T>(job: (call: Pob2CallFn) => Promise<T>) => Promise<T>;
    signal?: AbortSignal;
    onProgress?: (note: string) => void;
  } = {},
): Promise<WhyAuditResult> {
  const tsAudit = auditBuildProposal(bundle, baseState, proposal, opts);
  if (!opts.withBuild || tsAudit.groups.length === 0 || opts.signal?.aborted) {
    return tsAudit;
  }

  try {
    opts.onProgress?.('임베디드 PoB2 엔진으로 "왜?" Leave-One-Out 어블레이션 및 모디파이어 차분 분석 중…');
    // Check whether proposal contains ops not modeled in ablateCandidate (e.g. support swaps, crafting, custom mods)
    const POB_ABLATE_SUPPORTED_OPS = new Set([
      'allocate_node_path',
      'unallocate_node',
      'respec_tree',
      'set_anoint',
      'equip_unique',
      'equip_pob_item',
    ]);
    const hasUnsupportedOps = proposal.operations.some((op) => !POB_ABLATE_SUPPORTED_OPS.has(op.kind));
    let skippedGroupCount = 0;

    const pobRes = await opts.withBuild(async (call) => {
      const luaGroups: PobAblateGroupInput[] = [];
      for (const g of tsAudit.groups) {
        const addNodeIds = g.addNodeIds.map(Number).filter((n) => Number.isInteger(n) && n > 0);
        const removeNodeIds = g.removeNodeIds.map(Number).filter((n) => Number.isInteger(n) && n > 0);
        const anointNum = g.anointNodeId ? Number(g.anointNodeId) : null;
        const items: Array<{ slot: string; raw: string }> = [];

        let missingItemRaw = false;
        if (g.slotId) {
          const pobSlot = GEAR_SLOT_TO_POB_SLOT[g.slotId];
          if (pobSlot) {
            let raw = g.rawText ?? null;
            if (!raw && g.uniqueNameEn) {
              try {
                const uRes = await call<{ raw?: string }>('uniqueItem', { name: g.uniqueNameEn });
                raw = typeof uRes?.raw === 'string' ? uRes.raw : null;
              } catch {
                raw = null;
              }
            }
            if (raw) items.push({ slot: pobSlot, raw });
            else missingItemRaw = true;
          } else {
            missingItemRaw = true;
          }
        }

        if (!missingItemRaw && (addNodeIds.length > 0 || removeNodeIds.length > 0 || anointNum || items.length > 0)) {
          luaGroups.push({
            id: g.id,
            label: g.labelKo,
            kind: g.kind,
            ...(addNodeIds.length > 0 ? { addNodeIds } : {}),
            ...(removeNodeIds.length > 0 ? { removeNodeIds } : {}),
            ...(anointNum && Number.isInteger(anointNum) ? { anointNodeId: anointNum } : {}),
            ...(items.length > 0 ? { items } : {}),
          });
        } else {
          skippedGroupCount++;
        }
      }

      if (luaGroups.length === 0) return null;
      return call<PobAblateResult>('ablateCandidate', {
        bossPreset: tsAudit.audit.certificate.configLock.bossPreset,
        groups: luaGroups,
        budgetMs: opts.budgetMs ?? 5000,
      });
    });

    if (!pobRes || opts.signal?.aborted) return tsAudit;

    const isFullPobCoverage =
      !pobRes.timedOut && !hasUnsupportedOps && skippedGroupCount === 0;

    const modDiffLines = formatModDiffLines(pobRes.breakdownDiffs ?? []);
    const upgradedAblations: GroupAblationRow[] = (pobRes.ablations ?? []).map((a) => ({
      id: a.id,
      labelKo: a.label,
      kind: (a.kind as AuditChangeGroup['kind']) ?? 'passive_cluster',
      soloDpsPct: a.soloDpsPct,
      soloEhpPct: a.soloEhpPct,
      soloPhysMaxHitPct: a.soloPhysMaxHitPct,
      marginalDpsPct: a.marginalDpsPct,
      marginalEhpPct: a.marginalEhpPct,
      marginalPhysMaxHitPct: a.marginalPhysMaxHitPct,
      synergyDpsPct: a.synergyDpsPct,
      synergyEhpPct: a.synergyEhpPct,
      synergyPhysMaxHitPct: a.synergyPhysMaxHitPct,
      synergyBonusPct: a.synergyBonusPct,
    }));

    const upgradedInteractions: BuildProposalAudit['synergyInteractions'] = (
      pobRes.pairwiseSynergies ?? []
    )
      .slice(0, 4)
      .map((pair, idx) => {
        const hasPhysSolos =
          typeof pair.soloAPhysMaxHitPct === 'number' &&
          Number.isFinite(pair.soloAPhysMaxHitPct) &&
          typeof pair.soloBPhysMaxHitPct === 'number' &&
          Number.isFinite(pair.soloBPhysMaxHitPct);
        const metric: 'dps' | 'ehp' | 'maxHit' =
          hasPhysSolos &&
          Math.abs(pair.synergyPhysMaxHitPct) >= Math.abs(pair.synergyDpsPct) &&
          Math.abs(pair.synergyPhysMaxHitPct) >= Math.abs(pair.synergyEhpPct)
            ? 'maxHit'
            : Math.abs(pair.synergyEhpPct) >= Math.abs(pair.synergyDpsPct)
              ? 'ehp'
              : 'dps';
        return {
          elementsKo: [pair.groupALabel, pair.groupBLabel],
          metric,
          soloDeltasPct:
            metric === 'dps'
              ? [pair.soloADpsPct, pair.soloBDpsPct]
              : metric === 'maxHit'
                ? [pair.soloAPhysMaxHitPct!, pair.soloBPhysMaxHitPct!]
                : [pair.soloAEhpPct, pair.soloBEhpPct],
          combinedDeltaPct:
            metric === 'dps'
              ? pair.combinedDpsPct
              : metric === 'ehp'
                ? pair.combinedEhpPct
                : pair.combinedPhysMaxHitPct,
          synergyBonusPct:
            metric === 'dps'
              ? pair.synergyDpsPct
              : metric === 'ehp'
                ? pair.synergyEhpPct
                : pair.synergyPhysMaxHitPct,
          topBreakdownDiffs: idx === 0 ? modDiffLines : [],
        };
      });

    if (upgradedInteractions.length === 0 && tsAudit.audit.synergyInteractions.length > 0) {
      upgradedInteractions.push({
        ...tsAudit.audit.synergyInteractions[0],
        topBreakdownDiffs: modDiffLines,
      });
    } else if (upgradedInteractions.length === 0 && upgradedAblations.length > 0) {
      const top = upgradedAblations[0];
      const useEhp = Math.abs(top.marginalEhpPct) >= Math.abs(top.marginalDpsPct);
      upgradedInteractions.push({
        elementsKo: [top.labelKo],
        metric: useEhp ? 'ehp' : 'dps',
        soloDeltasPct: [useEhp ? top.soloEhpPct : top.soloDpsPct],
        combinedDeltaPct: useEhp ? pobRes.combinedPct.ehpPct : pobRes.combinedPct.dpsPct,
        synergyBonusPct: useEhp ? top.synergyEhpPct : top.synergyDpsPct,
        topBreakdownDiffs: modDiffLines,
      });
    }

    // Upgrade certificate and engineVerified ONLY when PoB2 ablation covered the complete
    // proposal without timing out or skipping unsupported change groups.
    let upgradedCert = tsAudit.audit.certificate;
    if (
      isFullPobCoverage &&
      pobRes.combinedStats &&
      typeof pobRes.combinedStats.PhysicalMaximumHitTaken === 'number'
    ) {
      const preset = opts.bossPreset ?? defaultBossPresetForLevel(baseState.level);
      const { floorSpec } = buildBossBaselineState(baseState, {
        preset,
        gemsData: bundle.gems,
        floorOverrides: opts.floorOverrides,
        allowSelfAppliedDebuffs: opts.allowSelfAppliedDebuffs,
      });
      const activeSetup =
        baseState.skills.find((s) => s.id === baseState.activeSkillSetupId) ?? baseState.skills[0];
      const activeGem = activeSetup
        ? bundle.gems.activeSkills.find((sk) => sk.id === activeSetup.activeSkillId)
        : undefined;
      const isMinionBuild = Boolean(activeGem?.tags?.some((t) => t.toLowerCase() === 'minion'));
      const pobFloorInput = floorInputFromPobOutputs(
        pobRes.combinedStats as unknown as PobOutputMap,
        isMinionBuild,
        {
          baseSkillSpeed:
            tsAudit.candidateReport.baseSkillSpeed > 0 ? tsAudit.candidateReport.baseSkillSpeed : undefined,
        },
      );
      const pobFloorEval = evaluateHardFloors(pobFloorInput, floorSpec);
      upgradedCert = buildVerificationCertificate(
        {
          ...tsAudit.audit.certificate.configLock,
          disabledUserBuffsKo: Array.from(
            new Set([
              ...tsAudit.audit.certificate.configLock.disabledUserBuffsKo,
              ...(pobRes.configLock?.disabledUserBuffsKo ?? []),
            ]),
          ),
        },
        pobFloorEval,
        {
          budgetTier: tsAudit.audit.certificate.budgetTier,
          antiMetaBlockedKo: tsAudit.audit.certificate.antiMetaBlockedKo,
        },
      );
    }

    const pobLifeRegen =
      isFullPobCoverage && typeof pobRes.combinedStats?.LifeRegenRecovery === 'number'
        ? pobRes.combinedStats.LifeRegenRecovery
        : null;
    const upgradedPlayability = evaluatePlayability(tsAudit.candidateReport, {
      unbuffedRatioPct: opts.unbuffedRatioPct ?? tsAudit.audit.playability.unbuffedRatioPct,
      lifeRegenPerSec: pobLifeRegen,
      hasUnknownPriceUnique: tsAudit.groups.some((g) => g.kind === 'unique' && g.priceEx === null),
    });

    const upgradedAudit: BuildProposalAudit = {
      ...tsAudit.audit,
      engineVerified: isFullPobCoverage ? 'pob2' : tsAudit.audit.engineVerified,
      certificate: upgradedCert,
      synergyInteractions: isFullPobCoverage ? upgradedInteractions : tsAudit.audit.synergyInteractions.map((s, i) => (
        i === 0 && modDiffLines.length > 0 ? { ...s, topBreakdownDiffs: modDiffLines } : s
      )),
      playability: upgradedPlayability,
    };

    const facts = buildExplanationFactsKo(
      upgradedAudit,
      isFullPobCoverage && upgradedAblations.length > 0 ? upgradedAblations : tsAudit.groupAblations,
    );
    if (!isFullPobCoverage) {
      const reason = pobRes.timedOut
        ? 'PoB2 어블레이션 시간 예산 초과'
        : 'PoB2 어블레이션 미지원 변경(서포트 젬/제작 등) 포함';
      facts.push(`[부분 검증 안내] ${reason}로 전체 8대 Floor 인증은 고속 TS 엔진 기준으로 유지했습니다.`);
    }

    return {
      ...tsAudit,
      audit: upgradedAudit,
      groupAblations:
        isFullPobCoverage && upgradedAblations.length > 0 ? upgradedAblations : tsAudit.groupAblations,
      breakdownDiffs: pobRes.breakdownDiffs ?? [],
      explanationFactsKo: facts,
    };
  } catch {
    return tsAudit;
  }
}
