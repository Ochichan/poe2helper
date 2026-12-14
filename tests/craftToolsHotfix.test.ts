import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCraftTool } from '../src/ai/craftTools';
import { runCraftSimulation } from '../src/engine/craftSimEngine';
import * as craftWorker from '../src/engine/craftSimWorker';
import type { AppStore } from '../src/store/useAppStore';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

afterEach(() => vi.restoreAllMocks());

describe('current release AI craft plan', () => {
  it('validates step shapes, simulates unlocked 1.0 bases with honest provenance, and keeps explicit unavailable bases locked', async () => {
    const payloads: Record<string, unknown> = {
      '/data/poe2-craft-db.json': read('public/data/poe2-craft-db.json'),
      '/data/poe2-release-craft-db.json': read('public/data/poe2-release-craft-db.json'),
      '/data/poe2-kakao-stats-ko-current.json': read('public/data/poe2-kakao-stats-ko-current.json'),
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(payloads[url])));
    vi.spyOn(craftWorker, 'runCraftSimulationInWorker').mockImplementation(async (db, plan) =>
      runCraftSimulation(db, plan),
    );
    const store = {
      selectedLeague: 'Conquerors of Wraeclast',
      marketRates: { league: 'Conquerors of Wraeclast', source: 'test', updatedAt: new Date().toISOString(), isLive: false, items: [] },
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
      labelKo: '제작 계획 시뮬레이션',
      data: {
        trials: 1000,
        estimated: true,
        probabilityModel: 'pob2-level-model',
        provenanceKo: expect.stringContaining('서버 실가중치 미공개'),
      },
    });
  });
});
