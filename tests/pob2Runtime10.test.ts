import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { executeAiTool } from '../src/ai/toolRegistry';
import { createAgentRuntime } from '../src/agent/runtime';
import { runAiTurn } from '../src/ai/orchestrator';
import { buildAiContextBlock } from '../src/ai/contextBuilder';
import { calculationRuntimeInfo, executePob2BuildWithTrace } from '../src/engine/pob2Engine';
import { pob2VerificationBlockers } from '../src/engine/pob2XmlCodec';
import { calculationVersionForPatchMode, type LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';
import type { AppStore } from '../src/store/useAppStore';
import { DEFAULT_AI_SETTINGS } from '../src/types/ai';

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
  gear.offhand = { ...gear.offhand, baseType: '', modLines: [], nameKo: '비움' };
  Object.assign(gear.weapon, {
    baseType: 'Bastard Sword', itemClass: 'Two Hand Sword', runeSlotKeys: ['sword', 'weapon'],
    physMin: 100, physMax: 200, eleMin: 0, eleMax: 0, attacksPerSec: 1,
  });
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
    expect(bundle.gems.calculation).toMatchObject({
      gameVersion: '1.0.1.2.2', coverage: 'verified_attack_base_multiplier_and_weapon_rate',
      independentVerification: { source: 'PoB2 0.28.1 (cce19dded6)', matchedRateSkills: 26 },
    });
    expect(bundle.gems.activeSkills.length).toBe(913);
    expect(bundle.gems.supportGems.length).toBe(729);
    expect(bundle.gems.activeSkills.find((skill) => skill.id === 'SparkPlayer')).toMatchObject({
      name: 'Spark', calculationAvailable: false,
    });
    expect(bundle.gems.supportGems.find((skill) => skill.id === 'SupportBrutalityPlayer')).toMatchObject({
      name: 'Brutality I', calculationAvailable: true, moreDmgPct: 0,
      verifiedEffects: { gainAllAsPhysicalPct: 25, elementalDamageFinalPct: -50 },
    });
    expect(bundle.socketables.socketables).toHaveLength(319);
    expect(bundle.socketables.socketables.every((item) => item.calculationAvailable === false)).toBe(true);
    expect(bundle.socketables.jewels.length).toBeGreaterThanOrEqual(9);
    const verified = bundle.gems.activeSkills.filter((skill) => skill.calculationAvailable !== false);
    expect(verified).toHaveLength(211);
    expect(verified.reduce((count, skill) => count + Object.keys(skill.damageMultiplierByLevel ?? {}).length, 0)).toBe(8_440);
    expect(verified.every((skill) => Number.isFinite(skill.attackSpeedModifierPct))).toBe(true);
    expect(['CyclonePlayer', 'ChannelledBloodiedBladePlayer', 'ChannelledSandScourPlayer'].map((id) => {
      const skill = verified.find((entry) => entry.id === id)!;
      return [skill.id, skill.damageMultiplierByLevel?.['1'], skill.damageMultiplierByLevel?.['20'], skill.damageMultiplierByLevel?.['40']];
    }).sort()).toEqual([
      ['ChannelledBloodiedBladePlayer', 60, 187, 497],
      ['CyclonePlayer', 23, 72, 190],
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
    expect(level1.trace.offense?.rawBaseAvg).toBe(34.5); // 150 average weapon hit * 23% (1.0.1 +28% Cyclone buff)
    expect(level40.trace.offense?.rawBaseAvg).toBe(285); // 150 * 190%
    expect(level40.report.effectiveGemLevel).toBe(40);
    expect(level1.report.calculation).toMatchObject({
      dataVersion: '1_0', gameVersion: '1.0.1.2.2', confidence: 'verified_rate',
      scope: 'verified_primary_weapon_physical_rate', verifiedBaseMultiplier: true,
      verifiedBaseMultiplierPct: 23, primaryWeaponBaseHit: 34.5,
      verifiedAttackSpeedModifierPct: 230, completeDpsAvailable: false,
      verifiedWeaponPhysicalRate: true, weaponPhysicalRateModel: 'cyclone_primary',
      weaponPhysicalAverage: 150, weaponAttacksPerSecond: 3.3,
      // Analytical oracle: 150 average physical × 23% coefficient × (1 + 230%) speed.
      primaryPhysicalHit: 34.5, primaryPhysicalDps: 113.85, primaryPhysicalDpsWithSupports: 113.85,
    });
    expect(level1.report.effectiveDps).toBe(0);
    expect(level1.report.actionsPerSec).toBe(0);
    expect(level1.trace.offense?.effectiveDps).toBe(0);
    expect(level40.report.calculation).toMatchObject({
      primaryPhysicalHit: 285,
      weaponAttacksPerSecond: 3.3,
      primaryPhysicalDps: 940.5,
    });
  });

  it('requires both hands for Cyclone and reproduces the normal Bastard Sword rate', () => {
    const normalBastardSword = cyclone(20);
    Object.assign(normalBastardSword.gear.weapon, {
      baseType: 'Bastard Sword', itemClass: 'Two Hand Sword', physMin: 12, physMax: 22, attacksPerSec: 1.25,
    });
    const verified = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, normalBastardSword).report.calculation;
    expect(verified).toMatchObject({
      verifiedWeaponPhysicalRate: true,
      weaponPhysicalAverage: 17,
      weaponAttacksPerSecond: 4.125,
      primaryPhysicalHit: 12.24,
      primaryPhysicalDps: 50.49,
    });

    for (const offhand of [
      { ...normalBastardSword.gear.offhand },
      { ...normalBastardSword.gear.offhand, baseType: 'Hardwood Targe', itemClass: 'Targe' },
    ]) {
      const oneHanded = cyclone(20);
      Object.assign(oneHanded.gear.weapon, { baseType: 'Gothic Sword', itemClass: 'One Hand Sword' });
      oneHanded.gear.offhand = offhand;
      const rejected = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, oneHanded).report.calculation;
      expect(rejected.verifiedWeaponPhysicalRate).toBe(false);
      expect(rejected.limitations).toContain(
        'skill requires both hands; a one-handed main hand needs a supported dual-wield calculation',
      );
    }
  });

  it('fails closed for distance-dependent Leap Slam rate and caps Thunderous Leap at its minimum use time', () => {
    const leapSlam = cyclone(20);
    leapSlam.skills[0].activeSkillId = 'LeapSlamPlayer';
    Object.assign(leapSlam.gear.weapon, { baseType: 'Wooden Club', itemClass: 'One Hand Mace' });
    const leap = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, leapSlam).report.calculation;
    expect(leap).toMatchObject({
      verifiedBaseMultiplier: true,
      verifiedWeaponPhysicalRate: false,
      weaponPhysicalRateModel: 'ordinary_primary',
      scopedDps: { scope: 'raw_weapon_physical_dps' },
    });
    expect(leap.limitations).toContain(
      'skill action time varies by travel distance; a verified primary weapon rate requires that distance',
    );

    const thunderousLeap = cyclone(20);
    thunderousLeap.skills[0].activeSkillId = 'ThunderousLeapPlayer';
    Object.assign(thunderousLeap.gear.weapon, {
      baseType: 'Akoyan Spear', itemClass: 'Spear', attacksPerSec: 2,
    });
    const thunder = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, thunderousLeap).report.calculation;
    expect(thunder).toMatchObject({
      verifiedWeaponPhysicalRate: true,
      weaponAttacksPerSecond: 1.4286,
    });
  });

  it('downgrades unsupported inputs for TS estimator while allowing 1.0 states in native PoB2', () => {
    const unsupported = { ...cyclone(20), skills: [{ ...cyclone(20).skills[0], supportIds: ['SupportBrutalityPlayerTwo'] }] };
    const info = calculationRuntimeInfo(bundle.tree, bundle.gems, bundle.socketables, unsupported);
    expect(info.confidence).toBe('partial');
    expect(info.limitations).toContain('one or more enabled supports are outside verified 1.0 coverage');
    expect(pob2VerificationBlockers(unsupported)).toEqual([]);
  });

  it('keeps a verified unlinked primary baseline when linked supports are outside coverage', () => {
    const state = cyclone(20);
    state.skills = [{ ...state.skills[0], supportIds: ['SupportBrutalityPlayerTwo'] }];
    const calculation = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report.calculation;
    expect(calculation).toMatchObject({
      rawWeaponPhysicalDps: 150,
      verifiedUnlinkedPrimaryPhysicalRate: true,
      primaryPhysicalHit: 108,
      primaryPhysicalDps: 356.4,
      verifiedWeaponPhysicalRate: false,
      primaryPhysicalDpsWithSupports: null,
      scopedDps: {
        value: 356.4,
        scope: 'verified_unlinked_primary_physical_rate',
        includesSupports: false,
        wholeCharacter: false,
      },
    });
  });

  it('calculates only Lightning Arrow projectile retained physical rate with a valid bow and quiver', () => {
    const state = cyclone(20);
    state.classId = 'Ranger';
    state.ascendancyId = 'Deadeye';
    state.skills = [{ ...state.skills[0], activeSkillId: 'LightningArrowPlayer', nameKo: '번개 화살' }];
    Object.assign(state.gear.weapon, {
      baseType: 'Crude Bow', itemClass: 'Bow', runeSlotKeys: ['bow', 'weapon'],
      physMin: 100, physMax: 200, attacksPerSec: 1.2,
    });
    Object.assign(state.gear.offhand, {
      baseType: 'Broadhead Quiver', itemClass: 'Quiver', runeSlotKeys: ['quiver'],
      physMin: 900, physMax: 1_100, attacksPerSec: 9,
    });
    const calculation = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report.calculation;
    expect(calculation).toMatchObject({
      verifiedBaseMultiplierPct: 250,
      verifiedAttackSpeedModifierPct: 0,
      scope: 'verified_primary_weapon_origin_rate',
      weaponPhysicalRateModel: 'projectile_primary',
      rawWeaponPhysicalDps: 180,
      verifiedUnlinkedPrimaryPhysicalRate: true,
      primaryWeaponOriginHit: 375,
      primaryWeaponOriginDps: 450,
      primaryPhysicalHit: 75,
      primaryPhysicalDps: 90,
      primaryConvertedHit: 300,
      primaryConvertedDps: 360,
      primaryConvertedDamageType: 'lightning',
      primaryPhysicalDpsWithSupports: 90,
      primaryWeaponOriginDpsWithSupports: 450,
      scopedDps: {
        value: 450,
        scope: 'verified_linked_primary_weapon_origin_rate',
        includesSupports: false,
        wholeCharacter: false,
      },
    });
    const store = { pob2Bundle: bundle, pob2State: state, pob2Report: { calculation } } as unknown as AppStore;
    expect(executeAiTool('get_calcs_breakdown', {}, store)).toMatchObject({
      ok: true,
      summaryKo: '현재 링크 범위 주 투사체 무기 기원 기본률 450 DPS',
      data: {
        fullCharacterMetricsAvailable: false,
        scopedDps: { value: 450, scope: 'verified_linked_primary_weapon_origin_rate', wholeCharacter: false },
      },
    });

    const unsupportedLink = structuredClone(state);
    unsupportedLink.skills = [{ ...unsupportedLink.skills[0], supportIds: ['SupportBrutalityPlayerTwo'] }];
    const unlinked = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, unsupportedLink).report.calculation;
    expect(unlinked).toMatchObject({
      primaryWeaponOriginDps: 450,
      primaryWeaponOriginDpsWithSupports: null,
      scopedDps: {
        value: 450,
        scope: 'verified_unlinked_primary_weapon_origin_rate',
        includesSupports: false,
      },
    });
  });

  it('rejects illegal Lightning Arrow offhands and keeps an unmodeled bow skill at raw weapon pDPS', () => {
    const lightningArrow = cyclone(20);
    lightningArrow.skills = [{ ...lightningArrow.skills[0], activeSkillId: 'LightningArrowPlayer', nameKo: '번개 화살' }];
    Object.assign(lightningArrow.gear.weapon, {
      baseType: 'Crude Bow', itemClass: 'Bow', physMin: 100, physMax: 200, attacksPerSec: 1.2,
    });
    Object.assign(lightningArrow.gear.offhand, {
      baseType: 'Twig Focus', itemClass: 'Focus', runeSlotKeys: ['focus'],
    });
    const illegal = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, lightningArrow).report.calculation;
    expect(illegal).toMatchObject({
      verifiedWeaponPhysicalRate: false,
      scopedDps: { value: 180, scope: 'raw_weapon_physical_dps', wholeCharacter: false },
    });
    expect(illegal.limitations).toContain('a bow may only be paired with a quiver in the verified primary weapon-rate model');

    const swordWithQuiver = cyclone(20);
    Object.assign(swordWithQuiver.gear.offhand, {
      baseType: 'Broadhead Quiver', itemClass: 'Quiver', runeSlotKeys: ['quiver'],
    });
    const illegalQuiver = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, swordWithQuiver).report.calculation;
    expect(illegalQuiver).toMatchObject({
      verifiedWeaponPhysicalRate: false,
      scopedDps: { value: 150, scope: 'raw_weapon_physical_dps', wholeCharacter: false },
    });
    expect(illegalQuiver.limitations).toContain('a quiver requires a bow in the verified primary weapon-rate model');

    const unmodeled = structuredClone(lightningArrow);
    unmodeled.skills = [{ ...unmodeled.skills[0], activeSkillId: 'PoisonBurstArrowPlayer', nameKo: '맹독성 폭발 화살' }];
    unmodeled.gear.offhand = { ...unmodeled.gear.offhand, baseType: 'Broadhead Quiver', itemClass: 'Quiver', runeSlotKeys: ['quiver'] };
    const fallback = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, unmodeled).report.calculation;
    expect(fallback).toMatchObject({
      rawWeaponPhysicalDps: 180,
      verifiedUnlinkedPrimaryPhysicalRate: false,
      scopedDps: { value: 180, scope: 'raw_weapon_physical_dps', wholeCharacter: false },
    });
  });

  it('does not fabricate raw weapon pDPS from an incomplete displayed damage range', () => {
    const state = cyclone(20);
    state.gear.weapon.physMax = undefined;
    const calculation = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report.calculation;
    expect(calculation).toMatchObject({
      rawWeaponPhysicalDps: null,
      verifiedUnlinkedPrimaryPhysicalRate: false,
      verifiedWeaponPhysicalRate: false,
      scopedDps: { value: null, scope: 'unavailable', wholeCharacter: false },
    });
    expect(calculation.limitations).toContain('complete displayed main-hand physical damage and attacks per second are required');
  });

  it('computes an ordinary primary physical weapon rate without claiming whole-skill DPS', () => {
    const state = cyclone(20);
    state.skills = [{ ...state.skills[0], activeSkillId: 'ArmourBreakerPlayer', nameKo: '방어구 파괴' }];
    state.gear.weapon.baseType = 'Bandit Mace';
    state.gear.weapon.runeSlotKeys = ['mace', 'weapon'];
    const result = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state);
    expect(result.report.calculation).toMatchObject({
      confidence: 'verified_rate', weaponPhysicalRateModel: 'ordinary_primary',
      weaponPhysicalAverage: 150, weaponAttacksPerSecond: 1,
      primaryPhysicalHit: 271.5, primaryPhysicalDps: 271.5, primaryPhysicalDpsWithSupports: 271.5,
      completeDpsAvailable: false,
    });
    expect(result.report.effectiveDps).toBe(0);
    expect(result.report.avgHit).toBe(0);
  });

  it('applies only the pinned Brutality I effect and respects disabled links', () => {
    const enabled = cyclone(20);
    enabled.skills = [{ ...enabled.skills[0], supportIds: ['SupportBrutalityPlayer'] }];
    const enabledReport = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, enabled).report;
    expect(enabledReport.calculation).toMatchObject({
      primaryPhysicalDps: 356.4,
      // Brutality I: 25% of the physical-only base stream gained as physical.
      primaryPhysicalDpsWithSupports: 445.5,
      appliedVerifiedSupportIds: ['SupportBrutalityPlayer'],
    });

    const disabled = structuredClone(enabled);
    disabled.skills[0].disabledSupportIndices = [0];
    const disabledReport = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, disabled).report;
    expect(disabledReport.calculation).toMatchObject({
      primaryPhysicalDps: 356.4,
      primaryPhysicalDpsWithSupports: 356.4,
      appliedVerifiedSupportIds: [],
    });

    const mixed = structuredClone(enabled);
    mixed.gear.weapon.eleMin = 10;
    mixed.gear.weapon.eleMax = 20;
    const mixedReport = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, mixed).report;
    expect(mixedReport.calculation.verifiedWeaponPhysicalRate).toBe(false);
    expect(mixedReport.calculation.limitations).toContain(
      'Brutality I with mixed physical and elemental weapon damage is outside the verified operation-order scope',
    );
  });

  it('recomputes the measured rate from the actual active weapon set', () => {
    const state = cyclone(20);
    const weapon = structuredClone(state.gear.weapon);
    Object.assign(weapon, { physMin: 200, physMax: 400, attacksPerSec: 1.5 });
    state.weaponSet2 = { weapon, offhand: structuredClone(state.gear.offhand) };
    state.activeWeaponSet = 2;
    const report = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report;
    expect(report.calculation).toMatchObject({
      weaponPhysicalAverage: 300, weaponAttacksPerSecond: 4.95,
      primaryPhysicalHit: 216, primaryPhysicalDps: 1069.2,
    });
  });

  it('distinguishes a martial quarterstaff from a caster staff using the release base class', () => {
    const state = cyclone(20);
    state.skills[0].activeSkillId = 'IceStrikePlayer';
    state.gear.weapon.baseType = 'Aegis Quarterstaff';
    state.gear.weapon.runeSlotKeys = ['caster', 'wand', 'weapon', 'staff'];
    const calc = () => executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report.calculation;
    const ice = bundle.gems.activeSkills.find(skill => skill.id === 'IceStrikePlayer')!;
    expect(ice.convertedPhysicalPct).toBe(80);
    expect(calc().primaryPhysicalHit).toBeCloseTo(150 * ice.damageMultiplierByLevel!['20'] / 100 * 0.2, 4);
    expect(calc().verifiedWeaponPhysicalRate).toBe(true);
    state.gear.weapon.baseType = '비호 육척봉';
    expect(calc().verifiedWeaponPhysicalRate).toBe(true);
    for (const invalid of ['Ashen Staff', 'Unknown Warstaff', 'Gothic Sword']) {
      state.gear.weapon.baseType = invalid;
      expect(calc().verifiedWeaponPhysicalRate).toBe(false);
    }
  });

  it('refuses a measured rate when the actual weapon violates the skill restriction', () => {
    const state = cyclone(20);
    state.gear.weapon.baseType = 'Bandit Mace';
    state.gear.weapon.runeSlotKeys = ['mace', 'weapon'];
    const calculation = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report.calculation;
    expect(calculation.verifiedWeaponPhysicalRate).toBe(false);
    expect(calculation.limitations).toContain("main-hand weapon is not in the skill's verified weapon restrictions (Sword)");
  });

  it('refreshes exact class and ascendancy context without applying unknown modifiers across every ascendancy', () => {
    for (const cls of bundle.tree.classes) {
      for (const asc of cls.ascendancies) {
        const state = { ...cyclone(20), classId: cls.id, ascendancyId: asc.id };
        const calculation = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report.calculation;
        expect(calculation.context, `${cls.id}/${asc.id}`).toMatchObject({
          classId: cls.id, ascendancyId: asc.id, activeWeaponSet: 1,
        });
        expect(calculation.includesCharacterModifiers).toBe(false);
        expect(calculation.primaryPhysicalDps).toBe(356.4);
      }
    }
  });

  it('publishes Master at Arms style and weapon-set context to AI without claiming style modifiers were applied', () => {
    const state = cyclone(20);
    state.classId = 'Duelist';
    state.ascendancyId = 'Master at Arms';
    state.allocatedNodeIds = ['50042', '635', '52449', '40578'];
    state.variantOverrides = { '635': '19007' };
    state.weaponSetNodes = { set1: ['37'], set2: ['1718'], set3: ['8478'] };
    state.activeWeaponSet = 3;
    const thirdWeapon = structuredClone(state.gear.weapon);
    Object.assign(thirdWeapon, { physMin: 200, physMax: 400, attacksPerSec: 1.5 });
    state.weaponSet3 = { weapon: thirdWeapon, offhand: structuredClone(state.gear.offhand) };
    const report = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report;
    expect(report.calculation.context).toEqual({
      classId: 'Duelist', ascendancyId: 'Master at Arms', activeWeaponSet: 3,
      variantOverrides: { '635': '19007' },
    });
    expect(report.calculation).toMatchObject({
      weaponPhysicalAverage: 300, weaponAttacksPerSecond: 4.95,
      primaryPhysicalHit: 216, primaryPhysicalDps: 1069.2,
    });
    expect(report.calculation.includesCharacterModifiers).toBe(false);
    expect(report.calculation.limitations).toContain('selected ascendancy style effects are recorded but not applied to the verified weapon rate');

    state.variantOverrides = { '635': '19007', '57141': '38004' };
    const context = buildAiContextBlock({
      activeView: 'build', buildSubTab: 'skills', selectedLeague: 'Standard',
      pob2State: state, pob2Report: report, pob2Bundle: bundle, listingCandidates: [],
    } as unknown as AppStore, {
      buildSummary: true, gearAndGaps: true, recentDeaths: false, appraisedItem: false,
    });
    expect(context).toContain('Master at Arms');
    expect(context).toContain('Redblade');
    expect(context).not.toContain('Explosive Concoction');
    expect(context).toContain('Forged in Pain');
    expect(context).not.toContain('Myriad Flurry');
    expect(context).toContain('calculationAppliesTheseModifiers":false');
    expect(context).toContain('"overallEhp":null');
    expect(context).toContain('1.0 전체 캐릭터 계산 검증 범위 외');
    expect(context).toContain('set1');
    expect(context).toContain('set2');
    expect(context).toContain('set3');
    expect(context).toContain('"activeWeaponSet":3');
  });

  it('does not expose or calculate a hidden set III outside its Master at Arms unlock context', () => {
    const state = cyclone(20);
    state.activeWeaponSet = 3;
    const hiddenWeapon = structuredClone(state.gear.weapon);
    Object.assign(hiddenWeapon, { physMin: 1000, physMax: 2000, attacksPerSec: 2 });
    state.weaponSet3 = { weapon: hiddenWeapon, offhand: structuredClone(state.gear.offhand) };
    const report = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report;
    expect(report.calculation.context.activeWeaponSet).toBe(1);
    expect(report.calculation).toMatchObject({
      weaponPhysicalAverage: 150, weaponAttacksPerSecond: 3.3, primaryPhysicalDps: 356.4,
    });
  });

  it.each([
    { gemLevel: 40, gearBonus: 0, coefficient: 190 },
    { gemLevel: 38, gearBonus: 3, coefficient: 181 },
  ])('uses the last data row for a level $gemLevel Cyclone with +1 corruption and gear bonus $gearBonus', ({ gemLevel, gearBonus, coefficient }) => {
    const state = cyclone(gemLevel);
    state.skills[0].corruptLevel = 1;
    if (gearBonus) state.gear.weapon.modLines = [`+${gearBonus} to Level of all Skills`];

    const { report, trace } = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state);
    expect(report.effectiveGemLevel).toBe(40);
    expect(trace.offense?.rawBaseAvg).toBe(285);
    expect(report.calculation).toMatchObject({
      verifiedBaseMultiplierPct: coefficient,
      primaryPhysicalHit: 150 * coefficient / 100,
      verifiedUnlinkedPrimaryPhysicalRate: true,
      includesCharacterModifiers: false,
    });
  });

  it('uses the last row of the selected skill and leaves missing intermediate rows unverified', () => {
    const skill = bundle.gems.activeSkills.find(entry => entry.id === 'CyclonePlayer')!;
    const rows = skill.damageMultiplierByLevel!;
    const gems = { ...bundle.gems, activeSkills: [{ ...skill, damageMultiplierByLevel: { 1: rows[1], 3: rows[3] } }] };
    const coverage = (level: number) => calculationRuntimeInfo(bundle.tree, gems, bundle.socketables, cyclone(level));

    expect(coverage(4).verifiedBaseMultiplierPct).toBe(rows[3]);
    expect(coverage(2).verifiedBaseMultiplierPct).toBeNull();
  });

  it('scopes legacy skill-level nodes to set III without contaminating the verified gem-level rate', () => {
    const base = cyclone(20);
    base.classId = 'Duelist';
    base.ascendancyId = 'Master at Arms';
    base.allocatedNodeIds = ['50042'];
    base.activeWeaponSet = 3;
    base.weaponSet3 = {
      weapon: structuredClone(base.gear.weapon),
      offhand: structuredClone(base.gear.offhand),
    };

    const setOneOnly = structuredClone(base);
    setOneOnly.weaponSetNodes = { set1: ['19955'], set2: [], set3: [] };
    const setOneReport = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, setOneOnly).report;
    expect(setOneReport.effectiveGemLevel).toBe(20);
    expect(setOneReport.calculation).toMatchObject({
      verifiedBaseMultiplierPct: 72,
      primaryPhysicalDps: 356.4,
      includesCharacterModifiers: false,
    });

    const setThreeOnly = structuredClone(base);
    setThreeOnly.weaponSetNodes = { set1: [], set2: [], set3: ['19955'] };
    const setThreeReport = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, setThreeOnly).report;
    expect(setThreeReport.effectiveGemLevel).toBe(21);
    expect(setThreeReport.calculation).toMatchObject({
      verifiedBaseMultiplierPct: 72,
      primaryPhysicalDps: 356.4,
      includesCharacterModifiers: false,
    });
  });

  it('publishes explicit two-of-three skill masks to the correct AI weapon-set contexts', () => {
    const state = cyclone(20);
    state.classId = 'Duelist';
    state.ascendancyId = 'Master at Arms';
    state.allocatedNodeIds = ['50042'];
    state.activeWeaponSet = 3;
    state.weaponSet3 = {
      weapon: structuredClone(state.gear.weapon),
      offhand: structuredClone(state.gear.offhand),
    };
    state.skills = [{ ...state.skills[0], allowedWeaponSets: [1, 3] }];
    const report = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report;
    const context = buildAiContextBlock({
      activeView: 'build', buildSubTab: 'skills', selectedLeague: 'Standard',
      pob2State: state, pob2Report: report, pob2Bundle: bundle, listingCandidates: [],
    } as unknown as AppStore, {
      buildSummary: true, gearAndGaps: false, recentDeaths: false, appraisedItem: false,
    });
    const summary = JSON.parse(context.split('[현재 빌드 요약]\n')[1].split('\n\n')[0]);
    expect(summary.weaponSets.set1.skills.map((skill: { id: string }) => skill.id)).toContain('cyclone');
    expect(summary.weaponSets.set2.skills.map((skill: { id: string }) => skill.id)).not.toContain('cyclone');
    expect(summary.weaponSets.set3.skills.map((skill: { id: string }) => skill.id)).toContain('cyclone');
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

  it('returns the selected spell and equipped defence subtotal through the AI and CLI without inventing EHP', async () => {
    const state = cyclone(10);
    state.skills[0] = { ...state.skills[0], activeSkillId: 'SparkPlayer', nameKo: '전기불꽃' };
    Object.assign(state.gear.helmet, { nameKo: '강철 투구', baseType: 'Iron Crown', armour: 91, energyShield: 17 });
    const report = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report;
    const store = { pob2Bundle: bundle, pob2State: state, pob2Report: report, commanders: [] } as unknown as AppStore;
    const spell = { skillId: 'SparkPlayer', level: 10, minHit: 3, maxHit: 61, baseCost: { amount: 19 } };
    const cli = createAgentRuntime(() => store);
    expect(executeAiTool('get_calcs_breakdown', { section: 'offense' }, store)).toMatchObject({
      ok: true, data: { spellIntrinsic: spell }, summaryKo: expect.stringContaining('번개 3–61'),
    });
    expect(executeAiTool('evaluate_all_skills', {}, store)).toMatchObject({
      ok: true, data: { rows: [{ spellIntrinsic: spell }] },
    });
    expect(executeAiTool('get_calcs_breakdown', { section: 'defense' }, store)).toMatchObject({
      ok: true, data: { displayedEquipmentDefences: { rows: expect.arrayContaining([expect.objectContaining({ slotId: 'helmet', armour: 91 })]) } },
    });
    for (const section of ['life', 'es', 'resists']) {
      expect(executeAiTool('get_calcs_breakdown', { section }, store)).toMatchObject({ ok: false, data: { error: 'calculation_coverage', section } });
    }
    expect(await cli.handle({ command: 'build.calcs', args: {} })).toMatchObject({
      ok: true, result: { spellIntrinsic: spell, displayedEquipmentDefences: { activeWeaponSet: 1 }, fullCharacterMetricsAvailable: false },
    });
    expect(await cli.handle({ command: 'build.calcs', args: { section: 'ehp' } })).toMatchObject({ ok: false, error: { code: 'bad_state' } });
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
    const supportSearch = executeAiTool('search_gems_and_gear', { kind: 'support', query: 'Brutality I' }, store);
    expect(supportSearch.data).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'SupportBrutalityPlayer', calculationAvailable: true,
        verifiedEffects: { gainAllAsPhysicalPct: 25, elementalDamageFinalPct: -50 },
      }),
    ]));
    expect(executeAiTool('propose_build_changes', { operations: [{ kind: 'update_skill_supports', supportGemIds: ['SupportBrutalityPlayer'] }] }, store))
      .toMatchObject({ ok: false, data: { error: 'calculation_coverage' } });
    expect(executeAiTool('get_calcs_breakdown', {}, store)).toMatchObject({
      summaryKo: '현재 링크 범위 주무기 물리 기본률 356.4 DPS',
      data: {
        fullCharacterMetricsAvailable: false,
        scopedDps: { value: 356.4, scope: 'verified_linked_primary_physical_rate' },
      },
    });
    expect(executeAiTool('evaluate_all_skills', {}, store)).toMatchObject({
      ok: true,
      data: {
        fullDpsAvailable: false,
        rows: [expect.objectContaining({
          setupId: 'cyclone',
          scopedDps: expect.objectContaining({ value: 356.4, scope: 'verified_linked_primary_physical_rate' }),
        })],
      },
    });
    const optimize = executeAiTool('optimize_support_links', {}, store);
    expect(optimize).toMatchObject({
      ok: false,
      data: { error: 'calculation_coverage', calculation: { dataVersion: '1_0', completeDpsAvailable: false } },
    });
    for (const metric of ['dps', 'ehp', 'life', 'es']) {
      expect(executeAiTool('rank_passive_nodes', { metric }, store), metric).toMatchObject({
        ok: false,
        data: { error: 'calculation_coverage' },
      });
    }
    expect(executeAiTool('optimize_listing_combinations', { budgetEx: 20 }, store)).toMatchObject({
      ok: false,
      data: { error: 'calculation_coverage' },
    });
    expect(executeAiTool('generate_vendor_regex', { mode: 'vendor', lang: 'ko' }, store)).toMatchObject({
      ok: false,
      data: { error: 'calculation_coverage' },
    });
    expect(executeAiTool('generate_vendor_regex', { mode: 'waystone_exclude', lang: 'ko' }, store)).toMatchObject({
      ok: true,
      data: { mode: 'waystone' },
    });
  });

  it('answers offline DPS questions with the safe scoped baseline instead of a blanket refusal', async () => {
    const state = cyclone(20);
    state.skills = [{ ...state.skills[0], supportIds: ['SupportBrutalityPlayerTwo'] }];
    const report = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report;
    const result = await runAiTurn({
      store: { pob2Bundle: bundle, pob2State: state, pob2Report: report } as unknown as AppStore,
      userText: '지금 DPS가 얼마야?',
      history: [],
      settings: DEFAULT_AI_SETTINGS,
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(result.content.split('\n')[0]).toBe('무보조 주무기 물리 기본률 356.4 DPS');
    expect(result.content).not.toContain('추천을 보류');
    expect(result.content).toContain('전체 캐릭터 DPS가 아닙니다');
    expect(result.content).not.toContain('계산을 제공하지 않습니다');
  });

  it('reads back Lightning Arrow weapon-origin and conversion split without claiming beam or full DPS', async () => {
    const state = cyclone(20);
    state.classId = 'Ranger';
    state.ascendancyId = 'Deadeye';
    state.skills = [{ ...state.skills[0], activeSkillId: 'LightningArrowPlayer', nameKo: '번개 화살' }];
    Object.assign(state.gear.weapon, {
      baseType: 'Crude Bow', itemClass: 'Bow', runeSlotKeys: ['bow', 'weapon'],
      physMin: 100, physMax: 200, attacksPerSec: 1.2,
    });
    Object.assign(state.gear.offhand, {
      baseType: 'Broadhead Quiver', itemClass: 'Quiver', runeSlotKeys: ['quiver'],
    });
    const report = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, state).report;
    const result = await runAiTurn({
      store: { pob2Bundle: bundle, pob2State: state, pob2Report: report } as unknown as AppStore,
      userText: '번개 화살 DPS와 피해 분할을 알려줘',
      history: [], settings: DEFAULT_AI_SETTINGS, onUpdate: () => {}, onRegisterProposal: () => {},
    });
    expect(result.content.split('\n')[0]).toContain('주 투사체 무기 기원 기본률 450 DPS');
    expect(result.content).toContain('물리 90');
    expect(result.content).toContain('번개 360');
    expect(result.content).toContain('전체 캐릭터 DPS가 아닙니다');
    expect(result.content).not.toContain('광선');
  });

  it('selects calculation data by patch mode while keeping old builds on 0.5', () => {
    expect(calculationVersionForPatchMode(undefined)).toBe('0_5');
    expect(calculationVersionForPatchMode('0.5')).toBe('0_5');
    expect(calculationVersionForPatchMode('1.0')).toBe('1_0');
    expect(calculationVersionForPatchMode(undefined, '1_0')).toBe('1_0');
  });
});
