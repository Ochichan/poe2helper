import type { EquippedGearSlot, Pob2SocketableItem, Pob2SocketableSlotRule } from '../types/pob2';

export interface Pob2SocketableCompatibility {
  compatible: boolean;
  status: 'compatible' | 'incompatible' | 'unverified';
  mods: string[];
  bondedMods: string[];
  rule: Pob2SocketableSlotRule | null;
  reason?: string;
}

const CLASS_ALIASES: Record<string, string> = {
  warstaff: 'quarterstaff',
  traptool: 'trap',
  towershield: 'tower shield',
  crestshield: 'crest shield',
};

function normalized(value: string): string {
  const key = value.trim().toLowerCase()
    .replace(/\b(staves)\b/g, 'staff')
    .replace(/\b(maces|swords|wands|bows|crossbows|daggers|spears|sceptres|quarterstaves|talismans|helmets|gloves|boots|rings|amulets|belts)\b/g,
      (word) => ({
        maces: 'mace', swords: 'sword', wands: 'wand', bows: 'bow', crossbows: 'crossbow',
        daggers: 'dagger', spears: 'spear', sceptres: 'sceptre', quarterstaves: 'quarterstaff',
        talismans: 'talisman', helmets: 'helmet', gloves: 'gloves', boots: 'boots', rings: 'ring',
        amulets: 'amulet', belts: 'belt',
      })[word] ?? word)
    .replace(/\s+/g, ' ');
  return CLASS_ALIASES[key] ?? key;
}

function inferredItemClass(slot: EquippedGearSlot): string | undefined {
  if (slot.itemClass) return slot.itemClass;
  const base = slot.baseType.toLowerCase();
  const classes: Array<[RegExp, string]> = [
    [/(?:two hand mace|양손 철퇴)/, 'Two Hand Mace'],
    [/(?:one hand mace|한손 철퇴)/, 'One Hand Mace'],
    [/(?:two hand sword|양손 검)/, 'Two Hand Sword'],
    [/(?:one hand sword|한손 검)/, 'One Hand Sword'],
    [/(?:quarterstaff|warstaff|육척봉)/, 'Warstaff'],
    [/(?:wand|마법봉)/, 'Wand'],
    [/(?:sceptre|셉터)/, 'Sceptre'],
    [/(?:staff|지팡이)/, 'Staff'],
    [/(?:crossbow|석궁)/, 'Crossbow'],
    [/(?:bow|활)/, 'Bow'],
    [/(?:spear|창)/, 'Spear'],
    [/(?:dagger|단검)/, 'Dagger'],
    [/(?:focus|집중구)/, 'Focus'],
    [/(?:buckler|버클러)/, 'Buckler'],
    [/(?:targe|타지)/, 'Targe'],
    [/(?:tower shield|타워 실드|대형 방패)/, 'TowerShield'],
  ];
  return classes.find(([pattern]) => pattern.test(base))?.[1];
}

function ruleMatches(rule: Pob2SocketableSlotRule, slot: EquippedGearSlot): boolean {
  const slotKeys = new Set(slot.runeSlotKeys.map(normalized));
  const sourceGroup = ({
    All: 'all equipment',
    Armour: 'armour',
    'Caster Weapon': 'caster',
    'Martial Weapon': 'martial weapon',
    'Martial Or Caster Weapon': 'weapon',
    'Martial Weapon Wand or Staff': 'martial weapon',
  } as Record<string, string>)[rule.category];
  if (sourceGroup === 'all equipment' || (sourceGroup && slotKeys.has(sourceGroup))) return true;
  const inferredClass = inferredItemClass(slot);
  if (inferredClass) {
    const itemClass = normalized(inferredClass);
    if (rule.itemClasses.length) return rule.itemClasses.some((value) => normalized(value) === itemClass);
  } else if (rule.itemClasses.length) {
    return rule.itemClasses.some((value) => slotKeys.has(normalized(value)));
  }
  const key = normalized(rule.key);
  return key === 'all equipment' || slotKeys.has(key);
}

function legacyRule(item: Pob2SocketableItem, slot: EquippedGearSlot): Pob2SocketableSlotRule | null {
  for (const key of slot.runeSlotKeys) {
    const mods = item.slots[key];
    if (mods?.length) return { key, category: key, itemClasses: [], targets: [], mods };
  }
  return null;
}

export function getSocketableCompatibility(
  item: Pob2SocketableItem,
  slot: EquippedGearSlot,
): Pob2SocketableCompatibility {
  const rules = item.slotRules ?? [];
  const context = slot.socketContext ?? 'normal';
  const matches = rules.filter((candidate) => ruleMatches(candidate, slot));
  const rule = (context === 'bonded'
    ? matches.find((candidate) => candidate.bondedMods?.length)
    : matches.find((candidate) => candidate.mods.length))
    ?? matches[0]
    ?? (rules.length ? null : legacyRule(item, slot));
  if (slot.rarity === 'unique' && item.gates && !item.gates.uniqueItems) {
    return { compatible: false, status: 'incompatible', mods: [], bondedMods: [], rule, reason: 'not permitted in Unique items' };
  }
  if (slot.corruptedSanctified && item.gates && !item.gates.corruptedSanctified) {
    return { compatible: false, status: 'incompatible', mods: [], bondedMods: [], rule, reason: 'not permitted in corrupted Sanctified items' };
  }
  if (context === 'jewellery') {
    const permitted = item.gates?.jewellery === true;
    return {
      compatible: false, status: permitted ? 'unverified' : 'incompatible', mods: [], bondedMods: [], rule,
      reason: permitted ? 'jewellery socket effect selection is not verified' : 'not permitted in jewellery',
    };
  }
  if (context === 'chakra') {
    const permitted = item.gates?.chakraSlots === true;
    return {
      compatible: false, status: permitted ? 'unverified' : 'incompatible', mods: [], bondedMods: [], rule,
      reason: permitted ? 'Chakra socket effect selection is not verified' : 'not permitted in Chakra sockets',
    };
  }
  if (context === 'bonded') {
    const bondedMods = rule?.bondedMods ?? [];
    return {
      compatible: false, status: bondedMods.length ? 'unverified' : 'incompatible', mods: [], bondedMods, rule,
      reason: bondedMods.length ? 'Bonded socket effects are source-visible but not numerically verified' : 'no Bonded effect for this item class',
    };
  }
  if (!rule || rule.mods.length === 0) {
    return { compatible: false, status: 'incompatible', mods: [], bondedMods: rule?.bondedMods ?? [], rule, reason: 'no normal effect for this item class' };
  }
  return { compatible: true, status: 'compatible', mods: rule.mods, bondedMods: rule.bondedMods ?? [], rule };
}

export function getSocketableModsForGearSlot(item: Pob2SocketableItem, slot: EquippedGearSlot): string[] {
  return getSocketableCompatibility(item, slot).mods;
}

export function isSocketableCompatibleWithSlot(item: Pob2SocketableItem, slot: EquippedGearSlot): boolean {
  return getSocketableCompatibility(item, slot).compatible;
}

export function isSocketableLimitCompatible(
  item: Pob2SocketableItem,
  equippedIds: readonly string[],
  catalogue: readonly Pob2SocketableItem[],
  replacingId?: string,
): boolean {
  if (!item.limitId || !item.limitCount || item.limitCount < 1) return true;
  const byId = new Map(catalogue.map((entry) => [entry.id, entry]));
  let skippedReplacement = false;
  let count = 0;
  for (const id of equippedIds) {
    if (!skippedReplacement && replacingId && id === replacingId) {
      skippedReplacement = true;
      continue;
    }
    if (byId.get(id)?.limitId === item.limitId) count++;
  }
  return count < item.limitCount;
}
