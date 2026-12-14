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

export interface StashSnapshotLine {
  itemId: string;
  name: string;
  quantity: number | null;
  unitPriceEx: number | null;
}

export interface StashSnapshot {
  id: string;
  fingerprint: string;
  tabName: string;
  league: string;
  capturedAt: string;
  lines: StashSnapshotLine[];
}

export interface StashValuation {
  valuedEx: number;
  valuedLineCount: number;
  unknownLineCount: number;
  unknownItems: string[];
}

export type ManualTradeStatus = 'requested' | 'completed' | 'cancelled';

export interface ManualTradeRequest {
  id: string;
  requestKey: string;
  snapshotId?: string;
  direction: 'sale' | 'purchase';
  itemName: string;
  quantity: number | null;
  totalEx: number | null;
  status: ManualTradeStatus;
  requestedAt: string;
  settledAt?: string;
}

export interface ManualTradeSummary {
  completedSalesEx: number;
  completedPurchasesEx: number;
  realizedProfitEx: number;
  pendingCount: number;
  cancelledCount: number;
}

export interface ManualExchangeRate {
  from: string;
  to: string;
  rate: number;
  label: string;
}

export interface ManualExchangeRoute {
  currencies: string[];
  labels: string[];
  outputAmount: number;
  effectiveRate: number;
}

export function parseManualExchangeRates(text: string): { rates: ManualExchangeRate[]; errors: string[] } {
  const rates: ManualExchangeRate[] = [];
  const errors: string[] = [];
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  if (lines.length > 30) errors.push('환율은 최대 30개까지 입력할 수 있습니다.');
  for (const [index, line] of lines.slice(0, 30).entries()) {
    const match = line.match(/^(.+?)\s*>\s*(.+?)\s*=\s*(\d+(?:\.\d+)?)$/);
    if (!match) {
      errors.push(`${index + 1}행: 보유 화폐 > 받을 화폐 = 비율 형식이 아닙니다.`);
      continue;
    }
    const from = stableText(match[1]);
    const to = stableText(match[2]);
    const rate = Number(match[3]);
    if (!from || !to || from === to || !Number.isFinite(rate) || rate <= 0) {
      errors.push(`${index + 1}행: 서로 다른 화폐와 0보다 큰 환율이 필요합니다.`);
      continue;
    }
    rates.push({ from, to, rate, label: `${match[1].trim()}→${match[2].trim()}` });
  }
  return { rates, errors };
}

/** Compare direct and reciprocal multi-hop conversions without revisiting a currency. */
export function compareManualExchangeRoutes(input: {
  amount: number;
  from: string;
  to: string;
  rates: readonly ManualExchangeRate[];
  maxHops?: number;
}): ManualExchangeRoute[] {
  if (!Number.isFinite(input.amount) || input.amount <= 0) return [];
  const from = stableText(input.from);
  const to = stableText(input.to);
  if (!from || !to || from === to) return [];
  const maxHops = Math.max(1, Math.min(4, Math.trunc(input.maxHops ?? 3)));
  const adjacency = new Map<string, Array<{ to: string; rate: number; label: string }>>();
  const seenEdge = new Set<string>();
  const add = (edgeFrom: string, edgeTo: string, rate: number, label: string) => {
    const edgeKey = `${edgeFrom}\u0000${edgeTo}\u0000${rate}`;
    if (seenEdge.has(edgeKey)) return;
    seenEdge.add(edgeKey);
    adjacency.set(edgeFrom, [...(adjacency.get(edgeFrom) ?? []), { to: edgeTo, rate, label }]);
  };
  for (const edge of input.rates) {
    if (!Number.isFinite(edge.rate) || edge.rate <= 0) continue;
    const edgeFrom = stableText(edge.from), edgeTo = stableText(edge.to);
    if (!edgeFrom || !edgeTo || edgeFrom === edgeTo) continue;
    add(edgeFrom, edgeTo, edge.rate, edge.label);
    add(edgeTo, edgeFrom, 1 / edge.rate, `${edge.label} 역수`);
  }
  const results: ManualExchangeRoute[] = [];
  const visit = (currency: string, amount: number, currencies: string[], labels: string[]) => {
    if (labels.length >= maxHops) return;
    for (const edge of adjacency.get(currency) ?? []) {
      if (currencies.includes(edge.to)) continue;
      const nextAmount = amount * edge.rate;
      const nextCurrencies = [...currencies, edge.to];
      const nextLabels = [...labels, edge.label];
      if (edge.to === to) {
        results.push({ currencies: nextCurrencies, labels: nextLabels, outputAmount: nextAmount,
          effectiveRate: nextAmount / input.amount });
      } else {
        visit(edge.to, nextAmount, nextCurrencies, nextLabels);
      }
    }
  };
  visit(from, input.amount, [from], []);
  return results.sort((a, b) => b.outputAmount - a.outputAmount || a.labels.length - b.labels.length).slice(0, 20);
}

const stableText = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

function smallHash(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Parse a user-pasted stash list. Supported columns are `name | quantity | unit Ex`
 * separated by tab, comma, semicolon, or a pipe. Missing numbers remain unknown rather than zero.
 */
export function parseStashSnapshotText(text: string): StashSnapshotLine[] {
  return text.split(/\r?\n/).flatMap((rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) return [];
    const cells = trimmed.split(/\t|\s*[|;,]\s*/).map((cell) => cell.trim());
    const name = cells[0];
    if (!name) return [];
    const quantityRaw = cells[1] === undefined || cells[1] === '' ? null : Number(cells[1]);
    const priceRaw = cells[2] === undefined || cells[2] === '' ? null : Number(cells[2]);
    const quantity = quantityRaw !== null && Number.isFinite(quantityRaw) && quantityRaw > 0 ? quantityRaw : null;
    const unitPriceEx = priceRaw !== null && Number.isFinite(priceRaw) && priceRaw >= 0 ? priceRaw : null;
    return [{
      itemId: stableText(name).replace(/[^a-z0-9가-힣]+/g, '-'),
      name,
      quantity,
      unitPriceEx,
    }];
  });
}

export function createStashSnapshot(input: {
  tabName: string;
  league: string;
  capturedAt?: string;
  lines: readonly StashSnapshotLine[];
}): StashSnapshot {
  const capturedAt = input.capturedAt ?? new Date().toISOString();
  if (!input.tabName.trim()) throw new Error('보관함 탭 이름을 입력하세요.');
  if (!input.league.trim()) throw new Error('리그를 선택하세요.');
  if (!input.lines.length) throw new Error('품목 목록을 한 줄 이상 입력하세요.');
  const canonicalLines = input.lines.map((line) => [line.itemId, line.quantity, line.unitPriceEx].join(':')).sort();
  const fingerprint = smallHash([input.league, input.tabName.trim(), ...canonicalLines].join('\u0000'));
  return {
    id: `stash-${fingerprint}`,
    fingerprint,
    tabName: input.tabName.trim(),
    league: input.league,
    capturedAt,
    lines: input.lines.map((line) => ({ ...line })),
  };
}

export function addStashSnapshot(
  snapshots: readonly StashSnapshot[],
  snapshot: StashSnapshot,
): { snapshots: StashSnapshot[]; added: boolean } {
  if (snapshots.some((existing) => existing.fingerprint === snapshot.fingerprint)) {
    return { snapshots: [...snapshots], added: false };
  }
  return { snapshots: [...snapshots, snapshot], added: true };
}

export function valueStashSnapshot(
  snapshot: StashSnapshot,
  fallbackUnitPricesEx: Readonly<Record<string, number>> = {},
): StashValuation {
  let valuedEx = 0;
  let valuedLineCount = 0;
  const unknownItems: string[] = [];
  for (const line of snapshot.lines) {
    const quantity = line.quantity;
    const fallback = fallbackUnitPricesEx[line.itemId] ?? fallbackUnitPricesEx[stableText(line.name)];
    const unit = line.unitPriceEx ?? (Number.isFinite(fallback) && fallback >= 0 ? fallback : null);
    if (quantity === null || unit === null) {
      unknownItems.push(line.name);
      continue;
    }
    valuedEx += quantity * unit;
    valuedLineCount++;
  }
  return {
    valuedEx: Math.round(valuedEx * 1000) / 1000,
    valuedLineCount,
    unknownLineCount: unknownItems.length,
    unknownItems,
  };
}

export function upsertManualTradeRequest(
  requests: readonly ManualTradeRequest[],
  request: ManualTradeRequest,
): { requests: ManualTradeRequest[]; added: boolean } {
  if (requests.some((existing) => existing.requestKey === request.requestKey)) {
    return { requests: [...requests], added: false };
  }
  return { requests: [...requests, request], added: true };
}

export function settleManualTradeRequest(
  requests: readonly ManualTradeRequest[],
  id: string,
  status: Exclude<ManualTradeStatus, 'requested'>,
  settledAt = new Date().toISOString(),
): ManualTradeRequest[] {
  return requests.map((request) => request.id === id && request.status === 'requested'
    ? { ...request, status, settledAt }
    : request);
}

export function summarizeManualTrades(requests: readonly ManualTradeRequest[]): ManualTradeSummary {
  let completedSalesEx = 0;
  let completedPurchasesEx = 0;
  let pendingCount = 0;
  let cancelledCount = 0;
  for (const request of requests) {
    if (request.status === 'requested') {
      pendingCount++;
      continue;
    }
    if (request.status === 'cancelled') {
      cancelledCount++;
      continue;
    }
    if (request.totalEx === null) continue;
    if (request.direction === 'sale') completedSalesEx += request.totalEx;
    else completedPurchasesEx += request.totalEx;
  }
  completedSalesEx = Math.round(completedSalesEx * 100) / 100;
  completedPurchasesEx = Math.round(completedPurchasesEx * 100) / 100;
  return {
    completedSalesEx,
    completedPurchasesEx,
    realizedProfitEx: Math.round((completedSalesEx - completedPurchasesEx) * 100) / 100,
    pendingCount,
    cancelledCount,
  };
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
