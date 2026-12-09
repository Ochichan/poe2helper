import {
  POE2_ITEM_BASES,
  POE2_UNIQUE_ITEMS,
  applyPob2PatchModeTransition,
  craftGearSlotFromBase,
  createDefaultCharms,
  createDefaultFlasks,
  equipUniqueToSlot,
} from '../data/poe2ItemCatalog';
import { tryToggleAtlasNodeWithDeps } from '../data/poe2AtlasTree';
import {
  DEFAULT_BUILD_CONFIG,
  mergeBuildConfig,
  sameBuildConfig,
} from '../engine/buildConfigEngine';
import {
  calculatePob2Build,
  findShortestPassivePath,
} from '../engine/pob2Engine';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { BuildProposal, BuildProposalDelta, ProposalOp } from '../types/ai';
import type { Pob2BuildState, Pob2CalcReport } from '../types/pob2';

function canonicalSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalSerialize(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const entries: string[] = [];
  for (const key of keys) {
    const v = record[key];
    if (v === undefined) continue;
    entries.push(`${JSON.stringify(key)}:${canonicalSerialize(v)}`);
  }
  return `{${entries.join(',')}}`;
}

/**
 * Complete deterministic fingerprint of the full `Pob2BuildState` so any intervening user edit
 * (swapping a node, editing a mod line, changing flasks/charms/jewels/config/etc.) invalidates
 * the cached `simulatedState` and triggers clean re-simulation instead of clobbering edits.
 */
export function fingerprintBuildState(state: Pob2BuildState): string {
  return canonicalSerialize(state);
}

const DELTA_SPECS: Array<{
  key: keyof Pob2CalcReport;
  labelKo: string;
  unit: '' | '%';
}> = [
  { key: 'effectiveDps', labelKo: '유효 DPS', unit: '' },
  { key: 'overallEhp', labelKo: '유효 체력 (EHP)', unit: '' },
  { key: 'totalLife', labelKo: '최대 생명력', unit: '' },
  { key: 'totalEs', labelKo: '에너지 보호막', unit: '' },
  { key: 'eleResPct', labelKo: '최저 원소 저항', unit: '%' },
  { key: 'chaosResPct', labelKo: '카오스 저항', unit: '%' },
  { key: 'physMaxHit', labelKo: '물리 최대 피격', unit: '' },
  { key: 'eleMaxHit', labelKo: '원소 최대 피격', unit: '' },
  { key: 'freeSpirit', labelKo: '잔여 정신력', unit: '' },
];

export interface ProposalSimulationResult {
  ok: boolean;
  proposal?: BuildProposal;
  warningsKo: string[];
  errorKo?: string;
}

function resolveClassStartIds(bundle: LoadedPob2Bundle, state: Pob2BuildState): { classStartId: string; ascStartId: string | null } {
  const cls = bundle.tree.classes.find((c) => c.id === state.classId) ?? bundle.tree.classes[0];
  const asc = cls?.ascendancies.find((a) => a.id === state.ascendancyId);
  return {
    classStartId: cls?.startNodeId ?? '',
    ascStartId: asc?.startNodeId ?? null,
  };
}

function clampLinkSockets(count: number): 2 | 3 | 4 | 5 | 6 {
  if (count <= 2) return 2;
  if (count === 3) return 3;
  if (count === 4) return 4;
  if (count === 5) return 5;
  return 6;
}

export function applyProposalOperationsToClone(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  operations: readonly ProposalOp[],
): { nextState: Pob2BuildState; changesKo: string[]; warningsKo: string[] } {
  let next: Pob2BuildState = structuredClone(baseState);
  const changesKo: string[] = [];
  const warningsKo: string[] = [];

  for (const op of operations) {
    switch (op.kind) {
      case 'allocate_node_path': {
        const node = bundle.tree.nodes[op.nodeId];
        if (!node) {
          warningsKo.push(`패시브 노드 ID(${op.nodeId})를 찾을 수 없어 건너뛰었습니다.`);
          break;
        }
        if (next.allocatedNodeIds.includes(op.nodeId)) {
          warningsKo.push(`"${localizePoe2NodeNameKo(node)}" 노드는 이미 할당되어 있습니다.`);
          break;
        }
        const { classStartId, ascStartId } = resolveClassStartIds(bundle, next);
        const path = findShortestPassivePath(
          bundle.tree,
          new Set(next.allocatedNodeIds),
          op.nodeId,
          classStartId,
          ascStartId,
        );
        if (path.length === 0) {
          warningsKo.push(`"${localizePoe2NodeNameKo(node)}" 노드까지 연결 경로를 찾지 못했습니다.`);
          break;
        }
        const set = new Set(next.allocatedNodeIds);
        for (const id of path) set.add(id);
        next.allocatedNodeIds = [...set];
        changesKo.push(`패시브 경로 할당: ${localizePoe2NodeNameKo(node)} (+${path.length}P)`);
        break;
      }

      case 'unallocate_node': {
        if (!next.allocatedNodeIds.includes(op.nodeId)) {
          warningsKo.push(`노드(${op.nodeId})는 할당되어 있지 않습니다.`);
          break;
        }
        const node = bundle.tree.nodes[op.nodeId];
        next.allocatedNodeIds = next.allocatedNodeIds.filter((id) => id !== op.nodeId);
        changesKo.push(`패시브 노드 해제: ${node ? localizePoe2NodeNameKo(node) : op.nodeId}`);
        break;
      }

      case 'set_anoint': {
        if (op.nodeId === null) {
          next.anointedNodeId = null;
          changesKo.push('목걸이 성유 해제');
        } else {
          const node = bundle.tree.nodes[op.nodeId];
          if (!node || node.kind !== 'notable') {
            warningsKo.push(`성유 대상 노드(${op.nodeId})는 유효한 주요 노드가 아닙니다.`);
            break;
          }
          next.anointedNodeId = op.nodeId;
          changesKo.push(`목걸이 성유 부여: ${localizePoe2NodeNameKo(node)} (0P)`);
        }
        break;
      }

      case 'equip_unique': {
        const uniq = POE2_UNIQUE_ITEMS.find(
          (u) =>
            u.id === op.uniqueId ||
            u.nameEn.toLowerCase() === op.uniqueId.toLowerCase() ||
            u.nameKo === op.uniqueId,
        );
        if (!uniq) {
          warningsKo.push(`고유 아이템(${op.uniqueId})을 카탈로그에서 찾지 못했습니다.`);
          break;
        }
        const equipped = equipUniqueToSlot(uniq, op.slotId);
        next.gear = { ...next.gear, [op.slotId]: equipped };
        changesKo.push(`${equipped.slotKo} 고유 장착: ${uniq.nameKo} (${uniq.nameEn})`);
        break;
      }

      case 'craft_base': {
        const base = POE2_ITEM_BASES.find((b) => b.id === op.baseId);
        if (!base) {
          warningsKo.push(`베이스 아이템(${op.baseId})을 찾지 못했습니다.`);
          break;
        }
        const crafted = craftGearSlotFromBase(base, op.slotId, op.customNameKo, op.extraModLines ?? []);
        next.gear = { ...next.gear, [op.slotId]: crafted };
        changesKo.push(`${crafted.slotKo} 제작 장비 장착: ${crafted.nameKo}`);
        break;
      }

      case 'update_gear_mods': {
        const curSlot = next.gear[op.slotId];
        if (!curSlot) {
          warningsKo.push(`유효하지 않은 장비 슬롯입니다: ${op.slotId}`);
          break;
        }
        next.gear = {
          ...next.gear,
          [op.slotId]: {
            ...curSlot,
            ...(op.nameKo ? { nameKo: op.nameKo } : {}),
            modLines: op.modLines.filter((l) => l.trim().length > 0).slice(0, 12),
          },
        };
        changesKo.push(`${curSlot.slotKo} 옵션 갱신 (${op.modLines.length}줄)`);
        break;
      }

      case 'update_skill_supports': {
        const targetId = op.setupId || next.activeSkillSetupId;
        const setup = next.skills.find((s) => s.id === targetId);
        if (!setup) {
          warningsKo.push(`스킬 세팅(${targetId})을 찾지 못했습니다.`);
          break;
        }
        const validSupportIds = op.supportGemIds
          .map((raw) =>
            bundle.gems.supportGems.find(
              (g) => g.id === raw || g.name.toLowerCase() === raw.toLowerCase() || g.nameKo === raw,
            ),
          )
          .filter((g): g is NonNullable<typeof g> => Boolean(g))
          .slice(0, 5);
        if (validSupportIds.length === 0) {
          warningsKo.push('유효한 서포트 젬 ID가 없어 스킬 변경을 건너뛰었습니다.');
          break;
        }
        next.skills = next.skills.map((s) =>
          s.id === setup.id
            ? {
                ...s,
                supportIds: validSupportIds.map((g) => g.id),
                linkSockets: clampLinkSockets(Math.max(s.linkSockets, validSupportIds.length + 1)),
                ...(op.disabledSupportIndices ? { disabledSupportIndices: op.disabledSupportIndices } : {}),
              }
            : s,
        );
        changesKo.push(
          `스킬 "${setup.nameKo}" 서포트 갱신: ${validSupportIds.map((g) => g.nameKo).join(', ')}`,
        );
        break;
      }

      case 'add_skill_setup': {
        const active = bundle.gems.activeSkills.find(
          (g) =>
            g.id === op.activeSkillId ||
            g.name.toLowerCase() === op.activeSkillId.toLowerCase() ||
            g.nameKo === op.activeSkillId,
        );
        if (!active) {
          warningsKo.push(`액티브 스킬(${op.activeSkillId})을 찾지 못했습니다.`);
          break;
        }
        const supportIds = (op.supportGemIds ?? [])
          .map((raw) =>
            bundle.gems.supportGems.find(
              (g) => g.id === raw || g.name.toLowerCase() === raw.toLowerCase() || g.nameKo === raw,
            )?.id,
          )
          .filter((id): id is string => Boolean(id))
          .slice(0, 5);
        const newSetup = {
          id: `ai-skill-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          nameKo: op.nameKo?.trim() || active.nameKo,
          activeSkillId: active.id,
          gemLevel: 20,
          quality: 20,
          linkSockets: clampLinkSockets(Math.max(4, supportIds.length + 1)),
          supportIds,
          enabled: true,
          includeInFullDps: op.includeInFullDps ?? false,
          count: 1,
        };
        next.skills = [...next.skills, newSetup];
        changesKo.push(`스킬 세팅 추가: ${newSetup.nameKo}`);
        break;
      }

      case 'update_config': {
        const merged = mergeBuildConfig(next.config, op.patch);
        next.config = sameBuildConfig(merged, DEFAULT_BUILD_CONFIG) ? undefined : merged;
        changesKo.push('빌드 계산 설정 업데이트');
        break;
      }

      case 'toggle_flask': {
        const baseFlasks = next.flasks ?? createDefaultFlasks();
        next.flasks = baseFlasks.map((f) => (f.id === op.flaskId ? { ...f, enabled: op.enabled } : f));
        changesKo.push(`플라스크 ${op.flaskId} ${op.enabled ? '활성화' : '비활성화'}`);
        break;
      }

      case 'toggle_charm': {
        const baseCharms = next.charms ?? createDefaultCharms(next.patchMode === '1.0' ? 6 : 3);
        next.charms = baseCharms.map((c) => (c.id === op.charmId ? { ...c, enabled: op.enabled } : c));
        changesKo.push(`호신부 ${op.charmId} ${op.enabled ? '활성화' : '비활성화'}`);
        break;
      }

      case 'toggle_atlas_node': {
        const res = tryToggleAtlasNodeWithDeps(next.atlasNodeIds ?? [], op.nodeId);
        if (!res.changed) {
          warningsKo.push(res.errorKo ?? `아틀라스 노드(${op.nodeId}) 변경 불가`);
          break;
        }
        next.atlasNodeIds = res.next;
        changesKo.push(
          res.action === 'added'
            ? `아틀라스 노드 배정 (+${res.addedIds.length}개)`
            : `아틀라스 노드 해제 (-${res.removedIds.length}개)`,
        );
        break;
      }

      case 'switch_patch_mode': {
        next = applyPob2PatchModeTransition(next, op.mode);
        changesKo.push(`패치 모드 ${op.mode} 전환`);
        break;
      }

      case 'set_notes': {
        next.notes = op.notes.slice(0, 20_000);
        changesKo.push('빌드 메모 업데이트');
        break;
      }
    }
  }

  return { nextState: next, changesKo, warningsKo };
}

export function simulateBuildProposal(
  bundle: LoadedPob2Bundle,
  currentState: Pob2BuildState,
  titleKo: string,
  summaryKo: string,
  operations: readonly ProposalOp[],
): ProposalSimulationResult {
  if (!Array.isArray(operations) || operations.length === 0) {
    return { ok: false, warningsKo: [], errorKo: '적용할 변경 오퍼레이션이 비어 있습니다.' };
  }

  const { nextState, changesKo, warningsKo } = applyProposalOperationsToClone(
    bundle,
    currentState,
    operations,
  );
  if (changesKo.length === 0) {
    return {
      ok: false,
      warningsKo,
      errorKo: warningsKo[0] ?? '유효하게 적용된 빌드 변경 사항이 없습니다.',
    };
  }

  const before = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, currentState);
  const after = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, nextState);

  const deltas: BuildProposalDelta[] = [];
  for (const spec of DELTA_SPECS) {
    const bVal = Number(before[spec.key]);
    const aVal = Number(after[spec.key]);
    const delta = aVal - bVal;
    if (delta === 0 && spec.key !== 'effectiveDps' && spec.key !== 'overallEhp') continue;
    const deltaPct = bVal === 0 ? null : Math.round(((aVal - bVal) / Math.abs(bVal)) * 1000) / 10;
    deltas.push({
      key: spec.key,
      labelKo: spec.labelKo,
      before: bVal,
      after: aVal,
      delta,
      deltaPct,
      unit: spec.unit,
    });
  }

  const proposal: BuildProposal = {
    id: `prop-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    titleKo: titleKo.trim() || 'AI 빌드 최적화 제안',
    summaryKo: summaryKo.trim(),
    status: 'pending',
    createdAt: Date.now(),
    baseFingerprint: fingerprintBuildState(currentState),
    operations: structuredClone([...operations]),
    changesKo,
    deltas,
    simulatedState: nextState,
  };

  return { ok: true, proposal, warningsKo };
}
