export interface AgentEvent {
  seq: number;
  at: string;
  type: string;
  data: Record<string, unknown>;
}

export interface AgentEventPage {
  /** Changes when the app restarts. */
  sessionId: string;
  /** Pass this as `since` on the next call. When `more` is true it is the last event of this page. */
  lastSeq: number;
  /** True when events after `lastSeq` already exist; call again to read them. */
  more: boolean;
  events: AgentEvent[];
}

const CAPACITY = 300;

/** In-memory record of what happened in the app, numbered so a caller can ask for "everything after N". */
export class AgentEventLog {
  readonly sessionId = `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  private events: AgentEvent[] = [];
  // Numbering starts at the clock, so a number kept from an earlier app session is always lower
  // than every number of this one and a caller that passes it misses nothing.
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

  /** Up to `limit` events after `since`, oldest first. Without `since`, the most recent `limit` events. */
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
