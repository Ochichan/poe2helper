import recommendations from '../data/recommendedSupports.json';
import verifiedNames from '../data/guideGemNames.json';
import type { Pob2GemsData } from '../types/pob2';

const bySkill: Readonly<Record<string, readonly string[]>> = recommendations;
const names: Readonly<Record<string, string>> = verifiedNames;

const supportNames = new WeakMap<Pob2GemsData, Map<string, string>>();

/** Recommendations stay out of authored links, checklist progress, and exported builds. */
export function recommendedGuideSupports(activeId: string, linked: readonly string[], gems: Pob2GemsData): string[] {
  if (linked.length >= 5 || !Object.hasOwn(bySkill, activeId)) return [];
  let available = supportNames.get(gems);
  if (!available) {
    available = new Map(gems.supportGems.map(g => [g.id, names[g.name] ?? g.nameKo ?? g.name]));
    supportNames.set(gems, available);
  }
  const labels = available;
  return bySkill[activeId].filter(id => !linked.includes(id) && labels.has(id)).map(id => labels.get(id)!);
}
