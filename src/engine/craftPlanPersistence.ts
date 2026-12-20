import type { CraftStep } from './craftSimEngine';

export const CRAFT_PLAN_STORAGE_KEY = 'wraeclast-ledger.craft-plans.v1';

export interface SavedCraftPlan {
  id: string;
  label: string;
  dataVersion: string;
  baseId: string;
  ilvl: number;
  targetModIds: string[];
  steps: CraftStep[];
  trials: number;
  seed: number;
  customWeightsText: string;
  savedAt: string;
}

export interface CraftPlanStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const storage = (): CraftPlanStorage | null => {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
};

function valid(value: unknown): value is SavedCraftPlan {
  if (!value || typeof value !== 'object') return false;
  const plan = value as Partial<SavedCraftPlan>;
  return typeof plan.id === 'string' && typeof plan.label === 'string' && typeof plan.dataVersion === 'string' &&
    typeof plan.baseId === 'string' && Number.isInteger(plan.ilvl) && Number(plan.ilvl) >= 1 && Number(plan.ilvl) <= 100 &&
    Array.isArray(plan.targetModIds) && plan.targetModIds.every((id) => typeof id === 'string') &&
    Array.isArray(plan.steps) && Number.isInteger(plan.trials) && Number(plan.trials) >= 100 && Number(plan.trials) <= 100_000 &&
    Number.isInteger(plan.seed) && Number(plan.seed) >= 0 && Number(plan.seed) <= 0xffffffff &&
    typeof plan.customWeightsText === 'string' && typeof plan.savedAt === 'string' && Number.isFinite(Date.parse(plan.savedAt));
}

export function readCraftPlans(target: CraftPlanStorage | null = storage()): SavedCraftPlan[] {
  if (!target) return [];
  try {
    const parsed = JSON.parse(target.getItem(CRAFT_PLAN_STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(valid).sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt)) : [];
  } catch { return []; }
}

export function saveCraftPlan(plan: Omit<SavedCraftPlan, 'id' | 'savedAt'>, target: CraftPlanStorage | null = storage()): SavedCraftPlan {
  const savedAt = new Date().toISOString();
  const saved: SavedCraftPlan = { ...plan, id: `craft-${Date.now().toString(36)}`, savedAt };
  if (!valid(saved)) throw new Error('저장할 제작 계획 입력이 올바르지 않습니다.');
  const plans = [saved, ...readCraftPlans(target)].slice(0, 20);
  try { target?.setItem(CRAFT_PLAN_STORAGE_KEY, JSON.stringify(plans)); } catch { /* session remains usable */ }
  return saved;
}

export function deleteCraftPlan(id: string, target: CraftPlanStorage | null = storage()): SavedCraftPlan[] {
  const plans = readCraftPlans(target).filter((plan) => plan.id !== id);
  try { target?.setItem(CRAFT_PLAN_STORAGE_KEY, JSON.stringify(plans)); } catch { /* session remains usable */ }
  return plans;
}
