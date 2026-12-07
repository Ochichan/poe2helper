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

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const tree: Pob2TreeData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8'));
const gems: Pob2GemsData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8'));
const socketables: Pob2SocketablesData = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8'),
);

describe('PoB2-Parity Real Dataset Integrity', () => {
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

    // Strict geometric projection invariant: 1-indexed PoB2 group lookup guarantees ZERO cross-tree glitch edges!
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

      // Verify every allocated main-tree node is reachable from cls.startNodeId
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

    // Duplicate support toggle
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

    // Controlled Destruction prevents critical hits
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

    // Attack skill path (Lightning Arrow)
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
});
