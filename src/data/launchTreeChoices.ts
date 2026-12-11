import type { Pob2TreeData } from '../types/pob2';

export const LAUNCH_TREE_CHOICES_STORAGE_KEY = 'wraeclast_ledger_launch_tree_choices_v1';
export const LAUNCH_TREE_CHOICES_SCHEMA_VERSION = 1;

export type LaunchTreeChoiceSelections = Record<string, string>;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

interface StoredLaunchTreeChoices {
  schemaVersion: number;
  selections: LaunchTreeChoiceSelections;
}

export function launchTreeChoiceKey(treeVersion: string, parentNodeId: string): string {
  return `${treeVersion}:${parentNodeId}`;
}

function browserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function parseStored(storage: StorageLike): unknown {
  try {
    const raw = storage.getItem(LAUNCH_TREE_CHOICES_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Keep only selections whose version, parent and effect still exist in this exact launch tree. */
export function validateLaunchTreeChoices(tree: Pob2TreeData, value: unknown): LaunchTreeChoiceSelections {
  if (!value || typeof value !== 'object') return {};
  const stored = value as Partial<StoredLaunchTreeChoices>;
  if (stored.schemaVersion !== LAUNCH_TREE_CHOICES_SCHEMA_VERSION || !stored.selections || typeof stored.selections !== 'object') return {};
  const selections: LaunchTreeChoiceSelections = {};
  for (const [parentNodeId, node] of Object.entries(tree.nodes)) {
    if (!node.choiceEffects?.length) continue;
    const key = launchTreeChoiceKey(tree.version, parentNodeId);
    const effectId = stored.selections[key];
    if (typeof effectId === 'string' && node.choiceEffects.some((effect) => effect.id === effectId)) {
      selections[key] = effectId;
    }
  }
  return selections;
}

export function loadLaunchTreeChoices(
  tree: Pob2TreeData,
  storage: StorageLike | null = browserStorage(),
): LaunchTreeChoiceSelections {
  return storage ? validateLaunchTreeChoices(tree, parseStored(storage)) : {};
}

export function selectedLaunchTreeEffect(
  tree: Pob2TreeData,
  selections: LaunchTreeChoiceSelections,
  parentNodeId: string,
): string | null {
  const key = launchTreeChoiceKey(tree.version, parentNodeId);
  const selected = selections[key];
  return tree.nodes[parentNodeId]?.choiceEffects?.some((effect) => effect.id === selected) ? selected : null;
}

export function updateLaunchTreeChoice(
  tree: Pob2TreeData,
  selections: LaunchTreeChoiceSelections,
  parentNodeId: string,
  effectId: string | null,
): LaunchTreeChoiceSelections {
  const node = tree.nodes[parentNodeId];
  const key = launchTreeChoiceKey(tree.version, parentNodeId);
  const next = { ...selections };
  if (effectId === null) {
    delete next[key];
    return next;
  }
  if (!node?.choiceEffects?.some((effect) => effect.id === effectId)) return selections;
  next[key] = effectId;
  return next;
}

export function saveLaunchTreeChoices(
  tree: Pob2TreeData,
  selections: LaunchTreeChoiceSelections,
  storage: StorageLike | null = browserStorage(),
): boolean {
  if (!storage) return false;
  const normalized = validateLaunchTreeChoices(tree, {
    schemaVersion: LAUNCH_TREE_CHOICES_SCHEMA_VERSION,
    selections,
  });
  try {
    storage.setItem(LAUNCH_TREE_CHOICES_STORAGE_KEY, JSON.stringify({
      schemaVersion: LAUNCH_TREE_CHOICES_SCHEMA_VERSION,
      selections: normalized,
    }));
    return true;
  } catch {
    // The tree remains usable when storage is unavailable or full.
    return false;
  }
}
