import type { Pob2BuildState, Pob2TreeData } from '../types/pob2';
import { activeGearSet, gearInWeaponSet } from './activeGear';
import { isCompleteBuildState } from './buildStateGuard';

export type SampleScope = 'shared' | 'set1' | 'set2' | 'set3';
export interface SampleRow {
  id: string;
  level: number;
  classId: string;
  ascendancy: string;
  skill: string;
  treeVersion: string;
  /** Omitted slots are private. An empty string is a known empty slot. */
  items?: Record<string, string>;
  nodes?: Partial<Record<SampleScope, string[]>>;
}
export interface MetaSample {
  source: string;
  league: string;
  asOf: string;
  rows: SampleRow[];
}

export function sampleBuild(id: string, build: Pob2BuildState): SampleRow {
  const gear = gearInWeaponSet(build, activeGearSet(build));
  return {
    id,
    level: build.level,
    classId: build.classId,
    ascendancy: build.ascendancyId,
    skill: build.skills.find((s) => s.id === build.activeSkillSetupId)?.nameKo ?? '',
    treeVersion: build.treeVersion ?? (build.patchMode === '1.0' ? '1_0' : '0_5'),
    items: Object.fromEntries(
      Object.entries(gear).map(([slot, item]) => [
        slot,
        item.rarity === 'unique' ? item.nameKo : item.baseType || '',
      ]),
    ),
    nodes: { shared: build.allocatedNodeIds, ...build.weaponSetNodes },
  };
}

const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const label = (x: unknown) => (typeof x === 'string' && x.length <= 128 ? x.trim() : '');
export function parseSample(raw: string): MetaSample {
  if (raw.length > 5_000_000) throw new Error('파일은 5MB 이하로 준비하세요.');
  const x: unknown = JSON.parse(raw);
  if (
    !record(x) ||
    !label(x.league) ||
    !label(x.source) ||
    !Number.isFinite(Date.parse(label(x.asOf))) ||
    !Array.isArray(x.rows) ||
    !x.rows.length ||
    x.rows.length > 1000
  ) {
    throw new Error('출처·리그·관측 시각과 캐릭터 1~1,000개가 필요합니다.');
  }
  const rows = x.rows.map((r: unknown, i: number): SampleRow => {
    const fail = () => new Error(i + 1 + '번째 캐릭터 형식을 확인하세요.');
    if (!record(r) || !label(r.id)) throw fail();
    if (isCompleteBuildState(r.build)) return sampleBuild(label(r.id), r.build);
    if (
      !label(r.classId) ||
      typeof r.level !== 'number' ||
      !Number.isInteger(r.level) ||
      r.level < 1 ||
      r.level > 100
    )
      throw fail();
    const row: SampleRow = {
      id: label(r.id),
      classId: label(r.classId),
      level: r.level,
      ascendancy: label(r.ascendancy),
      skill: label(r.skill),
      treeVersion: label(r.treeVersion),
    };
    if (r.items != null) {
      if (!record(r.items) || Object.keys(r.items).length > 32) throw fail();
      const pairs = Object.entries(r.items).filter(([, v]) => v != null);
      if (pairs.some(([k, v]) => !label(k) || typeof v !== 'string' || v.length > 128)) throw fail();
      row.items = Object.fromEntries(pairs.map(([k, v]) => [k, label(v)]));
    }
    if (r.nodes != null) {
      if (!record(r.nodes)) throw fail();
      row.nodes = {};
      for (const key of ['shared', 'set1', 'set2', 'set3'] as const) {
        const ids = r.nodes[key];
        if (ids == null) continue;
        if (!Array.isArray(ids) || ids.length > 500 || ids.some((id) => !/^\d{1,10}$/.test(label(id))))
          throw fail();
        row.nodes[key] = ids;
      }
    }
    return row;
  });
  return { source: label(x.source), league: label(x.league), asOf: label(x.asOf), rows };
}

export function adoption(
  sample: MetaSample,
  tree: Pob2TreeData,
  scope: SampleScope,
  classId = '',
  level = 1,
  slot = '',
) {
  const unique = new Map(sample.rows.map((row) => [row.id, row]));
  const rows = [...unique.values()].filter((r) => (!classId || classId === r.classId) && r.level >= level);
  function count(get: (row: SampleRow) => string[] | undefined) {
    const counts = new Map<string, number>();
    let denominator = 0;
    for (const r of rows) {
      const fields = get(r);
      if (!fields) continue;
      denominator++;
      for (const name of new Set(fields)) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return {
      denominator,
      values: [...counts]
        .map(([name, n]) => ({ name, n, pct: (100 * n) / denominator }))
        .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)),
    };
  }
  let ignored = 0;
  const nodes = count((r) => {
    if (r.treeVersion !== tree.version || !r.nodes?.[scope]) return;
    const ids = [...new Set(r.nodes[scope])];
    const valid = ids.filter((id) => Object.hasOwn(tree.nodes, id));
    ignored += ids.length - valid.length;
    return ids.length && !valid.length ? undefined : valid;
  });
  return {
    rows,
    duplicates: sample.rows.length - unique.size,
    ignored,
    nodes,
    items: count((r) => {
      if (!r.items || !Object.keys(r.items).length) return;
      if (slot) return Object.hasOwn(r.items, slot) ? [r.items[slot]] : undefined;
      return Object.values(r.items);
    }),
    skills: count((r) => (r.skill ? [r.skill] : undefined)),
    ascendancies: count((r) => (r.ascendancy ? [r.ascendancy] : undefined)),
  };
}
