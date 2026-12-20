import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import {
  applyStatLine,
  buildInitialAllocatedNodesForClass,
  calculatePob2Build,
  computeTopNodePower,
  createEmptyAccumulator,
  decodePob2BuildCode,
  encodePob2BuildCode,
  findAllocatedNodesInRadius,
  findShortestPassivePath,
  getSocketableModsForGearSlot,
  removeNodeAndPruneOrphans,
} from '../src/engine/pob2Engine';
import type { Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../src/types/pob2';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const tree: Pob2TreeData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8'));
const gems: Pob2GemsData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8'));
const socketables: Pob2SocketablesData = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8'),
);

describe('bundled PoE 2 dataset integrity', () => {
  it('contains real 4,879-node passive tree, all 9 starting classes including Shadow 1.0, and 12 connected jewel sockets', () => {
    expect(Object.keys(tree.nodes).length).toBeGreaterThanOrEqual(4800);
    expect(tree.edges.length).toBeGreaterThanOrEqual(5000);
    expect(tree.classes.length).toBe(9);
    const shadow = tree.classes.find((c) => c.id === 'Shadow');
    expect(shadow).toBeDefined();
    expect(shadow?.startNodeId).toBe('44683');
    expect(tree.nodes['44683']).toBeDefined();
    const totalAsc = tree.classes.reduce((acc, c) => acc + c.ascendancies.length, 0);
    expect(totalAsc).toBeGreaterThanOrEqual(24);
    expect(tree.jewelSocketIds.length).toBeGreaterThanOrEqual(12);
    for (const jid of tree.jewelSocketIds) {
      expect(tree.nodes[jid]?.adj.length).toBeGreaterThan(0);
    }

    // Verify no main-tree edge spans across distant groups
    const sorcStart = tree.nodes['54447'];
    expect(sorcStart.x).toBe(0);
    expect(sorcStart.y).toBeLessThan(-1000);
    for (const edge of tree.edges) {
      const a = tree.nodes[edge[0]];
      const b = tree.nodes[edge[1]];
      if (!a || !b || a.asc || b.asc) continue;
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(2000);
    }
  });

  it('contains real active skills, support gems, and 305 runes/soul cores/talismans', () => {
    expect(gems.activeSkills.length).toBeGreaterThanOrEqual(350);
    expect(gems.supportGems.length).toBeGreaterThanOrEqual(500);
    expect(socketables.socketables.length).toBeGreaterThanOrEqual(280);
    expect(socketables.jewels.length).toBeGreaterThanOrEqual(8);
  });
});

describe('Passive Skill Tree Graph Algorithms (BFS & Orphan Pruning)', () => {
  it('initializes a valid connected passive graph for every one of the 9 starting classes', () => {
    for (const cls of tree.classes) {
      const asc = cls.ascendancies[0];
      const init = buildInitialAllocatedNodesForClass(tree, cls.id, asc.id);
      expect(init.allocatedNodeIds).toContain(cls.startNodeId);
      expect(init.allocatedNodeIds.length).toBeGreaterThanOrEqual(15);

      const allocSet = new Set(init.allocatedNodeIds);
      const visited = new Set<string>([cls.startNodeId]);
      const q = [cls.startNodeId];
      while (q.length > 0) {
        const curr = q.shift()!;
        for (const nxt of tree.nodes[curr]?.adj ?? []) {
          if (visited.has(nxt) || !allocSet.has(nxt)) continue;
          if (tree.nodes[nxt]?.asc) continue;
          visited.add(nxt);
          q.push(nxt);
        }
      }
      const mainAllocated = init.allocatedNodeIds.filter((id) => !tree.nodes[id]?.asc);
      expect(visited.size).toBe(mainAllocated.length);
    }
  });

  it('computes shortest path and prunes orphaned downstream nodes when a bridge node is unallocated', () => {
    const sorc = tree.classes.find((c) => c.id === 'Sorceress')!;
    const startId = sorc.startNodeId;
    const step1 = tree.nodes[startId].adj.find((id) => !tree.nodes[id]?.asc)!;
    const step2 = tree.nodes[step1].adj.find((id) => id !== startId && !tree.nodes[id]?.asc)!;
    const step3 = tree.nodes[step2].adj.find((id) => id !== step1 && id !== startId && !tree.nodes[id]?.asc)!;

    const path = findShortestPassivePath(tree, new Set([startId]), step3, startId, null);
    expect(path.length).toBeGreaterThanOrEqual(2);
    expect(path[path.length - 1]).toBe(step3);

    const chain = [startId, ...path];
    const pruned = removeNodeAndPruneOrphans(tree, chain, path[0], startId, null);
    expect(pruned).toContain(startId);
    expect(pruned).not.toContain(path[0]);
    expect(pruned).not.toContain(step3);
  });
});

describe('Jewels, Runes, Soul Cores & Hybrid Defense Parsing', () => {
  it('parses hybrid Armour/Evasion/Energy Shield lines and +Maximum Elemental Resistance accurately', () => {
    const acc = createEmptyAccumulator();
    applyStatLine('16% increased Armour, Evasion and Energy Shield', acc);
    expect(acc.incArmourPct).toBe(16);
    expect(acc.incEvasionPct).toBe(16);
    expect(acc.incEsPct).toBe(16);

    applyStatLine('+2% to maximum all Elemental Resistances', acc);
    expect(acc.maxEleResBonus).toBe(2);
    expect(acc.eleResPct).toBe(0);
  });

  it('resolves slot-aware wand mods for Storm Rune and spirit bonus for Soul Core of Azcapa', () => {
    const state = createInitialPob2State();
    const storm = socketables.socketables.find((r) => r.id === 'storm-rune')!;
    const wandMods = getSocketableModsForGearSlot(storm, state.gear.weapon);
    expect(wandMods.some((m) => m.includes('Gain 8% of Damage as Extra Lightning Damage'))).toBe(true);

    const base = calculatePob2Build(tree, gems, socketables, state);
    const noAzcapaState = {
      ...state,
      gear: {
        ...state.gear,
        weapon: { ...state.gear.weapon, socketedIds: ['storm-rune', ''] },
      },
    };
    const withoutAzcapa = calculatePob2Build(tree, gems, socketables, noAzcapaState);
    expect(base.totalSpirit - withoutAzcapa.totalSpirit).toBe(15);
    expect(base.reservedSpirit).toBe(160); // Wind Dancer 30 + Grim Feast 30 + Archmage 100
    expect(base.freeSpirit).toBe(base.totalSpirit - 160);
    expect(base.eleResPct).toBe(75); // Capped at 75% after -60% Lv84 penalty
  });

  it('applies Time-Lost geometric radius bonus and Prism of Belief +3 Skill Level bonus', () => {
    const state = createInitialPob2State();
    const init = buildInitialAllocatedNodesForClass(tree, state.classId, state.ascendancyId);
    const socketId = init.defaultJewelSocketId!;
    expect(socketId).toBeTruthy();

    const baseState = { ...state, allocatedNodeIds: init.allocatedNodeIds, socketedJewels: {} };
    const baseReport = calculatePob2Build(tree, gems, socketables, baseState);

    const timeLostState = { ...baseState, socketedJewels: { [socketId]: 'jewel-timelost-large' } };
    const timeLostReport = calculatePob2Build(tree, gems, socketables, timeLostState);
    const inside = findAllocatedNodesInRadius(tree, new Set(init.allocatedNodeIds), socketId, 1750);
    expect(inside.smallCount + inside.notableCount).toBeGreaterThan(0);
    expect(timeLostReport.radiusAmplifiedNodes).toBe(inside.smallCount + inside.notableCount);
    expect(timeLostReport.effectiveDps).toBeGreaterThan(baseReport.effectiveDps);

    const prismState = { ...baseState, socketedJewels: { [socketId]: 'jewel-prism-belief' } };
    const prismReport = calculatePob2Build(tree, gems, socketables, prismState);
    expect(prismReport.effectiveGemLevel).toBe(baseReport.effectiveGemLevel + 3);
    expect(prismReport.effectiveDps).toBeGreaterThan(baseReport.effectiveDps * 1.3);
  });
});

describe('Active Skills, 2L~6L Link Expansion & PoE 2 1.0 Rule Toggles', () => {
  it('scales DPS monotonically across 2L -> 3L -> 4L -> 5L -> 6L Jeweller Orb steps with zero NaN', () => {
    const state = createInitialPob2State();
    const init = buildInitialAllocatedNodesForClass(tree, state.classId, state.ascendancyId);
    const report = calculatePob2Build(tree, gems, socketables, { ...state, allocatedNodeIds: init.allocatedNodeIds });

    expect(report.linkProgression.length).toBe(5);
    for (let i = 1; i < report.linkProgression.length; i++) {
      expect(report.linkProgression[i].dps).toBeGreaterThan(report.linkProgression[i - 1].dps);
      expect(Number.isFinite(report.linkProgression[i].dps)).toBe(true);
    }
    expect(report.effectiveDps).toBe(report.linkProgression[4].dps);
    expect(report.overallEhp).toBeGreaterThan(15000);
  });

  it('enforces Controlled Destruction no-crit, 1.0 zero-tree-crit toggle, and duplicate support toggle', () => {
    const state = createInitialPob2State();
    const critNode = Object.values(tree.nodes).find(
      (n) => !n.asc && n.stats.some((s) => /increased.*critical.*chance/i.test(s)),
    )!;
    expect(critNode).toBeDefined();

    const withCritNodeOn = calculatePob2Build(tree, gems, socketables, {
      ...state,
      allocatedNodeIds: [critNode.id],
      rule10ZeroTreeCrit: true,
    });
    const withCritNodeOff = calculatePob2Build(tree, gems, socketables, {
      ...state,
      allocatedNodeIds: [critNode.id],
      rule10ZeroTreeCrit: false,
    });
    expect(withCritNodeOff.effectiveCritChancePct).toBeGreaterThan(withCritNodeOn.effectiveCritChancePct);

    const dupSupports = [
      'SupportConcentratedAreaPlayer',
      'SupportConcentratedAreaPlayer',
      'SupportElementalFocusPlayer',
    ];
    const dupAllowed = calculatePob2Build(tree, gems, socketables, {
      ...state,
      rule10AllowDupSupports: true,
      skills: state.skills.map((s) =>
        s.id === state.activeSkillSetupId ? { ...s, linkSockets: 4, supportIds: dupSupports } : s,
      ),
    });
    const dupBlocked = calculatePob2Build(tree, gems, socketables, {
      ...state,
      rule10AllowDupSupports: false,
      skills: state.skills.map((s) =>
        s.id === state.activeSkillSetupId ? { ...s, linkSockets: 4, supportIds: dupSupports } : s,
      ),
    });
    expect(dupAllowed.effectiveDps).toBeGreaterThan(dupBlocked.effectiveDps * 1.2);
    expect(dupBlocked.linkProgression[1].addedSupportNameKo).toContain('중복 제외');

    const cdReport = calculatePob2Build(tree, gems, socketables, {
      ...state,
      skills: state.skills.map((s) =>
        s.id === state.activeSkillSetupId
          ? { ...s, linkSockets: 3, supportIds: ['SupportControlledDestructionPlayer', 'SupportElementalFocusPlayer'] }
          : s,
      ),
    });
    expect(cdReport.effectiveCritChancePct).toBe(0);
  });

  it('filters Best Next Supports by Spell vs Attack tags and computes Node Power cleanly', () => {
    const state = createInitialPob2State();
    const init = buildInitialAllocatedNodesForClass(tree, state.classId, state.ascendancyId);
    const fullState = { ...state, allocatedNodeIds: init.allocatedNodeIds };
    const report = calculatePob2Build(tree, gems, socketables, fullState);

    expect(report.topNextSupports.length).toBeGreaterThan(0);
    for (const rec of report.topNextSupports) {
      expect(rec.gem.tags).not.toContain('melee');
      expect(rec.gainPct).toBeGreaterThan(0);
    }

    const power = computeTopNodePower(tree, gems, socketables, fullState, 4);
    expect(power.length).toBeGreaterThan(0);
    for (const np of power) {
      expect(np.pathLen).toBeGreaterThanOrEqual(1);
      expect(Number.isFinite(np.dpsPerPoint)).toBe(true);
    }
  });

  it('encodes and decodes WLP2 build share codes accurately and rejects malformed inputs', () => {
    const state = createInitialPob2State();
    const init = buildInitialAllocatedNodesForClass(tree, state.classId, state.ascendancyId);
    const full = { ...state, allocatedNodeIds: init.allocatedNodeIds };

    const code = encodePob2BuildCode(full);
    expect(code.startsWith('WLP2:')).toBe(true);

    const decoded = decodePob2BuildCode(code);
    expect(decoded).not.toBeNull();
    expect(decoded?.buildName).toBe(full.buildName);
    expect(decoded?.allocatedNodeIds).toEqual(full.allocatedNodeIds);
    expect(decoded?.gear.weapon.socketedIds).toEqual(full.gear.weapon.socketedIds);

    expect(decodePob2BuildCode('INVALID_CODE_123')).toBeNull();
  });

  it('round-trips a source-faithful build with no skills without inventing a calculation setup', () => {
    const empty = { ...createInitialPob2State(), skills: [], activeSkillSetupId: '' };
    expect(isCompleteBuildState(empty)).toBe(true);
    const decoded = decodePob2BuildCode(encodePob2BuildCode(empty));
    expect(decoded).toMatchObject({ skills: [], activeSkillSetupId: '' });

    const report = calculatePob2Build(tree, gems, socketables, empty);
    expect(report.activeSetup).toBeNull();
    expect(report.activeSkill).toBeNull();
    expect(report.effectiveDps).toBe(0);

    expect(isCompleteBuildState({ ...empty, activeSkillSetupId: 'invented-placeholder' })).toBe(false);
  });

  it('produces finite, consistent reports across all 9 classes x all 25 ascendancies and Attack skills', () => {
    let comboCount = 0;
    for (const cls of tree.classes) {
      for (const asc of cls.ascendancies) {
        comboCount++;
        const init = buildInitialAllocatedNodesForClass(tree, cls.id, asc.id);
        expect(init.defaultJewelSocketId).toBeTruthy();
        const st = createInitialPob2State();
        st.classId = cls.id;
        st.ascendancyId = asc.id;
        st.allocatedNodeIds = init.allocatedNodeIds;
        if (init.defaultJewelSocketId) {
          st.socketedJewels = { [init.defaultJewelSocketId]: 'jewel-timelost-small' };
        }
        const rep = calculatePob2Build(tree, gems, socketables, st);
        for (const n of [
          rep.effectiveDps,
          rep.overallEhp,
          rep.totalLife,
          rep.totalEs,
          rep.eleResPct,
          rep.chaosResPct,
          rep.totalSpirit,
          rep.freeSpirit,
        ]) {
          expect(Number.isFinite(n)).toBe(true);
        }
        expect(rep.effectiveDps).toBeGreaterThan(0);
        expect(rep.overallEhp).toBeGreaterThan(10000);
      }
    }
    expect(comboCount).toBeGreaterThanOrEqual(24);

    const la = gems.activeSkills.find((g) => g.name === 'Lightning Arrow');
    expect(la).toBeDefined();
    const atkState = createInitialPob2State();
    atkState.classId = 'Ranger';
    atkState.ascendancyId = 'Deadeye';
    atkState.allocatedNodeIds = buildInitialAllocatedNodesForClass(tree, 'Ranger', 'Deadeye').allocatedNodeIds;
    atkState.skills = atkState.skills.map((s) =>
      s.id === atkState.activeSkillSetupId
        ? {
            ...s,
            activeSkillId: la!.id,
            linkSockets: 5,
            supportIds: [
              'SupportLightningPenetrationPlayer',
              'SupportElementalFocusPlayer',
              'SupportRapidAttacksPlayerTwo',
              'SupportIncreasedCriticalDamagePlayer',
            ],
          }
        : s,
    );
    const atkRep = calculatePob2Build(tree, gems, socketables, atkState);
    expect(atkRep.effectiveDps).toBeGreaterThan(0);
    expect(atkRep.actionsPerSec).toBeGreaterThan(1);
    for (const rec of atkRep.topNextSupports) {
      expect(rec.gem.tags).not.toContain('spell');
    }
  });

  it('applies Chaos Inoculation, Hollow Palm Technique, and per-slot armour cross-scaling from tree node stats', () => {
    const ciNode = Object.values(tree.nodes).find((n) => !n.asc && n.name === 'Chaos Inoculation')!;
    const hpNode = Object.values(tree.nodes).find((n) => !n.asc && n.name === 'Hollow Palm Technique')!;
    const maskNode = Object.values(tree.nodes).find((n) => !n.asc && n.name === 'Subterfuge Mask')!;
    const wardNode = Object.values(tree.nodes).find((n) => !n.asc && n.name === 'Spectral Ward')!;
    expect(ciNode && hpNode && maskNode && wardNode).toBeTruthy();

    const base = createInitialPob2State();
    base.classId = 'Monk';
    base.ascendancyId = 'Acolyte of Chayula';
    base.gear = {
      ...base.gear,
      weapon: {
        ...base.gear.weapon,
        physMin: 0,
        physMax: 0,
        eleMin: 0,
        eleMax: 0,
        socketedIds: [],
        modLines: [],
      },
      offhand: {
        ...base.gear.offhand,
        armour: 0,
        evasion: 0,
        energyShield: 0,
        runicWard: 0,
        socketedIds: [],
        modLines: [],
      },
      helmet: { ...base.gear.helmet, energyShield: 500, evasion: 0, socketedIds: [], modLines: [] },
      body_armour: { ...base.gear.body_armour, evasion: 1200, energyShield: 500, socketedIds: [], modLines: [] },
      gloves: { ...base.gear.gloves, evasion: 300, energyShield: 200, socketedIds: [], modLines: [] },
      boots: { ...base.gear.boots, evasion: 0, energyShield: 0, socketedIds: [], modLines: [] },
    };
    base.skills = base.skills.map((s) =>
      s.id === base.activeSkillSetupId ? { ...s, activeSkillId: 'TempestFlurryPlayer', supportIds: [] } : s,
    );

    const plain = calculatePob2Build(tree, gems, socketables, { ...base, allocatedNodeIds: [] });
    const withAll = calculatePob2Build(tree, gems, socketables, {
      ...base,
      allocatedNodeIds: [ciNode.id, hpNode.id, maskNode.id, wardNode.id],
    });

    expect(withAll.totalLife).toBe(1);
    expect(withAll.chaosResPct).toBe(100);
    // Helmet ES 500 -> +500 Evasion via Subterfuge Mask; Body Evasion 1200 -> +100 ES via Spectral Ward
    expect(withAll.totalEvasion).toBeGreaterThanOrEqual(plain.totalEvasion + 500);
    expect(withAll.totalEs).toBeGreaterThanOrEqual(plain.totalEs + 100);
    // Item ES 1200 -> +12% flat crit; Item Evasion 1500 -> 20% more attack speed
    expect(withAll.effectiveCritChancePct).toBeGreaterThanOrEqual(17);
    expect(withAll.actionsPerSec).toBeGreaterThan(plain.actionsPerSec);
  });

  it('applies Baryanic Leylines radius, Sacred Rituals ES-to-Armour, Stalking Panther, and Coal Stoker generically', () => {
    const baryanic = Object.values(tree.nodes).find((n) => n.asc === 'Disciple of Varashta' && n.name === 'Baryanic Leylines')!;
    const sacred = Object.values(tree.nodes).find((n) => n.asc === 'Disciple of Varashta' && n.name === 'Sacred Rituals')!;
    const panther = Object.values(tree.nodes).find((n) => n.asc === 'Amazon' && n.name === 'Stalking Panther')!;
    const stoker = Object.values(tree.nodes).find((n) => n.asc === 'Smith of Kitava' && n.name === 'Coal Stoker')!;
    const tantalum = Object.values(tree.nodes).find((n) => n.asc === 'Smith of Kitava' && n.name === 'Tantalum Alloy')!;
    expect(baryanic && sacred && panther && stoker && tantalum).toBeTruthy();

    const init = buildInitialAllocatedNodesForClass(tree, 'Sorceress', 'Disciple of Varashta');
    const socketId = init.defaultJewelSocketId!;
    const baseVar = {
      ...createInitialPob2State(),
      allocatedNodeIds: init.allocatedNodeIds,
      socketedJewels: { [socketId]: 'jewel-timelost-small' },
    };
    const plainVar = calculatePob2Build(tree, gems, socketables, baseVar);
    const boostedVar = calculatePob2Build(tree, gems, socketables, {
      ...baseVar,
      allocatedNodeIds: [...init.allocatedNodeIds, baryanic.id, sacred.id],
    });
    expect(boostedVar.radiusAmplifiedNodes).toBeGreaterThanOrEqual(plainVar.radiusAmplifiedNodes);
    expect(boostedVar.totalArmour).toBeGreaterThanOrEqual(plainVar.totalArmour + Math.round(boostedVar.totalEs * 0.55));

    // 2. Stalking Panther: 0-evasion body gives pure gain on helmet/gloves/boots
    const panBase = {
      ...createInitialPob2State(),
      classId: 'Huntress',
      ascendancyId: 'Amazon',
      allocatedNodeIds: [],
      gear: {
        ...createInitialPob2State().gear,
        helmet: { ...createInitialPob2State().gear.helmet, evasion: 600, socketedIds: [], modLines: [] },
        body_armour: { ...createInitialPob2State().gear.body_armour, evasion: 0, energyShield: 700, socketedIds: [], modLines: [] },
        gloves: { ...createInitialPob2State().gear.gloves, evasion: 400, socketedIds: [], modLines: [] },
        boots: { ...createInitialPob2State().gear.boots, evasion: 400, socketedIds: [], modLines: [] },
      },
    };
    const panOff = calculatePob2Build(tree, gems, socketables, panBase);
    const panOn = calculatePob2Build(tree, gems, socketables, { ...panBase, allocatedNodeIds: [panther.id] });
    expect(panOn.totalEvasion - panOff.totalEvasion).toBe(1400);

    // 3. Coal Stoker + Tantalum Alloy (+75% Fire Res shared at 50% to Cold & Lightning = +50% avg eleRes)
    const emptyGear = structuredClone(createInitialPob2State().gear);
    for (const slot of Object.values(emptyGear)) {
      slot.socketedIds = [];
      slot.modLines = [];
    }
    const smithBase = {
      ...createInitialPob2State(),
      classId: 'Warrior',
      ascendancyId: 'Smith of Kitava',
      level: 80,
      allocatedNodeIds: [tantalum.id],
      gear: emptyGear,
    };
    const withoutStoker = calculatePob2Build(tree, gems, socketables, smithBase);
    const withStoker = calculatePob2Build(tree, gems, socketables, {
      ...smithBase,
      allocatedNodeIds: [tantalum.id, stoker.id],
    });
    expect(withStoker.eleResPct - withoutStoker.eleResPct).toBe(25);
  });

  it('applies Hulking Form small passive scaling, Mysterious Lineage more Life, Giant\'s Blood Str-to-Life halving, and Tactician defense/reservation rules generically', () => {
    const hulking = Object.values(tree.nodes).find((n) => n.asc === 'Titan' && n.name === 'Hulking Form')!;
    const lineage = Object.values(tree.nodes).find((n) => n.asc === 'Titan' && n.name === 'Mysterious Lineage')!;
    const giantsBlood = Object.values(tree.nodes).find((n) => !n.asc && n.name === "Giant's Blood")!;
    const solidPlan = Object.values(tree.nodes).find((n) => n.asc === 'Tactician' && n.name === 'A Solid Plan')!;
    const stayLight = Object.values(tree.nodes).find((n) => n.asc === 'Tactician' && n.name === 'Stay Light, Use Cover')!;
    const polishGear = Object.values(tree.nodes).find((n) => n.asc === 'Tactician' && n.name === 'Polish That Gear')!;
    const smallArmour = Object.values(tree.nodes).find(
      (n) => !n.asc && n.kind === 'small' && n.stats.some((s) => /\d+%\s+increased\s+armour/i.test(s)),
    )!;
    expect(hulking && lineage && giantsBlood && solidPlan && stayLight && polishGear && smallArmour).toBeTruthy();

    const emptyGear = structuredClone(createInitialPob2State().gear);
    for (const slot of Object.values(emptyGear)) {
      slot.socketedIds = [];
      slot.modLines = [];
      slot.armour = 0;
      slot.evasion = 0;
      slot.energyShield = 0;
    }
    emptyGear.body_armour.armour = 1000;
    const baseTitan = {
      ...createInitialPob2State(),
      classId: 'Warrior',
      ascendancyId: 'Titan',
      allocatedNodeIds: [smallArmour.id],
      gear: emptyGear,
    };
    const plainSmall = calculatePob2Build(tree, gems, socketables, baseTitan);
    const hulkedSmall = calculatePob2Build(tree, gems, socketables, {
      ...baseTitan,
      allocatedNodeIds: [smallArmour.id, hulking.id],
    });
    expect(hulkedSmall.totalArmour).toBeGreaterThan(plainSmall.totalArmour);

    const withLineage = calculatePob2Build(tree, gems, socketables, {
      ...baseTitan,
      allocatedNodeIds: [lineage.id],
    });
    expect(withLineage.totalLife).toBeGreaterThan(Math.round(plainSmall.totalLife * 1.13));

    const withGiants = calculatePob2Build(tree, gems, socketables, {
      ...baseTitan,
      allocatedNodeIds: [giantsBlood.id],
    });
    expect(withGiants.totalLife).toBeLessThan(plainSmall.totalLife);

    const tactGear = structuredClone(emptyGear);
    tactGear.body_armour.armour = 4000;
    const tactBase = {
      ...createInitialPob2State(),
      classId: 'Mercenary',
      ascendancyId: 'Tactician',
      allocatedNodeIds: [],
      gear: tactGear,
      skills: [
        {
          id: 't-main',
          nameKo: '지원 사격',
          activeSkillId: 'SupportingFirePlayer',
          gemLevel: 20,
          quality: 0,
          linkSockets: 2 as const,
          supportIds: [],
          enabled: true,
        },
        {
          id: 't-buff',
          nameKo: '재의 전령',
          activeSkillId: 'HeraldOfAshPlayer',
          gemLevel: 20,
          quality: 0,
          linkSockets: 2 as const,
          supportIds: [],
          enabled: true,
        },
      ],
      activeSkillSetupId: 't-main',
    };
    const tactOff = calculatePob2Build(tree, gems, socketables, tactBase);
    const tactOn = calculatePob2Build(tree, gems, socketables, {
      ...tactBase,
      allocatedNodeIds: [solidPlan.id, polishGear.id, stayLight.id],
    });
    expect(tactOn.effectiveDeflectPct).toBeGreaterThan(tactOff.effectiveDeflectPct);
    expect(tactOn.physMitigationPct).toBeGreaterThan(tactOff.physMitigationPct);
    expect(tactOn.reservedSpirit).toBeLessThanOrEqual(tactOff.reservedSpirit);
  });

  it('never leaks Minion, Companion, Totem, Ally, or Enemy stats into player Life, Resistances, or unrelated skill DPS', () => {
    const nonPlayerDefenseLines = [
      'Minions have 40% increased maximum Life',
      '소환수 생명력 40% 증가',
      '소환수 최대 생명력 40% 증가',
      '소환수 최대 생명력 +200',
      'Companions have 20% increased maximum Life',
      '동반자 최대 생명력 20% 증가',
      'Minions have +20% to all Elemental Resistances',
      'Minions have +23% to Chaos Resistance',
      'Minions have +3% to Maximum Cold Resistances',
      'Minions have 25% increased Evasion Rating',
      'Totems gain +20% to all Elemental Resistances',
      'Totems gain +2% to all Maximum Elemental Resistances',
      'Allies in your Presence have +12% to all Elemental Resistances',
      'Enemies Frozen by you have -8% to Cold Resistance',
      'Enemies you Curse have -5% to Chaos Resistance',
      'Enemies affected by your Hazards Recently have 25% reduced Armour',
      'Enemies affected by your Hazards Recently have 25% reduced Evasion Rating',
      'Hits against you have 20% reduced Critical Damage Bonus',
    ];
    const defAcc = createEmptyAccumulator();
    for (const line of nonPlayerDefenseLines) {
      applyStatLine(line, defAcc, { isAttackSkill: false, isMinionSkill: true, isTotemSkill: true });
    }
    expect(defAcc.flatLife).toBe(0);
    expect(defAcc.incLifePct).toBe(0);
    expect(defAcc.moreLifeMult).toBe(1);
    expect(defAcc.eleResPct).toBe(0);
    expect(defAcc.maxEleResBonus).toBe(0);
    expect(defAcc.chaosResPct).toBe(0);
    expect(defAcc.incArmourPct).toBe(0);
    expect(defAcc.incEvasionPct).toBe(0);
    expect(defAcc.critMultiPct).toBe(0);

    // Minion / Ally offensive lines only apply to minion/totem skills, not regular spells/attacks
    const nonMinionAcc = createEmptyAccumulator();
    applyStatLine('Minions deal 20% increased Damage', nonMinionAcc, { isAttackSkill: false, isMinionSkill: false, isTotemSkill: false });
    applyStatLine('Allies in your Presence deal 40% increased Damage', nonMinionAcc, { isAttackSkill: false, isMinionSkill: false, isTotemSkill: false });
    applyStatLine('소환수 피해 22% 증가', nonMinionAcc, { isAttackSkill: false, isMinionSkill: false, isTotemSkill: false });
    expect(nonMinionAcc.incDmgPct).toBe(0);

    const minionAcc = createEmptyAccumulator();
    applyStatLine('Minions deal 20% increased Damage', minionAcc, { isAttackSkill: false, isMinionSkill: true, isTotemSkill: false });
    applyStatLine('Allies in your Presence deal 40% increased Damage', minionAcc, { isAttackSkill: false, isMinionSkill: true, isTotemSkill: false });
    expect(minionAcc.incDmgPct).toBe(60);

    // Player-subject conditionals mentioning Minions/Companions still apply to the player
    const condAcc = createEmptyAccumulator();
    applyStatLine('10% increased Armour, Evasion and Energy Shield while your Companion is in your Presence', condAcc, {
      isAttackSkill: false,
      isMinionSkill: false,
      isTotemSkill: false,
    });
    applyStatLine('40% increased Spell Damage if one of your Minions has died Recently', condAcc, {
      isAttackSkill: false,
      isMinionSkill: false,
      isTotemSkill: false,
    });
    expect(condAcc.incArmourPct).toBe(10);
    expect(condAcc.incEvasionPct).toBe(10);
    expect(condAcc.incEsPct).toBe(10);
    expect(condAcc.incDmgPct).toBe(40);

    // End-to-end check on real tree node: Necrotised Flesh ("Minions have 40% increased maximum Life")
    const necrotised = Object.values(tree.nodes).find((n) => !n.asc && n.name === 'Necrotised Flesh')!;
    expect(necrotised).toBeDefined();
    const baseState = createInitialPob2State();
    const before = calculatePob2Build(tree, gems, socketables, { ...baseState, allocatedNodeIds: [] });
    const after = calculatePob2Build(tree, gems, socketables, { ...baseState, allocatedNodeIds: [necrotised.id] });
    expect(after.totalLife).toBe(before.totalLife);
    expect(after.overallEhp).toBe(before.overallEhp);
  });
});
