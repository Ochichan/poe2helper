export interface AgentEvent {
  seq: number;
  at: string;
  type: string;
  data: Record<string, unknown>;
}

export interface AgentEventPage {
  sessionId: string;
  /** Cursor for next `since` query. */
  lastSeq: number;
  more: boolean;
  events: AgentEvent[];
}

const CAPACITY = 300;

export class AgentEventLog {
  readonly sessionId = `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  private events: AgentEvent[] = [];
  // Seed seq from epoch ms so cursors from prior sessions stay strictly lower.
  private seq: number;

  constructor(nowMs: number = Date.now()) {
    this.seq = nowMs;
  }

  push(type: string, data: Record<string, unknown>): AgentEvent {
    this.seq += 1;
    const event: AgentEvent = { seq: this.seq, at: new Date().toISOString(), type, data };
    this.events.push(event);
    if (this.events.length > CAPACITY) this.events.splice(0, this.events.length - CAPACITY);
    return event;
  }

  page(since: number | undefined, limit: number): AgentEventPage {
    const max = Math.max(1, Math.min(CAPACITY, Math.floor(limit)));
    if (since === undefined) {
      return { sessionId: this.sessionId, lastSeq: this.seq, more: false, events: this.events.slice(-max) };
    }
    const after = this.events.filter((event) => event.seq > since);
    const events = after.slice(0, max);
    const more = after.length > events.length;
    return {
      sessionId: this.sessionId,
      lastSeq: more ? events[events.length - 1].seq : this.seq,
      more,
      events,
    };
  }
}
