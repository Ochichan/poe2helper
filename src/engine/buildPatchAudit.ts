/**
 * Multi-Patch Version Diff & Vault-Wide Build Impact Audit (WP-18).
 * Generalizes `craftPatchDiff.ts` across arbitrary snapshot pairs (`0.5 -> 1.0 -> 1.0.x`)
 * and audits all saved builds in the user's build vault for renamed/removed bases,
 * tree version drift, and 1.0 rule changes.
 */
import type { SavedBuildEntry } from '../types/pob2';
import type { CatalogEntry } from './craftCatalog';
import { compareCraftCatalogVersions, type PatchDifference } from './craftPatchDiff';

export interface MultiPatchDiffSummary {
  fromVersion: string;
  toVersion: string;
  totalDiffs: number;
  countsByStatus: Record<'added' | 'removed' | 'changed' | 'renamed' | 'translation', number>;
  differences: PatchDifference[];
}

export interface BuildPatchAuditIssue {
  severity: 'breaking' | 'warning' | 'info';
  category: 'tree_version' | 'base_removed' | 'base_renamed' | 'rule_1_0';
  slotOrTarget: string;
  messageKo: string;
}

export interface SavedBuildPatchAuditRow {
  buildId: string;
  buildName: string;
  classId: string;
  ascendancyId: string;
  treeVersion: string;
  issueCount: number;
  breakingCount: number;
  issues: BuildPatchAuditIssue[];
}

export function diffCatalogSnapshots(input: {
  fromVersion: string;
  toVersion: string;
  previousEntries: readonly CatalogEntry[];
  currentEntries: readonly CatalogEntry[];
}): MultiPatchDiffSummary {
  const differences = compareCraftCatalogVersions(input.previousEntries, input.currentEntries);
  const countsByStatus: MultiPatchDiffSummary['countsByStatus'] = {
    added: 0,
    removed: 0,
    changed: 0,
    renamed: 0,
    translation: 0,
  };
  for (const d of differences) {
    countsByStatus[d.status] += 1;
  }
  return {
    fromVersion: input.fromVersion,
    toVersion: input.toVersion,
    totalDiffs: differences.length,
    countsByStatus,
    differences,
  };
}

export function auditSavedBuildsForPatch(
  builds: readonly SavedBuildEntry[],
  patchDiff: MultiPatchDiffSummary,
  targetTreeVersion = '1_0',
): SavedBuildPatchAuditRow[] {
  const removedNames = new Set(
    patchDiff.differences
      .filter((d) => d.status === 'removed' && d.previous?.nameEn)
      .map((d) => d.previous!.nameEn.toLowerCase()),
  );
  const renamedMap = new Map<string, string>();
  for (const d of patchDiff.differences) {
    if (d.status === 'renamed' && d.previous?.nameEn && d.current?.nameEn) {
      renamedMap.set(d.previous.nameEn.toLowerCase(), d.current.nameEn);
    }
  }

  return builds.map((entry) => {
    const st = entry.state;
    const issues: BuildPatchAuditIssue[] = [];
    const curTree = st.treeVersion ?? (st.patchMode === '0.5' ? '0_5' : targetTreeVersion);

    if (curTree !== targetTreeVersion) {
      issues.push({
        severity: 'warning',
        category: 'tree_version',
        slotOrTarget: '패시브 트리',
        messageKo: `저장된 트리 버전(${curTree})이 최신 ${targetTreeVersion}과 다릅니다. 노드 배치를 재검토하세요.`,
      });
    }

    for (const [slotId, slot] of Object.entries(st.gear)) {
      const base = slot?.baseType?.trim();
      if (!base) continue;
      const lower = base.toLowerCase();
      if (removedNames.has(lower)) {
        issues.push({
          severity: 'breaking',
          category: 'base_removed',
          slotOrTarget: slot.slotKo || slotId,
          messageKo: `장착 베이스 "${base}"가 ${patchDiff.toVersion} 카탈로그에서 제거되었습니다.`,
        });
      } else if (renamedMap.has(lower)) {
        issues.push({
          severity: 'warning',
          category: 'base_renamed',
          slotOrTarget: slot.slotKo || slotId,
          messageKo: `장착 베이스 "${base}"가 "${renamedMap.get(lower)}"(으)로 이름이 변경되었습니다.`,
        });
      }
    }

    if (st.rule10ZeroTreeCrit) {
      issues.push({
        severity: 'info',
        category: 'rule_1_0',
        slotOrTarget: '1.0 치명타 규칙',
        messageKo: '1.0 트리 치명타 0화 추정 옵션이 활성화되어 있습니다. 정밀 PoB2 계산과 대조하세요.',
      });
    }

    return {
      buildId: entry.id,
      buildName: entry.nameKo || st.buildName,
      classId: st.classId,
      ascendancyId: st.ascendancyId,
      treeVersion: curTree,
      issueCount: issues.length,
      breakingCount: issues.filter((i) => i.severity === 'breaking').length,
      issues,
    };
  });
}
