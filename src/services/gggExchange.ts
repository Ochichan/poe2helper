import forgemarks from '../data/exchangeForgemarks.json';
import currencyIds from '../data/exchangeCurrencyIds.json';
import exchangeItems from '../data/exchangeItems10.json';
import { fetchOfficialTradeApi, isTauriRuntime } from './nativeBridge';
import { exchangeHourHistoryPoints, persistMarketHistory } from './marketHistory';

export interface ExchangeQuote {
  priceEx: number;
  minEx: number | null;
  maxEx: number | null;
  volume: number;
  exVolume: number;
}
export interface ExchangeHour {
  league: string;
  hour: number;
  /** Only the crafting allowlist, keyed by the names expected by getCraftPrices. */
  quotes: Record<string, ExchangeQuote>;
  /** All recognizable markets, keyed by their GGG item ID. */
  markets: Record<string, ExchangeQuote & { nameEn: string; nameKo?: string }>;
}

const HOUR = 3600;
const EXALTED = 'Metadata/Items/Currency/CurrencyAddModToRare';
const names: Readonly<Record<string, string>> = currencyIds;
const items: Readonly<Record<string, { nameEn: string; nameKo: string }>> = { ...exchangeItems, ...forgemarks };
const baseUrl = 'https://web.poecdn.com/api/currency-exchange/poe2/';
const digests = new Map<number, Map<string, ExchangeHour>>();
const pending = new Map<number, Promise<Map<string, ExchangeHour>>>();
let retryAt = 0;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function positivePair(value: unknown, currency: string): [number, number] | null {
  const pair = record(value);
  const ex = pair?.[EXALTED], amount = pair?.[currency];
  return typeof ex === 'number' && Number.isFinite(ex) && ex > 0 &&
    typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? [ex, amount] : null;
}

function ratio(pair: [number, number] | null): number | null {
  if (!pair) return null;
  const n = pair[0] / pair[1];
  return n > 0 && Number.isFinite(n) ? n : null;
}

/** Normalize both orientations to Exalted per one unit of the named currency. */
export function readExchangeDigest(raw: unknown, hour: number): Map<string, ExchangeHour> {
  const payload = record(raw);
  if (!Array.isArray(payload?.markets) || payload.next_change_id !== hour + HOUR) {
    throw new Error('GGG에서 해당 시간의 거래 집계를 확인할 수 없습니다.');
  }
  const leagues = new Map<string, ExchangeHour>();
  for (const value of payload.markets) {
    const row = record(value);
    if (typeof row?.league !== 'string' || !row.league || typeof row.market_id !== 'string') continue;
    const pair = row.market_id.split('|');
    if (pair.length !== 2 || !pair.includes(EXALTED)) continue;
    const id = pair[0] === EXALTED ? pair[1] : pair[0];
    const craftName = Object.hasOwn(names, id) ? names[id] : undefined;
    const item = Object.hasOwn(items, id) ? items[id] : undefined;
    const nameEn = item?.nameEn ?? craftName;
    if (id === EXALTED || !nameEn) continue;
    const volume = positivePair(row.volume_traded, id);
    const priceEx = ratio(volume);
    if (!volume || priceEx === null) continue;
    const a = ratio(positivePair(row.lowest_ratio, id));
    const b = ratio(positivePair(row.highest_ratio, id));
    const digest = leagues.get(row.league) ?? { league: row.league, hour, quotes: Object.create(null), markets: Object.create(null) };
    const quote = { priceEx, volume: volume[1], exVolume: volume[0],
      minEx: a !== null && b !== null ? Math.min(a, b) : null,
      maxEx: a !== null && b !== null ? Math.max(a, b) : null };
    if (craftName) digest.quotes[craftName] = quote;
    digest.markets[id] = { ...quote, nameEn, nameKo: item?.nameKo };
    leagues.set(row.league, digest);
  }
  return leagues;
}

async function loadDigest(hour: number): Promise<Map<string, ExchangeHour>> {
  if (Date.now() < retryAt) throw new Error('GGG 요청 제한이 적용 중입니다. 잠시 후 다시 시도하세요.');
  const response = await fetchOfficialTradeApi(baseUrl + hour, 'GET');
  if (response.status === 429) {
    const seconds = Number(response.headers['retry-after']);
    retryAt = Date.now() + ((Number.isFinite(seconds) && seconds > 0) ? seconds : 60) * 1000;
  }
  if (response.status !== 200) throw new Error('GGG 거래 이력 조회 실패 (HTTP ' + response.status + ')');
  const digest = readExchangeDigest(JSON.parse(response.body), hour);
  digests.set(hour, digest);
  if (digests.size > 24) digests.delete(digests.keys().next().value!);
  return digest;
}

export function cachedExchangeHour(league: string, hour: number): ExchangeHour | null {
  return digests.get(hour)?.get(league) ?? null;
}

export async function fetchExchangeHour(league: string, hour: number): Promise<ExchangeHour> {
  if (!Number.isSafeInteger(hour) || hour <= 0 || hour % HOUR || hour >= Math.floor(Date.now() / (HOUR * 1000)) * HOUR) {
    throw new Error('종료된 거래 시간대를 선택하세요.');
  }
  if (!isTauriRuntime()) throw new Error('GGG 거래 이력은 데스크톱 앱에서 조회할 수 있습니다.');
  let digest = digests.get(hour);
  if (!digest) {
    let task = pending.get(hour);
    if (!task) {
      task = loadDigest(hour).finally(() => pending.delete(hour));
      pending.set(hour, task);
    }
    digest = await task;
  }
  const snapshot = digest.get(league) ?? { league, hour, quotes: {}, markets: {} };
  persistMarketHistory(exchangeHourHistoryPoints(snapshot));
  return snapshot;
}
