import type { Pob2TimelessSocketOverride } from './timeless';

export interface Pob2TreeNode {
  id: string;
  name: string;
  nameKo?: string;
  x: number;
  y: number;
  kind: 'start' | 'small' | 'notable' | 'keystone' | 'jewel' | 'ascStart' | 'ascSmall' | 'ascNotable';
  asc?: string;
  stats: string[];
  adj: string[];
  group: number;
  orbit: number;
  orbitIndex: number;
  containJewelSocket?: boolean;
  isFreeAllocate?: boolean;
  isMultipleChoiceOption?: boolean;
  isMultipleChoice?: boolean;
  isOnlyImage?: boolean;
  /** Present in the separate read-only 1.0 launch tree, never required by the calculator tree. */
  officialPassiveId?: string;
  officialAscendancyId?: string;
  recipe?: [string, string, string];
  choiceEffects?: Pob2TreeChoiceEffect[];
  /** Conditional positional branches sourced from GGG unlockConstraint effect IDs. */
  choiceBranches?: Pob2TreeChoiceBranchSlot[];
  choiceOption?: boolean;
  choiceParentId?: string;
}

export interface Pob2TreeChoiceEffect {
  id: string;
  name?: string;
  grantedSkill?: string;
  grantedSkillProperties?: string[];
  grantedSkillStats?: string[];
  stats: string[];
}

export interface Pob2TreeChoiceBranchSlot {
  /** Blank positional node shown until the parent effect is selected. */
  placeholderNodeId: string;
  /** Exact official effect ID -> released passive node occupying this position. */
  nodesByEffectId: Record<string, string>;
}

export interface Pob2TreeProvenance {
  generatedBy: string;
  ggg: { source: string; commit: string; gameVersion: string; nodeCount: number; recipeCount: number };
  pob2: { source: string; repo: string; commit: string; treeVersion: string };
  displayedNodeCount: number;
  displayedEdgeCount: number;
  displayedRecipeCount: number;
  choiceNodeCount: number;
}

export interface Pob2LaunchAnoint {
  nodeId: string;
  officialPassiveId: string;
  name: string;
  recipe: [string, string, string];
  inGraph: boolean;
}

export interface Pob2AscendancyDef {
  id: string;
  name: string;
  nameKo: string;
  startNodeId: string | null;
  /** GGG export identifier such as Duelist1; present in the read-only launch tree. */
  officialId?: string;
}

export interface Pob2ClassDef {
  id: string;
  name: string;
  nameKo: string;
  attr: string;
  startNodeId: string;
  baseStr: number;
  baseDex: number;
  baseInt: number;
  ascendancies: Pob2AscendancyDef[];
}

export interface Pob2TreeData {
  version: string;
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  orbitRadii: number[];
  classes: Pob2ClassDef[];
  jewelSocketIds: string[];
  groupCenters: Record<string, [number, number]>;
  nodes: Record<string, Pob2TreeNode>;
  edges: Array<[string, string] | [string, string, number, number]>;
  provenance?: Pob2TreeProvenance;
  /** All official 1.0 recipes, including anoint-only nodes omitted from the visual graph. */
  launchAnoints?: Record<string, Pob2LaunchAnoint>;
  launchNamesKo?: Readonly<Record<string, string>>;
  calculation?: Pob2CalculationDataProvenance;
}

export interface Pob2CalculationDataProvenance {
  gameVersion: string;
  dataVersion: string;
  source: string;
  sourceSha256: string;
  generatedBy: string;
  levelRange: [number, number];
  activeSkillIds: string[];
  weaponPhysicalRateSkillIds?: string[];
  coverage: 'verified_attack_base_multiplier' | 'verified_attack_base_multiplier_and_weapon_rate';
  independentVerification?: {
    source: string;
    matchedRateSkills: number;
    matchedSocketables?: number;
    socketableTextVariances?: { normal: string[]; bonded: string[] };
    files: Record<string, string>;
  };
  limitations: string[];
}

export interface Pob2ActiveSkill {
  weaponTypes?: string[];
  rateWeaponClasses?: string[];
  convertedPhysicalPct?: number;
  convertedPhysicalDamageType?: 'fire' | 'cold' | 'lightning' | 'chaos' | 'generic';
  id: string;
  name: string;
  nameKo: string;
  attr: 'str' | 'dex' | 'int';
  gemType: string;
  tagString: string;
  tags: string[];
  castTime: number;
  baseCrit: number;
  manaCost: number;
  spiritCost: number;
  isAttack: boolean;
  isBuff: boolean;
  /** False keeps the released gem selectable/importable without inventing numerical output. */
  calculationAvailable?: boolean;
  unavailableReason?: string;
  dmgMultLv20: number;
  /** Exact client-derived attack multiplier by gem level when the source provides it. */
  damageMultiplierByLevel?: Record<string, number>;
  /** Verified client field; applied only by an independently matched primary weapon-rate model. */
  attackSpeedModifierPct?: number;
  /** Source skill type: a one-handed main hand is legal only with another weapon. */
  rateRequiresBothHands?: boolean;
  /** Source minimum use time, used as a hard ceiling on primary actions per second. */
  rateMinimumUseTimeMs?: number;
  /** Source travel-time addition. The rate fails closed until travel distance is supplied. */
  rateAddedAttackTimeByDistanceMs?: number;
  /** Independently matched primary stat-set model. It is not whole-skill DPS. */
  weaponPhysicalRateModel?: 'ordinary_primary' | 'cyclone_primary' | 'projectile_primary';
  baseMinLv20: number;
  baseMaxLv20: number;
  desc: string;
}

export interface Pob2SupportGem {
  id: string;
  name: string;
  nameKo: string;
  attr: 'str' | 'dex' | 'int';
  tagString: string;
  tags: string[];
  moreDmgPct: number;
  incDmgPct: number;
  moreSpeedPct: number;
  incSpeedPct: number;
  critChancePct: number;
  critChanceMorePct: number;
  critMultiPct: number;
  penPct: number;
  extraDmgPct: number;
  manaMult: number;
  spiritAdd: number;
  desc: string;
  calculationAvailable?: boolean;
  unavailableReason?: string;
  verifiedEffects?: {
    gainAllAsPhysicalPct: number;
    elementalDamageFinalPct: number;
  };
}

export interface Pob2GemsData {
  /** Unambiguous released inventory gem for each granted effect, for official guides. */
  guideGemIds?: Record<string, string>;
  releaseWeaponClasses?: Record<string, string>;
  weaponTypesByBase?: Record<string, string>;
  version: string;
  activeSkills: Pob2ActiveSkill[];
  supportGems: Pob2SupportGem[];
  calculation?: Pob2CalculationDataProvenance;
}

export interface Pob2SocketableItem {
  id: string;
  name: string;
  nameKo: string;
  kind: string; // Rune | SoulCore | Talisman | Idol
  levelReq: number;
  slots: Record<string, string[]>;
  slotRules?: Pob2SocketableSlotRule[];
  gates?: {
    uniqueItems: boolean;
    corruptedSanctified: boolean;
    jewellery: boolean;
    chakraSlots: boolean;
    socketBound: boolean;
  };
  limit?: string;
  limitId?: string;
  limitCount?: number;
  calculationAvailable?: boolean;
  unavailableReason?: string;
  sourceDisagreements?: string[];
}

export interface Pob2SocketableSlotRule {
  key: string;
  category: string;
  itemClasses: string[];
  targets: string[];
  mods: string[];
  bondedMods?: string[];
}

export interface Pob2JewelItem {
  id: string;
  nameKo: string;
  nameEn: string;
  rarity: 'rare' | 'timelost' | 'unique';
  radius: number;
  perAllocatedSmall?: string;
  perAllocatedNotable?: string;
  skillLevelBonus?: number;
  stats: string[];
}

export interface Pob2SocketablesData {
  version: string;
  socketables: Pob2SocketableItem[];
  jewels: Pob2JewelItem[];
  calculation?: Pob2CalculationDataProvenance;
}

export type Pob2CalculationConfidence = 'verified_rate' | 'verified_base' | 'partial' | 'estimate';

export type CalculationTrustTier = 'cross_verified' | 'pob2_native' | 'scoped_only';

export type Pob2ScopedDpsScope =
  | 'whole_character_estimate'
  | 'verified_linked_primary_physical_rate'
  | 'verified_unlinked_primary_physical_rate'
  | 'verified_linked_primary_weapon_origin_rate'
  | 'verified_unlinked_primary_weapon_origin_rate'
  | 'raw_weapon_physical_dps'
  | 'unavailable';

export interface Pob2ScopedDpsMetric {
  value: number | null;
  scope: Pob2ScopedDpsScope;
  includesSupports: boolean;
  wholeCharacter: boolean;
  /** Why a narrower scope was selected, or null when this is the requested/current supported scope. */
  reason: string | null;
}

export interface Pob2CalculationRuntimeInfo {
  dataVersion: string;
  gameVersion: string | null;
  engine: 'ts_fast';
  confidence: Pob2CalculationConfidence;
  scope: 'whole_character_estimate' | 'verified_base_hit' | 'verified_primary_weapon_physical_rate' | 'verified_primary_weapon_origin_rate';
  context: {
    classId: string;
    ascendancyId: string;
    activeWeaponSet: 1 | 2 | 3;
    variantOverrides: Record<string, string>;
  };
  /** False for the bounded 1.0 weapon-rate model; no passive/ascendancy/item modifier is implied. */
  includesCharacterModifiers: boolean;
  verifiedBaseMultiplier: boolean;
  verifiedBaseMultiplierPct: number | null;
  /** Primary main-hand physical average multiplied by the verified coefficient; not complete skill damage. */
  primaryWeaponBaseHit: number | null;
  verifiedAttackSpeedModifierPct: number | null;
  /** Exact primary physical hit rate using displayed main-hand physical damage and weapon APS. */
  verifiedWeaponPhysicalRate: boolean;
  weaponPhysicalRateModel: 'ordinary_primary' | 'cyclone_primary' | 'projectile_primary' | null;
  weaponPhysicalAverage: number | null;
  weaponAttacksPerSecond: number | null;
  /** Displayed main-hand physical average multiplied only by displayed weapon APS. */
  rawWeaponPhysicalDps: number | null;
  /** True when the skill's support-free primary physical rate is independently modelled. */
  verifiedUnlinkedPrimaryPhysicalRate: boolean;
  /** Primary weapon-derived hit/rate before the skill's pinned innate conversion split. */
  primaryWeaponOriginHit: number | null;
  primaryWeaponOriginDps: number | null;
  primaryWeaponOriginDpsWithSupports: number | null;
  primaryPhysicalHit: number | null;
  primaryPhysicalDps: number | null;
  primaryPhysicalDpsWithSupports: number | null;
  primaryConvertedHit: number | null;
  primaryConvertedDps: number | null;
  primaryConvertedDamageType: 'fire' | 'cold' | 'lightning' | 'chaos' | 'generic' | null;
  appliedVerifiedSupportIds: string[];
  /** Best safe number available to consumers, with an explicit non-whole-character scope. */
  scopedDps: Pob2ScopedDpsMetric;
  completeDpsAvailable: boolean;
  limitations: string[];
}

export type GearSlotId =
  | 'weapon'
  | 'offhand'
  | 'helmet'
  | 'body_armour'
  | 'gloves'
  | 'boots'
  | 'amulet'
  | 'ring_1'
  | 'ring_2'
  | 'belt';

export interface EquippedGearSlot {
  slotId: GearSlotId;
  slotKo: string;
  runeSlotKeys: string[];
  /** Exact current game item class when known (for example `Two Hand Mace` or `Warstaff`). */
  itemClass?: string;
  rarity?: 'normal' | 'magic' | 'rare' | 'unique';
  corruptedSanctified?: boolean;
  /** Special socket mechanics are source-visible but remain disabled until explicitly verified. */
  socketContext?: 'normal' | 'jewellery' | 'chakra' | 'bonded';
  nameKo: string;
  baseType: string;
  itemLevel: number;
  physMin?: number;
  physMax?: number;
  eleMin?: number;
  eleMax?: number;
  attacksPerSec?: number;
  weaponCritPct?: number;
  armour?: number;
  evasion?: number;
  energyShield?: number;
  runicWard?: number;
  spirit?: number;
  maxSockets: number;
  socketedIds: string[];
  modLines: string[];
  /** PoB2 item text this slot came from. The exporter writes it verbatim while `rawTextKey` still matches the fields. */
  rawText?: string;
  /** Signature of the structured fields when `rawText` was attached, from `gearTextSignature`. */
  rawTextKey?: string;
}

export interface SkillLinkSetup {
  id: string;
  nameKo: string;
  activeSkillId: string;
  gemLevel: number;
  quality: number;
  linkSockets: 2 | 3 | 4 | 5 | 6;
  /** Ordered sockets after the primary gem. Empty strings represent unoccupied sockets. */
  supportIds: string[];
  /** Zero-based socket indices of active gems inside a meta skill. */
  linkedActiveIndices?: number[];
  linkedGemSettings?: Record<number, { skillPart?: number; statSet?: number; count?: number }>;
  activeGemEnabled?: boolean;
  mainActiveSkill?: number;
  mainActiveSkillCalcs?: number;
  /** Gem level of each support, parallel to `supportIds`. Absent means level 20. */
  supportLevels?: number[];
  /** Quality of each support, parallel to `supportIds`. Absent means 0. */
  supportQualities?: number[];
  /** Corruption level of the active gem. Absent means 0. PoB2 adds it to the gem level. */
  corruptLevel?: number;
  /** Corruption level of each support, parallel to `supportIds`. Absent means 0. */
  supportCorruptLevels?: number[];
  enabled: boolean;
  groupName?: string;
  includeInFullDps?: boolean;
  weaponSet?: 'both' | 1 | 2 | 3;
  /** Explicit two-of-three mask in release PoB XML. */
  allowedWeaponSets?: (1 | 2 | 3)[];
  /** PoB2 group has both set1 and set2 disabled. Distinct from disabling the whole group. */
  weaponSetExcluded?: boolean;
  disabledSupportIndices?: number[];
  grantedBySlot?: GearSlotId;
  /** Weapon set containing the item which granted this group, when source metadata identifies it. */
  grantedWeaponSet?: 1 | 2 | 3;
  count?: number;
  /** Explicit Full DPS count (1..100). Takes precedence over `count` when present. */
  dpsCount?: number;
  /** Selected skill part index (1-based) for multi-part PoB2 skills. */
  skillPart?: number;
  /** Selected stat set index (1-based) for multi-stat-set PoB2 skills. */
  statSet?: number;
}

export interface Pob2FlaskSlot {
  id: string;
  kind: 'life' | 'mana';
  nameKo: string;
  baseType: string;
  enabled: boolean;
  recoveryAmount: number;
  chargesMax: number;
  modLines: string[];
  rawText?: string;
  rawTextKey?: string;
}

export interface Pob2CharmSlot {
  id: string;
  nameKo: string;
  baseType: string;
  enabled: boolean;
  triggerKo: string;
  modLines: string[];
  rawText?: string;
  rawTextKey?: string;
}

export interface Pob2StashedItem {
  id: string;
  slotId: GearSlotId;
  item: EquippedGearSlot;
  sourceKo?: string;
  savedAt: number;
}

export interface Pob2GearSet {
  id: string;
  nameKo: string;
  gear: Record<GearSlotId, EquippedGearSlot>;
  weaponSet2?: {
    weapon: EquippedGearSlot;
    offhand: EquippedGearSlot;
  };
  /** A true slot in weapon set II refers to the corresponding set I item. */
  weaponSet2Shared?: Pob2WeaponSetSharedSlots;
  weaponSet3?: { weapon: EquippedGearSlot; offhand: EquippedGearSlot };
  flasks?: Pob2FlaskSlot[];
  charms?: Pob2CharmSlot[];
}

export interface Pob2WeaponSetNodes {
  set1: string[];
  set2: string[];
  /** Preserved 1.0 input. The embedded 0.5 PoB2 engine cannot calculate this set. */
  set3?: string[];
}

export interface Pob2WeaponSetSharedSlots {
  weapon: boolean;
  offhand: boolean;
}

export interface PobInputLoss {
  groupId: string;
  gemId?: string;
  reason: string;
  scope: 'skills' | 'config';
}

export interface PobCustomModifierBlock {
  title: string;
  enabled: boolean;
  text: string;
}

export interface PobGrantedSkill extends SkillLinkSetup {
  source: string;
  sourceSlot?: string;
}

export interface Pob2FormatDiagnostics {
  inputLosses?: PobInputLoss[];
  source: 'official_character' | 'pob2_xml' | 'ggg_build';
  duplicateNodeIds?: string[];
  unknownNodeIds?: string[];
  unsupportedWeaponSets?: number[];
  /** Build-wide subset of verificationBlockedReasons retained when switching tree specs. */
  buildBlockedReasons?: string[];
  verificationBlockedReasons?: string[];
}

export interface Pob2PassivePointBudget {
  /** Weapon-set quest points actually earned (0-24 in the currently verified campaign). */
  questPassivePoints: number;
  /** Optional authoritative/manual total; otherwise level - 1 + questPassivePoints is used. */
  ordinaryPoints?: number;
  /** Assumed endgame progress is displayed as an assumption, never as observed character data. */
  source: 'character' | 'manual' | 'assumed_endgame';
}

export interface Pob2TreeSpec {
  formatDiagnostics?: Pob2FormatDiagnostics;
  classId?: string;
  ascendancyId?: string;
  id: string;
  nameKo: string;
  allocatedNodeIds: string[];
  socketedJewels: Record<string, string>;
  weaponSetNodes?: Pob2WeaponSetNodes;
  treeVersion?: string;
  anointedNodeId?: string | null;
  attributeNodeChoices?: Record<string, 'str' | 'dex' | 'int'>;
  /** PoB2 1.0 passive variant selection: passive node id -> effect id. */
  variantOverrides?: Record<string, string>;
  jewelItems?: Record<string, string>;
  /** Per-socket Timeless Jewel configuration and conquered notable overrides. */
  timelessOverrides?: Record<string, Pob2TimelessSocketOverride>;
}

export type Pob2PatchMode = '0.5' | '1.0';

/** Patch-owned state whose numeric passive IDs must never be interpreted by another tree version. */
export interface Pob2PatchModeProfile {
  treeVersion?: string;
  classId: string;
  ascendancyId: string;
  rule10ZeroTreeCrit: boolean;
  rule10AllowDupSupports: boolean;
  allocatedNodeIds: string[];
  socketedJewels: Record<string, string>;
  config?: Pob2BuildConfig;
  charms?: Pob2CharmSlot[];
  activeWeaponSet?: 1 | 2 | 3;
  weaponSetNodes?: Pob2WeaponSetNodes;
  anointedNodeId?: string | null;
  treeSpecs?: Pob2TreeSpec[];
  activeTreeSpecId?: string;
  atlasNodeIds?: string[];
  attributeNodeChoices?: Record<string, 'str' | 'dex' | 'int'>;
  variantOverrides?: Record<string, string>;
  jewelItems?: Record<string, string>;
  timelessOverrides?: Record<string, Pob2TimelessSocketOverride>;
  customModifierBlocks?: PobCustomModifierBlock[];
  grantedSkills?: PobGrantedSkill[];
  activeGrantedSkillId?: string;
  pobConfig?: Record<string, number | boolean | string>;
  pobMappedAtImport?: Record<string, number | boolean | string>;
  formatDiagnostics?: Pob2FormatDiagnostics;
  passivePointBudget?: Pob2PassivePointBudget;
  ascendancyPointBudget?: number;
}

export interface SavedBuildEntry {
  id: string;
  nameKo: string;
  tags: string[];
  updatedAt: number;
  state: Pob2BuildState;
}

export interface DisplayPreferences {
  fontScale: 'compact' | 'normal' | 'large';
  density: 'comfortable' | 'compact';
  showStickyBuildSummary: boolean;
  showEnglishNames: boolean;
  uiMode?: 'simple' | 'expert';
}

export interface Pob2QuestRewards {
  spirit: number;
  life: number;
  fireResPct: number;
  coldResPct: number;
  lightningResPct: number;
}

export interface Pob2BuildConfig {
  /** Completed acts, 0 to 6. Each costs 10% elemental resistance. Null derives the penalty from the character level. */
  resistPenaltyActs: number | null;
  quest: Pob2QuestRewards;
  /** Null enables all conditional lines; missing keys use defaults. */
  conditions: Record<string, boolean> | null;
  customModLines: string[];
  enemyDamageTakenIncPct: number;
  enemyHitDamage: number;
}

export interface Pob2BuildState {
  buildName: string;
  classId: string;
  ascendancyId: string;
  level: number;
  rule10ZeroTreeCrit: boolean;
  rule10AllowDupSupports: boolean;
  allocatedNodeIds: string[];
  socketedJewels: Record<string, string>;
  gear: Record<GearSlotId, EquippedGearSlot>;
  skills: SkillLinkSetup[];
  activeSkillSetupId: string;
  enemyResPct: number;
  enemyLevel: number;
  notes?: string;
  config?: Pob2BuildConfig;
  patchMode?: Pob2PatchMode;
  /** Passive tree version attached to imported ownership data. */
  treeVersion?: string;
  /** Saved while previewing 1.0 so returning to 0.5 restores the build's estimate settings. */
  patch05EstimateRules?: Pick<Pob2BuildState, 'rule10ZeroTreeCrit' | 'rule10AllowDupSupports' | 'treeVersion'>
    & Partial<Pick<Pob2BuildConfig, 'quest' | 'resistPenaltyActs'>>;
  /** Independent version snapshots; prevents colliding numeric IDs from being relabelled on mode switches. */
  patchModeProfiles?: Partial<Record<Pob2PatchMode, Pob2PatchModeProfile>>;
  activeWeaponSet?: 1 | 2 | 3;
  weaponSet2?: {
    weapon: EquippedGearSlot;
    offhand: EquippedGearSlot;
  };
  /** A true slot in weapon set II refers to the corresponding set I item. */
  weaponSet2Shared?: Pob2WeaponSetSharedSlots;
  weaponSet3?: { weapon: EquippedGearSlot; offhand: EquippedGearSlot };
  flasks?: Pob2FlaskSlot[];
  charms?: Pob2CharmSlot[];
  itemStash?: Pob2StashedItem[];
  gearSets?: Pob2GearSet[];
  activeGearSetId?: string;
  weaponSetNodes?: Pob2WeaponSetNodes;
  anointedNodeId?: string | null;
  treeSpecs?: Pob2TreeSpec[];
  activeTreeSpecId?: string;
  atlasNodeIds?: string[];
  attributeNodeChoices?: Record<string, 'str' | 'dex' | 'int'>;
  /** PoB2 1.0 passive variant selection: passive node id -> effect id. */
  variantOverrides?: Record<string, string>;
  jewelItems?: Record<string, string>;
  /** Per-socket Timeless Jewel configuration and conquered notable overrides. */
  timelessOverrides?: Record<string, Pob2TimelessSocketOverride>;
  customModifierBlocks?: PobCustomModifierBlock[];
  grantedSkills?: PobGrantedSkill[];
  activeGrantedSkillId?: string;
  pobConfig?: Record<string, number | boolean | string>;
  /** Import-time mapped defaults omitted on export while unchanged. */
  pobMappedAtImport?: Record<string, number | boolean | string>;
  /** Persistent loss/compatibility facts used to prevent unsupported precise verification. */
  formatDiagnostics?: Pob2FormatDiagnostics;
  /** Progress-aware passive limits. Missing means only structural/default set limits are enforced. */
  passivePointBudget?: Pob2PassivePointBudget;
  /** Earned primary ascendancy points, independent of campaign weapon-set rewards. */
  ascendancyPointBudget?: number;
}

export interface LinkExpansionStep {
  links: 2 | 3 | 4 | 5 | 6;
  orbNameKo: string;
  supportCount: number;
  addedSupportNameKo: string;
  dps: number;
  gainFromPrevPct: number;
  manaCost: number;
}

export interface SupportRecommendation {
  gem: Pob2SupportGem;
  projectedDps: number;
  gainPct: number;
}

export interface Pob2NodePowerEntry {
  nodeId: string;
  name: string;
  kind: Pob2TreeNode['kind'];
  pathLen: number;
  dpsGainPct: number;
  ehpGainPct: number;
  dpsPerPoint: number;
}

export interface Pob2HeatmapNodeEntry {
  nodeId: string;
  pathLen: number;
  dpsGainPct: number;
  ehpGainPct: number;
  lifeGainPct: number;
  esGainPct: number;
  scorePerPoint: number;
  intensity: number;
}

export interface Pob2TreeHeatmapResult {
  metric: 'dps' | 'ehp' | 'life' | 'es';
  topNodes: Pob2NodePowerEntry[];
  evaluatedNodeCount: number;
  intensities: Float32Array;
  idToIdx: ReadonlyMap<string, number>;
  getNode: (nodeId: string) => Pob2HeatmapNodeEntry | null;
  getShortestPath: (targetNodeId: string) => string[];
}

export interface Pob2OptimalSupportLinkStep {
  links: 2 | 3 | 4 | 5 | 6;
  supportCount: number;
  supports: Pob2SupportGem[];
  dps: number;
  gainFromBasePct: number;
  gainFromPrevPct: number;
  manaCostPerCast: number;
}

export interface Pob2OptimalSupportLinksResult {
  activeSkillId: string;
  baseUnlinkedDps: number;
  compatibleCandidateCount: number;
  steps: Pob2OptimalSupportLinkStep[];
}

export interface Pob2CalcReport {
  calculation: Pob2CalculationRuntimeInfo;
  activeSkill: Pob2ActiveSkill | null;
  activeSetup: SkillLinkSetup | null;
  effectiveGemLevel: number;
  effectiveDps: number;
  avgHit: number;
  actionsPerSec: number;
  effectiveCritChancePct: number;
  effectiveCritMultiPct: number;
  totalMoreMult: number;
  totalIncDmgPct: number;
  totalPenPct: number;
  totalExtraDmgPct: number;
  manaCostPerCast: number;
  manaPerSec: number;
  /** Estimated max mana pool (TS fast engine). */
  estManaPool: number;
  /** Estimated mana recovery per second (regen + leech, TS fast engine). */
  estManaRegenPerSec: number;
  /** Net mana balance per second (`estManaRegenPerSec - manaPerSec`). */
  netManaPerSec: number;
  /** Unscaled base attack/cast rate of the active skill before speed modifiers. */
  baseSkillSpeed: number;
  linkProgression: LinkExpansionStep[];
  topNextSupports: SupportRecommendation[];
  totalLife: number;
  totalEs: number;
  totalArmour: number;
  totalEvasion: number;
  effectiveDeflectPct: number;
  totalRunicWard: number;
  eleResPct: number;
  fireResPct: number;
  coldResPct: number;
  lightningResPct: number;
  maxEleResPct: number;
  chaosResPct: number;
  physMitigationPct: number;
  physMaxHit: number;
  eleMaxHit: number;
  chaosMaxHit: number;
  overallEhp: number;
  /** Effective movement speed multiplier (`1.0` = 100% base speed). */
  effectiveMoveSpeedMod: number;
  survivalGrade: '안정' | '주의' | '위험';
  str: number;
  dex: number;
  int: number;
  /** Estimated Str/Dex/Int requirements across equipped gear and enabled skills. */
  reqStr: number;
  reqDex: number;
  reqInt: number;
  totalSpirit: number;
  reservedSpirit: number;
  freeSpirit: number;
  allocatedPassiveCount: number;
  allocatedAscendancyCount: number;
  socketedJewelCount: number;
  socketedRuneCount: number;
  radiusAmplifiedNodes: number;
  resistPenaltyPct: number;
  conditionalLinesSkipped: number;
}
