import { createContext, useContext, useState, type ReactNode } from 'react';
import type { CraftItem, CraftResult, CraftStep } from '../engine/craftSimEngine';
import type { CraftSelection } from '../types/craftSelection';

interface Workbench {
  selection: CraftSelection;
  history: { step: CraftStep; item: CraftItem }[];
  steps: CraftStep[];
  start: 'current' | 'base';
  trials: number;
  seed: number;
  estimate: { inputKey: string; result: CraftResult } | null;
}

function newSession(selection: CraftSelection): Workbench {
  return { selection, history: [], steps: [], start: 'current', trials: 1000,
    seed: crypto.getRandomValues(new Uint32Array(1))[0], estimate: null };
}

const Context = createContext<{
  session: Workbench;
  update: (patch: Partial<Omit<Workbench, 'selection'>>) => void;
  select: (selection: CraftSelection) => void;
} | null>(null);

export function CraftWorkbenchProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState(() => newSession({
    baseId: 'Metadata/Items/Weapons/OneHandWeapons/Wands/FourWand3', ilvl: 82, targetModIds: [],
  }));
  const update = (patch: Partial<Omit<Workbench, 'selection'>>) => setSession(prev => ({ ...prev, ...patch }));
  const select = (selection: CraftSelection) => setSession(prev =>
    prev.selection.baseId === selection.baseId && prev.selection.ilvl === selection.ilvl
      ? { ...prev, selection } : newSession(selection));
  return <Context.Provider value={{ session, update, select }}>{children}</Context.Provider>;
}

export function useCraftWorkbench() {
  const context = useContext(Context);
  if (!context) throw new Error('CraftWorkbenchProvider is required');
  return context;
}
