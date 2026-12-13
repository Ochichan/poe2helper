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

export function localizedBaseName(value: string, korean: boolean, bases: ShopBases = []): string | undefined {
  const name = value.trim();
  if (!name || name === '미확인 베이스' || name === '미확인 아이템') return undefined;
  if (hasHangul(name) === korean) return name;
  const key = normalizedName(name);
  const matches = (entry: ShopBases[number]) => normalizedName(korean ? entry.nameEn : entry.nameKo ?? '') === key;
  const base = bases.find(entry => entry.nameKo && matches(entry)) ?? POE2_ITEM_BASES.find(matches);
  if (!base) return undefined;
  return korean ? base.nameKo?.replace(/\s*\(1\.0\)$/, '') || undefined : base.nameEn;
}
