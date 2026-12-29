import type { LoadedPob2Bundle, Pob2CalculationVersion } from '../services/pob2DataLoader';
import type { Pob2BuildState, Pob2FormatDiagnostics, Pob2TreeSpec } from '../types/pob2';

const SUPPORTED_TREE_VERSIONS = new Set(['0_1', '0_2', '0_3', '0_4', '0_5', '1_0']);
// Only used to migrate old WLP2 saves that had a single, unscoped list.
const TREE_BLOCKER_PATTERNS = [
  /^현재 트리에 없는 패시브 ID가 \d+개 있습니다\.$/,
  /^여러 무기 세트에 중복된 패시브 ID가 \d+개 있습니다\.$/,
  /^내장 PoB2가 지원하지 않는 트리 버전 /,
  /^가져온 트리 버전 .*과 앱 트리 버전 .*이 다릅니다\.$/,
  /^(?:이 트리 버전은|무기 세트 III는 내장 PoB2 0\.5 엔진)/,
];

function nonTreeBlockers(diagnostics?: Pob2FormatDiagnostics): string[] {
  if (diagnostics?.buildBlockedReasons) return diagnostics.buildBlockedReasons;
  if (diagnostics?.source === 'ggg_build') return diagnostics.verificationBlockedReasons ?? [];
  return (diagnostics?.verificationBlockedReasons ?? []).filter(
    (reason) => !TREE_BLOCKER_PATTERNS.some((pattern) => pattern.test(reason)),
  );
}

export function calculationVersionForTreeSpec(spec: Pick<Pob2TreeSpec, 'treeVersion'>): Pob2CalculationVersion {
  return spec.treeVersion === '1_0' ? '1_0' : '0_5';
}

function diagnosticsSource(
  spec: Pick<Pob2TreeSpec, 'formatDiagnostics'>,
  carry?: Pob2FormatDiagnostics,
): Pob2FormatDiagnostics['source'] {
  return spec.formatDiagnostics?.source ?? carry?.source ?? 'pob2_xml';
}

/** Rechecks only the selected spec. Numeric IDs are never checked against another version's tree. */
export function validatePob2TreeSpec(
  spec: Pob2TreeSpec,
  bundle: LoadedPob2Bundle | null | undefined,
  carry?: Pob2FormatDiagnostics,
): Pob2FormatDiagnostics | undefined {
  const duplicateNodeIds = new Set<string>();
  const owners = new Map<string, number[]>();
  for (const [set, ids] of [
    [1, spec.weaponSetNodes?.set1 ?? []],
    [2, spec.weaponSetNodes?.set2 ?? []],
    [3, spec.weaponSetNodes?.set3 ?? []],
  ] as const) {
    for (const id of ids) owners.set(id, [...(owners.get(id) ?? []), set]);
  }
  for (const [id, sets] of owners) if (sets.length > 1) duplicateNodeIds.add(id);

  const expectedVersion = calculationVersionForTreeSpec(spec);
  const matchingBundle = bundle?.tree.version === expectedVersion ? bundle : null;
  const allIds = [
    ...spec.allocatedNodeIds,
    ...(spec.weaponSetNodes?.set1 ?? []),
    ...(spec.weaponSetNodes?.set2 ?? []),
    ...(spec.weaponSetNodes?.set3 ?? []),
  ];
  const unknownNodeIds = matchingBundle
    ? [...new Set(allIds.filter((id) => !matchingBundle.tree.nodes[id]))]
    : [];
  const unsupportedWeaponSets = spec.weaponSetNodes?.set3?.length && spec.treeVersion !== '1_0' ? [3] : [];
  const buildBlockedReasons = [...new Set([
    ...nonTreeBlockers(spec.formatDiagnostics),
    ...nonTreeBlockers(carry),
  ])];
  const verificationBlockedReasons = [...buildBlockedReasons];
  if (spec.treeVersion && !SUPPORTED_TREE_VERSIONS.has(spec.treeVersion)) {
    verificationBlockedReasons.push(`내장 PoB2가 지원하지 않는 트리 버전 ${spec.treeVersion}입니다.`);
  }
  if (bundle?.tree.version && spec.treeVersion && spec.treeVersion !== bundle.tree.version) {
    verificationBlockedReasons.push(`가져온 트리 버전 ${spec.treeVersion}과 앱 트리 버전 ${bundle.tree.version}이 다릅니다.`);
  }
  if (matchingBundle && unknownNodeIds.length > 0) {
    verificationBlockedReasons.push(`현재 트리에 없는 패시브 ID가 ${unknownNodeIds.length}개 있습니다.`);
  }
  if (duplicateNodeIds.size > 0) {
    verificationBlockedReasons.push(`여러 무기 세트에 중복된 패시브 ID가 ${duplicateNodeIds.size}개 있습니다.`);
  }
  // Legacy XML stores inactive set III ownership losslessly. The official
  // character bridge strips it before conversion, so only that path blocks.
  if (unsupportedWeaponSets.length > 0 && diagnosticsSource(spec, carry) === 'official_character') {
    verificationBlockedReasons.push('이 트리 버전은 무기 세트 III 패시브 소유권을 계산할 수 없습니다.');
  }

  const inputLosses = carry?.inputLosses ?? spec.formatDiagnostics?.inputLosses;
  if (
    !inputLosses?.length &&
    duplicateNodeIds.size === 0 &&
    unknownNodeIds.length === 0 &&
    unsupportedWeaponSets.length === 0 &&
    verificationBlockedReasons.length === 0
  ) return undefined;
  return {
    source: diagnosticsSource(spec, carry),
    buildBlockedReasons,
    ...(inputLosses?.length ? { inputLosses } : {}),
    ...(duplicateNodeIds.size > 0 ? { duplicateNodeIds: [...duplicateNodeIds] } : {}),
    ...(unknownNodeIds.length > 0 ? { unknownNodeIds } : {}),
    ...(unsupportedWeaponSets.length > 0 ? { unsupportedWeaponSets } : {}),
    ...(verificationBlockedReasons.length > 0 ? { verificationBlockedReasons } : {}),
  };
}

/** Writes current top-level edits back to the active saved spec before leaving it. */
export function snapshotActivePob2TreeSpec(state: Pob2BuildState, spec: Pob2TreeSpec): Pob2TreeSpec {
  return {
    ...spec,
    treeVersion: state.treeVersion ?? spec.treeVersion,
    classId: state.classId,
    ascendancyId: state.ascendancyId,
    allocatedNodeIds: [...state.allocatedNodeIds],
    socketedJewels: { ...state.socketedJewels },
    weaponSetNodes: state.weaponSetNodes ? structuredClone(state.weaponSetNodes) : undefined,
    anointedNodeId: state.anointedNodeId ?? null,
    attributeNodeChoices: state.attributeNodeChoices ? { ...state.attributeNodeChoices } : undefined,
    variantOverrides: state.variantOverrides ? { ...state.variantOverrides } : undefined,
    jewelItems: state.jewelItems ? { ...state.jewelItems } : undefined,
    timelessOverrides: state.timelessOverrides ? structuredClone(state.timelessOverrides) : undefined,
    formatDiagnostics: state.formatDiagnostics ? structuredClone(state.formatDiagnostics) : undefined,
  };
}

/** Restores one spec without carrying another spec's node diagnostics or dropping build-wide input losses. */
export function switchPob2TreeSpecState(
  state: Pob2BuildState,
  specId: string,
  bundle: LoadedPob2Bundle | null | undefined,
): Pob2BuildState {
  const specs = (state.treeSpecs ?? []).map((entry) =>
    entry.id === state.activeTreeSpecId ? snapshotActivePob2TreeSpec(state, entry) : entry,
  );
  const spec = specs.find((entry) => entry.id === specId);
  if (!spec) return state;
  const restored: Pob2BuildState = {
    ...state,
    treeVersion: spec.treeVersion ?? state.treeVersion,
    patchMode: spec.treeVersion ? (spec.treeVersion === '1_0' ? '1.0' : '0.5') : state.patchMode,
    classId: spec.classId ?? state.classId,
    ascendancyId: spec.ascendancyId ?? state.ascendancyId,
    allocatedNodeIds: [...spec.allocatedNodeIds],
    socketedJewels: { ...spec.socketedJewels },
    weaponSetNodes: spec.weaponSetNodes ? structuredClone(spec.weaponSetNodes) : undefined,
    anointedNodeId: spec.anointedNodeId ?? null,
    attributeNodeChoices: spec.attributeNodeChoices ? { ...spec.attributeNodeChoices } : undefined,
    variantOverrides: spec.variantOverrides ? { ...spec.variantOverrides } : undefined,
    jewelItems: spec.jewelItems ? { ...spec.jewelItems } : undefined,
    timelessOverrides: spec.timelessOverrides ? structuredClone(spec.timelessOverrides) : undefined,
    treeSpecs: specs,
    activeTreeSpecId: spec.id,
  };
  const treeDiagnostics = bundle
    ? validatePob2TreeSpec(spec, bundle, state.formatDiagnostics)
    : (() => {
        const carriedReasons = [...new Set([
          ...nonTreeBlockers(spec.formatDiagnostics),
          ...nonTreeBlockers(state.formatDiagnostics),
        ])];
        if (!spec.formatDiagnostics && carriedReasons.length === 0) return undefined;
        return {
          ...(spec.formatDiagnostics ?? { source: state.formatDiagnostics?.source ?? 'pob2_xml' as const }),
          buildBlockedReasons: carriedReasons,
          verificationBlockedReasons: [...new Set([...(spec.formatDiagnostics?.verificationBlockedReasons ?? []), ...carriedReasons])],
        };
      })();
  const inputLosses = state.formatDiagnostics?.inputLosses;
  restored.formatDiagnostics = treeDiagnostics
    ? { ...treeDiagnostics, ...(inputLosses?.length ? { inputLosses } : {}) }
    : inputLosses?.length
      ? { source: state.formatDiagnostics!.source, inputLosses }
      : undefined;
  return restored;
}
