import type { Pob2BuildState } from '../types/pob2';
import type { PobPreciseView } from '../types/pobPrecise';
import { currentResults } from './calculationEvidence';
import { activeGearSet } from './activeGear';
import { skillAvailableInSet } from './weaponSetScenario';

export interface SpiritPlan {
  name: string;
  set: 1 | 2 | 3;
  total: number | null;
  reserved: number | null;
  effects: string;
  role: string;
}
export function amount(x: unknown) {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x <= 1_000_000 ? x : null;
}

export function readMember(value: unknown): SpiritPlan | null {
  if (!value || typeof value !== 'object') return null;
  const data = value as Record<string, unknown>;
  if (typeof data.name !== 'string' || ![1, 2, 3].includes(Number(data.set))) return null;
  return {
    name: data.name.slice(0, 60),
    set: Number(data.set) as SpiritPlan['set'],
    total: amount(data.total),
    reserved: amount(data.reserved),
    effects: typeof data.effects === 'string' ? data.effects.slice(0, 300) : '',
    role: typeof data.role === 'string' ? data.role.slice(0, 40) : '',
  };
}

export function fromCharacter(name: string, state: Pob2BuildState, precise?: PobPreciseView): SpiritPlan {
  const set = activeGearSet(state);
  const output = currentResults(precise);
  const stats = output && (output.weaponSet ?? set) === set ? output.player : null;
  const total = amount(stats?.Spirit);
  const free = stats?.SpiritUnreserved;
  const reserved =
    amount(stats?.SpiritReserved) ?? (total !== null && typeof free === 'number' ? amount(total - free) : null);
  const effects = state.skills
    .filter((s) => skillAvailableInSet(s, set, state))
    .map((s) => s.nameKo)
    .join(', ')
    .slice(0, 300);
  return { name, set, total, reserved, effects, role: '' };
}

export function partySummary(members: SpiritPlan[]) {
  const owners = new Map<string, string[]>();
  const balances = members.map((p) => {
    for (const effect of new Set(
      p.effects
        .split(',')
        .map((v) => v.trim().toLowerCase())
        .filter(Boolean),
    )) {
      owners.set(effect, [...(owners.get(effect) ?? []), p.name]);
    }
    return p.total === null || p.reserved === null ? null : p.total - p.reserved;
  });
  const missing = ['공격', '보조', '방어'].filter((r) => !members.some((p) => p.role === r));
  return { balances, missing, overlap: [...owners].filter(([, names]) => names.length > 1) };
}

export function changeSet(member: SpiritPlan, set: SpiritPlan['set']): SpiritPlan {
  return set === member.set ? member : { ...member, set, total: null, reserved: null, effects: '' };
}
