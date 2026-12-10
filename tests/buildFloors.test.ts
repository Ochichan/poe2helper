import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { COMBAT_CONDITIONS } from '../src/engine/buildConfigEngine';
import {
  BOSS_BASELINE_CONDITIONS,
  BOSS_BASELINE_PRESETS,
  buildBossBaselineState,
  buildVerificationCertificate,
  defaultBossPresetForLevel,
  detectSelfAppliedDebuffs,
  evaluateHardFloors,
  floorInputFromPobOutputs,
  floorInputFromTsReport,
  type FloorEvaluationInput,
} from '../src/engine/buildFloors';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import type { Pob2GemsData, Pob2SocketablesData, Pob2TreeData, SkillLinkSetup } from '../src/types/pob2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const treeData: Pob2TreeData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8'));
const gemsData: Pob2GemsData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8'));
const socketablesData: Pob2SocketablesData = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8'),
);

function passingInput(overrides: Partial<FloorEvaluationInput> = {}): FloorEvaluationInput {
  return {
    physMaxHit: 12000,
    eleMaxHit: 32000,
    chaosMaxHit: 9500,
    hasChaosInoculation: false,
    fireResPct: 75,
    coldResPct: 76,
    lightningResPct: 75,
    chaosResPct: 40,
    str: 120,
    dex: 140,
    int: 180,
    reqStr: 100,
    reqDex: 120,
    reqInt: 150,
    freeSpirit: 10,
    netResourcePerSec: 15,
    resourceCostType: 'mana',
    effectiveMoveSpeedMod: 1.2,
    actionsPerSec: 1.4,
    baseSkillSpeed: 1.2,
    isCooldownOrMinion: false,
    ...overrides,
  };
}

describe('buildFloors: presets & conditions', () => {
  it('selects default boss preset from character level', () => {
    expect(defaultBossPresetForLevel(1)).toBe('campaign_boss');
    expect(defaultBossPresetForLevel(79)).toBe('campaign_boss');
    expect(defaultBossPresetForLevel(80)).toBe('map_boss');
    expect(defaultBossPresetForLevel(89)).toBe('map_boss');
    expect(defaultBossPresetForLevel(90)).toBe('pinnacle');
    expect(defaultBossPresetForLevel(100)).toBe('pinnacle');
  });

  it('defines explicit boolean boss baseline conditions for every COMBAT_CONDITIONS entry', () => {
    expect(BOSS_BASELINE_CONDITIONS).not.toBeNull();
    for (const cond of COMBAT_CONDITIONS) {
      expect(typeof BOSS_BASELINE_CONDITIONS[cond.id]).toBe('boolean');
    }
    expect(BOSS_BASELINE_CONDITIONS.enemyRareOrUnique).toBe(true);
    expect(BOSS_BASELINE_CONDITIONS.hitEnemyRecently).toBe(true);
    for (const key of [
      'fullLife',
      'lowLife',
      'killedRecently',
      'flaskActive',
      'surrounded',
      'chargeConsumedRecently',
      'enemyShocked',
      'enemyCursed',
      'enemyMarked',
      'enemyIgnited',
      'enemyChilled',
      'enemyBleeding',
      'enemyPoisoned',
    ]) {
      expect(BOSS_BASELINE_CONDITIONS[key]).toBe(false);
    }
  });
});

describe('buildFloors: detectSelfAppliedDebuffs', () => {
  it('detects provable curse, mark, and ailment sources while ignoring disabled/payoff/aftershock entries', () => {
    const state = structuredClone(createInitialPob2State());
    const extraSkills: SkillLinkSetup[] = [
      {
        id: 'curse-1',
        nameKo: '저주: 절망',
        activeSkillId: 'DespairPlayer',
        gemLevel: 20,
        quality: 0,
        linkSockets: 2,
        supportIds: ['SupportCurseEffectPlayer'],
        enabled: true,
      },
      {
        id: 'mark-1',
        nameKo: '저격수의 징표',
        activeSkillId: 'SnipersMarkPlayer',
        gemLevel: 20,
        quality: 0,
        linkSockets: 2,
        supportIds: [],
        enabled: true,
      },
      {
        id: 'disabled-bleed',
        nameKo: '비활성 출혈 스킬',
        activeSkillId: 'RakePlayer',
        gemLevel: 20,
        quality: 0,
        linkSockets: 2,
        supportIds: ['SupportBleedPlayer'],
        enabled: false,
      },
      {
        id: 'aftershock-and-disabled-sup',
        nameKo: '강타',
        activeSkillId: 'RollingSlamPlayer',
        gemLevel: 20,
        quality: 0,
        linkSockets: 4,
        supportIds: [
          'SupportAftershockChancePlayer',
          'SupportBleedPlayerFour',
          'SupportShockPlayer',
        ],
        disabledSupportIndices: [2],
        enabled: true,
      },
      {
        id: 'poison-1',
        nameKo: '독성 화살',
        activeSkillId: 'PoisonBurstArrowPlayer',
        gemLevel: 20,
        quality: 0,
        linkSockets: 2,
        supportIds: [],
        enabled: true,
      },
    ];
    state.skills = [...state.skills, ...extraSkills];
    state.gear.gloves.modLines = [
      '40% increased Damage against Shocked Enemies',
      '30% increased Damage against Cursed Enemies',
      '25% chance to Ignite on Hit',
    ];
    state.gear.ring_1.modLines = ['20% chance to Chill enemies on Hit'];

    const proofs = detectSelfAppliedDebuffs(state, gemsData);
    const ids = proofs.map((p) => p.conditionId);

    expect(ids).toContain('enemyCursed');
    expect(ids).toContain('enemyMarked');
    expect(ids).toContain('enemyPoisoned');
    expect(ids).toContain('enemyIgnited');
    expect(ids).toContain('enemyChilled');
    expect(ids).not.toContain('enemyShocked');
    expect(ids).not.toContain('enemyBleeding');
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('buildFloors: buildBossBaselineState', () => {
  it('deep-clones state, forces flasks OFF, locks null conditions, and preserves customModLines', () => {
    const state = structuredClone(createInitialPob2State());
    state.level = 92;
    state.flasks = [
      {
        id: 'life-flask',
        kind: 'life',
        nameKo: '거대 생명력 플라스크',
        baseType: 'Colossal Life Flask',
        enabled: true,
        recoveryAmount: 900,
        chargesMax: 75,
        modLines: ['50% increased Armour during Flask Effect'],
      },
    ];
    state.config = {
      resistPenaltyActs: 2,
      quest: { spirit: 100, life: 20, fireResPct: 10, coldResPct: 10, lightningResPct: 10 },
      conditions: null,
      customModLines: ['+30 to maximum Life'],
      enemyDamageTakenIncPct: 25,
      enemyHitDamage: 1500,
    };

    const { evalState, configLock, preset, floorSpec } = buildBossBaselineState(state);

    expect(preset).toBe('pinnacle');
    expect(floorSpec).toEqual(BOSS_BASELINE_PRESETS.pinnacle.floors);
    // Original state must not be mutated.
    expect(state.flasks[0].enabled).toBe(true);
    expect(state.config.conditions).toBeNull();
    expect(state.config.enemyDamageTakenIncPct).toBe(25);

    // Locked evaluation state.
    expect(evalState.flasks?.[0].enabled).toBe(false);
    expect(evalState.config?.conditions).toEqual(BOSS_BASELINE_CONDITIONS);
    expect(evalState.config?.enemyDamageTakenIncPct).toBe(0);
    expect(evalState.config?.enemyHitDamage).toBe(5000);
    expect(evalState.config?.resistPenaltyActs).toBe(6);
    expect(evalState.config?.customModLines).toEqual(['+30 to maximum Life']);
    expect(evalState.config?.quest.life).toBe(20);

    expect(configLock.bossPreset).toBe('Pinnacle');
    expect(configLock.resistPenaltyPct).toBe(-60);
    expect(configLock.chargesForcedOff).toBe(true);
    expect(configLock.flasksForcedOff).toBe(true);
    expect(configLock.unprovenDebuffsForbidden).toBe(true);
    expect(configLock.customModsUntouched).toBe(true);
    expect(configLock.selfAppliedDebuffsKo).toEqual([]);
    expect(configLock.disabledUserBuffsKo.some((s) => s.includes('거대 생명력 플라스크'))).toBe(true);
    expect(configLock.disabledUserBuffsKo).toContain('미지정 조건부 옵션 일괄 활성(null) → 보스 기준 고정');
    expect(configLock.disabledUserBuffsKo.some((s) => s.includes('25%'))).toBe(true);
  });

  it('records disabled user conditions and unlocks only proven self-applied debuffs when allowed', () => {
    const state = structuredClone(createInitialPob2State());
    state.level = 85;
    state.skills.push({
      id: 'curse-despair',
      nameKo: '절망',
      activeSkillId: 'DespairPlayer',
      gemLevel: 20,
      quality: 0,
      linkSockets: 2,
      supportIds: [],
      enabled: true,
    });
    state.config = {
      resistPenaltyActs: 6,
      quest: { spirit: 100, life: 0, fireResPct: 0, coldResPct: 0, lightningResPct: 0 },
      conditions: {
        enemyRareOrUnique: true,
        hitEnemyRecently: true,
        fullLife: true,
        killedRecently: true,
        enemyCursed: true,
        enemyShocked: true,
      },
      customModLines: [],
      enemyDamageTakenIncPct: 0,
      enemyHitDamage: 3500,
    };

    const withoutDebuffs = buildBossBaselineState(state, { allowSelfAppliedDebuffs: false, gemsData });
    expect(withoutDebuffs.evalState.config?.conditions?.enemyCursed).toBe(false);
    expect(withoutDebuffs.configLock.selfAppliedDebuffsKo).toEqual([]);
    expect(withoutDebuffs.configLock.disabledUserBuffsKo).toContain('저주');
    expect(withoutDebuffs.configLock.disabledUserBuffsKo).toContain('감전');
    expect(withoutDebuffs.configLock.disabledUserBuffsKo).toContain('생명력 가득 참');
    expect(withoutDebuffs.configLock.disabledUserBuffsKo).toContain('최근 처치함');
    expect(withoutDebuffs.configLock.disabledUserBuffsKo).not.toContain('희귀 또는 고유 적');

    const withDebuffs = buildBossBaselineState(state, { allowSelfAppliedDebuffs: true, gemsData });
    expect(withDebuffs.preset).toBe('map_boss');
    expect(withDebuffs.evalState.config?.conditions?.enemyCursed).toBe(true);
    expect(withDebuffs.evalState.config?.conditions?.enemyShocked).toBe(false);
    expect(withDebuffs.configLock.selfAppliedDebuffsKo).toHaveLength(1);
    expect(withDebuffs.configLock.selfAppliedDebuffsKo[0].debuffKo).toBe('적 저주');
    expect(withDebuffs.configLock.disabledUserBuffsKo).not.toContain('저주');
    expect(withDebuffs.configLock.disabledUserBuffsKo).toContain('감전');
  });
});

describe('buildFloors: evaluateHardFloors', () => {
  const pinnacleFloors = BOSS_BASELINE_PRESETS.pinnacle.floors;

  it('passes all 8 floors with violationScore 0 when requirements are met', () => {
    const res = evaluateHardFloors(passingInput(), pinnacleFloors);
    expect(res.feasible).toBe(true);
    expect(res.violationScore).toBe(0);
    expect(res.failedIds).toEqual([]);
    expect(res.bottlenecksKo).toEqual([]);
    expect(res.floors).toHaveLength(8);
    expect(res.floors.every((f) => f.passed)).toBe(true);
  });

  it('fails each of the 8 floors individually when below threshold and computes smooth violationScore', () => {
    const cases: Array<[string, Partial<FloorEvaluationInput>, Partial<FloorEvaluationInput>]> = [
      ['physMaxHit', { physMaxHit: 9000 }, { physMaxHit: 5000 }],
      ['eleMaxHit', { eleMaxHit: 25000 }, { eleMaxHit: 10000 }],
      ['chaosMaxHit', { chaosMaxHit: 7000 }, { chaosMaxHit: 3000 }],
      ['eleResCap', { coldResPct: 68 }, { coldResPct: 30 }],
      ['resourceSustain', { netResourcePerSec: -5 }, { netResourcePerSec: -40 }],
      ['spiritAndAttr', { freeSpirit: -10 }, { freeSpirit: -60 }],
      ['spiritAndAttr', { int: 130, reqInt: 150 }, { int: 60, reqInt: 150 }],
      ['moveSpeed', { effectiveMoveSpeedMod: 0.9 }, { effectiveMoveSpeedMod: 0.6 }],
      ['actionSpeed', { actionsPerSec: 0.9, baseSkillSpeed: 1.2 }, { actionsPerSec: 0.5, baseSkillSpeed: 1.2 }],
    ];

    for (const [expectedId, mildFail, severeFail] of cases) {
      const r1 = evaluateHardFloors(passingInput(mildFail), pinnacleFloors);
      const r2 = evaluateHardFloors(passingInput(severeFail), pinnacleFloors);
      expect(r1.feasible).toBe(false);
      expect(r1.failedIds).toEqual([expectedId]);
      expect(r1.bottlenecksKo).toHaveLength(1);
      expect(r1.violationScore).toBeGreaterThan(0);
      expect(r2.violationScore).toBeGreaterThan(r1.violationScore);
    }
  });

  it('automatically passes chaosMaxHit for Chaos Inoculation builds', () => {
    const ciInput = passingInput({
      chaosMaxHit: 1,
      chaosResPct: 100,
      hasChaosInoculation: true,
    });
    const res = evaluateHardFloors(ciInput, pinnacleFloors);
    expect(res.feasible).toBe(true);
    const chaosFloor = res.floors.find((f) => f.id === 'chaosMaxHit');
    expect(chaosFloor?.passed).toBe(true);
    expect(chaosFloor?.actualText).toBe('면역 (CI)');
  });

  it('automatically passes actionSpeed for minion/cooldown builds and resourceSustain for zero-cost skills', () => {
    const minionInput = passingInput({
      actionsPerSec: 0,
      baseSkillSpeed: 0,
      isCooldownOrMinion: true,
      netResourcePerSec: -5,
      resourceCostType: 'zero_cost',
    });
    const res = evaluateHardFloors(minionInput, pinnacleFloors);
    expect(res.feasible).toBe(true);
    expect(res.floors.find((f) => f.id === 'actionSpeed')?.actualText).toBe('소환수/0속도 예외');
    expect(res.floors.find((f) => f.id === 'resourceSustain')?.passed).toBe(true);
  });

  it('supports Blood Magic life-cost resource sustain checks', () => {
    const lifePass = evaluateHardFloors(
      passingInput({ resourceCostType: 'life', netResourcePerSec: 12 }),
      pinnacleFloors,
    );
    expect(lifePass.feasible).toBe(true);
    expect(lifePass.floors.find((f) => f.id === 'resourceSustain')?.requiredText).toContain('생명력');

    const lifeFail = evaluateHardFloors(
      passingInput({ resourceCostType: 'life', netResourcePerSec: -18 }),
      pinnacleFloors,
    );
    expect(lifeFail.feasible).toBe(false);
    expect(lifeFail.failedIds).toEqual(['resourceSustain']);
  });
});

describe('buildFloors: PoB2 and TS report adapters + certificate', () => {
  it('adapts standard PoB2 outputs accurately', () => {
    const input = floorInputFromPobOutputs({
      PhysicalMaximumHitTaken: 11500,
      FireMaximumHitTaken: 34000,
      ColdMaximumHitTaken: 30500,
      LightningMaximumHitTaken: 36000,
      ChaosMaximumHitTaken: 9200,
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 42,
      Life: 2400,
      Str: 110,
      Dex: 130,
      Int: 180,
      ReqStr: 95,
      ReqDex: 120,
      ReqInt: 165,
      SpiritUnreserved: 15,
      NetManaRegen: 45,
      ManaLeechGainRate: 25,
      ManaPerSecondCost: 60,
      ManaCost: 40,
      LifePerSecondCost: 0,
      LifeCost: 0,
      Speed: 1.5,
      EffectiveMovementSpeedMod: 1.25,
    });

    expect(input.eleMaxHit).toBe(30500);
    expect(input.netResourcePerSec).toBe(10);
    expect(input.resourceCostType).toBe('mana');
    expect(input.hasChaosInoculation).toBe(false);

    const evalRes = evaluateHardFloors(input, BOSS_BASELINE_PRESETS.pinnacle.floors);
    expect(evalRes.feasible).toBe(true);
  });

  it('adapts PoB2 CI, Blood Magic life-cost, and minion 0-cost outputs', () => {
    const ciMinion = floorInputFromPobOutputs(
      {
        PhysicalMaximumHitTaken: 12000,
        FireMaximumHitTaken: 35000,
        ColdMaximumHitTaken: 35000,
        LightningMaximumHitTaken: 35000,
        ChaosMaximumHitTaken: 1,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 100,
        Life: 1,
        Str: 100,
        Dex: 100,
        Int: 200,
        Spirit: 220,
        ManaCost: 0,
        ManaPerSecondCost: 0,
        LifeCost: 0,
        LifePerSecondCost: 0,
        Speed: 0,
        EffectiveMovementSpeedMod: 1.15,
      },
      true,
    );
    expect(ciMinion.hasChaosInoculation).toBe(true);
    expect(ciMinion.freeSpirit).toBe(220);
    expect(ciMinion.resourceCostType).toBe('zero_cost');
    expect(ciMinion.isCooldownOrMinion).toBe(true);

    const ciMinionRes = evaluateHardFloors(ciMinion, BOSS_BASELINE_PRESETS.pinnacle.floors);
    expect(ciMinionRes.feasible).toBe(true);
    expect(ciMinionRes.floors.find((f) => f.id === 'chaosMaxHit')?.actualText).toBe('면역 (CI)');
    expect(ciMinionRes.floors.find((f) => f.id === 'actionSpeed')?.actualText).toBe('소환수/0속도 예외');

    const bloodMagic = floorInputFromPobOutputs({
      PhysicalMaximumHitTaken: 12000,
      FireMaximumHitTaken: 35000,
      ColdMaximumHitTaken: 35000,
      LightningMaximumHitTaken: 35000,
      ChaosMaximumHitTaken: 10000,
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 30,
      Life: 4500,
      Str: 250,
      Dex: 100,
      Int: 100,
      SpiritUnreserved: 30,
      ManaCost: 0,
      ManaPerSecondCost: 0,
      LifeCost: 60,
      LifePerSecondCost: 120,
      NetLifeRegen: 90,
      LifeLeechGainRate: 45,
      Speed: 2.0,
      EffectiveMovementSpeedMod: 1.1,
    });
    expect(bloodMagic.resourceCostType).toBe('life');
    expect(bloodMagic.netResourcePerSec).toBe(15);
    expect(evaluateHardFloors(bloodMagic, BOSS_BASELINE_PRESETS.pinnacle.floors).feasible).toBe(true);
  });

  it('adapts TS Pob2CalcReport and builds a VerificationCertificate', () => {
    const state = structuredClone(createInitialPob2State());
    const { evalState, configLock, floorSpec } = buildBossBaselineState(state, {
      preset: 'campaign_boss',
    });
    const report = calculatePob2Build(treeData, gemsData, socketablesData, evalState);
    const input = floorInputFromTsReport(report, evalState);
    const evalRes = evaluateHardFloors(input, floorSpec);
    const cert = buildVerificationCertificate(configLock, evalRes, {
      budgetTier: 'mid_1div',
      antiMetaBlockedKo: ['meta-skill-x'],
    });

    expect(cert.configLock).toEqual(configLock);
    expect(cert.feasible).toBe(evalRes.feasible);
    expect(cert.budgetTier).toBe('mid_1div');
    expect(cert.antiMetaBlockedKo).toEqual(['meta-skill-x']);
    expect(cert.floors).toHaveLength(8);
  });

  it('respects floorOverrides, minActionsPerSec, minChaosResPct, and disabled boolean floor flags', () => {
    const state = structuredClone(createInitialPob2State());
    const { floorSpec } = buildBossBaselineState(state, {
      preset: 'campaign_boss',
      floorOverrides: {
        minChaosResPct: 50,
        minActionsPerSec: 1.5,
        requireAttrReq: false,
        requireSpiritNonNeg: false,
        requireResourceSustain: false,
      },
    });

    const res = evaluateHardFloors(
      passingInput({
        chaosResPct: 30,
        actionsPerSec: 1.3,
        baseSkillSpeed: 1.0,
        str: 10,
        reqStr: 200,
        freeSpirit: -30,
        netResourcePerSec: -20,
      }),
      floorSpec,
    );

    expect(res.feasible).toBe(false);
    expect(res.failedIds).toEqual(['chaosMaxHit', 'actionSpeed']);
    expect(res.floors.find((f) => f.id === 'spiritAndAttr')?.passed).toBe(true);
    expect(res.floors.find((f) => f.id === 'resourceSustain')?.passed).toBe(true);
  });

  it('catches single uncapped elemental resistance, blood magic life cost, map_boss Boss flag, and custom baseSkillSpeed', () => {
    expect(BOSS_BASELINE_PRESETS.map_boss.pobEnemyIsBoss).toBe('Boss');
    expect(BOSS_BASELINE_PRESETS.pinnacle.pobEnemyIsBoss).toBe('Pinnacle');

    const skewed = structuredClone(createInitialPob2State());
    skewed.level = 90;
    // Skew Fire heavily while leaving Cold low so average eleRes could look high while Cold fails.
    skewed.gear.body_armour.modLines = ['+240% to Fire Resistance', '+140% to Lightning Resistance'];
    const { evalState, floorSpec } = buildBossBaselineState(skewed, { preset: 'pinnacle' });
    const rep = calculatePob2Build(treeData, gemsData, socketablesData, evalState);
    const input = floorInputFromTsReport(rep, evalState);
    expect(input.fireResPct).toBeGreaterThanOrEqual(75);
    expect(input.coldResPct).toBeLessThan(75);
    expect(evaluateHardFloors(input, floorSpec).failedIds).toContain('eleResCap');

    const bloodMagicState = structuredClone(createInitialPob2State());
    bloodMagicState.config = {
      ...(bloodMagicState.config ?? {
        conditions: null,
        enemyLevel: 82,
        enemyHitDamage: 4000,
        enemyDamageTakenIncPct: 0,
        resistPenaltyActs: 6,
        quest: { life: 0, spirit: 0, fireResPct: 0, coldResPct: 0, lightningResPct: 0 },
        customModLines: [],
      }),
      customModLines: ['Skills Cost Life instead of Mana'],
    };
    const bmReport = calculatePob2Build(treeData, gemsData, socketablesData, bloodMagicState);
    const bmInput = floorInputFromTsReport(bmReport, bloodMagicState);
    expect(bmInput.resourceCostType).toBe('life');

    const pobScaled = floorInputFromPobOutputs(
      { Speed: 1.5, PhysicalMaximumHitTaken: 12000, FireMaximumHitTaken: 35000, ColdMaximumHitTaken: 35000, LightningMaximumHitTaken: 35000, ChaosMaximumHitTaken: 10000, FireResist: 75, ColdResist: 75, LightningResist: 75, ChaosResist: 30, Str: 100, Dex: 100, Int: 100, ReqStr: 50, ReqDex: 50, ReqInt: 50, SpiritUnreserved: 20, ManaCost: 10, NetManaRegen: 30, EffectiveMovementSpeedMod: 1.1 },
      false,
      { baseSkillSpeed: 2.5 },
    );
    expect(pobScaled.baseSkillSpeed).toBe(2.5);
    // 1.5 < 2.5 * 0.8 (2.0) -> must fail actionSpeed
    expect(evaluateHardFloors(pobScaled, BOSS_BASELINE_PRESETS.pinnacle.floors).failedIds).toContain('actionSpeed');
  });
});
