import launchNames from '../data/launchUniqueNames.json';
import { POE2_ITEM_BASES, POE2_UNIQUE_ITEMS } from '../data/poe2ItemCatalog';
import type { CraftBase } from '../types/craftDb';
import { hasHangul, resolveUniqueForPob } from './pobKoToEn';

export function normalizedName(value: string | undefined): string {
  return (value ?? '').trim().toLocaleLowerCase('en-US');
}

const koreanNames = new Map(Object.entries(launchNames));
const englishNames = new Map<string, string>();
for (const item of POE2_UNIQUE_ITEMS) {
  for (const alias of [item.nameEn, item.nameKo, `${item.nameKo} (${item.nameEn})`]) {
    englishNames.set(normalizedName(alias), item.nameEn);
  }
  if (!koreanNames.has(item.nameEn)) koreanNames.set(item.nameEn, item.nameKo);
}
for (const [en, ko] of koreanNames) {
  englishNames.set(normalizedName(ko), en);
  englishNames.set(normalizedName(en), en);
}

export function canonicalMarketUniqueName(value: string): string {
  return englishNames.get(normalizedName(value)) ?? resolveUniqueForPob(value) ?? value.trim();
}

export function localizedUniqueName(value: string, korean: boolean): string | undefined {
  if (!value.trim() || value === '미확인 아이템') return undefined;
  const english = canonicalMarketUniqueName(value);
  const name = korean ? koreanNames.get(english) ?? value : english;
  return hasHangul(name) === korean ? name : undefined;
}

export type ShopBases = readonly Pick<CraftBase, 'nameKo' | 'nameEn'>[];

const emptyBases: ShopBases = [];
// A newly loaded league/patch catalog gets a new array. Keep the first translated row for
// each spelling, matching the previous find() result even for duplicate base names.
const catalogs = new WeakMap<ShopBases, { en: Map<string, ShopBases[number]>; ko: Map<string, ShopBases[number]> }>();

function indexBases(bases: ShopBases) {
  const cached = catalogs.get(bases);
  if (cached) return cached;
  const index = { en: new Map<string, ShopBases[number]>(), ko: new Map<string, ShopBases[number]>() };
  for (const entry of bases) {
    if (!entry.nameKo) continue;
    const en = normalizedName(entry.nameEn);
    const ko = normalizedName(entry.nameKo);
    if (!index.en.has(en)) index.en.set(en, entry);
    if (!index.ko.has(ko)) index.ko.set(ko, entry);
  }
  catalogs.set(bases, index);
  return index;
}

export function localizedBaseName(value: string, korean: boolean, bases: ShopBases = emptyBases): string | undefined {
  const name = value.trim();
  if (!name || name === '미확인 베이스' || name === '미확인 아이템') return undefined;
  if (hasHangul(name) === korean) return name;
  const key = normalizedName(name);
  const matches = (entry: ShopBases[number]) => normalizedName(korean ? entry.nameEn : entry.nameKo ?? '') === key;
  const base = indexBases(bases)[korean ? 'en' : 'ko'].get(key) ?? POE2_ITEM_BASES.find(matches);
  if (!base) return undefined;
  return korean ? base.nameKo?.replace(/\s*\(1\.0\)$/, '') || undefined : base.nameEn;
}
