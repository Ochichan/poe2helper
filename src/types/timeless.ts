export type TimelessFamily = 'heroic' | 'hate';

export type TimelessHeroicLeader = 'Vorana' | 'Medved' | 'Olroth';
export type TimelessHateLeader = 'Amanamu' | 'Kulemak' | 'Kurgal' | 'Tecrod' | 'Ulaman';
export type TimelessLeader = TimelessHeroicLeader | TimelessHateLeader;

export interface TimelessLocalizedNode {
  id: string;
  nameEn: string;
  nameKo: string;
  statsEn: string[];
  statsKo: string[];
}

export interface TimelessNotableCatalog extends TimelessLocalizedNode {
  rollable: boolean;
}

export interface TimelessDesecratedOverrideCatalog extends TimelessLocalizedNode {
  hash: number;
}

export interface TimelessLeaderCatalog {
  id: number;
  nameEn: TimelessLeader;
  nameKo: string;
  tradeStatId: string;
  tradeTextEn: string;
  tradeTextKo: string;
  keystone: TimelessLocalizedNode;
}

export interface TimelessFamilyCatalog {
  id: TimelessFamily;
  nameEn: string;
  nameKo: string;
  baseTypeEn: string;
  baseTypeKo: string;
  conquerorGroupEn: string;
  conquerorGroupKo: string;
  seedMin: number;
  seedMax: number;
  radiusLabel: string;
  effectiveRadius: number;
  supportsTribute: boolean;
  supportsDesecrated: boolean;
  tributePerSmall?: number;
  tributePerAttribute?: number;
  leaders: TimelessLeaderCatalog[];
  notables: TimelessNotableCatalog[];
}

export interface TimelessSocketCatalog {
  socketId: string;
  nearNotableId: string | null;
  notableIds: string[];
  keystoneIds: string[];
  smallIds: string[];
  attributeSmallIds: string[];
}

export interface TimelessCatalogProvenance {
  generatedBy: string;
  pob2Repo: string;
  pob2Commit: string;
  pob2BundleSha256: string;
  koOverridesSha256: string;
  veryLargeBaseRadius: number;
  distanceMultiplier: number;
  veryLargeEffectiveRadius: number;
}

export interface TimelessCatalog {
  schemaVersion: 1;
  provenance: TimelessCatalogProvenance;
  families: Record<TimelessFamily, TimelessFamilyCatalog>;
  desecratedOverrides: TimelessDesecratedOverrideCatalog[];
  sockets: Record<'1_0' | '0_5', Record<string, TimelessSocketCatalog>>;
}

export interface TimelessJewelParsed {
  family: TimelessFamily;
  seed: number;
  leader: TimelessLeader;
  /** Up to 2 ordered Desecrated override IDs (`abyss_notable_override_1..25`), Undying Hate only. */
  desecratedIds: string[];
  /** Override names that appeared on item text but did not match any known Desecrated override. */
  unknownDesecratedNames: string[];
}

/**
 * Per-socket Timeless Jewel configuration and conquered notable mapping persisted in a build.
 * Stored alongside `jewelItems[socketId]` so standard PoB2 XML keeps the jewel item verbatim
 * while our embedded engine + UI apply exact conquered notable overrides.
 */
export interface Pob2TimelessSocketOverride {
  family: TimelessFamily;
  seed: number;
  leader: TimelessLeader;
  /** Ordered Desecrated override IDs (`abyss_notable_override_1..25`), max 2. */
  desecrated?: string[];
  /** Passive node ID (numeric string) -> legion node ID (`kalguur_notable*`, `abyss_notable_*`, `abyss_notable_override_*`). */
  conqueredNotables: Record<string, string>;
  /** Optional manual Tribute override used for Undying Hate what-if calculations. */
  tributeOverride?: number;
}

export interface TimelessTributeBreakdown {
  total: number;
  smallCount: number;
  attributeCount: number;
  replacedSmallIds: string[];
}

export interface TimelessProbeRequest {
  family: TimelessFamily;
  /** Additional Tribute to apply on top of the current build's Tribute before probing Abyss notables (Undying Hate). */
  extraTribute?: number;
  /** Desecrated override IDs (`abyss_notable_override_1..25`) to probe alongside the family notable pool. */
  desecratedIds?: string[];
  /** Probe all 25 Undying Hate Desecrated notable overrides in one pass. */
  includeAllDesecrated?: boolean;
  /** Include the family's conqueror keystones (3 for Heroic, 5 for Hate). Defaults to true. */
  includeKeystones?: boolean;
  /** Currently allocated passive node IDs (notables, keystones, replaced smalls) whose removal loss should be measured. */
  lossNodeIds?: number[];
  /** Compute FullDPS in addition to CombinedDPS when the build has FullDPS active. */
  fullDps?: boolean;
}

export interface TimelessProbeEntry {
  id: string;
  name: string;
  parsed: boolean;
  /** Scaled by 100 and rounded to integer for exact linear dot-product ranking (`raw = Math.round(100 * delta)`). */
  dpsDelta100: number | null;
  ehpDelta100: number | null;
  /** Marginal delta for a 2nd copy when non-linear (e.g. `Gain 1 Rage on Melee Hit`). */
  repeatDpsDelta100?: number | null;
  repeatEhpDelta100?: number | null;
}

export interface TimelessProbeResult {
  family: TimelessFamily;
  dpsMetric: 'FullDPS' | 'CombinedDPS';
  baseDps: number | null;
  baseEhp: number | null;
  baseTribute: number;
  probedTribute: number;
  notables: TimelessProbeEntry[];
  desecrated: TimelessProbeEntry[];
  keystones: Array<TimelessProbeEntry & { leader: TimelessLeader }>;
  lostDps100: Record<string, number>;
  lostEhp100: Record<string, number>;
  unparsedNotables: string[];
  ms: number;
  calcs: number;
}

export interface TimelessSeedRecord {
  treeVersion: '1_0' | '0_5';
  socketId: string;
  family: TimelessFamily;
  seed: number;
  /** Passive node ID (numeric string) -> legion notable ID (`kalguur_notable*`, `abyss_notable_*`). */
  notables: Record<string, string>;
  /** Optional conqueror recorded alongside the seed (informational; notable rolls depend on seed only). */
  leader?: TimelessLeader;
  source?: 'manual' | 'import' | 'lut' | 'squad';
  updatedAt?: number;
}

export interface TimelessSeedCoverage {
  knownSeeds: number;
  totalSeeds: number;
  kind: 'full_lut' | 'crowd_local';
  labelKo: string;
}

export interface TimelessSeedTable {
  treeVersion: '1_0' | '0_5';
  socketId: string;
  family: TimelessFamily;
  /** Ordered in-radius passive node IDs corresponding to columns 0..columnCount-1. */
  notableNodeIds: string[];
  /** Ordered legion notable IDs corresponding to 1-based palette indices (0 = unmapped). */
  notablePalette: string[];
  /** Sorted ascending seed numbers for rows 0..rowCount-1. */
  seeds: Int32Array;
  /** Row-major flat matrix (rowCount * columnCount) of 1-based palette indices. */
  matrix: Uint16Array;
  /** Optional Undying Hate Desecrated stride placement (2 column indices per seed; 255 = none). */
  desecratedStrides?: Uint8Array;
  coverage: TimelessSeedCoverage;
}

export type TimelessSearchMode = 'best_dps' | 'best_ehp' | 'pick_stats' | 'inspect';

export interface TimelessPickStatConstraint {
  legionId: string;
  minCount: number;
  /** Optional pinned in-radius passive node ID that must roll `legionId`. */
  targetNodeId?: string;
}

export interface TimelessSearchRequest {
  mode: 'best_dps' | 'best_ehp' | 'best_balanced' | 'pick_stats';
  family: TimelessFamily;
  socketId: string;
  selectedNodeIds: string[];
  probe: TimelessProbeResult | null;
  leader?: TimelessLeader | null;
  countedKeystoneCount?: number;
  /** Allocated keystone node IDs inside the jewel radius whose original removal losses must be subtracted. */
  countedKeystoneNodeIds?: string[];
  desecratedIds?: string[];
  /** Effective Undying Hate Tribute used to gate Desecrated override activation (>= 100). */
  tribute?: number;
  replacedSmallLossDps100?: number;
  replacedSmallLossEhp100?: number;
  pickStats?: TimelessPickStatConstraint[];
  minTotalPickMatches?: number;
  page?: number;
  pageSize?: number;
}

export interface TimelessPoolNotableRank {
  id: string;
  nameEn: string;
  nameKo: string;
  statsEn: string[];
  statsKo: string[];
  parsed: boolean;
  dpsDelta: number;
  dpsPct: number | null;
  ehpDelta: number;
  ehpPct: number | null;
  hasRepeatNonlinear: boolean;
}

export interface TimelessNodeImpact {
  nodeId: string;
  legionId: string;
  isDesecrated?: boolean;
  dpsDelta: number;
  dpsPct: number | null;
  ehpDelta: number;
  ehpPct: number | null;
  lostDps: number;
  lostEhp: number;
  netDps: number;
  netEhp: number;
}

export interface TimelessRankedSeed {
  seed: number;
  conqueredNotables: Record<string, string>;
  notableCounts: Record<string, number>;
  desecratedApplied: Array<{ slot: 0 | 1; nodeId: string | null; legionId: string }>;
  dpsDelta: number;
  dpsPct: number | null;
  ehpDelta: number;
  ehpPct: number | null;
  score: number;
  matchedStatTotal: number;
  nodeImpacts: TimelessNodeImpact[];
}

export interface TimelessSearchGroup {
  signature: string;
  row: TimelessRankedSeed;
  count: number;
  alternatives: number[];
}

export interface TimelessScatterPoint {
  seed: number;
  signature: string;
  count: number;
  alternatives: number[];
  dpsDelta: number;
  dpsPct: number | null;
  ehpDelta: number;
  ehpPct: number | null;
  topLegionIds: string[];
}

export interface TimelessSearchResponse {
  totalMatchedSeeds: number;
  totalGroups: number;
  page: number;
  pageSize: number;
  groups: TimelessSearchGroup[];
  scatterPoints: TimelessScatterPoint[];
  ms: number;
}

export type TimelessTradeRealm = 'kakao' | 'global';

export interface TimelessTradeBatch {
  index: number;
  totalBatches: number;
  seeds: number[];
  leader: TimelessLeader | null;
  filterCount: number;
  realm: TimelessTradeRealm;
  instantBuy: boolean;
  url: string;
  query: Record<string, unknown>;
}

export interface TimelessTradePlan {
  family: TimelessFamily;
  leader: TimelessLeader | null;
  realm: TimelessTradeRealm;
  league: string;
  instantBuy: boolean;
  batchSize: number;
  totalSeeds: number;
  batches: TimelessTradeBatch[];
  desecratedManualCheck: Array<{ id: string; nameEn: string; nameKo: string }>;
}

export interface SquadTimelessSeedRecord extends TimelessSeedRecord {
  squadId: string;
  authorId: string;
  authorName: string;
  confirmations: number;
  updatedAtIso: string;
}

export interface TimelessLivePriceListing {
  id: string;
  seed: number | null;
  leader: TimelessLeader | null;
  priceAmount: number | null;
  priceCurrency: string | null;
  priceLabel: string;
  accountName: string;
  indexed: string | null;
  instantBuy: boolean;
  whisper: string | null;
  matchedDesecratedIds: string[];
}

export interface TimelessLivePriceSummary {
  total: number;
  fetched: number;
  lowestPriceLabel: string | null;
  listings: TimelessLivePriceListing[];
  browserUrl: string;
  fetchedAt: string;
  cached: boolean;
}
