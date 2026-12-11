type DamageRange = { min: number; max: number };

const damageLabels = new Map([
  ['physical damage', 'Physical Damage'], ['물리 피해', 'Physical Damage'],
  ['elemental damage', 'Elemental Damage'], ['원소 피해', 'Elemental Damage'],
  ['fire damage', 'Fire Damage'], ['화염 피해', 'Fire Damage'],
  ['cold damage', 'Cold Damage'], ['냉기 피해', 'Cold Damage'],
  ['lightning damage', 'Lightning Damage'], ['번개 피해', 'Lightning Damage'],
]);

export function weaponDamageLabel(line: string): string | undefined {
  const colon = line.indexOf(':');
  return colon < 0 ? undefined : damageLabels.get(line.slice(0, colon).trim().toLowerCase());
}

function sumRanges(parts: DamageRange[]): DamageRange | undefined {
  if (!parts.length) return;
  let min = 0;
  let max = 0;
  for (const part of parts) {
    min += part.min;
    max += part.max;
  }
  return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : undefined;
}

export function readWeaponDamageProperties(lines: readonly string[]) {
  const ranges = new Map<string, DamageRange>();
  for (const line of lines) {
    const label = weaponDamageLabel(line);
    if (!label) continue;
    const value = line.slice(line.indexOf(':') + 1);
    const matches = [...value.matchAll(/(\d+(?:\.\d+)?)\s*[-~–]\s*(\d+(?:\.\d+)?)/g)];
    const range = sumRanges(matches.map(([, min, max]) => ({ min: Number(min), max: Number(max) })));
    if (range) ranges.set(label, range);
  }

  // A combined property already includes the individual elements.
  const parts = ['Fire Damage', 'Cold Damage', 'Lightning Damage']
    .map(label => ranges.get(label))
    .filter((range): range is DamageRange => range !== undefined);
  const elemental = ranges.get('Elemental Damage') ?? sumRanges(parts);
  return { physical: ranges.get('Physical Damage'), elemental };
}
