import source from './officialLaunchBaseTypes.json';
import clientNames from './launchGemNames.json';

export type OfficialLaunchGemKind = 'skill' | 'support';

export interface OfficialLaunchGem {
  id: string;
  name: string;
  literal: string;
  kind: OfficialLaunchGemKind;
  nameEn: string;
  nameKo: string;
}

interface SourceEntry {
  id: string;
  name: string;
  literal: string;
  status: string;
}

interface SourceCategory {
  section: string;
  category: string;
  entries: SourceEntry[];
}

const names: Record<string, { en: string; ko: string }> = clientNames;
const categories = (source as { categories: SourceCategory[] }).categories;

function exactNewGems(category: 'Skill Gems' | 'Support Gems', kind: OfficialLaunchGemKind): OfficialLaunchGem[] {
  const group = categories.find((candidate) =>
    candidate.section === 'Build Guide Information' && candidate.category === category,
  );
  if (!group) throw new Error(`Official launch data is missing the exact GGG category: ${category}`);
  return group.entries.filter((entry) => entry.status === 'new').map((entry) => ({
    id: entry.id,
    name: entry.name,
    nameEn: names[entry.id].en,
    nameKo: names[entry.id].ko,
    literal: entry.literal,
    kind,
  }));
}

export const OFFICIAL_LAUNCH_SKILL_GEMS = exactNewGems('Skill Gems', 'skill');
export const OFFICIAL_LAUNCH_SUPPORT_GEMS = exactNewGems('Support Gems', 'support');
export const OFFICIAL_LAUNCH_GEMS = [...OFFICIAL_LAUNCH_SKILL_GEMS, ...OFFICIAL_LAUNCH_SUPPORT_GEMS];

export const OFFICIAL_LAUNCH_GEM_BY_ID: ReadonlyMap<string, OfficialLaunchGem> = new Map(
  OFFICIAL_LAUNCH_GEMS.map((gem) => [gem.id, gem]),
);
