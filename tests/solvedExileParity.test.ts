import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State, createInitialPob2State } from '../src/data/pob2Defaults';
import {
  POE2_ATLAS_NODES,
  summarizeAtlasBonuses,
  toggleAtlasNodeWithDeps,
  tryToggleAtlasNodeWithDeps,
} from '../src/data/poe2AtlasTree';
import {
  POE2_ITEM_BASES,
  POE2_UNIQUE_ITEMS,
  applyPob2PatchModeTransition,
  craftGearSlotFromBase,
  createDefaultCharms,
  createDefaultFlasks,
  createWeaponSet2FromGear,
  equipUniqueToSlot,
  extractPoe2ItemNumbers,
  guessGearSlotFromItemText,
  legacyModeUnavailable,
  restoreGearSetSnapshot,
} from '../src/data/poe2ItemCatalog';
import { indexPassiveNodesForPalette, searchPassiveNodesForPalette } from '../src/components/CommandPalette';
import { calculatePob2Breakdown } from '../src/engine/buildCalcBreakdown';
import { describeBuildChange } from '../src/engine/buildCompareEngine';
import { detectGrantedSkillsFromGear, evaluateAllSkillSetups } from '../src/engine/buildSkillsEngine';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import {
  buildVendorRegexFromBuild,
  comparePastedItemAgainstSlot,
  computeSlotStatWeights,
} from '../src/engine/buildTradeEngine';
import {
  WEAPON_SET_PASSIVE_CAP,
  allocateWeaponSetPassive,
  getAnointRecipeForNode,
  unallocateWeaponSetPassive,
} from '../src/engine/buildTreeExtras';
import {
  buildInitialAllocatedNodesForClass,
  calculatePob2Build,
  computeTopNodePower,
  decodePob2BuildCode,
  encodePob2BuildCode,
} from '../src/engine/pob2Engine';
import { encodePob2XmlCode, exportPob2Xml, importUniversalBuildCode, parsePob2Xml } from '../src/engine/pob2XmlCodec';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};
const releaseTree = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'pob2', '1_0', 'poe2-tree.json'), 'utf8'),
) as LoadedPob2Bundle['tree'];

function makeStarterBuild(): Pob2BuildState {
  const base = createInitialPob2State();
  const init = buildInitialAllocatedNodesForClass(bundle.tree, base.classId, base.ascendancyId);
  return { ...base, allocatedNodeIds: init.allocatedNodeIds };
}

describe('gear: flasks, charms, weapon sets, crafting, uniques, and state validation', () => {
  it('applies enabled flask and charm mods to calculation and breakdown trace', () => {
    const base = makeStarterBuild();
    // Lower chaos res on ring_2 so charm's +25% Chaos Resistance visibly raises effective chaos res
    base.gear = { ...base.gear, ring_2: { ...base.gear.ring_2, modLines: [] }, helmet: { ...base.gear.helmet, modLines: [] } };
    const baseRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, base);

    const flasks = createDefaultFlasks().map((f) =>
      f.id === 'flask-life' ? { ...f, enabled: true, modLines: ['+300 to maximum Life'] } : f,
    );
    const charms = createDefaultCharms(3).map((c) =>
      c.id === 'charm-3' ? { ...c, enabled: true, modLines: ['+25% to Chaos Resistance'] } : c,
    );
    const next: Pob2BuildState = { ...base, flasks, charms };
    const nextRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, next);

    expect(nextRep.totalLife).toBeGreaterThan(baseRep.totalLife);
    expect(nextRep.chaosResPct).toBeGreaterThan(baseRep.chaosResPct);

    const breakdown = calculatePob2Breakdown(bundle.tree, bundle.gems, bundle.socketables, next);
    expect(breakdown.pools.life.flatSources.some((s) => s.category === 'flask')).toBe(true);
    expect(breakdown.resistances.chaos.sources.some((s) => s.category === 'charm')).toBe(true);
  });

  it('switches active Weapon Set I and II seamlessly in DPS and defense calculations', () => {
    const base = makeStarterBuild();
    const ws2 = createWeaponSet2FromGear(base.gear);
    ws2.weapon.modLines = [
      ...ws2.weapon.modLines,
      '+3 to Level of all Spell Skills',
      '120% increased Spell Damage',
      '25% increased Cast Speed',
    ];
    ws2.offhand = { ...ws2.offhand, energyShield: 900, modLines: ['+200 to maximum Energy Shield'] };

    const set1State: Pob2BuildState = { ...base, activeWeaponSet: 1, weaponSet2: ws2 };
    const set2State: Pob2BuildState = { ...base, activeWeaponSet: 2, weaponSet2: ws2 };

    const rep1 = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, set1State);
    const rep2 = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, set2State);

    expect(rep2.effectiveDps).toBeGreaterThan(rep1.effectiveDps);
    expect(rep2.totalEs).toBeGreaterThan(rep1.totalEs);
  });

  it('crafts items from bases, equips PoE 2 uniques, and parses raw item numbers', () => {
    const wandBase = POE2_ITEM_BASES.find((b) => b.id === 'base-attuned-wand')!;
    const crafted = craftGearSlotFromBase(wandBase, 'weapon', '테스트 마법봉', ['+4 to Level of all Spell Skills']);
    expect(crafted.nameKo).toBe('테스트 마법봉');
    expect(crafted.modLines).toContain('+4 to Level of all Spell Skills');
    expect(crafted.maxSockets).toBe(2);

    const astramentis = POE2_UNIQUE_ITEMS.find((u) => u.id === 'uniq-astramentis')!;
    const equipped = equipUniqueToSlot(astramentis, 'amulet');
    expect(equipped.nameKo).toContain('아스트라멘티스');
    expect(equipped.modLines.some((m) => m.includes('all Attributes'))).toBe(true);

    const rawText = `Item Class: Body Armours
Rarity: Rare
Test Plate
Ornate Plate
--------
Armour: 1920
Energy Shield: 310
Item Level: 83
--------
+120 to maximum Life`;
    expect(guessGearSlotFromItemText(rawText)).toBe('body_armour');
    expect(extractPoe2ItemNumbers(rawText)).toMatchObject({ armour: 1920, energyShield: 310 });
  });

  it('validates optional build fields in isCompleteBuildState and rejects out-of-range limits', () => {
    const valid = makeStarterBuild();
    expect(
      isCompleteBuildState({
        ...valid,
        patchMode: '1.0',
        activeWeaponSet: 2,
        weaponSet2: createWeaponSet2FromGear(valid.gear),
        flasks: createDefaultFlasks(),
        charms: createDefaultCharms(6),
        weaponSetNodes: { set1: ['100'], set2: ['200'] },
        anointedNodeId: '12345',
        atlasNodeIds: ['at-core-waystone-1'],
      }),
    ).toBe(true);

    expect(isCompleteBuildState({ ...valid, patchMode: '2.0' })).toBe(false);
    expect(isCompleteBuildState({ ...valid, activeWeaponSet: 3 })).toBe(false);
    expect(
      isCompleteBuildState({
        ...valid,
        weaponSetNodes: { set1: Array.from({ length: 25 }, (_, i) => String(i)), set2: [] },
      }),
    ).toBe(true);
    expect(
      isCompleteBuildState({
        ...valid,
        weaponSetNodes: { set1: Array.from({ length: 5001 }, (_, i) => String(i)), set2: [] },
      }),
    ).toBe(false);
    expect(isCompleteBuildState({ ...valid, charms: Array.from({ length: 7 }, () => createDefaultCharms(1)[0]) })).toBe(false);

    const profiled = applyPob2PatchModeTransition(applyPob2PatchModeTransition(valid, '1.0'), '0.5');
    expect(isCompleteBuildState(profiled)).toBe(true);
    const mismatchedProfile = structuredClone(profiled);
    mismatchedProfile.patchModeProfiles!['1.0']!.treeVersion = '0_5';
    expect(isCompleteBuildState(mismatchedProfile)).toBe(false);
  });
});

describe('passive tree: weapon set passives, amulet anoint, node power, and atlas tree', () => {
  it('allocates and unallocates Weapon Set I/II passive points with connectivity and 24-point cap', () => {
    const base = makeStarterBuild();
    const mainSet = new Set(base.allocatedNodeIds);
    const neighborId = base.allocatedNodeIds
      .flatMap((id) => bundle.tree.nodes[id]?.adj ?? [])
      .find((adjId) => {
        const n = bundle.tree.nodes[adjId];
        return n && !n.asc && n.kind !== 'jewel' && n.kind !== 'start' && !mainSet.has(adjId);
      });
    expect(neighborId).toBeDefined();

    const alloc = allocateWeaponSetPassive(bundle.tree, base, 1, neighborId!);
    expect(alloc.errorKo).toBeUndefined();
    expect(alloc.added).toContain(neighborId);
    expect(alloc.next.set1).toContain(neighborId);

    const withWs1: Pob2BuildState = { ...base, activeWeaponSet: 1, weaponSetNodes: alloc.next };
    const withWs2: Pob2BuildState = { ...base, activeWeaponSet: 2, weaponSetNodes: alloc.next };
    const r1 = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, withWs1);
    const r2 = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, withWs2);
    expect(r1.allocatedPassiveCount).toBe(r2.allocatedPassiveCount + alloc.added.length);

    const unalloc = unallocateWeaponSetPassive(bundle.tree, withWs1, 1, neighborId!);
    expect(unalloc.removed).toBeGreaterThanOrEqual(1);
    expect(unalloc.next.set1).not.toContain(neighborId);

    const fullCapState: Pob2BuildState = {
      ...base,
      weaponSetNodes: { set1: Array.from({ length: WEAPON_SET_PASSIVE_CAP }, (_, i) => `fake-${i}`), set2: [] },
    };
    const overCap = allocateWeaponSetPassive(bundle.tree, fullCapState, 1, neighborId!);
    expect(overCap.errorKo).toContain(String(WEAPON_SET_PASSIVE_CAP));
  });

  it('applies Amulet Anoint stats at zero passive point cost without double-counting allocated notables', () => {
    const base = makeStarterBuild();
    const allocatedSet = new Set(base.allocatedNodeIds);
    const unallocLifeNotable = Object.values(bundle.tree.nodes).find(
      (n) =>
        n.kind === 'notable' &&
        !n.asc &&
        !allocatedSet.has(n.id) &&
        n.stats.some((s) => /to maximum life|increased maximum energy shield|increased spell damage/i.test(s)),
    );
    expect(unallocLifeNotable).toBeDefined();

    const recipe = getAnointRecipeForNode(unallocLifeNotable!);
    expect(recipe).toHaveLength(3);

    const baseRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, base);
    const anointedState: Pob2BuildState = { ...base, anointedNodeId: unallocLifeNotable!.id };
    const anointedRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, anointedState);
    expect(anointedRep.allocatedPassiveCount).toBe(baseRep.allocatedPassiveCount);
    expect(
      anointedRep.totalLife !== baseRep.totalLife ||
        anointedRep.totalEs !== baseRep.totalEs ||
        anointedRep.effectiveDps !== baseRep.effectiveDps,
    ).toBe(true);

    const breakdown = calculatePob2Breakdown(bundle.tree, bundle.gems, bundle.socketables, anointedState);
    const hasAnointSource =
      breakdown.pools.life.flatSources.some((s) => s.category === 'anoint') ||
      breakdown.pools.es.incSources.some((s) => s.category === 'anoint') ||
      (breakdown.offense?.incDmgSources.some((s) => s.category === 'anoint') ?? false);
    expect(hasAnointSource).toBe(true);
  });

  it('ranks Node Power by dps, ehp, life, and es metrics', () => {
    const base = makeStarterBuild();
    for (const metric of ['dps', 'ehp', 'life', 'es'] as const) {
      const list = computeTopNodePower(bundle.tree, bundle.gems, bundle.socketables, base, 5, metric);
      expect(Array.isArray(list)).toBe(true);
      expect(list.length).toBeLessThanOrEqual(5);
    }
  });

  it('toggles sourced Atlas nodes with automatic legal-path addition and disconnected-node pruning', () => {
    const child = POE2_ATLAS_NODES.find((node) => tryToggleAtlasNodeWithDeps([], node.id).addedIds.length > 2)!;
    const added = tryToggleAtlasNodeWithDeps([], child.id).addedIds;
    const rootAdjacent = added[added.length - 1];

    const afterAdd = toggleAtlasNodeWithDeps([], child.id);
    expect(afterAdd).toEqual(expect.arrayContaining(added));
    expect(afterAdd).toContain(child.id);
    expect(summarizeAtlasBonuses(afterAdd).totalPoints).toBeGreaterThan(0);

    const afterRemoveReq = toggleAtlasNodeWithDeps(afterAdd, rootAdjacent);
    expect(afterRemoveReq).not.toContain(rootAdjacent);
    expect(afterRemoveReq).not.toContain(child.id);
  });
});

describe('skills: disabled supports, full DPS aggregation, and item-granted skills', () => {
  it('skips disabled support sockets and aggregates Full DPS across enabled setups', () => {
    const base = makeStarterBuild();
    const mainSetup = base.skills[0];
    const baseRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, base);

    const disabledOne: Pob2BuildState = {
      ...base,
      skills: base.skills.map((s) =>
        s.id === mainSetup.id ? { ...s, disabledSupportIndices: [0, 1], includeInFullDps: true, count: 2 } : s,
      ),
    };
    const reducedRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, disabledOne);
    expect(reducedRep.effectiveDps).toBeLessThan(baseRep.effectiveDps);

    const summary = evaluateAllSkillSetups(bundle.tree, bundle.gems, bundle.socketables, disabledOne);
    expect(summary.fullDpsSkillCount).toBe(1);
    expect(summary.fullDps).toBe(reducedRep.effectiveDps * 2);
  });

  it('detects item-granted skills from equipped gear mods', () => {
    const base = makeStarterBuild();
    const withGranted: Pob2BuildState = {
      ...base,
      gear: {
        ...base.gear,
        amulet: {
          ...base.gear.amulet,
          modLines: [...base.gear.amulet.modLines, 'Grants Skill: Arc'],
        },
      },
    };
    const detected = detectGrantedSkillsFromGear(withGranted, bundle.gems);
    expect(detected).toHaveLength(1);
    expect(detected[0].slotId).toBe('amulet');
    expect(detected[0].rawName).toBe('Arc');
    // Exact match resolves to Arc rather than a prefix match like Archmage
    expect(detected[0].matchedSkill?.id).toBe('ArcPlayer');
    expect(detected[0].matchedSkill?.name).toBe('Arc');

    // Partial or unknown skill text does not match longer gem names
    const withUnknown: Pob2BuildState = {
      ...base,
      gear: {
        ...base.gear,
        amulet: {
          ...base.gear.amulet,
          modLines: ['Grants Skill: Level 18 Ar', 'Grants Skill: Nonexistent Skill'],
        },
      },
    };
    const detectedUnknown = detectGrantedSkillsFromGear(withUnknown, bundle.gems);
    expect(detectedUnknown).toHaveLength(2);
    expect(detectedUnknown[0].matchedSkill).toBeNull();
    expect(detectedUnknown[1].matchedSkill).toBeNull();
  });
});

describe('trade: stat weights, trade URLs, item comparison, and vendor regex', () => {
  it('computes sorted stat weights and valid official trade URLs for a gear slot', () => {
    const base = makeStarterBuild();
    const report = computeSlotStatWeights(bundle.tree, bundle.gems, bundle.socketables, base, 'weapon', 'dps', 100);
    expect(report.weights.length).toBeGreaterThan(5);
    expect(report.weights[0].score).toBeGreaterThanOrEqual(report.weights[1].score);
    expect(report.tradeUrlKr).toContain('https://poe.kakaogames.com/trade2/search/poe2/');
    expect(report.tradeUrlGlobal).toContain('https://www.pathofexile.com/trade2/search/poe2/');
  });

  it('compares pasted item text against current slot and emits upgrade/downgrade verdict', () => {
    const base = makeStarterBuild();
    const strongWand = `Item Class: Wands
Rarity: Rare
Godly Wand
Attuned Wand
--------
Item Level: 84
--------
+6 to Level of all Spell Skills
140% increased Spell Damage
32% increased Cast Speed
60% increased Critical Hit Chance
+50% to Critical Damage Bonus`;
    const cmp = comparePastedItemAgainstSlot(bundle.tree, bundle.gems, bundle.socketables, base, strongWand, 'weapon');
    expect(cmp).not.toBeNull();
    expect(cmp!.verdict).toBe('upgrade');
    expect(cmp!.dpsDeltaPct).toBeGreaterThan(0);
    expect(cmp!.rows.length).toBeGreaterThanOrEqual(10);
  });

  it('generates <= 250 char vendor search regex from build gaps', () => {
    const base = makeStarterBuild();
    const rep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, base);
    const ko = buildVendorRegexFromBuild(base, rep, 'ko');
    const en = buildVendorRegexFromBuild(base, rep, 'en');
    expect(ko.charCount).toBeLessThanOrEqual(250);
    expect(en.charCount).toBeLessThanOrEqual(250);
    expect(ko.reasonsKo.length).toBeGreaterThan(0);
  });
});

describe('build codec and history change labels', () => {
  it('round-trips build state through PoB2 XML, zlib PoB2 share code, and WLP2 universal importer', async () => {
    const base = makeStarterBuild();
    const rich: Pob2BuildState = {
      ...base,
      notes: '1.0 보스전 메모 테스트',
      weaponSetNodes: { set1: [], set2: [] },
    };

    const xml = exportPob2Xml(rich, bundle);
    expect(xml).toContain('<PathOfBuilding2>');
    const fromXml = parsePob2Xml(xml, bundle);
    expect(fromXml).not.toBeNull();
    expect(fromXml!.classId).toBe(rich.classId);
    expect(fromXml!.level).toBe(rich.level);
    expect(fromXml!.notes).toBe('1.0 보스전 메모 테스트');
    expect(fromXml!.allocatedNodeIds.length).toBeGreaterThan(0);

    const pobCode = await encodePob2XmlCode(rich, bundle);
    const impCode = await importUniversalBuildCode(pobCode, bundle);
    expect(impCode?.format).toBe('pob2_code');
    expect(impCode?.state.classId).toBe(rich.classId);

    const impXml = await importUniversalBuildCode(xml, bundle);
    expect(impXml?.format).toBe('pob2_xml');

    const wlp2 = encodePob2BuildCode(rich);
    const impWlp2 = await importUniversalBuildCode(wlp2, bundle);
    expect(impWlp2?.format).toBe('wlp2');

    expect(await importUniversalBuildCode('not-valid-code', bundle)).toBeNull();
  });

  it('describes patch mode, weapon set, flask, charm, anoint, and atlas mutations for history', () => {
    const base = makeStarterBuild();
    expect(describeBuildChange(base, { ...base, patchMode: '1.0' })?.labelKo).toBe('패치 모드 1.0');
    expect(describeBuildChange(base, { ...base, activeWeaponSet: 2 })?.labelKo).toBe('무기 세트 2');
    expect(describeBuildChange(base, { ...base, flasks: createDefaultFlasks() })?.labelKo).toBe('플라스크 변경');
    expect(describeBuildChange(base, { ...base, charms: createDefaultCharms(3) })?.labelKo).toBe('호신부 변경');
    expect(describeBuildChange(base, { ...base, anointedNodeId: '123' })?.labelKo).toBe('성유 부여');
    expect(describeBuildChange(base, { ...base, atlasNodeIds: ['at-core-waystone-1'] })?.labelKo).toBe('아틀라스 트리 변경');
  });
});

describe('trade compare isolation, gear set restore, atlas cap, palette search, and patch mode transition', () => {
  it('does not leak equipped weapon/armour stats, spirit, or sockets onto pasted trade candidates', () => {
    const base = makeStarterBuild();
    const stackedWeapon: Pob2BuildState = {
      ...base,
      gear: {
        ...base.gear,
        weapon: {
          ...base.gear.weapon,
          physMin: 180,
          physMax: 320,
          eleMin: 90,
          eleMax: 160,
          attacksPerSec: 1.85,
          weaponCritPct: 11.5,
          armour: 420,
          evasion: 310,
          energyShield: 260,
          runicWard: 150,
          spirit: 120,
          maxSockets: 2,
          socketedIds: ['storm-rune', 'soul-core-of-azcapa'],
        },
      },
    };
    const plainListing = `Item Class: Wands
Rarity: Rare
Plain Wand
Attuned Wand
--------
Item Level: 75
--------
+10 to Intelligence`;
    const cmp = comparePastedItemAgainstSlot(
      bundle.tree,
      bundle.gems,
      bundle.socketables,
      stackedWeapon,
      plainListing,
      'weapon',
    );
    expect(cmp).not.toBeNull();
    expect(cmp!.candidate.physMin).toBe(0);
    expect(cmp!.candidate.physMax).toBe(0);
    expect(cmp!.candidate.eleMin).toBe(0);
    expect(cmp!.candidate.eleMax).toBe(0);
    expect(cmp!.candidate.attacksPerSec).toBeUndefined();
    expect(cmp!.candidate.weaponCritPct).toBeUndefined();
    expect(cmp!.candidate.armour).toBeUndefined();
    expect(cmp!.candidate.evasion).toBeUndefined();
    expect(cmp!.candidate.energyShield).toBeUndefined();
    expect(cmp!.candidate.runicWard).toBeUndefined();
    expect(cmp!.candidate.spirit).toBeUndefined();
    expect(cmp!.candidate.maxSockets).toBe(0);
    expect(cmp!.candidate.socketedIds).toEqual([]);
    const spiritRow = cmp!.rows.find((r) => r.key === 'freeSpirit');
    expect(spiritRow?.delta).toBeLessThanOrEqual(-120);
  });

  it('restoring a saved gear set resets weaponSet2, flasks, and charms omitted at save time', () => {
    const base = makeStarterBuild();
    const savedSetId = 'gset-clean';
    const withSavedAndLaterExtras: Pob2BuildState = {
      ...base,
      gearSets: [{ id: savedSetId, nameKo: '초기 세트', gear: structuredClone(base.gear) }],
      activeWeaponSet: 2,
      weaponSet2: createWeaponSet2FromGear(base.gear),
      flasks: createDefaultFlasks(),
      charms: createDefaultCharms(3),
    };
    const restored = restoreGearSetSnapshot(withSavedAndLaterExtras, savedSetId);
    expect(restored.weaponSet2).toBeUndefined();
    expect(restored.flasks).toBeUndefined();
    expect(restored.charms).toBeUndefined();
    expect(restored.activeWeaponSet).toBe(1);
    expect(restored.activeGearSetId).toBe(savedSetId);
  });

  it('preserves but rejects retired synthetic atlas IDs without inventing a source mapping', () => {
    const selected = ['at-boss-pinnacle'];
    const rejected = tryToggleAtlasNodeWithDeps(selected, 'at-boss-arbiter');
    expect(rejected.action).toBe('rejected');
    expect(rejected.changed).toBe(false);
    expect(rejected.errorKo).toContain('원본에 없는');
    expect(rejected.next).toEqual(selected);
  });

  it('searches the full passive tree in CommandPalette without stopping early after 6 hits', () => {
    const indexed = indexPassiveNodesForPalette(bundle.tree.nodes);
    const allNotables = Object.values(bundle.tree.nodes).filter(
      (n) => (n.kind === 'notable' || n.kind === 'keystone') && n.name.toLowerCase().includes('chaos'),
    );
    expect(allNotables.length).toBeGreaterThan(0);
    const lateNotable = allNotables[allNotables.length - 1];

    const exactHits = searchPassiveNodesForPalette(indexed, lateNotable.name, 8);
    expect(exactHits[0]?.node.id).toBe(lateNotable.id);

    const broadHits = searchPassiveNodesForPalette(indexed, 'chaos', 8);
    expect(broadHits.length).toBeGreaterThan(0);
    expect(broadHits.some((h) => h.node.kind === 'keystone' || h.node.kind === 'notable')).toBe(true);
    expect(broadHits[0].node.kind).not.toBe('small');
  });

  it.each([[false, true], [true, false]])('restores 0.5 estimate rules (%s, %s) after saving a preview', (crit, duplicates) => {
    const original = { ...createAppStartupPob2State(), rule10ZeroTreeCrit: crit, rule10AllowDupSupports: duplicates };
    const preview = applyPob2PatchModeTransition(original, '1.0');
    expect(preview).toMatchObject({ rule10ZeroTreeCrit: true, rule10AllowDupSupports: false });
    expect(applyPob2PatchModeTransition(preview, '0.5')).toMatchObject({ rule10ZeroTreeCrit: crit, rule10AllowDupSupports: duplicates });
    const saved = JSON.parse(JSON.stringify({ ...preview, rule10ZeroTreeCrit: false, rule10AllowDupSupports: true }));
    expect(isCompleteBuildState(saved)).toBe(true);
    const restored = applyPob2PatchModeTransition(saved, '0.5');
    expect(restored).toMatchObject({ rule10ZeroTreeCrit: crit, rule10AllowDupSupports: duplicates });
    expect(restored.patch05EstimateRules).toBeUndefined();
  });

  it('uses the startup rules when returning from a legacy preview with no saved 0.5 settings', () => {
    const preview: Pob2BuildState = { ...makeStarterBuild(), patchMode: '1.0' };
    const restored = applyPob2PatchModeTransition(preview, '0.5');
    const startup = createAppStartupPob2State();
    expect(restored.rule10ZeroTreeCrit).toBe(startup.rule10ZeroTreeCrit);
    expect(restored.rule10AllowDupSupports).toBe(startup.rule10AllowDupSupports);
  });

  it('preserves configured charms when expanding to 1.0 and reverts 1.0-only assumptions when returning to 0.5', () => {
    const base = makeStarterBuild();
    const customCharms = createDefaultCharms(3).map((c, idx) =>
      idx === 0
        ? { ...c, nameKo: '커스텀 냉기 호신부', enabled: true, modLines: ['+40% to Cold Resistance'] }
        : c,
    );
    const in05: Pob2BuildState = {
      ...base,
      patchMode: '0.5',
      charms: customCharms,
      config: {
        resistPenaltyActs: null,
        quest: { spirit: 100, life: 0, fireResPct: 0, coldResPct: 0, lightningResPct: 0 },
        conditions: null,
        customModLines: ['+50 to maximum Life'],
        enemyDamageTakenIncPct: 10,
        enemyHitDamage: 3500,
      },
    };

    const in10 = applyPob2PatchModeTransition(in05, '1.0');
    expect(in10.patchMode).toBe('1.0');
    expect(in10.charms).toHaveLength(6);
    expect(in10.charms![0].nameKo).toBe('커스텀 냉기 호신부');
    expect(in10.charms![0].enabled).toBe(true);
    expect(in10.charms![0].modLines).toEqual(['+40% to Cold Resistance']);
    expect(in10.config?.resistPenaltyActs).toBe(6);
    expect(in10.config?.quest.life).toBe(40);
    expect(in10.config?.customModLines).toEqual(['+50 to maximum Life']);
    expect(in10.config?.enemyDamageTakenIncPct).toBe(10);

    const in10WithExtraCharm: Pob2BuildState = {
      ...in10,
      charms: in10.charms!.map((c, idx) => (idx === 4 ? { ...c, enabled: true } : c)),
    };
    const backTo05 = applyPob2PatchModeTransition(in10WithExtraCharm, '0.5');
    expect(backTo05.patchMode).toBe('0.5');
    expect(backTo05.charms).toHaveLength(3);
    expect(backTo05.charms![0].nameKo).toBe('커스텀 냉기 호신부');
    expect(backTo05.charms![0].enabled).toBe(true);
    expect(backTo05.config?.resistPenaltyActs).toBeNull();
    expect(backTo05.config?.quest.life).toBe(0);
    expect(backTo05.config?.customModLines).toEqual(['+50 to maximum Life']);
  });

  it('keeps independent 0.5 and 1.0 passive ownership profiles across persistence round trips', () => {
    const legacyNodeIds = Object.keys(bundle.tree.nodes);
    expect(legacyNodeIds.filter((id) => releaseTree.nodes[id] && bundle.tree.nodes[id].name !== releaseTree.nodes[id].name)).toHaveLength(390);
    expect(legacyNodeIds.filter((id) => !releaseTree.nodes[id])).toHaveLength(128);
    expect(bundle.tree.nodes['151'].name).toBe('Accuracy');
    expect(releaseTree.nodes['151'].name).toBe('Frenzy Charge Duration');

    const charm05 = createDefaultCharms(3).map((charm, index) =>
      index === 1 ? { ...charm, enabled: true, nameKo: '0.5 전용 호신부' } : charm,
    );
    const state05: Pob2BuildState = {
      ...makeStarterBuild(),
      patchMode: '0.5',
      treeVersion: '0_5',
      allocatedNodeIds: ['151', '5005'],
      socketedJewels: { '151': 'legacy-jewel' },
      weaponSetNodes: { set1: ['151'], set2: ['5005'] },
      anointedNodeId: '151',
      treeSpecs: [{
        id: 'legacy-spec',
        nameKo: '0.5 트리',
        treeVersion: '0_5',
        allocatedNodeIds: ['151', '5005'],
        socketedJewels: { '151': 'legacy-jewel' },
        attributeNodeChoices: { '151': 'str' },
        variantOverrides: { '151': '9005' },
        jewelItems: { '151': 'Rarity: Rare\nLegacy Jewel' },
      }],
      activeTreeSpecId: 'legacy-spec',
      attributeNodeChoices: { '151': 'str' },
      variantOverrides: { '151': '9005' },
      jewelItems: { '151': 'Rarity: Rare\nLegacy Jewel' },
      charms: charm05,
    };

    const initial10 = applyPob2PatchModeTransition(state05, '1.0');
    expect(initial10).toMatchObject({
      patchMode: '1.0',
      treeVersion: '1_0',
      allocatedNodeIds: [],
      socketedJewels: {},
    });
    expect(initial10.weaponSetNodes).toBeUndefined();
    expect(initial10.treeSpecs).toBeUndefined();
    expect(initial10.attributeNodeChoices).toBeUndefined();
    expect(initial10.variantOverrides).toBeUndefined();
    expect(initial10.jewelItems).toBeUndefined();

    const charm10 = initial10.charms!.map((charm, index) =>
      index === 4 ? { ...charm, enabled: true, nameKo: '1.0 다섯째 호신부' } : charm,
    );
    const edited10: Pob2BuildState = {
      ...initial10,
      allocatedNodeIds: ['151', '1010'],
      socketedJewels: { '151': 'release-jewel' },
      weaponSetNodes: { set1: ['1010'], set2: ['151'], set3: ['3010'] },
      anointedNodeId: '1010',
      treeSpecs: [{
        id: 'release-spec',
        nameKo: '1.0 트리',
        treeVersion: '1_0',
        allocatedNodeIds: ['151', '1010'],
        socketedJewels: { '151': 'release-jewel' },
        attributeNodeChoices: { '151': 'dex' },
        variantOverrides: { '151': '9010' },
        jewelItems: { '151': 'Rarity: Rare\nRelease Jewel' },
      }],
      activeTreeSpecId: 'release-spec',
      attributeNodeChoices: { '151': 'dex' },
      variantOverrides: { '151': '9010' },
      jewelItems: { '151': 'Rarity: Rare\nRelease Jewel' },
      charms: charm10,
    };

    const restored05 = applyPob2PatchModeTransition(edited10, '0.5');
    expect(restored05).toMatchObject({
      patchMode: '0.5',
      treeVersion: '0_5',
      allocatedNodeIds: ['151', '5005'],
      socketedJewels: { '151': 'legacy-jewel' },
      weaponSetNodes: { set1: ['151'], set2: ['5005'] },
      activeTreeSpecId: 'legacy-spec',
      attributeNodeChoices: { '151': 'str' },
      variantOverrides: { '151': '9005' },
      jewelItems: { '151': 'Rarity: Rare\nLegacy Jewel' },
    });
    expect(restored05.treeSpecs?.[0]?.id).toBe('legacy-spec');
    expect(restored05.charms).toEqual(charm05);

    const persisted05 = decodePob2BuildCode(encodePob2BuildCode(restored05));
    expect(persisted05).not.toBeNull();
    expect(isCompleteBuildState(persisted05)).toBe(true);
    const restored10 = applyPob2PatchModeTransition(persisted05!, '1.0');
    expect(restored10).toMatchObject({
      patchMode: '1.0',
      treeVersion: '1_0',
      allocatedNodeIds: ['151', '1010'],
      socketedJewels: { '151': 'release-jewel' },
      weaponSetNodes: { set1: ['1010'], set2: ['151'], set3: ['3010'] },
      activeTreeSpecId: 'release-spec',
      attributeNodeChoices: { '151': 'dex' },
      variantOverrides: { '151': '9010' },
      jewelItems: { '151': 'Rarity: Rare\nRelease Jewel' },
    });
    expect(restored10.treeSpecs?.[0]?.id).toBe('release-spec');
    expect(restored10.charms).toEqual(charm10);

    let cycled = restored10;
    for (let iteration = 0; iteration < 100; iteration++) {
      const inLegacy = applyPob2PatchModeTransition(cycled, '0.5');
      cycled = applyPob2PatchModeTransition(decodePob2BuildCode(encodePob2BuildCode(inLegacy))!, '1.0');
    }
    expect(cycled.allocatedNodeIds).toEqual(['151', '1010']);
    expect(cycled.patchModeProfiles?.['0.5']?.allocatedNodeIds).toEqual(['151', '5005']);
    expect(cycled.charms).toEqual(charm10);
  });

  it('allows historical previews to return to 0.5 but blocks fresh 1.0 ownership from relabelling IDs', () => {
    const historicalPreview = applyPob2PatchModeTransition({
      ...makeStarterBuild(),
      patchMode: '0.5',
      treeVersion: '0_5',
      allocatedNodeIds: ['151'],
    }, '1.0');
    const storedHistorical = JSON.parse(JSON.stringify(historicalPreview)) as Pob2BuildState;
    expect(legacyModeUnavailable(storedHistorical)).toBe(false);
    expect(applyPob2PatchModeTransition(storedHistorical, '0.5')).toMatchObject({
      patchMode: '0.5',
      treeVersion: '0_5',
      allocatedNodeIds: ['151'],
    });

    const fresh10: Pob2BuildState = {
      ...makeStarterBuild(),
      patchMode: '1.0',
      treeVersion: '1_0',
      allocatedNodeIds: ['151'],
    };
    expect(legacyModeUnavailable(fresh10)).toBe(true);
    expect(applyPob2PatchModeTransition(fresh10, '0.5')).toBe(fresh10);
  });
});
