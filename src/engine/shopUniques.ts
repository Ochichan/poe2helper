import names from '../data/launchUniqueNames.json';
import catalog from '../data/poe2ReleaseCatalog.json';
import type { UniqueMarketSnapshot } from '../services/marketRates';
import { tradeCategories } from './craftCatalog';
import { isUsableUniqueMarketSnapshot } from './shopGuide';
import { officialTradeSearchUrl } from './tradeEngine';

const koreanNames = new Map(Object.entries(names));

function inCategory(itemClass: string, category: string) {
  if (itemClass === 'Focii') return category === 'armour.focus';
  if (itemClass === 'Warstaff') return category === 'weapon.warstaff' || category === 'weapon';
  if (itemClass === 'Sword' || itemClass === 'Mace') {
    // The release catalogue does not distinguish 1H/2H here.
    return category === 'weapon';
  }
  const itemCategory = tradeCategories[itemClass];
  return itemCategory === category || (category === 'weapon' && itemCategory?.startsWith('weapon.'));
}

export function affordableUniques(market: UniqueMarketSnapshot | null, league: string, category: string,
  budgetEx: number | null, korean: boolean, now: number) {
  if (!isUsableUniqueMarketSnapshot(market, league, now) || !budgetEx || !Number.isFinite(budgetEx)) return [];
  const seen = new Set<string>();
  return catalog.uniques.flatMap(item => {
    const key = item.nameEn.toLowerCase();
    const price = market.priceExByName[key];
    if (!Number.isFinite(price) || price <= 0 || price > budgetEx || seen.has(key) || !inCategory(item.itemClass, category)) return [];
    seen.add(key);
    const name = koreanNames.get(item.nameEn) ?? item.nameEn;
    const url = officialTradeSearchUrl(league, {
      query: { status: { option: 'securable' }, name: korean ? name : item.nameEn, stats: [{ type: 'and', filters: [] }] },
      sort: { price: 'asc' },
    }, korean);
    return [{ name, english: item.nameEn, price, url }];
  }).sort((a, b) => a.price - b.price || a.english.localeCompare(b.english));
}
