import type { BuildTag, CheatEntry, CheatSeverity, CheatSheet, DamageKind } from '../types/cheatsheet';
import { GENERIC_DEATH_CONTENTS } from '../types/cheatsheet';
import { classifyZone } from './clientLogParser';

/** English names for damage chips, which are stored and shown in Korean. */
const DAMAGE_ENGLISH: Record<DamageKind, string> = {
  물리: 'physical',
  화염: 'fire',
  냉기: 'cold',
  번개: 'lightning',
  카오스: 'chaos',
  '지속피해(DoT)': 'damage over time',
};

export function matchCheatSheetForZone(sheets: CheatSheet[], zone: string): CheatSheet | null {
  const lower = zone.toLowerCase();
  if (!lower) return null;
  let best: CheatSheet | null = null;
  let bestLen = 0;
  for (const sheet of sheets) {
    for (const keyword of sheet.zoneKeywords) {
      if (keyword && lower.includes(keyword) && keyword.length > bestLen) {
        best = sheet;
        bestLen = keyword.length;
      }
    }
  }
  return best;
}

export interface CheatSearchResult {
  sheet: CheatSheet;
  hits: Array<{ sectionId: string; entryId: string }>;
  sheetMatched: boolean;
}

export function searchCheatSheets(sheets: CheatSheet[], query: string): CheatSearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return sheets.map((sheet) => ({ sheet, hits: [], sheetMatched: true }));
  const has = (value: string | undefined) => value !== undefined && value.toLowerCase().includes(q);

  const results: CheatSearchResult[] = [];
  for (const sheet of sheets) {
    const sheetMatched = has(sheet.nameKo) || has(sheet.nameEn) || has(sheet.summaryKo);
    const hits: CheatSearchResult['hits'] = [];
    for (const section of sheet.sections) {
      for (const entry of section.entries ?? []) {
        const damageHit = entry.damage?.some((kind) => has(kind) || has(DAMAGE_ENGLISH[kind]));
        if (has(entry.nameKo) || has(entry.nameEn) || has(entry.text) || has(entry.note) || damageHit) {
          hits.push({ sectionId: section.id, entryId: entry.id });
        }
      }
      (section.table?.rows ?? []).forEach((row, index) => {
        if (row.some((cell) => has(cell))) hits.push({ sectionId: section.id, entryId: `row-${index}` });
      });
    }
    if (sheetMatched || hits.length > 0) results.push({ sheet, hits, sheetMatched });
  }
  // Array.prototype.sort is stable, so ties keep input order.
  return results.sort((a, b) => {
    if (a.sheetMatched !== b.sheetMatched) return a.sheetMatched ? -1 : 1;
    return b.hits.length - a.hits.length;
  });
}

export function entryMatchesProfile(entry: CheatEntry, profile: readonly BuildTag[]): boolean {
  return !!entry.buildTags && entry.buildTags.some((tag) => profile.includes(tag));
}

const DANGER_RANK: Partial<Record<CheatSeverity, number>> = { fatal: 0, danger: 1, caution: 2 };

export function topDangers(sheet: CheatSheet, limit: number, profile?: readonly BuildTag[]): CheatEntry[] {
  const collected: Array<{ entry: CheatEntry; order: number }> = [];
  for (const section of sheet.sections) {
    if (section.kind !== 'avoid' && section.kind !== 'bosses') continue;
    for (const entry of section.entries ?? []) {
      if (entry.severity && DANGER_RANK[entry.severity] !== undefined) {
        collected.push({ entry, order: collected.length });
      }
    }
  }
  const profileRank = (entry: CheatEntry) => (profile && entryMatchesProfile(entry, profile) ? 0 : 1);
  collected.sort(
    (a, b) =>
      profileRank(a.entry) - profileRank(b.entry) ||
      DANGER_RANK[a.entry.severity!]! - DANGER_RANK[b.entry.severity!]! ||
      a.order - b.order,
  );
  return collected.slice(0, Math.max(0, limit)).map((c) => c.entry);
}

export function guessDeathContent(sheets: CheatSheet[], zone: string): string {
  const sheet = matchCheatSheetForZone(sheets, zone);
  if (sheet) return sheet.id;
  return classifyZone(zone).isMap ? 'map' : 'campaign';
}

export function deathContentLabel(sheets: CheatSheet[], contentId: string | undefined): string {
  if (!contentId) return '기타';
  const sheet = sheets.find((s) => s.id === contentId);
  if (sheet) return sheet.nameKo;
  return GENERIC_DEATH_CONTENTS[contentId] ?? '기타';
}
