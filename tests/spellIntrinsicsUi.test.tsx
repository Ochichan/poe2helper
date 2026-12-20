import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import { BuildSkillsPanel } from '../src/views/BuildSkillsPanel';

const DATA = path.resolve(process.cwd(), 'public', 'data', 'pob2', '1_0');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-socketables.json'), 'utf8')),
};

function renderSkill(skillId: string, gemLevel: number): string {
  const initial = structuredClone(createInitialPob2State());
  for (const item of Object.values(initial.gear)) item.modLines = [];
  const pob2State = {
    ...initial,
    patchMode: '1.0' as const,
    allocatedNodeIds: [],
    socketedJewels: {},
    skills: [{
      id: 'selected-spell',
      nameKo: '검증 주문',
      activeSkillId: skillId,
      gemLevel,
      quality: 0,
      linkSockets: 2 as const,
      supportIds: [],
      enabled: true,
    }],
    activeSkillSetupId: 'selected-spell',
  };
  const pob2Report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob2State);
  const store = {
    pob2Bundle: bundle,
    pob2State,
    pob2Report,
    pobPrecise: { view: { available: false, outputs: null } },
    setPob2State: () => {},
    updatePob2SkillSetup: () => {},
    addPob2SkillSetup: () => {},
    duplicatePob2SkillSetup: () => {},
    deletePob2SkillSetup: () => {},
    reorderPob2SkillSetup: () => {},
  } as unknown as AppStore;
  return renderToStaticMarkup(<BuildSkillsPanel store={store} />);
}

describe('spell intrinsics in the normal build skill UI', () => {
  it('shows the selected gem level hit range, cast time, and base cost without claiming DPS', () => {
    const html = renderSkill('ArcPlayer', 20);

    expect(html).toContain('검증된 주문 기본 적중');
    expect(html).toContain('젬 Lv.20');
    expect(html).toContain('번개 31–585');
    expect(html).toContain('시전 1.1초');
    expect(html).toContain('기본 마나 81');
    expect(html).toContain('1회 기본 적중');
    expect(html).not.toContain('31–585 DPS');
  });

  it('updates with level-specific data and stays absent for excluded multi-stage skills', () => {
    const spark = renderSkill('SparkPlayer', 10);
    expect(spark).toContain('젬 Lv.10');
    expect(spark).toContain('번개 3–61');
    expect(spark).toContain('기본 마나 19');
    const fireball = renderSkill('FireballPlayer', 20);
    expect(fireball).not.toContain('검증된 주문 기본 적중');
    expect(fireball).toContain('복합 주문 기본 적중 제외');
    expect(fireball).toContain('주 투사체, 폭발, 보조 투사체가 별도 스탯 세트임');
  });
});
