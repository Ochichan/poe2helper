export type DeathDamageType = '물리' | '화염' | '냉기' | '번개' | '카오스' | '지속피해(DoT)' | '미분류';
export type DamageKind = Exclude<DeathDamageType, '미분류'>;

export const DAMAGE_KINDS: readonly DamageKind[] = ['물리', '화염', '냉기', '번개', '카오스', '지속피해(DoT)'];
export const ELEMENTAL_KINDS: readonly DamageKind[] = ['화염', '냉기', '번개'];

export type BuildTag = 'life' | 'es' | 'armour' | 'evasion' | 'melee' | 'ranged' | 'minion';

export const BUILD_TAG_LABEL: Record<BuildTag, string> = {
  life: '생명력',
  es: '에너지 보호막',
  armour: '방어도',
  evasion: '회피',
  melee: '근접',
  ranged: '원거리',
  minion: '소환수',
};

export type CheatCategory = 'league' | 'mechanic' | 'trial' | 'pinnacle' | 'basics';

export const CHEAT_CATEGORY_LABEL: Record<CheatCategory, string> = {
  league: '1.0 정복자 리그',
  mechanic: '리그 콘텐츠',
  trial: '전직 시련',
  pinnacle: '최종 보스',
  basics: '생존 기본기',
};

export type CheatSeverity = 'fatal' | 'danger' | 'caution' | 'good' | 'best';

export interface CheatEntry {
  id: string;
  nameKo: string;
  nameEn?: string;
  text: string;
  note?: string;
  severity?: CheatSeverity;
  damage?: DamageKind[];
  buildTags?: BuildTag[];
}

export type CheatSectionKind = 'steps' | 'rules' | 'avoid' | 'take' | 'rewards' | 'bosses' | 'table' | 'tips';

export interface CheatSection {
  id: string;
  titleKo: string;
  kind: CheatSectionKind;
  entries?: CheatEntry[];
  table?: { columns: string[]; rows: string[][] };
}

/**
 * verified: every row was checked against the listed sources for the stated patch.
 * partial: the core rules were checked, some rows could not be confirmed for the stated patch.
 * preview: written from pre-release announcements, to be rechecked against the patch notes.
 */
export type CheatVerification = 'verified' | 'partial' | 'preview';

export interface CheatSource {
  label: string;
  url: string;
}

export interface CheatSheet {
  id: string;
  nameKo: string;
  nameEn: string;
  category: CheatCategory;
  summaryKo: string;
  patch: string;
  verification: CheatVerification;
  zoneKeywords: string[];
  keyFacts: Array<{ label: string; value: string }>;
  sections: CheatSection[];
  sources: CheatSource[];
}

export type DeathContentId = string;
export const CHEAT_NOTE_MAX = 4000;

export const GENERIC_DEATH_CONTENTS: Record<string, string> = {
  map: '일반 지도',
  campaign: '캠페인',
  other: '기타',
};

export interface DeathDefenceSnapshot {
  eleResPct: number;
  chaosResPct: number;
  life: number;
  es: number;
  physMaxHit: number;
  eleMaxHit: number;
}

export interface DeathLogEntry {
  id: string;
  timestamp: string;
  zone: string;
  damageType: DeathDamageType;
  mapModNote: string;
  at?: number;
  contentId?: DeathContentId;
  modIds?: string[];
  runId?: string;
  level?: number;
  defence?: DeathDefenceSnapshot;
}

export type DeathFindingAction =
  | { kind: 'regex'; modIds: string[] }
  | { kind: 'cheatsheet'; sheetId: string }
  | { kind: 'build'; focus: 'ele' | 'chaos' | 'phys' | 'pool' }
  | { kind: 'classify' };

export interface DeathFinding {
  id: string;
  severity: 'crimson' | 'gold' | 'jade';
  titleKo: string;
  detailKo: string;
  action?: DeathFindingAction;
}

export interface DeathAnalysis {
  total: number;
  classified: number;
  unclassified: number;
  byDamage: Array<{ type: DamageKind; count: number; sharePct: number }>;
  elementalCount: number;
  byContent: Array<{ contentId: DeathContentId; labelKo: string; count: number; sharePct: number }>;
  byMod: Array<{ modId: string; labelKo: string; count: number }>;
  /** Deaths per hour inside maps, or null when under ten minutes of map time is recorded. */
  deathsPerHour: number | null;
  findings: DeathFinding[];
}
