import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { exportPob2Xml } from '../src/engine/pob2XmlCodec';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { Pob2BuildState } from '../src/types/pob2';

const ROOT = process.cwd();
const SOURCE_DIR = process.env.POB2_1_0_QA_SRC;
const LUAJIT = ['luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']
  .find((binary) => spawnSync(binary, ['-v'], { encoding: 'utf8' }).status === 0);
const DATA_DIR = path.join(ROOT, 'public', 'data', 'pob2', '1_0');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

function sparkXml(): string {
  const base = createAppStartupPob2State();
  const state: Pob2BuildState = {
    ...base,
    treeVersion: '1_0',
    allocatedNodeIds: [],
    weaponSetNodes: undefined,
    skills: [{
      ...base.skills[0],
      id: 'native-spark-1-0',
      nameKo: 'Spark',
      activeSkillId: 'SparkPlayer',
      supportIds: [],
      linkSockets: 2,
    }],
    activeSkillSetupId: 'native-spark-1-0',
  };
  return exportPob2Xml(state, bundle);
}

function runNative(xml: string) {
  const harness = path.join(ROOT, 'src-tauri', 'pob2');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pob2-codec-native-1-0-'));
  try {
    const sequencePath = path.join(temp, 'sequence.json');
    fs.writeFileSync(sequencePath, JSON.stringify([
      { method: 'loadBuild', args: { xml } },
      { method: 'outputs', args: {} },
      { method: 'exportXml', args: {} },
      {
        method: 'devMakeBuild',
        args: {
          class: 'Warrior', ascendancy: 'Titan', level: 85, nodes: 0, ascNodes: 0,
          groups: [{ active: 'Spark', supports: [], fullDps: true }], main: 1,
        },
      },
      { method: 'outputs', args: {} },
      {
        method: 'devMakeBuild',
        args: {
          class: 'Warrior', ascendancy: 'Titan', level: 85, nodes: 0, ascNodes: 0,
          groups: [{
            active: 'Spark',
            activeSkillId: 'SparkPlayer',
            activeGemId: 'Metadata/Items/Gems/SkillGemSpark',
            supports: [],
            fullDps: true,
          }],
          main: 1,
        },
      },
      { method: 'outputs', args: {} },
    ]));
    const modules = fs.readdirSync(path.join(harness, 'wl'))
      .filter((name) => name.endsWith('.lua'))
      .sort()
      .map((name) => path.join(harness, 'wl', name));
    const result = spawnSync(LUAJIT!, [
      path.join(harness, 'dev', 'host.lua'),
      SOURCE_DIR!,
      harness,
      sequencePath,
      'native-1.0-spark-qa',
      ...modules,
      path.join(harness, 'dev', 'mods', 'fixture_builder.lua'),
    ], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 300_000 });
    if (result.status !== 0) throw new Error(result.stderr);
    return JSON.parse(result.stdout) as Array<{
      ok: boolean;
      error?: string;
      result?: {
        summary?: { mainSkillName: string };
        diag?: string[];
        mainSkill?: { name: string; skillId: string };
        socketGroups?: Array<{ gems: Array<{ nameSpec: string; skillId?: string }> }>;
        xml?: string;
      };
    }>;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

describe.skipIf(!SOURCE_DIR || !LUAJIT)('1.0 native duplicate-name gem identity', () => {
  it('loads codec XML as Spark, never Punch, and re-exports both exact IDs', () => {
    const xml = sparkXml();
    expect(xml).toContain('skillId="SparkPlayer" gemId="Metadata/Items/Gems/SkillGemSpark"');
    const replies = runNative(xml);
    for (const reply of replies) expect(reply.ok, reply.error).toBe(true);
    expect(replies[0].result?.summary?.mainSkillName).toBe('Spark');
    expect(replies[1].result?.mainSkill).toMatchObject({ name: 'Spark', skillId: 'SparkPlayer' });
    expect(replies[1].result?.mainSkill?.name).not.toBe('Punch');
    expect(replies[2].result?.xml).toMatch(
      /<Gem [^>]*gemId="Metadata\/Items\/Gems\/SkillGemSpark"[^>]*skillId="SparkPlayer"/,
    );
    expect(replies[3].result).toMatchObject({
      diag: [expect.stringContaining("Ambiguous gem name 'Spark'")],
      summary: { mainSkillName: 'Punch' },
    });
    expect(replies[4].result?.mainSkill).toMatchObject({ name: 'Punch', skillId: 'MeleeUnarmedPlayer' });
    expect(replies[5].result).toMatchObject({ diag: [], summary: { mainSkillName: 'Spark' } });
    expect(replies[6].result?.mainSkill).toMatchObject({ name: 'Spark', skillId: 'SparkPlayer' });
  }, 60_000);
});
