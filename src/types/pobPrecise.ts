/** Shapes returned by the embedded Path of Building 2 engine (`src-tauri/pob2/wl/*.lua`). */
import type { TimelessProbeEntry, TimelessProbeRequest, TimelessProbeResult } from './timeless';

export type { TimelessProbeEntry, TimelessProbeRequest, TimelessProbeResult };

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
  count?: number;
  set1?: boolean;
  set2?: boolean;
  set3?: boolean;
  mainActiveSkill: number | null;
  part?: number | null;
  parts?: Array<{ index: number; name: string }>;
  statSet?: number | null;
  statSets?: Array<{ index: number; label: string }>;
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
  skills: Array<{ name: string; dps: number | null; count: number; trigger?: string; source?: string }>;
}

export interface PobOutputs {
  pactVersion?: string;
  pact?: {
    currentMana: number;
    maximumMana: number;
    highMana: boolean;
    extraFirePct: number;
    extraCostPct: number;
    assumed: boolean;
    version: string;
  } | null;
  weaponSet?: 1 | 2 | 3;
  passiveOwnership?: Record<string, number>;
  timelessConquered?: Record<string, { id: string; name: string }>;
  calcMode?: string;
  player: PobOutputMap;
  minion: PobOutputMap | null;
  mainSkill: { socketGroup: number; name: string | null; skillId?: string | null; isMinion: boolean };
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
  deltas: Record<string, number>;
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
  range?: number | null;
  rangeLine?: string | null;
  affix?: 'Prefix' | 'Suffix' | string | null;
  affixName?: string | null;
  modId?: string | null;
  modLevel?: number | null;
  tier?: number | null;
  tierCount?: number | null;
  tags?: string[];
  fractured?: boolean;
  custom?: boolean;
}

export interface PobGrantedSkillInfo {
  skillId: string;
  name: string;
  level: number;
  noSupports: boolean;
}

export interface PobCraftedAffix {
  modId: string;
  roll: number;
}

export interface PobBloodmarkedPick {
  modId: string;
  roll?: number;
  skillLevel?: number;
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
  grantedSkills?: PobGrantedSkillInfo[];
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

export interface PobBloodmarkedMod {
  modId: string;
  affix: string;
  level: number;
  lines: string[];
  weight: number;
  tags?: string[];
  grantedSkillName?: string | null;
  grantedSkillId?: string | null;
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
  bloodmarked?: PobBloodmarkedMod[];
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

export interface PobPreciseView {
  revision?: string;
  engine: 'pob2';
  runtime?: 'tauri_luajit' | 'web_wasm' | 'server_pob2' | 'dev_bridge' | 'none';
  state: PobEngineState;
  available: boolean;
  stale: boolean;
  outputs: PobOutputs | null;
  summary: PobLoadSummary | null;
  loadWarnings: string[];
  error: string | null;
  calcMs: number | null;
  pobCommit: string | null;
  calculationTreeVersion?: string | null;
  epoch: number;
}

export interface PobLuaConfigLock {
  bossPreset: 'Pinnacle' | 'Boss' | string;
  chargesForcedOff: boolean;
  flasksForcedOff: boolean;
  unprovenDebuffsForbidden: boolean;
  customModsUntouched: boolean;
  disabledUserBuffsKo: string[];
}

export interface PobUniqueSingleRow {
  key: string;
  name: string;
  baseName: string;
  type: string;
  slot: string;
  priceEx: number | null;
  isTaboo: boolean;
  score: number;
  dpsPct: number;
  ehpPct: number;
  physMaxHitPct: number;
  eleMaxHitPct: number;
  chaosMaxHitPct: number;
  raw?: string;
}

export interface PobUniqueSynergyRow {
  uniqueKey: string;
  uniqueName: string;
  slot: string;
  priceEx: number | null;
  isTaboo: boolean;
  nodeId: number;
  nodeName: string;
  nodeType: string;
  soloUniqueDpsPct: number;
  soloUniqueEhpPct: number;
  soloNodeDpsPct: number;
  soloNodeEhpPct: number;
  combinedDpsPct: number;
  combinedEhpPct: number;
  combinedPhysMaxHitPct: number;
  synergyDpsPct: number;
  synergyEhpPct: number;
  synergyPhysMaxHitPct: number;
  synergyBonusPct: number;
  raw?: string;
}

export interface PobUniqueSynergyScanResult {
  baseStats: Record<string, number>;
  configLock: PobLuaConfigLock;
  singles: PobUniqueSingleRow[];
  byTier: Array<{
    maxEx: number;
    top: Array<{
      key: string;
      name: string;
      slot: string;
      priceEx: number | null;
      score: number;
      dpsPct: number;
      ehpPct: number;
      physMaxHitPct: number;
    }>;
  }>;
  synergies: PobUniqueSynergyRow[];
  antiMetaSynergies: PobUniqueSynergyRow[];
  uniqueScanned: number;
  evals: number;
  timedOut: boolean;
  ms: number;
}

export interface PobBatchCandidateInput {
  id: string;
  addNodeIds?: number[];
  removeNodeIds?: number[];
  anointNodeId?: number | null;
  items?: Array<{ slot: string; raw: string }>;
}

export interface PobBatchCandidateOutput {
  id: string;
  ok: boolean;
  error?: string;
  stats?: Record<string, number>;
  deltas?: Record<string, number>;
  pct?: Record<string, number>;
  unbuffedRatioPct?: number | null;
}

export interface PobBatchEvalResult {
  baseStats: Record<string, number>;
  baseUnbuffedRatioPct: number | null;
  isMinion: boolean;
  configLock: PobLuaConfigLock;
  results: PobBatchCandidateOutput[];
  evals: number;
  timedOut: boolean;
  ms: number;
}

export interface PobAblateGroupInput {
  id: string;
  label: string;
  kind: 'unique' | 'keystone' | 'passive_cluster' | 'anoint' | string;
  addNodeIds?: number[];
  removeNodeIds?: number[];
  anointNodeId?: number | null;
  items?: Array<{ slot: string; raw: string }>;
}

export interface PobAblateGroupRow {
  id: string;
  label: string;
  kind: string;
  soloDpsPct: number;
  soloEhpPct: number;
  soloPhysMaxHitPct: number;
  marginalDpsPct: number;
  marginalEhpPct: number;
  marginalPhysMaxHitPct: number;
  synergyDpsPct: number;
  synergyEhpPct: number;
  synergyPhysMaxHitPct: number;
  synergyBonusPct: number;
}

export interface PobAblatePairwiseRow {
  groupAId: string;
  groupALabel: string;
  groupBId: string;
  groupBLabel: string;
  soloADpsPct: number;
  soloAEhpPct: number;
  soloAPhysMaxHitPct?: number;
  soloBDpsPct: number;
  soloBEhpPct: number;
  soloBPhysMaxHitPct?: number;
  combinedDpsPct: number;
  combinedEhpPct: number;
  combinedPhysMaxHitPct: number;
  synergyDpsPct: number;
  synergyEhpPct: number;
  synergyPhysMaxHitPct: number;
  synergyBonusPct: number;
}

export interface PobBreakdownModDiff {
  change: 'added' | 'changed' | 'removed';
  beforeValue?: string;
  displayValue: string;
  value: string | number | boolean | null;
  type: string;
  source: string;
  sourceName: string;
  name: string;
  nodeId: number | null;
}

export interface PobStatBreakdownDiff {
  stat: string;
  label: string;
  modDiffs: PobBreakdownModDiff[];
}

export interface PobAblateResult {
  baseStats: Record<string, number>;
  combinedStats: Record<string, number>;
  combinedPct: {
    dpsPct: number;
    ehpPct: number;
    physMaxHitPct: number;
    eleMaxHitPct: number;
    chaosMaxHitPct: number;
  };
  configLock: PobLuaConfigLock;
  ablations: PobAblateGroupRow[];
  pairwiseSynergies: PobAblatePairwiseRow[];
  breakdownDiffs: PobStatBreakdownDiff[];
  evals: number;
  timedOut: boolean;
  ms: number;
}
