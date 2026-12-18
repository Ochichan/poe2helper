/**
 * Browser Web Worker (`wasmoon` Lua 5.4 WASM) and opt-in Server PoB2 fallback transports
 * implementing `Pob2Transport` for `src/services/pob2Bridge.ts` (WP-10 & WP-11).
 */
import type { Pob2EngineStatus, Pob2Transport } from './pob2Bridge';

export type WebPob2Mode = 'auto' | 'wasm' | 'server' | 'off';

const PREF_KEY = 'wl.pob2.webMode.v1';
const DEFAULT_CALL_TIMEOUT_MS = 45_000;

export function readWebPob2Mode(): WebPob2Mode {
  if (typeof window === 'undefined') return 'off';
  try {
    const raw = window.localStorage.getItem(PREF_KEY);
    if (raw === 'auto' || raw === 'wasm' || raw === 'server' || raw === 'off') return raw;
  } catch {
    // Ignore storage access errors in privacy mode.
  }
  return 'auto';
}

export function writeWebPob2Mode(mode: WebPob2Mode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREF_KEY, mode);
  } catch {
    // Ignore quota errors.
  }
}

export function supportsBrowserWasmPob2(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof WebAssembly !== 'undefined' &&
    typeof DecompressionStream !== 'undefined'
  );
}

interface WorkerReply {
  id: number;
  ok: boolean;
  status?: Pob2EngineStatus;
  reply?: string;
  error?: string;
}

export function createWebWasmPob2Transport(options?: {
  timeoutMs?: number;
  baseUrl?: string;
}): Pob2Transport & { terminate: () => void; preload: () => Promise<Pob2EngineStatus> } {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
  const baseUrl = options?.baseUrl ?? '';
  let worker: Worker | null = null;
  let nextId = 1;
  const pending = new Map<number, { resolve: (r: WorkerReply) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

  const dropWorker = (reason: string) => {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      pending.delete(id);
    }
  };

  const ensureWorker = (): Worker => {
    if (worker) return worker;
    worker = new Worker(new URL('../workers/pob2WebWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const msg = event.data;
      const entry = pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(msg.id);
      if (msg.ok) entry.resolve(msg);
      else entry.reject(new Error(msg.error || 'PoB2 WASM 워커 오류'));
    };
    worker.onerror = (ev) => {
      dropWorker(`PoB2 WASM 워커가 중단되었습니다: ${ev.message || 'unknown error'}`);
    };
    return worker;
  };

  const send = (payload: Record<string, unknown>, customTimeoutMs = timeoutMs): Promise<WorkerReply> => {
    const w = ensureWorker();
    const id = nextId++;
    return new Promise<WorkerReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        dropWorker(`PoB2 WASM 응답 시간 초과 (${Math.round(customTimeoutMs / 1000)}초) — 워커를 재시작합니다.`);
      }, customTimeoutMs);
      pending.set(id, { resolve, reject, timer });
      w.postMessage({ id, baseUrl, ...payload });
    });
  };

  return {
    status: async () => {
      if (!worker) {
        return {
          available: supportsBrowserWasmPob2(),
          booted: false,
          runtime: 'web_wasm',
          pobCommit: null,
          calculationTreeVersion: null,
          calculationGamePatch: null,
          calculationCoverage: null,
          bootMs: null,
          lastError: null,
        };
      }
      const res = await send({ type: 'status' }, 5000);
      return (
        res.status ?? {
          available: true,
          booted: false,
          runtime: 'web_wasm',
          pobCommit: null,
          bootMs: null,
          lastError: null,
        }
      );
    },
    preload: async () => {
      const res = await send({ type: 'preload' }, Math.max(timeoutMs, 60_000));
      return res.status!;
    },
    call: async (method, argsJson) => {
      const res = await send({ type: 'call', method, argsJson }, timeoutMs);
      return res.reply ?? '{"ok":false,"error":"empty worker reply"}';
    },
    terminate: () => dropWorker('PoB2 WASM 워커 종료'),
  };
}

export function createServerPob2Transport(baseUrl = ''): Pob2Transport {
  const prefix = baseUrl.replace(/\/$/, '');
  let lastLoadedXml: string | null = null;
  return {
    characterUploadUrl: `${prefix || globalThis.location?.origin || ''}/api/pob2/calc`,
    status: async () => {
      const res = await fetch(`${prefix}/api/pob2/status`);
      if (!res.ok) {
        return {
          available: false,
          booted: false,
          runtime: 'server_pob2',
          pobCommit: null,
          bootMs: null,
          lastError: `서버 PoB2 상태 응답 ${res.status}`,
        };
      }
      const data = (await res.json()) as Pob2EngineStatus;
      return { ...data, runtime: 'server_pob2' };
    },
    call: async (method, argsJson) => {
      if (method === 'loadBuild') {
        try {
          const parsed = JSON.parse(argsJson) as { xml?: unknown };
          lastLoadedXml = typeof parsed?.xml === 'string' ? parsed.xml : null;
        } catch {
          lastLoadedXml = null;
        }
      } else if (method === 'newBuild') {
        lastLoadedXml = null;
      }
      const payload: Record<string, unknown> = { method, args: argsJson };
      // Character conversion takes its own input. Never attach an unrelated build or its notes.
      if (lastLoadedXml && method !== 'importCharacter' && method !== 'loadBuild' && method !== 'newBuild' && method !== 'status') {
        payload.xml = lastLoadedXml;
      }
      const res = await fetch(`${prefix}/api/pob2/calc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        return JSON.stringify({ ok: false, error: `서버 PoB2 오류 (${res.status}): ${errBody.slice(0, 200)}` });
      }
      return res.text();
    },
  };
}
