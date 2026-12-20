import catalogJson from './regexCatalog10.json';

export type RegexMode = 'waystone' | 'vendor' | 'tablet' | 'relic' | 'stash';

export interface RegexOption {
  id: string;
  mode: RegexMode;
  kind: 'exclude' | 'include';
  labelKo: string;
  labelEn: string;
  token: string;
  tokenKo?: string;
  severity?: 'high' | 'medium' | 'value';
  statId?: string;
  officialEn?: string;
  officialKo?: string;
  sampleEn?: string;
  sampleKo?: string;
}

interface RegexCatalogFile {
  version: string;
  sourceStatsSha256: string;
  totalCount: number;
  verifiedStatCount: number;
  countsByMode: Record<RegexMode, number>;
  entries: RegexOption[];
}

const catalog = catalogJson as RegexCatalogFile;

export const REGEX_CATALOG_META = {
  version: catalog.version,
  sourceStatsSha256: catalog.sourceStatsSha256,
  totalCount: catalog.totalCount,
  verifiedStatCount: catalog.verifiedStatCount,
  countsByMode: catalog.countsByMode,
};

export const REGEX_OPTIONS: RegexOption[] = catalog.entries;

export const STARTER_REGEX_PRESETS = [
  {
    id: 'rp-safe-t15',
    mode: 'waystone' as RegexMode,
    nameKo: '안전한 T15 파밍 (관통·최대저항·회복감소·불장판 제외)',
    nameEn: 'Safe T15 Farm (No Pen / -MaxRes / Recov / Burning)',
    selectedIds: ['ws-pen', 'ws-maxres', 'ws-recov', 'ws-burn', 'ws-inc-rare'],
    minPackSize: 25,
    minRarity: 80,
    minWaystoneDrop: 0,
    customInclude: '',
    customExclude: '',
  },
  {
    id: 'rp-act-vendor',
    mode: 'vendor' as RegexMode,
    nameKo: '캠페인 상인 고속 체크 (이속·소켓·+스킬)',
    nameEn: 'Act Leveling Vendor Sweep',
    selectedIds: ['vd-ms', 'vd-sock', 'vd-qual', 'vd-skills'],
    minPackSize: 0,
    minRarity: 0,
    minWaystoneDrop: 0,
    customInclude: '',
    customExclude: '',
  },
  {
    id: 'rp-juiced-tablet',
    mode: 'tablet' as RegexMode,
    nameKo: '고효율 아틀라스 석판 (수량·희귀·무리·골드)',
    nameEn: 'Juiced Atlas Tablets (Quant + Rare + Pack + Gold)',
    selectedIds: ['tb-quant', 'tb-rare', 'tb-pack', 'tb-gold'],
    minPackSize: 0,
    minRarity: 0,
    minWaystoneDrop: 0,
    customInclude: '',
    customExclude: '',
  },
  {
    id: 'rp-relic-sekhema',
    mode: 'relic' as RegexMode,
    nameKo: '세케마 명예·상인 파밍 유물 (명예저항·최대명예·상인선택·유물수량)',
    nameEn: 'Sekhema Honour & Merchant Relics',
    selectedIds: ['rl-honour-res', 'rl-max-honour', 'rl-merchant-choice', 'rl-relic-quant', 'rl-boss-taken', 'rl-no-restore', 'rl-no-boons'],
    minPackSize: 0,
    minRarity: 0,
    minWaystoneDrop: 0,
    customInclude: '',
    customExclude: '',
  },
  {
    id: 'rp-relic-spirit',
    mode: 'relic' as RegexMode,
    nameKo: '정신력 유물 (정신력·레벨·생명력)',
    nameEn: 'Spirit Relics (Spirit + Level + Life)',
    selectedIds: ['rl-spirit', 'rl-level', 'rl-life'],
    minPackSize: 0,
    minRarity: 0,
    minWaystoneDrop: 0,
    customInclude: '',
    customExclude: '',
  },
  {
    id: 'rp-stash-craft82',
    mode: 'stash' as RegexMode,
    nameKo: '보관함 iLv 82+ 제작 베이스 (타락 제외 · 분열/스킬/이속)',
    nameEn: 'Stash iLv 82+ Craft Bases (Non-Corrupted)',
    selectedIds: ['st-ilvl82', 'st-fractured', 'st-skills', 'st-ms30', 'st-no-corrupt'],
    minPackSize: 0,
    minRarity: 0,
    minWaystoneDrop: 0,
    customInclude: '',
    customExclude: '',
  },
];
