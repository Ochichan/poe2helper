import { createContext, useContext, useState, type ReactNode } from 'react';
import type { CraftItem, CraftResult, CraftStep } from '../engine/craftSimEngine';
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
  history: { step: CraftStep; item: CraftItem }[];
  imprints: CraftImprint[];
  steps: CraftStep[];
  start: 'current' | 'base';
  trials: number;
  seed: number;
  estimate: { inputKey: string; result: CraftResult } | null;
}

function newSession(selection: CraftSelection): Workbench {
  return { selection, history: [], imprints: [], steps: [], start: 'current', trials: 1000,
    seed: crypto.getRandomValues(new Uint32Array(1))[0], estimate: null };
}

const Context = createContext<{
  session: Workbench;
  version: '1_0' | '0_5';
  switchVersion: (version: '1_0' | '0_5') => void;
  update: (patch: Partial<Omit<Workbench, 'selection'>>) => void;
  select: (selection: CraftSelection) => void;
} | null>(null);

export function CraftWorkbenchProvider({ children }: { children: ReactNode }) {
  const [version, switchVersion] = useState<'1_0' | '0_5'>('1_0');
  const initialSession = () => newSession({
    baseId: 'Metadata/Items/Weapons/OneHandWeapons/Wands/FourWand3', ilvl: 82, targetModIds: [],
  });
  const [sessions, setSessions] = useState(() => ({ '1_0': initialSession(), '0_5': initialSession() }));
  const session = sessions[version];
  const setSession = (updater: (previous: Workbench) => Workbench) =>
    setSessions(previous => ({ ...previous, [version]: updater(previous[version]) }));
  const update = (patch: Partial<Omit<Workbench, 'selection'>>) => setSession(prev => ({ ...prev, ...patch }));
  const select = (selection: CraftSelection) => setSession(prev =>
    prev.selection.baseId === selection.baseId && prev.selection.ilvl === selection.ilvl
      ? { ...prev, selection } : newSession(selection));
  return <Context.Provider value={{ session, update, select, version, switchVersion }}>{children}</Context.Provider>;
}

export function useCraftWorkbench() {
  const context = useContext(Context);
  if (!context) throw new Error('CraftWorkbenchProvider is required');
  return context;
}
