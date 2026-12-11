export interface OfficialLaunchFilterEntry {
  name: string;
  status: string;
  relation?: { kind: string; from?: string; to?: string };
}

export interface OfficialLaunchFilterGroup {
  section: string;
  category: string;
  filterField: 'Class' | 'BaseType' | null;
  copyable?: boolean;
  entries: readonly OfficialLaunchFilterEntry[];
}

export function escapePoe2FilterValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function buildOfficialLaunchFilterCondition(
  group: OfficialLaunchFilterGroup,
  entry?: OfficialLaunchFilterEntry,
): string {
  if (!group.filterField || group.copyable === false) return '';
  const field = entry ? 'BaseType' : group.filterField;
  const entries = entry ? [entry] : group.entries;
  const values = field === 'Class' ? [group.category] : entries.map(item => item.name);
  const unique = [...new Set(values.filter((value) => value.trim().length > 0))];
  if (unique.length === 0) return '';
  return `${field} == ${unique
    .map((value) => `"${escapePoe2FilterValue(value)}"`)
    .join(' ')}`;
}
