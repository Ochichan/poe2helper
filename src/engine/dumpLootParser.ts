/**
 * Bulk Dump Loot Parser (WP-12).
 * Parses raw KO/EN PoE 2 Ctrl+C item copy blocks (single or multi-item separated by blank lines
 * or `Item Class:` headers) AND compact text lines (`Divine Orb x2`, `엑잘티드 오브 15`) into
 * priced `MapRunLoot[]` entries with duplicate block detection.
 */
import type { MapRunLoot, MarketRatesPayload } from '../types/poe2';
import type { UniqueMarketSnapshot } from '../services/marketRates';

export interface ParsedDumpLootItem {
  id: string;
  name: string;
  nameEn?: string;
  rarity: 'Currency' | 'Unique' | 'Rare' | 'Magic' | 'Normal';
  itemClass: string;
  quantity: number;
  unitPriceEx: number | null;
  totalPriceEx: number | null;
  priceSource: 'market_rates' | 'unique_snapshot' | 'unpriced';
  marketItemId?: string;
  duplicateSkipped?: boolean;
  rawBlock?: string;
}

export interface DumpLootParseResult {
  items: ParsedDumpLootItem[];
  lootRecords: MapRunLoot[];
  totalEx: number;
  divineExRate: number;
  totalDiv: number;
  matchedCount: number;
  unpricedCount: number;
  duplicateBlockCount: number;
}

const KO_TO_EN_CURRENCY_ALIASES: Readonly<Record<string, string>> = {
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
  '완벽한 쥬얼러 오브': "perfect jeweller's orb",
  '완벽한 쥬얼러의 오브': "perfect jeweller's orb",
  '상급 쥬얼러 오브': "greater jeweller's orb",
  '상급 쥬얼러의 오브': "greater jeweller's orb",
  '하급 쥬얼러 오브': "lesser jeweller's orb",
  '하급 쥬얼러의 오브': "lesser jeweller's orb",
  '장인의 오브': "artificer's orb",
  '보석공의 프리즘': "gemcutter's prism",
  '유리직공의 방울': "glassblower's bauble",
  '방어구 장인의 고철': "armourer's scrap",
  '대장장이의 숫돌': "blacksmith's whetstone",
  '비전술사의 식각기': "arcanist's etcher",
  '증강의 오브': 'orb of augmentation',
  '확장의 오브': 'orb of augmentation',
  '진화의 오브': 'orb of transmutation',
  '변화의 오브': 'orb of alteration',
  '지혜의 두루마리': 'scroll of wisdom',
  '제왕의 파편': 'regal shard',
  '엑잘티드 파편': 'exalted shard',
  '기회의 파편': 'chance shard',
  '진화의 파편': 'transmutation shard',
  '균열 파편': 'breach splinter',
  '복제 파편': 'simulacrum splinter',
  '복제된 영토 파편': 'simulacrum splinter',
  '진홍철': 'crimson iron',
  '진홍 가죽': 'scarlet hide',
  '다홍색 가죽': 'scarlet hide',
  '주홍 금': 'vermilion gold',
  '주홍빛 골드': 'vermilion gold',
  '깎아내기 징조': 'omen of whittling',
  '좌측 고귀의 징조': 'omen of sinistral exaltation',
  '우측 고귀의 징조': 'omen of dextral exaltation',
  '좌측 소멸의 징조': 'omen of sinistral annulment',
  '우측 소멸의 징조': 'omen of dextral annulment',
  '좌측 말소의 징조': 'omen of sinistral erasure',
  '우측 말소의 징조': 'omen of dextral erasure',
  '육신의 에센스': 'essence of the body',
  '정신의 에센스': 'essence of the mind',
  '강화의 에센스': 'essence of enhancement',
  '마모의 에센스': 'essence of abrasion',
  '화염의 에센스': 'essence of flames',
  '얼음의 에센스': 'essence of ice',
  '전기의 에센스': 'essence of electricity',
  '폐허의 에센스': 'essence of ruin',
  '전투의 에센스': 'essence of battle',
  '마술의 에센스': 'essence of sorcery',
  '가속의 에센스': 'essence of haste',
  '무한의 에센스': 'essence of the infinite',
  '발작의 에센스': 'essence of hysteria',
  '섬망의 에센스': 'essence of delirium',
  '경악의 에센스': 'essence of horror',
  '광기의 에센스': 'essence of insanity',
  '추구의 에센스': 'essence of seeking',
  '심연의 에센스': 'essence of the abyss',
  '균열의 에센스': 'essence of the breach',
  '절연의 에센스': 'essence of insulation',
  '해동의 에센스': 'essence of thawing',
  '접지의 에센스': 'essence of grounding',
  '기민성의 에센스': 'essence of alacrity',
  '풍요의 에센스': 'essence of opulence',
  '지휘의 에센스': 'essence of command',
};

const CANONICAL_EN_DISPLAY: Readonly<Record<string, string>> = {
  'divine orb': 'Divine Orb',
  'mirror of kalandra': 'Mirror of Kalandra',
  'exalted orb': 'Exalted Orb',
  'chaos orb': 'Chaos Orb',
  'orb of annulment': 'Orb of Annulment',
  'orb of chance': 'Orb of Chance',
  'vaal orb': 'Vaal Orb',
  'regal orb': 'Regal Orb',
  'orb of alchemy': 'Orb of Alchemy',
  'fracturing orb': 'Fracturing Orb',
  "hinekora's lock": "Hinekora's Lock",
  "perfect jeweller's orb": "Perfect Jeweller's Orb",
  "greater jeweller's orb": "Greater Jeweller's Orb",
  "lesser jeweller's orb": "Lesser Jeweller's Orb",
  "artificer's orb": "Artificer's Orb",
  "gemcutter's prism": "Gemcutter's Prism",
  "glassblower's bauble": "Glassblower's Bauble",
  "armourer's scrap": "Armourer's Scrap",
  "blacksmith's whetstone": "Blacksmith's Whetstone",
  "arcanist's etcher": "Arcanist's Etcher",
  'orb of augmentation': 'Orb of Augmentation',
  'orb of transmutation': 'Orb of Transmutation',
  'orb of alteration': 'Orb of Alteration',
  'scroll of wisdom': 'Scroll of Wisdom',
  'breach splinter': 'Breach Splinter',
  'simulacrum splinter': 'Simulacrum Splinter',
  'crimson iron': 'Crimson Iron',
  'scarlet hide': 'Scarlet Hide',
  'vermilion gold': 'Vermilion Gold',
};

function resolveKoCurrencyAlias(normalizedKey: string): string | null {
  const direct = KO_TO_EN_CURRENCY_ALIASES[normalizedKey];
  if (direct) return direct;
  const tierMatch = normalizedKey.match(/^(하위|하급|상위|상급|완벽한)\s+(.+)$/);
  if (tierMatch) {
    const prefix =
      tierMatch[1] === '완벽한'
        ? 'perfect '
        : tierMatch[1] === '상위' || tierMatch[1] === '상급'
          ? 'greater '
          : 'lesser ';
    const baseEn = KO_TO_EN_CURRENCY_ALIASES[tierMatch[2]];
    if (baseEn) return `${prefix}${baseEn}`;
  }
  return null;
}

function formatCraftPriceDisplayEn(rawKey: string, normalizedKey: string): string {
  const canonical = CANONICAL_EN_DISPLAY[normalizedKey];
  if (canonical) return canonical;
  if (rawKey !== rawKey.toLowerCase()) return rawKey.trim();
  const minor = new Set(['of', 'the', 'to', 'and', 'in']);
  return normalizedKey
    .split(' ')
    .map((word, idx) => (idx > 0 && minor.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}

function normKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function buildPriceLookup(
  rates: MarketRatesPayload | null,
  uniqueSnapshot?: UniqueMarketSnapshot | null,
): {
  divineExRate: number;
  lookup: (name: string) => { priceEx: number; source: 'market_rates' | 'unique_snapshot'; marketItemId?: string; nameEn?: string } | null;
} {
  const byKey = new Map<string, { priceEx: number; marketItemId: string; nameEn?: string }>();
  let divineExRate = uniqueSnapshot?.divineExRate ?? 0;

  // Always seed Exalted Orb as the 1:1 base numeraire even when omitted from live rate tables.
  const exaltedEntry = { priceEx: 1, marketItemId: 'exalted', nameEn: 'Exalted Orb' };
  byKey.set('exalted orb', exaltedEntry);
  byKey.set('exalted', exaltedEntry);
  byKey.set('엑잘티드 오브', exaltedEntry);
  byKey.set('엑잘', exaltedEntry);

  for (const item of rates?.items ?? []) {
    if (!Number.isFinite(item.priceEx) || item.priceEx <= 0) continue;
    const entry = { priceEx: item.priceEx, marketItemId: item.id, nameEn: item.nameEn };
    if (item.nameEn) {
      const k = normKey(item.nameEn);
      byKey.set(k, entry);
      if (k === 'divine orb' && item.priceEx > 0) divineExRate = item.priceEx;
    }
    if (item.nameKo) byKey.set(normKey(item.nameKo), entry);
    byKey.set(normKey(item.id), entry);
  }

  for (const [rawKey, priceEx] of Object.entries(rates?.craftPrices ?? {})) {
    if (typeof priceEx !== 'number' || !Number.isFinite(priceEx) || priceEx <= 0) continue;
    const k = normKey(rawKey);
    if (!k) continue;
    if (k === 'divine orb' && (!divineExRate || divineExRate <= 0)) {
      divineExRate = priceEx;
    }
    if (byKey.has(k)) continue;
    const slug = k.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || k;
    byKey.set(k, {
      priceEx,
      marketItemId: slug,
      nameEn: formatCraftPriceDisplayEn(rawKey, k),
    });
  }
  if (!divineExRate || divineExRate <= 0) divineExRate = 80;

  const uniqueByKey = new Map<string, number>();
  if (uniqueSnapshot?.priceExByName) {
    for (const [rawKey, priceEx] of Object.entries(uniqueSnapshot.priceExByName)) {
      if (typeof priceEx === 'number' && Number.isFinite(priceEx) && priceEx > 0) {
        uniqueByKey.set(normKey(rawKey), priceEx);
      }
    }
  }

  return {
    divineExRate,
    lookup: (rawName: string) => {
      const k = normKey(rawName);
      const direct = byKey.get(k);
      if (direct) return { ...direct, source: 'market_rates' };
      const alias = resolveKoCurrencyAlias(k);
      if (alias) {
        const hit = byKey.get(alias);
        if (hit) return { ...hit, source: 'market_rates' };
      }
      const uPrice = uniqueByKey.get(k);
      if (typeof uPrice === 'number' && Number.isFinite(uPrice) && uPrice > 0) {
        return { priceEx: uPrice, source: 'unique_snapshot', nameEn: rawName };
      }
      return null;
    },
  };
}

function isPoeItemBlock(text: string): boolean {
  return /^(?:Item Class|아이템 종류|Rarity|아이템 희귀도):/mi.test(text);
}

function splitInputChunks(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  // Split multiple Ctrl+C blocks glued together starting with Item Class / 아이템 종류
  const headerSplit = trimmed.split(/(?=^(?:Item Class|아이템 종류):)/mi).map((s) => s.trim()).filter(Boolean);
  if (headerSplit.length > 1 || (headerSplit.length === 1 && isPoeItemBlock(headerSplit[0]))) {
    return headerSplit;
  }
  // Otherwise treat each non-empty line as a compact bulk entry (`Divine Orb x2`, `엑잘티드 오브 15`)
  return trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^#|^\/\//.test(line));
}

function parseSingleItemBlock(block: string): {
  name: string;
  itemClass: string;
  rarity: ParsedDumpLootItem['rarity'];
  quantity: number;
  isStackable: boolean;
  dedupeSig: string;
} | null {
  const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return null;

  const classMatch = block.match(/^(?:Item Class|아이템 종류):\s*(.+)$/mi);
  const rarityMatch = block.match(/^(?:Rarity|아이템 희귀도):\s*(.+)$/mi);
  const stackMatch = block.match(/^(?:Stack Size|스택 크기|중첩 크기):\s*([\d,]+)(?:\s*\/\s*[\d,]+)?/mi);

  const itemClass = classMatch?.[1]?.trim() ?? 'Unknown';
  const rarityRaw = (rarityMatch?.[1] ?? '').toLowerCase();
  const rarity: ParsedDumpLootItem['rarity'] =
    rarityRaw.includes('currency') || rarityRaw.includes('화폐')
      ? 'Currency'
      : rarityRaw.includes('unique') || rarityRaw.includes('고유')
        ? 'Unique'
        : rarityRaw.includes('rare') || rarityRaw.includes('희귀')
          ? 'Rare'
          : rarityRaw.includes('magic') || rarityRaw.includes('마법')
            ? 'Magic'
            : 'Normal';

  // Extract header name lines between Rarity and first `--------`
  const rarityIdx = lines.findIndex((l) => /^(?:Rarity|아이템 희귀도):/i.test(l));
  const sepIdx = lines.findIndex((l, i) => i > rarityIdx && /^-{4,}$/.test(l));
  const headerLines =
    rarityIdx >= 0
      ? lines.slice(rarityIdx + 1, sepIdx > rarityIdx ? sepIdx : Math.min(lines.length, rarityIdx + 3))
      : lines.slice(0, 2);

  const name = headerLines[0] ?? lines[0];
  if (!name) return null;
  const quantity = stackMatch ? Math.max(1, Number(stackMatch[1].replace(/,/g, '')) || 1) : 1;
  const isStackable = Boolean(stackMatch) || rarity === 'Currency' || /currency|화폐|splinter|파편|essence|에센스|omen|징조|catalyst|기폭제/i.test(itemClass);
  const dedupeSig = lines.filter((l) => !/^(?:Stack Size|스택 크기|중첩 크기):/i.test(l)).join('|');
  return { name, itemClass, rarity, quantity, isStackable, dedupeSig };
}

function parseCompactLine(line: string): { name: string; quantity: number } | null {
  // Formats: "Divine Orb x2", "2x Divine Orb", "신성한 오브 3개", "엑잘티드 오브: 15", "Chaos Orb * 10"
  const leadNum = line.match(/^(\d+(?:,\d+)*)\s*[xX×*개]?\s+(.+)$/);
  if (leadNum) {
    return { quantity: Math.max(1, Number(leadNum[1].replace(/,/g, ''))), name: leadNum[2].trim() };
  }
  const trailNum = line.match(/^(.+?)(?:\s*[xX×*:·]\s*|\s+)(\d+(?:,\d+)*)\s*개?$/);
  if (trailNum) {
    return { name: trailNum[1].trim(), quantity: Math.max(1, Number(trailNum[2].replace(/,/g, ''))) };
  }
  return { name: line.trim(), quantity: 1 };
}

export function parseDumpLootText(
  rawText: string,
  rates: MarketRatesPayload | null,
  uniqueSnapshot?: UniqueMarketSnapshot | null,
): DumpLootParseResult {
  const { divineExRate, lookup } = buildPriceLookup(rates, uniqueSnapshot);
  const chunks = splitInputChunks(rawText);
  const seenNonStackable = new Set<string>();
  const stackableAgg = new Map<string, ParsedDumpLootItem>();
  const singleItems: ParsedDumpLootItem[] = [];
  let duplicateBlockCount = 0;

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    if (isPoeItemBlock(chunk)) {
      const parsed = parseSingleItemBlock(chunk);
      if (!parsed) continue;
      if (!parsed.isStackable && seenNonStackable.has(parsed.dedupeSig)) {
        duplicateBlockCount += 1;
        continue;
      }
      if (!parsed.isStackable) seenNonStackable.add(parsed.dedupeSig);

      const price = lookup(parsed.name);
      if (parsed.isStackable) {
        const key = normKey(price?.nameEn ?? parsed.name);
        const existing = stackableAgg.get(key);
        if (existing) {
          existing.quantity += parsed.quantity;
          existing.totalPriceEx = existing.unitPriceEx !== null ? Number((existing.unitPriceEx * existing.quantity).toFixed(2)) : null;
        } else {
          const unit = price?.priceEx ?? null;
          stackableAgg.set(key, {
            id: `dump-${i + 1}`,
            name: parsed.name,
            nameEn: price?.nameEn,
            rarity: parsed.rarity,
            itemClass: parsed.itemClass,
            quantity: parsed.quantity,
            unitPriceEx: unit,
            totalPriceEx: unit !== null ? Number((unit * parsed.quantity).toFixed(2)) : null,
            priceSource: price?.source ?? 'unpriced',
            marketItemId: price?.marketItemId,
            rawBlock: chunk,
          });
        }
      } else {
        const unit = price?.priceEx ?? null;
        singleItems.push({
          id: `dump-${i + 1}`,
          name: parsed.name,
          nameEn: price?.nameEn,
          rarity: parsed.rarity,
          itemClass: parsed.itemClass,
          quantity: parsed.quantity,
          unitPriceEx: unit,
          totalPriceEx: unit !== null ? Number((unit * parsed.quantity).toFixed(2)) : null,
          priceSource: price?.source ?? 'unpriced',
          marketItemId: price?.marketItemId,
          rawBlock: chunk,
        });
      }
      continue;
    }

    const compact = parseCompactLine(chunk);
    if (!compact || !compact.name) continue;
    const price = lookup(compact.name);
    const key = normKey(price?.nameEn ?? compact.name);
    const existing = stackableAgg.get(key);
    if (existing) {
      existing.quantity += compact.quantity;
      existing.totalPriceEx = existing.unitPriceEx !== null ? Number((existing.unitPriceEx * existing.quantity).toFixed(2)) : null;
    } else {
      const unit = price?.priceEx ?? null;
      stackableAgg.set(key, {
        id: `dump-${i + 1}`,
        name: compact.name,
        nameEn: price?.nameEn,
        rarity: price?.source === 'unique_snapshot' ? 'Unique' : 'Currency',
        itemClass: price?.source === 'unique_snapshot' ? 'Unique Item' : 'Stackable Currency',
        quantity: compact.quantity,
        unitPriceEx: unit,
        totalPriceEx: unit !== null ? Number((unit * compact.quantity).toFixed(2)) : null,
        priceSource: price?.source ?? 'unpriced',
        marketItemId: price?.marketItemId,
      });
    }
  }

  const items = [...stackableAgg.values(), ...singleItems].sort(
    (a, b) => (b.totalPriceEx ?? -1) - (a.totalPriceEx ?? -1),
  );
  const nowIso = new Date().toISOString();
  const lootRecords: MapRunLoot[] = items.map((item, idx) => ({
    id: `loot-${Date.now()}-${idx + 1}`,
    name: item.name,
    quantity: item.quantity,
    snapshotUnitPriceEx: item.unitPriceEx,
    currentUnitPriceEx: item.unitPriceEx,
    soldTotalEx: null,
    priceUpdatedAt: item.unitPriceEx !== null ? nowIso : undefined,
    marketItemId: item.marketItemId,
  }));

  const totalEx = Number(items.reduce((sum, item) => sum + (item.totalPriceEx ?? 0), 0).toFixed(2));
  const matchedCount = items.filter((i) => i.priceSource !== 'unpriced').length;
  const unpricedCount = items.length - matchedCount;

  return {
    items,
    lootRecords,
    totalEx,
    divineExRate,
    totalDiv: Number((totalEx / divineExRate).toFixed(2)),
    matchedCount,
    unpricedCount,
    duplicateBlockCount,
  };
}
