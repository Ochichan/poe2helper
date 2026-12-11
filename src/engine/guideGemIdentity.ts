import nativeGemIds from '../data/pob2CodecGemIds10.json';

const itemKey = (id: string) => id.replace('/Gems/', '/Gem/');
const nativePrimaryByItem = new Map(Object.entries(nativeGemIds).map(([effect, item]) => [itemKey(item), effect]));

/** Primary GrantedEffectId from the release client export, including GGG's two path spellings. */
export function primaryEffectForGuideItem(itemId: string): string | undefined {
  return nativePrimaryByItem.get(itemKey(itemId));
}

/** GGG guide item IDs and PoB XML game IDs can differ, particularly for support gems. */
export function guideEffectsByItem(guideIds: Readonly<Record<string, string>> = {}): Map<string, string> {
  const grouped = new Map<string, Set<string>>();
  for (const [effect, item] of Object.entries(guideIds)) {
    const key = itemKey(item);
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
    }
  }
  return result;
}
