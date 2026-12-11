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

it.skipIf(!directory)('replays 80 primary hits and attack rates against the released PoBR 1.0.0.1 engine', () => {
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
  const cases = [
    { className: 'Monk', skillId: 'SiphoningStrikePlayer', base: 'Wrapped Quarterstaff', min: 7, max: 12, ms: 714 },
    { className: 'Duelist', skillId: 'CyclonePlayer', base: 'Bastard Sword', min: 12, max: 22, ms: 800 },
  ];
  for (const { className, skillId, base, min, max, ms } of cases) {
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
        main_socket_group: 0, mode_effective: false, enemy_tier: 'none', breakdowns: [],
        extra_modifiers: ["Your Hits can't be Evaded", 'Never deal Critical Hits'],
      })));
      expect(rate.available, `${skillId} level ${level}`).toBe(true);
      expect(result.provenance.data_sha256).toBe('70dd59ab226b74cae98c982343a3ea10abe0efb0681b4a45d92c602574cb1bac');
      expect(result.item_errors).toEqual([]);
      expect(result.unsupported_modifiers).toEqual([]);
      const stats = Object.fromEntries(result.stats.map((s: { id: string; value: number }) => [s.id, s.value]));
      expect(stats.HitChance).toBe(100);
      expect(stats.CritChance).toBe(0);
      expect(result.main_skill.skill_id).toBe(skillId);
      // The Ledger API returns four decimal places. Permit half a unit at that precision.
      for (const [local, reference] of [
        [rate.physicalHit, stats.TotalHitAvg],
        [rate.attacksPerSecond, stats.ActionRate],
        [rate.physicalDps, result.main_skill.hit_dps],
      ]) {
        expect(local).not.toBeNull();
        expect(Math.abs(local - reference)).toBeLessThanOrEqual(0.00005001);
      }
    }
  }
});
