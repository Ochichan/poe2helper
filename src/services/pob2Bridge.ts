import { isTauriRuntime } from './nativeBridge';
import {
  createServerPob2Transport,
  createWebWasmPob2Transport,
  readWebPob2Mode,
  supportsBrowserWasmPob2,
  writeWebPob2Mode,
  type WebPob2Mode,
} from './pob2WebTransport';

export type Pob2RuntimeKind = 'tauri_luajit' | 'web_wasm' | 'server_pob2' | 'dev_bridge' | 'none';

export interface Pob2EngineStatus {
  available: boolean;
  booted: boolean;
  runtime?: Pob2RuntimeKind;
  pobCommit: string | null;
  calculationTreeVersion?: string | null;
  calculationGamePatch?: string | null;
  calculationCoverage?: string | null;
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

export type Pob2Transport = {
  characterUploadUrl?: string;
  status: () => Promise<Pob2EngineStatus>;
  call: (method: string, argsJson: string) => Promise<string>;
};

const UNAVAILABLE: Pob2EngineStatus = {
  available: false,
  booted: false,
  runtime: 'none',
  pobCommit: null,
  calculationTreeVersion: null,
  calculationGamePatch: null,
  calculationCoverage: null,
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
    status: async () => ({ ...(await invoke<Pob2EngineStatus>('pob2_status')), runtime: 'tauri_luajit' }),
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
let webWasmSingleton: (Pob2Transport & { terminate: () => void; preload: () => Promise<Pob2EngineStatus> }) | null = null;

export function setPob2Transport(transport: Pob2Transport | null): void {
  injected = transport;
  resolved = undefined;
}

export function setWebPob2Mode(mode: WebPob2Mode): void {
  writeWebPob2Mode(mode);
  resolved = undefined;
}

export function getWebPob2Mode(): WebPob2Mode {
  return readWebPob2Mode();
}

export async function preloadWebPob2(): Promise<Pob2EngineStatus> {
  if (isTauriRuntime() || injected) return pob2Status();
  const mode = readWebPob2Mode();
  if (mode === 'off') return UNAVAILABLE;
  if (mode === 'server') return createServerPob2Transport().status();
  if (!supportsBrowserWasmPob2()) return UNAVAILABLE;
  if (!webWasmSingleton) webWasmSingleton = createWebWasmPob2Transport();
  resolved = webWasmSingleton;
  return webWasmSingleton.preload();
}

function transport(): Pob2Transport | null {
  if (injected) return injected;
  if (resolved !== undefined) return resolved;
  if (isTauriRuntime()) resolved = tauriTransport();
  else {
    const dev = devBridgeUrl();
    if (dev) {
      resolved = devTransport(dev);
    } else {
      const mode = readWebPob2Mode();
      if (mode === 'server') {
        resolved = createServerPob2Transport();
      } else if ((mode === 'auto' || mode === 'wasm') && supportsBrowserWasmPob2()) {
        if (!webWasmSingleton) webWasmSingleton = createWebWasmPob2Transport();
        resolved = webWasmSingleton;
      } else {
        resolved = null;
      }
    }
  }
  return resolved;
}

export function characterUploadUrl(): string | undefined {
  return transport()?.characterUploadUrl;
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

// Serialize calls: embedded PoB2 VM holds one build at a time.
let tail: Promise<unknown> = Promise.resolve();

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = tail.then(job, job);
  tail = run.catch(() => undefined);
  return run;
}

async function callNow<T>(method: string, args: unknown, approvedServer?: string): Promise<T> {
  const t = transport();
  if (!t) throw new Pob2BridgeError(method, 'PoB2 정밀 엔진을 사용할 수 없습니다 (데스크톱 앱 또는 브라우저 WASM/서버 모드 필요).');
  // A queued conversion may run after the player changed the selected engine.
  if (method === 'importCharacter' && t.characterUploadUrl && t.characterUploadUrl !== approvedServer) {
    throw new Pob2BridgeError(method, '캐릭터를 보낼 서버가 바뀌었습니다. 파일을 다시 열고 전송 대상을 확인하세요.');
  }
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

export function pob2Call<T>(method: string, args?: unknown, approvedServer?: string): Promise<T> {
  return enqueue(() => callNow<T>(method, args, approvedServer));
}

/** Runs a batch of calls atomically on the serialized engine queue. */
export function pob2Exclusive<T>(job: (call: <R>(method: string, args?: unknown) => Promise<R>) => Promise<T>): Promise<T> {
  return enqueue(() => job(callNow));
}
