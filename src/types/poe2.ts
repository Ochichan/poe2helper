export type Locale = 'ko' | 'en';

export type ViewId = 'shop' | 'command' | 'reforge' | 'campaign' | 'cheatsheet' | 'build' | 'ai' | 'regex' | 'squad' | 'hud';

export interface SquadUser {
  id: string;
  username: string;
  displayName: string;
  starterBuild: string;
  currentAct: number;
  currentLevel: number;
  squadId?: string;
  createdAt: string;
  lastSeenAt: string;
}

export interface SquadRoomInfo {
  id: string;
  name: string;
  inviteCode: string;
  ownerUserId: string | null;
  maxMembers: number;
  memberCount: number;
  createdAt: string;
}

export interface PublicShareRecord {
  id: string;
  kind: 'build' | 'regex' | 'craft_recipe' | 'cheat';
  title: string;
  subtitle: string;
  authorName: string;
  payload: Record<string, unknown>;
  views: number;
  createdAt: string;
}

export type CommunityEntryKind = 'build' | 'craft_recipe' | 'regex' | 'cheat_note';
export type CommunityBudgetTier = 'starter' | 'budget' | 'mid' | 'endgame';

export interface CommunityEntryMetrics {
  dps?: number | null;
  ehp?: number | null;
  life?: number | null;
  es?: number | null;
  eleResPct?: number | null;
  chaosResPct?: number | null;
  physMaxHit?: number | null;
  eleMaxHit?: number | null;
  spirit?: number | null;
  completeDpsAvailable?: boolean;
}

export interface CommunityEntryRecord {
  id: string;
  kind: CommunityEntryKind;
  league: string;
  patch: string;
  title: string;
  subtitle: string;
  authorId: string | null;
  authorName: string;
  classId: string;
  ascendancyId: string;
  mainSkill: string;
  tags: string[];
  budgetTier: CommunityBudgetTier;
  metrics: CommunityEntryMetrics;
  payload: Record<string, unknown>;
  forkedFromId: string | null;
  votesCount: number;
  views: number;
  createdAt: string;
  updatedAt: string;
  isCurated?: boolean;
}

export interface CommunityCommentRecord {
  id: string;
  entryId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface CommunityMetaMedianMetrics {
  dps: number | null;
  ehp: number | null;
  life: number | null;
  es: number | null;
  eleResPct: number | null;
}

export interface CommunityAscendancyShare {
  ascendancyId: string;
  classId: string;
  count: number;
  sharePct: number;
  medianMetrics: CommunityMetaMedianMetrics;
}

export interface CommunitySkillShare {
  mainSkill: string;
  count: number;
  sharePct: number;
}

export interface CommunityTagShare {
  tag: string;
  count: number;
  sharePct: number;
}

export interface CommunityMetaSummary {
  league: string;
  totalBuilds: number;
  totalEntries: number;
  ascendancyShares: CommunityAscendancyShare[];
  skillShares: CommunitySkillShare[];
  tagDistribution: CommunityTagShare[];
  overallMedianMetrics: CommunityMetaMedianMetrics;
}

export interface SquadDatasetRecord {
  id: string;
  name: string;
  starterBuild: string;
  payload: Record<string, unknown>;
  updatedAt: string;
}

export interface SquadSharedItem {
  id: string;
  authorId: string;
  authorName: string;
  kind: 'poi' | 'regex' | 'build' | 'snapshot' | 'cheat';
  title: string;
  subtitle: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export type MarketCategory =
  | 'currency'
  | 'conquest'
  | 'essence_rune'
  | 'omen_frag'
  | 'unique'
  | 'verisium'
  | 'tablets'
  | 'relics';

export interface MarketRateEntry {
  id: string;
  nameKo: string;
  nameEn?: string;
  priceEx: number;
  change24h?: number;
  volumeLevel?: '높음' | '보통' | '낮음';
  trend: number[];
  category: MarketCategory;
  source?: string;
}

export interface MarketPriceAlert {
  id: string;
  itemId: string;
  itemNameKo: string;
  direction: 'below' | 'above';
  targetEx: number;
}

interface MarketPriceDetailEntry {
  change24h?: number;
  trend?: number[];
  volumeLevel?: MarketRateEntry['volumeLevel'];
}

export interface MarketRatesPayload {
  craftPrices?: Record<string, number>;
  craftPriceDetails?: Record<string, MarketPriceDetailEntry>;
  missingMarkets?: string[];
  league: string;
  source: string;
  updatedAt: string;
  isLive?: boolean;
  awaitingQuotes?: boolean;
  items: MarketRateEntry[];
}

export interface LeagueOption {
  slug: string;
  labelKo: string;
  hardcore?: boolean;
  isLive?: boolean;
  divineExRate?: number | null;
}

export interface SavedRegexSlot {
  id: string;
  nameKo: string;
  mode: 'waystone' | 'vendor' | 'tablet' | 'relic' | 'stash';
  clientLang: 'ko' | 'en';
  regex: string;
  selectedIds?: string[];
  minPackSize?: number;
  minRarity?: number;
  minWaystoneDrop?: number;
  customInclude?: string;
  customExclude?: string;
}

export type FactionId = 'karui' | 'ezomyte' | 'maraketh';

export type CommanderStatus = 'idle' | 'active' | 'ready_to_claim';

export interface CommanderSlot {
  id: string;
  name: string;
  titleKo: string;
  titleEn: string;
  faction: FactionId;
  status: CommanderStatus;
  waystoneTier: number;
  tabletType: string;
  troopComposition: string;
  enemyType: string;
  durationSec: number;
  remainingSec: number;
  goldCost: number;
  estimatedReturnEx: number;
  startedAt?: number;
}

export interface DispatchLedgerEntry {
  id: string;
  timestamp: string;
  commanderName: string;
  waystoneTier: number;
  troopSetup: string;
  enemyType: string;
  goldSpent: number;
  goldReturned: number;
  exaltEquivalent: number;
  notableDrop: string;
}

export interface TroopCounterRule {
  id: string;
  enemyKo: string;
  enemyEn: string;
  counterUnitKo: string;
  counterUnitEn: string;
  weakAgainstKo: string;
  weakAgainstEn: string;
  bonusTipKo: string;
  bonusTipEn: string;
  winRateBoost: string;
}

export type ItemCategory =
  | 'bow'
  | 'crossbow'
  | 'claw'
  | 'axe'
  | 'sword'
  | 'flail'
  | 'talisman'
  | 'trap'
  | 'spear'
  | 'quarterstaff'
  | 'wand'
  | 'mace'
  | 'staff'
  | 'dagger'
  | 'sceptre'
  | 'quiver'
  | 'body_armour'
  | 'helmet'
  | 'gloves'
  | 'boots'
  | 'belt'
  | 'shield'
  | 'focus'
  | 'ring'
  | 'amulet'
  | 'unknown';

export type ForgemarkMaterialId = 'crimson_iron' | 'scarlet_hide' | 'vermilion_gold';

export type BloodvialId = 'none' | 'komaki' | 'eldra' | 'rithva' | 'sevira';

export interface ParsedModLine {
  id: string;
  text: string;
  kind: 'implicit' | 'explicit' | 'fractured' | 'rune';
  slot: 'prefix' | 'suffix' | 'unknown';
  group: string;
  tier: number | null;
  isCoreForBuild: boolean;
  numericValues: number[];
}

export interface ParsedItem {
  rawText: string;
  itemClass: string;
  category: ItemCategory;
  rarity: 'Normal' | 'Magic' | 'Rare' | 'Unique' | 'Currency' | 'Unknown';
  name: string;
  baseType: string;
  itemLevel: number;
  /** False when the pasted item omitted Item Level or did not contain a positive integer. */
  itemLevelKnown?: boolean;
  quality: number;
  corrupted: boolean;
  hasFractured: boolean;
  sockets: number;
  physDps?: number;
  eleDps?: number;
  totalDps?: number;
  mods: ParsedModLine[];
  prefixCount: number;
  suffixCount: number;
}

export interface ModPoolEntry {
  id: string;
  group: string;
  slot: 'prefix' | 'suffix';
  labelKo: string;
  labelEn: string;
  minIlvl: number;
  weight: number;
  tiers: number;
  tags: string[];
  bloodvials: BloodvialId[];
  categories: ItemCategory[];
  pattern: string;
}

export interface BuildReforgePreset {
  id: string;
  nameKo: string;
  nameEn: string;
  classTag: string;
  preferredCategories: ItemCategory[];
  desiredGroups: string[];
  highValueGroups: string[];
}

export interface ReforgeCandidateOdd {
  mod: ModPoolEntry;
  /** Client spawn flags are eligibility data, not an observed outcome probability. */
  probability: null;
  isDesired: boolean;
  isHighValue: boolean;
}

export interface ReforgeEvaluation {
  material: ForgemarkMaterialId;
  materialNameKo: string;
  materialNameEn: string;
  eligible: boolean;
  /** False when the available item data cannot establish eligibility either way. */
  eligibilityKnown: boolean;
  ineligibleReasonKo?: string;
  ineligibleReasonEn?: string;
  targetSlot: 'prefix' | 'suffix' | 'any';
  probabilityKnown: false;
  hitProbability: number | null;
  highValueProbability: number | null;
  expectedAttempts: number | null;
  totalWeight: number | null;
  verdict: 'GO' | 'RISKY' | 'SKIP';
  candidates: ReforgeCandidateOdd[];
}

export interface CampaignRewardStep {
  id: string;
  act: 1 | 2 | 3 | 4 | 5 | 6;
  zoneEn: string;
  zoneKo: string;
  rewardType: 'passive' | 'spirit' | 'resistance' | 'life' | 'ascendancy' | 'bench' | 'conquest' | 'choice';
  rewardBadge: string;
  titleKo: string;
  titleEn: string;
  detailKo: string;
  detailEn: string;
  completed: boolean;
  userNote?: string;
}

export interface MapRunRecord {
  id: string;
  zone: string;
  tier: number;
  startedAt: string;
  durationSec: number;
  hideoutBeforeSec: number;
  deaths: number;
  completed: boolean;
  sessionId?: string;
  character?: string;
  league?: string;
  endedAt?: string;
  strategyTags?: string[];
  note?: string;
  costs?: MapRunCost[];
  loot?: MapRunLoot[];
}

export interface MapRunCost {
  id: string;
  name: string;
  kind: 'waystone' | 'tablet' | 'material' | 'special' | 'other';
  quantity: number;
  unitPriceEx: number;
  priceSource: 'manual' | 'market';
  marketUpdatedAt?: string;
  marketItemId?: string;
}

export interface MapRunLoot {
  id: string;
  name: string;
  quantity: number;
  snapshotUnitPriceEx: number | null;
  currentUnitPriceEx: number | null;
  soldTotalEx: number | null;
  priceUpdatedAt?: string;
  marketItemId?: string;
}

export interface MapRunPlan {
  id: string;
  name: string;
  costs: MapRunCost[];
  strategyTags: string[];
  note: string;
  updatedAt: string;
}

export interface CampaignSessionSplit {
  id: string;
  zone: string;
  enteredAt: number;
  elapsedSec: number;
  correctedElapsedSec?: number;
  kind: 'campaign' | 'town' | 'hideout' | 'map' | 'other';
  sourceKey?: string;
}

export interface CampaignSessionRecord {
  id: string;
  character: string;
  league: string;
  startedAt: number;
  endedAt: number | null;
  splits: CampaignSessionSplit[];
}

export type TradeWhisperCurrency = 'exalted' | 'divine' | 'chaos' | 'mirror' | 'regal' | 'alchemy';

export interface TradeWhisperMeta {
  direction: 'incoming' | 'outgoing';
  counterparty: string;
  itemName: string;
  priceAmount: number;
  priceCurrency: TradeWhisperCurrency;
  league?: string;
  body: string;
}

export interface TradeLedgerEntry {
  id: string;
  timestamp: string;
  loggedAt: number;
  direction: 'incoming' | 'outgoing';
  counterparty: string;
  itemName: string;
  priceAmount: number;
  priceCurrency: TradeWhisperCurrency;
  priceEx: number;
  priceDiv: number | null;
  status: 'confirmed' | 'excluded';
  league?: string;
  rawLine?: string;
}

export interface ClientLogEvent {
  id: string;
  timestamp: string;
  loggedAt?: number;
  generatedArea?: boolean;
  type: 'zone_enter' | 'level_up' | 'death' | 'whisper' | 'system';
  zone?: string;
  isHideout?: boolean;
  isTown?: boolean;
  isMap?: boolean;
  level?: number;
  character?: string;
  whisper?: TradeWhisperMeta;
  raw: string;
}

export interface TradeWeightTerm {
  id: string;
  statId: string;
  labelKo: string;
  labelEn: string;
  weight: number;
  minValue?: number;
}

export interface TradePreset {
  id: string;
  nameKo: string;
  nameEn: string;
  category: string;
  league: string;
  instantBuyoutOnly: boolean;
  maxExaltPrice: number;
  maxGoldFee: number;
  requireOpenSuffix: boolean;
  requireFractured: boolean;
  minWeightedSum: number;
  terms: TradeWeightTerm[];
}

export interface TradeWatchItem {
  id: string;
  presetId: string;
  itemName: string;
  baseType: string;
  ilvl: number;
  priceAmount: number;
  priceCurrency: 'exalted' | 'divine' | 'chaos';
  goldFee: number;
  weightedScore: number;
  marketFloorEx: number;
  deltaPercent: number;
  listedMinutesAgo: number;
  asyncInstant: boolean;
  sellerAccount: string;
  highlights: string[];
  tradeUrl: string;
}

export interface RegexPreset {
  id: string;
  mode: 'waystone' | 'vendor' | 'tablet' | 'relic' | 'stash';
  nameKo: string;
  nameEn: string;
  selectedIds: string[];
  minPackSize: number;
  minRarity: number;
  minWaystoneDrop: number;
  customInclude: string;
  customExclude: string;
}

export interface RuneReference {
  id: string;
  nameKo: string;
  nameEn: string;
  kind: 'rune' | 'soul_core';
  weaponEffect: string;
  armourEffect: string;
  tag: 'res' | 'dmg' | 'def' | 'util';
}

export interface ReforgeRecipeRef {
  id: string;
  inputKo: string;
  inputEn: string;
  outputKo: string;
  outputEn: string;
  noteKo: string;
  noteEn: string;
}
