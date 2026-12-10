import { officialAscendancyId } from './buildCalcEngine';
import { INITIAL_OFFICIAL_BUILD_GUIDE, type OfficialBuildGuide } from '../data/buildData';
import officialGemIds from '../data/officialGemIds.json';
import { createAppStartupPob2State } from '../data/pob2Defaults';
import type { GuideStage, ImportedGuide } from './guideImportEngine';
import { getOfficialPassiveIdForNode } from './buildTreeExtras';
import { emptyGearSlot } from './pobItemText';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { SkillLinkSetup } from '../types/pob2';

const weaponSlots = ['Weapon', 'Offhand', 'Quiver', 'Shield'];
const jewellerySlots = ['Ring', 'Amulet', 'Belt'];
const inventoryIds: Record<string, string> = {
  Weapon: 'Weapon1', Offhand: 'Offhand1', Quiver: 'Offhand1', Shield: 'Offhand1',
  Helmet: 'Helm1', 'Body Armour': 'BodyArmour1', Gloves: 'Gloves1', Boots: 'Boots1',
  Ring: 'Ring1', Amulet: 'Amulet1', Belt: 'Belt1',
};
const gemIds: Readonly<Record<string, string>> = officialGemIds;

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

export function officialGuideFromImport(guide: ImportedGuide, classId: string, translation: string): OfficialBuildGuide {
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
    .filter((gem) => gem.kind === 'active' && gemIds[gem.id])
    .map((gem) => ({
      id: gemIds[gem.id],
      level_interval: [interval.min_level, interval.max_level] as [number, number],
      additional_text: [stage.title, gem.nameKo].filter(Boolean).join(' · '),
      support_skills: stage.gems
        .filter((support) => support.kind === 'support' && support.linkedTo === gem.id && gemIds[support.id])
        .map((support) => ({
          id: gemIds[support.id],
          level_interval: [interval.min_level, interval.max_level] as [number, number],
          additional_text: support.nameKo,
        })),
    }))));
  const inventory_slots = guide.options.flatMap((option) => {
    const inventory_id = inventoryIds[option.slot];
    if (!inventory_id) return [];
    const range = option.stageId ? stageRanges.get(option.stageId) : undefined;
    if (option.stageId && !range) return [];
    return [{
      inventory_id,
      ...(range ? { level_interval: range } : {}),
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
    passives: guide.passives.map((passive) => getOfficialPassiveIdForNode(passive.id)).filter((id): id is string => Boolean(id)),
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
  const cls = bundle.tree.classes.find((c) => c.id === classId);
  const stage = guide.stages.find((s) => s.id === stageId);
  if (!cls || !stage) return null;
  const skills: SkillLinkSetup[] = stage.gems.filter((g) => g.kind === 'active').map((g) => {
    const supportIds = stage.gems.filter((s) => s.kind === 'support' && s.linkedTo === g.id)
      .map((s) => s.id).slice(0, 5);
    return {
      id: g.key, nameKo: g.nameKo, activeSkillId: g.id, gemLevel: 1, quality: 0, supportIds,
      supportLevels: supportIds.map(() => 1),
      linkSockets: Math.max(2, supportIds.length + 1) as SkillLinkSetup['linkSockets'], enabled: true,
    };
  });
  if (!skills.length) return null;
  const state = createAppStartupPob2State();
  for (const { slotId, runeSlotKeys } of Object.values(state.gear)) state.gear[slotId] = emptyGearSlot(slotId, runeSlotKeys);
  const asc = cls.ascendancies.find((a) => a.id === guide.ascendancyId);
  const maxLevel = isLevel(stage.maxLevel) ? stage.maxLevel : 100;
  const fromLevel = Number.isFinite(stage.minLevel) ? Math.trunc(stage.minLevel!) : 1;
  const level = Math.max(1, Math.min(maxLevel, fromLevel));
  return {
    ...state, buildName: guide.title, classId: cls.id, ascendancyId: asc?.id ?? '',
    level, skills, activeSkillSetupId: skills[0].id,
    allocatedNodeIds: [cls.startNodeId, ...(asc?.startNodeId ? [asc.startNodeId] : [])],
    notes: [stage.title, guide.passives.map((p) => p.nameKo).join(' · '), guide.body].filter(Boolean).join('\n'),
  };
}
