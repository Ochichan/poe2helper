import { activeGearSet, emptyThirdWeaponSet, gearInWeaponSet } from '../engine/activeGear';
import {
  POE2_ITEM_BASES,
  POE2_UNIQUE_ITEMS,
  applyPob2PatchModeTransition,
  legacyModeUnavailable,
  craftGearSlotFromBase,
  createDefaultCharms,
  createDefaultFlasks,
  createWeaponSet2FromGear,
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
} from '../engine/pob2Engine';
import {
  calculatePassivePointUsage,
  passiveNodeOwner,
  planPassiveAllocation,
  planPassiveRespec,
  planPassiveUnallocation,
} from '../engine/buildTreeExtras';
import { skillAvailableInSet, skillRequiresBothSets, weaponSetScenario } from '../engine/weaponSetScenario';
import { buildBossBaselineState } from '../engine/buildFloors';
import type { WeaponSetPlanOptions } from '../engine/weaponSetPlanner';
import { gearSlotFromPobItemText, parsePobItemText, socketableNames } from '../engine/pobItemText';
import { detectItemCategory } from '../engine/itemParser';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { BuildProposal, BuildProposalDelta, PassiveTreeScope, ProposalOp } from '../types/ai';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState, Pob2CalcReport } from '../types/pob2';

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
  { key: 'chaosMaxHit', labelKo: '카오스 최대 피격', unit: '' },
  { key: 'freeSpirit', labelKo: '잔여 정신력', unit: '' },
  { key: 'netManaPerSec', labelKo: '순 마나 수지(/초)', unit: '' },
];

export interface ProposalSimulationResult {
  ok: boolean;
  proposal?: BuildProposal;
  warningsKo: string[];
  errorKo?: string;
}

const PROPOSAL_GEAR_SLOTS = new Set<GearSlotId>([
  'weapon', 'offhand', 'helmet', 'body_armour', 'gloves', 'boots', 'amulet', 'ring_1', 'ring_2', 'belt',
]);

function validateProposalOperations(operations: readonly unknown[]): string | null {
  const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
  const stringArray = (value: unknown) => Array.isArray(value) && value.every(text);
  const validScope = (value: unknown) => value === undefined || value === 'shared' || value === 'set1' || value === 'set2';
  const validWeaponSet = (value: unknown) => value === undefined || value === 1 || value === 2;
  for (const [index, raw] of operations.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return `operations[${index}]는 객체여야 합니다.`;
    const op = raw as Record<string, unknown>;
    const fail = (detail: string) => `operations[${index}] (${String(op.kind ?? 'kind 없음')}): ${detail}`;
    switch (op.kind) {
      case 'allocate_node_path':
      case 'unallocate_node':
        if (!text(op.nodeId)) return fail('nodeId가 필요합니다.');
        if (!validScope(op.scope)) return fail('scope는 shared, set1, set2만 지원합니다. 세트 III는 지원하지 않습니다.');
        break;
      case 'respec_tree':
        if (!stringArray(op.removeNodeIds) || !stringArray(op.addNodeIds)) return fail('removeNodeIds/addNodeIds는 문자열 배열이어야 합니다.');
        if (!validScope(op.scope)) return fail('scope는 shared, set1, set2만 지원합니다. 세트 III는 지원하지 않습니다.');
        if (op.temporalTag !== undefined && op.temporalTag !== 'rent_temp' && op.temporalTag !== 'endgame') return fail('지원하지 않는 temporalTag입니다.');
        break;
      case 'set_anoint':
        if (op.nodeId !== null && !text(op.nodeId)) return fail('nodeId는 문자열 또는 null이어야 합니다.');
        break;
      case 'socket_jewel':
        if (!text(op.socketNodeId) || (op.jewelId !== null && !text(op.jewelId))) return fail('socketNodeId와 jewelId가 올바르지 않습니다.');
        break;
      case 'equip_unique':
        if (!PROPOSAL_GEAR_SLOTS.has(op.slotId as GearSlotId) || !text(op.uniqueId) || !validWeaponSet(op.weaponSet)) return fail('slotId, uniqueId 또는 weaponSet(1/2)가 올바르지 않습니다.');
        break;
      case 'equip_pob_item':
        if (!PROPOSAL_GEAR_SLOTS.has(op.slotId as GearSlotId) || !text(op.rawText) || !validWeaponSet(op.weaponSet)) return fail('slotId, rawText 또는 weaponSet(1/2)가 올바르지 않습니다.');
        break;
      case 'craft_base':
        if (!PROPOSAL_GEAR_SLOTS.has(op.slotId as GearSlotId) || !text(op.baseId) || !validWeaponSet(op.weaponSet)) return fail('slotId, baseId 또는 weaponSet(1/2)가 올바르지 않습니다.');
        if (op.extraModLines !== undefined && !stringArray(op.extraModLines)) return fail('extraModLines는 문자열 배열이어야 합니다.');
        break;
      case 'update_gear_mods':
        if (!PROPOSAL_GEAR_SLOTS.has(op.slotId as GearSlotId) || !stringArray(op.modLines) || !validWeaponSet(op.weaponSet)) return fail('slotId, modLines 또는 weaponSet(1/2)가 올바르지 않습니다.');
        break;
      case 'update_skill_supports':
        if (op.setupId !== undefined && !text(op.setupId)) return fail('setupId가 올바르지 않습니다.');
        if (!stringArray(op.supportGemIds)) return fail('supportGemIds는 문자열 배열이어야 합니다.');
        if (op.disabledSupportIndices !== undefined && (!Array.isArray(op.disabledSupportIndices) || !op.disabledSupportIndices.every(Number.isInteger))) return fail('disabledSupportIndices는 정수 배열이어야 합니다.');
        break;
      case 'toggle_skill':
        if (!text(op.setupId) || typeof op.enabled !== 'boolean') return fail('setupId와 enabled가 필요합니다.');
        break;
      case 'update_skill_weapon_set':
        if (!text(op.setupId) || (op.weaponSet !== 'both' && op.weaponSet !== 1 && op.weaponSet !== 2)) return fail('weaponSet은 both, 1, 2만 지원합니다.');
        break;
      case 'add_skill_setup':
        if (!text(op.activeSkillId)) return fail('activeSkillId가 필요합니다.');
        if (op.supportGemIds !== undefined && !stringArray(op.supportGemIds)) return fail('supportGemIds는 문자열 배열이어야 합니다.');
        break;
      case 'update_config':
        if (!op.patch || typeof op.patch !== 'object' || Array.isArray(op.patch)) return fail('patch 객체가 필요합니다.');
        break;
      case 'toggle_flask':
        if (!text(op.flaskId) || typeof op.enabled !== 'boolean') return fail('flaskId와 enabled가 필요합니다.');
        break;
      case 'toggle_charm':
        if (!text(op.charmId) || typeof op.enabled !== 'boolean') return fail('charmId와 enabled가 필요합니다.');
        break;
      case 'toggle_atlas_node':
        if (!text(op.nodeId)) return fail('nodeId가 필요합니다.');
        break;
      case 'switch_patch_mode':
        if (op.mode !== '0.5' && op.mode !== '1.0') return fail('mode는 0.5 또는 1.0이어야 합니다.');
        break;
      case 'set_notes':
        if (typeof op.notes !== 'string') return fail('notes 문자열이 필요합니다.');
        break;
      default:
        return fail('지원하지 않는 오퍼레이션 kind입니다.');
    }
  }
  return null;
}

function inferExpectedSlotFromRawItem(raw: string): GearSlotId | null {
  const parsed = parsePobItemText(raw);
  const classMatch = raw.match(/^(?:Item Class|아이템 종류)\s*:\s*(.+)$/im);
  const itemClass = classMatch?.[1]?.trim() ?? '';
  const cat = detectItemCategory(itemClass, parsed.baseType || parsed.name);
  switch (cat) {
    case 'body_armour':
      return 'body_armour';
    case 'helmet':
      return 'helmet';
    case 'gloves':
      return 'gloves';
    case 'boots':
      return 'boots';
    case 'belt':
      return 'belt';
    case 'amulet':
      return 'amulet';
    case 'ring':
      return 'ring_1';
    case 'shield':
    case 'focus':
    case 'quiver':
      return 'offhand';
    case 'bow':
    case 'crossbow':
    case 'staff':
    case 'quarterstaff':
    case 'spear':
    case 'wand':
    case 'sceptre':
    case 'mace':
    case 'dagger':
      return 'weapon';
    default:
      return null;
  }
}

function isPobItemSlotCompatible(expected: GearSlotId, actual: GearSlotId, raw: string): boolean {
  if (isSlotCompatible(expected, actual)) return true;
  // One-handed weapons / sceptres / wands / daggers / maces can also equip in offhand.
  if (
    expected === 'weapon' &&
    actual === 'offhand' &&
    /\b(?:wand|sceptre|dagger|one hand|mace)\b|마법봉|셉터|단검|한손/i.test(raw)
  ) {
    return true;
  }
  return false;
}

function isSlotCompatible(expected: GearSlotId, actual: GearSlotId): boolean {
  if (expected === actual) return true;
  return (expected === 'ring_1' || expected === 'ring_2') && (actual === 'ring_1' || actual === 'ring_2');
}

function getEffectiveGearSlot(state: Pob2BuildState, slotId: GearSlotId, weaponSet?: 1 | 2): EquippedGearSlot | undefined {
  const targetSet = weaponSet ?? activeGearSet(state);
  if (targetSet === 3) return gearInWeaponSet(state, targetSet)[slotId];
  if (targetSet === 2 && (slotId === 'weapon' || slotId === 'offhand')) {
    if (state.weaponSet2Shared?.[slotId]) return state.gear[slotId];
    return (state.weaponSet2 ?? createWeaponSet2FromGear(state.gear))[slotId];
  }
  return state.gear[slotId];
}

function setEffectiveGearSlot(state: Pob2BuildState, slotId: GearSlotId, item: EquippedGearSlot, weaponSet?: 1 | 2): string | null {
  if (weaponSet !== undefined && slotId !== 'weapon' && slotId !== 'offhand') {
    return `${slotId} 슬롯은 무기 세트별 대상이 아닙니다.`;
  }
  const targetSet = weaponSet ?? activeGearSet(state);
  if (targetSet === 3 && (slotId === 'weapon' || slotId === 'offhand')) {
    state.weaponSet3 = { ...(state.weaponSet3 ?? emptyThirdWeaponSet()), [slotId]: item };
    return null;
  }
  if (targetSet === 2 && (slotId === 'weapon' || slotId === 'offhand')) {
    if (state.weaponSet2Shared?.[slotId]) {
      return `무기 세트 II의 ${slotId} 슬롯은 무기 I과 공유 중입니다. I/II 동시 변경을 명시하지 않은 제안은 적용할 수 없습니다.`;
    }
    const ws2 = state.weaponSet2 ?? createWeaponSet2FromGear(state.gear);
    state.weaponSet2 = {
      ...ws2,
      [slotId]: item,
    };
    return null;
  }
  state.gear = { ...state.gear, [slotId]: item };
  return null;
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
        const scope = op.scope ?? 'shared';
        const plan = planPassiveAllocation(bundle.tree, next, { scope, targetNodeId: op.nodeId });
        if (!plan.ok) {
          warningsKo.push(plan.errorKo ?? `"${localizePoe2NodeNameKo(node)}" 노드까지 합법 경로를 찾지 못했습니다.`);
          break;
        }
        next = plan.nextState;
        const setLabel = scope === 'shared' ? '공용' : scope === 'set1' ? '무기 I' : '무기 II';
        const ordinaryDelta = plan.usageAfter.ordinarySpent - plan.usageBefore.ordinarySpent;
        changesKo.push(
          `${setLabel} 패시브 경로 할당: ${localizePoe2NodeNameKo(node)} (경로 ${plan.added.length}노드 · 일반 추가 지출 ${ordinaryDelta}P${scope === 'shared' ? '' : ` · ${setLabel} 전용 ${plan.setAdded.length}P 사용`})`,
        );
        break;
      }

      case 'unallocate_node': {
        const scope = op.scope ?? 'shared';
        const node = bundle.tree.nodes[op.nodeId];
        const plan = planPassiveUnallocation(bundle.tree, next, { scope, targetNodeId: op.nodeId });
        if (!plan.ok) {
          warningsKo.push(plan.errorKo ?? `노드(${op.nodeId})를 해제할 수 없습니다.`);
          break;
        }
        next = plan.nextState;
        const setLabel = scope === 'shared' ? '공용' : scope === 'set1' ? '무기 I' : '무기 II';
        const removedCount = plan.removed.length;
        changesKo.push(
          `${setLabel} 패시브 노드 해제: ${node ? localizePoe2NodeNameKo(node) : op.nodeId}${removedCount > 1 ? ` (연결 노드 포함 -${removedCount})` : ''}`,
        );
        break;
      }

      case 'respec_tree': {
        const scope = op.scope ?? 'shared';
        const plan = planPassiveRespec(bundle.tree, next, {
          operations: [
            ...(op.removeNodeIds ?? []).map((targetNodeId) => ({ kind: 'unallocate' as const, scope, targetNodeId })),
            ...(op.addNodeIds ?? []).map((targetNodeId) => ({ kind: 'allocate' as const, scope, targetNodeId })),
          ],
        });
        if (!plan.ok) {
          warningsKo.push(plan.errorKo ?? '원자적 리스펙을 적용할 수 없습니다.');
          break;
        }
        next = plan.nextState;
        const removedActual = plan.removed.length;
        const addedActual = plan.added.length;
        const tagLabel =
          op.temporalTag === 'rent_temp'
            ? ' [임시 임대]'
            : op.temporalTag === 'endgame'
              ? ' [후반 전환]'
              : '';
        const setLabel = scope === 'shared' ? '공용' : scope === 'set1' ? '무기 I' : '무기 II';
        changesKo.push(`${setLabel} 패시브 원자적 리스펙${tagLabel}: -${removedActual} 해제 / +${addedActual} 할당`);
        break;
      }

      case 'set_anoint': {
        if (op.nodeId === null) {
          next.anointedNodeId = null;
          changesKo.push('목걸이 성유 해제');
        } else {
          const node = bundle.tree.nodes[op.nodeId];
          if (!node || node.kind !== 'notable' || node.asc) {
            warningsKo.push(`성유 대상 노드(${op.nodeId})는 유효한 메인 트리 주요 노드가 아닙니다.`);
            break;
          }
          next.anointedNodeId = op.nodeId;
          changesKo.push(`목걸이 성유 부여: ${localizePoe2NodeNameKo(node)} (0P)`);
        }
        break;
      }

      case 'socket_jewel': {
        if (!bundle.tree.jewelSocketIds.includes(op.socketNodeId)) {
          warningsKo.push(`노드(${op.socketNodeId})는 주얼 소켓이 아닙니다.`);
          break;
        }
        if (!next.allocatedNodeIds.includes(op.socketNodeId)) {
          warningsKo.push(`주얼 소켓(${op.socketNodeId})이 아직 할당되어 있지 않습니다.`);
          break;
        }
        if (op.jewelId === null) {
          if (!next.socketedJewels[op.socketNodeId]) {
            warningsKo.push(`주얼 소켓(${op.socketNodeId})이 이미 비어 있습니다.`);
            break;
          }
          const nextJewels = { ...next.socketedJewels };
          delete nextJewels[op.socketNodeId];
          next.socketedJewels = nextJewels;
          changesKo.push(`주얼 소켓(${op.socketNodeId}) 해제`);
        } else {
          const jewel = bundle.socketables.jewels.find(
            (j) =>
              j.id === op.jewelId ||
              j.nameEn.toLowerCase() === op.jewelId!.toLowerCase() ||
              j.nameKo === op.jewelId,
          );
          if (!jewel) {
            warningsKo.push(`주얼(${op.jewelId})을 카탈로그에서 찾지 못했습니다.`);
            break;
          }
          next.socketedJewels = { ...next.socketedJewels, [op.socketNodeId]: jewel.id };
          changesKo.push(`주얼 장착: ${jewel.nameKo} (소켓 ${op.socketNodeId})`);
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
        if (!isSlotCompatible(uniq.slotId, op.slotId)) {
          warningsKo.push(`고유 아이템 "${uniq.nameKo}"은(는) ${op.slotId} 슬롯에 장착할 수 없습니다.`);
          break;
        }
        const equipped = equipUniqueToSlot(uniq, op.slotId);
        const setError = setEffectiveGearSlot(next, op.slotId, equipped, op.weaponSet);
        if (setError) {
          warningsKo.push(setError);
          break;
        }
        changesKo.push(`${equipped.slotKo} 고유 장착: ${uniq.nameKo} (${uniq.nameEn})`);
        break;
      }

      case 'equip_pob_item': {
        const raw = typeof op.rawText === 'string' ? op.rawText.trim() : '';
        if (!raw) {
          warningsKo.push(`${op.slotId} 슬롯에 장착할 PoB2 아이템 원문이 비어 있습니다.`);
          break;
        }
        const inferredSlot = inferExpectedSlotFromRawItem(raw);
        if (inferredSlot && !isPobItemSlotCompatible(inferredSlot, op.slotId, raw)) {
          warningsKo.push(
            `아이템 원문(${op.labelKo || inferredSlot})은(는) ${op.slotId} 슬롯과 호환되지 않아 장착을 건너뛰었습니다.`,
          );
          break;
        }
        const curSlot = getEffectiveGearSlot(next, op.slotId, op.weaponSet);
        const names = socketableNames(bundle.socketables);
        const parsed = gearSlotFromPobItemText(op.slotId, raw, names);
        const finalSlot: EquippedGearSlot = {
          ...parsed,
          slotKo: curSlot?.slotKo ?? parsed.slotKo,
        };
        const setError = setEffectiveGearSlot(next, op.slotId, finalSlot, op.weaponSet);
        if (setError) {
          warningsKo.push(setError);
          break;
        }
        const priceNote = typeof op.priceEx === 'number' && Number.isFinite(op.priceEx) ? ` (~${op.priceEx} Ex)` : '';
        changesKo.push(`${finalSlot.slotKo} PoB2 장비 장착: ${op.labelKo || finalSlot.nameKo || finalSlot.baseType}${priceNote}`);
        break;
      }

      case 'craft_base': {
        const base = POE2_ITEM_BASES.find((b) => b.id === op.baseId);
        if (!base) {
          warningsKo.push(`베이스 아이템(${op.baseId})을 찾지 못했습니다.`);
          break;
        }
        if (!isSlotCompatible(base.slotId, op.slotId)) {
          warningsKo.push(`베이스 "${base.nameKo}"은(는) ${op.slotId} 슬롯에 제작할 수 없습니다.`);
          break;
        }
        const crafted = craftGearSlotFromBase(base, op.slotId, op.customNameKo, op.extraModLines ?? []);
        const setError = setEffectiveGearSlot(next, op.slotId, crafted, op.weaponSet);
        if (setError) {
          warningsKo.push(setError);
          break;
        }
        changesKo.push(`${crafted.slotKo} 제작 장비 장착: ${crafted.nameKo}`);
        break;
      }

      case 'update_gear_mods': {
        const curSlot = getEffectiveGearSlot(next, op.slotId, op.weaponSet);
        if (!curSlot) {
          warningsKo.push(`유효하지 않은 장비 슬롯입니다: ${op.slotId}`);
          break;
        }
        const filteredMods = op.modLines.filter((l) => l.trim().length > 0).slice(0, 12);
        const setError = setEffectiveGearSlot(next, op.slotId, {
          ...curSlot,
          ...(op.nameKo ? { nameKo: op.nameKo } : {}),
          modLines: filteredMods,
        }, op.weaponSet);
        if (setError) {
          warningsKo.push(setError);
          break;
        }
        changesKo.push(`${curSlot.slotKo} 옵션 갱신 (${filteredMods.length}줄)`);
        break;
      }

      case 'update_skill_supports': {
        const targetId = op.setupId || next.activeSkillSetupId;
        const setup = next.skills.find((s) => s.id === targetId);
        if (!setup) {
          warningsKo.push(`스킬 세팅(${targetId})을 찾지 못했습니다.`);
          break;
        }
        if (setup.linkedActiveIndices?.length) {
          warningsKo.push('연결된 발동 주문을 보존하기 위해 보조 젬 일괄 변경을 건너뛰었습니다.');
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
        const safeDisabled = op.disabledSupportIndices
          ? [...new Set(op.disabledSupportIndices.filter((i) => Number.isInteger(i) && i >= 0 && i <= 4))]
          : undefined;
        next.skills = next.skills.map((s) =>
          s.id === setup.id
            ? {
                ...s,
                supportIds: validSupportIds.map((g) => g.id),
                linkSockets: clampLinkSockets(Math.max(s.linkSockets, validSupportIds.length + 1)),
                ...(safeDisabled ? { disabledSupportIndices: safeDisabled } : {}),
              }
            : s,
        );
        changesKo.push(
          `스킬 "${setup.nameKo}" 서포트 갱신: ${validSupportIds.map((g) => g.nameKo).join(', ')}`,
        );
        break;
      }

      case 'toggle_skill': {
        const setup = next.skills.find((s) => s.id === op.setupId);
        if (!setup) {
          warningsKo.push(`스킬 세팅(${op.setupId})을 찾지 못했습니다.`);
          break;
        }
        next.skills = next.skills.map((s) =>
          s.id === setup.id ? { ...s, enabled: Boolean(op.enabled) } : s,
        );
        changesKo.push(`스킬 "${setup.nameKo}" ${op.enabled ? '활성화' : '비활성화'}`);
        break;
      }

      case 'update_skill_weapon_set': {
        const setup = next.skills.find((s) => s.id === op.setupId);
        if (!setup) {
          warningsKo.push(`스킬 세팅(${op.setupId})을 찾지 못했습니다.`);
          break;
        }
        if (setup.weaponSetExcluded) {
          warningsKo.push(`스킬 "${setup.nameKo}"은 양쪽 무기 세트에서 제외된 그룹이라 역할을 지정할 수 없습니다.`);
          break;
        }
        if (skillRequiresBothSets(setup) && op.weaponSet !== 'both') {
          warningsKo.push(`스킬 "${setup.nameKo}"은 양쪽 무기 세트 지정이 강제됩니다.`);
          break;
        }
        const targetSets = op.weaponSet === 'both' ? ([1, 2] as const) : ([op.weaponSet] as const);
        const proposed = { ...setup, weaponSet: op.weaponSet };
        const unavailable = targetSets.find((set) => !skillAvailableInSet(proposed, set, next));
        if (unavailable) {
          warningsKo.push(`스킬 "${setup.nameKo}"은 무기 세트 ${unavailable === 1 ? 'I' : 'II'}에서 사용할 수 없습니다.`);
          break;
        }
        next.skills = next.skills.map((skill) => skill.id === setup.id ? proposed : skill);
        changesKo.push(`스킬 "${setup.nameKo}" 허용 세트: ${op.weaponSet === 'both' ? 'I + II' : op.weaponSet === 1 ? 'I' : 'II'}`);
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
        const existingIds = new Set(next.skills.map((s) => s.id));
        let seq = next.skills.length + 1;
        let setupId = `ai-skill-${seq}-${active.id}`;
        while (existingIds.has(setupId)) {
          seq++;
          setupId = `ai-skill-${seq}-${active.id}`;
        }
        const newSetup = {
          id: setupId,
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
        if (!baseFlasks.some((f) => f.id === op.flaskId)) {
          warningsKo.push(`플라스크(${op.flaskId})를 찾지 못했습니다.`);
          break;
        }
        next.flasks = baseFlasks.map((f) => (f.id === op.flaskId ? { ...f, enabled: op.enabled } : f));
        changesKo.push(`플라스크 ${op.flaskId} ${op.enabled ? '활성화' : '비활성화'}`);
        break;
      }

      case 'toggle_charm': {
        const baseCharms = next.charms ?? createDefaultCharms(next.patchMode === '1.0' ? 6 : 3);
        if (!baseCharms.some((c) => c.id === op.charmId)) {
          warningsKo.push(`호신부(${op.charmId})를 찾지 못했습니다.`);
          break;
        }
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
        if (op.mode === '0.5' && legacyModeUnavailable(next)) {
          warningsKo.push('1.0 트리의 빌드는 0.5 패시브 ID로 변환할 수 없습니다.');
          break;
        }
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

export function buildProposalDeltas(
  before: Pob2CalcReport,
  after: Pob2CalcReport,
): BuildProposalDelta[] {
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
  return deltas;
}

function isWeaponSetCoordinatedOperation(op: ProposalOp): boolean {
  return (('scope' in op) && (op.scope === 'set1' || op.scope === 'set2')) ||
    (('weaponSet' in op) && (op.weaponSet === 1 || op.weaponSet === 2)) ||
    op.kind === 'update_skill_weapon_set';
}

function inferProposalWeaponSetScope(operations: readonly ProposalOp[]): 'set1' | 'set2' | 'both' {
  let set1 = false;
  let set2 = false;
  for (const op of operations) {
    if ('scope' in op && op.scope === 'set1') set1 = true;
    if ('scope' in op && op.scope === 'set2') set2 = true;
    if ('weaponSet' in op && (op.weaponSet === 1 || op.weaponSet === 'both')) set1 = true;
    if ('weaponSet' in op && (op.weaponSet === 2 || op.weaponSet === 'both')) set2 = true;
  }
  return set1 && set2 ? 'both' : set1 ? 'set1' : 'set2';
}

function buildPassiveOwnershipChanges(before: Pob2BuildState, after: Pob2BuildState): NonNullable<BuildProposal['passiveChanges']> {
  const ids = new Set([
    ...before.allocatedNodeIds,
    ...(before.weaponSetNodes?.set1 ?? []),
    ...(before.weaponSetNodes?.set2 ?? []),
    ...after.allocatedNodeIds,
    ...(after.weaponSetNodes?.set1 ?? []),
    ...(after.weaponSetNodes?.set2 ?? []),
  ]);
  const owner = (state: Pob2BuildState, id: string): PassiveTreeScope | null => {
    const value = passiveNodeOwner(state, id);
    return value === 'shared' || value === 'set1' || value === 'set2' ? value : null;
  };
  return [...ids].flatMap((nodeId) => {
    const beforeOwner = owner(before, nodeId);
    const afterOwner = owner(after, nodeId);
    if (beforeOwner === afterOwner) return [];
    return [{
      nodeId,
      beforeOwner,
      afterOwner,
      action: beforeOwner === null ? 'add' as const : afterOwner === null ? 'remove' as const : 'move' as const,
    }];
  });
}

function fastWeaponSetMetrics(report: Pob2CalcReport) {
  const warnings: string[] = [];
  if (report.freeSpirit < 0) warnings.push(`정신력 ${Math.abs(report.freeSpirit)} 부족`);
  if (report.str < report.reqStr || report.dex < report.reqDex || report.int < report.reqInt) warnings.push('장비 또는 스킬 요구 능력치 부족');
  return {
    dps: report.effectiveDps,
    ehp: report.overallEhp,
    skill: report.activeSetup?.nameKo ?? report.activeSkill?.nameKo ?? '배정된 스킬 없음',
    str: report.str,
    dex: report.dex,
    int: report.int,
    eleResPct: report.eleResPct,
    warnings,
  };
}

function canVerifyProposal(bundle: LoadedPob2Bundle, state: Pob2BuildState): boolean {
  return bundle.tree.version === '0_5' && state.patchMode !== '1.0' && state.treeVersion !== '1_0';
}

const proposalCoverageError = '선택한 버전에서는 제안 전후의 전체 DPS를 검증할 수 없습니다.';

// Persisted proposals are historical evidence only. A live measurement belongs to the exact
// state and operations that ran, even if a caller adds presentation metadata to the proposal.
const measurements = new WeakMap<Pob2BuildState, string>();
function measurementKey(base: Pob2BuildState, proposal: BuildProposal) {
  return JSON.stringify([base, proposal.operations, proposal.simulatedState, proposal.deltas]);
}

export function createVerifiedProposal(
  bundle: LoadedPob2Bundle, base: Pob2BuildState, titleKo: string, summaryKo: string,
  operations: readonly ProposalOp[], deltas: BuildProposalDelta[], engineCommit?: string | null,
): BuildProposal {
  const error = validateProposalOperations(operations);
  if (error || !operations.length || !deltas.length || deltas.some(d =>
    !Number.isFinite(d.before) || !Number.isFinite(d.after) || !Number.isFinite(d.delta))) {
    throw new Error(error || '검산 결과 또는 변경 내용이 없습니다.');
  }
  const { nextState, changesKo, warningsKo } = applyProposalOperationsToClone(bundle, base, operations);
  if (warningsKo.length || !changesKo.length) throw new Error(warningsKo.join(' · ') || '실제 변경이 없습니다.');
  const createdAt = Date.now();
  const proposal: BuildProposal = {
    id: `pob2-${createdAt}-${Math.random().toString(36).slice(2)}`,
    titleKo, summaryKo, status: 'pending', createdAt,
    baseFingerprint: fingerprintBuildState(base), operations: [...operations], changesKo, deltas,
    passiveChanges: buildPassiveOwnershipChanges(base, nextState),
    verification: { engine: 'pob2', commit: engineCommit ?? null, checkedAt: createdAt },
    simulatedState: nextState,
  };
  measurements.set(nextState, measurementKey(base, proposal));
  return proposal;
}

export function simulateBuildProposal(
  bundle: LoadedPob2Bundle,
  currentState: Pob2BuildState,
  titleKo: string,
  summaryKo: string,
  operations: readonly ProposalOp[],
  weaponSetPlanOptions?: WeaponSetPlanOptions,
): ProposalSimulationResult {
  if (!Array.isArray(operations) || operations.length === 0) {
    return { ok: false, warningsKo: [], errorKo: '적용할 변경 오퍼레이션이 비어 있습니다.' };
  }
  const contractError = validateProposalOperations(operations);
  if (contractError) {
    return { ok: false, warningsKo: [], errorKo: `제안 오퍼레이션 계약 오류: ${contractError}` };
  }

  const { nextState, changesKo, warningsKo } = applyProposalOperationsToClone(
    bundle,
    currentState,
    operations,
  );
  if (!canVerifyProposal(bundle, currentState) || !canVerifyProposal(bundle, nextState)) {
    return { ok: false, warningsKo, errorKo: proposalCoverageError };
  }
  if (operations.some(isWeaponSetCoordinatedOperation) && warningsKo.length > 0) {
    return {
      ok: false,
      warningsKo,
      errorKo: `무기 세트 연동 제안을 원자적으로 검증하지 못했습니다: ${warningsKo[0]}`,
    };
  }
  if (changesKo.length === 0) {
    return {
      ok: false,
      warningsKo,
      errorKo: warningsKo[0] ?? '유효하게 적용된 빌드 변경 사항이 없습니다.',
    };
  }

  const before = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, currentState);
  const after = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, nextState);
  const deltas = buildProposalDeltas(before, after);
  const passiveChanges = buildPassiveOwnershipChanges(currentState, nextState);
  const hasWeaponSetIntent = operations.some(isWeaponSetCoordinatedOperation) || Boolean(weaponSetPlanOptions);
  let weaponSetComparison: BuildProposal['weaponSetComparison'];
  if (hasWeaponSetIntent) {
    const scenarioReport = (state: Pob2BuildState, set: 1 | 2) => {
      const setupId = set === 1 ? weaponSetPlanOptions?.set1SetupId : weaponSetPlanOptions?.set2SetupId;
      const preset = set === 1 ? weaponSetPlanOptions?.set1BossPreset : weaponSetPlanOptions?.set2BossPreset;
      const scenario = weaponSetScenario(state, set, setupId, bundle.gems);
      const evalState = preset ? buildBossBaselineState(scenario, { preset, gemsData: bundle.gems }).evalState : scenario;
      return calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, evalState);
    };
    const beforeSet1 = scenarioReport(currentState, 1);
    const beforeSet2 = scenarioReport(currentState, 2);
    const afterSet1 = scenarioReport(nextState, 1);
    const afterSet2 = scenarioReport(nextState, 2);
    const beforeUsage = calculatePassivePointUsage(bundle.tree, currentState);
    const afterUsage = calculatePassivePointUsage(bundle.tree, nextState);
    weaponSetComparison = {
      scope: weaponSetPlanOptions?.scope ?? inferProposalWeaponSetScope(operations),
      engineVerified: 'ts_fast',
      paidDelta: afterUsage.ordinarySpent - beforeUsage.ordinarySpent,
      refundNodeCount: passiveChanges.filter((change) => change.action === 'remove').length,
      ordinaryBudget: beforeUsage.ordinaryBudget,
      set1Cap: beforeUsage.set1Cap,
      set2Cap: beforeUsage.set2Cap,
      budgetSource: currentState.passivePointBudget?.source ?? 'unknown',
      budgetNoteKo: !currentState.passivePointBudget
        ? '획득 포인트 진행도가 없어 가정 기반 비교이며 확정 배정 예산이 아닙니다.'
        : currentState.passivePointBudget.source === 'assumed_endgame'
          ? '완주 가정 예산이며 현재 캐릭터에서 확인한 획득 포인트가 아닙니다.'
          : '입력된 캐릭터/사용자 포인트 예산을 사용했습니다.',
      set1: { before: fastWeaponSetMetrics(beforeSet1), after: fastWeaponSetMetrics(afterSet1) },
      set2: { before: fastWeaponSetMetrics(beforeSet2), after: fastWeaponSetMetrics(afterSet2) },
    };
    if (weaponSetPlanOptions) {
      if (weaponSetComparison.paidDelta > weaponSetPlanOptions.maxAdditionalPoints) {
        return { ok: false, warningsKo, errorKo: `재계산 결과 일반 추가 지출 ${weaponSetComparison.paidDelta}P가 원래 한도 ${weaponSetPlanOptions.maxAdditionalPoints}P를 초과합니다.` };
      }
      if (weaponSetComparison.refundNodeCount > (weaponSetPlanOptions.maxRespecPoints ?? 0)) {
        return { ok: false, warningsKo, errorKo: `재계산 결과 환불 ${weaponSetComparison.refundNodeCount}P가 원래 한도를 초과합니다.` };
      }
      const scopes = weaponSetPlanOptions.scope === 'both' ? (['set1', 'set2'] as const) : ([weaponSetPlanOptions.scope] as const);
      for (const scope of scopes) {
        const role = weaponSetComparison[scope];
        if (weaponSetPlanOptions.minEleResPct !== undefined && (role.after.eleResPct ?? -Infinity) < weaponSetPlanOptions.minEleResPct) {
          return { ok: false, warningsKo, errorKo: `${scope === 'set1' ? '무기 I' : '무기 II'} 원소 저항이 원래 하한을 충족하지 못합니다.` };
        }
        const objective = weaponSetPlanOptions[scope === 'set1' ? 'set1Objective' : 'set2Objective'] ?? weaponSetPlanOptions.objective;
        if (!objective) continue;
        const dpsGain = (role.after.dps - role.before.dps) / Math.max(1, role.before.dps);
        const ehpGain = (role.after.ehp - role.before.ehp) / Math.max(1, role.before.ehp);
        if ((objective === 'dps' && dpsGain < 0) || (objective === 'ehp' && ehpGain < 0) || (objective === 'balanced' && dpsGain + ehpGain < 0)) {
          return { ok: false, warningsKo, errorKo: `${scope === 'set1' ? '무기 I' : '무기 II'} ${objective.toUpperCase()} 목표가 재계산에서 악화됩니다.` };
        }
      }
    }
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
    ...(passiveChanges.length > 0 ? { passiveChanges } : {}),
    ...(weaponSetComparison ? { weaponSetComparison } : {}),
    ...(weaponSetPlanOptions ? { weaponSetPlanOptions: structuredClone(weaponSetPlanOptions) } : {}),
    simulatedState: nextState,
  };

  return { ok: true, proposal, warningsKo };
}

export interface ProposalPreviewResult {
  proposalId: string;
  isStale: boolean;
  canRebase: boolean;
  simulatedState: Pob2BuildState;
  beforeReport: Pob2CalcReport;
  afterReport: Pob2CalcReport;
  deltas: BuildProposalDelta[];
  changesKo: string[];
  warningsKo: string[];
  addedNodeIds: string[];
  removedNodeIds: string[];
  anointNodeId: string | null;
  focusNodeId: string | null;
}

/**
 * Computes a live preview of `proposal` against `currentState` without mutating `currentState`.
 * Works even for persisted proposals whose `simulatedState` was stripped, and for sibling
 * proposals whose base build changed after another proposal was applied.
 */
export function previewProposalOnState(
  bundle: LoadedPob2Bundle,
  currentState: Pob2BuildState,
  proposal: BuildProposal,
): ProposalPreviewResult {
  const isStale = fingerprintBuildState(currentState) !== proposal.baseFingerprint;
  const beforeReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, currentState);

  let simulatedState: Pob2BuildState;
  let changesKo: string[];
  let warningsKo: string[];
  let canRebase = true;

  if (!isStale && proposal.simulatedState) {
    simulatedState = proposal.simulatedState;
    changesKo = proposal.changesKo;
    warningsKo = [];
  } else {
    const applied = applyProposalOperationsToClone(bundle, currentState, proposal.operations);
    simulatedState = applied.nextState;
    changesKo = applied.changesKo.length > 0 ? applied.changesKo : proposal.changesKo;
    warningsKo = applied.warningsKo;
    canRebase = applied.changesKo.length > 0;
  }

  const afterReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, simulatedState);
  const deltas =
    !isStale && proposal.deltas.length > 0
      ? proposal.deltas
      : buildProposalDeltas(beforeReport, afterReport);

  const curNodes = new Set(currentState.allocatedNodeIds);
  const nextNodes = new Set(simulatedState.allocatedNodeIds);
  const addedNodeIds = simulatedState.allocatedNodeIds.filter((id) => !curNodes.has(id));
  const removedNodeIds = currentState.allocatedNodeIds.filter((id) => !nextNodes.has(id));
  const anointNodeId =
    simulatedState.anointedNodeId && simulatedState.anointedNodeId !== currentState.anointedNodeId
      ? simulatedState.anointedNodeId
      : null;

  let focusNodeId: string | null = null;
  for (const op of proposal.operations) {
    if (op.kind === 'allocate_node_path' || op.kind === 'unallocate_node') {
      if (bundle.tree.nodes[op.nodeId]) {
        focusNodeId = op.nodeId;
        break;
      }
    } else if (op.kind === 'respec_tree') {
      const addIds = Array.isArray(op.addNodeIds) ? op.addNodeIds : [];
      const target =
        addIds.find((id) => {
          const k = bundle.tree.nodes[id]?.kind;
          return k === 'keystone' || k === 'notable' || k === 'ascNotable' || k === 'jewel';
        }) ?? addIds.find((id) => Boolean(bundle.tree.nodes[id]));
      if (target) {
        focusNodeId = target;
        break;
      }
    } else if (op.kind === 'set_anoint' && op.nodeId && bundle.tree.nodes[op.nodeId]) {
      focusNodeId = op.nodeId;
      break;
    } else if (op.kind === 'socket_jewel' && bundle.tree.nodes[op.socketNodeId]) {
      focusNodeId = op.socketNodeId;
      break;
    }
  }
  if (!focusNodeId) {
    const priorityAdded = addedNodeIds.find((id) => {
      const k = bundle.tree.nodes[id]?.kind;
      return k === 'keystone' || k === 'notable' || k === 'ascNotable' || k === 'jewel';
    });
    focusNodeId = priorityAdded ?? addedNodeIds[0] ?? removedNodeIds[0] ?? anointNodeId;
  }

  return {
    proposalId: proposal.id,
    isStale,
    canRebase,
    simulatedState,
    beforeReport,
    afterReport,
    deltas,
    changesKo,
    warningsKo,
    addedNodeIds,
    removedNodeIds,
    anointNodeId,
    focusNodeId,
  };
}

/** Re-simulates a pending proposal against `currentState`, keeping its ID for clean UI tracking. */
export function rebaseBuildProposal(
  bundle: LoadedPob2Bundle,
  currentState: Pob2BuildState,
  proposal: BuildProposal,
): ProposalSimulationResult {
  if (proposal.status === 'applied') {
    return { ok: false, warningsKo: [], errorKo: '이미 적용된 제안은 재계산할 수 없습니다.' };
  }
  if (proposal.status === 'rejected') {
    return { ok: false, warningsKo: [], errorKo: '이미 기각된 제안은 재계산할 수 없습니다.' };
  }
  const sim = simulateBuildProposal(
    bundle,
    currentState,
    proposal.titleKo,
    proposal.summaryKo,
    proposal.operations,
    proposal.weaponSetPlanOptions,
  );
  if (!sim.ok || !sim.proposal) return sim;
  return {
    ok: true,
    warningsKo: sim.warningsKo,
    proposal: {
      ...sim.proposal,
      id: proposal.id,
      createdAt: proposal.createdAt,
    },
  };
}

export interface ApplyBuildProposalResult {
  ok: boolean;
  stale?: boolean;
  nextState?: Pob2BuildState;
  errorKo?: string;
}

/** Rejects if `currentState` fingerprint differs from `proposal.baseFingerprint`. */
export function applyBuildProposal(
  bundle: LoadedPob2Bundle,
  currentState: Pob2BuildState,
  proposal: BuildProposal,
): ApplyBuildProposalResult {
  if (proposal.status === 'applied') {
    return { ok: false, errorKo: '이미 적용된 제안입니다.' };
  }
  if (proposal.status === 'rejected') {
    return { ok: false, errorKo: '이미 기각된 제안은 적용할 수 없습니다.' };
  }
  const contractError = validateProposalOperations(proposal.operations);
  if (contractError) {
    return { ok: false, errorKo: `저장된 제안 오퍼레이션 계약 오류: ${contractError}` };
  }
  const currentFingerprint = fingerprintBuildState(currentState);
  if (currentFingerprint !== proposal.baseFingerprint) {
    return {
      ok: false,
      stale: true,
      errorKo:
        '제안 생성 이후 빌드가 변경되어 구(stale) 제안을 적용할 수 없습니다. 현재 빌드 기준으로 다시 제안을 생성해 주세요.',
    };
  }
  if (proposal.verification) {
    if (!proposal.simulatedState || measurements.get(proposal.simulatedState) !== measurementKey(currentState, proposal)) {
      return { ok: false, stale: true, errorKo: '저장된 기록 또는 변경된 제안입니다. 내장 PoB2로 다시 비교해 주세요.' };
    }
    return { ok: true, nextState: structuredClone(proposal.simulatedState) };
  }
  if (!canVerifyProposal(bundle, currentState) || (proposal.simulatedState && !canVerifyProposal(bundle, proposal.simulatedState))) {
    return { ok: false, errorKo: proposalCoverageError };
  }
  if (proposal.simulatedState) {
    return { ok: true, nextState: structuredClone(proposal.simulatedState) };
  }
  const reapplied = applyProposalOperationsToClone(bundle, currentState, proposal.operations);
  if (!canVerifyProposal(bundle, reapplied.nextState)) return { ok: false, errorKo: proposalCoverageError };
  if (proposal.operations.some(isWeaponSetCoordinatedOperation) && reapplied.warningsKo.length > 0) {
    return {
      ok: false,
      errorKo: `저장된 무기 세트 제안을 원자적으로 재검증하지 못했습니다: ${reapplied.warningsKo[0]}`,
    };
  }
  if (reapplied.changesKo.length === 0) {
    return {
      ok: false,
      errorKo: reapplied.warningsKo[0] ?? '적용 가능한 빌드 변경 사항이 없습니다.',
    };
  }
  return { ok: true, nextState: reapplied.nextState };
}
