import { isTauriRuntime } from './nativeBridge';

/**
 * Transport to the embedded Path of Building 2 engine.
 *
 * The desktop app runs the engine in its Rust backend (`pob2_bridge`). A browser has no engine, so
 * every caller must handle `available === false`. During development a local bridge process can
 * stand in for the backend when `VITE_POB2_DEV_BRIDGE` holds its URL.
 */

export interface Pob2EngineStatus {
  available: boolean;
  booted: boolean;
  pobCommit: string | null;
  bootMs: number | null;
  lastError: string | null;
}

export class Pob2BridgeError extends Error {
  readonly method: string;
  readonly trace: string | null;
  constructor(method: string, message: string, trace: string | null = null) {
    super(message);
    this.name = 'Pob2BridgeError';
    this.method = method;
    this.trace = trace;
  }
}

/** Sends one method call and returns the raw JSON reply text of `wl.dispatch`. */
export type Pob2Transport = {
  status: () => Promise<Pob2EngineStatus>;
  call: (method: string, argsJson: string) => Promise<string>;
};

const UNAVAILABLE: Pob2EngineStatus = {
  available: false,
  booted: false,
  pobCommit: null,
  bootMs: null,
  lastError: null,
};

function devBridgeUrl(): string | null {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  if (!env || env.DEV !== true) return null;
  const url = env.VITE_POB2_DEV_BRIDGE;
  return typeof url === 'string' && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) ? url : null;
}

function tauriTransport(): Pob2Transport {
  const invoke = async <T>(cmd: string, args?: Record<string, unknown>) => {
    const core = await import('@tauri-apps/api/core');
    return core.invoke<T>(cmd, args);
  };
  return {
    status: () => invoke<Pob2EngineStatus>('pob2_status'),
    call: (method, argsJson) => invoke<string>('pob2_call', { method, args: argsJson }),
  };
}

function devTransport(base: string): Pob2Transport {
  return {
    status: async () => {
      const res = await fetch(`${base}/status`);
      if (!res.ok) return { ...UNAVAILABLE, lastError: `dev bridge answered ${res.status}` };
      return (await res.json()) as Pob2EngineStatus;
    },
    call: async (method, argsJson) => {
      const res = await fetch(`${base}/call`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, args: argsJson }),
      });
      if (!res.ok) throw new Pob2BridgeError(method, `dev bridge answered ${res.status}`);
      return res.text();
    },
  };
}

let injected: Pob2Transport | null = null;
let resolved: Pob2Transport | null | undefined;

/** Tests and the dev tooling install a transport here. Passing null restores detection. */
export function setPob2Transport(transport: Pob2Transport | null): void {
  injected = transport;
  resolved = undefined;
}

function transport(): Pob2Transport | null {
  if (injected) return injected;
  if (resolved !== undefined) return resolved;
  if (isTauriRuntime()) resolved = tauriTransport();
  else {
    const dev = devBridgeUrl();
    resolved = dev ? devTransport(dev) : null;
  }
  return resolved;
}

export function hasPob2Engine(): boolean {
  return transport() !== null;
}

export async function pob2Status(): Promise<Pob2EngineStatus> {
  const t = transport();
  if (!t) return UNAVAILABLE;
  try {
    return await t.status();
  } catch (err) {
    return { ...UNAVAILABLE, lastError: String(err) };
  }
}

interface DispatchReply<T> {
  ok: boolean;
  result?: T;
  error?: string;
  trace?: string;
}

// The engine holds one build at a time. Calls run one after another so that a `loadBuild` from one
// caller cannot land between another caller's `loadBuild` and the reads that depend on it.
let tail: Promise<unknown> = Promise.resolve();

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = tail.then(job, job);
  tail = run.catch(() => undefined);
  return run;
}

async function callNow<T>(method: string, args: unknown): Promise<T> {
  const t = transport();
  if (!t) throw new Pob2BridgeError(method, 'PoB2 엔진은 데스크톱 앱에서만 동작합니다.');
  let text: string;
  try {
    text = await t.call(method, JSON.stringify(args ?? {}));
  } catch (err) {
    if (err instanceof Pob2BridgeError) throw err;
    throw new Pob2BridgeError(method, String(err));
  }
  let reply: DispatchReply<T>;
  try {
    reply = JSON.parse(text) as DispatchReply<T>;
  } catch {
    throw new Pob2BridgeError(method, 'PoB2 엔진이 읽을 수 없는 응답을 보냈습니다.');
  }
  if (!reply.ok) throw new Pob2BridgeError(method, reply.error ?? '알 수 없는 오류', reply.trace ?? null);
  return reply.result as T;
}

/** One method call, queued behind every call already in flight. */
export function pob2Call<T>(method: string, args?: unknown): Promise<T> {
  return enqueue(() => callNow<T>(method, args));
}

/**
 * Runs several calls with nothing from another caller in between. Use it for a `loadBuild` followed by
 * reads, and for what-if evaluations that must see one fixed build.
 */
export function pob2Exclusive<T>(job: (call: <R>(method: string, args?: unknown) => Promise<R>) => Promise<T>): Promise<T> {
  return enqueue(() => job(callNow));
}
