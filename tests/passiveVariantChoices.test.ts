import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import {
  isPassiveNodeAvailableForVariants,
  normalizePassiveVariantChoices,
  passiveVariantSelectionContext,
  selectPassiveClassAscendancy,
  setPassiveVariantChoice,
} from '../src/engine/passiveVariantChoices';
import { planPassiveAllocation, validatePassiveAllocations } from '../src/engine/buildTreeExtras';
import { prepareTreeRenderCache } from '../src/engine/passiveTreeRender';
import type { Pob2BuildState, Pob2TreeData } from '../src/types/pob2';

const tree = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'public/data/pob2/1_0/poe2-tree.json'), 'utf8'),
) as Pob2TreeData;

function masterAtArmsState(patch: Partial<Pob2BuildState> = {}): Pob2BuildState {
  return {
    ...createInitialPob2State(),
    patchMode: '1.0',
    classId: 'Duelist',
    ascendancyId: 'Master at Arms',
    allocatedNodeIds: [],
    ...patch,
  };
}

describe('official 1.0 passive variant selections', () => {
  it('exposes every official choice without silently selecting the first option', () => {
    const parents = Object.values(tree.nodes).filter((node) => node.choiceEffects?.length);
    expect(parents).toHaveLength(15);
    expect(parents.flatMap((node) => node.choiceEffects ?? [])).toHaveLength(47);

    const state = masterAtArmsState({ allocatedNodeIds: ['635'] });
    expect(passiveVariantSelectionContext(tree, state, '635')).toMatchObject({
      ascendancyName: 'Master at Arms',
      allocated: true,
      applicable: true,
      selectedEffectId: null,
      requiresSelection: true,
    });
    expect(state.variantOverrides).toBeUndefined();
  });

  it('requires explicit parent allocation and preserves the exact Master at Arms effect ID', () => {
    const empty = masterAtArmsState();
    const refused = setPassiveVariantChoice(tree, empty, '635', '19993');
    expect(refused.changed).toBe(false);
    expect(refused.errorKo).toContain('부모 패시브');
    expect(refused.nextState.allocatedNodeIds).toEqual([]);

    const allocated = masterAtArmsState({ allocatedNodeIds: ['635'] });
    const selected = setPassiveVariantChoice(tree, allocated, '635', '19993');
    expect(selected.errorKo).toBeUndefined();
    expect(selected.nextState.allocatedNodeIds).toEqual(['635']);
    expect(selected.nextState.variantOverrides).toEqual({ 635: '19993' });
    expect(passiveVariantSelectionContext(tree, selected.nextState, '635')).toMatchObject({
      selectedEffectId: '19993',
      requiresSelection: false,
    });
  });

  it('uses the four official positional slots and exact unlock effect IDs for Warband branches', () => {
    expect(tree.nodes['635'].choiceBranches).toEqual([
      { placeholderNodeId: '36093', nodesByEffectId: { 19007: '52449', 19993: '40578', 20051: '2349' } },
      { placeholderNodeId: '2714', nodesByEffectId: { 19007: '15479', 19993: '26959', 20051: '5252' } },
      { placeholderNodeId: '56149', nodesByEffectId: { 19007: '29066', 19993: '54987', 20051: '9029' } },
      { placeholderNodeId: '65349', nodesByEffectId: { 19007: '15234', 19993: '38214', 20051: '62321' } },
    ]);

    const pending = masterAtArmsState({ allocatedNodeIds: ['635'] });
    expect(isPassiveNodeAvailableForVariants(tree, pending, '36093')).toBe(true);
    expect(isPassiveNodeAvailableForVariants(tree, pending, '52449')).toBe(false);
    const redblade = { ...pending, variantOverrides: { 635: '19007' } };
    expect(isPassiveNodeAvailableForVariants(tree, redblade, '36093')).toBe(false);
    expect(isPassiveNodeAvailableForVariants(tree, redblade, '52449')).toBe(true);
    expect(isPassiveNodeAvailableForVariants(tree, redblade, '40578')).toBe(false);

    const pendingRender = prepareTreeRenderCache(tree, 'ascendancy', 'Master at Arms');
    expect(pendingRender.visibleNodeSet.has('36093')).toBe(true);
    expect(pendingRender.visibleNodeSet.has('52449')).toBe(false);
    const redbladeRender = prepareTreeRenderCache(tree, 'ascendancy', 'Master at Arms', { 635: '19007' });
    expect(redbladeRender.visibleNodeSet.has('36093')).toBe(false);
    expect(redbladeRender.visibleNodeSet.has('52449')).toBe(true);
    expect(redbladeRender.visibleNodeSet.has('40578')).toBe(false);
  });

  it('remaps allocated Warband positions when the selected style changes or clears', () => {
    const redblade = masterAtArmsState({
      allocatedNodeIds: ['635', '52449', '15479', '29066', '15234'],
      variantOverrides: { 635: '19007' },
    });
    const mutewind = setPassiveVariantChoice(tree, redblade, '635', '19993').nextState;
    expect(mutewind.allocatedNodeIds).toEqual(['635', '40578', '26959', '54987', '38214']);
    expect(mutewind.variantOverrides).toEqual({ 635: '19993' });

    const cleared = setPassiveVariantChoice(tree, mutewind, '635', null).nextState;
    expect(cleared.allocatedNodeIds).toEqual(['635', '36093', '2714', '56149', '65349']);
    expect(cleared.variantOverrides).toEqual({});
  });

  it('rejects allocation and validation of another Warband style branch', () => {
    const redblade = masterAtArmsState({
      allocatedNodeIds: ['50986', '62386', '635'],
      variantOverrides: { 635: '19007' },
    });
    const plan = planPassiveAllocation(tree, redblade, {
      scope: 'shared', targetNodeId: '40578', budget: { ordinaryPoints: 100 },
    });
    expect(plan.ok).toBe(false);
    expect(plan.errorKo).toContain('선택한 스타일');

    expect(validatePassiveAllocations(tree, {
      ...redblade,
      allocatedNodeIds: [...redblade.allocatedNodeIds, '40578'],
    })).toContainEqual(expect.objectContaining({ code: 'exclusive_choice', nodeId: '40578' }));
  });

  it('matches all released Master at Arms personalities and drops stale or cross-ascendancy choices', () => {
    expect(tree.nodes['635'].choiceEffects?.map((effect) => effect.id)).toEqual(['19007', '19993', '20051']);
    expect(tree.nodes['30726'].choiceEffects?.map((effect) => effect.id)).toEqual(['19496', '49529', '52303']);
    expect(tree.nodes['57008'].choiceEffects?.map((effect) => effect.id)).toEqual(['60964', '14514', '25284']);

    const dirty = masterAtArmsState({
      allocatedNodeIds: ['635'],
      variantOverrides: { 635: '19007', 30726: '19496', 57008: 'missing', 57141: '18940' },
    });
    expect(normalizePassiveVariantChoices(tree, dirty).variantOverrides).toEqual({ 635: '19007' });
  });

  it('selects a 1.0 ascendancy root without auto-allocating Manifold Master or a style', () => {
    const switched = selectPassiveClassAscendancy(tree, {
      ...createInitialPob2State(),
      patchMode: '1.0',
      classId: 'Sorceress',
      ascendancyId: 'Stormweaver',
      allocatedNodeIds: [],
    }, 'Duelist', 'Master at Arms');
    expect(switched.allocatedNodeIds).toEqual(['50986', '62386']);
    expect(switched.allocatedNodeIds).not.toContain('50042');
    expect(switched.variantOverrides).toEqual({});
    expect(switched.weaponSetNodes?.set3).toEqual([]);
  });

  it('preserves explicit same-ascendancy choices but drops them when changing ascendancy', () => {
    const current = masterAtArmsState({
      allocatedNodeIds: ['50986', '62386', '50042', '635'],
      weaponSetNodes: { set1: [], set2: [], set3: ['32805'] },
      variantOverrides: { 635: '19993' },
    });
    expect(selectPassiveClassAscendancy(tree, current, 'Duelist', 'Master at Arms')).toMatchObject({
      allocatedNodeIds: ['50986', '62386', '50042', '635'],
      weaponSetNodes: { set3: ['32805'] },
      variantOverrides: { 635: '19993' },
    });

    const knight = selectPassiveClassAscendancy(tree, current, 'Duelist', 'Knight');
    expect(knight.allocatedNodeIds).toEqual(['50986', '39383']);
    expect(knight.weaponSetNodes?.set3).toEqual([]);
    expect(knight.variantOverrides).toEqual({});
  });
});
