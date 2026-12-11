import verifiedGemNames from '../data/guideGemNames.json';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { CraftBase, CraftDb, CraftMod } from '../types/craftDb';
import { officialTradeSearchUrl } from './tradeEngine';

export const CRAFT_KINDS = {
  base: '베이스', mod: '옵션', essence: '에센스', unique: '고유 장비', gem: '스킬·보조 젬', rune: '룬·소켓 장착물', special: '전용 옵션',
};
export type CraftKind = keyof typeof CRAFT_KINDS;

export interface CatalogEntry {
  id: string;
  kind: CraftKind;
  nameEn: string;
  nameKo: string | null;
  detail: string;
  keywords: string;
}

export function craftCatalog(db: CraftDb, bundle: LoadedPob2Bundle | null): CatalogEntry[] {
  const entries: CatalogEntry[] = [];
  function add(kind: CraftKind, id: string, nameEn: string, nameKo: string | null, detail: string) {
    entries.push({ kind, id, nameEn, nameKo, detail, keywords: [id, nameEn, nameKo, detail].join(' ').toLowerCase() });
  }
  for (const b of db.bases.filter(b => !b.hidden)) {
    const stats = Object.entries({ ...b.weapon, ...b.armour }).map(([name, value]) => name + ' ' + value);
    const requirements = Object.entries(b.requirements).map(([name, value]) => name + ' ' + value);
    add('base', b.id, b.nameEn, b.nameKo, [
      b.slot, '드롭 레벨 · ' + (b.dropLevel ?? '미확인'), b.implicit, requirements.length ? '장착 요구 · ' + requirements.join(' / ') : '',
      stats.join(' / '), b.tags.join(' · '),
    ].filter(Boolean).join('\n'));
  }
  for (const m of db.mods) {
    const ko = m.stats.map(s => s.textKo).filter(Boolean).join(' / ');
    add('mod', m.id, m.lines.join(' / '), ko || null, [m.affix, m.group, m.type, 'iLv ' + m.level, ...m.modTags].join(' · '));
  }
  const specialNames: Record<string, string> = { Jewel: '주얼', Flask: '플라스크', Charm: '호신부', Waystone: '경로석' };
  for (const m of db.specialMods ?? []) {
    const side = m.type === 'Prefix' ? '접두' : '접미';
    add('special', m.id, m.lines.join(' / '), m.stats.map(s => s.textKo).filter(Boolean).join(' / ') || null,
      [specialNames[m.slot], side, 'iLv ' + m.level, m.group, ...m.modTags].join(' · '));
  }
  const modText = new Map([...db.mods, ...db.essenceOnlyMods].map(mod => [mod.id, mod.lines.join(' / ')]));
  for (const e of db.essences) {
    add('essence', e.id, e.nameEn, e.nameKo,
      Object.entries(e.mods).map(([slot, id]) => slot + ' · ' + (modText.get(id) ?? id + ' (효과 미확인)')).join('\n'));
  }
  for (const u of db.uniques) add('unique', u.id, u.nameEn, u.nameKo, u.rawText);
  if (bundle) {
    const names: Readonly<Record<string, string>> = verifiedGemNames;
    for (const g of [...bundle.gems.activeSkills, ...bundle.gems.supportGems]) {
      add('gem', g.id, g.name, names[g.name] ?? g.nameKo, [g.tagString, 'desc' in g ? g.desc : '보조 젬'].filter(Boolean).join('\n'));
    }
    for (const r of bundle.socketables.socketables) {
      const effects = Object.entries(r.slots).map(([slot, lines]) => slot + ': ' + lines.join(' / '));
      add('rune', r.id, r.name, r.nameKo, [r.kind, ...effects].join('\n'));
    }
  }
  return entries;
}

export function searchCraftCatalog(entries: CatalogEntry[], query: string, kind?: CraftKind): CatalogEntry[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return entries.filter(e => (!kind || e.kind === kind) && words.every(word => e.keywords.includes(word)));
}

// /api/trade2/data/filters provides language-independent category keys.
const tradeCategories: Record<string, string> = {
  Wand: 'weapon.wand', Staff: 'weapon.staff', Sceptre: 'weapon.sceptre', Claw: 'weapon.claw',
  Dagger: 'weapon.dagger', Spear: 'weapon.spear', Flail: 'weapon.flail', Talisman: 'weapon.talisman',
  Bow: 'weapon.bow', Crossbow: 'weapon.crossbow', 'One Hand Sword': 'weapon.onesword',
  'Two Hand Sword': 'weapon.twosword', 'One Hand Axe': 'weapon.oneaxe', 'Two Hand Axe': 'weapon.twoaxe',
  'One Hand Mace': 'weapon.onemace', 'Two Hand Mace': 'weapon.twomace', Shield: 'armour.shield',
  Focus: 'armour.focus', Quiver: 'armour.quiver', Helmet: 'armour.helmet', 'Body Armour': 'armour.chest',
  Gloves: 'armour.gloves', Boots: 'armour.boots', Ring: 'accessory.ring', Amulet: 'accessory.amulet',
  Belt: 'accessory.belt', Jewel: 'jewel', Flask: 'flask', Charm: 'flask.charm', Waystone: 'map.waystone',
};

/** Korean listings without a known Korean base name use the locale-independent item category. */
export function craftTradeUrl(league: string, base: CraftBase, mods: CraftMod[], korean: boolean): string {
  const ids = new Set(mods.flatMap(m => m.stats.map(s => 'explicit.stat_' + s.tradeHash)));
  let category = tradeCategories[base.slot];
  if (base.tags.includes('buckler')) category = 'armour.buckler';
  if (base.subType === 'Warstaff') category = 'weapon.warstaff';
  const type = korean && category ? base.nameKo : base.nameEn;
  return officialTradeSearchUrl(league, {
    query: { status: { option: 'online' }, ...(type ? { type } : {}),
      ...(category ? { filters: { type_filters: { filters: { category: { option: category } } } } } : {}),
      stats: [{ type: 'and', filters: [...ids].map(id => ({ id, disabled: false })) }],
    },
    sort: { price: 'asc' },
  }, korean);
}
