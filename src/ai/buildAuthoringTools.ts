import type { AiToolDef } from '../types/ai';
import type { AppStore } from '../store/useAppStore';
import type { AgentRuntime } from '../agent/runtime';
import type { AiToolExecutionResult } from './toolRegistry';

const actions = new Set([
  'build.workspace.get', 'build.set', 'build.class.list', 'build.class.set', 'build.profile.set',
  'build.node.search', 'build.node.allocate', 'build.node.unallocate', 'build.node.attribute',
  'build.tree.weaponset.allocate', 'build.tree.weaponset.unallocate', 'build.tree.weaponset.clear',
  'build.tree.anoint.set', 'build.tree.spec.list', 'build.tree.spec.save', 'build.tree.spec.switch',
  'build.atlas.list', 'build.atlas.toggle', 'build.atlas.reset', 'build.jewel.list', 'build.jewel.socket',
  'build.skill.search', 'build.skill.add', 'build.skill.update', 'build.skill.duplicate',
  'build.skill.reorder', 'build.skill.summary', 'build.skill.delete',
  'build.gear.update', 'build.gear.equip', 'build.gear.equip-text', 'build.gear.rune',
  'build.rune.search', 'build.gear.weaponset.set', 'build.gear.bases', 'build.gear.craft',
  'build.gear.uniques', 'build.gear.unique.equip', 'build.gear.stash.list', 'build.gear.stash.add',
  'build.gear.stash.equip', 'build.gear.set.list', 'build.gear.set.save', 'build.gear.set.switch',
  'build.flask.list', 'build.flask.update', 'build.charm.list', 'build.charm.update',
  'build.config.get', 'build.config.set', 'build.pob.config.set', 'build.notes.set',
  'build.vault.new', 'build.vault.save', 'build.vault.list', 'build.vault.load',
  'build.undo', 'build.redo', 'build.history', 'build.guide.get', 'build.guide.set',
  'ui.prefs.get', 'ui.prefs.set',
]);

export const buildAuthoringTools: AiToolDef[] = [
  {
    name: 'list_build_actions',
    description: '빌드 편집기 명령을 찾습니다. prefix가 없으면 이름 목록, 있으면 해당 명령의 필수·선택 인자와 선택지를 반환합니다.',
    parameters: { type: 'object', properties: { prefix: { type: 'string', description: '예: build.skill, build.gear, build.config, ui.prefs' } } },
  },
  {
    name: 'run_build_action',
    description: '사용자가 요청한 스킬·링크·장비·룬·세트·트리·전투 설정·화면 설정 변경을 실제 앱에 적용합니다. build.workspace.get으로 현재 상태와 세팅 ID를 확인하고 list_build_actions로 인자를 조회하세요.',
    parameters: {
      type: 'object', required: ['action'], properties: {
        action: { type: 'string', description: 'list_build_actions에 있는 정확한 명령 이름' },
        args: { type: 'object', description: '명령 인자. 변경 예: {"setup":"세팅 ID","patch":{"gemLevel":20}}' },
      },
    },
  },
  {
    name: 'export_build_guides',
    description: '공식 PoE 2 .build 파일을 만들고 운영체제 다운로드 폴더에 저장합니다. 파일 샘플이나 폴더 경로를 요청할 필요가 없습니다. 현재 빌드는 source=workstation, 편집 중인 가이드는 editor, 새 가이드는 guides로 보냅니다. 1~6막과 최종본은 guides 항목 7개로 한 번에 내보냅니다.',
    parameters: {
      type: 'object', properties: {
        source: { type: 'string', enum: ['editor', 'workstation'] },
        file: { type: 'string', description: '단일 파일 이름. 확장자는 자동으로 붙습니다.' },
        guides: { type: 'array', items: { type: 'object', required: ['guide'], properties: {
          file: { type: 'string', description: '예: 01-레인저-1막.build' },
          guide: { type: 'object', required: ['name'], properties: {
            name: { type: 'string' }, description: { type: 'string' }, author: { type: 'string' }, link: { type: 'string' },
            class: { type: 'string', description: '예: Ranger' }, ascendancy: { type: 'string', description: '예: Deadeye 또는 Ranger1' },
            skills: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }] }, description: '예: [{"id":"LightningArrowPlayer","support_skills":["SupportPiercePlayer"],"level_interval":[1,12]}]. 앱 젬 ID 또는 공식 Metadata 경로.' },
            passives: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }] }, description: '공식 패시브 ID 또는 {id, weapon_set, level_interval, additional_text}' },
            inventory_slots: { type: 'array', items: { type: 'object' }, description: '예: [{"inventory_id":"Weapon1","additional_text":"물리 활"}]' },
          } },
        } } },
      },
    },
  },
];

const runtimes = new WeakMap<() => AppStore, AgentRuntime>();

export async function executeBuildAuthoringTool(
  tool: string, args: Record<string, unknown>, current: () => AppStore,
): Promise<AiToolExecutionResult> {
  const labelKo = tool === 'export_build_guides' ? '.build 내보내기' : tool === 'list_build_actions' ? '빌드 편집 명령 조회' : '빌드 편집';
  if (tool === 'list_build_actions') {
    const { AGENT_COMMANDS } = await import('../agent/commands');
    const prefix = typeof args.prefix === 'string' ? args.prefix : '';
    const data = AGENT_COMMANDS.filter(c => actions.has(c.name) && c.name.startsWith(prefix))
      .map(c => prefix ? { name: c.name, summary: c.summary, args: c.args } : c.name);
    return { ok: true, labelKo, summaryKo: `사용 가능한 명령 ${data.length}개`, data };
  }
  const exporting = tool === 'export_build_guides';
  const action = exporting ? 'build.guide.export' : args.action;
  if (typeof action !== 'string' || (!exporting && !actions.has(action))) {
    return { ok: false, labelKo, summaryKo: '빌드 편집 명령을 확인하세요.', data: { error: 'unknown build action; use list_build_actions' } };
  }
  const { createAgentRuntime } = await import('../agent/runtime');
  let runtime = runtimes.get(current);
  if (!runtime) {
    runtime = createAgentRuntime(current);
    runtimes.set(current, runtime);
  }
  const reply = await runtime.handle({ command: action, args: exporting ? args : args.args ?? {} });
  if (!reply.ok) return { ok: false, labelKo, summaryKo: reply.error.message, data: reply.error };
  return { ok: true, labelKo, summaryKo: exporting ? '.build 내보내기 처리 완료' : `${action} 완료`, data: reply.result };
}
