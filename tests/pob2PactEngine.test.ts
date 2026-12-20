import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const hasLuajit = [process.env.LUAJIT, 'luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']
  .some((bin) => bin && spawnSync(bin, ['-v'], { encoding: 'utf8' }).status === 0);

type Call = { method: string; args?: Record<string, unknown> };
type Reply = { ok: boolean; error?: string; result?: Record<string, any> };

function runPob2(sequence: Call[]): Reply[] {
  const dir = mkdtempSync(join(tmpdir(), 'pob2-pact-'));
  try {
    const file = join(dir, 'calls.json');
    writeFileSync(file, JSON.stringify(sequence));
    return JSON.parse(execFileSync('node', ['scripts/pob2-run.mjs', '--seq', file], {
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
      timeout: 300_000,
    })) as Reply[];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const pactBuild = (active: string, currentMana = 0, extra: Record<string, unknown> = {}) => ({
  class: 'Witch',
  ascendancy: 'Infernalist',
  level: 90,
  nodes: 0,
  ascNodes: 2,
  keywords: { 'pyromantic pact': 50 },
  groups: [{ active, fullDps: true }],
  config: { customMods: '+1432 to maximum Mana', wlCurrentMana: currentMana },
  ...extra,
});

function output(reply: Reply) {
  expect(reply.ok, reply.error).toBe(true);
  return reply.result!;
}

describe.skipIf(!hasLuajit)('Pyromantic Pact in the real LuaJIT engine', () => {
  it('uses exact current-mana chunks and doubles the native rate at the 65% boundary', () => {
    const replies = runPob2([
      { method: 'newBuild' },
      { method: 'devMakeBuild', args: pactBuild('Arc', 0) },
      { method: 'outputs' },
      { method: 'setConfig', args: { values: { wlCurrentMana: 99 } } },
      { method: 'outputs' },
      { method: 'setConfig', args: { values: { wlCurrentMana: 100 } } },
      { method: 'outputs' },
      { method: 'setConfig', args: { values: { wlCurrentMana: 1299 } } },
      { method: 'outputs' },
      { method: 'setConfig', args: { values: { wlCurrentMana: 1300 } } },
      { method: 'outputs' },
      { method: 'setConfig', args: { values: { wlCurrentMana: -1 } } },
      { method: 'outputs' },
      { method: 'setConfig', args: { values: { wlCurrentMana: 101 } } },
      { method: 'outputs' },
      { method: 'setConfig', args: { values: { wlCurrentMana: 1301 } } },
      { method: 'outputs' },
    ]);
    const zero = output(replies[2]);
    const at99 = output(replies[4]);
    const at100 = output(replies[6]);
    const below = output(replies[8]);
    const high = output(replies[10]);

    expect(zero.pactVersion).toBe('wl-pact-v1');
    expect(zero.pact).toEqual({
      currentMana: 0, maximumMana: 2000, highMana: false,
      extraFirePct: 0, extraCostPct: 6.1, assumed: false, version: 'wl-pact-v1',
    });
    expect(zero.player.ManaCost).toBe(203); // 81 base + ceil(2000 * 6.1%)
    expect(at99.pact.extraFirePct).toBe(0);
    expect(at100.pact.extraFirePct).toBe(4);
    expect(below.pact).toMatchObject({ currentMana: 1299, highMana: false, extraFirePct: 48, extraCostPct: 6.1 });
    expect(below.player.ManaCost).toBe(203);
    expect(high.pact).toMatchObject({ currentMana: 1300, highMana: true, extraFirePct: 104, extraCostPct: 12.2 });
    expect(high.player.ManaCost).toBe(325); // 81 base + ceil(2000 * 12.2%)
    expect(high.player.FireHitAverage).toBeGreaterThan(below.player.FireHitAverage);
    expect(replies[11]).toMatchObject({ ok: false, error: 'wlCurrentMana expects a finite non-negative number' });
    expect(output(replies[12]).pact).toEqual(high.pact);
    expect(output(replies[14]).pact.extraFirePct).toBe(4);
    expect(output(replies[16]).pact.extraFirePct).toBe(104);
  }, 60_000);

  it('applies to triggered spells but excludes channelling spells, attacks, and minions', () => {
    const skeletal = {
      active: 'Skeletal Warrior',
      activeSkillId: 'SummonSkeletalWarriorsPlayer',
      activeGemId: 'Metadata/Items/Gems/SkillGemSkeletalWarrior',
      fullDps: true,
    };
    const replies = runPob2([
      { method: 'newBuild' },
      { method: 'devMakeBuild', args: pactBuild('Incinerate', 0) },
      { method: 'outputs' },
      { method: 'setConfig', args: { values: { wlCurrentMana: 2000 } } },
      { method: 'outputs' },
      { method: 'devMakeBuild', args: pactBuild('Lightning Arrow', 0, {
        gear: [
          { slot: 'Weapon 1', rare: '+4 Elemental Bow, Gemini Bow' },
          { slot: 'Weapon 2', rare: '+2 Critical Quiver, Visceral Quiver' },
        ],
      }) },
      { method: 'outputs' },
      { method: 'setConfig', args: { values: { wlCurrentMana: 2000 } } },
      { method: 'outputs' },
      { method: 'devMakeBuild', args: pactBuild('Arc', 0, { groups: [skeletal] }) },
      { method: 'outputs' },
      { method: 'setConfig', args: { values: { wlCurrentMana: 2000 } } },
      { method: 'outputs' },
      { method: 'devMakeBuild', args: pactBuild('Arc', 0, {
        groups: [
          { active: 'Arc', fullDps: true },
          { active: 'Cast on Elemental Ailment', supports: ['Comet'], fullDps: true },
        ],
      }) },
      { method: 'setMainSkill', args: { socketGroup: 2, activeSkill: 2 } },
      { method: 'outputs' },
      { method: 'setConfig', args: { values: { wlCurrentMana: 2000 } } },
      { method: 'outputs' },
    ]);

    const channelLow = output(replies[2]);
    const channelHigh = output(replies[4]);
    expect(channelHigh.mainSkill.skillId).toBe('IncineratePlayer');
    expect(channelHigh.player.ManaCost).toBe(channelLow.player.ManaCost);
    expect(channelHigh.player.FireHitAverage).toBe(channelLow.player.FireHitAverage);
    expect(channelHigh.player.TotalDPS).toBe(channelLow.player.TotalDPS);

    const attackLow = output(replies[6]);
    const attackHigh = output(replies[8]);
    expect(attackHigh.mainSkill.skillId).toBe('LightningArrowPlayer');
    expect(attackHigh.player.ManaCost).toBe(attackLow.player.ManaCost);
    expect(attackHigh.player.TotalDPS).toBe(attackLow.player.TotalDPS);

    const minionLow = output(replies[10]);
    const minionHigh = output(replies[12]);
    expect(minionHigh.mainSkill).toMatchObject({ skillId: 'SummonSkeletalWarriorsPlayer', isMinion: true });
    expect(minionHigh.player.ManaCost).toBe(minionLow.player.ManaCost);
    expect(minionHigh.minion.TotalDPS).toBe(minionLow.minion.TotalDPS);

    const triggerLow = output(replies[15]);
    const triggerHigh = output(replies[17]);
    expect(triggerHigh.mainSkill.skillId).toBe('CometPlayer');
    expect(triggerHigh.player.ManaCost - triggerLow.player.ManaCost).toBe(122);
    expect(triggerHigh.player.FireHitAverage).toBeGreaterThan(triggerLow.player.FireHitAverage);
  }, 90_000);

  it('does not leak across grant toggles, 0.5 trees, or calculator-mode item previews', () => {
    const made = runPob2([
      { method: 'newBuild' },
      { method: 'devMakeBuild', args: pactBuild('Arc', 1300) },
      { method: 'exportXml' },
    ]);
    const activeXml = output(made[2]).xml as string;
    const disabledXml = activeXml.replace(
      /<Skill enabled="true"([^>]*source="Tree:34419"[^>]*)>/,
      '<Skill enabled="false"$1>',
    );
    const oldTreeXml = activeXml.replace('treeVersion="1_0"', 'treeVersion="0_5"');
    const manaRing = 'Rarity: Rare\nPact Loop\nRuby Ring\n--------\n+1000 to maximum Mana';
    const replies = runPob2([
      { method: 'loadBuild', args: { xml: activeXml } },
      { method: 'outputs' },
      { method: 'itemSwapPower', args: { slot: 'Ring 1', raw: manaRing, preserveQuality: true } },
      { method: 'outputs' },
      { method: 'loadBuild', args: { xml: disabledXml } },
      { method: 'outputs' },
      { method: 'loadBuild', args: { xml: activeXml } },
      { method: 'outputs' },
      { method: 'loadBuild', args: { xml: oldTreeXml } },
      { method: 'outputs' },
    ]);

    const active = output(replies[1]);
    expect(active.pact).toMatchObject({ highMana: true, extraFirePct: 104 });
    const preview = output(replies[2]);
    expect(preview.with.Mana).toBeGreaterThan(preview.base.Mana);
    expect(preview.with.CombinedDPS).toBeLessThan(preview.base.CombinedDPS);
    expect(output(replies[3]).pact).toEqual(active.pact); // preview did not mutate the live build

    const disabled = output(replies[5]);
    expect(disabled.pact).toBeUndefined();
    expect(disabled.player.ManaCost).toBe(81);
    expect(disabled.player.FireHitAverage).toBe(7.75); // the passive's existing fixed 5% remains once
    expect(output(replies[7]).pact).toEqual(active.pact); // disabled -> enabled has no stale state

    const oldTree = output(replies[9]);
    expect(oldTree.pact).toBeUndefined();
    expect(oldTree.player.ManaCost).toBe(81);
  }, 90_000);

  it('rounds a doubled odd-mana cost once and composes with Archmage independently', () => {
    const replies = runPob2([
      { method: 'newBuild' },
      { method: 'devMakeBuild', args: pactBuild('Arc', 99999, {
        groups: [{ active: 'Arc' }, { active: 'Archmage' }],
        config: { customMods: '+600 to maximum Mana', wlCurrentMana: 99999 },
      }) },
      { method: 'outputs' },
      { method: 'devMakeBuild', args: pactBuild('Arc', 99999, { level: 74 }) },
      { method: 'outputs' },
      { method: 'devMakeBuild', args: pactBuild('Arc', 99999, {
        config: { customMods: '+1432 to maximum Mana\n+20% to Quality of all Skills' },
      }) },
      { method: 'outputs' },
    ]);
    const out = output(replies[2]);
    expect(out.pact).toMatchObject({ currentMana: 1102, maximumMana: 1102, highMana: true, extraCostPct: 12.2 });
    // Base Arc 81 + Archmage ceil(1102 * 6.1%) 68 + Pact ceil(1102 * 12.2%) 135.
    expect(out.player.ManaCost).toBe(284);
    expect(out.player.LightningHitAverage).toBeGreaterThan(154);
    expect(out.player.FireHitAverage).toBeGreaterThan(7.75);
    expect(output(replies[4]).pact.extraCostPct).toBe(12.8);
    expect(output(replies[4]).player.ManaCost).toBe(329);
    expect(output(replies[6]).pact.extraCostPct).toBe(10.2);
    expect(output(replies[6]).player.ManaCost).toBe(285);
  }, 60_000);
});
