import launchChanges from '../data/officialLaunchBaseTypes.json';
import type { CatalogEntry, CraftKind } from './craftCatalog';

export type PatchDifferenceStatus = 'added' | 'removed' | 'changed' | 'renamed' | 'translation';

export interface PatchDifference {
  key: string;
  kind: CraftKind;
  status: PatchDifferenceStatus;
  previous: CatalogEntry | null;
  current: CatalogEntry | null;
  reasonKo: string;
}

interface LaunchRelationEntry {
  name: string;
  status: string;
  relation?: { kind?: string; from?: string; to?: string };
}

function officialRenameMap(): Map<string, string> {
  const map = new Map<string, string>();
  for (const category of launchChanges.categories) {
    for (const raw of category.entries as LaunchRelationEntry[]) {
      const relation = raw.relation;
      if (raw.status === 'renamed' && relation?.kind === 'renamed' && relation.from && relation.to) {
        map.set(relation.from, relation.to);
      }
    }
  }
  return map;
}

const RENAME_MAP = officialRenameMap();
const keyOf = (entry: CatalogEntry) => `${entry.kind}\u0000${entry.id}`;

export function compareCraftCatalogVersions(
  previousEntries: readonly CatalogEntry[],
  currentEntries: readonly CatalogEntry[],
): PatchDifference[] {
  const previous = new Map(previousEntries.map((entry) => [keyOf(entry), entry]));
  const current = new Map(currentEntries.map((entry) => [keyOf(entry), entry]));
  const claimedCurrent = new Set<string>();
  const differences: PatchDifference[] = [];

  for (const [key, before] of previous) {
    const after = current.get(key);
    if (after) {
      claimedCurrent.add(key);
      if (before.nameEn !== after.nameEn || before.detail !== after.detail) {
        differences.push({ key, kind: before.kind, status: 'changed', previous: before, current: after,
          reasonKo: before.nameEn !== after.nameEn ? '영문 이름 또는 효과가 변경됨' : '효과·레벨·분류가 변경됨' });
      } else if (before.nameKo !== after.nameKo) {
        differences.push({ key, kind: before.kind, status: 'translation', previous: before, current: after,
          reasonKo: '게임 효과는 같고 한글 표기만 변경됨' });
      }
      continue;
    }

    const renamedTo = RENAME_MAP.get(before.nameEn);
    const renamed = renamedTo ? currentEntries.find((entry) => entry.kind === before.kind && entry.nameEn === renamedTo) : undefined;
    if (renamed) {
      const renamedKey = keyOf(renamed);
      claimedCurrent.add(renamedKey);
      differences.push({ key: `${key}->${renamedKey}`, kind: before.kind, status: 'renamed', previous: before, current: renamed,
        reasonKo: `공식 변경표 이름 변경: ${before.nameEn} → ${renamed.nameEn}` });
    } else {
      differences.push({ key, kind: before.kind, status: 'removed', previous: before, current: null,
        reasonKo: '새 데이터에서 ID를 찾지 못함 · 자동 대체하지 않음' });
    }
  }

  for (const [key, after] of current) {
    if (previous.has(key) || claimedCurrent.has(key)) continue;
    differences.push({ key, kind: after.kind, status: 'added', previous: null, current: after,
      reasonKo: '새 데이터에 추가됨' });
  }

  const order: Record<PatchDifferenceStatus, number> = { removed: 0, changed: 1, renamed: 2, added: 3, translation: 4 };
  return differences.sort((a, b) => order[a.status] - order[b.status] || a.kind.localeCompare(b.kind) || a.key.localeCompare(b.key));
}

export function filterPatchDifferences(
  differences: readonly PatchDifference[],
  query: string,
  usedNames: readonly string[] = [],
): PatchDifference[] {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const used = usedNames.map((name) => name.toLowerCase()).filter(Boolean);
  return differences.filter((difference) => {
    const text = [difference.kind, difference.status, difference.reasonKo,
      difference.previous?.nameEn, difference.previous?.nameKo, difference.previous?.detail,
      difference.current?.nameEn, difference.current?.nameKo, difference.current?.detail].join(' ').toLowerCase();
    return terms.every((term) => text.includes(term)) && (!used.length || used.some((name) => text.includes(name)));
  });
}
