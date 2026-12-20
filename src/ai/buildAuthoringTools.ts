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
