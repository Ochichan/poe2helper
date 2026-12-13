import recommendations from '../data/recommendedSupports.json';
import releaseRecommendations from '../data/guideSupports10.json';
import verifiedNames from '../data/guideGemNames.json';
import type { Pob2GemsData } from '../types/pob2';

const bySkill: Readonly<Record<string, readonly string[]>> = recommendations;
const byGem: Readonly<Record<string, readonly string[]>> = releaseRecommendations;
const names: Readonly<Record<string, string>> = verifiedNames;

const supportNames = new WeakMap<Pob2GemsData, Map<string, string>>();

/** Recommendations stay out of authored links, checklist progress, and exported builds. */
export function recommendedGuideSupports(activeId: string, linked: readonly string[], gems: Pob2GemsData): string[] {
  if (linked.length >= 5) return [];
  const release = gems.version === '1_0';
  const index = release ? byGem : bySkill;
  const key = release ? gems.guideGemIds?.[activeId] : activeId;
  if (!key || !Object.hasOwn(index, key)) return [];
  let available = supportNames.get(gems);
  if (!available) {
    available = new Map(gems.supportGems.map(g => [g.id, release ? g.nameKo || g.name : names[g.name] ?? g.nameKo ?? g.name]));
    supportNames.set(gems, available);
  }
  const labels = available;
  return index[key].filter(id => !linked.includes(id) && labels.has(id)).map(id => labels.get(id)!);
}
