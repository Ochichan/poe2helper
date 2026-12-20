import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Pob2TreeData } from '../src/types/pob2';

const dataDir = path.resolve(process.cwd(), 'public', 'data');
const launchTree = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree-1-0.json'), 'utf8')) as Pob2TreeData;
const calculatorTree = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree.json'), 'utf8')) as Pob2TreeData;
const vendorPin = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'src-tauri', 'pob2', 'PIN.json'), 'utf8')) as {
  repo: string;
  commit: string;
  calculation?: { treeVersion?: string };
};

describe('pinned offline 1.0 launch tree', () => {
  it('keeps the calculator tree and vendor pin separate', () => {
    expect(launchTree.version).toBe('1_0');
    expect(calculatorTree.version).toBe('0_5');
    expect(vendorPin.repo).toBe('PathOfBuildingCommunity/PathOfBuilding-PoE2');
    expect(vendorPin.commit).toBe('868135ae474ee4014a32e3bd6a4a1d7a6e1ad4e9');
    expect(vendorPin.calculation?.treeVersion).toBe('1_0');
    expect(launchTree.provenance?.ggg.commit).toBe('73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18');
    expect(launchTree.provenance?.pob2.repo).toBe('PathOfBuildingCommunity/PathOfBuilding-PoE2');
    expect(launchTree.provenance?.pob2.commit).toBe('8522a8184509b53a9813fe296f57e9b6875925e1');
  });

  it('exposes the full visual graph with reciprocal navigation', () => {
    expect(Object.keys(launchTree.nodes)).toHaveLength(5399);
    expect(launchTree.edges).toHaveLength(6408);
    for (const [id, node] of Object.entries(launchTree.nodes)) {
      expect(node.officialPassiveId, id).toBeTruthy();
      for (const adjacent of node.adj) expect(launchTree.nodes[adjacent]?.adj, `${id} -> ${adjacent}`).toContain(id);
    }
    for (const edge of launchTree.edges) {
      expect(launchTree.nodes[edge[0]]).toBeTruthy();
      expect(launchTree.nodes[edge[1]]).toBeTruthy();
    }
  });

  it('makes Duelist, Master at Arms and Knight inspectable from their official starts', () => {
    const duelist = launchTree.classes.find((entry) => entry.id === 'Duelist');
    expect(duelist).toMatchObject({ nameKo: '듀얼리스트', startNodeId: '50986' });
    expect(launchTree.nodes['50986'].officialPassiveId).toBe('duelist597');
    expect(duelist?.ascendancies).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Master at Arms', nameKo: '마스터 앳 암즈', officialId: 'Duelist1', startNodeId: '62386' }),
      expect.objectContaining({ name: 'Knight', nameKo: '나이트', officialId: 'Duelist2', startNodeId: '39383' }),
    ]));
    expect(launchTree.nodes['62386']).toMatchObject({
      asc: 'Master at Arms', officialAscendancyId: 'Duelist1', officialPassiveId: 'AscendancyDuelist1Start',
    });
    expect(launchTree.nodes['39383']).toMatchObject({
      asc: 'Knight', officialAscendancyId: 'Duelist2', officialPassiveId: 'AscendancyDuelist2Start',
    });
    expect(launchTree.nodes['62386'].adj).toContain('50986');
    expect(launchTree.nodes['39383'].adj).toContain('50986');
  });

  it('retains official choice variants for both Duelist ascendancies', () => {
    const masterChoice = launchTree.nodes['57008'];
    expect(masterChoice).toMatchObject({ asc: 'Master at Arms', officialAscendancyId: 'Duelist1' });
    expect(masterChoice.choiceEffects).toHaveLength(3);
    expect(masterChoice.choiceEffects?.map((effect) => effect.id)).toEqual(['60964', '14514', '25284']);

    const knightChoice = launchTree.nodes['52121'];
    expect(knightChoice).toMatchObject({ asc: 'Knight', officialAscendancyId: 'Duelist2' });
    expect(knightChoice.choiceEffects).toHaveLength(2);
    expect(knightChoice.choiceEffects?.every((effect) => effect.stats.length > 0)).toBe(true);
  });

  it('keeps all 960 official recipes searchable and marks graph visibility', () => {
    const recipes = Object.values(launchTree.launchAnoints ?? {});
    expect(recipes).toHaveLength(960);
    expect(recipes.filter((entry) => entry.inGraph)).toHaveLength(942);
    expect(recipes.filter((entry) => !entry.inGraph)).toHaveLength(18);
    expect(launchTree.launchAnoints?.['3663']).toEqual({
      nodeId: '3663',
      officialPassiveId: 'DeliriumAnoint_KaomsBlessing',
      name: "Kaom's Blessing",
      recipe: ['PotentLiquidFerocity', 'ConcentratedLiquidFear', 'ConcentratedLiquidIsolation'],
      inGraph: false,
    });
    expect(launchTree.nodes['55'].recipe).toEqual([
      'LiquidParanoia',
      'DilutedLiquidGreed',
      'ConcentratedLiquidIsolation',
    ]);
  });
});
