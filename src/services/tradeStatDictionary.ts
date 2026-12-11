export interface TradeStatDictionaryEntry {
  id: string;
  group: string;
  textKo: string;
  textEn: string;
}

export interface TradeStatDictionaryPayload {
  source: string;
  count: number;
  pairs: TradeStatDictionaryEntry[];
}

const MAX_STAT_ENTRIES = 20_000;
const MAX_FIELD_LENGTH = 1_000;
let dictionaryPromise: Promise<readonly TradeStatDictionaryEntry[]> | null = null;

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** The file is canonical by stat ID even when the upstream response repeats rows in grouped sections. */
export function normalizeTradeStatDictionary(payload: TradeStatDictionaryPayload): TradeStatDictionaryEntry[] {
  if (!payload || !Array.isArray(payload.pairs) || payload.pairs.length > MAX_STAT_ENTRIES) {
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

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const VALUE_RANGE = '[+-]?\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:-|~|–)\\s*[+-]?\\d[\\d,]*(?:\\.\\d+)?)?';

export function tradeStatTemplateMatches(template: string, concreteText: string): boolean {
  if (!template.includes('#')) return template.trim().toLocaleLowerCase().includes(concreteText.trim().toLocaleLowerCase());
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
            : tradeStatTemplateMatches(entry.textKo, query) || tradeStatTemplateMatches(entry.textEn, query) ? 4
              : null;
    return score === null ? [] : [{ entry, score }];
  }).sort((a, b) => a.score - b.score || groupRank(a.entry.group) - groupRank(b.entry.group) || a.entry.id.localeCompare(b.entry.id))
    .slice(0, capped)
    .map(({ entry }) => entry);
}

export function loadTradeStatDictionary(): Promise<readonly TradeStatDictionaryEntry[]> {
  dictionaryPromise ??= fetch('/data/poe2-kakao-stats-ko.json')
    .then(async (response) => {
      if (!response.ok) throw new Error(`Trade2 stat dictionary HTTP ${response.status}`);
      return normalizeTradeStatDictionary(await response.json() as TradeStatDictionaryPayload);
    })
    .catch((error) => {
      dictionaryPromise = null;
      throw error;
    });
  return dictionaryPromise;
}
