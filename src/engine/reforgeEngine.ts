import bloodforgedSuffixes from '../data/bloodforgedSuffixes.json';
import { BLOODVIALS, FORGEMARK_MATERIALS } from '../data/reforgeData';
import type {
  BloodvialId,
  BuildReforgePreset,
  ForgemarkMaterialId,
  ItemCategory,
  ModPoolEntry,
  ParsedItem,
  ReforgeCandidateOdd,
  ReforgeEvaluation,
} from '../types/poe2';

export function resolveForgemarkMaterial(category: ItemCategory): ForgemarkMaterialId {
  if (['body_armour', 'helmet', 'gloves', 'boots', 'belt', 'shield', 'focus'].includes(category)) {
    return 'scarlet_hide';
  }
  if (['ring', 'amulet'].includes(category)) {
    return 'vermilion_gold';
  }
  return 'crimson_iron';
}

function categorySpawnTag(category: ItemCategory): string | null {
  if (category === 'quarterstaff') return 'warstaff';
  if (category === 'sceptre') return 'scepter';
  if (category === 'unknown' || category === 'quiver' || category === 'shield' || category === 'focus') return null;
  return category;
}

function bloodforgedCandidates(category: ItemCategory, vial: BloodvialId): ModPoolEntry[] {
  const factionTag = BLOODVIALS.find(entry => entry.id === vial)?.factionTag;
  const itemTag = categorySpawnTag(category);
  if (!factionTag || !itemTag) return [];
  const itemTags = new Set([itemTag, 'default']);
  return bloodforgedSuffixes.rows.filter(row => {
    if (!row.factionTags.includes(factionTag)) return false;
    const firstMatch = row.spawnWeights.find(weight => itemTags.has(weight.tag));
    return (firstMatch?.weight ?? 0) > 0;
  }).map(row => ({
    id: row.id,
    group: row.groups[0] ?? row.id,
    slot: 'suffix',
    labelKo: row.text ?? row.id,
    labelEn: row.text ?? row.id,
    minIlvl: row.level,
    weight: 0,
    tiers: 1,
    tags: row.factionTags,
    bloodvials: [vial],
    categories: [category],
    pattern: '',
  }));
}

export function evaluateReforge(
  item: ParsedItem,
  markedModId: string | null,
  preset: BuildReforgePreset,
  bloodvial: BloodvialId,
): ReforgeEvaluation {
  const material = resolveForgemarkMaterial(item.category);
  const matInfo = FORGEMARK_MATERIALS[material];

  if (item.rarity !== 'Rare') {
    return {
      material,
      materialNameKo: matInfo.nameKo,
      materialNameEn: matInfo.nameEn,
      eligible: false,
      ineligibleReasonKo: '희귀(Rare) 등급 아이템만 각인 재련이 가능합니다.',
      ineligibleReasonEn: 'Only Rare items can be Forgemarked.',
      targetSlot: 'any',
      probabilityKnown: false,
      hitProbability: 0,
      highValueProbability: 0,
      expectedAttempts: 0,
      totalWeight: 0,
      verdict: 'SKIP',
      candidates: [],
    };
  }

  if (item.corrupted) {
    return {
      material,
      materialNameKo: matInfo.nameKo,
      materialNameEn: matInfo.nameEn,
      eligible: false,
      ineligibleReasonKo: '타락(Corrupted)된 아이템은 각인 재련을 적용할 수 없습니다.',
      ineligibleReasonEn: 'Corrupted items cannot be Forgemarked.',
      targetSlot: 'any',
      probabilityKnown: false,
      hitProbability: 0,
      highValueProbability: 0,
      expectedAttempts: 0,
      totalWeight: 0,
      verdict: 'SKIP',
      candidates: [],
    };
  }

  if (item.hasFractured) {
    return {
      material,
      materialNameKo: matInfo.nameKo,
      materialNameEn: matInfo.nameEn,
      eligible: false,
      ineligibleReasonKo: '이미 분열(Fractured) 옵션이 있는 아이템은 재련 각인이 불가합니다 (아이템당 1회 제한).',
      ineligibleReasonEn: 'Already has a Fractured modifier (limit 1 per item).',
      targetSlot: 'any',
      probabilityKnown: false,
      hitProbability: 0,
      highValueProbability: 0,
      expectedAttempts: 0,
      totalWeight: 0,
      verdict: 'SKIP',
      candidates: [],
    };
  }

  const explicitMods = item.mods.filter((m) => m.kind === 'explicit');
  const markedMod = explicitMods.find((m) => m.id === markedModId) ?? explicitMods[explicitMods.length - 1] ?? null;
  const remainingMods = explicitMods.filter((m) => m.id !== markedMod?.id);

  const remainingPrefixes = remainingMods.filter((m) => m.slot === 'prefix').length;
  const remainingSuffixes = remainingMods.filter((m) => m.slot === 'suffix').length;

  let targetSlot: 'prefix' | 'suffix' | 'any' = 'any';
  if (remainingPrefixes >= 3 && remainingSuffixes < 3) {
    targetSlot = 'suffix';
  } else if (remainingSuffixes >= 3 && remainingPrefixes < 3) {
    targetSlot = 'prefix';
  }

  void preset;
  // The bilingual ConquerorsCurrencyTypes rows pin each vial to one faction tag. The
  // ordered 0/1 spawn flags can then answer candidate eligibility for known item tags,
  // but still do not provide outcome frequencies.
  const pool = bloodforgedCandidates(item.category, bloodvial)
    .filter(entry => entry.minIlvl <= item.itemLevel);
  if (pool.length === 0) {
    return {
      material,
      materialNameKo: matInfo.nameKo,
      materialNameEn: matInfo.nameEn,
      eligible: true,
      targetSlot,
      probabilityKnown: false,
      hitProbability: 0,
      highValueProbability: 0,
      expectedAttempts: 0,
      totalWeight: 0,
      verdict: 'SKIP',
      candidates: [],
    };
  }

  const candidates: ReforgeCandidateOdd[] = pool
    .map((mod) => ({
      mod,
      probability: null,
      isDesired: preset.desiredGroups.includes(mod.group),
      isHighValue: preset.highValueGroups.includes(mod.group),
    }))
    .sort((a, b) => {
      if (a.isHighValue !== b.isHighValue) return a.isHighValue ? -1 : 1;
      if (a.isDesired !== b.isDesired) return a.isDesired ? -1 : 1;
      return a.mod.id.localeCompare(b.mod.id);
    });

  return {
    material,
    materialNameKo: matInfo.nameKo,
    materialNameEn: matInfo.nameEn,
    eligible: true,
    targetSlot,
    probabilityKnown: false,
    hitProbability: 0,
    highValueProbability: 0,
    expectedAttempts: 0,
    totalWeight: 0,
    verdict: 'SKIP',
    candidates,
  };
}
