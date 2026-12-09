import { FORGEMARK_MATERIALS, MOD_POOL } from '../data/reforgeData';
import type {
  BloodvialId,
  BuildReforgePreset,
  ForgemarkMaterialId,
  ItemCategory,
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

function mapCategoryToPoolKey(category: ItemCategory): ItemCategory {
  if (category === 'helmet' || category === 'belt' || category === 'shield' || category === 'focus') {
    return 'body_armour';
  }
  if (category === 'mace' || category === 'dagger') return 'spear';
  if (category === 'staff' || category === 'sceptre') return 'wand';
  if (category === 'quiver' || category === 'unknown') return 'bow';
  return category;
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
  const remainingGroups = new Set(remainingMods.map((m) => m.group));

  const remainingPrefixes = remainingMods.filter((m) => m.slot === 'prefix').length;
  const remainingSuffixes = remainingMods.filter((m) => m.slot === 'suffix').length;

  let targetSlot: 'prefix' | 'suffix' | 'any' = 'any';
  if (remainingPrefixes >= 3 && remainingSuffixes < 3) {
    targetSlot = 'suffix';
  } else if (remainingSuffixes >= 3 && remainingPrefixes < 3) {
    targetSlot = 'prefix';
  }

  const effectiveCategory: ItemCategory = mapCategoryToPoolKey(item.category);

  let pool = MOD_POOL.filter((entry) => {
    if (!entry.categories.includes(effectiveCategory)) return false;
    if (entry.minIlvl > item.itemLevel) return false;
    if (remainingGroups.has(entry.group)) return false;
    if (targetSlot !== 'any' && entry.slot !== targetSlot) return false;
    return true;
  });

  if (bloodvial !== 'none') {
    const vialFiltered = pool.filter((entry) => entry.bloodvials.includes(bloodvial));
    if (vialFiltered.length > 0) {
      pool = vialFiltered;
    }
  }

  const totalWeight = pool.reduce((sum, entry) => sum + entry.weight, 0);
  if (totalWeight <= 0) {
    return {
      material,
      materialNameKo: matInfo.nameKo,
      materialNameEn: matInfo.nameEn,
      eligible: true,
      targetSlot,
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
      probability: (mod.weight / totalWeight) * 100,
      isDesired: preset.desiredGroups.includes(mod.group),
      isHighValue: preset.highValueGroups.includes(mod.group),
    }))
    .sort((a, b) => {
      if (a.isHighValue !== b.isHighValue) return a.isHighValue ? -1 : 1;
      if (a.isDesired !== b.isDesired) return a.isDesired ? -1 : 1;
      return b.probability - a.probability;
    });

  const hitProbability = candidates
    .filter((c) => c.isDesired)
    .reduce((sum, c) => sum + c.probability, 0);

  const highValueProbability = candidates
    .filter((c) => c.isHighValue)
    .reduce((sum, c) => sum + c.probability, 0);

  const expectedAttempts = hitProbability > 0 ? Math.round((100 / hitProbability) * 10) / 10 : 0;

  let verdict: ReforgeEvaluation['verdict'] = 'SKIP';
  if (hitProbability >= 42 || highValueProbability >= 22) {
    verdict = 'GO';
  } else if (hitProbability >= 24 || highValueProbability >= 12) {
    verdict = 'RISKY';
  }

  return {
    material,
    materialNameKo: matInfo.nameKo,
    materialNameEn: matInfo.nameEn,
    eligible: true,
    targetSlot,
    hitProbability: Math.round(hitProbability * 10) / 10,
    highValueProbability: Math.round(highValueProbability * 10) / 10,
    expectedAttempts,
    totalWeight,
    verdict,
    candidates,
  };
}
