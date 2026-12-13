export interface TradeStatDictionaryEntry {
  id: string;
  group: string;
  textKo: string;
  textEn: string;
  legacyOnly?: boolean;
}

export interface TradeStatDictionaryPayload {
  source: string;
  count: number;
  pairs: TradeStatDictionaryEntry[];
}

export interface TradeStatDictionary {
  entries: readonly TradeStatDictionaryEntry[];
  currentCount: number;
  legacyOnlyCount: number;
  historicalAvailable: boolean;
}

const MAX_STAT_ENTRIES = 20_000;
const MAX_FIELD_LENGTH = 1_000;
let dictionaryPromise: Promise<TradeStatDictionary> | null = null;

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** The file is canonical by stat ID even when the upstream response repeats rows in grouped sections. */
export function normalizeTradeStatDictionary(payload: TradeStatDictionaryPayload): TradeStatDictionaryEntry[] {
  if (!payload || !Array.isArray(payload.pairs) || payload.count !== payload.pairs.length || payload.pairs.length > MAX_STAT_ENTRIES) {
    throw new Error('Invalid Trade2 stat dictionary payload.');
  }
  const byId = new Map<string, TradeStatDictionaryEntry>();
  for (const raw of payload.pairs) {
    const entry = {
      id: clean(raw?.id),
      group: clean(raw?.group),
      textKo: clean(raw?.textKo),
      textEn: clean(raw?.textEn),
    };
    if (!entry.id || !entry.group || !entry.textKo || !entry.textEn
      || Object.values(entry).some((value) => value.length > MAX_FIELD_LENGTH)) {
      throw new Error('Invalid Trade2 stat dictionary entry.');
    }
    const previous = byId.get(entry.id);
    if (previous && (previous.group !== entry.group || previous.textKo !== entry.textKo || previous.textEn !== entry.textEn)) {
      throw new Error(`Conflicting Trade2 stat translations for ${entry.id}.`);
    }
    byId.set(entry.id, entry);
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Current official text wins by ID; historical-only IDs remain searchable as an explicit fallback. */
export function mergeTradeStatDictionaries(
  currentPayload: TradeStatDictionaryPayload,
  historicalPayload: TradeStatDictionaryPayload | null,
): TradeStatDictionary {
  const current = normalizeTradeStatDictionary(currentPayload);
  if (!current.length) throw new Error('Empty current Trade2 stat dictionary.');
  const currentIds = new Set(current.map((entry) => entry.id));
  let historical: TradeStatDictionaryEntry[] | null = null;
  if (historicalPayload) {
    try {
      historical = normalizeTradeStatDictionary(historicalPayload);
    } catch {
      // The independently versioned legacy asset is optional.
    }
  }
  const historicalOnly = (historical ?? [])
    .filter((entry) => !currentIds.has(entry.id))
    .map((entry) => ({ ...entry, legacyOnly: true as const }));
  return {
    entries: [...current, ...historicalOnly].sort((a, b) => a.id.localeCompare(b.id)),
    currentCount: current.length,
    legacyOnlyCount: historicalOnly.length,
    historicalAvailable: historical !== null,
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const VALUE_RANGE = '[+-]?\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:-|~|–)\\s*[+-]?\\d[\\d,]*(?:\\.\\d+)?)?';

export function tradeStatTemplateMatches(template: string, concreteText: string): boolean {
  if (!template.includes('#')) return template.trim().toLocaleLowerCase().includes(concreteText.trim().toLocaleLowerCase());
  // A numeric roll cannot add or remove letters. Skip compiling thousands of
  // impossible templates for a numeric ID or a pasted line in the other language.
  const koreanWord = template.match(/[가-힣]+/)?.[0];
  if (koreanWord ? !concreteText.includes(koreanWord) : /[가-힣]/.test(concreteText)) return false;
  if (/[a-z]/iu.test(template) !== /[a-z]/iu.test(concreteText)) return false;
  const source = template.split('#').map((part) => escapeRegExp(part).replace(/\s+/g, '\\s+')).join(`(?:${VALUE_RANGE})`);
  return new RegExp(`^\\s*${source}\\s*$`, 'iu').test(concreteText.trim());
}

export function searchTradeStats(
  dictionary: readonly TradeStatDictionaryEntry[],
  query: string,
  limit = 30,
): TradeStatDictionaryEntry[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  // Numeric placeholders match pasted values. A stat ID uses its own syntax.
  const hasPastedValue = /\d/.test(needle) && !/^[a-z]+\.[\w|.-]+$/.test(needle);
  const capped = Math.max(1, Math.min(100, Math.floor(limit)));
  const groupRank = (group: string) => group === 'explicit' ? 0 : group === 'implicit' ? 1 : group === 'rune' ? 2 : 3;
  return dictionary.flatMap((entry) => {
    const id = entry.id.toLocaleLowerCase();
    const ko = entry.textKo.toLocaleLowerCase();
    const en = entry.textEn.toLocaleLowerCase();
    const score = id === needle ? 0
      : id.includes(needle) ? 1
        : ko === needle || en === needle ? 2
          : ko.includes(needle) || en.includes(needle) || entry.group.toLocaleLowerCase().includes(needle) ? 3
            : hasPastedValue && (tradeStatTemplateMatches(entry.textKo, query) || tradeStatTemplateMatches(entry.textEn, query)) ? 4
              : null;
    return score === null ? [] : [{ entry, score }];
  }).sort((a, b) => a.score - b.score
    || Number(Boolean(a.entry.legacyOnly)) - Number(Boolean(b.entry.legacyOnly))
    || groupRank(a.entry.group) - groupRank(b.entry.group)
    || a.entry.id.localeCompare(b.entry.id))
    .slice(0, capped)
    .map(({ entry }) => entry);
}

async function fetchDictionary(url: string): Promise<TradeStatDictionaryPayload> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Trade2 stat dictionary HTTP ${response.status}`);
  return response.json() as Promise<TradeStatDictionaryPayload>;
}

export function loadTradeStatDictionary(): Promise<TradeStatDictionary> {
  dictionaryPromise ??= Promise.all([
    fetchDictionary('/data/poe2-kakao-stats-ko-current.json'),
    fetchDictionary('/data/poe2-kakao-stats-ko.json').catch(() => null),
  ])
    .then(([current, historical]) => mergeTradeStatDictionaries(current, historical))
    .catch((error) => {
      dictionaryPromise = null;
      throw error;
    });
  return dictionaryPromise;
}
