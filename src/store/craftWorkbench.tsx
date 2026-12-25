import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CraftItem, CraftResult, CraftStep } from '../engine/craftSimEngine';
import { saveCraftOverlayHandoff } from '../services/craftOverlaySync';
import type { CraftSelection } from '../types/craftSelection';

export interface CraftImprint {
  id: string;
  label: string;
  item: CraftItem;
  historySnapshot: { step: CraftStep; item: CraftItem }[];
  savedAt: number;
}

interface Workbench {
  selection: CraftSelection;
  guideRawText: string;
  history: { step: CraftStep; item: CraftItem }[];
  imprints: CraftImprint[];
  steps: CraftStep[];
  start: 'current' | 'base';
  trials: number;
  seed: number;
  estimate: { inputKey: string; result: CraftResult } | null;
}

function newSession(selection: CraftSelection, guideRawText = ''): Workbench {
  return {
    selection,
    guideRawText,
    history: [],
    imprints: [],
    steps: [],
    start: 'current',
    trials: 1000,
    seed: crypto.getRandomValues(new Uint32Array(1))[0],
    estimate: null,
  };
}

const Context = createContext<{
  session: Workbench;
  version: '1_0' | '0_5';
  switchVersion: (version: '1_0' | '0_5') => void;
  update: (patch: Partial<Omit<Workbench, 'selection'>>) => void;
  select: (selection: CraftSelection, options?: { syncOverlay?: boolean; preserveRawText?: boolean }) => void;
  setGuideRawText: (rawText: string, options?: { syncOverlay?: boolean }) => void;
} | null>(null);

export function CraftWorkbenchProvider({ children }: { children: ReactNode }) {
  const [version, switchVersion] = useState<'1_0' | '0_5'>('1_0');
  const versionRef = useRef(version);
  versionRef.current = version;

  const initialSession = () =>
    newSession({
      baseId: 'Metadata/Items/Weapons/OneHandWeapons/Wands/FourWand3',
      ilvl: 82,
      targetModIds: [],
    });
  const [sessions, setSessions] = useState(() => ({ '1_0': initialSession(), '0_5': initialSession() }));
  const session = sessions[version];

  const update = useCallback((patch: Partial<Omit<Workbench, 'selection'>>) => {
    const v = versionRef.current;
    setSessions((previous) => ({ ...previous, [v]: { ...previous[v], ...patch } }));
  }, []);

  const select = useCallback((selection: CraftSelection, options?: { syncOverlay?: boolean; preserveRawText?: boolean }) => {
    const v = versionRef.current;
    const shouldSync = options?.syncOverlay !== false;
    setSessions((previous) => {
      const prev = previous[v];
      const sameBaseAndIlvl = prev.selection.baseId === selection.baseId && prev.selection.ilvl === selection.ilvl;
      const nextRawText =
        prev.selection.baseId === selection.baseId || options?.preserveRawText ? prev.guideRawText : '';
      const nextWorkbench = sameBaseAndIlvl ? { ...prev, selection } : newSession(selection, nextRawText);
      if (shouldSync && v === '1_0') {
        saveCraftOverlayHandoff({ selection: nextWorkbench.selection, rawText: nextWorkbench.guideRawText });
      }
      return { ...previous, [v]: nextWorkbench };
    });
  }, []);

  const setGuideRawText = useCallback((rawText: string, options?: { syncOverlay?: boolean }) => {
    const v = versionRef.current;
    const shouldSync = options?.syncOverlay !== false;
    setSessions((previous) => {
      const prev = previous[v];
      if (prev.guideRawText === rawText) return previous;
      const nextWorkbench = { ...prev, guideRawText: rawText };
      if (shouldSync && v === '1_0') {
        saveCraftOverlayHandoff({ selection: nextWorkbench.selection, rawText });
      }
      return { ...previous, [v]: nextWorkbench };
    });
  }, []);

  const value = useMemo(
    () => ({ session, update, select, setGuideRawText, version, switchVersion }),
    [session, update, select, setGuideRawText, version],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useCraftWorkbench() {
  const context = useContext(Context);
  if (!context) throw new Error('CraftWorkbenchProvider is required');
  return context;
}
