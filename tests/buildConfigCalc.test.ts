import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { DEFAULT_BUILD_CONFIG, resolveBuildConfig } from '../src/engine/buildConfigEngine';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import { findCustomLinesWithoutEffect } from '../src/engine/buildConfigInsight';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import type { Pob2BuildConfig, Pob2BuildState, Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../src/types/pob2';
import { legacyGoldenCases, legacyGoldenStates } from './helpers/legacyGoldenCases';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const tree: Pob2TreeData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8'));
const gems: Pob2GemsData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8'));
const socketables: Pob2SocketablesData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8'));
const golden = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'tests', 'fixtures', 'buildLegacyGolden.json'), 'utf8'));

const calc = (state: Pob2BuildState) => calculatePob2Build(tree, gems, socketables, state);
const withConfig = (state: Pob2BuildState, patch: Partial<Pob2BuildConfig>): Pob2BuildState => ({
  ...state,
  config: { ...resolveBuildConfig(state.config), ...patch },
});

const states = legacyGoldenStates();
const presetKey = Object.keys(states).find((key) => key.startsWith('preset:')) as string;
const preset = states[presetKey];
const initial = states['initial:starter-tree'];
// No tree or gear, so resistance stays below the cap and the quest and penalty values show.
const bare: Pob2BuildState = {
  ...states['initial:empty-tree'],
  gear: Object.fromEntries(
    Object.entries(states['initial:empty-tree'].gear).map(([slot, item]) => [slot, { ...item, modLines: [], socketedIds: [] }]),
  ) as unknown as Pob2BuildState['gear'],
};

describe('legacy equality', () => {
  it('matches the recorded numbers for a build without config', () => {
    const cases = legacyGoldenCases();
    expect(Object.keys(cases)).toHaveLength(13);
    expect(cases).toEqual(golden);
  });

  it('matches the recorded numbers for an explicit default config', () => {
    expect(legacyGoldenCases((s) => ({ ...s, config: resolveBuildConfig(undefined) }))).toEqual(golden);
  });
});

describe('settings move the right number', () => {
  it('derives the resistance penalty from acts, or from the level when null', () => {
    const lowRes = { ...bare, level: 70 };
    expect(calc(lowRes).resistPenaltyPct).toBe(-60);
    expect(calc(withConfig(lowRes, { resistPenaltyActs: 0 })).resistPenaltyPct).toBe(0);
    expect(calc(withConfig(lowRes, { resistPenaltyActs: 6 })).resistPenaltyPct).toBe(-60);
    expect(calc(withConfig(lowRes, { resistPenaltyActs: 3 })).resistPenaltyPct).toBe(-30);
    const zero = calc(withConfig(lowRes, { resistPenaltyActs: 0 }));
    const six = calc(withConfig(lowRes, { resistPenaltyActs: 6 }));
    expect(zero.eleResPct).toBeGreaterThan(six.eleResPct);
  });

  it('adds quest life, spirit and resistance', () => {
    const base = calc(initial);
    const life = calc(withConfig(initial, { quest: { ...DEFAULT_BUILD_CONFIG.quest, life: 20 } }));
    expect(life.totalLife).toBeGreaterThan(base.totalLife);
    const noSpirit = calc(withConfig(initial, { quest: { ...DEFAULT_BUILD_CONFIG.quest, spirit: 0 } }));
    expect(noSpirit.totalSpirit).toBeLessThan(base.totalSpirit);

    const uncapped = withConfig({ ...bare, level: 70 }, { resistPenaltyActs: 6 });
    const resBase = calc(uncapped);
    const resFire = calc(withConfig(uncapped, { quest: { ...DEFAULT_BUILD_CONFIG.quest, fireResPct: 30 } }));
    expect(resFire.eleResPct).toBeGreaterThan(resBase.eleResPct);
  });

  it('scales dps and every link step with enemy damage taken', () => {
    const base = calc(preset);
    const more = calc(withConfig(preset, { enemyDamageTakenIncPct: 50 }));
    expect(base.effectiveDps).toBeGreaterThan(0);
    expect(Math.abs(more.effectiveDps - base.effectiveDps * 1.5)).toBeLessThanOrEqual(1);
    expect(more.linkProgression.length).toBeGreaterThan(0);
    more.linkProgression.forEach((step, i) => {
      expect(Math.abs(step.dps - base.linkProgression[i].dps * 1.5)).toBeLessThanOrEqual(1);
    });
  });

  it('lowers physical mitigation when the enemy hit is larger', () => {
    const armoured = Object.values(states).find((s) => calc(s).totalArmour > 0) as Pob2BuildState;
    expect(armoured).toBeDefined();
    const small = calc(armoured);
    const large = calc(withConfig(armoured, { enemyHitDamage: 20000 }));
    expect(large.physMitigationPct).toBeLessThan(small.physMitigationPct);
  });
});

describe('conditions', () => {
  const line = '100% increased Damage while on Low Life';
  it('counts a conditional custom line only when its condition holds', () => {
    const base = calc(preset);
    const always = calc(withConfig(preset, { customModLines: [line], conditions: null }));
    expect(always.effectiveDps).toBeGreaterThan(base.effectiveDps);
    expect(always.conditionalLinesSkipped).toBe(0);

    // The build's own conditional lines are skipped too, so the baseline uses the same conditions.
    const offBase = calc(withConfig(preset, { conditions: {} }));
    const off = calc(withConfig(preset, { customModLines: [line], conditions: {} }));
    expect(off.effectiveDps).toBe(offBase.effectiveDps);
    expect(off.conditionalLinesSkipped).toBeGreaterThanOrEqual(1);

    const on = calc(withConfig(preset, { customModLines: [line], conditions: { lowLife: true } }));
    expect(on.effectiveDps).toBeGreaterThan(offBase.effectiveDps);
  });
});

describe('custom lines', () => {
  it('reads a stat line like a gear mod line', () => {
    const base = calc(initial);
    expect(calc(withConfig(initial, { customModLines: ['+500 to maximum Life'] })).totalLife).toBeGreaterThan(base.totalLife);
  });

  it('ignores a line the parser cannot read', () => {
    const base = calc(initial);
    const next = calc(withConfig(initial, { customModLines: ['xyzzy plugh nonsense'] }));
    expect(next).toEqual(base);
  });
});

describe('settings equal the same value typed as a stat line', () => {
  const lowRes = withConfig({ ...bare, level: 70 }, { resistPenaltyActs: 6 });
  const numbers = (state: Pob2BuildState) => {
    const { totalLife, eleResPct, totalSpirit } = calc(state);
    return { totalLife, eleResPct, totalSpirit };
  };

  it('adds quest life, spirit and resistance by the amounts set', () => {
    const quest = { ...DEFAULT_BUILD_CONFIG.quest, spirit: 130, life: 20, fireResPct: 30 };
    const typed = ['+30 to Spirit', '+20 to maximum Life', '+30% to Fire Resistance'];
    expect(numbers(withConfig(lowRes, { quest }))).toEqual(numbers(withConfig(lowRes, { customModLines: typed })));
    expect(calc(withConfig(lowRes, { quest })).eleResPct - calc(lowRes).eleResPct).toBe(10);
    const each = { ...DEFAULT_BUILD_CONFIG.quest, fireResPct: 10, coldResPct: 10, lightningResPct: 10 };
    expect(calc(withConfig(lowRes, { quest: each })).eleResPct - calc(lowRes).eleResPct).toBe(10);
  });
});

describe('custom lines without effect', () => {
  const find = (state: Pob2BuildState) => findCustomLinesWithoutEffect(tree, gems, socketables, state);

  it('lists a line the parser cannot read and a line whose condition is off, and no line that moves a number', () => {
    const lines = ['+500 to maximum Life', 'not a stat line', '100% increased Damage while on Low Life'];
    expect(find(withConfig(preset, { customModLines: lines, conditions: {} }))).toEqual(lines.slice(1));
    expect(find(withConfig(preset, { customModLines: lines, conditions: { lowLife: true } }))).toEqual(['not a stat line']);
    expect(find(withConfig(preset, { customModLines: lines }))).toEqual(['not a stat line']);
    expect(find(preset)).toEqual([]);
  });
});

describe('conditional derived rules', () => {
  const line = '50% of Armour also applies to Elemental Damage while Shapeshifted';
  const armoured: Pob2BuildState = {
    ...bare,
    level: 70,
    gear: { ...bare.gear, body_armour: { ...bare.gear.body_armour, armour: 4000 } },
  };

  it('never counts the shapeshifted armour rule without conditions, and counts it only while shapeshifted with them', () => {
    const base = calc(armoured).eleMaxHit;
    expect(calc(withConfig(armoured, { customModLines: [line] })).eleMaxHit).toBe(base);
    expect(calc(withConfig(armoured, { customModLines: [line], conditions: {} })).eleMaxHit).toBe(base);
    expect(calc(withConfig(armoured, { customModLines: [line], conditions: { shapeshifted: true } })).eleMaxHit).toBeGreaterThan(base);
  });
});

describe('isCompleteBuildState config', () => {
  const state = createInitialPob2State();
  it('accepts a missing config, an empty record and any other record', () => {
    expect(isCompleteBuildState(state)).toBe(true);
    expect(isCompleteBuildState({ ...state, config: {} })).toBe(true);
    expect(isCompleteBuildState({ ...state, config: { unknownLater: [1, 2] } })).toBe(true);
  });

  it('rejects a config that is not a record', () => {
    expect(isCompleteBuildState({ ...state, config: 'x' })).toBe(false);
    expect(isCompleteBuildState({ ...state, config: [] })).toBe(false);
    expect(isCompleteBuildState({ ...state, config: null })).toBe(false);
  });
});
