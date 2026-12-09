export interface Pob2TreeNode {
  id: string;
  name: string;
  x: number;
  y: number;
  kind: 'start' | 'small' | 'notable' | 'keystone' | 'jewel' | 'ascStart' | 'ascSmall' | 'ascNotable';
  asc?: string;
  stats: string[];
  adj: string[];
  group: number;
  orbit: number;
  orbitIndex: number;
}

export interface Pob2AscendancyDef {
  id: string;
  name: string;
  nameKo: string;
  startNodeId: string | null;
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
}

export interface Pob2ActiveSkill {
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
  dmgMultLv20: number;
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
}

export interface Pob2GemsData {
  version: string;
  activeSkills: Pob2ActiveSkill[];
  supportGems: Pob2SupportGem[];
}

export interface Pob2SocketableItem {
  id: string;
  name: string;
  nameKo: string;
  kind: string; // Rune | SoulCore | Talisman | Idol
  levelReq: number;
  slots: Record<string, string[]>;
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
  linkSockets: 2 | 3 | 4 | 5 | 6; // Total sockets (1 active + N-1 support)
  supportIds: string[]; // up to 5
  /** Gem level of each support, parallel to `supportIds`. Absent means level 20. */
  supportLevels?: number[];
  /** Quality of each support, parallel to `supportIds`. Absent means 0. */
  supportQualities?: number[];
  /** Corruption level of the active gem. Absent means 0. PoB2 adds it to the gem level. */
  corruptLevel?: number;
  /** Corruption level of each support, parallel to `supportIds`. Absent means 0. */
  supportCorruptLevels?: number[];
  enabled: boolean;
  /** Optional skill group label (e.g. '주력', '보스', '정신력 버프', '부여 스킬'). */
  groupName?: string;
  /** When true, included in the multi-skill Full DPS aggregate. */
  includeInFullDps?: boolean;
  /** Bind this skill setup to Weapon Set I, II, or both. */
  weaponSet?: 'both' | 1 | 2;
  /** Support slot indices (0..4) temporarily toggled off without unslotting the gem. */
  disabledSupportIndices?: number[];
  /** Equipment slot that grants this skill (e.g. weapon/amulet/unique granted skill). */
  grantedBySlot?: GearSlotId;
  /** Number of concurrent instances for Full DPS (e.g. totems/minions, default 1). */
  count?: number;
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
  flasks?: Pob2FlaskSlot[];
  charms?: Pob2CharmSlot[];
}

export interface Pob2WeaponSetNodes {
  set1: string[];
  set2: string[];
}

export interface Pob2TreeSpec {
  id: string;
  nameKo: string;
  allocatedNodeIds: string[];
  socketedJewels: Record<string, string>;
  weaponSetNodes?: Pob2WeaponSetNodes;
  anointedNodeId?: string | null;
  /** Attribute chosen on each "+5 to any Attribute" passive node, by node id. */
  attributeNodeChoices?: Record<string, 'str' | 'dex' | 'int'>;
  /** Jewel socket node id to PoB2 item text, for jewels outside the built-in jewel catalogue. */
  jewelItems?: Record<string, string>;
}

export type Pob2PatchMode = '0.5' | '1.0';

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
}

/** Permanent campaign rewards counted in the calculation. */
export interface Pob2QuestRewards {
  spirit: number;
  life: number;
  fireResPct: number;
  coldResPct: number;
  lightningResPct: number;
}

/** The player's assumptions for the calculation, edited on the settings tab. */
export interface Pob2BuildConfig {
  /** Completed acts, 0 to 6. Each costs 10% elemental resistance. Null derives the penalty from the character level. */
  resistPenaltyActs: number | null;
  quest: Pob2QuestRewards;
  /**
   * Null adds every conditional stat line whatever its condition says. An object holds the
   * conditions the player set, and a condition missing from it takes its catalogue default.
   */
  conditions: Record<string, boolean> | null;
  /** Stat lines the player typed. The calculator reads them like gear mod lines. */
  customModLines: string[];
  /** Percent increased damage the enemy takes. */
  enemyDamageTakenIncPct: number;
  /** Size of the enemy hit used for armour mitigation and the maximum hit numbers. */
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
  socketedJewels: Record<string, string>; // jewelSocketNodeId -> jewelId
  gear: Record<GearSlotId, EquippedGearSlot>;
  skills: SkillLinkSetup[];
  activeSkillSetupId: string;
  enemyResPct: number;
  enemyLevel: number;
  /** Free text, at most 20000 characters. Absent in old saved state and old share codes. */
  notes?: string;
  /** Absent in old saved state and old share codes. The calculator then uses DEFAULT_BUILD_CONFIG. */
  config?: Pob2BuildConfig;
  /** Data & rules preview mode ('0.5' bundled baseline vs '1.0' Conquerors preview). */
  patchMode?: Pob2PatchMode;
  /** Currently active weapon set (1 = main gear.weapon/offhand, 2 = weaponSet2). */
  activeWeaponSet?: 1 | 2;
  /** Alternate weapon & offhand pair used when activeWeaponSet === 2. */
  weaponSet2?: {
    weapon: EquippedGearSlot;
    offhand: EquippedGearSlot;
  };
  /** Equipped Life & Mana flasks (2 slots in PoE 2). */
  flasks?: Pob2FlaskSlot[];
  /** Equipped Charms (3 slots base, up to 6 in 1.0 preview). */
  charms?: Pob2CharmSlot[];
  /** Saved items inside this build's stash for quick comparison and swapping. */
  itemStash?: Pob2StashedItem[];
  /** Named gear sets (e.g. Leveling / Bossing / Endgame). */
  gearSets?: Pob2GearSet[];
  activeGearSetId?: string;
  /** PoE 2 weapon-set-specific passive points (up to 24 points per weapon set). */
  weaponSetNodes?: Pob2WeaponSetNodes;
  /** Notable passive node anointed onto the amulet with Distilled Emotions. */
  anointedNodeId?: string | null;
  /** Multiple passive tree loadouts/specs within the same build. */
  treeSpecs?: Pob2TreeSpec[];
  activeTreeSpecId?: string;
  /** Allocated PoE 2 Atlas passive tree node ids. */
  atlasNodeIds?: string[];
  /** Attribute chosen on each "+5 to any Attribute" passive node, by node id. */
  attributeNodeChoices?: Record<string, 'str' | 'dex' | 'int'>;
  /** Jewel socket node id to PoB2 item text, for jewels outside the built-in jewel catalogue. `socketedJewels` still holds catalogue jewels. */
  jewelItems?: Record<string, string>;
  /** PoB2 config tab inputs by variable name, passed through on import and export. */
  pobConfig?: Record<string, number | boolean | string>;
  /**
   * PoB2 config inputs the imported file did not set, with the value the app settings mapped them to at
   * import. The exporter leaves such an input out while the mapped value is unchanged, so PoB2 keeps its own default.
   */
  pobMappedAtImport?: Record<string, number | boolean | string>;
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
  /** Normalized intensity in [0, 1] relative to the peak positive node in the tree. */
  intensity: number;
}

export interface Pob2TreeHeatmapResult {
  metric: 'dps' | 'ehp' | 'life' | 'es';
  /** Top ranked unallocated notables & keystones across the entire tree (uncapped). */
  topNodes: Pob2NodePowerEntry[];
  /** Total reachable unallocated nodes evaluated across the tree. */
  evaluatedNodeCount: number;
  /** Dense per-node-index normalized intensity [0, 1] for zero-overhead canvas heatmap rendering. */
  intensities: Float32Array;
  /** Maps nodeId -> dense index into `intensities`. */
  idToIdx: ReadonlyMap<string, number>;
  /** O(1) lookup of full metrics for any evaluated node (e.g. hover tooltip). */
  getNode: (nodeId: string) => Pob2HeatmapNodeEntry | null;
  /** O(pathLen) shortest-path reconstruction from the precomputed BFS parent tree. */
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
  linkProgression: LinkExpansionStep[];
  topNextSupports: SupportRecommendation[];
  // Defense & Resources
  totalLife: number;
  totalEs: number;
  totalArmour: number;
  totalEvasion: number;
  effectiveDeflectPct: number;
  totalRunicWard: number;
  eleResPct: number;
  /** The elemental resistance cap after bonuses to maximum resistances. */
  maxEleResPct: number;
  chaosResPct: number;
  physMitigationPct: number;
  physMaxHit: number;
  eleMaxHit: number;
  overallEhp: number;
  survivalGrade: '안정' | '주의' | '위험';
  str: number;
  dex: number;
  int: number;
  totalSpirit: number;
  reservedSpirit: number;
  freeSpirit: number;
  allocatedPassiveCount: number;
  allocatedAscendancyCount: number;
  socketedJewelCount: number;
  socketedRuneCount: number;
  radiusAmplifiedNodes: number;
  /** The elemental resistance penalty in use, 0 or negative. */
  resistPenaltyPct: number;
  /** Stat lines left out because the settings say their condition does not hold. */
  conditionalLinesSkipped: number;
}
