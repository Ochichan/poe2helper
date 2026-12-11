import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getSocketableCompatibility,
  getSocketableModsForGearSlot,
  isSocketableLimitCompatible,
  isSocketableCompatibleWithSlot,
} from '../src/engine/pob2Socketables';
import { createGearSlotFromPastedItem } from '../src/data/poe2ItemCatalog';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { executePob2BuildWithTrace } from '../src/engine/pob2Engine';
import { parsePob2XmlDetailed } from '../src/engine/pob2XmlCodec';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { EquippedGearSlot, Pob2SocketablesData } from '../src/types/pob2';

const DATA = path.resolve(process.cwd(), 'public', 'data', 'pob2', '1_0');
const socketables = JSON.parse(
  fs.readFileSync(path.join(DATA, 'poe2-socketables.json'), 'utf8'),
) as Pob2SocketablesData;
const bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-gems.json'), 'utf8')),
  socketables,
} as LoadedPob2Bundle;

function slot(patch: Partial<EquippedGearSlot>): EquippedGearSlot {
  return {
    slotId: 'weapon', slotKo: '주 무기', runeSlotKeys: [], nameKo: '검증 장비', baseType: '',
    itemLevel: 82, maxSockets: 1, socketedIds: [], modLines: [],
    ...patch,
  };
}

describe('PoE 2 1.0 socketable catalogue', () => {
  it('publishes all pinned augments with stable IDs, raw line order, and explicit calculation scope', () => {
    expect(socketables.socketables).toHaveLength(318);
    expect(new Set(socketables.socketables.map((entry) => entry.id)).size).toBe(318);
    expect(socketables.calculation?.independentVerification?.files).toHaveProperty('ModRunes.min.json');

    const gaze = socketables.socketables.find((entry) => entry.name === "Amanamu's Gaze");
    expect(gaze).toMatchObject({
      id: 'Metadata/Items/SoulCores/AmanamusGaze',
      kind: 'AbyssalEye',
      levelReq: 60,
      calculationAvailable: false,
      gates: {
        uniqueItems: true, corruptedSanctified: true, jewellery: true,
        chakraSlots: false, socketBound: false,
      },
    });
    expect(gaze?.slotRules?.find((rule) => rule.key === 'boots')?.mods).toEqual([
      '1% increased Movement Speed per 15 Spirit, up to a maximum of 40%',
      'Other Modifiers to Movement Speed except for Sprinting do not apply',
    ]);
    expect(gaze?.slotRules?.find((rule) => rule.key === 'body armour')).toMatchObject({
      itemClasses: ['Body Armour'],
      mods: ['+2 to Armour per 1 Spirit'],
    });
  });

  it('uses exact item classes and exposes special contexts without guessing them', () => {
    const gaze = socketables.socketables.find((entry) => entry.name === "Amanamu's Gaze")!;
    const body = slot({
      slotId: 'body_armour', slotKo: '갑옷', runeSlotKeys: ['body armour', 'armour'],
      itemClass: 'Body Armour',
    });
    const gloves = slot({
      slotId: 'gloves', slotKo: '장갑', runeSlotKeys: ['gloves', 'armour'], itemClass: 'Gloves',
    });
    expect(isSocketableCompatibleWithSlot(gaze, body)).toBe(true);
    expect(getSocketableModsForGearSlot(gaze, body)).toEqual(['+2 to Armour per 1 Spirit']);
    expect(isSocketableCompatibleWithSlot(gaze, gloves)).toBe(false);

    const jewellery = slot({
      slotId: 'ring_1', slotKo: '반지', runeSlotKeys: ['ring', 'jewellery'],
      itemClass: 'Ring', socketContext: 'jewellery',
    });
    expect(getSocketableCompatibility(gaze, jewellery)).toMatchObject({
      compatible: false, status: 'unverified',
    });

    const adept = socketables.socketables.find((entry) => entry.name === 'Adept Rune')!;
    const bondedStaff = slot({
      runeSlotKeys: ['staff', 'caster', 'weapon'], itemClass: 'Staff', socketContext: 'bonded',
    });
    expect(getSocketableCompatibility(adept, bondedStaff)).toMatchObject({
      compatible: false, status: 'unverified', bondedMods: ['+80 to Evasion Rating'],
    });
    expect(getSocketableCompatibility(adept, { ...bondedStaff, socketContext: 'chakra' })).toMatchObject({
      compatible: false, status: 'unverified',
    });

    const uniqueBody = { ...body, rarity: 'unique' as const };
    expect(isSocketableCompatibleWithSlot(gaze, uniqueBody)).toBe(true);
    const normalOnly = socketables.socketables.find((entry) => entry.name === 'Betrayal of Aldur')!;
    const uniqueWeapon = slot({
      itemClass: 'Wand', runeSlotKeys: ['wand', 'caster', 'weapon'], rarity: 'unique',
    });
    expect(getSocketableCompatibility(normalOnly, uniqueWeapon)).toMatchObject({
      compatible: false, status: 'incompatible', reason: 'not permitted in Unique items',
    });
  });

  it('does not conflate one-handed and two-handed socket rules', () => {
    const oneHandOnly = socketables.socketables.find((entry) => entry.name === 'Ancient Rune of Shattering')!;
    const twoHandOnly = socketables.socketables.find((entry) => entry.name === 'Ancient Rune of the Titan')!;
    const oneHandMace = slot({ itemClass: 'One Hand Mace', runeSlotKeys: ['one hand mace', 'martial weapon', 'weapon'] });
    const twoHandMace = slot({ itemClass: 'Two Hand Mace', runeSlotKeys: ['two hand mace', 'martial weapon', 'weapon'] });

    expect(isSocketableCompatibleWithSlot(oneHandOnly, oneHandMace)).toBe(true);
    expect(isSocketableCompatibleWithSlot(oneHandOnly, twoHandMace)).toBe(false);
    expect(isSocketableCompatibleWithSlot(twoHandOnly, twoHandMace)).toBe(true);
    expect(isSocketableCompatibleWithSlot(twoHandOnly, oneHandMace)).toBe(false);

    const allWeapons = socketables.socketables.find((entry) => entry.name === 'Rune of Vitality')!;
    const wand = slot({ itemClass: 'Wand', runeSlotKeys: ['wand', 'caster', 'weapon'] });
    expect(isSocketableCompatibleWithSlot(allWeapons, oneHandMace)).toBe(true);
    expect(isSocketableCompatibleWithSlot(allWeapons, twoHandMace)).toBe(true);
    expect(isSocketableCompatibleWithSlot(allWeapons, wand)).toBe(true);

    const quarterstaffOnly = socketables.socketables.find((entry) => entry.name === 'Ancient Rune of Control')!;
    const quarterstaff = slot({ itemClass: 'Warstaff', runeSlotKeys: ['quarterstaff', 'martial weapon', 'weapon'] });
    const casterStaff = slot({ itemClass: 'Staff', runeSlotKeys: ['staff', 'caster', 'weapon'] });
    expect(isSocketableCompatibleWithSlot(quarterstaffOnly, quarterstaff)).toBe(true);
    expect(isSocketableCompatibleWithSlot(quarterstaffOnly, casterStaff)).toBe(false);
  });

  it('preserves the pasted item class used by the normal gear selector', () => {
    const pasted = createGearSlotFromPastedItem(
      'weapon',
      'Item Class: Two Hand Mace\nRarity: Rare\nProof Maul\nCultist Greathammer\n--------\nItem Level: 82',
      { name: 'Proof Maul', baseType: 'Cultist Greathammer', itemLevel: 82, sockets: 1, mods: [] },
    );
    expect(pasted).toMatchObject({
      itemClass: 'Two Hand Mace', rarity: 'rare',
      runeSlotKeys: ['two hand mace', 'martial weapon', 'weapon'],
    });
    const twoHandOnly = socketables.socketables.find((entry) => entry.name === 'Ancient Rune of the Titan')!;
    const oneHandOnly = socketables.socketables.find((entry) => entry.name === 'Ancient Rune of Shattering')!;
    expect(isSocketableCompatibleWithSlot(twoHandOnly, pasted)).toBe(true);
    expect(isSocketableCompatibleWithSlot(oneHandOnly, pasted)).toBe(false);
  });

  it('resolves localized and headerless 1.0 bases through the release catalogue', () => {
    const releaseClasses = bundle.gems.releaseWeaponClasses!;
    expect(releaseClasses['cultist greathammer']).toBe('Two Hand Mace');
    expect(releaseClasses['광신자 대망치']).toBe('Two Hand Mace');

    const korean = createGearSlotFromPastedItem(
      'weapon',
      '희귀도: 희귀\n증명 대망치\n광신자 대망치\n--------\n아이템 레벨: 82',
      { name: '증명 대망치', baseType: '광신자 대망치', itemLevel: 82, sockets: 1, mods: [] },
      releaseClasses,
    );
    expect(korean).toMatchObject({
      itemClass: 'Two Hand Mace', runeSlotKeys: ['two hand mace', 'martial weapon', 'weapon'],
    });
    const quarterstaff = createGearSlotFromPastedItem(
      'weapon', 'Rarity: NORMAL\nGothic Quarterstaff',
      { name: 'Gothic Quarterstaff', baseType: 'Gothic Quarterstaff', itemLevel: 11, sockets: 1, mods: [] },
      releaseClasses,
    );
    const casterStaff = createGearSlotFromPastedItem(
      'weapon', 'Rarity: NORMAL\nAshen Staff',
      { name: 'Ashen Staff', baseType: 'Ashen Staff', itemLevel: 1, sockets: 1, mods: [] },
      releaseClasses,
    );
    expect(quarterstaff).toMatchObject({ itemClass: 'Warstaff', runeSlotKeys: ['quarterstaff', 'martial weapon', 'weapon'] });
    expect(casterStaff).toMatchObject({ itemClass: 'Staff', runeSlotKeys: ['staff', 'caster', 'weapon'] });

    const xml = [
      '<PathOfBuilding2>',
      '  <Build level="85" className="Warrior" ascendClassName="Titan"/>',
      '  <Tree activeSpec="1"><Spec title="Launch" treeVersion="1_0" nodes=""/></Tree>',
      '  <Items activeItemSet="1">',
      '    <Item id="1">Rarity: RARE\nProof Maul\nCultist Greathammer\nItem Level: 82</Item>',
      '    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>',
      '  </Items>',
      '</PathOfBuilding2>',
    ].join('\n');
    expect(parsePob2XmlDetailed(xml, bundle)?.state.gear.weapon).toMatchObject({
      baseType: 'Cultist Greathammer', itemClass: 'Two Hand Mace',
      runeSlotKeys: ['two hand mace', 'martial weapon', 'weapon'],
    });
  });

  it('does not apply source-visible socketable lines to the bounded 1.0 calculation', () => {
    const baseline = createInitialPob2State();
    baseline.patchMode = '1.0';
    for (const gear of Object.values(baseline.gear)) gear.socketedIds = [];
    const withRune = structuredClone(baseline);
    withRune.gear.body_armour.socketedIds = ['Metadata/Items/SoulCores/RuneLife'];
    withRune.gear.body_armour.maxSockets = Math.max(1, withRune.gear.body_armour.maxSockets);

    const before = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, baseline).report;
    const after = executePob2BuildWithTrace(bundle.tree, bundle.gems, bundle.socketables, withRune).report;
    expect(after.totalLife).toBe(before.totalLife);
    expect(after.calculation.limitations).toContain('jewels and socketables are outside verified 1.0 coverage');
  });

  it('enforces source limit groups across equipped sockets', () => {
    const gaze = socketables.socketables.find((entry) => entry.name === "Amanamu's Gaze")!;
    const cunning = socketables.socketables.find((entry) => entry.name === 'Carved Cunning')!;
    expect(gaze).toMatchObject({ limitId: 'AncientAugment', limitCount: 1 });
    expect(cunning).toMatchObject({ limitId: 'AncientAugment', limitCount: 1 });
    expect(isSocketableLimitCompatible(gaze, [], socketables.socketables)).toBe(true);
    expect(isSocketableLimitCompatible(gaze, [cunning.id], socketables.socketables)).toBe(false);
    expect(isSocketableLimitCompatible(gaze, [gaze.id], socketables.socketables, gaze.id)).toBe(true);
  });
});
