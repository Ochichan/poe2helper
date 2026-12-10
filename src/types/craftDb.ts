/** Pinned PoB2 data. Missing translations and unknown tiers are explicit. */
export interface CraftBase {
  id: string;
  nameEn: string;
  nameKo: string | null;
  slot: string;
  hidden: boolean;
  subType: string | null;
  socketLimit: number;
  nameKoSource: 'trade2' | 'trade2-items' | 'catalog' | null;
  tags: string[];
  /** Natural drop level, distinct from the character requirements to equip it. */
  dropLevel: number | null;
  requirements: Record<string, number>;
  implicit: string;
  weapon: Record<string, number>;
  armour: Record<string, number>;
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
}

export interface CraftDb {
  schemaVersion: 1;
  pob2Commit: string;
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
