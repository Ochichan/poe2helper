import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createFreshAppStartupPob2State } from '../src/data/pob2Defaults';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import { BuildSkillsPanel } from '../src/views/BuildSkillsPanel';
import { BloodmarkedPicker } from '../src/views/build/PobItemEditor';

const DATA = path.resolve(process.cwd(), 'public', 'data', 'pob2', '1_0');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-socketables.json'), 'utf8')),
};

describe('weapon-granted skills & Bloodmarked UI regressions (1.0.1)', () => {
  it('keeps an unavailable Bloodmarked mod visible and removable when itemLevel drops below 65', () => {
    const html = renderToStaticMarkup(
      <BloodmarkedPicker
        options={[]}
        picked={[{ modId: 'ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1', skillLevel: 19 }]}
        itemLevel={50}
        onChange={vi.fn()}
      />,
    );
    expect(html).toContain('점화 소모 시 원소 방출 발동');
    expect(html).toContain('아이템 레벨 50에서 적용 불가');
    expect(html).toContain('aria-label="혈흔 옵션 제거"');
  });

  it('hides custom skillLevel input for direct-grant Bloodmarked mods without grantedSkillId', () => {
    const directHtml = renderToStaticMarkup(
      <BloodmarkedPicker
        options={[
          {
            modId: 'ConquerorsAmuletUnleash1',
            affix: 'of Blood',
            level: 65,
            lines: ['Grants Skill: Unleash'],
            weight: 100,
            grantedSkillName: 'Unleash',
          },
        ]}
        picked={[{ modId: 'ConquerorsAmuletUnleash1' }]}
        itemLevel={82}
        onChange={vi.fn()}
      />,
    );
    expect(directHtml).toContain('스킬 부여');
    expect(directHtml).not.toContain('aria-label="혈흔 부여 스킬 레벨"');

    const triggerHtml = renderToStaticMarkup(
      <BloodmarkedPicker
        options={[
          {
            modId: 'ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1',
            affix: 'of Blood',
            level: 65,
            lines: ['Trigger Elemental Discharge when you Consume Ignite'],
            weight: 100,
            grantedSkillName: 'Elemental Discharge',
            grantedSkillId: 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
          },
        ]}
        picked={[{ modId: 'ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1', skillLevel: 19 }]}
        itemLevel={82}
        onChange={vi.fn()}
      />,
    );
    expect(triggerHtml).toContain('원소 방출 스킬 부여');
    expect(triggerHtml).toContain('aria-label="혈흔 부여 스킬 레벨"');
  });

  it('surfaces detected weapon-granted skills and imported PoB2 grantedSkills even when ordinary skills are empty', () => {
    const state = createFreshAppStartupPob2State();
    state.patchMode = '1.0';
    state.treeVersion = '1_0';
    state.skills = [];
    state.activeSkillSetupId = '';
    state.gear.weapon = {
      ...state.gear.weapon,
      baseType: 'Attuned Wand',
      nameKo: '격변의 마법봉',
      itemLevel: 82,
      modLines: [
        'Grants Skill: Level 19 Elemental Discharge',
        '{fractured}Trigger Elemental Discharge when you Consume Ignite',
      ],
      rawText: undefined,
      rawTextKey: undefined,
    };
    state.grantedSkills = [
      {
        id: 'sk-pob-1',
        nameKo: 'Elemental Discharge',
        activeSkillId: 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
        gemLevel: 19,
        quality: 0,
        linkSockets: 6,
        supportIds: ['SupportElementalFocusPlayer'],
        enabled: true,
        source: 'Item:1:격변의 마법봉, Attuned Wand',
        sourceSlot: 'Weapon 1',
      },
    ];
    const report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state);
    const store = {
      pob2Bundle: bundle,
      pob2State: state,
      pob2Report: report,
      pobPrecise: { view: { outputs: null } },
      addPob2SkillSetup: vi.fn(),
      setPob2State: vi.fn(),
    } as unknown as AppStore;

    const html = renderToStaticMarkup(<BuildSkillsPanel store={store} />);
    expect(html).toContain('data-testid="empty-imported-skills"');
    expect(html).toContain('장비 부여 스킬 감지');
    expect(html).toContain('원소 방출 Lv.19');
    expect(html).toContain('PoB2 장비 부여 스킬 (1개)');
  });
});
