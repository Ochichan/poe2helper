import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { calculateVerifiedWeaponPhysicalRate } from '../src/engine/pob2Engine';
import { emptyGearSlot } from '../src/engine/pobItemText';
import type { Pob2GemsData, SkillLinkSetup } from '../src/types/pob2';

const source = process.env.POE2_RELEASE_DATA_DIR;
function pinned<T>(file: string, sha: string): T {
  const bytes = readFileSync(path.join(source!, file));
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha);
  return JSON.parse(bytes.toString('utf8')) as T;
}
interface RawBase {
  name: string; item_class: string; release_state: string;
  properties?: { physical_damage_min?: number; physical_damage_max?: number; attack_time?: number };
}
interface RawEffect {
  active_skill: { types: string[]; weapon_restrictions: string[] };
  static: { attack_speed_multiplier?: number };
  stat_sets: Array<{ id: string; static: { stats?: { id: string; value: number }[] }; per_level: Record<string, { damage_multiplier: number }> }>;
}

it.skipIf(!source)('checks every released weapon record at 40 gem levels, with and without Brutality I, against pinned raw data', () => {
  const items = pinned<Record<string, RawBase>>('base_items.min.json', 'e3472c921881e9b78f6ecaf7475fbb79d654afc1adc4480afb788247a90ab637');
  const effects = pinned<Record<string, RawEffect>>('skills.min.json', 'c00fb7c62be98e8e6bc8a5d27ea30c7a66a44fedcdf82f72e245057a260c79e3');
  const catalogue: Pob2GemsData = JSON.parse(readFileSync('public/data/pob2/1_0/poe2-gems.json', 'utf8'));
  const rates = catalogue.activeSkills.filter(skill => skill.weaponPhysicalRateModel);
  const weapons = Object.entries(items).filter(([id, item]) => id.startsWith('Metadata/Items/Weapons/') &&
    item.release_state === 'released' && item.name && item.item_class !== 'HiddenItem');
  const quiverBase = Object.values(items).find(item => item.release_state === 'released' && item.item_class === 'Quiver');
  expect(quiverBase?.name).toBeTruthy();
  const emptyOffhand = emptyGearSlot('offhand', []);
  const quiver = { ...emptyGearSlot('offhand', ['quiver']), baseType: quiverBase!.name, nameKo: quiverBase!.name, itemClass: 'Quiver' };
  const totals = { weapons: weapons.length, skills: rates.length, levels: 40, configurations: 2, checks: 0, calculated: 0, rejected: 0 };
  const familyChecks: Record<string, number> = {};
  const round = (n: number) => Math.round(n * 10000) / 10000;
  for (const skill of rates) {
    const raw = effects[skill.id];
    const primary = raw.stat_sets.find(set => set.id === skill.id) ?? raw.stat_sets[0];
    const primaryStats = Object.fromEntries((primary.static.stats ?? []).map(row => [row.id, row.value]));
    const requiresBothHands = raw.active_skill.types.includes('RequiresBothHands');
    const minimumUseTimeMs = primaryStats.skill_minimum_use_time_ms;
    const addedAttackTimeByDistanceMs = primaryStats.skill_added_attack_time_by_distance_ms;
    expect(skill.rateRequiresBothHands === true, `${skill.id} RequiresBothHands`).toBe(requiresBothHands);
    expect(skill.rateMinimumUseTimeMs, `${skill.id} minimum use time`).toBe(minimumUseTimeMs);
    expect(skill.rateAddedAttackTimeByDistanceMs, `${skill.id} distance time`).toBe(addedAttackTimeByDistanceMs);
    const converted = (primary.static.stats ?? []).filter(row => row.id.startsWith('active_skill_base_physical_damage_%_to_convert_to_'))
      .reduce((sum, row) => sum + row.value, 0);
    for (const [baseId, base] of weapons) {
      const stats = base.properties ?? {};
      const weapon = { ...emptyGearSlot('weapon', []), baseType: base.name, nameKo: base.name,
        physMin: stats.physical_damage_min ?? 0, physMax: stats.physical_damage_max ?? 0,
        attacksPerSec: stats.attack_time ? Math.round(100000 / stats.attack_time) / 100 : 0 };
      for (const supported of [false, true]) {
        const setup: SkillLinkSetup = { id: 'matrix', activeSkillId: skill.id, nameKo: skill.name, enabled: true,
          quality: 0, gemLevel: 1, linkSockets: 2, supportIds: supported ? ['SupportBrutalityPlayer'] : [] };
        for (let level = 1; level <= 40; level++) {
          setup.gemLevel = level;
          const result = calculateVerifiedWeaponPhysicalRate(skill, setup, weapon, base.item_class === 'Bow' ? quiver : emptyOffhand,
            catalogue.supportGems, skill.damageMultiplierByLevel![level], catalogue.releaseWeaponClasses);
          const variableTravelTime = addedAttackTimeByDistanceMs !== undefined;
          const requiresUnsupportedDualWield = requiresBothHands &&
            !base.item_class.startsWith('Two Hand ');
          const allowed = raw.active_skill.weapon_restrictions.includes(base.item_class) && weapon.physMax > 0 &&
            weapon.attacksPerSec > 0 && !variableTravelTime && !requiresUnsupportedDualWield && !(supported && converted > 0);
          totals.checks++;
          familyChecks[base.item_class] = (familyChecks[base.item_class] ?? 0) + 1;
          if (allowed !== result.available) throw new Error([baseId, skill.id, level, supported, result.reason].join(' '));
          if (!allowed) { totals.rejected++; continue; }
          const uncappedAps = weapon.attacksPerSec * (1 + (raw.static.attack_speed_multiplier ?? 0) / 100);
          const aps = minimumUseTimeMs
            ? Math.min(uncappedAps, 1000 / minimumUseTimeMs)
            : uncappedAps;
          const hit = (weapon.physMin + weapon.physMax) / 2 * primary.per_level[level].damage_multiplier / 100 * (1 - converted / 100);
          const weaponOriginDps = round(aps * (weapon.physMin + weapon.physMax) / 2 * primary.per_level[level].damage_multiplier / 100);
          const expected = round(aps * hit * (supported ? 1.25 : 1));
          if (Math.abs(result.physicalDpsWithSupports! - expected) > 0.000101) throw new Error(
            [baseId, skill.id, level, supported, result.physicalDpsWithSupports, expected].join(' '));
          if (Math.abs(result.weaponOriginDpsWithSupports! - weaponOriginDps * (supported ? 1.25 : 1)) > 0.000101 ||
              Math.abs(result.convertedDps! - (weaponOriginDps - round(aps * hit))) > 0.000101) throw new Error(
            [baseId, skill.id, level, supported, result.weaponOriginDpsWithSupports, result.convertedDps, weaponOriginDps].join(' '));
          totals.calculated++;
        }
      }
    }
  }
  expect(totals).toMatchObject({
    weapons: 508, skills: 26, checks: 1_056_640, calculated: 72_880, rejected: 983_760,
  });
  expect(totals.calculated + totals.rejected).toBe(totals.checks);
  expect(totals.calculated).toBeGreaterThan(0);
  if (process.env.POE2_WEAPON_MATRIX_OUT) writeFileSync(process.env.POE2_WEAPON_MATRIX_OUT, JSON.stringify({ ...totals, familyChecks }, null, 2) + '\n');
});
