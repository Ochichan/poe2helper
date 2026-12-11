import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface RehearsalModule {
  canonicalJson(value: unknown): string;
  readBrowserSelection(path: string, official: unknown): {
    schemaVersion: number;
    key: string;
    parent: { id: number };
    effect: { id: number; name: string };
    control: string | null;
  };
  readOfficialChoiceData(): unknown;
  runPassiveChoiceRehearsal(sourceDir: string, options: { selectionFile: string }): unknown;
  verifyReport(report: unknown): unknown;
  withPassiveSpec(xml: string, version: string, ids: number[]): string;
}

const scriptUrl = pathToFileURL(`${process.cwd()}/scripts/rehearse-pob2-passive-choice.mjs`).href;
const reportPath = 'docs/evidence/1.0-launch-data/passive-choice-report.json';
const selectionPath = 'docs/evidence/1.0-launch-data/brew-selection.json';
const report = JSON.parse(readFileSync(reportPath, 'utf8'));

describe('exact-upstream Brew Concoction passive-choice rehearsal', () => {
  it('keeps canonical evidence for native negatives and item-free passive adapter positives', async () => {
    const harness = (await import(scriptUrl)) as RehearsalModule;
    expect(harness.verifyReport(report)).toBe(report);
    expect(harness.canonicalJson(report)).toBe(readFileSync(reportPath, 'utf8'));

    for (const control of Object.values(report.controls.native1_0) as Array<{ probe: Record<string, unknown> }>) {
      expect(control.probe).toMatchObject({
        parentPresent: true,
        parentAllocated: true,
        itemCount: 0,
        allocatedChoiceEffectIds: [],
      });
      expect(control.probe).not.toHaveProperty('selectedSkill');
    }
    expect(report.controls.adapter1_0.other.probe).toMatchObject({
      itemCount: 0,
      selection: { parentId: 57141, effectId: 38004 },
      selectedSkill: { grantedEffectId: 'ExplosiveConcoctionPlayer', fromTree: true },
    });
    expect(report.controls.adapter1_0.shattering.probe).toMatchObject({
      itemCount: 0,
      selection: { parentId: 57141, effectId: 18940 },
      selectedSkill: { grantedEffectId: 'ShatteringConcoctionPlayer', fromTree: true },
    });
    expect(report.controls.adapter1_0.shattering.probe.selectedSkill)
      .toEqual(report.controls.native0_5.shattering.probe.selectedSkill);
  });

  it('maps the browser schema-v1 selection envelope to the Shattering diagnostic', async () => {
    const harness = (await import(scriptUrl)) as RehearsalModule;
    const selection = harness.readBrowserSelection(selectionPath, harness.readOfficialChoiceData());
    expect(selection).toEqual(expect.objectContaining({
      schemaVersion: 1,
      key: '1_0:57141',
      parent: expect.objectContaining({ id: 57141 }),
      effect: expect.objectContaining({ id: 18940, name: 'Shattering Concoction' }),
      control: 'adapter1_0.shattering',
    }));
    expect(report.browserSelection.diagnostic).toEqual(report.controls.adapter1_0.shattering.probe);
  });

  it('rewrites only the passive Spec in a generated upstream build', async () => {
    const harness = (await import(scriptUrl)) as RehearsalModule;
    const xml = '<PathOfBuilding2><Build ascendClassName="Deadeye"/><Tree><Spec classId="2" treeVersion="0_5" nodes="1,2"></Spec></Tree></PathOfBuilding2>';
    const changed = harness.withPassiveSpec(xml, '1_0', [57141, 18940]);
    expect(changed).toContain('ascendClassName="Pathfinder"');
    expect(changed).toContain('treeVersion="1_0"');
    expect(changed).toContain('nodes="57141,18940"');
    expect(changed).toContain('ascendancyInternalId="Ranger3"');
  });

  it.skipIf(!process.env.POB2_UPSTREAM_SRC)('regenerates the report byte-identically from an exact local upstream checkout', async () => {
    const harness = (await import(scriptUrl)) as RehearsalModule;
    const fresh = harness.runPassiveChoiceRehearsal(process.env.POB2_UPSTREAM_SRC!, { selectionFile: selectionPath });
    expect(harness.canonicalJson(fresh)).toBe(readFileSync(reportPath, 'utf8'));
  }, 30_000);
});
