import {
  POE2_ITEM_BASES,
  POE2_UNIQUE_ITEMS,
  applyPob2PatchModeTransition,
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
  findShortestPassivePath,
  removeNodeAndPruneOrphans,
} from '../engine/pob2Engine';
import { gearSlotFromPobItemText, parsePobItemText, socketableNames } from '../engine/pobItemText';
import { detectItemCategory } from '../engine/itemParser';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { BuildProposal, BuildProposalDelta, ProposalOp } from '../types/ai';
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

function resolveClassStartIds(bundle: LoadedPob2Bundle, state: Pob2BuildState): { classStartId: string; ascStartId: string | null } {
  const cls = bundle.tree.classes.find((c) => c.id === state.classId) ?? bundle.tree.classes[0];
  const asc = cls?.ascendancies.find((a) => a.id === state.ascendancyId);
  return {
    classStartId: cls?.startNodeId ?? '',
    ascStartId: asc?.startNodeId ?? null,
  };
}

function isSlotCompatible(expected: GearSlotId, actual: GearSlotId): boolean {
  if (expected === actual) return true;
  return (expected === 'ring_1' || expected === 'ring_2') && (actual === 'ring_1' || actual === 'ring_2');
}

function getEffectiveGearSlot(state: Pob2BuildState, slotId: GearSlotId): EquippedGearSlot | undefined {
  if (state.activeWeaponSet === 2 && (slotId === 'weapon' || slotId === 'offhand')) {
    return (state.weaponSet2 ?? createWeaponSet2FromGear(state.gear))[slotId];
  }
  return state.gear[slotId];
}

function setEffectiveGearSlot(state: Pob2BuildState, slotId: GearSlotId, item: EquippedGearSlot): void {
  if (state.activeWeaponSet === 2 && (slotId === 'weapon' || slotId === 'offhand')) {
    const ws2 = state.weaponSet2 ?? createWeaponSet2FromGear(state.gear);
    state.weaponSet2 = {
      ...ws2,
      [slotId]: item,
    };
    return;
  }
  state.gear = { ...state.gear, [slotId]: item };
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
        const { classStartId, ascStartId } = resolveClassStartIds(bundle, next);
        if (op.nodeId === classStartId || op.nodeId === ascStartId) {
          warningsKo.push(`클래스/전직 시작 노드(${op.nodeId})는 해제할 수 없습니다.`);
          break;
        }
        const node = bundle.tree.nodes[op.nodeId];
        const beforeCount = next.allocatedNodeIds.length;
        const pruned = removeNodeAndPruneOrphans(
          bundle.tree,
          next.allocatedNodeIds,
          op.nodeId,
          classStartId,
          ascStartId,
        );
        const removedCount = beforeCount - pruned.length;
        if (removedCount === 0) {
          warningsKo.push(`노드(${op.nodeId})를 해제할 수 없습니다.`);
          break;
        }
        next.allocatedNodeIds = pruned;
        const keepSet = new Set(pruned);
        for (const sockId of Object.keys(next.socketedJewels)) {
          if (!keepSet.has(sockId)) delete next.socketedJewels[sockId];
        }
        changesKo.push(
          `패시브 노드 해제: ${node ? localizePoe2NodeNameKo(node) : op.nodeId}${removedCount > 1 ? ` (연결 노드 포함 -${removedCount}P)` : ''}`,
        );
        break;
      }

      case 'respec_tree': {
        const { classStartId, ascStartId } = resolveClassStartIds(bundle, next);
        const cls = bundle.tree.classes.find((c) => c.id === next.classId) ?? bundle.tree.classes[0];
        const asc = cls?.ascendancies.find((a) => a.id === next.ascendancyId);
        const allowedAscName = asc?.name;
        const removeSet = new Set(op.removeNodeIds ?? []);
        removeSet.delete(classStartId);
        if (ascStartId) removeSet.delete(ascStartId);

        const candidateSet = new Set<string>();
        for (const id of next.allocatedNodeIds) {
          if (!removeSet.has(id) && bundle.tree.nodes[id]) candidateSet.add(id);
        }
        if (classStartId && bundle.tree.nodes[classStartId]) candidateSet.add(classStartId);
        if (ascStartId && next.allocatedNodeIds.includes(ascStartId) && bundle.tree.nodes[ascStartId]) {
          candidateSet.add(ascStartId);
        }

        const requestedAddIds = Array.isArray(op.addNodeIds) ? op.addNodeIds : [];
        for (const rawId of requestedAddIds) {
          const n = bundle.tree.nodes[rawId];
          if (!n) continue;
          if (n.kind === 'start' && rawId !== classStartId) continue;
          if (n.asc && n.asc !== allowedAscName) continue;
          candidateSet.add(rawId);
        }

        // BFS from classStartId and ascStartId to guarantee strict tree connectivity.
        const connected = new Set<string>();
        const walkComponent = (startId: string | null, isAsc: boolean) => {
          if (!startId || !candidateSet.has(startId)) return;
          const queue: string[] = [startId];
          connected.add(startId);
          for (let h = 0; h < queue.length; h++) {
            const cur = queue[h];
            const node = bundle.tree.nodes[cur];
            if (!node) continue;
            for (const nx of node.adj) {
              if (connected.has(nx) || !candidateSet.has(nx)) continue;
              const nn = bundle.tree.nodes[nx];
              if (!nn) continue;
              if (isAsc ? nn.asc !== allowedAscName : Boolean(nn.asc)) continue;
              connected.add(nx);
              queue.push(nx);
            }
          }
        };
        walkComponent(classStartId, false);
        walkComponent(ascStartId, true);

        const droppedAddIds = [...new Set(requestedAddIds)].filter((id) => !connected.has(id));
        if (droppedAddIds.length > 0) {
          const preview = droppedAddIds.slice(0, 5).join(', ');
          warningsKo.push(
            `원자적 리스펙 요청 노드 중 ${droppedAddIds.length}개(${preview}${droppedAddIds.length > 5 ? ' 외' : ''})가 트리와 연결되지 않거나 유효하지 않아 제외되었습니다.`,
          );
        }

        const prevSet = new Set(next.allocatedNodeIds);
        let removedActual = 0;
        for (const id of prevSet) if (!connected.has(id)) removedActual++;
        let addedActual = 0;
        for (const id of connected) if (!prevSet.has(id)) addedActual++;

        if (removedActual === 0 && addedActual === 0) {
          warningsKo.push('원자적 리스펙 결과 변경된 연결 패시브 노드가 없습니다.');
          break;
        }

        next.allocatedNodeIds = [...connected];
        const nextJewels = { ...next.socketedJewels };
        for (const sockId of Object.keys(nextJewels)) {
          if (!connected.has(sockId)) delete nextJewels[sockId];
        }
        next.socketedJewels = nextJewels;
        const tagLabel =
          op.temporalTag === 'rent_temp'
            ? ' [임시 임대]'
            : op.temporalTag === 'endgame'
              ? ' [후반 전환]'
              : '';
        changesKo.push(`패시브 원자적 리스펙${tagLabel}: -${removedActual}P 해제 / +${addedActual}P 할당`);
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
        setEffectiveGearSlot(next, op.slotId, equipped);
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
        const curSlot = getEffectiveGearSlot(next, op.slotId);
        const names = socketableNames(bundle.socketables);
        const parsed = gearSlotFromPobItemText(op.slotId, raw, names);
        const finalSlot: EquippedGearSlot = {
          ...parsed,
          slotKo: curSlot?.slotKo ?? parsed.slotKo,
        };
        setEffectiveGearSlot(next, op.slotId, finalSlot);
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
        setEffectiveGearSlot(next, op.slotId, crafted);
        changesKo.push(`${crafted.slotKo} 제작 장비 장착: ${crafted.nameKo}`);
        break;
      }

      case 'update_gear_mods': {
        const curSlot = getEffectiveGearSlot(next, op.slotId);
        if (!curSlot) {
          warningsKo.push(`유효하지 않은 장비 슬롯입니다: ${op.slotId}`);
          break;
        }
        const filteredMods = op.modLines.filter((l) => l.trim().length > 0).slice(0, 12);
        setEffectiveGearSlot(next, op.slotId, {
          ...curSlot,
          ...(op.nameKo ? { nameKo: op.nameKo } : {}),
          modLines: filteredMods,
        });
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
  const deltas = buildProposalDeltas(before, after);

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
  const currentFingerprint = fingerprintBuildState(currentState);
  if (currentFingerprint !== proposal.baseFingerprint) {
    return {
      ok: false,
      stale: true,
      errorKo:
        '제안 생성 이후 빌드가 변경되어 구(stale) 제안을 적용할 수 없습니다. 현재 빌드 기준으로 다시 제안을 생성해 주세요.',
    };
  }
  if (proposal.simulatedState) {
    return { ok: true, nextState: structuredClone(proposal.simulatedState) };
  }
  const reapplied = applyProposalOperationsToClone(bundle, currentState, proposal.operations);
  if (reapplied.changesKo.length === 0) {
    return {
      ok: false,
      errorKo: reapplied.warningsKo[0] ?? '적용 가능한 빌드 변경 사항이 없습니다.',
    };
  }
  return { ok: true, nextState: reapplied.nextState };
}
