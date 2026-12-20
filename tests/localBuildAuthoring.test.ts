import { describe, expect, it, vi } from 'vitest';
import { runLocalBuildAuthoring } from '../src/ai/localBuildAuthoring';
import { runAiTurn } from '../src/ai/orchestrator';
import * as toolRegistry from '../src/ai/toolRegistry';
import { prepareBuildDownloads } from '../src/engine/buildGuideDownloads';
import type { AiToolExecutionResult } from '../src/ai/toolRegistry';
import type { AppStore } from '../src/store/useAppStore';
import { DEFAULT_AI_SETTINGS } from '../src/types/ai';

function ok(data: unknown = {}): AiToolExecutionResult {
  return { ok: true, labelKo: '테스트', summaryKo: '완료', data };
}

describe('local offline build authoring', () => {
  it('exports a validated Ranger/Deadeye sample without mutating the workstation', async () => {
    const runTool = vi.fn(async () => ok({
      files: ['/Downloads/Wraeclast-Ledger-1.0-Ranger-Deadeye-Lightning-Arrow.build'],
      warnings: [],
    }));

    const result = await runLocalBuildAuthoring({
      userText: '1.0 레인저 .build 샘플 만들어서 저장해줘',
      history: [],
      runTool,
    });

    expect(result?.content).toContain('Wraeclast-Ledger-1.0-Ranger-Deadeye-Lightning-Arrow.build');
    expect(runTool).toHaveBeenCalledTimes(1);
    expect(runTool).toHaveBeenCalledWith('export_build_guides', {
      guides: [{
        file: 'Wraeclast-Ledger-1.0-Ranger-Deadeye-Lightning-Arrow.build',
        guide: expect.objectContaining({
          class: 'Ranger',
          ascendancy: 'Deadeye',
          skills: [{
            id: 'LightningArrowPlayer',
            support_skills: ['SupportPiercePlayer'],
            level_interval: [1, 40],
            additional_text: expect.any(String),
          }],
        }),
      }],
    });
  });

  it.each([
    ['현재 작업대 빌드를 current-ranger.build로 내보내 저장해줘', 'workstation'],
    ['현재 편집 중인 가이드를 edited-guide.build로 저장해줘', 'editor'],
  ] as const)('exports the explicitly selected %s source', async (userText, source) => {
    const runTool = vi.fn(async () => ok({ files: [`/Downloads/${source}.build`], warnings: [] }));

    const result = await runLocalBuildAuthoring({ userText, history: [], runTool });

    expect(result?.content).toContain(`/Downloads/${source}.build`);
    expect(runTool).toHaveBeenCalledWith('export_build_guides', {
      source,
      file: userText.match(/[\w-]+\.build/)?.[0],
    });
  });

  it('surfaces exporter conversion warnings for the current workstation', async () => {
    const runTool = vi.fn(async () => ok({ files: ['/Downloads/current.build'], warnings: ['패시브 1개를 내보낼 수 없습니다.'] }));

    const result = await runLocalBuildAuthoring({
      userText: '현재 빌드를 current.build로 저장해줘', history: [], runTool,
    });

    expect(result?.content).toContain('/Downloads/current.build');
    expect(result?.content).toContain('패시브 1개를 내보낼 수 없습니다.');
  });

  it('does not claim a browser download was saved to a real path', async () => {
    const runTool = vi.fn(async () => ok({
      destination: 'browser', files: ['current.build'], warnings: [],
    }));

    const result = await runLocalBuildAuthoring({
      userText: '현재 빌드를 current.build로 저장해 주세요', history: [], runTool,
    });

    expect(result?.content).toContain('다운로드를 요청했습니다');
    expect(result?.content).toContain('브라우저가 저장 위치를 선택');
    expect(result?.content).not.toContain('실제 .build 파일을 저장했습니다');
    expect(result?.content).not.toContain('/Downloads');
  });

  it('exports seven distinct Act 1–6 and final official JSON drafts from recent history', async () => {
    const guides = [1, 2, 3, 4, 5, 6].map((act) => ({
      name: `${act}막 레인저`,
      ascendancy: 'Ranger1',
      skills: [{ id: 'Metadata/Items/Gems/SkillGemLightningArrow', level_interval: [act, act + 5] }],
      passives: [],
      inventory_slots: [],
    }));
    guides.push({
      name: '최종 레인저',
      ascendancy: 'Ranger1',
      skills: [{ id: 'Metadata/Items/Gems/SkillGemLightningArrow', level_interval: [65, 100] }],
      passives: [],
      inventory_slots: [],
    });
    const runTool = vi.fn(async (_name: string, _args: Record<string, unknown>) =>
      ok({ files: guides.map((guide) => `/Downloads/${guide.name}.build`) }));

    const result = await runLocalBuildAuthoring({
      userText: '위의 실제 1~6막과 최종 공식 JSON 7개를 각각 .build로 저장해줘',
      history: [{ content: `\`\`\`json\n${JSON.stringify(guides)}\n\`\`\`` }],
      runTool,
    });

    expect(result?.content).toContain('실제 .build 파일을 저장했습니다');
    const args = runTool.mock.calls[0]?.[1] as { guides: Array<{ file: string; guide: { name: string } }> };
    expect(runTool.mock.calls[0]?.[0]).toBe('export_build_guides');
    expect(args.guides).toHaveLength(7);
    expect(new Set(args.guides.map((entry) => entry.file))).toHaveLength(7);
    expect(args.guides.map((entry) => entry.guide.name)).toEqual(guides.map((guide) => guide.name));
  });

  it('generates seven distinct illustrative Ranger Act 1–6 and final guides without supplied JSON', async () => {
    const runTool = vi.fn(async (_name: string, args: Record<string, unknown>) => {
      const guides = args.guides as Array<{ file: string }>;
      return ok({ destination: 'downloads', files: guides.map(({ file }) => `/Downloads/${file}`), warnings: [] });
    });

    const result = await runLocalBuildAuthoring({
      userText: '레인저 1~6막과 최종본을 .build 파일로 만들어서 다운로드 폴더에 저장해줘',
      history: [],
      runTool,
    });

    expect(result?.content).toContain('예시');
    const exported = runTool.mock.calls[0]?.[1].guides as Array<{
      file: string;
      guide: {
        name: string;
        description: string;
        skills: Array<{ id: string; support_skills: string[]; level_interval: [number, number] }>;
        inventory_slots: Array<{ inventory_id: string; level_interval: [number, number]; additional_text: string }>;
      };
    }>;
    expect(exported).toHaveLength(7);
    expect(new Set(exported.map(({ file }) => file))).toHaveLength(7);
    expect(new Set(exported.map(({ guide }) => guide.name))).toHaveLength(7);
    expect(exported.map(({ guide }) => guide.skills[0].level_interval)).toEqual([
      [1, 15], [16, 25], [26, 35], [36, 45], [46, 55], [56, 64], [65, 100],
    ]);
    expect(exported.every(({ guide }) => guide.description.includes('예시'))).toBe(true);
    expect(exported.every(({ guide }) => guide.skills[0].id === 'Metadata/Items/Gems/SkillGemLightningArrow')).toBe(true);
    expect(exported.every(({ guide }) => guide.skills[0].support_skills[0] === 'Metadata/Items/Gems/SupportGemPierce')).toBe(true);
    expect(exported.every(({ guide }) => guide.inventory_slots.some(({ inventory_id }) => inventory_id === 'Weapon1'))).toBe(true);
    const prepared = prepareBuildDownloads({ guides: exported }, {} as never, {} as never, null);
    expect(prepared.files).toHaveLength(7);
    expect(new Set(prepared.files.map(({ name }) => name))).toHaveLength(7);
    expect(prepared.files.map(({ content }) => JSON.parse(content).name)).toEqual(exported.map(({ guide }) => guide.name));
  });

  it('uses prior Korean and English act-heading prose in generated stage notes', async () => {
    const runTool = vi.fn(async (_name: string, _args: Record<string, unknown>) =>
      ok({ destination: 'downloads', files: Array.from({ length: 7 }, (_, i) => `/Downloads/${i + 1}.build`) }));
    const prose = [
      '# Act 1\nUse the quest bow and keep Pierce linked.',
      '## 2막\n냉기 저항 반지를 먼저 맞춘다.',
      '# Act 3\nUpgrade the physical bow before the boss.',
      '## 4막\n전직 시련을 완료한다.',
      '# Act 5\nPrepare for the resistance penalty.',
      '## 6막\n부족한 저항을 복구한다.',
      '# Final\nStart maps with capped elemental resistances.',
    ].join('\n\n');

    await runLocalBuildAuthoring({
      userText: '레인저 1~6막과 최종본을 .build 파일로 만들어 저장해 주세요',
      history: [{ content: prose }],
      runTool,
    });

    const exported = runTool.mock.calls[0]?.[1].guides as Array<{ guide: { description: string } }>;
    expect(exported.map(({ guide }) => guide.description)).toEqual([
      expect.stringContaining('Use the quest bow and keep Pierce linked.'),
      expect.stringContaining('냉기 저항 반지를 먼저 맞춘다.'),
      expect.stringContaining('Upgrade the physical bow before the boss.'),
      expect.stringContaining('전직 시련을 완료한다.'),
      expect.stringContaining('Prepare for the resistance penalty.'),
      expect.stringContaining('부족한 저항을 복구한다.'),
      expect.stringContaining('Start maps with capped elemental resistances.'),
    ]);
  });

  it('does not overwrite a supplied Escape Shot Act 2 with fallback Lightning Arrow or bow gear', async () => {
    const runTool = vi.fn(async (_name: string, _args: Record<string, unknown>) =>
      ok({ destination: 'downloads', files: Array.from({ length: 7 }, (_, i) => `/Downloads/${i + 1}.build`) }));
    const prose = [
      '# Act 1\nUse any available bow skill.',
      '# Act 2\nUse Escape Shot only for this stage; do not use Lightning Arrow.',
      '# Act 3\nKeep upgrading the character.',
      '# Act 4\nComplete the ascendancy trial.',
      '# Act 5\nPrepare resistances.',
      '# Act 6\nRestore resistances.',
      '# Final\nBegin mapping carefully.',
    ].join('\n\n');

    await runLocalBuildAuthoring({
      userText: '위 레인저 1~6막과 최종본을 .build 파일로 만들어 저장해 주세요',
      history: [{ content: prose }],
      runTool,
    });

    const exported = runTool.mock.calls[0]?.[1].guides as Array<{
      guide: { description: string; skills: Array<{ id: string }>; inventory_slots: unknown[] };
    }>;
    const act2 = exported[1].guide;
    expect(act2.description).toContain('Use Escape Shot only for this stage; do not use Lightning Arrow.');
    expect(act2.skills.map(({ id }) => id)).toEqual(['Metadata/Items/Gems/SkillGemEscapeShot']);
    expect(JSON.stringify(act2)).not.toContain('LightningArrow');
    expect(JSON.stringify(act2)).not.toContain('Dualstring Bow');
    expect(act2.inventory_slots).toEqual([]);
    const prepared = prepareBuildDownloads({ guides: exported }, {} as never, {} as never, null);
    expect(prepared.files[1].content).toContain('Metadata/Items/Gems/SkillGemEscapeShot');
    expect(prepared.files[1].content).not.toContain('SkillGemLightningArrow');
  });

  it('reports missing stages instead of mixing fallbacks into a request to reproduce above', async () => {
    const runTool = vi.fn(async () => ok());

    const result = await runLocalBuildAuthoring({
      userText: '위 레인저 1~6막과 최종본을 그대로 .build 파일로 만들어 저장해 주세요',
      history: [{ content: '# Act 1\nOpening note\n# Act 2\nEscape Shot\n# Final\nMapping note' }],
      runTool,
    });

    expect(result?.content).toContain('누락');
    expect(result?.content).toContain('3막, 4막, 5막, 6막');
    expect(runTool).not.toHaveBeenCalled();
  });

  it('does not duplicate a draft when one of the seven requested guides is missing', async () => {
    const sixDrafts = [1, 2, 3, 4, 5, 6].map((act) => ({ name: `${act}막 레인저`, skills: [] }));
    const runTool = vi.fn(async () => ok());

    const result = await runLocalBuildAuthoring({
      userText: `1~6막 + 최종 7개를 .build로 저장해줘\n${JSON.stringify(sixDrafts)}`,
      history: [],
      runTool,
    });

    expect(result?.content).toContain('실제 공식 JSON 7개가 모두');
    expect(runTool).not.toHaveBeenCalled();
  });

  it('executes an explicit run_build_action JSON command locally', async () => {
    const runTool = vi.fn(async () => ok({ config: { enemyHitDamage: 5000 } }));
    const command = { action: 'build.config.set', args: { patch: { enemyHitDamage: 5000 } } };

    const result = await runLocalBuildAuthoring({
      userText: `오프라인에서 run_build_action 실행해줘\n\`\`\`json\n${JSON.stringify(command)}\n\`\`\``,
      history: [],
      runTool,
    });

    expect(result?.content).toContain('완료');
    expect(runTool).toHaveBeenCalledWith('run_build_action', command);
  });

  it('updates the active skill from explicit Korean level and quality instructions', async () => {
    const runTool = vi.fn(async (name: string) => name === 'run_build_action'
      ? ok({ activeSkillSetupId: 'main-skill' })
      : ok());

    const result = await runLocalBuildAuthoring({
      userText: '현재 스킬 젬 레벨을 20, 퀄리티를 17로 변경해줘',
      history: [],
      runTool,
    });

    expect(result?.content).toContain('완료');
    expect(runTool.mock.calls).toEqual([
      ['run_build_action', { action: 'build.workspace.get', args: {} }],
      ['run_build_action', {
        action: 'build.skill.update',
        args: { setup: 'main-skill', patch: { gemLevel: 20, quality: 17 } },
      }],
    ]);
  });

  it('changes active and support gems only from explicit internal IDs', async () => {
    const runTool = vi.fn(async () => ok({ activeSkillSetupId: 'main-skill' }));

    await runLocalBuildAuthoring({
      userText: '현재 스킬 ID를 LightningArrowPlayer로 변경하고 보조 젬 ID는 SupportPiercePlayer로 설정해줘',
      history: [],
      runTool,
    });

    expect(runTool).toHaveBeenLastCalledWith('run_build_action', {
      action: 'build.skill.update',
      args: {
        setup: 'main-skill',
        patch: { activeSkillId: 'LightningArrowPlayer', supportIds: ['SupportPiercePlayer'] },
      },
    });
  });

  it('updates explicit Korean weapon damage and speed values', async () => {
    const runTool = vi.fn(async () => ok());

    const result = await runLocalBuildAuthoring({
      userText: '무기 물리 피해를 100-200, 공격 속도를 1.25, 치명타를 5%로 변경해줘',
      history: [],
      runTool,
    });

    expect(result?.content).toContain('완료');
    expect(runTool).toHaveBeenCalledWith('run_build_action', {
      action: 'build.gear.update',
      args: {
        slot: 'weapon',
        patch: { physMin: 100, physMax: 200, attacksPerSec: 1.25, weaponCritPct: 5 },
      },
    });
  });

  it('preflights and applies every supported skill and gear edit in one request', async () => {
    const runTool = vi.fn(async (_name: string, args: Record<string, unknown>) =>
      args.action === 'build.workspace.get' ? ok({ activeSkillSetupId: 'main-skill' }) : ok());

    const result = await runLocalBuildAuthoring({
      userText: '현재 스킬 레벨을 20으로, 무기 물리 피해를 100-200으로 바꿔줘',
      history: [],
      runTool,
    });

    expect(result?.content).toContain('2개를 적용');
    expect(runTool.mock.calls).toEqual([
      ['run_build_action', { action: 'build.workspace.get', args: {} }],
      ['run_build_action', {
        action: 'build.skill.update', args: { setup: 'main-skill', patch: { gemLevel: 20 } },
      }],
      ['run_build_action', {
        action: 'build.gear.update', args: { slot: 'weapon', patch: { physMin: 100, physMax: 200 } },
      }],
    ]);
  });

  it('clarifies an incomplete combined edit before writing anything', async () => {
    const runTool = vi.fn(async () => ok({ activeSkillSetupId: 'main-skill' }));

    const result = await runLocalBuildAuthoring({
      userText: '현재 스킬 레벨과 무기 물리 피해를 100-200으로 바꿔줘',
      history: [],
      runTool,
    });

    expect(result?.content).toContain('스킬 레벨 값');
    expect(result?.content).toContain('아직 아무것도 변경하지 않았습니다');
    expect(runTool).not.toHaveBeenCalled();
  });

  it('applies every edit before exporting the updated workstation', async () => {
    const runTool = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === 'export_build_guides') return ok({ destination: 'downloads', files: ['/Downloads/combo.build'] });
      return args.action === 'build.workspace.get' ? ok({ activeSkillSetupId: 'main-skill' }) : ok();
    });

    const result = await runLocalBuildAuthoring({
      userText: '현재 스킬 레벨을 20으로, 무기 물리 피해를 100-200으로 바꾼 뒤 현재 빌드를 combo.build로 저장해줘',
      history: [],
      runTool,
    });

    expect(result?.content).toContain('빌드 변경 2개를 적용 완료');
    expect(result?.content).toContain('/Downloads/combo.build');
    expect(runTool.mock.calls).toEqual([
      ['run_build_action', { action: 'build.workspace.get', args: {} }],
      ['run_build_action', {
        action: 'build.skill.update', args: { setup: 'main-skill', patch: { gemLevel: 20 } },
      }],
      ['run_build_action', {
        action: 'build.gear.update', args: { slot: 'weapon', patch: { physMin: 100, physMax: 200 } },
      }],
      ['export_build_guides', { source: 'workstation', file: 'combo.build' }],
    ]);
  });

  it('applies explicit enemy and combat configuration values', async () => {
    const runTool = vi.fn(async () => ok());

    const result = await runLocalBuildAuthoring({
      userText: '적 레벨을 82, 적 저항을 20%, 적 피격 피해를 5000으로 설정해줘',
      history: [],
      runTool,
    });

    expect(result?.content).toContain('전투 설정 2개를 적용');
    expect(runTool.mock.calls).toEqual([
      ['run_build_action', {
        action: 'build.set',
        args: { patch: { enemyLevel: 82, enemyResPct: 20 } },
      }],
      ['run_build_action', {
        action: 'build.config.set',
        args: { patch: { enemyHitDamage: 5000 } },
      }],
    ]);
  });

  it('routes the default local coach through authoring before generic advice', async () => {
    const execute = vi.spyOn(toolRegistry, 'executeAiToolAsync').mockResolvedValue(ok({
      files: ['/Downloads/Wraeclast-Ledger-1.0-Ranger-Deadeye-Lightning-Arrow.build'],
      warnings: [],
    }));
    try {
      const result = await runAiTurn({
        store: {} as AppStore,
        settings: DEFAULT_AI_SETTINGS,
        history: [],
        userText: '1.0 레인저 .build 샘플 만들어서 저장해줘',
        onUpdate: () => {},
        onRegisterProposal: () => {},
      });

      expect(result.status).toBe('done');
      expect(result.content).toContain('/Downloads/Wraeclast-Ledger-1.0-Ranger-Deadeye-Lightning-Arrow.build');
      expect(result.toolTraces.map((trace) => trace.name)).toEqual(['export_build_guides']);
      expect(execute).toHaveBeenCalledWith(
        'export_build_guides',
        expect.objectContaining({ guides: expect.any(Array) }),
        expect.anything(),
        expect.anything(),
      );
    } finally {
      execute.mockRestore();
    }
  });

  it('does not turn a build-advice question into a mutation', async () => {
    const runTool = vi.fn(async () => ok({ activeSkillSetupId: 'main-skill' }));

    const result = await runLocalBuildAuthoring({
      userText: '현재 스킬 젬 레벨을 20으로 변경하는 게 좋을까?',
      history: [],
      runTool,
    });

    expect(result).toBeNull();
    expect(runTool).not.toHaveBeenCalled();
  });

  it.each([
    '현재 스킬 젬 레벨을 20으로 바꿔도 될까?',
    '현재 스킬 젬 레벨을 20으로 변경해도 DPS가 오를까?',
    '저장하지 말고 .build 만드는 방법만 설명해줘',
    '현재 스킬 젬 레벨을 20으로 변경해 달라는 게 아니야. 설명해줘.',
    '현재 스킬 젬 레벨을 20으로 변경해줘라는 예시를 설명해줘.',
    '“현재 스킬 젬 레벨을 20으로 변경해줘”는 어떤 뜻이야?',
    'Would changing the active skill level to 20 improve DPS?',
    'Do not save or change anything; explain the build action only.',
    'run_build_action 예시는 {"action":"build.config.set","args":{"patch":{"enemyHitDamage":5000}}} 입니다.',
  ])('never executes advisory, negative, or merely quoted authoring text: %s', async (userText) => {
    const runTool = vi.fn(async () => ok({ activeSkillSetupId: 'main-skill' }));

    const result = await runLocalBuildAuthoring({ userText, history: [], runTool });

    expect(result).toBeNull();
    expect(runTool).not.toHaveBeenCalled();
  });

  it('preserves a real polite Korean edit request', async () => {
    const runTool = vi.fn(async () => ok({ activeSkillSetupId: 'main-skill' }));

    await runLocalBuildAuthoring({
      userText: '현재 스킬 젬 레벨을 20으로 바꿔 줄래?', history: [], runTool,
    });

    expect(runTool).toHaveBeenLastCalledWith('run_build_action', {
      action: 'build.skill.update',
      args: { setup: 'main-skill', patch: { gemLevel: 20 } },
    });
  });
});

it('associates each numeric equipment edit with its own slot in a combined instruction', async () => {
  const runTool = vi.fn(async (_name: string, _args: Record<string, unknown>) => ok());
  await runLocalBuildAuthoring({ userText: '투구 방어도를 1000, 갑옷 방어도를 2000으로 변경해줘', history: [], runTool });
  expect(runTool.mock.calls).toEqual([
    ['run_build_action', { action: 'build.gear.update', args: { slot: 'helmet', patch: { armour: 1000 } } }],
    ['run_build_action', { action: 'build.gear.update', args: { slot: 'body_armour', patch: { armour: 2000 } } }],
  ]);
});
