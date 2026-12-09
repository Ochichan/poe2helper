import { describe, expect, it } from 'vitest';
import {
  COMBAT_CONDITIONS,
  CUSTOM_MOD_LINES_MAX,
  CUSTOM_MOD_LINE_MAX_CHARS,
  DEFAULT_BUILD_CONFIG,
  defaultCombatConditions,
  isStatLineActive,
  mergeBuildConfig,
  resistPenaltyPct,
  resolveBuildConfig,
  sameBuildConfig,
} from '../src/engine/buildConfigEngine';

describe('build config: combat conditions', () => {
  const allOff = Object.fromEntries(COMBAT_CONDITIONS.map((condition) => [condition.id, false]));
  const only = (...ids: string[]) => ({ ...allOff, ...Object.fromEntries(ids.map((id) => [id, true])) });

  it('counts every line when conditions are not set', () => {
    expect(isStatLineActive('25% increased Attack Damage while on Low Life', null)).toBe(true);
    expect(isStatLineActive('30% reduced Evasion Rating if you haven\'t been Hit Recently', null)).toBe(true);
  });

  it('counts a conditional line only while its condition holds', () => {
    const line = '25% increased Attack Damage while on Low Life';
    expect(isStatLineActive(line, allOff)).toBe(false);
    expect(isStatLineActive(line, only('lowLife'))).toBe(true);
  });

  it('counts a negated line only while its condition does not hold', () => {
    const line = "30% reduced Evasion Rating if you haven't been Hit Recently";
    expect(isStatLineActive(line, allOff)).toBe(true);
    expect(isStatLineActive(line, only('hitRecently'))).toBe(false);
    expect(isStatLineActive('100% increased Evasion Rating if you have been Hit Recently', only('hitRecently'))).toBe(true);
    expect(isStatLineActive("15% increased Attack Speed if you've been Hit Recently", allOff)).toBe(false);
  });

  it('leaves a line without a catalogued condition alone', () => {
    expect(isStatLineActive('12% increased Spell Damage', allOff)).toBe(true);
    expect(isStatLineActive('20% increased Damage while Dual Wielding', allOff)).toBe(true);
  });

  it('needs every non-enemy condition a line names, and any one of its enemy states', () => {
    const line = '50% increased Damage against Immobilised Enemies while Shapeshifted';
    expect(isStatLineActive(line, only('enemyImmobilised'))).toBe(false);
    expect(isStatLineActive(line, only('shapeshifted'))).toBe(false);
    expect(isStatLineActive(line, only('enemyImmobilised', 'shapeshifted'))).toBe(true);
    const either = '20% increased Damage with Hits against Chilled or Frozen Enemies';
    expect(isStatLineActive(either, only('enemyFrozen'))).toBe(true);
    expect(isStatLineActive(either, allOff)).toBe(false);
  });

  it('uses the catalogue default for a condition the player has not set', () => {
    expect(isStatLineActive('16% increased Attack Damage against Rare or Unique Enemies', {})).toBe(true);
    expect(isStatLineActive('8% increased Attack Damage while moving', {})).toBe(false);
    expect(defaultCombatConditions().enemyRareOrUnique).toBe(true);
  });

  it('reads the wordings the tree uses for enemy life and rare and unique enemies', () => {
    expect(isStatLineActive('40% increased Damage against Rare and Unique Enemies', allOff)).toBe(false);
    expect(isStatLineActive('10% increased Damage while a Rare or Unique Enemy is in your Presence', only('enemyRareOrUnique'))).toBe(true);
    expect(isStatLineActive('30% increased Damage with Hits against Enemies that are on Low Life', allOff)).toBe(false);
    expect(isStatLineActive('30% increased Damage with Hits against Enemies that are on Low Life', only('enemyLowLife'))).toBe(true);
    // The player's own low life is a different condition.
    expect(isStatLineActive('30% increased Damage with Hits against Enemies that are on Low Life', only('lowLife'))).toBe(false);
  });

  it('answers at once for a very long line', () => {
    const started = performance.now();
    expect(isStatLineActive('to cursed '.repeat(4000), allOff)).toBe(true);
    expect(isStatLineActive('to cursed '.repeat(39), allOff)).toBe(true);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('has unique condition ids', () => {
    expect(new Set(COMBAT_CONDITIONS.map((condition) => condition.id)).size).toBe(COMBAT_CONDITIONS.length);
  });
});

describe('build config: resolve and validate', () => {
  it('returns the defaults for a missing or malformed config', () => {
    for (const raw of [undefined, null, 'x', 3, []]) expect(resolveBuildConfig(raw)).toEqual(DEFAULT_BUILD_CONFIG);
    expect(resolveBuildConfig({ quest: 'x', customModLines: 5, conditions: [] })).toEqual(DEFAULT_BUILD_CONFIG);
  });

  it('does not hand out the shared default objects', () => {
    const resolved = resolveBuildConfig(undefined);
    resolved.quest.spirit = 1;
    resolved.customModLines.push('x');
    expect(DEFAULT_BUILD_CONFIG.quest.spirit).toBe(100);
    expect(DEFAULT_BUILD_CONFIG.customModLines).toEqual([]);
  });

  it('moves numbers outside their limits to the nearest limit', () => {
    const resolved = resolveBuildConfig({
      resistPenaltyActs: 9,
      quest: { spirit: -5, life: 99999, fireResPct: 10 },
      enemyDamageTakenIncPct: Number.NaN,
      enemyHitDamage: 1,
    });
    expect(resolved.resistPenaltyActs).toBe(6);
    expect(resolved.quest).toEqual({ spirit: 0, life: 500, fireResPct: 10, coldResPct: 0, lightningResPct: 0 });
    expect(resolved.enemyDamageTakenIncPct).toBe(0);
    expect(resolved.enemyHitDamage).toBe(100);
  });

  it('cleans custom lines and unknown conditions', () => {
    const long = 'a'.repeat(CUSTOM_MOD_LINE_MAX_CHARS + 50);
    const resolved = resolveBuildConfig({
      customModLines: ['  +10 to Strength  ', '', 7, long, ...Array.from({ length: 60 }, (_, i) => `line ${i}`)],
      conditions: { lowLife: true, nope: true, moving: 'yes' },
    });
    expect(resolved.customModLines[0]).toBe('+10 to Strength');
    expect(resolved.customModLines[1]).toHaveLength(CUSTOM_MOD_LINE_MAX_CHARS);
    expect(resolved.customModLines).toHaveLength(CUSTOM_MOD_LINES_MAX);
    expect(resolved.conditions).toEqual({ lowLife: true });
  });

  it('returns the same value when resolving its own output', () => {
    const spaceAtLimit = `${'a'.repeat(CUSTOM_MOD_LINE_MAX_CHARS - 1)} tail`;
    const once = resolveBuildConfig({ customModLines: [spaceAtLimit, 'one\ntwo\r\nthree'], conditions: { lowLife: true }, enemyHitDamage: 1 });
    expect(once.customModLines).toEqual(['a'.repeat(CUSTOM_MOD_LINE_MAX_CHARS - 1), 'one', 'two', 'three']);
    expect(resolveBuildConfig(once)).toEqual(once);
  });

  it('merges quest rewards and conditions field by field', () => {
    const withLife = mergeBuildConfig(undefined, { quest: { life: 20 } });
    expect(mergeBuildConfig(withLife, { quest: { spirit: 0 } }).quest).toEqual({ ...DEFAULT_BUILD_CONFIG.quest, life: 20, spirit: 0 });
    const lowLife = mergeBuildConfig(undefined, { conditions: { lowLife: true } });
    expect(lowLife.conditions).toEqual({ ...defaultCombatConditions(), lowLife: true });
    expect(mergeBuildConfig(lowLife, { conditions: { moving: true } }).conditions).toMatchObject({ lowLife: true, moving: true });
    expect(mergeBuildConfig(lowLife, { conditions: null }).conditions).toBeNull();
    expect(mergeBuildConfig(lowLife, { enemyHitDamage: 5000 }).conditions).toEqual(lowLife.conditions);
  });

  it('treats an absent config and the defaults as the same settings', () => {
    expect(sameBuildConfig(undefined, DEFAULT_BUILD_CONFIG)).toBe(true);
    expect(sameBuildConfig(undefined, { ...DEFAULT_BUILD_CONFIG, enemyHitDamage: 5000 })).toBe(false);
  });
});

describe('build config: resistance penalty', () => {
  it('keeps the level rule when no act count is set', () => {
    expect([1, 24, 25, 44, 45, 64, 65, 100].map((level) => resistPenaltyPct(null, level))).toEqual([0, 0, -20, -20, -40, -40, -60, -60]);
  });

  it('takes 10% per completed act up to six acts', () => {
    expect([0, 1, 3, 6, 9].map((acts) => resistPenaltyPct(acts, 90))).toStrictEqual([0, -10, -30, -60, -60]);
  });
});
