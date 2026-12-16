import { Terminal } from 'lucide-react';
import { useAgentActivity } from '../agent/activity';
import type { AgentControl } from '../agent/useAgentControl';
import { useNowSec } from '../services/clock';

const ACTIVE_WINDOW_SEC = 60;

/** Rail status line: whether an AI agent is driving the app through the `wl` CLI right now. */
export function AgentStatusRow({ agent }: { agent: AgentControl }) {
  const activity = useAgentActivity();
  const nowSec = useNowSec();
  const active = agent.enabled && activity !== null && nowSec - Math.floor(activity.at / 1000) < ACTIVE_WINDOW_SEC;
  const label = !agent.enabled ? '꺼짐' : active ? '조작 중' : '대기';
  const title = active
    ? `AI 에이전트가 조작 중 · 최근 명령 ${activity.command}`
    : agent.enabled
      ? 'AI 에이전트 CLI 제어 대기 중'
      : 'AI 에이전트 CLI 제어 꺼짐';

  return (
    <div className="status-row" title={title}>
      <span className="status-row-left">
        <span className={`status-dot ${active ? 'online' : 'standby'}`} />
        <Terminal size={13} className="status-icon-compact" aria-hidden="true" />
        <span className="status-label">AI 에이전트</span>
      </span>
      <span className="num status-label">{label}</span>
    </div>
  );
}
