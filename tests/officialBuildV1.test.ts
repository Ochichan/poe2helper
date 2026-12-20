import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseOfficialBuildJson, serializeOfficialBuildJson } from '../src/engine/buildCalcEngine';

const titanRaw = readFileSync('tests/fixtures/official-build/titan-warrior.build', 'utf8');

describe('official GGG .build v1', () => {
  it('reads a Windows UTF-8 BOM and CRLF through the desktop text parser', () => {
    const raw = '\uFEFF' + titanRaw.replace(/\r?\n/g, '\r\n');
    const parsed = parseOfficialBuildJson(raw);
    expect(parsed).not.toBeNull();
    expect(JSON.parse(serializeOfficialBuildJson(parsed!))).toEqual(JSON.parse(titanRaw));
  });

  it('round-trips the published Titan Warrior example without changing official fields', () => {
    const source = JSON.parse(titanRaw);
    const parsed = parseOfficialBuildJson(titanRaw);
    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({
      name: 'Titan Warrior', author: 'Grinding Gear Games', ascendancy: 'Warrior1',
      passives: source.passives, skills: source.skills, inventory_slots: source.inventory_slots,
    });

    const output = JSON.parse(serializeOfficialBuildJson(parsed!));
    expect(output).toEqual(source);
    expect(output.passives).toHaveLength(34);
    expect(output.skills).toHaveLength(4);
    expect(output.inventory_slots).toHaveLength(9);
  });

  it('preserves ranges, weapon sets, slot positions, unique names and linked support objects', () => {
    const source = {
      name: 'All optional fields', author: 'Tester', link: 'https://example.test/build', description: 'notes', ascendancy: 'Warrior1',
      passives: [{ id: 'strength89', level_interval: [10, 20], weapon_set: 2, additional_text: 'str' }],
      skills: [{ id: 'Metadata/Items/Gems/SkillGemSpark', level_interval: 12, additional_text: 'spark', support_skills: [
        { id: 'Metadata/Items/Gems/SupportGemArcaneTempo', level_interval: [12, 40], additional_text: 'link' },
      ] }],
      inventory_slots: [{ inventory_id: 'Ring1', slot_x: 1, slot_y: 2, level_interval: [20, 100], unique_name: "Kalandra's Touch", additional_text: 'ring' }],
    };
    const parsed = parseOfficialBuildJson(JSON.stringify(source));
    expect(parsed).not.toBeNull();
    expect(JSON.parse(serializeOfficialBuildJson(parsed!))).toEqual(source);
  });

  it('preserves all three weapon sets and shows the third pair of slot notes', () => {
    const source = {
      name: 'Three weapon sets',
      passives: [0, 1, 2, 3].map(weapon_set => ({
        id: 'strength89', level_interval: [35, 50], weapon_set, additional_text: 'Set ' + weapon_set,
      })),
      inventory_slots: [
        { inventory_id: 'Weapon3', level_interval: [35, 50], additional_text: 'Quarterstaff' },
        { inventory_id: 'Offhand3', level_interval: [35, 50], additional_text: 'Offhand note' },
      ],
    };
    const guide = parseOfficialBuildJson(JSON.stringify(source));
    expect(guide?.level_intervals[0].weapon_note).toBe('Quarterstaff\nOffhand note');
    expect(JSON.parse(serializeOfficialBuildJson(guide!))).toEqual(source);
  });

  it('round-trips a name-only v1 file without writing a generated preview back into the file', () => {
    const parsed = parseOfficialBuildJson('{"name":"Minimal"}')!;
    expect(JSON.parse(serializeOfficialBuildJson(parsed))).toEqual({ name: 'Minimal' });
  });

  it('does not invent optional collections that an official file omitted', () => {
    const source = { name: 'Minimal', author: '', description: '' };
    const parsed = parseOfficialBuildJson(JSON.stringify(source));
    expect(JSON.parse(serializeOfficialBuildJson(parsed!))).toEqual(source);
  });

  it('keeps legacy interval guides importable and emits only valid v1 top-level fields', () => {
    const legacy = {
      version: '1.0.0', name: 'Old guide', class: 'Sorceress', ascendancy: 'Stormweaver',
      level_intervals: [{
        level_interval: [1, 30], title: 'Early', skills: { additional_text: 'Spark' },
        inventory_slots: {
          Weapon: { additional_text: 'wand' }, BodyArmour: { additional_text: 'life' }, Ring: { additional_text: 'resist' },
        },
      }],
    };
    const parsed = parseOfficialBuildJson(JSON.stringify(legacy));
    expect(parsed?.level_intervals[0]).toMatchObject({ min_level: 1, max_level: 30, title: 'Early' });
    const output = JSON.parse(serializeOfficialBuildJson(parsed!));
    expect(output).toMatchObject({ name: 'Old guide', ascendancy: 'Sorceress1' });
    expect(output).not.toHaveProperty('version');
    expect(output).not.toHaveProperty('class');
    expect(output).not.toHaveProperty('level_intervals');
    expect(output.inventory_slots).toEqual([
      { inventory_id: 'Weapon1', level_interval: [1, 30], additional_text: 'wand' },
      { inventory_id: 'BodyArmour1', level_interval: [1, 30], additional_text: 'life' },
      { inventory_id: 'Ring1', level_interval: [1, 30], additional_text: 'resist' },
    ]);
  });

  it.each([
    '{}',
    '{"name":"bad","skills":{}}',
    '{"name":"bad","passives":[{"id":"x","weapon_set":4}]}',
    '{"name":"bad","skills":[{"id":"x","level_interval":[20,10]}]}',
    '{"name":"bad","inventory_slots":[{"inventory_id":"Ring1","slot_x":-1}]}',
  ])('rejects malformed v1 input: %s', (raw) => {
    expect(parseOfficialBuildJson(raw)).toBeNull();
  });
});
