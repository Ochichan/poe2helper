import { describe, expect, it } from 'vitest';
import {
  classifyWeaponApplicability,
  nativeBaseMatchesFamily,
  releasedEquipmentFamilies,
} from '../scripts/audit-pob2-release-coverage.mjs';

const base = (itemClass: string, tags: string[], releaseState = 'released') => ({
  item_class: itemClass,
  tags,
  release_state: releaseState,
});

const families = releasedEquipmentFamilies({
  oneAxe: base('One Hand Axe', ['weapon']),
  twoAxe: base('Two Hand Axe', ['weapon']),
  casterStaff: base('Staff', ['weapon']),
  warstaff: base('Warstaff', ['weapon']),
  buckler: base('Buckler', ['shield']),
  crest: base('CrestShield', ['shield']),
  targe: base('Targe', ['shield']),
  tower: base('TowerShield', ['shield']),
  focus: base('Focus', ['focus']),
  quiver: base('Quiver', ['quiver']),
  unreleasedSword: base('One Hand Sword', ['weapon'], 'unreleased'),
});

describe('PoB2 release coverage weapon audit', () => {
  it('keeps handedness, caster Staff, Warstaff, shield families, off-hands and Unarmed distinct', () => {
    expect(families.map((family) => family.name)).toEqual([
      'Buckler', 'CrestShield', 'Focus', 'One Hand Axe', 'Quiver', 'Staff',
      'Targe', 'TowerShield', 'Two Hand Axe', 'Unarmed', 'Warstaff',
    ]);
    expect(families.find((family) => family.name === 'Staff')).toMatchObject({ sampleAvailable: true, nativeSampleType: 'Staff' });
    expect(families.find((family) => family.name === 'Warstaff')).toMatchObject({ nativeSampleSource: 'Bases/staff.json' });
  });

  it('requires exact released names plus native subtype/tags for Warstaff and shield families', () => {
    expect(nativeBaseMatchesFamily('Gothic Quarterstaff', {
      type: 'Staff', subType: 'Warstaff', tags: { warstaff: true },
    }, 'Warstaff', new Set(['Gothic Quarterstaff']))).toBe(true);
    expect(nativeBaseMatchesFamily('Gothic Quarterstaff', {
      type: 'Staff', tags: { staff: true },
    }, 'Staff', new Set(['Gothic Quarterstaff']))).toBe(true);
    expect(nativeBaseMatchesFamily('Gothic Quarterstaff', {
      type: 'Staff', subType: 'Warstaff', tags: { warstaff: true },
    }, 'Staff', new Set(['Gothic Quarterstaff']))).toBe(false);
    expect(nativeBaseMatchesFamily('Aegis Buckler', {
      type: 'Shield', tags: { shield: true, buckler: true },
    }, 'Buckler', new Set(['Aegis Buckler']))).toBe(true);
    expect(nativeBaseMatchesFamily('Aegis Buckler', {
      type: 'Shield', tags: { shield: true, buckler: true },
    }, 'CrestShield', new Set(['Aegis Buckler']))).toBe(false);
    expect(nativeBaseMatchesFamily('Approximate Name', {
      type: 'Shield', tags: { shield: true, buckler: true },
    }, 'Buckler', new Set(['Aegis Buckler']))).toBe(false);
  });

  it('uses exact raw release restrictions and never collapses one/two hand or Staff/Warstaff', () => {
    const result = classifyWeaponApplicability({
      releaseSkill: { active_skill: { weapon_restrictions: ['One Hand Axe', 'Warstaff'] } },
      families,
    });
    expect(result.mode).toBe('release_weapon_restrictions');
    expect(result.valid).toEqual(['One Hand Axe', 'Warstaff']);
    expect(result.invalid).toEqual(expect.arrayContaining(['Two Hand Axe', 'Staff', 'Unarmed']));
    expect(result.unresolved).toEqual(expect.arrayContaining(['Buckler', 'Focus', 'Quiver']));
  });

  it('does not treat missing restrictions, contextual effects, supports, or unknown restriction tokens as all-family fits', () => {
    expect(classifyWeaponApplicability({ releaseSkill: { active_skill: {} }, families })).toMatchObject({
      mode: 'missing_release_weapon_restrictions', valid: [], invalid: [],
      unresolved: families.map((family) => family.name),
    });
    expect(classifyWeaponApplicability({ releaseSkill: {}, families, contextual: true })).toMatchObject({
      mode: 'additional_effect_requires_parent', valid: [], invalid: [],
    });
    expect(classifyWeaponApplicability({ releaseSkill: {}, families, support: true })).toMatchObject({
      mode: 'support_requires_active_skill', valid: [], invalid: [],
    });
    const thrown = classifyWeaponApplicability({
      releaseSkill: { active_skill: { weapon_restrictions: ['Thrown One Hand Axe'] } },
      families,
    });
    expect(thrown.valid).toEqual([]);
    expect(thrown.invalid).toEqual([]);
    expect(thrown.unresolved).toEqual(families.map((family) => family.name));
    expect(thrown.unmatchedRestrictions).toEqual(['Thrown One Hand Axe']);
  });

  it('treats an explicit empty raw restriction list as unrestricted only for weapon/unarmed states, not off-hand pairing', () => {
    const result = classifyWeaponApplicability({
      releaseSkill: { active_skill: { weapon_restrictions: [] } },
      families,
    });
    expect(result.mode).toBe('release_explicit_unrestricted');
    expect(result.valid).toEqual(expect.arrayContaining(['One Hand Axe', 'Two Hand Axe', 'Staff', 'Warstaff', 'Unarmed']));
    expect(result.valid).not.toContain('Focus');
    expect(result.unresolved).toEqual(expect.arrayContaining(['Buckler', 'CrestShield', 'Focus', 'Quiver', 'Targe', 'TowerShield']));
  });
});
