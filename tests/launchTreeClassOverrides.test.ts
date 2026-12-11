import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import launchOverrides from '../src/data/launchTreeClassOverrides.json';
import { resolveLaunchClassTree } from '../src/engine/launchTreeClassOverrides';
import type { Pob2TreeData } from '../src/types/pob2';
import launchTreeJson from '../public/data/poe2-tree-1-0.json';

interface GeneratorModule {
  buildLaunchTreeClassOverrides(
    official: unknown,
    source: { repo: string; commit: string; url: string },
  ): typeof launchOverrides;
}

const launchTree = launchTreeJson as unknown as Pob2TreeData;

describe('official launch class override generator', () => {
  it('pins all official overrides and class/ascendancy relations', () => {
    expect(launchOverrides.source.commit).toBe('73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18');
    expect(launchOverrides.counts).toEqual({
      skillOverrides: 324,
      classPairs: 223,
      ascendancyPairs: 13,
    });
    expect(launchOverrides.classes.Duelist['2455']).toBe('59974');
    expect(launchOverrides.ascendancies.Witch3b['20772']).toBe('15028');
    expect(launchOverrides.skills['59974']).toEqual({
      officialSkillId: '59974',
      officialPassiveId: 'duelist_class_start2',
      name: 'Attack Damage',
      stats: ['8% increased Attack Damage'],
    });
    const missingGraphSlots = [
      ...Object.entries(launchOverrides.classes).flatMap(([group, pairs]) =>
        Object.keys(pairs).filter((slotId) => !launchTree.nodes[slotId]).map((slotId) => `${group}:${slotId}`),
      ),
      ...Object.entries(launchOverrides.ascendancies).flatMap(([group, pairs]) =>
        Object.keys(pairs).filter((slotId) => !launchTree.nodes[slotId]).map((slotId) => `${group}:${slotId}`),
      ),
    ];
    expect(missingGraphSlots).toEqual(['Druid:19680', 'Druid:55194']);
  });

  it('preserves readable official literals and rejects dangling pair targets', async () => {
    const url = pathToFileURL(`${process.cwd()}/scripts/launch-tree-class-overrides.mjs`).href;
    const generator = (await import(url)) as GeneratorModule;
    const source = { repo: 'ggg/tree', commit: 'abc', url: 'https://example.invalid/data.json' };
    const official = {
      skillOverrides: {
        20: { id: 'duelist_attack', skill: 20, name: 'Attack Damage', stats: ['8% increased [Attack] Damage'] },
        30: { id: 'alt_lich', skill: 30, name: 'Minion Duration', stats: ['15% increased [Minion] Duration'] },
      },
      classes: [
        { name: 'Duelist', overridePairs: { 10: 20 }, ascendancies: [] },
        { name: 'Witch', overridePairs: [], ascendancies: [{ id: 'Witch3b', overridePairs: { 11: 30 } }] },
      ],
    };

    expect(generator.buildLaunchTreeClassOverrides(official, source)).toMatchObject({
      source,
      counts: { skillOverrides: 2, classPairs: 1, ascendancyPairs: 1 },
      classes: { Duelist: { 10: '20' }, Witch: {} },
      ascendancies: { Witch3b: { 11: '30' } },
      skills: {
        20: { officialSkillId: '20', officialPassiveId: 'duelist_attack', stats: ['8% increased Attack Damage'] },
        30: { officialSkillId: '30', officialPassiveId: 'alt_lich', stats: ['15% increased Minion Duration'] },
      },
    });
    expect(() => generator.buildLaunchTreeClassOverrides({
      ...official,
      classes: [{ name: 'Duelist', overridePairs: { 10: 999 }, ascendancies: [] }],
    }, source)).toThrow(/999/);
  });
});

describe('resolveLaunchClassTree', () => {
  it('shows the Duelist official node at the original graph slot without changing topology', () => {
    const base = launchTree.nodes['2455'];
    expect(base).toMatchObject({
      name: 'Projectile Damage',
      stats: ['8% increased Projectile Damage'],
      officialPassiveId: 'projectiles19',
    });

    const resolved = resolveLaunchClassTree(launchTree, 'Duelist');
    expect(resolved).not.toBe(launchTree);
    expect(resolved.nodes['2455']).toMatchObject({
      id: '2455',
      name: 'Attack Damage',
      stats: ['8% increased Attack Damage'],
      officialPassiveId: 'duelist_class_start2',
      officialSkillId: '59974',
      baseOfficialPassiveId: 'projectiles19',
      officialOverrideSource: { kind: 'class', id: 'Duelist' },
    });
    expect(resolved.nodes['2455'].adj).toEqual(base.adj);
    expect(resolved.edges).toBe(launchTree.edges);
    expect(launchTree.nodes['2455']).toBe(base);
  });

  it('applies ascendancy pairs after class pairs and identifies the official Abyssal Lich node', () => {
    const base = launchTree.nodes['20772'];
    const lich = resolveLaunchClassTree(launchTree, 'Witch', 'Lich');
    const abyssal = resolveLaunchClassTree(launchTree, 'Witch', 'Abyssal Lich');

    expect(lich.nodes['20772']).toMatchObject({ name: 'Mana', officialPassiveId: base.officialPassiveId });
    expect(abyssal.nodes['20772']).toMatchObject({
      id: '20772',
      name: 'Minion Duration',
      stats: ['15% increased Minion Duration'],
      asc: 'Abyssal Lich',
      officialAscendancyId: 'Witch3b',
      officialPassiveId: 'AscendancyAltWitch3Small3',
      officialSkillId: '15028',
      officialOverrideSource: { kind: 'ascendancy', id: 'Witch3b' },
    });
    expect(abyssal.nodes['20772'].adj).toEqual(base.adj);
  });

  it('falls back without cloning for classes and ascendancies with no applicable pairs', () => {
    expect(resolveLaunchClassTree(launchTree, 'Ranger')).toBe(launchTree);
    expect(resolveLaunchClassTree(launchTree, 'missing-class')).toBe(launchTree);
  });
});
