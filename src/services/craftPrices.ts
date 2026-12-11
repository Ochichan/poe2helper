import type { ExchangeHour } from './gggExchange';
import type { MarketRatesPayload } from '../types/poe2';

/** Costs use the selected league. Live tables can also contain unmatched demo rows. */
export function getCraftPrices(rates: MarketRatesPayload, league: string, exchange?: ExchangeHour | null): Record<string, number> {
  const prices: Record<string, number> = Object.create(null);
  if (exchange?.league === league) {
    for (const [name, quote] of Object.entries(exchange.quotes)) prices[name.toLowerCase()] = quote.priceEx;
  } else if (rates.league === league) {
    const quotes = rates.isLive
      ? Object.entries(rates.craftPrices ?? {})
      : rates.items.map(item => [item.nameEn ?? '', item.priceEx] as const);
    for (const [name, value] of quotes) {
      if (name && Number.isFinite(value) && value > 0) prices[name.toLowerCase()] = value;
    }
  }
  prices['exalted orb'] = 1;
  return prices;
}
