import type { ExchangeHour } from './gggExchange';
import type { MarketRatesPayload } from '../types/poe2';

const CRAFT_CURRENCY_LABELS_KO: Readonly<Record<string, string>> = {
  exalted: '엑잘',
  'exalted orb': '엑잘티드 오브',
  'greater exalted orb': '상급 엑잘티드 오브',
  'perfect exalted orb': '완벽한 엑잘티드 오브',
  divine: '디바인',
  'divine orb': '신성한 오브',
  chaos: '카오스',
  'chaos orb': '카오스 오브',
  'greater chaos orb': '상급 카오스 오브',
  'perfect chaos orb': '완벽한 카오스 오브',
  regal: '제왕',
  'regal orb': '제왕의 오브',
  'greater regal orb': '상급 제왕의 오브',
  'perfect regal orb': '완벽한 제왕의 오브',
  alchemy: '연금술',
  alch: '연금술',
  'orb of alchemy': '연금술의 오브',
  transmute: '진화',
  'orb of transmutation': '진화의 오브',
  'greater orb of transmutation': '상급 진화의 오브',
  'perfect orb of transmutation': '완벽한 진화의 오브',
  augment: '확장',
  'orb of augmentation': '확장의 오브',
  'greater orb of augmentation': '상급 확장의 오브',
  'perfect orb of augmentation': '완벽한 확장의 오브',
  annul: '소멸',
  'orb of annulment': '소멸의 오브',
  fracture: '분열',
  'fracturing orb': '분열의 오브',
  vaal: '바알',
  'vaal orb': '바알 오브',
  chance: '기회',
  'orb of chance': '기회의 오브',
  mirror: '거울',
  'mirror of kalandra': '칼란드라의 거울',
  'omen of sinistral exaltation': '좌측 고귀의 징조',
  'omen of dextral exaltation': '우측 고귀의 징조',
  'omen of whittling': '깎아내기의 징조',
  'omen of sinistral erasure': '좌측 소멸의 징조',
  'omen of dextral erasure': '우측 소멸의 징조',
  'omen of sinistral annulment': '좌측 소멸의 징조',
  'omen of dextral annulment': '우측 소멸의 징조',
  'omen of sinistral crystallization': '좌측 결정화의 징조',
  'omen of dextral crystallization': '우측 결정화의 징조',
  'omen of catalysing exaltation': '촉매 고귀의 징조',
  'crimson iron': '진홍철',
  'scarlet hide': '다홍색 가죽',
  'vermilion gold': '주홍빛 골드',
};

export function localizeCraftCurrencyKo(name: string): string {
  const key = name.trim().toLowerCase();
  return CRAFT_CURRENCY_LABELS_KO[key] ?? name;
}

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
