import nativeGemIds from '../data/pob2CodecGemIds10.json';

const itemKey = (id: string) => id.replace('/Gems/', '/Gem/');

// GGG's guide catalogue and PoB2's pinned gem data use different historical
// item paths for CoC. Treat both as the same exact identity before considering
// display names, which are not unique enough to safely choose a granted effect.
const ITEM_ALIASES = new Map<string, string>([
  [itemKey('Metadata/Items/Gems/SkillGemCastOnCritical'), itemKey('Metadata/Items/Gems/SkillGemCastOnCriticalStrike')],
]);

const canonicalItemKey = (id: string) => ITEM_ALIASES.get(itemKey(id)) ?? itemKey(id);
const nativePrimaryByItem = new Map(Object.entries(nativeGemIds)
  .map(([effect, item]) => [canonicalItemKey(item), effect]));

/** Primary GrantedEffectId from the release client export, including GGG's two path spellings. */
export function primaryEffectForGuideItem(itemId: string): string | undefined {
  return nativePrimaryByItem.get(canonicalItemKey(itemId));
}

/** GGG guide item IDs and PoB XML game IDs can differ, particularly for support gems. */
export function guideEffectsByItem(guideIds: Readonly<Record<string, string>> = {}): Map<string, string> {
  const grouped = new Map<string, Set<string>>();
  for (const [effect, item] of Object.entries(guideIds)) {
    const key = canonicalItemKey(item);
    const effects = grouped.get(key) ?? new Set<string>();
    effects.add(effect);
    grouped.set(key, effects);
  }
  const result = new Map<string, string>();
  for (const [key, effects] of grouped) {
    const native = primaryEffectForGuideItem(key);
    const effect = native && effects.has(native) ? native : effects.size === 1 ? [...effects][0] : undefined;
    if (effect) {
      result.set(key, effect);
      result.set(key.replace('/Gem/', '/Gems/'), effect);
      for (const [alias, canonical] of ITEM_ALIASES) {
        if (canonical !== key) continue;
        result.set(alias, effect);
        result.set(alias.replace('/Gem/', '/Gems/'), effect);
      }
    }
  }
  return result;
}
