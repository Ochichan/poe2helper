import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LaunchTreeChoiceEffects } from '../src/components/PatchTreePreview';
import {
  LAUNCH_TREE_CHOICES_SCHEMA_VERSION,
  LAUNCH_TREE_CHOICES_STORAGE_KEY,
  launchTreeChoiceKey,
  loadLaunchTreeChoices,
  saveLaunchTreeChoices,
  selectedLaunchTreeEffect,
  updateLaunchTreeChoice,
} from '../src/data/launchTreeChoices';
import type { Pob2TreeData } from '../src/types/pob2';

const tree = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'public', 'data', 'poe2-tree-1-0.json'), 'utf8'),
) as Pob2TreeData;

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

describe('official 1.0 launch-tree choice planning', () => {
  it('round-trips a validated selection for every official variant parent', () => {
    const storage = memoryStorage();
    let selections = {};
    const parents = Object.values(tree.nodes).filter((node) => node.choiceEffects?.length);
    expect(parents).toHaveLength(15);
    for (const parent of parents) {
      selections = updateLaunchTreeChoice(tree, selections, parent.id, parent.choiceEffects![0].id);
    }
    saveLaunchTreeChoices(tree, selections, storage);
    expect(loadLaunchTreeChoices(tree, storage)).toEqual(selections);
    expect(Object.keys(selections)).toHaveLength(15);
    expect(Object.keys(selections).every((key) => key.startsWith('1_0:'))).toBe(true);
  });

  it('persists Brew Concoction -> Shattering Concoction by exact parent and effect IDs', () => {
    const storage = memoryStorage();
    const parent = tree.nodes['57141'];
    const shattering = parent.choiceEffects?.find((effect) => effect.id === '18940');
    expect(shattering).toMatchObject({
      grantedSkill: 'Shattering Concoction',
      grantedSkillProperties: expect.arrayContaining(['Level: 1', 'Attack Speed: 85% of base', 'Critical Hit Chance: 12.00%', 'Attack Damage: 90%']),
      grantedSkillStats: expect.arrayContaining(['12 to 18 base Cold Damage']),
    });
    const selections = updateLaunchTreeChoice(tree, {}, parent.id, '18940');
    saveLaunchTreeChoices(tree, selections, storage);
    const stored = JSON.parse(storage.getItem(LAUNCH_TREE_CHOICES_STORAGE_KEY)!);
    expect(stored).toEqual({
      schemaVersion: LAUNCH_TREE_CHOICES_SCHEMA_VERSION,
      selections: { [launchTreeChoiceKey('1_0', '57141')]: '18940' },
    });
    expect(selectedLaunchTreeEffect(tree, loadLaunchTreeChoices(tree, storage), '57141')).toBe('18940');
  });

  it('pins the four Warband positions to exact GGG unlock effect IDs', () => {
    expect(tree.nodes['635'].choiceBranches).toEqual([
      { placeholderNodeId: '36093', nodesByEffectId: { 19007: '52449', 19993: '40578', 20051: '2349' } },
      { placeholderNodeId: '2714', nodesByEffectId: { 19007: '15479', 19993: '26959', 20051: '5252' } },
      { placeholderNodeId: '56149', nodesByEffectId: { 19007: '29066', 19993: '54987', 20051: '9029' } },
      { placeholderNodeId: '65349', nodesByEffectId: { 19007: '15234', 19993: '38214', 20051: '62321' } },
    ]);
    expect(Object.values(tree.nodes).filter((node) => node.choiceBranches?.length)).toHaveLength(1);
  });

  it('drops corrupt, stale-version, unknown-parent and invalid-effect selections', () => {
    const storage = memoryStorage();
    storage.setItem(LAUNCH_TREE_CHOICES_STORAGE_KEY, JSON.stringify({
      schemaVersion: LAUNCH_TREE_CHOICES_SCHEMA_VERSION,
      selections: {
        '0_5:57141': '18940',
        '1_0:not-a-parent': '18940',
        '1_0:57141': 'not-an-effect',
      },
    }));
    expect(loadLaunchTreeChoices(tree, storage)).toEqual({});
    storage.setItem(LAUNCH_TREE_CHOICES_STORAGE_KEY, '{broken');
    expect(loadLaunchTreeChoices(tree, storage)).toEqual({});
    expect(updateLaunchTreeChoice(tree, {}, '57141', 'not-an-effect')).toEqual({});
  });

  it('uses only the launch-planning storage key and leaves the calculator state untouched', () => {
    const storage = memoryStorage();
    storage.setItem('wraeclast_ledger_state_v2', 'calculator-state');
    const selections = updateLaunchTreeChoice(tree, {}, '57141', '18940');
    saveLaunchTreeChoices(tree, selections, storage);
    expect(storage.getItem('wraeclast_ledger_state_v2')).toBe('calculator-state');
    expect(storage.getItem(LAUNCH_TREE_CHOICES_STORAGE_KEY)).toContain('1_0:57141');
  });

  it('reports storage write failure so the UI can mark selection and clear changes as memory-only', () => {
    const unavailableStorage = {
      getItem: () => null,
      setItem: () => { throw new Error('quota'); },
    };
    const selected = updateLaunchTreeChoice(tree, {}, '57141', '18940');
    expect(saveLaunchTreeChoices(tree, selected, unavailableStorage)).toBe(false);
    expect(saveLaunchTreeChoices(tree, updateLaunchTreeChoice(tree, selected, '57141', null), unavailableStorage)).toBe(false);
    const html = renderToStaticMarkup(
      <LaunchTreeChoiceEffects
        node={tree.nodes['57141']}
        selectedEffectId={null}
        storageStatus="memory"
        onSelect={() => undefined}
      />,
    );
    expect(html).toContain('선택 또는 선택 해제는 이 세션에서만 유지됩니다');
  });

  it('renders the selected official effect and granted-skill details as a real radio choice', () => {
    const html = renderToStaticMarkup(
      <LaunchTreeChoiceEffects
        node={tree.nodes['57141']}
        selectedEffectId="18940"
        storageStatus="saved"
        onSelect={() => undefined}
      />,
    );
    expect(html).toContain('type="radio"');
    expect(html).toContain('checked=""');
    expect(html).toContain('Shattering Concoction');
    expect(html).toContain('효과 ID 18940');
    expect(html).toContain('이 기기에 저장된 선택');
    expect(html).toContain('Attack Speed: 85% of base');
    expect(html).toContain('12 to 18 base Cold Damage');
    expect(html).toContain('DPS 계산에는 적용되지 않습니다');
  });

  it('disambiguates choices whose upstream option names are identical', () => {
    const html = renderToStaticMarkup(
      <LaunchTreeChoiceEffects
        node={tree.nodes['15622']}
        selectedEffectId="53147"
        storageStatus="saved"
        onSelect={() => undefined}
      />,
    );
    expect(html).toContain("Target: Cadigan&#x27;s Forge · Leylines");
    expect(html).toContain("Target: Cadigan&#x27;s Forge · Remnants of Kalguur");
    expect(html).toContain("Target: Cadigan&#x27;s Forge · Conductive Runes");
    expect(html).toContain("Target: Cadigan&#x27;s Forge · Fragments Of The Past");
  });

  it('renders build selections as ascendancy-specific and never implies automatic allocation', () => {
    const locked = renderToStaticMarkup(
      <LaunchTreeChoiceEffects
        node={tree.nodes['635']}
        selectedEffectId={null}
        storageStatus={null}
        mode="build"
        allocated={false}
        onSelect={() => undefined}
      />,
    );
    expect(locked).toContain('Master at Arms · 선택 효과');
    expect(locked).toContain('부모 노드를 먼저 배정');
    expect(locked).toContain('disabled=""');

    const pending = renderToStaticMarkup(
      <LaunchTreeChoiceEffects
        node={tree.nodes['635']}
        selectedEffectId={null}
        storageStatus={null}
        mode="build"
        allocated
        onSelect={() => undefined}
      />,
    );
    expect(pending).toContain('자동 선택하지 않습니다');
    expect(pending).not.toContain('checked=""');
  });
});
