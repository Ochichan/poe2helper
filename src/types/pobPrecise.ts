/** Shapes returned by the embedded Path of Building 2 engine (`src-tauri/pob2/wl/*.lua`). */

export type PobScalar = number | boolean | string | null;
export type PobOutputMap = Record<string, PobScalar>;

export interface PobLoadSummary {
  className: string;
  ascendClassName: string;
  level: number;
  treeVersion: string;
  mainSocketGroup: number;
  mainSkillName: string | null;
  itemCount: number;
  socketGroupCount: number;
  allocatedNodes: number;
}

export interface PobLoadResult {
  summary: PobLoadSummary;
  warnings: string[];
}

export interface PobGemInfo {
  nameSpec: string;
  level: number;
  quality: number;
  enabled: boolean;
  count: number;
  isSupport: boolean;
}

export interface PobSocketGroupInfo {
  index: number;
  label: string | null;
  slot: string | null;
  enabled: boolean;
  includeInFullDPS: boolean;
  mainActiveSkill: number | null;
  displaySkillName: string | null;
  gems: PobGemInfo[];
}

export interface PobNotCountedLine {
  source: 'item' | 'jewel' | 'flask' | 'charm' | 'custom';
  slot: string | null;
  itemName: string | null;
  line: string;
}

export interface PobFullDps {
  combinedDPS: number | null;
  dotDPS?: number | null;
  skills: Array<{ name: string; dps: number | null; count: number }>;
}

export interface PobOutputs {
  calcMode?: string;
  player: PobOutputMap;
  minion: PobOutputMap | null;
  mainSkill: { socketGroup: number; name: string | null; isMinion: boolean };
  socketGroups: PobSocketGroupInfo[];
  fullDps: PobFullDps | null;
  warnings: string[];
  notCounted: PobNotCountedLine[];
}

export interface PobConfigOption {
  section: string;
  var: string;
  type: 'check' | 'count' | 'integer' | 'countAllowZero' | 'float' | 'list' | 'text' | string;
  label: string;
  tooltip: string | null;
  list: Array<{ val: PobScalar; label: string }> | null;
  value: PobScalar;
  default: PobScalar;
  shown: boolean;
}

export type PobCalcMode = 'UNBUFFED' | 'BUFFED' | 'COMBAT' | 'EFFECTIVE';

export interface PobCalcCell {
  text: string;
  /** Present only when the engine has a breakdown for this cell. Pass it to `calcsBreakdown`. */
  breakdownId: string | null;
}

export interface PobCalcRow {
  label: string;
  cells: PobCalcCell[];
}

export interface PobCalcSubSection {
  label: string;
  extra: string | null;
  collapsed: boolean;
  rows: PobCalcRow[];
}

export interface PobCalcSection {
  id: string;
  /** 1 offence, 2 resources, 3 defence. */
  group: number;
  label: string;
  color: string | null;
  collapsed: boolean;
  subSections: PobCalcSubSection[];
}

export interface PobCalcsSheet {
  buffMode: string;
  showMinion: boolean;
  skill: {
    socketGroup: number;
    name: string | null;
    part: number | null;
    partName: string | null;
    statSet: number | null;
    statSetName: string | null;
  };
  sections: PobCalcSection[];
}

export interface PobCalcsSkillOptions {
  socketGroups: Array<{ index: number; label: string }>;
  socketGroup: number;
  activeSkills: Array<{ index: number; name: string }>;
  activeSkill: number | null;
  parts: Array<{ index: number; name: string }>;
  part: number | null;
  statSets: Array<{ index: number; label: string }>;
  statSet: number | null;
  showMinion: boolean;
}

export interface PobBreakdownMod {
  value: string | number | boolean | null;
  displayValue: string | null;
  type: string | null;
  source: string | null;
  sourceName: string | null;
  slot: string | null;
  nodeId: number | null;
  name: string | null;
  flags: string | null;
  tags: string | null;
  group: string | null;
}

export interface PobBreakdown {
  /** Only `statBreakdown` sets this. False means the engine has no breakdown for the stat. */
  found?: boolean;
  label: string | null;
  lines: string[];
  tables: Array<{
    label: string | null;
    footer: string | null;
    columns: Array<{ key: string; label: string }>;
    rows: Array<Record<string, string | number | null>>;
  }>;
  mods: PobBreakdownMod[];
}

export interface PobPowerDelta {
  /** Change per stat. A stat that does not change is left out. */
  deltas: Record<string, number>;
  /** Change in percent of the base value. Left out when the base value is 0. */
  pct: Record<string, number>;
}

export interface PobNodePowerRow extends PobPowerDelta {
  id: number;
  name: string;
  type: string;
  allocated: boolean;
  pathDist: number | null;
}

export interface PobNodePowerResult {
  base: Record<string, number>;
  results: PobNodePowerRow[];
  skipped: number[];
  errors: Array<{ id: number; message: string }>;
  ms: number;
  calcs: number;
  msPerNode: number;
}

export interface PobItemLine {
  line: string;
  supported: boolean;
  /** Where the roll sits inside the range, 0 to 1. */
  range?: number | null;
  /** The line with its roll range, for example "+(80-99) to maximum Life". */
  rangeLine?: string | null;
  affix?: 'Prefix' | 'Suffix' | string | null;
  affixName?: string | null;
  modId?: string | null;
  modLevel?: number | null;
  tier?: number | null;
  tierCount?: number | null;
  tags?: string[];
}

export interface PobCraftedAffix {
  modId: string;
  roll: number;
}

export interface PobParsedItem {
  ok: boolean;
  error?: string;
  raw: string;
  name: string;
  baseName: string;
  baseId?: string | null;
  type: string;
  rarity: string;
  quality: number | null;
  itemLevel?: number | null;
  corrupted: boolean;
  requirements: { level: number | null; str: number | null; dex: number | null; int: number | null };
  sockets: { runeSockets: number; jewelSockets: number; runes: Array<string | null> };
  crafted?: { prefixes: PobCraftedAffix[]; suffixes: PobCraftedAffix[]; maxPrefixes: number; maxSuffixes: number } | null;
  defence?: Record<string, number> | null;
  weapon?: Record<string, number> | null;
  implicitLines: PobItemLine[];
  explicitLines: PobItemLine[];
  runeLines?: PobItemLine[];
  enchantLines?: PobItemLine[];
  unsupportedCount: number;
  validSlots: string[];
}

export interface PobEquippedItem extends PobParsedItem {
  slot: string;
  itemId: number;
}

export interface PobCraftResult {
  raw: string;
  parsed: PobParsedItem;
}

export interface PobItemSwapPower extends PobPowerDelta {
  base: Record<string, number>;
  with: Record<string, number>;
  parsed: { name: string; baseName: string; type: string };
  /** Name of the item this one would replace, or null for an empty slot. */
  equipped: string | null;
  unsupportedLines: string[];
  ms: number;
}

export interface PobGemSwapPower extends PobPowerDelta {
  base: Record<string, number>;
  with: Record<string, number>;
  gem: { nameSpec: string; level: number; quality: number; isSupport: boolean; replaced: string | null };
  ms: number;
}

export interface PobItemType {
  type: string;
  count: number;
  hiddenCount: number;
  slots: string[];
  subTypes: string[];
}

export interface PobItemBase {
  id: string;
  name: string;
  label: string;
  type: string;
  subType?: string | null;
  levelReq: number | null;
  strReq: number;
  dexReq: number;
  intReq: number;
  implicitLines: string[];
  armour?: Record<string, number> | null;
  weapon?: Record<string, number> | null;
  socketLimit: number | null;
  hidden: boolean;
  tags: string[];
}

export interface PobUniqueEntry {
  key: string;
  name: string;
  baseName: string;
  type: string;
  subType?: string | null;
  league?: string | null;
  variants?: string[] | null;
  levelReq: number | null;
}

export interface PobRareTemplate {
  key: string;
  name: string;
  baseName: string;
  type: string;
  levelReq: number | null;
}

export interface PobAffixTier {
  modId: string;
  tier: number;
  affix: string;
  level: number;
  lines: string[];
  weight: number | null;
  tags?: string[];
}

export interface PobAffixFamily {
  group: string;
  label: string;
  source?: string | null;
  tierCount: number;
  tiers: PobAffixTier[];
}

export interface PobItemAffixes {
  baseId: string | null;
  baseName: string;
  type: string;
  rarity: string;
  maxPrefixes: number;
  maxSuffixes: number;
  prefixes: PobAffixFamily[];
  suffixes: PobAffixFamily[];
}

export interface PobSlotInfo {
  name: string;
  label: string;
  kind: string;
  shown: boolean;
  active: boolean;
  weaponSet: number | null;
  itemId: number | null;
  itemName: string | null;
}

export interface PobSocketable {
  name: string;
  kind: string;
  levelReq: number | null;
  limit: number | null;
  lines: string[];
  slotTypes: string[];
}

export type PobEngineState = 'unavailable' | 'idle' | 'calculating' | 'ready' | 'error';

/** What the views read. `engine` labels every number so that one screen never mixes two calculators. */
export interface PobPreciseView {
  engine: 'pob2';
  state: PobEngineState;
  available: boolean;
  /** True while the build on screen is newer than the build `outputs` was computed from. */
  stale: boolean;
  outputs: PobOutputs | null;
  summary: PobLoadSummary | null;
  loadWarnings: string[];
  error: string | null;
  calcMs: number | null;
  pobCommit: string | null;
  /** Rises each time the engine finishes loading a new build. Panels refetch when it changes. */
  epoch: number;
}
