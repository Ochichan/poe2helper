import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import { parsePob2Xml } from '../src/engine/pob2XmlCodec';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const LEGACY_DIR = path.resolve(process.cwd(), 'tests', 'fixtures', 'pob2-codec', 'baseline-format');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

/** The report as plain data, so an infinite number compares as text. */
const plain = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (_key, x) => (typeof x === 'number' && !Number.isFinite(x) ? String(x) : x)));

const expected = JSON.parse(fs.readFileSync(path.join(LEGACY_DIR, 'baseline-reports.json'), 'utf8')) as Record<string, unknown>;

describe('XML that this app exported before the PoB2 schema export', () => {
  it('has a fixture for the default build and the 11 presets', () => {
    expect(Object.keys(expected)).toHaveLength(12);
  });

  for (const id of Object.keys(expected)) {
    it(`keeps the whole calculation report of ${id}`, () => {
      const xml = fs.readFileSync(path.join(LEGACY_DIR, `${id}.xml`), 'utf8');
      expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<PathOfBuilding>')).toBe(true);
      const state = parsePob2Xml(xml, bundle);
      expect(state).not.toBeNull();
      const report = plain(calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state!)) as Record<string, unknown>;
      expect(report).toMatchObject(expected[id] as Record<string, unknown>);
      for (const k of ['chaosMaxHit', 'estManaPool', 'estManaRegenPerSec', 'netManaPerSec', 'baseSkillSpeed', 'effectiveMoveSpeedMod', 'reqStr', 'reqDex', 'reqInt']) {
        expect(typeof report[k]).toBe('number');
        expect(Number.isFinite(report[k])).toBe(true);
      }
    });
  }
});
