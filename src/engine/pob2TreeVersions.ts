import { resolveClassTree } from './launchTreeClassOverrides';
import type { LoadedPob2Bundle, Pob2CalculationVersion } from '../services/pob2DataLoader';
import type { Pob2XmlTreeVersionInspection } from './pob2XmlCodec';

function nodeLabel(tree: LoadedPob2Bundle['tree'], id: string): string {
  const node = tree.nodes[id];
  if (!node) return `${id} (없음)`;
  const name = node.nameKo || node.name;
  return `${id} ${name}`;
}

export function describePob2NodeMeanings(
  nodeIds: readonly string[],
  version: Pob2CalculationVersion,
  bundle: LoadedPob2Bundle,
  otherBundle: LoadedPob2Bundle,
  characterClass?: string,
  ascendancy?: string,
): string {
  // Official characters put either the base class or its ascendancy in the class field.
  const forCharacter = ({ tree }: LoadedPob2Bundle) => {
    if (!characterClass) return tree;
    const cls = tree.classes.find(c => c.id === characterClass || c.ascendancies.some(a => a.id === characterClass));
    return cls ? resolveClassTree(tree, cls.id, ascendancy ?? characterClass) : tree;
  };
  const current = forCharacter(bundle);
  const other = forCharacter(otherBundle);
  const differing = nodeIds.filter((id) => {
    const here = current.nodes[id];
    const there = other.nodes[id];
    return !here || !there || here.name !== there.name || here.nameKo !== there.nameKo;
  });
  const sample = (differing.length > 0 ? differing : nodeIds).slice(0, 5);
  return `${version.replace('_', '.')} 노드 의미 · ${sample.length > 0 ? sample.map((id) => nodeLabel(current, id)).join(', ') : '선택 노드 없음'}`;
}

export interface OfficialCharacterTreeEvidence {
  explicitVersion: Pob2CalculationVersion | null;
  className: string;
  nodeIds: string[];
}

/** Reads only documented character/passive metadata; item or schema version strings are not patch evidence. */
export function inspectOfficialCharacterTreeEvidence(text: string): OfficialCharacterTreeEvidence {
  try {
    const root = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
    const character = root.character && typeof root.character === 'object'
      ? root.character as Record<string, unknown>
      : root;
    const raw = character.passives ?? character.passive_skills;
    const passive = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const metadata = passive.metadata && typeof passive.metadata === 'object'
      ? passive.metadata as Record<string, unknown>
      : {};
    const versionText = typeof metadata.version === 'string' ? metadata.version.trim() : '';
    const explicitVersion = /^1[._]0(?:\.0)?$/.test(versionText)
      ? '1_0'
      : /^0[._]5(?:\.0)?$/.test(versionText)
        ? '0_5'
        : null;
    const ids: string[] = [];
    const accept = (value: unknown) => {
      if ((typeof value === 'string' || typeof value === 'number') && /^\d{1,10}$/.test(String(value))) ids.push(String(value));
    };
    if (Array.isArray(passive.hashes)) passive.hashes.forEach(accept);
    if (passive.specialisations && typeof passive.specialisations === 'object') {
      for (const values of Object.values(passive.specialisations as Record<string, unknown>)) {
        if (Array.isArray(values)) values.forEach(accept);
      }
    }
    return {
      explicitVersion,
      className: typeof character.class === 'string' ? character.class : '',
      nodeIds: [...new Set(ids)],
    };
  } catch {
    return { explicitVersion: null, className: '', nodeIds: [] };
  }
}

/** Human-readable evidence shown before assigning unversioned numeric passive IDs. */
export function describePob2TreeCandidate(
  inspection: Pob2XmlTreeVersionInspection,
  version: Pob2CalculationVersion,
  bundle: LoadedPob2Bundle,
  otherBundle: LoadedPob2Bundle,
): string {
  const candidate = inspection.candidates[version];
  const cls = bundle.tree.classes.find((entry) =>
    entry.id.toLowerCase() === candidate.classId?.toLowerCase() ||
    entry.name.toLowerCase() === candidate.classId?.toLowerCase(),
  );
  const asc = cls?.ascendancies.find((entry) =>
    entry.id.toLowerCase() === candidate.ascendancyId?.toLowerCase() ||
    entry.name.toLowerCase() === candidate.ascendancyId?.toLowerCase(),
  );
  const identity = [cls?.nameKo || cls?.name || candidate.classId || '직업 불명', asc?.nameKo || asc?.name || candidate.ascendancyId]
    .filter(Boolean)
    .join(' / ');
  return `${version.replace('_', '.')} 해석 · ${identity} · ${describePob2NodeMeanings(inspection.nodeIds, version, bundle, otherBundle, cls?.id, asc?.id)}`;
}
