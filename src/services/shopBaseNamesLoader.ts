import type { ShopBases } from '../engine/shopNames';

const url = '/data/poe2-shop-base-names.json';
let namesPromise: Promise<ShopBases> | undefined;

export function loadShopBaseNames(): Promise<ShopBases> {
  namesPromise ??= fetch(url).then(async response => {
    if (!response.ok) throw new Error(`데이터 로드 실패 (${url}: ${response.status})`);
    return (await response.json()) as ShopBases;
  }).catch(error => {
    namesPromise = undefined;
    throw error;
  });
  return namesPromise;
}
