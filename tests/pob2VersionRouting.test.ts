import { calculatePob2Build, encodePob2BuildCode } from '../src/engine/pob2Engine';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { calculatePob2BuildForRuntime, runtimeBundleForState } from '../src/engine/pob2RuntimeBundle';
import { activePob2XmlCalculationVersion, importUniversalBuildCode } from '../src/engine/pob2XmlCodec';
import type { LoadedPob2Bundle, Pob2CalculationVersion } from '../src/services/pob2DataLoader';
import { invalidatePobPreciseResultCache } from '../src/store/usePobPrecise';
import { createBlankWorkstationBuild, resolveBuildPreset } from '../src/engine/buildPresetEngine';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import { isEmptyGearSlot } from '../src/engine/pobItemText';
import { describePob2NodeMeanings } from '../src/engine/pob2TreeVersions';
import { officialPassivesFromBuildState } from '../src/engine/guideExport';
import { buildStateFromOfficialBuild } from '../src/engine/universalImport';
import { INITIAL_OFFICIAL_BUILD_GUIDE } from '../src/data/buildData';
import { prepareTreeRenderCache } from '../src/engine/passiveTreeRender';
import { searchPassiveTree } from '../src/engine/passiveSearch';
import launch from '../src/data/launchTreeClassOverrides.json';
import legacy from '../src/data/legacyTreeClassOverrides.json';
import { resolveClassTree, withLegacyTreeCorrections } from '../src/engine/launchTreeClassOverrides';
import { selectPassiveClassAscendancy } from '../src/engine/passiveVariantChoices';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../src/utils/pob2Ko';
import { BUILD_PRESETS } from '../src/data/buildPresets';

const DATA = path.resolve(process.cwd(), 'public', 'data');

function bundle(version: Pob2CalculationVersion): LoadedPob2Bundle {
  const dir = version === '1_0' ? path.join(DATA, 'pob2', '1_0') : DATA;
  return {
    tree: JSON.parse(fs.readFileSync(path.join(dir, 'poe2-tree.json'), 'utf8')),
    gems: JSON.parse(fs.readFileSync(path.join(dir, 'poe2-gems.json'), 'utf8')),
    socketables: JSON.parse(fs.readFileSync(path.join(dir, 'poe2-socketables.json'), 'utf8')),
  };
}

const bundle05 = bundle('0_5');
bundle05.tree = withLegacyTreeCorrections(bundle05.tree);
const bundle10 = bundle('1_0');
bundle10.tree.launchNamesKo = JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-launch-node-names-ko.json'), 'utf8'));
for (const node of Object.values(bundle10.tree.nodes)) {
  if (node.officialPassiveId) node.nameKo = bundle10.tree.launchNamesKo?.[node.officialPassiveId];
}

describe('version-routed PoB2 runtimes', () => {
  it('uses GGG 0.5.5 values while preserving PoB-only Ritualist nodes and graph connectivity', () => {
    const raw = bundle('0_5').tree;
    const { nodes } = resolveClassTree(raw, 'Huntress', 'Spirit Walker');
    expect(nodes['4367'].stats[0]).toContain('up to 3 Owl Feathers');
    expect(localizePoe2StatKo(nodes['4367'].stats[0])).toContain('최대 3개');
    expect(nodes['37778'].stats[0]).toBe('20% reduced Spirit Reservation Efficiency of Skills');
    for (const id of ['12795', '57253']) expect(nodes[id].stats).toContain('Grants 4 Passive Skill Points');
    for (const id of ['9994', '23710', '33812', '55536']) {
      // 0.5.5 GGG export used historical ascendancy start names (e.g. Master of the Elements),
      // while 1.0.1 GGG export restored the display ascendancy names (e.g. Invoker).
      expect(nodes[id].name).toBe(legacy.corrections[id as keyof typeof legacy.corrections].name);
      expect(nodes[id].asc).toBe(raw.nodes[id].asc);
      expect(nodes[id].adj).toBe(raw.nodes[id].adj);
    }
    for (const id of ['30100', '38813']) {
      expect(nodes[id]).toBe(raw.nodes[id]);
      expect(nodes[id].stats.length).toBeGreaterThan(0);
    }
  });

  it.each([bundle05, bundle10])('keeps decorative and disconnected slots out of selectable nodes in $tree.version', data => {
    const tree = data.tree;
    const visible = prepareTreeRenderCache(tree, 'main', null).visibleNodes;
    expect(visible.filter(n => n.isOnlyImage)).toEqual([]);
    for (const id of Object.keys(legacy.sockets)) {
      expect(tree.nodes[id]).toBeUndefined();
      expect(searchPassiveTree(tree, '#' + id, 'main', undefined).hint).toContain('특수 주얼');
    }
    expect(searchPassiveTree(tree, '#3663', 'main', undefined).hint).toContain('성유 전용');
    expect(searchPassiveTree(tree, '#44359', 'main', undefined).matches).toEqual([]);
  });

  it.each([bundle05, bundle10])('renders the Infernalist start and finds the Witch chaos passives in $tree.version', data => {
    const state = { ...createBlankWorkstationBuild(data.tree, 'Witch'), ascendancyId: 'Infernalist' };
    const tree = runtimeBundleForState({ '0_5': bundle05, '1_0': bundle10 }, state)!.tree;
    const rendered = prepareTreeRenderCache(tree, 'main', state.ascendancyId);
    const node = rendered.visibleNodes.find(n => n.id === '3823')!;
    expect(localizePoe2NodeNameKo(node)).toBe('망자의 힘');
    expect(node.stats).toEqual(['Minions deal 20% increased Damage', 'Minions have 4% increased Attack and Cast Speed']);
    expect(node.stats.map(localizePoe2StatKo)).toEqual(['소환수 피해 20% 증가', '소환수 공격 및 시전 속도 4% 증가']);
    expect(tree.nodes['51335'].stats[0]).toBe(data === bundle10
      ? 'Gain 5% of Damage as Extra Physical Damage' : '20% increased Critical Hit Chance for Spells');
    const results = searchPassiveTree(tree, '카오스 피해', 'main', state.ascendancyId);
    expect(results.matches.map(n => n.id)).toEqual(expect.arrayContaining(['45522', '55909', '64046']));
    expect(localizePoe2NodeNameKo(tree.nodes['64046'])).toBe('엔트로피');
  });

  it.each([bundle05, bundle10])('uses class-specific IDs when a guide is opened from another build in $tree.version', data => {
    const state = { ...createBlankWorkstationBuild(data.tree, 'Witch'), ascendancyId: 'Infernalist', allocatedNodeIds: ['3823'] };
    const exported = officialPassivesFromBuildState(state, data);
    expect(exported.passives).toEqual(['minion_offence_witch4']);
    const imported = buildStateFromOfficialBuild({
      ...INITIAL_OFFICIAL_BUILD_GUIDE, class: 'Witch', ascendancy: 'Witch1', passives: exported.passives,
    }, data);
    expect(imported.state.allocatedNodeIds).toContain('3823');
    expect(describePob2NodeMeanings(['3823'], '1_0', bundle10, bundle05, 'Infernalist')).toContain('망자의 힘');
  });

  it.each([[bundle05, legacy], [bundle10, launch]] as const)(
    'applies every mapped class and ascendancy slot without moving graph nodes in $0.tree.version', (data, overrides) => {
      const skills: Record<string, { name: string; stats: string[]; officialPassiveId: string }> = overrides.skills;
      const classes: Record<string, Record<string, string>> = overrides.classes;
      const covered = new Set<string>();
      const missing = new Set<string>();
      for (const cls of data.tree.classes) {
        for (const asc of [null, ...cls.ascendancies]) {
          const state = { ...createBlankWorkstationBuild(data.tree, cls.id), ascendancyId: asc?.id ?? '' };
          const bundles = { '0_5': bundle05, '1_0': bundle10 };
          const runtime = runtimeBundleForState(bundles, state)!;
          expect(runtimeBundleForState(bundles, state)).toBe(runtime);
          expect(runtime.tree.edges).toBe(data.tree.edges);
          const pairs = { ...classes[cls.name], ...(asc?.name === 'Abyssal Lich' ? overrides.ascendancies.Witch3b : {}) };
          for (const [slot, target] of Object.entries(pairs)) {
            const base = data.tree.nodes[slot];
            if (!base) { missing.add(cls.name + ':' + slot); continue; }
            const node = runtime.tree.nodes[slot];
            const expected = skills[target];
            expect(node).toMatchObject({
              id: slot, x: base.x, y: base.y, adj: base.adj, officialSkillId: target,
              name: expected.name, stats: expected.stats, officialPassiveId: expected.officialPassiveId,
              nameKo: bundle10.tree.launchNamesKo![expected.officialPassiveId],
            });
            covered.add(slot + ':' + target);
          }
        }
      }
      expect([...missing]).toEqual(['Druid:19680', 'Druid:55194']);
      expect(covered.size).toBe(overrides.counts.classPairs + overrides.counts.ascendancyPairs - missing.size);
    },
  );

  it.each([bundle05, bundle10])('switches classes and compares the same slot without leaking overrides in $tree.version', data => {
    const witch = createBlankWorkstationBuild(data.tree, 'Witch');
    const sorc = createBlankWorkstationBuild(data.tree, 'Sorceress');
    const tree = resolveClassTree(data.tree, 'Witch', 'Infernalist');
    expect(resolveClassTree(tree, 'Sorceress')).toBe(data.tree);
    expect(data.tree.nodes['3823'].name).toBe('Elemental Force');
    const resistance = (state: typeof witch, allocated: boolean) => calculatePob2Build(tree, data.gems, data.socketables, {
      ...state, allocatedNodeIds: allocated ? [...state.allocatedNodeIds, '3823'] : state.allocatedNodeIds,
    }).eleResPct;
    expect(resistance(witch, true) - resistance(witch, false)).toBe(0);
    expect(resistance(sorc, true) - resistance(sorc, false)).toBe(3);
    const abyssal = selectPassiveClassAscendancy(tree, witch, 'Witch', 'Abyssal Lich');
    expect(abyssal.allocatedNodeIds).toContain('23710');
    const alt = resolveClassTree(tree, 'Witch', abyssal.ascendancyId);
    expect(alt.nodes['23710'].asc).toBe('Abyssal Lich');
    expect(alt.nodes['28431'].asc).toBe('Abyssal Lich');
    expect(resolveClassTree(alt, 'Witch', 'Lich').nodes['20772'].name).toBe('Mana');
  });

  it('opens each release preset with the tree that supplied its allocated node IDs', () => {
    for (const preset of BUILD_PRESETS) {
      const resolved = resolveBuildPreset(bundle10.tree, preset);
      expect(resolved.classFound).toBe(true);
      const runtime = runtimeBundleForState({ '0_5': bundle05, '1_0': bundle10 }, resolved.state)!;
      expect(runtime.tree).toBe(resolveClassTree(bundle10.tree, preset.classId, preset.ascendancyId));
      expect(runtime.gems).toBe(bundle10.gems);
      expect(resolved.missingPassives).toEqual([]);
      expect(resolved.missingAscendancy).toEqual([]);
    }
  });

  it.each([bundle05, bundle10])('starts a blank vault entry on its class root, without the example equipment or linked gems', (data) => {
    for (const cls of data.tree.classes) {
      const state = createBlankWorkstationBuild(data.tree, cls.id);
      expect(isCompleteBuildState(state)).toBe(true);
      expect(state.allocatedNodeIds).toEqual([cls.startNodeId]);
      expect(state.activeSkillSetupId).toBe(state.skills[0].id);
      expect(state.skills[0].activeSkillId).toBe('');
      expect(Object.values(state.gear).every(isEmptyGearSlot)).toBe(true);
      expect(state.level).toBe(1);
      const runtime = runtimeBundleForState({ '0_5': bundle05, '1_0': bundle10 }, state)!;
      expect(runtime.tree).toBe(resolveClassTree(data.tree, cls.id));
      expect(runtime.socketables).toBe(data.socketables);
    }
  });
  it('calculates saved and comparison states only with their own runtime version', () => {
    const state05 = createInitialPob2State();
    const state10 = { ...state05, patchMode: '1.0' as const, treeVersion: '1_0' };
    const runtimes = { '0_5': bundle05, '1_0': bundle10 };

    expect(runtimeBundleForState(runtimes, state05)).toBe(bundle05);
    expect(runtimeBundleForState(runtimes, state10)).toBe(bundle10);
    expect(calculatePob2BuildForRuntime(runtimes, state05)?.calculation.completeDpsAvailable).toBe(true);
    expect(calculatePob2BuildForRuntime(runtimes, state10)?.calculation.completeDpsAvailable).toBe(false);
    expect(calculatePob2BuildForRuntime({ '0_5': bundle05 }, state10)).toBeNull();
  });

  it('uses the active XML spec version before normalizing launch classes and gems', async () => {
    const xml = [
      '<PathOfBuilding2>',
      '  <Build level="70" className="Duelist" ascendClassName="Knight"/>',
      '  <Tree activeSpec="2">',
      '    <Spec title="old" treeVersion="0_5" nodes=""/>',
      '    <Spec title="launch" treeVersion="1_0" nodes=""/>',
      '  </Tree>',
      '  <Skills activeSkillSet="1"><SkillSet id="1">',
      '    <Skill><Gem nameSpec="Anchor Drop" skillId="AnchorDropPlayer" level="20" quality="0" enabled="true"/></Skill>',
      '  </SkillSet></Skills>',
      '</PathOfBuilding2>',
    ].join('\n');
    const resolve = vi.fn(async (version: Pob2CalculationVersion) => version === '1_0' ? bundle10 : bundle05);

    expect(activePob2XmlCalculationVersion(xml)).toBe('1_0');
    const imported = await importUniversalBuildCode(xml, bundle05, resolve);
    expect(resolve).toHaveBeenCalledWith('1_0');
    expect(imported?.state).toMatchObject({
      treeVersion: '1_0',
      patchMode: '1.0',
      classId: 'Duelist',
      ascendancyId: 'Knight',
    });
    expect(imported?.state.skills[0]).toMatchObject({ activeSkillId: 'AnchorDropPlayer', nameKo: '닻 낙하' });
  });

  it('resolves a release share code using its own tree while viewing 0.5', async () => {
    const state = { ...createInitialPob2State(), patchMode: '1.0' as const, treeVersion: '1_0',
      classId: 'Duelist', ascendancyId: 'Master at Arms', allocatedNodeIds: ['62386', '635', '36093'],
      variantOverrides: { '635': '19007' },
    };
    const resolve = vi.fn(async () => bundle10);
    const imported = await importUniversalBuildCode(encodePob2BuildCode(state), bundle05, resolve);
    expect(resolve).toHaveBeenCalledWith('1_0');
    expect(imported?.state.variantOverrides).toEqual({ '635': '19007' });
    expect(imported?.state.allocatedNodeIds).toContain('52449');
  });

  it('drops the precise result fingerprint when a runtime becomes unavailable', () => {
    const cache = { current: 'same-build-fingerprint' as string | null };
    invalidatePobPreciseResultCache(cache);
    expect(cache.current).toBeNull();
  });
});
