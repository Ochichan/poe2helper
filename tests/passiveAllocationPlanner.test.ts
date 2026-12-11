import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import {
  calculatePassivePointUsage,
  normalizeWeaponSetNodes,
  passiveNodeOwner,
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

  it('blocks unsupported mutations without dropping imported IDs and rejects set III at runtime', () => {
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
      scope: 'set3' as never,
      targetNodeId: 'b',
    });
    expect(unsupported.ok).toBe(false);
    expect(unsupported.errorKo).toContain('지원하지 않는');
  });

  it('counts shared + max(set I, set II), preserves set III, and never truncates imports', () => {
    const many = Array.from({ length: 30 }, (_, index) => String(index));
    expect(normalizeWeaponSetNodes({ set1: many, set2: [], set3: ['third'] })).toEqual({
      set1: many,
      set2: [],
      set3: ['third'],
    });
    const usage = calculatePassivePointUsage(tree, state({
      allocatedNodeIds: ['s', 'b'],
      weaponSetNodes: { set1: ['c', 't'], set2: ['a'] },
    }));
    expect(usage).toMatchObject({ shared: 1, set1: 2, set2: 1, ordinarySpent: 3 });
  });
});
