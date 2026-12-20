import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { Pob2BuildState } from '../types/pob2';
import type { PobOutputs } from '../types/pobPrecise';
import { withPobBuildState } from '../store/usePobPrecise';
import { pob2VerificationBlockers } from './pob2XmlCodec';
import { buildBossBaselineState, type BossBaselinePresetId } from './buildFloors';
import { weaponSetScenario, type WeaponSet } from './weaponSetScenario';

export interface WeaponSetMetrics {
  dps: number;
  ehp: number;
  skill: string;
  str: number;
  dex: number;
  int: number;
  eleResPct: number;
  freeSpirit: number;
  physMaxHit: number;
  warnings: string[];
}
export type WeaponSetVerification = Record<'set1' | 'set2', { before: WeaponSetMetrics; after: WeaponSetMetrics }>;

const unusedPoints = /^You have \d+ Weapon set [12] passives available$/i;
const requirement = /^You do not meet the .*requirement/i;

function value(output: PobOutputs['player'], field: string): number {
  const n = output[field];
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error(`PoB2에서 ${field} 값을 검증할 수 없습니다.`);
  return n;
}

export async function verifyWeaponSetTransition(
  bundle: LoadedPob2Bundle, before: Pob2BuildState, after: Pob2BuildState,
  options: {
    set1SetupId?: string; set2SetupId?: string; set1BossPreset?: BossBaselinePresetId; set2BossPreset?: BossBaselinePresetId;
    signal?: AbortSignal; minEleResPct?: number;
  } = {},
): Promise<WeaponSetVerification> {
  const run = async (base: Pob2BuildState, set: WeaponSet): Promise<WeaponSetMetrics> => {
    options.signal?.throwIfAborted();
    const issues = pob2VerificationBlockers(base);
    if (issues.length) throw new Error(issues.join(' · '));
    const scenario = weaponSetScenario(base, set, set === 1 ? options.set1SetupId : options.set2SetupId, bundle.gems);
    const preset = set === 1 ? options.set1BossPreset : options.set2BossPreset;
    const state = preset ? buildBossBaselineState({ ...scenario, pobConfig: scenario.pobConfig ?? {} }, { preset, gemsData: bundle.gems }).evalState : scenario;
    const setupIdx = state.skills.findIndex(s => s.id === state.activeSkillSetupId);
    // A legacy single loadout implicitly reuses its primary gear until a distinct second pair is configured.
    if (set === 2 && !state.weaponSet2) state.weaponSet2 = { weapon: state.gear.weapon, offhand: state.gear.offhand };
    const warningAllowed = (s: string) => unusedPoints.test(s) || requirement.test(s);
    return withPobBuildState(state, bundle, async call => {
      const output = await call<PobOutputs>('outputs');
      options.signal?.throwIfAborted();
      const selectedSkill = state.skills[setupIdx];
      if (output.weaponSet !== set || (selectedSkill && (output.mainSkill.socketGroup !== setupIdx + 1 ||
          !output.mainSkill.name || output.mainSkill.skillId !== selectedSkill.activeSkillId))) {
        throw new Error(`PoB2가 요청한 무기 세트 ${set} 또는 주력 스킬을 사용하지 않았습니다.`);
      }
      const modes = output.passiveOwnership;
      const expected = new Map<string, number>(state.allocatedNodeIds.map(id => [id, 0]));
      for (const id of state.weaponSetNodes?.set1 ?? []) expected.set(id, 1);
      for (const id of state.weaponSetNodes?.set2 ?? []) expected.set(id, 2);
      if (!modes || [...expected].some(([id, mode]) => modes[id] !== mode) ||
          Object.entries(modes).some(([id, mode]) => mode > 0 && expected.get(id) !== mode)) {
        throw new Error('PoB2가 실제로 유지한 패시브 소속이 요청한 트리와 다릅니다.');
      }
      const blocking = output.warnings.filter(w => !warningAllowed(w));
      if (blocking.length) throw new Error(blocking.join(' · '));
      const omitted = output.notCounted.map(row => `PoB2 미적용 옵션(${row.slot ?? row.source}): ${row.line}`);
      const actor = output.mainSkill.isMinion && output.minion ? output.minion : output.player;
      return {
        dps: setupIdx < 0 ? 0 : value(actor, typeof actor.CombinedDPS === 'number' ? 'CombinedDPS' : 'TotalDPS'),
        ehp: value(output.player, 'TotalEHP'), skill: setupIdx < 0 ? '배정된 스킬 없음' : output.mainSkill.name!,
        str: value(output.player, 'Str'), dex: value(output.player, 'Dex'), int: value(output.player, 'Int'),
        eleResPct: Math.min(...['FireResist', 'ColdResist', 'LightningResist'].map(key => value(output.player, key))),
        freeSpirit: value(output.player, 'SpiritUnreserved'), physMaxHit: value(output.player, 'PhysicalMaximumHitTaken'),
        warnings: [...output.warnings, ...omitted],
      };
    }, warningAllowed);
  };
  const compare = async (set: WeaponSet) => {
    const baseline = await run(before, set);
    const candidate = await run(after, set);
    const newIssues = candidate.warnings.filter(w => !unusedPoints.test(w) && !baseline.warnings.includes(w));
    if (newIssues.length) throw new Error(newIssues.join(' · '));
    if (candidate.freeSpirit < Math.min(0, baseline.freeSpirit)) throw new Error(`무기 세트 ${set}의 정신력이 부족합니다.`);
    if (options.minEleResPct !== undefined && candidate.eleResPct < options.minEleResPct) {
      throw new Error(`무기 세트 ${set} 최저 원소 저항 ${candidate.eleResPct}% (요청 ${options.minEleResPct}%)`);
    }
    return { before: baseline, after: candidate };
  };
  return { set1: await compare(1), set2: await compare(2) };
}
