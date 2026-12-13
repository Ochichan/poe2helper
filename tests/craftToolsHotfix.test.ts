import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCraftTool } from '../src/ai/craftTools';
import type { AppStore } from '../src/store/useAppStore';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

afterEach(() => vi.unstubAllGlobals());

describe('current release AI craft plan', () => {
  it('validates step shapes but explicitly does not execute them when only target eligibility is known', async () => {
    const payloads: Record<string, unknown> = {
      '/data/poe2-craft-db.json': read('public/data/poe2-craft-db.json'),
      '/data/poe2-release-craft-db.json': read('public/data/poe2-release-craft-db.json'),
      '/data/poe2-kakao-stats-ko-current.json': read('public/data/poe2-kakao-stats-ko-current.json'),
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(payloads[url])));
    const store = {
      pob2State: { patchMode: '1.0', treeVersion: '1_0' },
      pob2Bundle: null,
    } as unknown as AppStore;
    const common = {
      baseId: 'Metadata/Items/Weapons/OneHandWeapons/OneHandSwords/FourOneHandSword14',
      ilvl: 82,
      targetModIds: ['LocalIncreasedPhysicalDamagePercent1'],
    };

    await expect(runCraftTool('simulate_craft_plan', {
      ...common,
      steps: [{ action: 'not-a-craft-action' }],
    }, store)).resolves.toMatchObject({ ok: false, summaryKo: expect.stringContaining('지원하는 값') });

    const result = await runCraftTool('simulate_craft_plan', {
      ...common,
      steps: [{ action: 'transmute' }],
    }, store);
    expect(result).toMatchObject({
      ok: true,
      labelKo: '제작 목표 검증',
      summaryKo: '1.0.0.3.3 목표 1개만 검증 · 확률 미공개',
      data: {
        mode: 'deterministic-plan',
        gameVersion: '1.0.0.3.3',
        probabilityAvailable: false,
        stepsValidated: 1,
        stepsExecuted: false,
      },
    });
  });
});
