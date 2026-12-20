/** Pinned PoB2 data. Missing translations and unknown tiers are explicit. */
export interface CraftBase {
  id: string;
  nameEn: string;
  nameKo: string | null;
  slot: string;
  /** Exact 1.0 client item class; `slot` remains the normalized UI/PoB equipment slot. */
  itemClass?: string;
  hidden: boolean;
  subType: string | null;
  socketLimit: number;
  nameKoSource: 'trade2' | 'trade2-items' | 'catalog' | 'game-client' | null;
  tags: string[];
  /** Natural drop level, distinct from the character requirements to equip it. */
  dropLevel: number | null;
  requirements: Record<string, number>;
  implicit: string;
  weapon: Record<string, number>;
  armour: Record<string, number>;
  dataVersion?: string;
  /** Exact pool resolved by mods_by_base. Absence means legacy tag matching. */
  poolModIds?: string[];
  probabilityModel?: 'pob2-level-model' | 'legacy-estimate' | 'unavailable';
  calculatorSupported?: boolean;
}

export interface CraftMod {
  id: string;
  type: 'Prefix' | 'Suffix';
  affix: string;
  group: string;
  level: number;
  tier: number | null;
  /** Ordered spawn conditions. First matching tag wins, including a zero. */
  weightKey: string[];
  weightVal: number[];
  statOrder: number[];
  modTags: string[];
  lines: string[];
  stats: { tradeHash: string; textEn: string | null; textKo: string | null; lines: string[] }[];
  dataVersion?: string;
}

export interface CraftDb {
  schemaVersion: 1;
  pob2Commit: string;
  gameVersion?: string;
  releaseSource?: ReleaseCraftDb['source'];
  bases: CraftBase[];
  mods: CraftMod[];
  specialMods?: (CraftMod & { slot: string })[];
  corruptionMods: Array<Pick<CraftMod, 'id' | 'level' | 'lines' | 'weightKey' | 'weightVal'>>;
  essenceOnlyMods: Array<Omit<CraftMod, 'type'> & { type: CraftMod['type'] | null }>;
  unresolvedEssenceModIds: string[];
  essences: {
    id: string; nameEn: string; nameKo: string | null; type: string;
    tierLevel: number; mods: Record<string, string>;
  }[];
  uniques: {
    id: string; nameEn: string; nameKo: string | null; nameKoSource: CraftBase['nameKoSource']; baseName: string | null; baseNames: string[]; slot: string; rawText: string;
  }[];
}

export interface ReleaseCraftDb {
  schemaVersion: 1;
  source: {
    gameVersion: string;
    archiveUrl: string;
    manifestUrl: string;
    artifactSha256: string;
    manifestSha256: string;
    baseItemsSha256: string;
    modsSha256: string;
    modsByBaseSha256: string;
  };
  bases: Array<Omit<CraftBase, 'poolModIds'> & { poolKey: string }>;
  pools: Record<string, string[]>;
  mods: CraftMod[];
}
