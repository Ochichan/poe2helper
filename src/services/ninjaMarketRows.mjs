import exchangeItems from '../data/exchangeItems10.json' with { type: 'json' };
import forgemarks from '../data/exchangeForgemarks.json' with { type: 'json' };

export const NINJA_EXTRA_MARKETS = {
  Forgemarks: { category: 'conquest', endpoint: 'exchange/current/overview' },
  Verisium: { category: 'verisium', endpoint: 'exchange/current/overview' },
  UniqueTablets: { category: 'tablets', endpoint: 'stash/current/item/overview' },
  PrecursorTablets: { category: 'tablets', endpoint: 'stash/current/item/overview' },
  UniqueSanctumRelics: { category: 'relics', endpoint: 'stash/current/item/overview' },
};

const exchangeNames = new Map(Object.values(exchangeItems).map(item => [item.nameEn, item.nameKo]));
const forgemarkByNinjaId = new Map(Object.values(forgemarks).map(item => [item.ninjaId, item]));
const existingIds = {
  'bloodvial-of-komaki': 'vial-komaki',
  'bloodvial-of-eldra': 'vial-eldra',
  'bloodvial-of-rithva': 'vial-rithva',
  'bloodvial-of-sevira': 'vial-sevira',
  'crimson-iron': 'crimson-iron',
  'scarlet-hide': 'scarlet-hide',
  'vermilion-gold': 'vermilion-gold',
};
const rarityKo = { Normal: '일반', Magic: '마법', Rare: '희귀' };

// A valid empty market is cacheable. A transport failure or unusable
// nonempty feed must allow the next user-initiated lookup to recover.
export function marketReadFailed(payload, rows) {
  return !Array.isArray(payload?.lines) || (payload.lines.length > 0 && rows.length === 0);
}

export function parseNinjaMarketRows(payload, type) {
  const { category, endpoint } = NINJA_EXTRA_MARKETS[type];
  const isStash = endpoint.startsWith('stash/');
  const rate = payload?.core?.primary === 'exalted' ? 1 : payload?.core?.rates?.exalted;
  if (!Number.isFinite(rate) || rate <= 0 || !Array.isArray(payload?.lines)) return [];
  const metadata = new Map((Array.isArray(payload.items) ? payload.items : []).map(item => [item?.id, item]));
  const rows = new Map();
  for (const line of payload.lines) {
    const priceEx = line?.primaryValue * rate;
    if (typeof line?.primaryValue !== 'number' || !Number.isFinite(priceEx) || priceEx <= 0) continue;
    const rawId = isStash ? line.detailsId || line.itemId || line.id : line.id;
    const rawName = isStash ? line.name : metadata.get(rawId)?.name;
    if (rawId == null || typeof rawName !== 'string' || !rawName.trim()) continue;
    const variant = isStash && typeof line.variant === 'string' ? line.variant : '';
    const suffix = variant ? ` (${variant})` : '';
    const localizedSuffix = variant ? ` (${rarityKo[variant] ?? variant})` : '';
    const nameKo = type === 'Forgemarks' ? forgemarkByNinjaId.get(rawId)?.nameKo ?? rawName
      : type === 'Verisium' ? exchangeNames.get(rawName) ?? rawName : rawName;
    const existingId = type === 'Forgemarks' && Object.hasOwn(existingIds, rawId) ? existingIds[rawId] : null;
    const id = existingId ?? `ninja:${type}:${rawId}:${variant}:${line.corrupted ? 'corrupted' : ''}`;
    rows.set(id, {
      id,
      nameKo: nameKo + localizedSuffix + (line.corrupted ? ' (타락)' : ''),
      nameEn: rawName + suffix + (line.corrupted ? ' (Corrupted)' : ''),
      priceEx,
      category,
      trend: [],
      source: isStash ? 'poe.ninja 보관함 매물 추정' : 'poe.ninja 화폐 거래소',
    });
  }
  return [...rows.values()];
}
