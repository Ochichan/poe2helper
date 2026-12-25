import { BLOODMARKED_MOD_KO_BY_ID } from '../data/bloodforgedSkills';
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

export const BLOODFORGED_SOURCE_VERSION = bloodforgedSuffixes.gameVersion;
export const BLOODFORGED_CANDIDATE_COUNT = bloodforgedSuffixes.rows.length;

export function resolveForgemarkMaterial(category: ItemCategory): ForgemarkMaterialId {
  if (FORGEMARK_MATERIALS.scarlet_hide.categories.includes(category)) {
    return 'scarlet_hide';
  }
  if (FORGEMARK_MATERIALS.vermilion_gold.categories.includes(category)) {
    return 'vermilion_gold';
  }
  return 'crimson_iron';
}

function categorySpawnTag(category: ItemCategory): string | null {
  if (category === 'quarterstaff') return 'warstaff';
  if (category === 'unknown' || category === 'quiver') return null;
  return category;
}

const BLOODVIAL_CATEGORIES: Readonly<Record<Exclude<BloodvialId, 'none'>, readonly ItemCategory[]>> = {
  komaki: FORGEMARK_MATERIALS.crimson_iron.categories.filter(category => category !== 'quiver'),
  eldra: FORGEMARK_MATERIALS.scarlet_hide.categories.filter(category => category !== 'belt'),
  rithva: FORGEMARK_MATERIALS.vermilion_gold.categories,
  sevira: ['amulet', 'belt'],
};

function bloodvialSupportsCategory(vial: BloodvialId, category: ItemCategory): boolean {
  return vial === 'none' || BLOODVIAL_CATEGORIES[vial].includes(category);
}

type BloodforgedBaseTagGroup = (typeof bloodforgedSuffixes.baseTagGroups)[number];
const baseTagGroupsByName = new Map<string, BloodforgedBaseTagGroup[]>();
for (const group of bloodforgedSuffixes.baseTagGroups) {
  for (const key of new Set(group.names.map(name => name.trim().toLowerCase()))) {
    const entries = baseTagGroupsByName.get(key) ?? [];
    entries.push(group);
    baseTagGroupsByName.set(key, entries);
  }
}

function explicitHandTag(itemClass: string): 'one_hand_weapon' | 'two_hand_weapon' | null {
  if (/\bone[ -]?hand(?:ed)?\b|한손/i.test(itemClass)) return 'one_hand_weapon';
  if (/\btwo[ -]?hand(?:ed)?\b|양손/i.test(itemClass)) return 'two_hand_weapon';
  return null;
}

function itemSpawnTags(item: ParsedItem): { tags: Set<string>; handKnown: boolean } {
  const itemTag = categorySpawnTag(item.category);
  const tags = new Set(['default', ...(itemTag ? [itemTag] : [])]);
  const handTag = explicitHandTag(item.itemClass);
  const groups = baseTagGroupsByName.get(item.baseType.trim().toLowerCase()) ?? [];
  const matches = groups.filter(group =>
    (!itemTag || group.tags.includes(itemTag)) && (!handTag || group.tags.includes(handTag)),
  );
  if (handTag && (!groups.length || matches.length)) tags.add(handTag);
  if (matches.length === 1) {
    for (const tag of matches[0].tags) tags.add(tag);
  }
  return { tags, handKnown: tags.has('one_hand_weapon') || tags.has('two_hand_weapon') };
}

function bloodforgedCandidates(item: ParsedItem, vial: BloodvialId): ModPoolEntry[] {
  if (!bloodvialSupportsCategory(vial, item.category)) return [];
  const factionTag = BLOODVIALS.find(entry => entry.id === vial)?.factionTag;
  if (!factionTag) return [];
  const { tags: itemTags, handKnown } = itemSpawnTags(item);
  return bloodforgedSuffixes.rows.filter(row => {
    if (!row.factionTags.includes(factionTag)) return false;
    const firstMatch = row.spawnWeights.find(weight => itemTags.has(weight.tag));
    if (item.category === 'sword' && !handKnown && row.spawnWeights.some(weight => weight.tag === 'one_hand_weapon')) {
      return false;
    }
    return (firstMatch?.weight ?? 0) > 0;
  }).map(row => ({
    id: row.id,
    group: row.groups[0] ?? row.id,
    slot: 'suffix',
    labelKo: BLOODMARKED_MOD_KO_BY_ID[row.id] ?? row.text ?? row.id,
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
  const appraisal = {
    material, materialNameKo, materialNameEn, eligibilityKnown: true,
    probabilityKnown: false, hitProbability: null, highValueProbability: null,
    expectedAttempts: null, totalWeight: null, verdict: 'SKIP',
  } as const;

  if (item.rarity !== 'Rare') {
    return {
      ...appraisal,
      eligible: false,
      ineligibleReasonKo: '희귀(Rare) 등급 아이템만 각인 재련이 가능합니다.',
      ineligibleReasonEn: 'Only Rare items can be Forgemarked.',
      targetSlot: 'any',
      candidates: [],
    };
  }

  if (item.corrupted) {
    return {
      ...appraisal,
      eligible: false,
      ineligibleReasonKo: '타락(Corrupted)된 아이템은 각인 재련을 적용할 수 없습니다.',
      ineligibleReasonEn: 'Corrupted items cannot be Forgemarked.',
      targetSlot: 'any',
      candidates: [],
    };
  }

  if (item.hasFractured) {
    return {
      ...appraisal,
      eligible: false,
      ineligibleReasonKo: '이미 분열(Fractured) 옵션이 있는 아이템은 재련 각인이 불가합니다 (아이템당 1회 제한).',
      ineligibleReasonEn: 'Already has a Fractured modifier (limit 1 per item).',
      targetSlot: 'any',
      candidates: [],
    };
  }

  if (item.category === 'unknown') {
    return {
      ...appraisal,
      eligible: false,
      eligibilityKnown: false,
      ineligibleReasonKo: '지원하지 않는 장비 종류라 각인 재료와 후보를 확인할 수 없습니다.',
      ineligibleReasonEn: 'This item category is not supported for Forgemark appraisal.',
      targetSlot: 'any',
      candidates: [],
    };
  }

  const explicitMods = item.mods.filter((m) => m.kind === 'explicit');
  if (explicitMods.length === 0) {
    return {
      ...appraisal,
      eligible: false,
      ineligibleReasonKo: '각인할 명시 속성이 하나도 없습니다.',
      ineligibleReasonEn: 'The item has no explicit modifier to Forgemark.',
      targetSlot: bloodvial === 'none' ? 'any' : 'suffix',
      candidates: [],
    };
  }

  const itemLevelKnown = item.itemLevelKnown !== false
    && Number.isSafeInteger(item.itemLevel)
    && item.itemLevel > 0;
  if (!itemLevelKnown) {
    return {
      ...appraisal,
      eligible: false,
      eligibilityKnown: false,
      ineligibleReasonKo: '아이템 레벨을 확인할 수 없어 각인 자격을 판정할 수 없습니다.',
      ineligibleReasonEn: 'The item level is missing or invalid, so Forgemark eligibility cannot be verified.',
      targetSlot: bloodvial === 'none' ? 'any' : 'suffix',
      candidates: [],
    };
  }

  if (bloodvial === 'none' && item.itemLevel > 64) {
    return {
      ...appraisal,
      eligible: false,
      ineligibleReasonKo: '기본 각인 재료는 아이템 레벨 64 이하의 희귀 장비에만 사용할 수 있습니다.',
      ineligibleReasonEn: 'A standard Forgemark can only be used on Rare equipment of item level 64 or below.',
      targetSlot: 'any',
      candidates: [],
    };
  }

  if (bloodvial !== 'none' && item.itemLevel < 65) {
    return {
      ...appraisal,
      eligible: false,
      ineligibleReasonKo: '피 약병은 아이템 레벨 65 이상의 희귀 장비에만 사용할 수 있습니다.',
      ineligibleReasonEn: 'A Bloodvial can only be used on Rare equipment of item level 65 or above.',
      targetSlot: 'suffix',
      candidates: [],
    };
  }

  const markedMod = explicitMods.find((m) => m.id === markedModId) ?? explicitMods[explicitMods.length - 1] ?? null;
  const remainingMods = explicitMods.filter((m) => m.id !== markedMod?.id);

  if (!bloodvialSupportsCategory(bloodvial, item.category)) {
    return {
      ...appraisal,
      eligible: false,
      ineligibleReasonKo: '선택한 피 약병은 이 무기·방어구 종류에 사용할 수 없습니다.',
      ineligibleReasonEn: 'The selected Bloodvial cannot be used on this item category.',
      targetSlot: 'suffix',
      candidates: [],
    };
  }
  if (bloodvial !== 'none' && markedMod?.slot !== 'suffix') {
    return {
      ...appraisal,
      eligible: false,
      ineligibleReasonKo: '피 약병은 접미 옵션을 교체할 때만 사용할 수 있습니다.',
      ineligibleReasonEn: 'A Bloodvial can only replace a suffix modifier.',
      targetSlot: 'suffix',
      candidates: [],
    };
  }

  const remainingPrefixes = remainingMods.filter((m) => m.slot === 'prefix').length;
  const remainingSuffixes = remainingMods.filter((m) => m.slot === 'suffix').length;

  let targetSlot: 'prefix' | 'suffix' | 'any' = bloodvial === 'none' ? 'any' : 'suffix';
  if (bloodvial === 'none') {
    if (remainingPrefixes >= 3 && remainingSuffixes < 3) {
      targetSlot = 'suffix';
    } else if (remainingSuffixes >= 3 && remainingPrefixes < 3) {
      targetSlot = 'prefix';
    }
  }

  // The bilingual ConquerorsCurrencyTypes rows pin each vial to one faction tag. The
  // ordered 0/1 spawn flags can then answer candidate eligibility for known item tags,
  // but still do not provide outcome frequencies.
  const pool = bloodforgedCandidates(item, bloodvial)
    .filter(entry => entry.minIlvl <= item.itemLevel);
  if (pool.length === 0) {
    if (bloodvial !== 'none') {
      return {
        ...appraisal,
        eligible: false,
        eligibilityKnown: false,
        ineligibleReasonKo: `약병의 장비 종류·레벨 조건을 충족합니다. ${BLOODFORGED_SOURCE_VERSION} 원본에서 이 장비에 붙는 접미어를 확인하지 못했습니다.`,
        ineligibleReasonEn: `The item meets the Bloodvial category and level requirements. No matching suffix was verified in the ${BLOODFORGED_SOURCE_VERSION} data.`,
        targetSlot: 'suffix',
        candidates: [],
      };
    }
    return {
      ...appraisal,
      eligible: true,
      targetSlot,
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
    ...appraisal,
    eligible: true,
    targetSlot,
    candidates,
  };
}
