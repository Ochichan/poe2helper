import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { applyCraftStep, craftItemText, createCraftItem } from '../src/engine/craftSimEngine';
import { exportPob2Xml } from '../src/engine/pob2XmlCodec';
import { gearSlotFromPobItemText } from '../src/engine/pobItemText';
import type { CraftDb } from '../src/types/craftDb';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { PobItemSwapPower } from '../src/types/pobPrecise';

const hasLua = [process.env.LUAJIT, 'luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']
  .some(bin => bin && spawnSync(bin, ['-v']).status === 0);
const data = (name: string) => JSON.parse(readFileSync('public/data/poe2-' + name + '.json', 'utf8'));

it.skipIf(!hasLua)('compares real crafted gear in PoB2 and reproduces the swap stats after equipping it', () => {
  const db: CraftDb = data('craft-db');
  const bundle: LoadedPob2Bundle = { tree: data('tree'), gems: data('gems'), socketables: data('socketables') };
  const base = db.bases.find(b => b.nameEn === 'Stocky Mitts')!;
  const next = applyCraftStep(db, createCraftItem(base.id, 82), { action: 'transmute' }, 17);
  if (!next.ok) throw new Error(next.error);
  const raw = craftItemText(db, next.item);
  const state = createAppStartupPob2State();
  const equipped = { ...state, gear: { ...state.gear, gloves: gearSlotFromPobItemText('gloves', raw) } };
  const seq = [
    { method: 'loadBuild', args: { xml: exportPob2Xml(state, bundle) } },
    { method: 'itemSwapPower', args: { slot: 'Gloves', raw, preserveQuality: true } },
    { method: 'loadBuild', args: { xml: exportPob2Xml(equipped, bundle) } },
    { method: 'powerBase', args: {} },
  ];
  const dir = mkdtempSync(join(tmpdir(), 'wl-craft-pob-'));
  try {
    const file = join(dir, 'calls.json');
    writeFileSync(file, JSON.stringify(seq));
    const results = JSON.parse(execFileSync('node', ['scripts/pob2-run.mjs', '--seq', file], { encoding: 'utf8' }));
    expect(results.map((r: { ok: boolean; error?: string }) => r.error || r.ok)).toEqual([true, true, true, true]);
    const swap: PobItemSwapPower = results[1].result;
    expect(swap.parsed.baseName).toBe(base.nameEn);
    for (const metric of ['Life', 'Armour', 'CombinedDPS', 'TotalEHP']) {
      expect(swap.with[metric]).toBeCloseTo(results[3].result.stats[metric], 5);
    }
    expect(swap.with.Armour).not.toBe(swap.base.Armour);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
