import type { Pob2BuildState } from '../types/pob2';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import { officialGuideFromWorkstation } from './guideExport';
import { exportPob2XmlDetailed } from './pob2XmlCodec';
import { calculationVersionForPatchMode } from '../services/pob2DataLoader';

export function buildForSharing(state: Pob2BuildState, includeNotes = false): Pob2BuildState {
  if (includeNotes) return state;
  const clean = { ...state };
  delete clean.notes;
  return clean;
}

export function previewConversion(kind: 'game' | 'pob', state: Pob2BuildState, bundle: LoadedPob2Bundle | null) {
  if (!bundle || bundle.tree.version !== calculationVersionForPatchMode(state.patchMode, state.treeVersion)) {
    throw new Error('빌드와 같은 버전의 트리를 준비하고 있어요. 잠시 뒤 다시 시도하세요.');
  }
  if (kind === 'game') return officialGuideFromWorkstation(state, bundle);
  const result = exportPob2XmlDetailed(state, bundle);
  return {
    guide: null,
    warnings: [...result.warnings, ...result.unmappedSettings.map(key => `옮길 수 없는 설정 · ${key}`)],
  };
}
