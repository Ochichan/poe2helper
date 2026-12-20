import { guideEffectsByItem } from './guideGemIdentity';
import { resolveLaunchClassTree } from './launchTreeClassOverrides';
import releaseGemIds from '../data/pob2CodecGemIds10.json';
import { officialAscendancyId } from './buildCalcEngine';
import { INITIAL_OFFICIAL_BUILD_GUIDE, type OfficialBuildGuide, type OfficialBuildPassive, type OfficialBuildSkill, type OfficialBuildInventorySlot } from '../data/buildData';
import officialGemIds from '../data/officialGemIds.json';
import { OFFICIAL_LAUNCH_GEM_BY_ID } from '../data/officialLaunchGemCatalog';
import { createAppStartupPob2State } from '../data/pob2Defaults';
import type { GuidePassive, GuideStage, ImportedGuide } from './guideImportEngine';
import { getOfficialPassiveIdForNode } from './buildTreeExtras';
import { gearInWeaponSet, hasThirdWeaponSet } from './activeGear';
import { buildPobItemText, emptyGearSlot, isEmptyGearSlot } from './pobItemText';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState, SkillLinkSetup } from '../types/pob2';

const weaponSlots = ['Weapon', 'Offhand', 'Quiver', 'Shield'];
const jewellerySlots = ['Ring', 'Amulet', 'Belt'];
const inventoryIds: Record<string, string> = {
  Weapon: 'Weapon1', Offhand: 'Offhand1', Quiver: 'Offhand1', Shield: 'Offhand1',
  Helmet: 'Helm1', 'Body Armour': 'BodyArmour1', Gloves: 'Gloves1', Boots: 'Boots1',
  Ring: 'Ring1', Amulet: 'Amulet1', Belt: 'Belt1',
};
const gemIds: Readonly<Record<string, string>> = officialGemIds;

export function officialGemId(id: string, released?: Readonly<Record<string, string>>): string | undefined {
  if (OFFICIAL_LAUNCH_GEM_BY_ID.has(id)) return id;
  if (released) {
    if (!Object.hasOwn(released, id)) return undefined;
    const item = released[id];
    for (const candidate of [item, item.replace('/Gem/', '/Gems/'), item.replace('/Gems/', '/Gem/')]) {
      if (OFFICIAL_LAUNCH_GEM_BY_ID.has(candidate)) return candidate;
    }
    return item;
  }
  const native = (releaseGemIds as Readonly<Record<string, string>>)[id];
  if (typeof native === 'string') {
    // GGG's published guide catalogue uses both spellings. Emit its exact ID.
    for (const candidate of [native, native.replace('/Gems/', '/Gem/')]) {
      if (OFFICIAL_LAUNCH_GEM_BY_ID.has(candidate)) return candidate;
    }
  }
  return Object.hasOwn(gemIds, id) ? gemIds[id] : undefined;
}

function officialPassive(passive: GuidePassive, classId: string) {
  const id = passive.officialPassiveId ?? (classId === 'Duelist' ? undefined : getOfficialPassiveIdForNode(passive.id));
  if (!id) return null;
  if (passive.weaponSet === undefined && passive.levelInterval === undefined && passive.additionalText === undefined) return id;
  return {
    id,
    ...(passive.levelInterval === undefined ? {} : { level_interval: passive.levelInterval }),
    ...(passive.weaponSet === undefined ? {} : { weapon_set: passive.weaponSet }),
    ...(passive.additionalText === undefined ? {} : { additional_text: passive.additionalText }),
  };
}

function officialInventoryId(slot: string, weaponSet: 1 | 2 | 3 | undefined): string | undefined {
  const base = inventoryIds[slot];
  if (!base || !weaponSet) return base;
  if (base === 'Weapon1') return `Weapon${weaponSet}`;
  if (base === 'Offhand1') return `Offhand${weaponSet}`;
  return base;
}

export interface OfficialPassiveExportResult {
  passives: Array<string | OfficialBuildPassive>;
  warnings: string[];
  /** True means writing the returned subset would claim a lossy scoped-passive export. */
  blocked: boolean;
}

/** Converts the active workstation tree to GGG BuildPassive entries with explicit weapon-set ownership. */
export function officialPassivesFromBuildState(
  state: Pob2BuildState,
  bundle?: LoadedPob2Bundle | null,
): OfficialPassiveExportResult {
  const warnings: string[] = [];
  const passives: Array<string | OfficialBuildPassive> = [];
  const tree = bundle?.tree.version === '1_0' ? resolveLaunchClassTree(bundle.tree, state.classId, state.ascendancyId) : bundle?.tree;
  const owners = new Map<string, number[]>();
  for (const id of state.allocatedNodeIds) owners.set(id, [...(owners.get(id) ?? []), 0]);
  for (const [set, ids] of [[1, state.weaponSetNodes?.set1 ?? []], [2, state.weaponSetNodes?.set2 ?? []], [3, state.weaponSetNodes?.set3 ?? []]] as const) {
    for (const id of ids) owners.set(id, [...(owners.get(id) ?? []), set]);
  }
  const duplicates = [...owners].filter(([, nodeOwners]) => nodeOwners.length > 1);
  if (duplicates.length > 0) warnings.push(`패시브 ${duplicates.length}개가 여러 소속에 중복되어 공식 가이드로 내보낼 수 없습니다.`);
  let unmapped = 0;
  for (const [id, nodeOwners] of owners) {
    const owner = nodeOwners[0];
    if (nodeOwners.length > 1) continue;
    if (tree && !tree.nodes[id]) {
      unmapped++;
      continue;
    }
    const officialId = tree?.nodes[id]?.officialPassiveId ?? (tree?.version === '1_0' ? undefined : getOfficialPassiveIdForNode(id));
    if (!officialId) {
      unmapped++;
      continue;
    }
    passives.push(owner === 0 ? officialId : { id: officialId, weapon_set: owner });
  }
  if (unmapped > 0) warnings.push(`공식 PassiveSkills ID로 바꿀 수 없는 패시브 ${unmapped}개를 내보낼 수 없습니다.`);
  return { passives, warnings, blocked: duplicates.length > 0 || unmapped > 0 };
}

function gemNotes(stage: GuideStage) {
  return stage.gems.map((gem) => {
    const active = stage.gems.find((g) => g.kind === 'active' && g.id === gem.linkedTo);
    return active ? `${active.nameKo} + ${gem.nameKo}` : gem.nameKo;
  }).join('\n');
}

function isLevel(value: number | null): value is number {
  return value !== null && Number.isInteger(value) && value >= 1 && value <= 100;
}

function guideIntervals(guide: ImportedGuide) {
  const ranged = [];
  for (const [index, stage] of guide.stages.entries()) {
    const nextStart = guide.stages[index + 1]?.minLevel;
    const min = stage.minLevel;
    const max = stage.maxLevel ?? (nextStart == null ? 100 : nextStart - 1);
    if (!isLevel(min) || !isLevel(max) || min > max || (ranged.at(-1)?.max_level ?? 0) >= min) break;
    ranged.push({ stages: [stage], id: stage.id, title: stage.title, min_level: min, max_level: max, skills_note: gemNotes(stage) });
  }
  if (ranged.length && ranged.length === guide.stages.length) return ranged;
  // Without unambiguous level boundaries the game still needs one valid interval.
  // Keep the source headings and gem links together, in their original order.
  return [{ stages: guide.stages, id: 'all', title: guide.title, min_level: 1, max_level: 100,
    skills_note: guide.stages.map((stage) => [stage.title, gemNotes(stage)].filter(Boolean).join('\n')).join('\n\n') }];
}

export function officialGuideFromImport(guide: ImportedGuide, classId: string, translation: string, released?: Readonly<Record<string, string>>): OfficialBuildGuide {
  const exportedIntervals = guideIntervals(guide);
  const stageRanges = new Map<string, [number, number]>();
  for (const interval of exportedIntervals) {
    for (const stage of interval.stages) stageRanges.set(stage.id, [interval.min_level, interval.max_level]);
  }
  const equipmentNotes = (stages: GuideStage[], slots: (slot: string) => boolean) => {
    const lines = [];
    for (const option of guide.options.filter((o) => slots(o.slot))) {
      const stage = stages.find((s) => s.id === option.stageId);
      if (option.stageId && !stage) continue;
      const label = stage && stages.length > 1 ? stage.title + ' · ' : '';
      lines.push(`${label}${option.slot} · ${option.textKo ?? option.textEn}`);
    }
    return lines.join('\n');
  };
  const notes = [guide.passives.map((p) => p.nameKo).join(' · '), translation || guide.body].filter(Boolean);
  const skills = exportedIntervals.flatMap((interval) => interval.stages.flatMap((stage) => stage.gems
    .filter((gem) => gem.kind === 'active' && !gem.linkedTo && officialGemId(gem.id, released))
    .map((gem) => ({
      id: officialGemId(gem.id, released)!,
      level_interval: [interval.min_level, interval.max_level] as [number, number],
      additional_text: [stage.title, gem.nameKo].filter(Boolean).join(' · '),
      support_skills: stage.gems
        .filter((support) => support.linkedTo === gem.id && officialGemId(support.id, released))
        .map((support) => ({
          id: officialGemId(support.id, released)!,
          level_interval: [interval.min_level, interval.max_level] as [number, number],
          additional_text: support.nameKo,
        })),
    }))));
  const inventory_slots = guide.options.flatMap((option) => {
    const inventory_id = officialInventoryId(option.slot, option.weaponSet);
    if (!inventory_id) return [];
    const range = option.stageId ? stageRanges.get(option.stageId) : undefined;
    if (option.stageId && !range) return [];
    return [{
      inventory_id,
      ...(range ? { level_interval: range } : {}),
      ...(option.slotX === undefined ? {} : { slot_x: option.slotX }),
      ...(option.slotY === undefined ? {} : { slot_y: option.slotY }),
      ...(option.uniqueName === undefined ? {} : { unique_name: option.uniqueName }),
      additional_text: option.textKo ?? option.textEn,
    }];
  });
  return {
    name: guide.title,
    author: 'Wraeclast Ledger',
    description: translation || guide.body || undefined,
    class: classId,
    ascendancy: guide.classId === classId ? officialAscendancyId(classId, guide.ascendancyId ?? '') : '',
    version: INITIAL_OFFICIAL_BUILD_GUIDE.version,
    passives: guide.passives.map(passive => officialPassive(passive, classId)).filter((passive): passive is NonNullable<typeof passive> => passive !== null),
    skills,
    inventory_slots,
    level_intervals: exportedIntervals.map(({ stages, ...stage }, index) => ({
      ...stage, skills_note: [stage.skills_note, ...(index === 0 ? notes : [])].filter(Boolean).join('\n'),
      weapon_note: equipmentNotes(stages, (slot) => weaponSlots.includes(slot)),
      armour_note: equipmentNotes(stages, (slot) => !weaponSlots.includes(slot) && !jewellerySlots.includes(slot)),
      ring_amulet_note: equipmentNotes(stages, (slot) => jewellerySlots.includes(slot)),
    })),
  };
}

export function workstationFromGuide(guide: ImportedGuide, stageId: string, classId: string, bundle: LoadedPob2Bundle) {
  if (guide.dataVersion && guide.dataVersion !== bundle.tree.version) return null;
  const cls = bundle.tree.classes.find((c) => c.id === classId);
  const stage = guide.stages.find((s) => s.id === stageId);
  if (!cls || !stage) return null;
  const byItem = guideEffectsByItem(bundle.gems.guideGemIds);
  const effectId = (id: string) => byItem.get(id) ?? id;
  const calculableActiveIds = new Set(bundle.gems.activeSkills.map((gem) => gem.id));
  const calculableSupportIds = new Set(bundle.gems.supportGems.map((gem) => gem.id));
  const maxLevel = isLevel(stage.maxLevel) ? stage.maxLevel : 100;
  const fromLevel = Number.isFinite(stage.minLevel) ? Math.trunc(stage.minLevel!) : 1;
  const level = Math.max(1, Math.min(maxLevel, fromLevel));
  const gemLevel = level <= 5 ? 1 : Math.max(1, Math.min(20, Math.round(level / 4.5)));
  const skills: SkillLinkSetup[] = stage.gems
    .filter((g) => g.kind === 'active' && !g.linkedTo && calculableActiveIds.has(effectId(g.id))).map((g) => {
    const linkedGems = stage.gems.filter((s) => s.linkedTo === g.id)
      .map((s) => ({ id: effectId(s.id), kind: s.kind }))
      .filter(({ id, kind }) => kind === 'active' ? calculableActiveIds.has(id) : calculableSupportIds.has(id))
      .slice(0, 5);
    const supportIds = linkedGems.map(({ id }) => id);
    const linkedActiveIndices = linkedGems.flatMap(({ kind }, index) => kind === 'active' ? [index] : []);
    return {
      id: g.key, nameKo: g.nameKo, activeSkillId: effectId(g.id), gemLevel, quality: 0, supportIds,
      ...(linkedActiveIndices.length > 0 ? { linkedActiveIndices } : {}),
      supportLevels: supportIds.map(() => gemLevel),
      linkSockets: Math.max(2, supportIds.length + 1) as SkillLinkSetup['linkSockets'], enabled: true,
    };
  });
  if (!skills.length) return null;
  const state = createAppStartupPob2State();
  for (const { slotId, runeSlotKeys } of Object.values(state.gear)) state.gear[slotId] = emptyGearSlot(slotId, runeSlotKeys);
  const asc = cls.ascendancies.find((a) => a.id === guide.ascendancyId);
  const tree = bundle.tree.version === '1_0' ? resolveLaunchClassTree(bundle.tree, cls.id, asc?.id) : bundle.tree;
  const guideNodes = guide.passives.filter((passive) => {
    const node = tree.nodes[passive.id];
    return node && (!node.asc || node.asc === asc?.name);
  });
  const sharedGuideNodeIds = guideNodes
    .filter((passive) => !passive.weaponSet)
    .map((passive) => passive.id);
  const allocatedNodeIds = [...new Set([
    cls.startNodeId,
    ...(asc?.startNodeId ? [asc.startNodeId] : []),
    ...sharedGuideNodeIds,
  ])];
  const variantOverrides = Object.fromEntries(guide.passives.flatMap((passive) => {
    if (!passive.variantParentId || !passive.variantEffectId || !allocatedNodeIds.includes(passive.variantParentId)) return [];
    const effectExists = tree.nodes[passive.variantParentId]?.choiceEffects
      ?.some((effect) => effect.id === passive.variantEffectId);
    return effectExists ? [[passive.variantParentId, passive.variantEffectId]] : [];
  }));
  return {
    ...state, buildName: guide.title, classId: cls.id, ascendancyId: asc?.id ?? '',
    ...(bundle.tree.version === '1_0' ? { treeVersion: '1_0', patchMode: '1.0' as const, rule10ZeroTreeCrit: true, rule10AllowDupSupports: false } : {}),
    level, skills, activeSkillSetupId: skills[0].id,
    allocatedNodeIds,
    weaponSetNodes: {
      set1: guideNodes.filter((passive) => passive.weaponSet === 1).map((passive) => passive.id),
      set2: guideNodes.filter((passive) => passive.weaponSet === 2).map((passive) => passive.id),
      set3: guideNodes.filter((passive) => passive.weaponSet === 3).map((passive) => passive.id),
    },
    variantOverrides,
    notes: [stage.title, guide.passives.map((p) => p.nameKo).join(' · '), guide.body].filter(Boolean).join('\n'),
  };
}

export function guideStageHasCalculableSkill(stage: GuideStage | undefined, bundle: LoadedPob2Bundle | null): boolean {
  if (!stage || !bundle) return false;
  const activeIds = new Set(bundle.gems.activeSkills.map((gem) => gem.id));
  const byItem = guideEffectsByItem(bundle.gems.guideGemIds);
  return stage.gems.some((gem) => gem.kind === 'active' && activeIds.has(byItem.get(gem.id) ?? gem.id));
}

const workstationSlots: Record<GearSlotId, string> = {
  weapon: 'Weapon1', offhand: 'Offhand1', helmet: 'Helm1', body_armour: 'BodyArmour1',
  gloves: 'Gloves1', boots: 'Boots1', amulet: 'Amulet1', ring_1: 'Ring1', ring_2: 'Ring2', belt: 'Belt1',
};

/** GGG's format stores gear as slot hints and has no machine-readable combat configuration. */
export function officialGuideFromWorkstation(state: Pob2BuildState, bundle: LoadedPob2Bundle) {
  const warnings: string[] = (state.formatDiagnostics?.inputLosses ?? [])
    .map((loss) => `원본 입력 손실: ${loss.reason}`);
  const tree = officialPassivesFromBuildState(state, bundle);
  if (tree.blocked) throw new Error(tree.warnings.join(' '));
  const skills: OfficialBuildSkill[] = [];
  for (const setup of state.skills.filter(s => s.enabled && s.activeGemEnabled !== false)) {
    const id = officialGemId(setup.activeSkillId, bundle.gems.guideGemIds);
    if (!id) { warnings.push(`공식 가이드 젬 ID 없음: ${setup.activeSkillId}`); continue; }
    const support_skills: string[] = [];
    for (const [index, support] of setup.supportIds.slice(0, setup.linkSockets - 1).entries()) {
      if (setup.disabledSupportIndices?.includes(index)) continue;
      if (!support) continue;
      const gem = officialGemId(support, bundle.gems.guideGemIds);
      if (gem) support_skills.push(gem);
      else warnings.push(`공식 가이드 연결 젬 ID 없음: ${support}`);
    }
    skills.push({ id, support_skills, additional_text: `${setup.nameKo} · 젬 레벨 ${setup.gemLevel} · 퀄리티 ${setup.quality}%` });
  }
  const inventory_slots: OfficialBuildInventorySlot[] = [];
  function addGear(gear: EquippedGearSlot, inventory_id: string) {
    if (isEmptyGearSlot(gear)) return;
    inventory_slots.push({ inventory_id, additional_text: buildPobItemText(gear) });
  }
  for (const [key, slot] of Object.entries(workstationSlots)) addGear(state.gear[key as GearSlotId], slot);
  for (const set of [2, 3] as const) {
    if (set === 2 ? !state.weaponSet2 : !hasThirdWeaponSet(state)) continue;
    const gear = gearInWeaponSet(state, set);
    addGear(gear.weapon, `Weapon${set}`);
    addGear(gear.offhand, `Offhand${set}`);
  }
  const guide: OfficialBuildGuide = {
    sourceFormat: 'ggg-v1', name: state.buildName || `${state.classId} 가이드`, class: state.classId,
    ascendancy: state.ascendancyId, author: 'Wraeclast Ledger', version: '1', level_intervals: [],
    description: [`${state.classId} · 레벨 ${state.level}`, state.notes,
      `계산 조건: 적 레벨 ${state.enemyLevel}, 저항 ${state.enemyResPct}%`,
      state.config && JSON.stringify(state.config), state.pobConfig && JSON.stringify(state.pobConfig),
    ].filter(Boolean).join('\n'),
    passives: tree.passives, skills, inventory_slots,
  };
  return { guide, warnings };
}
