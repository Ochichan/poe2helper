export interface ReleasedEquipmentFamily {
  name: string;
  role: 'weapon' | 'off_hand' | 'unarmed';
  source: string;
  baseCount: number;
  baseTypes: string[];
  sampleAvailable: boolean;
  nativeSampleSource: string | null;
  nativeSampleType: string | null;
  nativeSampleName: string | null;
}

export interface WeaponApplicability {
  mode: string;
  valid: string[];
  invalid: string[];
  unresolved: string[];
  restrictions: string[];
  unmatchedRestrictions: string[];
}

export function releasedEquipmentFamilies(baseItems: Record<string, unknown>): ReleasedEquipmentFamily[];
export function nativeBaseMatchesFamily(
  name: string,
  base: { type?: string; subType?: string; tags?: Record<string, boolean> },
  family: string,
  releasedNames: ReadonlySet<string>,
): boolean;
export function classifyWeaponApplicability(input: {
  releaseSkill?: { active_skill?: { weapon_restrictions?: string[] } };
  families: ReleasedEquipmentFamily[];
  contextual?: boolean;
  support?: boolean;
}): WeaponApplicability;
