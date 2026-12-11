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

const BLOODVIAL_CATEGORIES: Readonly<Record<Exclude<BloodvialId, 'none'>, readonly ItemCategory[]>> = {
  komaki: ['bow', 'crossbow', 'claw', 'axe', 'sword', 'flail', 'talisman', 'trap', 'spear', 'quarterstaff',
    'wand', 'mace', 'staff', 'dagger', 'sceptre', 'quiver'],
  eldra: ['body_armour', 'helmet', 'gloves', 'boots', 'belt', 'shield', 'focus'],
  rithva: ['amulet', 'ring'],
  sevira: ['amulet', 'belt'],
};

function bloodvialSupportsCategory(vial: BloodvialId, category: ItemCategory): boolean {
  return vial === 'none' || BLOODVIAL_CATEGORIES[vial].includes(category);
}

function itemSpawnTags(item: ParsedItem): Set<string> {
  const itemTag = categorySpawnTag(item.category);
  const tags = new Set(['default', ...(itemTag ? [itemTag] : [])]);
  const defences = [
    /^(?:Armour|방어도)\s*:/im.test(item.rawText) ? 'str' : '',
    /^(?:Evasion(?: Rating)?|회피(?: 등급)?)\s*:/im.test(item.rawText) ? 'dex' : '',
    /^(?:Energy Shield|에너지 보호막)\s*:/im.test(item.rawText) ? 'int' : '',
  ].filter(Boolean);
  if (defences.length > 0) tags.add(`${defences.join('_')}_armour`);
  return tags;
}

function bloodforgedCandidates(item: ParsedItem, vial: BloodvialId): ModPoolEntry[] {
  if (!bloodvialSupportsCategory(vial, item.category)) return [];
  const factionTag = BLOODVIALS.find(entry => entry.id === vial)?.factionTag;
  const itemTag = categorySpawnTag(item.category);
  if (!factionTag || !itemTag) return [];
  const itemTags = itemSpawnTags(item);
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
    categories: [item.category],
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
  const vialInfo = bloodvial === 'none' ? null : BLOODVIALS.find(entry => entry.id === bloodvial) ?? null;
  const materialNameKo = vialInfo?.nameKo ?? matInfo.nameKo;
  const materialNameEn = vialInfo?.nameEn ?? matInfo.nameEn;

  if (item.rarity !== 'Rare') {
    return {
      material,
      materialNameKo,
      materialNameEn,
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
      materialNameKo,
      materialNameEn,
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
      materialNameKo,
      materialNameEn,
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

  if (item.category === 'unknown') {
    return {
      material,
      materialNameKo,
      materialNameEn,
      eligible: false,
      ineligibleReasonKo: '지원하지 않는 장비 종류라 각인 재료와 후보를 확인할 수 없습니다.',
      ineligibleReasonEn: 'This item category is not supported for Forgemark appraisal.',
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

  if (!bloodvialSupportsCategory(bloodvial, item.category)) {
    return {
      material,
      materialNameKo,
      materialNameEn,
      eligible: false,
      ineligibleReasonKo: '선택한 피 약병은 이 무기·방어구 종류에 사용할 수 없습니다.',
      ineligibleReasonEn: 'The selected Bloodvial cannot be used on this item category.',
      targetSlot: 'suffix',
      probabilityKnown: false,
      hitProbability: 0,
      highValueProbability: 0,
      expectedAttempts: 0,
      totalWeight: 0,
      verdict: 'SKIP',
      candidates: [],
    };
  }
  if (bloodvial !== 'none' && markedMod?.slot !== 'suffix') {
    return {
      material,
      materialNameKo,
      materialNameEn,
      eligible: false,
      ineligibleReasonKo: '피 약병은 접미 옵션을 교체할 때만 사용할 수 있습니다.',
      ineligibleReasonEn: 'A Bloodvial can only replace a suffix modifier.',
      targetSlot: 'suffix',
      probabilityKnown: false,
      hitProbability: 0,
      highValueProbability: 0,
      expectedAttempts: 0,
      totalWeight: 0,
      verdict: 'SKIP',
      candidates: [],
    };
  }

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
  const pool = bloodforgedCandidates(item, bloodvial)
    .filter(entry => entry.minIlvl <= item.itemLevel);
  if (pool.length === 0) {
    if (bloodvial !== 'none') {
      return {
        material,
        materialNameKo,
        materialNameEn,
        eligible: false,
        ineligibleReasonKo: '이 장비 종류와 아이템 레벨에서 확인된 피 약병 후보가 없습니다.',
        ineligibleReasonEn: 'No Bloodvial candidate is verified for this item category and item level.',
        targetSlot: 'suffix',
        probabilityKnown: false,
        hitProbability: 0,
        highValueProbability: 0,
        expectedAttempts: 0,
        totalWeight: 0,
        verdict: 'SKIP',
        candidates: [],
      };
    }
    return {
      material,
      materialNameKo,
      materialNameEn,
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
    materialNameKo,
    materialNameEn,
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
