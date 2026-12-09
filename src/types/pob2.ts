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
}

export interface SkillLinkSetup {
  id: string;
  nameKo: string;
  activeSkillId: string;
  gemLevel: number;
  quality: number;
  linkSockets: 2 | 3 | 4 | 5 | 6; // Total sockets (1 active + N-1 support)
  supportIds: string[]; // up to 5
  enabled: boolean;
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
