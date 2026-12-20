import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface NativeVariantHarness {
  canonicalJson(value: unknown): string;
  compareVariantCorpus(official: unknown, native: unknown): unknown;
  readBrowserSelection(path: string, official: unknown): unknown;
  readOfficialVariantCorpus(): Array<{ parentId: number; options: Array<{ effectId: number }> }>;
  runNativeVariantRehearsal(sourceDir: string, options: { selectionFile: string }): unknown;
  verifyReport(report: unknown): unknown;
  verifyUpstreamSource(sourceDir: string): void;
}

const scriptUrl = pathToFileURL(`${process.cwd()}/scripts/check-pob2-passive-variants.mjs`).href;
const reportPath = 'docs/evidence/1.0-launch-data/passive-variant-native-report.json';
const selectionPath = 'docs/evidence/1.0-launch-data/brew-selection.json';
const report = JSON.parse(readFileSync(reportPath, 'utf8'));

describe('PoB2 #2711 native passive variants', () => {
  it('pins and canonically records all 15 parents and 47 option IDs/stat sets', async () => {
    const harness = (await import(scriptUrl)) as NativeVariantHarness;
    expect(harness.verifyReport(report)).toBe(report);
    expect(harness.canonicalJson(report)).toBe(readFileSync(reportPath, 'utf8'));
    expect(report.comparison).toMatchObject({ parentCount: 15, optionCount: 47 });
    expect(report.comparison.parents.flatMap((parent: { options: unknown[] }) => parent.options)).toHaveLength(47);
    expect(report.comparison.parents.find((parent: { parentId: number }) => parent.parentId === 15622))
      .toMatchObject({
        options: expect.arrayContaining([
          expect.objectContaining({
            effectId: 53147,
            grantedSkill: 'Leylines',
            sharedStats: expect.arrayContaining([
              '+1 to maximum Runic Ward per 5 Armour and Evasion on Equipped Body Armour',
            ]),
          }),
        ]),
      });
  });

  it('records native Explosive to Shattering save/reload and an item-free tree-granted skill', () => {
    expect(report.browserSelection).toEqual({
      schemaVersion: 1,
      key: '1_0:57141',
      parentId: 57141,
      effectId: 18940,
      effectName: 'Shattering Concoction',
    });
    expect(report.nativeSaveReload.explosive.afterReload).toMatchObject({
      parentAllocated: true,
      selectedEffectId: 38004,
      itemCount: 0,
      selectedSkill: { grantedEffectId: 'ExplosiveConcoctionPlayer', fromTree: true },
    });
    expect(report.nativeSaveReload.shattering).toMatchObject({
      variantOverrideSaved: true,
      reloadVariantOverrideSaved: true,
      afterReload: {
        parentAllocated: true,
        selectedEffectId: 18940,
        itemCount: 0,
        selectedSkill: {
          name: 'Shattering Concoction',
          grantedEffectId: 'ShatteringConcoctionPlayer',
          fromTree: true,
          totalDps: 471.661872,
        },
      },
    });
  });

  it.skipIf(!process.env.POB2_NATIVE_VARIANTS_SRC)('regenerates byte-identical evidence from exact upstream sources', async () => {
    const harness = (await import(scriptUrl)) as NativeVariantHarness;
    harness.verifyUpstreamSource(process.env.POB2_NATIVE_VARIANTS_SRC!);
    const fresh = harness.runNativeVariantRehearsal(process.env.POB2_NATIVE_VARIANTS_SRC!, { selectionFile: selectionPath });
    expect(harness.canonicalJson(fresh)).toBe(readFileSync(reportPath, 'utf8'));
  }, 30_000);
});
