import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { executeAiTool } from '../src/ai/toolRegistry';
import { calculationRuntimeInfo, executePob2BuildWithTrace } from '../src/engine/pob2Engine';
import { pob2VerificationBlockers } from '../src/engine/pob2XmlCodec';
import { calculationVersionForPatchMode, type LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';
import type { AppStore } from '../src/store/useAppStore';

const DATA = path.resolve(process.cwd(), 'public', 'data', 'pob2', '1_0');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-socketables.json'), 'utf8')),
};

function cyclone(level: number): Pob2BuildState {
  const base = createInitialPob2State();
  const gear = structuredClone(base.gear);
  for (const item of Object.values(gear)) {
    item.socketedIds = [];
    item.modLines = [];
  }
  Object.assign(gear.weapon, { physMin: 100, physMax: 200, eleMin: 0, eleMax: 0, attacksPerSec: 1 });
  return {
    ...base,
    patchMode: '1.0',
    classId: 'Duelist',
    ascendancyId: 'Knight',
    allocatedNodeIds: [],
    socketedJewels: {},
    gear,
    skills: [{
      id: 'cyclone', nameKo: '회오리바람', activeSkillId: 'CyclonePlayer', gemLevel: level,
      quality: 0, linkSockets: 2, supportIds: [], enabled: true,
    }],
    activeSkillSetupId: 'cyclone',
  };
}

describe('truthful PoE 2 1.0 calculation runtime', () => {
  it('keeps the full released catalogue while only enabling independently cross-checked calculations', () => {
    expect(bundle.tree.version).toBe('1_0');
    expect(bundle.gems.calculation).toMatchObject({ gameVersion: '1.0.0.1', coverage: 'verified_attack_base_multiplier' });
    expect(bundle.gems.activeSkills.length).toBe(913);
    expect(bundle.gems.supportGems.length).toBe(832);
    expect(bundle.gems.activeSkills.find((skill) => skill.id === 'SparkPlayer')).toMatchObject({
      name: 'Spark', calculationAvailable: false,
    });
    expect(bundle.gems.supportGems.find((skill) => skill.id === 'SupportBrutalityPlayer')).toMatchObject({
      name: 'Brutality I', calculationAvailable: false, moreDmgPct: 0,
    });
    expect(bundle.socketables.socketables).toEqual([]);
    expect(bundle.socketables.jewels).toEqual([]);
    const verified = bundle.gems.activeSkills.filter((skill) => skill.calculationAvailable !== false);
    expect(verified).toHaveLength(211);
    expect(verified.reduce((count, skill) => count + Object.keys(skill.damageMultiplierByLevel ?? {}).length, 0)).toBe(8_440);
    expect(verified.every((skill) => Number.isFinite(skill.attackSpeedModifierPct))).toBe(true);
    expect(['CyclonePlayer', 'ChannelledBloodiedBladePlayer', 'ChannelledSandScourPlayer'].map((id) => {
      const skill = verified.find((entry) => entry.id === id)!;
      return [skill.id, skill.damageMultiplierByLevel?.['1'], skill.damageMultiplierByLevel?.['20'], skill.damageMultiplierByLevel?.['40']];
    }).sort()).toEqual([
      ['ChannelledBloodiedBladePlayer', 60, 187, 497],
      ['CyclonePlayer', 18, 56, 149],
      ['ChannelledSandScourPlayer', 60, 187, 497],
    ].sort());
    expect(Object.fromEntries(verified.filter((skill) => ['CyclonePlayer', 'ChannelledBloodiedBladePlayer', 'ChannelledSandScourPlayer'].includes(skill.id))
      .map((skill) => [skill.id, skill.attackSpeedModifierPct]))).toEqual({
      ChannelledBloodiedBladePlayer: -10,
      CyclonePlayer: 230,
      ChannelledSandScourPlayer: 0,
    });
  });

  it('uses exact level data instead of the legacy geometric approximation', () => {
    const level1 = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, cyclone(1));
    const level40 = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, cyclone(40));
    expect(level1.trace.offense?.rawBaseAvg).toBe(27); // 150 average weapon hit * 18%
    expect(level40.trace.offense?.rawBaseAvg).toBe(223.5); // 150 * 149%
    expect(level40.report.effectiveGemLevel).toBe(40);
    expect(level1.report.calculation).toMatchObject({
      dataVersion: '1_0', gameVersion: '1.0.0.1', confidence: 'verified_base', verifiedBaseMultiplier: true,
      verifiedBaseMultiplierPct: 18, primaryWeaponBaseHit: 27,
      verifiedAttackSpeedModifierPct: 230, completeDpsAvailable: false,
    });
    expect(level1.report.effectiveDps).toBe(0);
    expect(level1.report.actionsPerSec).toBe(0);
    expect(level1.trace.offense?.effectiveDps).toBe(0);
  });

  it('downgrades unsupported inputs and never sends a 1.0 state to the 0.5 PoB2 VM', () => {
    const unsupported = { ...cyclone(20), skills: [{ ...cyclone(20).skills[0], supportIds: ['SupportBrutalityPlayer'] }] };
    const info = calculationRuntimeInfo(bundle.tree, bundle.gems, bundle.socketables, unsupported);
    expect(info.confidence).toBe('partial');
    expect(info.limitations).toContain('linked supports are outside verified 1.0 coverage');
    expect(pob2VerificationBlockers(unsupported)).toContainEqual(expect.stringContaining('0.5 기준'));
  });

  it('returns no offense numbers for selectable but unverified skills instead of using legacy defaults', () => {
    const spark = cyclone(20);
    spark.skills = [{ ...spark.skills[0], activeSkillId: 'SparkPlayer', nameKo: '스파크' }];
    const before = structuredClone(spark);
    const result = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, spark);
    expect(result.report.activeSkill).toBeNull();
    expect(result.report.effectiveDps).toBe(0);
    expect(result.trace.offense).toBeNull();
    expect(result.report.calculation).toMatchObject({ confidence: 'partial', verifiedBaseMultiplier: false });
    expect(result.report.calculation.limitations).toContain('active skill SparkPlayer is outside verified 1.0 coverage');
    expect(spark).toEqual(before);
  });

  it('exposes catalogue availability to AI and blocks tools that require complete DPS', () => {
    const state = cyclone(20);
    const report = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report;
    const store = { pob2Bundle: bundle, pob2State: state, pob2Report: report } as unknown as AppStore;
    const search = executeAiTool('search_gems_and_gear', { kind: 'active', query: 'Spark' }, store);
    expect(search.ok).toBe(true);
    expect(search.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'SparkPlayer', calculationAvailable: false }),
    ]));
    expect(executeAiTool('propose_build_changes', { operations: [{ kind: 'update_skill_supports', supportGemIds: ['SupportBrutalityPlayer'] }] }, store))
      .toMatchObject({ ok: false, data: { error: 'calculation_coverage' } });
    expect(executeAiTool('get_calcs_breakdown', {}, store).summaryKo).toContain('전체 DPS 검증 불가');
    const optimize = executeAiTool('optimize_support_links', {}, store);
    expect(optimize).toMatchObject({
      ok: false,
      data: { error: 'calculation_coverage', calculation: { dataVersion: '1_0', completeDpsAvailable: false } },
    });
  });

  it('selects calculation data by patch mode while keeping old builds on 0.5', () => {
    expect(calculationVersionForPatchMode(undefined)).toBe('0_5');
    expect(calculationVersionForPatchMode('0.5')).toBe('0_5');
    expect(calculationVersionForPatchMode('1.0')).toBe('1_0');
    expect(calculationVersionForPatchMode(undefined, '1_0')).toBe('1_0');
  });
});
