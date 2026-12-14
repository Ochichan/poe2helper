import { resolveCurrencyRateEx } from './trade2ItemToPob';
import type {
  MarketRatesPayload,
  TradeLedgerEntry,
  TradeWhisperCurrency,
  TradeWhisperMeta,
} from '../types/poe2';

export interface TradeLedgerSummary {
  totalEntries: number;
  confirmedCount: number;
  excludedCount: number;
  salesCount: number;
  purchaseCount: number;
  grossSalesEx: number;
  grossPurchasesEx: number;
  netProfitEx: number;
  netProfitDiv: number | null;
  sessionDurationHours: number;
  exPerHour: number;
  divPerHour: number | null;
}

const CURRENCY_ALIASES: ReadonlyArray<readonly [RegExp, TradeWhisperCurrency]> = [
  [/^(?:div(?:ine)?(?:\s+orb)?s?|디바(?:인)?(?:\s*오브)?|신성한\s*오브)$/i, 'divine'],
  [/^(?:ex(?:alt(?:ed)?)?(?:\s+orb)?s?|엑잘(?:티드)?(?:\s*오브)?|고귀한\s*오브)$/i, 'exalted'],
  [/^(?:c|chaos(?:\s+orb)?s?|카오스(?:\s*오브)?)$/i, 'chaos'],
  [/^(?:mirror(?:\s+of\s+kalandra)?s?|거울|칼란드라의\s*거울)$/i, 'mirror'],
  [/^(?:regal(?:\s+orb)?s?|제왕(?:의\s*오브)?|리갈)$/i, 'regal'],
  [/^(?:alch(?:emy)?|orb\s+of\s+alchemy|연금(?:술의\s*오브)?)$/i, 'alchemy'],
];

const CURRENCY_LABELS_KO: Record<TradeWhisperCurrency, string> = {
  exalted: '엑잘',
  divine: '디바인',
  chaos: '카오스',
  mirror: '거울',
  regal: '제왕',
  alchemy: '연금술',
};

export function normalizeWhisperCurrency(raw: string): TradeWhisperCurrency | null {
  const cleaned = raw.trim().replace(/[.)]+$/, '').trim();
  for (const [pattern, currency] of CURRENCY_ALIASES) {
    if (pattern.test(cleaned)) return currency;
  }
  return null;
}

export function whisperCurrencyLabelKo(currency: TradeWhisperCurrency): string {
  return CURRENCY_LABELS_KO[currency];
}

const CURRENCY_TOKEN =
  '(?:divine(?:\\s+orb)?s?|div|exalted(?:\\s+orb)?s?|exalt|ex|chaos(?:\\s+orb)?s?|mirror(?:\\s+of\\s+kalandra)?s?|regal(?:\\s+orb)?s?|orb\\s+of\\s+alchemy|alchemy|alch|신성한\\s*오브|디바인(?:\\s*오브)?|디바|엑잘티드(?:\\s*오브)?|엑잘|고귀한\\s*오브|카오스(?:\\s*오브)?|칼란드라의\\s*거울|거울|제왕(?:의\\s*오브)?|리갈|연금술(?:의\\s*오브)?|연금)';

/**
 * Parse a PoE 2 Client.txt whisper line (English `@From`/`@To` or Korean `@수신`/`@발신`)
 * into structured trade whisper metadata. Returns null for non-trade whispers or normal chat.
 */
export function parseTradeWhisperMessage(message: string): TradeWhisperMeta | null {
  const header = message.match(/^@(From|To|수신|발신)\s+(?:<[^>]+>\s*)?([^\s:]+)\s*:\s*(.+)$/i);
  if (!header) return null;

  const dirTag = header[1].toLowerCase();
  const direction: 'incoming' | 'outgoing' = dirTag === 'from' || dirTag === '수신' ? 'incoming' : 'outgoing';
  const counterparty = header[2].trim();
  const body = header[3].trim();

  // 1. Official English Trade2 format:
  // "Hi, I would like to buy your <item> listed for <amount> <currency> in <league> (stash tab ...)"
  const enListed = body.match(
    new RegExp(
      `(?:would like to buy your|want to buy your|like to buy your)\\s+(.+?)\\s+listed for\\s+(\\d+(?:\\.\\d+)?)\\s+(${CURRENCY_TOKEN})(?:\\s+in\\s+([^(\\n]+?))?(?:\\s*\\(|$)`,
      'i',
    ),
  );
  if (enListed) {
    const currency = normalizeWhisperCurrency(enListed[3]);
    const amount = Number(enListed[2]);
    if (currency && Number.isFinite(amount) && amount > 0) {
      return {
        direction,
        counterparty,
        itemName: enListed[1].trim(),
        priceAmount: amount,
        priceCurrency: currency,
        league: enListed[4]?.trim() || undefined,
        body,
      };
    }
  }

  // 2. English bulk / currency swap format:
  // "Hi, I'd like to buy your <item/qty> for my <amount> <currency> in <league>"
  const enForMy = body.match(
    new RegExp(
      `(?:would like to buy your|want to buy your|like to buy your)\\s+(.+?)\\s+for\\s+(?:my\\s+)?(\\d+(?:\\.\\d+)?)\\s+(${CURRENCY_TOKEN})(?:\\s+in\\s+([^(\\n]+?))?(?:\\s*\\(|$)`,
      'i',
    ),
  );
  if (enForMy) {
    const currency = normalizeWhisperCurrency(enForMy[3]);
    const amount = Number(enForMy[2]);
    if (currency && Number.isFinite(amount) && amount > 0) {
      return {
        direction,
        counterparty,
        itemName: enForMy[1].trim(),
        priceAmount: amount,
        priceCurrency: currency,
        league: enForMy[4]?.trim() || undefined,
        body,
      };
    }
  }

  // 3. Official Korean Trade2 format:
  // "안녕하세요, <league>(보관함 "Sell"; 위치: ...)에 <amount> <currency>(으)로 올려놓은 <item>(을)를 구매하고 싶습니다"
  // or "안녕하세요. "Sell"에 <amount> <currency>에 올려두신 <item> 구매하고 싶습니다"
  const krListed = body.match(
    new RegExp(
      `안녕하세요[^\\n]*?(\\d+(?:\\.\\d+)?)\\s*(${CURRENCY_TOKEN})(?:\\(?으\\)?로|\\s*에)?\\s*(?:올려놓은|올려두신|등록한)\\s+(.+?)(?:\\(?을\\)?를|\\s)*(?:구매하고\\s*싶습니다|사고\\s*싶습니다)`,
      'i',
    ),
  );
  if (krListed) {
    const currency = normalizeWhisperCurrency(krListed[2]);
    const amount = Number(krListed[1]);
    const itemName = krListed[3].replace(/(?:\(?을\)?를|\(?을\)|\(?를\))\s*$/u, '').trim();
    const leagueMatch = body.match(/안녕하세요[,.\s]+([^(\n]+?)\s*(?:\(보관함|보관함)/);
    if (currency && Number.isFinite(amount) && amount > 0 && itemName) {
      return {
        direction,
        counterparty,
        itemName,
        priceAmount: amount,
        priceCurrency: currency,
        league: leagueMatch?.[1]?.trim() || undefined,
        body,
      };
    }
  }

  // 4. Korean short exchange / direct offer format:
  // "안녕하세요, <item> <amount> <currency>에 구매하고 싶습니다"
  const krShort = body.match(
    new RegExp(
      `안녕하세요[,\\.\\s]+(.+?)\\s+(\\d+(?:\\.\\d+)?)\\s*(${CURRENCY_TOKEN})(?:에|으로|로)?\\s*(?:구매하고\\s*싶습니다|사고\\s*싶습니다)`,
      'i',
    ),
  );
  if (krShort) {
    const currency = normalizeWhisperCurrency(krShort[3]);
    const amount = Number(krShort[2]);
    const itemName = krShort[1].replace(/[()]/g, '').trim();
    if (currency && Number.isFinite(amount) && amount > 0 && itemName) {
      return {
        direction,
        counterparty,
        itemName,
        priceAmount: amount,
        priceCurrency: currency,
        body,
      };
    }
  }

  return null;
}

export function createTradeLedgerEntry(
  input: {
    id?: string;
    timestamp: string;
    loggedAt?: number;
    whisper: TradeWhisperMeta;
    rawLine?: string;
  },
  marketRates?: MarketRatesPayload | null,
  divineExRate?: number | null,
): TradeLedgerEntry {
  const unitRate = resolveCurrencyRateEx(input.whisper.priceCurrency, {
    divineExRate,
    marketRates,
  }) ?? 1;
  const priceEx = Math.round(input.whisper.priceAmount * unitRate * 100) / 100;
  const effectiveDivRate = resolveCurrencyRateEx('divine', { divineExRate, marketRates });
  const priceDiv =
    effectiveDivRate && effectiveDivRate > 0
      ? Math.round((priceEx / effectiveDivRate) * 100) / 100
      : null;

  return {
    id: input.id ?? `tl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: input.timestamp,
    loggedAt: input.loggedAt ?? Date.now(),
    direction: input.whisper.direction,
    counterparty: input.whisper.counterparty,
    itemName: input.whisper.itemName,
    priceAmount: input.whisper.priceAmount,
    priceCurrency: input.whisper.priceCurrency,
    priceEx,
    priceDiv,
    status: 'confirmed',
    league: input.whisper.league,
    rawLine: input.rawLine,
  };
}

export function toggleTradeLedgerEntryStatus(
  entries: readonly TradeLedgerEntry[],
  id: string,
): TradeLedgerEntry[] {
  return entries.map((entry) =>
    entry.id === id
      ? { ...entry, status: entry.status === 'confirmed' ? 'excluded' : 'confirmed' }
      : entry,
  );
}

export function summarizeTradeLedger(
  entries: readonly TradeLedgerEntry[],
  options: {
    sessionStartedAtMs?: number;
    nowMs?: number;
    divineExRate?: number | null;
  } = {},
): TradeLedgerSummary {
  const confirmed = entries.filter((e) => e.status === 'confirmed');
  const excludedCount = entries.length - confirmed.length;

  let salesCount = 0;
  let purchaseCount = 0;
  let grossSalesEx = 0;
  let grossPurchasesEx = 0;

  for (const entry of confirmed) {
    if (entry.direction === 'incoming') {
      salesCount += 1;
      grossSalesEx += entry.priceEx;
    } else {
      purchaseCount += 1;
      grossPurchasesEx += entry.priceEx;
    }
  }

  grossSalesEx = Math.round(grossSalesEx * 100) / 100;
  grossPurchasesEx = Math.round(grossPurchasesEx * 100) / 100;
  const netProfitEx = Math.round((grossSalesEx - grossPurchasesEx) * 100) / 100;
  const divRate = options.divineExRate && options.divineExRate > 0 ? options.divineExRate : null;
  const netProfitDiv = divRate ? Math.round((netProfitEx / divRate) * 100) / 100 : null;

  const nowMs = options.nowMs ?? Date.now();
  const earliestEntryMs =
    entries.length > 0 ? Math.min(...entries.map((e) => e.loggedAt)) : nowMs;
  const startMs =
    options.sessionStartedAtMs !== undefined
      ? Math.min(options.sessionStartedAtMs, earliestEntryMs)
      : earliestEntryMs;
  const elapsedHoursRaw = Math.max(0, (nowMs - startMs) / 3_600_000);
  // Clamp to >= 1 minute when entries exist so newly started sessions don't explode to Infinity
  const sessionDurationHours = confirmed.length > 0 ? Math.max(1 / 60, elapsedHoursRaw) : elapsedHoursRaw;
  const exPerHour =
    sessionDurationHours > 0 ? Math.round((netProfitEx / sessionDurationHours) * 10) / 10 : 0;
  const divPerHour =
    divRate && sessionDurationHours > 0
      ? Math.round((exPerHour / divRate) * 100) / 100
      : null;

  return {
    totalEntries: entries.length,
    confirmedCount: confirmed.length,
    excludedCount,
    salesCount,
    purchaseCount,
    grossSalesEx,
    grossPurchasesEx,
    netProfitEx,
    netProfitDiv,
    sessionDurationHours: Math.round(sessionDurationHours * 100) / 100,
    exPerHour,
    divPerHour,
  };
}

function csvEscape(value: string | number): string {
  const s = String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

export function exportTradeLedgerCsv(entries: readonly TradeLedgerEntry[]): string {
  const header = ['timestamp', 'direction', 'counterparty', 'itemName', 'priceAmount', 'priceCurrency', 'priceEx', 'status'].join(',');
  const rows = entries.map((e) =>
    [
      csvEscape(e.timestamp),
      csvEscape(e.direction === 'incoming' ? 'sale' : 'purchase'),
      csvEscape(e.counterparty),
      csvEscape(e.itemName),
      csvEscape(e.priceAmount),
      csvEscape(e.priceCurrency),
      csvEscape(e.priceEx),
      csvEscape(e.status),
    ].join(','),
  );
  return [header, ...rows].join('\n');
}

export function formatTradeLedgerSummaryText(summary: TradeLedgerSummary): string {
  const sign = summary.netProfitEx >= 0 ? '+' : '';
  const divPart = summary.netProfitDiv !== null ? ` (${sign}${summary.netProfitDiv} Div)` : '';
  const rateDivPart = summary.divPerHour !== null ? ` (${summary.divPerHour} Div/h)` : '';
  return [
    `[레이클라스트 수첩 거래 장부 요약]`,
    `판매 ${summary.salesCount}건 (+${summary.grossSalesEx.toLocaleString()} Ex) / 구매 ${summary.purchaseCount}건 (-${summary.grossPurchasesEx.toLocaleString()} Ex)`,
    `순수익: ${sign}${summary.netProfitEx.toLocaleString()} Ex${divPart}`,
    `시간당 순수익: ${summary.exPerHour.toLocaleString()} Ex/h${rateDivPart} · 세션 ${summary.sessionDurationHours}시간`,
  ].join('\n');
}
