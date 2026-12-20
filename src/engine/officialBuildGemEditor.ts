import type { OfficialBuildGuide, OfficialBuildSkill } from '../data/buildData';
import { OFFICIAL_LAUNCH_GEM_BY_ID } from '../data/officialLaunchGemCatalog';

export function appendOfficialLaunchGem(
  guide: OfficialBuildGuide,
  gemId: string,
  targetSkillIndex?: number,
): OfficialBuildGuide | null {
  const gem = OFFICIAL_LAUNCH_GEM_BY_ID.get(gemId);
  if (!gem) return null;
  const skills = [...(guide.skills ?? [])];

  if (gem.kind === 'skill') {
    skills.push({ id: gem.id });
    return { ...guide, skills };
  }

  if (targetSkillIndex === undefined || targetSkillIndex < 0 || targetSkillIndex >= skills.length) return null;
  const current = skills[targetSkillIndex];
  const target: OfficialBuildSkill = typeof current === 'string' ? { id: current } : current;
  skills[targetSkillIndex] = {
    ...target,
    support_skills: [...(target.support_skills ?? []), gem.id],
  };
  return { ...guide, skills };
}
