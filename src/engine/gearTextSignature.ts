import type { EquippedGearSlot, Pob2FlaskSlot, Pob2CharmSlot } from '../types/pob2';

export type SignedText = Pick<EquippedGearSlot, 'nameKo' | 'baseType' | 'modLines'> & Partial<EquippedGearSlot> &
  Partial<Pob2FlaskSlot> &
  Partial<Pob2CharmSlot>;

/** Fields that change the text the exporter would write. Flags such as `enabled` are not part of it. */
const SIGNED_FIELDS = [
  'nameKo',
  'baseType',
  'itemLevel',
  'physMin',
  'physMax',
  'eleMin',
  'eleMax',
  'attacksPerSec',
  'weaponCritPct',
  'armour',
  'evasion',
  'energyShield',
  'runicWard',
  'spirit',
  'maxSockets',
  'socketedIds',
  'kind',
  'recoveryAmount',
  'chargesMax',
  'triggerKo',
  'modLines',
] as const;

function hashText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function gearTextSignature(slot: SignedText): string {
  const source = slot as unknown as Record<string, unknown>;
  const parts = SIGNED_FIELDS.map((key) => source[key] ?? null);
  return `v1:${hashText(JSON.stringify(parts))}`;
}
