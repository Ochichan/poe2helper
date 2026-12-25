import verifiedGemNames from '../data/guideGemNames.json';
import launchUniqueNames from '../data/launchUniqueNames.json';
import releaseCatalog from '../data/poe2ReleaseCatalog.json';
import bloodforgedSuffixes from '../data/bloodforgedSuffixes.json';
import references from '../data/launchReferences.json';
import { CAMPAIGN_ZONE_GUIDES } from '../data/campaignZoneGuide';
import { POE2_UNIQUE_ITEMS } from '../data/poe2ItemCatalog';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { CraftBase, CraftDb, CraftMod } from '../types/craftDb';
import { officialTradeSearchUrl } from './tradeEngine';

export const CRAFT_KINDS = {
  base: '베이스', mod: '옵션', essence: '에센스', unique: '고유 장비', gem: '스킬·보조 젬', rune: '룬·소켓 장착물', special: '전용 옵션',
  coin: '암살자 코인', area: '구역', boss: '보스',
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

export const RELEASE_CATALOG_SOURCE = releaseCatalog.source;
const uniqueNamesByEnglish = new Map(Object.entries(launchUniqueNames));
const legacyUniqueAliasByEnglish = new Map(POE2_UNIQUE_ITEMS.map((item) => [item.nameEn, item.nameKo]));

export function craftCatalog(db: CraftDb, bundle: LoadedPob2Bundle | null): CatalogEntry[] {
  const entries: CatalogEntry[] = [];
  function add(kind: CraftKind, id: string, nameEn: string, nameKo: string | null, detail: string, alias?: string | null) {
    const terms = [id, nameEn, nameKo, detail];
    if (alias && alias !== nameKo) terms.push(alias);
    entries.push({ kind, id, nameEn, nameKo, detail, keywords: terms.join(' ').toLowerCase() });
  }
  for (const b of db.bases.filter(b => !b.hidden)) {
    const stats = Object.entries({ ...b.weapon, ...b.armour }).map(([name, value]) => name + ' ' + value);
    const requirements = Object.entries(b.requirements).map(([name, value]) => name + ' ' + value);
    add('base', b.id, b.nameEn, b.nameKo, [
      b.itemClass ?? b.slot, b.dataVersion ? `게임 데이터 · ${b.dataVersion}` : '',
      b.poolModIds ? `mods_by_base 확정 후보 · ${b.poolModIds.length}개` : '',
      b.probabilityModel === 'unavailable'
        ? '결과 가중치 · 미공개'
        : b.probabilityModel === 'pob2-level-model'
          ? '1.0 mods_by_base 확정 풀 · PoB2 레벨 감쇠 가중치 모델 (서버 실가중치 미공개 — 전략 비교용)'
          : '',
      '드롭 레벨 · ' + (b.dropLevel ?? '미확인'), b.implicit, requirements.length ? '장착 요구 · ' + requirements.join(' / ') : '',
      stats.join(' / '), b.tags.join(' · '),
    ].filter(Boolean).join('\n'));
  }
  const representedBaseIds = new Set(db.bases.map(base => base.id));
  for (const base of releaseCatalog.bases) {
    if (representedBaseIds.has(base.id)) continue;
    add('base', base.id, base.nameEn, null, [
      base.itemClass, '드롭 레벨 · ' + base.dropLevel, base.tags.join(' · '),
      `${releaseCatalog.source.gameVersion} 출시 카탈로그 전용 · 옵션 풀과 제작 시뮬레이션은 아직 지원하지 않음`,
    ].join('\n'));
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
  for (const mod of bloodforgedSuffixes.rows) {
    add('special', mod.id, mod.text ?? mod.id, null, [
      `${bloodforgedSuffixes.gameVersion} 혈흔 전용 접미 후보`, `요구 레벨 · ${mod.level}`,
      mod.factionTags.join(' · '), mod.spawnWeights.map(weight => `${weight.tag}=${weight.weight}`).join(' · '),
      '후보 태그이며 실제 등장 확률은 공개 데이터로 산정할 수 없음',
    ].join('\n'));
  }
  for (const coin of references.coins) {
    const side = coin.side === 'Prefix' ? '접두' : '접미';
    add('coin', coin.id, coin.text, coin.ko, [
      `암살자 코인 · ${side} · 요구 레벨 ${coin.level}`,
      `${references.gameVersion} · 옵션 조회 전용`, coin.id,
    ].join('\n'));
  }
  for (const area of references.areas) {
    add('area', area.id, area.name, null, [
      area.goalKo && `목표 · ${area.goalKo}`,
      area.bosses.length && `보스 · ${area.bosses.join(' / ')}`,
      `${references.gameVersion} 엔드게임 구역 · ${area.id}`,
    ].filter(Boolean).join('\n'), area.goal);
    area.bosses.forEach((boss, index) => add('boss', `boss:${area.id}:${index}`, boss, null, [
      `출현 구역 · ${area.name}`, `${references.gameVersion} 엔드게임 구역 원본`,
      '공격·피해 유형 · 원본 자료에 없음 (생성하지 않음)',
    ].join('\n')));
  }
  for (const zone of CAMPAIGN_ZONE_GUIDES) {
    add('area', `campaign:${zone.id}`, zone.zoneEn, zone.zoneKo, [
      `${zone.act}막 캠페인 구역`, zone.route,
      zone.boss ? `보스 위험 조건 · ${zone.boss}` : '보스 공격 자료 · 원본에 없음',
      zone.resistance ? `권장 저항 · ${zone.resistance}` : '',
      zone.quest ? `퀘스트 · ${zone.quest}` : '',
      zone.sourceUrl ? `원본 범위 · ${zone.sourceUrl}` : '원본 범위 · 미확인',
    ].filter(Boolean).join('\n'));
  }
  const modText = new Map([...db.mods, ...db.essenceOnlyMods].map(mod => [mod.id, mod.lines.join(' / ')]));
  for (const e of db.essences) {
    add('essence', e.id, e.nameEn, e.nameKo,
      Object.entries(e.mods).map(([slot, id]) => slot + ' · ' + (modText.get(id) ?? id + ' (효과 미확인)')).join('\n'));
  }
  for (const u of db.uniques) {
    const nameKo = uniqueNamesByEnglish.get(u.nameEn) ?? u.nameKo;
    const legacyAlias = legacyUniqueAliasByEnglish.get(u.nameEn);
    const alias = [u.nameKo, legacyAlias].filter((v): v is string => Boolean(v && v !== nameKo)).join(' ') || null;
    add('unique', u.id, u.nameEn, nameKo, u.rawText, alias);
  }
  const representedUniqueNames = new Set(db.uniques.map(unique => unique.nameEn));
  for (const unique of releaseCatalog.uniques) {
    if (representedUniqueNames.has(unique.nameEn)) continue;
    add('unique', unique.id, unique.nameEn, uniqueNamesByEnglish.get(unique.nameEn) ?? null,
      [unique.itemClass, unique.origin ? '기원 · ' + unique.origin : '',
        `${releaseCatalog.source.gameVersion} 출시 카탈로그 전용 · 고유 옵션 텍스트는 미포함`].filter(Boolean).join('\n'));
  }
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
export const tradeCategories: Record<string, string> = {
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
  const ids = new Set(
    mods.flatMap((m) => m.stats.filter((s) => Boolean(s.tradeHash)).map((s) => 'explicit.stat_' + s.tradeHash)),
  );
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
