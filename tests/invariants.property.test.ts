import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGENT_COMMANDS } from '../src/agent/commands';
import { createAgentRuntime } from '../src/agent/runtime';
import { runAiTurn } from '../src/ai/orchestrator';
import {
  applyBuildProposal,
  fingerprintBuildState,
  simulateBuildProposal,
} from '../src/ai/proposalEngine';
import { AI_TOOL_DEFS, executeAiTool } from '../src/ai/toolRegistry';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { POE2_ATLAS_NODES } from '../src/data/poe2AtlasTree';
import {
  POE2_ITEM_BASES,
  POE2_UNIQUE_ITEMS,
  createDefaultCharms,
  createDefaultFlasks,
  createWeaponSet2FromGear,
} from '../src/data/poe2ItemCatalog';
import { REGEX_OPTIONS } from '../src/data/regexData';
import { SAMPLE_CLIPBOARD_ITEMS } from '../src/data/reforgeData';
import { calculatePob2Breakdown } from '../src/engine/buildCalcBreakdown';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import { buildVendorRegexFromBuild } from '../src/engine/buildTradeEngine';
import {
  WEAPON_SET_PASSIVE_CAP,
  allocateWeaponSetPassive,
  unallocateWeaponSetPassive,
} from '../src/engine/buildTreeExtras';
import {
  buildInitialAllocatedNodesForClass,
  calculatePob2Build,
  decodePob2BuildCode,
  encodePob2BuildCode,
  findShortestPassivePath,
  getSocketableModsForGearSlot,
  isSocketableCompatibleWithSlot,
  removeNodeAndPruneOrphans,
} from '../src/engine/pob2Engine';
import { POE2_REGEX_MAX_CHARS, buildPoe2Regex } from '../src/engine/regexEngine';
import { isAllowedExternalUrl } from '../src/services/aiBridge';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import { DEFAULT_AI_SETTINGS, type ProposalOp } from '../src/types/ai';
import type {
  EquippedGearSlot,
  GearSlotId,
  Pob2BuildState,
  Pob2CalcReport,
  Pob2TreeData,
} from '../src/types/pob2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

const { tree, gems, socketables } = bundle;
const GEAR_SLOTS: readonly GearSlotId[] = [
  'weapon',
  'offhand',
  'helmet',
  'body_armour',
  'gloves',
  'boots',
  'amulet',
  'ring_1',
  'ring_2',
  'belt',
];

// Precompute pools for fast sampling across 10,000+ property runs
const MAIN_NODE_IDS = Object.values(tree.nodes)
  .filter((n) => !n.asc && n.adj.length > 0)
  .map((n) => n.id);
const MAIN_NOTABLE_IDS = Object.values(tree.nodes)
  .filter((n) => !n.asc && n.kind === 'notable' && n.adj.length > 0)
  .map((n) => n.id);
const MAIN_CRIT_NODE_IDS = Object.values(tree.nodes)
  .filter((n) => !n.asc && n.stats.some((s) => /increased.*critical.*chance/i.test(s)))
  .map((n) => n.id);
const ASC_NODES_BY_NAME = new Map<string, string[]>();
for (const n of Object.values(tree.nodes)) {
  if (!n.asc) continue;
  const list = ASC_NODES_BY_NAME.get(n.asc) ?? [];
  list.push(n.id);
  ASC_NODES_BY_NAME.set(n.asc, list);
}
const ALL_ASC_NODE_IDS = [...ASC_NODES_BY_NAME.values()].flat();

// Precompute 12-hop neighborhood per class so random tree walks exercise realistic dense overlaps + bridges
const CLASS_NEAR_NODES = new Map<string, string[]>();
for (const cls of tree.classes) {
  const seen = new Set<string>([cls.startNodeId]);
  const q: Array<[string, number]> = [[cls.startNodeId, 0]];
  let head = 0;
  while (head < q.length && seen.size < 180) {
    const [cur, depth] = q[head++];
    if (depth >= 12) continue;
    for (const nxt of tree.nodes[cur]?.adj ?? []) {
      if (seen.has(nxt)) continue;
      const node = tree.nodes[nxt];
      if (!node || node.asc) continue;
      seen.add(nxt);
      q.push([nxt, depth + 1]);
    }
  }
  CLASS_NEAR_NODES.set(cls.id, [...seen]);
}

const ACTIVE_SKILL_IDS = gems.activeSkills.slice(0, 60).map((g) => g.id);
const SPIRIT_BUFF_IDS = gems.activeSkills.filter((g) => g.spiritCost > 0).map((g) => g.id);
const SUPPORT_GEM_IDS = gems.supportGems.slice(0, 80).map((g) => g.id);
const SOCKETABLE_IDS = socketables.socketables.map((s) => s.id);
const JEWEL_IDS = socketables.jewels.map((j) => j.id);
const TIMELOST_JEWEL_IDS = socketables.jewels
  .filter((j) => j.radius > 0)
  .map((j) => j.id);

/**
 * Verifies the fundamental passive tree connectivity invariant:
 * - Every allocated main-tree node is reachable from classStartId through allocated main-tree nodes.
 * - Every allocated ascendancy node belongs to the selected ascendancy and is reachable from ascStartId
 *   through allocated matching-ascendancy nodes.
 * - Zero orphan nodes, zero duplicate IDs, zero unknown node IDs.
 */
function assertZeroOrphanNodes(
  treeData: Pob2TreeData,
  allocatedIds: readonly string[],
  classStartId: string,
  ascStartId: string | null,
  expectedAscName: string | null,
): void {
  const unique = new Set(allocatedIds);
  expect(unique.size).toBe(allocatedIds.length);

  for (const id of allocatedIds) {
    const node = treeData.nodes[id];
    expect(node, `unknown node ${id}`).toBeDefined();
    if (node.kind === 'start') {
      expect(id, `illegal other-class start node ${id} allocated for ${classStartId}`).toBe(classStartId);
    }
  }

  const mainAllocated = allocatedIds.filter((id) => !treeData.nodes[id].asc);
  const ascAllocated = allocatedIds.filter((id) => Boolean(treeData.nodes[id].asc));

  // Main component check
  if (mainAllocated.length > 0) {
    expect(unique.has(classStartId)).toBe(true);
    const visitedMain = new Set<string>([classStartId]);
    const q = [classStartId];
    let head = 0;
    while (head < q.length) {
      const curr = q[head++];
      for (const nxt of treeData.nodes[curr]?.adj ?? []) {
        if (visitedMain.has(nxt) || !unique.has(nxt)) continue;
        if (treeData.nodes[nxt]?.asc) continue;
        visitedMain.add(nxt);
        q.push(nxt);
      }
    }
    const mainOrphans = mainAllocated.filter((id) => !visitedMain.has(id));
    expect(mainOrphans, `main tree orphans: ${mainOrphans.join(',')}`).toEqual([]);
  }

  // Ascendancy component check
  if (ascAllocated.length > 0) {
    expect(ascStartId).toBeTruthy();
    expect(unique.has(ascStartId!)).toBe(true);
    for (const id of ascAllocated) {
      if (expectedAscName) {
        expect(treeData.nodes[id].asc).toBe(expectedAscName);
      }
    }
    const visitedAsc = new Set<string>([ascStartId!]);
    const q = [ascStartId!];
    let head = 0;
    while (head < q.length) {
      const curr = q[head++];
      const currAsc = treeData.nodes[curr]?.asc;
      for (const nxt of treeData.nodes[curr]?.adj ?? []) {
        if (visitedAsc.has(nxt) || !unique.has(nxt)) continue;
        if (treeData.nodes[nxt]?.asc !== currAsc) continue;
        visitedAsc.add(nxt);
        q.push(nxt);
      }
    }
    const ascOrphans = ascAllocated.filter((id) => !visitedAsc.has(id));
    expect(ascOrphans, `ascendancy orphans: ${ascOrphans.join(',')}`).toEqual([]);
  }
}

/** Validates PoE 2 quoted regex blocks (each `"..."` or `"!..."` block must compile cleanly as RegExp). */
function assertValidPoe2Regex(regex: string): void {
  expect(regex.length).toBeLessThanOrEqual(POE2_REGEX_MAX_CHARS);
  if (!regex) return;

  // Quotes must be balanced and non-empty blocks separated by spaces
  const quoteCount = (regex.match(/"/g) ?? []).length;
  expect(quoteCount % 2).toBe(0);

  const blocks = [...regex.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  expect(blocks.length).toBe(quoteCount / 2);

  // Reconstructed string must match exactly (no stray text outside quotes)
  expect(blocks.map((b) => `"${b}"`).join(' ')).toBe(regex);

  for (const rawBlock of blocks) {
    expect(rawBlock.length).toBeGreaterThan(0);
    const pattern = rawBlock.startsWith('!') ? rawBlock.slice(1) : rawBlock;
    expect(pattern.length).toBeGreaterThan(0);
    expect(() => new RegExp(pattern, 'i')).not.toThrow();
  }
}

/** Validates that every numeric field of a Pob2CalcReport is finite and within physical bounds. */
function assertReportStable(report: Pob2CalcReport): void {
  const finiteFields: Array<[string, number]> = [
    ['effectiveGemLevel', report.effectiveGemLevel],
    ['effectiveDps', report.effectiveDps],
    ['avgHit', report.avgHit],
    ['actionsPerSec', report.actionsPerSec],
    ['effectiveCritChancePct', report.effectiveCritChancePct],
    ['effectiveCritMultiPct', report.effectiveCritMultiPct],
    ['totalMoreMult', report.totalMoreMult],
    ['totalIncDmgPct', report.totalIncDmgPct],
    ['totalPenPct', report.totalPenPct],
    ['totalExtraDmgPct', report.totalExtraDmgPct],
    ['manaCostPerCast', report.manaCostPerCast],
    ['manaPerSec', report.manaPerSec],
    ['totalLife', report.totalLife],
    ['totalEs', report.totalEs],
    ['totalArmour', report.totalArmour],
    ['totalEvasion', report.totalEvasion],
    ['effectiveDeflectPct', report.effectiveDeflectPct],
    ['totalRunicWard', report.totalRunicWard],
    ['eleResPct', report.eleResPct],
    ['maxEleResPct', report.maxEleResPct],
    ['chaosResPct', report.chaosResPct],
    ['physMitigationPct', report.physMitigationPct],
    ['physMaxHit', report.physMaxHit],
    ['eleMaxHit', report.eleMaxHit],
    ['overallEhp', report.overallEhp],
    ['str', report.str],
    ['dex', report.dex],
    ['int', report.int],
    ['totalSpirit', report.totalSpirit],
    ['reservedSpirit', report.reservedSpirit],
    ['freeSpirit', report.freeSpirit],
  ];

  for (const [key, val] of finiteFields) {
    expect(Number.isFinite(val), `non-finite ${key}=${val}`).toBe(true);
  }

  expect(report.totalLife, 'life must be >= 1').toBeGreaterThanOrEqual(1);
  expect(report.totalEs, 'es >= 0').toBeGreaterThanOrEqual(0);
  expect(report.totalArmour, 'armour >= 0').toBeGreaterThanOrEqual(0);
  expect(report.totalEvasion, 'evasion >= 0').toBeGreaterThanOrEqual(0);
  expect(report.totalRunicWard, 'runicWard >= 0').toBeGreaterThanOrEqual(0);
  expect(report.effectiveDps, 'dps >= 0').toBeGreaterThanOrEqual(0);
  expect(report.avgHit, 'avgHit >= 0').toBeGreaterThanOrEqual(0);
  expect(report.actionsPerSec, 'actionsPerSec > 0').toBeGreaterThan(0);
  expect(report.effectiveCritChancePct).toBeGreaterThanOrEqual(0);
  expect(report.effectiveCritChancePct).toBeLessThanOrEqual(100);
  expect(report.effectiveDeflectPct).toBeGreaterThanOrEqual(0);
  expect(report.effectiveDeflectPct).toBeLessThanOrEqual(95);
  expect(report.physMaxHit, 'physMaxHit >= 0').toBeGreaterThanOrEqual(0);
  expect(report.eleMaxHit, 'eleMaxHit >= 0').toBeGreaterThanOrEqual(0);
  expect(report.overallEhp, 'overallEhp >= 0').toBeGreaterThanOrEqual(0);
  expect(report.totalSpirit, 'totalSpirit >= 0').toBeGreaterThanOrEqual(0);
  expect(report.reservedSpirit, 'reservedSpirit >= 0').toBeGreaterThanOrEqual(0);
  expect(report.freeSpirit).toBe(report.totalSpirit - report.reservedSpirit);
  expect(report.manaCostPerCast).toBeGreaterThanOrEqual(0);
  expect(report.manaPerSec).toBeGreaterThanOrEqual(0);

  for (const step of report.linkProgression) {
    expect(Number.isFinite(step.dps)).toBe(true);
    expect(step.dps).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(step.gainFromPrevPct)).toBe(true);
    expect(Number.isFinite(step.manaCost)).toBe(true);
  }
}

/** Builds a valid arbitrary Pob2BuildState for codec/calc/proposal properties. */
function arbValidBuildState(): fc.Arbitrary<Pob2BuildState> {
  const arbClassAndAsc = fc
    .constantFrom(...tree.classes)
    .chain((cls) =>
      fc.constantFrom(...cls.ascendancies).map((asc) => ({ cls, asc })),
    );

  const arbModLine = fc.constantFrom(
    '+90 to maximum Life',
    '-25% increased maximum Life',
    '+140 to maximum Energy Shield',
    '45% increased Armour, Evasion and Energy Shield',
    '+22% to all Elemental Resistances',
    '+34% to Fire Resistance',
    '+28% to Chaos Resistance',
    '+2% to maximum Elemental Resistances',
    '+35 to Spirit',
    '20% increased Spirit',
    '+3 to Level of all Spell Skills',
    '60% increased Damage',
    '40% increased Critical Hit Chance',
    '+35% to Critical Damage Bonus',
    '18% increased Attack and Cast Speed',
    'Gain 20% of Damage as Extra Lightning Damage',
    '최대 생명력 +120',
    '모든 원소 저항 +18%',
    '치명타 확률 30% 증가',
  );

  return fc
    .record({
      ca: arbClassAndAsc,
      buildName: fc.string({ minLength: 1, maxLength: 40 }),
      level: fc.integer({ min: 1, max: 100 }),
      enemyResPct: fc.integer({ min: -100, max: 100 }),
      enemyLevel: fc.integer({ min: 1, max: 100 }),
      rule10ZeroTreeCrit: fc.boolean(),
      rule10AllowDupSupports: fc.boolean(),
      patchMode: fc.constantFrom<'0.5' | '1.0'>('0.5', '1.0'),
      activeWeaponSet: fc.constantFrom<1 | 2>(1, 2),
      linkSockets: fc.constantFrom<2 | 3 | 4 | 5 | 6>(2, 3, 4, 5, 6),
      activeSkillId: fc.constantFrom(...ACTIVE_SKILL_IDS),
      supportIds: fc.array(fc.constantFrom(...SUPPORT_GEM_IDS), { minLength: 0, maxLength: 5 }),
      buffIds: fc.array(fc.constantFrom(...SPIRIT_BUFF_IDS), { minLength: 0, maxLength: 3 }),
      extraMods: fc.array(arbModLine, { minLength: 0, maxLength: 4 }),
      notes: fc.option(fc.string({ maxLength: 120 }), { nil: undefined }),
      useJewel: fc.boolean(),
      jewelId: fc.constantFrom(...JEWEL_IDS),
      useAnoint: fc.boolean(),
      anointId: fc.constantFrom(...MAIN_NOTABLE_IDS),
      useFlasks: fc.boolean(),
      useCharms: fc.boolean(),
    })
    .map((cfg) => {
      const base = createInitialPob2State();
      const init = buildInitialAllocatedNodesForClass(tree, cfg.ca.cls.id, cfg.ca.asc.id);
      const gear = structuredClone(base.gear);
      gear.body_armour.modLines = [...gear.body_armour.modLines.slice(0, 2), ...cfg.extraMods];
      const socketedJewels: Record<string, string> = {};
      if (cfg.useJewel && init.defaultJewelSocketId) {
        socketedJewels[init.defaultJewelSocketId] = cfg.jewelId;
      }
      const mainSkill = {
        id: 'sk-main-1',
        nameKo: '주력 스킬',
        activeSkillId: cfg.activeSkillId,
        gemLevel: 20,
        quality: 20,
        linkSockets: cfg.linkSockets,
        supportIds: cfg.supportIds.slice(0, cfg.linkSockets - 1),
        enabled: true,
      };
      const buffSkills = cfg.buffIds.map((bid, idx) => ({
        id: `sk-buff-${idx}`,
        nameKo: `정신력 버프 ${idx + 1}`,
        activeSkillId: bid,
        gemLevel: 20,
        quality: 0,
        linkSockets: 2 as const,
        supportIds: [] as string[],
        enabled: true,
      }));
      const state: Pob2BuildState = {
        ...base,
        buildName: cfg.buildName,
        classId: cfg.ca.cls.id,
        ascendancyId: cfg.ca.asc.id,
        level: cfg.level,
        enemyResPct: cfg.enemyResPct,
        enemyLevel: cfg.enemyLevel,
        rule10ZeroTreeCrit: cfg.rule10ZeroTreeCrit,
        rule10AllowDupSupports: cfg.rule10AllowDupSupports,
        patchMode: cfg.patchMode,
        activeWeaponSet: cfg.activeWeaponSet,
        weaponSet2: createWeaponSet2FromGear(gear),
        allocatedNodeIds: init.allocatedNodeIds,
        socketedJewels,
        gear,
        skills: [mainSkill, ...buffSkills],
        activeSkillSetupId: mainSkill.id,
        ...(cfg.notes !== undefined ? { notes: cfg.notes } : {}),
        ...(cfg.useAnoint ? { anointedNodeId: cfg.anointId } : {}),
        ...(cfg.useFlasks ? { flasks: createDefaultFlasks() } : {}),
        ...(cfg.useCharms ? { charms: createDefaultCharms(cfg.patchMode === '1.0' ? 6 : 3) } : {}),
      };
      return state;
    });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ============================================================================
// 1. Passive Tree Graph Invariants (2,000 cases)
// ============================================================================
describe('Invariant 1: Passive Tree Graph Connectivity (2,000 cases)', () => {
  it('maintains single connected component (0 orphans) across 1,000 random allocate/unallocate sequences', () => {
    const arbClassAndAsc = fc
      .constantFrom(...tree.classes)
      .chain((cls) => fc.constantFrom(...cls.ascendancies).map((asc) => ({ cls, asc })));

    fc.assert(
      fc.property(
        arbClassAndAsc,
        fc.array(
          fc.record({
            op: fc.constantFrom<'alloc_near' | 'alloc_any' | 'alloc_asc' | 'alloc_wrong_asc' | 'unalloc'>(
              'alloc_near',
              'alloc_any',
              'alloc_asc',
              'alloc_wrong_asc',
              'unalloc',
            ),
            idx: fc.nat(100000),
          }),
          { minLength: 1, maxLength: 10 },
        ),
        ({ cls, asc }, steps) => {
          const classStartId = cls.startNodeId;
          const ascStartId = asc.startNodeId;
          const nearPool = CLASS_NEAR_NODES.get(cls.id) ?? [classStartId];
          const ascPool = ASC_NODES_BY_NAME.get(asc.name) ?? [];
          const wrongAscPool = ALL_ASC_NODE_IDS.filter((id) => tree.nodes[id].asc !== asc.name);

          let allocated: string[] = [classStartId];
          if (ascStartId && tree.nodes[ascStartId]) {
            allocated.push(ascStartId);
          }

          for (const step of steps) {
            if (step.op === 'unalloc') {
              const target = allocated[step.idx % allocated.length];
              allocated = removeNodeAndPruneOrphans(tree, allocated, target, classStartId, ascStartId);
            } else {
              let targetId: string | undefined;
              if (step.op === 'alloc_near') {
                targetId = nearPool[step.idx % nearPool.length];
              } else if (step.op === 'alloc_any') {
                targetId = MAIN_NODE_IDS[step.idx % MAIN_NODE_IDS.length];
              } else if (step.op === 'alloc_asc' && ascPool.length > 0) {
                targetId = ascPool[step.idx % ascPool.length];
              } else if (step.op === 'alloc_wrong_asc' && wrongAscPool.length > 0) {
                targetId = wrongAscPool[step.idx % wrongAscPool.length];
              }
              if (targetId) {
                const path = findShortestPassivePath(
                  tree,
                  new Set(allocated),
                  targetId,
                  classStartId,
                  ascStartId,
                );
                if (path.length > 0) {
                  const merged = new Set(allocated);
                  for (const id of path) merged.add(id);
                  allocated = [...merged];
                }
              }
            }

            assertZeroOrphanNodes(tree, allocated, classStartId, ascStartId, asc.name);
            expect(allocated).toContain(classStartId);
          }
        },
      ),
      { numRuns: 1000 },
    );
  }, 30_000);

  it('never returns disconnected nodes from findShortestPassivePath even with empty seeds or null ascStart (500 cases)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...tree.classes),
        fc.constantFrom(...MAIN_NODE_IDS, ...ALL_ASC_NODE_IDS, 'nonexistent-node-id'),
        fc.boolean(),
        fc.boolean(),
        (cls, targetId, emptyAllocated, nullAscStart) => {
          const asc = cls.ascendancies[0];
          const ascStartId = nullAscStart ? null : asc.startNodeId;
          const baseSet = emptyAllocated ? new Set<string>() : new Set<string>([cls.startNodeId]);
          const path = findShortestPassivePath(tree, baseSet, targetId, cls.startNodeId, ascStartId);

          if (path.length === 0) return;

          const target = tree.nodes[targetId];
          expect(target).toBeDefined();

          // Union of baseSet + path must contain zero orphans!
          const next = [...new Set([...baseSet, ...path])];
          assertZeroOrphanNodes(
            tree,
            next,
            cls.startNodeId,
            ascStartId,
            nullAscStart ? null : asc.name,
          );
        },
      ),
      { numRuns: 500 },
    );
  }, 20_000);

  it('preserves Weapon Set passive connectivity and 24-point cap across 500 random operations', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...tree.classes),
        fc.array(
          fc.record({
            op: fc.constantFrom<'alloc' | 'unalloc'>('alloc', 'unalloc'),
            setNum: fc.constantFrom<1 | 2>(1, 2),
            idx: fc.nat(10000),
          }),
          { minLength: 1, maxLength: 12 },
        ),
        (cls, ops) => {
          const asc = cls.ascendancies[0];
          const init = buildInitialAllocatedNodesForClass(tree, cls.id, asc.id);
          const nearPool = CLASS_NEAR_NODES.get(cls.id) ?? [cls.startNodeId];
          let state: Pob2BuildState = {
            ...createInitialPob2State(),
            classId: cls.id,
            ascendancyId: asc.id,
            allocatedNodeIds: init.allocatedNodeIds,
            weaponSetNodes: { set1: [], set2: [] },
          };

          const mainSet = new Set(state.allocatedNodeIds);
          for (const op of ops) {
            if (op.op === 'alloc') {
              const target = nearPool[op.idx % nearPool.length];
              const res = allocateWeaponSetPassive(tree, state, op.setNum, target);
              state = { ...state, weaponSetNodes: res.next };
            } else {
              const cur = op.setNum === 1 ? state.weaponSetNodes!.set1 : state.weaponSetNodes!.set2;
              if (cur.length > 0) {
                const target = cur[op.idx % cur.length];
                const res = unallocateWeaponSetPassive(tree, state, op.setNum, target);
                state = { ...state, weaponSetNodes: res.next };
              }
            }

            for (const setKey of ['set1', 'set2'] as const) {
              const wsNodes = state.weaponSetNodes![setKey];
              expect(wsNodes.length).toBeLessThanOrEqual(WEAPON_SET_PASSIVE_CAP);
              expect(new Set(wsNodes).size).toBe(wsNodes.length);
              for (const id of wsNodes) {
                expect(mainSet.has(id)).toBe(false);
                const node = tree.nodes[id];
                expect(node).toBeDefined();
                expect(node.asc).toBeFalsy();
                expect(node.kind).not.toBe('jewel');
                expect(node.kind).not.toBe('start');
              }
              // Combined main + wsNodes must be a single connected main component
              const combined = [...state.allocatedNodeIds, ...wsNodes];
              assertZeroOrphanNodes(tree, combined, cls.startNodeId, asc.startNodeId, asc.name);
            }
          }
        },
      ),
      { numRuns: 500 },
    );
  }, 20_000);
});

// ============================================================================
// 2. WLP2: Codec Lossless Roundtrip + Corrupt Input Fuzz (2,500 cases)
// ============================================================================
describe('Invariant 2: WLP2 Build Share Code Lossless Roundtrip & Fuzzing (2,500 cases)', () => {
  it('round-trips arbitrary valid Pob2BuildState losslessly across 1,000 cases', () => {
    fc.assert(
      fc.property(arbValidBuildState(), (state) => {
        const code = encodePob2BuildCode(state);
        expect(code.startsWith('WLP2:')).toBe(true);
        expect(code.slice(5)).toMatch(/^[A-Za-z0-9\-_]+$/);

        const decoded = decodePob2BuildCode(code);
        expect(decoded).not.toBeNull();
        expect(decoded).toEqual(JSON.parse(JSON.stringify(state)));
        expect(isCompleteBuildState(decoded)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  }, 25_000);

  it('never crashes on 1,500 arbitrary/corrupted/truncated/partial WLP2 inputs and rejects invalid builds', () => {
    const validSample = encodePob2BuildCode(createInitialPob2State());

    const arbFuzzInput = fc.oneof(
      // Completely arbitrary Unicode strings
      fc.string({ maxLength: 400 }),
      // Arbitrary strings prefixed with WLP2:
      fc.string({ maxLength: 300 }).map((s) => `WLP2:${s}`),
      // Truncated valid code
      fc.integer({ min: 0, max: validSample.length - 1 }).map((len) => validSample.slice(0, len)),
      // Single-char mutated valid code
      fc
        .record({
          pos: fc.integer({ min: 0, max: validSample.length - 1 }),
          ch: fc.constantFrom('!', '@', '#', '=', 'A', 'z', '-', '_', '\0', '한'),
        })
        .map(({ pos, ch }) => validSample.slice(0, pos) + ch + validSample.slice(pos + 1)),
      // Valid base64url JSON WITHOUT WLP2: prefix
      fc.constant(validSample.slice(5)),
      // Partial or malformed JSON wrapped in WLP2:
      fc
        .constantFrom<unknown>(
          null,
          42,
          'hello',
          [],
          {},
          { classId: 'Sorceress', allocatedNodeIds: [] },
          { classId: 'Sorceress', allocatedNodeIds: [123, null] },
          { ...createInitialPob2State(), level: 999 },
          { ...createInitialPob2State(), level: -5 },
          { ...createInitialPob2State(), skills: [] },
          {
            ...createInitialPob2State(),
            gear: {
              ...createInitialPob2State().gear,
              weapon: { ...createInitialPob2State().gear.weapon, maxSockets: 999 },
            },
          },
          {
            ...createInitialPob2State(),
            gear: {
              ...createInitialPob2State().gear,
              weapon: { ...createInitialPob2State().gear.weapon, armour: 'not-a-number' },
            },
          },
          { __proto__: { polluted: true }, classId: 'Witch', allocatedNodeIds: [] },
        )
        .map((obj) => encodePob2BuildCode(obj as never)),
      // Invalid UTF-8 bytes encoded as WLP2:
      fc
        .uint8Array({ minLength: 2, maxLength: 64 })
        .map((bytes) => {
          let bin = '';
          for (const b of bytes) bin += String.fromCharCode(b);
          return 'WLP2:' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        }),
    );

    fc.assert(
      fc.property(arbFuzzInput, (raw) => {
        let decoded: Pob2BuildState | null = null;
        expect(() => {
          decoded = decodePob2BuildCode(raw);
        }).not.toThrow();

        if (decoded !== null) {
          // If decode returned non-null, it MUST be a complete valid build state that calculates without throwing!
          expect(isCompleteBuildState(decoded)).toBe(true);
          expect(raw.trim().startsWith('WLP2:')).toBe(true);
          const rep = calculatePob2Build(tree, gems, socketables, decoded);
          assertReportStable(rep);
        }
      }),
      { numRuns: 1500 },
    );
  }, 25_000);
});

// ============================================================================
// 3. Calculation Stability & Socket Compatibility (2,000 cases)
// ============================================================================
describe('Invariant 3: Calc Stability, 1.0 Zero-Tree-Crit & Socket Compatibility (2,000 cases)', () => {
  it('produces zero NaN/Infinity/negative life/negative pools across 1,000 adversarial gear, jewel, 2-6L & toggle combos', () => {
    const adversarialModArb = fc.constantFrom(
      '-250% increased maximum Life',
      '-5000 to maximum Life',
      '-180% increased Armour',
      '-2000 to Armour',
      '-150% increased Evasion Rating',
      '-150% increased Energy Shield',
      '-200% increased Spirit',
      '-90% to all Elemental Resistances',
      '-100% to Chaos Resistance',
      'Maximum Life is 1',
      'Chaos Resistance is doubled',
      '+200% increased Critical Hit Chance',
      '-100% increased Attack and Cast Speed',
      '-200% increased Damage',
      '50% less Damage',
      '40% more Damage',
      `+${'9'.repeat(320)} to maximum Life`,
      `${'9'.repeat(320)}% increased Damage`,
      '+50 to Spirit',
      '+500 to maximum Life',
      '+600 to Armour',
      '+600 to Evasion Rating',
      '+400 to maximum Energy Shield',
      '+120 to Runic Ward',
    );

    fc.assert(
      fc.property(
        fc.constantFrom(...tree.classes),
        fc.integer({ min: 1, max: 100 }),
        fc.integer({ min: -100, max: 150 }),
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom<2 | 3 | 4 | 5 | 6>(2, 3, 4, 5, 6),
        fc.constantFrom(...ACTIVE_SKILL_IDS),
        fc.array(fc.constantFrom(...SUPPORT_GEM_IDS), { minLength: 0, maxLength: 6 }),
        fc.array(adversarialModArb, { minLength: 0, maxLength: 6 }),
        fc.array(fc.constantFrom(...SOCKETABLE_IDS), { minLength: 0, maxLength: 4 }),
        fc.constantFrom(...TIMELOST_JEWEL_IDS, ...JEWEL_IDS),
        fc.integer({ min: -500, max: 5000 }),
        fc.integer({ min: -500, max: 5000 }),
        (
          cls,
          level,
          enemyResPct,
          rule10ZeroTreeCrit,
          rule10AllowDupSupports,
          linkSockets,
          activeSkillId,
          supportIds,
          advMods,
          runes,
          jewelId,
          gearArmour,
          gearLifeMod,
        ) => {
          const asc = cls.ascendancies[0];
          const init = buildInitialAllocatedNodesForClass(tree, cls.id, asc.id);
          const base = createInitialPob2State();
          const gear = structuredClone(base.gear);
          gear.body_armour.armour = gearArmour;
          gear.body_armour.modLines = [...advMods, `${gearLifeMod >= 0 ? '+' : ''}${gearLifeMod} to maximum Life`];
          gear.body_armour.socketedIds = runes;
          gear.helmet.socketedIds = runes;
          gear.weapon.socketedIds = runes;

          const socketedJewels: Record<string, string> = {};
          if (init.defaultJewelSocketId) {
            socketedJewels[init.defaultJewelSocketId] = jewelId;
          }

          const state: Pob2BuildState = {
            ...base,
            classId: cls.id,
            ascendancyId: asc.id,
            level,
            enemyResPct,
            rule10ZeroTreeCrit,
            rule10AllowDupSupports,
            allocatedNodeIds: init.allocatedNodeIds,
            socketedJewels,
            gear,
            skills: [
              {
                id: 'sk-main-1',
                nameKo: '주력',
                activeSkillId,
                gemLevel: 20,
                quality: 20,
                linkSockets,
                supportIds,
                enabled: true,
              },
              ...base.skills.slice(2),
            ],
            activeSkillSetupId: 'sk-main-1',
          };

          const report = calculatePob2Build(tree, gems, socketables, state);
          assertReportStable(report);

          // Breakdown parity check on sampled runs (no NaN/Infinity divergence between report & breakdown)
          if (level % 5 === 0) {
            const bd = calculatePob2Breakdown(tree, gems, socketables, state);
            expect(bd.pools.life.final).toBe(report.totalLife);
            expect(bd.pools.es.final).toBe(report.totalEs);
            expect(bd.pools.armour.final).toBe(report.totalArmour);
            expect(bd.pools.evasion.final).toBe(report.totalEvasion);
            expect(bd.ehp.overallEhp).toBe(report.overallEhp);
            expect(bd.spirit.free).toBe(report.freeSpirit);
            expect(Number.isFinite(bd.pools.life.computed)).toBe(true);
            expect(bd.pools.life.computed).toBeGreaterThanOrEqual(1);
          }

          // 1.0 zero-tree-crit toggle check: adding a tree crit node must NOT raise crit chance when ON
          // (clear socketedJewels so a Time-Lost jewel's perAllocatedNotable crit bonus doesn't confound the tree check)
          if (rule10ZeroTreeCrit && MAIN_CRIT_NODE_IDS.length > 0) {
            const critNodeId = MAIN_CRIT_NODE_IDS[level % MAIN_CRIT_NODE_IDS.length];
            if (!state.allocatedNodeIds.includes(critNodeId)) {
              const critNode = tree.nodes[critNodeId];
              const onlyIncCrit = critNode.stats.every(
                (s) => /increased.*critical.*chance/i.test(s) || !/critical|quarterstaff/i.test(s),
              );
              if (onlyIncCrit) {
                const noJewelBase = calculatePob2Build(tree, gems, socketables, {
                  ...state,
                  socketedJewels: {},
                });
                const withCrit = calculatePob2Build(tree, gems, socketables, {
                  ...state,
                  socketedJewels: {},
                  allocatedNodeIds: [...state.allocatedNodeIds, critNodeId],
                });
                assertReportStable(withCrit);
                expect(withCrit.effectiveCritChancePct).toBeLessThanOrEqual(noJewelBase.effectiveCritChancePct);
              }
            }
          }
        },
      ),
      { numRuns: 1000 },
    );
  }, 45_000);

  it('strictly enforces isSocketableCompatibleWithSlot across 1,000 random (rune, slot) pairs', () => {
    const baseState = createInitialPob2State();
    const emptyGear = structuredClone(baseState.gear);
    for (const s of Object.values(emptyGear)) {
      s.socketedIds = [];
      s.maxSockets = Math.max(1, s.maxSockets);
    }
    const cleanState: Pob2BuildState = { ...baseState, gear: emptyGear };
    const cleanReport = calculatePob2Build(tree, gems, socketables, cleanState);

    fc.assert(
      fc.property(
        fc.constantFrom(...socketables.socketables),
        fc.constantFrom(...GEAR_SLOTS),
        (item, slotId) => {
          const slot: EquippedGearSlot = {
            ...emptyGear[slotId],
            maxSockets: 1,
            socketedIds: [item.id],
          };
          const compatible = isSocketableCompatibleWithSlot(item, slot);
          const mods = getSocketableModsForGearSlot(item, slot);

          if (!compatible) {
            // Incompatible socketable MUST produce zero mods and zero effect on calculation!
            expect(mods, `incompatible ${item.id} leaked mods into ${slotId}`).toEqual([]);

            const withIncompatible: Pob2BuildState = {
              ...cleanState,
              gear: { ...emptyGear, [slotId]: slot },
            };
            const report = calculatePob2Build(tree, gems, socketables, withIncompatible);
            expect(report.socketedRuneCount).toBe(0);
            expect(report.effectiveDps).toBe(cleanReport.effectiveDps);
            expect(report.overallEhp).toBe(cleanReport.overallEhp);
            expect(report.totalSpirit).toBe(cleanReport.totalSpirit);
            expect(report.eleResPct).toBe(cleanReport.eleResPct);
          } else {
            expect(mods.length).toBeGreaterThan(0);
          }
        },
      ),
      { numRuns: 1000 },
    );
  }, 25_000);
});

// ============================================================================
// 4. 250-Char Korean/English Regex Generator Invariants (2,000 cases)
// ============================================================================
describe('Invariant 4: 250-Char Korean/English Regex Generator (2,000 cases)', () => {
  it('never exceeds 250 chars and always produces valid RegExp blocks across 1,500 random inputs', () => {
    const allIdsByMode = {
      waystone: REGEX_OPTIONS.filter((o) => o.mode === 'waystone').map((o) => o.id),
      vendor: REGEX_OPTIONS.filter((o) => o.mode === 'vendor').map((o) => o.id),
      tablet: REGEX_OPTIONS.filter((o) => o.mode === 'tablet').map((o) => o.id),
    };

    const adversarialChunk = fc.oneof(
      fc.string({ maxLength: 80 }),
      fc.constantFrom(
        '원소 저항, 카오스 저항, [미닫힘, (괄호, 끝백슬래시\\, "따옴표", *별표, +플러스, ?물음표, ||파이프',
        '불타는 지대, 최대 저항, 회복 속도 감소, 치명타, 추가 투사체, 출혈, 중독, 시간의 사슬, 원소 약화, 관통, 감전 지대, 저주, 저주 면역, 동결, 기절, 빙결, 연소, 점화, 방어력 감소, 에너지 보호막 회복 불가',
        '((((([[[[[\\',
        '"!injection" "extra"',
      ),
    );

    fc.assert(
      fc.property(
        fc.constantFrom<'waystone' | 'vendor' | 'tablet'>('waystone', 'vendor', 'tablet'),
        fc.constantFrom<'ko' | 'en'>('ko', 'en'),
        fc.array(fc.nat(50), { maxLength: 25 }),
        fc.oneof(fc.integer({ min: -50, max: 1500 }), fc.constantFrom(NaN, Infinity, -Infinity)),
        fc.oneof(fc.integer({ min: -50, max: 1500 }), fc.constantFrom(NaN, Infinity, -Infinity)),
        fc.oneof(fc.integer({ min: -50, max: 1500 }), fc.constantFrom(NaN, Infinity, -Infinity)),
        adversarialChunk,
        adversarialChunk,
        (mode, clientLang, pickIndices, minPackSize, minRarity, minWaystoneDrop, customInclude, customExclude) => {
          const pool = allIdsByMode[mode];
          const selectedIds = [...new Set(pickIndices.map((i) => pool[i % pool.length]))];
          const res = buildPoe2Regex({
            mode,
            clientLang,
            selectedIds,
            minPackSize,
            minRarity,
            minWaystoneDrop,
            customInclude,
            customExclude,
          });

          expect(res.charCount).toBe(res.regex.length);
          expect(res.regex.length).toBeLessThanOrEqual(POE2_REGEX_MAX_CHARS);
          expect(res.overLimit).toBe(false);
          assertValidPoe2Regex(res.regex);
        },
      ),
      { numRuns: 1500 },
    );
  }, 20_000);

  it('keeps buildVendorRegexFromBuild <= 250 chars and valid RegExp across 500 random build states', () => {
    fc.assert(
      fc.property(
        arbValidBuildState(),
        fc.constantFrom<'ko' | 'en'>('ko', 'en'),
        (state, lang) => {
          const report = calculatePob2Build(tree, gems, socketables, state);
          const res = buildVendorRegexFromBuild(state, report, lang);
          expect(res.charCount).toBe(res.regex.length);
          expect(res.regex.length).toBeLessThanOrEqual(POE2_REGEX_MAX_CHARS);
          assertValidPoe2Regex(res.regex);
        },
      ),
      { numRuns: 500 },
    );
  }, 25_000);
});

// ============================================================================
// 5. proposalEngine Invariants (1,500 cases)
// ============================================================================
describe('Invariant 5: proposalEngine Stale Rejection & 100% Delta Fidelity (1,500 cases)', () => {
  it('unconditionally rejects stale proposals on any fingerprint mismatch across 750 random mutations', () => {
    fc.assert(
      fc.property(
        arbValidBuildState(),
        fc.constantFrom<
          'level' | 'swap_node' | 'gear_mod' | 'patch_mode' | 'weapon_set' | 'notes' | 'anoint' | 'enemy_res'
        >('level', 'swap_node', 'gear_mod', 'patch_mode', 'weapon_set', 'notes', 'anoint', 'enemy_res'),
        (baseState, mutationKind) => {
          const notable = MAIN_NOTABLE_IDS.find((id) => id !== baseState.anointedNodeId)!;
          const sim = simulateBuildProposal(bundle, baseState, '테스트 제안', '성유 부여', [
            { kind: 'set_anoint', nodeId: notable },
          ]);
          expect(sim.ok).toBe(true);
          const proposal = sim.proposal!;

          // Mutate baseState so fingerprint changes
          const mutated = structuredClone(baseState);
          if (mutationKind === 'level') {
            mutated.level = mutated.level === 100 ? 99 : mutated.level + 1;
          } else if (mutationKind === 'swap_node') {
            const extra = MAIN_NODE_IDS.find((id) => !mutated.allocatedNodeIds.includes(id))!;
            mutated.allocatedNodeIds = [...mutated.allocatedNodeIds, extra];
          } else if (mutationKind === 'gear_mod') {
            mutated.gear.helmet.modLines = [...mutated.gear.helmet.modLines, '+15 to maximum Life'];
          } else if (mutationKind === 'patch_mode') {
            mutated.patchMode = mutated.patchMode === '1.0' ? '0.5' : '1.0';
          } else if (mutationKind === 'weapon_set') {
            mutated.activeWeaponSet = mutated.activeWeaponSet === 2 ? 1 : 2;
          } else if (mutationKind === 'notes') {
            mutated.notes = `${mutated.notes ?? ''}-edited`;
          } else if (mutationKind === 'anoint') {
            mutated.anointedNodeId = MAIN_NOTABLE_IDS.find((id) => id !== mutated.anointedNodeId && id !== notable)!;
          } else {
            mutated.enemyResPct = mutated.enemyResPct === 30 ? 40 : 30;
          }

          expect(fingerprintBuildState(mutated)).not.toBe(proposal.baseFingerprint);

          const res = applyBuildProposal(bundle, mutated, proposal);
          expect(res.ok).toBe(false);
          expect(res.stale).toBe(true);
          expect(res.nextState).toBeUndefined();

          // Even if simulatedState was stripped (localStorage hydration), stale proposals MUST still be rejected
          const { simulatedState: _sim, ...persistedProposal } = proposal;
          const resPersisted = applyBuildProposal(bundle, mutated, persistedProposal);
          expect(resPersisted.ok).toBe(false);
          expect(resPersisted.stale).toBe(true);
        },
      ),
      { numRuns: 750 },
    );
  }, 30_000);

  it('matches simulated deltas 100% with post-apply calculatePob2Build and preserves tree connectivity across 750 random op bundles', () => {
    const arbProposalOp = (state: Pob2BuildState): fc.Arbitrary<ProposalOp> => {
      const cls = tree.classes.find((c) => c.id === state.classId) ?? tree.classes[0];
      const nearNodes = CLASS_NEAR_NODES.get(cls.id) ?? [cls.startNodeId];
      const unallocCandidates = state.allocatedNodeIds.filter(
        (id) => id !== cls.startNodeId && id !== cls.ascendancies.find((a) => a.id === state.ascendancyId)?.startNodeId,
      );

      const ops: fc.Arbitrary<ProposalOp>[] = [
        fc.constantFrom(...nearNodes).map((nodeId) => ({ kind: 'allocate_node_path' as const, nodeId })),
        fc.constantFrom(...MAIN_NOTABLE_IDS).map((nodeId) => ({ kind: 'set_anoint' as const, nodeId })),
        fc.constantFrom(...POE2_UNIQUE_ITEMS).map((u) => ({
          kind: 'equip_unique' as const,
          slotId: u.slotId,
          uniqueId: u.id,
        })),
        fc.constantFrom(...POE2_ITEM_BASES).map((b) => ({
          kind: 'craft_base' as const,
          slotId: b.slotId,
          baseId: b.id,
          extraModLines: ['+80 to maximum Life', '+20% to all Elemental Resistances'],
        })),
        fc.constantFrom(...GEAR_SLOTS).map((slotId) => ({
          kind: 'update_gear_mods' as const,
          slotId,
          modLines: ['+95 to maximum Life', '+25% to all Elemental Resistances', '30% increased Damage'],
        })),
        fc.array(fc.constantFrom(...SUPPORT_GEM_IDS), { minLength: 1, maxLength: 5 }).map((supportGemIds) => ({
          kind: 'update_skill_supports' as const,
          supportGemIds,
        })),
        fc.constantFrom(...ACTIVE_SKILL_IDS).map((activeSkillId) => ({
          kind: 'add_skill_setup' as const,
          activeSkillId,
          supportGemIds: [SUPPORT_GEM_IDS[0], SUPPORT_GEM_IDS[1]],
        })),
        fc.tuple(fc.constantFrom(...state.skills.map((s) => s.id)), fc.boolean()).map(([setupId, enabled]) => ({
          kind: 'toggle_skill' as const,
          setupId,
          enabled,
        })),
        fc
          .tuple(
            fc.constantFrom(...tree.jewelSocketIds),
            fc.constantFrom(null, ...socketables.jewels.map((j) => j.id), 'nonexistent-jewel'),
          )
          .map(([socketNodeId, jewelId]) => ({
            kind: 'socket_jewel' as const,
            socketNodeId,
            jewelId,
          })),
        fc.constantFrom<ProposalOp>(
          { kind: 'update_config', patch: { resistPenaltyActs: 6, quest: { life: 20 } } },
          { kind: 'toggle_flask', flaskId: 'flask-life', enabled: true },
          { kind: 'toggle_charm', charmId: 'charm-1', enabled: true },
          { kind: 'toggle_atlas_node', nodeId: POE2_ATLAS_NODES[0].id },
          { kind: 'switch_patch_mode', mode: '1.0' },
          { kind: 'set_notes', notes: 'AI 제안 검증 메모' },
        ),
      ];

      if (unallocCandidates.length > 0) {
        ops.push(
          fc.constantFrom(...unallocCandidates).map((nodeId) => ({
            kind: 'unallocate_node' as const,
            nodeId,
          })),
        );
      }
      return fc.oneof(...ops);
    };

    fc.assert(
      fc.property(
        arbValidBuildState().chain((state) =>
          fc.tuple(fc.constant(state), fc.array(arbProposalOp(state), { minLength: 1, maxLength: 4 })),
        ),
        ([state, ops]) => {
          const sim = simulateBuildProposal(bundle, state, '랜덤 조합 제안', '검증용', ops);
          if (!sim.ok || !sim.proposal) return;

          const proposal = sim.proposal;
          const beforeReport = calculatePob2Build(tree, gems, socketables, state);
          const appliedRes = applyBuildProposal(bundle, state, proposal);
          expect(appliedRes.ok).toBe(true);
          const appliedState = appliedRes.nextState!;

          // Also verify re-apply without cached simulatedState produces identical calculation
          const { simulatedState: _sim, ...strippedProposal } = proposal;
          const reappliedRes = applyBuildProposal(bundle, state, strippedProposal);
          expect(reappliedRes.ok).toBe(true);
          const reappliedState = reappliedRes.nextState!;

          // Tree connectivity MUST remain unbroken (0 orphans) after applying proposal!
          const cls = tree.classes.find((c) => c.id === appliedState.classId) ?? tree.classes[0];
          const asc = cls.ascendancies.find((a) => a.id === appliedState.ascendancyId) ?? null;
          assertZeroOrphanNodes(
            tree,
            appliedState.allocatedNodeIds,
            cls.startNodeId,
            asc?.startNodeId ?? null,
            asc?.name ?? null,
          );
          expect(isCompleteBuildState(appliedState)).toBe(true);
          expect(isCompleteBuildState(reappliedState)).toBe(true);

          // Actual post-apply calculatePob2Build MUST match proposal.deltas 100%!
          const actualAfter = calculatePob2Build(tree, gems, socketables, appliedState);
          const reappliedAfter = calculatePob2Build(tree, gems, socketables, reappliedState);
          assertReportStable(actualAfter);
          assertReportStable(reappliedAfter);
          for (const d of proposal.deltas) {
            const actualBeforeVal = Number(beforeReport[d.key as keyof Pob2CalcReport]);
            const actualAfterVal = Number(actualAfter[d.key as keyof Pob2CalcReport]);
            const reappliedAfterVal = Number(reappliedAfter[d.key as keyof Pob2CalcReport]);
            expect(d.before, `delta.before mismatch on ${d.key}`).toBe(actualBeforeVal);
            expect(d.after, `delta.after mismatch on ${d.key}`).toBe(actualAfterVal);
            expect(reappliedAfterVal, `reapplied delta mismatch on ${d.key}`).toBe(actualAfterVal);
            expect(d.delta, `delta diff mismatch on ${d.key}`).toBe(actualAfterVal - actualBeforeVal);
          }
          // Also verify invalid/illegal ops are cleanly rejected (slot mismatch, ascendancy anoint, unknown flask/charm, other-class start)
          const badOps = simulateBuildProposal(bundle, state, '불법 제안 테스트', '', [
            { kind: 'equip_unique', slotId: 'weapon', uniqueId: 'uniq-headhunter' },
            { kind: 'toggle_flask', flaskId: 'nonexistent-flask', enabled: true },
            { kind: 'toggle_charm', charmId: 'nonexistent-charm', enabled: true },
          ]);
          expect(badOps.ok).toBe(false);
        },
      ),
      { numRuns: 750 },
    );
  }, 45_000);
});

// ============================================================================
// 6. GGG ToS 3.30.0 Boundary Invariants (Static + Runtime + 500 URL Fuzz)
// ============================================================================
describe('Invariant 6: GGG ToS 3.30.0 Boundary (Static + Runtime + 500 URL Fuzz)', () => {
  const BANNED_GAME_INPUT_RE =
    /\b(SendInput|keybd_event|mouse_event|CGEventPost|CGEventCreateKeyboardEvent|SetWindowsHookEx|ReadProcessMemory|WriteProcessMemory|OpenProcess|process_vm_readv|ptrace|task_for_pid|mach_vm_read|enigo|rdev|robotjs)\b/;
  const BANNED_CLIPBOARD_READ_RE =
    /readClipboard|read_clipboard_text|navigator\.clipboard\??\.read(?:Text)?\s*\(|arboard/;
  const BANNED_TRADE_API_RE =
    /fetchOfficialTradeApi|fetch_trade_api|fetchTradeApi|\/api\/trade2\/search/;

  function walkSourceFiles(dir: string, exts: string[]): string[] {
    const out: string[] = [];
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkSourceFiles(full, exts));
      else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
    }
    return out;
  }

  it('statically verifies src/agent, src/ai, src-tauri/cli, src-tauri/src/ai_bridge, and the PoB2 bridge contain zero banned input/clipboard-read/trade-fetch paths', () => {
    const root = process.cwd();
    const files = [
      ...walkSourceFiles(path.join(root, 'src', 'agent'), ['.ts', '.tsx']),
      ...walkSourceFiles(path.join(root, 'src', 'ai'), ['.ts', '.tsx']),
      ...walkSourceFiles(path.join(root, 'src-tauri', 'cli', 'src'), ['.rs']),
      ...walkSourceFiles(path.join(root, 'src-tauri', 'src', 'ai_bridge'), ['.rs']),
      ...walkSourceFiles(path.join(root, 'src-tauri', 'src', 'pob2_bridge'), ['.rs']),
      ...walkSourceFiles(path.join(root, 'src-tauri', 'pob2'), ['.lua']),
      path.join(root, 'src', 'services', 'pob2Bridge.ts'),
    ];
    expect(files.length).toBeGreaterThanOrEqual(26);

    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      const rel = path.relative(root, file);
      expect(src, `${rel} referenced banned game input/memory API`).not.toMatch(BANNED_GAME_INPUT_RE);
      expect(src, `${rel} referenced clipboard read API`).not.toMatch(BANNED_CLIPBOARD_READ_RE);
      expect(src, `${rel} referenced direct official trade API`).not.toMatch(BANNED_TRADE_API_RE);
    }

    // Verify no AGENT_COMMANDS or AI_TOOL_DEFS exposes banned capability
    for (const cmd of AGENT_COMMANDS) {
      expect(cmd.name).not.toMatch(/clipboard\.read|trade\.fetch|input\.|macro\.|screen\.|ocr\./i);
    }
    for (const tool of AI_TOOL_DEFS) {
      expect(tool.name).not.toMatch(/clipboard|trade_fetch|fetch_trade|input|macro|screen|ocr/i);
    }
  });

  it('blocks every disallowed/spoofed URL in isAllowedExternalUrl across 500 fuzz cases', () => {
    const ALLOWED_HOSTS = new Set([
      'auth.openai.com',
      'chatgpt.com',
      'platform.openai.com',
      'console.anthropic.com',
      'claude.ai',
      'code.claude.com',
      'docs.anthropic.com',
      'poe.game.daum.net',
      'www.pathofexile.com',
    ]);

    const arbUrl = fc.oneof(
      fc.string({ maxLength: 120 }),
      fc.constantFrom(
        'http://www.pathofexile.com/trade2',
        'javascript:alert(1)',
        'file:///etc/passwd',
        'data:text/html,<script>alert(1)</script>',
        'https://www.pathofexile.com.evil.com/trade2',
        'https://poe.game.daum.net@evil.com/trade2',
        'https://evil.com/https://www.pathofexile.com',
        'https://www.pathofexile.com/trade2/search/poe2/Standard',
        'https://poe.game.daum.net/trade2/search/poe2/Standard',
      ),
      fc
        .record({
          proto: fc.constantFrom('http:', 'https:', 'ftp:', 'javascript:'),
          host: fc.constantFrom(
            'www.pathofexile.com',
            'poe.game.daum.net',
            'evil.pathofexile.com',
            'www.pathofexile.com.attacker.io',
            '127.0.0.1',
          ),
          pathname: fc.constantFrom('/trade2/search/poe2/Standard', '/api/trade2/search/poe2/Standard', '/'),
        })
        .map(({ proto, host, pathname }) => `${proto}//${host}${pathname}`),
    );

    fc.assert(
      fc.property(arbUrl, (raw) => {
        const ok = isAllowedExternalUrl(raw);
        if (ok) {
          const parsed = new URL(raw);
          expect(parsed.protocol).toBe('https:');
          expect(ALLOWED_HOSTS.has(parsed.hostname)).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('runtime-verifies all 11 AI tools, local_coach, and wl CLI trade/clipboard commands invoke ZERO clipboard reads, ZERO trade fetches, and ZERO timers', async () => {
    const readTextSpy = vi.fn(async () => 'FORBIDDEN_CLIPBOARD_READ');
    const readSpy = vi.fn(async () => []);
    const writeTextSpy = vi.fn(async () => {});
    const fetchSpy = vi.fn(async () => {
      throw new Error('ToS violation: unexpected network fetch');
    });
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

    vi.stubGlobal('navigator', {
      clipboard: {
        readText: readTextSpy,
        read: readSpy,
        writeText: writeTextSpy,
      },
    });
    vi.stubGlobal('fetch', fetchSpy);

    const base = createInitialPob2State();
    const init = buildInitialAllocatedNodesForClass(tree, base.classId, base.ascendancyId);
    const pob2State = { ...base, allocatedNodeIds: init.allocatedNodeIds };
    const pob2Report = calculatePob2Build(tree, gems, socketables, pob2State);
    const mockStore = {
      activeView: 'ai',
      buildSubTab: 'tree',
      selectedLeague: 'Conquerors of Wraeclast',
      pob2Bundle: bundle,
      pob2State,
      pob2Report,
      commanders: [],
      tradePresets: [
        {
          id: 'tp-1',
          nameKo: '테스트 거래',
          nameEn: 'test',
          category: 'weapon',
          league: 'Conquerors of Wraeclast',
          instantBuyoutOnly: true,
          maxExaltPrice: 50,
          maxGoldFee: 10000,
          requireOpenSuffix: false,
          requireFractured: false,
          minWeightedSum: 30,
          terms: [],
        },
      ],
      deathLogs: [],
      deathAnalysis: { total: 0, classified: 0, unclassified: 0, byDamage: [], elementalCount: 0, byContent: [], byMod: [], deathsPerHour: null, findings: [] },
      parsedItem: null,
      marketRates: { league: 'Conquerors of Wraeclast', source: 'test', updatedAt: '', items: [] },
      saveRegexQuickslot: vi.fn(),
    } as unknown as AppStore;

    // 1. Execute every AI tool in AI_TOOL_DEFS
    const toolArgs: Record<string, Record<string, unknown>> = {
      get_calcs_breakdown: { section: 'all' },
      rank_passive_nodes: { metric: 'dps', limit: 3 },
      search_passive_nodes: { query: 'life', limit: 3 },
      search_gems_and_gear: { kind: 'unique', query: 'headhunter', limit: 3 },
      evaluate_all_skills: {},
      compute_trade_weights: { slotId: 'weapon', objective: 'balanced', maxExalt: 80 },
      compare_item_text: { rawText: SAMPLE_CLIPBOARD_ITEMS[0].text },
      generate_vendor_regex: { lang: 'ko' },
      search_poe2_knowledge: { topic: 'cheatsheets', query: '' },
      propose_build_changes: {
        titleKo: '테스트',
        summaryKo: '테스트',
        operations: [{ kind: 'set_notes', notes: 'ToS check' }],
      },
      render_a2ui_surface: {
        envelopes: [
          {
            protocolVersion: '1.0',
            agent_to_renderer: {
              type: 'createSurface',
              surfaceId: 'tos-check',
              components: [{ id: 'root', componentType: 'Text', properties: { text: 'ok' } }],
            },
          },
        ],
      },
    };
    for (const def of AI_TOOL_DEFS) {
      const res = executeAiTool(def.name, toolArgs[def.name] ?? {}, mockStore);
      expect(res.ok, `tool ${def.name} failed`).toBe(true);
    }

    // 2. Run local_coach across trade, death, skill, and passive intents
    for (const prompt of [
      '무기 업그레이드 거래 가중치 계산해 줘',
      '최근 사망 로그 분석해 줘',
      '서포트 젬 링크 최적화해 줘',
      '다음 패시브 포인트 DPS 효율 추천해 줘',
    ]) {
      const turn = await runAiTurn({
        store: mockStore,
        settings: DEFAULT_AI_SETTINGS,
        history: [],
        userText: prompt,
        onUpdate: () => {},
        onRegisterProposal: () => {},
      });
      expect(turn.status).toBe('done');
    }

    // 3. Execute wl CLI runtime commands for trade & clipboard
    const runtime = createAgentRuntime(() => mockStore);
    const tradeUrlReply = await runtime.handle({ command: 'trade.url', args: { preset: 'tp-1', site: 'kr' } });
    expect(tradeUrlReply.ok).toBe(true);
    const weightsReply = await runtime.handle({ command: 'build.trade.weights', args: { slot: 'weapon' } });
    expect(weightsReply.ok).toBe(true);
    const clipReply = await runtime.handle({ command: 'clipboard.copy', args: { text: '"!관통"' } });
    expect(clipReply.ok).toBe(true);

    // Runtime ToS assertions: ZERO clipboard reads, ZERO network trade fetches, ZERO background intervals
    expect(readTextSpy).not.toHaveBeenCalled();
    expect(readSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setIntervalSpy).not.toHaveBeenCalled();
    expect(writeTextSpy).toHaveBeenCalledTimes(1);
  });
});
