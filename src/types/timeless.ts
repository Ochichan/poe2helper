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
