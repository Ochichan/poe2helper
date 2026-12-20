import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import {
  calculatePassivePointUsage,
  MANIFOLD_MASTER_CONVERTED_POINTS,
  MANIFOLD_MASTER_NODE_ID,
  normalizeWeaponSetNodes,
  passiveNodeOwner,
  passiveSetContext,
  planPassiveAllocation,
  planPassiveRespec,
  planPassiveUnallocation,
  validatePassiveAllocations,
} from '../src/engine/buildTreeExtras';
import type { Pob2BuildState, Pob2TreeData, Pob2TreeNode } from '../src/types/pob2';

function node(id: string, kind: Pob2TreeNode['kind'], adj: string[], extra: Partial<Pob2TreeNode> = {}): Pob2TreeNode {
  return { id, name: id, x: 0, y: 0, kind, stats: [], adj, group: 0, orbit: 0, orbitIndex: 0, ...extra };
}

const tree: Pob2TreeData = {
  version: 'test',
  bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0 },
  orbitRadii: [],
  groupCenters: {},
  jewelSocketIds: [],
  edges: [],
  classes: [{
    id: 'Test', name: 'Test', nameKo: '테스트', attr: '힘', startNodeId: 's',
    baseStr: 0, baseDex: 0, baseInt: 0, ascendancies: [],
  }],
  nodes: {
    s: node('s', 'start', ['a', 'b']),
    a: node('a', 'small', ['s', 'k']),
    k: node('k', 'keystone', ['a', 't']),
    b: node('b', 'small', ['s', 'c']),
    c: node('c', 'small', ['b', 't']),
    t: node('t', 'notable', ['k', 'c', 'u']),
    u: node('u', 'small', ['t']),
    image: node('image', 'small', ['b'], { isOnlyImage: true }),
  },
};

function state(patch: Partial<Pob2BuildState> = {}): Pob2BuildState {
  return {
    ...createInitialPob2State(),
    classId: 'Test',
    ascendancyId: '',
    allocatedNodeIds: ['s'],
    weaponSetNodes: { set1: [], set2: [] },
    ...patch,
  };
}

describe('shared passive allocation planner', () => {
  it('finds a legal set path around a forbidden keystone and enforces explicit budgets', () => {
    const planned = planPassiveAllocation(tree, state(), { scope: 'set1', targetNodeId: 't' });
    expect(planned.ok).toBe(true);
    expect(planned.path).toEqual(['s', 'b', 'c', 't']);
    expect(planned.next.set1).toEqual(['b', 'c', 't']);
    expect(planned.next.set1).not.toContain('k');

    const overBudget = planPassiveAllocation(tree, state(), {
      scope: 'set1', targetNodeId: 't', budget: { ordinaryPoints: 2 },
    });
    expect(overBudget.ok).toBe(false);
    expect(overBudget.errorKo).toContain('예산');
  });

  it('requires explicit opposite-set promotion and never creates duplicate ownership', () => {
    const current = state({ allocatedNodeIds: ['s'], weaponSetNodes: { set1: ['b', 'c', 't'], set2: [] } });
    const refused = planPassiveAllocation(tree, current, { scope: 'set2', targetNodeId: 't' });
    expect(refused.ok).toBe(false);
    expect(refused.errorKo).toContain('공용 승격');

    const promoted = planPassiveAllocation(tree, current, {
      scope: 'set2', targetNodeId: 't', allowSharedPromotion: true,
    });
    expect(promoted.ok).toBe(true);
    expect(promoted.promotions.map((entry) => entry.nodeId)).toEqual(['b', 'c', 't']);
    expect(promoted.next.set1).toEqual([]);
    expect(promoted.next.set2).toEqual([]);
    expect(passiveNodeOwner(promoted.nextState, 't')).toBe('shared');
    expect(validatePassiveAllocations(tree, promoted.nextState)).toEqual([]);
  });

  it('prunes both set branches when their shared bridge is removed', () => {
    const current = state({
      allocatedNodeIds: ['s', 'b'],
      weaponSetNodes: { set1: ['c', 't'], set2: ['image'] },
    });
    const plan = planPassiveUnallocation(tree, current, { scope: 'shared', targetNodeId: 'b' });
    expect(plan.ok).toBe(true);
    expect(plan.nextState.allocatedNodeIds).toEqual(['s']);
    expect(plan.next.set1).toEqual([]);
    expect(plan.next.set2).toEqual([]);
  });

  it('evaluates multi-remove and reconnecting respecs against the final graph atomically', () => {
    const current = state({ allocatedNodeIds: ['s', 'b', 'c', 't'] });
    const multiRemove = planPassiveRespec(tree, current, {
      operations: [
        { kind: 'unallocate', scope: 'shared', targetNodeId: 'b' },
        { kind: 'unallocate', scope: 'shared', targetNodeId: 'c' },
      ],
    });
    expect(multiRemove.ok).toBe(true);
    expect(multiRemove.nextState.allocatedNodeIds).toEqual(['s']);
    expect(new Set(multiRemove.removed.map((entry) => entry.nodeId))).toEqual(new Set(['b', 'c', 't']));

    const reconnect = planPassiveRespec(tree, current, {
      operations: [
        { kind: 'unallocate', scope: 'shared', targetNodeId: 'b' },
        { kind: 'allocate', scope: 'shared', targetNodeId: 't' },
      ],
    });
    expect(reconnect.ok).toBe(true);
    expect(reconnect.path).toEqual(['s', 'a', 'k', 't']);
    expect(reconnect.nextState.allocatedNodeIds).toEqual(expect.arrayContaining(['s', 'a', 'k', 't', 'c']));
    expect(reconnect.nextState.allocatedNodeIds).not.toContain('b');
  });

  it('blocks unsafe mutations without dropping imported IDs and locks set III behind Manifold Master', () => {
    const imported = state({
      allocatedNodeIds: ['s', 'unknown-shared'],
      weaponSetNodes: { set1: ['unknown-set'], set2: [], set3: ['third'] },
    });
    const preserve = planPassiveUnallocation(tree, imported, { scope: 'shared', targetNodeId: 's' });
    expect(preserve.ok).toBe(false);
    expect(preserve.errorKo).toContain('원본을 보존');
    expect(preserve.nextState).toBe(imported);
    expect(preserve.nextState.allocatedNodeIds).toContain('unknown-shared');
    expect(preserve.next.set1).toContain('unknown-set');
    expect(preserve.next.set3).toEqual(['third']);

    const unsupported = planPassiveAllocation(tree, state(), {
      scope: 'set3',
      targetNodeId: 'b',
    });
    expect(unsupported.ok).toBe(false);
    expect(unsupported.errorKo).toContain('Manifold Master');
  });

  it('counts shared + the largest weapon set, preserves set III, and never truncates imports', () => {
    const many = Array.from({ length: 30 }, (_, index) => String(index));
    expect(normalizeWeaponSetNodes({ set1: many, set2: [], set3: ['third'] })).toEqual({
      set1: many,
      set2: [],
      set3: ['third'],
    });
    const usage = calculatePassivePointUsage(tree, state({
      allocatedNodeIds: ['s', 'b'],
      weaponSetNodes: { set1: ['c', 't'], set2: ['a'], set3: ['u'] },
    }));
    expect(usage).toMatchObject({ shared: 1, set1: 2, set2: 1, set3: 1, ordinarySpent: 3 });
  });
});

const manifoldTree: Pob2TreeData = {
  ...tree,
  classes: [{ ...tree.classes[0], ascendancies: [{ id: 'Master at Arms', name: 'Master at Arms', nameKo: '마스터 앳 암즈', startNodeId: 'asc' }] }],
  nodes: {
    s: node('s', 'start', ['a']),
    asc: node('asc', 'ascStart', [MANIFOLD_MASTER_NODE_ID], { asc: 'Master at Arms' }),
    [MANIFOLD_MASTER_NODE_ID]: node(MANIFOLD_MASTER_NODE_ID, 'notable', ['asc', 'free-a', 'free-b'], { asc: 'Master at Arms' }),
    a: node('a', 'small', ['s', 'b']),
    b: node('b', 'small', ['a']),
    'free-a': node('free-a', 'notable', [MANIFOLD_MASTER_NODE_ID], { asc: 'Master at Arms', isFreeAllocate: true }),
    'free-b': node('free-b', 'notable', [MANIFOLD_MASTER_NODE_ID], { asc: 'Master at Arms', isFreeAllocate: true }),
  },
};

describe('Manifold Master weapon set III', () => {
  const manifoldState = (patch: Partial<Pob2BuildState> = {}) => state({
    ascendancyId: 'Master at Arms',
    allocatedNodeIds: ['s', 'asc', MANIFOLD_MASTER_NODE_ID],
    weaponSetNodes: { set1: [], set2: [], set3: [] },
    ...patch,
  });

  it('exposes set context and gives all three sets the confirmed +6 point conversion', () => {
    const current = manifoldState({ passivePointBudget: { source: 'manual', questPassivePoints: 24 } });
    expect(passiveSetContext(manifoldTree, current, 3)).toMatchObject({
      setNum: 3,
      scope: 'set3',
      available: true,
      freeMasteryNodeId: null,
    });
    const usage = calculatePassivePointUsage(manifoldTree, current);
    expect(usage.set1Cap).toBe(24 + MANIFOLD_MASTER_CONVERTED_POINTS);
    expect(usage.set2Cap).toBe(24 + MANIFOLD_MASTER_CONVERTED_POINTS);
    expect(usage.set3Cap).toBe(24 + MANIFOLD_MASTER_CONVERTED_POINTS);
  });

  it('allocates set III normally and limits each set to one free mastery', () => {
    const third = planPassiveAllocation(manifoldTree, manifoldState(), { scope: 'set3', targetNodeId: 'b' });
    expect(third.ok).toBe(true);
    expect(third.next.set3).toEqual(['a', 'b']);

    const firstMastery = planPassiveAllocation(manifoldTree, manifoldState(), { scope: 'set1', targetNodeId: 'free-a' });
    expect(firstMastery.ok).toBe(true);
    expect(passiveSetContext(manifoldTree, firstMastery.nextState, 1).freeMasteryNodeId).toBe('free-a');
    const secondMastery = planPassiveAllocation(manifoldTree, firstMastery.nextState, { scope: 'set1', targetNodeId: 'free-b' });
    expect(secondMastery.ok).toBe(false);
    expect(secondMastery.errorKo).toContain('1개만');
  });

  it('removing Manifold Master invalidates set III and every free mastery selection', () => {
    const current = manifoldState({
      weaponSetNodes: { set1: ['free-a'], set2: [], set3: ['a', 'b', 'free-b'] },
    });
    const removed = planPassiveUnallocation(manifoldTree, current, {
      scope: 'shared',
      targetNodeId: MANIFOLD_MASTER_NODE_ID,
    });
    expect(removed.ok).toBe(true);
    expect(removed.nextState.allocatedNodeIds).toEqual(['s', 'asc']);
    expect(removed.next).toEqual({ set1: [], set2: [], set3: [] });
  });
});

it.each(['public/data/poe2-tree.json', 'public/data/pob2/1_0/poe2-tree.json'])(
  'preserves free shared ascendancy nodes in %s', file => {
    const data: Pob2TreeData = JSON.parse(readFileSync(file, 'utf8'));
    for (const id of ['8415', '9988', '28254']) {
      const name = data.nodes[id].asc!;
      const cls = data.classes.find(c => c.ascendancies.some(a => a.id === name))!;
      const asc = cls.ascendancies.find(a => a.id === name)!;
      if (!asc.startNodeId) throw new Error('Missing ascendancy start for ' + name);
      const current = state({ classId: cls.id, ascendancyId: name, allocatedNodeIds: [cls.startNodeId, asc.startNodeId] });
      const plan = planPassiveAllocation(data, current, { scope: 'shared', targetNodeId: id });
      expect(plan.ok).toBe(true);
      expect(planPassiveAllocation(data, current, { scope: 'set1', targetNodeId: id }).ok).toBe(false);
      expect(validatePassiveAllocations(data, plan.nextState)).toEqual([]);
      const adjacent = data.nodes[cls.startNodeId].adj.find(n => data.nodes[n]?.kind === 'small')!;
      expect(planPassiveAllocation(data, plan.nextState, { scope: 'shared', targetNodeId: adjacent }).ok).toBe(true);
    }
  },
);
