import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { calculateVerifiedWeaponPhysicalRate } from '../src/engine/pob2Engine';
import { emptyGearSlot } from '../src/engine/pobItemText';
import type { Pob2GemsData, SkillLinkSetup } from '../src/types/pob2';

const directory = process.env.POBR_STANDALONE_DIR;

function pinnedFile(filename: string, sha256: string) {
  const bytes = readFileSync(resolve(directory!, filename));
  expect(createHash('sha256').update(bytes).digest('hex'), filename).toBe(sha256);
  return bytes;
}

const weapons = {
  staff: ['Monk', 'Wrapped Quarterstaff', 7, 12, 714],
  gothicStaff: ['Monk', 'Gothic Quarterstaff', 16, 26, 769],
  sword: ['Duelist', 'Bastard Sword', 12, 22, 800],
  longsword: ['Duelist', 'Corroded Longsword', 9, 14, 769],
  club: ['Warrior', 'Wooden Club', 6, 10, 690],
  greatclub: ['Warrior', 'Felled Greatclub', 11, 15, 833],
  spear: ['Huntress', 'Hardwood Spear', 5, 9, 625],
  wingedSpear: ['Huntress', 'Winged Spear', 12, 23, 625],
  talisman: ['Druid', 'Changeling Talisman', 8, 13, 800],
  bow: ['Ranger', 'Crude Bow', 6, 9, 833],
} as const;

const baseTable = process.env.WL_BASE_ITEM_REFERENCE;
it.skipIf(!baseTable)('checks the ten physical ranges and attack times against pinned ExileData', () => {
  const file = readFileSync(baseTable!);
  expect(createHash('sha256').update(file).digest('hex')).toBe(
    'e3472c921881e9b78f6ecaf7475fbb79d654afc1adc4480afb788247a90ab637',
  );
  const rows: Array<{ name: string; properties: Record<string, number> }> = Object.values(JSON.parse(file.toString('utf8')));
  for (const [, name, min, max, ms] of Object.values(weapons)) {
    const matches = rows.filter(row => row.name === name);
    expect(matches, name).toHaveLength(1);
    expect(matches[0].properties, name).toMatchObject({
      physical_damage_min: min, physical_damage_max: max, attack_time: ms,
    });
  }
});

it.skipIf(!directory)('replays 1,080 primary hits and 1,000 comparable attack rates against the released PoBR 1.0.0.1 engine', () => {
  const bindings = 'pobr_wasm.js';
  pinnedFile(bindings, '46bdc3e8f6eeb08381d6adcbc65514442cf7307a316394a2e1c0a5674db56ad3');
  const module = pinnedFile('pobr_wasm_bg.wasm', '6f488a687e8440971d068d67c059d0f401f819caee479efe06b1ff95577e0364');
  const compressed = pinnedFile('pobr-data.json.gz', '86df9dc96311e6ce8e68c4ac9f5599394075906b704036455da57320017bb774');
  const engine = createRequire(import.meta.url)(resolve(directory!, bindings));
  engine.initSync({ module });
  const data = JSON.parse(gunzipSync(compressed).toString('utf8'));
  expect(engine.schemaVersion()).toBe(26);
  expect(data.version).toBe('1.0.0.1');
  expect(Object.keys(data.files)).toHaveLength(82);
  for (const [name, contents] of Object.entries(data.files)) engine.stageDataFile(name, contents);
  engine.initStagedData();
  expect(engine.isDataReady()).toBe(true);

  const catalogue: Pob2GemsData = JSON.parse(readFileSync('public/data/pob2/1_0/poe2-gems.json', 'utf8'));
  const cases: Array<[keyof typeof weapons, string]> = [
    ['staff', 'SiphoningStrike'], ['gothicStaff', 'SiphoningStrike'],
    ['sword', 'Cyclone'], ['longsword', 'Cyclone'],
    ['club', 'ArmourBreaker'], ['greatclub', 'ArmourBreaker'],
    ['club', 'Earthquake'], ['greatclub', 'Earthquake'],
    ['spear', 'BloodHunt'], ['spear', 'CullTheWeak'], ['spear', 'Disengage'],
    ['spear', 'Rake'], ['wingedSpear', 'Rake'],
    ['staff', 'FlickerStrike'], ['staff', 'KillingPalm'], ['staff', 'GaleStrike'],
    ['sword', 'Engage'], ['sword', 'Haemorrhage'], ['sword', 'Skewer'],
    ['talisman', 'WingBlast'],
    ['staff', 'IceStrike'], ['staff', 'StormWave'], ['staff', 'GlacialCascade'],
    ['spear', 'PrimalStrikes'], ['spear', 'ShatteringSpite'], ['bow', 'LightningArrow'],
    ['talisman', 'LunarAssault'],
  ];
  // PoBR action timing diverges from the scoped primary-hit model for these skills.
  const hitOnly = new Set(['Disengage', 'FlickerStrike']);
  expect(new Set(cases.map(([, skill]) => skill)).size).toBe(22);
  expect(new Set(cases.map(([weapon]) => weapon)).size).toBe(10);
  expect(new Set(cases.map(([weapon, skill]) => weapon + '/' + skill)).size).toBe(27);
  let hits = 0;
  let rates = 0;
  for (const [weaponKey, effect] of cases) {
    const [className, base, min, max, ms] = weapons[weaponKey];
    const skillId = effect + 'Player';
    const skill = catalogue.activeSkills.find(entry => entry.id === skillId)!;
    const weapon = { ...emptyGearSlot('weapon', []), nameKo: base, baseType: base,
      physMin: min, physMax: max, attacksPerSec: 1000 / ms };
    const offhand = emptyGearSlot('offhand', []);
    for (let level = 1; level <= 40; level++) {
      const setup: SkillLinkSetup = { id: 'primary', nameKo: skill.name, activeSkillId: skillId,
        enabled: true, gemLevel: level, quality: 0, linkSockets: 2, supportIds: [] };
      const rate = calculateVerifiedWeaponPhysicalRate(skill, setup, weapon, offhand,
        catalogue.supportGems, skill.damageMultiplierByLevel![level], catalogue.releaseWeaponClasses);
      const result = JSON.parse(engine.calculateBuildJson(JSON.stringify({
        tree_version: '1_0', character: { class_name: className, level: 90 }, allocated_nodes: [],
        items: [{ slot: 'weapon1', text: `Rarity: NORMAL\n${base}\n--------\nItem Level: 1` }],
        socket_groups: [{ enabled: true, main_active_skill: 1, gems: [{ skill_id: skillId, level, quality: 0 }] }],
        main_socket_group: 0, mode_effective: false, enemy_tier: 'none', breakdowns: ['TotalHitAvg'],
        extra_modifiers: ["Your Hits can't be Evaded", 'Never deal Critical Hits'],
      })));
      const context = `${skillId}, ${base}, level ${level}`;
      expect(rate.available, `${context}: ${rate.reason}`).toBe(true);
      expect(result.provenance.data_sha256).toBe('70dd59ab226b74cae98c982343a3ea10abe0efb0681b4a45d92c602574cb1bac');
      expect(result.item_errors, context).toEqual([]);
      expect(result.unsupported_modifiers, context).toEqual([]);
      expect(result.main_skill?.skill_id, context).toBe(skillId);
      const stats = Object.fromEntries(result.stats.map((stat: { id: string; value: number }) => [stat.id, stat.value]));
      expect(stats.HitChance, context).toBe(100);
      expect(stats.CritChance, context).toBe(0);

      const damage = result.breakdowns.TotalHitAvg.damage.rows as Array<{ damage_type: string; avg: number }>;
      const physical = damage.find(row => row.damage_type === 'Physical')?.avg;
      // Compare at Ledger's four-decimal precision. Missing or nonfinite outputs fail.
      const compare = (metric: string, local: number | null, reference: unknown) => {
        expect(local, `${context}: ${metric}`).not.toBeNull();
        expect(typeof reference, `${context}: ${metric}`).toBe('number');
        expect(Math.abs(local! - (reference as number)), `${context}: ${metric}`).toBeLessThanOrEqual(0.00005001);
      };
      compare('weapon-origin hit', rate.weaponOriginHit, stats.TotalHitAvg);
      compare('physical hit', rate.physicalHit, physical);
      // This corpus starts with purely physical weapons, so all nonphysical hit
      // damage is weapon damage converted by the active skill.
      const converted = damage.filter(row => row.damage_type !== 'Physical').reduce((sum, row) => sum + row.avg, 0);
      compare('converted hit', rate.convertedHit, converted);
      hits++;
      if (!hitOnly.has(effect)) {
        if (converted === 0) compare('physical DPS', rate.physicalDps, result.main_skill.hit_dps);
        compare('action rate', rate.attacksPerSecond, stats.ActionRate);
        compare('weapon-origin hit DPS', rate.weaponOriginDps, result.main_skill.hit_dps);
        rates++;
      }
    }
  }
  expect({ hits, rates }).toEqual({ hits: 1080, rates: 1000 });
}, 60_000);
