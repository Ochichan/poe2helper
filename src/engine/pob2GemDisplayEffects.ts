import data from '../data/pob2GemDisplay.json';

const byKey = new Map<string, readonly number[]>();
for (const { positions, keys } of data.layouts) {
  for (const key of keys) byKey.set(key, positions);
}

/** Stable positions in PoB2's grantedEffectList, in sidebar order. */
export function pob2GemDisplayEffects(attrs: Readonly<Record<string, string>>): readonly number[] {
  if (attrs.enabled !== undefined && attrs.enabled !== 'true') return [];
  let positions;
  if (attrs.gemId) {
    const gameKey = 'g:' + attrs.gemId;
    positions = byKey.get(gameKey + '#' + attrs.variantId) ?? byKey.get(gameKey);
  } else if (attrs.skillId) {
    positions = byKey.get('s:' + attrs.skillId);
  }
  if (!positions && attrs.nameSpec) positions = byKey.get('n:' + attrs.nameSpec.toLowerCase());
  return (positions ?? []).filter(position => {
    if (position > 0) return true;
    const toggle = attrs['enableGlobal' + Math.abs(position)];
    return toggle === undefined ? position === -1 : toggle === 'true';
  }).map(Math.abs);
}
