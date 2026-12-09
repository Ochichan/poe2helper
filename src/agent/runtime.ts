import type { AppStore } from '../store/useAppStore';
import type { ClientLogEvent, CommanderSlot } from '../types/poe2';
import { COMMANDS_BY_NAME } from './commands';
import { AgentEventLog } from './eventLog';
import { AgentError, resolveArgs, type AgentContext, type AgentReply, type AgentRequest } from './protocol';
import { effectiveCommanderStatus } from './snapshot';

/** Uses MessageChannel instead of setTimeout; hidden webviews throttle timers. */
export function settle(): Promise<void> {
  const tick = () =>
    new Promise<void>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  return tick().then(tick);
}

/** Must stay below the desktop shell's 15s reply timeout. */
const COMMAND_TIMEOUT_MS = 12_000;

function suggest(name: string): string {
  const prefix = name.split('.')[0];
  const near = [...COMMANDS_BY_NAME.keys()].filter((known) => known.startsWith(prefix) || known.includes(name));
  return near.length > 0 ? ` Did you mean: ${near.slice(0, 8).join(', ')}?` : '';
}

export interface AgentRuntime {
  events: AgentEventLog;
  handle(request: unknown): Promise<AgentReply>;
  observeLogEvents(recent: readonly ClientLogEvent[]): void;
  observeNotice(notice: { id: string; tone: string; title: string; detail: string } | null): void;
  observeCommanders(commanders: readonly CommanderSlot[], nowMs: number): void;
}

export function createAgentRuntime(getStore: () => AppStore): AgentRuntime {
  const events = new AgentEventLog();
  let seenLogIds = new Set<string>();
  let lastNoticeId: string | null = null;
  // Commander id -> start time of the dispatch whose completion was already reported.
  const reportedReady = new Map<string, number>();
  const ctx: AgentContext = { store: getStore, settle, events };

  // Serialize mutating commands FIFO to prevent toggle races.
  let queue: Promise<unknown> = Promise.resolve();

  /** FIFO queue with arrival timeout; skips late tasks and releases hung ones. */
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const deadline = Date.now() + COMMAND_TIMEOUT_MS;
    const run = queue.then(() => {
      if (Date.now() >= deadline) throw new AgentError('timeout', 'The app was busy with an earlier command, so this one was not run.');
      return task();
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new AgentError('timeout', 'The command did not finish in time. If it had started it may still complete, so read the state before sending it again.'),
          ),
        COMMAND_TIMEOUT_MS,
      );
    });
    const outcome = Promise.race([run, expired]).finally(() => clearTimeout(timer));
    queue = outcome.catch(() => undefined);
    return outcome;
  };

  const observeCommanders = (commanders: readonly CommanderSlot[], nowMs: number) => {
    for (const cmd of commanders) {
      if (effectiveCommanderStatus(cmd, nowMs) !== 'ready_to_claim') continue;
      const startedAt = cmd.startedAt ?? 0;
      if (reportedReady.get(cmd.id) === startedAt) continue;
      reportedReady.set(cmd.id, startedAt);
      events.push('commander_ready', { id: cmd.id, name: cmd.name, estimatedReturnEx: cmd.estimatedReturnEx });
    }
  };

  return {
    events,
    observeCommanders,

    observeLogEvents(recent) {
      // `recent` is newest first; report unseen entries in the order they happened.
      for (const event of [...recent].reverse()) {
        if (seenLogIds.has(event.id)) continue;
        const { id: _id, raw: _raw, type, timestamp, ...data } = event;
        events.push(type, { ...data, logTime: timestamp });
      }
      seenLogIds = new Set(recent.map((event) => event.id));
    },

    observeNotice(notice) {
      if (!notice || notice.id === lastNoticeId) return;
      lastNoticeId = notice.id;
      events.push('notice', { tone: notice.tone, title: notice.title, detail: notice.detail });
    },

    async handle(request) {
      try {
        if (!request || typeof request !== 'object' || Array.isArray(request)) {
          throw new AgentError('bad_request', 'The request must be a JSON object with a "command" field.');
        }
        const req = request as AgentRequest;
        const name = typeof req.command === 'string' ? req.command : '';
        const cmd = COMMANDS_BY_NAME.get(name);
        if (!cmd) {
          throw new AgentError('unknown_command', `No command "${name}".${suggest(name)} Run \`wl commands\` for the list.`);
        }
        const args = resolveArgs(cmd, req);
        const execute = async () => {
          // The app's own completion timer runs late while the window is hidden, so check here too.
          observeCommanders(getStore().commanders, Date.now());
          const value = (await cmd.run(args, ctx)) ?? null;
          if (cmd.mutates) await settle();
          return value;
        };
        const result = cmd.mutates ? await inTurn(execute) : await execute();
        return cmd.pendingWhen?.(result) ? { ok: true, result, retry: true } : { ok: true, result };
      } catch (err) {
        if (err instanceof AgentError) return { ok: false, error: { code: err.code, message: err.message } };
        return { ok: false, error: { code: 'internal', message: err instanceof Error ? err.message : String(err) } };
      }
    },
  };
}
