import type { EquippedGearSlot, GearSlotId, Pob2BuildState, Pob2CalcReport, Pob2TreeData, Pob2TreeNode } from '../types/pob2';
import type { PobOutputs } from '../types/pobPrecise';
import { resolveBuildConfig, sameBuildConfig } from './buildConfigEngine';
import { BUILD_NOTES_MAX_CHARS } from './buildStateGuard';
import { offenceOutput } from '../views/build/pobFormat';

export const BUILD_HISTORY_LIMIT = 50;
export const BUILD_NOTES_LIMIT = BUILD_NOTES_MAX_CHARS;

const MERGE_WINDOW_MS = 1000;

export interface BuildHistoryEntry {
  id: string;
  at: number;
  labelKo: string;
  mergeKey: string | null;
  state: Pob2BuildState;
}

/** `past` is oldest first. `future` holds the next redo at its end. */
export interface BuildHistory {
  past: BuildHistoryEntry[];
  future: BuildHistoryEntry[];
}

export const EMPTY_BUILD_HISTORY: BuildHistory = { past: [], future: [] };

export interface BuildStatRow {
  key: string;
  labelKo: string;
  group: '공격' | '방어' | '자원';
  current: number;
  reference: number;
  delta: number;
  deltaPct: number | null;
  higherIsBetter: boolean;
  unit: '' | '%' | '/s';
}

export interface BuildStructureDiff {
  classChanged: boolean;
  passivesOnlyCurrent: string[];
  passivesOnlyReference: string[];
  passiveCountOnlyCurrent: number;
  passiveCountOnlyReference: number;
  gear: { slotId: GearSlotId; slotKo: string; current: string; reference: string; noteKo: string }[];
  skillsOnlyCurrent: string[];
  skillsOnlyReference: string[];
  configDiffers: boolean;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function gearSlotIds(a: Pob2BuildState, b: Pob2BuildState): GearSlotId[] {
  return [...new Set([...Object.keys(a.gear), ...Object.keys(b.gear)])] as GearSlotId[];
}

/** Returns null when nothing or only notes changed. */
export function describeBuildChange(
  prev: Pob2BuildState,
  next: Pob2BuildState,
): { labelKo: string; mergeKey: string | null } | null {
  const labels: string[] = [];
  let mergeKey: string | null = null;

  const classChanged = prev.classId !== next.classId || prev.ascendancyId !== next.ascendancyId;

  const prevNodes = new Set(prev.allocatedNodeIds);
  const nextNodes = new Set(next.allocatedNodeIds);
  let added = 0;
  let removed = 0;
  for (const id of nextNodes) if (!prevNodes.has(id)) added++;
  for (const id of prevNodes) if (!nextNodes.has(id)) removed++;

  // Changing class resets the tree and the jewels, so those count as part of the class change.
  if (classChanged) {
    labels.push('클래스 변경');
  } else {
    if (added > 0 || removed > 0) {
      labels.push(added > 0 && removed > 0 ? `패시브 +${added} / -${removed}` : added > 0 ? `패시브 +${added}` : `패시브 -${removed}`);
    }
    if (!same(prev.socketedJewels, next.socketedJewels)) labels.push('주얼 변경');
    if (!same(prev.timelessOverrides, next.timelessOverrides)) labels.push('군단주얼 변경');
  }

  const changedSlots = gearSlotIds(prev, next).filter((slot) => !same(prev.gear[slot], next.gear[slot]));
  if (changedSlots.length > 0) {
    const slot = changedSlots[0];
    labels.push(changedSlots.length === 1 ? `장비 변경 · ${next.gear[slot]?.slotKo ?? slot}` : `장비 변경 · ${changedSlots.length}부위`);
    // Merge numeric/mod edits only when item identity and sockets match.
    const identity = (g: EquippedGearSlot | undefined) =>
      g ? [g.nameKo, g.baseType, g.maxSockets, g.runeSlotKeys, g.socketedIds] : null;
    if (changedSlots.length === 1 && same(identity(prev.gear[slot]), identity(next.gear[slot]))) mergeKey = `gear:${slot}`;
  }

  if (!same(prev.skills, next.skills)) {
    labels.push('스킬 변경');
    if (prev.skills.length === next.skills.length) {
      const typed: string[] = [];
      for (let i = 0; i < next.skills.length; i++) {
        const before = prev.skills[i];
        const setup = next.skills[i];
        if (before.id !== setup.id) continue;
        if (before.gemLevel !== setup.gemLevel) typed.push(`skill:${setup.id}:gemLevel`);
        if (before.quality !== setup.quality) typed.push(`skill:${setup.id}:quality`);
        if (before.dpsCount !== setup.dpsCount || before.count !== setup.count) {
          typed.push(`skill:${setup.id}:dpsCount`);
        }
      }
      const restSame = next.skills.every((setup, i) =>
        same(
          { ...prev.skills[i], gemLevel: 0, quality: 0, dpsCount: 0, count: 0 },
          { ...setup, gemLevel: 0, quality: 0, dpsCount: 0, count: 0 },
        ),
      );
      if (restSame && typed.length === 1) mergeKey = typed[0];
    }
  }
  if (prev.activeSkillSetupId !== next.activeSkillSetupId) labels.push('주력 스킬 변경');

  if (prev.level !== next.level) {
    labels.push(`레벨 ${next.level}`);
    mergeKey = 'level';
  }
  if (prev.enemyResPct !== next.enemyResPct || prev.enemyLevel !== next.enemyLevel) {
    labels.push('적 설정 변경');
    if (prev.enemyLevel === next.enemyLevel) mergeKey = 'enemyResPct';
  }
  if (prev.buildName !== next.buildName) labels.push('이름 변경');
  if (prev.rule10ZeroTreeCrit !== next.rule10ZeroTreeCrit || prev.rule10AllowDupSupports !== next.rule10AllowDupSupports) {
    labels.push('규칙 변경');
  }
  if ((prev.patchMode ?? '0.5') !== (next.patchMode ?? '0.5')) {
    labels.push(`패치 모드 ${next.patchMode ?? '0.5'}`);
  }
  if ((prev.activeWeaponSet ?? 1) !== (next.activeWeaponSet ?? 1)) {
    labels.push(`무기 세트 ${next.activeWeaponSet ?? 1}`);
  }
  if (!same(prev.weaponSet2, next.weaponSet2)) {
    labels.push('무기 세트 II 변경');
  }
  if (!same(prev.flasks, next.flasks)) {
    labels.push('플라스크 변경');
  }
  if (!same(prev.charms, next.charms)) {
    labels.push('호신부 변경');
  }
  if (!same(prev.itemStash, next.itemStash)) {
    labels.push('장비 보관함 변경');
  }
  if (!same(prev.gearSets, next.gearSets) || prev.activeGearSetId !== next.activeGearSetId) {
    labels.push('장비 세트 변경');
  }
  if (!same(prev.weaponSetNodes, next.weaponSetNodes)) {
    labels.push('무기 세트 패시브 변경');
  }
  if ((prev.anointedNodeId ?? null) !== (next.anointedNodeId ?? null)) {
    labels.push(next.anointedNodeId ? '성유 부여' : '성유 해제');
  }
  if (!same(prev.treeSpecs, next.treeSpecs) || prev.activeTreeSpecId !== next.activeTreeSpecId) {
    labels.push('트리 스펙 변경');
  }
  if (!same(prev.atlasNodeIds, next.atlasNodeIds)) {
    labels.push('아틀라스 트리 변경');
  }
  if (!same(prev.attributeNodeChoices ?? {}, next.attributeNodeChoices ?? {})) {
    labels.push('능력치 노드 변경');
  }
  if (!same(prev.pobConfig ?? {}, next.pobConfig ?? {})) {
    labels.push('PoB2 설정 변경');
    const beforePob = prev.pobConfig ?? {};
    const afterPob = next.pobConfig ?? {};
    const keys = [...new Set([...Object.keys(beforePob), ...Object.keys(afterPob)])];
    const differing = keys.filter((key) => !same(beforePob[key], afterPob[key]));
    if (differing.length === 1) mergeKey = `pobConfig:${differing[0]}`;
  }
  if (!sameBuildConfig(prev.config, next.config)) {
    labels.push('설정 변경');
    const before = resolveBuildConfig(prev.config);
    const after = resolveBuildConfig(next.config);
    const differing = (Object.keys(before) as (keyof typeof before)[]).filter((field) => !same(before[field], after[field]));
    const typedFields: readonly string[] = ['customModLines', 'quest', 'enemyDamageTakenIncPct', 'enemyHitDamage'];
    if (differing.length === 1 && typedFields.includes(differing[0])) mergeKey = `config:${differing[0]}`;
  }

  if (labels.length === 0) return null;
  if (labels.length > 2) return { labelKo: '빌드 교체', mergeKey: null };
  return { labelKo: labels.join(', '), mergeKey: labels.length === 1 ? mergeKey : null };
}

let entrySeq = 0;
const nextEntryId = (now: number): string => `h${now.toString(36)}-${(entrySeq++).toString(36)}`;

function withNotesOf(state: Pob2BuildState, source: Pob2BuildState): Pob2BuildState {
  const copy = { ...state };
  if (source.notes === undefined) delete copy.notes;
  else copy.notes = source.notes;
  return copy;
}

export function recordBuildChange(
  history: BuildHistory,
  prev: Pob2BuildState,
  next: Pob2BuildState,
  now: number,
): BuildHistory {
  const change = describeBuildChange(prev, next);
  if (!change) return history;

  const last = history.past[history.past.length - 1];
  if (last && change.mergeKey !== null && last.mergeKey === change.mergeKey && now - last.at <= MERGE_WINDOW_MS) {
    // Typing a value and then putting the old one back leaves nothing to undo.
    if (describeBuildChange(last.state, next) === null) return { past: history.past.slice(0, -1), future: [] };
    const merged: BuildHistoryEntry = { ...last, labelKo: change.labelKo, at: now };
    return { past: [...history.past.slice(0, -1), merged], future: [] };
  }

  const entry: BuildHistoryEntry = { id: nextEntryId(now), at: now, labelKo: change.labelKo, mergeKey: change.mergeKey, state: prev };
  const past = [...history.past, entry];
  return { past: past.length > BUILD_HISTORY_LIMIT ? past.slice(past.length - BUILD_HISTORY_LIMIT) : past, future: [] };
}

export function undoBuildChange(
  history: BuildHistory,
  current: Pob2BuildState,
  now: number,
): { history: BuildHistory; state: Pob2BuildState } | null {
  const entry = history.past[history.past.length - 1];
  if (!entry) return null;
  const moved: BuildHistoryEntry = { ...entry, at: now, mergeKey: null, state: current };
  return {
    history: { past: history.past.slice(0, -1), future: [...history.future, moved] },
    state: withNotesOf(entry.state, current),
  };
}

export function redoBuildChange(
  history: BuildHistory,
  current: Pob2BuildState,
  now: number,
): { history: BuildHistory; state: Pob2BuildState } | null {
  const entry = history.future[history.future.length - 1];
  if (!entry) return null;
  const moved: BuildHistoryEntry = { ...entry, at: now, mergeKey: null, state: current };
  return {
    history: { past: [...history.past, moved], future: history.future.slice(0, -1) },
    state: withNotesOf(entry.state, current),
  };
}

export function restoreBuildHistory(
  history: BuildHistory,
  current: Pob2BuildState,
  id: string,
  now: number,
): { history: BuildHistory; state: Pob2BuildState } | null {
  const index = history.past.findIndex((entry) => entry.id === id);
  if (index < 0) return null;
  let result = { history, state: current };
  for (let step = history.past.length - index; step > 0; step--) {
    const undone = undoBuildChange(result.history, result.state, now);
    if (!undone) return null;
    result = undone;
  }
  return result;
}

interface StatSpec {
  key: keyof Pob2CalcReport;
  labelKo: string;
  group: BuildStatRow['group'];
  unit?: BuildStatRow['unit'];
  higherIsBetter?: boolean;
}

const STAT_SPECS: StatSpec[] = [
  { key: 'effectiveDps', labelKo: '유효 DPS', group: '공격' },
  { key: 'avgHit', labelKo: '평균 적중', group: '공격' },
  { key: 'actionsPerSec', labelKo: '초당 행동', group: '공격', unit: '/s' },
  { key: 'effectiveCritChancePct', labelKo: '치명타 확률', group: '공격', unit: '%' },
  { key: 'effectiveCritMultiPct', labelKo: '치명타 피해 보너스', group: '공격', unit: '%' },
  { key: 'totalIncDmgPct', labelKo: '피해 증가 합', group: '공격', unit: '%' },
  { key: 'totalMoreMult', labelKo: '피해 배수(more)', group: '공격' },
  { key: 'totalPenPct', labelKo: '관통', group: '공격', unit: '%' },
  { key: 'totalLife', labelKo: '생명력', group: '방어' },
  { key: 'totalEs', labelKo: '에너지 보호막', group: '방어' },
  { key: 'totalArmour', labelKo: '방어도', group: '방어' },
  { key: 'totalEvasion', labelKo: '회피', group: '방어' },
  { key: 'totalRunicWard', labelKo: '룬 수호', group: '방어' },
  { key: 'eleResPct', labelKo: '원소 저항', group: '방어', unit: '%' },
  { key: 'chaosResPct', labelKo: '카오스 저항', group: '방어', unit: '%' },
  { key: 'physMitigationPct', labelKo: '물리 피해 감소', group: '방어', unit: '%' },
  { key: 'physMaxHit', labelKo: '물리 최대 피격', group: '방어' },
  { key: 'eleMaxHit', labelKo: '원소 최대 피격', group: '방어' },
  { key: 'overallEhp', labelKo: '유효 체력(EHP)', group: '방어' },
  { key: 'totalSpirit', labelKo: '정신력', group: '자원' },
  { key: 'freeSpirit', labelKo: '남는 정신력', group: '자원' },
  { key: 'manaCostPerCast', labelKo: '스킬 마나 소모', group: '자원', higherIsBetter: false },
  { key: 'str', labelKo: '힘', group: '자원' },
  { key: 'dex', labelKo: '민첩', group: '자원' },
  { key: 'int', labelKo: '지능', group: '자원' },
];

function makeStatRow(
  key: string,
  labelKo: string,
  group: BuildStatRow['group'],
  cur: number,
  ref: number,
  unit: BuildStatRow['unit'] = '',
  higherIsBetter = true,
): BuildStatRow {
  const delta = cur - ref;
  return {
    key,
    labelKo,
    group,
    current: cur,
    reference: ref,
    delta,
    deltaPct: ref === 0 ? null : (delta / Math.abs(ref)) * 100,
    higherIsBetter,
    unit,
  };
}

export function compareBuildReports(current: Pob2CalcReport, reference: Pob2CalcReport): BuildStatRow[] {
  const includeOffense = current.calculation.completeDpsAvailable && reference.calculation.completeDpsAvailable;
  return STAT_SPECS.filter(spec => includeOffense || spec.group !== '공격').map((spec) =>
    makeStatRow(
      spec.key,
      spec.labelKo,
      spec.group,
      Number(current[spec.key]),
      Number(reference[spec.key]),
      spec.unit ?? '',
      spec.higherIsBetter ?? true,
    ),
  );
}

interface PobStatSpec {
  stat: string;
  fallbackStat?: string;
  labelKo: string;
  group: BuildStatRow['group'];
  unit?: BuildStatRow['unit'];
  scale?: number;
  offence?: boolean;
}

const POB_COMPARE_SPECS: PobStatSpec[] = [
  { stat: 'CombinedDPS', fallbackStat: 'TotalDPS', labelKo: '주력 유효 DPS', group: '공격', offence: true },
  { stat: 'FullDPS', labelKo: '합산 Full DPS', group: '공격' },
  { stat: 'TotalEHP', labelKo: '유효 생명력 (EHP)', group: '방어' },
  { stat: 'Armour', labelKo: '방어도', group: '방어' },
  { stat: 'Evasion', labelKo: '회피', group: '방어' },
  { stat: 'FireResist', labelKo: '화염 저항', group: '방어', unit: '%' },
  { stat: 'ColdResist', labelKo: '냉기 저항', group: '방어', unit: '%' },
  { stat: 'LightningResist', labelKo: '번개 저항', group: '방어', unit: '%' },
  { stat: 'ChaosResist', labelKo: '카오스 저항', group: '방어', unit: '%' },
  { stat: 'PhysicalMaximumHitTaken', labelKo: '물리 최대 피격', group: '방어' },
  { stat: 'FireMaximumHitTaken', labelKo: '화염 최대 피격', group: '방어' },
  { stat: 'ColdMaximumHitTaken', labelKo: '냉기 최대 피격', group: '방어' },
  { stat: 'LightningMaximumHitTaken', labelKo: '번개 최대 피격', group: '방어' },
  { stat: 'ChaosMaximumHitTaken', labelKo: '카오스 최대 피격', group: '방어' },
  { stat: 'Life', labelKo: '생명력', group: '자원' },
  { stat: 'EnergyShield', labelKo: '에너지 보호막', group: '자원' },
  { stat: 'Spirit', labelKo: '총 정신력', group: '자원' },
  { stat: 'SpiritUnreserved', labelKo: '남은 정신력', group: '자원' },
  { stat: 'Mana', labelKo: '마나', group: '자원' },
  { stat: 'EffectiveMovementSpeedMod', labelKo: '이동 속도', group: '자원', unit: '%', scale: 100 },
];

function readPobStat(outputs: PobOutputs, spec: PobStatSpec): number {
  const map = spec.offence ? (offenceOutput(outputs) ?? outputs.player) : outputs.player;
  const scale = spec.scale ?? 1;
  const raw = map[spec.stat];
  if (typeof raw === 'number' && Number.isFinite(raw) && (raw !== 0 || !spec.fallbackStat)) {
    return raw * scale;
  }
  if (spec.fallbackStat) {
    const fallback = map[spec.fallbackStat];
    if (typeof fallback === 'number' && Number.isFinite(fallback)) return fallback * scale;
  }
  return typeof raw === 'number' && Number.isFinite(raw) ? raw * scale : 0;
}

/** Builds a 20-metric PoB2-native precise comparison table between two evaluated PobOutputs. */
export function comparePobPreciseOutputs(current: PobOutputs, reference: PobOutputs): BuildStatRow[] {
  return POB_COMPARE_SPECS.map((spec) =>
    makeStatRow(
      spec.stat,
      spec.labelKo,
      spec.group,
      readPobStat(current, spec),
      readPobStat(reference, spec),
      spec.unit ?? '',
      true,
    ),
  );
}

const isNotable = (node: Pob2TreeNode | undefined): node is Pob2TreeNode =>
  node !== undefined && (node.kind === 'notable' || node.kind === 'keystone' || node.kind === 'ascNotable');

export interface BuildCompareNames {
  node?: (node: Pob2TreeNode) => string;
  skill?: (activeSkillId: string) => string;
}

function onlyIn(
  tree: Pob2TreeData,
  ids: Iterable<string>,
  other: Set<string>,
  nameOf: (node: Pob2TreeNode) => string,
): { names: string[]; count: number } {
  const missing = [...ids].filter((id) => !other.has(id));
  const names = [...new Set(missing.map((id) => tree.nodes[id]).filter(isNotable).map(nameOf))].sort((a, b) =>
    a.localeCompare(b),
  );
  return { names, count: missing.length };
}

/** A gear slot as the calculator reads it: the slot label and empty trailing sockets do not count. */
function gearContent(slot: EquippedGearSlot | undefined) {
  if (!slot) return null;
  const { slotKo: _slotKo, slotId: _slotId, socketedIds, ...rest } = slot;
  const sockets = [...socketedIds];
  while (sockets.length > 0 && !sockets[sockets.length - 1]) sockets.pop();
  return { rest, sockets };
}

function describeItem(slot: { nameKo: string; baseType: string } | undefined): string {
  if (!slot || (!slot.nameKo && !slot.baseType)) return '비어 있음';
  if (slot.nameKo && slot.baseType && slot.nameKo !== slot.baseType) return `${slot.nameKo} (${slot.baseType})`;
  return slot.nameKo || slot.baseType;
}

export function compareBuildStructure(
  tree: Pob2TreeData,
  current: Pob2BuildState,
  reference: Pob2BuildState,
  names: BuildCompareNames = {},
): BuildStructureDiff {
  const nodeName = names.node ?? ((node: Pob2TreeNode) => node.name);
  const skillName = names.skill ?? ((id: string) => id);
  const curSet = new Set(current.allocatedNodeIds);
  const refSet = new Set(reference.allocatedNodeIds);
  const onlyCur = onlyIn(tree, curSet, refSet, nodeName);
  const onlyRef = onlyIn(tree, refSet, curSet, nodeName);

  const gear: BuildStructureDiff['gear'] = [];
  for (const slotId of gearSlotIds(current, reference)) {
    const a = current.gear[slotId];
    const b = reference.gear[slotId];
    const ca = gearContent(a);
    const cb = gearContent(b);
    if (same(ca, cb)) continue;
    const shownA = describeItem(a);
    const shownB = describeItem(b);
    const noteKo =
      shownA !== shownB ? '' : same(ca?.rest, cb?.rest) ? '룬과 핵만 다름' : same(ca?.sockets, cb?.sockets) ? '수치와 옵션만 다름' : '수치, 옵션, 룬이 다름';
    gear.push({ slotId, slotKo: a?.slotKo ?? b?.slotKo ?? slotId, current: shownA, reference: shownB, noteKo });
  }

  // Compared by the skill gem, because a setup keeps its name when the player swaps its gem.
  const curSkills = new Set(current.skills.map((setup) => setup.activeSkillId).filter(Boolean));
  const refSkills = new Set(reference.skills.map((setup) => setup.activeSkillId).filter(Boolean));

  return {
    classChanged: current.classId !== reference.classId || current.ascendancyId !== reference.ascendancyId,
    passivesOnlyCurrent: onlyCur.names,
    passivesOnlyReference: onlyRef.names,
    passiveCountOnlyCurrent: onlyCur.count,
    passiveCountOnlyReference: onlyRef.count,
    gear,
    skillsOnlyCurrent: [...curSkills].filter((id) => !refSkills.has(id)).map(skillName),
    skillsOnlyReference: [...refSkills].filter((id) => !curSkills.has(id)).map(skillName),
    configDiffers: !sameBuildConfig(current.config, reference.config) || !same(current.pobConfig ?? {}, reference.pobConfig ?? {}),
  };
}
