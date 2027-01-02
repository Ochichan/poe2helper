/**
 * Pure Korean/English exchange item & unique name price resolver.
 *
 * Bridges PoE 2 1.0 official Korean item names (`exchangeItems10.json`, `exchangeForgemarks.json`,
 * `launchUniqueNames.json`) and community/legacy aliases against live GGG Currency Exchange,
 * poe.ninja / poe2scout `marketRates` (`craftPrices` + `craftPriceDetails` + `items`), and
 * `uniqueMarketSnapshot` with zero network calls and zero Trade2 API rate-limit spend.
 */
import exchangeForgemarks from '../data/exchangeForgemarks.json';
import exchangeItems10 from '../data/exchangeItems10.json';
import launchUniqueNames from '../data/launchUniqueNames.json';
import type { ExchangeHour } from '../services/gggExchange';
import type { MarketRateEntry, MarketRatesPayload } from '../types/poe2';

export type ExchangeQuoteSourceKind = 'ggg_exchange' | 'live_market' | 'snapshot' | 'base_currency';

export interface ResolvedExchangeQuote {
  priceEx: number;
  isLive: boolean;
  sourceKind: ExchangeQuoteSourceKind;
  sourceLabelKo: string;
  matchedNameEn: string | null;
  change24h: number | null;
  trendPoints: number[];
  volumeLevel?: MarketRateEntry['volumeLevel'];
  minEx?: number | null;
  maxEx?: number | null;
  tradedVolume?: number | null;
}

export interface QuickValueTier {
  id: 'divine' | 'high' | 'mid' | 'low';
  labelKo: string;
  tone: 'gold' | 'jade' | 'steel' | 'muted';
}

const COMMUNITY_KO_TO_EN_EXCHANGE: Readonly<Record<string, string>> = {
  // Core currency & community aliases
  '신성한 오브': 'divine orb',
  '디바인 오브': 'divine orb',
  '디바인': 'divine orb',
  '칼란드라의 거울': 'mirror of kalandra',
  '거울': 'mirror of kalandra',
  '엑잘티드 오브': 'exalted orb',
  '엑잘': 'exalted orb',
  '카오스 오브': 'chaos orb',
  '카오스': 'chaos orb',
  '소멸의 오브': 'orb of annulment',
  '무효의 오브': 'orb of annulment',
  '기회의 오브': 'orb of chance',
  '바알 오브': 'vaal orb',
  '제왕의 오브': 'regal orb',
  '연금술의 오브': 'orb of alchemy',
  '분열의 오브': 'fracturing orb',
  '히네코라의 자물쇠': "hinekora's lock",
  '히네코라의 머리카락': "hinekora's lock",
  '완벽한 쥬얼러 오브': "perfect jeweller's orb",
  '완벽한 쥬얼러의 오브': "perfect jeweller's orb",
  '상급 쥬얼러 오브': "greater jeweller's orb",
  '상급 쥬얼러의 오브': "greater jeweller's orb",
  '하급 쥬얼러 오브': "lesser jeweller's orb",
  '하급 쥬얼러의 오브': "lesser jeweller's orb",
  '장인의 오브': "artificer's orb",
  '보석공의 프리즘': "gemcutter's prism",
  '비전술사의 식각기': "arcanist's etcher",
  '증강의 오브': 'orb of augmentation',
  '지혜의 두루마리': 'scroll of wisdom',
  // Ritual Omens & Invitations / Fragments (legacy & community Korean names)
  '깎아내기의 징조': 'omen of whittling',
  '깎아내기 징조': 'omen of whittling',
  '절사의 징조': 'omen of whittling',
  '좌측 고귀의 징조': 'omen of sinistral exaltation',
  '우측 고귀의 징조': 'omen of dextral exaltation',
  '좌측 찬미의 징조': 'omen of sinistral exaltation',
  '우측 찬미의 징조': 'omen of dextral exaltation',
  '상급 고귀의 징조': 'omen of greater exaltation',
  '상위 찬미의 징조': 'omen of greater exaltation',
  '좌측 소멸의 징조': 'omen of sinistral annulment',
  '우측 소멸의 징조': 'omen of dextral annulment',
  '좌측 말소의 징조': 'omen of sinistral erasure',
  '우측 말소의 징조': 'omen of dextral erasure',
  '촉매 고귀의 징조': 'omen of catalysing exaltation',
  '왕과의 알현': 'an audience with the king',
  '균열석': 'breachstone',
  '시뮬라크럼': 'simulacrum',
  '복제 파편': 'simulacrum splinter',
  '복제된 영토': 'simulacrum',
  '탄원 파편': 'petition splinter',
  '그림자의 부름': 'call of the shadows',
  '신성한 꽃': 'sacred bloom',
  '의식의 성유물 보관실 열쇠': 'ritualistic reliquary key',
  // Conquest / Essence / Soul Core community variants
  '진홍 가죽': 'scarlet hide',
  '주홍 금': 'vermilion gold',
  '상급 가속의 에센스': 'greater essence of haste',
  '상급 파멸의 에센스': 'greater essence of ruin',
  '파멸의 에센스': 'essence of ruin',
  '아즈카파 영혼 핵': 'soul core of azcapa',
  '시타쿠알로틀 영혼 핵': 'soul core of citaqualotl',
};

const EXCHANGE_JSON_SOURCES: ReadonlyArray<Readonly<Record<string, { nameEn: string; nameKo: string }>>> = [
  exchangeItems10 as Readonly<Record<string, { nameEn: string; nameKo: string }>>,
  exchangeForgemarks as Readonly<Record<string, { nameEn: string; nameKo: string }>>,
];

const KO_TO_EN_EXCHANGE = new Map<string, string>();
const EN_CANONICAL_EXCHANGE = new Map<string, string>();

function normalizeLookupKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Strips descriptive Korean labels like `깎아내기의 징조 (크래프팅)` or `왕과의 알현 (의식 초대장)`
 * while preserving gameplay tier/level qualifiers like `(20레벨)`, `(Level 20)`, `(Tier 15)`.
 */
export function stripMarketDisplayNote(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
  if (!match) return trimmed;
  const inner = match[2].trim();
  if (/^(?:level\s*\d+|\d+\s*레벨|tier\s*\d+|\d+\s*(?:등급|티어)|corrupted|타락|normal|magic|rare|일반|마법|희귀)$/i.test(inner)) {
    return trimmed;
  }
  return match[1].trim();
}

for (const source of EXCHANGE_JSON_SOURCES) {
  for (const entry of Object.values(source)) {
    if (!entry?.nameEn) continue;
    const enNorm = normalizeLookupKey(entry.nameEn);
    if (!enNorm) continue;
    EN_CANONICAL_EXCHANGE.set(enNorm, entry.nameEn);
    if (entry.nameKo) {
      const koNorm = normalizeLookupKey(entry.nameKo);
      if (koNorm && !KO_TO_EN_EXCHANGE.has(koNorm)) {
        KO_TO_EN_EXCHANGE.set(koNorm, enNorm);
      }
    }
  }
}

for (const [ko, en] of Object.entries(COMMUNITY_KO_TO_EN_EXCHANGE)) {
  const koNorm = normalizeLookupKey(ko);
  const enNorm = normalizeLookupKey(en);
  if (koNorm && enNorm && !KO_TO_EN_EXCHANGE.has(koNorm)) {
    KO_TO_EN_EXCHANGE.set(koNorm, enNorm);
  }
}

const KO_TO_EN_UNIQUE = new Map<string, string>();
for (const [enName, koName] of Object.entries(launchUniqueNames as Readonly<Record<string, string>>)) {
  const koNorm = normalizeLookupKey(koName);
  const enNorm = normalizeLookupKey(enName);
  if (koNorm && enNorm && !KO_TO_EN_UNIQUE.has(koNorm)) {
    KO_TO_EN_UNIQUE.set(koNorm, enNorm);
  }
}

function buildExchangeCandidateKeys(
  rawName: string,
  rawBaseType?: string,
  gemLevel?: number | null,
): string[] {
  const keys = new Set<string>();
  const addKey = (val: string | null | undefined) => {
    if (!val) return;
    const norm = normalizeLookupKey(val);
    if (!norm) return;
    keys.add(norm);
    const stripped = normalizeLookupKey(stripMarketDisplayNote(val));
    if (stripped && stripped !== norm) keys.add(stripped);

    const mapped = KO_TO_EN_EXCHANGE.get(norm) ?? KO_TO_EN_EXCHANGE.get(stripped);
    if (mapped) keys.add(mapped);

    // Handle `하급/상급/완벽한 <Essence/Orb>` variations cleanly
    const tierKo = stripped.match(/^(하위|하급|상위|상급|완벽한)\s+(.+)$/);
    if (tierKo) {
      const prefix =
        tierKo[1] === '완벽한'
          ? 'perfect '
          : tierKo[1] === '상위' || tierKo[1] === '상급'
            ? 'greater '
            : 'lesser ';
      const baseMapped = KO_TO_EN_EXCHANGE.get(tierKo[2]);
      if (baseMapped) keys.add(`${prefix}${baseMapped}`);
    }
  };

  // Uncut Gem level synthesis (PoE 2 clipboard copies `미가공 스킬 젬` + `레벨: 20`,
  // while poe.ninja / exchangeItems10 indexes `Uncut Skill Gem (Level 20)`).
  // Match strictly by exact gem level so generic or wrong-level rows never shadow it.
  if (gemLevel && Number.isFinite(gemLevel) && gemLevel > 0) {
    const lv = Math.floor(gemLevel);
    const combined = `${rawName} ${rawBaseType ?? ''}`.toLowerCase();
    if (/미가공\s*스킬\s*젬|uncut\s+skill\s+gem/i.test(combined)) {
      addKey(`Uncut Skill Gem (Level ${lv})`);
      addKey(`미가공 스킬 젬 (${lv}레벨)`);
      return [...keys];
    }
    if (/미가공\s*정신력\s*젬|uncut\s+spirit\s+gem/i.test(combined)) {
      addKey(`Uncut Spirit Gem (Level ${lv})`);
      addKey(`미가공 정신력 젬 (${lv}레벨)`);
      return [...keys];
    }
    if (/미가공\s*보조\s*젬|uncut\s+support\s+gem/i.test(combined)) {
      addKey(`Uncut Support Gem (Level ${lv})`);
      addKey(`미가공 보조 젬 (${lv}레벨)`);
      return [...keys];
    }
  }

  addKey(rawName);
  if (rawBaseType && rawBaseType !== rawName) addKey(rawBaseType);

  return [...keys];
}

function isExaltedBaseKey(key: string): boolean {
  return key === 'exalted orb' || key === 'exalted' || key === '엑잘티드 오브' || key === '엑잘';
}

const CRAFT_EXCHANGE_LIVE_MAX_AGE_SEC = 3 * 3600;
const CRAFT_EXCHANGE_FUTURE_SKEW_SEC = 300;

/**
 * Returns true only when a GGG hourly Currency Exchange snapshot represents a recent
 * completed hour (within the last 3 hours), preventing historical hours picked in
 * `ExchangeHistoryPanel` from masquerading as live prices or suppressing Trade2 lookups.
 */
function isFreshCraftExchangeHour(hour: number | null | undefined, nowMs: number = Date.now()): boolean {
  if (typeof hour !== 'number' || !Number.isFinite(hour) || hour <= 0) return false;
  const nowSec = Math.floor(nowMs / 1000);
  return hour <= nowSec + CRAFT_EXCHANGE_FUTURE_SKEW_SEC && nowSec - hour <= CRAFT_EXCHANGE_LIVE_MAX_AGE_SEC;
}

function matchCraftExchangeQuote(
  craftExchange: ExchangeHour,
  candidateSet: Set<string>,
  isLive: boolean,
): ResolvedExchangeQuote | null {
  const sourceKind: ExchangeQuoteSourceKind = isLive ? 'ggg_exchange' : 'snapshot';
  const sourceLabelKo = isLive ? 'GGG 공식 환전소' : 'GGG 과거 시간대 참고 시세';
  for (const market of Object.values(craftExchange.markets ?? {})) {
    if (!market || !Number.isFinite(market.priceEx) || market.priceEx <= 0) continue;
    const enKey = normalizeLookupKey(market.nameEn ?? '');
    const koKey = normalizeLookupKey(market.nameKo ?? '');
    if ((enKey && candidateSet.has(enKey)) || (koKey && candidateSet.has(koKey))) {
      return {
        priceEx: Math.round(market.priceEx * 100) / 100,
        isLive,
        sourceKind,
        sourceLabelKo,
        matchedNameEn: market.nameEn || null,
        change24h: null,
        trendPoints: [],
        minEx: market.minEx,
        maxEx: market.maxEx,
        tradedVolume: market.volume,
      };
    }
  }
  for (const [quoteName, quote] of Object.entries(craftExchange.quotes ?? {})) {
    if (!quote || !Number.isFinite(quote.priceEx) || quote.priceEx <= 0) continue;
    const qKey = normalizeLookupKey(quoteName);
    if (qKey && candidateSet.has(qKey)) {
      return {
        priceEx: Math.round(quote.priceEx * 100) / 100,
        isLive,
        sourceKind,
        sourceLabelKo,
        matchedNameEn: EN_CANONICAL_EXCHANGE.get(qKey) ?? quoteName,
        change24h: null,
        trendPoints: [],
        minEx: quote.minEx,
        maxEx: quote.maxEx,
        tradedVolume: quote.volume,
      };
    }
  }
  return null;
}

/**
 * Resolves an instant exchange/currency/omen/fragment unit price from GGG Currency Exchange
 * and `marketRates` (`craftPrices` + `craftPriceDetails` + `items`) in both Korean and English.
 */
export function resolveExchangeMarketQuote(params: {
  name: string;
  baseType?: string;
  gemLevel?: number | null;
  marketRates?: MarketRatesPayload | null;
  craftExchange?: ExchangeHour | null;
  league?: string;
  nowMs?: number;
}): ResolvedExchangeQuote | null {
  const { name, baseType, gemLevel, marketRates, craftExchange, league, nowMs } = params;
  const candidates = buildExchangeCandidateKeys(name, baseType, gemLevel);
  if (candidates.length === 0) return null;
  const candidateSet = new Set(candidates);

  // 0. Base numeraire: Exalted Orb is always 1 Ex.
  if (candidates.some(isExaltedBaseKey)) {
    return {
      priceEx: 1,
      isLive: true,
      sourceKind: 'base_currency',
      sourceLabelKo: '기준 화폐 (1 Ex)',
      matchedNameEn: 'Exalted Orb',
      change24h: 0,
      trendPoints: [],
      volumeLevel: '높음',
    };
  }

  const targetLeague = (league ?? marketRates?.league ?? '').trim().toLowerCase();
  const craftExchangeMatchesLeague = Boolean(
    craftExchange && (!targetLeague || craftExchange.league.trim().toLowerCase() === targetLeague),
  );
  const craftExchangeFresh =
    craftExchangeMatchesLeague && isFreshCraftExchangeHour(craftExchange!.hour, nowMs);

  // 1. Fresh official GGG hourly Currency Exchange quote (only if within recent hours)
  if (craftExchangeFresh && craftExchange) {
    const freshGggQuote = matchCraftExchangeQuote(craftExchange, candidateSet, true);
    if (freshGggQuote) return freshGggQuote;
  }

  if (marketRates) {
    const ratesLive = Boolean(marketRates.isLive);
    const sourceKind: ExchangeQuoteSourceKind = ratesLive ? 'live_market' : 'snapshot';
    const sourceLabelKo = ratesLive ? '화폐 거래소 즉시 시세' : '오프라인 참고 시세';

    // 2. Live/snapshot `marketRates.items` (includes curated + expanded rows, with stripped Korean display notes)
    for (const row of marketRates.items ?? []) {
      if (!Number.isFinite(row.priceEx) || row.priceEx <= 0) continue;
      const enKey = normalizeLookupKey(row.nameEn ?? '');
      const koKey = normalizeLookupKey(row.nameKo ?? '');
      const koStripped = normalizeLookupKey(stripMarketDisplayNote(row.nameKo ?? ''));
      if (
        (enKey && candidateSet.has(enKey)) ||
        (koKey && candidateSet.has(koKey)) ||
        (koStripped && candidateSet.has(koStripped))
      ) {
        return {
          priceEx: row.priceEx,
          isLive: ratesLive,
          sourceKind,
          sourceLabelKo,
          matchedNameEn: row.nameEn ?? (enKey ? EN_CANONICAL_EXCHANGE.get(enKey) ?? null : null),
          change24h: typeof row.change24h === 'number' && Number.isFinite(row.change24h) ? row.change24h : null,
          trendPoints: Array.isArray(row.trend) ? row.trend : [],
          volumeLevel: row.volumeLevel,
        };
      }
    }

    // 3. Full `marketRates.craftPrices` map (covers ALL poe.ninja / poe2scout Ritual Omens, Fragments,
    //    Essences, Catalysts, Runes, Soul Cores, Uncut Gems, Idols, Alloys, and Forgemarks)
    const craftPrices = marketRates.craftPrices;
    const craftDetails = marketRates.craftPriceDetails;
    if (craftPrices) {
      // Fast direct lookup first (keys from `mergeMarketPrices` are normalized lowercase)
      for (const key of candidates) {
        const direct = craftPrices[key];
        if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) {
          const detail = craftDetails?.[key];
          return {
            priceEx: Math.round(direct * 100) / 100,
            isLive: ratesLive,
            sourceKind,
            sourceLabelKo,
            matchedNameEn: EN_CANONICAL_EXCHANGE.get(key) ?? key,
            change24h: typeof detail?.change24h === 'number' && Number.isFinite(detail.change24h) ? detail.change24h : null,
            trendPoints: Array.isArray(detail?.trend) ? detail.trend : [],
            volumeLevel: detail?.volumeLevel,
          };
        }
      }
      // Case-insensitive fallback if a caller injected mixed-case `craftPrices` keys
      for (const [rawKey, rawPrice] of Object.entries(craftPrices)) {
        if (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || rawPrice <= 0) continue;
        const norm = normalizeLookupKey(rawKey);
        if (!norm || !candidateSet.has(norm)) continue;
        const detail = craftDetails?.[norm] ?? craftDetails?.[rawKey];
        return {
          priceEx: Math.round(rawPrice * 100) / 100,
          isLive: ratesLive,
          sourceKind,
          sourceLabelKo,
          matchedNameEn: EN_CANONICAL_EXCHANGE.get(norm) ?? rawKey,
          change24h: typeof detail?.change24h === 'number' && Number.isFinite(detail.change24h) ? detail.change24h : null,
          trendPoints: Array.isArray(detail?.trend) ? detail.trend : [],
          volumeLevel: detail?.volumeLevel,
        };
      }
    }
  }

  // 4. Historical (stale) `craftExchange` fallback — reference only (`isLive: false`), never overrides live marketRates.
  if (craftExchangeMatchesLeague && !craftExchangeFresh && craftExchange) {
    return matchCraftExchangeQuote(craftExchange, candidateSet, false);
  }

  return null;
}

/** Resolves all normalized lowercase English/Korean candidate keys for a Unique item name. */
export function resolveUniqueNameCandidates(itemName: string): string[] {
  const out = new Set<string>();
  const norm = normalizeLookupKey(itemName);
  if (!norm) return [];
  out.add(norm);
  const stripped = normalizeLookupKey(stripMarketDisplayNote(itemName));
  if (stripped) out.add(stripped);
  const mappedEn = KO_TO_EN_UNIQUE.get(norm) ?? KO_TO_EN_UNIQUE.get(stripped);
  if (mappedEn) out.add(mappedEn);
  return [...out];
}

/** Classifies a resolved Exalt price into a quick scan value tier for Ritual Altar triage. */
export function classifyQuickValueTier(priceEx: number | null, divineExRate: number): QuickValueTier | null {
  if (priceEx === null || !Number.isFinite(priceEx) || priceEx <= 0) return null;
  const divThreshold = divineExRate > 0 ? divineExRate : 100;
  if (priceEx >= divThreshold) {
    return { id: 'divine', labelKo: '신성급', tone: 'gold' };
  }
  if (priceEx >= Math.max(40, Math.round(divThreshold * 0.4))) {
    return { id: 'high', labelKo: '고가', tone: 'jade' };
  }
  if (priceEx >= 12) {
    return { id: 'mid', labelKo: '중가', tone: 'steel' };
  }
  return { id: 'low', labelKo: '소액', tone: 'muted' };
}

export interface RitualTributeEfficiency {
  tributeCost: number;
  exPer1kTribute: number;
  deferCostEstimate: number;
  verdictKo: string;
  tone: 'gold' | 'jade' | 'steel' | 'muted';
}

/**
 * Computes Exalted Orb return per 1,000 Ritual Tribute + approximate 15% deferral fee
 * so farmers can compare two Ritual Altar rewards objectively in seconds.
 */
export function computeRitualTributeEfficiency(
  totalValueEx: number | null,
  tributeCost: number,
): RitualTributeEfficiency | null {
  if (
    totalValueEx === null ||
    !Number.isFinite(totalValueEx) ||
    totalValueEx <= 0 ||
    !Number.isFinite(tributeCost) ||
    tributeCost <= 0
  ) {
    return null;
  }
  const exPer1k = Math.round((totalValueEx / tributeCost) * 1000 * 10) / 10;
  const deferCostEstimate = Math.max(1, Math.ceil(tributeCost * 0.15));
  if (exPer1k >= 25) {
    return { tributeCost, exPer1kTribute: exPer1k, deferCostEstimate, verdictKo: '최우선 구매/유예', tone: 'gold' };
  }
  if (exPer1k >= 10) {
    return { tributeCost, exPer1kTribute: exPer1k, deferCostEstimate, verdictKo: '효율 우수', tone: 'jade' };
  }
  if (exPer1k >= 4) {
    return { tributeCost, exPer1kTribute: exPer1k, deferCostEstimate, verdictKo: '보통', tone: 'steel' };
  }
  return { tributeCost, exPer1kTribute: exPer1k, deferCostEstimate, verdictKo: '공물 대비 낮음', tone: 'muted' };
}
